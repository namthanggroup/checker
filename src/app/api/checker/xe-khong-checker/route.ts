import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { inferCongTyIdFromSoHieu, getTenCongTyBySoHieu } from '@/lib/tongHopDoanhThuService';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

let schemaEnsured = false;

async function ensureXeKhongCheckerSchema(pool: sql.ConnectionPool) {
  if (schemaEnsured) return;
  try {
    await pool.request().query(`
      IF COL_LENGTH('[checker-namthang].[dbo].[danhSachXeKhongChecker]', 'congTyId') IS NULL
      BEGIN
        ALTER TABLE [checker-namthang].[dbo].[danhSachXeKhongChecker] ADD congTyId INT NULL;
      END
      IF COL_LENGTH('[checker-namthang].[dbo].[danhSachXeKhongChecker]', 'tenCongTy') IS NULL
      BEGIN
        ALTER TABLE [checker-namthang].[dbo].[danhSachXeKhongChecker] ADD tenCongTy NVARCHAR(150) NULL;
      END
    `);
    schemaEnsured = true;
  } catch (err) {
    console.warn('ensureXeKhongCheckerSchema warning:', err);
  }
}

function buildCompanySoHieuFilter(colExpr: string, congTyId: number | null): string {
  if (!congTyId) return '1=1';
  switch (Number(congTyId)) {
    case 1:
      return `${colExpr} LIKE 'AG%'`;
    case 2:
      return `(${colExpr} LIKE 'RG%' OR ${colExpr} LIKE 'KG%' OR ${colExpr} LIKE 'TH%')`;
    case 3:
      return `${colExpr} LIKE 'VL%'`;
    case 4:
      return `(${colExpr} LIKE 'BL%' OR ${colExpr} LIKE 'ST%' OR ${colExpr} LIKE 'HG%')`;
    case 5:
      return `(${colExpr} LIKE 'CM%' OR (${colExpr} IS NOT NULL AND ${colExpr} <> '' AND ${colExpr} NOT LIKE '[A-Z]%'))`;
    case 6:
      return `${colExpr} LIKE 'PQ%'`;
    default:
      return '1=1';
  }
}

