import sql from 'mssql';
import { dongBoDuLieuDoanhThuDataChecker, getKhongCheckerSet } from './tongHopDoanhThuService';
import {
  normalizeDriverCode,
  normalizeDriverDisplayText,
  sqlNormalizeDriverCode,
  sqlAltDriverCodeForJoin,
} from './driverCodeNormalizer';
import { getVehicleHtkdFallbackLookup } from './vehicleHtkdFallback';
import { isStrictSecondCkMatchShift } from './ckDhMatchSql';

export interface ChotDoanhThuDataCheckerResult {
  success: boolean;
  targetBaiXes?: string[] | null;
  counts: {
    tongHopCuocXeDongHo: number;
    xanhSM: number;
    hopDong: number;
    appKhachHang: number;
    appVNPAY: number;
    duLieuDoanhThu: number;
  };
  durationMs: number;
  error?: string;
}

interface ActiveShiftRow {
  soTai: string;
  cleanSoTai: string;
  bienKiemSoat: string;
  cleanBks: string;
  thoiGianBatDau: number;
  thoiGianKetThuc: number | null;
  maTaiXe: string | null;
  hoTenTaiXe: string | null;
  loaiHinhHopTac: string | null;
  hinhThucKinhDoanh: string | null;
  trangThaiCa: string | null;
  khuVuc: string | null;
}

function cleanBksStr(val: any): string {
  return String(val || '')
    .trim()
    .replace(/[-.\s]/g, '')
    .toUpperCase();
}

function cleanSoTaiStr(val: any): string {
  return String(val || '')
    .trim()
    .toUpperCase()
    .replace(/^CM/, '');
}

function toMs(d: any): number | null {
  if (!d) return null;
  if (d instanceof Date) {
    const t = d.getTime();
    return Number.isNaN(t) ? null : t;
  }
  const parsed = new Date(d);
  const t = parsed.getTime();
  return Number.isNaN(t) ? null : t;
}

function toLocalSqlIso(d: any): string | null {
  if (!d) return null;
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
}

