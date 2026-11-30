import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { invalidateAuthCache, invalidateCheckerCache } from '@/lib/checkerCache';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

// GET: Lấy danh sách tài khoản (lọc theo công ty, vai trò, từ khóa tìm kiếm)
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);

    const { searchParams } = new URL(request.url);
    const congTyId = searchParams.get('congTyId');
    const vaiTro = searchParams.get('vaiTro');
    const search = searchParams.get('search')?.trim() || '';

    const pool = await getDbPool();
    const req = pool.request();

    const conditions: string[] = ['1=1'];

    // PHÂN QUYỀN: User con (không phải ADMIN) chỉ được thấy duy nhất tài khoản của chính user đó
    if (auth && !auth.isAdmin) {
      conditions.push('tk.id = @currentUserId');
      req.input('currentUserId', sql.Int, auth.user.id);
    } else {
      if (congTyId && congTyId !== 'ALL') {
        conditions.push('tk.congTyId = @congTyId');
        req.input('congTyId', sql.Int, parseInt(congTyId, 10));
      }
    }

    if (vaiTro && vaiTro !== 'ALL') {
      conditions.push('tk.vaiTro = @vaiTro');
      req.input('vaiTro', sql.NVarChar, vaiTro);
    }

    if (search) {
      conditions.push(`(
        tk.tenDangNhap LIKE @search OR 
        tk.hoTen LIKE @search OR 
        tk.email LIKE @search OR 
        tk.soDienThoai LIKE @search OR
        c.tenCongTy LIKE @search
      )`);
      req.input('search', sql.NVarChar, `%${search}%`);
    }

    const query = `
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
        tk.trangThai,
        tk.ngayTao,
        tk.ngayCapNhat,
        tk.lanDangNhapCuoi
      FROM [checker-namthang].[dbo].[taiKhoan] tk
      LEFT JOIN [checker-namthang].[dbo].[congTy] c ON tk.congTyId = c.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY tk.id ASC
    `;

    const result = await req.query(query);

    // Parse danhSachBaiXeJson thành mảng number IDs
    const accounts = result.recordset.map((row) => {
      let baiXeIds: number[] = [];
      if (row.danhSachBaiXeJson) {
        try {
          baiXeIds = JSON.parse(row.danhSachBaiXeJson);
        } catch {
          baiXeIds = [];
        }
      }
      return {
        ...row,
        danhSachBaiXeIds: baiXeIds,
      };
    });

    return NextResponse.json({
      success: true,
      data: accounts,
      total: accounts.length,
    });
  } catch (error: any) {
    console.error('Error fetching accounts:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi tải danh sách tài khoản' },
      { status: 500 }
    );
  }
}

