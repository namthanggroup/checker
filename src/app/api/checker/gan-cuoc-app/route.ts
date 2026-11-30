import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import { refreshAutoMatchSignature } from '@/lib/autoMatchAllSources';

export const dynamic = 'force-dynamic';

function getShiftDateStr(dt: Date | string | null | undefined): string {
  if (!dt) return '';
  const d = dt instanceof Date ? new Date(dt.getTime() - 5 * 3600 * 1000) : new Date(new Date(dt).getTime() - 5 * 3600 * 1000);
  if (isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * API quản lý gán cuốc đồng hồ thô và đổi hình thức thu cho Cuốc xe App Khách Hàng:
 * GET: Tìm kiếm danh sách cuốc xe đồng hồ phù hợp (candidates) để gán cho 1 cuốc App
 * POST: Thực hiện gán, hủy gán hoặc cập nhật trạng thái thu (Thu theo App vs Thu theo Đồng hồ)
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const { searchParams } = new URL(request.url);
    const appId = searchParams.get('appId');
    const search = searchParams.get('search') || '';
    const all = searchParams.get('all') === 'true';

    if (!appId) {
      return NextResponse.json({ success: false, error: 'Thiếu appId' }, { status: 400 });
    }

    const pool = await getDbPool();

    // 1. Lấy thông tin cuốc App
    const appReq = pool.request();
    appReq.input('id', sql.Int, Number(appId));
    const appRes = await appReq.query(`
      SELECT 
        app.*,
        COALESCE(app.bienKiemSoat, pt.bienKiemSoat) AS bienSoXe
      FROM [checker-namthang].[dbo].[duLieuCuocApp] app
      LEFT JOIN [qlpt-namthang].[dbo].[phuongTien] pt
        ON (pt.soTai = app.soTai OR pt.soTai = REPLACE(app.soTai, 'CM', '') OR pt.vehicleCode = app.soTai)
      WHERE app.id = @id
    `);

    const appItem = appRes.recordset[0];
    if (!appItem) {
      return NextResponse.json({ success: false, error: 'Không tìm thấy cuốc xe App' }, { status: 404 });
    }

    const kmApp = Number(appItem.kmApp || 0);
    const orderTime = appItem.thoiGianLenXe ? new Date(appItem.thoiGianLenXe) : (appItem.thoiGianDatXe ? new Date(appItem.thoiGianDatXe) : new Date());

    // Ngưỡng cho phép: 0-5km: 0.5km; 5-20km: 1km; từ 20km đổ lên: 7%
    let nguongChoPhep = 0.5;
    let chuoiChoPhep = '0.5 km';
    if (kmApp >= 20) {
      nguongChoPhep = Number((kmApp * 0.07).toFixed(2));
      chuoiChoPhep = `${nguongChoPhep} km (7%)`;
    } else if (kmApp > 5) {
      nguongChoPhep = 1.0;
      chuoiChoPhep = '1 km';
    }

    // 2. Tìm cuốc đồng hồ đang được gán hiện tại (nếu có)
    let currentDongHo = null;
    if (appItem.cuocDongHoId) {
      const curReq = pool.request();
      curReq.input('dhId', sql.Int, appItem.cuocDongHoId);
      const curRes = await curReq.query(`
        SELECT dh.* FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WHERE dh.id = @dhId
      `);
      currentDongHo = curRes.recordset[0] || null;
    }

    // 3. Tìm các ứng viên cuốc xe đồng hồ phù hợp
    const candidateReq = pool.request();
    candidateReq.input('time', sql.DateTime, orderTime);
    candidateReq.input('soTai', sql.NVarChar, appItem.soTai || '');
    candidateReq.input('bienSo', sql.NVarChar, appItem.bienSoXe || '');
    candidateReq.input('kmApp', sql.Decimal(10, 2), kmApp);

    // Cuốc App của ca nào thì CHỈ DÒ theo báo cáo đồng hồ của ca đó, không dò ca khác
    const targetCa = appItem.caDoiSoat || getShiftDateStr(orderTime);
    let whereClause = '1=1 AND ISNULL(dh.isTruCuoc, 0) = 0';
    if (targetCa) {
      whereClause += ` AND dh.caDoiSoat = @targetCa`;
      candidateReq.input('targetCa', sql.NVarChar(50), targetCa);
    }

    if (search) {
      candidateReq.input('search', sql.NVarChar, `%${search}%`);
      whereClause += ` AND (
        dh.soHieu LIKE @search OR
        dh.bienSo LIKE @search OR
        dh.diemDau LIKE @search OR
        dh.diemCuoi LIKE @search OR
        CAST(dh.id AS NVARCHAR(20)) = @search
      )`;
    } else if (!all) {
      // Mặc định: Lọc theo cùng số tài / biển số trong ca
      const cleanSt = String(appItem.soTai || '').replace(/[-.\s]/g, '').toUpperCase();
      const cleanStNoCm = cleanSt.replace(/^CM/, '');
      const cleanBs = String(appItem.bienSoXe || '').replace(/[-.\s]/g, '').toUpperCase();
      candidateReq.input('cleanSt', sql.NVarChar, cleanSt);
      candidateReq.input('cleanStNoCm', sql.NVarChar, cleanStNoCm);
      candidateReq.input('cleanBs', sql.NVarChar, cleanBs);
      whereClause += ` AND (
        (@cleanSt <> '' AND (dh.cleanSoHieu = @cleanSt OR dh.cleanSoHieu = @cleanStNoCm OR dh.cleanSoHieu = 'CM' + @cleanStNoCm)) OR
        (@cleanBs <> '' AND dh.cleanBienSo = @cleanBs)
      )`;
    }

    const candRes = await candidateReq.query(`
      SELECT
        dh.id,
        dh.soHieu,
        dh.bienSo,
        dh.batDau,
        dh.ketThuc,
        COALESCE(dh.ckBatDau, ck.ckBatDau) AS ckBatDau,
        COALESCE(dh.ckKetThuc, ck.ckKetThuc) AS ckKetThuc,
        ISNULL(dh.kmCoKhach, 0) AS kmCoKhach,
        ISNULL(dh.tongKm, 0) AS tongKm,
        ISNULL(dh.thanhTien, 0) AS thanhTien,
        ISNULL(COALESCE(dh.thoiGianCho, ck.thoiGianCho), 0) AS thoiGianCho,
        COALESCE(dh.thucThu, ck.thucThu) AS thucThu,
        dh.loaiCuoc,
        dh.diemDau,
        dh.diemCuoi,
        dh.maHopDong,
        dh.idCuocApp,
        dh.maCuocApp,
        dh.idXanhSm,
        COALESCE(NULLIF(dh.orderIdXanhSm, ''), xsm_linked.orderId, xsm_linked.maCuocGsm) AS orderIdXanhSm,
        COALESCE(xsm_linked.orderId, xsm_linked.maCuocGsm, NULLIF(dh.orderIdXanhSm, '')) AS xsmOrderId,
        COALESCE(xsm_linked.orderTime, xsm_linked.thoiGianCuoc) AS xsmOrderTime,
        COALESCE(xsm_linked.totalFeeDisplay, xsm_linked.giaGsm, xsm_linked.totalPayDisplay) AS xsmTotalFee,
        COALESCE(xsm_linked.totalPayDisplay, xsm_linked.veViGsm, xsm_linked.giaGsm) AS xsmTotalPay,
        COALESCE(xsm_linked.distance, xsm_linked.kmGsm) AS xsmDistance,
        xsm_linked.paymentMethod AS xsmPaymentMethod,
        xsm_linked.pickUpAddress AS xsmPickUpAddress,
        xsm_linked.dropOffAddress AS xsmDropOffAddress,
        xsm_linked.status AS xsmStatus,
        dh.idCuocVnpay,
        dh.maCuocVnpay,
        ISNULL(dh.isTruCuoc, 0) AS isTruCuoc,
        ABS(DATEDIFF(MINUTE, COALESCE(dh.ckBatDau, ck.ckBatDau, dh.batDau), @time)) AS diffMinutes,
        CAST(ABS(ISNULL(dh.kmCoKhach, 0) - @kmApp) AS DECIMAL(10, 4)) AS diffKm,
        hd_linked.thoiGianBatDau AS hdThoiGianBatDau,
        hd_linked.thoiGianKetThuc AS hdThoiGianKetThuc,
        hd_linked.kmQuyDinh AS hdKmQuyDinh,
        hd_linked.gioChoQuyDinh AS hdGioChoQuyDinh,
        hd_linked.chieuDi AS hdChieuDi,
        hd_linked.loaiHopDong AS hdLoaiHopDong,
        hd_linked.giaHopDong AS hdGiaHopDong,
        hd_linked.diemDon AS hdDiemDon,
        hd_linked.diemTra AS hdDiemTra,
        hd_linked.soCho AS hdSoCho,
        hd_linked.khachDoiTuong AS hdKhachDoiTuong
      FROM (
        SELECT TOP 300 *
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
        WHERE ${whereClause}
        ORDER BY COALESCE(dh.ckBatDau, dh.batDau) ASC, dh.id ASC
      ) dh
      LEFT JOIN [checker-namthang].[dbo].[duLieuHopDongTour] hd_linked WITH (NOLOCK) ON hd_linked.maHopDong = dh.maHopDong
      LEFT JOIN [checker-namthang].[dbo].[duLieuCuocXanhSm] xsm_linked WITH (NOLOCK) ON xsm_linked.id = dh.idXanhSm
      OUTER APPLY (
        SELECT TOP 1 
          c.thoiGianCho, 
          c.thucThu,
          c.batDau AS ckBatDau,
          c.ketThuc AS ckKetThuc
        FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] c WITH (NOLOCK, INDEX(IX_SoLieuCuocKhachChot_Ca_SoHieu_Perf))
        WHERE dh.ckBatDau IS NULL
          AND c.isLatest = 1
          AND c.ngayDoiSoat = TRY_CAST(dh.caDoiSoat AS DATE)
          AND c.cleanSoHieu = dh.cleanSoHieu
          AND (
            ABS(DATEDIFF(MINUTE, dh.batDau, c.batDau)) <= 45
            OR ABS(DATEDIFF(MINUTE, dh.ketThuc, c.ketThuc)) <= 30
            OR (
              ABS(DATEDIFF(MINUTE, dh.ketThuc, c.ketThuc)) <= 90
              AND (
                ABS(ISNULL(dh.thanhTien, 0) - ISNULL(c.thanhTien, 0)) <= 1000
                OR ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(c.kmCoKhach, 0)) <= 0.5
              )
            )
          )
        ORDER BY 
          CASE WHEN ABS(DATEDIFF(MINUTE, dh.ketThuc, c.ketThuc)) <= 5 THEN 0 ELSE 1 END ASC,
          ABS(DATEDIFF(MINUTE, dh.ketThuc, c.ketThuc)) ASC,
          ABS(DATEDIFF(MINUTE, dh.batDau, c.batDau)) ASC
      ) ck
      ORDER BY COALESCE(dh.ckBatDau, ck.ckBatDau, dh.batDau) ASC, dh.id ASC
    `);

    const candidates = candRes.recordset.map((c: any) => {
      const diffKm = Number(c.diffKm || 0);
      const isVuot = diffKm > nguongChoPhep;
      const isCurrent = c.id === appItem.cuocDongHoId;
      const isAssignedToOtherApp = c.idCuocApp != null && c.idCuocApp !== appItem.id;
      const daGanNguonKhac = 
        c.maHopDong ? `Hợp đồng (${c.maHopDong})` :
        c.idXanhSm ? `Xanh SM (${c.xsmOrderId || c.orderIdXanhSm || `#${c.idXanhSm}`})` :
        isAssignedToOtherApp ? `App KH (#${c.idCuocApp})` :
        c.idCuocVnpay ? `VNPAY (#${c.idCuocVnpay})` : null;

      return {
        ...c,
        diffKm,
        isVuot,
        isCurrent,
        isAssignedToOtherApp,
        daGanNguonKhac,
        nguongChoPhep,
        chuoiChoPhep,
      };
    });

    return NextResponse.json({
      success: true,
      appItem,
      currentDongHo,
      candidates,
      nguongChoPhep,
      chuoiChoPhep,
    });
  } catch (error: any) {
    console.error('Error in GET /api/checker/gan-cuoc-app:', error);
    return NextResponse.json({ success: false, error: error?.message || 'Lỗi server' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json().catch(() => ({}));
    const { action, appId, cuocDongHoId, hinhThucThu, ids } = body;

    const pool = await getDbPool();

    // 1. CẬP NHẬT TRẠNG THÁI THU (THU THEO APP vs THU THEO ĐỒNG HỒ)
    if (action === 'update_trang_thai_thu') {
      const targetIds: number[] = Array.isArray(ids) && ids.length > 0 ? ids : (appId ? [Number(appId)] : []);
      if (targetIds.length === 0) {
        return NextResponse.json({ success: false, error: 'Thiếu ID cuốc App cần cập nhật' }, { status: 400 });
      }

      for (const id of targetIds) {
        const itemReq = pool.request();
        itemReq.input('id', sql.Int, id);
        const itemRes = await itemReq.query(`
          SELECT 
            app.*,
            dh.maHopDong AS dhMaHopDong,
            dh.idXanhSm AS dhIdXanhSm,
            dh.idCuocVnpay AS dhIdCuocVnpay,
            dh.kmCoKhach AS dhKmCoKhach,
            dh.soHieu AS dhSoHieu,
            hd.isHuy AS hdIsHuy,
            hd.loaiHopDong AS hdLoaiHopDong,
            hd.soTai AS hdSoTai,
            hd.khuVuc AS hdKhuVuc,
            COALESCE(app.giaDongHo, dh.thanhTien) AS giaDongHoFinal,
            COALESCE(app.giaApp, 0) AS giaAppFinal
          FROM [checker-namthang].[dbo].[duLieuCuocApp] app
          LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh ON dh.id = app.cuocDongHoId
          OUTER APPLY (
            SELECT TOP 1 h.isHuy, h.loaiHopDong, h.soTai, h.khuVuc
            FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
            WHERE h.cuocDongHoId = dh.id OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong)
            ORDER BY ISNULL(h.isHuy, 0) ASC, h.id DESC
          ) hd
          WHERE app.id = @id
        `);
        const row = itemRes.recordset[0];
        if (!row) continue;

        const isChienLuocPq = Boolean(
          /chiến lược|chien luoc/i.test(String(row.hdLoaiHopDong || '')) &&
          (String(row.dhSoHieu || '').toUpperCase().startsWith('PQ') ||
            String(row.soTai || '').toUpperCase().startsWith('PQ') ||
            String(row.hdSoTai || '').toUpperCase().startsWith('PQ') ||
            /phú quốc|phu quoc|^pq$/i.test(String(row.khuVuc || '')) ||
            /phú quốc|phu quoc|^pq$/i.test(String(row.hdKhuVuc || '')))
        );
        const isTinhTheoHopDong = Boolean(
          row.cuocDongHoId &&
          !row.dhIdXanhSm &&
          !row.dhIdCuocVnpay &&
          row.dhMaHopDong &&
          !row.hdIsHuy &&
          (Math.round(Number(row.dhKmCoKhach || 0)) >= 20 || isChienLuocPq)
        );

        if (isTinhTheoHopDong) {
          const upReq = pool.request();
          upReq.input('id', sql.Int, id);
          await upReq.query(`
            UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
            SET 
              kmThucTe = 0,
              giaDongHo = 0,
              chenhLechKm = 0,
              chenhLechChoPhep = NULL,
              isVuotNguongKm = 0,
              doanhThuThucTe = 0
            WHERE id = @id;
          `);
          if (targetIds.length === 1) {
            return NextResponse.json({
              success: false,
              error: 'Cuốc App Khách Hàng này đã bị hủy do có đăng ký hợp đồng hợp lệ trùng cuốc đồng hồ (ưu tiên tính doanh thu theo Hợp đồng).',
            }, { status: 400 });
          }
          continue;
        }

        let targetVuot: boolean;
        if (hinhThucThu === 'THU_DONG_HO') {
          targetVuot = true;
        } else if (hinhThucThu === 'THU_APP') {
          targetVuot = false;
        } else {
          targetVuot = !(row.isVuotNguongKm === true || row.isVuotNguongKm === 1);
        }

        const giaDongHo = Number(row.giaDongHoFinal ?? 0);
        const giaApp = Number(row.giaAppFinal ?? 0);

        if (targetVuot && !row.cuocDongHoId && giaDongHo <= 0) {
          if (targetIds.length === 1) {
            return NextResponse.json({
              success: false,
              error: 'Cuốc xe này chưa có thông tin giá đồng hồ! Vui lòng ghép cuốc xe đồng hồ trước khi chuyển sang Thu theo đồng hồ.',
            }, { status: 400 });
          }
          continue;
        }

        const targetDoanhThu = (!row.cuocDongHoId || row.isQua5h) ? 0 : (targetVuot ? giaDongHo : giaApp);

        const upReq = pool.request();
        upReq.input('id', sql.Int, id);
        upReq.input('isVuot', sql.Bit, targetVuot ? 1 : 0);
        upReq.input('doanhThu', sql.Decimal(18, 2), targetDoanhThu);
        await upReq.query(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
          SET 
            isVuotNguongKm = @isVuot,
            doanhThuThucTe = @doanhThu,
            isManualMatch = 1
          WHERE id = @id;
        `);

        if (row.cuocDongHoId && !row.dhIdXanhSm && !row.dhIdCuocVnpay) {
          const upDh = pool.request();
          upDh.input('dhId', sql.Int, row.cuocDongHoId);
          upDh.input('doanhThu', sql.Decimal(18, 2), targetDoanhThu);
          await upDh.query(`
            UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
            SET doanhThuThucTe = @doanhThu
            WHERE id = @dhId;
          `);
        }
      }

      invalidateCheckerCache();
      return NextResponse.json({
        success: true,
        message: `Đã cập nhật hình thức thu thành công cho ${targetIds.length} cuốc xe App!`,
      });
    }

    // 2. GÁN CUỐC XE ĐỒNG HỒ CHO CUỐC APP
    if (action === 'assign') {
      if (!appId || !cuocDongHoId) {
        return NextResponse.json({ success: false, error: 'Thiếu appId hoặc cuocDongHoId' }, { status: 400 });
      }

      const getReq = pool.request();
      getReq.input('appId', sql.Int, Number(appId));
      getReq.input('dhId', sql.Int, Number(cuocDongHoId));

      const [appRes, dhRes] = await Promise.all([
        getReq.query(`SELECT * FROM [checker-namthang].[dbo].[duLieuCuocApp] WHERE id = @appId`),
        getReq.query(`SELECT * FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WHERE id = @dhId`),
      ]);

      const app = appRes.recordset[0];
      const dh = dhRes.recordset[0];

      if (!app || !dh) {
        return NextResponse.json({ success: false, error: 'Không tìm thấy dữ liệu cuốc xe tương ứng' }, { status: 404 });
      }

      if (dh.isTruCuoc) {
        return NextResponse.json({ success: false, error: 'Cuốc xe này đã được trừ ra khỏi đối soát (isTruCuoc), không thể gán vào cuốc App.' }, { status: 400 });
      }

      // Kiểm tra ràng buộc ca đối soát: Không cho phép gán chéo ca
      const appCa = app.caDoiSoat || getShiftDateStr(app.thoiGianLenXe);
      const dhCa = dh.caDoiSoat || getShiftDateStr(dh.batDau);
      if (appCa && dhCa && appCa !== dhCa) {
        return NextResponse.json(
          { success: false, error: `Cuốc App thuộc ca ${appCa}, nhưng cuốc xe đồng hồ thuộc ca ${dhCa}. Không được gán chéo ca!` },
          { status: 400 }
        );
      }

      const kmApp = Number(app.kmApp || 0);
      const kmDongHo = Number(dh.kmCoKhach || 0);
      const giaDongHo = Number(dh.thanhTien || 0);
      const giaApp = Number(app.giaApp || 0);
      const diffKm = Math.round(Math.abs(kmDongHo - kmApp) * 10000) / 10000;

      let nguongChoPhep = 0.5;
      let chuoiChoPhep = '0.5 km';
      if (kmApp >= 20) {
        nguongChoPhep = Number((kmApp * 0.07).toFixed(2));
        chuoiChoPhep = `${nguongChoPhep} km (7%)`;
      } else if (kmApp > 5) {
        nguongChoPhep = 1.0;
        chuoiChoPhep = '1 km';
      }

      const isVuotNguongKm = diffKm > nguongChoPhep;
      const doanhThuThucTe = isVuotNguongKm ? giaDongHo : giaApp;

      // Giải phóng liên kết cũ nếu cuốc App này trước đó đã gán với cuốc đồng hồ khác
      if (app.cuocDongHoId && app.cuocDongHoId !== dh.id) {
        await pool.request().input('oldDhId', sql.Int, app.cuocDongHoId).query(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
          SET idCuocApp = NULL, maCuocApp = NULL,
              loaiCuoc = CASE 
                WHEN idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM' 
                WHEN idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY' 
                WHEN maHopDong IS NOT NULL THEN N'Cuốc hợp đồng' 
                ELSE N'Cuốc lẻ' 
              END,
              maCuoc = COALESCE(orderIdXanhSm, maCuocVnpay, maHopDong),
              doanhThuThucTe = CASE 
                WHEN idXanhSm IS NOT NULL OR idCuocVnpay IS NOT NULL THEN doanhThuThucTe
                WHEN maHopDong IS NOT NULL THEN CASE 
                  WHEN ISNULL(kmVuot, 0) = 0 AND ISNULL(tongTruyThu, 0) = 0 AND ISNULL(giaHopDong, 0) > 0 AND ROUND(ISNULL(kmCoKhach, 0), 0) < 20 THEN thanhTien
                  ELSE ISNULL(giaHopDong, 0) + ISNULL(tongTruyThu, 0) - ISNULL((SELECT TOP 1 ISNULL(tienKhuyenMai, 0) FROM [checker-namthang].[dbo].[duLieuHopDongTour] WHERE maHopDong = [checker-namthang].[dbo].[duLieuCuocDongHo].maHopDong OR cuocDongHoId = [checker-namthang].[dbo].[duLieuCuocDongHo].id), 0)
                END
                ELSE thanhTien 
              END
          WHERE id = @oldDhId;
        `);
      }

      // Giải phóng nếu cuốc xe đồng hồ này đang gán cho cuốc App khác
      // LƯU Ý: Không giải phóng Hợp đồng vì cho phép gán trùng nếu cùng là 1 cuốc xe thực tế!
      await pool.request().input('dhId', sql.Int, dh.id).input('appId', sql.Int, app.id).query(`
        -- Cuốc App khác
        UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
        SET cuocDongHoId = NULL, kmThucTe = NULL, giaDongHo = NULL, chenhLechKm = NULL,
            chenhLechChoPhep = NULL, isVuotNguongKm = 0, isManualMatch = 0, doanhThuThucTe = ISNULL(giaApp, 0)
        WHERE cuocDongHoId = @dhId AND id <> @appId;
      `);

      // Update duLieuCuocDongHo
      // Thứ tự ưu tiên:
      // - Nếu có Xanh SM: ưu tiên Xanh SM
      // - Nếu có VNPAY: ưu tiên VNPAY
      // - Nếu có Hợp đồng: ưu tiên Hợp đồng (giữ nguyên loaiCuoc = Cuốc hợp đồng và doanhThuThucTe theo HĐ, và các thông số bên App KH về 0)
      // - Ngược lại: loaiCuoc = Cuốc app khách hàng, doanhThuThucTe theo App
      const hasXanh = Boolean(dh.idXanhSm);
      const hasVnp = Boolean(dh.idCuocVnpay);
      const hasHd = Boolean(dh.maHopDong);

      let targetLoaiCuoc = 'Cuốc app khách hàng';
      let targetDoanhThu = doanhThuThucTe;
      let isTinhTheoHopDong = false;

      if (hasXanh) {
        targetLoaiCuoc = 'Cuốc app Xanh SM';
        targetDoanhThu = Number(dh.doanhThuThucTe ?? giaDongHo);
      } else if (hasVnp) {
        targetLoaiCuoc = 'Cuốc app VNPAY';
        targetDoanhThu = Number(dh.doanhThuThucTe ?? giaDongHo);
      } else if (hasHd) {
        targetLoaiCuoc = 'Cuốc hợp đồng';
        const hdCheckRes = await pool.request().input('maHd', sql.NVarChar, dh.maHopDong).query(`
          SELECT TOP 1 isHuy, loaiHopDong, soTai, khuVuc
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] WITH (NOLOCK)
          WHERE maHopDong = @maHd
        `);
        const hdRow = hdCheckRes.recordset[0];
        const isChienLuocPq = Boolean(
          hdRow &&
          /chiến lược|chien luoc/i.test(String(hdRow.loaiHopDong || '')) &&
          (String(dh.soHieu || '').toUpperCase().startsWith('PQ') ||
            String(hdRow.soTai || '').toUpperCase().startsWith('PQ') ||
            /phú quốc|phu quoc|^pq$/i.test(String(hdRow.khuVuc || '')))
        );
        const isHdHuy = Boolean((hdRow && hdRow.isHuy) || (!isChienLuocPq && Math.round(kmDongHo) < 20));
        isTinhTheoHopDong = !isHdHuy;
        targetDoanhThu = isHdHuy ? doanhThuThucTe : Number(dh.doanhThuThucTe ?? giaDongHo);
      }

      // Update duLieuCuocApp
      const upAppReq = pool.request();
      upAppReq.input('appId', sql.Int, app.id);
      upAppReq.input('dhId', sql.Int, dh.id);
      upAppReq.input('kmThucTe', sql.Decimal(10, 2), isTinhTheoHopDong ? 0 : kmDongHo);
      upAppReq.input('giaDongHo', sql.Decimal(18, 2), isTinhTheoHopDong ? 0 : giaDongHo);
      upAppReq.input('chenhLechKm', sql.Decimal(10, 2), isTinhTheoHopDong ? 0 : diffKm);
      upAppReq.input('chenhLechChoPhep', sql.NVarChar, isTinhTheoHopDong ? null : chuoiChoPhep);
      upAppReq.input('isVuotNguongKm', sql.Bit, isTinhTheoHopDong ? 0 : (isVuotNguongKm ? 1 : 0));
      upAppReq.input('doanhThuThucTe', sql.Decimal(18, 2), isTinhTheoHopDong ? 0 : doanhThuThucTe);
      await upAppReq.query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
        SET 
          cuocDongHoId = @dhId,
          kmThucTe = @kmThucTe,
          giaDongHo = @giaDongHo,
          chenhLechKm = @chenhLechKm,
          chenhLechChoPhep = @chenhLechChoPhep,
          isVuotNguongKm = @isVuotNguongKm,
          doanhThuThucTe = @doanhThuThucTe,
          isManualMatch = 1
        WHERE id = @appId;
      `);

      const upDhReq = pool.request();
      upDhReq.input('dhId', sql.Int, dh.id);
      upDhReq.input('appId', sql.Int, app.id);
      upDhReq.input('maCuocApp', sql.NVarChar, app.maCuocApp || String(app.id));
      upDhReq.input('doanhThuThucTe', sql.Decimal(18, 2), targetDoanhThu);
      upDhReq.input('loaiCuoc', sql.NVarChar, targetLoaiCuoc);
      await upDhReq.query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
        SET 
          idCuocApp = @appId,
          maCuocApp = @maCuocApp,
          loaiCuoc = @loaiCuoc,
          maCuoc = COALESCE(orderIdXanhSm, maCuocVnpay, maHopDong, @maCuocApp),
          doanhThuThucTe = @doanhThuThucTe
        WHERE id = @dhId;
      `);

      invalidateCheckerCache();
      return NextResponse.json({
        success: true,
        message: `Đã gán thành công cuốc đồng hồ #${dh.id} cho cuốc App #${app.id}!${isTinhTheoHopDong ? ' (Hủy do có đăng ký hợp đồng - Ưu tiên tính doanh thu theo Hợp đồng)' : ''}`,
      });
    }

    // 3. HỦY GÁN CUỐC XE
    if (action === 'unlink') {
      if (!appId) {
        return NextResponse.json({ success: false, error: 'Thiếu appId' }, { status: 400 });
      }

      const getReq = pool.request();
      getReq.input('appId', sql.Int, Number(appId));
      const appRes = await getReq.query(`SELECT * FROM [checker-namthang].[dbo].[duLieuCuocApp] WHERE id = @appId`);
      const app = appRes.recordset[0];
      if (!app) {
        return NextResponse.json({ success: false, error: 'Không tìm thấy cuốc App' }, { status: 404 });
      }

      const oldDhId = app.cuocDongHoId;

      await pool.request().input('appId', sql.Int, app.id).query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
        SET 
          cuocDongHoId = NULL,
          kmThucTe = NULL,
          giaDongHo = NULL,
          chenhLechKm = NULL,
          chenhLechChoPhep = NULL,
          isVuotNguongKm = 0,
          doanhThuThucTe = 0,
          isManualMatch = 1
        WHERE id = @appId;
      `);

      if (oldDhId) {
        await pool.request().input('dhId', sql.Int, oldDhId).query(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
          SET 
            idCuocApp = NULL,
            maCuocApp = NULL,
            loaiCuoc = CASE 
              WHEN idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
              WHEN idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
              WHEN maHopDong IS NOT NULL THEN N'Cuốc hợp đồng' 
              ELSE N'Cuốc lẻ' 
            END,
            maCuoc = COALESCE(orderIdXanhSm, maCuocVnpay, maHopDong),
            doanhThuThucTe = CASE 
              WHEN idXanhSm IS NOT NULL OR idCuocVnpay IS NOT NULL THEN doanhThuThucTe
              WHEN maHopDong IS NOT NULL THEN CASE 
                WHEN ISNULL(kmVuot, 0) = 0 AND ISNULL(tongTruyThu, 0) = 0 AND ISNULL(giaHopDong, 0) > 0 AND ROUND(ISNULL(kmCoKhach, 0), 0) < 20 THEN thanhTien
                ELSE ISNULL(giaHopDong, 0) + ISNULL(tongTruyThu, 0) - ISNULL((SELECT TOP 1 ISNULL(tienKhuyenMai, 0) FROM [checker-namthang].[dbo].[duLieuHopDongTour] WHERE maHopDong = [checker-namthang].[dbo].[duLieuCuocDongHo].maHopDong OR cuocDongHoId = [checker-namthang].[dbo].[duLieuCuocDongHo].id), 0)
              END
              ELSE thanhTien 
            END
          WHERE id = @dhId;
        `);
      }

      invalidateCheckerCache('unlink-app');
      await refreshAutoMatchSignature(pool, app.caDoiSoat);
      return NextResponse.json({
        success: true,
        message: 'Đã hủy gán cuốc đồng hồ thành công!',
      });
    }

    return NextResponse.json({ success: false, error: 'Hành động không hợp lệ' }, { status: 400 });
  } catch (error: any) {
    console.error('Error in POST /api/checker/gan-cuoc-app:', error);
    return NextResponse.json({ success: false, error: error?.message || 'Lỗi server' }, { status: 500 });
  }
}
