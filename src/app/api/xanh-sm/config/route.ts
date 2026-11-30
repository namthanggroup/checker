import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

export interface XanhSmConfigItem {
  id?: number;
  congTyId: number;
  maCongTy: string;
  tenCongTy: string;
  baseUrl: string;
  tenDangNhap: string;
  matKhau: string;
  ghiChu?: string | null;
  trangThai?: string;
  ngayCapNhat?: string;
}

const DEFAULT_GSM_BASE_URL = 'https://gsm-nt.namthanggroup.vn';

function normalizeGsmBaseUrl(rawUrl?: string | null): string {
  let clean = (rawUrl || DEFAULT_GSM_BASE_URL).trim();
  if (!clean) clean = DEFAULT_GSM_BASE_URL;
  clean = clean
    .replace(/\/orders\/?$/i, '')
    .replace(/\/login\/?$/i, '')
    .replace(/\/+$/, '');
  return clean || DEFAULT_GSM_BASE_URL;
}

async function ensureCauHinhXanhSmTable(pool: sql.ConnectionPool) {
  const defaultUser = (process.env.GSM_USERNAME || 'dttrung').trim();
  const defaultPass = (process.env.GSM_PASSWORD || '123123').trim();
  const defaultUrl = normalizeGsmBaseUrl(process.env.GSM_PORTAL_URL);

  const req = pool.request();
  req.input('defaultUrl', sql.NVarChar(255), defaultUrl);
  req.input('defaultUser', sql.NVarChar(100), defaultUser);
  req.input('defaultPass', sql.NVarChar(255), defaultPass);

  await req.query(`
    IF OBJECT_ID('[checker-namthang].[dbo].[cauHinhXanhSm]', 'U') IS NULL
    BEGIN
      CREATE TABLE [checker-namthang].[dbo].[cauHinhXanhSm] (
        id INT IDENTITY(1,1) PRIMARY KEY,
        congTyId INT NOT NULL,
        baseUrl NVARCHAR(255) NOT NULL DEFAULT 'https://gsm-nt.namthanggroup.vn',
        tenDangNhap NVARCHAR(100) NOT NULL DEFAULT '',
        matKhau NVARCHAR(255) NOT NULL DEFAULT '',
        ghiChu NVARCHAR(500) NULL,
        trangThai NVARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
        ngayCapNhat DATETIME NOT NULL DEFAULT GETDATE()
      );
    END;

    -- Khởi tạo cấu hình mặc định cho các công ty chưa có bản ghi
    INSERT INTO [checker-namthang].[dbo].[cauHinhXanhSm] (congTyId, baseUrl, tenDangNhap, matKhau, ghiChu, trangThai, ngayCapNhat)
    SELECT 
      c.id,
      @defaultUrl,
      @defaultUser,
      @defaultPass,
      CONCAT(N'Tài khoản cổng GSM & tra lộ trình Xanh SM - ', c.tenCongTy),
      'ACTIVE',
      GETDATE()
    FROM [checker-namthang].[dbo].[congTy] c
    WHERE NOT EXISTS (
      SELECT 1 FROM [checker-namthang].[dbo].[cauHinhXanhSm] cfg WHERE cfg.congTyId = c.id
    );
  `);
}

