import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST() {
  const response = NextResponse.json({
    success: true,
    message: 'Đăng xuất thành công.',
  });

  response.cookies.delete('appchecker_user');

  return response;
}

export async function GET() {
  return POST();
}
