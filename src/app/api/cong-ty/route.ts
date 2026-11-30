import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';

export const dynamic = 'force-dynamic';

// GET: Lấy danh sách công ty kèm số lượng bãi xe và tài khoản
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);

    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search')?.trim() || '';

    const pool = await getDbPool();
    const req = pool.request();

    let whereClause = '1=1';

    // PHÂN QUYỀN: User thuộc công ty nào chỉ thấy thông tin công ty đó
    if (auth && !auth.isAdmin) {
      if (auth.congTyId) {
        whereClause += ' AND c.id = @userCongTyId';
        req.input('userCongTyId', sql.Int, auth.congTyId);
      } else {
        return NextResponse.json({ success: true, data: [], total: 0 });
      }
    }

    if (search) {
      whereClause += ` AND (c.maCongTy LIKE @search OR c.tenCongTy LIKE @search OR c.nguoiDaiDien LIKE @search OR c.diaChi LIKE @search)`;
      req.input('search', sql.NVarChar, `%${search}%`);
    }

    const query = `
      SELECT 
        c.id,
        c.maCongTy,
        c.tenCongTy,
        c.diaChi,
        c.soDienThoai,
        c.email,
        c.nguoiDaiDien,
        c.chucVuNguoiDaiDien,
        c.bankId,
        c.area,
        c.trangThai,
        c.ngayTao,
        c.ngayCapNhat,
        COUNT(DISTINCT bx.id) AS soLuongBaiXe,
        COUNT(DISTINCT tk.id) AS soLuongTaiKhoan
      FROM [checker-namthang].[dbo].[congTy] c
      LEFT JOIN [checker-namthang].[dbo].[baiXe] bx ON c.id = bx.congTyId
      LEFT JOIN [checker-namthang].[dbo].[taiKhoan] tk ON c.id = tk.congTyId
      WHERE ${whereClause}
      GROUP BY 
        c.id, c.maCongTy, c.tenCongTy, c.diaChi, c.soDienThoai, 
        c.email, c.nguoiDaiDien, c.chucVuNguoiDaiDien, c.bankId, c.area, c.trangThai, c.ngayTao, c.ngayCapNhat
      ORDER BY c.id ASC
    `;

    const result = await req.query(query);

    // Lấy kèm danh sách bãi xe cho từng công ty
    const baiXeRes = await pool.request().query(`
      SELECT id, congTyId, maBaiXe, tenBaiXe, diaChi, khuVuc, sucChua, nguoiQuanLy, soDienThoai, ghiChu, trangThai
      FROM [checker-namthang].[dbo].[baiXe]
      ORDER BY id ASC
    `);

    const baiXeMap: Record<number, any[]> = {};
    for (const bx of baiXeRes.recordset) {
      if (!baiXeMap[bx.congTyId]) baiXeMap[bx.congTyId] = [];
      baiXeMap[bx.congTyId].push(bx);
    }

    const companies = result.recordset.map((c) => ({
      ...c,
      danhSachBaiXe: baiXeMap[c.id] || [],
    }));

    return NextResponse.json({
      success: true,
      data: companies,
      total: companies.length,
    });
  } catch (error: any) {
    console.error('Error fetching companies:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi tải danh sách công ty' },
      { status: 500 }
    );
  }
}

