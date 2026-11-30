import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import fs from 'fs/promises';
import path from 'path';

export const dynamic = 'force-dynamic';

const UPLOAD_DIR = path.join(process.cwd(), 'uploads', 'so-tay-checker');

function parseHinhAnhJson(raw: any): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.filter((u) => typeof u === 'string' && u.trim() !== '');
  try {
    const parsed = JSON.parse(String(raw));
    if (Array.isArray(parsed)) {
      return parsed.filter((u) => typeof u === 'string' && u.trim() !== '');
    }
  } catch {
    // ignore
  }
  return [];
}

async function deleteUploadedFiles(urls: string[]) {
  for (const u of urls) {
    try {
      const idx = u.indexOf('file=');
      if (idx === -1) continue;
      const rawName = decodeURIComponent(u.slice(idx + 5).split('&')[0]);
      const safeName = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, '');
      if (!safeName) continue;
      await fs.unlink(path.join(UPLOAD_DIR, safeName)).catch(() => {});
    } catch {
      // ignore
    }
  }
}

async function ensureTable(pool: sql.ConnectionPool) {
  await pool.request().query(`
    IF OBJECT_ID('[checker-namthang].[dbo].[soTayChecker]', 'U') IS NULL
    BEGIN
      CREATE TABLE [checker-namthang].[dbo].[soTayChecker] (
        id INT IDENTITY(1,1) PRIMARY KEY,
        ngayGhiChu VARCHAR(20) NOT NULL,
        noiDung NVARCHAR(MAX) NOT NULL,
        ghiChuChiTiet NVARCHAR(MAX) NULL,
        hinhAnhJson NVARCHAR(MAX) NULL,
        mucDoUuTien NVARCHAR(50) NOT NULL DEFAULT N'Bình thường',
        isHoanThanh BIT NOT NULL DEFAULT 0,
        trangThai NVARCHAR(50) NOT NULL DEFAULT N'Chưa hoàn thành',
        congTyId INT NULL,
        tenCongTy NVARCHAR(250) NULL,
        nguoiTao NVARCHAR(150) NULL,
        ngayTao DATETIME NOT NULL DEFAULT GETDATE(),
        nguoiHoanThanh NVARCHAR(150) NULL,
        thoiGianHoanThanh DATETIME NULL,
        ngayCapNhat DATETIME NULL
      );
      CREATE INDEX IX_soTayChecker_Ngay ON [checker-namthang].[dbo].[soTayChecker](ngayGhiChu, isHoanThanh);
    END
    ELSE IF COL_LENGTH('[checker-namthang].[dbo].[soTayChecker]', 'hinhAnhJson') IS NULL
    BEGIN
      ALTER TABLE [checker-namthang].[dbo].[soTayChecker] ADD hinhAnhJson NVARCHAR(MAX) NULL;
    END
  `);
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const { searchParams } = new URL(request.url);
    const ngay = searchParams.get('ngay')?.trim() || '';
    const trangThai = searchParams.get('trangThai')?.trim() || 'ALL';
    const search = searchParams.get('search')?.trim() || '';

    const pool = await getDbPool();
    await ensureTable(pool);

    const req = pool.request();
    const baseConds: string[] = ['1=1'];

    // Phân quyền theo phạm vi công ty của user (nếu không phải Admin toàn hệ thống)
    if (auth && !auth.isAdmin && auth.user?.congTyId) {
      req.input('congTyId', sql.Int, Number(auth.user.congTyId));
      req.input('tenCongTy', sql.NVarChar(250), String(auth.user.tenCongTy || '').trim());
      baseConds.push(`(congTyId = @congTyId OR (tenCongTy IS NOT NULL AND tenCongTy <> N'' AND tenCongTy = @tenCongTy) OR congTyId IS NULL)`);
    }

    const companyWhere = baseConds.join(' AND ');

    const filterConds: string[] = [...baseConds];
    if (ngay && ngay !== 'ALL') {
      req.input('ngay', sql.VarChar(20), ngay.slice(0, 10));
      filterConds.push('ngayGhiChu = @ngay');
    }

    const dateAndCompanyWhere = filterConds.join(' AND ');

    if (trangThai === 'CHUA_HOAN_THANH') {
      filterConds.push('ISNULL(isHoanThanh, 0) = 0');
    } else if (trangThai === 'DA_HOAN_THANH') {
      filterConds.push('ISNULL(isHoanThanh, 0) = 1');
    }

    if (search) {
      req.input('search', sql.NVarChar(255), `%${search}%`);
      filterConds.push('(noiDung LIKE @search OR ghiChuChiTiet LIKE @search OR nguoiTao LIKE @search)');
    }

    const finalWhere = filterConds.join(' AND ');

    const result = await req.query(`
      SELECT
        id,
        ngayGhiChu,
        noiDung,
        ghiChuChiTiet,
        hinhAnhJson,
        ISNULL(mucDoUuTien, N'Bình thường') AS mucDoUuTien,
        ISNULL(isHoanThanh, 0) AS isHoanThanh,
        CASE WHEN ISNULL(isHoanThanh, 0) = 1 THEN N'Đã hoàn thành' ELSE N'Chưa hoàn thành' END AS trangThai,
        congTyId,
        tenCongTy,
        nguoiTao,
        ngayTao,
        nguoiHoanThanh,
        thoiGianHoanThanh,
        ngayCapNhat
      FROM [checker-namthang].[dbo].[soTayChecker] WITH (NOLOCK)
      WHERE ${finalWhere}
      ORDER BY
        ISNULL(isHoanThanh, 0) ASC,
        CASE
          WHEN mucDoUuTien = N'Khẩn cấp' THEN 1
          WHEN mucDoUuTien = N'Quan trọng' THEN 2
          ELSE 3
        END ASC,
        ngayGhiChu DESC,
        id DESC;

      SELECT
        COUNT(*) AS tongCong,
        COUNT(CASE WHEN ISNULL(isHoanThanh, 0) = 0 THEN 1 END) AS chuaHoanThanh,
        COUNT(CASE WHEN ISNULL(isHoanThanh, 0) = 1 THEN 1 END) AS daHoanThanh
      FROM [checker-namthang].[dbo].[soTayChecker] WITH (NOLOCK)
      WHERE ${dateAndCompanyWhere};

      SELECT
        COUNT(CASE WHEN ISNULL(isHoanThanh, 0) = 0 THEN 1 END) AS chuaHoanThanhToanBo
      FROM [checker-namthang].[dbo].[soTayChecker] WITH (NOLOCK)
      WHERE ${companyWhere};
    `);

    const recordsets = result.recordsets as any[];
    const rows = recordsets[0] || [];
    const statRow = (recordsets[1] && recordsets[1][0]) || {};
    const globalStatRow = (recordsets[2] && recordsets[2][0]) || {};

    return NextResponse.json({
      success: true,
      data: rows.map((r: any) => ({
        ...r,
        isHoanThanh: r.isHoanThanh === true || r.isHoanThanh === 1,
        hinhAnhs: parseHinhAnhJson(r.hinhAnhJson),
      })),
      stats: {
        tongCong: Number(statRow.tongCong || 0),
        chuaHoanThanh: Number(statRow.chuaHoanThanh || 0),
        daHoanThanh: Number(statRow.daHoanThanh || 0),
        chuaHoanThanhToanBo: Number(globalStatRow.chuaHoanThanhToanBo || 0),
      },
    });
  } catch (error: any) {
    console.error('Error in GET /api/so-tay-checker:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi tải dữ liệu Sổ tay Checker' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const action = body.action || 'create';
    const nguoiThucHien = auth?.user?.hoTen || auth?.user?.tenDangNhap || body.nguoiThucHien || 'Checker';
    const userCongTyId = auth?.user?.congTyId ? Number(auth.user.congTyId) : null;
    const userTenCongTy = auth?.user?.tenCongTy || null;

    const pool = await getDbPool();
    await ensureTable(pool);

    // 1. Tạo mới ghi chú việc cần làm (mặc định trạng thái Chưa hoàn thành)
    if (action === 'create') {
      const ngayGhiChu = String(body.ngayGhiChu || '').trim().slice(0, 10);
      const noiDung = String(body.noiDung || '').trim();
      const ghiChuChiTiet = body.ghiChuChiTiet ? String(body.ghiChuChiTiet).trim() : null;
      const mucDoUuTien = String(body.mucDoUuTien || 'Bình thường').trim();
      const hinhAnhs = parseHinhAnhJson(body.hinhAnhs);
      const hinhAnhJson = hinhAnhs.length > 0 ? JSON.stringify(hinhAnhs) : null;

      if (!ngayGhiChu || !noiDung) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng chọn ngày và nhập nội dung công việc cần làm!' },
          { status: 400 }
        );
      }

      const req = pool.request();
      req.input('ngayGhiChu', sql.VarChar(20), ngayGhiChu);
      req.input('noiDung', sql.NVarChar(sql.MAX), noiDung);
      req.input('ghiChuChiTiet', sql.NVarChar(sql.MAX), ghiChuChiTiet);
      req.input('hinhAnhJson', sql.NVarChar(sql.MAX), hinhAnhJson);
      req.input('mucDoUuTien', sql.NVarChar(50), mucDoUuTien);
      req.input('congTyId', sql.Int, userCongTyId);
      req.input('tenCongTy', sql.NVarChar(250), userTenCongTy);
      req.input('nguoiTao', sql.NVarChar(150), nguoiThucHien);

      const insRes = await req.query(`
        INSERT INTO [checker-namthang].[dbo].[soTayChecker] (
          ngayGhiChu,
          noiDung,
          ghiChuChiTiet,
          hinhAnhJson,
          mucDoUuTien,
          isHoanThanh,
          trangThai,
          congTyId,
          tenCongTy,
          nguoiTao,
          ngayTao,
          ngayCapNhat
        )
        OUTPUT INSERTED.*
        VALUES (
          @ngayGhiChu,
          @noiDung,
          @ghiChuChiTiet,
          @hinhAnhJson,
          @mucDoUuTien,
          0,
          N'Chưa hoàn thành',
          @congTyId,
          @tenCongTy,
          @nguoiTao,
          GETDATE(),
          GETDATE()
        );
      `);

      const inserted = insRes.recordset?.[0];

      return NextResponse.json({
        success: true,
        message: 'Đã thêm việc cần làm vào Sổ tay Checker (Trạng thái: Chưa hoàn thành)!',
        data: inserted
          ? {
              ...inserted,
              isHoanThanh: false,
              trangThai: 'Chưa hoàn thành',
              hinhAnhs,
            }
          : null,
      });
    }

    // 2. Click xác nhận Đã hoàn thành / Hoàn tác về Chưa hoàn thành
    if (action === 'toggle_status') {
      const id = Number(body.id);
      if (!id || isNaN(id)) {
        return NextResponse.json({ success: false, error: 'Thiếu ID công việc' }, { status: 400 });
      }

      const curRes = await pool.request().input('id', sql.Int, id).query(`
        SELECT id, isHoanThanh FROM [checker-namthang].[dbo].[soTayChecker] WHERE id = @id
      `);
      const cur = curRes.recordset?.[0];
      if (!cur) {
        return NextResponse.json({ success: false, error: 'Không tìm thấy mục ghi chú' }, { status: 404 });
      }

      const nextDone = body.isHoanThanh !== undefined
        ? Boolean(body.isHoanThanh)
        : !(cur.isHoanThanh === true || cur.isHoanThanh === 1);

      const upReq = pool.request();
      upReq.input('id', sql.Int, id);
      upReq.input('isHoanThanh', sql.Bit, nextDone ? 1 : 0);
      upReq.input('trangThai', sql.NVarChar(50), nextDone ? 'Đã hoàn thành' : 'Chưa hoàn thành');
      upReq.input('nguoiHoanThanh', sql.NVarChar(150), nextDone ? nguoiThucHien : null);

      await upReq.query(`
        UPDATE [checker-namthang].[dbo].[soTayChecker]
        SET
          isHoanThanh = @isHoanThanh,
          trangThai = @trangThai,
          nguoiHoanThanh = @nguoiHoanThanh,
          thoiGianHoanThanh = CASE WHEN @isHoanThanh = 1 THEN GETDATE() ELSE NULL END,
          ngayCapNhat = GETDATE()
        WHERE id = @id;
      `);

      return NextResponse.json({
        success: true,
        message: nextDone
          ? 'Đã xác nhận hoàn thành công việc!'
          : 'Đã chuyển lại về trạng thái Chưa hoàn thành!',
        data: {
          id,
          isHoanThanh: nextDone,
          trangThai: nextDone ? 'Đã hoàn thành' : 'Chưa hoàn thành',
          nguoiHoanThanh: nextDone ? nguoiThucHien : null,
        },
      });
    }

    // 3. Cập nhật nội dung ghi chú & hình ảnh
    if (action === 'update') {
      const id = Number(body.id);
      const ngayGhiChu = String(body.ngayGhiChu || '').trim().slice(0, 10);
      const noiDung = String(body.noiDung || '').trim();
      const ghiChuChiTiet = body.ghiChuChiTiet ? String(body.ghiChuChiTiet).trim() : null;
      const mucDoUuTien = String(body.mucDoUuTien || 'Bình thường').trim();
      const hinhAnhs = parseHinhAnhJson(body.hinhAnhs);
      const hinhAnhJson = hinhAnhs.length > 0 ? JSON.stringify(hinhAnhs) : null;

      if (!id || !ngayGhiChu || !noiDung) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập đầy đủ ngày và nội dung ghi chú!' },
          { status: 400 }
        );
      }

      const oldRes = await pool.request().input('id', sql.Int, id).query(`
        SELECT hinhAnhJson FROM [checker-namthang].[dbo].[soTayChecker] WHERE id = @id
      `);
      const oldUrls = parseHinhAnhJson(oldRes.recordset?.[0]?.hinhAnhJson);
      const removedUrls = oldUrls.filter((u) => !hinhAnhs.includes(u));

      const upReq = pool.request();
      upReq.input('id', sql.Int, id);
      upReq.input('ngayGhiChu', sql.VarChar(20), ngayGhiChu);
      upReq.input('noiDung', sql.NVarChar(sql.MAX), noiDung);
      upReq.input('ghiChuChiTiet', sql.NVarChar(sql.MAX), ghiChuChiTiet);
      upReq.input('hinhAnhJson', sql.NVarChar(sql.MAX), hinhAnhJson);
      upReq.input('mucDoUuTien', sql.NVarChar(50), mucDoUuTien);

      await upReq.query(`
        UPDATE [checker-namthang].[dbo].[soTayChecker]
        SET
          ngayGhiChu = @ngayGhiChu,
          noiDung = @noiDung,
          ghiChuChiTiet = @ghiChuChiTiet,
          hinhAnhJson = @hinhAnhJson,
          mucDoUuTien = @mucDoUuTien,
          ngayCapNhat = GETDATE()
        WHERE id = @id;
      `);

      if (removedUrls.length > 0) {
        await deleteUploadedFiles(removedUrls);
      }

      return NextResponse.json({
        success: true,
        message: 'Đã cập nhật nội dung ghi chú thành công!',
      });
    }

    // 4. Xóa ghi chú (kèm dọn dẹp file hình ảnh đính kèm trên ổ cứng)
    if (action === 'delete') {
      const id = Number(body.id);
      if (!id || isNaN(id)) {
        return NextResponse.json({ success: false, error: 'Thiếu ID cần xóa' }, { status: 400 });
      }

      const oldRes = await pool.request().input('id', sql.Int, id).query(`
        SELECT hinhAnhJson FROM [checker-namthang].[dbo].[soTayChecker] WHERE id = @id
      `);
      const oldUrls = parseHinhAnhJson(oldRes.recordset?.[0]?.hinhAnhJson);

      await pool.request().input('id', sql.Int, id).query(`
        DELETE FROM [checker-namthang].[dbo].[soTayChecker] WHERE id = @id
      `);

      if (oldUrls.length > 0) {
        await deleteUploadedFiles(oldUrls);
      }

      return NextResponse.json({
        success: true,
        message: 'Đã xóa mục ghi chú khỏi Sổ tay Checker!',
      });
    }

    return NextResponse.json({ success: false, error: 'Action không hợp lệ' }, { status: 400 });
  } catch (error: any) {
    console.error('Error in POST /api/so-tay-checker:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi xử lý Sổ tay Checker' },
      { status: 500 }
    );
  }
}
