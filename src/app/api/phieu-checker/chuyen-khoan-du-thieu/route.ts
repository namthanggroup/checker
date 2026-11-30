import { NextRequest, NextResponse } from 'next/server';
import sql from 'mssql';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import {
  ensureChuyenKhoanDuThieuTable,
  getChuyenKhoanDuThieuRows,
  normalizeCaDoiSoatKey,
  normalizeDriverDisplay,
  extractMaNhanVienFromText,
  inferCongTyIdFromPrefix,
  isEntryMatchingKhuVuc,
  parseQuickAdjustmentLine,
} from '@/lib/chuyenKhoanDuThieuService';

export const dynamic = 'force-dynamic';

async function resolveAuthInfo(pool: sql.ConnectionPool, request: NextRequest, bodyCongTyId?: unknown) {
  let auth = await getAuthenticatedUser(request);
  const clientUserId =
    request.headers.get('x-user-id') ||
    new URL(request.url).searchParams.get('userId');

  if (!auth && clientUserId) {
    const uid = parseInt(clientUserId, 10);
    if (Number.isFinite(uid) && uid > 0) {
      try {
        const uRes = await pool.request().input('uid', sql.Int, uid).query(`
          SELECT tk.*, c.tenCongTy, c.maCongTy
          FROM [checker-namthang].[dbo].[taiKhoan] tk WITH (NOLOCK)
          LEFT JOIN [checker-namthang].[dbo].[congTy] c WITH (NOLOCK) ON tk.congTyId = c.id
          WHERE tk.id = @uid AND tk.trangThai = 'ACTIVE'
        `);
        if (uRes.recordset.length > 0) {
          const u = uRes.recordset[0];
          auth = {
            user: u,
            isAdmin: u.vaiTro === 'ADMIN',
            isCompanyManager: u.vaiTro === 'QUAN_LY_CONG_TY',
            isYardStaff: u.vaiTro === 'NHAN_VIEN_BAI_XE',
            congTyId: u.congTyId,
            allowedKhuVucs: null,
            allowedBaiXeIds: null,
          };
        }
      } catch {}
    }
  }

  const nguoiTao = auth?.user?.hoTen || auth?.user?.tenDangNhap || 'User';
  const effectiveCongTyId =
    auth && !auth.isAdmin && auth.congTyId
      ? Number(auth.congTyId)
      : bodyCongTyId != null && bodyCongTyId !== ''
      ? Number(bodyCongTyId)
      : auth?.congTyId ?? null;

  return { auth, nguoiTao, effectiveCongTyId };
}

