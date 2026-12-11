import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { queryXanhSmFraudControlReport } from '@/lib/xanhSmFraudDetector';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) {
      return NextResponse.json(
        { success: false, error: 'Chưa xác thực người dùng' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const tuNgay = String(searchParams.get('tuNgay') || '').trim().slice(0, 10);
    const denNgay = String(searchParams.get('denNgay') || tuNgay).trim().slice(0, 10);
    const khuVuc = String(searchParams.get('khuVuc') || 'ALL').trim();
    const loaiChecker = String(searchParams.get('loaiChecker') || 'ALL').trim();
    const riskLevel = String(searchParams.get('riskLevel') || 'ALL').trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(tuNgay) || !/^\d{4}-\d{2}-\d{2}$/.test(denNgay)) {
      return NextResponse.json(
        { success: false, error: 'Khoảng ngày không hợp lệ (YYYY-MM-DD)' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    const viewerCongTyId = !auth.isAdmin ? auth.congTyId : null;
    const allowedKhuVucs = !auth.isAdmin ? auth.allowedKhuVucs : null;

    const { trips: rawTrips, repeatPhones: rawPhones } =
      await queryXanhSmFraudControlReport({
        pool,
        tuNgay: tuNgay <= denNgay ? tuNgay : denNgay,
        denNgay: tuNgay <= denNgay ? denNgay : tuNgay,
        viewerCongTyId,
        allowedKhuVucs,
      });

    const filteredTrips = rawTrips.filter((t) => {
      if (khuVuc && khuVuc !== 'ALL' && !t.khuVuc.includes(khuVuc)) return false;
      if (loaiChecker === 'CHECKER' && t.loaiChecker !== 'Checker') return false;
      if (loaiChecker === 'KHONG_CHECKER' && t.loaiChecker !== 'Không Checker') return false;
      if (riskLevel === 'HIGH' && t.fraud.level !== 'HIGH') return false;
      if (riskLevel === 'MEDIUM' && t.fraud.level !== 'MEDIUM') return false;
      return true;
    });

    const filteredPhones = rawPhones.filter((p) => {
      if (khuVuc && khuVuc !== 'ALL' && !p.khuVuc.includes(khuVuc)) return false;
      if (loaiChecker === 'CHECKER' && p.loaiChecker !== 'Checker') return false;
      if (loaiChecker === 'KHONG_CHECKER' && p.loaiChecker !== 'Không Checker') return false;
      if (riskLevel === 'HIGH' && p.highRiskCount === 0 && p.tripCount < 3) return false;
      return true;
    });

    const highRiskCount = filteredTrips.filter((t) => t.fraud.level === 'HIGH').length;
    const mediumRiskCount = filteredTrips.filter((t) => t.fraud.level === 'MEDIUM').length;
    const totalSuspiciousDiscount = filteredTrips.reduce((s, t) => s + t.discount, 0);
    const totalSuspiciousFee = filteredTrips.reduce((s, t) => s + t.totalFeeDisplay, 0);

    return NextResponse.json({
      success: true,
      tuNgay,
      denNgay,
      summary: {
        totalSuspiciousTrips: filteredTrips.length,
        highRiskCount,
        mediumRiskCount,
        totalSuspiciousDiscount,
        totalSuspiciousFee,
        repeatPhonePairsCount: filteredPhones.length,
      },
      trips: filteredTrips,
      repeatPhones: filteredPhones,
    });
  } catch (error: any) {
    console.error('Error in /api/checker/xanh-sm-kiem-soat-gian-lan:', error);
    return NextResponse.json(
      {
        success: false,
        error: error?.message || 'Lỗi truy vấn báo cáo kiểm soát gian lận Xanh SM',
      },
      { status: 500 }
    );
  }
}
