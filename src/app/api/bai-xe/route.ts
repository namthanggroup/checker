import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { invalidateAuthCache, invalidateCheckerCache } from '@/lib/checkerCache';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

// GET: Lấy danh sách bãi xe (có lọc theo công ty, từ khóa tìm kiếm)
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);

    const { searchParams } = new URL(request.url);
    const congTyId = searchParams.get('congTyId');
    const search = searchParams.get('search')?.trim() || '';

    const pool = await getDbPool();
    const req = pool.request();

    const conditions: string[] = ['1=1'];

    // PHÂN QUYỀN: User thuộc công ty / bãi xe nào chỉ thấy bãi xe đó
    if (auth && !auth.isAdmin) {
      if (auth.congTyId) {
        conditions.push('bx.congTyId = @userCongTyId');
        req.input('userCongTyId', sql.Int, auth.congTyId);

        if (auth.isYardStaff && auth.allowedBaiXeIds && auth.allowedBaiXeIds.length > 0) {
          conditions.push(`bx.id IN (${auth.allowedBaiXeIds.join(',')})`);
        }
      } else {
        return NextResponse.json({ success: true, data: [], total: 0 });
      }
    } else {
      if (congTyId && congTyId !== 'ALL') {
        conditions.push('bx.congTyId = @congTyId');
        req.input('congTyId', sql.Int, parseInt(congTyId, 10));
      }
    }

    if (search) {
      conditions.push(`(
        bx.maBaiXe LIKE @search OR 
        bx.tenBaiXe LIKE @search OR 
        bx.khuVuc LIKE @search OR 
        bx.nguoiQuanLy LIKE @search OR
        c.tenCongTy LIKE @search
      )`);
      req.input('search', sql.NVarChar, `%${search}%`);
    }

    const query = `
      SELECT 
        bx.id,
        bx.congTyId,
        c.tenCongTy,
        c.maCongTy,
        bx.maBaiXe,
        bx.tenBaiXe,
        bx.diaChi,
        bx.khuVuc,
        bx.sucChua,
        bx.nguoiQuanLy,
        bx.soDienThoai,
        bx.ghiChu,
        bx.trangThai,
        bx.ngayTao,
        bx.ngayCapNhat
      FROM [checker-namthang].[dbo].[baiXe] bx
      JOIN [checker-namthang].[dbo].[congTy] c ON bx.congTyId = c.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY c.tenCongTy ASC, bx.id ASC
    `;

    const result = await req.query(query);

    return NextResponse.json({
      success: true,
      data: result.recordset,
      total: result.recordset.length,
    });
  } catch (error: any) {
    console.error('Error fetching parking lots:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi tải danh sách bãi xe' },
      { status: 500 }
    );
  }
}

// POST: Thêm bãi xe mới trực thuộc một công ty
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth && !auth.isAdmin) {
      if (auth.isYardStaff) {
        return NextResponse.json(
          { success: false, error: 'Nhân viên bãi xe không có quyền thêm bãi xe mới.' },
          { status: 403 }
        );
      }
    }

    const body = await request.json();
    const {
      congTyId,
      maBaiXe,
      tenBaiXe,
      diaChi,
      khuVuc,
      sucChua,
      nguoiQuanLy,
      soDienThoai,
      ghiChu,
    } = body;

    const finalCongTyId = auth && !auth.isAdmin ? auth.congTyId : (congTyId ? parseInt(congTyId, 10) : null);

    if (!finalCongTyId || !maBaiXe || !tenBaiXe) {
      return NextResponse.json(
        { success: false, error: 'Công ty, Mã bãi xe và Tên bãi xe là bắt buộc.' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();

    // Kiểm tra trùng mã bãi xe
    const checkReq = pool.request();
    checkReq.input('maBaiXe', sql.NVarChar, maBaiXe.trim().toUpperCase());
    const existing = await checkReq.query(
      'SELECT id FROM [checker-namthang].[dbo].[baiXe] WHERE maBaiXe = @maBaiXe'
    );

    if (existing.recordset.length > 0) {
      return NextResponse.json(
        { success: false, error: `Mã bãi xe "${maBaiXe}" đã tồn tại.` },
        { status: 400 }
      );
    }

    const insertReq = pool.request();
    insertReq.input('congTyId', sql.Int, finalCongTyId);
    insertReq.input('maBaiXe', sql.NVarChar, maBaiXe.trim().toUpperCase());
    insertReq.input('tenBaiXe', sql.NVarChar, tenBaiXe.trim());
    insertReq.input('diaChi', sql.NVarChar, diaChi?.trim() || null);
    insertReq.input('khuVuc', sql.NVarChar, khuVuc?.trim() || null);
    insertReq.input('sucChua', sql.Int, sucChua ? parseInt(sucChua, 10) : 50);
    insertReq.input('nguoiQuanLy', sql.NVarChar, nguoiQuanLy?.trim() || null);
    insertReq.input('soDienThoai', sql.NVarChar, soDienThoai?.trim() || null);
    insertReq.input('ghiChu', sql.NVarChar, ghiChu?.trim() || null);

    const insertSql = `
      INSERT INTO [checker-namthang].[dbo].[baiXe]
        (congTyId, maBaiXe, tenBaiXe, diaChi, khuVuc, sucChua, nguoiQuanLy, soDienThoai, ghiChu, trangThai)
      OUTPUT INSERTED.*
      VALUES
        (@congTyId, @maBaiXe, @tenBaiXe, @diaChi, @khuVuc, @sucChua, @nguoiQuanLy, @soDienThoai, @ghiChu, 'ACTIVE')
    `;

    const res = await insertReq.query(insertSql);
    invalidateAuthCache();
    invalidateCheckerCache();
    return NextResponse.json({
      success: true,
      message: 'Thêm bãi xe thành công.',
      data: res.recordset[0],
    });
  } catch (error: any) {
    console.error('Error creating parking lot:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi tạo bãi xe' },
      { status: 500 }
    );
  }
}

