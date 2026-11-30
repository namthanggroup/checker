import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import * as XLSX from 'xlsx';

export const dynamic = 'force-dynamic';

export interface GoogleSheetConfigItem {
  id?: number;
  congTyId: number;
  maCongTy: string;
  tenCongTy: string;
  sheetUrl: string;
  sheetSoLieuCuocKhach: string;
  sheetCuocXeDongHo: string;
  ghiChu?: string | null;
  trangThai?: string;
  ngayCapNhat?: string;
}

const DEFAULT_RACH_GIA_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/1gRYYH5H8afQspU3AKYgADo4irOo70ZIFWc63B_BBjjc/edit?gid=821049972#gid=821049972';
const DEFAULT_SHEET_CUOC_KHACH = 'Số Liệu Cuốc Khách';
const DEFAULT_SHEET_DONG_HO = 'Cuốc Xe Đồng Hồ (Thô)';

export function extractSpreadsheetId(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return null;
  const m = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/i);
  if (m && m[1]) return m[1];
  // Nếu người dùng chỉ dán trực tiếp chuỗi ID
  if (/^[a-zA-Z0-9-_]{25,60}$/.test(trimmed)) return trimmed;
  return null;
}

export async function ensureCauHinhGoogleSheetTable(pool: sql.ConnectionPool) {
  const req = pool.request();
  req.input('rgUrl', sql.NVarChar(1000), DEFAULT_RACH_GIA_SHEET_URL);
  req.input('defaultCkSheet', sql.NVarChar(255), DEFAULT_SHEET_CUOC_KHACH);
  req.input('defaultDhSheet', sql.NVarChar(255), DEFAULT_SHEET_DONG_HO);

  await req.query(`
    IF OBJECT_ID('[checker-namthang].[dbo].[cauHinhGoogleSheet]', 'U') IS NULL
    BEGIN
      CREATE TABLE [checker-namthang].[dbo].[cauHinhGoogleSheet] (
        id INT IDENTITY(1,1) PRIMARY KEY,
        congTyId INT NOT NULL,
        sheetUrl NVARCHAR(1000) NOT NULL DEFAULT '',
        sheetSoLieuCuocKhach NVARCHAR(255) NOT NULL DEFAULT N'Số Liệu Cuốc Khách',
        sheetCuocXeDongHo NVARCHAR(255) NOT NULL DEFAULT N'Cuốc Xe Đồng Hồ (Thô)',
        ghiChu NVARCHAR(500) NULL,
        trangThai NVARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
        ngayCapNhat DATETIME NOT NULL DEFAULT GETDATE()
      );
      CREATE UNIQUE INDEX IX_CauHinhGoogleSheet_CongTyId ON [checker-namthang].[dbo].[cauHinhGoogleSheet](congTyId);
    END;

    -- Khởi tạo cấu hình mặc định cho các công ty chưa có bản ghi
    INSERT INTO [checker-namthang].[dbo].[cauHinhGoogleSheet] (
      congTyId, sheetUrl, sheetSoLieuCuocKhach, sheetCuocXeDongHo, ghiChu, trangThai, ngayCapNhat
    )
    SELECT
      c.id,
      CASE WHEN c.maCongTy = 'NTRG' OR c.id = 2 THEN @rgUrl ELSE '' END,
      @defaultCkSheet,
      @defaultDhSheet,
      CONCAT(N'File Google Sheet đồng bộ Số Liệu Cuốc Khách & Cuốc Xe Đồng Hồ (Thô) - ', c.tenCongTy),
      'ACTIVE',
      GETDATE()
    FROM [checker-namthang].[dbo].[congTy] c
    WHERE NOT EXISTS (
      SELECT 1 FROM [checker-namthang].[dbo].[cauHinhGoogleSheet] cfg WHERE cfg.congTyId = c.id
    );

    -- Đảm bảo Công ty CP Nam Thắng Rạch Giá (id = 2 / NTRG) có link mặc định nếu đang trống
    UPDATE cfg
    SET cfg.sheetUrl = @rgUrl,
        cfg.ngayCapNhat = GETDATE()
    FROM [checker-namthang].[dbo].[cauHinhGoogleSheet] cfg
    INNER JOIN [checker-namthang].[dbo].[congTy] c ON c.id = cfg.congTyId
    WHERE (c.maCongTy = 'NTRG' OR c.id = 2)
      AND ISNULL(LTRIM(RTRIM(cfg.sheetUrl)), '') = '';
  `);
}

