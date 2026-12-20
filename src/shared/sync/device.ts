// Mã thiết bị: một UUID v7 tạo một lần trên mỗi máy, dùng để biết lệnh đồng bộ đến từ đâu.
// Lưu ở localStorage với khoá KHÔNG bắt đầu bằng `wa.`, vì file sao lưu mang theo các khoá
// `wa.*` (xem pickSettings): khôi phục backup sang máy khác không được nhân bản mã thiết bị.
import { isUuidv7, uuidv7 } from './uuid7.ts'

export const DEVICE_ID_KEY = 'wms.deviceId'

export function getDeviceId(storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): string {
  const cur = storage.getItem(DEVICE_ID_KEY)
  if (isUuidv7(cur)) return cur
  const id = uuidv7()
  storage.setItem(DEVICE_ID_KEY, id)
  return id
}
