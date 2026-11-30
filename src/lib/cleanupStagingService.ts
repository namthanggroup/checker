import sql from 'mssql';
import { invalidateCheckerCache } from './checkerCache';

export interface CleanupStagingOptions {
  specificDate?: string | null; // 'YYYY-MM-DD'
  olderThanDays?: number; // mặc định = 1 (tức là ngày hôm qua trở về trước, qua 00h)
  congTyId?: number | null; // Cô lập dữ liệu theo công ty của user đang đăng nhập
}

export interface CleanupStagingResult {
  success: boolean;
  message: string;
  datesCleaned: string[];
  totalDeleted: {
    cuocDongHo: number;
    xanhSm: number;
    hopDong: number;
    cuocApp: number;
    vnpay: number;
    danhSachLenCa: number;
    soLieuChot?: number;
    traTruocTraSau?: number;
    ketQuaDoiSoat?: number;
  };
  preservedRollovers: number;
  error?: string;
}

/**
 * Xây dựng điều kiện SQL lọc dữ liệu theo công ty (congTyId) cho từng bảng staging
 */
export function buildCompanyStagingCondition(
  congTyId: number | null | undefined,
  options: {
    vehicleCol?: string;
    plateCol?: string;
    regionCol?: string;
    companyNameCol?: string;
  }
): string {
  if (!congTyId) return '1 = 1';

  const v = options.vehicleCol;
  const k = options.regionCol;
  const c = options.companyNameCol;

  let vCond = '';
  const fallbackParts: string[] = [];

  if (congTyId === 6) {
    // Công ty cổ phần Nam Thắng Phú Quốc
    if (v) vCond = `(${v} LIKE 'PQ%')`;
    if (k) fallbackParts.push(`(${k} LIKE N'%Phú Quốc%')`);
    if (c) fallbackParts.push(`(${c} LIKE N'%Phú Quốc%')`);
  } else if (congTyId === 1) {
    // CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ (Bãi xe An Giang)
    if (v) vCond = `(${v} LIKE 'AG%')`;
    if (k) fallbackParts.push(`(${k} LIKE N'%An Giang%')`);
    if (c) {
      fallbackParts.push(`(${c} LIKE N'CN_%' OR ${c} LIKE N'CN-%' OR ${c} LIKE N'CHI NHÁNH%' OR ${c} LIKE N'%An Giang%')`);
    }
  } else if (congTyId === 2) {
    // CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ (Bãi xe Rạch Giá)
    if (v) vCond = `(${v} LIKE 'RG%' OR ${v} LIKE 'KG%' OR ${v} LIKE 'TH%')`;
    if (k) fallbackParts.push(`(${k} LIKE N'%Rạch Giá%' OR ${k} LIKE N'%Kiên Giang%' OR ${k} LIKE N'%Hà Tiên%')`);
    if (c) {
      fallbackParts.push(`(${c} LIKE N'%Rạch Giá%' AND ${c} NOT LIKE N'CN_%' AND ${c} NOT LIKE N'CN-%' AND ${c} NOT LIKE N'CHI NHÁNH%')`);
    }
  } else if (congTyId === 5) {
    // Công ty cổ phần Bảo Gia Cà Mau
    if (v) vCond = `(${v} LIKE 'CM%')`;
    if (k) fallbackParts.push(`(${k} LIKE N'%Cà Mau%')`);
    if (c) fallbackParts.push(`(${c} LIKE N'%Cà Mau%')`);
  } else if (congTyId === 4) {
    // Công ty cổ phần Nam Thắng Bạc Liêu (Bạc Liêu, Sóc Trăng, Hậu Giang)
    if (v) vCond = `(${v} LIKE 'BL%' OR ${v} LIKE 'ST%' OR ${v} LIKE 'HG%')`;
    if (k) fallbackParts.push(`(${k} LIKE N'%Bạc Liêu%' OR ${k} LIKE N'%Sóc Trăng%' OR ${k} LIKE N'%Hậu Giang%')`);
    if (c) fallbackParts.push(`(${c} LIKE N'%Bạc Liêu%')`);
  } else if (congTyId === 3) {
    // Công ty cổ phần Nam Thắng Vĩnh Long (Vĩnh Long, Cần Thơ)
    if (v) vCond = `(${v} LIKE 'VL%' OR ${v} LIKE 'CT%')`;
    if (k) fallbackParts.push(`(${k} LIKE N'%Vĩnh Long%' OR ${k} LIKE N'%Cần Thơ%')`);
    if (c) fallbackParts.push(`(${c} LIKE N'%Vĩnh Long%')`);
  }

  if (v && vCond) {
    if (fallbackParts.length > 0) {
      // Nếu bản ghi đã có Số tài/Số hiệu thì phân định độc quyền 100% theo đầu mã Số tài;
      // chỉ khi Số tài trống/NULL mới xét theo Khu vực / Tên công ty để không bao giờ xóa nhầm xe của công ty khác chạy liên tỉnh
      return `(${vCond} OR (NULLIF(LTRIM(RTRIM(${v})), '') IS NULL AND (${fallbackParts.join(' OR ')})))`;
    }
    return vCond;
  }

  return fallbackParts.length > 0 ? `(${fallbackParts.join(' OR ')})` : '1 = 0';
}

