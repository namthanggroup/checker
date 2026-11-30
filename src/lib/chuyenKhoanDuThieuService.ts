import sql from 'mssql';
import {
  normalizeDriverCode,
  normalizeDriverDisplayText,
} from '@/lib/driverCodeNormalizer';

let ckTableEnsured = false;

export interface ChuyenKhoanDuThieuRecord {
  id: number;
  caDoiSoat: string;
  soHieuXe: string;
  hoTenMaNhanVien: string;
  maNhanVien: string;
  soTien: number;
  ghiChu: string;
  congTyId: number | null;
  khuVuc: string;
  nguoiTao: string;
  ngayTao: string | Date | null;
  ngayCapNhat: string | Date | null;
}

export async function ensureChuyenKhoanDuThieuTable(pool: sql.ConnectionPool): Promise<void> {
  if (ckTableEnsured) return;
  await pool.request().query(`
    IF OBJECT_ID('[checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu]', 'U') IS NULL
    BEGIN
      CREATE TABLE [checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu] (
        id INT IDENTITY(1,1) PRIMARY KEY,
        caDoiSoat VARCHAR(20) NOT NULL,
        soHieuXe NVARCHAR(50) NULL,
        hoTenMaNhanVien NVARCHAR(255) NOT NULL,
        maNhanVien NVARCHAR(50) NULL,
        soTien DECIMAL(18, 2) NOT NULL DEFAULT 0,
        ghiChu NVARCHAR(500) NULL,
        congTyId INT NULL,
        khuVuc NVARCHAR(100) NULL,
        nguoiTao NVARCHAR(100) NULL,
        ngayTao DATETIME NOT NULL DEFAULT GETDATE(),
        ngayCapNhat DATETIME NOT NULL DEFAULT GETDATE()
      );
      CREATE NONCLUSTERED INDEX IX_ChuyenKhoanDuThieu_CaDoiSoat
        ON [checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu](caDoiSoat, maNhanVien);
    END
  `);
  ckTableEnsured = true;
}

/**
 * Chuẩn hóa chuỗi ngày đối soát sang YYYY-MM-DD
 */
export function normalizeCaDoiSoatKey(val: unknown): string {
  const s = String(val || '').trim();
  if (!s) return '';
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const vn = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
  if (vn) {
    return `${vn[3]}-${vn[2].padStart(2, '0')}-${vn[1].padStart(2, '0')}`;
  }
  return s;
}

/**
 * Chuẩn hóa chuỗi Họ tên - Mã nhân viên để so khớp chính xác (chuyển mọi dấu gạch ngang dài/ngắn, gộp khoảng trắng, viết hoa)
 */
