import { getDbPool } from '@/lib/db';
import sql from 'mssql';
import crypto from 'crypto';

export interface GPSPoint {
  index: number;
  lat: number;
  lng: number;
  speed: number;
  time: string;
  engineOn: boolean;
  km: number;
  address?: string;
}

export interface RouteMatchResult {
  matchPercent: number; // Tỷ lệ trùng khớp % (0 - 100)
  matchedPoints: number; // Số điểm GPS nằm trong phạm vi lộ trình App
  totalPoints: number; // Tổng số điểm GPS thực tế
  avgDistanceMeters: number; // Khoảng cách lệch trung bình (mét)
  maxDistanceMeters: number; // Khoảng cách lệch lớn nhất (mét)
  pickupDistanceMeters: number | null; // Độ lệch điểm đón (mét)
  dropoffDistanceMeters: number | null; // Độ lệch điểm trả (mét)
  evaluation: 'EXCELLENT' | 'GOOD' | 'FAIR' | 'POOR';
  evaluationText: string;
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

// Tính khoảng cách giữa hai tọa độ địa lý theo công thức Haversine (mét)
export function getDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000; // Bán kính trái đất (mét)
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Khoảng cách từ điểm P tới đoạn thẳng nối 2 điểm A và B (mét)
export function distToSegmentMeters(
  pLat: number,
  pLng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const midLat = (aLat + bLat) / 2;
  const latFactor = 111139; // mét / độ vĩ tuyến
  const lngFactor = 111139 * Math.cos(toRad(midLat));

  const px = (pLng - aLng) * lngFactor;
  const py = (pLat - aLat) * latFactor;
  const bx = (bLng - aLng) * lngFactor;
  const by = (bLat - aLat) * latFactor;

  const l2 = bx * bx + by * by;
  if (l2 === 0) return Math.sqrt(px * px + py * py);

  let t = (px * bx + py * by) / l2;
  t = Math.max(0, Math.min(1, t));

  const projX = t * bx;
  const projY = t * by;

  const dx = px - projX;
  const dy = py - projY;
  return Math.sqrt(dx * dx + dy * dy);
}

// Khoảng cách ngắn nhất từ một điểm tới một đường polyline
export function minDistanceToPolyline(pLat: number, pLng: number, polyline: [number, number][]): number {
  if (!polyline || polyline.length === 0) return Infinity;
  if (polyline.length === 1) {
    return getDistanceMeters(pLat, pLng, polyline[0][0], polyline[0][1]);
  }

  let minD = Infinity;
  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i];
    const b = polyline[i + 1];
    const d = distToSegmentMeters(pLat, pLng, a[0], a[1], b[0], b[1]);
    if (d < minD) minD = d;
  }
  return minD;
}

