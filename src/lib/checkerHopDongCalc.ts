import type { VehicleScopeSql } from './autoMatchAllSources';
/**
 * Module tính toán Truy thu Hợp Đồng / Tour và Doanh Thu Thực Tế
 * 
 * Quy tắc nghiệp vụ theo yêu cầu:
 * 1. 1 cuốc đồng hồ tương ứng với 1 hợp đồng.
 * 2. Nếu 1 số tài đăng ký trùng hợp đồng tại gần 1 thời điểm thì chỉ lấy hợp đồng đăng ký sau cùng, các hợp đồng khác hủy.
 * 3. Nếu kilomet đồng hồ (km có khách) so với kilomet đăng ký trên hợp đồng:
 *    - Nếu đi thực tế ít hơn hoặc bằng KM đăng ký (ví dụ đăng ký 30km nhưng đi < 30km): Vẫn thu đủ 100% theo giá hợp đồng (không giảm trừ).
 *    - Nếu đi vượt kilomet đăng ký: Chỉ tính truy thu cho phần kilomet vượt trội:
 *      + Xe 5 chỗ (hoặc xe 4 chỗ): 8.500 đ/km
 *      + Xe 7 chỗ: 10.500 đ/km
 * 4. Nếu giờ chờ thực tế vượt giờ chờ quy định trên hợp đồng:
 *    - Quy đổi theo mỗi tiếng 50.000 đ.
 *    - Quy ước mức vượt trong 1 tiếng:
 *      + 0 - 15 phút: Miễn phí (0 đ)
 *      + 16 - 35 phút: Truy thu 25.000 đ
 *      + 36 - 60 phút: Truy thu 50.000 đ
 * 5. Doanh thu thực tế = Giá HĐ + Truy thu KM vượt + Truy thu Giờ chờ vượt.
 *    (Nếu không có HĐ thì Doanh thu thực tế = Thành tiền đồng hồ thô).
 */

import { invalidateCheckerCache } from './checkerCache';
import {
  isStrictSecondCkMatchShift,
  buildStrict1To1CkDhMatchSql,
} from './ckDhMatchSql';

export interface HopDongInputInfo {
  maHopDong: string;
  giaHopDong: number;
  kmQuyDinh?: number | null;
  gioChoQuyDinh?: number | null;
  soCho?: string | null;
  khachDoiTuong?: string | null; // Cột 'Khách BV - Bến Tàu' (giảm 15%)
  thoiGianBatDau?: Date | string | null;
  thoiGianKetThuc?: Date | string | null;
  tienKhuyenMai?: number | null; // Tiền khuyến mãi tùy chỉnh (nếu = 0 là chỉnh về 0 do gian lận)
  isGianLan?: boolean | null;    // Đánh dấu phát hiện gian lận
  lyDoHuyKhuyenMai?: string | null; // Lý do hủy KM
  nguoiSuaKhuyenMai?: string | null; // Người chỉnh sửa khuyến mãi thủ công (nếu null thì tự động tính lại 15% BV trên Tổng = Giá HĐ + Phụ thu)
  caDoiSoat?: string | null;
  loaiHopDong?: string | null;
  soTai?: string | null;
  khuVuc?: string | null;
}

export function isHopDongChienLuocPhuQuoc(
  hopDong?: { loaiHopDong?: string | null; soTai?: string | null; khuVuc?: string | null } | null,
  soHieuDh?: string | null
): boolean {
  if (!hopDong) return false;
  const loaiHd = String(hopDong.loaiHopDong || '').toLowerCase();
  const isChienLuoc = loaiHd.includes('chiến lược') || loaiHd.includes('chien luoc');
  if (!isChienLuoc) return false;
  const soTai = String(hopDong.soTai || '').toUpperCase();
  const soHieu = String(soHieuDh || '').toUpperCase();
  const khuVuc = String(hopDong.khuVuc || '').toLowerCase();
  return soTai.startsWith('PQ') || soHieu.startsWith('PQ') || khuVuc.includes('phú quốc') || khuVuc.includes('phu quoc');
}

export interface TinhToanHopDongResult {
  hasHopDong: boolean;
  isHuyKhongDu20Km?: boolean; // Hủy do không đủ 20km (KM thực tế < 20km)
  maHopDong?: string | null;
  giaHopDong?: number | null; // Giá hợp đồng gốc đăng ký (không giảm 15% ở giá HĐ)
  giaHopDongGoc?: number | null; // Giá gốc trước giảm
  isGiam15?: boolean; // Có được giảm 15% không
  tienGiam15?: number; // Số tiền giảm 15% tính trên tổng (Giá HĐ + Phụ thu)
  tienKhuyenMai?: number | null; // Tiền khuyến mãi tùy chỉnh
  isGianLan?: boolean; // Có phát hiện gian lận không
  lyDoHuyKhuyenMai?: string | null;
  khachDoiTuong?: string | null;
  soCho?: string | null;
  kmQuyDinh?: number | null;
  gioChoQuyDinh?: number | null;
  kmThucTe: number; // KM thực tế đã làm tròn (Math.round: ví dụ 24.12 -> 24; 24.52 -> 25)
  kmThucTeGoc: number; // KM thực tế nguyên bản chưa làm tròn
  kmVuot: number;
  donGiaKm: number;
  tienTruyThuKm: number;
  thoiGianChoThucTe: number;
  phutChoVuot: number;
  tienTruyThuGioCho: number;
  tienTruyThuChenhLech?: number; // Truy thu chênh lệch LX nhập nếu thực thu > tính toán
  hasNhapThucThu?: boolean;      // Hợp đồng có nhập thực thu
  thucThu?: number | null;
  thanhTienDongHo?: number | null;
  tongTruyThu: number;
  doanhThuThucTe: number; // = (giaHopDongGoc + tongTruyThu) - tienGiam15 (Nếu hủy < 20km thì = thanhTienDongHo)
  doanhThuHopDong: number; // Doanh thu tính theo hợp đồng: nếu hủy (< 20km hoặc isHuy) hoặc tính theo Xanh SM thì = 0
  ghiChuTruyThu?: string;
}

/**
 * Kiểm tra xem hợp đồng có tag ở cột Khách BV - Bến Tàu để áp dụng chính sách giảm 15%
 */
export function isKhachBvBenTauGiam15(khachDoiTuong?: string | null): boolean {
  if (!khachDoiTuong) return false;
  const s = String(khachDoiTuong).trim();
  if (!s || s === '—' || s === '-' || s.toLowerCase() === 'null' || s.toLowerCase() === 'undefined') {
    return false;
  }
  return true;
}

