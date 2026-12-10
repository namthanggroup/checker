'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams } from 'next/navigation';
import * as XLSX from 'xlsx';
import {
  Building2,
  Calendar,
  Download,
  Search,
  RefreshCw,
  Hotel,
  FileSpreadsheet,
  Car,
  AlertCircle,
  CheckCircle2,
  MapPin,
  Receipt,
  ChevronUp,
  ChevronDown,
  ArrowUpDown,
  X,
} from 'lucide-react';

interface PartnerCompanyInfo {
  id: number;
  tenCongTyDoiTac: string;
  tenKhachSan: string;
  maSoThue: string;
  diaChi: string;
  phanTramChietKhau: number;
  phanTramThue: number;
}

interface PartnerDebtItem {
  id: number;
  ngay: string;
  loaiThe: string;
  maSoThe: string;
  diemDi: string;
  diemDen: string;
  soTai: string;
  bienKiemSoat: string;
  soCho: number;
  giaHopDong: number;
  giaChuaThue: number;
  vat: number;
  phanTramThue: number;
  phanTramChietKhau: number;
  soTienChietKhau: number;
  tongPhaiThu: number;
  loaiXe: string;
  phanLoaiCuoc?: string;
  ghiChu?: string;
}

function formatVND(val: number | null | undefined): string {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('vi-VN');
}

function formatDateVN(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const clean = String(dateStr).trim().slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

type SortDir = 'asc' | 'desc';

interface MultiSortRule {
  key: string;
  dir: SortDir;
}

const viCollator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });

function comparePartnerSortValues(
  rawA: string | number | null | undefined,
  rawB: string | number | null | undefined,
  dir: SortDir,
  kind: 'text' | 'num' | 'date' = 'text'
): number {
  if (kind === 'num') {
    const numA = Number(rawA ?? 0);
    const numB = Number(rawB ?? 0);
    const safeA = Number.isFinite(numA) ? numA : 0;
    const safeB = Number.isFinite(numB) ? numB : 0;
    if (safeA === safeB) return 0;
    return dir === 'asc' ? safeA - safeB : safeB - safeA;
  }

  const strA = kind === 'date' ? String(rawA ?? '').trim().slice(0, 10) : String(rawA ?? '').trim();
  const strB = kind === 'date' ? String(rawB ?? '').trim().slice(0, 10) : String(rawB ?? '').trim();

  const emptyA = !strA || strA === '-';
  const emptyB = !strB || strB === '-';
  if (emptyA && emptyB) return 0;
  if (emptyA) return 1;
  if (emptyB) return -1;

  const cmp = kind === 'date' ? strA.localeCompare(strB) : viCollator.compare(strA, strB);
  return dir === 'asc' ? cmp : -cmp;
}

function togglePartnerSortRules(
  prev: MultiSortRule[],
  key: string,
  explicitDir?: SortDir | null
): MultiSortRule[] {
  const idx = prev.findIndex((r) => r.key === key);
  if (explicitDir !== undefined) {
    if (explicitDir === null) return prev.filter((r) => r.key !== key);
    if (idx >= 0) return prev.map((r, i) => (i === idx ? { ...r, dir: explicitDir } : r));
    return [...prev, { key, dir: explicitDir }];
  }
  if (idx < 0) return [...prev, { key, dir: 'asc' }];
  if (prev[idx].dir === 'asc') return prev.map((r, i) => (i === idx ? { ...r, dir: 'desc' } : r));
  return prev.filter((_, i) => i !== idx);
}

const PARTNER_SORT_LABELS: Record<string, string> = {
  ngay: 'Ngày',
  maSoThe: 'Mã số thẻ',
  diemDi: 'Điểm đi',
  diemDen: 'Điểm đến',
  soTai: 'Số tài',
  soCho: 'Số chỗ',
  giaHopDong: 'Giá Hợp Đồng (gồm VAT)',
  giaChuaThue: 'Giá HĐ Trước Thuế',
  vat: 'VAT',
  soTienChietKhau: 'Số tiền chiết khấu',
  tongPhaiThu: 'Tổng phải thu',
  loaiXe: 'Loại Xe',
  ghiChu: 'Ghi chú',
};

