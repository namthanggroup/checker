import { NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getSkysoftGpsRoute, calculateRouteMatch, GPSPoint } from '@/lib/routeMatching';
import sql from 'mssql';

const GSM_PORTAL_URL = process.env.GSM_PORTAL_URL || 'https://gsm-nt.namthanggroup.vn';
const GSM_USERNAME = process.env.GSM_USERNAME || 'dttrung';
const GSM_PASSWORD = process.env.GSM_PASSWORD || '123123';

// In-memory cache for session token
let cachedToken: string | null = null;
let cachedBaseUrl: string = GSM_PORTAL_URL;
let tokenExpiresAt: number = 0;

async function getGsmSession(
  pool?: sql.ConnectionPool,
  preferredCongTyId?: number | null,
  forceRefresh = false
): Promise<{ token: string; baseUrl: string }> {
  const now = Date.now();
  if (!forceRefresh && cachedToken && now < tokenExpiresAt) {
    return { token: cachedToken, baseUrl: cachedBaseUrl };
  }

  const candidates: { baseUrl: string; username: string; password: string }[] = [];

  try {
    const dbPool = pool || (await getDbPool());
    const resCfg = await dbPool.request().query(`
      IF OBJECT_ID('[checker-namthang].[dbo].[cauHinhXanhSm]', 'U') IS NOT NULL
      BEGIN
        SELECT congTyId, baseUrl, tenDangNhap, matKhau
        FROM [checker-namthang].[dbo].[cauHinhXanhSm]
        WHERE trangThai = 'ACTIVE' AND tenDangNhap IS NOT NULL AND tenDangNhap <> ''
        ORDER BY CASE WHEN congTyId = ${Number(preferredCongTyId) || 0} THEN 0 ELSE 1 END, id ASC
      END
    `);
    for (const row of resCfg.recordset || []) {
      const b = (row.baseUrl || GSM_PORTAL_URL).trim().replace(/\/orders\/?$/i, '').replace(/\/login\/?$/i, '').replace(/\/+$/, '');
      const u = (row.tenDangNhap || '').trim();
      const p = (row.matKhau || '').trim();
      if (u && p && !candidates.some((c) => c.baseUrl === b && c.username === u && c.password === p)) {
        candidates.push({ baseUrl: b || GSM_PORTAL_URL, username: u, password: p });
      }
    }
  } catch (err) {
    console.warn('[XanhSmLoTrinh] Không thể đọc cauHinhXanhSm:', err);
  }

  const fallbackBase = GSM_PORTAL_URL.trim().replace(/\/+$/, '');
  if (!candidates.some((c) => c.username === GSM_USERNAME && c.password === GSM_PASSWORD)) {
    candidates.push({ baseUrl: fallbackBase, username: GSM_USERNAME, password: GSM_PASSWORD });
  }

  for (const cand of candidates) {
    try {
      const loginUrl = `${cand.baseUrl}/login`;
      const form = new URLSearchParams();
      form.append('username', cand.username);
      form.append('password', cand.password);

      const res = await fetch(loginUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
        body: form.toString(),
        redirect: 'manual',
      });

      const setCookie = res.headers.get('set-cookie');
      if (!setCookie) continue;

      const tokenMatch = setCookie.match(/portal_token=([^;]+)/);
      if (tokenMatch && tokenMatch[1]) {
        cachedToken = tokenMatch[1];
        cachedBaseUrl = cand.baseUrl;
        tokenExpiresAt = now + 2 * 3600 * 1000;
        return { token: cachedToken, baseUrl: cachedBaseUrl };
      }
    } catch (err) {
      console.warn(`[XanhSmLoTrinh] Lỗi đăng nhập GSM với tài khoản ${cand.username}:`, err);
    }
  }

  throw new Error('Đăng nhập hệ thống GSM không thành công: Vui lòng kiểm tra cấu hình Tài Khoản Xanh SM (GSM).');
}

async function requestOrderDetail(orderId: string, market: string, token: string, baseUrl = GSM_PORTAL_URL) {
  const detailUrl = `${baseUrl}/api/orders/detail?order_id=${encodeURIComponent(orderId)}&market=${encodeURIComponent(market)}`;
  const res = await fetch(detailUrl, {
    headers: {
      'Cookie': `portal_token=${token}`,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    },
  });

  const text = await res.text();
  return {
    status: res.status,
    html: text,
  };
}

