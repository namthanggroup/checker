import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { dongBoTatCaCuocXeApp } from '@/lib/checkerAppCalc';
import { dongBoTatCaCuocXeVnpay } from '@/lib/checkerVnpayCalc';
import { dongBoTatCaCuocXeXanhSm } from '@/lib/checkerXanhSmCalc';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import {
  normalizeDriverCode,
  sqlNormalizeDriverCode,
  sqlAltDriverCodeForJoin,
} from '@/lib/driverCodeNormalizer';
import sql from 'mssql';
import * as XLSX from 'xlsx';

export const dynamic = 'force-dynamic';

const INTERNAL_CRON_SECRET = process.env.CRON_SECRET || 'checker_namthang_daily_cron_2026';

const DEFAULT_ALI_BASE_URL = 'https://admin.nhaxeviet.vn';

const DEFAULT_ALI_PROVINCES: { id: string; name: string }[] = [
  { id: '15', name: 'KIÊN GIANG' },
  { id: '16', name: 'AN GIANG' },
  { id: '64', name: 'BẠC LIÊU' },
  { id: '63', name: 'CÀ MAU' },
  { id: '61', name: 'VĨNH LONG' },
  { id: '20', name: 'SÓC TRĂNG' },
  { id: '62', name: 'HẬU GIANG' },
  { id: '11', name: 'PHÚ QUỐC' },
  { id: '5', name: 'CẦN THƠ' },
  { id: '65', name: 'ĐỒNG THÁP' },
  { id: '68', name: 'CÔN ĐẢO' },
  { id: '2', name: 'TP HCM' },
];

function normalizePortalBaseUrl(rawUrl?: string | null): string {
  let clean = (rawUrl || DEFAULT_ALI_BASE_URL).trim();
  if (!clean || clean.includes('dieuhanhtaxi.vn')) {
    clean = DEFAULT_ALI_BASE_URL;
  }
  clean = clean
    .replace(/\/account\/login\/?$/i, '')
    .replace(/\/login\/?$/i, '')
    .replace(/\/+$/, '');
  return clean || DEFAULT_ALI_BASE_URL;
}

function formatShiftDateRangeForAli(caDateStr: string): {
  caDoiSoat: string;
  fromDateRequest: string;
  toDateRequest: string;
  toDateKmRequest: string;
  displayRange: string;
} {
  // caDateStr: YYYY-MM-DD hoặc DD-MM-YYYY
  const parts = caDateStr.trim().split(/[-/]/).map(Number);
  let y = parts[0];
  let m = parts[1];
  let d = parts[2];
  if (parts[2] > 1000) {
    d = parts[0];
    m = parts[1];
    y = parts[2];
  }

  const startObj = new Date(y, m - 1, d);
  const endObj = new Date(y, m - 1, d + 1);
  const pad = (n: number) => String(n).padStart(2, '0');

  const caDoiSoat = `${startObj.getFullYear()}-${pad(startObj.getMonth() + 1)}-${pad(startObj.getDate())}`;
  const fromDateRequest = `${pad(startObj.getDate())}-${pad(startObj.getMonth() + 1)}-${startObj.getFullYear()} 05:00`;
  const toDateRequest = `${pad(endObj.getDate())}-${pad(endObj.getMonth() + 1)}-${endObj.getFullYear()} 05:00`;
  // Mở rộng đến 06:00 sáng hôm sau cho bảng Doanh thu từng chuyến (vì lọc theo Thời điểm kết thúc)
  const toDateKmRequest = `${pad(endObj.getDate())}-${pad(endObj.getMonth() + 1)}-${endObj.getFullYear()} 06:00`;
  const displayRange = `05:00 ${pad(startObj.getDate())}/${pad(startObj.getMonth() + 1)}/${startObj.getFullYear()} - 05:00 ${pad(endObj.getDate())}/${pad(endObj.getMonth() + 1)}/${endObj.getFullYear()}`;

  return { caDoiSoat, fromDateRequest, toDateRequest, toDateKmRequest, displayRange };
}

function parseVNKM(val: any): number {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : Number(val.toPrecision(12));
  let str = String(val).trim().replace(/[^\d.,\-]/g, '');
  if (!str) return 0;

  if (str.includes('.') && str.includes(',')) {
    const lastDot = str.lastIndexOf('.');
    const lastComma = str.lastIndexOf(',');
    if (lastDot > lastComma) {
      str = str.replace(/,/g, '');
    } else {
      str = str.replace(/\./g, '').replace(',', '.');
    }
  } else if (str.includes(',')) {
    str = str.replace(',', '.');
  }

  const num = parseFloat(str);
  return isNaN(num) ? 0 : Number(num.toPrecision(12));
}

function parseVNCurrency(val: any): number {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : Math.round(val);
  let str = String(val).trim().replace(/[^\d.,\-]/g, '');
  if (!str) return 0;

  if (str.includes('.') && str.includes(',')) {
    const lastDot = str.lastIndexOf('.');
    const lastComma = str.lastIndexOf(',');
    if (lastDot > lastComma) {
      str = str.replace(/,/g, '');
      return Math.round(parseFloat(str) || 0);
    } else {
      str = str.replace(/\./g, '').replace(',', '.');
      return Math.round(parseFloat(str) || 0);
    }
  }

  if (str.includes(',')) {
    str = str.replace(/,/g, '');
    return Math.round(parseFloat(str) || 0);
  }

  if (str.includes('.')) {
    const parts = str.split('.');
    if (parts.length > 2 || (parts[1] && parts[1].length === 3)) {
      str = str.replace(/\./g, '');
      return Math.round(parseFloat(str) || 0);
    }
    return Math.round(parseFloat(str) || 0);
  }

  const n = parseFloat(str);
  return isNaN(n) ? 0 : Math.round(n);
}

function parseAppDate(val: any): Date | null {
  if (!val) return null;
  if (val instanceof Date && !isNaN(val.getTime())) return val;
  const str = String(val).trim();
  if (!str) return null;

  // 1. DD-MM-YYYY hoặc DD/MM/YYYY HH:mm:ss
  const m1 = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (m1) {
    const [, d, m, yRaw, h, min, s] = m1;
    let y = Number(yRaw);
    if (y < 100) y += 2000;
    return new Date(y, Number(m) - 1, Number(d), Number(h || 0), Number(min || 0), Number(s || 0));
  }

  // 2. HH:mm:ss DD/MM/YY (định dạng trên giao diện bảng HTML của Ali: "00:33:26 08/11/26")
  const mTimeFirst = str.match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?\s+(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (mTimeFirst) {
    const [, h, min, s, d, m, yRaw] = mTimeFirst;
    let y = Number(yRaw);
    if (y < 100) y += 2000;
    return new Date(y, Number(m) - 1, Number(d), Number(h || 0), Number(min || 0), Number(s || 0));
  }

  // 3. YYYY-MM-DD hoặc YYYY/MM/DD
  const m2 = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (m2) {
    const [, y, m, d, h, min, s] = m2;
    return new Date(Number(y), Number(m) - 1, Number(d), Number(h || 0), Number(min || 0), Number(s || 0));
  }

  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

function extractAppTimeValue(r: any): string {
  if (r['Thời điểm đặt xe \n lên/xuống xe']) return String(r['Thời điểm đặt xe \n lên/xuống xe']);
  if (r['Thời điểm đặt xe\nlên/xuống xe']) return String(r['Thời điểm đặt xe\nlên/xuống xe']);
  if (r['Thời điểm đặt xe lên/xuống xe']) return String(r['Thời điểm đặt xe lên/xuống xe']);
  if (r['thoiDiemDatXe']) return String(r['thoiDiemDatXe']);

  const keys = Object.keys(r);
  for (const k of keys) {
    const cleanK = k.replace(/[\r\n\s]+/g, ' ').trim().toLowerCase();
    if (
      cleanK.includes('thời điểm đặt xe') ||
      cleanK.includes('lên/xuống xe') ||
      cleanK.includes('thời điểm')
    ) {
      const val = r[k];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        return String(val);
      }
    }
  }
  return '';
}

function inferKhuVucFromSoTai(soTaiRaw: string, rawDiaDiem = ''): string {
  const soTai = (soTaiRaw || '').trim().toUpperCase();
  if (soTai.startsWith('CM')) return 'Cà Mau';
  if (soTai.startsWith('BL')) return 'Bạc Liêu';
  if (soTai.startsWith('ST')) return 'Sóc Trăng';
  if (soTai.startsWith('HG')) return 'Hậu Giang';
  if (soTai.startsWith('VL')) return 'Vĩnh Long';
  if (soTai.startsWith('CT')) return 'Cần Thơ';
  if (soTai.startsWith('RG') || soTai.startsWith('TH') || soTai.startsWith('KG')) return 'Rạch Giá';
  if (soTai.startsWith('AG')) return 'An Giang';
  if (soTai.startsWith('PQ')) return 'Phú Quốc';

  if (rawDiaDiem.includes('Cà Mau')) return 'Cà Mau';
  if (rawDiaDiem.includes('Bạc Liêu')) return 'Bạc Liêu';
  if (rawDiaDiem.includes('Sóc Trăng')) return 'Sóc Trăng';
  if (rawDiaDiem.includes('Hậu Giang')) return 'Hậu Giang';
  if (rawDiaDiem.includes('Vĩnh Long')) return 'Vĩnh Long';
  if (rawDiaDiem.includes('Cần Thơ')) return 'Cần Thơ';
  if (rawDiaDiem.includes('An Giang')) return 'An Giang';
  if (rawDiaDiem.includes('Phú Quốc')) return 'Phú Quốc';
  if (rawDiaDiem.includes('Rạch Giá') || rawDiaDiem.includes('Kiên Giang')) return 'Rạch Giá';
  return 'Rạch Giá';
}

function isSoTaiBelongingToCompany(
  soTaiRaw: string,
  congTyId?: number | null,
  maCongTy?: string | null,
  tenCongTy?: string | null,
  khuVucFilter?: string | null,
  companySoTaiSet?: Set<string>
): boolean {
  const soTai = (soTaiRaw || '').trim().toUpperCase();
  if (!soTai) return false;

  // Nếu có bộ lọc khu vực cụ thể (dành cho Admin hoặc nhân viên chọn bãi xe)
  if (khuVucFilter && khuVucFilter !== 'ALL') {
    const kvLower = khuVucFilter.toLowerCase();
    if (kvLower.includes('cà mau')) return soTai.startsWith('CM');
    if (kvLower.includes('bạc liêu')) return ['BL', 'PLFBL'].some((p) => soTai.startsWith(p));
    if (kvLower.includes('sóc trăng')) return ['ST', 'PLFST'].some((p) => soTai.startsWith(p));
    if (kvLower.includes('hậu giang')) return soTai.startsWith('HG');
    if (kvLower.includes('vĩnh long')) return soTai.startsWith('VL');
    if (kvLower.includes('cần thơ')) return soTai.startsWith('CT');
    if (kvLower.includes('an giang')) return soTai.startsWith('AG');
    if (kvLower.includes('phú quốc')) return soTai.startsWith('PQ');
    if (kvLower.includes('rạch giá') || kvLower.includes('kiên giang')) {
      return ['RG', 'TH', 'KG'].some((p) => soTai.startsWith(p));
    }
  }

  // Kiểm tra trong tập số tài được khai báo trực tiếp cho công ty (nếu có)
  if (companySoTaiSet && companySoTaiSet.has(soTai)) {
    return true;
  }

  // 1. Theo congTyId / maCongTy
  if (congTyId === 5 || maCongTy === 'BGCM') {
    return soTai.startsWith('CM');
  }
  if (congTyId === 4 || maCongTy === 'NTBL') {
    return ['BL', 'ST', 'HG', 'PLFBL', 'PLFST'].some((p) => soTai.startsWith(p));
  }
  if (congTyId === 3 || maCongTy === 'NTVL') {
    return ['VL', 'CT'].some((p) => soTai.startsWith(p));
  }
  if (congTyId === 2 || maCongTy === 'NTRG') {
    return ['RG', 'TH', 'KG'].some((p) => soTai.startsWith(p));
  }
  if (congTyId === 1 || maCongTy === 'CN_NTRG') {
    return soTai.startsWith('AG');
  }
  if (congTyId === 6 || maCongTy === 'NTPQ') {
    return soTai.startsWith('PQ');
  }

  // 2. Theo tenCongTy
  if (tenCongTy) {
    const tcLower = tenCongTy.toLowerCase();
    if (tcLower.includes('cà mau') || tcLower.includes('bảo gia')) {
      return soTai.startsWith('CM');
    }
    if (tcLower.includes('bạc liêu')) {
      return ['BL', 'ST', 'HG', 'PLFBL', 'PLFST'].some((p) => soTai.startsWith(p));
    }
    if (tcLower.includes('vĩnh long') || tcLower.includes('cần thơ')) {
      return ['VL', 'CT'].some((p) => soTai.startsWith(p));
    }
    if (
      tcLower.startsWith('cn_') ||
      tcLower.startsWith('cn-') ||
      tcLower.startsWith('chi nhánh') ||
      tcLower.includes('an giang')
    ) {
      return soTai.startsWith('AG');
    }
    if (tcLower.includes('phú quốc')) {
      return soTai.startsWith('PQ');
    }
    if (tcLower.includes('rạch giá')) {
      return ['RG', 'TH', 'KG'].some((p) => soTai.startsWith(p));
    }
  }

  // Nếu là Admin và không lọc công ty/khu vực cụ thể -> lấy tất cả số tài hợp lệ
  return true;
}

async function loginAliWithMultiProvinceSession(
  pool: sql.ConnectionPool,
  preferredCongTyId?: number | null
): Promise<{
  cookie: string;
  baseUrl: string;
  provinces: { id: string; name: string }[];
}> {
  const candidates: { baseUrl: string; username: string; password: string }[] = [];

  try {
    const resCfg = await pool.request().query(`
      SELECT congTyId, baseUrl, tenDangNhap, matKhau
      FROM [checker-namthang].[dbo].[cauHinhDieuHanhTaxi]
      WHERE trangThai = 'ACTIVE' AND tenDangNhap IS NOT NULL AND tenDangNhap <> ''
      ORDER BY CASE WHEN congTyId = ${Number(preferredCongTyId) || 0} THEN 0 ELSE 1 END, id ASC
    `);
    for (const row of resCfg.recordset || []) {
      const u = (row.tenDangNhap || '').trim();
      const p = (row.matKhau || '').trim();
      const b = normalizePortalBaseUrl(row.baseUrl);
      if (u && p && !candidates.some((c) => c.username === u && c.password === p)) {
        candidates.push({ baseUrl: b, username: u, password: p });
      }
    }
  } catch (err) {
    console.warn('[SyncAppAli] Không thể đọc cauHinhDieuHanhTaxi:', err);
  }

  const fallbackUser = process.env.DIEUHANHTAXI_USERNAME || 'adminrachgia';
  const fallbackPass = process.env.DIEUHANHTAXI_PASSWORD || 'NamThang@@08';
  const fallbackBase = normalizePortalBaseUrl(process.env.DIEUHANHTAXI_BASE_URL);
  if (!candidates.some((c) => c.username === fallbackUser)) {
    candidates.push({ baseUrl: fallbackBase, username: fallbackUser, password: fallbackPass });
  }
  if (!candidates.some((c) => c.username === 'adminrachgia')) {
    candidates.push({ baseUrl: DEFAULT_ALI_BASE_URL, username: 'adminrachgia', password: 'NamThang@@08' });
  }

  let bestSession: {
    cookie: string;
    baseUrl: string;
    provinces: { id: string; name: string }[];
  } | null = null;

  for (const cand of candidates) {
    try {
      const loginUrl = `${cand.baseUrl}/account/login`;
      const loginRes = await fetch(loginUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Origin: cand.baseUrl,
          Referer: loginUrl,
        },
        body: new URLSearchParams({
          username: cand.username,
          password: cand.password,
        }).toString(),
        redirect: 'manual',
        cache: 'no-store',
      });

      const setCookie = loginRes.headers.get('set-cookie');
      if (!setCookie) continue;
      const match = setCookie.match(/([A-Za-z0-9_]*SESSID=[^;]+)/i);
      const sessionCookie = match ? match[1] : setCookie.split(';')[0]?.trim();
      if (!sessionCookie || !sessionCookie.includes('=')) continue;

      const widgetRes = await fetch(`${cand.baseUrl}/request/widget`, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Cookie: sessionCookie,
        },
        cache: 'no-store',
      });
      const html = await widgetRes.text();
      if (html.includes('/account/login') && !html.includes('form-search')) {
        continue;
      }

      const discoveredProvinces: { id: string; name: string }[] = [];
      const seenIds = new Set<string>();
      const matches = [
        ...html.matchAll(/changeAdminProvince\(['"](\d+)['"]\)[\s\S]*?<span>(.*?)<\/span>/gi),
      ];
      for (const m of matches) {
        const pid = m[1].trim();
        const pname = m[2].replace(/<[^>]+>/g, '').trim();
        if (pid && !seenIds.has(pid)) {
          seenIds.add(pid);
          discoveredProvinces.push({ id: pid, name: pname || `Đơn vị #${pid}` });
        }
      }

      for (const dp of DEFAULT_ALI_PROVINCES) {
        if (!seenIds.has(dp.id)) {
          seenIds.add(dp.id);
          discoveredProvinces.push(dp);
        }
      }

      if (matches.length >= 5) {
        return {
          cookie: sessionCookie,
          baseUrl: cand.baseUrl,
          provinces: discoveredProvinces,
        };
      }

      if (!bestSession) {
        bestSession = {
          cookie: sessionCookie,
          baseUrl: cand.baseUrl,
          provinces: discoveredProvinces,
        };
      }
    } catch (err) {
      console.warn(`[SyncAppAli] Lỗi khi thử đăng nhập tài khoản ${cand.username}:`, err);
    }
  }

  if (!bestSession) {
    throw new Error('Không thể đăng nhập vào cổng điều hành https://admin.nhaxeviet.vn/. Vui lòng kiểm tra lại cấu hình tài khoản Ali.');
  }

  return bestSession;
}

