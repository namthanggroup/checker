import sql from 'mssql';
import {
  getKhongCheckerSet,
  isVehicleKhongChecker,
} from '@/lib/tongHopDoanhThuService';

export type FraudRiskLevel = 'HIGH' | 'MEDIUM';

export interface XanhSmFraudFlag {
  id: number;
  level: FraudRiskLevel;
  reasons: string[];
  shortBadges: string[];
  durationSec: number | null;
  durationMin: number | null;
  avgSpeedKmh: number | null;
  repeatPhoneDay: number;
  repeatPhone7d: number;
  repeatPhoneDiscount7d: number;
  isSelfPhone: boolean;
  dhTimeDiffMin: number | null;
  windowDhKm: number | null;
}

export interface XanhSmFraudTripReportItem {
  id: number;
  orderId: string;
  caDoiSoat: string;
  orderTime: string | null;
  completedTime: string | null;
  soTai: string;
  driverVehiclePlate: string;
  laiXeDisplay: string;
  driverPhoneNumber: string;
  customerPhoneNumber: string;
  khuVuc: string;
  loaiChecker: 'Checker' | 'Không Checker';
  pickUpAddress: string;
  dropOffAddress: string;
  distance: number;
  kmThucTe: number | null;
  cuocDongHoId: number | null;
  totalFeeDisplay: number;
  discount: number;
  totalPayDisplay: number;
  paymentMethod: string;
  status: string;
  tyLeKhopLoTrinh: number | null;
  fraud: XanhSmFraudFlag;
}

export interface XanhSmRepeatPhoneSummary {
  vehKey: string;
  soTai: string;
  driverVehiclePlate: string;
  laiXeDisplay: string;
  khuVuc: string;
  loaiChecker: 'Checker' | 'Không Checker';
  customerPhoneNumber: string;
  tripCount: number;
  suspiciousTripCount: number;
  highRiskCount: number;
  cashTripCount: number;
  totalKmGsm: number;
  totalFeeDisplay: number;
  totalDiscount: number;
  firstOrderTime: string | null;
  lastOrderTime: string | null;
}

// Cache ngắn hạn 20 giây theo caDoiSoat để chuyển trang/lọc trên tab Xanh SM cực nhanh (<1ms)
const shiftFraudCache = new Map<
  string,
  { expiresAt: number; map: Map<number, XanhSmFraudFlag> }
>();

