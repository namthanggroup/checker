'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import {
  FileText,
  Calendar,
  Car,
  User,
  BarChart3,
  Star,
  ClipboardList,
  ReceiptText,
  Banknote,
  AlertCircle,
  Loader2,
  RefreshCw,
  QrCode,
  Printer,
  Trash2,
} from 'lucide-react';

interface ShiftWorkTrip {
  id: string;
  numberCar: string;
  tpTimeStart: string | null;
  tpTimeEnd: string | null;
  tpDistance: number;
  tpPrice: number;
  tpPickUp: string;
  tpDropOut: string;
  tpType: string;
  userId: string;
  createdAt: string | null;
}

interface ShiftWorkContract {
  ctId: string;
  numberCar: string;
  ctKey: string;
  ctAmount: number;
  ctDefaultDistance: string;
  ctOverDistance: string;
  ctSurcharge: number;
  ctPromotion: number;
  totalPrice: number;
  userId: string;
  createdAt: string | null;
}

interface ShiftWorkResponse {
  id: string;
  numberCar: string;
  userId: string;
  revenueByMonth: number;
  revenueByDate: number;
  qrContext: string;
  qrUrl: string;
  discountOther: number;
  arrearsOther: number;
  totalPrice: number;
  walletGSM: number;
  discountGSM: number;
  discountNT: number;
  bank_Id: string;
  createdAt: string | null;
  typeCar: string;
  area: string;
  ranking: number;
  gasmoney: number;
  pre_postpaid: number;
  trips: ShiftWorkTrip[];
  contracts: ShiftWorkContract[];
  totalTrips: number;
  totalContracts: number;
  totalTripPrice: number;
  totalContractPrice: number;
}

function formatNumberVN(val?: number | null): string {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return '0';
  return Math.round(num).toLocaleString('vi-VN');
}