export function normalizeDriverDisplay(val: unknown): string {
  const cleaned = String(val || '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s*-\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  return normalizeDriverDisplayText(cleaned);
}

/**
 * Bóc tách phần Họ tên thuần (bỏ phần "- MÃ NV" hoặc "(MÃ NV)") để fallback khớp khi chỉ nhập tên
 */
export function extractDriverNameOnly(val: unknown): string {
  return String(val || '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/\s*-\s*[A-Za-z0-9_]+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

/**
 * Bóc tách Mã nhân viên từ chuỗi "HUỲNH VĂN HIẾU - RG3410" hoặc "HUỲNH VĂN HIẾU (RG3410)" hoặc "RG3410"
 * Tự động chuẩn hóa thêm 'B' (VD: RG3410 -> RGB3410, PQB0001 -> PQB0001)
 */
export function extractMaNhanVienFromText(val: unknown): string {
  const raw = String(val || '').replace(/[\u2010-\u2015\u2212]/g, '-').trim();
  if (!raw) return '';

  // Dạng "... (RG3410)"
  const paren = raw.match(/\(([A-Za-z0-9_-]{2,25})\)\s*$/);
  if (paren) {
    return normalizeDriverCode(paren[1].replace(/[-.\s]/g, '').toUpperCase());
  }

  // Dạng "HUỲNH VĂN HIẾU - RG3410"
  const dash = raw.match(/-\s*([A-Za-z0-9_]{2,25})\s*$/);
  if (dash) {
    const candidate = dash[1].replace(/[-.\s]/g, '').toUpperCase();
    // Đảm bảo không nhầm với một số tiền thuần (VD "- 10000")
    if (/[A-Z]/.test(candidate)) {
      return normalizeDriverCode(candidate);
    }
  }

  // Dạng chỉ nhập trực tiếp mã nhân viên "RG3410", "RGB3410", "CM0361", "PQB0001"...
  const compact = raw.replace(/[-.\s]/g, '').toUpperCase();
  if (/^[A-Z]{1,5}\d{2,10}$/.test(compact)) {
    return normalizeDriverCode(compact);
  }

  return '';
}

export function inferCongTyIdFromPrefix(code?: string | null): number | null {
  const clean = String(code || '').replace(/[-.\s]/g, '').toUpperCase();
  if (!clean) return null;
  if (clean.startsWith('AG')) return 1;
  if (clean.startsWith('RG') || clean.startsWith('KG') || clean.startsWith('TH')) return 2;
  if (clean.startsWith('VL') || clean.startsWith('CT')) return 3;
  if (clean.startsWith('BL') || clean.startsWith('ST') || clean.startsWith('HG')) return 4;
  if (clean.startsWith('CM') || /^\d+$/.test(clean)) return 5;
  if (clean.startsWith('PQ')) return 6;
  return null;
}

export function isEntryMatchingKhuVuc(
  entry: { soHieuXe?: string | null; maNhanVien?: string | null; khuVuc?: string | null },
  khuVucFilter?: string | null
): boolean {
  if (!khuVucFilter || khuVucFilter === 'ALL') return true;
  const kv = khuVucFilter.toLowerCase().trim();
  const entryKv = String(entry.khuVuc || '').toLowerCase().trim();
  if (entryKv && (entryKv.includes(kv) || kv.includes(entryKv))) return true;

  const cid =
    inferCongTyIdFromPrefix(entry.soHieuXe) ?? inferCongTyIdFromPrefix(entry.maNhanVien);
  if (kv.includes('an giang')) return cid === 1;
  if (kv.includes('rạch giá') || kv.includes('rach gia') || kv.includes('kiên giang')) return cid === 2;
  if (kv.includes('vĩnh long') || kv.includes('vinh long') || kv.includes('cần thơ')) return cid === 3;
  if (kv.includes('bạc liêu') || kv.includes('bac lieu') || kv.includes('sóc trăng') || kv.includes('hậu giang')) return cid === 4;
  if (kv.includes('cà mau') || kv.includes('ca mau')) return cid === 5;
  if (kv.includes('phú quốc') || kv.includes('phu quoc')) return cid === 6;
  return true;
}

/**
 * Phân tích 1 dòng nhập/dán nhanh, hỗ trợ:
 * - "HUỲNH VĂN HIẾU - RG3410 (-10.000)"
 * - "HUỲNH VĂN HIẾU - RG3410 -10.000"
 * - "RG7243 | HUỲNH VĂN HIẾU - RG3410 | -10.000 | CK dư ca 14/11"
 * - Copy từ Excel (phân tách bằng Tab \t)
 */
export function parseQuickAdjustmentLine(rawLine: string): {
  soHieuXe?: string;
  hoTenMaNhanVien: string;
  soTien: number;
  ghiChu?: string;
} | null {
  const line = String(rawLine || '').trim();
  if (!line) return null;

  const parseSignedMoney = (s: string): number | null => {
    const t = String(s || '').trim();
    if (!t) return null;
    // Hỗ trợ "(-10.000)", "(10.000)" -> nếu có dấu trừ bên trong thì âm, hoặc "+10.000" -> dương
    const unwrapped = t.replace(/^\((.*)\)$/, '$1').trim();
    const isNeg = unwrapped.startsWith('-') || unwrapped.startsWith('–') || unwrapped.startsWith('—');
    const isPos = unwrapped.startsWith('+');
    const cleaned = unwrapped
      .replace(/^[+\-–—]\s*/, '')
      .replace(/[^\d]/g, '');
    if (!cleaned) return null;
    const val = Number(cleaned);
    if (!Number.isFinite(val) || val === 0) return val === 0 ? 0 : null;
    if (isNeg) return -val;
    if (isPos) return val;
    return val;
  };

  // 1. Trường hợp phân tách bằng Tab (\t) hoặc dấu gạch đứng (|) từ Excel
  if (line.includes('\t') || line.includes('|')) {
    const parts = line
      .split(/\t|\|/)
      .map((p) => p.trim())
      .filter((p) => p !== '');
    if (parts.length >= 2) {
      // Thử tìm cột số tiền
      for (let i = 1; i < parts.length; i++) {
        const money = parseSignedMoney(parts[i]);
        if (money !== null && !/[A-Za-z]/.test(parts[i].replace(/đ|vnd|vnđ/gi, ''))) {
          let soHieuXe = '';
          let driver = parts[0];
          if (i >= 2) {
            soHieuXe = parts[0].toUpperCase();
            driver = parts[1];
          }
          const ghiChu = parts.slice(i + 1).join(' | ');
          return {
            soHieuXe: soHieuXe || undefined,
            hoTenMaNhanVien: driver,
            soTien: money,
            ghiChu: ghiChu || undefined,
          };
        }
      }
    }
  }

  // 2. Trường hợp "HUỲNH VĂN HIẾU - RG3410 (-10.000) [ghi chú]"
  const parenMoneyMatch = line.match(/^(.*?)\s*\(\s*([+\-–—]?\s*\d[\d.,]*)\s*(?:đ|₫|vnd|vnđ)?\s*\)\s*(.*)$/i);
  if (parenMoneyMatch) {
    const driverPart = parenMoneyMatch[1].trim();
    const moneyVal = parseSignedMoney(parenMoneyMatch[2]);
    const notePart = parenMoneyMatch[3].trim();
    if (driverPart && moneyVal !== null) {
      return {
        hoTenMaNhanVien: driverPart,
        soTien: moneyVal,
        ghiChu: notePart || undefined,
      };
    }
  }

  // 3. Trường hợp "HUỲNH VĂN HIẾU - RG3410 -10.000" hoặc "HUỲNH VĂN HIẾU - RG3410 +15.000"
  const trailingMoneyMatch = line.match(/^(.*?)\s+([+\-–—]\s*\d[\d.,]*|\d{1,3}(?:[.,]\d{3})+|\d{4,})\s*(?:đ|₫|vnd|vnđ)?$/i);
  if (trailingMoneyMatch) {
    const driverPart = trailingMoneyMatch[1].replace(/[,:;]\s*$/, '').trim();
    const moneyVal = parseSignedMoney(trailingMoneyMatch[2]);
    if (driverPart && moneyVal !== null) {
      return {
        hoTenMaNhanVien: driverPart,
        soTien: moneyVal,
      };
    }
  }

  return null;
}

export async function getChuyenKhoanDuThieuRows(
  pool: sql.ConnectionPool,
  caDoiSoat: string
): Promise<ChuyenKhoanDuThieuRecord[]> {
  const normCa = normalizeCaDoiSoatKey(caDoiSoat);
  if (!normCa) return [];
  try {
    await ensureChuyenKhoanDuThieuTable(pool);
    const res = await pool
      .request()
      .input('caDoiSoat', sql.VarChar(20), normCa)
      .query(`
        SELECT
          id,
          caDoiSoat,
          ISNULL(soHieuXe, '') AS soHieuXe,
          ISNULL(hoTenMaNhanVien, '') AS hoTenMaNhanVien,
          ISNULL(maNhanVien, '') AS maNhanVien,
          ISNULL(soTien, 0) AS soTien,
          ISNULL(ghiChu, '') AS ghiChu,
          congTyId,
          ISNULL(khuVuc, '') AS khuVuc,
          ISNULL(nguoiTao, '') AS nguoiTao,
          ngayTao,
          ngayCapNhat
        FROM [checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu] WITH (NOLOCK)
        WHERE caDoiSoat = @caDoiSoat
        ORDER BY id DESC
      `);
    return (res.recordset || []).map((r: any) => ({
      id: Number(r.id),
      caDoiSoat: String(r.caDoiSoat || normCa),
      soHieuXe: String(r.soHieuXe || '').trim(),
      hoTenMaNhanVien: normalizeDriverDisplayText(String(r.hoTenMaNhanVien || '').trim()),
      maNhanVien: normalizeDriverCode(String(r.maNhanVien || '').trim()),
      soTien: Number(r.soTien || 0),
      ghiChu: String(r.ghiChu || '').trim(),
      congTyId: r.congTyId != null ? Number(r.congTyId) : null,
      khuVuc: String(r.khuVuc || '').trim(),
      nguoiTao: String(r.nguoiTao || '').trim(),
      ngayTao: r.ngayTao || null,
      ngayCapNhat: r.ngayCapNhat || null,
    }));
  } catch (err: any) {
    console.warn('Lỗi truy vấn duLieuChuyenKhoanDuThieu:', err?.message || err);
    return [];
  }
}

/**
 * Khớp bản ghi Chuyển khoản dư - thiếu với dòng ShiftWorks tương ứng trong ca
 */
export function findMatchingShiftWork<T extends {
  soHieuXe?: string;
  hoTenMaNhanVien?: string;
  maNhanVien?: string;
  tongTienThucThuGoc?: number;
  tongTienThucThu?: number;
  doanhThuThucTe?: number;
}>(
  entry: { soHieuXe?: string | null; hoTenMaNhanVien?: string | null; maNhanVien?: string | null },
  shiftWorks: T[]
): T | null {
  if (!shiftWorks || shiftWorks.length === 0) return null;

  const entryCar = String(entry.soHieuXe || '').trim().toUpperCase();
  const entryMaNV = extractMaNhanVienFromText(entry.maNhanVien || entry.hoTenMaNhanVien);
  const entryNorm = normalizeDriverDisplay(entry.hoTenMaNhanVien);
  const entryNameOnly = extractDriverNameOnly(entry.hoTenMaNhanVien);

  const pickBest = (candidates: T[]): T | null => {
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];
    return [...candidates].sort((a, b) => {
      const aRev = Number(a.tongTienThucThuGoc ?? a.tongTienThucThu ?? 0) + Number(a.doanhThuThucTe ?? 0);
      const bRev = Number(b.tongTienThucThuGoc ?? b.tongTienThucThu ?? 0) + Number(b.doanhThuThucTe ?? 0);
      return bRev - aRev;
    })[0];
  };

  // 1. Khớp chính xác cả Số hiệu xe + Mã nhân viên (nếu bản ghi chỉ định rõ xe)
  if (entryCar && entryMaNV) {
    const exactCarMa = shiftWorks.filter((sw) => {
      const swCars = String(sw.soHieuXe || '').toUpperCase().split(/[,/]/).map((s) => s.trim()).filter(Boolean);
      const swMa = (sw.maNhanVien || extractMaNhanVienFromText(sw.hoTenMaNhanVien)).toUpperCase();
      return swCars.includes(entryCar) && swMa === entryMaNV;
    });
    if (exactCarMa.length > 0) return pickBest(exactCarMa);
  }

  // 2. Khớp chính xác cả Số hiệu xe + Họ tên - Mã NV
  if (entryCar && entryNorm) {
    const exactCarNorm = shiftWorks.filter((sw) => {
      const swCars = String(sw.soHieuXe || '').toUpperCase().split(/[,/]/).map((s) => s.trim()).filter(Boolean);
      return swCars.includes(entryCar) && normalizeDriverDisplay(sw.hoTenMaNhanVien) === entryNorm;
    });
    if (exactCarNorm.length > 0) return pickBest(exactCarNorm);
  }

  // 3. Khớp theo Mã nhân viên (VD: RG3410) -> chính xác nhất ngay cả khi gõ lệch dấu tiếng Việt ở họ tên
  if (entryMaNV) {
    const byMa = shiftWorks.filter((sw) => {
      const swMa = (sw.maNhanVien || extractMaNhanVienFromText(sw.hoTenMaNhanVien)).toUpperCase();
      return swMa === entryMaNV;
    });
    if (byMa.length > 0) return pickBest(byMa);
  }

  // 4. Khớp theo chuỗi chuẩn hóa đầy đủ "HỌ TÊN - MÃ NV"
  if (entryNorm) {
    const byNorm = shiftWorks.filter(
      (sw) => normalizeDriverDisplay(sw.hoTenMaNhanVien) === entryNorm
    );
    if (byNorm.length > 0) return pickBest(byNorm);
  }

  // 5. Fallback an toàn: nếu người dùng chỉ nhập Họ tên không kèm mã NV và trong ca chỉ có DUY NHẤT 1 lái xe trùng tên đó
  if (entryNameOnly && !entryMaNV) {
    const byName = shiftWorks.filter(
      (sw) => extractDriverNameOnly(sw.hoTenMaNhanVien) === entryNameOnly
    );
    if (byName.length === 1) return byName[0];
  }

  return null;
}
