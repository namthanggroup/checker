import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import {
  normalizeDriverCode,
  stripDriverCodeB,
} from '@/lib/driverCodeNormalizer';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    await getAuthenticatedUser(request);
    const { searchParams } = new URL(request.url);
    const search = (searchParams.get('search') || '').trim();
    const khuVuc = (searchParams.get('khuVuc') || '').trim();
    const tenBaiXe = (searchParams.get('tenBaiXe') || '').trim();

    const pool = await getDbPool();
    const req = pool.request();

    const conditions: string[] = ['isActive = 1'];

    if (search) {
      const cleanSearch = search.replace(/[-.\s]/g, '');
      const normSearch = normalizeDriverCode(cleanSearch);
      conditions.push(`(
        maTaiXe LIKE @search 
        OR REPLACE(REPLACE(REPLACE(maTaiXe, '-', ''), '.', ''), ' ', '') LIKE @cleanSearch
        OR (@normSearch <> '' AND maTaiXe LIKE @normSearch)
        OR hoTenTaiXe LIKE @search 
        OR sdtTaiXe LIKE @search 
        OR tenBaiXe LIKE @search
        OR ghiChu LIKE @search
      )`);
      req.input('search', sql.NVarChar, `%${search}%`);
      req.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
      req.input('normSearch', sql.NVarChar, normSearch ? `%${normSearch}%` : '');
    }

    if (khuVuc && khuVuc !== 'ALL') {
      conditions.push('khuVuc LIKE @khuVuc');
      req.input('khuVuc', sql.NVarChar, `%${khuVuc}%`);
    }

    if (tenBaiXe && tenBaiXe !== 'ALL') {
      conditions.push('tenBaiXe = @tenBaiXe');
      req.input('tenBaiXe', sql.NVarChar, tenBaiXe);
    }

    const whereClause = conditions.join(' AND ');

    const query = `
      SELECT 
        id,
        maTaiXe,
        hoTenTaiXe,
        sdtTaiXe,
        baiXeId,
        tenBaiXe,
        maBaiXe,
        khuVuc,
        congTyId,
        tenCongTy,
        ghiChu,
        isActive,
        ngayTao,
        nguoiTao,
        ngayCapNhat,
        nguoiCapNhat
      FROM [checker-namthang].[dbo].[phanCongBaiXeTaiXe]
      WHERE ${whereClause}
      ORDER BY maTaiXe ASC, hoTenTaiXe ASC
    `;

    const res = await req.query(query);
    const data = res.recordset || [];

    // Thống kê theo Bãi xe (giữ nguyên toàn bộ danh sách tab bãi xe kể cả khi đang lọc 1 bãi cụ thể)
    const statsMap: Record<string, { tenBaiXe: string; count: number; khuVuc: string }> = {};
    try {
      const statsReq = pool.request();
      let statsWhere = 'isActive = 1';
      if (khuVuc && khuVuc !== 'ALL') {
        statsWhere += ' AND khuVuc LIKE @khuVuc';
        statsReq.input('khuVuc', sql.NVarChar, `%${khuVuc}%`);
      }
      const statsRes = await statsReq.query(`
        SELECT LTRIM(RTRIM(ISNULL(tenBaiXe, N'Chưa xác định'))) AS tenBaiXe,
               MAX(ISNULL(khuVuc, '')) AS khuVuc,
               COUNT(*) AS cnt
        FROM [checker-namthang].[dbo].[phanCongBaiXeTaiXe] WITH (NOLOCK)
        WHERE ${statsWhere}
        GROUP BY LTRIM(RTRIM(ISNULL(tenBaiXe, N'Chưa xác định')))
        ORDER BY tenBaiXe ASC
      `);
      for (const stRow of statsRes.recordset || []) {
        const bName = (stRow.tenBaiXe || 'Chưa xác định').trim();
        statsMap[bName] = {
          tenBaiXe: bName,
          count: Number(stRow.cnt || 0),
          khuVuc: stRow.khuVuc || '',
        };
      }
    } catch {
      data.forEach((r: any) => {
        const bName = (r.tenBaiXe || 'Chưa xác định').trim();
        if (!statsMap[bName]) {
          statsMap[bName] = { tenBaiXe: bName, count: 0, khuVuc: r.khuVuc || '' };
        }
        statsMap[bName].count += 1;
      });
    }

    // Lấy danh sách gợi ý bãi xe từ hệ thống (DB baiXe + phân công)
    let bOptions: { tenBaiXe: string; khuVuc?: string }[] = [
      { tenBaiXe: 'Kiên Giang Rạch Giá', khuVuc: 'Kiên Giang' },
      { tenBaiXe: 'Kiên Giang Hà Tiên', khuVuc: 'Kiên Giang' },
      { tenBaiXe: '67Ha', khuVuc: 'Phú Quốc' },
      { tenBaiXe: 'Phương Vy', khuVuc: 'Phú Quốc' },
      { tenBaiXe: 'Trung Hậu', khuVuc: 'Phú Quốc' },
      { tenBaiXe: 'Năm Căn', khuVuc: 'Cà Mau' },
      { tenBaiXe: 'Sông Đốc', khuVuc: 'Cà Mau' },
    ];
    try {
      const bRes = await pool.request().query(`
        SELECT DISTINCT tenBaiXe, khuVuc FROM [checker-namthang].[dbo].[baiXe] WHERE trangThai = 'ACTIVE'
        UNION
        SELECT DISTINCT tenBaiXe, khuVuc FROM [checker-namthang].[dbo].[phanCongBaiXeTaiXe] WHERE isActive = 1
      `);
      const dbOptions = (bRes.recordset || []).map((row: any) => ({
        tenBaiXe: (row.tenBaiXe || '').trim(),
        khuVuc: (row.khuVuc || '').trim(),
      })).filter((x: any) => Boolean(x.tenBaiXe));
      
      const seen = new Set(bOptions.map(b => b.tenBaiXe.toLowerCase()));
      for (const opt of dbOptions) {
        if (!seen.has(opt.tenBaiXe.toLowerCase())) {
          seen.add(opt.tenBaiXe.toLowerCase());
          bOptions.push(opt);
        }
      }
    } catch {}

    // Lấy danh sách nhân viên để gợi ý chọn theo Mã nhân viên -> Tên nhân viên
    let nvOptions: { maTaiXe: string; hoTenTaiXe: string }[] = [];
    try {
      const nvRes = await pool.request().query(`
        SELECT TOP 3000 maTaiXe, hoTenTaiXe
        FROM (
          SELECT DISTINCT 
            maNhanVien AS maTaiXe, 
            hoTen AS hoTenTaiXe
          FROM [nhansu-namthang].[dbo].[nhanVien]
          WHERE maNhanVien IS NOT NULL AND maNhanVien <> ''
            AND (khoiNhanSu IS NULL OR khoiNhanSu <> N'VĂN PHÒNG')
          UNION
          SELECT DISTINCT 
            maTaiXe, 
            hoTenTaiXe
          FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa]
          WHERE maTaiXe IS NOT NULL AND maTaiXe <> ''
        ) t
        ORDER BY maTaiXe ASC
      `);
      const nvSeen = new Map<string, string>();
      for (const row of nvRes.recordset || []) {
        const normMa = normalizeDriverCode(row.maTaiXe);
        const ten = (row.hoTenTaiXe || '').trim().toUpperCase();
        if (normMa && !nvSeen.has(normMa)) {
          nvSeen.set(normMa, ten);
        }
      }
      nvOptions = Array.from(nvSeen.entries()).map(([maTaiXe, hoTenTaiXe]) => ({
        maTaiXe,
        hoTenTaiXe,
      }));
    } catch {}

    return NextResponse.json({
      success: true,
      total: data.length,
      data,
      statsByBaiXe: Object.values(statsMap),
      danhSachBaiXeOptions: bOptions,
      danhSachNhanVienOptions: nvOptions,
    });
  } catch (error: any) {
    console.error('Error in GET /api/checker/tai-xe-bai-xe:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Lỗi khi lấy danh sách phân công bãi xe tài xế' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();

    const {
      maTaiXe,
      hoTenTaiXe,
      sdtTaiXe,
      tenBaiXe,
      maBaiXe,
      baiXeId,
      khuVuc,
      congTyId,
      tenCongTy,
      ghiChu,
    } = body;

    if (!tenBaiXe || !tenBaiXe.trim()) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng chọn hoặc nhập Tên bãi xe (Ví dụ: Năm Căn, Sông Đốc, Bãi xe Cà Mau...)' },
        { status: 400 }
      );
    }

    if (!maTaiXe || typeof maTaiXe !== 'string' || !maTaiXe.trim()) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng nhập ít nhất một Mã nhân viên / Mã tài xế' },
        { status: 400 }
      );
    }

    // Tách danh sách mã tài xế (hỗ trợ dán nhiều mã cách nhau bằng dấu phẩy, chấm phẩy, xuống dòng, tab)
    const rawList = maTaiXe
      .split(/[\n,;\t]+/)
      .map((s: string) => s.trim())
      .filter((s: string) => s.length > 0);

    // Loại bỏ trùng lặp trong input
    const uniqueCodes = Array.from(new Set(rawList));

    if (uniqueCodes.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Không tìm thấy mã nhân viên hợp lệ nào trong danh sách' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    const userName = auth?.user?.hoTen || auth?.user?.tenDangNhap || 'Admin';
    const cleanTenBaiXe = tenBaiXe.trim();

    let countSaved = 0;

    for (const code of uniqueCodes) {
      const cleanCode = normalizeDriverCode(code.replace(/\s+/g, ''));
      const legacyCode = stripDriverCodeB(cleanCode);
      let finalHoTen = (uniqueCodes.length === 1 && hoTenTaiXe) ? hoTenTaiXe.trim().toUpperCase() : null;
      let finalSdt = (uniqueCodes.length === 1 && sdtTaiXe) ? sdtTaiXe.trim() : null;

      // Tra cứu họ tên, SĐT từ DB nhân sự nếu chưa có
      if (!finalHoTen) {
        try {
          const findReq = pool.request();
          findReq.input('c', sql.NVarChar, cleanCode);
          findReq.input('cLegacy', sql.NVarChar, legacyCode || cleanCode);
          const findRes = await findReq.query(`
            SELECT TOP 1 hoTen, soDienThoai
            FROM [nhansu-namthang].[dbo].[nhanVien]
            WHERE (khoiNhanSu IS NULL OR khoiNhanSu <> N'VĂN PHÒNG')
              AND (maNhanVien IN (@c, @cLegacy) OR REPLACE(maNhanVien, ' ', '') IN (@c, @cLegacy))
          `);
          if (findRes.recordset && findRes.recordset.length > 0) {
            finalHoTen = findRes.recordset[0].hoTen || null;
            finalSdt = finalSdt || findRes.recordset[0].soDienThoai || null;
          } else {
            // Tra cứu từ danh sách lên ca
            const lenCaRes = await findReq.query(`
              SELECT TOP 1 hoTenTaiXe, sdtTaiXe
              FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa]
              WHERE maTaiXe = @c
            `);
            if (lenCaRes.recordset && lenCaRes.recordset.length > 0) {
              finalHoTen = lenCaRes.recordset[0].hoTenTaiXe || null;
              finalSdt = finalSdt || lenCaRes.recordset[0].sdtTaiXe || null;
            }
          }
        } catch {}
      }

      // Upsert vào [phanCongBaiXeTaiXe]
      const upReq = pool.request();
      upReq.input('maTaiXe', sql.NVarChar, cleanCode);
      upReq.input('hoTenTaiXe', sql.NVarChar, (finalHoTen || cleanCode).toUpperCase());
      upReq.input('sdtTaiXe', sql.NVarChar, finalSdt || null);
      upReq.input('tenBaiXe', sql.NVarChar, cleanTenBaiXe);
      upReq.input('maBaiXe', sql.NVarChar, maBaiXe?.trim() || null);
      upReq.input('baiXeId', sql.Int, baiXeId ? Number(baiXeId) : null);
      upReq.input('khuVuc', sql.NVarChar, khuVuc?.trim() || null);
      upReq.input('congTyId', sql.Int, congTyId ? Number(congTyId) : null);
      upReq.input('tenCongTy', sql.NVarChar, tenCongTy?.trim() || null);
      upReq.input('ghiChu', sql.NVarChar, ghiChu?.trim() || null);
      upReq.input('user', sql.NVarChar, userName);

      await upReq.query(`
        IF EXISTS (SELECT 1 FROM [checker-namthang].[dbo].[phanCongBaiXeTaiXe] WHERE maTaiXe = @maTaiXe)
        BEGIN
          UPDATE [checker-namthang].[dbo].[phanCongBaiXeTaiXe]
          SET 
            hoTenTaiXe = COALESCE(@hoTenTaiXe, hoTenTaiXe),
            sdtTaiXe = COALESCE(@sdtTaiXe, sdtTaiXe),
            tenBaiXe = @tenBaiXe,
            maBaiXe = @maBaiXe,
            baiXeId = @baiXeId,
            khuVuc = COALESCE(@khuVuc, khuVuc),
            congTyId = COALESCE(@congTyId, congTyId),
            tenCongTy = COALESCE(@tenCongTy, tenCongTy),
            ghiChu = COALESCE(@ghiChu, ghiChu),
            isActive = 1,
            ngayCapNhat = GETDATE(),
            nguoiCapNhat = @user
          WHERE maTaiXe = @maTaiXe;
        END
        ELSE
        BEGIN
          INSERT INTO [checker-namthang].[dbo].[phanCongBaiXeTaiXe] (
            maTaiXe, hoTenTaiXe, sdtTaiXe, tenBaiXe, maBaiXe, baiXeId,
            khuVuc, congTyId, tenCongTy, ghiChu, isActive, ngayTao, nguoiTao
          ) VALUES (
            @maTaiXe, @hoTenTaiXe, @sdtTaiXe, @tenBaiXe, @maBaiXe, @baiXeId,
            @khuVuc, @congTyId, @tenCongTy, @ghiChu, 1, GETDATE(), @user
          );
        END
      `);

      countSaved++;
    }

    invalidateCheckerCache();
    return NextResponse.json({
      success: true,
      message: `Đã khai báo thành công ${countSaved} tài xế hoạt động tại bãi xe "${cleanTenBaiXe}"!`,
      countSaved,
      tenBaiXe: cleanTenBaiXe,
    });
  } catch (error: any) {
    console.error('Error in POST /api/checker/tai-xe-bai-xe:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Lỗi khi lưu phân công bãi xe tài xế' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const { id, ids, maTaiXe } = body;

    const pool = await getDbPool();
    const userName = auth?.user?.hoTen || auth?.user?.tenDangNhap || 'Admin';

    if (ids && Array.isArray(ids) && ids.length > 0) {
      const sanitizedIds = ids.map(Number).filter((n) => !isNaN(n));
      if (sanitizedIds.length > 0) {
        const req = pool.request();
        req.input('user', sql.NVarChar, userName);
        await req.query(`
          UPDATE [checker-namthang].[dbo].[phanCongBaiXeTaiXe]
          SET isActive = 0, ngayCapNhat = GETDATE(), nguoiCapNhat = @user
          WHERE id IN (${sanitizedIds.join(',')})
        `);
      }
      invalidateCheckerCache();
      return NextResponse.json({
        success: true,
        message: `Đã xóa phân công cho ${sanitizedIds.length} tài xế!`,
      });
    }

    if (id) {
      const req = pool.request();
      req.input('id', sql.Int, Number(id));
      req.input('user', sql.NVarChar, userName);
      await req.query(`
        UPDATE [checker-namthang].[dbo].[phanCongBaiXeTaiXe]
        SET isActive = 0, ngayCapNhat = GETDATE(), nguoiCapNhat = @user
        WHERE id = @id
      `);
      invalidateCheckerCache();
      return NextResponse.json({
        success: true,
        message: 'Đã xóa phân công bãi xe cho tài xế!',
      });
    }

    if (maTaiXe) {
      const req = pool.request();
      const normMa = normalizeDriverCode(maTaiXe);
      req.input('maTaiXe', sql.NVarChar, normMa);
      req.input('rawMaTaiXe', sql.NVarChar, String(maTaiXe).trim().toUpperCase());
      req.input('user', sql.NVarChar, userName);
      await req.query(`
        UPDATE [checker-namthang].[dbo].[phanCongBaiXeTaiXe]
        SET isActive = 0, ngayCapNhat = GETDATE(), nguoiCapNhat = @user
        WHERE maTaiXe IN (@maTaiXe, @rawMaTaiXe)
      `);
      invalidateCheckerCache();
      return NextResponse.json({
        success: true,
        message: `Đã xóa phân công bãi xe cho tài xế ${normMa}!`,
      });
    }

    return NextResponse.json(
      { success: false, error: 'Thiếu ID hoặc Mã tài xế cần xóa' },
      { status: 400 }
    );
  } catch (error: any) {
    console.error('Error in DELETE /api/checker/tai-xe-bai-xe:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Lỗi khi xóa phân công bãi xe tài xế' },
      { status: 500 }
    );
  }
}
