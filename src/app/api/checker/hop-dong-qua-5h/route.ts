import { buildVehicleScopeConditions, refreshAutoMatchSignature } from '@/lib/autoMatchAllSources';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import sql from 'mssql';
import { dongBoTatCaCuocXeHopDong } from '@/lib/checkerHopDongCalc';
import { invalidateCheckerCache } from '@/lib/checkerCache';

// Helper: tính ngày kế tiếp (YYYY-MM-DD)
function getNextShiftDate(dateStr: string): string {
  if (!dateStr || !dateStr.includes('-')) {
    const today = new Date();
    today.setDate(today.getDate() + 1);
    return today.toISOString().slice(0, 10);
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const next = new Date(y, m - 1, d + 1);
  const ny = next.getFullYear();
  const nm = String(next.getMonth() + 1).padStart(2, '0');
  const nd = String(next.getDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { ids, action, ngayHienTai, ngayMoi } = body;

    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng chọn ít nhất một hợp đồng!' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    const idList = ids.map((id: any) => Number(id)).filter((id: number) => !isNaN(id));

    if (idList.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Danh sách ID không hợp lệ!' },
        { status: 400 }
      );
    }

    const currentShift = ngayHienTai || '2026-10-06';
    const targetShift = ngayMoi || getNextShiftDate(currentShift);
    const vScope = await buildVehicleScopeConditions(pool, 'duLieuHopDongTour', idList);

    if (action === 'CHUYEN_QUA_5H') {
      const idParams = idList.join(',');

      // 1. Tách ghép nối triệt để tất cả các cuốc xe đồng hồ liên quan (theo cuocDongHoId hoặc theo maHopDong):
      // Đưa các cuốc xe đồng hồ này về trạng thái cuốc bình thường (không còn gán mã HĐ, không còn truy thu)
      await pool.request().query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
        SET maHopDong = NULL,
            maCuoc = NULL,
            giaHopDong = NULL,
            kmVuot = 0,
            tienTruyThuKm = 0,
            phutChoVuot = 0,
            tienTruyThuGioCho = 0,
            tienTruyThuChenhLech = 0,
            tongTruyThu = 0,
            doanhThuThucTe = thanhTien,
            isManualHopDong = 0,
            loaiCuoc = NULL
        WHERE maHopDong IN (
          SELECT maHopDong FROM [checker-namthang].[dbo].[duLieuHopDongTour] WHERE id IN (${idParams}) AND maHopDong IS NOT NULL
        ) OR id IN (
          SELECT cuocDongHoId FROM [checker-namthang].[dbo].[duLieuHopDongTour] WHERE id IN (${idParams}) AND cuocDongHoId IS NOT NULL
        );
      `);

      // 2. Cập nhật hợp đồng: chuyển sang ca ngày tiếp theo, đánh dấu isQua5h = 1, xóa cuocDongHoId = NULL, daDoDuoc = 0
      const updateReq = pool.request();
      updateReq.input('currentShift', sql.VarChar(20), currentShift);
      updateReq.input('targetShift', sql.VarChar(20), targetShift);

      const updateSql = `
        UPDATE [checker-namthang].[dbo].[duLieuHopDongTour]
        SET 
          isQua5h = 1,
          ngayGoc = COALESCE(NULLIF(ngayGoc, ''), NULLIF(caDoiSoat, ''), @currentShift),
          caDoiSoat = @targetShift,
          thoiGianChuyenQua5h = GETDATE(),
          daDoDuoc = 0,
          cuocDongHoId = NULL,
          ghiChu = REPLACE(REPLACE(ghiChu, N'; Hủy do không đủ 20km', ''), N'Hủy do không đủ 20km', '')
        WHERE id IN (${idParams});
      `;
      await updateReq.query(updateSql);

      // Tự động dò và ghép cuốc xe đồng hồ cho cả ca hiện tại và ca đích vừa chuyển sang
      try {
        await dongBoTatCaCuocXeHopDong(pool, currentShift, null, vScope);
        await refreshAutoMatchSignature(pool, currentShift);
        if (targetShift && targetShift !== currentShift) {
          dongBoTatCaCuocXeHopDong(pool, targetShift, null, vScope)
            .then(() => refreshAutoMatchSignature(pool, targetShift))
            .catch(() => {});
        }
      } catch (syncErr) {
        console.error('Lỗi khi tự động dò lại sau khi chuyển hợp đồng qua 5h:', syncErr);
      }

      invalidateCheckerCache();
      invalidateShiftWorksCache(currentShift);
      return NextResponse.json({
        success: true,
        action: 'CHUYEN_QUA_5H',
        count: idList.length,
        fromShift: currentShift,
        toShift: targetShift,
        message: `Đã chuyển thành công ${idList.length} hợp đồng sang ca checker ${targetShift} (Hợp đồng qua 5h)!`,
      });
    } else if (action === 'HUY_QUA_5H') {
      // Hoàn tác: trả về ca ban đầu (ngayGoc hoặc targetShift chỉ định)
      const updateReq = pool.request();
      updateReq.input('currentShift', sql.VarChar(20), currentShift);
      updateReq.input('targetShift', sql.VarChar(20), targetShift);

      const idParams = idList.join(',');
      const updateSql = `
        UPDATE [checker-namthang].[dbo].[duLieuHopDongTour]
        SET 
          isQua5h = 0,
          caDoiSoat = COALESCE(NULLIF(ngayGoc, ''), @targetShift, @currentShift),
          thoiGianChuyenQua5h = NULL
        WHERE id IN (${idParams});
      `;
      await updateReq.query(updateSql);

      // Tự động dò và tính toán lại hợp đồng đối soát cho ca hiện tại và ca được trả về
      try {
        await dongBoTatCaCuocXeHopDong(pool, currentShift, null, vScope);
        if (targetShift && targetShift !== currentShift) {
          await dongBoTatCaCuocXeHopDong(pool, targetShift, null, vScope);
        }
        await Promise.all([
          refreshAutoMatchSignature(pool, currentShift),
          targetShift && targetShift !== currentShift ? refreshAutoMatchSignature(pool, targetShift) : Promise.resolve(),
        ]);
      } catch (syncErr) {
        console.error('Lỗi khi tự động dò lại sau khi hoàn tác qua 5h:', syncErr);
      }

      invalidateCheckerCache();
      invalidateShiftWorksCache(currentShift);
      return NextResponse.json({
        success: true,
        action: 'HUY_QUA_5H',
        count: idList.length,
        message: `Đã chuyển về lại thành công ${idList.length} hợp đồng về ca ban đầu!`,
      });
    }

    return NextResponse.json(
      { success: false, error: 'Hành động không hợp lệ (hỗ trợ CHUYEN_QUA_5H hoặc HUY_QUA_5H)' },
      { status: 400 }
    );
  } catch (error: any) {
    console.error('Error in /api/checker/hop-dong-qua-5h:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi server khi chuyển hợp đồng qua 5h' },
      { status: 500 }
    );
  }
}
