import { NextRequest, NextResponse } from 'next/server';
import sql from 'mssql';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { buildRegionCondition, buildSqlKhongCheckerCondition } from '@/lib/tongHopDoanhThuService';
import * as XLSX from 'xlsx';

import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import {
  getShiftWorksList,
  resolvePhieuCheckerAuth,
  sanitizeKhuVucForAuth,
  parseCaDoiSoatParts,
} from '@/lib/phieuCheckerPayloadService';
import {
  buildSqlStrictCompanyFilterForDh,
  buildSqlStrictCompanyFilterForHopDong,
  getCompanyNameById,
} from '@/lib/companyScope';
import {
  getChuyenKhoanDuThieuRows,
  findMatchingShiftWork,
  extractMaNhanVienFromText,
  inferCongTyIdFromPrefix,
  isEntryMatchingKhuVuc,
} from '@/lib/chuyenKhoanDuThieuService';
import {
  sqlNormalizeDriverCode,
  sqlAltDriverCodeForJoin,
  stripDriverCodeB,
} from '@/lib/driverCodeNormalizer';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    let auth = await getAuthenticatedUser(request);
    const { searchParams } = new URL(request.url);

    const clientUserId = searchParams.get('userId') || request.headers.get('x-user-id');
    const clientCongTyId = searchParams.get('congTyId');

    const tab = (searchParams.get('tab') || 'shiftworks').toLowerCase();
    const caDoiSoat = searchParams.get('caDoiSoat') || searchParams.get('ngayDoiSoat') || searchParams.get('ngay') || '2026-10-05';
    const rawKhuVuc = searchParams.get('khuVuc') || 'ALL';
    const search = searchParams.get('search')?.trim().toLowerCase() || '';
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const rawPageSize = parseInt(searchParams.get('pageSize') || '50', 10);
    const isAll = searchParams.get('pageSize') === 'all' || rawPageSize >= 10000 || rawPageSize === -1;
    const pageSize = isAll ? 1000000 : Math.min(500, Math.max(10, rawPageSize));
    const action = searchParams.get('action'); // 'list' | 'export-all' | 'export-sheet'
    const forceRefresh = searchParams.get('refresh') === '1' || searchParams.get('refresh') === 'true' || searchParams.get('forceRefresh') === '1';

    const pool = await getDbPool();

    if (forceRefresh && !action) {
      // Chỉ xóa cache để làm mới dữ liệu mới nhất (TUYỆT ĐỐI KHÔNG ghi/cập nhật dữ liệu lên SQL khi mở menu hoặc bấm Cập nhật)
      invalidateCheckerCache('phieu-checker-refresh-readonly');
      invalidateShiftWorksCache(caDoiSoat);
    }

    const { congTyId, effectiveAuth } = await resolvePhieuCheckerAuth(
      pool,
      auth,
      clientUserId,
      clientCongTyId
    );
    const isAdmin = Boolean(effectiveAuth?.isAdmin);
    const khuVuc = sanitizeKhuVucForAuth(rawKhuVuc, effectiveAuth);
    const companyScope = {
      isAdmin,
      congTyId: congTyId ?? null,
      tenCongTy: getCompanyNameById(congTyId, effectiveAuth?.user?.tenCongTy),
      allowedKhuVucs: effectiveAuth?.allowedKhuVucs ?? null,
    };

    // Tài khoản không phải ADMIN và chưa được gán công ty -> không được xem dữ liệu
    if (!isAdmin && !congTyId && !action) {
      return NextResponse.json({
        success: true,
        tab,
        caDoiSoat,
        total: 0,
        page,
        pageSize,
        totalPages: 1,
        stats: {},
        drivers: [],
        companyScope,
        data: [],
      });
    }

    const { tpStartWindow, tpEndWindow } = parseCaDoiSoatParts(caDoiSoat);

    // 1. ACTION: EXPORT TO EXCEL (ĐẦY ĐỦ 100% CÁC ROW CHO CẢ EXPORT-ALL HOẶC EXPORT-SHEET)
    if (action === 'export-all' || action === 'export-sheet') {
      const wb = XLSX.utils.book_new();
      const needShiftWorks = action === 'export-all' || (action === 'export-sheet' && tab === 'shiftworks');
      const needContracts = action === 'export-all' || (action === 'export-sheet' && tab === 'contracts');
      const needTrips = action === 'export-all' || (action === 'export-sheet' && tab === 'trips');
      const needCkDuThieu = action === 'export-sheet' && tab === 'chuyen-khoan-du-thieu';

      const [swExportRows, ctRows, tpRows, ckExportRows] = await Promise.all([
        // Sheet 1: ShiftWorks
        needShiftWorks
          ? (async () => {
              let swList = await getShiftWorksList(pool, caDoiSoat, khuVuc, effectiveAuth, forceRefresh);
              if (search && action === 'export-sheet') {
                swList = swList.filter((r) => {
                  return (
                    (r.soHieuXe && r.soHieuXe.toLowerCase().includes(search)) ||
                    (r.bienSo && r.bienSo.toLowerCase().includes(search)) ||
                    (r.hoTenMaNhanVien && r.hoTenMaNhanVien.toLowerCase().includes(search)) ||
                    (r.hinhThucLuong && r.hinhThucLuong.toLowerCase().includes(search))
                  );
                });
              }
              return swList.map((r) => ({
                'Số hiệu xe': r.soHieuXe,
                'Họ tên - mã nhân viên': r.hoTenMaNhanVien,
                'doanh thu tổng tháng': r.doanhThuTongThang,
                '6. DOANH THU THỰC TẾ': r.doanhThuThucTe,
                'qrContext': r.qrContext,
                'qrUrl': r.qrUrl,
                '30. TRỪ KHÁC': r.truKhac,
                '33. TRUY THU KHÁC': r.truyThuKhac,
                '14. tổng tiền thực thu': r.tongTienThucThu,
                '26. về ví gsm + tip gsm': r.veViGsmTipGsm,
                '28. Trừ KM GSM': r.truKhuyenMaiGsm,
                '29. Trừ KM App KH': (r as any).truKhuyenMaiAppKhach ?? r.truAppKhachHang,
                'bank_Id': r.bank_Id,
                'createdAt': r.createdAt,
                '42. Hình thức lương': r.hinhThucLuong,
                'area': r.area,
                'ranking': r.ranking,
                '52. Tiền Xăng': r.tienXang,
                '37. Trả Trước Trả Sau': r.traTruocTraSau,
              }));
            })()
          : Promise.resolve(null),

        // Sheet 2: Contracts
        needContracts
          ? (async () => {
              const ctSql = `
                SET NOCOUNT ON;
                DROP TABLE IF EXISTS #DayShiftsExportContracts;
                SELECT 
                  lc.soTai,
                  lc.bienKiemSoat,
                  ${sqlNormalizeDriverCode('lc.maTaiXe')} AS maTaiXe,
                  lc.hoTenTaiXe,
                  lc.thoiGianLenCa AS thoiGianBatDau,
                  lc.thoiGianTraCa AS thoiGianKetThuc
                INTO #DayShiftsExportContracts
                FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
                WHERE (lc.trangThaiCa IS NULL OR lc.trangThaiCa NOT LIKE N'%xuống%')
                  AND (lc.thoiGianLenCa < @tpEndWindow AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa >= @tpStartWindow))
                UNION ALL
                SELECT 
                  COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) AS soTai,
                  pt.bienKiemSoat,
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

                CREATE INDEX IX_Temp_ShiftsContracts ON #DayShiftsExportContracts(soTai, thoiGianBatDau DESC);
                CREATE INDEX IX_Temp_ShiftsContracts_Bks ON #DayShiftsExportContracts(bienKiemSoat, thoiGianBatDau DESC);

                SELECT 
                  hd.soTai AS [Số hiệu xe],
                  CASE 
                    WHEN hd.diemDon IS NOT NULL AND hd.diemTra IS NOT NULL AND hd.diemDon <> '' AND hd.diemTra <> ''
                      THEN CONCAT(hd.diemDon, ' -> ', hd.diemTra)
                    WHEN hd.diemDon IS NOT NULL AND hd.diemDon <> '' THEN hd.diemDon
                    WHEN hd.diemTra IS NOT NULL AND hd.diemTra <> '' THEN hd.diemTra
                    ELSE ISNULL(hd.chieuDi, '')
                  END AS [Lộ trình hợp đồng (Điểm đăng ký -> Điểm kết thúc)],
                  ISNULL(hd.giaHopDong, 0) AS [Giá hợp đồng đăng ký],
                  CONCAT(
                    CAST(CAST(ROUND(ISNULL(hd.kmQuyDinh, 0), 0) AS int) AS varchar(20)), ' km - ', 
                    CAST(CAST(ROUND(ISNULL(hd.gioChoQuyDinh, 0), 0) AS int) AS varchar(20)), N' giờ'
                  ) AS [Km - giờ chờ quy định],
                  CONCAT(
                    CAST(CAST(ROUND(ISNULL(dh.kmVuot, 0), 0) AS int) AS varchar(20)), ' km - ', 
                    CAST(CAST(ROUND(ISNULL(dh.phutChoVuot, 0), 0) AS int) AS varchar(20)), N' phút'
                  ) AS [Km - giờ chờ vượt],
                  ISNULL(calc_ct.tongTruyThu, 0) AS [Tổng truy thu hợp đồng],
                  ISNULL(calc_ct.tongGiamTru, 0) AS [Tổng giảm trừ hợp đồng],
                  ISNULL(calc_ct.doanhThuThucTe, 0) AS [Doanh thu thực tế từ hợp đồng],
                  CASE 
                    WHEN s.hoTenTaiXe IS NOT NULL THEN
                      CASE 
                        WHEN s.maTaiXe IS NOT NULL AND s.maTaiXe <> '' THEN CONCAT(s.hoTenTaiXe, ' - ', s.maTaiXe)
                        ELSE s.hoTenTaiXe
                      END
                    WHEN hd.hoTen IS NOT NULL AND hd.hoTen <> '' THEN
                      CASE 
                        WHEN hd.maNhanVien IS NOT NULL AND hd.maNhanVien <> '' THEN CONCAT(hd.hoTen, ' - ', ${sqlNormalizeDriverCode('hd.maNhanVien')})
                        ELSE hd.hoTen
                      END
                    ELSE ''
                  END AS [Họ tên - mã nhân viên],
                  hd.caDoiSoat AS [createdAt]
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
                    FROM #DayShiftsExportContracts s1
                    WHERE hd.soTai IS NOT NULL AND hd.soTai <> '' AND s1.soTai = hd.soTai
                      AND ((hd.thoiGianBatDau IS NOT NULL AND s1.thoiGianBatDau <= hd.thoiGianBatDau AND (s1.thoiGianKetThuc IS NULL OR s1.thoiGianKetThuc >= hd.thoiGianBatDau)) OR hd.thoiGianBatDau IS NULL)
                    UNION ALL
                    SELECT s2.maTaiXe, s2.hoTenTaiXe, s2.thoiGianBatDau
                    FROM #DayShiftsExportContracts s2
                    WHERE hd.bienKiemSoat IS NOT NULL AND hd.bienKiemSoat <> '' AND s2.bienKiemSoat = hd.bienKiemSoat
                      AND ((hd.thoiGianBatDau IS NOT NULL AND s2.thoiGianBatDau <= hd.thoiGianBatDau AND (s2.thoiGianKetThuc IS NULL OR s2.thoiGianKetThuc >= hd.thoiGianBatDau)) OR hd.thoiGianBatDau IS NULL)
                  ) u
                  ORDER BY u.thoiGianBatDau DESC
                ) s
                WHERE hd.caDoiSoat = @caDoiSoat
                  AND NOT (${buildSqlKhongCheckerCondition('COALESCE(hd.bienKiemSoat, dh.bienSo)', 'COALESCE(hd.soTai, dh.soHieu)', congTyId)})
                  AND (hd.daDoDuoc = 1 OR hd.cuocDongHoId IS NOT NULL)
                  AND ISNULL(hd.isHuy, 0) = 0
                  AND (ISNULL(hd.ghiChu, '') NOT LIKE N'%Hủy do không đủ 20km%' OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (hd.soTai LIKE 'PQ%' OR dh.soHieu LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')))
                  AND ISNULL(hd.ghiChu, '') NOT LIKE N'%Đã hủy%'
                  AND ISNULL(hd.ghiChu, '') NOT LIKE N'%trùng cuốc%'
                  AND (dh.id IS NULL OR (dh.idXanhSm IS NULL AND dh.idCuocVnpay IS NULL))
                  AND (dh.id IS NULL OR ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (hd.soTai LIKE 'PQ%' OR dh.soHieu LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')))
                  AND (dh.id IS NULL OR ISNULL(dh.loaiCuoc, N'Cuốc lẻ') = N'Cuốc hợp đồng')
                  ${
                    !isAdmin && !congTyId
                      ? 'AND 1=0'
                      : congTyId
                      ? `AND ${buildSqlStrictCompanyFilterForHopDong('hd', 'dh', congTyId, 'authCongTyId')}`
                      : ''
                  }
                  ${
                    khuVuc && khuVuc !== 'ALL'
                      ? `AND (${buildRegionCondition(khuVuc, 'khuVucExportContracts').replace(/\bsoHieu\b/g, 'hd.soTai').replace(/\bbienSo\b/g, 'hd.bienKiemSoat').replace(/\bdiemDau\b/g, 'hd.diemDon').replace(/\bdiemCuoi\b/g, 'hd.diemTra')} OR hd.khuVuc LIKE @khuVucExportContracts)`
                      : ''
                  }
                  ${
                    search && action === 'export-sheet'
                      ? `AND (
                          hd.maHopDong LIKE @searchExportContracts OR
                          hd.soTai LIKE @searchExportContracts OR
                          hd.bienKiemSoat LIKE @searchExportContracts OR
                          hd.hoTen LIKE @searchExportContracts OR
                          hd.maNhanVien LIKE @searchExportContracts OR
                          hd.diemDon LIKE @searchExportContracts OR
                          hd.diemTra LIKE @searchExportContracts
                        )`
                      : ''
                  }
                ORDER BY hd.maHopDong ASC;

                DROP TABLE IF EXISTS #DayShiftsExportContracts;
              `;
              const ctReq = pool.request()
                .input('caDoiSoat', sql.VarChar(20), caDoiSoat)
                .input('tpStartWindow', sql.DateTime, new Date(tpStartWindow))
                .input('tpEndWindow', sql.DateTime, new Date(tpEndWindow));
              if (congTyId) {
                ctReq.input('authCongTyId', sql.Int, congTyId);
              }
              if (khuVuc && khuVuc !== 'ALL') {
                ctReq.input('khuVucExportContracts', sql.NVarChar, `%${khuVuc}%`);
              }
              if (search && action === 'export-sheet') {
                ctReq.input('searchExportContracts', sql.NVarChar, `%${search}%`);
              }
              const ctRes = await ctReq.query(ctSql);
              return ctRes.recordset || [];
            })()
          : Promise.resolve(null),

        // Sheet 3: Trips
        needTrips
          ? (async () => {
              const tpSql = `
                SET NOCOUNT ON;
                DROP TABLE IF EXISTS #DayShiftsExportTrips;
                SELECT 
                  lc.soTai,
                  lc.bienKiemSoat,
                  ${sqlNormalizeDriverCode('lc.maTaiXe')} AS maTaiXe,
                  lc.hoTenTaiXe,
                  lc.thoiGianLenCa AS thoiGianBatDau,
                  lc.thoiGianTraCa AS thoiGianKetThuc
                INTO #DayShiftsExportTrips
                FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
                WHERE (lc.trangThaiCa IS NULL OR lc.trangThaiCa NOT LIKE N'%xuống%')
                  AND (lc.thoiGianLenCa < @tpEndWindow AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa >= @tpStartWindow))
                UNION ALL
                SELECT 
                  COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) AS soTai,
                  pt.bienKiemSoat,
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

                CREATE INDEX IX_Temp_ShiftsTrips ON #DayShiftsExportTrips(soTai, thoiGianBatDau DESC);
                CREATE INDEX IX_Temp_ShiftsTrips_Bks ON #DayShiftsExportTrips(bienKiemSoat, thoiGianBatDau DESC);

                SELECT 
                  dh.soHieu AS [Số hiệu xe],
                  CONVERT(varchar(19), dh.batDau, 120) AS [ngày giờ đón],
                  CONVERT(varchar(19), dh.ketThuc, 120) AS [ngày giờ trả],
                  ISNULL(dh.kmCoKhach, 0) AS [km có khách],
                  COALESCE(NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.thanhTien, 0)) AS [doanh thu thực tê],
                  ISNULL(dh.diemDau, '') AS [điểm đi],
                  ISNULL(dh.diemCuoi, '') AS [điểm đến],
                  CASE 
                    WHEN dh.loaiCuoc = N'Cuốc hợp đồng' AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 THEN N'CUỐC LẺ'
                    WHEN dh.loaiCuoc = N'Cuốc app Xanh SM' OR dh.idXanhSm IS NOT NULL OR dh.orderIdXanhSm IS NOT NULL THEN N'Xanh SM'
                    WHEN dh.loaiCuoc = N'Cuốc app VNPAY' OR dh.idCuocVnpay IS NOT NULL OR dh.maCuocVnpay IS NOT NULL THEN N'VNPAY'
                    WHEN dh.loaiCuoc = N'Cuốc app khách hàng' OR dh.idCuocApp IS NOT NULL OR dh.maCuocApp IS NOT NULL THEN N'APP KHÁCH HÀNG'
                    ELSE N'CUỐC LẺ'
                  END AS [loại cuốc],
                  CASE 
                    WHEN dh.isManualDriver = 1 AND dh.hoTenTaiXe IS NOT NULL AND dh.hoTenTaiXe <> '' THEN
                      CASE 
                        WHEN dh.maTaiXe IS NOT NULL AND dh.maTaiXe <> '' THEN CONCAT(dh.hoTenTaiXe, ' - ', ${sqlNormalizeDriverCode('dh.maTaiXe')})
                        ELSE dh.hoTenTaiXe
                      END
                    WHEN s.hoTenTaiXe IS NOT NULL THEN
                      CASE 
                        WHEN s.maTaiXe IS NOT NULL AND s.maTaiXe <> '' THEN CONCAT(s.hoTenTaiXe, ' - ', s.maTaiXe)
                        ELSE s.hoTenTaiXe
                      END
                    ELSE ''
                  END AS [họ tên - mã nhân viên],
                  dh.caDoiSoat AS [createdAt],
                  CASE 
                    WHEN dh.soHieu LIKE 'PQ%'
                      THEN (SELECT TOP 1 ISNULL(area, '') FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'NTPQ' OR id = 6)
                    WHEN dh.soHieu LIKE 'RG%' OR dh.soHieu LIKE 'KG%' OR dh.soHieu LIKE 'TH%' 
                      THEN (SELECT TOP 1 ISNULL(area, '') FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'NTRG' OR id = 2)
                    WHEN dh.soHieu LIKE 'CM%' 
                      THEN (SELECT TOP 1 ISNULL(area, '') FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'BGCM' OR id = 5)
                    WHEN dh.soHieu LIKE 'VL%' OR dh.soHieu LIKE 'CT%' 
                      THEN (SELECT TOP 1 ISNULL(area, '') FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'NTVL' OR id = 3)
                    WHEN dh.soHieu LIKE 'BL%' OR dh.soHieu LIKE 'ST%' OR dh.soHieu LIKE 'HG%' 
                      THEN (SELECT TOP 1 ISNULL(area, '') FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'NTBL' OR id = 4)
                    WHEN dh.soHieu LIKE 'AG%' 
                      THEN (SELECT TOP 1 ISNULL(area, '') FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'CN_NTRG' OR id = 1)
                    ELSE ''
                  END AS [areas]
                FROM (
                  SELECT dh.*,
                         ROW_NUMBER() OVER (
                           PARTITION BY dh.soHieu, dh.batDau, dh.ketThuc, dh.thanhTien 
                           ORDER BY dh.id DESC
                         ) AS rn
                  FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
                  WHERE dh.caDoiSoat = @caDoiSoat
                    AND NOT (${buildSqlKhongCheckerCondition('dh.bienSo', 'dh.soHieu', congTyId)})
                    AND (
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
                    )
                    AND ISNULL(dh.isTruCuoc, 0) = 0
                    AND ISNULL(dh.isQua5h, 0) = 0
                    AND NOT (ISNULL(dh.isManualDriver, 0) = 1 AND dh.hoTenTaiXe LIKE N'%xuống%')
                    ${
                      !isAdmin && !congTyId
                        ? 'AND 1=0'
                        : congTyId
                        ? `AND ${buildSqlStrictCompanyFilterForDh('dh', congTyId, 'authCongTyId')}`
                        : ''
                    }
                    ${
                      khuVuc && khuVuc !== 'ALL'
                        ? `AND (${buildRegionCondition(khuVuc, 'khuVucExportTrips').replace(/\b(soHieu|bienSo|diemDau|diemCuoi)\b/g, 'dh.$1')})`
                        : ''
                    }
                    ${
                      search && action === 'export-sheet'
                        ? `AND (
                            dh.maCuoc LIKE @searchExportTrips OR
                            dh.soHieu LIKE @searchExportTrips OR
                            dh.bienSo LIKE @searchExportTrips OR
                            dh.diemDau LIKE @searchExportTrips OR
                            dh.diemCuoi LIKE @searchExportTrips OR
                            dh.hoTenTaiXe LIKE @searchExportTrips OR
                            dh.maTaiXe LIKE @searchExportTrips
                          )`
                        : ''
                    }
                ) dh
                OUTER APPLY (
                  SELECT TOP 1 u.maTaiXe, u.hoTenTaiXe
                  FROM (
                    SELECT s1.maTaiXe, s1.hoTenTaiXe, s1.thoiGianBatDau
                    FROM #DayShiftsExportTrips s1
                    WHERE dh.soHieu IS NOT NULL AND dh.soHieu <> '' AND s1.soTai = dh.soHieu
                      AND s1.thoiGianBatDau <= dh.batDau
                      AND (s1.thoiGianKetThuc IS NULL OR s1.thoiGianKetThuc > dh.batDau)
                    UNION ALL
                    SELECT s2.maTaiXe, s2.hoTenTaiXe, s2.thoiGianBatDau
                    FROM #DayShiftsExportTrips s2
                    WHERE dh.bienSo IS NOT NULL AND dh.bienSo <> '' AND s2.bienKiemSoat = dh.bienSo
                      AND s2.thoiGianBatDau <= dh.batDau
                      AND (s2.thoiGianKetThuc IS NULL OR s2.thoiGianKetThuc > dh.batDau)
                  ) u
                  ORDER BY u.thoiGianBatDau DESC
                ) s
                WHERE dh.rn = 1
                ORDER BY dh.id ASC;

                DROP TABLE IF EXISTS #DayShiftsExportTrips;
              `;
              const tpReq = pool.request()
                .input('caDoiSoat', sql.VarChar(20), caDoiSoat)
                .input('tpStartWindow', sql.DateTime, new Date(tpStartWindow))
                .input('tpEndWindow', sql.DateTime, new Date(tpEndWindow));
              if (congTyId) {
                tpReq.input('authCongTyId', sql.Int, congTyId);
              }
              if (khuVuc && khuVuc !== 'ALL') {
                tpReq.input('khuVucExportTrips', sql.NVarChar, `%${khuVuc}%`);
              }
              if (search && action === 'export-sheet') {
                tpReq.input('searchExportTrips', sql.NVarChar, `%${search}%`);
              }
              const tpRes = await tpReq.query(tpSql);
              return tpRes.recordset || [];
            })()
          : Promise.resolve(null),

        // Sheet 4: Chuyển khoản dư - thiếu (khi xuất sheet riêng)
        needCkDuThieu
          ? (async () => {
              const [swList, rawCk] = await Promise.all([
                getShiftWorksList(pool, caDoiSoat, khuVuc, effectiveAuth, forceRefresh),
                getChuyenKhoanDuThieuRows(pool, caDoiSoat),
              ]);
              let ckFiltered = rawCk.filter((ck) => {
                if (!isAdmin && !congTyId) return false;
                const matched = findMatchingShiftWork(ck, swList);
                if (matched) return true;
                if (congTyId) {
                  const itemCty =
                    ck.congTyId ??
                    inferCongTyIdFromPrefix(ck.soHieuXe) ??
                    inferCongTyIdFromPrefix(ck.maNhanVien);
                  if (!itemCty || Number(itemCty) !== Number(congTyId)) return false;
                }
                return isEntryMatchingKhuVuc(ck, khuVuc);
              });
              if (search) {
                ckFiltered = ckFiltered.filter(
                  (ck) =>
                    ck.hoTenMaNhanVien.toLowerCase().includes(search) ||
                    ck.maNhanVien.toLowerCase().includes(search) ||
                    ck.soHieuXe.toLowerCase().includes(search) ||
                    ck.ghiChu.toLowerCase().includes(search)
                );
              }
              return ckFiltered.map((ck, idx) => {
                const matched = findMatchingShiftWork(ck, swList);
                return {
                  'STT': idx + 1,
                  'Số hiệu xe': matched?.soHieuXe || ck.soHieuXe || '',
                  'Họ tên - mã nhân viên': ck.hoTenMaNhanVien,
                  '14. Thực thu gốc': matched ? Number(matched.tongTienThucThuGoc || 0) : '',
                  'Chuyển khoản dư (-) / thiếu (+)': Number(ck.soTien || 0),
                  '14. Thực thu sau điều chỉnh': matched ? Number(matched.tongTienThucThu || 0) : '',
                  'Trạng thái khớp ca': matched ? 'Đã khớp ShiftWorks' : 'Chưa khớp ca xe',
                  'Ghi chú': ck.ghiChu || '',
                  'Người nhập': ck.nguoiTao || '',
                  'Ca đối soát': ck.caDoiSoat,
                };
              });
            })()
          : Promise.resolve(null),
      ]);

      if (swExportRows) {
        const wsShiftWorks = XLSX.utils.json_to_sheet(swExportRows);
        XLSX.utils.book_append_sheet(wb, wsShiftWorks, 'ShiftWorks');
      }
      if (ctRows) {
        const wsContracts = XLSX.utils.json_to_sheet(ctRows);
        XLSX.utils.book_append_sheet(wb, wsContracts, 'Contracts');
      }
      if (tpRows) {
        const wsTrips = XLSX.utils.json_to_sheet(tpRows);
        XLSX.utils.book_append_sheet(wb, wsTrips, 'Trips');
      }
      if (ckExportRows) {
        const wsCk = XLSX.utils.json_to_sheet(ckExportRows);
        XLSX.utils.book_append_sheet(wb, wsCk, 'ChuyenKhoanDuThieu');
      }

      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      const sheetFileTag =
        tab === 'shiftworks'
          ? 'ShiftWorks'
          : tab === 'contracts'
          ? 'Contracts'
          : tab === 'chuyen-khoan-du-thieu'
          ? 'ChuyenKhoanDuThieu'
          : 'Trips';
      const filename =
        action === 'export-all'
          ? `Phieu_Checker_${caDoiSoat}.xlsx`
          : `PhieuChecker_${sheetFileTag}_${caDoiSoat}.xlsx`;

      return new NextResponse(buf, {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${filename}"`,
        },
      });
    }

    // 2. QUERY BY SUB-TAB
    if (tab === 'shiftworks') {
      // Lấy toàn bộ danh sách ShiftWorks chuẩn từ Tổng Hợp Doanh Thu Đối Soát Checker (chỉ đọc, không đẩy dữ liệu lên SQL)
      const allShiftWorks = await getShiftWorksList(pool, caDoiSoat, khuVuc, effectiveAuth, forceRefresh);

      // Lọc theo từ khóa tìm kiếm (nếu có)
      let filtered = allShiftWorks;
      if (search) {
        filtered = allShiftWorks.filter((r) => {
          return (
            (r.soHieuXe && r.soHieuXe.toLowerCase().includes(search)) ||
            (r.bienSo && r.bienSo.toLowerCase().includes(search)) ||
            (r.hoTenMaNhanVien && r.hoTenMaNhanVien.toLowerCase().includes(search)) ||
            (r.hinhThucLuong && r.hinhThucLuong.toLowerCase().includes(search))
          );
        });
      }

      const total = filtered.length;
      const stats = {
        totalShifts: total,
        tongDoanhThuThucTe: filtered.reduce((s, r) => s + r.doanhThuThucTe, 0),
        tongTienThucThu: filtered.reduce((s, r) => s + r.tongTienThucThu, 0),
        tongTienThucThuGoc: filtered.reduce((s, r) => s + (r.tongTienThucThuGoc ?? r.tongTienThucThu), 0),
        tongChuyenKhoanDuThieu: filtered.reduce((s, r) => s + (r.chuyenKhoanDuThieu || 0), 0),
        soCaCoChuyenKhoanDuThieu: filtered.filter((r) => Number(r.chuyenKhoanDuThieu || 0) !== 0).length,
        tongKhoanTru: filtered.reduce((s, r) => s + (r.truKhac !== undefined ? r.truKhac : r.tongKhoanTru), 0),
        tongKhoanTruyThu: filtered.reduce((s, r) => s + (r.truyThuKhac !== undefined ? r.truyThuKhac : r.tongKhoanTruyThu), 0),
        tongTruKhac: filtered.reduce((s, r) => s + (r.truKhac || 0), 0),
        tongTruyThuKhac: filtered.reduce((s, r) => s + (r.truyThuKhac || 0), 0),
        tongDoanhThuThang: filtered.reduce((s, r) => s + r.doanhThuTongThang, 0),
        tongVeViGsmTip: filtered.reduce((s, r) => s + r.veViGsmTipGsm, 0),
        tongTruKhuyenMaiGsm: filtered.reduce((s, r) => s + (r.truKhuyenMaiGsm || 0), 0),
        tongTruAppKhach: filtered.reduce((s, r) => s + Number((r as any).truKhuyenMaiAppKhach ?? r.truAppKhachHang ?? 0), 0),
      };

      // Phân trang
      const startIndex = (page - 1) * pageSize;
      const pagedData = filtered.slice(startIndex, startIndex + pageSize);

      return NextResponse.json({
        success: true,
        tab: 'shiftworks',
        caDoiSoat,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1,
        stats,
        data: pagedData,
      });
    } else if (tab === 'chuyen-khoan-du-thieu') {
      const [allShiftWorks, rawCkRows] = await Promise.all([
        getShiftWorksList(pool, caDoiSoat, khuVuc, effectiveAuth, forceRefresh),
        getChuyenKhoanDuThieuRows(pool, caDoiSoat),
      ]);

      // Danh sách lái xe trong ca để gợi ý chọn nhanh trên giao diện
      const driversMap = new Map<string, any>();
      for (const sw of allShiftWorks) {
        const label = String(sw.hoTenMaNhanVien || '').trim();
        if (!label) continue;
        const key = `${sw.soHieuXe || ''}|${label.toUpperCase()}`;
        if (!driversMap.has(key)) {
          driversMap.set(key, {
            soHieuXe: sw.soHieuXe || '',
            hoTenMaNhanVien: label,
            maNhanVien: sw.maNhanVien || extractMaNhanVienFromText(label),
            tongTienThucThuGoc: Number(sw.tongTienThucThuGoc ?? sw.tongTienThucThu ?? 0),
            chuyenKhoanDuThieu: Number(sw.chuyenKhoanDuThieu || 0),
            tongTienThucThu: Number(sw.tongTienThucThu || 0),
            khuVuc: sw.khuVuc || '',
          });
        }
      }
      const drivers = Array.from(driversMap.values());

      // Lọc theo phạm vi công ty / chi nhánh & ghép thông tin ShiftWorks thực tế
      let enriched = rawCkRows
        .map((ck) => {
          const matchedSw = findMatchingShiftWork(ck, allShiftWorks);
          const itemCty =
            ck.congTyId ??
            inferCongTyIdFromPrefix(matchedSw?.soHieuXe || ck.soHieuXe) ??
            inferCongTyIdFromPrefix(ck.maNhanVien);
          return {
            ...ck,
            inferredCongTyId: itemCty,
            isMatched: Boolean(matchedSw),
            soHieuXeMatched: matchedSw?.soHieuXe || ck.soHieuXe || '',
            hoTenMaNhanVienMatched: matchedSw?.hoTenMaNhanVien || ck.hoTenMaNhanVien,
            tongTienThucThuGoc: matchedSw ? Number(matchedSw.tongTienThucThuGoc ?? 0) : null,
            tongTienThucThuSau: matchedSw ? Number(matchedSw.tongTienThucThu ?? 0) : null,
          };
        })
        .filter((item) => {
          if (item.isMatched) return true;
          if (congTyId) {
            if (!item.inferredCongTyId || Number(item.inferredCongTyId) !== Number(congTyId)) {
              return false;
            }
          }
          return isEntryMatchingKhuVuc(item, khuVuc);
        });

      if (search) {
        enriched = enriched.filter((item) => {
          return (
            item.hoTenMaNhanVien.toLowerCase().includes(search) ||
            item.maNhanVien.toLowerCase().includes(search) ||
            item.soHieuXeMatched.toLowerCase().includes(search) ||
            item.ghiChu.toLowerCase().includes(search)
          );
        });
      }

      const total = enriched.length;
      const stats = {
        totalItems: total,
        matchedCount: enriched.filter((r) => r.isMatched).length,
        unmatchedCount: enriched.filter((r) => !r.isMatched).length,
        tongTienDu: enriched.reduce((s, r) => s + (r.soTien < 0 ? r.soTien : 0), 0),
        tongTienThieu: enriched.reduce((s, r) => s + (r.soTien > 0 ? r.soTien : 0), 0),
        tongChenhLech: enriched.reduce((s, r) => s + Number(r.soTien || 0), 0),
      };

      const startIndex = (page - 1) * pageSize;
      const pagedData = enriched.slice(startIndex, startIndex + pageSize);

      return NextResponse.json({
        success: true,
        tab: 'chuyen-khoan-du-thieu',
        caDoiSoat,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1,
        stats,
        drivers,
        data: pagedData,
      });
    } else if (tab === 'contracts') {
      // Query Contracts (Chỉ lấy xe checker, ánh xạ lái xe trong ca làm việc, bỏ hợp đồng quá 5h)
      const baseConditions: string[] = [
        'hd.caDoiSoat = @caDoiSoat',
        `NOT (${buildSqlKhongCheckerCondition('COALESCE(hd.bienKiemSoat, dh.bienSo)', 'COALESCE(hd.soTai, dh.soHieu)', effectiveAuth?.congTyId)})`,
        // CHỈ LẤY CÁC HỢP ĐỒNG ĐƯỢC TÍNH TRONG CA KINH DOANH (ĐÃ DÒ ĐƯỢC / CÓ CUỐC ĐỒNG HỒ TRONG CA, KHÔNG BỊ HỦY DO DƯỚI 20KM HOẶC LÝ DO KHÁC)
        '(hd.daDoDuoc = 1 OR hd.cuocDongHoId IS NOT NULL)',
        'ISNULL(hd.isHuy, 0) = 0',
        "(ISNULL(hd.ghiChu, '') NOT LIKE N'%Hủy do không đủ 20km%' OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (hd.soTai LIKE 'PQ%' OR dh.soHieu LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')))",
        "ISNULL(hd.ghiChu, '') NOT LIKE N'%Đã hủy%'",
        "ISNULL(hd.ghiChu, '') NOT LIKE N'%trùng cuốc%'",
        '(dh.id IS NULL OR (dh.idXanhSm IS NULL AND dh.idCuocVnpay IS NULL))',
        '(dh.id IS NULL OR ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 OR ((hd.loaiHopDong LIKE N\'%chiến lược%\' OR hd.loaiHopDong LIKE N\'%chien luoc%\') AND (hd.soTai LIKE \'PQ%\' OR dh.soHieu LIKE \'PQ%\' OR hd.khuVuc LIKE N\'%Phú Quốc%\' OR hd.khuVuc LIKE N\'%Phu Quoc%\')))',
        `(dh.id IS NULL OR ISNULL(dh.loaiCuoc, N'Cuốc lẻ') = N'Cuốc hợp đồng')`
      ];

      const req = pool.request().input('caDoiSoat', sql.VarChar(20), caDoiSoat);

      if (congTyId) {
        req.input('authCongTyId', sql.Int, congTyId);
        baseConditions.push(buildSqlStrictCompanyFilterForHopDong('hd', 'dh', congTyId, 'authCongTyId'));
      }

      if (khuVuc && khuVuc !== 'ALL') {
        const regCond = buildRegionCondition(khuVuc, 'khuVuc').replace(/\bsoHieu\b/g, 'hd.soTai').replace(/\bbienSo\b/g, 'hd.bienKiemSoat').replace(/\bdiemDau\b/g, 'hd.diemDon').replace(/\bdiemCuoi\b/g, 'hd.diemTra');
        baseConditions.push(`(${regCond} OR hd.khuVuc LIKE @khuVuc)`);
        req.input('khuVuc', sql.NVarChar, `%${khuVuc}%`);
      }

      if (search) {
        baseConditions.push(`(
          hd.maHopDong LIKE @search OR
          hd.soTai LIKE @search OR
          hd.bienKiemSoat LIKE @search OR
          hd.hoTen LIKE @search OR
          hd.maNhanVien LIKE @search OR
          hd.diemDon LIKE @search OR
          hd.diemTra LIKE @search
        )`);
        req.input('search', sql.NVarChar, `%${search}%`);
      }

      const whereClause = baseConditions.join(' AND ');

      let countSql = `
        SELECT 
          COUNT(*) AS total,
          ISNULL(SUM(hd.giaHopDong), 0) AS tongGiaHopDong,
          ISNULL(SUM(calc_ct.tongTruyThu), 0) AS tongTruyThu,
          ISNULL(SUM(calc_ct.doanhThuThucTe), 0) AS tongDoanhThuThucTe,
          COUNT(CASE WHEN hd.daDoDuoc = 1 OR hd.cuocDongHoId IS NOT NULL THEN 1 END) AS tongDaGhep,
          COUNT(CASE WHEN hd.daDoDuoc = 0 AND hd.cuocDongHoId IS NULL THEN 1 END) AS tongChuaGhep,
          COUNT(CASE WHEN hd.isQua5h = 1 THEN 1 END) AS tongQua5h
        FROM [checker-namthang].[dbo].[duLieuHopDongTour] hd
        LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh ON hd.cuocDongHoId = dh.id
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
        WHERE ${whereClause}
      `;

      let dataSql = `
        SET NOCOUNT ON;
        DROP TABLE IF EXISTS #DayShiftsCt;
        SELECT 
          lc.soTai,
          lc.bienKiemSoat,
          ${sqlNormalizeDriverCode('lc.maTaiXe')} AS maTaiXe,
          lc.hoTenTaiXe,
          lc.thoiGianLenCa AS thoiGianBatDau,
          lc.thoiGianTraCa AS thoiGianKetThuc
        INTO #DayShiftsCt
        FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
        WHERE (lc.trangThaiCa IS NULL OR lc.trangThaiCa NOT LIKE N'%xuống%')
          AND (lc.thoiGianLenCa < @tpEndWindow AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa >= @tpStartWindow))
        UNION ALL
        SELECT 
          COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) AS soTai,
          pt.bienKiemSoat,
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

        CREATE INDEX IX_DSCt_SoTai ON #DayShiftsCt(soTai, thoiGianBatDau DESC);
        CREATE INDEX IX_DSCt_Bks ON #DayShiftsCt(bienKiemSoat, thoiGianBatDau DESC);

        ;WITH PagedHd AS (
          SELECT 
            hd.id,
            hd.maHopDong,
            hd.soTai,
            hd.bienKiemSoat,
            hd.giaHopDong,
            hd.kmQuyDinh,
            hd.gioChoQuyDinh,
            hd.diemDon,
            hd.diemTra,
            hd.chieuDi,
            hd.khachDoiTuong,
            hd.isGianLan,
            hd.tienKhuyenMai,
            hd.thoiGianBatDau,
            hd.thoiGianKetThuc,
            hd.daDoDuoc,
            hd.cuocDongHoId,
            hd.caDoiSoat,
            hd.hoTen,
            ${sqlNormalizeDriverCode('hd.maNhanVien')} AS maNhanVien,
            hd.khuVuc,
            hd.loaiHopDong,
            hd.isQua5h,
            hd.ghiChu
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] hd WITH (NOLOCK)
          LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON hd.cuocDongHoId = dh.id
          WHERE ${whereClause}
          ORDER BY hd.maHopDong ASC
          OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
        )
        SELECT 
          hd.id,
          hd.maHopDong,
          hd.soTai AS soHieuXe,
          hd.soTai,
          hd.bienKiemSoat,
          hd.khuVuc,
          hd.loaiHopDong,
          hd.isQua5h,
          hd.ghiChu,
          hd.thoiGianBatDau,
          hd.thoiGianKetThuc,
          CASE 
            WHEN hd.diemDon IS NOT NULL AND hd.diemTra IS NOT NULL AND hd.diemDon <> '' AND hd.diemTra <> ''
              THEN CONCAT(hd.diemDon, ' -> ', hd.diemTra)
            WHEN hd.diemDon IS NOT NULL AND hd.diemDon <> '' THEN hd.diemDon
            WHEN hd.diemTra IS NOT NULL AND hd.diemTra <> '' THEN hd.diemTra
            ELSE ISNULL(hd.chieuDi, '')
          END AS loTrinhHopDong,
          ISNULL(hd.giaHopDong, 0) AS giaHopDongDangKy,
          ISNULL(hd.giaHopDong, 0) AS giaHopDong,
          CONCAT(
            CAST(CAST(ROUND(ISNULL(hd.kmQuyDinh, 0), 0) AS int) AS varchar(20)), ' km - ', 
            CAST(CAST(ROUND(ISNULL(hd.gioChoQuyDinh, 0), 0) AS int) AS varchar(20)), N' giờ'
          ) AS kmGioChoQuyDinh,
          CONCAT(
            CAST(CAST(ROUND(ISNULL(dh.kmVuot, 0), 0) AS int) AS varchar(20)), ' km - ', 
            CAST(CAST(ROUND(ISNULL(dh.phutChoVuot, 0), 0) AS int) AS varchar(20)), N' phút'
          ) AS kmGioChoVuot,
          ISNULL(dh.kmVuot, 0) AS kmVuot,
          ISNULL(dh.phutChoVuot, 0) AS phutChoVuot,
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
                WHEN hd.maNhanVien IS NOT NULL AND hd.maNhanVien <> '' THEN CONCAT(hd.hoTen, ' - ', hd.maNhanVien)
                ELSE hd.hoTen
              END
            ELSE ''
          END AS hoTenMaNhanVien,
          hd.caDoiSoat AS createdAt,
          hd.daDoDuoc,
          hd.cuocDongHoId
        FROM PagedHd hd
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
            FROM #DayShiftsCt s1
            WHERE hd.soTai IS NOT NULL AND hd.soTai <> '' AND s1.soTai = hd.soTai
              AND ((hd.thoiGianBatDau IS NOT NULL AND s1.thoiGianBatDau <= hd.thoiGianBatDau AND (s1.thoiGianKetThuc IS NULL OR s1.thoiGianKetThuc >= hd.thoiGianBatDau)) OR hd.thoiGianBatDau IS NULL)
            UNION ALL
            SELECT s2.maTaiXe, s2.hoTenTaiXe, s2.thoiGianBatDau
            FROM #DayShiftsCt s2
            WHERE hd.bienKiemSoat IS NOT NULL AND hd.bienKiemSoat <> '' AND s2.bienKiemSoat = hd.bienKiemSoat
              AND ((hd.thoiGianBatDau IS NOT NULL AND s2.thoiGianBatDau <= hd.thoiGianBatDau AND (s2.thoiGianKetThuc IS NULL OR s2.thoiGianKetThuc >= hd.thoiGianBatDau)) OR hd.thoiGianBatDau IS NULL)
          ) u
          ORDER BY u.thoiGianBatDau DESC
        ) s_active;

        DROP TABLE IF EXISTS #DayShiftsCt;
      `;

      req.input('tpStartWindow', sql.DateTime, new Date(tpStartWindow));
      req.input('tpEndWindow', sql.DateTime, new Date(tpEndWindow));
      req.input('offset', sql.Int, (page - 1) * pageSize);
      req.input('pageSize', sql.Int, pageSize);

      const [countRes, dataRes] = await Promise.all([
        req.query(countSql),
        req.query(dataSql),
      ]);

      const total = countRes.recordset[0]?.total || 0;
      const stats = countRes.recordset[0] || {};

      return NextResponse.json({
        success: true,
        tab: 'contracts',
        caDoiSoat,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1,
        stats: {
          totalContracts: total,
          tongGiaHopDong: stats.tongGiaHopDong || 0,
          tongTruyThu: stats.tongTruyThu || 0,
          tongDoanhThuThucTe: stats.tongDoanhThuThucTe || 0,
          tongDaGhep: stats.tongDaGhep || 0,
          tongChuaGhep: stats.tongChuaGhep || 0,
          tongQua5h: stats.tongQua5h || 0,
        },
        data: dataRes.recordset || [],
      });
    } else {
      // Query Trips (Chỉ lấy xe checker, không lấy cuốc hợp đồng, bỏ cuốc test/cụp cò/quá 5h, ánh xạ họ tên - mã NV)
      const baseConditions: string[] = [
        'dh.caDoiSoat = @caDoiSoat',
        `NOT (${buildSqlKhongCheckerCondition('dh.bienSo', 'dh.soHieu', effectiveAuth?.congTyId)})`,
        // 1. BỎ CÁC CUỐC TRỪ (TEST XE / CỤP CÒ)
        'ISNULL(dh.isTruCuoc, 0) = 0',
        // 2. BỎ CÁC CUỐC QUÁ 5H
        'ISNULL(dh.isQua5h, 0) = 0',
        // 2b. BỎ CUỐC XÁC NHẬN XE XUỐNG CA (KHÔNG CHECKER)
        "NOT (ISNULL(dh.isManualDriver, 0) = 1 AND dh.hoTenTaiXe LIKE N'%xuống%')",
        // 3. TÁCH RIÊNG CUỐC HỢP ĐỒNG (cuốc hợp đồng hợp lệ >= 20km hoặc HĐ chiến lược Phú Quốc sang tab Contracts; cuốc hợp đồng hủy < 20km ghi nhận là cuốc lẻ vào đây)
        `(
          (dh.loaiCuoc IS NULL OR dh.loaiCuoc <> N'Cuốc hợp đồng')
          OR (
            dh.loaiCuoc = N'Cuốc hợp đồng'
            AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20
            AND NOT EXISTS (
              SELECT 1 FROM [checker-namthang].[dbo].[duLieuHopDongTour] hd
              WHERE (hd.cuocDongHoId = dh.id OR (dh.maHopDong IS NOT NULL AND dh.maHopDong <> '' AND hd.maHopDong = dh.maHopDong AND hd.caDoiSoat = dh.caDoiSoat))
                AND (hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%')
                AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')
            )
          )
        )`
      ];

      const req = pool.request().input('caDoiSoat', sql.VarChar(20), caDoiSoat);

      if (congTyId) {
        req.input('authCongTyId', sql.Int, congTyId);
        baseConditions.push(buildSqlStrictCompanyFilterForDh('dh', congTyId, 'authCongTyId'));
      }
      if (khuVuc && khuVuc !== 'ALL') {
        baseConditions.push(`(${buildRegionCondition(khuVuc, 'khuVucTrips').replace(/\b(soHieu|bienSo|diemDau|diemCuoi)\b/g, 'dh.$1')})`);
        req.input('khuVucTrips', sql.NVarChar, `%${khuVuc}%`);
      }

      if (search) {
        baseConditions.push(`(
          dh.maCuoc LIKE @search OR
          dh.soHieu LIKE @search OR
          dh.bienSo LIKE @search OR
          dh.diemDau LIKE @search OR
          dh.diemCuoi LIKE @search OR
          dh.hoTenTaiXe LIKE @search OR
          dh.maTaiXe LIKE @search
        )`);
        req.input('search', sql.NVarChar, `%${search}%`);
      }

      const whereClause = baseConditions.join(' AND ');

      const countSql = `
        WITH FilteredDhRaw AS (
          SELECT dh.*,
                 ROW_NUMBER() OVER (
                   PARTITION BY dh.soHieu, dh.batDau, dh.ketThuc, dh.thanhTien 
                   ORDER BY dh.id DESC
                 ) AS trip_dedup_rn
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          WHERE ${whereClause}
        ),
        FilteredDh AS (
          SELECT * FROM FilteredDhRaw WHERE trip_dedup_rn = 1
        )
        SELECT 
          COUNT(*) AS total,
          ISNULL(SUM(thanhTien), 0) AS tongThanhTien,
          ISNULL(SUM(COALESCE(NULLIF(doanhThuThucTe, 0), thanhTien)), 0) AS tongThucThu,
          ISNULL(SUM(kmCoKhach), 0) AS tongKmKhach,
          COUNT(CASE WHEN dh.loaiCuoc = N'Cuốc app khách hàng' OR dh.idCuocApp IS NOT NULL OR dh.maCuocApp IS NOT NULL THEN 1 END) AS tongCuocApp,
          COUNT(CASE WHEN dh.loaiCuoc = N'Cuốc app Xanh SM' OR dh.idXanhSm IS NOT NULL OR dh.orderIdXanhSm IS NOT NULL THEN 1 END) AS tongCuocXanhSm,
          COUNT(CASE WHEN dh.loaiCuoc = N'Cuốc app VNPAY' OR dh.idCuocVnpay IS NOT NULL OR dh.maCuocVnpay IS NOT NULL THEN 1 END) AS tongCuocVnpay,
          COUNT(CASE WHEN (dh.loaiCuoc = N'Cuốc lẻ' OR dh.loaiCuoc IS NULL OR (dh.loaiCuoc = N'Cuốc hợp đồng' AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20)) AND (dh.idCuocApp IS NULL AND dh.maCuocApp IS NULL) AND (dh.idXanhSm IS NULL AND dh.orderIdXanhSm IS NULL) AND (dh.idCuocVnpay IS NULL AND dh.maCuocVnpay IS NULL) THEN 1 END) AS tongCuocLe
        FROM FilteredDh dh
      `;

      const dataSql = `
        SET NOCOUNT ON;
        DECLARE @areaPq NVARCHAR(100) = ISNULL((SELECT TOP 1 area FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'NTPQ' OR id = 6), '');
        DECLARE @areaRg NVARCHAR(100) = ISNULL((SELECT TOP 1 area FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'NTRG' OR id = 2), '');
        DECLARE @areaCm NVARCHAR(100) = ISNULL((SELECT TOP 1 area FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'BGCM' OR id = 5), '');
        DECLARE @areaVl NVARCHAR(100) = ISNULL((SELECT TOP 1 area FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'NTVL' OR id = 3), '');
        DECLARE @areaBl NVARCHAR(100) = ISNULL((SELECT TOP 1 area FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'NTBL' OR id = 4), '');
        DECLARE @areaAg NVARCHAR(100) = ISNULL((SELECT TOP 1 area FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK) WHERE maCongTy = 'CN_NTRG' OR id = 1), '');

        DROP TABLE IF EXISTS #DayShiftsTp;
        SELECT 
          lc.soTai,
          lc.cleanBks,
          ${sqlNormalizeDriverCode('lc.maTaiXe')} AS maTaiXe,
          lc.hoTenTaiXe,
          lc.thoiGianLenCa AS thoiGianBatDau,
          lc.thoiGianTraCa AS thoiGianKetThuc
        INTO #DayShiftsTp
        FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] lc WITH (NOLOCK)
        WHERE (lc.trangThaiCa IS NULL OR lc.trangThaiCa NOT LIKE N'%xuống%')
          AND (lc.thoiGianLenCa < @tpEndWindow AND (lc.thoiGianTraCa IS NULL OR lc.thoiGianTraCa >= @tpStartWindow))
        UNION ALL
        SELECT 
          COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) AS soTai,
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

        CREATE INDEX IX_DSTp_SoTai ON #DayShiftsTp(soTai, thoiGianBatDau DESC);
        CREATE INDEX IX_DSTp_CleanBks ON #DayShiftsTp(cleanBks, thoiGianBatDau DESC);

        ;WITH FilteredDhRaw AS (
          SELECT dh.*,
                 ROW_NUMBER() OVER (
                   PARTITION BY dh.soHieu, dh.batDau, dh.ketThuc, dh.thanhTien 
                   ORDER BY dh.id DESC
                 ) AS trip_dedup_rn
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          WHERE ${whereClause}
        ),
        FilteredDh AS (
          SELECT * FROM FilteredDhRaw WHERE trip_dedup_rn = 1
        ),
        PagedDh AS (
          SELECT 
            dh.id,
            dh.maCuoc,
            dh.soHieu,
            dh.bienSo,
            dh.cleanBienSo,
            dh.batDau,
            dh.ketThuc,
            ISNULL(dh.kmCoKhach, 0) AS kmCoKhach,
            ISNULL(dh.kmRong, 0) AS kmRong,
            ISNULL(dh.tongKm, 0) AS tongKm,
            ISNULL(dh.thanhTien, 0) AS thanhTien,
            COALESCE(NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.thanhTien, 0)) AS doanhThuThucTe,
            ISNULL(dh.thucThu, 0) AS thucThu,
            dh.thoiGianCho,
            dh.diemDau,
            dh.diemCuoi,
            dh.maHopDong,
            dh.giaHopDong,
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
            dh.caDoiSoat
          FROM FilteredDh dh
          ORDER BY dh.id ASC
          OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
        )
        SELECT 
          dh.*,
          dh.soHieu AS soHieuXe,
          CONVERT(varchar(19), dh.batDau, 120) AS ngayGioDon,
          CONVERT(varchar(19), dh.ketThuc, 120) AS ngayGioTra,
          dh.diemDau AS diemDi,
          dh.diemCuoi AS diemDen,
          CASE 
            WHEN dh.soHieu LIKE 'PQ%' THEN @areaPq
            WHEN dh.soHieu LIKE 'RG%' OR dh.soHieu LIKE 'KG%' OR dh.soHieu LIKE 'TH%' THEN @areaRg
            WHEN dh.soHieu LIKE 'CM%' THEN @areaCm
            WHEN dh.soHieu LIKE 'VL%' OR dh.soHieu LIKE 'CT%' THEN @areaVl
            WHEN dh.soHieu LIKE 'BL%' OR dh.soHieu LIKE 'ST%' OR dh.soHieu LIKE 'HG%' THEN @areaBl
            WHEN dh.soHieu LIKE 'AG%' THEN @areaAg
            ELSE ''
          END AS areas,
          dh.caDoiSoat AS createdAt,
          CASE 
            WHEN dh.loaiCuoc = N'Cuốc hợp đồng' AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 THEN N'CUỐC LẺ'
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
          COALESCE(
            NULLIF(dh.hoTenTaiXe, ''),
            s_active.hoTenTaiXe,
            ''
          ) AS hoTenTaiXeResolved,
          COALESCE(
            NULLIF(dh.maTaiXe, ''),
            s_active.maTaiXe,
            ''
          ) AS maTaiXeResolved
        FROM PagedDh dh
        OUTER APPLY (
          SELECT TOP 1 u.maTaiXe, u.hoTenTaiXe
          FROM (
            SELECT s1.maTaiXe, s1.hoTenTaiXe, s1.thoiGianBatDau
            FROM #DayShiftsTp s1
            WHERE dh.soHieu IS NOT NULL AND dh.soHieu <> '' AND s1.soTai = dh.soHieu
              AND s1.thoiGianBatDau <= dh.batDau
              AND (s1.thoiGianKetThuc IS NULL OR s1.thoiGianKetThuc > dh.batDau)
            UNION ALL
            SELECT s2.maTaiXe, s2.hoTenTaiXe, s2.thoiGianBatDau
            FROM #DayShiftsTp s2
            WHERE dh.cleanBienSo IS NOT NULL AND dh.cleanBienSo <> '' AND s2.cleanBks = dh.cleanBienSo
              AND s2.thoiGianBatDau <= dh.batDau
              AND (s2.thoiGianKetThuc IS NULL OR s2.thoiGianKetThuc > dh.batDau)
          ) u
          ORDER BY u.thoiGianBatDau DESC
        ) s_active;

        DROP TABLE IF EXISTS #DayShiftsTp;
      `;

      req.input('tpStartWindow', sql.DateTime, new Date(tpStartWindow));
      req.input('tpEndWindow', sql.DateTime, new Date(tpEndWindow));
      req.input('offset', sql.Int, (page - 1) * pageSize);
      req.input('pageSize', sql.Int, pageSize);

      const [countRes, dataRes] = await Promise.all([
        req.query(countSql),
        req.query(dataSql),
      ]);

      const total = countRes.recordset[0]?.total || 0;
      const stats = countRes.recordset[0] || {};

      return NextResponse.json({
        success: true,
        tab: 'trips',
        caDoiSoat,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1,
        stats: {
          totalTrips: total,
          tongThanhTien: stats.tongThanhTien || 0,
          tongThucThu: stats.tongThucThu || 0,
          tongKmKhach: stats.tongKmKhach || 0,
          tongCuocLe: stats.tongCuocLe || 0,
          tongCuocApp: stats.tongCuocApp || 0,
          tongCuocXanhSm: stats.tongCuocXanhSm || 0,
          tongCuocVnpay: stats.tongCuocVnpay || 0,
        },
        data: dataRes.recordset || [],
      });
    }
  } catch (error: any) {
    console.error('API /api/phieu-checker error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Lỗi xử lý Phiếu checker' },
      { status: 500 }
    );
  }
}
