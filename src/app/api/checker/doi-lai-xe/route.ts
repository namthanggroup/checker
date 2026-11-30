import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import {
  normalizeDriverCode,
  stripDriverCodeB,
  sqlNormalizeDriverCode,
} from '@/lib/driverCodeNormalizer';

export const dynamic = 'force-dynamic';

/**
 * GET: Tìm kiếm gợi ý lái xe từ danh sách nhân sự và danh sách lên ca
 * Query params:
 * - q: từ khóa tìm kiếm (họ tên, mã nhân viên, SĐT)
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const q = (searchParams.get('q') || '').trim();

    const pool = await getDbPool();
    const req = pool.request();

    let query = '';
    if (q) {
      const qNoB = stripDriverCodeB(q);
      const qNorm = normalizeDriverCode(q);
      req.input('q', sql.NVarChar, `%${q}%`);
      req.input('qNoB', sql.NVarChar, qNoB ? `%${qNoB}%` : '');
      req.input('qNorm', sql.NVarChar, qNorm ? `%${qNorm}%` : '');
      query = `
        SELECT TOP 25 *
        FROM (
          SELECT DISTINCT 
            ${sqlNormalizeDriverCode('maTaiXe')} AS maTaiXe, 
            hoTenTaiXe, 
            sdtTaiXe,
            'DANH_SACH_LEN_CA' AS nguon
          FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa]
          WHERE hoTenTaiXe IS NOT NULL AND hoTenTaiXe <> ''
            AND (
              hoTenTaiXe LIKE @q
              OR maTaiXe LIKE @q
              OR (@qNorm <> '' AND maTaiXe LIKE @qNorm)
              OR (@qNoB <> '' AND maTaiXe LIKE @qNoB)
              OR sdtTaiXe LIKE @q
            )
          UNION
          SELECT DISTINCT 
            ${sqlNormalizeDriverCode('maNhanVien')} AS maTaiXe, 
            hoTen AS hoTenTaiXe, 
            soDienThoai AS sdtTaiXe,
            'NHAN_VIEN' AS nguon
          FROM [nhansu-namthang].[dbo].[nhanVien]
          WHERE hoTen IS NOT NULL AND hoTen <> ''
            AND (khoiNhanSu IS NULL OR khoiNhanSu <> N'VĂN PHÒNG')
            AND (
              hoTen LIKE @q
              OR maNhanVien LIKE @q
              OR (@qNoB <> '' AND maNhanVien LIKE @qNoB)
              OR (@qNorm <> '' AND maNhanVien LIKE @qNorm)
              OR soDienThoai LIKE @q
            )
        ) combined
        ORDER BY hoTenTaiXe ASC
      `;
    } else {
      query = `
        SELECT TOP 25 *
        FROM (
          SELECT DISTINCT 
            ${sqlNormalizeDriverCode('maTaiXe')} AS maTaiXe, 
            hoTenTaiXe, 
            sdtTaiXe,
            'DANH_SACH_LEN_CA' AS nguon
          FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa]
          WHERE hoTenTaiXe IS NOT NULL AND hoTenTaiXe <> ''
          UNION
          SELECT DISTINCT 
            ${sqlNormalizeDriverCode('maNhanVien')} AS maTaiXe, 
            hoTen AS hoTenTaiXe, 
            soDienThoai AS sdtTaiXe,
            'NHAN_VIEN' AS nguon
          FROM [nhansu-namthang].[dbo].[nhanVien]
          WHERE hoTen IS NOT NULL AND hoTen <> ''
            AND (khoiNhanSu IS NULL OR khoiNhanSu <> N'VĂN PHÒNG')
            AND (trangThai = N'HOẠT ĐỘNG' OR trangThai IS NULL)
        ) combined
        ORDER BY hoTenTaiXe ASC
      `;
    }

    const res = await req.query(query);
    return NextResponse.json({
      success: true,
      data: res.recordset || [],
    });
  } catch (error: any) {
    console.error('Error fetching driver suggestions:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Lỗi khi tìm kiếm lái xe' },
      { status: 500 }
    );
  }
}

/**
 * POST: Cập nhật hoặc khôi phục thông tin lái xe cho các cuốc xe đồng hồ
 * Request body:
 * - ids: number[] (danh sách ID cuốc xe duLieuCuocDongHo)
 * - action: 'UPDATE' | 'RESET'
 * - maTaiXe?: string
 * - hoTenTaiXe?: string
 * - ghiChu?: string
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const { ids, action, maTaiXe, hoTenTaiXe, ghiChu } = body;

    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng chọn ít nhất một cuốc xe cần thao tác!' },
        { status: 400 }
      );
    }

    const validIds = ids.map((id: any) => Number(id)).filter((id: number) => !isNaN(id) && id > 0);
    if (validIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Danh sách ID cuốc xe không hợp lệ!' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    const idListStr = validIds.join(',');

    if (action === 'RESET') {
      // Khôi phục về chế độ dò tự động theo ca xe
      await pool.request().query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
        SET 
          maTaiXe = NULL,
          hoTenTaiXe = NULL,
          ghiChuLaiXe = NULL,
          doanhThuThucTe = CASE WHEN ISNULL(doanhThuThucTe, 0) = 0 AND ISNULL(isTruCuoc, 0) = 0 THEN thanhTien ELSE doanhThuThucTe END,
          isManualDriver = 0
        WHERE id IN (${idListStr})
      `);

      invalidateCheckerCache();
      return NextResponse.json({
        success: true,
        message: `Đã khôi phục đối chiếu tự động cho ${validIds.length} cuốc xe!`,
        affected: validIds.length,
      });
    }

    if (action === 'XUONG_CA') {
      // Xác nhận xe xuống ca (không checker - không tính doanh thu)
      const finalGhiChu = String(ghiChu || 'Xác nhận xe xuống ca (Không checker - Không tính doanh thu)').trim();
      const xuongCaReq = pool.request();
      xuongCaReq.input('ghiChu', sql.NVarChar, finalGhiChu);

      await xuongCaReq.query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
        SET 
          hoTenTaiXe = N'Xuống ca',
          maTaiXe = NULL,
          ghiChuLaiXe = @ghiChu,
          doanhThuThucTe = 0,
          isManualDriver = 1
        WHERE id IN (${idListStr})
      `);

      invalidateCheckerCache();
      return NextResponse.json({
        success: true,
        message: `Đã xác nhận Xe Xuống Ca (Không checker - Không tính doanh thu) cho ${validIds.length} cuốc xe!`,
        affected: validIds.length,
      });
    }

    // UPDATE: Gán thông tin lái xe mới cho cuốc xe
    const finalHoTen = String(hoTenTaiXe || '').trim();
    const finalMa = normalizeDriverCode(maTaiXe);
    const finalGhiChu = String(ghiChu || '').trim();

    if (!finalHoTen) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng nhập họ và tên lái xe!' },
        { status: 400 }
      );
    }

    const updateReq = pool.request();
    updateReq.input('hoTen', sql.NVarChar, finalHoTen);
    updateReq.input('ma', sql.NVarChar, finalMa || null);
    updateReq.input('ghiChu', sql.NVarChar, finalGhiChu || null);

    await updateReq.query(`
      UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
      SET 
        hoTenTaiXe = @hoTen,
        maTaiXe = @ma,
        ghiChuLaiXe = @ghiChu,
        doanhThuThucTe = CASE WHEN ISNULL(doanhThuThucTe, 0) = 0 AND ISNULL(isTruCuoc, 0) = 0 THEN thanhTien ELSE doanhThuThucTe END,
        isManualDriver = 1
      WHERE id IN (${idListStr})
    `);

    invalidateCheckerCache();
    return NextResponse.json({
      success: true,
      message: `Đã cập nhật lái xe (${finalHoTen}${finalMa ? ` - ${finalMa}` : ''}) cho ${validIds.length} cuốc xe!`,
      affected: validIds.length,
    });
  } catch (error: any) {
    console.error('Error updating driver for trips:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Lỗi khi cập nhật thông tin lái xe' },
      { status: 500 }
    );
  }
}
