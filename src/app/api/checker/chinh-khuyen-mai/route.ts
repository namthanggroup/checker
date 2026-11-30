import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import { tinhToanTruyThuHopDong } from '@/lib/checkerHopDongCalc';
import { invalidateCheckerCache } from '@/lib/checkerCache';

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const { ids, action, tienKhuyenMai, isGianLan, lyDo } = body;

    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng chọn ít nhất một hợp đồng!' },
        { status: 400 }
      );
    }

    const idList = ids.map((id: any) => Number(id)).filter((id: number) => !isNaN(id) && id > 0);
    if (idList.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Danh sách ID hợp đồng không hợp lệ!' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    const nguoiThucHien = auth?.user?.hoTen || auth?.user?.tenDangNhap || 'Checker Admin';
    const idParams = idList.join(',');

    let targetTienKm: number | null = null;
    let targetIsGianLan = 0;
    let targetLyDo: string | null = null;

    if (action === 'CHINH_VE_0') {
      targetTienKm = 0;
      targetIsGianLan = 1;
      targetLyDo = String(lyDo || 'Phát hiện gian lận: Hủy khuyến mãi BV (đưa về 0 đ)').trim();
    } else if (action === 'TUY_CHINH') {
      targetTienKm = Math.max(0, Number(tienKhuyenMai ?? 0));
      targetIsGianLan = isGianLan ? 1 : (targetTienKm === 0 ? 1 : 0);
      targetLyDo = String(
        lyDo || (targetTienKm === 0 ? 'Phát hiện gian lận: Đưa khuyến mãi về 0 đ' : `Điều chỉnh KM: ${targetTienKm.toLocaleString('vi-VN')} đ`)
      ).trim();
    } else if (action === 'KHOI_PHUC') {
      targetTienKm = null;
      targetIsGianLan = 0;
      targetLyDo = null;
    } else {
      return NextResponse.json(
        { success: false, error: `Hành động '${action}' không hợp lệ!` },
        { status: 400 }
      );
    }

    // 1. Cập nhật bảng duLieuHopDongTour
    const uHdReq = pool.request();
    if (targetTienKm !== null) {
      uHdReq.input('tienKhuyenMai', sql.Decimal(18, 2), targetTienKm);
    }
    uHdReq.input('isGianLan', sql.Bit, targetIsGianLan);
    uHdReq.input('lyDo', sql.NVarChar, targetLyDo);
    uHdReq.input('nguoiThucHien', sql.NVarChar, nguoiThucHien);

    await uHdReq.query(`
      UPDATE [checker-namthang].[dbo].[duLieuHopDongTour]
      SET tienKhuyenMai = ${targetTienKm !== null ? '@tienKhuyenMai' : 'NULL'},
          isGianLan = @isGianLan,
          lyDoHuyKhuyenMai = @lyDo,
          nguoiSuaKhuyenMai = ${action === 'KHOI_PHUC' ? 'NULL' : '@nguoiThucHien'},
          thoiGianSuaKhuyenMai = ${action === 'KHOI_PHUC' ? 'NULL' : 'GETDATE()'}
      WHERE id IN (${idParams})
    `);

    // 2. Với các hợp đồng đã ghép cuốc đồng hồ, tính lại doanh thu thực tế và cập nhật duLieuCuocDongHo
    const linkedCuocsRes = await pool.request().query(`
      SELECT 
        dh.id AS cuocId,
        dh.thanhTien,
        dh.kmCoKhach,
        dh.thoiGianCho,
        dh.batDau,
        dh.ketThuc,
        dh.ckBatDau,
        dh.ckKetThuc,
        dh.thucThu,
        h.id AS hdId,
        h.maHopDong,
        h.giaHopDong,
        h.kmQuyDinh,
        h.gioChoQuyDinh,
        h.soCho,
        h.khachDoiTuong,
        h.thoiGianBatDau,
        h.thoiGianKetThuc,
        h.tienKhuyenMai,
        h.isGianLan,
        h.lyDoHuyKhuyenMai
      FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
      INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh ON dh.id = h.cuocDongHoId
      WHERE h.id IN (${idParams}) AND ISNULL(h.daDoDuoc, 0) = 1
    `);

    for (const r of linkedCuocsRes.recordset) {
      const calc = tinhToanTruyThuHopDong({
        thanhTienDongHo: Number(r.thanhTien || 0),
        kmThucTe: Number(r.kmCoKhach || 0),
        thoiGianChoThucTe: Number(r.thoiGianCho || 0),
        batDau: r.ckBatDau || r.batDau || r.thoiGianBatDau,
        ketThuc: r.ckKetThuc || r.ketThuc || r.thoiGianKetThuc,
        thucThu: r.thucThu != null ? Number(r.thucThu) : null,
        hopDong: {
          maHopDong: r.maHopDong,
          giaHopDong: Number(r.giaHopDong || 0),
          kmQuyDinh: r.kmQuyDinh != null ? Number(r.kmQuyDinh) : null,
          gioChoQuyDinh: r.gioChoQuyDinh != null ? Number(r.gioChoQuyDinh) : null,
          soCho: r.soCho,
          khachDoiTuong: r.khachDoiTuong,
          thoiGianBatDau: r.thoiGianBatDau,
          thoiGianKetThuc: r.thoiGianKetThuc,
          tienKhuyenMai: r.tienKhuyenMai != null ? Number(r.tienKhuyenMai) : null,
          isGianLan: Boolean(r.isGianLan),
          lyDoHuyKhuyenMai: r.lyDoHuyKhuyenMai,
        },
      });

      const uDhReq = pool.request();
      uDhReq.input('cuocId', sql.Int, r.cuocId);
      uDhReq.input('maHopDong', sql.NVarChar, calc.maHopDong || r.maHopDong);
      uDhReq.input('giaHopDong', sql.Decimal(18, 2), calc.giaHopDong);
      uDhReq.input('kmVuot', sql.Decimal(18, 2), calc.kmVuot);
      uDhReq.input('tienTruyThuKm', sql.Decimal(18, 2), calc.tienTruyThuKm);
      uDhReq.input('phutChoVuot', sql.Int, calc.phutChoVuot);
      uDhReq.input('tienTruyThuGioCho', sql.Decimal(18, 2), calc.tienTruyThuGioCho);
      uDhReq.input('tienTruyThuChenhLech', sql.Decimal(18, 2), calc.tienTruyThuChenhLech || 0);
      uDhReq.input('tongTruyThu', sql.Decimal(18, 2), calc.tongTruyThu);
      uDhReq.input('doanhThuThucTe', sql.Decimal(18, 2), calc.doanhThuThucTe);

      await uDhReq.query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
        SET maHopDong = @maHopDong,
            loaiCuoc = N'Cuốc hợp đồng',
            giaHopDong = @giaHopDong,
            kmVuot = @kmVuot,
            tienTruyThuKm = @tienTruyThuKm,
            phutChoVuot = @phutChoVuot,
            tienTruyThuGioCho = @tienTruyThuGioCho,
            tienTruyThuChenhLech = @tienTruyThuChenhLech,
            tongTruyThu = @tongTruyThu,
            doanhThuThucTe = CASE 
              WHEN (idXanhSm IS NOT NULL OR idCuocVnpay IS NOT NULL) THEN doanhThuThucTe
              ELSE @doanhThuThucTe
            END
        WHERE id = @cuocId
      `);
    }

    const actionText =
      action === 'CHINH_VE_0'
        ? `Đã đưa tiền khuyến mãi của ${idList.length} hợp đồng về 0 đ (Phát hiện gian lận)`
        : action === 'TUY_CHINH'
        ? `Đã điều chỉnh tiền khuyến mãi của ${idList.length} hợp đồng thành ${targetTienKm?.toLocaleString('vi-VN')} đ`
        : `Đã khôi phục mức khuyến mãi 15% ban đầu cho ${idList.length} hợp đồng`;

    invalidateCheckerCache();
    return NextResponse.json({
      success: true,
      message: actionText,
      updatedCount: idList.length,
      linkedCuocCount: linkedCuocsRes.recordset.length,
    });
  } catch (error: any) {
    console.error('Error in /api/checker/chinh-khuyen-mai:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi server khi điều chỉnh khuyến mãi' },
      { status: 500 }
    );
  }
}