function matchesCongTySoHieu(soHieu: string | null | undefined, congTyId: number | null): boolean {
  if (!congTyId) return true;
  const inferred = inferCongTyIdFromSoHieu(soHieu);
  return inferred === Number(congTyId);
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const { searchParams } = new URL(request.url);
    const search = (searchParams.get('search') || '').trim();
    const khuVuc = (searchParams.get('khuVuc') || '').trim();

    const pool = await getDbPool();
    await ensureXeKhongCheckerSchema(pool);

    const req = pool.request();
    const conditions: string[] = ['kc.isActive = 1'];

    // Phân quyền: Xe không checker của user công ty nào khai báo thì chỉ công ty đó thấy được
    if (auth && !auth.isAdmin) {
      if (auth.congTyId) {
        req.input('authCongTyId', sql.Int, auth.congTyId);
        conditions.push(`(
          kc.congTyId = @authCongTyId
          OR (
            kc.congTyId IS NULL
            AND kc.nguoiTao IN (
              SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WITH (NOLOCK) WHERE congTyId = @authCongTyId
              UNION
              SELECT hoTen FROM [checker-namthang].[dbo].[taiKhoan] WITH (NOLOCK) WHERE congTyId = @authCongTyId
            )
          )
        )`);
      } else if (auth.user?.tenDangNhap || auth.user?.hoTen) {
        req.input('authUsername', sql.NVarChar, auth.user?.tenDangNhap || '');
        req.input('authHoTen', sql.NVarChar, auth.user?.hoTen || '');
        conditions.push(`(kc.nguoiTao = @authUsername OR kc.nguoiTao = @authHoTen)`);
      } else {
        conditions.push('1=0');
      }
    }

    if (search) {
      const cleanSearch = search.replace(/[-.\s]/g, '');
      conditions.push(`(
        kc.bienKiemSoat LIKE @search 
        OR REPLACE(REPLACE(REPLACE(kc.bienKiemSoat, '-', ''), '.', ''), ' ', '') LIKE @cleanSearch
        OR kc.soHieu LIKE @search 
        OR kc.lyDo LIKE @search 
        OR kc.ghiChu LIKE @search
      )`);
      req.input('search', sql.NVarChar, `%${search}%`);
      req.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
    }

    if (khuVuc && khuVuc !== 'ALL') {
      conditions.push('kc.khuVuc LIKE @khuVuc');
      req.input('khuVuc', sql.NVarChar, `%${khuVuc}%`);
    }

    const whereClause = conditions.join(' AND ');

    const query = `
      SELECT 
        kc.id,
        kc.bienKiemSoat,
        kc.soHieu,
        kc.congTyId,
        kc.tenCongTy,
        kc.lyDo,
        kc.khuVuc,
        kc.ghiChu,
        kc.isActive,
        kc.ngayTao,
        kc.nguoiTao,
        kc.ngayCapNhat,
        kc.nguoiCapNhat
      FROM [checker-namthang].[dbo].[danhSachXeKhongChecker] kc WITH (NOLOCK)
      WHERE ${whereClause}
      ORDER BY CASE WHEN kc.soHieu IS NULL OR LTRIM(RTRIM(kc.soHieu)) = '' THEN 1 ELSE 0 END ASC, kc.soHieu ASC, kc.bienKiemSoat ASC
    `;

    const res = await req.query(query);
    const data = res.recordset || [];

    // Lấy danh sách cặp (Biển kiểm soát, Số tài) thuộc công ty của user để gợi ý chọn nhanh
    let bksOptions: { bienKiemSoat: string; soHieu?: string }[] = [];
    try {
      const targetCongTyId = auth && !auth.isAdmin ? auth.congTyId : null;
      const dhFilter = buildCompanySoHieuFilter('soHieu', targetCongTyId);
      const ptFilter = buildCompanySoHieuFilter('soTai', targetCongTyId);
      const lcFilter = buildCompanySoHieuFilter('soTai', targetCongTyId);

      const bksRes = await pool.request().query(`
        SELECT DISTINCT 
          LTRIM(RTRIM(bienKiemSoat)) AS bienKiemSoat,
          LTRIM(RTRIM(soHieu)) AS soHieu
        FROM (
          SELECT bienKiemSoat, soTai AS soHieu
          FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
          WHERE bienKiemSoat IS NOT NULL AND bienKiemSoat <> ''
            AND soTai IS NOT NULL AND soTai <> '' AND soTai NOT LIKE '69000%'
            AND (${ptFilter})
          UNION
          SELECT bienSo AS bienKiemSoat, soHieu
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK)
          WHERE bienSo IS NOT NULL AND bienSo <> ''
            AND soHieu IS NOT NULL AND soHieu <> ''
            AND (${dhFilter})
          UNION
          SELECT bienKiemSoat, soTai AS soHieu
          FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] WITH (NOLOCK)
          WHERE bienKiemSoat IS NOT NULL AND bienKiemSoat <> ''
            AND soTai IS NOT NULL AND soTai <> ''
            AND (${lcFilter})
        ) u
        WHERE bienKiemSoat IS NOT NULL AND bienKiemSoat <> ''
        ORDER BY soHieu ASC, bienKiemSoat ASC
      `);
      bksOptions = bksRes.recordset || [];
    } catch {}

    return NextResponse.json({
      success: true,
      total: data.length,
      data,
      danhSachBksOptions: bksOptions,
    });
  } catch (error: any) {
    console.error('Error in GET /api/checker/xe-khong-checker:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Lỗi khi lấy danh sách xe không checker' },
      { status: 500 }
    );
  }
}

