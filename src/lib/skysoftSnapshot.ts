import { getDbPool } from '@/lib/db';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import sql from 'mssql';
import crypto from 'crypto';

export function formatSkysoftDate(dStr: any): string {
  if (!dStr) return '—';
  try {
    if (dStr instanceof Date && !isNaN(dStr.getTime())) {
      const pad = (n: number) => n.toString().padStart(2, '0');
      // mssql returns DATETIME columns as UTC Date objects matching the raw SQL clock
      return `${pad(dStr.getUTCDate())}/${pad(dStr.getUTCMonth() + 1)}/${dStr.getUTCFullYear()} ${pad(dStr.getUTCHours())}:${pad(dStr.getUTCMinutes())}:${pad(dStr.getUTCSeconds())}`;
    }
    const s = String(dStr).trim();
    if (s.includes('T')) {
      const parts = s.split('T');
      const dParts = parts[0].split('-');
      const tPart = parts[1].replace('+0700', '').replace('Z', '').split('.')[0].trim();
      if (dParts.length === 3) {
        return `${dParts[2]}/${dParts[1]}/${dParts[0]} ${tPart}`;
      }
    }
    // Format YYYY-MM-DD HH:mm:ss
    if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}/.test(s)) {
      const [datePart, timePart] = s.split(/\s+/);
      const [y, m, d] = datePart.split('-');
      return `${d}/${m}/${y} ${timePart.slice(0, 8)}`;
    }
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      const pad = (n: number) => n.toString().padStart(2, '0');
      return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }
    return s;
  } catch {
    return String(dStr);
  }
}

export function getCaThreshold(caDoiSoatStr?: string | null): { thresholdDate: Date; thresholdDisplay: string; startDisplay: string } {
  const pad = (n: number) => n.toString().padStart(2, '0');
  let y: number, m: number, d: number;

  if (caDoiSoatStr && caDoiSoatStr.includes('-')) {
    const parts = caDoiSoatStr.split('-').map(Number);
    y = parts[0];
    m = parts[1];
    d = parts[2];
  } else {
    const vnNow = new Date(Date.now() + 7 * 3600 * 1000);
    y = vnNow.getUTCFullYear();
    m = vnNow.getUTCMonth() + 1;
    d = vnNow.getUTCDate();
  }

  const startDisplay = `05:00 ${pad(d)}/${pad(m)}/${y}`;
  const nextUtc = new Date(Date.UTC(y, m - 1, d + 1));
  const nextY = nextUtc.getUTCFullYear();
  const nextM = nextUtc.getUTCMonth() + 1;
  const nextD = nextUtc.getUTCDate();
  const thresholdDisplay = `05:00 ${pad(nextD)}/${pad(nextM)}/${nextY}`;
  const thresholdDate = new Date(`${nextY}-${pad(nextM)}-${pad(nextD)}T05:00:00+07:00`);

  return { thresholdDate, thresholdDisplay, startDisplay };
}

let midnightTimerStarted = false;
let lastPurgedDateStr = '';

function startMidnightPurgeTimer() {
  if (midnightTimerStarted) return;
  midnightTimerStarted = true;
  setInterval(async () => {
    try {
      const now = new Date();
      const pad = (n: number) => n.toString().padStart(2, '0');
      const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      if (lastPurgedDateStr !== todayStr) {
        const pool = await getDbPool();
        await pool.request().query(`
          IF OBJECT_ID('[checker-namthang].[dbo].[skysoftGpsSnapshot]', 'U') IS NOT NULL
          BEGIN
            DELETE FROM [checker-namthang].[dbo].[skysoftGpsSnapshot]
            WHERE thoiDiemChup < CAST(CAST(GETDATE() AS DATE) AS DATETIME);
          END
        `);
        lastPurgedDateStr = todayStr;
      }
    } catch (err) {
      // Ignore background timer errors
    }
  }, 60 * 1000);
}

