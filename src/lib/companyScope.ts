// Shared Company Scoping Utilities (usable in both Server & Client components)

export interface CompanyScopeInfo {
  congTyId: number;
  maCongTy: string;
  tenCongTy: string;
  khuVucs: string[];
  soHieuPrefixes: string[];
}

export const COMPANY_SCOPES: Record<number, CompanyScopeInfo> = {
  1: {
    congTyId: 1,
    maCongTy: 'CN_NTRG',
    tenCongTy: 'CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ',
    khuVucs: ['An Giang'],
    soHieuPrefixes: ['AG'],
  },
  2: {
    congTyId: 2,
    maCongTy: 'NTRG',
    tenCongTy: 'CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ',
    khuVucs: ['Rạch Giá', 'Kiên Giang'],
    soHieuPrefixes: ['RG', 'KG', 'TH'],
  },
  3: {
    congTyId: 3,
    maCongTy: 'NTVL',
    tenCongTy: 'CÔNG TY CỔ PHẦN NAM THẮNG VĨNH LONG',
    khuVucs: ['Vĩnh Long', 'Cần Thơ'],
    soHieuPrefixes: ['VL', 'CT'],
  },
  4: {
    congTyId: 4,
    maCongTy: 'NTBL',
    tenCongTy: 'CÔNG TY CỔ PHẦN NAM THẮNG BẠC LIÊU',
    khuVucs: ['Bạc Liêu', 'Sóc Trăng', 'Hậu Giang'],
    soHieuPrefixes: ['BL', 'ST', 'HG'],
  },
  5: {
    congTyId: 5,
    maCongTy: 'BGCM',
    tenCongTy: 'CÔNG TY CỔ PHẦN BẢO GIA CÀ MAU',
    khuVucs: ['Cà Mau'],
    soHieuPrefixes: ['CM'],
  },
  6: {
    congTyId: 6,
    maCongTy: 'NTPQ',
    tenCongTy: 'CÔNG TY CỔ PHẦN NAM THẮNG PHÚ QUỐC',
    khuVucs: ['Phú Quốc'],
    soHieuPrefixes: ['PQ'],
  },
};

export function inferCongTyIdFromCompanyText(
  tenCongTy?: string | null,
  maCongTy?: string | null
): number | null {
  const ma = String(maCongTy || '').trim().toUpperCase();
  const ten = String(tenCongTy || '').trim().toUpperCase();
  if (!ma && !ten) return null;

  // Kiểm tra CN An Giang TRƯỚC Rạch Giá để tránh trùng chuỗi "RẠCH GIÁ"
  if (
    ma === 'CN_NTRG' ||
    ma === 'CN-NTRG' ||
    ten.startsWith('CHI NHÁNH') ||
    ten.startsWith('CN_') ||
    ten.startsWith('CN-') ||
    ten.includes('AN GIANG')
  ) {
    return 1;
  }
  if (ma === 'NTRG' || ten.includes('RẠCH GIÁ') || ten.includes('RACH GIA') || ten.includes('KIÊN GIANG')) {
    return 2;
  }
  if (ma === 'NTVL' || ten.includes('VĨNH LONG') || ten.includes('VINH LONG') || ten.includes('CẦN THƠ') || ten.includes('CAN THO')) {
    return 3;
  }
  if (ma === 'NTBL' || ten.includes('BẠC LIÊU') || ten.includes('BAC LIEU') || ten.includes('SÓC TRĂNG') || ten.includes('HẬU GIANG')) {
    return 4;
  }
  if (ma === 'BGCM' || ten.includes('BẢO GIA') || ten.includes('BAO GIA') || ten.includes('CÀ MAU') || ten.includes('CA MAU')) {
    return 5;
  }
  if (ma === 'NTPQ' || ten.includes('PHÚ QUỐC') || ten.includes('PHU QUOC')) {
    return 6;
  }
  return null;
}

export function resolveCompanyIdFromUser(
  user?: {
    congTyId?: number | null;
    maCongTy?: string | null;
    tenCongTy?: string | null;
  } | null
): number | null {
  if (!user) return null;
  const parsed = user.congTyId != null ? Number(user.congTyId) : NaN;
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return inferCongTyIdFromCompanyText(user.tenCongTy, user.maCongTy);
}

