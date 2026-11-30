import { NextRequest, NextResponse } from 'next/server';
import sql from 'mssql';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import {
  inferCongTyIdFromSoHieuStrict,
  inferCongTyIdFromKhuVucText,
  isRowBelongingToCompany,
} from '@/lib/companyScope';

export const dynamic = 'force-dynamic';

function parseVnDateTimeToUtcIso(ngayStr?: string | null, gioStr?: string | null): string | null {
  const n = String(ngayStr || '').trim();
  if (!n) return null;
  let y = 0;
  let mo = 0;
  let d = 0;
  const mVn = n.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const mIso = n.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (mVn) {
    d = Number(mVn[1]);
    mo = Number(mVn[2]);
    y = Number(mVn[3]);
  } else if (mIso) {
    y = Number(mIso[1]);
    mo = Number(mIso[2]);
    d = Number(mIso[3]);
  } else {
    return null;
  }

  let hh = 0;
  let mi = 0;
  let ss = 0;
  const g = String(gioStr || '').trim();
  const mTime = g.match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/);
  if (mTime) {
    hh = Number(mTime[1]);
    mi = Number(mTime[2]);
    ss = Number(mTime[3] || '0');
  }

  const dt = new Date(Date.UTC(y, mo - 1, d, hh - 7, mi, ss));
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
}

function formatDateTimeVNFromSqlVal(val: any): string {
  if (!val) return '';
  const dt = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(dt.getTime())) return '';
  // Convert UTC Date returned by mssql (where local VN was interpreted in GMT+7) to GMT+7 string
  const vnMs = dt.getTime() + 7 * 3600 * 1000;
  const vn = new Date(vnMs);
  const pad = (x: number) => String(x).padStart(2, '0');
  return `${pad(vn.getUTCDate())}/${pad(vn.getUTCMonth() + 1)}/${vn.getUTCFullYear()} ${pad(
    vn.getUTCHours()
  )}:${pad(vn.getUTCMinutes())}:${pad(vn.getUTCSeconds())}`;
}

