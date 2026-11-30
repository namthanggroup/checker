import type { VehicleScopeSql } from './autoMatchAllSources';
import sql from 'mssql';
import { invalidateCheckerCache } from './checkerCache';

/**
 * Đồng bộ và tham chiếu dữ liệu Cuốc xe App Khách Hàng với Cuốc xe đồng hồ (Thô) theo cơ chế Atomic Diff-Update:
 * - Tính toán #MatchedAppPairs hoàn toàn trong TempDB (NOLOCK, 0 khóa ghi).
 * - Cập nhật nguyên tử trong 1 Transaction ngắn, chỉ ghi những dòng thực sự thay đổi giá trị.
 */
export async function dongBoTatCaCuocXeApp(
  pool: sql.ConnectionPool,
  ngayDoiSoat?: string,
  currentUser?: string,
  vehicleScope?: VehicleScopeSql | null
): Promise<{ matchedCount: number }> {
  try {
    const hasShift = Boolean(ngayDoiSoat && /^\d{4}-\d{2}-\d{2}$/.test(ngayDoiSoat));
    const startWindowDate = hasShift ? new Date(`${ngayDoiSoat} 05:00:00`) : null;
    const endWindowDate = hasShift
      ? new Date(`${new Date(new Date(ngayDoiSoat!).getTime() + 86400000).toISOString().slice(0, 10)} 05:00:00`)
      : null;
    const appShiftWhere = (hasShift ? `app.caDoiSoat = @ngayDoiSoat` : `1=1`) + (vehicleScope?.hasScope ? ` AND ${vehicleScope.srcAlias('app.')}` : '');
    const appShiftWhereNoAlias = (hasShift ? `caDoiSoat = @ngayDoiSoat` : `1=1`) + (vehicleScope?.hasScope ? ` AND ${vehicleScope.srcNoAlias}` : '');
    const dhShiftWhere = (hasShift ? `dh.caDoiSoat = @ngayDoiSoat` : `1=1`) + (vehicleScope?.hasScope ? ` AND ${vehicleScope.dhAlias}` : '');

    // 0. Bổ sung Biển số xe & Khu vực CHỈ khi bản ghi đang thiếu (0 khóa thừa trên các dòng đã đủ thông tin)
    await pool.request()
      .input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat || null)
      .input('startWindow', sql.DateTime, startWindowDate)
      .input('endWindow', sql.DateTime, endWindowDate)
      .query(`
        SET NOCOUNT ON;
        IF EXISTS (
          SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocApp] app WITH (NOLOCK)
          WHERE ${appShiftWhere}
            AND (NULLIF(LTRIM(RTRIM(app.bienKiemSoat)), '') IS NULL OR NULLIF(LTRIM(RTRIM(app.khuVuc)), '') IS NULL)
        )
        BEGIN
          DROP TABLE IF EXISTS #PlateToSoTai;
          DROP TABLE IF EXISTS #ActiveShifts;

          SELECT 
            REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '') AS cleanPlate,
            MAX(soTai) AS soTai,
            MAX(bienKiemSoat) AS bienKiemSoat
          INTO #PlateToSoTai
          FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
          WHERE bienKiemSoat IS NOT NULL AND soTai IS NOT NULL
          GROUP BY REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '');

          CREATE UNIQUE CLUSTERED INDEX IX_Plate ON #PlateToSoTai(cleanPlate);

          SELECT 
            REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '') AS cleanPlate,
            soTai,
            khuVuc,
            thoiGianLenCa,
            ISNULL(thoiGianTraCa, '2099-01-01') AS thoiGianTraCa
          INTO #ActiveShifts
          FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] WITH (NOLOCK)
          WHERE (trangThaiCa IS NULL OR trangThaiCa NOT LIKE N'%xuống%')
            ${hasShift ? `AND (thoiGianLenCa IS NULL OR thoiGianLenCa <= @endWindow) AND (thoiGianTraCa IS NULL OR thoiGianTraCa >= @startWindow)` : ''};

          CREATE NONCLUSTERED INDEX IX_Shifts_BS ON #ActiveShifts(cleanPlate, thoiGianLenCa);
          CREATE NONCLUSTERED INDEX IX_Shifts_ST ON #ActiveShifts(soTai, thoiGianLenCa);

          UPDATE app
          SET 
            app.bienKiemSoat = COALESCE(NULLIF(app.bienKiemSoat, ''), pt.bienKiemSoat),
            app.khuVuc = COALESCE(ca_active.khuVuc, NULLIF(app.khuVuc, ''), 
              CASE 
                WHEN app.soTai LIKE 'CM%' THEN N'Cà Mau'
                WHEN app.soTai LIKE 'RG%' THEN N'Rạch Giá'
                WHEN app.soTai LIKE 'PQ%' THEN N'Phú Quốc'
                WHEN app.soTai LIKE 'AG%' THEN N'An Giang'
                WHEN app.soTai LIKE 'CT%' THEN N'Cần Thơ'
                WHEN app.soTai LIKE 'BL%' THEN N'Bạc Liêu'
                WHEN app.soTai LIKE 'VL%' THEN N'Vĩnh Long'
                WHEN app.soTai LIKE 'ST%' THEN N'Sóc Trăng'
                WHEN app.soTai LIKE 'HG%' THEN N'Hậu Giang'
                ELSE NULL
              END
            )
          FROM [checker-namthang].[dbo].[duLieuCuocApp] app
          LEFT JOIN #PlateToSoTai pt
            ON (pt.soTai = app.soTai OR pt.soTai = REPLACE(app.soTai, 'CM', ''))
          OUTER APPLY (
            SELECT TOP 1 s.khuVuc
            FROM #ActiveShifts s
            WHERE (s.cleanPlate = pt.cleanPlate OR (s.soTai IS NOT NULL AND app.soTai IS NOT NULL AND (s.soTai = app.soTai OR s.soTai = REPLACE(app.soTai, 'CM', ''))))
              AND s.thoiGianLenCa <= COALESCE(app.thoiGianLenXe, app.thoiGianDatXe)
              AND s.thoiGianTraCa >= COALESCE(app.thoiGianLenXe, app.thoiGianDatXe)
            ORDER BY s.thoiGianLenCa DESC
          ) ca_active
          WHERE ${appShiftWhere}
            AND (NULLIF(LTRIM(RTRIM(app.bienKiemSoat)), '') IS NULL OR NULLIF(LTRIM(RTRIM(app.khuVuc)), '') IS NULL);

          DROP TABLE IF EXISTS #PlateToSoTai;
          DROP TABLE IF EXISTS #ActiveShifts;
        END
      `);

    // 1. Dò tìm #MatchedAppPairs trên TempDB (NOLOCK) và cập nhật nguyên tử (Atomic Diff-Update)
    const syncSql = `
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      DROP TABLE IF EXISTS #PlateMapApp;
      DROP TABLE IF EXISTS #SoTaiMapApp;
      DROP TABLE IF EXISTS #FilteredApp;
      DROP TABLE IF EXISTS #FilteredDhApp;
      DROP TABLE IF EXISTS #MatchedAppPairs;

      SELECT
        REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '') AS cleanPlate,
        MAX(REPLACE(LTRIM(RTRIM(soTai)), 'CM', '')) AS cleanSoTai
      INTO #PlateMapApp
      FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
      WHERE bienKiemSoat IS NOT NULL AND LTRIM(RTRIM(bienKiemSoat)) <> ''
        AND soTai IS NOT NULL AND LTRIM(RTRIM(soTai)) <> ''
      GROUP BY REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '');
      CREATE UNIQUE CLUSTERED INDEX IX_PMA_P ON #PlateMapApp(cleanPlate);

      SELECT
        REPLACE(LTRIM(RTRIM(soTai)), 'CM', '') AS cleanSoTai,
        MAX(REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '')) AS cleanPlate
      INTO #SoTaiMapApp
      FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
      WHERE bienKiemSoat IS NOT NULL AND LTRIM(RTRIM(bienKiemSoat)) <> ''
        AND soTai IS NOT NULL AND LTRIM(RTRIM(soTai)) <> ''
      GROUP BY REPLACE(LTRIM(RTRIM(soTai)), 'CM', '');
      CREATE UNIQUE CLUSTERED INDEX IX_SMA_S ON #SoTaiMapApp(cleanSoTai);

      SELECT a.id, a.maCuocApp, a.kmApp, a.giaApp, a.thoiGianLenXe, a.thoiGianXuongXe, a.thoiGianDatXe, a.soTai, a.bienKiemSoat, a.caDoiSoat, a.ngayGoc, a.isQua5h,
             COALESCE(a.thoiGianLenXe, a.thoiGianDatXe) AS effTime,
             COALESCE(
               NULLIF(REPLACE(LTRIM(RTRIM(ISNULL(a.soTai, ''))), 'CM', ''), ''),
               pm.cleanSoTai,
               ''
             ) AS cleanSoTai,
             COALESCE(
               NULLIF(REPLACE(REPLACE(REPLACE(ISNULL(a.bienKiemSoat, ''), '-', ''), '.', ''), ' ', ''), ''),
               sm.cleanPlate,
               ''
             ) AS cleanBienSo
      INTO #FilteredApp
      FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK)
      LEFT JOIN #PlateMapApp pm
        ON REPLACE(REPLACE(REPLACE(ISNULL(a.bienKiemSoat, ''), '-', ''), '.', ''), ' ', '') <> ''
       AND pm.cleanPlate = REPLACE(REPLACE(REPLACE(ISNULL(a.bienKiemSoat, ''), '-', ''), '.', ''), ' ', '')
      LEFT JOIN #SoTaiMapApp sm
        ON REPLACE(LTRIM(RTRIM(ISNULL(a.soTai, ''))), 'CM', '') <> ''
       AND sm.cleanSoTai = REPLACE(LTRIM(RTRIM(ISNULL(a.soTai, ''))), 'CM', '')
      WHERE ISNULL(a.isManualMatch, 0) = 0
        AND ISNULL(a.isHuy, 0) = 0
        AND NOT (ISNULL(a.isQua5h, 0) = 1 AND a.ngayGoc IS NOT NULL AND a.caDoiSoat <> a.ngayGoc AND (@ngayDoiSoat IS NOT NULL AND a.ngayGoc = @ngayDoiSoat))
        AND ${appShiftWhere.replace(/\bapp\./g, 'a.')};

      CREATE NONCLUSTERED INDEX IX_App_ST ON #FilteredApp(cleanSoTai, effTime);
      CREATE NONCLUSTERED INDEX IX_App_BS ON #FilteredApp(cleanBienSo, effTime);

      SELECT dh.id, dh.soHieu, dh.bienSo, dh.kmCoKhach, dh.thanhTien, dh.ckBatDau, dh.ckKetThuc, dh.batDau, dh.ketThuc, dh.caDoiSoat,
             COALESCE(dh.ckBatDau, dh.batDau) AS effBatDau,
             COALESCE(dh.ckKetThuc, dh.ketThuc) AS effKetThuc,
             COALESCE(
               NULLIF(REPLACE(LTRIM(RTRIM(ISNULL(dh.soHieu, ''))), 'CM', ''), ''),
               pm.cleanSoTai,
               ''
             ) AS cleanSoTai,
             COALESCE(
               NULLIF(REPLACE(REPLACE(REPLACE(ISNULL(dh.bienSo, ''), '-', ''), '.', ''), ' ', ''), ''),
               sm.cleanPlate,
               ''
             ) AS cleanBienSo
      INTO #FilteredDhApp
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
      LEFT JOIN #PlateMapApp pm
        ON REPLACE(REPLACE(REPLACE(ISNULL(dh.bienSo, ''), '-', ''), '.', ''), ' ', '') <> ''
       AND pm.cleanPlate = REPLACE(REPLACE(REPLACE(ISNULL(dh.bienSo, ''), '-', ''), '.', ''), ' ', '')
      LEFT JOIN #SoTaiMapApp sm
        ON REPLACE(LTRIM(RTRIM(ISNULL(dh.soHieu, ''))), 'CM', '') <> ''
       AND sm.cleanSoTai = REPLACE(LTRIM(RTRIM(ISNULL(dh.soHieu, ''))), 'CM', '')
      WHERE ISNULL(dh.isTruCuoc, 0) = 0
        AND ${dhShiftWhere}
        AND NOT EXISTS (
          SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocApp] ma WITH (NOLOCK)
          WHERE ma.cuocDongHoId = dh.id AND ISNULL(ma.isManualMatch, 0) = 1
        );

      CREATE NONCLUSTERED INDEX IX_Dh_ST ON #FilteredDhApp(cleanSoTai, effBatDau, effKetThuc);
      CREATE NONCLUSTERED INDEX IX_Dh_BS ON #FilteredDhApp(cleanBienSo, effBatDau, effKetThuc);

      DROP TABLE IF EXISTS #PlateMapApp;
      DROP TABLE IF EXISTS #SoTaiMapApp;

      CREATE TABLE #MatchedAppPairs (
        appId INT PRIMARY KEY,
        maCuocApp NVARCHAR(100),
        kmApp DECIMAL(10, 4),
        giaApp FLOAT,
        dhId INT UNIQUE,
        dhSoHieu NVARCHAR(50),
        kmThucTe DECIMAL(10, 4),
        giaDongHo FLOAT,
        chenhLechKm DECIMAL(10, 4),
        nguongChoPhep DECIMAL(10, 4),
        chuoiChoPhep NVARCHAR(50)
      );

      DECLARE @appPass INT = 1;
      WHILE @appPass <= 20
      BEGIN
        INSERT INTO #MatchedAppPairs (appId, maCuocApp, kmApp, giaApp, dhId, dhSoHieu, kmThucTe, giaDongHo, chenhLechKm, nguongChoPhep, chuoiChoPhep)
        SELECT appId, maCuocApp, kmApp, giaApp, dhId, dhSoHieu, kmThucTe, giaDongHo, chenhLechKm, nguongChoPhep, chuoiChoPhep
        FROM (
          SELECT 
            app.id AS appId,
            app.maCuocApp,
            CAST(ISNULL(app.kmApp, 0) AS DECIMAL(10, 4)) AS kmApp,
            app.giaApp,
            dh.id AS dhId,
            dh.soHieu AS dhSoHieu,
            CAST(ISNULL(dh.kmCoKhach, 0) AS DECIMAL(10, 4)) AS kmThucTe,
            dh.thanhTien AS giaDongHo,
            CAST(ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(app.kmApp, 0)) AS DECIMAL(10, 4)) AS chenhLechKm,
            CASE 
              WHEN ISNULL(app.kmApp, 0) <= 5 THEN 0.5
              WHEN ISNULL(app.kmApp, 0) < 20 THEN 1.0
              ELSE ROUND(ISNULL(app.kmApp, 0) * 0.07, 2)
            END AS nguongChoPhep,
            CASE 
              WHEN ISNULL(app.kmApp, 0) <= 5 THEN N'0.5 km'
              WHEN ISNULL(app.kmApp, 0) < 20 THEN N'1 km'
              ELSE CAST(CAST(ROUND(ISNULL(app.kmApp, 0) * 0.07, 2) AS FLOAT) AS NVARCHAR(20)) + N' km (7%)'
            END AS chuoiChoPhep,
            ROW_NUMBER() OVER (
              PARTITION BY app.id 
              ORDER BY 
                CASE WHEN COALESCE(dh.effBatDau, dh.batDau) >= app.effTime OR dh.batDau >= app.effTime THEN 0 ELSE 1 END ASC,
                CASE
                  WHEN ABS(DATEDIFF(SECOND, dh.effBatDau, app.effTime)) <= ABS(DATEDIFF(SECOND, dh.batDau, app.effTime))
                    THEN ABS(DATEDIFF(SECOND, dh.effBatDau, app.effTime))
                  ELSE ABS(DATEDIFF(SECOND, dh.batDau, app.effTime))
                END ASC,
                ABS(dh.kmCoKhach - ISNULL(app.kmApp, 0)) ASC
            ) AS rnAppToDh,
            ROW_NUMBER() OVER (
              PARTITION BY dh.id 
              ORDER BY 
                CASE WHEN COALESCE(dh.effBatDau, dh.batDau) >= app.effTime OR dh.batDau >= app.effTime THEN 0 ELSE 1 END ASC,
                CASE
                  WHEN ABS(DATEDIFF(SECOND, dh.effBatDau, app.effTime)) <= ABS(DATEDIFF(SECOND, dh.batDau, app.effTime))
                    THEN ABS(DATEDIFF(SECOND, dh.effBatDau, app.effTime))
                  ELSE ABS(DATEDIFF(SECOND, dh.batDau, app.effTime))
                END ASC,
                ABS(dh.kmCoKhach - ISNULL(app.kmApp, 0)) ASC
            ) AS rnDhToApp
          FROM #FilteredApp app
          INNER JOIN #FilteredDhApp dh
            ON (
              (app.cleanBienSo <> '' AND app.cleanBienSo = dh.cleanBienSo)
              OR (app.cleanSoTai <> '' AND app.cleanSoTai = dh.cleanSoTai)
            )
            AND (
              (
                dh.effKetThuc > app.effTime
                AND dh.effBatDau >= DATEADD(minute, -5, app.effTime)
                AND dh.effBatDau <= DATEADD(minute, 75, app.effTime)
              )
              OR (
                dh.ketThuc > app.effTime
                AND dh.batDau >= DATEADD(minute, -5, app.effTime)
                AND dh.batDau <= DATEADD(minute, 75, app.effTime)
              )
              OR (
                app.thoiGianXuongXe IS NOT NULL
                AND (
                  (dh.ketThuc IS NOT NULL AND ABS(DATEDIFF(SECOND, dh.ketThuc, app.thoiGianXuongXe)) <= 900)
                  OR (dh.effKetThuc IS NOT NULL AND ABS(DATEDIFF(SECOND, dh.effKetThuc, app.thoiGianXuongXe)) <= 900)
                )
              )
            )
          WHERE NOT EXISTS (SELECT 1 FROM #MatchedAppPairs m WHERE m.appId = app.id)
            AND NOT EXISTS (SELECT 1 FROM #MatchedAppPairs m WHERE m.dhId = dh.id)
        ) AS pairs
        WHERE rnAppToDh = 1 AND rnDhToApp = 1;

        IF @@ROWCOUNT = 0 BREAK;
        SET @appPass = @appPass + 1;
      END

      BEGIN TRAN;

      -- 1. Giải phóng cuốc đồng hồ tự động cũ nay không còn nằm trong #MatchedAppPairs
      UPDATE dh
      SET 
        dh.idCuocApp = NULL,
        dh.maCuocApp = NULL,
        dh.loaiCuoc = CASE 
          WHEN dh.idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
          WHEN dh.idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
          WHEN dh.maHopDong IS NOT NULL THEN N'Cuốc hợp đồng' 
          ELSE N'Cuốc lẻ' 
        END,
        dh.maCuoc = COALESCE(dh.orderIdXanhSm, dh.maCuocVnpay, dh.maHopDong),
        dh.doanhThuThucTe = CASE 
          WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL THEN dh.doanhThuThucTe
          WHEN dh.maHopDong IS NOT NULL THEN CASE 
            WHEN ISNULL(dh.kmVuot, 0) = 0 AND ISNULL(dh.tongTruyThu, 0) = 0 AND ISNULL(dh.giaHopDong, 0) > 0 AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 THEN dh.thanhTien
            ELSE ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0)
          END
          ELSE dh.thanhTien 
        END
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
      WHERE ${dhShiftWhere}
        AND (dh.idCuocApp IS NOT NULL OR dh.maCuocApp IS NOT NULL OR dh.loaiCuoc = N'Cuốc app khách hàng')
        AND NOT EXISTS (SELECT 1 FROM #MatchedAppPairs m WHERE m.dhId = dh.id)
        AND NOT EXISTS (
          SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocApp] app WITH (NOLOCK)
          WHERE app.cuocDongHoId = dh.id AND ISNULL(app.isManualMatch, 0) = 1
        );

      -- 2. Giải phóng các cuốc App tự động không nằm trong #MatchedAppPairs (chỉ ghi khi đang có giá trị cũ khác chuẩn)
      UPDATE app
      SET 
        app.cuocDongHoId = NULL,
        app.kmThucTe = NULL,
        app.giaDongHo = NULL,
        app.chenhLechKm = NULL,
        app.chenhLechChoPhep = NULL,
        app.isVuotNguongKm = 0,
        app.doanhThuThucTe = 0
      FROM [checker-namthang].[dbo].[duLieuCuocApp] app
      WHERE ISNULL(app.isManualMatch, 0) = 0
        AND ${appShiftWhere}
        AND NOT EXISTS (SELECT 1 FROM #MatchedAppPairs m WHERE m.appId = app.id)
        AND (
          app.cuocDongHoId IS NOT NULL
          OR app.kmThucTe IS NOT NULL
          OR app.giaDongHo IS NOT NULL
          OR app.chenhLechKm IS NOT NULL
          OR app.chenhLechChoPhep IS NOT NULL
          OR ISNULL(app.isVuotNguongKm, 0) <> 0
          OR ISNULL(app.doanhThuThucTe, 0) <> 0
        );

      -- Đảm bảo cuốc qua 5h đã chuyển ca có doanhThuThucTe = 0
      UPDATE app
      SET app.doanhThuThucTe = 0
      FROM [checker-namthang].[dbo].[duLieuCuocApp] app
      WHERE ${appShiftWhere}
        AND ISNULL(app.isQua5h, 0) = 1
        AND app.ngayGoc IS NOT NULL
        AND app.caDoiSoat <> app.ngayGoc
        AND (@ngayDoiSoat IS NOT NULL AND app.ngayGoc = @ngayDoiSoat)
        AND ISNULL(app.doanhThuThucTe, 0) <> 0;

      -- 3. Cập nhật duLieuCuocDongHo cho #MatchedAppPairs (chỉ ghi khi thay đổi)
      UPDATE dh
      SET 
        dh.idCuocApp = m.appId,
        dh.maCuocApp = m.maCuocApp,
        dh.loaiCuoc = v.targetLoaiCuoc,
        dh.maCuoc = v.targetMaCuoc,
        dh.doanhThuThucTe = v.targetDttt
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
      INNER JOIN #MatchedAppPairs m ON dh.id = m.dhId
      CROSS APPLY (
        SELECT
          CASE 
            WHEN dh.idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
            WHEN dh.idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
            WHEN dh.maHopDong IS NOT NULL THEN N'Cuốc hợp đồng'
            ELSE N'Cuốc app khách hàng'
          END AS targetLoaiCuoc,
          COALESCE(dh.orderIdXanhSm, dh.maCuocVnpay, dh.maHopDong, m.maCuocApp) AS targetMaCuoc,
          CASE 
            WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL THEN dh.doanhThuThucTe
            WHEN dh.maHopDong IS NOT NULL AND (
              ROUND(ISNULL(dh.kmCoKhach, 0), 0) >= 20
              OR EXISTS (
                SELECT 1 FROM [checker-namthang].[dbo].[duLieuHopDongTour] hd WITH (NOLOCK)
                WHERE hd.maHopDong = dh.maHopDong
                  AND (hd.loaiHopDong LIKE N'%chiến lược%' OR hd.loaiHopDong LIKE N'%chien luoc%')
                  AND (dh.soHieu LIKE 'PQ%' OR hd.soTai LIKE 'PQ%' OR hd.khuVuc LIKE N'%Phú Quốc%' OR hd.khuVuc LIKE N'%Phu Quoc%')
              )
            ) AND NOT EXISTS (
              SELECT 1 FROM [checker-namthang].[dbo].[duLieuHopDongTour] hd WITH (NOLOCK)
              WHERE hd.maHopDong = dh.maHopDong AND ISNULL(hd.isHuy, 0) = 1
            ) THEN COALESCE(NULLIF(dh.doanhThuThucTe, 0), ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0))
            WHEN m.chenhLechKm > m.nguongChoPhep THEN dh.thanhTien 
            ELSE ISNULL(m.giaApp, dh.thanhTien) 
          END AS targetDttt
      ) v
      WHERE ISNULL(dh.idCuocApp, -1) <> m.appId
         OR ISNULL(dh.maCuocApp, N'') <> ISNULL(m.maCuocApp, N'')
         OR ISNULL(dh.loaiCuoc, N'') <> v.targetLoaiCuoc
         OR ISNULL(dh.maCuoc, N'') <> ISNULL(v.targetMaCuoc, N'')
         OR ABS(ISNULL(dh.doanhThuThucTe, -1) - ISNULL(v.targetDttt, -1)) > 0.01;

      -- 4. Cập nhật duLieuCuocApp cho #MatchedAppPairs (kết hợp luôn quy tắc ưu tiên Hợp đồng > App KH để chỉ ghi 1 lần duy nhất)
      UPDATE app
      SET 
        app.cuocDongHoId = m.dhId,
        app.soTai = v.targetSoTai,
        app.kmThucTe = v.targetKmThucTe,
        app.giaDongHo = v.targetGiaDongHo,
        app.chenhLechKm = v.targetChenhLechKm,
        app.chenhLechChoPhep = v.targetChoPhep,
        app.isVuotNguongKm = v.targetVuot,
        app.doanhThuThucTe = v.targetDttt
      FROM [checker-namthang].[dbo].[duLieuCuocApp] app
      INNER JOIN #MatchedAppPairs m ON app.id = m.appId
      INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON dh.id = m.dhId
      OUTER APPLY (
        SELECT TOP 1 h.id, h.isHuy, h.loaiHopDong, h.soTai, h.khuVuc
        FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
        WHERE h.cuocDongHoId = dh.id OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong)
        ORDER BY ISNULL(h.isHuy, 0) ASC, h.id DESC
      ) hd
      CROSS APPLY (
        SELECT CASE
          WHEN dh.idXanhSm IS NULL AND dh.orderIdXanhSm IS NULL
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
          THEN 1 ELSE 0
        END AS isHdOverride
      ) ov
      CROSS APPLY (
        SELECT
          COALESCE(NULLIF(app.soTai, ''), m.dhSoHieu) AS targetSoTai,
          CASE WHEN ov.isHdOverride = 1 THEN CAST(0 AS DECIMAL(10, 4)) ELSE m.kmThucTe END AS targetKmThucTe,
          CASE WHEN ov.isHdOverride = 1 THEN CAST(0 AS FLOAT) ELSE m.giaDongHo END AS targetGiaDongHo,
          CASE WHEN ov.isHdOverride = 1 THEN CAST(0 AS DECIMAL(10, 4)) ELSE m.chenhLechKm END AS targetChenhLechKm,
          CASE WHEN ov.isHdOverride = 1 THEN CAST(NULL AS NVARCHAR(50)) ELSE m.chuoiChoPhep END AS targetChoPhep,
          CASE WHEN ov.isHdOverride = 1 THEN 0 WHEN m.chenhLechKm > m.nguongChoPhep THEN 1 ELSE 0 END AS targetVuot,
          CASE WHEN ov.isHdOverride = 1 THEN CAST(0 AS FLOAT) WHEN m.chenhLechKm > m.nguongChoPhep THEN m.giaDongHo ELSE ISNULL(app.giaApp, 0) END AS targetDttt
      ) v
      WHERE ISNULL(app.cuocDongHoId, -1) <> m.dhId
         OR ISNULL(app.soTai, N'') <> ISNULL(v.targetSoTai, N'')
         OR ISNULL(app.kmThucTe, -1) <> ISNULL(v.targetKmThucTe, -1)
         OR ABS(ISNULL(app.giaDongHo, -1) - ISNULL(v.targetGiaDongHo, -1)) > 0.01
         OR ISNULL(app.chenhLechKm, -1) <> ISNULL(v.targetChenhLechKm, -1)
         OR ISNULL(app.chenhLechChoPhep, N'') <> ISNULL(v.targetChoPhep, N'')
         OR ISNULL(app.isVuotNguongKm, -1) <> v.targetVuot
         OR ABS(ISNULL(app.doanhThuThucTe, -1) - ISNULL(v.targetDttt, -1)) > 0.01;

      -- 5. Đảm bảo cuốc App gán tay nếu trùng Hợp đồng hợp lệ cũng về 0 (chỉ ghi khi khác 0)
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
        SELECT TOP 1 h.id, h.isHuy, h.loaiHopDong, h.soTai, h.khuVuc
        FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
        WHERE h.cuocDongHoId = dh.id OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong)
        ORDER BY ISNULL(h.isHuy, 0) ASC, h.id DESC
      ) hd
      WHERE ${appShiftWhere}
        AND ISNULL(app.isManualMatch, 0) = 1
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
        );

      COMMIT TRAN;

      DROP TABLE IF EXISTS #FilteredApp;
      DROP TABLE IF EXISTS #FilteredDhApp;
      DROP TABLE IF EXISTS #MatchedAppPairs;
    `;

    const req = pool.request();
    req.input('currentUser', sql.NVarChar, currentUser || null);
    req.input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat || null);
    req.input('startWindow', sql.DateTime, startWindowDate);
    req.input('endWindow', sql.DateTime, endWindowDate);
    await req.query(syncSql);

    const countRes = await pool.request()
      .input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat || null)
      .input('startWindow', sql.DateTime, startWindowDate)
      .input('endWindow', sql.DateTime, endWindowDate)
      .query(`
      SELECT COUNT(*) AS cnt 
      FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK)
      WHERE cuocDongHoId IS NOT NULL AND ${appShiftWhereNoAlias}
    `);

    invalidateCheckerCache();
    return { matchedCount: countRes.recordset[0]?.cnt || 0 };
  } catch (error) {
    console.error('Lỗi khi đồng bộ cuốc xe App Khách Hàng với đồng hồ:', error);
    throw error;
  }
}
