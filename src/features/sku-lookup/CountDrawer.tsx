import { useEffect, useState } from 'react'
import { getCountLines, saveCount, updateCount, nowLocal, type CountLine, type CountPackFields, type CountSession } from '../../shared/inventory/history.ts'
import { getCountSettings, listSkuPacks, listSkuTolerances, saveSkuPack } from '../../shared/inventory/repo.ts'
import {
  computePackCount, diffLevel, fmtBook, fmtN, normalizeNumInput, packKey, resolveTolerance, validatePackCount,
  type CountLineIn, type DiffLevel, type LooseWeigh, type PackSpec, type Tolerance,
} from '../../shared/inventory/pack.ts'
import { fmtQty } from '../../shared/inventory/sheet.ts'
import { Button, Field, inputClass, Notice } from '../../shared/ui/ui.tsx'
import { calcDiff, evalExpr, sumLines } from './calc.ts'
import { fromInputDt, toInputDt, type LocTarget } from './PickForm.tsx'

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

const LEVEL_CLASS: Record<DiffLevel, string> = { match: 'text-green-700', within: 'text-amber-600', over: 'text-red-700' }
const LEVEL_TEXT: Record<DiffLevel, string> = { match: 'khớp', within: 'trong ngưỡng', over: 'vượt ngưỡng' }

type SpecSel = { kind: 'saved'; index: number } | { kind: 'custom' }
type Custom = { name: string; size: string; tare: string; save: boolean }

