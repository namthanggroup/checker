import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { dongBoTatCaCuocXeHopDong } from '@/lib/checkerHopDongCalc';
import { dongBoTatCaCuocXeXanhSm } from '@/lib/checkerXanhSmCalc';
import { dongBoTatCaCuocXeApp } from '@/lib/checkerAppCalc';
import { dongBoTatCaCuocXeVnpay } from '@/lib/checkerVnpayCalc';
import { buildCompanyVehicleScopeSql } from '@/lib/autoMatchAllSources';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import {
  sqlNormalizeDriverCode,
  sqlAltDriverCodeForJoin,
} from '@/lib/driverCodeNormalizer';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json().catch(() => ({}));
    const nguongChoPhep = typeof body.nguongChoPhep === 'number' ? Math.max(0, body.nguongChoPhep) : 1.0; // Mặc định 1.0 km
    const ngayDoiSoatParam = typeof body.ngayDoiSoat === 'string' ? body.ngayDoiSoat.trim() : '';

    let startWindow: Date | null = null;
    let endWindow: Date | null = null;
    let normalizedNgay = '';

    if (ngayDoiSoatParam) {
      let y = 0, m = 0, d = 0;
      if (ngayDoiSoatParam.includes('/')) {
        const parts = ngayDoiSoatParam.split('/').map(Number);
        if (parts[2] > 1000) {
          d = parts[0]; m = parts[1]; y = parts[2];
        } else {
          y = parts[0]; m = parts[1]; d = parts[2];
        }
      } else if (ngayDoiSoatParam.includes('-')) {
        const parts = ngayDoiSoatParam.split('-').map(Number);
        if (parts[0] > 1000) {
          y = parts[0]; m = parts[1]; d = parts[2];
        } else {
          d = parts[0]; m = parts[1]; y = parts[2];
        }
      }
      if (y > 0 && m > 0 && d > 0) {
        normalizedNgay = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        startWindow = new Date(y, m - 1, d, 5, 0, 0);
        endWindow = new Date(y, m - 1, d + 1, 5, 0, 0);
      }
    }

    const pool = await getDbPool();

    // 1. Kiểm tra xem đã có dữ liệu cuốc xe đồng hồ thô chưa
    const checkCnt = await pool.request().query(
      'SELECT COUNT(*) AS total FROM [checker-namthang].[dbo].[duLieuCuocDongHo]'
    );
    const totalCuoc = checkCnt.recordset[0]?.total || 0;

    if (totalCuoc === 0) {
      return NextResponse.json({
        success: false,
        error: 'Chưa có dữ liệu Cuốc xe đồng hồ trong hệ thống. Vui lòng import dữ liệu hoặc nạp dữ liệu mẫu trước khi đối soát.',
      });
    }

    // 2. Xóa kết quả đối soát cũ (nếu lọc theo ca thì xóa ca đó, ngược lại xóa tất cả)
    if (startWindow && endWindow) {
      const delReq = pool.request();
      delReq.input('startWindow', sql.DateTime, startWindow);
      delReq.input('endWindow', sql.DateTime, endWindow);
      await delReq.query('DELETE FROM [checker-namthang].[dbo].[ketQuaDoiSoatCuocKhach] WHERE thoiGianTao >= @startWindow AND thoiGianTao < @endWindow');
    } else {
      await pool.request().query('DELETE FROM [checker-namthang].[dbo].[ketQuaDoiSoatCuocKhach]');
    }

    const recCongTyId = auth && !auth.isAdmin ? (auth.congTyId ?? null) : null;
    const recVScope = buildCompanyVehicleScopeSql(recCongTyId);
    const recDhScope = recVScope?.hasScope ? `AND ${recVScope.dhAlias}` : '';
    const recHdScope = recVScope?.hasScope ? `AND ${recVScope.hdAlias}` : '';
    const recXsmScope = recVScope?.hasScope ? `AND ${recVScope.srcAlias('x.', 'driverVehiclePlate')}` : '';
    const recAppScope = recVScope?.hasScope ? `AND ${recVScope.srcAlias('app.')}` : '';
    const recVnpScope = recVScope?.hasScope ? `AND ${recVScope.srcAlias('vnp.')}` : '';

    // 2.1. YÊU CẦU: Khi bấm Chạy Đối Soát, hệ thống phải chạy lại đối soát mới với cuốc đồng hồ thô hiện tại (trong đúng phạm vi công ty của user),
    // BỎ TẤT CẢ CÁC GÁN TAY ở cả 4 tab: Hợp đồng, App khách hàng, Xanh SM, VNPAY của phạm vi đó.
    try {
      const resetManualReq = pool.request();
      resetManualReq.input('caDoiSoat', normalizedNgay || null);
      await resetManualReq.query(`
        -- 1. Bỏ gán tay Hợp Đồng trên duLieuCuocDongHo & duLieuHopDongTour
        UPDATE h
        SET h.daDoDuoc = 0,
            h.cuocDongHoId = NULL,
            h.ghiChu = REPLACE(REPLACE(h.ghiChu, N'; Hủy do không đủ 20km', ''), N'Hủy do không đủ 20km', '')
        FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
        INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON dh.maHopDong = h.maHopDong AND dh.isManualHopDong = 1
        WHERE (@caDoiSoat IS NULL OR COALESCE(h.caDoiSoat, CONVERT(VARCHAR(10), DATEADD(hour, -5, h.thoiGianBatDau), 23)) = @caDoiSoat)
          AND ISNULL(h.isHuy, 0) = 0
          ${recHdScope};

        UPDATE dh
        SET dh.isManualHopDong = 0,
            dh.maHopDong = NULL,
            dh.giaHopDong = NULL,
            dh.kmVuot = 0,
            dh.tienTruyThuKm = 0,
            dh.phutChoVuot = 0,
            dh.tienTruyThuGioCho = 0,
            dh.tienTruyThuChenhLech = 0,
            dh.tongTruyThu = 0
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
        WHERE dh.isManualHopDong = 1
          AND (@caDoiSoat IS NULL OR COALESCE(dh.caDoiSoat, CONVERT(VARCHAR(10), DATEADD(hour, -5, dh.batDau), 23)) = @caDoiSoat)
          ${recDhScope};

        -- 2. Bỏ gán tay Xanh SM
        UPDATE dh
        SET dh.idXanhSm = NULL,
            dh.orderIdXanhSm = NULL
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
        INNER JOIN [checker-namthang].[dbo].[duLieuCuocXanhSm] x ON x.cuocDongHoId = dh.id
        WHERE x.isManualMatch = 1
          AND (@caDoiSoat IS NULL OR COALESCE(x.caDoiSoat, CONVERT(VARCHAR(10), DATEADD(hour, -5, x.orderTime), 23)) = @caDoiSoat)
          ${recXsmScope};

        UPDATE x
        SET x.isManualMatch = 0,
            x.cuocDongHoId = NULL,
            x.kmThucTe = NULL,
            x.giaDongHo = NULL,
            x.chenhLechKm = NULL,
            x.chenhLechChoPhep = NULL,
            x.isVuotNguongKm = 0,
            x.doanhThuThucTe = ISNULL(x.totalFeeDisplay, ISNULL(x.giaGsm, 0))
        FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
        WHERE x.isManualMatch = 1
          AND (@caDoiSoat IS NULL OR COALESCE(x.caDoiSoat, CONVERT(VARCHAR(10), DATEADD(hour, -5, x.orderTime), 23)) = @caDoiSoat)
          AND ISNULL(x.isHuy, 0) = 0
          ${recXsmScope};

        -- 3. Bỏ gán tay App Khách Hàng
        UPDATE dh
        SET dh.idCuocApp = NULL,
            dh.maCuocApp = NULL
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
        INNER JOIN [checker-namthang].[dbo].[duLieuCuocApp] app ON app.cuocDongHoId = dh.id
        WHERE app.isManualMatch = 1
          AND (@caDoiSoat IS NULL OR COALESCE(app.caDoiSoat, CONVERT(VARCHAR(10), DATEADD(hour, -5, app.thoiGianLenXe), 23)) = @caDoiSoat)
          ${recAppScope};

        UPDATE app
        SET app.isManualMatch = 0,
            app.cuocDongHoId = NULL,
            app.kmThucTe = NULL,
            app.giaDongHo = NULL,
            app.chenhLechKm = NULL,
            app.chenhLechChoPhep = NULL,
            app.isVuotNguongKm = 0,
            app.doanhThuThucTe = ISNULL(app.giaApp, 0)
        FROM [checker-namthang].[dbo].[duLieuCuocApp] app
        WHERE app.isManualMatch = 1
          AND (@caDoiSoat IS NULL OR COALESCE(app.caDoiSoat, CONVERT(VARCHAR(10), DATEADD(hour, -5, app.thoiGianLenXe), 23)) = @caDoiSoat)
          AND ISNULL(app.isHuy, 0) = 0
          ${recAppScope};

        -- 4. Bỏ gán tay VNPAY
        UPDATE dh
        SET dh.idCuocVnpay = NULL,
            dh.maCuocVnpay = NULL
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
        INNER JOIN [checker-namthang].[dbo].[duLieuCuocVnpay] vnp ON vnp.cuocDongHoId = dh.id
        WHERE vnp.isManualMatch = 1
          AND (@caDoiSoat IS NULL OR COALESCE(vnp.caDoiSoat, CONVERT(VARCHAR(10), DATEADD(hour, -5, vnp.thoiGianGiaoDich), 23)) = @caDoiSoat)
          ${recVnpScope};

        UPDATE vnp
        SET vnp.isManualMatch = 0,
            vnp.cuocDongHoId = NULL,
            vnp.kmThucTe = NULL,
            vnp.giaDongHo = NULL,
            vnp.chenhLechKm = NULL,
            vnp.chenhLechChoPhep = NULL,
            vnp.isVuotNguongKm = 0,
            vnp.doanhThuThucTe = ISNULL(vnp.veViVnpay, ISNULL(vnp.doanhThuVnpay, 0))
        FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp
        WHERE vnp.isManualMatch = 1
          AND (@caDoiSoat IS NULL OR COALESCE(vnp.caDoiSoat, CONVERT(VARCHAR(10), DATEADD(hour, -5, vnp.thoiGianGiaoDich), 23)) = @caDoiSoat)
          AND ISNULL(vnp.isHuy, 0) = 0
          ${recVnpScope};
      `);
    } catch (resetErr) {
      console.warn('Lỗi khi bỏ gán tay trước khi đối soát:', resetErr);
    }

    // Tự động đồng bộ các nguồn cuốc xe tuần tự (Hợp đồng -> Xanh SM -> App Khách Hàng -> VNPAY) trong phạm vi công ty
    try {
      const tenDangNhap = auth?.user?.tenDangNhap;
      await dongBoTatCaCuocXeHopDong(pool, normalizedNgay || undefined, recCongTyId, recVScope);
      await dongBoTatCaCuocXeXanhSm(pool, normalizedNgay || undefined, tenDangNhap, recVScope);
      await dongBoTatCaCuocXeApp(pool, normalizedNgay || undefined, tenDangNhap, recVScope);
      await dongBoTatCaCuocXeVnpay(pool, normalizedNgay || undefined, tenDangNhap, recVScope);
    } catch (syncErr) {
      console.warn('Lỗi khi đồng bộ các nguồn cuốc xe:', syncErr);
    }

    // 2.5. Tự động tham chiếu và gán Lái xe (Họ tên & Mã NV) từ [qlpt-namthang].[dbo].[nhatKyCaXe] vào duLieuCuocDongHo
    // Giới hạn phạm vi trong ca kinh doanh (hoặc 3 ngày gần nhất) để chạy nhanh và chính xác
    try {
      const driverReq = pool.request();
      let shiftCond = '';
      if (startWindow && endWindow) {
        driverReq.input('startWindow', sql.DateTime, startWindow);
        driverReq.input('endWindow', sql.DateTime, endWindow);
        shiftCond = 'AND dh.batDau >= @startWindow AND dh.batDau < @endWindow';
      } else {
        shiftCond = 'AND dh.batDau >= DATEADD(day, -3, GETDATE())';
      }

      await driverReq.query(`
        UPDATE dh
        SET 
          dh.maTaiXe = ca_driver.maTaiXe,
          dh.hoTenTaiXe = ca_driver.hoTenTaiXe
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
        OUTER APPLY (
          SELECT TOP 1
            ${sqlNormalizeDriverCode('nk.maTaiXe')} AS maTaiXe,
            COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen, N'Tài xế ' + ISNULL(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai), '')) AS hoTenTaiXe
          FROM [qlpt-namthang].[dbo].[phuongTien] pt
          INNER JOIN [qlpt-namthang].[dbo].[nhatKyCaXe] nk ON nk.phuongTienId = pt.id
          LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt ON nk.hopDongPhuongTienId = hdpt.id
          LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv
            ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
          LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt
            ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
            AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
          LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt ON nk.taiXeId = dt.id
          WHERE (
            COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) = dh.soHieu 
            OR pt.soTai = dh.soHieu 
            OR pt.bienKiemSoat = dh.bienSo 
            OR REPLACE(REPLACE(REPLACE(pt.bienKiemSoat, '-', ''), '.', ''), ' ', '') = REPLACE(REPLACE(REPLACE(dh.bienSo, '-', ''), '.', ''), ' ', '')
          )
          AND nk.ngayXoa IS NULL
          AND (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)
          AND nk.thoiGianBatDau <= dh.batDau
          AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc >= dh.batDau)
          ORDER BY nk.thoiGianBatDau DESC
        ) ca_driver
        WHERE ISNULL(dh.isManualDriver, 0) = 0
          AND (dh.hoTenTaiXe IS NULL OR dh.hoTenTaiXe = '' OR dh.maTaiXe IS NULL OR dh.maTaiXe = '')
          AND ca_driver.hoTenTaiXe IS NOT NULL
          ${shiftCond};
      `);
    } catch (driverSyncErr) {
      console.warn('Lỗi khi gán lái xe từ nhatKyCaXe vào cuocDongHo:', driverSyncErr);
    }

    // 3. Thực hiện đối soát so sánh kilomet và áp đơn giá
    // Quy tắc ưu tiên theo chuẩn nghiệp vụ:
    // 1. Xanh SM & VNPAY: Ưu tiên cao nhất nếu trùng Tour/HĐ -> Tính theo nguyên lý chênh lệch KM
    // 2. Hợp đồng / Tour: Ưu tiên hơn App Khách Hàng Nam Thắng nếu trùng cuốc
    // 3. App Khách Hàng Nam Thắng: Tính theo nguyên lý chênh lệch KM
    // 4. Đồng hồ thô chuẩn
    const reconcileSql = `
      INSERT INTO [checker-namthang].[dbo].[ketQuaDoiSoatCuocKhach] (
        thoiGianTao, bienKiemSoat, soTai, maNhanVien, hoTen, congTy, baiXe,
        kmDongHo, kmApp, doLechKm, nguongChoPhep, giaThoDongHo, giaApp, giaHopDong,
        giaThuThucTe, chenhLech, nguonApDung, lyDoApDung, maHopDong, maCuocApp,
        ngayDoiSoat, nguoiDoiSoat
      )
      SELECT 
        d.batDau AS thoiGianTao,
        d.bienSo AS bienKiemSoat,
        d.soHieu AS soTai,
        COALESCE(${sqlNormalizeDriverCode('d.maTaiXe')}, ca_driver.maTaiXe, ${sqlNormalizeDriverCode('xsm.maNhanVien')}, 'NV-' + d.soHieu) AS maNhanVien,
        COALESCE(d.hoTenTaiXe, ca_driver.hoTenTaiXe, xsm.hoTen, N'Tài xế ' + d.soHieu) AS hoTen,
        CASE 
          WHEN d.soHieu LIKE 'CM%' THEN N'CÔNG TY CỔ PHẦN BẢO GIA CÀ MAU'
          WHEN d.soHieu LIKE 'RG%' OR d.soHieu LIKE 'KG%' OR d.soHieu LIKE 'TH%' THEN N'CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ'
          WHEN d.soHieu LIKE 'BL%' OR d.soHieu LIKE 'ST%' OR d.soHieu LIKE 'HG%' THEN N'CÔNG TY CỔ PHẦN NAM THẮNG BẠC LIÊU'
          WHEN d.soHieu LIKE 'CT%' THEN N'CÔNG TY CỔ PHẦN NAM THẮNG CẦN THƠ'
          WHEN d.soHieu LIKE 'AG%' THEN N'CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ'
          WHEN d.soHieu LIKE 'VL%' THEN N'CÔNG TY CỔ PHẦN NAM THẮNG VĨNH LONG'
          WHEN d.soHieu LIKE 'PQ%' THEN N'CÔNG TY CỔ PHẦN NAM THẮNG PHÚ QUỐC'
          ELSE N'CÔNG TY CỔ PHẦN NAM THẮNG'
        END AS congTy,
        CASE 
          WHEN d.soHieu LIKE 'CM%' THEN N'Cà Mau'
          WHEN d.soHieu LIKE 'RG%' OR d.soHieu LIKE 'KG%' OR d.soHieu LIKE 'TH%' THEN N'Rạch Giá'
          WHEN d.soHieu LIKE 'BL%' THEN N'Bạc Liêu'
          WHEN d.soHieu LIKE 'ST%' THEN N'Sóc Trăng'
          WHEN d.soHieu LIKE 'HG%' THEN N'Hậu Giang'
          WHEN d.soHieu LIKE 'CT%' THEN N'Cần Thơ'
          WHEN d.soHieu LIKE 'AG%' THEN N'An Giang'
          WHEN d.soHieu LIKE 'VL%' THEN N'Vĩnh Long'
          WHEN d.soHieu LIKE 'PQ%' THEN N'Phú Quốc'
          ELSE N'Bãi xe Trung Tâm'
        END AS baiXe,
        d.kmCoKhach AS kmDongHo,
        -- KM App / Đối tác
        CASE 
          WHEN xsm.id IS NOT NULL THEN ISNULL(xsm.distance, 0)
          WHEN vnp.id IS NOT NULL THEN ISNULL(vnp.kmVnpay, 0)
          WHEN appKh.id IS NOT NULL THEN ISNULL(appKh.kmApp, 0)
          ELSE 0
        END AS kmApp,
        -- Độ lệch Kilomet (giữ nguyên bản, không làm tròn 1 chữ số thập phân)
        CASE 
          WHEN xsm.id IS NOT NULL THEN CAST(ABS(ISNULL(xsm.distance, 0) - ISNULL(d.kmCoKhach, 0)) AS DECIMAL(10, 4))
          WHEN vnp.id IS NOT NULL THEN CAST(ABS(ISNULL(vnp.kmVnpay, 0) - ISNULL(d.kmCoKhach, 0)) AS DECIMAL(10, 4))
          WHEN appKh.id IS NOT NULL THEN CAST(ABS(ISNULL(appKh.kmApp, 0) - ISNULL(d.kmCoKhach, 0)) AS DECIMAL(10, 4))
          ELSE 0 
        END AS doLechKm,
        -- Ngưỡng cho phép theo chuẩn quy định bậc thang (<=5km: 0.5km; 5-20km: 1.0km; >=20km: 7%):
        CASE 
          WHEN xsm.id IS NOT NULL THEN (CASE WHEN ISNULL(xsm.distance, 0) <= 5 THEN 0.5 WHEN ISNULL(xsm.distance, 0) < 20 THEN 1.0 ELSE ROUND(ISNULL(xsm.distance, 0) * 0.07, 2) END)
          WHEN vnp.id IS NOT NULL THEN (CASE WHEN ISNULL(vnp.kmVnpay, 0) <= 5 THEN 0.5 WHEN ISNULL(vnp.kmVnpay, 0) < 20 THEN 1.0 ELSE ROUND(ISNULL(vnp.kmVnpay, 0) * 0.07, 2) END)
          WHEN appKh.id IS NOT NULL THEN (CASE WHEN ISNULL(appKh.kmApp, 0) <= 5 THEN 0.5 WHEN ISNULL(appKh.kmApp, 0) < 20 THEN 1.0 ELSE ROUND(ISNULL(appKh.kmApp, 0) * 0.07, 2) END)
          ELSE 1.0 
        END AS nguongChoPhep,
        d.thanhTien AS giaThoDongHo,
        CASE 
          WHEN xsm.id IS NOT NULL THEN ISNULL(xsm.totalFeeDisplay, ISNULL(xsm.giaGsm, 0))
          WHEN vnp.id IS NOT NULL THEN ISNULL(vnp.veViVnpay, ISNULL(vnp.doanhThuVnpay, 0))
          WHEN appKh.id IS NOT NULL THEN ISNULL(appKh.giaApp, 0)
          ELSE 0
        END AS giaApp,
        ISNULL(d.giaHopDong, ISNULL(hd.giaHopDong, 0)) AS giaHopDong,
        -- GIÁ THU THỰC TẾ CUỐI CÙNG THEO QUY TẮC ĐỐI SOÁT
        CASE 
          -- 1. Ưu tiên Xanh SM: xét nguyên lý chênh lệch kilomet (kể cả khi trùng Hợp đồng/Tour)
          WHEN xsm.id IS NOT NULL AND ISNULL(xsm.isVuotNguongKm, 0) = 0 
            THEN ISNULL(xsm.totalFeeDisplay, ISNULL(xsm.giaGsm, d.thanhTien))
          WHEN xsm.id IS NOT NULL AND ISNULL(xsm.isVuotNguongKm, 0) = 1 
            THEN d.thanhTien
          -- 2. Ưu tiên VNPAY: xét nguyên lý chênh lệch kilomet (kể cả khi trùng Hợp đồng/Tour)
          WHEN vnp.id IS NOT NULL AND ISNULL(vnp.isVuotNguongKm, 0) = 0 
            THEN ISNULL(vnp.veViVnpay, ISNULL(vnp.doanhThuVnpay, d.thanhTien))
          WHEN vnp.id IS NOT NULL AND ISNULL(vnp.isVuotNguongKm, 0) = 1 
            THEN d.thanhTien
          -- 3. Hợp đồng / Tour: Ưu tiên hơn App Khách Hàng Nam Thắng
          WHEN (hd.id IS NOT NULL OR (d.maHopDong IS NOT NULL AND d.maHopDong <> '')) AND (ROUND(ISNULL(d.kmCoKhach, 0), 0) >= 20 OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (d.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))) 
            THEN COALESCE(NULLIF(d.doanhThuThucTe, 0), ISNULL(d.giaHopDong, hd.giaHopDong) + ISNULL(d.tongTruyThu, 0) - ISNULL(hd.tienKhuyenMai, 0))
          WHEN (hd.id IS NOT NULL OR (d.maHopDong IS NOT NULL AND d.maHopDong <> '')) AND (ROUND(ISNULL(d.kmCoKhach, 0), 0) < 20 AND NOT ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (d.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))) 
            THEN CASE 
              WHEN appKh.id IS NOT NULL AND ISNULL(appKh.isVuotNguongKm, 0) = 0 THEN ISNULL(appKh.giaApp, d.thanhTien)
              ELSE d.thanhTien 
            END
          -- 4. App Khách Hàng (Nam Thắng): xét nguyên lý chênh lệch kilomet
          WHEN appKh.id IS NOT NULL AND ISNULL(appKh.isVuotNguongKm, 0) = 0 
            THEN ISNULL(appKh.giaApp, d.thanhTien)
          WHEN appKh.id IS NOT NULL AND ISNULL(appKh.isVuotNguongKm, 0) = 1 
            THEN d.thanhTien
          -- 5. Cuốc xe đồng hồ thường -> Thu theo giá Đồng hồ
          ELSE d.thanhTien
        END AS giaThuThucTe,
        -- CHÊNH LỆCH ĐIỀU CHỈNH SO VỚI ĐỒNG HỒ THÔ
        CASE 
          WHEN xsm.id IS NOT NULL AND ISNULL(xsm.isVuotNguongKm, 0) = 0 
            THEN (ISNULL(xsm.totalFeeDisplay, ISNULL(xsm.giaGsm, d.thanhTien)) - d.thanhTien)
          WHEN vnp.id IS NOT NULL AND ISNULL(vnp.isVuotNguongKm, 0) = 0 
            THEN (ISNULL(vnp.veViVnpay, ISNULL(vnp.doanhThuVnpay, d.thanhTien)) - d.thanhTien)
          WHEN (hd.id IS NOT NULL OR (d.maHopDong IS NOT NULL AND d.maHopDong <> '')) AND (ROUND(ISNULL(d.kmCoKhach, 0), 0) >= 20 OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (d.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))) 
            THEN (COALESCE(NULLIF(d.doanhThuThucTe, 0), ISNULL(d.giaHopDong, hd.giaHopDong) + ISNULL(d.tongTruyThu, 0) - ISNULL(hd.tienKhuyenMai, 0)) - d.thanhTien)
          WHEN appKh.id IS NOT NULL AND ISNULL(appKh.isVuotNguongKm, 0) = 0 
            THEN (ISNULL(appKh.giaApp, d.thanhTien) - d.thanhTien)
          ELSE 0
        END AS chenhLech,
        -- NGUỒN ÁP DỤNG
        CASE 
          WHEN xsm.id IS NOT NULL AND ISNULL(xsm.isVuotNguongKm, 0) = 0 THEN 'GIA_APP_XANH_SM'
          WHEN xsm.id IS NOT NULL THEN 'GIA_DONG_HO'
          WHEN vnp.id IS NOT NULL AND ISNULL(vnp.isVuotNguongKm, 0) = 0 THEN 'GIA_APP_VNPAY'
          WHEN vnp.id IS NOT NULL THEN 'GIA_DONG_HO'
          WHEN (hd.id IS NOT NULL OR (d.maHopDong IS NOT NULL AND d.maHopDong <> '')) AND (ROUND(ISNULL(d.kmCoKhach, 0), 0) >= 20 OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (d.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))) THEN 'GIA_HOP_DONG'
          WHEN (hd.id IS NOT NULL OR (d.maHopDong IS NOT NULL AND d.maHopDong <> '')) AND (ROUND(ISNULL(d.kmCoKhach, 0), 0) < 20 AND NOT ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (d.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))) AND appKh.id IS NOT NULL AND ISNULL(appKh.isVuotNguongKm, 0) = 0 THEN 'GIA_APP'
          WHEN (hd.id IS NOT NULL OR (d.maHopDong IS NOT NULL AND d.maHopDong <> '')) AND (ROUND(ISNULL(d.kmCoKhach, 0), 0) < 20 AND NOT ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (d.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))) THEN 'GIA_DONG_HO'
          WHEN appKh.id IS NOT NULL AND ISNULL(appKh.isVuotNguongKm, 0) = 0 THEN 'GIA_APP'
          ELSE 'GIA_DONG_HO'
        END AS nguonApDung,
        -- LÝ DO VÀ MÔ TẢ ĐỐI SOÁT
        CASE 
          WHEN xsm.id IS NOT NULL AND ISNULL(xsm.isVuotNguongKm, 0) = 0 
            THEN N'Xanh SM #' + COALESCE(d.orderIdXanhSm, xsm.orderId, '') + N': Lệch ' + CAST(CAST(ABS(ISNULL(xsm.distance, 0) - ISNULL(d.kmCoKhach, 0)) AS FLOAT) AS NVARCHAR(20)) + N' km (<= ' + ISNULL(xsm.chenhLechChoPhep, N'chuẩn') + N') -> Thu theo App'
          WHEN xsm.id IS NOT NULL 
            THEN N'Xanh SM #' + COALESCE(d.orderIdXanhSm, xsm.orderId, '') + N': Lệch ' + CAST(CAST(ABS(ISNULL(xsm.distance, 0) - ISNULL(d.kmCoKhach, 0)) AS FLOAT) AS NVARCHAR(20)) + N' km (vượt ngưỡng ' + ISNULL(xsm.chenhLechChoPhep, N'chuẩn') + N') -> Thu theo Đồng hồ'
          WHEN vnp.id IS NOT NULL AND ISNULL(vnp.isVuotNguongKm, 0) = 0 
            THEN N'VNPAY: Lệch ' + CAST(CAST(ABS(ISNULL(vnp.kmVnpay, 0) - ISNULL(d.kmCoKhach, 0)) AS FLOAT) AS NVARCHAR(20)) + N' km (<= ' + ISNULL(vnp.chenhLechChoPhep, N'chuẩn') + N') -> Thu theo App'
          WHEN vnp.id IS NOT NULL 
            THEN N'VNPAY: Lệch ' + CAST(CAST(ABS(ISNULL(vnp.kmVnpay, 0) - ISNULL(d.kmCoKhach, 0)) AS FLOAT) AS NVARCHAR(20)) + N' km (vượt ngưỡng ' + ISNULL(vnp.chenhLechChoPhep, N'chuẩn') + N') -> Thu theo Đồng hồ'
          WHEN (hd.id IS NOT NULL OR (d.maHopDong IS NOT NULL AND d.maHopDong <> '')) AND (ROUND(ISNULL(d.kmCoKhach, 0), 0) >= 20 OR ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (d.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))) 
            THEN N'Áp giá theo Hợp đồng #' + COALESCE(d.maHopDong, hd.maHopDong)
          WHEN (hd.id IS NOT NULL OR (d.maHopDong IS NOT NULL AND d.maHopDong <> '')) AND (ROUND(ISNULL(d.kmCoKhach, 0), 0) < 20 AND NOT ((hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%') AND (d.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%'))) 
            THEN N'HĐ #' + COALESCE(d.maHopDong, hd.maHopDong) + N' có KM < 20km -> Hủy HĐ, thu theo Đồng hồ'
          WHEN appKh.id IS NOT NULL AND ISNULL(appKh.isVuotNguongKm, 0) = 0 
            THEN N'App KH Nam Thắng: Lệch ' + CAST(CAST(ABS(ISNULL(appKh.kmApp, 0) - ISNULL(d.kmCoKhach, 0)) AS FLOAT) AS NVARCHAR(20)) + N' km (<= ' + ISNULL(appKh.chenhLechChoPhep, N'chuẩn') + N') -> Thu theo App'
          WHEN appKh.id IS NOT NULL 
            THEN N'App KH Nam Thắng: Lệch vượt ngưỡng ' + ISNULL(appKh.chenhLechChoPhep, N'chuẩn') + N' -> Thu theo Đồng hồ'
          ELSE N'Cuốc đồng hồ tiêu chuẩn'
        END AS lyDoApDung,
        COALESCE(d.maHopDong, hd.maHopDong) AS maHopDong,
        COALESCE(d.orderIdXanhSm, d.maCuocVnpay, d.maCuocApp, xsm.orderId, vnp.maGiaoDich, appKh.maCuocApp) AS maCuocApp,
        GETDATE(),
        @nguoiDoiSoat
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] d WITH (NOLOCK)
      OUTER APPLY (
        SELECT TOP 1
          ${sqlNormalizeDriverCode('nk.maTaiXe')} AS maTaiXe,
          COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen, N'Tài xế ' + ISNULL(COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai), '')) AS hoTenTaiXe
        FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
        INNER JOIN [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK) ON nk.phuongTienId = pt.id
        LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv WITH (NOLOCK)
          ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt WITH (NOLOCK)
          ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
          AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
        LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt WITH (NOLOCK) ON nk.taiXeId = dt.id
        WHERE (COALESCE(NULLIF(LTRIM(RTRIM(hdpt.soTai)), ''), pt.soTai) = d.soHieu OR pt.soTai = d.soHieu OR pt.bienKiemSoat = d.bienSo)
        AND nk.ngayXoa IS NULL
        AND (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)
        AND nk.thoiGianBatDau <= d.batDau
        AND (nk.thoiGianKetThuc IS NULL OR nk.thoiGianKetThuc >= d.batDau)
        ORDER BY nk.thoiGianBatDau DESC
      ) ca_driver
      OUTER APPLY (
        SELECT TOP 1 *
        FROM (
          SELECT * FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
          WHERE d.maHopDong IS NOT NULL AND h.maHopDong = d.maHopDong AND ISNULL(h.isHuy, 0) = 0 AND (d.caDoiSoat IS NULL OR h.caDoiSoat = d.caDoiSoat)
          UNION ALL
          SELECT * FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
          WHERE h.cuocDongHoId = d.id AND ISNULL(h.isHuy, 0) = 0 AND (d.caDoiSoat IS NULL OR h.caDoiSoat = d.caDoiSoat)
        ) u
      ) hd
      OUTER APPLY (
        SELECT TOP 1 *
        FROM (
          SELECT * FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
          WHERE d.idXanhSm IS NOT NULL AND x.id = d.idXanhSm AND ISNULL(x.isHuy, 0) = 0 AND (d.caDoiSoat IS NULL OR x.caDoiSoat = d.caDoiSoat)
          UNION ALL
          SELECT * FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
          WHERE x.cuocDongHoId = d.id AND ISNULL(x.isHuy, 0) = 0 AND (d.caDoiSoat IS NULL OR x.caDoiSoat = d.caDoiSoat)
        ) u
      ) xsm
      OUTER APPLY (
        SELECT TOP 1 *
        FROM (
          SELECT * FROM [checker-namthang].[dbo].[duLieuCuocVnpay] v WITH (NOLOCK)
          WHERE d.idCuocVnpay IS NOT NULL AND v.id = d.idCuocVnpay AND ISNULL(v.isHuy, 0) = 0 AND (d.caDoiSoat IS NULL OR v.caDoiSoat = d.caDoiSoat)
          UNION ALL
          SELECT * FROM [checker-namthang].[dbo].[duLieuCuocVnpay] v WITH (NOLOCK)
          WHERE v.cuocDongHoId = d.id AND ISNULL(v.isHuy, 0) = 0 AND (d.caDoiSoat IS NULL OR v.caDoiSoat = d.caDoiSoat)
        ) u
      ) vnp
      OUTER APPLY (
        SELECT TOP 1 *
        FROM (
          SELECT * FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK)
          WHERE d.idCuocApp IS NOT NULL AND a.id = d.idCuocApp AND ISNULL(a.isHuy, 0) = 0 AND (d.caDoiSoat IS NULL OR a.caDoiSoat = d.caDoiSoat)
          UNION ALL
          SELECT * FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK)
          WHERE a.cuocDongHoId = d.id AND ISNULL(a.isHuy, 0) = 0 AND (d.caDoiSoat IS NULL OR a.caDoiSoat = d.caDoiSoat)
        ) u
      ) appKh
      ${
        startWindow && endWindow 
          ? `WHERE (
              d.caDoiSoat = @ngayDoiSoat 
              OR (d.caDoiSoat IS NULL AND ISNULL(d.isQua5h, 0) = 0 AND d.batDau >= @startWindow AND d.batDau < @endWindow)
            ) AND ISNULL(d.isTruCuoc, 0) = 0`
          : 'WHERE ISNULL(d.isTruCuoc, 0) = 0'
      };
    `;

    const req = pool.request();
    req.input('nguongChoPhep', sql.Decimal(10, 2), nguongChoPhep);
    req.input('nguoiDoiSoat', sql.NVarChar, auth?.user?.tenDangNhap || 'Admin');
    if (startWindow && endWindow) {
      req.input('ngayDoiSoat', sql.VarChar(20), normalizedNgay);
      req.input('startWindow', sql.DateTime, startWindow);
      req.input('endWindow', sql.DateTime, endWindow);
    }
    await req.query(reconcileSql);

    // 4. Thống kê kết quả đối soát
    const statReq = pool.request();
    let statWhere = '';
    if (startWindow && endWindow) {
      statReq.input('startWindow', sql.DateTime, startWindow);
      statReq.input('endWindow', sql.DateTime, endWindow);
      statWhere = 'WHERE thoiGianTao >= @startWindow AND thoiGianTao < @endWindow';
    }

    const statsRes = await statReq.query(`
      SELECT 
        COUNT(*) AS tongCuocDoiSoat,
        SUM(giaThoDongHo) AS tongGiaTho,
        SUM(giaThuThucTe) AS tongThucThu,
        SUM(chenhLech) AS tongChenhLech,
        COUNT(CASE WHEN nguonApDung = 'GIA_APP_XANH_SM' OR nguonApDung = 'GIA_APP_VNPAY' OR nguonApDung = 'GIA_APP' THEN 1 END) AS soCuocGiaApp,
        COUNT(CASE WHEN nguonApDung = 'GIA_HOP_DONG' THEN 1 END) AS soCuocGiaHopDong,
        COUNT(CASE WHEN nguonApDung = 'GIA_DONG_HO' AND lyDoApDung LIKE N'%vượt ngưỡng%' THEN 1 END) AS soCuocVuotNguong,
        COUNT(CASE WHEN nguonApDung = 'GIA_DONG_HO' AND lyDoApDung NOT LIKE N'%vượt ngưỡng%' THEN 1 END) AS soCuocDongHoThuan
      FROM [checker-namthang].[dbo].[ketQuaDoiSoatCuocKhach]
      ${statWhere};
    `);
    const stats = statsRes.recordset[0] || {};

    const hdStatReq = pool.request();
    hdStatReq.input('caDoiSoat', normalizedNgay || null);
    const hdStatRes = await hdStatReq.query(`
      SELECT 
        COUNT(*) AS tongHopDong,
        SUM(CASE 
          WHEN ISNULL(h.isHuy, 0) = 0
            AND h.daDoDuoc = 1
            AND dh.idXanhSm IS NULL AND NULLIF(LTRIM(RTRIM(dh.orderIdXanhSm)), '') IS NULL
            AND dh.idCuocVnpay IS NULL AND NULLIF(LTRIM(RTRIM(dh.maCuocVnpay)), '') IS NULL
            AND (h.ghiChu IS NULL OR (h.ghiChu NOT LIKE N'%không đủ 20km%' AND h.ghiChu NOT LIKE N'%trùng cuốc%'))
            AND (dh.id IS NULL OR ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 OR ((h.loaiHopDong LIKE N'%chiến lược%' OR h.loaiHopDong LIKE N'%chien luoc%') AND (h.soTai LIKE 'PQ%' OR dh.soHieu LIKE 'PQ%' OR h.khuVuc LIKE N'%Phú Quốc%' OR h.khuVuc LIKE N'%Phu Quoc%')))
          THEN 1 ELSE 0 
        END) AS soHopDongHopLe,
        SUM(CASE 
          WHEN ISNULL(h.isHuy, 0) = 1
            OR (h.daDoDuoc = 1 AND (
              dh.idXanhSm IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh.orderIdXanhSm)), '') IS NOT NULL
              OR dh.idCuocVnpay IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh.maCuocVnpay)), '') IS NOT NULL
              OR h.ghiChu LIKE N'%trùng cuốc%'
              OR ((h.ghiChu LIKE N'%không đủ 20km%' OR (dh.id IS NOT NULL AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20)) AND NOT ((h.loaiHopDong LIKE N'%chiến lược%' OR h.loaiHopDong LIKE N'%chien luoc%') AND (h.soTai LIKE 'PQ%' OR dh.soHieu LIKE 'PQ%' OR h.khuVuc LIKE N'%Phú Quốc%' OR h.khuVuc LIKE N'%Phu Quoc%')))
            ))
          THEN 1 ELSE 0 
        END) AS soHopDongHuy,
        SUM(CASE WHEN ISNULL(h.isHuy, 0) = 0 AND (h.daDoDuoc = 0 OR h.daDoDuoc IS NULL) THEN 1 ELSE 0 END) AS soHopDongChuaDo
      FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
      LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON dh.id = h.cuocDongHoId
      WHERE (@caDoiSoat IS NULL OR h.caDoiSoat = @caDoiSoat);
    `);
    const hdStats = hdStatRes.recordset[0] || {};

    invalidateCheckerCache();
    return NextResponse.json({
      success: true,
      message: `Đã đối soát xong ${stats.tongCuocDoiSoat || 0} cuốc xe theo quy chuẩn sai lệch Kilomet tự động!`,
      stats: {
        tongCuocDoiSoat: stats.tongCuocDoiSoat || 0,
        tongGiaTho: stats.tongGiaTho || 0,
        tongThucThu: stats.tongThucThu || 0,
        tongChenhLech: stats.tongChenhLech || 0,
        soCuocGiaApp: stats.soCuocGiaApp || 0,
        soCuocGiaHopDong: stats.soCuocGiaHopDong || 0,
        soCuocVuotNguong: stats.soCuocVuotNguong || 0,
        soCuocDongHoThuan: stats.soCuocDongHoThuan || 0,
        nguongChoPhep,
        tongHopDong: hdStats.tongHopDong || 0,
        soHopDongHopLe: hdStats.soHopDongHopLe || 0,
        soHopDongHuy: hdStats.soHopDongHuy || 0,
        soHopDongChuaDo: hdStats.soHopDongChuaDo || 0,
      },
    });
  } catch (error: any) {
    console.error('Error reconciling cuoc xe:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi chạy thuật toán đối soát' },
      { status: 500 }
    );
  }
}
