// Bước 0 của lộ trình đồng bộ (xem Doc đánh giá): thêm mã định danh toàn cục `uid`
// (UUID v7) cho các bản ghi mà điện thoại tạo ra và sau này sẽ gửi lên máy tính.
// Chỉ THÊM cột, bảng và chỉ mục; không đổi hay xoá cột cũ, nên app cũ vẫn đọc được DB.
//
// Hàm thuần: nhận danh sách cột hiện có (PRAGMA table_info) và trả câu SQL, để test
// được dưới node mà không cần worker.
import { parseLocalStamp, uuidv7At } from './uuid7.ts'

/** Phiên bản schema đồng bộ. Tăng khi thêm bước nâng cấp mới (không bao giờ giảm). */
export const SYNC_SCHEMA_VERSION = 1

/** Bảng nhận cột uid, và cách lấy giờ tạo của từng dòng để uid giữ đúng thứ tự thời gian. */
export const UID_TABLES = [
  { table: 'count_periods', rowsSql: 'SELECT id, opened_at AS at FROM count_periods WHERE uid IS NULL ORDER BY opened_at IS NULL, opened_at, id' },
  { table: 'count_sessions', rowsSql: 'SELECT id, counted_at AS at FROM count_sessions WHERE uid IS NULL ORDER BY counted_at IS NULL, counted_at, id' },
  {
    table: 'count_lines',
    rowsSql: `SELECT l.id, s.counted_at AS at FROM count_lines l LEFT JOIN count_sessions s ON s.id = l.session_id
              WHERE l.uid IS NULL ORDER BY s.counted_at IS NULL, s.counted_at, l.session_id, l.seq, l.id`,
  },
  { table: 'picks', rowsSql: 'SELECT id, picked_at AS at FROM picks WHERE uid IS NULL ORDER BY picked_at IS NULL, picked_at, id' },
  { table: 'pick_orders', rowsSql: 'SELECT id, created_at AS at FROM pick_orders WHERE uid IS NULL ORDER BY created_at IS NULL, created_at, id' },
  {
    table: 'pick_order_lines',
    rowsSql: `SELECT l.id, o.created_at AS at FROM pick_order_lines l LEFT JOIN pick_orders o ON o.id = l.pick_order_id
              WHERE l.uid IS NULL ORDER BY o.created_at IS NULL, o.created_at, l.pick_order_id, l.id`,
  },
  { table: 'inventory_edits', rowsSql: 'SELECT id, at FROM inventory_edits WHERE uid IS NULL ORDER BY at IS NULL, at, id' },
] as const

export type UidTable = (typeof UID_TABLES)[number]['table']

/**
 * Câu SQL nâng cấp. `cols[table]` = tên cột hiện có của bảng (rỗng nếu bảng chưa có;
 * khi đó bỏ qua bảng đó). Chạy lại nhiều lần không đổi gì.
 */
export function syncUpgradeSql(cols: Partial<Record<UidTable, string[]>>): string[] {
  const out: string[] = [
    'CREATE TABLE IF NOT EXISTS schema_version (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL, updated_at TEXT)',
    // Hàng đợi lệnh gửi lên máy tính (bước 2-3). Tạo sẵn cho ổn định schema; bước 0 chưa ghi vào.
    `CREATE TABLE IF NOT EXISTS sync_outbox (uid TEXT PRIMARY KEY, kind TEXT NOT NULL, entity TEXT NOT NULL,
      entity_uid TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL, sent_at TEXT, acked_at TEXT)`,
    'CREATE INDEX IF NOT EXISTS idx_sync_outbox_pending ON sync_outbox(acked_at, uid)',
  ]
  for (const { table } of UID_TABLES) {
    const c = cols[table]
    if (!c?.length) continue
    if (!c.includes('uid')) out.push(`ALTER TABLE ${table} ADD COLUMN uid TEXT`)
    out.push(`CREATE UNIQUE INDEX IF NOT EXISTS idx_${table}_uid ON ${table}(uid)`)
  }
  return out
}

export const setSchemaVersionSql = (version: number, at: string) => ({
  sql: `INSERT INTO schema_version (id, version, updated_at) VALUES (1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET version = MAX(version, excluded.version), updated_at = excluded.updated_at`,
  bind: [version, at] as (string | number | null)[],
})

export interface BackfillRow { id: number; at: unknown }

/**
 * Cấp uid cho các dòng chưa có. Dòng phải đã sắp theo (giờ tạo, id), dòng thiếu giờ ở cuối. Mốc thời gian của
 * uid lấy từ giờ tạo thật của dòng; dòng thiếu giờ dùng mốc của dòng trước (hoặc `fallbackMs`).
 * Mốc không bao giờ lùi, nên thứ tự uid khớp thứ tự dòng; trong cùng mốc dùng bộ đếm.
 */
export function planUidBackfill(table: UidTable, rows: BackfillRow[], fallbackMs: number): { sql: string; bind: (string | number)[] }[] {
  let prev = -1
  let seq = 0
  const out: { sql: string; bind: (string | number)[] }[] = []
  for (const r of rows) {
    let ms = parseLocalStamp(r.at) ?? (prev >= 0 ? prev : fallbackMs)
    if (ms < prev) ms = prev
    if (ms === prev) {
      seq++
      if (seq > 0xfff) { ms++; seq = 0 }
    } else {
      seq = 0
    }
    prev = ms
    out.push({ sql: `UPDATE ${table} SET uid = ? WHERE id = ?`, bind: [uuidv7At(ms, seq), r.id] })
  }
  return out
}