/**
 * Tìm tất cả các ngày cũ (< hôm nay) có dữ liệu staging có thể xóa của công ty hiện tại trong [checker-namthang]
 */
export async function getEligibleCleanupDates(
  pool: sql.ConnectionPool,
  congTyId?: number | null
): Promise<{
  ngayChot: string;
  thoiGianChot: string;
  nguoiChot: string;
  hasDataChecker: boolean;
  stagingCount: number;
}[]> {
  const condDh = buildCompanyStagingCondition(congTyId, { vehicleCol: 'dh.soHieu', plateCol: 'dh.bienSo' });
  const condXsm = buildCompanyStagingCondition(congTyId, { vehicleCol: 'xsm.soTai', plateCol: 'xsm.bienKiemSoat', regionCol: 'xsm.khuVuc' });
  const condHd = buildCompanyStagingCondition(congTyId, { vehicleCol: 'hd.soTai', plateCol: 'hd.bienKiemSoat', regionCol: 'hd.khuVuc' });
  const condApp = buildCompanyStagingCondition(congTyId, { vehicleCol: 'app.soTai', plateCol: 'app.bienKiemSoat', regionCol: 'app.khuVuc' });
  const condVnp = buildCompanyStagingCondition(congTyId, { vehicleCol: 'vnp.soTai', plateCol: 'vnp.bienKiemSoat', regionCol: 'vnp.khuVuc' });
  const condSl = buildCompanyStagingCondition(congTyId, { vehicleCol: 'sl.soHieu', plateCol: 'sl.bienKiemSoat' });
  const condTt = buildCompanyStagingCondition(congTyId, { vehicleCol: 'tt.soTai', plateCol: 'tt.bienKiemSoat', regionCol: 'tt.khuVuc' });
  const condKq = buildCompanyStagingCondition(congTyId, { vehicleCol: 'kq.soTai', plateCol: 'kq.bienKiemSoat', companyNameCol: 'kq.congTy' });
  const condDc = buildCompanyStagingCondition(congTyId, { vehicleCol: 'dc.soTai', plateCol: 'dc.bienKiemSoat', companyNameCol: 'dc.congTy' });

  const req = pool.request();
  const query = `
    WITH AllStagingDates AS (
      SELECT DISTINCT caDoiSoat AS ngayStr FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) WHERE caDoiSoat IS NOT NULL AND ${condDh}
      UNION
      SELECT DISTINCT caDoiSoat AS ngayStr FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] xsm WITH (NOLOCK) WHERE caDoiSoat IS NOT NULL AND ISNULL(xsm.isQua5h, 0) = 0 AND ${condXsm}
      UNION
      SELECT DISTINCT caDoiSoat AS ngayStr FROM [checker-namthang].[dbo].[duLieuHopDongTour] hd WITH (NOLOCK) WHERE caDoiSoat IS NOT NULL AND ISNULL(hd.isQua5h, 0) = 0 AND ${condHd}
      UNION
      SELECT DISTINCT caDoiSoat AS ngayStr FROM [checker-namthang].[dbo].[duLieuCuocApp] app WITH (NOLOCK) WHERE caDoiSoat IS NOT NULL AND ISNULL(app.isQua5h, 0) = 0 AND ${condApp}
      UNION
      SELECT DISTINCT caDoiSoat AS ngayStr FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp WITH (NOLOCK) WHERE caDoiSoat IS NOT NULL AND ISNULL(vnp.isQua5h, 0) = 0 AND ${condVnp}
      UNION
      SELECT DISTINCT CONVERT(VARCHAR(10), sl.ngayDoiSoat, 120) AS ngayStr FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] sl WITH (NOLOCK) WHERE sl.ngayDoiSoat IS NOT NULL AND ${condSl}
      UNION
      SELECT DISTINCT caDoiSoat AS ngayStr FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau] tt WITH (NOLOCK) WHERE caDoiSoat IS NOT NULL AND ${condTt}
      UNION
      SELECT DISTINCT CONVERT(VARCHAR(10), kq.ngayDoiSoat, 120) AS ngayStr FROM [checker-namthang].[dbo].[ketQuaDoiSoatCuocKhach] kq WITH (NOLOCK) WHERE kq.ngayDoiSoat IS NOT NULL AND ${condKq}
    ),
    DateCounts AS (
      SELECT 
        d.ngayStr AS ngayChot,
        (
          SELECT TOP 1 ls.thoiGianChot 
          FROM [checker-namthang].[dbo].[lichSuChotDoanhThu] ls WITH (NOLOCK)
          WHERE CONVERT(VARCHAR(10), ls.ngayChot, 120) = d.ngayStr
          ORDER BY ls.thoiGianChot DESC
        ) AS thoiGianChot,
        (
          SELECT TOP 1 ls.nguoiChot 
          FROM [checker-namthang].[dbo].[lichSuChotDoanhThu] ls WITH (NOLOCK)
          WHERE CONVERT(VARCHAR(10), ls.ngayChot, 120) = d.ngayStr
          ORDER BY ls.thoiGianChot DESC
        ) AS nguoiChot,
        CASE WHEN EXISTS (
          SELECT 1 FROM [data-checker].[dbo].[duLieuDoanhThu] dc WITH (NOLOCK)
          WHERE CONVERT(VARCHAR(10), dc.thoiGianTao, 120) = d.ngayStr AND ${condDc}
        ) THEN 1 ELSE 0 END AS hasDataChecker,
        (
          SELECT COUNT(*) FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          WHERE dh.caDoiSoat = d.ngayStr AND ${condDh}
        ) +
        (
          SELECT COUNT(*) FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] xsm WITH (NOLOCK)
          WHERE xsm.caDoiSoat = d.ngayStr AND ISNULL(xsm.isQua5h, 0) = 0 AND ${condXsm}
        ) +
        (
          SELECT COUNT(*) FROM [checker-namthang].[dbo].[duLieuHopDongTour] hd WITH (NOLOCK)
          WHERE hd.caDoiSoat = d.ngayStr AND ISNULL(hd.isQua5h, 0) = 0 AND ${condHd}
        ) +
        (
          SELECT COUNT(*) FROM [checker-namthang].[dbo].[duLieuCuocApp] app WITH (NOLOCK)
          WHERE app.caDoiSoat = d.ngayStr AND ISNULL(app.isQua5h, 0) = 0 AND ${condApp}
        ) +
        (
          SELECT COUNT(*) FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp WITH (NOLOCK)
          WHERE vnp.caDoiSoat = d.ngayStr AND ISNULL(vnp.isQua5h, 0) = 0 AND ${condVnp}
        ) +
        (
          SELECT COUNT(*) FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] sl WITH (NOLOCK)
          WHERE CONVERT(VARCHAR(10), sl.ngayDoiSoat, 120) = d.ngayStr AND ${condSl}
        ) +
        (
          SELECT COUNT(*) FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau] tt WITH (NOLOCK)
          WHERE tt.caDoiSoat = d.ngayStr AND ${condTt}
        ) +
        (
          SELECT COUNT(*) FROM [checker-namthang].[dbo].[ketQuaDoiSoatCuocKhach] kq WITH (NOLOCK)
          WHERE CONVERT(VARCHAR(10), kq.ngayDoiSoat, 120) = d.ngayStr AND ${condKq}
        ) AS stagingCount
      FROM AllStagingDates d
      WHERE TRY_CAST(d.ngayStr AS DATE) IS NOT NULL
        AND TRY_CAST(d.ngayStr AS DATE) < CAST(GETDATE() AS DATE)
    )
    SELECT *
    FROM DateCounts
    WHERE stagingCount > 0
    ORDER BY ngayChot DESC;
  `;

  const res = await req.query(query);
  return (res.recordset || []).map((r: any) => ({
    ngayChot: r.ngayChot,
    thoiGianChot: r.thoiGianChot ? new Date(r.thoiGianChot).toISOString() : '',
    nguoiChot: r.nguoiChot || '',
    hasDataChecker: Boolean(r.hasDataChecker),
    stagingCount: Number(r.stagingCount || 0),
  }));
}