/**
 * Quét mục "19. GIAO DỊCH PARTNER -> Đối tác VNPAY" (/widget-request/widget-request-vnpay-tch) trên Ali
 * Bộ lọc:
 * - Khu vực lái xe: Tất cả (province_id = 0)
 * - Trạng thái thanh toán: Đã thanh toán (payment_status = 1)
 * - Thời gian phát sinh: Theo ca kinh doanh (from-date-request -> to-date-request)
 * - Trạng thái vận hành: (3) CUỐC XE HOÀN TẤT (status = 3)
 */
async function syncVnpayFromAliSession(params: {
  pool: sql.ConnectionPool;
  baseUrl: string;
  cookie: string;
  caDoiSoat: string;
  fromDateRequest: string;
  toDateRequest: string;
  congTyId?: number | null;
  maCongTy?: string | null;
  tenCongTy?: string | null;
  requestedKhuVuc?: string | null;
  isAdmin?: boolean;
  tenDangNhap: string;
  ptMap: Map<string, string>;
}): Promise<{
  totalAliVnpay: number;
  vnpayInserted: number;
  vnpayMatchedCount: number;
}> {
  const {
    pool,
    baseUrl,
    cookie,
    caDoiSoat,
    fromDateRequest,
    toDateRequest,
    congTyId,
    maCongTy,
    tenCongTy,
    requestedKhuVuc,
    isAdmin,
    tenDangNhap,
    ptMap,
  } = params;

  const vnpParams = new URLSearchParams({
    partner_order_id: '',
    widget_request_id: '',
    request_id: '',
    phone_client: '',
    province_id: '0',
    payment_status: '1',
    'from-date-request': fromDateRequest,
    'to-date-request': toDateRequest,
    status: '3',
    taxi_code: '',
    content: '',
    payment_method_id: '0',
    phone_driver: '',
    request_type_id: '0',
    export_excel: '1',
  });

  const resVnp = await fetch(
    `${baseUrl}/widget-request/widget-request-vnpay-tch?${vnpParams.toString()}`,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Cookie: cookie,
      },
      cache: 'no-store',
    }
  );

  if (!resVnp.ok) {
    return { totalAliVnpay: 0, vnpayInserted: 0, vnpayMatchedCount: 0 };
  }

  const buf = Buffer.from(await resVnp.arrayBuffer());
  if (buf.length < 4 || buf.subarray(0, 2).toString('utf8') !== 'PK') {
    return { totalAliVnpay: 0, vnpayInserted: 0, vnpayMatchedCount: 0 };
  }

  const wb = XLSX.read(buf, { type: 'buffer' });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    return { totalAliVnpay: 0, vnpayInserted: 0, vnpayMatchedCount: 0 };
  }

  // File Excel VNPAY của Ali có dòng 0 là tiêu đề ("Từ ngày: ..."), dòng 1 là Header ("STT", "ID ĐỐI TÁC", ...)
  const rawMatrix = XLSX.utils.sheet_to_json<any[]>(wb.Sheets[sheetName], {
    header: 1,
    defval: '',
  });
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(5, rawMatrix.length); i++) {
    const rowCells = (rawMatrix[i] || []).map((c) => String(c || '').trim().toUpperCase());
    if (rowCells.includes('ID ĐỐI TÁC') || rowCells.includes('ID HỆ THỐNG') || rowCells.includes('SỐ TÀI')) {
      headerRowIdx = i;
      break;
    }
  }

  const allVnpayRows = XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[sheetName], {
    range: headerRowIdx,
    defval: '',
  }).filter((r) => {
    const idHeThong = String(r['ID HỆ THỐNG'] || r['ID ĐỐI TÁC'] || '').trim();
    const soTai = String(r['Số tài'] || r['Số Tài'] || '').trim();
    return Boolean(idHeThong && soTai && idHeThong !== 'ID HỆ THỐNG');
  });

  const totalAliVnpay = allVnpayRows.length;

  const companyVnpayRows = allVnpayRows.filter((r) => {
    const soTai = String(r['Số tài'] || r['Số Tài'] || '').trim().toUpperCase();
    return isSoTaiBelongingToCompany(
      soTai,
      congTyId,
      maCongTy,
      tenCongTy,
      requestedKhuVuc || (isAdmin ? 'ALL' : null)
    );
  });

  if (companyVnpayRows.length === 0) {
    return { totalAliVnpay, vnpayInserted: 0, vnpayMatchedCount: 0 };
  }

  const incomingVnpayIds = Array.from(
    new Set(
      companyVnpayRows
        .map((r) => String(r['ID HỆ THỐNG'] || r['ID ĐỐI TÁC'] || '').trim())
        .filter(Boolean)
    )
  );

  for (let k = 0; k < incomingVnpayIds.length; k += 500) {
    const idBatch = incomingVnpayIds.slice(k, k + 500);
    const delReq = pool.request();
    const inClause = idBatch
      .map((id, idx) => {
        delReq.input(`del_${idx}`, sql.NVarChar, id);
        return `@del_${idx}`;
      })
      .join(',');

    await delReq.query(`
      DELETE FROM [checker-namthang].[dbo].[duLieuCuocVnpay]
      WHERE (idHeThong IN (${inClause}) OR maGiaoDich IN (${inClause})) AND ISNULL(isQua5h, 0) = 0;
    `);
  }

  let vnpayInserted = 0;
  const CHUNK_SIZE = 50;

  for (let i = 0; i < companyVnpayRows.length; i += CHUNK_SIZE) {
    const chunk = companyVnpayRows.slice(i, i + CHUNK_SIZE);
    const req = pool.request();
    const valueClauses: string[] = [];

    chunk.forEach((r, idx) => {
      const p = `_vnp${idx}_`;
      const idDoiTac = String(r['ID ĐỐI TÁC'] || '').trim();
      const idCongTy = String(r['ID CÔNG TY'] || '').trim();
      const idHeThong = String(r['ID HỆ THỐNG'] || idDoiTac || '').trim();
      if (!idHeThong) return;

      const rawDate = parseAppDate(r['Thời điểm phát sinh cuốc đi']);
      const thoiGianPhatSinh = rawDate || new Date(`${caDoiSoat}T12:00:00`);

      const dienThoaiKh = String(r['SĐT khách hàng'] || '').trim();
      const tenKhachHang = String(r['Tên khách hàng'] || 'Khách VNPAY').trim();
      const kmVnpay = parseVNKM(r['Quãng đường'] || 0);
      const tienCuoc = parseVNCurrency(r['Tiền cước'] || 0);
      const hinhThucThanhToan = String(r['Hình thức Thanh toán'] || 'Mobile banking').trim();
      const trangThaiThanhToan = String(r['Trạng thái thanh toán'] || 'Đã thanh toán').trim();
      const dienThoaiLaiXe = String(r['Điện thoại Lái xe'] || '').trim();
      const maLaiXe = normalizeDriverCode(r['Mã Lái xe'] || '');
      const soTai = String(r['Số tài'] || r['Số Tài'] || '').trim().toUpperCase();
      const rawBienSo = String(r['Biển số xe'] || '').trim();
      const trangThaiChuyenDi = String(r['Trạng thái chuyến đi'] || '(3) CUỐC XE HOÀN TẤT').trim();
      const diemDon = String(r['Điểm đón'] || '').trim();
      const diemTra = String(r['Điểm trả'] || '').trim();
      const dichVu = String(r['Dịch vụ'] || '').trim();

      const bienKiemSoat =
        ptMap.get(soTai) || ptMap.get(soTai.replace(/^[A-Z]+/, '')) || rawBienSo || '';
      const khuVuc = inferKhuVucFromSoTai(soTai, `${diemDon} ${diemTra}`);

      req.input(`${p}idDoiTac`, sql.NVarChar, idDoiTac || null);
      req.input(`${p}idCongTy`, sql.NVarChar, idCongTy || null);
      req.input(`${p}idHeThong`, sql.NVarChar, idHeThong || null);
      req.input(`${p}maGiaoDich`, sql.NVarChar, idHeThong || idDoiTac || null);
      req.input(`${p}thoiGianPhatSinh`, sql.DateTime, thoiGianPhatSinh);
      req.input(`${p}thoiGianGiaoDich`, sql.DateTime, thoiGianPhatSinh);
      req.input(`${p}dienThoaiKh`, sql.NVarChar, dienThoaiKh || null);
      req.input(`${p}tenKhachHang`, sql.NVarChar, tenKhachHang || null);
      req.input(`${p}kmVnpay`, sql.Decimal(18, 3), kmVnpay);
      req.input(`${p}veViVnpay`, sql.Decimal(18, 2), tienCuoc);
      req.input(`${p}truVnpay`, sql.Decimal(18, 2), 0);
      req.input(`${p}doanhThuVnpay`, sql.Decimal(18, 2), tienCuoc);
      req.input(`${p}hinhThucThanhToan`, sql.NVarChar, hinhThucThanhToan || null);
      req.input(`${p}trangThaiThanhToan`, sql.NVarChar, trangThaiThanhToan || null);
      req.input(`${p}dienThoaiLaiXe`, sql.NVarChar, dienThoaiLaiXe || null);
      req.input(`${p}maLaiXe`, sql.NVarChar, maLaiXe || null);
      req.input(`${p}soTai`, sql.NVarChar, soTai || null);
      req.input(`${p}bienKiemSoat`, sql.NVarChar, bienKiemSoat || null);
      req.input(`${p}trangThaiChuyenDi`, sql.NVarChar, trangThaiChuyenDi || null);
      req.input(`${p}diemDon`, sql.NVarChar, diemDon || null);
      req.input(`${p}diemTra`, sql.NVarChar, diemTra || null);
      req.input(`${p}dichVu`, sql.NVarChar, dichVu || null);
      req.input(`${p}khuVuc`, sql.NVarChar, khuVuc || null);
      req.input(`${p}caDoiSoat`, sql.VarChar(20), caDoiSoat);
      req.input(`${p}ngayGoc`, sql.VarChar(20), caDoiSoat);
      req.input(`${p}isQua5h`, sql.Bit, 0);
      req.input(`${p}doanhThuThucTe`, sql.Decimal(18, 2), 0);
      req.input(`${p}nguoiTao`, sql.NVarChar, tenDangNhap);

      valueClauses.push(`(
        @${p}idDoiTac, @${p}idCongTy, @${p}idHeThong, @${p}maGiaoDich, @${p}thoiGianPhatSinh, @${p}thoiGianGiaoDich,
        @${p}dienThoaiKh, @${p}tenKhachHang, @${p}kmVnpay, @${p}veViVnpay, @${p}truVnpay, @${p}doanhThuVnpay,
        @${p}hinhThucThanhToan, @${p}trangThaiThanhToan, @${p}dienThoaiLaiXe, @${p}maLaiXe, @${p}soTai,
        @${p}bienKiemSoat, @${p}trangThaiChuyenDi, @${p}diemDon, @${p}diemTra, @${p}dichVu, @${p}khuVuc,
        @${p}caDoiSoat, @${p}ngayGoc, @${p}isQua5h, @${p}doanhThuThucTe, @${p}nguoiTao
      )`);
    });

    if (valueClauses.length > 0) {
      await req.query(`
        INSERT INTO [checker-namthang].[dbo].[duLieuCuocVnpay] (
          idDoiTac, idCongTy, idHeThong, maGiaoDich, thoiGianPhatSinh, thoiGianGiaoDich,
          dienThoaiKh, tenKhachHang, kmVnpay, veViVnpay, truVnpay, doanhThuVnpay,
          hinhThucThanhToan, trangThaiThanhToan, dienThoaiLaiXe, maLaiXe, soTai,
          bienKiemSoat, trangThaiChuyenDi, diemDon, diemTra, dichVu, khuVuc,
          caDoiSoat, ngayGoc, isQua5h, doanhThuThucTe, nguoiTao
        ) VALUES ${valueClauses.join(',\n')}
      `);
      vnpayInserted += valueClauses.length;
    }
  }

  let vnpayMatchedCount = 0;
  try {
    const syncRes = await dongBoTatCaCuocXeVnpay(pool, caDoiSoat, tenDangNhap);
    vnpayMatchedCount = syncRes?.matchedCount || 0;
  } catch (err) {
    console.warn('[SyncAppAli] Lỗi khi tự động đối soát cuốc VNPAY sang Đồng hồ:', err);
  }

  return { totalAliVnpay, vnpayInserted, vnpayMatchedCount };
}