function DarkMultiSortTh({
  sortKey,
  sortRules,
  onSort,
  align = 'left',
  className = '',
  children,
}: {
  sortKey: string;
  sortRules: MultiSortRule[];
  onSort: (key: string, explicitDir?: SortDir | null) => void;
  align?: 'left' | 'center' | 'right';
  className?: string;
  children: React.ReactNode;
}) {
  const ruleIdx = sortRules.findIndex((r) => r.key === sortKey);
  const activeRule = ruleIdx >= 0 ? sortRules[ruleIdx] : null;
  const isAsc = activeRule?.dir === 'asc';
  const isDesc = activeRule?.dir === 'desc';

  const justifyCls =
    align === 'right'
      ? 'justify-end'
      : align === 'center'
      ? 'justify-center'
      : 'justify-between';

  return (
    <th
      onClick={() => onSort(sortKey)}
      title="Bấm để sắp xếp A → Z / Z → A (có thể chọn nhiều cột)"
      className={`${className} cursor-pointer select-none group/sort hover:bg-slate-700/80 transition-colors ${
        activeRule ? 'bg-slate-700/90 text-[#A5D6A7]' : ''
      }`}
    >
      <div className={`flex items-center gap-1 ${justifyCls}`}>
        <span>{children}</span>
        <span className="inline-flex items-center gap-0.5 shrink-0">
          {activeRule && sortRules.length > 1 && (
            <span
              className={`inline-flex items-center justify-center min-w-[14px] h-3.5 px-0.5 rounded-full text-[9px] font-extrabold leading-none ${
                isAsc ? 'bg-emerald-500 text-slate-950' : 'bg-amber-400 text-slate-950'
              }`}
            >
              {ruleIdx + 1}
            </span>
          )}
          <span className="inline-flex flex-col items-center justify-center -space-y-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSort(sortKey, isAsc ? null : 'asc');
              }}
              title="Sắp xếp A → Z (Tăng dần)"
              className={`p-0 leading-none rounded transition-colors cursor-pointer ${
                isAsc ? 'text-emerald-400 scale-110' : 'text-slate-400 group-hover/sort:text-slate-200 hover:!text-emerald-400'
              }`}
            >
              <ChevronUp size={11} strokeWidth={isAsc ? 3 : 2.2} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSort(sortKey, isDesc ? null : 'desc');
              }}
              title="Sắp xếp Z → A (Giảm dần)"
              className={`p-0 leading-none rounded transition-colors cursor-pointer ${
                isDesc ? 'text-amber-400 scale-110' : 'text-slate-400 group-hover/sort:text-slate-200 hover:!text-amber-400'
              }`}
            >
              <ChevronDown size={11} strokeWidth={isDesc ? 3 : 2.2} />
            </button>
          </span>
        </span>
      </div>
    </th>
  );
}

