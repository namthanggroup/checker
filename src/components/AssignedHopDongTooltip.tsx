'use client';

import React from 'react';
import { Clock, MapPin, ArrowRight, FileText, DollarSign, Calendar, Navigation } from 'lucide-react';

export interface AssignedHopDongInfo {
  maHopDong?: string | null;
  thoiGianBatDau?: string | null;
  thoiGianKetThuc?: string | null;
  kmQuyDinh?: number | null;
  gioChoQuyDinh?: number | null;
  chieuDi?: string | null;
  loaiHopDong?: string | null;
  giaHopDong?: number | null;
  diemDon?: string | null;
  diemTra?: string | null;
  soCho?: string | null;
  khachDoiTuong?: string | null;
}

interface Props {
  data: AssignedHopDongInfo | null;
  position: { top: number; left: number } | null;
}

import { formatDateTimeWithSecondsVN as formatDateTimeVN } from '@/lib/dateTimeUtils';

export default function AssignedHopDongTooltip({ data, position }: Props) {
  if (!data || !position) return null;

  return (
    <div
      style={{
        position: 'fixed',
        top: `${position.top}px`,
        left: `${position.left}px`,
        zIndex: 99999,
      }}
      className="w-80 bg-slate-900/95 text-white backdrop-blur-md rounded-xl shadow-2xl border border-slate-700 p-3 text-xs pointer-events-none animate-in fade-in zoom-in-95 duration-150 select-none"
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-700/80">
        <div className="flex items-center gap-1.5 font-bold text-amber-300 min-w-0">
          <FileText size={14} className="shrink-0 text-amber-400" />
          <span className="font-mono text-[11px] truncate font-bold">
            {data.maHopDong || 'Hợp đồng'}
          </span>
        </div>
        <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-400/20 text-amber-300 border border-amber-400/40 font-semibold shrink-0">
          {data.loaiHopDong || 'Hợp đồng thường'}
        </span>
      </div>

      {/* 4 THÔNG TIN CƠ BẢN THEO ĐÚNG YÊU CẦU CỦA USER */}
      <div className="space-y-1.5 text-[11px]">
        {/* 1. Giờ đăng ký */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400 flex items-center gap-1.5 shrink-0">
            <Clock size={12} className="text-sky-400" />
            <span>Giờ đăng ký:</span>
          </span>
          <strong className="text-sky-200 font-mono text-right">
            {formatDateTimeVN(data.thoiGianBatDau)}
          </strong>
        </div>

        {/* 2. KM đăng ký */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400 flex items-center gap-1.5 shrink-0">
            <MapPin size={12} className="text-emerald-400" />
            <span>KM đăng ký:</span>
          </span>
          <strong className="text-emerald-300 font-mono text-right">
            {data.kmQuyDinh != null && Number(data.kmQuyDinh) > 0
              ? `${Number(data.kmQuyDinh).toLocaleString('vi-VN')} km`
              : '—'}
          </strong>
        </div>

        {/* 3. Số chiều */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400 flex items-center gap-1.5 shrink-0">
            <ArrowRight size={12} className="text-amber-400" />
            <span>Số chiều:</span>
          </span>
          <strong className="text-amber-200 text-right">
            {data.chieuDi || '1 chiều'}
          </strong>
        </div>

        {/* 4. Loại hợp đồng */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400 flex items-center gap-1.5 shrink-0">
            <FileText size={12} className="text-purple-400" />
            <span>Loại hợp đồng:</span>
          </span>
          <strong className="text-purple-200 text-right">
            {data.loaiHopDong || 'Hợp đồng thường'}
          </strong>
        </div>

        {/* Thông tin mở rộng hữu ích: Điểm đón → Điểm trả */}
        {(data.diemDon || data.diemTra) && (
          <div className="pt-2 mt-1.5 border-t border-slate-800 text-[10.5px] text-slate-300 space-y-0.5">
            {data.diemDon && (
              <div className="flex items-start gap-1 truncate" title={data.diemDon}>
                <span className="text-slate-400 font-bold shrink-0">Đón:</span>
                <span className="truncate">{data.diemDon}</span>
              </div>
            )}
            {data.diemTra && (
              <div className="flex items-start gap-1 truncate" title={data.diemTra}>
                <span className="text-slate-400 font-bold shrink-0">Trả:</span>
                <span className="truncate">{data.diemTra}</span>
              </div>
            )}
          </div>
        )}

        {/* Giá HĐ & Đối tượng */}
        <div className="pt-1.5 mt-1 border-t border-slate-800/80 flex items-center justify-between text-[10.5px]">
          <span className="text-slate-400">Giá HĐ quy định:</span>
          <span className="text-emerald-400 font-extrabold font-mono">
            {data.giaHopDong != null ? `${Number(data.giaHopDong).toLocaleString('vi-VN')} đ` : '—'}
          </span>
        </div>

        {data.khachDoiTuong && (
          <div className="text-[10px] text-rose-300 bg-rose-950/50 border border-rose-800/60 rounded px-1.5 py-0.5 mt-1 truncate" title={data.khachDoiTuong}>
            Khách: {data.khachDoiTuong}
          </div>
        )}
      </div>
    </div>
  );
}