export function tinhToanTruyThuHopDong(params: {
  thanhTienDongHo: number;
  kmThucTe: number;
  thoiGianChoThucTe: number;
  hopDong?: HopDongInputInfo | null;
  batDau?: Date | string | null;
  ketThuc?: Date | string | null;
  thucThu?: number | null;
  isTinhTheoXanhSm?: boolean;
  isHuy?: boolean;
}): TinhToanHopDongResult {
  const { thanhTienDongHo, kmThucTe, thoiGianChoThucTe, hopDong, batDau, ketThuc, thucThu, isTinhTheoXanhSm, isHuy } = params;
  const kmThucTeGoc = Number(kmThucTe || 0);
  const kmThucTeLamTron = Math.round(kmThucTeGoc);

  const thucThuVal = thucThu != null && Number(thucThu) > 0 ? Number(thucThu) : null;
  // Trạng thái nhập: nếu có số thực thu và khác thành tiền đồng hồ thô > 1đ thì coi là 'Có nhập'
  const hasNhapThucThu = Boolean(
    hopDong &&
    thucThuVal != null &&
    thanhTienDongHo != null &&
    Math.abs(thucThuVal - thanhTienDongHo) > 1
  );

  if (!hopDong || !hopDong.maHopDong) {
    return {
      hasHopDong: false,
      isHuyKhongDu20Km: false,
      kmThucTe: kmThucTeLamTron,
      kmThucTeGoc,
      kmVuot: 0,
      donGiaKm: 0,
      tienTruyThuKm: 0,
      thoiGianChoThucTe,
      phutChoVuot: 0,
      tienTruyThuGioCho: 0,
      tienTruyThuChenhLech: 0,
      hasNhapThucThu: false,
      thucThu: thucThuVal,
      tongTruyThu: 0,
      doanhThuThucTe: thanhTienDongHo,
      doanhThuHopDong: 0,
    };
  }

  const giaHopDongGoc = Number(hopDong.giaHopDong || 0);
  const kmQuyDinh = hopDong.kmQuyDinh != null ? Number(hopDong.kmQuyDinh) : 0;
  const gioChoQuyDinh = hopDong.gioChoQuyDinh != null ? Number(hopDong.gioChoQuyDinh) : 0;
  const soChoStr = String(hopDong.soCho || '5').toLowerCase();

  // Kiểm tra giảm giá 15% cho khách BV - Bến Tàu hoặc can thiệp khuyến mãi thủ công
  let effectiveKhachDoiTuong = hopDong.khachDoiTuong;
  let effectiveTienKhuyenMai = hopDong.tienKhuyenMai;
  if (effectiveTienKhuyenMai === undefined && typeof effectiveKhachDoiTuong === 'string') {
    const mOverride = effectiveKhachDoiTuong.match(/\[OVERRIDE_KM:(\d+)\]/);
    if (mOverride) {
      effectiveTienKhuyenMai = Number(mOverride[1]);
      effectiveKhachDoiTuong = effectiveKhachDoiTuong.replace(/\s*\[OVERRIDE_KM:\d+\]/, '').trim();
    }
  }
  const hasTagKhachBv = isKhachBvBenTauGiam15(effectiveKhachDoiTuong);
  const isLegacyShift = Boolean(hopDong.caDoiSoat && String(hopDong.caDoiSoat).slice(0, 10) <= '2026-11-23');
  const hasManualKmEdit = Boolean(
    isLegacyShift ||
    (hopDong.nguoiSuaKhuyenMai && String(hopDong.nguoiSuaKhuyenMai).trim() !== '') ||
    hopDong.isGianLan ||
    (effectiveTienKhuyenMai !== null && effectiveTienKhuyenMai !== undefined && Number(effectiveTienKhuyenMai) === 0 && hasTagKhachBv) ||
    (effectiveTienKhuyenMai !== null && effectiveTienKhuyenMai !== undefined && !hasTagKhachBv)
  );
  const hasOverrideKhuyenMai = hasManualKmEdit && effectiveTienKhuyenMai !== null && effectiveTienKhuyenMai !== undefined;
  const isGianLan = Boolean(hopDong.isGianLan || (hasOverrideKhuyenMai && Number(effectiveTienKhuyenMai) === 0 && hasTagKhachBv));

  // QUY TẮC: Hợp đồng đã hủy hoặc ưu tiên tính GSM thì các thông số tham chiếu phải về 0 hết
  if (isHuy || isTinhTheoXanhSm) {
    return {
      hasHopDong: true,
      isHuyKhongDu20Km: false,
      maHopDong: hopDong.maHopDong,
      giaHopDong: giaHopDongGoc,
      giaHopDongGoc,
      isGiam15: false,
      tienGiam15: 0,
      tienKhuyenMai: hopDong.tienKhuyenMai,
      isGianLan: false,
      lyDoHuyKhuyenMai: hopDong.lyDoHuyKhuyenMai,
      khachDoiTuong: hopDong.khachDoiTuong,
      soCho: hopDong.soCho,
      kmQuyDinh,
      gioChoQuyDinh,
      kmThucTe: 0,
      kmThucTeGoc: 0,
      kmVuot: 0,
      donGiaKm: 0,
      tienTruyThuKm: 0,
      thoiGianChoThucTe: 0,
      phutChoVuot: 0,
      tienTruyThuGioCho: 0,
      tienTruyThuChenhLech: 0,
      hasNhapThucThu: false,
      thucThu: 0,
      thanhTienDongHo: 0,
      tongTruyThu: 0,
      doanhThuThucTe: 0,
      doanhThuHopDong: 0,
      ghiChuTruyThu: isHuy ? 'Hợp đồng đã hủy' : 'Ưu tiên tính theo Xanh SM',
    };
  }

  // QUY TẮC: Các cuốc hợp đồng mà có kilomet thực tế dưới 20km (làm tròn < 20 km)
  // thì hủy do không đủ 20km -> các thông số tham chiếu về 0 hết, doanh thu HĐ = 0
  // NGOẠI LỆ: Riêng các hợp đồng chiến lược ở Phú Quốc thì không đủ 20km cũng chấp nhận tính hợp đồng hợp lệ
  const isChienLuocPq = isHopDongChienLuocPhuQuoc(hopDong);
  const isHuyKhongDu20Km = !isChienLuocPq && kmThucTeLamTron < 20;
  if (isHuyKhongDu20Km) {
    return {
      hasHopDong: true,
      isHuyKhongDu20Km: true,
      maHopDong: hopDong.maHopDong,
      giaHopDong: giaHopDongGoc,
      giaHopDongGoc,
      isGiam15: false,
      tienGiam15: 0,
      tienKhuyenMai: hopDong.tienKhuyenMai,
      isGianLan,
      lyDoHuyKhuyenMai: hopDong.lyDoHuyKhuyenMai,
      khachDoiTuong: hopDong.khachDoiTuong,
      soCho: hopDong.soCho,
      kmQuyDinh,
      gioChoQuyDinh,
      kmThucTe: 0,
      kmThucTeGoc: 0,
      kmVuot: 0,
      donGiaKm: 0,
      tienTruyThuKm: 0,
      thoiGianChoThucTe: 0,
      phutChoVuot: 0,
      tienTruyThuGioCho: 0,
      tienTruyThuChenhLech: 0,
      hasNhapThucThu: false,
      thucThu: 0,
      thanhTienDongHo: 0,
      tongTruyThu: 0,
      doanhThuThucTe: 0,
      doanhThuHopDong: 0,
      ghiChuTruyThu: 'Hủy do không đủ 20km',
    };
  }

  // 1. Tính truy thu KM vượt:
  // - Phú Quốc: Xe 7 chỗ 12.500 đ/km, Xe 5 chỗ 10.500 đ/km
  // - Các khu vực khác: Xe 7 chỗ 10.500 đ/km, Xe 5 chỗ 8.500 đ/km
  // KM tham chiếu được làm tròn số nguyên (ví dụ 24.12 -> 24; 24.52 -> 25)
  // Nếu đăng ký ví dụ 30km mà đi không đủ 30km (nhưng >= 19.5km): vẫn thu đủ theo hợp đồng, kmVuot = 0
  const isPhuQuoc = Boolean(
    (hopDong.soTai && String(hopDong.soTai).toUpperCase().startsWith('PQ')) ||
    (hopDong.khuVuc && /phú quốc|phu quoc|^pq$/i.test(String(hopDong.khuVuc)))
  );
  const is7Cho = soChoStr.includes('7');
  const donGiaKm = isPhuQuoc ? (is7Cho ? 12500 : 10500) : (is7Cho ? 10500 : 8500);
  const kmVuot = kmQuyDinh > 0 ? Math.max(0, kmThucTeLamTron - kmQuyDinh) : 0;
  const tienTruyThuKm = Math.round(kmVuot * donGiaKm);

function parseDateToTimestamp(val: any): number {
  if (!val) return 0;
  if (val instanceof Date) return isNaN(val.getTime()) ? 0 : val.getTime();
  if (typeof val === 'number') {
    if (val > 30000 && val < 60000) return (val - 25569) * 86400 * 1000 - 7 * 3600 * 1000;
    return val;
  }
  const str = String(val).trim();
  if (!str || str === '—' || str === '-') return 0;

  // 1. ISO có timezone Z hoặc offset (+07:00)
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}[T\s]\d{1,2}:\d{1,2}(?::\d{1,2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(str)) {
    const d = new Date(str);
    return isNaN(d.getTime()) ? 0 : d.getTime();
  }

  // 2. ISO không có timezone -> giờ VN (UTC+7)
  const mIso = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T\s](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/);
  if (mIso) {
    return Date.UTC(parseInt(mIso[1], 10), parseInt(mIso[2], 10) - 1, parseInt(mIso[3], 10), parseInt(mIso[4], 10), parseInt(mIso[5], 10), mIso[6] ? parseInt(mIso[6], 10) : 0) - 7 * 3600 * 1000;
  }

  // 3. Định dạng Việt Nam: DD/MM/YYYY HH:mm:ss -> giờ VN (UTC+7)
  const mVn = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (mVn) {
    return Date.UTC(parseInt(mVn[3], 10), parseInt(mVn[2], 10) - 1, parseInt(mVn[1], 10), mVn[4] ? parseInt(mVn[4], 10) : 0, mVn[5] ? parseInt(mVn[5], 10) : 0, mVn[6] ? parseInt(mVn[6], 10) : 0) - 7 * 3600 * 1000;
  }

  // 4. Định dạng giờ thuần túy: HH:mm hoặc HH:mm:ss
  const mTime = str.match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/);
  if (mTime) {
    const h = parseInt(mTime[1], 10);
    const m = parseInt(mTime[2], 10);
    const s = mTime[3] ? parseInt(mTime[3], 10) : 0;
    return (h * 3600 + m * 60 + s) * 1000;
  }

  const d = new Date(str);
  return isNaN(d.getTime()) ? 0 : d.getTime();
}

  // 2. Tính truy thu Giờ chờ vượt:
  // QUY TẮC NGHIỆP VỤ:
  // - Bất cứ hợp đồng nào của Phú Quốc (isPhuQuoc): giờ chờ đều được tính bằng thời gian kết thúc - thời gian bắt đầu,
  //   chứ không lấy giờ chờ trực tiếp trên cuốc xe nữa.
  // - Đối với hợp đồng có giờ chờ quy định 24 (is24hContract): cũng tính theo thời gian kết thúc - thời gian bắt đầu.
  // - Các khu vực khác: Lấy giờ chờ trực tiếp trên cuốc xe (thoiGianChoThucTe).
  // - Nếu đi quá giờ chờ quy định thì tính phụ thu: 0-15p miễn phí, 16-35p: 25.000đ, 36-60p: 50.000đ (và mỗi tiếng tròn là 50.000đ).
  const is24hContract = gioChoQuyDinh === 24;
  let phutChoVuot = 0;
  let thoiGianThucTeSuDung = thoiGianChoThucTe;

  if (isPhuQuoc || is24hContract) {
    const startTimeRaw = batDau || hopDong.thoiGianBatDau;
    const endTimeRaw = ketThuc || hopDong.thoiGianKetThuc;

    if (startTimeRaw && endTimeRaw) {
      const startTime = parseDateToTimestamp(startTimeRaw);
      const endTime = parseDateToTimestamp(endTimeRaw);
      if (startTime > 0 && endTime > 0) {
        let diffMs = endTime - startTime;
        if (diffMs < 0 && diffMs > -24 * 3600 * 1000) {
          diffMs += 24 * 3600 * 1000; // Xử lý cuốc chạy qua nửa đêm
        }
        if (diffMs >= 0) {
          const tongPhutThucTe = Math.round(diffMs / 60000);
          thoiGianThucTeSuDung = tongPhutThucTe;
          const phutChoQd = is24hContract ? (24 * 60) : Math.round(gioChoQuyDinh * 60);
          phutChoVuot = Math.max(0, tongPhutThucTe - phutChoQd);
        }
      }
    }
  } else {
    const phutChoQuyDinh = Math.round(gioChoQuyDinh * 60);
    phutChoVuot = Math.max(0, thoiGianChoThucTe - phutChoQuyDinh);
  }

  let tienTruyThuGioCho = 0;
  if (phutChoVuot > 0) {
    const soTiengTron = Math.floor(phutChoVuot / 60);
    const phutLe = phutChoVuot % 60;
    let phuPhiLe = 0;
    if (phutLe >= 36) {
      phuPhiLe = 50000;
    } else if (phutLe >= 16) {
      phuPhiLe = 25000;
    } else {
      phuPhiLe = 0; // 0 - 15 phút miễn phí
    }
    tienTruyThuGioCho = soTiengTron * 50000 + phuPhiLe;
  }

  const baseTongTruyThu = tienTruyThuKm + tienTruyThuGioCho;

  // QUY TẮC: sau khi tính phụ thu ra được số tổng (Giá HĐ + Phụ thu) rồi mới giảm KM
  const tongTienTruocGiam = giaHopDongGoc + baseTongTruyThu;
  let tienGiam15 = 0;
  let isGiam15 = false;

  if (hasOverrideKhuyenMai) {
    tienGiam15 = Math.max(0, Number(effectiveTienKhuyenMai || 0));
    isGiam15 = tienGiam15 > 0;
  } else if (hasTagKhachBv) {
    // Làm tròn đến hàng nghìn: từ 500 làm tròn lên, dưới 500 làm tròn xuống
    tienGiam15 = Math.round((tongTienTruocGiam * 0.15) / 1000) * 1000;
    isGiam15 = true;
  }

  const baseDoanhThu = tongTienTruocGiam - tienGiam15;

  // QUY TẮC MỚI: Đối với các hợp đồng có nhập, nếu giá tính ra được mức doanh thu thực tế thấp hơn số thực thu tài xế tự nhập
  // thì truy thu thêm phần chênh lệch đó, nếu cao hơn thì thu theo số tính được.
  let tienTruyThuChenhLech = 0;
  let doanhThuThucTe = baseDoanhThu;

  if (hasNhapThucThu && thucThuVal != null && baseDoanhThu < thucThuVal) {
    tienTruyThuChenhLech = thucThuVal - baseDoanhThu;
    doanhThuThucTe = thucThuVal;
  }

  const tongTruyThu = baseTongTruyThu + tienTruyThuChenhLech;

  let ghiChuTruyThu = '';
  const parts: string[] = [];
  if (kmVuot > 0) {
    parts.push(`Vượt ${kmVuot} km (${donGiaKm.toLocaleString('vi-VN')} đ/km) = +${tienTruyThuKm.toLocaleString('vi-VN')} đ`);
  }
  if (phutChoVuot > 0 && tienTruyThuGioCho > 0) {
    if (is24hContract) {
      const soTieng = Math.floor(phutChoVuot / 60);
      const phutDu = phutChoVuot % 60;
      const vuotStr = soTieng > 0 ? `${soTieng}h${phutDu > 0 ? phutDu + 'p' : ''}` : `${phutDu}p`;
      parts.push(`Đi quá 24h (+${vuotStr}) = +${tienTruyThuGioCho.toLocaleString('vi-VN')} đ`);
    } else {
      parts.push(`Chờ vượt ${phutChoVuot}p = +${tienTruyThuGioCho.toLocaleString('vi-VN')} đ`);
    }
  }
  if (isGianLan) {
    parts.push(`Phát hiện gian lận: Tiền KM về 0 đ${hopDong.lyDoHuyKhuyenMai ? ' (' + hopDong.lyDoHuyKhuyenMai + ')' : ''}`);
  } else if (isGiam15) {
    parts.push(`Giảm 15% Khách BV-Bến Tàu (-${tienGiam15.toLocaleString('vi-VN')} đ trên tổng ${tongTienTruocGiam.toLocaleString('vi-VN')} đ)`);
  } else if (hasOverrideKhuyenMai && tienGiam15 === 0) {
    parts.push(`Tiền khuyến mãi chỉnh về 0 đ${hopDong.lyDoHuyKhuyenMai ? ' (' + hopDong.lyDoHuyKhuyenMai + ')' : ''}`);
  }
  if (tienTruyThuChenhLech > 0 && thucThuVal != null) {
    parts.push(`Truy thu chênh lệch LX nhập (+${tienTruyThuChenhLech.toLocaleString('vi-VN')} đ) do thực thu (${thucThuVal.toLocaleString('vi-VN')} đ) > tính toán (${baseDoanhThu.toLocaleString('vi-VN')} đ)`);
  }
  ghiChuTruyThu = parts.join('; ');

  return {
    hasHopDong: true,
    isHuyKhongDu20Km: false,
    maHopDong: hopDong.maHopDong,
    giaHopDong: giaHopDongGoc,
    giaHopDongGoc,
    isGiam15,
    tienGiam15,
    tienKhuyenMai: hopDong.tienKhuyenMai,
    isGianLan,
    lyDoHuyKhuyenMai: hopDong.lyDoHuyKhuyenMai,
    khachDoiTuong: hopDong.khachDoiTuong,
    soCho: hopDong.soCho,
    kmQuyDinh,
    gioChoQuyDinh,
    kmThucTe: kmThucTeLamTron,
    kmThucTeGoc,
    kmVuot,
    donGiaKm,
    tienTruyThuKm,
    thoiGianChoThucTe: thoiGianThucTeSuDung,
    phutChoVuot,
    tienTruyThuGioCho,
    tienTruyThuChenhLech,
    hasNhapThucThu,
    thucThu: thucThuVal,
    tongTruyThu,
    doanhThuThucTe,
    doanhThuHopDong: (isHuy || isTinhTheoXanhSm) ? 0 : doanhThuThucTe,
    ghiChuTruyThu,
  };
}

/**
 * Đồng bộ tất cả cuốc xe đồng hồ với hợp đồng tour và số liệu cuốc khách:
 * 1. Cập nhật thời gian chờ & thực thu từ số liệu cuốc khách sang cuốc đồng hồ.
 * 2. Giữ nguyên cuốc xe được gán thủ công (isManualHopDong = 1) và tính lại truy thu theo số liệu mới.
 * 3. Dò tự động 1 - 1 cho các cuốc chưa gán thủ công:
 *    - Ưu tiên hợp đồng đăng ký sau cùng (ORDER BY h.id DESC, h.thoiGianBatDau DESC), hủy các hợp đồng trùng trước đó.
 *    - Mỗi cuốc đồng hồ chỉ tương ứng 1 hợp đồng duy nhất.
 *    - Tính toán truy thu vượt km (5c = 8500, 7c = 10500) và vượt giờ chờ (50k/tiếng, 0-15p miễn phí, 16-35p: 25k, 36-60p: 50k).
 */
