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
 * API quản lý gán cuốc đồng hồ thô và đổi hình thức thu cho Cuốc xe VNPAY:
 * GET: Tìm kiếm danh sách cuốc xe đồng hồ phù hợp (candidates) để gán cho 1 cuốc VNPAY
 * POST: Thực hiện gán, hủy gán hoặc cập nhật trạng thái thu (Thu theo VNPAY vs Thu theo Đồng hồ)
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const { searchParams } = new URL(request.url);
    const vnpayId = searchParams.get('vnpayId');
    const search = searchParams.get('search') || '';
    const all = searchParams.get('all') === 'true';

    if (!vnpayId) {
      return NextResponse.json({ success: false, error: 'Thiếu vnpayId' }, { status: 400 });
    }

    const pool = await getDbPool();

    // 1. Lấy thông tin cuốc VNPAY
    const vnpReq = pool.request();
    vnpReq.input('id', sql.Int, Number(vnpayId));
    const vnpRes = await vnpReq.query(`
      SELECT 
        vnp.*,
        COALESCE(vnp.bienKiemSoat, pt.bienKiemSoat) AS bienSoXe
      FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp
      LEFT JOIN [qlpt-namthang].[dbo].[phuongTien] pt
        ON (pt.soTai = vnp.soTai OR pt.soTai = REPLACE(vnp.soTai, 'CM', '') OR pt.vehicleCode = vnp.soTai)
      WHERE vnp.id = @id
    `);

    const vnpItem = vnpRes.recordset[0];
    if (!vnpItem) {
      return NextResponse.json({ success: false, error: 'Không tìm thấy cuốc xe VNPAY' }, { status: 404 });
    }

    const kmVnpay = Number(vnpItem.kmVnpay || 0);
    const orderTime = vnpItem.thoiGianPhatSinh ? new Date(vnpItem.thoiGianPhatSinh) : (vnpItem.thoiGianGiaoDich ? new Date(vnpItem.thoiGianGiaoDich) : new Date());

    // Ngưỡng cho phép: 0-5km: 0.5km; 5-20km: 1km; từ 20km đổ lên: 7%
    let nguongChoPhep = 0.5;
    let chuoiChoPhep = '0.5 km';
    if (kmVnpay >= 20) {
      nguongChoPhep = Number((kmVnpay * 0.07).toFixed(2));
      chuoiChoPhep = `${nguongChoPhep} km (7%)`;
    } else if (kmVnpay > 5) {
      nguongChoPhep = 1.0;
      chuoiChoPhep = '1 km';
    }

    // 2. Tìm cuốc đồng hồ đang được gán hiện tại (nếu có)
    let currentDongHo = null;
    if (vnpItem.cuocDongHoId) {
      const curReq = pool.request();
      curReq.input('dhId', sql.Int, vnpItem.cuocDongHoId);
      const curRes = await curReq.query(`
        SELECT dh.* FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WHERE dh.id = @dhId
      `);
      currentDongHo = curRes.recordset[0] || null;
    }

    // 3. Tìm các ứng viên cuốc xe đồng hồ phù hợp
    const candidateReq = pool.request();
    candidateReq.input('time', sql.DateTime, orderTime);
    candidateReq.input('soTai', sql.NVarChar, vnpItem.soTai || '');
    candidateReq.input('bienSo', sql.NVarChar, vnpItem.bienSoXe || '');
    candidateReq.input('kmVnpay', sql.Decimal(10, 2), kmVnpay);

    // Cuốc VNPAY của ca nào thì CHỈ DÒ theo báo cáo đồng hồ của ca đó, không dò ca khác
    const targetCa = vnpItem.caDoiSoat || getShiftDateStr(orderTime);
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
      const cleanSt = String(vnpItem.soTai || '').replace(/[-.\s]/g, '').toUpperCase();
      const cleanStNoCm = cleanSt.replace(/^CM/, '');
      const cleanBs = String(vnpItem.bienSoXe || '').replace(/[-.\s]/g, '').toUpperCase();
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
        dh.idCuocVnpay,
        dh.maCuocVnpay,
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
        ISNULL(dh.isTruCuoc, 0) AS isTruCuoc,
        ABS(DATEDIFF(MINUTE, COALESCE(dh.ckBatDau, ck.ckBatDau, dh.batDau), @time)) AS diffMinutes,
        CAST(ABS(ISNULL(dh.kmCoKhach, 0) - @kmVnpay) AS DECIMAL(10, 4)) AS diffKm,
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
      const isCurrent = c.id === vnpItem.cuocDongHoId;
      const isAssignedToOtherVnpay = c.idCuocVnpay != null && c.idCuocVnpay !== vnpItem.id;
      const daGanNguonKhac = 
        c.maHopDong ? `Hợp đồng (${c.maHopDong})` :
        c.idXanhSm ? `Xanh SM (${c.xsmOrderId || c.orderIdXanhSm || `#${c.idXanhSm}`})` :
        c.idCuocApp ? `App KH (#${c.idCuocApp})` :
        isAssignedToOtherVnpay ? `VNPAY (#${c.idCuocVnpay})` : null;

      return {
        ...c,
        diffKm,
        isVuot,
        isCurrent,
        isAssignedToOtherVnpay,
        daGanNguonKhac,
        nguongChoPhep,
        chuoiChoPhep,
      };
    });

    return NextResponse.json({
      success: true,
      vnpItem,
      currentDongHo,
      candidates,
      nguongChoPhep,
      chuoiChoPhep,
    });
  } catch (error: any) {
    console.error('Error in GET /api/checker/gan-cuoc-vnpay:', error);
    return NextResponse.json({ success: false, error: error?.message || 'Lỗi server' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json().catch(() => ({}));
    const { action, vnpayId, cuocDongHoId, hinhThucThu, ids } = body;

    const pool = await getDbPool();

    // 1. CẬP NHẬT TRẠNG THÁI THU (THU THEO VNPAY vs THU THEO ĐỒNG HỒ)
    if (action === 'update_trang_thai_thu') {
      const targetIds: number[] = Array.isArray(ids) && ids.length > 0 ? ids : (vnpayId ? [Number(vnpayId)] : []);
      if (targetIds.length === 0) {
        return NextResponse.json({ success: false, error: 'Thiếu ID cuốc VNPAY cần cập nhật' }, { status: 400 });
      }

      for (const id of targetIds) {
        const itemReq = pool.request();
        itemReq.input('id', sql.Int, id);
        const itemRes = await itemReq.query(`
          SELECT 
            vnp.*,
            COALESCE(vnp.giaDongHo, dh.thanhTien) AS giaDongHoFinal,
            COALESCE(vnp.veViVnpay, vnp.doanhThuVnpay, 0) AS giaVnpayFinal
          FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp
          LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh ON dh.id = vnp.cuocDongHoId
          WHERE vnp.id = @id
        `);
        const row = itemRes.recordset[0];
        if (!row) continue;

        let targetVuot: boolean;
        if (hinhThucThu === 'THU_DONG_HO') {
          targetVuot = true;
        } else if (hinhThucThu === 'THU_APP') {
          targetVuot = false;
        } else {
          targetVuot = !(row.isVuotNguongKm === true || row.isVuotNguongKm === 1);
        }

        const giaDongHo = Number(row.giaDongHoFinal ?? 0);
        const giaVnpay = Number(row.giaVnpayFinal ?? 0);

        if (targetVuot && !row.cuocDongHoId && giaDongHo <= 0) {
          if (targetIds.length === 1) {
            return NextResponse.json({
              success: false,
              error: 'Cuốc xe này chưa có thông tin giá đồng hồ! Vui lòng ghép cuốc xe đồng hồ trước khi chuyển sang Thu theo đồng hồ.',
            }, { status: 400 });
          }
          continue;
        }

        const targetDoanhThu = (!row.cuocDongHoId || row.isQua5h) ? 0 : (targetVuot ? giaDongHo : giaVnpay);

        const upReq = pool.request();
        upReq.input('id', sql.Int, id);
        upReq.input('isVuot', sql.Bit, targetVuot ? 1 : 0);
        upReq.input('doanhThu', sql.Decimal(18, 2), targetDoanhThu);
        await upReq.query(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocVnpay]
          SET 
            isVuotNguongKm = @isVuot,
            doanhThuThucTe = @doanhThu,
            isManualMatch = 1
          WHERE id = @id;
        `);

        if (row.cuocDongHoId) {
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
        message: `Đã cập nhật hình thức thu thành công cho ${targetIds.length} cuốc xe VNPAY!`,
      });
    }

    // 2. GÁN CUỐC XE ĐỒNG HỒ CHO CUỐC VNPAY
    if (action === 'assign') {
      if (!vnpayId || !cuocDongHoId) {
        return NextResponse.json({ success: false, error: 'Thiếu vnpayId hoặc cuocDongHoId' }, { status: 400 });
      }

      const getReq = pool.request();
      getReq.input('vnpayId', sql.Int, Number(vnpayId));
      getReq.input('dhId', sql.Int, Number(cuocDongHoId));

      const [vnpRes, dhRes] = await Promise.all([
        getReq.query(`SELECT * FROM [checker-namthang].[dbo].[duLieuCuocVnpay] WHERE id = @vnpayId`),
        getReq.query(`SELECT * FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WHERE id = @dhId`),
      ]);

      const vnp = vnpRes.recordset[0];
      const dh = dhRes.recordset[0];

      if (!vnp || !dh) {
        return NextResponse.json({ success: false, error: 'Không tìm thấy dữ liệu cuốc xe tương ứng' }, { status: 404 });
      }

      if (dh.isTruCuoc) {
        return NextResponse.json({ success: false, error: 'Cuốc xe này đã được trừ ra khỏi đối soát (isTruCuoc), không thể gán vào cuốc VNPAY.' }, { status: 400 });
      }

      // Kiểm tra ràng buộc ca đối soát: Không cho phép gán chéo ca
      const vnpCa = vnp.caDoiSoat || getShiftDateStr(vnp.thoiGianPhatSinh);
      const dhCa = dh.caDoiSoat || getShiftDateStr(dh.batDau);
      if (vnpCa && dhCa && vnpCa !== dhCa) {
        return NextResponse.json(
          { success: false, error: `Cuốc VNPAY thuộc ca ${vnpCa}, nhưng cuốc xe đồng hồ thuộc ca ${dhCa}. Không được gán chéo ca!` },
          { status: 400 }
        );
      }

      const kmVnpay = Number(vnp.kmVnpay || 0);
      const kmDongHo = Number(dh.kmCoKhach || 0);
      const giaDongHo = Number(dh.thanhTien || 0);
      const giaVnpay = Number(vnp.veViVnpay || vnp.doanhThuVnpay || 0);
      const diffKm = Math.round(Math.abs(kmDongHo - kmVnpay) * 10000) / 10000;

      let nguongChoPhep = 0.5;
      let chuoiChoPhep = '0.5 km';
      if (kmVnpay >= 20) {
        nguongChoPhep = Number((kmVnpay * 0.07).toFixed(2));
        chuoiChoPhep = `${nguongChoPhep} km (7%)`;
      } else if (kmVnpay > 5) {
        nguongChoPhep = 1.0;
        chuoiChoPhep = '1 km';
      }

      const isVuotNguongKm = diffKm > nguongChoPhep;
      const doanhThuThucTe = isVuotNguongKm ? giaDongHo : giaVnpay;

      // Giải phóng liên kết cũ nếu cuốc VNPAY này trước đó đã gán với cuốc đồng hồ khác
      if (vnp.cuocDongHoId && vnp.cuocDongHoId !== dh.id) {
        await pool.request().input('oldDhId', sql.Int, vnp.cuocDongHoId).query(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
          SET idCuocVnpay = NULL, maCuocVnpay = NULL,
              loaiCuoc = CASE 
                WHEN idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
                WHEN maHopDong IS NOT NULL THEN N'Cuốc hợp đồng' 
                WHEN idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng' 
                ELSE N'Cuốc lẻ' 
              END,
              maCuoc = COALESCE(orderIdXanhSm, maHopDong, maCuocApp),
              doanhThuThucTe = CASE 
                WHEN idXanhSm IS NOT NULL THEN doanhThuThucTe
                WHEN maHopDong IS NOT NULL THEN CASE 
                  WHEN ISNULL(kmVuot, 0) = 0 AND ISNULL(tongTruyThu, 0) = 0 AND ISNULL(giaHopDong, 0) > 0 AND ROUND(ISNULL(kmCoKhach, 0), 0) < 20 AND soHieu NOT LIKE 'PQ%' THEN thanhTien
                  ELSE ISNULL(giaHopDong, 0) + ISNULL(tongTruyThu, 0) - ISNULL((SELECT TOP 1 ISNULL(tienKhuyenMai, 0) FROM [checker-namthang].[dbo].[duLieuHopDongTour] WHERE maHopDong = [checker-namthang].[dbo].[duLieuCuocDongHo].maHopDong OR cuocDongHoId = [checker-namthang].[dbo].[duLieuCuocDongHo].id), 0)
                END
                WHEN idCuocApp IS NOT NULL THEN COALESCE(
                  (SELECT TOP 1 NULLIF(a.doanhThuThucTe, 0) FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK) WHERE a.id = [checker-namthang].[dbo].[duLieuCuocDongHo].idCuocApp OR a.cuocDongHoId = [checker-namthang].[dbo].[duLieuCuocDongHo].id),
                  thanhTien
                )
                ELSE thanhTien 
              END
          WHERE id = @oldDhId;

          UPDATE h
          SET h.ghiChu = NULLIF(LTRIM(RTRIM(
            REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc VNPAY', N''), N'Huỷ do trùng cuốc VNPAY', N''), N'; Hủy do trùng cuốc VNPAY', N''), N'Hủy do trùng cuốc VNPAY', N'')
          )), N'')
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh ON dh.id = @oldDhId
          WHERE h.cuocDongHoId = @oldDhId OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong);
        `);
      }

      // Giải phóng nếu cuốc xe đồng hồ này đang gán cho cuốc VNPAY khác
      // LƯU Ý: Không giải phóng Hợp đồng vì cho phép gán trùng nếu cùng là 1 cuốc xe thực tế!
      await pool.request().input('dhId', sql.Int, dh.id).input('vnpayId', sql.Int, vnp.id).query(`
        -- Cuốc VNPAY khác
        UPDATE [checker-namthang].[dbo].[duLieuCuocVnpay]
        SET cuocDongHoId = NULL, kmThucTe = NULL, giaDongHo = NULL, chenhLechKm = NULL,
            chenhLechChoPhep = NULL, isVuotNguongKm = 0, isManualMatch = 0, doanhThuThucTe = ISNULL(veViVnpay, ISNULL(doanhThuVnpay, 0))
        WHERE cuocDongHoId = @dhId AND id <> @vnpayId;
      `);

      // Update duLieuCuocVnpay
      const upVnpReq = pool.request();
      upVnpReq.input('vnpayId', sql.Int, vnp.id);
      upVnpReq.input('dhId', sql.Int, dh.id);
      upVnpReq.input('kmThucTe', sql.Decimal(10, 2), kmDongHo);
      upVnpReq.input('giaDongHo', sql.Decimal(18, 2), giaDongHo);
      upVnpReq.input('chenhLechKm', sql.Decimal(10, 2), diffKm);
      upVnpReq.input('chenhLechChoPhep', sql.NVarChar, chuoiChoPhep);
      upVnpReq.input('isVuotNguongKm', sql.Bit, isVuotNguongKm ? 1 : 0);
      upVnpReq.input('doanhThuThucTe', sql.Decimal(18, 2), doanhThuThucTe);
      await upVnpReq.query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocVnpay]
        SET 
          cuocDongHoId = @dhId,
          kmThucTe = @kmThucTe,
          giaDongHo = @giaDongHo,
          chenhLechKm = @chenhLechKm,
          chenhLechChoPhep = @chenhLechChoPhep,
          isVuotNguongKm = @isVuotNguongKm,
          doanhThuThucTe = @doanhThuThucTe,
          isManualMatch = 1
        WHERE id = @vnpayId;
      `);

      // Update duLieuCuocDongHo
      // Theo quy tắc ưu tiên:
      // - Nếu có Xanh SM: ưu tiên Xanh SM
      // - Ngược lại: VNPAY ưu tiên hơn Hợp đồng & App KH -> loaiCuoc = Cuốc app VNPAY, doanhThuThucTe theo VNPAY
      // NHƯNG GIỮ NGUYÊN maHopDong, giaHopDong... nếu cuốc này có hợp đồng
      const hasXanh = Boolean(dh.idXanhSm);
      const targetLoaiCuoc = hasXanh ? 'Cuốc app Xanh SM' : 'Cuốc app VNPAY';
      const targetDoanhThu = hasXanh ? Number(dh.doanhThuThucTe ?? giaDongHo) : doanhThuThucTe;
      const maCuocVnpay = vnp.idHeThong || vnp.maGiaoDich || String(vnp.id);
      const upDhReq = pool.request();
      upDhReq.input('dhId', sql.Int, dh.id);
      upDhReq.input('vnpayId', sql.Int, vnp.id);
      upDhReq.input('maCuocVnpay', sql.NVarChar, maCuocVnpay);
      upDhReq.input('loaiCuoc', sql.NVarChar, targetLoaiCuoc);
      upDhReq.input('doanhThuThucTe', sql.Decimal(18, 2), targetDoanhThu);
      await upDhReq.query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
        SET 
          idCuocVnpay = @vnpayId,
          maCuocVnpay = @maCuocVnpay,
          loaiCuoc = @loaiCuoc,
          maCuoc = COALESCE(orderIdXanhSm, @maCuocVnpay),
          doanhThuThucTe = @doanhThuThucTe
        WHERE id = @dhId;

        UPDATE h
        SET h.ghiChu = CASE 
          WHEN dh.idXanhSm IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh.orderIdXanhSm)), '') IS NOT NULL THEN h.ghiChu
          WHEN h.ghiChu IS NULL OR LTRIM(RTRIM(h.ghiChu)) = '' THEN N'Huỷ do trùng cuốc VNPAY'
          WHEN CHARINDEX(N'Huỷ do trùng cuốc VNPAY', h.ghiChu) > 0 OR CHARINDEX(N'Hủy do trùng cuốc VNPAY', h.ghiChu) > 0 THEN h.ghiChu
          ELSE h.ghiChu + N'; Huỷ do trùng cuốc VNPAY'
        END
        FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
        INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh ON dh.id = @dhId
        WHERE ISNULL(h.isHuy, 0) = 0
          AND (h.cuocDongHoId = @dhId OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong));
      `);

      invalidateCheckerCache();
      return NextResponse.json({
        success: true,
        message: `Đã gán thành công cuốc đồng hồ #${dh.id} cho cuốc VNPAY #${vnp.id}!${dh.maHopDong && !hasXanh ? ` — Hợp đồng ${dh.maHopDong} đã gắn tag "Huỷ do trùng cuốc VNPAY"` : ''}`,
      });
    }

    // 3. HỦY GÁN CUỐC XE
    if (action === 'unlink') {
      if (!vnpayId) {
        return NextResponse.json({ success: false, error: 'Thiếu vnpayId' }, { status: 400 });
      }

      const getReq = pool.request();
      getReq.input('vnpayId', sql.Int, Number(vnpayId));
      const vnpRes = await getReq.query(`SELECT * FROM [checker-namthang].[dbo].[duLieuCuocVnpay] WHERE id = @vnpayId`);
      const vnp = vnpRes.recordset[0];
      if (!vnp) {
        return NextResponse.json({ success: false, error: 'Không tìm thấy cuốc VNPAY' }, { status: 404 });
      }

      const oldDhId = vnp.cuocDongHoId;

      await pool.request().input('vnpayId', sql.Int, vnp.id).query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocVnpay]
        SET 
          cuocDongHoId = NULL,
          kmThucTe = NULL,
          giaDongHo = NULL,
          chenhLechKm = NULL,
          chenhLechChoPhep = NULL,
          isVuotNguongKm = 0,
          doanhThuThucTe = 0,
          isManualMatch = 1
        WHERE id = @vnpayId;
      `);

      if (oldDhId) {
        await pool.request().input('dhId', sql.Int, oldDhId).query(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
          SET 
            idCuocVnpay = NULL,
            maCuocVnpay = NULL,
            loaiCuoc = CASE 
              WHEN idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
              WHEN maHopDong IS NOT NULL THEN N'Cuốc hợp đồng' 
              WHEN idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng' 
              ELSE N'Cuốc lẻ' 
            END,
            maCuoc = COALESCE(orderIdXanhSm, maHopDong, maCuocApp),
            doanhThuThucTe = CASE 
              WHEN idXanhSm IS NOT NULL THEN doanhThuThucTe
              WHEN maHopDong IS NOT NULL THEN CASE 
                WHEN ISNULL(kmVuot, 0) = 0 AND ISNULL(tongTruyThu, 0) = 0 AND ISNULL(giaHopDong, 0) > 0 AND ROUND(ISNULL(kmCoKhach, 0), 0) < 20 AND soHieu NOT LIKE 'PQ%' THEN thanhTien
                ELSE ISNULL(giaHopDong, 0) + ISNULL(tongTruyThu, 0) - ISNULL((SELECT TOP 1 ISNULL(tienKhuyenMai, 0) FROM [checker-namthang].[dbo].[duLieuHopDongTour] WHERE maHopDong = [checker-namthang].[dbo].[duLieuCuocDongHo].maHopDong OR cuocDongHoId = [checker-namthang].[dbo].[duLieuCuocDongHo].id), 0)
              END
              WHEN idCuocApp IS NOT NULL THEN COALESCE(
                (SELECT TOP 1 NULLIF(a.doanhThuThucTe, 0) FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK) WHERE a.id = [checker-namthang].[dbo].[duLieuCuocDongHo].idCuocApp OR a.cuocDongHoId = [checker-namthang].[dbo].[duLieuCuocDongHo].id),
                thanhTien
              )
              ELSE thanhTien 
            END
          WHERE id = @dhId;

          UPDATE h
          SET h.ghiChu = NULLIF(LTRIM(RTRIM(
            REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc VNPAY', N''), N'Huỷ do trùng cuốc VNPAY', N''), N'; Hủy do trùng cuốc VNPAY', N''), N'Hủy do trùng cuốc VNPAY', N'')
          )), N'')
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh ON dh.id = @dhId
          WHERE h.cuocDongHoId = @dhId OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong);
        `);
      }

      invalidateCheckerCache('unlink-vnpay');
      await refreshAutoMatchSignature(pool, vnp.caDoiSoat);
      return NextResponse.json({
        success: true,
        message: 'Đã hủy gán cuốc đồng hồ thành công!',
      });
    }

    return NextResponse.json({ success: false, error: 'Hành động không hợp lệ' }, { status: 400 });
  } catch (error: any) {
    console.error('Error in POST /api/checker/gan-cuoc-vnpay:', error);
    return NextResponse.json({ success: false, error: error?.message || 'Lỗi server' }, { status: 500 });
  }
}
