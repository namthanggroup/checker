/**
 * Thuật toán ghép 1-1 chính xác theo GIÂY (DATEDIFF(SECOND)) + KM/Thành tiền giữa
 * Số liệu Cuốc Khách (soLieuCuocKhachChot) và Đồng Hồ Thô (duLieuCuocDongHo).
 *
 * Chỉ kích hoạt cho các ca kinh doanh từ 2026-12-18 trở đi để bảo toàn 100% số liệu
 * của ca hiện tại (2026-12-17) và toàn bộ các ca lịch sử đã chốt trước đó.
 */

export const CK_STRICT_SECOND_MATCH_FROM_CA = '2026-12-18';
export const CK_CROSS_SHIFT_END_MATCH_FROM_CA = '2026-12-19';

export function isStrictSecondCkMatchShift(ngayDoiSoat?: string | null): boolean {
  if (!ngayDoiSoat) return false;
  const clean = String(ngayDoiSoat).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(clean) && clean >= CK_STRICT_SECOND_MATCH_FROM_CA;
}

export function isCrossShiftEndMatchShift(ngayDoiSoat?: string | null): boolean {
  if (!ngayDoiSoat) return false;
  const clean = String(ngayDoiSoat).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(clean) && clean >= CK_CROSS_SHIFT_END_MATCH_FROM_CA;
}

export interface StrictCkDhExprCols {
  dhBatDau: string;
  dhKetThuc: string;
  dhThanhTien: string;
  dhKmCoKhach: string;
  ckBatDau: string;
  ckKetThuc: string;
  ckThanhTien: string;
  ckKmCoKhach: string;
}

export function buildStrictSecondDiffExprs(cols: StrictCkDhExprCols) {
  const diffStartSec = `CASE
    WHEN ${cols.dhBatDau} IS NOT NULL AND ${cols.ckBatDau} IS NOT NULL
         AND ${cols.ckBatDau} >= DATEADD(DAY, -7, ${cols.dhBatDau})
         AND ${cols.ckBatDau} <= DATEADD(DAY, 7, ${cols.dhBatDau})
    THEN ABS(DATEDIFF(SECOND, ${cols.dhBatDau}, ${cols.ckBatDau}))
    ELSE 999999
  END`;

  const diffEndSec = `CASE
    WHEN ${cols.dhKetThuc} IS NOT NULL AND ${cols.ckKetThuc} IS NOT NULL
         AND ${cols.ckKetThuc} >= DATEADD(DAY, -7, ${cols.dhKetThuc})
         AND ${cols.ckKetThuc} <= DATEADD(DAY, 7, ${cols.dhKetThuc})
    THEN ABS(DATEDIFF(SECOND, ${cols.dhKetThuc}, ${cols.ckKetThuc}))
    ELSE 999999
  END`;

  const kmPen = `CASE
    WHEN ABS(ISNULL(${cols.dhKmCoKhach}, 0) - ISNULL(${cols.ckKmCoKhach}, 0)) <= 0.15 THEN 0
    WHEN ABS(ISNULL(${cols.dhKmCoKhach}, 0) - ISNULL(${cols.ckKmCoKhach}, 0)) <= 0.5 THEN 1
    ELSE 2
  END`;

  const farePen = `CASE
    WHEN ABS(ISNULL(${cols.dhThanhTien}, 0) - ISNULL(${cols.ckThanhTien}, 0)) <= 1000 THEN 0
    ELSE 1
  END`;

  return { diffStartSec, diffEndSec, kmPen, farePen };
}

export function buildStrictSecondValidWhereSql(cols: StrictCkDhExprCols): string {
  const { diffStartSec, diffEndSec } = buildStrictSecondDiffExprs(cols);
  return `(
    (${diffStartSec}) <= 2700
    OR (${diffEndSec}) <= 1800
    OR (
      (${diffEndSec}) <= 5400
      AND (
        ABS(ISNULL(${cols.dhThanhTien}, 0) - ISNULL(${cols.ckThanhTien}, 0)) <= 1000
        OR ABS(ISNULL(${cols.dhKmCoKhach}, 0) - ISNULL(${cols.ckKmCoKhach}, 0)) <= 0.5
      )
    )
  )`;
}