// PUT: Cập nhật bãi xe
export async function PUT(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const {
      id,
      congTyId,
      maBaiXe,
      tenBaiXe,
      diaChi,
      khuVuc,
      sucChua,
      nguoiQuanLy,
      soDienThoai,
      ghiChu,
      trangThai,
    } = body;

    if (!id || !tenBaiXe) {
      return NextResponse.json(
        { success: false, error: 'Thiếu ID hoặc Tên bãi xe để cập nhật.' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();

    if (auth && !auth.isAdmin) {
      const checkReq = pool.request();
      checkReq.input('targetId', sql.Int, id);
      const targetBx = await checkReq.query('SELECT congTyId FROM [checker-namthang].[dbo].[baiXe] WHERE id = @targetId');
      if (targetBx.recordset.length === 0) {
        return NextResponse.json({ success: false, error: 'Bãi xe không tồn tại.' }, { status: 404 });
      }
      if (targetBx.recordset[0].congTyId !== auth.congTyId) {
        return NextResponse.json(
          { success: false, error: 'Bạn chỉ có quyền quản lý bãi xe thuộc công ty của mình.' },
          { status: 403 }
        );
      }
    }

    const req = pool.request();
    req.input('id', sql.Int, id);
    const finalCongTyId = auth && !auth.isAdmin ? auth.congTyId : (congTyId ? parseInt(congTyId, 10) : null);
    req.input('congTyId', sql.Int, finalCongTyId);
    req.input('maBaiXe', sql.NVarChar, maBaiXe?.trim().toUpperCase());
    req.input('tenBaiXe', sql.NVarChar, tenBaiXe.trim());
    req.input('diaChi', sql.NVarChar, diaChi?.trim() || null);
    req.input('khuVuc', sql.NVarChar, khuVuc?.trim() || null);
    req.input('sucChua', sql.Int, sucChua ? parseInt(sucChua, 10) : 50);
    req.input('nguoiQuanLy', sql.NVarChar, nguoiQuanLy?.trim() || null);
    req.input('soDienThoai', sql.NVarChar, soDienThoai?.trim() || null);
    req.input('ghiChu', sql.NVarChar, ghiChu?.trim() || null);
    req.input('trangThai', sql.NVarChar, trangThai || 'ACTIVE');

    const updateSql = `
      UPDATE [checker-namthang].[dbo].[baiXe]
      SET 
        congTyId = COALESCE(@congTyId, congTyId),
        maBaiXe = COALESCE(@maBaiXe, maBaiXe),
        tenBaiXe = @tenBaiXe,
        diaChi = @diaChi,
        khuVuc = @khuVuc,
        sucChua = @sucChua,
        nguoiQuanLy = @nguoiQuanLy,
        soDienThoai = @soDienThoai,
        ghiChu = @ghiChu,
        trangThai = @trangThai,
        ngayCapNhat = GETDATE()
      OUTPUT INSERTED.*
      WHERE id = @id
    `;

    const res = await req.query(updateSql);
    invalidateAuthCache();
    invalidateCheckerCache();
    return NextResponse.json({
      success: true,
      message: 'Cập nhật bãi xe thành công.',
      data: res.recordset[0],
    });
  } catch (error: any) {
    console.error('Error updating parking lot:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi cập nhật bãi xe' },
      { status: 500 }
    );
  }
}

// DELETE: Xóa bãi xe
export async function DELETE(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const { searchParams } = new URL(request.url);
    const id = parseInt(searchParams.get('id') || '', 10);

    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Thiếu ID bãi xe cần xóa.' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();

    if (auth && !auth.isAdmin) {
      const checkReq = pool.request();
      checkReq.input('targetId', sql.Int, id);
      const targetBx = await checkReq.query('SELECT congTyId FROM [checker-namthang].[dbo].[baiXe] WHERE id = @targetId');
      if (targetBx.recordset.length === 0) {
        return NextResponse.json({ success: false, error: 'Bãi xe không tồn tại.' }, { status: 404 });
      }
      if (targetBx.recordset[0].congTyId !== auth.congTyId) {
        return NextResponse.json(
          { success: false, error: 'Bạn chỉ có quyền xóa bãi xe thuộc công ty của mình.' },
          { status: 403 }
        );
      }
    }

    const req = pool.request();
    req.input('id', sql.Int, id);

    await req.query('DELETE FROM [checker-namthang].[dbo].[baiXe] WHERE id = @id');
    invalidateAuthCache();
    invalidateCheckerCache();
    return NextResponse.json({
      success: true,
      message: 'Đã xóa bãi xe thành công.',
    });
  } catch (error: any) {
    console.error('Error deleting parking lot:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi xóa bãi xe' },
      { status: 500 }
    );
  }
}
