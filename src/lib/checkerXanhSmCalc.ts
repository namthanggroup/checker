import type { VehicleScopeSql } from './autoMatchAllSources';
import sql from 'mssql';
import { invalidateCheckerCache } from './checkerCache';

/**
 * Đồng bộ và tham chiếu dữ liệu cuốc xe Xanh SM với Cuốc xe đồng hồ (Thô) theo cơ chế Atomic Diff-Update:
 * - Tính toán toàn bộ cặp khớp #MatchedPairs trên TempDB (NOLOCK, 0 khóa bảng thật).
 * - Chỉ mở Transaction cực ngắn ở cuối để giải phóng các liên kết cũ bị thay thế và cập nhật các dòng thực sự thay đổi giá trị.
 * - Tuyệt đối không bao giờ để lộ trạng thái trung gian cuocDongHoId = NULL / idXanhSm = NULL ra ngoài Transaction.
 */
export async function dongBoTatCaCuocXeXanhSm(
  pool: sql.ConnectionPool,
  ngayDoiSoat?: string,
  currentUser?: string,
  vehicleScope?: VehicleScopeSql | null
): Promise<{ matchedCount: number }> {
  try {
    let startWindow: string | null = null;
    let endWindow: string | null = null;
    if (ngayDoiSoat && /^\d{4}-\d{2}-\d{2}$/.test(ngayDoiSoat)) {
      startWindow = `${ngayDoiSoat} 05:00:00`;
      const nextDate = new Date(new Date(ngayDoiSoat).getTime() + 86400000).toISOString().slice(0, 10);
      endWindow = `${nextDate} 05:00:00`;
    }

    const hasShift = Boolean(ngayDoiSoat && /^\d{4}-\d{2}-\d{2}$/.test(ngayDoiSoat));
    const xsmNoAliasScope = vehicleScope?.hasScope ? vehicleScope.srcAlias('', 'driverVehiclePlate') : '';
    const dhShiftFilter = (hasShift ? `dh.caDoiSoat = @ngayDoiSoat` : `1=1`) + (vehicleScope?.hasScope ? ` AND ${vehicleScope.dhAlias}` : '');
    const xsmShiftFilter = (hasShift ? `caDoiSoat = @ngayDoiSoat` : `1=1`) + (xsmNoAliasScope ? ` AND ${xsmNoAliasScope}` : '');
    const xsmAliasShiftFilter = (hasShift ? `x.caDoiSoat = @ngayDoiSoat` : `1=1`) + (vehicleScope?.hasScope ? ` AND ${vehicleScope.srcAlias('x.', 'driverVehiclePlate')}` : '');
    const hShiftFilter = (hasShift ? `h.caDoiSoat = @ngayDoiSoat` : `1=1`) + (vehicleScope?.hasScope ? ` AND ${vehicleScope.hdAlias}` : '');

    // Giữ nguyên 100% các cuốc đã dò khớp của ca <= 2026-11-22
    const preserveExistingMatches = Boolean(hasShift && ngayDoiSoat && ngayDoiSoat <= '2026-11-22');

    const syncSql = `
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      -- Đảm bảo các cuốc Xanh SM đã gán tay (isManualMatch = 1, cuocDongHoId IS NOT NULL) luôn đồng bộ ngược sang duLieuCuocDongHo (chỉ ghi khi lệch)
      UPDATE dh
      SET
        dh.idXanhSm = xsm.id,
        dh.orderIdXanhSm = COALESCE(xsm.orderId, xsm.maCuocGsm),
        dh.loaiCuoc = N'Cuốc app Xanh SM',
        dh.maCuoc = COALESCE(xsm.orderId, xsm.maCuocGsm),
        dh.doanhThuThucTe = v.targetDttt
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
      INNER JOIN [checker-namthang].[dbo].[duLieuCuocXanhSm] xsm WITH (NOLOCK)
        ON xsm.cuocDongHoId = dh.id
      CROSS APPLY (
        SELECT CASE
          WHEN ISNULL(xsm.doanhThuThucTe, 0) > 0 THEN xsm.doanhThuThucTe
          WHEN ISNULL(xsm.isVuotNguongKm, 0) = 1 THEN dh.thanhTien
          ELSE ISNULL(xsm.totalFeeDisplay, ISNULL(xsm.giaGsm, dh.thanhTien))
        END AS targetDttt
      ) v
      WHERE ${dhShiftFilter}
        AND ISNULL(xsm.isManualMatch, 0) = 1
        AND ISNULL(xsm.isHuy, 0) = 0
        AND (
          ISNULL(dh.idXanhSm, -1) <> xsm.id
          OR ISNULL(dh.orderIdXanhSm, N'') <> ISNULL(COALESCE(xsm.orderId, xsm.maCuocGsm), N'')
          OR ISNULL(dh.loaiCuoc, N'') <> N'Cuốc app Xanh SM'
          OR ISNULL(dh.maCuoc, N'') <> ISNULL(COALESCE(xsm.orderId, xsm.maCuocGsm), N'')
          OR ABS(ISNULL(dh.doanhThuThucTe, -1) - ISNULL(v.targetDttt, -1)) > 0.01
        );

      DROP TABLE IF EXISTS #PlateMapXsm;
      DROP TABLE IF EXISTS #SoTaiMapXsm;
      DROP TABLE IF EXISTS #FilteredDh;
      DROP TABLE IF EXISTS #FilteredX;
      DROP TABLE IF EXISTS #RawPairs;
      DROP TABLE IF EXISTS #MatchedPairs;

      SELECT
        REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '') AS cleanPlate,
        MAX(REPLACE(LTRIM(RTRIM(soTai)), 'CM', '')) AS cleanSoTai
      INTO #PlateMapXsm
      FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
      WHERE bienKiemSoat IS NOT NULL AND LTRIM(RTRIM(bienKiemSoat)) <> ''
        AND soTai IS NOT NULL AND LTRIM(RTRIM(soTai)) <> ''
      GROUP BY REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '');
      CREATE UNIQUE CLUSTERED INDEX IX_PMX_P ON #PlateMapXsm(cleanPlate);

      SELECT
        REPLACE(LTRIM(RTRIM(soTai)), 'CM', '') AS cleanSoTai,
        MAX(REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '')) AS cleanPlate
      INTO #SoTaiMapXsm
      FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
      WHERE bienKiemSoat IS NOT NULL AND LTRIM(RTRIM(bienKiemSoat)) <> ''
        AND soTai IS NOT NULL AND LTRIM(RTRIM(soTai)) <> ''
      GROUP BY REPLACE(LTRIM(RTRIM(soTai)), 'CM', '');
      CREATE UNIQUE CLUSTERED INDEX IX_SMX_S ON #SoTaiMapXsm(cleanSoTai);

      -- Điền bổ sung soTai từ biển số cho các cuốc Xanh SM chưa có soTai (nếu có) trước khi lọc theo công ty
      IF ${hasShift ? `EXISTS (SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK) WHERE caDoiSoat = @ngayDoiSoat AND ISNULL(LTRIM(RTRIM(soTai)), '') = '')` : `1=0`}
      BEGIN
        UPDATE x
        SET x.soTai = pt.soTai
        FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
        INNER JOIN [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
          ON pt.bienKiemSoat IS NOT NULL AND pt.soTai IS NOT NULL
         AND REPLACE(REPLACE(REPLACE(pt.bienKiemSoat, '-', ''), '.', ''), ' ', '') = COALESCE(
               NULLIF(REPLACE(REPLACE(REPLACE(ISNULL(x.bienKiemSoat, ''), '-', ''), '.', ''), ' ', ''), ''),
               NULLIF(REPLACE(REPLACE(REPLACE(ISNULL(x.driverVehiclePlate, ''), '-', ''), '.', ''), ' ', ''), '')
             )
        WHERE x.caDoiSoat = @ngayDoiSoat
          AND ISNULL(LTRIM(RTRIM(x.soTai)), '') = '';
      END

      SELECT dh.id, dh.soHieu, dh.bienSo, dh.kmCoKhach, dh.thanhTien, dh.caDoiSoat,
             dh.batDau AS rawBatDau,
             dh.ketThuc AS rawKetThuc,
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
      INTO #FilteredDh
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
      LEFT JOIN #PlateMapXsm pm
        ON REPLACE(REPLACE(REPLACE(ISNULL(dh.bienSo, ''), '-', ''), '.', ''), ' ', '') <> ''
       AND pm.cleanPlate = REPLACE(REPLACE(REPLACE(ISNULL(dh.bienSo, ''), '-', ''), '.', ''), ' ', '')
      LEFT JOIN #SoTaiMapXsm sm
        ON REPLACE(LTRIM(RTRIM(ISNULL(dh.soHieu, ''))), 'CM', '') <> ''
       AND sm.cleanSoTai = REPLACE(LTRIM(RTRIM(ISNULL(dh.soHieu, ''))), 'CM', '')
      WHERE ISNULL(dh.isTruCuoc, 0) = 0
        AND ${dhShiftFilter}
        AND NOT EXISTS (
          SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] mx WITH (NOLOCK)
          WHERE mx.cuocDongHoId = dh.id AND (ISNULL(mx.isManualMatch, 0) = 1 ${preserveExistingMatches ? 'OR mx.cuocDongHoId IS NOT NULL' : ''})
        );

      CREATE NONCLUSTERED INDEX IX_TempDh_ST ON #FilteredDh(cleanSoTai, effKetThuc, effBatDau);
      CREATE NONCLUSTERED INDEX IX_TempDh_BS ON #FilteredDh(cleanBienSo, effKetThuc, effBatDau);

      SELECT x.id,
             COALESCE(x.orderId, x.maCuocGsm) AS orderId,
             COALESCE(x.distance, x.kmGsm) AS distance,
             x.totalFeeDisplay,
             x.giaGsm,
             x.soTai,
             x.driverVehiclePlate,
             x.bienKiemSoat,
             COALESCE(x.orderTime, x.thoiGianCuoc) AS orderTime,
             x.completedTime,
             x.caDoiSoat,
             CASE
               WHEN UPPER(LTRIM(RTRIM(ISNULL(x.status, 'COMPLETED')))) IN ('COMPLETED', N'HOÀN THÀNH', '') THEN 1
               ELSE 0
             END AS isCompletedStatus,
             COALESCE(
               NULLIF(REPLACE(LTRIM(RTRIM(ISNULL(x.soTai, ''))), 'CM', ''), ''),
               pm.cleanSoTai,
               ''
             ) AS cleanSoTai,
             COALESCE(
               NULLIF(REPLACE(REPLACE(REPLACE(ISNULL(x.bienKiemSoat, ''), '-', ''), '.', ''), ' ', ''), ''),
               NULLIF(REPLACE(REPLACE(REPLACE(ISNULL(x.driverVehiclePlate, ''), '-', ''), '.', ''), ' ', ''), ''),
               sm.cleanPlate,
               ''
             ) AS cleanBienSo
      INTO #FilteredX
      FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
      LEFT JOIN #PlateMapXsm pm
        ON pm.cleanPlate = COALESCE(
             NULLIF(REPLACE(REPLACE(REPLACE(ISNULL(x.bienKiemSoat, ''), '-', ''), '.', ''), ' ', ''), ''),
             NULLIF(REPLACE(REPLACE(REPLACE(ISNULL(x.driverVehiclePlate, ''), '-', ''), '.', ''), ' ', ''), '')
           )
      LEFT JOIN #SoTaiMapXsm sm
        ON REPLACE(LTRIM(RTRIM(ISNULL(x.soTai, ''))), 'CM', '') <> ''
       AND sm.cleanSoTai = REPLACE(LTRIM(RTRIM(ISNULL(x.soTai, ''))), 'CM', '')
      WHERE ISNULL(x.isManualMatch, 0) = 0
        ${preserveExistingMatches ? 'AND x.cuocDongHoId IS NULL' : ''}
        AND ISNULL(x.isHuy, 0) = 0
        AND ISNULL(x.status, '') NOT IN ('Cancelled', N'Hủy')
        AND (
          ISNULL(x.caDoiSoat, '') < '2026-11-30'
          OR (
            UPPER(LTRIM(RTRIM(ISNULL(x.status, 'COMPLETED')))) IN ('COMPLETED', N'HOÀN THÀNH', '')
            AND (
              ISNULL(x.distance, ISNULL(x.kmGsm, 0)) > 0
              OR ISNULL(x.totalFeeDisplay, ISNULL(x.giaGsm, 0)) > 0
            )
          )
          OR (
            ISNULL(x.caDoiSoat, '') >= '2026-12-10'
            AND UPPER(LTRIM(RTRIM(ISNULL(x.status, '')))) NOT IN ('SCHEDULED', 'RESERVED', 'CANCELLED', 'CANCELED', N'HỦY')
            AND ISNULL(x.distance, ISNULL(x.kmGsm, 0)) > 0
            AND ISNULL(x.totalFeeDisplay, ISNULL(x.giaGsm, 0)) > 0
          )
        )
        AND NOT (ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc IS NOT NULL AND x.caDoiSoat <> x.ngayGoc AND (@ngayDoiSoat IS NOT NULL AND x.ngayGoc = @ngayDoiSoat))
        AND ${xsmAliasShiftFilter};

      CREATE NONCLUSTERED INDEX IX_TempX_ST ON #FilteredX(cleanSoTai, completedTime, orderTime);
      CREATE NONCLUSTERED INDEX IX_TempX_BS ON #FilteredX(cleanBienSo, completedTime, orderTime);

      SELECT 
        p.id AS xanhSmId,
        p.orderId,
        CAST(ISNULL(p.distance, 0) AS DECIMAL(10, 4)) AS kmApp,
        ISNULL(p.totalFeeDisplay, ISNULL(p.giaGsm, 0)) AS totalFeeDisplay,
        p.giaGsm,
        p.dhId,
        p.soHieu AS dhSoHieu,
        CAST(ISNULL(p.kmCoKhach, 0) AS DECIMAL(10, 4)) AS kmThucTe,
        p.thanhTien AS giaDongHo,
        CAST(ABS(ISNULL(p.kmCoKhach, 0) - ISNULL(p.distance, 0)) AS DECIMAL(10, 4)) AS chenhLechKm,
        p.effBatDau,
        p.effKetThuc,
        p.orderTime,
        p.completedTime,
        p.bestDiffCompletedSec AS diffCompletedSec,
        p.bestDiffOrderSec AS diffOrderSec,
        CASE WHEN p.bestDiffCompletedSec IS NOT NULL AND p.bestDiffCompletedSec <= 900 THEN 1 ELSE 0 END AS condCompleted,
        CASE WHEN p.bestDiffOrderSec IS NOT NULL AND p.bestDiffOrderSec <= 900 THEN 1 ELSE 0 END AS condOrder
      INTO #RawPairs
      FROM (
        SELECT u.*,
          CASE
            WHEN u.diffCompEff IS NOT NULL AND u.diffCompRaw IS NOT NULL THEN (CASE WHEN u.diffCompEff <= u.diffCompRaw THEN u.diffCompEff ELSE u.diffCompRaw END)
            ELSE COALESCE(u.diffCompEff, u.diffCompRaw)
          END AS bestDiffCompletedSec,
          CASE
            WHEN u.diffOrdEff IS NOT NULL AND u.diffOrdRaw IS NOT NULL THEN (CASE WHEN u.diffOrdEff <= u.diffOrdRaw THEN u.diffOrdEff ELSE u.diffOrdRaw END)
            ELSE COALESCE(u.diffOrdEff, u.diffOrdRaw)
          END AS bestDiffOrderSec
        FROM (
          SELECT x.id, x.orderId, x.distance, x.totalFeeDisplay, x.giaGsm, x.orderTime, x.completedTime,
                 dh.id AS dhId, dh.soHieu, dh.kmCoKhach, dh.thanhTien, dh.effBatDau, dh.effKetThuc,
                 CASE WHEN x.completedTime IS NOT NULL AND dh.effKetThuc IS NOT NULL THEN ABS(DATEDIFF(SECOND, dh.effKetThuc, x.completedTime)) ELSE NULL END AS diffCompEff,
                 CASE WHEN x.completedTime IS NOT NULL AND dh.rawKetThuc IS NOT NULL THEN ABS(DATEDIFF(SECOND, dh.rawKetThuc, x.completedTime)) ELSE NULL END AS diffCompRaw,
                 CASE
                   WHEN x.orderTime IS NOT NULL AND dh.effBatDau IS NOT NULL
                        AND (
                          ISNULL(x.caDoiSoat, dh.caDoiSoat) <= '2026-11-20'
                          OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) < '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.effBatDau))
                          OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) >= '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.effBatDau) AND (dh.effKetThuc IS NULL OR dh.effKetThuc > x.orderTime))
                        )
                   THEN ABS(DATEDIFF(SECOND, dh.effBatDau, x.orderTime))
                   ELSE NULL
                 END AS diffOrdEff,
                 CASE
                   WHEN x.orderTime IS NOT NULL AND dh.rawBatDau IS NOT NULL
                        AND (
                          ISNULL(x.caDoiSoat, dh.caDoiSoat) <= '2026-11-20'
                          OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) < '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.rawBatDau))
                          OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) >= '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.rawBatDau) AND (dh.rawKetThuc IS NULL OR dh.rawKetThuc > x.orderTime))
                        )
                   THEN ABS(DATEDIFF(SECOND, dh.rawBatDau, x.orderTime))
                   ELSE NULL
                 END AS diffOrdRaw
          FROM #FilteredX x
          INNER JOIN #FilteredDh dh
            ON x.cleanSoTai <> '' AND x.cleanSoTai = dh.cleanSoTai
            AND (x.caDoiSoat IS NULL OR dh.caDoiSoat IS NULL OR x.caDoiSoat = dh.caDoiSoat)
            AND (
              ISNULL(x.caDoiSoat, dh.caDoiSoat) <= '2026-11-20'
              OR x.orderTime IS NULL
              OR (
                ISNULL(x.caDoiSoat, dh.caDoiSoat) < '2026-11-30'
                AND (
                  (dh.effBatDau IS NOT NULL AND x.orderTime <= DATEADD(SECOND, 120, dh.effBatDau))
                  OR (dh.rawBatDau IS NOT NULL AND x.orderTime <= DATEADD(SECOND, 120, dh.rawBatDau))
                )
              )
              OR (
                ISNULL(x.caDoiSoat, dh.caDoiSoat) >= '2026-11-30'
                AND (
                  (dh.effBatDau IS NOT NULL AND x.orderTime <= DATEADD(SECOND, 120, dh.effBatDau) AND (dh.effKetThuc IS NULL OR dh.effKetThuc > x.orderTime))
                  OR (dh.rawBatDau IS NOT NULL AND x.orderTime <= DATEADD(SECOND, 120, dh.rawBatDau) AND (dh.rawKetThuc IS NULL OR dh.rawKetThuc > x.orderTime))
                )
              )
              OR (
                ISNULL(x.caDoiSoat, dh.caDoiSoat) >= '2026-11-30'
                AND x.completedTime IS NOT NULL
                AND (
                  (dh.effBatDau IS NOT NULL AND dh.effBatDau >= DATEADD(MINUTE, -45, x.orderTime))
                  OR (dh.rawBatDau IS NOT NULL AND dh.rawBatDau >= DATEADD(MINUTE, -45, x.orderTime))
                )
                AND (
                  x.orderTime > x.completedTime
                  OR (
                    (
                      (dh.effKetThuc IS NOT NULL AND ABS(DATEDIFF(SECOND, dh.effKetThuc, x.completedTime)) <= 180)
                      OR (dh.rawKetThuc IS NOT NULL AND ABS(DATEDIFF(SECOND, dh.rawKetThuc, x.completedTime)) <= 180)
                    )
                    AND ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(x.distance, 0)) <= (
                      CASE
                        WHEN ISNULL(x.distance, 0) <= 5 THEN 0.5
                        WHEN ISNULL(x.distance, 0) < 20 THEN 1.0
                        ELSE ROUND(ISNULL(x.distance, 0) * 0.07, 2)
                      END
                    )
                  )
                )
              )
            )
            AND (
              (x.completedTime IS NOT NULL AND dh.effKetThuc IS NOT NULL AND ABS(DATEDIFF(SECOND, dh.effKetThuc, x.completedTime)) <= 900)
              OR (x.completedTime IS NOT NULL AND dh.rawKetThuc IS NOT NULL AND ABS(DATEDIFF(SECOND, dh.rawKetThuc, x.completedTime)) <= 900)
              OR (x.orderTime IS NOT NULL AND dh.effBatDau IS NOT NULL AND (ISNULL(x.caDoiSoat, dh.caDoiSoat) <= '2026-11-20' OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) < '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.effBatDau)) OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) >= '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.effBatDau) AND (dh.effKetThuc IS NULL OR dh.effKetThuc > x.orderTime))) AND ABS(DATEDIFF(SECOND, dh.effBatDau, x.orderTime)) <= 900)
              OR (x.orderTime IS NOT NULL AND dh.rawBatDau IS NOT NULL AND (ISNULL(x.caDoiSoat, dh.caDoiSoat) <= '2026-11-20' OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) < '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.rawBatDau)) OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) >= '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.rawBatDau) AND (dh.rawKetThuc IS NULL OR dh.rawKetThuc > x.orderTime))) AND ABS(DATEDIFF(SECOND, dh.rawBatDau, x.orderTime)) <= 900)
            )
            AND (
              ISNULL(x.caDoiSoat, dh.caDoiSoat) < '2026-12-10'
              OR x.isCompletedStatus = 1
              OR (
                ISNULL(dh.kmCoKhach, 0) > 0
                AND (
                  (dh.effKetThuc IS NOT NULL AND dh.effKetThuc > x.orderTime)
                  OR (dh.rawKetThuc IS NOT NULL AND dh.rawKetThuc > x.orderTime)
                )
                AND ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(x.distance, 0)) <= (
                  CASE
                    WHEN ISNULL(x.distance, 0) <= 5 THEN 2.0
                    WHEN ISNULL(x.distance, 0) < 20 THEN 4.5
                    ELSE ROUND(ISNULL(x.distance, 0) * 0.30, 2)
                  END
                )
              )
            )

          UNION ALL

          SELECT x.id, x.orderId, x.distance, x.totalFeeDisplay, x.giaGsm, x.orderTime, x.completedTime,
                 dh.id AS dhId, dh.soHieu, dh.kmCoKhach, dh.thanhTien, dh.effBatDau, dh.effKetThuc,
                 CASE WHEN x.completedTime IS NOT NULL AND dh.effKetThuc IS NOT NULL THEN ABS(DATEDIFF(SECOND, dh.effKetThuc, x.completedTime)) ELSE NULL END AS diffCompEff,
                 CASE WHEN x.completedTime IS NOT NULL AND dh.rawKetThuc IS NOT NULL THEN ABS(DATEDIFF(SECOND, dh.rawKetThuc, x.completedTime)) ELSE NULL END AS diffCompRaw,
                 CASE
                   WHEN x.orderTime IS NOT NULL AND dh.effBatDau IS NOT NULL
                        AND (
                          ISNULL(x.caDoiSoat, dh.caDoiSoat) <= '2026-11-20'
                          OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) < '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.effBatDau))
                          OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) >= '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.effBatDau) AND (dh.effKetThuc IS NULL OR dh.effKetThuc > x.orderTime))
                        )
                   THEN ABS(DATEDIFF(SECOND, dh.effBatDau, x.orderTime))
                   ELSE NULL
                 END AS diffOrdEff,
                 CASE
                   WHEN x.orderTime IS NOT NULL AND dh.rawBatDau IS NOT NULL
                        AND (
                          ISNULL(x.caDoiSoat, dh.caDoiSoat) <= '2026-11-20'
                          OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) < '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.rawBatDau))
                          OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) >= '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.rawBatDau) AND (dh.rawKetThuc IS NULL OR dh.rawKetThuc > x.orderTime))
                        )
                   THEN ABS(DATEDIFF(SECOND, dh.rawBatDau, x.orderTime))
                   ELSE NULL
                 END AS diffOrdRaw
          FROM #FilteredX x
          INNER JOIN #FilteredDh dh
            ON x.cleanBienSo IS NOT NULL AND x.cleanBienSo <> '' AND x.cleanBienSo = dh.cleanBienSo
            AND NOT (x.cleanSoTai <> '' AND x.cleanSoTai = dh.cleanSoTai)
            AND (x.caDoiSoat IS NULL OR dh.caDoiSoat IS NULL OR x.caDoiSoat = dh.caDoiSoat)
            AND (
              ISNULL(x.caDoiSoat, dh.caDoiSoat) <= '2026-11-20'
              OR x.orderTime IS NULL
              OR (
                ISNULL(x.caDoiSoat, dh.caDoiSoat) < '2026-11-30'
                AND (
                  (dh.effBatDau IS NOT NULL AND x.orderTime <= DATEADD(SECOND, 120, dh.effBatDau))
                  OR (dh.rawBatDau IS NOT NULL AND x.orderTime <= DATEADD(SECOND, 120, dh.rawBatDau))
                )
              )
              OR (
                ISNULL(x.caDoiSoat, dh.caDoiSoat) >= '2026-11-30'
                AND (
                  (dh.effBatDau IS NOT NULL AND x.orderTime <= DATEADD(SECOND, 120, dh.effBatDau) AND (dh.effKetThuc IS NULL OR dh.effKetThuc > x.orderTime))
                  OR (dh.rawBatDau IS NOT NULL AND x.orderTime <= DATEADD(SECOND, 120, dh.rawBatDau) AND (dh.rawKetThuc IS NULL OR dh.rawKetThuc > x.orderTime))
                )
              )
              OR (
                ISNULL(x.caDoiSoat, dh.caDoiSoat) >= '2026-11-30'
                AND x.completedTime IS NOT NULL
                AND (
                  (dh.effBatDau IS NOT NULL AND dh.effBatDau >= DATEADD(MINUTE, -45, x.orderTime))
                  OR (dh.rawBatDau IS NOT NULL AND dh.rawBatDau >= DATEADD(MINUTE, -45, x.orderTime))
                )
                AND (
                  x.orderTime > x.completedTime
                  OR (
                    (
                      (dh.effKetThuc IS NOT NULL AND ABS(DATEDIFF(SECOND, dh.effKetThuc, x.completedTime)) <= 180)
                      OR (dh.rawKetThuc IS NOT NULL AND ABS(DATEDIFF(SECOND, dh.rawKetThuc, x.completedTime)) <= 180)
                    )
                    AND ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(x.distance, 0)) <= (
                      CASE
                        WHEN ISNULL(x.distance, 0) <= 5 THEN 0.5
                        WHEN ISNULL(x.distance, 0) < 20 THEN 1.0
                        ELSE ROUND(ISNULL(x.distance, 0) * 0.07, 2)
                      END
                    )
                  )
                )
              )
            )
            AND (
              (x.completedTime IS NOT NULL AND dh.effKetThuc IS NOT NULL AND ABS(DATEDIFF(SECOND, dh.effKetThuc, x.completedTime)) <= 900)
              OR (x.completedTime IS NOT NULL AND dh.rawKetThuc IS NOT NULL AND ABS(DATEDIFF(SECOND, dh.rawKetThuc, x.completedTime)) <= 900)
              OR (x.orderTime IS NOT NULL AND dh.effBatDau IS NOT NULL AND (ISNULL(x.caDoiSoat, dh.caDoiSoat) <= '2026-11-20' OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) < '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.effBatDau)) OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) >= '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.effBatDau) AND (dh.effKetThuc IS NULL OR dh.effKetThuc > x.orderTime))) AND ABS(DATEDIFF(SECOND, dh.effBatDau, x.orderTime)) <= 900)
              OR (x.orderTime IS NOT NULL AND dh.rawBatDau IS NOT NULL AND (ISNULL(x.caDoiSoat, dh.caDoiSoat) <= '2026-11-20' OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) < '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.rawBatDau)) OR (ISNULL(x.caDoiSoat, dh.caDoiSoat) >= '2026-11-30' AND x.orderTime <= DATEADD(SECOND, 120, dh.rawBatDau) AND (dh.rawKetThuc IS NULL OR dh.rawKetThuc > x.orderTime))) AND ABS(DATEDIFF(SECOND, dh.rawBatDau, x.orderTime)) <= 900)
            )
            AND (
              ISNULL(x.caDoiSoat, dh.caDoiSoat) < '2026-12-10'
              OR x.isCompletedStatus = 1
              OR (
                ISNULL(dh.kmCoKhach, 0) > 0
                AND (
                  (dh.effKetThuc IS NOT NULL AND dh.effKetThuc > x.orderTime)
                  OR (dh.rawKetThuc IS NOT NULL AND dh.rawKetThuc > x.orderTime)
                )
                AND ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(x.distance, 0)) <= (
                  CASE
                    WHEN ISNULL(x.distance, 0) <= 5 THEN 2.0
                    WHEN ISNULL(x.distance, 0) < 20 THEN 4.5
                    ELSE ROUND(ISNULL(x.distance, 0) * 0.30, 2)
                  END
                )
              )
            )
        ) u
      ) p;

      DROP TABLE IF EXISTS #PlateMapXsm;
      DROP TABLE IF EXISTS #SoTaiMapXsm;

      CREATE TABLE #MatchedPairs (
        xanhSmId INT PRIMARY KEY,
        orderId NVARCHAR(100),
        kmApp DECIMAL(10, 4),
        totalFeeDisplay FLOAT,
        giaGsm FLOAT,
        dhId INT UNIQUE,
        dhSoHieu NVARCHAR(50),
        kmThucTe DECIMAL(10, 4),
        giaDongHo FLOAT,
        chenhLechKm DECIMAL(10, 4),
        nguongChoPhep DECIMAL(10, 4),
        chuoiChoPhep NVARCHAR(50)
      );

      -- BƯỚC 1 (Ưu tiên 1): Dò theo COMPLETED TIME với thời gian kết thúc thực tế (chênh lệch <= 15 phút)
      DECLARE @xPass INT = 1;
      WHILE @xPass <= 20
      BEGIN
        INSERT INTO #MatchedPairs (xanhSmId, orderId, kmApp, totalFeeDisplay, giaGsm, dhId, dhSoHieu, kmThucTe, giaDongHo, chenhLechKm, nguongChoPhep, chuoiChoPhep)
        SELECT 
          xanhSmId,
          orderId,
          kmApp,
          totalFeeDisplay,
          giaGsm,
          dhId,
          dhSoHieu,
          kmThucTe,
          giaDongHo,
          chenhLechKm,
          CASE 
            WHEN ISNULL(kmApp, 0) <= 5 THEN 0.5
            WHEN ISNULL(kmApp, 0) < 20 THEN 1.0
            ELSE ROUND(ISNULL(kmApp, 0) * 0.07, 2)
          END AS nguongChoPhep,
          CASE 
            WHEN ISNULL(kmApp, 0) <= 5 THEN N'0.5 km'
            WHEN ISNULL(kmApp, 0) < 20 THEN N'1 km'
            ELSE CAST(CAST(ROUND(ISNULL(kmApp, 0) * 0.07, 2) AS FLOAT) AS NVARCHAR(20)) + N' km (7%)'
          END AS chuoiChoPhep
        FROM (
          SELECT r.*,
            ROW_NUMBER() OVER (
              PARTITION BY r.xanhSmId 
              ORDER BY 
                r.diffCompletedSec ASC,
                ISNULL(r.diffOrderSec, 999999) ASC,
                r.chenhLechKm ASC,
                r.dhId ASC
            ) AS rnXanhToDh,
            ROW_NUMBER() OVER (
              PARTITION BY r.dhId 
              ORDER BY 
                r.diffCompletedSec ASC,
                ISNULL(r.diffOrderSec, 999999) ASC,
                r.chenhLechKm ASC,
                r.xanhSmId ASC
            ) AS rnDhToXanh
          FROM #RawPairs r
          WHERE r.condCompleted = 1
            AND NOT EXISTS (SELECT 1 FROM #MatchedPairs m WHERE m.xanhSmId = r.xanhSmId)
            AND NOT EXISTS (SELECT 1 FROM #MatchedPairs m WHERE m.dhId = r.dhId)
        ) ranked
        WHERE rnXanhToDh = 1 AND rnDhToXanh = 1;

        IF @@ROWCOUNT = 0 BREAK;
        SET @xPass = @xPass + 1;
      END

      -- BƯỚC 2 (Ưu tiên 2): Với các cuốc còn lại chưa gán, dò ORDER TIME với thời gian bắt đầu thực tế (chênh lệch <= 15 phút)
      SET @xPass = 1;
      WHILE @xPass <= 20
      BEGIN
        INSERT INTO #MatchedPairs (xanhSmId, orderId, kmApp, totalFeeDisplay, giaGsm, dhId, dhSoHieu, kmThucTe, giaDongHo, chenhLechKm, nguongChoPhep, chuoiChoPhep)
        SELECT 
          xanhSmId,
          orderId,
          kmApp,
          totalFeeDisplay,
          giaGsm,
          dhId,
          dhSoHieu,
          kmThucTe,
          giaDongHo,
          chenhLechKm,
          CASE 
            WHEN ISNULL(kmApp, 0) <= 5 THEN 0.5
            WHEN ISNULL(kmApp, 0) < 20 THEN 1.0
            ELSE ROUND(ISNULL(kmApp, 0) * 0.07, 2)
          END AS nguongChoPhep,
          CASE 
            WHEN ISNULL(kmApp, 0) <= 5 THEN N'0.5 km'
            WHEN ISNULL(kmApp, 0) < 20 THEN N'1 km'
            ELSE CAST(CAST(ROUND(ISNULL(kmApp, 0) * 0.07, 2) AS FLOAT) AS NVARCHAR(20)) + N' km (7%)'
          END AS chuoiChoPhep
        FROM (
          SELECT r.*,
            ROW_NUMBER() OVER (
              PARTITION BY r.xanhSmId 
              ORDER BY 
                ISNULL(r.diffCompletedSec, 999999) ASC,
                r.diffOrderSec ASC,
                r.chenhLechKm ASC,
                r.dhId ASC
            ) AS rnXanhToDh,
            ROW_NUMBER() OVER (
              PARTITION BY r.dhId 
              ORDER BY 
                ISNULL(r.diffCompletedSec, 999999) ASC,
                r.diffOrderSec ASC,
                r.chenhLechKm ASC,
                r.xanhSmId ASC
            ) AS rnDhToXanh
          FROM #RawPairs r
          WHERE r.condOrder = 1
            AND NOT EXISTS (SELECT 1 FROM #MatchedPairs m WHERE m.xanhSmId = r.xanhSmId)
            AND NOT EXISTS (SELECT 1 FROM #MatchedPairs m WHERE m.dhId = r.dhId)
        ) ranked
        WHERE rnXanhToDh = 1 AND rnDhToXanh = 1;

        IF @@ROWCOUNT = 0 BREAK;
        SET @xPass = @xPass + 1;
      END

      -- BƯỚC 3: CẬP NHẬT NGUYÊN TỬ (ATOMIC DIFF-UPDATE) TRONG 1 TRANSACTION NGẮN
      BEGIN TRAN;

      ${preserveExistingMatches ? '-- Giữ nguyên các cặp đã gán của ca <= 2026-11-22' : `
      -- 3.0a. Gỡ tag trùng Xanh SM trên Hợp đồng chỉ đối với các cuốc đồng hồ KHÔNG còn khớp Xanh SM nữa
      UPDATE h
      SET h.ghiChu = NULLIF(LTRIM(RTRIM(
        REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc xanh SM', N''), N'Huỷ do trùng cuốc xanh SM', N''), N'; Hủy do trùng cuốc xanh SM', N''), N'Hủy do trùng cuốc xanh SM', N'')
      )), N'')
      FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
      WHERE ${hShiftFilter}
        AND h.ghiChu LIKE N'%trùng cuốc xanh SM%'
        AND EXISTS (
          SELECT 1
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          WHERE ${dhShiftFilter}
            AND (h.cuocDongHoId = dh.id OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong))
            AND NOT EXISTS (SELECT 1 FROM #MatchedPairs m WHERE m.dhId = dh.id)
            AND NOT EXISTS (
              SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] xsm WITH (NOLOCK)
              WHERE xsm.cuocDongHoId = dh.id AND ISNULL(xsm.isManualMatch, 0) = 1
            )
        );

      -- 3.0b. Giải phóng cuốc đồng hồ tự động cũ mà nay KHÔNG còn nằm trong #MatchedPairs
      UPDATE dh
      SET 
        dh.idXanhSm = NULL,
        dh.orderIdXanhSm = NULL,
        dh.loaiCuoc = CASE 
          WHEN dh.idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
          WHEN dh.maHopDong IS NOT NULL THEN N'Cuốc hợp đồng' 
          WHEN dh.idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng'
          ELSE N'Cuốc lẻ' 
        END,
        dh.maCuoc = COALESCE(dh.maCuocVnpay, dh.maHopDong, dh.maCuocApp),
        dh.doanhThuThucTe = CASE 
          WHEN dh.idCuocVnpay IS NOT NULL OR dh.idCuocApp IS NOT NULL THEN dh.doanhThuThucTe
          WHEN dh.maHopDong IS NOT NULL THEN CASE 
            WHEN ISNULL(dh.kmVuot, 0) = 0 AND ISNULL(dh.tongTruyThu, 0) = 0 AND ISNULL(dh.giaHopDong, 0) > 0 AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 THEN dh.thanhTien
            ELSE ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0)
          END
          ELSE dh.thanhTien 
        END
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
      WHERE ${dhShiftFilter}
        AND (dh.idXanhSm IS NOT NULL OR dh.orderIdXanhSm IS NOT NULL OR dh.loaiCuoc = N'Cuốc app Xanh SM')
        AND NOT EXISTS (SELECT 1 FROM #MatchedPairs m WHERE m.dhId = dh.id)
        AND NOT EXISTS (
          SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] xsm WITH (NOLOCK)
          WHERE xsm.cuocDongHoId = dh.id AND ISNULL(xsm.isManualMatch, 0) = 1
        );

      -- 3.0c. Giải phóng cuốc Xanh SM tự động cũ mà nay KHÔNG còn nằm trong #MatchedPairs
      UPDATE x
      SET 
        x.cuocDongHoId = NULL,
        x.kmThucTe = NULL,
        x.giaDongHo = NULL,
        x.chenhLechKm = NULL,
        x.chenhLechChoPhep = NULL,
        x.isVuotNguongKm = 0,
        x.doanhThuThucTe = ISNULL(x.totalFeeDisplay, ISNULL(x.giaGsm, 0))
      FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
      WHERE x.cuocDongHoId IS NOT NULL
        AND ISNULL(x.isManualMatch, 0) = 0
        AND ${xsmAliasShiftFilter}
        AND NOT EXISTS (SELECT 1 FROM #MatchedPairs m WHERE m.xanhSmId = x.id);
      `}

      -- 3.1. Cập nhật duLieuCuocXanhSm (chỉ ghi những bản ghi thực sự thay đổi giá trị)
      UPDATE x
      SET 
        x.cuocDongHoId = m.dhId,
        x.soTai = v.targetSoTai,
        x.kmThucTe = m.kmThucTe,
        x.giaDongHo = m.giaDongHo,
        x.chenhLechKm = m.chenhLechKm,
        x.chenhLechChoPhep = m.chuoiChoPhep,
        x.isVuotNguongKm = v.targetVuot,
        x.doanhThuThucTe = v.targetDttt
      FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
      INNER JOIN #MatchedPairs m ON x.id = m.xanhSmId
      CROSS APPLY (
        SELECT
          COALESCE(NULLIF(x.soTai, ''), m.dhSoHieu) AS targetSoTai,
          CASE WHEN m.chenhLechKm > m.nguongChoPhep THEN 1 ELSE 0 END AS targetVuot,
          CASE WHEN m.chenhLechKm > m.nguongChoPhep THEN m.giaDongHo ELSE ISNULL(x.totalFeeDisplay, ISNULL(x.giaGsm, 0)) END AS targetDttt
      ) v
      WHERE ISNULL(x.cuocDongHoId, -1) <> m.dhId
         OR ISNULL(x.soTai, N'') <> ISNULL(v.targetSoTai, N'')
         OR ISNULL(x.kmThucTe, -1) <> ISNULL(m.kmThucTe, -1)
         OR ABS(ISNULL(x.giaDongHo, -1) - ISNULL(m.giaDongHo, -1)) > 0.01
         OR ISNULL(x.chenhLechKm, -1) <> ISNULL(m.chenhLechKm, -1)
         OR ISNULL(x.chenhLechChoPhep, N'') <> ISNULL(m.chuoiChoPhep, N'')
         OR ISNULL(x.isVuotNguongKm, -1) <> v.targetVuot
         OR ABS(ISNULL(x.doanhThuThucTe, -1) - ISNULL(v.targetDttt, -1)) > 0.01;

      -- 3.2. Cập nhật duLieuCuocDongHo (chỉ ghi những bản ghi thực sự thay đổi giá trị)
      UPDATE dh
      SET 
        dh.idXanhSm = m.xanhSmId,
        dh.orderIdXanhSm = m.orderId,
        dh.loaiCuoc = N'Cuốc app Xanh SM',
        dh.maCuoc = m.orderId,
        dh.doanhThuThucTe = v.targetDttt
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
      INNER JOIN #MatchedPairs m ON dh.id = m.dhId
      CROSS APPLY (
        SELECT CASE
          WHEN m.chenhLechKm > m.nguongChoPhep THEN dh.thanhTien
          ELSE ISNULL(m.totalFeeDisplay, ISNULL(m.giaGsm, dh.thanhTien))
        END AS targetDttt
      ) v
      WHERE ISNULL(dh.idXanhSm, -1) <> m.xanhSmId
         OR ISNULL(dh.orderIdXanhSm, N'') <> ISNULL(m.orderId, N'')
         OR ISNULL(dh.loaiCuoc, N'') <> N'Cuốc app Xanh SM'
         OR ISNULL(dh.maCuoc, N'') <> ISNULL(m.orderId, N'')
         OR ABS(ISNULL(dh.doanhThuThucTe, -1) - ISNULL(v.targetDttt, -1)) > 0.01;

      -- 3.3. Nếu cuốc đồng hồ có Hợp đồng gán trùng, gắn tag 'Huỷ do trùng cuốc xanh SM' (chỉ khi chưa có tag)
      UPDATE h
      SET h.ghiChu = CASE
        WHEN h.ghiChu IS NULL OR LTRIM(RTRIM(h.ghiChu)) = '' THEN N'Huỷ do trùng cuốc xanh SM'
        ELSE h.ghiChu + N'; Huỷ do trùng cuốc xanh SM'
      END
      FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
      WHERE ${hShiftFilter}
        AND ISNULL(h.isHuy, 0) = 0
        AND CHARINDEX(N'Huỷ do trùng cuốc xanh SM', ISNULL(h.ghiChu, N'')) = 0
        AND EXISTS (
          SELECT 1
          FROM #MatchedPairs m
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON dh.id = m.dhId
          WHERE h.cuocDongHoId = dh.id OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong)
        );

      COMMIT TRAN;

      DROP TABLE IF EXISTS #FilteredDh;
      DROP TABLE IF EXISTS #FilteredX;
      DROP TABLE IF EXISTS #RawPairs;
      DROP TABLE IF EXISTS #MatchedPairs;
    `;

    const req = pool.request();
    req.input('currentUser', sql.NVarChar, currentUser || null);
    req.input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat || null);
    req.input('startWindow', sql.VarChar(30), startWindow);
    req.input('endWindow', sql.VarChar(30), endWindow);
    await req.query(syncSql);

    const countRes = await pool.request()
      .input('currentUser', sql.NVarChar, currentUser || null)
      .input('ngayDoiSoat', sql.VarChar(20), ngayDoiSoat || null)
      .input('startWindow', sql.VarChar(30), startWindow)
      .input('endWindow', sql.VarChar(30), endWindow)
      .query(`
        SELECT COUNT(*) AS matchedCount 
        FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK)
        WHERE cuocDongHoId IS NOT NULL 
          AND ${xsmShiftFilter}
      `);

    invalidateCheckerCache();
    return { matchedCount: countRes.recordset[0]?.matchedCount || 0 };
  } catch (error) {
    console.error('Error in dongBoTatCaCuocXeXanhSm:', error);
    throw error;
  }
}