const parseNum = (s: string): number | null => {
  const t = normalizeNumInput(s.trim())
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : NaN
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

  // Kiểm theo quy cách
  const [ready, setReady] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [mode, setMode] = useState<'pack' | 'kg'>('kg')
  const [specs, setSpecs] = useState<PackSpec[]>([])
  const [sel, setSel] = useState<SpecSel>({ kind: 'custom' })
  const [custom, setCustom] = useState<Custom>({ name: 'Bao', size: '', tare: '', save: true })
  const [packExpr, setPackExpr] = useState('')
  const [weighInput, setWeighInput] = useState('')
  const [weighTare, setWeighTare] = useState(false)
  const [weighs, setWeighs] = useState<LooseWeigh[]>([])
  const [tol, setTol] = useState<Tolerance>({ tol_pct: null, tol_kg: null })

  useEffect(() => {
    let alive = true
    const key = packKey(target.sku)
    Promise.all([getCountSettings(), listSkuPacks(key), listSkuTolerances(), editing ? getCountLines(editing.id) : Promise.resolve([] as CountLine[])])
      .then(([settings, sp, tols, ls]) => {
        if (!alive) return
        setSpecs(sp)
        setEnabled(settings.enabled)
        setTol(resolveTolerance(settings, tols.find((t) => t.sku_key === key)))
        const editPack = editing?.pack_size != null
        if (editing && editPack) {
          const i = sp.findIndex((s) => s.pack_size === editing.pack_size && s.pack_name === (editing.pack_name ?? '') && (s.tare_kg ?? null) === (editing.tare_kg ?? null))
          if (i >= 0) setSel({ kind: 'saved', index: i })
          else {
            setSel({ kind: 'custom' })
            setCustom({ name: editing.pack_name ?? 'Bao', size: String(editing.pack_size), tare: editing.tare_kg == null ? '' : String(editing.tare_kg), save: false })
          }
          setPackExpr(ls.find((l) => l.kind === 'pack')?.expr ?? '')
          setWeighs(ls.filter((l) => l.kind === 'loose').map((l) => ({ gross: l.gross ?? l.value, useTare: l.tare != null })))
          setWeighTare(editing.tare_kg != null && editing.tare_kg > 0)
          setMode('pack')
        } else {
          setLines(ls.map((l) => ({ expr: l.expr, value: l.value })))
          if (sp.length) {
            setSel({ kind: 'saved', index: 0 })
            setWeighTare(Boolean(sp[0].tare_kg))
          }
          setMode(!editing && settings.enabled && sp.length ? 'pack' : 'kg')
        }
        setReady(true)
      }, (e) => alive && setErr(String(e)))
    return () => { alive = false }
  }, [editing, target.sku])

  // Quy cách đang dùng
  const spec: { pack_name: string; pack_size: number; tare_kg: number | null } | null =
    sel.kind === 'saved' && specs[sel.index]
      ? specs[sel.index]
      : (() => {
          const size = parseNum(custom.size)
          const tare = parseNum(custom.tare)
          return size && size > 0 ? { pack_name: custom.name.trim() || 'Bao', pack_size: size, tare_kg: tare && tare > 0 ? tare : null } : null
        })()

  const packEval = packExpr.trim() ? evalExpr(normalizeNumInput(packExpr)) : ({ ok: true, value: 0 } as const)
  const packCount = packEval.ok ? packEval.value : NaN
  const packCalc = mode === 'pack' && spec && Number.isFinite(packCount)
    ? computePackCount({ ...spec, pack_count: packCount, pack_expr: packExpr.trim(), weighs })
    : null

  const total = mode === 'pack' ? (packCalc?.qty_counted ?? 0) : sumLines(lines.map((l) => l.value))
  const sysQty = period ? period.snapQty : target.qtySystem
  const grand = period ? Math.round((period.otherTotal + total) * 1e6) / 1e6 : total
  // Trong kỳ kiểm: Lệch = tổng đếm − SL file; ngoài kỳ giữ cách cũ (hệ thống − đếm).
  const diff = period ? grand - (sysQty ?? 0) : calcDiff(sysQty, total)
  const level = diffLevel(diff, sysQty, tol)

  function add() {
    const r = evalExpr(normalizeNumInput(input))
    if (!r.ok) return setErr(r.error)
    setLines((l) => [...l, { expr: input.trim(), value: r.value }])
    setInput('')
    setErr('')
  }

  function addWeigh() {
    const r = evalExpr(normalizeNumInput(weighInput))
    if (!r.ok) return setErr(r.error)
    if (!(r.value > 0)) return setErr('Số cân lẻ phải lớn hơn 0')
    const useTare = Boolean(weighTare && spec?.tare_kg)
    if (useTare && spec?.tare_kg && r.value < spec.tare_kg) return setErr(`Số cân ${fmtN(r.value)} nhỏ hơn vỏ ${fmtN(spec.tare_kg)}: bỏ tick "Cân cả vỏ" nếu đã trừ vỏ`)
    setWeighs((w) => [...w, { gross: r.value, useTare }])
    setWeighInput('')
    setErr('')
  }

  function chooseSpec(s: SpecSel) {
    setSel(s)
    const t = s.kind === 'saved' ? specs[s.index]?.tare_kg : parseNum(custom.tare)
    setWeighTare(Boolean(t && t > 0))
  }

  async function save() {
    let saveLines: CountLineIn[]
    let pack: CountPackFields = { pack_name: null, pack_size: null, pack_count: null, tare_kg: null, loose_kg: null }
    if (mode === 'pack') {
      if (!spec) return setErr('Chọn hoặc nhập quy cách')
      if (!packEval.ok) return setErr(`Số bao: ${packEval.error}`)
      const v = validatePackCount({ pack_size: spec.pack_size, pack_count: packCount, weighs, tare_kg: spec.tare_kg })
      if (v) return setErr(v)
      if (!packCalc) return setErr('Chưa tính được số lượng')
      saveLines = packCalc.lines
      pack = { pack_name: spec.pack_name, pack_size: spec.pack_size, pack_count: packCount, tare_kg: spec.tare_kg, loose_kg: packCalc.loose_kg }
    } else {
      if (lines.length === 0) return setErr('Chưa có dòng phép tính nào')
      saveLines = lines.map((l) => ({ ...l, kind: 'kg' as const }))
    }
    setBusy(true)
    try {
      if (mode === 'pack' && sel.kind === 'custom' && custom.save && spec) {
        await saveSkuPack({ sku_key: packKey(target.sku), sku: target.sku, pack_name: spec.pack_name, pack_size: spec.pack_size, tare_kg: spec.tare_kg, is_default: specs.length === 0 })
      }
      if (editing) {
        await updateCount(editing.id, { qty_system: sysQty ?? 0, qty_counted: total, diff: total - (sysQty ?? 0), count_location: countLoc.trim(), note: note.trim(), lines: saveLines, ...pack })
      } else {
        await saveCount({
          sku: target.sku, description: target.description, source: target.source, location: target.location,
          batch_no: target.batch_no, uom: target.uom, qty_system: sysQty ?? 0, qty_counted: total, diff,
          counted_at: fromInputDt(at), note: note.trim(), lines: saveLines, ...pack,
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

  const chip = (active: boolean) => `min-h-11 rounded-full border px-3 py-1 text-base ${active ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white'}`
  const canSave = mode === 'pack' ? Boolean(spec) && packEval.ok : lines.length > 0

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 md:items-center" role="dialog" aria-modal="true" aria-label="Kiểm tồn">
      <div className="max-h-dvh w-full max-w-md space-y-3 overflow-y-auto overscroll-contain rounded-b-2xl bg-white p-4 md:max-h-[90dvh] md:rounded-2xl">
        <h2 className="text-xl font-bold">{editing ? 'Sửa phần đếm' : period ? 'Ghi thêm' : 'Kiểm'} · {target.sku}</h2>
        <p className="text-slate-700">
          {target.location || '—'}{target.batch_no ? ` · ${target.batch_no}` : ''} · {period ? 'SL file' : 'tồn hệ thống'} <b>{fmtQty(sysQty)}</b> {target.uom}
          {mode === 'pack' && spec && sysQty != null && <span className="block text-sm text-slate-500">{fmtBook(sysQty, spec)} {target.uom} (quy đổi để đối chiếu)</span>}
        </p>
        {period && (
          <Field label="Vị trí đếm (không bắt buộc)">
            <input className={inputClass} value={countLoc} list="count-locs" autoComplete="off" placeholder="Bỏ trống = vị trí của dòng" onChange={(e) => setCountLoc(e.target.value)} />
            <datalist id="count-locs">{period.usedLocations.map((l) => <option key={l} value={l} />)}</datalist>
          </Field>
        )}
        {editing?.split_applied ? <Notice kind="warn">Phần này đã chốt vị trí. Sửa số đếm chỉ đổi kết quả kiểm, không đổi tồn.</Notice> : null}

        {ready && (enabled || mode === 'pack') && (
          <div className="flex gap-1 rounded-lg bg-slate-100 p-1" role="tablist" aria-label="Cách nhập">
            {(['pack', 'kg'] as const).map((m) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} className={`min-h-10 flex-1 rounded-md text-base ${mode === m ? 'bg-white font-semibold shadow-sm' : 'text-slate-600'}`} onClick={() => { setMode(m); setErr('') }}>
                {m === 'pack' ? 'Theo quy cách' : 'Nhập kg / phép tính'}
              </button>
            ))}
          </div>
        )}

        {mode === 'pack' ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {specs.map((s, i) => (
                <button key={s.id ?? i} type="button" className={chip(sel.kind === 'saved' && sel.index === i)} onClick={() => chooseSpec({ kind: 'saved', index: i })}>
                  {s.pack_name} {fmtN(s.pack_size)}{s.tare_kg ? ` · vỏ ${fmtN(s.tare_kg)}` : ''}
                </button>
              ))}
              <button type="button" className={chip(sel.kind === 'custom')} onClick={() => chooseSpec({ kind: 'custom' })}>Khác…</button>
            </div>
            {sel.kind === 'custom' && (
              <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2">
                <Field label="Tên">
                  <input className={inputClass} value={custom.name} list="count-pack-names" onChange={(e) => setCustom({ ...custom, name: e.target.value })} />
                  <datalist id="count-pack-names">{['Bao', 'Thùng', 'Phi', 'Jumbo', 'Tank', 'Can'].map((n) => <option key={n} value={n} />)}</datalist>
                </Field>
                <Field label="Kg/đơn vị">
                  <input className={inputClass} inputMode="decimal" value={custom.size} onChange={(e) => setCustom({ ...custom, size: e.target.value })} />
                </Field>
                <Field label="Vỏ (kg)">
                  <input className={inputClass} inputMode="decimal" value={custom.tare} placeholder="—" onChange={(e) => { setCustom({ ...custom, tare: e.target.value }); const t = parseNum(e.target.value); setWeighTare(Boolean(t && t > 0)) }} />
                </Field>
                <label className="col-span-3 flex min-h-10 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-5" checked={custom.save} onChange={(e) => setCustom({ ...custom, save: e.target.checked })} />
                  Lưu thành quy cách của SKU này
                </label>
              </div>
            )}
            <Field label={`${spec?.pack_name || 'Bao'} nguyên`}>
              <input
                className={`${inputClass} text-lg`}
                value={packExpr}
                inputMode="decimal"
                autoComplete="off"
                placeholder="vd 217 hoặc 40*5+17"
                onChange={(e) => { setPackExpr(e.target.value); setErr('') }}
              />
            </Field>
            {!packEval.ok && <p className="text-sm text-red-700">{packEval.error}</p>}
            <div className="space-y-2">
              <span className="block text-sm font-medium text-slate-700">Cân lẻ (phần dở dang, mỗi lần cân một dòng)</span>
              <div className="flex gap-2">
                <input
                  className={`${inputClass} text-lg`}
                  value={weighInput}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="kg trên cân"
                  aria-label="Số cân lẻ"
                  onChange={(e) => { setWeighInput(e.target.value); setErr('') }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addWeigh() } }}
                />
                <Button kind="primary" onClick={addWeigh} aria-label="Thêm lần cân">+</Button>
              </div>
              {spec?.tare_kg ? (
                <label className="flex min-h-10 items-center gap-2">
                  <input type="checkbox" className="size-5" checked={weighTare} onChange={(e) => setWeighTare(e.target.checked)} />
                  Cân cả vỏ (−{fmtN(spec.tare_kg)} kg)
                </label>
              ) : null}
              <ul className="divide-y divide-slate-100">
                {weighs.map((w, i) => {
                  const t = w.useTare && spec?.tare_kg ? spec.tare_kg : 0
                  return (
                    <li key={i} className="flex items-center justify-between gap-2 py-1">
                      <span className="min-w-0 break-words">
                        • {fmtN(w.gross)}{t ? ` − vỏ ${fmtN(t)}` : ''} = <b>{fmtN(Math.max(0, w.gross - t))}</b> kg
                      </span>
                      <span className="flex shrink-0 gap-1">
                        {spec?.tare_kg ? (
                          <Button className="min-h-9 px-2 py-1 text-sm" onClick={() => setWeighs((ws) => ws.map((x, j) => (j === i ? { ...x, useTare: !x.useTare } : x)))}>
                            {w.useTare ? 'Bỏ trừ vỏ' : 'Trừ vỏ'}
                          </Button>
                        ) : null}
                        <Button kind="danger" className="min-h-9 px-2 py-1" aria-label={`Xoá lần cân ${i + 1}`} onClick={() => setWeighs((ws) => ws.filter((_, j) => j !== i))}>Xoá</Button>
                      </span>
                    </li>
                  )
                })}
              </ul>
            </div>
          </div>
        ) : (
          <>
            <div className="flex gap-2">
              <input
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
            <ul className="divide-y divide-slate-100">
              {lines.map((l, i) => (
                <li key={i} className="flex items-center justify-between gap-2 py-1">
                  <span className="min-w-0 break-words">+ {l.expr} = <b>{round4(l.value)}</b></span>
                  <Button kind="danger" className="min-h-9 px-2 py-1" aria-label={`Xoá dòng ${i + 1}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>Xoá</Button>
                </li>
              ))}
            </ul>
          </>
        )}
        {err && <Notice kind="error">{err}</Notice>}
        <div className="space-y-1 border-t border-slate-200 pt-2">
          {mode === 'pack' && packCalc && spec && (
            <p className="text-slate-700">
              {fmtN(packCount)} × {fmtN(spec.pack_size)}{weighs.length ? ` + ${fmtN(packCalc.loose_kg)}` : ''} = <b>{fmtN(packCalc.qty_counted)}</b> {target.uom}
            </p>
          )}
          <p className="text-3xl font-extrabold">{period ? 'Phần này' : 'Tổng'}: {round4(total)} <span className="text-base font-normal">{target.uom}</span></p>
          {period && <p className="text-lg">Tổng sau khi ghi = {round4(period.otherTotal)} + {round4(total)} = <b>{round4(grand)}</b></p>}
          <p className={`text-xl font-bold ${LEVEL_CLASS[level]}`}>
            Lệch: {round4(diff)}{level === 'within' ? <span className="text-base font-normal"> ({LEVEL_TEXT[level]})</span> : null}
          </p>
        </div>
        <Field label="Giờ kiểm">
          <input className={inputClass} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
        </Field>
        <Field label="Ghi chú">
          <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          <Button kind="primary" className="flex-1" disabled={busy || !canSave} onClick={save}>{editing ? 'Lưu sửa' : 'Lưu kiểm'}</Button>
          <Button className="flex-1" onClick={onClose}>Đóng</Button>
        </div>
      </div>
    </div>
  )
}