function formatDistanceVN(val?: number | null): string {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('vi-VN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function formatDateVNFromIso(iso?: string | null): string {
  if (!iso) return '--/--/----';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(iso);
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatDateTimeVNFromIso(iso?: string | null): string {
  if (!iso) return '—';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return String(iso);
  return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}:${m[6] || '00'}`;
}

function extractIsoDate(iso?: string | null): string {
  if (!iso) return '';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

function PhieuCheckerV2Content() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const userIdParam = (searchParams.get('userId') || searchParams.get('id') || '').trim();
  const dateParam = (searchParams.get('date') || '').trim();

  const [selectedDate, setSelectedDate] = useState<string>(dateParam);
  const [data, setData] = useState<ShiftWorkResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isDeletingSlip, setIsDeletingSlip] = useState<boolean>(false);
  const [errorInfo, setErrorInfo] = useState<{ status?: number; message: string } | null>(null);
  const [qrImgError, setQrImgError] = useState<boolean>(false);

  useEffect(() => {
    setSelectedDate(dateParam);
  }, [dateParam]);

  const fetchShiftWork = useCallback(async (uid: string, dt: string) => {
    if (!uid) {
      setIsLoading(false);
      setData(null);
      setErrorInfo({
        status: 400,
        message: 'Thiếu thông tin tài xế (userId) trên đường dẫn.',
      });
      return;
    }

    setIsLoading(true);
    setErrorInfo(null);
    setQrImgError(false);

    try {
      const qs = new URLSearchParams();
      qs.set('userId', uid);
      if (dt) qs.set('date', dt);
      const res = await fetch(`/api/ShiftWork?${qs.toString()}`, { cache: 'no-store' });
      const json = await res.json();

      if (!res.ok) {
        setData(null);
        setErrorInfo({
          status: res.status,
          message:
            res.status === 404
              ? `Chưa tìm thấy Phiếu Checker (v2) của lái xe "${uid}"${dt ? ` trong ca ngày ${formatDateVNFromIso(dt)}` : ''}.`
              : json?.error || 'Không thể tải thông tin Phiếu Checker (v2).',
        });
        return;
      }

      setData(json as ShiftWorkResponse);
      if (!dt && json?.createdAt) {
        const resolvedDate = extractIsoDate(json.createdAt);
        if (resolvedDate) setSelectedDate(resolvedDate);
      }
    } catch (err: any) {
      setData(null);
      setErrorInfo({
        message: err?.message || 'Lỗi kết nối đến máy chủ API Phiếu Checker (v2).',
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchShiftWork(userIdParam, selectedDate);
  }, [userIdParam, selectedDate, fetchShiftWork]);

  const handleDateChange = (nextDate: string) => {
    setSelectedDate(nextDate);
    if (userIdParam) {
      const qs = new URLSearchParams();
      qs.set('userId', userIdParam);
      if (nextDate) qs.set('date', nextDate);
      router.replace(`/phieu-checker-v2?${qs.toString()}`, { scroll: false });
    }
  };

  const handleDeleteCurrentSlip = async () => {
    if (!data?.id) return;
    const confirmed = window.confirm(
      `Xóa Phiếu Checker (v2) của lái xe "${data.userId || userIdParam}" (Xe: ${data.numberCar || '—'}, Ngày: ${displayDateVN}) khỏi database [data-checker]?`
    );
    if (!confirmed) return;

    setIsDeletingSlip(true);
    try {
      const res = await fetch('/api/phieu-checker/import-v2', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shiftWorkId: Number(data.id) }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Không thể xóa phiếu');
      }
      window.alert(
        `🗑️ Đã xóa Phiếu Checker (v2) của "${data.userId}" thành công (Đã xóa ${json.counts?.shiftWorks || 0} phiếu, ${json.counts?.contracts || 0} hợp đồng, ${json.counts?.trips || 0} cuốc xe).`
      );
      fetchShiftWork(userIdParam, selectedDate);
    } catch (err: any) {
      window.alert(`❌ Lỗi khi xóa phiếu: ${err?.message || 'Lỗi không xác định'}`);
    } finally {
      setIsDeletingSlip(false);
    }
  };

  const displayDateIso = selectedDate || extractIsoDate(data?.createdAt);
  const displayDateVN = formatDateVNFromIso(displayDateIso);

  // Doanh thu tháng hiển thị = Doanh thu tổng tháng (từ mùng 1 -> ngày T-1) + Doanh thu ngày hiện tại
  const tongDoanhThuThang = Number(data?.revenueByMonth || 0);
  const giamGiaKhuyenMaiGsmNt =
    Number(data?.discountGSM || 0) + Number(data?.discountNT || 0);
  const totalPrice = Number(data?.totalPrice || 0);
  const isNegativeTotal = totalPrice < 0;

  return (
    <div className="min-h-screen bg-[#f4f7f6] py-6 px-3 sm:px-6 text-slate-800">
      <div className="max-w-4xl mx-auto space-y-5">
        {/* 1. HEADER: PHIẾU CHECKER + NGÀY CA */}
        <div className="flex flex-col items-center justify-center gap-2.5 text-center relative">
          <div className="flex items-center justify-center gap-2.5">
            <FileText size={28} className="text-[#0B7A3B] shrink-0" strokeWidth={2.2} />
            <h1 className="text-2xl sm:text-3xl font-black tracking-wide text-[#0B7A3B] uppercase">
              PHIẾU CHECKER
            </h1>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-black bg-indigo-100 text-indigo-800 border border-indigo-300">
              v2
            </span>
          </div>

          {/* Pill chọn ngày ca kinh doanh */}
          <div className="flex items-center justify-center gap-2 flex-wrap">
            <label
              className="relative inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#FFF0F2] border border-rose-200/80 shadow-xs text-rose-700 font-extrabold text-sm cursor-pointer hover:bg-rose-100/70 transition"
              title="Bấm để chọn xem phiếu của ngày khác"
            >
              <span className="font-mono tracking-tight">{displayDateVN}</span>
              <Calendar size={15} className="text-indigo-500" />
              <input
                type="date"
                value={displayDateIso}
                onChange={(e) => handleDateChange(e.target.value)}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                aria-label="Chọn ngày ca kinh doanh"
              />
            </label>

            <button
              type="button"
              onClick={() => fetchShiftWork(userIdParam, selectedDate)}
              disabled={isLoading}
              className="print:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white border border-slate-200 text-slate-600 hover:text-indigo-700 hover:border-indigo-300 text-xs font-bold shadow-2xs transition cursor-pointer disabled:opacity-50"
              title="Tải lại dữ liệu mới nhất từ [data-checker]"
            >
              <RefreshCw size={13} className={isLoading ? 'animate-spin text-indigo-600' : ''} />
              <span className="hidden sm:inline">Làm mới</span>
            </button>

            {data && (
              <>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="print:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white border border-slate-200 text-slate-600 hover:text-emerald-700 hover:border-emerald-300 text-xs font-bold shadow-2xs transition cursor-pointer"
                  title="In phiếu Checker"
                >
                  <Printer size={13} />
                  <span className="hidden sm:inline">In phiếu</span>
                </button>

                <button
                  type="button"
                  onClick={handleDeleteCurrentSlip}
                  disabled={isDeletingSlip}
                  className="print:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-600 hover:text-white hover:border-rose-600 text-xs font-bold shadow-2xs transition cursor-pointer disabled:opacity-50"
                  title="Xóa phiếu Checker (v2) này khỏi database [data-checker]"
                >
                  {isDeletingSlip ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                  <span className="hidden sm:inline">{isDeletingSlip ? 'Đang xóa...' : 'Xóa phiếu (v2)'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* LOADING STATE */}
        {isLoading && (
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200/80 py-16 px-6 flex flex-col items-center justify-center gap-3">
            <Loader2 size={32} className="animate-spin text-indigo-600" />
            <p className="text-sm font-semibold text-slate-600">
              Đang tải Phiếu Checker (v2) từ <span className="font-mono text-indigo-700">[data-checker]</span>...
            </p>
          </div>
        )}

        {/* ERROR / NOT FOUND STATE */}
        {!isLoading && errorInfo && (
          <div className="bg-white rounded-2xl shadow-sm border border-amber-200 p-6 sm:p-8 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
              <AlertCircle size={26} />
            </div>
            <h2 className="text-base font-extrabold text-slate-900">
              {errorInfo.status === 404 ? 'Chưa có dữ liệu Phiếu Checker (v2)' : 'Không thể tải phiếu'}
            </h2>
            <p className="text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
              {errorInfo.message}
            </p>
            {errorInfo.status === 404 && (
              <div className="bg-indigo-50/80 border border-indigo-200 rounded-xl px-4 py-3 text-xs text-indigo-900 max-w-lg mx-auto">
                Vui lòng đảm bảo đã bấm nút{' '}
                <strong className="font-extrabold">Nhập Phiếu Checker (v2)</strong> cho ca ngày{' '}
                <strong className="font-mono">{displayDateVN}</strong> để đổ dữ liệu vào kho{' '}
                <span className="font-mono font-bold">[data-checker]</span>, hoặc chọn một ngày khác ở ô lịch phía trên.
              </div>
            )}
          </div>
        )}

        {/* MAIN SLIP CONTENT */}
        {!isLoading && data && (
          <>
            {/* 2. DRIVER INFO CARD */}
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200/80 px-5 sm:px-7 py-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                {/* Left: Số hiệu & Tên tài xế */}
                <div className="space-y-2.5 sm:border-r sm:border-slate-100 sm:pr-5">
                  <div className="flex items-center gap-2.5 text-sm sm:text-base">
                    <Car size={18} className="text-slate-400 shrink-0" />
                    <span className="text-slate-600 font-medium">Số hiệu:</span>
                    <span className="font-black text-slate-900 font-mono tracking-tight">
                      {data.numberCar || '—'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 text-sm sm:text-base">
                    <User size={18} className="text-slate-400 shrink-0" />
                    <span className="text-slate-600 font-medium">TÊN:</span>
                    <span className="font-black text-slate-900 uppercase">
                      {data.userId || userIdParam}
                    </span>
                  </div>
                </div>

                {/* Right: Doanh thu tháng & Xếp hạng */}
                <div className="space-y-2.5 sm:pl-3">
                  <div className="flex items-center gap-2.5 text-sm sm:text-base">
                    <BarChart3 size={18} className="text-blue-500 shrink-0" />
                    <span className="text-slate-600 font-medium">Doanh thu tháng:</span>
                    <span className="font-black text-[#1A56DB] font-mono text-base sm:text-lg tabular-nums">
                      {formatNumberVN(tongDoanhThuThang)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <Star size={18} className="text-emerald-500 fill-emerald-500 shrink-0" />
                    <span className="inline-flex items-center px-3 py-0.5 rounded-md bg-emerald-50 border border-emerald-300 text-emerald-700 font-extrabold text-xs tracking-wide uppercase">
                      XẾP HẠNG: {data.ranking || 0}
                    </span>
                    {data.typeCar && (
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 font-bold text-xs">
                        {data.typeCar}
                      </span>
                    )}
                    {data.area && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-700 font-mono font-bold text-[11px]">
                        {data.area}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* 3. HỢP ĐỒNG CARD */}
            {data.contracts.length > 0 && (
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200/80 overflow-hidden">
                <div className="bg-[#1350E5] px-5 py-3 flex items-center gap-2 text-white">
                  <ClipboardList size={18} className="shrink-0" />
                  <h2 className="text-sm sm:text-base font-extrabold uppercase tracking-wide">
                    HỢP ĐỒNG ({data.totalContracts})
                  </h2>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-extrabold text-slate-700">
                        <th className="py-3 px-4 text-center w-14">STT</th>
                        <th className="py-3 px-4">Tên HĐ</th>
                        <th className="py-3 px-4 text-center whitespace-nowrap">Giá HĐ</th>
                        <th className="py-3 px-4 text-center whitespace-nowrap">KM Định mức</th>
                        <th className="py-3 px-4 text-center whitespace-nowrap text-rose-600">
                          KM Vượt/Truy thu
                        </th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Thực thu</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                      {data.contracts.map((ct, idx) => (
                        <tr key={ct.ctId || idx} className="hover:bg-blue-50/30 transition-colors">
                          <td className="py-3.5 px-4 text-center font-semibold text-slate-600 font-mono">
                            {idx + 1}
                          </td>
                          <td className="py-3.5 px-4 font-extrabold text-[#1E3A8A] uppercase">
                            {ct.ctKey || '—'}
                          </td>
                          <td className="py-3.5 px-4 text-center font-semibold text-slate-800 font-mono tabular-nums whitespace-nowrap">
                            {formatNumberVN(ct.ctAmount)}
                          </td>
                          <td className="py-3.5 px-4 text-center text-slate-500 whitespace-nowrap">
                            {ct.ctDefaultDistance || '—'}
                          </td>
                          <td className="py-3.5 px-4 text-center whitespace-nowrap">
                            <div className="text-rose-600 font-bold">
                              {ct.ctOverDistance || '0 km - 0 phút'}
                            </div>
                            {Number(ct.ctSurcharge || 0) > 0 && (
                              <div className="text-xs text-slate-500 font-mono tabular-nums">
                                ({formatNumberVN(ct.ctSurcharge)})
                              </div>
                            )}
                            {Number(ct.ctPromotion || 0) > 0 && (
                              <div className="text-[11px] text-emerald-700 font-mono font-semibold">
                                KM: -{formatNumberVN(ct.ctPromotion)}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right font-black text-slate-900 font-mono tabular-nums whitespace-nowrap">
                            {formatNumberVN(ct.totalPrice)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="bg-[#EEF4FF] border-t border-blue-100 py-3 px-5 text-center">
                  <span className="text-sm sm:text-base font-black text-[#1E40AF] tracking-wide font-mono">
                    TỔNG TIỀN HĐ: {formatNumberVN(data.totalContractPrice)}
                  </span>
                </div>
              </div>
            )}

            {/* 4. CUỐC LẺ CARD */}
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200/80 overflow-hidden">
              <div className="bg-[#067D2C] px-5 py-3 flex items-center gap-2 text-white">
                <ReceiptText size={18} className="shrink-0" />
                <h2 className="text-sm sm:text-base font-extrabold uppercase tracking-wide">
                  CUỐC LẺ ({data.totalTrips})
                </h2>
              </div>

              {data.trips.length === 0 ? (
                <div className="py-8 px-5 text-center text-sm text-slate-500">
                  Không phát sinh cuốc lẻ trong ca kinh doanh này.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-extrabold text-slate-700">
                        <th className="py-3 px-4 text-center w-14">STT</th>
                        <th className="py-3 px-4 whitespace-nowrap">Thời gian (Đón -&gt; Trả)</th>
                        <th className="py-3 px-4">Lộ trình</th>
                        <th className="py-3 px-4 text-center whitespace-nowrap">KM</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Thực thu</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                      {data.trips.map((tp, idx) => {
                        const reverseStt = data.trips.length - idx;
                        const tpTypeUpper = (tp.tpType || '').trim().toUpperCase();
                        const showTypeBadge = Boolean(
                          tpTypeUpper && tpTypeUpper !== 'CUỐC LẺ' && tpTypeUpper !== 'CUOC LE'
                        );
                        return (
                          <tr key={tp.id || idx} className="hover:bg-emerald-50/25 transition-colors">
                            <td className="py-3.5 px-4 text-center font-semibold text-slate-600 font-mono">
                              {reverseStt}
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap font-mono text-xs leading-5">
                              <div className="text-emerald-700 font-bold">
                                ↑ {formatDateTimeVNFromIso(tp.tpTimeStart)}
                              </div>
                              <div className="text-rose-600 font-semibold">
                                ↓ {formatDateTimeVNFromIso(tp.tpTimeEnd)}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 max-w-[360px] leading-5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-slate-900 font-bold">Đón:</span>
                                <span
                                  className="text-slate-800 truncate max-w-[290px]"
                                  title={tp.tpPickUp || ''}
                                >
                                  {tp.tpPickUp || '—'}
                                </span>
                                {showTypeBadge && (
                                  <span
                                    className={`inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-extrabold uppercase border ${
                                      tpTypeUpper.includes('XANH') || tpTypeUpper.includes('GSM')
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                        : tpTypeUpper.includes('VNPAY')
                                        ? 'bg-purple-50 text-purple-800 border-purple-200'
                                        : 'bg-blue-50 text-blue-800 border-blue-200'
                                    }`}
                                  >
                                    {tp.tpType}
                                  </span>
                                )}
                              </div>
                              <div className="text-slate-500 flex items-center gap-1.5">
                                <span className="font-bold text-slate-600">Trả:</span>
                                <span
                                  className="truncate max-w-[290px]"
                                  title={tp.tpDropOut || ''}
                                >
                                  {tp.tpDropOut || '—'}
                                </span>
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-center text-slate-700 font-mono tabular-nums whitespace-nowrap">
                              {formatDistanceVN(tp.tpDistance)}
                            </td>
                            <td className="py-3.5 px-4 text-right font-black text-slate-900 font-mono tabular-nums whitespace-nowrap">
                              {formatNumberVN(tp.tpPrice)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="bg-[#EDFAF1] border-t border-emerald-100 py-3 px-5 text-center">
                <span className="text-sm sm:text-base font-black text-[#067D2C] tracking-wide font-mono">
                  TỔNG TIỀN CUỐC LẺ: {formatNumberVN(data.totalTripPrice)}
                </span>
              </div>
            </div>

            {/* 5. TỔNG KẾT CA LÀM & QUÉT MÃ NỘP TIỀN */}
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200/80 overflow-hidden">
              <div className="grid grid-cols-1 md:grid-cols-12">
                {/* Left: Tổng kết ca làm */}
                <div className="md:col-span-7 p-5 sm:p-7 flex flex-col justify-between gap-5 md:border-r md:border-slate-100">
                  <div className="space-y-3">
                    <h2 className="text-lg sm:text-xl font-black italic tracking-wide text-slate-900 uppercase">
                      TỔNG KẾT CA LÀM
                    </h2>

                    <div className="space-y-2 text-sm">
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-slate-700 font-medium">Tổng doanh thu HĐ:</span>
                        <span className="font-extrabold text-slate-900 font-mono tabular-nums">
                          {formatNumberVN(data.totalContractPrice)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-slate-700 font-medium">Tổng doanh thu Cuốc lẻ:</span>
                        <span className="font-extrabold text-slate-900 font-mono tabular-nums">
                          {formatNumberVN(data.totalTripPrice)}
                        </span>
                      </div>

                      <div className="border-t border-dashed border-slate-300 my-2.5" />

                      {Number(data.walletGSM || 0) !== 0 && (
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-rose-600 font-medium">
                            Về ví GSM + Tip / VNPAY (-):
                          </span>
                          <span className="font-extrabold text-rose-600 font-mono tabular-nums">
                            {formatNumberVN(data.walletGSM)}
                          </span>
                        </div>
                      )}

                      {giamGiaKhuyenMaiGsmNt !== 0 && (
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-rose-600 font-medium">
                            Giảm giá/Khuyến mãi GSM/NT (-):
                          </span>
                          <span className="font-extrabold text-rose-600 font-mono tabular-nums">
                            {formatNumberVN(giamGiaKhuyenMaiGsmNt)}
                          </span>
                        </div>
                      )}

                      {Number(data.pre_postpaid || 0) !== 0 && (
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-rose-600 font-medium">
                            Trả trước / Trả sau (-):
                          </span>
                          <span className="font-extrabold text-rose-600 font-mono tabular-nums">
                            {formatNumberVN(data.pre_postpaid)}
                          </span>
                        </div>
                      )}

                      {Number(data.discountOther || 0) !== 0 && (
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-rose-600 font-medium">Trừ khác (-):</span>
                          <span className="font-extrabold text-rose-600 font-mono tabular-nums">
                            {formatNumberVN(data.discountOther)}
                          </span>
                        </div>
                      )}

                      {Number(data.arrearsOther || 0) !== 0 && (
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-emerald-700 font-medium">Truy thu khác (+):</span>
                          <span className="font-extrabold text-emerald-700 font-mono tabular-nums">
                            +{formatNumberVN(data.arrearsOther)}
                          </span>
                        </div>
                      )}

                      {Number(data.gasmoney || 0) !== 0 && (
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-slate-600 font-medium">Hỗ trợ xăng/điện:</span>
                          <span className="font-bold text-slate-800 font-mono tabular-nums">
                            {formatNumberVN(data.gasmoney)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Highlight Box: SỐ TIỀN THỰC NỘP */}
                  <div
                    className={`rounded-2xl px-5 py-4 border shadow-sm flex items-center justify-between gap-3 ${
                      isNegativeTotal
                        ? 'bg-gradient-to-br from-rose-50 to-rose-100/80 border-rose-200'
                        : 'bg-gradient-to-br from-[#E3F2FD] to-[#D6ECFF] border-sky-200/90'
                    }`}
                  >
                    <div className="space-y-1">
                      <div
                        className={`text-xs font-extrabold uppercase tracking-wider ${
                          isNegativeTotal ? 'text-rose-700' : 'text-[#3B6EA5]'
                        }`}
                      >
                        SỐ TIỀN THỰC NỘP
                      </div>
                      <div
                        className={`text-3xl sm:text-4xl font-black font-mono tabular-nums tracking-tight ${
                          isNegativeTotal ? 'text-rose-700' : 'text-[#1E40AF]'
                        }`}
                      >
                        {formatNumberVN(totalPrice)}
                      </div>
                      <div className="text-xs font-extrabold uppercase tracking-wide text-rose-700 pt-1">
                        DOANH THU NGÀY: {formatNumberVN(data.revenueByDate)}
                      </div>
                    </div>

                    <div
                      className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                        isNegativeTotal
                          ? 'bg-rose-200/70 text-rose-700'
                          : 'bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      <Banknote size={28} />
                    </div>
                  </div>
                </div>

                {/* Right: Quét mã nộp tiền VietQR */}
                <div className="md:col-span-5 p-5 sm:p-7 bg-slate-50/50 flex flex-col items-center justify-center gap-3">
                  <div className="text-xs font-extrabold uppercase tracking-widest text-slate-400">
                    QUÉT MÃ NỘP TIỀN
                  </div>

                  {data.qrUrl && totalPrice > 0 && !qrImgError ? (
                    <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-3 w-full max-w-[290px] flex flex-col items-center">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={data.qrUrl}
                        alt={`VietQR nộp tiền ${data.userId}`}
                        onError={() => setQrImgError(true)}
                        className="w-full h-auto rounded-lg object-contain"
                      />
                    </div>
                  ) : (
                    <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-6 w-full max-w-[290px] text-center space-y-2">
                      <QrCode size={36} className="text-slate-300 mx-auto" />
                      <div className="text-xs font-bold text-slate-600">
                        {totalPrice <= 0
                          ? 'Không phát sinh số tiền cần nộp ca'
                          : 'Chưa có thông tin mã VietQR'}
                      </div>
                      {data.qrContext && (
                        <div className="text-[11px] font-mono text-slate-400 break-words">
                          {data.qrContext}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function PhieuCheckerV2Page() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#f4f7f6] flex items-center justify-center p-6">
          <div className="flex items-center gap-2.5 text-sm font-bold text-slate-600">
            <Loader2 size={22} className="animate-spin text-indigo-600" />
            <span>Đang tải Phiếu Checker (v2)...</span>
          </div>
        </div>
      }
    >
      <PhieuCheckerV2Content />
    </Suspense>
  );
}
