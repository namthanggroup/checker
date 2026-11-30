import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import { POST as syncHopDongPost } from '@/app/api/checker/sync-hop-dong/route';
import { POST as syncAppAliPost } from '@/app/api/checker/sync-app-ali/route';
import { POST as syncXanhSmPost } from '@/app/api/checker/sync-xanh-sm/route';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const INTERNAL_CRON_SECRET = process.env.CRON_SECRET || 'checker_namthang_daily_cron_2026';

/**
 * Tính ngày ca đối soát = Today - 1 theo múi giờ Việt Nam (UTC+7)
 */
function getYesterdayVnDateStr(): string {
  const vnNowMs = Date.now() + 7 * 60 * 60 * 1000;
  const vnYesterday = new Date(vnNowMs - 24 * 60 * 60 * 1000);
  const yyyy = vnYesterday.getUTCFullYear();
  const mm = String(vnYesterday.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(vnYesterday.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getVnTimestampStr(): string {
  const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return vnNow.toISOString().replace('T', ' ').slice(0, 19) + ' (+07:00)';
}

function buildInternalSubRequest(url: string, payload: Record<string, any>): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-cron-secret': INTERNAL_CRON_SECRET,
    },
    body: JSON.stringify({
      ...payload,
      cronSecret: INTERNAL_CRON_SECRET,
    }),
  });
}

