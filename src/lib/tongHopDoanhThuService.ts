import sql from 'mssql';
import crypto from 'crypto';
import { capNhatTruyThuHopDongDaGhep } from '@/lib/checkerHopDongCalc';
import {
  getCachedKhongCheckerRows,
  getCachedPhanCongBaiXeRows,
  ensureCheckerSchemasOnce,
  invalidateCheckerCache,
} from '@/lib/checkerCache';
import {
  normalizeDriverCode,
  normalizeDriverDisplayText,
  sqlNormalizeDriverCode,
  sqlAltDriverCodeForJoin,
} from '@/lib/driverCodeNormalizer';
import { buildSqlStrictCompanyFilterForDh } from '@/lib/companyScope';
import { getVehicleHtkdFallbackLookup } from '@/lib/vehicleHtkdFallback';

export interface TongHopDoanhThuFilterOptions {
  ngay: string;
  khuVuc?: string | null;
  allowedKhuVucs?: string[] | null;
  congTyId?: number | null;
  username?: string | null;
  search?: string;
}

export function buildRegionCondition(region: string, paramName: string): string {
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

export function buildShiftRegionCondition(region: string, paramName: string): string {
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

export function buildLenCaRegionCondition(region: string, paramName: string): string {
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

export interface KhongCheckerItem {
  cleanBks: string;
  cleanSoHieu: string;
  congTyId: number | null;
}

export interface KhongCheckerSet extends Set<string> {
  items: KhongCheckerItem[];
  isMatch: (bienKiemSoat?: string | null, soHieu?: string | null, viewerCongTyId?: number | null) => boolean;
}

export function inferCongTyIdFromSoHieu(soHieu?: string | null): number | null {
  const sh = String(soHieu || '').replace(/[-.\s]/g, '').toUpperCase();
  if (!sh) return null;
  if (sh.startsWith('AG')) return 1;
  if (sh.startsWith('RG') || sh.startsWith('KG') || sh.startsWith('TH')) return 2;
  if (sh.startsWith('VL') || sh.startsWith('CT')) return 3;
  if (sh.startsWith('BL') || sh.startsWith('ST') || sh.startsWith('HG')) return 4;
  if (sh.startsWith('CM') || /^\d+$/.test(sh)) return 5;
  if (sh.startsWith('PQ')) return 6;
  return null;
}

export function isSameSoHieu(shA?: string | null, shB?: string | null): boolean {
  const a = String(shA || '').replace(/[-.\s]/g, '').toUpperCase();
  const b = String(shB || '').replace(/[-.\s]/g, '').toUpperCase();
  if (!a || !b) return false;
  if (a === b) return true;
  const aIsCm = a.startsWith('CM') || /^\d+$/.test(a);
  const bIsCm = b.startsWith('CM') || /^\d+$/.test(b);
  if (aIsCm && bIsCm && a.replace(/^CM/, '') === b.replace(/^CM/, '')) {
    return true;
  }
  return false;
}

export function isVehicleKhongChecker(
  kcSet: KhongCheckerSet | Set<string>,
  bienKiemSoat?: string | null,
  soHieu?: string | null,
  viewerCongTyId?: number | null
): boolean {
  if (kcSet && typeof (kcSet as KhongCheckerSet).isMatch === 'function') {
    return (kcSet as KhongCheckerSet).isMatch(bienKiemSoat, soHieu, viewerCongTyId);
  }
  const cleanBks = String(bienKiemSoat || '').replace(/[-.\s]/g, '').toUpperCase();
  const cleanSh = String(soHieu || '').replace(/[-.\s]/g, '').toUpperCase();
  if (cleanBks && cleanSh) {
    return kcSet.has(`${cleanBks}|${cleanSh}`);
  }
  return false;
}

export function buildSqlKhongCheckerCondition(
  bksExpr: string,
  soTaiExpr: string,
  congTyId?: number | null
): string {
  const cleanRowBks = `REPLACE(REPLACE(REPLACE(ISNULL(${bksExpr}, ''), '-', ''), '.', ''), ' ', '')`;
  const cleanRowSh = `UPPER(LTRIM(RTRIM(ISNULL(${soTaiExpr}, ''))))`;
  const cleanKcBks = `kc.cleanBks`;
  const cleanKcSh = `kc.cleanSoHieu`;

  return `(
    EXISTS (
      SELECT 1 FROM [checker-namthang].[dbo].[danhSachXeKhongChecker] kc WITH (NOLOCK)
      WHERE kc.isActive = 1
        AND ${cleanKcBks} = ${cleanRowBks}
        AND ${cleanRowBks} <> ''
        ${congTyId ? `AND (kc.congTyId = ${Number(congTyId)} OR kc.congTyId IS NULL)` : ''}
        AND (
          (
            ${cleanKcSh} <> '' AND ${cleanRowSh} <> ''
            AND (
              ${cleanKcSh} = ${cleanRowSh}
              OR (
                (${cleanKcSh} LIKE 'CM%' OR ${cleanKcSh} NOT LIKE '[A-Z]%')
                AND (${cleanRowSh} LIKE 'CM%' OR ${cleanRowSh} NOT LIKE '[A-Z]%')
                AND REPLACE(${cleanKcSh}, 'CM', '') = REPLACE(${cleanRowSh}, 'CM', '')
              )
            )
          )
          OR (
            ${cleanKcSh} = ''
            AND (
              ${cleanRowSh} = ''
              OR (kc.congTyId = 1 AND ${cleanRowSh} LIKE 'AG%')
              OR (kc.congTyId = 2 AND (${cleanRowSh} LIKE 'RG%' OR ${cleanRowSh} LIKE 'KG%' OR ${cleanRowSh} LIKE 'TH%'))
              OR (kc.congTyId = 3 AND (${cleanRowSh} LIKE 'VL%' OR ${cleanRowSh} LIKE 'CT%'))
              OR (kc.congTyId = 4 AND (${cleanRowSh} LIKE 'BL%' OR ${cleanRowSh} LIKE 'ST%' OR ${cleanRowSh} LIKE 'HG%'))
              OR (kc.congTyId = 5 AND (${cleanRowSh} LIKE 'CM%' OR ${cleanRowSh} NOT LIKE '[A-Z]%'))
              OR (kc.congTyId = 6 AND ${cleanRowSh} LIKE 'PQ%')
            )
          )
        )
    )
  )`;
}

export async function getKhongCheckerSet(
  pool: sql.ConnectionPool,
  viewerCongTyId?: number | null,
  ngayDoiSoat?: string | null
): Promise<KhongCheckerSet> {
  const baseSet = new Set<string>() as KhongCheckerSet;
  const items: KhongCheckerItem[] = [];
  const byBks = new Map<string, KhongCheckerItem[]>();

  try {
    const cleanNgay = ngayDoiSoat ? String(ngayDoiSoat).trim().slice(0, 10) : '';
    const yesterdayVnStr = new Date(Date.now() + 7 * 3600 * 1000 - 24 * 3600 * 1000)
      .toISOString()
      .slice(0, 10);
    const isHistoricalDate = Boolean(
      /^\d{4}-\d{2}-\d{2}$/.test(cleanNgay) && cleanNgay < yesterdayVnStr
    );

    let effectiveRows: any[] = [];
    if (!isHistoricalDate) {
      effectiveRows = await getCachedKhongCheckerRows(pool, 30000);
    } else {
      // Với các ngày kinh doanh lịch sử (< ca đang làm việc hiện tại):
      // 1. Ưu tiên tuyệt đối trạng thái loaiChecker đã chốt tại đúng ngày đó trong [data-checker].[dbo].[duLieuDoanhThu]
      //    (kể cả sau này xe chuyển từ KHÔNG CHECKER -> CHECKER hoặc từ CHECKER -> KHÔNG CHECKER thì ngày cũ vẫn giữ đúng trạng thái lúc đó)
      // 2. Với xe/công ty chưa chốt ngày đó trong duLieuDoanhThu, đối chiếu danhSachXeKhongChecker theo hiệu lực thời gian tại ngày đó
      const histReq = pool.request();
      histReq.input('ngayDate', sql.Date, cleanNgay);
      const [snapRes, kcHistRes] = await Promise.all([
        histReq.query(`
          SELECT DISTINCT soTai, bienKiemSoat, loaiChecker
          FROM [data-checker].[dbo].[duLieuDoanhThu] WITH (NOLOCK)
          WHERE thoiGianTao = @ngayDate
        `),
        pool
          .request()
          .input('ngayDate', sql.Date, cleanNgay)
          .query(`
            SELECT bienKiemSoat, soHieu, congTyId
            FROM [checker-namthang].[dbo].[danhSachXeKhongChecker] WITH (NOLOCK)
            WHERE CAST(ISNULL(ngayTao, '2020-01-01') AS DATE) <= @ngayDate
              AND (
                isActive = 1
                OR (ngayCapNhat IS NOT NULL AND CAST(ngayCapNhat AS DATE) > @ngayDate)
              )
          `),
      ]);

      const snapCheckerVehicles = new Set<string>();
      const snapKhongCheckerRows: any[] = [];
      for (const sr of snapRes.recordset || []) {
        const sBks = String(sr.bienKiemSoat || '').replace(/[-.\s]/g, '').toUpperCase();
        const sSh = String(sr.soTai || '').replace(/[-.\s]/g, '').toUpperCase();
        const lcUpper = String(sr.loaiChecker || '').trim().toUpperCase();
        const isKcSnap = lcUpper.includes('KHÔNG') || lcUpper.includes('KHONG');
        if (isKcSnap) {
          snapKhongCheckerRows.push({
            bienKiemSoat: sBks,
            soHieu: sSh,
            congTyId: inferCongTyIdFromSoHieu(sSh),
          });
        } else {
          if (sBks && sSh) snapCheckerVehicles.add(`${sBks}|${sSh}`);
          if (sSh) snapCheckerVehicles.add(`SH:${sSh}`);
          if (sBks) snapCheckerVehicles.add(`BKS:${sBks}`);
        }
      }

      effectiveRows = [...snapKhongCheckerRows];
      for (const kr of kcHistRes.recordset || []) {
        const kBks = String(kr.bienKiemSoat || '').replace(/[-.\s]/g, '').toUpperCase();
        const kSh = String(kr.soHieu || '').replace(/[-.\s]/g, '').toUpperCase();
        // Nếu ngày lịch sử đó xe đã được chốt chính thức là CHECKER thì không bị ghi đè bởi khai báo sau này
        if (
          (kBks && kSh && snapCheckerVehicles.has(`${kBks}|${kSh}`)) ||
          (kSh && snapCheckerVehicles.has(`SH:${kSh}`)) ||
          (!kSh && kBks && snapCheckerVehicles.has(`BKS:${kBks}`))
        ) {
          continue;
        }
        effectiveRows.push(kr);
      }
    }

    effectiveRows.forEach((row: any) => {
      const cleanBks = String(row.bienKiemSoat || '').replace(/[-.\s]/g, '').toUpperCase();
      const cleanSoHieu = String(row.soHieu || '').replace(/[-.\s]/g, '').toUpperCase();
      const rowCongTyId = row.congTyId ? Number(row.congTyId) : inferCongTyIdFromSoHieu(cleanSoHieu);
      if (viewerCongTyId && rowCongTyId && rowCongTyId !== Number(viewerCongTyId)) {
        return;
      }
      const item: KhongCheckerItem = {
        cleanBks,
        cleanSoHieu,
        congTyId: rowCongTyId,
      };
      items.push(item);
      if (cleanBks && cleanSoHieu) {
        baseSet.add(`${cleanBks}|${cleanSoHieu}`);
      }
      if (cleanBks) {
        const list = byBks.get(cleanBks) || [];
        list.push(item);
        byBks.set(cleanBks, list);
      }
    });
  } catch (err) {
    console.warn('Error fetching danhSachXeKhongChecker:', err);
  }

  baseSet.items = items;
  baseSet.isMatch = (
    bienKiemSoat?: string | null,
    soHieu?: string | null,
    checkCongTyId?: number | null
  ): boolean => {
    const bks = String(bienKiemSoat || '').replace(/[-.\s]/g, '').toUpperCase();
    const sh = String(soHieu || '').replace(/[-.\s]/g, '').toUpperCase();
    const effectiveCongTyId = checkCongTyId ?? viewerCongTyId ?? null;
    if (!bks && !sh) return false;

    const shCongTyId = inferCongTyIdFromSoHieu(sh);

    if (bks) {
      const candidates = byBks.get(bks);
      if (!candidates || candidates.length === 0) return false;

      for (const kc of candidates) {
        if (effectiveCongTyId && kc.congTyId && kc.congTyId !== Number(effectiveCongTyId)) {
          continue;
        }
        if (kc.cleanBks && kc.cleanSoHieu) {
          // Chuẩn: Phải khớp cả BKS VÀ Số tài (VD: 68A-123.45 + RG1234 là KHÔNG CHECKER, nhưng 68A-123.45 + VL1234 là CHECKER)
          if (sh) {
            if (isSameSoHieu(sh, kc.cleanSoHieu)) {
              return true;
            }
          } else {
            // Trường hợp bản ghi cuốc chưa có số tài, chỉ khớp nếu cùng công ty
            if (!effectiveCongTyId || !kc.congTyId || kc.congTyId === Number(effectiveCongTyId)) {
              return true;
            }
          }
        } else if (kc.cleanBks && !kc.cleanSoHieu) {
          // Trường hợp bản ghi khai báo cũ chưa có số tài: chỉ áp dụng cho đúng công ty khai báo
          if (sh) {
            if (kc.congTyId && shCongTyId && kc.congTyId === shCongTyId) {
              return true;
            }
          } else if (!effectiveCongTyId || !kc.congTyId || kc.congTyId === Number(effectiveCongTyId)) {
            return true;
          }
        }
      }
      return false;
    }

    // Chỉ có số tài (không có BKS)
    for (const kc of items) {
      if (effectiveCongTyId && kc.congTyId && kc.congTyId !== Number(effectiveCongTyId)) {
        continue;
      }
      if (kc.cleanSoHieu && isSameSoHieu(sh, kc.cleanSoHieu)) {
        return true;
      }
    }
    return false;
  };

  return baseSet;
}

export function getTenCongTyBySoHieu(soHieu?: string | null, _bienSo?: string | null, khuVuc?: string | null, requestedKhuVuc?: string, allowedKhuVucs?: string[] | null): string {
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

  return 'CÔNG TY TNHH VẬN TẢI NAM THẮNG';
}

/**
 * Tính toán toàn bộ 52 cột của Tab Tổng Hợp Doanh Thu trên WebApp
 */
export async function getTongHopDoanhThuRows(
  pool: sql.ConnectionPool,
  options: TongHopDoanhThuFilterOptions
): Promise<any[]> {
  const { ngay, khuVuc: requestedKhuVuc, allowedKhuVucs, congTyId, username, search } = options;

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
        d = parts[2];
        m = parts[1];
        y = parts[0];
      }
    } else if (ngay.includes('-')) {
      const parts = ngay.split('-').map(Number);
      y = parts[0];
      m = parts[1];
      d = parts[2];
    }
    if (y && m && d) {
      normalizedNgay = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      startWindow = new Date(y, m - 1, d, 5, 0, 0);
      endWindow = new Date(y, m - 1, d + 1, 5, 0, 0);
    }
  }

  // Đảm bảo nếu đã có dữ liệu soLieuCuocKhachChot (isLatest = 1) mới hơn lần đồng bộ trước thì đồng bộ 1 lần duy nhất cho ca đó
  if (normalizedNgay) {
    try {
      const gSync = globalThis as unknown as { __syncedHopDongCaMap?: Map<string, string | number> };
      if (!gSync.__syncedHopDongCaMap) gSync.__syncedHopDongCaMap = new Map();
      const checkSyncRes = await pool.request()
        .input('ca', sql.Date, normalizedNgay)
        .query(`
          SELECT
            ISNULL(MAX(chotId), -1) AS maxChotId,
            ISNULL(MAX(id), 0) AS maxRowId,
            COUNT(1) AS rowCnt
          FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] WITH (NOLOCK)
          WHERE isLatest = 1 AND ngayDoiSoat = @ca
        `);
      const sr = checkSyncRes.recordset[0] || {};
      const rowCnt = Number(sr.rowCnt ?? 0);
      const syncSig = `${sr.maxChotId ?? -1}_${sr.maxRowId ?? 0}_${rowCnt}`;
      if (rowCnt > 0 && gSync.__syncedHopDongCaMap.get(normalizedNgay) !== syncSig) {
        gSync.__syncedHopDongCaMap.set(normalizedNgay, syncSig);
        await capNhatTruyThuHopDongDaGhep(pool, normalizedNgay).catch(() => {});
      }
    } catch {}
  }

  const dataReq = pool.request();
  dataReq.input('ngayDoiSoat', sql.VarChar(20), normalizedNgay || null);
  dataReq.input('startWindow', sql.DateTime, startWindow || new Date(1970, 0, 1));
  dataReq.input('endWindow', sql.DateTime, endWindow || new Date(2099, 11, 31, 23, 59, 59));
  const conditions: string[] = ['1=1'];

  if (allowedKhuVucs && allowedKhuVucs.length > 0) {
    const rawPList = allowedKhuVucs.map((kv, i) => {
      const p = `authKv_${i}`;
      dataReq.input(p, sql.NVarChar, `%${kv}%`);
      return buildRegionCondition(kv, p);
    });
    const pList = Array.from(new Set(rawPList));
    const pJoined = pList.join(' OR ');
    if (congTyId) {
      dataReq.input('authCongTyId', sql.Int, congTyId);
      dataReq.input('authUsername', sql.NVarChar, username || '');
      conditions.push(buildSqlStrictCompanyFilterForDh('dh', congTyId, 'authCongTyId'));
    } else if (username) {
      dataReq.input('authUsername', sql.NVarChar, username);
      conditions.push(`((dh.soHieu IS NOT NULL AND dh.soHieu <> '' AND (${pJoined})) OR ((dh.soHieu IS NULL OR dh.soHieu = '') AND dh.nguoiTao = @authUsername) OR (dh.nguoiTao IS NULL AND (${pJoined})))`);
    } else {
      conditions.push(`(${pJoined})`);
    }
  } else if (allowedKhuVucs && allowedKhuVucs.length === 0) {
    conditions.push('1=0');
  }

  if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
    conditions.push(buildRegionCondition(requestedKhuVuc, 'khuVuc'));
    dataReq.input('khuVuc', sql.NVarChar, `%${requestedKhuVuc}%`);
  }

  const dhRegionOnlyClause = conditions.join(' AND ').replace(/(?<![\.\w])(soHieu|bienSo|diemDau|diemCuoi|batDau|loaiCuoc|maHopDong|maCuoc|isTruCuoc|caDoiSoat|ngayGoc|isQua5h)\b/g, 'dh.$1');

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
  }

  const dhWhereClause = conditions.join(' AND ').replace(/(?<![\.\w])(soHieu|bienSo|diemDau|diemCuoi|batDau|loaiCuoc|maHopDong|maCuoc|isTruCuoc|caDoiSoat|ngayGoc|isQua5h)\b/g, 'dh.$1');

  const shiftRegionConditions: string[] = [];
  const lenCaRegionConditions: string[] = [];
  if (allowedKhuVucs && allowedKhuVucs.length > 0) {
    const pList = Array.from(new Set(allowedKhuVucs.map((kv, i) => buildShiftRegionCondition(kv, `authKv_${i}`))));
    shiftRegionConditions.push(`(${pList.join(' OR ')})`);
    const lcList = Array.from(new Set(allowedKhuVucs.map((kv, i) => buildLenCaRegionCondition(kv, `authKv_${i}`))));
    lenCaRegionConditions.push(`(${lcList.join(' OR ')})`);
  } else if (allowedKhuVucs && allowedKhuVucs.length === 0) {
    shiftRegionConditions.push('1=0');
    lenCaRegionConditions.push('1=0');
  }
  if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
    shiftRegionConditions.push(buildShiftRegionCondition(requestedKhuVuc, 'khuVuc'));
    lenCaRegionConditions.push(buildLenCaRegionCondition(requestedKhuVuc, 'khuVuc'));
  }
  const shiftRegionClause = shiftRegionConditions.length > 0 ? shiftRegionConditions.join(' AND ') : '1=1';
  const lenCaRegionClause = lenCaRegionConditions.length > 0 ? lenCaRegionConditions.join(' AND ') : '1=1';

  if (search) {
    dataReq.input('search', sql.NVarChar, `%${search}%`);
  }

  const aggregateSql = `
        DROP TABLE IF EXISTS #ActiveShifts;
        DROP TABLE IF EXISTS #AllShifts;
        DROP TABLE IF EXISTS #ShiftDh;
        DROP TABLE IF EXISTS #ShiftHd;
        DROP TABLE IF EXISTS #ShiftXsm;
        DROP TABLE IF EXISTS #ShiftApp;
        DROP TABLE IF EXISTS #ShiftVnp;
        DROP TABLE IF EXISTS #ShiftPt;
        DROP TABLE IF EXISTS #VehiclesWithTrips;

        -- 0. Materialize các bảng dữ liệu CHỈ TRONG CA LÀM VIỆC ĐANG XEM (@ngayDoiSoat) bằng UNION Index Seek (không OR scan toàn bảng)
        ${
          normalizedNgay
            ? `
        SELECT dh.*
        INTO #ShiftDh
        FROM (
          SELECT * FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          WHERE dh.caDoiSoat = @ngayDoiSoat AND (${dhRegionOnlyClause})
          UNION
          SELECT * FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          WHERE dh.isQua5h = 1 AND dh.ngayGoc = @ngayDoiSoat AND (${dhRegionOnlyClause})
          UNION
          SELECT * FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          WHERE dh.caDoiSoat IS NULL AND ISNULL(dh.isQua5h, 0) = 0 AND dh.batDau >= @startWindow AND dh.batDau < @endWindow AND (${dhRegionOnlyClause})
        ) dh;
        `
            : `
        SELECT dh.*
        INTO #ShiftDh
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
        WHERE ${dhWhereClause};
        `
        }
        CREATE CLUSTERED INDEX IX_ShDh_Id ON #ShiftDh(id);

        ${
          normalizedNgay
            ? `
        SELECT id, maHopDong, cuocDongHoId, isHuy, loaiHopDong, soTai, khuVuc, giaHopDong, tienKhuyenMai, khachDoiTuong, isGianLan, gioChoQuyDinh
        INTO #ShiftHd
        FROM (
          SELECT id, maHopDong, cuocDongHoId, isHuy, loaiHopDong, soTai, khuVuc, giaHopDong, tienKhuyenMai, khachDoiTuong, isGianLan, gioChoQuyDinh
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] WITH (NOLOCK) WHERE caDoiSoat = @ngayDoiSoat
          UNION
          SELECT id, maHopDong, cuocDongHoId, isHuy, loaiHopDong, soTai, khuVuc, giaHopDong, tienKhuyenMai, khachDoiTuong, isGianLan, gioChoQuyDinh
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] WITH (NOLOCK) WHERE isQua5h = 1 AND ngayGoc = @ngayDoiSoat
          UNION
          SELECT id, maHopDong, cuocDongHoId, isHuy, loaiHopDong, soTai, khuVuc, giaHopDong, tienKhuyenMai, khachDoiTuong, isGianLan, gioChoQuyDinh
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] WITH (NOLOCK) WHERE caDoiSoat IS NULL AND thoiGianBatDau >= @startWindow AND thoiGianBatDau < @endWindow
        ) uHd;

        SELECT id, cuocDongHoId, orderId, isVuotNguongKm, totalFeeDisplay, giaGsm, totalPayDisplay, veViGsm, tienVeViGsmApDung, paymentMethod, tipAmount, discount
        INTO #ShiftXsm
        FROM (
          SELECT id, cuocDongHoId, orderId, isVuotNguongKm, totalFeeDisplay, giaGsm, totalPayDisplay, veViGsm, tienVeViGsmApDung, paymentMethod, tipAmount, discount
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK) WHERE caDoiSoat = @ngayDoiSoat
          UNION
          SELECT id, cuocDongHoId, orderId, isVuotNguongKm, totalFeeDisplay, giaGsm, totalPayDisplay, veViGsm, tienVeViGsmApDung, paymentMethod, tipAmount, discount
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK) WHERE isQua5h = 1 AND ngayGoc = @ngayDoiSoat
          UNION
          SELECT id, cuocDongHoId, orderId, isVuotNguongKm, totalFeeDisplay, giaGsm, totalPayDisplay, veViGsm, tienVeViGsmApDung, paymentMethod, tipAmount, discount
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK) WHERE caDoiSoat IS NULL AND orderTime >= @startWindow AND orderTime < @endWindow
        ) uXsm;

        SELECT id, cuocDongHoId, maCuocApp, doanhThuThucTe, isVuotNguongKm, giaApp, tienKhuyenMai
        INTO #ShiftApp
        FROM (
          SELECT id, cuocDongHoId, maCuocApp, doanhThuThucTe, isVuotNguongKm, giaApp, tienKhuyenMai
          FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK) WHERE caDoiSoat = @ngayDoiSoat
          UNION
          SELECT id, cuocDongHoId, maCuocApp, doanhThuThucTe, isVuotNguongKm, giaApp, tienKhuyenMai
          FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK) WHERE caDoiSoat IS NULL AND thoiGianLenXe >= @startWindow AND thoiGianLenXe < @endWindow
        ) uApp;

        SELECT id, cuocDongHoId, idHeThong, maGiaoDich, isVuotNguongKm, veViVnpay, doanhThuVnpay
        INTO #ShiftVnp
        FROM (
          SELECT id, cuocDongHoId, idHeThong, maGiaoDich, isVuotNguongKm, veViVnpay, doanhThuVnpay
          FROM [checker-namthang].[dbo].[duLieuCuocVnpay] WITH (NOLOCK) WHERE caDoiSoat = @ngayDoiSoat
          UNION
          SELECT id, cuocDongHoId, idHeThong, maGiaoDich, isVuotNguongKm, veViVnpay, doanhThuVnpay
          FROM [checker-namthang].[dbo].[duLieuCuocVnpay] WITH (NOLOCK) WHERE caDoiSoat IS NULL AND COALESCE(thoiGianPhatSinh, thoiGianGiaoDich) >= @startWindow AND COALESCE(thoiGianPhatSinh, thoiGianGiaoDich) < @endWindow
        ) uVnp;
        `
            : `
        SELECT id, maHopDong, cuocDongHoId, isHuy, loaiHopDong, soTai, khuVuc, giaHopDong, tienKhuyenMai, khachDoiTuong, isGianLan, gioChoQuyDinh
        INTO #ShiftHd FROM [checker-namthang].[dbo].[duLieuHopDongTour] WITH (NOLOCK);

        SELECT id, cuocDongHoId, orderId, isVuotNguongKm, totalFeeDisplay, giaGsm, totalPayDisplay, veViGsm, tienVeViGsmApDung, paymentMethod, tipAmount, discount
        INTO #ShiftXsm FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK);

        SELECT id, cuocDongHoId, maCuocApp, doanhThuThucTe, isVuotNguongKm, giaApp, tienKhuyenMai
        INTO #ShiftApp FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK);

        SELECT id, cuocDongHoId, idHeThong, maGiaoDich, isVuotNguongKm, veViVnpay, doanhThuVnpay
        INTO #ShiftVnp FROM [checker-namthang].[dbo].[duLieuCuocVnpay] WITH (NOLOCK);
        `
        }
        CREATE INDEX IX_ShHd_Ma ON #ShiftHd(maHopDong);
        CREATE INDEX IX_ShHd_Dh ON #ShiftHd(cuocDongHoId);
        CREATE CLUSTERED INDEX IX_ShXsm_Id ON #ShiftXsm(id);
        CREATE INDEX IX_ShXsm_Dh ON #ShiftXsm(cuocDongHoId);
        CREATE INDEX IX_ShXsm_Ord ON #ShiftXsm(orderId);
        CREATE CLUSTERED INDEX IX_ShApp_Id ON #ShiftApp(id);
        CREATE INDEX IX_ShApp_Dh ON #ShiftApp(cuocDongHoId);
        CREATE INDEX IX_ShApp_Ma ON #ShiftApp(maCuocApp);
        CREATE CLUSTERED INDEX IX_ShVnp_Id ON #ShiftVnp(id);
        CREATE INDEX IX_ShVnp_Dh ON #ShiftVnp(cuocDongHoId);

        SELECT id, LTRIM(RTRIM(soTai)) AS soTai, LTRIM(RTRIM(bienKiemSoat)) AS bienKiemSoat
        INTO #ShiftPt
        FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK);
        CREATE INDEX IX_ShPt_St ON #ShiftPt(soTai);
        CREATE INDEX IX_ShPt_Bs ON #ShiftPt(bienKiemSoat);

        -- 1. Materialize #ActiveShifts
        SELECT 
          CASE WHEN LTRIM(RTRIM(ISNULL(lc.soTai, ''))) IN ('', '-', '—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(lc.soTai)) END AS soTai,
          CASE WHEN LTRIM(RTRIM(ISNULL(lc.bienKiemSoat, ''))) IN ('', '-', '—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(lc.bienKiemSoat)) END AS bienKiemSoat,
          CASE WHEN lc.cleanBks IN ('', '-', '—', 'NULL', 'UNDEFINED') THEN NULL ELSE lc.cleanBks END AS cleanBks,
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
          CASE WHEN LTRIM(RTRIM(ISNULL(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai), ''))) IN ('', '-', '—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai))) END AS soTai,
          CASE WHEN LTRIM(RTRIM(ISNULL(pt.bienKiemSoat, ''))) IN ('', '-', '—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(pt.bienKiemSoat)) END AS bienKiemSoat,
          CASE WHEN pt.cleanBks IN ('', '-', '—', 'NULL', 'UNDEFINED') THEN NULL ELSE pt.cleanBks END AS cleanBks,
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
          COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen, N'TÀI XẾ ' + ISNULL(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai), '')) AS hoTenTaiXe,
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

        -- 2. Materialize #AllShifts (khớp 100% với tab Danh Sách Lên Xuống Ca theo chuẩn nửa mở [@startWindow, @endWindow))
        SELECT 
          CASE WHEN LTRIM(RTRIM(ISNULL(lc.soTai, ''))) IN ('', '-', '—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(lc.soTai)) END AS soTai,
          CASE WHEN LTRIM(RTRIM(ISNULL(lc.bienKiemSoat, ''))) IN ('', '-', '—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(lc.bienKiemSoat)) END AS bienKiemSoat,
          CASE WHEN lc.cleanBks IN ('', '-', '—', 'NULL', 'UNDEFINED') THEN NULL ELSE lc.cleanBks END AS cleanBks,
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
          (lc.soTai IS NOT NULL AND LTRIM(RTRIM(lc.soTai)) NOT IN ('', '-', '—', 'null', 'undefined'))
          OR (lc.bienKiemSoat IS NOT NULL AND LTRIM(RTRIM(lc.bienKiemSoat)) NOT IN ('', '-', '—', 'null', 'undefined'))
        )
        AND ${lenCaRegionClause}
        UNION ALL
        SELECT 
          CASE WHEN LTRIM(RTRIM(ISNULL(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai), ''))) IN ('', '-', '—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai))) END AS soTai,
          CASE WHEN LTRIM(RTRIM(ISNULL(pt.bienKiemSoat, ''))) IN ('', '-', '—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(pt.bienKiemSoat)) END AS bienKiemSoat,
          CASE WHEN pt.cleanBks IN ('', '-', '—', 'NULL', 'UNDEFINED') THEN NULL ELSE pt.cleanBks END AS cleanBks,
          CASE WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN NULL ELSE ${sqlNormalizeDriverCode('nk.maTaiXe')} END AS maTaiXe,
          CASE WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN NULL ELSE COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen, N'TÀI XẾ ' + ISNULL(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai), '')) END AS hoTenTaiXe,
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
            (COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) IS NOT NULL AND LTRIM(RTRIM(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai))) NOT IN ('', '-', '—', 'null', 'undefined'))
            OR (pt.bienKiemSoat IS NOT NULL AND LTRIM(RTRIM(pt.bienKiemSoat)) NOT IN ('', '-', '—', 'null', 'undefined'))
          )
          AND (
            ( nk.thoiGianBatDau >= @startWindow AND nk.thoiGianBatDau < @endWindow )
            OR ( nk.thoiGianBatDau < @endWindow AND (nk.thoiGianKetThuc > @startWindow OR nk.thoiGianKetThuc IS NULL) )
          )
          AND ${shiftRegionClause};

        CREATE CLUSTERED INDEX IX_Temp_AllShifts ON #AllShifts(soTai, trangThaiCa, thoiGianBatDau);
        CREATE NONCLUSTERED INDEX IX_Temp_AllShifts_BS ON #AllShifts(cleanBks, trangThaiCa, thoiGianBatDau);

        SELECT DISTINCT
          CASE WHEN LTRIM(RTRIM(ISNULL(dh.soHieu, ''))) IN ('', '-', '—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(dh.soHieu)) END AS soHieu,
          CASE WHEN LTRIM(RTRIM(ISNULL(dh.bienSo, ''))) IN ('', '-', '—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(dh.bienSo)) END AS bienSo,
          CASE WHEN dh.cleanBienSo IN ('', '-', '—', 'NULL', 'UNDEFINED') THEN NULL ELSE dh.cleanBienSo END AS cleanBks
        INTO #VehiclesWithTrips
        FROM #ShiftDh dh;

        CREATE INDEX IX_VT_SH ON #VehiclesWithTrips(soHieu) WHERE soHieu IS NOT NULL;
        CREATE INDEX IX_VT_BKS ON #VehiclesWithTrips(cleanBks) WHERE cleanBks IS NOT NULL;

        -- 3. Main Query
        ;WITH CuocDetail AS (
      SELECT 
        dh.id,
        COALESCE(
          CASE WHEN LTRIM(RTRIM(ISNULL(dh.soHieu, ''))) IN ('', '-', '—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(dh.soHieu)) END,
          s.soTai,
          CASE WHEN LTRIM(RTRIM(ISNULL(pt_check.soTai, ''))) IN ('', '-', '—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(pt_check.soTai)) END
        ) AS soHieu,
        COALESCE(
          CASE WHEN LTRIM(RTRIM(ISNULL(dh.bienSo, ''))) IN ('', '-', '—', 'null', 'undefined') THEN NULL ELSE LTRIM(RTRIM(dh.bienSo)) END,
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
            AND dh.idXanhSm IS NULL AND xsm.id IS NULL AND dh.orderIdXanhSm IS NULL
            AND dh.idCuocVnpay IS NULL AND vnp.id IS NULL AND dh.maCuocVnpay IS NULL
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
            AND dh.idXanhSm IS NULL AND xsm.id IS NULL AND dh.orderIdXanhSm IS NULL
            AND dh.idCuocVnpay IS NULL AND vnp.id IS NULL AND dh.maCuocVnpay IS NULL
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
            AND dh.idXanhSm IS NULL AND xsm.id IS NULL AND dh.orderIdXanhSm IS NULL
            AND dh.idCuocVnpay IS NULL AND vnp.id IS NULL AND dh.maCuocVnpay IS NULL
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
      FROM #ShiftDh dh
      OUTER APPLY (
        SELECT TOP 1 * FROM (
          SELECT * FROM #ShiftHd WHERE dh.maHopDong IS NOT NULL AND maHopDong = dh.maHopDong
          UNION ALL
          SELECT * FROM #ShiftHd WHERE cuocDongHoId = dh.id
        ) u
      ) hd
      OUTER APPLY (
        SELECT TOP 1 * FROM (
          SELECT * FROM #ShiftXsm WHERE dh.idXanhSm IS NOT NULL AND id = dh.idXanhSm
          UNION ALL
          SELECT * FROM #ShiftXsm WHERE cuocDongHoId = dh.id
          UNION ALL
          SELECT * FROM #ShiftXsm WHERE dh.orderIdXanhSm IS NOT NULL AND orderId = dh.orderIdXanhSm
        ) u
      ) xsm
      OUTER APPLY (
        SELECT TOP 1 * FROM (
          SELECT * FROM #ShiftApp WHERE dh.idCuocApp IS NOT NULL AND id = dh.idCuocApp
          UNION ALL
          SELECT * FROM #ShiftApp WHERE cuocDongHoId = dh.id
          UNION ALL
          SELECT * FROM #ShiftApp WHERE dh.maCuocApp IS NOT NULL AND maCuocApp = dh.maCuocApp
        ) u
      ) app
      OUTER APPLY (
        SELECT TOP 1 * FROM (
          SELECT * FROM #ShiftVnp WHERE dh.idCuocVnpay IS NOT NULL AND id = dh.idCuocVnpay
          UNION ALL
          SELECT * FROM #ShiftVnp WHERE cuocDongHoId = dh.id
        ) u
      ) vnp
      OUTER APPLY (
        SELECT TOP 1 s.*
        FROM (
          SELECT * FROM #ActiveShifts s WHERE dh.soHieu IS NOT NULL AND dh.soHieu <> '' AND s.soTai = dh.soHieu
          UNION ALL
          SELECT * FROM #ActiveShifts s WHERE dh.cleanBienSo IS NOT NULL AND dh.cleanBienSo <> '' AND s.cleanBks = dh.cleanBienSo
        ) s
        WHERE s.thoiGianBatDau <= dh.batDau
          AND (s.thoiGianKetThuc IS NULL OR s.thoiGianKetThuc > dh.batDau)
        ORDER BY s.thoiGianBatDau DESC
      ) s
      OUTER APPLY (
        SELECT TOP 1 pt.id, pt.soTai
        FROM (
          SELECT id, soTai FROM #ShiftPt pt WHERE dh.soHieu IS NOT NULL AND dh.soHieu <> '' AND pt.soTai = dh.soHieu
          UNION ALL
          SELECT id, soTai FROM #ShiftPt pt WHERE dh.bienSo IS NOT NULL AND dh.bienSo <> '' AND pt.bienKiemSoat = dh.bienSo
        ) pt
      ) pt_check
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
        hoTenTaiXe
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
        SELECT NULLIF(UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(a.bienSo, ''))), '-', ''), '.', ''), ' ', '')), '') AS cleanBks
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
        -- Đối với xe 0 doanh thu: Sáng Lên ca nhưng 0 doanh thu rồi chiều báo Xuống ca -> ưu tiên tính là Xuống ca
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
        -- Ngược lại: Nếu xe đang Xuống ca từ trước nhưng sau đó trong ngày đã sửa xong và giao Lên ca mới muộn hơn -> giữ Lên ca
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
    ${
      search
        ? `AND (
            soHieu LIKE @search 
            OR bienSo LIKE @search 
            OR hoTenMaNhanVien LIKE @search 
            OR maTaiXe LIKE @search 
            OR hoTenTaiXe LIKE @search
          )`
        : ''
    }
    ORDER BY CASE WHEN ISNULL(tongCuocXe, 0) > 0 OR ISNULL(tongTienDongHoTho, 0) > 0 THEN 0 ELSE 1 END ASC, COALESCE(NULLIF(LTRIM(RTRIM(soHieu)), ''), bienSo) ASC, hoTenMaNhanVien ASC;

    DROP TABLE IF EXISTS #ActiveShifts;
    DROP TABLE IF EXISTS #AllShifts;
    DROP TABLE IF EXISTS #ShiftDh;
    DROP TABLE IF EXISTS #ShiftHd;
    DROP TABLE IF EXISTS #ShiftXsm;
    DROP TABLE IF EXISTS #ShiftApp;
    DROP TABLE IF EXISTS #ShiftVnp;
    DROP TABLE IF EXISTS #ShiftPt;
    DROP TABLE IF EXISTS #VehiclesWithTrips;
  `;

  const ngayCheckerVal = normalizedNgay || (startWindow ? `${startWindow.getFullYear()}-${String(startWindow.getMonth() + 1).padStart(2, '0')}-${String(startWindow.getDate()).padStart(2, '0')}` : '');
  await ensureCheckerSchemasOnce(pool);

  const [
    aggRes,
    khongCheckerSet,
    pcRows,
    dcRes,
    gpsRes,
    ttRes,
    notesRes,
    htkdFallback,
  ] = await Promise.all([
    dataReq.query(aggregateSql),
    getKhongCheckerSet(pool, congTyId, ngayCheckerVal),
    getCachedPhanCongBaiXeRows(pool, 30000).catch((err) => {
      console.warn('Error fetching phanCongBaiXeTaiXe:', err);
      return [] as any[];
    }),
    pool.request()
      .input('ngayDoiSoat', sql.VarChar(20), ngayCheckerVal)
      .query(`
        SELECT bienSo, soHieu, maTaiXe, rowKey, truKhac, truyThuKhac, tienXang, tienVeViTipGsmApDung, ghiChu, baiXe
        FROM [checker-namthang].[dbo].[dieuChinhTongHopDoanhThu] WITH (NOLOCK)
        WHERE ngayChecker = @ngayDoiSoat
      `)
      .catch((err) => {
        console.warn('Error fetching dieuChinhTongHopDoanhThu:', err);
        return { recordset: [] as any[] };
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
        console.warn('Error fetching skysoftGpsSnapshot for tongHopDoanhThuService:', gpsErr);
        return { recordset: [] as any[] };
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
        return { recordset: [] as any[] };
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
        return { recordsets: [] as any[] };
      }),
    getVehicleHtkdFallbackLookup(pool, ngayCheckerVal, endWindow),
  ]);

  const rawAggregated = aggRes.recordset || [];
  const allAggregated = rawAggregated.filter((r: any) => {
    const sh = (r.soHieu || '').trim();
    const bs = (r.bienSo || '').trim();
    const validSh = sh !== '' && sh !== '-' && sh !== '—' && sh.toLowerCase() !== 'null' && sh.toLowerCase() !== 'undefined';
    const validBs = bs !== '' && bs !== '-' && bs !== '—' && bs.toLowerCase() !== 'null' && bs.toLowerCase() !== 'undefined';
    return validSh || validBs;
  });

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

  const dieuChinhMap = new Map<string, { truKhac: number; truyThuKhac: number; tienXang: number; tienVeViTipGsmApDung?: number | null; ghiChu: string; baiXe?: string }>();
  (dcRes.recordset || []).forEach((row: any) => {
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
  (gpsRes.recordset || []).forEach((row: any) => {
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

  for (const row of ttRes.recordset || []) {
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

  const recordsets = (notesRes.recordsets as any[]) || [];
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

  const allProcessed = allAggregated.map((r: any, idx: number) => {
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
    const isKhaiBaoKhongChecker = isVehicleKhongChecker(khongCheckerSet, r.bienSo, r.soHieu, congTyId);
    const trangThaiGps = gpsStatusMap.get(cleanBks) || gpsStatusMap.get(cleanSh) || 'Chưa có dữ liệu';
    // Mục 44: Dò theo danh sách khai báo trong mục Xe Không Checker (kể cả xe xuống ca)
    const loaiHinhCheckerVal = isKhaiBaoKhongChecker ? 'KHÔNG CHECKER' : 'CHECKER';

    // Quy tắc Mục 34: ĐỘI XE
    // Chỉ riêng 2 công ty (Công ty Cổ phần Nam Thắng Rạch Giá & Công ty Cổ phần Nam Thắng Phú Quốc)
    // mới cần khai báo Mục 34. ĐỘI XE theo họ tên mã nhân viên (chưa khai báo thì để trống, không được chốt doanh thu).
    // Các công ty còn lại (kể cả CN_Công ty Cổ phần Nam Thắng Rạch Giá / CN-Công ty Cổ phần Nam Thắng Rạch Giá)
    // ĐỘI XE lấy mặc định theo Bãi Xe.
    const cty = getTenCongTyBySoHieu(r.soHieu, r.bienSo, r.khuVuc, requestedKhuVuc, allowedKhuVucs);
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
      // Các công ty còn lại (kể cả CN_Công ty Cổ phần Nam Thắng Rạch Giá): ĐỘI XE lấy mặc định theo BÃI XE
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
    const dttt = shouldZeroOut ? 0 : Math.max(0, baseDttt - truKhacVal + truyThuKhacVal);
    const tongKmVD = shouldZeroOut ? 0 : Math.round(Number(r.tongKmVanDoanh || 0) * 10) / 10;
    const kmCK = shouldZeroOut ? 0 : Math.round(Number(r.kmCoKhach || 0) * 10) / 10;
    const kmRong = shouldZeroOut ? 0 : Math.round(Math.max(0, tongKmVD - kmCK) * 10) / 10;

    const truChenhLechHD = shouldZeroOut ? 0 : Number(r.truChenhLechHopDong || 0); // 20
    const truCupCo = shouldZeroOut ? 0 : Number(r.truCupCo || 0); // 21
    const truAppKH = shouldZeroOut ? 0 : Number(r.truAppKhachHang || 0); // 22
    const truQua5h = shouldZeroOut ? 0 : Number(r.truCuocQua5h || 0); // 27
    const truKhac = shouldZeroOut ? 0 : truKhacVal; // 30
    const truAppXSM = shouldZeroOut ? 0 : Number(r.truAppXanhSm || 0); // 35
    const truAppVNP = shouldZeroOut ? 0 : Number(r.truAppVnpay || 0); // 39

    const tongKhoanTru = shouldZeroOut ? 0 : ((truChenhLechHD + truCupCo + truAppKH + truQua5h + truAppXSM + truAppVNP) + truKhac);

    const truyThuKmHD = shouldZeroOut ? 0 : Number(r.truyThuKmHopDong || 0); // 23
    const truyThuAppXSM = shouldZeroOut ? 0 : Number(r.truyThuAppXanhSm || 0); // 24
    const truyThuAppKH = shouldZeroOut ? 0 : Number(r.truyThuAppKhachHang || 0); // 25
    const truyThuThucThu = shouldZeroOut ? 0 : Number(r.truyThuThucThu || 0); // 31
    const truyThuGioCho = shouldZeroOut ? 0 : Number(r.truyThuGioCho || 0); // 32
    const truyThuKhac = shouldZeroOut ? 0 : truyThuKhacVal; // 33
    const truyThuAppVNP = shouldZeroOut ? 0 : Number(r.truyThuAppVnpay || 0); // 38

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

    // 14. Tổng tiền thực thu = Doanh thu thực tế (Mục 6) - mục 26 - mục 28 - mục 29 - mục 37 (TRẢ TRƯỚC/SAU) - mục 40 (cho phép số âm, không mặc định về 0)
    const tongTienThucThu = shouldZeroOut ? 0 : (dttt - veViTipGSM - kmGSM - kmAppKH - truTraTruocTraSau - veViVNP);

    const tongCuocXeVal = shouldZeroOut ? 0 : Number(r.tongCuocXe || 0);
    const soCuocHopLeVal = shouldZeroOut ? 0 : Number(r.soCuocHopLe || 0);
    const soCuocBiTruVal = shouldZeroOut ? 0 : Number(r.soCuocBiTru || 0);
    const soCuocHopDongVal = shouldZeroOut ? 0 : Number(r.soCuocHopDong || 0);
    const soCuocGsmVal = shouldZeroOut ? 0 : Number(r.soCuocGsm || 0);
    const soCuocAppKhachVal = shouldZeroOut ? 0 : Number(r.soCuocAppKhach || 0);

    const tenCongTyVal = getTenCongTyBySoHieu(r.soHieu, r.bienSo, r.khuVuc, requestedKhuVuc, allowedKhuVucs);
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

    const normFinalMaTaiXe = isXuongCa ? null : (normalizeDriverCode(r.maTaiXe) || null);
    const normFinalHoTenMaNV = isXuongCa ? '' : normalizeDriverDisplayText(r.hoTenMaNhanVien || r.laiXeDisplay || '');
    const normFinalLaiXeDisplay = isXuongCa ? '' : normalizeDriverDisplayText(r.laiXeDisplay || '');

    return {
      id: `${r.soHieu || r.bienSo || 'XE'}_${normFinalMaTaiXe || r.hoTenTaiXe || idx}`,
      trangThaiGps, // 0
      ngayChecker: ngayCheckerVal, // 1
      bienSo: r.bienSo || '—', // 2
      maTaiXe: normFinalMaTaiXe, // 3
      tenCongTy: tenCongTyVal, // 4
      hoTenMaNhanVien: normFinalHoTenMaNV, // 5
      hoTenTaiXe: isXuongCa ? null : (r.hoTenTaiXe ? String(r.hoTenTaiXe).trim().toUpperCase() : null),
      laiXeDisplay: normFinalLaiXeDisplay,
      doanhThuThucTe: dttt, // 6
      tongCuocXe: tongCuocXeVal, // 7
      soCuocHopLe: soCuocHopLeVal,
      soCuocBiTru: soCuocBiTruVal,
      tongKmVanDoanh: tongKmVD, // 8
      kmCoKhach: kmCK, // 9
      tongKhoanTru, // 10
      tongKhoanTruyThu, // 11
      ghiChu: ghiChuVal, // 12
      ghiChuThuCong: ghiChuThuCongVal,
      ghiChuTuDong: ghiChuTuDongVal,
      kmRong, // 13
      tongTienThucThu, // 14
      soHieu: r.soHieu || '—', // 15
      soCuocHuy: 0, // 16
      soCuocHopDong: soCuocHopDongVal, // 17
      soCuocGsm: soCuocGsmVal, // 18
      loaiHinhHopTac: loaiHinhHopTacVal, // 19
      truChenhLechHopDong: truChenhLechHD, // 20
      truCupCo, // 21
      truAppKhachHang: truAppKH, // 22
      truyThuKmHopDong: truyThuKmHD, // 23
      truyThuAppXanhSm: truyThuAppXSM, // 24
      truyThuAppKhachHang: truyThuAppKH, // 25
      tienVeViTipGsmApDung: veViTipGSM, // 26
      tienVeViTipGsmGoc: veViTipGsmGoc,
      customVeViTipGsmApDung: customVeViTipGsmVal,
      truCuocQua5h: truQua5h, // 27
      truKhuyenMaiGsm: kmGSM, // 28
      truKhuyenMaiAppKhach: kmAppKH, // 29
      truKhac, // 30
      truyThuThucThu, // 31
      truyThuGioCho, // 32
      truyThuKhac, // 33
      baiXe: baiXeVal, // 34
      truAppXanhSm: truAppXSM, // 35
      hinhThucKinhDoanh: hinhThucKinhDoanhVal, // 36
      truTraTruocTraSau, // 37
      truyThuAppVnpay: truyThuAppVNP, // 38
      truAppVnpay: truAppVNP, // 39
      veViVnpay: veViVNP, // 40
      soCuocAppKhach: soCuocAppKhachVal, // 41
      hinhThucLuong: hinhThucLuongVal, // 42
      soCho: r.soCho ? (String(r.soCho).includes('chỗ') ? String(r.soCho) : `${r.soCho} chỗ`) : '5 chỗ', // 43
      loaiHinhChecker: loaiHinhCheckerVal, // 44
      trangThaiCa: isXuongCa ? 'Xuống ca' : 'Lên ca', // 45
      tongTienDongHoTho: Number(r.tongTienDongHoTho || 0), // 46
      lyDoXuongCa: r.lyDoXuongCa || '', // 47
      ngayNhap: ngayCheckerVal, // 48
      hoTroTaiNan: hoTroTaiNanVal, // 49
      kdTiepThi: kdTiepThiVal, // 50
      ruaXe: 0, // 51
      tienXang: tienXangVal, // 52
    };
  });

  const getCheckerLenCaGpsPriority = (row: any): number => {
    if (row.loaiHinhChecker === 'KHÔNG CHECKER' || row.trangThaiCa !== 'Lên ca') {
      return 2;
    }
    const gps = String(row.trangThaiGps || '').trim();
    if (gps === 'Mất tín hiệu') return 0;
    if (!gps || gps === 'Chưa có dữ liệu') return 1;
    return 2;
  };

  allProcessed.sort((a: any, b: any) => {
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

  return allProcessed;
}

/**
 * Đồng bộ dữ liệu 52 cột của Tab Tổng Hợp Doanh Thu vào bảng [data-checker].[dbo].[duLieuDoanhThu]
 */
export async function dongBoDuLieuDoanhThuDataChecker(
  pool: sql.ConnectionPool,
  params: {
    ngayDoiSoat: string;
    targetBaiXes?: string[] | null;
    precalculatedRows?: any[] | null;
  }
): Promise<{ success: boolean; count: number; error?: string }> {
  try {
    const { ngayDoiSoat, targetBaiXes, precalculatedRows } = params;

    // 1. Tính toán toàn bộ danh sách 52 cột (hoặc tái sử dụng nếu đã tính trước đó)
    const allRows = (precalculatedRows && precalculatedRows.length > 0)
      ? precalculatedRows
      : await getTongHopDoanhThuRows(pool, {
          ngay: ngayDoiSoat,
          allowedKhuVucs: targetBaiXes,
        });

    // Lọc theo bãi xe nếu có phân quyền / chỉ định bãi xe
    const cleanTargetBaiXes = (targetBaiXes || []).map(b => b.trim().toLowerCase()).filter(Boolean);
    const filteredRows = cleanTargetBaiXes.length > 0
      ? allRows.filter(r => {
          const rBx = (r.baiXe || '').toLowerCase();
          const rCty = (r.tenCongTy || '').toLowerCase();
          const rSh = (r.soHieu || '').toLowerCase();
          return cleanTargetBaiXes.some(bx => {
            if (rBx && (rBx.includes(bx) || bx.includes(rBx))) return true;
            if (bx.includes('rạch giá') || bx.includes('rach gia') || bx === 'rg' || bx === 'kg') {
              return (rCty.includes('rạch giá') && !rCty.startsWith('cn-') && !rCty.startsWith('cn_') && !rCty.startsWith('chi nhánh')) || rSh.startsWith('rg') || rSh.startsWith('kg') || rSh.startsWith('th');
            }
            if (bx.includes('cà mau') || bx.includes('ca mau') || bx === 'cm') {
              return rCty.includes('cà mau') || rSh.startsWith('cm');
            }
            if (bx.includes('phú quốc') || bx.includes('phu quoc') || bx === 'pq') {
              return rCty.includes('phú quốc') || rSh.startsWith('pq');
            }
            if (bx.includes('bạc liêu') || bx.includes('bac lieu') || bx === 'bl') {
              return rCty.includes('bạc liêu') || rSh.startsWith('bl') || rSh.startsWith('st') || rSh.startsWith('hg');
            }
            if (bx.includes('cần thơ') || bx.includes('can tho') || bx === 'ct') {
              return rCty.includes('cần thơ') || rCty.includes('vĩnh long') || rSh.startsWith('ct');
            }
            if (bx.includes('vĩnh long') || bx.includes('vinh long') || bx === 'vl') {
              return rCty.includes('vĩnh long') || rSh.startsWith('vl') || rSh.startsWith('ct');
            }
            if (bx.includes('an giang') || bx === 'ag') {
              return rCty.startsWith('cn-') || rCty.startsWith('cn_') || rCty.startsWith('chi nhánh') || rCty.includes('an giang') || rSh.startsWith('ag');
            }
            return false;
          });
        })
      : allRows;

    // 2. Xóa dữ liệu cũ của ngày đối soát theo composite Index Seek duLieuDoanhThu_congTy_thoiGianTao_idx(congTy, thoiGianTao) (~5ms)
    const delReq = pool.request();
    delReq.input('ngayDate', sql.Date, String(ngayDoiSoat).slice(0, 10));
    let delFilterCond = '';

    if (cleanTargetBaiXes.length > 0) {
      const exactCongTys = new Set<string>();
      for (const r of filteredRows) {
        const raw = String(r.tenCongTy || '').trim().toUpperCase();
        if (!raw) continue;
        if ((raw.startsWith('CN_') || raw.startsWith('CN-') || raw.startsWith('CN ') || raw.startsWith('CHI NHÁNH')) && raw.includes('RẠCH GIÁ')) {
          exactCongTys.add('CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ');
        } else {
          exactCongTys.add(raw);
        }
      }
      for (const bx of cleanTargetBaiXes) {
        if (bx.includes('an giang') || bx === 'ag') {
          exactCongTys.add('CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ');
        } else if (bx.includes('rạch giá') || bx.includes('rach gia') || bx.includes('kiên giang') || bx.includes('hà tiên') || bx === 'rg' || bx === 'kg') {
          exactCongTys.add('CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ');
        } else if (bx.includes('cà mau') || bx.includes('ca mau') || bx === 'cm') {
          exactCongTys.add('CÔNG TY CỔ PHẦN BẢO GIA CÀ MAU');
        } else if (bx.includes('phú quốc') || bx.includes('phu quoc') || bx === 'pq') {
          exactCongTys.add('CÔNG TY CỔ PHẦN NAM THẮNG PHÚ QUỐC');
        } else if (bx.includes('bạc liêu') || bx.includes('bac lieu') || bx.includes('sóc trăng') || bx.includes('hậu giang') || bx === 'bl') {
          exactCongTys.add('CÔNG TY CỔ PHẦN NAM THẮNG BẠC LIÊU');
        } else if (bx.includes('vĩnh long') || bx.includes('vinh long') || bx.includes('cần thơ') || bx.includes('can tho') || bx === 'vl' || bx === 'ct') {
          exactCongTys.add('CÔNG TY CỔ PHẦN NAM THẮNG VĨNH LONG');
        }
      }

      const ctyArr = Array.from(exactCongTys);
      if (ctyArr.length > 0) {
        const ctyParams = ctyArr.map((val, idx) => {
          delReq.input(`delCty_${idx}`, sql.NVarChar(255), val);
          return `@delCty_${idx}`;
        });
        delFilterCond = ` AND congTy IN (${ctyParams.join(', ')})`;
      } else {
        const bxParams = cleanTargetBaiXes.map((val, idx) => {
          delReq.input(`delBx_${idx}`, sql.NVarChar(150), val);
          return `@delBx_${idx}`;
        });
        delFilterCond = ` AND baiXe IN (${bxParams.join(', ')})`;
      }
    }
    const delSql = `
      DELETE FROM [data-checker].[dbo].[duLieuDoanhThu]
      WHERE thoiGianTao = @ngayDate${delFilterCond}
    `;
    if (filteredRows.length === 0) {
      await delReq.query(delSql);
      invalidateCheckerCache();
      return { success: true, count: 0 };
    }

    // 3. Chuẩn bị danh sách bản ghi đích
    const mappedRows = filteredRows.map((r: any) => ({
      maDuLieuDoanhThu: crypto.randomUUID(),
      thoiGianTao: ngayDoiSoat,
      bienKiemSoat: r.bienSo || '',
      maNhanVien: normalizeDriverCode(r.maTaiXe),
      congTy: (() => {
        const raw = String(r.tenCongTy || '').trim();
        const up = raw.toUpperCase();
        if ((up.startsWith('CN_') || up.startsWith('CN-') || up.startsWith('CN ') || up.startsWith('CHI NHÁNH')) && up.includes('RẠCH GIÁ')) {
          return 'CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ';
        }
        return up;
      })(),
      hoTen: normalizeDriverDisplayText(r.hoTenMaNhanVien || ''),
      doanhThu: Number(r.doanhThuThucTe || 0),
      soCuoc: Number(r.tongCuocXe || 0),
      kmVanDoanh: Number(r.tongKmVanDoanh || 0),
      kmCoKhach: Number(r.kmCoKhach || 0),
      truTien: Number(r.tongKhoanTru || 0),
      phuThu: Number(r.tongKhoanTruyThu || 0),
      ghiChu: r.ghiChu || '',
      kmRong: Number(r.kmRong || 0),
      tienPhaiThu: Number(r.tongTienThucThu || 0),
      soTai: r.soHieu || '',
      soCuocXeHuy: Number(r.soCuocHuy || 0),
      soCuocHopDong: Number(r.soCuocHopDong || 0),
      soCuocGsm: Number(r.soCuocGsm || 0),
      loaiHinhHopTac: r.loaiHinhHopTac || 'Xe Công ty',
      truTour: Number(r.truChenhLechHopDong || 0),
      truCupCo: Number(r.truCupCo || 0),
      truAppKhachHang: Number(r.truAppKhachHang || 0),
      truyThuKm: Number(r.truyThuKmHopDong || 0),
      truyThuGsm: Number(r.truyThuAppXanhSm || 0),
      truyThuAppKhachHang: Number(r.truyThuAppKhachHang || 0),
      veViGsm: Number(r.tienVeViTipGsmApDung || 0),
      truCuocXeQua5Gio: Number(r.truCuocQua5h || 0),
      truKmGsm: Number(r.truKhuyenMaiGsm || 0),
      truKmAppKhachHang: Number(r.truKhuyenMaiAppKhach || 0),
      truKhac: Number(r.truKhac || 0),
      truyThuThucThu: Number(r.truyThuThucThu || 0),
      truyThuGioCho: Number(r.truyThuGioCho || 0),
      truyThuKhac: Number(r.truyThuKhac || 0),
      baiXe: r.baiXe || '',
      truChenhLechGsm: Number(r.truAppXanhSm || 0),
      hinhThucKinhDoanh: r.hinhThucKinhDoanh || 'Taxi điện',
      traTruocTraSau: Number(r.truTraTruocTraSau || 0),
      truyThuVnpay: Number(r.truyThuAppVnpay || 0),
      truVnpay: Number(r.truAppVnpay || 0),
      veViVnpay: Number(r.veViVnpay || 0),
      soCuocAppKhachHang: Number(r.soCuocAppKhach || 0),
      hinhThucLuong: r.hinhThucLuong || 'Lương ngày',
      soCho: r.soCho ? (String(r.soCho).includes('chỗ') ? String(r.soCho) : `${r.soCho} chỗ`) : '5 chỗ',
      loaiChecker: r.loaiHinhChecker || 'CHECKER',
      trangThaiLenXuongCa: r.trangThaiCa || 'Lên ca',
      soTienSky: Number(r.tongTienDongHoTho || 0),
      lyDoXuongCa: r.lyDoXuongCa || '',
      httn: Number(r.hoTroTaiNan || 0),
      kdtt: Number(r.kdTiepThi || 0),
      ruaXe: Number(r.ruaXe || 0),
      tienXang: Number(r.tienXang || 0),
    }));

    // 4. Delta / Diff-Sync: đọc bản ghi hiện có bằng NOLOCK, chỉ xóa/chèn các bản ghi thực sự thay đổi (tránh 100% page-split UUID khi chốt lại)
    const dtKey = (r: any) => `${r.congTy || ''}|${r.soTai || ''}|${r.bienKiemSoat || ''}|${r.maNhanVien || ''}|${r.loaiChecker || ''}`;
    const dtSig = (r: any) =>
      `${r.hoTen || ''}|${Math.round(Number(r.doanhThu || 0))}|${Number(r.soCuoc || 0)}|${Number(r.kmCoKhach || 0).toFixed(2)}|${Math.round(Number(r.truTien || 0))}|${Math.round(Number(r.phuThu || 0))}|${r.ghiChu || ''}|${Math.round(Number(r.tienPhaiThu || 0))}|${r.baiXe || ''}|${Math.round(Number(r.veViGsm || 0))}|${Math.round(Number(r.traTruocTraSau || 0))}|${r.trangThaiLenXuongCa || ''}|${Math.round(Number(r.soTienSky || 0))}|${Math.round(Number(r.tienXang || 0))}|${Math.round(Number(r.truKhac || 0))}|${Math.round(Number(r.truyThuKhac || 0))}`;

    const exRes = await delReq.query(`
      SELECT maDuLieuDoanhThu, congTy, soTai, bienKiemSoat, maNhanVien, loaiChecker, hoTen,
             doanhThu, soCuoc, kmCoKhach, truTien, phuThu, ghiChu, tienPhaiThu, baiXe,
             veViGsm, traTruocTraSau, trangThaiLenXuongCa, soTienSky, tienXang, truKhac, truyThuKhac
      FROM [data-checker].[dbo].[duLieuDoanhThu] WITH (NOLOCK)
      WHERE thoiGianTao = @ngayDate${delFilterCond}
    `);

    const exMap = new Map<string, { pk: string; sig: string }>();
    const delPks: string[] = [];
    for (const er of exRes.recordset || []) {
      const k = dtKey(er);
      if (exMap.has(k)) {
        delPks.push(String(er.maDuLieuDoanhThu));
      } else {
        exMap.set(k, { pk: String(er.maDuLieuDoanhThu), sig: dtSig(er) });
      }
    }

    const rowsToInsert: typeof mappedRows = [];
    const seenKeys = new Set<string>();
    for (const nr of mappedRows) {
      const k = dtKey(nr);
      if (seenKeys.has(k)) {
        rowsToInsert.push(nr);
        continue;
      }
      seenKeys.add(k);
      const ex = exMap.get(k);
      if (!ex) {
        rowsToInsert.push(nr);
      } else {
        exMap.delete(k);
        if (ex.sig !== dtSig(nr)) {
          delPks.push(ex.pk);
          rowsToInsert.push(nr);
        }
      }
    }
    for (const leftover of exMap.values()) {
      delPks.push(leftover.pk);
    }

    if (delPks.length === 0 && rowsToInsert.length === 0) {
      invalidateCheckerCache();
      return { success: true, count: filteredRows.length };
    }

    const writeReq = pool.request();
    if (delPks.length > 0) writeReq.input('delPksJson', sql.NVarChar(sql.MAX), JSON.stringify(delPks));
    if (rowsToInsert.length > 0) writeReq.input('jsonPayload', sql.NVarChar(sql.MAX), JSON.stringify(rowsToInsert));

    await writeReq.query(`
      SET NOCOUNT ON;
      ${delPks.length > 0 ? `DELETE d FROM [data-checker].[dbo].[duLieuDoanhThu] d INNER JOIN OPENJSON(@delPksJson) j ON d.maDuLieuDoanhThu = j.[value];` : ''}
      ${rowsToInsert.length > 0 ? `
      INSERT INTO [data-checker].[dbo].[duLieuDoanhThu] (
        maDuLieuDoanhThu, thoiGianTao, bienKiemSoat, maNhanVien, congTy,
        hoTen, doanhThu, soCuoc, kmVanDoanh, kmCoKhach,
        truTien, phuThu, ghiChu, kmRong, tienPhaiThu,
        soTai, soCuocXeHuy, soCuocHopDong, soCuocGsm, loaiHinhHopTac,
        truTour, truCupCo, truAppKhachHang, truyThuKm, truyThuGsm,
        truyThuAppKhachHang, veViGsm, truCuocXeQua5Gio, truKmGsm, truKmAppKhachHang,
        truKhac, truyThuThucThu, truyThuGioCho, truyThuKhac, baiXe,
        truChenhLechGsm, hinhThucKinhDoanh, traTruocTraSau, truyThuVnpay, truVnpay,
        veViVnpay, soCuocAppKhachHang, hinhThucLuong, soCho, loaiChecker,
        trangThaiLenXuongCa, soTienSky, lyDoXuongCa, ngayNhap, httn,
        kdtt, ruaXe, tienXang
      )
      SELECT 
        j.maDuLieuDoanhThu, j.thoiGianTao, j.bienKiemSoat, j.maNhanVien, j.congTy,
        j.hoTen, j.doanhThu, j.soCuoc, j.kmVanDoanh, j.kmCoKhach,
        j.truTien, j.phuThu, j.ghiChu, j.kmRong, j.tienPhaiThu,
        j.soTai, j.soCuocXeHuy, j.soCuocHopDong, j.soCuocGsm, j.loaiHinhHopTac,
        j.truTour, j.truCupCo, j.truAppKhachHang, j.truyThuKm, j.truyThuGsm,
        j.truyThuAppKhachHang, j.veViGsm, j.truCuocXeQua5Gio, j.truKmGsm, j.truKmAppKhachHang,
        j.truKhac, j.truyThuThucThu, j.truyThuGioCho, j.truyThuKhac, j.baiXe,
        j.truChenhLechGsm, j.hinhThucKinhDoanh, j.traTruocTraSau, j.truyThuVnpay, j.truVnpay,
        j.veViVnpay, j.soCuocAppKhachHang, j.hinhThucLuong, j.soCho, j.loaiChecker,
        j.trangThaiLenXuongCa, j.soTienSky, j.lyDoXuongCa, GETDATE(), j.httn,
        j.kdtt, j.ruaXe, j.tienXang
      FROM OPENJSON(@jsonPayload)
      WITH (
        maDuLieuDoanhThu NVARCHAR(100),
        thoiGianTao DATE,
        bienKiemSoat NVARCHAR(50),
        maNhanVien NVARCHAR(50),
        congTy NVARCHAR(255),
        hoTen NVARCHAR(255),
        doanhThu DECIMAL(18, 2),
        soCuoc INT,
        kmVanDoanh DECIMAL(10, 2),
        kmCoKhach DECIMAL(10, 2),
        truTien DECIMAL(18, 2),
        phuThu DECIMAL(18, 2),
        ghiChu NVARCHAR(500),
        kmRong DECIMAL(10, 2),
        tienPhaiThu DECIMAL(18, 2),
        soTai NVARCHAR(50),
        soCuocXeHuy INT,
        soCuocHopDong INT,
        soCuocGsm INT,
        loaiHinhHopTac NVARCHAR(100),
        truTour DECIMAL(18, 2),
        truCupCo DECIMAL(18, 2),
        truAppKhachHang DECIMAL(18, 2),
        truyThuKm DECIMAL(18, 2),
        truyThuGsm DECIMAL(18, 2),
        truyThuAppKhachHang DECIMAL(18, 2),
        veViGsm DECIMAL(18, 2),
        truCuocXeQua5Gio DECIMAL(18, 2),
        truKmGsm DECIMAL(18, 2),
        truKmAppKhachHang DECIMAL(18, 2),
        truKhac DECIMAL(18, 2),
        truyThuThucThu DECIMAL(18, 2),
        truyThuGioCho DECIMAL(18, 2),
        truyThuKhac DECIMAL(18, 2),
        baiXe NVARCHAR(100),
        truChenhLechGsm DECIMAL(18, 2),
        hinhThucKinhDoanh NVARCHAR(100),
        traTruocTraSau DECIMAL(18, 2),
        truyThuVnpay DECIMAL(18, 2),
        truVnpay DECIMAL(18, 2),
        veViVnpay DECIMAL(18, 2),
        soCuocAppKhachHang INT,
        hinhThucLuong NVARCHAR(100),
        soCho NVARCHAR(50),
        loaiChecker NVARCHAR(50),
        trangThaiLenXuongCa NVARCHAR(50),
        soTienSky DECIMAL(18, 2),
        lyDoXuongCa NVARCHAR(500),
        httn DECIMAL(18, 2),
        kdtt DECIMAL(18, 2),
        ruaXe DECIMAL(18, 2),
        tienXang DECIMAL(18, 2)
      ) j;` : ''}
    `);

    invalidateCheckerCache();
    return { success: true, count: filteredRows.length };
  } catch (err: any) {
    console.error('Lỗi trong dongBoDuLieuDoanhThuDataChecker:', err);
    return { success: false, count: 0, error: err?.message || String(err) };
  }
}
