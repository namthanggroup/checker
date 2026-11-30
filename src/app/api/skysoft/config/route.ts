import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

export interface SkysoftConfigItem {
  id?: number;
  congTyId: number;
  maCongTy: string;
  tenCongTy: string;
  tenDangNhap: string;
  matKhau: string;
  ghiChu?: string | null;
  trangThai?: string;
  ngayCapNhat?: string;
}

// GET: Lấy danh sách cấu hình Skysoft cho các công ty
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const pool = await getDbPool();
    const req = pool.request();

    let whereClause = '1=1';
    if (auth && !auth.isAdmin && auth.congTyId) {
      whereClause += ' AND c.id = @userCongTyId';
      req.input('userCongTyId', sql.Int, auth.congTyId);
    }

    const query = `
      SELECT 
        c.id AS congTyId,
        c.maCongTy,
        c.tenCongTy,
        ISNULL(cfg.id, 0) AS id,
        ISNULL(cfg.tenDangNhap, '') AS tenDangNhap,
        ISNULL(cfg.matKhau, '') AS matKhau,
        cfg.ghiChu,
        ISNULL(cfg.trangThai, 'ACTIVE') AS trangThai,
        cfg.ngayCapNhat
      FROM [checker-namthang].[dbo].[congTy] c
      LEFT JOIN [checker-namthang].[dbo].[cauHinhSkysoft] cfg ON c.id = cfg.congTyId
      WHERE ${whereClause}
      ORDER BY c.id ASC
    `;

    const result = await req.query(query);
    return NextResponse.json({
      success: true,
      data: result.recordset,
    });
  } catch (err: any) {
    console.error('Error fetching Skysoft config:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// POST: Lưu cấu hình hoặc kiểm tra kết nối (Test Login)
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const { action, congTyId, tenDangNhap, matKhau, ghiChu } = body;

    // Phân quyền: User công ty nào chỉ lưu/test công ty đó (trừ admin)
    if (auth && !auth.isAdmin && auth.congTyId && Number(auth.congTyId) !== Number(congTyId)) {
      return NextResponse.json(
        { success: false, error: 'Bạn không có quyền cấu hình Skysoft cho công ty khác' },
        { status: 403 }
      );
    }

    if (action === 'test') {
      // Test đăng nhập tới Skysoft
      if (!tenDangNhap || !matKhau) {
        return NextResponse.json({
          success: false,
          error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu Skysoft để kiểm tra',
        });
      }

      try {
        const payload = {
          userName: tenDangNhap.trim(),
          password: matKhau.trim(),
          deviceID: crypto.randomUUID(),
          deviceName: 'AppChecker',
          deviceModel: 'Browser',
          deviceBrand: 'Web',
          appOs: 'web',
          osVersion: '120.0',
          appVersion: '173',
        };

        const res = await fetch('https://go.skysoft.vn/rest/win/v2/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          },
          body: JSON.stringify(payload),
        });

        const json = await res.json();
        const isOk = json.loginState === 'OK' || json.actionResult === 'OK' || json.c === 'OK' || Boolean(json.tokenID);
        if (isOk) {
          return NextResponse.json({
            success: true,
            message: `Kết nối Skysoft thành công! (${json.fullName || json.customerName || tenDangNhap})`,
          });
        } else {
          return NextResponse.json({
            success: false,
            error: json.errorMessage || json.m || json.message || 'Đăng nhập Skysoft thất bại. Vui lòng kiểm tra lại tài khoản hoặc mật khẩu.',
          });
        }
      } catch (testErr: any) {
        return NextResponse.json({
          success: false,
          error: `Lỗi kết nối tới máy chủ Skysoft: ${testErr.message}`,
        });
      }
    }

    // Action: Lưu cấu hình
    if (!congTyId) {
      return NextResponse.json({ success: false, error: 'Thiếu congTyId' }, { status: 400 });
    }

    const pool = await getDbPool();
    const req = pool.request();
    req.input('congTyId', sql.Int, Number(congTyId));
    req.input('tenDangNhap', sql.NVarChar(100), (tenDangNhap || '').trim());
    req.input('matKhau', sql.NVarChar(255), (matKhau || '').trim());
    req.input('ghiChu', sql.NVarChar(500), ghiChu ? ghiChu.trim() : null);

    const query = `
      MERGE [checker-namthang].[dbo].[cauHinhSkysoft] AS target
      USING (SELECT @congTyId AS congTyId) AS source
      ON target.congTyId = source.congTyId
      WHEN MATCHED THEN
        UPDATE SET 
          tenDangNhap = @tenDangNhap,
          matKhau = @matKhau,
          ghiChu = @ghiChu,
          ngayCapNhat = GETDATE()
      WHEN NOT MATCHED THEN
        INSERT (congTyId, tenDangNhap, matKhau, ghiChu, trangThai, ngayCapNhat)
        VALUES (@congTyId, @tenDangNhap, @matKhau, @ghiChu, 'ACTIVE', GETDATE());
    `;

    await req.query(query);

    return NextResponse.json({
      success: true,
      message: 'Đã lưu cấu hình tài khoản Skysoft thành công!',
    });
  } catch (err: any) {
    console.error('Error saving Skysoft config:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