/**
 * Dọn dẹp dữ liệu lưu tạm ở [checker-namthang] theo đúng công ty của user đang đăng nhập.
 * ĐẶC BIỆT:
 * - Công ty nào chỉ được dọn dẹp dữ liệu của công ty đó.
 * - Xóa 100% cuốc đồng hồ thô, danh sách lên ca, số liệu cuốc khách chốt, trả trước/trả sau, kết quả đối soát của công ty đó trong ca.
 * - BẢO VỆ TUYỆT ĐỐI các cuốc Hợp đồng, Xanh SM, App khách hàng, VNPAY đã chuyển sang ca khác (isQua5h = 1 hoặc caDoiSoat > ngày dọn dẹp).
 */
export async function cleanupStagingData(
  pool: sql.ConnectionPool,
  options: CleanupStagingOptions = {}
): Promise<CleanupStagingResult> {
  const totalDeleted = {
    cuocDongHo: 0,
    xanhSm: 0,
    hopDong: 0,
    cuocApp: 0,
    vnpay: 0,
    danhSachLenCa: 0,
    soLieuChot: 0,
    traTruocTraSau: 0,
    ketQuaDoiSoat: 0,
  };
  let preservedRollovers = 0;
  const datesCleaned: string[] = [];
  const congTyId = options.congTyId ?? null;

  try {
    await autoPruneOlderThan5Days(pool, true).catch(() => {});
    let targetDates: string[] = [];

    if (options.specificDate) {
      const spDate = options.specificDate.trim();
      const chkReq = pool.request();
      chkReq.input('targetDate', sql.Date, spDate);
      const chkRes = await chkReq.query(`
        SELECT CASE WHEN @targetDate < CAST(GETDATE() AS DATE) THEN 1 ELSE 0 END AS isPastMidnight
      `);
      const row = chkRes.recordset[0] || {};
      if (!row.isPastMidnight) {
        return {
          success: false,
          message: `Không thể dọn dẹp ngày hôm nay (${spDate}) vì ca làm việc đang diễn ra. Chỉ dọn dẹp các ca ngày cũ (sau 00h)!`,
          datesCleaned: [],
          totalDeleted,
          preservedRollovers: 0,
        };
      }
      targetDates = [spDate];
    } else {
      const eligible = await getEligibleCleanupDates(pool, congTyId);
      targetDates = eligible.filter(e => e.stagingCount > 0).map(e => e.ngayChot);
    }

    if (targetDates.length === 0) {
      return {
        success: true,
        message: 'Không có dữ liệu import tạm nào của công ty cần dọn dẹp (tất cả các ngày cũ đã được giải phóng sạch sẽ).',
        datesCleaned: [],
        totalDeleted,
        preservedRollovers: 0,
      };
    }

    const condDh = buildCompanyStagingCondition(congTyId, { vehicleCol: 'soHieu', plateCol: 'bienSo' });
    const condXsm = buildCompanyStagingCondition(congTyId, { vehicleCol: 'soTai', plateCol: 'bienKiemSoat', regionCol: 'khuVuc' });
    const condHd = buildCompanyStagingCondition(congTyId, { vehicleCol: 'soTai', plateCol: 'bienKiemSoat', regionCol: 'khuVuc' });
    const condApp = buildCompanyStagingCondition(congTyId, { vehicleCol: 'soTai', plateCol: 'bienKiemSoat', regionCol: 'khuVuc' });
    const condVnp = buildCompanyStagingCondition(congTyId, { vehicleCol: 'soTai', plateCol: 'bienKiemSoat', regionCol: 'khuVuc' });
    const condLc = buildCompanyStagingCondition(congTyId, { vehicleCol: 'soTai', plateCol: 'bienKiemSoat', regionCol: 'khuVuc' });
    const condSl = buildCompanyStagingCondition(congTyId, { vehicleCol: 'soHieu', plateCol: 'bienKiemSoat' });
    const condTt = buildCompanyStagingCondition(congTyId, { vehicleCol: 'soTai', plateCol: 'bienKiemSoat', regionCol: 'khuVuc' });
    const condKq = buildCompanyStagingCondition(congTyId, { vehicleCol: 'soTai', plateCol: 'bienKiemSoat', companyNameCol: 'congTy' });

    for (const dateStr of targetDates) {
      const startWindow = `${dateStr} 05:00:00`;
      const nextDate = new Date(new Date(dateStr).getTime() + 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      const endWindow = `${nextDate} 05:00:00`;

      // 1. Kiểm đếm số lượng cuốc chuyển ca (isQua5h = 1 hoặc caDoiSoat > dateStr) của công ty để xác nhận việc bảo vệ
      const countReq = pool.request();
      countReq.input('dStr', sql.VarChar(20), dateStr);
      countReq.input('dDate', sql.Date, dateStr);
      countReq.input('startW', sql.DateTime, new Date(startWindow));
      countReq.input('endW', sql.DateTime, new Date(endWindow));

      const countRes = await countReq.query(`
        SELECT 
          (SELECT COUNT(*) FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK) WHERE ${condXsm} AND ISNULL(isQua5h, 0) = 1 AND (caDoiSoat = @dStr OR ngayGoc = @dStr)) +
          (SELECT COUNT(*) FROM [checker-namthang].[dbo].[duLieuHopDongTour] WITH (NOLOCK) WHERE ${condHd} AND ISNULL(isQua5h, 0) = 1 AND (caDoiSoat = @dStr OR ngayGoc = @dStr)) +
          (SELECT COUNT(*) FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK) WHERE ${condApp} AND ISNULL(isQua5h, 0) = 1 AND (caDoiSoat = @dStr OR ngayGoc = @dStr)) +
          (SELECT COUNT(*) FROM [checker-namthang].[dbo].[duLieuCuocVnpay] WITH (NOLOCK) WHERE ${condVnp} AND ISNULL(isQua5h, 0) = 1 AND (caDoiSoat = @dStr OR ngayGoc = @dStr)) AS rolloverCount
      `);
      preservedRollovers += Number(countRes.recordset[0]?.rolloverCount || 0);

      // 2. Thực hiện xóa dữ liệu tạm của công ty trong ngày dateStr
      const delReq = pool.request();
      delReq.input('dStr', sql.VarChar(20), dateStr);
      delReq.input('dDate', sql.Date, dateStr);
      delReq.input('startW', sql.DateTime, new Date(startWindow));
      delReq.input('endW', sql.DateTime, new Date(endWindow));

      const delSql = `
        SET NOCOUNT OFF;

        -- 1. Xóa 100% cuốc đồng hồ thô của công ty trong ca (không giữ lại cuốc đồng hồ)
        DELETE FROM [checker-namthang].[dbo].[duLieuCuocDongHo]
        WHERE (${condDh})
          AND (
            caDoiSoat = @dStr
            OR (caDoiSoat IS NULL AND batDau >= @startW AND batDau < @endW)
          );
        SELECT @@ROWCOUNT AS delDongHo;

        -- 2. Xóa cuốc Xanh SM của công ty trong ca (BẢO TOÀN cuốc đã chuyển qua ca khác: isQua5h = 1 hoặc caDoiSoat > @dStr)
        DELETE FROM [checker-namthang].[dbo].[duLieuCuocXanhSm]
        WHERE (${condXsm})
          AND (
            (caDoiSoat = @dStr AND ISNULL(isQua5h, 0) = 0)
            OR (
              caDoiSoat IS NULL 
              AND ISNULL(isQua5h, 0) = 0 
              AND COALESCE(thoiGianCuoc, orderTime) >= @startW 
              AND COALESCE(thoiGianCuoc, orderTime) < @endW
            )
          )
          AND NOT (ISNULL(isQua5h, 0) = 1 OR (caDoiSoat IS NOT NULL AND caDoiSoat > @dStr));
        SELECT @@ROWCOUNT AS delXanhSm;

        -- 3. Xóa hợp đồng / tour của công ty trong ca (BẢO TOÀN hợp đồng đã chuyển qua ca khác: isQua5h = 1 hoặc caDoiSoat > @dStr)
        DELETE FROM [checker-namthang].[dbo].[duLieuHopDongTour]
        WHERE (${condHd})
          AND (
            (caDoiSoat = @dStr AND ISNULL(isQua5h, 0) = 0)
            OR (
              caDoiSoat IS NULL 
              AND ISNULL(isQua5h, 0) = 0 
              AND (thoiGianBatDau >= @startW AND thoiGianBatDau < @endW)
            )
          )
          AND NOT (ISNULL(isQua5h, 0) = 1 OR (caDoiSoat IS NOT NULL AND caDoiSoat > @dStr));
        SELECT @@ROWCOUNT AS delHopDong;

        -- 4. Xóa cuốc App KH của công ty trong ca (BẢO TOÀN cuốc đã chuyển qua ca khác: isQua5h = 1 hoặc caDoiSoat > @dStr)
        DELETE FROM [checker-namthang].[dbo].[duLieuCuocApp]
        WHERE (${condApp})
          AND (
            (caDoiSoat = @dStr AND ISNULL(isQua5h, 0) = 0)
            OR (
              caDoiSoat IS NULL 
              AND ISNULL(isQua5h, 0) = 0 
              AND COALESCE(thoiGianLenXe, thoiGianDatXe) >= @startW 
              AND COALESCE(thoiGianLenXe, thoiGianDatXe) < @endW
            )
          )
          AND NOT (ISNULL(isQua5h, 0) = 1 OR (caDoiSoat IS NOT NULL AND caDoiSoat > @dStr));
        SELECT @@ROWCOUNT AS delApp;

        -- 5. Xóa cuốc VNPAY của công ty trong ca (BẢO TOÀN cuốc đã chuyển qua ca khác: isQua5h = 1 hoặc caDoiSoat > @dStr)
        DELETE FROM [checker-namthang].[dbo].[duLieuCuocVnpay]
        WHERE (${condVnp})
          AND (
            (caDoiSoat = @dStr AND ISNULL(isQua5h, 0) = 0)
            OR (
              caDoiSoat IS NULL 
              AND ISNULL(isQua5h, 0) = 0 
              AND COALESCE(thoiGianGiaoDich, thoiGianPhatSinh) >= @startW 
              AND COALESCE(thoiGianGiaoDich, thoiGianPhatSinh) < @endW
            )
          )
          AND NOT (ISNULL(isQua5h, 0) = 1 OR (caDoiSoat IS NOT NULL AND caDoiSoat > @dStr));
        SELECT @@ROWCOUNT AS delVnpay;

        -- 6. Xóa danh sách lên ca của công ty trong ca
        DELETE FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa]
        WHERE (${condLc})
          AND (
            (thoiGianLenCa >= @startW AND thoiGianLenCa < @endW)
            OR (thoiGianTraCa IS NOT NULL AND thoiGianTraCa >= @startW AND thoiGianTraCa < @endW)
          );
        SELECT @@ROWCOUNT AS delLenCa;

        -- 7. Xóa số liệu cuốc khách chốt tạm của công ty trong ca
        DELETE FROM [checker-namthang].[dbo].[soLieuCuocKhachChot]
        WHERE (${condSl})
          AND CONVERT(VARCHAR(10), ngayDoiSoat, 120) = @dStr;
        SELECT @@ROWCOUNT AS delSoLieuChot;

        -- 8. Xóa trả trước / trả sau tạm của công ty trong ca
        -- BẢO VỆ các thẻ Trả sau Hợp lệ chưa được đồng bộ sang congNoPhieuTraSau
        DELETE tt
        FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau] tt
        WHERE (${condTt.replace(/\b(soTai|bienKiemSoat|khuVuc)\b/g, 'tt.$1')})
          AND tt.caDoiSoat = @dStr
          AND NOT (
            ISNULL(tt.isHopLe, 0) = 1
            AND LOWER(LTRIM(RTRIM(ISNULL(tt.dichVu, N'')))) NOT LIKE N'%trả trước%'
            AND LOWER(LTRIM(RTRIM(ISNULL(tt.dichVu, N'')))) NOT LIKE N'%tra truoc%'
            AND OBJECT_ID('[data-checker].[dbo].[congNoPhieuTraSau]', 'U') IS NOT NULL
            AND NOT EXISTS (
              SELECT 1 FROM [data-checker].[dbo].[congNoPhieuTraSau] p WITH (NOLOCK)
              WHERE p.ngay = @dDate AND p.traTruocTraSauId = tt.id
            )
          );
        SELECT @@ROWCOUNT AS delTraTruocTraSau;

        -- 9. Xóa kết quả đối soát cuốc khách tạm của công ty trong ca
        DELETE FROM [checker-namthang].[dbo].[ketQuaDoiSoatCuocKhach]
        WHERE (${condKq})
          AND CONVERT(VARCHAR(10), ngayDoiSoat, 120) = @dStr;
        SELECT @@ROWCOUNT AS delKetQuaDoiSoat;
      `;

      const delBatchRes = await delReq.query(delSql);
      const sets = (delBatchRes.recordsets || []) as any[];
      if (sets.length >= 9) {
        totalDeleted.cuocDongHo += Number(sets[0][0]?.delDongHo || 0);
        totalDeleted.xanhSm += Number(sets[1][0]?.delXanhSm || 0);
        totalDeleted.hopDong += Number(sets[2][0]?.delHopDong || 0);
        totalDeleted.cuocApp += Number(sets[3][0]?.delApp || 0);
        totalDeleted.vnpay += Number(sets[4][0]?.delVnpay || 0);
        totalDeleted.danhSachLenCa += Number(sets[5][0]?.delLenCa || 0);
        totalDeleted.soLieuChot += Number(sets[6][0]?.delSoLieuChot || 0);
        totalDeleted.traTruocTraSau += Number(sets[7][0]?.delTraTruocTraSau || 0);
        totalDeleted.ketQuaDoiSoat += Number(sets[8][0]?.delKetQuaDoiSoat || 0);
      }

      datesCleaned.push(dateStr);
    }

    const totalRowsFreed =
      totalDeleted.cuocDongHo +
      totalDeleted.xanhSm +
      totalDeleted.hopDong +
      totalDeleted.cuocApp +
      totalDeleted.vnpay +
      totalDeleted.danhSachLenCa +
      (totalDeleted.soLieuChot || 0) +
      (totalDeleted.traTruocTraSau || 0) +
      (totalDeleted.ketQuaDoiSoat || 0);

    invalidateCheckerCache();
    return {
      success: true,
      message: `Đã dọn dẹp thành công ${totalRowsFreed.toLocaleString('vi-VN')} bản ghi tạm của ${datesCleaned.length} ngày (Giữ lại ${preservedRollovers} cuốc Xanh SM / VNPAY / App KH / Hợp đồng đã chuyển qua ca khác).`,
      datesCleaned,
      totalDeleted,
      preservedRollovers,
    };
  } catch (err: any) {
    console.error('Lỗi khi dọn dẹp staging data:', err);
    return {
      success: false,
      message: err.message || 'Lỗi dọn dẹp dữ liệu lưu tạm',
      datesCleaned,
      totalDeleted,
      preservedRollovers,
      error: err.message,
    };
  }
}


let lastAutoPruneTime = 0;

/**
 * Tự động dọn cuốn chiếu [checker-namthang] chỉ giữ lại 5 ngày (5 ca) gần nhất:
 * - Xóa ngay các dòng nháp cũ (isLatest = 0) trong soLieuCuocKhachChot.
 * - Với các ca cũ hơn 5 ngày (< Today - 4 days) đã được chốt doanh thu vào [data-checker]:
 *   xóa toàn bộ dữ liệu tạm của ca đó trong [checker-namthang], bảo toàn 100% các cuốc Quá 5h
 *   thuộc cửa sổ 5 ngày (caDoiSoat >= cutoff) và bảo toàn mọi dữ liệu trong [data-checker].
 */
export async function autoPruneOlderThan5Days(pool: sql.ConnectionPool, force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - lastAutoPruneTime < 60_000) return;
  lastAutoPruneTime = now;

  await pool.request().query(`
    SET NOCOUNT ON;
    DECLARE @cutoffDate DATE = DATEADD(DAY, -4, CAST(GETDATE() AS DATE));
    DECLARE @cutoffStr VARCHAR(10) = CONVERT(VARCHAR(10), @cutoffDate, 120);
    DECLARE @cutoffDt DATETIME = CAST(@cutoffStr + ' 05:00:00' AS DATETIME);

    -- 1. Xóa các bản nháp cũ đã bị ghi đè (isLatest = 0) trong soLieuCuocKhachChot
    DELETE FROM [checker-namthang].[dbo].[soLieuCuocKhachChot]
    WHERE ISNULL(isLatest, 0) = 0 OR ngayDoiSoat < '2020-01-01';

    -- 2. Chỉ dọn các ca < @cutoffStr đã có dữ liệu chốt trong [data-checker].[dbo].[duLieuDoanhThu]
    IF EXISTS (
      SELECT 1 FROM [data-checker].[dbo].[duLieuDoanhThu] WITH (NOLOCK)
      WHERE CAST(thoiGianTao AS DATE) < @cutoffDate
    )
    BEGIN
      DELETE FROM [checker-namthang].[dbo].[duLieuCuocDongHo]
      WHERE (caDoiSoat IS NOT NULL AND caDoiSoat < @cutoffStr)
         OR (caDoiSoat IS NULL AND batDau < @cutoffDt);

      DELETE FROM [checker-namthang].[dbo].[duLieuCuocXanhSm]
      WHERE (caDoiSoat IS NOT NULL AND caDoiSoat < @cutoffStr)
         OR (caDoiSoat IS NULL AND COALESCE(thoiGianCuoc, orderTime) < @cutoffDt);

      DELETE FROM [checker-namthang].[dbo].[duLieuHopDongTour]
      WHERE (caDoiSoat IS NOT NULL AND caDoiSoat < @cutoffStr)
         OR (caDoiSoat IS NULL AND thoiGianBatDau < @cutoffDt);

      DELETE FROM [checker-namthang].[dbo].[duLieuCuocApp]
      WHERE (caDoiSoat IS NOT NULL AND caDoiSoat < @cutoffStr)
         OR (caDoiSoat IS NULL AND COALESCE(thoiGianLenXe, thoiGianDatXe) < @cutoffDt);

      DELETE FROM [checker-namthang].[dbo].[duLieuCuocVnpay]
      WHERE (caDoiSoat IS NOT NULL AND caDoiSoat < @cutoffStr)
         OR (caDoiSoat IS NULL AND COALESCE(thoiGianGiaoDich, thoiGianPhatSinh) < @cutoffDt);

      DELETE FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa]
      WHERE thoiGianLenCa < @cutoffDt;

      DELETE FROM [checker-namthang].[dbo].[soLieuCuocKhachChot]
      WHERE CAST(ngayDoiSoat AS DATE) < @cutoffDate;

      DELETE tt
      FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau] tt
      WHERE (
        (tt.caDoiSoat IS NOT NULL AND tt.caDoiSoat < @cutoffStr)
        OR (tt.caDoiSoat IS NULL AND tt.thoiDiemGiaoDich < @cutoffDt)
      )
      AND NOT (
        ISNULL(tt.isHopLe, 0) = 1
        AND LOWER(LTRIM(RTRIM(ISNULL(tt.dichVu, N'')))) NOT LIKE N'%trả trước%'
        AND LOWER(LTRIM(RTRIM(ISNULL(tt.dichVu, N'')))) NOT LIKE N'%tra truoc%'
        AND OBJECT_ID('[data-checker].[dbo].[congNoPhieuTraSau]', 'U') IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM [data-checker].[dbo].[congNoPhieuTraSau] p WITH (NOLOCK)
          WHERE p.traTruocTraSauId = tt.id
        )
      );

      DELETE FROM [checker-namthang].[dbo].[ketQuaDoiSoatCuocKhach]
      WHERE CAST(ngayDoiSoat AS DATE) < @cutoffDate;
    END
  `);
}