export function invalidateXanhSmFraudCache(): void {
  shiftFraudCache.clear();
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const m = String(isoDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const da = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${da}`;
}

function normalizePhoneTail9(phone?: string | null): string {
  if (!phone) return '';
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length < 9) return '';
  return digits.slice(-9);
}

function formatDurationShort(sec: number): string {
  if (sec <= 0) return '0s';
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return s > 0 ? `${m}p${s}s` : `${m}p`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return `${h}h${rm}p`;
}

function evaluateRowFraud(
  row: any,
  isKhongChecker: boolean
): XanhSmFraudFlag | null {
  const id = Number(row.id);
  const isHuy = Boolean(row.isHuy);
  if (isHuy) return null;

  const distance = Number(row.distance || 0);
  const discount = Number(row.discount || 0);
  if (distance < 8 || discount < 15000) return null;

  const reasons: string[] = [];
  const shortBadges: string[] = [];
  let isHigh = false;
  let isMedium = false;

  const durationSec =
    row.durationSec !== null && row.durationSec !== undefined
      ? Number(row.durationSec)
      : null;
  const durationMin =
    durationSec !== null ? Math.round((durationSec / 60) * 10) / 10 : null;
  const avgSpeedKmh =
    durationSec !== null && durationSec > 0
      ? Math.round(((distance * 3600) / durationSec) * 10) / 10
      : null;

  // 1. Tốc độ ảo / Hoàn thành siêu tốc
  if (row.completedTime && row.orderTime && durationSec !== null) {
    if (durationSec <= 0) {
      isHigh = true;
      shortBadges.push(`Giờ kết thúc <= Giờ đặt (${distance.toFixed(1)}km)`);
      reasons.push(
        `Thời gian kết thúc không hợp lệ (${durationSec}s) cho cuốc ${distance.toFixed(2)} km`
      );
    } else if (distance >= 10 && durationSec < 480) {
      isHigh = true;
      const durTxt = formatDurationShort(durationSec);
      shortBadges.push(`Siêu tốc: ${distance.toFixed(1)}km / ${durTxt}`);
      reasons.push(
        `Hoàn thành siêu tốc bất thường: đặt ${distance.toFixed(2)} km nhưng hoàn thành chỉ trong ${durTxt} (~${avgSpeedKmh} km/h)`
      );
    } else if (avgSpeedKmh !== null && avgSpeedKmh > 105) {
      isHigh = true;
      const durTxt = formatDurationShort(durationSec);
      shortBadges.push(`Tốc độ ảo: ${avgSpeedKmh} km/h (${durTxt})`);
      reasons.push(
        `Vận tốc trung bình phi vật lý ${avgSpeedKmh} km/h (${distance.toFixed(2)} km trong ${durTxt})`
      );
    } else if (avgSpeedKmh !== null && avgSpeedKmh > 85) {
      isMedium = true;
      const durTxt = formatDurationShort(durationSec);
      shortBadges.push(`Tốc độ cao: ${avgSpeedKmh} km/h`);
      reasons.push(
        `Vận tốc trung bình cao bất thường ${avgSpeedKmh} km/h (${distance.toFixed(2)} km trong ${durTxt})`
      );
    }
  }

  // 2. Chênh lệch lớn giữa KM App Xanh SM và KM Đồng hồ đã khớp
  const hasMatchedDh = Boolean(row.cuocDongHoId);
  const kmThucTe =
    hasMatchedDh && row.kmThucTe !== null && row.kmThucTe !== undefined
      ? Number(row.kmThucTe)
      : null;

  if (hasMatchedDh && kmThucTe !== null) {
    const missingKm = distance - kmThucTe;
    if (kmThucTe <= distance * 0.5 && missingKm >= 8) {
      isHigh = true;
      shortBadges.push(`Lệch KM: App ${distance.toFixed(1)} • ĐH ${kmThucTe.toFixed(1)}km`);
      reasons.push(
        `KM thực tế đồng hồ (${kmThucTe.toFixed(2)} km) thấp hơn quá nhiều so với KM đặt Xanh SM (${distance.toFixed(2)} km, thiếu ${missingKm.toFixed(2)} km)`
      );
    } else if (kmThucTe <= distance * 0.68 && missingKm >= 5) {
      isMedium = true;
      shortBadges.push(`KM ĐH thấp: ${kmThucTe.toFixed(1)}/${distance.toFixed(1)}km`);
      reasons.push(
        `KM thực tế đồng hồ (${kmThucTe.toFixed(2)} km) thấp hơn đáng kể so với KM đặt Xanh SM (${distance.toFixed(2)} km, thiếu ${missingKm.toFixed(2)} km)`
      );
    }
  }

  // 3. Gán chéo khung giờ xa hoặc Xe Checker hoàn thành đơn KM dài nhưng không có cuốc ĐH trong khung giờ
  const dhTimeDiffMin =
    row.dhTimeDiffMin !== null && row.dhTimeDiffMin !== undefined
      ? Number(row.dhTimeDiffMin)
      : null;
  const windowDhKm =
    row.windowDhKm !== null && row.windowDhKm !== undefined
      ? Number(row.windowDhKm)
      : null;

  if (hasMatchedDh && dhTimeDiffMin !== null && distance >= 15 && discount >= 25000) {
    if (dhTimeDiffMin > 90 && distance >= 20) {
      isHigh = true;
      shortBadges.push(`Lệch giờ ĐH (${dhTimeDiffMin}p)`);
      reasons.push(
        `Cuốc đồng hồ được gán lệch ${dhTimeDiffMin} phút so với khung giờ đơn Xanh SM (nghi vấn ghép vào cuốc khách vẫy khác giờ)`
      );
    } else if (dhTimeDiffMin > 60) {
      isMedium = true;
      shortBadges.push(`Lệch giờ ĐH (${dhTimeDiffMin}p)`);
      reasons.push(
        `Cuốc đồng hồ được gán lệch ${dhTimeDiffMin} phút so với khung giờ đơn Xanh SM`
      );
    }
  } else if (
    !isKhongChecker &&
    !hasMatchedDh &&
    distance >= 25 &&
    discount >= 50000 &&
    /completed|hoàn thành|finished/i.test(String(row.status || '')) &&
    windowDhKm !== null &&
    windowDhKm < distance * 0.3
  ) {
    isMedium = true;
    shortBadges.push(`Không có ĐH khung giờ (App ${distance.toFixed(0)}km)`);
    reasons.push(
      `Xe Checker hoàn thành đơn Xanh SM ${distance.toFixed(2)} km (KM ${discount.toLocaleString('vi-VN')} đ) nhưng trong khung giờ đơn đồng hồ chỉ ghi nhận ${windowDhKm.toFixed(2)} km`
    );
  }

  // 4. Trùng SĐT tài xế tự đặt hoặc SĐT người quen đặt hộ lặp lại nhiều lần
  const custTail = normalizePhoneTail9(row.customerPhoneNumber);
  const drvTail = normalizePhoneTail9(row.driverPhoneNumber);
  const isSelfPhone = Boolean(custTail && drvTail && custTail === drvTail);
  const repeatPhoneDay = Number(row.cntDay || 0);
  const repeatPhone7d = Number(row.cnt7d || 0);
  const repeatPhoneDiscount7d = Number(row.sumDisc7d || 0);

  if (isSelfPhone) {
    isHigh = true;
    shortBadges.push(`SĐT khách trùng SĐT tài xế`);
    reasons.push(
      `SĐT khách đặt (${row.customerPhoneNumber}) trùng với SĐT tài xế (${row.driverPhoneNumber})`
    );
  } else if (repeatPhoneDay >= 3 || repeatPhone7d >= 5) {
    isHigh = true;
    shortBadges.push(
      repeatPhoneDay >= 3
        ? `Trùng SĐT: ${repeatPhoneDay} cuốc/ca`
        : `Trùng SĐT: ${repeatPhone7d} cuốc/7 ngày`
    );
    reasons.push(
      `SĐT khách ${row.customerPhoneNumber} đặt lặp lại cho xe này: ${repeatPhoneDay} cuốc KM trong ca / ${repeatPhone7d} cuốc trong 7 ngày (Tổng KM nhận: ${repeatPhoneDiscount7d.toLocaleString('vi-VN')} đ)`
    );
  } else if (repeatPhoneDay >= 2 || repeatPhone7d >= 3) {
    isMedium = true;
    shortBadges.push(
      repeatPhoneDay >= 2
        ? `SĐT lặp: ${repeatPhoneDay} cuốc/ca`
        : `SĐT lặp: ${repeatPhone7d} cuốc/7 ngày`
    );
    reasons.push(
      `SĐT khách ${row.customerPhoneNumber} đặt lặp lại cho xe này: ${repeatPhoneDay} cuốc KM trong ca / ${repeatPhone7d} cuốc trong 7 ngày (Tổng KM nhận: ${repeatPhoneDiscount7d.toLocaleString('vi-VN')} đ)`
    );
  }

  // 5. Tỷ lệ khớp lộ trình GPS Skysoft thấp (nếu đã quét GPS)
  const gpsPct =
    row.tyLeKhopLoTrinh !== null && row.tyLeKhopLoTrinh !== undefined
      ? Number(row.tyLeKhopLoTrinh)
      : null;
  if (gpsPct !== null) {
    if (gpsPct < 30) {
      isHigh = true;
      shortBadges.push(`GPS lệch (${gpsPct.toFixed(0)}%)`);
      reasons.push(
        `Tỷ lệ khớp lộ trình GPS Skysoft rất thấp (${gpsPct.toFixed(1)}% < 30%)`
      );
    } else if (gpsPct < 45) {
      isMedium = true;
      shortBadges.push(`GPS thấp (${gpsPct.toFixed(0)}%)`);
      reasons.push(
        `Tỷ lệ khớp lộ trình GPS Skysoft thấp (${gpsPct.toFixed(1)}%)`
      );
    }
  }

  if (!isHigh && !isMedium) return null;

  return {
    id,
    level: isHigh ? 'HIGH' : 'MEDIUM',
    reasons,
    shortBadges,
    durationSec,
    durationMin,
    avgSpeedKmh,
    repeatPhoneDay,
    repeatPhone7d,
    repeatPhoneDiscount7d,
    isSelfPhone,
    dhTimeDiffMin,
    windowDhKm,
  };
}

/**
 * Trả về Map<id, XanhSmFraudFlag> cho 1 ca đối soát cụ thể (dùng trực tiếp trên tab Xanh SM).
 */
export async function getShiftXanhSmFraudMap(
  pool: sql.ConnectionPool,
  ngay: string | null | undefined
): Promise<Map<number, XanhSmFraudFlag>> {
  const normNgay = String(ngay || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normNgay)) {
    return new Map();
  }

  const cached = shiftFraudCache.get(normNgay);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.map;
  }

  const ngayFrom7d = shiftIsoDate(normNgay, -6);
  const [res, khongCheckerSet] = await Promise.all([
    pool
      .request()
      .input('ngay', sql.VarChar(20), normNgay)
      .input('ngayFrom7d', sql.VarChar(20), ngayFrom7d)
      .query(`
        SET NOCOUNT ON;
        ;WITH PhoneAgg AS (
          SELECT
            COALESCE(NULLIF(x2.cleanBks, ''), COALESCE(x2.driverVehiclePlate, x2.bienKiemSoat), x2.soTai) AS vehKey,
            x2.customerPhoneNumber AS custPhone,
            COUNT(*) AS cnt7d,
            SUM(CASE WHEN x2.caDoiSoat = @ngay THEN 1 ELSE 0 END) AS cntDay,
            SUM(ISNULL(x2.discount, 0)) AS sumDisc7d
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x2 WITH (NOLOCK)
          WHERE x2.caDoiSoat >= @ngayFrom7d AND x2.caDoiSoat <= @ngay
            AND ISNULL(x2.isHuy, 0) = 0
            AND x2.customerPhoneNumber IS NOT NULL AND x2.customerPhoneNumber <> ''
            AND ISNULL(x2.discount, 0) >= 15000
            AND COALESCE(x2.distance, x2.kmGsm, 0) >= 8
          GROUP BY COALESCE(NULLIF(x2.cleanBks, ''), COALESCE(x2.driverVehiclePlate, x2.bienKiemSoat), x2.soTai), x2.customerPhoneNumber
          HAVING COUNT(*) >= 3 OR SUM(CASE WHEN x2.caDoiSoat = @ngay THEN 1 ELSE 0 END) >= 2
        )
        SELECT
          x.id,
          ISNULL(x.isHuy, 0) AS isHuy,
          COALESCE(x.orderTime, x.thoiGianCuoc) AS orderTime,
          x.completedTime,
          CASE
            WHEN x.completedTime IS NOT NULL AND COALESCE(x.orderTime, x.thoiGianCuoc) IS NOT NULL
            THEN DATEDIFF(SECOND, COALESCE(x.orderTime, x.thoiGianCuoc), x.completedTime)
            ELSE NULL
          END AS durationSec,
          COALESCE(x.distance, x.kmGsm, 0) AS distance,
          ISNULL(x.discount, 0) AS discount,
          x.status,
          x.customerPhoneNumber,
          x.driverPhoneNumber,
          COALESCE(x.driverVehiclePlate, x.bienKiemSoat) AS driverVehiclePlate,
          x.soTai,
          x.cuocDongHoId,
          CASE WHEN x.cuocDongHoId IS NOT NULL THEN COALESCE(x.kmThucTe, dh.kmCoKhach) ELSE NULL END AS kmThucTe,
          x.tyLeKhopLoTrinh,
          CASE
            WHEN dh.id IS NOT NULL AND COALESCE(x.orderTime, x.thoiGianCuoc) IS NOT NULL
            THEN (
              SELECT MIN(v) FROM (VALUES
                (ABS(DATEDIFF(MINUTE, COALESCE(x.orderTime, x.thoiGianCuoc), COALESCE(dh.ckBatDau, dh.batDau)))),
                (CASE WHEN x.completedTime IS NOT NULL THEN ABS(DATEDIFF(MINUTE, x.completedTime, COALESCE(dh.ckKetThuc, dh.ketThuc))) ELSE 999999 END)
              ) AS T(v)
            )
            ELSE NULL
          END AS dhTimeDiffMin,
          CASE
            WHEN x.cuocDongHoId IS NULL AND COALESCE(x.distance, x.kmGsm, 0) >= 25 AND ISNULL(x.discount, 0) >= 50000
            THEN ISNULL(winDh.totalKm, 0)
            ELSE NULL
          END AS windowDhKm,
          ISNULL(pa.cntDay, 0) AS cntDay,
          ISNULL(pa.cnt7d, 0) AS cnt7d,
          ISNULL(pa.sumDisc7d, 0) AS sumDisc7d
        FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
        LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON dh.id = x.cuocDongHoId
        LEFT JOIN PhoneAgg pa
          ON pa.vehKey = COALESCE(NULLIF(x.cleanBks, ''), COALESCE(x.driverVehiclePlate, x.bienKiemSoat), x.soTai)
          AND pa.custPhone = x.customerPhoneNumber
        OUTER APPLY (
          SELECT SUM(ISNULL(d2.kmCoKhach, 0) + ISNULL(d2.kmRong, 0)) AS totalKm
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] d2 WITH (NOLOCK)
          WHERE x.cuocDongHoId IS NULL
            AND COALESCE(x.distance, x.kmGsm, 0) >= 25
            AND ISNULL(x.discount, 0) >= 50000
            AND d2.caDoiSoat = @ngay
            AND (
              (x.cleanBks IS NOT NULL AND x.cleanBks <> '' AND d2.cleanBienSo = x.cleanBks)
              OR (x.soTai IS NOT NULL AND x.soTai <> '' AND d2.soHieu = x.soTai)
            )
            AND COALESCE(x.orderTime, x.thoiGianCuoc) IS NOT NULL
            AND d2.ketThuc >= DATEADD(MINUTE, -20, COALESCE(x.orderTime, x.thoiGianCuoc))
            AND d2.batDau <= DATEADD(MINUTE, 20, COALESCE(x.completedTime, DATEADD(MINUTE, 90, COALESCE(x.orderTime, x.thoiGianCuoc))))
        ) winDh
        WHERE (x.caDoiSoat = @ngay OR (x.ngayGoc = @ngay AND ISNULL(x.isQua5h, 0) = 1))
          AND NOT (ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc = @ngay AND x.caDoiSoat <> @ngay)
          AND ISNULL(x.isHuy, 0) = 0
          AND ISNULL(x.discount, 0) >= 15000
          AND COALESCE(x.distance, x.kmGsm, 0) >= 8
      `),
    getKhongCheckerSet(pool, null, normNgay),
  ]);

  const map = new Map<number, XanhSmFraudFlag>();
  for (const row of res.recordset || []) {
    const isKC = isVehicleKhongChecker(
      khongCheckerSet,
      row.driverVehiclePlate,
      row.soTai,
      null
    );
    const flag = evaluateRowFraud(row, isKC);
    if (flag) {
      map.set(flag.id, flag);
    }
  }

  shiftFraudCache.set(normNgay, {
    expiresAt: Date.now() + 20_000,
    map,
  });
  return map;
}

/**
 * Truy vấn đầy đủ Báo cáo Kiểm soát Gian lận Khuyến mãi Xanh SM theo khoảng ngày [tuNgay, denNgay]
 */
export async function queryXanhSmFraudControlReport(params: {
  pool: sql.ConnectionPool;
  tuNgay: string;
  denNgay: string;
  viewerCongTyId: number | null;
  allowedKhuVucs: string[] | null;
}): Promise<{
  trips: XanhSmFraudTripReportItem[];
  repeatPhones: XanhSmRepeatPhoneSummary[];
}> {
  const { pool, tuNgay, denNgay, viewerCongTyId, allowedKhuVucs } = params;
  const lookbackStart = shiftIsoDate(tuNgay, -6);

  const [res, khongCheckerSet] = await Promise.all([
    pool
      .request()
      .input('tuNgay', sql.VarChar(20), tuNgay)
      .input('denNgay', sql.VarChar(20), denNgay)
      .input('lookbackStart', sql.VarChar(20), lookbackStart)
      .query(`
        SET NOCOUNT ON;

        SELECT
          pt.cleanBks,
          pt.soTai
        INTO #RptPt
        FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
        WHERE pt.cleanBks IS NOT NULL AND pt.cleanBks <> '';
        CREATE INDEX IX_RptPt ON #RptPt(cleanBks);

        ;WITH BaseWindow AS (
          SELECT
            x2.id,
            x2.caDoiSoat,
            COALESCE(NULLIF(x2.cleanBks, ''), COALESCE(x2.driverVehiclePlate, x2.bienKiemSoat), x2.soTai) AS vehKey,
            x2.customerPhoneNumber AS custPhone,
            ISNULL(x2.discount, 0) AS discount,
            COALESCE(x2.distance, x2.kmGsm, 0) AS distance
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x2 WITH (NOLOCK)
          WHERE x2.caDoiSoat >= @lookbackStart AND x2.caDoiSoat <= @denNgay
            AND ISNULL(x2.isHuy, 0) = 0
            AND x2.customerPhoneNumber IS NOT NULL AND x2.customerPhoneNumber <> ''
            AND ISNULL(x2.discount, 0) >= 15000
            AND COALESCE(x2.distance, x2.kmGsm, 0) >= 8
        ),
        Phone7d AS (
          SELECT
            vehKey,
            custPhone,
            COUNT(*) AS cntWindow,
            SUM(discount) AS sumDiscWindow
          FROM BaseWindow
          GROUP BY vehKey, custPhone
        ),
        PhonePerDay AS (
          SELECT
            caDoiSoat,
            vehKey,
            custPhone,
            COUNT(*) AS cntDay
          FROM BaseWindow
          WHERE caDoiSoat >= @tuNgay AND caDoiSoat <= @denNgay
          GROUP BY caDoiSoat, vehKey, custPhone
        )
        SELECT
          x.id,
          ISNULL(x.isHuy, 0) AS isHuy,
          COALESCE(x.orderId, x.maCuocGsm) AS orderId,
          x.caDoiSoat,
          COALESCE(x.orderTime, x.thoiGianCuoc) AS orderTime,
          x.completedTime,
          CASE
            WHEN x.completedTime IS NOT NULL AND COALESCE(x.orderTime, x.thoiGianCuoc) IS NOT NULL
            THEN DATEDIFF(SECOND, COALESCE(x.orderTime, x.thoiGianCuoc), x.completedTime)
            ELSE NULL
          END AS durationSec,
          COALESCE(
            CASE WHEN x.soTai NOT LIKE 'CM0%' AND x.soTai NOT LIKE 'RG3%' AND x.soTai NOT LIKE 'RG4%' AND x.soTai NOT LIKE 'AG0%' AND x.soTai NOT LIKE '__0%' THEN x.soTai ELSE NULL END,
            dh.soHieu,
            pt.soTai,
            x.soTai
          ) AS resolvedSoTai,
          COALESCE(x.driverVehiclePlate, x.bienKiemSoat, '') AS driverVehiclePlate,
          x.hoTen,
          x.maNhanVien,
          ISNULL(x.driverPhoneNumber, '') AS driverPhoneNumber,
          ISNULL(x.customerPhoneNumber, '') AS customerPhoneNumber,
          ISNULL(x.khuVuc, '') AS rawKhuVuc,
          ISNULL(x.pickUpAddress, '') AS pickUpAddress,
          ISNULL(x.dropOffAddress, '') AS dropOffAddress,
          COALESCE(x.distance, x.kmGsm, 0) AS distance,
          x.cuocDongHoId,
          CASE WHEN x.cuocDongHoId IS NOT NULL THEN COALESCE(x.kmThucTe, dh.kmCoKhach) ELSE NULL END AS kmThucTe,
          COALESCE(x.totalFeeDisplay, x.giaGsm, 0) AS totalFeeDisplay,
          ISNULL(x.discount, 0) AS discount,
          COALESCE(x.totalPayDisplay, x.veViGsm, 0) AS totalPayDisplay,
          COALESCE(x.paymentMethod, 'cash') AS paymentMethod,
          ISNULL(x.status, '') AS status,
          x.tyLeKhopLoTrinh,
          CASE
            WHEN dh.id IS NOT NULL AND COALESCE(x.orderTime, x.thoiGianCuoc) IS NOT NULL
            THEN (
              SELECT MIN(v) FROM (VALUES
                (ABS(DATEDIFF(MINUTE, COALESCE(x.orderTime, x.thoiGianCuoc), COALESCE(dh.ckBatDau, dh.batDau)))),
                (CASE WHEN x.completedTime IS NOT NULL THEN ABS(DATEDIFF(MINUTE, x.completedTime, COALESCE(dh.ckKetThuc, dh.ketThuc))) ELSE 999999 END)
              ) AS T(v)
            )
            ELSE NULL
          END AS dhTimeDiffMin,
          CASE
            WHEN x.cuocDongHoId IS NULL AND COALESCE(x.distance, x.kmGsm, 0) >= 25 AND ISNULL(x.discount, 0) >= 50000
            THEN ISNULL(winDh.totalKm, 0)
            ELSE NULL
          END AS windowDhKm,
          ISNULL(pd.cntDay, 0) AS cntDay,
          ISNULL(p7.cntWindow, 0) AS cnt7d,
          ISNULL(p7.sumDiscWindow, 0) AS sumDisc7d
        FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
        LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON dh.id = x.cuocDongHoId
        LEFT JOIN #RptPt pt ON x.cleanBks IS NOT NULL AND x.cleanBks <> '' AND pt.cleanBks = x.cleanBks
        LEFT JOIN Phone7d p7
          ON p7.vehKey = COALESCE(NULLIF(x.cleanBks, ''), COALESCE(x.driverVehiclePlate, x.bienKiemSoat), x.soTai)
          AND p7.custPhone = x.customerPhoneNumber
        LEFT JOIN PhonePerDay pd
          ON pd.caDoiSoat = x.caDoiSoat
          AND pd.vehKey = COALESCE(NULLIF(x.cleanBks, ''), COALESCE(x.driverVehiclePlate, x.bienKiemSoat), x.soTai)
          AND pd.custPhone = x.customerPhoneNumber
        OUTER APPLY (
          SELECT SUM(ISNULL(d2.kmCoKhach, 0) + ISNULL(d2.kmRong, 0)) AS totalKm
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] d2 WITH (NOLOCK)
          WHERE x.cuocDongHoId IS NULL
            AND COALESCE(x.distance, x.kmGsm, 0) >= 25
            AND ISNULL(x.discount, 0) >= 50000
            AND d2.caDoiSoat = x.caDoiSoat
            AND (
              (x.cleanBks IS NOT NULL AND x.cleanBks <> '' AND d2.cleanBienSo = x.cleanBks)
              OR (x.soTai IS NOT NULL AND x.soTai <> '' AND d2.soHieu = x.soTai)
            )
            AND COALESCE(x.orderTime, x.thoiGianCuoc) IS NOT NULL
            AND d2.ketThuc >= DATEADD(MINUTE, -20, COALESCE(x.orderTime, x.thoiGianCuoc))
            AND d2.batDau <= DATEADD(MINUTE, 20, COALESCE(x.completedTime, DATEADD(MINUTE, 90, COALESCE(x.orderTime, x.thoiGianCuoc))))
        ) winDh
        WHERE x.caDoiSoat >= @tuNgay AND x.caDoiSoat <= @denNgay
          AND NOT (ISNULL(x.isQua5h, 0) = 1 AND x.ngayGoc IS NOT NULL AND x.caDoiSoat <> x.ngayGoc AND x.ngayGoc = x.caDoiSoat)
          AND ISNULL(x.isHuy, 0) = 0
          AND ISNULL(x.discount, 0) >= 15000
          AND COALESCE(x.distance, x.kmGsm, 0) >= 8;

        DROP TABLE #RptPt;
      `),
    getKhongCheckerSet(pool, viewerCongTyId, denNgay),
  ]);

  const trips: XanhSmFraudTripReportItem[] = [];
  const phoneGroupMap = new Map<string, XanhSmRepeatPhoneSummary>();

  const resolveRegion = (soTai: string, rawKv: string): string => {
    const st = String(soTai || '').toUpperCase();
    if (st.startsWith('CM')) return 'Cà Mau';
    if (st.startsWith('RG')) return 'Rạch Giá';
    if (st.startsWith('PQ')) return 'Phú Quốc';
    if (st.startsWith('AG')) return 'An Giang';
    if (st.startsWith('CT')) return 'Cần Thơ';
    if (st.startsWith('BL')) return 'Bạc Liêu';
    if (st.startsWith('VL')) return 'Vĩnh Long';
    if (st.startsWith('ST')) return 'Sóc Trăng';
    if (st.startsWith('HG')) return 'Hậu Giang';
    const kv = String(rawKv || '').replace(/^Tỉnh\s+|^Thành phố\s+/i, '').trim();
    if (kv.includes('Cà Mau')) return 'Cà Mau';
    if (kv.includes('Rạch Giá') || kv.includes('Kiên Giang')) return 'Rạch Giá';
    if (kv.includes('Phú Quốc')) return 'Phú Quốc';
    if (kv.includes('An Giang')) return 'An Giang';
    if (kv.includes('Cần Thơ')) return 'Cần Thơ';
    if (kv.includes('Bạc Liêu')) return 'Bạc Liêu';
    if (kv.includes('Vĩnh Long')) return 'Vĩnh Long';
    if (kv.includes('Sóc Trăng')) return 'Sóc Trăng';
    if (kv.includes('Hậu Giang')) return 'Hậu Giang';
    return kv || 'Khu vực khác';
  };

  for (const r of res.recordset || []) {
    const soTai = String(r.resolvedSoTai || '').trim();
    const khuVuc = resolveRegion(soTai, r.rawKhuVuc);

    // Lọc theo phạm vi công ty user (nếu không phải ADMIN)
    if (allowedKhuVucs && allowedKhuVucs.length > 0) {
      const ok = allowedKhuVucs.some((kv) => khuVuc.includes(kv));
      if (!ok) continue;
    }

    const isKC = isVehicleKhongChecker(
      khongCheckerSet,
      r.driverVehiclePlate,
      soTai,
      viewerCongTyId
    );
    const loaiChecker: 'Checker' | 'Không Checker' = isKC ? 'Không Checker' : 'Checker';
    const laiXeDisplay = r.hoTen
      ? r.maNhanVien
        ? `${r.hoTen} (${r.maNhanVien})`
        : String(r.hoTen)
      : r.maNhanVien
      ? String(r.maNhanVien)
      : '';

    const flag = evaluateRowFraud(
      { ...r, soTai },
      isKC
    );

    const custPhone = String(r.customerPhoneNumber || '').trim();
    if (custPhone) {
      const vehKey = soTai || String(r.driverVehiclePlate || '').trim();
      const gKey = `${vehKey}__${custPhone}`;
      let grp = phoneGroupMap.get(gKey);
      if (!grp) {
        grp = {
          vehKey,
          soTai,
          driverVehiclePlate: String(r.driverVehiclePlate || ''),
          laiXeDisplay,
          khuVuc,
          loaiChecker,
          customerPhoneNumber: custPhone,
          tripCount: 0,
          suspiciousTripCount: 0,
          highRiskCount: 0,
          cashTripCount: 0,
          totalKmGsm: 0,
          totalFeeDisplay: 0,
          totalDiscount: 0,
          firstOrderTime: null,
          lastOrderTime: null,
        };
        phoneGroupMap.set(gKey, grp);
      }
      grp.tripCount += 1;
      if (flag) {
        grp.suspiciousTripCount += 1;
        if (flag.level === 'HIGH') grp.highRiskCount += 1;
      }
      if (String(r.paymentMethod || '').toLowerCase() === 'cash') {
        grp.cashTripCount += 1;
      }
      grp.totalKmGsm = Math.round((grp.totalKmGsm + Number(r.distance || 0)) * 100) / 100;
      grp.totalFeeDisplay += Number(r.totalFeeDisplay || 0);
      grp.totalDiscount += Number(r.discount || 0);
      const oIso = r.orderTime ? new Date(r.orderTime).toISOString() : null;
      if (oIso) {
        if (!grp.firstOrderTime || oIso < grp.firstOrderTime) grp.firstOrderTime = oIso;
        if (!grp.lastOrderTime || oIso > grp.lastOrderTime) grp.lastOrderTime = oIso;
      }
      if (!grp.laiXeDisplay && laiXeDisplay) grp.laiXeDisplay = laiXeDisplay;
    }

    if (!flag) continue;

    trips.push({
      id: Number(r.id),
      orderId: String(r.orderId || ''),
      caDoiSoat: String(r.caDoiSoat || ''),
      orderTime: r.orderTime ? new Date(r.orderTime).toISOString() : null,
      completedTime: r.completedTime ? new Date(r.completedTime).toISOString() : null,
      soTai,
      driverVehiclePlate: String(r.driverVehiclePlate || ''),
      laiXeDisplay,
      driverPhoneNumber: String(r.driverPhoneNumber || ''),
      customerPhoneNumber: custPhone,
      khuVuc,
      loaiChecker,
      pickUpAddress: String(r.pickUpAddress || ''),
      dropOffAddress: String(r.dropOffAddress || ''),
      distance: Number(r.distance || 0),
      kmThucTe: r.kmThucTe !== null && r.kmThucTe !== undefined ? Number(r.kmThucTe) : null,
      cuocDongHoId: r.cuocDongHoId ? Number(r.cuocDongHoId) : null,
      totalFeeDisplay: Number(r.totalFeeDisplay || 0),
      discount: Number(r.discount || 0),
      totalPayDisplay: Number(r.totalPayDisplay || 0),
      paymentMethod: String(r.paymentMethod || 'cash'),
      status: String(r.status || ''),
      tyLeKhopLoTrinh:
        r.tyLeKhopLoTrinh !== null && r.tyLeKhopLoTrinh !== undefined
          ? Number(r.tyLeKhopLoTrinh)
          : null,
      fraud: flag,
    });
  }

  trips.sort((a, b) => {
    if (a.fraud.level !== b.fraud.level) {
      return a.fraud.level === 'HIGH' ? -1 : 1;
    }
    return b.discount - a.discount;
  });

  const repeatPhones = Array.from(phoneGroupMap.values())
    .filter((g) => g.tripCount >= 2)
    .sort((a, b) => {
      if (b.tripCount !== a.tripCount) return b.tripCount - a.tripCount;
      return b.totalDiscount - a.totalDiscount;
    });

  return { trips, repeatPhones };
}