// POST: Admin tạo tài khoản theo công ty
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      tenDangNhap,
      matKhau,
      hoTen,
      email,
      soDienThoai,
      vaiTro = 'QUAN_LY_CONG_TY',
      congTyId,
      danhSachBaiXeIds,
      ghiChu,
    } = body;

    const auth = await getAuthenticatedUser(request);

    if (auth && !auth.isAdmin) {
      if (auth.isYardStaff) {
        return NextResponse.json(
          { success: false, error: 'Nhân viên bãi xe không có quyền tạo tài khoản.' },
          { status: 403 }
        );
      }
      if (vaiTro === 'ADMIN') {
        return NextResponse.json(
          { success: false, error: 'Quản lý công ty không có quyền tạo tài khoản Quản trị viên hệ thống.' },
          { status: 403 }
        );
      }
    }

    if (!tenDangNhap || !matKhau || !hoTen) {
      return NextResponse.json(
        { success: false, error: 'Tên đăng nhập, Mật khẩu và Họ tên là bắt buộc.' },
        { status: 400 }
      );
    }

    // Xác định công ty cho tài khoản: Nếu là quản lý công ty thì ép buộc vào công ty của mình
    const targetCongTyId = auth && !auth.isAdmin ? auth.congTyId : (congTyId ? parseInt(congTyId, 10) : null);

    // Nếu không phải ADMIN hệ thống thì bắt buộc phải gán vào một công ty
    if (vaiTro !== 'ADMIN' && !targetCongTyId) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng chọn Công ty cho tài khoản quản lý / nhân viên.' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();

    // Kiểm tra tên đăng nhập đã tồn tại chưa
    const checkReq = pool.request();
    checkReq.input('tenDangNhap', sql.NVarChar, tenDangNhap.trim().toLowerCase());
    const existing = await checkReq.query(
      'SELECT id FROM [checker-namthang].[dbo].[taiKhoan] WHERE LOWER(tenDangNhap) = @tenDangNhap'
    );

    if (existing.recordset.length > 0) {
      return NextResponse.json(
        { success: false, error: `Tên đăng nhập "${tenDangNhap}" đã được sử dụng.` },
        { status: 400 }
      );
    }

    const baiXeJson = Array.isArray(danhSachBaiXeIds) ? JSON.stringify(danhSachBaiXeIds) : null;

    const insertReq = pool.request();
    insertReq.input('tenDangNhap', sql.NVarChar, tenDangNhap.trim().toLowerCase());
    insertReq.input('matKhau', sql.NVarChar, matKhau.trim());
    insertReq.input('hoTen', sql.NVarChar, hoTen.trim());
    insertReq.input('email', sql.NVarChar, email?.trim() || null);
    insertReq.input('soDienThoai', sql.NVarChar, soDienThoai?.trim() || null);
    insertReq.input('vaiTro', sql.NVarChar, vaiTro);
    insertReq.input('congTyId', sql.Int, targetCongTyId);
    insertReq.input('danhSachBaiXeJson', sql.NVarChar, baiXeJson);
    insertReq.input('ghiChu', sql.NVarChar, ghiChu?.trim() || null);

    const insertSql = `
      INSERT INTO [checker-namthang].[dbo].[taiKhoan]
        (tenDangNhap, matKhau, hoTen, email, soDienThoai, vaiTro, congTyId, danhSachBaiXeJson, ghiChu, trangThai)
      OUTPUT INSERTED.id, INSERTED.tenDangNhap, INSERTED.hoTen, INSERTED.email, INSERTED.soDienThoai, INSERTED.vaiTro, INSERTED.congTyId, INSERTED.trangThai, INSERTED.ngayTao
      VALUES
        (@tenDangNhap, @matKhau, @hoTen, @email, @soDienThoai, @vaiTro, @congTyId, @danhSachBaiXeJson, @ghiChu, 'ACTIVE')
    `;

    const res = await insertReq.query(insertSql);
    const createdUser = res.recordset[0];

    // Nếu công ty vừa tạo tài khoản mới có dữ liệu từ tài khoản cũ đã xóa trước đó -> tự động chuyển giao nguoiTao/nguoiChot sang tài khoản mới
    if (createdUser?.tenDangNhap && targetCongTyId) {
      try {
        const migReq = pool.request();
        migReq.input('cid', sql.Int, targetCongTyId);
        migReq.input('newUser', sql.NVarChar, createdUser.tenDangNhap);
        await migReq.query(`
          IF OBJECT_ID('[checker-namthang].[dbo].[lichSuXoaTaiKhoan]', 'U') IS NOT NULL
          BEGIN
            UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo] SET nguoiTao = @newUser WHERE nguoiTao IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[lichSuXoaTaiKhoan] WHERE congTyId = @cid);
            UPDATE [checker-namthang].[dbo].[duLieuHopDongTour] SET nguoiTao = @newUser WHERE nguoiTao IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[lichSuXoaTaiKhoan] WHERE congTyId = @cid);
            UPDATE [checker-namthang].[dbo].[duLieuCuocApp] SET nguoiTao = @newUser WHERE nguoiTao IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[lichSuXoaTaiKhoan] WHERE congTyId = @cid);
            UPDATE [checker-namthang].[dbo].[duLieuCuocVnpay] SET nguoiTao = @newUser WHERE nguoiTao IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[lichSuXoaTaiKhoan] WHERE congTyId = @cid);
            UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm] SET nguoiTao = @newUser WHERE nguoiTao IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[lichSuXoaTaiKhoan] WHERE congTyId = @cid);
            UPDATE [checker-namthang].[dbo].[duLieuTraTruocTraSau] SET nguoiTao = @newUser WHERE nguoiTao IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[lichSuXoaTaiKhoan] WHERE congTyId = @cid);
            UPDATE [checker-namthang].[dbo].[skysoftGpsSnapshot] SET nguoiTao = @newUser WHERE nguoiTao IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[lichSuXoaTaiKhoan] WHERE congTyId = @cid);
            UPDATE [checker-namthang].[dbo].[lichSuChotDoanhThu] SET nguoiChot = @newUser WHERE nguoiChot IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[lichSuXoaTaiKhoan] WHERE congTyId = @cid);
          END
        `);
      } catch (migErr) {
        console.warn('Warning migrating old company account data on POST:', migErr);
      }
    }

    invalidateAuthCache();
    invalidateCheckerCache();
    return NextResponse.json({
      success: true,
      message: 'Tạo tài khoản thành công.',
      data: createdUser,
    });
  } catch (error: any) {
    console.error('Error creating account:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi tạo tài khoản' },
      { status: 500 }
    );
  }
}

