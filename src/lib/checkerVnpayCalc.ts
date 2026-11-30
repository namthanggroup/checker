import type { VehicleScopeSql } from './autoMatchAllSources';
import sql from 'mssql';
import { invalidateCheckerCache } from './checkerCache';

/**
 * Đồng bộ và tham chiếu dữ liệu Cuốc xe App VNPAY với Cuốc xe đồng hồ (Thô) theo cơ chế Atomic Diff-Update:
 * - Tính toán #MatchedVnpPairs hoàn toàn trong TempDB (NOLOCK, 0 khóa bảng thật).
 * - Cập nhật nguyên tử trong 1 Transaction ngắn, chỉ ghi những dòng thực sự thay đổi giá trị.
 */
export async function dongBoTatCaCuocXeVnpay(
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
    const vnpShiftWhere = (hasShift ? `vnp.caDoiSoat = @ngayDoiSoat` : `1=1`) + (vehicleScope?.hasScope ? ` AND ${vehicleScope.srcAlias('vnp.')}` : '');
    const vnpShiftWhereNoAlias = (hasShift ? `caDoiSoat = @ngayDoiSoat` : `1=1`) + (vehicleScope?.hasScope ? ` AND ${vehicleScope.srcNoAlias}` : '');
    const dhShiftWhere = (hasShift ? `dh.caDoiSoat = @ngayDoiSoat` : `1=1`) + (vehicleScope?.hasScope ? ` AND ${vehicleScope.dhAlias}` : '');
    const hShiftWhere = (hasShift ? `h.caDoiSoat = @ngayDoiSoat` : `1=1`) + (vehicleScope?.hasScope ? ` AND ${vehicleScope.hdAlias}` : '');

    // 0. Bổ sung Biển số xe & Khu vực CHỈ khi bản ghi đang thiếu
    await pool.request()
      .input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat || null)
      .input('startWindow', sql.DateTime, startWindowDate)
      .input('endWindow', sql.DateTime, endWindowDate)
      .query(`
        SET NOCOUNT ON;
        IF EXISTS (
          SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp WITH (NOLOCK)
          WHERE ${vnpShiftWhere}
            AND (NULLIF(LTRIM(RTRIM(vnp.bienKiemSoat)), '') IS NULL OR NULLIF(LTRIM(RTRIM(vnp.khuVuc)), '') IS NULL)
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

          UPDATE vnp
          SET 
            vnp.bienKiemSoat = COALESCE(pt.bienKiemSoat, NULLIF(vnp.bienKiemSoat, '')),
            vnp.khuVuc = COALESCE(ca_active.khuVuc, NULLIF(vnp.khuVuc, ''), 
              CASE 
                WHEN vnp.soTai LIKE 'CM%' THEN N'Cà Mau'
                WHEN vnp.soTai LIKE 'RG%' THEN N'Rạch Giá'
                WHEN vnp.soTai LIKE 'PQ%' THEN N'Phú Quốc'
                WHEN vnp.soTai LIKE 'AG%' THEN N'An Giang'
                WHEN vnp.soTai LIKE 'CT%' THEN N'Cần Thơ'
                WHEN vnp.soTai LIKE 'BL%' THEN N'Bạc Liêu'
                WHEN vnp.soTai LIKE 'VL%' THEN N'Vĩnh Long'
                WHEN vnp.soTai LIKE 'ST%' THEN N'Sóc Trăng'
                WHEN vnp.soTai LIKE 'HG%' THEN N'Hậu Giang'
                ELSE NULL
              END
            )
          FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp
          LEFT JOIN #PlateToSoTai pt
            ON (pt.soTai = vnp.soTai OR pt.soTai = REPLACE(vnp.soTai, 'CM', ''))
          OUTER APPLY (
            SELECT TOP 1 s.khuVuc
            FROM #ActiveShifts s
            WHERE (s.cleanPlate = pt.cleanPlate OR (s.soTai IS NOT NULL AND vnp.soTai IS NOT NULL AND (s.soTai = vnp.soTai OR s.soTai = REPLACE(vnp.soTai, 'CM', ''))))
              AND s.thoiGianLenCa <= COALESCE(vnp.thoiGianPhatSinh, vnp.thoiGianGiaoDich)
              AND s.thoiGianTraCa >= COALESCE(vnp.thoiGianPhatSinh, vnp.thoiGianGiaoDich)
            ORDER BY s.thoiGianLenCa DESC
          ) ca_active
          WHERE ${vnpShiftWhere}
            AND (NULLIF(LTRIM(RTRIM(vnp.bienKiemSoat)), '') IS NULL OR NULLIF(LTRIM(RTRIM(vnp.khuVuc)), '') IS NULL);

          DROP TABLE IF EXISTS #PlateToSoTai;
          DROP TABLE IF EXISTS #ActiveShifts;
        END
      `);

    // 1. Dò tìm #MatchedVnpPairs trong TempDB (NOLOCK) và cập nhật nguyên tử (Atomic Diff-Update)
    const syncSql = `
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      DROP TABLE IF EXISTS #PlateMapVnp;
      DROP TABLE IF EXISTS #SoTaiMapVnp;
      DROP TABLE IF EXISTS #FilteredVnp;
      DROP TABLE IF EXISTS #FilteredDhVnp;
      DROP TABLE IF EXISTS #MatchedVnpPairs;

      SELECT
        REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '') AS cleanPlate,
        MAX(REPLACE(LTRIM(RTRIM(soTai)), 'CM', '')) AS cleanSoTai
      INTO #PlateMapVnp
      FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
      WHERE bienKiemSoat IS NOT NULL AND LTRIM(RTRIM(bienKiemSoat)) <> ''
        AND soTai IS NOT NULL AND LTRIM(RTRIM(soTai)) <> ''
      GROUP BY REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '');
      CREATE UNIQUE CLUSTERED INDEX IX_PMV_P ON #PlateMapVnp(cleanPlate);

      SELECT
        REPLACE(LTRIM(RTRIM(soTai)), 'CM', '') AS cleanSoTai,
        MAX(REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '')) AS cleanPlate
      INTO #SoTaiMapVnp
      FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
      WHERE bienKiemSoat IS NOT NULL AND LTRIM(RTRIM(bienKiemSoat)) <> ''
        AND soTai IS NOT NULL AND LTRIM(RTRIM(soTai)) <> ''
      GROUP BY REPLACE(LTRIM(RTRIM(soTai)), 'CM', '');
      CREATE UNIQUE CLUSTERED INDEX IX_SMV_S ON #SoTaiMapVnp(cleanSoTai);

      SELECT vnp.id, vnp.idHeThong, vnp.maGiaoDich, vnp.kmVnpay, vnp.veViVnpay, vnp.doanhThuVnpay,
             vnp.soTai, vnp.bienKiemSoat, vnp.caDoiSoat, vnp.ngayGoc, vnp.isQua5h,
             COALESCE(vnp.thoiGianPhatSinh, vnp.thoiGianGiaoDich) AS effTime,
             vnp.thoiGianGiaoDich,
             COALESCE(
               NULLIF(REPLACE(LTRIM(RTRIM(ISNULL(vnp.soTai, ''))), 'CM', ''), ''),
               pm.cleanSoTai,
               ''
             ) AS cleanSoTai,
             COALESCE(
               NULLIF(REPLACE(REPLACE(REPLACE(ISNULL(vnp.bienKiemSoat, ''), '-', ''), '.', ''), ' ', ''), ''),
               sm.cleanPlate,
               ''
             ) AS cleanBienSo
      INTO #FilteredVnp
      FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp WITH (NOLOCK)
      LEFT JOIN #PlateMapVnp pm
        ON REPLACE(REPLACE(REPLACE(ISNULL(vnp.bienKiemSoat, ''), '-', ''), '.', ''), ' ', '') <> ''
       AND pm.cleanPlate = REPLACE(REPLACE(REPLACE(ISNULL(vnp.bienKiemSoat, ''), '-', ''), '.', ''), ' ', '')
      LEFT JOIN #SoTaiMapVnp sm
        ON REPLACE(LTRIM(RTRIM(ISNULL(vnp.soTai, ''))), 'CM', '') <> ''
       AND sm.cleanSoTai = REPLACE(LTRIM(RTRIM(ISNULL(vnp.soTai, ''))), 'CM', '')
      WHERE ISNULL(vnp.isManualMatch, 0) = 0
        AND ISNULL(vnp.isHuy, 0) = 0
        AND NOT (ISNULL(vnp.isQua5h, 0) = 1 AND vnp.ngayGoc IS NOT NULL AND vnp.caDoiSoat <> vnp.ngayGoc AND (@ngayDoiSoat IS NOT NULL AND vnp.ngayGoc = @ngayDoiSoat))
        AND ${vnpShiftWhere};

      CREATE NONCLUSTERED INDEX IX_Vnp_ST ON #FilteredVnp(cleanSoTai, effTime);
      CREATE NONCLUSTERED INDEX IX_Vnp_BS ON #FilteredVnp(cleanBienSo, effTime);

      SELECT dh.id, dh.soHieu, dh.bienSo, dh.kmCoKhach, dh.thanhTien, dh.caDoiSoat,
             dh.batDau, dh.ketThuc,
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
      INTO #FilteredDhVnp
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
      LEFT JOIN #PlateMapVnp pm
        ON REPLACE(REPLACE(REPLACE(ISNULL(dh.bienSo, ''), '-', ''), '.', ''), ' ', '') <> ''
       AND pm.cleanPlate = REPLACE(REPLACE(REPLACE(ISNULL(dh.bienSo, ''), '-', ''), '.', ''), ' ', '')
      LEFT JOIN #SoTaiMapVnp sm
        ON REPLACE(LTRIM(RTRIM(ISNULL(dh.soHieu, ''))), 'CM', '') <> ''
       AND sm.cleanSoTai = REPLACE(LTRIM(RTRIM(ISNULL(dh.soHieu, ''))), 'CM', '')
      WHERE ISNULL(dh.isTruCuoc, 0) = 0
        AND ${dhShiftWhere}
        AND NOT EXISTS (
          SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocVnpay] mv WITH (NOLOCK)
          WHERE mv.cuocDongHoId = dh.id AND ISNULL(mv.isManualMatch, 0) = 1
        );

      CREATE NONCLUSTERED INDEX IX_DhVnp_ST ON #FilteredDhVnp(cleanSoTai, effBatDau, effKetThuc);
      CREATE NONCLUSTERED INDEX IX_DhVnp_BS ON #FilteredDhVnp(cleanBienSo, effBatDau, effKetThuc);

      DROP TABLE IF EXISTS #PlateMapVnp;
      DROP TABLE IF EXISTS #SoTaiMapVnp;

      CREATE TABLE #MatchedVnpPairs (
        vnpId INT PRIMARY KEY,
        maCuocVnpay NVARCHAR(100),
        kmVnpay DECIMAL(10, 4),
        giaVnpay FLOAT,
        dhId INT UNIQUE,
        dhSoHieu NVARCHAR(50),
        kmThucTe DECIMAL(10, 4),
        giaDongHo FLOAT,
        chenhLechKm DECIMAL(10, 4),
        nguongChoPhep DECIMAL(10, 4),
        chuoiChoPhep NVARCHAR(50)
      );

      DECLARE @vnpPass INT = 1;
      WHILE @vnpPass <= 20
      BEGIN
        INSERT INTO #MatchedVnpPairs (vnpId, maCuocVnpay, kmVnpay, giaVnpay, dhId, dhSoHieu, kmThucTe, giaDongHo, chenhLechKm, nguongChoPhep, chuoiChoPhep)
        SELECT vnpId, maCuocVnpay, kmVnpay, giaVnpay, dhId, dhSoHieu, kmThucTe, giaDongHo, chenhLechKm, nguongChoPhep, chuoiChoPhep
        FROM (
          SELECT 
            vnp.id AS vnpId,
            COALESCE(vnp.idHeThong, vnp.maGiaoDich, CAST(vnp.id AS NVARCHAR(20))) AS maCuocVnpay,
            vnp.kmVnpay,
            COALESCE(vnp.veViVnpay, vnp.doanhThuVnpay, 0) AS giaVnpay,
            dh.id AS dhId,
            dh.soHieu AS dhSoHieu,
            dh.kmCoKhach AS kmThucTe,
            dh.thanhTien AS giaDongHo,
            CAST(ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(vnp.kmVnpay, 0)) AS DECIMAL(10, 4)) AS chenhLechKm,
            CASE 
              WHEN ISNULL(vnp.kmVnpay, 0) <= 5 THEN CAST(0.5 AS DECIMAL(10, 4))
              WHEN ISNULL(vnp.kmVnpay, 0) < 20 THEN CAST(1.0 AS DECIMAL(10, 4))
              ELSE CAST(ROUND(ISNULL(vnp.kmVnpay, 0) * 0.07, 2) AS DECIMAL(10, 4))
            END AS nguongChoPhep,
            CASE 
              WHEN ISNULL(vnp.kmVnpay, 0) <= 5 THEN N'0.5 km'
              WHEN ISNULL(vnp.kmVnpay, 0) < 20 THEN N'1 km'
              ELSE CAST(CAST(ROUND(ISNULL(vnp.kmVnpay, 0) * 0.07, 2) AS FLOAT) AS NVARCHAR(20)) + N' km (7%)'
            END AS chuoiChoPhep,
            ROW_NUMBER() OVER (
              PARTITION BY vnp.id 
              ORDER BY 
                CASE WHEN COALESCE(dh.effBatDau, dh.batDau) >= vnp.effTime OR dh.batDau >= vnp.effTime THEN 0 ELSE 1 END ASC,
                CASE
                  WHEN ABS(DATEDIFF(SECOND, dh.effBatDau, vnp.effTime)) <= ABS(DATEDIFF(SECOND, dh.batDau, vnp.effTime))
                    THEN ABS(DATEDIFF(SECOND, dh.effBatDau, vnp.effTime))
                  ELSE ABS(DATEDIFF(SECOND, dh.batDau, vnp.effTime))
                END ASC,
                ABS(dh.kmCoKhach - ISNULL(vnp.kmVnpay, 0)) ASC
            ) AS rnVnpToDh,
            ROW_NUMBER() OVER (
              PARTITION BY dh.id 
              ORDER BY 
                CASE WHEN COALESCE(dh.effBatDau, dh.batDau) >= vnp.effTime OR dh.batDau >= vnp.effTime THEN 0 ELSE 1 END ASC,
                CASE
                  WHEN ABS(DATEDIFF(SECOND, dh.effBatDau, vnp.effTime)) <= ABS(DATEDIFF(SECOND, dh.batDau, vnp.effTime))
                    THEN ABS(DATEDIFF(SECOND, dh.effBatDau, vnp.effTime))
                  ELSE ABS(DATEDIFF(SECOND, dh.batDau, vnp.effTime))
                END ASC,
                ABS(dh.kmCoKhach - ISNULL(vnp.kmVnpay, 0)) ASC
            ) AS rnDhToVnp
          FROM #FilteredVnp vnp
          INNER JOIN #FilteredDhVnp dh
            ON (
              (vnp.cleanBienSo <> '' AND vnp.cleanBienSo = dh.cleanBienSo)
              OR (vnp.cleanSoTai <> '' AND vnp.cleanSoTai = dh.cleanSoTai)
            )
            AND (
              (
                dh.effKetThuc > vnp.effTime
                AND dh.effBatDau >= DATEADD(minute, -5, vnp.effTime)
                AND dh.effBatDau <= DATEADD(minute, 75, vnp.effTime)
              )
              OR (
                dh.ketThuc > vnp.effTime
                AND dh.batDau >= DATEADD(minute, -5, vnp.effTime)
                AND dh.batDau <= DATEADD(minute, 75, vnp.effTime)
              )
              OR (
                vnp.thoiGianGiaoDich IS NOT NULL
                AND (
                  (dh.ketThuc IS NOT NULL AND ABS(DATEDIFF(SECOND, dh.ketThuc, vnp.thoiGianGiaoDich)) <= 900)
                  OR (dh.effKetThuc IS NOT NULL AND ABS(DATEDIFF(SECOND, dh.effKetThuc, vnp.thoiGianGiaoDich)) <= 900)
                )
              )
            )
          WHERE NOT EXISTS (SELECT 1 FROM #MatchedVnpPairs m WHERE m.vnpId = vnp.id)
            AND NOT EXISTS (SELECT 1 FROM #MatchedVnpPairs m WHERE m.dhId = dh.id)
        ) mp
        WHERE mp.rnVnpToDh = 1 AND mp.rnDhToVnp = 1;

        IF @@ROWCOUNT = 0 BREAK;
        SET @vnpPass = @vnpPass + 1;
      END

      BEGIN TRAN;

      -- 1. Gỡ tag trùng VNPAY trên Hợp đồng chỉ đối với các cuốc đồng hồ không còn khớp VNPAY
      UPDATE h
      SET h.ghiChu = NULLIF(LTRIM(RTRIM(
        REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc VNPAY', N''), N'Huỷ do trùng cuốc VNPAY', N''), N'; Hủy do trùng cuốc VNPAY', N''), N'Hủy do trùng cuốc VNPAY', N'')
      )), N'')
      FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
      WHERE ${hShiftWhere}
        AND h.ghiChu LIKE N'%trùng cuốc VNPAY%'
        AND EXISTS (
          SELECT 1
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          WHERE ${dhShiftWhere}
            AND (h.cuocDongHoId = dh.id OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong))
            AND NOT EXISTS (SELECT 1 FROM #MatchedVnpPairs m WHERE m.dhId = dh.id)
            AND NOT EXISTS (
              SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp WITH (NOLOCK)
              WHERE vnp.cuocDongHoId = dh.id AND ISNULL(vnp.isManualMatch, 0) = 1
            )
        );

      -- 2. Giải phóng cuốc đồng hồ tự động cũ nay không còn trong #MatchedVnpPairs
      UPDATE dh
      SET 
        dh.idCuocVnpay = NULL,
        dh.maCuocVnpay = NULL,
        dh.loaiCuoc = CASE 
          WHEN dh.idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
          WHEN dh.maHopDong IS NOT NULL THEN N'Cuốc hợp đồng' 
          WHEN dh.idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng'
          ELSE N'Cuốc lẻ' 
        END,
        dh.maCuoc = COALESCE(dh.orderIdXanhSm, dh.maHopDong, dh.maCuocApp),
        dh.doanhThuThucTe = CASE 
          WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocApp IS NOT NULL THEN dh.doanhThuThucTe
          WHEN dh.maHopDong IS NOT NULL THEN CASE 
            WHEN ISNULL(dh.kmVuot, 0) = 0 AND ISNULL(dh.tongTruyThu, 0) = 0 AND ISNULL(dh.giaHopDong, 0) > 0 AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 THEN dh.thanhTien
            ELSE ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0)
          END
          ELSE dh.thanhTien 
        END
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
      WHERE ${dhShiftWhere}
        AND (dh.idCuocVnpay IS NOT NULL OR dh.maCuocVnpay IS NOT NULL OR dh.loaiCuoc = N'Cuốc app VNPAY')
        AND NOT EXISTS (SELECT 1 FROM #MatchedVnpPairs m WHERE m.dhId = dh.id)
        AND NOT EXISTS (
          SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp WITH (NOLOCK)
          WHERE vnp.cuocDongHoId = dh.id AND ISNULL(vnp.isManualMatch, 0) = 1
        );

      -- 3. Giải phóng duLieuCuocVnpay tự động không nằm trong #MatchedVnpPairs (chỉ ghi khi đang khác mặc định)
      UPDATE vnp
      SET 
        vnp.cuocDongHoId = NULL,
        vnp.kmThucTe = NULL,
        vnp.giaDongHo = NULL,
        vnp.chenhLechKm = NULL,
        vnp.chenhLechChoPhep = NULL,
        vnp.isVuotNguongKm = 0,
        vnp.doanhThuThucTe = 0
      FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp
      WHERE ISNULL(vnp.isManualMatch, 0) = 0
        AND ${vnpShiftWhere}
        AND NOT EXISTS (SELECT 1 FROM #MatchedVnpPairs m WHERE m.vnpId = vnp.id)
        AND (
          vnp.cuocDongHoId IS NOT NULL
          OR vnp.kmThucTe IS NOT NULL
          OR vnp.giaDongHo IS NOT NULL
          OR vnp.chenhLechKm IS NOT NULL
          OR vnp.chenhLechChoPhep IS NOT NULL
          OR ISNULL(vnp.isVuotNguongKm, 0) <> 0
          OR ISNULL(vnp.doanhThuThucTe, 0) <> 0
        );

      UPDATE vnp
      SET vnp.doanhThuThucTe = 0
      FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp
      WHERE ${vnpShiftWhere}
        AND ISNULL(vnp.isQua5h, 0) = 1
        AND vnp.ngayGoc IS NOT NULL
        AND vnp.caDoiSoat <> vnp.ngayGoc
        AND (@ngayDoiSoat IS NOT NULL AND vnp.ngayGoc = @ngayDoiSoat)
        AND ISNULL(vnp.doanhThuThucTe, 0) <> 0;

      -- 4. Cập nhật duLieuCuocVnpay cho #MatchedVnpPairs (chỉ ghi những dòng thực sự thay đổi)
      UPDATE vnp
      SET 
        vnp.cuocDongHoId = m.dhId,
        vnp.soTai = v.targetSoTai,
        vnp.kmThucTe = m.kmThucTe,
        vnp.giaDongHo = m.giaDongHo,
        vnp.chenhLechKm = m.chenhLechKm,
        vnp.chenhLechChoPhep = m.chuoiChoPhep,
        vnp.isVuotNguongKm = v.targetVuot,
        vnp.doanhThuThucTe = v.targetDttt
      FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp
      INNER JOIN #MatchedVnpPairs m ON vnp.id = m.vnpId
      CROSS APPLY (
        SELECT
          COALESCE(NULLIF(vnp.soTai, ''), m.dhSoHieu) AS targetSoTai,
          CASE WHEN m.chenhLechKm > m.nguongChoPhep THEN 1 ELSE 0 END AS targetVuot,
          CASE 
            WHEN ISNULL(vnp.isQua5h, 0) = 1 AND vnp.ngayGoc IS NOT NULL AND vnp.caDoiSoat <> vnp.ngayGoc AND (@ngayDoiSoat IS NOT NULL AND vnp.ngayGoc = @ngayDoiSoat) THEN 0
            WHEN m.chenhLechKm > m.nguongChoPhep THEN m.giaDongHo 
            ELSE ISNULL(vnp.veViVnpay, ISNULL(vnp.doanhThuVnpay, 0)) 
          END AS targetDttt
      ) v
      WHERE ISNULL(vnp.isManualMatch, 0) = 0
        AND (
          ISNULL(vnp.cuocDongHoId, -1) <> m.dhId
          OR ISNULL(vnp.soTai, N'') <> ISNULL(v.targetSoTai, N'')
          OR ISNULL(vnp.kmThucTe, -1) <> ISNULL(m.kmThucTe, -1)
          OR ABS(ISNULL(vnp.giaDongHo, -1) - ISNULL(m.giaDongHo, -1)) > 0.01
          OR ISNULL(vnp.chenhLechKm, -1) <> ISNULL(m.chenhLechKm, -1)
          OR ISNULL(vnp.chenhLechChoPhep, N'') <> ISNULL(m.chuoiChoPhep, N'')
          OR ISNULL(vnp.isVuotNguongKm, -1) <> v.targetVuot
          OR ABS(ISNULL(vnp.doanhThuThucTe, -1) - ISNULL(v.targetDttt, -1)) > 0.01
        );

      -- 5. Cập nhật duLieuCuocDongHo cho #MatchedVnpPairs (chỉ ghi những dòng thực sự thay đổi)
      UPDATE dh
      SET 
        dh.idCuocVnpay = m.vnpId,
        dh.maCuocVnpay = m.maCuocVnpay,
        dh.loaiCuoc = v.targetLoaiCuoc,
        dh.maCuoc = v.targetMaCuoc,
        dh.doanhThuThucTe = v.targetDttt
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
      INNER JOIN #MatchedVnpPairs m ON dh.id = m.dhId
      CROSS APPLY (
        SELECT
          CASE WHEN dh.idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM' ELSE N'Cuốc app VNPAY' END AS targetLoaiCuoc,
          COALESCE(dh.orderIdXanhSm, m.maCuocVnpay) AS targetMaCuoc,
          CASE 
            WHEN dh.idXanhSm IS NOT NULL THEN dh.doanhThuThucTe
            WHEN m.chenhLechKm > m.nguongChoPhep THEN dh.thanhTien
            ELSE m.giaVnpay
          END AS targetDttt
      ) v
      WHERE ISNULL(dh.idCuocVnpay, -1) <> m.vnpId
         OR ISNULL(dh.maCuocVnpay, N'') <> ISNULL(m.maCuocVnpay, N'')
         OR ISNULL(dh.loaiCuoc, N'') <> v.targetLoaiCuoc
         OR ISNULL(dh.maCuoc, N'') <> ISNULL(v.targetMaCuoc, N'')
         OR ABS(ISNULL(dh.doanhThuThucTe, -1) - ISNULL(v.targetDttt, -1)) > 0.01;

      -- 6. Nếu cuốc đồng hồ có Hợp đồng gán trùng với VNPAY (và chưa trùng Xanh SM), gắn tag 'Huỷ do trùng cuốc VNPAY'
      UPDATE h
      SET h.ghiChu = CASE
        WHEN h.ghiChu IS NULL OR LTRIM(RTRIM(h.ghiChu)) = '' THEN N'Huỷ do trùng cuốc VNPAY'
        ELSE h.ghiChu + N'; Huỷ do trùng cuốc VNPAY'
      END
      FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
      WHERE ${hShiftWhere}
        AND ISNULL(h.isHuy, 0) = 0
        AND CHARINDEX(N'Huỷ do trùng cuốc VNPAY', ISNULL(h.ghiChu, N'')) = 0
        AND CHARINDEX(N'Huỷ do trùng cuốc xanh SM', ISNULL(h.ghiChu, N'')) = 0
        AND EXISTS (
          SELECT 1
          FROM #MatchedVnpPairs m
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON dh.id = m.dhId
          WHERE dh.idXanhSm IS NULL
            AND (h.cuocDongHoId = dh.id OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong))
        );

      COMMIT TRAN;

      DROP TABLE IF EXISTS #FilteredVnp;
      DROP TABLE IF EXISTS #FilteredDhVnp;
      DROP TABLE IF EXISTS #MatchedVnpPairs;
    `;

    const req = pool.request();
    req.input('currentUser', sql.NVarChar, currentUser || 'Admin');
    req.input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat || null);
    req.input('startWindow', sql.DateTime, startWindowDate);
    req.input('endWindow', sql.DateTime, endWindowDate);
    await req.query(syncSql);

    const checkRes = await pool.request()
      .input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat || null)
      .input('startWindow', sql.DateTime, startWindowDate)
      .input('endWindow', sql.DateTime, endWindowDate)
      .query(`
      SELECT COUNT(*) AS matchedCount 
      FROM [checker-namthang].[dbo].[duLieuCuocVnpay] WITH (NOLOCK)
      WHERE cuocDongHoId IS NOT NULL AND ${vnpShiftWhereNoAlias};
    `);

    const matchedCount = checkRes.recordset[0]?.matchedCount || 0;
    invalidateCheckerCache();
    return { matchedCount };
  } catch (error) {
    console.error('[checkerVnpayCalc] Lỗi đồng bộ Cuốc xe VNPAY:', error);
    throw error;
  }
}