export async function ensureSnapshotTable(pool: any) {
  startMidnightPurgeTimer();
  try {
    await pool.request().query(`
      IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'skysoftGpsSnapshot')
      BEGIN
        CREATE TABLE [checker-namthang].[dbo].[skysoftGpsSnapshot] (
          id INT IDENTITY(1,1) PRIMARY KEY,
          caDoiSoat VARCHAR(20) NOT NULL,
          congTyId INT NULL,
          bks NVARCHAR(50) NOT NULL,
          soTai NVARCHAR(50) NULL,
          dongHoGps NVARCHAR(50) NULL,
          rawGpsDate VARCHAR(50) NULL,
          ngayCapNhat NVARCHAR(50) NULL,
          trangThai NVARCHAR(50) NOT NULL,
          thoiDiemChup DATETIME NOT NULL DEFAULT GETDATE(),
          nguoiTao NVARCHAR(100) NULL
        );
        CREATE INDEX IX_skysoftGpsSnapshot_ca ON [checker-namthang].[dbo].[skysoftGpsSnapshot] (caDoiSoat);
      END
      ELSE
      BEGIN
        -- Qua 00h tự động xóa toàn bộ dữ liệu chụp từ các ngày trước đó để bảng không bị phình to
        DELETE FROM [checker-namthang].[dbo].[skysoftGpsSnapshot]
        WHERE thoiDiemChup < CAST(CAST(GETDATE() AS DATE) AS DATETIME);
      END
    `);
  } catch (e) {
    console.error('Error creating/cleaning table skysoftGpsSnapshot:', e);
  }
}

