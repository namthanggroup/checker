/**
 * Chuẩn hóa Mã nhân viên của LÁI XE trên toàn hệ thống AppChecker:
 * Thêm chữ 'B' vào trước dãy số đối với 9 đầu mã chi nhánh:
 * RG, PQ, VL, BL, ST, CM, AG, CT, HG
 *
 * Ví dụ:
 * - RG0001  -> RGB0001
 * - PQB0001 -> PQB0001 (giữ nguyên)
 * - PQ0002  -> PQB0002
 * - VL0001  -> VLB0001
 * - BL0001  -> BLB0001, ST0001 -> STB0001, CM0001 -> CMB0001,
 *   AG0001  -> AGB0001, CT0001 -> CTB0001, HG0001 -> HGB0001
 * - Các mã đặc biệt (PQA001, RGA0386, PQCT01/2025, ...) giữ nguyên.
 *
 * LƯU Ý QUAN TRỌNG: CHỈ dùng cho cột Mã nhân viên / Mã tài xế / Mã lái xe.
 * TUYỆT ĐỐI KHÔNG dùng cho Số hiệu xe / Số tài (soHieu, soTai).
 */

export const DRIVER_BRANCH_PREFIXES = [
  'RG',
  'PQ',
  'VL',
  'BL',
  'ST',
  'CM',
  'AG',
  'CT',
  'HG',
] as const;

const ADD_B_REGEX = /^(RG|PQ|VL|BL|ST|CM|AG|CT|HG)-?(\d+)$/i;
const HAS_B_HYPHEN_REGEX = /^(RG|PQ|VL|BL|ST|CM|AG|CT|HG)B-(\d+)$/i;
const STRIP_B_REGEX = /^(RG|PQ|VL|BL|ST|CM|AG|CT|HG)B(\d+)$/i;

/**
 * Chuẩn hóa 1 mã nhân viên lái xe đơn lẻ (thêm 'B' trước phần số nếu chưa có).
 */
export function normalizeDriverCode(raw?: string | null): string {
  if (raw === undefined || raw === null) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';

  const compact = trimmed.replace(/\s+/g, '').toUpperCase();
  const addMatch = compact.match(ADD_B_REGEX);
  if (addMatch) {
    return `${addMatch[1].toUpperCase()}B${addMatch[2]}`;
  }
  const bHyphen = compact.match(HAS_B_HYPHEN_REGEX);
  if (bHyphen) {
    return `${bHyphen[1].toUpperCase()}B${bHyphen[2]}`;
  }
  return trimmed.toUpperCase();
}

/**
 * Bóc chữ 'B' khỏi mã lái xe (VD: RGB0001 -> RG0001) để hỗ trợ tìm kiếm ngược
 * trên các bảng nguồn ngoài (như nhatKyCaXe hoặc nhanVien cũ chưa thêm B).
 */
export function stripDriverCodeB(raw?: string | null): string {
  if (raw === undefined || raw === null) return '';
  const compact = String(raw).trim().replace(/\s+/g, '').toUpperCase();
  if (!compact) return '';
  const m = compact.match(STRIP_B_REGEX);
  if (m) {
    return `${m[1].toUpperCase()}${m[2]}`;
  }
  return compact;
}

/**
 * So sánh 2 mã nhân viên lái xe bất kể bên có 'B' hay chưa có 'B'.
 */
export function isSameDriverCode(a?: string | null, b?: string | null): boolean {
  const na = normalizeDriverCode(a);
  const nb = normalizeDriverCode(b);
  return Boolean(na && nb && na === nb);
}

/**
 * Chuẩn hóa phần mã nhân viên nằm trong chuỗi hiển thị kiểu:
 * - "NGÔ THANH TÙNG - CM0526" -> "NGÔ THANH TÙNG - CMB0526"
 * - "HUỲNH VĂN HIẾU (RG3410)" -> "HUỲNH VĂN HIẾU (RGB3410)"
 * - "RG0001" -> "RGB0001"
 */
export function normalizeDriverNameUpper(raw?: string | null): string {
  if (raw === undefined || raw === null) return '';
  return String(raw).trim().toUpperCase();
}