export function getCompanyNameById(congTyId?: number | null, fallbackName?: string | null): string {
  if (congTyId && COMPANY_SCOPES[Number(congTyId)]) {
    return COMPANY_SCOPES[Number(congTyId)].tenCongTy;
  }
  return String(fallbackName || '').trim();
}

export function getAllowedKhuVucsByCongTyId(congTyId?: number | null): string[] {
  if (!congTyId) return [];
  return COMPANY_SCOPES[Number(congTyId)]?.khuVucs || [];
}

export function inferCongTyIdFromSoHieuStrict(soHieu?: string | null): number | null {
  const clean = String(soHieu || '').replace(/[-.\s]/g, '').toUpperCase();
  if (!clean) return null;
  if (clean.startsWith('AG')) return 1;
  if (clean.startsWith('RG') || clean.startsWith('KG') || clean.startsWith('TH')) return 2;
  if (clean.startsWith('VL') || clean.startsWith('CT')) return 3;
  if (clean.startsWith('BL') || clean.startsWith('ST') || clean.startsWith('HG')) return 4;
  if (clean.startsWith('CM') || /^\d+$/.test(clean)) return 5;
  if (clean.startsWith('PQ')) return 6;
  return null;
}

export function inferCongTyIdFromKhuVucText(khuVuc?: string | null): number | null {
  const kv = String(khuVuc || '').trim().toLowerCase();
  if (!kv || kv === 'all') return null;
  if (kv.includes('an giang') || kv === 'ag') return 1;
  if (
    (kv.includes('rạch giá') || kv.includes('rach gia') || kv.includes('kiên giang') || kv.includes('kien giang') || kv.includes('hà tiên') || kv === 'rg' || kv === 'kg' || kv === 'th') &&
    !kv.includes('chi nhánh') &&
    !kv.startsWith('cn_') &&
    !kv.startsWith('cn-')
  ) {
    return 2;
  }
  if (kv.includes('vĩnh long') || kv.includes('vinh long') || kv.includes('cần thơ') || kv.includes('can tho') || kv === 'vl' || kv === 'ct') {
    return 3;
  }
  if (kv.includes('bạc liêu') || kv.includes('bac lieu') || kv.includes('sóc trăng') || kv.includes('soc trang') || kv.includes('hậu giang') || kv.includes('hau giang') || kv === 'bl' || kv === 'st' || kv === 'hg') {
    return 4;
  }
  if (kv.includes('cà mau') || kv.includes('ca mau') || kv === 'cm') return 5;
  if (kv.includes('phú quốc') || kv.includes('phu quoc') || kv === 'pq') return 6;
  return null;
}

export function isKhuVucAllowedForCompany(
  khuVuc: string | null | undefined,
  congTyId: number | null | undefined,
  allowedKhuVucs?: string[] | null
): boolean {
  const kv = String(khuVuc || '').trim();
  if (!kv || kv === 'ALL') return true;
  if (!congTyId) return true;

  const inferred = inferCongTyIdFromKhuVucText(kv);
  if (inferred !== null) {
    return inferred === Number(congTyId);
  }
  if (allowedKhuVucs && allowedKhuVucs.length > 0) {
    const kvLower = kv.toLowerCase();
    return allowedKhuVucs.some((a) => a.toLowerCase().includes(kvLower) || kvLower.includes(a.toLowerCase()));
  }
  return false;
}

/**
 * Kiểm tra 1 dòng dữ liệu (cuốc xe, tổng hợp DT, phiếu checker, staging cuốc khách) có thuộc công ty đích hay không.
 * - Ưu tiên tuyệt đối đầu mã số hiệu xe (soHieu / soHieuXe / soTai) nếu có tiền tố chuẩn công ty.
 * - Fallback sang tenCongTy, khuVuc, congTyId, hoặc mã nhân viên.
 */
