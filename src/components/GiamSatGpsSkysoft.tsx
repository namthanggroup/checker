'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Clock,
  Search,
  RefreshCw,
  Download,
  AlertTriangle,
  CheckCircle2,
  Car,
  ExternalLink,
  Loader2,
  Calendar,
  Radio,
  Info,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { TaiKhoanRecord } from '@/types/quanly';
import { useConfirm } from '@/components/ui';

interface GpsRow {
  bks: string;
  dongHoGps: string;
  trangThai: 'Mất tín hiệu' | 'Bình thường' | string;
  soTai?: string;
  ngayCapNhat?: string;
}

interface GiamSatGpsSkysoftProps {
  currentUser?: TaiKhoanRecord | null;
  caDoiSoatProp?: string;
}

export default function GiamSatGpsSkysoft({
  currentUser,
  caDoiSoatProp,
}: GiamSatGpsSkysoftProps) {
  const { showAlert } = useConfirm();
  const [caDoiSoat, setCaDoiSoat] = useState<string>(
    caDoiSoatProp || '2026-10-20'
  );
  const [rows, setRows] = useState<GpsRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Metadata từ API
  const [khungGioCa, setKhungGioCa] = useState<string>('');
  const [nguongKiemTra, setNguongKiemTra] = useState<string>('');
  const [thoiDiemChup, setThoiDiemChup] = useState<string>('');
  const [isSnapshotFromImport, setIsSnapshotFromImport] = useState<boolean>(true);

  // Filter
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'MAT_TIN_HIEU' | 'BINH_THUONG'>('ALL');

  useEffect(() => {
    if (caDoiSoatProp) {
      setCaDoiSoat(caDoiSoatProp);
    }
  }, [caDoiSoatProp]);

  // Tải dữ liệu tín hiệu GPS (khi bấm chụp lại: xóa dữ liệu cũ và chụp mới tại thời điểm bấm)
  const fetchGpsData = async (forceLive: boolean = false) => {
    setIsLoading(true);
    setErrorMessage(null);
    if (forceLive) {
      setRows([]);
      setThoiDiemChup('Đang chụp lại tại thời điểm hiện tại...');
    }
    try {
      const res = await fetch(
        `/api/skysoft/vehicles?caDoiSoat=${encodeURIComponent(caDoiSoat)}&forceLive=${forceLive}&_t=${Date.now()}`,
        { cache: 'no-store' }
      );
      const json = await res.json();
      if (json.success) {
        setRows(json.data || []);
        setKhungGioCa(json.khungGioCa || '');
        setNguongKiemTra(json.nguongKiemTra || '');
        setThoiDiemChup(json.thoiDiemChup || '');
        setIsSnapshotFromImport(Boolean(json.isSnapshotFromImport));
      } else {
        setErrorMessage(json.error || 'Không thể tải dữ liệu tín hiệu GPS');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Lỗi kết nối khi tải tín hiệu GPS');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchGpsData(false);
  }, [caDoiSoat]);

  // Lọc dữ liệu
  const filteredRows = useMemo(() => {
    const s = search.toLowerCase().trim();
    return rows.filter((r) => {
      if (s && !r.bks.toLowerCase().includes(s)) {
        return false;
      }
      if (statusFilter === 'MAT_TIN_HIEU' && r.trangThai !== 'Mất tín hiệu') {
        return false;
      }
      if (statusFilter === 'BINH_THUONG' && r.trangThai !== 'Bình thường') {
        return false;
      }
      return true;
    });
  }, [rows, search, statusFilter]);

  // Thống kê
  const stats = useMemo(() => {
    const total = rows.length;
    const matTinHieu = rows.filter((r) => r.trangThai === 'Mất tín hiệu').length;
    const binhThuong = total - matTinHieu;
    return { total, matTinHieu, binhThuong };
  }, [rows]);

  // Xuất file Excel đúng 3 cột BKS, Đồng Hồ GPS, Trạng thái
  const handleExportExcel = () => {
    try {
      const exportData = filteredRows.map((r, idx) => ({
        STT: idx + 1,
        'Biển Số Xe (BKS)': r.bks,
        'Đồng Hồ GPS': r.dongHoGps,
        'Trạng Thái': r.trangThai,
      }));

      const ws = XLSX.utils.json_to_sheet(exportData);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'TinHieu_GPS');
      XLSX.writeFile(wb, `TinHieuGPS_${caDoiSoat}.xlsx`);
    } catch (err: any) {
      showAlert({
        title: 'Lỗi xuất file Excel',
        message: 'Lỗi xuất file Excel: ' + err.message,
        variant: 'danger',
      });
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-white rounded-xl border border-slate-200/90 shadow-xs overflow-hidden">
      {/* 1. HEADER & THÔNG TIN CA KINH DOANH */}
      <div className="p-3.5 bg-gradient-to-r from-slate-50 via-white to-slate-50 border-b border-slate-200 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-[#33691E] to-[#558B2F] flex items-center justify-center text-white shadow-xs">
              <Radio size={20} className="animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900 font-heading">
                  Tín Hiệu Đồng Hồ GPS Xe
                </h3>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200">
                  Skysoft Snapshot
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 text-xs text-slate-500 mt-0.5 font-medium">
                {khungGioCa && (
                  <span>
                    Khung giờ ca: <strong className="text-slate-800 font-mono">{khungGioCa}</strong>
                  </span>
                )}
                {nguongKiemTra && (
                  <span className="text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200/70">
                    Ngưỡng mất tín hiệu: <strong className="font-mono">&lt; {nguongKiemTra}</strong>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => fetchGpsData(true)}
              disabled={isLoading}
              className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs disabled:opacity-50"
              title="Lấy tín hiệu mới nhất từ Skysoft tại thời điểm hiện tại và lưu snapshot"
            >
              <RefreshCw size={13} className={isLoading ? 'animate-spin text-[#33691E]' : ''} />
              <span>{isLoading ? 'Đang chụp tín hiệu...' : rows.length > 0 ? 'Chụp lại tín hiệu' : 'Chụp tín hiệu'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              disabled={filteredRows.length === 0}
              className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
              title="Xuất file Excel gồm 3 cột: BKS, Đồng Hồ GPS, Trạng Thái"
            >
              <Download size={13} />
              <span>Xuất Excel (3 Cột)</span>
            </button>
          </div>
        </div>

        {/* 2. DÒNG THỜI ĐIỂM CHỤP TÍN HIỆU & BỘ LỌC */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-100 text-xs">
          {/* Thông báo thời điểm chụp snapshot */}
          <div className="flex items-center gap-2 bg-blue-50/80 text-blue-900 border border-blue-200 px-3 py-1.5 rounded-lg font-medium">
            <Info size={14} className="text-blue-600 shrink-0" />
            <span>
              Thời điểm lấy tín hiệu:{' '}
              <strong className="font-mono text-blue-950 font-bold">
                {thoiDiemChup || 'Chưa chụp tín hiệu'}
              </strong>
            </span>
          </div>

          {/* Filters & Search */}
          <div className="flex items-center gap-2">
            {/* Lọc trạng thái */}
            <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 font-bold text-xs">
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className={`px-2.5 py-1 rounded-md transition cursor-pointer text-[11px] ${
                  statusFilter === 'ALL'
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tất cả ({stats.total})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('MAT_TIN_HIEU')}
                className={`px-2.5 py-1 rounded-md transition cursor-pointer text-[11px] flex items-center gap-1 ${
                  statusFilter === 'MAT_TIN_HIEU'
                    ? 'bg-rose-600 text-white shadow-2xs'
                    : 'text-rose-700 hover:bg-rose-50'
                }`}
              >
                <AlertTriangle size={11} />
                <span>Mất tín hiệu ({stats.matTinHieu})</span>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('BINH_THUONG')}
                className={`px-2.5 py-1 rounded-md transition cursor-pointer text-[11px] flex items-center gap-1 ${
                  statusFilter === 'BINH_THUONG'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'text-emerald-700 hover:bg-emerald-50'
                }`}
              >
                <CheckCircle2 size={11} />
                <span>Bình thường ({stats.binhThuong})</span>
              </button>
            </div>

            {/* Ô tìm kiếm BKS */}
            <div className="relative w-48">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Tìm biển số xe (BKS)..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-7 pr-3 py-1 bg-white border border-slate-300 rounded-lg text-xs placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#33691E]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 3. BẢNG ĐÚNG 3 CỘT THEO YÊU CẦU CỦA BẠN: BKS, ĐỒNG HỒ GPS, TRẠNG THÁI */}
      <div className="flex-1 overflow-auto min-h-0 bg-white relative">
        {isLoading ? (
          <div className="h-64 flex flex-col items-center justify-center space-y-2 text-slate-500 text-xs">
            <Loader2 size={28} className="animate-spin text-[#33691E]" />
            <p>Đang tải dữ liệu tín hiệu đồng hồ GPS...</p>
          </div>
        ) : errorMessage ? (
          <div className="p-8 text-center text-xs space-y-2">
            <AlertTriangle size={28} className="mx-auto text-rose-500" />
            <p className="text-rose-700 font-semibold">{errorMessage}</p>
            <button
              type="button"
              onClick={() => fetchGpsData(false)}
              className="px-3.5 py-1 bg-rose-600 text-white rounded-lg font-bold"
            >
              Thử lại
            </button>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="p-12 text-center text-slate-500 text-xs space-y-3">
            <Car size={32} className="mx-auto text-slate-300" />
            {rows.length === 0 ? (
              <>
                <p className="font-semibold text-slate-700 text-sm">Chưa chụp tín hiệu đồng hồ GPS</p>
                <p className="text-slate-500 max-w-md mx-auto">
                  Nhấn nút <strong>Chụp tín hiệu</strong> để lấy tín hiệu đồng hồ GPS từ Skysoft cho ca kinh doanh hiện tại (dữ liệu tự động xóa khi qua 00h).
                </p>
                <button
                  type="button"
                  onClick={() => fetchGpsData(true)}
                  disabled={isLoading}
                  className="mx-auto px-4 py-2 rounded-xl bg-[#33691E] hover:bg-[#2e5d1b] text-white text-xs font-bold transition inline-flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                >
                  <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
                  <span>Chụp tín hiệu GPS ngay</span>
                </button>
              </>
            ) : (
              <p>Không có xe nào phù hợp với bộ lọc tìm kiếm.</p>
            )}
          </div>
        ) : (
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 bg-[#0288d1] text-white text-xs font-bold border-b border-sky-600 z-10 shadow-xs uppercase tracking-wide">
              <tr>
                <th className="py-2.5 px-4 text-center w-12 border-r border-sky-500">STT</th>
                <th className="py-2.5 px-5 whitespace-nowrap border-r border-sky-500">
                  Biển Số Xe (BKS)
                </th>
                <th className="py-2.5 px-5 whitespace-nowrap border-r border-sky-500">
                  Đồng Hồ GPS
                </th>
                <th className="py-2.5 px-5 whitespace-nowrap text-center">
                  Trạng Thái
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono text-xs">
              {filteredRows.map((r, idx) => {
                const isLost = r.trangThai === 'Mất tín hiệu';
                return (
                  <tr
                    key={r.bks || idx}
                    className={`transition ${
                      isLost
                        ? 'bg-rose-50/40 hover:bg-rose-100/50'
                        : 'hover:bg-sky-50/50 odd:bg-white even:bg-slate-50/40'
                    }`}
                  >
                    {/* STT */}
                    <td className="py-2.5 px-4 text-center text-slate-400 font-sans border-r border-slate-100">
                      {idx + 1}
                    </td>

                    {/* CỘT 1: BIỂN SỐ XE (BKS) */}
                    <td className="py-2.5 px-5 whitespace-nowrap border-r border-slate-100">
                      <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-white border border-slate-300 font-extrabold text-slate-900 text-xs shadow-2xs">
                        <Car size={14} className={isLost ? 'text-rose-600' : 'text-blue-600'} />
                        <span>{r.bks}</span>
                        {r.soTai && (
                          <span className="text-[10px] text-slate-400 font-normal border-l border-slate-200 pl-1.5">
                            {r.soTai}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* CỘT 2: ĐỒNG HỒ GPS */}
                    <td className="py-2.5 px-5 whitespace-nowrap border-r border-slate-100">
                      <div className="flex items-center gap-2">
                        <Clock
                          size={14}
                          className={isLost ? 'text-rose-600' : 'text-emerald-600'}
                        />
                        <span
                          className={`font-bold ${
                            isLost
                              ? 'text-rose-700 underline decoration-rose-400 decoration-wavy'
                              : 'text-slate-900'
                          }`}
                        >
                          {r.dongHoGps || '—'}
                        </span>
                      </div>
                    </td>

                    {/* CỘT 3: TRẠNG THÁI (MẤT TÍN HIỆU / BÌNH THƯỜNG) */}
                    <td className="py-2.5 px-5 whitespace-nowrap text-center font-sans">
                      {isLost ? (
                        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-100 text-rose-800 border border-rose-300 font-bold text-xs shadow-2xs">
                          <AlertTriangle size={13} className="text-rose-600" />
                          <span>Mất tín hiệu</span>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold text-xs shadow-2xs">
                          <CheckCircle2 size={13} className="text-emerald-600" />
                          <span>Bình thường</span>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* 4. FOOTER TỔNG KẾT */}
      <div className="p-3 bg-slate-50 border-t border-slate-200 text-xs text-slate-600 flex items-center justify-between shrink-0 font-medium">
        <div>
          Tổng số xe: <strong>{rows.length}</strong> (Đang hiển thị: <strong>{filteredRows.length}</strong>)
        </div>
        <div className="flex items-center gap-4 text-xs">
          <span className="flex items-center gap-1.5 text-emerald-700">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
            <span>Bình thường: <strong>{stats.binhThuong}</strong></span>
          </span>
          <span className="flex items-center gap-1.5 text-rose-700">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500"></span>
            <span>Mất tín hiệu: <strong>{stats.matTinHieu}</strong></span>
          </span>
        </div>
      </div>
    </div>
  );
}
