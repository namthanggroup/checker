import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { tinhToanTruyThuHopDong, dongBoTatCaCuocXeHopDong } from '@/lib/checkerHopDongCalc';
import sql from 'mssql';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import { refreshAutoMatchSignature } from '@/lib/autoMatchAllSources';
import {
  CK_CROSS_SHIFT_END_MATCH_FROM_CA,
  isCrossShiftEndMatchShift,
  buildStrictSecondValidWhereSql,
  buildStrictSecondPairScoreSql,
} from '@/lib/ckDhMatchSql';

export const dynamic = 'force-dynamic';

async function enrichCuocWithMissingCkFrom19Dec(
  pool: sql.ConnectionPool,
  cuoc: any,
  cuocCaRaw?: string | null
) {
  const caStr = String(cuocCaRaw || cuoc?.caDoiSoat || '').trim().slice(0, 10);
  if (!isCrossShiftEndMatchShift(caStr) || !cuoc || cuoc.ckBatDau) return;

  const strictCols = {
    dhBatDau: '@dhBatDau',
    dhKetThuc: '@dhKetThuc',
    dhThanhTien: '@dhThanhTien',
    dhKmCoKhach: '@dhKmCoKhach',
    ckBatDau: 'u.batDau',
    ckKetThuc: 'u.ketThuc',
    ckThanhTien: 'u.thanhTien',
    ckKmCoKhach: 'u.kmCoKhach',
  };

  const req = pool.request();
  req.input('dhId', sql.Int, Number(cuoc.id));
  req.input('caStr', sql.VarChar(20), caStr);
  req.input('cleanSoHieu', sql.NVarChar(50), String(cuoc.cleanSoHieu || cuoc.soHieu || '').replace(/[-.\s]/g, '').toUpperCase());
  req.input('cleanBienSo', sql.NVarChar(50), String(cuoc.cleanBienSo || cuoc.bienSo || '').replace(/[-.\s]/g, '').toUpperCase());
  req.input('dhBatDau', sql.DateTime, cuoc.batDau || null);
  req.input('dhKetThuc', sql.DateTime, cuoc.ketThuc || null);
  req.input('dhThanhTien', sql.Float, Number(cuoc.thanhTien || 0));
  req.input('dhKmCoKhach', sql.Float, Number(cuoc.kmCoKhach || 0));

  const ckRes = await req.query(`
    SELECT TOP 1
      u.thoiGianCho,
      u.thucThu,
      u.batDau AS ckBatDau,
      u.ketThuc AS ckKetThuc
    FROM (
      SELECT c.id, c.thoiGianCho, c.thucThu, c.batDau, c.ketThuc, c.thanhTien, c.kmCoKhach
      FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] c WITH (NOLOCK)
      WHERE c.isLatest = 1
        AND c.ngayDoiSoat = TRY_CAST(@caStr AS DATE)
        AND @cleanSoHieu <> ''
        AND (c.cleanSoHieu = @cleanSoHieu OR REPLACE(c.cleanSoHieu, 'CM', '') = REPLACE(@cleanSoHieu, 'CM', ''))
      UNION ALL
      SELECT c.id, c.thoiGianCho, c.thucThu, c.batDau, c.ketThuc, c.thanhTien, c.kmCoKhach
      FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] c WITH (NOLOCK)
      WHERE c.isLatest = 1
        AND c.ngayDoiSoat = TRY_CAST(@caStr AS DATE)
        AND @cleanBienSo <> ''
        AND c.cleanBks = @cleanBienSo
        AND NOT (@cleanSoHieu <> '' AND (c.cleanSoHieu = @cleanSoHieu OR REPLACE(c.cleanSoHieu, 'CM', '') = REPLACE(@cleanSoHieu, 'CM', '')))
    ) u
    WHERE ${buildStrictSecondValidWhereSql(strictCols)}
      AND NOT EXISTS (
        SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh2 WITH (NOLOCK)
        WHERE dh2.id <> @dhId
          AND dh2.caDoiSoat = @caStr
          AND ((@cleanSoHieu <> '' AND dh2.cleanSoHieu = @cleanSoHieu) OR (@cleanBienSo <> '' AND dh2.cleanBienSo = @cleanBienSo))
          AND dh2.ckBatDau = u.batDau
          AND ISNULL(dh2.ckKetThuc, '1900-01-01') = ISNULL(u.ketThuc, '1900-01-01')
      )
    ORDER BY (${buildStrictSecondPairScoreSql(strictCols)}) ASC, u.id ASC
  `);

  const matched = ckRes.recordset?.[0];
  if (!matched) return;

  cuoc.ckBatDau = matched.ckBatDau;
  cuoc.ckKetThuc = matched.ckKetThuc;
  if (!cuoc.thoiGianCho || Number(cuoc.thoiGianCho) === 0) {
    cuoc.thoiGianCho = Number(matched.thoiGianCho || 0);
  }
  if (cuoc.thucThu == null || Number(cuoc.thucThu) === 0) {
    cuoc.thucThu = matched.thucThu;
  }

  await pool.request()
    .input('id', sql.Int, Number(cuoc.id))
    .input('ckBatDau', sql.DateTime, matched.ckBatDau || null)
    .input('ckKetThuc', sql.DateTime, matched.ckKetThuc || null)
    .input('ckThoiGianCho', sql.Float, matched.thoiGianCho != null ? Number(matched.thoiGianCho) : null)
    .input('ckThucThu', sql.Float, matched.thucThu != null ? Number(matched.thucThu) : null)
    .query(`
      UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
      SET ckBatDau = COALESCE(ckBatDau, @ckBatDau),
          ckKetThuc = COALESCE(ckKetThuc, @ckKetThuc),
          thoiGianCho = CASE WHEN ISNULL(thoiGianCho, 0) = 0 AND @ckThoiGianCho IS NOT NULL THEN @ckThoiGianCho ELSE thoiGianCho END,
          thucThu = COALESCE(thucThu, @ckThucThu)
      WHERE id = @id
    `);
}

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
 * GET: 
 * 1. Mặc định (hoặc type=hop-dong): Lấy danh sách hợp đồng khả dụng để gợi ý gán vào cuốc xe
 * 2. type=cuoc-xe: Lấy danh sách cuốc xe đồng hồ thô để gợi ý gán vào hợp đồng (kèm tính toán truy thu xem trước)
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type')?.trim() || 'hop-dong';
    const soTai = searchParams.get('soTai')?.trim() || '';
    const bienKiemSoat = searchParams.get('bienKiemSoat')?.trim() || '';
    const ngay = searchParams.get('ngay')?.trim() || '';
    const search = searchParams.get('search')?.trim() || '';
    const maHopDong = searchParams.get('maHopDong')?.trim() || '';
    const hopDongId = Number(searchParams.get('hopDongId') || 0);
    const allTrips = searchParams.get('all') === 'true';

    const pool = await getDbPool();

    // ============================================================
    // TRƯỜNG HỢP 2: LẤY DANH SÁCH CUỐC XE ĐỂ GÁN VÀO HỢP ĐỒNG (type=cuoc-xe)
    // ============================================================
    if (type === 'cuoc-xe') {
      // 1. Lấy thông tin hợp đồng hiện tại (ưu tiên theo ID dòng hợp đồng hoặc ca đang xem)
      let hdInfo: any = null;
      if (maHopDong || hopDongId > 0) {
        const hdReq = pool.request();
        hdReq.input('mhd', sql.NVarChar, maHopDong);
        hdReq.input('hdId', sql.Int, hopDongId);
        hdReq.input('ngayParam', sql.VarChar(20), ngay || '');
        const hdRes = await hdReq.query(`
          SELECT TOP 1 *
          FROM [checker-namthang].[dbo].[duLieuHopDongTour]
          WHERE (@hdId > 0 AND id = @hdId) OR (@mhd <> '' AND maHopDong = @mhd)
          ORDER BY
            CASE WHEN @hdId > 0 AND id = @hdId THEN 0 ELSE 1 END ASC,
            CASE WHEN @ngayParam <> '' AND caDoiSoat = @ngayParam THEN 0 ELSE 1 END ASC,
            ISNULL(isQua5h, 0) ASC,
            id DESC
        `);
        hdInfo = hdRes.recordset[0] || null;
      }

      // 2. Query cuốc xe đồng hồ thô
      const cuocReq = pool.request();
      const conditions: string[] = ['1=1', 'ISNULL(dh.isTruCuoc, 0) = 0'];

      if (search) {
        conditions.push(`(
          dh.soHieu LIKE @search OR
          dh.bienSo LIKE @search OR
          CAST(dh.id AS NVARCHAR) = @search OR
          dh.diemDau LIKE @search OR
          dh.diemCuoi LIKE @search
        )`);
        cuocReq.input('search', sql.NVarChar, `%${search}%`);
      } else if (!allTrips) {
        if (soTai || bienKiemSoat) {
          const cleanSt = soTai.replace(/[-.\s]/g, '').toUpperCase();
          const cleanStNoCm = cleanSt.replace(/^CM/, '');
          const cleanBs = (bienKiemSoat || soTai).replace(/[-.\s]/g, '').toUpperCase();
          conditions.push(`(
            (@cleanSt <> '' AND (
              dh.cleanSoHieu = @cleanSt OR 
              dh.cleanSoHieu = @cleanStNoCm OR 
              dh.cleanSoHieu = 'CM' + @cleanStNoCm
            )) OR
            (@cleanBs <> '' AND dh.cleanBienSo = @cleanBs)
          )`);
          cuocReq.input('cleanSt', sql.NVarChar, cleanSt);
          cuocReq.input('cleanStNoCm', sql.NVarChar, cleanStNoCm);
          cuocReq.input('cleanBs', sql.NVarChar, cleanBs);
        }
      }

      // Hỗ trợ tìm cuốc xe đồng hồ trong ca đang xem, ca đối soát của hợp đồng, và ca gốc (nếu hợp đồng qua 5h)
      const hdCa = hdInfo?.caDoiSoat || getShiftDateStr(hdInfo?.thoiGianBatDau) || '';
      const hdNgayGoc = hdInfo?.ngayGoc || getShiftDateStr(hdInfo?.thoiGianBatDau) || '';
      const validCas = Array.from(new Set([ngay, hdCa, hdNgayGoc].filter(Boolean)));
      if (validCas.length === 1) {
        conditions.push(`dh.caDoiSoat = @targetCa0`);
        cuocReq.input('targetCa0', sql.NVarChar(50), validCas[0]);
      } else if (validCas.length > 1) {
        const caParams = validCas.map((caVal, idx) => {
          const pName = `targetCa${idx}`;
          cuocReq.input(pName, sql.NVarChar(50), caVal);
          return `@${pName}`;
        });
        conditions.push(`dh.caDoiSoat IN (${caParams.join(', ')})`);
      }

      cuocReq.input('maHopDongParam', sql.NVarChar, maHopDong);
      const whereClause = conditions.join(' AND ');
      const cuocsRes = await cuocReq.query(`
        SELECT
          dh.id,
          dh.soHieu,
          dh.bienSo,
          dh.batDau,
          dh.ketThuc,
          COALESCE(dh.ckBatDau, ck.ckBatDau) AS ckBatDau,
          COALESCE(dh.ckKetThuc, ck.ckKetThuc) AS ckKetThuc,
          ISNULL(dh.kmCoKhach, 0) AS kmCoKhach,
          ISNULL(dh.kmRong, 0) AS kmRong,
          ISNULL(dh.tongKm, 0) AS tongKm,
          ISNULL(dh.thanhTien, 0) AS thanhTien,
          CASE
            WHEN ISNULL(dh.caDoiSoat, '') >= '${CK_CROSS_SHIFT_END_MATCH_FROM_CA}'
            THEN ISNULL(COALESCE(NULLIF(dh.thoiGianCho, 0), ck.thoiGianCho, dh.thoiGianCho), 0)
            ELSE ISNULL(COALESCE(dh.thoiGianCho, ck.thoiGianCho), 0)
          END AS thoiGianCho,
          COALESCE(dh.thucThu, ck.thucThu) AS thucThu,
          dh.loaiCuoc,
          dh.maHopDong,
          dh.giaHopDong,
          dh.kmVuot,
          dh.tienTruyThuKm,
          dh.phutChoVuot,
          dh.tienTruyThuGioCho,
          dh.tongTruyThu,
          dh.doanhThuThucTe,
          ISNULL(dh.isTruCuoc, 0) AS isTruCuoc,
          dh.diemDau,
          dh.diemCuoi,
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
          dh.idCuocApp,
          dh.maCuocApp,
          dh.idCuocVnpay,
          dh.maCuocVnpay,
          CASE WHEN dh.maHopDong = @maHopDongParam THEN 1 ELSE 0 END AS isCurrentLinked,
          CASE 
            WHEN dh.maHopDong IS NOT NULL AND dh.maHopDong <> @maHopDongParam THEN N'Hợp đồng (' + dh.maHopDong + N')'
            WHEN dh.idXanhSm IS NOT NULL THEN N'Xanh SM (' + COALESCE(xsm_linked.orderId, xsm_linked.maCuocGsm, NULLIF(dh.orderIdXanhSm, ''), N'#' + CAST(dh.idXanhSm AS NVARCHAR)) + N')'
            WHEN dh.idCuocVnpay IS NOT NULL THEN N'VNPAY (#' + CAST(dh.idCuocVnpay AS NVARCHAR) + N')'
            WHEN dh.idCuocApp IS NOT NULL THEN N'App KH (#' + CAST(dh.idCuocApp AS NVARCHAR) + N')'
            ELSE NULL
          END AS daGanNguonKhac,
          -- THÔNG TIN CƠ BẢN CỦA HỢP ĐỒNG ĐÃ ĐƯỢC GÁN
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

      // Tính preview truy thu cho mỗi cuốc nếu gán vào hợp đồng này
      const cuocXes = cuocsRes.recordset.map((c: any) => {
        let preview = null;
        if (hdInfo) {
          preview = tinhToanTruyThuHopDong({
            thanhTienDongHo: Number(c.thanhTien || 0),
            kmThucTe: Number(c.kmCoKhach || 0),
            thoiGianChoThucTe: Number(c.thoiGianCho || 0),
            batDau: c.ckBatDau || c.batDau || hdInfo.thoiGianBatDau,
            ketThuc: c.ckKetThuc || c.ketThuc || hdInfo.thoiGianKetThuc,
            thucThu: c.thucThu != null ? Number(c.thucThu) : null,
            hopDong: {
              maHopDong: hdInfo.maHopDong,
              giaHopDong: Number(hdInfo.giaHopDong || 0),
              kmQuyDinh: hdInfo.kmQuyDinh != null ? Number(hdInfo.kmQuyDinh) : null,
              gioChoQuyDinh: hdInfo.gioChoQuyDinh != null ? Number(hdInfo.gioChoQuyDinh) : null,
              soCho: hdInfo.soCho,
              khachDoiTuong: hdInfo.khachDoiTuong,
              thoiGianBatDau: hdInfo.thoiGianBatDau,
              thoiGianKetThuc: hdInfo.thoiGianKetThuc,
              tienKhuyenMai: hdInfo.tienKhuyenMai != null ? Number(hdInfo.tienKhuyenMai) : null,
              isGianLan: Boolean(hdInfo.isGianLan),
              lyDoHuyKhuyenMai: hdInfo.lyDoHuyKhuyenMai,
              nguoiSuaKhuyenMai: hdInfo.nguoiSuaKhuyenMai || null,
              caDoiSoat: hdInfo.caDoiSoat || null,
            },
          });
        }

        // Xác định quy tắc ưu tiên tính doanh thu thực tế preview
        let uuTienPreview = 'hopDong';
        let doanhThuThucTePreview = preview?.doanhThuThucTe ?? Number(c.thanhTien || 0);

        if (c.idXanhSm) {
          uuTienPreview = 'xanhSm';
          doanhThuThucTePreview = Number(c.doanhThuThucTe ?? c.thanhTien ?? 0);
        } else if (c.idCuocVnpay) {
          uuTienPreview = 'vnpay';
          doanhThuThucTePreview = Number(c.doanhThuThucTe ?? c.thanhTien ?? 0);
        } else if (c.idCuocApp) {
          uuTienPreview = 'hopDongOverApp';
          doanhThuThucTePreview = preview?.doanhThuThucTe ?? Number(c.thanhTien || 0);
        }

        return {
          ...c,
          preview,
          uuTienPreview,
          doanhThuThucTePreview,
        };
      });

      return NextResponse.json({
        success: true,
        type: 'cuoc-xe',
        hopDong: hdInfo,
        data: cuocXes,
      });
    }

    // ============================================================
    // TRƯỜNG HỢP 1: LẤY DANH SÁCH HỢP ĐỒNG ĐỂ GÁN VÀO CUỐC XE
    // ============================================================
    const req = pool.request();
    const conditions: string[] = ['1=1'];

    if (search) {
      conditions.push(`(
        maHopDong LIKE @search OR
        soTai LIKE @search OR
        diemDon LIKE @search OR
        diemTra LIKE @search OR
        khachDoiTuong LIKE @search
      )`);
      req.input('search', sql.NVarChar, `%${search}%`);
    }

    if (soTai) {
      const cleanSt = soTai.replace(/[-.\s]/g, '').toUpperCase();
      const cleanStNoCm = cleanSt.replace(/^CM/, '');
      conditions.push(`(
        cleanSoTai = @cleanSt OR
        cleanSoTai = @cleanStNoCm OR
        cleanSoTai = 'CM' + @cleanStNoCm
      )`);
      req.input('cleanSt', sql.NVarChar, cleanSt);
      req.input('cleanStNoCm', sql.NVarChar, cleanStNoCm);
    }

    if (ngay) {
      conditions.push('caDoiSoat = @targetCa');
      req.input('targetCa', sql.NVarChar(50), ngay);
    }

    // Không gợi ý các hợp đồng đã chuyển qua 5h sáng (chuyển sang ca khác)
    if (ngay) {
      conditions.push('(ISNULL(isQua5h, 0) = 0 OR caDoiSoat = @targetCa)');
    } else {
      conditions.push('ISNULL(isQua5h, 0) = 0');
    }

    const whereClause = conditions.join(' AND ');
    const query = `
      SELECT TOP 50
        id,
        maHopDong,
        thoiGianBatDau,
        soTai,
        bienKiemSoat,
        diemDon,
        diemTra,
        ISNULL(kmQuyDinh, 0) AS kmQuyDinh,
        ISNULL(gioChoQuyDinh, 0) AS gioChoQuyDinh,
        ISNULL(giaHopDong, 0) AS giaHopDong,
        soCho,
        chieuDi,
        khachDoiTuong,
        loaiHopDong,
        daDoDuoc,
        cuocDongHoId
      FROM [checker-namthang].[dbo].[duLieuHopDongTour]
      WHERE ${whereClause}
      ORDER BY thoiGianBatDau ASC, id ASC
    `;
    const res = await req.query(query);

    return NextResponse.json({
      success: true,
      type: 'hop-dong',
      data: res.recordset,
    });
  } catch (error: any) {
    console.error('Error in GET /api/checker/gan-hop-dong:', error);
    return NextResponse.json({ success: false, error: error?.message }, { status: 500 });
  }
}

/**
 * POST: User tự gán ID hợp đồng vào cuốc xe thô, hủy gán, hoặc kích hoạt đồng bộ tự động
 * Body: { cuocDongHoId?: number, maHopDong?: string | null, action?: 'sync' | 'unlink' | 'unlink-hd' }
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const pool = await getDbPool();

    // 0. Nếu gọi action 'sync': kích hoạt đồng bộ tự động toàn bộ cuốc xe (hoặc theo ca nếu có)
    if (body.action === 'sync') {
      const syncResult = await dongBoTatCaCuocXeHopDong(pool, body.ngayDoiSoat || body.ngay || undefined);
      return NextResponse.json({
        success: true,
        message: `Đã hoàn tất dò tự động! Cập nhật ${syncResult.manualUpdated} cuốc thủ công và khớp ${syncResult.autoMatched} cuốc tự động.`,
        syncResult,
      });
    }

    // 0.25. Nếu gọi action 'update-hop-dong-info': Sửa thông tin đăng ký của hợp đồng (KM QĐ, Giờ chờ QĐ, Giá HĐ, Số chiều, Loại HĐ, Ghi chú bắt buộc)
    if (body.action === 'update-hop-dong-info') {
      const hdId = Number(body.id || 0);
      const maHdParam = String(body.maHopDong || '').trim();
      const ghiChuRaw = String(body.ghiChu || '').trim();

      if (!hdId && !maHdParam) {
        return NextResponse.json(
          { success: false, error: 'Thiếu ID hoặc Mã hợp đồng cần cập nhật!' },
          { status: 400 }
        );
      }

      if (!ghiChuRaw) {
        return NextResponse.json(
          { success: false, error: 'Khi sửa thông tin hợp đồng bắt buộc phải nhập Ghi chú!' },
          { status: 400 }
        );
      }

      const kmQuyDinh = Math.max(0, Number(String(body.kmQuyDinh ?? 0).replace(',', '.')) || 0);
      const gioChoQuyDinh = Math.max(0, Number(String(body.gioChoQuyDinh ?? 0).replace(',', '.')) || 0);
      const giaHopDong = Math.max(0, Number(String(body.giaHopDong ?? 0).replace(/[^\d.-]/g, '')) || 0);
      const chieuDi = String(body.chieuDi || '1 chiều').trim() || '1 chiều';
      const loaiHopDong = String(body.loaiHopDong || 'Hợp đồng thường').trim() || 'Hợp đồng thường';

      const findReq = pool.request();
      if (hdId > 0) {
        findReq.input('hdId', sql.Int, hdId);
      } else {
        findReq.input('maHd', sql.NVarChar, maHdParam);
      }
      const existingRes = await findReq.query(`
        SELECT TOP 1 *
        FROM [checker-namthang].[dbo].[duLieuHopDongTour]
        WHERE ${hdId > 0 ? 'id = @hdId' : 'maHopDong = @maHd'}
        ORDER BY id DESC
      `);

      if (existingRes.recordset.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Không tìm thấy hợp đồng cần chỉnh sửa trong CSDL!' },
          { status: 404 }
        );
      }

      const hdRow = existingRes.recordset[0];
      await pool.request().query(`
        IF COL_LENGTH('[checker-namthang].[dbo].[duLieuHopDongTour]', 'ghiChuSuaHopDong') IS NULL
        BEGIN
          ALTER TABLE [checker-namthang].[dbo].[duLieuHopDongTour] ADD ghiChuSuaHopDong NVARCHAR(500) NULL;
        END
      `);

      const updHdReq = pool.request();
      updHdReq.input('id', sql.Int, hdRow.id);
      updHdReq.input('kmQuyDinh', sql.Decimal(10, 2), kmQuyDinh);
      updHdReq.input('gioChoQuyDinh', sql.Decimal(10, 2), gioChoQuyDinh);
      updHdReq.input('giaHopDong', sql.Decimal(18, 2), giaHopDong);
      updHdReq.input('chieuDi', sql.NVarChar(50), chieuDi);
      updHdReq.input('loaiHopDong', sql.NVarChar(100), loaiHopDong);
      updHdReq.input('ghiChu', sql.NVarChar(500), ghiChuRaw);

      await updHdReq.query(`
        UPDATE [checker-namthang].[dbo].[duLieuHopDongTour]
        SET kmQuyDinh = @kmQuyDinh,
            gioChoQuyDinh = @gioChoQuyDinh,
            giaHopDong = @giaHopDong,
            chieuDi = @chieuDi,
            loaiHopDong = @loaiHopDong,
            ghiChu = @ghiChu,
            ghiChuSuaHopDong = @ghiChu
        WHERE id = @id
      `);

      // Nếu hợp đồng đã ghép với cuốc xe đồng hồ, tính toán lại truy thu & doanh thu thực tế ngay lập tức
      if (hdRow.cuocDongHoId || hdRow.maHopDong) {
        const findDhReq = pool.request();
        findDhReq.input('cuocId', sql.Int, Number(hdRow.cuocDongHoId || 0));
        findDhReq.input('maHopDong', sql.NVarChar, String(hdRow.maHopDong || ''));
        const dhRes = await findDhReq.query(`
          SELECT *
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo]
          WHERE (id = @cuocId AND @cuocId > 0)
             OR (maHopDong = @maHopDong AND @maHopDong <> '')
        `);

        for (const cuoc of dhRes.recordset) {
          await enrichCuocWithMissingCkFrom19Dec(pool, cuoc, cuoc.caDoiSoat || hdRow.caDoiSoat);
          const thanhTienDh = Number(cuoc.thanhTien || 0);
          const kmTt = Number(cuoc.kmCoKhach || 0);
          const tgChoTt = Number(cuoc.thoiGianCho || 0);

          const calc = tinhToanTruyThuHopDong({
            thanhTienDongHo: thanhTienDh,
            kmThucTe: kmTt,
            thoiGianChoThucTe: tgChoTt,
            batDau: cuoc.ckBatDau || cuoc.batDau || hdRow.thoiGianBatDau,
            ketThuc: cuoc.ckKetThuc || cuoc.ketThuc || hdRow.thoiGianKetThuc,
            thucThu: cuoc.thucThu != null ? Number(cuoc.thucThu) : null,
            hopDong: {
              maHopDong: hdRow.maHopDong,
              giaHopDong,
              kmQuyDinh,
              gioChoQuyDinh,
              soCho: hdRow.soCho,
              khachDoiTuong: hdRow.khachDoiTuong,
              thoiGianBatDau: hdRow.thoiGianBatDau,
              thoiGianKetThuc: hdRow.thoiGianKetThuc,
              tienKhuyenMai: hdRow.tienKhuyenMai != null ? Number(hdRow.tienKhuyenMai) : null,
              isGianLan: Boolean(hdRow.isGianLan),
              lyDoHuyKhuyenMai: hdRow.lyDoHuyKhuyenMai,
              nguoiSuaKhuyenMai: hdRow.nguoiSuaKhuyenMai || null,
              caDoiSoat: hdRow.caDoiSoat || null,
              loaiHopDong,
              soTai: hdRow.soTai || cuoc.soHieu,
              khuVuc: hdRow.khuVuc,
            },
          });

          const hasXanhSm = Boolean(cuoc.idXanhSm);
          const hasVnpay = Boolean(cuoc.idCuocVnpay);
          const hasApp = Boolean(cuoc.idCuocApp);

          let finalLoaiCuoc = 'Cuốc hợp đồng';
          let finalDoanhThuThucTe = calc.doanhThuThucTe;

          if (hasXanhSm) {
            finalLoaiCuoc = 'Cuốc app Xanh SM';
            finalDoanhThuThucTe = Number(cuoc.doanhThuThucTe ?? thanhTienDh);
          } else if (hasVnpay) {
            finalLoaiCuoc = 'Cuốc app VNPAY';
            finalDoanhThuThucTe = Number(cuoc.doanhThuThucTe ?? thanhTienDh);
          } else if (hasApp) {
            finalLoaiCuoc = 'Cuốc hợp đồng';
            if (calc.isHuyKhongDu20Km || hdRow.isHuy || calc.doanhThuThucTe === 0) {
              const appCheck = await pool.request().input('appId', sql.Int, Number(cuoc.idCuocApp)).query(`
                SELECT TOP 1 doanhThuThucTe FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK) WHERE id = @appId
              `);
              const appDt = Number(appCheck.recordset[0]?.doanhThuThucTe || 0);
              finalDoanhThuThucTe = appDt > 0 ? appDt : Number(cuoc.doanhThuThucTe || thanhTienDh);
            } else {
              finalDoanhThuThucTe = calc.doanhThuThucTe;
            }
          } else if (calc.isHuyKhongDu20Km || hdRow.isHuy || calc.doanhThuThucTe === 0) {
            finalDoanhThuThucTe = thanhTienDh;
          }

          const isPqContract = Boolean(
            (hdRow.soTai && String(hdRow.soTai).toUpperCase().startsWith('PQ')) ||
            (cuoc.soHieu && String(cuoc.soHieu).toUpperCase().startsWith('PQ')) ||
            (hdRow.khuVuc && /phú quốc|phu quoc|^pq$/i.test(String(hdRow.khuVuc)))
          );
          const finalThoiGianCho = (isPqContract || gioChoQuyDinh === 24) ? calc.thoiGianChoThucTe : Number(cuoc.thoiGianCho || 0);

          const uDhReq = pool.request();
          uDhReq.input('id', sql.Int, cuoc.id);
          uDhReq.input('giaHopDong', sql.Decimal(18, 2), calc.giaHopDong);
          uDhReq.input('kmVuot', sql.Decimal(10, 2), calc.kmVuot);
          uDhReq.input('tienTruyThuKm', sql.Decimal(18, 2), calc.tienTruyThuKm);
          uDhReq.input('phutChoVuot', sql.Int, calc.phutChoVuot);
          uDhReq.input('thoiGianCho', sql.Decimal(10, 2), finalThoiGianCho);
          uDhReq.input('tienTruyThuGioCho', sql.Decimal(18, 2), calc.tienTruyThuGioCho);
          uDhReq.input('tienTruyThuChenhLech', sql.Decimal(18, 2), calc.tienTruyThuChenhLech || 0);
          uDhReq.input('tongTruyThu', sql.Decimal(18, 2), calc.tongTruyThu);
          uDhReq.input('doanhThuThucTe', sql.Decimal(18, 2), finalDoanhThuThucTe);
          uDhReq.input('loaiCuoc', sql.NVarChar, finalLoaiCuoc);

          await uDhReq.query(`
            UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
            SET giaHopDong = @giaHopDong,
                kmVuot = @kmVuot,
                tienTruyThuKm = @tienTruyThuKm,
                phutChoVuot = @phutChoVuot,
                thoiGianCho = @thoiGianCho,
                tienTruyThuGioCho = @tienTruyThuGioCho,
                tienTruyThuChenhLech = @tienTruyThuChenhLech,
                tongTruyThu = @tongTruyThu,
                doanhThuThucTe = @doanhThuThucTe,
                loaiCuoc = @loaiCuoc
            WHERE id = @id
          `);
        }
      }

      invalidateShiftWorksCache();

      return NextResponse.json({
        success: true,
        message: `Đã cập nhật thành công thông tin hợp đồng ${hdRow.maHopDong || '#' + hdRow.id}!`,
      });
    }

    // 0.5. Nếu gọi action 'unlink-hd' (hủy gán từ phía hợp đồng)
    if (body.action === 'unlink-hd' || (body.maHopDong && body.action === 'unlink')) {
      const maHd = String(body.maHopDong).trim();
      const findCuocLinked = await pool.request().input('maHd', sql.NVarChar, maHd).query(`
        SELECT id, kmCoKhach, thanhTien, idXanhSm, orderIdXanhSm, idCuocVnpay, maCuocVnpay, idCuocApp, maCuocApp, doanhThuThucTe
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] 
        WHERE maHopDong = @maHd
      `);
      for (const c of findCuocLinked.recordset) {
        let restoredLoaiCuoc = 'Cuốc lẻ';
        let restoredDoanhThu = Number(c.thanhTien || 0);
        let restoredMaCuoc: string | null = null;

        if (c.idXanhSm) {
          restoredLoaiCuoc = 'Cuốc app Xanh SM';
          restoredDoanhThu = Number(c.doanhThuThucTe ?? c.thanhTien ?? 0);
          restoredMaCuoc = c.orderIdXanhSm;
        } else if (c.idCuocVnpay) {
          restoredLoaiCuoc = 'Cuốc app VNPAY';
          restoredDoanhThu = Number(c.doanhThuThucTe ?? c.thanhTien ?? 0);
          restoredMaCuoc = c.maCuocVnpay;
        } else if (c.idCuocApp) {
          restoredLoaiCuoc = 'Cuốc app khách hàng';
          restoredMaCuoc = c.maCuocApp;
          const appRowRes = await pool.request().input('appId', sql.Int, Number(c.idCuocApp)).input('dhId', sql.Int, Number(c.id)).query(`
            SELECT TOP 1 id, kmApp, giaApp FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK)
            WHERE id = @appId OR cuocDongHoId = @dhId
          `);
          const appRow = appRowRes.recordset[0];
          if (appRow) {
            const kmDhVal = Number(c.kmCoKhach || 0);
            const giaDhVal = Number(c.thanhTien || 0);
            const kmAppVal = Number(appRow.kmApp || 0);
            const giaAppVal = Number(appRow.giaApp || 0);
            const diffKm = Math.round(Math.abs(kmDhVal - kmAppVal) * 10000) / 10000;
            let nguong = 0.5;
            let chuoiChoPhep = '0.5 km';
            if (kmAppVal >= 20) {
              nguong = Number((kmAppVal * 0.07).toFixed(2));
              chuoiChoPhep = `${nguong} km (7%)`;
            } else if (kmAppVal > 5) {
              nguong = 1.0;
              chuoiChoPhep = '1 km';
            }
            const isVuot = diffKm > nguong;
            restoredDoanhThu = isVuot ? giaDhVal : giaAppVal;
            await pool.request()
              .input('appId', sql.Int, appRow.id)
              .input('kmThucTe', sql.Decimal(10, 2), kmDhVal)
              .input('giaDongHo', sql.Decimal(18, 2), giaDhVal)
              .input('chenhLechKm', sql.Decimal(10, 2), diffKm)
              .input('chenhLechChoPhep', sql.NVarChar(50), chuoiChoPhep)
              .input('isVuotNguongKm', sql.Bit, isVuot ? 1 : 0)
              .input('doanhThuThucTe', sql.Decimal(18, 2), restoredDoanhThu)
              .query(`
                UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
                SET kmThucTe = @kmThucTe,
                    giaDongHo = @giaDongHo,
                    chenhLechKm = @chenhLechKm,
                    chenhLechChoPhep = @chenhLechChoPhep,
                    isVuotNguongKm = @isVuotNguongKm,
                    doanhThuThucTe = @doanhThuThucTe
                WHERE id = @appId
              `);
          } else {
            restoredDoanhThu = Number(c.thanhTien || 0);
          }
        }

        const unReq = pool.request();
        unReq.input('id', sql.Int, c.id);
        unReq.input('loaiCuoc', sql.NVarChar, restoredLoaiCuoc);
        unReq.input('doanhThu', sql.Decimal(18, 2), restoredDoanhThu);
        unReq.input('maCuoc', sql.NVarChar, restoredMaCuoc);
        await unReq.query(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
          SET maHopDong = NULL,
              maCuoc = @maCuoc,
              giaHopDong = NULL,
              kmVuot = NULL,
              tienTruyThuKm = NULL,
              phutChoVuot = NULL,
              tienTruyThuGioCho = NULL,
              tienTruyThuChenhLech = NULL,
              tongTruyThu = NULL,
              doanhThuThucTe = @doanhThu,
              loaiCuoc = @loaiCuoc,
              isManualHopDong = 1
          WHERE id = @id
        `);
      }
      await pool.request().input('maHd', sql.NVarChar, maHd).query(`
        UPDATE [checker-namthang].[dbo].[duLieuHopDongTour]
        SET daDoDuoc = 0,
            cuocDongHoId = NULL,
            ghiChu = NULLIF(LTRIM(RTRIM(
              REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
                ISNULL(ghiChu, N''),
                N'; Huỷ do trùng cuốc xanh SM', N''),
                N'Huỷ do trùng cuốc xanh SM', N''),
                N'; Huỷ do trùng cuốc VNPAY', N''),
                N'Huỷ do trùng cuốc VNPAY', N''),
                N'; Hủy do không đủ 20km', N''),
                N'Hủy do không đủ 20km', N'')
            )), N'')
        WHERE maHopDong = @maHd
      `);
      invalidateShiftWorksCache();
      return NextResponse.json({
        success: true,
        message: `Đã hủy gán thành công hợp đồng ${maHd}! Cuốc xe đã được khôi phục về trạng thái ban đầu.`,
      });
    }

    const { cuocDongHoId, maHopDong } = body;

    if (!cuocDongHoId) {
      return NextResponse.json(
        { success: false, error: 'Thiếu cuocDongHoId (ID cuốc xe đồng hồ)' },
        { status: 400 }
      );
    }

    // 1. Tìm cuốc xe đồng hồ hiện tại
    const findCuocReq = pool.request();
    findCuocReq.input('id', sql.Int, cuocDongHoId);
    const cuocRes = await findCuocReq.query(`
      SELECT TOP 1 *
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo]
      WHERE id = @id
    `);

    if (cuocRes.recordset.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Không tìm thấy cuốc xe đồng hồ tương ứng' },
        { status: 404 }
      );
    }

    const cuoc = cuocRes.recordset[0];
    const thanhTienDongHo = Number(cuoc.thanhTien || 0);
    const kmThucTe = Number(cuoc.kmCoKhach || 0);
    const thoiGianChoThucTe = Number(cuoc.thoiGianCho || 0);

    // 2. Nếu người dùng muốn HỦY GÁN hợp đồng (maHopDong rỗng hoặc null)
    if (!maHopDong || String(maHopDong).trim() === '') {
      const oldMaHopDong = cuoc.maHopDong;
      let restoredLoaiCuoc = 'Cuốc lẻ';
      let restoredDoanhThu = thanhTienDongHo;
      let restoredMaCuoc: string | null = null;

      if (cuoc.idXanhSm) {
        restoredLoaiCuoc = 'Cuốc app Xanh SM';
        restoredDoanhThu = Number(cuoc.doanhThuThucTe ?? thanhTienDongHo);
        restoredMaCuoc = cuoc.orderIdXanhSm;
      } else if (cuoc.idCuocVnpay) {
        restoredLoaiCuoc = 'Cuốc app VNPAY';
        restoredDoanhThu = Number(cuoc.doanhThuThucTe ?? thanhTienDongHo);
        restoredMaCuoc = cuoc.maCuocVnpay;
      } else if (cuoc.idCuocApp) {
        restoredLoaiCuoc = 'Cuốc app khách hàng';
        restoredMaCuoc = cuoc.maCuocApp;
        const appRowRes = await pool.request().input('appId', sql.Int, Number(cuoc.idCuocApp)).input('dhId', sql.Int, Number(cuocDongHoId)).query(`
          SELECT TOP 1 id, kmApp, giaApp FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK)
          WHERE id = @appId OR cuocDongHoId = @dhId
        `);
        const appRow = appRowRes.recordset[0];
        if (appRow) {
          const kmAppVal = Number(appRow.kmApp || 0);
          const giaAppVal = Number(appRow.giaApp || 0);
          const diffKm = Math.round(Math.abs(kmThucTe - kmAppVal) * 10000) / 10000;
          let nguong = 0.5;
          let chuoiChoPhep = '0.5 km';
          if (kmAppVal >= 20) {
            nguong = Number((kmAppVal * 0.07).toFixed(2));
            chuoiChoPhep = `${nguong} km (7%)`;
          } else if (kmAppVal > 5) {
            nguong = 1.0;
            chuoiChoPhep = '1 km';
          }
          const isVuot = diffKm > nguong;
          restoredDoanhThu = isVuot ? thanhTienDongHo : giaAppVal;
          await pool.request()
            .input('appId', sql.Int, appRow.id)
            .input('kmThucTe', sql.Decimal(10, 2), kmThucTe)
            .input('giaDongHo', sql.Decimal(18, 2), thanhTienDongHo)
            .input('chenhLechKm', sql.Decimal(10, 2), diffKm)
            .input('chenhLechChoPhep', sql.NVarChar(50), chuoiChoPhep)
            .input('isVuotNguongKm', sql.Bit, isVuot ? 1 : 0)
            .input('doanhThuThucTe', sql.Decimal(18, 2), restoredDoanhThu)
            .query(`
              UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
              SET kmThucTe = @kmThucTe,
                  giaDongHo = @giaDongHo,
                  chenhLechKm = @chenhLechKm,
                  chenhLechChoPhep = @chenhLechChoPhep,
                  isVuotNguongKm = @isVuotNguongKm,
                  doanhThuThucTe = @doanhThuThucTe
              WHERE id = @appId
            `);
        } else {
          restoredDoanhThu = thanhTienDongHo;
        }
      }

      const resetReq = pool.request();
      resetReq.input('id', sql.Int, cuocDongHoId);
      resetReq.input('loaiCuoc', sql.NVarChar, restoredLoaiCuoc);
      resetReq.input('doanhThu', sql.Decimal(18, 2), restoredDoanhThu);
      resetReq.input('maCuoc', sql.NVarChar, restoredMaCuoc);
      await resetReq.query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
        SET maHopDong = NULL,
            maCuoc = @maCuoc,
            giaHopDong = NULL,
            kmVuot = NULL,
            tienTruyThuKm = NULL,
            phutChoVuot = NULL,
            tienTruyThuGioCho = NULL,
            tienTruyThuChenhLech = NULL,
            tongTruyThu = NULL,
            doanhThuThucTe = @doanhThu,
            loaiCuoc = @loaiCuoc,
            isManualHopDong = 1
        WHERE id = @id
      `);

      // Reset trạng thái dò của hợp đồng cũ nếu có
      if (oldMaHopDong) {
        const resetHdReq = pool.request();
        resetHdReq.input('oldMaHopDong', sql.NVarChar, oldMaHopDong);
        await resetHdReq.query(`
          UPDATE [checker-namthang].[dbo].[duLieuHopDongTour]
          SET daDoDuoc = 0,
              cuocDongHoId = NULL,
              ghiChu = NULLIF(LTRIM(RTRIM(
                REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
                  ISNULL(ghiChu, N''),
                  N'; Huỷ do trùng cuốc xanh SM', N''),
                  N'Huỷ do trùng cuốc xanh SM', N''),
                  N'; Huỷ do trùng cuốc VNPAY', N''),
                  N'Huỷ do trùng cuốc VNPAY', N''),
                  N'; Hủy do không đủ 20km', N''),
                  N'Hủy do không đủ 20km', N'')
              )), N'')
          WHERE maHopDong = @oldMaHopDong
        `);
      }

      invalidateShiftWorksCache();
      return NextResponse.json({
        success: true,
        message: 'Đã hủy gán hợp đồng. Doanh thu thực tế đã được khôi phục!',
        data: {
          id: cuocDongHoId,
          maHopDong: null,
          giaHopDong: null,
          doanhThuThucTe: restoredDoanhThu,
          tongTruyThu: 0,
        },
      });
    }

    // 3. Nếu người dùng GÁN MÃ HỢP ĐỒNG:
    if (cuoc.isTruCuoc) {
      return NextResponse.json(
        { success: false, error: 'Cuốc xe này đã được trừ ra khỏi đối soát (isTruCuoc), không thể gán vào hợp đồng.' },
        { status: 400 }
      );
    }

    // Tìm hợp đồng theo mã trong duLieuHopDongTour (ưu tiên đúng ID hoặc đúng ca của cuốc xe đồng hồ)
    const cuocCa = cuoc.caDoiSoat || getShiftDateStr(cuoc.ckBatDau || cuoc.batDau);
    const reqHopDongId = Number(body.hopDongId || 0);
    const findHdReq = pool.request();
    findHdReq.input('maHopDong', sql.NVarChar, String(maHopDong).trim());
    findHdReq.input('hdId', sql.Int, reqHopDongId);
    findHdReq.input('cuocCa', sql.VarChar(20), cuocCa || '');
    const hdRes = await findHdReq.query(`
      SELECT TOP 1 *
      FROM [checker-namthang].[dbo].[duLieuHopDongTour]
      WHERE maHopDong = @maHopDong OR (@hdId > 0 AND id = @hdId)
      ORDER BY
        CASE WHEN @hdId > 0 AND id = @hdId THEN 0 ELSE 1 END ASC,
        CASE WHEN @cuocCa <> '' AND caDoiSoat = @cuocCa THEN 0 ELSE 1 END ASC,
        thoiGianBatDau DESC,
        id DESC
    `);

    if (hdRes.recordset.length === 0) {
      return NextResponse.json(
        { success: false, error: `Không tìm thấy hợp đồng nào có mã "${maHopDong}" trong CSDL` },
        { status: 404 }
      );
    }

    const hd = hdRes.recordset[0];

    // Kiểm tra ràng buộc ca đối soát: Cho phép gán nếu cùng ca hoặc thuộc ca gốc / ca chuyển qua 5h của hợp đồng
    const hdCa = hd.caDoiSoat || getShiftDateStr(hd.thoiGianBatDau);
    const hdNgayGoc = hd.ngayGoc || getShiftDateStr(hd.thoiGianBatDau);
    if (cuocCa && hdCa && cuocCa !== hdCa && cuocCa !== hdNgayGoc) {
      return NextResponse.json(
        { success: false, error: `Hợp đồng thuộc ca ${hdCa}, nhưng cuốc xe đồng hồ thuộc ca ${cuocCa}. Không được gán chéo ca!` },
        { status: 400 }
      );
    }

    // 4. Tính toán truy thu và doanh thu theo hợp đồng
    await enrichCuocWithMissingCkFrom19Dec(pool, cuoc, cuocCa || hdCa);
    const effectiveThoiGianChoThucTe = Number(cuoc.thoiGianCho || thoiGianChoThucTe || 0);

    const tinhToan = tinhToanTruyThuHopDong({
      thanhTienDongHo,
      kmThucTe,
      thoiGianChoThucTe: effectiveThoiGianChoThucTe,
      batDau: cuoc.ckBatDau || cuoc.batDau || hd.thoiGianBatDau,
      ketThuc: cuoc.ckKetThuc || cuoc.ketThuc || hd.thoiGianKetThuc,
      thucThu: cuoc.thucThu != null ? Number(cuoc.thucThu) : null,
      hopDong: {
        maHopDong: hd.maHopDong,
        giaHopDong: Number(hd.giaHopDong || 0),
        kmQuyDinh: hd.kmQuyDinh != null ? Number(hd.kmQuyDinh) : null,
        gioChoQuyDinh: hd.gioChoQuyDinh != null ? Number(hd.gioChoQuyDinh) : null,
        soCho: hd.soCho,
        khachDoiTuong: hd.khachDoiTuong,
        thoiGianBatDau: hd.thoiGianBatDau,
        thoiGianKetThuc: hd.thoiGianKetThuc,
        tienKhuyenMai: hd.tienKhuyenMai != null ? Number(hd.tienKhuyenMai) : null,
        isGianLan: Boolean(hd.isGianLan),
        lyDoHuyKhuyenMai: hd.lyDoHuyKhuyenMai,
        nguoiSuaKhuyenMai: hd.nguoiSuaKhuyenMai || null,
        caDoiSoat: cuocCa || hdCa || hd.caDoiSoat || null,
        loaiHopDong: hd.loaiHopDong,
        soTai: hd.soTai || cuoc.soHieu,
        khuVuc: hd.khuVuc,
      },
    });

    // 4.5. Giải phóng hợp đồng khác đang trỏ vào cuốc này (nếu có)
    // Và giải phóng cuốc đồng hồ cũ mà hợp đồng này từng trỏ vào (nếu có)
    // LƯU Ý QUAN TRỌNG: Không xóa liên kết của Xanh SM, VNPAY, App KH vì có thể cùng là 1 cuốc xe thực tế!
    const clearReq = pool.request();
    clearReq.input('id', sql.Int, cuocDongHoId);
    clearReq.input('maHopDong', sql.NVarChar, tinhToan.maHopDong);
    await clearReq.query(`
      -- Hủy liên kết ở các hợp đồng khác đang trỏ vào cuốc này
      UPDATE [checker-namthang].[dbo].[duLieuHopDongTour]
      SET daDoDuoc = 0,
          cuocDongHoId = NULL,
          ghiChu = NULLIF(LTRIM(RTRIM(
            REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
              ISNULL(ghiChu, N''),
              N'; Huỷ do trùng cuốc xanh SM', N''),
              N'Huỷ do trùng cuốc xanh SM', N''),
              N'; Huỷ do trùng cuốc VNPAY', N''),
              N'Huỷ do trùng cuốc VNPAY', N''),
              N'; Hủy do không đủ 20km', N''),
              N'Hủy do không đủ 20km', N'')
          )), N'')
      WHERE cuocDongHoId = @id AND maHopDong <> @maHopDong;

      -- Khôi phục cuốc App KH ở cuốc đồng hồ cũ (nếu có) trước khi gỡ maHopDong
      UPDATE app
      SET app.kmThucTe = ISNULL(dh.kmCoKhach, 0),
          app.giaDongHo = ISNULL(dh.thanhTien, 0),
          app.chenhLechKm = ROUND(ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(app.kmApp, 0)), 4),
          app.chenhLechChoPhep = CASE 
            WHEN ISNULL(app.kmApp, 0) <= 5 THEN N'0.5 km'
            WHEN ISNULL(app.kmApp, 0) < 20 THEN N'1 km'
            ELSE CAST(ROUND(ISNULL(app.kmApp, 0) * 0.07, 2) AS NVARCHAR(20)) + N' km (7%)'
          END,
          app.isVuotNguongKm = CASE 
            WHEN ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(app.kmApp, 0)) > (CASE WHEN ISNULL(app.kmApp, 0) <= 5 THEN 0.5 WHEN ISNULL(app.kmApp, 0) < 20 THEN 1.0 ELSE ROUND(ISNULL(app.kmApp, 0) * 0.07, 2) END) THEN 1
            ELSE 0
          END,
          app.doanhThuThucTe = CASE 
            WHEN ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(app.kmApp, 0)) > (CASE WHEN ISNULL(app.kmApp, 0) <= 5 THEN 0.5 WHEN ISNULL(app.kmApp, 0) < 20 THEN 1.0 ELSE ROUND(ISNULL(app.kmApp, 0) * 0.07, 2) END) THEN ISNULL(dh.thanhTien, 0)
            ELSE ISNULL(app.giaApp, 0)
          END
      FROM [checker-namthang].[dbo].[duLieuCuocApp] app
      INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh ON (dh.id = app.cuocDongHoId OR dh.idCuocApp = app.id)
      WHERE dh.maHopDong = @maHopDong AND dh.id <> @id
        AND dh.idXanhSm IS NULL AND dh.idCuocVnpay IS NULL;

      -- Hủy liên kết ở cuốc đồng hồ cũ mà hợp đồng này từng trỏ vào
      UPDATE dh
      SET dh.maHopDong = NULL,
          dh.giaHopDong = NULL,
          dh.kmVuot = 0,
          dh.tienTruyThuKm = 0,
          dh.phutChoVuot = 0,
          dh.tienTruyThuGioCho = 0,
          dh.tienTruyThuChenhLech = 0,
          dh.tongTruyThu = 0,
          dh.isManualHopDong = 0,
          dh.maCuoc = CASE 
            WHEN dh.idXanhSm IS NOT NULL THEN dh.orderIdXanhSm 
            WHEN dh.idCuocVnpay IS NOT NULL THEN dh.maCuocVnpay 
            WHEN dh.idCuocApp IS NOT NULL THEN dh.maCuocApp 
            ELSE NULL 
          END,
          dh.loaiCuoc = CASE 
            WHEN dh.idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
            WHEN dh.idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
            WHEN dh.idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng'
            ELSE N'Cuốc lẻ'
          END,
          dh.doanhThuThucTe = CASE 
            WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL THEN dh.doanhThuThucTe 
            WHEN dh.idCuocApp IS NOT NULL THEN COALESCE(
              (SELECT TOP 1 NULLIF(a.doanhThuThucTe, 0) FROM [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK) WHERE a.id = dh.idCuocApp OR a.cuocDongHoId = dh.id),
              dh.thanhTien
            )
            ELSE dh.thanhTien 
          END
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
      WHERE dh.maHopDong = @maHopDong AND dh.id <> @id;
    `);

    // 4.6. Xác định quy tắc ưu tiên tính doanh thu thực tế và phân loại cuốc:
    // - Nếu Xanh SM / VNPAY trùng Hợp đồng: Ưu tiên tính theo Xanh SM (hoặc VNPAY)
    // - Nếu App Khách Hàng trùng Hợp đồng: Ưu tiên tính theo Hợp đồng
    // - Nếu chỉ có Hợp đồng (cuốc lẻ): Tính theo Hợp đồng
    const hasXanhSm = Boolean(cuoc.idXanhSm);
    const hasVnpay = Boolean(cuoc.idCuocVnpay);
    const hasApp = Boolean(cuoc.idCuocApp);

    let finalLoaiCuoc = 'Cuốc hợp đồng';
    let finalDoanhThuThucTe = tinhToan.doanhThuThucTe;
    let ghiChuUuTien = '';

    if (hasXanhSm) {
      finalLoaiCuoc = 'Cuốc app Xanh SM';
      finalDoanhThuThucTe = Number(cuoc.doanhThuThucTe ?? thanhTienDongHo);
      ghiChuUuTien = ' (Huỷ do trùng cuốc xanh SM - Ưu tiên tính doanh thu theo Xanh SM)';
    } else if (hasVnpay) {
      finalLoaiCuoc = 'Cuốc app VNPAY';
      finalDoanhThuThucTe = Number(cuoc.doanhThuThucTe ?? thanhTienDongHo);
      ghiChuUuTien = ' (Huỷ do trùng cuốc VNPAY - Ưu tiên tính doanh thu theo VNPAY)';
    } else if (hasApp) {
      finalLoaiCuoc = 'Cuốc hợp đồng';
      if (tinhToan.isHuyKhongDu20Km || hd.isHuy || tinhToan.doanhThuThucTe === 0) {
        const appCheck = await pool.request().input('appId', sql.Int, Number(cuoc.idCuocApp)).query(`
          SELECT TOP 1 doanhThuThucTe FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK) WHERE id = @appId
        `);
        const appDt = Number(appCheck.recordset[0]?.doanhThuThucTe || 0);
        finalDoanhThuThucTe = appDt > 0 ? appDt : Number(cuoc.doanhThuThucTe || thanhTienDongHo);
        ghiChuUuTien = ' (Hợp đồng bị hủy: Tính doanh thu theo App Khách Hàng)';
      } else {
        finalDoanhThuThucTe = tinhToan.doanhThuThucTe;
        ghiChuUuTien = ' (Trùng App Khách Hàng: Hủy cuốc App KH do có đăng ký hợp đồng, ưu tiên tính doanh thu theo Hợp đồng)';
        await pool.request().input('appId', sql.Int, Number(cuoc.idCuocApp)).query(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
          SET kmThucTe = 0,
              giaDongHo = 0,
              chenhLechKm = 0,
              chenhLechChoPhep = NULL,
              isVuotNguongKm = 0,
              doanhThuThucTe = 0
          WHERE id = @appId;
        `);
      }
    } else if (tinhToan.isHuyKhongDu20Km || hd.isHuy || tinhToan.doanhThuThucTe === 0) {
      finalDoanhThuThucTe = thanhTienDongHo;
    }

    // 5. Cập nhật vào duLieuCuocDongHo (Giữ nguyên idXanhSm, idCuocApp, idCuocVnpay)
    const updateReq = pool.request();
    updateReq.input('id', sql.Int, cuocDongHoId);
    updateReq.input('maHopDong', sql.NVarChar, tinhToan.maHopDong);
    updateReq.input('giaHopDong', sql.Decimal(18, 2), tinhToan.giaHopDong);
    updateReq.input('kmVuot', sql.Decimal(10, 2), tinhToan.kmVuot);
    updateReq.input('tienTruyThuKm', sql.Decimal(18, 2), tinhToan.tienTruyThuKm);
    updateReq.input('phutChoVuot', sql.Int, tinhToan.phutChoVuot);
    const isPqContract = Boolean(
      (hd.soTai && String(hd.soTai).toUpperCase().startsWith('PQ')) ||
      (cuoc.soHieu && String(cuoc.soHieu).toUpperCase().startsWith('PQ')) ||
      (hd.khuVuc && /phú quốc|phu quoc|^pq$/i.test(String(hd.khuVuc)))
    );
    const finalThoiGianCho = (isPqContract || hd.gioChoQuyDinh === 24) ? tinhToan.thoiGianChoThucTe : Number(cuoc.thoiGianCho || 0);
    updateReq.input('thoiGianCho', sql.Decimal(10, 2), finalThoiGianCho);
    updateReq.input('tienTruyThuGioCho', sql.Decimal(18, 2), tinhToan.tienTruyThuGioCho);
    updateReq.input('tienTruyThuChenhLech', sql.Decimal(18, 2), tinhToan.tienTruyThuChenhLech || 0);
    updateReq.input('tongTruyThu', sql.Decimal(18, 2), tinhToan.tongTruyThu);
    updateReq.input('doanhThuThucTe', sql.Decimal(18, 2), finalDoanhThuThucTe);
    updateReq.input('loaiCuoc', sql.NVarChar, finalLoaiCuoc);

    await updateReq.query(`
      UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
      SET maHopDong = @maHopDong,
          maCuoc = COALESCE(orderIdXanhSm, maCuocVnpay, @maHopDong, maCuocApp),
          giaHopDong = @giaHopDong,
          kmVuot = @kmVuot,
          tienTruyThuKm = @tienTruyThuKm,
          phutChoVuot = @phutChoVuot,
          thoiGianCho = @thoiGianCho,
          tienTruyThuGioCho = @tienTruyThuGioCho,
          tienTruyThuChenhLech = @tienTruyThuChenhLech,
          tongTruyThu = @tongTruyThu,
          doanhThuThucTe = @doanhThuThucTe,
          loaiCuoc = @loaiCuoc,
          isManualHopDong = 1
      WHERE id = @id
    `);

    // Cập nhật hợp đồng trong duLieuHopDongTour: daDoDuoc = 1, cuocDongHoId = @id
    // Đồng thời nếu gán vào cuốc của ca gốc (ngayGoc) thì đưa hợp đồng về đúng ca của cuốc xe và xóa bản trùng (nếu có)
    const updateHdReq = pool.request();
    updateHdReq.input('hdId', sql.Int, hd.id);
    updateHdReq.input('maHopDong', sql.NVarChar, hd.maHopDong);
    updateHdReq.input('cuocId', sql.Int, cuocDongHoId);
    updateHdReq.input('cuocCa', sql.VarChar(20), cuocCa || hdCa || '');
    updateHdReq.input('isHuy', tinhToan.isHuyKhongDu20Km ? 1 : 0);
    updateHdReq.input('isTrungXsm', hasXanhSm ? 1 : 0);
    updateHdReq.input('isTrungVnp', !hasXanhSm && hasVnpay ? 1 : 0);
    updateHdReq.input('tienKhuyenMai', sql.Decimal(18, 2), Number(tinhToan.tienGiam15 || tinhToan.tienKhuyenMai || 0));
    await updateHdReq.query(`
      DELETE FROM [checker-namthang].[dbo].[duLieuHopDongTour]
      WHERE maHopDong = @maHopDong AND id <> @hdId AND ISNULL(daDoDuoc, 0) = 0;

      UPDATE [checker-namthang].[dbo].[duLieuHopDongTour]
      SET daDoDuoc = 1,
          cuocDongHoId = @cuocId,
          tienKhuyenMai = CASE
            WHEN nguoiSuaKhuyenMai IS NULL AND ISNULL(isGianLan, 0) = 0 AND @tienKhuyenMai > 0 AND @isTrungXsm = 0 AND @isTrungVnp = 0 AND @isHuy = 0
            THEN @tienKhuyenMai
            ELSE tienKhuyenMai
          END,
          caDoiSoat = CASE WHEN @cuocCa <> '' THEN @cuocCa ELSE caDoiSoat END,
          isQua5h = CASE WHEN @cuocCa <> '' AND ISNULL(ngayGoc, @cuocCa) = @cuocCa THEN 0 ELSE isQua5h END,
          ghiChu = CASE 
            WHEN @isTrungXsm = 1 THEN 
              CASE 
                WHEN NULLIF(LTRIM(RTRIM(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(ghiChu, N''), N'; Huỷ do trùng cuốc VNPAY', N''), N'Huỷ do trùng cuốc VNPAY', N''), N'; Hủy do không đủ 20km', N''), N'Hủy do không đủ 20km', N''))), N'') IS NULL THEN N'Huỷ do trùng cuốc xanh SM'
                WHEN CHARINDEX(N'Huỷ do trùng cuốc xanh SM', ghiChu) > 0 OR CHARINDEX(N'Hủy do trùng cuốc xanh SM', ghiChu) > 0 THEN ghiChu
                ELSE NULLIF(LTRIM(RTRIM(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(ghiChu, N''), N'; Huỷ do trùng cuốc VNPAY', N''), N'Huỷ do trùng cuốc VNPAY', N''), N'; Hủy do không đủ 20km', N''), N'Hủy do không đủ 20km', N''))), N'') + N'; Huỷ do trùng cuốc xanh SM'
              END
            WHEN @isTrungVnp = 1 THEN 
              CASE 
                WHEN NULLIF(LTRIM(RTRIM(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(ghiChu, N''), N'; Huỷ do trùng cuốc xanh SM', N''), N'Huỷ do trùng cuốc xanh SM', N''), N'; Hủy do không đủ 20km', N''), N'Hủy do không đủ 20km', N''))), N'') IS NULL THEN N'Huỷ do trùng cuốc VNPAY'
                WHEN CHARINDEX(N'Huỷ do trùng cuốc VNPAY', ghiChu) > 0 OR CHARINDEX(N'Hủy do trùng cuốc VNPAY', ghiChu) > 0 THEN ghiChu
                ELSE NULLIF(LTRIM(RTRIM(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(ghiChu, N''), N'; Huỷ do trùng cuốc xanh SM', N''), N'Huỷ do trùng cuốc xanh SM', N''), N'; Hủy do không đủ 20km', N''), N'Hủy do không đủ 20km', N''))), N'') + N'; Huỷ do trùng cuốc VNPAY'
              END
            WHEN @isHuy = 1 THEN 
              CASE 
                WHEN ghiChu IS NULL OR LTRIM(RTRIM(ghiChu)) = '' THEN N'Hủy do không đủ 20km'
                WHEN CHARINDEX(N'Hủy do không đủ 20km', ghiChu) > 0 THEN ghiChu
                ELSE ghiChu + N'; Hủy do không đủ 20km'
              END
            ELSE NULLIF(LTRIM(RTRIM(
              REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
                ISNULL(ghiChu, N''),
                N'; Huỷ do trùng cuốc xanh SM', N''),
                N'Huỷ do trùng cuốc xanh SM', N''),
                N'; Huỷ do trùng cuốc VNPAY', N''),
                N'Huỷ do trùng cuốc VNPAY', N''),
                N'; Hủy do không đủ 20km', N''),
                N'Hủy do không đủ 20km', N'')
            )), N'')
          END
      WHERE id = @hdId
    `);

    const message = tinhToan.isHuyKhongDu20Km && !hasXanhSm && !hasVnpay
      ? `Đã gán hợp đồng ${tinhToan.maHopDong}! (Lưu ý: Hủy do không đủ 20km - Doanh thu thực tế tính theo đồng hồ thô: ${finalDoanhThuThucTe.toLocaleString('vi-VN')} đ)${ghiChuUuTien}`
      : `Đã gán thành công hợp đồng ${tinhToan.maHopDong}! Doanh thu thực tế: ${finalDoanhThuThucTe.toLocaleString('vi-VN')} đ${ghiChuUuTien}`;

    // Xóa cache của Phiếu Checker để khi chuyển tab sang là cập nhật tức thì
    invalidateShiftWorksCache();

    return NextResponse.json({
      success: true,
      message,
      tinhToan: {
        ...tinhToan,
        finalDoanhThuThucTe,
        finalLoaiCuoc,
      },
    });
  } catch (error: any) {
    console.error('Error in POST /api/checker/gan-hop-dong:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi gán hợp đồng cho cuốc xe' },
      { status: 500 }
    );
  }
}