const DEFAULT_GSM_PORTAL_URL = 'https://gsm-nt.namthanggroup.vn';

async function fetchGsmTipsAndPricingFromPortal(
  pool: sql.ConnectionPool,
  preferredCongTyId: number | null | undefined,
  items: { orderId: string; soTai: string }[]
): Promise<
  Map<
    string,
    {
      tipAmount: number;
      discount: number;
      totalFeeDisplay: number;
      totalPayDisplay: number;
      paymentMethod: string;
      completedTime?: string | null;
    }
  >
> {
  const resultMap = new Map<
    string,
    {
      tipAmount: number;
      discount: number;
      totalFeeDisplay: number;
      totalPayDisplay: number;
      paymentMethod: string;
      completedTime?: string | null;
    }
  >();
  if (!items || items.length === 0) return resultMap;

  const candidates: { baseUrl: string; username: string; password: string }[] = [];
  try {
    const resCfg = await pool.request().query(`
      IF OBJECT_ID('[checker-namthang].[dbo].[cauHinhXanhSm]', 'U') IS NOT NULL
      BEGIN
        SELECT congTyId, baseUrl, tenDangNhap, matKhau
        FROM [checker-namthang].[dbo].[cauHinhXanhSm]
        WHERE trangThai = 'ACTIVE' AND tenDangNhap IS NOT NULL AND tenDangNhap <> ''
        ORDER BY CASE WHEN congTyId = ${Number(preferredCongTyId) || 0} THEN 0 ELSE 1 END, id ASC
      END
    `);
    for (const row of resCfg.recordset || []) {
      const b = (row.baseUrl || DEFAULT_GSM_PORTAL_URL)
        .trim()
        .replace(/\/orders\/?$/i, '')
        .replace(/\/login\/?$/i, '')
        .replace(/\/+$/, '');
      const u = (row.tenDangNhap || '').trim();
      const p = (row.matKhau || '').trim();
      if (u && p && !candidates.some((c) => c.baseUrl === b && c.username === u && c.password === p)) {
        candidates.push({ baseUrl: b || DEFAULT_GSM_PORTAL_URL, username: u, password: p });
      }
    }
  } catch {}

  const fallbackBase = (process.env.GSM_PORTAL_URL || DEFAULT_GSM_PORTAL_URL).trim().replace(/\/+$/, '');
  const fallbackUser = (process.env.GSM_USERNAME || 'dttrung').trim();
  const fallbackPass = (process.env.GSM_PASSWORD || '123123').trim();
  if (!candidates.some((c) => c.username === fallbackUser && c.password === fallbackPass)) {
    candidates.push({ baseUrl: fallbackBase, username: fallbackUser, password: fallbackPass });
  }

  let gsmSession: { baseUrl: string; cookie: string } | null = null;
  for (const cand of candidates) {
    try {
      const loginRes = await fetch(`${cand.baseUrl}/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        body: new URLSearchParams({ username: cand.username, password: cand.password }).toString(),
        redirect: 'manual',
        cache: 'no-store',
      });
      const setCookie = loginRes.headers.get('set-cookie') || '';
      const match = setCookie.match(/(portal_token=[^;]+)/i);
      const cookie = match ? match[1] : setCookie.split(';')[0]?.trim();
      if (cookie && cookie.includes('portal_token=')) {
        gsmSession = { baseUrl: cand.baseUrl, cookie };
        break;
      }
    } catch {}
  }

  if (!gsmSession) return resultMap;

  try {
    const tipRes = await fetch(`${gsmSession.baseUrl}/api/orders/checker-tips`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: gsmSession.cookie,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      body: JSON.stringify({ items }),
      cache: 'no-store',
    });
    if (tipRes.ok) {
      const tipJson = await tipRes.json().catch(() => null);
      if (tipJson?.success && tipJson?.data && typeof tipJson.data === 'object') {
        for (const [oid, info] of Object.entries<any>(tipJson.data)) {
          if (info && typeof info === 'object') {
            resultMap.set(oid, {
              tipAmount: Math.round(Number(info.tipAmount) || 0),
              discount: Math.round(Number(info.discount) || 0),
              totalFeeDisplay: Math.round(Number(info.totalFeeDisplay) || 0),
              totalPayDisplay: Math.round(Number(info.totalPayDisplay) || 0),
              paymentMethod: String(info.paymentMethod || '').trim(),
              completedTime: String(info.completedTime || '').trim() || null,
            });
          }
        }
      }
    }
  } catch (err) {
    console.warn('[SyncAppAli-GSM] Không thể tra cứu Tip từ cổng GSM:', err);
  }

  return resultMap;
}

async function fetchAliGsmHtmlPricingMap(
  baseUrl: string,
  cookie: string,
  fromDateRequest: string,
  toDateRequest: string,
  neededProvinceIds: Set<string>,
  caDoiSoat?: string
): Promise<
  Map<
    string,
    {
      tienCuoc: number;
      phuPhi: number;
      tip: number;
      khuyenMai: number;
      tongThu: number;
      hinhThucTt: string;
    }
  >
> {
  const map = new Map<
    string,
    {
      tienCuoc: number;
      phuPhi: number;
      tip: number;
      khuyenMai: number;
      tongThu: number;
      hinhThucTt: string;
    }
  >();

  const parseHtmlRows = (html: string) => {
    const tbody = html.match(/<tbody[\s\S]*?<\/tbody>/i)?.[0] || '';
    if (!tbody) return;
    const trs = [...tbody.matchAll(/<tr[^>]*border-top[^>]*>([\s\S]*?)<\/tr>/gi)];
    for (const m of trs) {
      const tds = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((x) =>
        x[1]
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
      );
      if (tds.length >= 13) {
        const oid = tds[1];
        if (!oid) continue;
        map.set(oid, {
          tienCuoc: parseVNCurrency(tds[7]),
          phuPhi: parseVNCurrency(tds[8]),
          tip: parseVNCurrency(tds[9]),
          khuyenMai: parseVNCurrency(tds[10]),
          tongThu: parseVNCurrency(tds[11]),
          hinhThucTt: tds[12] || '',
        });
      }
    }
  };

  await Promise.all(
    Array.from(neededProvinceIds).map(async (pid) => {
      try {
        const baseQ = {
          partner_order_id: '',
          request_id: '',
          phone_client: '',
          phone_driver: '',
          province_id: pid,
          payment_method_id: '0',
          'from-date-request': fromDateRequest,
          'to-date-request': toDateRequest,
          status: '3',
          payment_status: '-1',
        };
        const p1Res = await fetch(
          `${baseUrl}/widget-request/widget-request-gsm?${new URLSearchParams(baseQ).toString()}`,
          {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
              Cookie: cookie,
            },
            cache: 'no-store',
          }
        );
        if (!p1Res.ok) return;
        const html1 = await p1Res.text();
        parseHtmlRows(html1);

        const isFrom20261210 = Boolean(caDoiSoat && caDoiSoat >= '2026-12-10');
        const cleanHtmlText = isFrom20261210
          ? html1.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
          : '';
        const totalMatch = isFrom20261210
          ? cleanHtmlText.match(/(?:của|trong\s+tổng\s+số)\s+([\d,.]+)\s+kết\s+quả/i) ||
            html1.match(/của\s+([\d,.]+)\s+kết\s+quả/i)
          : html1.match(/của\s+([\d,.]+)\s+kết\s+quả/i);
        const totalCount = totalMatch ? parseInt(totalMatch[1].replace(/[^\d]/g, ''), 10) || 0 : 0;
        const totalPages = Math.min(isFrom20261210 ? 100 : 40, Math.ceil(totalCount / 20));

        for (let startP = 2; startP <= totalPages; startP += 10) {
          const batchPromises: Promise<string>[] = [];
          for (let p = startP; p < startP + 10 && p <= totalPages; p++) {
            const qp = new URLSearchParams({ ...baseQ, page: String(p) });
            batchPromises.push(
              fetch(`${baseUrl}/widget-request/widget-request-gsm?${qp.toString()}`, {
                headers: {
                  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                  Cookie: cookie,
                },
                cache: 'no-store',
              })
                .then((r) => (r.ok ? r.text() : ''))
                .catch(() => '')
            );
          }
          const htmlBatch = await Promise.all(batchPromises);
          for (const h of htmlBatch) {
            if (h) parseHtmlRows(h);
          }
        }
      } catch (err) {
        console.warn(`[SyncAppAli-GSM] Lỗi khi đọc bảng HTML GSM tỉnh #${pid}:`, err);
      }
    })
  );

  return map;
}

