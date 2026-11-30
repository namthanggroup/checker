import { NextResponse } from 'next/server';
import { checkServerHealth } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const health = await checkServerHealth();
    return NextResponse.json(health, { status: health.online ? 200 : 503 });
  } catch (error: any) {
    return NextResponse.json(
      {
        online: false,
        error: error?.message || 'Lỗi kiểm tra kết nối',
        timestamp: new Date().toISOString(),
      },
      { status: 500 }
    );
  }
}