function formatVnDate(d: any): string | null {
  if (!d) return null;
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}/${dt.getFullYear()}`;
}

function formatVnTime(d: any): string | null {
  if (!d) return null;
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
}

function resolveBaiXeFromKhuVucOrSoHieu(
  khuVucRaw: string | null | undefined,
  soHieuRaw: string | null | undefined,
  preferSoHieuFirst: boolean,
  defaultBaiXe: string
): string {
  const sh = String(soHieuRaw || '').trim().toUpperCase();
  const kv = String(khuVucRaw || '').trim();
  const kvLower = kv.toLowerCase();

  const fromSoHieu = (): string | null => {
    if (sh.startsWith('CM')) return 'Cà Mau';
    if (sh.startsWith('RG') || sh.startsWith('KG') || sh.startsWith('TH')) return 'Kiên Giang Rạch Giá';
    if (sh.startsWith('AG')) return 'An Giang';
    if (sh.startsWith('PQ')) return 'Phú Quốc';
    if (sh.startsWith('BL')) return 'Bạc Liêu';
    if (sh.startsWith('CT')) return 'Cần Thơ';
    if (sh.startsWith('VL')) return 'Vĩnh Long';
    if (sh.startsWith('ST')) return 'Sóc Trăng';
    if (sh.startsWith('HG')) return 'Hậu Giang';
    return null;
  };

  const fromKhuVuc = (): string | null => {
    if (!kv) return null;
    if (kvLower.includes('cà mau')) return 'Cà Mau';
    if (kvLower.includes('hà tiên')) return 'Kiên Giang Hà Tiên';
    if (kvLower.includes('rạch giá')) return 'Kiên Giang Rạch Giá';
    if (kvLower.includes('phú quốc')) return 'Phú Quốc';
    if (kvLower.includes('bạc liêu')) return 'Bạc Liêu';
    if (kvLower.includes('sóc trăng')) return 'Sóc Trăng';
    if (kvLower.includes('hậu giang')) return 'Hậu Giang';
    if (kvLower.includes('vĩnh long')) return 'Vĩnh Long';
    if (kvLower.includes('cần thơ')) return 'Cần Thơ';
    if (kvLower.includes('an giang')) return 'An Giang';
    return kv;
  };

  if (preferSoHieuFirst) {
    return fromSoHieu() || fromKhuVuc() || defaultBaiXe;
  }
  return fromKhuVuc() || fromSoHieu() || defaultBaiXe;
}

function matchesTargetBaiXes(baiXe: string, cleanTargetBaiXes: string[]): boolean {
  if (cleanTargetBaiXes.length === 0) return true;
  const bLower = String(baiXe || '').toLowerCase();
  return cleanTargetBaiXes.some((bx) => {
    const lower = bx.toLowerCase();
    if (bLower.includes(lower)) return true;
    if (lower.includes('cà mau') || lower.includes('ca mau') || lower === 'cm') {
      return bLower === 'cà mau' || bLower.includes('cà mau');
    }
    if (lower.includes('an giang') || lower === 'ag') {
      return bLower.includes('an giang');
    }
    if (
      lower.includes('rạch giá') ||
      lower.includes('rach gia') ||
      lower.includes('kiên giang') ||
      lower === 'rg' ||
      lower === 'kg' ||
      lower === 'th'
    ) {
      return bLower.includes('rạch giá') || bLower.includes('hà tiên');
    }
    if (
      lower.includes('bạc liêu') ||
      lower.includes('bac lieu') ||
      lower.includes('sóc trăng') ||
      lower.includes('hậu giang') ||
      lower === 'bl'
    ) {
      return bLower.includes('bạc liêu') || bLower.includes('sóc trăng') || bLower.includes('hậu giang');
    }
    if (lower.includes('vĩnh long') || lower.includes('vinh long') || lower === 'vl') {
      return bLower.includes('vĩnh long');
    }
    if (lower.includes('cần thơ') || lower.includes('can tho') || lower === 'ct') {
      return bLower.includes('cần thơ');
    }
    if (lower.includes('phú quốc') || lower.includes('phu quoc') || lower === 'pq') {
      return bLower.includes('phú quốc');
    }
    return false;
  });
}

function isChienLuocPqTrip(loaiHopDong: any, soHieuDh: any, soTaiHd: any, khuVucHd: any): boolean {
  const loai = String(loaiHopDong || '').toLowerCase();
  if (!loai.includes('chiến lược') && !loai.includes('chien luoc')) return false;
  const sh = String(soHieuDh || '').toUpperCase();
  const st = String(soTaiHd || '').toUpperCase();
  const kv = String(khuVucHd || '').toLowerCase();
  return sh.startsWith('PQ') || st.startsWith('PQ') || kv.includes('phú quốc') || kv.includes('phu quoc');
}

export interface PrefetchedDataCheckerShiftInputs {
  shiftsRes: sql.IResult<any>;
  kcSet: Awaited<ReturnType<typeof getKhongCheckerSet>>;
  dhRes: sql.IResult<any>;
  xsmRes: sql.IResult<any>;
  hdRes: sql.IResult<any>;
  appRes: sql.IResult<any>;
  vnpRes: sql.IResult<any>;
  ckRes: sql.IResult<any>;
}

export async function prefetchDataCheckerShiftInputs(
  pool: sql.ConnectionPool,
  ngayDoiSoat: string,
  targetBaiXes?: string[] | null
): Promise<PrefetchedDataCheckerShiftInputs> {
  const startWindowDate = new Date(`${ngayDoiSoat} 05:00:00`);
  const nextDate = new Date(new Date(ngayDoiSoat).getTime() + 24 * 60 * 60 * 1000)
    .toISOString()
    .split('T')[0];
  const endWindowDate = new Date(`${nextDate} 05:00:00`);
  const cleanTargetBaiXes = (targetBaiXes || []).map((b) => b.trim()).filter(Boolean);

  const makeShiftReq = () =>
    pool
      .request()
      .input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat)
      .input('startWindow', sql.DateTime, startWindowDate)
      .input('endWindow', sql.DateTime, endWindowDate);

  const bxJoined = cleanTargetBaiXes.join(' | ').toLowerCase();
  let dhPrefixSql = '';
  if (cleanTargetBaiXes.length > 0) {
    const hasAg = bxJoined.includes('an giang') || bxJoined === 'ag';
    const hasRg = bxJoined.includes('rạch giá') || bxJoined.includes('rach gia') || bxJoined.includes('kiên giang') || bxJoined.includes('hà tiên');
    const hasCm = bxJoined.includes('cà mau') || bxJoined.includes('ca mau');
    const hasPq = bxJoined.includes('phú quốc') || bxJoined.includes('phu quoc');
    const hasBl = bxJoined.includes('bạc liêu') || bxJoined.includes('bac lieu') || bxJoined.includes('sóc trăng') || bxJoined.includes('hậu giang');
    const hasVl = bxJoined.includes('vĩnh long') || bxJoined.includes('vinh long') || bxJoined.includes('cần thơ') || bxJoined.includes('can tho');
    const matchedCount = [hasAg, hasRg, hasCm, hasPq, hasBl, hasVl].filter(Boolean).length;
    if (matchedCount === 1) {
      if (hasAg) dhPrefixSql = `AND (soHieu IS NULL OR soHieu = '' OR soHieu LIKE 'AG%')`;
      else if (hasRg) dhPrefixSql = `AND (soHieu IS NULL OR soHieu = '' OR soHieu LIKE 'RG%' OR soHieu LIKE 'KG%' OR soHieu LIKE 'TH%')`;
      else if (hasCm) dhPrefixSql = `AND (soHieu IS NULL OR soHieu = '' OR soHieu LIKE 'CM%' OR soHieu NOT LIKE '[A-Z]%')`;
      else if (hasPq) dhPrefixSql = `AND (soHieu IS NULL OR soHieu = '' OR soHieu LIKE 'PQ%')`;
      else if (hasBl) dhPrefixSql = `AND (soHieu IS NULL OR soHieu = '' OR soHieu LIKE 'BL%' OR soHieu LIKE 'ST%' OR soHieu LIKE 'HG%')`;
      else if (hasVl) dhPrefixSql = `AND (soHieu IS NULL OR soHieu = '' OR soHieu LIKE 'VL%' OR soHieu LIKE 'CT%')`;
    }
  }
  const dhPrefixAlias = dhPrefixSql.replace(/\bsoHieu\b/g, 'dh.soHieu');
  const ckPrefixAlias = dhPrefixSql.replace(/\bsoHieu\b/g, 'c.soHieu');
  const xsmPrefixAlias = dhPrefixSql.replace(/\bsoHieu\b/g, 'x.soTai');
  const hdPrefixAlias = dhPrefixSql.replace(/\bsoHieu\b/g, 'hd.soTai');

  const dhCols = `
    dh.id, dh.soHieu, dh.bienSo, dh.batDau, dh.ketThuc, dh.ckBatDau, dh.ckKetThuc,
    dh.kmCoKhach, dh.kmRong, dh.tongKm, dh.thucThu, dh.lyDoTruCuoc,
    dh.diemDau, dh.diemCuoi, dh.isManualDriver, dh.hoTenTaiXe, dh.maTaiXe,
    dh.idXanhSm, dh.orderIdXanhSm, dh.maHopDong, dh.idCuocVnpay, dh.maCuocVnpay,
    dh.idCuocApp, dh.maCuocApp, dh.loaiCuoc, dh.thanhTien, dh.giaHopDong,
    dh.isTruCuoc, dh.isQua5h, dh.caDoiSoat, dh.ngayGoc,
    dh.kmVuot, dh.tienTruyThuKm, dh.thoiGianCho, dh.phutChoVuot, dh.tienTruyThuGioCho,
    dh.tienTruyThuChenhLech, dh.doanhThuThucTe, dh.tongTruyThu
  `;
  const xsmCols = `
    x.id, x.cuocDongHoId, x.orderId, x.maCuocGsm, x.customerPhoneNumber, x.distance, x.kmGsm,
    x.driverPhoneNumber, x.soTai, x.driverVehiclePlate, x.bienKiemSoat,
    x.totalFeeDisplay, x.giaGsm, x.totalPayDisplay, x.veViGsm, x.orderTime, x.thoiGianCuoc, x.completedTime,
    x.pickUpAddress, x.dropOffAddress, x.paymentMethod, x.isHuy, x.khuVuc, x.status,
    x.chenhLechChoPhep, x.giaDongHo, x.kmThucTe, x.chenhLechKm, x.isVuotNguongKm,
    x.doanhThuThucTe, x.discount, x.tipAmount, x.tienVeViGsmApDung,
    x.caDoiSoat, x.ngayGoc, x.isQua5h
  `;
  const hdCols = `
    hd.id, hd.maHopDong, hd.cuocDongHoId, hd.thoiGianBatDau, hd.soTai, hd.bienKiemSoat,
    hd.diemDon, hd.diemTra, hd.kmQuyDinh, hd.gioChoQuyDinh, hd.giaHopDong,
    hd.soCho, hd.chieuDi, hd.loaiHopDong, hd.isHuy, hd.khuVuc, hd.tienKhuyenMai,
    hd.ghiChu, hd.khachDoiTuong,
    hd.caDoiSoat, hd.ngayGoc, hd.isQua5h
  `;
  const appCols = `
    a.id, a.cuocDongHoId, a.maCuocApp, a.dienThoaiKh, a.hoTenKh, a.trangThai, a.loaiDichVu,
    a.diaDiem, a.diaDiemDon, a.diaDiemTra, a.thoiGianLenXe, a.thoiGianXuongXe,
    a.kmApp, a.dienThoaiTaiXe, a.soTai, a.bienKiemSoat, a.giaApp, a.thoiGianDatXe, a.isHuy,
    a.chenhLechChoPhep, a.giaDongHo, a.kmThucTe, a.chenhLechKm, a.isVuotNguongKm,
    a.doanhThuThucTe, a.tienKhuyenMai, a.caDoiSoat, a.ngayGoc, a.isQua5h
  `;
  const vnpCols = `
    v.id, v.cuocDongHoId, v.maGiaoDich, v.idHeThong, v.idDoiTac, v.idCongTy,
    v.dienThoaiKh, v.tenKhachHang, v.hinhThucThanhToan, v.trangThaiThanhToan,
    v.maLaiXe, v.trangThaiChuyenDi, v.diemDon, v.diemTra, v.dichVu,
    v.kmVnpay, v.dienThoaiLaiXe, v.soTai, v.bienKiemSoat, v.veViVnpay, v.doanhThuVnpay,
    v.thoiGianPhatSinh, v.thoiGianGiaoDich, v.isHuy, v.chenhLechChoPhep,
    v.giaDongHo, v.kmThucTe, v.chenhLechKm, v.isVuotNguongKm, v.doanhThuThucTe,
    v.caDoiSoat, v.ngayGoc, v.isQua5h
  `;

  const [shiftsRes, kcSet, dhRes, xsmRes, hdRes, appRes, vnpRes, ckRes] = await Promise.all([
    makeShiftReq().query(`
      ;WITH OrderedNhatKyCaXe AS (
        SELECT 
          nk.id,
          nk.phuongTienId,
          nk.hopDongPhuongTienId,
          nk.taiXeId,
          nk.maTaiXe,
          nk.thoiGianBatDau,
          nk.loaiHinhHopTac,
          nk.hinhThucKinhDoanh,
          nk.loaiHoatDongMa,
          nk.loaiHoatDong,
          nk.trangThai,
          nk.khuVuc,
          COALESCE(
            nk.thoiGianKetThuc,
            LEAD(nk.thoiGianBatDau) OVER (PARTITION BY nk.phuongTienId ORDER BY nk.id ASC)
          ) AS thoiGianKetThucEffective
        FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK)
        WHERE nk.ngayXoa IS NULL
          AND nk.thoiGianBatDau <= @endWindow
          AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc >= @startWindow)
      )
      SELECT 
        lc.soTai,
        lc.bienKiemSoat,
        lc.thoiGianLenCa AS thoiGianBatDau,
        lc.thoiGianTraCa AS thoiGianKetThuc,
        ${sqlNormalizeDriverCode('lc.maTaiXe')} AS maTaiXe,
        lc.hoTenTaiXe,
        lc.loaiHinhHopTac,
        lc.hinhThucKinhDoanh,
        lc.trangThaiCa,
        lc.khuVuc
      FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
      WHERE (lc.trangThaiCa IS NULL OR lc.trangThaiCa NOT LIKE N'%xuống%')
        AND (lc.thoiGianLenCa IS NULL OR lc.thoiGianLenCa <= @endWindow)
        AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa >= @startWindow)
      UNION ALL
      SELECT 
        COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) AS soTai,
        pt.bienKiemSoat,
        nk.thoiGianBatDau,
        nk.thoiGianKetThucEffective AS thoiGianKetThuc,
        ${sqlNormalizeDriverCode('nk.maTaiXe')} AS maTaiXe,
        COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen, N'TÀI XẾ ' + ISNULL(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai), '')) AS hoTenTaiXe,
        nk.loaiHinhHopTac,
        nk.hinhThucKinhDoanh,
        CASE 
          WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.trangThai LIKE N'%xuống%' THEN N'Xuống ca'
          ELSE N'Lên ca'
        END AS trangThaiCa,
        nk.khuVuc
      FROM OrderedNhatKyCaXe nk
      LEFT JOIN [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK) ON nk.phuongTienId = pt.id
      LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
      LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv WITH (NOLOCK)
        ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
      LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt WITH (NOLOCK)
        ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
        AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
      LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt WITH (NOLOCK) ON nk.taiXeId = dt.id
      WHERE (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)
        AND nk.thoiGianBatDau <= @endWindow
        AND (nk.thoiGianKetThucEffective IS NULL OR nk.thoiGianKetThucEffective >= @startWindow);
    `),
    getKhongCheckerSet(pool, null),
    makeShiftReq().query(`
      SELECT ${dhCols}
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
      WHERE dh.caDoiSoat = @ngayDoiSoat
        AND NOT (ISNULL(dh.isQua5h, 0) = 1 AND dh.ngayGoc = @ngayDoiSoat AND dh.caDoiSoat <> @ngayDoiSoat)
        ${dhPrefixAlias}
      UNION ALL
      SELECT ${dhCols}
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
      WHERE dh.caDoiSoat IS NULL AND ISNULL(dh.isQua5h, 0) = 0
        AND dh.batDau >= @startWindow AND dh.batDau < @endWindow
        ${dhPrefixAlias};
    `),
    makeShiftReq().query(`
      SELECT ${xsmCols}
      FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
      WHERE x.caDoiSoat = @ngayDoiSoat
        ${xsmPrefixAlias}
      UNION ALL
      SELECT ${xsmCols}
      FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
      WHERE x.caDoiSoat IS NULL AND COALESCE(x.orderTime, x.thoiGianCuoc) >= @startWindow AND COALESCE(x.orderTime, x.thoiGianCuoc) < @endWindow
        ${xsmPrefixAlias};
    `),
    makeShiftReq().query(`
      SELECT ${hdCols}
      FROM [checker-namthang].[dbo].[duLieuHopDongTour] hd WITH (NOLOCK)
      WHERE hd.caDoiSoat = @ngayDoiSoat
        ${hdPrefixAlias}
      UNION ALL
      SELECT ${hdCols}
      FROM [checker-namthang].[dbo].[duLieuHopDongTour] hd WITH (NOLOCK)
      WHERE hd.caDoiSoat IS NULL AND hd.thoiGianBatDau >= @startWindow AND hd.thoiGianBatDau < @endWindow
        ${hdPrefixAlias};
    `),
    makeShiftReq().query(`
      SELECT ${appCols}
      FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK)
      WHERE a.caDoiSoat = @ngayDoiSoat
      UNION ALL
      SELECT ${appCols}
      FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK)
      WHERE a.caDoiSoat IS NULL AND a.thoiGianDatXe >= @startWindow AND a.thoiGianDatXe < @endWindow;
    `),
    makeShiftReq().query(`
      SELECT ${vnpCols}
      FROM [checker-namthang].[dbo].[duLieuCuocVnpay] v WITH (NOLOCK)
      WHERE v.caDoiSoat = @ngayDoiSoat
      UNION ALL
      SELECT ${vnpCols}
      FROM [checker-namthang].[dbo].[duLieuCuocVnpay] v WITH (NOLOCK)
      WHERE v.caDoiSoat IS NULL AND COALESCE(v.thoiGianPhatSinh, v.thoiGianGiaoDich) >= @startWindow AND COALESCE(v.thoiGianPhatSinh, v.thoiGianGiaoDich) < @endWindow;
    `),
    pool
      .request()
      .input('ngayDoiSoatDate', sql.Date, ngayDoiSoat)
      .query(`
        SELECT c.id, c.soHieu, c.bienKiemSoat, c.batDau, c.ketThuc, c.diemDau, c.diemCuoi, c.thanhTien, c.kmCoKhach, c.thucThu, c.thoiGianCho
        FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] c WITH (NOLOCK)
        WHERE c.isLatest = 1 AND c.ngayDoiSoat = @ngayDoiSoatDate
          ${ckPrefixAlias};
      `),
  ]);

  return { shiftsRes, kcSet, dhRes, xsmRes, hdRes, appRes, vnpRes, ckRes };
}

/**
 * Đẩy dữ liệu chốt doanh thu vào 6 bảng của database [data-checker] với kiến trúc
 * truy vấn phẳng chỉ trong ca đối soát + ghép hash-map trên RAM + ghi song song OPENJSON (< 1s).
 */
export async function dongBoChotDoanhThuSangDataChecker(
  pool: sql.ConnectionPool,
  ngayDoiSoat: string,
  nguoiChot: string = 'Admin',
  targetBaiXes?: string[] | null,
  precalculatedRows?: any[] | null,
  prefetchedInputs?: PrefetchedDataCheckerShiftInputs | null
): Promise<ChotDoanhThuDataCheckerResult> {
  const t0 = Date.now();
  const startWindowDate = new Date(`${ngayDoiSoat} 05:00:00`);
  const nextDate = new Date(new Date(ngayDoiSoat).getTime() + 24 * 60 * 60 * 1000)
    .toISOString()
    .split('T')[0];
  const endWindowDate = new Date(`${nextDate} 05:00:00`);
  const cleanTargetBaiXes = (targetBaiXes || []).map((b) => b.trim()).filter(Boolean);

  // Build exact SARGable SQL DELETE filter for [data-checker] using IX_<table>_ngayDoiSoat_baiXe(ngayDoiSoat, baiXe)
  const exactDeleteBaiXes = new Set<string>();
  for (const bx of cleanTargetBaiXes) {
    exactDeleteBaiXes.add(bx);
    const lower = bx.toLowerCase();
    if (lower.includes('cà mau') || lower.includes('ca mau') || lower === 'cm') {
      ['Cà Mau', 'Bãi xe Cà Mau', 'Sông Đốc', 'Năm Căn', 'Cái Nước'].forEach((v) => exactDeleteBaiXes.add(v));
    } else if (lower.includes('an giang') || lower === 'ag') {
      ['An Giang', 'Bãi xe An Giang'].forEach((v) => exactDeleteBaiXes.add(v));
    } else if (lower.includes('rạch giá') || lower.includes('rach gia') || lower.includes('kiên giang') || lower === 'rg' || lower === 'kg' || lower === 'th') {
      ['Kiên Giang Rạch Giá', 'Kiên Giang Hà Tiên', 'Rạch Giá', 'Hà Tiên', 'Kiên Giang', 'Bãi xe Rạch Giá'].forEach((v) => exactDeleteBaiXes.add(v));
    } else if (lower.includes('bạc liêu') || lower.includes('bac lieu') || lower.includes('sóc trăng') || lower.includes('hậu giang') || lower === 'bl') {
      ['Bạc Liêu', 'Sóc Trăng', 'Hậu Giang'].forEach((v) => exactDeleteBaiXes.add(v));
    } else if (lower.includes('vĩnh long') || lower.includes('vinh long') || lower === 'vl' || lower.includes('cần thơ') || lower.includes('can tho') || lower === 'ct') {
      ['Vĩnh Long', 'Cần Thơ'].forEach((v) => exactDeleteBaiXes.add(v));
    } else if (lower.includes('phú quốc') || lower.includes('phu quoc') || lower === 'pq') {
      ['Phú Quốc', 'Bãi xe Phú Quốc'].forEach((v) => exactDeleteBaiXes.add(v));
    }
  }

  const buildDeleteRequest = () => {
    const r = pool.request();
    r.input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat);
    let deleteFilter = '';
    const bxList = Array.from(exactDeleteBaiXes);
    if (bxList.length > 0) {
      const params = bxList.map((val, idx) => {
        r.input(`delBx_${idx}`, sql.NVarChar(100), val);
        return `@delBx_${idx}`;
      });
      deleteFilter = ` AND baiXe IN (${params.join(', ')})`;
    }
    return { req: r, deleteFilter };
  };

  try {
    const [{ shiftsRes, kcSet, dhRes, xsmRes, hdRes, appRes, vnpRes, ckRes }, htkdFallback] =
      await Promise.all([
        prefetchedInputs
          ? Promise.resolve(prefetchedInputs)
          : prefetchDataCheckerShiftInputs(pool, ngayDoiSoat, targetBaiXes),
        getVehicleHtkdFallbackLookup(pool, ngayDoiSoat, endWindowDate),
      ]);

    // 2. Xây dựng các Hash Map trong RAM (O(1) lookup)
    const shiftsBySoTai = new Map<string, ActiveShiftRow[]>();
    const shiftsByBks = new Map<string, ActiveShiftRow[]>();

    for (const r of shiftsRes.recordset || []) {
      const bd = toMs(r.thoiGianBatDau);
      if (bd === null) continue;
      const item: ActiveShiftRow = {
        soTai: String(r.soTai || '').trim(),
        cleanSoTai: cleanSoTaiStr(r.soTai),
        bienKiemSoat: String(r.bienKiemSoat || '').trim(),
        cleanBks: cleanBksStr(r.bienKiemSoat),
        thoiGianBatDau: bd,
        thoiGianKetThuc: toMs(r.thoiGianKetThuc),
        maTaiXe: r.maTaiXe ? normalizeDriverCode(r.maTaiXe) : null,
        hoTenTaiXe: r.hoTenTaiXe ? String(r.hoTenTaiXe).trim().toUpperCase() : null,
        loaiHinhHopTac: r.loaiHinhHopTac ? String(r.loaiHinhHopTac).trim() : null,
        hinhThucKinhDoanh: r.hinhThucKinhDoanh ? String(r.hinhThucKinhDoanh).trim() : null,
        trangThaiCa: r.trangThaiCa ? String(r.trangThaiCa).trim() : null,
        khuVuc: r.khuVuc ? String(r.khuVuc).trim() : null,
      };
      if (item.cleanSoTai) {
        const arr = shiftsBySoTai.get(item.cleanSoTai);
        if (arr) arr.push(item);
        else shiftsBySoTai.set(item.cleanSoTai, [item]);
      }
      if (item.cleanBks) {
        const arr = shiftsByBks.get(item.cleanBks);
        if (arr) arr.push(item);
        else shiftsByBks.set(item.cleanBks, [item]);
      }
    }
    for (const arr of shiftsBySoTai.values()) arr.sort((a, b) => b.thoiGianBatDau - a.thoiGianBatDau);
    for (const arr of shiftsByBks.values()) arr.sort((a, b) => b.thoiGianBatDau - a.thoiGianBatDau);

    const findActiveShift = (soTaiRaw: any, bksRaw: any, timeVal: any): ActiveShiftRow | null => {
      const tMs = toMs(timeVal);
      if (tMs === null) return null;
      const cSt = cleanSoTaiStr(soTaiRaw);
      const cBks = cleanBksStr(bksRaw);
      let best: ActiveShiftRow | null = null;

      if (cSt) {
        const list = shiftsBySoTai.get(cSt);
        if (list) {
          for (const s of list) {
            if (s.thoiGianBatDau <= tMs && (s.thoiGianKetThuc === null || s.thoiGianKetThuc > tMs)) {
              best = s;
              break;
            }
          }
        }
      }
      if (cBks) {
        const list = shiftsByBks.get(cBks);
        if (list) {
          for (const s of list) {
            if (s.thoiGianBatDau <= tMs && (s.thoiGianKetThuc === null || s.thoiGianKetThuc > tMs)) {
              if (!best || s.thoiGianBatDau > best.thoiGianBatDau) {
                best = s;
              }
              break;
            }
          }
        }
      }
      return best;
    };

    const dhRows = dhRes.recordset || [];
    const dhById = new Map<number, any>();
    const dhByMaHd = new Map<string, any>();
    for (const dh of dhRows) {
      dh.cleanSoHieu = cleanSoTaiStr(dh.soHieu);
      dh.cleanBks = cleanBksStr(dh.bienSo);
      dhById.set(Number(dh.id), dh);
      if (dh.maHopDong) {
        const k = String(dh.maHopDong).trim();
        if (k) {
          const prev = dhByMaHd.get(k);
          if (!prev || Number(dh.id) > Number(prev.id)) dhByMaHd.set(k, dh);
        }
      }
    }

    const allXsm = xsmRes.recordset || [];
    const xsmById = new Map<number, any>();
    const xsmByDhId = new Map<number, any>();
    const xsmByOrder = new Map<string, any>();
    for (const x of allXsm) {
      xsmById.set(Number(x.id), x);
      if (x.cuocDongHoId != null) {
        const did = Number(x.cuocDongHoId);
        const prev = xsmByDhId.get(did);
        if (!prev || Number(x.id) > Number(prev.id)) xsmByDhId.set(did, x);
      }
      const ord = String(x.orderId || x.maCuocGsm || '').trim();
      if (ord) xsmByOrder.set(ord, x);
      if (x.maCuocGsm) xsmByOrder.set(String(x.maCuocGsm).trim(), x);
    }

    const allHd = hdRes.recordset || [];
    const hdByDhId = new Map<number, any[]>();
    const hdByMa = new Map<string, any[]>();
    for (const h of allHd) {
      if (h.cuocDongHoId != null) {
        const did = Number(h.cuocDongHoId);
        const arr = hdByDhId.get(did);
        if (arr) arr.push(h);
        else hdByDhId.set(did, [h]);
      }
      if (h.maHopDong) {
        const k = String(h.maHopDong).trim();
        if (k) {
          const arr = hdByMa.get(k);
          if (arr) arr.push(h);
          else hdByMa.set(k, [h]);
        }
      }
    }

    const allApp = appRes.recordset || [];
    const appById = new Map<number, any>();
    const appByDhId = new Map<number, any>();
    const appByMa = new Map<string, any>();
    for (const a of allApp) {
      appById.set(Number(a.id), a);
      if (a.cuocDongHoId != null) {
        const did = Number(a.cuocDongHoId);
        const prev = appByDhId.get(did);
        if (!prev || Number(a.id) > Number(prev.id)) appByDhId.set(did, a);
      }
      if (a.maCuocApp) appByMa.set(String(a.maCuocApp).trim(), a);
    }

    const allVnp = vnpRes.recordset || [];
    const vnpById = new Map<number, any>();
    const vnpByDhId = new Map<number, any>();
    const vnpByMa = new Map<string, any>();
    for (const v of allVnp) {
      vnpById.set(Number(v.id), v);
      if (v.cuocDongHoId != null) {
        const did = Number(v.cuocDongHoId);
        const prev = vnpByDhId.get(did);
        if (!prev || Number(v.id) > Number(prev.id)) vnpByDhId.set(did, v);
      }
      const mgd = String(v.maGiaoDich || v.idHeThong || '').trim();
      if (mgd) vnpByMa.set(mgd, v);
    }

    // Index Cuốc Khách Chốt cho Hợp đồng (lấy điểm đi/đến & giờ thực tế)
    const ckBySoTai = new Map<string, any[]>();
    const ckByBks = new Map<string, any[]>();
    for (const c of ckRes.recordset || []) {
      c._bdMs = toMs(c.batDau);
      c._ktMs = toMs(c.ketThuc);
      c._cleanSoHieu = cleanSoTaiStr(c.soHieu);
      c._cleanBks = cleanBksStr(c.bienKiemSoat);
      if (c._cleanSoHieu) {
        const arr = ckBySoTai.get(c._cleanSoHieu);
        if (arr) arr.push(c);
        else ckBySoTai.set(c._cleanSoHieu, [c]);
      }
      if (c._cleanBks) {
        const arr = ckByBks.get(c._cleanBks);
        if (arr) arr.push(c);
        else ckByBks.set(c._cleanBks, [c]);
      }
    }

    const startMs = startWindowDate.getTime();
    const endMs = endWindowDate.getTime();
    const isInShiftRow = (row: any, timeField: any): boolean => {
      const ca = row.caDoiSoat ? String(row.caDoiSoat).trim() : '';
      const ng = row.ngayGoc ? String(row.ngayGoc).trim() : '';
      const q5 = Boolean(row.isQua5h);
      if (q5 && ng === ngayDoiSoat && ca !== ngayDoiSoat) return false;
      if (ca === ngayDoiSoat) return true;
      if (ng === ngayDoiSoat && q5) return true;
      if (!ca && !q5) {
        const tm = toMs(timeField);
        return tm !== null && tm >= startMs && tm < endMs;
      }
      return false;
    };

    // =========================================================================
    // TABLE 1: tongHopCuocXeDongHo
    // =========================================================================
    const outDh: any[] = [];
    for (const dh of dhRows) {
      const s = findActiveShift(dh.soHieu, dh.bienSo, dh.batDau);
      const soHieuVal = String(dh.soHieu || '').trim() || s?.soTai || '';
      const baiXe = resolveBaiXeFromKhuVucOrSoHieu(s?.khuVuc, dh.soHieu, true, 'Khu vực khác');
      if (!matchesTargetBaiXes(baiXe, cleanTargetBaiXes)) continue;

      const isKc = kcSet.isMatch(dh.bienSo, dh.soHieu, null);
      const isManual = Boolean(dh.isManualDriver);
      const dhHoTen = dh.hoTenTaiXe ? String(dh.hoTenTaiXe).trim().toUpperCase() : '';
      const dhMaTx = dh.maTaiXe ? normalizeDriverCode(dh.maTaiXe) : '';
      const dhHoTenLower = dhHoTen.toLowerCase();

      let hoTen: string;
      if (isManual && dhHoTenLower.includes('xuống')) {
        hoTen = 'Xuống ca';
      } else if (isManual && dhHoTen) {
        hoTen = normalizeDriverDisplayText(dhMaTx && !dhHoTen.includes(dhMaTx) ? `${dhHoTen} - ${dhMaTx}` : dhHoTen);
      } else if (s?.hoTenTaiXe) {
        hoTen = normalizeDriverDisplayText(s.maTaiXe && !s.hoTenTaiXe.includes(s.maTaiXe) ? `${s.hoTenTaiXe} - ${s.maTaiXe}` : s.hoTenTaiXe);
      } else if (dhHoTen) {
        hoTen = normalizeDriverDisplayText(dhMaTx && !dhHoTen.includes(dhMaTx) ? `${dhHoTen} - ${dhMaTx}` : dhHoTen);
      } else {
        hoTen = 'Chưa có lái xe';
      }

      const maNV =
        isManual && dhHoTenLower.includes('xuống')
          ? null
          : isManual && dhHoTen
          ? dhMaTx || null
          : s?.maTaiXe || dhMaTx || null;

      const effDriver = s?.hoTenTaiXe || dhHoTen || '';
      const effDriverLower = effDriver.toLowerCase();
      const sXuong = Boolean(s?.trangThaiCa && s.trangThaiCa.toLowerCase().includes('xuống'));

      let trangThai = 'Không Checker';
      if (isKc) {
        trangThai = 'Không Checker';
      } else if (isManual && dhHoTenLower.includes('xuống')) {
        trangThai = 'Không Checker';
      } else if (isManual && dhHoTen && !dhHoTenLower.includes('xuống') && !dhHoTenLower.includes('không tìm được')) {
        trangThai = 'Checker';
      } else if (effDriver && !effDriverLower.includes('xuống') && !effDriverLower.includes('không tìm được') && !sXuong) {
        trangThai = 'Checker';
      }

      const loaiCuoc =
        dh.idXanhSm != null || dh.orderIdXanhSm != null
          ? 'Xanh SM'
          : dh.maHopDong && String(dh.maHopDong).trim() !== ''
          ? 'Hợp Đồng'
          : dh.idCuocVnpay != null || dh.maCuocVnpay != null
          ? 'VNPAY'
          : dh.idCuocApp != null || dh.maCuocApp != null
          ? 'app khách hàng'
          : 'Cuốc lẻ';

      // Find hd_ref, xsm_ref, vnp_ref, app_ref
      let hdRef: any = null;
      const hdCand1 = hdByDhId.get(Number(dh.id)) || [];
      const hdCand2 = dh.maHopDong ? hdByMa.get(String(dh.maHopDong).trim()) || [] : [];
      for (const h of [...hdCand1, ...hdCand2]) {
        if (!hdRef || Number(h.id) > Number(hdRef.id)) hdRef = h;
      }

      let xsmRef: any = xsmByDhId.get(Number(dh.id)) || null;
      if (dh.idXanhSm != null) {
        const x2 = xsmById.get(Number(dh.idXanhSm));
        if (x2 && (!xsmRef || Number(x2.id) > Number(xsmRef.id))) xsmRef = x2;
      }
      if (dh.orderIdXanhSm) {
        const x3 = xsmByOrder.get(String(dh.orderIdXanhSm).trim());
        if (x3 && (!xsmRef || Number(x3.id) > Number(xsmRef.id))) xsmRef = x3;
      }

      let vnpRef: any = vnpByDhId.get(Number(dh.id)) || null;
      if (dh.idCuocVnpay != null) {
        const v2 = vnpById.get(Number(dh.idCuocVnpay));
        if (v2 && (!vnpRef || Number(v2.id) > Number(vnpRef.id))) vnpRef = v2;
      }
      if (dh.maCuocVnpay) {
        const v3 = vnpByMa.get(String(dh.maCuocVnpay).trim());
        if (v3 && (!vnpRef || Number(v3.id) > Number(vnpRef.id))) vnpRef = v3;
      }

      let appRef: any = appByDhId.get(Number(dh.id)) || null;
      if (dh.idCuocApp != null) {
        const a2 = appById.get(Number(dh.idCuocApp));
        if (a2 && (!appRef || Number(a2.id) > Number(appRef.id))) appRef = a2;
      }
      if (dh.maCuocApp) {
        const a3 = appByMa.get(String(dh.maCuocApp).trim());
        if (a3 && (!appRef || Number(a3.id) > Number(appRef.id))) appRef = a3;
      }

      const rawThanhTien = Number(dh.thanhTien || 0);
      const rawDtThucTe = Number(dh.doanhThuThucTe || 0);
      let thanhTien = 0;
      if (
        isKc ||
        Boolean(dh.isTruCuoc) ||
        (Boolean(dh.isQua5h) && String(dh.caDoiSoat || '') !== ngayDoiSoat) ||
        (isManual && dhHoTenLower.includes('xuống')) ||
        (sXuong && !(isManual && dhHoTen && !dhHoTenLower.includes('xuống'))) ||
        !effDriver ||
        effDriverLower.includes('xuống') ||
        effDriverLower.includes('không tìm được')
      ) {
        thanhTien = 0;
      } else if (dh.idXanhSm != null || xsmRef || dh.idCuocVnpay != null || vnpRef) {
        thanhTien = rawDtThucTe !== 0 ? rawDtThucTe : rawThanhTien;
      } else if (
        dh.maHopDong != null &&
        (Boolean(hdRef?.isHuy) ||
          (Math.round(Number(dh.kmCoKhach || 0)) < 20 &&
            !isChienLuocPqTrip(hdRef?.loaiHopDong, dh.soHieu, hdRef?.soTai, hdRef?.khuVuc)))
      ) {
        if (dh.idCuocApp != null || appRef) {
          const appDt = Number(appRef?.doanhThuThucTe || 0);
          thanhTien = appDt !== 0 ? appDt : rawDtThucTe !== 0 ? rawDtThucTe : rawThanhTien;
        } else {
          thanhTien = rawThanhTien;
        }
      } else if (dh.maHopDong != null) {
        thanhTien = rawDtThucTe !== 0 ? rawDtThucTe : Number(dh.giaHopDong || 0) + Number(dh.tongTruyThu || 0);
      } else {
        thanhTien = rawDtThucTe !== 0 ? rawDtThucTe : rawThanhTien;
      }

      let idCuocXe = String(dh.id);
      if (dh.maHopDong && String(dh.maHopDong).trim()) {
        idCuocXe = String(dh.maHopDong).trim() || hdRef?.maHopDong || String(dh.id);
      } else if (dh.idXanhSm != null || dh.orderIdXanhSm != null) {
        idCuocXe = String(dh.orderIdXanhSm || '').trim() || String(xsmRef?.orderId || xsmRef?.maCuocGsm || '') || String(dh.id);
      } else if (dh.idCuocVnpay != null || dh.maCuocVnpay != null) {
        idCuocXe = String(dh.maCuocVnpay || '').trim() || String(vnpRef?.maGiaoDich || vnpRef?.idHeThong || '') || String(dh.id);
      } else if (dh.idCuocApp != null || dh.maCuocApp != null) {
        idCuocXe = String(dh.maCuocApp || '').trim() || String(appRef?.maCuocApp || '') || String(dh.id);
      }

      const loaiChecker =
        isKc || (isManual && dhHoTenLower.includes('xuống'))
          ? 'Không Checker'
          : (isManual && dhHoTen) || (effDriver && !sXuong)
          ? 'Checker'
          : 'Không Checker';

      const isBiTruTrongCa =
        Boolean(dh.isTruCuoc) ||
        (Boolean(dh.isQua5h) && String(dh.caDoiSoat || '') !== ngayDoiSoat);
      const rawLyDoTru = String(dh.lyDoTruCuoc || '').replace(/\[REF_QUA5H:[^\]]*\]/g, '').trim();
      const lyDoTruOut = isBiTruTrongCa
        ? Boolean(dh.isQua5h) || rawLyDoTru.toLowerCase().includes('quá 5h') || rawLyDoTru.toLowerCase().includes('qua 5h')
          ? 'Cuốc xe quá 5h'
          : rawLyDoTru || 'Cụp cò/Test xe/Lỗi thiết bị/Công vụ'
        : null;
      const kmCkVal = Number(dh.kmCoKhach || 0);
      const kmRongVal = Number(dh.kmRong || 0);
      const tongKmVal =
        dh.tongKm != null && Number(dh.tongKm) > 0
          ? Number(dh.tongKm)
          : Math.round((kmCkVal + kmRongVal) * 100) / 100;

      outDh.push({
        hoTen,
        maNV,
        soHieu: soHieuVal,
        BKS: dh.bienSo || null,
        gioDon: toLocalSqlIso(dh.batDau),
        gioTra: toLocalSqlIso(dh.ketThuc),
        knCK: kmCkVal,
        kmRong: kmRongVal,
        tongKm: tongKmVal,
        giaDongHoGoc: rawThanhTien,
        thucThuLaiXe: dh.thucThu != null && Number(dh.thucThu) > 0 ? Number(dh.thucThu) : null,
        thoiGianCho: Number(dh.thoiGianCho || 0),
        isTruCuoc: isBiTruTrongCa ? 1 : 0,
        lyDoTruCuoc: lyDoTruOut,
        maHopDong: (dh.maHopDong && String(dh.maHopDong).trim()) || hdRef?.maHopDong || null,
        maXanhSm:
          (dh.orderIdXanhSm && String(dh.orderIdXanhSm).trim()) ||
          (xsmRef ? String(xsmRef.orderId || xsmRef.maCuocGsm || '').trim() || null : null),
        maAppKh:
          (dh.maCuocApp && String(dh.maCuocApp).trim()) ||
          (appRef?.maCuocApp ? String(appRef.maCuocApp).trim() : null),
        maVnpay:
          (dh.maCuocVnpay && String(dh.maCuocVnpay).trim()) ||
          (vnpRef ? String(vnpRef.maGiaoDich || vnpRef.idHeThong || '').trim() || null : null),
        diemDon: dh.diemDau || null,
        diemTra: dh.diemCuoi || null,
        trangThai,
        loaiCuoc,
        thanhTien,
        idCuocXe,
        loaiHinhHopTac: htkdFallback.resolveLhht(s?.loaiHinhHopTac, dh.soHieu || s?.soTai, dh.bienSo || s?.bienKiemSoat),
        hinhThucKinhDoanh: htkdFallback.resolveHtkd(s?.hinhThucKinhDoanh, dh.soHieu || s?.soTai, dh.bienSo || s?.bienKiemSoat),
        loaiChecker,
        baiXe,
      });
    }

    // =========================================================================
    // TABLE 2: xanhSM
    // =========================================================================
    const outXsm: any[] = [];
    for (const x of allXsm) {
      const ordTime = x.orderTime || x.thoiGianCuoc;
      if (!isInShiftRow(x, ordTime)) continue;

      const dh = x.cuocDongHoId != null ? dhById.get(Number(x.cuocDongHoId)) : null;
      const plate = x.driverVehiclePlate || x.bienKiemSoat;
      const s = findActiveShift(x.soTai, plate, ordTime);
      const soHieuXe = x.soTai || dh?.soHieu || s?.soTai || '';
      const baiXe = resolveBaiXeFromKhuVucOrSoHieu(s?.khuVuc, soHieuXe, false, 'Cà Mau');
      if (!matchesTargetBaiXes(baiXe, cleanTargetBaiXes)) continue;

      const isKc = kcSet.isMatch(plate || dh?.bienSo, x.soTai || dh?.soHieu || s?.soTai, null);
      const isHuy = Boolean(x.isHuy);
      const hasDh = x.cuocDongHoId != null;
      const fee = Number(x.totalFeeDisplay ?? x.giaGsm ?? 0);
      const pay = Number(x.totalPayDisplay ?? x.veViGsm ?? 0);
      const dhTien = Number(dh?.thanhTien || 0);
      const isVuot = Boolean(x.isVuotNguongKm);
      const pm = String(x.paymentMethod || 'cash');

      const dhHoTen = dh?.hoTenTaiXe ? String(dh.hoTenTaiXe).trim().toUpperCase() : '';
      const sXuong = Boolean(s?.trangThaiCa && s.trangThaiCa.toLowerCase().includes('xuống'));
      const loaiChecker =
        isKc
          ? 'Không Checker'
          : (Boolean(dh?.isManualDriver) && dhHoTen) || ((s?.hoTenTaiXe || dhHoTen) && !sXuong)
          ? 'Checker'
          : 'Không Checker';

      outXsm.push({
        orderID: String(x.orderId || x.maCuocGsm || ''),
        sdtKhachHang: x.customerPhoneNumber || null,
        kmTrenApp: Number(x.distance ?? x.kmGsm ?? 0),
        sdtLaiXe: x.driverPhoneNumber || null,
        soHieuXe,
        totalFreeDisplay: fee,
        totalPayDisplay: pay,
        thoiDiemDatXe: toLocalSqlIso(ordTime),
        diemDiTrenApp: x.pickUpAddress || null,
        diemDenTrenApp: x.dropOffAddress || null,
        PaymentMethod: pm,
        ghiChu: isHuy ? 'hủy' : hasDh ? 'đã dò được' : 'chưa dò được',
        diemDiThucTe: dh?.diemDau || null,
        diemDenThucTe: dh?.diemCuoi || null,
        mucChenhLechChoPhep: String(x.chenhLechChoPhep ?? '1.5'),
        giaDongHo: isHuy || !hasDh ? 0 : Number(x.giaDongHo ?? dh?.thanhTien ?? 0),
        KmDongHo: isHuy || !hasDh ? 0 : Number(x.kmThucTe ?? dh?.kmCoKhach ?? 0),
        chenhLechThucTe: isHuy || !hasDh ? 0 : Number(x.chenhLechKm ?? 0),
        trangThaiThu: !isVuot && hasDh ? 'theo app' : 'theo đồng hồ',
        truyThuApp: !isHuy && hasDh && !isVuot && fee > dhTien ? fee - dhTien : 0,
        truApp: !isHuy && hasDh && !isVuot && dhTien > fee ? dhTien - fee : 0,
        thanhTien:
          isHuy || !hasDh
            ? 0
            : Number(x.doanhThuThucTe || 0) !== 0
            ? Number(x.doanhThuThucTe)
            : isVuot
            ? Number(x.giaDongHo ?? dh?.thanhTien ?? 0)
            : fee,
        khuyenMaiApDung: !isHuy && hasDh ? (fee - pay > 0 ? fee - pay : Number(x.discount || 0)) : 0,
        tipApDung: !isHuy && hasDh ? Number(x.tipAmount || 0) : 0,
        tienVeViApDung:
          !isHuy && hasDh
            ? (x.tienVeViGsmApDung != null
                ? Number(x.tienVeViGsmApDung)
                : pm.trim().toLowerCase() !== 'cash'
                ? pay
                : 0) + Number(x.tipAmount || 0)
            : 0,
        depot: x.khuVuc || baiXe || null,
        statusGoc: x.status || (isHuy ? 'Cancelled' : 'COMPLETED'),
        thoiGianHoanThanh: toLocalSqlIso(x.completedTime),
        loaiHinhHopTac: htkdFallback.resolveLhht(s?.loaiHinhHopTac, soHieuXe, plate || dh?.bienSo),
        hinhThucKinhDoanh: htkdFallback.resolveHtkd(s?.hinhThucKinhDoanh, soHieuXe, plate || dh?.bienSo),
        loaiChecker,
        baiXe,
      });
    }

    // =========================================================================
    // TABLE 3: hopDong
    // =========================================================================
    const outHd: any[] = [];
    for (const hd of allHd) {
      if (!isInShiftRow(hd, hd.thoiGianBatDau)) continue;

      let dh: any = hd.cuocDongHoId != null ? dhById.get(Number(hd.cuocDongHoId)) : null;
      if (!dh && hd.maHopDong) {
        dh = dhByMaHd.get(String(hd.maHopDong).trim()) || null;
      }

      const s = findActiveShift(hd.soTai, dh?.bienSo || hd.bienKiemSoat, hd.thoiGianBatDau);
      const baiXe = resolveBaiXeFromKhuVucOrSoHieu(s?.khuVuc, hd.soTai, false, 'Cà Mau');
      if (!matchesTargetBaiXes(baiXe, cleanTargetBaiXes)) continue;

      // Match ck_hd for actual pickup/dropoff & time
      let ckMatch: any = null;
      if (dh) {
        const cands: any[] = [];
        const seenCk = new Set<number>();
        if (dh.cleanSoHieu) {
          for (const c of ckBySoTai.get(dh.cleanSoHieu) || []) {
            seenCk.add(c.id);
            cands.push(c);
          }
        }
        if (dh.cleanBks) {
          for (const c of ckByBks.get(dh.cleanBks) || []) {
            if (!seenCk.has(c.id)) cands.push(c);
          }
        }
        const dhBdMs = toMs(dh.batDau);
        const dhKtMs = toMs(dh.ketThuc);
        const dhCkBdMs = toMs(dh.ckBatDau);
        const dhCkKtMs = toMs(dh.ckKetThuc);

        let bestScore = Infinity;
        const useStrictSec = isStrictSecondCkMatchShift(ngayDoiSoat);
        for (const c of cands) {
          const exactCk =
            dhCkBdMs !== null &&
            c._bdMs === dhCkBdMs &&
            (dhCkKtMs === null || c._ktMs === dhCkKtMs);
          const diffBdSec = dhBdMs !== null && c._bdMs !== null ? Math.abs(dhBdMs - c._bdMs) / 1000 : 999999;
          const diffKtSec = dhKtMs !== null && c._ktMs !== null ? Math.abs(dhKtMs - c._ktMs) / 1000 : 999999;
          const diffBdMin = diffBdSec / 60;
          const diffKtMin = diffKtSec / 60;
          const diffKm = Math.abs(Number(dh.kmCoKhach || 0) - Number(c.kmCoKhach || 0));
          const diffFare = Math.abs(Number(dh.thanhTien || 0) - Number(c.thanhTien || 0));
          const ok =
            exactCk ||
            diffBdMin <= 45 ||
            diffKtMin <= 30 ||
            (diffKtMin <= 90 && (diffFare <= 1000 || diffKm <= 0.5));
          if (!ok) continue;
          const kmPen = diffKm <= 0.15 ? 0 : diffKm <= 0.5 ? 1 : 2;
          const farePen = diffFare <= 1000 ? 0 : 1;
          const score = useStrictSec
            ? exactCk
              ? 0
              : diffBdSec <= 900 && diffKtSec <= 900
              ? 1_000_000 + (diffBdSec + diffKtSec) * 10 + kmPen * 150 + farePen * 100
              : diffKtSec <= 300
              ? 2_000_000 + diffKtSec * 10 + kmPen * 300 + farePen * 200 + Math.min(diffBdSec, 99999)
              : diffKtSec <= 900
              ? 3_000_000 + diffKtSec * 10 + kmPen * 500 + farePen * 500 + Math.min(diffBdSec, 99999)
              : diffBdSec <= 900
              ? 4_000_000 + diffBdSec * 10 + kmPen * 500 + farePen * 500 + Math.min(diffKtSec, 99999)
              : 5_000_000 + Math.min(diffBdSec, diffKtSec) * 10 + kmPen * 1000 + farePen * 1000
            : (exactCk ? 0 : 1e9) +
              (diffKtMin <= 5 ? 0 : 1e7) +
              diffKtMin * 1000 +
              diffBdMin;
          if (score < bestScore) {
            bestScore = score;
            ckMatch = c;
          }
        }
      }

      const isHuy = Boolean(hd.isHuy);
      const hasXsm = Boolean(dh && (dh.idXanhSm != null || String(dh.orderIdXanhSm || '').trim() !== ''));
      const hasVnp = Boolean(dh && (dh.idCuocVnpay != null || String(dh.maCuocVnpay || '').trim() !== ''));
      const loaiDhStr = String(dh?.loaiCuoc || '');
      const isChienLuoc = isChienLuocPqTrip(hd.loaiHopDong, dh?.soHieu, hd.soTai, hd.khuVuc);
      const kmDhRound = Math.round(Number(dh?.kmCoKhach || 0));
      const isUnder20 = Boolean(dh && kmDhRound < 20 && !isChienLuoc);

      let ghiChu = 'chưa dò được';
      if (isHuy) ghiChu = 'hủy';
      else if (dh && (hasXsm || loaiDhStr.includes('Xanh') || loaiDhStr.includes('GSM'))) ghiChu = 'Huỷ do trùng cuốc xanh SM';
      else if (dh && (hasVnp || loaiDhStr.includes('VNPAY'))) ghiChu = 'Huỷ do trùng cuốc VNPAY';
      else if (isUnder20) ghiChu = 'Hủy do không đủ 20km';
      else if (hd.cuocDongHoId != null || dh) ghiChu = 'Đã dò được';

      const invalidForCalc = isHuy || !dh || hasXsm || hasVnp;
      const validHdTrip = !invalidForCalc && !isUnder20;
      const isPq =
        String(hd.soTai || '').toUpperCase().startsWith('PQ') ||
        String(dh?.soHieu || '').toUpperCase().startsWith('PQ') ||
        String(hd.khuVuc || '').toLowerCase().includes('phú quốc') ||
        String(hd.khuVuc || '').toLowerCase().includes('phu quoc');
      const is7 = String(hd.soCho || '').includes('7');

      let gioChoThucTe = 0;
      if (!invalidForCalc) {
        if (isPq) {
          const bMs = toMs(dh.ckBatDau || dh.batDau);
          const kMs = toMs(dh.ckKetThuc || dh.ketThuc);
          gioChoThucTe = bMs !== null && kMs !== null ? Math.round((kMs - bMs) / 60000) : 0;
        } else {
          gioChoThucTe = Number(dh.thoiGianCho || 0);
        }
      }

      const dhThanhTien = Number(dh?.thanhTien || 0);
      const hdGia = Number(hd.giaHopDong || 0);
      const isKc = kcSet.isMatch(hd.bienKiemSoat || dh?.bienSo || s?.bienKiemSoat, hd.soTai, null);
      const dhHoTen = dh?.hoTenTaiXe ? String(dh.hoTenTaiXe).trim().toUpperCase() : '';
      const sXuong = Boolean(s?.trangThaiCa && s.trangThaiCa.toLowerCase().includes('xuống'));
      const loaiChecker =
        isKc
          ? 'Không Checker'
          : (Boolean(dh?.isManualDriver) && dhHoTen) || ((s?.hoTenTaiXe || dhHoTen) && !sXuong)
          ? 'Checker'
          : 'Không Checker';

      outHd.push({
        id: String(hd.maHopDong || hd.id),
        ngayDangKy: formatVnDate(hd.thoiGianBatDau),
        gioDangKy: formatVnTime(hd.thoiGianBatDau),
        soHieuXe: hd.soTai || null,
        diemDon: hd.diemDon || null,
        diemTra: hd.diemTra || null,
        soKmDangKy: Number(hd.kmQuyDinh || 0),
        gioChoQuyDinh: Number(hd.gioChoQuyDinh || 0),
        giaTienDangKy: hdGia,
        soCho: hd.soCho != null ? String(hd.soCho) : null,
        soChieu: hd.chieuDi || null,
        loaiHopDong: hd.loaiHopDong || null,
        ghiChu,
        diemDiThucTe: (ckMatch?.diemDau && String(ckMatch.diemDau).trim()) || dh?.diemDau || null,
        diemDonThucTe: (ckMatch?.diemCuoi && String(ckMatch.diemCuoi).trim()) || dh?.diemCuoi || null,
        gioDiThucTe: toLocalSqlIso(ckMatch?.batDau || dh?.ckBatDau || dh?.batDau),
        gioTraThucTe: toLocalSqlIso(ckMatch?.ketThuc || dh?.ckKetThuc || dh?.ketThuc),
        giaDongHo: invalidForCalc ? 0 : dhThanhTien,
        truChenhLech: validHdTrip && dhThanhTien > hdGia ? dhThanhTien - hdGia : 0,
        thuChenhLech: 0,
        kmDongHo: invalidForCalc ? 0 : Number(dh?.kmCoKhach || 0),
        kmVuot: validHdTrip ? Number(dh?.kmVuot || 0) : 0,
        donGiaVuot: isPq ? (is7 ? 12500 : 10500) : is7 ? 10500 : 8500,
        truyThuVuotKm: validHdTrip ? Number(dh?.tienTruyThuKm || 0) : 0,
        gioChoThucTe,
        vuotCho: validHdTrip ? Number(dh?.phutChoVuot || 0) : 0,
        truyThuVuotGioCho: validHdTrip ? Number(dh?.tienTruyThuGioCho || 0) : 0,
        phanTramKhuyenMai: 15,
        soTienKhuyenMai: invalidForCalc ? 0 : Number(hd.tienKhuyenMai || 0),
        truyThuNhapThucThu: validHdTrip
          ? Number(dh?.tienTruyThuChenhLech || 0) + (dhThanhTien > 0 && hdGia > dhThanhTien ? hdGia - dhThanhTien : 0)
          : 0,
        thanhTien:
          isHuy || (hd.cuocDongHoId == null && !dh) || hasXsm || hasVnp || isUnder20
            ? 0
            : dh?.doanhThuThucTe != null
            ? Number(dh.doanhThuThucTe)
            : hdGia + Number(dh?.tongTruyThu || 0),
        thucThuLaiXe:
          ckMatch?.thucThu != null && Number(ckMatch.thucThu) > 0
            ? Number(ckMatch.thucThu)
            : dh?.thucThu != null && Number(dh.thucThu) > 0
            ? Number(dh.thucThu)
            : null,
        ghiChuGoc: hd.ghiChu ? String(hd.ghiChu).trim() : null,
        khachDoiTuong: hd.khachDoiTuong ? String(hd.khachDoiTuong).trim() : null,
        loaiHinhHopTac: htkdFallback.resolveLhht(s?.loaiHinhHopTac, hd.soTai || dh?.soHieu, dh?.bienSo || hd.bienKiemSoat),
        hinhThucKinhDoanh: htkdFallback.resolveHtkd(s?.hinhThucKinhDoanh, hd.soTai || dh?.soHieu, dh?.bienSo || hd.bienKiemSoat),
        loaiChecker,
        baiXe,
      });
    }

    // =========================================================================
    // TABLE 4: appKhachHang
    // =========================================================================
    const outApp: any[] = [];
    for (const app of allApp) {
      if (!isInShiftRow(app, app.thoiGianDatXe)) continue;

      const dh = app.cuocDongHoId != null ? dhById.get(Number(app.cuocDongHoId)) : null;
      const s = findActiveShift(app.soTai, dh?.bienSo || app.bienKiemSoat, app.thoiGianDatXe);
      const soHieuXe = app.soTai || dh?.soHieu || s?.soTai || '';
      const baiXe = resolveBaiXeFromKhuVucOrSoHieu(s?.khuVuc, soHieuXe, false, 'Cà Mau');
      if (!matchesTargetBaiXes(baiXe, cleanTargetBaiXes)) continue;

      let isTinhTheoHopDong = false;
      if (
        dh &&
        dh.idXanhSm == null &&
        String(dh.orderIdXanhSm || '').trim() === '' &&
        dh.idCuocVnpay == null &&
        String(dh.maCuocVnpay || '').trim() === ''
      ) {
        const cands = [
          ...(hdByDhId.get(Number(dh.id)) || []),
          ...(dh.maHopDong ? hdByMa.get(String(dh.maHopDong).trim()) || [] : []),
        ].sort((a, b) => Number(Boolean(a.isHuy)) - Number(Boolean(b.isHuy)) || Number(b.id) - Number(a.id));
        const topH = cands[0];
        if (
          topH &&
          !Boolean(topH.isHuy) &&
          (Math.round(Number(dh.kmCoKhach || 0)) >= 20 ||
            isChienLuocPqTrip(topH.loaiHopDong, dh.soHieu, topH.soTai, topH.khuVuc))
        ) {
          isTinhTheoHopDong = true;
        }
      }

      const isHuy = Boolean(app.isHuy);
      const hasDh = app.cuocDongHoId != null;
      const isVuot = Boolean(app.isVuotNguongKm);
      const giaApp = Number(app.giaApp || 0);
      const dhTien = Number(dh?.thanhTien || 0);
      const isKc = kcSet.isMatch(app.bienKiemSoat || dh?.bienSo || s?.bienKiemSoat, app.soTai, null);
      const dhHoTen = dh?.hoTenTaiXe ? String(dh.hoTenTaiXe).trim().toUpperCase() : '';
      const sXuong = Boolean(s?.trangThaiCa && s.trangThaiCa.toLowerCase().includes('xuống'));
      const loaiChecker =
        isKc
          ? 'Không Checker'
          : (Boolean(dh?.isManualDriver) && dhHoTen) || ((s?.hoTenTaiXe || dhHoTen) && !sXuong)
          ? 'Checker'
          : 'Không Checker';

      outApp.push({
        idCuocApp: app.maCuocApp || null,
        sdtKhachHang: app.dienThoaiKh || null,
        kmTrenApp: Number(app.kmApp || 0),
        sdtLaiXe: app.dienThoaiTaiXe || null,
        soHieuXe,
        tienApp: giaApp,
        thoiDiemDatXe: toLocalSqlIso(app.thoiGianDatXe),
        ghiChu: isHuy
          ? 'hủy'
          : isTinhTheoHopDong
          ? 'Hủy do có đăng ký hợp đồng'
          : hasDh
          ? 'đã dò được'
          : 'chưa dò được',
        diemDiThucTe: dh?.diemDau || null,
        diemDenThucTe: dh?.diemCuoi || null,
        mucChenhLechChoPhep: isHuy || !hasDh || isTinhTheoHopDong ? null : String(app.chenhLechChoPhep ?? '1.5'),
        giaDongHo: isHuy || !hasDh || isTinhTheoHopDong ? 0 : Number(app.giaDongHo ?? dh?.thanhTien ?? 0),
        KmDongHo: isHuy || !hasDh || isTinhTheoHopDong ? 0 : Number(app.kmThucTe ?? dh?.kmCoKhach ?? 0),
        chenhLechThucTe: isHuy || !hasDh || isTinhTheoHopDong ? 0 : Number(app.chenhLechKm ?? 0),
        trangThaiThu: isTinhTheoHopDong
          ? 'Hủy do có đăng ký hợp đồng'
          : !isVuot && hasDh
          ? 'theo app'
          : 'theo đồng hồ',
        truyThuApp: !isHuy && hasDh && !isTinhTheoHopDong && !isVuot && giaApp > dhTien ? giaApp - dhTien : 0,
        truApp: !isHuy && hasDh && !isTinhTheoHopDong && !isVuot && dhTien > giaApp ? dhTien - giaApp : 0,
        thanhTien:
          isHuy || !hasDh || isTinhTheoHopDong
            ? 0
            : Number(app.doanhThuThucTe || 0) !== 0
            ? Number(app.doanhThuThucTe)
            : isVuot
            ? Number(app.giaDongHo ?? dh?.thanhTien ?? 0)
            : giaApp,
        khuyenMaiApDung: !isHuy && hasDh && !isTinhTheoHopDong ? Number(app.tienKhuyenMai || 0) : 0,
        hoTenKh: app.hoTenKh || null,
        trangThaiGoc: app.trangThai || null,
        diaDiemApp:
          app.diaDiem || [app.diaDiemDon, app.diaDiemTra].filter(Boolean).join('\r\n') || null,
        thoiGianGop:
          [app.thoiGianDatXe, app.thoiGianLenXe, app.thoiGianXuongXe]
            .filter(Boolean)
            .map((t) => {
              const d = formatVnDate(t);
              const tm = formatVnTime(t);
              return d && tm ? `${d} ${tm}` : '';
            })
            .filter(Boolean)
            .join('\r\n') || null,
        loaiDichVu: app.loaiDichVu || null,
        loaiHinhHopTac: htkdFallback.resolveLhht(s?.loaiHinhHopTac, soHieuXe, app.bienKiemSoat || dh?.bienSo),
        hinhThucKinhDoanh: htkdFallback.resolveHtkd(s?.hinhThucKinhDoanh, soHieuXe, app.bienKiemSoat || dh?.bienSo),
        loaiChecker,
        baiXe,
      });
    }

    // =========================================================================
    // TABLE 5: appVNPAY
    // =========================================================================
    const outVnp: any[] = [];
    for (const vnp of allVnp) {
      const vTime = vnp.thoiGianPhatSinh || vnp.thoiGianGiaoDich;
      if (!isInShiftRow(vnp, vTime)) continue;

      const dh = vnp.cuocDongHoId != null ? dhById.get(Number(vnp.cuocDongHoId)) : null;
      const s = findActiveShift(vnp.soTai, dh?.bienSo || vnp.bienKiemSoat, vTime);
      const soHieuXe = vnp.soTai || dh?.soHieu || s?.soTai || '';
      const baiXe = resolveBaiXeFromKhuVucOrSoHieu(s?.khuVuc, soHieuXe, false, 'Cà Mau');
      if (!matchesTargetBaiXes(baiXe, cleanTargetBaiXes)) continue;

      const isHuy = Boolean(vnp.isHuy);
      const hasDh = vnp.cuocDongHoId != null;
      const isVuot = Boolean(vnp.isVuotNguongKm);
      const tienApp = Number(vnp.veViVnpay ?? vnp.doanhThuVnpay ?? 0);
      const dhTien = Number(dh?.thanhTien || 0);
      const isKc = kcSet.isMatch(vnp.bienKiemSoat || dh?.bienSo || s?.bienKiemSoat, vnp.soTai, null);
      const dhHoTen = dh?.hoTenTaiXe ? String(dh.hoTenTaiXe).trim().toUpperCase() : '';
      const sXuong = Boolean(s?.trangThaiCa && s.trangThaiCa.toLowerCase().includes('xuống'));
      const loaiChecker =
        isKc
          ? 'Không Checker'
          : (Boolean(dh?.isManualDriver) && dhHoTen) || ((s?.hoTenTaiXe || dhHoTen) && !sXuong)
          ? 'Checker'
          : 'Không Checker';

      outVnp.push({
        idCuocApp: String(vnp.maGiaoDich || vnp.id),
        sdtKhachHang: vnp.dienThoaiKh || null,
        kmTrenApp: Number(vnp.kmVnpay || 0),
        sdtLaiXe: vnp.dienThoaiLaiXe || null,
        soHieuXe,
        tienApp,
        thoiDiemDatXe: toLocalSqlIso(vTime),
        ghiChu: isHuy ? 'hủy' : hasDh ? 'đã dò được' : 'chưa dò được',
        diemDiThucTe: dh?.diemDau || null,
        diemDenThucTe: dh?.diemCuoi || null,
        mucChenhLechChoPhep: String(vnp.chenhLechChoPhep ?? '1.5'),
        giaDongHo: isHuy || !hasDh ? 0 : Number(vnp.giaDongHo ?? dh?.thanhTien ?? 0),
        KmDongHo: isHuy || !hasDh ? 0 : Number(vnp.kmThucTe ?? dh?.kmCoKhach ?? 0),
        chenhLechThucTe: isHuy || !hasDh ? 0 : Number(vnp.chenhLechKm ?? 0),
        trangThaiThu: !isVuot && hasDh ? 'theo app' : 'theo đồng hồ',
        truyThuApp: !isHuy && hasDh && !isVuot && tienApp > dhTien ? tienApp - dhTien : 0,
        truApp: !isHuy && hasDh && !isVuot && dhTien > tienApp ? dhTien - tienApp : 0,
        thanhTien:
          isHuy || !hasDh
            ? 0
            : Number(vnp.doanhThuThucTe || 0) !== 0
            ? Number(vnp.doanhThuThucTe)
            : isVuot
            ? Number(vnp.giaDongHo ?? dh?.thanhTien ?? 0)
            : tienApp,
        khuyenMaiApDung: 0,
        idDoiTac: vnp.idDoiTac || null,
        idCongTy: vnp.idCongTy || null,
        tenKhachHang: vnp.tenKhachHang || null,
        hinhThucThanhToan: vnp.hinhThucThanhToan || null,
        trangThaiThanhToan: vnp.trangThaiThanhToan || null,
        maLaiXe: vnp.maLaiXe ? normalizeDriverCode(vnp.maLaiXe) : null,
        bienKiemSoat: vnp.bienKiemSoat || dh?.bienSo || null,
        trangThaiChuyenDi: vnp.trangThaiChuyenDi || null,
        diemDonVnpay: vnp.diemDon || null,
        diemTraVnpay: vnp.diemTra || null,
        dichVu: vnp.dichVu || null,
        loaiHinhHopTac: htkdFallback.resolveLhht(s?.loaiHinhHopTac, soHieuXe, vnp.bienKiemSoat || dh?.bienSo),
        hinhThucKinhDoanh: htkdFallback.resolveHtkd(s?.hinhThucKinhDoanh, soHieuXe, vnp.bienKiemSoat || dh?.bienSo),
        loaiChecker,
        baiXe,
      });
    }

    // 3. Delta / Diff-Sync vào [data-checker]: chỉ DELETE dòng thừa/đổi và INSERT dòng mới/đổi (bỏ qua 100% các dòng không đổi để triệt tiêu I/O ghi ổ đĩa)
    const nguoiChotSafe = (nguoiChot || 'ADMIN').toUpperCase();

    const dhSig = (r: any) =>
      `${r.hoTen || ''}|${r.maNV || ''}|${r.soHieu || ''}|${r.BKS || ''}|${r.knCK ?? 0}|${r.kmRong ?? ''}|${r.giaDongHoGoc ?? ''}|${r.isTruCuoc ? 1 : 0}|${r.lyDoTruCuoc || ''}|${r.trangThai || 'Checker'}|${r.loaiCuoc || 'Cuốc lẻ'}|${Math.round(Number(r.thanhTien || 0))}|${r.loaiHinhHopTac || 'Xe Công ty'}|${r.hinhThucKinhDoanh || 'Taxi điện'}|${r.loaiChecker || 'Checker'}|${r.baiXe || ''}`;

    const xsmSig = (r: any) =>
      `${r.soHieuXe || ''}|${Math.round(Number(r.totalFreeDisplay || 0))}|${Math.round(Number(r.totalPayDisplay || 0))}|${r.ghiChu || ''}|${Math.round(Number(r.giaDongHo || 0))}|${Number(r.KmDongHo || 0)}|${r.trangThaiThu || ''}|${Math.round(Number(r.truyThuApp || 0))}|${Math.round(Number(r.truApp || 0))}|${Math.round(Number(r.thanhTien || 0))}|${Math.round(Number(r.khuyenMaiApDung || 0))}|${Math.round(Number(r.tienVeViApDung || 0))}|${r.loaiHinhHopTac || ''}|${r.hinhThucKinhDoanh || ''}|${r.loaiChecker || ''}|${r.baiXe || ''}`;

    const hdSig = (r: any) =>
      `${r.soHieuXe || ''}|${Math.round(Number(r.giaTienDangKy || 0))}|${r.ghiChu || ''}|${Math.round(Number(r.giaDongHo || 0))}|${Math.round(Number(r.truChenhLech || 0))}|${Math.round(Number(r.thuChenhLech || 0))}|${Number(r.kmDongHo || 0)}|${Math.round(Number(r.truyThuVuotKm || 0))}|${Math.round(Number(r.truyThuVuotGioCho || 0))}|${Math.round(Number(r.soTienKhuyenMai || 0))}|${Math.round(Number(r.truyThuNhapThucThu || 0))}|${Math.round(Number(r.thanhTien || 0))}|${r.loaiChecker || ''}|${r.baiXe || ''}`;

    const appSig = (r: any) =>
      `${r.soHieuXe || ''}|${Math.round(Number(r.tienApp || 0))}|${r.ghiChu || ''}|${Math.round(Number(r.giaDongHo || 0))}|${Number(r.KmDongHo || 0)}|${r.trangThaiThu || ''}|${Math.round(Number(r.truyThuApp || 0))}|${Math.round(Number(r.truApp || 0))}|${Math.round(Number(r.thanhTien || 0))}|${Math.round(Number(r.khuyenMaiApDung || 0))}|${r.loaiChecker || ''}|${r.baiXe || ''}`;

    const syncAllFiveTripTables = async () => {
      const { req: readReq, deleteFilter: readFilter } = buildDeleteRequest();
      const existingRes = await readReq.query(`
        SELECT id, idCuocXe, hoTen, maNV, soHieu, BKS, knCK, kmRong, giaDongHoGoc, isTruCuoc, lyDoTruCuoc, trangThai, loaiCuoc, thanhTien, loaiHinhHopTac, hinhThucKinhDoanh, loaiChecker, baiXe
        FROM [data-checker].[dbo].[tongHopCuocXeDongHo] WITH (NOLOCK)
        WHERE ngayDoiSoat = @ngayDoiSoat${readFilter};

        SELECT id, orderID, soHieuXe, totalFreeDisplay, totalPayDisplay, ghiChu, giaDongHo, KmDongHo, trangThaiThu, truyThuApp, truApp, thanhTien, khuyenMaiApDung, tienVeViApDung, loaiHinhHopTac, hinhThucKinhDoanh, loaiChecker, baiXe
        FROM [data-checker].[dbo].[xanhSM] WITH (NOLOCK)
        WHERE ngayDoiSoat = @ngayDoiSoat${readFilter};

        SELECT recordId, id, soHieuXe, giaTienDangKy, ghiChu, giaDongHo, truChenhLech, thuChenhLech, kmDongHo, truyThuVuotKm, truyThuVuotGioCho, soTienKhuyenMai, truyThuNhapThucThu, thanhTien, loaiChecker, baiXe
        FROM [data-checker].[dbo].[hopDong] WITH (NOLOCK)
        WHERE ngayDoiSoat = @ngayDoiSoat${readFilter};

        SELECT id, idCuocApp, soHieuXe, tienApp, ghiChu, giaDongHo, KmDongHo, trangThaiThu, truyThuApp, truApp, thanhTien, khuyenMaiApDung, loaiChecker, baiXe
        FROM [data-checker].[dbo].[appKhachHang] WITH (NOLOCK)
        WHERE ngayDoiSoat = @ngayDoiSoat${readFilter};

        SELECT id, idCuocApp, soHieuXe, tienApp, ghiChu, giaDongHo, KmDongHo, trangThaiThu, truyThuApp, truApp, thanhTien, khuyenMaiApDung, loaiChecker, baiXe
        FROM [data-checker].[dbo].[appVNPAY] WITH (NOLOCK)
        WHERE ngayDoiSoat = @ngayDoiSoat${readFilter};
      `);

      const rsets = (existingRes.recordsets as any[]) || [];

      const diffTable = <T extends Record<string, any>>(
        existingRows: any[],
        nextRows: T[],
        keyFn: (r: any) => string,
        sigFn: (r: any) => string,
        pkField: string
      ) => {
        const existingByKey = new Map<string, { pk: number; sig: string }>();
        const delIds: number[] = [];
        for (const er of existingRows) {
          const k = keyFn(er);
          if (!k || existingByKey.has(k)) {
            delIds.push(Number(er[pkField]));
          } else {
            existingByKey.set(k, { pk: Number(er[pkField]), sig: sigFn(er) });
          }
        }
        const toInsert: T[] = [];
        const seenNextKeys = new Set<string>();
        for (const nr of nextRows) {
          const k = keyFn(nr);
          if (!k || seenNextKeys.has(k)) {
            toInsert.push(nr);
            continue;
          }
          seenNextKeys.add(k);
          const ex = existingByKey.get(k);
          if (!ex) {
            toInsert.push(nr);
          } else {
            existingByKey.delete(k);
            if (ex.sig !== sigFn(nr)) {
              delIds.push(ex.pk);
              toInsert.push(nr);
            }
          }
        }
        for (const leftover of existingByKey.values()) {
          delIds.push(leftover.pk);
        }
        return { delIds, toInsert };
      };

      const dhDiff = diffTable(rsets[0] || [], outDh, (r) => String(r.idCuocXe || ''), dhSig, 'id');
      const xsmDiff = diffTable(rsets[1] || [], outXsm, (r) => String(r.orderID || ''), xsmSig, 'id');
      const hdDiff = diffTable(rsets[2] || [], outHd, (r) => String(r.id || ''), hdSig, 'recordId');
      const appDiff = diffTable(rsets[3] || [], outApp, (r) => String(r.idCuocApp || ''), appSig, 'id');
      const vnpDiff = diffTable(rsets[4] || [], outVnp, (r) => String(r.idCuocApp || ''), appSig, 'id');

      const totalOps =
        dhDiff.delIds.length + dhDiff.toInsert.length +
        xsmDiff.delIds.length + xsmDiff.toInsert.length +
        hdDiff.delIds.length + hdDiff.toInsert.length +
        appDiff.delIds.length + appDiff.toInsert.length +
        vnpDiff.delIds.length + vnpDiff.toInsert.length;

      if (totalOps === 0) return;

      const req = pool.request();
      req.input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat);
      req.input('nguoiChot', sql.NVarChar(100), nguoiChotSafe);

      const compactDh = dhDiff.toInsert.map((r) => {
        const o: any = {
          h: r.hoTen,
          s: r.soHieu,
          gd: r.gioDon,
          id: r.idCuocXe,
          bx: r.baiXe,
          kr: r.kmRong ?? 0,
          tk: r.tongKm ?? 0,
          gg: r.giaDongHoGoc ?? 0,
        };
        if (r.maNV) o.m = r.maNV;
        if (r.BKS) o.b = r.BKS;
        if (r.gioTra) o.gt = r.gioTra;
        if (r.knCK) o.k = r.knCK;
        if (r.thucThuLaiXe != null) o.tl = r.thucThuLaiXe;
        if (r.thoiGianCho) o.tc = r.thoiGianCho;
        if (r.isTruCuoc) o.it = 1;
        if (r.lyDoTruCuoc) o.ld = r.lyDoTruCuoc;
        if (r.maHopDong) o.mh = r.maHopDong;
        if (r.maXanhSm) o.mx = r.maXanhSm;
        if (r.maAppKh) o.ma = r.maAppKh;
        if (r.maVnpay) o.mv = r.maVnpay;
        if (r.diemDon) o.dd = r.diemDon;
        if (r.diemTra) o.dt = r.diemTra;
        if (r.trangThai !== 'Checker') o.tr = r.trangThai;
        if (r.loaiCuoc !== 'Cuốc lẻ') o.lc = r.loaiCuoc;
        if (r.thanhTien) o.tt = r.thanhTien;
        if (r.loaiHinhHopTac !== 'Xe Công ty') o.ht = r.loaiHinhHopTac;
        if (r.hinhThucKinhDoanh !== 'Taxi điện') o.kd = r.hinhThucKinhDoanh;
        if (r.loaiChecker !== 'Checker') o.ck = r.loaiChecker;
        return o;
      });

      const compactXsm = xsmDiff.toInsert.map((r) => {
        const o: any = { o: r.orderID, s: r.soHieuXe, td: r.thoiDiemDatXe, bx: r.baiXe };
        if (r.sdtKhachHang) o.kh = r.sdtKhachHang;
        if (r.kmTrenApp) o.ka = r.kmTrenApp;
        if (r.sdtLaiXe) o.lx = r.sdtLaiXe;
        if (r.totalFreeDisplay) o.tf = r.totalFreeDisplay;
        if (r.totalPayDisplay) o.tp = r.totalPayDisplay;
        if (r.diemDiTrenApp) o.da = r.diemDiTrenApp;
        if (r.diemDenTrenApp) o.ea = r.diemDenTrenApp;
        if (r.PaymentMethod !== 'cash') o.pm = r.PaymentMethod;
        if (r.ghiChu !== 'đã dò được') o.gc = r.ghiChu;
        if (r.diemDiThucTe) o.dt = r.diemDiThucTe;
        if (r.diemDenThucTe) o.et = r.diemDenThucTe;
        if (r.mucChenhLechChoPhep !== '1.5') o.mc = r.mucChenhLechChoPhep;
        if (r.giaDongHo) o.gd = r.giaDongHo;
        if (r.KmDongHo) o.kd = r.KmDongHo;
        if (r.chenhLechThucTe) o.cl = r.chenhLechThucTe;
        if (r.trangThaiThu !== 'theo app') o.tr = r.trangThaiThu;
        if (r.truyThuApp) o.ta = r.truyThuApp;
        if (r.truApp) o.ra = r.truApp;
        if (r.thanhTien) o.tt = r.thanhTien;
        if (r.khuyenMaiApDung) o.km = r.khuyenMaiApDung;
        if (r.tipApDung) o.ti = r.tipApDung;
        if (r.tienVeViApDung) o.vv = r.tienVeViApDung;
        if (r.depot) o.dp = r.depot;
        if (r.statusGoc) o.st = r.statusGoc;
        if (r.thoiGianHoanThanh) o.th = r.thoiGianHoanThanh;
        if (r.loaiHinhHopTac !== 'Xe Công ty') o.ht = r.loaiHinhHopTac;
        if (r.hinhThucKinhDoanh !== 'Taxi điện') o.hk = r.hinhThucKinhDoanh;
        if (r.loaiChecker !== 'Checker') o.ck = r.loaiChecker;
        return o;
      });

      if (dhDiff.delIds.length > 0) req.input('delDhJson', sql.VarChar(sql.MAX), JSON.stringify(dhDiff.delIds));
      if (xsmDiff.delIds.length > 0) req.input('delXsmJson', sql.VarChar(sql.MAX), JSON.stringify(xsmDiff.delIds));
      if (hdDiff.delIds.length > 0) req.input('delHdJson', sql.VarChar(sql.MAX), JSON.stringify(hdDiff.delIds));
      if (appDiff.delIds.length > 0) req.input('delAppJson', sql.VarChar(sql.MAX), JSON.stringify(appDiff.delIds));
      if (vnpDiff.delIds.length > 0) req.input('delVnpJson', sql.VarChar(sql.MAX), JSON.stringify(vnpDiff.delIds));

      if (compactDh.length > 0) req.input('jsonDh', sql.NVarChar(sql.MAX), JSON.stringify(compactDh));
      if (compactXsm.length > 0) req.input('jsonXsm', sql.NVarChar(sql.MAX), JSON.stringify(compactXsm));
      if (hdDiff.toInsert.length > 0) req.input('jsonHd', sql.NVarChar(sql.MAX), JSON.stringify(hdDiff.toInsert));
      if (appDiff.toInsert.length > 0) req.input('jsonApp', sql.NVarChar(sql.MAX), JSON.stringify(appDiff.toInsert));
      if (vnpDiff.toInsert.length > 0) req.input('jsonVnp', sql.NVarChar(sql.MAX), JSON.stringify(vnpDiff.toInsert));

      await req.query(`
        SET NOCOUNT ON;

        ${dhDiff.delIds.length > 0 ? `DELETE d FROM [data-checker].[dbo].[tongHopCuocXeDongHo] d INNER JOIN OPENJSON(@delDhJson) j ON d.id = CAST(j.[value] AS BIGINT);` : ''}
        ${compactDh.length > 0 ? `
        INSERT INTO [data-checker].[dbo].[tongHopCuocXeDongHo] (
          hoTen, maNV, soHieu, BKS, gioDon, gioTra, knCK, kmRong, tongKm,
          giaDongHoGoc, thucThuLaiXe, thoiGianCho, isTruCuoc, lyDoTruCuoc,
          maHopDong, maXanhSm, maAppKh, maVnpay,
          diemDon, diemTra, trangThai, loaiCuoc, thanhTien, idCuocXe,
          loaiHinhHopTac, hinhThucKinhDoanh, loaiChecker, baiXe,
          ngayDoiSoat, thoiGianChot, nguoiChot
        )
        SELECT
          j.h, j.m, j.s, j.b, j.gd, j.gt, ISNULL(j.k, 0), ISNULL(j.kr, 0), ISNULL(j.tk, 0),
          ISNULL(j.gg, 0), j.tl, ISNULL(j.tc, 0), ISNULL(j.it, 0), j.ld,
          j.mh, j.mx, j.ma, j.mv,
          j.dd, j.dt, ISNULL(j.tr, N'Checker'), ISNULL(j.lc, N'Cuốc lẻ'), ISNULL(j.tt, 0), j.id,
          ISNULL(j.ht, N'Xe Công ty'), ISNULL(j.kd, N'Taxi điện'),
          ISNULL(j.ck, N'Checker'), j.bx, @ngayDoiSoat, GETDATE(), @nguoiChot
        FROM OPENJSON(@jsonDh) WITH (
          h NVARCHAR(255), m NVARCHAR(50), s NVARCHAR(50), b NVARCHAR(50),
          gd DATETIME, gt DATETIME, k DECIMAL(10, 2), kr DECIMAL(10, 2), tk DECIMAL(10, 2),
          gg DECIMAL(18, 2), tl DECIMAL(18, 2), tc DECIMAL(10, 2), it BIT, ld NVARCHAR(255),
          mh NVARCHAR(100), mx NVARCHAR(100), ma NVARCHAR(100), mv NVARCHAR(100),
          dd NVARCHAR(500), dt NVARCHAR(500),
          tr NVARCHAR(50), lc NVARCHAR(100), tt DECIMAL(18, 2), id NVARCHAR(100),
          ht NVARCHAR(100), kd NVARCHAR(100), ck NVARCHAR(50), bx NVARCHAR(100)
        ) j;` : ''}

        ${xsmDiff.delIds.length > 0 ? `DELETE d FROM [data-checker].[dbo].[xanhSM] d INNER JOIN OPENJSON(@delXsmJson) j ON d.id = CAST(j.[value] AS BIGINT);` : ''}
        ${compactXsm.length > 0 ? `
        INSERT INTO [data-checker].[dbo].[xanhSM] (
          orderID, sdtKhachHang, kmTrenApp, sdtLaiXe, soHieuXe, totalFreeDisplay,
          totalPayDisplay, thoiDiemDatXe, diemDiTrenApp, diemDenTrenApp, PaymentMethod,
          ghiChu, diemDiThucTe, diemDenThucTe, mucChenhLechChoPhep, giaDongHo,
          KmDongHo, chenhLechThucTe, trangThaiThu, truyThuApp, truApp, thanhTien,
          khuyenMaiApDung, tipApDung, tienVeViApDung, depot, statusGoc, thoiGianHoanThanh,
          loaiHinhHopTac, hinhThucKinhDoanh, loaiChecker, baiXe,
          ngayDoiSoat, thoiGianChot, nguoiChot
        )
        SELECT
          j.o, j.kh, ISNULL(j.ka, 0), j.lx, j.s, ISNULL(j.tf, 0),
          ISNULL(j.tp, 0), j.td, j.da, j.ea, ISNULL(j.pm, 'cash'),
          ISNULL(j.gc, N'đã dò được'), j.dt, j.et, ISNULL(j.mc, '1.5'), ISNULL(j.gd, 0),
          ISNULL(j.kd, 0), ISNULL(j.cl, 0), ISNULL(j.tr, N'theo app'), ISNULL(j.ta, 0), ISNULL(j.ra, 0), ISNULL(j.tt, 0),
          ISNULL(j.km, 0), ISNULL(j.ti, 0), ISNULL(j.vv, 0), j.dp, j.st, j.th,
          ISNULL(j.ht, N'Xe Công ty'), ISNULL(j.hk, N'Taxi điện'),
          ISNULL(j.ck, N'Checker'), j.bx, @ngayDoiSoat, GETDATE(), @nguoiChot
        FROM OPENJSON(@jsonXsm) WITH (
          o NVARCHAR(100), kh NVARCHAR(50), ka DECIMAL(10, 2), lx NVARCHAR(50), s NVARCHAR(50),
          tf DECIMAL(18, 2), tp DECIMAL(18, 2), td DATETIME, da NVARCHAR(500), ea NVARCHAR(500),
          pm NVARCHAR(50), gc NVARCHAR(255), dt NVARCHAR(500), et NVARCHAR(500), mc NVARCHAR(50),
          gd DECIMAL(18, 2), kd DECIMAL(10, 2), cl DECIMAL(10, 2), tr NVARCHAR(100),
          ta DECIMAL(18, 2), ra DECIMAL(18, 2), tt DECIMAL(18, 2), km DECIMAL(18, 2),
          ti DECIMAL(18, 2), vv DECIMAL(18, 2), dp NVARCHAR(150), st NVARCHAR(50), th DATETIME,
          ht NVARCHAR(100), hk NVARCHAR(100),
          ck NVARCHAR(50), bx NVARCHAR(100)
        ) j;` : ''}

        ${hdDiff.delIds.length > 0 ? `DELETE d FROM [data-checker].[dbo].[hopDong] d INNER JOIN OPENJSON(@delHdJson) j ON d.recordId = CAST(j.[value] AS BIGINT);` : ''}
        ${hdDiff.toInsert.length > 0 ? `
        INSERT INTO [data-checker].[dbo].[hopDong] (
          id, ngayDangKy, gioDangKy, soHieuXe, diemDon, diemTra, soKmDangKy,
          gioChoQuyDinh, giaTienDangKy, soCho, soChieu, loaiHopDong, ghiChu,
          diemDiThucTe, diemDonThucTe, gioDiThucTe, gioTraThucTe, giaDongHo,
          truChenhLech, thuChenhLech, kmDongHo, kmVuot, donGiaVuot, truyThuVuotKm,
          gioChoThucTe, vuotCho, truyThuVuotGioCho, phanTramKhuyenMai, soTienKhuyenMai,
          truyThuNhapThucThu, thanhTien, thucThuLaiXe, ghiChuGoc, khachDoiTuong,
          loaiHinhHopTac, hinhThucKinhDoanh, loaiChecker, baiXe,
          ngayDoiSoat, thoiGianChot, nguoiChot
        )
        SELECT
          j.id, j.ngayDangKy, j.gioDangKy, j.soHieuXe, j.diemDon, j.diemTra, j.soKmDangKy,
          j.gioChoQuyDinh, j.giaTienDangKy, j.soCho, j.soChieu, j.loaiHopDong, j.ghiChu,
          j.diemDiThucTe, j.diemDonThucTe, j.gioDiThucTe, j.gioTraThucTe, j.giaDongHo,
          j.truChenhLech, j.thuChenhLech, j.kmDongHo, j.kmVuot, j.donGiaVuot, j.truyThuVuotKm,
          j.gioChoThucTe, j.vuotCho, j.truyThuVuotGioCho, j.phanTramKhuyenMai, j.soTienKhuyenMai,
          j.truyThuNhapThucThu, j.thanhTien, j.thucThuLaiXe, j.ghiChuGoc, j.khachDoiTuong,
          j.loaiHinhHopTac, j.hinhThucKinhDoanh,
          j.loaiChecker, j.baiXe, @ngayDoiSoat, GETDATE(), @nguoiChot
        FROM OPENJSON(@jsonHd) WITH (
          id NVARCHAR(100), ngayDangKy VARCHAR(20), gioDangKy VARCHAR(20), soHieuXe NVARCHAR(50),
          diemDon NVARCHAR(500), diemTra NVARCHAR(500), soKmDangKy DECIMAL(10, 2),
          gioChoQuyDinh DECIMAL(10, 2), giaTienDangKy DECIMAL(18, 2), soCho NVARCHAR(50),
          soChieu NVARCHAR(50), loaiHopDong NVARCHAR(100), ghiChu NVARCHAR(255),
          diemDiThucTe NVARCHAR(500), diemDonThucTe NVARCHAR(500), gioDiThucTe DATETIME,
          gioTraThucTe DATETIME, giaDongHo DECIMAL(18, 2), truChenhLech DECIMAL(18, 2),
          thuChenhLech DECIMAL(18, 2), kmDongHo DECIMAL(10, 2), kmVuot DECIMAL(10, 2),
          donGiaVuot DECIMAL(18, 2), truyThuVuotKm DECIMAL(18, 2), gioChoThucTe DECIMAL(10, 2),
          vuotCho DECIMAL(10, 2), truyThuVuotGioCho DECIMAL(18, 2), phanTramKhuyenMai DECIMAL(10, 2),
          soTienKhuyenMai DECIMAL(18, 2), truyThuNhapThucThu DECIMAL(18, 2), thanhTien DECIMAL(18, 2),
          thucThuLaiXe DECIMAL(18, 2), ghiChuGoc NVARCHAR(500), khachDoiTuong NVARCHAR(255),
          loaiHinhHopTac NVARCHAR(100), hinhThucKinhDoanh NVARCHAR(100), loaiChecker NVARCHAR(50),
          baiXe NVARCHAR(100)
        ) j;` : ''}

        ${appDiff.delIds.length > 0 ? `DELETE d FROM [data-checker].[dbo].[appKhachHang] d INNER JOIN OPENJSON(@delAppJson) j ON d.id = CAST(j.[value] AS BIGINT);` : ''}
        ${appDiff.toInsert.length > 0 ? `
        INSERT INTO [data-checker].[dbo].[appKhachHang] (
          idCuocApp, sdtKhachHang, kmTrenApp, sdtLaiXe, soHieuXe, tienApp,
          thoiDiemDatXe, ghiChu, diemDiThucTe, diemDenThucTe, mucChenhLechChoPhep,
          giaDongHo, KmDongHo, chenhLechThucTe, trangThaiThu, truyThuApp,
          truApp, thanhTien, khuyenMaiApDung,
          hoTenKh, trangThaiGoc, diaDiemApp, thoiGianGop, loaiDichVu,
          loaiHinhHopTac, hinhThucKinhDoanh, loaiChecker, baiXe,
          ngayDoiSoat, thoiGianChot, nguoiChot
        )
        SELECT
          j.idCuocApp, j.sdtKhachHang, j.kmTrenApp, j.sdtLaiXe, j.soHieuXe, j.tienApp,
          j.thoiDiemDatXe, j.ghiChu, j.diemDiThucTe, j.diemDenThucTe, j.mucChenhLechChoPhep,
          j.giaDongHo, j.KmDongHo, j.chenhLechThucTe, j.trangThaiThu, j.truyThuApp,
          j.truApp, j.thanhTien, j.khuyenMaiApDung,
          j.hoTenKh, j.trangThaiGoc, j.diaDiemApp, j.thoiGianGop, j.loaiDichVu,
          j.loaiHinhHopTac, j.hinhThucKinhDoanh,
          j.loaiChecker, j.baiXe, @ngayDoiSoat, GETDATE(), @nguoiChot
        FROM OPENJSON(@jsonApp) WITH (
          idCuocApp NVARCHAR(100), sdtKhachHang NVARCHAR(50), kmTrenApp DECIMAL(10, 2),
          sdtLaiXe NVARCHAR(50), soHieuXe NVARCHAR(50), tienApp DECIMAL(18, 2),
          thoiDiemDatXe DATETIME, ghiChu NVARCHAR(255), diemDiThucTe NVARCHAR(500),
          diemDenThucTe NVARCHAR(500), mucChenhLechChoPhep NVARCHAR(50), giaDongHo DECIMAL(18, 2),
          KmDongHo DECIMAL(10, 2), chenhLechThucTe DECIMAL(10, 2), trangThaiThu NVARCHAR(100),
          truyThuApp DECIMAL(18, 2), truApp DECIMAL(18, 2), thanhTien DECIMAL(18, 2),
          khuyenMaiApDung DECIMAL(18, 2),
          hoTenKh NVARCHAR(150), trangThaiGoc NVARCHAR(100), diaDiemApp NVARCHAR(500),
          thoiGianGop NVARCHAR(200), loaiDichVu NVARCHAR(150),
          loaiHinhHopTac NVARCHAR(100), hinhThucKinhDoanh NVARCHAR(100),
          loaiChecker NVARCHAR(50), baiXe NVARCHAR(100)
        ) j;` : ''}

        ${vnpDiff.delIds.length > 0 ? `DELETE d FROM [data-checker].[dbo].[appVNPAY] d INNER JOIN OPENJSON(@delVnpJson) j ON d.id = CAST(j.[value] AS BIGINT);` : ''}
        ${vnpDiff.toInsert.length > 0 ? `
        INSERT INTO [data-checker].[dbo].[appVNPAY] (
          idCuocApp, sdtKhachHang, kmTrenApp, sdtLaiXe, soHieuXe, tienApp,
          thoiDiemDatXe, ghiChu, diemDiThucTe, diemDenThucTe, mucChenhLechChoPhep,
          giaDongHo, KmDongHo, chenhLechThucTe, trangThaiThu, truyThuApp,
          truApp, thanhTien, khuyenMaiApDung,
          idDoiTac, idCongTy, tenKhachHang, hinhThucThanhToan, trangThaiThanhToan,
          maLaiXe, bienKiemSoat, trangThaiChuyenDi, diemDonVnpay, diemTraVnpay, dichVu,
          loaiHinhHopTac, hinhThucKinhDoanh, loaiChecker, baiXe,
          ngayDoiSoat, thoiGianChot, nguoiChot
        )
        SELECT
          j.idCuocApp, j.sdtKhachHang, j.kmTrenApp, j.sdtLaiXe, j.soHieuXe, j.tienApp,
          j.thoiDiemDatXe, j.ghiChu, j.diemDiThucTe, j.diemDenThucTe, j.mucChenhLechChoPhep,
          j.giaDongHo, j.KmDongHo, j.chenhLechThucTe, j.trangThaiThu, j.truyThuApp,
          j.truApp, j.thanhTien, j.khuyenMaiApDung,
          j.idDoiTac, j.idCongTy, j.tenKhachHang, j.hinhThucThanhToan, j.trangThaiThanhToan,
          j.maLaiXe, j.bienKiemSoat, j.trangThaiChuyenDi, j.diemDonVnpay, j.diemTraVnpay, j.dichVu,
          j.loaiHinhHopTac, j.hinhThucKinhDoanh,
          j.loaiChecker, j.baiXe, @ngayDoiSoat, GETDATE(), @nguoiChot
        FROM OPENJSON(@jsonVnp) WITH (
          idCuocApp NVARCHAR(100), sdtKhachHang NVARCHAR(50), kmTrenApp DECIMAL(10, 2),
          sdtLaiXe NVARCHAR(50), soHieuXe NVARCHAR(50), tienApp DECIMAL(18, 2),
          thoiDiemDatXe DATETIME, ghiChu NVARCHAR(255), diemDiThucTe NVARCHAR(500),
          diemDenThucTe NVARCHAR(500), mucChenhLechChoPhep NVARCHAR(50), giaDongHo DECIMAL(18, 2),
          KmDongHo DECIMAL(10, 2), chenhLechThucTe DECIMAL(10, 2), trangThaiThu NVARCHAR(100),
          truyThuApp DECIMAL(18, 2), truApp DECIMAL(18, 2), thanhTien DECIMAL(18, 2),
          khuyenMaiApDung DECIMAL(18, 2),
          idDoiTac NVARCHAR(100), idCongTy NVARCHAR(100), tenKhachHang NVARCHAR(150),
          hinhThucThanhToan NVARCHAR(100), trangThaiThanhToan NVARCHAR(100),
          maLaiXe NVARCHAR(50), bienKiemSoat NVARCHAR(50), trangThaiChuyenDi NVARCHAR(100),
          diemDonVnpay NVARCHAR(500), diemTraVnpay NVARCHAR(500), dichVu NVARCHAR(150),
          loaiHinhHopTac NVARCHAR(100), hinhThucKinhDoanh NVARCHAR(100),
          loaiChecker NVARCHAR(50), baiXe NVARCHAR(100)
        ) j;` : ''}
      `);
    };

    const [, dtSync] = await Promise.all([
      syncAllFiveTripTables(),
      dongBoDuLieuDoanhThuDataChecker(pool, {
        ngayDoiSoat,
        targetBaiXes: cleanTargetBaiXes.length > 0 ? cleanTargetBaiXes : null,
        precalculatedRows,
      }),
    ]);

    if (!dtSync.success) {
      throw new Error(dtSync.error || 'Lỗi khi đồng bộ bảng duLieuDoanhThu');
    }

    return {
      success: true,
      targetBaiXes: cleanTargetBaiXes.length > 0 ? cleanTargetBaiXes : null,
      counts: {
        tongHopCuocXeDongHo: outDh.length,
        xanhSM: outXsm.length,
        hopDong: outHd.length,
        appKhachHang: outApp.length,
        appVNPAY: outVnp.length,
        duLieuDoanhThu: dtSync.count,
      },
      durationMs: Date.now() - t0,
    };
  } catch (err: any) {
    console.error('Lỗi đồng bộ chốt doanh thu sang data-checker:', err);
    return {
      success: false,
      targetBaiXes: cleanTargetBaiXes.length > 0 ? cleanTargetBaiXes : null,
      counts: {
        tongHopCuocXeDongHo: 0,
        xanhSM: 0,
        hopDong: 0,
        appKhachHang: 0,
        appVNPAY: 0,
        duLieuDoanhThu: 0,
      },
      durationMs: Date.now() - t0,
      error: err?.message || String(err),
    };
  }
}
