/**
 * Service kết nối và tra cứu dữ liệu / lộ trình cuốc xe từ hệ thống điều hành taxi
 * Website: https://admin.nhaxeviet.vn/
 */

export interface GpsPoint {
  lat: number;
  lng: number;
  speed?: number;
  bear?: number;
  time?: string;
  phone?: string;
}

export interface TripRouteDetail {
  orderId: string;
  status?: string;
  pickup?: {
    address?: string;
    lat?: number | null;
    lng?: number | null;
  };
  dropoff?: {
    address?: string;
    lat?: number | null;
    lng?: number | null;
  };
  driver?: {
    phone?: string;
    soTai?: string;
    bienSo?: string;
  };
  client?: {
    name?: string;
    phone?: string;
  };
  fare?: string;
  distanceKm?: string;
  timeDat?: string;
  timeLen?: string;
  timeXuong?: string;
  points: GpsPoint[];
  webUrl: string;
}

import { getDbPool } from '@/lib/db';

interface SessionCacheEntry {
  cookie: string;
  expiresAt: number;
  baseUrl: string;
}

const sessionCacheByCompany = new Map<number, SessionCacheEntry>();

function normalizePortalBaseUrl(rawUrl?: string | null): string {
  let clean = (rawUrl || 'https://admin.nhaxeviet.vn').trim();
  if (!clean || clean.includes('dieuhanhtaxi.vn')) {
    clean = 'https://admin.nhaxeviet.vn';
  }
  clean = clean
    .replace(/\/account\/login\/?$/i, '')
    .replace(/\/login\/?$/i, '')
    .replace(/\/+$/, '');
  return clean || 'https://admin.nhaxeviet.vn';
}

/**
 * Lấy cấu hình tài khoản từ CSDL hoặc fallback về biến môi trường
 */
async function getEffectiveConfig(congTyId?: number) {
  let baseUrl = normalizePortalBaseUrl(process.env.DIEUHANHTAXI_BASE_URL);
  let username = process.env.DIEUHANHTAXI_USERNAME || 'adminrachgia';
  let password = process.env.DIEUHANHTAXI_PASSWORD || 'NamThang@@08';

  try {
    const pool = await getDbPool();
    const req = pool.request();
    let query = `
      SELECT TOP 1 baseUrl, tenDangNhap, matKhau
      FROM [checker-namthang].[dbo].[cauHinhDieuHanhTaxi]
      WHERE trangThai = 'ACTIVE' AND tenDangNhap IS NOT NULL AND tenDangNhap <> ''
    `;
    if (congTyId) {
      req.input('congTyId', congTyId);
      query += ` AND congTyId = @congTyId`;
    }
    query += ` ORDER BY id ASC`;
    const resCfg = await req.query(query);
    if (resCfg.recordset && resCfg.recordset.length > 0) {
      const cfg = resCfg.recordset[0];
      if (cfg.baseUrl) baseUrl = normalizePortalBaseUrl(cfg.baseUrl);
      if (cfg.tenDangNhap) username = cfg.tenDangNhap.trim();
      if (cfg.matKhau) password = cfg.matKhau.trim();
    }
  } catch (err) {
    console.warn('Cannot query cauHinhDieuHanhTaxi from DB, using fallback env:', err);
  }

  return { baseUrl, username, password };
}

/**
 * Đăng nhập vào hệ thống điều hành để lấy session cookie
 */
async function loginDieuHanhTaxi(congTyId?: number): Promise<SessionCacheEntry> {
  const { baseUrl, username, password } = await getEffectiveConfig(congTyId);
  const cacheKey = congTyId ?? 0;

  const loginUrl = `${baseUrl}/account/login`;

  const body = new URLSearchParams({
    username,
    password,
  });

  const res = await fetch(loginUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      Origin: baseUrl,
      Referer: loginUrl,
    },
    body: body.toString(),
    redirect: 'manual',
    cache: 'no-store',
  });

  const setCookie = res.headers.get('set-cookie');
  if (!setCookie) {
    throw new Error('Đăng nhập cổng điều hành thất bại: Không nhận được cookie');
  }

  // Tách cookie phiên làm việc (OPSWEB84SESSID=... hoặc PHPSESSID=...)
  const match = setCookie.match(/([A-Za-z0-9_]*SESSID=[^;]+)/i);
  const sessionCookie = match ? match[1] : setCookie.split(';')[0]?.trim();
  if (!sessionCookie || !sessionCookie.includes('=')) {
    throw new Error('Không tìm thấy session ID trong cookie đăng nhập');
  }

  const entry: SessionCacheEntry = {
    cookie: sessionCookie,
    expiresAt: Date.now() + 12 * 60 * 60 * 1000,
    baseUrl,
  };
  sessionCacheByCompany.set(cacheKey, entry);

  return entry;
}

