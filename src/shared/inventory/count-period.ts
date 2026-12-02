// Kỳ kiểm: hàm thuần (ảnh chụp dòng tồn, cộng phần đếm theo vị trí, trạng thái dòng).
// Không import repo/client để test được dưới node.

export interface SnapSource {
  lot_id?: number | null
  origin_lot_id?: number | null
  sku: string
  description: string
  uom_raw: string
  warehouse: string
  category: string
  location: string
  batch_no: string
  manuf_date: string
  receive_date: string
  expiry_date: string
  condition: string
  qty_system: number | null
}

export interface SnapshotLine {
  origin_lot_id: number | null
  sku: string
  description: string
  uom_raw: string
  warehouse: string
  category: string
  location: string
  batch_no: string
  manuf_date: string
  receive_date: string
  expiry_date: string
  condition: string
  qty_system: number
}

/** Phần đếm (một bản ghi count_sessions gắn kỳ kiểm). */
export interface CountPart {
  count_period_id: number | null
  origin_lot_id: number | null
  location: string // vị trí dòng lúc đếm
  count_location?: string | null // vị trí người dùng nhập
  qty_counted: number
}

export type LineStatus = 'unchecked' | 'diff' | 'match'

const r6 = (n: number) => Math.round(n * 1e6) / 1e6

export const originOf = (r: { lot_id?: number | null; origin_lot_id?: number | null }): number | null => r.origin_lot_id ?? r.lot_id ?? null

/** Một dòng ảnh chụp cho mỗi gốc; SL hệ thống = tổng qty_system các dòng cùng gốc. */
export function snapshotLines(rows: SnapSource[]): SnapshotLine[] {
  const groups = new Map<string, SnapSource[]>()
  rows.forEach((r, i) => {
    const o = originOf(r)
    const k = o === null ? `n${i}` : `o${o}`
    const g = groups.get(k)
    if (g) g.push(r)
    else groups.set(k, [r])
  })
  const out: SnapshotLine[] = []
  for (const g of groups.values()) {
    const o = originOf(g[0])
    const head = g.find((r) => r.lot_id != null && r.lot_id === o) ?? g[0]
    out.push({
      origin_lot_id: o,
      sku: head.sku, description: head.description, uom_raw: head.uom_raw, warehouse: head.warehouse, category: head.category,
      location: head.location, batch_no: head.batch_no, manuf_date: head.manuf_date, receive_date: head.receive_date,
      expiry_date: head.expiry_date, condition: head.condition,
      qty_system: r6(g.reduce((s, r) => s + (r.qty_system ?? 0), 0)),
    })
  }
  return out
}

/** Vị trí của phần đếm: count_location đã trim, bỏ trống thì lấy vị trí dòng lúc đếm. */
export const partLocation = (p: { location: string; count_location?: string | null }): string => {
  const c = (p.count_location ?? '').trim()
  return c || (p.location ?? '').trim()
}

/** Khoá (kỳ kiểm, gốc). */
export const partKey = (p: { count_period_id: number | null; origin_lot_id: number | null }) => `${p.count_period_id ?? ''}|${p.origin_lot_id ?? ''}`

/** Tổng đếm theo (kỳ kiểm, gốc). */
export function sumParts(parts: CountPart[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const p of parts) m.set(partKey(p), r6((m.get(partKey(p)) ?? 0) + p.qty_counted))
  return m
}

/** Cộng các phần cùng vị trí; giữ thứ tự xuất hiện đầu tiên. */
export function groupByLocation(parts: CountPart[]): { location: string; qty: number }[] {
  const m = new Map<string, number>()
  for (const p of parts) {
    const l = partLocation(p)
    m.set(l, r6((m.get(l) ?? 0) + p.qty_counted))
  }
  return [...m].map(([location, qty]) => ({ location, qty }))
}

export function lineStatus(snapshotQty: number, parts: { qty_counted: number }[]): LineStatus {
  if (!parts.length) return 'unchecked'
  const total = r6(parts.reduce((s, p) => s + p.qty_counted, 0))
  return total === r6(snapshotQty) ? 'match' : 'diff'
}
