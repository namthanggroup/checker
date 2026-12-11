import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import { invalidateXanhSmFraudCache } from '@/lib/xanhSmFraudDetector';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const { tab, ids, id, action = 'cancel', lyDoHuy } = body;

    const rawIds: (string | number)[] = Array.isArray(ids)
      ? ids
      : id !== undefined && id !== null && id !== ''
      ? [id]
      : [];

    const targetIds = rawIds.filter((x) => x !== undefined && x !== null && x !== '');

    if (!tab || targetIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Thiếu thông tin tab hoặc danh sách ID' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    const isCancel = action === 'cancel';
    const trimmedLyDo = lyDoHuy ? String(lyDoHuy).trim() : '';

    if (isCancel && (!trimmedLyDo || trimmedLyDo === 'Người dùng thao tác hủy trên popup')) {
      return NextResponse.json(
        { success: false, error: 'Bắt buộc phải nhập lý do/ghi chú khi hủy!' },
        { status: 400 }
      );
    }

    if (tab === 'hop-dong-tour') {
      if (isCancel) {
        // 1. Khôi phục cuốc App KH (nếu cùng cuốc đồng hồ và không trùng Xanh SM/VNPAY) + Unbind on duLieuCuocDongHo
        const req1 = pool.request();
        targetIds.forEach((item, i) => req1.input(`id_${i}`, sql.NVarChar, String(item)));
        const idParams = targetIds.map((_, i) => `@id_${i}`).join(',');
        await req1.query(`
          UPDATE app
          SET app.kmThucTe = ISNULL(dh.kmCoKhach, 0),
              app.giaDongHo = ISNULL(dh.thanhTien, 0),
              app.chenhLechKm = ROUND(ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(app.kmApp, 0)), 4),
              app.chenhLechChoPhep = CASE 
                WHEN ISNULL(app.kmApp, 0) <= 5 THEN N'0.5 km'
                WHEN ISNULL(app.kmApp, 0) < 20 THEN N'1 km'
                ELSE CAST(ROUND(ISNULL(app.kmApp, 0) * 0.07, 2) AS NVARCHAR(20)) + N' km (7%)'
              END,
              app.isVuotNguongKm = CASE 
                WHEN ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(app.kmApp, 0)) > (CASE WHEN ISNULL(app.kmApp, 0) <= 5 THEN 0.5 WHEN ISNULL(app.kmApp, 0) < 20 THEN 1.0 ELSE ROUND(ISNULL(app.kmApp, 0) * 0.07, 2) END) THEN 1
                ELSE 0
              END,
              app.doanhThuThucTe = CASE 
                WHEN ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(app.kmApp, 0)) > (CASE WHEN ISNULL(app.kmApp, 0) <= 5 THEN 0.5 WHEN ISNULL(app.kmApp, 0) < 20 THEN 1.0 ELSE ROUND(ISNULL(app.kmApp, 0) * 0.07, 2) END) THEN ISNULL(dh.thanhTien, 0)
                ELSE ISNULL(app.giaApp, 0)
              END
          FROM [checker-namthang].[dbo].[duLieuCuocApp] app
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh ON (dh.id = app.cuocDongHoId OR dh.idCuocApp = app.id)
          WHERE dh.idXanhSm IS NULL AND dh.idCuocVnpay IS NULL
            AND (
              dh.id IN (
                SELECT cuocDongHoId FROM [checker-namthang].[dbo].[duLieuHopDongTour]
                WHERE (CAST(id AS NVARCHAR(100)) IN (${idParams}) OR maHopDong IN (${idParams}))
                  AND cuocDongHoId IS NOT NULL
              )
              OR dh.maHopDong IN (
                SELECT maHopDong FROM [checker-namthang].[dbo].[duLieuHopDongTour]
                WHERE (CAST(id AS NVARCHAR(100)) IN (${idParams}) OR maHopDong IN (${idParams}))
                  AND maHopDong IS NOT NULL
              )
            );

          UPDATE dh
          SET dh.maHopDong = NULL,
              dh.giaHopDong = NULL,
              dh.kmVuot = NULL,
              dh.tienTruyThuKm = NULL,
              dh.phutChoVuot = NULL,
              dh.tienTruyThuGioCho = NULL,
              dh.tienTruyThuChenhLech = NULL,
              dh.tongTruyThu = NULL,
              dh.isManualHopDong = 0,
              dh.loaiCuoc = CASE 
                WHEN dh.idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
                WHEN dh.idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
                WHEN dh.idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng'
                ELSE N'Cuốc lẻ'
              END,
              dh.maCuoc = COALESCE(dh.orderIdXanhSm, dh.maCuocVnpay, dh.maCuocApp, NULL),
              dh.doanhThuThucTe = CASE 
                WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL THEN dh.doanhThuThucTe
                WHEN dh.idCuocApp IS NOT NULL THEN COALESCE(
                  (SELECT TOP 1 NULLIF(a.doanhThuThucTe, 0) FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK) WHERE a.id = dh.idCuocApp OR a.cuocDongHoId = dh.id),
                  dh.thanhTien
                )
                ELSE dh.thanhTien
              END
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
          WHERE dh.id IN (
            SELECT cuocDongHoId FROM [checker-namthang].[dbo].[duLieuHopDongTour] 
            WHERE (CAST(id AS NVARCHAR(100)) IN (${idParams}) OR maHopDong IN (${idParams})) 
              AND cuocDongHoId IS NOT NULL
          )
          OR dh.maHopDong IN (
            SELECT maHopDong FROM [checker-namthang].[dbo].[duLieuHopDongTour]
            WHERE (CAST(id AS NVARCHAR(100)) IN (${idParams}) OR maHopDong IN (${idParams}))
              AND maHopDong IS NOT NULL
          );
        `);

        // 2. Set isHuy = 1, lưu lyDoHuy và ghi trực tiếp vào cột ghiChu để hiển thị trên tab Hợp Đồng
        const req2 = pool.request();
        targetIds.forEach((item, i) => req2.input(`id_${i}`, sql.NVarChar, String(item)));
        req2.input('lyDoHuy', sql.NVarChar(500), trimmedLyDo);
        await req2.query(`
          UPDATE h
          SET h.isHuy = 1,
              h.lyDoHuy = @lyDoHuy,
              h.daDoDuoc = 0,
              h.cuocDongHoId = NULL,
              h.ghiChu = CASE
                WHEN cleanNote.baseNote IS NULL OR cleanNote.baseNote = N'' THEN @lyDoHuy
                WHEN CHARINDEX(@lyDoHuy, cleanNote.baseNote) > 0 THEN cleanNote.baseNote
                ELSE LEFT(cleanNote.baseNote + N'; ' + @lyDoHuy, 500)
              END
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
          CROSS APPLY (
            SELECT NULLIF(LTRIM(RTRIM(
              REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
                CASE
                  WHEN NULLIF(LTRIM(RTRIM(ISNULL(h.lyDoHuy, N''))), N'') IS NOT NULL THEN
                    REPLACE(
                      REPLACE(ISNULL(h.ghiChu, N''), N'; ' + LTRIM(RTRIM(h.lyDoHuy)), N''),
                      LTRIM(RTRIM(h.lyDoHuy)),
                      N''
                    )
                  ELSE ISNULL(h.ghiChu, N'')
                END,
                N'; Huỷ do trùng cuốc xanh SM', N''),
                N'Huỷ do trùng cuốc xanh SM', N''),
                N'; Huỷ do trùng cuốc VNPAY', N''),
                N'Huỷ do trùng cuốc VNPAY', N''),
                N'; Hủy do không đủ 20km', N''),
                N'Hủy do không đủ 20km', N'')
            )), N'') AS baseNote
          ) cleanNote
          WHERE CAST(h.id AS NVARCHAR(100)) IN (${idParams}) 
             OR h.maHopDong IN (${idParams});
        `);
      } else {
        // Restore: gỡ cờ hủy và gỡ phần ghi chú hủy khỏi ghiChu (giữ nguyên ghi chú gốc nếu có)
        const req = pool.request();
        targetIds.forEach((item, i) => req.input(`id_${i}`, sql.NVarChar, String(item)));
        const idParams = targetIds.map((_, i) => `@id_${i}`).join(',');
        await req.query(`
          UPDATE h
          SET h.isHuy = 0,
              h.lyDoHuy = NULL,
              h.ghiChu = NULLIF(LTRIM(RTRIM(
                CASE
                  WHEN NULLIF(LTRIM(RTRIM(ISNULL(h.lyDoHuy, N''))), N'') IS NOT NULL THEN
                    REPLACE(
                      REPLACE(ISNULL(h.ghiChu, N''), N'; ' + LTRIM(RTRIM(h.lyDoHuy)), N''),
                      LTRIM(RTRIM(h.lyDoHuy)),
                      N''
                    )
                  ELSE ISNULL(h.ghiChu, N'')
                END
              )), N'')
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
          WHERE CAST(h.id AS NVARCHAR(100)) IN (${idParams}) 
             OR h.maHopDong IN (${idParams});
        `);
      }
    } else if (tab === 'cuoc-xe-xanh-sm') {
      const req1 = pool.request();
      targetIds.forEach((item, i) => req1.input(`id_${i}`, sql.NVarChar, String(item)));
      const idParams = targetIds.map((_, i) => `@id_${i}`).join(',');

      if (isCancel) {
        req1.input('lyDoHuy', sql.NVarChar, trimmedLyDo);
        await req1.query(`
          UPDATE h
          SET h.ghiChu = NULLIF(LTRIM(RTRIM(
            REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc xanh SM', N''), N'Huỷ do trùng cuốc xanh SM', N''), N'; Hủy do trùng cuốc xanh SM', N''), N'Hủy do trùng cuốc xanh SM', N'')
          )), N'')
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh
            ON (h.cuocDongHoId = dh.id OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong))
          WHERE dh.id IN (
            SELECT cuocDongHoId FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] 
            WHERE (CAST(id AS NVARCHAR(100)) IN (${idParams}) OR orderId IN (${idParams}) OR maCuocGsm IN (${idParams})) 
              AND cuocDongHoId IS NOT NULL
          );

          UPDATE dh
          SET dh.idXanhSm = NULL,
              dh.orderIdXanhSm = NULL,
              dh.loaiCuoc = CASE 
                WHEN dh.idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
                WHEN dh.maHopDong IS NOT NULL THEN N'Cuốc hợp đồng'
                WHEN dh.idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng'
                ELSE N'Cuốc lẻ'
              END,
              dh.maCuoc = COALESCE(dh.maCuocVnpay, dh.maHopDong, dh.maCuocApp, NULL),
              dh.doanhThuThucTe = CASE 
                WHEN dh.idCuocVnpay IS NOT NULL THEN COALESCE(
                  (SELECT TOP 1 NULLIF(v.doanhThuThucTe, 0) FROM [checker-namthang].[dbo].[duLieuCuocVnpay] v WITH (NOLOCK) WHERE v.id = dh.idCuocVnpay OR v.cuocDongHoId = dh.id),
                  dh.thanhTien
                )
                WHEN dh.maHopDong IS NOT NULL AND (ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 OR dh.soHieu LIKE 'PQ%') THEN
                  ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0) - ISNULL((SELECT TOP 1 ISNULL(tienKhuyenMai, 0) FROM [checker-namthang].[dbo].[duLieuHopDongTour] WHERE maHopDong = dh.maHopDong OR cuocDongHoId = dh.id), 0)
                WHEN dh.idCuocApp IS NOT NULL THEN COALESCE(
                  (SELECT TOP 1 NULLIF(a.doanhThuThucTe, 0) FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK) WHERE a.id = dh.idCuocApp OR a.cuocDongHoId = dh.id),
                  dh.thanhTien
                )
                ELSE dh.thanhTien
              END
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
          WHERE dh.id IN (
            SELECT cuocDongHoId FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] 
            WHERE (CAST(id AS NVARCHAR(100)) IN (${idParams}) OR orderId IN (${idParams}) OR maCuocGsm IN (${idParams})) 
              AND cuocDongHoId IS NOT NULL
          );

          UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
          SET isHuy = 1,
              lyDoHuy = @lyDoHuy,
              status = N'Cancelled',
              cuocDongHoId = NULL,
              kmThucTe = NULL,
              giaDongHo = NULL,
              chenhLechKm = NULL,
              isVuotNguongKm = 0,
              isManualMatch = 0,
              doanhThuThucTe = 0
          WHERE CAST(id AS NVARCHAR(100)) IN (${idParams}) 
             OR orderId IN (${idParams})
             OR maCuocGsm IN (${idParams});
        `);
      } else {
        await req1.query(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
          SET isHuy = 0,
              lyDoHuy = NULL,
              status = N'Completed',
              doanhThuThucTe = ISNULL(totalPayDisplay, ISNULL(veViGsm, 0))
          WHERE CAST(id AS NVARCHAR(100)) IN (${idParams}) 
             OR orderId IN (${idParams})
             OR maCuocGsm IN (${idParams});
        `);
      }
    } else if (tab === 'cuoc-xe-app') {
      const req1 = pool.request();
      targetIds.forEach((item, i) => req1.input(`id_${i}`, sql.NVarChar, String(item)));
      const idParams = targetIds.map((_, i) => `@id_${i}`).join(',');

      if (isCancel) {
        req1.input('lyDoHuy', sql.NVarChar, trimmedLyDo);
        await req1.query(`
          UPDATE dh
          SET dh.idCuocApp = NULL,
              dh.maCuocApp = NULL,
              dh.loaiCuoc = CASE 
                WHEN dh.idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
                WHEN dh.idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
                WHEN dh.maHopDong IS NOT NULL THEN N'Cuốc hợp đồng'
                ELSE N'Cuốc lẻ'
              END,
              dh.maCuoc = COALESCE(dh.orderIdXanhSm, dh.maCuocVnpay, dh.maHopDong, NULL),
              dh.doanhThuThucTe = CASE 
                WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL THEN dh.doanhThuThucTe
                WHEN dh.maHopDong IS NOT NULL AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 THEN
                  ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0) - ISNULL((SELECT TOP 1 ISNULL(tienKhuyenMai, 0) FROM [checker-namthang].[dbo].[duLieuHopDongTour] WHERE maHopDong = dh.maHopDong OR cuocDongHoId = dh.id), 0)
                ELSE dh.thanhTien
              END
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
          WHERE dh.id IN (
            SELECT cuocDongHoId FROM [checker-namthang].[dbo].[duLieuCuocApp] 
            WHERE (CAST(id AS NVARCHAR(100)) IN (${idParams}) OR maCuocApp IN (${idParams})) 
              AND cuocDongHoId IS NOT NULL
          );

          UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
          SET isHuy = 1,
              lyDoHuy = @lyDoHuy,
              trangThai = N'Đã hủy',
              cuocDongHoId = NULL,
              kmThucTe = NULL,
              giaDongHo = NULL,
              chenhLechKm = NULL,
              isVuotNguongKm = 0,
              isManualMatch = 0,
              doanhThuThucTe = 0
          WHERE CAST(id AS NVARCHAR(100)) IN (${idParams}) 
             OR maCuocApp IN (${idParams});
        `);
      } else {
        await req1.query(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
          SET isHuy = 0,
              lyDoHuy = NULL,
              trangThai = N'Hoàn thành',
              doanhThuThucTe = ISNULL(giaApp, 0)
          WHERE CAST(id AS NVARCHAR(100)) IN (${idParams}) 
             OR maCuocApp IN (${idParams});
        `);
      }
    } else if (tab === 'cuoc-xe-vnpay') {
      const req1 = pool.request();
      targetIds.forEach((item, i) => req1.input(`id_${i}`, sql.NVarChar, String(item)));
      const idParams = targetIds.map((_, i) => `@id_${i}`).join(',');

      if (isCancel) {
        req1.input('lyDoHuy', sql.NVarChar, trimmedLyDo);
        await req1.query(`
          UPDATE h
          SET h.ghiChu = NULLIF(LTRIM(RTRIM(
            REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc VNPAY', N''), N'Huỷ do trùng cuốc VNPAY', N''), N'; Hủy do trùng cuốc VNPAY', N''), N'Hủy do trùng cuốc VNPAY', N'')
          )), N'')
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh
            ON (h.cuocDongHoId = dh.id OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong))
          WHERE dh.id IN (
            SELECT cuocDongHoId FROM [checker-namthang].[dbo].[duLieuCuocVnpay] 
            WHERE (CAST(id AS NVARCHAR(100)) IN (${idParams}) OR idHeThong IN (${idParams}) OR idDoiTac IN (${idParams})) 
              AND cuocDongHoId IS NOT NULL
          );

          UPDATE dh
          SET dh.idCuocVnpay = NULL,
              dh.maCuocVnpay = NULL,
              dh.loaiCuoc = CASE 
                WHEN dh.idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
                WHEN dh.maHopDong IS NOT NULL THEN N'Cuốc hợp đồng'
                WHEN dh.idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng'
                ELSE N'Cuốc lẻ'
              END,
              dh.maCuoc = COALESCE(dh.orderIdXanhSm, dh.maHopDong, dh.maCuocApp, NULL),
              dh.doanhThuThucTe = CASE 
                WHEN dh.idXanhSm IS NOT NULL THEN dh.doanhThuThucTe
                WHEN dh.maHopDong IS NOT NULL AND (ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20 OR dh.soHieu LIKE 'PQ%') THEN
                  ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0) - ISNULL((SELECT TOP 1 ISNULL(tienKhuyenMai, 0) FROM [checker-namthang].[dbo].[duLieuHopDongTour] WHERE maHopDong = dh.maHopDong OR cuocDongHoId = dh.id), 0)
                WHEN dh.idCuocApp IS NOT NULL THEN COALESCE(
                  (SELECT TOP 1 NULLIF(a.doanhThuThucTe, 0) FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK) WHERE a.id = dh.idCuocApp OR a.cuocDongHoId = dh.id),
                  dh.thanhTien
                )
                ELSE dh.thanhTien
              END
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
          WHERE dh.id IN (
            SELECT cuocDongHoId FROM [checker-namthang].[dbo].[duLieuCuocVnpay] 
            WHERE (CAST(id AS NVARCHAR(100)) IN (${idParams}) OR idHeThong IN (${idParams}) OR idDoiTac IN (${idParams})) 
              AND cuocDongHoId IS NOT NULL
          );

          UPDATE [checker-namthang].[dbo].[duLieuCuocVnpay]
          SET isHuy = 1,
              lyDoHuy = @lyDoHuy,
              trangThaiChuyenDi = N'Đã hủy',
              cuocDongHoId = NULL,
              kmThucTe = NULL,
              giaDongHo = NULL,
              chenhLechKm = NULL,
              isVuotNguongKm = 0,
              isManualMatch = 0,
              doanhThuThucTe = 0
          WHERE CAST(id AS NVARCHAR(100)) IN (${idParams}) 
             OR idHeThong IN (${idParams})
             OR idDoiTac IN (${idParams});
        `);
      } else {
        await req1.query(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocVnpay]
          SET isHuy = 0,
              lyDoHuy = NULL,
              trangThaiChuyenDi = N'Hoàn thành',
              doanhThuThucTe = ISNULL(veViVnpay, ISNULL(doanhThuVnpay, 0))
          WHERE CAST(id AS NVARCHAR(100)) IN (${idParams}) 
             OR idHeThong IN (${idParams})
             OR idDoiTac IN (${idParams});
        `);
      }
    } else {
      return NextResponse.json({ success: false, error: 'Tab không hỗ trợ hủy' }, { status: 400 });
    }

    // Tự động xóa cache của Checker & Phiếu Checker để khi chuyển tab / tải lại không bị dữ liệu cũ
    invalidateCheckerCache();
    invalidateShiftWorksCache();
    invalidateXanhSmFraudCache();

    return NextResponse.json({
      success: true,
      message: isCancel
        ? `Đã hủy thành công ${targetIds.length} mục và tự động bỏ gán các cuốc liên kết.`
        : `Đã khôi phục thành công ${targetIds.length} mục.`,
    });
  } catch (error: any) {
    console.error('Lỗi trong /api/checker/huy-cuoc:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi xử lý hủy mục' },
      { status: 500 }
    );
  }
}
