'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ShieldAlert,
  AlertTriangle,
  AlertCircle,
  Search,
  Download,
  RefreshCw,
  Navigation,
  Ban,
  Phone,
  X,
  Radio,
  Loader2,
  Calendar,
  Car,
  Sparkles,
} from 'lucide-react';
import XLSXStyle from 'xlsx-js-style';
import {
  formatDateTimeWithSecondsVN,
  formatDateOnlyVN,
} from '@/lib/dateTimeUtils';

interface XanhSmFraudFlag {
  id: number;
  level: 'HIGH' | 'MEDIUM';
  reasons: string[];
  shortBadges: string[];
  durationSec: number | null;
  durationMin: number | null;
  avgSpeedKmh: number | null;
  repeatPhoneDay: number;
  repeatPhone7d: number;
  repeatPhoneDiscount7d: number;
  isSelfPhone: boolean;
  dhTimeDiffMin: number | null;
  windowDhKm: number | null;
}

interface FraudTripItem {
  id: number;
  orderId: string;
  caDoiSoat: string;
  orderTime: string | null;
  completedTime: string | null;
  soTai: string;
  driverVehiclePlate: string;
  laiXeDisplay: string;
  driverPhoneNumber: string;
  customerPhoneNumber: string;
  khuVuc: string;
  loaiChecker: 'Checker' | 'Không Checker';
  pickUpAddress: string;
  dropOffAddress: string;
  distance: number;
  kmThucTe: number | null;
  cuocDongHoId: number | null;
  totalFeeDisplay: number;
  discount: number;
  totalPayDisplay: number;
  paymentMethod: string;
  status: string;
  tyLeKhopLoTrinh: number | null;
  fraud: XanhSmFraudFlag;
}

