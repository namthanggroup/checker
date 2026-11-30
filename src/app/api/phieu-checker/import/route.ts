import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { getDbPool } from '@/lib/db';
import { buildPhieuCheckerImportPayload, buildDriverQrContext } from '@/lib/phieuCheckerPayloadService';

export const dynamic = 'force-dynamic';
export const maxDuration = 180;

const DEFAULT_IMPORT_URL = 'https://taxinamthang.com/api/ShiftWork/upsert-daily/';

async function postUpstreamBatch(
  importUrl: string,
  batchShiftWorks: any[],
  timeoutMs: number = 165000
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const upstream = await fetch(importUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shiftWorks: batchShiftWorks }),
      cache: 'no-store',
      signal: controller.signal,
    });
    const upstreamText = await upstream.text();
    let upstreamData: unknown = upstreamText;
    try {
      upstreamData = upstreamText ? JSON.parse(upstreamText) : null;
    } catch {
      // API đích có thể trả plain text
    }
    const upstreamRejected =
      upstreamData &&
      typeof upstreamData === 'object' &&
      (('success' in upstreamData && (upstreamData as any).success === false) ||
        ('status' in upstreamData && (upstreamData as any).status === false));

    return {
      ok: upstream.ok && !upstreamRejected,
      status: upstream.status,
      data: upstreamData,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const clientUserIdHeader = request.headers.get('x-user-id');

    const body = await request.json();
    const clientUserId = body?.userId ?? clientUserIdHeader;
    const clientCongTyId = body?.congTyId ?? body?.meta?.congTyId ?? null;

    if (!auth && !clientUserId) {
      return NextResponse.json({ success: false, error: 'Phiên đăng nhập không hợp lệ' }, { status: 401 });
    }

    let shiftWorks: any[] | null = Array.isArray(body?.shiftWorks) ? body.shiftWorks : null;
    let unmatchedContracts = Number(body?.meta?.unmatchedContracts || 0);
    let unmatchedTrips = Number(body?.meta?.unmatchedTrips || 0);

    // Chế độ tối ưu tốc độ cao: tổng hợp trực tiếp trên Server (không tải 10MB JSON xuống trình duyệt rồi đẩy ngược lên)
    if (!shiftWorks && body?.caDoiSoat) {
      const pool = await getDbPool();
      const built = await buildPhieuCheckerImportPayload(pool, {
        caDoiSoat: String(body.caDoiSoat),
        khuVuc: body.khuVuc ? String(body.khuVuc) : 'ALL',
        auth,
        clientUserId,
        clientCongTyId,
        forceRefresh: body?.forceRefresh !== false,
      });
      shiftWorks = built.shiftWorks;
      unmatchedContracts = built.unmatchedContracts;
      unmatchedTrips = built.unmatchedTrips;
    }

    if (!shiftWorks || shiftWorks.length === 0) {
      return NextResponse.json({ success: false, error: 'Không có dữ liệu ShiftWorks để nhập' }, { status: 400 });
    }
    if (shiftWorks.length > 10000) {
      return NextResponse.json({ success: false, error: 'Số lượng ShiftWorks vượt giới hạn cho phép' }, { status: 413 });
    }

    let contracts = 0;
    let trips = 0;
    for (const item of shiftWorks) {
      if (!item?.shiftWork || typeof item.shiftWork !== 'object') {
        return NextResponse.json({ success: false, error: 'Dữ liệu ShiftWorks không đúng định dạng' }, { status: 400 });
      }
      if (!item.shiftWork.qrContext) {
        item.shiftWork.qrContext = buildDriverQrContext(null, item.shiftWork.userId);
      }
      contracts += Array.isArray(item.contracts) ? item.contracts.length : 0;
      trips += Array.isArray(item.trips) ? item.trips.length : 0;
    }
    if (contracts + trips > 100000) {
      return NextResponse.json({ success: false, error: 'Tổng số hợp đồng và cuốc xe vượt giới hạn' }, { status: 413 });
    }

    const importUrl = process.env.PHIEU_CHECKER_IMPORT_URL || DEFAULT_IMPORT_URL;

    // Nhóm ShiftWorks theo khu vực công ty (area) để gửi song song lên taxinamthang.com:
    // - Khi nhập Toàn hệ thống (Admin): tách thành 6 luồng song song theo từng công ty -> tăng tốc ~5-6 lần, không bị nghẽn timeout 170s.
    // - Khi 1 công ty nhập: chỉ có 1 nhóm duy nhất -> giữ nguyên tính toàn vẹn 100% của chi nhánh.
    const groupsByArea = new Map<string, any[]>();
    for (const item of shiftWorks) {
      const areaKey = String(item?.shiftWork?.area || '__DEFAULT__').trim() || '__DEFAULT__';
      const arr = groupsByArea.get(areaKey);
      if (arr) arr.push(item);
      else groupsByArea.set(areaKey, [item]);
    }

    const areaEntries = Array.from(groupsByArea.entries());
    const batchResults = await Promise.all(
      areaEntries.map(async ([areaKey, batchItems]) => {
        const res = await postUpstreamBatch(importUrl, batchItems);
        return { area: areaKey, count: batchItems.length, ...res };
      })
    );

    const failedBatch = batchResults.find((r) => !r.ok);
    if (failedBatch) {
      return NextResponse.json(
        {
          success: false,
          error:
            failedBatch.status >= 200 && failedBatch.status < 300
              ? `Hệ thống Phiếu Checker từ chối dữ liệu (Khu vực: ${failedBatch.area})`
              : `Hệ thống Phiếu Checker trả lỗi HTTP ${failedBatch.status} (Khu vực: ${failedBatch.area})`,
          upstream: failedBatch.data,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      counts: { shiftWorks: shiftWorks.length, contracts, trips },
      unmatched: { contracts: unmatchedContracts, trips: unmatchedTrips },
      batches: batchResults.length,
      upstream: batchResults.length === 1 ? batchResults[0].data : batchResults.map((b) => ({ area: b.area, count: b.count })),
    });
  } catch (error: any) {
    const isTimeout = error?.name === 'AbortError';
    console.error('Lỗi nhập Phiếu Checker:', error);
    return NextResponse.json(
      {
        success: false,
        error: isTimeout
          ? 'Hệ thống Phiếu Checker phản hồi quá thời gian cho phép'
          : error?.message || 'Không thể nhập Phiếu Checker',
      },
      { status: isTimeout ? 504 : 500 }
    );
  }
}