function parsePlateAndSoHieuToken(rawToken: string, explicitSoHieu?: string): { bienKiemSoat: string; soHieu?: string } | null {
  const token = String(rawToken || '').trim().toUpperCase();
  if (!token) return null;

  const cleanExplicitSh = explicitSoHieu ? String(explicitSoHieu).trim().toUpperCase() : undefined;

  // Hỗ trợ định dạng "68A-123.45|RG1234" hoặc "68A-123.45 (RG1234)" hoặc "68A-123.45 RG1234"
  if (token.includes('|')) {
    const [bksPart, shPart] = token.split('|').map((s) => s.trim());
    if (!bksPart) return null;
    return {
      bienKiemSoat: bksPart,
      soHieu: cleanExplicitSh || shPart || undefined,
    };
  }

  const parenMatch = token.match(/^([0-9]{2}[A-Z]{1,2}[-.\s]?[0-9]{3,5}(?:\.[0-9]{2})?)\s*\(([A-Z0-9]+)\)$/);
  if (parenMatch) {
    return {
      bienKiemSoat: parenMatch[1].trim(),
      soHieu: cleanExplicitSh || parenMatch[2].trim(),
    };
  }

  const spaceMatch = token.match(/^([0-9]{2}[A-Z]{1,2}[-.]?[0-9]{3,5}(?:\.[0-9]{2})?)\s+(?:-\s*)?([A-Z]{2}[A-Z0-9]{2,8})$/);
  if (spaceMatch) {
    return {
      bienKiemSoat: spaceMatch[1].trim(),
      soHieu: cleanExplicitSh || spaceMatch[2].trim(),
    };
  }

  return {
    bienKiemSoat: token,
    soHieu: cleanExplicitSh,
  };
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const nguoiThucHien = auth?.user?.hoTen || auth?.user?.tenDangNhap || 'Admin';
    const userCongTyId = auth?.congTyId ? Number(auth.congTyId) : null;
    const userTenCongTy = auth?.user?.tenCongTy || null;

    const pool = await getDbPool();
    await ensureXeKhongCheckerSchema(pool);

    // Hỗ trợ cập nhật trực tiếp Số tài / BKS cho 1 dòng đã có theo id
    if (body.action === 'update_row' && body.id) {
      const id = Number(body.id);
      const bks = String(body.bienKiemSoat || '').trim().toUpperCase();
      const sh = String(body.soHieu || '').trim().toUpperCase();
      if (!bks || !sh) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập đầy đủ cả Biển kiểm soát và Số tài (Số hiệu xe)!' },
          { status: 400 }
        );
      }
      const updReq = pool.request();
      updReq.input('id', sql.Int, id);
      updReq.input('bks', sql.NVarChar, bks);
      updReq.input('soHieu', sql.NVarChar, sh);
      updReq.input('nguoiCapNhat', sql.NVarChar, nguoiThucHien);
      let ownerCond = '';
      if (auth && !auth.isAdmin && userCongTyId) {
        updReq.input('authCongTyId', sql.Int, userCongTyId);
        ownerCond = 'AND (congTyId = @authCongTyId OR congTyId IS NULL)';
      }
      await updReq.query(`
        UPDATE [checker-namthang].[dbo].[danhSachXeKhongChecker]
        SET bienKiemSoat = @bks,
            soHieu = @soHieu,
            ngayCapNhat = GETDATE(),
            nguoiCapNhat = @nguoiCapNhat
        WHERE id = @id ${ownerCond}
      `);
      invalidateShiftWorksCache();
      return NextResponse.json({
        success: true,
        message: `Đã cập nhật xe ${bks} - Số tài ${sh} thành công!`,
      });
    }

    const rawList: Array<{
      bienKiemSoat: string;
      soHieu?: string;
      lyDo?: string;
      khuVuc?: string;
      ghiChu?: string;
    }> = [];

    const explicitSoHieu = body.soHieu ? String(body.soHieu).trim().toUpperCase() : undefined;

    if (Array.isArray(body.danhSach)) {
      body.danhSach.forEach((item: any) => {
        if (typeof item === 'string' && item.trim()) {
          const parsed = parsePlateAndSoHieuToken(item, explicitSoHieu);
          if (parsed) {
            rawList.push({
              bienKiemSoat: parsed.bienKiemSoat,
              soHieu: parsed.soHieu,
              lyDo: body.lyDo || 'Xe không checker',
              khuVuc: body.khuVuc || '',
              ghiChu: body.ghiChu || '',
            });
          }
        } else if (typeof item === 'object' && item.bienKiemSoat) {
          const parsed = parsePlateAndSoHieuToken(
            item.bienKiemSoat,
            item.soHieu ? String(item.soHieu).trim().toUpperCase() : explicitSoHieu
          );
          if (parsed) {
            rawList.push({
              bienKiemSoat: parsed.bienKiemSoat,
              soHieu: parsed.soHieu,
              lyDo: item.lyDo || body.lyDo || 'Xe không checker',
              khuVuc: item.khuVuc || body.khuVuc || '',
              ghiChu: item.ghiChu || body.ghiChu || '',
            });
          }
        }
      });
    } else if (body.bienKiemSoat) {
      const tokens = String(body.bienKiemSoat)
        .split(/[,\n;]+/)
        .map((p) => p.trim())
        .filter(Boolean);

      tokens.forEach((tok, idx) => {
        const parsed = parsePlateAndSoHieuToken(tok, tokens.length === 1 || idx === 0 ? explicitSoHieu : undefined);
        if (parsed) {
          rawList.push({
            bienKiemSoat: parsed.bienKiemSoat,
            soHieu: parsed.soHieu,
            lyDo: body.lyDo || 'Xe không checker',
            khuVuc: body.khuVuc || '',
            ghiChu: body.ghiChu || '',
          });
        }
      });
    }

    if (rawList.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng cung cấp Biển kiểm soát và Số tài!' },
        { status: 400 }
      );
    }

    // Tra cứu tự động Số tài theo cleanBks (ưu tiên Số tài thuộc đúng công ty của user đang đăng nhập)
    const cleanPlates = Array.from(
      new Set(rawList.map((x) => x.bienKiemSoat.replace(/[-.\s]/g, '').toUpperCase()).filter(Boolean))
    );

    const plateCandidatesMap = new Map<string, string[]>();
    if (cleanPlates.length > 0) {
      const ptReq = pool.request();
      cleanPlates.forEach((cp, i) => {
        ptReq.input(`cp_${i}`, sql.NVarChar, cp);
      });
      const inClause = cleanPlates.map((_, i) => `@cp_${i}`).join(',');
      const lookupRes = await ptReq.query(`
        SELECT cleanBks, soHieu, srcPriority
        FROM (
          SELECT 
            REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '') AS cleanBks,
            LTRIM(RTRIM(soTai)) AS soHieu,
            1 AS srcPriority
          FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
          WHERE bienKiemSoat IS NOT NULL AND soTai IS NOT NULL AND soTai <> '' AND soTai NOT LIKE '69000%'
          UNION ALL
          SELECT 
            REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '') AS cleanBks,
            LTRIM(RTRIM(soTai)) AS soHieu,
            2 AS srcPriority
          FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] WITH (NOLOCK)
          WHERE bienKiemSoat IS NOT NULL AND soTai IS NOT NULL AND soTai <> ''
          UNION ALL
          SELECT 
            REPLACE(REPLACE(REPLACE(bienSo, '-', ''), '.', ''), ' ', '') AS cleanBks,
            LTRIM(RTRIM(soHieu)) AS soHieu,
            3 AS srcPriority
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK)
          WHERE bienSo IS NOT NULL AND soHieu IS NOT NULL AND soHieu <> ''
        ) t
        WHERE cleanBks IN (${inClause})
        ORDER BY srcPriority ASC
      `);

      for (const row of lookupRes.recordset || []) {
        const cb = String(row.cleanBks || '').toUpperCase();
        const sh = String(row.soHieu || '').trim().toUpperCase();
        if (!cb || !sh) continue;
        const list = plateCandidatesMap.get(cb) || [];
        if (!list.includes(sh)) {
          list.push(sh);
          plateCandidatesMap.set(cb, list);
        }
      }
    }

    let countSaved = 0;
    for (const item of rawList) {
      const cleanBks = item.bienKiemSoat.replace(/[-.\s]/g, '').toUpperCase();
      let finalSoHieu = item.soHieu ? item.soHieu.replace(/[-.\s]/g, '').toUpperCase() : null;

      if (!finalSoHieu) {
        const candidates = plateCandidatesMap.get(cleanBks) || [];
        if (userCongTyId) {
          const companyMatch = candidates.find((sh) => matchesCongTySoHieu(sh, userCongTyId));
          finalSoHieu = companyMatch || candidates[0] || null;
        } else {
          finalSoHieu = candidates[0] || null;
        }
      }

      if (!finalSoHieu) {
        return NextResponse.json(
          {
            success: false,
            error: `Không tìm thấy Số tài tự động cho biển số ${item.bienKiemSoat}. Vui lòng nhập rõ Số tài (VD: RG1234) kèm Biển kiểm soát!`,
          },
          { status: 400 }
        );
      }

      const finalCongTyId = userCongTyId || inferCongTyIdFromSoHieu(finalSoHieu);
      const finalTenCongTy = userTenCongTy || getTenCongTyBySoHieu(finalSoHieu, item.bienKiemSoat);

      const saveReq = pool.request();
      saveReq.input('bks', sql.NVarChar, item.bienKiemSoat);
      saveReq.input('cleanBks', sql.NVarChar, cleanBks);
      saveReq.input('soHieu', sql.NVarChar, finalSoHieu);
      saveReq.input('congTyId', sql.Int, finalCongTyId);
      saveReq.input('tenCongTy', sql.NVarChar, finalTenCongTy);
      saveReq.input('lyDo', sql.NVarChar, item.lyDo || 'Xe không checker');
      saveReq.input('khuVuc', sql.NVarChar, item.khuVuc || null);
      saveReq.input('ghiChu', sql.NVarChar, item.ghiChu || null);
      saveReq.input('nguoiTao', sql.NVarChar, nguoiThucHien);

      await saveReq.query(`
        DECLARE @existingId INT = NULL;
        SELECT TOP 1 @existingId = id
        FROM [checker-namthang].[dbo].[danhSachXeKhongChecker]
        WHERE REPLACE(REPLACE(REPLACE(ISNULL(bienKiemSoat, ''), '-', ''), '.', ''), ' ', '') = @cleanBks
          AND (
            UPPER(LTRIM(RTRIM(ISNULL(soHieu, '')))) = @soHieu
            OR (ISNULL(soHieu, '') = '' AND ISNULL(congTyId, 0) = ISNULL(@congTyId, 0))
          )
          AND (@congTyId IS NULL OR congTyId IS NULL OR congTyId = @congTyId)
        ORDER BY isActive DESC, id DESC;

        IF @existingId IS NOT NULL
        BEGIN
          UPDATE [checker-namthang].[dbo].[danhSachXeKhongChecker]
          SET 
            bienKiemSoat = @bks,
            soHieu = @soHieu,
            congTyId = COALESCE(@congTyId, congTyId),
            tenCongTy = COALESCE(@tenCongTy, tenCongTy),
            lyDo = @lyDo,
            khuVuc = COALESCE(@khuVuc, khuVuc),
            ghiChu = @ghiChu,
            isActive = 1,
            ngayCapNhat = GETDATE(),
            nguoiCapNhat = @nguoiTao
          WHERE id = @existingId;
        END
        ELSE
        BEGIN
          INSERT INTO [checker-namthang].[dbo].[danhSachXeKhongChecker] (
            bienKiemSoat, soHieu, congTyId, tenCongTy, lyDo, khuVuc, ghiChu, isActive, ngayTao, nguoiTao
          ) VALUES (
            @bks, @soHieu, @congTyId, @tenCongTy, @lyDo, @khuVuc, @ghiChu, 1, GETDATE(), @nguoiTao
          );
        END
      `);
      countSaved++;
    }

    invalidateShiftWorksCache();

    return NextResponse.json({
      success: true,
      message: `Đã khai báo thành công ${countSaved} xe (theo BKS + Số tài) vào danh sách KHÔNG CHECKER!`,
      countSaved,
    });
  } catch (error: any) {
    console.error('Error in POST /api/checker/xe-khong-checker:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Lỗi khi lưu khai báo xe không checker' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const { id, ids, bienKiemSoat, soHieu } = body;
    const nguoiThucHien = auth?.user?.hoTen || auth?.user?.tenDangNhap || 'Admin';
    const userCongTyId = auth && !auth.isAdmin && auth.congTyId ? Number(auth.congTyId) : null;

    const pool = await getDbPool();
    await ensureXeKhongCheckerSchema(pool);

    const req = pool.request();
    let companyGuard = '';
    if (userCongTyId) {
      req.input('authCongTyId', sql.Int, userCongTyId);
      companyGuard = `AND (
        congTyId = @authCongTyId
        OR (
          congTyId IS NULL
          AND nguoiTao IN (
            SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WITH (NOLOCK) WHERE congTyId = @authCongTyId
            UNION
            SELECT hoTen FROM [checker-namthang].[dbo].[taiKhoan] WITH (NOLOCK) WHERE congTyId = @authCongTyId
          )
        )
      )`;
    }

    if (ids && Array.isArray(ids) && ids.length > 0) {
      const idList = ids.map(Number).filter((n: number) => !isNaN(n));
      if (idList.length > 0) {
        req.input('nguoiCapNhat', sql.NVarChar, nguoiThucHien);
        await req.query(`
          UPDATE [checker-namthang].[dbo].[danhSachXeKhongChecker]
          SET isActive = 0, ngayCapNhat = GETDATE(), nguoiCapNhat = @nguoiCapNhat
          WHERE id IN (${idList.join(',')}) ${companyGuard}
        `);
      }
      invalidateShiftWorksCache();
      return NextResponse.json({ success: true, message: `Đã xóa ${idList.length} xe khỏi danh sách KHÔNG CHECKER!` });
    }

    if (id) {
      req.input('id', sql.Int, id);
      req.input('nguoiCapNhat', sql.NVarChar, nguoiThucHien);
      await req.query(`
        UPDATE [checker-namthang].[dbo].[danhSachXeKhongChecker]
        SET isActive = 0, ngayCapNhat = GETDATE(), nguoiCapNhat = @nguoiCapNhat
        WHERE id = @id ${companyGuard}
      `);
      invalidateShiftWorksCache();
      return NextResponse.json({ success: true, message: 'Đã xóa xe khỏi danh sách KHÔNG CHECKER!' });
    }

    if (bienKiemSoat) {
      req.input('bks', sql.NVarChar, bienKiemSoat.trim().toUpperCase());
      req.input('nguoiCapNhat', sql.NVarChar, nguoiThucHien);
      let shFilter = '';
      if (soHieu) {
        req.input('soHieu', sql.NVarChar, String(soHieu).trim().toUpperCase());
        shFilter = 'AND soHieu = @soHieu';
      }
      await req.query(`
        UPDATE [checker-namthang].[dbo].[danhSachXeKhongChecker]
        SET isActive = 0, ngayCapNhat = GETDATE(), nguoiCapNhat = @nguoiCapNhat
        WHERE bienKiemSoat = @bks ${shFilter} ${companyGuard}
      `);
      invalidateShiftWorksCache();
      return NextResponse.json({ success: true, message: 'Đã xóa xe khỏi danh sách KHÔNG CHECKER!' });
    }

    return NextResponse.json(
      { success: false, error: 'Vui lòng cung cấp ID hoặc Biển kiểm soát cần xóa!' },
      { status: 400 }
    );
  } catch (error: any) {
    console.error('Error in DELETE /api/checker/xe-khong-checker:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Lỗi khi xóa xe khỏi danh sách không checker' },
      { status: 500 }
    );
  }
}