// POST: Thêm công ty mới
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth && !auth.isAdmin) {
      return NextResponse.json(
        { success: false, error: 'Chỉ Quản trị viên hệ thống mới có quyền tạo thêm công ty mới.' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const {
      maCongTy,
      tenCongTy,
      diaChi,
      soDienThoai,
      email,
      nguoiDaiDien,
      chucVuNguoiDaiDien,
      bankId,
      area,
    } = body;

    if (!maCongTy || !tenCongTy) {
      return NextResponse.json(
        { success: false, error: 'Mã công ty và tên công ty là bắt buộc.' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    const checkReq = pool.request();
    checkReq.input('maCongTy', sql.NVarChar, maCongTy.trim().toUpperCase());
    const existing = await checkReq.query(
      'SELECT id FROM [checker-namthang].[dbo].[congTy] WHERE maCongTy = @maCongTy'
    );

    if (existing.recordset.length > 0) {
      return NextResponse.json(
        { success: false, error: `Mã công ty "${maCongTy}" đã tồn tại trên hệ thống.` },
        { status: 400 }
      );
    }

    const normalizedTenCongTy = tenCongTy
      .trim()
      .replace(/^CN[-_]\s*/i, 'CHI NHÁNH ')
      .toUpperCase();

    const insertReq = pool.request();
    insertReq.input('maCongTy', sql.NVarChar, maCongTy.trim().toUpperCase());
    insertReq.input('tenCongTy', sql.NVarChar, normalizedTenCongTy);
    insertReq.input('diaChi', sql.NVarChar, diaChi?.trim() || null);
    insertReq.input('soDienThoai', sql.NVarChar, soDienThoai?.trim() || null);
    insertReq.input('email', sql.NVarChar, email?.trim() || null);
    insertReq.input('nguoiDaiDien', sql.NVarChar, nguoiDaiDien?.trim() || null);
    insertReq.input('chucVuNguoiDaiDien', sql.NVarChar, chucVuNguoiDaiDien?.trim() || null);
    insertReq.input('bankId', sql.NVarChar, bankId?.trim() || null);
    insertReq.input('area', sql.NVarChar, area?.trim() || null);

    const insertSql = `
      INSERT INTO [checker-namthang].[dbo].[congTy] 
        (maCongTy, tenCongTy, diaChi, soDienThoai, email, nguoiDaiDien, chucVuNguoiDaiDien, bankId, area, trangThai)
      OUTPUT INSERTED.*
      VALUES 
        (@maCongTy, @tenCongTy, @diaChi, @soDienThoai, @email, @nguoiDaiDien, @chucVuNguoiDaiDien, @bankId, @area, 'ACTIVE')
    `;

    const res = await insertReq.query(insertSql);
    invalidateShiftWorksCache();
    return NextResponse.json({
      success: true,
      message: 'Tạo công ty thành công.',
      data: res.recordset[0],
    });
  } catch (error: any) {
    console.error('Error creating company:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi tạo công ty' },
      { status: 500 }
    );
  }
}

// PUT: Cập nhật thông tin công ty
export async function PUT(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const {
      id,
      maCongTy,
      tenCongTy,
      diaChi,
      soDienThoai,
      email,
      nguoiDaiDien,
      chucVuNguoiDaiDien,
      bankId,
      area,
      trangThai,
    } = body;

    if (!id || !tenCongTy) {
      return NextResponse.json(
        { success: false, error: 'Thiếu ID hoặc Tên công ty để cập nhật.' },
        { status: 400 }
      );
    }

    if (auth && !auth.isAdmin) {
      if (auth.congTyId !== id) {
        return NextResponse.json(
          { success: false, error: 'Bạn chỉ có quyền cập nhật thông tin công ty của mình.' },
          { status: 403 }
        );
      }
    }

    const normalizedTenCongTy = tenCongTy
      .trim()
      .replace(/^CN[-_]\s*/i, 'CHI NHÁNH ')
      .toUpperCase();

    const pool = await getDbPool();
    const updateReq = pool.request();
    updateReq.input('id', sql.Int, id);
    updateReq.input('maCongTy', sql.NVarChar, maCongTy?.trim().toUpperCase());
    updateReq.input('tenCongTy', sql.NVarChar, normalizedTenCongTy);
    updateReq.input('diaChi', sql.NVarChar, diaChi?.trim() || null);
    updateReq.input('soDienThoai', sql.NVarChar, soDienThoai?.trim() || null);
    updateReq.input('email', sql.NVarChar, email?.trim() || null);
    updateReq.input('nguoiDaiDien', sql.NVarChar, nguoiDaiDien?.trim() || null);
    updateReq.input('chucVuNguoiDaiDien', sql.NVarChar, chucVuNguoiDaiDien?.trim() || null);
    updateReq.input('bankId', sql.NVarChar, bankId?.trim() || null);
    updateReq.input('area', sql.NVarChar, area?.trim() || null);
    updateReq.input('trangThai', sql.NVarChar, trangThai || 'ACTIVE');

    const updateSql = `
      UPDATE [checker-namthang].[dbo].[congTy]
      SET 
        maCongTy = COALESCE(@maCongTy, maCongTy),
        tenCongTy = @tenCongTy,
        diaChi = @diaChi,
        soDienThoai = @soDienThoai,
        email = @email,
        nguoiDaiDien = @nguoiDaiDien,
        chucVuNguoiDaiDien = @chucVuNguoiDaiDien,
        bankId = @bankId,
        area = @area,
        trangThai = @trangThai,
        ngayCapNhat = GETDATE()
      OUTPUT INSERTED.*
      WHERE id = @id
    `;

    const res = await updateReq.query(updateSql);
    invalidateShiftWorksCache();
    return NextResponse.json({
      success: true,
      message: 'Cập nhật công ty thành công.',
      data: res.recordset[0],
    });
  } catch (error: any) {
    console.error('Error updating company:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi cập nhật công ty' },
      { status: 500 }
    );
  }
}

// DELETE: Xóa công ty
export async function DELETE(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth && !auth.isAdmin) {
      return NextResponse.json(
        { success: false, error: 'Chỉ Quản trị viên hệ thống mới có quyền xóa công ty.' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const id = parseInt(searchParams.get('id') || '', 10);

    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Thiếu ID công ty cần xóa.' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    const req = pool.request();
    req.input('id', sql.Int, id);

    await req.query('DELETE FROM [checker-namthang].[dbo].[congTy] WHERE id = @id');
    return NextResponse.json({
      success: true,
      message: 'Đã xóa công ty thành công.',
    });
  } catch (error: any) {
    console.error('Error deleting company:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi xóa công ty' },
      { status: 500 }
    );
  }
}