/**
 * Lấy cookie hợp lệ (dùng cache nếu còn hạn)
 */
async function getValidSession(forceRefresh = false, congTyId?: number): Promise<SessionCacheEntry> {
  const cacheKey = congTyId ?? 0;
  const cached = sessionCacheByCompany.get(cacheKey);
  if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
    return cached;
  }
  return await loginDieuHanhTaxi(congTyId);
}

/**
 * Lấy chi tiết và danh sách tọa độ GPS lộ trình của cuốc xe theo Mã cuốc (Order ID)
 */
export async function getTripRouteFromDieuHanh(orderId: string, congTyId?: number): Promise<TripRouteDetail> {
  const cleanId = String(orderId).trim().replace(/^#/, '');

  if (!cleanId) {
    throw new Error('Mã cuốc xe (Order ID) không hợp lệ');
  }

  let session = await getValidSession(false, congTyId);
  let cookie = session.cookie;
  let baseUrl = session.baseUrl || normalizePortalBaseUrl(process.env.DIEUHANHTAXI_BASE_URL);

  // 1. Gọi API xem chi tiết cuốc xe: /request/detail?id=...
  let detailRes = await fetch(`${baseUrl}/request/detail?id=${cleanId}`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      Cookie: cookie,
    },
    cache: 'no-store',
  });

  // Nếu bị chuyển hướng về login (hết hạn session), thử login lại 1 lần
  if (detailRes.status === 302 || detailRes.status === 401 || detailRes.url.includes('/account/login')) {
    session = await getValidSession(true, congTyId);
    cookie = session.cookie;
    baseUrl = session.baseUrl || baseUrl;
    detailRes = await fetch(`${baseUrl}/request/detail?id=${cleanId}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Cookie: cookie,
      },
      cache: 'no-store',
    });
  }

  const detailHtml = await detailRes.text();

  // Kiểm tra cuốc có tồn tại hay không
  if (detailHtml.includes('Không tìm thấy chuyến đi này') || detailHtml.includes('dữ liệu không tồn tại')) {
    throw new Error(`Không tìm thấy chuyến đi mang mã #${cleanId} trên hệ thống điều hành`);
  }

  // 2. Phân tích bóc tách các trường từ HTML chi tiết
  const pickupAddress = (detailHtml.match(/id=["']item-address-pickup["']>([\s\S]*?)<\/span>/i) || [])[1]?.trim() || '';
  const coordsMatches = [...detailHtml.matchAll(/Tọa độ:\s*\[\s*([-\d.]+)\s*-\s*([-\d.]+)\s*\]/gi)];
  
  const pickupLat = coordsMatches[0] ? parseFloat(coordsMatches[0][1]) : null;
  const pickupLng = coordsMatches[0] ? parseFloat(coordsMatches[0][2]) : null;

  const destAddress = (detailHtml.match(/id=["']item-address-destination["']>([\s\S]*?)<\/span>/i) || [])[1]?.trim() || '';
  const destLat = coordsMatches[1] ? parseFloat(coordsMatches[1][1]) : null;
  const destLng = coordsMatches[1] ? parseFloat(coordsMatches[1][2]) : null;

  const phoneDriver = (detailHtml.match(/id=["']copy-phone-driver["']>([\s\S]*?)<\/span>/i) || [])[1]?.trim() || '';
  const taxiCode = (detailHtml.match(/id=["']copy-taxi-code["']>([\s\S]*?)<\/span>/i) || [])[1]?.trim() || '';
  const phoneClient = (detailHtml.match(/id=["']copy-phone-client["']>([\s\S]*?)<\/span>/i) || [])[1]?.trim() || '';

  const distanceMatch = detailHtml.match(/<span class=["']detail-item-label["']>Quãng đường<\/span>\s*<span class=["']detail-item-value["']>([\s\S]*?)<\/span>/i);
  const distanceKm = distanceMatch ? distanceMatch[1].trim() : '';

  const fareMatch = detailHtml.match(/<span class=["']detail-item-label["']>Tiền khách trả<\/span>\s*<span[^>]*>([\s\S]*?)<\/span>/i);
  const fare = fareMatch ? fareMatch[1].trim() : '';

  const timeDatMatch = detailHtml.match(/<span class=["']detail-item-label["']>Thời điểm đặt xe<\/span>\s*<span class=["']detail-item-value["']>([\s\S]*?)<\/span>/i);
  const timeLenMatch = detailHtml.match(/<span class=["']detail-item-label["']>Thời điểm lên xe<\/span>\s*<span class=["']detail-item-value["']>([\s\S]*?)<\/span>/i);
  const timeXuongMatch = detailHtml.match(/<span class=["']detail-item-label["']>Thời điểm xuống xe<\/span>\s*<span class=["']detail-item-value["']>([\s\S]*?)<\/span>/i);

  const timeDat = timeDatMatch ? timeDatMatch[1].trim() : '';
  const timeLen = timeLenMatch ? timeLenMatch[1].trim() : '';
  const timeXuong = timeXuongMatch ? timeXuongMatch[1].trim() : '';

  const statusMatch = detailHtml.match(/id=["']detail-current-status-badge["'][^>]*>([\s\S]*?)<\/span>/i);
  const status = statusMatch ? statusMatch[1].trim() : '';

  // 3. Gọi API lấy tọa độ GPS lộ trình: /request/log-map
  // Sử dụng timeLen & timeXuong hoặc timeDat
  const timeUpParam = encodeURIComponent(timeLen || timeDat);
  const timeOutParam = encodeURIComponent(timeXuong);
  const logMapUrl = `${baseUrl}/request/log-map?request_id=${cleanId}&phone_driver=${phoneDriver}&time_up=${timeUpParam}&time_out=${timeOutParam}`;

  let points: GpsPoint[] = [];
  try {
    const mapRes = await fetch(logMapUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Cookie: cookie,
      },
      cache: 'no-store',
    });

    if (mapRes.ok) {
      const mapText = await mapRes.text();
      if (mapText.trim().startsWith('[')) {
        const rawPoints = JSON.parse(mapText);
        if (Array.isArray(rawPoints)) {
          points = rawPoints
            .filter((p: any) => p && typeof p.lat === 'number' && typeof p.lng === 'number' && p.lat !== 0 && p.lng !== 0)
            .map((p: any) => ({
              lat: Number(p.lat),
              lng: Number(p.lng),
              speed: typeof p.speed === 'number' ? Math.round(p.speed * 10) / 10 : undefined,
              bear: typeof p.bear === 'number' ? Math.round(p.bear) : undefined,
              time: p.time ? String(p.time) : undefined,
              phone: p.phone ? String(p.phone) : undefined,
            }));
        }
      }
    }
  } catch (err) {
    console.error('Lỗi khi fetch GPS log-map:', err);
  }

  // Nếu không có points nhưng có pickup & dropoff coordinates
  if (points.length === 0 && pickupLat && pickupLng) {
    points.push({ lat: pickupLat, lng: pickupLng, time: timeLen || timeDat });
    if (destLat && destLng) {
      points.push({ lat: destLat, lng: destLng, time: timeXuong });
    }
  }

  return {
    orderId: cleanId,
    status,
    pickup: {
      address: pickupAddress,
      lat: pickupLat,
      lng: pickupLng,
    },
    dropoff: {
      address: destAddress,
      lat: destLat,
      lng: destLng,
    },
    driver: {
      phone: phoneDriver,
      soTai: taxiCode,
    },
    client: {
      phone: phoneClient,
    },
    fare,
    distanceKm,
    timeDat,
    timeLen,
    timeXuong,
    points,
    webUrl: `${baseUrl}/request?request_id=${cleanId}`,
  };
}