async function runDailySync(request: NextRequest) {
  const startedAtMs = Date.now();
  const startedAtVn = getVnTimestampStr();

  try {
    const { searchParams } = new URL(request.url);
    const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};

    const providedSecret =
      request.headers.get('x-cron-secret') ||
      searchParams.get('secret') ||
      body.secret ||
      body.cronSecret ||
      '';

    const auth = await getAuthenticatedUser(request);
    if (providedSecret !== INTERNAL_CRON_SECRET && !auth?.isAdmin) {
      return NextResponse.json(
        {
          success: false,
          error: 'Unauthorized: Yêu cầu cron secret hợp lệ hoặc tài khoản ADMIN.',
        },
        { status: 401 }
      );
    }

    const rawNgay = (searchParams.get('ngay') || body.ngay || '').trim();
    const caDoiSoat = rawNgay || getYesterdayVnDateStr();

    console.log(
      `[CronDailySync 05:30] Bắt đầu đồng bộ tự động toàn hệ thống cho ca đối soát ${caDoiSoat} lúc ${startedAtVn}`
    );

    const results: Record<string, any> = {};

    // 1. Đồng bộ Hợp đồng / Tour từ SQL (NhapHopDong) cho tất cả công ty
    try {
      const t0 = Date.now();
      const hdReq = buildInternalSubRequest('http://127.0.0.1:3008/api/checker/sync-hop-dong', {
        ngay: caDoiSoat,
        khuVuc: 'ALL',
      });
      const hdRes = await syncHopDongPost(hdReq);
      const hdJson = await hdRes.json();
      results.hopDongSql = {
        ...hdJson,
        durationMs: Date.now() - t0,
      };
      console.log(
        `[CronDailySync 05:30] [1/4 Hợp đồng SQL] Hoàn tất (${Date.now() - t0}ms): count=${hdJson?.count ?? 0}`
      );
    } catch (err: any) {
      console.error('[CronDailySync 05:30] [1/4 Hợp đồng SQL] Lỗi:', err);
      results.hopDongSql = { success: false, error: err?.message || String(err) };
    }

    // 2. Đồng bộ Cuốc App Khách Hàng (kèm Khuyến mãi) & Cuốc VNPAY từ Ali cho tất cả công ty
    try {
      const t0 = Date.now();
      const aliAppVnpReq = buildInternalSubRequest('http://127.0.0.1:3008/api/checker/sync-app-ali', {
        ngay: caDoiSoat,
        khuVuc: 'ALL',
      });
      const aliAppVnpRes = await syncAppAliPost(aliAppVnpReq);
      const aliAppVnpJson = await aliAppVnpRes.json();
      results.appKhachHangVaVnpayAli = {
        ...aliAppVnpJson,
        durationMs: Date.now() - t0,
      };
      console.log(
        `[CronDailySync 05:30] [2/4 App KH & VNPAY từ Ali] Hoàn tất (${Date.now() - t0}ms): app=${aliAppVnpJson?.count ?? 0}, vnpay=${aliAppVnpJson?.vnpayInserted ?? 0}`
      );
    } catch (err: any) {
      console.error('[CronDailySync 05:30] [2/4 App KH & VNPAY từ Ali] Lỗi:', err);
      results.appKhachHangVaVnpayAli = { success: false, error: err?.message || String(err) };
    }

    // 3. Đồng bộ Cuốc Xanh SM từ cổng GSM (gsm-nt.namthanggroup.vn) cho tất cả công ty
    try {
      const t0 = Date.now();
      const gsmReq = buildInternalSubRequest('http://127.0.0.1:3008/api/checker/sync-xanh-sm', {
        ngay: caDoiSoat,
        khuVuc: 'ALL',
      });
      const gsmRes = await syncXanhSmPost(gsmReq);
      const gsmJson = await gsmRes.json();
      results.xanhSmGsm = {
        ...gsmJson,
        durationMs: Date.now() - t0,
      };
      console.log(
        `[CronDailySync 05:30] [3/4 Xanh SM từ GSM] Hoàn tất (${Date.now() - t0}ms): count=${gsmJson?.stats?.companyMatchedCount ?? 0}`
      );
    } catch (err: any) {
      console.error('[CronDailySync 05:30] [3/4 Xanh SM từ GSM] Lỗi:', err);
      results.xanhSmGsm = { success: false, error: err?.message || String(err) };
    }

    // 4. Đồng bộ bổ sung Cuốc Xanh SM & Tiền Tip từ cổng Ali (Đối tác GSM) cho tất cả công ty
    try {
      const t0 = Date.now();
      const aliGsmReq = buildInternalSubRequest('http://127.0.0.1:3008/api/checker/sync-app-ali', {
        ngay: caDoiSoat,
        khuVuc: 'ALL',
        mode: 'gsm',
      });
      const aliGsmRes = await syncAppAliPost(aliGsmReq);
      const aliGsmJson = await aliGsmRes.json();
      results.xanhSmAli = {
        ...aliGsmJson,
        durationMs: Date.now() - t0,
      };
      console.log(
        `[CronDailySync 05:30] [4/4 Xanh SM từ Ali] Hoàn tất (${Date.now() - t0}ms): new=${aliGsmJson?.count ?? 0}, skipped=${aliGsmJson?.skippedExistingCount ?? 0}, tipUpdated=${aliGsmJson?.tipUpdatedCount ?? 0}`
      );
    } catch (err: any) {
      console.error('[CronDailySync 05:30] [4/4 Xanh SM từ Ali] Lỗi:', err);
      results.xanhSmAli = { success: false, error: err?.message || String(err) };
    }

    // Làm mới cache toàn hệ thống cho ca đối soát vừa đồng bộ
    invalidateCheckerCache(caDoiSoat);

    const totalDurationMs = Date.now() - startedAtMs;
    const finishedAtVn = getVnTimestampStr();

    console.log(
      `[CronDailySync 05:30] Hoàn tất toàn bộ 4 nguồn dữ liệu cho ca ${caDoiSoat} trong ${totalDurationMs}ms lúc ${finishedAtVn}`
    );

    return NextResponse.json({
      success: true,
      caDoiSoat,
      scope: 'ALL_COMPANIES',
      startedAtVn,
      finishedAtVn,
      totalDurationMs,
      summary: {
        hopDongInserted: results.hopDongSql?.count ?? 0,
        appKhachHangInserted: results.appKhachHangVaVnpayAli?.count ?? 0,
        appKhuyenMaiUpdated: results.appKhachHangVaVnpayAli?.kmUpdatedCount ?? 0,
        vnpayInserted: results.appKhachHangVaVnpayAli?.vnpayInserted ?? 0,
        xanhSmFromGsm: results.xanhSmGsm?.stats?.companyMatchedCount ?? 0,
        xanhSmAdditionalFromAli: results.xanhSmAli?.count ?? 0,
        xanhSmTipsUpdated: results.xanhSmAli?.tipUpdatedCount ?? 0,
      },
      details: results,
    });
  } catch (error: any) {
    console.error('[CronDailySync 05:30] Lỗi tổng:', error);
    return NextResponse.json(
      {
        success: false,
        error: error?.message || 'Lỗi không xác định khi chạy đồng bộ tự động 05h30',
      },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  return runDailySync(request);
}

export async function POST(request: NextRequest) {
  return runDailySync(request);
}
