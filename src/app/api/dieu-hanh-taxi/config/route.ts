import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

export interface DieuHanhTaxiConfigItem {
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

function normalizePortalBaseUrl(rawUrl?: string | null): string {
  let clean = (rawUrl || 'https://admin.nhaxeviet.vn').trim();
  if (!clean || clean.includes('dieuhanhtaxi.vn')) {
    clean = 'https://admin.nhaxeviet.vn';
  }
  clean = clean
    .replace(/\/account\/login\/?$/i, '')
    .replace(/\/login\/?$/i, '')
    .replace(/\/+$/, '');
  return clean || 'https://admin.nhaxeviet.vn';
}

// GET: Lấy danh sách cấu hình tài khoản Điều hành Taxi cho các công ty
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
        ISNULL(cfg.baseUrl, 'https://admin.nhaxeviet.vn') AS baseUrl,
        ISNULL(cfg.tenDangNhap, '') AS tenDangNhap,
        ISNULL(cfg.matKhau, '') AS matKhau,
        cfg.ghiChu,
        ISNULL(cfg.trangThai, 'ACTIVE') AS trangThai,
        cfg.ngayCapNhat
      FROM [checker-namthang].[dbo].[congTy] c
      LEFT JOIN [checker-namthang].[dbo].[cauHinhDieuHanhTaxi] cfg ON c.id = cfg.congTyId
      WHERE ${whereClause}
      ORDER BY c.id ASC
    `;

    const result = await req.query(query);
    const rows = (result.recordset || []).map((r: any) => ({
      ...r,
      baseUrl: normalizePortalBaseUrl(r.baseUrl),
    }));
    return NextResponse.json({
      success: true,
      data: rows,
    });
  } catch (err: any) {
    console.error('Error fetching Dieu Hanh Taxi config:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// POST: Lưu cấu hình hoặc kiểm tra kết nối (Test Login)
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const { action, congTyId, baseUrl, tenDangNhap, matKhau, ghiChu } = body;

    // Phân quyền: User công ty nào chỉ lưu/test công ty đó (trừ admin)
    if (auth && !auth.isAdmin && auth.congTyId && Number(auth.congTyId) !== Number(congTyId)) {
      return NextResponse.json(
        { success: false, error: 'Bạn không có quyền cấu hình cho công ty khác' },
        { status: 403 }
      );
    }

    const effectiveBaseUrl = normalizePortalBaseUrl(baseUrl);

    if (action === 'test') {
      // Test đăng nhập tới cổng điều hành taxi
      if (!tenDangNhap || !matKhau) {
        return NextResponse.json({
          success: false,
          error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu để kiểm tra kết nối',
        });
      }

      try {
        const loginUrl = `${effectiveBaseUrl}/account/login`;
        const postBody = new URLSearchParams({
          username: tenDangNhap.trim(),
          password: matKhau.trim(),
        });

        const res = await fetch(loginUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            Origin: effectiveBaseUrl,
            Referer: loginUrl,
          },
          body: postBody.toString(),
          redirect: 'manual',
          cache: 'no-store',
        });

        const setCookie = res.headers.get('set-cookie');
        const match = setCookie ? setCookie.match(/([A-Za-z0-9_]*SESSID=[^;]+)/i) : null;

        if (match || (res.status === 302 && setCookie)) {
          return NextResponse.json({
            success: true,
            message: `Kiểm tra kết nối thành công! Đã xác thực phiên làm việc (${effectiveBaseUrl})`,
          });
        }

        // Đọc nội dung trả về để thông báo lỗi rõ hơn
        const text = await res.text();
        if (text.includes('Sai tên đăng nhập') || text.includes('mật khẩu không đúng') || text.includes('invalid') || text.includes('Tài khoản hoặc mật khẩu')) {
          return NextResponse.json({
            success: false,
            error: 'Đăng nhập không thành công: Tên đăng nhập hoặc mật khẩu không chính xác',
          });
        }

        return NextResponse.json({
          success: false,
          error: `Máy chủ điều hành phản hồi mã HTTP ${res.status}. Không nhận được cookie phiên đăng nhập.`,
        });
      } catch (testErr: any) {
        return NextResponse.json({
          success: false,
          error: `Không thể kết nối đến máy chủ ${effectiveBaseUrl}: ${testErr.message}`,
        });
      }
    }

    // Lưu vào CSDL
    if (!congTyId) {
      return NextResponse.json({ success: false, error: 'Thiếu mã công ty (congTyId)' }, { status: 400 });
    }

    const pool = await getDbPool();
    const req = pool.request();
    req.input('congTyId', sql.Int, Number(congTyId));
    req.input('baseUrl', sql.NVarChar(255), effectiveBaseUrl);
    req.input('tenDangNhap', sql.NVarChar(100), (tenDangNhap || '').trim());
    req.input('matKhau', sql.NVarChar(255), (matKhau || '').trim());
    req.input('ghiChu', sql.NVarChar(500), ghiChu ? ghiChu.trim() : null);

    const upsertSql = `
      IF EXISTS (SELECT 1 FROM [checker-namthang].[dbo].[cauHinhDieuHanhTaxi] WHERE congTyId = @congTyId)
      BEGIN
        UPDATE [checker-namthang].[dbo].[cauHinhDieuHanhTaxi]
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
        INSERT INTO [checker-namthang].[dbo].[cauHinhDieuHanhTaxi] 
          (congTyId, baseUrl, tenDangNhap, matKhau, ghiChu, trangThai, ngayCapNhat)
        VALUES 
          (@congTyId, @baseUrl, @tenDangNhap, @matKhau, @ghiChu, 'ACTIVE', GETDATE());
      END
    `;

    await req.query(upsertSql);

    return NextResponse.json({
      success: true,
      message: 'Đã lưu cấu hình tài khoản Điều Hành Taxi thành công!',
    });
  } catch (err: any) {
    console.error('Error saving Dieu Hanh Taxi config:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
