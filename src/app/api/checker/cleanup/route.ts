import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { getEligibleCleanupDates, cleanupStagingData } from '@/lib/cleanupStagingService';

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) {
      return NextResponse.json(
        { success: false, error: 'Phiên đăng nhập không hợp lệ, vui lòng đăng nhập lại' },
        { status: 401 }
      );
    }
    const congTyId = auth.isAdmin ? (auth.congTyId ?? null) : (auth.congTyId ?? -1);

    const pool = await getDbPool();
    const eligibleDates = await getEligibleCleanupDates(pool, congTyId);

    return NextResponse.json({
      success: true,
      data: eligibleDates,
      count: eligibleDates.length,
      congTyId,
      tenCongTy: auth?.user?.tenCongTy || null,
    });
  } catch (error: any) {
    console.error('Error in GET /api/checker/cleanup:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi kiểm tra dữ liệu cần dọn dẹp' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) {
      return NextResponse.json(
        { success: false, error: 'Phiên đăng nhập không hợp lệ, vui lòng đăng nhập lại' },
        { status: 401 }
      );
    }
    const congTyId = auth.isAdmin ? (auth.congTyId ?? null) : (auth.congTyId ?? -1);

    const body = await request.json().catch(() => ({}));
    const { date } = body; // Optional specific date 'YYYY-MM-DD'

    const pool = await getDbPool();
    const result = await cleanupStagingData(pool, {
      specificDate: date || null,
      congTyId,
    });

    return NextResponse.json(result);
  } catch (error: any) {
    console.error('Error in POST /api/checker/cleanup:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi thực hiện dọn dẹp dữ liệu lưu tạm' },
      { status: 500 }
    );
  }
}