// GET: Lấy danh sách cấu hình File Google Sheet theo công ty
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const pool = await getDbPool();
    await ensureCauHinhGoogleSheetTable(pool);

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
        ISNULL(cfg.sheetUrl, '') AS sheetUrl,
        ISNULL(NULLIF(LTRIM(RTRIM(cfg.sheetSoLieuCuocKhach)), ''), N'Số Liệu Cuốc Khách') AS sheetSoLieuCuocKhach,
        ISNULL(NULLIF(LTRIM(RTRIM(cfg.sheetCuocXeDongHo)), ''), N'Cuốc Xe Đồng Hồ (Thô)') AS sheetCuocXeDongHo,
        cfg.ghiChu,
        ISNULL(cfg.trangThai, 'ACTIVE') AS trangThai,
        cfg.ngayCapNhat
      FROM [checker-namthang].[dbo].[congTy] c
      LEFT JOIN [checker-namthang].[dbo].[cauHinhGoogleSheet] cfg ON c.id = cfg.congTyId
      WHERE ${whereClause}
      ORDER BY c.id ASC
    `;

    const result = await req.query(query);
    return NextResponse.json({
      success: true,
      data: result.recordset || [],
    });
  } catch (err: any) {
    console.error('Error fetching Google Sheet config:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// POST: Lưu cấu hình hoặc kiểm tra kết nối tới File Google Sheet
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const {
      action,
      congTyId,
      sheetUrl,
      sheetSoLieuCuocKhach,
      sheetCuocXeDongHo,
      ghiChu,
    } = body;

    if (auth && !auth.isAdmin && auth.congTyId && Number(auth.congTyId) !== Number(congTyId)) {
      return NextResponse.json(
        { success: false, error: 'Bạn không có quyền cấu hình cho công ty khác' },
        { status: 403 }
      );
    }

    const cleanUrl = String(sheetUrl || '').trim();
    const cleanCkSheet = String(sheetSoLieuCuocKhach || DEFAULT_SHEET_CUOC_KHACH).trim() || DEFAULT_SHEET_CUOC_KHACH;
    const cleanDhSheet = String(sheetCuocXeDongHo || DEFAULT_SHEET_DONG_HO).trim() || DEFAULT_SHEET_DONG_HO;

    if (action === 'test') {
      if (!cleanUrl) {
        return NextResponse.json({
          success: false,
          error: 'Vui lòng dán đường dẫn (Link) File Google Sheet trước khi kiểm tra kết nối.',
        });
      }

      const spreadsheetId = extractSpreadsheetId(cleanUrl);
      if (!spreadsheetId) {
        return NextResponse.json({
          success: false,
          error: 'Link Google Sheet không hợp lệ. Vui lòng dán link có dạng https://docs.google.com/spreadsheets/d/...',
        });
      }

      try {
        const exportUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=xlsx`;
        const res = await fetch(exportUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          },
          cache: 'no-store',
        });

        if (!res.ok) {
          return NextResponse.json({
            success: false,
            error: `Không thể tải File Google Sheet (HTTP ${res.status}). Hãy đảm bảo File Google Sheet đã được bật quyền Chia sẻ "Bất kỳ ai có đường liên kết đều có thể xem".`,
          });
        }

        const arrayBuf = await res.arrayBuffer();
        const wb = XLSX.read(Buffer.from(arrayBuf), { type: 'buffer', cellDates: false });
        const sheetNames = wb.SheetNames || [];

        const normalizeName = (s: string) =>
          s
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/đ/g, 'd')
            .replace(/[^a-z0-9]/g, '');

        const findMatchingSheet = (target: string, fallbackKeyword: string) => {
          const exact = sheetNames.find((n) => n.trim().toLowerCase() === target.toLowerCase());
          if (exact) return exact;
          const normTarget = normalizeName(target);
          const byNorm = sheetNames.find((n) => normalizeName(n) === normTarget);
          if (byNorm) return byNorm;
          const byInc = sheetNames.find((n) => normalizeName(n).includes(fallbackKeyword));
          return byInc || null;
        };

        const foundCk = findMatchingSheet(cleanCkSheet, 'cuockhach');
        const foundDh = findMatchingSheet(cleanDhSheet, 'dongho');

        const countSheetRows = (name: string | null) => {
          if (!name || !wb.Sheets[name] || !wb.Sheets[name]['!ref']) return 0;
          const range = XLSX.utils.decode_range(wb.Sheets[name]['!ref']!);
          return Math.max(0, range.e.r - range.s.r);
        };

        const ckRows = countSheetRows(foundCk);
        const dhRows = countSheetRows(foundDh);

        const missing: string[] = [];
        if (!foundCk) missing.push(`"${cleanCkSheet}"`);
        if (!foundDh) missing.push(`"${cleanDhSheet}"`);

        if (missing.length > 0) {
          return NextResponse.json({
            success: false,
            error: `Đã kết nối được file nhưng không tìm thấy sheet ${missing.join(', ')}. Các sheet hiện có trong file: [${sheetNames.join(', ')}]`,
          });
        }

        return NextResponse.json({
          success: true,
          message: `Kết nối thành công! Sheet "${foundCk}": ${ckRows.toLocaleString('vi-VN')} dòng | Sheet "${foundDh}": ${dhRows.toLocaleString('vi-VN')} dòng.`,
          sheetNames,
          ckRows,
          dhRows,
        });
      } catch (testErr: any) {
        return NextResponse.json({
          success: false,
          error: `Lỗi khi kết nối tới Google Sheet: ${testErr.message}`,
        });
      }
    }

    if (!congTyId) {
      return NextResponse.json({ success: false, error: 'Thiếu mã công ty (congTyId)' }, { status: 400 });
    }

    if (cleanUrl && !extractSpreadsheetId(cleanUrl)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Đường dẫn Google Sheet không hợp lệ. Vui lòng dán đúng link Google Spreadsheet.',
        },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    await ensureCauHinhGoogleSheetTable(pool);

    const req = pool.request();
    req.input('congTyId', sql.Int, Number(congTyId));
    req.input('sheetUrl', sql.NVarChar(1000), cleanUrl);
    req.input('sheetSoLieuCuocKhach', sql.NVarChar(255), cleanCkSheet);
    req.input('sheetCuocXeDongHo', sql.NVarChar(255), cleanDhSheet);
    req.input('ghiChu', sql.NVarChar(500), ghiChu ? String(ghiChu).trim() : null);

    await req.query(`
      IF EXISTS (SELECT 1 FROM [checker-namthang].[dbo].[cauHinhGoogleSheet] WHERE congTyId = @congTyId)
      BEGIN
        UPDATE [checker-namthang].[dbo].[cauHinhGoogleSheet]
        SET
          sheetUrl = @sheetUrl,
          sheetSoLieuCuocKhach = @sheetSoLieuCuocKhach,
          sheetCuocXeDongHo = @sheetCuocXeDongHo,
          ghiChu = @ghiChu,
          trangThai = 'ACTIVE',
          ngayCapNhat = GETDATE()
        WHERE congTyId = @congTyId;
      END
      ELSE
      BEGIN
        INSERT INTO [checker-namthang].[dbo].[cauHinhGoogleSheet]
          (congTyId, sheetUrl, sheetSoLieuCuocKhach, sheetCuocXeDongHo, ghiChu, trangThai, ngayCapNhat)
        VALUES
          (@congTyId, @sheetUrl, @sheetSoLieuCuocKhach, @sheetCuocXeDongHo, @ghiChu, 'ACTIVE', GETDATE());
      END
    `);

    return NextResponse.json({
      success: true,
      message: 'Đã lưu cấu hình File Google Sheet thành công!',
    });
  } catch (err: any) {
    console.error('Error saving Google Sheet config:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
