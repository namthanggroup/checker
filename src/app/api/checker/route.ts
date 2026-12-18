import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { CheckerTabType, CheckerResponse, CheckerSummaryStats } from '@/types/checker';
import { capNhatTruyThuHopDongDaGhep } from '@/lib/checkerHopDongCalc';
import {
  getKhongCheckerSet,
  isVehicleKhongChecker,
  buildSqlKhongCheckerCondition,
} from '@/lib/tongHopDoanhThuService';
import {
  ensureCheckerSchemasOnce,
  getCachedDropdownData,
  getCachedPhanCongBaiXeRows,
  getTabResponseCache,
  getTabResponseCacheWithSWR,
  setTabResponseCache,
  getTongHopBaseCache,
  getTongHopBaseCacheWithSWR,
  setTongHopBaseCache,
  withInFlightDedup,
  triggerBackgroundRevalidate,
  invalidateCheckerCache,
} from '@/lib/checkerCache';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import {
  isStrictSecondCkMatchShift,
  buildStrictSecondValidWhereSql,
  buildStrictSecondPairScoreSql,
} from '@/lib/ckDhMatchSql';
import { getVehicleHtkdFallbackLookup } from '@/lib/vehicleHtkdFallback';
import { getShiftXanhSmFraudMap } from '@/lib/xanhSmFraudDetector';
import {
  normalizeDriverCode,
  normalizeDriverDisplayText,
  stripDriverCodeB,
  sqlNormalizeDriverCode,
  sqlAltDriverCodeForJoin,
} from '@/lib/driverCodeNormalizer';
import { autoMatchAllSourcesWithDongHo } from '@/lib/autoMatchAllSources';
import {
  buildSqlStrictCompanyFilterForDh,
  buildSqlLichSuChotCompanyFilter,
} from '@/lib/companyScope';
import sql from 'mssql';

let cachedLichSuHasCongTyId: boolean | null = null;
async function hasLichSuChotCongTyIdColumn(pool: sql.ConnectionPool): Promise<boolean> {
  if (cachedLichSuHasCongTyId === true) return true;
  try {
    const chk = await pool.request().query(`
      SELECT CASE WHEN COL_LENGTH('[checker-namthang].[dbo].[lichSuChotDoanhThu]', 'congTyId') IS NOT NULL THEN 1 ELSE 0 END AS ok
    `);
    const ok = chk.recordset?.[0]?.ok === 1;
    if (ok) cachedLichSuHasCongTyId = true;
    return ok;
  } catch {
    return false;
  }
}

export const dynamic = 'force-dynamic';

function buildRegionCondition(region: string, paramName: string): string {
  const r = (region || '').toLowerCase().trim();
  if (r === 'cm' || r.includes('cà mau') || r.includes('ca mau')) {
    return `(soHieu LIKE 'CM%')`;
  } else if (r === 'rg' || r === 'kg' || r.includes('rạch giá') || r.includes('rach gia') || r.includes('kiên giang') || r.includes('kien giang')) {
    return `(soHieu LIKE 'RG%' OR soHieu LIKE 'KG%' OR soHieu LIKE 'TH%')`;
  } else if (r === 'pq' || r.includes('phú quốc') || r.includes('phu quoc')) {
    return `(soHieu LIKE 'PQ%')`;
  } else if (r === 'ag' || r.includes('an giang')) {
    return `(soHieu LIKE 'AG%')`;
  } else if (r === 'ct' || r.includes('cần thơ') || r.includes('can tho')) {
    return `(soHieu LIKE 'CT%')`;
  } else if (r === 'bl' || r.includes('bạc liêu') || r.includes('bac lieu')) {
    return `(soHieu LIKE 'BL%')`;
  } else if (r === 'vl' || r.includes('vĩnh long') || r.includes('vinh long')) {
    return `(soHieu LIKE 'VL%')`;
  } else if (r === 'st' || r.includes('sóc trăng') || r.includes('soc trang')) {
    return `(soHieu LIKE 'ST%')`;
  } else if (r === 'hg' || r.includes('hậu giang') || r.includes('hau giang')) {
    return `(soHieu LIKE 'HG%')`;
  }
  return `(diemDau LIKE @${paramName} OR diemCuoi LIKE @${paramName})`;
}

function buildShiftRegionCondition(region: string, paramName: string): string {
  const r = (region || '').toLowerCase().trim();
  if (r === 'cm' || r.includes('cà mau') || r.includes('ca mau')) {
    return `(nk.khuVuc LIKE N'%Cà Mau%')`;
  } else if (r === 'rg' || r === 'kg' || r.includes('rạch giá') || r.includes('rach gia') || r.includes('kiên giang') || r.includes('kien giang')) {
    return `(nk.khuVuc LIKE N'%Rạch Giá%' OR nk.khuVuc LIKE N'%Kiên Giang%')`;
  } else if (r === 'pq' || r.includes('phú quốc') || r.includes('phu quoc')) {
    return `(nk.khuVuc LIKE N'%Phú Quốc%')`;
  } else if (r === 'ag' || r.includes('an giang')) {
    return `(nk.khuVuc LIKE N'%An Giang%')`;
  } else if (r === 'ct' || r.includes('cần thơ') || r.includes('can tho')) {
    return `(nk.khuVuc LIKE N'%Cần Thơ%')`;
  } else if (r === 'bl' || r.includes('bạc liêu') || r.includes('bac lieu')) {
    return `(nk.khuVuc LIKE N'%Bạc Liêu%')`;
  } else if (r === 'vl' || r.includes('vĩnh long') || r.includes('vinh long')) {
    return `(nk.khuVuc LIKE N'%Vĩnh Long%')`;
  } else if (r === 'st' || r.includes('sóc trăng') || r.includes('soc trang')) {
    return `(nk.khuVuc LIKE N'%Sóc Trăng%')`;
  } else if (r === 'hg' || r.includes('hậu giang') || r.includes('hau giang')) {
    return `(nk.khuVuc LIKE N'%Hậu Giang%')`;
  }
  return `nk.khuVuc LIKE @${paramName}`;
}

function buildLenCaRegionCondition(region: string, paramName: string): string {
  const r = (region || '').toLowerCase().trim();
  if (r === 'cm' || r.includes('cà mau') || r.includes('ca mau')) {
    return `(lc.khuVuc LIKE N'%Cà Mau%')`;
  } else if (r === 'rg' || r === 'kg' || r.includes('rạch giá') || r.includes('rach gia') || r.includes('kiên giang') || r.includes('kien giang')) {
    return `(lc.khuVuc LIKE N'%Rạch Giá%' OR lc.khuVuc LIKE N'%Kiên Giang%')`;
  } else if (r === 'pq' || r.includes('phú quốc') || r.includes('phu quoc')) {
    return `(lc.khuVuc LIKE N'%Phú Quốc%')`;
  } else if (r === 'ag' || r.includes('an giang')) {
    return `(lc.khuVuc LIKE N'%An Giang%')`;
  } else if (r === 'ct' || r.includes('cần thơ') || r.includes('can tho')) {
    return `(lc.khuVuc LIKE N'%Cần Thơ%')`;
  } else if (r === 'bl' || r.includes('bạc liêu') || r.includes('bac lieu')) {
    return `(lc.khuVuc LIKE N'%Bạc Liêu%')`;
  } else if (r === 'vl' || r.includes('vĩnh long') || r.includes('vinh long')) {
    return `(lc.khuVuc LIKE N'%Vĩnh Long%')`;
  } else if (r === 'st' || r.includes('sóc trăng') || r.includes('soc trang')) {
    return `(lc.khuVuc LIKE N'%Sóc Trăng%')`;
  } else if (r === 'hg' || r.includes('hậu giang') || r.includes('hau giang')) {
    return `(lc.khuVuc LIKE N'%Hậu Giang%')`;
  }
  return `lc.khuVuc LIKE @${paramName}`;
}

let traTruocSchemaEnsured = false;

function cloneRequest(pool: sql.ConnectionPool, sourceReq: sql.Request): sql.Request {
  const req = pool.request();
  const params = (sourceReq as any).parameters;
  if (params) {
    for (const key of Object.keys(params)) {
      const p = params[key];
      req.input(p.name, p.type, p.value);
    }
  }
  return req;
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);

    const { searchParams } = new URL(request.url);
    const tab = (searchParams.get('tab') || 'cuoc-xe-dong-ho') as CheckerTabType;
    const isExport = searchParams.get('export') === '1';
    const forceRefresh = searchParams.get('refresh') === '1' || searchParams.get('refresh') === 'true' || searchParams.get('forceRefresh') === '1';
    const noCache = forceRefresh || searchParams.get('nocache') === '1' || searchParams.get('noCache') === '1';

    const authScopeKey = auth
      ? `${auth.isAdmin ? 'ADMIN' : `CTY_${auth.congTyId || 0}_U_${auth.user?.tenDangNhap || ''}_KV_${(auth.allowedKhuVucs || []).join(',')}`}`
      : 'ANON';

    const sortedParams = Array.from(searchParams.entries())
      .filter(([k]) => k !== '_t' && k !== 'nocache' && k !== 'noCache' && k !== 'refresh' && k !== 'forceRefresh')
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('&');
    const fullRequestCacheKey = `tab:${tab}|scope:${authScopeKey}|q:${sortedParams}`;

    const swrEntry = (!isExport && !noCache)
      ? getTabResponseCacheWithSWR<CheckerResponse>(fullRequestCacheKey)
      : null;
    if (swrEntry && swrEntry.value && !swrEntry.isStale) {
      return NextResponse.json<CheckerResponse>(swrEntry.value);
    }

    const executeRequest = async (): Promise<CheckerResponse> => {
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const rawPageSize = parseInt(searchParams.get('pageSize') || '20', 10);
    const isAll = rawPageSize >= 10000 || rawPageSize === -1 || searchParams.get('pageSize') === 'all';
    const pageSize = isAll ? 100000 : Math.min(500, Math.max(5, rawPageSize));
    const search = searchParams.get('search')?.trim() || '';
    const requestedKhuVuc = searchParams.get('khuVuc')?.trim() || '';
    const tuNgay = searchParams.get('tuNgay')?.trim() || '';
    const denNgay = searchParams.get('denNgay')?.trim() || '';
    const ngay = searchParams.get('ngay')?.trim() || searchParams.get('ngayDoiSoat')?.trim() || '';
    const phanLoaiCa = searchParams.get('phanLoaiCa')?.trim() || 'ALL';
    const loaiCuocFilter = searchParams.get('loaiCuoc')?.trim() || 'ALL';
    const trangThaiDo = searchParams.get('trangThaiDo')?.trim() || 'ALL';
    const trangThaiCaFilter = searchParams.get('trangThaiCa')?.trim() || 'ALL';
    const loaiHopDongFilter = searchParams.get('loaiHopDong')?.trim() || 'ALL';
    const chieuDiFilter = searchParams.get('chieuDi')?.trim() || 'ALL';
    const dangKyTreFilter = searchParams.get('dangKyTre')?.trim() || 'ALL';
    const chuaDuKmFilter = searchParams.get('chuaDuKm')?.trim() || 'ALL';
    const loaiCheckerFilter = searchParams.get('loaiChecker')?.trim() || 'ALL';
    const soChoFilter = searchParams.get('soCho')?.trim() || 'ALL';
    const loaiHinhHopTacFilter = searchParams.get('loaiHinhHopTac')?.trim() || 'ALL';
    const hinhThucKinhDoanhFilter = searchParams.get('hinhThucKinhDoanh')?.trim() || 'ALL';
    const phaiThuAmFilter = searchParams.get('phaiThuAm')?.trim() || 'ALL';
    const sortByParam = searchParams.get('sortBy')?.trim() || '';
    const sortDirSql: 'ASC' | 'DESC' = searchParams.get('sortDir')?.toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const buildSqlOrderBy = (
      sortMap: Record<string, { expr: string; kind?: 'text' | 'date' | 'num' }>,
      defaultOrder: string,
      tieBreaker: string
    ): string => {
      if (!sortByParam || !sortMap[sortByParam]) return defaultOrder;
      const item = sortMap[sortByParam];
      if (item.kind === 'text') {
        return `CASE WHEN (${item.expr}) IS NULL OR LTRIM(RTRIM(${item.expr})) IN (N'', N'—', N'-') THEN 1 ELSE 0 END ASC, ${item.expr} ${sortDirSql}, ${tieBreaker}`;
      }
      if (item.kind === 'date') {
        return `CASE WHEN (${item.expr}) IS NULL THEN 1 ELSE 0 END ASC, ${item.expr} ${sortDirSql}, ${tieBreaker}`;
      }
      return `${item.expr} ${sortDirSql}, ${tieBreaker}`;
    };

    // Chu kỳ đối soát: từ 05:00 ngày T đến 05:00 ngày T+1 (đối với Cuốc xe đồng hồ & Lên ca)
    // Đối với Hợp đồng / Tour: lấy từ 00:00:00 ngày T đến 05:00:00 ngày T+1 để bao quát cả các hợp đồng rạng sáng
    let startWindow: Date | null = null;
    let endWindow: Date | null = null;
    let normalizedNgay = '';
    if (ngay) {
      let y = 0, m = 0, d = 0;
      if (ngay.includes('/')) {
        const parts = ngay.split('/').map(Number);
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
        const parts = ngay.split('-').map(Number);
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
      if (y > 0 && m > 0 && d > 0) {
        normalizedNgay = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      } else {
        normalizedNgay = ngay;
      }
      startWindow = new Date(y, m - 1, d, 5, 0, 0);
      endWindow = new Date(y, m - 1, d + 1, 5, 0, 0);
    } else {
      if (tuNgay) {
        let y = 0, m = 0, d = 0;
        if (tuNgay.includes('/')) {
          const parts = tuNgay.split('/').map(Number);
          d = parts[0]; m = parts[1]; y = parts[2];
        } else {
          const parts = tuNgay.split('-').map(Number);
          y = parts[0]; m = parts[1]; d = parts[2];
        }
        startWindow = new Date(y, m - 1, d, 0, 0, 0);
      }
      if (denNgay) {
        let y = 0, m = 0, d = 0;
        if (denNgay.includes('/')) {
          const parts = denNgay.split('/').map(Number);
          d = parts[0]; m = parts[1]; y = parts[2];
        } else {
          const parts = denNgay.split('-').map(Number);
          y = parts[0]; m = parts[1]; d = parts[2];
        }
        endWindow = new Date(y, m - 1, d, 23, 59, 59, 999);
      }
    }

    const pool = await getDbPool();
    await ensureCheckerSchemasOnce(pool);

    const viewerScopedCongTyId = auth && !auth.isAdmin ? (auth.congTyId ?? null) : null;

    if (forceRefresh) {
      if (normalizedNgay) {
        await autoMatchAllSourcesWithDongHo(pool, normalizedNgay, true, viewerScopedCongTyId);
      }
      invalidateCheckerCache('manual-refresh');
      invalidateShiftWorksCache(normalizedNgay || undefined);
    }

    const countReq = pool.request();
    const dataReq = pool.request();

    // Cho phép gọi .input() nhiều lần mà không bị lỗi "The parameter name has already been declared"
    const wrapSafeInput = (req: sql.Request) => {
      const orig = req.input.bind(req);
      (req as any).input = function (name: string, typeOrVal: any, val?: any) {
        if ((this.parameters as any) && (this.parameters as any)[name]) {
          (this.parameters as any)[name].value = val !== undefined ? val : typeOrVal;
          return this;
        }
        return orig(name, typeOrVal, val);
      };
    };
    wrapSafeInput(countReq);
    wrapSafeInput(dataReq);

    // Luôn đăng ký các tham số ngày chung cho countReq và dataReq để không bao giờ bị lỗi
    // "Must declare the scalar variable @ngayDoiSoat / @ngay / @startWindow / @endWindow"
    countReq.input('ngayDoiSoat', sql.VarChar(20), normalizedNgay || null);
    dataReq.input('ngayDoiSoat', sql.VarChar(20), normalizedNgay || null);
    countReq.input('ngay', sql.VarChar(20), normalizedNgay || null);
    dataReq.input('ngay', sql.VarChar(20), normalizedNgay || null);
    countReq.input('startWindow', sql.DateTime, startWindow || new Date(1970, 0, 1));
    dataReq.input('startWindow', sql.DateTime, startWindow || new Date(1970, 0, 1));
    countReq.input('endWindow', sql.DateTime, endWindow || new Date(2099, 11, 31, 23, 59, 59));
    dataReq.input('endWindow', sql.DateTime, endWindow || new Date(2099, 11, 31, 23, 59, 59));

    // Xác định khu vực được phép theo quyền
    let allowedKhuVucs: string[] | null = null;
    if (auth && !auth.isAdmin) {
      allowedKhuVucs = auth.allowedKhuVucs || [];
      if (allowedKhuVucs.length === 0) {
        return {
          success: true,
          tab,
          total: 0,
          page,
          pageSize,
          totalPages: 0,
          data: [],
          stats: { tongCuoc: 0, tongDoanhThu: 0, tongVeVi: 0, tongTruTien: 0 },
          khuVucs: [],
        };
      }
    }

    const offset = (page - 1) * pageSize;
    countReq.input('offset', sql.Int, offset);
    dataReq.input('offset', sql.Int, offset);
    countReq.input('pageSize', sql.Int, pageSize);
    dataReq.input('pageSize', sql.Int, pageSize);

    // ============================================================
    // 0. TAB: SỐ LIỆU CUỐC KHÁCH (KẾT QUẢ ĐỐI SOÁT & SO SÁNH KM)
    // ============================================================
    // ============================================================
    // 0. TAB: SỐ LIỆU CUỐC KHÁCH (6 CỘT CHÍNH & DỮ LIỆU ĐÃ CHỐT DOANH THU)
    // ============================================================
    if (tab === 'so-lieu-cuoc-khach') {
      const conditions: string[] = ['isLatest = 1'];

      const hasLsCtyCol = await hasLichSuChotCongTyIdColumn(pool);

      if (allowedKhuVucs && allowedKhuVucs.length > 0) {
        const pList = allowedKhuVucs.map((kv, i) => {
          const p = `authKv_${i}`;
          countReq.input(p, sql.NVarChar, `%${kv}%`);
          dataReq.input(p, sql.NVarChar, `%${kv}%`);
          return buildRegionCondition(kv, p).replace(/\bbienSo\b/g, 'bienKiemSoat').replace(/\b(diemDau|diemCuoi)\b/g, 'soHieu');
        });
        if (auth && !auth.isAdmin && auth.congTyId) {
          countReq.input('authCongTyIdCk', sql.Int, auth.congTyId);
          dataReq.input('authCongTyIdCk', sql.Int, auth.congTyId);
          const lsCtyCond = buildSqlLichSuChotCompanyFilter('l', auth.congTyId, 'authCongTyIdCk', hasLsCtyCol);
          conditions.push(`(
            ((ISNULL(LTRIM(RTRIM(soHieu)), '') <> '' OR ISNULL(LTRIM(RTRIM(bienKiemSoat)), '') <> '') AND (${pList.join(' OR ')}))
            OR (ISNULL(LTRIM(RTRIM(soHieu)), '') = '' AND chotId > 0 AND chotId IN (
              SELECT l.id FROM [checker-namthang].[dbo].[lichSuChotDoanhThu] l WITH (NOLOCK)
              WHERE ${lsCtyCond}
            ))
          )`);
        } else {
          conditions.push(`(${pList.join(' OR ')})`);
        }
      } else if (allowedKhuVucs && allowedKhuVucs.length === 0) {
        conditions.push('1=0');
      }

      if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
        conditions.push(buildRegionCondition(requestedKhuVuc, 'khuVuc').replace(/\bbienSo\b/g, 'bienKiemSoat').replace(/\b(diemDau|diemCuoi)\b/g, 'soHieu'));
        countReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
        dataReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
      }

      if (search) {
        const cleanSearch = search.replace(/[-.\s]/g, '');
        conditions.push(`(
          soHieu LIKE @search OR
          bienKiemSoat LIKE @search OR
          REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '') LIKE @cleanSearch OR
          laiXe LIKE @search
        )`);
        countReq.input('search', sql.NVarChar, `%${search}%`);
        dataReq.input('search', sql.NVarChar, `%${search}%`);
        countReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
        dataReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
      }

      if (normalizedNgay) {
        conditions.push('ngayDoiSoat = CAST(@ngayDoiSoat AS DATE)');
      } else {
        if (startWindow) {
          conditions.push('batDau >= @startWindow');
          countReq.input('startWindow', sql.DateTime, startWindow);
          dataReq.input('startWindow', sql.DateTime, startWindow);
        }
        if (endWindow) {
          conditions.push('batDau < @endWindow');
          countReq.input('endWindow', sql.DateTime, endWindow);
          dataReq.input('endWindow', sql.DateTime, endWindow);
        }
      }

      // Lấy thông tin lần chốt gần nhất từ lichSuChotDoanhThu theo phạm vi công ty
      let thongTinChot: any = null;
      try {
        const chotReq = pool.request();
        let chotWhere = 'WHERE isLatest = 1';
        if (normalizedNgay) {
          chotReq.input('ngayParam', sql.Date, normalizedNgay);
          chotWhere += ' AND ngayChot = @ngayParam';
        } else if (startWindow) {
          chotReq.input('startD', sql.Date, startWindow);
          chotWhere += ' AND ngayChot = @startD';
        }
        if (auth && !auth.isAdmin) {
          if (auth.congTyId) {
            chotReq.input('authCongTyId', sql.Int, auth.congTyId);
            chotWhere += ` AND ${buildSqlLichSuChotCompanyFilter('', auth.congTyId, 'authCongTyId', hasLsCtyCol)}`;
          } else {
            chotWhere += ` AND 1=0`;
          }
        }
        const chotRes = await chotReq.query(`
          SELECT TOP 1 *
          FROM [checker-namthang].[dbo].[lichSuChotDoanhThu] WITH (NOLOCK)
          ${chotWhere}
          ORDER BY lanChot DESC, id DESC
        `);
        thongTinChot = chotRes.recordset[0] || null;
      } catch (err) {
        console.warn('Error querying lichSuChotDoanhThu:', err);
      }

      const whereClause = conditions.join(' AND ');

      // Đếm và lấy dữ liệu song song từ bảng soLieuCuocKhachChot
      const countSql = `
        SELECT 
          COUNT(*) AS total,
          SUM(ISNULL(thucThu, 0)) AS tongThucThu,
          SUM(ISNULL(thanhTien, 0)) AS tongGiaTho,
          SUM(ISNULL(thucThu, 0) - ISNULL(thanhTien, 0)) AS tongChenhLech,
          SUM(ISNULL(kmCoKhach, 0)) AS tongKmCoKhach,
          SUM(ISNULL(tongKm, 0)) AS tongKmVanDoanh,
          SUM(ISNULL(thoiGianCho, 0)) AS tongThoiGianCho
        FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] WITH (NOLOCK)
        WHERE ${whereClause}
      `;
      const dataSql = `
        SELECT 
          id,
          soHieu,
          bienKiemSoat,
          CONVERT(VARCHAR(19), batDau, 120) AS batDau,
          CONVERT(VARCHAR(19), ketThuc, 120) AS ketThuc,
          ISNULL(thoiGianCho, 0) AS thoiGianCho,
          ISNULL(thucThu, 0) AS thucThu,
          laiXe,
          ISNULL(kmCoKhach, 0) AS kmCoKhach,
          ISNULL(kmRong, 0) AS kmRong,
          ISNULL(tongKm, 0) AS tongKm,
          ISNULL(phiCho, 0) AS phiCho,
          ISNULL(thanhTien, 0) AS thanhTien,
          hinhThucThanhToan,
          diemDau,
          diemCuoi,
          lanChot,
          isLatest,
          CONVERT(VARCHAR(19), ngayTao, 120) AS ngayTao,
          bienKiemSoat AS bienSo,
          soHieu AS soTai,
          CONVERT(VARCHAR(19), batDau, 120) AS thoiGianTao,
          thucThu AS doanhThu
        FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] WITH (NOLOCK)
        WHERE ${whereClause}
        ORDER BY ${buildSqlOrderBy({
          soHieu: { expr: 'soHieu', kind: 'text' },
          bienKiemSoat: { expr: 'bienKiemSoat', kind: 'text' },
          batDau: { expr: 'batDau', kind: 'date' },
          ketThuc: { expr: 'ketThuc', kind: 'date' },
          thoiGianCho: { expr: 'ISNULL(thoiGianCho, 0)', kind: 'num' },
          thucThu: { expr: 'ISNULL(thucThu, 0)', kind: 'num' },
          laiXe: { expr: 'laiXe', kind: 'text' },
          kmCoKhach: { expr: 'ISNULL(kmCoKhach, 0)', kind: 'num' },
          kmRong: { expr: 'ISNULL(kmRong, 0)', kind: 'num' },
          tongKm: { expr: 'ISNULL(tongKm, 0)', kind: 'num' },
          phiCho: { expr: 'ISNULL(phiCho, 0)', kind: 'num' },
          thanhTien: { expr: 'ISNULL(thanhTien, 0)', kind: 'num' },
          hinhThucThanhToan: { expr: 'hinhThucThanhToan', kind: 'text' },
          diemDau: { expr: 'diemDau', kind: 'text' },
          diemCuoi: { expr: 'diemCuoi', kind: 'text' },
          trangThai: { expr: 'id', kind: 'num' },
        }, 'batDau DESC, id DESC', 'id DESC')}
        OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
      `;
      const [countRes, dataRes] = await Promise.all([
        countReq.query(countSql),
        dataReq.query(dataSql),
      ]);
      const row = countRes.recordset[0] || {};
      const total = row.total || 0;
      const tongKmVanDoanh = row.tongKmVanDoanh || 0;
      const tongKmCoKhach = row.tongKmCoKhach || 0;
      const tyLeCoKhachTb = tongKmVanDoanh > 0 ? Math.round((tongKmCoKhach / tongKmVanDoanh) * 1000) / 10 : 0;

      const stats = {
        tongCuoc: total,
        tongDoanhThu: row.tongThucThu || 0,
        tongVeVi: row.tongGiaTho || 0,
        tongTruTien: row.tongChenhLech || 0,
        tongKmCoKhach,
        tongKmVanDoanh,
        tongKmRong: Math.max(0, tongKmVanDoanh - tongKmCoKhach),
        tyLeCoKhachTb,
        tongThucThu: row.tongThucThu || 0,
        tongGiaTho: row.tongGiaTho || 0,
        tongChenhLech: row.tongChenhLech || 0,
        tongCuocApp: 0,
        tongCuocGsm: 0,
        tongCuocHuy: 0,
        isReconciled: !!thongTinChot,
      };
      const rows: any[] = dataRes.recordset || [];

      return {
        success: true,
        tab,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1,
        data: rows,
        stats: stats as any,
        khuVucs: allowedKhuVucs || ['Cà Mau', 'Rạch Giá', 'Phú Quốc', 'Vĩnh Long', 'Cần Thơ', 'Bạc Liêu', 'Hậu Giang', 'Sóc Trăng', 'An Giang'],
        daChot: !!thongTinChot,
        thongTinChot,
      };
    }

    // ============================================================
    // TAB: DANH SÁCH LÊN XUỐNG CA (Khớp CSDL & Module Nhật ký ca xe)
    // ============================================================
    if (tab === 'danh-sach-len-ca' || (tab as any) === 'danh-sach-len-xuong-ca') {
      const conditions: string[] = ['nk.ngayXoa IS NULL'];

      if (allowedKhuVucs) {
        const pList = allowedKhuVucs.map((kv, i) => {
          const p = `authKv_${i}`;
          countReq.input(p, sql.NVarChar, `%${kv}%`);
          dataReq.input(p, sql.NVarChar, `%${kv}%`);
          return `nk.khuVuc LIKE @${p}`;
        });
        conditions.push(`(${pList.join(' OR ')})`);
      }

      if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
        conditions.push('nk.khuVuc LIKE @khuVuc');
        countReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
        dataReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
      }

      if (search) {
        const cleanSearch = search.replace(/[-.\s]/g, '');
        const searchNoB = stripDriverCodeB(cleanSearch);
        conditions.push(`(
          COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) LIKE @search OR
          pt.soTai LIKE @search OR
          pt.bienKiemSoat LIKE @search OR
          pt.cleanBks LIKE @cleanSearch OR
          nk.maTaiXe LIKE @search OR
          (@searchNoB <> '' AND nk.maTaiXe LIKE @searchNoB) OR
          nv.hoTen LIKE @search OR
          nv_alt.hoTen LIKE @search OR
          dt.hoTen LIKE @search
        )`);
        countReq.input('search', sql.NVarChar, `%${search}%`);
        dataReq.input('search', sql.NVarChar, `%${search}%`);
        countReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
        dataReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
        countReq.input('searchNoB', sql.NVarChar, searchNoB ? `%${searchNoB}%` : '');
        dataReq.input('searchNoB', sql.NVarChar, searchNoB ? `%${searchNoB}%` : '');
      }

      // Lọc theo Số chỗ, Loại hình hợp tác, Hình thức kinh doanh
      if (soChoFilter && soChoFilter !== 'ALL') {
        const parsedSoCho = parseInt(soChoFilter, 10);
        if (!isNaN(parsedSoCho)) {
          countReq.input('soChoFilter', sql.Int, parsedSoCho);
          dataReq.input('soChoFilter', sql.Int, parsedSoCho);
          if (parsedSoCho === 5) {
            conditions.push('(pt.soCho = @soChoFilter OR pt.soCho IS NULL)');
          } else {
            conditions.push('pt.soCho = @soChoFilter');
          }
        }
      }

      if (loaiHinhHopTacFilter && loaiHinhHopTacFilter !== 'ALL') {
        countReq.input('loaiHinhHopTacFilter', sql.NVarChar, loaiHinhHopTacFilter);
        dataReq.input('loaiHinhHopTacFilter', sql.NVarChar, loaiHinhHopTacFilter);
        if (loaiHinhHopTacFilter.toLowerCase() === 'xe công ty') {
          conditions.push("(nk.loaiHinhHopTac = @loaiHinhHopTacFilter OR nk.loaiHinhHopTac IS NULL OR LTRIM(RTRIM(nk.loaiHinhHopTac)) = '')");
        } else {
          conditions.push('nk.loaiHinhHopTac = @loaiHinhHopTacFilter');
        }
      }

      if (hinhThucKinhDoanhFilter && hinhThucKinhDoanhFilter !== 'ALL') {
        countReq.input('hinhThucKinhDoanhFilter', sql.NVarChar, hinhThucKinhDoanhFilter);
        dataReq.input('hinhThucKinhDoanhFilter', sql.NVarChar, hinhThucKinhDoanhFilter);
        if (hinhThucKinhDoanhFilter.toLowerCase() === 'taxi điện') {
          conditions.push("(nk.hinhThucKinhDoanh = @hinhThucKinhDoanhFilter OR nk.hinhThucKinhDoanh IS NULL OR LTRIM(RTRIM(nk.hinhThucKinhDoanh)) = '')");
        } else {
          conditions.push('nk.hinhThucKinhDoanh = @hinhThucKinhDoanhFilter');
        }
      }

      // Chu kỳ đối soát: Khớp hoàn toàn với Module Nhật Ký Ca Xe theo chuẩn nửa mở [@startWindow, @endWindow)
      // Loại bỏ các ca cũ kết thúc ĐÚNG mốc đầu ca @startWindow (VD: 16/11 17:08 -> 17/11 05:00 không tính vào ca 17/11)
      if (startWindow && endWindow) {
        conditions.push(`(
          ( nk.thoiGianBatDau >= @startWindow AND nk.thoiGianBatDau < @endWindow )
          OR
          ( nk.thoiGianBatDau < @endWindow AND (nk.thoiGianKetThuc > @startWindow OR nk.thoiGianKetThuc IS NULL) )
        )`);
        countReq.input('startWindow', sql.DateTime, startWindow);
        dataReq.input('startWindow', sql.DateTime, startWindow);
        countReq.input('endWindow', sql.DateTime, endWindow);
        dataReq.input('endWindow', sql.DateTime, endWindow);
      } else if (startWindow) {
        conditions.push('(nk.thoiGianBatDau >= @startWindow OR nk.thoiGianKetThuc > @startWindow OR nk.trangThai = \'DANG_DIEN_RA\')');
        countReq.input('startWindow', sql.DateTime, startWindow);
        dataReq.input('startWindow', sql.DateTime, startWindow);
      }

      const baseWhereClause = conditions.join(' AND ');

      // Phân loại ca theo loaiHoatDong: LEN_CA = Lên ca, XE_XUONG_CA = Xuống ca
      const effectivePhanLoaiCa = phanLoaiCa !== 'ALL' ? phanLoaiCa : trangThaiCaFilter;
      if (effectivePhanLoaiCa === 'LEN_CA') {
        conditions.push("(nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)");
      } else if (effectivePhanLoaiCa === 'XUONG_CA') {
        conditions.push("(nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA')");
      }

      const whereClause = conditions.join(' AND ');

      // 1 & 2 & 3. Đếm số lượng, lấy dữ liệu phân trang và lấy danh mục bộ lọc SONG SONG (Promise.all)
      const countSql = `
        SELECT 
          COUNT(*) AS totalAll,
          COUNT(CASE WHEN nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL THEN 1 END) AS tongLenCa,
          COUNT(CASE WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN 1 END) AS tongXuongCa,
          COUNT(DISTINCT COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), NULLIF(LTRIM(RTRIM(pt.soTai)), ''), pt.bienKiemSoat)) AS tongXe,
          COUNT(CASE WHEN nk.loaiHinhHopTac LIKE N'%công ty%' THEN 1 END) AS tongXeCongTy,
          COUNT(CASE WHEN nk.loaiHinhHopTac LIKE N'%thương quyền%' OR nk.loaiHinhHopTac LIKE N'%trả góp%' OR nk.loaiHinhHopTac LIKE N'%hợp tác%' THEN 1 END) AS tongXeThuongQuyen
        FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK)
        LEFT JOIN [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK) ON nk.phuongTienId = pt.id
        LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv WITH (NOLOCK)
          ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt WITH (NOLOCK)
          ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
          AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt WITH (NOLOCK) ON nk.taiXeId = dt.id
        WHERE ${baseWhereClause}
      `;

      const dataSql = `
        SELECT 
          nk.id,
          nk.thoiGianBatDau AS thoiGianLenCa,
          nk.thoiGianBatDau AS thoiGianNhanCa,
          nk.thoiGianKetThuc AS thoiGianTraCa,
          nk.thoiGianKetThuc AS thoiGianXuongCa,
          COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) AS soTai,
          pt.bienKiemSoat,
          pt.soCho,
          CASE 
            WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN NULL 
            ELSE ${sqlNormalizeDriverCode('nk.maTaiXe')} 
          END AS maTaiXe,
          CASE 
            WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN N'' 
            ELSE COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen, N'') 
          END AS hoTenTaiXe,
          CASE 
            WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN N'' 
            ELSE COALESCE(nv.soDienThoai, nv_alt.soDienThoai, dt.soDienThoai, '') 
          END AS sdtTaiXe,
          nk.khuVuc,
          nk.loaiHinhHopTac,
          nk.hinhThucKinhDoanh,
          nk.hinhThucLuong,
          nk.loaiHoatDong,
          CASE 
            WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN N'Xuống ca' 
            ELSE N'Lên ca' 
          END AS trangThaiCa,
          CASE 
            WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN 'XUONG_CA' 
            ELSE 'LEN_CA' 
          END AS phanLoaiCa,
          nk.lyDo AS lyDoXuongCa,
          nk.odoBatDau AS odoNhanCa,
          nk.odoKetThuc AS odoTraCa,
          N'Hệ thống GPS/Nhật ký ca xe' AS nhanVienTao,
          nk.ghiChu
        FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK)
        LEFT JOIN [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK) ON nk.phuongTienId = pt.id
        LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv WITH (NOLOCK)
          ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt WITH (NOLOCK)
          ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
          AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt WITH (NOLOCK) ON nk.taiXeId = dt.id
        WHERE ${whereClause}
        ORDER BY ${buildSqlOrderBy({
          thoiGianLenCa: { expr: 'nk.thoiGianBatDau', kind: 'date' },
          thoiGianXuongCa: { expr: 'nk.thoiGianKetThuc', kind: 'date' },
          trangThaiCa: { expr: "CASE WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN N'Xuống ca' ELSE N'Lên ca' END", kind: 'text' },
          lyDoXuongCa: { expr: 'nk.lyDo', kind: 'text' },
          bienKiemSoat: { expr: 'pt.bienKiemSoat', kind: 'text' },
          soTai: { expr: "COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai)", kind: 'text' },
          soCho: { expr: 'ISNULL(pt.soCho, 5)', kind: 'num' },
          hoTenTaiXe: { expr: "CASE WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN NULL ELSE COALESCE(nv.hoTen, dt.hoTen) END", kind: 'text' },
          sdtTaiXe: { expr: "CASE WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN NULL ELSE COALESCE(nv.soDienThoai, dt.soDienThoai) END", kind: 'text' },
          khuVuc: { expr: 'nk.khuVuc', kind: 'text' },
          loaiHinhHopTac: { expr: "ISNULL(nk.loaiHinhHopTac, N'Xe Công ty')", kind: 'text' },
          hinhThucKinhDoanh: { expr: "ISNULL(nk.hinhThucKinhDoanh, N'Taxi điện')", kind: 'text' },
          odoNhanCa: { expr: 'ISNULL(nk.odoBatDau, -1)', kind: 'num' },
          ghiChu: { expr: 'nk.ghiChu', kind: 'text' },
        }, 'COALESCE(nk.thoiGianKetThuc, nk.thoiGianBatDau) DESC, nk.id DESC', 'nk.id DESC')}
        OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
      `;

      const fetchDropdownMeta = !isExport
        ? getCachedDropdownData('dslxc_dropdowns', async () => {
            const ddRes = await pool.request().query(`
              SELECT DISTINCT tenBaiXe AS khuVuc FROM [checker-namthang].[dbo].[baiXe] WITH (NOLOCK);
              SELECT DISTINCT pt.soCho FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK) WHERE pt.soCho IS NOT NULL ORDER BY pt.soCho ASC;
              SELECT DISTINCT LTRIM(RTRIM(nk.loaiHinhHopTac)) AS loaiHinhHopTac FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK) WHERE nk.loaiHinhHopTac IS NOT NULL AND LTRIM(RTRIM(nk.loaiHinhHopTac)) <> '' ORDER BY LTRIM(RTRIM(nk.loaiHinhHopTac)) ASC;
              SELECT DISTINCT LTRIM(RTRIM(nk.hinhThucKinhDoanh)) AS hinhThucKinhDoanh FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK) WHERE nk.hinhThucKinhDoanh IS NOT NULL AND LTRIM(RTRIM(nk.hinhThucKinhDoanh)) <> '' ORDER BY LTRIM(RTRIM(nk.hinhThucKinhDoanh)) ASC;
            `);
            const rsets = (ddRes.recordsets as any[]) || [];
            return {
              khuVucs: (rsets[0] || []).map((r: any) => r.khuVuc).filter(Boolean),
              soChos: (rsets[1] || []).map((r: any) => Number(r.soCho)).filter((n: number) => !isNaN(n) && n > 0),
              loaiHinhHopTacs: (rsets[2] || []).map((r: any) => r.loaiHinhHopTac).filter(Boolean),
              hinhThucKinhDoanhs: (rsets[3] || []).map((r: any) => r.hinhThucKinhDoanh).filter(Boolean),
            };
          })
        : Promise.resolve(null);

      const [countRes, dataRes, ddMeta] = await Promise.all([
        !isExport ? countReq.query(countSql) : Promise.resolve(null),
        dataReq.query(dataSql),
        fetchDropdownMeta,
      ]);

      const statsRow: any = countRes?.recordset?.[0] || {};
      const rows: any[] = dataRes.recordset || [];
      let total = 0;
      if (isExport) {
        total = rows.length;
      } else if (effectivePhanLoaiCa === 'LEN_CA') {
        total = statsRow.tongLenCa || 0;
      } else if (effectivePhanLoaiCa === 'XUONG_CA') {
        total = statsRow.tongXuongCa || 0;
      } else {
        total = statsRow.totalAll || 0;
      }

      const khuVucs: string[] = (!allowedKhuVucs || allowedKhuVucs.length === 0) && ddMeta?.khuVucs?.length ? ddMeta.khuVucs : [];
      const soChos: number[] = ddMeta?.soChos?.length ? ddMeta.soChos : [5, 7];
      const loaiHinhHopTacs: string[] = ddMeta?.loaiHinhHopTacs?.length ? ddMeta.loaiHinhHopTacs : ['Xe Công ty', 'Xe thương quyền trả góp', 'Xe thương quyền hợp tác', 'Xe công vụ'];
      const hinhThucKinhDoanhs: string[] = ddMeta?.hinhThucKinhDoanhs?.length ? ddMeta.hinhThucKinhDoanhs : ['Taxi điện', 'Taxi xăng', 'Điện ăn chia', 'Xăng ăn chia', 'Khoán điện', 'Khoán xăng', 'Xe công vụ'];

      return {
        success: true,
        tab,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1,
        data: rows,
        stats: {
          tongCuoc: statsRow.totalAll ?? total,
          tongCa: statsRow.totalAll ?? total,
          tongLenCa: statsRow.tongLenCa || 0,
          tongXuongCa: statsRow.tongXuongCa || 0,
          tongXe: statsRow.tongXe || 0,
          tongXeCongTy: statsRow.tongXeCongTy || 0,
          tongXeThuongQuyen: statsRow.tongXeThuongQuyen || 0,
          tongDoanhThu: 0,
          tongVeVi: 0,
          tongTruTien: 0,
        },
        khuVucs: allowedKhuVucs && allowedKhuVucs.length > 0 
          ? allowedKhuVucs 
          : (khuVucs.length > 0 ? khuVucs : ['Cà Mau', 'Rạch Giá', 'Phú Quốc', 'Vĩnh Long', 'Cần Thơ', 'Bạc Liêu', 'Hậu Giang', 'Sóc Trăng', 'An Giang']),
        soChos,
        loaiHinhHopTacs,
        hinhThucKinhDoanhs,
      };
    }

    // ============================================================
    // 1. TAB: CUỐC XE ĐỒNG HỒ (DỮ LIỆU THÔ - 10 CỘT)
    // ============================================================
    if (tab === 'cuoc-xe-dong-ho') {
      const conditions: string[] = ['1=1'];

      if (allowedKhuVucs) {
        const pList = allowedKhuVucs.map((kv, i) => {
          const p = `authKv_${i}`;
          countReq.input(p, sql.NVarChar, `%${kv}%`);
          dataReq.input(p, sql.NVarChar, `%${kv}%`);
          return buildRegionCondition(kv, p);
        });
        
        // BC ĐỒNG HỒ THÔ: Khớp 100% số dòng đã import để không thất thoát doanh thu.
        // Row nào của xe khu vực khác nhưng có trong file import của đơn vị thì vẫn phải hiển thị đầy đủ.
        if (auth?.congTyId) {
          countReq.input('authCongTyId', sql.Int, auth.congTyId);
          dataReq.input('authCongTyId', sql.Int, auth.congTyId);
          countReq.input('authUsername', sql.NVarChar, auth.user?.tenDangNhap || '');
          dataReq.input('authUsername', sql.NVarChar, auth.user?.tenDangNhap || '');
          conditions.push(`(
            (ISNULL(LTRIM(RTRIM(dh.soHieu)), '') <> '' AND (${pList.join(' OR ')}))
            OR dh.nguoiTao = @authUsername 
            OR dh.nguoiTao IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WHERE congTyId = @authCongTyId)
            OR ((dh.nguoiTao IS NULL OR dh.nguoiTao NOT IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WHERE congTyId IS NOT NULL)) AND (${pList.join(' OR ')}))
          )`);
          conditions.push(`(
            (ISNULL(LTRIM(RTRIM(dh.soHieu)), '') <> '' AND (${pList.join(' OR ')}))
            OR dh.nguoiTao IS NULL
            OR dh.nguoiTao NOT IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WHERE congTyId IS NOT NULL AND congTyId <> @authCongTyId)
          )`);
        } else if (auth?.user?.tenDangNhap) {
          countReq.input('authUsername', sql.NVarChar, auth.user.tenDangNhap);
          dataReq.input('authUsername', sql.NVarChar, auth.user.tenDangNhap);
          conditions.push(`((ISNULL(LTRIM(RTRIM(dh.soHieu)), '') <> '' AND (${pList.join(' OR ')})) OR dh.nguoiTao = @authUsername OR (dh.nguoiTao IS NULL AND (${pList.join(' OR ')})))`);
        } else {
          conditions.push(`(${pList.join(' OR ')})`);
        }
      }

      if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
        conditions.push(buildRegionCondition(requestedKhuVuc, 'khuVuc'));
        countReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
        dataReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
      }

      if (search) {
        const cleanSearch = search.replace(/[-.\s]/g, '');
        conditions.push(`(
          soHieu LIKE @search OR
          bienSo LIKE @search OR
          cleanBienSo LIKE @cleanSearch OR
          hoTenTaiXe LIKE @search OR
          maTaiXe LIKE @search
        )`);
        countReq.input('search', sql.NVarChar, `%${search}%`);
        dataReq.input('search', sql.NVarChar, `%${search}%`);
        countReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
        dataReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
      }

      if (normalizedNgay) {
        conditions.push(`(
          caDoiSoat = @ngayDoiSoat 
          OR (
            caDoiSoat IS NULL 
            AND batDau >= @startWindow 
            AND batDau < @endWindow
          )
        )`);
        countReq.input('ngayDoiSoat', sql.VarChar(20), normalizedNgay);
        dataReq.input('ngayDoiSoat', sql.VarChar(20), normalizedNgay);
        countReq.input('startWindow', sql.DateTime, startWindow);
        dataReq.input('startWindow', sql.DateTime, startWindow);
        countReq.input('endWindow', sql.DateTime, endWindow);
        dataReq.input('endWindow', sql.DateTime, endWindow);
      } else {
        if (startWindow) {
          conditions.push('batDau >= @startWindow');
          countReq.input('startWindow', sql.DateTime, startWindow);
          dataReq.input('startWindow', sql.DateTime, startWindow);
        }
        if (endWindow) {
          conditions.push('batDau < @endWindow');
          countReq.input('endWindow', sql.DateTime, endWindow);
          dataReq.input('endWindow', sql.DateTime, endWindow);
        }
      }

      // 1. Điều kiện cơ sở (Base conditions): toàn bộ ca đối soát, KHÔNG chứa bộ lọc con loaiCuocFilter
      const baseConditions = [...conditions];
      const baseWhereClause = baseConditions.join(' AND ');
      const baseDhWhereClause = baseWhereClause.replace(/(?<![\.\w])(soHieu|bienSo|cleanBienSo|hoTenTaiXe|maTaiXe|diemDau|diemCuoi|batDau|loaiCuoc|maHopDong|maCuoc|isTruCuoc|caDoiSoat|ngayGoc|isQua5h)\b/g, 'dh.$1');

      // 2. Điều kiện lọc dữ liệu (Filter conditions): thêm loaiCuocFilter để lọc danh sách hiển thị và phân trang
      const filterConditions = [...conditions];
      if (loaiCuocFilter && loaiCuocFilter !== 'ALL') {
        if (loaiCuocFilter === 'TRU_CUOC' || loaiCuocFilter === 'Đã trừ cuốc') {
          filterConditions.push('ISNULL(isTruCuoc, 0) = 1');
        } else if (loaiCuocFilter === 'QUA_5H' || loaiCuocFilter === 'NHAN_TU_CA_TRUOC') {
          if (normalizedNgay) {
            filterConditions.push('ISNULL(isQua5h, 0) = 1 AND caDoiSoat = @ngayDoiSoat');
          } else {
            filterConditions.push('ISNULL(isQua5h, 0) = 1');
          }
        } else if (loaiCuocFilter === 'DA_CHUYEN_DI') {
          if (normalizedNgay) {
            filterConditions.push('ISNULL(isQua5h, 0) = 1 AND ngayGoc = @ngayDoiSoat AND caDoiSoat <> @ngayDoiSoat');
          } else {
            filterConditions.push('ISNULL(isQua5h, 0) = 1 AND ngayGoc IS NOT NULL AND caDoiSoat <> ngayGoc');
          }
        } else {
          filterConditions.push(`ISNULL(loaiCuoc, N'Cuốc lẻ') = @loaiCuocFilter`);
          dataReq.input('loaiCuocFilter', sql.NVarChar, loaiCuocFilter);
        }
      }

      const filterWhereClause = filterConditions.join(' AND ');
      const filterDhWhereClause = filterWhereClause.replace(/(?<![\.\w])(soHieu|bienSo|cleanBienSo|hoTenTaiXe|maTaiXe|diemDau|diemCuoi|batDau|loaiCuoc|maHopDong|maCuoc|isTruCuoc|caDoiSoat|ngayGoc|isQua5h)\b/g, 'dh.$1');

      countReq.input('trangThaiCaFilter', sql.NVarChar, trangThaiCaFilter);

      let loaiCuocSubCondition = '1=1';
      if (loaiCuocFilter && loaiCuocFilter !== 'ALL') {
        if (loaiCuocFilter === 'TRU_CUOC' || loaiCuocFilter === 'Đã trừ cuốc') {
          loaiCuocSubCondition = 'ISNULL(dh.isTruCuoc, 0) = 1';
        } else if (loaiCuocFilter === 'QUA_5H' || loaiCuocFilter === 'NHAN_TU_CA_TRUOC') {
          loaiCuocSubCondition = normalizedNgay
            ? 'ISNULL(dh.isQua5h, 0) = 1 AND dh.caDoiSoat = @ngayDoiSoat'
            : 'ISNULL(dh.isQua5h, 0) = 1';
        } else if (loaiCuocFilter === 'DA_CHUYEN_DI') {
          loaiCuocSubCondition = normalizedNgay
            ? 'ISNULL(dh.isQua5h, 0) = 1 AND dh.ngayGoc = @ngayDoiSoat AND dh.caDoiSoat <> @ngayDoiSoat'
            : 'ISNULL(dh.isQua5h, 0) = 1 AND dh.ngayGoc IS NOT NULL AND dh.caDoiSoat <> dh.ngayGoc';
        } else {
          loaiCuocSubCondition = `ISNULL(dh.loaiCuoc, N'Cuốc lẻ') = @loaiCuocFilter`;
          countReq.input('loaiCuocFilter', sql.NVarChar, loaiCuocFilter);
        }
      }

      const countSql = `
        SET NOCOUNT ON;
        DROP TABLE IF EXISTS #CntPhuongTien;
        DROP TABLE IF EXISTS #CntLenCaAll;
        DROP TABLE IF EXISTS #CntActiveLc;
        DROP TABLE IF EXISTS #CntActiveNk;

        SELECT id, soTai, cleanBks
        INTO #CntPhuongTien
        FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK);
        CREATE INDEX IX_CntPt_SoTai ON #CntPhuongTien(soTai);
        CREATE INDEX IX_CntPt_Bks ON #CntPhuongTien(cleanBks);

        SELECT MIN(id) AS id, soTai, cleanBks
        INTO #CntLenCaAll
        FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] WITH (NOLOCK)
        GROUP BY soTai, cleanBks;
        CREATE INDEX IX_CntLcAll_SoTai ON #CntLenCaAll(soTai);
        CREATE INDEX IX_CntLcAll_Bks ON #CntLenCaAll(cleanBks);

        SELECT lc.id, lc.soTai, lc.cleanBks,
               lc.hoTenTaiXe, lc.thoiGianLenCa, lc.thoiGianTraCa
        INTO #CntActiveLc
        FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
        WHERE (lc.trangThaiCa IS NULL OR lc.trangThaiCa NOT LIKE N'%xuống%')
          AND lc.thoiGianLenCa <= @endWindow
          AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa >= @startWindow)
          AND lc.hoTenTaiXe IS NOT NULL AND lc.hoTenTaiXe <> '';
        CREATE INDEX IX_CntActLc_SoTai ON #CntActiveLc(soTai, thoiGianLenCa DESC);
        CREATE INDEX IX_CntActLc_Bks ON #CntActiveLc(cleanBks, thoiGianLenCa DESC);

        SELECT nk.id, COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) AS soTai, pt.cleanBks,
               nk.thoiGianBatDau, nk.thoiGianKetThuc
        INTO #CntActiveNk
        FROM #CntPhuongTien pt
        INNER JOIN [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK) ON nk.phuongTienId = pt.id
        LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
        WHERE nk.ngayXoa IS NULL
          AND (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)
          AND nk.thoiGianBatDau <= @endWindow
          AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc >= @startWindow);
        CREATE INDEX IX_CntActNk_SoTai ON #CntActiveNk(soTai, thoiGianBatDau DESC);
        CREATE INDEX IX_CntActNk_Bks ON #CntActiveNk(cleanBks, thoiGianBatDau DESC);

        SELECT 
          COUNT(
            CASE 
              WHEN NOT (${loaiCuocSubCondition}) THEN NULL
              WHEN @trangThaiCaFilter = 'LEN_CA' THEN 
                CASE WHEN NOT (dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%') AND ((dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '') OR active_shift.hasActiveShift IS NOT NULL) THEN 1 END
              WHEN @trangThaiCaFilter = 'XUONG_CA' THEN 
                CASE WHEN (dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%') OR (NOT (dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '') AND active_shift.hasActiveShift IS NULL AND (pt_check.id IS NOT NULL OR lc_check.id IS NOT NULL)) THEN 1 END
              WHEN @trangThaiCaFilter = 'KHONG_TIM_THAY' THEN 
                CASE WHEN NOT (dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '') AND active_shift.hasActiveShift IS NULL AND pt_check.id IS NULL AND lc_check.id IS NULL THEN 1 END
              WHEN @trangThaiCaFilter = 'XUONG_CA_HOAC_CHUA_CO' OR @trangThaiCaFilter = 'CHUA_CO_LAI_XE' THEN 
                CASE WHEN (dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%') OR (NOT (dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '') AND active_shift.hasActiveShift IS NULL) THEN 1 END
              ELSE 1
            END
          ) AS total,
          COUNT(*) AS totalAll,
          COUNT(CASE WHEN NOT (dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%') AND ((dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '') OR active_shift.hasActiveShift IS NOT NULL) THEN 1 END) AS soCuocLenCa,
          COUNT(CASE WHEN (dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%') OR (NOT (dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '') AND active_shift.hasActiveShift IS NULL AND (pt_check.id IS NOT NULL OR lc_check.id IS NOT NULL)) THEN 1 END) AS soCuocXuongCa,
          COUNT(CASE WHEN NOT (dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '') AND active_shift.hasActiveShift IS NULL AND pt_check.id IS NULL AND lc_check.id IS NULL THEN 1 END) AS soCuocKhongTimThay,
          SUM(ISNULL(dh.kmCoKhach, 0)) AS tongKmCoKhach,
          SUM(ISNULL(dh.kmRong, 0)) AS tongKmRong,
          SUM(ISNULL(dh.tongKm, 0)) AS tongKmVanDoanh,
          SUM(ISNULL(dh.thanhTien, 0)) AS tongThanhTienDongHo,
          SUM(
            CASE 
              WHEN ISNULL(dh.isTruCuoc, 0) = 1 THEN 0
              WHEN (dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%') THEN 0
              WHEN active_shift.hasActiveShift IS NULL AND NOT (dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '') THEN 0
              WHEN (dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL) THEN COALESCE(NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.thanhTien, 0))
              WHEN dh.maHopDong IS NOT NULL AND (
                ISNULL(hd_match.isHuy, 0) = 1
                OR (
                  ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 
                  AND NOT ((hd_match.loaiHopDong LIKE N'%chiến lược%' OR hd_match.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd_match.soTai LIKE 'PQ%' OR hd_match.khuVuc LIKE N'%Phú Quốc%' OR hd_match.khuVuc LIKE N'%Phu Quoc%'))
                )
              )
              THEN 
                CASE 
                  WHEN (dh.idCuocApp IS NOT NULL OR app_match.doanhThuThucTe IS NOT NULL) THEN COALESCE(NULLIF(app_match.doanhThuThucTe, 0), NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.thanhTien, 0))
                  ELSE ISNULL(dh.thanhTien, 0)
                END
              WHEN dh.maHopDong IS NOT NULL THEN COALESCE(
                NULLIF(dh.doanhThuThucTe, 0),
                ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0) - (
                  CASE
                    WHEN hd_match.tienKhuyenMai IS NOT NULL THEN ISNULL(hd_match.tienKhuyenMai, 0)
                    WHEN hd_match.khachDoiTuong IS NOT NULL AND LTRIM(RTRIM(hd_match.khachDoiTuong)) NOT IN ('', '-', N'—', 'null', 'undefined') AND ISNULL(hd_match.isGianLan, 0) = 0
                      THEN ROUND(((ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15) / 1000.0, 0) * 1000
                    ELSE 0
                  END
                )
              )
              ELSE COALESCE(NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.thanhTien, 0))
            END
          ) AS tongDoanhThuThucTe,
          COUNT(CASE WHEN ISNULL(dh.isTruCuoc, 0) = 1 THEN 1 END) AS soCuocBiTru,
          SUM(CASE WHEN ISNULL(dh.isTruCuoc, 0) = 1 THEN ISNULL(dh.thanhTien, 0) ELSE 0 END) AS tongTienTruCuoc,
          SUM(
            CASE 
              WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL OR ISNULL(hd_match.isHuy, 0) = 1 THEN 0
              WHEN dh.maHopDong IS NOT NULL AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 
                   AND NOT ((hd_match.loaiHopDong LIKE N'%chiến lược%' OR hd_match.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd_match.soTai LIKE 'PQ%' OR hd_match.khuVuc LIKE N'%Phú Quốc%' OR hd_match.khuVuc LIKE N'%Phu Quoc%'))
              THEN 0
              ELSE ISNULL(dh.giaHopDong, 0)
            END
          ) AS tongPhaiThuHopDong,
          SUM(
            CASE 
              WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL OR ISNULL(hd_match.isHuy, 0) = 1 THEN 0
              WHEN dh.maHopDong IS NOT NULL AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 
                   AND NOT ((hd_match.loaiHopDong LIKE N'%chiến lược%' OR hd_match.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd_match.soTai LIKE 'PQ%' OR hd_match.khuVuc LIKE N'%Phú Quốc%' OR hd_match.khuVuc LIKE N'%Phu Quoc%'))
              THEN 0
              ELSE ISNULL(dh.tienTruyThuKm, 0)
            END
          ) AS tongTienTruyThuKm,
          SUM(
            CASE 
              WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL OR ISNULL(hd_match.isHuy, 0) = 1 THEN 0
              WHEN dh.maHopDong IS NOT NULL AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 
                   AND NOT ((hd_match.loaiHopDong LIKE N'%chiến lược%' OR hd_match.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd_match.soTai LIKE 'PQ%' OR hd_match.khuVuc LIKE N'%Phú Quốc%' OR hd_match.khuVuc LIKE N'%Phu Quoc%'))
              THEN 0
              ELSE ISNULL(dh.tienTruyThuGioCho, 0)
            END
          ) AS tongTienTruyThuGioCho,
          SUM(
            CASE 
              WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL OR ISNULL(hd_match.isHuy, 0) = 1 THEN 0
              WHEN dh.maHopDong IS NOT NULL AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 
                   AND NOT ((hd_match.loaiHopDong LIKE N'%chiến lược%' OR hd_match.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd_match.soTai LIKE 'PQ%' OR hd_match.khuVuc LIKE N'%Phú Quốc%' OR hd_match.khuVuc LIKE N'%Phu Quoc%'))
              THEN 0
              ELSE ISNULL(dh.tongTruyThu, 0)
            END
          ) AS tongTruyThu,
          COUNT(CASE WHEN ISNULL(dh.loaiCuoc, N'Cuốc lẻ') = N'Cuốc hợp đồng' THEN 1 END) AS soCuocHopDong,
          COUNT(CASE WHEN ISNULL(dh.loaiCuoc, N'Cuốc lẻ') = N'Cuốc lẻ' THEN 1 END) AS soCuocLe,
          COUNT(CASE WHEN ISNULL(dh.loaiCuoc, N'Cuốc lẻ') = N'Cuốc app khách hàng' THEN 1 END) AS soCuocAppKhach,
          COUNT(CASE WHEN ISNULL(dh.loaiCuoc, N'Cuốc lẻ') = N'Cuốc app Xanh SM' THEN 1 END) AS soCuocAppXanhSm,
          COUNT(CASE WHEN ISNULL(dh.loaiCuoc, N'Cuốc lẻ') = N'Cuốc app VNPAY' THEN 1 END) AS soCuocAppVnpay,
          COUNT(CASE WHEN dh.maHopDong IS NULL OR LTRIM(RTRIM(dh.maHopDong)) = '' THEN 1 END) AS soCuocDongHoThuan,
          COUNT(CASE WHEN ISNULL(dh.isQua5h, 0) = 1 ${normalizedNgay ? 'AND dh.caDoiSoat = @ngayDoiSoat' : ''} THEN 1 END) AS soCuocQua5h,
          COUNT(CASE WHEN ISNULL(dh.isQua5h, 0) = 1 ${normalizedNgay ? 'AND dh.ngayGoc = @ngayDoiSoat AND dh.caDoiSoat <> @ngayDoiSoat' : 'AND dh.ngayGoc IS NOT NULL AND dh.caDoiSoat <> dh.ngayGoc'} THEN 1 END) AS soCuocDaChuyenDi,
          SUM(COALESCE(NULLIF(dh.thucThu, 0), dh.thanhTien, 0)) AS tongThucThu,
          SUM(COALESCE(NULLIF(dh.thucThu, 0), dh.thanhTien, 0) - ISNULL(dh.thanhTien, 0)) AS tongChenhLech,
          SUM(ISNULL(dh.thoiGianCho, 0)) AS tongThoiGianCho
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
        CROSS APPLY (
          SELECT dh.cleanBienSo AS cleanBienSo
        ) raw
        OUTER APPLY (
          SELECT TOP 1 1 AS hasActiveShift
          FROM (
            SELECT lc.id
            FROM #CntActiveLc lc
            WHERE lc.soTai = dh.soHieu
              AND lc.thoiGianLenCa <= dh.batDau
              AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa > dh.batDau)
            UNION ALL
            SELECT lc.id
            FROM #CntActiveLc lc
            WHERE raw.cleanBienSo <> '' AND lc.cleanBks = raw.cleanBienSo
              AND lc.thoiGianLenCa <= dh.batDau
              AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa > dh.batDau)
            UNION ALL
            SELECT nk.id
            FROM #CntActiveNk nk
            WHERE nk.soTai = dh.soHieu
              AND nk.thoiGianBatDau <= dh.batDau
              AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc > dh.batDau)
            UNION ALL
            SELECT nk.id
            FROM #CntActiveNk nk
            WHERE raw.cleanBienSo <> '' AND nk.cleanBks = raw.cleanBienSo
              AND nk.thoiGianBatDau <= dh.batDau
              AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc > dh.batDau)
          ) s
        ) active_shift
        OUTER APPLY (
          SELECT TOP 1 s_pt.id
          FROM (
            SELECT pt.id FROM #CntPhuongTien pt WHERE pt.soTai = dh.soHieu
            UNION ALL
            SELECT pt.id FROM #CntPhuongTien pt WHERE raw.cleanBienSo <> '' AND pt.cleanBks = raw.cleanBienSo
          ) s_pt
        ) pt_check
        OUTER APPLY (
          SELECT TOP 1 s_lc.id
          FROM (
            SELECT lc.id FROM #CntLenCaAll lc WHERE lc.soTai = dh.soHieu
            UNION ALL
            SELECT lc.id FROM #CntLenCaAll lc WHERE raw.cleanBienSo <> '' AND lc.cleanBks = raw.cleanBienSo
          ) s_lc
        ) lc_check
        OUTER APPLY (
          SELECT TOP 1 hd_t.loaiHopDong, hd_t.soTai, hd_t.khuVuc, hd_t.tienKhuyenMai, hd_t.khachDoiTuong, hd_t.isGianLan, hd_t.isHuy
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] hd_t WITH (NOLOCK)
          WHERE dh.maHopDong IS NOT NULL AND hd_t.maHopDong = dh.maHopDong
        ) hd_match
        OUTER APPLY (
          SELECT TOP 1 a.doanhThuThucTe
          FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK)
          WHERE dh.idCuocApp IS NOT NULL AND (a.id = dh.idCuocApp OR a.cuocDongHoId = dh.id)
        ) app_match
        WHERE ${baseDhWhereClause};

        DROP TABLE IF EXISTS #CntPhuongTien;
        DROP TABLE IF EXISTS #CntLenCaAll;
        DROP TABLE IF EXISTS #CntActiveLc;
        DROP TABLE IF EXISTS #CntActiveNk;
      `;
      const countPromise = !isExport ? countReq.query(countSql) : Promise.resolve(null);

      const dataSql = `
        DROP TABLE IF EXISTS #DhPhuongTien;
        DROP TABLE IF EXISTS #DhLenCaAll;
        DROP TABLE IF EXISTS #DhActiveLc;
        DROP TABLE IF EXISTS #DhActiveNk;
        DROP TABLE IF EXISTS #DhCuocKhach;

        SELECT id, soTai, bienKiemSoat, cleanBks
        INTO #DhPhuongTien
        FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK);
        CREATE INDEX IX_DhPt_SoTai ON #DhPhuongTien(soTai);
        CREATE INDEX IX_DhPt_Bks ON #DhPhuongTien(cleanBks);

        SELECT MIN(id) AS id, soTai, cleanBks
        INTO #DhLenCaAll
        FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] WITH (NOLOCK)
        GROUP BY soTai, cleanBks;
        CREATE INDEX IX_DhLcAll_SoTai ON #DhLenCaAll(soTai);
        CREATE INDEX IX_DhLcAll_Bks ON #DhLenCaAll(cleanBks);

        SELECT lc.id, lc.soTai, lc.bienKiemSoat, lc.cleanBks,
               ${sqlNormalizeDriverCode('lc.maTaiXe')} AS maTaiXe, lc.hoTenTaiXe, lc.khuVuc, lc.thoiGianLenCa, lc.thoiGianTraCa
        INTO #DhActiveLc
        FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
        WHERE (lc.trangThaiCa IS NULL OR lc.trangThaiCa NOT LIKE N'%xuống%')
          AND lc.thoiGianLenCa <= @endWindow
          AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa >= @startWindow);
        CREATE INDEX IX_DhActLc_SoTai ON #DhActiveLc(soTai, thoiGianLenCa DESC);
        CREATE INDEX IX_DhActLc_Bks ON #DhActiveLc(cleanBks, thoiGianLenCa DESC);

        SELECT nk.id, COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) AS soTai, pt.bienKiemSoat, pt.cleanBks,
               ${sqlNormalizeDriverCode('nk.maTaiXe')} AS maTaiXe,
               COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen, N'Tài xế ' + ISNULL(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai), '')) AS hoTenTaiXe,
               nk.khuVuc, nk.thoiGianBatDau, nk.thoiGianKetThuc
        INTO #DhActiveNk
        FROM #DhPhuongTien pt
        INNER JOIN [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK) ON nk.phuongTienId = pt.id
        LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv WITH (NOLOCK)
          ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt WITH (NOLOCK)
          ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
          AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt WITH (NOLOCK) ON nk.taiXeId = dt.id
        WHERE nk.ngayXoa IS NULL
          AND (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)
          AND nk.thoiGianBatDau <= @endWindow
          AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc >= @startWindow);
        CREATE INDEX IX_DhActNk_SoTai ON #DhActiveNk(soTai, thoiGianBatDau DESC);
        CREATE INDEX IX_DhActNk_Bks ON #DhActiveNk(cleanBks, thoiGianBatDau DESC);

        SELECT c.id AS cuocKhachId, c.soHieu, c.cleanBks,
               c.batDau, c.ketThuc, c.thoiGianCho, c.thucThu, c.thanhTien, c.kmCoKhach
        INTO #DhCuocKhach
        FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] c WITH (NOLOCK)
        WHERE c.isLatest = 1
          AND (
            (@ngayDoiSoat IS NOT NULL AND c.ngayDoiSoat = TRY_CAST(@ngayDoiSoat AS DATE))
            OR (@ngayDoiSoat IS NULL AND c.batDau >= @startWindow AND c.batDau <= @endWindow)
          );
        CREATE INDEX IX_DhCk_SoHieu ON #DhCuocKhach(soHieu, batDau, ketThuc);
        CREATE INDEX IX_DhCk_Bks ON #DhCuocKhach(cleanBks, batDau, ketThuc);

        WITH PagedDh AS (
          SELECT 
            dh.id,
            dh.soHieu,
            dh.bienSo,
            dh.cleanBienSo,
            dh.batDau,
            dh.ketThuc,
            ISNULL(dh.kmCoKhach, 0) AS kmCoKhach,
            ISNULL(dh.kmRong, 0) AS kmRong,
            ISNULL(dh.tongKm, 0) AS tongKm,
            ISNULL(dh.thanhTien, 0) AS thanhTien,
            dh.thoiGianCho,
            dh.thucThu,
            dh.ckBatDau,
            dh.ckKetThuc,
            ISNULL(dh.loaiCuoc, N'Cuốc lẻ') AS loaiCuoc,
            COALESCE(dh.maCuoc, dh.maHopDong) AS maCuoc,
            dh.maHopDong,
            dh.giaHopDong,
            dh.kmVuot,
            dh.tienTruyThuKm,
            dh.phutChoVuot,
            dh.tienTruyThuGioCho,
            dh.tienTruyThuChenhLech,
            dh.tongTruyThu,
            dh.doanhThuThucTe,
            ISNULL(dh.isManualHopDong, 0) AS isManualHopDong,
            ISNULL(dh.isTruCuoc, 0) AS isTruCuoc,
            dh.lyDoTruCuoc,
            dh.thoiGianTruCuoc,
            dh.nguoiTruCuoc,
            dh.diemDau,
            dh.diemCuoi,
            dh.lanChot,
            dh.thoiGianChot,
            dh.ngayTao,
            dh.nguoiTao,
            ${sqlNormalizeDriverCode('dh.maTaiXe')} AS maTaiXe,
            dh.hoTenTaiXe,
            dh.ghiChuLaiXe,
            dh.idXanhSm,
            dh.orderIdXanhSm,
            dh.idCuocApp,
            dh.maCuocApp,
            dh.idCuocVnpay,
            dh.maCuocVnpay,
            dh.caDoiSoat,
            dh.isQua5h,
            dh.ngayGoc,
            dh.thoiGianChuyenQua5h,
            ISNULL(dh.isManualDriver, 0) AS isManualDriver,
            ROW_NUMBER() OVER (ORDER BY ${buildSqlOrderBy({
              hoTenTaiXe: { expr: "CASE WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '' THEN dh.hoTenTaiXe ELSE COALESCE((SELECT TOP 1 lc.hoTenTaiXe FROM #DhActiveLc lc WHERE (lc.soTai = dh.soHieu OR (dh.cleanBienSo <> '' AND lc.cleanBks = dh.cleanBienSo)) AND lc.thoiGianLenCa <= dh.batDau AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa > dh.batDau) ORDER BY lc.thoiGianLenCa DESC), (SELECT TOP 1 nk.hoTenTaiXe FROM #DhActiveNk nk WHERE (nk.soTai = dh.soHieu OR (dh.cleanBienSo <> '' AND nk.cleanBks = dh.cleanBienSo)) AND nk.thoiGianBatDau <= dh.batDau AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc > dh.batDau) ORDER BY nk.thoiGianBatDau DESC), dh.hoTenTaiXe) END", kind: 'text' },
              soHieu: { expr: 'dh.soHieu', kind: 'text' },
              bienSo: { expr: 'dh.bienSo', kind: 'text' },
              khuVuc: { expr: "COALESCE((SELECT TOP 1 lc.khuVuc FROM #DhActiveLc lc WHERE (lc.soTai = dh.soHieu OR (dh.cleanBienSo <> '' AND lc.cleanBks = dh.cleanBienSo)) AND lc.thoiGianLenCa <= dh.batDau AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa > dh.batDau) ORDER BY lc.thoiGianLenCa DESC), (SELECT TOP 1 nk.khuVuc FROM #DhActiveNk nk WHERE (nk.soTai = dh.soHieu OR (dh.cleanBienSo <> '' AND nk.cleanBks = dh.cleanBienSo)) AND nk.thoiGianBatDau <= dh.batDau AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc > dh.batDau) ORDER BY nk.thoiGianBatDau DESC), dh.soHieu)", kind: 'text' },
              batDau: { expr: 'dh.batDau', kind: 'date' },
              ketThuc: { expr: 'dh.ketThuc', kind: 'date' },
              kmCoKhach: { expr: 'ISNULL(dh.kmCoKhach, 0)', kind: 'num' },
              kmRong: { expr: 'ISNULL(dh.kmRong, 0)', kind: 'num' },
              tongKm: { expr: 'ISNULL(dh.tongKm, 0)', kind: 'num' },
              thanhTien: { expr: 'ISNULL(dh.thanhTien, 0)', kind: 'num' },
              thucThu: { expr: 'COALESCE(NULLIF(dh.thucThu, 0), ISNULL(dh.thanhTien, 0))', kind: 'num' },
              doanhThuThucTe: { expr: 'CASE WHEN ISNULL(dh.isTruCuoc, 0) = 1 THEN 0 ELSE COALESCE(NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.thanhTien, 0)) END', kind: 'num' },
              thoiGianCho: { expr: 'ISNULL(dh.thoiGianCho, 0)', kind: 'num' },
              loaiCuoc: { expr: "ISNULL(dh.loaiCuoc, N'Cuốc lẻ')", kind: 'text' },
              isTruCuoc: { expr: 'ISNULL(dh.isTruCuoc, 0)', kind: 'num' },
              maCuoc: { expr: 'COALESCE(dh.maCuoc, dh.maHopDong)', kind: 'text' },
            }, 'CASE WHEN ck_eff.effCkBatDau IS NOT NULL AND ck_eff.effCkKetThuc IS NULL THEN 0 ELSE 1 END ASC, ISNULL(dh.ketThuc, dh.batDau) DESC, dh.batDau DESC, dh.id DESC', 'dh.id DESC')}) AS _sortRn
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          OUTER APPLY (
            ${
              isStrictSecondCkMatchShift(normalizedNgay)
                ? `SELECT TOP 1
              u.ckBatDau,
              u.ckKetThuc
            FROM (
              SELECT c.batDau AS ckBatDau, c.ketThuc AS ckKetThuc, c.thanhTien, c.kmCoKhach
              FROM #DhCuocKhach c
              WHERE dh.ckBatDau IS NULL AND dh.ckKetThuc IS NULL AND dh.soHieu IS NOT NULL AND dh.soHieu <> '' AND c.soHieu = dh.soHieu
              UNION ALL
              SELECT c.batDau AS ckBatDau, c.ketThuc AS ckKetThuc, c.thanhTien, c.kmCoKhach
              FROM #DhCuocKhach c
              WHERE dh.ckBatDau IS NULL AND dh.ckKetThuc IS NULL AND dh.cleanBienSo <> '' AND c.cleanBks = dh.cleanBienSo
                AND (dh.soHieu IS NULL OR dh.soHieu = '' OR c.soHieu IS NULL OR c.soHieu <> dh.soHieu)
            ) u
            WHERE ${buildStrictSecondValidWhereSql({
              dhBatDau: 'dh.batDau',
              dhKetThuc: 'dh.ketThuc',
              dhThanhTien: 'dh.thanhTien',
              dhKmCoKhach: 'dh.kmCoKhach',
              ckBatDau: 'u.ckBatDau',
              ckKetThuc: 'u.ckKetThuc',
              ckThanhTien: 'u.thanhTien',
              ckKmCoKhach: 'u.kmCoKhach',
            })}
              AND NOT EXISTS (
                SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh2 WITH (NOLOCK)
                WHERE dh2.id <> dh.id
                  AND dh2.caDoiSoat = dh.caDoiSoat
                  AND (dh2.soHieu = dh.soHieu OR (dh.cleanBienSo <> '' AND dh2.cleanBienSo = dh.cleanBienSo))
                  AND dh2.ckBatDau = u.ckBatDau
                  AND ISNULL(dh2.ckKetThuc, '1900-01-01') = ISNULL(u.ckKetThuc, '1900-01-01')
              )
            ORDER BY (${buildStrictSecondPairScoreSql({
              dhBatDau: 'dh.batDau',
              dhKetThuc: 'dh.ketThuc',
              dhThanhTien: 'dh.thanhTien',
              dhKmCoKhach: 'dh.kmCoKhach',
              ckBatDau: 'u.ckBatDau',
              ckKetThuc: 'u.ckKetThuc',
              ckThanhTien: 'u.thanhTien',
              ckKmCoKhach: 'u.kmCoKhach',
            })}) ASC`
                : `SELECT TOP 1
              u.ckBatDau,
              u.ckKetThuc
            FROM (
              SELECT c.batDau AS ckBatDau, c.ketThuc AS ckKetThuc, c.thanhTien, c.kmCoKhach
              FROM #DhCuocKhach c
              WHERE dh.ckKetThuc IS NULL AND dh.soHieu IS NOT NULL AND dh.soHieu <> '' AND c.soHieu = dh.soHieu
              UNION ALL
              SELECT c.batDau AS ckBatDau, c.ketThuc AS ckKetThuc, c.thanhTien, c.kmCoKhach
              FROM #DhCuocKhach c
              WHERE dh.ckKetThuc IS NULL AND dh.cleanBienSo <> '' AND c.cleanBks = dh.cleanBienSo
                AND (dh.soHieu IS NULL OR dh.soHieu = '' OR c.soHieu IS NULL OR c.soHieu <> dh.soHieu)
            ) u
            WHERE (
              ABS(DATEDIFF(MINUTE, dh.batDau, u.ckBatDau)) <= 15
              OR ABS(DATEDIFF(MINUTE, dh.ketThuc, u.ckKetThuc)) <= 15
              OR (
                ABS(DATEDIFF(MINUTE, dh.ketThuc, u.ckKetThuc)) <= 60
                AND (
                  ABS(ISNULL(dh.thanhTien, 0) - ISNULL(u.thanhTien, 0)) <= 1000
                  OR ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(u.kmCoKhach, 0)) <= 0.5
                )
              )
            )
            ORDER BY
              CASE WHEN ABS(DATEDIFF(MINUTE, dh.ketThuc, u.ckKetThuc)) <= 5 THEN 0 ELSE 1 END ASC,
              ABS(DATEDIFF(MINUTE, dh.ketThuc, u.ckKetThuc)) ASC,
              ABS(DATEDIFF(SECOND, dh.batDau, u.ckBatDau)) ASC`
            }
          ) ck_sort
          CROSS APPLY (
            SELECT
              COALESCE(dh.ckBatDau, ck_sort.ckBatDau) AS effCkBatDau,
              COALESCE(dh.ckKetThuc, ck_sort.ckKetThuc) AS effCkKetThuc
          ) ck_eff
          WHERE ${filterDhWhereClause}
          ${
            trangThaiCaFilter === 'LEN_CA'
              ? `AND NOT (dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%')
                 AND (
                  (dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '')
                  OR EXISTS (
                    SELECT 1 FROM #DhActiveLc lc
                    WHERE (lc.soTai = dh.soHieu OR lc.bienKiemSoat = dh.bienSo)
                      AND lc.thoiGianLenCa <= dh.batDau
                      AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa > dh.batDau)
                      AND lc.hoTenTaiXe IS NOT NULL AND lc.hoTenTaiXe <> ''
                  )
                  OR EXISTS (
                    SELECT 1 FROM #DhActiveNk nk
                    WHERE (nk.soTai = dh.soHieu OR nk.bienKiemSoat = dh.bienSo)
                      AND nk.thoiGianBatDau <= dh.batDau
                      AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc > dh.batDau)
                  )
                )`
              : trangThaiCaFilter === 'XUONG_CA'
              ? `AND (
                   (dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%')
                   OR (
                     NOT (dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '')
                     AND NOT EXISTS (
                       SELECT 1 FROM #DhActiveLc lc
                       WHERE (lc.soTai = dh.soHieu OR lc.bienKiemSoat = dh.bienSo)
                         AND lc.thoiGianLenCa <= dh.batDau
                         AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa > dh.batDau)
                         AND lc.hoTenTaiXe IS NOT NULL AND lc.hoTenTaiXe <> ''
                     )
                     AND NOT EXISTS (
                       SELECT 1 FROM #DhActiveNk nk
                       WHERE (nk.soTai = dh.soHieu OR nk.bienKiemSoat = dh.bienSo)
                         AND nk.thoiGianBatDau <= dh.batDau
                         AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc > dh.batDau)
                     )
                     AND (
                       EXISTS (SELECT 1 FROM #DhPhuongTien pt WHERE pt.soTai = dh.soHieu OR pt.bienKiemSoat = dh.bienSo)
                       OR EXISTS (SELECT 1 FROM #DhLenCaAll lc WHERE lc.soTai = dh.soHieu)
                     )
                   )
                 )`
              : trangThaiCaFilter === 'KHONG_TIM_THAY'
              ? `AND NOT (dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '')
                 AND NOT EXISTS (
                   SELECT 1 FROM #DhActiveLc lc
                   WHERE (lc.soTai = dh.soHieu OR lc.bienKiemSoat = dh.bienSo)
                     AND lc.thoiGianLenCa <= dh.batDau
                     AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa > dh.batDau)
                     AND lc.hoTenTaiXe IS NOT NULL AND lc.hoTenTaiXe <> ''
                 )
                 AND NOT EXISTS (
                   SELECT 1 FROM #DhActiveNk nk
                   WHERE (nk.soTai = dh.soHieu OR nk.bienKiemSoat = dh.bienSo)
                     AND nk.thoiGianBatDau <= dh.batDau
                     AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc > dh.batDau)
                 )
                 AND NOT EXISTS (SELECT 1 FROM #DhPhuongTien pt WHERE pt.soTai = dh.soHieu OR pt.bienKiemSoat = dh.bienSo)
                 AND NOT EXISTS (SELECT 1 FROM #DhLenCaAll lc WHERE lc.soTai = dh.soHieu)`
              : (trangThaiCaFilter === 'XUONG_CA_HOAC_CHUA_CO' || trangThaiCaFilter === 'CHUA_CO_LAI_XE')
              ? `AND (
                   (dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%')
                   OR (
                     NOT (dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '')
                     AND NOT EXISTS (
                       SELECT 1 FROM #DhActiveLc lc
                       WHERE (lc.soTai = dh.soHieu OR lc.bienKiemSoat = dh.bienSo)
                         AND lc.thoiGianLenCa <= dh.batDau
                         AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa > dh.batDau)
                         AND lc.hoTenTaiXe IS NOT NULL AND lc.hoTenTaiXe <> ''
                     )
                     AND NOT EXISTS (
                       SELECT 1 FROM #DhActiveNk nk
                       WHERE (nk.soTai = dh.soHieu OR nk.bienKiemSoat = dh.bienSo)
                         AND nk.thoiGianBatDau <= dh.batDau
                         AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc > dh.batDau)
                     )
                   )
                 )`
              : ''
          }
          ORDER BY _sortRn ASC
          OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
        )
        SELECT 
          dh.id,
          dh.soHieu,
          dh.bienSo,
          dh.batDau,
          dh.ketThuc,
          dh.kmCoKhach,
          dh.kmRong,
          dh.tongKm,
          dh.thanhTien,
          CASE 
            WHEN dh.maHopDong IS NOT NULL AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')
              THEN DATEDIFF(MINUTE, COALESCE(dh.ckBatDau, dh.batDau), COALESCE(dh.ckKetThuc, dh.ketThuc))
            ELSE ISNULL(NULLIF(dh.thoiGianCho, 0), ISNULL(ck.thoiGianCho, 0))
          END AS thoiGianCho,
          ISNULL(NULLIF(dh.thucThu, 0), ISNULL(ck.thucThu, dh.thanhTien)) AS thucThu,
          COALESCE(dh.ckBatDau, ck.ckBatDau) AS ckBatDau,
          COALESCE(dh.ckKetThuc, ck.ckKetThuc) AS ckKetThuc,
          CASE WHEN (dh.thucThu IS NOT NULL AND dh.thucThu > 0) OR ck.cuocKhachId IS NOT NULL THEN 1 ELSE 0 END AS daKhop,
          (ISNULL(NULLIF(dh.thucThu, 0), ISNULL(ck.thucThu, dh.thanhTien)) - ISNULL(dh.thanhTien, 0)) AS chenhLech,
          dh.loaiCuoc,
          dh.maCuoc,
          dh.maHopDong,
          CASE WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL OR ISNULL(hd.isHuy, 0) = 1 THEN 0 ELSE dh.giaHopDong END AS giaHopDong,
          CASE WHEN dh.maHopDong IS NOT NULL AND dh.idXanhSm IS NULL AND dh.idCuocVnpay IS NULL AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 
               AND NOT ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))
          THEN 1 ELSE 0 END AS isHuyKhongDu20Km,
          CASE WHEN dh.maHopDong IS NOT NULL AND (dh.idXanhSm IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh.orderIdXanhSm)), '') IS NOT NULL) THEN 1 ELSE 0 END AS isHuyTrungXanhSm,
          CASE WHEN dh.maHopDong IS NOT NULL AND dh.idXanhSm IS NULL AND (dh.idCuocVnpay IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh.maCuocVnpay)), '') IS NOT NULL) THEN 1 ELSE 0 END AS isHuyTrungVnpay,
          CASE WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL OR ISNULL(hd.isHuy, 0) = 1 OR (dh.maHopDong IS NOT NULL AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 
               AND NOT ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')))
          THEN 0 ELSE ISNULL(dh.kmVuot, 0) END AS kmVuot,
          CASE WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL OR ISNULL(hd.isHuy, 0) = 1 OR (dh.maHopDong IS NOT NULL AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 
               AND NOT ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')))
          THEN 0 ELSE ISNULL(dh.tienTruyThuKm, 0) END AS tienTruyThuKm,
          CASE WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL OR ISNULL(hd.isHuy, 0) = 1 OR (dh.maHopDong IS NOT NULL AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 
               AND NOT ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')))
          THEN 0 ELSE ISNULL(dh.phutChoVuot, 0) END AS phutChoVuot,
          CASE WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL OR ISNULL(hd.isHuy, 0) = 1 OR (dh.maHopDong IS NOT NULL AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 
               AND NOT ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')))
          THEN 0 ELSE ISNULL(dh.tienTruyThuGioCho, 0) END AS tienTruyThuGioCho,
          CASE WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL OR ISNULL(hd.isHuy, 0) = 1 OR (dh.maHopDong IS NOT NULL AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 
               AND NOT ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')))
          THEN 0 ELSE ISNULL(dh.tienTruyThuChenhLech, 0) END AS tienTruyThuChenhLech,
          CASE WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL OR ISNULL(hd.isHuy, 0) = 1 OR (dh.maHopDong IS NOT NULL AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 
               AND NOT ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')))
          THEN 0 ELSE ISNULL(dh.tongTruyThu, 0) END AS tongTruyThu,
          CASE 
            WHEN ISNULL(dh.isTruCuoc, 0) = 1 THEN 0
            -- Xe xác nhận xuống ca thủ công hoặc xe xuống ca tự động (không có ca hoạt động) thì doanh thu thực tế về 0
            WHEN (dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%') THEN 0
            WHEN NOT (dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '')
                 AND COALESCE(lc_active.hoTenTaiXe, nk_active.hoTenTaiXe) IS NULL THEN 0
            -- 1. Ưu tiên Xanh SM & VNPAY (tính theo nguyên lý chênh lệch km)
            WHEN (dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL) THEN COALESCE(NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.thanhTien, 0))
            -- 2. Hợp đồng / Tour: Nếu HĐ bị hủy hoặc KM làm tròn < 20km thì hủy HĐ, xét App KH hoặc Đồng hồ (ngoại trừ tuyến chiến lược Phú Quốc)
            WHEN dh.maHopDong IS NOT NULL AND (
              ISNULL(hd.isHuy, 0) = 1
              OR (
                ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 
                AND NOT ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))
              )
            )
            THEN 
              CASE 
                WHEN (dh.idCuocApp IS NOT NULL OR app_match.doanhThuThucTe IS NOT NULL) THEN COALESCE(NULLIF(app_match.doanhThuThucTe, 0), NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.thanhTien, 0))
                ELSE ISNULL(dh.thanhTien, 0)
              END
            -- 2b. Hợp đồng đủ KM >= 20km (hoặc tuyến chiến lược Phú Quốc): Ưu tiên hơn App KH Nam Thắng
            WHEN dh.maHopDong IS NOT NULL THEN COALESCE(
              NULLIF(dh.doanhThuThucTe, 0),
              ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0) - (
                CASE
                  WHEN hd.tienKhuyenMai IS NOT NULL THEN ISNULL(hd.tienKhuyenMai, 0)
                  WHEN hd.khachDoiTuong IS NOT NULL AND LTRIM(RTRIM(hd.khachDoiTuong)) NOT IN ('', '-', N'—', 'null', 'undefined') AND ISNULL(hd.isGianLan, 0) = 0
                    THEN ROUND(((ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15) / 1000.0, 0) * 1000
                  ELSE 0
                END
              )
            )
            -- 3. App KH Nam Thắng hoặc cuốc đồng hồ thuần
            ELSE COALESCE(NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.thanhTien, 0))
          END AS doanhThuThucTe,
          dh.isManualHopDong,
          dh.isTruCuoc,
          dh.lyDoTruCuoc,
          dh.thoiGianTruCuoc,
          dh.nguoiTruCuoc,
          dh.idXanhSm,
          COALESCE(NULLIF(dh.orderIdXanhSm, ''), xsm_linked.orderId, xsm_linked.maCuocGsm) AS orderIdXanhSm,
          COALESCE(xsm_linked.orderId, xsm_linked.maCuocGsm, NULLIF(dh.orderIdXanhSm, '')) AS xsmOrderId,
          COALESCE(xsm_linked.orderTime, xsm_linked.thoiGianCuoc) AS xsmOrderTime,
          COALESCE(xsm_linked.totalFeeDisplay, xsm_linked.giaGsm, xsm_linked.totalPayDisplay) AS xsmTotalFee,
          COALESCE(xsm_linked.totalPayDisplay, xsm_linked.veViGsm, xsm_linked.giaGsm) AS xsmTotalPay,
          COALESCE(xsm_linked.distance, xsm_linked.kmGsm) AS xsmDistance,
          xsm_linked.paymentMethod AS xsmPaymentMethod,
          xsm_linked.pickUpAddress AS xsmPickUpAddress,
          xsm_linked.dropOffAddress AS xsmDropOffAddress,
          xsm_linked.status AS xsmStatus,
          dh.idCuocApp,
          dh.maCuocApp,
          dh.idCuocVnpay,
          dh.maCuocVnpay,
          dh.caDoiSoat,
          dh.isQua5h,
          dh.ngayGoc,
          dh.thoiGianChuyenQua5h,
          hd.kmQuyDinh,
          hd.gioChoQuyDinh,
          hd.soCho,
          hd.thoiGianBatDau AS hdThoiGianBatDau,
          hd.thoiGianKetThuc AS hdThoiGianKetThuc,
          hd.kmQuyDinh AS hdKmQuyDinh,
          hd.gioChoQuyDinh AS hdGioChoQuyDinh,
          hd.chieuDi AS hdChieuDi,
          hd.loaiHopDong AS hdLoaiHopDong,
          hd.loaiHopDong AS loaiHopDong,
          hd.giaHopDong AS hdGiaHopDong,
          hd.diemDon AS hdDiemDon,
          hd.diemTra AS hdDiemTra,
          hd.khachDoiTuong AS hdKhachDoiTuong,
          CASE
            WHEN ISNULL(hd.isGianLan, 0) = 1 OR (hd.tienKhuyenMai IS NOT NULL AND hd.tienKhuyenMai <= 0) THEN ''
            WHEN hd.tienKhuyenMai IS NOT NULL AND hd.tienKhuyenMai > 0
              THEN CONCAT(ISNULL(hd.khachDoiTuong, 'KM'), ' [OVERRIDE_KM:', CAST(CAST(ROUND(hd.tienKhuyenMai, 0) AS bigint) AS varchar(30)), ']')
            ELSE hd.khachDoiTuong
          END AS khachDoiTuong,
          hd.tienKhuyenMai AS tienKhuyenMai,
          ISNULL(hd.isGianLan, 0) AS isGianLan,
          CASE 
            WHEN (hd.soTai LIKE 'PQ%' OR dh.soHieu LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')
              THEN CASE WHEN hd.soCho LIKE '%7%' THEN 12500 ELSE 10500 END
            ELSE
              CASE WHEN hd.soCho LIKE '%7%' THEN 10500 ELSE 8500 END
          END AS donGiaKm,
          dh.diemDau,
          dh.diemCuoi,
          dh.lanChot,
          dh.thoiGianChot,
          dh.ngayTao,
          dh.nguoiTao,
          dh.bienSo AS bienKiemSoat,
          dh.soHieu AS soTai,
          dh.batDau AS thoiGianTao,
          ISNULL(dh.doanhThuThucTe, ISNULL(dh.giaHopDong, dh.thanhTien)) AS doanhThu,
          -- ĐỐI CHIẾU LÁI XE TỪ DANH SÁCH LÊN CA HOẶC GÁN THỦ CÔNG
          dh.isManualDriver,
          dh.ghiChuLaiXe,
          CASE 
            WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%' THEN 'XUONG_CA'
            WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '' THEN 'LEN_CA'
            WHEN COALESCE(lc_active.hoTenTaiXe, nk_active.hoTenTaiXe) IS NOT NULL THEN 'LEN_CA'
            WHEN pt_check.id IS NOT NULL OR lc_check.id IS NOT NULL THEN 'XUONG_CA'
            ELSE 'KHONG_TIM_THAY'
          END AS trangThaiCa,
          CASE 
            WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%' THEN NULL
            WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '' THEN dh.maTaiXe
            ELSE COALESCE(lc_active.maTaiXe, nk_active.maTaiXe)
          END AS maTaiXe,
          CASE 
            WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%' THEN NULL
            WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '' THEN dh.hoTenTaiXe
            ELSE COALESCE(lc_active.hoTenTaiXe, nk_active.hoTenTaiXe)
          END AS hoTenTaiXe,
          CASE 
            WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%' THEN N'Xuống ca'
            WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '' THEN
              CASE 
                WHEN dh.maTaiXe IS NOT NULL AND dh.maTaiXe <> '' 
                  THEN CONCAT(dh.hoTenTaiXe, ' - ', dh.maTaiXe)
                ELSE dh.hoTenTaiXe
              END
            WHEN COALESCE(lc_active.hoTenTaiXe, nk_active.hoTenTaiXe) IS NOT NULL THEN
              CASE 
                WHEN COALESCE(lc_active.maTaiXe, nk_active.maTaiXe) IS NOT NULL AND COALESCE(lc_active.maTaiXe, nk_active.maTaiXe) <> '' 
                  THEN CONCAT(COALESCE(lc_active.hoTenTaiXe, nk_active.hoTenTaiXe), ' - ', COALESCE(lc_active.maTaiXe, nk_active.maTaiXe))
                ELSE COALESCE(lc_active.hoTenTaiXe, nk_active.hoTenTaiXe)
              END
            WHEN pt_check.id IS NOT NULL OR lc_check.id IS NOT NULL THEN N'Xuống ca'
            ELSE N'Không tìm được'
          END AS laiXeDisplay,
          COALESCE(
            pc_bx.tenBaiXe,
            NULLIF(lc_active.khuVuc, ''),
            NULLIF(nk_active.khuVuc, ''),
            CASE 
              WHEN dh.soHieu LIKE 'CM%' THEN N'Cà Mau'
              WHEN dh.soHieu LIKE 'RG%' OR dh.soHieu LIKE 'KG%' OR dh.soHieu LIKE 'TH%' THEN N'Kiên Giang Rạch Giá'
              WHEN dh.soHieu LIKE 'AG%' THEN N'An Giang'
              WHEN dh.soHieu LIKE 'PQ%' THEN N'Phú Quốc'
              WHEN dh.soHieu LIKE 'BL%' THEN N'Bạc Liêu'
              WHEN dh.soHieu LIKE 'CT%' THEN N'Cần Thơ'
              WHEN dh.soHieu LIKE 'VL%' THEN N'Vĩnh Long'
              WHEN dh.soHieu LIKE 'ST%' THEN N'Sóc Trăng'
              WHEN dh.soHieu LIKE 'HG%' THEN N'Hậu Giang'
              ELSE N'Khu vực khác'
            END
          ) AS baiXe
        FROM PagedDh dh
        LEFT JOIN [checker-namthang].[dbo].[duLieuHopDongTour] hd WITH (NOLOCK) ON hd.maHopDong = dh.maHopDong
        LEFT JOIN [checker-namthang].[dbo].[duLieuCuocXanhSm] xsm_linked WITH (NOLOCK) ON xsm_linked.id = dh.idXanhSm
        OUTER APPLY (
          SELECT TOP 1 a.doanhThuThucTe
          FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK)
          WHERE a.id = dh.idCuocApp OR a.cuocDongHoId = dh.id
        ) app_match
        OUTER APPLY (
          ${
            isStrictSecondCkMatchShift(normalizedNgay)
              ? `SELECT TOP 1 
            c.thoiGianCho, 
            c.thucThu,
            c.batDau AS ckBatDau,
            c.ketThuc AS ckKetThuc,
            c.cuocKhachId
          FROM #DhCuocKhach c
          WHERE (
              c.soHieu = dh.soHieu
              OR (dh.cleanBienSo <> '' AND c.cleanBks = dh.cleanBienSo)
            )
            AND (
              (dh.ckBatDau IS NOT NULL AND c.batDau = dh.ckBatDau AND (dh.ckKetThuc IS NULL OR c.ketThuc = dh.ckKetThuc))
              OR (
                dh.ckBatDau IS NULL
                AND ${buildStrictSecondValidWhereSql({
                  dhBatDau: 'dh.batDau',
                  dhKetThuc: 'dh.ketThuc',
                  dhThanhTien: 'dh.thanhTien',
                  dhKmCoKhach: 'dh.kmCoKhach',
                  ckBatDau: 'c.batDau',
                  ckKetThuc: 'c.ketThuc',
                  ckThanhTien: 'c.thanhTien',
                  ckKmCoKhach: 'c.kmCoKhach',
                })}
                AND NOT EXISTS (
                  SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh2 WITH (NOLOCK)
                  WHERE dh2.id <> dh.id
                    AND dh2.caDoiSoat = dh.caDoiSoat
                    AND (dh2.soHieu = dh.soHieu OR (dh.cleanBienSo <> '' AND dh2.cleanBienSo = dh.cleanBienSo))
                    AND dh2.ckBatDau = c.batDau
                    AND ISNULL(dh2.ckKetThuc, '1900-01-01') = ISNULL(c.ketThuc, '1900-01-01')
                )
              )
            )
          ORDER BY 
            CASE WHEN dh.ckBatDau IS NOT NULL AND c.batDau = dh.ckBatDau AND (dh.ckKetThuc IS NULL OR c.ketThuc = dh.ckKetThuc) THEN 0 ELSE 1 END ASC,
            (${buildStrictSecondPairScoreSql({
              dhBatDau: 'dh.batDau',
              dhKetThuc: 'dh.ketThuc',
              dhThanhTien: 'dh.thanhTien',
              dhKmCoKhach: 'dh.kmCoKhach',
              ckBatDau: 'c.batDau',
              ckKetThuc: 'c.ketThuc',
              ckThanhTien: 'c.thanhTien',
              ckKmCoKhach: 'c.kmCoKhach',
            })}) ASC`
              : `SELECT TOP 1 
            c.thoiGianCho, 
            c.thucThu,
            c.batDau AS ckBatDau,
            c.ketThuc AS ckKetThuc,
            c.cuocKhachId
          FROM #DhCuocKhach c
          WHERE (
              c.soHieu = dh.soHieu
              OR (dh.cleanBienSo <> '' AND c.cleanBks = dh.cleanBienSo)
            )
            AND (
              ABS(DATEDIFF(MINUTE, dh.batDau, c.batDau)) <= 15
              OR ABS(DATEDIFF(MINUTE, dh.ketThuc, c.ketThuc)) <= 15
              OR (
                ABS(DATEDIFF(MINUTE, dh.ketThuc, c.ketThuc)) <= 60
                AND (
                  ABS(ISNULL(dh.thanhTien, 0) - ISNULL(c.thanhTien, 0)) <= 1000
                  OR ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(c.kmCoKhach, 0)) <= 0.5
                )
              )
            )
          ORDER BY 
            CASE WHEN ABS(DATEDIFF(MINUTE, dh.ketThuc, c.ketThuc)) <= 5 THEN 0 ELSE 1 END ASC,
            ABS(DATEDIFF(MINUTE, dh.ketThuc, c.ketThuc)) ASC,
            ABS(DATEDIFF(SECOND, dh.batDau, c.batDau)) ASC`
          }
        ) ck
        -- 1. Khớp ca từ #DhActiveLc (duLieuDanhSachLenCa)
        OUTER APPLY (
          SELECT TOP 1
            lc.maTaiXe,
            lc.hoTenTaiXe,
            lc.khuVuc
          FROM #DhActiveLc lc
          WHERE (
            lc.soTai = dh.soHieu
            OR (dh.cleanBienSo <> '' AND lc.cleanBks = dh.cleanBienSo)
          )
          AND lc.thoiGianLenCa <= dh.batDau
          AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa > dh.batDau)
          ORDER BY lc.thoiGianLenCa DESC
        ) lc_active
        OUTER APPLY (
          SELECT TOP 1 bx.tenBaiXe
          FROM [checker-namthang].[dbo].[phanCongBaiXeTaiXe] bx WITH (NOLOCK)
          WHERE bx.isActive = 1
            AND (
              (bx.maTaiXe IS NOT NULL AND bx.maTaiXe <> '' AND (bx.maTaiXe = dh.maTaiXe OR bx.maTaiXe = lc_active.maTaiXe))
              OR (
                ISNULL(dh.maTaiXe, '') = '' AND ISNULL(lc_active.maTaiXe, '') = ''
                AND (ISNULL(bx.maTaiXe, '') = '' OR LEFT(bx.maTaiXe, 2) = LEFT(dh.soHieu, 2))
                AND bx.hoTenTaiXe IS NOT NULL AND bx.hoTenTaiXe <> ''
                AND (bx.hoTenTaiXe = dh.hoTenTaiXe OR bx.hoTenTaiXe = lc_active.hoTenTaiXe)
              )
            )
        ) pc_bx
        -- 2. Khớp ca từ #DhActiveNk (nhatKyCaXe)
        OUTER APPLY (
          SELECT TOP 1
            nk.maTaiXe,
            nk.hoTenTaiXe,
            nk.khuVuc
          FROM #DhActiveNk nk
          WHERE (
            nk.soTai = dh.soHieu
            OR (dh.cleanBienSo <> '' AND nk.cleanBks = dh.cleanBienSo)
          )
          AND nk.thoiGianBatDau <= dh.batDau
          AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc > dh.batDau)
          ORDER BY nk.thoiGianBatDau DESC
        ) nk_active
        -- 3. Kiểm tra xe có tồn tại trong danh mục hệ thống không (để phân biệt Xuống ca vs Không tìm được)
        OUTER APPLY (
          SELECT TOP 1 pt.id
          FROM #DhPhuongTien pt
          WHERE pt.soTai = dh.soHieu
             OR (dh.cleanBienSo <> '' AND pt.cleanBks = dh.cleanBienSo)
        ) pt_check
        OUTER APPLY (
          SELECT TOP 1 lc.id
          FROM #DhLenCaAll lc
          WHERE lc.soTai = dh.soHieu
             OR (dh.cleanBienSo <> '' AND lc.cleanBks = dh.cleanBienSo)
        ) lc_check
        ORDER BY dh._sortRn ASC;

        DROP TABLE IF EXISTS #DhPhuongTien;
        DROP TABLE IF EXISTS #DhLenCaAll;
        DROP TABLE IF EXISTS #DhActiveLc;
        DROP TABLE IF EXISTS #DhActiveNk;
        DROP TABLE IF EXISTS #DhCuocKhach;
      `;
      const dhViewerCongTyId = auth && !auth.isAdmin ? (auth.congTyId ?? null) : null;
      const [countRes, dataRes, dhKhongCheckerSet] = await Promise.all([
        countPromise,
        dataReq.query(dataSql),
        getKhongCheckerSet(pool, dhViewerCongTyId, normalizedNgay),
      ]);
      const mappedDhData = (dataRes.recordset || []).map((r: any) => {
        const isKhaiBaoKhongChecker = isVehicleKhongChecker(
          dhKhongCheckerSet,
          r.bienSo,
          r.soHieu,
          dhViewerCongTyId
        );
        return {
          ...r,
          loaiChecker: isKhaiBaoKhongChecker ? 'Không Checker' : 'Checker',
          loaiHinhChecker: isKhaiBaoKhongChecker ? 'KHÔNG CHECKER' : 'CHECKER',
        };
      });
      const row = countRes?.recordset?.[0] || {};
      const total = isExport ? mappedDhData.length : (row.total || 0);
      const tongKmVanDoanh = row.tongKmVanDoanh || 0;
      const tongKmCoKhach = row.tongKmCoKhach || 0;
      const tyLeCoKhachTb = tongKmVanDoanh > 0 ? Math.round((tongKmCoKhach / tongKmVanDoanh) * 1000) / 10 : 0;
      const tongDoanhThuThucTe = row.tongDoanhThuThucTe || row.tongThanhTienDongHo || 0;

      const stats = {
        tongCuoc: row.totalAll || total,
        tongDoanhThu: tongDoanhThuThucTe,
        tongDoanhThuThucTe,
        tongPhaiThuHopDong: row.tongPhaiThuHopDong || 0,
        tongTienTruyThuKm: row.tongTienTruyThuKm || 0,
        tongTienTruyThuGioCho: row.tongTienTruyThuGioCho || 0,
        tongTruyThu: row.tongTruyThu || 0,
        tongThanhTienDongHo: row.tongThanhTienDongHo || 0,
        soCuocHopDong: row.soCuocHopDong || 0,
        soCuocLe: row.soCuocLe || 0,
        soCuocAppKhach: row.soCuocAppKhach || 0,
        soCuocAppXanhSm: row.soCuocAppXanhSm || 0,
        soCuocAppVnpay: row.soCuocAppVnpay || 0,
        soCuocBiTru: row.soCuocBiTru || 0,
        tongTienTruCuoc: row.tongTienTruCuoc || 0,
        soCuocDongHoThuan: row.soCuocDongHoThuan || total,
        soCuocQua5h: row.soCuocQua5h || 0,
        soCuocDongHoQua5h: row.soCuocQua5h || 0,
        soCuocDaChuyenDi: row.soCuocDaChuyenDi || 0,
        soCuocDongHoDaChuyenDi: row.soCuocDaChuyenDi || 0,
        soCuocLenCa: row.soCuocLenCa || 0,
        soCuocXuongCa: row.soCuocXuongCa || 0,
        soCuocKhongTimThay: row.soCuocKhongTimThay || 0,
        tongGiaTho: row.tongThanhTienDongHo || 0,
        tongThucThu: row.tongThucThu || 0,
        tongChenhLech: row.tongChenhLech || 0,
        tongVeVi: tongDoanhThuThucTe,
        tongTruTien: row.tongChenhLech || 0,
        tongKmCoKhach,
        tongKmRong: row.tongKmRong || 0,
        tongKmVanDoanh,
        tyLeCoKhachTb,
        tongThoiGianCho: row.tongThoiGianCho || 0,
      };

      return {
        success: true,
        tab,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1,
        data: mappedDhData,
        stats,
        khuVucs: allowedKhuVucs || ['Cà Mau', 'Rạch Giá', 'Phú Quốc', 'Vĩnh Long', 'Cần Thơ', 'Bạc Liêu', 'Hậu Giang', 'Sóc Trăng', 'An Giang'],
      };
    }

    // ============================================================
    // 2. TAB: HỢP ĐỒNG / TOUR (BẢNG DU LIEU HOP DONG TOUR)
    // ============================================================
    if (tab === 'hop-dong-tour') {
      const conditions: string[] = ['1=1'];

      if (allowedKhuVucs && allowedKhuVucs.length > 0) {
        const pList = allowedKhuVucs.map((kv, i) => {
          const p = `authKv_${i}`;
          countReq.input(p, sql.NVarChar, `%${kv}%`);
          dataReq.input(p, sql.NVarChar, `%${kv}%`);
          const baseCond = buildRegionCondition(kv, p)
            .replace(/\bsoHieu\b/g, 'h.soTai')
            .replace(/\bbienSo\b/g, 'h.bienKiemSoat')
            .replace(/\bdiemDau\b/g, 'h.diemDon')
            .replace(/\bdiemCuoi\b/g, 'h.diemTra');
          return `(${baseCond} OR (ISNULL(LTRIM(RTRIM(h.soTai)), '') = '' AND h.khuVuc LIKE @${p}))`;
        });
        const kvCondition = `(${pList.join(' OR ')})`;
        conditions.push(kvCondition);
      }

      if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
        conditions.push(buildRegionCondition(requestedKhuVuc, 'khuVuc').replace(/\bsoHieu\b/g, 'h.soTai').replace(/\bbienSo\b/g, 'h.bienKiemSoat').replace(/\bdiemDau\b/g, 'h.diemDon').replace(/\bdiemCuoi\b/g, 'h.diemTra'));
        countReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
        dataReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
      }

      if (search) {
        const cleanSearch = search.replace(/[-.\s]/g, '');
        conditions.push(`(
          CAST(h.id AS NVARCHAR(20)) LIKE @search OR
          CONCAT('#', h.id) LIKE @search OR
          h.maHopDong LIKE @search OR
          h.soTai LIKE @search OR
          h.bienKiemSoat LIKE @search OR
          h.cleanBks LIKE @cleanSearch OR
          h.hoTen LIKE @search OR
          h.maNhanVien LIKE @search
        )`);
        countReq.input('search', sql.NVarChar, `%${search}%`);
        dataReq.input('search', sql.NVarChar, `%${search}%`);
        countReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
        dataReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
      }

      if (normalizedNgay) {
        countReq.input('ngayDoiSoat', sql.VarChar(20), normalizedNgay);
        dataReq.input('ngayDoiSoat', sql.VarChar(20), normalizedNgay);

        // Hợp đồng của ca này (bao gồm cả hợp đồng qua 5h nhận về và hợp đồng đã chuyển đi)
        conditions.push(`(
          h.caDoiSoat = @ngayDoiSoat 
          OR (h.ngayGoc = @ngayDoiSoat AND ISNULL(h.isQua5h, 0) = 1)
          OR (
            h.caDoiSoat IS NULL 
            AND h.thoiGianBatDau >= @startWindow 
            AND h.thoiGianBatDau < @endWindow
          )
        )`);

        if (startWindow) {
          countReq.input('startWindow', sql.DateTime, startWindow);
          dataReq.input('startWindow', sql.DateTime, startWindow);
        }
        if (endWindow) {
          countReq.input('endWindow', sql.DateTime, endWindow);
          dataReq.input('endWindow', sql.DateTime, endWindow);
        }
      } else {
        if (startWindow) {
          conditions.push('h.thoiGianBatDau >= @startWindow');
          countReq.input('startWindow', sql.DateTime, startWindow);
          dataReq.input('startWindow', sql.DateTime, startWindow);
        }
        if (endWindow) {
          conditions.push('h.thoiGianBatDau < @endWindow');
          countReq.input('endWindow', sql.DateTime, endWindow);
          dataReq.input('endWindow', sql.DateTime, endWindow);
        }
      }

      // 1. Điều kiện cơ sở (Base conditions): toàn bộ ca đối soát, KHÔNG chứa bộ lọc con trangThaiDo
      const baseConditions = [...conditions];
      const baseWhereClause = baseConditions.join(' AND ');

      // Các điều kiện ưu tiên / hủy tự động cho Hợp đồng
      const condChienLuocPqHd = `((h.loaiHopDong LIKE N'%chiến lược%' OR h.loaiHopDong LIKE N'%chien luoc%') AND (h.soTai LIKE 'PQ%' OR dh.soHieu LIKE 'PQ%' OR h.khuVuc LIKE N'%Phú Quốc%' OR h.khuVuc LIKE N'%Phu Quoc%'))`;
      const condTrungXanhSmHd = `(
        (dh.id IS NOT NULL AND (dh.idXanhSm IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh.orderIdXanhSm)), '') IS NOT NULL OR dh.loaiCuoc LIKE N'%Xanh%' OR dh.loaiCuoc LIKE N'%GSM%'))
        OR h.loaiHopDong LIKE N'%Xanh%'
        OR h.loaiHopDong LIKE N'%GSM%'
      )`;
      const condTrungVnpayHd = `(
        NOT ${condTrungXanhSmHd}
        AND dh.id IS NOT NULL
        AND (dh.idCuocVnpay IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh.maCuocVnpay)), '') IS NOT NULL OR dh.loaiCuoc LIKE N'%VNPAY%')
      )`;
      const condTrungAppUuTienHd = `(${condTrungXanhSmHd} OR ${condTrungVnpayHd})`;
      const condHuyDuoi20KmHd = `(dh.id IS NOT NULL AND NOT ${condTrungAppUuTienHd} AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 AND NOT ${condChienLuocPqHd})`;
      const condHopDongTuDongHuy = `(${condTrungAppUuTienHd} OR ${condHuyDuoi20KmHd})`;
      const condResetThamChieuHd = `(
        ISNULL(h.isHuy, 0) = 1
        OR ${condHopDongTuDongHuy}
        OR ${normalizedNgay ? '(h.caDoiSoat <> @ngayDoiSoat AND h.ngayGoc = @ngayDoiSoat)' : '1=0'}
        OR h.cuocDongHoId IS NULL
        OR ISNULL(h.daDoDuoc, 0) = 0
        OR dh.id IS NULL
      )`;

      // 2. Điều kiện lọc dữ liệu (Filter conditions): thêm trangThaiDo để lọc danh sách hiển thị và phân trang
      const filterConditions = [...conditions];
      if (trangThaiDo && trangThaiDo !== 'ALL') {
        if (trangThaiDo === 'DA_HUY') {
          filterConditions.push(`(ISNULL(h.isHuy, 0) = 1 OR (ISNULL(h.daDoDuoc, 0) = 1 AND dh.id IS NOT NULL AND ${condHopDongTuDongHuy}))`);
        } else if (trangThaiDo === 'DA_DO') {
          filterConditions.push(normalizedNgay 
            ? `ISNULL(h.daDoDuoc, 0) = 1 AND dh.id IS NOT NULL AND ISNULL(h.isHuy, 0) = 0 AND NOT ${condHopDongTuDongHuy} AND (h.caDoiSoat = @ngayDoiSoat OR h.caDoiSoat IS NULL)` 
            : `ISNULL(h.daDoDuoc, 0) = 1 AND dh.id IS NOT NULL AND ISNULL(h.isHuy, 0) = 0 AND NOT ${condHopDongTuDongHuy}`);
        } else if (trangThaiDo === 'CHUA_DO') {
          filterConditions.push(normalizedNgay 
            ? `(ISNULL(h.daDoDuoc, 0) = 0 OR dh.id IS NULL) AND ISNULL(h.isHuy, 0) = 0 AND (h.caDoiSoat = @ngayDoiSoat OR h.caDoiSoat IS NULL)` 
            : `(ISNULL(h.daDoDuoc, 0) = 0 OR dh.id IS NULL) AND ISNULL(h.isHuy, 0) = 0`);
        } else if (trangThaiDo === 'QUA_5H' || trangThaiDo === 'NHAN_TU_CA_TRUOC') {
          filterConditions.push(normalizedNgay ? 'ISNULL(h.isQua5h, 0) = 1 AND ISNULL(h.isHuy, 0) = 0 AND h.caDoiSoat = @ngayDoiSoat' : 'ISNULL(h.isQua5h, 0) = 1 AND ISNULL(h.isHuy, 0) = 0');
        } else if (trangThaiDo === 'DA_CHUYEN_DI') {
          filterConditions.push(normalizedNgay ? '(h.ngayGoc = @ngayDoiSoat AND ISNULL(h.isQua5h, 0) = 1 AND h.caDoiSoat <> @ngayDoiSoat)' : 'ISNULL(h.isQua5h, 0) = 1 AND h.ngayGoc IS NOT NULL AND h.caDoiSoat <> h.ngayGoc');
        }
      }

      if (loaiHopDongFilter && loaiHopDongFilter !== 'ALL') {
        if (loaiHopDongFilter === 'Hợp đồng thường') {
          filterConditions.push('(h.loaiHopDong LIKE @loaiHopDongFilter OR h.loaiHopDong IS NULL)');
        } else {
          filterConditions.push('h.loaiHopDong LIKE @loaiHopDongFilter');
        }
        countReq.input('loaiHopDongFilter', sql.NVarChar, `%${loaiHopDongFilter}%`);
        dataReq.input('loaiHopDongFilter', sql.NVarChar, `%${loaiHopDongFilter}%`);
      }
      if (chieuDiFilter && chieuDiFilter !== 'ALL') {
        filterConditions.push('h.chieuDi LIKE @chieuDiFilter');
        countReq.input('chieuDiFilter', sql.NVarChar, `%${chieuDiFilter}%`);
        dataReq.input('chieuDiFilter', sql.NVarChar, `%${chieuDiFilter}%`);
      }
      if (dangKyTreFilter && dangKyTreFilter !== 'ALL') {
        if (dangKyTreFilter === 'DANG_KY_TRE') {
          filterConditions.push(`ISNULL(h.isHuy, 0) = 0 AND ISNULL(h.daDoDuoc, 0) = 1 AND dh.id IS NOT NULL AND NOT ${condHopDongTuDongHuy} AND DATEDIFF(MINUTE, COALESCE(dh.ckBatDau, dh.batDau), h.thoiGianBatDau) > 10`);
        } else if (dangKyTreFilter === 'DUNG_GIO') {
          filterConditions.push(`ISNULL(h.isHuy, 0) = 0 AND ISNULL(h.daDoDuoc, 0) = 1 AND dh.id IS NOT NULL AND NOT ${condHopDongTuDongHuy} AND DATEDIFF(MINUTE, COALESCE(dh.ckBatDau, dh.batDau), h.thoiGianBatDau) <= 10`);
        }
      }
      const condChuaDuKmHd = `(ISNULL(h.isHuy, 0) = 0 AND ISNULL(h.daDoDuoc, 0) = 1 AND dh.id IS NOT NULL AND NOT ${condHopDongTuDongHuy} AND ISNULL(dh.thanhTien, 0) > 0 AND ISNULL(h.giaHopDong, 0) > ISNULL(dh.thanhTien, 0) AND (${normalizedNgay ? '(h.caDoiSoat = @ngayDoiSoat OR h.caDoiSoat IS NULL)' : '1=1'}))`;
      if (chuaDuKmFilter && chuaDuKmFilter !== 'ALL') {
        if (chuaDuKmFilter === 'CHUA_DU_KM') {
          filterConditions.push(condChuaDuKmHd);
        }
      }

      const filterWhereClause = filterConditions.join(' AND ');

      const countSql = `
        SELECT 
          COUNT(*) AS tongCuoc,
          SUM(CASE WHEN ISNULL(h.isHuy, 0) = 0 AND NOT (ISNULL(h.daDoDuoc, 0) = 1 AND dh.id IS NOT NULL AND ${condHopDongTuDongHuy}) AND (${normalizedNgay ? '(h.caDoiSoat = @ngayDoiSoat OR (h.caDoiSoat IS NULL AND h.thoiGianBatDau >= @startWindow AND h.thoiGianBatDau < @endWindow))' : '1=1'}) THEN ISNULL(h.giaHopDong, 0) ELSE 0 END) AS tongGiaHopDong,
          COUNT(CASE WHEN ISNULL(h.isHuy, 0) = 0 AND ISNULL(h.daDoDuoc, 0) = 1 AND dh.id IS NOT NULL AND NOT ${condHopDongTuDongHuy} AND (${normalizedNgay ? '(h.caDoiSoat = @ngayDoiSoat OR h.caDoiSoat IS NULL)' : '1=1'}) THEN 1 END) AS soHopDongDaDo,
          COUNT(CASE WHEN ISNULL(h.isHuy, 0) = 0 AND (ISNULL(h.daDoDuoc, 0) = 0 OR dh.id IS NULL) AND (${normalizedNgay ? '(h.caDoiSoat = @ngayDoiSoat OR h.caDoiSoat IS NULL)' : '1=1'}) THEN 1 END) AS soHopDongChuaDo,
          COUNT(CASE WHEN ISNULL(h.isHuy, 0) = 1 OR (ISNULL(h.daDoDuoc, 0) = 1 AND dh.id IS NOT NULL AND ${condHopDongTuDongHuy}) THEN 1 END) AS soHopDongDaHuy,
          COUNT(CASE WHEN ISNULL(h.isQua5h, 0) = 1 AND ISNULL(h.isHuy, 0) = 0 ${normalizedNgay ? 'AND h.caDoiSoat = @ngayDoiSoat' : ''} THEN 1 END) AS soHopDongQua5h,
          COUNT(CASE WHEN ISNULL(h.isQua5h, 0) = 1 ${normalizedNgay ? 'AND h.ngayGoc = @ngayDoiSoat AND h.caDoiSoat <> @ngayDoiSoat' : 'AND h.ngayGoc IS NOT NULL AND h.caDoiSoat <> h.ngayGoc'} THEN 1 END) AS soHopDongDaChuyenDi,
          COUNT(CASE WHEN ISNULL(h.isHuy, 0) = 0 AND ISNULL(h.daDoDuoc, 0) = 1 AND dh.id IS NOT NULL AND NOT ${condHopDongTuDongHuy} AND DATEDIFF(MINUTE, COALESCE(dh.ckBatDau, dh.batDau), h.thoiGianBatDau) > 10 AND (${normalizedNgay ? '(h.caDoiSoat = @ngayDoiSoat OR h.caDoiSoat IS NULL)' : '1=1'}) THEN 1 END) AS soHopDongDangKyTre,
          COUNT(CASE WHEN ${condChuaDuKmHd} THEN 1 END) AS soHopDongChuaDuKm,
          SUM(CASE WHEN ISNULL(h.isHuy, 0) = 0 AND ISNULL(h.daDoDuoc, 0) = 1 AND dh.id IS NOT NULL AND NOT ${condHopDongTuDongHuy} AND (${normalizedNgay ? '(h.caDoiSoat = @ngayDoiSoat OR h.caDoiSoat IS NULL)' : '1=1'}) THEN ISNULL(h.giaHopDong, 0) ELSE 0 END) AS tongGiaHopDongDaDo,
          SUM(CASE WHEN ISNULL(h.isHuy, 0) = 0 AND (ISNULL(h.daDoDuoc, 0) = 0 OR dh.id IS NULL) AND (${normalizedNgay ? '(h.caDoiSoat = @ngayDoiSoat OR h.caDoiSoat IS NULL)' : '1=1'}) THEN ISNULL(h.giaHopDong, 0) ELSE 0 END) AS tongGiaHopDongChuaDo,
          SUM(CASE WHEN ISNULL(h.isHuy, 0) = 0 AND ISNULL(h.daDoDuoc, 0) = 1 AND h.cuocDongHoId IS NOT NULL AND dh.id IS NOT NULL AND NOT ${condHopDongTuDongHuy} AND (${normalizedNgay ? '(h.caDoiSoat = @ngayDoiSoat OR h.caDoiSoat IS NULL)' : '1=1'}) THEN ISNULL(dh.tienTruyThuKm, 0) ELSE 0 END) AS tongTruyThuKm,
          SUM(CASE WHEN ISNULL(h.isHuy, 0) = 0 AND ISNULL(h.daDoDuoc, 0) = 1 AND h.cuocDongHoId IS NOT NULL AND dh.id IS NOT NULL AND NOT ${condHopDongTuDongHuy} AND (${normalizedNgay ? '(h.caDoiSoat = @ngayDoiSoat OR h.caDoiSoat IS NULL)' : '1=1'}) THEN ISNULL(dh.tongTruyThu, 0) ELSE 0 END) AS tongTruyThu,
          SUM(
            CASE 
              WHEN ISNULL(h.isHuy, 0) = 1 THEN 0
              WHEN ${condHopDongTuDongHuy} THEN 0
              WHEN ISNULL(h.daDoDuoc, 0) = 1 AND dh.id IS NOT NULL AND (${normalizedNgay ? '(h.caDoiSoat = @ngayDoiSoat OR h.caDoiSoat IS NULL)' : '1=1'}) THEN 
                COALESCE(
                  dh.doanhThuThucTe,
                  CASE 
                    WHEN h.tienKhuyenMai IS NOT NULL THEN
                      CASE 
                        WHEN (NULLIF(dh.thucThu, 0) > (ISNULL(h.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0) - h.tienKhuyenMai))
                        THEN NULLIF(dh.thucThu, 0)
                        ELSE (ISNULL(h.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0) - h.tienKhuyenMai)
                      END
                    WHEN (h.khachDoiTuong IS NOT NULL AND LTRIM(RTRIM(h.khachDoiTuong)) <> '' AND h.khachDoiTuong <> N'—' AND h.khachDoiTuong <> N'-') 
                    THEN 
                      CASE 
                        WHEN (NULLIF(dh.thucThu, 0) > ((ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) - ROUND((ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15, -3)))
                        THEN NULLIF(dh.thucThu, 0)
                        ELSE ((ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) - ROUND((ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15, -3))
                      END
                    ELSE 
                      CASE 
                        WHEN (NULLIF(dh.thucThu, 0) > (ISNULL(h.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0)))
                        THEN NULLIF(dh.thucThu, 0)
                        ELSE (ISNULL(h.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0))
                      END
                  END
                )
              -- Hợp đồng tồn đọng / chưa dò được: không phát sinh doanh thu thực tế -> 0
              ELSE 0
            END
          ) AS tongDoanhThuThucTe,
          COUNT(CASE WHEN ISNULL(h.isHuy, 0) = 0 AND ISNULL(h.daDoDuoc, 0) = 1 AND ${condHuyDuoi20KmHd} THEN 1 END) AS soHopDongHuyKhongDu20Km
        FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
        LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON dh.id = h.cuocDongHoId
        WHERE ${baseWhereClause}
      `;
      const countPromise = !isExport ? countReq.query(countSql) : Promise.resolve(null);
      const filterCountPromise = (!isExport && filterWhereClause !== baseWhereClause)
        ? cloneRequest(pool, dataReq).query(`
            SELECT COUNT(*) AS filteredTotal
            FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
            LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON dh.id = h.cuocDongHoId
            WHERE ${filterWhereClause}
          `)
        : Promise.resolve(null);

        const dataSql = `
          DROP TABLE IF EXISTS #HdCuocKhach;
          SELECT c.id, c.soHieu,
                 REPLACE(ISNULL(c.soHieu, ''), 'CM', '') AS cleanSoHieu,
                 c.cleanBks,
                 c.batDau, c.ketThuc, c.thucThu, c.thoiGianCho, c.diemDau, c.diemCuoi, c.thanhTien, c.kmCoKhach
          INTO #HdCuocKhach
          FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] c WITH (NOLOCK)
          WHERE c.isLatest = 1
            AND (
              (@ngayDoiSoat IS NOT NULL AND c.ngayDoiSoat = TRY_CAST(@ngayDoiSoat AS DATE))
              OR (@ngayDoiSoat IS NULL AND c.batDau >= @startWindow AND c.batDau <= @endWindow)
            );
          CREATE INDEX IX_HdCk_SoHieu ON #HdCuocKhach(soHieu);
          CREATE INDEX IX_HdCk_CleanSh ON #HdCuocKhach(cleanSoHieu);
          CREATE INDEX IX_HdCk_Bks ON #HdCuocKhach(cleanBks);

          SELECT 
            h.id,
            h.maHopDong,
            ISNULL(h.isHuy, 0) AS isHuy,
            h.lyDoHuy,
            h.thoiGianBatDau,
            h.thoiGianKetThuc,
            COALESCE(NULLIF(h.bienKiemSoat, ''), pt.bienKiemSoat, dh.bienSo, '') AS bienKiemSoat,
            h.soTai,
            h.diemDon,
            h.diemTra,
            ISNULL(h.kmQuyDinh, 0) AS kmQuyDinh,
            ISNULL(h.gioChoQuyDinh, 0) AS gioChoQuyDinh,
            ISNULL(h.giaHopDong, 0) AS giaHopDongGoc,
            ISNULL(h.giaHopDong, 0) AS giaHopDong,
            CASE 
              WHEN ${condResetThamChieuHd} THEN 0
              WHEN h.tienKhuyenMai IS NOT NULL AND h.tienKhuyenMai = 0 THEN 0
              WHEN h.tienKhuyenMai IS NOT NULL AND h.tienKhuyenMai > 0 THEN 1
              WHEN (h.khachDoiTuong IS NOT NULL AND LTRIM(RTRIM(h.khachDoiTuong)) <> '' AND h.khachDoiTuong <> N'—' AND h.khachDoiTuong <> N'-') THEN 1 
              ELSE 0 
            END AS isGiam15,
            CASE 
              WHEN ${condResetThamChieuHd} THEN 0
              WHEN h.tienKhuyenMai IS NOT NULL THEN ISNULL(h.tienKhuyenMai, 0)
              WHEN (h.khachDoiTuong IS NOT NULL AND LTRIM(RTRIM(h.khachDoiTuong)) <> '' AND h.khachDoiTuong <> N'—' AND h.khachDoiTuong <> N'-') 
              THEN ROUND((ISNULL(h.giaHopDong, 0) + CASE WHEN (ISNULL(h.daDoDuoc, 0) = 1 AND dh.id IS NOT NULL) THEN (ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) ELSE 0 END) * 0.15, -3) 
              ELSE 0 
            END AS tienGiam15,
            h.tienKhuyenMai,
            ISNULL(h.isGianLan, 0) AS isGianLan,
            h.lyDoHuyKhuyenMai,
            h.nguoiSuaKhuyenMai,
            h.thoiGianSuaKhuyenMai,
            h.soCho,
            h.chieuDi,
            h.khachDoiTuong,
            h.logXuLy,
            h.nguoiPhatDiem,
            h.loaiHopDong,
            h.loaiXuLy,
            CASE 
              WHEN ${condTrungXanhSmHd} AND ISNULL(h.isHuy, 0) = 0 THEN
                CASE
                  WHEN h.ghiChu IS NULL OR LTRIM(RTRIM(h.ghiChu)) = '' THEN N'Huỷ do trùng cuốc xanh SM'
                  WHEN CHARINDEX(N'Huỷ do trùng cuốc xanh SM', h.ghiChu) > 0 OR CHARINDEX(N'Hủy do trùng cuốc xanh SM', h.ghiChu) > 0 THEN h.ghiChu
                  ELSE h.ghiChu + N'; Huỷ do trùng cuốc xanh SM'
                END
              WHEN ${condTrungVnpayHd} AND ISNULL(h.isHuy, 0) = 0 THEN
                CASE
                  WHEN h.ghiChu IS NULL OR LTRIM(RTRIM(h.ghiChu)) = '' THEN N'Huỷ do trùng cuốc VNPAY'
                  WHEN CHARINDEX(N'Huỷ do trùng cuốc VNPAY', h.ghiChu) > 0 OR CHARINDEX(N'Hủy do trùng cuốc VNPAY', h.ghiChu) > 0 THEN h.ghiChu
                  ELSE h.ghiChu + N'; Huỷ do trùng cuốc VNPAY'
                END
              WHEN ${condChienLuocPqHd}
              THEN LTRIM(RTRIM(REPLACE(REPLACE(h.ghiChu, N'; Hủy do không đủ 20km', ''), N'Hủy do không đủ 20km', '')))
              ELSE h.ghiChu
            END AS ghiChu,
            h.ghiChuSuaHopDong,
            ${sqlNormalizeDriverCode('h.maNhanVien')} AS maNhanVien,
            h.hoTen,
            h.khuVuc,
            h.ngayTao,
            h.caDoiSoat,
            ISNULL(h.isQua5h, 0) AS isQua5h,
            h.ngayGoc,
            h.thoiGianChuyenQua5h,
            CASE 
              WHEN ${normalizedNgay ? 'h.caDoiSoat <> @ngayDoiSoat AND h.ngayGoc = @ngayDoiSoat' : '1=0'} THEN 0
              WHEN dh.id IS NULL THEN 0
              ELSE ISNULL(h.daDoDuoc, 0)
            END AS daDoDuoc,
            CASE 
              WHEN ${normalizedNgay ? 'h.caDoiSoat <> @ngayDoiSoat AND h.ngayGoc = @ngayDoiSoat' : '1=0'} THEN 0
              WHEN ${condTrungXanhSmHd} THEN 1
              ELSE 0
            END AS isHuyTrungXanhSm,
            CASE 
              WHEN ${normalizedNgay ? 'h.caDoiSoat <> @ngayDoiSoat AND h.ngayGoc = @ngayDoiSoat' : '1=0'} THEN 0
              WHEN ${condTrungVnpayHd} THEN 1
              ELSE 0
            END AS isHuyTrungVnpay,
            CASE 
              WHEN ${normalizedNgay ? 'h.caDoiSoat <> @ngayDoiSoat AND h.ngayGoc = @ngayDoiSoat' : '1=0'} THEN 0
              WHEN ${condHuyDuoi20KmHd} THEN 1 
              ELSE 0 
            END AS isHuyKhongDu20Km,
            CASE 
              WHEN ISNULL(h.isHuy, 0) = 1 THEN N'Đã hủy'
              WHEN ${normalizedNgay ? 'h.caDoiSoat <> @ngayDoiSoat AND h.ngayGoc = @ngayDoiSoat' : '1=0'} THEN N'Đã chuyển đi'
              WHEN ${condTrungXanhSmHd} THEN N'Huỷ do trùng cuốc xanh SM'
              WHEN ${condTrungVnpayHd} THEN N'Huỷ do trùng cuốc VNPAY'
              WHEN ${condHuyDuoi20KmHd} THEN N'Hủy do không đủ 20km'
              WHEN dh.id IS NOT NULL AND ISNULL(h.daDoDuoc, 0) = 1 THEN N'Đã dò được'
              ELSE N'Chưa dò được'
            END AS trangThaiDo,
            CASE 
              WHEN ${normalizedNgay ? 'h.caDoiSoat <> @ngayDoiSoat AND h.ngayGoc = @ngayDoiSoat' : '1=0'} THEN NULL
              WHEN dh.id IS NULL THEN NULL
              ELSE h.cuocDongHoId
            END AS cuocDongHoId,
            -- Dữ liệu thực tế và truy thu từ cuốc xe đồng hồ đã ghép
            -- NẾU HỢP ĐỒNG HỦY, HOẶC ĐÃ CHUYỂN QUA CA KHÁC, HOẶC KHÔNG ĐƯỢC GÁN ID, HOẶC ƯU TIÊN TÍNH GSM THÌ CÁC THÔNG SỐ THAM CHIẾU PHẢI VỀ 0 HẾT
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN 0
              WHEN dh.kmCoKhach IS NOT NULL THEN ROUND(dh.kmCoKhach, 0) 
              ELSE 0 
            END AS kmThucTe,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN 0 
              ELSE ISNULL(dh.kmCoKhach, 0) 
            END AS kmThucTeGoc,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN 0
              WHEN (h.gioChoQuyDinh = 24 OR (h.soTai LIKE 'PQ%' OR dh.soHieu LIKE 'PQ%' OR h.khuVuc LIKE N'%Phú Quốc%' OR h.khuVuc LIKE N'%Phu Quoc%')) 
                   AND (COALESCE(ck.ckBatDau, dh.ckBatDau, dh.batDau) IS NOT NULL) 
                   AND (COALESCE(ck.ckKetThuc, dh.ckKetThuc, dh.ketThuc) IS NOT NULL)
              THEN DATEDIFF(MINUTE, COALESCE(ck.ckBatDau, dh.ckBatDau, dh.batDau), COALESCE(ck.ckKetThuc, dh.ckKetThuc, dh.ketThuc))
              ELSE COALESCE(NULLIF(dh.thoiGianCho, 0), ck.thoiGianCho, dh.thoiGianCho, 0)
            END AS thoiGianChoThucTe,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN 0
              WHEN h.kmQuyDinh > 0 AND dh.kmCoKhach IS NOT NULL 
              THEN CASE WHEN ROUND(dh.kmCoKhach, 0) > h.kmQuyDinh THEN ROUND(dh.kmCoKhach, 0) - h.kmQuyDinh ELSE 0 END
              ELSE ISNULL(dh.kmVuot, 0) 
            END AS kmVuot,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN 0
              WHEN h.kmQuyDinh > 0 AND dh.kmCoKhach IS NOT NULL 
              THEN (CASE WHEN ROUND(dh.kmCoKhach, 0) > h.kmQuyDinh THEN ROUND(dh.kmCoKhach, 0) - h.kmQuyDinh ELSE 0 END) * (
                CASE 
                  WHEN (h.soTai LIKE 'PQ%' OR dh.soHieu LIKE 'PQ%' OR h.khuVuc LIKE N'%Phú Quốc%' OR h.khuVuc LIKE N'%Phu Quoc%')
                    THEN CASE WHEN h.soCho LIKE '%7%' THEN 12500 ELSE 10500 END
                  ELSE
                    CASE WHEN h.soCho LIKE '%7%' THEN 10500 ELSE 8500 END
                END
              )
              ELSE ISNULL(dh.tienTruyThuKm, 0) 
            END AS tienTruyThuKm,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN 0 
              ELSE ISNULL(dh.phutChoVuot, 0) 
            END AS phutChoVuot,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN 0 
              ELSE ISNULL(dh.tienTruyThuGioCho, 0) 
            END AS tienTruyThuGioCho,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN 0
              WHEN ISNULL(dh.thanhTien, 0) > 0 AND ISNULL(h.giaHopDong, 0) > ISNULL(dh.thanhTien, 0)
              THEN ISNULL(h.giaHopDong, 0) - ISNULL(dh.thanhTien, 0)
              ELSE 0
            END AS truyThuChuaDuKm,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN 0
              ELSE COALESCE(
                NULLIF(dh.tienTruyThuChenhLech, 0),
                CASE 
                  WHEN dh.thucThu IS NOT NULL 
                       AND dh.thucThu > 0
                       AND ABS(dh.thucThu - dh.thanhTien) > 1
                       AND dh.thucThu > (
                         ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)
                         - COALESCE(
                             NULLIF(h.tienKhuyenMai, 0),
                             CASE 
                               WHEN h.khachDoiTuong IS NOT NULL 
                                    AND LTRIM(RTRIM(h.khachDoiTuong)) NOT IN ('', '-', '—', 'null', 'undefined')
                                    AND ISNULL(h.isGianLan, 0) = 0
                               THEN ROUND(((ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15) / 1000.0, 0) * 1000
                               ELSE 0
                             END,
                             0
                           )
                       )
                  THEN dh.thucThu - (
                         ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)
                         - COALESCE(
                             NULLIF(h.tienKhuyenMai, 0),
                             CASE 
                               WHEN h.khachDoiTuong IS NOT NULL 
                                    AND LTRIM(RTRIM(h.khachDoiTuong)) NOT IN ('', '-', '—', 'null', 'undefined')
                                    AND ISNULL(h.isGianLan, 0) = 0
                               THEN ROUND(((ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15) / 1000.0, 0) * 1000
                               ELSE 0
                             END,
                             0
                           )
                       )
                  ELSE 0
                END,
                0
              )
            END AS tienTruyThuChenhLech,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN 0 
              ELSE (
                CASE 
                  WHEN ISNULL(dh.thanhTien, 0) > 0 AND ISNULL(h.giaHopDong, 0) > ISNULL(dh.thanhTien, 0)
                  THEN ISNULL(h.giaHopDong, 0) - ISNULL(dh.thanhTien, 0)
                  ELSE 0
                END
                +
                COALESCE(
                  NULLIF(dh.tienTruyThuChenhLech, 0),
                  CASE 
                    WHEN dh.thucThu IS NOT NULL 
                         AND dh.thucThu > 0
                         AND ABS(dh.thucThu - dh.thanhTien) > 1
                         AND dh.thucThu > (
                           ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)
                           - COALESCE(
                               NULLIF(h.tienKhuyenMai, 0),
                               CASE 
                                 WHEN h.khachDoiTuong IS NOT NULL 
                                      AND LTRIM(RTRIM(h.khachDoiTuong)) NOT IN ('', '-', '—', 'null', 'undefined')
                                      AND ISNULL(h.isGianLan, 0) = 0
                                 THEN ROUND(((ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15) / 1000.0, 0) * 1000
                                 ELSE 0
                               END,
                               0
                             )
                         )
                    THEN dh.thucThu - (
                           ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)
                           - COALESCE(
                               NULLIF(h.tienKhuyenMai, 0),
                               CASE 
                                 WHEN h.khachDoiTuong IS NOT NULL 
                                      AND LTRIM(RTRIM(h.khachDoiTuong)) NOT IN ('', '-', '—', 'null', 'undefined')
                                      AND ISNULL(h.isGianLan, 0) = 0
                                 THEN ROUND(((ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15) / 1000.0, 0) * 1000
                                 ELSE 0
                               END,
                               0
                             )
                         )
                    ELSE 0
                  END,
                  0
                )
              )
            END AS truyThuThucThu,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN 0 
              ELSE ISNULL(dh.tongTruyThu, 0) 
            END AS tongTruyThu,
            CASE 
              WHEN ${condResetThamChieuHd} THEN 0
              -- Đã dò được hợp lệ -> tính theo công thức HĐ + truy thu
              WHEN ISNULL(h.daDoDuoc, 0) = 1 AND h.cuocDongHoId IS NOT NULL AND dh.id IS NOT NULL THEN 
                COALESCE(
                  dh.doanhThuThucTe,
                  CASE 
                    WHEN h.tienKhuyenMai IS NOT NULL THEN
                      CASE 
                        WHEN (COALESCE(NULLIF(dh.thucThu, 0), NULLIF(ck.thucThu, 0)) > (ISNULL(h.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0) - h.tienKhuyenMai))
                        THEN COALESCE(NULLIF(dh.thucThu, 0), NULLIF(ck.thucThu, 0))
                        ELSE (ISNULL(h.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0) - h.tienKhuyenMai)
                      END
                    WHEN (h.khachDoiTuong IS NOT NULL AND LTRIM(RTRIM(h.khachDoiTuong)) <> '' AND h.khachDoiTuong <> N'—' AND h.khachDoiTuong <> N'-') 
                    THEN 
                      CASE 
                        WHEN (COALESCE(NULLIF(dh.thucThu, 0), NULLIF(ck.thucThu, 0)) > ((ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) - ROUND((ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15, -3)))
                        THEN COALESCE(NULLIF(dh.thucThu, 0), NULLIF(ck.thucThu, 0))
                        ELSE ((ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) - ROUND((ISNULL(h.giaHopDong, 0) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15, -3))
                      END
                    ELSE 
                      CASE 
                        WHEN (COALESCE(NULLIF(dh.thucThu, 0), NULLIF(ck.thucThu, 0)) > (ISNULL(h.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0)))
                        THEN COALESCE(NULLIF(dh.thucThu, 0), NULLIF(ck.thucThu, 0))
                        ELSE (ISNULL(h.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0))
                      END
                  END
                )
              -- Hợp đồng tồn đọng / chưa dò được: không phát sinh doanh thu thực tế -> 0
              ELSE 0
            END AS doanhThuThucTe,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN 0
              ELSE ISNULL(dh.thanhTien, 0)
            END AS thanhTienDongHo,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN 0
              ELSE COALESCE(NULLIF(dh.thucThu, 0), NULLIF(ck.thucThu, 0), dh.thanhTien, 0)
            END AS thucThu,
            dh.idXanhSm,
            dh.orderIdXanhSm,
            dh.idCuocVnpay,
            dh.maCuocVnpay,
            dh.loaiCuoc AS loaiCuocDongHo,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN ''
              WHEN ck.diemDau IN (N'Đi theo đồng hồ', N'Đi theo hợp đồng', N'App to App') OR ck.diemDau LIKE N'App XanhSM%'
              THEN COALESCE(NULLIF(LTRIM(RTRIM(dh.diemDau)), ''), NULLIF(LTRIM(RTRIM(ck.diemCuoi)), ''), '')
              ELSE COALESCE(NULLIF(LTRIM(RTRIM(ck.diemDau)), ''), NULLIF(LTRIM(RTRIM(dh.diemDau)), ''), '')
            END AS diemDonThucTe,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN ''
              WHEN ck.diemDau IN (N'Đi theo đồng hồ', N'Đi theo hợp đồng', N'App to App') OR ck.diemDau LIKE N'App XanhSM%'
              THEN COALESCE(NULLIF(LTRIM(RTRIM(dh.diemCuoi)), ''), '')
              ELSE COALESCE(NULLIF(LTRIM(RTRIM(ck.diemCuoi)), ''), NULLIF(LTRIM(RTRIM(dh.diemCuoi)), ''), '')
            END AS diemTraThucTe,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN ''
              ELSE ISNULL(LTRIM(RTRIM(dh.diemDau)), '')
            END AS diemDonDongHo,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN ''
              ELSE ISNULL(LTRIM(RTRIM(dh.diemCuoi)), '')
            END AS diemTraDongHo,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN NULL
              ELSE COALESCE(ck.ckBatDau, dh.ckBatDau, dh.batDau)
            END AS thoiGianBatDauThucTe,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN NULL
              ELSE COALESCE(ck.ckKetThuc, dh.ckKetThuc, dh.ketThuc)
            END AS thoiGianKetThucThucTe,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN NULL
              ELSE COALESCE(ck.ckBatDau, dh.ckBatDau)
            END AS ckBatDau,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN NULL
              ELSE COALESCE(ck.ckKetThuc, dh.ckKetThuc)
            END AS ckKetThuc,
            CASE 
              WHEN ${condResetThamChieuHd}
              THEN N'—'
              WHEN (dh.thucThu IS NOT NULL AND dh.thucThu > 0 AND dh.thucThu <> dh.thanhTien) 
                OR (ck.thucThu IS NOT NULL AND ck.thucThu > 0 AND ck.thucThu <> dh.thanhTien) 
              THEN N'Có nhập'
              ELSE N'Không nhập'
            END AS trangThaiNhap,
            -- Tương thích ngược cũ
            h.thoiGianBatDau AS ngay_di_hop_dong,
            h.soCho AS so_cho,
            h.chieuDi AS chieu_di,
            h.nguoiPhatDiem AS nguoi_phatdiem,
            h.loaiHopDong AS loai_hopdong,
            h.giaHopDong AS gia_hop_dong,
            COALESCE(h.hoTen, h.soTai) AS ho_ten_msnv
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
          LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON dh.id = h.cuocDongHoId
          OUTER APPLY (
            SELECT TOP 1 p.bienKiemSoat
            FROM [qlpt-namthang].[dbo].[phuongTien] p WITH (NOLOCK)
            WHERE p.soTai = h.soTai OR p.soTai = REPLACE(h.soTai, 'CM', '') OR 'CM' + p.soTai = h.soTai
          ) pt
          OUTER APPLY (
            ${
              isStrictSecondCkMatchShift(normalizedNgay)
                ? `SELECT TOP 1 
              c.batDau AS ckBatDau,
              c.ketThuc AS ckKetThuc,
              c.thucThu,
              c.thoiGianCho,
              c.diemDau,
              c.diemCuoi
            FROM #HdCuocKhach c
            WHERE dh.id IS NOT NULL
              AND (
                (c.soHieu IS NOT NULL AND c.soHieu <> '' AND c.soHieu = dh.soHieu)
                OR (c.cleanSoHieu <> '' AND c.cleanSoHieu = REPLACE(ISNULL(dh.soHieu, ''), 'CM', ''))
                OR (c.cleanBks <> '' AND c.cleanBks = dh.cleanBienSo)
              )
              AND (
                (dh.ckBatDau IS NOT NULL AND c.batDau = dh.ckBatDau AND (dh.ckKetThuc IS NULL OR c.ketThuc = dh.ckKetThuc))
                OR (
                  dh.ckBatDau IS NULL
                  AND ${buildStrictSecondValidWhereSql({
                    dhBatDau: 'dh.batDau',
                    dhKetThuc: 'dh.ketThuc',
                    dhThanhTien: 'dh.thanhTien',
                    dhKmCoKhach: 'dh.kmCoKhach',
                    ckBatDau: 'c.batDau',
                    ckKetThuc: 'c.ketThuc',
                    ckThanhTien: 'c.thanhTien',
                    ckKmCoKhach: 'c.kmCoKhach',
                  })}
                  AND NOT EXISTS (
                    SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh2 WITH (NOLOCK)
                    WHERE dh2.id <> dh.id
                      AND dh2.caDoiSoat = dh.caDoiSoat
                      AND (dh2.soHieu = dh.soHieu OR (dh.cleanBienSo <> '' AND dh2.cleanBienSo = dh.cleanBienSo))
                      AND dh2.ckBatDau = c.batDau
                      AND ISNULL(dh2.ckKetThuc, '1900-01-01') = ISNULL(c.ketThuc, '1900-01-01')
                  )
                )
              )
            ORDER BY 
              CASE WHEN dh.ckBatDau IS NOT NULL AND c.batDau = dh.ckBatDau AND (dh.ckKetThuc IS NULL OR c.ketThuc = dh.ckKetThuc) THEN 0 ELSE 1 END ASC,
              (${buildStrictSecondPairScoreSql({
                dhBatDau: 'dh.batDau',
                dhKetThuc: 'dh.ketThuc',
                dhThanhTien: 'dh.thanhTien',
                dhKmCoKhach: 'dh.kmCoKhach',
                ckBatDau: 'c.batDau',
                ckKetThuc: 'c.ketThuc',
                ckThanhTien: 'c.thanhTien',
                ckKmCoKhach: 'c.kmCoKhach',
              })}) ASC`
                : `SELECT TOP 1 
              c.batDau AS ckBatDau,
              c.ketThuc AS ckKetThuc,
              c.thucThu,
              c.thoiGianCho,
              c.diemDau,
              c.diemCuoi
            FROM #HdCuocKhach c
            WHERE dh.id IS NOT NULL
              AND (
                (c.soHieu IS NOT NULL AND c.soHieu <> '' AND c.soHieu = dh.soHieu)
                OR (c.cleanSoHieu <> '' AND c.cleanSoHieu = REPLACE(ISNULL(dh.soHieu, ''), 'CM', ''))
                OR (c.cleanBks <> '' AND c.cleanBks = dh.cleanBienSo)
              )
              AND (
                (dh.ckBatDau IS NOT NULL AND c.batDau = dh.ckBatDau AND (dh.ckKetThuc IS NULL OR c.ketThuc = dh.ckKetThuc))
                OR ABS(DATEDIFF(MINUTE, dh.batDau, c.batDau)) <= 45
                OR ABS(DATEDIFF(MINUTE, dh.ketThuc, c.ketThuc)) <= 30
                OR (
                  ABS(DATEDIFF(MINUTE, dh.ketThuc, c.ketThuc)) <= 90
                  AND (
                    ABS(ISNULL(dh.thanhTien, 0) - ISNULL(c.thanhTien, 0)) <= 1000
                    OR ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(c.kmCoKhach, 0)) <= 0.5
                  )
                )
              )
            ORDER BY 
              CASE WHEN dh.ckBatDau IS NOT NULL AND c.batDau = dh.ckBatDau AND (dh.ckKetThuc IS NULL OR c.ketThuc = dh.ckKetThuc) THEN 0 ELSE 1 END ASC,
              CASE WHEN ABS(DATEDIFF(MINUTE, dh.ketThuc, c.ketThuc)) <= 5 THEN 0 ELSE 1 END ASC,
              ABS(DATEDIFF(MINUTE, dh.ketThuc, c.ketThuc)) ASC,
              ABS(DATEDIFF(MINUTE, dh.batDau, c.batDau)) ASC`
            }
          ) ck
          WHERE ${filterWhereClause}
          ORDER BY ${buildSqlOrderBy({
            maHopDong: { expr: 'h.maHopDong', kind: 'text' },
            trangThaiDo: { expr: "CASE WHEN ISNULL(h.isHuy, 0) = 1 THEN N'Đã hủy' WHEN dh.id IS NOT NULL AND ISNULL(h.daDoDuoc, 0) = 1 THEN N'Đã dò được' ELSE N'Chưa dò được' END", kind: 'text' },
            thoiGianBatDau: { expr: 'h.thoiGianBatDau', kind: 'date' },
            soTai: { expr: 'h.soTai', kind: 'text' },
            bienKiemSoat: { expr: "COALESCE(NULLIF(h.bienKiemSoat, ''), pt.bienKiemSoat, dh.bienSo)", kind: 'text' },
            soCho: { expr: 'CAST(h.soCho AS NVARCHAR(50))', kind: 'text' },
            chieuDi: { expr: 'h.chieuDi', kind: 'text' },
            loaiHopDong: { expr: 'h.loaiHopDong', kind: 'text' },
            ghiChu: { expr: 'h.ghiChu', kind: 'text' },
            diemDon: { expr: 'h.diemDon', kind: 'text' },
            diemTra: { expr: 'h.diemTra', kind: 'text' },
            giaHopDong: { expr: 'ISNULL(h.giaHopDong, 0)', kind: 'num' },
            kmQuyDinh: { expr: 'ISNULL(h.kmQuyDinh, 0)', kind: 'num' },
            gioChoQuyDinh: { expr: 'ISNULL(h.gioChoQuyDinh, 0)', kind: 'num' },
            thoiGianChoThucTe: { expr: 'ISNULL(COALESCE(ck.thoiGianCho, dh.thoiGianCho), 0)', kind: 'num' },
            thanhTienDongHo: { expr: 'ISNULL(dh.thanhTien, 0)', kind: 'num' },
            thucThu: { expr: 'COALESCE(NULLIF(dh.thucThu, 0), NULLIF(ck.thucThu, 0), dh.thanhTien, 0)', kind: 'num' },
            trangThaiNhap: { expr: "CASE WHEN (dh.thucThu IS NOT NULL AND dh.thucThu > 0 AND dh.thucThu <> dh.thanhTien) OR (ck.thucThu IS NOT NULL AND ck.thucThu > 0 AND ck.thucThu <> dh.thanhTien) THEN N'Có nhập' ELSE N'Không nhập' END", kind: 'text' },
            truHopDongTour: { expr: 'CASE WHEN ISNULL(dh.thanhTien, 0) > ISNULL(h.giaHopDong, 0) THEN ISNULL(dh.thanhTien, 0) - ISNULL(h.giaHopDong, 0) ELSE 0 END', kind: 'num' },
            tienGiam15: { expr: 'ISNULL(h.tienKhuyenMai, 0)', kind: 'num' },
            tienTruyThuKm: { expr: 'ISNULL(dh.tienTruyThuKm, 0)', kind: 'num' },
            tienTruyThuGioCho: { expr: 'ISNULL(dh.tienTruyThuGioCho, 0)', kind: 'num' },
            truyThuChuaDuKm: { expr: `CASE WHEN ${condResetThamChieuHd} THEN 0 WHEN ISNULL(dh.thanhTien, 0) > 0 AND ISNULL(h.giaHopDong, 0) > ISNULL(dh.thanhTien, 0) THEN ISNULL(h.giaHopDong, 0) - ISNULL(dh.thanhTien, 0) ELSE 0 END`, kind: 'num' },
            tienTruyThuChenhLech: { expr: 'ISNULL(dh.tienTruyThuChenhLech, 0)', kind: 'num' },
            doanhThuThucTe: { expr: 'COALESCE(dh.doanhThuThucTe, ISNULL(h.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0))', kind: 'num' },
          }, 'h.thoiGianBatDau DESC, h.id DESC', 'h.id DESC')}
          OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;

          DROP TABLE IF EXISTS #HdCuocKhach;
        `;
        const cdPromise = (!isExport && normalizedNgay)
          ? pool.request()
              .input('ngayDoiSoat', sql.VarChar(20), normalizedNgay)
              .query(`
                SELECT COUNT(*) AS cnt 
                FROM [checker-namthang].[dbo].[duLieuHopDongTour] WITH (NOLOCK)
                WHERE ngayGoc = @ngayDoiSoat AND isQua5h = 1 AND caDoiSoat <> @ngayDoiSoat
              `)
              .catch(() => null)
          : Promise.resolve(null);

        const lhdPromise = !isExport
          ? getCachedDropdownData('hop-dong:loaiHopDongs', async () => {
              const lhdRes = await pool.request().query(`
                SELECT DISTINCT ISNULL(loaiHopDong, N'Hợp đồng thường') AS loaiHopDong
                FROM [checker-namthang].[dbo].[duLieuHopDongTour] WITH (NOLOCK)
                WHERE loaiHopDong IS NOT NULL AND LTRIM(RTRIM(loaiHopDong)) <> ''
                ORDER BY loaiHopDong ASC
              `);
              if (lhdRes.recordset && lhdRes.recordset.length > 0) {
                return lhdRes.recordset.map((r: any) => r.loaiHopDong);
              }
              return ['Hợp đồng thường', 'Tuyến chiến lược', 'Xe tiện chuyến'];
            }, 120000).catch(() => ['Hợp đồng thường', 'Tuyến chiến lược', 'Xe tiện chuyến'])
          : Promise.resolve(['Hợp đồng thường', 'Tuyến chiến lược', 'Xe tiện chuyến']);

        const [countRes, filterCountRes, dataRes, cdRes, loaiHopDongs] = await Promise.all([
          countPromise,
          filterCountPromise,
          dataReq.query(dataSql),
          cdPromise,
          lhdPromise,
        ]);

        const countRow = countRes?.recordset?.[0] || {};
        const tongCuoc = countRow.tongCuoc || 0;
        const tongGiaHopDong = countRow.tongGiaHopDong || 0;
        let total = tongCuoc;
        if (!isExport && filterCountRes) {
          total = filterCountRes.recordset?.[0]?.filteredTotal || 0;
        }
        if (isExport) {
          total = dataRes.recordset.length;
        }
        const soHopDongDaChuyenDi = cdRes?.recordset?.[0]?.cnt || 0;

        return {
          success: true,
          tab,
          total,
          page,
          pageSize,
          totalPages: Math.ceil(total / pageSize) || 1,
          data: dataRes.recordset,
          stats: {
            tongCuoc: tongCuoc,
            tongDoanhThu: countRow.tongDoanhThuThucTe || tongGiaHopDong,
            tongVeVi: tongGiaHopDong,
            tongTruTien: 0,
            tongPhaiThuHopDong: tongGiaHopDong,
            soCuocHopDong: tongCuoc,
            soHopDongDaDo: countRow.soHopDongDaDo || 0,
            soHopDongChuaDo: countRow.soHopDongChuaDo || 0,
            soHopDongQua5h: countRow.soHopDongQua5h || 0,
            soHopDongDaChuyenDi: countRow.soHopDongDaChuyenDi || soHopDongDaChuyenDi || 0,
            tongGiaHopDongDaDo: countRow.tongGiaHopDongDaDo || 0,
            tongGiaHopDongChuaDo: countRow.tongGiaHopDongChuaDo || 0,
            tongTruyThuKm: countRow.tongTruyThuKm || 0,
            tongTruyThu: countRow.tongTruyThu || 0,
            tongDoanhThuThucTe: countRow.tongDoanhThuThucTe || tongGiaHopDong,
            soHopDongDaHuy: countRow.soHopDongDaHuy || 0,
            soHopDongHuyKhongDu20Km: countRow.soHopDongHuyKhongDu20Km || 0,
            soHopDongDangKyTre: countRow.soHopDongDangKyTre || 0,
            soHopDongChuaDuKm: countRow.soHopDongChuaDuKm || 0,
          },
          khuVucs: allowedKhuVucs || ['Cà Mau', 'Rạch Giá', 'Phú Quốc', 'Vĩnh Long', 'Cần Thơ', 'Bạc Liêu', 'Hậu Giang', 'Sóc Trăng', 'An Giang'],
          loaiHopDongs,
        };
    }

    // ============================================================
    // 3. TAB: CUỐC XE APP KHÁCH HÀNG (ALI / APP KHÁCH)
    // ============================================================
    if (tab === 'cuoc-xe-app') {
      const conditions: string[] = ['1=1'];

      if (allowedKhuVucs && allowedKhuVucs.length > 0) {
        const pList = allowedKhuVucs.map((kv, i) => {
          const p = `authKv_${i}`;
          countReq.input(p, sql.NVarChar, `%${kv}%`);
          dataReq.input(p, sql.NVarChar, `%${kv}%`);
          return `(${buildRegionCondition(kv, p).replace(/\bsoHieu\b/g, 'app.soTai').replace(/\bbienSo\b/g, 'app.bienKiemSoat').replace(/\bdiemDau\b/g, 'app.diaDiemDon').replace(/\bdiemCuoi\b/g, 'app.diaDiemTra')} OR app.khuVuc LIKE @${p})`;
        });
        const kvCondition = `(${pList.join(' OR ')})`;
        conditions.push(kvCondition);
      }

      if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
        conditions.push(`(${buildRegionCondition(requestedKhuVuc, 'khuVuc').replace(/\bsoHieu\b/g, 'app.soTai').replace(/\bbienSo\b/g, 'app.bienKiemSoat').replace(/\bdiemDau\b/g, 'app.diaDiemDon').replace(/\bdiemCuoi\b/g, 'app.diaDiemTra')} OR app.khuVuc LIKE @khuVuc)`);
        countReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
        dataReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
      }

      if (search) {
        const cleanSearch = search.replace(/[-.\s]/g, '');
        conditions.push(`(
          CAST(app.id AS NVARCHAR(20)) LIKE @search OR
          CONCAT('#', app.id) LIKE @search OR
          app.maCuocApp LIKE @search OR
          app.soTai LIKE @search OR
          app.bienKiemSoat LIKE @search OR
          REPLACE(REPLACE(REPLACE(app.bienKiemSoat, '-', ''), '.', ''), ' ', '') LIKE @cleanSearch
        )`);
        countReq.input('search', sql.NVarChar, `%${search}%`);
        dataReq.input('search', sql.NVarChar, `%${search}%`);
        countReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
        dataReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
      }

      if (normalizedNgay) {
        conditions.push(`(
          app.caDoiSoat = @ngay OR 
          (app.ngayGoc = @ngay AND ISNULL(app.isQua5h, 0) = 1) OR
          (app.caDoiSoat IS NULL AND ISNULL(app.isQua5h, 0) = 0 AND app.thoiGianLenXe >= @startWindow AND app.thoiGianLenXe < @endWindow)
        )`);
        countReq.input('ngay', sql.VarChar(20), normalizedNgay);
        dataReq.input('ngay', sql.VarChar(20), normalizedNgay);
        countReq.input('startWindow', sql.DateTime, startWindow);
        dataReq.input('startWindow', sql.DateTime, startWindow);
        countReq.input('endWindow', sql.DateTime, endWindow);
        dataReq.input('endWindow', sql.DateTime, endWindow);
      } else {
        if (startWindow) {
          conditions.push('app.thoiGianLenXe >= @startWindow');
          countReq.input('startWindow', sql.DateTime, startWindow);
          dataReq.input('startWindow', sql.DateTime, startWindow);
        }
        if (endWindow) {
          conditions.push('app.thoiGianLenXe < @endWindow');
          countReq.input('endWindow', sql.DateTime, endWindow);
          dataReq.input('endWindow', sql.DateTime, endWindow);
        }
      }

      // Điều kiện cơ sở cho thống kê toàn ca
      const baseConditions = [...conditions];
      const baseWhereClause = baseConditions.join(' AND ');

      const condTinhTheoHopDongApp = `(
        app.cuocDongHoId IS NOT NULL
        AND dh.id IS NOT NULL
        AND dh.idXanhSm IS NULL AND NULLIF(LTRIM(RTRIM(dh.orderIdXanhSm)), '') IS NULL
        AND dh.idCuocVnpay IS NULL AND NULLIF(LTRIM(RTRIM(dh.maCuocVnpay)), '') IS NULL
        AND (dh.maHopDong IS NOT NULL OR hd.id IS NOT NULL)
        AND ISNULL(hd.isHuy, 0) = 0
        AND (
          ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20
          OR (
            (hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%')
            AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')
          )
        )
      )`;

      // Điều kiện lọc theo trangThaiDo
      const filterConditions = [...conditions];
      if (trangThaiDo && trangThaiDo !== 'ALL') {
        if (trangThaiDo === 'DA_HUY') {
          filterConditions.push(`(ISNULL(app.isHuy, 0) = 1 OR ${condTinhTheoHopDongApp})`);
        } else if (trangThaiDo === 'DA_DO') {
          filterConditions.push(`app.cuocDongHoId IS NOT NULL AND ISNULL(app.isHuy, 0) = 0 AND NOT ${condTinhTheoHopDongApp}`);
        } else if (trangThaiDo === 'CHUA_DO') {
          filterConditions.push(normalizedNgay ? 'app.cuocDongHoId IS NULL AND ISNULL(app.isHuy, 0) = 0 AND NOT (ISNULL(app.isQua5h, 0) = 1 AND app.ngayGoc = @ngay AND app.caDoiSoat <> @ngay)' : 'app.cuocDongHoId IS NULL AND ISNULL(app.isHuy, 0) = 0');
        } else if (trangThaiDo === 'THU_APP') {
          filterConditions.push(`((ISNULL(app.isVuotNguongKm, 0) = 0 AND NOT ${condTinhTheoHopDongApp}) OR app.cuocDongHoId IS NULL) AND ISNULL(app.isHuy, 0) = 0`);
        } else if (trangThaiDo === 'THU_DONG_HO') {
          filterConditions.push(`ISNULL(app.isVuotNguongKm, 0) = 1 AND app.cuocDongHoId IS NOT NULL AND NOT ${condTinhTheoHopDongApp} AND ISNULL(app.isHuy, 0) = 0`);
        } else if (trangThaiDo === 'QUA_5H' || trangThaiDo === 'NHAN_TU_CA_TRUOC') {
          filterConditions.push(normalizedNgay ? 'ISNULL(app.isQua5h, 0) = 1 AND app.caDoiSoat = @ngay AND ISNULL(app.isHuy, 0) = 0' : 'ISNULL(app.isQua5h, 0) = 1 AND ISNULL(app.isHuy, 0) = 0');
        } else if (trangThaiDo === 'DA_CHUYEN_DI') {
          filterConditions.push(normalizedNgay ? 'ISNULL(app.isQua5h, 0) = 1 AND app.ngayGoc = @ngay AND app.caDoiSoat <> @ngay' : 'ISNULL(app.isQua5h, 0) = 1 AND app.ngayGoc IS NOT NULL AND app.caDoiSoat <> app.ngayGoc');
        }
      }

      // Điều kiện lọc theo loaiChecker (Checker / Không Checker - Dò theo cả BKS và Số tài thuộc công ty quản lý)
      const viewerCongTyId = auth && !auth.isAdmin ? auth.congTyId : null;
      const condKhongChecker = buildSqlKhongCheckerCondition(
        'COALESCE(app.bienKiemSoat, pt.bienKiemSoat, dh.bienSo)',
        'COALESCE(app.soTai, dh.soHieu, pt.soTai)',
        viewerCongTyId
      );

      if (loaiCheckerFilter && loaiCheckerFilter !== 'ALL') {
        if (loaiCheckerFilter === 'KHONG_CHECKER') {
          filterConditions.push(condKhongChecker);
        } else if (loaiCheckerFilter === 'CHECKER') {
          filterConditions.push(`NOT (${condKhongChecker})`);
        }
      }

      const filterWhereClause = filterConditions.join(' AND ');

      const countSql = `
        SELECT 
          COUNT(*) AS tongCuoc,
          SUM(CASE WHEN ISNULL(app.isHuy, 0) = 0 AND NOT ${condTinhTheoHopDongApp} THEN ISNULL(app.giaApp, 0) ELSE 0 END) AS tongDoanhThu,
          SUM(CASE WHEN ISNULL(app.isHuy, 0) = 0 AND NOT ${condTinhTheoHopDongApp} THEN ISNULL(app.tienKhuyenMai, 0) ELSE 0 END) AS tongTienKhuyenMai,
          SUM(CASE WHEN ISNULL(app.isHuy, 0) = 0 AND app.cuocDongHoId IS NOT NULL AND NOT ${condTinhTheoHopDongApp} AND NOT (ISNULL(app.isQua5h, 0) = 1 ${normalizedNgay ? 'AND app.ngayGoc = @ngay AND app.caDoiSoat <> @ngay' : 'AND app.ngayGoc IS NOT NULL AND app.caDoiSoat <> app.ngayGoc'}) THEN COALESCE(NULLIF(app.doanhThuThucTe, 0), CASE WHEN ISNULL(app.isVuotNguongKm, 0) = 1 THEN app.giaDongHo ELSE app.giaApp END, 0) ELSE 0 END) AS tongDoanhThuThucTe,
          SUM(CASE WHEN ISNULL(app.isHuy, 0) = 0 AND NOT ${condTinhTheoHopDongApp} THEN ISNULL(app.kmApp, 0) ELSE 0 END) AS tongKm,
          COUNT(CASE WHEN app.cuocDongHoId IS NOT NULL AND ISNULL(app.isHuy, 0) = 0 AND NOT ${condTinhTheoHopDongApp} THEN 1 END) AS soCuocKhopDongHo,
          COUNT(CASE WHEN app.cuocDongHoId IS NULL AND ISNULL(app.isHuy, 0) = 0 THEN 1 END) AS soCuocChuaDo,
          COUNT(CASE WHEN ISNULL(app.isHuy, 0) = 1 OR ${condTinhTheoHopDongApp} THEN 1 END) AS soCuocDaHuy,
          COUNT(CASE WHEN ISNULL(app.isVuotNguongKm, 0) = 1 AND app.cuocDongHoId IS NOT NULL AND NOT ${condTinhTheoHopDongApp} AND ISNULL(app.isHuy, 0) = 0 THEN 1 END) AS soCuocVuotNguongKm,
          COUNT(CASE WHEN ((ISNULL(app.isVuotNguongKm, 0) = 0 AND NOT ${condTinhTheoHopDongApp}) OR app.cuocDongHoId IS NULL) AND ISNULL(app.isHuy, 0) = 0 THEN 1 END) AS soCuocTrongNguongKm,
          COUNT(CASE WHEN ISNULL(app.isQua5h, 0) = 1 AND ISNULL(app.isHuy, 0) = 0 ${normalizedNgay ? 'AND app.caDoiSoat = @ngay' : ''} THEN 1 END) AS soCuocQua5h,
          COUNT(CASE WHEN ISNULL(app.isQua5h, 0) = 1 ${normalizedNgay ? 'AND app.ngayGoc = @ngay AND app.caDoiSoat <> @ngay' : 'AND app.ngayGoc IS NOT NULL AND app.caDoiSoat <> app.ngayGoc'} THEN 1 END) AS soCuocDaChuyenDi
        FROM [checker-namthang].[dbo].[duLieuCuocApp] app WITH (NOLOCK)
        LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          ON dh.id = app.cuocDongHoId
        OUTER APPLY (
          SELECT TOP 1 h.id, h.maHopDong, h.isHuy, h.loaiHopDong, h.soTai, h.khuVuc
          FROM (
            SELECT h.id, h.maHopDong, h.isHuy, h.loaiHopDong, h.soTai, h.khuVuc
            FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
            WHERE dh.id IS NOT NULL AND h.cuocDongHoId = dh.id
            UNION ALL
            SELECT h.id, h.maHopDong, h.isHuy, h.loaiHopDong, h.soTai, h.khuVuc
            FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
            WHERE dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong
          ) h
          ORDER BY ISNULL(h.isHuy, 0) ASC, h.id DESC
        ) hd
        WHERE ${baseWhereClause}
      `;
      const countPromise = !isExport ? countReq.query(countSql) : Promise.resolve(null);
      const filterCountPromise = (!isExport && filterWhereClause !== baseWhereClause)
        ? cloneRequest(pool, dataReq).query(`
            SELECT COUNT(*) AS filteredTotal
            FROM [checker-namthang].[dbo].[duLieuCuocApp] app WITH (NOLOCK)
            LEFT JOIN [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
              ON (pt.soTai = app.soTai OR pt.soTai = REPLACE(app.soTai, 'CM', '') OR pt.vehicleCode = app.soTai)
            LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
              ON dh.id = app.cuocDongHoId
            OUTER APPLY (
              SELECT TOP 1 h.id, h.maHopDong, h.isHuy, h.loaiHopDong, h.soTai, h.khuVuc
              FROM (
                SELECT h.id, h.maHopDong, h.isHuy, h.loaiHopDong, h.soTai, h.khuVuc
                FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
                WHERE dh.id IS NOT NULL AND h.cuocDongHoId = dh.id
                UNION ALL
                SELECT h.id, h.maHopDong, h.isHuy, h.loaiHopDong, h.soTai, h.khuVuc
                FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
                WHERE dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong
              ) h
              ORDER BY ISNULL(h.isHuy, 0) ASC, h.id DESC
            ) hd
            WHERE ${filterWhereClause}
          `)
        : Promise.resolve(null);
      const checkerCountPromise = !isExport
        ? cloneRequest(pool, countReq).query(`
            SELECT 
              COUNT(CASE WHEN isKhongChecker = 0 THEN 1 END) AS soCuocChecker,
              COUNT(CASE WHEN isKhongChecker = 1 THEN 1 END) AS soCuocKhongChecker
            FROM (
              SELECT 
                CASE WHEN ${condKhongChecker} THEN 1 ELSE 0 END AS isKhongChecker
              FROM [checker-namthang].[dbo].[duLieuCuocApp] app WITH (NOLOCK)
              LEFT JOIN [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
                ON (pt.soTai = app.soTai OR pt.soTai = REPLACE(app.soTai, 'CM', '') OR pt.vehicleCode = app.soTai)
              LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
                ON dh.id = app.cuocDongHoId
              WHERE ${baseWhereClause}
            ) t
          `)
        : Promise.resolve(null);

      const dataSql = `
        DROP TABLE IF EXISTS #AppShifts;
        SELECT
          lc.soTai,
          REPLACE(ISNULL(lc.soTai, ''), 'CM', '') AS cleanSoTai,
          lc.cleanBks,
          ${sqlNormalizeDriverCode('lc.maTaiXe')} AS maTaiXe,
          lc.hoTenTaiXe,
          lc.trangThaiCa,
          NULLIF(lc.khuVuc, '') AS khuVucCa,
          lc.thoiGianLenCa AS thoiGianBatDau,
          lc.thoiGianTraCa AS thoiGianKetThuc
        INTO #AppShifts
        FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
        WHERE (lc.trangThaiCa IS NULL OR lc.trangThaiCa NOT LIKE N'%xuống%')
          AND lc.thoiGianLenCa <= @endWindow
          AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa >= @startWindow)
        UNION ALL
        SELECT
          COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt2.soTai) AS soTai,
          REPLACE(ISNULL(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt2.soTai), ''), 'CM', '') AS cleanSoTai,
          pt2.cleanBks,
          ${sqlNormalizeDriverCode('nk.maTaiXe')} AS maTaiXe,
          COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen) AS hoTenTaiXe,
          nk.loaiHoatDong AS trangThaiCa,
          NULLIF(nk.khuVuc, '') AS khuVucCa,
          nk.thoiGianBatDau,
          nk.thoiGianKetThuc
        FROM [qlpt-namthang].[dbo].[phuongTien] pt2 WITH (NOLOCK)
        INNER JOIN [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK) ON nk.phuongTienId = pt2.id
        LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv WITH (NOLOCK)
          ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt WITH (NOLOCK)
          ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
          AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt WITH (NOLOCK) ON nk.taiXeId = dt.id
        WHERE nk.ngayXoa IS NULL
          AND (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)
          AND nk.thoiGianBatDau <= @endWindow
          AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc >= @startWindow);
        CREATE INDEX IX_AppSh_SoTai ON #AppShifts(soTai, thoiGianBatDau DESC);
        CREATE INDEX IX_AppSh_CleanSh ON #AppShifts(cleanSoTai, thoiGianBatDau DESC);
        CREATE INDEX IX_AppSh_Bks ON #AppShifts(cleanBks, thoiGianBatDau DESC);

        SELECT 
          app.id,
          app.id AS ID,
          ISNULL(app.isHuy, 0) AS isHuy,
          app.lyDoHuy,
          app.maCuocApp,
          app.thoiGianLenXe,
          app.thoiGianXuongXe,
          app.thoiGianDatXe,
          app.dienThoaiKh,
          app.hoTenKh,
          app.trangThai,
          app.kmApp,
          app.dienThoaiTaiXe,
          app.soTai,
          COALESCE(app.bienKiemSoat, pt.bienKiemSoat, dh.bienSo) AS bienKiemSoat,
          app.giaApp,
          CASE WHEN ${condTinhTheoHopDongApp} THEN 0 ELSE ISNULL(app.tienKhuyenMai, 0) END AS tienKhuyenMai,
          ISNULL(app.tienKhuyenMai, 0) AS tienKhuyenMaiGoc,
          app.diaDiem,
          app.diaDiemDon,
          app.diaDiemTra,
          app.loaiDichVu,
          app.doiTac,
          COALESCE(ca_active.khuVucCa, app.khuVuc) AS khuVuc,
          app.caDoiSoat,
          app.isQua5h,
          app.ngayGoc,
          app.thoiGianChuyenQua5h,
          app.cuocDongHoId,
          CASE WHEN ${condTinhTheoHopDongApp} THEN 1 ELSE 0 END AS isTinhTheoHopDong,
          CASE WHEN ${condTinhTheoHopDongApp} THEN COALESCE(dh.maHopDong, hd.maHopDong) ELSE NULL END AS maHopDong,
          CASE 
            WHEN ISNULL(app.isHuy, 0) = 1 THEN N'Đã hủy'
            WHEN ${condTinhTheoHopDongApp} THEN N'Hủy do có đăng ký hợp đồng'
            WHEN app.cuocDongHoId IS NOT NULL AND dh.id IS NOT NULL THEN N'Đã dò được'
            ELSE N'Chưa dò được'
          END AS trangThaiDo,
          CASE 
            WHEN ISNULL(app.isHuy, 0) = 1 
              OR app.cuocDongHoId IS NULL 
              OR dh.id IS NULL
              OR ${condTinhTheoHopDongApp}
              OR ${normalizedNgay ? '(ISNULL(app.isQua5h, 0) = 1 AND app.ngayGoc = @ngay AND app.caDoiSoat <> @ngay)' : '(ISNULL(app.isQua5h, 0) = 1 AND app.caDoiSoat <> app.ngayGoc AND app.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE COALESCE(app.kmThucTe, dh.kmCoKhach, 0)
          END AS kmThucTe,
          CASE 
            WHEN ISNULL(app.isHuy, 0) = 1 
              OR app.cuocDongHoId IS NULL 
              OR dh.id IS NULL
              OR ${condTinhTheoHopDongApp}
              OR ${normalizedNgay ? '(ISNULL(app.isQua5h, 0) = 1 AND app.ngayGoc = @ngay AND app.caDoiSoat <> @ngay)' : '(ISNULL(app.isQua5h, 0) = 1 AND app.caDoiSoat <> app.ngayGoc AND app.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE COALESCE(app.giaDongHo, dh.thanhTien, 0)
          END AS giaDongHo,
          CASE 
            WHEN ISNULL(app.isHuy, 0) = 1 
              OR app.cuocDongHoId IS NULL 
              OR dh.id IS NULL
              OR ${condTinhTheoHopDongApp}
              OR ${normalizedNgay ? '(ISNULL(app.isQua5h, 0) = 1 AND app.ngayGoc = @ngay AND app.caDoiSoat <> @ngay)' : '(ISNULL(app.isQua5h, 0) = 1 AND app.caDoiSoat <> app.ngayGoc AND app.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE COALESCE(app.chenhLechKm, 0)
          END AS chenhLechKm,
          CASE 
            WHEN ISNULL(app.isHuy, 0) = 1 
              OR app.cuocDongHoId IS NULL 
              OR dh.id IS NULL
              OR ${condTinhTheoHopDongApp}
              OR ${normalizedNgay ? '(ISNULL(app.isQua5h, 0) = 1 AND app.ngayGoc = @ngay AND app.caDoiSoat <> @ngay)' : '(ISNULL(app.isQua5h, 0) = 1 AND app.caDoiSoat <> app.ngayGoc AND app.ngayGoc IS NOT NULL)'}
            THEN NULL
            ELSE app.chenhLechChoPhep
          END AS chenhLechChoPhep,
          CASE 
            WHEN ISNULL(app.isHuy, 0) = 1 
              OR app.cuocDongHoId IS NULL 
              OR dh.id IS NULL
              OR ${condTinhTheoHopDongApp}
              OR ${normalizedNgay ? '(ISNULL(app.isQua5h, 0) = 1 AND app.ngayGoc = @ngay AND app.caDoiSoat <> @ngay)' : '(ISNULL(app.isQua5h, 0) = 1 AND app.caDoiSoat <> app.ngayGoc AND app.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE ISNULL(app.isVuotNguongKm, 0)
          END AS isVuotNguongKm,
          CASE 
            WHEN ISNULL(app.isHuy, 0) = 1 
              OR app.cuocDongHoId IS NULL 
              OR dh.id IS NULL
              OR ${condTinhTheoHopDongApp}
              OR ${normalizedNgay ? '(ISNULL(app.isQua5h, 0) = 1 AND app.ngayGoc = @ngay AND app.caDoiSoat <> @ngay)' : '(ISNULL(app.isQua5h, 0) = 1 AND app.caDoiSoat <> app.ngayGoc AND app.ngayGoc IS NOT NULL)'}
            THEN 0 
            ELSE COALESCE(NULLIF(app.doanhThuThucTe, 0), CASE WHEN ISNULL(app.isVuotNguongKm, 0) = 1 THEN COALESCE(app.giaDongHo, dh.thanhTien) ELSE app.giaApp END, 0) 
          END AS doanhThuThucTe,
          app.isManualMatch,
          ca_active.maTaiXe,
          ca_active.hoTenTaiXe,
          ca_active.trangThaiCa
        FROM [checker-namthang].[dbo].[duLieuCuocApp] app WITH (NOLOCK)
        OUTER APPLY (
          SELECT TOP 1 p.bienKiemSoat
          FROM [qlpt-namthang].[dbo].[phuongTien] p WITH (NOLOCK)
          WHERE p.soTai = app.soTai OR p.soTai = REPLACE(app.soTai, 'CM', '') OR p.vehicleCode = app.soTai
        ) pt
        LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          ON dh.id = app.cuocDongHoId
        OUTER APPLY (
          SELECT TOP 1 h.id, h.maHopDong, h.isHuy, h.loaiHopDong, h.soTai, h.khuVuc
          FROM (
            SELECT h.id, h.maHopDong, h.isHuy, h.loaiHopDong, h.soTai, h.khuVuc
            FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
            WHERE dh.id IS NOT NULL AND h.cuocDongHoId = dh.id
            UNION ALL
            SELECT h.id, h.maHopDong, h.isHuy, h.loaiHopDong, h.soTai, h.khuVuc
            FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
            WHERE dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong
          ) h
          ORDER BY ISNULL(h.isHuy, 0) ASC, h.id DESC
        ) hd
        OUTER APPLY (
          SELECT TOP 1
            s.maTaiXe,
            s.hoTenTaiXe,
            s.trangThaiCa,
            s.khuVucCa
          FROM #AppShifts s
          WHERE (
            (app.soTai IS NOT NULL AND (s.soTai = app.soTai OR s.cleanSoTai = REPLACE(app.soTai, 'CM', '')))
            OR (s.cleanBks <> '' AND s.cleanBks = REPLACE(REPLACE(REPLACE(ISNULL(COALESCE(app.bienKiemSoat, pt.bienKiemSoat, dh.bienSo), ''), '-', ''), '.', ''), ' ', ''))
          )
          AND s.thoiGianBatDau <= COALESCE(app.thoiGianLenXe, app.thoiGianDatXe)
          AND (s.thoiGianKetThuc IS NULL OR s.thoiGianKetThuc >= COALESCE(app.thoiGianLenXe, app.thoiGianDatXe))
          ORDER BY s.thoiGianBatDau DESC
        ) ca_active
        WHERE ${filterWhereClause}
        ORDER BY ${buildSqlOrderBy({
          maCuocApp: { expr: 'app.maCuocApp', kind: 'text' },
          trangThaiDo: { expr: 'CASE WHEN ISNULL(app.isHuy, 0) = 1 THEN -1 WHEN app.cuocDongHoId IS NOT NULL AND dh.id IS NOT NULL THEN 1 ELSE 0 END', kind: 'num' },
          loaiChecker: { expr: 'ca_active.hoTenTaiXe', kind: 'text' },
          thoiGianLenXe: { expr: 'COALESCE(app.thoiGianLenXe, app.thoiGianDatXe)', kind: 'date' },
          soTai: { expr: 'app.soTai', kind: 'text' },
          bienKiemSoat: { expr: 'COALESCE(app.bienKiemSoat, pt.bienKiemSoat, dh.bienSo)', kind: 'text' },
          khuVuc: { expr: 'COALESCE(ca_active.khuVucCa, app.khuVuc)', kind: 'text' },
          hoTenKh: { expr: 'app.hoTenKh', kind: 'text' },
          dienThoaiTaiXe: { expr: 'app.dienThoaiTaiXe', kind: 'text' },
          diaDiemDon: { expr: 'app.diaDiemDon', kind: 'text' },
          diaDiemTra: { expr: 'app.diaDiemTra', kind: 'text' },
          loaiDichVu: { expr: 'app.loaiDichVu', kind: 'text' },
          kmApp: { expr: 'ISNULL(app.kmApp, 0)', kind: 'num' },
          kmThucTe: { expr: 'COALESCE(app.kmThucTe, dh.kmCoKhach, 0)', kind: 'num' },
          giaDongHo: { expr: 'ISNULL(dh.thanhTien, 0)', kind: 'num' },
          chenhLechKm: { expr: 'ABS(COALESCE(app.kmThucTe, dh.kmCoKhach, 0) - ISNULL(app.kmApp, 0))', kind: 'num' },
          chenhLechChoPhep: { expr: 'CAST(app.chenhLechChoPhep AS NVARCHAR(50))', kind: 'text' },
          giaApp: { expr: 'ISNULL(app.giaApp, 0)', kind: 'num' },
          tienKhuyenMai: { expr: 'ISNULL(app.tienKhuyenMai, 0)', kind: 'num' },
          trangThaiThu: { expr: 'app.loaiThuApDung', kind: 'text' },
          giamTru: { expr: 'CASE WHEN ISNULL(dh.thanhTien, 0) > ISNULL(app.giaApp, 0) THEN ISNULL(dh.thanhTien, 0) - ISNULL(app.giaApp, 0) ELSE 0 END', kind: 'num' },
          truyThu: { expr: 'CASE WHEN ISNULL(app.giaApp, 0) > ISNULL(dh.thanhTien, 0) THEN ISNULL(app.giaApp, 0) - ISNULL(dh.thanhTien, 0) ELSE 0 END', kind: 'num' },
          doanhThuThucTe: { expr: 'COALESCE(app.doanhThuThucTe, app.giaApp, 0)', kind: 'num' },
        }, 'app.thoiGianLenXe DESC, app.id DESC', 'app.id DESC')}
        OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;

        DROP TABLE IF EXISTS #AppShifts;
      `;
      const [countRes, filterCountRes, checkerCountRes, dataRes, khongCheckerSet] = await Promise.all([
        countPromise,
        filterCountPromise,
        checkerCountPromise,
        dataReq.query(dataSql),
        getKhongCheckerSet(pool, viewerCongTyId, normalizedNgay),
      ]);

      const countRow = countRes?.recordset?.[0] || {};
      const checkerCounts = checkerCountRes?.recordset?.[0] || {};
      let total = countRow.tongCuoc || 0;
      if (!isExport && filterCountRes) {
        total = filterCountRes.recordset?.[0]?.filteredTotal || 0;
      }
      if (isExport) {
        total = dataRes.recordset.length;
      }

      const stats = {
        tongCuoc: countRow.tongCuoc || 0,
        tongDoanhThu: countRow.tongDoanhThu || 0,
        tongTienKhuyenMai: countRow.tongTienKhuyenMai || 0,
        tongVeVi: 0,
        tongDoanhThuThucTe: countRow.tongDoanhThuThucTe || 0,
        tongTruTien: 0,
        tongKmCoKhach: countRow.tongKm || 0,
        soCuocKhopDongHo: countRow.soCuocKhopDongHo || 0,
        soCuocChuaDo: countRow.soCuocChuaDo || 0,
        soCuocDaHuy: countRow.soCuocDaHuy || 0,
        soCuocVuotNguongKm: countRow.soCuocVuotNguongKm || 0,
        soCuocTrongNguongKm: countRow.soCuocTrongNguongKm || 0,
        soCuocQua5h: countRow.soCuocQua5h || 0,
        soCuocAppQua5h: countRow.soCuocQua5h || 0,
        soCuocDaChuyenDi: countRow.soCuocDaChuyenDi || 0,
        soCuocAppDaChuyenDi: countRow.soCuocDaChuyenDi || 0,
        soCuocChecker: checkerCounts.soCuocChecker || 0,
        soCuocKhongChecker: checkerCounts.soCuocKhongChecker || 0,
      };
      const mappedData = dataRes.recordset.map((r: any) => {
        const isKhaiBaoKhongChecker = isVehicleKhongChecker(
          khongCheckerSet,
          r.bienKiemSoat,
          r.soTai,
          viewerCongTyId
        );
        const loaiChecker = isKhaiBaoKhongChecker ? 'Không Checker' : 'Checker';
        const loaiHinhChecker = isKhaiBaoKhongChecker ? 'KHÔNG CHECKER' : 'CHECKER';
        return {
          ...r,
          loaiChecker,
          loaiHinhChecker,
        };
      });

      const finalData = mappedData;

      return {
        success: true,
        tab,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
        data: finalData,
        stats,
        khuVucs: allowedKhuVucs || ['Cà Mau', 'Rạch Giá', 'Phú Quốc', 'Vĩnh Long', 'Cần Thơ', 'Bạc Liêu', 'Hậu Giang', 'Sóc Trăng', 'An Giang'],
      };
    }

    // ============================================================
    // 4. TAB: CUỐC XE VNPAY (CHI TIẾT VNPAY & ĐỐI SOÁT ĐỒNG HỒ)
    // ============================================================
    if (tab === 'cuoc-xe-vnpay') {
      const conditions: string[] = ['1=1'];

      if (allowedKhuVucs && allowedKhuVucs.length > 0) {
        const pList = allowedKhuVucs.map((kv, i) => {
          const p = `authKv_${i}`;
          countReq.input(p, sql.NVarChar, `%${kv}%`);
          dataReq.input(p, sql.NVarChar, `%${kv}%`);
          return `(${buildRegionCondition(kv, p).replace(/\bsoHieu\b/g, 'vnp.soTai').replace(/\bbienSo\b/g, 'vnp.bienKiemSoat').replace(/\bdiemDau\b/g, 'vnp.diemDon').replace(/\bdiemCuoi\b/g, 'vnp.diemTra')} OR vnp.khuVuc LIKE @${p})`;
        });
        const kvCondition = `(${pList.join(' OR ')})`;
        conditions.push(kvCondition);
      }

      if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
        conditions.push(`(${buildRegionCondition(requestedKhuVuc, 'khuVuc').replace(/\bsoHieu\b/g, 'vnp.soTai').replace(/\bbienSo\b/g, 'vnp.bienKiemSoat').replace(/\bdiemDau\b/g, 'vnp.diemDon').replace(/\bdiemCuoi\b/g, 'vnp.diemTra')} OR vnp.khuVuc LIKE @khuVuc)`);
        countReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
        dataReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
      }

      if (search) {
        const cleanSearch = search.replace(/[-.\s]/g, '');
        conditions.push(`(
          CAST(vnp.id AS NVARCHAR(20)) LIKE @search OR
          CONCAT('#', vnp.id) LIKE @search OR
          vnp.maGiaoDich LIKE @search OR
          vnp.idHeThong LIKE @search OR
          vnp.soTai LIKE @search OR
          vnp.bienKiemSoat LIKE @search OR
          vnp.cleanBks LIKE @cleanSearch OR
          vnp.maNhanVien LIKE @search OR
          vnp.maLaiXe LIKE @search OR
          vnp.hoTen LIKE @search
        )`);
        countReq.input('search', sql.NVarChar, `%${search}%`);
        dataReq.input('search', sql.NVarChar, `%${search}%`);
        countReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
        dataReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
      }

      if (normalizedNgay) {
        conditions.push(`(
          vnp.caDoiSoat = @ngay OR 
          (vnp.ngayGoc = @ngay AND ISNULL(vnp.isQua5h, 0) = 1) OR
          (vnp.caDoiSoat IS NULL AND ISNULL(vnp.isQua5h, 0) = 0 AND COALESCE(vnp.thoiGianPhatSinh, vnp.thoiGianGiaoDich) >= @startWindow AND COALESCE(vnp.thoiGianPhatSinh, vnp.thoiGianGiaoDich) < @endWindow)
        )`);
        countReq.input('ngay', sql.VarChar(20), normalizedNgay);
        dataReq.input('ngay', sql.VarChar(20), normalizedNgay);
        countReq.input('startWindow', sql.DateTime, startWindow);
        dataReq.input('startWindow', sql.DateTime, startWindow);
        countReq.input('endWindow', sql.DateTime, endWindow);
        dataReq.input('endWindow', sql.DateTime, endWindow);
      } else {
        if (startWindow) {
          conditions.push('COALESCE(vnp.thoiGianPhatSinh, vnp.thoiGianGiaoDich) >= @startWindow');
          countReq.input('startWindow', sql.DateTime, startWindow);
          dataReq.input('startWindow', sql.DateTime, startWindow);
        }
        if (endWindow) {
          conditions.push('COALESCE(vnp.thoiGianPhatSinh, vnp.thoiGianGiaoDich) < @endWindow');
          countReq.input('endWindow', sql.DateTime, endWindow);
          dataReq.input('endWindow', sql.DateTime, endWindow);
        }
      }

      // Điều kiện cơ sở cho thống kê toàn ca
      const baseConditions = [...conditions];
      const baseWhereClause = baseConditions.join(' AND ');

      // Điều kiện lọc theo trangThaiDo
      const filterConditions = [...conditions];
      if (trangThaiDo && trangThaiDo !== 'ALL') {
        if (trangThaiDo === 'DA_HUY') {
          filterConditions.push('ISNULL(vnp.isHuy, 0) = 1');
        } else if (trangThaiDo === 'DA_DO') {
          filterConditions.push('vnp.cuocDongHoId IS NOT NULL AND ISNULL(vnp.isHuy, 0) = 0');
        } else if (trangThaiDo === 'CHUA_DO') {
          filterConditions.push(normalizedNgay ? 'vnp.cuocDongHoId IS NULL AND ISNULL(vnp.isHuy, 0) = 0 AND NOT (ISNULL(vnp.isQua5h, 0) = 1 AND vnp.ngayGoc = @ngay AND vnp.caDoiSoat <> @ngay)' : 'vnp.cuocDongHoId IS NULL AND ISNULL(vnp.isHuy, 0) = 0');
        } else if (trangThaiDo === 'THU_APP') {
          filterConditions.push('(ISNULL(vnp.isVuotNguongKm, 0) = 0 OR vnp.cuocDongHoId IS NULL) AND ISNULL(vnp.isHuy, 0) = 0');
        } else if (trangThaiDo === 'THU_DONG_HO') {
          filterConditions.push('(ISNULL(vnp.isVuotNguongKm, 0) = 1 AND vnp.cuocDongHoId IS NOT NULL) AND ISNULL(vnp.isHuy, 0) = 0');
        } else if (trangThaiDo === 'QUA_5H' || trangThaiDo === 'NHAN_TU_CA_TRUOC') {
          filterConditions.push(normalizedNgay ? 'ISNULL(vnp.isQua5h, 0) = 1 AND vnp.caDoiSoat = @ngay AND ISNULL(vnp.isHuy, 0) = 0' : 'ISNULL(vnp.isQua5h, 0) = 1 AND ISNULL(vnp.isHuy, 0) = 0');
        } else if (trangThaiDo === 'DA_CHUYEN_DI') {
          filterConditions.push(normalizedNgay ? 'ISNULL(vnp.isQua5h, 0) = 1 AND vnp.ngayGoc = @ngay AND vnp.caDoiSoat <> @ngay' : 'ISNULL(vnp.isQua5h, 0) = 1 AND vnp.ngayGoc IS NOT NULL AND vnp.caDoiSoat <> vnp.ngayGoc');
        }
      }

      // Điều kiện lọc theo loaiChecker (Checker / Không Checker - Dò theo cả BKS và Số tài thuộc công ty quản lý)
      const viewerCongTyId = auth && !auth.isAdmin ? auth.congTyId : null;
      const condKhongChecker = buildSqlKhongCheckerCondition(
        'COALESCE(vnp.bienKiemSoat, pt.bienKiemSoat, dh.bienSo)',
        'COALESCE(vnp.soTai, dh.soHieu)',
        viewerCongTyId
      );

      if (loaiCheckerFilter && loaiCheckerFilter !== 'ALL') {
        if (loaiCheckerFilter === 'KHONG_CHECKER') {
          filterConditions.push(condKhongChecker);
        } else if (loaiCheckerFilter === 'CHECKER') {
          filterConditions.push(`NOT (${condKhongChecker})`);
        }
      }

      const filterWhereClause = filterConditions.join(' AND ');

      const countSql = `
        SELECT 
          COUNT(*) AS tongCuoc,
          SUM(CASE WHEN ISNULL(vnp.isHuy, 0) = 0 THEN ISNULL(vnp.veViVnpay, ISNULL(vnp.doanhThuVnpay, 0)) ELSE 0 END) AS tongDoanhThu,
          SUM(CASE WHEN ISNULL(vnp.isHuy, 0) = 0 AND vnp.cuocDongHoId IS NOT NULL AND NOT (ISNULL(vnp.isQua5h, 0) = 1 ${normalizedNgay ? 'AND vnp.ngayGoc = @ngay AND vnp.caDoiSoat <> @ngay' : 'AND vnp.ngayGoc IS NOT NULL AND vnp.caDoiSoat <> vnp.ngayGoc'}) THEN COALESCE(NULLIF(vnp.doanhThuThucTe, 0), CASE WHEN ISNULL(vnp.isVuotNguongKm, 0) = 1 THEN vnp.giaDongHo ELSE COALESCE(vnp.veViVnpay, vnp.doanhThuVnpay) END, 0) ELSE 0 END) AS tongDoanhThuThucTe,
          SUM(CASE WHEN ISNULL(vnp.isHuy, 0) = 0 THEN ISNULL(vnp.kmVnpay, 0) ELSE 0 END) AS tongKm,
          COUNT(CASE WHEN vnp.cuocDongHoId IS NOT NULL AND ISNULL(vnp.isHuy, 0) = 0 THEN 1 END) AS soCuocKhopDongHo,
          COUNT(CASE WHEN vnp.cuocDongHoId IS NULL AND ISNULL(vnp.isHuy, 0) = 0 THEN 1 END) AS soCuocChuaDo,
          COUNT(CASE WHEN ISNULL(vnp.isHuy, 0) = 1 THEN 1 END) AS soCuocDaHuy,
          COUNT(CASE WHEN ISNULL(vnp.isVuotNguongKm, 0) = 1 AND vnp.cuocDongHoId IS NOT NULL AND ISNULL(vnp.isHuy, 0) = 0 THEN 1 END) AS soCuocVuotNguongKm,
          COUNT(CASE WHEN (ISNULL(vnp.isVuotNguongKm, 0) = 0 OR vnp.cuocDongHoId IS NULL) AND ISNULL(vnp.isHuy, 0) = 0 THEN 1 END) AS soCuocTrongNguongKm,
          COUNT(CASE WHEN ISNULL(vnp.isQua5h, 0) = 1 AND ISNULL(vnp.isHuy, 0) = 0 ${normalizedNgay ? 'AND vnp.caDoiSoat = @ngay' : ''} THEN 1 END) AS soCuocQua5h,
          COUNT(CASE WHEN ISNULL(vnp.isQua5h, 0) = 1 ${normalizedNgay ? 'AND vnp.ngayGoc = @ngay AND vnp.caDoiSoat <> @ngay' : 'AND vnp.ngayGoc IS NOT NULL AND vnp.caDoiSoat <> vnp.ngayGoc'} THEN 1 END) AS soCuocDaChuyenDi,
          SUM(CASE WHEN vnp.cuocDongHoId IS NOT NULL AND ISNULL(vnp.isHuy, 0) = 0 AND NOT (ISNULL(vnp.isQua5h, 0) = 1 ${normalizedNgay ? 'AND vnp.ngayGoc = @ngay AND vnp.caDoiSoat <> @ngay' : 'AND vnp.ngayGoc IS NOT NULL AND vnp.caDoiSoat <> vnp.ngayGoc'}) THEN ISNULL(vnp.veViVnpay, ISNULL(vnp.doanhThuVnpay, 0)) ELSE 0 END) AS tongVeViVnpayApDung
        FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp WITH (NOLOCK)
        WHERE ${baseWhereClause}
      `;
      const countPromise = !isExport ? countReq.query(countSql) : Promise.resolve(null);
      const filterCountPromise = (!isExport && filterWhereClause !== baseWhereClause)
        ? cloneRequest(pool, dataReq).query(`
            SELECT COUNT(*) AS filteredTotal
            FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp WITH (NOLOCK)
            OUTER APPLY (
              SELECT TOP 1 pt.bienKiemSoat
              FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
              WHERE pt.soTai = vnp.soTai OR pt.soTai = REPLACE(vnp.soTai, 'CM', '') OR pt.vehicleCode = vnp.soTai
            ) pt
            LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
              ON dh.id = vnp.cuocDongHoId
            WHERE ${filterWhereClause}
          `)
        : Promise.resolve(null);
      const checkerCountPromise = !isExport
        ? cloneRequest(pool, countReq).query(`
            SELECT 
              COUNT(CASE WHEN isKhongChecker = 0 THEN 1 END) AS soCuocChecker,
              COUNT(CASE WHEN isKhongChecker = 1 THEN 1 END) AS soCuocKhongChecker
            FROM (
              SELECT 
                CASE WHEN ${condKhongChecker} THEN 1 ELSE 0 END AS isKhongChecker
              FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp WITH (NOLOCK)
              LEFT JOIN [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
                ON (pt.soTai = vnp.soTai OR pt.soTai = REPLACE(vnp.soTai, 'CM', '') OR pt.vehicleCode = vnp.soTai)
              LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
                ON dh.id = vnp.cuocDongHoId
              WHERE ${baseWhereClause}
            ) t
          `)
        : Promise.resolve(null);

      const dataSql = `
        SET NOCOUNT ON;
        SELECT
          lc.cleanBks,
          lc.soTai,
          REPLACE(ISNULL(lc.soTai, ''), 'CM', '') AS cleanSoTai,
          ${sqlNormalizeDriverCode('lc.maTaiXe')} AS maTaiXe,
          lc.hoTenTaiXe,
          lc.trangThaiCa,
          NULLIF(lc.khuVuc, '') AS khuVucCa,
          lc.thoiGianLenCa AS shiftStart,
          lc.thoiGianTraCa AS shiftEnd
        INTO #VnpShifts
        FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
        WHERE (lc.trangThaiCa IS NULL OR lc.trangThaiCa NOT LIKE N'%xuống%')
          ${startWindow ? 'AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa >= @startWindow)' : ''}
          ${endWindow ? 'AND lc.thoiGianLenCa <= @endWindow' : ''}
        UNION ALL
        SELECT
          pt2.cleanBks,
          COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt2.soTai) AS soTai,
          REPLACE(ISNULL(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt2.soTai), ''), 'CM', '') AS cleanSoTai,
          ${sqlNormalizeDriverCode('nk.maTaiXe')} AS maTaiXe,
          COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen) AS hoTenTaiXe,
          nk.loaiHoatDong AS trangThaiCa,
          NULLIF(nk.khuVuc, '') AS khuVucCa,
          nk.thoiGianBatDau AS shiftStart,
          nk.thoiGianKetThuc AS shiftEnd
        FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK)
        INNER JOIN [qlpt-namthang].[dbo].[phuongTien] pt2 WITH (NOLOCK) ON nk.phuongTienId = pt2.id
        LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv WITH (NOLOCK)
          ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt WITH (NOLOCK)
          ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
          AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt WITH (NOLOCK) ON nk.taiXeId = dt.id
        WHERE nk.ngayXoa IS NULL
          AND (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)
          ${startWindow ? 'AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc >= @startWindow)' : ''}
          ${endWindow ? 'AND nk.thoiGianBatDau <= @endWindow' : ''};

        CREATE INDEX IX_VnpShifts_Bks ON #VnpShifts(cleanBks, shiftStart DESC);
        CREATE INDEX IX_VnpShifts_SoTai ON #VnpShifts(soTai, shiftStart DESC);

        SELECT 
          vnp.id,
          vnp.id AS ID,
          ISNULL(vnp.isHuy, 0) AS isHuy,
          vnp.lyDoHuy,
          vnp.idDoiTac,
          vnp.idCongTy,
          vnp.idHeThong,
          vnp.maGiaoDich,
          COALESCE(vnp.thoiGianPhatSinh, vnp.thoiGianGiaoDich) AS thoiGianPhatSinh,
          COALESCE(vnp.thoiGianPhatSinh, vnp.thoiGianGiaoDich) AS thoiGianGiaoDich,
          vnp.dienThoaiKh,
          vnp.tenKhachHang,
          vnp.kmVnpay,
          COALESCE(vnp.veViVnpay, vnp.doanhThuVnpay, 0) AS tienCuoc,
          COALESCE(vnp.veViVnpay, vnp.doanhThuVnpay, 0) AS veViVnpay,
          COALESCE(vnp.veViVnpay, vnp.doanhThuVnpay, 0) AS doanhThu,
          CASE 
            WHEN ISNULL(vnp.isHuy, 0) = 1
              OR vnp.cuocDongHoId IS NULL
              OR dh.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(vnp.isQua5h, 0) = 1 AND vnp.ngayGoc = @ngay AND vnp.caDoiSoat <> @ngay)' : '(ISNULL(vnp.isQua5h, 0) = 1 AND vnp.caDoiSoat <> vnp.ngayGoc AND vnp.ngayGoc IS NOT NULL)'}
            THEN 0 
            ELSE COALESCE(vnp.veViVnpay, vnp.doanhThuVnpay, 0) 
          END AS tienVeViVnpayApDung,
          vnp.hinhThucThanhToan,
          vnp.trangThaiThanhToan,
          vnp.dienThoaiLaiXe,
          ${sqlNormalizeDriverCode('vnp.maLaiXe')} AS maLaiXe,
          vnp.soTai,
          COALESCE(vnp.bienKiemSoat, pt.bienKiemSoat, dh.bienSo) AS bienKiemSoat,
          vnp.trangThaiChuyenDi,
          vnp.diemDon,
          vnp.diemTra,
          vnp.dichVu,
          COALESCE(ca_active.khuVucCa, vnp.khuVuc) AS khuVuc,
          vnp.caDoiSoat,
          vnp.isQua5h,
          vnp.ngayGoc,
          vnp.thoiGianChuyenQua5h,
          vnp.cuocDongHoId,
          CASE 
            WHEN ISNULL(vnp.isHuy, 0) = 1 
              OR vnp.cuocDongHoId IS NULL 
              OR dh.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(vnp.isQua5h, 0) = 1 AND vnp.ngayGoc = @ngay AND vnp.caDoiSoat <> @ngay)' : '(ISNULL(vnp.isQua5h, 0) = 1 AND vnp.caDoiSoat <> vnp.ngayGoc AND vnp.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE COALESCE(vnp.kmThucTe, dh.kmCoKhach, 0)
          END AS kmThucTe,
          CASE 
            WHEN ISNULL(vnp.isHuy, 0) = 1 
              OR vnp.cuocDongHoId IS NULL 
              OR dh.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(vnp.isQua5h, 0) = 1 AND vnp.ngayGoc = @ngay AND vnp.caDoiSoat <> @ngay)' : '(ISNULL(vnp.isQua5h, 0) = 1 AND vnp.caDoiSoat <> vnp.ngayGoc AND vnp.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE COALESCE(vnp.giaDongHo, dh.thanhTien, 0)
          END AS giaDongHo,
          CASE 
            WHEN ISNULL(vnp.isHuy, 0) = 1 
              OR vnp.cuocDongHoId IS NULL 
              OR dh.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(vnp.isQua5h, 0) = 1 AND vnp.ngayGoc = @ngay AND vnp.caDoiSoat <> @ngay)' : '(ISNULL(vnp.isQua5h, 0) = 1 AND vnp.caDoiSoat <> vnp.ngayGoc AND vnp.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE COALESCE(vnp.chenhLechKm, 0)
          END AS chenhLechKm,
          CASE 
            WHEN ISNULL(vnp.isHuy, 0) = 1 
              OR vnp.cuocDongHoId IS NULL 
              OR dh.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(vnp.isQua5h, 0) = 1 AND vnp.ngayGoc = @ngay AND vnp.caDoiSoat <> @ngay)' : '(ISNULL(vnp.isQua5h, 0) = 1 AND vnp.caDoiSoat <> vnp.ngayGoc AND vnp.ngayGoc IS NOT NULL)'}
            THEN NULL
            ELSE vnp.chenhLechChoPhep
          END AS chenhLechChoPhep,
          CASE 
            WHEN ISNULL(vnp.isHuy, 0) = 1 
              OR vnp.cuocDongHoId IS NULL 
              OR dh.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(vnp.isQua5h, 0) = 1 AND vnp.ngayGoc = @ngay AND vnp.caDoiSoat <> @ngay)' : '(ISNULL(vnp.isQua5h, 0) = 1 AND vnp.caDoiSoat <> vnp.ngayGoc AND vnp.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE ISNULL(vnp.isVuotNguongKm, 0)
          END AS isVuotNguongKm,
          CASE 
            WHEN ISNULL(vnp.isHuy, 0) = 1 
              OR vnp.cuocDongHoId IS NULL 
              OR dh.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(vnp.isQua5h, 0) = 1 AND vnp.ngayGoc = @ngay AND vnp.caDoiSoat <> @ngay)' : '(ISNULL(vnp.isQua5h, 0) = 1 AND vnp.caDoiSoat <> vnp.ngayGoc AND vnp.ngayGoc IS NOT NULL)'}
            THEN 0 
            ELSE COALESCE(NULLIF(vnp.doanhThuThucTe, 0), CASE WHEN ISNULL(vnp.isVuotNguongKm, 0) = 1 THEN COALESCE(vnp.giaDongHo, dh.thanhTien) ELSE COALESCE(vnp.veViVnpay, vnp.doanhThuVnpay) END, 0) 
          END AS doanhThuThucTe,
          vnp.isManualMatch,
          ca_active.maTaiXe,
          ca_active.hoTenTaiXe,
          ca_active.trangThaiCa
        FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp WITH (NOLOCK)
        OUTER APPLY (
          SELECT TOP 1 pt.bienKiemSoat
          FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
          WHERE pt.soTai = vnp.soTai OR pt.soTai = REPLACE(vnp.soTai, 'CM', '') OR pt.vehicleCode = vnp.soTai
        ) pt
        LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          ON dh.id = vnp.cuocDongHoId
        OUTER APPLY (
          SELECT TOP 1
            s.maTaiXe,
            s.hoTenTaiXe,
            s.trangThaiCa,
            s.khuVucCa
          FROM #VnpShifts s
          WHERE (
            (s.cleanBks <> '' AND s.cleanBks = REPLACE(REPLACE(REPLACE(COALESCE(vnp.bienKiemSoat, pt.bienKiemSoat, dh.bienSo), '-', ''), '.', ''), ' ', ''))
            OR (s.soTai IS NOT NULL AND vnp.soTai IS NOT NULL AND (s.soTai = vnp.soTai OR s.soTai = REPLACE(vnp.soTai, 'CM', '') OR s.cleanSoTai = vnp.soTai))
          )
          AND s.shiftStart <= COALESCE(vnp.thoiGianPhatSinh, vnp.thoiGianGiaoDich)
          AND (s.shiftEnd IS NULL OR s.shiftEnd >= COALESCE(vnp.thoiGianPhatSinh, vnp.thoiGianGiaoDich))
          ORDER BY s.shiftStart DESC
        ) ca_active
        WHERE ${filterWhereClause}
        ORDER BY ${buildSqlOrderBy({
          maGiaoDich: { expr: 'vnp.maGiaoDich', kind: 'text' },
          trangThaiDo: { expr: 'CASE WHEN ISNULL(vnp.isHuy, 0) = 1 THEN -1 WHEN vnp.cuocDongHoId IS NOT NULL AND dh.id IS NOT NULL THEN 1 ELSE 0 END', kind: 'num' },
          loaiChecker: { expr: 'ca_active.hoTenTaiXe', kind: 'text' },
          thoiGianPhatSinh: { expr: 'COALESCE(vnp.thoiGianPhatSinh, vnp.thoiGianGiaoDich)', kind: 'date' },
          soTai: { expr: 'vnp.soTai', kind: 'text' },
          bienKiemSoat: { expr: 'COALESCE(vnp.bienKiemSoat, pt.bienKiemSoat, dh.bienSo)', kind: 'text' },
          khuVuc: { expr: 'COALESCE(ca_active.khuVucCa, vnp.khuVuc)', kind: 'text' },
          tenKhachHang: { expr: 'vnp.tenKhachHang', kind: 'text' },
          dienThoaiLaiXe: { expr: 'vnp.dienThoaiLaiXe', kind: 'text' },
          diemDon: { expr: 'vnp.diemDon', kind: 'text' },
          diemTra: { expr: 'vnp.diemTra', kind: 'text' },
          dichVu: { expr: 'vnp.dichVu', kind: 'text' },
          kmVnpay: { expr: 'ISNULL(vnp.kmVnpay, 0)', kind: 'num' },
          kmThucTe: { expr: 'COALESCE(vnp.kmThucTe, dh.kmCoKhach, 0)', kind: 'num' },
          giaDongHo: { expr: 'COALESCE(vnp.giaDongHo, dh.thanhTien, 0)', kind: 'num' },
          chenhLechKm: { expr: 'COALESCE(vnp.chenhLechKm, 0)', kind: 'num' },
          chenhLechChoPhep: { expr: 'CAST(vnp.chenhLechChoPhep AS NVARCHAR(50))', kind: 'text' },
          tienCuoc: { expr: 'COALESCE(vnp.veViVnpay, vnp.doanhThuVnpay, 0)', kind: 'num' },
          tienVeViVnpayApDung: { expr: 'CASE WHEN vnp.cuocDongHoId IS NOT NULL AND dh.id IS NOT NULL THEN COALESCE(vnp.veViVnpay, vnp.doanhThuVnpay, 0) ELSE 0 END', kind: 'num' },
          trangThaiThu: { expr: 'vnp.loaiThuApDung', kind: 'text' },
          giamTru: { expr: 'CASE WHEN COALESCE(vnp.giaDongHo, dh.thanhTien, 0) > COALESCE(vnp.veViVnpay, vnp.doanhThuVnpay, 0) THEN COALESCE(vnp.giaDongHo, dh.thanhTien, 0) - COALESCE(vnp.veViVnpay, vnp.doanhThuVnpay, 0) ELSE 0 END', kind: 'num' },
          truyThu: { expr: 'CASE WHEN COALESCE(vnp.veViVnpay, vnp.doanhThuVnpay, 0) > COALESCE(vnp.giaDongHo, dh.thanhTien, 0) THEN COALESCE(vnp.veViVnpay, vnp.doanhThuVnpay, 0) - COALESCE(vnp.giaDongHo, dh.thanhTien, 0) ELSE 0 END', kind: 'num' },
          doanhThuThucTe: { expr: 'COALESCE(vnp.doanhThuThucTe, vnp.veViVnpay, vnp.doanhThuVnpay, 0)', kind: 'num' },
        }, 'COALESCE(vnp.thoiGianPhatSinh, vnp.thoiGianGiaoDich) DESC, vnp.id DESC', 'vnp.id DESC')}
        OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;

        DROP TABLE #VnpShifts;
      `;
      const [countRes, filterCountRes, checkerCountRes, dataRes, khongCheckerSet] = await Promise.all([
        countPromise,
        filterCountPromise,
        checkerCountPromise,
        dataReq.query(dataSql),
        getKhongCheckerSet(pool, viewerCongTyId, normalizedNgay),
      ]);

      const countRow = countRes?.recordset?.[0] || {};
      const checkerCounts = checkerCountRes?.recordset?.[0] || {};
      let total = countRow.tongCuoc || 0;
      if (!isExport && filterCountRes) {
        total = filterCountRes.recordset?.[0]?.filteredTotal || 0;
      }
      if (isExport) {
        total = dataRes.recordset.length;
      }

      const stats = {
        tongCuoc: countRow.tongCuoc || 0,
        tongDoanhThu: countRow.tongDoanhThu || 0,
        tongVeVi: countRow.tongDoanhThu || 0,
        tongDoanhThuThucTe: countRow.tongDoanhThuThucTe || 0,
        tongTruTien: 0,
        tongKmCoKhach: countRow.tongKm || 0,
        soCuocKhopDongHo: countRow.soCuocKhopDongHo || 0,
        soCuocChuaDo: countRow.soCuocChuaDo || 0,
        soCuocDaHuy: countRow.soCuocDaHuy || 0,
        soCuocVuotNguongKm: countRow.soCuocVuotNguongKm || 0,
        soCuocTrongNguongKm: countRow.soCuocTrongNguongKm || 0,
        soCuocQua5h: countRow.soCuocQua5h || 0,
        soCuocVnpayQua5h: countRow.soCuocQua5h || 0,
        soCuocDaChuyenDi: countRow.soCuocDaChuyenDi || 0,
        soCuocVnpayDaChuyenDi: countRow.soCuocDaChuyenDi || 0,
        tongVeViVnpayApDung: countRow.tongVeViVnpayApDung || 0,
        soCuocChecker: checkerCounts.soCuocChecker || 0,
        soCuocKhongChecker: checkerCounts.soCuocKhongChecker || 0,
      };
      const mappedData = dataRes.recordset.map((r: any) => {
        const isKhaiBaoKhongChecker = isVehicleKhongChecker(
          khongCheckerSet,
          r.bienKiemSoat,
          r.soTai,
          viewerCongTyId
        );
        const loaiChecker = isKhaiBaoKhongChecker ? 'Không Checker' : 'Checker';
        const loaiHinhChecker = isKhaiBaoKhongChecker ? 'KHÔNG CHECKER' : 'CHECKER';
        return {
          ...r,
          loaiChecker,
          loaiHinhChecker,
        };
      });

      const finalData = mappedData;

      return {
        success: true,
        tab,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1,
        data: finalData,
        stats,
        khuVucs: allowedKhuVucs || ['Cà Mau', 'Rạch Giá', 'Phú Quốc', 'Vĩnh Long', 'Cần Thơ', 'Bạc Liêu', 'Hậu Giang', 'Sóc Trăng', 'An Giang'],
      };
    }

    // ============================================================
    // 5. TAB: CUỐC XE XANH SM (ORDERS.XLSX & GSM)
    // ============================================================
    if (tab === 'cuoc-xe-xanh-sm') {
      const conditions: string[] = ['1=1'];
      const currentUser = auth?.user?.tenDangNhap || '';
      countReq.input('currentUser', sql.NVarChar, currentUser);
      dataReq.input('currentUser', sql.NVarChar, currentUser);

      // Mỗi file import của các user/công ty là độc lập:
      // Tài khoản không phải admin chỉ xem và xử lý dữ liệu file của công ty mình import
      if (auth && !auth.isAdmin) {
        if (auth.congTyId) {
          countReq.input('authCongTyId', sql.Int, auth.congTyId);
          dataReq.input('authCongTyId', sql.Int, auth.congTyId);
          let orphanKvCond = '1=0';
          if (allowedKhuVucs && allowedKhuVucs.length > 0) {
            const pList = allowedKhuVucs.map((kv, i) => {
              const p = `authXsmKv_${i}`;
              countReq.input(p, sql.NVarChar, `%${kv}%`);
              dataReq.input(p, sql.NVarChar, `%${kv}%`);
              return buildRegionCondition(kv, p)
                .replace(/\bsoHieu\b/g, 'x.soTai')
                .replace(/\b(diemDau|diemCuoi)\b/g, 'x.khuVuc');
            });
            orphanKvCond = `(${pList.join(' OR ')})`;
          }
          conditions.push(`(
            (ISNULL(LTRIM(RTRIM(x.soTai)), '') <> '' AND ${orphanKvCond})
            OR x.nguoiTao = @currentUser 
            OR x.nguoiTao IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WHERE congTyId = @authCongTyId)
            OR (
              (x.nguoiTao IS NULL OR x.nguoiTao NOT IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WHERE tenDangNhap IS NOT NULL))
              AND ${orphanKvCond}
            )
          )`);
          conditions.push(`(
            (ISNULL(LTRIM(RTRIM(x.soTai)), '') <> '' AND ${orphanKvCond})
            OR x.nguoiTao IS NULL
            OR x.nguoiTao NOT IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WHERE congTyId IS NOT NULL AND congTyId <> @authCongTyId)
          )`);
        } else if (currentUser) {
          conditions.push('x.nguoiTao = @currentUser');
        } else {
          conditions.push('1=0');
        }
      }

      if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
        if (requestedKhuVuc === 'Khu vực khác' || requestedKhuVuc === 'KHAC') {
          // Lọc các cuốc KHÔNG thuộc khu vực cấu hình của user
          if (allowedKhuVucs && allowedKhuVucs.length > 0) {
            const notList = allowedKhuVucs.map((kv, i) => {
              const p = `notKv_${i}`;
              countReq.input(p, sql.NVarChar, `%${kv}%`);
              dataReq.input(p, sql.NVarChar, `%${kv}%`);
              return `(
                x.soTai NOT LIKE 'CM%' AND 
                (x.soTai LIKE 'RG%' OR x.soTai LIKE 'PQ%' OR x.soTai LIKE 'AG%' OR x.soTai LIKE 'CT%' OR x.soTai LIKE 'BL%' OR x.soTai LIKE 'VL%' OR x.soTai LIKE 'ST%' OR x.soTai LIKE 'HG%' OR x.khuVuc NOT LIKE @${p})
              )`;
            });
            conditions.push(`(${notList.join(' AND ')})`);
          } else {
            conditions.push(`(x.soTai NOT LIKE 'CM%' AND (x.soTai LIKE 'RG%' OR x.soTai LIKE 'PQ%' OR x.soTai LIKE 'AG%' OR x.khuVuc NOT LIKE N'%Cà Mau%'))`);
          }
        } else {
          // Lấy chính xác theo khu vực danh sách lên xuống ca / số tài xe
          if (requestedKhuVuc.includes('Cà Mau')) {
            conditions.push(`(
              x.soTai LIKE 'CM%' OR 
              (x.soTai NOT LIKE 'RG%' AND x.soTai NOT LIKE 'PQ%' AND x.soTai NOT LIKE 'AG%' AND x.soTai NOT LIKE 'CT%' AND x.soTai NOT LIKE 'BL%' AND x.soTai NOT LIKE 'VL%' AND x.soTai NOT LIKE 'ST%' AND x.soTai NOT LIKE 'HG%' AND x.khuVuc LIKE @khuVuc)
            )`);
          } else if (requestedKhuVuc.includes('Rạch Giá')) {
            conditions.push(`(
              x.soTai LIKE 'RG%' OR 
              (x.soTai NOT LIKE 'CM%' AND x.soTai NOT LIKE 'PQ%' AND x.soTai NOT LIKE 'AG%' AND x.soTai NOT LIKE 'CT%' AND x.soTai NOT LIKE 'BL%' AND x.soTai NOT LIKE 'VL%' AND x.soTai NOT LIKE 'ST%' AND x.soTai NOT LIKE 'HG%' AND x.khuVuc LIKE @khuVuc)
            )`);
          } else if (requestedKhuVuc.includes('Phú Quốc')) {
            conditions.push(`(
              x.soTai LIKE 'PQ%' OR 
              (x.soTai NOT LIKE 'CM%' AND x.soTai NOT LIKE 'RG%' AND x.soTai NOT LIKE 'AG%' AND x.khuVuc LIKE @khuVuc)
            )`);
          } else if (requestedKhuVuc.includes('An Giang')) {
            conditions.push(`(
              x.soTai LIKE 'AG%' OR 
              (x.soTai NOT LIKE 'CM%' AND x.soTai NOT LIKE 'RG%' AND x.soTai NOT LIKE 'PQ%' AND x.khuVuc LIKE @khuVuc)
            )`);
          } else {
            conditions.push('x.khuVuc LIKE @khuVuc');
          }
          countReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
          dataReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
        }
      }

      if (search) {
        const cleanSearch = search.replace(/[-.\s]/g, '');
        conditions.push(`(
          CAST(x.id AS NVARCHAR(20)) LIKE @search OR
          CONCAT('#', x.id) LIKE @search OR
          x.orderId LIKE @search OR
          x.maCuocGsm LIKE @search OR
          x.soTai LIKE @search OR
          x.driverVehiclePlate LIKE @search OR
          x.bienKiemSoat LIKE @search OR
          x.cleanBks LIKE @cleanSearch OR
          x.hoTen LIKE @search OR
          x.maNhanVien LIKE @search
        )`);
        countReq.input('search', sql.NVarChar, `%${search}%`);
        dataReq.input('search', sql.NVarChar, `%${search}%`);
        countReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
        dataReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
      }

      // Always provide ngay parameter for count and data queries
      countReq.input('ngay', sql.VarChar(20), normalizedNgay || null);
      dataReq.input('ngay', sql.VarChar(20), normalizedNgay || null);

      if (normalizedNgay) {
        conditions.push(`(
          x.caDoiSoat = @ngay OR 
          (x.ngayGoc = @ngay AND ISNULL(x.isQua5h, 0) = 1)
        )`);
        countReq.input('startWindow', sql.DateTime, startWindow);
        dataReq.input('startWindow', sql.DateTime, startWindow);
        countReq.input('endWindow', sql.DateTime, endWindow);
        dataReq.input('endWindow', sql.DateTime, endWindow);
      } else {
        if (startWindow) {
          conditions.push('(x.orderTime >= @startWindow OR x.thoiGianCuoc >= @startWindow)');
          countReq.input('startWindow', sql.DateTime, startWindow);
          dataReq.input('startWindow', sql.DateTime, startWindow);
        }
        if (endWindow) {
          conditions.push('(x.orderTime < @endWindow OR x.thoiGianCuoc < @endWindow)');
          countReq.input('endWindow', sql.DateTime, endWindow);
          dataReq.input('endWindow', sql.DateTime, endWindow);
        }
      }

      // 1. Điều kiện cơ bản (Base conditions): toàn bộ ca đối soát theo khu vực / user, KHÔNG chứa bộ lọc con trangThaiDo
      const baseConditions = [...conditions];
      const baseWhereClause = baseConditions.join(' AND ');

      // Phát hiện danh sách ID nghi vấn gian lận KM trong ca (có cache 20s cực nhanh)
      const fraudMap = normalizedNgay
        ? await getShiftXanhSmFraudMap(pool, normalizedNgay)
        : new Map();
      const fraudIdsList = Array.from(fraudMap.keys()).filter((id) => Number.isFinite(id) && id > 0);

      // 2. Điều kiện lọc dữ liệu (Filter conditions): thêm trangThaiDo để lọc bảng hiển thị và phân trang
      const filterConditions = [...conditions];
      if (trangThaiDo && trangThaiDo !== 'ALL') {
        if (trangThaiDo === 'DA_HUY') {
          filterConditions.push('ISNULL(x.isHuy, 0) = 1');
        } else if (trangThaiDo === 'DA_DO') {
          filterConditions.push('x.cuocDongHoId IS NOT NULL AND ISNULL(x.isHuy, 0) = 0');
        } else if (trangThaiDo === 'CHUA_DO') {
          filterConditions.push(normalizedNgay ? 'x.cuocDongHoId IS NULL AND ISNULL(x.isHuy, 0) = 0 AND NOT (ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : 'x.cuocDongHoId IS NULL AND ISNULL(x.isHuy, 0) = 0');
        } else if (trangThaiDo === 'THU_APP') {
          filterConditions.push('(ISNULL(x.isVuotNguongKm, 0) = 0 OR x.cuocDongHoId IS NULL) AND ISNULL(x.isHuy, 0) = 0');
        } else if (trangThaiDo === 'THU_DONG_HO') {
          filterConditions.push('(ISNULL(x.isVuotNguongKm, 0) = 1 AND x.cuocDongHoId IS NOT NULL) AND ISNULL(x.isHuy, 0) = 0');
        } else if (trangThaiDo === 'QUA_5H' || trangThaiDo === 'NHAN_TU_CA_TRUOC') {
          filterConditions.push(normalizedNgay ? 'ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat = @ngay AND ISNULL(x.isHuy, 0) = 0' : 'ISNULL(x.isQua5h, 0) = 1 AND ISNULL(x.isHuy, 0) = 0');
        } else if (trangThaiDo === 'DA_CHUYEN_DI') {
          filterConditions.push(normalizedNgay ? 'ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay' : 'ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc IS NOT NULL AND x.caDoiSoat <> x.ngayGoc');
        } else if (trangThaiDo === 'NGHI_GIAN_LAN') {
          if (fraudIdsList.length > 0) {
            filterConditions.push(`x.id IN (${fraudIdsList.join(',')}) AND ISNULL(x.isHuy, 0) = 0`);
          } else {
            filterConditions.push('1=0');
          }
        }
      }

      // Điều kiện lọc theo loaiChecker (Checker / Không Checker - Dò theo cả BKS và Số tài thuộc công ty quản lý)
      const viewerCongTyId = auth && !auth.isAdmin ? auth.congTyId : null;
      const condKhongChecker = buildSqlKhongCheckerCondition(
        'COALESCE(x.driverVehiclePlate, x.bienKiemSoat)',
        'x.soTai',
        viewerCongTyId
      );

      if (loaiCheckerFilter && loaiCheckerFilter !== 'ALL') {
        if (loaiCheckerFilter === 'KHONG_CHECKER') {
          filterConditions.push(condKhongChecker);
        } else if (loaiCheckerFilter === 'CHECKER') {
          filterConditions.push(`NOT (${condKhongChecker})`);
        }
      }

      const filterWhereClause = filterConditions.join(' AND ');

      const countSql = `
        SELECT 
          COUNT(*) AS totalCa,
          COUNT(CASE WHEN (x.caDoiSoat = @ngay OR @ngay IS NULL) THEN 1 END) AS tongCuoc,
          SUM(CASE WHEN ISNULL(x.isHuy, 0) = 0 AND (x.caDoiSoat = @ngay OR @ngay IS NULL) THEN ISNULL(x.totalFeeDisplay, ISNULL(x.giaGsm, 0)) ELSE 0 END) AS tongDoanhThu,
          SUM(CASE WHEN ISNULL(x.isHuy, 0) = 0 AND (x.caDoiSoat = @ngay OR @ngay IS NULL) THEN ISNULL(x.totalPayDisplay, ISNULL(x.veViGsm, 0)) ELSE 0 END) AS tongVeVi,
          SUM(CASE WHEN ISNULL(x.isHuy, 0) = 0 AND (x.caDoiSoat = @ngay OR @ngay IS NULL) AND x.cuocDongHoId IS NOT NULL AND NOT (ISNULL(x.isQua5h, 0) = 1 ${normalizedNgay ? 'AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay' : 'AND x.ngayGoc IS NOT NULL AND x.caDoiSoat <> x.ngayGoc'}) THEN COALESCE(NULLIF(x.doanhThuThucTe, 0), CASE WHEN ISNULL(x.isVuotNguongKm, 0) = 1 THEN ISNULL(x.giaDongHo, 0) ELSE ISNULL(x.totalFeeDisplay, ISNULL(x.giaGsm, 0)) END, 0) ELSE 0 END) AS tongDoanhThuThucTe,
          SUM(CASE WHEN ISNULL(x.isHuy, 0) = 0 AND (x.caDoiSoat = @ngay OR @ngay IS NULL) THEN ISNULL(x.discount, 0) ELSE 0 END) AS tongTruTien,
          SUM(CASE WHEN ISNULL(x.isHuy, 0) = 0 AND (x.caDoiSoat = @ngay OR @ngay IS NULL) THEN ISNULL(x.distance, ISNULL(x.kmGsm, 0)) ELSE 0 END) AS tongKm,
          COUNT(CASE WHEN ISNULL(x.isHuy, 0) = 1 THEN 1 END) AS soCuocDaHuy,
          COUNT(CASE WHEN ISNULL(x.isHuy, 0) = 0 AND ISNULL(x.isQua5h, 0) = 1 AND (@ngay IS NULL OR (x.caDoiSoat = @ngay AND x.ngayGoc <> @ngay)) THEN 1 END) AS soCuocXanhSmQua5h,
          COUNT(CASE WHEN ISNULL(x.isHuy, 0) = 0 AND ISNULL(x.isQua5h, 0) = 1 AND (@ngay IS NULL OR (x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)) THEN 1 END) AS soCuocXanhSmDaChuyenDi,
          COUNT(CASE WHEN ISNULL(x.isHuy, 0) = 0 AND x.cuocDongHoId IS NOT NULL AND (x.caDoiSoat = @ngay OR @ngay IS NULL) THEN 1 END) AS soCuocKhopDongHo,
          COUNT(CASE WHEN ISNULL(x.isHuy, 0) = 0 AND x.cuocDongHoId IS NULL AND (x.caDoiSoat = @ngay OR @ngay IS NULL) THEN 1 END) AS soCuocChuaDo,
          COUNT(CASE WHEN ISNULL(x.isHuy, 0) = 0 AND ISNULL(x.isVuotNguongKm, 0) = 1 AND x.cuocDongHoId IS NOT NULL AND (x.caDoiSoat = @ngay OR @ngay IS NULL) THEN 1 END) AS soCuocVuotNguongKm,
          COUNT(CASE WHEN ISNULL(x.isHuy, 0) = 0 AND (ISNULL(x.isVuotNguongKm, 0) = 0 OR x.cuocDongHoId IS NULL) AND (x.caDoiSoat = @ngay OR @ngay IS NULL) THEN 1 END) AS soCuocTrongNguongKm,
          SUM(CASE WHEN ISNULL(x.isHuy, 0) = 0 AND x.cuocDongHoId IS NOT NULL AND (x.caDoiSoat = @ngay OR @ngay IS NULL) AND NOT (ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay) THEN CASE WHEN (ISNULL(x.totalFeeDisplay, ISNULL(x.giaGsm, 0)) - ISNULL(x.totalPayDisplay, ISNULL(x.veViGsm, 0))) > 0 THEN (ISNULL(x.totalFeeDisplay, ISNULL(x.giaGsm, 0)) - ISNULL(x.totalPayDisplay, ISNULL(x.veViGsm, 0))) ELSE 0 END ELSE 0 END) AS tongDiscountApDung,
          SUM(CASE WHEN ISNULL(x.isHuy, 0) = 0 AND x.cuocDongHoId IS NOT NULL AND (x.caDoiSoat = @ngay OR @ngay IS NULL) AND NOT (ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay) THEN ISNULL(x.tipAmount, 0) ELSE 0 END) AS tongTipApDung,
          SUM(CASE WHEN ISNULL(x.isHuy, 0) = 0 AND x.cuocDongHoId IS NOT NULL AND (x.caDoiSoat = @ngay OR @ngay IS NULL) AND NOT (ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay) THEN COALESCE(x.tienVeViGsmApDung, CASE WHEN LOWER(LTRIM(RTRIM(ISNULL(x.paymentMethod, '')))) <> 'cash' THEN ISNULL(x.totalPayDisplay, ISNULL(x.veViGsm, 0)) ELSE 0 END) ELSE 0 END) AS tongVeViGsmApDung
        FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
        WHERE ${baseWhereClause}
      `;
      const countPromise = !isExport ? countReq.query(countSql) : Promise.resolve(null);
      const filterCountPromise = (!isExport && filterWhereClause !== baseWhereClause)
        ? cloneRequest(pool, dataReq).query(`
            SELECT COUNT(*) AS filteredTotal
            FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
            WHERE ${filterWhereClause}
          `)
        : Promise.resolve(null);
      const checkerCountPromise = !isExport
        ? cloneRequest(pool, countReq).query(`
            SELECT 
              COUNT(CASE WHEN isKhongChecker = 0 THEN 1 END) AS soCuocChecker,
              COUNT(CASE WHEN isKhongChecker = 1 THEN 1 END) AS soCuocKhongChecker
            FROM (
              SELECT CASE WHEN ${condKhongChecker} THEN 1 ELSE 0 END AS isKhongChecker
              FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
              WHERE ${baseWhereClause}
            ) t
          `)
        : Promise.resolve(null);
      const fraudCountPromise = (!isExport && fraudIdsList.length > 0)
        ? cloneRequest(pool, countReq).query(`
            SELECT COUNT(*) AS soCuocNghiGianLan
            FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
            WHERE ${baseWhereClause}
              AND ISNULL(x.isHuy, 0) = 0
              AND x.id IN (${fraudIdsList.join(',')})
          `)
        : Promise.resolve(null);

      const xsmCanPrePaginate = !sortByParam || ![
        'trangThaiDo', 'loaiChecker', 'soTai', 'khuVuc', 'laiXeDisplay',
        'kmThucTe', 'giaDongHo', 'tienKMApDung', 'tienTipApDung', 'tienVeViGsmApDung', 'giamTru', 'truyThu',
      ].includes(sortByParam);

      const xsmNativeOrderBy = buildSqlOrderBy({
        orderId: { expr: 'COALESCE(x.orderId, x.maCuocGsm)', kind: 'text' },
        orderTime: { expr: 'COALESCE(x.orderTime, x.thoiGianCuoc)', kind: 'date' },
        completedTime: { expr: 'x.completedTime', kind: 'date' },
        driverPhoneNumber: { expr: 'x.driverPhoneNumber', kind: 'text' },
        driverVehiclePlate: { expr: 'COALESCE(x.driverVehiclePlate, x.bienKiemSoat)', kind: 'text' },
        pickUpAddress: { expr: 'x.pickUpAddress', kind: 'text' },
        dropOffAddress: { expr: 'x.dropOffAddress', kind: 'text' },
        distance: { expr: 'COALESCE(x.distance, x.kmGsm, 0)', kind: 'num' },
        chenhLechKm: { expr: 'COALESCE(x.chenhLechKm, 0)', kind: 'num' },
        chenhLechChoPhep: { expr: 'CAST(x.chenhLechChoPhep AS NVARCHAR(50))', kind: 'text' },
        tyLeKhopLoTrinh: { expr: 'ISNULL(x.tyLeKhopLoTrinh, -1)', kind: 'num' },
        paymentMethod: { expr: "COALESCE(x.paymentMethod, 'cash')", kind: 'text' },
        discount: { expr: 'ISNULL(x.discount, 0)', kind: 'num' },
        tipAmount: { expr: 'ISNULL(x.tipAmount, 0)', kind: 'num' },
        totalFeeDisplay: { expr: 'COALESCE(x.totalFeeDisplay, x.giaGsm, 0)', kind: 'num' },
        totalPayDisplay: { expr: 'COALESCE(x.totalPayDisplay, x.veViGsm, 0)', kind: 'num' },
        trangThaiThu: { expr: 'x.loaiThuApDung', kind: 'text' },
        doanhThuThucTe: { expr: 'COALESCE(x.doanhThuThucTe, x.totalFeeDisplay, x.giaGsm, 0)', kind: 'num' },
      }, 'COALESCE(x.orderTime, x.thoiGianCuoc) DESC, x.id DESC', 'x.id DESC');

      const xsmFastZeroTempMode = xsmCanPrePaginate && !isExport;

      const dataSql = xsmFastZeroTempMode
        ? `
        SET NOCOUNT ON;
        ;WITH PagedXsm AS (
          SELECT x.*
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
          WHERE ${filterWhereClause}
          ORDER BY ${xsmNativeOrderBy}
          OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
        )
        SELECT 
          x.id,
          ISNULL(x.isHuy, 0) AS isHuy,
          x.lyDoHuy,
          COALESCE(x.orderId, x.maCuocGsm) AS orderId,
          COALESCE(x.orderTime, x.thoiGianCuoc) AS orderTime,
          x.completedTime,
          x.driverPhoneNumber,
          COALESCE(x.driverVehiclePlate, x.bienKiemSoat) AS driverVehiclePlate,
          x.pickUpAddress,
          x.dropOffAddress,
          COALESCE(x.distance, x.kmGsm, 0) AS distance,
          COALESCE(x.paymentMethod, 'cash') AS paymentMethod,
          ISNULL(x.discount, 0) AS discount,
          ISNULL(x.tipAmount, 0) AS tipAmount,
          COALESCE(x.totalFeeDisplay, x.giaGsm, 0) AS totalFeeDisplay,
          COALESCE(x.totalPayDisplay, x.veViGsm, 0) AS totalPayDisplay,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1
              OR x.cuocDongHoId IS NULL
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0 
            ELSE CASE 
              WHEN (COALESCE(x.totalFeeDisplay, x.giaGsm, 0) - COALESCE(x.totalPayDisplay, x.veViGsm, 0)) > 0 
              THEN (COALESCE(x.totalFeeDisplay, x.giaGsm, 0) - COALESCE(x.totalPayDisplay, x.veViGsm, 0))
              ELSE 0 
            END
          END AS tienKMApDung,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1
              OR x.cuocDongHoId IS NULL
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0 
            ELSE ISNULL(x.tipAmount, 0) 
          END AS tienTipApDung,
          x.tienVeViGsmApDung AS customVeViGsmApDung,
          x.ghiChuVeViGsm,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1
              OR x.cuocDongHoId IS NULL
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0 
            WHEN x.tienVeViGsmApDung IS NOT NULL THEN x.tienVeViGsmApDung
            WHEN LOWER(LTRIM(RTRIM(ISNULL(x.paymentMethod, '')))) = 'cash' THEN 0
            ELSE COALESCE(x.totalPayDisplay, x.veViGsm, 0) 
          END AS tienVeViGsmApDung,
          COALESCE(
            CASE WHEN x.soTai NOT LIKE 'CM0%' AND x.soTai NOT LIKE 'RG3%' AND x.soTai NOT LIKE 'RG4%' AND x.soTai NOT LIKE 'AG0%' AND x.soTai NOT LIKE '__0%' THEN x.soTai ELSE NULL END,
            ca_active.soTai,
            dh_info.soHieu,
            dh_plate_info.soHieu,
            lc_info.soTai,
            pt_info.soTai,
            x.soTai
          ) AS soTai,
          COALESCE(${sqlNormalizeDriverCode('x.maNhanVien')}, ca_active.maTaiXe) AS maNhanVien,
          COALESCE(x.hoTen, ca_active.hoTenTaiXe) AS hoTen,
          CASE 
            WHEN COALESCE(x.hoTen, ca_active.hoTenTaiXe) IS NOT NULL THEN
              COALESCE(x.hoTen, ca_active.hoTenTaiXe) + 
              CASE WHEN COALESCE(${sqlNormalizeDriverCode('x.maNhanVien')}, ca_active.maTaiXe) IS NOT NULL 
                   THEN ' (' + COALESCE(${sqlNormalizeDriverCode('x.maNhanVien')}, ca_active.maTaiXe) + ')' 
                   ELSE '' END
            ELSE NULL 
          END AS laiXeDisplay,
          x.status,
          x.customerPhoneNumber,
          x.serviceName,
          x.caDoiSoat,
          ISNULL(x.isQua5h, 0) AS isQua5h,
          x.ngayGoc,
          x.thoiGianChuyenQua5h,
          COALESCE(ca_active.khuVucCa, x.khuVuc) AS khuVuc,
          ca_active.khuVucCa,
          x.cuocDongHoId,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1 
              OR x.cuocDongHoId IS NULL 
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE COALESCE(x.kmThucTe, dh_info.kmCoKhach, 0)
          END AS kmThucTe,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1 
              OR x.cuocDongHoId IS NULL 
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE COALESCE(x.giaDongHo, dh_info.thanhTien, 0)
          END AS giaDongHo,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1 
              OR x.cuocDongHoId IS NULL 
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE COALESCE(x.chenhLechKm, 0)
          END AS chenhLechKm,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1 
              OR x.cuocDongHoId IS NULL 
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN NULL
            ELSE x.chenhLechChoPhep
          END AS chenhLechChoPhep,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1 
              OR x.cuocDongHoId IS NULL 
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE ISNULL(x.isVuotNguongKm, 0)
          END AS isVuotNguongKm,
          x.tyLeKhopLoTrinh,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1 
              OR x.cuocDongHoId IS NULL 
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE COALESCE(NULLIF(x.doanhThuThucTe, 0), CASE WHEN ISNULL(x.isVuotNguongKm, 0) = 1 THEN COALESCE(x.giaDongHo, dh_info.thanhTien) ELSE COALESCE(x.totalFeeDisplay, x.giaGsm) END, 0)
          END AS doanhThuThucTe,
          COALESCE(x.driverVehiclePlate, x.bienKiemSoat) AS bienKiemSoat,
          COALESCE(x.totalFeeDisplay, x.giaGsm, 0) AS doanhThu,
          COALESCE(x.totalPayDisplay, x.veViGsm, 0) AS veViGsm,
          COALESCE(x.distance, x.kmGsm, 0) AS kmGsm,
          COALESCE(x.orderTime, x.thoiGianCuoc) AS thoiGianTao,
          ISNULL(x.isManualMatch, 0) AS isManualMatch
        FROM PagedXsm x
        CROSS APPLY (
          SELECT REPLACE(REPLACE(REPLACE(ISNULL(COALESCE(x.driverVehiclePlate, x.bienKiemSoat), ''), '-', ''), '.', ''), ' ', '') AS cleanPlate
        ) xp
        OUTER APPLY (
          SELECT TOP 1 dh.id, dh.soHieu, dh.kmCoKhach, dh.thanhTien
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          WHERE dh.id = x.cuocDongHoId
        ) dh_info
        OUTER APPLY (
          SELECT TOP 1 pt.soTai
          FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
          WHERE xp.cleanPlate <> '' AND pt.cleanBks = xp.cleanPlate
        ) pt_info
        OUTER APPLY (
          SELECT TOP 1 lc.soTai
          FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
          WHERE xp.cleanPlate <> '' AND lc.cleanBks = xp.cleanPlate
            ${startWindow ? 'AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa >= @startWindow)' : ''}
            ${endWindow ? 'AND lc.thoiGianLenCa <= @endWindow' : ''}
        ) lc_info
        OUTER APPLY (
          SELECT TOP 1 dh_p.soHieu
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh_p WITH (NOLOCK)
          WHERE x.cuocDongHoId IS NULL
            AND xp.cleanPlate <> ''
            AND dh_p.cleanBienSo = xp.cleanPlate
            ${normalizedNgay ? 'AND dh_p.caDoiSoat = @ngay' : ''}
        ) dh_plate_info
        OUTER APPLY (
          SELECT TOP 1 u.soTai, u.maTaiXe, u.hoTenTaiXe, u.khuVucCa
          FROM (
            SELECT lc1.soTai, ${sqlNormalizeDriverCode('lc1.maTaiXe')} AS maTaiXe, COALESCE(lc1.hoTenTaiXe, nv1.hoTen, nv1_alt.hoTen, nv2.hoTen) AS hoTenTaiXe, NULLIF(lc1.khuVuc, '') AS khuVucCa, lc1.thoiGianLenCa AS shiftStart
            FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc1 WITH (NOLOCK)
            LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv1 WITH (NOLOCK) ON lc1.maTaiXe IS NOT NULL AND nv1.maNhanVien = lc1.maTaiXe AND (nv1.khoiNhanSu IS NULL OR nv1.khoiNhanSu <> N'VĂN PHÒNG')
            LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv1_alt WITH (NOLOCK) ON nv1.id IS NULL AND lc1.maTaiXe IS NOT NULL AND nv1_alt.maNhanVien = ${sqlAltDriverCodeForJoin('lc1.maTaiXe')} AND (nv1_alt.khoiNhanSu IS NULL OR nv1_alt.khoiNhanSu <> N'VĂN PHÒNG')
            LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv2 WITH (NOLOCK) ON lc1.maTaiXe LIKE 'CM%' AND nv2.maNhanVien = STUFF(REPLACE(lc1.maTaiXe, 'CMB', 'CM'), 1, 2, '')
            WHERE xp.cleanPlate <> '' AND lc1.cleanBks = xp.cleanPlate
              AND (lc1.trangThaiCa IS NULL OR lc1.trangThaiCa NOT LIKE N'%xuống%')
              AND lc1.thoiGianLenCa <= COALESCE(x.orderTime, x.thoiGianCuoc)
              AND (lc1.thoiGianTraCa IS NULL OR lc1.thoiGianTraCa >= COALESCE(x.orderTime, x.thoiGianCuoc))
            UNION ALL
            SELECT lc2.soTai, ${sqlNormalizeDriverCode('lc2.maTaiXe')} AS maTaiXe, COALESCE(lc2.hoTenTaiXe, nv1.hoTen, nv1_alt.hoTen, nv2.hoTen) AS hoTenTaiXe, NULLIF(lc2.khuVuc, '') AS khuVucCa, lc2.thoiGianLenCa AS shiftStart
            FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc2 WITH (NOLOCK)
            LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv1 WITH (NOLOCK) ON lc2.maTaiXe IS NOT NULL AND nv1.maNhanVien = lc2.maTaiXe AND (nv1.khoiNhanSu IS NULL OR nv1.khoiNhanSu <> N'VĂN PHÒNG')
            LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv1_alt WITH (NOLOCK) ON nv1.id IS NULL AND lc2.maTaiXe IS NOT NULL AND nv1_alt.maNhanVien = ${sqlAltDriverCodeForJoin('lc2.maTaiXe')} AND (nv1_alt.khoiNhanSu IS NULL OR nv1_alt.khoiNhanSu <> N'VĂN PHÒNG')
            LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv2 WITH (NOLOCK) ON lc2.maTaiXe LIKE 'CM%' AND nv2.maNhanVien = STUFF(REPLACE(lc2.maTaiXe, 'CMB', 'CM'), 1, 2, '')
            WHERE x.soTai IS NOT NULL AND x.soTai <> '' AND lc2.soTai = x.soTai
              AND (lc2.trangThaiCa IS NULL OR lc2.trangThaiCa NOT LIKE N'%xuống%')
              AND lc2.thoiGianLenCa <= COALESCE(x.orderTime, x.thoiGianCuoc)
              AND (lc2.thoiGianTraCa IS NULL OR lc2.thoiGianTraCa >= COALESCE(x.orderTime, x.thoiGianCuoc))
            UNION ALL
            SELECT COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt2.soTai) AS soTai, ${sqlNormalizeDriverCode('nk.maTaiXe')} AS maTaiXe, COALESCE(nv1.hoTen, nv1_alt.hoTen, nv2.hoTen, dt.hoTen) AS hoTenTaiXe, NULLIF(nk.khuVuc, '') AS khuVucCa, nk.thoiGianBatDau AS shiftStart
            FROM [qlpt-namthang].[dbo].[phuongTien] pt2 WITH (NOLOCK)
            INNER JOIN [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK) ON nk.phuongTienId = pt2.id
            LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
            LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv1 WITH (NOLOCK) ON nk.maTaiXe IS NOT NULL AND nv1.maNhanVien = nk.maTaiXe AND (nv1.khoiNhanSu IS NULL OR nv1.khoiNhanSu <> N'VĂN PHÒNG')
            LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv1_alt WITH (NOLOCK) ON nv1.id IS NULL AND nk.maTaiXe IS NOT NULL AND nv1_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')} AND (nv1_alt.khoiNhanSu IS NULL OR nv1_alt.khoiNhanSu <> N'VĂN PHÒNG')
            LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv2 WITH (NOLOCK) ON nk.maTaiXe LIKE 'CM%' AND nv2.maNhanVien = STUFF(REPLACE(nk.maTaiXe, 'CMB', 'CM'), 1, 2, '')
            LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt WITH (NOLOCK) ON nk.taiXeId = dt.id
            WHERE xp.cleanPlate <> '' AND pt2.cleanBks = xp.cleanPlate
              AND nk.ngayXoa IS NULL
              AND (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)
              AND nk.thoiGianBatDau <= COALESCE(x.orderTime, x.thoiGianCuoc)
              AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc >= COALESCE(x.orderTime, x.thoiGianCuoc))
          ) u
          ORDER BY u.shiftStart DESC
        ) ca_active
        ORDER BY ${xsmNativeOrderBy};
      `
        : `
        SET NOCOUNT ON;

        SELECT
          pt.cleanBks,
          pt.soTai
        INTO #XsmPt
        FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
        WHERE pt.bienKiemSoat IS NOT NULL AND pt.bienKiemSoat <> '';
        CREATE INDEX IX_XsmPt_Bks ON #XsmPt(cleanBks);

        SELECT
          lc.cleanBks,
          lc.soTai
        INTO #XsmLc
        FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
        WHERE lc.bienKiemSoat IS NOT NULL AND lc.bienKiemSoat <> ''
          AND lc.soTai IS NOT NULL AND lc.soTai <> ''
          ${startWindow ? 'AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa >= @startWindow)' : ''}
          ${endWindow ? 'AND lc.thoiGianLenCa <= @endWindow' : ''};
        CREATE INDEX IX_XsmLc_Bks ON #XsmLc(cleanBks);

        SELECT
          dh_p.cleanBienSo AS cleanBks,
          dh_p.soHieu
        INTO #XsmDhPlates
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh_p WITH (NOLOCK)
        WHERE dh_p.soHieu IS NOT NULL AND dh_p.soHieu <> ''
          AND dh_p.bienSo IS NOT NULL AND dh_p.bienSo <> ''
          ${normalizedNgay ? 'AND (dh_p.caDoiSoat = @ngay OR dh_p.ngayGoc = @ngay)' : (startWindow && endWindow ? 'AND dh_p.batDau >= @startWindow AND dh_p.batDau <= @endWindow' : '')};
        CREATE INDEX IX_XsmDhPlates_Bks ON #XsmDhPlates(cleanBks);

        SELECT
          lc.cleanBks,
          lc.soTai,
          ${sqlNormalizeDriverCode('lc.maTaiXe')} AS maTaiXe,
          COALESCE(lc.hoTenTaiXe, nv1.hoTen, nv1_alt.hoTen, nv2.hoTen) AS hoTenTaiXe,
          NULLIF(lc.khuVuc, '') AS khuVucCa,
          lc.thoiGianLenCa AS shiftStart,
          lc.thoiGianTraCa AS shiftEnd
        INTO #XsmShifts
        FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv1 WITH (NOLOCK)
          ON lc.maTaiXe IS NOT NULL AND nv1.maNhanVien = lc.maTaiXe AND (nv1.khoiNhanSu IS NULL OR nv1.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv1_alt WITH (NOLOCK)
          ON nv1.id IS NULL AND lc.maTaiXe IS NOT NULL AND nv1_alt.maNhanVien = ${sqlAltDriverCodeForJoin('lc.maTaiXe')} AND (nv1_alt.khoiNhanSu IS NULL OR nv1_alt.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv2 WITH (NOLOCK)
          ON lc.maTaiXe LIKE 'CM%' AND nv2.maNhanVien = STUFF(REPLACE(lc.maTaiXe, 'CMB', 'CM'), 1, 2, '')
        WHERE (lc.trangThaiCa IS NULL OR lc.trangThaiCa NOT LIKE N'%xuống%')
          ${startWindow ? 'AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa >= @startWindow)' : ''}
          ${endWindow ? 'AND lc.thoiGianLenCa <= @endWindow' : ''}
        UNION ALL
        SELECT
          pt2.cleanBks,
          COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt2.soTai) AS soTai,
          ${sqlNormalizeDriverCode('nk.maTaiXe')} AS maTaiXe,
          COALESCE(nv1.hoTen, nv1_alt.hoTen, nv2.hoTen, dt.hoTen) AS hoTenTaiXe,
          NULLIF(nk.khuVuc, '') AS khuVucCa,
          nk.thoiGianBatDau AS shiftStart,
          nk.thoiGianKetThuc AS shiftEnd
        FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK)
        INNER JOIN [qlpt-namthang].[dbo].[phuongTien] pt2 WITH (NOLOCK) ON nk.phuongTienId = pt2.id
        LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv1 WITH (NOLOCK)
          ON nk.maTaiXe IS NOT NULL AND nv1.maNhanVien = nk.maTaiXe AND (nv1.khoiNhanSu IS NULL OR nv1.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv1_alt WITH (NOLOCK)
          ON nv1.id IS NULL AND nk.maTaiXe IS NOT NULL AND nv1_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')} AND (nv1_alt.khoiNhanSu IS NULL OR nv1_alt.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv2 WITH (NOLOCK)
          ON nk.maTaiXe LIKE 'CM%' AND nv2.maNhanVien = STUFF(REPLACE(nk.maTaiXe, 'CMB', 'CM'), 1, 2, '')
        LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt WITH (NOLOCK) ON nk.taiXeId = dt.id
        WHERE nk.ngayXoa IS NULL
          AND (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)
          ${startWindow ? 'AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc >= @startWindow)' : ''}
          ${endWindow ? 'AND nk.thoiGianBatDau <= @endWindow' : ''};

        CREATE INDEX IX_XsmShifts_Bks ON #XsmShifts(cleanBks, shiftStart DESC);
        CREATE INDEX IX_XsmShifts_SoTai ON #XsmShifts(soTai, shiftStart DESC);

        ${xsmCanPrePaginate ? `;WITH PagedXsm AS (
          SELECT x.*
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
          WHERE ${filterWhereClause}
          ORDER BY ${xsmNativeOrderBy}
          OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
        )` : ''}
        SELECT 
          x.id,
          ISNULL(x.isHuy, 0) AS isHuy,
          x.lyDoHuy,
          COALESCE(x.orderId, x.maCuocGsm) AS orderId,
          COALESCE(x.orderTime, x.thoiGianCuoc) AS orderTime,
          x.completedTime,
          x.driverPhoneNumber,
          COALESCE(x.driverVehiclePlate, x.bienKiemSoat) AS driverVehiclePlate,
          x.pickUpAddress,
          x.dropOffAddress,
          COALESCE(x.distance, x.kmGsm, 0) AS distance,
          COALESCE(x.paymentMethod, 'cash') AS paymentMethod,
          ISNULL(x.discount, 0) AS discount,
          ISNULL(x.tipAmount, 0) AS tipAmount,
          COALESCE(x.totalFeeDisplay, x.giaGsm, 0) AS totalFeeDisplay,
          COALESCE(x.totalPayDisplay, x.veViGsm, 0) AS totalPayDisplay,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1
              OR x.cuocDongHoId IS NULL
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0 
            ELSE CASE 
              WHEN (COALESCE(x.totalFeeDisplay, x.giaGsm, 0) - COALESCE(x.totalPayDisplay, x.veViGsm, 0)) > 0 
              THEN (COALESCE(x.totalFeeDisplay, x.giaGsm, 0) - COALESCE(x.totalPayDisplay, x.veViGsm, 0))
              ELSE 0 
            END
          END AS tienKMApDung,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1
              OR x.cuocDongHoId IS NULL
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0 
            ELSE ISNULL(x.tipAmount, 0) 
          END AS tienTipApDung,
          x.tienVeViGsmApDung AS customVeViGsmApDung,
          x.ghiChuVeViGsm,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1
              OR x.cuocDongHoId IS NULL
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0 
            WHEN x.tienVeViGsmApDung IS NOT NULL THEN x.tienVeViGsmApDung
            WHEN LOWER(LTRIM(RTRIM(ISNULL(x.paymentMethod, '')))) = 'cash' THEN 0
            ELSE COALESCE(x.totalPayDisplay, x.veViGsm, 0) 
          END AS tienVeViGsmApDung,
          -- Nhận diện Số hiệu xe (Số tài xe, e.g. CM8315, CM8101) tại thời điểm ca kinh doanh
          COALESCE(
            CASE WHEN x.soTai NOT LIKE 'CM0%' AND x.soTai NOT LIKE 'RG3%' AND x.soTai NOT LIKE 'RG4%' AND x.soTai NOT LIKE 'AG0%' AND x.soTai NOT LIKE '__0%' THEN x.soTai ELSE NULL END,
            ca_active.soTai,
            dh_info.soHieu,
            dh_plate_info.soHieu,
            lc_info.soTai,
            pt_info.soTai,
            x.soTai
          ) AS soTai,
          -- Nhận diện Lái xe (Họ Tên - Mã NV) dựa vào biển số và thời gian cuốc xe
          COALESCE(${sqlNormalizeDriverCode('x.maNhanVien')}, ca_active.maTaiXe) AS maNhanVien,
          COALESCE(x.hoTen, ca_active.hoTenTaiXe) AS hoTen,
          CASE 
            WHEN COALESCE(x.hoTen, ca_active.hoTenTaiXe) IS NOT NULL THEN
              COALESCE(x.hoTen, ca_active.hoTenTaiXe) + 
              CASE WHEN COALESCE(${sqlNormalizeDriverCode('x.maNhanVien')}, ca_active.maTaiXe) IS NOT NULL 
                   THEN ' (' + COALESCE(${sqlNormalizeDriverCode('x.maNhanVien')}, ca_active.maTaiXe) + ')' 
                   ELSE '' END
            ELSE NULL 
          END AS laiXeDisplay,
          x.status,
          x.customerPhoneNumber,
          x.serviceName,
          x.caDoiSoat,
          ISNULL(x.isQua5h, 0) AS isQua5h,
          x.ngayGoc,
          x.thoiGianChuyenQua5h,
          COALESCE(ca_active.khuVucCa, x.khuVuc) AS khuVuc,
          ca_active.khuVucCa,
          -- Thông tin tham chiếu Cuốc xe đồng hồ (Thô)
          x.cuocDongHoId,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1 
              OR x.cuocDongHoId IS NULL 
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE COALESCE(x.kmThucTe, dh_info.kmCoKhach, 0)
          END AS kmThucTe,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1 
              OR x.cuocDongHoId IS NULL 
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE COALESCE(x.giaDongHo, dh_info.thanhTien, 0)
          END AS giaDongHo,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1 
              OR x.cuocDongHoId IS NULL 
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE COALESCE(x.chenhLechKm, 0)
          END AS chenhLechKm,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1 
              OR x.cuocDongHoId IS NULL 
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN NULL
            ELSE x.chenhLechChoPhep
          END AS chenhLechChoPhep,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1 
              OR x.cuocDongHoId IS NULL 
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE ISNULL(x.isVuotNguongKm, 0)
          END AS isVuotNguongKm,
          x.tyLeKhopLoTrinh,
          CASE 
            WHEN ISNULL(x.isHuy, 0) = 1 
              OR x.cuocDongHoId IS NULL 
              OR dh_info.id IS NULL
              OR ${normalizedNgay ? '(ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)' : '(ISNULL(x.isQua5h, 0) = 1 AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc IS NOT NULL)'}
            THEN 0
            ELSE COALESCE(NULLIF(x.doanhThuThucTe, 0), CASE WHEN ISNULL(x.isVuotNguongKm, 0) = 1 THEN COALESCE(x.giaDongHo, dh_info.thanhTien) ELSE COALESCE(x.totalFeeDisplay, x.giaGsm) END, 0)
          END AS doanhThuThucTe,
          -- Legacy compatibility fields
          COALESCE(x.driverVehiclePlate, x.bienKiemSoat) AS bienKiemSoat,
          COALESCE(x.totalFeeDisplay, x.giaGsm, 0) AS doanhThu,
          COALESCE(x.totalPayDisplay, x.veViGsm, 0) AS veViGsm,
          COALESCE(x.distance, x.kmGsm, 0) AS kmGsm,
          COALESCE(x.orderTime, x.thoiGianCuoc) AS thoiGianTao,
          ISNULL(x.isManualMatch, 0) AS isManualMatch
        FROM ${xsmCanPrePaginate ? 'PagedXsm x' : '[checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)'}
        CROSS APPLY (
          SELECT REPLACE(REPLACE(REPLACE(ISNULL(COALESCE(x.driverVehiclePlate, x.bienKiemSoat), ''), '-', ''), '.', ''), ' ', '') AS cleanPlate
        ) xp
        OUTER APPLY (
          SELECT TOP 1 pt.soTai
          FROM #XsmPt pt
          WHERE xp.cleanPlate <> '' AND pt.cleanBks = xp.cleanPlate
        ) pt_info
        OUTER APPLY (
          SELECT TOP 1 lc.soTai
          FROM #XsmLc lc
          WHERE xp.cleanPlate <> '' AND lc.cleanBks = xp.cleanPlate
        ) lc_info
        OUTER APPLY (
          SELECT TOP 1 dh.id, dh.soHieu, dh.kmCoKhach, dh.thanhTien
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          WHERE dh.id = x.cuocDongHoId
        ) dh_info
        OUTER APPLY (
          SELECT TOP 1 dh_p.soHieu
          FROM #XsmDhPlates dh_p
          WHERE x.cuocDongHoId IS NULL
            AND xp.cleanPlate <> ''
            AND dh_p.cleanBks = xp.cleanPlate
        ) dh_plate_info
        OUTER APPLY (
          SELECT TOP 1
            u.soTai,
            u.maTaiXe,
            u.hoTenTaiXe,
            u.khuVucCa
          FROM (
            SELECT s1.soTai, s1.maTaiXe, s1.hoTenTaiXe, s1.khuVucCa, s1.shiftStart
            FROM #XsmShifts s1
            WHERE xp.cleanPlate <> '' AND s1.cleanBks = xp.cleanPlate
              AND s1.shiftStart <= COALESCE(x.orderTime, x.thoiGianCuoc)
              AND (s1.shiftEnd IS NULL OR s1.shiftEnd >= COALESCE(x.orderTime, x.thoiGianCuoc))
            UNION ALL
            SELECT s2.soTai, s2.maTaiXe, s2.hoTenTaiXe, s2.khuVucCa, s2.shiftStart
            FROM #XsmShifts s2
            WHERE x.soTai IS NOT NULL AND x.soTai <> '' AND s2.soTai = x.soTai
              AND s2.shiftStart <= COALESCE(x.orderTime, x.thoiGianCuoc)
              AND (s2.shiftEnd IS NULL OR s2.shiftEnd >= COALESCE(x.orderTime, x.thoiGianCuoc))
          ) u
          ORDER BY u.shiftStart DESC
        ) ca_active
        ${xsmCanPrePaginate ? `ORDER BY ${xsmNativeOrderBy};` : `WHERE ${filterWhereClause}
        ORDER BY ${buildSqlOrderBy({
          orderId: { expr: 'COALESCE(x.orderId, x.maCuocGsm)', kind: 'text' },
          trangThaiDo: { expr: 'CASE WHEN ISNULL(x.isHuy, 0) = 1 THEN -1 WHEN x.cuocDongHoId IS NOT NULL AND dh_info.id IS NOT NULL THEN 1 ELSE 0 END', kind: 'num' },
          loaiChecker: { expr: 'COALESCE(x.hoTen, ca_active.hoTenTaiXe)', kind: 'text' },
          orderTime: { expr: 'COALESCE(x.orderTime, x.thoiGianCuoc)', kind: 'date' },
          completedTime: { expr: 'x.completedTime', kind: 'date' },
          driverPhoneNumber: { expr: 'x.driverPhoneNumber', kind: 'text' },
          driverVehiclePlate: { expr: 'COALESCE(x.driverVehiclePlate, x.bienKiemSoat)', kind: 'text' },
          soTai: { expr: 'COALESCE(ca_active.soTai, dh_info.soHieu, dh_plate_info.soHieu, lc_info.soTai, pt_info.soTai, x.soTai)', kind: 'text' },
          khuVuc: { expr: 'COALESCE(ca_active.khuVucCa, x.khuVuc)', kind: 'text' },
          laiXeDisplay: { expr: 'COALESCE(x.hoTen, ca_active.hoTenTaiXe)', kind: 'text' },
          pickUpAddress: { expr: 'x.pickUpAddress', kind: 'text' },
          dropOffAddress: { expr: 'x.dropOffAddress', kind: 'text' },
          distance: { expr: 'COALESCE(x.distance, x.kmGsm, 0)', kind: 'num' },
          kmThucTe: { expr: 'COALESCE(x.kmThucTe, dh_info.kmCoKhach, 0)', kind: 'num' },
          giaDongHo: { expr: 'COALESCE(x.giaDongHo, dh_info.thanhTien, 0)', kind: 'num' },
          chenhLechKm: { expr: 'COALESCE(x.chenhLechKm, 0)', kind: 'num' },
          chenhLechChoPhep: { expr: 'CAST(x.chenhLechChoPhep AS NVARCHAR(50))', kind: 'text' },
          tyLeKhopLoTrinh: { expr: 'ISNULL(x.tyLeKhopLoTrinh, -1)', kind: 'num' },
          paymentMethod: { expr: "COALESCE(x.paymentMethod, 'cash')", kind: 'text' },
          discount: { expr: 'ISNULL(x.discount, 0)', kind: 'num' },
          tipAmount: { expr: 'ISNULL(x.tipAmount, 0)', kind: 'num' },
          totalFeeDisplay: { expr: 'COALESCE(x.totalFeeDisplay, x.giaGsm, 0)', kind: 'num' },
          totalPayDisplay: { expr: 'COALESCE(x.totalPayDisplay, x.veViGsm, 0)', kind: 'num' },
          tienKMApDung: { expr: 'CASE WHEN x.cuocDongHoId IS NOT NULL AND dh_info.id IS NOT NULL AND (COALESCE(x.totalFeeDisplay, x.giaGsm, 0) - COALESCE(x.totalPayDisplay, x.veViGsm, 0)) > 0 THEN (COALESCE(x.totalFeeDisplay, x.giaGsm, 0) - COALESCE(x.totalPayDisplay, x.veViGsm, 0)) ELSE 0 END', kind: 'num' },
          tienTipApDung: { expr: 'CASE WHEN x.cuocDongHoId IS NOT NULL AND dh_info.id IS NOT NULL THEN ISNULL(x.tipAmount, 0) ELSE 0 END', kind: 'num' },
          tienVeViGsmApDung: { expr: "CASE WHEN x.cuocDongHoId IS NOT NULL AND dh_info.id IS NOT NULL AND LOWER(LTRIM(RTRIM(ISNULL(x.paymentMethod, '')))) <> 'cash' THEN COALESCE(x.tienVeViGsmApDung, x.totalPayDisplay, x.veViGsm, 0) ELSE 0 END", kind: 'num' },
          trangThaiThu: { expr: 'x.loaiThuApDung', kind: 'text' },
          giamTru: { expr: 'CASE WHEN COALESCE(x.giaDongHo, dh_info.thanhTien, 0) > COALESCE(x.totalFeeDisplay, x.giaGsm, 0) THEN COALESCE(x.giaDongHo, dh_info.thanhTien, 0) - COALESCE(x.totalFeeDisplay, x.giaGsm, 0) ELSE 0 END', kind: 'num' },
          truyThu: { expr: 'CASE WHEN COALESCE(x.totalFeeDisplay, x.giaGsm, 0) > COALESCE(x.giaDongHo, dh_info.thanhTien, 0) THEN COALESCE(x.totalFeeDisplay, x.giaGsm, 0) - COALESCE(x.giaDongHo, dh_info.thanhTien, 0) ELSE 0 END', kind: 'num' },
          doanhThuThucTe: { expr: 'COALESCE(x.doanhThuThucTe, x.totalFeeDisplay, x.giaGsm, 0)', kind: 'num' },
        }, 'COALESCE(x.orderTime, x.thoiGianCuoc) DESC, x.id DESC', 'x.id DESC')}
        OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;`}

        DROP TABLE #XsmPt;
        DROP TABLE #XsmLc;
        DROP TABLE #XsmDhPlates;
        DROP TABLE #XsmShifts;
      `;
      const userAllowedRegions = (auth && !auth.isAdmin) ? (auth.allowedKhuVucs || []) : null;
      const [countRes, filterCountRes, checkerCountRes, fraudCountRes, dataRes, khongCheckerSet] = await Promise.all([
        countPromise,
        filterCountPromise,
        checkerCountPromise,
        fraudCountPromise,
        dataReq.query(dataSql),
        getKhongCheckerSet(pool, viewerCongTyId, normalizedNgay),
      ]);

      const countRow = countRes?.recordset?.[0] || {};
      const checkerCounts = checkerCountRes?.recordset?.[0] || {};
      const soCuocNghiGianLan = Number(fraudCountRes?.recordset?.[0]?.soCuocNghiGianLan || 0);
      let total = countRow.tongCuoc || 0;
      if (!isExport && filterCountRes) {
        total = filterCountRes.recordset?.[0]?.filteredTotal || 0;
      }
      if (isExport) {
        total = dataRes.recordset.length;
      }

      const stats = {
        tongCuoc: countRow.tongCuoc || 0,
        tongDoanhThu: countRow.tongDoanhThu || 0,
        tongVeVi: countRow.tongVeVi || 0,
        tongDoanhThuThucTe: countRow.tongDoanhThuThucTe || 0,
        tongTruTien: countRow.tongTruTien || 0,
        tongKmCoKhach: countRow.tongKm || 0,
        soCuocXanhSmQua5h: countRow.soCuocXanhSmQua5h || 0,
        soCuocXanhSmDaChuyenDi: countRow.soCuocXanhSmDaChuyenDi || 0,
        soCuocKhopDongHo: countRow.soCuocKhopDongHo || 0,
        soCuocChuaDo: countRow.soCuocChuaDo || 0,
        soCuocDaHuy: countRow.soCuocDaHuy || 0,
        soCuocVuotNguongKm: countRow.soCuocVuotNguongKm || 0,
        soCuocTrongNguongKm: countRow.soCuocTrongNguongKm || 0,
        tongDiscountApDung: countRow.tongDiscountApDung || 0,
        tongTipApDung: countRow.tongTipApDung || 0,
        tongVeViGsmApDung: countRow.tongVeViGsmApDung || 0,
        soCuocChecker: checkerCounts.soCuocChecker || 0,
        soCuocKhongChecker: checkerCounts.soCuocKhongChecker || 0,
        soCuocNghiGianLan,
      };

      const formattedData = dataRes.recordset.map((r: any) => {
        const isKhaiBaoKhongChecker = isVehicleKhongChecker(
          khongCheckerSet,
          r.driverVehiclePlate || r.bienKiemSoat,
          r.soTai,
          viewerCongTyId
        );
        const loaiChecker = isKhaiBaoKhongChecker ? 'Không Checker' : 'Checker';
        const loaiHinhChecker = isKhaiBaoKhongChecker ? 'KHÔNG CHECKER' : 'CHECKER';

        const rawKhuVuc = String(r.khuVuc || '').replace(/^Tỉnh\s+|^Thành phố\s+|^Thành Phố\s+/i, '').trim();
        const khuVucCa = String(r.khuVucCa || '').replace(/^Tỉnh\s+|^Thành phố\s+|^Thành Phố\s+/i, '').trim();
        const soTai = String(r.soTai || '');

        // Xác định khu vực chuẩn của cuốc xe:
        // 1. Ưu tiên hàng đầu: Lấy theo danh sách lên xuống ca (khuVucCa từ nhatKyCaXe / duLieuDanhSachLenCa)
        let resolvedRegion: string | null = null;
        if (khuVucCa) {
          if (khuVucCa.includes('Cà Mau')) resolvedRegion = 'Cà Mau';
          else if (khuVucCa.includes('Rạch Giá') || khuVucCa.includes('Kiên Giang')) resolvedRegion = 'Rạch Giá';
          else if (khuVucCa.includes('Phú Quốc')) resolvedRegion = 'Phú Quốc';
          else if (khuVucCa.includes('An Giang')) resolvedRegion = 'An Giang';
          else if (khuVucCa.includes('Cần Thơ')) resolvedRegion = 'Cần Thơ';
          else if (khuVucCa.includes('Bạc Liêu')) resolvedRegion = 'Bạc Liêu';
          else if (khuVucCa.includes('Vĩnh Long')) resolvedRegion = 'Vĩnh Long';
          else if (khuVucCa.includes('Sóc Trăng')) resolvedRegion = 'Sóc Trăng';
          else if (khuVucCa.includes('Hậu Giang')) resolvedRegion = 'Hậu Giang';
          else resolvedRegion = khuVucCa;
        }

        // 2. Nếu ca chưa có khu vực, suy theo tiền tố Số hiệu xe (Số tài xe)
        if (!resolvedRegion) {
          if (soTai.startsWith('CM')) resolvedRegion = 'Cà Mau';
          else if (soTai.startsWith('RG')) resolvedRegion = 'Rạch Giá';
          else if (soTai.startsWith('PQ')) resolvedRegion = 'Phú Quốc';
          else if (soTai.startsWith('AG')) resolvedRegion = 'An Giang';
          else if (soTai.startsWith('CT')) resolvedRegion = 'Cần Thơ';
          else if (soTai.startsWith('BL')) resolvedRegion = 'Bạc Liêu';
          else if (soTai.startsWith('VL')) resolvedRegion = 'Vĩnh Long';
          else if (soTai.startsWith('ST')) resolvedRegion = 'Sóc Trăng';
          else if (soTai.startsWith('HG')) resolvedRegion = 'Hậu Giang';
        }

        // 3. Fallback cuối: rawKhuVuc đã lưu trong DB (tuyệt đối không dùng pickUpAddress/dropOffAddress)
        if (!resolvedRegion) {
          if (rawKhuVuc.includes('Cà Mau')) resolvedRegion = 'Cà Mau';
          else if (rawKhuVuc.includes('Rạch Giá') || rawKhuVuc.includes('Kiên Giang')) resolvedRegion = 'Rạch Giá';
          else if (rawKhuVuc.includes('Phú Quốc')) resolvedRegion = 'Phú Quốc';
          else if (rawKhuVuc.includes('An Giang')) resolvedRegion = 'An Giang';
          else if (rawKhuVuc.includes('Cần Thơ')) resolvedRegion = 'Cần Thơ';
          else if (rawKhuVuc.includes('Bạc Liêu')) resolvedRegion = 'Bạc Liêu';
          else if (rawKhuVuc.includes('Vĩnh Long')) resolvedRegion = 'Vĩnh Long';
          else if (rawKhuVuc.includes('Sóc Trăng')) resolvedRegion = 'Sóc Trăng';
          else if (rawKhuVuc.includes('Hậu Giang')) resolvedRegion = 'Hậu Giang';
          else resolvedRegion = rawKhuVuc || null;
        }

        if (userAllowedRegions && userAllowedRegions.length > 0) {
          const isAllowed = resolvedRegion && userAllowedRegions.some(reg => resolvedRegion.includes(reg));

          const isChuyenDi = Boolean(r.isQua5h && r.ngayGoc && r.caDoiSoat && r.caDoiSoat !== r.ngayGoc && (normalizedNgay ? r.ngayGoc === normalizedNgay : true));
          const isReset = Boolean(r.isHuy || !r.cuocDongHoId || isChuyenDi);

          return {
            ...r,
            loaiChecker,
            loaiHinhChecker,
            kmThucTe: r.kmThucTe != null ? Number(r.kmThucTe) : null,
            giaDongHo: r.giaDongHo != null ? Number(r.giaDongHo) : null,
            chenhLechKm: r.chenhLechKm != null ? Number(r.chenhLechKm) : null,
            chenhLechChoPhep: r.chenhLechChoPhep || null,
            isVuotNguongKm: r.isVuotNguongKm === true || r.isVuotNguongKm === 1,
            isManualMatch: r.isManualMatch === true || r.isManualMatch === 1,
            doanhThuThucTe: isReset ? 0 : (r.doanhThuThucTe != null ? Number(r.doanhThuThucTe) : (r.isVuotNguongKm ? Number(r.giaDongHo ?? 0) : Number(r.totalFeeDisplay ?? r.giaGsm ?? 0))),
            tienKMApDung: isReset ? 0 : Number(r.tienKMApDung != null ? r.tienKMApDung : Math.max(0, Number(r.totalFeeDisplay ?? r.giaGsm ?? 0) - Number(r.totalPayDisplay ?? r.veViGsm ?? 0))),
            tienTipApDung: isReset ? 0 : Number(r.tienTipApDung ?? r.tipAmount ?? 0),
            customVeViGsmApDung: r.customVeViGsmApDung != null ? Number(r.customVeViGsmApDung) : null,
            tienVeViGsmApDung: isReset
              ? 0
              : r.customVeViGsmApDung != null
              ? Number(r.customVeViGsmApDung)
              : (r.paymentMethod || '').trim().toLowerCase() === 'cash'
              ? 0
              : Number(r.tienVeViGsmApDung ?? r.totalPayDisplay ?? r.veViGsm ?? 0),
            khuVucGoc: rawKhuVuc || r.khuVuc,
            khuVuc: isAllowed ? resolvedRegion : 'Khu vực khác',
            isKhuVucKhac: !isAllowed,
            nghiGianLan: (!r.isHuy && fraudMap.get(Number(r.id))) || null,
          };
        }

        const isChuyenDi = Boolean(r.isQua5h && r.ngayGoc && r.caDoiSoat && r.caDoiSoat !== r.ngayGoc && (normalizedNgay ? r.ngayGoc === normalizedNgay : true));
        const isReset = Boolean(r.isHuy || !r.cuocDongHoId || isChuyenDi);

        return {
          ...r,
          loaiChecker,
          loaiHinhChecker,
          kmThucTe: r.kmThucTe != null ? Number(r.kmThucTe) : null,
          giaDongHo: r.giaDongHo != null ? Number(r.giaDongHo) : null,
          chenhLechKm: r.chenhLechKm != null ? Number(r.chenhLechKm) : null,
          chenhLechChoPhep: r.chenhLechChoPhep || null,
          isVuotNguongKm: r.isVuotNguongKm === true || r.isVuotNguongKm === 1,
          isManualMatch: r.isManualMatch === true || r.isManualMatch === 1,
          doanhThuThucTe: isReset ? 0 : (r.doanhThuThucTe != null ? Number(r.doanhThuThucTe) : (r.isVuotNguongKm ? Number(r.giaDongHo ?? 0) : Number(r.totalFeeDisplay ?? r.giaGsm ?? 0))),
          tienKMApDung: isReset ? 0 : Number(r.tienKMApDung != null ? r.tienKMApDung : Math.max(0, Number(r.totalFeeDisplay ?? r.giaGsm ?? 0) - Number(r.totalPayDisplay ?? r.veViGsm ?? 0))),
          tienTipApDung: isReset ? 0 : Number(r.tienTipApDung ?? r.tipAmount ?? 0),
          customVeViGsmApDung: r.customVeViGsmApDung != null ? Number(r.customVeViGsmApDung) : null,
          tienVeViGsmApDung: isReset
            ? 0
            : r.customVeViGsmApDung != null
            ? Number(r.customVeViGsmApDung)
            : (r.paymentMethod || '').trim().toLowerCase() === 'cash'
            ? 0
            : Number(r.tienVeViGsmApDung ?? r.totalPayDisplay ?? r.veViGsm ?? 0),
          khuVucGoc: rawKhuVuc || r.khuVuc,
          khuVuc: resolvedRegion || rawKhuVuc || r.khuVuc,
          isKhuVucKhac: false,
          nghiGianLan: (!r.isHuy && fraudMap.get(Number(r.id))) || null,
        };
      });

      const finalData = formattedData;

      let returnedKhuVucs: string[] = [];
      if (userAllowedRegions && userAllowedRegions.length > 0) {
        returnedKhuVucs = [...userAllowedRegions, 'Khu vực khác'];
      } else {
        returnedKhuVucs = ['Cà Mau', 'Rạch Giá', 'Phú Quốc', 'Vĩnh Long', 'Cần Thơ', 'Bạc Liêu', 'Hậu Giang', 'Sóc Trăng', 'An Giang', 'Khu vực khác'];
      }

      return {
        success: true,
        tab,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1,
        data: finalData,
        stats,
        khuVucs: returnedKhuVucs,
      };
    }

    // ============================================================
    // 7. TAB: TỔNG HỢP DOANH THU (THEO XE & LÁI XE TỪ CUỐC XE ĐỒNG HỒ THÔ)
    // ============================================================
    if (tab === 'tong-hop-doanh-thu') {
      const ngayCheckerVal = normalizedNgay || (startWindow ? `${startWindow.getFullYear()}-${String(startWindow.getMonth() + 1).padStart(2, '0')}-${String(startWindow.getDate()).padStart(2, '0')}` : '');
      const baseCacheKey = `tonghop-base|${authScopeKey}|${ngayCheckerVal}|${requestedKhuVuc || 'ALL'}`;
      let baseData: any = !noCache ? getTongHopBaseCache(baseCacheKey) : null;

      if (!baseData) {
        // Dữ liệu Real-time động từ cuốc xe đồng hồ, hợp đồng, xanh SM, VNPAY, app KH và nhật ký lên ca
        if (normalizedNgay) {
          try {
            const gSyncMap: Map<string, string | number> = (globalThis as any).__syncedHopDongCaMap || ((globalThis as any).__syncedHopDongCaMap = new Map());
            const checkSyncRes = await pool.request()
              .input('ca', sql.VarChar(20), normalizedNgay)
              .query(`
                SELECT
                  ISNULL(MAX(chotId), -1) AS maxChotId,
                  ISNULL(MAX(id), 0) AS maxRowId,
                  COUNT(1) AS rowCnt
                FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] WITH (NOLOCK)
                WHERE isLatest = 1 AND ngayDoiSoat = TRY_CAST(@ca AS DATE)
              `);
            const sr = checkSyncRes.recordset[0] || {};
            const rowCnt = Number(sr.rowCnt || 0);
            const syncSig = `${sr.maxChotId ?? -1}_${sr.maxRowId ?? 0}_${rowCnt}`;
            if (rowCnt > 0 && gSyncMap.get(normalizedNgay) !== syncSig) {
              gSyncMap.set(normalizedNgay, syncSig);
              await capNhatTruyThuHopDongDaGhep(pool, normalizedNgay).catch(() => {});
            }
          } catch {}
        }

        const conditions: string[] = ['1=1'];

        if (allowedKhuVucs && allowedKhuVucs.length > 0) {
          const pList = allowedKhuVucs.map((kv, i) => {
            const p = `authKv_${i}`;
            dataReq.input(p, sql.NVarChar, `%${kv}%`);
            return buildRegionCondition(kv, p);
          });
          if (auth?.congTyId) {
            dataReq.input('authCongTyId', sql.Int, auth.congTyId);
            dataReq.input('authUsername', sql.NVarChar, auth.user?.tenDangNhap || '');
            conditions.push(buildSqlStrictCompanyFilterForDh('dh', auth.congTyId, 'authCongTyId'));
          } else if (auth?.user?.tenDangNhap) {
            dataReq.input('authUsername', sql.NVarChar, auth.user.tenDangNhap);
            conditions.push(`((ISNULL(LTRIM(RTRIM(dh.soHieu)), '') <> '' AND (${pList.join(' OR ')})) OR ((ISNULL(LTRIM(RTRIM(dh.soHieu)), '') = '') AND dh.nguoiTao = @authUsername) OR (dh.nguoiTao IS NULL AND (${pList.join(' OR ')})))`);
          } else {
            conditions.push(`(${pList.join(' OR ')})`);
          }
        } else if (allowedKhuVucs && allowedKhuVucs.length === 0) {
          conditions.push('1=0');
        }

        if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
          conditions.push(buildRegionCondition(requestedKhuVuc, 'khuVuc'));
          dataReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
        }

        if (normalizedNgay) {
          conditions.push(`(
            caDoiSoat = @ngayDoiSoat 
            OR (ngayGoc = @ngayDoiSoat AND ISNULL(isQua5h, 0) = 1)
            OR (
              caDoiSoat IS NULL 
              AND ISNULL(isQua5h, 0) = 0
              AND batDau >= @startWindow 
              AND batDau < @endWindow
            )
          )`);
          dataReq.input('ngayDoiSoat', sql.VarChar, normalizedNgay);
        } else {
          dataReq.input('ngayDoiSoat', sql.VarChar, null);
        }

        const dhWhereClause = conditions.join(' AND ').replace(/(?<![\.\w])(soHieu|bienSo|diemDau|diemCuoi|batDau|loaiCuoc|maHopDong|maCuoc|isTruCuoc|caDoiSoat|ngayGoc|isQua5h)\b/g, 'dh.$1');

        const shiftRegionConditions: string[] = [];
        const lenCaRegionConditions: string[] = [];
        if (allowedKhuVucs && allowedKhuVucs.length > 0) {
          const pList = allowedKhuVucs.map((kv, i) => buildShiftRegionCondition(kv, `authKv_${i}`));
          shiftRegionConditions.push(`(${pList.join(' OR ')})`);
          const lcList = allowedKhuVucs.map((kv, i) => buildLenCaRegionCondition(kv, `authKv_${i}`));
          lenCaRegionConditions.push(`(${lcList.join(' OR ')})`);
        }
        if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
          shiftRegionConditions.push(buildShiftRegionCondition(requestedKhuVuc, 'khuVuc'));
          lenCaRegionConditions.push(buildLenCaRegionCondition(requestedKhuVuc, 'khuVuc'));
        }
        const shiftRegionClause = shiftRegionConditions.length > 0 ? shiftRegionConditions.join(' AND ') : '1=1';
        const lenCaRegionClause = lenCaRegionConditions.length > 0 ? lenCaRegionConditions.join(' AND ') : '1=1';

        const aggregateSql = `
        DROP TABLE IF EXISTS #ActiveShifts;
        DROP TABLE IF EXISTS #AllShifts;
        DROP TABLE IF EXISTS #ShiftHd;
        DROP TABLE IF EXISTS #ShiftXsm;
        DROP TABLE IF EXISTS #ShiftApp;
        DROP TABLE IF EXISTS #ShiftVnp;
        DROP TABLE IF EXISTS #ShiftPt;
        DROP TABLE IF EXISTS #VehiclesWithTrips;

        -- 0. Materialize shift-only reference tables (chỉ truy vấn dữ liệu trong ca làm việc đó)
        SELECT id, maHopDong, cuocDongHoId, isHuy, loaiHopDong, soTai, khuVuc, tienKhuyenMai, khachDoiTuong, isGianLan, giaHopDong, gioChoQuyDinh
        INTO #ShiftHd
        FROM [checker-namthang].[dbo].[duLieuHopDongTour] WITH (NOLOCK)
        WHERE (@ngayDoiSoat IS NULL OR caDoiSoat = @ngayDoiSoat OR ngayGoc = @ngayDoiSoat OR (thoiGianBatDau >= @startWindow AND thoiGianBatDau < @endWindow));
        CREATE INDEX IX_ShiftHd_Ma ON #ShiftHd(maHopDong);
        CREATE INDEX IX_ShiftHd_DhId ON #ShiftHd(cuocDongHoId) WHERE cuocDongHoId IS NOT NULL;

        SELECT id, cuocDongHoId, orderId, isVuotNguongKm, totalFeeDisplay, giaGsm, totalPayDisplay, veViGsm, tienVeViGsmApDung, paymentMethod, tipAmount, discount
        INTO #ShiftXsm
        FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK)
        WHERE (@ngayDoiSoat IS NULL OR caDoiSoat = @ngayDoiSoat OR ngayGoc = @ngayDoiSoat OR (orderTime >= @startWindow AND orderTime < @endWindow));
        CREATE INDEX IX_ShiftXsm_Id ON #ShiftXsm(id);
        CREATE INDEX IX_ShiftXsm_DhId ON #ShiftXsm(cuocDongHoId) WHERE cuocDongHoId IS NOT NULL;
        CREATE INDEX IX_ShiftXsm_Order ON #ShiftXsm(orderId) WHERE orderId IS NOT NULL;

        SELECT id, cuocDongHoId, maCuocApp, doanhThuThucTe, isVuotNguongKm, giaApp, tienKhuyenMai
        INTO #ShiftApp
        FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK)
        WHERE (@ngayDoiSoat IS NULL OR caDoiSoat = @ngayDoiSoat OR ngayGoc = @ngayDoiSoat OR (thoiGianDatXe >= @startWindow AND thoiGianDatXe < @endWindow));
        CREATE INDEX IX_ShiftApp_Id ON #ShiftApp(id);
        CREATE INDEX IX_ShiftApp_DhId ON #ShiftApp(cuocDongHoId) WHERE cuocDongHoId IS NOT NULL;
        CREATE INDEX IX_ShiftApp_Ma ON #ShiftApp(maCuocApp) WHERE maCuocApp IS NOT NULL;

        SELECT id, cuocDongHoId, idHeThong, maGiaoDich, isVuotNguongKm, veViVnpay, doanhThuVnpay
        INTO #ShiftVnp
        FROM [checker-namthang].[dbo].[duLieuCuocVnpay] WITH (NOLOCK)
        WHERE (@ngayDoiSoat IS NULL OR caDoiSoat = @ngayDoiSoat OR ngayGoc = @ngayDoiSoat OR (thoiGianGiaoDich >= @startWindow AND thoiGianGiaoDich < @endWindow));
        CREATE INDEX IX_ShiftVnp_Id ON #ShiftVnp(id);
        CREATE INDEX IX_ShiftVnp_DhId ON #ShiftVnp(cuocDongHoId) WHERE cuocDongHoId IS NOT NULL;

        SELECT id,
          CASE WHEN soTai IS NULL OR LTRIM(RTRIM(soTai)) IN ('', '-', N'—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(soTai)) END AS soTai,
          CASE WHEN bienKiemSoat IS NULL OR LTRIM(RTRIM(bienKiemSoat)) IN ('', '-', N'—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(bienKiemSoat)) END AS bienKiemSoat
        INTO #ShiftPt
        FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK);
        CREATE INDEX IX_ShiftPt_SoTai ON #ShiftPt(soTai) WHERE soTai IS NOT NULL;
        CREATE INDEX IX_ShiftPt_Bks ON #ShiftPt(bienKiemSoat) WHERE bienKiemSoat IS NOT NULL;

        -- 1. Materialize #ActiveShifts
        SELECT 
          CASE WHEN lc.soTai IS NULL OR LTRIM(RTRIM(lc.soTai)) IN ('', '-', N'—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(lc.soTai)) END AS soTai,
          CASE WHEN lc.bienKiemSoat IS NULL OR LTRIM(RTRIM(lc.bienKiemSoat)) IN ('', '-', N'—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(lc.bienKiemSoat)) END AS bienKiemSoat,
          NULLIF(lc.cleanBks, '') AS cleanBks,
          lc.thoiGianLenCa AS thoiGianBatDau,
          lc.thoiGianTraCa AS thoiGianKetThuc,
          ${sqlNormalizeDriverCode('lc.maTaiXe')} AS maTaiXe,
          lc.hoTenTaiXe,
          lc.loaiHinhHopTac,
          lc.hinhThucKinhDoanh,
          lc.hinhThucLuong,
          lc.soCho,
          CASE WHEN lc.trangThaiCa LIKE N'%xuống%' THEN N'Xuống ca' ELSE N'Lên ca' END AS trangThaiCa,
          lc.lyDoXuongCa,
          lc.khuVuc
        INTO #ActiveShifts
        FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
        WHERE (lc.trangThaiCa IS NULL OR lc.trangThaiCa NOT LIKE N'%xuống%')
          ${startWindow && endWindow ? 'AND (lc.thoiGianLenCa IS NULL OR lc.thoiGianLenCa < @endWindow) AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa >= DATEADD(HOUR, -6, @startWindow))' : ''}
          AND ${lenCaRegionClause}
        UNION ALL
        SELECT 
          CASE WHEN COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) IS NULL OR LTRIM(RTRIM(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai))) IN ('', '-', N'—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai))) END AS soTai,
          CASE WHEN pt.bienKiemSoat IS NULL OR LTRIM(RTRIM(pt.bienKiemSoat)) IN ('', '-', N'—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(pt.bienKiemSoat)) END AS bienKiemSoat,
          NULLIF(pt.cleanBks, '') AS cleanBks,
          nk.thoiGianBatDau,
          COALESCE(
            nk.thoiGianKetThuc,
            (
              SELECT MIN(n2.thoiGianBatDau)
              FROM [qlpt-namthang].[dbo].[nhatKyCaXe] n2 WITH (NOLOCK)
              WHERE n2.phuongTienId = nk.phuongTienId
                AND n2.ngayXoa IS NULL
                AND n2.id > nk.id
                AND n2.thoiGianBatDau >= nk.thoiGianBatDau
                AND n2.thoiGianKetThuc IS NULL
            )
          ) AS thoiGianKetThuc,
          ${sqlNormalizeDriverCode('nk.maTaiXe')} AS maTaiXe,
          COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen, N'') AS hoTenTaiXe,
          nk.loaiHinhHopTac,
          nk.hinhThucKinhDoanh,
          nk.hinhThucLuong,
          pt.soCho,
          CASE WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.trangThai LIKE N'%xuống%' THEN N'Xuống ca' ELSE N'Lên ca' END AS trangThaiCa,
          nk.lyDo AS lyDoXuongCa,
          nk.khuVuc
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
          AND (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)
          ${startWindow && endWindow ? 'AND nk.thoiGianBatDau < @endWindow AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc >= DATEADD(HOUR, -6, @startWindow))' : ''}
          AND ${shiftRegionClause};

        CREATE CLUSTERED INDEX IX_Temp_Shifts ON #ActiveShifts(soTai, thoiGianBatDau);
        CREATE NONCLUSTERED INDEX IX_Temp_Shifts_BS ON #ActiveShifts(bienKiemSoat, thoiGianBatDau);
        CREATE NONCLUSTERED INDEX IX_Temp_Shifts_CBS ON #ActiveShifts(cleanBks, thoiGianBatDau);

        -- 2. Materialize #AllShifts (Khớp 100% với Danh sách lên xuống ca theo chuẩn nửa mở [@startWindow, @endWindow))
        SELECT 
          CASE WHEN lc.soTai IS NULL OR LTRIM(RTRIM(lc.soTai)) IN ('', '-', N'—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(lc.soTai)) END AS soTai,
          CASE WHEN lc.bienKiemSoat IS NULL OR LTRIM(RTRIM(lc.bienKiemSoat)) IN ('', '-', N'—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(lc.bienKiemSoat)) END AS bienKiemSoat,
          NULLIF(lc.cleanBks, '') AS cleanBks,
          CASE WHEN lc.trangThaiCa LIKE N'%xuống%' THEN NULL ELSE ${sqlNormalizeDriverCode('lc.maTaiXe')} END AS maTaiXe,
          CASE WHEN lc.trangThaiCa LIKE N'%xuống%' THEN NULL ELSE lc.hoTenTaiXe END AS hoTenTaiXe,
          lc.loaiHinhHopTac,
          lc.hinhThucKinhDoanh,
          lc.hinhThucLuong,
          lc.soCho,
          CASE WHEN lc.trangThaiCa LIKE N'%xuống%' THEN 'XUONG_CA' ELSE 'LEN_CA' END AS trangThaiCa,
          lc.lyDoXuongCa,
          lc.khuVuc,
          lc.thoiGianLenCa AS thoiGianBatDau
        INTO #AllShifts
        FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
        WHERE (
          ( lc.thoiGianLenCa >= @startWindow AND lc.thoiGianLenCa < @endWindow )
          OR ( lc.thoiGianLenCa < @endWindow AND (lc.thoiGianTraCa > @startWindow OR lc.thoiGianTraCa IS NULL) )
        )
        AND (
          (lc.soTai IS NOT NULL AND LTRIM(RTRIM(lc.soTai)) NOT IN ('', '-', N'—', 'null', 'undefined'))
          OR (lc.bienKiemSoat IS NOT NULL AND LTRIM(RTRIM(lc.bienKiemSoat)) NOT IN ('', '-', N'—', 'null', 'undefined'))
        )
        AND ${lenCaRegionClause}
        UNION ALL
        SELECT 
          CASE WHEN COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) IS NULL OR LTRIM(RTRIM(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai))) IN ('', '-', N'—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai))) END AS soTai,
          CASE WHEN pt.bienKiemSoat IS NULL OR LTRIM(RTRIM(pt.bienKiemSoat)) IN ('', '-', N'—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(pt.bienKiemSoat)) END AS bienKiemSoat,
          NULLIF(pt.cleanBks, '') AS cleanBks,
          CASE WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN NULL ELSE ${sqlNormalizeDriverCode('nk.maTaiXe')} END AS maTaiXe,
          CASE WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN NULL ELSE COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen, N'') END AS hoTenTaiXe,
          nk.loaiHinhHopTac,
          nk.hinhThucKinhDoanh,
          nk.hinhThucLuong,
          pt.soCho,
          CASE WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN 'XUONG_CA' ELSE 'LEN_CA' END AS trangThaiCa,
          nk.lyDo AS lyDoXuongCa,
          nk.khuVuc,
          nk.thoiGianBatDau AS thoiGianBatDau
        FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK)
        LEFT JOIN [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK) ON nk.phuongTienId = pt.id
        LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv WITH (NOLOCK)
          ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt WITH (NOLOCK)
          ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
          AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt WITH (NOLOCK) ON nk.taiXeId = dt.id
        WHERE nk.ngayXoa IS NULL
          AND (
          (COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) IS NOT NULL AND LTRIM(RTRIM(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai))) NOT IN ('', '-', N'—', 'null', 'undefined'))
          OR (pt.bienKiemSoat IS NOT NULL AND LTRIM(RTRIM(pt.bienKiemSoat)) NOT IN ('', '-', N'—', 'null', 'undefined'))
        )
          AND (
            ( nk.thoiGianBatDau >= @startWindow AND nk.thoiGianBatDau < @endWindow )
            OR ( nk.thoiGianBatDau < @endWindow AND (nk.thoiGianKetThuc > @startWindow OR nk.thoiGianKetThuc IS NULL) )
          )
          AND ${shiftRegionClause};

        CREATE CLUSTERED INDEX IX_Temp_AllShifts ON #AllShifts(soTai, trangThaiCa, thoiGianBatDau);
        CREATE NONCLUSTERED INDEX IX_Temp_AllShifts_BS ON #AllShifts(cleanBks, trangThaiCa, thoiGianBatDau);

        SELECT DISTINCT
          CASE WHEN dh.soHieu IS NULL OR LTRIM(RTRIM(dh.soHieu)) IN ('', '-', N'—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(dh.soHieu)) END AS soHieu,
          CASE WHEN dh.bienSo IS NULL OR LTRIM(RTRIM(dh.bienSo)) IN ('', '-', N'—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(dh.bienSo)) END AS bienSo,
          NULLIF(dh.cleanBienSo, '') AS cleanBks
        INTO #VehiclesWithTrips
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
        WHERE ${dhWhereClause};

        CREATE INDEX IX_VT_SH ON #VehiclesWithTrips(soHieu) WHERE soHieu IS NOT NULL;
        CREATE INDEX IX_VT_BKS ON #VehiclesWithTrips(cleanBks) WHERE cleanBks IS NOT NULL;

        -- 3. Main Query
        ;WITH CuocDetail AS (
          SELECT 
            dh.id,
            COALESCE(
              CASE WHEN dh.soHieu IS NULL OR LTRIM(RTRIM(dh.soHieu)) IN ('', '-', N'—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(dh.soHieu)) END,
              pt_check.soTai,
              s.soTai
            ) AS soHieu,
            COALESCE(
              CASE WHEN dh.bienSo IS NULL OR LTRIM(RTRIM(dh.bienSo)) IN ('', '-', N'—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(dh.bienSo)) END,
              pt_check.bienKiemSoat,
              s.bienKiemSoat
            ) AS bienSo,
            dh.batDau,
            dh.ketThuc,
            ISNULL(dh.tongKm, 0) AS tongKm,
            ISNULL(dh.kmCoKhach, 0) AS kmCoKhach,
            ISNULL(dh.thanhTien, 0) AS thanhTien,
            ISNULL(dh.isTruCuoc, 0) AS isTruCuoc,
            ISNULL(dh.isQua5h, 0) AS isQua5h,
            CASE
              WHEN ISNULL(dh.isTruCuoc, 0) = 1 THEN 1
              WHEN ISNULL(dh.isQua5h, 0) = 1 AND @ngayDoiSoat IS NOT NULL AND ISNULL(dh.caDoiSoat, '') <> @ngayDoiSoat THEN 1
              ELSE 0
            END AS isCuocBiTruTrongCa,
            dh.loaiCuoc,
            dh.maHopDong,
            ISNULL(hd.isHuy, 0) AS isHopDongHuy,
            dh.giaHopDong,
            CASE WHEN (hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%') THEN 1 ELSE 0 END AS isChienLuocPq,
            COALESCE(dh.idXanhSm, xsm.id) AS idXanhSm,
            dh.idCuocApp,
            COALESCE(dh.idCuocVnpay, vnp.id) AS idCuocVnpay,
            CASE 
              WHEN ISNULL(dh.isTruCuoc, 0) = 1 THEN 0
              WHEN ISNULL(dh.isQua5h, 0) = 1 AND dh.caDoiSoat <> @ngayDoiSoat THEN 0
              WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%' THEN 0
              WHEN COALESCE(NULLIF(s.hoTenTaiXe, N''), CASE WHEN dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '' THEN dh.hoTenTaiXe END) IS NULL THEN 0
              WHEN xsm.id IS NOT NULL THEN CASE WHEN ISNULL(xsm.isVuotNguongKm, 0) = 1 THEN ISNULL(dh.thanhTien, 0) ELSE ISNULL(xsm.totalFeeDisplay, ISNULL(xsm.giaGsm, ISNULL(dh.thanhTien, 0))) END
          WHEN vnp.id IS NOT NULL THEN CASE WHEN ISNULL(vnp.isVuotNguongKm, 0) = 1 THEN ISNULL(dh.thanhTien, 0) ELSE ISNULL(vnp.veViVnpay, ISNULL(vnp.doanhThuVnpay, ISNULL(dh.thanhTien, 0))) END
              WHEN dh.maHopDong IS NOT NULL AND (
                ISNULL(hd.isHuy, 0) = 1
                OR (
                  ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20
                  AND NOT ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))
                )
              ) THEN 
                CASE 
                  WHEN (dh.idCuocApp IS NOT NULL OR app.id IS NOT NULL) THEN COALESCE(NULLIF(app.doanhThuThucTe, 0), NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.thanhTien, 0))
                  ELSE ISNULL(dh.thanhTien, 0)
                END
              WHEN dh.maHopDong IS NOT NULL THEN COALESCE(NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0))
              ELSE COALESCE(NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.thanhTien, 0))
            END AS doanhThuThucTe,
            (
              CASE 
                WHEN dh.maHopDong IS NOT NULL
                  AND ISNULL(hd.isHuy, 0) = 0
                  AND dh.idXanhSm IS NULL AND xsm.id IS NULL AND dh.orderIdXanhSm IS NULL
                  AND dh.idCuocVnpay IS NULL AND vnp.id IS NULL AND dh.maCuocVnpay IS NULL
                  AND (ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))) THEN
                  (CASE WHEN dh.thanhTien > ISNULL(dh.giaHopDong, 0) THEN dh.thanhTien - ISNULL(dh.giaHopDong, 0) ELSE 0 END)
                  +
                  COALESCE(
                    NULLIF(hd.tienKhuyenMai, 0),
                    CASE 
                      WHEN hd.khachDoiTuong IS NOT NULL 
                           AND LTRIM(RTRIM(hd.khachDoiTuong)) NOT IN ('', '-', '—', 'null', 'undefined')
                           AND ISNULL(hd.isGianLan, 0) = 0
                      THEN ROUND(((ISNULL(dh.giaHopDong, ISNULL(hd.giaHopDong, 0)) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15) / 1000.0, 0) * 1000
                      ELSE 0
                    END,
                    0
                  )
                ELSE 0
              END
            ) AS truChenhLechHopDong,
            CASE WHEN ISNULL(dh.isTruCuoc, 0) = 1 AND ISNULL(dh.isQua5h, 0) = 0 AND (dh.lyDoTruCuoc IS NULL OR dh.lyDoTruCuoc NOT LIKE N'%quá 5h%') THEN ISNULL(dh.thanhTien, 0) ELSE 0 END AS truCupCo,
            CASE 
              WHEN dh.idCuocApp IS NOT NULL 
                AND dh.idXanhSm IS NULL AND xsm.id IS NULL
                AND dh.idCuocVnpay IS NULL AND vnp.id IS NULL
                AND NOT (dh.maHopDong IS NOT NULL AND ISNULL(hd.isHuy, 0) = 0 AND (ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))))
                AND ISNULL(app.isVuotNguongKm, 0) = 0 AND dh.thanhTien > ISNULL(app.giaApp, 0)
              THEN dh.thanhTien - ISNULL(app.giaApp, 0)
              ELSE 0
            END AS truAppKhachHang,
            CASE 
              WHEN dh.maHopDong IS NOT NULL
                AND ISNULL(hd.isHuy, 0) = 0
                AND dh.idXanhSm IS NULL AND xsm.id IS NULL AND dh.orderIdXanhSm IS NULL
                AND dh.idCuocVnpay IS NULL AND vnp.id IS NULL AND dh.maCuocVnpay IS NULL
                AND (ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))) 
              THEN ISNULL(dh.tienTruyThuKm, 0)
              ELSE 0
            END AS truyThuKmHopDong,
            CASE 
              WHEN (dh.idXanhSm IS NOT NULL OR xsm.id IS NOT NULL) AND ISNULL(xsm.isVuotNguongKm, 0) = 0 AND ISNULL(xsm.totalFeeDisplay, ISNULL(xsm.giaGsm, 0)) > dh.thanhTien
              THEN ISNULL(xsm.totalFeeDisplay, ISNULL(xsm.giaGsm, 0)) - dh.thanhTien
              ELSE 0
            END AS truyThuAppXanhSm,
            CASE 
              WHEN dh.idCuocApp IS NOT NULL 
                AND dh.idXanhSm IS NULL AND xsm.id IS NULL
                AND dh.idCuocVnpay IS NULL AND vnp.id IS NULL
                AND NOT (dh.maHopDong IS NOT NULL AND ISNULL(hd.isHuy, 0) = 0 AND (ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))))
                AND ISNULL(app.isVuotNguongKm, 0) = 0 AND ISNULL(app.giaApp, 0) > dh.thanhTien
              THEN ISNULL(app.giaApp, 0) - dh.thanhTien
              ELSE 0
            END AS truyThuAppKhachHang,
            CASE 
              WHEN (dh.idXanhSm IS NOT NULL OR xsm.id IS NOT NULL)
              THEN COALESCE(
                xsm.tienVeViGsmApDung,
                CASE WHEN LOWER(LTRIM(RTRIM(ISNULL(xsm.paymentMethod, '')))) <> 'cash'
                     THEN ISNULL(xsm.totalPayDisplay, ISNULL(xsm.veViGsm, 0))
                     ELSE 0
                END
              ) + ISNULL(xsm.tipAmount, 0)
              ELSE 0
            END AS tienVeViTipGsmApDung,
            CASE WHEN ISNULL(dh.isQua5h, 0) = 1 OR (ISNULL(dh.isTruCuoc, 0) = 1 AND dh.lyDoTruCuoc LIKE N'%quá 5h%') THEN ISNULL(dh.thanhTien, 0) ELSE 0 END AS truCuocQua5h,
            CASE 
              WHEN (dh.idXanhSm IS NOT NULL OR xsm.id IS NOT NULL) 
              THEN CASE 
                WHEN (ISNULL(xsm.totalFeeDisplay, ISNULL(xsm.giaGsm, 0)) - ISNULL(xsm.totalPayDisplay, ISNULL(xsm.veViGsm, 0))) > 0 
                THEN (ISNULL(xsm.totalFeeDisplay, ISNULL(xsm.giaGsm, 0)) - ISNULL(xsm.totalPayDisplay, ISNULL(xsm.veViGsm, 0)))
                ELSE ISNULL(xsm.discount, 0) 
              END 
              ELSE 0 
            END AS truKhuyenMaiGsm,
            CASE 
              WHEN (dh.idCuocApp IS NOT NULL OR app.id IS NOT NULL)
                AND dh.idXanhSm IS NULL AND xsm.id IS NULL
                AND dh.idCuocVnpay IS NULL AND vnp.id IS NULL
                AND NOT (dh.maHopDong IS NOT NULL AND ISNULL(hd.isHuy, 0) = 0 AND (ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))))
              THEN ISNULL(app.tienKhuyenMai, 0) 
              ELSE 0 
            END AS truKhuyenMaiAppKhach,
            CASE 
              WHEN dh.maHopDong IS NOT NULL 
                AND ISNULL(hd.isHuy, 0) = 0
                AND dh.idXanhSm IS NULL AND xsm.id IS NULL AND dh.orderIdXanhSm IS NULL
                AND dh.idCuocVnpay IS NULL AND vnp.id IS NULL AND dh.maCuocVnpay IS NULL
                AND (ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))) 
              THEN (
                CASE 
                  WHEN ISNULL(dh.thanhTien, 0) > 0 AND ISNULL(dh.giaHopDong, ISNULL(hd.giaHopDong, 0)) > ISNULL(dh.thanhTien, 0)
                  THEN ISNULL(dh.giaHopDong, ISNULL(hd.giaHopDong, 0)) - ISNULL(dh.thanhTien, 0)
                  ELSE 0
                END
                +
                COALESCE(
                  NULLIF(dh.tienTruyThuChenhLech, 0),
                  CASE 
                    WHEN dh.thucThu IS NOT NULL 
                         AND dh.thucThu > 0
                         AND ABS(dh.thucThu - dh.thanhTien) > 1
                         AND dh.thucThu > (
                           ISNULL(dh.giaHopDong, ISNULL(hd.giaHopDong, 0)) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)
                           - CASE 
                               WHEN hd.id IS NOT NULL THEN
                                 COALESCE(
                                   NULLIF(hd.tienKhuyenMai, 0),
                                   CASE 
                                     WHEN hd.khachDoiTuong IS NOT NULL 
                                          AND LTRIM(RTRIM(hd.khachDoiTuong)) NOT IN ('', '-', '—', 'null', 'undefined')
                                          AND ISNULL(hd.isGianLan, 0) = 0
                                     THEN ROUND(((ISNULL(dh.giaHopDong, ISNULL(hd.giaHopDong, 0)) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15) / 1000.0, 0) * 1000
                                     ELSE 0
                                   END,
                                   0
                                 )
                               ELSE 0
                             END
                         )
                    THEN dh.thucThu - (
                           ISNULL(dh.giaHopDong, ISNULL(hd.giaHopDong, 0)) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)
                           - CASE 
                               WHEN hd.id IS NOT NULL THEN
                                 COALESCE(
                                   NULLIF(hd.tienKhuyenMai, 0),
                                   CASE 
                                     WHEN hd.khachDoiTuong IS NOT NULL 
                                          AND LTRIM(RTRIM(hd.khachDoiTuong)) NOT IN ('', '-', '—', 'null', 'undefined')
                                          AND ISNULL(hd.isGianLan, 0) = 0
                                     THEN ROUND(((ISNULL(dh.giaHopDong, ISNULL(hd.giaHopDong, 0)) + ISNULL(dh.tienTruyThuKm, 0) + ISNULL(dh.tienTruyThuGioCho, 0)) * 0.15) / 1000.0, 0) * 1000
                                     ELSE 0
                                   END,
                                   0
                                 )
                               ELSE 0
                             END
                         )
                    ELSE 0
                  END,
                  0
                )
              )
              ELSE 0
            END AS truyThuThucThu,
            CASE 
              WHEN dh.maHopDong IS NOT NULL
                AND ISNULL(hd.isHuy, 0) = 0
                AND dh.idXanhSm IS NULL AND xsm.id IS NULL AND dh.orderIdXanhSm IS NULL
                AND dh.idCuocVnpay IS NULL AND vnp.id IS NULL AND dh.maCuocVnpay IS NULL
                AND (ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))) THEN
                COALESCE(
                  NULLIF(dh.tienTruyThuGioCho, 0),
                  CASE 
                    WHEN (ISNULL(hd.gioChoQuyDinh, 0) = 24 OR (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')) THEN
                      CASE 
                        WHEN DATEDIFF(MINUTE, COALESCE(dh.ckBatDau, dh.batDau), COALESCE(dh.ckKetThuc, dh.ketThuc)) > (CASE WHEN ISNULL(hd.gioChoQuyDinh, 0) = 24 THEN 1440 ELSE (ISNULL(hd.gioChoQuyDinh, 1) * 60) END) THEN
                          (FLOOR((DATEDIFF(MINUTE, COALESCE(dh.ckBatDau, dh.batDau), COALESCE(dh.ckKetThuc, dh.ketThuc)) - (CASE WHEN ISNULL(hd.gioChoQuyDinh, 0) = 24 THEN 1440 ELSE (ISNULL(hd.gioChoQuyDinh, 1) * 60) END)) / 60) * 50000)
                          + CASE 
                              WHEN (DATEDIFF(MINUTE, COALESCE(dh.ckBatDau, dh.batDau), COALESCE(dh.ckKetThuc, dh.ketThuc)) - (CASE WHEN ISNULL(hd.gioChoQuyDinh, 0) = 24 THEN 1440 ELSE (ISNULL(hd.gioChoQuyDinh, 1) * 60) END)) % 60 >= 36 THEN 50000
                              WHEN (DATEDIFF(MINUTE, COALESCE(dh.ckBatDau, dh.batDau), COALESCE(dh.ckKetThuc, dh.ketThuc)) - (CASE WHEN ISNULL(hd.gioChoQuyDinh, 0) = 24 THEN 1440 ELSE (ISNULL(hd.gioChoQuyDinh, 1) * 60) END)) % 60 >= 16 THEN 25000
                              ELSE 0
                            END
                        ELSE 0
                      END
                    WHEN ISNULL(hd.gioChoQuyDinh, 0) > 0 AND ISNULL(dh.thoiGianCho, 0) > (hd.gioChoQuyDinh * 60) THEN
                      (FLOOR((ISNULL(dh.thoiGianCho, 0) - (hd.gioChoQuyDinh * 60)) / 60) * 50000)
                      + CASE 
                          WHEN CAST(ISNULL(dh.thoiGianCho, 0) - (hd.gioChoQuyDinh * 60) AS INT) % 60 >= 36 THEN 50000
                          WHEN CAST(ISNULL(dh.thoiGianCho, 0) - (hd.gioChoQuyDinh * 60) AS INT) % 60 >= 16 THEN 25000
                          ELSE 0
                        END
                    ELSE 0
                  END,
                  0
                )
              ELSE 0
            END AS truyThuGioCho,
            CASE 
              WHEN (dh.idXanhSm IS NOT NULL OR xsm.id IS NOT NULL) AND ISNULL(xsm.isVuotNguongKm, 0) = 0 AND dh.thanhTien > ISNULL(xsm.totalFeeDisplay, ISNULL(xsm.giaGsm, 0))
              THEN dh.thanhTien - ISNULL(xsm.totalFeeDisplay, ISNULL(xsm.giaGsm, 0))
              ELSE 0
            END AS truAppXanhSm,
            CASE 
              WHEN dh.idCuocVnpay IS NOT NULL AND ISNULL(vnp.isVuotNguongKm, 0) = 0 AND ISNULL(vnp.veViVnpay, ISNULL(vnp.doanhThuVnpay, 0)) > dh.thanhTien
              THEN ISNULL(vnp.veViVnpay, ISNULL(vnp.doanhThuVnpay, 0)) - dh.thanhTien
              ELSE 0
            END AS truyThuAppVnpay,
            CASE 
              WHEN dh.idCuocVnpay IS NOT NULL AND ISNULL(vnp.isVuotNguongKm, 0) = 0 AND dh.thanhTien > ISNULL(vnp.veViVnpay, ISNULL(vnp.doanhThuVnpay, 0))
              THEN dh.thanhTien - ISNULL(vnp.veViVnpay, ISNULL(vnp.doanhThuVnpay, 0))
              ELSE 0
            END AS truAppVnpay,
            CASE 
              WHEN dh.idCuocVnpay IS NOT NULL 
              THEN ISNULL(vnp.veViVnpay, ISNULL(vnp.doanhThuVnpay, 0))
              ELSE 0
            END AS veViVnpay,
            CASE 
              WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%' THEN NULL
              WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '' THEN ${sqlNormalizeDriverCode('dh.maTaiXe')}
              ELSE COALESCE(NULLIF(s.maTaiXe, ''), ${sqlNormalizeDriverCode('dh.maTaiXe')})
            END AS maTaiXe,
            CASE 
              WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%' THEN NULL
              WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '' THEN dh.hoTenTaiXe
              ELSE COALESCE(NULLIF(s.hoTenTaiXe, N''), dh.hoTenTaiXe)
            END AS hoTenTaiXe,
            s.loaiHinhHopTac,
            s.hinhThucKinhDoanh,
            s.hinhThucLuong,
            s.soCho,
            CASE WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%' THEN N'Xuống ca' ELSE s.trangThaiCa END AS trangThaiCa,
            CASE WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%' THEN COALESCE(dh.ghiChuLaiXe, s.lyDoXuongCa) ELSE s.lyDoXuongCa END AS lyDoXuongCa,
            s.khuVuc,
            pt_check.id AS hasVehicleInSystem
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          OUTER APPLY (
            SELECT TOP 1 *
            FROM (
              SELECT * FROM #ShiftHd h WHERE dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong
              UNION ALL
              SELECT * FROM #ShiftHd h WHERE h.cuocDongHoId = dh.id
            ) u
          ) hd
          OUTER APPLY (
            SELECT TOP 1 *
            FROM (
              SELECT * FROM #ShiftXsm x WHERE dh.idXanhSm IS NOT NULL AND x.id = dh.idXanhSm
              UNION ALL
              SELECT * FROM #ShiftXsm x WHERE x.cuocDongHoId = dh.id
              UNION ALL
              SELECT * FROM #ShiftXsm x WHERE dh.orderIdXanhSm IS NOT NULL AND x.orderId = dh.orderIdXanhSm
            ) u
          ) xsm
          OUTER APPLY (
            SELECT TOP 1 *
            FROM (
              SELECT * FROM #ShiftApp a WHERE dh.idCuocApp IS NOT NULL AND a.id = dh.idCuocApp
              UNION ALL
              SELECT * FROM #ShiftApp a WHERE a.cuocDongHoId = dh.id
              UNION ALL
              SELECT * FROM #ShiftApp a WHERE dh.maCuocApp IS NOT NULL AND a.maCuocApp = dh.maCuocApp
            ) u
          ) app
          OUTER APPLY (
            SELECT TOP 1 *
            FROM (
              SELECT * FROM #ShiftVnp v WHERE dh.idCuocVnpay IS NOT NULL AND v.id = dh.idCuocVnpay
              UNION ALL
              SELECT * FROM #ShiftVnp v WHERE v.cuocDongHoId = dh.id
              UNION ALL
              SELECT * FROM #ShiftVnp v WHERE dh.maCuocVnpay IS NOT NULL AND (v.idHeThong = dh.maCuocVnpay OR v.maGiaoDich = dh.maCuocVnpay)
            ) u
          ) vnp
          OUTER APPLY (
            SELECT TOP 1 s.*
            FROM (
              SELECT * FROM #ActiveShifts s WHERE dh.soHieu IS NOT NULL AND dh.soHieu <> '' AND s.soTai = dh.soHieu AND s.thoiGianBatDau <= dh.batDau AND (s.thoiGianKetThuc IS NULL OR s.thoiGianKetThuc > dh.batDau)
              UNION ALL
              SELECT * FROM #ActiveShifts s WHERE dh.bienSo IS NOT NULL AND dh.bienSo <> '' AND s.bienKiemSoat = dh.bienSo AND s.thoiGianBatDau <= dh.batDau AND (s.thoiGianKetThuc IS NULL OR s.thoiGianKetThuc > dh.batDau)
              UNION ALL
              SELECT * FROM #ActiveShifts s WHERE dh.cleanBienSo IS NOT NULL AND dh.cleanBienSo <> '' AND s.cleanBks = dh.cleanBienSo AND s.thoiGianBatDau <= dh.batDau AND (s.thoiGianKetThuc IS NULL OR s.thoiGianKetThuc > dh.batDau)
            ) s
            ORDER BY s.thoiGianBatDau DESC
          ) s
          OUTER APPLY (
            SELECT TOP 1 pt.id, pt.soTai, pt.bienKiemSoat
            FROM (
              SELECT * FROM #ShiftPt p WHERE dh.soHieu IS NOT NULL AND dh.soHieu <> '' AND p.soTai = dh.soHieu
              UNION ALL
              SELECT * FROM #ShiftPt p WHERE dh.bienSo IS NOT NULL AND dh.bienSo <> '' AND p.bienKiemSoat = dh.bienSo
            ) pt
          ) pt_check
          WHERE ${dhWhereClause}
        ),
        Aggregated AS (
          SELECT 
            soHieu,
            bienSo,
            maTaiXe,
            hoTenTaiXe,
            CASE 
              WHEN hoTenTaiXe IS NOT NULL AND hoTenTaiXe <> '' THEN
                CASE 
                  WHEN maTaiXe IS NOT NULL AND maTaiXe <> '' THEN CONCAT(hoTenTaiXe, ' - ', maTaiXe)
                  ELSE hoTenTaiXe
                END
              ELSE N''
            END AS hoTenMaNhanVien,
            CASE 
              WHEN hoTenTaiXe IS NOT NULL AND hoTenTaiXe <> '' THEN
                CASE 
                  WHEN maTaiXe IS NOT NULL AND maTaiXe <> '' THEN CONCAT(hoTenTaiXe, ' - ', maTaiXe)
                  ELSE hoTenTaiXe
                END
              ELSE N''
            END AS laiXeDisplay,
            MAX(loaiHinhHopTac) AS loaiHinhHopTac,
            MAX(hinhThucKinhDoanh) AS hinhThucKinhDoanh,
            MAX(hinhThucLuong) AS hinhThucLuong,
            COALESCE(MAX(soCho), 5) AS soCho,
            CASE 
              WHEN MAX(trangThaiCa) LIKE N'%xuống%' OR MAX(trangThaiCa) = 'XUONG_CA' THEN N'Xuống ca'
              WHEN MAX(hoTenTaiXe) IS NULL OR MAX(hoTenTaiXe) = '' THEN N'Xuống ca'
              ELSE N'Lên ca'
            END AS trangThaiCa,
            MAX(lyDoXuongCa) AS lyDoXuongCa,
            MAX(khuVuc) AS khuVuc,
            COUNT(CASE WHEN isCuocBiTruTrongCa = 0 THEN 1 END) AS tongCuocXe,
            COUNT(CASE WHEN isCuocBiTruTrongCa = 0 THEN 1 END) AS soCuocHopLe,
            COUNT(CASE WHEN isCuocBiTruTrongCa = 1 THEN 1 END) AS soCuocBiTru,
            COUNT(CASE WHEN isCuocBiTruTrongCa = 0 AND idXanhSm IS NULL AND idCuocVnpay IS NULL AND maHopDong IS NOT NULL AND isHopDongHuy = 0 AND (ROUND(kmCoKhach, 0) >= 20 OR isChienLuocPq = 1) THEN 1 END) AS soCuocHopDong,
            COUNT(CASE WHEN isCuocBiTruTrongCa = 0 AND idXanhSm IS NOT NULL THEN 1 END) AS soCuocGsm,
            COUNT(CASE WHEN isCuocBiTruTrongCa = 0 AND idXanhSm IS NULL AND idCuocVnpay IS NULL AND idCuocApp IS NOT NULL AND NOT (maHopDong IS NOT NULL AND isHopDongHuy = 0 AND (ROUND(kmCoKhach, 0) >= 20 OR isChienLuocPq = 1)) THEN 1 END) AS soCuocAppKhach,
            SUM(tongKm) AS tongKmVanDoanh,
            SUM(kmCoKhach) AS kmCoKhach,
            SUM(thanhTien) AS tongTienDongHoTho,
            SUM(doanhThuThucTe) AS doanhThuThucTe,
            SUM(truChenhLechHopDong) AS truChenhLechHopDong,
            SUM(truCupCo) AS truCupCo,
            SUM(truAppKhachHang) AS truAppKhachHang,
            SUM(truCuocQua5h) AS truCuocQua5h,
            SUM(truAppXanhSm) AS truAppXanhSm,
            SUM(truAppVnpay) AS truAppVnpay,
            SUM(truyThuKmHopDong) AS truyThuKmHopDong,
            SUM(truyThuAppXanhSm) AS truyThuAppXanhSm,
            SUM(truyThuAppKhachHang) AS truyThuAppKhachHang,
            SUM(truyThuThucThu) AS truyThuThucThu,
            SUM(truyThuGioCho) AS truyThuGioCho,
            SUM(truyThuAppVnpay) AS truyThuAppVnpay,
            SUM(tienVeViTipGsmApDung) AS tienVeViTipGsmApDung,
            SUM(truKhuyenMaiGsm) AS truKhuyenMaiGsm,
            SUM(truKhuyenMaiAppKhach) AS truKhuyenMaiAppKhach,
            SUM(veViVnpay) AS veViVnpay
          FROM CuocDetail
          GROUP BY 
            soHieu, 
            bienSo, 
            maTaiXe, 
            hoTenTaiXe,
            CASE 
              WHEN hoTenTaiXe IS NOT NULL AND hoTenTaiXe <> '' THEN
                CASE 
                  WHEN maTaiXe IS NOT NULL AND maTaiXe <> '' THEN CONCAT(hoTenTaiXe, ' - ', maTaiXe)
                  ELSE hoTenTaiXe
                END
              ELSE N''
            END
        ),
        AggregatedAdjusted AS (
          SELECT
            a.soHieu,
            a.bienSo,
            CASE WHEN ISNULL(a.doanhThuThucTe, 0) <= 0 AND xc.isLaterXuongCa = 1 THEN NULL ELSE a.maTaiXe END AS maTaiXe,
            CASE WHEN ISNULL(a.doanhThuThucTe, 0) <= 0 AND xc.isLaterXuongCa = 1 THEN NULL ELSE a.hoTenTaiXe END AS hoTenTaiXe,
            CASE WHEN ISNULL(a.doanhThuThucTe, 0) <= 0 AND xc.isLaterXuongCa = 1 THEN N'' ELSE a.hoTenMaNhanVien END AS hoTenMaNhanVien,
            CASE WHEN ISNULL(a.doanhThuThucTe, 0) <= 0 AND xc.isLaterXuongCa = 1 THEN N'' ELSE a.laiXeDisplay END AS laiXeDisplay,
            a.loaiHinhHopTac,
            a.hinhThucKinhDoanh,
            a.hinhThucLuong,
            a.soCho,
            CASE WHEN ISNULL(a.doanhThuThucTe, 0) <= 0 AND xc.isLaterXuongCa = 1 THEN N'Xuống ca' ELSE a.trangThaiCa END AS trangThaiCa,
            CASE WHEN ISNULL(a.doanhThuThucTe, 0) <= 0 AND xc.isLaterXuongCa = 1 THEN COALESCE(NULLIF(xc.lyDoXuongCa, ''), a.lyDoXuongCa) ELSE a.lyDoXuongCa END AS lyDoXuongCa,
            a.khuVuc,
            a.tongCuocXe,
            a.soCuocHopLe,
            a.soCuocBiTru,
            a.soCuocHopDong,
            a.soCuocGsm,
            a.soCuocAppKhach,
            a.tongKmVanDoanh,
            a.kmCoKhach,
            a.tongTienDongHoTho,
            a.doanhThuThucTe,
            a.truChenhLechHopDong,
            a.truCupCo,
            a.truAppKhachHang,
            a.truCuocQua5h,
            a.truAppXanhSm,
            a.truAppVnpay,
            a.truyThuKmHopDong,
            a.truyThuAppXanhSm,
            a.truyThuAppKhachHang,
            a.truyThuThucThu,
            a.truyThuGioCho,
            a.truyThuAppVnpay,
            a.tienVeViTipGsmApDung,
            a.truKhuyenMaiGsm,
            a.truKhuyenMaiAppKhach,
            a.veViVnpay
          FROM Aggregated a
          CROSS APPLY (
            SELECT NULLIF(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(a.bienSo, ''))), '-', ''), '.', ''), ' ', ''), '') AS cleanBks
          ) ab
          OUTER APPLY (
            SELECT TOP 1
              1 AS isLaterXuongCa,
              u_xc.lyDoXuongCa
            FROM (
              SELECT s_xc.soTai, s_xc.cleanBks, s_xc.lyDoXuongCa, s_xc.thoiGianBatDau
              FROM #AllShifts s_xc
              WHERE a.soHieu IS NOT NULL AND s_xc.soTai = a.soHieu AND s_xc.trangThaiCa = 'XUONG_CA'
              UNION ALL
              SELECT s_xc.soTai, s_xc.cleanBks, s_xc.lyDoXuongCa, s_xc.thoiGianBatDau
              FROM #AllShifts s_xc
              WHERE ab.cleanBks IS NOT NULL AND s_xc.cleanBks = ab.cleanBks AND s_xc.trangThaiCa = 'XUONG_CA'
            ) u_xc
            WHERE NOT EXISTS (
              SELECT 1 FROM #AllShifts s_lc
              WHERE u_xc.soTai IS NOT NULL
                AND s_lc.soTai = u_xc.soTai
                AND s_lc.trangThaiCa = 'LEN_CA'
                AND s_lc.thoiGianBatDau IS NOT NULL
                AND u_xc.thoiGianBatDau IS NOT NULL
                AND s_lc.thoiGianBatDau > u_xc.thoiGianBatDau
            )
            AND NOT EXISTS (
              SELECT 1 FROM #AllShifts s_lc
              WHERE u_xc.cleanBks IS NOT NULL
                AND s_lc.cleanBks = u_xc.cleanBks
                AND s_lc.trangThaiCa = 'LEN_CA'
                AND s_lc.thoiGianBatDau IS NOT NULL
                AND u_xc.thoiGianBatDau IS NOT NULL
                AND s_lc.thoiGianBatDau > u_xc.thoiGianBatDau
            )
            ORDER BY u_xc.thoiGianBatDau DESC
          ) xc
        ),
        DeduplicatedShifts AS (
          SELECT 
            soTai,
            bienKiemSoat,
            cleanBks,
            CASE WHEN trangThaiCa = 'XUONG_CA' THEN NULL ELSE maTaiXe END AS maTaiXe,
            CASE WHEN trangThaiCa = 'XUONG_CA' THEN NULL ELSE hoTenTaiXe END AS hoTenTaiXe,
            MAX(loaiHinhHopTac) AS loaiHinhHopTac,
            MAX(hinhThucKinhDoanh) AS hinhThucKinhDoanh,
            MAX(hinhThucLuong) AS hinhThucLuong,
            COALESCE(MAX(soCho), 5) AS soCho,
            trangThaiCa,
            MAX(lyDoXuongCa) AS lyDoXuongCa,
            MAX(khuVuc) AS khuVuc
          FROM #AllShifts s
          WHERE NOT (
            s.trangThaiCa = 'LEN_CA'
            AND (
              EXISTS (
                SELECT 1 FROM #AllShifts s2
                WHERE s.soTai IS NOT NULL AND s2.soTai = s.soTai
                  AND s2.trangThaiCa = 'XUONG_CA'
                  AND (s2.thoiGianBatDau IS NULL OR s.thoiGianBatDau IS NULL OR s2.thoiGianBatDau >= s.thoiGianBatDau)
              )
              OR EXISTS (
                SELECT 1 FROM #AllShifts s2
                WHERE s.cleanBks IS NOT NULL AND s2.cleanBks = s.cleanBks
                  AND s2.trangThaiCa = 'XUONG_CA'
                  AND (s2.thoiGianBatDau IS NULL OR s.thoiGianBatDau IS NULL OR s2.thoiGianBatDau >= s.thoiGianBatDau)
              )
            )
          )
          AND NOT (
            s.trangThaiCa = 'XUONG_CA'
            AND (
              EXISTS (
                SELECT 1 FROM #AllShifts s2
                WHERE s.soTai IS NOT NULL AND s2.soTai = s.soTai
                  AND s2.trangThaiCa = 'LEN_CA'
                  AND s2.thoiGianBatDau IS NOT NULL
                  AND s.thoiGianBatDau IS NOT NULL
                  AND s2.thoiGianBatDau > s.thoiGianBatDau
              )
              OR EXISTS (
                SELECT 1 FROM #AllShifts s2
                WHERE s.cleanBks IS NOT NULL AND s2.cleanBks = s.cleanBks
                  AND s2.trangThaiCa = 'LEN_CA'
                  AND s2.thoiGianBatDau IS NOT NULL
                  AND s.thoiGianBatDau IS NOT NULL
                  AND s2.thoiGianBatDau > s.thoiGianBatDau
              )
            )
          )
          GROUP BY 
            soTai, 
            bienKiemSoat, 
            cleanBks,
            CASE WHEN trangThaiCa = 'XUONG_CA' THEN NULL ELSE maTaiXe END,
            CASE WHEN trangThaiCa = 'XUONG_CA' THEN NULL ELSE hoTenTaiXe END,
            trangThaiCa
        ),
        ZeroTripShifts AS (
          SELECT 
            s.soTai AS soHieu,
            s.bienKiemSoat AS bienSo,
            s.maTaiXe,
            s.hoTenTaiXe,
            CASE 
              WHEN s.trangThaiCa = 'XUONG_CA' THEN N''
              WHEN s.hoTenTaiXe IS NOT NULL AND s.hoTenTaiXe <> '' THEN
                CASE 
                  WHEN s.maTaiXe IS NOT NULL AND s.maTaiXe <> '' THEN CONCAT(s.hoTenTaiXe, ' - ', maTaiXe)
                  ELSE s.hoTenTaiXe
                END
              ELSE N''
            END AS hoTenMaNhanVien,
            CASE 
              WHEN s.trangThaiCa = 'XUONG_CA' THEN N''
              WHEN s.hoTenTaiXe IS NOT NULL AND s.hoTenTaiXe <> '' THEN
                CASE 
                  WHEN s.maTaiXe IS NOT NULL AND s.maTaiXe <> '' THEN CONCAT(s.hoTenTaiXe, ' - ', maTaiXe)
                  ELSE s.hoTenTaiXe
                END
              ELSE N''
            END AS laiXeDisplay,
            s.loaiHinhHopTac,
            s.hinhThucKinhDoanh,
            s.hinhThucLuong,
            s.soCho,
            CASE WHEN s.trangThaiCa = 'XUONG_CA' THEN N'Xuống ca' ELSE N'Lên ca' END AS trangThaiCa,
            s.lyDoXuongCa,
            s.khuVuc,
            0 AS tongCuocXe,
            0 AS soCuocHopLe,
            0 AS soCuocBiTru,
            0 AS soCuocHopDong,
            0 AS soCuocGsm,
            0 AS soCuocAppKhach,
            0 AS tongKmVanDoanh,
            0 AS kmCoKhach,
            0 AS tongTienDongHoTho,
            0 AS doanhThuThucTe,
            0 AS truChenhLechHopDong,
            0 AS truCupCo,
            0 AS truAppKhachHang,
            0 AS truCuocQua5h,
            0 AS truAppXanhSm,
            0 AS truAppVnpay,
            0 AS truyThuKmHopDong,
            0 AS truyThuAppXanhSm,
            0 AS truyThuAppKhachHang,
            0 AS truyThuThucThu,
            0 AS truyThuGioCho,
            0 AS truyThuAppVnpay,
            0 AS tienVeViTipGsmApDung,
            0 AS truKhuyenMaiGsm,
            0 AS truKhuyenMaiAppKhach,
            0 AS veViVnpay
          FROM DeduplicatedShifts s
          WHERE (s.soTai IS NOT NULL OR s.bienKiemSoat IS NOT NULL)
            AND NOT EXISTS (
              SELECT 1 FROM #VehiclesWithTrips vt
              WHERE s.soTai IS NOT NULL AND vt.soHieu = s.soTai
            )
            AND NOT EXISTS (
              SELECT 1 FROM #VehiclesWithTrips vt
              WHERE s.cleanBks IS NOT NULL AND vt.cleanBks = s.cleanBks
            )
        ),
        FinalCombined AS (
          SELECT * FROM AggregatedAdjusted
          UNION ALL
          SELECT * FROM ZeroTripShifts
        )
        SELECT *
        FROM FinalCombined
        WHERE (
          (soHieu IS NOT NULL AND LTRIM(RTRIM(soHieu)) NOT IN ('', '-', '—', 'null', 'undefined'))
          OR (bienSo IS NOT NULL AND LTRIM(RTRIM(bienSo)) NOT IN ('', '-', '—', 'null', 'undefined'))
        )
        ORDER BY CASE WHEN ISNULL(tongCuocXe, 0) > 0 OR ISNULL(tongTienDongHoTho, 0) > 0 THEN 0 ELSE 1 END ASC, COALESCE(soHieu, bienSo) ASC, hoTenMaNhanVien ASC;

        DROP TABLE IF EXISTS #ActiveShifts;
        DROP TABLE IF EXISTS #AllShifts;
        DROP TABLE IF EXISTS #ShiftHd;
        DROP TABLE IF EXISTS #ShiftXsm;
        DROP TABLE IF EXISTS #ShiftApp;
        DROP TABLE IF EXISTS #ShiftVnp;
        DROP TABLE IF EXISTS #ShiftPt;
        DROP TABLE IF EXISTS #VehiclesWithTrips;
        DROP TABLE IF EXISTS #VehiclesWithTrips;
      `;

      const viewerCongTyId = auth && !auth.isAdmin ? auth.congTyId : null;

      // Thực thi song song toàn bộ các truy vấn phụ trợ cùng lúc với truy vấn tổng hợp chính
      const [
        aggRes,
        khongCheckerSet,
        pcRows,
        dcRes,
        gpsRes,
        ttRes,
        notesRes,
        khuVucs,
        htkdFallback,
      ] = await Promise.all([
        dataReq.query(aggregateSql),
        getKhongCheckerSet(pool, viewerCongTyId, normalizedNgay),
        getCachedPhanCongBaiXeRows(pool, 30000).catch(() => []),
        pool.request()
          .input('ngayDoiSoat', sql.VarChar(20), ngayCheckerVal)
          .query(`
            SELECT bienSo, soHieu, maTaiXe, rowKey, truKhac, truyThuKhac, tienXang, tienVeViTipGsmApDung, ghiChu, baiXe
            FROM [checker-namthang].[dbo].[dieuChinhTongHopDoanhThu] WITH (NOLOCK)
            WHERE ngayChecker = @ngayDoiSoat
          `)
          .catch((err) => {
            console.warn('Error fetching dieuChinhTongHopDoanhThu:', err);
            return null;
          }),
        pool.request()
          .input('caGps', sql.VarChar(20), ngayCheckerVal)
          .query(`
            IF OBJECT_ID('[checker-namthang].[dbo].[skysoftGpsSnapshot]', 'U') IS NOT NULL
            BEGIN
              SELECT bks, soTai, trangThai
              FROM [checker-namthang].[dbo].[skysoftGpsSnapshot] WITH (NOLOCK)
              WHERE caDoiSoat = @caGps
                AND thoiDiemChup >= CAST(CAST(GETDATE() AS DATE) AS DATETIME);
            END
          `)
          .catch((gpsErr) => {
            console.warn('Error fetching skysoftGpsSnapshot for tong-hop-doanh-thu:', gpsErr);
            return null;
          }),
        pool.request()
          .input('caTT', sql.VarChar(20), ngayCheckerVal)
          .query(`
            IF EXISTS (SELECT * FROM [checker-namthang].sys.tables WHERE name = 'duLieuTraTruocTraSau')
               AND EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'isHopLe')
            BEGIN
              SELECT
                tt.id,
                tt.soTai,
                tt.bienKiemSoat,
                COALESCE(NULLIF(LTRIM(RTRIM(tt.maLaiXe)), ''), dh.maTaiXe) AS maLaiXe,
                ISNULL(tt.soTien, 0) AS soTien
              FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau] tt WITH (NOLOCK)
              LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON tt.cuocDongHoId = dh.id
              WHERE tt.caDoiSoat = @caTT AND ISNULL(tt.isHopLe, 0) = 1
            END
          `)
          .catch((ttErr) => {
            console.warn('Error fetching duLieuTraTruocTraSau for tong-hop-doanh-thu:', ttErr);
            return null;
          }),
        pool.request()
          .input('caNotes', sql.VarChar(20), ngayCheckerVal)
          .query(`
            -- 1. Ghi chú sửa tiền về ví GSM
            IF EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocXanhSm]') AND name = 'ghiChuVeViGsm')
            BEGIN
              SELECT
                'XSM_VE_VI' AS loaiGhiChu,
                x.orderId AS maDon,
                x.soTai AS soHieu,
                x.bienKiemSoat AS bienSo,
                COALESCE(NULLIF(LTRIM(RTRIM(x.maNhanVien)), ''), dh.maTaiXe) AS maLaiXe,
                LTRIM(RTRIM(x.ghiChuVeViGsm)) AS noiDung
              FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
              LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON x.cuocDongHoId = dh.id
              WHERE x.caDoiSoat = @caNotes
                AND x.tienVeViGsmApDung IS NOT NULL
                AND NULLIF(LTRIM(RTRIM(x.ghiChuVeViGsm)), '') IS NOT NULL;
            END
            ELSE
            BEGIN
              SELECT TOP 0 '' AS loaiGhiChu, '' AS maDon, '' AS soHieu, '' AS bienSo, '' AS maLaiXe, '' AS noiDung;
            END

            -- 2. Ghi chú sửa Hợp đồng & Khuyến mãi Hợp đồng
            IF EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuHopDongTour]') AND name = 'ghiChuSuaHopDong')
            BEGIN
              SELECT
                h.maHopDong AS maDon,
                h.soTai AS soHieu,
                h.bienKiemSoat AS bienSo,
                COALESCE(NULLIF(LTRIM(RTRIM(h.maNhanVien)), ''), dh.maTaiXe) AS maLaiXe,
                LTRIM(RTRIM(ISNULL(h.ghiChuSuaHopDong, ''))) AS ghiChuSuaHopDong,
                LTRIM(RTRIM(ISNULL(h.lyDoHuyKhuyenMai, ''))) AS lyDoHuyKhuyenMai
              FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
              LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON h.cuocDongHoId = dh.id
              WHERE h.caDoiSoat = @caNotes
                AND (
                  NULLIF(LTRIM(RTRIM(h.ghiChuSuaHopDong)), '') IS NOT NULL
                  OR NULLIF(LTRIM(RTRIM(h.lyDoHuyKhuyenMai)), '') IS NOT NULL
                );
            END
            ELSE
            BEGIN
              SELECT TOP 0 '' AS maDon, '' AS soHieu, '' AS bienSo, '' AS maLaiXe, '' AS ghiChuSuaHopDong, '' AS lyDoHuyKhuyenMai;
            END

            -- 3. Ghi chú HỦY Xanh SM
            IF EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocXanhSm]') AND name = 'isHuy')
            BEGIN
              SELECT
                x.orderId AS maDon,
                x.soTai AS soHieu,
                COALESCE(x.bienKiemSoat, x.driverVehiclePlate) AS bienSo,
                COALESCE(NULLIF(LTRIM(RTRIM(x.maNhanVien)), ''), dh.maTaiXe) AS maLaiXe,
                LTRIM(RTRIM(x.lyDoHuy)) AS lyDoHuy
              FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
              LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON x.cuocDongHoId = dh.id
              WHERE x.caDoiSoat = @caNotes
                AND ISNULL(x.isHuy, 0) = 1
                AND NULLIF(LTRIM(RTRIM(x.lyDoHuy)), '') IS NOT NULL;
            END
            ELSE
            BEGIN
              SELECT TOP 0 '' AS maDon, '' AS soHieu, '' AS bienSo, '' AS maLaiXe, '' AS lyDoHuy;
            END

            -- 4. Ghi chú HỦY Hợp đồng
            IF EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuHopDongTour]') AND name = 'isHuy')
            BEGIN
              SELECT
                h.maHopDong AS maDon,
                h.soTai AS soHieu,
                h.bienKiemSoat AS bienSo,
                COALESCE(NULLIF(LTRIM(RTRIM(h.maNhanVien)), ''), dh.maTaiXe) AS maLaiXe,
                LTRIM(RTRIM(h.lyDoHuy)) AS lyDoHuy
              FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
              LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON h.cuocDongHoId = dh.id
              WHERE h.caDoiSoat = @caNotes
                AND ISNULL(h.isHuy, 0) = 1
                AND NULLIF(LTRIM(RTRIM(h.lyDoHuy)), '') IS NOT NULL;
            END
            ELSE
            BEGIN
              SELECT TOP 0 '' AS maDon, '' AS soHieu, '' AS bienSo, '' AS maLaiXe, '' AS lyDoHuy;
            END

            -- 5. Ghi chú HỦY Cuốc App KH
            IF EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocApp]') AND name = 'isHuy')
            BEGIN
              SELECT
                a.maCuocApp AS maDon,
                a.soTai AS soHieu,
                a.bienKiemSoat AS bienSo,
                dh.maTaiXe AS maLaiXe,
                LTRIM(RTRIM(a.lyDoHuy)) AS lyDoHuy
              FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK)
              LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON a.cuocDongHoId = dh.id
              WHERE a.caDoiSoat = @caNotes
                AND ISNULL(a.isHuy, 0) = 1
                AND NULLIF(LTRIM(RTRIM(a.lyDoHuy)), '') IS NOT NULL;
            END
            ELSE
            BEGIN
              SELECT TOP 0 '' AS maDon, '' AS soHieu, '' AS bienSo, '' AS maLaiXe, '' AS lyDoHuy;
            END

            -- 6. Ghi chú HỦY Cuốc VNPAY
            IF EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocVnpay]') AND name = 'isHuy')
            BEGIN
              SELECT
                COALESCE(NULLIF(LTRIM(RTRIM(v.idHeThong)), ''), NULLIF(LTRIM(RTRIM(v.idDoiTac)), ''), v.maGiaoDich) AS maDon,
                v.soTai AS soHieu,
                v.bienKiemSoat AS bienSo,
                COALESCE(NULLIF(LTRIM(RTRIM(v.maNhanVien)), ''), NULLIF(LTRIM(RTRIM(v.maLaiXe)), ''), dh.maTaiXe) AS maLaiXe,
                LTRIM(RTRIM(v.lyDoHuy)) AS lyDoHuy
              FROM [checker-namthang].[dbo].[duLieuCuocVnpay] v WITH (NOLOCK)
              LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON v.cuocDongHoId = dh.id
              WHERE v.caDoiSoat = @caNotes
                AND ISNULL(v.isHuy, 0) = 1
                AND NULLIF(LTRIM(RTRIM(v.lyDoHuy)), '') IS NOT NULL;
            END
            ELSE
            BEGIN
              SELECT TOP 0 '' AS maDon, '' AS soHieu, '' AS bienSo, '' AS maLaiXe, '' AS lyDoHuy;
            END
          `)
          .catch((notesErr) => {
            console.warn('Error fetching edit notes for tong-hop-doanh-thu:', notesErr);
            return null;
          }),
        getCachedDropdownData('checker:khuVucs', async () => {
          const kvRes = await pool.request().query(`
            SELECT DISTINCT khuVuc FROM [qlpt-namthang].[dbo].[nhatKyCaXe] WITH (NOLOCK) WHERE khuVuc IS NOT NULL AND khuVuc <> ''
            UNION
            SELECT DISTINCT tenBaiXe AS khuVuc FROM [checker-namthang].[dbo].[baiXe] WITH (NOLOCK)
          `);
          return kvRes.recordset.map((r: any) => r.khuVuc).filter(Boolean);
        }, 120000).catch(() => []),
        getVehicleHtkdFallbackLookup(pool, ngayCheckerVal, endWindow),
      ]);

      const rawAggregated = aggRes.recordset || [];
      const isValidVehCode = (v: any) => {
        const s = String(v || '').trim();
        return s !== '' && s !== '-' && s !== '—' && s.toLowerCase() !== 'null' && s.toLowerCase() !== 'undefined';
      };
      const allAggregated = rawAggregated.filter((r: any) => isValidVehCode(r.soHieu) || isValidVehCode(r.bienSo));

      // Hàm xác định tên công ty chuẩn từ khu vực ca xe và tiền tố số hiệu xe
      const getTenCongTyBySoHieu = (soHieu?: string | null, _bienSo?: string | null, khuVuc?: string | null): string => {
        const kv = (khuVuc || requestedKhuVuc || (allowedKhuVucs && allowedKhuVucs.length === 1 ? allowedKhuVucs[0] : '') || '').toLowerCase().trim();
        if (kv.includes('cà mau') || kv.includes('ca mau')) return 'CÔNG TY CỔ PHẦN BẢO GIA CÀ MAU';
        if (kv.includes('bạc liêu') || kv.includes('bac lieu') || kv.includes('sóc trăng') || kv.includes('soc trang') || kv.includes('hậu giang') || kv.includes('hau giang')) return 'CÔNG TY CỔ PHẦN NAM THẮNG BẠC LIÊU';
        if (kv.includes('an giang')) return 'CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ';
        if (kv.includes('rạch giá') || kv.includes('kiên giang')) return 'CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ';
        if (kv.includes('phú quốc')) return 'CÔNG TY CỔ PHẦN NAM THẮNG PHÚ QUỐC';
        if (kv.includes('vĩnh long') || kv.includes('vinh long') || kv.includes('cần thơ') || kv.includes('can tho')) return 'CÔNG TY CỔ PHẦN NAM THẮNG VĨNH LONG';

        const sh = (soHieu || '').trim().toUpperCase();
        if (sh.startsWith('CM')) return 'CÔNG TY CỔ PHẦN BẢO GIA CÀ MAU';
        if (sh.startsWith('RG') || sh.startsWith('KG') || sh.startsWith('TH')) return 'CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ';
        if (sh.startsWith('PQ')) return 'CÔNG TY CỔ PHẦN NAM THẮNG PHÚ QUỐC';
        if (sh.startsWith('AG')) return 'CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ';
        if (sh.startsWith('VL') || sh.startsWith('CT')) return 'CÔNG TY CỔ PHẦN NAM THẮNG VĨNH LONG';
        if (sh.startsWith('BL') || sh.startsWith('ST') || sh.startsWith('HG')) return 'CÔNG TY CỔ PHẦN NAM THẮNG BẠC LIÊU';

        if (auth?.user?.tenCongTy) return auth.user.tenCongTy;
        return 'CÔNG TY TNHH VẬN TẢI NAM THẮNG';
      };

      // Tính toán thống kê tổng quan
      const uniqueVehicles = new Set(allAggregated.map((r: any) => r.soHieu || r.bienSo).filter(Boolean));
      const uniqueDrivers = new Set(
        allAggregated
          .map((r: any) => r.maTaiXe || r.hoTenTaiXe)
          .filter((v: any) => v && v !== 'Xuống ca' && v !== 'Không tìm được')
      );

      let totalCuoc = 0;
      let totalDoanhThu = 0;
      let totalThucThu = 0;
      let totalKmVanDoanh = 0;
      let totalKmCoKhach = 0;
      let totalKhoanTru = 0;
      let totalKhoanTruyThu = 0;

      // Lấy danh sách phân công Tài xế -> Bãi xe (Mục 34)
      const taiXeToBaiXeMap = new Map<string, string>();
      const hoTenToBaiXeMap = new Map<string, { tenBaiXe: string; maTaiXe: string; khuVuc: string }>();
      (pcRows || []).forEach((row: any) => {
        const bName = (row.tenBaiXe || '').trim();
        if (!bName) return;
        const rowMaTX = normalizeDriverCode((row.maTaiXe || '').replace(/[-.\s]/g, ''));
        const rowKv = (row.khuVuc || '').trim();
        if (rowMaTX) {
          taiXeToBaiXeMap.set(rowMaTX, bName);
        }
        if (row.hoTenTaiXe) {
          hoTenToBaiXeMap.set(row.hoTenTaiXe.replace(/[-.\s]/g, '').toUpperCase(), {
            tenBaiXe: bName,
            maTaiXe: rowMaTX,
            khuVuc: rowKv,
          });
        }
      });

      // Lấy danh sách điều chỉnh Trừ khác & Truy thu khác & Tiền xăng & Ghi chú & Đội xe (Mục 30 & 33 & 52 & 12 & 34)
      const dieuChinhMap = new Map<string, { truKhac: number; truyThuKhac: number; tienXang: number; ghiChu: string; baiXe?: string }>();
      (dcRes?.recordset || []).forEach((row: any) => {
        const cleanBks = (row.bienSo || '').replace(/[-.\s]/g, '').toUpperCase();
        const cleanMaTX = normalizeDriverCode((row.maTaiXe || '').replace(/[-.\s]/g, ''));
        const val = {
          truKhac: Number(row.truKhac || 0),
          truyThuKhac: Number(row.truyThuKhac || 0),
          tienXang: Number(row.tienXang || 0),
          tienVeViTipGsmApDung: row.tienVeViTipGsmApDung != null ? Number(row.tienVeViTipGsmApDung) : null,
          ghiChu: row.ghiChu || '',
          baiXe: row.baiXe ? String(row.baiXe).trim() : '',
        };
        if (row.rowKey) dieuChinhMap.set(row.rowKey, val);
        if (cleanBks && cleanMaTX) {
          dieuChinhMap.set(`${ngayCheckerVal}_${cleanBks}_${cleanMaTX}`, val);
          dieuChinhMap.set(`${cleanBks}_${cleanMaTX}`, val);
        }
        if (cleanBks) dieuChinhMap.set(cleanBks, val);
        if (row.soHieu) dieuChinhMap.set(String(row.soHieu).trim().toUpperCase(), val);
      });

      // Lấy trạng thái GPS từ skysoftGpsSnapshot theo caDoiSoat
      const gpsStatusMap = new Map<string, string>();
      (gpsRes?.recordset || []).forEach((row: any) => {
        const cleanBks = (row.bks || '').replace(/[-.\s]/g, '').toUpperCase();
        const cleanSoTai = (row.soTai || '').trim().toUpperCase();
        const tt = row.trangThai || 'Bình thường';
        if (cleanBks) gpsStatusMap.set(cleanBks, tt);
        if (cleanSoTai) gpsStatusMap.set(cleanSoTai, tt);
      });

      // Lấy tổng tiền Trả trước / Trả sau HỢP LỆ (isHopLe = 1) cho Mục 37
      const traTruocTraSauDriverMap = new Map<string, number>();
      const traTruocTraSauVehTotalMap = new Map<string, number>();
      const traTruocTraSauVehUnassignedMap = new Map<string, number>();
      for (const row of ttRes?.recordset || []) {
        const st = (row.soTai || '').replace(/[-.\s]/g, '').toUpperCase();
        const bks = (row.bienKiemSoat || '').replace(/[-.\s]/g, '').toUpperCase();
        const mlx = normalizeDriverCode((row.maLaiXe || '').replace(/[-.\s]/g, ''));
        const tien = Number(row.soTien || 0);
        if (tien <= 0) continue;

        if (st) traTruocTraSauVehTotalMap.set(st, (traTruocTraSauVehTotalMap.get(st) || 0) + tien);
        if (bks) traTruocTraSauVehTotalMap.set(bks, (traTruocTraSauVehTotalMap.get(bks) || 0) + tien);

        if (mlx) {
          if (st) traTruocTraSauDriverMap.set(`${st}_${mlx}`, (traTruocTraSauDriverMap.get(`${st}_${mlx}`) || 0) + tien);
          if (bks) traTruocTraSauDriverMap.set(`${bks}_${mlx}`, (traTruocTraSauDriverMap.get(`${bks}_${mlx}`) || 0) + tien);
        } else {
          if (st) traTruocTraSauVehUnassignedMap.set(st, (traTruocTraSauVehUnassignedMap.get(st) || 0) + tien);
          if (bks) traTruocTraSauVehUnassignedMap.set(bks, (traTruocTraSauVehUnassignedMap.get(bks) || 0) + tien);
        }
      }

      // Lấy các ghi chú sửa Tiền về ví GSM (duLieuCuocXanhSm) và sửa Hợp đồng / KM Hợp đồng (duLieuHopDongTour) cho Mục 12. GHI CHÚ
      const editNotesDriverMap = new Map<string, string[]>();
      const editNotesVehTotalMap = new Map<string, string[]>();
      const editNotesVehUnassignedMap = new Map<string, string[]>();

      const pushNoteToMap = (map: Map<string, string[]>, key: string, note: string) => {
        if (!key || !note) return;
        const arr = map.get(key) || [];
        if (!arr.includes(note)) {
          arr.push(note);
          map.set(key, arr);
        }
      };

      const recordsets = (notesRes?.recordsets as any[]) || [];
      const xsmNotesRows = recordsets[0] || [];
      const hdNotesRows = recordsets[1] || [];
      const xsmHuyRows = recordsets[2] || [];
      const hdHuyRows = recordsets[3] || [];
      const appHuyRows = recordsets[4] || [];
      const vnpayHuyRows = recordsets[5] || [];

      for (const row of xsmNotesRows) {
        const st = (row.soHieu || '').replace(/[-.\s]/g, '').toUpperCase();
        const bks = (row.bienSo || '').replace(/[-.\s]/g, '').toUpperCase();
        const mlx = normalizeDriverCode((row.maLaiXe || '').replace(/[-.\s]/g, ''));
        const nd = String(row.noiDung || '').trim();
        if (!nd) continue;
        const label = row.maDon ? `Sửa về ví GSM (${row.maDon}): ${nd}` : `Sửa về ví GSM: ${nd}`;

        if (st) pushNoteToMap(editNotesVehTotalMap, st, label);
        if (bks) pushNoteToMap(editNotesVehTotalMap, bks, label);
        if (mlx) {
          if (st) pushNoteToMap(editNotesDriverMap, `${st}_${mlx}`, label);
          if (bks) pushNoteToMap(editNotesDriverMap, `${bks}_${mlx}`, label);
        } else {
          if (st) pushNoteToMap(editNotesVehUnassignedMap, st, label);
          if (bks) pushNoteToMap(editNotesVehUnassignedMap, bks, label);
        }
      }

      for (const row of hdNotesRows) {
        const st = (row.soHieu || '').replace(/[-.\s]/g, '').toUpperCase();
        const bks = (row.bienSo || '').replace(/[-.\s]/g, '').toUpperCase();
        const mlx = normalizeDriverCode((row.maLaiXe || '').replace(/[-.\s]/g, ''));
        const suaHd = String(row.ghiChuSuaHopDong || '').trim();
        const lyDoKm = String(row.lyDoHuyKhuyenMai || '').trim();
        const noteItems: string[] = [];
        if (suaHd) {
          noteItems.push(row.maDon ? `Sửa HĐ (#${row.maDon}): ${suaHd}` : `Sửa HĐ: ${suaHd}`);
        }
        if (lyDoKm) {
          noteItems.push(row.maDon ? `KM HĐ (#${row.maDon}): ${lyDoKm}` : `KM HĐ: ${lyDoKm}`);
        }
        for (const label of noteItems) {
          if (st) pushNoteToMap(editNotesVehTotalMap, st, label);
          if (bks) pushNoteToMap(editNotesVehTotalMap, bks, label);
          if (mlx) {
            if (st) pushNoteToMap(editNotesDriverMap, `${st}_${mlx}`, label);
            if (bks) pushNoteToMap(editNotesDriverMap, `${bks}_${mlx}`, label);
          } else {
            if (st) pushNoteToMap(editNotesVehUnassignedMap, st, label);
            if (bks) pushNoteToMap(editNotesVehUnassignedMap, bks, label);
          }
        }
      }

      // Ghi chú HỦY App Xanh SM
      for (const row of xsmHuyRows) {
        const st = (row.soHieu || '').replace(/[-.\s]/g, '').toUpperCase();
        const bks = (row.bienSo || '').replace(/[-.\s]/g, '').toUpperCase();
        const mlx = normalizeDriverCode((row.maLaiXe || '').replace(/[-.\s]/g, ''));
        const nd = String(row.lyDoHuy || '').trim();
        if (!nd) continue;
        const label = row.maDon ? `Hủy Xanh SM (${row.maDon}): ${nd}` : `Hủy Xanh SM: ${nd}`;

        if (st) pushNoteToMap(editNotesVehTotalMap, st, label);
        if (bks) pushNoteToMap(editNotesVehTotalMap, bks, label);
        if (mlx) {
          if (st) pushNoteToMap(editNotesDriverMap, `${st}_${mlx}`, label);
          if (bks) pushNoteToMap(editNotesDriverMap, `${bks}_${mlx}`, label);
        } else {
          if (st) pushNoteToMap(editNotesVehUnassignedMap, st, label);
          if (bks) pushNoteToMap(editNotesVehUnassignedMap, bks, label);
        }
      }

      // Ghi chú HỦY Hợp đồng
      for (const row of hdHuyRows) {
        const st = (row.soHieu || '').replace(/[-.\s]/g, '').toUpperCase();
        const bks = (row.bienSo || '').replace(/[-.\s]/g, '').toUpperCase();
        const mlx = normalizeDriverCode((row.maLaiXe || '').replace(/[-.\s]/g, ''));
        const nd = String(row.lyDoHuy || '').trim();
        if (!nd) continue;
        const label = row.maDon ? `Hủy HĐ (#${row.maDon}): ${nd}` : `Hủy HĐ: ${nd}`;

        if (st) pushNoteToMap(editNotesVehTotalMap, st, label);
        if (bks) pushNoteToMap(editNotesVehTotalMap, bks, label);
        if (mlx) {
          if (st) pushNoteToMap(editNotesDriverMap, `${st}_${mlx}`, label);
          if (bks) pushNoteToMap(editNotesDriverMap, `${bks}_${mlx}`, label);
        } else {
          if (st) pushNoteToMap(editNotesVehUnassignedMap, st, label);
          if (bks) pushNoteToMap(editNotesVehUnassignedMap, bks, label);
        }
      }

      // Ghi chú HỦY Cuốc App KH
      for (const row of appHuyRows) {
        const st = (row.soHieu || '').replace(/[-.\s]/g, '').toUpperCase();
        const bks = (row.bienSo || '').replace(/[-.\s]/g, '').toUpperCase();
        const mlx = normalizeDriverCode((row.maLaiXe || '').replace(/[-.\s]/g, ''));
        const nd = String(row.lyDoHuy || '').trim();
        if (!nd) continue;
        const label = row.maDon ? `Hủy App KH (${row.maDon}): ${nd}` : `Hủy App KH: ${nd}`;

        if (st) pushNoteToMap(editNotesVehTotalMap, st, label);
        if (bks) pushNoteToMap(editNotesVehTotalMap, bks, label);
        if (mlx) {
          if (st) pushNoteToMap(editNotesDriverMap, `${st}_${mlx}`, label);
          if (bks) pushNoteToMap(editNotesDriverMap, `${bks}_${mlx}`, label);
        } else {
          if (st) pushNoteToMap(editNotesVehUnassignedMap, st, label);
          if (bks) pushNoteToMap(editNotesVehUnassignedMap, bks, label);
        }
      }

      // Ghi chú HỦY Cuốc VNPAY
      for (const row of vnpayHuyRows) {
        const st = (row.soHieu || '').replace(/[-.\s]/g, '').toUpperCase();
        const bks = (row.bienSo || '').replace(/[-.\s]/g, '').toUpperCase();
        const mlx = normalizeDriverCode((row.maLaiXe || '').replace(/[-.\s]/g, ''));
        const nd = String(row.lyDoHuy || '').trim();
        if (!nd) continue;
        const label = row.maDon ? `Hủy VNPAY (${row.maDon}): ${nd}` : `Hủy VNPAY: ${nd}`;

        if (st) pushNoteToMap(editNotesVehTotalMap, st, label);
        if (bks) pushNoteToMap(editNotesVehTotalMap, bks, label);
        if (mlx) {
          if (st) pushNoteToMap(editNotesDriverMap, `${st}_${mlx}`, label);
          if (bks) pushNoteToMap(editNotesDriverMap, `${bks}_${mlx}`, label);
        } else {
          if (st) pushNoteToMap(editNotesVehUnassignedMap, st, label);
          if (bks) pushNoteToMap(editNotesVehUnassignedMap, bks, label);
        }
      }

      // Đếm số dòng của từng xe trong ca để phân bổ chính xác nếu xe chỉ có 1 ca
      const vehRowCountMap = new Map<string, number>();
      for (const r of allAggregated) {
        const cSh = (r.soHieu || '').replace(/[-.\s]/g, '').toUpperCase();
        const cBks = (r.bienSo || '').replace(/[-.\s]/g, '').toUpperCase();
        if (cSh) vehRowCountMap.set(cSh, (vehRowCountMap.get(cSh) || 0) + 1);
        if (cBks) vehRowCountMap.set(cBks, (vehRowCountMap.get(cBks) || 0) + 1);
      }

      const processedRows = allAggregated.map((r: any, idx: number) => {
        const isXuongCa = 
          r.hoTenMaNhanVien === 'Xuống ca' || 
          r.laiXeDisplay === 'Xuống ca' || 
          r.hoTenMaNhanVien === 'Không tìm được' || 
          r.laiXeDisplay === 'Không tìm được' || 
          r.trangThaiCa === 'XUONG_CA' || 
          r.trangThaiCa === 'XE_XUONG_CA' || 
          r.trangThaiCa === 'Xuống ca' ||
          (typeof r.trangThaiCa === 'string' && r.trangThaiCa.toLowerCase().includes('xuống')) ||
          (!r.hoTenTaiXe && !r.maTaiXe);

        const cleanBks = (r.bienSo || '').replace(/[-.\s]/g, '').toUpperCase();
        const cleanSh = (r.soHieu || '').replace(/[-.\s]/g, '').toUpperCase();
        const isKhaiBaoKhongChecker = isVehicleKhongChecker(
          khongCheckerSet,
          r.bienSo,
          r.soHieu,
          viewerCongTyId
        );

        // Trạng thái GPS (Chỉ để xem, không lưu vào DB chốt doanh thu)
        const trangThaiGps = gpsStatusMap.get(cleanBks) || gpsStatusMap.get(cleanSh) || 'Chưa có dữ liệu';

        // Mục 44: Dò theo danh sách khai báo trong mục Xe Không Checker (kể cả xe xuống ca)
        const loaiHinhCheckerVal = isKhaiBaoKhongChecker ? 'KHÔNG CHECKER' : 'CHECKER';

        // Quy tắc Mục 34: ĐỘI XE
        // Chỉ riêng 2 công ty (Công ty Cổ phần Nam Thắng Rạch Giá & Công ty Cổ phần Nam Thắng Phú Quốc)
        // mới cần khai báo Mục 34. ĐỘI XE theo họ tên mã nhân viên (chưa khai báo thì để trống, không được chốt doanh thu).
        // Các công ty còn lại (kể cả CN_Công ty Cổ phần Nam Thắng Rạch Giá / CN-Công ty Cổ phần Nam Thắng Rạch Giá)
        // ĐỘI XE lấy mặc định theo Bãi Xe.
        const cty = getTenCongTyBySoHieu(r.soHieu, r.bienSo, r.khuVuc);
        const ctyUpper = cty.toUpperCase();
        const sh = (r.soHieu || '').trim().toUpperCase();
        const isCnRachGiaAnGiang =
          sh.startsWith('AG') ||
          ctyUpper.startsWith('CN-') ||
          ctyUpper.startsWith('CN_') ||
          ctyUpper.startsWith('CHI NHÁNH') ||
          (typeof r.khuVuc === 'string' && r.khuVuc.toLowerCase().includes('an giang')) ||
          (requestedKhuVuc && (requestedKhuVuc.toLowerCase().includes('an giang') || requestedKhuVuc.toUpperCase() === 'AG'));

        const isRachGia =
          !isCnRachGiaAnGiang &&
          (
            ctyUpper === 'CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ' ||
            (ctyUpper.includes('RẠCH GIÁ') && !ctyUpper.startsWith('CN-') && !ctyUpper.startsWith('CN_') && !ctyUpper.startsWith('CHI NHÁNH')) ||
            sh.startsWith('RG') ||
            sh.startsWith('KG') ||
            sh.startsWith('TH') ||
            (typeof r.khuVuc === 'string' && (r.khuVuc.includes('Rạch Giá') || r.khuVuc.includes('Hà Tiên') || r.khuVuc.includes('Kiên Giang'))) ||
            (requestedKhuVuc && (requestedKhuVuc.includes('Rạch Giá') || requestedKhuVuc.includes('Kiên Giang') || requestedKhuVuc.toUpperCase() === 'RG' || requestedKhuVuc.toUpperCase() === 'KG'))
          );

        const isPhuQuoc =
          cty.toLowerCase().includes('phú quốc') ||
          cty.toLowerCase().includes('phu quoc') ||
          sh.startsWith('PQ') ||
          (typeof r.khuVuc === 'string' && (r.khuVuc.toLowerCase().includes('phú quốc') || r.khuVuc.toLowerCase().includes('phu quoc'))) ||
          (requestedKhuVuc && (requestedKhuVuc.toLowerCase().includes('phú quốc') || requestedKhuVuc.toLowerCase().includes('phu quoc') || requestedKhuVuc.toUpperCase() === 'PQ'));

        let baiXeVal = '';
        if (isRachGia || isPhuQuoc) {
          let targetMaTX = (r.maTaiXe || '').trim();
          if (!targetMaTX && r.hoTenMaNhanVien) {
            const match = r.hoTenMaNhanVien.match(/\(([^)]+)\)/) || r.hoTenMaNhanVien.match(/-\s*([^-]+)$/);
            if (match) targetMaTX = match[1].trim();
          }
          if (!targetMaTX && r.laiXeDisplay) {
            const match = r.laiXeDisplay.match(/\(([^)]+)\)/) || r.laiXeDisplay.match(/-\s*([^-]+)$/);
            if (match) targetMaTX = match[1].trim();
          }

          const cleanMaTX = normalizeDriverCode(targetMaTX.replace(/[-.\s]/g, ''));
          if (cleanMaTX && taiXeToBaiXeMap.has(cleanMaTX)) {
            baiXeVal = taiXeToBaiXeMap.get(cleanMaTX)!;
          } else if (!cleanMaTX) {
            let targetHoTen = (r.hoTenTaiXe || '').trim();
            if (!targetHoTen && r.hoTenMaNhanVien) {
              targetHoTen = r.hoTenMaNhanVien.replace(/\s*\([^)]*\)/g, '').replace(/\s*-\s*[^-]+$/, '').trim();
            }
            if (!targetHoTen && r.laiXeDisplay) {
              targetHoTen = r.laiXeDisplay.replace(/\s*\([^)]*\)/g, '').replace(/\s*-\s*[^-]+$/, '').trim();
            }
            const cleanHoTen = targetHoTen.replace(/[-.\s]/g, '').toUpperCase();
            if (cleanHoTen && hoTenToBaiXeMap.has(cleanHoTen)) {
              const cand = hoTenToBaiXeMap.get(cleanHoTen)!;
              if (!cand.maTaiXe || (cleanSh.length >= 2 && cand.maTaiXe.slice(0, 2) === cleanSh.slice(0, 2))) {
                baiXeVal = cand.tenBaiXe;
              }
            }
          }
        } else {
          // Các công ty còn lại (kể cả CN_Công ty Cổ phần Nam Thắng Rạch Giá): ĐỘI XE lấy mặc định theo Bãi Xe
          if (sh.startsWith('CM')) baiXeVal = 'Cà Mau';
          else if (sh.startsWith('AG') || isCnRachGiaAnGiang) baiXeVal = 'An Giang';
          else if (sh.startsWith('BL')) baiXeVal = 'Bạc Liêu';
          else if (sh.startsWith('ST')) baiXeVal = 'Sóc Trăng';
          else if (sh.startsWith('HG')) baiXeVal = 'Hậu Giang';
          else if (sh.startsWith('VL')) baiXeVal = 'Vĩnh Long';
          else if (sh.startsWith('CT')) baiXeVal = 'Cần Thơ';
          else if (r.khuVuc && typeof r.khuVuc === 'string' && r.khuVuc.trim()) {
            baiXeVal = r.khuVuc.trim();
          } else if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
            baiXeVal = requestedKhuVuc.trim();
          } else if (ctyUpper.includes('CÀ MAU') || ctyUpper.includes('BẢO GIA')) {
            baiXeVal = 'Cà Mau';
          } else if (ctyUpper.includes('BẠC LIÊU')) {
            baiXeVal = 'Bạc Liêu';
          } else if (ctyUpper.includes('VĨNH LONG')) {
            baiXeVal = 'Vĩnh Long';
          } else if (ctyUpper.includes('CẦN THƠ')) {
            baiXeVal = 'Cần Thơ';
          } else {
            baiXeVal = '';
          }
        }

        const cleanMaTX_check = isXuongCa ? '' : normalizeDriverCode((r.maTaiXe || '').replace(/[-.\s]/g, ''));
        const rowKey = `${ngayCheckerVal}_${cleanBks}_${cleanMaTX_check || 'ALL'}`;
        const dc = (dieuChinhMap.get(rowKey) || (cleanMaTX_check ? dieuChinhMap.get(`${cleanBks}_${cleanMaTX_check}`) : null) || dieuChinhMap.get(cleanBks) || (cleanSh ? dieuChinhMap.get(cleanSh) : null) || {}) as any;

        if (dc.baiXe && String(dc.baiXe).trim()) {
          baiXeVal = String(dc.baiXe).trim();
        }

        const truKhacVal = Number(dc.truKhac || 0); // 30
        const truyThuKhacVal = Number(dc.truyThuKhac || 0); // 33
        const tienXangVal = Number(dc.tienXang || 0); // 52
        const ghiChuThuCongVal = String(dc.ghiChu || '').trim(); // Ghi chú nhập ở Tổng hợp doanh thu

        const isKhongChecker = isKhaiBaoKhongChecker;
        const shouldZeroOut = isXuongCa || isKhongChecker;

        // Tổng hợp ghi chú tự động từ Sửa tiền về ví GSM & Sửa hợp đồng
        const rowCountForNotes = (cleanSh ? vehRowCountMap.get(cleanSh) : 0) || (cleanBks ? vehRowCountMap.get(cleanBks) : 0) || 1;
        let autoNotesList: string[] = [];
        if (!shouldZeroOut) {
          if (cleanSh && cleanMaTX_check && editNotesDriverMap.has(`${cleanSh}_${cleanMaTX_check}`)) {
            autoNotesList.push(...(editNotesDriverMap.get(`${cleanSh}_${cleanMaTX_check}`) || []));
          } else if (cleanBks && cleanMaTX_check && editNotesDriverMap.has(`${cleanBks}_${cleanMaTX_check}`)) {
            autoNotesList.push(...(editNotesDriverMap.get(`${cleanBks}_${cleanMaTX_check}`) || []));
          }

          if (rowCountForNotes <= 1) {
            const totalVehNotes =
              (cleanSh && editNotesVehTotalMap.get(cleanSh)) ||
              (cleanBks && editNotesVehTotalMap.get(cleanBks)) ||
              [];
            for (const n of totalVehNotes) {
              if (!autoNotesList.includes(n)) autoNotesList.push(n);
            }
          } else if (autoNotesList.length === 0) {
            const unassignedNotes =
              (cleanSh && editNotesVehUnassignedMap.get(cleanSh)) ||
              (cleanBks && editNotesVehUnassignedMap.get(cleanBks)) ||
              [];
            if (unassignedNotes.length > 0) {
              for (const n of unassignedNotes) {
                if (!autoNotesList.includes(n)) autoNotesList.push(n);
              }
              if (cleanSh) editNotesVehUnassignedMap.delete(cleanSh);
              if (cleanBks) editNotesVehUnassignedMap.delete(cleanBks);
            }
          }
        }
        const ghiChuTuDongVal = Array.from(new Set(autoNotesList)).join('; ');
        const filteredAutoNotes = Array.from(new Set(autoNotesList)).filter(
          (n) => !ghiChuThuCongVal.includes(n)
        );
        const ghiChuVal = [ghiChuThuCongVal, filteredAutoNotes.join('; ')].filter(Boolean).join(' | '); // 12

        const baseDttt = shouldZeroOut ? 0 : Number(r.doanhThuThucTe || 0);
        // 6. Doanh thu thực tế (áp dụng - Trừ khác + Truy thu khác)
        const dttt = shouldZeroOut ? 0 : Math.max(0, baseDttt - truKhacVal + truyThuKhacVal);
        const tongKmVD = shouldZeroOut ? 0 : Math.round(Number(r.tongKmVanDoanh || 0) * 10) / 10;
        const kmCK = shouldZeroOut ? 0 : Math.round(Number(r.kmCoKhach || 0) * 10) / 10;
        const kmRong = shouldZeroOut ? 0 : Math.round(Math.max(0, tongKmVD - kmCK) * 10) / 10;

        const truChenhLechHD = shouldZeroOut ? 0 : Number(r.truChenhLechHopDong || 0); // 20
        const truCupCo = shouldZeroOut ? 0 : Number(r.truCupCo || 0); // 21
        const truAppKH = shouldZeroOut ? 0 : Number(r.truAppKhachHang || 0); // 22
        const truQua5h = shouldZeroOut ? 0 : Number(r.truCuocQua5h || 0); // 27
        const truKhac = shouldZeroOut ? 0 : truKhacVal; // 30. Trừ khác (người dùng nhập thủ công)
        const truAppXSM = shouldZeroOut ? 0 : Number(r.truAppXanhSm || 0); // 35
        const truAppVNP = shouldZeroOut ? 0 : Number(r.truAppVnpay || 0); // 39

        // 10. Tổng khoản trừ (20+21+22+27+30+35+39)
        const tongKhoanTru = shouldZeroOut ? 0 : ((truChenhLechHD + truCupCo + truAppKH + truQua5h + truAppXSM + truAppVNP) + truKhac);

        const truyThuKmHD = shouldZeroOut ? 0 : Number(r.truyThuKmHopDong || 0); // 23
        const truyThuAppXSM = shouldZeroOut ? 0 : Number(r.truyThuAppXanhSm || 0); // 24
        const truyThuAppKH = shouldZeroOut ? 0 : Number(r.truyThuAppKhachHang || 0); // 25
        const truyThuThucThu = shouldZeroOut ? 0 : Number(r.truyThuThucThu || 0); // 31
        const truyThuGioCho = shouldZeroOut ? 0 : Number(r.truyThuGioCho || 0); // 32
        const truyThuKhac = shouldZeroOut ? 0 : truyThuKhacVal; // 33. Truy thu khác (người dùng nhập thủ công)
        const truyThuAppVNP = shouldZeroOut ? 0 : Number(r.truyThuAppVnpay || 0); // 38

        // 11. Tổng khoản truy thu (23+24+25+31+32+33+38)
        const tongKhoanTruyThu = shouldZeroOut ? 0 : ((truyThuKmHD + truyThuAppXSM + truyThuAppKH + truyThuThucThu + truyThuGioCho + truyThuAppVNP) + truyThuKhac);

        const veViTipGsmGoc = shouldZeroOut ? 0 : Number(r.tienVeViTipGsmApDung || 0);
        const customVeViTipGsmVal = null;
        const veViTipGSM = veViTipGsmGoc; // 26: Chỉ lấy từ tab Cuốc xe Xanh SM
        const kmGSM = shouldZeroOut ? 0 : Number(r.truKhuyenMaiGsm || 0); // 28
        const kmAppKH = shouldZeroOut ? 0 : Number(r.truKhuyenMaiAppKhach || 0); // 29
        // 37. Trả trước / sau: Lấy tổng các giao dịch hợp lệ của xe / tài xế
        let rawTraTruocTraSau = 0;
        if (cleanSh && cleanMaTX_check && traTruocTraSauDriverMap.has(`${cleanSh}_${cleanMaTX_check}`)) {
          rawTraTruocTraSau = traTruocTraSauDriverMap.get(`${cleanSh}_${cleanMaTX_check}`) || 0;
        } else if (cleanBks && cleanMaTX_check && traTruocTraSauDriverMap.has(`${cleanBks}_${cleanMaTX_check}`)) {
          rawTraTruocTraSau = traTruocTraSauDriverMap.get(`${cleanBks}_${cleanMaTX_check}`) || 0;
        }

        const rowCount = (cleanSh ? vehRowCountMap.get(cleanSh) : 0) || (cleanBks ? vehRowCountMap.get(cleanBks) : 0) || 1;
        if (rowCount <= 1) {
          rawTraTruocTraSau =
            (cleanSh && traTruocTraSauVehTotalMap.get(cleanSh)) ||
            (cleanBks && traTruocTraSauVehTotalMap.get(cleanBks)) ||
            rawTraTruocTraSau;
        } else if (rawTraTruocTraSau === 0) {
          const unassigned =
            (cleanSh && traTruocTraSauVehUnassignedMap.get(cleanSh)) ||
            (cleanBks && traTruocTraSauVehUnassignedMap.get(cleanBks)) ||
            0;
          if (unassigned > 0) {
            rawTraTruocTraSau = unassigned;
            if (cleanSh) traTruocTraSauVehUnassignedMap.delete(cleanSh);
            if (cleanBks) traTruocTraSauVehUnassignedMap.delete(cleanBks);
          }
        }

        const truTraTruocTraSau = shouldZeroOut ? 0 : Number(rawTraTruocTraSau || 0); // 37
        const veViVNP = shouldZeroOut ? 0 : Number(r.veViVnpay || 0); // 40

        // 14. Tổng tiền thực thu (doanh thu thực tế - mục 26 - mục 28 - mục 29 - mục 37 - mục 40, cho phép số âm)
        const tongTienThucThu = shouldZeroOut ? 0 : (dttt - veViTipGSM - kmGSM - kmAppKH - truTraTruocTraSau - veViVNP);

        const tongCuocXeVal = shouldZeroOut ? 0 : Number(r.tongCuocXe || 0);
        const soCuocHopLeVal = shouldZeroOut ? 0 : Number(r.soCuocHopLe || 0);
        const soCuocBiTruVal = shouldZeroOut ? 0 : Number(r.soCuocBiTru || 0);
        const soCuocHopDongVal = shouldZeroOut ? 0 : Number(r.soCuocHopDong || 0);
        const soCuocGsmVal = shouldZeroOut ? 0 : Number(r.soCuocGsm || 0);
        const soCuocAppKhachVal = shouldZeroOut ? 0 : Number(r.soCuocAppKhach || 0);

        totalCuoc += tongCuocXeVal;
        totalDoanhThu += dttt;
        totalThucThu += tongTienThucThu;
        totalKmVanDoanh += tongKmVD;
        totalKmCoKhach += kmCK;
        totalKhoanTru += tongKhoanTru;
        totalKhoanTruyThu += tongKhoanTruyThu;

        const tenCongTyVal = getTenCongTyBySoHieu(r.soHieu, r.bienSo, r.khuVuc);
        const hinhThucKinhDoanhVal = htkdFallback.resolveHtkd(r.hinhThucKinhDoanh, r.soHieu, r.bienSo);
        const loaiHinhHopTacVal = htkdFallback.resolveLhht(r.loaiHinhHopTac, r.soHieu, r.bienSo);
        const hinhThucLuongVal = htkdFallback.resolveHtl(r.hinhThucLuong, r.soHieu, r.bienSo);
        const htkdLower = String(hinhThucKinhDoanhVal).trim().toLowerCase();
        const isPhuQuocCty =
          tenCongTyVal.toLowerCase().includes('phú quốc') ||
          tenCongTyVal.toLowerCase().includes('phu quoc') ||
          String(r.soHieu || '').trim().toUpperCase().startsWith('PQ');
        const isDienHoacXangAnChia =
          htkdLower === 'điện ăn chia' ||
          htkdLower === 'xăng ăn chia' ||
          htkdLower.includes('điện ăn chia') ||
          htkdLower.includes('xăng ăn chia') ||
          htkdLower === 'dien an chia' ||
          htkdLower === 'xang an chia';
        const isPhuQuocCheckerAnChia =
          isPhuQuocCty && loaiHinhCheckerVal === 'CHECKER' && isDienHoacXangAnChia;
        const hoTroTaiNanVal = isPhuQuocCheckerAnChia ? 10000 : 0;
        const kdTiepThiVal = isPhuQuocCheckerAnChia ? 70000 : 0;

        const normRowMaTaiXe = isXuongCa ? null : (normalizeDriverCode(r.maTaiXe) || null);
        const normRowHoTenMaNV = isXuongCa ? '' : normalizeDriverDisplayText(r.hoTenMaNhanVien || r.laiXeDisplay || '');
        const normRowLaiXeDisplay = isXuongCa ? '' : normalizeDriverDisplayText(r.laiXeDisplay || '');

        return {
          id: `${r.soHieu || r.bienSo || 'XE'}_${normRowMaTaiXe || r.hoTenTaiXe || idx}`,
          // 0. Trạng thái GPS (chỉ để xem, không lưu vào database chốt doanh thu)
          trangThaiGps: trangThaiGps,
          // 1. Ngày checker
          ngayChecker: ngayCheckerVal,
          // 2. Bks
          bienSo: r.bienSo || '—',
          // 3. mã nhân viên
          maTaiXe: normRowMaTaiXe,
          // 4. tên công ty
          tenCongTy: tenCongTyVal,
          // 5. Họ tên - mã nhân viên
          hoTenMaNhanVien: normRowHoTenMaNV,
          hoTenTaiXe: isXuongCa ? null : (r.hoTenTaiXe || null),
          laiXeDisplay: normRowLaiXeDisplay,
          // 6. doanh thu thực tế
          doanhThuThucTe: dttt,
          // 7. tổng số cuốc
          tongCuocXe: tongCuocXeVal,
          soCuocHopLe: soCuocHopLeVal,
          soCuocBiTru: soCuocBiTruVal,
          // 8. tổng kilomet vận doanh (bc đồng hồ thô)
          tongKmVanDoanh: tongKmVD,
          // 9. kilomet có khách (bc đồng hồ thô)
          kmCoKhach: kmCK,
          // 10. tổng khoản trừ (mục 20+21+22+27+30+35+39)
          tongKhoanTru,
          // 11. tổng khoản truy thu (mục 23+24+25+31+32+33+38)
          tongKhoanTruyThu,
          // 12. ghi chú
          ghiChu: ghiChuVal,
          ghiChuThuCong: ghiChuThuCongVal,
          ghiChuTuDong: ghiChuTuDongVal,
          // 13. kilomet rỗng (tổng kilomet - kilomet có khách)
          kmRong,
          // 14. tổng tiền thực thu (doanh thu thực tế - mục 26 - mục 28 - mục 29 - mục 37 - mục 40)
          tongTienThucThu,
          // 15. số hiệu xe
          soHieu: r.soHieu || '—',
          // 16. số cuốc hủy (tạm để trống)
          soCuocHuy: 0,
          // 17. tổng số cuốc hợp đồng hoàn thành trong ngày
          soCuocHopDong: soCuocHopDongVal,
          // 18. tổng số cuốc gsm hoàn thành trong ngày
          soCuocGsm: soCuocGsmVal,
          // 19. loại hình hợp tác (lấy theo danh sách lên xuống ca)
          loaiHinhHopTac: loaiHinhHopTacVal,
          // 20. trừ chênh lệch hợp đồng/tour (số tiền chênh lệch giữa đồng hồ và tiền đăng ký hợp đồng ban đầu + số tiền khuyến mãi bệnh viện bến tàu)
          truChenhLechHopDong: truChenhLechHD,
          // 21. trừ cụp cò (số tiền trừ cụp cò/test xe/lỗi thiết bị/công vụ trong bc đồng hồ thô)
          truCupCo,
          // 22. trừ app khách hàng (số tiền chênh lệch giữa app khách hàng và đồng hồ khi thu theo giá app và giá app < giá đồng hồ)
          truAppKhachHang: truAppKH,
          // 23. truy thu kilomet hợp đồng (tổng tiền truy thu kilomet hợp đồng)
          truyThuKmHopDong: truyThuKmHD,
          // 24. truy thu app app xanh sm (số tiền chênh lệch giữa app xanh sm và đồng hồ khi thu theo giá app và giá app > giá đồng hồ)
          truyThuAppXanhSm: truyThuAppXSM,
          // 25. truy thu app app khách hàng (số tiền chênh lệch giữa app khách hàng và đồng hồ khi thu theo giá app và giá app > giá đồng hồ)
          truyThuAppKhachHang: truyThuAppKH,
          // 26. Tiền về ví app xanh sm áp dụng + Tip gsm áp dụng
          tienVeViTipGsmApDung: veViTipGSM,
          tienVeViTipGsmGoc: veViTipGsmGoc,
          customVeViTipGsmApDung: customVeViTipGsmVal,
          // 27. Trừ cuốc xe quá 5h (trong bc đồng hồ thô)
          truCuocQua5h: truQua5h,
          // 28. Trừ khuyến mãi gsm áp dụng
          truKhuyenMaiGsm: kmGSM,
          // 29. Trừ khuyến mãi app khách hàng
          truKhuyenMaiAppKhach: kmAppKH,
          // 30. Trừ khác (người dùng nhập qua popup detail)
          truKhac,
          // 31. truy thu thực thu (số tiền truy thu các hợp đồng mà trạng thái là có nhập nếu cao hơn giá hợp đồng app tự tính được + số tiền thu chênh lệch khi đăng ký hợp đồng hợp lệ nhưng chạy không đủ kilomet vẫn phải tính theo hợp đồng)
          truyThuThucThu,
          // 32. truy thu giờ chờ (số tiền truy thu vượt giờ chờ trong hợp đồng)
          truyThuGioCho,
          // 33. truy thu khác (người dùng nhập qua popup detail)
          truyThuKhac,
          // 34. bãi xe (lấy theo khai báo bãi xe của tài xế)
          baiXe: baiXeVal,
          // 35. trừ app xanh sm (số tiền chênh lệch giữa app xanh sm và đồng hồ khi thu theo giá app và giá app < giá đồng hồ)
          truAppXanhSm: truAppXSM,
          // 36. hình thức kinh doanh (lấy theo danh sách lên xuống ca)
          hinhThucKinhDoanh: hinhThucKinhDoanhVal,
          // 37. trừ trả trước - trả sau
          truTraTruocTraSau,
          // 38. truy thu app app vnpay (số tiền chênh lệch giữa app vnpay và đồng hồ khi thu theo giá app và giá app > giá đồng hồ)
          truyThuAppVnpay: truyThuAppVNP,
          // 39. trừ app app vnpay (số tiền chênh lệch giữa app vnpay và đồng hồ khi thu theo giá app và giá app < giá đồng hồ)
          truAppVnpay: truAppVNP,
          // 40. về ví vnpay (số tiền về ví vnpay được áp dụng)
          veViVnpay: veViVNP,
          // 41. số cuốc app khách hàng (tổng cuốc app khách hàng hoàn thành trong ca)
          soCuocAppKhach: soCuocAppKhachVal,
          // 42. hình thức lương ngày/tháng (lấy theo danh sách lên xuống ca)
          hinhThucLuong: hinhThucLuongVal,
          // 43. Số chỗ
          soCho: r.soCho ? (String(r.soCho).includes('chỗ') ? String(r.soCho) : `${r.soCho} chỗ`) : '5 chỗ',
          // 44. loại hình checker (CHECKER hoặc KHÔNG CHECKER)
          loaiHinhChecker: loaiHinhCheckerVal,
          // 45. trạng thái lên/xuống ca (chỉ được phép là 'Lên ca' hoặc 'Xuống ca')
          trangThaiCa: isXuongCa ? 'Xuống ca' : 'Lên ca',
          // 46. tổng số tiền trên đồng hồ thô
          tongTienDongHoTho: Number(r.tongTienDongHoTho || 0),
          // 47. lý do xuống ca (nếu có)
          lyDoXuongCa: r.lyDoXuongCa || '',
          // 48. ngày nhập
          ngayNhap: ngayCheckerVal,
          // 49. Hỗ trợ TN
          hoTroTaiNan: hoTroTaiNanVal,
          // 50. Kinh doanh tiếp thị
          kdTiepThi: kdTiepThiVal,
          // 51. rửa xe (tạm để trống)
          ruaXe: 0,
          // 52. Tiền xăng
          tienXang: tienXangVal,
        };
      });

      // Sắp xếp: Ưu tiên các xe đang 'Lên ca' có loại hình 'CHECKER' nhưng trạng thái GPS là 'Mất tín hiệu' hoặc 'Chưa có dữ liệu' lên các dòng đầu tiên,
      // sau đó đến các xe có cuốc / có doanh thu, tiếp theo là các xe không cuốc bổ sung theo danh sách lên ca
      const getCheckerLenCaGpsPriority = (row: any): number => {
        if (row.loaiHinhChecker === 'KHÔNG CHECKER' || row.trangThaiCa !== 'Lên ca') {
          return 2;
        }
        const gps = String(row.trangThaiGps || '').trim();
        if (gps === 'Mất tín hiệu') return 0;
        if (!gps || gps === 'Chưa có dữ liệu') return 1;
        return 2;
      };

      processedRows.sort((a: any, b: any) => {
        const aGpsPrio = getCheckerLenCaGpsPriority(a);
        const bGpsPrio = getCheckerLenCaGpsPriority(b);
        if (aGpsPrio !== bGpsPrio) return aGpsPrio - bGpsPrio;

        const aHasTrip = a.loaiHinhChecker !== 'KHÔNG CHECKER' && (a.tongCuocXe > 0 || a.doanhThuThucTe > 0 || a.tongTienDongHoTho > 0);
        const bHasTrip = b.loaiHinhChecker !== 'KHÔNG CHECKER' && (b.tongCuocXe > 0 || b.doanhThuThucTe > 0 || b.tongTienDongHoTho > 0);
        if (aHasTrip && !bHasTrip) return -1;
        if (!aHasTrip && bHasTrip) return 1;

        const aKcWithMoney = a.loaiHinhChecker === 'KHÔNG CHECKER' && a.tongTienDongHoTho > 0;
        const bKcWithMoney = b.loaiHinhChecker === 'KHÔNG CHECKER' && b.tongTienDongHoTho > 0;
        if (aKcWithMoney && !bKcWithMoney) return -1;
        if (!aKcWithMoney && bKcWithMoney) return 1;

        const aKey = (a.soHieu && a.soHieu !== '—') ? a.soHieu : (a.bienSo || '');
        const bKey = (b.soHieu && b.soHieu !== '—') ? b.soHieu : (b.bienSo || '');
        return aKey.localeCompare(bKey, undefined, { numeric: true });
      });

      let baseSoChecker = 0;
      let baseSoKhongChecker = 0;
      let baseLenCa = 0;
      let baseXuongCa = 0;
      let baseSoPhaiThuAm = 0;
      const lhhtSet = new Set<string>();
      const htkdSet = new Set<string>();
      for (const r of processedRows) {
        if (r.loaiHinhChecker === 'KHÔNG CHECKER') baseSoKhongChecker++;
        else baseSoChecker++;
        if (r.trangThaiCa === 'Xuống ca') baseXuongCa++;
        else baseLenCa++;
        if (Number(r.tongTienThucThu || 0) < 0) baseSoPhaiThuAm++;
        const lh = String(r.loaiHinhHopTac || '').trim();
        if (lh && lh !== '—' && lh !== '-') lhhtSet.add(lh);
        const ht = String(r.hinhThucKinhDoanh || '').trim();
        if (ht && ht !== '—' && ht !== '-') htkdSet.add(ht);
      }
      const loaiHinhHopTacs = Array.from(lhhtSet).sort((a, b) => a.localeCompare(b, 'vi'));
      const hinhThucKinhDoanhs = Array.from(htkdSet).sort((a, b) => a.localeCompare(b, 'vi'));

      const baseStats = {
        tongCa: processedRows.length,
        tongLenCa: baseLenCa,
        tongXuongCa: baseXuongCa,
        soCuocChecker: baseSoChecker,
        soCuocKhongChecker: baseSoKhongChecker,
        soCaPhaiThuAm: baseSoPhaiThuAm,
        tongCuoc: totalCuoc,
        tongDoanhThu: totalDoanhThu,
        tongDoanhThuThucTe: totalDoanhThu,
        tongThucThu: totalThucThu,
        tongKmVanDoanh: Math.round(totalKmVanDoanh * 10) / 10,
        tongKmCoKhach: Math.round(totalKmCoKhach * 10) / 10,
        tongKmRong: Math.round(Math.max(0, totalKmVanDoanh - totalKmCoKhach) * 10) / 10,
        tongTruTien: totalKhoanTru,
        tongTruyThu: totalKhoanTruyThu,
        tongXe: uniqueVehicles.size,
        tongTaiXe: uniqueDrivers.size,
        tongVeVi: totalDoanhThu,
      };

      const finalKhuVucs = allowedKhuVucs && allowedKhuVucs.length > 0 
        ? allowedKhuVucs 
        : (khuVucs.length > 0 ? khuVucs : ['Cà Mau', 'Rạch Giá', 'Phú Quốc', 'Vĩnh Long', 'Cần Thơ', 'Bạc Liêu', 'Hậu Giang', 'Sóc Trăng', 'An Giang']);

      baseData = {
        processedRows,
        stats: baseStats,
        khuVucs: finalKhuVucs,
        loaiHinhHopTacs,
        hinhThucKinhDoanhs,
      };
      if (!noCache) {
        setTongHopBaseCache(baseCacheKey, baseData, 15000);
      }
      }

      let filteredRows = baseData.processedRows as any[];
      let activeStats = baseData.stats;

      const hasExtraFilters =
        Boolean(search) ||
        (loaiCheckerFilter && loaiCheckerFilter !== 'ALL') ||
        (phanLoaiCa && phanLoaiCa !== 'ALL') ||
        (loaiHinhHopTacFilter && loaiHinhHopTacFilter !== 'ALL') ||
        (hinhThucKinhDoanhFilter && hinhThucKinhDoanhFilter !== 'ALL') ||
        (phaiThuAmFilter && phaiThuAmFilter !== 'ALL');

      if (search) {
        const q = search.trim().toLowerCase();
        const cleanQ = q.replace(/[-.\s]/g, '');
        filteredRows = filteredRows.filter((r: any) => {
          const sh = String(r.soHieu || '').toLowerCase();
          const bs = String(r.bienSo || '').toLowerCase();
          const cleanBs = bs.replace(/[-.\s]/g, '');
          const htmnv = String(r.hoTenMaNhanVien || '').toLowerCase();
          const mtx = String(r.maTaiXe || '').toLowerCase();
          const httx = String(r.hoTenTaiXe || '').toLowerCase();
          return (
            sh.includes(q) ||
            bs.includes(q) ||
            (cleanQ && cleanBs.includes(cleanQ)) ||
            htmnv.includes(q) ||
            mtx.includes(q) ||
            httx.includes(q)
          );
        });
      }

      if (loaiCheckerFilter && loaiCheckerFilter !== 'ALL') {
        if (loaiCheckerFilter === 'CHECKER') {
          filteredRows = filteredRows.filter((r: any) => r.loaiHinhChecker !== 'KHÔNG CHECKER');
        } else if (loaiCheckerFilter === 'KHONG_CHECKER') {
          filteredRows = filteredRows.filter((r: any) => r.loaiHinhChecker === 'KHÔNG CHECKER');
        }
      }

      if (phanLoaiCa && phanLoaiCa !== 'ALL') {
        if (phanLoaiCa === 'LEN_CA') {
          filteredRows = filteredRows.filter((r: any) => r.trangThaiCa === 'Lên ca');
        } else if (phanLoaiCa === 'XUONG_CA') {
          filteredRows = filteredRows.filter((r: any) => r.trangThaiCa === 'Xuống ca');
        }
      }

      if (loaiHinhHopTacFilter && loaiHinhHopTacFilter !== 'ALL') {
        const targetLh = loaiHinhHopTacFilter.trim().toLowerCase();
        filteredRows = filteredRows.filter(
          (r: any) => String(r.loaiHinhHopTac || '').trim().toLowerCase() === targetLh
        );
      }

      if (hinhThucKinhDoanhFilter && hinhThucKinhDoanhFilter !== 'ALL') {
        const targetHt = hinhThucKinhDoanhFilter.trim().toLowerCase();
        filteredRows = filteredRows.filter(
          (r: any) => String(r.hinhThucKinhDoanh || '').trim().toLowerCase() === targetHt
        );
      }

      if (phaiThuAmFilter === 'AM') {
        filteredRows = filteredRows.filter((r: any) => Number(r.tongTienThucThu || 0) < 0);
      } else if (phaiThuAmFilter === 'KHONG_AM') {
        filteredRows = filteredRows.filter((r: any) => Number(r.tongTienThucThu || 0) >= 0);
      }

      if (hasExtraFilters) {
        let sCuoc = 0;
        let sDoanhThu = 0;
        let sThucThu = 0;
        let sKmVD = 0;
        let sKmCK = 0;
        let sTru = 0;
        let sTruyThu = 0;
        const uVehicles = new Set<string>();
        const uDrivers = new Set<string>();
        for (const r of filteredRows) {
          sCuoc += Number(r.tongCuocXe || 0);
          sDoanhThu += Number(r.doanhThuThucTe || 0);
          sThucThu += Number(r.tongTienThucThu || 0);
          sKmVD += Number(r.tongKmVanDoanh || 0);
          sKmCK += Number(r.kmCoKhach || 0);
          sTru += Number(r.tongKhoanTru || 0);
          sTruyThu += Number(r.tongKhoanTruyThu || 0);
          if (r.soHieu && r.soHieu !== '—') uVehicles.add(r.soHieu);
          else if (r.bienSo && r.bienSo !== '—') uVehicles.add(r.bienSo);
          const drv = r.maTaiXe || r.hoTenTaiXe;
          if (drv && drv !== 'Xuống ca' && drv !== 'Không tìm được') uDrivers.add(drv);
        }
        activeStats = {
          ...baseData.stats,
          tongCuoc: sCuoc,
          tongDoanhThu: sDoanhThu,
          tongDoanhThuThucTe: sDoanhThu,
          tongThucThu: sThucThu,
          tongKmVanDoanh: Math.round(sKmVD * 10) / 10,
          tongKmCoKhach: Math.round(sKmCK * 10) / 10,
          tongKmRong: Math.round(Math.max(0, sKmVD - sKmCK) * 10) / 10,
          tongTruTien: sTru,
          tongTruyThu: sTruyThu,
          tongXe: uVehicles.size,
          tongTaiXe: uDrivers.size,
          tongVeVi: sDoanhThu,
        };
      }

      if (sortByParam) {
        const viCollator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });
        const dirMul = sortDirSql === 'ASC' ? 1 : -1;
        filteredRows = [...filteredRows].sort((a: any, b: any) => {
          const va = a?.[sortByParam];
          const vb = b?.[sortByParam];
          const emptyA = va === null || va === undefined || va === '' || va === '—' || va === '-';
          const emptyB = vb === null || vb === undefined || vb === '' || vb === '—' || vb === '-';
          if (emptyA && emptyB) return 0;
          if (emptyA) return 1;
          if (emptyB) return -1;
          if (typeof va === 'number' && typeof vb === 'number') {
            return (va - vb) * dirMul;
          }
          return viCollator.compare(String(va), String(vb)) * dirMul;
        });
      }

      const totalRows = filteredRows.length;
      const startIndex = isAll ? 0 : (page - 1) * pageSize;
      const endIndex = isAll ? totalRows : startIndex + pageSize;
      const paginatedData = filteredRows.slice(startIndex, endIndex);

      return {
        success: true,
        tab,
        total: totalRows,
        page,
        pageSize,
        totalPages: isAll ? 1 : (Math.ceil(totalRows / pageSize) || 1),
        data: paginatedData,
        stats: activeStats,
        khuVucs: baseData.khuVucs,
        loaiHinhHopTacs: baseData.loaiHinhHopTacs || [],
        hinhThucKinhDoanhs: baseData.hinhThucKinhDoanhs || [],
      };
    }

    // ==========================================
    // TAB: TRIPS (CÁC CHUYẾN ĐI KHÔNG LẤY CUỐC HỢP ĐỒNG)
    // Các trường: số hiệu xe, ngày giờ đón, ngày giờ trả, km có khách, doanh thu thực tế,
    // điểm đi, điểm đến, loại cuốc (CUỐC LẺ, APP KHÁCH HÀNG, VNPAY, Xanh SM - không lấy hợp đồng),
    // họ tên - mã nhân viên, createdAt (lấy theo ngày checker), areas (tạm để trống)
    // ==========================================
    if (tab === 'trips') {
      const conditions: string[] = ['1=1'];

      // BẮT BUỘC: Không lấy cuốc hợp đồng hợp lệ (nhưng vẫn lấy nếu cuốc đồng hồ đó đã tính theo Xanh SM hoặc VNPAY)
      conditions.push(`NOT (dh.idXanhSm IS NULL AND dh.orderIdXanhSm IS NULL AND dh.idCuocVnpay IS NULL AND dh.maCuocVnpay IS NULL AND ((dh.maHopDong IS NOT NULL AND LTRIM(RTRIM(dh.maHopDong)) <> '' AND (ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 OR dh.soHieu LIKE 'PQ%')) OR dh.loaiCuoc LIKE N'%hợp đồng%' OR dh.loaiCuoc LIKE N'%hop dong%'))`);
      // Không lấy cuốc bị trừ
      conditions.push(`ISNULL(dh.isTruCuoc, 0) = 0`);

      // BẮT BUỘC: CHỈ LẤY NHỮNG XE CHECKER (Loại trừ các xe khớp cả BKS và Số tài trong danh mục Xe không Checker)
      const tripsViewerCongTyId = auth && !auth.isAdmin ? auth.congTyId : null;
      conditions.push(`NOT (${buildSqlKhongCheckerCondition('dh.bienSo', 'dh.soHieu', tripsViewerCongTyId)})`);

      // BẮT BUỘC: CHỈ LẤY XE CÓ LÁI XE / LÊN CA (Không lấy xe xuống ca / chưa có lái xe)
      conditions.push(`NOT (dh.isManualDriver = 1 AND dh.hoTenTaiXe LIKE N'%xuống%')`);
      conditions.push(`(
        (dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '' AND dh.hoTenTaiXe NOT LIKE N'%xuống%')
        OR EXISTS (
          SELECT 1 FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
          WHERE (lc.soTai = dh.soHieu OR lc.bienKiemSoat = dh.bienSo)
            AND (lc.trangThaiCa IS NULL OR lc.trangThaiCa NOT LIKE N'%xuống%')
            AND (lc.thoiGianLenCa IS NULL OR lc.thoiGianLenCa <= dh.batDau)
            AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa > dh.batDau)
        )
        OR EXISTS (
          SELECT 1 FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
          INNER JOIN [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK) ON nk.phuongTienId = pt.id
          LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
          WHERE (COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) = dh.soHieu OR pt.soTai = dh.soHieu OR pt.bienKiemSoat = dh.bienSo)
            AND nk.ngayXoa IS NULL
            AND (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)
            AND nk.thoiGianBatDau <= dh.batDau
            AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc > dh.batDau)
        )
      )`);

      if (allowedKhuVucs) {
        const pList = allowedKhuVucs.map((kv, i) => {
          const p = `authKv_${i}`;
          countReq.input(p, sql.NVarChar, `%${kv}%`);
          dataReq.input(p, sql.NVarChar, `%${kv}%`);
          return buildRegionCondition(kv, p);
        });
        if (auth?.congTyId) {
          countReq.input('authCongTyId', sql.Int, auth.congTyId);
          dataReq.input('authCongTyId', sql.Int, auth.congTyId);
          countReq.input('authUsername', sql.NVarChar, auth.user?.tenDangNhap || '');
          dataReq.input('authUsername', sql.NVarChar, auth.user?.tenDangNhap || '');
          conditions.push(`(
            (ISNULL(LTRIM(RTRIM(dh.soHieu)), '') <> '' AND (${pList.join(' OR ')}))
            OR dh.nguoiTao = @authUsername 
            OR dh.nguoiTao IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WHERE congTyId = @authCongTyId)
            OR ((dh.nguoiTao IS NULL OR dh.nguoiTao NOT IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WHERE congTyId IS NOT NULL)) AND (${pList.join(' OR ')}))
          )`);
          conditions.push(`(
            (ISNULL(LTRIM(RTRIM(dh.soHieu)), '') <> '' AND (${pList.join(' OR ')}))
            OR dh.nguoiTao IS NULL
            OR dh.nguoiTao NOT IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WHERE congTyId IS NOT NULL AND congTyId <> @authCongTyId)
          )`);
        } else if (auth?.user?.tenDangNhap) {
          countReq.input('authUsername', sql.NVarChar, auth.user.tenDangNhap);
          dataReq.input('authUsername', sql.NVarChar, auth.user.tenDangNhap);
          conditions.push(`((ISNULL(LTRIM(RTRIM(dh.soHieu)), '') <> '' AND (${pList.join(' OR ')})) OR dh.nguoiTao = @authUsername OR (dh.nguoiTao IS NULL AND (${pList.join(' OR ')})))`);
        } else {
          conditions.push(`(${pList.join(' OR ')})`);
        }
      }

      if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
        conditions.push(buildRegionCondition(requestedKhuVuc, 'khuVuc'));
        countReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
        dataReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
      }

      if (search) {
        const cleanSearch = search.replace(/[-.\s]/g, '');
        conditions.push(`(
          dh.soHieu LIKE @search OR
          dh.bienSo LIKE @search OR
          dh.cleanBienSo LIKE @cleanSearch OR
          dh.hoTenTaiXe LIKE @search OR
          dh.maTaiXe LIKE @search OR
          dh.diemDau LIKE @search OR
          dh.diemCuoi LIKE @search
        )`);
        countReq.input('search', sql.NVarChar, `%${search}%`);
        dataReq.input('search', sql.NVarChar, `%${search}%`);
        countReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
        dataReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
      }

      if (normalizedNgay) {
        conditions.push(`(
          dh.caDoiSoat = @ngayDoiSoat 
          OR (
            dh.caDoiSoat IS NULL 
            AND dh.batDau >= @startWindow 
            AND dh.batDau < @endWindow
          )
        )`);
        countReq.input('ngayDoiSoat', sql.VarChar(20), normalizedNgay);
        dataReq.input('ngayDoiSoat', sql.VarChar(20), normalizedNgay);
        countReq.input('startWindow', sql.DateTime, startWindow);
        dataReq.input('startWindow', sql.DateTime, startWindow);
        countReq.input('endWindow', sql.DateTime, endWindow);
        dataReq.input('endWindow', sql.DateTime, endWindow);
      } else {
        if (startWindow) {
          conditions.push('dh.batDau >= @startWindow');
          countReq.input('startWindow', sql.DateTime, startWindow);
          dataReq.input('startWindow', sql.DateTime, startWindow);
        }
        if (endWindow) {
          conditions.push('dh.batDau < @endWindow');
          countReq.input('endWindow', sql.DateTime, endWindow);
          dataReq.input('endWindow', sql.DateTime, endWindow);
        }
      }

      // Base query WHERE
      const baseDhWhereClause = conditions.join(' AND ');

      // Filter theo Loại Cuốc trong tab Trips (CUỐC LẺ, APP KHÁCH HÀNG, VNPAY, Xanh SM)
      const filterConditions = [...conditions];
      if (loaiCuocFilter && loaiCuocFilter !== 'ALL') {
        if (loaiCuocFilter === 'CUỐC LẺ' || loaiCuocFilter === 'Cuốc lẻ') {
          filterConditions.push(`(dh.idXanhSm IS NULL AND dh.orderIdXanhSm IS NULL AND dh.idCuocVnpay IS NULL AND dh.maCuocVnpay IS NULL AND dh.idCuocApp IS NULL AND dh.maCuocApp IS NULL AND (dh.loaiCuoc IS NULL OR dh.loaiCuoc = N'Cuốc lẻ'))`);
        } else if (loaiCuocFilter === 'APP KHÁCH HÀNG' || loaiCuocFilter.toLowerCase().includes('khách hàng') || loaiCuocFilter.toLowerCase().includes('khach hang')) {
          filterConditions.push(`(dh.idCuocApp IS NOT NULL OR dh.maCuocApp IS NOT NULL OR dh.loaiCuoc LIKE N'%app khách hàng%' OR dh.loaiCuoc LIKE N'%app khach hang%')`);
        } else if (loaiCuocFilter === 'VNPAY' || loaiCuocFilter.toLowerCase().includes('vnpay')) {
          filterConditions.push(`(dh.idCuocVnpay IS NOT NULL OR dh.maCuocVnpay IS NOT NULL OR dh.loaiCuoc LIKE N'%VNPAY%' OR dh.loaiCuoc LIKE N'%vnpay%')`);
        } else if (loaiCuocFilter === 'Xanh SM' || loaiCuocFilter.toLowerCase().includes('xanh sm') || loaiCuocFilter.toLowerCase().includes('gsm')) {
          filterConditions.push(`(dh.idXanhSm IS NOT NULL OR dh.orderIdXanhSm IS NOT NULL OR dh.loaiCuoc LIKE N'%Xanh SM%' OR dh.loaiCuoc LIKE N'%xanh sm%' OR dh.loaiCuoc LIKE N'%GSM%')`);
        }
      }
      const filterDhWhereClause = filterConditions.join(' AND ');

      const statsPromise = !isExport
        ? countReq.query(`
            SELECT 
              COUNT(*) AS totalAll,
              SUM(ISNULL(dh.kmCoKhach, 0)) AS tongKmCoKhach,
              SUM(ISNULL(dh.kmRong, 0)) AS tongKmRong,
              SUM(ISNULL(dh.tongKm, 0)) AS tongKmVanDoanh,
              SUM(ISNULL(dh.thanhTien, 0)) AS tongThanhTienDongHo,
              SUM(COALESCE(NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.thanhTien, 0))) AS tongDoanhThuThucTe,
              COUNT(CASE WHEN (dh.idXanhSm IS NULL AND dh.orderIdXanhSm IS NULL AND dh.idCuocVnpay IS NULL AND dh.maCuocVnpay IS NULL AND dh.idCuocApp IS NULL AND dh.maCuocApp IS NULL AND (dh.loaiCuoc IS NULL OR dh.loaiCuoc = N'Cuốc lẻ')) THEN 1 END) AS soCuocLe,
              COUNT(CASE WHEN (dh.idCuocApp IS NOT NULL OR dh.maCuocApp IS NOT NULL OR dh.loaiCuoc LIKE N'%app khách hàng%' OR dh.loaiCuoc LIKE N'%app khach hang%') THEN 1 END) AS soCuocAppKhach,
              COUNT(CASE WHEN (dh.idXanhSm IS NOT NULL OR dh.orderIdXanhSm IS NOT NULL OR dh.loaiCuoc LIKE N'%Xanh SM%' OR dh.loaiCuoc LIKE N'%xanh sm%' OR dh.loaiCuoc LIKE N'%GSM%') THEN 1 END) AS soCuocAppXanhSm,
              COUNT(CASE WHEN (dh.idCuocVnpay IS NOT NULL OR dh.maCuocVnpay IS NOT NULL OR dh.loaiCuoc LIKE N'%VNPAY%' OR dh.loaiCuoc LIKE N'%vnpay%') THEN 1 END) AS soCuocAppVnpay
            FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
            WHERE ${baseDhWhereClause}
          `)
        : Promise.resolve(null);

      const fCountPromise = (!isExport && filterConditions.length > conditions.length)
        ? cloneRequest(pool, dataReq).query(`
            SELECT COUNT(*) AS c
            FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
            WHERE ${filterDhWhereClause}
          `)
        : Promise.resolve(null);

      // 3. Phân trang
      const offset = (page - 1) * pageSize;
      dataReq.input('offset', sql.Int, offset);
      dataReq.input('pageSize', sql.Int, pageSize);

      const pagedSql = `
        WITH PagedDh AS (
          SELECT 
            dh.id,
            dh.soHieu,
            dh.bienSo,
            dh.batDau,
            dh.ketThuc,
            ISNULL(dh.kmCoKhach, 0) AS kmCoKhach,
            ISNULL(dh.thanhTien, 0) AS thanhTien,
            COALESCE(NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.thanhTien, 0)) AS doanhThuThucTe,
            dh.diemDau,
            dh.diemCuoi,
            ${sqlNormalizeDriverCode('dh.maTaiXe')} AS maTaiXe,
            dh.hoTenTaiXe,
            dh.isManualDriver,
            dh.idXanhSm,
            dh.orderIdXanhSm,
            dh.idCuocApp,
            dh.maCuocApp,
            dh.idCuocVnpay,
            dh.maCuocVnpay,
            dh.loaiCuoc,
            dh.caDoiSoat,
            dh.ngayTao
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          WHERE ${filterDhWhereClause}
          ORDER BY ISNULL(dh.ketThuc, dh.batDau) DESC, dh.batDau DESC, dh.id DESC
          OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
        )
        SELECT 
          dh.*,
          CASE 
            WHEN dh.idXanhSm IS NOT NULL OR dh.orderIdXanhSm IS NOT NULL OR dh.loaiCuoc LIKE N'%Xanh SM%' OR dh.loaiCuoc LIKE N'%xanh sm%' OR dh.loaiCuoc LIKE N'%GSM%' THEN N'Xanh SM'
            WHEN dh.idCuocVnpay IS NOT NULL OR dh.maCuocVnpay IS NOT NULL OR dh.loaiCuoc LIKE N'%VNPAY%' OR dh.loaiCuoc LIKE N'%vnpay%' THEN N'VNPAY'
            WHEN dh.idCuocApp IS NOT NULL OR dh.maCuocApp IS NOT NULL OR dh.loaiCuoc LIKE N'%app khách hàng%' OR dh.loaiCuoc LIKE N'%app khach hang%' THEN N'APP KHÁCH HÀNG'
            ELSE N'CUỐC LẺ'
          END AS loaiCuocChuan,
          COALESCE(lc_active.khuVuc, nk_active.khuVuc) AS khuVuc,
          COALESCE(lc_active.hoTenTaiXe, nk_active.hoTenTaiXe) AS shiftHoTen,
          COALESCE(lc_active.maTaiXe, nk_active.maTaiXe) AS shiftMaNV
        FROM PagedDh dh
        OUTER APPLY (
          SELECT TOP 1 
            nk.id, 
            nk.khuVuc, 
            nk.taiXeId, 
            COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen, N'Tài xế ' + ISNULL(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai), '')) AS hoTenTaiXe, 
            ${sqlNormalizeDriverCode('nk.maTaiXe')} AS maTaiXe
          FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
          INNER JOIN [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK) ON nk.phuongTienId = pt.id
          LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
          LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv WITH (NOLOCK)
            ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
          LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt WITH (NOLOCK)
            ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
            AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
          LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt WITH (NOLOCK) ON nk.taiXeId = dt.id
          WHERE (COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) = dh.soHieu OR pt.soTai = dh.soHieu OR pt.bienKiemSoat = dh.bienSo)
            AND nk.ngayXoa IS NULL
            AND (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)
            AND nk.thoiGianBatDau <= dh.batDau
            AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc > dh.batDau)
          ORDER BY nk.thoiGianBatDau DESC
        ) nk_active
        OUTER APPLY (
          SELECT TOP 1 lc.id, lc.khuVuc, lc.hoTenTaiXe, ${sqlNormalizeDriverCode('lc.maTaiXe')} AS maTaiXe
          FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
          WHERE (lc.soTai = dh.soHieu OR lc.bienKiemSoat = dh.bienSo)
            AND (lc.thoiGianLenCa IS NULL OR lc.thoiGianLenCa <= dh.batDau)
            AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa > dh.batDau)
            AND (lc.trangThaiCa IS NULL OR lc.trangThaiCa NOT LIKE N'%xuống%')
          ORDER BY lc.thoiGianLenCa DESC
        ) lc_active
        ORDER BY ISNULL(dh.ketThuc, dh.batDau) DESC, dh.batDau DESC, dh.id DESC
      `;

      const khuVucsPromise = !isExport
        ? getCachedDropdownData('checker:khuVucs', async () => {
            const kvRes = await pool.request().query(`
              SELECT DISTINCT khuVuc FROM [qlpt-namthang].[dbo].[nhatKyCaXe] WITH (NOLOCK) WHERE khuVuc IS NOT NULL AND khuVuc <> ''
              UNION
              SELECT DISTINCT tenBaiXe AS khuVuc FROM [checker-namthang].[dbo].[baiXe] WITH (NOLOCK)
            `);
            return kvRes.recordset.map((r: any) => r.khuVuc).filter(Boolean);
          }, 120000).catch(() => [])
        : Promise.resolve([]);

      const [statsRes, fCountRes, dataRes, khuVucs] = await Promise.all([
        statsPromise,
        fCountPromise,
        dataReq.query(pagedSql),
        khuVucsPromise,
      ]);

      const sRow = statsRes?.recordset?.[0] || {};
      const totalAll = sRow.totalAll || 0;
      const filteredTotal = isExport
        ? (dataRes.recordset?.length || 0)
        : (fCountRes ? (fCountRes.recordset?.[0]?.c || 0) : totalAll);
      const rows = dataRes.recordset || [];

      // Ngày checker hiển thị (ưu tiên normalizedNgay từ bộ lọc hoặc caDoiSoat)
      let ngayCheckerVal = normalizedNgay || '';
      if (!ngayCheckerVal && rows.length > 0) {
        ngayCheckerVal = rows[0].caDoiSoat || '';
      }

      const mappedTrips = rows.map((r: any) => {
        let hoTen = r.hoTenTaiXe || r.shiftHoTen || '';
        let maNV = r.maTaiXe || r.shiftMaNV || '';
        if (r.isManualDriver && r.hoTenTaiXe) {
          hoTen = r.hoTenTaiXe;
          maNV = r.maTaiXe || '';
        }
        let hoTenMaNV = '—';
        if (hoTen && maNV && !hoTen.includes(maNV)) {
          hoTenMaNV = `${hoTen} - ${maNV}`;
        } else if (hoTen) {
          hoTenMaNV = hoTen;
        } else if (maNV) {
          hoTenMaNV = maNV;
        }

        return {
          id: r.id,
          soHieu: r.soHieu || '',
          bienSo: r.bienSo || '',
          batDau: r.batDau || '',
          ketThuc: r.ketThuc || '',
          gioDon: r.batDau || '',
          gioTra: r.ketThuc || '',
          kmCoKhach: Math.round(Number(r.kmCoKhach || 0) * 100) / 100,
          doanhThuThucTe: Math.round(Number(r.doanhThuThucTe || r.thanhTien || 0)),
          diemDi: r.diemDau || '',
          diemDen: r.diemCuoi || '',
          diemDau: r.diemDau || '',
          diemCuoi: r.diemCuoi || '',
          loaiCuoc: r.loaiCuocChuan || 'CUỐC LẺ',
          hoTenMaNhanVien: hoTenMaNV,
          createdAt: ngayCheckerVal || '',
          areas: '', // Tạm để trống theo yêu cầu
          khuVuc: r.khuVuc || '',
        };
      });

      const stats: CheckerSummaryStats = {
        tongCuoc: totalAll,
        tongDoanhThu: sRow.tongDoanhThuThucTe || 0,
        tongDoanhThuThucTe: sRow.tongDoanhThuThucTe || 0,
        tongKmCoKhach: Math.round((sRow.tongKmCoKhach || 0) * 10) / 10,
        tongKmVanDoanh: Math.round((sRow.tongKmVanDoanh || 0) * 10) / 10,
        tongThanhTienDongHo: sRow.tongThanhTienDongHo || 0,
        soCuocLe: sRow.soCuocLe || 0,
        soCuocAppKhach: sRow.soCuocAppKhach || 0,
        soCuocAppXanhSm: sRow.soCuocAppXanhSm || 0,
        soCuocAppVnpay: sRow.soCuocAppVnpay || 0,
        tongVeVi: sRow.tongDoanhThuThucTe || 0,
        tongTruTien: 0,
      };

      return {
        success: true,
        tab: 'trips',
        total: filteredTotal,
        page,
        pageSize,
        totalPages: isAll ? 1 : (Math.ceil(filteredTotal / pageSize) || 1),
        data: mappedTrips,
        stats,
        khuVucs: allowedKhuVucs && allowedKhuVucs.length > 0 
          ? allowedKhuVucs 
          : (khuVucs.length > 0 ? khuVucs : ['Cà Mau', 'Rạch Giá', 'Phú Quốc', 'Vĩnh Long', 'Cần Thơ', 'Bạc Liêu', 'Hậu Giang', 'Sóc Trăng', 'An Giang']),
      };
    }

    // ============================================================
    // 8. TAB: TRẢ TRƯỚC / TRẢ SAU (THẺ / TK THANH TOÁN)
    // ============================================================
    if (tab === 'tra-truoc-tra-sau') {
      if (!traTruocSchemaEnsured) {
        try {
          await pool.request().query(`
            IF EXISTS (SELECT * FROM [checker-namthang].sys.tables WHERE name = 'duLieuTraTruocTraSau')
            BEGIN
              IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'phanLoaiCuoc')
                ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD phanLoaiCuoc NVARCHAR(50) NOT NULL DEFAULT N'Cuốc thường';
            END
          `);
          traTruocSchemaEnsured = true;
        } catch {}
      }
      const conditions: string[] = ['1=1'];

      if (allowedKhuVucs && allowedKhuVucs.length > 0) {
        const pList = allowedKhuVucs.map((kv, i) => {
          const p = `authKv_${i}`;
          countReq.input(p, sql.NVarChar, `%${kv}%`);
          dataReq.input(p, sql.NVarChar, `%${kv}%`);
          return `(${buildRegionCondition(kv, p).replace(/\bsoHieu\b/g, 'tt.soTai').replace(/\bbienSo\b/g, 'tt.bienKiemSoat').replace(/\bdiemDau\b/g, 'tt.khuVuc').replace(/\bdiemCuoi\b/g, 'tt.khuVuc')} OR tt.khuVuc LIKE @${p})`;
        });
        const kvCondition = `(${pList.join(' OR ')})`;
        conditions.push(kvCondition);
      }

      if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
        conditions.push(`(${buildRegionCondition(requestedKhuVuc, 'khuVuc').replace(/\bsoHieu\b/g, 'tt.soTai').replace(/\bbienSo\b/g, 'tt.bienKiemSoat').replace(/\bdiemDau\b/g, 'tt.khuVuc').replace(/\bdiemCuoi\b/g, 'tt.khuVuc')} OR tt.khuVuc LIKE @khuVuc)`);
        countReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
        dataReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
      }

      if (search) {
        const cleanSearch = search.replace(/[-.\s]/g, '');
        conditions.push(`(
          CAST(tt.id AS NVARCHAR(20)) LIKE @search OR
          tt.maGiaoDich LIKE @search OR
          tt.kieuThanhToan LIKE @search OR
          tt.tkThanhToan LIKE @search OR
          tt.soThe LIKE @search OR
          tt.soTai LIKE @search OR
          tt.bienKiemSoat LIKE @search OR
          tt.cleanBks LIKE @cleanSearch OR
          tt.hoTenLaiXe LIKE @search OR
          tt.maLaiXe LIKE @search OR
          tt.dichVu LIKE @search OR
          tt.ghiChu LIKE @search OR
          tt.diemDi LIKE @search OR
          tt.diemDen LIKE @search OR
          tt.tenCongTyDoiTac LIKE @search OR
          tt.tenKhachSan LIKE @search OR
          EXISTS (
            SELECT 1
            FROM [data-checker].[dbo].[congNoTheDoiTac] the WITH (NOLOCK)
            INNER JOIN [data-checker].[dbo].[congNoCongTyDoiTac] cty WITH (NOLOCK)
              ON cty.id = the.congTyDoiTacId AND cty.isActive = 1
            WHERE the.isActive = 1
              AND the.loaiThe = 'QRCODE'
              AND LTRIM(RTRIM(the.maSoQr)) = RIGHT(LTRIM(RTRIM(ISNULL(tt.soThe, ''))), 4)
              AND (cty.tenCongTyDoiTac LIKE @search OR cty.tenKhachSan LIKE @search)
          )
        )`);
        countReq.input('search', sql.NVarChar, `%${search}%`);
        dataReq.input('search', sql.NVarChar, `%${search}%`);
        countReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
        dataReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
      }

      if (normalizedNgay) {
        conditions.push(`(
          tt.caDoiSoat = @ngay OR
          (tt.caDoiSoat IS NULL AND tt.thoiDiemGiaoDich >= @startWindow AND tt.thoiDiemGiaoDich < @endWindow)
        )`);
        countReq.input('ngay', sql.VarChar(20), normalizedNgay);
        dataReq.input('ngay', sql.VarChar(20), normalizedNgay);
        countReq.input('startWindow', sql.DateTime, startWindow);
        dataReq.input('startWindow', sql.DateTime, startWindow);
        countReq.input('endWindow', sql.DateTime, endWindow);
        dataReq.input('endWindow', sql.DateTime, endWindow);
      } else {
        if (startWindow) {
          conditions.push('tt.thoiDiemGiaoDich >= @startWindow');
          countReq.input('startWindow', sql.DateTime, startWindow);
          dataReq.input('startWindow', sql.DateTime, startWindow);
        }
        if (endWindow) {
          conditions.push('tt.thoiDiemGiaoDich < @endWindow');
          countReq.input('endWindow', sql.DateTime, endWindow);
          dataReq.input('endWindow', sql.DateTime, endWindow);
        }
      }

      const baseConditions = [...conditions];
      const baseWhereClause = baseConditions.join(' AND ');

      const filterConditions = [...conditions];
      if (loaiCuocFilter && loaiCuocFilter !== 'ALL') {
        if (loaiCuocFilter === 'TRA_TRUOC' || loaiCuocFilter.toLowerCase().includes('trả trước') || loaiCuocFilter.toLowerCase().includes('tra truoc')) {
          filterConditions.push(`(tt.dichVu LIKE N'%Trả trước%' OR tt.dichVu LIKE N'%tra truoc%')`);
        } else if (loaiCuocFilter === 'TRA_SAU' || loaiCuocFilter.toLowerCase().includes('trả sau') || loaiCuocFilter.toLowerCase().includes('tra sau')) {
          filterConditions.push(`(tt.dichVu LIKE N'%Trả sau%' OR tt.dichVu LIKE N'%tra sau%')`);
        }
      }

      if (trangThaiDo && trangThaiDo !== 'ALL') {
        if (trangThaiDo === 'HOP_LE') {
          filterConditions.push('ISNULL(tt.isHopLe, 0) = 1');
        } else if (trangThaiDo === 'KHONG_HOP_LE') {
          filterConditions.push('ISNULL(tt.isHopLe, 0) = 0');
        }
      }

      // Điều kiện phân loại Xe Checker / Xe Không Checker đối chiếu Mục 44 (dò theo cả BKS và Số tài)
      const viewerCongTyId = auth && !auth.isAdmin ? auth.congTyId : null;
      const condKhongChecker = buildSqlKhongCheckerCondition(
        'COALESCE(tt.bienKiemSoat, pt.bienKiemSoat)',
        'tt.soTai',
        viewerCongTyId
      );

      if (loaiCheckerFilter && loaiCheckerFilter !== 'ALL') {
        if (loaiCheckerFilter === 'KHONG_CHECKER') {
          filterConditions.push(condKhongChecker);
        } else if (loaiCheckerFilter === 'CHECKER') {
          filterConditions.push(`NOT (${condKhongChecker})`);
        }
      }

      const phanLoaiCuocParam = (searchParams.get('phanLoaiCuoc') || phanLoaiCa || 'ALL').trim();
      if (phanLoaiCuocParam && phanLoaiCuocParam !== 'ALL') {
        if (phanLoaiCuocParam === 'CUOC_HANH_LY' || phanLoaiCuocParam.toLowerCase().includes('hành lý') || phanLoaiCuocParam.toLowerCase().includes('hanh ly')) {
          filterConditions.push(`ISNULL(tt.phanLoaiCuoc, N'Cuốc thường') = N'Cuốc hành lý'`);
        } else if (phanLoaiCuocParam === 'CUOC_HANH_KHACH' || phanLoaiCuocParam.toLowerCase().includes('hành khách') || phanLoaiCuocParam.toLowerCase().includes('hanh khach')) {
          filterConditions.push(`ISNULL(tt.phanLoaiCuoc, N'Cuốc thường') = N'Cuốc hành khách'`);
        } else if (phanLoaiCuocParam === 'CUOC_THUONG' || phanLoaiCuocParam.toLowerCase().includes('cuốc thường') || phanLoaiCuocParam.toLowerCase().includes('cuoc thuong')) {
          filterConditions.push(`ISNULL(tt.phanLoaiCuoc, N'Cuốc thường') = N'Cuốc thường'`);
        }
      }

      const filterWhereClause = filterConditions.join(' AND ');

      const countSql = `
        SELECT
          COUNT(*) AS tongCuoc,
          SUM(ISNULL(t.soTien, 0)) AS tongDoanhThu,
          COUNT(CASE WHEN t.dichVu LIKE N'%Trả trước%' OR t.dichVu LIKE N'%tra truoc%' THEN 1 END) AS soCuocTraTruoc,
          COUNT(CASE WHEN t.dichVu LIKE N'%Trả sau%' OR t.dichVu LIKE N'%tra sau%' THEN 1 END) AS soCuocTraSau,
          SUM(CASE WHEN t.dichVu LIKE N'%Trả trước%' OR t.dichVu LIKE N'%tra truoc%' THEN ISNULL(t.soTien, 0) ELSE 0 END) AS tongTienTraTruoc,
          SUM(CASE WHEN t.dichVu LIKE N'%Trả sau%' OR t.dichVu LIKE N'%tra sau%' THEN ISNULL(t.soTien, 0) ELSE 0 END) AS tongTienTraSau,
          COUNT(CASE WHEN t.isKhongChecker = 0 THEN 1 END) AS soCuocChecker,
          COUNT(CASE WHEN t.isKhongChecker = 1 THEN 1 END) AS soCuocKhongChecker,
          COUNT(CASE WHEN t.isHopLe = 1 THEN 1 END) AS soCuocHopLeTraTruocTraSau,
          COUNT(CASE WHEN t.isHopLe = 0 THEN 1 END) AS soCuocKhongHopLeTraTruocTraSau,
          SUM(CASE WHEN t.isHopLe = 1 THEN ISNULL(t.soTien, 0) ELSE 0 END) AS tongTienHopLeTraTruocTraSau,
          SUM(CASE WHEN t.isHopLe = 0 THEN ISNULL(t.soTien, 0) ELSE 0 END) AS tongTienKhongHopLeTraTruocTraSau,
          COUNT(CASE WHEN t.phanLoaiCuoc = N'Cuốc hành lý' THEN 1 END) AS soCuocHanhLy,
          COUNT(CASE WHEN t.phanLoaiCuoc = N'Cuốc hành khách' THEN 1 END) AS soCuocHanhKhach,
          COUNT(CASE WHEN t.phanLoaiCuoc = N'Cuốc thường' THEN 1 END) AS soCuocThuong
        FROM (
          SELECT
            tt.soTien,
            tt.dichVu,
            ISNULL(NULLIF(LTRIM(RTRIM(tt.phanLoaiCuoc)), ''), N'Cuốc thường') AS phanLoaiCuoc,
            CASE WHEN ISNULL(tt.isHopLe, 0) = 1 THEN 1 ELSE 0 END AS isHopLe,
            CASE WHEN ${condKhongChecker} THEN 1 ELSE 0 END AS isKhongChecker
          FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau] tt WITH (NOLOCK)
          OUTER APPLY (
            SELECT TOP 1 p.bienKiemSoat
            FROM [qlpt-namthang].[dbo].[phuongTien] p WITH (NOLOCK)
            WHERE p.soTai = tt.soTai OR p.soTai = REPLACE(tt.soTai, 'CM', '') OR p.vehicleCode = tt.soTai
          ) pt
          WHERE ${baseWhereClause}
        ) t
      `;
      const countPromise = !isExport ? countReq.query(countSql) : Promise.resolve(null);
      const filterCountPromise = (!isExport && filterWhereClause !== baseWhereClause)
        ? cloneRequest(pool, dataReq).query(`
            SELECT COUNT(*) AS filteredTotal
            FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau] tt WITH (NOLOCK)
            OUTER APPLY (
              SELECT TOP 1 p.bienKiemSoat
              FROM [qlpt-namthang].[dbo].[phuongTien] p WITH (NOLOCK)
              WHERE p.soTai = tt.soTai OR p.soTai = REPLACE(tt.soTai, 'CM', '') OR p.vehicleCode = tt.soTai
            ) pt
            WHERE ${filterWhereClause}
          `)
        : Promise.resolve(null);

      const dataSql = `
        SELECT
          tt.id,
          tt.stt,
          tt.maGiaoDich,
          tt.kieuThanhToan,
          tt.tkThanhToan,
          tt.soThe,
          ISNULL(tt.loaiThe, 'QRCODE') AS loaiThe,
          CASE
            WHEN ISNULL(tt.loaiThe, 'QRCODE') = 'GIAY' THEN LTRIM(RTRIM(ISNULL(tt.soThe, '')))
            WHEN LEN(LTRIM(RTRIM(ISNULL(tt.soThe, '')))) >= 4
            THEN RIGHT(LTRIM(RTRIM(tt.soThe)), 4)
            ELSE NULL
          END AS maSoQr4So,
          COALESCE(qr.congTyDoiTacId, tt.congTyDoiTacId) AS congTyDoiTacId,
          COALESCE(qr.tenCongTyDoiTac, tt.tenCongTyDoiTac) AS tenCongTyDoiTac,
          COALESCE(qr.tenKhachSan, tt.tenKhachSan) AS tenKhachSan,
          COALESCE(qr.phanTramThue, cty_info.phanTramThue, 8) AS phanTramThue,
          COALESCE(qr.phanTramChietKhau, cty_info.phanTramChietKhau, 0) AS phanTramChietKhau,
          hd_match.giaHopDongId,
          hd_match.gia4Cho,
          hd_match.gia7Cho,
          hd_match.isGiaTheoBienLai,
          pt.soCho,
          tt.soTai,
          COALESCE(NULLIF(tt.bienKiemSoat, ''), pt.bienKiemSoat) AS bienKiemSoat,
          COALESCE(NULLIF(tt.bienKiemSoat, ''), pt.bienKiemSoat) AS soXe,
          tt.hoTenLaiXe,
          ${sqlNormalizeDriverCode('tt.maLaiXe')} AS maLaiXe,
          ISNULL(tt.soTien, 0) AS soTien,
          tt.dichVu,
          tt.ghiChu,
          ISNULL(NULLIF(LTRIM(RTRIM(tt.phanLoaiCuoc)), ''), N'Cuốc thường') AS phanLoaiCuoc,
          tt.thoiDiemGiaoDich,
          ISNULL(tt.isHopLe, 0) AS isHopLe,
          ISNULL(tt.trangThaiHopLe, CASE WHEN ISNULL(tt.isHopLe, 0) = 1 THEN N'Hợp lệ' ELSE N'Không hợp lệ' END) AS trangThaiHopLe,
          tt.diemDi,
          tt.diemDen,
          tt.nguoiDuyet,
          tt.thoiGianDuyet,
          tt.khuVuc,
          tt.caDoiSoat,
          tt.ngayTao,
          tt.nguoiTao
        FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau] tt WITH (NOLOCK)
        OUTER APPLY (
          SELECT TOP 1 p.bienKiemSoat, p.soCho
          FROM [qlpt-namthang].[dbo].[phuongTien] p WITH (NOLOCK)
          WHERE p.soTai = tt.soTai OR p.soTai = REPLACE(tt.soTai, 'CM', '') OR p.vehicleCode = tt.soTai
        ) pt
        OUTER APPLY (
          SELECT TOP 1
            the.congTyDoiTacId,
            cty.tenCongTyDoiTac,
            cty.tenKhachSan,
            cty.phanTramThue,
            cty.phanTramChietKhau
          FROM [data-checker].[dbo].[congNoTheDoiTac] the WITH (NOLOCK)
          INNER JOIN [data-checker].[dbo].[congNoCongTyDoiTac] cty WITH (NOLOCK)
            ON cty.id = the.congTyDoiTacId AND cty.isActive = 1
          WHERE the.isActive = 1
            AND (
              (
                ISNULL(tt.loaiThe, 'QRCODE') = 'GIAY'
                AND the.loaiThe = 'GIAY'
                AND TRY_CONVERT(INT, LTRIM(RTRIM(ISNULL(tt.soThe, '')))) IS NOT NULL
                AND TRY_CONVERT(INT, LTRIM(RTRIM(tt.soThe))) BETWEEN the.tuSo AND the.denSo
              )
              OR (
                ISNULL(tt.loaiThe, 'QRCODE') <> 'GIAY'
                AND the.loaiThe = 'QRCODE'
                AND LEN(LTRIM(RTRIM(ISNULL(tt.soThe, '')))) >= 4
                AND LTRIM(RTRIM(the.maSoQr)) = RIGHT(LTRIM(RTRIM(tt.soThe)), 4)
              )
            )
          ORDER BY the.id DESC
        ) qr
        OUTER APPLY (
          SELECT TOP 1
            c2.phanTramThue,
            c2.phanTramChietKhau
          FROM [data-checker].[dbo].[congNoCongTyDoiTac] c2 WITH (NOLOCK)
          WHERE c2.id = COALESCE(qr.congTyDoiTacId, tt.congTyDoiTacId) AND c2.isActive = 1
        ) cty_info
        OUTER APPLY (
          SELECT TOP 1
            g.id AS giaHopDongId,
            g.gia4Cho,
            g.gia7Cho,
            g.isGiaTheoBienLai
          FROM [data-checker].[dbo].[congNoGiaHopDong] g WITH (NOLOCK)
          WHERE g.isActive = 1
            AND g.congTyDoiTacId = COALESCE(qr.congTyDoiTacId, tt.congTyDoiTacId)
            AND tt.diemDi IS NOT NULL AND LTRIM(RTRIM(tt.diemDi)) <> ''
            AND tt.diemDen IS NOT NULL AND LTRIM(RTRIM(tt.diemDen)) <> ''
            AND (
              (LOWER(LTRIM(RTRIM(g.diemDi))) = LOWER(LTRIM(RTRIM(tt.diemDi))) AND LOWER(LTRIM(RTRIM(g.diemDen))) = LOWER(LTRIM(RTRIM(tt.diemDen))))
              OR (ISNULL(g.isHaiChieu, 0) = 1 AND LOWER(LTRIM(RTRIM(g.diemDi))) = LOWER(LTRIM(RTRIM(tt.diemDen))) AND LOWER(LTRIM(RTRIM(g.diemDen))) = LOWER(LTRIM(RTRIM(tt.diemDi))))
            )
          ORDER BY g.id DESC
        ) hd_match
        WHERE ${filterWhereClause}
        ORDER BY ${buildSqlOrderBy({
          stt: { expr: 'ISNULL(tt.stt, 0)', kind: 'num' },
          trangThaiHopLe: { expr: 'ISNULL(tt.isHopLe, 0)', kind: 'num' },
          diemDi: { expr: 'tt.diemDi', kind: 'text' },
          diemDen: { expr: 'tt.diemDen', kind: 'text' },
          maGiaoDich: { expr: 'tt.maGiaoDich', kind: 'text' },
          kieuThanhToan: { expr: 'tt.kieuThanhToan', kind: 'text' },
          tkThanhToan: { expr: 'tt.tkThanhToan', kind: 'text' },
          soThe: { expr: 'tt.soThe', kind: 'text' },
          tenCongTyDoiTac: { expr: 'COALESCE(qr.tenCongTyDoiTac, tt.tenCongTyDoiTac)', kind: 'text' },
          soTai: { expr: 'tt.soTai', kind: 'text' },
          bienKiemSoat: { expr: "COALESCE(NULLIF(tt.bienKiemSoat, ''), pt.bienKiemSoat)", kind: 'text' },
          loaiChecker: { expr: `CASE WHEN (${buildSqlKhongCheckerCondition("COALESCE(NULLIF(tt.bienKiemSoat, ''), pt.bienKiemSoat)", 'tt.soTai', viewerCongTyId)}) THEN N'Không Checker' ELSE N'Checker' END`, kind: 'text' },
          hoTenLaiXe: { expr: 'tt.hoTenLaiXe', kind: 'text' },
          maLaiXe: { expr: 'tt.maLaiXe', kind: 'text' },
          soTien: { expr: 'ISNULL(tt.soTien, 0)', kind: 'num' },
          dichVu: { expr: 'tt.dichVu', kind: 'text' },
          ghiChu: { expr: 'tt.ghiChu', kind: 'text' },
          thoiDiemGiaoDich: { expr: 'tt.thoiDiemGiaoDich', kind: 'date' },
        }, 'tt.thoiDiemGiaoDich DESC, tt.stt ASC, tt.id DESC', 'tt.id DESC')}
        OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
      `;
      const [countRes, filterCountRes, dataRes, khongCheckerSet] = await Promise.all([
        countPromise,
        filterCountPromise,
        dataReq.query(dataSql),
        getKhongCheckerSet(pool, viewerCongTyId, normalizedNgay),
      ]);

      const countRow = countRes?.recordset?.[0] || {};
      let total = countRow.tongCuoc || 0;
      if (!isExport && filterCountRes) {
        total = filterCountRes.recordset?.[0]?.filteredTotal || 0;
      }
      if (isExport) {
        total = dataRes.recordset?.length || 0;
      }

      const mappedData = (dataRes.recordset || []).map((r: any) => {
        const isKhaiBaoKhongChecker = isVehicleKhongChecker(
          khongCheckerSet,
          r.bienKiemSoat,
          r.soTai,
          viewerCongTyId
        );
        const loaiChecker = isKhaiBaoKhongChecker ? 'Không Checker' : 'Checker';
        const loaiHinhChecker = isKhaiBaoKhongChecker ? 'KHÔNG CHECKER' : 'CHECKER';

        const soCho = Number(r.soCho) >= 7 ? 7 : 4;
        const soTienBienLai = Number(r.soTien || 0);
        let giaHopDong = soTienBienLai;
        if (r.giaHopDongId != null) {
          if (r.isGiaTheoBienLai) {
            giaHopDong = soTienBienLai;
          } else {
            giaHopDong = soCho === 7 ? Number(r.gia7Cho || 0) : Number(r.gia4Cho || 0);
          }
        }
        const chenhLech = soTienBienLai - giaHopDong;
        const phanTramThue = Number(r.phanTramThue ?? 8);
        const heSoThue = phanTramThue > 0 ? (phanTramThue > 1 && phanTramThue < 2 ? phanTramThue : 1 + phanTramThue / 100) : 1;
        const giaChuaThue = heSoThue > 0 ? Math.round(giaHopDong / heSoThue) : giaHopDong;
        const phanTramChietKhau = Number(r.phanTramChietKhau ?? 0);
        const soTienChietKhau = phanTramChietKhau > 0 ? Math.round((giaChuaThue * phanTramChietKhau) / 100) : 0;
        const tongPhaiThu = giaHopDong - soTienChietKhau;

        return {
          ...r,
          loaiChecker,
          loaiHinhChecker,
          soCho,
          soTienBienLai,
          giaHopDong,
          chenhLech,
          phanTramThue,
          giaChuaThue,
          phanTramChietKhau,
          soTienChietKhau,
          tongPhaiThu,
        };
      });

      const stats: CheckerSummaryStats = {
        tongCuoc: countRow.tongCuoc || 0,
        tongDoanhThu: countRow.tongDoanhThu || 0,
        tongDoanhThuThucTe: countRow.tongTienHopLeTraTruocTraSau || 0,
        tongVeVi: countRow.tongDoanhThu || 0,
        tongTruTien: 0,
        soCuocChecker: countRow.soCuocChecker || 0,
        soCuocKhongChecker: countRow.soCuocKhongChecker || 0,
        soCuocTraTruoc: countRow.soCuocTraTruoc || 0,
        soCuocTraSau: countRow.soCuocTraSau || 0,
        tongTienTraTruoc: countRow.tongTienTraTruoc || 0,
        tongTienTraSau: countRow.tongTienTraSau || 0,
        soCuocHopLeTraTruocTraSau: countRow.soCuocHopLeTraTruocTraSau || 0,
        soCuocKhongHopLeTraTruocTraSau: countRow.soCuocKhongHopLeTraTruocTraSau || 0,
        tongTienHopLeTraTruocTraSau: countRow.tongTienHopLeTraTruocTraSau || 0,
        tongTienKhongHopLeTraTruocTraSau: countRow.tongTienKhongHopLeTraTruocTraSau || 0,
        soCuocThuong: countRow.soCuocThuong || 0,
        soCuocHanhLy: countRow.soCuocHanhLy || 0,
        soCuocHanhKhach: countRow.soCuocHanhKhach || 0,
      };

      return {
        success: true,
        tab,
        total,
        page,
        pageSize,
        totalPages: isAll ? 1 : (Math.ceil(total / pageSize) || 1),
        data: mappedData,
        stats,
        khuVucs: allowedKhuVucs || ['Cà Mau', 'Rạch Giá', 'Phú Quốc', 'Vĩnh Long', 'Cần Thơ', 'Bạc Liêu', 'Hậu Giang', 'Sóc Trăng', 'An Giang'],
      };
    }

    return {
      success: false,
      tab,
      total: 0,
      page,
      pageSize,
      totalPages: 0,
      data: [],
      stats: { tongCuoc: 0, tongDoanhThu: 0, tongVeVi: 0, tongTruTien: 0 },
      error: 'Tab không hợp lệ',
    };
    };

    const noStoreHeaders = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

    if (swrEntry && swrEntry.value && swrEntry.isStale) {
      triggerBackgroundRevalidate(`bg:${fullRequestCacheKey}`, async () => {
        const freshResult = await withInFlightDedup(fullRequestCacheKey, executeRequest);
        if (freshResult && freshResult.success) {
          setTabResponseCache(fullRequestCacheKey, freshResult, 12000);
        }
      });
      return NextResponse.json<CheckerResponse>(swrEntry.value, { headers: noStoreHeaders });
    }

    const result = forceRefresh
      ? await executeRequest()
      : await withInFlightDedup(fullRequestCacheKey, executeRequest);
    if (!result || !result.success) {
      return NextResponse.json(result || { success: false, error: 'Lỗi truy vấn dữ liệu' }, { status: 400, headers: noStoreHeaders });
    }
    if (!isExport && !noCache) {
      setTabResponseCache(fullRequestCacheKey, result, 12000);
    }
    return NextResponse.json(result, { headers: noStoreHeaders });
  } catch (error: any) {
    console.error('Error in /api/checker:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi xử lý dữ liệu Checker', stack: error?.stack },
      { status: 500 }
    );
  }
}