function formatDbDateToSkysoft(d: any, offsetMinutes = 0): string {
  if (!d) return '';
  const pad = (n: number) => String(n).padStart(2, '0');

  if (d instanceof Date) {
    const t = d.getTime() + offsetMinutes * 60 * 1000;
    const shifted = new Date(t);
    const y = shifted.getFullYear();
    const m = pad(shifted.getMonth() + 1);
    const day = pad(shifted.getDate());
    const h = pad(shifted.getHours());
    const min = pad(shifted.getMinutes());
    const s = pad(shifted.getSeconds());
    return `${y}-${m}-${day}T${h}:${min}:${s}+0700`;
  }

  const s = String(d).trim();
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10);
    const day = parseInt(isoMatch[3], 10);
    const h = isoMatch[4] ? parseInt(isoMatch[4], 10) : 0;
    const min = isoMatch[5] ? parseInt(isoMatch[5], 10) : 0;
    const sec = isoMatch[6] ? parseInt(isoMatch[6], 10) : 0;
    const dt = new Date(y, m - 1, day, h, min + offsetMinutes, sec);
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}+0700`;
  }

  return s;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const orderId = searchParams.get('orderId') || searchParams.get('order_id');
    const requestedMarket = searchParams.get('market');

    if (!orderId) {
      return NextResponse.json(
        { success: false, message: 'Thiếu mã đơn hàng (orderId).' },
        { status: 400 }
      );
    }

    let session = await getGsmSession();
    let currentMarket = requestedMarket || 'DOC_QUYEN';
    let result = await requestOrderDetail(orderId, currentMarket, session.token, session.baseUrl);

    // Nếu trả về lỗi xác thực (401 hoặc redirect 302 về login), refresh token 1 lần
    if (result.status === 401 || result.html.includes('id="login-form"')) {
      session = await getGsmSession(undefined, null, true);
      result = await requestOrderDetail(orderId, currentMarket, session.token, session.baseUrl);
    }

    // Thử thị trường khác nếu không tìm thấy
    if (
      (!result.html || result.html.includes('Không tìm thấy thông tin đơn hàng')) &&
      !requestedMarket
    ) {
      currentMarket = 'NHUONG_QUYEN';
      const retryResult = await requestOrderDetail(orderId, currentMarket, session.token, session.baseUrl);
      if (retryResult.html && !retryResult.html.includes('Không tìm thấy thông tin đơn hàng')) {
        result = retryResult;
      }
    }

    if (!result.html || result.html.includes('Không tìm thấy thông tin đơn hàng')) {
      return NextResponse.json({
        success: false,
        message: `Không tìm thấy thông tin đơn hàng "${orderId}" trên hệ thống GSM Nam Thắng. Vui lòng kiểm tra lại mã đơn.`,
        orderId,
      });
    }

    // 1. Phân tích HTML để trích xuất tọa độ App
    const pLatMatch = result.html.match(/var pLat = ([\d\.]+);/);
    const pLngMatch = result.html.match(/var pLng = ([\d\.]+);/);
    const dLatMatch = result.html.match(/var dLat = ([\d\.]+);/);
    const dLngMatch = result.html.match(/var dLng = ([\d\.]+);/);
    const estMatch = result.html.match(/var estPoints = (\[[\s\S]*?\]);/);
    const actMatch = result.html.match(/var actPoints = (\[[\s\S]*?\]);/);

    const pickupCoord: [number, number] | null =
      pLatMatch && pLngMatch ? [parseFloat(pLatMatch[1]), parseFloat(pLngMatch[1])] : null;
    const dropoffCoord: [number, number] | null =
      dLatMatch && dLngMatch ? [parseFloat(dLatMatch[1]), parseFloat(dLngMatch[1])] : null;

    let estPoints: [number, number][] = [];
    if (estMatch) {
      try {
        estPoints = JSON.parse(estMatch[1]);
      } catch {}
    }

    let actPoints: [number, number][] = [];
    if (actMatch) {
      try {
        actPoints = JSON.parse(actMatch[1]);
      } catch {}
    }

    // 2. Tìm thông tin trong CSDL đối soát
    let cuocDongHo: any = null;
    let vehiclePlate = '';
    let soHieu = '';
    let driverPhone = '';
    let rawOrderTime: any = null;
    let distanceKm = 0;
    let congTyId: number | null = null;

    try {
      const pool = await getDbPool();
      const xRes = await pool.request()
        .input('orderId', orderId)
        .query(`
          SELECT TOP 1 id, orderId, driverVehiclePlate, driverPhoneNumber, cuocDongHoId, orderTime, distance, totalFeeDisplay, kmThucTe, giaDongHo, soTai, khuVuc
          FROM duLieuCuocXanhSm
          WHERE orderId = @orderId
        `);

      if (xRes.recordset.length > 0) {
        const xRow = xRes.recordset[0];
        vehiclePlate = xRow.driverVehiclePlate || '';
        driverPhone = xRow.driverPhoneNumber || '';
        rawOrderTime = xRow.orderTime;
        distanceKm = xRow.distance || 0;
        if (xRow.soTai) soHieu = xRow.soTai;
        if (xRow.khuVuc === 'Phú Quốc' || String(xRow.soTai || '').toUpperCase().startsWith('PQ') || vehiclePlate.includes('68G')) {
          congTyId = 6;
        }

        if (xRow.cuocDongHoId) {
          const dhRes = await pool.request()
            .input('dhId', xRow.cuocDongHoId)
            .query(`
              SELECT TOP 1 id, soHieu, bienSo, batDau, ketThuc, kmCoKhach, thanhTien, thucThu, ckBatDau, ckKetThuc
              FROM duLieuCuocDongHo
              WHERE id = @dhId
            `);
          if (dhRes.recordset.length > 0) {
            cuocDongHo = dhRes.recordset[0];
            if (cuocDongHo.bienSo) {
              vehiclePlate = cuocDongHo.bienSo;
            }
            if (cuocDongHo.soHieu) {
              soHieu = cuocDongHo.soHieu;
              if (String(soHieu).toUpperCase().startsWith('PQ')) {
                congTyId = 6;
              }
            }
          }
        }
      }

      // Nếu chưa có cuốc đồng hồ đã khớp, tìm cuốc gần nhất theo biển số quanh giờ cuốc
      if (!cuocDongHo && vehiclePlate && rawOrderTime) {
        const cleanPlate = vehiclePlate.replace(/[^a-zA-Z0-9]/g, '');
        const fromDateStr = formatDbDateToSkysoft(rawOrderTime, -20).replace('T', ' ').replace('+0700', '');
        const toDateStr = formatDbDateToSkysoft(rawOrderTime, 45).replace('T', ' ').replace('+0700', '');

        const candRes = await pool.request()
          .input('cleanPlate', sql.NVarChar, `%${cleanPlate}%`)
          .input('fromDateStr', sql.VarChar, fromDateStr)
          .input('toDateStr', sql.VarChar, toDateStr)
          .query(`
            SELECT TOP 1 id, soHieu, bienSo, batDau, ketThuc, kmCoKhach, thanhTien, thucThu, ckBatDau, ckKetThuc
            FROM duLieuCuocDongHo
            WHERE REPLACE(REPLACE(REPLACE(bienSo, '-', ''), '.', ''), ' ', '') LIKE @cleanPlate
              AND batDau >= @fromDateStr AND batDau <= @toDateStr
            ORDER BY batDau ASC
          `);
        if (candRes.recordset.length > 0) {
          cuocDongHo = candRes.recordset[0];
          if (cuocDongHo.bienSo) vehiclePlate = cuocDongHo.bienSo;
          if (cuocDongHo.soHieu) soHieu = cuocDongHo.soHieu;
        }
      }
    } catch (dbErr) {
      console.error('Lỗi khi truy vấn CSDL cho cuốc Xanh SM:', dbErr);
    }

    // 3. Lấy dữ liệu hành trình Skysoft GPS
    let gpsPoints: GPSPoint[] = [];
    let skysoftError: string | null = null;
    let gpsStartTime = '';
    let gpsEndTime = '';
    let vehicleInfo: any = null;

    if (vehiclePlate || soHieu) {
      // Xác định khoảng thời gian truy vấn GPS (sử dụng giờ địa phương chuẩn không bị lệch UTC)
      let qFrom = '';
      let qTo = '';

      const actualBatDau = cuocDongHo?.ckBatDau || cuocDongHo?.batDau;
      const actualKetThuc = cuocDongHo?.ckKetThuc || cuocDongHo?.ketThuc;

      if (actualBatDau && actualKetThuc) {
        // Mở rộng thêm 2 phút trước và sau cuốc để bắt trọn lộ trình
        qFrom = formatDbDateToSkysoft(actualBatDau, -2);
        qTo = formatDbDateToSkysoft(actualKetThuc, 2);
      } else if (rawOrderTime) {
        qFrom = formatDbDateToSkysoft(rawOrderTime, -5);
        qTo = formatDbDateToSkysoft(rawOrderTime, 35);
      }

      if (qFrom && qTo) {
        const skysoftRes = await getSkysoftGpsRoute(vehiclePlate, qFrom, qTo, congTyId, soHieu);
        if (skysoftRes.success && skysoftRes.points?.length > 0) {
          gpsPoints = skysoftRes.points;
          gpsStartTime = gpsPoints[0].time;
          gpsEndTime = gpsPoints[gpsPoints.length - 1].time;
          vehicleInfo = skysoftRes.vehicleInfo;
        } else {
          skysoftError = skysoftRes.error || 'Chưa tìm thấy tín hiệu GPS từ Skysoft';
        }
      }
    }

    // 4. Tính toán độ trùng khớp lộ trình giữa App và Skysoft GPS
    // Dùng estPoints (hoặc actPoints nếu có)
    const appPolyline = (estPoints.length > 0 ? estPoints : actPoints);
    const comparison = calculateRouteMatch(gpsPoints, appPolyline, pickupCoord, dropoffCoord);

    // 4.1. Lưu tỷ lệ khớp lộ trình vào CSDL
    if (comparison.matchPercent !== null && comparison.matchPercent > 0) {
      try {
        const pool = await getDbPool();
        await pool.request()
          .input('pct', comparison.matchPercent)
          .input('orderId', orderId)
          .query(`
            UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
            SET tyLeKhopLoTrinh = @pct
            WHERE orderId = @orderId
          `);
      } catch (saveErr) {
        console.warn('Lỗi lưu tỷ lệ khớp vào DB:', saveErr);
      }
    }

    // Tính km thực tế đo được từ GPS
    let gpsTotalKm = 0;
    if (gpsPoints.length > 1) {
      const firstKm = gpsPoints[0].km || 0;
      const lastKm = gpsPoints[gpsPoints.length - 1].km || 0;
      gpsTotalKm = parseFloat(Math.max(0, lastKm - firstKm).toFixed(2));
    }

    // 5. Chuẩn hóa HTML gốc từ GSM
    const fixedRawHtml = result.html
      .replace(/src="\/static\//g, `src="${GSM_PORTAL_URL}/static/`)
      .replace(/href="\/static\//g, `href="${GSM_PORTAL_URL}/static/`);

    const standaloneHtml = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Lộ trình đơn hàng ${orderId} - GSM Nam Thắng</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="${GSM_PORTAL_URL}/static/css/nt.css">
  <link rel="stylesheet" href="${GSM_PORTAL_URL}/static/leaflet/leaflet.css">
  <script src="${GSM_PORTAL_URL}/static/js/tailwind.js"></script>
  <script src="${GSM_PORTAL_URL}/static/leaflet/leaflet.js"></script>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin: 0; padding: 0;
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
      background: #F8FAFC; color: #0F172A;
      overflow-x: hidden;
    }
    .nt-modal-backdrop {
      position: relative !important; background: transparent !important;
      padding: 0 !important; inset: auto !important; display: block !important;
      backdrop-filter: none !important; z-index: 1 !important;
    }
    .nt-card {
      max-width: 100% !important; max-height: 100% !important;
      border-radius: 0 !important; box-shadow: none !important; border: none !important;
    }
    #order-map { min-height: 310px !important; height: 310px !important; border-radius: 8px; }
  </style>
</head>
<body>
  ${fixedRawHtml}
  <script>
    window.closeModal = function() {
      if (window.parent) {
        window.parent.postMessage({ type: 'CLOSE_GSM_MODAL' }, '*');
      }
    };
  </script>
</body>
</html>`;

    return NextResponse.json({
      success: true,
      orderId,
      market: currentMarket,
      html: standaloneHtml,
      appRoute: {
        pickup: pickupCoord,
        dropoff: dropoffCoord,
        estPoints,
        actPoints,
        distanceKm,
        orderTime: rawOrderTime,
      },
      cuocDongHo: cuocDongHo
        ? {
            id: cuocDongHo.id,
            soHieu: cuocDongHo.soHieu,
            bienSo: cuocDongHo.bienSo,
            batDau: cuocDongHo.batDau,
            ketThuc: cuocDongHo.ketThuc,
            ckBatDau: cuocDongHo.ckBatDau,
            ckKetThuc: cuocDongHo.ckKetThuc,
            kmCoKhach: cuocDongHo.kmCoKhach,
            thanhTien: cuocDongHo.thanhTien,
          }
        : null,
      gpsRoute: {
        vehiclePlate,
        vehicleInfo,
        pointsCount: gpsPoints.length,
        points: gpsPoints,
        startTime: gpsStartTime,
        endTime: gpsEndTime,
        gpsKm: gpsTotalKm,
        hasGpsData: gpsPoints.length > 0,
        error: skysoftError,
      },
      comparison: {
        ...comparison,
        kmApp: distanceKm,
        kmDongHo: cuocDongHo?.kmCoKhach ?? null,
        kmGps: gpsTotalKm > 0 ? gpsTotalKm : (cuocDongHo?.kmCoKhach ?? null),
        diffKm:
          distanceKm && cuocDongHo?.kmCoKhach
            ? parseFloat(Math.abs(cuocDongHo.kmCoKhach - distanceKm).toFixed(2))
            : null,
      },
    });
  } catch (error: any) {
    console.error('Lỗi khi lấy thông tin so sánh lộ trình Xanh SM:', error);
    return NextResponse.json(
      {
        success: false,
        message: error.message || 'Lỗi kết nối đến máy chủ GSM Nam Thắng.',
      },
      { status: 500 }
    );
  }
}
