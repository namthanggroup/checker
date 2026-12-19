import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { dongBoTatCaCuocXeXanhSm } from '@/lib/checkerXanhSmCalc';
import { buildCompanyVehicleScopeSql } from '@/lib/autoMatchAllSources';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import {
  normalizeDriverCode,
  sqlNormalizeDriverCode,
} from '@/lib/driverCodeNormalizer';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

const INTERNAL_CRON_SECRET = process.env.CRON_SECRET || 'checker_namthang_daily_cron_2026';

const DEFAULT_GSM_PORTAL_URL = 'https://gsm-nt.namthanggroup.vn';

function formatShiftDateRangeForGsm(caDateStr: string): {
  caDoiSoat: string;
  fromDate: string;
  toDate: string;
  displayRange: string;
} {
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
  const nextDateStr = `${endObj.getFullYear()}-${pad(endObj.getMonth() + 1)}-${pad(endObj.getDate())}`;

  const fromDate = `${caDoiSoat}T05:00`;
  const toDate = `${nextDateStr}T05:00`;
  const displayRange = `05:00 ${pad(startObj.getDate())}/${pad(startObj.getMonth() + 1)}/${startObj.getFullYear()} - 05:00 ${pad(endObj.getDate())}/${pad(endObj.getMonth() + 1)}/${endObj.getFullYear()}`;

  return { caDoiSoat, fromDate, toDate, displayRange };
}

function inferKhuVucFromSoTai(rawSoTai: string): string {
  const st = (rawSoTai || '').trim().toUpperCase();
  if (st.startsWith('CM')) return 'Cà Mau';
  if (st.startsWith('BL') || st.startsWith('PLFBL')) return 'Bạc Liêu';
  if (st.startsWith('ST') || st.startsWith('PLFST')) return 'Sóc Trăng';
  if (st.startsWith('HG')) return 'Hậu Giang';
  if (st.startsWith('VL')) return 'Vĩnh Long';
  if (st.startsWith('CT')) return 'Cần Thơ';
  if (st.startsWith('AG')) return 'An Giang';
  if (st.startsWith('PQ')) return 'Phú Quốc';
  if (st.startsWith('RG') || st.startsWith('TH') || st.startsWith('KG')) return 'Rạch Giá';
  return '';
}

/**
 * Kiểm tra số tài xe có thuộc công ty của user đang thao tác hay không.
 */
function isSoTaiBelongingToCompany(
  rawSoTai: string,
  congTyId?: number | null,
  maCongTy?: string | null,
  tenCongTy?: string | null,
  requestedKhuVuc?: string | null
): boolean {
  const soTai = (rawSoTai || '').trim().toUpperCase();
  if (!soTai || !/^[A-Z]{2,5}\d+/i.test(soTai)) return false;

  // Nếu có chỉ định khu vực cụ thể trên bộ lọc giao diện (và không phải ALL)
  if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
    const kv = requestedKhuVuc.toLowerCase();
    if (kv.includes('cà mau')) return soTai.startsWith('CM');
    if (kv.includes('bạc liêu')) return ['BL', 'ST', 'HG', 'PLFBL', 'PLFST'].some((p) => soTai.startsWith(p));
    if (kv.includes('sóc trăng')) return ['ST', 'BL', 'HG', 'PLFBL', 'PLFST'].some((p) => soTai.startsWith(p));
    if (kv.includes('hậu giang')) return ['HG', 'BL', 'ST', 'PLFBL', 'PLFST'].some((p) => soTai.startsWith(p));
    if (kv.includes('vĩnh long')) return ['VL', 'CT'].some((p) => soTai.startsWith(p));
    if (kv.includes('cần thơ')) return ['CT', 'VL'].some((p) => soTai.startsWith(p));
    if (kv.includes('an giang')) return soTai.startsWith('AG');
    if (kv.includes('phú quốc')) return soTai.startsWith('PQ');
    if (kv.includes('rạch giá') || kv.includes('kiên giang')) {
      return ['RG', 'TH', 'KG'].some((p) => soTai.startsWith(p));
    }
  }

  // 1. Theo congTyId / maCongTy chuẩn trong DB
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