export function isRowBelongingToCompany(
  row: {
    soHieu?: unknown;
    soHieuXe?: unknown;
    soTai?: unknown;
    tenCongTy?: unknown;
    khuVuc?: unknown;
    area?: unknown;
    congTyId?: unknown;
    maNhanVien?: unknown;
    maTaiXe?: unknown;
  },
  targetCongTyId?: number | null
): boolean {
  if (!targetCongTyId) return true;
  const target = Number(targetCongTyId);

  const sh = String(row.soHieu ?? row.soHieuXe ?? row.soTai ?? '').trim();
  const bySh = inferCongTyIdFromSoHieuStrict(sh);
  if (bySh !== null) {
    return bySh === target;
  }

  const byArea = (() => {
    const a = String(row.area || '').trim().toUpperCase();
    if (!a) return null;
    if (a === 'ANGIANG') return 1;
    if (a === 'RACHGIA') return 2;
    if (a === 'VINHLONG') return 3;
    if (a === 'BACLIEU') return 4;
    if (a === 'CAMAU') return 5;
    if (a === 'PHUQUOC') return 6;
    return null;
  })();
  if (byArea !== null) {
    return byArea === target;
  }

  const byTenCty = inferCongTyIdFromCompanyText(String(row.tenCongTy || ''));
  if (byTenCty !== null) {
    return byTenCty === target;
  }

  const byKv = inferCongTyIdFromKhuVucText(String(row.khuVuc || ''));
  if (byKv !== null) {
    return byKv === target;
  }

  if (row.congTyId != null && Number(row.congTyId) > 0) {
    return Number(row.congTyId) === target;
  }

  const maNv = String(row.maNhanVien ?? row.maTaiXe ?? '').trim();
  const byMaNv = inferCongTyIdFromSoHieuStrict(maNv);
  if (byMaNv !== null) {
    return byMaNv === target;
  }

  // Bản ghi hoàn toàn trống số hiệu & metadata (VD cuốc nhập tay không có số tài của chính user)
  return true;
}

// =============================================================================
// SQL Helper Builders (MS SQL Server)
// =============================================================================

export function buildSqlCompanySoHieuCondition(colExpr: string, congTyId: number): string {
  switch (Number(congTyId)) {
    case 1:
      return `(${colExpr} LIKE 'AG%')`;
    case 2:
      return `(${colExpr} LIKE 'RG%' OR ${colExpr} LIKE 'KG%' OR ${colExpr} LIKE 'TH%')`;
    case 3:
      return `(${colExpr} LIKE 'VL%' OR ${colExpr} LIKE 'CT%')`;
    case 4:
      return `(${colExpr} LIKE 'BL%' OR ${colExpr} LIKE 'ST%' OR ${colExpr} LIKE 'HG%')`;
    case 5:
      return `(${colExpr} LIKE 'CM%' OR (LTRIM(RTRIM(ISNULL(${colExpr}, ''))) <> '' AND LTRIM(RTRIM(${colExpr})) NOT LIKE '%[^0-9]%'))`;
    case 6:
      return `(${colExpr} LIKE 'PQ%')`;
    default:
      return '(1=0)';
  }
}

export function buildSqlHasAnyKnownCompanyPrefix(colExpr: string): string {
  return `(
    ${colExpr} LIKE 'AG%'
    OR ${colExpr} LIKE 'RG%' OR ${colExpr} LIKE 'KG%' OR ${colExpr} LIKE 'TH%'
    OR ${colExpr} LIKE 'VL%' OR ${colExpr} LIKE 'CT%'
    OR ${colExpr} LIKE 'BL%' OR ${colExpr} LIKE 'ST%' OR ${colExpr} LIKE 'HG%'
    OR ${colExpr} LIKE 'CM%'
    OR ${colExpr} LIKE 'PQ%'
    OR (LTRIM(RTRIM(ISNULL(${colExpr}, ''))) <> '' AND LTRIM(RTRIM(${colExpr})) NOT LIKE '%[^0-9]%')
  )`;
}