// Tính toán độ khớp % giữa lộ trình GPS thực tế và lộ trình App
export function calculateRouteMatch(
  gpsPoints: GPSPoint[],
  appPolyline: [number, number][],
  pickupCoord?: [number, number] | null,
  dropoffCoord?: [number, number] | null,
  toleranceMeters: number = 75
): RouteMatchResult {
  if (!gpsPoints || gpsPoints.length === 0 || !appPolyline || appPolyline.length === 0) {
    return {
      matchPercent: 0,
      matchedPoints: 0,
      totalPoints: gpsPoints ? gpsPoints.length : 0,
      avgDistanceMeters: 0,
      maxDistanceMeters: 0,
      pickupDistanceMeters: null,
      dropoffDistanceMeters: null,
      evaluation: 'POOR',
      evaluationText: 'Không đủ dữ liệu tọa độ để so sánh',
    };
  }

  let totalDist = 0;
  let maxDist = 0;
  let matchScore = 0;
  let pointsNearRoute = 0;

  for (const pt of gpsPoints) {
    const d = minDistanceToPolyline(pt.lat, pt.lng, appPolyline);
    totalDist += d;
    if (d > maxDist) maxDist = d;

    if (d <= toleranceMeters) {
      matchScore += 1;
      pointsNearRoute += 1;
    } else if (d <= toleranceMeters * 2.5) {
      // Cho điểm từng phần nếu trong khoảng 75m - 187m
      const ratio = 1 - (d - toleranceMeters) / (toleranceMeters * 1.5);
      matchScore += Math.max(0, ratio * 0.7);
    }
  }

  const matchPercent = Math.min(100, Math.max(0, (matchScore / gpsPoints.length) * 100));
  const avgDistance = Math.round(totalDist / gpsPoints.length);

  // Tính sai lệch vị trí đón và vị trí trả
  let pickupDistance: number | null = null;
  let dropoffDistance: number | null = null;

  if (pickupCoord && gpsPoints.length > 0) {
    pickupDistance = Math.round(getDistanceMeters(pickupCoord[0], pickupCoord[1], gpsPoints[0].lat, gpsPoints[0].lng));
  }
  if (dropoffCoord && gpsPoints.length > 0) {
    const lastGps = gpsPoints[gpsPoints.length - 1];
    dropoffDistance = Math.round(getDistanceMeters(dropoffCoord[0], dropoffCoord[1], lastGps.lat, lastGps.lng));
  }

  let evaluation: 'EXCELLENT' | 'GOOD' | 'FAIR' | 'POOR' = 'POOR';
  let evaluationText = 'Lệch lộ trình đáng kể (xe chạy tuyến đường khác)';

  const roundedPercent = parseFloat(matchPercent.toFixed(1));

  if (roundedPercent >= 88) {
    evaluation = 'EXCELLENT';
    evaluationText = 'Rất khớp (Xe đi hoàn toàn đúng lộ trình App)';
  } else if (roundedPercent >= 75) {
    evaluation = 'GOOD';
    evaluationText = 'Khớp tốt (Đúng lộ trình, có sai số GPS nhẹ)';
  } else if (roundedPercent >= 55) {
    evaluation = 'FAIR';
    evaluationText = 'Khớp một phần (Có đoạn rẽ nhánh hoặc đường vòng)';
  }

  return {
    matchPercent: roundedPercent,
    matchedPoints: pointsNearRoute,
    totalPoints: gpsPoints.length,
    avgDistanceMeters: avgDistance,
    maxDistanceMeters: Math.round(maxDist),
    pickupDistanceMeters: pickupDistance,
    dropoffDistanceMeters: dropoffDistance,
    evaluation,
    evaluationText,
  };
}