function matchesSelectedKhuVuc(
  selectedKhuVuc: string,
  baiXeRaw?: string | null,
  soHieuRaw?: string | null
): boolean {
  if (!selectedKhuVuc || selectedKhuVuc === 'ALL') return true;
  const kv = selectedKhuVuc.trim().toLowerCase();
  const bx = String(baiXeRaw || '').trim().toLowerCase();
  const sh = String(soHieuRaw || '').trim().toUpperCase();

  if (bx && bx.includes(kv)) return true;
  const targetCid = inferCongTyIdFromKhuVucText(selectedKhuVuc);
  if (targetCid) {
    // Riêng cụm có nhiều tỉnh như Vĩnh Long/Cần Thơ hoặc Bạc Liêu/Sóc Trăng/Hậu Giang, ưu tiên khớp chi tiết tỉnh trước
    if (kv.includes('vĩnh long') || kv.includes('vinh long')) return bx.includes('vĩnh long') || sh.startsWith('VL');
    if (kv.includes('cần thơ') || kv.includes('can tho')) return bx.includes('cần thơ') || sh.startsWith('CT');
    if (kv.includes('bạc liêu') || kv.includes('bac lieu')) return bx.includes('bạc liêu') || sh.startsWith('BL');
    if (kv.includes('sóc trăng') || kv.includes('soc trang')) return bx.includes('sóc trăng') || sh.startsWith('ST');
    if (kv.includes('hậu giang') || kv.includes('hau giang')) return bx.includes('hậu giang') || sh.startsWith('HG');
    if (kv.includes('hà tiên') || kv.includes('ha tien')) return bx.includes('hà tiên');

    const rowCid = inferCongTyIdFromSoHieuStrict(sh) || inferCongTyIdFromKhuVucText(bx);
    return rowCid === targetCid;
  }
  return false;
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) {
      return NextResponse.json(
        { success: false, error: 'Phiên đăng nhập không hợp lệ' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const rawNgay = (searchParams.get('ngay') || searchParams.get('ngayDoiSoat') || '').trim();
    const selectedKhuVuc = (searchParams.get('khuVuc') || 'ALL').trim();

    let ngayDoiSoat = rawNgay;
    const mSlash = rawNgay.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (mSlash) {
      ngayDoiSoat = `${mSlash[3]}-${mSlash[2].padStart(2, '0')}-${mSlash[1].padStart(2, '0')}`;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ngayDoiSoat)) {
      return NextResponse.json(
        { success: false, error: 'Ngày đối soát không hợp lệ (YYYY-MM-DD)' },
        { status: 400 }
      );
    }

    const scopedCongTyId = auth.isAdmin ? null : (auth.congTyId ?? -1);
    const pool = await getDbPool();

    const [ptRes, hdRes, vnpRes, xsmRes, appRes, dhRes, dtRes] = await Promise.all([
      pool.request().query(`
        SELECT soTai, bienKiemSoat
        FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
        WHERE soTai IS NOT NULL AND bienKiemSoat IS NOT NULL
        ORDER BY CASE WHEN ngayXoa IS NULL THEN 0 ELSE 1 END ASC, id DESC
      `),
      pool
        .request()
        .input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat)
        .query(`
          SELECT *
          FROM [data-checker].[dbo].[hopDong] WITH (NOLOCK)
          WHERE ngayDoiSoat = @ngayDoiSoat
          ORDER BY recordId ASC
        `),
      pool
        .request()
        .input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat)
        .query(`
          SELECT *
          FROM [data-checker].[dbo].[appVNPAY] WITH (NOLOCK)
          WHERE ngayDoiSoat = @ngayDoiSoat
          ORDER BY id ASC
        `),
      pool
        .request()
        .input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat)
        .query(`
          SELECT *
          FROM [data-checker].[dbo].[xanhSM] WITH (NOLOCK)
          WHERE ngayDoiSoat = @ngayDoiSoat
          ORDER BY id ASC
        `),
      pool
        .request()
        .input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat)
        .query(`
          SELECT *
          FROM [data-checker].[dbo].[appKhachHang] WITH (NOLOCK)
          WHERE ngayDoiSoat = @ngayDoiSoat
          ORDER BY id ASC
        `),
      pool
        .request()
        .input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat)
        .query(`
          SELECT *
          FROM [data-checker].[dbo].[tongHopCuocXeDongHo] WITH (NOLOCK)
          WHERE ngayDoiSoat = @ngayDoiSoat
          ORDER BY id ASC
        `),
      pool
        .request()
        .input('ngayDate', sql.Date, ngayDoiSoat)
        .query(`
          SELECT soTai, bienKiemSoat, baiXe, congTy,
                 ISNULL(kmCoKhach, 0) AS kmCoKhach,
                 ISNULL(kmRong, 0) AS kmRong,
                 ISNULL(kmVanDoanh, 0) AS kmVanDoanh,
                 ISNULL(soTienSky, 0) AS soTienSky
          FROM [data-checker].[dbo].[duLieuDoanhThu] WITH (NOLOCK)
          WHERE thoiGianTao = @ngayDate
        `),
    ]);

    const bksBySoTai = new Map<string, string>();
    const soTaiByCleanBks = new Map<string, string>();
    for (const pt of ptRes.recordset || []) {
      const st = String(pt.soTai || '').trim().toUpperCase();
      const bks = String(pt.bienKiemSoat || '').trim();
      const cleanBks = bks.replace(/[-.\s]/g, '').toUpperCase();
      if (st && bks && !bksBySoTai.has(st)) bksBySoTai.set(st, bks);
      if (cleanBks && st && !soTaiByCleanBks.has(cleanBks)) soTaiByCleanBks.set(cleanBks, st);
    }

    const filterRowScope = (soTai?: string | null, bks?: string | null, baiXe?: string | null, congTy?: string | null) => {
      const cleanBks = String(bks || '').replace(/[-.\s]/g, '').toUpperCase();
      const resolvedSoTai = String(soTai || '').trim() || (cleanBks ? soTaiByCleanBks.get(cleanBks) || '' : '');
      if (scopedCongTyId !== null) {
        if (scopedCongTyId <= 0) return false;
        const okCompany = isRowBelongingToCompany(
          {
            soTai: resolvedSoTai,
            khuVuc: baiXe || '',
            tenCongTy: congTy || '',
          },
          scopedCongTyId
        );
        if (!okCompany) return false;
      }
      return matchesSelectedKhuVuc(selectedKhuVuc, baiXe, resolvedSoTai);
    };

    // Index giaDongHo & thanhTien from hopDong / xanhSM / appKhachHang / appVNPAY for legacy/khong-checker tongHopCuocXeDongHo fallback
    const legacyGiaDhByCode = new Map<string, number>();
    const legacyThanhTienByCode = new Map<string, number>();
    for (const r of hdRes.recordset || []) {
      const k = String(r.id || '').trim();
      const g = Number(r.giaDongHo || 0);
      const tt = Number(r.thanhTien || 0);
      if (k && g > 0) legacyGiaDhByCode.set(`HD:${k}`, g);
      if (k && tt > 0) legacyThanhTienByCode.set(`HD:${k}`, tt);
    }
    for (const r of xsmRes.recordset || []) {
      const k = String(r.orderID || '').trim();
      const g = Number(r.giaDongHo || 0);
      const tt = Number(r.thanhTien || 0);
      if (k && g > 0) legacyGiaDhByCode.set(`XSM:${k}`, g);
      if (k && tt > 0) legacyThanhTienByCode.set(`XSM:${k}`, tt);
    }
    for (const r of appRes.recordset || []) {
      const k = String(r.idCuocApp || '').trim();
      const g = Number(r.giaDongHo || 0);
      const tt = Number(r.thanhTien || 0);
      if (k && g > 0) legacyGiaDhByCode.set(`APP:${k}`, g);
      if (k && tt > 0) legacyThanhTienByCode.set(`APP:${k}`, tt);
    }
    for (const r of vnpRes.recordset || []) {
      const k = String(r.idCuocApp || '').trim();
      const g = Number(r.giaDongHo || 0);
      const tt = Number(r.thanhTien || 0);
      if (k && g > 0) legacyGiaDhByCode.set(`VNP:${k}`, g);
      if (k && tt > 0) legacyThanhTienByCode.set(`VNP:${k}`, tt);
    }

    // 1. Reconstruct hdList (Sheet 1: HỢP ĐỒNG & Sheet 7: CHI TIẾT HỢP ĐỒNG)
    const hdList = (hdRes.recordset || [])
      .filter((r: any) => filterRowScope(r.soHieuXe, null, r.baiXe, null))
      .map((r: any, idx: number) => {
        const gRaw = String(r.ghiChu || '').trim();
        const gLower = gRaw.toLowerCase();
        const isHuy = gLower === 'hủy' || gLower === 'đã hủy';
        const isHuyTrungXanhSm = gLower.includes('xanh sm') || gLower.includes('gsm');
        const isHuyTrungVnpay = gLower.includes('vnpay');
        const isHuyKhongDu20Km = gLower.includes('20km');
        const daDoDuoc = gLower === 'đã dò được';

        const giaHopDong = Number(r.giaTienDangKy || 0);
        const giaDongHo = Number(r.giaDongHo || 0);
        const truyThuVuotKm = Number(r.truyThuVuotKm || 0);
        const truyThuVuotGioCho = Number(r.truyThuVuotGioCho || 0);
        const soTienKhuyenMai = Number(r.soTienKhuyenMai || 0);
        const tongSauKm = Math.max(0, giaHopDong + truyThuVuotKm + truyThuVuotGioCho - soTienKhuyenMai);

        const thuChenhLechHd = giaDongHo > 0 && giaHopDong > giaDongHo ? giaHopDong - giaDongHo : 0;
        const truyThuNhapTotal = Number(r.truyThuNhapThucThu || 0);
        const tienTruyThuChenhLech = Math.max(0, truyThuNhapTotal - thuChenhLechHd);

        let thucThu: number | null = null;
        if (r.thucThuLaiXe !== null && r.thucThuLaiXe !== undefined) {
          thucThu = Number(r.thucThuLaiXe);
        } else if (daDoDuoc) {
          // Legacy fallback: nếu có truy thu chênh lệch tài xế nhập vượt, suy ngược lại thực thu
          thucThu = tienTruyThuChenhLech > 0 ? tongSauKm + tienTruyThuChenhLech : giaDongHo;
        }

        const thoiGianBatDauIso = parseVnDateTimeToUtcIso(r.ngayDangKy, r.gioDangKy);
        const soTai = String(r.soHieuXe || '').trim();

        return {
          id: Number(r.recordId || idx + 1),
          maHopDong: String(r.id || ''),
          ngay: r.ngayDangKy || '',
          gio: r.gioDangKy || '',
          thoiGianBatDau: thoiGianBatDauIso || r.ngayDangKy || '',
          soTai,
          bienKiemSoat: bksBySoTai.get(soTai.toUpperCase()) || '',
          khuVuc: r.baiXe || '',
          diemDon: r.diemDon || '',
          diemTra: r.diemTra || '',
          kmQuyDinh: Number(r.soKmDangKy || 0),
          gioChoQuyDinh: Number(r.gioChoQuyDinh || 0),
          giaHopDong,
          giaHopDongGoc: giaHopDong,
          soCho: r.soCho || '5 chỗ',
          chieuDi: r.soChieu || '1 chiều',
          loaiHopDong: r.loaiHopDong || 'Hợp đồng thường',
          ghiChu: r.ghiChuGoc || '',
          khachDoiTuong: r.khachDoiTuong || '',
          isHuy,
          isHuyTrungXanhSm,
          isHuyTrungVnpay,
          isHuyKhongDu20Km,
          daDoDuoc,
          cuocDongHoId: daDoDuoc ? -(idx + 1) : null,
          trangThaiDo: isHuy
            ? 'Đã hủy'
            : isHuyTrungXanhSm
            ? 'Huỷ do trùng cuốc xanh SM'
            : isHuyTrungVnpay
            ? 'Huỷ do trùng cuốc VNPAY'
            : isHuyKhongDu20Km
            ? 'Hủy do không đủ 20km'
            : daDoDuoc
            ? 'Đã dò được'
            : 'Chưa dò được',
          diemDonThucTe: r.diemDiThucTe || '',
          diemTraThucTe: r.diemDonThucTe || '',
          thoiGianBatDauThucTe: r.gioDiThucTe || null,
          thoiGianKetThucThucTe: r.gioTraThucTe || null,
          thanhTienDongHo: giaDongHo,
          kmThucTe: Number(r.kmDongHo || 0),
          kmThucTeGoc: Number(r.kmDongHo || 0),
          kmVuot: Number(r.kmVuot || 0),
          tienTruyThuKm: truyThuVuotKm,
          thoiGianChoThucTe: Number(r.gioChoThucTe || 0),
          phutChoVuot: Number(r.vuotCho || 0),
          tienTruyThuGioCho: truyThuVuotGioCho,
          tienKhuyenMai: soTienKhuyenMai,
          nguoiSuaKhuyenMai: 'ARCHIVE',
          thucThu,
          tienTruyThuChenhLech,
          doanhThuThucTe: Number(r.thanhTien || 0),
          caDoiSoat: ngayDoiSoat,
          ngayGoc: ngayDoiSoat,
          isQua5h: false,
          _congTyId: inferCongTyIdFromSoHieuStrict(soTai) || inferCongTyIdFromKhuVucText(r.baiXe),
        };
      });

    // 2. Reconstruct vnpList (Sheet 2: VNPAY)
    const vnpList = (vnpRes.recordset || [])
      .filter((r: any) => filterRowScope(r.soHieuXe, r.bienKiemSoat, r.baiXe, null))
      .map((r: any, idx: number) => {
        const gLower = String(r.ghiChu || '').trim().toLowerCase();
        const isHuy = gLower === 'hủy' || gLower === 'đã hủy';
        const daDo = gLower === 'đã dò được';
        const isVuot = String(r.trangThaiThu || '').toLowerCase().includes('đồng hồ');
        const soTai = String(r.soHieuXe || '').trim();
        const tienApp = Number(r.tienApp || 0);

        return {
          id: Number(r.id || idx + 1),
          idDoiTac: r.idDoiTac || r.idCuocApp || '',
          idCongTy: r.idCongTy || '',
          idHeThong: r.idCuocApp || '',
          maGiaoDich: r.idCuocApp || '',
          thoiGianPhatSinh: r.thoiDiemDatXe || null,
          thoiGianGiaoDich: r.thoiDiemDatXe || null,
          dienThoaiKh: r.sdtKhachHang || '',
          tenKhachHang: r.tenKhachHang || '',
          kmVnpay: Number(r.kmTrenApp || 0),
          tienCuoc: tienApp,
          veViVnpay: tienApp,
          tienVeViVnpayApDung: isHuy || !daDo ? 0 : tienApp,
          hinhThucThanhToan: r.hinhThucThanhToan || 'Mobile banking',
          trangThaiThanhToan: r.trangThaiThanhToan || (isHuy ? 'Đã hủy' : 'Đã thanh toán'),
          dienThoaiLaiXe: r.sdtLaiXe || '',
          maLaiXe: r.maLaiXe || '',
          soTai,
          bienKiemSoat: r.bienKiemSoat || bksBySoTai.get(soTai.toUpperCase()) || '',
          trangThaiChuyenDi: r.trangThaiChuyenDi || (isHuy ? 'Đã hủy' : 'Hoàn thành'),
          diemDon: r.diemDonVnpay || r.diemDiThucTe || '',
          diemTra: r.diemTraVnpay || r.diemDenThucTe || '',
          dichVu: r.dichVu || '',
          isHuy,
          cuocDongHoId: daDo ? -(idx + 1) : null,
          giaDongHo: Number(r.giaDongHo || 0),
          kmThucTe: Number(r.KmDongHo || 0),
          chenhLechKm: Number(r.chenhLechThucTe || 0),
          isVuotNguongKm: isVuot,
          doanhThuThucTe: Number(r.thanhTien || 0),
          loaiChecker: r.loaiChecker || 'Checker',
          caDoiSoat: ngayDoiSoat,
          ngayGoc: ngayDoiSoat,
          isQua5h: false,
          _congTyId: inferCongTyIdFromSoHieuStrict(soTai) || inferCongTyIdFromKhuVucText(r.baiXe),
        };
      });

    // 3. Reconstruct xsmList (Sheet 3: XANH SM)
    const xsmList = (xsmRes.recordset || [])
      .filter((r: any) => filterRowScope(r.soHieuXe, null, r.baiXe, null))
      .map((r: any, idx: number) => {
        const gLower = String(r.ghiChu || '').trim().toLowerCase();
        const isHuy = gLower === 'hủy' || gLower === 'đã hủy';
        const daDo = gLower === 'đã dò được';
        const isVuot = String(r.trangThaiThu || '').toLowerCase().includes('đồng hồ');
        const soTai = String(r.soHieuXe || '').trim();
        const tip = Number(r.tipApDung || 0);
        const veViTotal = Number(r.tienVeViApDung || 0);
        const baseVeVi = Math.max(0, veViTotal - tip);

        let thoiGianGop: string | undefined = undefined;
        if (r.thoiGianHoanThanh && r.thoiDiemDatXe) {
          const s1 = formatDateTimeVNFromSqlVal(r.thoiDiemDatXe);
          const s2 = formatDateTimeVNFromSqlVal(r.thoiGianHoanThanh);
          if (s1 && s2) thoiGianGop = `${s1}\r\n${s2}`;
        }

        return {
          id: Number(r.id || idx + 1),
          orderId: r.orderID || '',
          maCuocGsm: r.orderID || '',
          customerPhoneNumber: r.sdtKhachHang || '',
          depot: r.depot || r.baiXe || 'Taxi điện Nam Thắng',
          khuVuc: r.baiXe || '',
          status: r.statusGoc || (isHuy ? 'Cancelled' : 'COMPLETED'),
          distance: Number(r.kmTrenApp || 0),
          kmGsm: Number(r.kmTrenApp || 0),
          driverPhoneNumber: r.sdtLaiXe || '',
          soTai,
          bienKiemSoat: bksBySoTai.get(soTai.toUpperCase()) || '',
          totalFeeDisplay: Number(r.totalFreeDisplay || 0),
          giaGsm: Number(r.totalFreeDisplay || 0),
          totalPayDisplay: Number(r.totalPayDisplay || 0),
          veViGsm: Number(r.totalPayDisplay || 0),
          tipAmount: tip,
          orderTime: r.thoiDiemDatXe || null,
          thoiGianCuoc: r.thoiDiemDatXe || null,
          thoiGianGop,
          paymentMethod: r.PaymentMethod || 'cash',
          pickUpAddress: r.diemDiTrenApp || '',
          dropOffAddress: r.diemDenTrenApp || '',
          isHuy,
          cuocDongHoId: daDo ? -(idx + 1) : null,
          giaDongHo: Number(r.giaDongHo || 0),
          kmThucTe: Number(r.KmDongHo || 0),
          chenhLechKm: Number(r.chenhLechThucTe || 0),
          isVuotNguongKm: isVuot,
          doanhThuThucTe: Number(r.thanhTien || 0),
          customVeViGsmApDung: daDo && !isHuy ? baseVeVi : 0,
          loaiChecker: r.loaiChecker || 'Checker',
          caDoiSoat: ngayDoiSoat,
          ngayGoc: ngayDoiSoat,
          isQua5h: false,
          _congTyId: inferCongTyIdFromSoHieuStrict(soTai) || inferCongTyIdFromKhuVucText(r.baiXe),
        };
      });

    // 4. Reconstruct appList (Sheet 4: APP KHÁCH HÀNG)
    const appList = (appRes.recordset || [])
      .filter((r: any) => filterRowScope(r.soHieuXe, null, r.baiXe, null))
      .map((r: any, idx: number) => {
        const gLower = String(r.ghiChu || '').trim().toLowerCase();
        const isHuy = gLower === 'hủy' || gLower === 'đã hủy';
        const isTinhTheoHopDong =
          gLower.includes('hợp đồng') ||
          String(r.trangThaiThu || '').toLowerCase().includes('hợp đồng');
        const daDo = gLower === 'đã dò được' || isTinhTheoHopDong;
        const isVuot = String(r.trangThaiThu || '').toLowerCase().includes('đồng hồ');
        const soTai = String(r.soHieuXe || '').trim();

        return {
          id: Number(r.id || idx + 1),
          maCuocApp: r.idCuocApp || '',
          dienThoaiKh: r.sdtKhachHang || '',
          hoTenKh: r.hoTenKh || '',
          trangThai: r.trangThaiGoc || (isHuy ? 'Đã hủy' : '(3) CUỐC XE HOÀN TẤT'),
          kmApp: Number(r.kmTrenApp || 0),
          dienThoaiTaiXe: r.sdtLaiXe || '',
          soTai,
          bienKiemSoat: bksBySoTai.get(soTai.toUpperCase()) || '',
          giaApp: Number(r.tienApp || 0),
          diaDiem:
            r.diaDiemApp ||
            [r.diemDiThucTe, r.diemDenThucTe].filter(Boolean).join('\r\n') ||
            '',
          thoiGianDatXe: r.thoiDiemDatXe || null,
          thoiGianGop: r.thoiGianGop || undefined,
          loaiDichVu: r.loaiDichVu || '',
          isHuy,
          isTinhTheoHopDong,
          trangThaiDo: isTinhTheoHopDong
            ? 'Hủy do có đăng ký hợp đồng'
            : isHuy
            ? 'Đã hủy'
            : daDo
            ? 'Đã dò được'
            : 'Chưa dò được',
          cuocDongHoId: daDo ? -(idx + 1) : null,
          giaDongHo: Number(r.giaDongHo || 0),
          kmThucTe: Number(r.KmDongHo || 0),
          chenhLechKm: Number(r.chenhLechThucTe || 0),
          isVuotNguongKm: isVuot,
          doanhThuThucTe: Number(r.thanhTien || 0),
          tienKhuyenMai: Number(r.khuyenMaiApDung || 0),
          loaiChecker: r.loaiChecker || 'Checker',
          caDoiSoat: ngayDoiSoat,
          ngayGoc: ngayDoiSoat,
          isQua5h: false,
          _congTyId: inferCongTyIdFromSoHieuStrict(soTai) || inferCongTyIdFromKhuVucText(r.baiXe),
        };
      });

    // 5. Reconstruct dhList (Sheets 5, 6, 7 fallback, 8, 9 SKYSOFT)
    const dhList = (dhRes.recordset || [])
      .filter((r: any) => filterRowScope(r.soHieu, r.BKS, r.baiXe, null))
      .map((r: any, idx: number) => {
        const rawHoTen = String(r.hoTen || '').trim();
        const hoTenLower = rawHoTen.toLowerCase();
        const isXuongCa =
          !rawHoTen ||
          hoTenLower === 'xuống ca' ||
          hoTenLower === 'chưa có lái xe' ||
          hoTenLower.includes('không tìm được');

        const rawBienSo = String(r.BKS || '').trim();
        const cleanBks = rawBienSo.replace(/[-.\s]/g, '').toUpperCase();
        const soHieu =
          String(r.soHieu || '').trim() ||
          (cleanBks ? soTaiByCleanBks.get(cleanBks) || '' : '');
        const bienSo =
          rawBienSo || (soHieu ? bksBySoTai.get(soHieu.toUpperCase()) || '' : '');

        const lcRaw = String(r.loaiCuoc || '').trim();
        const codeStr = String(r.idCuocXe || '').trim();

        const maHopDong =
          r.maHopDong ||
          (lcRaw === 'Hợp Đồng' ? codeStr : '') ||
          '';
        const orderIdXanhSm =
          r.maXanhSm ||
          (lcRaw === 'Xanh SM' ? codeStr : '') ||
          '';
        const maCuocApp =
          r.maAppKh ||
          (lcRaw === 'app khách hàng' ? codeStr : '') ||
          '';
        const maCuocVnpay =
          r.maVnpay ||
          (lcRaw === 'VNPAY' ? codeStr : '') ||
          '';

        const loaiCuoc = orderIdXanhSm
          ? 'Cuốc app Xanh SM'
          : maCuocVnpay
          ? 'Cuốc app VNPAY'
          : maHopDong
          ? 'Cuốc hợp đồng'
          : maCuocApp
          ? 'Cuốc app khách hàng'
          : 'Cuốc lẻ';

        const kmCoKhach = Number(r.knCK || 0);
        const hasNewCols = r.giaDongHoGoc !== null && r.giaDongHoGoc !== undefined;
        const kmRong = r.kmRong !== null && r.kmRong !== undefined ? Number(r.kmRong) : 0;
        const tongKm =
          r.tongKm !== null && r.tongKm !== undefined && Number(r.tongKm) > 0
            ? Number(r.tongKm)
            : Math.round((kmCoKhach + kmRong) * 100) / 100;

        let dtttStored = Number(r.thanhTien || 0);
        let giaDongHoRaw = dtttStored;
        if (hasNewCols) {
          giaDongHoRaw = Number(r.giaDongHoGoc || 0);
        } else {
          // Legacy fallback: lấy giá đồng hồ từ bảng đối ứng nếu có
          const fromLinked =
            (orderIdXanhSm && legacyGiaDhByCode.get(`XSM:${orderIdXanhSm}`)) ||
            (maHopDong && legacyGiaDhByCode.get(`HD:${maHopDong}`)) ||
            (maCuocApp && legacyGiaDhByCode.get(`APP:${maCuocApp}`)) ||
            (maCuocVnpay && legacyGiaDhByCode.get(`VNP:${maCuocVnpay}`)) ||
            0;
          if (fromLinked > 0) giaDongHoRaw = fromLinked;
        }

        // Với xe KHÔNG CHECKER (có tài xế, không phải Xuống ca), bảng tongHopCuocXeDongHo lưu thanhTien = 0:
        // khôi phục doanh thu cuốc thực tế từ bảng đối ứng (Xanh SM / VNPAY / HĐ / App KH) hoặc giá đồng hồ gốc
        if (!isXuongCa && dtttStored <= 0) {
          const fromLinkedTt =
            (orderIdXanhSm && legacyThanhTienByCode.get(`XSM:${orderIdXanhSm}`)) ||
            (maCuocVnpay && legacyThanhTienByCode.get(`VNP:${maCuocVnpay}`)) ||
            (maHopDong && legacyThanhTienByCode.get(`HD:${maHopDong}`)) ||
            (maCuocApp && legacyThanhTienByCode.get(`APP:${maCuocApp}`)) ||
            0;
          dtttStored = fromLinkedTt > 0 ? fromLinkedTt : giaDongHoRaw;
        }

        const isTruCuoc = Boolean(r.isTruCuoc);
        const lyDoTruCuoc = r.lyDoTruCuoc || '';

        return {
          id: Number(r.id || idx + 1),
          soHieu,
          soTai: soHieu,
          bienSo,
          bienKiemSoat: bienSo,
          baiXe: r.baiXe || '',
          khuVuc: r.baiXe || '',
          batDau: r.gioDon || null,
          ketThuc: r.gioTra || null,
          kmCoKhach,
          kmRong,
          tongKm,
          thanhTien: giaDongHoRaw,
          doanhThuThucTe: dtttStored,
          thucThu: r.thucThuLaiXe !== null && r.thucThuLaiXe !== undefined ? Number(r.thucThuLaiXe) : null,
          thoiGianCho: Number(r.thoiGianCho || 0),
          diemDau: r.diemDon || '',
          diemCuoi: r.diemTra || '',
          isTruCuoc,
          lyDoTruCuoc,
          isQua5h: false,
          caDoiSoat: ngayDoiSoat,
          ngayGoc: ngayDoiSoat,
          trangThaiCa: isXuongCa ? 'XUONG_CA' : 'LEN_CA',
          hoTenTaiXe: isXuongCa ? null : rawHoTen,
          maTaiXe: isXuongCa ? null : (r.maNV || null),
          laiXeDisplay: isXuongCa ? 'Xuống ca' : rawHoTen,
          isManualDriver: !isXuongCa,
          loaiChecker: r.loaiChecker || r.trangThai || 'Checker',
          loaiCuoc,
          maHopDong: maHopDong || null,
          orderIdXanhSm: orderIdXanhSm || null,
          maCuocApp: maCuocApp || null,
          maCuocVnpay: maCuocVnpay || null,
          idXanhSm: orderIdXanhSm ? 1 : null,
          idCuocApp: maCuocApp ? 1 : null,
          idCuocVnpay: maCuocVnpay ? 1 : null,
          _isLegacyArchive: !hasNewCols,
          _congTyId: inferCongTyIdFromSoHieuStrict(soHieu) || inferCongTyIdFromKhuVucText(r.baiXe),
        };
      });

    // 6. Legacy Skysoft aggregation fallback from duLieuDoanhThu (for past dates before 2026-11-26)
    const legacySkysoftBySoHieu: Record<
      string,
      { kmRong: number; tongKm: number; soTienSky: number }
    > = {};
    for (const dt of dtRes.recordset || []) {
      if (!filterRowScope(dt.soTai, dt.bienKiemSoat, dt.baiXe, dt.congTy)) continue;
      const sh = String(dt.soTai || '').trim().toUpperCase();
      if (!sh) continue;
      if (!legacySkysoftBySoHieu[sh]) {
        legacySkysoftBySoHieu[sh] = { kmRong: 0, tongKm: 0, soTienSky: 0 };
      }
      legacySkysoftBySoHieu[sh].kmRong += Number(dt.kmRong || 0);
      legacySkysoftBySoHieu[sh].tongKm += Number(dt.kmVanDoanh || 0);
      legacySkysoftBySoHieu[sh].soTienSky = Math.max(
        legacySkysoftBySoHieu[sh].soTienSky,
        Number(dt.soTienSky || 0)
      );
    }

    return NextResponse.json({
      success: true,
      ngayDoiSoat,
      counts: {
        hopDong: hdList.length,
        vnpay: vnpList.length,
        xanhSm: xsmList.length,
        appKhachHang: appList.length,
        dongHo: dhList.length,
      },
      hdList,
      vnpList,
      xsmList,
      appList,
      dhList,
      legacySkysoftBySoHieu,
    });
  } catch (error: any) {
    console.error('Error in GET /api/checker/bc-tong-hop-archive:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi tải dữ liệu lịch sử BC TỔNG HỢP' },
      { status: 500 }
    );
  }
}
