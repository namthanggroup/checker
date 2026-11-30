import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import { dongBoTatCaCuocXeHopDong } from '@/lib/checkerHopDongCalc';
import { invalidateCheckerCache } from '@/lib/checkerCache';

// Helper: tính ngày ca tiếp theo (YYYY-MM-DD)
function getNextShiftDate(dateStr?: string | null): string {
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
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const { ids, action, lyDo, ghiChu, ngayDoiSoat } = body;

    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng chọn ít nhất một cuốc xe!' },
        { status: 400 }
      );
    }

    const idList = ids.map((id: any) => Number(id)).filter((id: number) => !isNaN(id));
    if (idList.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Danh sách ID cuốc xe không hợp lệ!' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    const idParams = idList.join(',');
    const nguoiThucHien = auth?.user?.hoTen || auth?.user?.tenDangNhap || 'Admin';

    // Xác định ngày ca đối soát đang thao tác để đồng bộ chính xác và nhanh nhất
    let targetNgayDoiSoat = ngayDoiSoat ? String(ngayDoiSoat).trim() : '';
    if (!targetNgayDoiSoat) {
      const shiftRes = await pool.request().query(`
        SELECT TOP 1 caDoiSoat, CONVERT(VARCHAR(10), batDau, 23) AS ngayBatDau
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo]
        WHERE id IN (${idParams});
      `);
      targetNgayDoiSoat = shiftRes.recordset[0]?.caDoiSoat || shiftRes.recordset[0]?.ngayBatDau || '2026-10-06';
    }

    if (action === 'TRU_CUOC') {
      const lyDoChinh = String(lyDo || 'Khác').trim();
      const ghiChuThem = String(ghiChu || '').trim();
      const finalLyDo = ghiChuThem ? `${lyDoChinh}: ${ghiChuThem}` : lyDoChinh;
      const isQua5hReason =
        lyDoChinh.toLowerCase().includes('quá 5h') ||
        lyDoChinh.toLowerCase().includes('qua 5h') ||
        finalLyDo.toLowerCase().includes('quá 5h') ||
        finalLyDo.toLowerCase().includes('qua 5h');

      let soHopDongChuyenQua5h = 0;
      let soXanhSmChuyenQua5h = 0;
      let soAppChuyenQua5h = 0;
      let soVnpayChuyenQua5h = 0;
      const maHdsChuyen: string[] = [];

      if (isQua5hReason) {
        // --- 1. TÌM VÀ GẮN META CHO TỪNG CUỐC XE QUÁ 5H TRONG 1 SQL BATCH DUY NHẤT ---
        const nextShift = getNextShiftDate(targetNgayDoiSoat);
        const batchReq = pool.request();
        batchReq.input('lyDo', sql.NVarChar(255), finalLyDo);
        batchReq.input('nguoiThucHien', sql.NVarChar(100), nguoiThucHien);
        batchReq.input('targetNgayDoiSoat', sql.VarChar(20), targetNgayDoiSoat);
        batchReq.input('nextShift', sql.VarChar(20), nextShift);

        const batchRes = await batchReq.query(`
          SET NOCOUNT ON;
          DROP TABLE IF EXISTS #TargetDh;
          DROP TABLE IF EXISTS #MatchedHd;
          DROP TABLE IF EXISTS #MatchedXsm;
          DROP TABLE IF EXISTS #MatchedApp;
          DROP TABLE IF EXISTS #MatchedVnp;

          SELECT id, maHopDong, maCuoc, idXanhSm, orderIdXanhSm, idCuocApp, maCuocApp, idCuocVnpay, maCuocVnpay
          INTO #TargetDh
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK)
          WHERE id IN (${idParams});

          -- 1. Tìm Hợp đồng liên kết
          SELECT DISTINCT h.id, h.maHopDong, t.id AS dhId
          INTO #MatchedHd
          FROM #TargetDh t
          INNER JOIN [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK) ON h.cuocDongHoId = t.id
          UNION
          SELECT DISTINCT h.id, h.maHopDong, t.id AS dhId
          FROM #TargetDh t
          INNER JOIN [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
            ON t.maHopDong IS NOT NULL AND t.maHopDong <> '' AND h.maHopDong = t.maHopDong
          UNION
          SELECT DISTINCT h.id, h.maHopDong, t.id AS dhId
          FROM #TargetDh t
          INNER JOIN [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
            ON t.maCuoc IS NOT NULL AND t.maCuoc <> '' AND h.maHopDong = t.maCuoc;

          -- 2. Tìm Xanh SM liên kết
          SELECT DISTINCT x.id, t.id AS dhId
          INTO #MatchedXsm
          FROM #TargetDh t
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK) ON x.cuocDongHoId = t.id
          UNION
          SELECT DISTINCT x.id, t.id AS dhId
          FROM #TargetDh t
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
            ON t.idXanhSm IS NOT NULL AND x.id = t.idXanhSm
          UNION
          SELECT DISTINCT x.id, t.id AS dhId
          FROM #TargetDh t
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
            ON t.orderIdXanhSm IS NOT NULL AND t.orderIdXanhSm <> '' AND x.orderId = t.orderIdXanhSm;

          -- 3. Tìm App KH liên kết
          SELECT DISTINCT a.id, t.id AS dhId
          INTO #MatchedApp
          FROM #TargetDh t
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK) ON a.cuocDongHoId = t.id
          UNION
          SELECT DISTINCT a.id, t.id AS dhId
          FROM #TargetDh t
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK)
            ON t.idCuocApp IS NOT NULL AND a.id = t.idCuocApp
          UNION
          SELECT DISTINCT a.id, t.id AS dhId
          FROM #TargetDh t
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocApp] a WITH (NOLOCK)
            ON t.maCuocApp IS NOT NULL AND t.maCuocApp <> '' AND a.maCuocApp = t.maCuocApp;

          -- 4. Tìm VNPAY liên kết
          SELECT DISTINCT v.id, t.id AS dhId
          INTO #MatchedVnp
          FROM #TargetDh t
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocVnpay] v WITH (NOLOCK) ON v.cuocDongHoId = t.id
          UNION
          SELECT DISTINCT v.id, t.id AS dhId
          FROM #TargetDh t
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocVnpay] v WITH (NOLOCK)
            ON t.idCuocVnpay IS NOT NULL AND v.id = t.idCuocVnpay
          UNION
          SELECT DISTINCT v.id, t.id AS dhId
          FROM #TargetDh t
          INNER JOIN [checker-namthang].[dbo].[duLieuCuocVnpay] v WITH (NOLOCK)
            ON t.maCuocVnpay IS NOT NULL AND t.maCuocVnpay <> '' AND v.maGiaoDich = t.maCuocVnpay;

          -- 5. Bulk UPDATE tất cả cuốc đồng hồ kèm tag [REF_QUA5H:...]
          UPDATE dh
          SET dh.isTruCuoc = 1,
              dh.isQua5h = 1,
              dh.lyDoTruCuoc = CASE
                WHEN meta.refTag IS NOT NULL AND meta.refTag <> ''
                THEN LEFT(@lyDo + N' [REF_QUA5H:' + meta.refTag + N']', 255)
                ELSE @lyDo
              END,
              dh.thoiGianTruCuoc = GETDATE(),
              dh.nguoiTruCuoc = @nguoiThucHien,
              dh.doanhThuThucTe = 0,
              dh.giaHopDong = 0,
              dh.kmVuot = 0,
              dh.tienTruyThuKm = 0,
              dh.phutChoVuot = 0,
              dh.tienTruyThuGioCho = 0,
              dh.tienTruyThuChenhLech = 0,
              dh.tongTruyThu = 0,
              dh.maHopDong = NULL,
              dh.idXanhSm = NULL,
              dh.orderIdXanhSm = NULL,
              dh.idCuocApp = NULL,
              dh.maCuocApp = NULL,
              dh.idCuocVnpay = NULL,
              dh.maCuocVnpay = NULL,
              dh.isManualHopDong = 0,
              dh.loaiCuoc = N'Cuốc lẻ',
              dh.maCuoc = NULL
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
          INNER JOIN #TargetDh t ON dh.id = t.id
          OUTER APPLY (
            SELECT STUFF(
              ISNULL((SELECT ';hds=' + STUFF((SELECT ',' + CAST(h.id AS VARCHAR(20)) FROM #MatchedHd h WHERE h.dhId = t.id FOR XML PATH('')), 1, 1, '') WHERE EXISTS (SELECT 1 FROM #MatchedHd h WHERE h.dhId = t.id)), '') +
              ISNULL((SELECT ';xsm=' + STUFF((SELECT ',' + CAST(x.id AS VARCHAR(20)) FROM #MatchedXsm x WHERE x.dhId = t.id FOR XML PATH('')), 1, 1, '') WHERE EXISTS (SELECT 1 FROM #MatchedXsm x WHERE x.dhId = t.id)), '') +
              ISNULL((SELECT ';app=' + STUFF((SELECT ',' + CAST(a.id AS VARCHAR(20)) FROM #MatchedApp a WHERE a.dhId = t.id FOR XML PATH('')), 1, 1, '') WHERE EXISTS (SELECT 1 FROM #MatchedApp a WHERE a.dhId = t.id)), '') +
              ISNULL((SELECT ';vnp=' + STUFF((SELECT ',' + CAST(v.id AS VARCHAR(20)) FROM #MatchedVnp v WHERE v.dhId = t.id FOR XML PATH('')), 1, 1, '') WHERE EXISTS (SELECT 1 FROM #MatchedVnp v WHERE v.dhId = t.id)), ''),
              1, 1, ''
            ) AS refTag
          ) meta;

          -- 6. Bulk chuyển Hợp đồng sang ca sau
          IF EXISTS (SELECT 1 FROM #MatchedHd)
          BEGIN
            UPDATE h
            SET 
              h.isQua5h = 1,
              h.ngayGoc = COALESCE(NULLIF(h.ngayGoc, ''), h.caDoiSoat, @targetNgayDoiSoat),
              h.caDoiSoat = @nextShift,
              h.thoiGianChuyenQua5h = GETDATE(),
              h.daDoDuoc = 0,
              h.cuocDongHoId = NULL,
              h.ghiChu = CASE 
                WHEN h.ghiChu IS NULL OR LTRIM(RTRIM(h.ghiChu)) = '' THEN N'Chuyển ca do cuốc trừ quá 5h'
                WHEN CHARINDEX(N'trừ quá 5h', h.ghiChu) > 0 THEN h.ghiChu
                ELSE REPLACE(REPLACE(h.ghiChu, N'; Hủy do không đủ 20km', ''), N'Hủy do không đủ 20km', '') + N'; Chuyển ca do cuốc trừ quá 5h'
              END
            FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
            INNER JOIN (SELECT DISTINCT id FROM #MatchedHd) mh ON h.id = mh.id;
          END

          -- 7. Bulk chuyển Xanh SM sang ca sau
          IF EXISTS (SELECT 1 FROM #MatchedXsm)
          BEGIN
            UPDATE x
            SET 
              x.isQua5h = 1,
              x.ngayGoc = COALESCE(NULLIF(x.ngayGoc, ''), x.caDoiSoat, @targetNgayDoiSoat),
              x.caDoiSoat = @nextShift,
              x.thoiGianChuyenQua5h = GETDATE(),
              x.cuocDongHoId = NULL,
              x.kmThucTe = NULL,
              x.giaDongHo = NULL,
              x.chenhLechKm = NULL,
              x.chenhLechChoPhep = NULL,
              x.isVuotNguongKm = 0,
              x.isManualMatch = 0,
              x.doanhThuThucTe = ISNULL(x.totalPayDisplay, ISNULL(x.veViGsm, 0))
            FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
            INNER JOIN (SELECT DISTINCT id FROM #MatchedXsm) mx ON x.id = mx.id;
          END

          -- 8. Bulk chuyển App KH sang ca sau
          IF EXISTS (SELECT 1 FROM #MatchedApp)
          BEGIN
            UPDATE a
            SET 
              a.isQua5h = 1,
              a.ngayGoc = COALESCE(NULLIF(a.ngayGoc, ''), a.caDoiSoat, @targetNgayDoiSoat),
              a.caDoiSoat = @nextShift,
              a.thoiGianChuyenQua5h = GETDATE(),
              a.cuocDongHoId = NULL,
              a.kmThucTe = NULL,
              a.giaDongHo = NULL,
              a.chenhLechKm = NULL,
              a.chenhLechChoPhep = NULL,
              a.isVuotNguongKm = 0,
              a.isManualMatch = 0,
              a.doanhThuThucTe = ISNULL(a.giaApp, 0)
            FROM [checker-namthang].[dbo].[duLieuCuocApp] a
            INNER JOIN (SELECT DISTINCT id FROM #MatchedApp) ma ON a.id = ma.id;
          END

          -- 9. Bulk chuyển VNPAY sang ca sau
          IF EXISTS (SELECT 1 FROM #MatchedVnp)
          BEGIN
            UPDATE v
            SET 
              v.isQua5h = 1,
              v.ngayGoc = COALESCE(NULLIF(v.ngayGoc, ''), v.caDoiSoat, @targetNgayDoiSoat),
              v.caDoiSoat = @nextShift,
              v.thoiGianChuyenQua5h = GETDATE(),
              v.cuocDongHoId = NULL,
              v.kmThucTe = NULL,
              v.giaDongHo = NULL,
              v.chenhLechKm = NULL,
              v.chenhLechChoPhep = NULL,
              v.isVuotNguongKm = 0,
              v.isManualMatch = 0,
              v.doanhThuThucTe = ISNULL(v.veViVnpay, ISNULL(v.doanhThuVnpay, 0))
            FROM [checker-namthang].[dbo].[duLieuCuocVnpay] v
            INNER JOIN (SELECT DISTINCT id FROM #MatchedVnp) mv ON v.id = mv.id;
          END

          SELECT
            (SELECT COUNT(DISTINCT id) FROM #MatchedHd) AS soHopDong,
            (SELECT COUNT(DISTINCT id) FROM #MatchedXsm) AS soXanhSm,
            (SELECT COUNT(DISTINCT id) FROM #MatchedApp) AS soApp,
            (SELECT COUNT(DISTINCT id) FROM #MatchedVnp) AS soVnpay,
            STUFF((SELECT DISTINCT ',' + maHopDong FROM #MatchedHd WHERE maHopDong IS NOT NULL AND maHopDong <> '' FOR XML PATH('')), 1, 1, '') AS maHdsList;
        `);

        const summaryRow = batchRes.recordset?.[0] || {};
        soHopDongChuyenQua5h = summaryRow.soHopDong || 0;
        soXanhSmChuyenQua5h = summaryRow.soXanhSm || 0;
        soAppChuyenQua5h = summaryRow.soApp || 0;
        soVnpayChuyenQua5h = summaryRow.soVnpay || 0;
        if (summaryRow.maHdsList) {
          maHdsChuyen.push(...String(summaryRow.maHdsList).split(',').filter(Boolean));
        }

      } else {
        // --- 2. LÝ DO KHÁC (CỤP CÒ / TEST XE / LỖI THIẾT BỊ / CÔNG VỤ): BULK GIẢI PHÓNG TOÀN BỘ TRONG 1 SQL BATCH DUY NHẤT ---
        const uReq = pool.request();
        uReq.input('lyDo', sql.NVarChar(255), finalLyDo);
        uReq.input('nguoiThucHien', sql.NVarChar(100), nguoiThucHien);
        const releaseRes = await uReq.query(`
          SET NOCOUNT ON;
          DROP TABLE IF EXISTS #TargetDh;

          SELECT id, maHopDong, maCuoc, idXanhSm, orderIdXanhSm, idCuocApp, maCuocApp, idCuocVnpay, maCuocVnpay
          INTO #TargetDh
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK)
          WHERE id IN (${idParams});

          DECLARE @hadHopDong INT = 0;
          IF EXISTS (
            SELECT 1 FROM #TargetDh WHERE (maHopDong IS NOT NULL AND maHopDong <> '') OR (maCuoc IS NOT NULL AND maCuoc <> '')
          ) OR EXISTS (
            SELECT 1 FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK) INNER JOIN #TargetDh t ON h.cuocDongHoId = t.id
          )
          BEGIN
            SET @hadHopDong = 1;

            UPDATE h
            SET h.cuocDongHoId = NULL,
                h.daDoDuoc = 0
            FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
            WHERE h.cuocDongHoId IN (SELECT id FROM #TargetDh)
               OR (h.maHopDong IS NOT NULL AND h.maHopDong <> '' AND (
                    h.maHopDong IN (SELECT maHopDong FROM #TargetDh WHERE maHopDong IS NOT NULL AND maHopDong <> '')
                    OR h.maHopDong IN (SELECT maCuoc FROM #TargetDh WHERE maCuoc IS NOT NULL AND maCuoc <> '')
               ));
          END

          IF EXISTS (
            SELECT 1 FROM #TargetDh WHERE idXanhSm IS NOT NULL OR (orderIdXanhSm IS NOT NULL AND orderIdXanhSm <> '')
          ) OR EXISTS (
            SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK) INNER JOIN #TargetDh t ON x.cuocDongHoId = t.id
          )
          BEGIN
            UPDATE x
            SET x.cuocDongHoId = NULL,
                x.kmThucTe = NULL,
                x.giaDongHo = NULL,
                x.chenhLechKm = NULL,
                x.chenhLechChoPhep = NULL,
                x.isVuotNguongKm = 0,
                x.doanhThuThucTe = ISNULL(x.totalPayDisplay, ISNULL(x.veViGsm, 0)),
                x.isManualMatch = 0
            FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
            WHERE x.cuocDongHoId IN (SELECT id FROM #TargetDh)
               OR x.id IN (SELECT idXanhSm FROM #TargetDh WHERE idXanhSm IS NOT NULL)
               OR (x.orderId IS NOT NULL AND x.orderId <> '' AND x.orderId IN (SELECT orderIdXanhSm FROM #TargetDh WHERE orderIdXanhSm IS NOT NULL AND orderIdXanhSm <> ''));
          END

          IF EXISTS (
            SELECT 1 FROM #TargetDh WHERE idCuocApp IS NOT NULL OR (maCuocApp IS NOT NULL AND maCuocApp <> '')
          ) OR EXISTS (
            SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocApp] app WITH (NOLOCK) INNER JOIN #TargetDh t ON app.cuocDongHoId = t.id
          )
          BEGIN
            UPDATE app
            SET app.cuocDongHoId = NULL,
                app.kmThucTe = NULL,
                app.giaDongHo = NULL,
                app.chenhLechKm = NULL,
                app.chenhLechChoPhep = NULL,
                app.isVuotNguongKm = 0,
                app.doanhThuThucTe = ISNULL(app.giaApp, 0),
                app.isManualMatch = 0
            FROM [checker-namthang].[dbo].[duLieuCuocApp] app
            WHERE app.cuocDongHoId IN (SELECT id FROM #TargetDh)
               OR app.id IN (SELECT idCuocApp FROM #TargetDh WHERE idCuocApp IS NOT NULL)
               OR (app.maCuocApp IS NOT NULL AND app.maCuocApp <> '' AND app.maCuocApp IN (SELECT maCuocApp FROM #TargetDh WHERE maCuocApp IS NOT NULL AND maCuocApp <> ''));
          END

          IF EXISTS (
            SELECT 1 FROM #TargetDh WHERE idCuocVnpay IS NOT NULL OR (maCuocVnpay IS NOT NULL AND maCuocVnpay <> '')
          ) OR EXISTS (
            SELECT 1 FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp WITH (NOLOCK) INNER JOIN #TargetDh t ON vnp.cuocDongHoId = t.id
          )
          BEGIN
            UPDATE vnp
            SET vnp.cuocDongHoId = NULL,
                vnp.kmThucTe = NULL,
                vnp.giaDongHo = NULL,
                vnp.chenhLechKm = NULL,
                vnp.chenhLechChoPhep = NULL,
                vnp.isVuotNguongKm = 0,
                vnp.doanhThuThucTe = ISNULL(vnp.veViVnpay, ISNULL(vnp.doanhThuVnpay, 0)),
                vnp.isManualMatch = 0
            FROM [checker-namthang].[dbo].[duLieuCuocVnpay] vnp
            WHERE vnp.cuocDongHoId IN (SELECT id FROM #TargetDh)
               OR vnp.id IN (SELECT idCuocVnpay FROM #TargetDh WHERE idCuocVnpay IS NOT NULL)
               OR (vnp.maGiaoDich IS NOT NULL AND vnp.maGiaoDich <> '' AND vnp.maGiaoDich IN (SELECT maCuocVnpay FROM #TargetDh WHERE maCuocVnpay IS NOT NULL AND maCuocVnpay <> ''));
          END

          UPDATE dh
          SET dh.isTruCuoc = 1,
              dh.isQua5h = 0,
              dh.lyDoTruCuoc = @lyDo,
              dh.thoiGianTruCuoc = GETDATE(),
              dh.nguoiTruCuoc = @nguoiThucHien,
              dh.doanhThuThucTe = 0,
              dh.giaHopDong = 0,
              dh.kmVuot = 0,
              dh.tienTruyThuKm = 0,
              dh.phutChoVuot = 0,
              dh.tienTruyThuGioCho = 0,
              dh.tienTruyThuChenhLech = 0,
              dh.tongTruyThu = 0,
              dh.maHopDong = NULL,
              dh.idXanhSm = NULL,
              dh.orderIdXanhSm = NULL,
              dh.idCuocApp = NULL,
              dh.maCuocApp = NULL,
              dh.idCuocVnpay = NULL,
              dh.maCuocVnpay = NULL,
              dh.isManualHopDong = 0,
              dh.loaiCuoc = N'Cuốc lẻ',
              dh.maCuoc = NULL
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
          INNER JOIN #TargetDh t ON dh.id = t.id;

          SELECT @hadHopDong AS hadHopDong;
        `);

        const hadHopDong = releaseRes.recordset?.[0]?.hadHopDong === 1;
        if (hadHopDong) {
          // Chỉ dò lại hợp đồng chạy ngầm khi các cuốc bị trừ có gắn hợp đồng
          dongBoTatCaCuocXeHopDong(pool, targetNgayDoiSoat).catch((syncErr) => {
            console.error('Lỗi khi tự động dò lại sau khi bỏ gán cuốc xe bị trừ:', syncErr);
          });
        }
      }

      let msg = `Đã trừ thành công ${idList.length} cuốc xe (Lý do: ${finalLyDo})!`;
      const chuyenChiTiet: string[] = [];
      if (soHopDongChuyenQua5h > 0) chuyenChiTiet.push(`${soHopDongChuyenQua5h} hợp đồng (${maHdsChuyen.join(', ')})`);
      if (soXanhSmChuyenQua5h > 0) chuyenChiTiet.push(`${soXanhSmChuyenQua5h} cuốc Xanh SM`);
      if (soAppChuyenQua5h > 0) chuyenChiTiet.push(`${soAppChuyenQua5h} cuốc App KH`);
      if (soVnpayChuyenQua5h > 0) chuyenChiTiet.push(`${soVnpayChuyenQua5h} cuốc VNPAY`);

      if (chuyenChiTiet.length > 0) {
        msg += ` Đã tự động chuyển ${chuyenChiTiet.join(', ')} sang ca hôm sau (Quá 5h).`;
      }

      invalidateCheckerCache();
      return NextResponse.json({
        success: true,
        action: 'TRU_CUOC',
        count: idList.length,
        soHopDongChuyenQua5h,
        soXanhSmChuyenQua5h,
        soAppChuyenQua5h,
        soVnpayChuyenQua5h,
        maHdsChuyen,
        lyDo: finalLyDo,
        message: msg,
      });

    } else if (action === 'KHOI_PHUC') {
      const fallbackShift = targetNgayDoiSoat;

      // 1. Đọc thông tin cuốc xe để lấy các tag tham chiếu [REF_QUA5H:...]
      const cuocRowsRes = await pool.request().query(`
        SELECT id, thanhTien, lyDoTruCuoc, caDoiSoat
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK)
        WHERE id IN (${idParams});
      `);
      const cuocRows = cuocRowsRes.recordset;

      const allHdIdsToRevert: number[] = [];
      const allXsmIdsToRevert: number[] = [];
      const allAppIdsToRevert: number[] = [];
      const allVnpIdsToRevert: number[] = [];

      for (const row of cuocRows) {
        const lyDoStr = String(row.lyDoTruCuoc || '');
        const metaMatch = lyDoStr.match(/\[REF_QUA5H:([^\]]+)\]/);

        if (metaMatch && metaMatch[1]) {
          const parts = metaMatch[1].split(';');
          for (const p of parts) {
            const [k, v] = p.split('=');
            if (k === 'hds' && v) v.split(',').forEach((n) => { const num = Number(n); if (!isNaN(num)) allHdIdsToRevert.push(num); });
            if (k === 'xsm' && v) v.split(',').forEach((n) => { const num = Number(n); if (!isNaN(num)) allXsmIdsToRevert.push(num); });
            if (k === 'app' && v) v.split(',').forEach((n) => { const num = Number(n); if (!isNaN(num)) allAppIdsToRevert.push(num); });
            if (k === 'vnp' && v) v.split(',').forEach((n) => { const num = Number(n); if (!isNaN(num)) allVnpIdsToRevert.push(num); });
          }
        }
      }

      const revertSqlParts: string[] = [];
      if (allHdIdsToRevert.length > 0) {
        const hdParams = Array.from(new Set(allHdIdsToRevert)).join(',');
        revertSqlParts.push(`
          UPDATE [checker-namthang].[dbo].[duLieuHopDongTour]
          SET 
            isQua5h = 0,
            caDoiSoat = COALESCE(NULLIF(ngayGoc, ''), @fallbackShift),
            thoiGianChuyenQua5h = NULL,
            daDoDuoc = 0
          WHERE id IN (${hdParams});
        `);
      }
      if (allXsmIdsToRevert.length > 0) {
        const xsmParams = Array.from(new Set(allXsmIdsToRevert)).join(',');
        revertSqlParts.push(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
          SET 
            isQua5h = 0,
            caDoiSoat = COALESCE(NULLIF(ngayGoc, ''), @fallbackShift),
            thoiGianChuyenQua5h = NULL
          WHERE id IN (${xsmParams});
        `);
      }
      if (allAppIdsToRevert.length > 0) {
        const appParams = Array.from(new Set(allAppIdsToRevert)).join(',');
        revertSqlParts.push(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
          SET 
            isQua5h = 0,
            caDoiSoat = COALESCE(NULLIF(ngayGoc, ''), @fallbackShift),
            thoiGianChuyenQua5h = NULL
          WHERE id IN (${appParams});
        `);
      }
      if (allVnpIdsToRevert.length > 0) {
        const vnpParams = Array.from(new Set(allVnpIdsToRevert)).join(',');
        revertSqlParts.push(`
          UPDATE [checker-namthang].[dbo].[duLieuCuocVnpay]
          SET 
            isQua5h = 0,
            caDoiSoat = COALESCE(NULLIF(ngayGoc, ''), @fallbackShift),
            thoiGianChuyenQua5h = NULL
          WHERE id IN (${vnpParams});
        `);
      }
      revertSqlParts.push(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
        SET isTruCuoc = 0,
            isQua5h = 0,
            lyDoTruCuoc = NULL,
            thoiGianTruCuoc = NULL,
            nguoiTruCuoc = NULL,
            doanhThuThucTe = thanhTien
        WHERE id IN (${idParams});
      `);

      await pool.request()
        .input('fallbackShift', sql.VarChar(20), fallbackShift)
        .query(revertSqlParts.join('\n'));

      // Đồng bộ lại hợp đồng và cuốc xe chạy ngầm để trả phản hồi ngay lập tức
      dongBoTatCaCuocXeHopDong(pool, targetNgayDoiSoat).catch((syncErr) => {
        console.error('Lỗi khi tự động dò lại sau khi khôi phục cuốc xe:', syncErr);
      });

      invalidateCheckerCache();
      return NextResponse.json({
        success: true,
        action: 'KHOI_PHUC',
        count: idList.length,
        message: `Đã khôi phục thành công ${idList.length} cuốc xe và các dữ liệu liên quan về trạng thái ca ban đầu!`,
      });
    }

    return NextResponse.json(
      { success: false, error: 'Hành động không hợp lệ (hỗ trợ TRU_CUOC hoặc KHOI_PHUC)' },
      { status: 400 }
    );
  } catch (error: any) {
    console.error('Error in /api/checker/tru-cuoc-xe:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi server khi trừ cuốc xe' },
      { status: 500 }
    );
  }
}