export async function dongBoTatCaCuocXeHopDong(
  pool: any,
  ngayDoiSoat?: string,
  congTyId?: number | null,
  vehicleScope?: VehicleScopeSql | null
) {
  try {
    const startWindow = ngayDoiSoat ? new Date(`${ngayDoiSoat} 05:00:00`) : null;
    const nextDate = ngayDoiSoat ? new Date(new Date(ngayDoiSoat).getTime() + 24 * 60 * 60 * 1000).toISOString().split('T')[0] : null;
    const endWindow = nextDate ? new Date(`${nextDate} 05:00:00`) : null;

    const dhCoScope =
      congTyId === 1 ? "AND soHieu LIKE 'AG%'"
      : congTyId === 2 ? "AND (soHieu LIKE 'RG%' OR soHieu LIKE 'KG%' OR soHieu LIKE 'TH%')"
      : congTyId === 3 ? "AND (soHieu LIKE 'VL%' OR soHieu LIKE 'CT%')"
      : congTyId === 4 ? "AND (soHieu LIKE 'BL%' OR soHieu LIKE 'ST%' OR soHieu LIKE 'HG%')"
      : congTyId === 5 ? "AND (soHieu LIKE 'CM%' OR (soHieu <> '' AND soHieu NOT LIKE '[A-Z]%'))"
      : congTyId === 6 ? "AND soHieu LIKE 'PQ%'"
      : '';
    const vDhNoAlias = vehicleScope?.hasScope ? ` AND ${vehicleScope.dhNoAlias}` : '';
    const vDhAlias = vehicleScope?.hasScope ? ` AND ${vehicleScope.dhAlias}` : '';
    const vHdNoAlias = vehicleScope?.hasScope ? ` AND ${vehicleScope.hdNoAlias}` : '';
    const vHdAlias = vehicleScope?.hasScope ? ` AND ${vehicleScope.hdAlias}` : '';
    const dhAliasScope = dhCoScope.replace(/\bsoHieu\b/g, 'dh.soHieu') + vDhAlias;
    const hdCoScope = dhCoScope.replace(/\bsoHieu\b/g, 'soTai') + vHdNoAlias;
    const hdAliasScope = dhCoScope.replace(/\bsoHieu\b/g, 'h.soTai') + vHdAlias;
    const hasCa = Boolean(ngayDoiSoat);
    const caVcExpr = `CAST(@caDoiSoat AS VARCHAR(20))`;
    const dhWindowWhere = (hasCa ? `caDoiSoat = ${caVcExpr}` : `1=1`) + vDhNoAlias;
    const dhAliasWindowWhere = (hasCa ? `dh.caDoiSoat = ${caVcExpr}` : `1=1`) + vDhAlias;
    const hdAliasWindowWhere = (hasCa ? `h.caDoiSoat = ${caVcExpr}` : `1=1`) + vHdAlias;

    // 0. Tự động giải phóng các hợp đồng có cuocDongHoId nhưng cuốc đồng hồ đã bị xóa khỏi hệ thống
    try {
      const cleanReq = pool.request();
      cleanReq.input('caDoiSoat', ngayDoiSoat || null);
      await cleanReq.query(`
        UPDATE [checker-namthang].[dbo].[duLieuHopDongTour]
        SET cuocDongHoId = NULL, daDoDuoc = 0
        WHERE cuocDongHoId IS NOT NULL 
          AND ${hasCa ? `caDoiSoat = ${caVcExpr}` : `1=1`}
          AND NOT EXISTS (SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) WHERE dh.id = cuocDongHoId);
      `);
    } catch (cleanErr) {
      console.warn('Lỗi khi dọn orphaned cuocDongHoId:', cleanErr);
    }

    // 1. Cập nhật thoiGianCho & thucThu từ soLieuCuocKhachChot sang duLieuCuocDongHo (giới hạn theo caDoiSoat) theo chuẩn 1 - 1 matching
    const step1Req = pool.request();
    step1Req.input('caDoiSoat', ngayDoiSoat || null);
    step1Req.input('startWindow', startWindow);
    step1Req.input('endWindow', endWindow);
    await step1Req.query(`
      DROP TABLE IF EXISTS #FilteredCk;
      DROP TABLE IF EXISTS #FilteredDh;
      DROP TABLE IF EXISTS #MatchedCkDh;

      SELECT id, soHieu, bienKiemSoat, thoiGianCho, thucThu, batDau, ketThuc, thanhTien, kmCoKhach,
             CAST(ISNULL(REPLACE(soHieu, 'CM', ''), '') AS NVARCHAR(50)) AS cleanSoTai,
             CAST(ISNULL(REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', ''), '') AS NVARCHAR(50)) AS cleanBienSo
      INTO #FilteredCk
      FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] WITH (NOLOCK)
      WHERE isLatest = 1
        AND ${hasCa ? `ngayDoiSoat = CAST(@caDoiSoat AS DATE)` : `1=1`}
        ${dhCoScope}
        ${vDhNoAlias.replace(/\bbienSo\b/g, 'bienKiemSoat')};

      CREATE NONCLUSTERED INDEX IX_TempCk_ST ON #FilteredCk(cleanSoTai, batDau, ketThuc);
      CREATE NONCLUSTERED INDEX IX_TempCk_BS ON #FilteredCk(cleanBienSo, batDau, ketThuc);

      SELECT id, soHieu, bienSo, batDau, ketThuc, thanhTien, kmCoKhach,
             CAST(ISNULL(REPLACE(soHieu, 'CM', ''), '') AS NVARCHAR(50)) AS cleanSoTai,
             CAST(ISNULL(REPLACE(REPLACE(REPLACE(bienSo, '-', ''), '.', ''), ' ', ''), '') AS NVARCHAR(50)) AS cleanBienSo
      INTO #FilteredDh
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK)
      WHERE ${dhWindowWhere}
        ${dhCoScope};

      CREATE NONCLUSTERED INDEX IX_TempDh_ST ON #FilteredDh(cleanSoTai, batDau, ketThuc);
      CREATE NONCLUSTERED INDEX IX_TempDh_BS ON #FilteredDh(cleanBienSo, batDau, ketThuc);

      ${
        isStrictSecondCkMatchShift(ngayDoiSoat)
          ? buildStrict1To1CkDhMatchSql({
              dhTable: '#FilteredDh',
              ckTable: '#FilteredCk',
              dhSoHieuCol: 'cleanSoTai',
              dhBksCol: 'cleanBienSo',
              ckSoHieuCol: 'cleanSoTai',
              ckBksCol: 'cleanBienSo',
              ckKeyCol: 'id',
              ngayDoiSoat,
              outputTempTable: '#MatchedCkDh',
            })
          : `;WITH CandidateCkDh AS (
        SELECT dh.id, dh.batDau AS dhBatDau, dh.ketThuc AS dhKetThuc, dh.thanhTien AS dhThanhTien, dh.kmCoKhach AS dhKmCoKhach,
               ck.id AS ckId, ck.thoiGianCho, ck.thucThu, ck.batDau, ck.ketThuc, ck.thanhTien AS ckThanhTien, ck.kmCoKhach AS ckKmCoKhach
        FROM #FilteredDh dh
        INNER JOIN #FilteredCk ck ON ck.cleanSoTai <> '' AND ck.cleanSoTai = dh.cleanSoTai
          AND ck.batDau >= DATEADD(HOUR, -3, dh.batDau) AND ck.batDau <= DATEADD(HOUR, 3, dh.batDau)
        UNION
        SELECT dh.id, dh.batDau AS dhBatDau, dh.ketThuc AS dhKetThuc, dh.thanhTien AS dhThanhTien, dh.kmCoKhach AS dhKmCoKhach,
               ck.id AS ckId, ck.thoiGianCho, ck.thucThu, ck.batDau, ck.ketThuc, ck.thanhTien AS ckThanhTien, ck.kmCoKhach AS ckKmCoKhach
        FROM #FilteredDh dh
        INNER JOIN #FilteredCk ck ON ck.cleanBienSo <> '' AND ck.cleanBienSo = dh.cleanBienSo
          AND ck.batDau >= DATEADD(HOUR, -3, dh.batDau) AND ck.batDau <= DATEADD(HOUR, 3, dh.batDau)
      )
      SELECT 
        p.id AS dhId,
        p.thoiGianCho AS newThoiGianCho,
        p.thucThu AS newThucThu,
        p.batDau AS newCkBatDau,
        p.ketThuc AS newCkKetThuc
      INTO #MatchedCkDh
      FROM (
        SELECT 
          c.id,
          c.thoiGianCho,
          c.thucThu,
          c.batDau,
          c.ketThuc,
          ROW_NUMBER() OVER (
            PARTITION BY c.id 
            ORDER BY 
              CASE WHEN ABS(DATEDIFF(MINUTE, c.dhKetThuc, c.ketThuc)) <= 5 THEN 0 ELSE 1 END ASC,
              ISNULL(ABS(DATEDIFF(MINUTE, c.dhKetThuc, c.ketThuc)), 999999) ASC,
              ABS(DATEDIFF(MINUTE, c.dhBatDau, c.batDau)) ASC
          ) AS rn_dh,
          ROW_NUMBER() OVER (
            PARTITION BY c.ckId 
            ORDER BY 
              CASE WHEN ABS(DATEDIFF(MINUTE, c.dhKetThuc, c.ketThuc)) <= 5 THEN 0 ELSE 1 END ASC,
              ISNULL(ABS(DATEDIFF(MINUTE, c.dhKetThuc, c.ketThuc)), 999999) ASC,
              ABS(DATEDIFF(MINUTE, c.dhBatDau, c.batDau)) ASC
          ) AS rn_ck
        FROM CandidateCkDh c
        WHERE (
            ABS(DATEDIFF(MINUTE, c.dhBatDau, c.batDau)) <= 45
            OR ABS(DATEDIFF(MINUTE, c.dhKetThuc, c.ketThuc)) <= 30
            OR (
              ABS(DATEDIFF(MINUTE, c.dhKetThuc, c.ketThuc)) <= 90
              AND (
                ABS(ISNULL(c.dhThanhTien, 0) - ISNULL(c.ckThanhTien, 0)) <= 1000
                OR ABS(ISNULL(c.dhKmCoKhach, 0) - ISNULL(c.ckKmCoKhach, 0)) <= 0.5
              )
            )
          )
      ) AS p
      WHERE rn_dh = 1 AND rn_ck = 1;`
      }

      UPDATE dh
      SET dh.thoiGianCho = m.newThoiGianCho,
          dh.thucThu = m.newThucThu,
          dh.ckBatDau = m.newCkBatDau,
          dh.ckKetThuc = m.newCkKetThuc
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
      INNER JOIN #MatchedCkDh m ON m.dhId = dh.id
      WHERE ISNULL(dh.thoiGianCho, -1) <> ISNULL(m.newThoiGianCho, -1)
         OR ISNULL(dh.thucThu, -1) <> ISNULL(m.newThucThu, -1)
         OR dh.ckBatDau IS NULL
         ${isStrictSecondCkMatchShift(ngayDoiSoat) ? `OR ISNULL(dh.ckBatDau, '1900-01-01') <> ISNULL(m.newCkBatDau, '1900-01-01')` : ''}
         OR (dh.caDoiSoat > '2026-11-26' AND ISNULL(dh.ckKetThuc, '1900-01-01') <> ISNULL(m.newCkKetThuc, '1900-01-01'));

      DROP TABLE IF EXISTS #FilteredCk;
      DROP TABLE IF EXISTS #FilteredDh;
      DROP TABLE IF EXISTS #MatchedCkDh;
    `);

    // 2. Tính lại cho các cuốc đã được user gán thủ công (isManualHopDong = 1)
    const manualCuocsReq = pool.request();
    manualCuocsReq.input('caDoiSoat', ngayDoiSoat || null);
    manualCuocsReq.input('startWindow', startWindow);
    manualCuocsReq.input('endWindow', endWindow);
    const manualCuocsRes = await manualCuocsReq.query(`
      SELECT 
        dh.id,
        dh.maHopDong,
        dh.batDau,
        dh.ketThuc,
        dh.ckBatDau,
        dh.ckKetThuc,
        ISNULL(dh.thanhTien, 0) AS thanhTien,
        ISNULL(dh.kmCoKhach, 0) AS kmCoKhach,
        ISNULL(dh.thoiGianCho, 0) AS thoiGianCho,
        dh.thucThu,
        h.id AS hdId,
        h.giaHopDong,
        h.kmQuyDinh,
        h.gioChoQuyDinh,
        h.soCho,
        h.khachDoiTuong,
        h.thoiGianBatDau,
        h.thoiGianKetThuc,
        h.tienKhuyenMai,
        h.isGianLan,
        h.lyDoHuyKhuyenMai,
        h.nguoiSuaKhuyenMai,
        h.caDoiSoat,
        h.loaiHopDong,
        h.soTai,
        h.khuVuc,
        dh.soHieu
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
      LEFT JOIN [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK) ON h.maHopDong = dh.maHopDong
      WHERE dh.isManualHopDong = 1 
        AND dh.maHopDong IS NOT NULL
        AND ${dhAliasWindowWhere}
        ${dhAliasScope};
    `);

    // Batch update cho cuốc gán thủ công bằng OPENJSON siêu tốc
    const manualItems = manualCuocsRes.recordset;
    if (manualItems.length > 0) {
      const manualUpdateItems = manualItems.map((r: any) => {
        const calc = tinhToanTruyThuHopDong({
          thanhTienDongHo: Number(r.thanhTien || 0),
          kmThucTe: Number(r.kmCoKhach || 0),
          thoiGianChoThucTe: Number(r.thoiGianCho || 0),
          batDau: r.ckBatDau || r.batDau || r.thoiGianBatDau,
          ketThuc: r.ckKetThuc || r.ketThuc || r.thoiGianKetThuc,
          thucThu: r.thucThu != null ? Number(r.thucThu) : null,
          hopDong: {
            maHopDong: r.maHopDong,
            giaHopDong: Number(r.giaHopDong || 0),
            kmQuyDinh: r.kmQuyDinh != null ? Number(r.kmQuyDinh) : null,
            gioChoQuyDinh: r.gioChoQuyDinh != null ? Number(r.gioChoQuyDinh) : null,
            soCho: r.soCho,
            khachDoiTuong: r.khachDoiTuong,
            thoiGianBatDau: r.thoiGianBatDau,
            thoiGianKetThuc: r.thoiGianKetThuc,
            tienKhuyenMai: r.tienKhuyenMai != null ? Number(r.tienKhuyenMai) : null,
            isGianLan: Boolean(r.isGianLan),
            lyDoHuyKhuyenMai: r.lyDoHuyKhuyenMai,
            nguoiSuaKhuyenMai: r.nguoiSuaKhuyenMai || null,
            caDoiSoat: r.caDoiSoat || ngayDoiSoat || null,
            loaiHopDong: r.loaiHopDong,
            soTai: r.soTai || r.soHieu,
            khuVuc: r.khuVuc,
          },
        });
        const isPq = Boolean(
          (r.soTai && String(r.soTai).toUpperCase().startsWith('PQ')) ||
          (r.soHieu && String(r.soHieu).toUpperCase().startsWith('PQ')) ||
          (r.khuVuc && /phú quốc|phu quoc|^pq$/i.test(String(r.khuVuc)))
        );
        return {
          id: r.id,
          hdId: r.hdId || null,
          maHopDong: calc.maHopDong,
          giaHopDong: calc.giaHopDong,
          kmVuot: calc.kmVuot,
          tienTruyThuKm: calc.tienTruyThuKm,
          phutChoVuot: calc.phutChoVuot,
          tienTruyThuGioCho: calc.tienTruyThuGioCho,
          thoiGianChoThucTe: calc.thoiGianChoThucTe,
          isPhuQuoc: isPq ? 1 : 0,
          is24h: r.gioChoQuyDinh === 24 ? 1 : 0,
          tienTruyThuChenhLech: calc.tienTruyThuChenhLech || 0,
          tongTruyThu: calc.tongTruyThu,
          doanhThuThucTe: calc.doanhThuThucTe,
          isHuy: calc.isHuyKhongDu20Km ? 1 : 0,
          tienKhuyenMai: Number(calc.tienGiam15 || calc.tienKhuyenMai || 0),
        };
      });

      const mReq = pool.request();
      mReq.input('jsonPayload', JSON.stringify(manualUpdateItems));
      await mReq.query(`
        SET NOCOUNT ON;
        UPDATE dh
        SET dh.maHopDong = j.maHopDong,
            dh.maCuoc = j.maHopDong,
            dh.giaHopDong = j.giaHopDong,
            dh.kmVuot = j.kmVuot,
            dh.tienTruyThuKm = j.tienTruyThuKm,
            dh.phutChoVuot = j.phutChoVuot,
            dh.tienTruyThuGioCho = j.tienTruyThuGioCho,
            dh.thoiGianCho = v.targetTgc,
            dh.tienTruyThuChenhLech = j.tienTruyThuChenhLech,
            dh.tongTruyThu = j.tongTruyThu,
            dh.doanhThuThucTe = v.targetDttt,
            dh.loaiCuoc = v.targetLoaiCuoc
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
        INNER JOIN OPENJSON(@jsonPayload) WITH (
            id INT,
            maHopDong NVARCHAR(50),
            giaHopDong DECIMAL(18,2),
            kmVuot DECIMAL(10,2),
            tienTruyThuKm DECIMAL(18,2),
            phutChoVuot DECIMAL(10,2),
            tienTruyThuGioCho DECIMAL(18,2),
            thoiGianChoThucTe DECIMAL(10,2),
            isPhuQuoc INT,
            is24h INT,
            tienTruyThuChenhLech DECIMAL(18,2),
            tongTruyThu DECIMAL(18,2),
            doanhThuThucTe DECIMAL(18,2),
            isHuy BIT
        ) j ON dh.id = j.id
        CROSS APPLY (
          SELECT
            CASE WHEN (j.isPhuQuoc = 1 OR j.is24h = 1) THEN j.thoiGianChoThucTe ELSE dh.thoiGianCho END AS targetTgc,
            CASE 
              WHEN (dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL) THEN dh.doanhThuThucTe
              WHEN (j.isHuy = 1 OR j.doanhThuThucTe = 0) AND dh.idCuocApp IS NOT NULL THEN COALESCE(
                (SELECT TOP 1 NULLIF(a.doanhThuThucTe, 0) FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK) WHERE a.id = dh.idCuocApp OR a.cuocDongHoId = dh.id),
                NULLIF(dh.doanhThuThucTe, 0),
                dh.thanhTien
              )
              WHEN (j.isHuy = 1 OR j.doanhThuThucTe = 0) THEN dh.thanhTien
              ELSE j.doanhThuThucTe
            END AS targetDttt,
            CASE
              WHEN dh.idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
              WHEN dh.idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
              ELSE N'Cuốc hợp đồng'
            END AS targetLoaiCuoc
        ) v
        WHERE ISNULL(dh.maHopDong, N'') <> ISNULL(j.maHopDong, N'')
           OR ISNULL(dh.maCuoc, N'') <> ISNULL(j.maHopDong, N'')
           OR ABS(ISNULL(dh.giaHopDong, -1) - ISNULL(j.giaHopDong, -1)) > 0.01
           OR ABS(ISNULL(dh.kmVuot, -1) - ISNULL(j.kmVuot, -1)) > 0.01
           OR ABS(ISNULL(dh.tienTruyThuKm, -1) - ISNULL(j.tienTruyThuKm, -1)) > 0.01
           OR ABS(ISNULL(dh.phutChoVuot, -1) - ISNULL(j.phutChoVuot, -1)) > 0.01
           OR ABS(ISNULL(dh.tienTruyThuGioCho, -1) - ISNULL(j.tienTruyThuGioCho, -1)) > 0.01
           OR ABS(ISNULL(dh.thoiGianCho, -1) - ISNULL(v.targetTgc, -1)) > 0.01
           OR ABS(ISNULL(dh.tienTruyThuChenhLech, -1) - ISNULL(j.tienTruyThuChenhLech, -1)) > 0.01
           OR ABS(ISNULL(dh.tongTruyThu, -1) - ISNULL(j.tongTruyThu, -1)) > 0.01
           OR ABS(ISNULL(dh.doanhThuThucTe, -1) - ISNULL(v.targetDttt, -1)) > 0.01
           OR ISNULL(dh.loaiCuoc, N'') <> v.targetLoaiCuoc;

        UPDATE h
        SET h.daDoDuoc = 1,
            h.cuocDongHoId = j.id,
            h.tienKhuyenMai = v.targetKm,
            h.ghiChu = v.targetGhiChu
        FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
        INNER JOIN OPENJSON(@jsonPayload) WITH (
            id INT,
            hdId INT,
            isHuy BIT,
            tienKhuyenMai DECIMAL(18,2)
        ) j ON h.id = j.hdId
        LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh_ref WITH (NOLOCK) ON dh_ref.id = j.id
        CROSS APPLY (
          SELECT
            CASE WHEN j.tienKhuyenMai > 0 THEN j.tienKhuyenMai ELSE h.tienKhuyenMai END AS targetKm,
            CASE 
              WHEN dh_ref.idXanhSm IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh_ref.orderIdXanhSm)), '') IS NOT NULL THEN
                CASE
                  WHEN h.ghiChu IS NULL OR LTRIM(RTRIM(h.ghiChu)) = '' THEN N'Huỷ do trùng cuốc xanh SM'
                  WHEN CHARINDEX(N'Huỷ do trùng cuốc xanh SM', h.ghiChu) > 0 THEN h.ghiChu
                  ELSE h.ghiChu + N'; Huỷ do trùng cuốc xanh SM'
                END
              WHEN dh_ref.idCuocVnpay IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh_ref.maCuocVnpay)), '') IS NOT NULL THEN
                CASE
                  WHEN h.ghiChu IS NULL OR LTRIM(RTRIM(h.ghiChu)) = '' THEN N'Huỷ do trùng cuốc VNPAY'
                  WHEN CHARINDEX(N'Huỷ do trùng cuốc VNPAY', h.ghiChu) > 0 THEN h.ghiChu
                  ELSE h.ghiChu + N'; Huỷ do trùng cuốc VNPAY'
                END
              WHEN j.isHuy = 1 THEN 
                CASE 
                  WHEN h.ghiChu IS NULL OR LTRIM(RTRIM(h.ghiChu)) = '' THEN N'Hủy do không đủ 20km'
                  WHEN CHARINDEX(N'Hủy do không đủ 20km', h.ghiChu) > 0 THEN h.ghiChu
                  ELSE h.ghiChu + N'; Hủy do không đủ 20km'
                END
              ELSE NULLIF(LTRIM(RTRIM(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc xanh SM', ''), N'Huỷ do trùng cuốc xanh SM', ''), N'; Huỷ do trùng cuốc VNPAY', ''), N'Huỷ do trùng cuốc VNPAY', ''), N'; Hủy do không đủ 20km', ''), N'Hủy do không đủ 20km', ''))), N'')
            END AS targetGhiChu
        ) v
        WHERE j.hdId IS NOT NULL
          AND (
            ISNULL(h.daDoDuoc, 0) <> 1
            OR ISNULL(h.cuocDongHoId, -1) <> j.id
            OR ABS(ISNULL(h.tienKhuyenMai, -1) - ISNULL(v.targetKm, -1)) > 0.01
            OR ISNULL(h.ghiChu, N'') <> ISNULL(v.targetGhiChu, N'')
          );
      `);
    }

    // Giữ nguyên 100% các cặp hợp đồng đã dò khớp của phiên làm việc cũ (<= 2026-11-24)
    const preserveExistingHdMatches = Boolean(
      ngayDoiSoat && /^\d{4}-\d{2}-\d{2}$/.test(ngayDoiSoat) && ngayDoiSoat <= '2026-11-24'
    );

    // 3. Dò khớp tự động 1-1 trên TempDB (NOLOCK, 0 khóa bảng thật; KHÔNG reset daDoDuoc/cuocDongHoId trước khi tính xong)
    const autoMatchesReq = pool.request();
    autoMatchesReq.input('caDoiSoat', ngayDoiSoat || null);
    autoMatchesReq.input('startWindow', startWindow);
    autoMatchesReq.input('endWindow', endWindow);
    const autoMatchesRes = await autoMatchesReq.query(`
      DROP TABLE IF EXISTS #FilteredDh4;
      DROP TABLE IF EXISTS #FilteredHd4;
      DROP TABLE IF EXISTS #CandidateHdPairs;
      DROP TABLE IF EXISTS #FinalMatchedHds;

      SELECT id, batDau, ketThuc, ckBatDau, ckKetThuc, thanhTien, kmCoKhach, thoiGianCho, thucThu, soHieu, bienSo,
             idXanhSm, orderIdXanhSm, idCuocVnpay, maCuocVnpay,
             COALESCE(ckBatDau, batDau) AS effectiveBatDau,
             COALESCE(ckKetThuc, ketThuc) AS effectiveKetThuc,
             CAST(ISNULL(REPLACE(soHieu, 'CM', ''), '') AS NVARCHAR(50)) AS cleanSoTai,
             CAST(ISNULL(REPLACE(REPLACE(REPLACE(bienSo, '-', ''), '.', ''), ' ', ''), '') AS NVARCHAR(50)) AS cleanBienSo
      INTO #FilteredDh4
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK)
      WHERE ISNULL(isManualHopDong, 0) = 0
        AND ISNULL(isTruCuoc, 0) = 0
        AND (ISNULL(kmCoKhach, 0) >= 10 OR soHieu LIKE 'PQ%')
        AND ${dhWindowWhere}
        ${dhCoScope}
        ${preserveExistingHdMatches ? `AND NOT EXISTS (
          SELECT 1 FROM [checker-namthang].[dbo].[duLieuHopDongTour] eh WITH (NOLOCK)
          WHERE eh.cuocDongHoId = [checker-namthang].[dbo].[duLieuCuocDongHo].id
            AND ISNULL(eh.daDoDuoc, 0) = 1
            AND ISNULL(eh.isHuy, 0) = 0
        )` : ''};

      CREATE NONCLUSTERED INDEX IX_TempDh4_ST ON #FilteredDh4(cleanSoTai, effectiveBatDau);
      CREATE NONCLUSTERED INDEX IX_TempDh4_BS ON #FilteredDh4(cleanBienSo, effectiveBatDau);

      SELECT id, maHopDong, giaHopDong, kmQuyDinh, gioChoQuyDinh, soCho, khachDoiTuong, thoiGianBatDau, thoiGianKetThuc, tienKhuyenMai, isGianLan, lyDoHuyKhuyenMai, nguoiSuaKhuyenMai, caDoiSoat, soTai, bienKiemSoat, loaiHopDong, khuVuc,
             ISNULL(isQua5h, 0) AS isQua5h,
             CAST(ISNULL(REPLACE(soTai, 'CM', ''), '') AS NVARCHAR(50)) AS cleanSoTai,
             CAST(ISNULL(REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', ''), '') AS NVARCHAR(50)) AS cleanBienSo
      INTO #FilteredHd4
      FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
      WHERE ISNULL(h.isHuy, 0) = 0
        AND NOT (ISNULL(h.isQua5h, 0) = 1 AND h.ngayGoc IS NOT NULL AND h.caDoiSoat <> h.ngayGoc AND (@caDoiSoat IS NOT NULL AND h.ngayGoc = ${caVcExpr}))
        AND ${hdAliasWindowWhere}
        ${hdAliasScope}
        ${preserveExistingHdMatches ? 'AND ISNULL(h.daDoDuoc, 0) = 0 AND h.cuocDongHoId IS NULL' : ''}
        AND NOT EXISTS (
          SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocDongHo] mDh WITH (NOLOCK)
          WHERE mDh.maHopDong = h.maHopDong AND mDh.isManualHopDong = 1
        );

      CREATE NONCLUSTERED INDEX IX_TempHd4_ST ON #FilteredHd4(cleanSoTai, thoiGianBatDau);
      CREATE NONCLUSTERED INDEX IX_TempHd4_BS ON #FilteredHd4(cleanBienSo, thoiGianBatDau);

      SELECT
        u.*,
        CASE
          WHEN ROUND(ISNULL(u.kmCoKhach, 0), 0) >= 20
            OR ((u.loaiHopDong LIKE N'%chiến lược%' OR u.loaiHopDong LIKE N'%chien luoc%') AND (u.soTai LIKE 'PQ%' OR u.soHieu LIKE 'PQ%' OR u.khuVuc LIKE N'%Phú Quốc%' OR u.khuVuc LIKE N'%Phu Quoc%'))
          THEN 1
          ELSE 0
        END AS isEnoughKm,
        CASE
          WHEN u.effectiveKetThuc IS NULL OR u.effectiveKetThuc >= u.thoiGianBatDau THEN 1
          ELSE 0
        END AS isNotEndedBeforeReg,
        CASE
          WHEN u.idXanhSm IS NULL AND NULLIF(LTRIM(RTRIM(ISNULL(u.orderIdXanhSm, ''))), '') IS NULL
           AND u.idCuocVnpay IS NULL AND NULLIF(LTRIM(RTRIM(ISNULL(u.maCuocVnpay, ''))), '') IS NULL
          THEN 1
          ELSE 0
        END AS isNotAppPriority,
        DATEDIFF(MINUTE, u.thoiGianBatDau, u.effectiveBatDau) AS signedDiffMin,
        ABS(DATEDIFF(MINUTE, u.effectiveBatDau, u.thoiGianBatDau)) AS absDiffMin,
        ABS(ISNULL(u.kmCoKhach, 0) - ISNULL(u.kmQuyDinh, 0)) AS kmDiff
      INTO #CandidateHdPairs
      FROM (
        SELECT
          dh.id AS cuocId, dh.batDau, dh.ketThuc, dh.ckBatDau, dh.ckKetThuc, dh.effectiveBatDau, dh.effectiveKetThuc,
          dh.thanhTien, dh.kmCoKhach, dh.thoiGianCho, dh.thucThu, dh.soHieu,
          dh.idXanhSm, dh.orderIdXanhSm, dh.idCuocVnpay, dh.maCuocVnpay,
          h.id AS hdId, h.maHopDong, h.giaHopDong, h.kmQuyDinh, h.gioChoQuyDinh,
          h.soCho, h.khachDoiTuong, h.thoiGianBatDau, h.thoiGianKetThuc,
          h.tienKhuyenMai, h.isGianLan, h.lyDoHuyKhuyenMai, h.nguoiSuaKhuyenMai, h.caDoiSoat, h.loaiHopDong, h.soTai, h.khuVuc, h.isQua5h
        FROM #FilteredDh4 dh
        INNER JOIN #FilteredHd4 h ON h.cleanSoTai <> '' AND h.cleanSoTai = dh.cleanSoTai
        UNION
        SELECT
          dh.id AS cuocId, dh.batDau, dh.ketThuc, dh.ckBatDau, dh.ckKetThuc, dh.effectiveBatDau, dh.effectiveKetThuc,
          dh.thanhTien, dh.kmCoKhach, dh.thoiGianCho, dh.thucThu, dh.soHieu,
          dh.idXanhSm, dh.orderIdXanhSm, dh.idCuocVnpay, dh.maCuocVnpay,
          h.id AS hdId, h.maHopDong, h.giaHopDong, h.kmQuyDinh, h.gioChoQuyDinh,
          h.soCho, h.khachDoiTuong, h.thoiGianBatDau, h.thoiGianKetThuc,
          h.tienKhuyenMai, h.isGianLan, h.lyDoHuyKhuyenMai, h.nguoiSuaKhuyenMai, h.caDoiSoat, h.loaiHopDong, h.soTai, h.khuVuc, h.isQua5h
        FROM #FilteredDh4 dh
        INNER JOIN #FilteredHd4 h ON h.cleanBienSo <> '' AND h.cleanBienSo = dh.cleanBienSo
      ) u
      WHERE (
        ABS(DATEDIFF(MINUTE, u.effectiveBatDau, u.thoiGianBatDau)) <= 45
        OR (
          (ROUND(ISNULL(u.kmCoKhach, 0), 0) >= 20 OR ((u.loaiHopDong LIKE N'%chiến lược%' OR u.loaiHopDong LIKE N'%chien luoc%') AND (u.soTai LIKE 'PQ%' OR u.soHieu LIKE 'PQ%' OR u.khuVuc LIKE N'%Phú Quốc%' OR u.khuVuc LIKE N'%Phu Quoc%')))
          AND (u.effectiveKetThuc IS NULL OR u.effectiveKetThuc >= u.thoiGianBatDau)
          AND DATEDIFF(MINUTE, u.thoiGianBatDau, u.effectiveBatDau) BETWEEN -20 AND 60
        )
        OR (
          u.isQua5h = 1
          AND (
            ABS(DATEDIFF(MINUTE, u.effectiveBatDau, u.thoiGianBatDau)) <= 120
            OR (
              u.ckBatDau IS NULL
              AND DATEPART(HOUR, u.batDau) = 5
              AND DATEPART(MINUTE, u.batDau) <= 5
              AND u.thoiGianBatDau <= u.ketThuc
              AND DATEDIFF(MINUTE, u.thoiGianBatDau, u.batDau) BETWEEN -60 AND 720
            )
          )
        )
      );

      SELECT TOP 0
        cuocId, batDau, ketThuc, ckBatDau, ckKetThuc,
        thanhTien, kmCoKhach, thoiGianCho, thucThu, soHieu,
        hdId, maHopDong, giaHopDong, kmQuyDinh, gioChoQuyDinh,
        soCho, khachDoiTuong, thoiGianBatDau, thoiGianKetThuc,
        tienKhuyenMai, isGianLan, lyDoHuyKhuyenMai, nguoiSuaKhuyenMai, caDoiSoat, loaiHopDong, soTai, khuVuc
      INTO #FinalMatchedHds
      FROM #CandidateHdPairs;

      -- Ghép 1-1 đa vòng (5 vòng) theo thứ tự ưu tiên thông minh:
      -- 1) Ưu tiên cuốc đủ >= 20km (hoặc HĐ chiến lược PQ) thay vì cuốc lẻ ngắn < 20km làm hủy hợp đồng
      -- 2) Ưu tiên cuốc chưa kết thúc trước thời điểm đăng ký hợp đồng (isNotEndedBeforeReg = 1)
      -- 3) Ưu tiên cuốc không trùng Xanh SM / VNPAY (isNotAppPriority = 1)
      -- 4) Ưu tiên cuốc bắt đầu trong khoảng [-15 phút, +45 phút] quanh giờ đăng ký HĐ
      -- 5) Khoảng cách thời gian gần nhất (absDiffMin ASC) & Độ khớp KM (kmDiff ASC)
      DECLARE @hdPass INT = 1;
      WHILE @hdPass <= 5
      BEGIN
        ;WITH RankedHds AS (
          SELECT
            c.*,
            ROW_NUMBER() OVER (
              PARTITION BY c.cuocId
              ORDER BY
                c.isEnoughKm DESC,
                c.isNotEndedBeforeReg DESC,
                c.isNotAppPriority DESC,
                CASE WHEN c.signedDiffMin BETWEEN -15 AND 45 THEN 0 WHEN c.absDiffMin <= 45 THEN 1 ELSE 2 END ASC,
                c.absDiffMin ASC,
                c.kmDiff ASC,
                c.hdId DESC, c.thoiGianBatDau DESC
            ) AS rnTripToContract,
            ROW_NUMBER() OVER (
              PARTITION BY c.hdId
              ORDER BY
                c.isEnoughKm DESC,
                c.isNotEndedBeforeReg DESC,
                c.isNotAppPriority DESC,
                CASE WHEN c.signedDiffMin BETWEEN -15 AND 45 THEN 0 WHEN c.absDiffMin <= 45 THEN 1 ELSE 2 END ASC,
                c.absDiffMin ASC,
                c.kmDiff ASC,
                c.cuocId DESC
            ) AS rnContractToTrip
          FROM #CandidateHdPairs c
          WHERE NOT EXISTS (SELECT 1 FROM #FinalMatchedHds f WHERE f.cuocId = c.cuocId OR f.hdId = c.hdId)
        )
        INSERT INTO #FinalMatchedHds (
          cuocId, batDau, ketThuc, ckBatDau, ckKetThuc,
          thanhTien, kmCoKhach, thoiGianCho, thucThu, soHieu,
          hdId, maHopDong, giaHopDong, kmQuyDinh, gioChoQuyDinh,
          soCho, khachDoiTuong, thoiGianBatDau, thoiGianKetThuc,
          tienKhuyenMai, isGianLan, lyDoHuyKhuyenMai, nguoiSuaKhuyenMai, caDoiSoat, loaiHopDong, soTai, khuVuc
        )
        SELECT
          cuocId, batDau, ketThuc, ckBatDau, ckKetThuc,
          thanhTien, kmCoKhach, thoiGianCho, thucThu, soHieu,
          hdId, maHopDong, giaHopDong, kmQuyDinh, gioChoQuyDinh,
          soCho, khachDoiTuong, thoiGianBatDau, thoiGianKetThuc,
          tienKhuyenMai, isGianLan, lyDoHuyKhuyenMai, nguoiSuaKhuyenMai, caDoiSoat, loaiHopDong, soTai, khuVuc
        FROM RankedHds
        WHERE rnTripToContract = 1 AND rnContractToTrip = 1;

        IF @@ROWCOUNT = 0 BREAK;
        SET @hdPass = @hdPass + 1;
      END

      SELECT * FROM #FinalMatchedHds;

      DROP TABLE IF EXISTS #FinalMatchedHds;
      DROP TABLE IF EXISTS #CandidateHdPairs;
      DROP TABLE IF EXISTS #FilteredDh4;
      DROP TABLE IF EXISTS #FilteredHd4;
    `);

    // 4. Tính toán truy thu cho các cuốc khớp tự động và CẬP NHẬT NGUYÊN TỬ (ATOMIC DIFF-UPDATE) trong 1 Transaction ngắn
    const autoItems = autoMatchesRes.recordset || [];
    const autoUpdateItems = autoItems.map((r: any) => {
      const calc = tinhToanTruyThuHopDong({
        thanhTienDongHo: Number(r.thanhTien || 0),
        kmThucTe: Number(r.kmCoKhach || 0),
        thoiGianChoThucTe: Number(r.thoiGianCho || 0),
        batDau: r.ckBatDau || r.batDau || r.thoiGianBatDau,
        ketThuc: r.ckKetThuc || r.ketThuc || r.thoiGianKetThuc,
        thucThu: r.thucThu != null ? Number(r.thucThu) : null,
        hopDong: {
          maHopDong: r.maHopDong,
          giaHopDong: Number(r.giaHopDong || 0),
          kmQuyDinh: r.kmQuyDinh != null ? Number(r.kmQuyDinh) : null,
          gioChoQuyDinh: r.gioChoQuyDinh != null ? Number(r.gioChoQuyDinh) : null,
          soCho: r.soCho,
          khachDoiTuong: r.khachDoiTuong,
          thoiGianBatDau: r.thoiGianBatDau,
          thoiGianKetThuc: r.thoiGianKetThuc,
          tienKhuyenMai: r.tienKhuyenMai != null ? Number(r.tienKhuyenMai) : null,
          isGianLan: Boolean(r.isGianLan),
          lyDoHuyKhuyenMai: r.lyDoHuyKhuyenMai,
          nguoiSuaKhuyenMai: r.nguoiSuaKhuyenMai || null,
          caDoiSoat: r.caDoiSoat || ngayDoiSoat || null,
          loaiHopDong: r.loaiHopDong,
          soTai: r.soTai || r.soHieu,
          khuVuc: r.khuVuc,
        },
      });
      const isPq = Boolean(
        (r.soTai && String(r.soTai).toUpperCase().startsWith('PQ')) ||
        (r.soHieu && String(r.soHieu).toUpperCase().startsWith('PQ')) ||
        (r.khuVuc && /phú quốc|phu quoc|^pq$/i.test(String(r.khuVuc)))
      );
      return {
        cuocId: r.cuocId,
        hdId: r.hdId,
        maHopDong: calc.maHopDong,
        giaHopDong: calc.giaHopDong,
        kmVuot: calc.kmVuot,
        tienTruyThuKm: calc.tienTruyThuKm,
        phutChoVuot: calc.phutChoVuot,
        tienTruyThuGioCho: calc.tienTruyThuGioCho,
        thoiGianChoThucTe: calc.thoiGianChoThucTe,
        isPhuQuoc: isPq ? 1 : 0,
        is24h: r.gioChoQuyDinh === 24 ? 1 : 0,
        tienTruyThuChenhLech: calc.tienTruyThuChenhLech || 0,
        tongTruyThu: calc.tongTruyThu,
        doanhThuThucTe: calc.doanhThuThucTe,
        isHuy: calc.isHuyKhongDu20Km ? 1 : 0,
        tienKhuyenMai: Number(calc.tienGiam15 || calc.tienKhuyenMai || 0),
      };
    });

    const aReq = pool.request();
    aReq.input('caDoiSoat', ngayDoiSoat || null);
    aReq.input('startWindow', startWindow);
    aReq.input('endWindow', endWindow);
    aReq.input('jsonPayload', JSON.stringify(autoUpdateItems));
    await aReq.query(`
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      DROP TABLE IF EXISTS #AutoHdTarget;
      SELECT
        cuocId, hdId, maHopDong, giaHopDong, kmVuot, tienTruyThuKm,
        phutChoVuot, tienTruyThuGioCho, thoiGianChoThucTe, isPhuQuoc, is24h,
        tienTruyThuChenhLech, tongTruyThu, doanhThuThucTe, isHuy, tienKhuyenMai
      INTO #AutoHdTarget
      FROM OPENJSON(@jsonPayload) WITH (
        cuocId INT,
        hdId INT,
        maHopDong NVARCHAR(50),
        giaHopDong DECIMAL(18,2),
        kmVuot DECIMAL(10,2),
        tienTruyThuKm DECIMAL(18,2),
        phutChoVuot DECIMAL(10,2),
        tienTruyThuGioCho DECIMAL(18,2),
        thoiGianChoThucTe DECIMAL(10,2),
        isPhuQuoc INT,
        is24h INT,
        tienTruyThuChenhLech DECIMAL(18,2),
        tongTruyThu DECIMAL(18,2),
        doanhThuThucTe DECIMAL(18,2),
        isHuy BIT,
        tienKhuyenMai DECIMAL(18,2)
      );

      CREATE NONCLUSTERED INDEX IX_AutoHdTarget_Cuoc ON #AutoHdTarget(cuocId);
      CREATE NONCLUSTERED INDEX IX_AutoHdTarget_Hd ON #AutoHdTarget(hdId);

      BEGIN TRAN;

      ${preserveExistingHdMatches ? '-- Giữ nguyên các cặp đã gán của ca <= 2026-11-24' : `
      -- 4.1. Giải phóng hợp đồng tự động cũ nay không còn trong #AutoHdTarget
      UPDATE h
      SET h.daDoDuoc = 0,
          h.cuocDongHoId = NULL,
          h.ghiChu = v.cleanGhiChu
      FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
      CROSS APPLY (
        SELECT NULLIF(LTRIM(RTRIM(
          REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
            ISNULL(h.ghiChu, N''),
            N'; Huỷ do trùng cuốc xanh SM', N''),
            N'Huỷ do trùng cuốc xanh SM', N''),
            N'; Huỷ do trùng cuốc VNPAY', N''),
            N'Huỷ do trùng cuốc VNPAY', N''),
            N'; Hủy do không đủ 20km', N''),
            N'Hủy do không đủ 20km', N'')
        )), N'') AS cleanGhiChu
      ) v
      WHERE NOT EXISTS (
        SELECT 1
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
        WHERE dh.maHopDong = h.maHopDong AND dh.isManualHopDong = 1
      )
      AND NOT EXISTS (SELECT 1 FROM #AutoHdTarget t WHERE t.hdId = h.id)
      AND ${hdAliasWindowWhere}
      AND ISNULL(h.isHuy, 0) = 0
      ${hdAliasScope}
      AND (
        ISNULL(h.daDoDuoc, 0) <> 0
        OR h.cuocDongHoId IS NOT NULL
        OR ISNULL(h.ghiChu, N'') <> ISNULL(v.cleanGhiChu, N'')
      );

      -- 4.2. Giải phóng cuốc đồng hồ tự động cũ nay không còn trong #AutoHdTarget
      UPDATE dh
      SET dh.maHopDong = NULL,
          dh.maCuoc = CASE 
            WHEN dh.idXanhSm IS NOT NULL THEN dh.orderIdXanhSm 
            WHEN dh.idCuocVnpay IS NOT NULL THEN dh.maCuocVnpay 
            WHEN dh.idCuocApp IS NOT NULL THEN dh.maCuocApp 
            ELSE NULL 
          END,
          dh.giaHopDong = NULL,
          dh.kmVuot = 0,
          dh.tienTruyThuKm = 0,
          dh.phutChoVuot = 0,
          dh.tienTruyThuGioCho = 0,
          dh.tienTruyThuChenhLech = 0,
          dh.tongTruyThu = 0,
          dh.doanhThuThucTe = CASE 
            WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL OR dh.idCuocApp IS NOT NULL THEN dh.doanhThuThucTe 
            ELSE dh.thanhTien 
          END,
          dh.loaiCuoc = CASE 
            WHEN dh.idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
            WHEN dh.idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
            WHEN dh.idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng'
            ELSE N'Cuốc lẻ'
          END
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
      WHERE ISNULL(dh.isManualHopDong, 0) = 0 
        AND dh.maHopDong IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM #AutoHdTarget t WHERE t.cuocId = dh.id)
        AND ${dhAliasWindowWhere}
        ${dhAliasScope};
      `}

      -- 4.3. Cập nhật duLieuCuocDongHo cho #AutoHdTarget (chỉ ghi dòng có thay đổi giá trị)
      UPDATE dh
      SET dh.maHopDong = j.maHopDong,
          dh.giaHopDong = j.giaHopDong,
          dh.kmVuot = j.kmVuot,
          dh.tienTruyThuKm = j.tienTruyThuKm,
          dh.phutChoVuot = j.phutChoVuot,
          dh.tienTruyThuGioCho = j.tienTruyThuGioCho,
          dh.thoiGianCho = v.targetTgc,
          dh.tienTruyThuChenhLech = j.tienTruyThuChenhLech,
          dh.tongTruyThu = j.tongTruyThu,
          dh.doanhThuThucTe = v.targetDttt,
          dh.loaiCuoc = v.targetLoaiCuoc,
          dh.maCuoc = v.targetMaCuoc
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
      INNER JOIN #AutoHdTarget j ON dh.id = j.cuocId
      CROSS APPLY (
        SELECT
          CASE WHEN (j.isPhuQuoc = 1 OR j.is24h = 1) THEN j.thoiGianChoThucTe ELSE dh.thoiGianCho END AS targetTgc,
          CASE 
            WHEN (dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL) THEN dh.doanhThuThucTe
            WHEN (j.isHuy = 1 OR j.doanhThuThucTe = 0) AND dh.idCuocApp IS NOT NULL THEN COALESCE(
              (SELECT TOP 1 NULLIF(a.doanhThuThucTe, 0) FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK) WHERE a.id = dh.idCuocApp OR a.cuocDongHoId = dh.id),
              NULLIF(dh.doanhThuThucTe, 0),
              dh.thanhTien
            )
            WHEN (j.isHuy = 1 OR j.doanhThuThucTe = 0) THEN dh.thanhTien
            ELSE j.doanhThuThucTe
          END AS targetDttt,
          CASE 
            WHEN dh.idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
            WHEN dh.idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
            ELSE N'Cuốc hợp đồng'
          END AS targetLoaiCuoc,
          COALESCE(dh.orderIdXanhSm, dh.maCuocVnpay, j.maHopDong, dh.maCuocApp) AS targetMaCuoc
      ) v
      WHERE ISNULL(dh.maHopDong, N'') <> ISNULL(j.maHopDong, N'')
         OR ABS(ISNULL(dh.giaHopDong, -1) - ISNULL(j.giaHopDong, -1)) > 0.01
         OR ABS(ISNULL(dh.kmVuot, -1) - ISNULL(j.kmVuot, -1)) > 0.01
         OR ABS(ISNULL(dh.tienTruyThuKm, -1) - ISNULL(j.tienTruyThuKm, -1)) > 0.01
         OR ABS(ISNULL(dh.phutChoVuot, -1) - ISNULL(j.phutChoVuot, -1)) > 0.01
         OR ABS(ISNULL(dh.tienTruyThuGioCho, -1) - ISNULL(j.tienTruyThuGioCho, -1)) > 0.01
         OR ABS(ISNULL(dh.thoiGianCho, -1) - ISNULL(v.targetTgc, -1)) > 0.01
         OR ABS(ISNULL(dh.tienTruyThuChenhLech, -1) - ISNULL(j.tienTruyThuChenhLech, -1)) > 0.01
         OR ABS(ISNULL(dh.tongTruyThu, -1) - ISNULL(j.tongTruyThu, -1)) > 0.01
         OR ABS(ISNULL(dh.doanhThuThucTe, -1) - ISNULL(v.targetDttt, -1)) > 0.01
         OR ISNULL(dh.loaiCuoc, N'') <> v.targetLoaiCuoc
         OR ISNULL(dh.maCuoc, N'') <> ISNULL(v.targetMaCuoc, N'');

      -- 4.4. Cập nhật duLieuHopDongTour cho #AutoHdTarget (chỉ ghi dòng có thay đổi giá trị)
      UPDATE h
      SET h.daDoDuoc = 1,
          h.cuocDongHoId = j.cuocId,
          h.tienKhuyenMai = v.targetKm,
          h.ghiChu = v.targetGhiChu
      FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
      INNER JOIN #AutoHdTarget j ON h.id = j.hdId
      LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON dh.id = j.cuocId
      CROSS APPLY (
        SELECT
          CASE WHEN j.tienKhuyenMai > 0 AND dh.idXanhSm IS NULL AND dh.idCuocVnpay IS NULL THEN j.tienKhuyenMai ELSE h.tienKhuyenMai END AS targetKm,
          CASE 
            WHEN dh.idXanhSm IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh.orderIdXanhSm)), '') IS NOT NULL THEN 
              CASE 
                WHEN h.ghiChu IS NULL OR LTRIM(RTRIM(h.ghiChu)) = '' THEN N'Huỷ do trùng cuốc xanh SM'
                WHEN CHARINDEX(N'Huỷ do trùng cuốc xanh SM', h.ghiChu) > 0 OR CHARINDEX(N'Hủy do trùng cuốc xanh SM', h.ghiChu) > 0 THEN h.ghiChu
                ELSE h.ghiChu + N'; Huỷ do trùng cuốc xanh SM'
              END
            WHEN dh.idCuocVnpay IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh.maCuocVnpay)), '') IS NOT NULL THEN 
              CASE 
                WHEN h.ghiChu IS NULL OR LTRIM(RTRIM(h.ghiChu)) = '' THEN N'Huỷ do trùng cuốc VNPAY'
                WHEN CHARINDEX(N'Huỷ do trùng cuốc VNPAY', h.ghiChu) > 0 OR CHARINDEX(N'Hủy do trùng cuốc VNPAY', h.ghiChu) > 0 THEN h.ghiChu
                ELSE h.ghiChu + N'; Huỷ do trùng cuốc VNPAY'
              END
            WHEN j.isHuy = 1 THEN 
              CASE 
                WHEN h.ghiChu IS NULL OR LTRIM(RTRIM(h.ghiChu)) = '' THEN N'Hủy do không đủ 20km'
                WHEN CHARINDEX(N'Hủy do không đủ 20km', h.ghiChu) > 0 THEN h.ghiChu
                ELSE h.ghiChu + N'; Hủy do không đủ 20km'
              END
            ELSE NULLIF(LTRIM(RTRIM(
              REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
                ISNULL(h.ghiChu, N''),
                N'; Huỷ do trùng cuốc xanh SM', N''),
                N'Huỷ do trùng cuốc xanh SM', N''),
                N'; Huỷ do trùng cuốc VNPAY', N''),
                N'Huỷ do trùng cuốc VNPAY', N''),
                N'; Hủy do không đủ 20km', N''),
                N'Hủy do không đủ 20km', N'')
            )), N'')
          END AS targetGhiChu
      ) v
      WHERE ISNULL(h.daDoDuoc, 0) <> 1
         OR ISNULL(h.cuocDongHoId, -1) <> j.cuocId
         OR ABS(ISNULL(h.tienKhuyenMai, -1) - ISNULL(v.targetKm, -1)) > 0.01
         OR ISNULL(h.ghiChu, N'') <> ISNULL(v.targetGhiChu, N'');

      COMMIT TRAN;
      DROP TABLE IF EXISTS #AutoHdTarget;
    `);

    // 5. Cập nhật phân loại loaiCuoc cho tất cả các cuốc xe đồng hồ còn lại (giới hạn theo caDoiSoat)
    const step5Req = pool.request();
    step5Req.input('caDoiSoat', ngayDoiSoat || null);
    await step5Req.query(`
      SET NOCOUNT ON;

      -- 1. Gán loại cước trực tiếp từ các liên kết thực tế đã khớp (không ghi đè theo text hinhThucThanhToan của bảng Cuốc Khách)
      UPDATE dh
      SET dh.loaiCuoc = v.targetLoaiCuoc
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
      CROSS APPLY (
        SELECT CASE 
          WHEN dh.idXanhSm IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh.orderIdXanhSm)), '') IS NOT NULL THEN N'Cuốc app Xanh SM'
          WHEN dh.idCuocVnpay IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh.maCuocVnpay)), '') IS NOT NULL THEN N'Cuốc app VNPAY'
          WHEN dh.maHopDong IS NOT NULL AND LTRIM(RTRIM(dh.maHopDong)) <> '' THEN N'Cuốc hợp đồng'
          WHEN dh.idCuocApp IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh.maCuocApp)), '') IS NOT NULL THEN N'Cuốc app khách hàng'
          WHEN dh.loaiCuoc IN (N'Trả sau', N'Trả trước') THEN dh.loaiCuoc
          ELSE N'Cuốc lẻ'
        END AS targetLoaiCuoc
      ) v
      WHERE ${hasCa ? `dh.caDoiSoat = ${caVcExpr}` : `1=1`}
        AND ISNULL(dh.loaiCuoc, N'') <> v.targetLoaiCuoc
        ${dhAliasScope};

      -- 2. QUY TẮC: Nếu cuốc xe đồng hồ đã tính theo Hợp đồng hợp lệ (ưu tiên Hợp đồng > App KH),
      -- thì toàn bộ thông số tham chiếu bên App Khách Hàng phải về 0 (chỉ ghi khi đang khác 0)
      UPDATE app
      SET app.kmThucTe = 0,
          app.giaDongHo = 0,
          app.chenhLechKm = 0,
          app.chenhLechChoPhep = NULL,
          app.isVuotNguongKm = 0,
          app.doanhThuThucTe = 0
      FROM [checker-namthang].[dbo].[duLieuCuocApp] app
      INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
        ON dh.id = app.cuocDongHoId
      OUTER APPLY (
        SELECT TOP 1 u.id, u.isHuy, u.loaiHopDong, u.soTai, u.khuVuc
        FROM (
          SELECT h1.id, h1.isHuy, h1.loaiHopDong, h1.soTai, h1.khuVuc
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] h1 WITH (NOLOCK)
          WHERE h1.cuocDongHoId = dh.id
          UNION ALL
          SELECT h2.id, h2.isHuy, h2.loaiHopDong, h2.soTai, h2.khuVuc
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] h2 WITH (NOLOCK)
          WHERE dh.maHopDong IS NOT NULL AND dh.maHopDong <> '' AND h2.maHopDong = dh.maHopDong
        ) u
        ORDER BY ISNULL(u.isHuy, 0) ASC, u.id DESC
      ) hd
      WHERE ${hasCa ? `app.caDoiSoat = ${caVcExpr}` : `1=1`}
        ${vDhAlias}
        AND dh.idXanhSm IS NULL AND dh.orderIdXanhSm IS NULL
        AND dh.idCuocVnpay IS NULL AND dh.maCuocVnpay IS NULL
        AND (dh.maHopDong IS NOT NULL OR hd.id IS NOT NULL)
        AND ISNULL(hd.isHuy, 0) = 0
        AND (
          ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20
          OR (
            (hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%')
            AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')
          )
        )
        AND (
          ISNULL(app.doanhThuThucTe, 0) <> 0
          OR ISNULL(app.kmThucTe, 0) <> 0
          OR ISNULL(app.giaDongHo, 0) <> 0
          OR app.chenhLechChoPhep IS NOT NULL
          OR ISNULL(app.isVuotNguongKm, 0) <> 0
        );
    `);

    invalidateCheckerCache();
    return {
      success: true,
      manualUpdated: manualCuocsRes.recordset.length,
      autoMatched: autoMatchesRes.recordset.length,
    };
  } catch (error: any) {
    console.error('Lỗi trong dongBoTatCaCuocXeHopDong:', error);
    throw error;
  }
}