export default function TraCuuCongNoDoiTacPage() {
  const params = useParams();
  const token = String(params?.token || '').trim();

  const [tuNgay, setTuNgay] = useState<string>(() => {
    const now = new Date();
    const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
    const yyyy = firstDay.getFullYear();
    const mm = String(firstDay.getMonth() + 1).padStart(2, '0');
    return `${yyyy}-${mm}-01`;
  });

  const [denNgay, setDenNgay] = useState<string>(() => {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  });

  const [searchKeyword, setSearchKeyword] = useState<string>('');
  const [congTy, setCongTy] = useState<PartnerCompanyInfo | null>(null);
  const [items, setItems] = useState<PartnerDebtItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    if (!token) {
      setErrorMsg('Đường dẫn tra cứu không hợp lệ.');
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams();
      qs.set('token', token);
      if (tuNgay) qs.set('tuNgay', tuNgay);
      if (denNgay) qs.set('denNgay', denNgay);

      const res = await fetch(`/api/cong-no-tra-sau/public?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.error || 'Không thể tải dữ liệu công nợ đối tác.');
        setItems([]);
      } else {
        setCongTy(json.congTy || null);
        setItems(json.items || []);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi kết nối máy chủ khi tải số liệu công nợ.');
    } finally {
      setIsLoading(false);
    }
  }, [token, tuNgay, denNgay]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const [sortRules, setSortRules] = useState<MultiSortRule[]>([]);
  const handleSort = useCallback((key: string, explicitDir?: SortDir | null) => {
    setSortRules((prev) => togglePartnerSortRules(prev, key, explicitDir));
  }, []);

  // Lọc nhanh trên client theo ô tìm kiếm + sắp xếp đa cột
  const filteredItems = useMemo(() => {
    const q = searchKeyword.trim().toLowerCase();
    const base = !q
      ? items
      : items.filter(
          (it) =>
            (it.maSoThe || '').toLowerCase().includes(q) ||
            (it.diemDi || '').toLowerCase().includes(q) ||
            (it.diemDen || '').toLowerCase().includes(q) ||
            (it.soTai || '').toLowerCase().includes(q) ||
            (it.loaiXe || '').toLowerCase().includes(q) ||
            (it.phanLoaiCuoc || it.ghiChu || 'Cuốc thường').toLowerCase().includes(q) ||
            String(it.soCho || '').includes(q)
        );
    if (sortRules.length === 0) return base;
    return [...base].sort((a, b) => {
      for (const rule of sortRules) {
        let cmp = 0;
        switch (rule.key) {
          case 'ngay':
            cmp = comparePartnerSortValues(a.ngay, b.ngay, rule.dir, 'date');
            break;
          case 'maSoThe':
            cmp = comparePartnerSortValues(a.maSoThe, b.maSoThe, rule.dir);
            break;
          case 'diemDi':
            cmp = comparePartnerSortValues(a.diemDi, b.diemDi, rule.dir);
            break;
          case 'diemDen':
            cmp = comparePartnerSortValues(a.diemDen, b.diemDen, rule.dir);
            break;
          case 'soTai':
            cmp = comparePartnerSortValues(a.soTai, b.soTai, rule.dir);
            break;
          case 'soCho':
            cmp = comparePartnerSortValues(a.soCho, b.soCho, rule.dir, 'num');
            break;
          case 'giaHopDong':
            cmp = comparePartnerSortValues(a.giaHopDong, b.giaHopDong, rule.dir, 'num');
            break;
          case 'giaChuaThue':
            cmp = comparePartnerSortValues(a.giaChuaThue, b.giaChuaThue, rule.dir, 'num');
            break;
          case 'vat':
            cmp = comparePartnerSortValues(a.vat, b.vat, rule.dir, 'num');
            break;
          case 'soTienChietKhau':
            cmp = comparePartnerSortValues(a.soTienChietKhau, b.soTienChietKhau, rule.dir, 'num');
            break;
          case 'tongPhaiThu':
            cmp = comparePartnerSortValues(a.tongPhaiThu, b.tongPhaiThu, rule.dir, 'num');
            break;
          case 'loaiXe':
            cmp = comparePartnerSortValues(a.loaiXe, b.loaiXe, rule.dir);
            break;
          case 'ghiChu':
            cmp = comparePartnerSortValues(
              a.phanLoaiCuoc || a.ghiChu || 'Cuốc thường',
              b.phanLoaiCuoc || b.ghiChu || 'Cuốc thường',
              rule.dir
            );
            break;
          default:
            break;
        }
        if (cmp !== 0) return cmp;
      }
      return 0;
    });
  }, [items, searchKeyword, sortRules]);

  // Tính tổng cộng
  const totals = useMemo(() => {
    return filteredItems.reduce(
      (acc, cur) => {
        acc.soChuyen += 1;
        acc.giaHopDong += Number(cur.giaHopDong || 0);
        acc.giaChuaThue += Number(cur.giaChuaThue || 0);
        acc.vat += Number(cur.vat || 0);
        acc.soTienChietKhau += Number(cur.soTienChietKhau || 0);
        acc.tongPhaiThu += Number(cur.tongPhaiThu || 0);
        return acc;
      },
      {
        soChuyen: 0,
        giaHopDong: 0,
        giaChuaThue: 0,
        vat: 0,
        soTienChietKhau: 0,
        tongPhaiThu: 0,
      }
    );
  }, [filteredItems]);

  // Chọn nhanh khoảng thời gian
  const applyQuickRange = (type: 'THIS_MONTH' | 'LAST_MONTH' | 'LAST_7_DAYS' | 'TODAY') => {
    const now = new Date();
    const toYMD = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };

    if (type === 'TODAY') {
      const s = toYMD(now);
      setTuNgay(s);
      setDenNgay(s);
    } else if (type === 'LAST_7_DAYS') {
      const past = new Date(now);
      past.setDate(now.getDate() - 6);
      setTuNgay(toYMD(past));
      setDenNgay(toYMD(now));
    } else if (type === 'THIS_MONTH') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      setTuNgay(toYMD(start));
      setDenNgay(toYMD(now));
    } else if (type === 'LAST_MONTH') {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const end = new Date(now.getFullYear(), now.getMonth(), 0);
      setTuNgay(toYMD(start));
      setDenNgay(toYMD(end));
    }
  };

  // Xuất file Excel đối chiếu công nợ chuẩn 13 cột
  const handleExportExcel = () => {
    if (!congTy || filteredItems.length === 0) return;

    const headerRows: any[][] = [
      ['TẬP ĐOÀN NAM THẮNG - BẢNG ĐỐI CHIẾU SỐ LIỆU CÔNG NỢ TAXI TRẢ SAU'],
      [`Công ty đối tác: ${congTy.tenCongTyDoiTac}`],
      [
        `Khách sạn: ${congTy.tenKhachSan || '-'}   |   Mã số thuế: ${congTy.maSoThue || '-'}   |   Chiết khấu HĐ: ${congTy.phanTramChietKhau}%   |   Thuế VAT: ${congTy.phanTramThue}%`,
      ],
      [`Kỳ đối soát: Từ ngày ${formatDateVN(tuNgay)} đến ngày ${formatDateVN(denNgay)}`],
      [],
      [
        'STT',
        'Ngày',
        'Mã số thẻ',
        'Điểm đi',
        'Điểm đến',
        'Số tài',
        'Số chỗ',
        'Giá Hợp Đồng (bao gồm VAT)',
        'Giá HĐ Trước Thuế',
        'VAT',
        'Số tiền chiết khấu',
        'Tổng phải thu',
        'Loại Xe',
        'Ghi chú',
      ],
    ];

    const dataRows = filteredItems.map((it, idx) => [
      idx + 1,
      formatDateVN(it.ngay),
      it.maSoThe,
      it.diemDi,
      it.diemDen,
      it.soTai,
      `${it.soCho} chỗ`,
      it.giaHopDong,
      it.giaChuaThue,
      it.vat,
      it.soTienChietKhau,
      it.tongPhaiThu,
      it.loaiXe || '-',
      it.phanLoaiCuoc === 'Cuốc hành lý'
        ? 'Cuốc hành lý'
        : it.phanLoaiCuoc === 'Cuốc hành khách'
        ? 'Cuốc hành khách'
        : 'Cuốc thường',
    ]);

    const totalRow = [
      '',
      `TỔNG CỘNG (${totals.soChuyen} chuyến)`,
      '',
      '',
      '',
      '',
      '',
      totals.giaHopDong,
      totals.giaChuaThue,
      totals.vat,
      totals.soTienChietKhau,
      totals.tongPhaiThu,
      '',
      '',
    ];

    const ws = XLSX.utils.aoa_to_sheet([...headerRows, ...dataRows, totalRow]);
    ws['!cols'] = [
      { wch: 6 },
      { wch: 13 },
      { wch: 14 },
      { wch: 24 },
      { wch: 24 },
      { wch: 12 },
      { wch: 10 },
      { wch: 24 },
      { wch: 18 },
      { wch: 14 },
      { wch: 18 },
      { wch: 18 },
      { wch: 20 },
      { wch: 16 },
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'CongNoTraSau');

    const safeName = (congTy.tenKhachSan || congTy.tenCongTyDoiTac || 'DoiTac')
      .replace(/[\\/:*?"<>|]/g, '_')
      .slice(0, 40);
    XLSX.writeFile(wb, `BangKeCongNo_${safeName}_${tuNgay}_${denNgay}.xlsx`);
  };

  if (errorMsg && !congTy && !isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-2xl border border-rose-200 shadow-lg p-6 text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
            <AlertCircle size={26} />
          </div>
          <h1 className="text-base font-extrabold text-slate-900">Không thể truy cập bảng công nợ</h1>
          <p className="text-xs text-slate-600 leading-relaxed">{errorMsg}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F7F2] text-slate-900 flex flex-col">
      {/* Top Banner Nam Thắng Group */}
      <header className="bg-white border-b border-slate-200 shadow-xs sticky top-0 z-20">
        <div className="max-w-[1440px] mx-auto px-4 py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/images/logo-nam-thang.png"
              alt="Nam Thắng Group"
              className="h-10 w-auto object-contain"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-[#E8F5E9] text-[#2E7D32] border border-[#C8E6C9]">
                  Cổng thông tin đối tác
                </span>
                <span className="text-xs text-slate-400 hidden sm:inline">•</span>
                <span className="text-xs font-semibold text-slate-600 hidden sm:inline">
                  Số liệu cập nhật trực tuyến
                </span>
              </div>
              <h1 className="text-sm sm:text-base font-extrabold text-slate-900 mt-0.5">
                BẢNG THEO DÕI & ĐỐI CHIẾU SỐ LIỆU CÔNG NỢ TAXI TRẢ SAU
              </h1>
            </div>
          </div>

          {congTy && (
            <div className="flex flex-wrap items-center gap-2 bg-[#F9FBF7] border border-[#DCEDC8] rounded-xl px-3.5 py-2">
              <Building2 size={18} className="text-[#558B2F] shrink-0" />
              <div className="text-xs">
                <div className="font-extrabold text-slate-900 uppercase">{congTy.tenCongTyDoiTac}</div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600 mt-0.5">
                  {congTy.tenKhachSan && (
                    <span className="font-bold text-blue-800 flex items-center gap-1">
                      <Hotel size={12} /> {congTy.tenKhachSan}
                    </span>
                  )}
                  {congTy.maSoThue && <span>MST: <b>{congTy.maSoThue}</b></span>}
                  <span>
                    Chiết khấu HĐ: <b className="text-purple-700">{congTy.phanTramChietKhau}%</b>
                  </span>
                  <span>
                    VAT: <b className="text-amber-700">{congTy.phanTramThue}%</b>
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 py-4 space-y-3.5 flex flex-col">
        {/* Filter Bar */}
        <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-2xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5">
              <Calendar size={14} className="text-[#558B2F]" />
              <span className="text-xs font-bold text-slate-700">Từ ngày:</span>
              <input
                type="date"
                value={tuNgay}
                onChange={(e) => setTuNgay(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:border-[#8BC34A]"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-slate-700">Đến ngày:</span>
              <input
                type="date"
                value={denNgay}
                onChange={(e) => setDenNgay(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:border-[#8BC34A]"
              />
            </div>

            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
              <button
                type="button"
                onClick={() => applyQuickRange('THIS_MONTH')}
                className="px-2 py-1 rounded text-[11px] font-bold text-slate-700 hover:bg-white hover:shadow-2xs transition cursor-pointer"
              >
                Tháng này
              </button>
              <button
                type="button"
                onClick={() => applyQuickRange('LAST_MONTH')}
                className="px-2 py-1 rounded text-[11px] font-bold text-slate-700 hover:bg-white hover:shadow-2xs transition cursor-pointer"
              >
                Tháng trước
              </button>
              <button
                type="button"
                onClick={() => applyQuickRange('LAST_7_DAYS')}
                className="px-2 py-1 rounded text-[11px] font-bold text-slate-700 hover:bg-white hover:shadow-2xs transition cursor-pointer"
              >
                7 ngày qua
              </button>
              <button
                type="button"
                onClick={() => applyQuickRange('TODAY')}
                className="px-2 py-1 rounded text-[11px] font-bold text-slate-700 hover:bg-white hover:shadow-2xs transition cursor-pointer"
              >
                Hôm nay
              </button>
            </div>

            <div className="relative">
              <Search size={14} className="absolute left-2.5 top-2 text-slate-400" />
              <input
                type="text"
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                placeholder="Tìm mã số thẻ, số tài, điểm đi/đến, loại xe..."
                className="h-8 pl-8 pr-3 rounded-lg border border-slate-300 bg-white text-xs w-64 focus:outline-none focus:border-[#8BC34A]"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={fetchData}
              disabled={isLoading}
              className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} className={isLoading ? 'animate-spin text-[#558B2F]' : ''} />
              <span>Làm mới</span>
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              disabled={filteredItems.length === 0}
              className="h-8 px-3.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-2xs cursor-pointer"
            >
              <Download size={14} />
              <span>Xuất Excel đối chiếu</span>
            </button>
          </div>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] font-bold text-slate-500 uppercase">Tổng số chuyến</div>
            <div className="text-lg font-extrabold text-slate-900 mt-0.5">
              {totals.soChuyen} <span className="text-xs font-semibold text-slate-500">chuyến</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] font-bold text-slate-500 uppercase">Giá HĐ (Gồm VAT)</div>
            <div className="text-lg font-extrabold text-blue-900 mt-0.5">
              {formatVND(totals.giaHopDong)} <span className="text-xs font-semibold">đ</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] font-bold text-slate-500 uppercase">Giá HĐ Trước Thuế</div>
            <div className="text-lg font-extrabold text-slate-800 mt-0.5">
              {formatVND(totals.giaChuaThue)} <span className="text-xs font-semibold">đ</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] font-bold text-slate-500 uppercase">Tiền Thuế VAT</div>
            <div className="text-lg font-extrabold text-amber-700 mt-0.5">
              {formatVND(totals.vat)} <span className="text-xs font-semibold">đ</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] font-bold text-slate-500 uppercase">Số Tiền Chiết Khấu</div>
            <div className="text-lg font-extrabold text-rose-600 mt-0.5">
              {formatVND(totals.soTienChietKhau)} <span className="text-xs font-semibold">đ</span>
            </div>
          </div>

          <div className="bg-[#E8F5E9] border border-[#A5D6A7] rounded-xl p-3">
            <div className="text-[11px] font-extrabold text-[#1B5E20] uppercase">Tổng Phải Thu</div>
            <div className="text-lg font-extrabold text-[#1B5E20] mt-0.5">
              {formatVND(totals.tongPhaiThu)} <span className="text-xs font-bold">đ</span>
            </div>
          </div>
        </div>

        {sortRules.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50/80 border border-emerald-200 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 font-bold text-emerald-900">
                <ArrowUpDown size={13} className="text-emerald-700" />
                <span>Đang sắp xếp ({sortRules.length} mục):</span>
              </span>
              {sortRules.map((r, i) => (
                <span
                  key={r.key}
                  className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-white border border-emerald-300 text-slate-800 font-semibold shadow-2xs"
                >
                  <button
                    type="button"
                    onClick={() => handleSort(r.key, r.dir === 'asc' ? 'desc' : 'asc')}
                    className="inline-flex items-center gap-1 cursor-pointer hover:text-emerald-800"
                  >
                    <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-600 text-white text-[10px] font-extrabold">
                      {i + 1}
                    </span>
                    <span>{PARTNER_SORT_LABELS[r.key] || r.key}</span>
                    <span className={`font-extrabold ${r.dir === 'asc' ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {r.dir === 'asc' ? 'A→Z ▲' : 'Z→A ▼'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSort(r.key, null)}
                    className="p-0.5 rounded-full hover:bg-rose-100 text-slate-400 hover:text-rose-600 cursor-pointer"
                    title="Bỏ sắp xếp mục này"
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setSortRules([])}
              className="px-2.5 py-0.5 rounded-md bg-white hover:bg-rose-50 border border-slate-300 hover:border-rose-300 text-slate-700 hover:text-rose-700 font-bold cursor-pointer"
            >
              Bỏ sắp xếp
            </button>
          </div>
        )}

        {/* 13-Column Table */}
        <div className="flex-1 bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden flex flex-col">
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-800 text-white font-bold uppercase text-[11px] sticky top-0 z-10">
                <tr>
                  <th className="py-2.5 px-2.5 text-center w-12">STT</th>
                  <DarkMultiSortTh sortKey="ngay" sortRules={sortRules} onSort={handleSort} className="py-2.5 px-2.5 whitespace-nowrap">
                    Ngày
                  </DarkMultiSortTh>
                  <DarkMultiSortTh sortKey="maSoThe" sortRules={sortRules} onSort={handleSort} align="center" className="py-2.5 px-2.5 text-center whitespace-nowrap">
                    Mã số thẻ
                  </DarkMultiSortTh>
                  <DarkMultiSortTh sortKey="diemDi" sortRules={sortRules} onSort={handleSort} className="py-2.5 px-2.5">
                    Điểm đi
                  </DarkMultiSortTh>
                  <DarkMultiSortTh sortKey="diemDen" sortRules={sortRules} onSort={handleSort} className="py-2.5 px-2.5">
                    Điểm đến
                  </DarkMultiSortTh>
                  <DarkMultiSortTh sortKey="soTai" sortRules={sortRules} onSort={handleSort} align="center" className="py-2.5 px-2.5 text-center whitespace-nowrap">
                    Số tài
                  </DarkMultiSortTh>
                  <DarkMultiSortTh sortKey="soCho" sortRules={sortRules} onSort={handleSort} align="center" className="py-2.5 px-2.5 text-center whitespace-nowrap">
                    Số chỗ
                  </DarkMultiSortTh>
                  <DarkMultiSortTh sortKey="giaHopDong" sortRules={sortRules} onSort={handleSort} align="right" className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    Giá Hợp Đồng (gồm VAT)
                  </DarkMultiSortTh>
                  <DarkMultiSortTh sortKey="giaChuaThue" sortRules={sortRules} onSort={handleSort} align="right" className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    Giá HĐ Trước Thuế
                  </DarkMultiSortTh>
                  <DarkMultiSortTh sortKey="vat" sortRules={sortRules} onSort={handleSort} align="right" className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    VAT
                  </DarkMultiSortTh>
                  <DarkMultiSortTh sortKey="soTienChietKhau" sortRules={sortRules} onSort={handleSort} align="right" className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    Số tiền chiết khấu
                  </DarkMultiSortTh>
                  <DarkMultiSortTh sortKey="tongPhaiThu" sortRules={sortRules} onSort={handleSort} align="right" className="py-2.5 px-2.5 text-right bg-emerald-900 text-[#A5D6A7] whitespace-nowrap">
                    Tổng phải thu
                  </DarkMultiSortTh>
                  <DarkMultiSortTh sortKey="loaiXe" sortRules={sortRules} onSort={handleSort} className="py-2.5 px-3 whitespace-nowrap">
                    Loại Xe
                  </DarkMultiSortTh>
                  <DarkMultiSortTh sortKey="ghiChu" sortRules={sortRules} onSort={handleSort} align="center" className="py-2.5 px-3 text-center whitespace-nowrap">
                    Ghi chú
                  </DarkMultiSortTh>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {isLoading ? (
                  <tr>
                    <td colSpan={14} className="py-16 text-center text-slate-500 text-xs font-semibold">
                      <RefreshCw size={20} className="animate-spin mx-auto mb-2 text-[#558B2F]" />
                      Đang tải số liệu công nợ trả sau...
                    </td>
                  </tr>
                ) : filteredItems.length === 0 ? (
                  <tr>
                    <td colSpan={14} className="py-16 text-center text-slate-400 text-xs">
                      Không có chuyến xe công nợ trả sau nào trong khoảng thời gian từ{' '}
                      <b>{formatDateVN(tuNgay)}</b> đến <b>{formatDateVN(denNgay)}</b>.
                    </td>
                  </tr>
                ) : (
                  filteredItems.map((item, idx) => (
                    <tr
                      key={item.id}
                      className="hover:bg-[#F1F8E9]/70 transition-colors odd:bg-white even:bg-slate-50/50"
                    >
                      <td className="py-2 px-2.5 text-center font-semibold text-slate-500">{idx + 1}</td>
                      <td className="py-2 px-2.5 font-bold text-slate-800 whitespace-nowrap">
                        {formatDateVN(item.ngay)}
                      </td>
                      <td className="py-2 px-2.5 text-center">
                        <span className="inline-block px-2 py-0.5 rounded bg-slate-100 border border-slate-300 font-mono font-bold text-slate-900">
                          {item.maSoThe}
                        </span>
                      </td>
                      <td className="py-2 px-2.5 font-semibold text-slate-800">{item.diemDi}</td>
                      <td className="py-2 px-2.5 font-semibold text-slate-800">{item.diemDen}</td>
                      <td className="py-2 px-2.5 text-center font-extrabold text-blue-900 whitespace-nowrap">
                        {item.soTai}
                      </td>
                      <td className="py-2 px-2.5 text-center font-bold text-slate-700 whitespace-nowrap">
                        {item.soCho} chỗ
                      </td>
                      <td className="py-2 px-2.5 text-right font-bold text-blue-900 whitespace-nowrap">
                        {formatVND(item.giaHopDong)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-semibold text-slate-700 whitespace-nowrap">
                        {formatVND(item.giaChuaThue)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-semibold text-amber-700 whitespace-nowrap">
                        {formatVND(item.vat)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-semibold text-rose-600 whitespace-nowrap">
                        {formatVND(item.soTienChietKhau)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-extrabold bg-emerald-50/70 text-emerald-900 whitespace-nowrap">
                        {formatVND(item.tongPhaiThu)}
                      </td>
                      <td className="py-2 px-3 font-semibold text-slate-700 whitespace-nowrap">
                        {item.loaiXe ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 text-[11px] font-bold">
                            <Car size={12} className="text-[#558B2F]" />
                            {item.loaiXe}
                          </span>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        {item.phanLoaiCuoc === 'Cuốc hành lý' ? (
                          <span className="inline-block px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold">
                            Cuốc hành lý
                          </span>
                        ) : item.phanLoaiCuoc === 'Cuốc hành khách' ? (
                          <span className="inline-block px-2 py-0.5 rounded-full bg-sky-100 text-sky-900 border border-sky-300 text-[11px] font-bold">
                            Cuốc hành khách
                          </span>
                        ) : (
                          <span className="inline-block px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-300 text-[11px] font-semibold">
                            Cuốc thường
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {filteredItems.length > 0 && (
                <tfoot className="bg-slate-900 text-white font-extrabold text-xs sticky bottom-0 z-10">
                  <tr>
                    <td colSpan={7} className="py-2.5 px-3 text-right uppercase tracking-wider">
                      TỔNG CỘNG ({totals.soChuyen} chuyến):
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-sky-300 whitespace-nowrap">
                      {formatVND(totals.giaHopDong)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-slate-200 whitespace-nowrap">
                      {formatVND(totals.giaChuaThue)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-amber-300 whitespace-nowrap">
                      {formatVND(totals.vat)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-rose-300 whitespace-nowrap">
                      {formatVND(totals.soTienChietKhau)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-[#8BC34A] text-sm whitespace-nowrap">
                      {formatVND(totals.tongPhaiThu)}
                    </td>
                    <td colSpan={2}></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      </main>
    </div>
  );
}

