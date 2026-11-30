import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAllowedKhuVucsByCongTyId } from '@/lib/companyScope';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { tenDangNhap, matKhau } = body;

    if (!tenDangNhap || !matKhau) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng nhập tên đăng nhập và mật khẩu.' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    const req = pool.request();
    req.input('tenDangNhap', sql.NVarChar, tenDangNhap.trim().toLowerCase());

    const result = await req.query(`
      SELECT 
        tk.id,
        tk.tenDangNhap,
        tk.matKhau,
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
      WHERE LOWER(tk.tenDangNhap) = @tenDangNhap
    `);

    if (result.recordset.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Tên đăng nhập hoặc mật khẩu không chính xác.' },
        { status: 401 }
      );
    }

    const user = result.recordset[0];

    // Kiểm tra trạng thái tài khoản
    if (user.trangThai === 'LOCKED') {
      return NextResponse.json(
        { success: false, error: 'Tài khoản của bạn đã bị khóa. Vui lòng liên hệ quản trị viên.' },
        { status: 403 }
      );
    }

    // Kiểm tra mật khẩu
    if (user.matKhau !== matKhau.trim()) {
      return NextResponse.json(
        { success: false, error: 'Tên đăng nhập hoặc mật khẩu không chính xác.' },
        { status: 401 }
      );
    }

    // Cập nhật lần đăng nhập cuối
    const updateReq = pool.request();
    updateReq.input('id', sql.Int, user.id);
    await updateReq.query(`
      UPDATE [checker-namthang].[dbo].[taiKhoan]
      SET lanDangNhapCuoi = GETDATE()
      WHERE id = @id
    `);

    // Parse danh sách bãi xe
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

    const response = NextResponse.json({
      success: true,
      message: 'Đăng nhập thành công.',
      data: userData,
    });

    // Lưu phiên đăng nhập trong cookie
    response.cookies.set('appchecker_user', JSON.stringify(userData), {
      httpOnly: false,
      secure: false, // Localhost dev
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7, // 7 days
    });

    return response;
  } catch (error: any) {
    console.error('Error during login:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi xử lý đăng nhập hệ thống.' },
      { status: 500 }
    );
  }
}
