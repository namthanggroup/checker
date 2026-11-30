import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';

import {
  formatSkysoftDate,
  getCaThreshold,
  ensureSnapshotTable,
  captureSkysoftGpsSnapshot,
} from '@/lib/skysoftSnapshot';

// GET: Lấy danh sách tín hiệu GPS theo ca kinh doanh
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const caDoiSoat = searchParams.get('caDoiSoat') || searchParams.get('ngay') || new Date().toISOString().slice(0, 10);
    const forceLive = searchParams.get('forceLive') === 'true';
    const congTyIdParam = searchParams.get('congTyId');
    const auth = await getAuthenticatedUser(request);

    const congTyId = (auth && !auth.isAdmin)
      ? (auth.congTyId || 1)
      : (congTyIdParam ? parseInt(congTyIdParam, 10) : (auth?.congTyId || null));
    const pool = await getDbPool();
    await ensureSnapshotTable(pool);

    const { thresholdDisplay, startDisplay, thresholdDate } = getCaThreshold(caDoiSoat);

    // 1. Chỉ khi người dùng bấm nút Chụp tín hiệu (forceLive=true) mới gọi Skysoft chụp snapshot mới
    if (forceLive) {
      await captureSkysoftGpsSnapshot(caDoiSoat, congTyId, auth?.user?.tenDangNhap || 'Checker');
    }

    // 2. Đọc dữ liệu snapshot đã chụp trong ngày của ca kinh doanh (qua 00h dữ liệu trước đó đã tự động xóa tại ensureSnapshotTable)
    let snapshotRows: any[] = [];
    let thoiDiemChup: string | null = null;

    const qReq = pool.request();
    qReq.input('ca', sql.VarChar(20), caDoiSoat);
    let cidWhere = '';
    if (congTyId) {
      qReq.input('cid', sql.Int, congTyId);
      cidWhere = ' AND (congTyId = @cid OR congTyId IS NULL)';
    }
    const qRes = await qReq.query(`
      SELECT
        bks,
        soTai,
        dongHoGps,
        ngayCapNhat,
        trangThai,
        CONVERT(VARCHAR(19), thoiDiemChup, 120) AS thoiDiemChupStr
      FROM [checker-namthang].[dbo].[skysoftGpsSnapshot]
      WHERE caDoiSoat = @ca
        AND thoiDiemChup >= CAST(CAST(GETDATE() AS DATE) AS DATETIME)${cidWhere}
      ORDER BY 
        CASE WHEN trangThai = N'Mất tín hiệu' THEN 0 ELSE 1 END,
        bks ASC
    `);
    if (qRes.recordset && qRes.recordset.length > 0) {
      snapshotRows = qRes.recordset;
      thoiDiemChup = formatSkysoftDate(qRes.recordset[0].thoiDiemChupStr);
    }

    const total = snapshotRows.length;
    const matTinHieu = snapshotRows.filter((r) => r.trangThai === 'Mất tín hiệu').length;
    const binhThuong = total - matTinHieu;

    return NextResponse.json({
      success: true,
      caDoiSoat,
      khungGioCa: `${startDisplay} - ${thresholdDisplay}`,
      nguongKiemTra: thresholdDisplay,
      thoiDiemChup: thoiDiemChup || null,
      isSnapshotFromImport: false,
      total,
      matTinHieu,
      binhThuong,
      data: snapshotRows,
    });
  } catch (err: any) {
    console.error('Error in skysoft vehicles API:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