export function buildStrictSecondPairScoreSql(cols: StrictCkDhExprCols): string {
  const { diffStartSec, diffEndSec, kmPen, farePen } = buildStrictSecondDiffExprs(cols);
  return `CASE
    WHEN (${diffStartSec}) <= 900 AND (${diffEndSec}) <= 900
      THEN CAST(1000000 AS BIGINT)
           + CAST((${diffStartSec}) + (${diffEndSec}) AS BIGINT) * 10
           + (${kmPen}) * 150
           + (${farePen}) * 100
    WHEN (${diffEndSec}) <= 300
      THEN CAST(2000000 AS BIGINT)
           + CAST((${diffEndSec}) AS BIGINT) * 10
           + (${kmPen}) * 300
           + (${farePen}) * 200
           + (CASE WHEN (${diffStartSec}) < 99999 THEN (${diffStartSec}) ELSE 99999 END)
    WHEN (${diffEndSec}) <= 900
      THEN CAST(3000000 AS BIGINT)
           + CAST((${diffEndSec}) AS BIGINT) * 10
           + (${kmPen}) * 500
           + (${farePen}) * 500
           + (CASE WHEN (${diffStartSec}) < 99999 THEN (${diffStartSec}) ELSE 99999 END)
    WHEN (${diffStartSec}) <= 900
      THEN CAST(4000000 AS BIGINT)
           + CAST((${diffStartSec}) AS BIGINT) * 10
           + (${kmPen}) * 500
           + (${farePen}) * 500
           + (CASE WHEN (${diffEndSec}) < 99999 THEN (${diffEndSec}) ELSE 99999 END)
    ELSE CAST(5000000 AS BIGINT)
         + CAST(CASE WHEN (${diffStartSec}) < (${diffEndSec}) THEN (${diffStartSec}) ELSE (${diffEndSec}) END AS BIGINT) * 10
         + (${kmPen}) * 1000
         + (${farePen}) * 1000
  END`;
}

export interface BuildStrict1To1SqlOptions {
  dhTable: string;
  ckTable: string;
  dhSoHieuCol: string;
  dhBksCol: string;
  ckSoHieuCol: string;
  ckBksCol: string;
  ckKeyCol: string;
  includeLanChot?: boolean;
  ngayDoiSoat?: string | null;
  caSqlExpr?: string;
  outputTempTable: string;
}

/**
 * Sinh khối T-SQL thực hiện ghép 1-1 nhiều vòng (greedy minimum-score matching)
 * giữa bảng tạm Đồng Hồ (dhTable) và bảng tạm Cuốc Khách (ckTable), xuất kết quả ra outputTempTable
 * với các cột: (dhId, ckKey, newThoiGianCho, newThucThu, newCkBatDau, newCkKetThuc, newLanChot).
 */
