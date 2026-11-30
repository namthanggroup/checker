'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Search,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Eye,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Info,
  CalendarRange,
  ArrowUpRight,
  ArrowDownRight,
  CheckCheck,
  UserCheck,
  Car,
  X,
  MousePointerClick,
} from 'lucide-react';
import { NhatKyCaXeRecord, NhatKyQueryParams } from '@/types/nhatky';
import DateTimePickerVN from './DateTimePickerVN';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { formatDateTimeVN } from '@/lib/dateTimeUtils';

export { formatDateTimeVN };

interface NhatKyTableProps {
  data: NhatKyCaXeRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  isLoading: boolean;
  khuVucs: string[];
  loaiHinhs: string[];
  lyDoXuongCas?: string[];
  filters: NhatKyQueryParams;
  onFilterChange: (newFilters: Partial<NhatKyQueryParams>) => void;
  onResetFilters: () => void;
  onViewDetail: (record: NhatKyCaXeRecord) => void;
  onExportCsv?: () => void;
}

const KIEU_DOI_SOAT_OPTIONS = [
  { value: 'ALL', label: 'Tất cả sự kiện (Lên & Xuống ca)' },
  { value: 'LEN_CA', label: 'Chỉ xe Lên ca (trống)' },
  { value: 'XUONG_CA', label: 'Chỉ xe Xuống ca (có lý do)' },
  { value: 'DANG_CHAY', label: 'Đang vận hành trong khoảng' },
];

const PHAN_LOAI_CA_OPTIONS = [
  { value: 'ALL', label: 'Tất cả trạng thái' },
  { value: 'LEN_CA', label: 'Lên ca' },
  { value: 'XUONG_CA', label: 'Xuống ca' },
];

const PAGE_SIZE_OPTIONS = [
  { value: '10', label: '10 dòng / trang' },
  { value: '20', label: '20 dòng / trang' },
  { value: '50', label: '50 dòng / trang' },
  { value: '100', label: '100 dòng / trang' },
  { value: '10000', label: 'Hiển thị tất cả' },
];