/**
 * Tính toán lại tiền truy thu Hợp đồng (Truy thu KM, Truy thu Giờ chờ, Truy thu Thực thu chênh lệch)
 * cho tất cả các cuốc đồng hồ ĐÃ ĐƯỢC GÁN HỢP ĐỒNG trong ca đối soát (không làm mất liên kết gán tay hay tự động).
 */
export async function capNhatTruyThuHopDongDaGhep(
  pool: any,
  ngayDoiSoat?: string,
  congTyId?: number | null,
  skipCkSync: boolean = false
) {
  try {
    const startWindow = ngayDoiSoat ? new Date(`${ngayDoiSoat} 05:00:00`) : null;
    const nextDate = ngayDoiSoat ? new Date(new Date(ngayDoiSoat).getTime() + 24 * 60 * 60 * 1000).toISOString().split('T')[0] : null;
    const endWindow = nextDate ? new Date(`${nextDate} 05:00:00`) : null;

    const dhCoScope =
      congTyId === 1 ? "AND soHieu LIKE 'AG%'"
      : congTyId === 2 ? "AND (soHieu LIKE 'RG%' OR soHieu LIKE 'KG%' OR soHieu LIKE 'TH%')"
      : congTyId === 3 ? "AND (soHieu LIKE 'VL%' OR soHieu LIKE 'CT%')"
      : congTyId === 4 ? "AND (soHieu LIKE 'BL%' OR soHieu LIKE 'ST%' OR soHieu LIKE 'HG%')"
      : congTyId === 5 ? "AND (soHieu LIKE 'CM%' OR (soHieu <> '' AND soHieu NOT LIKE '[A-Z]%'))"
      : congTyId === 6 ? "AND soHieu LIKE 'PQ%'"
      : '';
    const dhAliasScope = dhCoScope.replace(/\bsoHieu\b/g, 'dh.soHieu');

    const hasCa = Boolean(ngayDoiSoat);
    const caVcExpr = `CAST(@caDoiSoat AS VARCHAR(20))`;
    const dhCapNhatWhere = hasCa ? `caDoiSoat = ${caVcExpr}` : `1=1`;
    const dhAliasCapNhatWhere = hasCa ? `dh.caDoiSoat = ${caVcExpr}` : `1=1`;

    const req = pool.request();
    req.input('caDoiSoat', ngayDoiSoat || null);
    req.input('startWindow', startWindow);
    req.input('endWindow', endWindow);

    // Đảm bảo đồng bộ thoiGianCho & thucThu từ soLieuCuocKhachChot (isLatest = 1) sang duLieuCuocDongHo trước khi tính truy thu
    if (!skipCkSync) {
    await req.query(`
      IF EXISTS (
        SELECT 1 FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] WITH (NOLOCK)
        WHERE isLatest = 1 AND ${hasCa ? `ngayDoiSoat = CAST(@caDoiSoat AS DATE)` : `1=1`}
          ${dhCoScope}
      )
      BEGIN
        DROP TABLE IF EXISTS #CapNhatCk;
        DROP TABLE IF EXISTS #CapNhatDh;
        DROP TABLE IF EXISTS #CapNhatMatched;

        SELECT id, soHieu, bienKiemSoat, thoiGianCho, thucThu, batDau, ketThuc, thanhTien, kmCoKhach,
               CAST(ISNULL(REPLACE(soHieu, 'CM', ''), '') AS NVARCHAR(50)) AS cleanSoTai,
               CAST(ISNULL(REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', ''), '') AS NVARCHAR(50)) AS cleanBienSo
        INTO #CapNhatCk
        FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] WITH (NOLOCK)
        WHERE isLatest = 1
          AND ${hasCa ? `ngayDoiSoat = CAST(@caDoiSoat AS DATE)` : `1=1`}
          ${dhCoScope};

        CREATE NONCLUSTERED INDEX IX_CapNhatCk_ST ON #CapNhatCk(cleanSoTai, batDau, ketThuc);
        CREATE NONCLUSTERED INDEX IX_CapNhatCk_BS ON #CapNhatCk(cleanBienSo, batDau, ketThuc);

        SELECT id, soHieu, bienSo, batDau, ketThuc, thanhTien, kmCoKhach,
               CAST(ISNULL(cleanSoHieu, ISNULL(REPLACE(soHieu, 'CM', ''), '')) AS NVARCHAR(50)) AS cleanSoTai,
               CAST(ISNULL(cleanBienSo, ISNULL(REPLACE(REPLACE(REPLACE(bienSo, '-', ''), '.', ''), ' ', ''), '')) AS NVARCHAR(50)) AS cleanBienSo
        INTO #CapNhatDh
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK)
        WHERE ${isStrictSecondCkMatchShift(ngayDoiSoat) ? '' : 'maHopDong IS NOT NULL AND '}${dhCapNhatWhere}
          ${dhCoScope};

        CREATE NONCLUSTERED INDEX IX_CapNhatDh_ST ON #CapNhatDh(cleanSoTai, batDau, ketThuc);
        CREATE NONCLUSTERED INDEX IX_CapNhatDh_BS ON #CapNhatDh(cleanBienSo, batDau, ketThuc);

        ${
          isStrictSecondCkMatchShift(ngayDoiSoat)
            ? buildStrict1To1CkDhMatchSql({
                dhTable: '#CapNhatDh',
                ckTable: '#CapNhatCk',
                dhSoHieuCol: 'cleanSoTai',
                dhBksCol: 'cleanBienSo',
                ckSoHieuCol: 'cleanSoTai',
                ckBksCol: 'cleanBienSo',
                ckKeyCol: 'id',
                ngayDoiSoat,
                outputTempTable: '#CapNhatMatched',
              })
            : `SELECT 
          p.id AS dhId,
          p.thoiGianCho AS newThoiGianCho,
          p.thucThu AS newThucThu,
          p.batDau AS newCkBatDau,
          p.ketThuc AS newCkKetThuc
        INTO #CapNhatMatched
        FROM (
          SELECT 
            u.id,
            u.ckId,
            u.thoiGianCho,
            u.thucThu,
            u.batDau,
            u.ketThuc,
            ROW_NUMBER() OVER (
              PARTITION BY u.id 
              ORDER BY 
                CASE WHEN ABS(DATEDIFF(MINUTE, u.dhKetThuc, u.ketThuc)) <= 5 THEN 0 ELSE 1 END ASC,
                ISNULL(ABS(DATEDIFF(MINUTE, u.dhKetThuc, u.ketThuc)), 999999) ASC,
                ABS(DATEDIFF(MINUTE, u.dhBatDau, u.batDau)) ASC
            ) AS rn_dh,
            ROW_NUMBER() OVER (
              PARTITION BY u.ckId 
              ORDER BY 
                CASE WHEN ABS(DATEDIFF(MINUTE, u.dhKetThuc, u.ketThuc)) <= 5 THEN 0 ELSE 1 END ASC,
                ISNULL(ABS(DATEDIFF(MINUTE, u.dhKetThuc, u.ketThuc)), 999999) ASC,
                ABS(DATEDIFF(MINUTE, u.dhBatDau, u.batDau)) ASC
            ) AS rn_ck
          FROM (
            SELECT dh.id, dh.batDau AS dhBatDau, dh.ketThuc AS dhKetThuc, ck.id AS ckId, ck.thoiGianCho, ck.thucThu, ck.batDau, ck.ketThuc
            FROM #CapNhatDh dh
            INNER JOIN #CapNhatCk ck ON ck.cleanSoTai <> '' AND ck.cleanSoTai = dh.cleanSoTai
            WHERE (
              ABS(DATEDIFF(MINUTE, dh.batDau, ck.batDau)) <= 45
              OR ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)) <= 30
              OR (ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)) <= 90 AND (ABS(ISNULL(dh.thanhTien, 0) - ISNULL(ck.thanhTien, 0)) <= 1000 OR ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(ck.kmCoKhach, 0)) <= 0.5))
            )
            UNION
            SELECT dh.id, dh.batDau AS dhBatDau, dh.ketThuc AS dhKetThuc, ck.id AS ckId, ck.thoiGianCho, ck.thucThu, ck.batDau, ck.ketThuc
            FROM #CapNhatDh dh
            INNER JOIN #CapNhatCk ck ON ck.cleanBienSo <> '' AND ck.cleanBienSo = dh.cleanBienSo
            WHERE (
              ABS(DATEDIFF(MINUTE, dh.batDau, ck.batDau)) <= 45
              OR ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)) <= 30
              OR (ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)) <= 90 AND (ABS(ISNULL(dh.thanhTien, 0) - ISNULL(ck.thanhTien, 0)) <= 1000 OR ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(ck.kmCoKhach, 0)) <= 0.5))
            )
          ) u
        ) AS p
        WHERE rn_dh = 1 AND rn_ck = 1;`
        }

        UPDATE dh
        SET dh.thoiGianCho = COALESCE(m.newThoiGianCho, dh.thoiGianCho),
            dh.thucThu = COALESCE(m.newThucThu, dh.thucThu),
            dh.ckBatDau = COALESCE(m.newCkBatDau, dh.ckBatDau),
            dh.ckKetThuc = m.newCkKetThuc
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
        INNER JOIN #CapNhatMatched m ON m.dhId = dh.id
        WHERE ABS(ISNULL(dh.thoiGianCho, -1) - ISNULL(COALESCE(m.newThoiGianCho, dh.thoiGianCho), -1)) > 0.01
           OR ABS(ISNULL(dh.thucThu, -1) - ISNULL(COALESCE(m.newThucThu, dh.thucThu), -1)) > 0.01
           OR ISNULL(dh.ckBatDau, '1900-01-01') <> ISNULL(COALESCE(m.newCkBatDau, dh.ckBatDau), '1900-01-01')
           OR ISNULL(dh.ckKetThuc, '1900-01-01') <> ISNULL(m.newCkKetThuc, '1900-01-01');

        DROP TABLE IF EXISTS #CapNhatCk;
        DROP TABLE IF EXISTS #CapNhatDh;
        DROP TABLE IF EXISTS #CapNhatMatched;
      END
    `);
    }

    const res = await req.query(`
      SELECT 
        dh.id,
        dh.maHopDong,
        dh.batDau,
        dh.ketThuc,
        dh.ckBatDau,
        dh.ckKetThuc,
        ISNULL(dh.thanhTien, 0) AS thanhTien,
        ISNULL(dh.kmCoKhach, 0) AS kmCoKhach,
        ISNULL(dh.thoiGianCho, 0) AS thoiGianCho,
        dh.thucThu,
        dh.idXanhSm,
        dh.idCuocVnpay,
        h.id AS hdId,
        h.giaHopDong,
        h.kmQuyDinh,
        h.gioChoQuyDinh,
        h.soCho,
        h.khachDoiTuong,
        h.thoiGianBatDau,
        h.thoiGianKetThuc,
        h.tienKhuyenMai,
        h.isGianLan,
        h.lyDoHuyKhuyenMai,
        h.nguoiSuaKhuyenMai,
        h.caDoiSoat,
        h.loaiHopDong,
        h.soTai,
        h.khuVuc,
        dh.soHieu
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
      INNER JOIN [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK) ON h.maHopDong = dh.maHopDong
      WHERE dh.maHopDong IS NOT NULL
        AND ${dhAliasCapNhatWhere}
        ${dhAliasScope};
    `);

    const items = res.recordset || [];
    if (items.length === 0) return { updated: 0 };

    const updateItems = items.map((r: any) => {
      const calc = tinhToanTruyThuHopDong({
        thanhTienDongHo: Number(r.thanhTien || 0),
        kmThucTe: Number(r.kmCoKhach || 0),
        thoiGianChoThucTe: Number(r.thoiGianCho || 0),
        batDau: r.ckBatDau || r.batDau || r.thoiGianBatDau,
        ketThuc: r.ckKetThuc || r.ketThuc || r.thoiGianKetThuc,
        thucThu: r.thucThu != null ? Number(r.thucThu) : null,
        hopDong: {
          maHopDong: r.maHopDong,
          giaHopDong: Number(r.giaHopDong || 0),
          kmQuyDinh: r.kmQuyDinh != null ? Number(r.kmQuyDinh) : null,
          gioChoQuyDinh: r.gioChoQuyDinh != null ? Number(r.gioChoQuyDinh) : null,
          soCho: r.soCho,
          khachDoiTuong: r.khachDoiTuong,
          thoiGianBatDau: r.thoiGianBatDau,
          thoiGianKetThuc: r.thoiGianKetThuc,
          tienKhuyenMai: r.tienKhuyenMai != null ? Number(r.tienKhuyenMai) : null,
          isGianLan: Boolean(r.isGianLan),
          lyDoHuyKhuyenMai: r.lyDoHuyKhuyenMai,
          nguoiSuaKhuyenMai: r.nguoiSuaKhuyenMai || null,
          caDoiSoat: r.caDoiSoat || ngayDoiSoat || null,
          loaiHopDong: r.loaiHopDong,
          soTai: r.soTai || r.soHieu,
          khuVuc: r.khuVuc,
        },
      });
      const isPq = Boolean(
        (r.soTai && String(r.soTai).toUpperCase().startsWith('PQ')) ||
        (r.soHieu && String(r.soHieu).toUpperCase().startsWith('PQ')) ||
        (r.khuVuc && /phú quốc|phu quoc|^pq$/i.test(String(r.khuVuc)))
      );
      return {
        id: r.id,
        hdId: r.hdId || null,
        giaHopDong: calc.giaHopDong,
        kmVuot: calc.kmVuot,
        tienTruyThuKm: calc.tienTruyThuKm,
        phutChoVuot: calc.phutChoVuot,
        tienTruyThuGioCho: calc.tienTruyThuGioCho,
        thoiGianChoThucTe: calc.thoiGianChoThucTe,
        isPhuQuoc: isPq ? 1 : 0,
        is24h: r.gioChoQuyDinh === 24 ? 1 : 0,
        tienTruyThuChenhLech: calc.tienTruyThuChenhLech || 0,
        tongTruyThu: calc.tongTruyThu,
        doanhThuThucTe: calc.doanhThuThucTe,
        isHuy: calc.isHuyKhongDu20Km ? 1 : 0,
        tienKhuyenMai: Number(calc.tienGiam15 || calc.tienKhuyenMai || 0),
      };
    });

    const uReq = pool.request();
    uReq.input('jsonPayload', JSON.stringify(updateItems));
    await uReq.query(`
      SET NOCOUNT ON;
      UPDATE dh
      SET dh.giaHopDong = j.giaHopDong,
          dh.kmVuot = j.kmVuot,
          dh.tienTruyThuKm = j.tienTruyThuKm,
          dh.phutChoVuot = j.phutChoVuot,
          dh.tienTruyThuGioCho = j.tienTruyThuGioCho,
          dh.thoiGianCho = v.targetTgc,
          dh.tienTruyThuChenhLech = j.tienTruyThuChenhLech,
          dh.tongTruyThu = j.tongTruyThu,
          dh.doanhThuThucTe = v.targetDttt
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
      INNER JOIN OPENJSON(@jsonPayload) WITH (
          id INT,
          giaHopDong DECIMAL(18,2),
          kmVuot DECIMAL(10,2),
          tienTruyThuKm DECIMAL(18,2),
          phutChoVuot DECIMAL(10,2),
          tienTruyThuGioCho DECIMAL(18,2),
          thoiGianChoThucTe DECIMAL(10,2),
          isPhuQuoc INT,
          is24h INT,
          tienTruyThuChenhLech DECIMAL(18,2),
          tongTruyThu DECIMAL(18,2),
          doanhThuThucTe DECIMAL(18,2),
          isHuy BIT
      ) j ON dh.id = j.id
      CROSS APPLY (
        SELECT
          CASE WHEN (j.isPhuQuoc = 1 OR j.is24h = 1) THEN j.thoiGianChoThucTe ELSE dh.thoiGianCho END AS targetTgc,
          CASE 
            WHEN (dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL) THEN dh.doanhThuThucTe
            WHEN (j.isHuy = 1 OR j.doanhThuThucTe = 0) AND dh.idCuocApp IS NOT NULL THEN COALESCE(
              (SELECT TOP 1 NULLIF(a.doanhThuThucTe, 0) FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK) WHERE a.id = dh.idCuocApp OR a.cuocDongHoId = dh.id),
              NULLIF(dh.doanhThuThucTe, 0),
              dh.thanhTien
            )
            WHEN (j.isHuy = 1 OR j.doanhThuThucTe = 0) THEN dh.thanhTien
            ELSE j.doanhThuThucTe
          END AS targetDttt
      ) v
      WHERE ABS(ISNULL(dh.giaHopDong, -1) - ISNULL(j.giaHopDong, -1)) > 0.01
         OR ABS(ISNULL(dh.kmVuot, -1) - ISNULL(j.kmVuot, -1)) > 0.01
         OR ABS(ISNULL(dh.tienTruyThuKm, -1) - ISNULL(j.tienTruyThuKm, -1)) > 0.01
         OR ABS(ISNULL(dh.phutChoVuot, -1) - ISNULL(j.phutChoVuot, -1)) > 0.01
         OR ABS(ISNULL(dh.tienTruyThuGioCho, -1) - ISNULL(j.tienTruyThuGioCho, -1)) > 0.01
         OR ABS(ISNULL(dh.thoiGianCho, -1) - ISNULL(v.targetTgc, -1)) > 0.01
         OR ABS(ISNULL(dh.tienTruyThuChenhLech, -1) - ISNULL(j.tienTruyThuChenhLech, -1)) > 0.01
         OR ABS(ISNULL(dh.tongTruyThu, -1) - ISNULL(j.tongTruyThu, -1)) > 0.01
         OR ABS(ISNULL(dh.doanhThuThucTe, -1) - ISNULL(v.targetDttt, -1)) > 0.01;

      UPDATE h
      SET h.tienKhuyenMai = j.tienKhuyenMai
      FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
      INNER JOIN OPENJSON(@jsonPayload) WITH (
          id INT,
          hdId INT,
          isHuy BIT,
          tienKhuyenMai DECIMAL(18,2)
      ) j ON h.id = j.hdId
      LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON dh.id = j.id
      WHERE h.nguoiSuaKhuyenMai IS NULL
        AND ISNULL(h.isGianLan, 0) = 0
        AND j.tienKhuyenMai > 0
        AND dh.idXanhSm IS NULL
        AND dh.idCuocVnpay IS NULL
        AND j.isHuy = 0
        AND ABS(ISNULL(h.tienKhuyenMai, -1) - j.tienKhuyenMai) > 0.01;

      UPDATE app
      SET app.kmThucTe = 0,
          app.giaDongHo = 0,
          app.chenhLechKm = 0,
          app.chenhLechChoPhep = NULL,
          app.isVuotNguongKm = 0,
          app.doanhThuThucTe = 0
      FROM [checker-namthang].[dbo].[duLieuCuocApp] app
      INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
        ON dh.id = app.cuocDongHoId
      INNER JOIN OPENJSON(@jsonPayload) WITH (
          id INT,
          isHuy BIT
      ) j ON dh.id = j.id
      WHERE dh.idXanhSm IS NULL AND dh.orderIdXanhSm IS NULL
        AND dh.idCuocVnpay IS NULL AND dh.maCuocVnpay IS NULL
        AND j.isHuy = 0
        AND (ISNULL(app.doanhThuThucTe, 0) <> 0 OR ISNULL(app.kmThucTe, 0) <> 0 OR ISNULL(app.giaDongHo, 0) <> 0 OR app.chenhLechChoPhep IS NOT NULL);

      UPDATE app
      SET app.kmThucTe = 0,
          app.giaDongHo = 0,
          app.chenhLechKm = 0,
          app.chenhLechChoPhep = NULL,
          app.isVuotNguongKm = 0,
          app.doanhThuThucTe = 0
      FROM [checker-namthang].[dbo].[duLieuCuocApp] app
      INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
        ON dh.idCuocApp = app.id
      INNER JOIN OPENJSON(@jsonPayload) WITH (
          id INT,
          isHuy BIT
      ) j ON dh.id = j.id
      WHERE dh.idCuocApp IS NOT NULL
        AND dh.idXanhSm IS NULL AND dh.orderIdXanhSm IS NULL
        AND dh.idCuocVnpay IS NULL AND dh.maCuocVnpay IS NULL
        AND j.isHuy = 0
        AND (ISNULL(app.doanhThuThucTe, 0) <> 0 OR ISNULL(app.kmThucTe, 0) <> 0 OR ISNULL(app.giaDongHo, 0) <> 0 OR app.chenhLechChoPhep IS NOT NULL);
    `);

    invalidateCheckerCache();
    return { updated: updateItems.length };
  } catch (err) {
    console.warn('Lỗi trong capNhatTruyThuHopDongDaGhep:', err);
    return { updated: 0 };
  }
}


