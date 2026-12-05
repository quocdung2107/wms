import { useMemo, useState } from 'react'
import {
  deleteSkuPack, distinctSkus, getCountSettings, listSkuPacks, listSkuTolerances, saveSkuPack, setCountSettings,
  setDefaultSkuPack, setSkuTolerance,
} from '../../shared/inventory/repo.ts'
import { fmtN, groupSpecs, normalizeNumInput, packKey, type CountSettings, type PackSpec, type SkuTolerance } from '../../shared/inventory/pack.ts'
import { Button, Card, Field, inputClass, Notice, useLoad } from '../../shared/ui/ui.tsx'
import { ClearableInput } from '../../shared/ui/ClearableInput.tsx'
import { confirmDialog } from '../../shared/ui/Dialog.tsx'
import PackWizard from './PackWizard.tsx'

const PACK_NAMES = ['Bao', 'Thùng', 'Phi', 'Jumbo', 'Tank', 'Can']

/** "" = null; số dương; còn lại NaN (báo lỗi). */
const numField = (s: string): number | null => {
  const t = normalizeNumInput(s.trim())
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) && n > 0 ? n : NaN
}
const show = (n: number | null | undefined) => (n == null ? '' : String(n))

function GeneralCard({ settings, onSaved }: { settings: CountSettings; onSaved: (m: string) => void }) {
  const [enabled, setEnabled] = useState(settings.enabled)
  const [pct, setPct] = useState(show(settings.tol_pct))
  const [kg, setKg] = useState(show(settings.tol_kg))
  const [err, setErr] = useState('')
  async function save() {
    const p = numField(pct)
    const k = numField(kg)
    if (Number.isNaN(p) || Number.isNaN(k)) return setErr('Ngưỡng phải là số lớn hơn 0, hoặc để trống')
    setErr('')
    await setCountSettings({ enabled, tol_pct: p, tol_kg: k })
    onSaved('Đã lưu cài đặt chung.')
  }
  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-semibold">Cài đặt chung</h2>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" className="size-5" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Kiểm theo quy cách (bao nguyên + cân lẻ)
      </label>
      <p className="text-sm text-slate-600">Tắt: ô kiểm nhập kg như cũ. SKU chưa có quy cách luôn nhập kg.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Ngưỡng lệch chấp nhận (% tồn sổ)">
          <input className={inputClass} inputMode="decimal" value={pct} placeholder="vd 0,5 — trống = không dùng" onChange={(e) => setPct(e.target.value)} />
        </Field>
        <Field label="Ngưỡng lệch chấp nhận (kg)">
          <input className={inputClass} inputMode="decimal" value={kg} placeholder="vd 2 — trống = không dùng" onChange={(e) => setKg(e.target.value)} />
        </Field>
      </div>
      <p className="text-sm text-slate-600">
        Có cả hai thì lấy mức lớn hơn. Lệch trong ngưỡng hiện màu vàng, vượt ngưỡng màu đỏ. Ngưỡng chỉ đổi màu, không đổi số lệch.
      </p>
      {err && <Notice kind="error">{err}</Notice>}
      <Button kind="primary" onClick={() => save().catch((e) => setErr(String(e)))}>Lưu cài đặt chung</Button>
    </Card>
  )
}

type Draft = { id?: number; sku: string; name: string; size: string; tare: string; isDefault: boolean }
const EMPTY: Draft = { sku: '', name: 'Bao', size: '', tare: '', isDefault: false }

