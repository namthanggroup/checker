'use client';

import React from 'react';
import {
  Clock,
  PlayCircle,
  ArrowUpRight,
  ArrowDownRight,
  Layers,
  Zap,
  Activity,
  CheckCircle2
} from 'lucide-react';

interface StatsCardsProps {
  total: number;
  dangChay: number;
  daKetThuc: number;
  tongLenCa?: number;
  tongXuongCa?: number;
  totalFiltered: number;
  onFilterPhanLoai?: (phanLoai: 'ALL' | 'LEN_CA' | 'XUONG_CA') => void;
  activePhanLoai?: 'ALL' | 'LEN_CA' | 'XUONG_CA';
  onFilterStatus?: (status: string) => void;
  activeStatusFilter?: string;
}

export default function StatsCards({
  total = 0,
  dangChay = 0,
  daKetThuc = 0,
  tongLenCa = 0,
  tongXuongCa = 0,
  totalFiltered = 0,
  onFilterPhanLoai,
  activePhanLoai = 'ALL',
  onFilterStatus,
  activeStatusFilter = 'ALL',
}: StatsCardsProps) {
  const isAllActive = activePhanLoai === 'ALL' && activeStatusFilter === 'ALL';
  const isLenCaActive = activePhanLoai === 'LEN_CA';
  const isXuongCaActive = activePhanLoai === 'XUONG_CA';
  const isDangChayActive = activeStatusFilter === 'DANG_CHAY' && activePhanLoai === 'ALL';

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
      {/* 1. TỔNG SỐ CA XE */}
      <div
        onClick={() => {
          if (onFilterPhanLoai) onFilterPhanLoai('ALL');
          if (onFilterStatus) onFilterStatus('ALL');
        }}
        className={`rounded-xl border bg-white p-4 shadow-xs hover:shadow-md transition-all cursor-pointer ${
          isAllActive
            ? 'border-2 border-slate-900 ring-4 ring-slate-900/10'
            : 'border-slate-200 hover:border-[#8BC34A]'
        }`}
        title="Bấm để xem tất cả ca xe"
      >
        <div className="flex items-center justify-between text-xs font-bold text-slate-700 uppercase tracking-wider font-heading">
          <span>TỔNG SỐ CA XE</span>
          <div className="p-2 rounded-xl bg-slate-100 text-slate-800 border border-slate-200">
            <Clock size={16} />
          </div>
        </div>
        <div className="mt-2 text-2xl sm:text-3xl font-black text-slate-950 font-heading tracking-tight">
          {total.toLocaleString('vi-VN')}
        </div>
        <div className="mt-1 text-[11px] text-slate-500 font-medium flex items-center justify-between">
          <span>Khớp bộ lọc: <b>{totalFiltered.toLocaleString('vi-VN')}</b> ca</span>
          {isAllActive && (
            <span className="text-[10px] font-bold text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded">
              Đang chọn
            </span>
          )}
        </div>
      </div>

      {/* 2. SỰ KIỆN LÊN CA (Matching AppTinhLuong emerald card) */}
      <div
        onClick={() => {
          if (onFilterPhanLoai) onFilterPhanLoai('LEN_CA');
        }}
        className={`rounded-xl border-2 p-4 shadow-xs hover:shadow-md transition-all cursor-pointer ${
          isLenCaActive
            ? 'border-emerald-600 bg-emerald-100/70 ring-4 ring-emerald-500/20'
            : 'border-emerald-500 bg-emerald-50/70 hover:bg-emerald-50'
        }`}
        title="Bấm để lọc danh sách xe LÊN CA (lý do xuống ca trống)"
      >
        <div className="flex items-center justify-between text-xs font-bold text-emerald-950 uppercase tracking-wider font-heading">
          <span>SỰ KIỆN LÊN CA</span>
          <div className="p-2 rounded-xl bg-emerald-200/60 text-emerald-900 border border-emerald-300">
            <ArrowUpRight size={16} />
          </div>
        </div>
        <div className="mt-2 text-2xl sm:text-3xl font-black text-emerald-950 font-heading tracking-tight">
          {tongLenCa.toLocaleString('vi-VN')}
        </div>
        <div className="mt-1 text-[11px] text-emerald-800 font-semibold flex items-center justify-between">
          <span>▲ Nhận ca (chưa xuống ca)</span>
          <span className="rounded-full bg-emerald-200 text-emerald-950 px-2 py-0.5 text-[10px] font-extrabold">
            {total > 0 ? `${Math.round((tongLenCa / total) * 100)}%` : '0%'}
          </span>
        </div>
      </div>

      {/* 3. SỰ KIỆN XUỐNG CA (Matching AppTinhLuong amber card) */}
      <div
        onClick={() => {
          if (onFilterPhanLoai) onFilterPhanLoai('XUONG_CA');
        }}
        className={`rounded-xl border-2 p-4 shadow-xs hover:shadow-md transition-all cursor-pointer ${
          isXuongCaActive
            ? 'border-amber-600 bg-amber-100/70 ring-4 ring-amber-500/20'
            : 'border-amber-500 bg-amber-50/70 hover:bg-amber-50'
        }`}
        title="Bấm để lọc danh sách xe XUỐNG CA (lý do xuống ca có dữ liệu)"
      >
        <div className="flex items-center justify-between text-xs font-bold text-amber-950 uppercase tracking-wider font-heading">
          <span>SỰ KIỆN XUỐNG CA</span>
          <div className="p-2 rounded-xl bg-amber-200/60 text-amber-900 border border-amber-300">
            <ArrowDownRight size={16} />
          </div>
        </div>
        <div className="mt-2 text-2xl sm:text-3xl font-black text-amber-950 font-heading tracking-tight">
          {tongXuongCa.toLocaleString('vi-VN')}
        </div>
        <div className="mt-1 text-[11px] text-amber-900 font-semibold flex items-center justify-between">
          <span>▼ Đã kết thúc & bàn giao xe</span>
          <span className="rounded-full bg-amber-200 text-amber-950 px-2 py-0.5 text-[10px] font-extrabold">
            {total > 0 ? `${Math.round((tongXuongCa / total) * 100)}%` : '0%'}
          </span>
        </div>
      </div>

      {/* 4. XE ĐANG VẬN HÀNH (Matching AppTinhLuong green card) */}
      <div
        onClick={() => {
          if (onFilterPhanLoai) onFilterPhanLoai('ALL');
          if (onFilterStatus) onFilterStatus('DANG_CHAY');
        }}
        className={`rounded-xl border-2 p-4 shadow-xs hover:shadow-md transition-all cursor-pointer ${
          isDangChayActive
            ? 'border-green-600 bg-green-100/70 ring-4 ring-green-500/20'
            : 'border-green-500 bg-green-50/80 hover:bg-green-50'
        }`}
        title="Bấm để lọc các ca xe ĐANG CHẠY trực tiếp"
      >
        <div className="flex items-center justify-between text-xs font-bold text-green-950 uppercase tracking-wider font-heading">
          <span>XE ĐANG CHẠY</span>
          <div className="p-2 rounded-xl bg-green-200/60 text-green-900 border border-green-300">
            <PlayCircle size={16} />
          </div>
        </div>
        <div className="mt-2 text-2xl sm:text-3xl font-black text-green-950 font-heading tracking-tight flex items-center gap-2">
          {dangChay.toLocaleString('vi-VN')}
          <span className="relative flex h-3 w-3">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
          </span>
        </div>
        <div className="mt-1 text-[11px] text-green-900 font-semibold flex items-center justify-between">
          <span>● Đang lưu thông trên tuyến</span>
          <span className="rounded-full bg-green-200 text-green-950 px-2 py-0.5 text-[10px] font-extrabold">
            Trực tiếp
          </span>
        </div>
      </div>
    </div>
  );
}