async function loginGsmPortal(
  pool: sql.ConnectionPool,
  preferredCongTyId?: number | null
): Promise<{ baseUrl: string; cookie: string }> {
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
      const b = (row.baseUrl || DEFAULT_GSM_PORTAL_URL).trim().replace(/\/orders\/?$/i, '').replace(/\/login\/?$/i, '').replace(/\/+$/, '');
      const u = (row.tenDangNhap || '').trim();
      const p = (row.matKhau || '').trim();
      if (u && p && !candidates.some((c) => c.baseUrl === b && c.username === u && c.password === p)) {
        candidates.push({ baseUrl: b || DEFAULT_GSM_PORTAL_URL, username: u, password: p });
      }
    }
  } catch (err) {
    console.warn('[SyncXanhSm] Không thể đọc cauHinhXanhSm:', err);
  }

  const fallbackBase = (process.env.GSM_PORTAL_URL || DEFAULT_GSM_PORTAL_URL).trim().replace(/\/+$/, '');
  const fallbackUser = (process.env.GSM_USERNAME || 'dttrung').trim();
  const fallbackPass = (process.env.GSM_PASSWORD || '123123').trim();
  if (!candidates.some((c) => c.username === fallbackUser && c.password === fallbackPass)) {
    candidates.push({ baseUrl: fallbackBase, username: fallbackUser, password: fallbackPass });
  }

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
        return { baseUrl: cand.baseUrl, cookie };
      }
    } catch (err) {
      console.warn(`[SyncXanhSm] Lỗi thử đăng nhập GSM với tài khoản ${cand.username}:`, err);
    }
  }

  throw new Error('Không thể đăng nhập vào cổng https://gsm-nt.namthanggroup.vn/. Vui lòng kiểm tra mục Quản lý tài khoản -> Tài Khoản Xanh SM.');
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const rawNgay = (body.ngay || '').trim();
    const requestedKhuVuc = (body.khuVuc || '').trim();
    const onlyMissing = Boolean(body.onlyMissing);

    if (!rawNgay) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng chọn ngày ca kinh doanh cần đồng bộ từ GSM.' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    const auth = await getAuthenticatedUser(request);

    const isCronRequest =
      request.headers.get('x-cron-secret') === INTERNAL_CRON_SECRET ||
      body.cronSecret === INTERNAL_CRON_SECRET;

    let congTyId: number | null = isCronRequest ? null : (auth?.congTyId ?? (body.congTyId ? Number(body.congTyId) : null));
    let maCongTy: string | null = isCronRequest ? null : (auth?.user?.maCongTy || null);
    let tenCongTy: string | null = isCronRequest ? null : (auth?.user?.tenCongTy || (body.tenCongTy ? String(body.tenCongTy) : null));
    let tenDangNhap: string = isCronRequest ? 'AutoSync_05h30' : (auth?.user?.tenDangNhap || (body.tenDangNhap ? String(body.tenDangNhap) : 'system'));
    const isAdmin: boolean = isCronRequest ? true : (auth?.isAdmin ?? false);

    if (!isCronRequest && !auth && body.userId) {
      const uRes = await pool
        .request()
        .input('uid', sql.Int, Number(body.userId))
        .query(`
          SELECT tk.tenDangNhap, tk.congTyId, ct.maCongTy, ct.tenCongTy
          FROM [checker-namthang].[dbo].[taiKhoan] tk
          LEFT JOIN [checker-namthang].[dbo].[congTy] ct ON tk.congTyId = ct.id
          WHERE tk.id = @uid
        `);
      if (uRes.recordset.length > 0) {
        const uRow = uRes.recordset[0];
        tenDangNhap = uRow.tenDangNhap || tenDangNhap;
        congTyId = uRow.congTyId ?? congTyId;
        maCongTy = uRow.maCongTy || maCongTy;
        tenCongTy = uRow.tenCongTy || tenCongTy;
      }
    } else if (congTyId && !maCongTy) {
      const ctRes = await pool
        .request()
        .input('cid', sql.Int, congTyId)
        .query(`SELECT maCongTy, tenCongTy FROM [checker-namthang].[dbo].[congTy] WHERE id = @cid`);
      if (ctRes.recordset.length > 0) {
        maCongTy = ctRes.recordset[0].maCongTy || maCongTy;
        tenCongTy = ctRes.recordset[0].tenCongTy || tenCongTy;
      }
    }

    const { caDoiSoat, fromDate, toDate, displayRange } = formatShiftDateRangeForGsm(rawNgay);
    // Từ ca mới 2026-11-28 trở đi: kích hoạt cơ chế vớt đầy đủ theo completedTime & đồng bộ trạng thái trung gian
    const isCompletedRescueShift = caDoiSoat >= '2026-11-28';

    // 1. Đăng nhập vào GSM Portal (https://gsm-nt.namthanggroup.vn) và gọi API tốc độ cao /api/orders/checker-sync
    const { baseUrl, cookie } = await loginGsmPortal(pool, congTyId);
    const targetStatuses = 'COMPLETED,IN PROCESS,SCHEDULED';
    const syncUrl = `${baseUrl}/api/orders/checker-sync?market=ALL&from_date=${encodeURIComponent(fromDate)}&to_date=${encodeURIComponent(toDate)}&statuses=${encodeURIComponent(targetStatuses)}`;

    const gsmRes = await fetch(syncUrl, {
      headers: {
        Cookie: cookie,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json',
      },
      cache: 'no-store',
    });

    if (!gsmRes.ok) {
      const errText = await gsmRes.text().catch(() => '');
      throw new Error(`Cổng GSM phản hồi lỗi HTTP ${gsmRes.status}: ${errText.slice(0, 200)}`);
    }

    const gsmJson = await gsmRes.json();
    if (!gsmJson || !gsmJson.success || !Array.isArray(gsmJson.data)) {
      throw new Error(gsmJson?.message || 'Dữ liệu trả về từ cổng GSM không hợp lệ.');
    }

    const rawOrders: any[] = gsmJson.data;

    // 2. Lấy bảng ánh xạ Biển kiểm soát -> Số tài từ [qlpt-namthang].[dbo].[phuongTien]
    const ptRes = await pool.request().query(`
      SELECT 
        REPLACE(REPLACE(REPLACE(UPPER(ISNULL(bienKiemSoat, '')), '-', ''), '.', ''), ' ', '') AS cleanPlate,
        UPPER(LTRIM(RTRIM(ISNULL(soTai, '')))) AS soTai
      FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
      WHERE bienKiemSoat IS NOT NULL AND soTai IS NOT NULL AND soTai <> ''
    `);

    const plateToSoTaiMap = new Map<string, string>();
    const validSoTaiSet = new Set<string>();
    for (const r of ptRes.recordset || []) {
      if (r.cleanPlate && r.soTai) {
        plateToSoTaiMap.set(r.cleanPlate, r.soTai);
        validSoTaiSet.add(r.soTai);
      }
    }

    // 3. Lọc các cuốc xe thuộc công ty của user quản lý
    const filteredOrders: any[] = [];
    let countCompleted = 0;
    let countInProcess = 0;
    let countScheduled = 0;

    for (const o of rawOrders) {
      const orderId = String(o.orderId || '').trim();
      if (!orderId) continue;

      const rawPlate = String(o.driverVehiclePlate || '').trim().toUpperCase();
      const cleanPlate = rawPlate.replace(/[-.\s]/g, '');
      const sapId = String(o.sapProfileId || '').trim().toUpperCase();

      // Ưu tiên lấy Số tài từ Biển kiểm soát trong CSDL phương tiện
      let soTai = plateToSoTaiMap.get(cleanPlate) || '';
      if (!soTai && sapId && validSoTaiSet.has(sapId)) {
        soTai = sapId;
      }

      const belongs = isSoTaiBelongingToCompany(
        soTai,
        isAdmin ? null : congTyId,
        isAdmin ? null : maCongTy,
        isAdmin ? null : tenCongTy,
        requestedKhuVuc && requestedKhuVuc !== 'ALL' ? requestedKhuVuc : null
      );

      if (!belongs) continue;

      const rawStatus = String(o.status || 'COMPLETED').trim().toUpperCase();
      const status =
        isCompletedRescueShift &&
        ['IN_PROCESS', 'ASSIGNED', 'WAITING_PAYMENT', 'PAYMENT_PENDING', 'CONFIRMING', 'WAITING_CONFIRMATION'].includes(rawStatus)
          ? 'IN PROCESS'
          : rawStatus;
      if (status === 'COMPLETED') countCompleted++;
      else if (status === 'IN PROCESS' || status === 'IN_PROCESS') countInProcess++;
      else if (status === 'SCHEDULED' || status === 'RESERVED') countScheduled++;

      const totalFeeDisplay = Math.round(Number(o.totalFeeDisplay) || 0);
      const totalPayDisplay = Math.round(
        o.totalPayDisplay !== undefined && o.totalPayDisplay !== null
          ? Number(o.totalPayDisplay)
          : totalFeeDisplay
      );
      const truChenhLech = Math.max(0, totalFeeDisplay - totalPayDisplay);
      const discount = Math.round(Number(o.discount) || truChenhLech || 0);
      const tipAmount = Math.round(Number(o.tipAmount ?? o.tip_amount ?? o.tip) || 0);
      const khuVuc = inferKhuVucFromSoTai(soTai);

      filteredOrders.push({
        orderId,
        orderTime: String(o.orderTime || '').trim() || null,
        completedTime: String(o.completedTime || o.completed_time || o.completeTime || '').trim() || null,
        driverPhoneNumber: String(o.driverPhoneNumber || '').trim() || null,
        driverVehiclePlate: rawPlate || null,
        pickUpAddress: String(o.pickUpAddress || '').trim() || null,
        dropOffAddress: String(o.dropOffAddress || '').trim() || null,
        distance: Math.round((Number(o.distance) || 0) * 100) / 100,
        paymentMethod: String(o.paymentMethod || 'cash').trim() || 'cash',
        discount,
        tipAmount,
        totalFeeDisplay,
        totalPayDisplay,
        soTai: soTai || null,
        status,
        customerPhoneNumber: String(o.customerPhoneNumber || '').trim() || null,
        serviceName: String(o.serviceName || 'Taxi điện Nam Thắng').trim() || 'Taxi điện Nam Thắng',
        khuVuc: khuVuc || null,
        caDoiSoat,
        ngayGoc: caDoiSoat,
        isQua5h: 0,
        maNhanVien: normalizeDriverCode(sapId) || null,
        hoTen: String(o.driverName || '').trim().toUpperCase() || null,
        truChenhLech,
        nguoiTao: tenDangNhap,
        matchedByCompletedTime: Boolean(o.matchedByCompletedTime),
        isSchedule: Boolean(o.isSchedule),
      });
    }

    // 4. Nếu cổng GSM chưa trả sẵn tipsResolved, gọi bổ sung /api/orders/checker-tips cho các cuốc không tiền mặt
    if (filteredOrders.length > 0 && !gsmJson.tipsResolved) {
      const nonCashItems = filteredOrders
        .filter(
          (o) =>
            o.status === 'COMPLETED' &&
            String(o.paymentMethod || 'cash').toLowerCase() !== 'cash' &&
            (!o.tipAmount || o.tipAmount <= 0)
        )
        .map((o) => ({ orderId: o.orderId, soTai: o.soTai || '' }));
      if (nonCashItems.length > 0) {
        try {
          const tipRes = await fetch(`${baseUrl}/api/orders/checker-tips`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Cookie: cookie,
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            },
            body: JSON.stringify({ items: nonCashItems }),
            cache: 'no-store',
          });
          if (tipRes.ok) {
            const tipJson = await tipRes.json().catch(() => null);
            if (tipJson?.success && tipJson?.data && typeof tipJson.data === 'object') {
              for (const o of filteredOrders) {
                const info = tipJson.data[o.orderId];
                if (info && typeof info === 'object') {
                  const tAmt = Math.round(Number(info.tipAmount) || 0);
                  if (tAmt > (o.tipAmount || 0)) o.tipAmount = tAmt;
                  const dAmt = Math.round(Number(info.discount) || 0);
                  if (dAmt > 0 && (!o.discount || o.discount <= 0)) o.discount = dAmt;
                  if (!o.completedTime && info.completedTime) {
                    o.completedTime = String(info.completedTime).trim();
                  }
                }
              }
            }
          }
        } catch (tipErr) {
          console.warn('[SyncXanhSm] Không thể tra cứu bổ sung Tip từ cổng GSM:', tipErr);
        }
      }
    }

    // Đảm bảo có cột đánh dấu cuốc thêm thủ công (+ Nhập Thủ Công) và gắn cờ tự động cho các cuốc đã nhập tay trước đó
    await pool.request().query(`
      IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'isManualCreated') IS NULL
        ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD isManualCreated BIT NULL;
    `);
    await pool.request().query(`
      UPDATE x
      SET x.isManualCreated = 1
      FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
      WHERE x.isManualCreated IS NULL
        AND (
          x.orderId LIKE 'GSM-%'
          OR x.nguoiTao = N'Checker'
          OR x.nguoiTao IN (
            SELECT tk.hoTen
            FROM [checker-namthang].[dbo].[taiKhoan] tk WITH (NOLOCK)
            WHERE tk.hoTen IS NOT NULL
              AND LTRIM(RTRIM(tk.hoTen)) <> ''
              AND LTRIM(RTRIM(tk.hoTen)) <> LTRIM(RTRIM(ISNULL(tk.tenDangNhap, '')))
          )
        );
    `);

    // 4b. (Từ ca >= 2026-11-30) Rà soát bổ sung các cuốc đang treo IN PROCESS / SCHEDULED hoặc 0km-0đ
    //     đã tồn tại trong ca đối soát (ví dụ cuốc chuyển Qua 5h kết thúc trước 05:00 hoặc bắt đầu > 8h trước)
    //     mà list-orders của ca mới chưa trả về đầy đủ thông tin hoàn thành.
    if (caDoiSoat >= '2026-11-30') {
      try {
        const pendReq = pool.request();
        pendReq.input('targetCaPend', sql.VarChar(20), caDoiSoat);
        const pendRes = await pendReq.query(`
          SELECT
            COALESCE(NULLIF(LTRIM(RTRIM(orderId)), ''), NULLIF(LTRIM(RTRIM(maCuocGsm)), '')) AS orderId,
            LTRIM(RTRIM(ISNULL(soTai, ''))) AS soTai,
            LTRIM(RTRIM(ISNULL(driverVehiclePlate, ISNULL(bienKiemSoat, '')))) AS plate,
            LTRIM(RTRIM(ISNULL(status, ''))) AS status,
            ISNULL(distance, ISNULL(kmGsm, 0)) AS distance,
            ISNULL(totalFeeDisplay, ISNULL(giaGsm, 0)) AS totalFeeDisplay
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK)
          WHERE caDoiSoat = @targetCaPend
            AND ISNULL(isHuy, 0) = 0
            AND ISNULL(isManualCreated, 0) = 0
            AND (
              UPPER(LTRIM(RTRIM(ISNULL(status, '')))) NOT IN ('COMPLETED', 'CANCELLED', 'CANCELED', N'HỦY', N'HOÀN THÀNH')
              OR (ISNULL(distance, ISNULL(kmGsm, 0)) <= 0 AND ISNULL(totalFeeDisplay, ISNULL(giaGsm, 0)) <= 0)
            )
        `);

        const filteredMapById = new Map<string, any>();
        for (const o of filteredOrders) {
          filteredMapById.set(o.orderId, o);
        }

        const lingeringItems: Array<{ orderId: string; soTai: string; plate: string }> = [];
        const seenLingering = new Set<string>();
        for (const r of pendRes.recordset || []) {
          const oid = String(r.orderId || '').trim();
          if (!oid || seenLingering.has(oid)) continue;
          const cleanPlate = String(r.plate || '').trim().toUpperCase().replace(/[-.\s]/g, '');
          const st = String(r.soTai || '').trim().toUpperCase() || plateToSoTaiMap.get(cleanPlate) || '';
          const belongs = isSoTaiBelongingToCompany(
            st,
            isAdmin ? null : congTyId,
            isAdmin ? null : maCongTy,
            isAdmin ? null : tenCongTy,
            requestedKhuVuc && requestedKhuVuc !== 'ALL' ? requestedKhuVuc : null
          );
          if (!belongs) continue;

          const existingInBatch = filteredMapById.get(oid);
          if (
            existingInBatch &&
            existingInBatch.status === 'COMPLETED' &&
            (Number(existingInBatch.distance) > 0 || Number(existingInBatch.totalFeeDisplay) > 0)
          ) {
            continue;
          }
          seenLingering.add(oid);
          lingeringItems.push({ orderId: oid, soTai: st, plate: cleanPlate });
        }

        if (lingeringItems.length > 0) {
          const detailRes = await fetch(`${baseUrl}/api/orders/checker-tips`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Cookie: cookie,
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            },
            body: JSON.stringify({
              items: lingeringItems.map((x) => ({ orderId: x.orderId, soTai: x.soTai })),
              includeFullDetail: true,
            }),
            cache: 'no-store',
          });

          if (detailRes.ok) {
            const detailJson = await detailRes.json().catch(() => null);
            if (detailJson?.success && detailJson?.data && typeof detailJson.data === 'object') {
              for (const item of lingeringItems) {
                const info = detailJson.data[item.orderId];
                if (!info || typeof info !== 'object') continue;
                const detStatusRaw = String(info.status || '').trim().toUpperCase();
                if (!detStatusRaw || detStatusRaw === 'CANCELLED' || detStatusRaw === 'CANCELED') continue;
                const detStatus = [
                  'IN_PROCESS',
                  'ASSIGNED',
                  'WAITING_PAYMENT',
                  'PAYMENT_PENDING',
                  'CONFIRMING',
                  'WAITING_CONFIRMATION',
                ].includes(detStatusRaw)
                  ? 'IN PROCESS'
                  : detStatusRaw;

                const detFee = Math.round(Number(info.totalFeeDisplay) || 0);
                const detPay = Math.round(
                  info.totalPayDisplay !== undefined && info.totalPayDisplay !== null
                    ? Number(info.totalPayDisplay)
                    : detFee
                );
                const detTruChenhLech = Math.max(0, detFee - detPay);
                const detDisc = Math.round(Number(info.discount) || detTruChenhLech || 0);
                const detDist = Math.round((Number(info.distance) || 0) * 100) / 100;
                const detTip = Math.round(Number(info.tipAmount) || 0);

                const existingInBatch = filteredMapById.get(item.orderId);
                if (existingInBatch) {
                  if (detStatus === 'COMPLETED') existingInBatch.status = 'COMPLETED';
                  if (detDist > 0) existingInBatch.distance = detDist;
                  if (detFee > 0) {
                    existingInBatch.totalFeeDisplay = detFee;
                    existingInBatch.totalPayDisplay = detPay;
                    existingInBatch.truChenhLech = detTruChenhLech;
                    existingInBatch.discount = detDisc;
                  }
                  if (detTip > (existingInBatch.tipAmount || 0)) existingInBatch.tipAmount = detTip;
                  if (info.completedTime) existingInBatch.completedTime = String(info.completedTime).trim();
                  if (info.orderTime) existingInBatch.orderTime = String(info.orderTime).trim();
                  if (info.dropOffAddress && !String(info.dropOffAddress).startsWith('Vị trí (0.000000')) {
                    existingInBatch.dropOffAddress = String(info.dropOffAddress).trim();
                  }
                  if (info.pickUpAddress && !String(info.pickUpAddress).startsWith('Vị trí (0.000000')) {
                    existingInBatch.pickUpAddress = String(info.pickUpAddress).trim();
                  }
                  if (info.serviceName) existingInBatch.serviceName = String(info.serviceName).trim();
                  if (info.paymentMethod) existingInBatch.paymentMethod = String(info.paymentMethod).trim();
                } else if (detStatus === 'COMPLETED' || detFee > 0 || detDist > 0) {
                  const khuVuc = inferKhuVucFromSoTai(item.soTai);
                  const synth = {
                    orderId: item.orderId,
                    orderTime: String(info.orderTime || '').trim() || null,
                    completedTime: String(info.completedTime || '').trim() || null,
                    driverPhoneNumber: String(info.driverPhoneNumber || '').trim() || null,
                    driverVehiclePlate: item.plate || null,
                    pickUpAddress: String(info.pickUpAddress || '').trim() || null,
                    dropOffAddress: String(info.dropOffAddress || '').trim() || null,
                    distance: detDist,
                    paymentMethod: String(info.paymentMethod || 'cash').trim() || 'cash',
                    discount: detDisc,
                    tipAmount: detTip,
                    totalFeeDisplay: detFee,
                    totalPayDisplay: detPay,
                    soTai: item.soTai || null,
                    status: detStatus,
                    customerPhoneNumber: null,
                    serviceName: String(info.serviceName || '').trim() || null,
                    khuVuc: khuVuc || null,
                    caDoiSoat,
                    ngayGoc: caDoiSoat,
                    isQua5h: 0,
                    maNhanVien: normalizeDriverCode(String(info.sapProfileId || '')) || null,
                    hoTen: String(info.driverName || '').trim().toUpperCase() || null,
                    truChenhLech: detTruChenhLech,
                    nguoiTao: tenDangNhap,
                    matchedByCompletedTime: false,
                    isSchedule: false,
                  };
                  filteredOrders.push(synth);
                  filteredMapById.set(item.orderId, synth);
                  if (detStatus === 'COMPLETED') countCompleted++;
                }
              }
            }
          }
        }
      } catch (pendErr) {
        console.warn('[SyncXanhSm] Không thể tra cứu bổ sung chi tiết đơn treo qua 5h:', pendErr);
      }
    }

    // 5. Đối chiếu các cuốc đã tồn tại trong duLieuCuocXanhSm:
    //    - Không nhân đôi cuốc đã chuyển Qua 5h (isQua5h = 1) hoặc cuốc lấy theo completedTime nhưng đã thuộc ca trước
    //    - Giữ nguyên cuốc đã gán tay (isManualMatch = 1) hoặc đã hủy tay (isHuy = 1), chỉ cập nhật bổ sung từ GSM
    //    - Giữ lại tipAmount > 0, tienVeViGsmApDung & ghiChuVeViGsm nếu đã có
    let insertedOrUpdatedCount = 0;
    let rescuedCompletedCount = 0;
    let scheduledMatchedCount = 0;

    if (filteredOrders.length > 0) {
      await pool.request().query(`
        IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'completedTime') IS NULL
          ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD completedTime DATETIME NULL;
        IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'tienVeViGsmApDung') IS NULL
          ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD tienVeViGsmApDung DECIMAL(18, 2) NULL;
        IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'ghiChuVeViGsm') IS NULL
          ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD ghiChuVeViGsm NVARCHAR(500) NULL;
      `);

      const existingVeViMap = new Map<
        string,
        { tienVeViGsmApDung: number | null; ghiChuVeViGsm: string | null; tipAmount: number }
      >();
      const existingOtherShiftSet = new Set<string>();
      const existingQua5hSet = new Set<string>();
      const existingProtectedSameShiftSet = new Set<string>();
      const existingManualCreatedSet = new Set<string>();
      const existingAnySet = new Set<string>();

      const incomingOrderIds = Array.from(new Set(filteredOrders.map((r) => r.orderId)));
      const CHUNK_SEL = 2500;
      for (let i = 0; i < incomingOrderIds.length; i += CHUNK_SEL) {
        const chunkIds = incomingOrderIds.slice(i, i + CHUNK_SEL);
        const selReq = pool.request();
        selReq.input('jsonIds', sql.NVarChar(sql.MAX), JSON.stringify(chunkIds));
        const exRes = await selReq.query(`
          SELECT
            orderId, maCuocGsm, caDoiSoat, status, cuocDongHoId,
            ISNULL(isQua5h, 0) AS isQua5h,
            ISNULL(isManualMatch, 0) AS isManualMatch,
            ISNULL(isManualCreated, 0) AS isManualCreated,
            ISNULL(isHuy, 0) AS isHuy,
            tienVeViGsmApDung, ghiChuVeViGsm, ISNULL(tipAmount, 0) AS tipAmount
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK)
          WHERE orderId IN (SELECT value FROM OPENJSON(@jsonIds))
             OR maCuocGsm IN (SELECT value FROM OPENJSON(@jsonIds))
        `);
        for (const row of exRes.recordset || []) {
          const k = String(row.orderId || row.maCuocGsm || '').trim();
          if (!k) continue;
          existingAnySet.add(k);
          if (row.isManualCreated) {
            existingManualCreatedSet.add(k);
            continue;
          }
          const rowCa = String(row.caDoiSoat || '').trim();
          if (!isCompletedRescueShift) {
            if (row.isQua5h) {
              existingQua5hSet.add(k);
            }
            if (rowCa && rowCa !== caDoiSoat) {
              existingOtherShiftSet.add(k);
            } else if (rowCa === caDoiSoat && (row.isManualMatch || row.isHuy)) {
              existingProtectedSameShiftSet.add(k);
            }
          } else {
            // Bảo toàn tuyệt đối dữ liệu của ca hiện tại <= 2026-11-29:
            // - Nếu bản ghi nằm đúng ở ca đang đồng bộ và đã chuyển qua 5h / gán tay / hủy tay -> cập nhật tại chỗ (bổ sung completedTime, status, KM, giá cước...)
            // - Nếu bản ghi nằm ở ca khác: khóa bỏ qua khi đã chuyển qua 5h sang ca khác, thuộc ca <= 2026-11-29,
            //   hoặc đã COMPLETED / đã khớp đồng hồ / gán tay / hủy tay ở ca trước
            if (rowCa === caDoiSoat) {
              if (row.isManualMatch || row.isHuy || row.isQua5h) {
                existingProtectedSameShiftSet.add(k);
              }
            } else if (rowCa) {
              if (row.isQua5h) {
                existingQua5hSet.add(k);
              } else {
                const rowSt = String(row.status || '').trim().toUpperCase();
                if (
                  rowCa <= '2026-11-29' ||
                  rowSt === 'COMPLETED' ||
                  row.cuocDongHoId != null ||
                  row.isManualMatch ||
                  row.isHuy
                ) {
                  existingOtherShiftSet.add(k);
                }
              }
            }
          }
          if (
            row.tienVeViGsmApDung != null ||
            (row.ghiChuVeViGsm && String(row.ghiChuVeViGsm).trim() !== '') ||
            Number(row.tipAmount) > 0
          ) {
            existingVeViMap.set(k, {
              tienVeViGsmApDung: row.tienVeViGsmApDung != null ? Number(row.tienVeViGsmApDung) : null,
              ghiChuVeViGsm: row.ghiChuVeViGsm || null,
              tipAmount: Math.round(Number(row.tipAmount) || 0),
            });
          }
        }
      }

      const ordersToInsert: any[] = [];
      const ordersToUpdateInPlace: any[] = [];

      for (const o of filteredOrders) {
        // Bỏ qua hoàn toàn các ID Xanh SM đã được user thêm thủ công (+ Nhập Thủ Công)
        if (existingManualCreatedSet.has(o.orderId)) {
          continue;
        }
        // Chế độ đồng bộ bù (onlyMissing): chỉ chèn các ID chưa tồn tại trong DB, giữ nguyên toàn bộ bản ghi đã có
        if (onlyMissing && existingAnySet.has(o.orderId)) {
          continue;
        }
        // Bỏ qua cuốc đã được chuyển Qua 5h
        if (existingQua5hSet.has(o.orderId)) {
          continue;
        }
        // Nếu cuốc lấy vớt theo completedTime (orderTime < 05:00) nhưng đã tồn tại ở ca trước -> bỏ qua để không trùng ca
        if (o.matchedByCompletedTime && existingOtherShiftSet.has(o.orderId)) {
          continue;
        }
        if (o.matchedByCompletedTime) {
          rescuedCompletedCount++;
        }
        if (o.isSchedule) {
          scheduledMatchedCount++;
        }
        // Nếu cuốc trong ca đã được chuyển Qua 5h (isQua5h = 1), gán tay đồng hồ (isManualMatch = 1) hoặc hủy tay (isHuy = 1) -> cập nhật tại chỗ, không xóa
        if (existingProtectedSameShiftSet.has(o.orderId)) {
          ordersToUpdateInPlace.push(o);
          continue;
        }
        const ex = existingVeViMap.get(o.orderId);
        if (ex) {
          if (ex.tienVeViGsmApDung !== null) o.tienVeViGsmApDung = ex.tienVeViGsmApDung;
          if (ex.ghiChuVeViGsm !== null) o.ghiChuVeViGsm = ex.ghiChuVeViGsm;
          if (ex.tipAmount > (o.tipAmount || 0)) o.tipAmount = ex.tipAmount;
        }
        ordersToInsert.push(o);
      }

      insertedOrUpdatedCount = ordersToInsert.length + ordersToUpdateInPlace.length;

      if (ordersToUpdateInPlace.length > 0) {
        const updReq = pool.request();
        updReq.input('targetCa', sql.VarChar(20), caDoiSoat);
        updReq.input('jsonUpd', sql.NVarChar(sql.MAX), JSON.stringify(ordersToUpdateInPlace));
        await updReq.query(`
          UPDATE x
          SET
            x.orderTime = COALESCE(TRY_CONVERT(DATETIME, NULLIF(j.orderTime, ''), 120), TRY_CONVERT(DATETIME, NULLIF(j.orderTime, '')), x.orderTime),
            x.thoiGianCuoc = COALESCE(TRY_CONVERT(DATETIME, NULLIF(j.orderTime, ''), 120), TRY_CONVERT(DATETIME, NULLIF(j.orderTime, '')), x.thoiGianCuoc),
            x.completedTime = COALESCE(TRY_CONVERT(DATETIME, NULLIF(j.completedTime, ''), 120), TRY_CONVERT(DATETIME, NULLIF(j.completedTime, '')), x.completedTime),
            x.driverPhoneNumber = COALESCE(NULLIF(j.driverPhoneNumber, ''), x.driverPhoneNumber),
            x.maNhanVien = COALESCE(NULLIF(j.maNhanVien, ''), NULLIF(x.maNhanVien, '')),
            x.hoTen = COALESCE(NULLIF(j.hoTen, ''), NULLIF(x.hoTen, '')),
            x.status = COALESCE(NULLIF(j.status, ''), x.status),
            x.tipAmount = CASE WHEN ISNULL(j.tipAmount, 0) > ISNULL(x.tipAmount, 0) THEN j.tipAmount ELSE x.tipAmount END,
            x.soTai = CASE WHEN @targetCa >= '2026-11-30' THEN COALESCE(NULLIF(x.soTai, ''), NULLIF(j.soTai, '')) ELSE x.soTai END,
            x.pickUpAddress = CASE WHEN @targetCa >= '2026-11-30' AND j.pickUpAddress IS NOT NULL AND j.pickUpAddress <> '' AND j.pickUpAddress NOT LIKE N'Vị trí (0.000000%' THEN j.pickUpAddress ELSE x.pickUpAddress END,
            x.dropOffAddress = CASE WHEN @targetCa >= '2026-11-30' AND j.dropOffAddress IS NOT NULL AND j.dropOffAddress <> '' AND j.dropOffAddress NOT LIKE N'Vị trí (0.000000%' THEN j.dropOffAddress ELSE x.dropOffAddress END,
            x.serviceName = CASE WHEN @targetCa >= '2026-11-30' AND j.serviceName IS NOT NULL AND j.serviceName <> '' THEN j.serviceName ELSE x.serviceName END,
            x.paymentMethod = CASE WHEN @targetCa >= '2026-11-30' AND j.paymentMethod IS NOT NULL AND j.paymentMethod <> '' THEN j.paymentMethod ELSE x.paymentMethod END,
            x.distance = CASE WHEN @targetCa >= '2026-11-30' AND ISNULL(j.distance, 0) > 0 THEN j.distance ELSE x.distance END,
            x.kmGsm = CASE WHEN @targetCa >= '2026-11-30' AND ISNULL(j.distance, 0) > 0 THEN j.distance ELSE x.kmGsm END,
            x.totalFeeDisplay = CASE WHEN @targetCa >= '2026-11-30' AND ISNULL(j.totalFeeDisplay, 0) > 0 THEN j.totalFeeDisplay ELSE x.totalFeeDisplay END,
            x.giaGsm = CASE WHEN @targetCa >= '2026-11-30' AND ISNULL(j.totalFeeDisplay, 0) > 0 THEN j.totalFeeDisplay ELSE x.giaGsm END,
            x.totalPayDisplay = CASE WHEN @targetCa >= '2026-11-30' AND ISNULL(j.totalFeeDisplay, 0) > 0 THEN j.totalPayDisplay ELSE x.totalPayDisplay END,
            x.veViGsm = CASE WHEN @targetCa >= '2026-11-30' AND ISNULL(j.totalFeeDisplay, 0) > 0 THEN j.totalPayDisplay ELSE x.veViGsm END,
            x.discount = CASE WHEN @targetCa >= '2026-11-30' AND (ISNULL(j.discount, 0) > 0 OR ISNULL(j.totalFeeDisplay, 0) > 0) THEN j.discount ELSE x.discount END,
            x.truChenhLechGsm = CASE WHEN @targetCa >= '2026-11-30' AND ISNULL(j.totalFeeDisplay, 0) > 0 THEN j.truChenhLech ELSE x.truChenhLechGsm END,
            x.doanhThuThucTe = CASE
              WHEN @targetCa < '2026-11-30' THEN x.doanhThuThucTe
              WHEN ISNULL(x.isHuy, 0) = 1 THEN 0
              WHEN x.cuocDongHoId IS NOT NULL AND ISNULL(x.isVuotNguongKm, 0) = 1 THEN ISNULL(x.giaDongHo, x.doanhThuThucTe)
              WHEN ISNULL(j.totalFeeDisplay, 0) > 0 THEN j.totalFeeDisplay
              ELSE x.doanhThuThucTe
            END
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
          INNER JOIN OPENJSON(@jsonUpd) WITH (
            orderId NVARCHAR(50),
            orderTime VARCHAR(50),
            completedTime VARCHAR(50),
            driverPhoneNumber NVARCHAR(50),
            maNhanVien NVARCHAR(50),
            hoTen NVARCHAR(100),
            soTai NVARCHAR(50),
            pickUpAddress NVARCHAR(500),
            dropOffAddress NVARCHAR(500),
            serviceName NVARCHAR(100),
            paymentMethod NVARCHAR(50),
            distance DECIMAL(10,2),
            totalFeeDisplay DECIMAL(18,2),
            totalPayDisplay DECIMAL(18,2),
            discount DECIMAL(18,2),
            truChenhLech DECIMAL(18,2),
            status NVARCHAR(50),
            tipAmount DECIMAL(18,2)
          ) j ON (x.orderId = j.orderId OR x.maCuocGsm = j.orderId)
          WHERE x.caDoiSoat = @targetCa
            AND ISNULL(x.isManualCreated, 0) = 0;
        `);
      }

      if (ordersToInsert.length > 0) {
        const delIds = ordersToInsert.map((r) => r.orderId);
        const CHUNK_DEL = 2500;
        for (let i = 0; i < delIds.length; i += CHUNK_DEL) {
          const chunkIds = delIds.slice(i, i + CHUNK_DEL);
          const delReq = pool.request();
          delReq.input('jsonIds', sql.NVarChar(sql.MAX), JSON.stringify(chunkIds));
          delReq.input('targetCaDel', sql.VarChar(20), caDoiSoat);
          delReq.input('isRescueShift', sql.Bit, isCompletedRescueShift ? 1 : 0);
          await delReq.query(`
            DELETE FROM [checker-namthang].[dbo].[duLieuCuocXanhSm]
            WHERE (orderId IN (SELECT value FROM OPENJSON(@jsonIds)) OR maCuocGsm IN (SELECT value FROM OPENJSON(@jsonIds)))
              AND ISNULL(isQua5h, 0) = 0
              AND ISNULL(isManualMatch, 0) = 0
              AND ISNULL(isManualCreated, 0) = 0
              AND ISNULL(isHuy, 0) = 0
              AND (
                caDoiSoat = @targetCaDel
                OR (@isRescueShift = 1 AND @targetCaDel > '2026-11-30' AND caDoiSoat >= '2026-11-30')
              );
          `);
        }

        // Batch Insert vào [checker-namthang].[dbo].[duLieuCuocXanhSm]
        const CHUNK_INS = 2000;
        for (let i = 0; i < ordersToInsert.length; i += CHUNK_INS) {
          const chunk = ordersToInsert.slice(i, i + CHUNK_INS);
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
              khuVuc, caDoiSoat, ngayGoc, isQua5h, maNhanVien, hoTen, truChenhLechGsm, nguoiTao,
              tienVeViGsmApDung, ghiChuVeViGsm
            )
            SELECT 
              j.orderId, j.orderId,
              COALESCE(TRY_CONVERT(DATETIME, j.orderTime, 120), TRY_CONVERT(DATETIME, j.orderTime)),
              COALESCE(TRY_CONVERT(DATETIME, j.orderTime, 120), TRY_CONVERT(DATETIME, j.orderTime)),
              COALESCE(TRY_CONVERT(DATETIME, NULLIF(j.completedTime, ''), 120), TRY_CONVERT(DATETIME, NULLIF(j.completedTime, ''))),
              j.driverPhoneNumber, j.driverVehiclePlate, j.driverVehiclePlate,
              j.pickUpAddress, j.dropOffAddress, TRY_CONVERT(DECIMAL(10,2), j.distance), TRY_CONVERT(DECIMAL(10,2), j.distance),
              j.paymentMethod, TRY_CONVERT(DECIMAL(18,2), j.discount), TRY_CONVERT(DECIMAL(18,2), j.tipAmount),
              TRY_CONVERT(DECIMAL(18,2), j.totalFeeDisplay), TRY_CONVERT(DECIMAL(18,2), j.totalFeeDisplay),
              TRY_CONVERT(DECIMAL(18,2), j.totalPayDisplay), TRY_CONVERT(DECIMAL(18,2), j.totalPayDisplay),
              j.soTai, j.status, j.customerPhoneNumber, j.serviceName,
              j.khuVuc, j.caDoiSoat, j.ngayGoc, j.isQua5h, j.maNhanVien, j.hoTen, TRY_CONVERT(DECIMAL(18,2), j.truChenhLech), j.nguoiTao,
              TRY_CONVERT(DECIMAL(18,2), j.tienVeViGsmApDung), j.ghiChuVeViGsm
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
              nguoiTao NVARCHAR(100),
              tienVeViGsmApDung DECIMAL(18,2),
              ghiChuVeViGsm NVARCHAR(500)
            ) AS j
          `);
        }
      }

      // 6. Bổ sung thông tin ca trực (Mã tài xế, Họ tên tài xế, Khu vực) từ duLieuDanhSachLenCa (khoanh vùng theo công ty và chỉ ghi khi thực sự thay đổi)
      const syncXsmVScope = buildCompanyVehicleScopeSql(isAdmin ? null : (congTyId ?? null));
      const xsmAliasScopeSql = syncXsmVScope?.hasScope ? `AND ${syncXsmVScope.srcAlias('x.', 'driverVehiclePlate')}` : '';
      try {
        const matchReq = pool.request();
        matchReq.input('targetCa', sql.VarChar(20), caDoiSoat);
        await matchReq.query(`
          SET NOCOUNT ON;
          DROP TABLE IF EXISTS #ActiveShiftsGsm;

          SELECT 
            REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '') AS cleanPlate,
            soTai,
            ${sqlNormalizeDriverCode('maTaiXe')} AS maTaiXe,
            hoTenTaiXe,
            khuVuc,
            thoiGianLenCa,
            ISNULL(thoiGianTraCa, '2099-01-01') AS thoiGianTraCa
          INTO #ActiveShiftsGsm
          FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] WITH (NOLOCK)
          WHERE (trangThaiCa IS NULL OR trangThaiCa NOT LIKE N'%xuống%');

          CREATE NONCLUSTERED INDEX IX_ShiftsGsm_BS ON #ActiveShiftsGsm(cleanPlate, thoiGianLenCa);
          CREATE NONCLUSTERED INDEX IX_ShiftsGsm_ST ON #ActiveShiftsGsm(soTai, thoiGianLenCa);

          UPDATE x
          SET 
            x.maNhanVien = v.targetMaNv,
            x.hoTen = v.targetHoTen,
            x.khuVuc = v.targetKhuVuc
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
          OUTER APPLY (
            SELECT TOP 1 s.maTaiXe, s.hoTenTaiXe, s.khuVuc
            FROM #ActiveShiftsGsm s
            WHERE (
              s.cleanPlate = REPLACE(REPLACE(REPLACE(COALESCE(x.driverVehiclePlate, x.bienKiemSoat), '-', ''), '.', ''), ' ', '')
              OR (s.soTai IS NOT NULL AND x.soTai IS NOT NULL AND s.soTai = x.soTai)
            )
            AND s.thoiGianLenCa <= x.orderTime
            AND s.thoiGianTraCa >= x.orderTime
            ORDER BY s.thoiGianLenCa DESC
          ) ca_active
          CROSS APPLY (
            SELECT
              COALESCE(ca_active.maTaiXe, NULLIF(x.maNhanVien, '')) AS targetMaNv,
              UPPER(COALESCE(ca_active.hoTenTaiXe, NULLIF(x.hoTen, ''))) AS targetHoTen,
              COALESCE(ca_active.khuVuc, x.khuVuc) AS targetKhuVuc
          ) v
          WHERE x.caDoiSoat = @targetCa
            ${xsmAliasScopeSql}
            AND (
              ISNULL(x.maNhanVien, N'') <> ISNULL(v.targetMaNv, N'')
              OR ISNULL(x.hoTen, N'') <> ISNULL(v.targetHoTen, N'')
              OR ISNULL(x.khuVuc, N'') <> ISNULL(v.targetKhuVuc, N'')
            );

          DROP TABLE IF EXISTS #ActiveShiftsGsm;
        `);
      } catch (matchErr) {
        console.warn('[SyncXanhSm] Lỗi khi cập nhật thông tin ca trực cho cuốc Xanh SM:', matchErr);
      }
    }

    // 7. Tự động đối soát với Cuốc xe đồng hồ (Thô) trong phạm vi công ty
    const syncXsmScopeFinal = buildCompanyVehicleScopeSql(isAdmin ? null : (congTyId ?? null));
    let matchedCount = 0;
    try {
      const syncRes = await dongBoTatCaCuocXeXanhSm(pool, caDoiSoat, tenDangNhap, syncXsmScopeFinal);
      matchedCount = syncRes.matchedCount || 0;
    } catch (syncErr) {
      console.warn('[SyncXanhSm] Lỗi khi đối soát tự động Xanh SM với đồng hồ:', syncErr);
    }

    invalidateCheckerCache(caDoiSoat);

    const scopeLabel = isAdmin
      ? requestedKhuVuc && requestedKhuVuc !== 'ALL'
        ? `Khu vực ${requestedKhuVuc}`
        : 'Tất cả đơn vị'
      : tenCongTy || maCongTy || 'Đơn vị quản lý';

    const extraNoteParts: string[] = [];
    if (scheduledMatchedCount > 0) extraNoteParts.push(`Đặt lịch trước: ${scheduledMatchedCount}`);
    if (rescuedCompletedCount > 0) extraNoteParts.push(`Vớt theo giờ hoàn thành: ${rescuedCompletedCount}`);
    const extraNote = extraNoteParts.length > 0 ? `, ${extraNoteParts.join(', ')}` : '';

    return NextResponse.json({
      success: true,
      message: `Đồng bộ GSM thành công (${scopeLabel} | Ca ${displayRange}): Đã cập nhật ${insertedOrUpdatedCount}/${rawOrders.length} cuốc Xanh SM (Hoàn thành: ${countCompleted}, Đang trong chuyến: ${countInProcess}, Đang lên lịch: ${countScheduled}${extraNote} — Khớp ${matchedCount} cuốc đồng hồ).`,
      stats: {
        caDoiSoat,
        displayRange,
        scopeLabel,
        totalGsmOrders: rawOrders.length,
        companyMatchedCount: insertedOrUpdatedCount,
        countCompleted,
        countInProcess,
        countScheduled,
        scheduledMatchedCount,
        rescuedCompletedCount,
        matchedCount,
      },
    });
  } catch (err: any) {
    console.error('[POST /api/checker/sync-xanh-sm] Error:', err);
    return NextResponse.json(
      {
        success: false,
        error: err.message || 'Lỗi khi đồng bộ dữ liệu Xanh SM từ cổng GSM.',
      },
      { status: 500 }
    );
  }
}

