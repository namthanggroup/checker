import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';

let isSchemaEnsured = false;

async function ensureCongNoTables(pool: sql.ConnectionPool) {
  if (isSchemaEnsured) return;
  try {
    await pool.request().query(`
      IF NOT EXISTS (SELECT * FROM [data-checker].sys.tables WHERE name = 'congNoCongTyDoiTac')
      BEGIN
        CREATE TABLE [data-checker].[dbo].[congNoCongTyDoiTac] (
          id INT IDENTITY(1,1) PRIMARY KEY,
          tenCongTyDoiTac NVARCHAR(255) NOT NULL,
          tenKhachSan NVARCHAR(255) NULL,
          maSoThue NVARCHAR(100) NULL,
          diaChi NVARCHAR(500) NULL,
          phanTramChietKhau DECIMAL(10, 2) NOT NULL DEFAULT 0,
          phanTramThue DECIMAL(10, 2) NOT NULL DEFAULT 8,
          ghiChu NVARCHAR(500) NULL,
          shareToken VARCHAR(64) NULL,
          congTyId INT NULL,
          isActive BIT NOT NULL DEFAULT 1,
          ngayTao DATETIME NOT NULL DEFAULT GETDATE(),
          nguoiTao NVARCHAR(100) NULL
        );
      END

      IF NOT EXISTS (
        SELECT * FROM [data-checker].sys.columns 
        WHERE object_id = OBJECT_ID('[data-checker].[dbo].[congNoCongTyDoiTac]') AND name = 'shareToken'
      )
      BEGIN
        ALTER TABLE [data-checker].[dbo].[congNoCongTyDoiTac] ADD shareToken VARCHAR(64) NULL;
      END
    `);

    await pool.request().query(`
      UPDATE [data-checker].[dbo].[congNoCongTyDoiTac]
      SET shareToken = LOWER(REPLACE(CONVERT(VARCHAR(36), NEWID()), '-', ''))
      WHERE shareToken IS NULL OR LTRIM(RTRIM(shareToken)) = '';
    `);

    await pool.request().query(`

      IF NOT EXISTS (SELECT * FROM [data-checker].sys.tables WHERE name = 'congNoGiaHopDong')
      BEGIN
        CREATE TABLE [data-checker].[dbo].[congNoGiaHopDong] (
          id INT IDENTITY(1,1) PRIMARY KEY,
          congTyDoiTacId INT NOT NULL,
          diemDi NVARCHAR(255) NOT NULL,
          diemDen NVARCHAR(255) NOT NULL,
          gia4Cho DECIMAL(18, 2) NOT NULL DEFAULT 0,
          gia7Cho DECIMAL(18, 2) NOT NULL DEFAULT 0,
          isGiaTheoBienLai BIT NOT NULL DEFAULT 0,
          isHaiChieu BIT NOT NULL DEFAULT 0,
          ghiChu NVARCHAR(500) NULL,
          isActive BIT NOT NULL DEFAULT 1,
          ngayTao DATETIME NOT NULL DEFAULT GETDATE(),
          nguoiTao NVARCHAR(100) NULL
        );
        CREATE INDEX IX_congNoGiaHopDong_cty ON [data-checker].[dbo].[congNoGiaHopDong](congTyDoiTacId);
      END

      IF NOT EXISTS (
        SELECT * FROM [data-checker].sys.columns 
        WHERE object_id = OBJECT_ID('[data-checker].[dbo].[congNoGiaHopDong]') AND name = 'isHaiChieu'
      )
      BEGIN
        ALTER TABLE [data-checker].[dbo].[congNoGiaHopDong] ADD isHaiChieu BIT NOT NULL DEFAULT 0;
      END

      IF NOT EXISTS (SELECT * FROM [data-checker].sys.tables WHERE name = 'congNoTheDoiTac')
      BEGIN
        CREATE TABLE [data-checker].[dbo].[congNoTheDoiTac] (
          id INT IDENTITY(1,1) PRIMARY KEY,
          congTyDoiTacId INT NOT NULL,
          loaiThe VARCHAR(20) NOT NULL, -- 'QRCODE' | 'GIAY'
          maSoQr VARCHAR(20) NULL,      -- Cố định 4 số nếu là QRCODE
          tuSo INT NULL,                -- Dải từ số nếu là GIAY
          denSo INT NULL,               -- Dải đến số nếu là GIAY
          ghiChu NVARCHAR(500) NULL,
          isActive BIT NOT NULL DEFAULT 1,
          ngayTao DATETIME NOT NULL DEFAULT GETDATE(),
          nguoiTao NVARCHAR(100) NULL
        );
        CREATE INDEX IX_congNoTheDoiTac_cty ON [data-checker].[dbo].[congNoTheDoiTac](congTyDoiTacId);
      END

      IF NOT EXISTS (SELECT * FROM [data-checker].sys.tables WHERE name = 'congNoPhieuTraSau')
      BEGIN
        CREATE TABLE [data-checker].[dbo].[congNoPhieuTraSau] (
          id INT IDENTITY(1,1) PRIMARY KEY,
          ngay DATE NOT NULL,
          congTyDoiTacId INT NOT NULL,
          tenCongTyDoiTac NVARCHAR(255) NULL,
          tenKhachSan NVARCHAR(255) NULL,
          loaiThe VARCHAR(20) NOT NULL, -- 'QRCODE' | 'GIAY'
          maSoThe NVARCHAR(50) NOT NULL,
          diemDi NVARCHAR(255) NOT NULL,
          diemDen NVARCHAR(255) NOT NULL,
          coTrongHopDong BIT NOT NULL DEFAULT 0,
          giaHopDongId INT NULL,
          soHieuXe NVARCHAR(50) NOT NULL,
          bienKiemSoat NVARCHAR(50) NULL,
          soCho INT NOT NULL DEFAULT 4,
          soTienBienLai DECIMAL(18, 2) NOT NULL DEFAULT 0,
          giaHopDong DECIMAL(18, 2) NOT NULL DEFAULT 0,
          chenhLech DECIMAL(18, 2) NOT NULL DEFAULT 0,
          phanTramThue DECIMAL(10, 2) NOT NULL DEFAULT 0,
          giaChuaThue DECIMAL(18, 2) NOT NULL DEFAULT 0,
          phanTramChietKhau DECIMAL(10, 2) NOT NULL DEFAULT 0,
          soTienChietKhau DECIMAL(18, 2) NOT NULL DEFAULT 0,
          tongPhaiThu DECIMAL(18, 2) NOT NULL DEFAULT 0,
          ghiChu NVARCHAR(500) NULL,
          congTyId INT NULL,
          traTruocTraSauId INT NULL,
          ngayTao DATETIME NOT NULL DEFAULT GETDATE(),
          nguoiTao NVARCHAR(100) NULL
        );
        CREATE INDEX IX_congNoPhieuTraSau_ngay ON [data-checker].[dbo].[congNoPhieuTraSau](ngay);
        CREATE INDEX IX_congNoPhieuTraSau_cty ON [data-checker].[dbo].[congNoPhieuTraSau](congTyDoiTacId);
      END

      IF NOT EXISTS (
        SELECT * FROM [data-checker].sys.columns 
        WHERE object_id = OBJECT_ID('[data-checker].[dbo].[congNoPhieuTraSau]') AND name = 'traTruocTraSauId'
      )
      BEGIN
        ALTER TABLE [data-checker].[dbo].[congNoPhieuTraSau] ADD traTruocTraSauId INT NULL;
      END

      IF NOT EXISTS (
        SELECT * FROM [data-checker].sys.columns 
        WHERE object_id = OBJECT_ID('[data-checker].[dbo].[congNoPhieuTraSau]') AND name = 'phanLoaiCuoc'
      )
      BEGIN
        ALTER TABLE [data-checker].[dbo].[congNoPhieuTraSau] ADD phanLoaiCuoc NVARCHAR(50) NOT NULL DEFAULT N'Cuốc thường';
      END
    `);
    isSchemaEnsured = true;
  } catch (err) {
    console.error('Error ensuring CongNoTraSau tables:', err);
  }
}

