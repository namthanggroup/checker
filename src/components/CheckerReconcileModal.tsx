'use client';

import React, { useState, useEffect } from 'react';
import {
  Zap,
  X,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShieldCheck,
  Info,
  FileText,
} from 'lucide-react';
import { formatCurrencyVN } from './ViewChecker';
import { CheckerTabType } from '@/types/checker';

interface CheckerReconcileModalProps {
  isOpen: boolean;
  onClose: () => void;
  onReconcileSuccess: () => void;
  ngayDoiSoat?: string;
  activeTab?: CheckerTabType;
}

export default function CheckerReconcileModal({
  isOpen,
  onClose,
  onReconcileSuccess,
  ngayDoiSoat = '',
  activeTab,
}: CheckerReconcileModalProps) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [resultStats, setResultStats] = useState<any | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setResultStats(null);
      setErrorMessage(null);
    }
  }, [isOpen, ngayDoiSoat]);

  if (!isOpen) return null;

  const isHopDong = activeTab === 'hop-dong-tour';
  const isXanhSm = activeTab === 'cuoc-xe-xanh-sm';
  const isVnpay = activeTab === 'cuoc-xe-vnpay';
  const isAppKh = activeTab === 'cuoc-xe-app';

  // Modal Title & Subtitle according to active tab
  let modalTitle = 'Chạy Đối Soát & So Sánh Kilomet Cuốc Xe';
  let modalSubtitle = 'Tự động so khớp Hợp đồng/Tour, cuốc App, VNPAY, Xanh SM và tính doanh thu chuẩn';
  let runButtonText = 'Bắt Đầu Đối Soát & So Sánh KM';
  let runningText = 'Đang tính toán & so sánh...';

  if (isHopDong) {
    modalTitle = 'Dò Cuốc Hợp Đồng / Tour & Tính Truy Thu';
    modalSubtitle = 'Tự động dò cuốc theo số tài & thời gian, tính cước vượt KM, giờ chờ và doanh thu thực tế';
    runButtonText = 'Bắt Đầu Dò Hợp Đồng & Tính Truy Thu';
    runningText = 'Đang dò cuốc hợp đồng...';
  } else if (isXanhSm) {
    modalTitle = 'Đối Soát & So Sánh Kilomet Xanh SM';
    modalSubtitle = 'So khớp cuốc Xanh SM với đồng hồ thô theo quy chuẩn sai lệch KM, tự động hủy gán tay';
    runButtonText = 'Bắt Đầu Đối Soát Xanh SM';
    runningText = 'Đang đối soát Xanh SM...';
  } else if (isVnpay) {
    modalTitle = 'Đối Soát & So Sánh Kilomet VNPAY';
    modalSubtitle = 'So khớp cuốc VNPAY với đồng hồ thô theo quy chuẩn sai lệch KM, tự động hủy gán tay';
    runButtonText = 'Bắt Đầu Đối Soát VNPAY';
    runningText = 'Đang đối soát VNPAY...';
  } else if (isAppKh) {
    modalTitle = 'Đối Soát & So Sánh Kilomet App Khách Hàng';
    modalSubtitle = 'So khớp cuốc App với đồng hồ thô theo quy chuẩn sai lệch KM, tự động hủy gán tay';
    runButtonText = 'Bắt Đầu Đối Soát App Khách Hàng';
    runningText = 'Đang đối soát App Khách Hàng...';
  }

  const handleRunReconcile = async () => {
    setIsProcessing(true);
    setErrorMessage(null);
    setResultStats(null);

    try {
      const res = await fetch('/api/checker/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ngayDoiSoat }),
      });
      const json = await res.json();

      if (json.success) {
        setResultStats(json.stats);
        onReconcileSuccess();
      } else {
        setErrorMessage(json.error || 'Lỗi khi chạy thuật toán đối soát');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Không thể kết nối đến máy chủ');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-900/60 backdrop-blur-xs select-none animate-in fade-in duration-200">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-500/20 text-amber-700 flex items-center justify-center">
              {isHopDong ? <FileText size={18} /> : <Zap size={18} />}
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 font-heading">
                {modalTitle}
              </h2>
              <p className="text-[11px] text-slate-500">
                {modalSubtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 flex-1 overflow-y-auto space-y-4 text-xs">
          {/* Shift info badge */}
          {ngayDoiSoat && (
            <div className="px-3.5 py-2 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between text-emerald-900">
              <span className="font-semibold text-[11px]">
                Ca kinh doanh đang chọn: <strong className="text-emerald-950 font-bold">{ngayDoiSoat}</strong>
              </span>
              <span className="text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded font-mono font-medium">
                05:00 ({ngayDoiSoat}) &rarr; 05:00 T+1
              </span>
            </div>
          )}

          {/* 1. NẾU LÀ TAB HỢP ĐỒNG / TOUR: HIỂN THỊ CHUẨN NGHIỆP VỤ HỢP ĐỒNG (HOÀN TOÀN KHÔNG CÓ NGƯỠNG LỆCH KM) */}
          {isHopDong ? (
            <div className="p-3.5 bg-blue-50/70 border border-blue-200/80 rounded-xl space-y-2.5 text-blue-950">
              <div className="flex items-center gap-1.5 font-bold text-blue-900 text-xs">
                <Info size={15} className="text-blue-700" />
                <span>Quy tắc đối soát & tính cước Hợp Đồng / Tour (Giá trọn gói):</span>
              </div>
              <ul className="space-y-1.5 pl-5 list-disc text-[11px] text-blue-900/90 leading-relaxed">
                <li>
                  <strong>Nguyên tắc dò cuốc:</strong> Dò cuốc đồng hồ tương ứng theo <strong>Số tài / Biển số xe</strong> và <strong>Thời gian bắt đầu</strong> lệch không quá 45 phút.
                </li>
                <li>
                  <strong>Cuốc đủ điều kiện (&ge; 20 km):</strong>
                  <div className="pl-3 pt-0.5 space-y-0.5 text-blue-950 font-medium">
                    <div>• Thu đủ 100% Giá Hợp Đồng đã đăng ký.</div>
                    <div>• <strong>Truy thu KM vượt:</strong> Phần KM thực tế vượt KM quy định tính thêm <strong>8.500 đ/km</strong> (xe 4-5 chỗ) hoặc <strong>10.500 đ/km</strong> (xe 7 chỗ).</div>
                    <div>• <strong>Truy thu Giờ chờ vượt:</strong> Mỗi tiếng vượt tính <strong>50.000 đ/giờ</strong> (theo mức 0-15p: 0đ, 16-35p: 25.000đ, 36-60p: 50.000đ).</div>
                  </div>
                </li>
                <li>
                  <strong>Cuốc không đủ 20 km (&lt; 20 km):</strong> Tự động đánh dấu <strong>"Hủy do không đủ 20km"</strong> và thu theo số tiền thực tế trên đồng hồ thô.
                </li>
                <li>
                  <strong>Lưu ý:</strong> Khi chạy đối soát, hệ thống sẽ <strong>tự động bỏ tất cả các gán tay cũ</strong> để dò mới 100% với dữ liệu cuốc đồng hồ thô hiện tại.
                </li>
              </ul>
            </div>
          ) : (
            /* 2. CÁC TAB APP (XANH SM, VNPAY, APP KH) HOẶC TAB TỔNG HỢP: HIỂN THỊ QUY CHUẨN SAI LỆCH KM */
            <>
              <div className="p-3.5 bg-blue-50/70 border border-blue-200/80 rounded-xl space-y-2 text-blue-950">
                <div className="flex items-center gap-1.5 font-bold text-blue-900">
                  <Info size={15} className="text-blue-700" />
                  <span>Quy tắc đối soát và thứ tự ưu tiên tính doanh thu:</span>
                </div>
                <ul className="space-y-1.5 pl-5 list-disc text-[11px] text-blue-900/90 leading-relaxed">
                  <li>
                    <strong>Ưu tiên 1 (Xanh SM & VNPAY):</strong> Do khách đã đặt trên app, nếu trùng Hợp đồng/Tour sẽ{' '}
                    <span className="text-blue-800 font-semibold underline">ưu tiên tính theo nguyên lý chênh lệch kilomet</span>:
                    <div className="pl-3 pt-0.5 space-y-0.5">
                      <div>✓ Độ lệch &le; Ngưỡng cho phép: <strong>Thu theo Giá App/Ví</strong>.</div>
                      <div>✗ Độ lệch &gt; Ngưỡng cho phép: <strong>Thu theo Giá Đồng Hồ</strong>.</div>
                    </div>
                  </li>
                  <li>
                    <strong>Ưu tiên 2 (Hợp đồng / Tour):</strong> Nếu cuốc đồng hồ trùng cả App Khách Hàng (Nam Thắng) và Hợp đồng/Tour thì{' '}
                    <span className="text-blue-800 font-semibold underline">ưu tiên tính theo Hợp đồng</span> (nếu KM &ge; 20km tính giá HĐ + truy thu, nếu &lt; 20km hủy HĐ).
                  </li>
                  <li>
                    <strong>Ưu tiên 3 (App Khách Hàng Nam Thắng):</strong> So sánh <code>|KM App - KM Đồng hồ|</code> (thu theo App nếu &le; ngưỡng, vượt ngưỡng thu Đồng hồ).
                  </li>
                  <li>
                    <strong>Cuốc xe thông thường:</strong> Thu theo Giá thô Đồng hồ.
                  </li>
                </ul>
                <div className="pt-1.5 border-t border-blue-200/60 text-[11px] text-amber-800 font-semibold flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                  <span>Lưu ý: Khi chạy đối soát, hệ thống sẽ tự động bỏ tất cả các gán tay và dò mới hoàn toàn với dữ liệu cuốc đồng hồ thô hiện tại.</span>
                </div>
              </div>

              {/* Quy chuẩn sai lệch Kilomet tự động */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-800 flex items-center gap-1.5 text-xs">
                    <ShieldCheck size={15} className="text-[#33691E]" />
                    <span>Ngưỡng sai lệch Kilomet cho phép (Quy chuẩn tự động):</span>
                  </label>
                  <span className="text-[10px] font-bold text-[#33691E] bg-[#8BC34A]/20 px-2.5 py-0.5 rounded-full">
                    Theo cự ly chuyến đi
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                  <div className="p-2 bg-white rounded-lg border border-slate-200 shadow-2xs">
                    <div className="text-[10px] text-slate-500 font-semibold">Cự ly &le; 5 km</div>
                    <div className="text-xs font-extrabold text-slate-800 pt-0.5">&le; 0.5 km</div>
                  </div>
                  <div className="p-2 bg-white rounded-lg border border-slate-200 shadow-2xs">
                    <div className="text-[10px] text-slate-500 font-semibold">Cự ly 5 – 20 km</div>
                    <div className="text-xs font-extrabold text-slate-800 pt-0.5">&le; 1.0 km</div>
                  </div>
                  <div className="p-2 bg-white rounded-lg border border-slate-200 shadow-2xs">
                    <div className="text-[10px] text-slate-500 font-semibold">Cự ly &ge; 20 km</div>
                    <div className="text-xs font-extrabold text-slate-800 pt-0.5">&le; 7% cự ly</div>
                  </div>
                </div>
                <p className="text-[10px] text-slate-500 italic pt-0.5">
                  * Tự động áp dụng theo chính sách công ty. Chênh lệch trong ngưỡng thu theo Giá App/Ví, vượt ngưỡng thu theo Giá Đồng hồ.
                </p>
              </div>
            </>
          )}

          {/* Results Summary Box if already run */}
          {resultStats && (
            <div className="p-4 bg-emerald-50/70 border border-emerald-300 rounded-xl space-y-3">
              <div className="flex items-center gap-2 font-bold text-emerald-950 text-xs">
                <CheckCircle2 size={16} className="text-emerald-600" />
                <span>
                  {isHopDong ? 'Dò cuốc hoàn tất! Kết quả đối soát Hợp đồng / Tour:' : 'Đối soát hoàn tất! Kết quả phân loại cuốc xe:'}
                </span>
              </div>

              {isHopDong ? (
                /* THỐNG KÊ RIÊNG CHO TAB HỢP ĐỒNG / TOUR */
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="p-2 bg-white rounded-lg border border-slate-200">
                    <div className="text-slate-400 font-semibold uppercase text-[9px]">Tổng hợp đồng</div>
                    <div className="font-extrabold text-sm text-slate-900">
                      {(resultStats.tongHopDong || 0).toLocaleString()}
                    </div>
                  </div>

                  <div className="p-2 bg-white rounded-lg border border-emerald-200">
                    <div className="text-emerald-700 font-semibold uppercase text-[9px]">Hợp lệ (&ge; 20km)</div>
                    <div className="font-extrabold text-sm text-emerald-700">
                      {(resultStats.soHopDongHopLe || resultStats.soCuocGiaHopDong || 0).toLocaleString()}
                    </div>
                  </div>

                  <div className="p-2 bg-white rounded-lg border border-amber-200">
                    <div className="text-amber-700 font-semibold uppercase text-[9px]">Hủy (&lt; 20km)</div>
                    <div className="font-extrabold text-sm text-amber-700">
                      {(resultStats.soHopDongHuy || 0).toLocaleString()}
                    </div>
                  </div>

                  <div className="p-2 bg-white rounded-lg border border-rose-200">
                    <div className="text-rose-700 font-semibold uppercase text-[9px]">Chưa dò được</div>
                    <div className="font-extrabold text-sm text-rose-700">
                      {(resultStats.soHopDongChuaDo || 0).toLocaleString()}
                    </div>
                  </div>
                </div>
              ) : (
                /* THỐNG KÊ TỔNG HỢP CÁC NGUỒN APP & ĐỒNG HỒ */
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="p-2 bg-white rounded-lg border border-emerald-200">
                    <div className="text-slate-400 font-semibold uppercase text-[9px]">Tổng cuốc xử lý</div>
                    <div className="font-extrabold text-sm text-slate-900">
                      {(resultStats.tongCuocDoiSoat || 0).toLocaleString()} cuốc
                    </div>
                  </div>

                  <div className="p-2 bg-white rounded-lg border border-emerald-200">
                    <div className="text-emerald-700 font-semibold uppercase text-[9px]">Áp Giá App (Trong ngưỡng)</div>
                    <div className="font-extrabold text-sm text-emerald-700">
                      {(resultStats.soCuocGiaApp || 0).toLocaleString()} cuốc
                    </div>
                  </div>

                  <div className="p-2 bg-white rounded-lg border border-blue-200">
                    <div className="text-blue-700 font-semibold uppercase text-[9px]">Áp Giá Hợp Đồng / Tour</div>
                    <div className="font-extrabold text-sm text-blue-700">
                      {(resultStats.soCuocGiaHopDong || 0).toLocaleString()} cuốc
                    </div>
                  </div>

                  <div className="p-2 bg-white rounded-lg border border-amber-200">
                    <div className="text-amber-800 font-semibold uppercase text-[9px]">Áp Giá Đồng Hồ (Vượt ngưỡng)</div>
                    <div className="font-extrabold text-sm text-amber-800">
                      {(resultStats.soCuocVuotNguong || 0).toLocaleString()} cuốc
                    </div>
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-emerald-200 flex items-center justify-between text-xs font-bold text-slate-800">
                <span>Doanh thu Thực thu sau đối soát:</span>
                <span className="text-emerald-800 text-sm">
                  {formatCurrencyVN(resultStats.tongThucThu || 0)}
                </span>
              </div>
            </div>
          )}

          {/* Error Message */}
          {errorMessage && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg flex items-center gap-2 text-xs">
              <AlertCircle size={16} className="text-rose-600 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-100 transition cursor-pointer"
          >
            {resultStats ? 'Xem Bảng Kết Quả' : 'Hủy bỏ'}
          </button>

          <button
            type="button"
            onClick={handleRunReconcile}
            disabled={isProcessing}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#8BC34A] text-slate-950 font-bold hover:bg-[#7CB342] shadow-xs transition cursor-pointer disabled:opacity-50"
          >
            {isProcessing ? (
              <>
                <Loader2 size={14} className="animate-spin" />
                <span>{runningText}</span>
              </>
            ) : (
              <>
                {isHopDong ? <FileText size={14} /> : <Zap size={14} />}
                <span>{runButtonText}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