async function upsertSingleItem(
  pool: sql.ConnectionPool,
  params: {
    id?: number | null;
    caDoiSoat: string;
    soHieuXe?: string | null;
    hoTenMaNhanVien: string;
    soTien: number;
    ghiChu?: string | null;
    congTyId?: number | null;
    enforceCongTyId?: number | null;
    khuVuc?: string | null;
    nguoiTao: string;
  }
) {
  const normCa = normalizeCaDoiSoatKey(params.caDoiSoat);
  const cleanDriver = normalizeDriverDisplay(params.hoTenMaNhanVien);
  const maNV = extractMaNhanVienFromText(cleanDriver);
  const cleanCar = String(params.soHieuXe || '').trim().toUpperCase();
  const cleanNote = String(params.ghiChu || '').trim();
  const amount = Math.round(Number(params.soTien) || 0);
  const prefixCty =
    inferCongTyIdFromPrefix(cleanCar) ??
    inferCongTyIdFromPrefix(maNV) ??
    null;

  if (params.enforceCongTyId && prefixCty && Number(prefixCty) !== Number(params.enforceCongTyId)) {
    throw new Error(`Lái xe "${cleanDriver}" thuộc công ty khác, bạn chỉ được thao tác dữ liệu của công ty mình.`);
  }

  const inferredCty = params.enforceCongTyId ?? prefixCty ?? params.congTyId ?? null;
  const cleanKhuVuc = String(params.khuVuc || '').trim();

  if (!normCa || !cleanDriver || amount === 0) {
    return false;
  }

  if (params.id && Number(params.id) > 0) {
    if (params.enforceCongTyId) {
      const ownChk = await pool
        .request()
        .input('id', sql.Int, Number(params.id))
        .query(`SELECT congTyId, soHieuXe, maNhanVien FROM [checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu] WHERE id = @id`);
      const row = ownChk.recordset[0];
      if (!row) return false;
      const rowCty = row.congTyId ?? inferCongTyIdFromPrefix(row.soHieuXe) ?? inferCongTyIdFromPrefix(row.maNhanVien);
      if (rowCty && Number(rowCty) !== Number(params.enforceCongTyId)) {
        throw new Error('Bạn không có quyền sửa bản ghi của công ty khác.');
      }
    }
    await pool
      .request()
      .input('id', sql.Int, Number(params.id))
      .input('caDoiSoat', sql.VarChar(20), normCa)
      .input('soHieuXe', sql.NVarChar(50), cleanCar || null)
      .input('hoTenMaNhanVien', sql.NVarChar(255), cleanDriver)
      .input('maNhanVien', sql.NVarChar(50), maNV || null)
      .input('soTien', sql.Decimal(18, 2), amount)
      .input('ghiChu', sql.NVarChar(500), cleanNote || null)
      .input('congTyId', sql.Int, inferredCty)
      .input('khuVuc', sql.NVarChar(100), cleanKhuVuc || null)
      .input('nguoiTao', sql.NVarChar(100), params.nguoiTao)
      .query(`
        UPDATE [checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu]
        SET
          caDoiSoat = @caDoiSoat,
          soHieuXe = @soHieuXe,
          hoTenMaNhanVien = @hoTenMaNhanVien,
          maNhanVien = @maNhanVien,
          soTien = @soTien,
          ghiChu = @ghiChu,
          congTyId = COALESCE(@congTyId, congTyId),
          khuVuc = COALESCE(@khuVuc, khuVuc),
          nguoiTao = @nguoiTao,
          ngayCapNhat = GETDATE()
        WHERE id = @id
      `);
    return true;
  }

  // Upsert theo (caDoiSoat + maNhanVien) hoặc (caDoiSoat + hoTenMaNhanVien) để tránh cộng dồn trùng lặp khi nhập lại cùng 1 lái xe
  const existingRes = await pool
    .request()
    .input('caDoiSoat', sql.VarChar(20), normCa)
    .input('maNhanVien', sql.NVarChar(50), maNV || '')
    .input('hoTenMaNhanVien', sql.NVarChar(255), cleanDriver)
    .query(`
      SELECT TOP 1 id
      FROM [checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu]
      WHERE caDoiSoat = @caDoiSoat
        AND (
          (@maNhanVien <> '' AND UPPER(ISNULL(maNhanVien, '')) = @maNhanVien)
          OR UPPER(LTRIM(RTRIM(ISNULL(hoTenMaNhanVien, '')))) = @hoTenMaNhanVien
        )
      ORDER BY id DESC
    `);

  if (existingRes.recordset.length > 0) {
    const existingId = Number(existingRes.recordset[0].id);
    await pool
      .request()
      .input('id', sql.Int, existingId)
      .input('soHieuXe', sql.NVarChar(50), cleanCar || null)
      .input('hoTenMaNhanVien', sql.NVarChar(255), cleanDriver)
      .input('maNhanVien', sql.NVarChar(50), maNV || null)
      .input('soTien', sql.Decimal(18, 2), amount)
      .input('ghiChu', sql.NVarChar(500), cleanNote || null)
      .input('congTyId', sql.Int, inferredCty)
      .input('khuVuc', sql.NVarChar(100), cleanKhuVuc || null)
      .input('nguoiTao', sql.NVarChar(100), params.nguoiTao)
      .query(`
        UPDATE [checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu]
        SET
          soHieuXe = COALESCE(@soHieuXe, soHieuXe),
          hoTenMaNhanVien = @hoTenMaNhanVien,
          maNhanVien = COALESCE(@maNhanVien, maNhanVien),
          soTien = @soTien,
          ghiChu = @ghiChu,
          congTyId = COALESCE(@congTyId, congTyId),
          khuVuc = COALESCE(@khuVuc, khuVuc),
          nguoiTao = @nguoiTao,
          ngayCapNhat = GETDATE()
        WHERE id = @id
      `);
    return true;
  }

  await pool
    .request()
    .input('caDoiSoat', sql.VarChar(20), normCa)
    .input('soHieuXe', sql.NVarChar(50), cleanCar || null)
    .input('hoTenMaNhanVien', sql.NVarChar(255), cleanDriver)
    .input('maNhanVien', sql.NVarChar(50), maNV || null)
    .input('soTien', sql.Decimal(18, 2), amount)
    .input('ghiChu', sql.NVarChar(500), cleanNote || null)
    .input('congTyId', sql.Int, inferredCty)
    .input('khuVuc', sql.NVarChar(100), cleanKhuVuc || null)
    .input('nguoiTao', sql.NVarChar(100), params.nguoiTao)
    .query(`
      INSERT INTO [checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu] (
        caDoiSoat, soHieuXe, hoTenMaNhanVien, maNhanVien, soTien, ghiChu, congTyId, khuVuc, nguoiTao, ngayTao, ngayCapNhat
      )
      VALUES (
        @caDoiSoat, @soHieuXe, @hoTenMaNhanVien, @maNhanVien, @soTien, @ghiChu, @congTyId, @khuVuc, @nguoiTao, GETDATE(), GETDATE()
      )
    `);
  return true;
}

