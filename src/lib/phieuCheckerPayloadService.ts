import sql from 'mssql';
import {
  getTongHopDoanhThuRows,
  buildRegionCondition,
  buildSqlKhongCheckerCondition,
} from '@/lib/tongHopDoanhThuService';
import {
  getCachedShiftWorks,
  setCachedShiftWorks,
  getCachedImportBundle,
  setCachedImportBundle,
  invalidateShiftWorksCache,
} from '@/lib/phieuCheckerCache';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import { capNhatTruyThuHopDongDaGhep } from '@/lib/checkerHopDongCalc';
import {
  getChuyenKhoanDuThieuRows,
  findMatchingShiftWork,
  extractMaNhanVienFromText,
} from '@/lib/chuyenKhoanDuThieuService';
import {
  normalizeDriverCode,
  normalizeDriverDisplayText,
  sqlNormalizeDriverCode,
  sqlAltDriverCodeForJoin,
} from '@/lib/driverCodeNormalizer';
import { autoMatchAllSourcesWithDongHo } from '@/lib/autoMatchAllSources';
import {
  getAllowedKhuVucsByCongTyId,
  isKhuVucAllowedForCompany,
  isRowBelongingToCompany,
  buildSqlStrictCompanyFilterForDh,
  buildSqlStrictCompanyFilterForHopDong,
  resolveCompanyIdFromUser,
} from '@/lib/companyScope';

/**
 * Tạo nội dung qrContext theo định dạng: "<HỌ TÊN LÁI XE KHÔNG DẤU> CHUYEN TIEN"
 * Ví dụ: "Danh Thế Trung - BLB0123" -> "DANH THE TRUNG CHUYEN TIEN"
 */
export function buildDriverQrContext(
  hoTenTaiXe?: string | null,
  hoTenMaNhanVien?: string | null
): string {
  const raw = String(hoTenTaiXe || hoTenMaNhanVien || '').trim();
  if (!raw) return '';

  let name = raw.replace(/\s*\([^)]*\)/g, '').trim();
  if (name.includes(' - ')) {
    name = name.split(' - ')[0].trim();
  } else {
    name = name.replace(/\s*[-–—]\s*[A-Za-z]{1,6}\d+[A-Za-z0-9]*$/i, '').trim();
  }
  if (!name) return '';

  const asciiName = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (
    !asciiName ||
    asciiName === 'XUONG CA' ||
    asciiName === 'KHONG TIM DUOC' ||
    asciiName === 'CHUA PHAN CONG' ||
    /^[A-Z]{1,6}\d+[A-Z0-9]*$/.test(asciiName)
  ) {
    return '';
  }

  return `${asciiName} CHUYEN TIEN`;
}

export function parseCaDoiSoatParts(caDoiSoat: string): {
  y: number;
  m: number;
  d: number;
  normalizedCa: string;
  tpStartWindow: string;
  tpEndWindow: string;
} {
  let y = 0,
    m = 0,
    d = 0;
  if (caDoiSoat.includes('/')) {
    const parts = caDoiSoat.split('/').map(Number);
    if (parts[2] > 1000) {
      d = parts[0];
      m = parts[1];
      y = parts[2];
    } else {
      y = parts[0];
      m = parts[1];
      d = parts[2];
    }
  } else {
    const parts = caDoiSoat.split('-').map(Number);
    if (parts[0] > 1000) {
      y = parts[0];
      m = parts[1];
      d = parts[2];
    } else {
      d = parts[0];
      m = parts[1];
      y = parts[2];
    }
  }
  const normalizedCa =
    y > 0 && m > 0 && d > 0
      ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      : caDoiSoat;
  const tpStartWindow = `${normalizedCa} 05:00:00`;
  const tpNextDate = y > 0 && m > 0 && d > 0 ? new Date(y, m - 1, d + 1) : new Date();
  const tpEndWindow = `${tpNextDate.getFullYear()}-${String(tpNextDate.getMonth() + 1).padStart(2, '0')}-${String(tpNextDate.getDate()).padStart(2, '0')} 05:00:00`;

  return { y, m, d, normalizedCa, tpStartWindow, tpEndWindow };
}

export function sanitizeKhuVucForAuth(khuVuc: string | null | undefined, auth: any): string {
  const raw = String(khuVuc || 'ALL').trim() || 'ALL';
  if (raw === 'ALL') return 'ALL';
  if (auth?.isAdmin) return raw;
  const cid = auth?.congTyId ?? resolveCompanyIdFromUser(auth?.user);
  if (!cid) return 'ALL';
  return isKhuVucAllowedForCompany(raw, cid, auth?.allowedKhuVucs) ? raw : 'ALL';
}

export async function resolvePhieuCheckerAuth(
  pool: sql.ConnectionPool,
  auth: any,
  clientUserId?: string | number | null,
  clientCongTyId?: string | number | null
): Promise<{ congTyId: number | null | undefined; effectiveAuth: any }> {
  let resolvedAuth = auth;
  if (!resolvedAuth && clientUserId) {
    try {
      const uid = typeof clientUserId === 'number' ? clientUserId : parseInt(String(clientUserId), 10);
      if (Number.isFinite(uid) && uid > 0) {
        const uRes = await pool.request().input('uid', sql.Int, uid).query(`
          SELECT tk.*, c.tenCongTy, c.maCongTy 
          FROM [checker-namthang].[dbo].[taiKhoan] tk WITH (NOLOCK)
          LEFT JOIN [checker-namthang].[dbo].[congTy] c WITH (NOLOCK) ON tk.congTyId = c.id
          WHERE tk.id = @uid AND tk.trangThai = 'ACTIVE'
        `);
        if (uRes.recordset.length > 0) {
          const u = uRes.recordset[0];
          const isAdmin = u.vaiTro === 'ADMIN';
          let allowedKhuVucs: string[] | null = null;
          if (!isAdmin) {
            const uCid = resolveCompanyIdFromUser(u);
            if (uCid) {
              let bxIds: number[] = [];
              if (u.danhSachBaiXeJson) {
                try {
                  bxIds = JSON.parse(u.danhSachBaiXeJson).filter((n: any) => typeof n === 'number' && !isNaN(n));
                } catch {}
              }
              let bxSql = `SELECT tenBaiXe, khuVuc FROM [checker-namthang].[dbo].[baiXe] WITH (NOLOCK) WHERE congTyId = @cid`;
              if (bxIds.length > 0) bxSql += ` AND id IN (${bxIds.join(',')})`;
              const bxRes = await pool.request().input('cid', sql.Int, uCid).query(bxSql).catch(() => ({ recordset: [] as any[] }));
              const kvs = new Set<string>();
              for (const row of bxRes.recordset || []) {
                const name = String(row.tenBaiXe || row.khuVuc || '').trim();
                if (name) kvs.add(name);
              }
              allowedKhuVucs = kvs.size > 0 ? Array.from(kvs) : getAllowedKhuVucsByCongTyId(uCid);
            } else {
              allowedKhuVucs = [];
            }
          }
          resolvedAuth = {
            user: u,
            isAdmin,
            isCompanyManager: u.vaiTro === 'QUAN_LY_CONG_TY',
            isYardStaff: u.vaiTro === 'NHAN_VIEN_BAI_XE',
            congTyId: resolveCompanyIdFromUser(u),
            allowedKhuVucs,
            allowedBaiXeIds: null,
          };
        }
      }
    } catch (err: any) {
      console.warn('Lỗi phân giải userId client:', err.message);
    }
  }

  const parsedClientCty =
    clientCongTyId !== undefined && clientCongTyId !== null && String(clientCongTyId).trim() !== ''
      ? parseInt(String(clientCongTyId), 10)
      : undefined;
  const validClientCty = parsedClientCty && Number.isFinite(parsedClientCty) && parsedClientCty > 0 ? parsedClientCty : null;

  const isAdmin = Boolean(resolvedAuth?.isAdmin);
  // QUY TẮC BẮT BUỘC: Tài khoản công ty (không phải ADMIN) luôn bị khóa chặt theo congTyId của chính mình,
  // tuyệt đối không cho phép ghi đè sang công ty khác qua query/body param.
  const userCongTyId = resolvedAuth ? (resolvedAuth.congTyId ?? resolveCompanyIdFromUser(resolvedAuth.user)) : null;
  const congTyId = isAdmin ? validClientCty : (userCongTyId ?? null);

  let allowedKhuVucs: string[] | null = null;
  if (isAdmin) {
    allowedKhuVucs = congTyId ? getAllowedKhuVucsByCongTyId(congTyId) : null;
  } else if (congTyId) {
    allowedKhuVucs =
      Array.isArray(resolvedAuth?.allowedKhuVucs) && resolvedAuth.allowedKhuVucs.length > 0
        ? resolvedAuth.allowedKhuVucs
        : getAllowedKhuVucsByCongTyId(congTyId);
  } else {
    // Non-admin chưa gán công ty hoặc chưa xác thực -> không cho xem dữ liệu toàn hệ thống
    allowedKhuVucs = [];
  }

  const effectiveAuth = {
    ...(resolvedAuth || {}),
    isAdmin,
    congTyId,
    allowedKhuVucs,
  };

  return { congTyId, effectiveAuth };
}

