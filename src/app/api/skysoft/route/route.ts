import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';

function normalizePlate(plate: string): string {
  if (!plate) return '';
  return plate.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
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

async function loginSkysoft(config: { tenDangNhap: string; matKhau: string }) {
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
    throw new Error(`Đăng nhập Skysoft thất bại: ${loginJson.errorMessage || loginJson.m || 'Sai tài khoản hoặc mật khẩu'}`);
  }

  const token = decodeURIComponent(loginJson.tokenID);

  const skyHeaders = {
    'Content-Type': 'application/json',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Cookie': cookieHeader,
    'Referer': 'https://go.skysoft.vn/',
    'Origin': 'https://go.skysoft.vn',
  };

  // Lấy danh sách xe: Không truyền showAll: true vì Skysoft sẽ trả về rỗng
  const listVehicleRes = await fetch('https://go.skysoft.vn/rest/app/vehicle/listVehicles', {
    method: 'POST',
    headers: skyHeaders,
    body: JSON.stringify({ token }),
  });

  const listVehicleJson = await listVehicleRes.json();
  const vehicles: any[] = listVehicleJson.vehicles || [];

  return { token, cookieHeader, skyHeaders, vehicles };
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const { bienSo, soTai, tuNgay, denNgay, congTyId } = body;

    if (!bienSo && !soTai) {
      return NextResponse.json({ success: false, error: 'Thiếu biển số xe (BKS) hoặc số tài' }, { status: 400 });
    }
    if (!tuNgay || !denNgay) {
      return NextResponse.json({ success: false, error: 'Thiếu mốc thời gian đi/đến thực tế' }, { status: 400 });
    }

    const cleanBienSo = normalizePlate(bienSo || '');
    const cleanSoTai = normalizePlate(soTai || '');

    // 1. Lấy tất cả cấu hình Skysoft đang ACTIVE
    const pool = await getDbPool();
    const allCfgRes = await pool.request().query(`
      SELECT congTyId, tenDangNhap, matKhau, ghiChu 
      FROM [checker-namthang].[dbo].[cauHinhSkysoft] 
      WHERE matKhau IS NOT NULL AND LEN(matKhau) > 0 AND trangThai = 'ACTIVE'
    `);

    const allConfigs = allCfgRes.recordset || [];
    if (allConfigs.length === 0) {
      return NextResponse.json({
        success: false,
        error: 'Chưa cấu hình tài khoản/mật khẩu Skysoft trong hệ thống. Vui lòng vào menu "Quản lý tài khoản" -> Tab "Cấu hình Skysoft GPS" để nhập thông tin.',
        needsConfig: true,
      });
    }

    // Xác định thứ tự ưu tiên tài khoản:
    // Nếu xe Phú Quốc (soTai PQ... hoặc BKS thuộc PQ): ưu tiên tài khoản namthangpq
    const isPhuQuoc = cleanSoTai.startsWith('PQ') || (bienSo && String(bienSo).toUpperCase().startsWith('PQ')) || cleanBienSo.includes('99H');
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
    let activeConfig: any = null;
    let activeSession: any = null;
    let lastError: string = '';

    // 2. Thử lần lượt các tài khoản Skysoft cho đến khi tìm thấy xe
    for (const cfg of sortedConfigs) {
      try {
        const session = await loginSkysoft(cfg);
        const vehs = session.vehicles;
        if (vehs && vehs.length > 0) {
          const found = vehs.find((v: any) => {
            const p1 = normalizePlate(v.plateNo || v.registerNo || '');
            const p2 = normalizePlate(v.vehicleNo || '');
            const code = normalizePlate(v.vehicleCode || '');

            // Khớp theo biển số
            if (cleanBienSo && (p1.includes(cleanBienSo) || cleanBienSo.includes(p1) || p2.includes(cleanBienSo) || cleanBienSo.includes(p2))) {
              return true;
            }
            // Khớp theo số tài
            if (cleanSoTai && (p2.includes(cleanSoTai) || cleanSoTai.includes(p2) || p1.includes(cleanSoTai) || cleanSoTai.includes(p1))) {
              return true;
            }
            return false;
          });

          if (found) {
            targetVehicle = found;
            activeConfig = cfg;
            activeSession = session;
            break;
          }
        }
      } catch (err: any) {
        lastError = err.message;
      }
    }

    if (!targetVehicle || !activeSession) {
      return NextResponse.json({
        success: false,
        error: `Không tìm thấy xe ${bienSo || soTai} trong danh mục xe Skysoft của các tài khoản đơn vị (${sortedConfigs.map(c => c.tenDangNhap).join(', ')}). ${lastError ? `Lỗi: ${lastError}` : ''}`,
      });
    }

    // 3. Chuẩn bị tham số thời gian theo định dạng chuẩn Skysoft: YYYY-MM-DDTHH:mm:ss+0700
    const parseToSkysoftDate = (dInput: any): string => {
      if (!dInput) return '';
      const pad = (n: number) => n.toString().padStart(2, '0');
      const s = String(dInput).trim();

      if (s.includes('+0700')) return s;
      if (s.includes('+07:00')) return s.replace('+07:00', '+0700');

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
    };

    const fromDateStr = parseToSkysoftDate(tuNgay);
    const toDateStr = parseToSkysoftDate(denNgay);

    // 4. Lấy lịch sử hành trình từ /rest/app/v3/history
    const historyPayload = {
      condition: 'OTH',
      fromDate: fromDateStr,
      toDate: toDateStr,
      plateNo: targetVehicle.plateNo || bienSo,
      vehicleID: targetVehicle.vehicleID,
      token: activeSession.token,
    };

    const historyRes = await fetch('https://go.skysoft.vn/rest/app/v3/history', {
      method: 'POST',
      headers: activeSession.skyHeaders,
      body: JSON.stringify(historyPayload),
    });

    const historyJson = await historyRes.json();
    if (historyJson.errorMessage) {
      return NextResponse.json({
        success: false,
        error: `Skysoft báo lỗi lịch sử: ${historyJson.errorMessage}`,
      });
    }

    // 5. Map kết quả trả về
    const positions = historyJson.positions || [];
    const checkPoints = historyJson.checkPoints || [];
    const summary = historyJson.summary || null;

    const points = positions.map((pt: any, index: number) => ({
      index: index + 1,
      lat: pt.y,
      lng: pt.x,
      speed: Math.round(pt.currentSpeed ?? 0),
      time: pt.gpsDate || pt.createDate || '',
      engineOn: pt.engineState === 'ON',
      km: pt.distance ? pt.distance / 1000 : 0,
      address: '',
    })).filter((p: any) => p.lat && p.lng);

    const formattedCheckPoints = checkPoints.map((cp: any, index: number) => ({
      index: index + 1,
      lat: cp.y,
      lng: cp.x,
      time: cp.date || '',
      speed: cp.currentSpeed ?? 0,
      amount: cp.amount ?? 0,
      km: cp.km ? (cp.km / 1000).toFixed(1) : 0,
      stopDuration: cp.stopDuration ?? 0,
      engineState: cp.engineState || 'ON',
    }));

    return NextResponse.json({
      success: true,
      data: {
        bienSo: targetVehicle.plateNo || bienSo,
        soTai: targetVehicle.vehicleNo || soTai,
        vehicleID: targetVehicle.vehicleID,
        vehicleNo: targetVehicle.vehicleNo,
        staffName: targetVehicle.staffName,
        fromDate: fromDateStr,
        toDate: toDateStr,
        pointsCount: points.length,
        points,
        checkPoints: formattedCheckPoints,
        summary,
        skysoftAccount: activeConfig.tenDangNhap,
      },
    });
  } catch (err: any) {
    console.error('Error fetching Skysoft route:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
