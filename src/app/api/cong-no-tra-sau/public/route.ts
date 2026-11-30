import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

let isPublicSchemaEnsured = false;

async function ensurePartnerShareTokenSchema(pool: sql.ConnectionPool) {
  if (isPublicSchemaEnsured) return;
  try {
    await pool.request().query(`
      IF NOT EXISTS (
        SELECT * FROM [data-checker].sys.columns 
        WHERE object_id = OBJECT_ID('[data-checker].[dbo].[congNoCongTyDoiTac]') AND name = 'shareToken'
      )
      BEGIN
        ALTER TABLE [data-checker].[dbo].[congNoCongTyDoiTac] ADD shareToken VARCHAR(64) NULL;
      END

      IF EXISTS (SELECT * FROM [data-checker].sys.tables WHERE name = 'congNoPhieuTraSau')
      BEGIN
        IF NOT EXISTS (
          SELECT * FROM [data-checker].sys.columns 
          WHERE object_id = OBJECT_ID('[data-checker].[dbo].[congNoPhieuTraSau]') AND name = 'phanLoaiCuoc'
        )
        BEGIN
          ALTER TABLE [data-checker].[dbo].[congNoPhieuTraSau] ADD phanLoaiCuoc NVARCHAR(50) NOT NULL DEFAULT N'Cuốc thường';
        END
      END

      IF EXISTS (SELECT * FROM [checker-namthang].sys.tables WHERE name = 'duLieuTraTruocTraSau')
      BEGIN
        IF NOT EXISTS (
          SELECT * FROM [checker-namthang].sys.columns 
          WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'phanLoaiCuoc'
        )
        BEGIN
          ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD phanLoaiCuoc NVARCHAR(50) NOT NULL DEFAULT N'Cuốc thường';
        END
      END
    `);
    await pool.request().query(`
      UPDATE [data-checker].[dbo].[congNoCongTyDoiTac]
      SET shareToken = LOWER(REPLACE(CONVERT(VARCHAR(36), NEWID()), '-', ''))
      WHERE shareToken IS NULL OR LTRIM(RTRIM(shareToken)) = '';
    `);
    isPublicSchemaEnsured = true;
  } catch (err) {
    console.error('Error ensuring shareToken schema:', err);
  }
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const token = (searchParams.get('token') || '').trim();
    const tuNgay = (searchParams.get('tuNgay') || '').trim();
    const denNgay = (searchParams.get('denNgay') || '').trim();
    const search = (searchParams.get('search') || '').trim();

    if (!token || token.length < 12) {
      return NextResponse.json(
        {
          success: false,
          error: 'Đường dẫn tra cứu không hợp lệ hoặc thiếu mã định danh đối tác.',
        },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    await ensurePartnerShareTokenSchema(pool);

    // 1. Tra cứu công ty đối tác theo shareToken cố định
    const ctyRes = await pool
      .request()
      .input('token', sql.VarChar(64), token)
      .query(`
        SELECT TOP 1
          id,
          tenCongTyDoiTac,
          tenKhachSan,
          maSoThue,
          diaChi,
          phanTramChietKhau,
          phanTramThue
        FROM [data-checker].[dbo].[congNoCongTyDoiTac] WITH (NOLOCK)
        WHERE shareToken = @token AND isActive = 1
      `);

    const congTy = ctyRes.recordset?.[0];
    if (!congTy) {
      return NextResponse.json(
        {
          success: false,
          error: 'Đường dẫn tra cứu không tồn tại hoặc đã được thu hồi. Vui lòng liên hệ bộ phận Kế toán Nam Thắng Group để nhận đường dẫn mới.',
        },
        { status: 404 }
      );
    }

    // 2. Truy vấn danh sách phiếu công nợ trả sau của riêng công ty đối tác này
    const phieuReq = pool.request();
    phieuReq.input('congTyDoiTacId', sql.Int, Number(congTy.id));

    const whereClauses: string[] = ['p.congTyDoiTacId = @congTyDoiTacId'];

    if (tuNgay && /^\d{4}-\d{2}-\d{2}$/.test(tuNgay)) {
      phieuReq.input('tuNgay', sql.VarChar(20), tuNgay);
      whereClauses.push('p.ngay >= TRY_CAST(@tuNgay AS DATE)');
    }
    if (denNgay && /^\d{4}-\d{2}-\d{2}$/.test(denNgay)) {
      phieuReq.input('denNgay', sql.VarChar(20), denNgay);
      whereClauses.push('p.ngay <= TRY_CAST(@denNgay AS DATE)');
    }
    if (search) {
      phieuReq.input('search', sql.NVarChar, `%${search}%`);
      whereClauses.push(`(
        p.maSoThe LIKE @search OR
        p.diemDi LIKE @search OR
        p.diemDen LIKE @search OR
        p.soHieuXe LIKE @search OR
        p.bienKiemSoat LIKE @search OR
        ISNULL(ptInfo.loaiXe, N'') LIKE @search
      )`);
    }

    const phieuRes = await phieuReq.query(`
      SELECT
        p.id,
        CONVERT(VARCHAR(10), p.ngay, 23) AS ngayStr,
        p.loaiThe,
        p.maSoThe,
        p.diemDi,
        p.diemDen,
        p.soHieuXe,
        p.bienKiemSoat,
        p.soCho,
        p.giaHopDong,
        p.phanTramThue,
        p.giaChuaThue,
        p.phanTramChietKhau,
        p.soTienChietKhau,
        p.tongPhaiThu,
        ISNULL(ptInfo.loaiXe, N'') AS loaiXe,
        COALESCE(
          NULLIF(LTRIM(RTRIM(p.phanLoaiCuoc)), ''),
          NULLIF(LTRIM(RTRIM(tt.phanLoaiCuoc)), ''),
          N'Cuốc thường'
        ) AS phanLoaiCuoc
      FROM [data-checker].[dbo].[congNoPhieuTraSau] p WITH (NOLOCK)
      LEFT JOIN [checker-namthang].[dbo].[duLieuTraTruocTraSau] tt WITH (NOLOCK)
        ON p.traTruocTraSauId = tt.id
      OUTER APPLY (
        SELECT TOP 1 LTRIM(RTRIM(pt.loaiXe)) AS loaiXe
        FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
        WHERE LTRIM(RTRIM(pt.soTai)) = LTRIM(RTRIM(p.soHieuXe))
          AND pt.loaiXe IS NOT NULL AND LTRIM(RTRIM(pt.loaiXe)) <> ''
        ORDER BY CASE WHEN pt.ngayXoa IS NULL THEN 0 ELSE 1 END, pt.id DESC
      ) ptInfo
      WHERE ${whereClauses.join(' AND ')}
      ORDER BY p.ngay ASC, p.id ASC
    `);

    const items = (phieuRes.recordset || []).map((r: any) => {
      const giaHopDong = Math.round(Number(r.giaHopDong || 0));
      const giaChuaThue = Math.round(Number(r.giaChuaThue || 0));
      const vat = Math.max(0, giaHopDong - giaChuaThue);
      const soTienChietKhau = Math.round(Number(r.soTienChietKhau || 0));
      const tongPhaiThu = Math.round(Number(r.tongPhaiThu || 0));
      const rawPlc = String(r.phanLoaiCuoc || '').trim();
      const phanLoaiCuoc =
        rawPlc === 'Cuốc hành lý'
          ? 'Cuốc hành lý'
          : rawPlc === 'Cuốc hành khách'
          ? 'Cuốc hành khách'
          : 'Cuốc thường';

      return {
        id: r.id,
        ngay: r.ngayStr || '',
        loaiThe: r.loaiThe || 'QRCODE',
        maSoThe: r.maSoThe || '',
        diemDi: r.diemDi || '',
        diemDen: r.diemDen || '',
        soTai: r.soHieuXe || '',
        bienKiemSoat: r.bienKiemSoat || '',
        soCho: Number(r.soCho || 4),
        giaHopDong,
        giaChuaThue,
        vat,
        phanTramThue: Number(r.phanTramThue ?? congTy.phanTramThue ?? 8),
        phanTramChietKhau: Number(r.phanTramChietKhau ?? congTy.phanTramChietKhau ?? 0),
        soTienChietKhau,
        tongPhaiThu,
        loaiXe: r.loaiXe || '',
        phanLoaiCuoc,
        ghiChu: phanLoaiCuoc,
      };
    });

    return NextResponse.json({
      success: true,
      congTy: {
        id: congTy.id,
        tenCongTyDoiTac: congTy.tenCongTyDoiTac,
        tenKhachSan: congTy.tenKhachSan || '',
        maSoThue: congTy.maSoThue || '',
        diaChi: congTy.diaChi || '',
        phanTramChietKhau: Number(congTy.phanTramChietKhau || 0),
        phanTramThue: Number(congTy.phanTramThue ?? 8),
      },
      items,
    });
  } catch (error: any) {
    console.error('Error in GET /api/cong-no-tra-sau/public:', error);
    return NextResponse.json(
      {
        success: false,
        error: error?.message || 'Lỗi máy chủ khi tải dữ liệu đối chiếu công nợ.',
      },
      { status: 500 }
    );
  }
}