interface RepeatPhoneItem {
  vehKey: string;
  soTai: string;
  driverVehiclePlate: string;
  laiXeDisplay: string;
  khuVuc: string;
  loaiChecker: 'Checker' | 'Không Checker';
  customerPhoneNumber: string;
  tripCount: number;
  suspiciousTripCount: number;
  highRiskCount: number;
  cashTripCount: number;
  totalKmGsm: number;
  totalFeeDisplay: number;
  totalDiscount: number;
  firstOrderTime: string | null;
  lastOrderTime: string | null;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  defaultNgay: string;
  defaultKhuVuc?: string;
  khuVucOptions?: string[];
  currentUserId?: number | string | null;
  refreshKey?: number;
  onOpenRouteMap: (orderId: string, record: any) => void;
  onRequestCancelTrip: (tripId: number) => void;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const m = String(isoDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  const d = new Date(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays)
  );
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const da = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${da}`;
}

function formatMoney(v?: number | null): string {
  return `${Number(v || 0).toLocaleString('vi-VN')} đ`;
}

export default function XanhSmFraudControlModal({
  isOpen,
  onClose,
  defaultNgay,
  defaultKhuVuc = 'ALL',
  khuVucOptions = [],
  currentUserId,
  refreshKey = 0,
  onOpenRouteMap,
  onRequestCancelTrip,
}: Props) {
  const [tuNgay, setTuNgay] = useState(defaultNgay);
  const [denNgay, setDenNgay] = useState(defaultNgay);
  const [khuVuc, setKhuVuc] = useState(defaultKhuVuc || 'ALL');
  const [loaiChecker, setLoaiChecker] = useState<'ALL' | 'CHECKER' | 'KHONG_CHECKER'>('ALL');
  const [riskLevel, setRiskLevel] = useState<'ALL' | 'HIGH' | 'MEDIUM'>('ALL');
  const [search, setSearch] = useState('');
  const [subTab, setSubTab] = useState<'TRIPS' | 'PHONES'>('TRIPS');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [trips, setTrips] = useState<FraudTripItem[]>([]);
  const [repeatPhones, setRepeatPhones] = useState<RepeatPhoneItem[]>([]);

  // Quét GPS Skysoft hàng loạt cho các cuốc nghi vấn chưa đo GPS
  const [isScanningGps, setIsScanningGps] = useState(false);
  const [gpsScanProgress, setGpsScanProgress] = useState<{ done: number; total: number } | null>(null);
  const stopGpsScanRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      const base = String(defaultNgay || '').slice(0, 10);
      setTuNgay(base);
      setDenNgay(base);
      setKhuVuc(defaultKhuVuc || 'ALL');
      fetchReport(base, base, defaultKhuVuc || 'ALL', loaiChecker, riskLevel);
    } else {
      stopGpsScanRef.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && refreshKey > 0) {
      fetchReport();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const fetchReport = async (
    qTu = tuNgay,
    qDen = denNgay,
    qKv = khuVuc,
    qLc = loaiChecker,
    qRisk = riskLevel
  ) => {
    try {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams({
        tuNgay: qTu,
        denNgay: qDen,
        khuVuc: qKv,
        loaiChecker: qLc,
        riskLevel: qRisk,
      });
      const headers: Record<string, string> = {};
      if (currentUserId) headers['x-user-id'] = String(currentUserId);
      const res = await fetch(
        `/api/checker/xanh-sm-kiem-soat-gian-lan?${params.toString()}`,
        { headers }
      );
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Không thể tải báo cáo kiểm soát');
      }
      setTrips(Array.isArray(json.trips) ? json.trips : []);
      setRepeatPhones(Array.isArray(json.repeatPhones) ? json.repeatPhones : []);
    } catch (err: any) {
      setError(err?.message || 'Lỗi tải dữ liệu kiểm soát');
    } finally {
      setLoading(false);
    }
  };

  const applyRangePreset = (daysBack: number) => {
    const end = String(defaultNgay || '').slice(0, 10);
    const start = daysBack === 0 ? end : shiftIsoDate(end, -daysBack);
    setTuNgay(start);
    setDenNgay(end);
    fetchReport(start, end, khuVuc, loaiChecker, riskLevel);
  };

  const displayedTrips = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return trips;
    return trips.filter(
      (t) =>
        t.orderId.toLowerCase().includes(q) ||
        t.soTai.toLowerCase().includes(q) ||
        t.driverVehiclePlate.toLowerCase().includes(q) ||
        t.laiXeDisplay.toLowerCase().includes(q) ||
        t.customerPhoneNumber.toLowerCase().includes(q) ||
        t.driverPhoneNumber.toLowerCase().includes(q) ||
        t.khuVuc.toLowerCase().includes(q) ||
        t.fraud.reasons.some((r) => r.toLowerCase().includes(q))
    );
  }, [trips, search]);

  const displayedPhones = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return repeatPhones;
    return repeatPhones.filter(
      (p) =>
        p.soTai.toLowerCase().includes(q) ||
        p.driverVehiclePlate.toLowerCase().includes(q) ||
        p.laiXeDisplay.toLowerCase().includes(q) ||
        p.customerPhoneNumber.toLowerCase().includes(q) ||
        p.khuVuc.toLowerCase().includes(q)
    );
  }, [repeatPhones, search]);

  const stats = useMemo(() => {
    const high = displayedTrips.filter((t) => t.fraud.level === 'HIGH').length;
    const med = displayedTrips.filter((t) => t.fraud.level === 'MEDIUM').length;
    const totalDisc = displayedTrips.reduce((s, t) => s + t.discount, 0);
    const totalFee = displayedTrips.reduce((s, t) => s + t.totalFeeDisplay, 0);
    return {
      total: displayedTrips.length,
      high,
      med,
      totalDisc,
      totalFee,
      phones: displayedPhones.length,
    };
  }, [displayedTrips, displayedPhones]);

  const handleBatchScanGps = async () => {
    if (isScanningGps) {
      stopGpsScanRef.current = true;
      return;
    }
    const targets = displayedTrips
      .filter((t) => t.tyLeKhopLoTrinh === null && t.orderId)
      .slice(0, 25);
    if (targets.length === 0) return;

    stopGpsScanRef.current = false;
    setIsScanningGps(true);
    setGpsScanProgress({ done: 0, total: targets.length });

    let done = 0;
    for (const item of targets) {
      if (stopGpsScanRef.current) break;
      try {
        const res = await fetch(
          `/api/checker/xanh-sm-lo-trinh?orderId=${encodeURIComponent(item.orderId)}`
        );
        const json = await res.json();
        if (json?.success && json?.comparison?.matchPercent !== null && json?.comparison?.matchPercent !== undefined) {
          const pct = Number(json.comparison.matchPercent);
          setTrips((prev) =>
            prev.map((row) =>
              row.id === item.id ? { ...row, tyLeKhopLoTrinh: pct } : row
            )
          );
        }
      } catch {}
      done += 1;
      setGpsScanProgress({ done, total: targets.length });
    }

    setIsScanningGps(false);
    setGpsScanProgress(null);
    fetchReport();
  };

  const handleExportExcel = () => {
    const wb = XLSXStyle.utils.book_new();

    const titleStyle = {
      font: { bold: true, sz: 13, color: { rgb: 'FFFFFF' } },
      fill: { fgColor: { rgb: 'B91C1C' } },
      alignment: { horizontal: 'center', vertical: 'center' },
    };
    const headerStyle = {
      font: { bold: true, sz: 10, color: { rgb: 'FFFFFF' } },
      fill: { fgColor: { rgb: '1E293B' } },
      alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
      border: {
        top: { style: 'thin', color: { rgb: 'CBD5E1' } },
        bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
        left: { style: 'thin', color: { rgb: 'CBD5E1' } },
        right: { style: 'thin', color: { rgb: 'CBD5E1' } },
      },
    };

    // SHEET 1: CHI TIẾT CUỐC NGHI VẤN
    const s1Headers = [
      'STT',
      'MỨC ĐỘ RỦI RO',
      'CA KINH DOANH',
      'MÃ ĐƠN GSM',
      'SỐ TÀI',
      'BIỂN SỐ',
      'LÁI XE',
      'KHU VỰC',
      'LOẠI XE',
      'GIỜ ĐẶT ĐƠN',
      'GIỜ HOÀN THÀNH',
      'THỜI GIAN (PHÚT)',
      'VẬN TỐC TB (KM/H)',
      'KM XANH SM',
      'KM ĐỒNG HỒ',
      '% KHỚP GPS',
      'SĐT KHÁCH ĐẶT',
      'SỐ LẦN SĐT LẶP (7 NGÀY)',
      'HT THANH TOÁN',
      'TỔNG CƯỚC GỐC (VNĐ)',
      'TIỀN KHUYẾN MÃI (VNĐ)',
      'KHÁCH TRẢ (VNĐ)',
      'ĐIỂM ĐÓN',
      'ĐIỂM TRẢ',
      'CHI TIẾT DẤU HIỆU NGHI VẤN GIAN LẬN',
    ];

    const s1AoA: any[][] = [
      [
        `BÁO CÁO KIỂM SOÁT CUỐC XANH SM NGHI VẤN GIAN LẬN KHUYẾN MÃI (${formatDateOnlyVN(tuNgay)} - ${formatDateOnlyVN(denNgay)})`,
      ],
      s1Headers,
    ];

    displayedTrips.forEach((t, idx) => {
      s1AoA.push([
        idx + 1,
        t.fraud.level === 'HIGH' ? 'MỨC ĐỎ - RẤT CAO' : 'MỨC CAM - CẦN KIỂM TRA',
        formatDateOnlyVN(t.caDoiSoat),
        t.orderId,
        t.soTai || '—',
        t.driverVehiclePlate || '—',
        t.laiXeDisplay || '—',
        t.khuVuc || '—',
        t.loaiChecker,
        t.orderTime ? formatDateTimeWithSecondsVN(t.orderTime) : '—',
        t.completedTime ? formatDateTimeWithSecondsVN(t.completedTime) : '—',
        t.fraud.durationMin ?? '',
        t.fraud.avgSpeedKmh ?? '',
        t.distance,
        t.kmThucTe ?? '',
        t.tyLeKhopLoTrinh !== null ? `${t.tyLeKhopLoTrinh.toFixed(1)}%` : 'Chưa quét',
        t.customerPhoneNumber || '—',
        t.fraud.repeatPhone7d > 0 ? t.fraud.repeatPhone7d : '',
        t.paymentMethod,
        t.totalFeeDisplay,
        t.discount,
        t.totalPayDisplay,
        t.pickUpAddress,
        t.dropOffAddress,
        t.fraud.reasons.join(' | '),
      ]);
    });

    const ws1 = XLSXStyle.utils.aoa_to_sheet(s1AoA);
    ws1['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: s1Headers.length - 1 } }];
    if (ws1['A1']) ws1['A1'].s = titleStyle;
    for (let c = 0; c < s1Headers.length; c++) {
      const ref = XLSXStyle.utils.encode_cell({ r: 1, c });
      if (ws1[ref]) ws1[ref].s = headerStyle;
    }
    for (let r = 2; r < s1AoA.length; r++) {
      const isHigh = displayedTrips[r - 2]?.fraud.level === 'HIGH';
      const rowFill = isHigh ? 'FFF1F2' : 'FFFBEB';
      for (let c = 0; c < s1Headers.length; c++) {
        const ref = XLSXStyle.utils.encode_cell({ r, c });
        if (!ws1[ref]) continue;
        ws1[ref].s = {
          font: {
            sz: 10,
            bold: c === 1 || c === 3 || c === 4 || c === 20,
            color: {
              rgb:
                c === 1
                  ? isHigh
                    ? 'BE123C'
                    : 'B45309'
                  : '0F172A',
            },
          },
          fill: { fgColor: { rgb: rowFill } },
          border: {
            top: { style: 'thin', color: { rgb: 'E2E8F0' } },
            bottom: { style: 'thin', color: { rgb: 'E2E8F0' } },
            left: { style: 'thin', color: { rgb: 'E2E8F0' } },
            right: { style: 'thin', color: { rgb: 'E2E8F0' } },
          },
          numFmt: c >= 19 && c <= 21 ? '#,##0' : undefined,
        };
      }
    }
    ws1['!cols'] = [
      { wch: 6 },
      { wch: 22 },
      { wch: 13 },
      { wch: 28 },
      { wch: 10 },
      { wch: 13 },
      { wch: 24 },
      { wch: 14 },
      { wch: 14 },
      { wch: 20 },
      { wch: 20 },
      { wch: 14 },
      { wch: 16 },
      { wch: 13 },
      { wch: 13 },
      { wch: 13 },
      { wch: 16 },
      { wch: 18 },
      { wch: 14 },
      { wch: 18 },
      { wch: 18 },
      { wch: 18 },
      { wch: 32 },
      { wch: 32 },
      { wch: 68 },
    ];
    XLSXStyle.utils.book_append_sheet(wb, ws1, '1. CUOC NGHI VAN GIAN LAN');

    // SHEET 2: THỐNG KÊ XE & SĐT ĐẶT HỘ LẶP LẠI
    const s2Headers = [
      'STT',
      'SỐ TÀI',
      'BIỂN SỐ',
      'LÁI XE',
      'KHU VỰC',
      'LOẠI XE',
      'SĐT KHÁCH ĐẶT LẶP',
      'TỔNG SỐ CUỐC KM DÀI',
      'SỐ CUỐC DÍNH CẢNH BÁO',
      'SỐ CUỐC TIỀN MẶT (CASH)',
      'TỔNG KM XANH SM',
      'TỔNG CƯỚC GỐC (VNĐ)',
      'TỔNG TIỀN KHUYẾN MÃI (VNĐ)',
      'ĐƠN ĐẦU TIÊN',
      'ĐƠN GẦN NHẤT',
    ];
    const s2AoA: any[][] = [
      [
        `THỐNG KÊ CẶP XE & SĐT KHÁCH ĐẶT LẶP LẠI HƯỞNG KHUYẾN MÃI (${formatDateOnlyVN(tuNgay)} - ${formatDateOnlyVN(denNgay)})`,
      ],
      s2Headers,
    ];
    displayedPhones.forEach((p, idx) => {
      s2AoA.push([
        idx + 1,
        p.soTai || '—',
        p.driverVehiclePlate || '—',
        p.laiXeDisplay || '—',
        p.khuVuc || '—',
        p.loaiChecker,
        p.customerPhoneNumber,
        p.tripCount,
        p.suspiciousTripCount,
        p.cashTripCount,
        p.totalKmGsm,
        p.totalFeeDisplay,
        p.totalDiscount,
        p.firstOrderTime ? formatDateTimeWithSecondsVN(p.firstOrderTime) : '—',
        p.lastOrderTime ? formatDateTimeWithSecondsVN(p.lastOrderTime) : '—',
      ]);
    });
    const ws2 = XLSXStyle.utils.aoa_to_sheet(s2AoA);
    ws2['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: s2Headers.length - 1 } }];
    if (ws2['A1']) ws2['A1'].s = titleStyle;
    for (let c = 0; c < s2Headers.length; c++) {
      const ref = XLSXStyle.utils.encode_cell({ r: 1, c });
      if (ws2[ref]) ws2[ref].s = headerStyle;
    }
    for (let r = 2; r < s2AoA.length; r++) {
      for (let c = 0; c < s2Headers.length; c++) {
        const ref = XLSXStyle.utils.encode_cell({ r, c });
        if (!ws2[ref]) continue;
        ws2[ref].s = {
          font: { sz: 10, bold: c === 1 || c === 6 || c === 12 },
          border: {
            top: { style: 'thin', color: { rgb: 'E2E8F0' } },
            bottom: { style: 'thin', color: { rgb: 'E2E8F0' } },
            left: { style: 'thin', color: { rgb: 'E2E8F0' } },
            right: { style: 'thin', color: { rgb: 'E2E8F0' } },
          },
          numFmt: c === 11 || c === 12 ? '#,##0' : undefined,
        };
      }
    }
    ws2['!cols'] = [
      { wch: 6 },
      { wch: 11 },
      { wch: 13 },
      { wch: 24 },
      { wch: 14 },
      { wch: 14 },
      { wch: 18 },
      { wch: 18 },
      { wch: 20 },
      { wch: 20 },
      { wch: 16 },
      { wch: 18 },
      { wch: 22 },
      { wch: 20 },
      { wch: 20 },
    ];
    XLSXStyle.utils.book_append_sheet(wb, ws2, '2. XE VA SDT DAT HO LAP');

    const fileName =
      tuNgay === denNgay
        ? `BaoCao_KiemSoat_GianLan_XanhSM_${tuNgay}.xlsx`
        : `BaoCao_KiemSoat_GianLan_XanhSM_${tuNgay}_den_${denNgay}.xlsx`;
    XLSXStyle.writeFile(wb, fileName);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-[96vw] h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-gradient-to-r from-rose-700 via-red-700 to-amber-700 text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shadow-inner">
              <ShieldAlert size={22} className="text-white" />
            </div>
            <div>
              <h3 className="font-extrabold text-base leading-tight">
                Kiểm Soát &amp; Cảnh Báo Gian Lận Khuyến Mãi Xanh SM
              </h3>
              <p className="text-xs text-rose-100 mt-0.5">
                Phát hiện cuốc tốc độ ảo, đặt dài đi ngắn, lệch khung giờ đồng hồ và SĐT người quen đặt hộ lặp lại (Chỉ cảnh báo &amp; xuất báo cáo — User tự quyết định hủy cuốc)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleBatchScanGps}
              disabled={loading}
              className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white border border-white/30 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              title="Tự động đối chiếu tọa độ GPS Skysoft cho tối đa 25 cuốc nghi vấn chưa đo % khớp lộ trình"
            >
              {isScanningGps ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>
                    Dừng quét GPS ({gpsScanProgress?.done}/{gpsScanProgress?.total})
                  </span>
                </>
              ) : (
                <>
                  <Radio size={14} />
                  <span>Quét GPS Skysoft (Cuốc nghi vấn)</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              disabled={loading || (displayedTrips.length === 0 && displayedPhones.length === 0)}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-50"
            >
              <Download size={14} />
              <span>Xuất Báo Cáo Kiểm Soát (Excel 2 Sheet)</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 bg-white px-2.5 py-1.5 rounded-lg border border-slate-300">
              <Calendar size={13} className="text-slate-500" />
              <span className="font-semibold text-slate-600">Từ:</span>
              <input
                type="date"
                value={tuNgay}
                onChange={(e) => setTuNgay(e.target.value)}
                className="font-mono font-bold text-slate-800 focus:outline-none"
              />
              <span className="text-slate-400">→</span>
              <span className="font-semibold text-slate-600">Đến:</span>
              <input
                type="date"
                value={denNgay}
                onChange={(e) => setDenNgay(e.target.value)}
                className="font-mono font-bold text-slate-800 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1">
              {[
                { label: 'Ca đang chọn', days: 0 },
                { label: '3 ngày', days: 2 },
                { label: '7 ngày', days: 6 },
                { label: '14 ngày', days: 13 },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => applyRangePreset(p.days)}
                  className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-300 font-semibold text-slate-700 hover:text-rose-800 transition cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <select
              value={khuVuc}
              onChange={(e) => {
                setKhuVuc(e.target.value);
                fetchReport(tuNgay, denNgay, e.target.value, loaiChecker, riskLevel);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-semibold text-slate-700"
            >
              <option value="ALL">Tất cả khu vực</option>
              {khuVucOptions
                .filter((x) => x && x !== 'ALL')
                .map((kv) => (
                  <option key={kv} value={kv}>
                    {kv}
                  </option>
                ))}
            </select>

            <select
              value={loaiChecker}
              onChange={(e) => {
                const v = e.target.value as any;
                setLoaiChecker(v);
                fetchReport(tuNgay, denNgay, khuVuc, v, riskLevel);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-semibold text-slate-700"
            >
              <option value="ALL">Tất cả xe (Checker + K.Checker)</option>
              <option value="CHECKER">Chỉ Xe Checker</option>
              <option value="KHONG_CHECKER">Chỉ Xe Không Checker</option>
            </select>

            <select
              value={riskLevel}
              onChange={(e) => {
                const v = e.target.value as any;
                setRiskLevel(v);
                fetchReport(tuNgay, denNgay, khuVuc, loaiChecker, v);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-semibold text-slate-700"
            >
              <option value="ALL">Mọi mức cảnh báo</option>
              <option value="HIGH">🔴 Mức Đỏ - Rủi ro rất cao</option>
              <option value="MEDIUM">🟠 Mức Cam - Cần kiểm tra</option>
            </select>

            <button
              type="button"
              onClick={() => fetchReport()}
              disabled={loading}
              className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-bold flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              <span>Phân tích</span>
            </button>
          </div>

          <div className="relative min-w-[240px]">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm mã đơn, số tài, BKS, SĐT khách..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white border border-slate-300 focus:border-rose-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Summary Cards + Sub-tabs */}
        <div className="px-5 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2">
              <AlertTriangle size={15} className="text-rose-600" />
              <span className="text-slate-600">Tổng cuốc nghi vấn:</span>
              <span className="font-extrabold text-rose-800 text-sm">{stats.total}</span>
              <span className="text-[11px] text-rose-700 font-semibold">
                (🔴 {stats.high} cao • 🟠 {stats.med} TB)
              </span>
            </div>

            <div className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-2">
              <Sparkles size={15} className="text-amber-600" />
              <span className="text-slate-600">Tổng KM GSM trên cuốc nghi vấn:</span>
              <span className="font-extrabold text-amber-900 text-sm font-mono">
                {formatMoney(stats.totalDisc)}
              </span>
            </div>

            <div className="px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center gap-2">
              <Phone size={14} className="text-indigo-600" />
              <span className="text-slate-600">Cặp Xe – SĐT đặt lặp (&gt;=2 cuốc):</span>
              <span className="font-extrabold text-indigo-900 text-sm">{stats.phones}</span>
            </div>
          </div>

          <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs">
            <button
              type="button"
              onClick={() => setSubTab('TRIPS')}
              className={`px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                subTab === 'TRIPS'
                  ? 'bg-white text-rose-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              1. Chi Tiết Cuốc Nghi Vấn ({displayedTrips.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('PHONES')}
              className={`px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                subTab === 'PHONES'
                  ? 'bg-white text-indigo-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              2. Thống Kê Xe &amp; SĐT Đặt Hộ Lặp ({displayedPhones.length})
            </button>
          </div>
        </div>

        {/* Table Body */}
        <div className="flex-1 overflow-auto bg-white">
          {error ? (
            <div className="p-10 text-center text-rose-700 font-semibold text-sm">{error}</div>
          ) : loading ? (
            <div className="p-16 flex flex-col items-center justify-center gap-2 text-slate-500">
              <Loader2 size={28} className="animate-spin text-rose-600" />
              <span className="text-xs font-semibold">
                Đang phân tích dữ liệu cuốc xe Xanh SM, đồng hồ và lịch sử SĐT đặt cuốc...
              </span>
            </div>
          ) : subTab === 'TRIPS' ? (
            <table className="w-full min-w-max text-left text-xs border-collapse">
              <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[10px] sticky top-0 z-10 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 text-center">#</th>
                  <th className="py-2.5 px-3">Mức độ &amp; Dấu hiệu nghi vấn</th>
                  <th className="py-2.5 px-3">Mã đơn &amp; Thao tác</th>
                  <th className="py-2.5 px-3">Ca ngày</th>
                  <th className="py-2.5 px-3">Số tài / BKS</th>
                  <th className="py-2.5 px-3">Lái xe / Khu vực</th>
                  <th className="py-2.5 px-3">Giờ đặt → Hoàn thành</th>
                  <th className="py-2.5 px-3 text-right">KM App / KM ĐH</th>
                  <th className="py-2.5 px-3 text-center">Tốc độ / GPS</th>
                  <th className="py-2.5 px-3">SĐT Khách đặt</th>
                  <th className="py-2.5 px-3 text-right">Tiền KM / Tổng cước</th>
                  <th className="py-2.5 px-3">Lộ trình App</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedTrips.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="py-16 text-center text-slate-500">
                      Không phát hiện cuốc Xanh SM nào có dấu hiệu nghi vấn gian lận khuyến mãi trong bộ lọc này.
                    </td>
                  </tr>
                ) : (
                  displayedTrips.map((t, idx) => {
                    const isHigh = t.fraud.level === 'HIGH';
                    return (
                      <tr
                        key={t.id}
                        className={`hover:bg-slate-50 transition ${
                          isHigh ? 'bg-rose-50/35' : 'bg-amber-50/25'
                        }`}
                      >
                        <td className="py-2.5 px-3 text-center font-mono text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-3 max-w-[340px]">
                          <div className="flex flex-wrap items-center gap-1 mb-1">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                                isHigh
                                  ? 'bg-rose-600 text-white border-rose-700'
                                  : 'bg-amber-500 text-white border-amber-600'
                              }`}
                            >
                              {isHigh ? '🔴 RỦI RO RẤT CAO' : '🟠 CẦN KIỂM TRA'}
                            </span>
                            {t.fraud.shortBadges.map((b, bi) => (
                              <span
                                key={bi}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                  isHigh
                                    ? 'bg-rose-100 text-rose-900 border-rose-300'
                                    : 'bg-amber-100 text-amber-900 border-amber-300'
                                }`}
                              >
                                {b}
                              </span>
                            ))}
                          </div>
                          <ul className="text-[11px] text-slate-700 space-y-0.5 leading-snug">
                            {t.fraud.reasons.map((rs, ri) => (
                              <li key={ri}>• {rs}</li>
                            ))}
                          </ul>
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-mono font-bold text-indigo-900 text-[11px] select-all mb-1">
                            {t.orderId}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onOpenRouteMap(t.orderId, t)}
                              className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              title="Mở bản đồ đối chiếu lộ trình App Xanh SM với GPS Skysoft thực tế của xe"
                            >
                              <Navigation size={10} />
                              <span>Xem GPS</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onRequestCancelTrip(t.id)}
                              className="px-2 py-0.5 rounded bg-rose-100 hover:bg-rose-200 text-rose-800 border border-rose-300 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              title="Hủy cuốc Xanh SM này (sẽ mở ô nhập ghi chú hủy)"
                            >
                              <Ban size={10} />
                              <span>Hủy cuốc</span>
                            </button>
                          </div>
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px]">
                          {formatDateOnlyVN(t.caDoiSoat)}
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-extrabold text-blue-900 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded text-[11px]">
                              {t.soTai || '—'}
                            </span>
                            <span className="font-mono font-bold text-amber-900 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded text-[11px]">
                              {t.driverVehiclePlate || '—'}
                            </span>
                          </div>
                          <div className="mt-1">
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.2 rounded border ${
                                t.loaiChecker === 'Không Checker'
                                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}
                            >
                              {t.loaiChecker}
                            </span>
                          </div>
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-semibold text-slate-800 text-[11px]">
                            {t.laiXeDisplay || '—'}
                          </div>
                          <div className="text-[10.5px] text-slate-500">{t.khuVuc}</div>
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px]">
                          <div>
                            Đặt: {t.orderTime ? formatDateTimeWithSecondsVN(t.orderTime) : '—'}
                          </div>
                          <div>
                            Xong:{' '}
                            {t.completedTime ? formatDateTimeWithSecondsVN(t.completedTime) : '—'}
                          </div>
                          {t.fraud.durationMin !== null && (
                            <div className="text-[10.5px] font-bold text-rose-700">
                              Thời lượng: {t.fraud.durationMin} phút
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap text-right font-mono">
                          <div className="font-bold text-slate-900">
                            App: {t.distance.toFixed(2)} km
                          </div>
                          <div
                            className={`text-[11px] font-bold ${
                              t.kmThucTe !== null ? 'text-blue-800' : 'text-slate-400 italic'
                            }`}
                          >
                            ĐH:{' '}
                            {t.kmThucTe !== null
                              ? `${t.kmThucTe.toFixed(2)} km`
                              : 'Chưa khớp'}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap text-center font-mono">
                          {t.fraud.avgSpeedKmh !== null && (
                            <div
                              className={`text-[11px] font-extrabold ${
                                t.fraud.avgSpeedKmh > 90 ? 'text-rose-700' : 'text-slate-700'
                              }`}
                            >
                              {t.fraud.avgSpeedKmh} km/h
                            </div>
                          )}
                          <div className="mt-0.5">
                            {t.tyLeKhopLoTrinh !== null ? (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                  t.tyLeKhopLoTrinh < 40
                                    ? 'bg-rose-100 text-rose-800 border-rose-300'
                                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                }`}
                              >
                                GPS: {t.tyLeKhopLoTrinh.toFixed(0)}%
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-400 italic">
                                GPS: Chưa đo
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px]">
                          <div className="font-bold text-slate-800">
                            {t.customerPhoneNumber || '—'}
                          </div>
                          {t.fraud.repeatPhone7d >= 2 && (
                            <div className="text-[10px] font-bold text-indigo-700">
                              Lặp {t.fraud.repeatPhone7d} cuốc / 7 ngày
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap text-right font-mono">
                          <div className="font-extrabold text-rose-700 text-xs">
                            KM: -{formatMoney(t.discount)}
                          </div>
                          <div className="text-[10.5px] text-slate-600">
                            Gốc: {formatMoney(t.totalFeeDisplay)} ({t.paymentMethod})
                          </div>
                        </td>

                        <td className="py-2.5 px-3 max-w-[230px] text-[11px] text-slate-600">
                          <div className="truncate" title={t.pickUpAddress}>
                            Đón: {t.pickUpAddress || '—'}
                          </div>
                          <div className="truncate" title={t.dropOffAddress}>
                            Trả: {t.dropOffAddress || '—'}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full min-w-max text-left text-xs border-collapse">
              <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[10px] sticky top-0 z-10 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 text-center">#</th>
                  <th className="py-2.5 px-3">Số tài / Biển số</th>
                  <th className="py-2.5 px-3">Lái xe</th>
                  <th className="py-2.5 px-3">Khu vực / Loại xe</th>
                  <th className="py-2.5 px-3">SĐT Khách đặt lặp lại</th>
                  <th className="py-2.5 px-3 text-center">Số cuốc KM dài (&gt;=8km)</th>
                  <th className="py-2.5 px-3 text-center">Số cuốc Tiền mặt (Cash)</th>
                  <th className="py-2.5 px-3 text-right">Tổng KM Xanh SM</th>
                  <th className="py-2.5 px-3 text-right">Tổng cước gốc</th>
                  <th className="py-2.5 px-3 text-right">Tổng tiền Khuyến mãi</th>
                  <th className="py-2.5 px-3">Đơn đầu → Đơn gần nhất</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedPhones.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-16 text-center text-slate-500">
                      Chưa có cặp (Xe – SĐT khách hàng) nào đặt lặp từ 2 cuốc KM dài trở lên trong khoảng ngày này.
                    </td>
                  </tr>
                ) : (
                  displayedPhones.map((p, idx) => (
                    <tr
                      key={`${p.vehKey}_${p.customerPhoneNumber}`}
                      className={`hover:bg-slate-50 ${
                        p.tripCount >= 4 ? 'bg-rose-50/35' : ''
                      }`}
                    >
                      <td className="py-2.5 px-3 text-center font-mono text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-extrabold text-blue-900 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded">
                            {p.soTai || '—'}
                          </span>
                          <span className="font-mono font-bold text-amber-900 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                            {p.driverVehiclePlate || '—'}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap font-semibold text-slate-800">
                        {p.laiXeDisplay || '—'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="font-semibold text-slate-700 mr-1.5">{p.khuVuc}</span>
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                            p.loaiChecker === 'Không Checker'
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          {p.loaiChecker}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap font-mono font-extrabold text-indigo-900">
                        <button
                          type="button"
                          onClick={() => {
                            setSearch(p.customerPhoneNumber);
                            setSubTab('TRIPS');
                          }}
                          className="underline decoration-dotted hover:text-rose-700 cursor-pointer"
                          title="Bấm để xem chi tiết các cuốc nghi vấn của SĐT này"
                        >
                          {p.customerPhoneNumber}
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono">
                        <span
                          className={`px-2.5 py-0.5 rounded-full font-extrabold ${
                            p.tripCount >= 4
                              ? 'bg-rose-600 text-white'
                              : 'bg-amber-100 text-amber-900 border border-amber-300'
                          }`}
                        >
                          {p.tripCount} cuốc
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                        {p.cashTripCount}/{p.tripCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-800">
                        {p.totalKmGsm.toFixed(2)} km
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                        {formatMoney(p.totalFeeDisplay)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-extrabold text-rose-700">
                        {formatMoney(p.totalDiscount)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px] text-slate-600">
                        {p.firstOrderTime ? formatDateTimeWithSecondsVN(p.firstOrderTime) : '—'} →{' '}
                        {p.lastOrderTime ? formatDateTimeWithSecondsVN(p.lastOrderTime) : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