export async function captureSkysoftGpsSnapshot(
  caDoiSoat: string,
  congTyId?: number | null,
  nguoiTao: string = 'Checker System'
) {
  if (!caDoiSoat) return null;
  const pool = await getDbPool();
  await ensureSnapshotTable(pool);

  // 1. Xóa ngay toàn bộ dữ liệu snapshot cũ của công ty (hoặc toàn bộ nếu Admin chụp) trước khi chụp lại mới
  const delReq = pool.request();
  delReq.input('ca', sql.VarChar(20), caDoiSoat);
  delReq.input('cid', sql.Int, congTyId || null);
  await delReq.query(`
    IF @cid IS NOT NULL
    BEGIN
      DELETE FROM [checker-namthang].[dbo].[skysoftGpsSnapshot]
      WHERE congTyId = @cid OR congTyId IS NULL;
    END
    ELSE
    BEGIN
      TRUNCATE TABLE [checker-namthang].[dbo].[skysoftGpsSnapshot];
    END
  `);

  // 2. Lấy danh sách cấu hình tài khoản Skysoft cần chụp
  const req = pool.request();
  let where = "cfg.trangThai = 'ACTIVE' AND cfg.tenDangNhap IS NOT NULL AND cfg.tenDangNhap <> ''";
  if (congTyId) {
    where += ' AND cfg.congTyId = @cid';
    req.input('cid', sql.Int, congTyId);
  }

  const cfgRes = await req.query(`
    SELECT cfg.tenDangNhap, cfg.matKhau, cfg.congTyId, c.tenCongTy
    FROM [checker-namthang].[dbo].[cauHinhSkysoft] cfg
    JOIN [checker-namthang].[dbo].[congTy] c ON cfg.congTyId = c.id
    WHERE ${where}
    ORDER BY cfg.id ASC
  `);

  if (!cfgRes.recordset || cfgRes.recordset.length === 0) {
    console.warn('Không tìm thấy tài khoản Skysoft để chụp snapshot GPS');
    invalidateCheckerCache(caDoiSoat);
    return null;
  }

  const { thresholdDate } = getCaThreshold(caDoiSoat);
  const thresholdMs = thresholdDate.getTime();

  let totalCaptured = 0;
  let totalMatTinHieu = 0;
  let totalBinhThuong = 0;

  for (const config of cfgRes.recordset) {
    try {
      const loginRes = await fetch('https://go.skysoft.vn/rest/win/v2/login', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userName: config.tenDangNhap.trim(),
          password: config.matKhau.trim(),
          deviceID: crypto.randomUUID(),
          deviceName: 'AppChecker',
          appOs: 'web',
          appVersion: '173',
        }),
      });

      const setCookies = (loginRes.headers as any).getSetCookie
        ? (loginRes.headers as any).getSetCookie()
        : [loginRes.headers.get('set-cookie')];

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
      const cookieHeader = Object.entries(cookieMap).map(([k, v]) => `${k}=${v}`).join('; ');

      const loginJson = await loginRes.json();
      const token = decodeURIComponent(loginJson.tokenID || '');
      if (!token) continue;

      const skyHeaders = {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Cookie': cookieHeader,
        'Referer': 'https://go.skysoft.vn/',
        'Origin': 'https://go.skysoft.vn',
      };

      const listRes = await fetch('https://go.skysoft.vn/rest/app/vehicle/listVehicles', {
        method: 'POST',
        cache: 'no-store',
        headers: skyHeaders,
        body: JSON.stringify({ token }),
      });
      const listJson = await listRes.json();
      const rawVehicles: any[] = listJson.vehicles || [];
      if (rawVehicles.length === 0) continue;

      const snapshotItems = rawVehicles.map((v: any) => {
        const bks = (v.plateNo || v.registerNo || '').trim();
        const soTai = (v.vehicleNo || '').trim();
        const rawGpsDate = v.gpsDate || '';
        const rawUpdateDate = v.updateDate || '';
        const dongHoGps = formatSkysoftDate(rawGpsDate);
        const ngayCapNhat = formatSkysoftDate(rawUpdateDate);

        let isMatTinHieu = false;
        if (rawGpsDate) {
          const gpsTime = new Date(rawGpsDate).getTime();
          if (isNaN(gpsTime) || gpsTime < thresholdMs) {
            isMatTinHieu = true;
          }
        } else {
          isMatTinHieu = true;
        }

        const trangThai = isMatTinHieu ? 'Mất tín hiệu' : 'Bình thường';

        return {
          bks,
          soTai,
          dongHoGps,
          rawGpsDate,
          ngayCapNhat,
          trangThai,
        };
      }).filter((x: any) => Boolean(x.bks));

      if (snapshotItems.length === 0) continue;

      const jsonPayload = JSON.stringify(
        snapshotItems.map((item: any) => ({
          bks: item.bks,
          soTai: item.soTai,
          dh: item.dongHoGps,
          rawGps: item.rawGpsDate,
          rawUp: item.ngayCapNhat,
          tt: item.trangThai,
        }))
      );

      const syncReq = pool.request();
      syncReq.input('ca', sql.VarChar(20), caDoiSoat);
      syncReq.input('cid', sql.Int, config.congTyId || null);
      syncReq.input('nt', sql.NVarChar(100), nguoiTao);
      syncReq.input('jsonPayload', sql.NVarChar(sql.MAX), jsonPayload);

      await syncReq.query(`
        DELETE FROM [checker-namthang].[dbo].[skysoftGpsSnapshot]
        WHERE congTyId = @cid
           OR bks IN (SELECT j.bks FROM OPENJSON(@jsonPayload) WITH (bks NVARCHAR(50)) j);

        INSERT INTO [checker-namthang].[dbo].[skysoftGpsSnapshot]
          (caDoiSoat, congTyId, bks, soTai, dongHoGps, rawGpsDate, ngayCapNhat, trangThai, thoiDiemChup, nguoiTao)
        SELECT
          @ca, @cid, j.bks, j.soTai, j.dh, j.rawGps, j.rawUp, j.tt, GETDATE(), @nt
        FROM OPENJSON(@jsonPayload)
        WITH (
          bks NVARCHAR(50),
          soTai NVARCHAR(50),
          dh NVARCHAR(50),
          rawGps VARCHAR(50),
          rawUp NVARCHAR(50),
          tt NVARCHAR(50)
        ) j;
      `);

      totalCaptured += snapshotItems.length;
      totalMatTinHieu += snapshotItems.filter((x: any) => x.trangThai === 'Mất tín hiệu').length;
      totalBinhThuong += snapshotItems.filter((x: any) => x.trangThai === 'Bình thường').length;
    } catch (cfgErr) {
      console.error(`Lỗi chụp GPS Skysoft cho công ty ${config.congTyId}:`, cfgErr);
    }
  }

  invalidateCheckerCache(caDoiSoat);

  return {
    total: totalCaptured,
    matTinHieuCount: totalMatTinHieu,
    binhThuongCount: totalBinhThuong,
  };
}