export function buildStrict1To1CkDhMatchSql(opts: BuildStrict1To1SqlOptions): string {
  const cols: StrictCkDhExprCols = {
    dhBatDau: 'dh.batDau',
    dhKetThuc: 'dh.ketThuc',
    dhThanhTien: 'dh.thanhTien',
    dhKmCoKhach: 'dh.kmCoKhach',
    ckBatDau: 'ck.batDau',
    ckKetThuc: 'ck.ketThuc',
    ckThanhTien: 'ck.thanhTien',
    ckKmCoKhach: 'ck.kmCoKhach',
  };
  const validWhere = buildStrictSecondValidWhereSql(cols);
  const scoreExpr = buildStrictSecondPairScoreSql(cols);
  const lanChotExpr = opts.includeLanChot ? 'ck.lanChot' : 'CAST(NULL AS INT)';

  let endJoinGateSql = '1=0';
  if (opts.ngayDoiSoat !== undefined) {
    endJoinGateSql = isCrossShiftEndMatchShift(opts.ngayDoiSoat) ? '1=1' : '1=0';
  } else if (opts.caSqlExpr) {
    endJoinGateSql = `(${opts.caSqlExpr} IS NOT NULL AND CONVERT(VARCHAR(10), ${opts.caSqlExpr}, 120) >= '${CK_CROSS_SHIFT_END_MATCH_FROM_CA}')`;
  }

  const timeJoinWindowSql = `(
          (ck.batDau >= DATEADD(HOUR, -3, dh.batDau) AND ck.batDau <= DATEADD(HOUR, 3, dh.batDau))
          OR (
            ${endJoinGateSql}
            AND dh.ketThuc IS NOT NULL AND ck.ketThuc IS NOT NULL
            AND ck.ketThuc >= DATEADD(HOUR, -3, dh.ketThuc) AND ck.ketThuc <= DATEADD(HOUR, 3, dh.ketThuc)
          )
        )`;

  return `
    DROP TABLE IF EXISTS #StrictCandCkDh;
    DROP TABLE IF EXISTS ${opts.outputTempTable};

    CREATE TABLE ${opts.outputTempTable} (
      dhId INT NOT NULL PRIMARY KEY,
      ckKey INT NOT NULL,
      newThoiGianCho FLOAT NULL,
      newThucThu FLOAT NULL,
      newCkBatDau DATETIME NULL,
      newCkKetThuc DATETIME NULL,
      newLanChot INT NULL
    );

    ;WITH RawCandPairs AS (
      SELECT
        dh.id AS dhId,
        ck.${opts.ckKeyCol} AS ckKey,
        ck.thoiGianCho,
        ck.thucThu,
        ck.batDau AS newCkBatDau,
        ck.ketThuc AS newCkKetThuc,
        ${lanChotExpr} AS newLanChot,
        (${scoreExpr}) AS pairScore
      FROM ${opts.dhTable} dh
      INNER JOIN ${opts.ckTable} ck
        ON dh.${opts.dhSoHieuCol} <> '' AND dh.${opts.dhSoHieuCol} = ck.${opts.ckSoHieuCol}
       AND ${timeJoinWindowSql}
      WHERE ${validWhere}
      UNION ALL
      SELECT
        dh.id AS dhId,
        ck.${opts.ckKeyCol} AS ckKey,
        ck.thoiGianCho,
        ck.thucThu,
        ck.batDau AS newCkBatDau,
        ck.ketThuc AS newCkKetThuc,
        ${lanChotExpr} AS newLanChot,
        (${scoreExpr}) AS pairScore
      FROM ${opts.dhTable} dh
      INNER JOIN ${opts.ckTable} ck
        ON dh.${opts.dhBksCol} <> '' AND dh.${opts.dhBksCol} = ck.${opts.ckBksCol}
       AND NOT (dh.${opts.dhSoHieuCol} <> '' AND dh.${opts.dhSoHieuCol} = ck.${opts.ckSoHieuCol})
       AND ${timeJoinWindowSql}
      WHERE ${validWhere}
    )
    SELECT dhId, ckKey, thoiGianCho, thucThu, newCkBatDau, newCkKetThuc, newLanChot, pairScore
    INTO #StrictCandCkDh
    FROM RawCandPairs;

    DECLARE @strictMatchPass INT = 0;
    WHILE @strictMatchPass < 5 AND EXISTS (SELECT 1 FROM #StrictCandCkDh)
    BEGIN
      SET @strictMatchPass = @strictMatchPass + 1;

      ;WITH RankedPairs AS (
        SELECT
          dhId, ckKey, thoiGianCho, thucThu, newCkBatDau, newCkKetThuc, newLanChot,
          ROW_NUMBER() OVER (PARTITION BY dhId ORDER BY pairScore ASC, ckKey ASC) AS rn_dh,
          ROW_NUMBER() OVER (PARTITION BY ckKey ORDER BY pairScore ASC, dhId ASC) AS rn_ck
        FROM #StrictCandCkDh
      )
      INSERT INTO ${opts.outputTempTable} (dhId, ckKey, newThoiGianCho, newThucThu, newCkBatDau, newCkKetThuc, newLanChot)
      SELECT dhId, ckKey, thoiGianCho, thucThu, newCkBatDau, newCkKetThuc, newLanChot
      FROM RankedPairs
      WHERE rn_dh = 1 AND rn_ck = 1;

      IF @@ROWCOUNT = 0 BREAK;

      DELETE c
      FROM #StrictCandCkDh c
      WHERE EXISTS (
        SELECT 1 FROM ${opts.outputTempTable} m
        WHERE m.dhId = c.dhId OR m.ckKey = c.ckKey
      );
    END

    DROP TABLE IF EXISTS #StrictCandCkDh;
  `;
}