export async function getShiftWorksList(
  pool: sql.ConnectionPool,
  caDoiSoat: string,
  khuVuc: string,
  auth: any,
  forceRefresh: boolean = false
) {
  const { y, m, d, normalizedCa } = parseCaDoiSoatParts(caDoiSoat);
  const isAdmin = Boolean(auth?.isAdmin);
  const scopedCongTyId = !isAdmin ? (auth?.congTyId ?? null) : (auth?.congTyId ?? null);
  if (!isAdmin && !scopedCongTyId) {
    return [];
  }
  const effectiveKhuVuc = sanitizeKhuVucForAuth(khuVuc, auth);
  const roleTag = isAdmin ? 'ADMIN' : `CTY${scopedCongTyId}`;
  const cacheKey = `${normalizedCa}_${effectiveKhuVuc}_${roleTag}_${(auth?.allowedKhuVucs || []).join(',')}_${auth?.user?.tenDangNhap || ''}`;

  if (!forceRefresh) {
    const cached = getCachedShiftWorks(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const isStrictDriverMonthRevShift = normalizedCa >= '2026-12-13';
  const monthRevByDriver = new Map<string, number>();
  const monthRevByVehicle = new Map<string, number>();
  const monthRevByUnassignedVehicle = new Map<string, number>();

  const [allRows, monthRevRows, companyConfigs, ckRows] = await Promise.all([
    getTongHopDoanhThuRows(pool, {
      ngay: normalizedCa,
      khuVuc: effectiveKhuVuc || 'ALL',
      allowedKhuVucs: auth?.allowedKhuVucs,
      congTyId: scopedCongTyId,
      username: auth?.user?.tenDangNhap,
    }),
    (async () => {
      if (y > 0 && m > 0 && d > 1) {
        const dauThang = `${y}-${String(m).padStart(2, '0')}-01`;
        const prevDate = new Date(y, m - 1, d - 1);
        const ngayTru1 = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}-${String(prevDate.getDate()).padStart(2, '0')}`;
        try {
          const qReq = pool.request();
          qReq.input('dauThang', sql.Date, dauThang);
          qReq.input('ngayTru1', sql.Date, ngayTru1);
          const cid = auth?.isAdmin ? null : (auth?.congTyId ?? null);
          const ctyFilter =
            cid === 1 ? `AND congTy = N'CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ'`
            : cid === 2 ? `AND congTy = N'CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ'`
            : cid === 3 ? `AND congTy = N'CÔNG TY CỔ PHẦN NAM THẮNG VĨNH LONG'`
            : cid === 4 ? `AND congTy = N'CÔNG TY CỔ PHẦN NAM THẮNG BẠC LIÊU'`
            : cid === 5 ? `AND congTy = N'CÔNG TY CỔ PHẦN BẢO GIA CÀ MAU'`
            : cid === 6 ? `AND congTy = N'CÔNG TY CỔ PHẦN NAM THẮNG PHÚ QUỐC'`
            : '';
          const qRes = await qReq.query(`
            SELECT 
              ISNULL(maNhanVien, '') AS maNhanVien,
              ISNULL(hoTen, '') AS hoTen,
              ISNULL(soTai, '') AS soTai,
              ISNULL(bienKiemSoat, '') AS bienKiemSoat,
              SUM(ISNULL(doanhThu, 0)) AS tongDoanhThuThang
            FROM [data-checker].[dbo].[duLieuDoanhThu] WITH (NOLOCK)
            WHERE thoiGianTao >= @dauThang AND thoiGianTao <= @ngayTru1
              AND (loaiChecker IS NULL OR loaiChecker = 'CHECKER')
              ${ctyFilter}
            GROUP BY maNhanVien, hoTen, soTai, bienKiemSoat
          `);
          return qRes.recordset || [];
        } catch (err: any) {
          console.warn('Lỗi khi truy vấn duLieuDoanhThu tháng:', err.message);
        }
      }
      return [];
    })(),
    (async () => {
      try {
        const cRes = await pool.request().query(`
          SELECT id, maCongTy, tenCongTy, bankId, area 
          FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK)
          WHERE trangThai = 'ACTIVE'
        `);
        return cRes.recordset || [];
      } catch (err: any) {
        console.warn('Lỗi khi lấy cấu hình công ty:', err.message);
        return [];
      }
    })(),
    getChuyenKhoanDuThieuRows(pool, normalizedCa),
  ]);

  const checkerRows = allRows.filter((r: any) => {
    if (r.loaiHinhChecker === 'KHÔNG CHECKER') return false;
    if (!isAdmin && scopedCongTyId) {
      return isRowBelongingToCompany(
        {
          soHieu: r.soHieu,
          tenCongTy: r.tenCongTy,
          khuVuc: r.khuVuc,
          maTaiXe: r.maTaiXe,
        },
        scopedCongTyId
      );
    }
    return true;
  });

  monthRevRows.forEach((row: any) => {
    const val = Number(row.tongDoanhThuThang || 0);
    const rawDriverCode = isStrictDriverMonthRevShift
      ? row.maNhanVien || extractMaNhanVienFromText(row.hoTen)
      : row.maNhanVien;
    const normDrvCode = rawDriverCode ? normalizeDriverCode(rawDriverCode) : '';
    if (normDrvCode) {
      monthRevByDriver.set(normDrvCode, (monthRevByDriver.get(normDrvCode) || 0) + val);
    }
    if (row.soTai) {
      const k = String(row.soTai).trim().toUpperCase();
      monthRevByVehicle.set(k, (monthRevByVehicle.get(k) || 0) + val);
      if (!normDrvCode) {
        monthRevByUnassignedVehicle.set(
          k,
          (monthRevByUnassignedVehicle.get(k) || 0) + val
        );
      }
    }
  });

  const findComp = (
    cList: any[],
    tenCty?: string,
    soHieu?: string,
    _bienSo?: string,
    kvRow?: string,
    defaultCongTyId?: number | null
  ) => {
    const norm = (s: string) => (s || '').toLowerCase().replace(/[-_.\s]/g, '');
    if (tenCty) {
      const tNorm = norm(tenCty);
      const exact = cList.find((c) => norm(c.tenCongTy) === tNorm || norm(c.maCongTy) === tNorm);
      if (exact) return exact;
      if (tNorm.includes('chinhanh') || tNorm.includes('angiang')) {
        const cn = cList.find(
          (c) => norm(c.maCongTy) === 'cnntrg' || c.id === 1 || norm(c.tenCongTy).includes('chinhanh')
        );
        if (cn) return cn;
      } else if (tNorm.includes('rachgia')) {
        const rg = cList.find(
          (c) =>
            norm(c.maCongTy) === 'ntrg' ||
            c.id === 2 ||
            (norm(c.tenCongTy).includes('rachgia') && !norm(c.tenCongTy).includes('chinhanh'))
        );
        if (rg) return rg;
      }
      const found = cList.find((c) => {
        const cNorm = norm(c.tenCongTy);
        return !cNorm.includes('chinhanh') && (cNorm.includes(tNorm) || tNorm.includes(cNorm));
      });
      if (found) return found;
    }
    const sh = (soHieu || '').trim().toUpperCase();
    if (sh.startsWith('PQ')) {
      return cList.find((c) => norm(c.maCongTy) === 'ntpq' || c.id === 6 || norm(c.tenCongTy).includes('phuquoc'));
    }
    if (sh.startsWith('RG') || sh.startsWith('KG') || sh.startsWith('TH')) {
      return (
        cList.find((c) => norm(c.maCongTy) === 'ntrg') ||
        cList.find((c) => c.id === 2) ||
        cList.find((c) => norm(c.tenCongTy).includes('rachgia') && !norm(c.tenCongTy).includes('chinhanh'))
      );
    }
    if (sh.startsWith('CM')) {
      return cList.find(
        (c) => norm(c.maCongTy) === 'bgcm' || norm(c.tenCongTy).includes('baogia') || norm(c.tenCongTy).includes('camau')
      );
    }
    if (sh.startsWith('VL') || sh.startsWith('CT')) {
      return cList.find((c) => norm(c.maCongTy) === 'ntvl' || norm(c.tenCongTy).includes('vinhlong'));
    }
    if (sh.startsWith('BL') || sh.startsWith('ST') || sh.startsWith('HG')) {
      return cList.find((c) => norm(c.maCongTy) === 'ntbl' || norm(c.tenCongTy).includes('baclieu'));
    }
    if (sh.startsWith('AG')) {
      return (
        cList.find((c) => norm(c.maCongTy) === 'cnntrg') ||
        cList.find((c) => c.id === 1) ||
        cList.find((c) => norm(c.tenCongTy).includes('angiang') || norm(c.tenCongTy).includes('chinhanh'))
      );
    }
    const kv = norm(kvRow || '');
    if (kv.includes('phuquoc')) {
      return cList.find((c) => norm(c.maCongTy) === 'ntpq' || c.id === 6 || norm(c.tenCongTy).includes('phuquoc'));
    }
    if (kv.includes('rachgia') || kv.includes('kiengiang')) {
      return (
        cList.find((c) => norm(c.maCongTy) === 'ntrg') ||
        cList.find((c) => c.id === 2) ||
        cList.find((c) => norm(c.tenCongTy).includes('rachgia') && !norm(c.tenCongTy).includes('chinhanh'))
      );
    }
    if (kv.includes('camau')) return cList.find((c) => norm(c.maCongTy) === 'bgcm' || norm(c.tenCongTy).includes('camau'));
    if (kv.includes('baclieu') || kv.includes('soctrang') || kv.includes('haugiang'))
      return cList.find((c) => norm(c.maCongTy) === 'ntbl' || norm(c.tenCongTy).includes('baclieu'));
    if (kv.includes('vinhlong') || kv.includes('cantho'))
      return cList.find((c) => norm(c.maCongTy) === 'ntvl' || norm(c.tenCongTy).includes('vinhlong'));
    if (kv.includes('angiang')) {
      return (
        cList.find((c) => norm(c.maCongTy) === 'cnntrg') ||
        cList.find((c) => c.id === 1) ||
        cList.find((c) => norm(c.tenCongTy).includes('angiang') || norm(c.tenCongTy).includes('chinhanh'))
      );
    }
    if (defaultCongTyId) {
      return cList.find((c) => Number(c.id) === Number(defaultCongTyId)) || null;
    }
    return null;
  };

  const rawShiftWorks = checkerRows.map((r: any) => {
    const normMaTaiXe = normalizeDriverCode(r.maTaiXe);
    const rawHoTenMaNV =
      r.hoTenMaNhanVien ||
      r.laiXeDisplay ||
      (r.hoTenTaiXe ? (normMaTaiXe ? `${r.hoTenTaiXe} - ${normMaTaiXe}` : r.hoTenTaiXe) : '');
    const hoTenMaNV = normalizeDriverDisplayText(rawHoTenMaNV);
    const maNV = normalizeDriverCode(normMaTaiXe || extractMaNhanVienFromText(hoTenMaNV));
    const soTai = (r.soHieu || '').trim().toUpperCase();

    let dtThangTruoc = 0;
    if (isStrictDriverMonthRevShift) {
      // Từ ca 13/12/2026: Khi đã xác định được Mã NV của lái xe thì CHỈ lấy doanh thu lũy kế của chính Mã NV đó
      // (nếu lái xe mới lên ca ngày đầu tiên trong tháng -> 0 đ, tuyệt đối không lấy nhầm doanh thu xe do tài xế cũ chạy)
      if (maNV) {
        dtThangTruoc = monthRevByDriver.get(maNV) || 0;
      } else if (soTai && monthRevByUnassignedVehicle.has(soTai)) {
        dtThangTruoc = monthRevByUnassignedVehicle.get(soTai) || 0;
      }
    } else {
      if (maNV && monthRevByDriver.has(maNV)) {
        dtThangTruoc = monthRevByDriver.get(maNV) || 0;
      } else if (soTai && monthRevByVehicle.has(soTai)) {
        dtThangTruoc = monthRevByVehicle.get(soTai) || 0;
      }
    }
    const dtNgay = Number(r.doanhThuThucTe || 0);
    const dtThang = dtThangTruoc + dtNgay;

    const comp = findComp(companyConfigs, r.tenCongTy, r.soHieu, r.bienSo, r.khuVuc, auth?.congTyId);
    const bank_Id = comp?.bankId || '';
    const area = comp?.area || '';
    const thucThuGoc = Number(r.tongTienThucThu ?? 0);
    const veViGsmOnly = Number(r.tienVeViTipGsmApDung || 0);
    const veViVnpayVal = Number(r.veViVnpay || 0);

    return {
      id: r.id || `${r.soHieu}_${r.ngayChecker || normalizedCa}`,
      soHieuXe: r.soHieu || '',
      soHieuXeList: r.soHieu ? [String(r.soHieu).trim()] : [],
      hoTenMaNhanVien: hoTenMaNV,
      maNhanVien: maNV,
      doanhThuThangTruoc: dtThangTruoc,
      doanhThuTongThang: dtThang,
      doanhThuThucTe: dtNgay,
      qrContext: buildDriverQrContext(r.hoTenTaiXe, hoTenMaNV),
      qrUrl: '',
      truKhac: Number(r.truKhac || 0),
      tongKhoanTru: Number(r.truKhac || 0),
      truyThuKhac: Number(r.truyThuKhac || 0),
      tongKhoanTruyThu: Number(r.truyThuKhac || 0),
      tongTienThucThuGoc: thucThuGoc,
      chuyenKhoanDuThieu: 0,
      ghiChuChuyenKhoan: '',
      tongTienThucThu: thucThuGoc,
      veViGsmTipGsm: veViGsmOnly + veViVnpayVal,
      veViGsmTipGsmGoc: veViGsmOnly,
      veViVnpay: veViVnpayVal,
      truKhuyenMaiGsm: Number(r.truKhuyenMaiGsm || 0),
      truKhuyenMaiAppKhach: Number(r.truKhuyenMaiAppKhach || 0),
      truAppKhachHang: Number(r.truKhuyenMaiAppKhach || 0),
      bank_Id,
      createdAt: r.ngayChecker || normalizedCa,
      hinhThucLuong: r.hinhThucLuong || '',
      area,
      ranking: 0,
      tienXang: Number(r.tienXang || 0),
      traTruocTraSau: Number(r.truTraTruocTraSau || 0),
      bienSo: r.bienSo || '',
      bienSoList: r.bienSo ? [String(r.bienSo).trim()] : [],
      khuVuc: r.khuVuc || '',
      loaiHinhHopTac: r.loaiHinhHopTac || '',
    };
  });

  // Gộp các dòng của cùng 1 nhân viên (cùng maNhanVien hoặc cùng hoTenMaNhanVien hợp lệ) chạy nhiều xe trong cùng 1 ca
  const isMergeableDriver = (maNV: string, hoTenMaNV: string): boolean => {
    if (maNV && maNV.length >= 3) return true;
    const norm = (hoTenMaNV || '').trim().toUpperCase();
    if (
      !norm ||
      norm === '-' ||
      norm === '—' ||
      norm.includes('XUỐNG CA') ||
      norm.includes('KHÔNG TÌM ĐƯỢC') ||
      norm.includes('CHƯA PHÂN CÔNG') ||
      norm.includes('CHƯA CÓ LÁI XE') ||
      /^TÀI XẾ\s+[A-Z0-9]+$/i.test(norm)
    ) {
      return false;
    }
    return true;
  };

  // Sắp xếp dòng có doanh thu thực tế cao hơn lên trước để số hiệu xe chính đứng đầu khi gộp
  rawShiftWorks.sort((a, b) => Number(b.doanhThuThucTe || 0) - Number(a.doanhThuThucTe || 0));

  const shiftWorks: typeof rawShiftWorks = [];
  const driverGroupMap = new Map<string, (typeof rawShiftWorks)[0]>();

  for (const item of rawShiftWorks) {
    if (!isMergeableDriver(item.maNhanVien, item.hoTenMaNhanVien)) {
      shiftWorks.push(item);
      continue;
    }
    const driverKey = (item.maNhanVien || item.hoTenMaNhanVien).trim().toUpperCase();
    const existing = driverGroupMap.get(driverKey);
    if (!existing) {
      driverGroupMap.set(driverKey, item);
      shiftWorks.push(item);
    } else {
      const car = String(item.soHieuXe || '').trim();
      if (car && car !== '—' && !existing.soHieuXeList.includes(car)) {
        existing.soHieuXeList.push(car);
        existing.soHieuXe = existing.soHieuXeList.join(', ');
      }
      const bks = String(item.bienSo || '').trim();
      if (bks && bks !== '—' && !existing.bienSoList.includes(bks)) {
        existing.bienSoList.push(bks);
        existing.bienSo = existing.bienSoList.join(', ');
      }
      existing.doanhThuThangTruoc = Math.max(Number(existing.doanhThuThangTruoc || 0), Number(item.doanhThuThangTruoc || 0));
      existing.doanhThuThucTe = Number(existing.doanhThuThucTe || 0) + Number(item.doanhThuThucTe || 0);
      existing.doanhThuTongThang = existing.doanhThuThangTruoc + existing.doanhThuThucTe;
      existing.truKhac = Number(existing.truKhac || 0) + Number(item.truKhac || 0);
      existing.tongKhoanTru = Number(existing.tongKhoanTru || 0) + Number(item.tongKhoanTru || 0);
      existing.truyThuKhac = Number(existing.truyThuKhac || 0) + Number(item.truyThuKhac || 0);
      existing.tongKhoanTruyThu = Number(existing.tongKhoanTruyThu || 0) + Number(item.tongKhoanTruyThu || 0);
      existing.tongTienThucThuGoc = Number(existing.tongTienThucThuGoc || 0) + Number(item.tongTienThucThuGoc || 0);
      existing.tongTienThucThu = existing.tongTienThucThuGoc + Number(existing.chuyenKhoanDuThieu || 0);
      existing.veViGsmTipGsm = Number(existing.veViGsmTipGsm || 0) + Number(item.veViGsmTipGsm || 0);
      existing.veViGsmTipGsmGoc = Number(existing.veViGsmTipGsmGoc || 0) + Number(item.veViGsmTipGsmGoc || 0);
      existing.veViVnpay = Number(existing.veViVnpay || 0) + Number(item.veViVnpay || 0);
      existing.truKhuyenMaiGsm = Number(existing.truKhuyenMaiGsm || 0) + Number(item.truKhuyenMaiGsm || 0);
      existing.truKhuyenMaiAppKhach = Number(existing.truKhuyenMaiAppKhach || 0) + Number(item.truKhuyenMaiAppKhach || 0);
      existing.truAppKhachHang = Number(existing.truAppKhachHang || 0) + Number(item.truAppKhachHang || 0);
      existing.tienXang = Number(existing.tienXang || 0) + Number(item.tienXang || 0);
      existing.traTruocTraSau = Number(existing.traTruocTraSau || 0) + Number(item.traTruocTraSau || 0);
      if (!existing.hinhThucLuong && item.hinhThucLuong) existing.hinhThucLuong = item.hinhThucLuong;
      if (!existing.bank_Id && item.bank_Id) existing.bank_Id = item.bank_Id;
      if (!existing.area && item.area) existing.area = item.area;
    }
  }

  if (ckRows && ckRows.length > 0) {
    for (const ck of ckRows) {
      const amt = Number(ck.soTien || 0);
      if (!amt) continue;
      const matchedSw = findMatchingShiftWork(ck, shiftWorks);
      if (matchedSw) {
        matchedSw.chuyenKhoanDuThieu = Number(matchedSw.chuyenKhoanDuThieu || 0) + amt;
        matchedSw.tongTienThucThu =
          Number(matchedSw.tongTienThucThuGoc || 0) + matchedSw.chuyenKhoanDuThieu;
        if (ck.ghiChu) {
          matchedSw.ghiChuChuyenKhoan = matchedSw.ghiChuChuyenKhoan
            ? `${matchedSw.ghiChuChuyenKhoan}; ${ck.ghiChu}`
            : ck.ghiChu;
        }
      }
    }
  }

  shiftWorks.sort((a, b) => {
    const tongA = Number(a.doanhThuTongThang) || 0;
    const tongB = Number(b.doanhThuTongThang) || 0;
    return tongB - tongA;
  });
  shiftWorks.forEach((item, index) => {
    item.ranking = index + 1;
  });

  setCachedShiftWorks(cacheKey, shiftWorks);
  return shiftWorks;
}

/**
 * Truy vấn siêu tốc Contracts + Trips chỉ lấy đúng các cột cần thiết trong 1 batch SQL duy nhất
 * (Giảm 90% dung lượng truyền qua mạng Tailscale từ ~9MB xuống ~750KB, dùng chung bảng tạm #DayShiftsImp)
 */
async function fetchLeanContractsAndTripsForImport(
  pool: sql.ConnectionPool,
  caDoiSoat: string,
  khuVuc: string,
  congTyId: number | null | undefined,
  effectiveAuth: any
): Promise<{ contractRows: any[]; tripRows: any[] }> {
  const { normalizedCa, tpStartWindow, tpEndWindow } = parseCaDoiSoatParts(caDoiSoat);
  const isAdmin = Boolean(effectiveAuth?.isAdmin);
  if (!isAdmin && !congTyId) {
    return { contractRows: [], tripRows: [] };
  }
  const effectiveKhuVuc = sanitizeKhuVucForAuth(khuVuc, effectiveAuth);

  const ctConditions: string[] = [
    'hd.caDoiSoat = @caDoiSoat',
    `NOT (${buildSqlKhongCheckerCondition('COALESCE(hd.bienKiemSoat, dh.bienSo)', 'COALESCE(hd.soTai, dh.soHieu)', effectiveAuth?.congTyId)})`,
    '(hd.daDoDuoc = 1 OR hd.cuocDongHoId IS NOT NULL)',
    'ISNULL(hd.isHuy, 0) = 0',
    "(ISNULL(hd.ghiChu, '') NOT LIKE N'%Hủy do không đủ 20km%' OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (hd.soTai LIKE 'PQ%' OR dh.soHieu LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')))",
    "ISNULL(hd.ghiChu, '') NOT LIKE N'%Đã hủy%'",
    "ISNULL(hd.ghiChu, '') NOT LIKE N'%trùng cuốc%'",
    '(dh.id IS NULL OR (dh.idXanhSm IS NULL AND dh.idCuocVnpay IS NULL))',
    "(dh.id IS NULL OR ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (hd.soTai LIKE 'PQ%' OR dh.soHieu LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')))",
    `(dh.id IS NULL OR ISNULL(dh.loaiCuoc, N'Cuốc lẻ') = N'Cuốc hợp đồng')`,
  ];

  const tpConditions: string[] = [
    'dh.caDoiSoat = @caDoiSoat',
    `NOT (${buildSqlKhongCheckerCondition('dh.bienSo', 'dh.soHieu', effectiveAuth?.congTyId)})`,
    'ISNULL(dh.isTruCuoc, 0) = 0',
    'ISNULL(dh.isQua5h, 0) = 0',
    "NOT (ISNULL(dh.isManualDriver, 0) = 1 AND dh.hoTenTaiXe LIKE N'%xuống%')",
    `(
      (dh.loaiCuoc IS NULL OR dh.loaiCuoc <> N'Cuốc hợp đồng')
      OR (
        dh.loaiCuoc = N'Cuốc hợp đồng'
        AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20
        AND NOT EXISTS (
          SELECT 1 FROM [checker-namthang].[dbo].[duLieuHopDongTour] hd WITH (NOLOCK)
          WHERE (hd.cuocDongHoId = dh.id OR (dh.maHopDong IS NOT NULL AND dh.maHopDong <> '' AND hd.maHopDong = dh.maHopDong AND hd.caDoiSoat = dh.caDoiSoat))
            AND (hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%')
            AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')
        )
      )
    )`,
  ];

  const req = pool
    .request()
    .input('caDoiSoat', sql.VarChar(20), normalizedCa)
    .input('tpStartWindow', sql.DateTime, new Date(tpStartWindow))
    .input('tpEndWindow', sql.DateTime, new Date(tpEndWindow));

  if (congTyId) {
    req.input('authCongTyId', sql.Int, congTyId);
    ctConditions.push(buildSqlStrictCompanyFilterForHopDong('hd', 'dh', congTyId, 'authCongTyId'));
    tpConditions.push(buildSqlStrictCompanyFilterForDh('dh', congTyId, 'authCongTyId'));
  }

  if (effectiveKhuVuc && effectiveKhuVuc !== 'ALL') {
    const regCond = buildRegionCondition(effectiveKhuVuc, 'khuVucCt')
      .replace(/\bsoHieu\b/g, 'hd.soTai')
      .replace(/\bbienSo\b/g, 'hd.bienKiemSoat')
      .replace(/\bdiemDau\b/g, 'hd.diemDon')
      .replace(/\bdiemCuoi\b/g, 'hd.diemTra');
    ctConditions.push(`(${regCond} OR hd.khuVuc LIKE @khuVucCt)`);
    req.input('khuVucCt', sql.NVarChar, `%${effectiveKhuVuc}%`);

    tpConditions.push(`(${buildRegionCondition(effectiveKhuVuc, 'khuVucTrips').replace(/\b(soHieu|bienSo|diemDau|diemCuoi)\b/g, 'dh.$1')})`);
    req.input('khuVucTrips', sql.NVarChar, `%${effectiveKhuVuc}%`);
  }

  const batchSql = `
    SET NOCOUNT ON;

    DECLARE @areaPq NVARCHAR(100) = ISNULL((SELECT TOP 1 area FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'NTPQ' OR id = 6), '');
    DECLARE @areaRg NVARCHAR(100) = ISNULL((SELECT TOP 1 area FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'NTRG' OR id = 2), '');
    DECLARE @areaCm NVARCHAR(100) = ISNULL((SELECT TOP 1 area FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'BGCM' OR id = 5), '');
    DECLARE @areaVl NVARCHAR(100) = ISNULL((SELECT TOP 1 area FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'NTVL' OR id = 3), '');
    DECLARE @areaBl NVARCHAR(100) = ISNULL((SELECT TOP 1 area FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'NTBL' OR id = 4), '');
    DECLARE @areaAg NVARCHAR(100) = ISNULL((SELECT TOP 1 area FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'CN_NTRG' OR id = 1), '');

    DROP TABLE IF EXISTS #DayShiftsImp;
    SELECT 
      lc.soTai,
      lc.bienKiemSoat,
      lc.cleanBks,
      ${sqlNormalizeDriverCode('lc.maTaiXe')} AS maTaiXe,
      lc.hoTenTaiXe,
      lc.thoiGianLenCa AS thoiGianBatDau,
      lc.thoiGianTraCa AS thoiGianKetThuc
    INTO #DayShiftsImp
    FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
    WHERE (lc.trangThaiCa IS NULL OR lc.trangThaiCa NOT LIKE N'%xuống%')
      AND (lc.thoiGianLenCa < @tpEndWindow AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa >= @tpStartWindow))
    UNION ALL
    SELECT 
      COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) AS soTai,
      pt.bienKiemSoat,
      pt.cleanBks,
      ${sqlNormalizeDriverCode('nk.maTaiXe')} AS maTaiXe,
      COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen, N'Tài xế ' + ISNULL(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai), '')) AS hoTenTaiXe,
      nk.thoiGianBatDau,
      nk.thoiGianKetThuc
    FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
    INNER JOIN [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK) ON nk.phuongTienId = pt.id
    LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
    LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv WITH (NOLOCK)
      ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
    LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt WITH (NOLOCK)
      ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
      AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
    LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt WITH (NOLOCK) ON nk.taiXeId = dt.id
    WHERE nk.ngayXoa IS NULL
      AND (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong IS NULL)
      AND (nk.thoiGianBatDau < @tpEndWindow AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc >= @tpStartWindow));

    CREATE INDEX IX_DSImp_SoTai ON #DayShiftsImp(soTai, thoiGianBatDau DESC);
    CREATE INDEX IX_DSImp_CleanBks ON #DayShiftsImp(cleanBks, thoiGianBatDau DESC);
    CREATE INDEX IX_DSImp_Bks ON #DayShiftsImp(bienKiemSoat, thoiGianBatDau DESC);

    -- Recordset 1: Contracts (Lean columns)
    SELECT 
      hd.soTai AS soHieuXe,
      CASE 
        WHEN hd.diemDon IS NOT NULL AND hd.diemTra IS NOT NULL AND hd.diemDon <> '' AND hd.diemTra <> ''
          THEN CONCAT(hd.diemDon, ' -> ', hd.diemTra)
        WHEN hd.diemDon IS NOT NULL AND hd.diemDon <> '' THEN hd.diemDon
        WHEN hd.diemTra IS NOT NULL AND hd.diemTra <> '' THEN hd.diemTra
        ELSE ISNULL(hd.chieuDi, '')
      END AS loTrinhHopDong,
      ISNULL(hd.giaHopDong, 0) AS giaHopDongDangKy,
      CONCAT(
        CAST(CAST(ROUND(ISNULL(hd.kmQuyDinh, 0), 0) AS int) AS varchar(20)), ' km - ', 
        CAST(CAST(ROUND(ISNULL(hd.gioChoQuyDinh, 0), 0) AS int) AS varchar(20)), N' giờ'
      ) AS kmGioChoQuyDinh,
      CONCAT(
        CAST(CAST(ROUND(ISNULL(dh.kmVuot, 0), 0) AS int) AS varchar(20)), ' km - ', 
        CAST(CAST(ROUND(ISNULL(dh.phutChoVuot, 0), 0) AS int) AS varchar(20)), N' phút'
      ) AS kmGioChoVuot,
      ISNULL(calc_ct.tongTruyThu, 0) AS tongTruyThu,
      ISNULL(calc_ct.tongGiamTru, 0) AS tongGiamTru,
      ISNULL(calc_ct.doanhThuThucTe, 0) AS doanhThuThucTe,
      CASE 
        WHEN s_active.hoTenTaiXe IS NOT NULL THEN
          CASE 
            WHEN s_active.maTaiXe IS NOT NULL AND s_active.maTaiXe <> '' 
              THEN CONCAT(s_active.hoTenTaiXe, ' - ', s_active.maTaiXe)
            ELSE s_active.hoTenTaiXe
          END
        WHEN hd.hoTen IS NOT NULL AND hd.hoTen <> '' THEN
          CASE 
            WHEN hd.maNhanVien IS NOT NULL AND hd.maNhanVien <> '' THEN CONCAT(hd.hoTen, ' - ', ${sqlNormalizeDriverCode('hd.maNhanVien')})
            ELSE hd.hoTen
          END
        ELSE ''
      END AS hoTenMaNhanVien,
      hd.caDoiSoat AS createdAt
    FROM [checker-namthang].[dbo].[duLieuHopDongTour] hd WITH (NOLOCK)
    LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON hd.cuocDongHoId = dh.id
    OUTER APPLY (
      SELECT
        base.tongGiamTru,
        base.baseTongTruyThu + base.truyThuChenhLech AS tongTruyThu,
        base.baseDoanhThu + base.truyThuChenhLech AS doanhThuThucTe
      FROM (
        SELECT
          g.tongGiamTru,
          g.baseTongTruyThu,
          g.baseDoanhThu,
          CASE
            WHEN dh.thucThu IS NOT NULL AND dh.thucThu > 0 AND ABS(dh.thucThu - ISNULL(dh.thanhTien, 0)) > 1 AND dh.thucThu > g.baseDoanhThu
              THEN dh.thucThu - g.baseDoanhThu
            ELSE ISNULL(dh.tienTruyThuChenhLech, 0)
          END AS truyThuChenhLech
        FROM (
          SELECT
            ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0) AS baseTongTruyThu,
            CASE
              WHEN hd.tienKhuyenMai IS NOT NULL THEN ISNULL(hd.tienKhuyenMai, 0)
              WHEN hd.khachDoiTuong IS NOT NULL AND LTRIM(RTRIM(hd.khachDoiTuong)) NOT IN ('', '-', N'—', 'null', 'undefined') AND ISNULL(hd.isGianLan, 0) = 0
                THEN ROUND(((ISNULL(hd.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15) / 1000.0, 0) * 1000
              ELSE 0
            END AS tongGiamTru,
            (ISNULL(hd.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) - (
              CASE
                WHEN hd.tienKhuyenMai IS NOT NULL THEN ISNULL(hd.tienKhuyenMai, 0)
                WHEN hd.khachDoiTuong IS NOT NULL AND LTRIM(RTRIM(hd.khachDoiTuong)) NOT IN ('', '-', N'—', 'null', 'undefined') AND ISNULL(hd.isGianLan, 0) = 0
                  THEN ROUND(((ISNULL(hd.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15) / 1000.0, 0) * 1000
                ELSE 0
              END
            ) AS baseDoanhThu
          ) g
      ) base
    ) calc_ct
    OUTER APPLY (
      SELECT TOP 1 u.maTaiXe, u.hoTenTaiXe
      FROM (
        SELECT s1.maTaiXe, s1.hoTenTaiXe, s1.thoiGianBatDau
        FROM #DayShiftsImp s1
        WHERE hd.soTai IS NOT NULL AND hd.soTai <> '' AND s1.soTai = hd.soTai
          AND ((hd.thoiGianBatDau IS NOT NULL AND s1.thoiGianBatDau <= hd.thoiGianBatDau AND (s1.thoiGianKetThuc IS NULL OR s1.thoiGianKetThuc >= hd.thoiGianBatDau)) OR hd.thoiGianBatDau IS NULL)
        UNION ALL
        SELECT s2.maTaiXe, s2.hoTenTaiXe, s2.thoiGianBatDau
        FROM #DayShiftsImp s2
        WHERE hd.bienKiemSoat IS NOT NULL AND hd.bienKiemSoat <> '' AND s2.bienKiemSoat = hd.bienKiemSoat
          AND ((hd.thoiGianBatDau IS NOT NULL AND s2.thoiGianBatDau <= hd.thoiGianBatDau AND (s2.thoiGianKetThuc IS NULL OR s2.thoiGianKetThuc >= hd.thoiGianBatDau)) OR hd.thoiGianBatDau IS NULL)
      ) u
      ORDER BY u.thoiGianBatDau DESC
    ) s_active
    WHERE ${ctConditions.join(' AND ')}
    ORDER BY hd.maHopDong ASC;

    -- Recordset 2: Trips (Lean columns)
    ;WITH FilteredDhRaw AS (
      SELECT
        dh.id,
        dh.soHieu,
        dh.cleanBienSo,
        dh.batDau,
        dh.ketThuc,
        ISNULL(dh.kmCoKhach, 0) AS kmCoKhach,
        COALESCE(NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.thanhTien, 0)) AS doanhThuThucTe,
        dh.diemDau,
        dh.diemCuoi,
        dh.loaiCuoc,
        dh.hoTenTaiXe,
        ${sqlNormalizeDriverCode('dh.maTaiXe')} AS maTaiXe,
        dh.isManualDriver,
        dh.idXanhSm,
        dh.orderIdXanhSm,
        dh.idCuocApp,
        dh.maCuocApp,
        dh.idCuocVnpay,
        dh.maCuocVnpay,
        dh.caDoiSoat,
        ROW_NUMBER() OVER (
          PARTITION BY dh.soHieu, dh.batDau, dh.ketThuc, dh.thanhTien 
          ORDER BY dh.id DESC
        ) AS trip_dedup_rn
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
      WHERE ${tpConditions.join(' AND ')}
    )
    SELECT
      dh.soHieu AS soHieuXe,
      CONVERT(varchar(19), dh.batDau, 126) AS ngayGioDonIso,
      CONVERT(varchar(19), dh.ketThuc, 126) AS ngayGioTraIso,
      dh.kmCoKhach,
      dh.doanhThuThucTe,
      ISNULL(dh.diemDau, '') AS diemDi,
      ISNULL(dh.diemCuoi, '') AS diemDen,
      CASE 
        WHEN dh.loaiCuoc = N'Cuốc hợp đồng' AND ROUND(dh.kmCoKhach, 0) < 20 THEN N'CUỐC LẺ'
        WHEN dh.loaiCuoc = N'Cuốc app Xanh SM' OR dh.idXanhSm IS NOT NULL OR dh.orderIdXanhSm IS NOT NULL THEN N'Xanh SM'
        WHEN dh.loaiCuoc = N'Cuốc app VNPAY' OR dh.idCuocVnpay IS NOT NULL OR dh.maCuocVnpay IS NOT NULL THEN N'VNPAY'
        WHEN dh.loaiCuoc = N'Cuốc app khách hàng' OR dh.idCuocApp IS NOT NULL OR dh.maCuocApp IS NOT NULL THEN N'APP KHÁCH HÀNG'
        ELSE N'CUỐC LẺ'
      END AS loaiCuocDisplay,
      CASE 
        WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '' THEN
          CASE 
            WHEN dh.maTaiXe IS NOT NULL AND dh.maTaiXe <> '' THEN CONCAT(dh.hoTenTaiXe, ' - ', dh.maTaiXe)
            ELSE dh.hoTenTaiXe
          END
        WHEN s_active.hoTenTaiXe IS NOT NULL THEN
          CASE 
            WHEN s_active.maTaiXe IS NOT NULL AND s_active.maTaiXe <> '' 
              THEN CONCAT(s_active.hoTenTaiXe, ' - ', s_active.maTaiXe)
            ELSE s_active.hoTenTaiXe
          END
        ELSE ''
      END AS hoTenMaNhanVien,
      dh.caDoiSoat AS createdAt,
      CASE 
        WHEN dh.soHieu LIKE 'PQ%' THEN @areaPq
        WHEN dh.soHieu LIKE 'RG%' OR dh.soHieu LIKE 'KG%' OR dh.soHieu LIKE 'TH%' THEN @areaRg
        WHEN dh.soHieu LIKE 'CM%' THEN @areaCm
        WHEN dh.soHieu LIKE 'VL%' OR dh.soHieu LIKE 'CT%' THEN @areaVl
        WHEN dh.soHieu LIKE 'BL%' OR dh.soHieu LIKE 'ST%' OR dh.soHieu LIKE 'HG%' THEN @areaBl
        WHEN dh.soHieu LIKE 'AG%' THEN @areaAg
        ELSE ''
      END AS areas
    FROM FilteredDhRaw dh
    OUTER APPLY (
      SELECT TOP 1 u.maTaiXe, u.hoTenTaiXe
      FROM (
        SELECT s1.maTaiXe, s1.hoTenTaiXe, s1.thoiGianBatDau
        FROM #DayShiftsImp s1
        WHERE dh.soHieu IS NOT NULL AND dh.soHieu <> '' AND s1.soTai = dh.soHieu
          AND s1.thoiGianBatDau <= dh.batDau
          AND (s1.thoiGianKetThuc IS NULL OR s1.thoiGianKetThuc > dh.batDau)
        UNION ALL
        SELECT s2.maTaiXe, s2.hoTenTaiXe, s2.thoiGianBatDau
        FROM #DayShiftsImp s2
        WHERE dh.cleanBienSo IS NOT NULL AND dh.cleanBienSo <> '' AND s2.cleanBks = dh.cleanBienSo
          AND s2.thoiGianBatDau <= dh.batDau
          AND (s2.thoiGianKetThuc IS NULL OR s2.thoiGianKetThuc > dh.batDau)
      ) u
      ORDER BY u.thoiGianBatDau DESC
    ) s_active
    WHERE dh.trip_dedup_rn = 1
    ORDER BY dh.id ASC;

    DROP TABLE IF EXISTS #DayShiftsImp;
  `;

  const res = await req.query(batchSql);
  const recordsets = (res.recordsets as any[]) || [];
  return {
    contractRows: recordsets[0] || [],
    tripRows: recordsets[1] || [],
  };
}

export async function buildPhieuCheckerImportPayload(
  pool: sql.ConnectionPool,
  params: {
    caDoiSoat: string;
    khuVuc?: string;
    auth: any;
    clientUserId?: string | number | null;
    clientCongTyId?: string | number | null;
    forceRefresh?: boolean;
  }
) {
  const { normalizedCa } = parseCaDoiSoatParts(params.caDoiSoat);
  const { congTyId, effectiveAuth } = await resolvePhieuCheckerAuth(
    pool,
    params.auth,
    params.clientUserId,
    params.clientCongTyId
  );
  const khuVuc = sanitizeKhuVucForAuth(params.khuVuc || 'ALL', effectiveAuth);
  const forceRefresh = Boolean(params.forceRefresh);

  const scopedAutoMatchCongTyId = effectiveAuth?.isAdmin ? null : (congTyId ?? null);

  if (forceRefresh) {
    // Tự động làm mới toàn diện trong phạm vi công ty (Atomic Diff-Update + Retry Deadlock, báo lỗi rõ ràng nếu đối soát gặp sự cố để không bao giờ đẩy thiếu KM/Ví GSM)
    (globalThis as any).__syncedHopDongCaMap?.clear?.();
    invalidateCheckerCache('phieu-checker-pre-import');
    invalidateShiftWorksCache(normalizedCa);
    await autoMatchAllSourcesWithDongHo(pool, normalizedCa, true, scopedAutoMatchCongTyId, {
      throwOnError: true,
    });
    await capNhatTruyThuHopDongDaGhep(pool, normalizedCa, scopedAutoMatchCongTyId, true);
    invalidateCheckerCache('phieu-checker-post-automatch');
    invalidateShiftWorksCache(normalizedCa);
  } else {
    // Kiểm tra chữ ký nguồn theo phạm vi công ty (~15ms nếu đã khớp)
    await autoMatchAllSourcesWithDongHo(pool, normalizedCa, false, scopedAutoMatchCongTyId, {
      throwOnError: true,
    });
  }

  const roleTag = effectiveAuth?.isAdmin ? 'ADMIN' : `CTY${congTyId || 0}`;
  const bundleCacheKey = `${normalizedCa}_${khuVuc}_${roleTag}_${congTyId || ''}_${effectiveAuth?.user?.tenDangNhap || ''}`;
  if (!forceRefresh) {
    const cachedBundle = getCachedImportBundle(bundleCacheKey);
    if (cachedBundle) {
      return cachedBundle;
    }
  }

  const [shiftRows, { contractRows, tripRows }] = await Promise.all([
    getShiftWorksList(pool, normalizedCa, khuVuc, effectiveAuth, forceRefresh),
    fetchLeanContractsAndTripsForImport(pool, normalizedCa, khuVuc, congTyId, effectiveAuth),
  ]);

  const numberValue = (value: unknown) => {
    const parsed = Number(value !== undefined && value !== null ? value : 0);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const dayKey = (value: unknown) => {
    const text = String(value || '').trim();
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    const vn = text.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
    if (vn) return `${vn[3]}-${vn[2].padStart(2, '0')}-${vn[1].padStart(2, '0')}`;
    return normalizedCa;
  };
  const checkerDate = (value: unknown) => `${dayKey(value)}T00:00:00.000Z`;
  const normalize = (value: unknown) => String(value || '').trim().toUpperCase();
  const rowKey = (car: unknown, user: unknown, date: unknown) =>
    `${normalize(car)}|${normalize(user)}|${dayKey(date)}`;
  const vehicleDayKey = (car: unknown, date: unknown) => `${normalize(car)}|${dayKey(date)}`;

  const shiftWorks = shiftRows.map((row: any) => ({
    shiftWork: {
      numberCar: row.soHieuXe || '',
      userId: row.hoTenMaNhanVien || '',
      revenueByMonth: numberValue(row.doanhThuTongThang),
      revenueByDate: numberValue(row.doanhThuThucTe),
      qrContext: row.qrContext || buildDriverQrContext(null, row.hoTenMaNhanVien),
      qrUrl: row.qrUrl || '',
      discountOther: numberValue(row.truKhac),
      arrearsOther: numberValue(row.truyThuKhac),
      totalPrice: numberValue(row.tongTienThucThu),
      walletGSM: numberValue(row.veViGsmTipGsm),
      discountGSM: numberValue(row.truKhuyenMaiGsm),
      discountNT: numberValue(row.truKhuyenMaiAppKhach ?? row.truAppKhachHang),
      bank_Id: row.bank_Id || '',
      createdAt: checkerDate(row.createdAt || normalizedCa),
      typeCar: row.hinhThucLuong || '',
      area: row.area || '',
      ranking: numberValue(row.ranking),
      gasmoney: numberValue(row.tienXang),
      pre_postpaid: numberValue(row.traTruocTraSau),
    },
    trips: [] as any[],
    contracts: [] as any[],
  }));

  const exactIndex = new Map<string, any>();
  const vehicleDayIndex = new Map<string, any[]>();
  const userDayIndex = new Map<string, any>();
  for (const item of shiftWorks) {
    const shift = item.shiftWork;
    const cars = String(shift.numberCar || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (cars.length === 0) cars.push('');
    for (const c of cars) {
      exactIndex.set(rowKey(c, shift.userId, shift.createdAt), item);
      const fallbackKey = vehicleDayKey(c, shift.createdAt);
      const list = vehicleDayIndex.get(fallbackKey);
      if (list) list.push(item);
      else vehicleDayIndex.set(fallbackKey, [item]);
    }
    if (shift.userId && normalize(shift.userId)) {
      userDayIndex.set(`${normalize(shift.userId)}|${dayKey(shift.createdAt)}`, item);
    }
  }

  const findShift = (car: unknown, user: unknown, date: unknown) => {
    const exact = exactIndex.get(rowKey(car, user, date));
    if (exact) return exact;
    if (user && normalize(user)) {
      const byUser = userDayIndex.get(`${normalize(user)}|${dayKey(date)}`);
      if (byUser) return byUser;
    }
    const candidates = vehicleDayIndex.get(vehicleDayKey(car, date)) || [];
    return candidates.length === 1 ? candidates[0] : null;
  };

  let matchedContracts = 0;
  let unmatchedContracts = 0;
  for (const row of contractRows) {
    const target = findShift(row.soHieuXe, row.hoTenMaNhanVien, row.createdAt);
    if (!target) {
      unmatchedContracts += 1;
      continue;
    }
    matchedContracts += 1;
    target.contracts.push({
      numberCar: row.soHieuXe || '',
      ctKey: row.loTrinhHopDong || '',
      ctAmount: numberValue(row.giaHopDongDangKy),
      ctDefaultDistance: row.kmGioChoQuyDinh || '',
      ctOverDistance: row.kmGioChoVuot || '',
      ctSurcharge: numberValue(row.tongTruyThu),
      ctPromotion: numberValue(row.tongGiamTru),
      totalPrice: numberValue(row.doanhThuThucTe),
      userId: row.hoTenMaNhanVien || '',
      createdAt: checkerDate(row.createdAt || normalizedCa),
    });
  }

  let matchedTrips = 0;
  let unmatchedTrips = 0;
  for (const row of tripRows) {
    const userId = row.hoTenMaNhanVien || '';
    const target = findShift(row.soHieuXe, userId, row.createdAt);
    if (!target) {
      unmatchedTrips += 1;
      continue;
    }
    matchedTrips += 1;
    // CONVERT(varchar(19), dh.batDau, 126) đã trả chuẩn 'YYYY-MM-DDTHH:mm:ss' theo giờ địa phương VN
    target.trips.push({
      numberCar: row.soHieuXe || '',
      tpTimeStart: row.ngayGioDonIso || null,
      tpTimeEnd: row.ngayGioTraIso || null,
      tpDistance: numberValue(row.kmCoKhach),
      tpPrice: numberValue(row.doanhThuThucTe),
      tpPickUp: row.diemDi || '',
      tpDropOut: row.diemDen || '',
      tpType: row.loaiCuocDisplay || '',
      userId,
      createdAt: checkerDate(row.createdAt || normalizedCa),
      area: row.areas || '',
    });
  }

  const finalBundle = {
    caDoiSoat: normalizedCa,
    shiftWorks,
    counts: {
      shiftWorks: shiftWorks.length,
      contracts: matchedContracts,
      trips: matchedTrips,
    },
    unmatchedContracts,
    unmatchedTrips,
  };
  setCachedImportBundle(bundleCacheKey, finalBundle);
  return finalBundle;
}

const warmingKeys = new Set<string>();
export function warmPhieuCheckerImportBundleInBackground(
  pool: sql.ConnectionPool,
  params: {
    caDoiSoat: string;
    khuVuc?: string;
    auth: any;
    clientUserId?: string | number | null;
    clientCongTyId?: string | number | null;
  }
): void {
  const { normalizedCa } = parseCaDoiSoatParts(params.caDoiSoat);
  const roleTag = params.auth?.isAdmin ? 'ADMIN' : `CTY${params.auth?.congTyId || params.clientCongTyId || 0}`;
  const wKey = `${normalizedCa}_${params.khuVuc || 'ALL'}_${roleTag}_${params.clientUserId || ''}`;
  if (warmingKeys.has(wKey)) return;
  warmingKeys.add(wKey);
  buildPhieuCheckerImportPayload(pool, params)
    .catch(() => {})
    .finally(() => {
      warmingKeys.delete(wKey);
    });
}