function SpecForm({ draft, setDraft, skus, onSaved }: { draft: Draft; setDraft: (d: Draft) => void; skus: { sku: string; description: string }[]; onSaved: (m: string) => void }) {
  const [err, setErr] = useState('')
  async function save() {
    const size = numField(draft.size)
    const tare = numField(draft.tare)
    if (!draft.sku.trim()) return setErr('Nhập SKU')
    if (size == null || Number.isNaN(size)) return setErr('Quy cách phải là số lớn hơn 0')
    if (Number.isNaN(tare)) return setErr('Khối lượng vỏ phải là số lớn hơn 0, hoặc để trống')
    setErr('')
    const spec: PackSpec = {
      id: draft.id, sku_key: packKey(draft.sku), sku: draft.sku.trim(), pack_name: draft.name.trim() || 'Bao',
      pack_size: size, tare_kg: tare, is_default: draft.isDefault,
    }
    await saveSkuPack(spec)
    setDraft(EMPTY)
    onSaved(`Đã lưu quy cách ${spec.pack_name} ${fmtN(size)} cho ${spec.sku}.`)
  }
  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-semibold">{draft.id != null ? 'Sửa quy cách' : 'Thêm quy cách'}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="SKU / Mã">
          <ClearableInput wrapClass="block" className={inputClass} value={draft.sku} list="pack-skus" autoComplete="off" onChange={(e) => setDraft({ ...draft, sku: e.target.value })} />
          <datalist id="pack-skus">{skus.map((s) => <option key={s.sku} value={s.sku}>{s.description}</option>)}</datalist>
        </Field>
        <Field label="Tên bao bì">
          <input className={inputClass} value={draft.name} list="pack-names" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <datalist id="pack-names">{PACK_NAMES.map((n) => <option key={n} value={n} />)}</datalist>
        </Field>
        <Field label="Quy cách (kg/đơn vị)">
          <input className={inputClass} inputMode="decimal" value={draft.size} placeholder="vd 25" onChange={(e) => setDraft({ ...draft, size: e.target.value })} />
        </Field>
        <Field label="Khối lượng vỏ (kg)">
          <input className={inputClass} inputMode="decimal" value={draft.tare} placeholder="trống = không có" onChange={(e) => setDraft({ ...draft, tare: e.target.value })} />
        </Field>
        <label className="flex min-h-11 items-center gap-2 self-end">
          <input type="checkbox" className="size-5" checked={draft.isDefault} onChange={(e) => setDraft({ ...draft, isDefault: e.target.checked })} />
          Mặc định
        </label>
      </div>
      {err && <Notice kind="error">{err}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button kind="primary" onClick={() => save().catch((e) => setErr(String(e)))}>Lưu</Button>
        {draft.id != null && <Button onClick={() => setDraft(EMPTY)}>Huỷ sửa</Button>}
      </div>
    </Card>
  )
}

function ToleranceRow({ sku, skuKey, current, onSaved }: { sku: string; skuKey: string; current?: SkuTolerance; onSaved: (m: string) => void }) {
  const [pct, setPct] = useState(show(current?.tol_pct))
  const [kg, setKg] = useState(show(current?.tol_kg))
  const [err, setErr] = useState('')
  async function save() {
    const p = numField(pct)
    const k = numField(kg)
    if (Number.isNaN(p) || Number.isNaN(k)) return setErr('Số lớn hơn 0 hoặc để trống')
    setErr('')
    await setSkuTolerance({ sku_key: skuKey, sku, tol_pct: p, tol_kg: k })
    onSaved(p == null && k == null ? `${sku}: dùng ngưỡng chung.` : `${sku}: đã lưu ngưỡng riêng.`)
  }
  return (
    <div className="space-y-1">
      <p className="text-sm text-slate-600">Ngưỡng riêng (trống cả hai = dùng ngưỡng chung)</p>
      <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
        <input className={inputClass} inputMode="decimal" value={pct} placeholder="%" aria-label={`Ngưỡng % của ${sku}`} onChange={(e) => setPct(e.target.value)} />
        <input className={inputClass} inputMode="decimal" value={kg} placeholder="kg" aria-label={`Ngưỡng kg của ${sku}`} onChange={(e) => setKg(e.target.value)} />
        <Button onClick={() => save().catch((e) => setErr(String(e)))}>Lưu ngưỡng</Button>
      </div>
      {err && <p className="text-sm text-red-700">{err}</p>}
    </div>
  )
}