export function buildSqlCompanyKhuVucCondition(colExpr: string, congTyId: number): string {
  switch (Number(congTyId)) {
    case 1:
      return `(${colExpr} LIKE N'%An Giang%')`;
    case 2:
      return `((${colExpr} LIKE N'%Rạch Giá%' OR ${colExpr} LIKE N'%Rach Gia%' OR ${colExpr} LIKE N'%Kiên Giang%' OR ${colExpr} LIKE N'%Kien Giang%' OR ${colExpr} LIKE N'%Hà Tiên%') AND ${colExpr} NOT LIKE N'%An Giang%' AND ${colExpr} NOT LIKE N'%Chi nhánh%' AND ${colExpr} NOT LIKE 'CN_%' AND ${colExpr} NOT LIKE 'CN-%')`;
    case 3:
      return `(${colExpr} LIKE N'%Vĩnh Long%' OR ${colExpr} LIKE N'%Vinh Long%' OR ${colExpr} LIKE N'%Cần Thơ%' OR ${colExpr} LIKE N'%Can Tho%')`;
    case 4:
      return `(${colExpr} LIKE N'%Bạc Liêu%' OR ${colExpr} LIKE N'%Bac Lieu%' OR ${colExpr} LIKE N'%Sóc Trăng%' OR ${colExpr} LIKE N'%Soc Trang%' OR ${colExpr} LIKE N'%Hậu Giang%' OR ${colExpr} LIKE N'%Hau Giang%')`;
    case 5:
      return `(${colExpr} LIKE N'%Cà Mau%' OR ${colExpr} LIKE N'%Ca Mau%')`;
    case 6:
      return `(${colExpr} LIKE N'%Phú Quốc%' OR ${colExpr} LIKE N'%Phu Quoc%')`;
    default:
      return '(1=0)';
  }
}

/**
 * Bộ lọc công ty CHẶT CHẼ cho bảng duLieuCuocDongHo (tránh rò rỉ khi 1 user import nhầm xe công ty khác):
 * - Nếu dh.soHieu có đầu mã xe chuẩn công ty -> BẮT BUỘC khớp công ty đó.
 * - Chỉ fallback theo dh.nguoiTao khi dh.soHieu trống hoặc không có đầu mã chuẩn công ty.
 */
export function buildSqlStrictCompanyFilterForDh(
  dhAlias: string,
  congTyId: number,
  authCongTyParam: string = 'authCongTyId'
): string {
  const col = dhAlias ? `${dhAlias}.soHieu` : 'soHieu';
  const nguoiTaoCol = dhAlias ? `${dhAlias}.nguoiTao` : 'nguoiTao';
  const soHieuMatch = buildSqlCompanySoHieuCondition(col, congTyId);
  const hasKnownPrefix = buildSqlHasAnyKnownCompanyPrefix(col);

  return `(
    (ISNULL(LTRIM(RTRIM(${col})), '') <> '' AND ${soHieuMatch})
    OR (
      (ISNULL(LTRIM(RTRIM(${col})), '') = '' OR NOT ${hasKnownPrefix})
      AND ${nguoiTaoCol} IN (
        SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WITH (NOLOCK) WHERE congTyId = @${authCongTyParam}
      )
    )
  )`;
}

/**
 * Bộ lọc công ty CHẶT CHẼ cho bảng duLieuHopDongTour (có thể LEFT JOIN với duLieuCuocDongHo):
 * - Ưu tiên COALESCE(NULLIF(hd.soTai, ''), dh.soHieu) nếu có đầu mã chuẩn công ty.
 * - Fallback sang hd.khuVuc nếu soTai trống hoặc là dữ liệu test không có đầu mã chuẩn.
 */
export function buildSqlStrictCompanyFilterForHopDong(
  hdAlias: string,
  dhAlias: string | null,
  congTyId: number,
  authCongTyParam?: string
): string {
  const soTaiExpr = dhAlias
    ? `COALESCE(NULLIF(LTRIM(RTRIM(${hdAlias}.soTai)), ''), LTRIM(RTRIM(ISNULL(${dhAlias}.soHieu, ''))))`
    : `LTRIM(RTRIM(ISNULL(${hdAlias}.soTai, '')))`;
  const soTaiMatch = buildSqlCompanySoHieuCondition(soTaiExpr, congTyId);
  const hasKnownPrefix = buildSqlHasAnyKnownCompanyPrefix(soTaiExpr);
  const kvMatch = buildSqlCompanyKhuVucCondition(`${hdAlias}.khuVuc`, congTyId);
  const nguoiTaoFallback = authCongTyParam
    ? `OR (ISNULL(LTRIM(RTRIM(${hdAlias}.khuVuc)), '') = '' AND ${hdAlias}.nguoiTao IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WITH (NOLOCK) WHERE congTyId = @${authCongTyParam}))`
    : '';

  return `(
    (${soTaiExpr} <> '' AND ${soTaiMatch})
    OR (
      (${soTaiExpr} = '' OR NOT ${hasKnownPrefix})
      AND (${kvMatch} ${nguoiTaoFallback})
    )
  )`;
}

