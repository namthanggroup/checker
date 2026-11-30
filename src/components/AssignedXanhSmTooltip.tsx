'use client';

import React, { useState } from 'react';
import { Clock, MapPin, Zap, Copy, Check, CreditCard, Navigation } from 'lucide-react';
import { formatDateTimeWithSecondsVN as formatDateTimeVN } from '@/lib/dateTimeUtils';

export interface AssignedXanhSmInfo {
  idXanhSm?: number | null;
  orderId?: string | null;
  orderTime?: string | null;
  totalFee?: number | null;
  totalPay?: number | null;
  distance?: number | null;
  paymentMethod?: string | null;
  pickUpAddress?: string | null;
  dropOffAddress?: string | null;
  status?: string | null;
  discount?: number | null;
  tipAmount?: number | null;
}

interface Props {
  data: AssignedXanhSmInfo | null;
  position: { top: number; left: number } | null;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

function formatPaymentMethod(method?: string | null): string {
  if (!method) return '—';
  const m = method.trim().toLowerCase();
  if (m === 'cash' || m.includes('tiền mặt') || m.includes('tien mat')) return 'Tiền mặt (Cash)';
  if (m === 'card' || m.includes('thẻ')) return 'Thẻ (Card)';
  if (m === 'ewallet' || m.includes('ví') || m.includes('momo') || m.includes('zalopay') || m.includes('vnpay')) {
    return `Ví điện tử (${method})`;
  }
  return method;
}

export default function AssignedXanhSmTooltip({
  data,
  position,
  onMouseEnter,
  onMouseLeave,
}: Props) {
  const [copied, setCopied] = useState(false);

  if (!data || !position) return null;

  const displayOrderId = data.orderId || (data.idXanhSm ? `#${data.idXanhSm}` : '—');
  const fee = data.totalFee != null ? Number(data.totalFee) : (data.totalPay != null ? Number(data.totalPay) : null);
  const pay = data.totalPay != null ? Number(data.totalPay) : fee;

  const handleCopyId = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const textToCopy = data.orderId || String(data.idXanhSm || '');
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = textToCopy;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        top: `${position.top}px`,
        left: `${position.left}px`,
        zIndex: 99999,
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="w-[340px] bg-slate-900/98 text-white backdrop-blur-md rounded-xl shadow-2xl border border-teal-500/40 p-3 text-xs pointer-events-auto animate-in fade-in zoom-in-95 duration-150 select-text"
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-700/80 gap-2">
        <div className="flex items-center gap-1.5 font-bold text-teal-300 min-w-0">
          <Zap size={14} className="shrink-0 text-teal-400" />
          <span className="text-[11px] uppercase tracking-wider font-extrabold text-teal-300">
            Thông tin cuốc Xanh SM
          </span>
        </div>
        {data.idXanhSm && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 font-mono shrink-0">
            ID #{data.idXanhSm}
          </span>
        )}
      </div>

      {/* Box hiển thị Mã cuốc Xanh SM (Copy được) */}
      <div className="mb-2.5 bg-slate-950/90 border border-teal-500/30 rounded-lg p-2 flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-[9.5px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">
            Mã cuốc Xanh SM (Order ID)
          </div>
          <div className="font-mono text-[11.5px] font-extrabold text-emerald-300 break-all select-all leading-tight">
            {displayOrderId}
          </div>
        </div>
        <button
          type="button"
          onClick={handleCopyId}
          className={`px-2.5 py-1.5 rounded-md text-[10.5px] font-bold flex items-center gap-1 shrink-0 transition cursor-pointer border ${
            copied
              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
              : 'bg-teal-500/20 hover:bg-teal-500/35 text-teal-200 border-teal-400/40'
          }`}
          title="Bấm để sao chép mã cuốc Xanh SM"
        >
          {copied ? (
            <>
              <Check size={12} className="text-emerald-400" />
              <span>Đã copy!</span>
            </>
          ) : (
            <>
              <Copy size={12} className="text-teal-300" />
              <span>Copy ID</span>
            </>
          )}
        </button>
      </div>

      {/* Thông tin Thời gian & Giá cước */}
      <div className="space-y-1.5 text-[11px]">
        {/* 1. Thời gian cuốc */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400 flex items-center gap-1.5 shrink-0">
            <Clock size={12} className="text-sky-400" />
            <span>Thời gian đặt/cuốc:</span>
          </span>
          <strong className="text-sky-200 font-mono text-right">
            {formatDateTimeVN(data.orderTime)}
          </strong>
        </div>

        {/* 2. Giá cước Xanh SM */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400 flex items-center gap-1.5 shrink-0">
            <CreditCard size={12} className="text-emerald-400" />
            <span>Giá cước Xanh SM:</span>
          </span>
          <strong className="text-emerald-300 font-mono text-[12px] font-extrabold text-right">
            {fee != null ? `${fee.toLocaleString('vi-VN')} đ` : '—'}
          </strong>
        </div>

        {/* Nếu Tiền thanh toán khác Tổng cước */}
        {pay != null && fee != null && pay !== fee && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400 flex items-center gap-1.5 shrink-0 pl-4">
              <span>Thực trả / Về ví:</span>
            </span>
            <strong className="text-amber-300 font-mono text-right">
              {pay.toLocaleString('vi-VN')} đ
            </strong>
          </div>
        )}

        {/* 3. Quãng đường App */}
        {data.distance != null && Number(data.distance) > 0 && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400 flex items-center gap-1.5 shrink-0">
              <Navigation size={12} className="text-amber-400" />
              <span>Cự ly Xanh SM:</span>
            </span>
            <strong className="text-amber-200 font-mono text-right">
              {Number(data.distance).toLocaleString('vi-VN', {
                minimumFractionDigits: 0,
                maximumFractionDigits: 2,
              })}{' '}
              km
            </strong>
          </div>
        )}

        {/* 4. Hình thức thanh toán */}
        {data.paymentMethod && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400 flex items-center gap-1.5 shrink-0">
              <MapPin size={12} className="text-purple-400" />
              <span>Thanh toán:</span>
            </span>
            <strong className="text-purple-200 text-right">
              {formatPaymentMethod(data.paymentMethod)}
            </strong>
          </div>
        )}

        {/* Điểm đón → Điểm trả */}
        {(data.pickUpAddress || data.dropOffAddress) && (
          <div className="pt-2 mt-1.5 border-t border-slate-800 text-[10.5px] text-slate-300 space-y-0.5">
            {data.pickUpAddress && (
              <div className="flex items-start gap-1 truncate" title={data.pickUpAddress}>
                <span className="text-teal-400 font-bold shrink-0">Đón:</span>
                <span className="truncate">{data.pickUpAddress}</span>
              </div>
            )}
            {data.dropOffAddress && (
              <div className="flex items-start gap-1 truncate" title={data.dropOffAddress}>
                <span className="text-amber-400 font-bold shrink-0">Trả:</span>
                <span className="truncate">{data.dropOffAddress}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

