import { useEffect, useState } from 'react'
import { getCountLines, saveCount, updateCount, nowLocal, type CountSession } from '../../shared/inventory/history.ts'
import { fmtQty } from '../../shared/inventory/sheet.ts'
import { Button, Field, inputClass, Notice } from '../../shared/ui/ui.tsx'
import { calcDiff, evalExpr, sumLines } from './calc.ts'
import { fromInputDt, toInputDt, type LocTarget } from './PickForm.tsx'
import { ClearableInput } from '../../shared/ui/ClearableInput.tsx'

const round4 = (v: number) => Math.round(v * 1e4) / 1e4

/** Ngữ cảnh kỳ kiểm: phần đếm được ghi vào (kỳ, gốc); qty_system = SL file trong ảnh chụp. */
export interface PeriodCtx {
  periodId: number
  origin: number
  snapQty: number
  /** Tổng đếm của các phần khác (không tính phần đang sửa). */
  otherTotal: number
  usedLocations: string[]
  editing?: CountSession
}

export default function CountDrawer({ target, period, onClose, onSaved }: { target: LocTarget; period?: PeriodCtx; onClose: () => void; onSaved: () => void }) {
  const editing = period?.editing
  const [countLoc, setCountLoc] = useState(editing ? (editing.count_location ?? '') : target.location)
  const [input, setInput] = useState('')
  const [lines, setLines] = useState<{ expr: string; value: number }[]>([])
  const [err, setErr] = useState('')
  const [at, setAt] = useState(toInputDt(editing?.counted_at || nowLocal()))
  const [note, setNote] = useState(editing?.note ?? '')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!editing) return
    getCountLines(editing.id).then((ls) => setLines(ls.map((l) => ({ expr: l.expr, value: l.value }))), (e) => setErr(String(e)))
  }, [editing])

  const total = sumLines(lines.map((l) => l.value))
  const sysQty = period ? period.snapQty : target.qtySystem
  const grand = period ? Math.round((period.otherTotal + total) * 1e6) / 1e6 : total
  // Trong kỳ kiểm: Lệch = tổng đếm − SL file; ngoài kỳ giữ cách cũ (hệ thống − đếm).
  const diff = period ? grand - (sysQty ?? 0) : calcDiff(sysQty, total)

  function add() {
    const r = evalExpr(input)
    if (!r.ok) return setErr(r.error)
    setLines((l) => [...l, { expr: input.trim(), value: r.value }])
    setInput('')
    setErr('')
  }

  async function save() {
    if (lines.length === 0) return setErr('Chưa có dòng phép tính nào')
    setBusy(true)
    try {
      if (editing) {
        await updateCount(editing.id, { qty_system: sysQty ?? 0, qty_counted: total, diff: total - (sysQty ?? 0), count_location: countLoc.trim(), note: note.trim(), lines })
      } else {
        await saveCount({
          sku: target.sku, description: target.description, source: target.source, location: target.location,
          batch_no: target.batch_no, uom: target.uom, qty_system: sysQty ?? 0, qty_counted: total, diff,
          counted_at: fromInputDt(at), note: note.trim(), lines,
          ...(period ? { count_period_id: period.periodId, origin_lot_id: period.origin, count_location: countLoc.trim() } : {}),
        })
      }
      onSaved()
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 md:items-center" role="dialog" aria-modal="true" aria-label="Kiểm tồn">
      <div className="max-h-dvh w-full max-w-md space-y-3 overflow-y-auto overscroll-contain rounded-b-2xl bg-white p-4 md:max-h-[90dvh] md:rounded-2xl">
        <h2 className="text-xl font-bold">{editing ? 'Sửa phần đếm' : period ? 'Ghi thêm' : 'Kiểm'} · {target.sku}</h2>
        <p className="text-slate-700">
          {target.location || '—'}{target.batch_no ? ` · ${target.batch_no}` : ''} · {period ? 'SL file' : 'tồn hệ thống'} <b>{fmtQty(sysQty)}</b> {target.uom}
        </p>
        {period && (
          <Field label="Vị trí đếm (không bắt buộc)">
            <ClearableInput wrapClass="block" className={inputClass} value={countLoc} list="count-locs" autoComplete="off" placeholder="Bỏ trống = vị trí của dòng" onChange={(e) => setCountLoc(e.target.value)} />
            <datalist id="count-locs">{period.usedLocations.map((l) => <option key={l} value={l} />)}</datalist>
          </Field>
        )}
        {editing?.split_applied ? <Notice kind="warn">Phần này đã chốt vị trí. Sửa số đếm chỉ đổi kết quả kiểm, không đổi tồn.</Notice> : null}
        <div className="flex gap-2">
          <ClearableInput wrapClass="block min-w-0 flex-1"
            className={`${inputClass} text-lg`}
            value={input}
            autoFocus
            autoComplete="off"
            placeholder="vd 6*12 hoặc 90x7-3"
            aria-label="Phép tính"
            onChange={(e) => { setInput(e.target.value); setErr('') }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === '=') { e.preventDefault(); add() } }}
          />
          <Button kind="primary" onClick={add}>=</Button>
        </div>
        {err && <Notice kind="error">{err}</Notice>}
        <ul className="divide-y divide-slate-100">
          {lines.map((l, i) => (
            <li key={i} className="flex items-center justify-between gap-2 py-1">
              <span className="min-w-0 break-words">+ {l.expr} = <b>{round4(l.value)}</b></span>
              <Button kind="danger" className="min-h-9 px-2 py-1" aria-label={`Xoá dòng ${i + 1}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>Xoá</Button>
            </li>
          ))}
        </ul>
        <div className="space-y-1 border-t border-slate-200 pt-2">
          <p className="text-3xl font-extrabold">{period ? 'Phần này' : 'Tổng'}: {round4(total)} <span className="text-base font-normal">{target.uom}</span></p>
          {period && <p className="text-lg">Tổng sau khi ghi = {round4(period.otherTotal)} + {round4(total)} = <b>{round4(grand)}</b></p>}
          <p className={`text-xl font-bold ${Math.abs(diff) < 1e-9 ? 'text-green-700' : 'text-red-700'}`}>Lệch: {round4(diff)}</p>
        </div>
        <Field label="Giờ kiểm">
          <input className={inputClass} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
        </Field>
        <Field label="Ghi chú">
          <ClearableInput wrapClass="block" className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          <Button kind="primary" className="flex-1" disabled={busy || lines.length === 0} onClick={save}>{editing ? 'Lưu sửa' : 'Lưu kiểm'}</Button>
          <Button className="flex-1" onClick={onClose}>Đóng</Button>
        </div>
      </div>
    </div>
  )
}