// PUT: Cập nhật thông tin tài khoản, đổi mật khẩu hoặc trạng thái
export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      id,
      tenDangNhap,
      matKhau,
      hoTen,
      email,
      soDienThoai,
      vaiTro,
      congTyId,
      danhSachBaiXeIds,
      ghiChu,
      trangThai,
    } = body;

    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Thiếu ID tài khoản cần cập nhật.' },
        { status: 400 }
      );
    }

    const auth = await getAuthenticatedUser(request);
    const pool = await getDbPool();

    if (auth && !auth.isAdmin) {
      if (Number(id) !== Number(auth.user.id)) {
        return NextResponse.json(
          { success: false, error: 'Bạn chỉ có quyền xem và chỉnh sửa tài khoản của chính mình.' },
          { status: 403 }
        );
      }
      if (vaiTro && vaiTro !== auth.user.vaiTro) {
        return NextResponse.json(
          { success: false, error: 'Bạn không có quyền tự thay đổi vai trò hệ thống.' },
          { status: 403 }
        );
      }
    }

    const req = pool.request();
    req.input('id', sql.Int, id);
    req.input('hoTen', sql.NVarChar, hoTen !== undefined ? (hoTen?.trim() || null) : null);
    req.input('vaiTro', sql.NVarChar, vaiTro !== undefined ? (vaiTro || null) : null);
    req.input('trangThai', sql.NVarChar, trangThai !== undefined ? (trangThai || null) : null);

    const setClauses: string[] = [
      'hoTen = COALESCE(@hoTen, hoTen)',
      'vaiTro = COALESCE(@vaiTro, vaiTro)',
      'trangThai = COALESCE(@trangThai, trangThai)',
      'ngayCapNhat = GETDATE()',
    ];

    if (email !== undefined) {
      req.input('email', sql.NVarChar, email?.trim() || null);
      setClauses.push('email = @email');
    }
    if (soDienThoai !== undefined) {
      req.input('soDienThoai', sql.NVarChar, soDienThoai?.trim() || null);
      setClauses.push('soDienThoai = @soDienThoai');
    }
    if (ghiChu !== undefined) {
      req.input('ghiChu', sql.NVarChar, ghiChu?.trim() || null);
      setClauses.push('ghiChu = @ghiChu');
    }
    if (auth && !auth.isAdmin) {
      req.input('congTyId', sql.Int, auth.congTyId);
      setClauses.push('congTyId = @congTyId');
    } else if (congTyId !== undefined) {
      const finalCongTyId = congTyId ? parseInt(String(congTyId), 10) : null;
      req.input('congTyId', sql.Int, finalCongTyId);
      setClauses.push('congTyId = @congTyId');
    }
    if (Array.isArray(danhSachBaiXeIds)) {
      req.input('danhSachBaiXeJson', sql.NVarChar, JSON.stringify(danhSachBaiXeIds));
      setClauses.push('danhSachBaiXeJson = @danhSachBaiXeJson');
    }
    if (tenDangNhap && tenDangNhap.trim() !== '') {
      const normalizedUser = tenDangNhap.trim().toLowerCase();
      const dupCheck = await pool
        .request()
        .input('tenDangNhap', sql.NVarChar, normalizedUser)
        .input('id', sql.Int, id)
        .query(
          'SELECT id FROM [checker-namthang].[dbo].[taiKhoan] WHERE LOWER(tenDangNhap) = @tenDangNhap AND id != @id'
        );
      if (dupCheck.recordset.length > 0) {
        return NextResponse.json(
          { success: false, error: `Tên đăng nhập "${normalizedUser}" đã được sử dụng.` },
          { status: 400 }
        );
      }
      req.input('tenDangNhap', sql.NVarChar, normalizedUser);
      setClauses.push('tenDangNhap = @tenDangNhap');
    }
    if (matKhau && matKhau.trim() !== '') {
      req.input('matKhau', sql.NVarChar, matKhau.trim());
      setClauses.push('matKhau = @matKhau');
    }

    const updateSql = `
      UPDATE [checker-namthang].[dbo].[taiKhoan]
      SET 
        ${setClauses.join(',\n        ')}
      OUTPUT INSERTED.id, INSERTED.tenDangNhap, INSERTED.hoTen, INSERTED.email, INSERTED.soDienThoai, INSERTED.vaiTro, INSERTED.congTyId, INSERTED.trangThai
      WHERE id = @id
    `;

    const res = await req.query(updateSql);
    invalidateAuthCache();
    invalidateCheckerCache();
    return NextResponse.json({
      success: true,
      message: 'Cập nhật tài khoản thành công.',
      data: res.recordset[0],
    });
  } catch (error: any) {
    console.error('Error updating account:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi cập nhật tài khoản' },
      { status: 500 }
    );
  }
}