export async function GET(request: NextRequest) {
  try {
    const pool = await getDbPool();
    const { searchParams } = new URL(request.url);
    const caDoiSoat = normalizeCaDoiSoatKey(searchParams.get('caDoiSoat'));
    if (!caDoiSoat) {
      return NextResponse.json({ success: true, count: 0, data: [] });
    }

    const { auth, effectiveCongTyId } = await resolveAuthInfo(
      pool,
      request,
      searchParams.get('congTyId')
    );
    if (!auth && !request.headers.get('x-user-id') && !searchParams.get('userId')) {
      return NextResponse.json({ success: false, error: 'Phiên đăng nhập không hợp lệ' }, { status: 401 });
    }

    if (auth && !auth.isAdmin && !effectiveCongTyId) {
      return NextResponse.json({ success: true, caDoiSoat, count: 0, data: [] });
    }

    const khuVuc = String(searchParams.get('khuVuc') || 'ALL').trim();
    const rawRows = await getChuyenKhoanDuThieuRows(pool, caDoiSoat);
    const filtered = rawRows.filter((ck) => {
      if (effectiveCongTyId) {
        const rowCty =
          ck.congTyId ??
          inferCongTyIdFromPrefix(ck.soHieuXe) ??
          inferCongTyIdFromPrefix(ck.maNhanVien);
        if (!rowCty || Number(rowCty) !== Number(effectiveCongTyId)) {
          return false;
        }
      }
      return isEntryMatchingKhuVuc(ck, khuVuc);
    });

    return NextResponse.json({
      success: true,
      caDoiSoat,
      count: filtered.length,
      data: filtered,
    });
  } catch (error: any) {
    console.error('GET /api/phieu-checker/chuyen-khoan-du-thieu error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi tải Chuyển khoản dư - thiếu' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const pool = await getDbPool();
    await ensureChuyenKhoanDuThieuTable(pool);

    const body = await request.json();
    const { auth, nguoiTao, effectiveCongTyId } = await resolveAuthInfo(pool, request, body?.congTyId);
    if (!auth && !request.headers.get('x-user-id')) {
      return NextResponse.json(
        { success: false, error: 'Phiên đăng nhập không hợp lệ' },
        { status: 401 }
      );
    }

    const caDoiSoat = normalizeCaDoiSoatKey(body?.caDoiSoat);
    if (!caDoiSoat) {
      return NextResponse.json(
        { success: false, error: 'Thiếu thông tin Ca KD Đối Soát' },
        { status: 400 }
      );
    }

    // Chế độ dán nhanh nhiều dòng (bulk)
    if (body?.action === 'bulk') {
      let rawItems: Array<{
        soHieuXe?: string;
        hoTenMaNhanVien: string;
        soTien: number;
        ghiChu?: string;
      }> = [];

      if (Array.isArray(body.items)) {
        rawItems = body.items;
      } else if (typeof body.rawText === 'string') {
        const lines = body.rawText
          .split(/\r?\n/)
          .map((l: string) => l.trim())
          .filter(Boolean);
        for (const line of lines) {
          const parsed = parseQuickAdjustmentLine(line);
          if (parsed && parsed.soTien !== 0) {
            rawItems.push(parsed);
          }
        }
      }

      if (rawItems.length === 0) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Không đọc được dòng hợp lệ. Định dạng mẫu: HUỲNH VĂN HIẾU - RG3410 (-10.000) hoặc HUỲNH VĂN HIẾU - RG3410 -10.000',
          },
          { status: 400 }
        );
      }

      // Gộp các dòng trùng cùng 1 lái xe trong cùng 1 lần dán
      const mergedMap = new Map<
        string,
        { soHieuXe?: string; hoTenMaNhanVien: string; soTien: number; ghiChu: string }
      >();
      for (const item of rawItems) {
        const cleanDriver = normalizeDriverDisplay(item.hoTenMaNhanVien);
        const maNV = extractMaNhanVienFromText(cleanDriver);
        const key = maNV || cleanDriver;
        if (!key) continue;
        const prev = mergedMap.get(key);
        if (prev) {
          prev.soTien += Math.round(Number(item.soTien) || 0);
          if (item.ghiChu && !prev.ghiChu.includes(item.ghiChu)) {
            prev.ghiChu = [prev.ghiChu, item.ghiChu].filter(Boolean).join('; ');
          }
          if (!prev.soHieuXe && item.soHieuXe) prev.soHieuXe = item.soHieuXe;
        } else {
          mergedMap.set(key, {
            soHieuXe: item.soHieuXe,
            hoTenMaNhanVien: cleanDriver,
            soTien: Math.round(Number(item.soTien) || 0),
            ghiChu: String(item.ghiChu || '').trim(),
          });
        }
      }

      const enforceCongTyId = auth && !auth.isAdmin ? (effectiveCongTyId ?? null) : null;
      let savedCount = 0;
      for (const entry of mergedMap.values()) {
        if (entry.soTien === 0) continue;
        const ok = await upsertSingleItem(pool, {
          caDoiSoat,
          soHieuXe: entry.soHieuXe,
          hoTenMaNhanVien: entry.hoTenMaNhanVien,
          soTien: entry.soTien,
          ghiChu: entry.ghiChu,
          congTyId: effectiveCongTyId,
          enforceCongTyId,
          khuVuc: body?.khuVuc && body.khuVuc !== 'ALL' ? body.khuVuc : null,
          nguoiTao,
        });
        if (ok) savedCount += 1;
      }

      invalidateShiftWorksCache(caDoiSoat);

      return NextResponse.json({
        success: true,
        savedCount,
        message: `Đã lưu ${savedCount} dòng Chuyển khoản dư - thiếu cho ca ${caDoiSoat}`,
      });
    }

    // Chế độ nhập / sửa 1 dòng
    let hoTenMaNhanVien = String(body?.hoTenMaNhanVien || '').trim();
    let soTien = Math.round(Number(body?.soTien) || 0);
    let ghiChu = String(body?.ghiChu || '').trim();
    let soHieuXe = String(body?.soHieuXe || '').trim();

    // Hỗ trợ nếu user gõ gộp cả tên + số tiền ngay trong ô Họ tên (VD: "HUỲNH VĂN HIẾU - RG3410 (-10.000)")
    if (soTien === 0 && hoTenMaNhanVien) {
      const quick = parseQuickAdjustmentLine(hoTenMaNhanVien);
      if (quick && quick.soTien !== 0) {
        hoTenMaNhanVien = quick.hoTenMaNhanVien;
        soTien = quick.soTien;
        if (!ghiChu && quick.ghiChu) ghiChu = quick.ghiChu;
        if (!soHieuXe && quick.soHieuXe) soHieuXe = quick.soHieuXe;
      }
    }

    if (!hoTenMaNhanVien) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng chọn hoặc nhập Họ tên - Mã nhân viên của lái xe' },
        { status: 400 }
      );
    }

    if (soTien === 0) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Vui lòng nhập số tiền khác 0 (Số âm ví dụ -10.000 nếu CK dư; Số dương ví dụ 10.000 nếu CK thiếu)',
        },
        { status: 400 }
      );
    }

    const enforceCongTyId = auth && !auth.isAdmin ? (effectiveCongTyId ?? null) : null;
    await upsertSingleItem(pool, {
      id: body?.id ? Number(body.id) : null,
      caDoiSoat,
      soHieuXe,
      hoTenMaNhanVien,
      soTien,
      ghiChu,
      congTyId: effectiveCongTyId,
      enforceCongTyId,
      khuVuc: body?.khuVuc && body.khuVuc !== 'ALL' ? body.khuVuc : null,
      nguoiTao,
    });

    invalidateShiftWorksCache(caDoiSoat);

    return NextResponse.json({
      success: true,
      message: 'Đã lưu điều chỉnh Chuyển khoản dư - thiếu thành công',
    });
  } catch (error: any) {
    console.error('POST /api/phieu-checker/chuyen-khoan-du-thieu error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi lưu Chuyển khoản dư - thiếu' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const pool = await getDbPool();
    await ensureChuyenKhoanDuThieuTable(pool);

    const { searchParams } = new URL(request.url);
    const { auth, effectiveCongTyId } = await resolveAuthInfo(
      pool,
      request,
      searchParams.get('congTyId')
    );
    if (!auth && !request.headers.get('x-user-id')) {
      return NextResponse.json(
        { success: false, error: 'Phiên đăng nhập không hợp lệ' },
        { status: 401 }
      );
    }

    const idParam = searchParams.get('id');
    const caDoiSoat = normalizeCaDoiSoatKey(searchParams.get('caDoiSoat'));
    const action = searchParams.get('action');

    if (action === 'clear-ca' && caDoiSoat) {
      const req = pool.request().input('caDoiSoat', sql.VarChar(20), caDoiSoat);
      if (auth && !auth.isAdmin) {
        if (!effectiveCongTyId) {
          return NextResponse.json({ success: false, error: 'Tài khoản chưa được phân công công ty' }, { status: 403 });
        }
        req.input('congTyId', sql.Int, effectiveCongTyId);
        await req.query(`
          DELETE FROM [checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu]
          WHERE caDoiSoat = @caDoiSoat AND congTyId = @congTyId
        `);
      } else {
        await req.query(`
          DELETE FROM [checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu]
          WHERE caDoiSoat = @caDoiSoat
        `);
      }
      invalidateShiftWorksCache(caDoiSoat);
      return NextResponse.json({
        success: true,
        message: `Đã xóa toàn bộ danh sách Chuyển khoản dư - thiếu của ca ${caDoiSoat}`,
      });
    }

    const id = parseInt(idParam || '0', 10);
    if (!Number.isFinite(id) || id <= 0) {
      return NextResponse.json(
        { success: false, error: 'ID bản ghi cần xóa không hợp lệ' },
        { status: 400 }
      );
    }

    const existing = await pool
      .request()
      .input('id', sql.Int, id)
      .query(`SELECT caDoiSoat, congTyId, soHieuXe, maNhanVien FROM [checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu] WHERE id = @id`);
    const existingRow = existing.recordset[0];
    if (auth && !auth.isAdmin && effectiveCongTyId && existingRow) {
      const rowCty =
        existingRow.congTyId ??
        inferCongTyIdFromPrefix(existingRow.soHieuXe) ??
        inferCongTyIdFromPrefix(existingRow.maNhanVien);
      if (rowCty && Number(rowCty) !== Number(effectiveCongTyId)) {
        return NextResponse.json(
          { success: false, error: 'Bạn không có quyền xóa bản ghi của công ty khác' },
          { status: 403 }
        );
      }
    }
    const targetCa = normalizeCaDoiSoatKey(existingRow?.caDoiSoat || caDoiSoat);

    await pool
      .request()
      .input('id', sql.Int, id)
      .query(`DELETE FROM [checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu] WHERE id = @id`);

    invalidateShiftWorksCache(targetCa || undefined);

    return NextResponse.json({
      success: true,
      message: 'Đã xóa bản ghi Chuyển khoản dư - thiếu',
    });
  } catch (error: any) {
    console.error('DELETE /api/phieu-checker/chuyen-khoan-du-thieu error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi xóa Chuyển khoản dư - thiếu' },
      { status: 500 }
    );
  }
}
