import { NextRequest, NextResponse } from 'next/server';
import sql from 'mssql';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { dongBoTatCaCuocXeHopDong } from '@/lib/checkerHopDongCalc';
import { dongBoTatCaCuocXeXanhSm } from '@/lib/checkerXanhSmCalc';
import { dongBoTatCaCuocXeApp } from '@/lib/checkerAppCalc';
import { dongBoTatCaCuocXeVnpay } from '@/lib/checkerVnpayCalc';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import { normalizeDriverCode } from '@/lib/driverCodeNormalizer';

export const dynamic = 'force-dynamic';

type ManualTripTab =
  | 'cuoc-xe-dong-ho'
  | 'hop-dong-tour'
  | 'cuoc-xe-app'
  | 'cuoc-xe-vnpay'
  | 'cuoc-xe-xanh-sm';

/**
 * Chuẩn hóa chuỗi ngày giờ nhập từ input datetime-local ("YYYY-MM-DDTHH:mm" hoặc "YYYY-MM-DDTHH:mm:ss"
 * hoặc "DD/MM/YYYY HH:mm:ss") về đúng chuỗi 'YYYY-MM-DD HH:mm:ss' theo giờ Việt Nam (không lệch múi giờ).
 */
function isValidSqlParts(y: number, mo: number, d: number, hh: number, mi: number, ss: number): boolean {
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12) return false;
  const maxDay = new Date(y, mo, 0).getDate();
  if (d < 1 || d > maxDay) return false;
  if (hh < 0 || hh > 23 || mi < 0 || mi > 59 || ss < 0 || ss > 59) return false;
  return true;
}

function normalizeSqlDateTimeStr(raw: unknown): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;

  // ISO / datetime-local: YYYY-MM-DD[T ]HH:mm(:ss)?
  const mIso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (mIso) {
    const [, y, mo, d, hh = '00', mi = '00', ss = '00'] = mIso;
    if (!isValidSqlParts(Number(y), Number(mo), Number(d), Number(hh), Number(mi), Number(ss))) return null;
    return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')} ${hh.padStart(2, '0')}:${mi.padStart(2, '0')}:${ss.padStart(2, '0')}`;
  }

  // VN: DD/MM/YYYY HH:mm(:ss)?
  const mVn = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (mVn) {
    const [, d, mo, y, hh = '00', mi = '00', ss = '00'] = mVn;
    if (!isValidSqlParts(Number(y), Number(mo), Number(d), Number(hh), Number(mi), Number(ss))) return null;
    return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')} ${hh.padStart(2, '0')}:${mi.padStart(2, '0')}:${ss.padStart(2, '0')}`;
  }

  return null;
}