/**
 * Bộ lọc công ty CHẶT CHẼ cho bảng lichSuChotDoanhThu (tách biệt rõ các tài khoản trùng hoTen như ndpthanh_pq & ndpthanh_vl):
 * - Ưu tiên cột congTyId nếu đã được lưu.
 * - Fallback cho bản ghi lịch sử cũ (congTyId IS NULL): khớp tên công ty trong ghiChu (phân biệt rõ CHI NHÁNH vs CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ),
 *   hoặc nguoiChot chỉ khi tài khoản thuộc công ty này KHÔNG trùng hoTen với công ty khác.
 */
export function buildSqlLichSuChotCompanyFilter(
  alias: string,
  congTyId: number,
  authCongTyParam: string = 'authCongTyId',
  hasCongTyIdCol: boolean = true
): string {
  const p = alias ? `${alias}.` : '';
  const ghiChu = `ISNULL(${p}ghiChu, N'')`;
  const nguoiChot = `ISNULL(${p}nguoiChot, N'')`;

  let ghiChuCond = '(1=0)';
  switch (Number(congTyId)) {
    case 1:
      ghiChuCond = `(${ghiChu} LIKE N'%CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ%' OR ${ghiChu} LIKE N'%An Giang%')`;
      break;
    case 2:
      ghiChuCond = `((${ghiChu} LIKE N'%CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ%' OR ${ghiChu} LIKE N'%Rạch Giá%' OR ${ghiChu} LIKE N'%Kiên Giang%') AND ${ghiChu} NOT LIKE N'%CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ%' AND ${ghiChu} NOT LIKE N'%An Giang%')`;
      break;
    case 3:
      ghiChuCond = `(${ghiChu} LIKE N'%NAM THẮNG VĨNH LONG%' OR ${ghiChu} LIKE N'%Vĩnh Long%' OR ${ghiChu} LIKE N'%Cần Thơ%')`;
      break;
    case 4:
      ghiChuCond = `(${ghiChu} LIKE N'%NAM THẮNG BẠC LIÊU%' OR ${ghiChu} LIKE N'%Bạc Liêu%' OR ${ghiChu} LIKE N'%Sóc Trăng%' OR ${ghiChu} LIKE N'%Hậu Giang%')`;
      break;
    case 5:
      ghiChuCond = `(${ghiChu} LIKE N'%BẢO GIA CÀ MAU%' OR ${ghiChu} LIKE N'%Cà Mau%')`;
      break;
    case 6:
      ghiChuCond = `(${ghiChu} LIKE N'%NAM THẮNG PHÚ QUỐC%' OR ${ghiChu} LIKE N'%Phú Quốc%')`;
      break;
  }

  const legacyCond = `(
    ${ghiChuCond}
    OR (
      ${ghiChu} NOT LIKE N'%CÔNG TY%'
      AND ${ghiChu} NOT LIKE N'%Bãi xe:%'
      AND (
        ${nguoiChot} IN (
          SELECT tk.tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] tk WITH (NOLOCK)
          WHERE tk.congTyId = @${authCongTyParam}
        )
        OR (
          ${nguoiChot} IN (
            SELECT tk.hoTen FROM [checker-namthang].[dbo].[taiKhoan] tk WITH (NOLOCK)
            WHERE tk.congTyId = @${authCongTyParam}
          )
          AND ${nguoiChot} NOT IN (
            SELECT tk2.hoTen FROM [checker-namthang].[dbo].[taiKhoan] tk2 WITH (NOLOCK)
            WHERE tk2.congTyId IS NOT NULL AND tk2.congTyId <> @${authCongTyParam}
          )
        )
      )
    )
  )`;

  if (!hasCongTyIdCol) {
    return legacyCond;
  }

  return `(
    ${p}congTyId = @${authCongTyParam}
    OR (${p}congTyId IS NULL AND ${legacyCond})
  )`;
}