function tinhToanCongNoItem(params: {
  soTienBienLai: number;
  giaHopDong: number;
  phanTramThue: number;
  phanTramChietKhau: number;
}) {
  const soTienBienLai = Number(params.soTienBienLai || 0);
  const giaHopDong = Number(params.giaHopDong || 0);
  const phanTramThue = Number(params.phanTramThue || 0);
  const phanTramChietKhau = Number(params.phanTramChietKhau || 0);

  const chenhLech = soTienBienLai - giaHopDong;

  // Giá chưa thuế = Giá hợp đồng / (1 + %Thuế/100)
  // Hỗ trợ cả trường hợp người dùng nhập 8 (tức 8% -> chia 1.08) hoặc nhập 1.08
  let heSoThue = 1;
  if (phanTramThue > 0) {
    heSoThue = phanTramThue > 1 && phanTramThue < 2 ? phanTramThue : 1 + phanTramThue / 100;
  }
  const giaChuaThue = heSoThue > 0 ? Math.round(giaHopDong / heSoThue) : giaHopDong;

  // Số tiền chiết khấu = Giá chưa thuế * (%Chiết khấu / 100)
  const soTienChietKhau = phanTramChietKhau > 0 ? Math.round((giaChuaThue * phanTramChietKhau) / 100) : 0;

  // Tổng phải thu = Giá hợp đồng - Số tiền chiết khấu
  const tongPhaiThu = giaHopDong - soTienChietKhau;

  return {
    soTienBienLai,
    giaHopDong,
    chenhLech,
    phanTramThue,
    giaChuaThue,
    phanTramChietKhau,
    soTienChietKhau,
    tongPhaiThu,
  };
}