async function fetchGsmCompletedTimeMapFromPortal(
  pool: sql.ConnectionPool,
  preferredCongTyId: number | null | undefined,
  caDoiSoat: string
): Promise<Map<string, string>> {
  const compMap = new Map<string, string>();
  const parts = caDoiSoat.trim().split(/[-/]/).map(Number);
  if (parts.length < 3) return compMap;
  const startObj = new Date(parts[0], parts[1] - 1, parts[2]);
  const endObj = new Date(parts[0], parts[1] - 1, parts[2] + 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  const fromDate = `${startObj.getFullYear()}-${pad(startObj.getMonth() + 1)}-${pad(startObj.getDate())}T05:00`;
  const toDate = `${endObj.getFullYear()}-${pad(endObj.getMonth() + 1)}-${pad(endObj.getDate())}T05:00`;

  const candidates: { baseUrl: string; username: string; password: string }[] = [];
  try {
    const resCfg = await pool.request().query(`
      IF OBJECT_ID('[checker-namthang].[dbo].[cauHinhXanhSm]', 'U') IS NOT NULL
      BEGIN
        SELECT congTyId, baseUrl, tenDangNhap, matKhau
        FROM [checker-namthang].[dbo].[cauHinhXanhSm]
        WHERE trangThai = 'ACTIVE' AND tenDangNhap IS NOT NULL AND tenDangNhap <> ''
        ORDER BY CASE WHEN congTyId = ${Number(preferredCongTyId) || 0} THEN 0 ELSE 1 END, id ASC
      END
    `);
    for (const row of resCfg.recordset || []) {
      const b = (row.baseUrl || DEFAULT_GSM_PORTAL_URL)
        .trim()
        .replace(/\/orders\/?$/i, '')
        .replace(/\/login\/?$/i, '')
        .replace(/\/+$/, '');
      const u = (row.tenDangNhap || '').trim();
      const p = (row.matKhau || '').trim();
      if (u && p && !candidates.some((c) => c.baseUrl === b && c.username === u && c.password === p)) {
        candidates.push({ baseUrl: b || DEFAULT_GSM_PORTAL_URL, username: u, password: p });
      }
    }
  } catch {}

  const fallbackBase = (process.env.GSM_PORTAL_URL || DEFAULT_GSM_PORTAL_URL).trim().replace(/\/+$/, '');
  const fallbackUser = (process.env.GSM_USERNAME || 'dttrung').trim();
  const fallbackPass = (process.env.GSM_PASSWORD || '123123').trim();
  if (!candidates.some((c) => c.username === fallbackUser && c.password === fallbackPass)) {
    candidates.push({ baseUrl: fallbackBase, username: fallbackUser, password: fallbackPass });
  }

  let gsmSession: { baseUrl: string; cookie: string } | null = null;
  for (const cand of candidates) {
    try {
      const loginRes = await fetch(`${cand.baseUrl}/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        body: new URLSearchParams({ username: cand.username, password: cand.password }).toString(),
        redirect: 'manual',
        cache: 'no-store',
      });
      const setCookie = loginRes.headers.get('set-cookie') || '';
      const match = setCookie.match(/(portal_token=[^;]+)/i);
      const cookie = match ? match[1] : setCookie.split(';')[0]?.trim();
      if (cookie && cookie.includes('portal_token=')) {
        gsmSession = { baseUrl: cand.baseUrl, cookie };
        break;
      }
    } catch {}
  }
  if (!gsmSession) return compMap;

  try {
    const syncRes = await fetch(
      `${gsmSession.baseUrl}/api/orders/checker-sync?market=ALL&from_date=${encodeURIComponent(fromDate)}&to_date=${encodeURIComponent(toDate)}&statuses=${encodeURIComponent('COMPLETED,IN PROCESS,SCHEDULED')}`,
      {
        headers: {
          Cookie: gsmSession.cookie,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: 'application/json',
        },
        cache: 'no-store',
      }
    );
    if (syncRes.ok) {
      const syncJson = await syncRes.json().catch(() => null);
      if (syncJson?.success && Array.isArray(syncJson.data)) {
        for (const item of syncJson.data) {
          const oid = String(item?.orderId || '').trim();
          const comp = String(item?.completedTime || '').trim();
          if (oid && comp) compMap.set(oid, comp);
        }
      }
    }
  } catch (err) {
    console.warn('[SyncAppAli-GSM] Không thể tra cứu Completed Time từ cổng GSM:', err);
  }
  return compMap;
}

async function backfillExistingGsmTipsInDb(params: {
  pool: sql.ConnectionPool;
  caDoiSoat: string;
  congTyId?: number | null;
  maCongTy?: string | null;
  tenCongTy?: string | null;
  requestedKhuVuc?: string | null;
  isAdmin?: boolean;
  gsmCompletedMap?: Map<string, string>;
  aliBaseUrl?: string;
  aliCookie?: string;
  fromDateRequest?: string;
  toDateRequest?: string;
  aliHtmlPricingMap?: Map<
    string,
    {
      tienCuoc: number;
      phuPhi: number;
      tip: number;
      khuyenMai: number;
      tongThu: number;
      hinhThucTt: string;
    }
  >;
}): Promise<number> {
  const {
    pool,
    caDoiSoat,
    congTyId,
    maCongTy,
    tenCongTy,
    requestedKhuVuc,
    isAdmin,
    gsmCompletedMap,
    aliBaseUrl,
    aliCookie,
    fromDateRequest,
    toDateRequest,
    aliHtmlPricingMap,
  } = params;
  try {
    await pool.request().query(`
      IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'completedTime') IS NULL
        ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD completedTime DATETIME NULL;
    `);

    // Backfill completedTime cho các cuốc Xanh SM đã tồn tại trong ca mà chưa có completedTime
    const missingCompRes = await pool
      .request()
      .input('caDoiSoat', sql.VarChar(20), caDoiSoat)
      .query(`
        SELECT COUNT(*) AS cnt
        FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK)
        WHERE caDoiSoat = @caDoiSoat AND completedTime IS NULL
      `);
    if (Number(missingCompRes.recordset?.[0]?.cnt || 0) > 0) {
      const compMap = gsmCompletedMap || (await fetchGsmCompletedTimeMapFromPortal(pool, congTyId, caDoiSoat));
      if (compMap.size > 0) {
        const compEntries = Array.from(compMap.entries()).map(([orderId, completedTime]) => ({
          orderId,
          completedTime,
        }));
        for (let i = 0; i < compEntries.length; i += 2000) {
          const chunk = compEntries.slice(i, i + 2000);
          await pool
            .request()
            .input('caDoiSoat', sql.VarChar(20), caDoiSoat)
            .input('jsonComp', sql.NVarChar(sql.MAX), JSON.stringify(chunk))
            .query(`
              UPDATE x
              SET x.completedTime = TRY_CONVERT(DATETIME, NULLIF(c.completedTime, ''))
              FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
              INNER JOIN OPENJSON(@jsonComp)
              WITH (orderId NVARCHAR(50), completedTime VARCHAR(50)) c
                ON (x.orderId = c.orderId OR x.maCuocGsm = c.orderId)
              WHERE x.caDoiSoat = @caDoiSoat AND x.completedTime IS NULL;
            `);
        }
      }
    }
    const isFrom20261210 = caDoiSoat >= '2026-12-10';
    const req = pool.request();
    req.input('caDoiSoat', sql.VarChar(20), caDoiSoat);
    const existingRes = await req.query(`
      SELECT id, COALESCE(orderId, maCuocGsm) AS orderId, soTai, paymentMethod, ISNULL(tipAmount, 0) AS tipAmount, ISNULL(discount, 0) AS discount
      FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK)
      WHERE caDoiSoat = @caDoiSoat
        AND (
          (
            LOWER(LTRIM(RTRIM(ISNULL(paymentMethod, 'cash')))) <> 'cash'
            AND LOWER(LTRIM(RTRIM(ISNULL(paymentMethod, 'cash')))) NOT LIKE N'%tiền mặt%'
          )
          OR (
            @caDoiSoat >= '2026-12-10'
            AND serviceName LIKE N'%ĐIỆN%'
            AND serviceName NOT LIKE N'%Nam Thắng%'
          )
        )
    `);

    const itemsToCheck: { orderId: string; soTai: string; currentTip: number; currentPm: string }[] = [];
    const neededProvinces = new Set<string>();
    for (const r of existingRes.recordset || []) {
      const oid = String(r.orderId || '').trim();
      const st = String(r.soTai || '').trim().toUpperCase();
      if (!oid) continue;
      if (
        isSoTaiBelongingToCompany(
          st,
          congTyId,
          maCongTy,
          tenCongTy,
          requestedKhuVuc || (isAdmin ? 'ALL' : null)
        )
      ) {
        itemsToCheck.push({
          orderId: oid,
          soTai: st,
          currentTip: Math.round(Number(r.tipAmount) || 0),
          currentPm: String(r.paymentMethod || '').trim(),
        });
        if (st.startsWith('CM')) neededProvinces.add('63');
        else if (st.startsWith('BL') || st.startsWith('PLFBL')) neededProvinces.add('64');
        else if (st.startsWith('ST') || st.startsWith('PLFST')) neededProvinces.add('20');
        else if (st.startsWith('HG')) neededProvinces.add('62');
        else if (st.startsWith('VL')) neededProvinces.add('61');
        else if (st.startsWith('CT')) neededProvinces.add('5');
        else if (st.startsWith('AG')) neededProvinces.add('16');
        else if (st.startsWith('PQ')) neededProvinces.add('11');
        else neededProvinces.add('15');
      }
    }

    if (itemsToCheck.length === 0) return 0;

    const resolvedAliHtmlMap = aliHtmlPricingMap
      ? aliHtmlPricingMap
      : aliBaseUrl && aliCookie && fromDateRequest && toDateRequest && neededProvinces.size > 0
        ? await fetchAliGsmHtmlPricingMap(aliBaseUrl, aliCookie, fromDateRequest, toDateRequest, neededProvinces, caDoiSoat)
        : new Map();

    const itemsForGsmPortal = isFrom20261210
      ? itemsToCheck.filter((x) => {
          const pmLow = x.currentPm.toLowerCase();
          if (pmLow !== '' && pmLow !== 'cash' && !pmLow.includes('tiền mặt')) return true;
          const h = resolvedAliHtmlMap.get(x.orderId);
          if (!h) return true;
          const hPm = String(h.hinhThucTt || '').trim().toLowerCase();
          return (hPm === '' || (!hPm.includes('tiền mặt') && hPm !== 'cash') || (h.khuyenMai || 0) > 0);
        })
      : itemsToCheck;

    const gsmInfoMap = await fetchGsmTipsAndPricingFromPortal(
      pool,
      congTyId,
      itemsForGsmPortal.map((x) => ({ orderId: x.orderId, soTai: x.soTai }))
    );

    const updates: {
      orderId: string;
      tipAmount: number;
      discount: number;
      totalFeeDisplay: number;
      totalPayDisplay: number;
      paymentMethod: string;
    }[] = [];

    let newlyTippedCount = 0;
    for (const item of itemsToCheck) {
      const oid = item.orderId;
      const info = gsmInfoMap.get(oid);
      const aliHtml = resolvedAliHtmlMap.get(oid);
      const bestTip = Math.max(info?.tipAmount || 0, aliHtml?.tip || 0);
      const bestDiscount = isFrom20261210
        ? Math.max(info?.discount || 0, aliHtml?.khuyenMai || 0)
        : (info?.discount || aliHtml?.khuyenMai || 0);
      const rawResolvedPm = String(info?.paymentMethod || aliHtml?.hinhThucTt || '').trim();
      const resolvedPm =
        isFrom20261210 && rawResolvedPm && (rawResolvedPm.toLowerCase().includes('tiền mặt') || rawResolvedPm.toLowerCase() === 'cash')
          ? 'cash'
          : rawResolvedPm;
      const curPmLow = item.currentPm.toLowerCase();
      const needPmFix =
        isFrom20261210 &&
        Boolean(
          resolvedPm &&
            resolvedPm.toLowerCase() !== 'cash' &&
            (curPmLow === '' || curPmLow === 'cash' || curPmLow === 'gsm-online') &&
            resolvedPm !== item.currentPm
        );

      if (bestTip > 0 || bestDiscount > 0 || needPmFix) {
        if (bestTip > item.currentTip) newlyTippedCount++;
        updates.push({
          orderId: oid,
          tipAmount: bestTip,
          discount: bestDiscount,
          totalFeeDisplay: info?.totalFeeDisplay || (aliHtml ? aliHtml.tienCuoc + aliHtml.phuPhi : 0),
          totalPayDisplay:
            isFrom20261210
              ? ((info && (info.totalPayDisplay > 0 || (info.totalFeeDisplay > 0 && info.discount >= info.totalFeeDisplay)))
                  ? info.totalPayDisplay
                  : (aliHtml && (aliHtml.tongThu > 0 || aliHtml.khuyenMai > 0) ? aliHtml.tongThu : 0))
              : (info?.totalPayDisplay || aliHtml?.tongThu || 0),
          paymentMethod: resolvedPm,
        });
      }
    }

    if (updates.length === 0) return 0;

    const updReq = pool.request();
    updReq.input('caDoiSoat', sql.VarChar(20), caDoiSoat);
    updReq.input('jsonUpd', sql.NVarChar(sql.MAX), JSON.stringify(updates));
    await updReq.query(`
      UPDATE x
      SET
        x.tipAmount = CASE WHEN u.tipAmount > ISNULL(x.tipAmount, 0) THEN u.tipAmount ELSE x.tipAmount END,
        x.totalPayDisplay = CASE
          WHEN @caDoiSoat >= '2026-12-10' AND ISNULL(x.discount, 0) = 0 AND u.discount > 0 AND (u.totalPayDisplay > 0 OR u.discount >= ISNULL(x.totalFeeDisplay, 0))
          THEN u.totalPayDisplay
          ELSE x.totalPayDisplay
        END,
        x.veViGsm = CASE
          WHEN @caDoiSoat >= '2026-12-10' AND ISNULL(x.discount, 0) = 0 AND u.discount > 0 AND (u.totalPayDisplay > 0 OR u.discount >= ISNULL(x.totalFeeDisplay, 0))
          THEN u.totalPayDisplay
          ELSE x.veViGsm
        END,
        x.truChenhLechGsm = CASE
          WHEN @caDoiSoat >= '2026-12-10' AND ISNULL(x.discount, 0) = 0 AND u.discount > 0 AND (u.totalPayDisplay > 0 OR u.discount >= ISNULL(x.totalFeeDisplay, 0))
          THEN CASE WHEN ISNULL(x.totalFeeDisplay, 0) > u.totalPayDisplay THEN ISNULL(x.totalFeeDisplay, 0) - u.totalPayDisplay ELSE 0 END
          ELSE x.truChenhLechGsm
        END,
        x.discount = CASE WHEN ISNULL(x.discount, 0) = 0 AND u.discount > 0 THEN u.discount ELSE x.discount END,
        x.paymentMethod = CASE
          WHEN (
            x.paymentMethod IS NULL
            OR x.paymentMethod = 'GSM-ONLINE'
            OR (@caDoiSoat >= '2026-12-10' AND LOWER(LTRIM(RTRIM(ISNULL(x.paymentMethod, 'cash')))) = 'cash' AND LOWER(LTRIM(RTRIM(u.paymentMethod))) <> 'cash')
          ) AND u.paymentMethod <> ''
          THEN u.paymentMethod
          ELSE x.paymentMethod
        END
      FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
      INNER JOIN OPENJSON(@jsonUpd)
      WITH (
        orderId NVARCHAR(50),
        tipAmount DECIMAL(18,2),
        discount DECIMAL(18,2),
        totalFeeDisplay DECIMAL(18,2),
        totalPayDisplay DECIMAL(18,2),
        paymentMethod NVARCHAR(50)
      ) u ON (x.orderId = u.orderId OR x.maCuocGsm = u.orderId)
      WHERE x.caDoiSoat = @caDoiSoat;
    `);

    return newlyTippedCount || updates.filter((u) => u.tipAmount > 0).length;
  } catch (err) {
    console.warn('[SyncAppAli-GSM] Lỗi khi backfill Tip cho cuốc GSM đã tồn tại:', err);
    return 0;
  }
}

/**
 * Quét mục "19. GIAO DỊCH PARTNER -> Đối tác GSM" (/widget-request/widget-request-gsm) trên Ali
 * Bộ lọc:
 * - Khu vực lái xe: Tất cả (province_id = 0)
 * - Thời gian phát sinh: Theo ca kinh doanh (from-date-request -> to-date-request)
 * - Trạng thái vận hành: (3) CUỐC XE HOÀN TẤT (status = 3)
 * - Không nhân đôi (double) ID GSM: Những mã GSM (ID ĐỐI TÁC) đã tồn tại trong duLieuCuocXanhSm
 *   (ví dụ đã đồng bộ từ https://gsm-nt.namthanggroup.vn/orders trước đó) sẽ được bỏ qua hoàn toàn.
 */
async function syncGsmFromAliSession(params: {
  pool: sql.ConnectionPool;
  baseUrl: string;
  cookie: string;
  caDoiSoat: string;
  fromDateRequest: string;
  toDateRequest: string;
  toDateKmRequest: string;
  congTyId?: number | null;
  maCongTy?: string | null;
  tenCongTy?: string | null;
  requestedKhuVuc?: string | null;
  isAdmin?: boolean;
  tenDangNhap: string;
  ptMap: Map<string, string>;
}): Promise<{
  totalAliGsm: number;
  companyAliGsmCount: number;
  skippedExistingCount: number;
  gsmInserted: number;
  gsmMatchedCount: number;
  tipUpdatedCount?: number;
}> {
  const {
    pool,
    baseUrl,
    cookie,
    caDoiSoat,
    fromDateRequest,
    toDateRequest,
    congTyId,
    maCongTy,
    tenCongTy,
    requestedKhuVuc,
    isAdmin,
    tenDangNhap,
    ptMap,
  } = params;

  const gsmParams = new URLSearchParams({
    partner_order_id: '',
    request_id: '',
    phone_client: '',
    phone_driver: '',
    province_id: '0',
    payment_method_id: '0',
    'from-date-request': fromDateRequest,
    'to-date-request': toDateRequest,
    status: '3',
    payment_status: '-1',
    export_excel: '1',
  });

  const resGsm = await fetch(
    `${baseUrl}/widget-request/widget-request-gsm?${gsmParams.toString()}`,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Cookie: cookie,
      },
      cache: 'no-store',
    }
  );

  if (!resGsm.ok) {
    return {
      totalAliGsm: 0,
      companyAliGsmCount: 0,
      skippedExistingCount: 0,
      gsmInserted: 0,
      gsmMatchedCount: 0,
    };
  }

  const buf = Buffer.from(await resGsm.arrayBuffer());
  if (buf.length < 4 || buf.subarray(0, 2).toString('utf8') !== 'PK') {
    return {
      totalAliGsm: 0,
      companyAliGsmCount: 0,
      skippedExistingCount: 0,
      gsmInserted: 0,
      gsmMatchedCount: 0,
    };
  }

  const wb = XLSX.read(buf, { type: 'buffer' });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    return {
      totalAliGsm: 0,
      companyAliGsmCount: 0,
      skippedExistingCount: 0,
      gsmInserted: 0,
      gsmMatchedCount: 0,
    };
  }

  const rawMatrix = XLSX.utils.sheet_to_json<any[]>(wb.Sheets[sheetName], {
    header: 1,
    defval: '',
  });
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(6, rawMatrix.length); i++) {
    const rowCells = (rawMatrix[i] || []).map((c) => String(c || '').trim().toUpperCase());
    if (rowCells.includes('ID ĐỐI TÁC') || rowCells.includes('ID HỆ THỐNG') || rowCells.includes('SỐ TÀI')) {
      headerRowIdx = i;
      break;
    }
  }

  const allGsmRows = XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[sheetName], {
    range: headerRowIdx,
    defval: '',
  }).filter((r) => {
    const orderId = String(r['ID ĐỐI TÁC'] || r['ID HỆ THỐNG'] || '').trim();
    const soTai = String(r['Số tài'] || r['Số Tài'] || '').trim();
    return Boolean(orderId && soTai && orderId !== 'ID ĐỐI TÁC');
  });

  const totalAliGsm = allGsmRows.length;

  // Lọc các cuốc thuộc công ty user quản lý và khử trùng lặp nội bộ theo ID ĐỐI TÁC
  const seenBatchIds = new Set<string>();
  const companyGsmRows: Record<string, any>[] = [];

  for (const r of allGsmRows) {
    const orderId = String(r['ID ĐỐI TÁC'] || r['ID HỆ THỐNG'] || '').trim();
    const soTai = String(r['Số tài'] || r['Số Tài'] || '').trim().toUpperCase();
    if (!orderId || seenBatchIds.has(orderId)) continue;

    if (
      isSoTaiBelongingToCompany(
        soTai,
        congTyId,
        maCongTy,
        tenCongTy,
        requestedKhuVuc || (isAdmin ? 'ALL' : null)
      )
    ) {
      seenBatchIds.add(orderId);
      companyGsmRows.push(r);
    }
  }

  const companyAliGsmCount = companyGsmRows.length;
  if (companyAliGsmCount === 0) {
    const tipUpdatedCount = await backfillExistingGsmTipsInDb({
      pool,
      caDoiSoat,
      congTyId,
      maCongTy,
      tenCongTy,
      requestedKhuVuc,
      isAdmin,
      aliBaseUrl: baseUrl,
      aliCookie: cookie,
      fromDateRequest,
      toDateRequest,
    });
    return {
      totalAliGsm,
      companyAliGsmCount: 0,
      skippedExistingCount: 0,
      gsmInserted: 0,
      gsmMatchedCount: 0,
      tipUpdatedCount,
    };
  }

  // Kiểm tra các mã GSM đã tồn tại trong duLieuCuocXanhSm để KHÔNG lấy trùng (không double ID GSM)
  const existingGsmIds = new Set<string>();
  const candidateIds = Array.from(seenBatchIds);
  const CHUNK_CHK = 2000;
  for (let i = 0; i < candidateIds.length; i += CHUNK_CHK) {
    const chunkIds = candidateIds.slice(i, i + CHUNK_CHK);
    const chkReq = pool.request();
    chkReq.input('jsonIds', sql.NVarChar(sql.MAX), JSON.stringify(chunkIds));
    const chkRes = await chkReq.query(`
      SELECT orderId, maCuocGsm
      FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK)
      WHERE orderId IN (SELECT value FROM OPENJSON(@jsonIds))
         OR maCuocGsm IN (SELECT value FROM OPENJSON(@jsonIds))
    `);
    for (const row of chkRes.recordset || []) {
      if (row.orderId) existingGsmIds.add(String(row.orderId).trim());
      if (row.maCuocGsm) existingGsmIds.add(String(row.maCuocGsm).trim());
    }
  }

  const newGsmRows = companyGsmRows.filter((r) => {
    const orderId = String(r['ID ĐỐI TÁC'] || r['ID HỆ THỐNG'] || '').trim();
    return !existingGsmIds.has(orderId);
  });

  const skippedExistingCount = companyAliGsmCount - newGsmRows.length;

  if (newGsmRows.length === 0) {
    const tipUpdatedCount = await backfillExistingGsmTipsInDb({
      pool,
      caDoiSoat,
      congTyId,
      maCongTy,
      tenCongTy,
      requestedKhuVuc,
      isAdmin,
      aliBaseUrl: baseUrl,
      aliCookie: cookie,
      fromDateRequest,
      toDateRequest,
    });
    return {
      totalAliGsm,
      companyAliGsmCount,
      skippedExistingCount,
      gsmInserted: 0,
      gsmMatchedCount: 0,
      tipUpdatedCount,
    };
  }

  // Lấy chi tiết Phụ phí, Tip, Khuyến mãi, Tổng thu khách từ bảng HTML Đối tác GSM của Ali
  // và tra cứu thêm Tip Amount / Hình thức thanh toán thực tế từ cổng GSM cho các cuốc thanh toán không tiền mặt
  const isFrom20261210 = caDoiSoat >= '2026-12-10';
  const neededProvinceIds = new Set<string>();
  const nonCashItemsForGsmTip: { orderId: string; soTai: string }[] = [];
  for (const r of newGsmRows) {
    const oid = String(r['ID ĐỐI TÁC'] || r['ID HỆ THỐNG'] || '').trim();
    const st = String(r['Số tài'] || r['Số Tài'] || '').trim().toUpperCase();
    const rawPm = String(r['Hình thức Thanh toán'] || '').trim().toLowerCase();
    if (!isFrom20261210 && oid && rawPm && !rawPm.includes('tiền mặt') && rawPm !== 'cash') {
      nonCashItemsForGsmTip.push({ orderId: oid, soTai: st });
    }
    if (st.startsWith('CM')) neededProvinceIds.add('63');
    else if (st.startsWith('BL') || st.startsWith('PLFBL')) neededProvinceIds.add('64');
    else if (st.startsWith('ST') || st.startsWith('PLFST')) neededProvinceIds.add('20');
    else if (st.startsWith('HG')) neededProvinceIds.add('62');
    else if (st.startsWith('VL')) neededProvinceIds.add('61');
    else if (st.startsWith('CT')) neededProvinceIds.add('5');
    else if (st.startsWith('AG')) neededProvinceIds.add('16');
    else if (st.startsWith('PQ')) neededProvinceIds.add('11');
    else neededProvinceIds.add('15');
  }

  let aliHtmlPricingMap: Awaited<ReturnType<typeof fetchAliGsmHtmlPricingMap>>;
  let gsmTipPricingMap: Awaited<ReturnType<typeof fetchGsmTipsAndPricingFromPortal>>;
  let gsmCompletedMap: Awaited<ReturnType<typeof fetchGsmCompletedTimeMapFromPortal>>;

  if (isFrom20261210) {
    [aliHtmlPricingMap, gsmCompletedMap] = await Promise.all([
      fetchAliGsmHtmlPricingMap(baseUrl, cookie, fromDateRequest, toDateRequest, neededProvinceIds, caDoiSoat),
      fetchGsmCompletedTimeMapFromPortal(pool, congTyId, caDoiSoat),
    ]);
    for (const r of newGsmRows) {
      const oid = String(r['ID ĐỐI TÁC'] || r['ID HỆ THỐNG'] || '').trim();
      const st = String(r['Số tài'] || r['Số Tài'] || '').trim().toUpperCase();
      if (!oid) continue;
      const aliHtml = aliHtmlPricingMap.get(oid);
      const combinedPm = String(r['Hình thức Thanh toán'] || aliHtml?.hinhThucTt || '').trim().toLowerCase();
      if (
        combinedPm === '' ||
        (!combinedPm.includes('tiền mặt') && combinedPm !== 'cash') ||
        (aliHtml?.khuyenMai || 0) > 0
      ) {
        nonCashItemsForGsmTip.push({ orderId: oid, soTai: st });
      }
    }
    gsmTipPricingMap = await fetchGsmTipsAndPricingFromPortal(pool, congTyId, nonCashItemsForGsmTip);
  } else {
    [aliHtmlPricingMap, gsmTipPricingMap, gsmCompletedMap] = await Promise.all([
      fetchAliGsmHtmlPricingMap(baseUrl, cookie, fromDateRequest, toDateRequest, neededProvinceIds, caDoiSoat),
      fetchGsmTipsAndPricingFromPortal(pool, congTyId, nonCashItemsForGsmTip),
      fetchGsmCompletedTimeMapFromPortal(pool, congTyId, caDoiSoat),
    ]);
  }

  const payloadItems = newGsmRows.map((r) => {
    const orderId = String(r['ID ĐỐI TÁC'] || r['ID HỆ THỐNG'] || '').trim();
    const dtObj =
      parseAppDate(r['Thời điểm phát sinh cuốc đi']) || new Date(`${caDoiSoat}T12:00:00`);
    const pad = (n: number) => String(n).padStart(2, '0');
    const orderTimeStr = `${dtObj.getFullYear()}-${pad(dtObj.getMonth() + 1)}-${pad(dtObj.getDate())} ${pad(dtObj.getHours())}:${pad(dtObj.getMinutes())}:${pad(dtObj.getSeconds())}`;

    const rawAliCompleted =
      r['Thời điểm kết thúc'] ||
      r['Thời điểm hoàn thành'] ||
      r['Thời gian hoàn thành'] ||
      r['Completed Time'] ||
      '';
    const compDtObj = rawAliCompleted ? parseAppDate(rawAliCompleted) : null;
    const aliCompletedStr = compDtObj
      ? `${compDtObj.getFullYear()}-${pad(compDtObj.getMonth() + 1)}-${pad(compDtObj.getDate())} ${pad(compDtObj.getHours())}:${pad(compDtObj.getMinutes())}:${pad(compDtObj.getSeconds())}`
      : null;

    const soTai = String(r['Số tài'] || r['Số Tài'] || '').trim().toUpperCase();
    const bienKiemSoat =
      ptMap.get(soTai) || ptMap.get(soTai.replace(/^[A-Z]+/, '')) || null;
    const pickUpAddress = String(r['Điểm đón'] || '').trim() || null;
    const dropOffAddress = String(r['Điểm trả'] || '').trim() || null;
    const distance = parseVNKM(r['Quãng đường'] || 0);

    const aliHtml = aliHtmlPricingMap.get(orderId);
    const gsmInfo = gsmTipPricingMap.get(orderId);

    const rawPayMethod = String(r['Hình thức Thanh toán'] || aliHtml?.hinhThucTt || '').trim();
    const normalizedAliPayMethod =
      !rawPayMethod || rawPayMethod.toLowerCase().includes('tiền mặt') || rawPayMethod.toLowerCase() === 'cash'
        ? 'cash'
        : rawPayMethod;
    const paymentMethod = gsmInfo?.paymentMethod || normalizedAliPayMethod;

    const excelFee = parseVNCurrency(r['Tiền cước'] || 0);
    const aliTotalFee = aliHtml ? aliHtml.tienCuoc + aliHtml.phuPhi : excelFee;
    const totalFeeDisplay = gsmInfo?.totalFeeDisplay || aliTotalFee || excelFee;

    const excelDiscount = parseVNCurrency(r['Khuyến mãi'] || r['KHUYẾN MÃI'] || r['Discount'] || 0);
    const discount = isFrom20261210
      ? Math.max(gsmInfo?.discount || 0, aliHtml?.khuyenMai || 0, excelDiscount)
      : (gsmInfo?.discount ?? aliHtml?.khuyenMai ?? excelDiscount);

    const totalPayDisplay = isFrom20261210
      ? ((gsmInfo && (gsmInfo.totalPayDisplay > 0 || (gsmInfo.totalFeeDisplay > 0 && gsmInfo.discount >= gsmInfo.totalFeeDisplay)))
          ? gsmInfo.totalPayDisplay
          : (aliHtml && (aliHtml.tongThu > 0 || aliHtml.khuyenMai > 0)
              ? aliHtml.tongThu
              : Math.max(0, totalFeeDisplay - discount)))
      : (gsmInfo?.totalPayDisplay ||
          (aliHtml && aliHtml.tongThu > 0 ? aliHtml.tongThu : Math.max(0, totalFeeDisplay - discount)));
    const truChenhLech = Math.max(0, totalFeeDisplay - totalPayDisplay);

    const excelTip = parseVNCurrency(r['Tip'] || r['TIP'] || r['Tiền tip'] || r['Tip Amount'] || 0);
    const tipAmount = Math.max(gsmInfo?.tipAmount || 0, aliHtml?.tip || 0, excelTip);

    const driverPhoneNumber = String(r['Điện thoại Lái xe'] || '').trim() || null;
    const maNhanVien = normalizeDriverCode(r['Mã Lái xe'] || '') || null;
    const customerPhoneNumber = String(r['SĐT khách hàng'] || '').trim() || null;
    const serviceName = String(r['Dịch vụ'] || 'TAXI 4 CHỖ ĐIỆN').trim() || 'TAXI 4 CHỖ ĐIỆN';
    const khuVuc = inferKhuVucFromSoTai(soTai, `${pickUpAddress || ''} ${dropOffAddress || ''}`) || null;

    const completedTimeStr =
      gsmCompletedMap.get(orderId) || gsmInfo?.completedTime || aliCompletedStr || null;

    return {
      orderId,
      orderTime: orderTimeStr,
      completedTime: completedTimeStr,
      driverPhoneNumber,
      driverVehiclePlate: bienKiemSoat,
      pickUpAddress,
      dropOffAddress,
      distance,
      paymentMethod,
      discount,
      tipAmount,
      totalFeeDisplay,
      totalPayDisplay,
      soTai: soTai || null,
      status: 'COMPLETED',
      customerPhoneNumber,
      serviceName,
      khuVuc,
      caDoiSoat,
      ngayGoc: caDoiSoat,
      isQua5h: 0,
      maNhanVien,
      hoTen: null,
      truChenhLech,
      nguoiTao: tenDangNhap,
    };
  });

  await pool.request().query(`
    IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'completedTime') IS NULL
      ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD completedTime DATETIME NULL;
  `);

  let gsmInserted = 0;
  const CHUNK_INS = 1500;
  for (let i = 0; i < payloadItems.length; i += CHUNK_INS) {
    const chunk = payloadItems.slice(i, i + CHUNK_INS);
    const insReq = pool.request();
    insReq.input('jsonPayload', sql.NVarChar(sql.MAX), JSON.stringify(chunk));
    await insReq.query(`
      INSERT INTO [checker-namthang].[dbo].[duLieuCuocXanhSm] (
        orderId, maCuocGsm, orderTime, thoiGianCuoc, completedTime,
        driverPhoneNumber, driverVehiclePlate, bienKiemSoat,
        pickUpAddress, dropOffAddress, distance, kmGsm,
        paymentMethod, discount, tipAmount,
        totalFeeDisplay, giaGsm, totalPayDisplay, veViGsm,
        soTai, status, customerPhoneNumber, serviceName,
        khuVuc, caDoiSoat, ngayGoc, isQua5h, maNhanVien, hoTen, truChenhLechGsm, nguoiTao
      )
      SELECT 
        j.orderId, j.orderId, TRY_CONVERT(DATETIME, j.orderTime), TRY_CONVERT(DATETIME, j.orderTime), TRY_CONVERT(DATETIME, NULLIF(j.completedTime, '')),
        j.driverPhoneNumber, j.driverVehiclePlate, j.driverVehiclePlate,
        j.pickUpAddress, j.dropOffAddress, TRY_CONVERT(DECIMAL(10,2), j.distance), TRY_CONVERT(DECIMAL(10,2), j.distance),
        j.paymentMethod, TRY_CONVERT(DECIMAL(18,2), j.discount), TRY_CONVERT(DECIMAL(18,2), j.tipAmount),
        TRY_CONVERT(DECIMAL(18,2), j.totalFeeDisplay), TRY_CONVERT(DECIMAL(18,2), j.totalFeeDisplay),
        TRY_CONVERT(DECIMAL(18,2), j.totalPayDisplay), TRY_CONVERT(DECIMAL(18,2), j.totalPayDisplay),
        j.soTai, j.status, j.customerPhoneNumber, j.serviceName,
        j.khuVuc, j.caDoiSoat, j.ngayGoc, j.isQua5h, j.maNhanVien, j.hoTen, TRY_CONVERT(DECIMAL(18,2), j.truChenhLech), j.nguoiTao
      FROM OPENJSON(@jsonPayload)
      WITH (
        orderId NVARCHAR(50),
        orderTime VARCHAR(50),
        completedTime VARCHAR(50),
        driverPhoneNumber NVARCHAR(50),
        driverVehiclePlate NVARCHAR(50),
        pickUpAddress NVARCHAR(500),
        dropOffAddress NVARCHAR(500),
        distance DECIMAL(10,2),
        paymentMethod NVARCHAR(50),
        discount DECIMAL(18,2),
        tipAmount DECIMAL(18,2),
        totalFeeDisplay DECIMAL(18,2),
        totalPayDisplay DECIMAL(18,2),
        soTai NVARCHAR(50),
        status NVARCHAR(50),
        customerPhoneNumber NVARCHAR(50),
        serviceName NVARCHAR(100),
        khuVuc NVARCHAR(100),
        caDoiSoat NVARCHAR(50),
        ngayGoc NVARCHAR(50),
        isQua5h BIT,
        maNhanVien NVARCHAR(50),
        hoTen NVARCHAR(100),
        truChenhLech DECIMAL(18,2),
        nguoiTao NVARCHAR(100)
      ) AS j
    `);
    gsmInserted += chunk.length;
  }

  // Bổ sung Họ tên tài xế & ca trực từ duLieuDanhSachLenCa và [nhansu-namthang].[dbo].[nhanVien]
  try {
    const matchReq = pool.request();
    matchReq.input('targetCa', sql.VarChar(20), caDoiSoat);
    await matchReq.query(`
      DROP TABLE IF EXISTS #ActiveShiftsAliGsm;

      SELECT 
        REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '') AS cleanPlate,
        soTai,
        ${sqlNormalizeDriverCode('maTaiXe')} AS maTaiXe,
        hoTenTaiXe,
        khuVuc,
        thoiGianLenCa,
        ISNULL(thoiGianTraCa, '2099-01-01') AS thoiGianTraCa
      INTO #ActiveShiftsAliGsm
      FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] WITH (NOLOCK)
      WHERE (trangThaiCa IS NULL OR trangThaiCa NOT LIKE N'%xuống%');

      CREATE NONCLUSTERED INDEX IX_ShiftsAliGsm_BS ON #ActiveShiftsAliGsm(cleanPlate, thoiGianLenCa);
      CREATE NONCLUSTERED INDEX IX_ShiftsAliGsm_ST ON #ActiveShiftsAliGsm(soTai, thoiGianLenCa);

      UPDATE x
      SET 
        x.maNhanVien = COALESCE(NULLIF(x.maNhanVien, ''), ca_active.maTaiXe),
        x.hoTen = COALESCE(NULLIF(x.hoTen, ''), ca_active.hoTenTaiXe, nv.hoTen, nv_alt.hoTen),
        x.khuVuc = COALESCE(ca_active.khuVuc, x.khuVuc)
      FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
      OUTER APPLY (
        SELECT TOP 1 s.maTaiXe, s.hoTenTaiXe, s.khuVuc
        FROM #ActiveShiftsAliGsm s
        WHERE (
          s.cleanPlate = REPLACE(REPLACE(REPLACE(COALESCE(x.driverVehiclePlate, x.bienKiemSoat), '-', ''), '.', ''), ' ', '')
          OR (s.soTai IS NOT NULL AND x.soTai IS NOT NULL AND s.soTai = x.soTai)
        )
        AND s.thoiGianLenCa <= x.orderTime
        AND s.thoiGianTraCa >= x.orderTime
        ORDER BY s.thoiGianLenCa DESC
      ) ca_active
      LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv WITH (NOLOCK)
        ON nv.maNhanVien = COALESCE(NULLIF(x.maNhanVien, ''), ca_active.maTaiXe)
        AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
      LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt WITH (NOLOCK)
        ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin("COALESCE(NULLIF(x.maNhanVien, ''), ca_active.maTaiXe)")}
        AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
      WHERE x.caDoiSoat = @targetCa AND (x.hoTen IS NULL OR x.hoTen = '');

      DROP TABLE IF EXISTS #ActiveShiftsAliGsm;
    `);
  } catch (matchErr) {
    console.warn('[SyncAppAli-GSM] Lỗi khi cập nhật thông tin lái xe cho cuốc GSM:', matchErr);
  }

  const tipUpdatedCount = await backfillExistingGsmTipsInDb({
    pool,
    caDoiSoat,
    congTyId,
    maCongTy,
    tenCongTy,
    requestedKhuVuc,
    isAdmin,
    gsmCompletedMap,
    aliBaseUrl: baseUrl,
    aliCookie: cookie,
    fromDateRequest,
    toDateRequest,
    aliHtmlPricingMap,
  });

  let gsmMatchedCount = 0;
  try {
    const syncRes = await dongBoTatCaCuocXeXanhSm(pool, caDoiSoat, tenDangNhap);
    gsmMatchedCount = syncRes?.matchedCount || 0;
  } catch (err) {
    console.warn('[SyncAppAli-GSM] Lỗi khi tự động đối soát Xanh SM sang Đồng hồ:', err);
  }

  return {
    totalAliGsm,
    companyAliGsmCount,
    skippedExistingCount,
    gsmInserted,
    gsmMatchedCount,
    tipUpdatedCount,
  };
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json().catch(() => ({}));
    const {
      ngay: ngayDoiSoatTarget,
      khuVuc: requestedKhuVuc,
      congTyId: clientCongTyId,
      userId: clientUserId,
      mode,
    } = body;

    if (!ngayDoiSoatTarget) {
      return NextResponse.json(
        {
          success: false,
          error: 'Vui lòng chọn Ca kinh doanh đối soát trước khi Đồng bộ từ Ali!',
        },
        { status: 400 }
      );
    }

    const pool = await getDbPool();

    const isCronRequest =
      request.headers.get('x-cron-secret') === INTERNAL_CRON_SECRET ||
      body.cronSecret === INTERNAL_CRON_SECRET;

    let congTyId = isCronRequest ? null : (auth?.congTyId ?? null);
    let tenDangNhap = isCronRequest ? 'AutoSync_05h30' : (auth?.user?.tenDangNhap || 'AliSync');
    let isAdmin = isCronRequest ? true : (auth?.isAdmin ?? false);
    let tenCongTy = isCronRequest ? null : (auth?.user?.tenCongTy || null);
    let maCongTy = isCronRequest ? null : (auth?.user?.maCongTy || null);

    if (!isCronRequest && !auth && clientUserId) {
      const uRes = await pool
        .request()
        .input('uid', sql.Int, parseInt(clientUserId, 10))
        .query(`
          SELECT tk.id, tk.tenDangNhap, tk.vaiTro, tk.congTyId, c.tenCongTy, c.maCongTy
          FROM [checker-namthang].[dbo].[taiKhoan] tk
          LEFT JOIN [checker-namthang].[dbo].[congTy] c ON tk.congTyId = c.id
          WHERE tk.id = @uid AND tk.trangThai = 'ACTIVE'
        `);
      if (uRes.recordset.length > 0) {
        const u = uRes.recordset[0];
        tenDangNhap = u.tenDangNhap;
        congTyId = u.congTyId;
        tenCongTy = u.tenCongTy;
        maCongTy = u.maCongTy;
        isAdmin = u.vaiTro === 'ADMIN';
      }
    }

    if (clientCongTyId && isAdmin) {
      congTyId = parseInt(clientCongTyId, 10);
    }

    if (!isAdmin && !congTyId && !tenCongTy) {
      return NextResponse.json(
        {
          success: false,
          error: 'Tài khoản của bạn chưa được phân quyền thuộc Công ty nào, không thể đồng bộ từ Ali!',
        },
        { status: 403 }
      );
    }

    const { caDoiSoat, fromDateRequest, toDateRequest, toDateKmRequest, displayRange } =
      formatShiftDateRangeForAli(ngayDoiSoatTarget);

    // 1. Đăng nhập cổng điều hành Ali (https://admin.nhaxeviet.vn)
    const { cookie, baseUrl, provinces } = await loginAliWithMultiProvinceSession(pool, congTyId);

    // 2. Tra cứu danh sách phương tiện để ánh xạ Số tài -> Biển kiểm soát
    const ptMap = new Map<string, string>();
    try {
      const ptRes = await pool.request().query(`
        SELECT soTai, vehicleCode, bienKiemSoat
        FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
        WHERE bienKiemSoat IS NOT NULL AND bienKiemSoat <> ''
      `);
      for (const pt of ptRes.recordset || []) {
        if (pt.soTai) ptMap.set(String(pt.soTai).trim().toUpperCase(), String(pt.bienKiemSoat).trim());
        if (pt.vehicleCode) ptMap.set(String(pt.vehicleCode).trim().toUpperCase(), String(pt.bienKiemSoat).trim());
      }
    } catch {}

    const coNameDisplay =
      tenCongTy ||
      (requestedKhuVuc && requestedKhuVuc !== 'ALL' ? `khu vực ${requestedKhuVuc}` : 'toàn hệ thống');

    // Nếu gọi từ tab Cuốc xe VNPAY (mode === 'vnpay'), chỉ quét nhanh Đối tác VNPAY trên Ali
    if (mode === 'vnpay') {
      const vnpayOnly = await syncVnpayFromAliSession({
        pool,
        baseUrl,
        cookie,
        caDoiSoat,
        fromDateRequest,
        toDateRequest,
        congTyId,
        maCongTy,
        tenCongTy,
        requestedKhuVuc,
        isAdmin,
        tenDangNhap,
        ptMap,
      });

      invalidateCheckerCache(caDoiSoat);

      return NextResponse.json({
        success: true,
        count: vnpayOnly.vnpayInserted,
        totalAliVnpay: vnpayOnly.totalAliVnpay,
        matchedCount: vnpayOnly.vnpayMatchedCount,
        company: coNameDisplay,
        message:
          vnpayOnly.vnpayInserted > 0
            ? `Đồng bộ Đối tác VNPAY từ Ali (admin.nhaxeviet.vn) thành công: ${vnpayOnly.vnpayInserted} cuốc của ${coNameDisplay} trong ca ${displayRange} (ghép đồng hồ: ${vnpayOnly.vnpayMatchedCount} cuốc).`
            : `Đã quét Đối tác VNPAY trên Ali (${displayRange}, tổng ${vnpayOnly.totalAliVnpay} cuốc hoàn tất) nhưng không có cuốc VNPAY nào thuộc số tài của ${coNameDisplay}.`,
      });
    }

    // Nếu gọi từ tab Cuốc xe Xanh SM (mode === 'gsm'), quét Đối tác GSM trên Ali và bỏ qua các ID GSM đã tồn tại
    if (mode === 'gsm') {
      const gsmOnly = await syncGsmFromAliSession({
        pool,
        baseUrl,
        cookie,
        caDoiSoat,
        fromDateRequest,
        toDateRequest,
        toDateKmRequest,
        congTyId,
        maCongTy,
        tenCongTy,
        requestedKhuVuc,
        isAdmin,
        tenDangNhap,
        ptMap,
      });

      const tipNote =
        gsmOnly.tipUpdatedCount && gsmOnly.tipUpdatedCount > 0
          ? `\n• Đã cập nhật bổ sung Tip Amount cho ${gsmOnly.tipUpdatedCount} cuốc có tiền Tip.`
          : '';

      invalidateCheckerCache(caDoiSoat);

      return NextResponse.json({
        success: true,
        count: gsmOnly.gsmInserted,
        totalAliGsm: gsmOnly.totalAliGsm,
        companyAliGsmCount: gsmOnly.companyAliGsmCount,
        skippedExistingCount: gsmOnly.skippedExistingCount,
        matchedCount: gsmOnly.gsmMatchedCount,
        tipUpdatedCount: gsmOnly.tipUpdatedCount || 0,
        company: coNameDisplay,
        message:
          gsmOnly.gsmInserted > 0
            ? `Đồng bộ Đối tác GSM từ Ali (admin.nhaxeviet.vn) thành công (${coNameDisplay} | Ca ${displayRange}):\n• Đã bổ sung thêm ${gsmOnly.gsmInserted} cuốc Xanh SM mới (bỏ qua ${gsmOnly.skippedExistingCount} cuốc đã có ID GSM từ trước, không nhân đôi).${tipNote}\n• Tổng khớp đồng hồ hiện tại: ${gsmOnly.gsmMatchedCount} cuốc.`
            : gsmOnly.companyAliGsmCount > 0
              ? `Đã quét Đối tác GSM trên Ali (${displayRange}): Phát hiện ${gsmOnly.companyAliGsmCount} cuốc hoàn tất thuộc ${coNameDisplay}, tất cả ${gsmOnly.skippedExistingCount}/${gsmOnly.companyAliGsmCount} mã ID GSM này đều đã được đồng bộ từ trước (không lấy trùng).${tipNote}`
              : `Đã quét Đối tác GSM trên Ali (${displayRange}, tổng ${gsmOnly.totalAliGsm} cuốc hoàn tất) nhưng không có cuốc nào thuộc số tài của ${coNameDisplay}.${tipNote}`,
      });
    }

    // 3. Quét tất cả Đơn vị / Tỉnh trên Ali tại mục "15. HỢP ĐỒNG ĐIỆN TỬ" (/request/widget):
    // - ĐỐI TÁC: APP Khách hàng (widget_id = 48)
    // - TRẠNG THÁI: (3) CUỐC XE HOÀN TẤT (request_status[] = 3)
    // - THỜI GIAN YÊU CẦU: Theo ca kinh doanh (fromDateRequest -> toDateRequest)
    const allAliTripsMap = new Map<
      string,
      { row: Record<string, any>; provinceId: string; provinceName: string }
    >();
    const matchedProvinceBreakdown: Record<string, number> = {};
    const matchedProvinceIds = new Set<string>();

    const provResults = await Promise.all(
      provinces.map(async (prov) => {
        try {
          const params = new URLSearchParams({
            province: prov.id,
            request_id: '',
            phone_client: '',
            phone_driver: '',
            content: '',
            taxi_code: '',
            distance: '0',
            agency_id: '0',
            time_finish_request: '0',
            agency_handle: '-1',
            widget_id: '48',
            'request_status[]': '3',
            taxi_type: '0',
            team_id: '0',
            'from-date-request': fromDateRequest,
            'to-date-request': toDateRequest,
            driver_online: '0',
            status_statistic: '1',
            export_excel: '1',
          });

          const res = await fetch(`${baseUrl}/request/widget?${params.toString()}`, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
              Cookie: cookie,
            },
            cache: 'no-store',
          });

          if (!res.ok) return [];
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length < 4 || buf.subarray(0, 2).toString('utf8') !== 'PK') {
            return [];
          }

          const wb = XLSX.read(buf, { type: 'buffer' });
          const sheetName = wb.SheetNames[0];
          if (!sheetName) return [];
          const rows = XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[sheetName], {
            defval: '',
          });

          return rows.map((r) => ({
            row: r,
            provinceId: prov.id,
            provinceName: prov.name,
          }));
        } catch (provErr) {
          console.warn(`[SyncAppAli] Lỗi khi quét đơn vị ${prov.name} (#${prov.id}):`, provErr);
          return [];
        }
      })
    );

    for (const items of provResults) {
      for (const item of items) {
        const r = item.row;
        const tripId = String(r.ID || r.id || r['Mã chuyến đi'] || '').trim();
        const soTai = String(r['Số tài'] || r['Số Tài'] || '').trim().toUpperCase();
        if (!tripId || !soTai) continue;
        if (!allAliTripsMap.has(tripId)) {
          allAliTripsMap.set(tripId, item);
        }
      }
    }

    const totalAliTrips = allAliTripsMap.size;

    // 4. Lọc chỉ lấy các số tài thuộc công ty mà user quản lý
    const companyTrips: { row: Record<string, any>; provinceId: string; provinceName: string }[] = [];
    for (const item of allAliTripsMap.values()) {
      const soTai = String(item.row['Số tài'] || item.row['Số Tài'] || '').trim().toUpperCase();
      if (
        isSoTaiBelongingToCompany(
          soTai,
          congTyId,
          maCongTy,
          tenCongTy,
          requestedKhuVuc || (isAdmin ? 'ALL' : null)
        )
      ) {
        companyTrips.push(item);
        matchedProvinceIds.add(item.provinceId);
        matchedProvinceBreakdown[item.provinceName] =
          (matchedProvinceBreakdown[item.provinceName] || 0) + 1;
      }
    }

    // 5. Quét mục "20. DỮ LIỆU KINH DOANH -> Doanh thu từng chuyến" (/transaction/money) trên Ali
    // để lấy Tiền khuyến mãi (Trạng thái: Thành công, Tiền khuyến mãi: Có) tại các đơn vị có phát sinh cuốc
    // đồng thời 6. Đồng bộ kèm Cuốc VNPAY từ mục "19. GIAO DỊCH PARTNER -> Đối tác VNPAY" song song
    const aliPromotionMap = new Map<string, number>();
    const [, vnpaySyncSummary] = await Promise.all([
      Promise.all(
        Array.from(matchedProvinceIds).map(async (pid) => {
          try {
            const kmParams = new URLSearchParams({
              province: pid,
              driver_code: '',
              phone: '',
              request_id: '',
              payment_method_id: '0',
              payment_status: '1',
              team_id: '0',
              'from-date': fromDateRequest,
              'to-date': toDateKmRequest,
              promote_status: '1',
              act: '2',
            });

            const kmRes = await fetch(`${baseUrl}/transaction/money?${kmParams.toString()}`, {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                Cookie: cookie,
              },
              cache: 'no-store',
            });

            if (!kmRes.ok) return;
            const kmBuf = Buffer.from(await kmRes.arrayBuffer());
            if (kmBuf.length < 4 || kmBuf.subarray(0, 2).toString('utf8') !== 'PK') {
              return;
            }

            const kmWb = XLSX.read(kmBuf, { type: 'buffer' });
            const kmSheetName = kmWb.SheetNames[0];
            if (!kmSheetName) return;
            const kmRows = XLSX.utils.sheet_to_json<Record<string, any>>(kmWb.Sheets[kmSheetName], {
              defval: '',
            });

            for (const kr of kmRows) {
              const idCuoc = String(kr['ID cuốc xe'] || kr.idCuocXe || kr.ID || '').trim();
              if (!idCuoc) continue;
              const tienKm =
                parseVNCurrency(kr['Tiền khuyến mãi']) +
                parseVNCurrency(kr['Tiền voucher']) +
                parseVNCurrency(kr['Giảm giá chiều về']);
              if (tienKm > 0) {
                aliPromotionMap.set(idCuoc, tienKm);
              }
            }
          } catch (kmErr) {
            console.warn(`[SyncAppAli] Lỗi khi quét khuyến mãi đơn vị #${pid}:`, kmErr);
          }
        })
      ),
      syncVnpayFromAliSession({
        pool,
        baseUrl,
        cookie,
        caDoiSoat,
        fromDateRequest,
        toDateRequest,
        congTyId,
        maCongTy,
        tenCongTy,
        requestedKhuVuc,
        isAdmin,
        tenDangNhap,
        ptMap,
      }),
    ]);

    if (companyTrips.length === 0) {
      return NextResponse.json({
        success: true,
        count: 0,
        totalAliTrips,
        scannedProvinces: provinces.length,
        vnpayInserted: vnpaySyncSummary.vnpayInserted,
        vnpayMatchedCount: vnpaySyncSummary.vnpayMatchedCount,
        message:
          `Đã quét ${provinces.length} đơn vị trên Ali (${displayRange}, tổng ${totalAliTrips} cuốc App hoàn tất) nhưng không có cuốc xe App Khách Hàng nào thuộc số tài của ${coNameDisplay}.` +
          (vnpaySyncSummary.vnpayInserted > 0
            ? `\n• Đã đồng bộ ${vnpaySyncSummary.vnpayInserted} cuốc VNPAY từ Ali (ghép đồng hồ ${vnpaySyncSummary.vnpayMatchedCount} cuốc).`
            : ''),
      });
    }

    // 7. Bảo lưu tiền khuyến mãi đã có của các mã cuốc trước khi cập nhật lại
    const incomingOrderIds = companyTrips.map((t) =>
      String(t.row.ID || t.row.id || t.row['Mã chuyến đi']).trim()
    );
    const existingKmMap = new Map<string, number>();

    for (let k = 0; k < incomingOrderIds.length; k += 500) {
      const idBatch = incomingOrderIds.slice(k, k + 500);
      const kmCheckReq = pool.request();
      const inClause = idBatch
        .map((id, idx) => {
          kmCheckReq.input(`chk_${idx}`, sql.NVarChar, id);
          return `@chk_${idx}`;
        })
        .join(',');

      const existingRes = await kmCheckReq.query(`
        SELECT maCuocApp, tienKhuyenMai
        FROM [checker-namthang].[dbo].[duLieuCuocApp]
        WHERE maCuocApp IN (${inClause}) AND ISNULL(tienKhuyenMai, 0) > 0
      `);
      for (const er of existingRes.recordset || []) {
        if (er.maCuocApp) {
          existingKmMap.set(String(er.maCuocApp).trim(), Number(er.tienKhuyenMai) || 0);
        }
      }

      const delReq = pool.request();
      const delInClause = idBatch
        .map((id, idx) => {
          delReq.input(`del_${idx}`, sql.NVarChar, id);
          return `@del_${idx}`;
        })
        .join(',');
      await delReq.query(`
        DELETE FROM [checker-namthang].[dbo].[duLieuCuocApp]
        WHERE maCuocApp IN (${delInClause}) AND ISNULL(isQua5h, 0) = 0
      `);
    }

    // 8. Insert dữ liệu cuốc App (kèm Tiền khuyến mãi lấy từ Ali) vào duLieuCuocApp
    let inserted = 0;
    let kmUpdatedCount = 0;
    const CHUNK_SIZE = 50;

    for (let i = 0; i < companyTrips.length; i += CHUNK_SIZE) {
      const chunk = companyTrips.slice(i, i + CHUNK_SIZE);
      const req = pool.request();
      const valueClauses: string[] = [];

      chunk.forEach(({ row: r }, idx) => {
        const p = `_ali${idx}_`;
        const maCuocApp = String(r.ID || r.id || r['Mã chuyến đi'] || '').trim();
        if (!maCuocApp) return;

        const rawTimes = extractAppTimeValue(r);
        const timeLines = String(rawTimes)
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);

        const dtBanDau =
          parseAppDate(timeLines[0]) ||
          parseAppDate(rawTimes) ||
          new Date(`${caDoiSoat}T12:00:00`);
        const dtDatXe = dtBanDau;
        const dtLenXe = dtBanDau;
        const dtXuongXe =
          (timeLines.length >= 2 ? parseAppDate(timeLines[timeLines.length - 1]) : null) ||
          dtBanDau;

        const rawDiaDiem = String(r['Địa điểm'] || r.diaDiem || '').trim();
        const diaDiemLines = rawDiaDiem
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        const diaDiemDon = String(r['Địa Điểm Đón'] || diaDiemLines[0] || '').trim();
        const diaDiemTra = String(r['Địa Điểm Trả'] || diaDiemLines[1] || '').trim();

        const soTai = String(r['Số tài'] || r['Số Tài'] || '').trim().toUpperCase();
        const bienKiemSoat =
          ptMap.get(soTai) || ptMap.get(soTai.replace(/^[A-Z]+/, '')) || '';
        const khuVuc = inferKhuVucFromSoTai(soTai, rawDiaDiem);

        const kmApp = parseVNKM(r['Quãng đường (Km)'] || r['Quãng đường'] || r['KM'] || 0);
        const giaApp = parseVNCurrency(r['Tiền cước'] || r['Giá App'] || 0);
        const aliKmVal = aliPromotionMap.get(maCuocApp) || 0;
        const tienKhuyenMai =
          aliKmVal ||
          existingKmMap.get(maCuocApp) ||
          parseVNCurrency(r['KHUYẾN MÃI'] || r['Khuyến Mãi'] || 0);
        if (aliKmVal > 0) {
          kmUpdatedCount++;
        }

        const hoTenKh = String(r['Họ tên'] || '').trim();
        const dienThoaiKh = String(r['Điện thoại KH'] || '').trim();
        const dienThoaiTaiXe = String(r['Điện thoại tài xế'] || '').trim();
        const trangThai = String(r['Trạng thái'] || '(3) CUỐC XE HOÀN TẤT').trim();
        const loaiDichVu = String(r['Loại dịch vụ'] || 'Taxi').trim();
        const doiTac = String(r['Đối tác'] || 'APP Khách hàng').trim();

        req.input(`${p}maCuocApp`, sql.NVarChar, maCuocApp);
        req.input(`${p}thoiGianLenXe`, sql.DateTime, dtLenXe);
        req.input(`${p}thoiGianXuongXe`, sql.DateTime, dtXuongXe);
        req.input(`${p}thoiGianDatXe`, sql.DateTime, dtDatXe);
        req.input(`${p}bienKiemSoat`, sql.NVarChar, bienKiemSoat);
        req.input(`${p}soTai`, sql.NVarChar, soTai);
        req.input(`${p}dienThoaiTaiXe`, sql.NVarChar, dienThoaiTaiXe);
        req.input(`${p}dienThoaiKh`, sql.NVarChar, dienThoaiKh);
        req.input(`${p}hoTenKh`, sql.NVarChar, hoTenKh);
        req.input(`${p}diaDiemDon`, sql.NVarChar, diaDiemDon);
        req.input(`${p}diaDiemTra`, sql.NVarChar, diaDiemTra);
        req.input(`${p}diaDiem`, sql.NVarChar, rawDiaDiem);
        req.input(`${p}kmApp`, sql.Decimal(18, 3), kmApp);
        req.input(`${p}giaApp`, sql.Decimal(18, 2), giaApp);
        req.input(`${p}tienKhuyenMai`, sql.Decimal(18, 2), tienKhuyenMai);
        req.input(`${p}trangThai`, sql.NVarChar, trangThai);
        req.input(`${p}loaiDichVu`, sql.NVarChar, loaiDichVu);
        req.input(`${p}doiTac`, sql.NVarChar, doiTac);
        req.input(`${p}khuVuc`, sql.NVarChar, khuVuc);
        req.input(`${p}caDoiSoat`, sql.VarChar(20), caDoiSoat);
        req.input(`${p}ngayGoc`, sql.VarChar(20), caDoiSoat);
        req.input(`${p}isQua5h`, sql.Bit, 0);
        req.input(`${p}doanhThuThucTe`, sql.Decimal(18, 2), 0);
        req.input(`${p}nguoiTao`, sql.NVarChar, tenDangNhap);

        valueClauses.push(`(
          @${p}maCuocApp, @${p}thoiGianLenXe, @${p}thoiGianXuongXe, @${p}thoiGianDatXe, @${p}bienKiemSoat, @${p}soTai, @${p}dienThoaiTaiXe,
          @${p}dienThoaiKh, @${p}hoTenKh, @${p}diaDiemDon, @${p}diaDiemTra, @${p}diaDiem, @${p}kmApp, @${p}giaApp, @${p}tienKhuyenMai, @${p}trangThai, @${p}loaiDichVu,
          @${p}doiTac, @${p}khuVuc, @${p}caDoiSoat, @${p}ngayGoc, @${p}isQua5h, @${p}doanhThuThucTe, @${p}nguoiTao
        )`);
      });

      if (valueClauses.length > 0) {
        await req.query(`
          INSERT INTO [checker-namthang].[dbo].[duLieuCuocApp] (
            maCuocApp, thoiGianLenXe, thoiGianXuongXe, thoiGianDatXe, bienKiemSoat, soTai, dienThoaiTaiXe,
            dienThoaiKh, hoTenKh, diaDiemDon, diaDiemTra, diaDiem, kmApp, giaApp, tienKhuyenMai, trangThai, loaiDichVu,
            doiTac, khuVuc, caDoiSoat, ngayGoc, isQua5h, doanhThuThucTe, nguoiTao
          ) VALUES ${valueClauses.join(',\n')}
        `);
        inserted += valueClauses.length;
      }
    }

    // 9. Tự động đối soát và gắn cuốc App sang Cuốc xe đồng hồ
    let matchedCount = 0;
    try {
      const syncResult = await dongBoTatCaCuocXeApp(pool, caDoiSoat, tenDangNhap);
      matchedCount = syncResult?.matchedCount || 0;
    } catch (syncErr) {
      console.warn('[SyncAppAli] Lỗi khi tự động đối soát cuốc App sang Đồng hồ:', syncErr);
    }

    invalidateCheckerCache(caDoiSoat);

    const breakdownStr = Object.entries(matchedProvinceBreakdown)
      .map(([pName, cnt]) => `${pName}: ${cnt} cuốc`)
      .join(', ');

    return NextResponse.json({
      success: true,
      count: inserted,
      totalAliTrips,
      scannedProvinces: provinces.length,
      matchedCount,
      kmUpdatedCount,
      vnpayInserted: vnpaySyncSummary.vnpayInserted,
      vnpayMatchedCount: vnpaySyncSummary.vnpayMatchedCount,
      breakdown: matchedProvinceBreakdown,
      company: coNameDisplay,
      message:
        `Đồng bộ từ Ali (admin.nhaxeviet.vn) thành công cho ${coNameDisplay} trong ca ${displayRange}!\n` +
        `• Cuốc App Khách Hàng: ${inserted} cuốc (quét ${provinces.length} đơn vị, phát hiện tại: ${breakdownStr}) — ghép đồng hồ: ${matchedCount} cuốc\n` +
        `• Khuyến mãi App Khách Hàng (Doanh thu từng chuyến): cập nhật ${kmUpdatedCount} cuốc có khuyến mãi\n` +
        `• Đối tác VNPAY: ${vnpaySyncSummary.vnpayInserted} cuốc — ghép đồng hồ: ${vnpaySyncSummary.vnpayMatchedCount} cuốc`,
    });
  } catch (error: any) {
    console.error('[SyncAppAli] Lỗi:', error);
    return NextResponse.json(
      {
        success: false,
        error: error.message || 'Lỗi không xác định khi đồng bộ từ cổng Ali (admin.nhaxeviet.vn)',
      },
      { status: 500 }
    );
  }
}
