import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { dongBoDuLieuDoanhThuDataChecker } from '@/lib/tongHopDoanhThuService';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import { refreshAutoMatchSignature } from '@/lib/autoMatchAllSources';
import sql from 'mssql';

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
 * API GÁN CUỐC XE ĐỒNG HỒ CHO CUỐC XANH SM
 * 
 * 1. GET: Lấy thông tin cuốc Xanh SM và danh sách cuốc xe đồng hồ thô phù hợp để gợi ý gán
 * 2. POST: 
 *    - action === 'unlink': Hủy gán cuốc đồng hồ khỏi cuốc Xanh SM
 *    - action === 'assign': Gán cuốc xe đồng hồ cho cuốc Xanh SM & tự động tính chênh lệch, doanh thu thực tế
 */

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const xanhSmId = searchParams.get('xanhSmId')?.trim();
    const search = searchParams.get('search')?.trim() || '';
    const allTrips = searchParams.get('all') === 'true';

    if (!xanhSmId) {
      return NextResponse.json({ success: false, error: 'Thiếu xanhSmId' }, { status: 400 });
    }

    const pool = await getDbPool();

    // 1. Lấy thông tin cuốc Xanh SM hiện tại
    const xReq = pool.request();
    xReq.input('id', sql.Int, parseInt(xanhSmId, 10));
    const xRes = await xReq.query(`
      SELECT 
        x.*,
        COALESCE(
          NULLIF(x.soTai, ''),
          (SELECT TOP 1 pt.soTai FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
           WHERE REPLACE(REPLACE(REPLACE(pt.bienKiemSoat, '-', ''), '.', ''), ' ', '') =
                 REPLACE(REPLACE(REPLACE(COALESCE(x.driverVehiclePlate, x.bienKiemSoat), '-', ''), '.', ''), ' ', '')),
          (SELECT TOP 1 dh_p.soHieu FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh_p WITH (NOLOCK)
           WHERE REPLACE(REPLACE(REPLACE(dh_p.bienSo, '-', ''), '.', ''), ' ', '') =
                 REPLACE(REPLACE(REPLACE(COALESCE(x.driverVehiclePlate, x.bienKiemSoat), '-', ''), '.', ''), ' ', '')
             AND dh_p.soHieu IS NOT NULL AND dh_p.soHieu <> '')
        ) AS resolvedSoTai
      FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
      WHERE x.id = @id
    `);

    const rawXanhSm = xRes.recordset[0];
    if (!rawXanhSm) {
      return NextResponse.json({ success: false, error: 'Không tìm thấy cuốc xe Xanh SM' }, { status: 404 });
    }

    const xanhSm = {
      ...rawXanhSm,
      soTai: rawXanhSm.resolvedSoTai || rawXanhSm.soTai || null,
      orderId: rawXanhSm.orderId || rawXanhSm.maCuocGsm,
      orderTime: rawXanhSm.orderTime || rawXanhSm.thoiGianCuoc,
      driverVehiclePlate: rawXanhSm.driverVehiclePlate || rawXanhSm.bienKiemSoat,
      distance: rawXanhSm.distance ?? rawXanhSm.kmGsm ?? 0,
      totalFeeDisplay: rawXanhSm.totalFeeDisplay ?? rawXanhSm.giaGsm ?? 0,
      totalPayDisplay: rawXanhSm.totalPayDisplay ?? rawXanhSm.veViGsm ?? 0,
    };

    // 2. Lấy thông tin cuốc đồng hồ đang được gán (nếu có)
    let currentDongHo = null;
    if (xanhSm.cuocDongHoId) {
      const curReq = pool.request();
      curReq.input('dhId', sql.Int, xanhSm.cuocDongHoId);
      const curRes = await curReq.query(`
        SELECT * FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WHERE id = @dhId
      `);
      currentDongHo = curRes.recordset[0] || null;
    }

    // 3. Tìm các cuốc xe đồng hồ thô phù hợp
    const cuocReq = pool.request();
    const conditions: string[] = ['1=1', 'ISNULL(dh.isTruCuoc, 0) = 0'];

    const plate = String(xanhSm.driverVehiclePlate || xanhSm.bienKiemSoat || '');
    const soTai = String(xanhSm.soTai || '');
    const orderTime = xanhSm.orderTime;
    const rawKm = String(xanhSm.distance || xanhSm.kmGsm || '0').replace(',', '.');
    const parsedKm = parseFloat(rawKm);
    const kmApp = isNaN(parsedKm) ? 0 : parsedKm;
    const totalPayDisplay = Number(xanhSm.totalPayDisplay || 0) || 0;
    const totalFeeDisplay = Number(xanhSm.totalFeeDisplay ?? xanhSm.giaGsm ?? totalPayDisplay) || 0;

    cuocReq.input('plate', sql.NVarChar, plate);
    cuocReq.input('soTai', sql.NVarChar, soTai);
    cuocReq.input('xanhSmId', sql.Int, parseInt(xanhSmId, 10));
    cuocReq.input('kmApp', sql.Decimal(10, 2), kmApp);
    cuocReq.input('currentDhId', sql.Int, xanhSm.cuocDongHoId || 0);

    if (search) {
      conditions.push(`(
        dh.soHieu LIKE @search OR
        dh.bienSo LIKE @search OR
        CAST(dh.id AS NVARCHAR) = @search OR
        dh.diemDau LIKE @search OR
        dh.diemCuoi LIKE @search OR
        dh.maCuoc LIKE @search
      )`);
      cuocReq.input('search', sql.NVarChar(255), `%${search}%`);
    } else if (!allTrips) {
      // Ưu tiên trùng biển số hoặc trùng số tài
      if (plate || soTai) {
        const cleanSt = soTai.replace(/[-.\s]/g, '').toUpperCase();
        const cleanStNoCm = cleanSt.replace(/^CM/, '');
        const cleanBs = plate.replace(/[-.\s]/g, '').toUpperCase();
        cuocReq.input('cleanSt', sql.NVarChar, cleanSt);
        cuocReq.input('cleanStNoCm', sql.NVarChar, cleanStNoCm);
        cuocReq.input('cleanBs', sql.NVarChar, cleanBs);
        conditions.push(`(
          (@cleanBs <> '' AND dh.cleanBienSo = @cleanBs)
          OR (@cleanSt <> '' AND (
            dh.cleanSoHieu = @cleanSt
            OR dh.cleanSoHieu = @cleanStNoCm
            OR dh.cleanSoHieu = 'CM' + @cleanStNoCm
          ))
        )`);
      }
    }

    // Cửa sổ thời gian tìm kiếm: trong khoảng +/- 1 ngày quanh thời điểm cuốc xe
    let orderDate: Date | null = null;
    if (orderTime) {
      const d = new Date(orderTime);
      if (!isNaN(d.getTime())) {
        orderDate = d;
      } else if (typeof orderTime === 'string') {
        const match = (orderTime as string).match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
        if (match) {
          const [, day, month, year, h = '0', m = '0', s = '0'] = match;
          const parsed = new Date(Number(year), Number(month) - 1, Number(day), Number(h), Number(m), Number(s));
          if (!isNaN(parsed.getTime())) orderDate = parsed;
        }
      }
    }

    if (!orderDate && xanhSm.caDoiSoat) {
      const parts = String(xanhSm.caDoiSoat).split('-').map(Number);
      if (parts.length === 3) {
        const d = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
        if (!isNaN(d.getTime())) orderDate = d;
      }
    }

    if (!orderDate) {
      orderDate = new Date();
    }

    // Cuốc Xanh SM của ca nào thì CHỈ DÒ theo báo cáo đồng hồ của ca đó, không dò ca khác
    const targetCa = xanhSm.caDoiSoat || getShiftDateStr(orderDate);
    if (targetCa) {
      conditions.push('dh.caDoiSoat = @targetCa');
      cuocReq.input('targetCa', sql.NVarChar(50), targetCa);
    }
    cuocReq.input('orderTime', sql.DateTime, orderDate);

    const whereClause = conditions.join(' AND ');

    const candidateSql = `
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
        dh.diemDau,
        dh.diemCuoi,
        dh.loaiCuoc,
        dh.maCuoc,
        xsm_linked.id AS idXanhSm,
        COALESCE(xsm_linked.orderId, xsm_linked.maCuocGsm) AS orderIdXanhSm,
        COALESCE(xsm_linked.orderId, xsm_linked.maCuocGsm) AS xsmOrderId,
        COALESCE(xsm_linked.orderTime, xsm_linked.thoiGianCuoc) AS xsmOrderTime,
        COALESCE(xsm_linked.totalFeeDisplay, xsm_linked.giaGsm, xsm_linked.totalPayDisplay) AS xsmTotalFee,
        COALESCE(xsm_linked.totalPayDisplay, xsm_linked.veViGsm, xsm_linked.giaGsm) AS xsmTotalPay,
        COALESCE(xsm_linked.distance, xsm_linked.kmGsm) AS xsmDistance,
        xsm_linked.paymentMethod AS xsmPaymentMethod,
        xsm_linked.pickUpAddress AS xsmPickUpAddress,
        xsm_linked.dropOffAddress AS xsmDropOffAddress,
        xsm_linked.status AS xsmStatus,
        dh.maHopDong,
        dh.idCuocApp,
        dh.maCuocApp,
        dh.idCuocVnpay,
        dh.maCuocVnpay,
        dh.doanhThuThucTe,
        ISNULL(dh.isTruCuoc, 0) AS isTruCuoc,
        DATEDIFF(MINUTE, COALESCE(dh.ckBatDau, ck.ckBatDau, dh.batDau), @orderTime) AS phutLechBatDau,
        ABS(DATEDIFF(MINUTE, COALESCE(dh.ckBatDau, ck.ckBatDau, dh.batDau), @orderTime)) AS absPhutLech,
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
        SELECT TOP 80 *
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
        WHERE ${whereClause}
        ORDER BY COALESCE(dh.ckBatDau, dh.batDau) ASC, dh.id ASC
      ) dh
      LEFT JOIN [checker-namthang].[dbo].[duLieuHopDongTour] hd_linked WITH (NOLOCK) ON hd_linked.maHopDong = dh.maHopDong
      LEFT JOIN [checker-namthang].[dbo].[duLieuCuocXanhSm] xsm_linked WITH (NOLOCK) ON xsm_linked.cuocDongHoId = dh.id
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
    `;

    const cuocsRes = await cuocReq.query(candidateSql);

    // Tính toán xem trước kết quả đối soát nếu gán vào cuốc này
    let nguongChoPhep = 0.5;
    let chuoiChoPhep = '0.5 km';
    if (kmApp <= 5) {
      nguongChoPhep = 0.5;
      chuoiChoPhep = '0.5 km';
    } else if (kmApp < 20) {
      nguongChoPhep = 1.0;
      chuoiChoPhep = '1 km';
    } else {
      nguongChoPhep = Math.round(kmApp * 0.07 * 100) / 100;
      chuoiChoPhep = `${nguongChoPhep} km (7%)`;
    }

    const candidates = cuocsRes.recordset.map((c: any) => {
      const kmDh = Number(c.kmCoKhach || 0);
      const giaDongHo = Number(c.thanhTien || 0);
      const chenhLechKm = Math.round(Math.abs(kmDh - kmApp) * 10000) / 10000;
      const isVuotNguongKm = chenhLechKm > nguongChoPhep;
      const predictedDoanhThu = isVuotNguongKm ? giaDongHo : totalFeeDisplay;
      const predictedTrangThaiThu = isVuotNguongKm ? 'Thu theo đồng hồ' : 'Thu theo App';
      const isCurrentlyAssigned = c.id === xanhSm.cuocDongHoId;
      const isAssignedToOtherXanhSm = c.id !== xanhSm.cuocDongHoId && c.idXanhSm != null && c.idXanhSm !== xanhSm.id;
      const daGanNguonKhac =
        c.maHopDong ? `Hợp đồng (${c.maHopDong})` :
          isAssignedToOtherXanhSm ? `Xanh SM (${c.xsmOrderId || c.orderIdXanhSm || `#${c.idXanhSm}`})` :
            c.idCuocApp ? `App KH (#${c.idCuocApp})` :
              c.idCuocVnpay ? `VNPAY (#${c.idCuocVnpay})` : null;

      return {
        ...c,
        chenhLechKm,
        chenhLechChoPhep: chuoiChoPhep,
        isVuotNguongKm,
        predictedDoanhThu,
        predictedTrangThaiThu,
        isCurrentlyAssigned,
        isAssignedToOtherXanhSm,
        daGanNguonKhac,
      };
    });

    return NextResponse.json({
      success: true,
      xanhSm,
      currentDongHo,
      candidates,
      nguongChoPhep,
      chuoiChoPhep,
    });
  } catch (error: any) {
    console.error('Error in GET /api/checker/gan-cuoc-xanh-sm:', error);
    return NextResponse.json({ success: false, error: error.message || 'Lỗi server' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const { action, xanhSmId, cuocDongHoId, xanhSmIds, hinhThucThu, tienVeViGsmApDung, ghiChu } = body;

    const pool = await getDbPool();

    // ============================================================
    // TRƯỜNG HỢP 4: CHỈNH SỬA TIỀN VỀ VÍ XANH SM ÁP DỤNG (update_ve_vi)
    // ============================================================
    if (action === 'update_ve_vi') {
      const ids: number[] = Array.isArray(xanhSmIds) && xanhSmIds.length > 0
        ? xanhSmIds.map(Number)
        : (xanhSmId ? [Number(xanhSmId)] : []);

      if (ids.length === 0) {
        return NextResponse.json({ success: false, error: 'Thiếu ID cuốc xe Xanh SM cần cập nhật' }, { status: 400 });
      }

      const isRestoreDefault = tienVeViGsmApDung === null || tienVeViGsmApDung === undefined || tienVeViGsmApDung === '';
      const targetVeVi = isRestoreDefault ? null : Math.max(0, Math.round(Number(tienVeViGsmApDung) || 0));
      const cleanGhiChu = String(ghiChu || '').trim();

      if (!isRestoreDefault && !cleanGhiChu) {
        return NextResponse.json(
          { success: false, error: 'Khi sửa Tiền về ví GSM áp dụng bắt buộc phải nhập Ghi chú!' },
          { status: 400 }
        );
      }

      await pool.request().query(`
        IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'tienVeViGsmApDung') IS NULL
        BEGIN
          ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD tienVeViGsmApDung DECIMAL(18, 2) NULL;
        END
        IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'ghiChuVeViGsm') IS NULL
        BEGIN
          ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD ghiChuVeViGsm NVARCHAR(500) NULL;
        END
      `);

      const touchedDates = new Set<string>();
      const updatedItems: any[] = [];

      for (const id of ids) {
        const itemRes = await pool.request().input('id', sql.Int, id).query(`
          SELECT id, orderId, maCuocGsm, paymentMethod, totalPayDisplay, veViGsm, tipAmount, cuocDongHoId, isHuy, caDoiSoat
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm]
          WHERE id = @id
        `);
        const row = itemRes.recordset[0];
        if (!row) continue;

        if (row.caDoiSoat) touchedDates.add(String(row.caDoiSoat).slice(0, 10));

        const upReq = pool.request();
        upReq.input('id', sql.Int, id);
        if (targetVeVi !== null) {
          upReq.input('veVi', sql.Decimal(18, 2), targetVeVi);
          upReq.input('ghiChu', sql.NVarChar(500), cleanGhiChu);
        }
        await upReq.query(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
          SET tienVeViGsmApDung = ${targetVeVi !== null ? '@veVi' : 'NULL'},
              ghiChuVeViGsm = ${targetVeVi !== null ? '@ghiChu' : 'NULL'}
          WHERE id = @id;
        `);

        const isNonCash = String(row.paymentMethod || '').trim().toLowerCase() !== 'cash';
        const defaultVeVi = (!row.isHuy && row.cuocDongHoId && isNonCash)
          ? Number(row.totalPayDisplay ?? row.veViGsm ?? 0)
          : 0;
        const effectiveVeVi = (!row.isHuy && row.cuocDongHoId)
          ? (targetVeVi !== null ? targetVeVi : defaultVeVi)
          : 0;
        const effectiveVeViPlusTip = (!row.isHuy && row.cuocDongHoId)
          ? effectiveVeVi + Number(row.tipAmount || 0)
          : 0;

        const orderIdVal = row.orderId || row.maCuocGsm;
        if (orderIdVal) {
          try {
            await pool.request()
              .input('orderId', sql.NVarChar, orderIdVal)
              .input('tienVeViApDung', sql.Decimal(18, 2), effectiveVeViPlusTip)
              .query(`
                UPDATE [data-checker].[dbo].[xanhSM]
                SET tienVeViApDung = @tienVeViApDung
                WHERE orderID = @orderId;
              `);
          } catch (dcSyncErr) {
            console.warn('Lỗi đồng bộ tienVeViApDung sang [data-checker].[dbo].[xanhSM]:', dcSyncErr);
          }
        }

        updatedItems.push({
          id,
          customVeViGsmApDung: targetVeVi,
          tienVeViGsmApDung: effectiveVeVi,
          ghiChuVeViGsm: isRestoreDefault ? null : cleanGhiChu,
        });
      }

      for (const caDate of touchedDates) {
        invalidateShiftWorksCache(caDate);
        try {
          const chkDc = await pool.request().input('d', sql.Date, caDate).query(`
            SELECT COUNT(1) AS cnt FROM [data-checker].[dbo].[duLieuDoanhThu] WHERE thoiGianTao = @d
          `);
          if ((chkDc.recordset[0]?.cnt || 0) > 0) {
            await dongBoDuLieuDoanhThuDataChecker(pool, { ngayDoiSoat: caDate });
          }
        } catch (reSyncErr) {
          console.warn('Lỗi re-sync duLieuDoanhThu sau khi sửa tiền về ví GSM:', reSyncErr);
        }
      }

      return NextResponse.json({
        success: true,
        message: isRestoreDefault
          ? 'Đã khôi phục Tiền về ví Xanh SM áp dụng về mặc định hệ thống!'
          : `Đã cập nhật Tiền về ví Xanh SM áp dụng thành ${targetVeVi?.toLocaleString('vi-VN')} đ!`,
        data: updatedItems,
      });
    }

    // ============================================================
    // TRƯỜNG HỢP 3: CHỈNH TRẠNG THÁI THU (Thu theo App hay Thu theo đồng hồ)
    // ============================================================
    if (action === 'update_trang_thai_thu') {
      const ids: number[] = Array.isArray(xanhSmIds) && xanhSmIds.length > 0
        ? xanhSmIds.map(Number)
        : (xanhSmId ? [Number(xanhSmId)] : []);

      if (ids.length === 0) {
        return NextResponse.json({ success: false, error: 'Thiếu danh sách id cuốc xe cần cập nhật' }, { status: 400 });
      }

      const updatedResults: any[] = [];
      let skippedNoMeter = 0;

      for (const id of ids) {
        const itemReq = pool.request();
        itemReq.input('id', sql.Int, id);
        const itemRes = await itemReq.query(`
          SELECT 
            x.*,
            COALESCE(x.giaDongHo, dh.thanhTien) AS giaDongHoFinal,
            COALESCE(x.totalFeeDisplay, x.giaGsm, 0) AS totalFeeFinal
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
          LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh ON dh.id = x.cuocDongHoId
          WHERE x.id = @id
        `);
        const row = itemRes.recordset[0];
        if (!row) continue;

        let targetVuot: boolean;
        if (hinhThucThu === 'THU_DONG_HO') {
          targetVuot = true;
        } else if (hinhThucThu === 'THU_APP') {
          targetVuot = false;
        } else {
          // Toggle đảo trạng thái hiện tại
          targetVuot = !(row.isVuotNguongKm === true || row.isVuotNguongKm === 1);
        }

        const giaDongHo = Number(row.giaDongHoFinal ?? 0);
        const totalFee = Number(row.totalFeeFinal ?? 0);

        if (targetVuot) {
          // Muốn chuyển sang Thu theo Đồng hồ nhưng không có giá đồng hồ
          if (!row.cuocDongHoId && giaDongHo <= 0) {
            skippedNoMeter++;
            if (ids.length === 1) {
              return NextResponse.json({
                success: false,
                error: 'Cuốc xe này chưa có thông tin giá đồng hồ! Vui lòng nhấn nút "Gán cuốc" để ghép cuốc đồng hồ tương ứng trước khi chuyển sang "Thu theo đồng hồ".',
              }, { status: 400 });
            }
            continue;
          }
        }

        const targetDoanhThu = targetVuot ? giaDongHo : totalFee;

        const upReq = pool.request();
        upReq.input('id', sql.Int, id);
        upReq.input('isVuot', sql.Bit, targetVuot ? 1 : 0);
        upReq.input('doanhThu', sql.Decimal(18, 2), targetDoanhThu);
        await upReq.query(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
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

        // Tự động đồng bộ sang bảng [data-checker].[dbo].[xanhSM] nếu đơn hàng đã tồn tại
        const orderIdVal = row.orderId || row.maCuocGsm;
        if (orderIdVal) {
          try {
            const upDcXsm = pool.request();
            upDcXsm.input('orderId', sql.NVarChar, orderIdVal);
            upDcXsm.input('isVuot', sql.Bit, targetVuot ? 1 : 0);
            upDcXsm.input('doanhThu', sql.Decimal(18, 2), targetDoanhThu);
            await upDcXsm.query(`
              UPDATE [data-checker].[dbo].[xanhSM]
              SET 
                trangThaiThu = CASE WHEN @isVuot = 1 THEN N'theo đồng hồ' ELSE N'theo app' END,
                truyThuApp = CASE WHEN @isVuot = 1 THEN 0 ELSE (CASE WHEN ISNULL(totalFreeDisplay, 0) > ISNULL(giaDongHo, 0) THEN ISNULL(totalFreeDisplay, 0) - ISNULL(giaDongHo, 0) ELSE 0 END) END,
                truApp = CASE WHEN @isVuot = 1 THEN 0 ELSE (CASE WHEN ISNULL(giaDongHo, 0) > ISNULL(totalFreeDisplay, 0) THEN ISNULL(giaDongHo, 0) - ISNULL(totalFreeDisplay, 0) ELSE 0 END) END,
                thanhTien = @doanhThu
              WHERE orderID = @orderId;
            `);
          } catch (dcSyncErr) {
            console.warn('Lỗi đồng bộ [data-checker].[dbo].[xanhSM]:', dcSyncErr);
          }
        }

        updatedResults.push({
          id,
          isVuotNguongKm: targetVuot,
          doanhThuThucTe: targetDoanhThu,
          trangThaiThu: targetVuot ? 'Thu theo đồng hồ' : 'Thu theo App',
        });
      }

      // Nếu ngày đối soát đã từng chốt, đồng bộ lại bảng duLieuDoanhThu (52 cột) để số liệu tab Tổng Hợp Doanh Thu luôn khớp 100%
      try {
        const caDates = [...new Set(updatedResults.map((u: any) => u.id))];
        if (caDates.length > 0) {
          const sampleCaRes = await pool.request().input('id', sql.Int, caDates[0]).query(`
            SELECT TOP 1 caDoiSoat FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WHERE id = @id
          `);
          const targetCa = sampleCaRes.recordset[0]?.caDoiSoat;
          if (targetCa) {
            const chkDc = await pool.request().input('d', sql.Date, targetCa).query(`
              SELECT COUNT(1) AS cnt FROM [data-checker].[dbo].[duLieuDoanhThu] WHERE thoiGianTao = @d
            `);
            if ((chkDc.recordset[0]?.cnt || 0) > 0) {
              await dongBoDuLieuDoanhThuDataChecker(pool, { ngayDoiSoat: targetCa });
            }
          }
        }
      } catch (reSyncErr) {
        console.warn('Lỗi re-sync duLieuDoanhThu sau khi đổi hình thức thu:', reSyncErr);
      }

      const msg = ids.length === 1
        ? `Đã chuyển đơn hàng #${ids[0]} sang "${updatedResults[0]?.trangThaiThu}" (Doanh thu thực tế: ${updatedResults[0]?.doanhThuThucTe?.toLocaleString('vi-VN')} đ)`
        : `Đã cập nhật ${updatedResults.length} cuốc xe${skippedNoMeter > 0 ? ` (Bỏ qua ${skippedNoMeter} cuốc chưa có giá đồng hồ)` : ''}`;

      invalidateShiftWorksCache();
      return NextResponse.json({
        success: true,
        message: msg,
        data: updatedResults,
      });
    }

    if (!xanhSmId) {
      return NextResponse.json({ success: false, error: 'Thiếu xanhSmId' }, { status: 400 });
    }

    // 1. Lấy thông tin cuốc Xanh SM
    const xReq = pool.request();
    xReq.input('id', sql.Int, xanhSmId);
    const xRes = await xReq.query(`
      SELECT * FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WHERE id = @id
    `);
    const xanhSm = xRes.recordset[0];
    if (!xanhSm) {
      return NextResponse.json({ success: false, error: 'Không tìm thấy cuốc xe Xanh SM' }, { status: 404 });
    }

    // ============================================================
    // TRƯỜNG HỢP 1: HỦY GÁN CUỐC XE (action === 'unlink')
    // ============================================================
    if (action === 'unlink') {
      const oldDhId = xanhSm.cuocDongHoId || 0;
      const orderIdVal = String(xanhSm.orderId || xanhSm.maCuocGsm || '').trim();

      // 1. Cập nhật cuốc Xanh SM về trạng thái chưa khớp ĐH (đánh dấu isManualMatch = 1 để auto-match không tự động gán lại)
      const unReq = pool.request();
      unReq.input('id', sql.Int, xanhSmId);
      await unReq.query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
        SET 
          cuocDongHoId = NULL,
          kmThucTe = NULL,
          giaDongHo = NULL,
          chenhLechKm = NULL,
          chenhLechChoPhep = NULL,
          isVuotNguongKm = 0,
          doanhThuThucTe = 0,
          isManualMatch = 1
        WHERE id = @id;
      `);

      // 2. Khôi phục cuốc đồng hồ cũ (nếu có)
      {
        const unDhReq = pool.request();
        unDhReq.input('dhId', sql.Int, oldDhId);
        unDhReq.input('xsmId', sql.Int, parseInt(xanhSmId, 10));
        unDhReq.input('orderId', sql.NVarChar(100), orderIdVal);
        await unDhReq.query(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
          SET 
            idXanhSm = NULL,
            orderIdXanhSm = NULL,
            loaiCuoc = CASE 
              WHEN idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
              WHEN maHopDong IS NOT NULL THEN N'Cuốc hợp đồng' 
              WHEN idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng'
              ELSE N'Cuốc lẻ' 
            END,
            maCuoc = COALESCE(maCuocVnpay, maHopDong, maCuocApp),
            doanhThuThucTe = CASE 
              WHEN idCuocVnpay IS NOT NULL THEN COALESCE(
                (SELECT TOP 1 NULLIF(v.doanhThuThucTe, 0) FROM [checker-namthang].[dbo].[duLieuCuocVnpay] v WITH (NOLOCK) WHERE v.id = [checker-namthang].[dbo].[duLieuCuocDongHo].idCuocVnpay OR v.cuocDongHoId = [checker-namthang].[dbo].[duLieuCuocDongHo].id),
                thanhTien
              )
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
          WHERE (id = @dhId AND @dhId > 0) OR idXanhSm = @xsmId OR (@orderId <> '' AND orderIdXanhSm = @orderId);

          UPDATE h
          SET h.ghiChu = CASE
            WHEN dh.idCuocVnpay IS NOT NULL OR NULLIF(LTRIM(RTRIM(dh.maCuocVnpay)), '') IS NOT NULL THEN
              CASE
                WHEN NULLIF(LTRIM(RTRIM(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc xanh SM', N''), N'Huỷ do trùng cuốc xanh SM', N''), N'; Hủy do trùng cuốc xanh SM', N''), N'Hủy do trùng cuốc xanh SM', N''))), N'') IS NULL THEN N'Huỷ do trùng cuốc VNPAY'
                WHEN CHARINDEX(N'Huỷ do trùng cuốc VNPAY', h.ghiChu) > 0 OR CHARINDEX(N'Hủy do trùng cuốc VNPAY', h.ghiChu) > 0 THEN NULLIF(LTRIM(RTRIM(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc xanh SM', N''), N'Huỷ do trùng cuốc xanh SM', N''), N'; Hủy do trùng cuốc xanh SM', N''), N'Hủy do trùng cuốc xanh SM', N''))), N'')
                ELSE NULLIF(LTRIM(RTRIM(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc xanh SM', N''), N'Huỷ do trùng cuốc xanh SM', N''), N'; Hủy do trùng cuốc xanh SM', N''), N'Hủy do trùng cuốc xanh SM', N''))), N'') + N'; Huỷ do trùng cuốc VNPAY'
              END
            ELSE NULLIF(LTRIM(RTRIM(
              REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc xanh SM', N''), N'Huỷ do trùng cuốc xanh SM', N''), N'; Hủy do trùng cuốc xanh SM', N''), N'Hủy do trùng cuốc xanh SM', N'')
            )), N'')
          END
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh ON dh.id = @dhId
          WHERE h.cuocDongHoId = @dhId OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong);
        `);
      }

      invalidateCheckerCache('unlink-xanh-sm');
      invalidateShiftWorksCache(xanhSm.caDoiSoat || undefined);
      await refreshAutoMatchSignature(pool, xanhSm.caDoiSoat);
      return NextResponse.json({
        success: true,
        message: 'Đã hủy gán cuốc xe thành công! Cuốc Xanh SM đã chuyển về trạng thái Chưa dò.',
      });
    }

    // ============================================================
    // TRƯỜNG HỢP 2: GÁN CUỐC XE ĐỒNG HỒ VÀO XANH SM (assign)
    // ============================================================
    if (!cuocDongHoId) {
      return NextResponse.json({ success: false, error: 'Thiếu cuocDongHoId để gán' }, { status: 400 });
    }

    // 1. Lấy thông tin cuốc đồng hồ
    const dhReq = pool.request();
    dhReq.input('dhId', sql.Int, cuocDongHoId);
    const dhRes = await dhReq.query(`
      SELECT * FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WHERE id = @dhId
    `);
    const dh = dhRes.recordset[0];
    if (!dh) {
      return NextResponse.json({ success: false, error: 'Không tìm thấy cuốc xe đồng hồ' }, { status: 404 });
    }

    if (dh.isTruCuoc) {
      return NextResponse.json({ success: false, error: 'Cuốc xe này đã được trừ ra khỏi đối soát (isTruCuoc), không thể gán vào cuốc Xanh SM.' }, { status: 400 });
    }

    // Kiểm tra ràng buộc ca đối soát: Không cho phép gán chéo ca
    const xsmCa = xanhSm.caDoiSoat || getShiftDateStr(xanhSm.orderTime);
    const dhCa = dh.caDoiSoat || getShiftDateStr(dh.batDau);
    if (xsmCa && dhCa && xsmCa !== dhCa) {
      return NextResponse.json(
        { success: false, error: `Cuốc Xanh SM thuộc ca ${xsmCa}, nhưng cuốc xe đồng hồ thuộc ca ${dhCa}. Không được gán chéo ca!` },
        { status: 400 }
      );
    }

    // 2. Tính toán quy tắc chênh lệch & Doanh thu thực tế (giữ nguyên bản chênh lệch km, không làm tròn 1 chữ số thập phân)
    const kmDh = Number(dh.kmCoKhach || 0);
    const kmApp = Number(xanhSm.distance || xanhSm.kmGsm || 0);
    const giaDongHo = Number(dh.thanhTien || 0);
    const totalFeeDisplay = Number(xanhSm.totalFeeDisplay ?? xanhSm.giaGsm ?? 0);
    const chenhLechKm = Math.round(Math.abs(kmDh - kmApp) * 10000) / 10000;

    let nguongChoPhep = 0.5;
    let chuoiChoPhep = '0.5 km';
    if (kmApp <= 5) {
      nguongChoPhep = 0.5;
      chuoiChoPhep = '0.5 km';
    } else if (kmApp < 20) {
      nguongChoPhep = 1.0;
      chuoiChoPhep = '1 km';
    } else {
      nguongChoPhep = Math.round(kmApp * 0.07 * 100) / 100;
      chuoiChoPhep = `${nguongChoPhep} km (7%)`;
    }

    const isVuotNguongKm = chenhLechKm > nguongChoPhep;
    // Quy tắc: Nếu chênh lệch <= mức cho phép -> thu theo app (totalFeeDisplay); nếu vượt -> thu theo đồng hồ (giaDongHo)
    const doanhThuThucTe = isVuotNguongKm ? giaDongHo : totalFeeDisplay;
    const orderId = xanhSm.orderId || xanhSm.maCuocGsm || String(xanhSm.id);

    // 3. Nếu cuốc Xanh SM này trước đó đã gán với cuốc đồng hồ khác (hoặc có cuốc ĐH bị dính mã orderId cũ), giải phóng toàn bộ cuốc cũ
    const oldDhId = xanhSm.cuocDongHoId || 0;
    {
      const clearOldReq = pool.request();
      clearOldReq.input('oldDhId', sql.Int, oldDhId);
      clearOldReq.input('targetDhId', sql.Int, cuocDongHoId);
      clearOldReq.input('xsmId', sql.Int, parseInt(xanhSmId, 10));
      clearOldReq.input('orderId', sql.NVarChar(100), orderId);
      await clearOldReq.query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
        SET 
          idXanhSm = NULL,
          orderIdXanhSm = NULL,
          loaiCuoc = CASE 
            WHEN idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
            WHEN maHopDong IS NOT NULL THEN N'Cuốc hợp đồng' 
            WHEN idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng'
            ELSE N'Cuốc lẻ' 
          END,
          maCuoc = COALESCE(maCuocVnpay, maHopDong, maCuocApp),
          doanhThuThucTe = CASE 
            WHEN idCuocVnpay IS NOT NULL THEN COALESCE(
              (SELECT TOP 1 NULLIF(v.doanhThuThucTe, 0) FROM [checker-namthang].[dbo].[duLieuCuocVnpay] v WITH (NOLOCK) WHERE v.id = [checker-namthang].[dbo].[duLieuCuocDongHo].idCuocVnpay OR v.cuocDongHoId = [checker-namthang].[dbo].[duLieuCuocDongHo].id),
              thanhTien
            )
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
        WHERE id <> @targetDhId AND (id = @oldDhId OR idXanhSm = @xsmId OR orderIdXanhSm = @orderId);

        UPDATE h
        SET h.ghiChu = NULLIF(LTRIM(RTRIM(
          REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc xanh SM', N''), N'Huỷ do trùng cuốc xanh SM', N''), N'; Hủy do trùng cuốc xanh SM', N''), N'Hủy do trùng cuốc xanh SM', N'')
        )), N'')
        FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
        INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh ON dh.id = @oldDhId
        WHERE h.cuocDongHoId = @oldDhId OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong);
      `);
    }

    // 4. Giải phóng nếu cuốc đồng hồ này đang gán cho cuốc Xanh SM khác
    // LƯU Ý: Không giải phóng Hợp đồng vì cho phép gán trùng nếu là cùng 1 cuốc xe thực tế!
    const clearOtherReq = pool.request();
    clearOtherReq.input('dhId', sql.Int, cuocDongHoId);
    clearOtherReq.input('xsmId', sql.Int, xanhSmId);
    await clearOtherReq.query(`
      -- Giải phóng nếu cuốc đồng hồ này đang gán cho cuốc Xanh SM khác
      UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
      SET 
        cuocDongHoId = NULL,
        kmThucTe = NULL,
        giaDongHo = NULL,
        chenhLechKm = NULL,
        chenhLechChoPhep = NULL,
        isVuotNguongKm = 0,
        doanhThuThucTe = 0,
        isManualMatch = 0
      WHERE cuocDongHoId = @dhId AND id <> @xsmId;
    `);

    // 5. Cập nhật cuốc Xanh SM
    const updateXsmReq = pool.request();
    updateXsmReq.input('xsmId', sql.Int, xanhSmId);
    updateXsmReq.input('cuocDongHoId', sql.Int, cuocDongHoId);
    updateXsmReq.input('dhSoHieu', sql.NVarChar(50), dh.soHieu || null);
    updateXsmReq.input('kmThucTe', sql.Decimal(10, 2), kmDh);
    updateXsmReq.input('giaDongHo', sql.Decimal(18, 2), giaDongHo);
    updateXsmReq.input('chenhLechKm', sql.Decimal(10, 2), chenhLechKm);
    updateXsmReq.input('chenhLechChoPhep', sql.NVarChar(50), chuoiChoPhep);
    updateXsmReq.input('isVuotNguongKm', sql.Bit, isVuotNguongKm ? 1 : 0);
    updateXsmReq.input('doanhThuThucTe', sql.Decimal(18, 2), doanhThuThucTe);

    await updateXsmReq.query(`
      UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
      SET 
        cuocDongHoId = @cuocDongHoId,
        soTai = COALESCE(NULLIF(soTai, ''), @dhSoHieu),
        kmThucTe = @kmThucTe,
        giaDongHo = @giaDongHo,
        chenhLechKm = @chenhLechKm,
        chenhLechChoPhep = @chenhLechChoPhep,
        isVuotNguongKm = @isVuotNguongKm,
        doanhThuThucTe = @doanhThuThucTe,
        isManualMatch = 1
      WHERE id = @xsmId;
    `);

    // 6. Cập nhật cuốc đồng hồ
    // Theo quy tắc ưu tiên: Xanh SM ưu tiên hơn Hợp đồng -> loaiCuoc = Cuốc app Xanh SM, doanhThuThucTe theo Xanh SM
    // NHƯNG GIỮ NGUYÊN maHopDong, giaHopDong... nếu cuốc này có hợp đồng
    const updateDhReq = pool.request();
    updateDhReq.input('dhId', sql.Int, cuocDongHoId);
    updateDhReq.input('xsmId', sql.Int, xanhSmId);
    updateDhReq.input('orderId', sql.NVarChar(100), orderId);
    updateDhReq.input('doanhThuThucTe', sql.Decimal(18, 2), doanhThuThucTe);

    await updateDhReq.query(`
      UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
      SET 
        idXanhSm = @xsmId,
        orderIdXanhSm = @orderId,
        loaiCuoc = N'Cuốc app Xanh SM',
        maCuoc = @orderId,
        doanhThuThucTe = @doanhThuThucTe
      WHERE id = @dhId;

      UPDATE h
      SET h.ghiChu = CASE 
        WHEN NULLIF(LTRIM(RTRIM(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc VNPAY', N''), N'Huỷ do trùng cuốc VNPAY', N''), N'; Hủy do trùng cuốc VNPAY', N''), N'Hủy do trùng cuốc VNPAY', N''))), N'') IS NULL
          THEN N'Huỷ do trùng cuốc xanh SM'
        WHEN CHARINDEX(N'Huỷ do trùng cuốc xanh SM', h.ghiChu) > 0 OR CHARINDEX(N'Hủy do trùng cuốc xanh SM', h.ghiChu) > 0
          THEN NULLIF(LTRIM(RTRIM(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc VNPAY', N''), N'Huỷ do trùng cuốc VNPAY', N''), N'; Hủy do trùng cuốc VNPAY', N''), N'Hủy do trùng cuốc VNPAY', N''))), N'')
        ELSE NULLIF(LTRIM(RTRIM(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(h.ghiChu, N''), N'; Huỷ do trùng cuốc VNPAY', N''), N'Huỷ do trùng cuốc VNPAY', N''), N'; Hủy do trùng cuốc VNPAY', N''), N'Hủy do trùng cuốc VNPAY', N''))), N'') + N'; Huỷ do trùng cuốc xanh SM'
      END
      FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
      INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh ON dh.id = @dhId
      WHERE ISNULL(h.isHuy, 0) = 0
        AND (h.cuocDongHoId = @dhId OR (dh.maHopDong IS NOT NULL AND h.maHopDong = dh.maHopDong));
    `);

    invalidateCheckerCache('assign-xanh-sm');
    invalidateShiftWorksCache(xanhSm.caDoiSoat || undefined);
    await refreshAutoMatchSignature(pool, xanhSm.caDoiSoat);
    return NextResponse.json({
      success: true,
      message: `Đã gán thành công cuốc đồng hồ #${cuocDongHoId} cho đơn hàng ${orderId}! (${isVuotNguongKm ? 'Lệch vượt ngưỡng -> Thu theo Đồng hồ' : 'Lệch trong ngưỡng -> Thu theo App'})${dh.maHopDong ? ` — Hợp đồng ${dh.maHopDong} đã gắn tag "Huỷ do trùng cuốc xanh SM"` : ''}`,
      data: {
        xanhSmId,
        cuocDongHoId,
        kmThucTe: kmDh,
        giaDongHo,
        chenhLechKm,
        chenhLechChoPhep: chuoiChoPhep,
        isVuotNguongKm,
        doanhThuThucTe,
      },
    });
  } catch (error: any) {
    console.error('Error in POST /api/checker/gan-cuoc-xanh-sm:', error);
    return NextResponse.json({ success: false, error: error.message || 'Lỗi server khi gán cuốc xe' }, { status: 500 });
  }
}