function normalizePlate(plate: string): string {
  if (!plate) return '';
  return plate.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

function parseToSkysoftDate(dInput: any): string {
  if (!dInput) return '';
  const pad = (n: number) => n.toString().padStart(2, '0');
  const s = String(dInput).trim();

  // Định dạng DD/MM/YYYY HH:mm:ss hoặc DD/MM/YYYY HH:mm
  const vnMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (vnMatch) {
    const day = parseInt(vnMatch[1], 10);
    const month = parseInt(vnMatch[2], 10);
    const year = parseInt(vnMatch[3], 10);
    const hour = vnMatch[4] ? parseInt(vnMatch[4], 10) : 0;
    const minute = vnMatch[5] ? parseInt(vnMatch[5], 10) : 0;
    const second = vnMatch[6] ? parseInt(vnMatch[6], 10) : 0;
    return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}+0700`;
  }

  // Định dạng ISO: YYYY-MM-DD
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (isoMatch) {
    const year = parseInt(isoMatch[1], 10);
    const month = parseInt(isoMatch[2], 10);
    const day = parseInt(isoMatch[3], 10);
    const hour = isoMatch[4] ? parseInt(isoMatch[4], 10) : 0;
    const minute = isoMatch[5] ? parseInt(isoMatch[5], 10) : 0;
    const second = isoMatch[6] ? parseInt(isoMatch[6], 10) : 0;
    return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}+0700`;
  }

  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}:${pad(parsed.getSeconds())}+0700`;
  }

  return s;
}

function parseCookiesFromRes(res: Response): string {
  const setCookies = (res.headers as any).getSetCookie
    ? (res.headers as any).getSetCookie()
    : [res.headers.get('set-cookie')];

  const cookieMap: Record<string, string> = {};
  for (const sc of setCookies) {
    if (!sc) continue;
    const parts = sc.split(';');
    for (const p of parts) {
      const [k, v] = p.trim().split('=');
      if (k && v && !['path', 'expires', 'domain', 'httponly', 'samesite', 'secure', 'max-age'].includes(k.toLowerCase())) {
        cookieMap[k] = v;
      }
    }
  }
  return Object.entries(cookieMap).map(([k, v]) => `${k}=${v}`).join('; ');
}

export async function getSkysoftGpsRoute(
  bienSo: string,
  tuNgay: string,
  denNgay: string,
  congTyId?: number | null,
  soHieu?: string | null
): Promise<{ success: boolean; points: GPSPoint[]; error?: string; vehicleInfo?: any }> {
  try {
    const pool = await getDbPool();

    // 1. Lấy tất cả cấu hình Skysoft đang ACTIVE
    const allCfgRes = await pool.request().query(`
      SELECT congTyId, tenDangNhap, matKhau, ghiChu 
      FROM [checker-namthang].[dbo].[cauHinhSkysoft] 
      WHERE matKhau IS NOT NULL AND LEN(matKhau) > 0 AND trangThai = 'ACTIVE'
    `);

    const allConfigs = allCfgRes.recordset || [];
    if (allConfigs.length === 0) {
      return { success: false, points: [], error: 'Chưa cấu hình tài khoản Skysoft GPS' };
    }

    const cleanBienSo = normalizePlate(bienSo || '');
    const cleanSoHieu = soHieu ? normalizePlate(soHieu) : '';

    // Sắp xếp ưu tiên:
    // Nếu xe Phú Quốc (soHieu PQ... hoặc bienSo PQ... hoặc chứa 68G / 99H hoặc congTyId === 6): ưu tiên tài khoản có chứa 'pq'
    const isPhuQuoc = cleanSoHieu.startsWith('PQ') ||
                      cleanBienSo.startsWith('PQ') ||
                      cleanBienSo.includes('68G') ||
                      cleanBienSo.includes('99H') ||
                      congTyId === 6;

    const sortedConfigs = [...allConfigs].sort((a, b) => {
      const aUser = (a.tenDangNhap || '').toLowerCase();
      const bUser = (b.tenDangNhap || '').toLowerCase();
      if (isPhuQuoc) {
        if (aUser.includes('pq') && !bUser.includes('pq')) return -1;
        if (!aUser.includes('pq') && bUser.includes('pq')) return 1;
      } else {
        if (congTyId && a.congTyId === congTyId) return -1;
        if (congTyId && b.congTyId === congTyId) return 1;
        if (aUser.includes('rg') && !bUser.includes('rg')) return -1;
        if (!aUser.includes('rg') && bUser.includes('rg')) return 1;
      }
      return 0;
    });

    let targetVehicle: any = null;
    let targetConfig: any = null;
    let targetToken: string = '';
    let targetCookieHeader: string = '';
    let targetSkyHeaders: Record<string, string> = {};
    let lastError = '';

    for (const config of sortedConfigs) {
      try {
        const loginPayload = {
          userName: config.tenDangNhap.trim(),
          password: config.matKhau.trim(),
          deviceID: crypto.randomUUID(),
          deviceName: 'AppChecker',
          deviceModel: 'Browser',
          deviceBrand: 'Web',
          appOs: 'web',
          osVersion: '120.0',
          appVersion: '173',
        };

        const loginRes = await fetch('https://go.skysoft.vn/rest/win/v2/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          },
          body: JSON.stringify(loginPayload),
        });

        const cookieHeader = parseCookiesFromRes(loginRes);
        const loginJson = await loginRes.json();
        const isOk = loginJson.loginState === 'OK' || loginJson.actionResult === 'OK' || loginJson.c === 'OK' || Boolean(loginJson.tokenID);
        if (!isOk || !loginJson.tokenID) {
          lastError = loginJson.errorMessage || 'Sai thông tin đăng nhập';
          continue;
        }

        const token = decodeURIComponent(loginJson.tokenID);
        const skyHeaders = {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Cookie': cookieHeader,
          'Referer': 'https://go.skysoft.vn/',
          'Origin': 'https://go.skysoft.vn',
        };

        const listVehicleRes = await fetch('https://go.skysoft.vn/rest/app/vehicle/listVehicles', {
          method: 'POST',
          headers: skyHeaders,
          body: JSON.stringify({ token }),
        });

        const listVehicleJson = await listVehicleRes.json();
        const vehicles: any[] = listVehicleJson.vehicles || [];

        const found = vehicles.find((v: any) => {
          const p1 = normalizePlate(v.plateNo || v.registerNo || '');
          const p2 = normalizePlate(v.vehicleNo || '');
          const code = normalizePlate(v.vehicleCode || '');

          const matchPlate = Boolean(
            cleanBienSo.length >= 4 && (
              (p1.length >= 4 && (p1.includes(cleanBienSo) || cleanBienSo.includes(p1))) ||
              (p2.length >= 4 && (p2.includes(cleanBienSo) || cleanBienSo.includes(p2))) ||
              (code.length >= 4 && (code.includes(cleanBienSo) || cleanBienSo.includes(code)))
            )
          );

          const matchSoHieu = Boolean(
            cleanSoHieu.length >= 3 && (
              (p1.length >= 3 && (p1.includes(cleanSoHieu) || cleanSoHieu.includes(p1))) ||
              (p2.length >= 3 && (p2.includes(cleanSoHieu) || cleanSoHieu.includes(p2))) ||
              (code.length >= 3 && (code.includes(cleanSoHieu) || cleanSoHieu.includes(code)))
            )
          );

          return matchPlate || matchSoHieu;
        });

        if (found) {
          targetVehicle = found;
          targetConfig = config;
          targetToken = token;
          targetCookieHeader = cookieHeader;
          targetSkyHeaders = skyHeaders;
          break;
        }
      } catch (e: any) {
        lastError = e?.message || '';
      }
    }

    if (!targetVehicle) {
      return { 
        success: false, 
        points: [], 
        error: `Không tìm thấy xe ${bienSo || soHieu} trong danh mục Skysoft của các tài khoản (${sortedConfigs.map(c => c.tenDangNhap).join(', ')})${lastError ? ` - ${lastError}` : ''}` 
      };
    }

    // 4. Lấy lịch sử hành trình
    const fromDateStr = parseToSkysoftDate(tuNgay);
    const toDateStr = parseToSkysoftDate(denNgay);

    const historyPayload = {
      condition: 'OTH',
      fromDate: fromDateStr,
      toDate: toDateStr,
      plateNo: targetVehicle.plateNo || bienSo,
      vehicleID: targetVehicle.vehicleID,
      token: targetToken,
    };

    const historyRes = await fetch('https://go.skysoft.vn/rest/app/v3/history', {
      method: 'POST',
      headers: targetSkyHeaders,
      body: JSON.stringify(historyPayload),
    });

    const historyJson = await historyRes.json();
    if (historyJson.errorMessage) {
      return { success: false, points: [], error: historyJson.errorMessage };
    }

    const positions = historyJson.positions || [];
    const points: GPSPoint[] = positions
      .map((pt: any, index: number) => ({
        index: index + 1,
        lat: pt.y,
        lng: pt.x,
        speed: Math.round(pt.currentSpeed ?? 0),
        time: pt.gpsDate || pt.createDate || '',
        engineOn: pt.engineState === 'ON',
        km: pt.distance ? pt.distance / 1000 : 0,
        address: '',
      }))
      .filter((p: any) => p.lat && p.lng);

    return {
      success: true,
      points,
      vehicleInfo: {
        plateNo: targetVehicle.plateNo,
        vehicleNo: targetVehicle.vehicleNo,
        staffName: targetVehicle.staffName,
        tenDangNhap: targetConfig?.tenDangNhap,
      },
    };
  } catch (err: any) {
    return { success: false, points: [], error: err?.message || 'Lỗi kết nối Skysoft' };
  }
}
