import { NextRequest, NextResponse } from 'next/server';
import { getTripRouteFromDieuHanh } from '@/lib/dieuHanhTaxiService';
import { getAuthenticatedUser } from '@/lib/auth';
import { getDbPool } from '@/lib/db';
import { calculateRouteMatch, getDistanceMeters, GPSPoint, RouteMatchResult } from '@/lib/routeMatching';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

/**
 * Lấy lộ trình đường đi dự kiến (App route) giữa 2 tọa độ đón và trả qua OSRM Driving
 */
async function fetchOsrmDrivingRoute(
  pickupLat: number,
  pickupLng: number,
  dropoffLat: number,
  dropoffLng: number
): Promise<{ estPoints: [number, number][]; distanceKm: number }> {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${pickupLng},${pickupLat};${dropoffLng},${dropoffLat}?overview=full&geometries=geojson`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'AppChecker/2.0 (route-compare)',
      },
      next: { revalidate: 3600 },
    });

    if (res.ok) {
      const data = await res.json();
      if (data.code === 'Ok' && data.routes && data.routes[0]) {
        const coords = data.routes[0].geometry?.coordinates || [];
        const estPoints: [number, number][] = coords.map((c: [number, number]) => [c[1], c[0]]);
        const distanceKm = Math.round(((data.routes[0].distance || 0) / 1000) * 100) / 100;
        return { estPoints, distanceKm };
      }
    }
  } catch (err) {
    console.warn('Lỗi khi gọi OSRM route:', err);
  }

  // Fallback đường thẳng nếu không gọi được OSRM
  return {
    estPoints: [
      [pickupLat, pickupLng],
      [dropoffLat, dropoffLng],
    ],
    distanceKm: Math.round((getDistanceMeters(pickupLat, pickupLng, dropoffLat, dropoffLng) / 1000) * 100) / 100,
  };
}

export async function GET(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser(request);
    const { searchParams } = new URL(request.url);
    const orderId = searchParams.get('orderId') || searchParams.get('id');

    if (!orderId) {
      return NextResponse.json(
        { success: false, error: 'Thiếu tham số mã cuốc xe (orderId)' },
        { status: 400 }
      );
    }

    const cleanId = String(orderId).trim().replace(/^#/, '');

    // 1. Lấy dữ liệu lộ trình thực tế từ Cổng điều hành (dieuhanhtaxi)
    const tripData = await getTripRouteFromDieuHanh(cleanId);

    // 2. Tra cứu dữ liệu Cuốc xe đồng hồ tương ứng từ CSDL SQL
    let cuocDongHo: any = null;
    let cuocAppDb: any = null;

    try {
      const pool = await getDbPool();
      const dbRes = await pool
        .request()
        .input('orderId', sql.VarChar(50), cleanId)
        .input('orderIdNumeric', sql.Int, !isNaN(Number(cleanId)) ? Number(cleanId) : -1)
        .query(`
          SELECT TOP 1
            app.id,
            app.maCuocApp,
            app.cuocDongHoId,
            app.kmApp,
            app.giaApp,
            app.kmThucTe,
            app.giaDongHo,
            app.chenhLechKm,
            app.soTai,
            app.hoTenKh,
            app.dienThoaiKh,
            app.thoiGianLenXe,
            app.thoiGianXuongXe,
            dh.id AS dhId,
            dh.soHieu AS dhSoHieu,
            dh.bienSo AS dhBienSo,
            dh.batDau AS dhBatDau,
            dh.ketThuc AS dhKetThuc,
            dh.kmCoKhach AS dhKmCoKhach,
            dh.thanhTien AS dhThanhTien,
            dh.diemDau AS dhDiemDau,
            dh.diemCuoi AS dhDiemCuoi
          FROM [checker-namthang].[dbo].[duLieuCuocApp] app WITH (NOLOCK)
          LEFT JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) 
            ON (dh.id = app.cuocDongHoId OR dh.idCuocApp = app.id OR (dh.maCuocApp IS NOT NULL AND dh.maCuocApp = app.maCuocApp))
          WHERE app.maCuocApp = @orderId OR app.id = @orderIdNumeric
        `);

      if (dbRes.recordset.length > 0) {
        const row = dbRes.recordset[0];
        cuocAppDb = row;
        if (row.dhId) {
          cuocDongHo = {
            id: row.dhId,
            soHieu: row.dhSoHieu,
            bienSo: row.dhBienSo,
            batDau: row.dhBatDau,
            ketThuc: row.dhKetThuc,
            kmCoKhach: row.dhKmCoKhach,
            thanhTien: row.dhThanhTien,
            diemDau: row.dhDiemDau,
            diemCuoi: row.dhDiemCuoi,
          };
        }
      }
    } catch (dbErr) {
      console.warn('Lỗi khi tra cứu DB cuốc đồng hồ cho cuốc app:', dbErr);
    }

    // 3. Tính toán lộ trình App dự kiến (OSRM Driving route)
    const pLat = tripData.pickup?.lat;
    const pLng = tripData.pickup?.lng;
    const dLat = tripData.dropoff?.lat;
    const dLng = tripData.dropoff?.lng;

    let appRouteEstPoints: [number, number][] = [];
    let appDistanceKm = parseFloat(String(tripData.distanceKm || '').replace(/[^\d.]/g, '')) || 0;

    if (pLat && pLng && dLat && dLng) {
      const osrmResult = await fetchOsrmDrivingRoute(pLat, pLng, dLat, dLng);
      appRouteEstPoints = osrmResult.estPoints;
      if (!appDistanceKm) {
        appDistanceKm = osrmResult.distanceKm;
      }
    }

    // 4. Định dạng các điểm GPS thực tế xe chạy
    const gpsPoints: GPSPoint[] = (tripData.points || []).map((p, idx) => ({
      index: idx,
      lat: p.lat,
      lng: p.lng,
      speed: p.speed || 0,
      time: p.time || '',
      engineOn: true,
      km: 0,
    }));

    // Tính tổng quãng đường thực tế xe chạy từ các điểm GPS (Haversine)
    let totalGpsDistanceMeters = 0;
    for (let i = 0; i < gpsPoints.length - 1; i++) {
      totalGpsDistanceMeters += getDistanceMeters(
        gpsPoints[i].lat,
        gpsPoints[i].lng,
        gpsPoints[i + 1].lat,
        gpsPoints[i + 1].lng
      );
    }
    const kmGps = Math.round((totalGpsDistanceMeters / 1000) * 100) / 100;

    // 5. Tính toán Tỷ Lệ Trùng Khớp % (calculateRouteMatch)
    let comparison: any = null;

    if (gpsPoints.length > 0 && appRouteEstPoints.length > 0) {
      const matchResult: RouteMatchResult = calculateRouteMatch(
        gpsPoints,
        appRouteEstPoints,
        pLat && pLng ? [pLat, pLng] : null,
        dLat && dLng ? [dLat, dLng] : null
      );

      const kmDongHo = cuocDongHo?.kmCoKhach ?? cuocAppDb?.kmThucTe ?? null;
      const kmApp = appDistanceKm || cuocAppDb?.kmApp || 0;
      const actualKmForDiff = kmDongHo !== null ? kmDongHo : kmGps;
      const diffKm = Math.round(Math.abs(actualKmForDiff - kmApp) * 100) / 100;

      comparison = {
        ...matchResult,
        kmApp,
        kmDongHo,
        kmGps,
        diffKm,
        isVuotNguong: diffKm > 1.0, // cảnh báo chênh lệch > 1km
      };
    } else {
      // Trường hợp ít điểm GPS
      const kmDongHo = cuocDongHo?.kmCoKhach ?? cuocAppDb?.kmThucTe ?? null;
      const kmApp = appDistanceKm || cuocAppDb?.kmApp || 0;
      const diffKm = kmDongHo !== null ? Math.round(Math.abs(kmDongHo - kmApp) * 100) / 100 : null;

      comparison = {
        matchPercent: gpsPoints.length > 0 ? 100 : 0,
        matchedPoints: gpsPoints.length,
        totalPoints: gpsPoints.length,
        avgDistanceMeters: 0,
        maxDistanceMeters: 0,
        pickupDistanceMeters: null,
        dropoffDistanceMeters: null,
        evaluation: 'GOOD',
        evaluationText: 'Đã nhận điểm đón và điểm trả khách',
        kmApp,
        kmDongHo,
        kmGps,
        diffKm,
        isVuotNguong: diffKm !== null && diffKm > 1.0,
      };
    }

    return NextResponse.json({
      success: true,
      data: {
        ...tripData,
        appRoute: {
          pickup: pLat && pLng ? [pLat, pLng] : null,
          dropoff: dLat && dLng ? [dLat, dLng] : null,
          estPoints: appRouteEstPoints,
          actPoints: gpsPoints.map((p) => [p.lat, p.lng]),
          distanceKm: appDistanceKm,
        },
        cuocDongHo,
        comparison,
      },
    });
  } catch (error: any) {
    console.error('Lỗi khi tra cứu lộ trình cuốc xe app:', error);
    return NextResponse.json(
      {
        success: false,
        error: error.message || 'Không thể tra cứu lộ trình cuốc xe',
      },
      { status: 500 }
    );
  }
}
