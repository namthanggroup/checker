import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAllowedKhuVucsByCongTyId } from '@/lib/companyScope';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const cookieUser = request.cookies.get('appchecker_user')?.value;
    let userId: number | null = null;
    if (cookieUser) {
      try {
        const parsedUser = JSON.parse(cookieUser);
        if (parsedUser?.id) userId = parseInt(parsedUser.id, 10);
      } catch {}
    }

    const headerUserId = request.headers.get('x-user-id');
    if (!userId && headerUserId) {
      userId = parseInt(headerUserId, 10);
    }

    if (!userId) {
      return NextResponse.json({
        success: false,
        authenticated: false,
        user: null,
      });
    }

    // Xác thực lại với CSDL để đảm bảo tài khoản không bị xóa hoặc bị khóa
    const pool = await getDbPool();
    const req = pool.request();
    req.input('id', sql.Int, userId);

    const result = await req.query(`
      SELECT 
        tk.id,
        tk.tenDangNhap,
        tk.hoTen,
        tk.email,
        tk.soDienThoai,
        tk.vaiTro,
        tk.congTyId,
        c.tenCongTy,
        c.maCongTy,
        tk.danhSachBaiXeJson,
        tk.ghiChu,
        tk.trangThai
      FROM [checker-namthang].[dbo].[taiKhoan] tk
      LEFT JOIN [checker-namthang].[dbo].[congTy] c ON tk.congTyId = c.id
      WHERE tk.id = @id
    `);

    if (result.recordset.length === 0) {
      const resp = NextResponse.json({
        success: false,
        authenticated: false,
        user: null,
        error: 'Tài khoản không tồn tại.',
      });
      resp.cookies.delete('appchecker_user');
      return resp;
    }

    const user = result.recordset[0];

    if (user.trangThai === 'LOCKED') {
      const resp = NextResponse.json({
        success: false,
        authenticated: false,
        user: null,
        error: 'Tài khoản đã bị khóa.',
      });
      resp.cookies.delete('appchecker_user');
      return resp;
    }

    let danhSachBaiXeIds: number[] = [];
    if (user.danhSachBaiXeJson) {
      try {
        danhSachBaiXeIds = JSON.parse(user.danhSachBaiXeJson);
      } catch {
        danhSachBaiXeIds = [];
      }
    }

    let allowedKhuVucs: string[] | undefined = undefined;
    if (user.vaiTro !== 'ADMIN') {
      if (user.congTyId) {
        const bxReq = pool.request().input('cid', sql.Int, user.congTyId);
        const validIds = danhSachBaiXeIds.filter((n) => typeof n === 'number' && !isNaN(n));
        let bxSql = `SELECT tenBaiXe, khuVuc FROM [checker-namthang].[dbo].[baiXe] WITH (NOLOCK) WHERE congTyId = @cid`;
        if (validIds.length > 0) bxSql += ` AND id IN (${validIds.join(',')})`;
        const bxRes = await bxReq.query(bxSql).catch(() => ({ recordset: [] as any[] }));
        const kvSet = new Set<string>();
        for (const r of bxRes.recordset || []) {
          const val = String(r.tenBaiXe || r.khuVuc || '').trim();
          if (val) kvSet.add(val);
        }
        allowedKhuVucs = kvSet.size > 0 ? Array.from(kvSet) : getAllowedKhuVucsByCongTyId(user.congTyId);
      } else {
        allowedKhuVucs = [];
      }
    }

    const userData = {
      id: user.id,
      tenDangNhap: user.tenDangNhap,
      hoTen: user.hoTen,
      email: user.email,
      soDienThoai: user.soDienThoai,
      vaiTro: user.vaiTro,
      congTyId: user.congTyId,
      tenCongTy: user.tenCongTy,
      maCongTy: user.maCongTy,
      danhSachBaiXeIds,
      ...(allowedKhuVucs !== undefined ? { allowedKhuVucs } : {}),
    };

    const resp = NextResponse.json({
      success: true,
      authenticated: true,
      user: userData,
    });

    resp.cookies.set('appchecker_user', JSON.stringify(userData), {
      httpOnly: false,
      secure: false,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7, // 7 days
    });

    return resp;
  } catch (error: any) {
    console.error('Error in /api/auth/me:', error);
    return NextResponse.json(
      { success: false, authenticated: false, error: error?.message },
      { status: 500 }
    );
  }
}