// DELETE: Xóa tài khoản
export async function DELETE(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const { searchParams } = new URL(request.url);
    const id = parseInt(searchParams.get('id') || '', 10);

    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Thiếu ID tài khoản cần xóa.' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();

    // Kiểm tra quyền hạn trước khi xóa
    if (auth && !auth.isAdmin) {
      if (auth.isYardStaff) {
        return NextResponse.json(
          { success: false, error: 'Nhân viên bãi xe không có quyền xóa tài khoản.' },
          { status: 403 }
        );
      }

      const checkReq = pool.request();
      checkReq.input('targetId', sql.Int, id);
      const targetUser = await checkReq.query('SELECT congTyId, vaiTro FROM [checker-namthang].[dbo].[taiKhoan] WHERE id = @targetId');
      if (targetUser.recordset.length === 0) {
        return NextResponse.json({ success: false, error: 'Tài khoản không tồn tại.' }, { status: 404 });
      }
      if (targetUser.recordset[0].congTyId !== auth.congTyId || targetUser.recordset[0].vaiTro === 'ADMIN') {
        return NextResponse.json(
          { success: false, error: 'Bạn chỉ có quyền xóa tài khoản thuộc công ty của mình.' },
          { status: 403 }
        );
      }
    }

    // Không cho phép xóa super admin id = 1 hoặc id = 2
    if (id === 1 || id === 2) {
      return NextResponse.json(
        { success: false, error: 'Không thể xóa tài khoản Quản trị viên mặc định của hệ thống.' },
        { status: 403 }
      );
    }

    const req = pool.request();
    req.input('id', sql.Int, id);

    // Lấy thông tin tài khoản sắp xóa để bảo toàn dữ liệu chung của công ty
    const infoRes = await pool
      .request()
      .input('id', sql.Int, id)
      .query('SELECT tenDangNhap, congTyId FROM [checker-namthang].[dbo].[taiKhoan] WHERE id = @id');
    const deletedAcc = infoRes.recordset[0];

    await req.query('DELETE FROM [checker-namthang].[dbo].[taiKhoan] WHERE id = @id');

    if (deletedAcc?.tenDangNhap && deletedAcc?.congTyId) {
      try {
        const migReq = pool.request();
        migReq.input('oldUser', sql.NVarChar, deletedAcc.tenDangNhap);
        migReq.input('cid', sql.Int, deletedAcc.congTyId);
        await migReq.query(`
          IF OBJECT_ID('[checker-namthang].[dbo].[lichSuXoaTaiKhoan]', 'U') IS NULL
          BEGIN
            CREATE TABLE [checker-namthang].[dbo].[lichSuXoaTaiKhoan] (
              id INT IDENTITY(1,1) PRIMARY KEY,
              tenDangNhap NVARCHAR(100) NOT NULL,
              congTyId INT NOT NULL,
              ngayXoa DATETIME DEFAULT GETDATE()
            );
          END
          INSERT INTO [checker-namthang].[dbo].[lichSuXoaTaiKhoan] (tenDangNhap, congTyId)
          VALUES (@oldUser, @cid);

          DECLARE @peerUser NVARCHAR(100);
          SELECT TOP 1 @peerUser = tenDangNhap
          FROM [checker-namthang].[dbo].[taiKhoan]
          WHERE congTyId = @cid AND trangThai = 'ACTIVE'
          ORDER BY id ASC;

          IF @peerUser IS NOT NULL
          BEGIN
            UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo] SET nguoiTao = @peerUser WHERE nguoiTao = @oldUser;
            UPDATE [checker-namthang].[dbo].[duLieuHopDongTour] SET nguoiTao = @peerUser WHERE nguoiTao = @oldUser;
            UPDATE [checker-namthang].[dbo].[duLieuCuocApp] SET nguoiTao = @peerUser WHERE nguoiTao = @oldUser;
            UPDATE [checker-namthang].[dbo].[duLieuCuocVnpay] SET nguoiTao = @peerUser WHERE nguoiTao = @oldUser;
            UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm] SET nguoiTao = @peerUser WHERE nguoiTao = @oldUser;
            UPDATE [checker-namthang].[dbo].[duLieuTraTruocTraSau] SET nguoiTao = @peerUser WHERE nguoiTao = @oldUser;
            UPDATE [checker-namthang].[dbo].[skysoftGpsSnapshot] SET nguoiTao = @peerUser WHERE nguoiTao = @oldUser;
            UPDATE [checker-namthang].[dbo].[lichSuChotDoanhThu] SET nguoiChot = @peerUser WHERE nguoiChot = @oldUser;
          END
        `);
      } catch (migErr) {
        console.warn('Warning preserving company data on account delete:', migErr);
      }
    }

    invalidateAuthCache();
    invalidateCheckerCache();
    return NextResponse.json({
      success: true,
      message: 'Đã xóa tài khoản thành công.',
    });
  } catch (error: any) {
    console.error('Error deleting account:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi xóa tài khoản' },
      { status: 500 }
    );
  }
}