export default function PackSettingsPage() {
  const settings = useLoad(getCountSettings, [])
  const packs = useLoad(() => listSkuPacks(), [])
  const tols = useLoad(listSkuTolerances, [])
  const skus = useLoad(distinctSkus, [])
  const [file, setFile] = useState<File | null>(null)
  const [msg, setMsg] = useState('')
  const [q, setQ] = useState('')
  const [draft, setDraft] = useState<Draft>(EMPTY)

  const descOf = useMemo(() => new Map((skus.data ?? []).map((s) => [packKey(s.sku), s.description])), [skus.data])
  const tolOf = useMemo(() => new Map((tols.data ?? []).map((t) => [t.sku_key, t])), [tols.data])
  const groups = useMemo(() => {
    const needle = q.trim().toUpperCase()
    return [...groupSpecs(packs.data ?? [])].filter(([k, g]) => !needle || k.includes(needle.replace(/\s+/g, '')) || g[0].sku.toUpperCase().includes(needle) || (descOf.get(k) ?? '').toUpperCase().includes(needle))
  }, [packs.data, q, descOf])

  const done = (m: string) => { setMsg(m); packs.reload(); tols.reload(); settings.reload() }

  return (
    <div className="space-y-4">
      <p className="text-slate-600">
        Quy cách đóng gói theo SKU (Bao 25 kg, Phi 195 kg vỏ 20…) để kiểm theo bao nguyên + cân lẻ. Một SKU có thể có nhiều mức; mức mặc định
        được chọn sẵn khi kiểm.
      </p>
      {msg && <Notice>{msg}</Notice>}
      {settings.data && <GeneralCard key={JSON.stringify(settings.data)} settings={settings.data} onSaved={done} />}

      {file ? (
        <PackWizard file={file} onDone={(m) => { setFile(null); done(m) }} onCancel={() => setFile(null)} />
      ) : (
        <Card className="space-y-2">
          <h2 className="text-lg font-semibold">Nạp từ Excel</h2>
          <p className="text-sm text-slate-600">File có cột Mã/SKU và Quy cách; tuỳ chọn Tên bao bì và Khối lượng vỏ. Có thể dùng thẳng biên bản kiểm kê cũ.</p>
          <input type="file" accept=".xlsx,.xls,.csv" className="block min-h-11" onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile(f); e.target.value = '' }} />
        </Card>
      )}

      <SpecForm draft={draft} setDraft={setDraft} skus={skus.data ?? []} onSaved={done} />

      <Card className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-lg font-semibold">Danh sách ({groups.length} SKU)</h2>
          <ClearableInput wrapClass="block w-full sm:w-72" className={inputClass} value={q} placeholder="Tìm SKU, tên hàng" onChange={(e) => setQ(e.target.value)} />
        </div>
        {packs.error && <Notice kind="error">{String(packs.error)}</Notice>}
        {!packs.loading && groups.length === 0 && <Notice>Chưa có quy cách nào. Thêm tay hoặc nạp từ Excel.</Notice>}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {groups.map(([k, g]) => (
            <div key={k} className="space-y-2 rounded-xl border border-slate-200 p-3">
              <div>
                <p className="font-bold">{g[0].sku}</p>
                {descOf.get(k) && <p className="text-sm text-slate-600">{descOf.get(k)}</p>}
              </div>
              <ul className="space-y-1">
                {g.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-3 py-1 text-sm ${s.is_default ? 'bg-brand-600 text-white' : 'bg-slate-100'}`}>
                      {s.pack_name} {fmtN(s.pack_size)}{s.tare_kg ? ` · vỏ ${fmtN(s.tare_kg)}` : ''}{s.is_default ? ' · mặc định' : ''}
                    </span>
                    {!s.is_default && <Button className="min-h-9 px-2 py-1 text-sm" onClick={() => setDefaultSkuPack(s.id!, k).then(() => done(`${s.sku}: đổi mặc định.`))}>Mặc định</Button>}
                    <Button className="min-h-9 px-2 py-1 text-sm" onClick={() => { setDraft({ id: s.id, sku: s.sku, name: s.pack_name, size: String(s.pack_size), tare: show(s.tare_kg), isDefault: s.is_default }); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>Sửa</Button>
                    <Button kind="danger" className="min-h-9 px-2 py-1 text-sm" onClick={async () => {
                      if (await confirmDialog(`Xoá quy cách ${s.pack_name} ${fmtN(s.pack_size)} của ${s.sku}? Phần đếm cũ giữ nguyên.`, { danger: true, okText: 'Xoá' })) {
                        await deleteSkuPack(s.id!, k)
                        done('Đã xoá.')
                      }
                    }}>Xoá</Button>
                  </li>
                ))}
              </ul>
              <ToleranceRow key={JSON.stringify(tolOf.get(k) ?? null)} sku={g[0].sku} skuKey={k} current={tolOf.get(k)} onSaved={done} />
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}
