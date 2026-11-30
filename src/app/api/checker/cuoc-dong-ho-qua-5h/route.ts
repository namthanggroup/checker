import { refreshAutoMatchSignature } from '@/lib/autoMatchAllSources';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import sql from 'mssql';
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
        { success: false, error: 'Vui lòng chọn ít nhất một cuốc xe đồng hồ!' },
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

    if (action === 'CHUYEN_QUA_5H') {
      const uTransReq = pool.request();
      uTransReq.input('currentShift', sql.VarChar(20), currentShift);
      uTransReq.input('targetShift', sql.VarChar(20), targetShift);

      // 1. Chuyển ca sang ca hôm sau cho tất cả nguồn (Hợp đồng, Xanh SM, App KH, VNPAY) và Cuốc đồng hồ trong 1 SQL batch
      await uTransReq.query(`
        SET NOCOUNT ON;
        DROP TABLE IF EXISTS #TargetDh;

        SELECT id, maHopDong, idXanhSm, idCuocApp, idCuocVnpay
        INTO #TargetDh
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK)
        WHERE id IN (${idParams});

        -- Hợp đồng Tour: Chuyển ca sang targetShift
        IF EXISTS (SELECT 1 FROM #TargetDh WHERE maHopDong IS NOT NULL AND maHopDong <> '')
           OR EXISTS (SELECT 1 FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK) INNER JOIN #TargetDh t ON h.cuocDongHoId = t.id)
        BEGIN
          UPDATE [checker-namthang].[dbo].[duLieuHopDongTour]
          SET 
            isQua5h = 1,
            ngayGoc = COALESCE(NULLIF(ngayGoc, ''), NULLIF(caDoiSoat, ''), @currentShift),
            caDoiSoat = @targetShift,
            thoiGianChuyenQua5h = GETDATE(),
            daDoDuoc = 0,
            cuocDongHoId = NULL
          WHERE cuocDongHoId IN (SELECT id FROM #TargetDh)
             OR (maHopDong IS NOT NULL AND maHopDong <> '' AND maHopDong IN (
                  SELECT maHopDong FROM #TargetDh WHERE maHopDong IS NOT NULL AND maHopDong <> ''
                ));
        END

        -- Xanh SM: Chuyển ca sang targetShift
        IF EXISTS (SELECT 1 FROM #TargetDh WHERE idXanhSm IS NOT NULL)
           OR EXISTS (SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK) INNER JOIN #TargetDh t ON x.cuocDongHoId = t.id)
        BEGIN
          UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
          SET 
            isQua5h = 1,
            ngayGoc = COALESCE(NULLIF(ngayGoc, ''), NULLIF(caDoiSoat, ''), @currentShift),
            caDoiSoat = @targetShift,
            thoiGianChuyenQua5h = GETDATE(),
            cuocDongHoId = NULL,
            kmThucTe = NULL,
            giaDongHo = NULL,
            chenhLechKm = NULL,
            chenhLechChoPhep = NULL,
            isVuotNguongKm = 0,
            isManualMatch = 0,
            doanhThuThucTe = ISNULL(totalPayDisplay, ISNULL(veViGsm, 0))
          WHERE cuocDongHoId IN (SELECT id FROM #TargetDh)
             OR id IN (SELECT idXanhSm FROM #TargetDh WHERE idXanhSm IS NOT NULL);
        END

        -- App Khách Hàng: Chuyển ca sang targetShift
        IF EXISTS (SELECT 1 FROM #TargetDh WHERE idCuocApp IS NOT NULL)
           OR EXISTS (SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK) INNER JOIN #TargetDh t ON a.cuocDongHoId = t.id)
        BEGIN
          UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
          SET 
            isQua5h = 1,
            ngayGoc = COALESCE(NULLIF(ngayGoc, ''), NULLIF(caDoiSoat, ''), @currentShift),
            caDoiSoat = @targetShift,
            thoiGianChuyenQua5h = GETDATE(),
            cuocDongHoId = NULL,
            kmThucTe = NULL,
            giaDongHo = NULL,
            chenhLechKm = NULL,
            chenhLechChoPhep = NULL,
            isVuotNguongKm = 0,
            isManualMatch = 0,
            doanhThuThucTe = ISNULL(giaApp, 0)
          WHERE cuocDongHoId IN (SELECT id FROM #TargetDh)
             OR id IN (SELECT idCuocApp FROM #TargetDh WHERE idCuocApp IS NOT NULL);
        END

        -- VNPAY: Chuyển ca sang targetShift
        IF EXISTS (SELECT 1 FROM #TargetDh WHERE idCuocVnpay IS NOT NULL)
           OR EXISTS (SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocVnpay] v WITH (NOLOCK) INNER JOIN #TargetDh t ON v.cuocDongHoId = t.id)
        BEGIN
          UPDATE [checker-namthang].[dbo].[duLieuCuocVnpay]
          SET 
            isQua5h = 1,
            ngayGoc = COALESCE(NULLIF(ngayGoc, ''), NULLIF(caDoiSoat, ''), @currentShift),
            caDoiSoat = @targetShift,
            thoiGianChuyenQua5h = GETDATE(),
            cuocDongHoId = NULL,
            kmThucTe = NULL,
            giaDongHo = NULL,
            chenhLechKm = NULL,
            chenhLechChoPhep = NULL,
            isVuotNguongKm = 0,
            isManualMatch = 0,
            doanhThuThucTe = ISNULL(veViVnpay, ISNULL(doanhThuVnpay, 0))
          WHERE cuocDongHoId IN (SELECT id FROM #TargetDh)
             OR id IN (SELECT idCuocVnpay FROM #TargetDh WHERE idCuocVnpay IS NOT NULL);
        END

        -- Xóa thông tin ghép nối trên duLieuCuocDongHo, đưa về cuốc lẻ gốc và chuyển ca sang targetShift
        UPDATE dh
        SET 
          dh.maHopDong = NULL,
          dh.giaHopDong = NULL,
          dh.kmVuot = 0,
          dh.tienTruyThuKm = 0,
          dh.phutChoVuot = 0,
          dh.tienTruyThuGioCho = 0,
          dh.tienTruyThuChenhLech = 0,
          dh.tongTruyThu = 0,
          dh.isManualHopDong = 0,
          dh.idXanhSm = NULL,
          dh.orderIdXanhSm = NULL,
          dh.idCuocApp = NULL,
          dh.maCuocApp = NULL,
          dh.idCuocVnpay = NULL,
          dh.maCuocVnpay = NULL,
          dh.loaiCuoc = N'Cuốc lẻ',
          dh.maCuoc = NULL,
          dh.doanhThuThucTe = dh.thanhTien,
          dh.isQua5h = 1,
          dh.ngayGoc = COALESCE(NULLIF(dh.ngayGoc, ''), NULLIF(dh.caDoiSoat, ''), @currentShift),
          dh.caDoiSoat = @targetShift,
          dh.thoiGianChuyenQua5h = GETDATE()
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
        INNER JOIN #TargetDh t ON dh.id = t.id;
      `);

      await refreshAutoMatchSignature(pool, currentShift);
      if (targetShift && targetShift !== currentShift) refreshAutoMatchSignature(pool, targetShift).catch(() => {});
      invalidateCheckerCache();
      invalidateShiftWorksCache(currentShift);
      return NextResponse.json({
        success: true,
        action: 'CHUYEN_QUA_5H',
        count: idList.length,
        fromShift: currentShift,
        toShift: targetShift,
        message: `Đã chuyển thành công ${idList.length} cuốc xe đồng hồ và các cuốc liên quan (Hợp đồng/Xanh SM/App/VNPAY) sang ca checker ${targetShift} (Quá 5h)!`,
      });
    } else if (action === 'HUY_QUA_5H') {
      const updateReq = pool.request();
      updateReq.input('currentShift', sql.VarChar(20), currentShift);
      updateReq.input('targetShift', sql.VarChar(20), targetShift);

      const updateSql = `
        UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
        SET 
          isQua5h = 0,
          caDoiSoat = COALESCE(NULLIF(ngayGoc, ''), @targetShift, @currentShift),
          thoiGianChuyenQua5h = NULL
        WHERE id IN (${idParams});
      `;
      await updateReq.query(updateSql);

      await refreshAutoMatchSignature(pool, currentShift);
      if (targetShift && targetShift !== currentShift) refreshAutoMatchSignature(pool, targetShift).catch(() => {});
      invalidateCheckerCache();
      invalidateShiftWorksCache(currentShift);
      return NextResponse.json({
        success: true,
        action: 'HUY_QUA_5H',
        count: idList.length,
        message: `Đã chuyển về lại thành công ${idList.length} cuốc xe đồng hồ về ca ban đầu!`,
      });
    }

    return NextResponse.json(
      { success: false, error: 'Hành động không hợp lệ (hỗ trợ CHUYEN_QUA_5H hoặc HUY_QUA_5H)' },
      { status: 400 }
    );
  } catch (error: any) {
    console.error('Error in /api/checker/cuoc-dong-ho-qua-5h:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi server khi chuyển cuốc xe đồng hồ qua 5h' },
      { status: 500 }
    );
  }
}