export async function GET(request: NextRequest) {
  try {
    const pool = await getDbPool();
    await ensureCongNoTables(pool);

    const { searchParams } = new URL(request.url);
    const reqType = searchParams.get('type') || 'all';
    const tuNgay = searchParams.get('tuNgay') || '';
    const denNgay = searchParams.get('denNgay') || '';
    const congTyDoiTacId = searchParams.get('congTyId') || searchParams.get('congTyDoiTacId') || '';
    const loaiThe = searchParams.get('loaiThe') || '';
    const search = searchParams.get('search')?.trim() || '';

    if (reqType === 'catalog') {
      const [ctyRes, hdRes, theRes] = await Promise.all([
        pool.request().query(`
          SELECT *
          FROM [data-checker].[dbo].[congNoCongTyDoiTac] WITH (NOLOCK)
          WHERE isActive = 1
          ORDER BY tenCongTyDoiTac ASC, id DESC
        `),
        pool.request().query(`
          SELECT g.*, c.tenCongTyDoiTac, c.tenKhachSan
          FROM [data-checker].[dbo].[congNoGiaHopDong] g WITH (NOLOCK)
          LEFT JOIN [data-checker].[dbo].[congNoCongTyDoiTac] c WITH (NOLOCK) ON g.congTyDoiTacId = c.id
          WHERE g.isActive = 1 AND ISNULL(c.isActive, 1) = 1
          ORDER BY c.tenCongTyDoiTac ASC, g.diemDi ASC, g.diemDen ASC
        `),
        pool.request().query(`
          SELECT t.*, c.tenCongTyDoiTac, c.tenKhachSan
          FROM [data-checker].[dbo].[congNoTheDoiTac] t WITH (NOLOCK)
          LEFT JOIN [data-checker].[dbo].[congNoCongTyDoiTac] c WITH (NOLOCK) ON t.congTyDoiTacId = c.id
          WHERE t.isActive = 1 AND ISNULL(c.isActive, 1) = 1
          ORDER BY c.tenCongTyDoiTac ASC, t.loaiThe ASC, t.maSoQr ASC, t.tuSo ASC
        `),
      ]);
      return NextResponse.json({
        success: true,
        congTyList: ctyRes.recordset || [],
        giaHopDongList: hdRes.recordset || [],
        theDoiTacList: theRes.recordset || [],
      });
    }

    // 4. Danh sách phiếu công nợ trả sau theo bộ lọc
    const phieuReq = pool.request();
    const whereClauses: string[] = ['1=1'];

    if (tuNgay && /^\d{4}-\d{2}-\d{2}$/.test(tuNgay)) {
      phieuReq.input('tuNgay', sql.VarChar(20), tuNgay);
      whereClauses.push('p.ngay >= TRY_CAST(@tuNgay AS DATE)');
    }
    if (denNgay && /^\d{4}-\d{2}-\d{2}$/.test(denNgay)) {
      phieuReq.input('denNgay', sql.VarChar(20), denNgay);
      whereClauses.push('p.ngay <= TRY_CAST(@denNgay AS DATE)');
    }
    if (congTyDoiTacId && congTyDoiTacId !== 'ALL') {
      phieuReq.input('congTyDoiTacId', sql.Int, Number(congTyDoiTacId));
      whereClauses.push('p.congTyDoiTacId = @congTyDoiTacId');
    }
    if (loaiThe && loaiThe !== 'ALL') {
      phieuReq.input('loaiThe', sql.VarChar(20), loaiThe);
      whereClauses.push('p.loaiThe = @loaiThe');
    }
    if (search) {
      phieuReq.input('search', sql.NVarChar, `%${search}%`);
      whereClauses.push(`(
        p.maSoThe LIKE @search OR
        p.tenCongTyDoiTac LIKE @search OR
        p.tenKhachSan LIKE @search OR
        p.diemDi LIKE @search OR
        p.diemDen LIKE @search OR
        p.soHieuXe LIKE @search OR
        p.bienKiemSoat LIKE @search OR
        p.ghiChu LIKE @search
      )`);
    }

    const phieuRes = await phieuReq.query(`
      SELECT 
        p.*,
        CONVERT(VARCHAR(10), p.ngay, 23) AS ngayStr,
        COALESCE(c.tenCongTyDoiTac, p.tenCongTyDoiTac) AS tenCongTyDoiTacDisplay,
        COALESCE(c.tenKhachSan, p.tenKhachSan) AS tenKhachSanDisplay,
        c.maSoThue,
        c.diaChi,
        ISNULL(ptInfo.loaiXe, N'') AS loaiXe,
        COALESCE(
          NULLIF(LTRIM(RTRIM(p.phanLoaiCuoc)), ''),
          NULLIF(LTRIM(RTRIM(tt.phanLoaiCuoc)), ''),
          N'Cuốc thường'
        ) AS phanLoaiCuocDisplay
      FROM [data-checker].[dbo].[congNoPhieuTraSau] p WITH (NOLOCK)
      LEFT JOIN [data-checker].[dbo].[congNoCongTyDoiTac] c WITH (NOLOCK) ON p.congTyDoiTacId = c.id
      LEFT JOIN [checker-namthang].[dbo].[duLieuTraTruocTraSau] tt WITH (NOLOCK) ON p.traTruocTraSauId = tt.id
      OUTER APPLY (
        SELECT TOP 1 LTRIM(RTRIM(pt.loaiXe)) AS loaiXe
        FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
        WHERE (
            LTRIM(RTRIM(pt.soTai)) = LTRIM(RTRIM(p.soHieuXe))
            OR (
              p.bienKiemSoat IS NOT NULL AND LTRIM(RTRIM(p.bienKiemSoat)) <> ''
              AND REPLACE(REPLACE(REPLACE(ISNULL(pt.bienKiemSoat, ''), '-', ''), '.', ''), ' ', '') =
                  REPLACE(REPLACE(REPLACE(ISNULL(p.bienKiemSoat, ''), '-', ''), '.', ''), ' ', '')
            )
          )
          AND pt.loaiXe IS NOT NULL AND LTRIM(RTRIM(pt.loaiXe)) <> ''
        ORDER BY
          CASE WHEN LTRIM(RTRIM(pt.soTai)) = LTRIM(RTRIM(p.soHieuXe)) THEN 0 ELSE 1 END,
          CASE WHEN pt.ngayXoa IS NULL THEN 0 ELSE 1 END,
          pt.id DESC
      ) ptInfo
      WHERE ${whereClauses.join(' AND ')}
      ORDER BY p.ngay DESC, p.id DESC
    `);

    const formattedPhieuList = (phieuRes.recordset || []).map((r: any) => ({
      ...r,
      ngay: r.ngayStr || String(r.ngay || '').slice(0, 10),
      phanLoaiCuoc: r.phanLoaiCuocDisplay || r.phanLoaiCuoc || 'Cuốc thường',
    }));

    if (reqType === 'phieu') {
      return NextResponse.json({
        success: true,
        phieuCongNoList: formattedPhieuList,
      });
    }

    const [ctyRes, hdRes, theRes, ptRes] = await Promise.all([
      pool.request().query(`
        SELECT *
        FROM [data-checker].[dbo].[congNoCongTyDoiTac] WITH (NOLOCK)
        WHERE isActive = 1
        ORDER BY tenCongTyDoiTac ASC, id DESC
      `),
      pool.request().query(`
        SELECT g.*, c.tenCongTyDoiTac, c.tenKhachSan
        FROM [data-checker].[dbo].[congNoGiaHopDong] g WITH (NOLOCK)
        LEFT JOIN [data-checker].[dbo].[congNoCongTyDoiTac] c WITH (NOLOCK) ON g.congTyDoiTacId = c.id
        WHERE g.isActive = 1 AND ISNULL(c.isActive, 1) = 1
        ORDER BY c.tenCongTyDoiTac ASC, g.diemDi ASC, g.diemDen ASC
      `),
      pool.request().query(`
        SELECT t.*, c.tenCongTyDoiTac, c.tenKhachSan
        FROM [data-checker].[dbo].[congNoTheDoiTac] t WITH (NOLOCK)
        LEFT JOIN [data-checker].[dbo].[congNoCongTyDoiTac] c WITH (NOLOCK) ON t.congTyDoiTacId = c.id
        WHERE t.isActive = 1 AND ISNULL(c.isActive, 1) = 1
        ORDER BY c.tenCongTyDoiTac ASC, t.loaiThe ASC, t.maSoQr ASC, t.tuSo ASC
      `),
      pool.request().query(`
        SELECT DISTINCT 
          LTRIM(RTRIM(soTai)) AS soTai,
          LTRIM(RTRIM(soTai)) AS soHieuXe,
          LTRIM(RTRIM(bienKiemSoat)) AS bks,
          LTRIM(RTRIM(bienKiemSoat)) AS bienKiemSoat,
          CASE WHEN ISNULL(soCho, 4) >= 7 THEN 7 ELSE 4 END AS soCho,
          N'Nam Thắng' AS tenCongTy
        FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
        WHERE soTai IS NOT NULL AND LTRIM(RTRIM(soTai)) <> ''
        ORDER BY LTRIM(RTRIM(soTai)) ASC
      `).catch(() => ({ recordset: [] as any[] })),
    ]);

    return NextResponse.json({
      success: true,
      congTyList: ctyRes.recordset || [],
      giaHopDongList: hdRes.recordset || [],
      theDoiTacList: theRes.recordset || [],
      phieuCongNoList: formattedPhieuList,
      phuongTiens: ptRes.recordset || [],
    });
  } catch (error: any) {
    console.error('Error in GET /api/cong-no-tra-sau:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi tải dữ liệu công nợ trả sau' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const pool = await getDbPool();
    await ensureCongNoTables(pool);

    const body = await request.json();
    const { entity } = body;
    const nguoiTao = body.nguoiTao || auth?.user?.hoTen || auth?.user?.tenDangNhap || 'Admin';

    // =========================================================================
    // 1. KHAI BÁO CÔNG TY ĐỐI TÁC / KHÁCH SẠN
    // =========================================================================
    if (entity === 'cong-ty') {
      const {
        tenCongTyDoiTac,
        tenKhachSan,
        maSoThue,
        diaChi,
        phanTramChietKhau,
        phanTramThue,
        ghiChu,
      } = body;

      if (!tenCongTyDoiTac || !String(tenCongTyDoiTac).trim()) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập Tên công ty đối tác' },
          { status: 400 }
        );
      }

      const shareToken = crypto.randomBytes(16).toString('hex');
      const req = pool.request();
      req.input('tenCongTyDoiTac', sql.NVarChar(255), String(tenCongTyDoiTac).trim());
      req.input('tenKhachSan', sql.NVarChar(255), tenKhachSan ? String(tenKhachSan).trim() : null);
      req.input('maSoThue', sql.NVarChar(100), maSoThue ? String(maSoThue).trim() : null);
      req.input('diaChi', sql.NVarChar(500), diaChi ? String(diaChi).trim() : null);
      req.input('phanTramChietKhau', sql.Decimal(10, 2), Number(phanTramChietKhau || 0));
      req.input('phanTramThue', sql.Decimal(10, 2), Number(phanTramThue ?? 8));
      req.input('ghiChu', sql.NVarChar(500), ghiChu ? String(ghiChu).trim() : null);
      req.input('shareToken', sql.VarChar(64), shareToken);
      req.input('congTyId', sql.Int, auth?.congTyId || null);
      req.input('nguoiTao', sql.NVarChar(100), nguoiTao);

      const res = await req.query(`
        INSERT INTO [data-checker].[dbo].[congNoCongTyDoiTac]
          (tenCongTyDoiTac, tenKhachSan, maSoThue, diaChi, phanTramChietKhau, phanTramThue, ghiChu, shareToken, congTyId, nguoiTao)
        OUTPUT INSERTED.*
        VALUES
          (@tenCongTyDoiTac, @tenKhachSan, @maSoThue, @diaChi, @phanTramChietKhau, @phanTramThue, @ghiChu, @shareToken, @congTyId, @nguoiTao)
      `);

      return NextResponse.json({
        success: true,
        message: 'Đã thêm công ty đối tác thành công!',
        data: res.recordset[0],
      });
    }

    // =========================================================================
    // 2. KHAI BÁO GIÁ HỢP ĐỒNG THEO LỘ TRÌNH
    // =========================================================================
    if (entity === 'gia-hop-dong') {
      const {
        congTyDoiTacId,
        diemDi,
        diemDen,
        gia4Cho,
        gia7Cho,
        isGiaTheoBienLai,
        isHaiChieu,
        ghiChu,
      } = body;

      if (!congTyDoiTacId) {
        return NextResponse.json({ success: false, error: 'Vui lòng chọn Công ty đối tác' }, { status: 400 });
      }
      if (!diemDi || !String(diemDi).trim() || !diemDen || !String(diemDen).trim()) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập đầy đủ Điểm đi và Điểm đến của lộ trình' },
          { status: 400 }
        );
      }

      const req = pool.request();
      req.input('congTyDoiTacId', sql.Int, Number(congTyDoiTacId));
      req.input('diemDi', sql.NVarChar(255), String(diemDi).trim());
      req.input('diemDen', sql.NVarChar(255), String(diemDen).trim());
      req.input('gia4Cho', sql.Decimal(18, 2), isGiaTheoBienLai ? 0 : Number(gia4Cho || 0));
      req.input('gia7Cho', sql.Decimal(18, 2), isGiaTheoBienLai ? 0 : Number(gia7Cho || 0));
      req.input('isGiaTheoBienLai', sql.Bit, isGiaTheoBienLai ? 1 : 0);
      req.input('isHaiChieu', sql.Bit, isHaiChieu ? 1 : 0);
      req.input('ghiChu', sql.NVarChar(500), ghiChu ? String(ghiChu).trim() : null);
      req.input('nguoiTao', sql.NVarChar(100), nguoiTao);

      const res = await req.query(`
        INSERT INTO [data-checker].[dbo].[congNoGiaHopDong]
          (congTyDoiTacId, diemDi, diemDen, gia4Cho, gia7Cho, isGiaTheoBienLai, isHaiChieu, ghiChu, nguoiTao)
        OUTPUT INSERTED.*
        VALUES
          (@congTyDoiTacId, @diemDi, @diemDen, @gia4Cho, @gia7Cho, @isGiaTheoBienLai, @isHaiChieu, @ghiChu, @nguoiTao)
      `);

      return NextResponse.json({
        success: true,
        message: 'Đã khai báo giá hợp đồng lộ trình thành công!',
        data: res.recordset[0],
      });
    }

    // =========================================================================
    // 3. KHAI BÁO THẺ CHO CÔNG TY (QRCODE 4 SỐ HOẶC THẺ GIẤY TỪ SỐ - ĐẾN SỐ)
    // =========================================================================
    if (entity === 'the-doi-tac') {
      const { congTyDoiTacId, loaiThe, maSoQr, tuSo, denSo, ghiChu } = body;

      if (!congTyDoiTacId) {
        return NextResponse.json({ success: false, error: 'Vui lòng chọn Công ty đối tác' }, { status: 400 });
      }

      if (loaiThe === 'QRCODE') {
        // Hỗ trợ nhập 1 mã 4 số hoặc nhiều mã 4 số phân tách bằng dấu phẩy / khoảng trắng
        const rawCodes = String(maSoQr || '')
          .split(/[,;\s]+/)
          .map((s) => s.trim())
          .filter(Boolean);

        if (rawCodes.length === 0) {
          return NextResponse.json(
            { success: false, error: 'Vui lòng nhập mã số QRCode (cố định 4 chữ số, ví dụ: 0125)' },
            { status: 400 }
          );
        }

        const invalidCode = rawCodes.find((c) => !/^\d{4}$/.test(c));
        if (invalidCode) {
          return NextResponse.json(
            {
              success: false,
              error: `Mã QRCode "${invalidCode}" không hợp lệ! Mã số QRCode phải cố định đúng 4 chữ số (0000 - 9999).`,
            },
            { status: 400 }
          );
        }

        // Kiểm tra trùng mã QR
        for (const code of rawCodes) {
          const dupCheck = await pool
            .request()
            .input('code', sql.VarChar(20), code)
            .query(`
              SELECT TOP 1 t.maSoQr, c.tenCongTyDoiTac
              FROM [data-checker].[dbo].[congNoTheDoiTac] t
              LEFT JOIN [data-checker].[dbo].[congNoCongTyDoiTac] c ON t.congTyDoiTacId = c.id
              WHERE t.isActive = 1 AND t.loaiThe = 'QRCODE' AND t.maSoQr = @code
            `);
          if (dupCheck.recordset.length > 0) {
            return NextResponse.json(
              {
                success: false,
                error: `Mã QRCode "${code}" đã được khai báo cho công ty "${dupCheck.recordset[0].tenCongTyDoiTac}"!`,
              },
              { status: 400 }
            );
          }
        }

        for (const code of rawCodes) {
          await pool
            .request()
            .input('congTyDoiTacId', sql.Int, Number(congTyDoiTacId))
            .input('loaiThe', sql.VarChar(20), 'QRCODE')
            .input('maSoQr', sql.VarChar(20), code)
            .input('ghiChu', sql.NVarChar(500), ghiChu ? String(ghiChu).trim() : null)
            .input('nguoiTao', sql.NVarChar(100), nguoiTao)
            .query(`
              INSERT INTO [data-checker].[dbo].[congNoTheDoiTac]
                (congTyDoiTacId, loaiThe, maSoQr, tuSo, denSo, ghiChu, nguoiTao)
              VALUES
                (@congTyDoiTacId, @loaiThe, @maSoQr, NULL, NULL, @ghiChu, @nguoiTao)
            `);
        }

        return NextResponse.json({
          success: true,
          message: `Đã khai báo ${rawCodes.length} mã thẻ QRCode thành công!`,
        });
      } else {
        // Thẻ giấy: khai báo từ số -> đến số
        const startNum = Number(tuSo);
        const endNum = Number(denSo);
        if (isNaN(startNum) || isNaN(endNum) || startNum <= 0 || endNum < startNum) {
          return NextResponse.json(
            {
              success: false,
              error: 'Dải mã số giấy không hợp lệ! Vui lòng nhập Từ số <= Đến số (ví dụ: Từ 100 đến 200).',
            },
            { status: 400 }
          );
        }

        // Kiểm tra giao nhau với dải số đã khai báo
        const overlapCheck = await pool
          .request()
          .input('tuSo', sql.Int, startNum)
          .input('denSo', sql.Int, endNum)
          .query(`
            SELECT TOP 1 t.tuSo, t.denSo, c.tenCongTyDoiTac
            FROM [data-checker].[dbo].[congNoTheDoiTac] t
            LEFT JOIN [data-checker].[dbo].[congNoCongTyDoiTac] c ON t.congTyDoiTacId = c.id
            WHERE t.isActive = 1 AND t.loaiThe = 'GIAY'
              AND t.tuSo <= @denSo AND t.denSo >= @tuSo
          `);

        if (overlapCheck.recordset.length > 0) {
          const ov = overlapCheck.recordset[0];
          return NextResponse.json(
            {
              success: false,
              error: `Dải số giấy ${startNum} - ${endNum} bị trùng với dải số ${ov.tuSo} - ${ov.denSo} của công ty "${ov.tenCongTyDoiTac}"!`,
            },
            { status: 400 }
          );
        }

        await pool
          .request()
          .input('congTyDoiTacId', sql.Int, Number(congTyDoiTacId))
          .input('loaiThe', sql.VarChar(20), 'GIAY')
          .input('tuSo', sql.Int, startNum)
          .input('denSo', sql.Int, endNum)
          .input('ghiChu', sql.NVarChar(500), ghiChu ? String(ghiChu).trim() : null)
          .input('nguoiTao', sql.NVarChar(100), nguoiTao)
          .query(`
            INSERT INTO [data-checker].[dbo].[congNoTheDoiTac]
              (congTyDoiTacId, loaiThe, maSoQr, tuSo, denSo, ghiChu, nguoiTao)
            VALUES
              (@congTyDoiTacId, @loaiThe, NULL, @tuSo, @denSo, @ghiChu, @nguoiTao)
          `);

        return NextResponse.json({
          success: true,
          message: `Đã khai báo dải mã số giấy từ ${startNum} đến ${endNum} thành công!`,
        });
      }
    }

    // =========================================================================
    // 4. NHẬP LIỆU PHIẾU CÔNG NỢ TAXI TRẢ SAU
    // =========================================================================
    if (entity === 'phieu-cong-no') {
      const {
        ngay,
        congTyDoiTacId,
        loaiThe,
        maSoThe,
        diemDi,
        diemDen,
        coTrongHopDong,
        giaHopDongId,
        soHieuXe,
        bienKiemSoat,
        soCho,
        soTienBienLai,
        giaHopDong,
        ghiChu,
      } = body;

      if (!ngay) {
        return NextResponse.json({ success: false, error: 'Vui lòng chọn Ngày' }, { status: 400 });
      }
      if (!congTyDoiTacId) {
        return NextResponse.json({ success: false, error: 'Vui lòng chọn Công ty đối tác' }, { status: 400 });
      }
      if (!maSoThe || !String(maSoThe).trim()) {
        return NextResponse.json({ success: false, error: 'Vui lòng nhập Mã số thẻ / phiếu' }, { status: 400 });
      }
      if (loaiThe === 'QRCODE' && !/^\d{4}$/.test(String(maSoThe).trim())) {
        return NextResponse.json(
          { success: false, error: 'Mã số QRCode phải gồm đúng 4 chữ số (ví dụ: 0125)' },
          { status: 400 }
        );
      }
      if (!diemDi || !String(diemDi).trim() || !diemDen || !String(diemDen).trim()) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập Điểm đi và Điểm đến' },
          { status: 400 }
        );
      }
      if (!soHieuXe || !String(soHieuXe).trim()) {
        return NextResponse.json({ success: false, error: 'Vui lòng nhập Số hiệu xe' }, { status: 400 });
      }

      // Lấy thông tin công ty đối tác để lấy tên công ty, tên khách sạn, % thuế, % chiết khấu
      const ctyRes = await pool
        .request()
        .input('id', sql.Int, Number(congTyDoiTacId))
        .query(`
          SELECT TOP 1 * FROM [data-checker].[dbo].[congNoCongTyDoiTac] WHERE id = @id
        `);
      const cty = ctyRes.recordset[0];
      if (!cty) {
        return NextResponse.json(
          { success: false, error: 'Không tìm thấy thông tin Công ty đối tác' },
          { status: 404 }
        );
      }

      // Kiểm tra lộ trình Điểm đi - Điểm đến có trong hợp đồng của công ty này không
      const hdMatchRes = await pool
        .request()
        .input('cid', sql.Int, Number(congTyDoiTacId))
        .input('diemDi', sql.NVarChar(255), String(diemDi).trim())
        .input('diemDen', sql.NVarChar(255), String(diemDen).trim())
        .query(`
          SELECT TOP 1 *
          FROM [data-checker].[dbo].[congNoGiaHopDong]
          WHERE isActive = 1
            AND congTyDoiTacId = @cid
            AND (
              (LOWER(LTRIM(RTRIM(diemDi))) = LOWER(LTRIM(RTRIM(@diemDi))) AND LOWER(LTRIM(RTRIM(diemDen))) = LOWER(LTRIM(RTRIM(@diemDen))))
              OR
              (ISNULL(isHaiChieu, 0) = 1 AND LOWER(LTRIM(RTRIM(diemDi))) = LOWER(LTRIM(RTRIM(@diemDen))) AND LOWER(LTRIM(RTRIM(diemDen))) = LOWER(LTRIM(RTRIM(@diemDi))))
            )
        `);
      const matchedHd = hdMatchRes.recordset[0] || null;
      const soChoNormalized = Number(soCho) === 7 ? 7 : 4;
      const soTienBienLaiNum = Number(soTienBienLai || 0);

      let resolvedCoTrongHopDong = Boolean(coTrongHopDong);
      let resolvedGiaHopDongId: number | null = giaHopDongId ? Number(giaHopDongId) : null;
      let resolvedGiaHopDong = soTienBienLaiNum;

      if (matchedHd) {
        resolvedCoTrongHopDong = true;
        resolvedGiaHopDongId = matchedHd.id;
        if (matchedHd.isGiaTheoBienLai) {
          resolvedGiaHopDong = soTienBienLaiNum;
        } else {
          resolvedGiaHopDong =
            soChoNormalized === 7 ? Number(matchedHd.gia7Cho || 0) : Number(matchedHd.gia4Cho || 0);
        }
      } else if (giaHopDong !== undefined && giaHopDong !== null) {
        resolvedGiaHopDong = Number(giaHopDong);
      }

      const calc = tinhToanCongNoItem({
        soTienBienLai: soTienBienLaiNum,
        giaHopDong: resolvedGiaHopDong,
        phanTramThue: Number(cty.phanTramThue ?? 8),
        phanTramChietKhau: Number(cty.phanTramChietKhau ?? 0),
      });

      const rawPlc = String(body.phanLoaiCuoc || '').trim();
      const phanLoaiCuocVal =
        rawPlc === 'Cuốc hành lý'
          ? 'Cuốc hành lý'
          : rawPlc === 'Cuốc hành khách'
          ? 'Cuốc hành khách'
          : 'Cuốc thường';

      const req = pool.request();
      req.input('ngay', sql.VarChar(20), String(ngay || '').slice(0, 10));
      req.input('congTyDoiTacId', sql.Int, Number(congTyDoiTacId));
      req.input('tenCongTyDoiTac', sql.NVarChar(255), cty.tenCongTyDoiTac);
      req.input('tenKhachSan', sql.NVarChar(255), cty.tenKhachSan || null);
      req.input('loaiThe', sql.VarChar(20), loaiThe === 'GIAY' ? 'GIAY' : 'QRCODE');
      req.input('maSoThe', sql.NVarChar(50), String(maSoThe).trim());
      req.input('diemDi', sql.NVarChar(255), String(diemDi).trim());
      req.input('diemDen', sql.NVarChar(255), String(diemDen).trim());
      req.input('coTrongHopDong', sql.Bit, resolvedCoTrongHopDong ? 1 : 0);
      req.input('giaHopDongId', sql.Int, resolvedGiaHopDongId);
      req.input('soHieuXe', sql.NVarChar(50), String(soHieuXe).trim().toUpperCase());
      req.input('bienKiemSoat', sql.NVarChar(50), bienKiemSoat ? String(bienKiemSoat).trim().toUpperCase() : null);
      req.input('soCho', sql.Int, soChoNormalized);
      req.input('soTienBienLai', sql.Decimal(18, 2), calc.soTienBienLai);
      req.input('giaHopDong', sql.Decimal(18, 2), calc.giaHopDong);
      req.input('chenhLech', sql.Decimal(18, 2), calc.chenhLech);
      req.input('phanTramThue', sql.Decimal(10, 2), calc.phanTramThue);
      req.input('giaChuaThue', sql.Decimal(18, 2), calc.giaChuaThue);
      req.input('phanTramChietKhau', sql.Decimal(10, 2), calc.phanTramChietKhau);
      req.input('soTienChietKhau', sql.Decimal(18, 2), calc.soTienChietKhau);
      req.input('tongPhaiThu', sql.Decimal(18, 2), calc.tongPhaiThu);
      req.input('ghiChu', sql.NVarChar(500), ghiChu ? String(ghiChu).trim() : null);
      req.input('phanLoaiCuoc', sql.NVarChar(50), phanLoaiCuocVal);
      req.input('congTyId', sql.Int, auth?.congTyId || null);
      req.input('nguoiTao', sql.NVarChar(100), nguoiTao);

      const res = await req.query(`
        INSERT INTO [data-checker].[dbo].[congNoPhieuTraSau] (
          ngay, congTyDoiTacId, tenCongTyDoiTac, tenKhachSan, loaiThe, maSoThe,
          diemDi, diemDen, coTrongHopDong, giaHopDongId, soHieuXe, bienKiemSoat, soCho,
          soTienBienLai, giaHopDong, chenhLech, phanTramThue, giaChuaThue,
          phanTramChietKhau, soTienChietKhau, tongPhaiThu, ghiChu, phanLoaiCuoc, congTyId, nguoiTao
        )
        OUTPUT INSERTED.*
        VALUES (
          CAST(@ngay AS DATE), @congTyDoiTacId, @tenCongTyDoiTac, @tenKhachSan, @loaiThe, @maSoThe,
          @diemDi, @diemDen, @coTrongHopDong, @giaHopDongId, @soHieuXe, @bienKiemSoat, @soCho,
          @soTienBienLai, @giaHopDong, @chenhLech, @phanTramThue, @giaChuaThue,
          @phanTramChietKhau, @soTienChietKhau, @tongPhaiThu, @ghiChu, @phanLoaiCuoc, @congTyId, @nguoiTao
        )
      `);

      return NextResponse.json({
        success: true,
        message: 'Đã lưu phiếu công nợ taxi trả sau thành công!',
        data: res.recordset[0],
      });
    }

    return NextResponse.json({ success: false, error: 'Loại dữ liệu (entity) không hợp lệ' }, { status: 400 });
  } catch (error: any) {
    console.error('Error in POST /api/cong-no-tra-sau:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi lưu dữ liệu' },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const pool = await getDbPool();
    await ensureCongNoTables(pool);

    const body = await request.json();
    const { entity, id } = body;

    if (!id) {
      return NextResponse.json({ success: false, error: 'Thiếu ID bản ghi cần cập nhật' }, { status: 400 });
    }

    if (entity === 'regenerate-share-token') {
      const newToken = crypto.randomBytes(16).toString('hex');
      const req = pool.request();
      req.input('id', sql.Int, Number(id));
      req.input('shareToken', sql.VarChar(64), newToken);

      await req.query(`
        UPDATE [data-checker].[dbo].[congNoCongTyDoiTac]
        SET shareToken = @shareToken
        WHERE id = @id
      `);

      return NextResponse.json({
        success: true,
        shareToken: newToken,
        message: 'Đã tạo link cố định mới và vô hiệu hóa link cũ thành công!',
      });
    }

    if (entity === 'update-phan-loai-cuoc') {
      const rawPlc = String(body.phanLoaiCuoc || '').trim();
      const phanLoaiCuocVal =
        rawPlc === 'Cuốc hành lý'
          ? 'Cuốc hành lý'
          : rawPlc === 'Cuốc hành khách'
          ? 'Cuốc hành khách'
          : 'Cuốc thường';
      const req = pool.request();
      req.input('id', sql.Int, Number(id));
      req.input('phanLoaiCuoc', sql.NVarChar(50), phanLoaiCuocVal);

      await req.query(`
        UPDATE [data-checker].[dbo].[congNoPhieuTraSau]
        SET phanLoaiCuoc = @phanLoaiCuoc
        WHERE id = @id;

        IF EXISTS (SELECT * FROM [checker-namthang].sys.tables WHERE name = 'duLieuTraTruocTraSau')
        BEGIN
          UPDATE tt
          SET tt.phanLoaiCuoc = @phanLoaiCuoc
          FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau] tt
          INNER JOIN [data-checker].[dbo].[congNoPhieuTraSau] p ON p.traTruocTraSauId = tt.id
          WHERE p.id = @id;
        END
      `);

      return NextResponse.json({
        success: true,
        phanLoaiCuoc: phanLoaiCuocVal,
        message: `Đã cập nhật phân loại thành "${phanLoaiCuocVal}"!`,
      });
    }

    if (entity === 'cong-ty') {
      const {
        tenCongTyDoiTac,
        tenKhachSan,
        maSoThue,
        diaChi,
        phanTramChietKhau,
        phanTramThue,
        ghiChu,
      } = body;

      const req = pool.request();
      req.input('id', sql.Int, Number(id));
      req.input('tenCongTyDoiTac', sql.NVarChar(255), String(tenCongTyDoiTac || '').trim());
      req.input('tenKhachSan', sql.NVarChar(255), tenKhachSan ? String(tenKhachSan).trim() : null);
      req.input('maSoThue', sql.NVarChar(100), maSoThue ? String(maSoThue).trim() : null);
      req.input('diaChi', sql.NVarChar(500), diaChi ? String(diaChi).trim() : null);
      req.input('phanTramChietKhau', sql.Decimal(10, 2), Number(phanTramChietKhau || 0));
      req.input('phanTramThue', sql.Decimal(10, 2), Number(phanTramThue ?? 8));
      req.input('ghiChu', sql.NVarChar(500), ghiChu ? String(ghiChu).trim() : null);

      await req.query(`
        UPDATE [data-checker].[dbo].[congNoCongTyDoiTac]
        SET tenCongTyDoiTac = @tenCongTyDoiTac,
            tenKhachSan = @tenKhachSan,
            maSoThue = @maSoThue,
            diaChi = @diaChi,
            phanTramChietKhau = @phanTramChietKhau,
            phanTramThue = @phanTramThue,
            ghiChu = @ghiChu
        WHERE id = @id
      `);

      return NextResponse.json({ success: true, message: 'Đã cập nhật thông tin công ty đối tác!' });
    }

    if (entity === 'gia-hop-dong') {
      const {
        congTyDoiTacId,
        diemDi,
        diemDen,
        gia4Cho,
        gia7Cho,
        isGiaTheoBienLai,
        isHaiChieu,
        ghiChu,
      } = body;

      const req = pool.request();
      req.input('id', sql.Int, Number(id));
      req.input('congTyDoiTacId', sql.Int, Number(congTyDoiTacId));
      req.input('diemDi', sql.NVarChar(255), String(diemDi || '').trim());
      req.input('diemDen', sql.NVarChar(255), String(diemDen || '').trim());
      req.input('gia4Cho', sql.Decimal(18, 2), isGiaTheoBienLai ? 0 : Number(gia4Cho || 0));
      req.input('gia7Cho', sql.Decimal(18, 2), isGiaTheoBienLai ? 0 : Number(gia7Cho || 0));
      req.input('isGiaTheoBienLai', sql.Bit, isGiaTheoBienLai ? 1 : 0);
      req.input('isHaiChieu', sql.Bit, isHaiChieu ? 1 : 0);
      req.input('ghiChu', sql.NVarChar(500), ghiChu ? String(ghiChu).trim() : null);

      await req.query(`
        UPDATE [data-checker].[dbo].[congNoGiaHopDong]
        SET congTyDoiTacId = @congTyDoiTacId,
            diemDi = @diemDi,
            diemDen = @diemDen,
            gia4Cho = @gia4Cho,
            gia7Cho = @gia7Cho,
            isGiaTheoBienLai = @isGiaTheoBienLai,
            isHaiChieu = @isHaiChieu,
            ghiChu = @ghiChu
        WHERE id = @id
      `);

      return NextResponse.json({ success: true, message: 'Đã cập nhật lộ trình giá hợp đồng!' });
    }

    if (entity === 'the-doi-tac') {
      const { congTyDoiTacId, loaiThe, maSoQr, tuSo, denSo, ghiChu } = body;

      const req = pool.request();
      req.input('id', sql.Int, Number(id));
      req.input('congTyDoiTacId', sql.Int, Number(congTyDoiTacId));
      req.input('loaiThe', sql.VarChar(20), loaiThe === 'GIAY' ? 'GIAY' : 'QRCODE');
      req.input('maSoQr', sql.VarChar(20), loaiThe === 'QRCODE' ? String(maSoQr || '').trim() : null);
      req.input('tuSo', sql.Int, loaiThe === 'GIAY' ? Number(tuSo) : null);
      req.input('denSo', sql.Int, loaiThe === 'GIAY' ? Number(denSo) : null);
      req.input('ghiChu', sql.NVarChar(500), ghiChu ? String(ghiChu).trim() : null);

      await req.query(`
        UPDATE [data-checker].[dbo].[congNoTheDoiTac]
        SET congTyDoiTacId = @congTyDoiTacId,
            loaiThe = @loaiThe,
            maSoQr = @maSoQr,
            tuSo = @tuSo,
            denSo = @denSo,
            ghiChu = @ghiChu
        WHERE id = @id
      `);

      return NextResponse.json({ success: true, message: 'Đã cập nhật khai báo thẻ!' });
    }

    if (entity === 'phieu-cong-no') {
      const {
        ngay,
        congTyDoiTacId,
        loaiThe,
        maSoThe,
        diemDi,
        diemDen,
        coTrongHopDong,
        giaHopDongId,
        soHieuXe,
        bienKiemSoat,
        soCho,
        soTienBienLai,
        giaHopDong,
        ghiChu,
      } = body;

      const ctyRes = await pool
        .request()
        .input('cid', sql.Int, Number(congTyDoiTacId))
        .query(`SELECT TOP 1 * FROM [data-checker].[dbo].[congNoCongTyDoiTac] WHERE id = @cid`);
      const cty = ctyRes.recordset[0];
      if (!cty) {
        return NextResponse.json({ success: false, error: 'Không tìm thấy công ty đối tác' }, { status: 404 });
      }

      const hdMatchRes = await pool
        .request()
        .input('cid', sql.Int, Number(congTyDoiTacId))
        .input('diemDi', sql.NVarChar(255), String(diemDi).trim())
        .input('diemDen', sql.NVarChar(255), String(diemDen).trim())
        .query(`
          SELECT TOP 1 *
          FROM [data-checker].[dbo].[congNoGiaHopDong]
          WHERE isActive = 1
            AND congTyDoiTacId = @cid
            AND (
              (LOWER(LTRIM(RTRIM(diemDi))) = LOWER(LTRIM(RTRIM(@diemDi))) AND LOWER(LTRIM(RTRIM(diemDen))) = LOWER(LTRIM(RTRIM(@diemDen))))
              OR
              (ISNULL(isHaiChieu, 0) = 1 AND LOWER(LTRIM(RTRIM(diemDi))) = LOWER(LTRIM(RTRIM(@diemDen))) AND LOWER(LTRIM(RTRIM(diemDen))) = LOWER(LTRIM(RTRIM(@diemDi))))
            )
        `);
      const matchedHd = hdMatchRes.recordset[0] || null;
      const soChoNormalized = Number(soCho) === 7 ? 7 : 4;
      const soTienBienLaiNum = Number(soTienBienLai || 0);

      let resolvedCoTrongHopDong = Boolean(coTrongHopDong);
      let resolvedGiaHopDongId: number | null = giaHopDongId ? Number(giaHopDongId) : null;
      let resolvedGiaHopDong = soTienBienLaiNum;

      if (matchedHd) {
        resolvedCoTrongHopDong = true;
        resolvedGiaHopDongId = matchedHd.id;
        if (matchedHd.isGiaTheoBienLai) {
          resolvedGiaHopDong = soTienBienLaiNum;
        } else {
          resolvedGiaHopDong =
            soChoNormalized === 7 ? Number(matchedHd.gia7Cho || 0) : Number(matchedHd.gia4Cho || 0);
        }
      } else if (giaHopDong !== undefined && giaHopDong !== null) {
        resolvedGiaHopDong = Number(giaHopDong);
      }

      const calc = tinhToanCongNoItem({
        soTienBienLai: soTienBienLaiNum,
        giaHopDong: resolvedGiaHopDong,
        phanTramThue: Number(cty.phanTramThue ?? 8),
        phanTramChietKhau: Number(cty.phanTramChietKhau ?? 0),
      });

      const rawPlc = String(body.phanLoaiCuoc || '').trim();
      const phanLoaiCuocVal =
        rawPlc === 'Cuốc hành lý'
          ? 'Cuốc hành lý'
          : rawPlc === 'Cuốc hành khách'
          ? 'Cuốc hành khách'
          : 'Cuốc thường';

      const req = pool.request();
      req.input('id', sql.Int, Number(id));
      req.input('ngay', sql.VarChar(20), String(ngay || '').slice(0, 10));
      req.input('congTyDoiTacId', sql.Int, Number(congTyDoiTacId));
      req.input('tenCongTyDoiTac', sql.NVarChar(255), cty.tenCongTyDoiTac);
      req.input('tenKhachSan', sql.NVarChar(255), cty.tenKhachSan || null);
      req.input('loaiThe', sql.VarChar(20), loaiThe === 'GIAY' ? 'GIAY' : 'QRCODE');
      req.input('maSoThe', sql.NVarChar(50), String(maSoThe).trim());
      req.input('diemDi', sql.NVarChar(255), String(diemDi).trim());
      req.input('diemDen', sql.NVarChar(255), String(diemDen).trim());
      req.input('coTrongHopDong', sql.Bit, resolvedCoTrongHopDong ? 1 : 0);
      req.input('giaHopDongId', sql.Int, resolvedGiaHopDongId);
      req.input('soHieuXe', sql.NVarChar(50), String(soHieuXe).trim().toUpperCase());
      req.input('bienKiemSoat', sql.NVarChar(50), bienKiemSoat ? String(bienKiemSoat).trim().toUpperCase() : null);
      req.input('soCho', sql.Int, soChoNormalized);
      req.input('soTienBienLai', sql.Decimal(18, 2), calc.soTienBienLai);
      req.input('giaHopDong', sql.Decimal(18, 2), calc.giaHopDong);
      req.input('chenhLech', sql.Decimal(18, 2), calc.chenhLech);
      req.input('phanTramThue', sql.Decimal(10, 2), calc.phanTramThue);
      req.input('giaChuaThue', sql.Decimal(18, 2), calc.giaChuaThue);
      req.input('phanTramChietKhau', sql.Decimal(10, 2), calc.phanTramChietKhau);
      req.input('soTienChietKhau', sql.Decimal(18, 2), calc.soTienChietKhau);
      req.input('tongPhaiThu', sql.Decimal(18, 2), calc.tongPhaiThu);
      req.input('ghiChu', sql.NVarChar(500), ghiChu ? String(ghiChu).trim() : null);
      req.input('phanLoaiCuoc', sql.NVarChar(50), phanLoaiCuocVal);

      await req.query(`
        UPDATE [data-checker].[dbo].[congNoPhieuTraSau]
        SET ngay = CAST(@ngay AS DATE),
            congTyDoiTacId = @congTyDoiTacId,
            tenCongTyDoiTac = @tenCongTyDoiTac,
            tenKhachSan = @tenKhachSan,
            loaiThe = @loaiThe,
            maSoThe = @maSoThe,
            diemDi = @diemDi,
            diemDen = @diemDen,
            coTrongHopDong = @coTrongHopDong,
            giaHopDongId = @giaHopDongId,
            soHieuXe = @soHieuXe,
            bienKiemSoat = @bienKiemSoat,
            soCho = @soCho,
            soTienBienLai = @soTienBienLai,
            giaHopDong = @giaHopDong,
            chenhLech = @chenhLech,
            phanTramThue = @phanTramThue,
            giaChuaThue = @giaChuaThue,
            phanTramChietKhau = @phanTramChietKhau,
            soTienChietKhau = @soTienChietKhau,
            tongPhaiThu = @tongPhaiThu,
            ghiChu = @ghiChu,
            phanLoaiCuoc = @phanLoaiCuoc
        WHERE id = @id
      `);

      return NextResponse.json({ success: true, message: 'Đã cập nhật phiếu công nợ trả sau!' });
    }

    return NextResponse.json({ success: false, error: 'Entity không hợp lệ' }, { status: 400 });
  } catch (error: any) {
    console.error('Error in PUT /api/cong-no-tra-sau:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi cập nhật dữ liệu' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const pool = await getDbPool();
    await ensureCongNoTables(pool);

    const { searchParams } = new URL(request.url);
    const entity = searchParams.get('entity') || '';
    const id = searchParams.get('id') || '';

    if (!id) {
      return NextResponse.json({ success: false, error: 'Thiếu ID cần xóa' }, { status: 400 });
    }

    const req = pool.request().input('id', sql.Int, Number(id));

    if (entity === 'cong-ty') {
      await req.query(`UPDATE [data-checker].[dbo].[congNoCongTyDoiTac] SET isActive = 0 WHERE id = @id`);
      return NextResponse.json({ success: true, message: 'Đã xóa công ty đối tác!' });
    }
    if (entity === 'gia-hop-dong') {
      await req.query(`UPDATE [data-checker].[dbo].[congNoGiaHopDong] SET isActive = 0 WHERE id = @id`);
      return NextResponse.json({ success: true, message: 'Đã xóa lộ trình giá hợp đồng!' });
    }
    if (entity === 'the-doi-tac') {
      await req.query(`UPDATE [data-checker].[dbo].[congNoTheDoiTac] SET isActive = 0 WHERE id = @id`);
      return NextResponse.json({ success: true, message: 'Đã xóa khai báo thẻ!' });
    }
    if (entity === 'phieu-cong-no') {
      await req.query(`DELETE FROM [data-checker].[dbo].[congNoPhieuTraSau] WHERE id = @id`);
      return NextResponse.json({ success: true, message: 'Đã xóa phiếu công nợ trả sau!' });
    }

    return NextResponse.json({ success: false, error: 'Entity không hợp lệ' }, { status: 400 });
  } catch (error: any) {
    console.error('Error in DELETE /api/cong-no-tra-sau:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi xóa dữ liệu' },
      { status: 500 }
    );
  }
}