export function normalizeDriverDisplayText(raw?: string | null): string {
  if (raw === undefined || raw === null) return '';
  const s = String(raw).trim().toUpperCase();
  if (!s) return '';

  // 1. Dạng "... (RG3410)" ở cuối chuỗi
  const parenMatch = s.match(/^(.*?)\(\s*([A-Za-z]{2}-?\d+)\s*\)\s*$/);
  if (parenMatch) {
    const normCode = normalizeDriverCode(parenMatch[2]);
    const prefixText = parenMatch[1].trimEnd();
    return prefixText ? `${prefixText} (${normCode})` : `(${normCode})`;
  }

  // 2. Dạng "HỌ TÊN - RG3410" ở cuối chuỗi
  const dashMatch = s.match(/^(.*?)(?:\s*[\u2010-\u2015\u2212-]\s*)([A-Za-z]{2}-?\d+)\s*$/);
  if (dashMatch) {
    const normCode = normalizeDriverCode(dashMatch[2]);
    return `${dashMatch[1].trim()} - ${normCode}`;
  }

  // 3. Dạng chỉ có mã nhân viên đơn lẻ
  if (ADD_B_REGEX.test(s.replace(/\s+/g, ''))) {
    return normalizeDriverCode(s);
  }

  return s;
}

/**
 * Biểu thức SQL Server chuẩn hóa cột mã nhân viên lái xe ngay trong câu SELECT:
 * RG0001 -> RGB0001, PQB0001 -> PQB0001, NULL -> NULL.
 */
export function sqlNormalizeDriverCode(colExpr: string): string {
  return `(CASE
    WHEN LEFT(UPPER(LTRIM(RTRIM(${colExpr}))), 2) IN ('RG','PQ','VL','BL','ST','CM','AG','CT','HG')
         AND LEN(LTRIM(RTRIM(${colExpr}))) >= 3
         AND PATINDEX('%[^0-9]%', SUBSTRING(LTRIM(RTRIM(${colExpr})), 3, 50)) = 0
    THEN UPPER(LEFT(LTRIM(RTRIM(${colExpr})), 2)) + 'B' + SUBSTRING(LTRIM(RTRIM(${colExpr})), 3, 50)
    ELSE LTRIM(RTRIM(${colExpr}))
  END)`;
}

/**
 * Biểu thức SQL Server tạo mã đối ứng (có B <-> không B) để LEFT JOIN SARGABLE (Index Seek)
 * vào [nhansu-namthang].[dbo].[nhanVien] mà không làm chậm truy vấn:
 * - Nếu cột đang là 'RGB0001' -> trả về 'RG0001'
 * - Nếu cột đang là 'RG0001'  -> trả về 'RGB0001'
 */
export function sqlAltDriverCodeForJoin(colExpr: string): string {
  return `(CASE
    WHEN UPPER(LTRIM(RTRIM(${colExpr}))) LIKE '[A-Z][A-Z]B[0-9]%'
         AND LEFT(UPPER(LTRIM(RTRIM(${colExpr}))), 2) IN ('RG','PQ','VL','BL','ST','CM','AG','CT','HG')
         AND PATINDEX('%[^0-9]%', SUBSTRING(LTRIM(RTRIM(${colExpr})), 4, 50)) = 0
    THEN UPPER(LEFT(LTRIM(RTRIM(${colExpr})), 2)) + SUBSTRING(LTRIM(RTRIM(${colExpr})), 4, 50)
    WHEN LEFT(UPPER(LTRIM(RTRIM(${colExpr}))), 2) IN ('RG','PQ','VL','BL','ST','CM','AG','CT','HG')
         AND LEN(LTRIM(RTRIM(${colExpr}))) >= 3
         AND PATINDEX('%[^0-9]%', SUBSTRING(LTRIM(RTRIM(${colExpr})), 3, 50)) = 0
    THEN UPPER(LEFT(LTRIM(RTRIM(${colExpr})), 2)) + 'B' + SUBSTRING(LTRIM(RTRIM(${colExpr})), 3, 50)
    ELSE NULL
  END)`;
}