function addHoursToSqlDateTimeStr(sqlDt: string, hoursToAdd: number): string {
  const m = sqlDt.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return sqlDt;
  const [, y, mo, d, hh, mi, ss] = m.map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d, hh, mi, ss));
  dt.setUTCHours(dt.getUTCHours() + hoursToAdd);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())} ${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}:${pad(dt.getUTCSeconds())}`;
}

function inferShiftDateFromSqlDt(sqlDt: string | null): string {
  if (!sqlDt) {
    const nowVn = new Date(Date.now() + 7 * 3600 * 1000 - 5 * 3600 * 1000);
    return nowVn.toISOString().slice(0, 10);
  }
  const m = sqlDt.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):/);
  if (!m) return sqlDt.slice(0, 10);
  const [, y, mo, d, hh] = m.map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d, hh, 0, 0));
  dt.setUTCHours(dt.getUTCHours() - 5);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function inferKhuVucFromSoTai(soTai: string, explicitKhuVuc?: string): string {
  const kv = String(explicitKhuVuc || '').trim();
  if (kv && kv !== 'ALL') return kv;
  const st = String(soTai || '').trim().toUpperCase();
  if (st.startsWith('CM')) return 'Cà Mau';
  if (st.startsWith('RG') || st.startsWith('KG') || st.startsWith('TH')) return 'Rạch Giá';
  if (st.startsWith('PQ')) return 'Phú Quốc';
  if (st.startsWith('AG')) return 'An Giang';
  if (st.startsWith('VL')) return 'Vĩnh Long';
  if (st.startsWith('CT')) return 'Cần Thơ';
  if (st.startsWith('BL')) return 'Bạc Liêu';
  if (st.startsWith('ST')) return 'Sóc Trăng';
  if (st.startsWith('HG')) return 'Hậu Giang';
  return '';
}

function parseNum(v: unknown, fallback = 0): number {
  if (v === null || v === undefined || v === '') return fallback;
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  const cleaned = String(v).trim().replace(/[^\d.,-]/g, '').replace(/,/g, '.');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

function parseMoney(v: unknown, fallback = 0): number {
  if (v === null || v === undefined || v === '') return fallback;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : fallback;
  const cleaned = String(v).trim().replace(/[^\d-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function genAutoCode(prefix: string): string {
  const nowVn = new Date(Date.now() + 7 * 3600 * 1000);
  const stamp = nowVn.toISOString().replace(/[-:T.Z]/g, '').slice(2, 14);
  const rand = Math.floor(100 + Math.random() * 900);
  return `${prefix}-${stamp}${rand}`;
}

async function resolveVehicleInfo(
  pool: sql.ConnectionPool,
  rawSoTai: string,
  rawBienSo: string
): Promise<{ soTai: string; bienKiemSoat: string; soCho: number }> {
  let soTai = String(rawSoTai || '').trim().toUpperCase();
  let bienKiemSoat = String(rawBienSo || '').trim().toUpperCase();
  let soCho = 4;

  const cleanBks = bienKiemSoat.replace(/[-.\s]/g, '');
  if (soTai || cleanBks) {
    try {
      const ptRes = await pool
        .request()
        .input('soTai', sql.NVarChar(50), soTai)
        .input('cleanBks', sql.NVarChar(50), cleanBks)
        .query(`
          SELECT TOP 1 soTai, bienKiemSoat, ISNULL(soCho, 4) AS soCho
          FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
          WHERE (@soTai <> '' AND (LTRIM(RTRIM(soTai)) = @soTai OR LTRIM(RTRIM(vehicleCode)) = @soTai))
             OR (@cleanBks <> '' AND REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '') = @cleanBks)
          ORDER BY CASE WHEN ngayXoa IS NULL THEN 0 ELSE 1 END, id DESC
        `);
      const found = ptRes.recordset?.[0];
      if (found) {
        if (!soTai && found.soTai) soTai = String(found.soTai).trim().toUpperCase();
        if (!bienKiemSoat && found.bienKiemSoat) bienKiemSoat = String(found.bienKiemSoat).trim().toUpperCase();
        soCho = Number(found.soCho) >= 7 ? 7 : 4;
      }
    } catch {}
  }

  return { soTai, bienKiemSoat, soCho };
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const tab = String(body.tab || '').trim() as ManualTripTab;
    const nguoiTao = auth?.user?.hoTen || auth?.user?.tenDangNhap || 'Checker';
    const scopedCongTyId = auth?.isAdmin ? null : (auth?.congTyId ?? null);

    const validTabs: ManualTripTab[] = [
      'cuoc-xe-dong-ho',
      'hop-dong-tour',
      'cuoc-xe-app',
      'cuoc-xe-vnpay',
      'cuoc-xe-xanh-sm',
    ];
    if (!validTabs.includes(tab)) {
      return NextResponse.json(
        { success: false, error: 'Loại cuốc tạo thủ công không hợp lệ!' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    const { soTai, bienKiemSoat, soCho: ptSoCho } = await resolveVehicleInfo(
      pool,
      body.soTai || body.soHieu || '',
      body.bienKiemSoat || body.bienSo || ''
    );

    if (!soTai && !bienKiemSoat) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng nhập Số hiệu xe (Số tài) hoặc Biển kiểm soát!' },
        { status: 400 }
      );
    }

    const requestedCa = String(body.caDoiSoat || '').trim().slice(0, 10);

    // =========================================================================
    // 1. CUỐC XE ĐỒNG HỒ (THÔ) -> duLieuCuocDongHo
    // =========================================================================
    if (tab === 'cuoc-xe-dong-ho') {
      const batDauStr = normalizeSqlDateTimeStr(body.batDau);
      const ketThucStr = normalizeSqlDateTimeStr(body.ketThuc) || batDauStr;
      if (!batDauStr) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập Thời gian bắt đầu cuốc xe!' },
          { status: 400 }
        );
      }

      const kmCoKhach = Math.max(0, Math.round(parseNum(body.kmCoKhach, 0) * 100) / 100);
      const kmRong = Math.max(0, Math.round(parseNum(body.kmRong, 0) * 100) / 100);
      const tongKmInput = parseNum(body.tongKm, -1);
      const tongKm =
        tongKmInput >= 0
          ? Math.round(tongKmInput * 100) / 100
          : Math.round((kmCoKhach + kmRong) * 100) / 100;
      const thoiGianCho = Math.max(0, Math.round(parseNum(body.thoiGianCho, 0)));
      const thanhTien = Math.max(0, parseMoney(body.thanhTien, 0));
      const thucThu =
        body.thucThu !== undefined && body.thucThu !== null && String(body.thucThu).trim() !== ''
          ? Math.max(0, parseMoney(body.thucThu, thanhTien))
          : thanhTien;

      const diemDau = String(body.diemDau || '').trim();
      const diemCuoi = String(body.diemCuoi || '').trim();
      const hoTenTaiXe = String(body.hoTenTaiXe || '').trim();
      const maTaiXe = normalizeDriverCode(body.maTaiXe || '');
      const ghiChuLaiXe = String(body.ghiChu || body.ghiChuLaiXe || '').trim();
      const loaiCuoc = String(body.loaiCuoc || 'Cuốc lẻ').trim() || 'Cuốc lẻ';
      const isManualDriver = Boolean(hoTenTaiXe || maTaiXe);
      const caDoiSoat =
        /^\d{4}-\d{2}-\d{2}$/.test(requestedCa) ? requestedCa : inferShiftDateFromSqlDt(batDauStr);
      const maCuoc = String(body.maCuoc || '').trim() || genAutoCode('DH');

      const insRes = await pool
        .request()
        .input('soHieu', sql.NVarChar(50), soTai || null)
        .input('bienSo', sql.NVarChar(50), bienKiemSoat || null)
        .input('batDau', sql.VarChar(30), batDauStr)
        .input('ketThuc', sql.VarChar(30), ketThucStr)
        .input('kmCoKhach', sql.Decimal(10, 2), kmCoKhach)
        .input('kmRong', sql.Decimal(10, 2), kmRong)
        .input('tongKm', sql.Decimal(10, 2), tongKm)
        .input('thanhTien', sql.Decimal(18, 2), thanhTien)
        .input('thucThu', sql.Decimal(18, 2), thucThu)
        .input('doanhThuThucTe', sql.Decimal(18, 2), thanhTien)
        .input('thoiGianCho', sql.Decimal(10, 2), thoiGianCho)
        .input('diemDau', sql.NVarChar(255), diemDau || null)
        .input('diemCuoi', sql.NVarChar(255), diemCuoi || null)
        .input('loaiCuoc', sql.NVarChar(50), loaiCuoc)
        .input('maCuoc', sql.NVarChar(100), maCuoc)
        .input('maTaiXe', sql.NVarChar(50), maTaiXe || null)
        .input('hoTenTaiXe', sql.NVarChar(150), hoTenTaiXe || null)
        .input('ghiChuLaiXe', sql.NVarChar(500), ghiChuLaiXe || 'Tạo cuốc đồng hồ thủ công')
        .input('isManualDriver', sql.Bit, isManualDriver ? 1 : 0)
        .input('caDoiSoat', sql.NVarChar(50), caDoiSoat)
        .input('nguoiTao', sql.NVarChar(100), nguoiTao)
        .query(`
          INSERT INTO [checker-namthang].[dbo].[duLieuCuocDongHo] (
            soHieu, bienSo, batDau, ketThuc, kmCoKhach, kmRong, tongKm,
            thanhTien, thucThu, doanhThuThucTe, thoiGianCho,
            diemDau, diemCuoi, loaiCuoc, maCuoc,
            maTaiXe, hoTenTaiXe, ghiChuLaiXe, isManualDriver,
            caDoiSoat, ngayGoc, isQua5h, isTruCuoc, nguoiTao
          )
          OUTPUT INSERTED.*
          VALUES (
            @soHieu, @bienSo,
            TRY_CONVERT(DATETIME, @batDau, 120),
            TRY_CONVERT(DATETIME, @ketThuc, 120),
            @kmCoKhach, @kmRong, @tongKm,
            @thanhTien, @thucThu, @doanhThuThucTe, @thoiGianCho,
            @diemDau, @diemCuoi, @loaiCuoc, @maCuoc,
            @maTaiXe, @hoTenTaiXe, @ghiChuLaiXe, @isManualDriver,
            @caDoiSoat, @caDoiSoat, 0, 0, @nguoiTao
          );
        `);

      // Tự động dò khớp ngay với các nguồn Hợp đồng, Xanh SM, App KH, VNPAY trong ca
      try {
        await dongBoTatCaCuocXeHopDong(pool, caDoiSoat, scopedCongTyId);
        await dongBoTatCaCuocXeXanhSm(pool, caDoiSoat, nguoiTao);
        await dongBoTatCaCuocXeApp(pool, caDoiSoat, nguoiTao);
        await dongBoTatCaCuocXeVnpay(pool, caDoiSoat, nguoiTao);
      } catch (syncErr) {
        console.warn('Lỗi tự động dò khớp sau khi tạo cuốc đồng hồ thủ công:', syncErr);
      }

      invalidateCheckerCache(caDoiSoat);
      invalidateShiftWorksCache(caDoiSoat);

      return NextResponse.json({
        success: true,
        record: insRes.recordset?.[0] || null,
        message: `Đã tạo thủ công cuốc đồng hồ cho xe ${soTai || bienKiemSoat} (${thanhTien.toLocaleString('vi-VN')} đ) thành công!`,
      });
    }

    // =========================================================================
    // 2. HỢP ĐỒNG / TOUR -> duLieuHopDongTour
    // =========================================================================
    if (tab === 'hop-dong-tour') {
      const thoiGianBatDauStr = normalizeSqlDateTimeStr(body.thoiGianBatDau);
      if (!thoiGianBatDauStr) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập Thời gian bắt đầu hợp đồng!' },
          { status: 400 }
        );
      }
      const thoiGianKetThucStr =
        normalizeSqlDateTimeStr(body.thoiGianKetThuc) || addHoursToSqlDateTimeStr(thoiGianBatDauStr, 2);

      const maHopDong = String(body.maHopDong || '').trim() || genAutoCode('HD');
      const giaHopDong = Math.max(0, parseMoney(body.giaHopDong, 0));
      if (giaHopDong <= 0) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập Giá hợp đồng hợp lệ (> 0)!' },
          { status: 400 }
        );
      }

      const diemDon = String(body.diemDon || '').trim();
      const diemTra = String(body.diemTra || '').trim();
      if (!diemDon || !diemTra) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập đầy đủ Điểm đón và Điểm trả của hợp đồng!' },
          { status: 400 }
        );
      }

      const kmQuyDinh = Math.max(0, Math.round(parseNum(body.kmQuyDinh, 0) * 100) / 100);
      const gioChoQuyDinh = Math.max(0, Math.round(parseNum(body.gioChoQuyDinh, 1) * 100) / 100);
      const soChoRaw = String(body.soCho || '').trim();
      const soChoLabel = soChoRaw.includes('7') || (!soChoRaw && ptSoCho >= 7) ? '7 chỗ' : '5 chỗ';
      const chieuDi = String(body.chieuDi || '1 chiều').trim() || '1 chiều';
      const loaiHopDong = String(body.loaiHopDong || 'Hợp đồng thường').trim() || 'Hợp đồng thường';
      const khachDoiTuong = String(body.khachDoiTuong || '').trim();
      const tienKhuyenMai =
        body.tienKhuyenMai !== undefined && body.tienKhuyenMai !== null && String(body.tienKhuyenMai).trim() !== ''
          ? Math.max(0, parseMoney(body.tienKhuyenMai, 0))
          : null;
      const hoTen = String(body.hoTen || '').trim();
      const maNhanVien = normalizeDriverCode(body.maNhanVien || '');
      const ghiChu = String(body.ghiChu || '').trim();
      const caDoiSoat =
        /^\d{4}-\d{2}-\d{2}$/.test(requestedCa) ? requestedCa : inferShiftDateFromSqlDt(thoiGianBatDauStr);
      const khuVuc = inferKhuVucFromSoTai(soTai, body.khuVuc);

      // Kiểm tra trùng mã hợp đồng trong ca
      const dupHd = await pool
        .request()
        .input('maHopDong', sql.NVarChar(100), maHopDong)
        .query(`
          SELECT TOP 1 id FROM [checker-namthang].[dbo].[duLieuHopDongTour] WITH (NOLOCK)
          WHERE maHopDong = @maHopDong AND ISNULL(isHuy, 0) = 0
        `);
      if (dupHd.recordset?.length) {
        return NextResponse.json(
          { success: false, error: `Mã hợp đồng "${maHopDong}" đã tồn tại trên hệ thống!` },
          { status: 400 }
        );
      }

      const insRes = await pool
        .request()
        .input('maHopDong', sql.NVarChar(100), maHopDong)
        .input('thoiGianBatDau', sql.VarChar(30), thoiGianBatDauStr)
        .input('thoiGianKetThuc', sql.VarChar(30), thoiGianKetThucStr)
        .input('bienKiemSoat', sql.NVarChar(50), bienKiemSoat || null)
        .input('soTai', sql.NVarChar(50), soTai || null)
        .input('maNhanVien', sql.NVarChar(50), maNhanVien || null)
        .input('hoTen', sql.NVarChar(150), hoTen || null)
        .input('loaiHopDong', sql.NVarChar(100), loaiHopDong)
        .input('giaHopDong', sql.Decimal(18, 2), giaHopDong)
        .input('khuVuc', sql.NVarChar(100), khuVuc || null)
        .input('chieuDi', sql.NVarChar(50), chieuDi)
        .input('diemDon', sql.NVarChar(255), diemDon)
        .input('diemTra', sql.NVarChar(255), diemTra)
        .input('kmQuyDinh', sql.Decimal(10, 2), kmQuyDinh)
        .input('gioChoQuyDinh', sql.Decimal(10, 2), gioChoQuyDinh)
        .input('soCho', sql.NVarChar(50), soChoLabel)
        .input('khachDoiTuong', sql.NVarChar(150), khachDoiTuong || null)
        .input('tienKhuyenMai', sql.Decimal(18, 2), tienKhuyenMai)
        .input('ghiChu', sql.NVarChar(500), ghiChu || 'Tạo hợp đồng thủ công')
        .input('caDoiSoat', sql.VarChar(20), caDoiSoat)
        .input('nguoiTao', sql.NVarChar(100), nguoiTao)
        .query(`
          INSERT INTO [checker-namthang].[dbo].[duLieuHopDongTour] (
            maHopDong, thoiGianBatDau, thoiGianKetThuc, bienKiemSoat, soTai,
            maNhanVien, hoTen, loaiHopDong, giaHopDong, khuVuc, chieuDi,
            diemDon, diemTra, kmQuyDinh, gioChoQuyDinh, soCho,
            khachDoiTuong, tienKhuyenMai, nguoiPhatDiem, loaiXuLy, ghiChu,
            caDoiSoat, ngayGoc, isQua5h, isGianLan, isHuy, daDoDuoc, nguoiTao
          )
          OUTPUT INSERTED.*
          VALUES (
            @maHopDong,
            TRY_CONVERT(DATETIME, @thoiGianBatDau, 120),
            TRY_CONVERT(DATETIME, @thoiGianKetThuc, 120),
            @bienKiemSoat, @soTai,
            @maNhanVien, @hoTen, @loaiHopDong, @giaHopDong, @khuVuc, @chieuDi,
            @diemDon, @diemTra, @kmQuyDinh, @gioChoQuyDinh, @soCho,
            @khachDoiTuong, @tienKhuyenMai, N'Checker (Thủ công)', N'Tạo mới', @ghiChu,
            @caDoiSoat, @caDoiSoat, 0, 0, 0, 0, @nguoiTao
          );
        `);

      try {
        await dongBoTatCaCuocXeHopDong(pool, caDoiSoat, scopedCongTyId);
      } catch (syncErr) {
        console.warn('Lỗi tự động dò khớp hợp đồng thủ công:', syncErr);
      }

      invalidateCheckerCache(caDoiSoat);
      invalidateShiftWorksCache(caDoiSoat);

      return NextResponse.json({
        success: true,
        record: insRes.recordset?.[0] || null,
        message: `Đã tạo thủ công Hợp đồng #${maHopDong} cho xe ${soTai || bienKiemSoat} (${giaHopDong.toLocaleString('vi-VN')} đ) thành công!`,
      });
    }

    // =========================================================================
    // 3. APP KHÁCH HÀNG -> duLieuCuocApp
    // =========================================================================
    if (tab === 'cuoc-xe-app') {
      const thoiGianLenXeStr = normalizeSqlDateTimeStr(body.thoiGianLenXe);
      if (!thoiGianLenXeStr) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập Thời gian lên xe / đặt xe!' },
          { status: 400 }
        );
      }
      const thoiGianXuongXeStr = normalizeSqlDateTimeStr(body.thoiGianXuongXe) || thoiGianLenXeStr;
      const maCuocApp = String(body.maCuocApp || '').trim() || genAutoCode('APP');
      const kmApp = Math.max(0, Math.round(parseNum(body.kmApp, 0) * 100) / 100);
      const giaApp = Math.max(0, parseMoney(body.giaApp, 0));
      if (giaApp <= 0) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập Giá cước App hợp lệ (> 0)!' },
          { status: 400 }
        );
      }
      const tienKhuyenMai = Math.max(0, parseMoney(body.tienKhuyenMai, 0));
      const diaDiemDon = String(body.diaDiemDon || '').trim();
      const diaDiemTra = String(body.diaDiemTra || '').trim();
      const diaDiem = [diaDiemDon, diaDiemTra].filter(Boolean).join('\n');
      const hoTenKh = String(body.hoTenKh || '').trim();
      const dienThoaiKh = String(body.dienThoaiKh || '').trim();
      const dienThoaiTaiXe = String(body.dienThoaiTaiXe || '').trim();
      const loaiDichVu =
        String(body.loaiDichVu || '').trim() || (ptSoCho >= 7 ? 'Taxi 7 chỗ' : 'Taxi 4 chỗ');
      const caDoiSoat =
        /^\d{4}-\d{2}-\d{2}$/.test(requestedCa) ? requestedCa : inferShiftDateFromSqlDt(thoiGianLenXeStr);
      const khuVuc = inferKhuVucFromSoTai(soTai, body.khuVuc);

      const insRes = await pool
        .request()
        .input('maCuocApp', sql.NVarChar(100), maCuocApp)
        .input('thoiGianLenXe', sql.VarChar(30), thoiGianLenXeStr)
        .input('thoiGianXuongXe', sql.VarChar(30), thoiGianXuongXeStr)
        .input('bienKiemSoat', sql.NVarChar(50), bienKiemSoat || null)
        .input('soTai', sql.NVarChar(50), soTai || null)
        .input('dienThoaiTaiXe', sql.NVarChar(50), dienThoaiTaiXe || null)
        .input('dienThoaiKh', sql.NVarChar(50), dienThoaiKh || null)
        .input('hoTenKh', sql.NVarChar(150), hoTenKh || 'Khách App')
        .input('diaDiemDon', sql.NVarChar(255), diaDiemDon || null)
        .input('diaDiemTra', sql.NVarChar(255), diaDiemTra || null)
        .input('diaDiem', sql.NVarChar(500), diaDiem || null)
        .input('kmApp', sql.Decimal(10, 2), kmApp)
        .input('giaApp', sql.Decimal(18, 2), giaApp)
        .input('tienKhuyenMai', sql.Decimal(18, 2), tienKhuyenMai)
        .input('loaiDichVu', sql.NVarChar(100), loaiDichVu)
        .input('khuVuc', sql.NVarChar(100), khuVuc || null)
        .input('caDoiSoat', sql.VarChar(20), caDoiSoat)
        .input('nguoiTao', sql.NVarChar(100), nguoiTao)
        .query(`
          INSERT INTO [checker-namthang].[dbo].[duLieuCuocApp] (
            maCuocApp, thoiGianDatXe, thoiGianLenXe, thoiGianXuongXe,
            bienKiemSoat, soTai, dienThoaiTaiXe, dienThoaiKh, hoTenKh,
            diaDiemDon, diaDiemTra, diaDiem,
            kmApp, giaApp, tienKhuyenMai,
            trangThai, loaiDichVu, doiTac, khuVuc,
            caDoiSoat, ngayGoc, isQua5h, isHuy, nguoiTao
          )
          OUTPUT INSERTED.*
          VALUES (
            @maCuocApp,
            TRY_CONVERT(DATETIME, @thoiGianLenXe, 120),
            TRY_CONVERT(DATETIME, @thoiGianLenXe, 120),
            TRY_CONVERT(DATETIME, @thoiGianXuongXe, 120),
            @bienKiemSoat, @soTai, @dienThoaiTaiXe, @dienThoaiKh, @hoTenKh,
            @diaDiemDon, @diaDiemTra, @diaDiem,
            @kmApp, @giaApp, @tienKhuyenMai,
            N'(3) CUỐC XE HOÀN TẤT', @loaiDichVu, N'APP Khách hàng', @khuVuc,
            @caDoiSoat, @caDoiSoat, 0, 0, @nguoiTao
          );
        `);

      try {
        await dongBoTatCaCuocXeApp(pool, caDoiSoat, nguoiTao);
      } catch (syncErr) {
        console.warn('Lỗi tự động dò khớp cuốc App KH thủ công:', syncErr);
      }

      invalidateCheckerCache(caDoiSoat);
      invalidateShiftWorksCache(caDoiSoat);

      return NextResponse.json({
        success: true,
        record: insRes.recordset?.[0] || null,
        message: `Đã tạo thủ công cuốc App KH #${maCuocApp} cho xe ${soTai || bienKiemSoat} (${giaApp.toLocaleString('vi-VN')} đ) thành công!`,
      });
    }

    // =========================================================================
    // 4. VNPAY -> duLieuCuocVnpay
    // =========================================================================
    if (tab === 'cuoc-xe-vnpay') {
      const thoiGianPhatSinhStr = normalizeSqlDateTimeStr(body.thoiGianPhatSinh);
      if (!thoiGianPhatSinhStr) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập Thời điểm phát sinh giao dịch VNPAY!' },
          { status: 400 }
        );
      }
      const maGiaoDich = String(body.maGiaoDich || '').trim() || genAutoCode('VNP');
      const kmVnpay = Math.max(0, Math.round(parseNum(body.kmVnpay, 0) * 100) / 100);
      const tienCuoc = Math.max(0, parseMoney(body.tienCuoc ?? body.veViVnpay, 0));
      if (tienCuoc <= 0) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập Tiền cước VNPAY hợp lệ (> 0)!' },
          { status: 400 }
        );
      }

      const diemDon = String(body.diemDon || '').trim();
      const diemTra = String(body.diemTra || '').trim();
      const hoTen = String(body.hoTen || '').trim();
      const maLaiXe = normalizeDriverCode(body.maLaiXe || body.maNhanVien || '');
      const dienThoaiLaiXe = String(body.dienThoaiLaiXe || '').trim();
      const tenKhachHang = String(body.tenKhachHang || 'Khách VNPAY').trim() || 'Khách VNPAY';
      const dienThoaiKh = String(body.dienThoaiKh || '').trim();
      const hinhThucThanhToan = String(body.hinhThucThanhToan || 'Mobile banking').trim() || 'Mobile banking';
      const dichVu =
        String(body.dichVu || '').trim() || (ptSoCho >= 7 ? 'Taxi 7 chỗ' : 'Taxi 4 chỗ');
      const caDoiSoat =
        /^\d{4}-\d{2}-\d{2}$/.test(requestedCa) ? requestedCa : inferShiftDateFromSqlDt(thoiGianPhatSinhStr);
      const khuVuc = inferKhuVucFromSoTai(soTai, body.khuVuc);

      const insRes = await pool
        .request()
        .input('maGiaoDich', sql.NVarChar(100), maGiaoDich)
        .input('thoiGianPhatSinh', sql.VarChar(30), thoiGianPhatSinhStr)
        .input('bienKiemSoat', sql.NVarChar(50), bienKiemSoat || null)
        .input('soTai', sql.NVarChar(50), soTai || null)
        .input('maLaiXe', sql.NVarChar(50), maLaiXe || null)
        .input('hoTen', sql.NVarChar(150), hoTen || null)
        .input('dienThoaiLaiXe', sql.NVarChar(50), dienThoaiLaiXe || null)
        .input('tenKhachHang', sql.NVarChar(150), tenKhachHang)
        .input('dienThoaiKh', sql.NVarChar(50), dienThoaiKh || null)
        .input('kmVnpay', sql.Decimal(10, 2), kmVnpay)
        .input('tienCuoc', sql.Decimal(18, 2), tienCuoc)
        .input('hinhThucThanhToan', sql.NVarChar(100), hinhThucThanhToan)
        .input('diemDon', sql.NVarChar(255), diemDon || null)
        .input('diemTra', sql.NVarChar(255), diemTra || null)
        .input('dichVu', sql.NVarChar(100), dichVu)
        .input('khuVuc', sql.NVarChar(100), khuVuc || null)
        .input('caDoiSoat', sql.VarChar(20), caDoiSoat)
        .input('nguoiTao', sql.NVarChar(100), nguoiTao)
        .query(`
          INSERT INTO [checker-namthang].[dbo].[duLieuCuocVnpay] (
            idDoiTac, idHeThong, maGiaoDich, thoiGianPhatSinh, thoiGianGiaoDich,
            dienThoaiKh, tenKhachHang, kmVnpay, veViVnpay, truVnpay, doanhThuVnpay,
            hinhThucThanhToan, trangThaiThanhToan, dienThoaiLaiXe, maLaiXe, maNhanVien, hoTen,
            soTai, bienKiemSoat, trangThaiChuyenDi, diemDon, diemTra, dichVu,
            khuVuc, caDoiSoat, ngayGoc, isQua5h, isHuy, doanhThuThucTe, nguoiTao
          )
          OUTPUT INSERTED.*
          VALUES (
            @maGiaoDich, @maGiaoDich, @maGiaoDich,
            TRY_CONVERT(DATETIME, @thoiGianPhatSinh, 120),
            TRY_CONVERT(DATETIME, @thoiGianPhatSinh, 120),
            @dienThoaiKh, @tenKhachHang, @kmVnpay, @tienCuoc, 0, @tienCuoc,
            @hinhThucThanhToan, N'Đã thanh toán', @dienThoaiLaiXe, @maLaiXe, @maLaiXe, @hoTen,
            @soTai, @bienKiemSoat, N'Hoàn thành', @diemDon, @diemTra, @dichVu,
            @khuVuc, @caDoiSoat, @caDoiSoat, 0, 0, 0, @nguoiTao
          );
        `);

      try {
        await dongBoTatCaCuocXeVnpay(pool, caDoiSoat, nguoiTao);
      } catch (syncErr) {
        console.warn('Lỗi tự động dò khớp cuốc VNPAY thủ công:', syncErr);
      }

      invalidateCheckerCache(caDoiSoat);
      invalidateShiftWorksCache(caDoiSoat);

      return NextResponse.json({
        success: true,
        record: insRes.recordset?.[0] || null,
        message: `Đã tạo thủ công cuốc VNPAY #${maGiaoDich} cho xe ${soTai || bienKiemSoat} (${tienCuoc.toLocaleString('vi-VN')} đ) thành công!`,
      });
    }

    // =========================================================================
    // 5. XANH SM (GSM) -> duLieuCuocXanhSm
    // =========================================================================
    const orderTimeStr = normalizeSqlDateTimeStr(body.orderTime);
    if (!orderTimeStr) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng nhập Thời gian đặt cuốc Xanh SM!' },
        { status: 400 }
      );
    }
    const completedTimeStr = normalizeSqlDateTimeStr(body.completedTime);
    const orderId = String(body.orderId || '').trim() || genAutoCode('GSM');
    const distance = Math.max(0, Math.round(parseNum(body.distance, 0) * 100) / 100);
    const totalFeeDisplay = Math.max(0, parseMoney(body.totalFeeDisplay, 0));
    if (totalFeeDisplay <= 0) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng nhập Giá cước Xanh SM (Total Fee) hợp lệ (> 0)!' },
        { status: 400 }
      );
    }
    const discount = Math.max(0, parseMoney(body.discount, 0));
    const tipAmount = Math.max(0, parseMoney(body.tipAmount, 0));
    const defaultPay = Math.max(0, totalFeeDisplay - discount);
    const totalPayDisplay =
      body.totalPayDisplay !== undefined && body.totalPayDisplay !== null && String(body.totalPayDisplay).trim() !== ''
        ? Math.max(0, parseMoney(body.totalPayDisplay, defaultPay))
        : defaultPay;
    const truChenhLech = Math.max(0, totalFeeDisplay - totalPayDisplay);

    const paymentMethod = String(body.paymentMethod || 'cash').trim() || 'cash';
    const pickUpAddress = String(body.pickUpAddress || '').trim();
    const dropOffAddress = String(body.dropOffAddress || '').trim();
    const hoTen = String(body.hoTen || '').trim();
    const maNhanVien = normalizeDriverCode(body.maNhanVien || '');
    const driverPhoneNumber = String(body.driverPhoneNumber || '').trim();
    const customerPhoneNumber = String(body.customerPhoneNumber || '').trim();
    const serviceName = String(body.serviceName || 'Taxi điện Nam Thắng').trim() || 'Taxi điện Nam Thắng';
    const ghiChuVeViGsm = String(body.ghiChu || body.ghiChuVeViGsm || '').trim();
    const caDoiSoat =
      /^\d{4}-\d{2}-\d{2}$/.test(requestedCa) ? requestedCa : inferShiftDateFromSqlDt(orderTimeStr);
    const khuVuc = inferKhuVucFromSoTai(soTai, body.khuVuc);

    await pool.request().query(`
      IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'isManualCreated') IS NULL
        ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD isManualCreated BIT NULL;
    `);

    const insRes = await pool
      .request()
      .input('orderId', sql.NVarChar(100), orderId)
      .input('orderTime', sql.VarChar(30), orderTimeStr)
      .input('completedTime', sql.VarChar(30), completedTimeStr)
      .input('driverPhoneNumber', sql.NVarChar(50), driverPhoneNumber || null)
      .input('bienKiemSoat', sql.NVarChar(50), bienKiemSoat || null)
      .input('soTai', sql.NVarChar(50), soTai || null)
      .input('pickUpAddress', sql.NVarChar(500), pickUpAddress || null)
      .input('dropOffAddress', sql.NVarChar(500), dropOffAddress || null)
      .input('distance', sql.Decimal(10, 2), distance)
      .input('paymentMethod', sql.NVarChar(50), paymentMethod)
      .input('discount', sql.Decimal(18, 2), discount)
      .input('tipAmount', sql.Decimal(18, 2), tipAmount)
      .input('totalFeeDisplay', sql.Decimal(18, 2), totalFeeDisplay)
      .input('totalPayDisplay', sql.Decimal(18, 2), totalPayDisplay)
      .input('truChenhLech', sql.Decimal(18, 2), truChenhLech)
      .input('customerPhoneNumber', sql.NVarChar(50), customerPhoneNumber || null)
      .input('serviceName', sql.NVarChar(100), serviceName)
      .input('khuVuc', sql.NVarChar(100), khuVuc || null)
      .input('caDoiSoat', sql.VarChar(20), caDoiSoat)
      .input('maNhanVien', sql.NVarChar(50), maNhanVien || null)
      .input('hoTen', sql.NVarChar(150), hoTen || null)
      .input('ghiChuVeViGsm', sql.NVarChar(500), ghiChuVeViGsm || null)
      .input('nguoiTao', sql.NVarChar(100), nguoiTao)
      .query(`
        INSERT INTO [checker-namthang].[dbo].[duLieuCuocXanhSm] (
          orderId, maCuocGsm, orderTime, thoiGianCuoc, completedTime,
          driverPhoneNumber, driverVehiclePlate, bienKiemSoat,
          pickUpAddress, dropOffAddress, distance, kmGsm,
          paymentMethod, discount, tipAmount,
          totalFeeDisplay, giaGsm, totalPayDisplay, veViGsm,
          soTai, status, customerPhoneNumber, serviceName,
          khuVuc, caDoiSoat, ngayGoc, isQua5h, isHuy,
          maNhanVien, hoTen, truChenhLechGsm, ghiChuVeViGsm, nguoiTao, isManualCreated
        )
        OUTPUT INSERTED.*
        VALUES (
          @orderId, @orderId,
          TRY_CONVERT(DATETIME, @orderTime, 120),
          TRY_CONVERT(DATETIME, @orderTime, 120),
          CASE WHEN @completedTime IS NOT NULL THEN TRY_CONVERT(DATETIME, @completedTime, 120) ELSE NULL END,
          @driverPhoneNumber, @bienKiemSoat, @bienKiemSoat,
          @pickUpAddress, @dropOffAddress, @distance, @distance,
          @paymentMethod, @discount, @tipAmount,
          @totalFeeDisplay, @totalFeeDisplay, @totalPayDisplay, @totalPayDisplay,
          @soTai, 'COMPLETED', @customerPhoneNumber, @serviceName,
          @khuVuc, @caDoiSoat, @caDoiSoat, 0, 0,
          @maNhanVien, @hoTen, @truChenhLech, @ghiChuVeViGsm, @nguoiTao, 1
        );
      `);

    try {
      await dongBoTatCaCuocXeXanhSm(pool, caDoiSoat, nguoiTao);
    } catch (syncErr) {
      console.warn('Lỗi tự động dò khớp cuốc Xanh SM thủ công:', syncErr);
    }

    invalidateCheckerCache(caDoiSoat);
    invalidateShiftWorksCache(caDoiSoat);

    return NextResponse.json({
      success: true,
      record: insRes.recordset?.[0] || null,
      message: `Đã tạo thủ công cuốc Xanh SM #${orderId} cho xe ${soTai || bienKiemSoat} (${totalFeeDisplay.toLocaleString('vi-VN')} đ) thành công!`,
    });
  } catch (error: any) {
    console.error('Error in POST /api/checker/tao-cuoc-thu-cong:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi tạo cuốc xe thủ công' },
      { status: 500 }
    );
  }
}