// GET: Lấy danh sách cấu hình tài khoản Xanh SM (GSM Portal) theo công ty
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const pool = await getDbPool();
    await ensureCauHinhXanhSmTable(pool);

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
        ISNULL(cfg.baseUrl, 'https://gsm-nt.namthanggroup.vn') AS baseUrl,
        ISNULL(cfg.tenDangNhap, '') AS tenDangNhap,
        ISNULL(cfg.matKhau, '') AS matKhau,
        cfg.ghiChu,
        ISNULL(cfg.trangThai, 'ACTIVE') AS trangThai,
        cfg.ngayCapNhat
      FROM [checker-namthang].[dbo].[congTy] c
      LEFT JOIN [checker-namthang].[dbo].[cauHinhXanhSm] cfg ON c.id = cfg.congTyId
      WHERE ${whereClause}
      ORDER BY c.id ASC
    `;

    const result = await req.query(query);
    const rows = (result.recordset || []).map((r: any) => ({
      ...r,
      baseUrl: normalizeGsmBaseUrl(r.baseUrl),
    }));

    return NextResponse.json({
      success: true,
      data: rows,
    });
  } catch (err: any) {
    console.error('Error fetching Xanh SM config:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// POST: Lưu cấu hình hoặc kiểm tra kết nối (Test Login) tới https://gsm-nt.namthanggroup.vn
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const { action, congTyId, baseUrl, tenDangNhap, matKhau, ghiChu } = body;

    if (auth && !auth.isAdmin && auth.congTyId && Number(auth.congTyId) !== Number(congTyId)) {
      return NextResponse.json(
        { success: false, error: 'Bạn không có quyền cấu hình cho công ty khác' },
        { status: 403 }
      );
    }

    const effectiveBaseUrl = normalizeGsmBaseUrl(baseUrl);

    if (action === 'test') {
      if (!tenDangNhap || !matKhau) {
        return NextResponse.json({
          success: false,
          error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu để kiểm tra kết nối',
        });
      }

      try {
        const loginUrl = `${effectiveBaseUrl}/login`;
        const postBody = new URLSearchParams({
          username: tenDangNhap.trim(),
          password: matKhau.trim(),
        });

        const res = await fetch(loginUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            Origin: effectiveBaseUrl,
            Referer: loginUrl,
          },
          body: postBody.toString(),
          redirect: 'manual',
          cache: 'no-store',
        });

        const setCookie = res.headers.get('set-cookie') || '';
        const match = setCookie.match(/(portal_token=[^;]+)/i);

        if (match) {
          return NextResponse.json({
            success: true,
            message: `Kiểm tra kết nối thành công! Đã xác thực tài khoản "${tenDangNhap.trim()}" với cổng GSM (${effectiveBaseUrl}) — sẵn sàng Đồng bộ GSM & Tra cứu lộ trình Xanh SM.`,
          });
        }

        const text = await res.text().catch(() => '');
        if (
          text.includes('Sai tài khoản') ||
          text.includes('mật khẩu') ||
          text.includes('không đúng') ||
          text.includes('login-form')
        ) {
          return NextResponse.json({
            success: false,
            error: 'Đăng nhập không thành công: Tên đăng nhập hoặc mật khẩu cổng GSM không chính xác',
          });
        }

        return NextResponse.json({
          success: false,
          error: `Cổng GSM phản hồi mã HTTP ${res.status}. Không nhận được cookie portal_token.`,
        });
      } catch (testErr: any) {
        return NextResponse.json({
          success: false,
          error: `Không thể kết nối đến cổng GSM ${effectiveBaseUrl}: ${testErr.message}`,
        });
      }
    }

    if (!congTyId) {
      return NextResponse.json({ success: false, error: 'Thiếu mã công ty (congTyId)' }, { status: 400 });
    }

    const pool = await getDbPool();
    await ensureCauHinhXanhSmTable(pool);

    const req = pool.request();
    req.input('congTyId', sql.Int, Number(congTyId));
    req.input('baseUrl', sql.NVarChar(255), effectiveBaseUrl);
    req.input('tenDangNhap', sql.NVarChar(100), (tenDangNhap || '').trim());
    req.input('matKhau', sql.NVarChar(255), (matKhau || '').trim());
    req.input('ghiChu', sql.NVarChar(500), ghiChu ? ghiChu.trim() : null);

    await req.query(`
      IF EXISTS (SELECT 1 FROM [checker-namthang].[dbo].[cauHinhXanhSm] WHERE congTyId = @congTyId)
      BEGIN
        UPDATE [checker-namthang].[dbo].[cauHinhXanhSm]
        SET 
          baseUrl = @baseUrl,
          tenDangNhap = @tenDangNhap,
          matKhau = @matKhau,
          ghiChu = @ghiChu,
          trangThai = 'ACTIVE',
          ngayCapNhat = GETDATE()
        WHERE congTyId = @congTyId;
      END
      ELSE
      BEGIN
        INSERT INTO [checker-namthang].[dbo].[cauHinhXanhSm] 
          (congTyId, baseUrl, tenDangNhap, matKhau, ghiChu, trangThai, ngayCapNhat)
        VALUES 
          (@congTyId, @baseUrl, @tenDangNhap, @matKhau, @ghiChu, 'ACTIVE', GETDATE());
      END
    `);

    return NextResponse.json({
      success: true,
      message: 'Đã lưu cấu hình tài khoản Xanh SM (GSM) thành công!',
    });
  } catch (err: any) {
    console.error('Error saving Xanh SM config:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

