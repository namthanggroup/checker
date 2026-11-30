import { buildVehicleScopeConditions, refreshAutoMatchSignature } from '@/lib/autoMatchAllSources';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import sql from 'mssql';
import { dongBoTatCaCuocXeXanhSm } from '@/lib/checkerXanhSmCalc';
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
        { success: false, error: 'Vui lòng chọn ít nhất một cuốc xe Xanh SM!' },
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
    const idParams = idList.join(',');
    const vScope = await buildVehicleScopeConditions(pool, 'duLieuCuocXanhSm', idList);

    if (action === 'CHUYEN_QUA_5H') {
      // 1. Tách ghép nối với cuốc đồng hồ nếu có
      await pool.request().query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
        SET 
          idXanhSm = NULL,
          orderIdXanhSm = NULL,
          loaiCuoc = CASE 
            WHEN maHopDong IS NOT NULL THEN N'Cuốc hợp đồng'
            WHEN idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng'
            WHEN idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
            ELSE N'Cuốc lẻ'
          END,
          maCuoc = COALESCE(maHopDong, maCuocApp, maCuocVnpay),
          doanhThuThucTe = thanhTien
        WHERE id IN (
          SELECT cuocDongHoId FROM [checker-namthang].[dbo].[duLieuCuocXanhSm]
          WHERE id IN (${idParams}) AND cuocDongHoId IS NOT NULL
        );

        UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
        SET 
          cuocDongHoId = NULL,
          kmThucTe = NULL,
          giaDongHo = NULL,
          chenhLechKm = NULL,
          chenhLechChoPhep = NULL,
          isVuotNguongKm = 0,
          isManualMatch = 0,
          doanhThuThucTe = ISNULL(totalFeeDisplay, ISNULL(giaGsm, 0))
        WHERE id IN (${idParams});
      `);

      const updateReq = pool.request();
      updateReq.input('currentShift', sql.VarChar(20), currentShift);
      updateReq.input('targetShift', sql.VarChar(20), targetShift);

      const updateSql = `
        UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
        SET 
          isQua5h = 1,
          ngayGoc = COALESCE(NULLIF(ngayGoc, ''), NULLIF(caDoiSoat, ''), @currentShift),
          caDoiSoat = @targetShift,
          thoiGianChuyenQua5h = GETDATE()
        WHERE id IN (${idParams});
      `;
      await updateReq.query(updateSql);

      // Tự động dò khớp lại đúng xe vừa thao tác cho ca hiện tại và ca đích
      try {
        if (currentShift) {
          await dongBoTatCaCuocXeXanhSm(pool, currentShift, undefined, vScope);
          await refreshAutoMatchSignature(pool, currentShift);
        }
        if (targetShift && targetShift !== currentShift) {
          dongBoTatCaCuocXeXanhSm(pool, targetShift, undefined, vScope)
            .then(() => refreshAutoMatchSignature(pool, targetShift))
            .catch(() => {});
        }
      } catch (syncErr) {
        console.warn('Warning: dongBoTatCaCuocXeXanhSm failed after CHUYEN_QUA_5H:', syncErr);
      }

      invalidateCheckerCache();
      invalidateShiftWorksCache(currentShift);
      return NextResponse.json({
        success: true,
        action: 'CHUYEN_QUA_5H',
        count: idList.length,
        fromShift: currentShift,
        toShift: targetShift,
        message: `Đã chuyển thành công ${idList.length} cuốc app Xanh SM sang ca checker ${targetShift} (App quá 5h)!`,
      });
    } else if (action === 'HUY_QUA_5H') {
      const updateReq = pool.request();
      updateReq.input('currentShift', sql.VarChar(20), currentShift);
      updateReq.input('targetShift', sql.VarChar(20), targetShift);

      const updateSql = `
        UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
        SET 
          isQua5h = 0,
          caDoiSoat = COALESCE(NULLIF(ngayGoc, ''), @targetShift, @currentShift),
          thoiGianChuyenQua5h = NULL
        WHERE id IN (${idParams});
      `;
      await updateReq.query(updateSql);

      try {
        if (currentShift) await dongBoTatCaCuocXeXanhSm(pool, currentShift, undefined, vScope);
        if (targetShift && targetShift !== currentShift) await dongBoTatCaCuocXeXanhSm(pool, targetShift, undefined, vScope);
        await Promise.all([
          currentShift ? refreshAutoMatchSignature(pool, currentShift) : Promise.resolve(),
          targetShift && targetShift !== currentShift ? refreshAutoMatchSignature(pool, targetShift) : Promise.resolve(),
        ]);
      } catch (syncErr) {
        console.warn('Warning: dongBoTatCaCuocXeXanhSm failed after HUY_QUA_5H:', syncErr);
      }

      invalidateCheckerCache();
      invalidateShiftWorksCache(currentShift);
      return NextResponse.json({
        success: true,
        action: 'HUY_QUA_5H',
        count: idList.length,
        message: `Đã chuyển về lại thành công ${idList.length} cuốc app Xanh SM về ca ban đầu!`,
      });
    }

    return NextResponse.json(
      { success: false, error: 'Hành động không hợp lệ (hỗ trợ CHUYEN_QUA_5H hoặc HUY_QUA_5H)' },
      { status: 400 }
    );
  } catch (error: any) {
    console.error('Error in /api/checker/xanh-sm-qua-5h:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi server khi chuyển cuốc app Xanh SM qua 5h' },
      { status: 500 }
    );
  }
}