export default function NhatKyTable({
  data = [],
  total = 0,
  page = 1,
  pageSize = 20,
  totalPages = 1,
  isLoading = false,
  khuVucs = [],
  lyDoXuongCas = [],
  filters,
  onFilterChange,
  onResetFilters,
  onViewDetail,
}: NhatKyTableProps) {
  const [searchInput, setSearchInput] = useState(filters.search || '');
  const [tuNgayGio, setTuNgayGio] = useState(filters.tuNgayGio || '');
  const [denNgayGio, setDenNgayGio] = useState(filters.denNgayGio || '');
  const [kieuDoiSoat, setKieuDoiSoat] = useState<'ALL' | 'LEN_CA' | 'XUONG_CA' | 'DANG_CHAY'>(
    (filters.kieuDoiSoat as any) || 'ALL'
  );

  useEffect(() => {
    setSearchInput(filters.search || '');
    setTuNgayGio(filters.tuNgayGio || '');
    setDenNgayGio(filters.denNgayGio || '');
    setKieuDoiSoat((filters.kieuDoiSoat as any) || 'ALL');
  }, [filters.search, filters.tuNgayGio, filters.denNgayGio, filters.kieuDoiSoat]);

  const lyDoOptions = useMemo(
    () => [
      { value: 'ALL', label: 'Mọi lý do xuống ca' },
      ...(lyDoXuongCas || []).map((ld) => ({ value: ld, label: ld })),
    ],
    [lyDoXuongCas]
  );

  const khuVucOptions = useMemo(
    () => [
      { value: 'ALL', label: 'Tất cả khu vực' },
      ...(khuVucs || []).map((kv) => ({ value: kv, label: kv })),
    ],
    [khuVucs]
  );

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onFilterChange({ search: searchInput, page: 1 });
  };

  const handleApplyDoiSoat = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    onFilterChange({
      tuNgayGio: tuNgayGio || undefined,
      denNgayGio: denNgayGio || undefined,
      kieuDoiSoat,
      page: 1,
    });
  };

  const handleClearDoiSoat = () => {
    setTuNgayGio('');
    setDenNgayGio('');
    setKieuDoiSoat('ALL');
    onFilterChange({
      tuNgayGio: undefined,
      denNgayGio: undefined,
      kieuDoiSoat: 'ALL',
      page: 1,
    });
  };

  const handlePreset = (type: string) => {
    const now = new Date();
    let start = new Date();
    let end = new Date();

    if (type === 'TODAY') {
      start.setHours(0, 0, 0, 0);
      end.setHours(23, 59, 0, 0);
    } else if (type === 'YESTERDAY') {
      start.setDate(now.getDate() - 1);
      start.setHours(0, 0, 0, 0);
      end.setDate(now.getDate() - 1);
      end.setHours(23, 59, 0, 0);
    } else if (type === 'LAST_24H') {
      start = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      end = now;
    } else if (type === 'CA_SANG') {
      start.setHours(6, 0, 0, 0);
      end.setHours(18, 0, 0, 0);
    } else if (type === 'CA_TOI') {
      start.setHours(18, 0, 0, 0);
      end.setDate(now.getDate() + 1);
      end.setHours(6, 0, 0, 0);
    } else if (type === 'OCT_2026') {
      start = new Date('2026-10-01T00:00:00');
      end = new Date('2026-10-31T23:59:00');
    } else if (type === 'SEP_2026') {
      start = new Date('2026-09-01T00:00:00');
      end = new Date('2026-09-30T23:59:00');
    }

    const toLocalISO = (d: Date) => {
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
        d.getHours()
      )}:${pad(d.getMinutes())}`;
    };

    const sStr = toLocalISO(start);
    const eStr = toLocalISO(end);

    setTuNgayGio(sStr);
    setDenNgayGio(eStr);
    onFilterChange({
      tuNgayGio: sStr,
      denNgayGio: eStr,
      kieuDoiSoat,
      page: 1,
    });
  };

  const handleResetAll = () => {
    setSearchInput('');
    setTuNgayGio('');
    setDenNgayGio('');
    setKieuDoiSoat('ALL');
    onResetFilters();
  };

  const handleSort = (col: string) => {
    if (filters.sortBy === col) {
      onFilterChange({
        sortOrder: filters.sortOrder === 'ASC' ? 'DESC' : 'ASC',
        page: 1,
      });
    } else {
      onFilterChange({
        sortBy: col,
        sortOrder: 'DESC',
        page: 1,
      });
    }
  };

  const renderSortIcon = (col: string) => {
    if (filters.sortBy !== col) {
      return (
        <ArrowUpDown className="w-3 h-3 text-[#94A3B8] group-hover:text-[#475569] ml-1 inline" />
      );
    }
    return filters.sortOrder === 'ASC' ? (
      <ArrowUp className="w-3 h-3 text-[#2E7D32] ml-1 inline" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[#2E7D32] ml-1 inline" />
    );
  };

  const isDoiSoatActive = Boolean(filters.tuNgayGio || filters.denNgayGio);
  const activePhanLoai = filters.phanLoaiCa || 'ALL';

  return (
    <div className="flex flex-col flex-1 h-full min-h-0 bg-white rounded-lg border border-[#E2E8F0] shadow-2xs overflow-hidden">
      {/* 1. THANH CÔNG CỤ LỌC CHUẨN NAM THẮNG TAXI UI */}
      <div className="flex-none p-3 border-b border-[#E2E8F0] bg-[#F8FAFC] space-y-2.5">
        {/* DÒNG 1: BỘ LỌC ĐỐI SOÁT NGÀY GIỜ & CÁC MỐC NHANH */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <form
            onSubmit={handleApplyDoiSoat}
            className="flex flex-wrap items-center gap-2 text-xs"
          >
            <div className="flex items-center gap-1.5 text-[#0F172A] font-bold shrink-0">
              <span className="p-1.5 rounded-md bg-[#F1F8E9] text-[#2E7D32] border border-[#C5E1A5]">
                <CalendarRange className="w-4 h-4" />
              </span>
              <span>Đối soát:</span>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-[#475569] shrink-0">Từ:</span>
              <div className="w-[185px] sm:w-[195px]">
                <DateTimePickerVN
                  value={tuNgayGio}
                  onChange={(val) => setTuNgayGio(val)}
                  placeholder="dd/MM/yyyy hh:mm"
                  size="sm"
                />
              </div>
            </div>

            <span className="text-[#64748B] font-bold text-xs">→</span>

            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-[#475569] shrink-0">Đến:</span>
              <div className="w-[185px] sm:w-[195px]">
                <DateTimePickerVN
                  value={denNgayGio}
                  onChange={(val) => setDenNgayGio(val)}
                  placeholder="dd/MM/yyyy hh:mm"
                  size="sm"
                />
              </div>
            </div>

            {/* Kiểu sự kiện (SearchableSelect Portal) */}
            <div className="w-[220px]">
              <SearchableSelect
                options={KIEU_DOI_SOAT_OPTIONS}
                value={kieuDoiSoat}
                onChange={(val) => setKieuDoiSoat((val || 'ALL') as any)}
                placeholder="Chọn sự kiện đối soát"
                size="sm"
              />
            </div>

            <Button
              type="submit"
              variant="primary"
              size="sm"
              leftIcon={<CheckCheck size={14} />}
              title="Thực hiện đối soát ca xe theo ngày giờ"
            >
              Đối Soát
            </Button>

            {isDoiSoatActive && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleClearDoiSoat}
                title="Xóa khoảng ngày giờ đối soát"
              >
                <X size={14} />
              </Button>
            )}
          </form>

          {/* Cụm Mốc Nhanh */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-[#64748B] font-semibold uppercase tracking-wider text-[11px] mr-0.5">
              Mốc:
            </span>
            {[
              { id: 'TODAY', label: 'Hôm nay' },
              { id: 'YESTERDAY', label: 'Hôm qua' },
              { id: 'LAST_24H', label: '24h qua' },
              { id: 'CA_SANG', label: 'Ca ngày (06-18h)', hideMobile: true },
              { id: 'CA_TOI', label: 'Ca đêm (18-06h)', hideMobile: true },
              { id: 'OCT_2026', label: 'T10/2026' },
              { id: 'SEP_2026', label: 'T09/2026', hideMobile: true },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handlePreset(p.id)}
                className={`h-8 px-2.5 bg-white hover:bg-[#F1F8E9] text-[#475569] hover:text-[#0F172A] border border-[#CBD5E1] hover:border-[#8BC34A] rounded-md font-medium transition-colors cursor-pointer ${
                  p.hideMobile ? 'hidden sm:inline-flex items-center' : 'inline-flex items-center'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* DÒNG 2: PHÂN LOẠI, TÌM KIẾM (.nt-input pl-9), SEARCHABLE DROPDOWNS & HƯỚNG DẪN DOUBLE-CLICK */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[#E2E8F0]">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
            {/* Tabs: Tất cả / Lên ca / Xuống ca */}
            <div className="flex items-center bg-[#E2E8F0]/70 p-0.5 rounded-md border border-[#CBD5E1] shrink-0">
              <button
                type="button"
                onClick={() => onFilterChange({ phanLoaiCa: 'ALL', page: 1 })}
                className={`h-8 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  activePhanLoai === 'ALL'
                    ? 'bg-white text-[#0F172A] shadow-2xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Tất cả ca
              </button>
              <button
                type="button"
                onClick={() => onFilterChange({ phanLoaiCa: 'LEN_CA', page: 1 })}
                className={`h-8 px-3 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 cursor-pointer ${
                  activePhanLoai === 'LEN_CA'
                    ? 'bg-[#8BC34A] text-[#0F1F0E] shadow-2xs'
                    : 'text-[#15803D] hover:text-[#0F1F0E]'
                }`}
              >
                <ArrowUpRight size={14} />
                <span>Lên ca (trống)</span>
              </button>
              <button
                type="button"
                onClick={() => onFilterChange({ phanLoaiCa: 'XUONG_CA', page: 1 })}
                className={`h-8 px-3 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 cursor-pointer ${
                  activePhanLoai === 'XUONG_CA'
                    ? 'bg-[#D97706] text-white shadow-2xs'
                    : 'text-[#B45309] hover:text-[#0F172A]'
                }`}
              >
                <ArrowDownRight size={14} />
                <span>Xuống ca (có lý do)</span>
              </button>
            </div>

            {/* Tìm kiếm chuẩn .nt-input pl-9 */}
            <form onSubmit={handleSearchSubmit} className="relative flex-1 min-w-[210px] max-w-sm">
              <Search
                size={15}
                className="text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Tìm BKS, số tài, mã NV, họ tên..."
                className="nt-input pl-9 pr-16 h-9 text-xs"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    onFilterChange({ search: '', page: 1 });
                  }}
                  aria-label="Xóa từ khóa tìm kiếm"
                  title="Xóa từ khóa tìm kiếm"
                  className="absolute right-12 top-1/2 -translate-y-1/2 p-0.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                >
                  <X size={13} />
                </button>
              )}
              <button
                type="submit"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1 bg-[#8BC34A] hover:bg-[#7CB342] text-[#0F1F0E] text-[11px] font-semibold rounded-md transition-colors cursor-pointer"
              >
                Tìm
              </button>
            </form>

            {/* Dropdown Lý do xuống ca (SearchableSelect) */}
            {lyDoXuongCas && lyDoXuongCas.length > 0 && (
              <div className="w-[180px]">
                <SearchableSelect
                  options={lyDoOptions}
                  value={filters.lyDoXuongCa || 'ALL'}
                  onChange={(val) => onFilterChange({ lyDoXuongCa: val || 'ALL', page: 1 })}
                  placeholder="Mọi lý do xuống ca"
                  size="md"
                />
              </div>
            )}

            {/* Dropdown Trạng thái (SearchableSelect) */}
            <div className="w-[165px]">
              <SearchableSelect
                options={PHAN_LOAI_CA_OPTIONS}
                value={filters.phanLoaiCa || 'ALL'}
                onChange={(val) => onFilterChange({ phanLoaiCa: (val || 'ALL') as any, page: 1 })}
                placeholder="Tất cả trạng thái"
                size="md"
              />
            </div>

            {/* Dropdown Khu vực (SearchableSelect) */}
            <div className="w-[165px]">
              <SearchableSelect
                options={khuVucOptions}
                value={filters.khuVuc || 'ALL'}
                onChange={(val) => onFilterChange({ khuVuc: val || 'ALL', page: 1 })}
                placeholder="Tất cả khu vực"
                size="md"
              />
            </div>

            {/* Nút đặt lại */}
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={handleResetAll}
              leftIcon={<RotateCcw size={14} />}
              title="Đặt lại toàn bộ bộ lọc"
            >
              Đặt lại
            </Button>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden xl:inline-flex items-center gap-1.5 text-[11px] text-[#64748B]">
              <MousePointerClick size={13} className="text-[#2E7D32]" />
              <span>Nhấp đúp (Double-click) vào dòng bất kỳ để xem chi tiết</span>
            </span>

            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-[#DCFCE7] border border-[#86EFAC] rounded-md text-[#15803D] font-bold text-xs shrink-0 font-mono">
              <Car size={14} className="text-[#16A34A]" />
              <span>{total.toLocaleString('vi-VN')} ca xe</span>
            </div>
          </div>
        </div>
      </div>

      {/* 2. BẢNG DỮ LIỆU CHUẨN OPERATE MODE - STICKY HEADER & DOUBLE CLICK ROW */}
      <div className="flex-1 min-h-0 overflow-auto bg-white select-text">
        <table className="w-full text-left text-[13px] text-[#0F172A] border-collapse">
          <thead className="sticky top-0 z-10 bg-[#F8FAFC] text-[11px] font-semibold text-[#475569] uppercase tracking-wider border-b border-[#E2E8F0] select-none">
            <tr>
              <th
                onClick={() => handleSort('thoiGianNhanCa')}
                className="py-2.5 px-2.5 cursor-pointer hover:text-[#0F172A] group whitespace-nowrap bg-[#F8FAFC]"
              >
                1. Thời Gian Nhận Ca {renderSortIcon('thoiGianNhanCa')}
              </th>
              <th
                onClick={() => handleSort('thoiGianTraCa')}
                className="py-2.5 px-2.5 cursor-pointer hover:text-[#0F172A] group whitespace-nowrap bg-[#F8FAFC]"
              >
                2. Thời Gian Trả Ca {renderSortIcon('thoiGianTraCa')}
              </th>
              <th
                onClick={() => handleSort('bks')}
                className="py-2.5 px-2.5 cursor-pointer hover:text-[#0F172A] group whitespace-nowrap bg-[#F8FAFC]"
              >
                3. BKS {renderSortIcon('bks')}
              </th>
              <th
                onClick={() => handleSort('soTai')}
                className="py-2.5 px-2.5 cursor-pointer hover:text-[#0F172A] group whitespace-nowrap bg-[#F8FAFC]"
              >
                4. Số Tài {renderSortIcon('soTai')}
              </th>
              <th
                onClick={() => handleSort('soCho')}
                className="py-2.5 px-2.5 cursor-pointer hover:text-[#0F172A] group whitespace-nowrap text-center bg-[#F8FAFC]"
              >
                5. Số chỗ {renderSortIcon('soCho')}
              </th>
              <th
                onClick={() => handleSort('maTaiXe')}
                className="py-2.5 px-2.5 cursor-pointer hover:text-[#0F172A] group whitespace-nowrap bg-[#F8FAFC]"
              >
                6. Mã Tài Xế {renderSortIcon('maTaiXe')}
              </th>
              <th
                onClick={() => handleSort('hoTenTaiXe')}
                className="py-2.5 px-2.5 cursor-pointer hover:text-[#0F172A] group whitespace-nowrap bg-[#F8FAFC]"
              >
                7. Họ Tên Tài Xế {renderSortIcon('hoTenTaiXe')}
              </th>
              <th className="py-2.5 px-2.5 whitespace-nowrap bg-[#F8FAFC]">8. Loại Hình Hợp Tác</th>
              <th className="py-2.5 px-2.5 whitespace-nowrap bg-[#F8FAFC]">
                9. Hình Thức Kinh Doanh
              </th>
              <th
                onClick={() => handleSort('hinhThucLuong')}
                className="py-2.5 px-2.5 cursor-pointer hover:text-[#0F172A] group whitespace-nowrap bg-[#F8FAFC]"
              >
                10. Hình Thức Lương {renderSortIcon('hinhThucLuong')}
              </th>
              <th
                onClick={() => handleSort('khuVuc')}
                className="py-2.5 px-2.5 cursor-pointer hover:text-[#0F172A] group whitespace-nowrap bg-[#F8FAFC]"
              >
                11. Khu Vực {renderSortIcon('khuVuc')}
              </th>
              <th className="py-2.5 px-2.5 whitespace-nowrap bg-[#F8FAFC]">12. Lý do xuống ca</th>
              <th
                onClick={() => handleSort('phanLoaiCa')}
                className="py-2.5 px-2.5 cursor-pointer hover:text-[#0F172A] group whitespace-nowrap text-center bg-[#F8FAFC]"
              >
                13. Trạng thái {renderSortIcon('phanLoaiCa')}
              </th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap bg-[#F8FAFC]">Chi tiết</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-[#E2E8F0]">
            {isLoading ? (
              Array.from({ length: 10 }).map((_, idx) => (
                <tr key={idx} className="animate-pulse">
                  <td className="py-2 px-2.5">
                    <div className="h-4 bg-slate-200 rounded w-28" />
                  </td>
                  <td className="py-2 px-2.5">
                    <div className="h-4 bg-slate-200 rounded w-28" />
                  </td>
                  <td className="py-2 px-2.5">
                    <div className="h-4 bg-slate-200 rounded w-20" />
                  </td>
                  <td className="py-2 px-2.5">
                    <div className="h-4 bg-slate-200 rounded w-14" />
                  </td>
                  <td className="py-2 px-2.5">
                    <div className="h-4 bg-slate-200 rounded w-10 mx-auto" />
                  </td>
                  <td className="py-2 px-2.5">
                    <div className="h-4 bg-slate-200 rounded w-14" />
                  </td>
                  <td className="py-2 px-2.5">
                    <div className="h-4 bg-slate-200 rounded w-32" />
                  </td>
                  <td className="py-2 px-2.5">
                    <div className="h-4 bg-slate-200 rounded w-24" />
                  </td>
                  <td className="py-2 px-2.5">
                    <div className="h-4 bg-slate-200 rounded w-16" />
                  </td>
                  <td className="py-2 px-2.5">
                    <div className="h-4 bg-slate-200 rounded w-20" />
                  </td>
                  <td className="py-2 px-2.5">
                    <div className="h-4 bg-slate-200 rounded w-16" />
                  </td>
                  <td className="py-2 px-2.5">
                    <div className="h-4 bg-slate-200 rounded w-24" />
                  </td>
                  <td className="py-2 px-2.5">
                    <div className="h-4 bg-slate-200 rounded w-16 mx-auto" />
                  </td>
                  <td className="py-2 px-2.5 text-right">
                    <div className="h-6 bg-slate-200 rounded w-12 ml-auto" />
                  </td>
                </tr>
              ))
            ) : data.length === 0 ? (
              <tr>
                <td colSpan={14} className="px-6 py-10 text-center text-[#64748B]">
                  <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-[#F1F5F9] text-[#64748B] mb-2">
                    <Info className="h-5 w-5" />
                  </div>
                  <p className="text-xs font-bold text-[#0F172A]">
                    Không tìm thấy bản ghi ca xe nào khớp với điều kiện lọc
                  </p>
                  <p className="text-[11px] text-[#64748B] mt-0.5">
                    Hãy thử nới rộng khoảng thời gian hoặc nhấn Đặt lại bộ lọc
                  </p>
                  <div className="mt-3">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={handleResetAll}
                      leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                    >
                      Đặt lại bộ lọc
                    </Button>
                  </div>
                </td>
              </tr>
            ) : (
              data.map((row) => {
                const isLenCa =
                  row.loaiHoatDong === 'LEN_CA' ||
                  row.loaiHoatDong === 'Lên ca' ||
                  row.phanLoaiCa === 'LEN_CA' ||
                  (!row.loaiHoatDong && row.trangThaiCa === 'Lên ca');
                const bks = row.bks || row.bienKiemSoat || '—';

                const committedTuNgayGio = filters.tuNgayGio;
                const committedDenNgayGio = filters.denNgayGio;
                const nhanCaInside =
                  committedTuNgayGio &&
                  committedDenNgayGio &&
                  row.thoiGianNhanCa &&
                  new Date(row.thoiGianNhanCa) >= new Date(committedTuNgayGio) &&
                  new Date(row.thoiGianNhanCa) <= new Date(committedDenNgayGio);

                const traCaInside =
                  committedTuNgayGio &&
                  committedDenNgayGio &&
                  row.thoiGianTraCa &&
                  new Date(row.thoiGianTraCa) >= new Date(committedTuNgayGio) &&
                  new Date(row.thoiGianTraCa) <= new Date(committedDenNgayGio);

                return (
                  <tr
                    key={row.id}
                    onClick={() => onViewDetail(row)}
                    onDoubleClick={() => onViewDetail(row)}
                    title="Nhấp đúp (Double-click) để xem chi tiết & thực hiện thao tác"
                    className="hover:bg-[#F1F8E9]/60 transition-colors cursor-pointer select-none group"
                  >
                    {/* 1. THỜI GIAN NHẬN CA */}
                    <td className="py-1.5 px-2.5 whitespace-nowrap">
                      <div
                        className={`font-mono text-xs font-semibold ${
                          nhanCaInside
                            ? 'text-[#15803D] bg-[#DCFCE7] px-1.5 py-0.5 rounded-md border border-[#86EFAC] inline-block'
                            : 'text-[#0F172A]'
                        }`}
                      >
                        {formatDateTimeVN(row.thoiGianNhanCa)}
                      </div>
                    </td>

                    {/* 2. THỜI GIAN TRẢ CA */}
                    <td className="py-1.5 px-2.5 whitespace-nowrap">
                      <div
                        className={`font-mono text-xs font-semibold ${
                          traCaInside
                            ? 'text-[#B45309] bg-[#FEF3C7] px-1.5 py-0.5 rounded-md border border-[#FDE68A] inline-block'
                            : 'text-[#0F172A]'
                        }`}
                      >
                        {formatDateTimeVN(row.thoiGianTraCa)}
                      </div>
                    </td>

                    {/* 3. BKS */}
                    <td className="py-1.5 px-2.5 whitespace-nowrap">
                      <span className="nt-plate-badge">{bks}</span>
                    </td>

                    {/* 4. SỐ TÀI */}
                    <td className="py-1.5 px-2.5 whitespace-nowrap">
                      <span className="font-bold text-[#0F172A] text-xs font-mono">
                        {row.soTai || '—'}
                      </span>
                    </td>

                    {/* 5. SỐ CHỖ */}
                    <td className="py-1.5 px-2.5 whitespace-nowrap text-center">
                      <span className="inline-flex items-center justify-center font-mono font-semibold text-[11px] bg-[#F1F5F9] text-[#475569] px-2 py-0.5 rounded-md border border-[#E2E8F0]">
                        {row.soCho ? `${row.soCho} chỗ` : '—'}
                      </span>
                    </td>

                    {/* 6. MÃ TÀI XẾ */}
                    <td className="py-1.5 px-2.5 whitespace-nowrap">
                      <span className="font-mono text-xs font-bold bg-[#F1F8E9] text-[#2E7D32] px-1.5 py-0.5 rounded-md border border-[#C5E1A5]">
                        {row.maTaiXe || '—'}
                      </span>
                    </td>

                    {/* 7. HỌ TÊN TÀI XẾ */}
                    <td className="py-1.5 px-2.5 whitespace-nowrap">
                      {row.hoTenTaiXe ? (
                        <div className="font-semibold text-[#0F172A] text-xs flex items-center gap-1 min-w-0">
                          <UserCheck className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                          <span className="truncate max-w-[150px]" title={row.hoTenTaiXe}>
                            {row.hoTenTaiXe}
                          </span>
                        </div>
                      ) : row.maTaiXe ? (
                        <span
                          className="text-[#D97706] font-medium text-xs italic"
                          title="Có mã tài xế nhưng chưa cập nhật thông tin nhân sự"
                        >
                          Chưa cập nhật
                        </span>
                      ) : (
                        <span className="text-[#64748B] font-mono text-xs">—</span>
                      )}
                      {row.soDienThoaiTaiXe && (
                        <div className="text-[10px] text-[#64748B] font-mono pl-4.5">
                          {row.soDienThoaiTaiXe}
                        </div>
                      )}
                    </td>

                    {/* 8. LOẠI HÌNH HỢP TÁC */}
                    <td className="py-1.5 px-2.5 whitespace-nowrap">
                      {row.loaiHinhHopTac ? (
                        <span className="text-[11px] font-medium text-[#475569] bg-[#F8FAFC] px-1.5 py-0.5 rounded-md border border-[#E2E8F0]">
                          {row.loaiHinhHopTac}
                        </span>
                      ) : null}
                    </td>

                    {/* 9. HÌNH THỨC KINH DOANH */}
                    <td className="py-1.5 px-2.5 whitespace-nowrap">
                      <span className="text-xs text-[#475569]">
                        {row.hinhThucKinhDoanh || ''}
                      </span>
                    </td>

                    {/* 10. HÌNH THỨC LƯƠNG */}
                    <td className="py-1.5 px-2.5 whitespace-nowrap">
                      {row.hinhThucLuong ? (
                        <span className="text-[11px] font-medium text-[#475569] bg-[#F8FAFC] px-1.5 py-0.5 rounded-md border border-[#E2E8F0]">
                          {row.hinhThucLuong}
                        </span>
                      ) : null}
                    </td>

                    {/* 11. KHU VỰC */}
                    <td className="py-1.5 px-2.5 whitespace-nowrap">
                      {row.khuVuc ? (
                        <span className="text-[11px] font-semibold text-[#0F172A] bg-[#F1F5F9] px-2 py-0.5 rounded-md border border-[#E2E8F0]">
                          {row.khuVuc}
                        </span>
                      ) : null}
                    </td>

                    {/* 12. LÝ DO XUỐNG CA */}
                    <td className="py-1.5 px-2.5 whitespace-nowrap">
                      {row.lyDoXuongCa && row.lyDoXuongCa.trim() !== '' ? (
                        <span
                          className="font-semibold text-[#B91C1C] text-[11px] bg-[#FEE2E2] px-2 py-0.5 rounded-md border border-[#FECACA] inline-block max-w-[170px] truncate"
                          title={row.lyDoXuongCa}
                        >
                          {row.lyDoXuongCa}
                        </span>
                      ) : null}
                    </td>

                    {/* 13. TRẠNG THÁI (5-Tier StatusBadge) */}
                    <td className="py-1.5 px-2.5 whitespace-nowrap text-center">
                      <StatusBadge
                        tier={isLenCa ? 'success' : 'warning'}
                        label={isLenCa ? 'Lên ca' : 'Xuống ca'}
                        showDot
                        size="xs"
                      />
                    </td>

                    {/* 14. CHI TIẾT */}
                    <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onViewDetail(row);
                        }}
                        title="Xem chi tiết ca xe"
                        aria-label="Xem chi tiết ca xe"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[#0F172A] hover:text-[#0F1F0E] bg-[#F1F5F9] hover:bg-[#8BC34A] border border-[#CBD5E1] hover:border-[#7CB342] rounded-md font-semibold text-xs transition-colors cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Chi tiết</span>
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* 3. PHÂN TRANG CHUẨN ENTERPRISE (STICKY FOOTER) */}
      <div className="flex-none px-3 py-2 border-t border-[#E2E8F0] flex flex-col sm:flex-row items-center justify-between gap-2 bg-[#F8FAFC] text-xs text-[#475569] select-none">
        <div className="flex items-center gap-2.5">
          <span>
            Hiển thị{' '}
            <span className="font-bold font-mono text-[#0F172A]">
              {total > 0 ? (pageSize >= 10000 ? 1 : (page - 1) * pageSize + 1) : 0}
            </span>{' '}
            –{' '}
            <span className="font-bold font-mono text-[#0F172A]">
              {pageSize >= 10000 ? total.toLocaleString('vi-VN') : Math.min(page * pageSize, total)}
            </span>{' '}
            / <span className="font-bold font-mono text-[#0F172A]">{total.toLocaleString('vi-VN')}</span> ca xe
          </span>

          <div className="w-[145px]">
            <SearchableSelect
              options={PAGE_SIZE_OPTIONS}
              value={String(pageSize)}
              onChange={(val) =>
                onFilterChange({ pageSize: parseInt(val || '20', 10), page: 1 })
              }
              size="sm"
            />
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onFilterChange({ page: 1 })}
            disabled={page <= 1 || isLoading}
            aria-label="Trang đầu"
            title="Trang đầu"
            className="p-1.5 rounded-md border border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <ChevronsLeft className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => onFilterChange({ page: Math.max(1, page - 1) })}
            disabled={page <= 1 || isLoading}
            aria-label="Trang trước"
            title="Trang trước"
            className="p-1.5 rounded-md border border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <span className="px-2.5 font-bold font-mono text-[#0F172A] text-xs">
            {page} / {totalPages || 1}
          </span>

          <button
            type="button"
            onClick={() => onFilterChange({ page: Math.min(totalPages, page + 1) })}
            disabled={page >= totalPages || isLoading}
            aria-label="Trang sau"
            title="Trang sau"
            className="p-1.5 rounded-md border border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => onFilterChange({ page: totalPages })}
            disabled={page >= totalPages || isLoading}
            aria-label="Trang cuối"
            title="Trang cuối"
            className="p-1.5 rounded-md border border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <ChevronsRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
