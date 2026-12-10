'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Building2,
  FileSpreadsheet,
  CreditCard,
  QrCode,
  Ticket,
  Route,
  Calculator,
  Plus,
  Edit3,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Search,
  RefreshCw,
  Download,
  Archive,
  Car,
  Hotel,
  Receipt,
  Check,
  X,
  ArrowRight,
  Info,
  Copy,
  ExternalLink,
  Link2,
  ChevronUp,
  ChevronDown,
  ArrowUpDown,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import XLSXStyle from 'xlsx-js-style';
import { buildZipArchive, ZipFileEntry } from '@/lib/zipBuilder';
import { TaiKhoanRecord } from '@/types/quanly';
import { useConfirm } from '@/components/ui';
import { formatNumericInputVN, parseNumericInputVN } from '@/lib/dateTimeUtils';

export interface CongTyDoiTac {
  id: number;
  tenCongTyDoiTac: string;
  tenKhachSan: string | null;
  maSoThue: string | null;
  diaChi: string | null;
  phanTramChietKhau: number;
  phanTramThue: number;
  ghiChu: string | null;
  shareToken?: string | null;
  trangThai: number;
}

export interface GiaHopDong {
  id: number;
  congTyDoiTacId: number;
  tenCongTyDoiTac?: string;
  tenKhachSan?: string;
  diemDi: string;
  diemDen: string;
  gia4Cho: number;
  gia7Cho: number;
  isGiaTheoBienLai: boolean;
  isHaiChieu?: boolean;
  ghiChu: string | null;
}

export interface TheDoiTac {
  id: number;
  congTyDoiTacId: number;
  tenCongTyDoiTac?: string;
  tenKhachSan?: string;
  loaiThe: 'QRCODE' | 'GIAY';
  maSoQr: string | null;
  tuSo: number | null;
  denSo: number | null;
  ghiChu: string | null;
}

export interface PhieuCongNoTraSau {
  id: number;
  ngay: string;
  congTyDoiTacId: number;
  tenCongTyDoiTac: string;
  tenCongTyDoiTacDisplay?: string | null;
  tenKhachSan: string | null;
  tenKhachSanDisplay?: string | null;
  loaiThe: 'QRCODE' | 'GIAY';
  maSoThe: string;
  diemDi: string;
  diemDen: string;
  coTrongHopDong: boolean;
  giaHopDongId: number | null;
  soHieuXe: string;
  bienKiemSoat: string | null;
  soCho: number;
  soTienBienLai: number;
  giaHopDong: number;
  chenhLech: number;
  phanTramThue: number;
  giaChuaThue: number;
  phanTramChietKhau: number;
  soTienChietKhau: number;
  tongPhaiThu: number;
  phanLoaiCuoc?: 'Cuốc thường' | 'Cuốc hành lý' | string | null;
  maSoThue?: string | null;
  diaChi?: string | null;
  loaiXe?: string | null;
  ghiChu: string | null;
  nguoiTao: string | null;
}

export interface PhuongTienOption {
  soTai: string;
  bks: string;
  soCho: number;
  tenCongTy: string;
}

interface QuanLyCongNoTraSauProps {
  currentUser?: TaiKhoanRecord | null;
  ngayDoiSoatProp?: string;
}

function normalizeRouteText(s: string | null | undefined): string {
  return String(s || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function formatVND(val: number | null | undefined): string {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('vi-VN');
}

function normalizeDateYMD(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const raw = String(dateStr).trim();
  // Nếu đã là YYYY-MM-DD chuẩn
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  // Nếu là chuỗi ISO có T17:00:00.000Z (do lệch múi giờ +07:00 sang UTC)
  if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) {
    const dt = new Date(raw);
    if (!Number.isNaN(dt.getTime())) {
      // Chuyển về giờ Việt Nam (+7) để lấy đúng ngày lịch
      const vnTime = new Date(dt.getTime() + 7 * 60 * 60 * 1000);
      return vnTime.toISOString().slice(0, 10);
    }
  }
  return raw.slice(0, 10);
}

function formatDateVN(dateStr: string | null | undefined): string {
  const clean = normalizeDateYMD(dateStr);
  if (!clean) return '';
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

type SortDir = 'asc' | 'desc';

interface MultiSortRule {
  key: string;
  dir: SortDir;
}

const viNaturalCollator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });

function compareMultiSortValues(
  rawA: string | number | boolean | null | undefined,
  rawB: string | number | boolean | null | undefined,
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

  const strA = kind === 'date' ? normalizeDateYMD(String(rawA ?? '')) : String(rawA ?? '').trim();
  const strB = kind === 'date' ? normalizeDateYMD(String(rawB ?? '')) : String(rawB ?? '').trim();

  const emptyA = !strA || strA === '-';
  const emptyB = !strB || strB === '-';
  if (emptyA && emptyB) return 0;
  if (emptyA) return 1;
  if (emptyB) return -1;

  const cmp = kind === 'date' ? strA.localeCompare(strB) : viNaturalCollator.compare(strA, strB);
  return dir === 'asc' ? cmp : -cmp;
}

function toggleMultiSortRules(
  prev: MultiSortRule[],
  key: string,
  explicitDir?: SortDir | null
): MultiSortRule[] {
  const idx = prev.findIndex((r) => r.key === key);
  if (explicitDir !== undefined) {
    if (explicitDir === null) {
      return prev.filter((r) => r.key !== key);
    }
    if (idx >= 0) {
      return prev.map((r, i) => (i === idx ? { ...r, dir: explicitDir } : r));
    }
    return [...prev, { key, dir: explicitDir }];
  }

  if (idx < 0) {
    return [...prev, { key, dir: 'asc' }];
  }
  if (prev[idx].dir === 'asc') {
    return prev.map((r, i) => (i === idx ? { ...r, dir: 'desc' } : r));
  }
  return prev.filter((_, i) => i !== idx);
}

interface MultiSortThProps {
  sortKey: string;
  sortRules: MultiSortRule[];
  onSort: (key: string, explicitDir?: SortDir | null) => void;
  align?: 'left' | 'center' | 'right';
  className?: string;
  title?: string;
  children: React.ReactNode;
}

function MultiSortTh({
  sortKey,
  sortRules,
  onSort,
  align = 'left',
  className = '',
  title,
  children,
}: MultiSortThProps) {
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
      title={title || 'Bấm để sắp xếp A → Z / Z → A (có thể chọn nhiều cột liên tiếp)'}
      className={`${className} cursor-pointer select-none group/sort hover:bg-slate-200/60 transition-colors ${
        activeRule ? 'bg-emerald-50/70 text-slate-900' : ''
      }`}
    >
      <div className={`flex items-center gap-1 ${justifyCls}`}>
        <span>{children}</span>
        <span className="inline-flex items-center gap-0.5 shrink-0">
          {activeRule && sortRules.length > 1 && (
            <span
              className={`inline-flex items-center justify-center min-w-[14px] h-3.5 px-0.5 rounded-full text-[9px] font-extrabold leading-none ${
                isAsc ? 'bg-emerald-600 text-white' : 'bg-amber-600 text-white'
              }`}
              title={`Ưu tiên sắp xếp thứ ${ruleIdx + 1}`}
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
                isAsc
                  ? 'text-emerald-600 scale-110'
                  : 'text-slate-400/80 group-hover/sort:text-slate-600 hover:!text-emerald-600'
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
                isDesc
                  ? 'text-amber-600 scale-110'
                  : 'text-slate-400/80 group-hover/sort:text-slate-600 hover:!text-amber-600'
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

interface MultiSortBarProps {
  rules: MultiSortRule[];
  labels: Record<string, string>;
  onToggleDir: (key: string, nextDir: SortDir) => void;
  onRemove: (key: string) => void;
  onClearAll: () => void;
}

function MultiSortActiveBar({
  rules,
  labels,
  onToggleDir,
  onRemove,
  onClearAll,
}: MultiSortBarProps) {
  if (rules.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50/70 border border-emerald-200 text-[11px] shrink-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 font-bold text-emerald-900">
          <ArrowUpDown size={12} className="text-emerald-700" />
          <span>Đang sắp xếp ({rules.length} mục):</span>
        </span>
        {rules.map((r, i) => (
          <span
            key={r.key}
            className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-white border border-emerald-300 text-slate-800 font-semibold shadow-2xs"
          >
            <button
              type="button"
              onClick={() => onToggleDir(r.key, r.dir === 'asc' ? 'desc' : 'asc')}
              className="inline-flex items-center gap-1 cursor-pointer hover:text-emerald-800"
              title="Bấm để đảo chiều A → Z / Z → A"
            >
              <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-600 text-white text-[10px] font-extrabold">
                {i + 1}
              </span>
              <span>{labels[r.key] || r.key}</span>
              <span
                className={`font-extrabold ${
                  r.dir === 'asc' ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {r.dir === 'asc' ? 'A→Z ▲' : 'Z→A ▼'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onRemove(r.key)}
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
        onClick={onClearAll}
        className="px-2 py-0.5 rounded-md bg-white hover:bg-rose-50 border border-slate-300 hover:border-rose-300 text-slate-700 hover:text-rose-700 font-bold cursor-pointer transition"
      >
        Bỏ sắp xếp
      </button>
    </div>
  );
}

export default function QuanLyCongNoTraSau({
  currentUser,
  ngayDoiSoatProp,
}: QuanLyCongNoTraSauProps) {
  const { confirm, showAlert } = useConfirm();
  const isCardManagerOnly = currentUser?.vaiTro === 'NHAN_VIEN_QUAN_LY_THE';
  const [subTab, setSubTab] = useState<'NHAP_LIEU' | 'CONG_TY' | 'GIA_HOP_DONG' | 'THE_DOI_TAC'>(
    isCardManagerOnly ? 'CONG_TY' : 'NHAP_LIEU'
  );

  useEffect(() => {
    if (isCardManagerOnly && subTab === 'NHAP_LIEU') {
      setSubTab('CONG_TY');
    }
  }, [isCardManagerOnly, subTab]);

  // Master Data State
  const [congTyList, setCongTyList] = useState<CongTyDoiTac[]>([]);
  const [giaHopDongList, setGiaHopDongList] = useState<GiaHopDong[]>([]);
  const [theDoiTacList, setTheDoiTacList] = useState<TheDoiTac[]>([]);
  const [phieuCongNoList, setPhieuCongNoList] = useState<PhieuCongNoTraSau[]>([]);
  const [phuongTiens, setPhuongTiens] = useState<PhuongTienOption[]>([]);

  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filters for Phieu Cong No
  const todayStr = useMemo(() => {
    if (ngayDoiSoatProp && /^\d{4}-\d{2}-\d{2}$/.test(ngayDoiSoatProp)) {
      return ngayDoiSoatProp;
    }
    return new Date().toISOString().slice(0, 10);
  }, [ngayDoiSoatProp]);

  const [tuNgayFilter, setTuNgayFilter] = useState<string>(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().slice(0, 10);
  });
  const [denNgayFilter, setDenNgayFilter] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [filterCongTyId, setFilterCongTyId] = useState<string>('ALL');
  const [filterLoaiThe, setFilterLoaiThe] = useState<string>('ALL');
  const [filterPhanLoaiCuoc, setFilterPhanLoaiCuoc] = useState<string>('ALL');
  const [searchKeyword, setSearchKeyword] = useState<string>('');

  // ============================================================================
  // 1. STATE FORM NHẬP LIỆU PHIẾU CÔNG NỢ TRẢ SAU
  // ============================================================================
  const [showPhieuForm, setShowPhieuForm] = useState<boolean>(false);
  const [editingPhieuId, setEditingPhieuId] = useState<number | null>(null);
  const [phieuNgay, setPhieuNgay] = useState<string>(todayStr);
  const [phieuLoaiThe, setPhieuLoaiThe] = useState<'QRCODE' | 'GIAY'>('QRCODE');
  const [phieuMaSoThe, setPhieuMaSoThe] = useState<string>('');
  const [phieuCongTyId, setPhieuCongTyId] = useState<string>('');
  const [phieuSelectedRouteId, setPhieuSelectedRouteId] = useState<string>('CUSTOM');
  const [phieuDiemDi, setPhieuDiemDi] = useState<string>('');
  const [phieuDiemDen, setPhieuDiemDen] = useState<string>('');
  const [phieuSoHieuXe, setPhieuSoHieuXe] = useState<string>('');
  const [phieuBienKiemSoat, setPhieuBienKiemSoat] = useState<string>('');
  const [phieuSoCho, setPhieuSoCho] = useState<4 | 7>(4);
  const [phieuSoTienBienLai, setPhieuSoTienBienLai] = useState<string>('');
  const [phieuPhanLoaiCuoc, setPhieuPhanLoaiCuoc] = useState<'Cuốc thường' | 'Cuốc hành lý' | 'Cuốc hành khách'>('Cuốc thường');
  const [phieuGhiChu, setPhieuGhiChu] = useState<string>('');

  // ============================================================================
  // 2. STATE FORM KHAI BÁO CÔNG TY ĐỐI TÁC
  // ============================================================================
  const [editingCongTyId, setEditingCongTyId] = useState<number | null>(null);
  const [ctTenCongTy, setCtTenCongTy] = useState<string>('');
  const [ctTenKhachSan, setCtTenKhachSan] = useState<string>('');
  const [ctMaSoThue, setCtMaSoThue] = useState<string>('');
  const [ctDiaChi, setCtDiaChi] = useState<string>('');
  const [ctPhanTramChietKhau, setCtPhanTramChietKhau] = useState<string>('0');
  const [ctPhanTramThue, setCtPhanTramThue] = useState<string>('8');
  const [ctGhiChu, setCtGhiChu] = useState<string>('');
  const [searchCongTyTab, setSearchCongTyTab] = useState<string>('');

  // ============================================================================
  // 3. STATE FORM KHAI BÁO GIÁ HỢP ĐỒNG
  // ============================================================================
  const [editingGiaHdId, setEditingGiaHdId] = useState<number | null>(null);
  const [ghdCongTyId, setGhdCongTyId] = useState<string>('');
  const [ghdDiemDi, setGhdDiemDi] = useState<string>('');
  const [ghdDiemDen, setGhdDiemDen] = useState<string>('');
  const [ghdGia4Cho, setGhdGia4Cho] = useState<string>('');
  const [ghdGia7Cho, setGhdGia7Cho] = useState<string>('');
  const [ghdIsGiaTheoBienLai, setGhdIsGiaTheoBienLai] = useState<boolean>(false);
  const [ghdIsHaiChieu, setGhdIsHaiChieu] = useState<boolean>(false);
  const [ghdGhiChu, setGhdGhiChu] = useState<string>('');
  const [filterGiaHdCongTyId, setFilterGiaHdCongTyId] = useState<string>('ALL');
  const [searchGiaHdTab, setSearchGiaHdTab] = useState<string>('');

  // ============================================================================
  // 4. STATE FORM KHAI BÁO THẺ CÔNG TY (QRCODE 4 SỐ / THẺ GIẤY TỪ SỐ - ĐẾN SỐ)
  // ============================================================================
  const [editingTheId, setEditingTheId] = useState<number | null>(null);
  const [theCongTyId, setTheCongTyId] = useState<string>('');
  const [theLoaiThe, setTheLoaiThe] = useState<'QRCODE' | 'GIAY'>('QRCODE');
  const [theMaSoQr, setTheMaSoQr] = useState<string>('');
  const [theTuSo, setTheTuSo] = useState<string>('');
  const [theDenSo, setTheDenSo] = useState<string>('');
  const [theGhiChu, setTheGhiChu] = useState<string>('');
  const [searchTheTab, setSearchTheTab] = useState<string>('');
  const [filterTheCongTyId, setFilterTheCongTyId] = useState<string>('ALL');

  const showNotice = (type: 'success' | 'error', text: string) => {
    setFeedback({ type, text });
    setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  };

  // Fetch master data + initial phieu list
  const phieuReqIdRef = useRef(0);

  const fetchCongNoData = useCallback(async () => {
    const reqId = ++phieuReqIdRef.current;
    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('type', 'all');
      if (tuNgayFilter) params.set('tuNgay', tuNgayFilter);
      if (denNgayFilter) params.set('denNgay', denNgayFilter);
      if (filterCongTyId && filterCongTyId !== 'ALL') params.set('congTyId', filterCongTyId);
      if (filterLoaiThe && filterLoaiThe !== 'ALL') params.set('loaiThe', filterLoaiThe);
      if (searchKeyword.trim()) params.set('search', searchKeyword.trim());

      const res = await fetch(`/api/cong-no-tra-sau?${params.toString()}`);
      const json = await res.json();
      if (json.success) {
        const d = json.data || json;
        setCongTyList(d.congTyList || []);
        setGiaHopDongList(d.giaHopDongList || []);
        setTheDoiTacList(d.theDoiTacList || []);
        setPhuongTiens(d.phuongTiens || []);
        if (reqId === phieuReqIdRef.current) {
          setPhieuCongNoList(d.phieuCongNoList || d.phieuList || []);
        }
      } else {
        showNotice('error', json.error || 'Không thể tải dữ liệu công nợ trả sau');
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'Lỗi kết nối máy chủ khi tải công nợ trả sau');
    } finally {
      if (reqId === phieuReqIdRef.current) {
        setIsLoading(false);
      }
    }
  }, [tuNgayFilter, denNgayFilter, filterCongTyId, filterLoaiThe, searchKeyword]);

  // Fast fetch only phieuCongNoList when filters change
  const fetchPhieuListOnly = useCallback(async () => {
    const reqId = ++phieuReqIdRef.current;
    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('type', 'phieu');
      if (tuNgayFilter) params.set('tuNgay', tuNgayFilter);
      if (denNgayFilter) params.set('denNgay', denNgayFilter);
      if (filterCongTyId && filterCongTyId !== 'ALL') params.set('congTyId', filterCongTyId);
      if (filterLoaiThe && filterLoaiThe !== 'ALL') params.set('loaiThe', filterLoaiThe);
      if (searchKeyword.trim()) params.set('search', searchKeyword.trim());

      const res = await fetch(`/api/cong-no-tra-sau?${params.toString()}`);
      const json = await res.json();
      if (reqId !== phieuReqIdRef.current) return;
      if (json.success) {
        const d = json.data || json;
        setPhieuCongNoList(d.phieuCongNoList || d.phieuList || []);
      } else {
        showNotice('error', json.error || 'Không thể lọc danh sách phiếu công nợ');
      }
    } catch (err: any) {
      if (reqId === phieuReqIdRef.current) {
        showNotice('error', err?.message || 'Lỗi kết nối khi lọc danh sách công nợ');
      }
    } finally {
      if (reqId === phieuReqIdRef.current) {
        setIsLoading(false);
      }
    }
  }, [tuNgayFilter, denNgayFilter, filterCongTyId, filterLoaiThe, searchKeyword]);

  const hasLoadedMasterRef = useRef(false);
  useEffect(() => {
    if (!hasLoadedMasterRef.current) {
      hasLoadedMasterRef.current = true;
      fetchCongNoData();
    } else {
      fetchPhieuListOnly();
    }
  }, [fetchCongNoData, fetchPhieuListOnly]);

  // ============================================================================
  // LOGIC TỰ ĐỘNG TRA CỨU THẺ -> CÔNG TY -> KHÁCH SẠN & TÍNH TOÁN CÔNG NỢ
  // ============================================================================
  const matchedCardRecord = useMemo(() => {
    const rawCode = phieuMaSoThe.trim();
    if (!rawCode) return null;
    if (phieuLoaiThe === 'QRCODE') {
      return theDoiTacList.find((t) => t.loaiThe === 'QRCODE' && String(t.maSoQr || '').trim() === rawCode) || null;
    } else {
      const num = Number(rawCode);
      if (!Number.isInteger(num)) return null;
      return (
        theDoiTacList.find(
          (t) =>
            t.loaiThe === 'GIAY' &&
            t.tuSo !== null &&
            t.denSo !== null &&
            num >= Number(t.tuSo) &&
            num <= Number(t.denSo)
        ) || null
      );
    }
  }, [phieuMaSoThe, phieuLoaiThe, theDoiTacList]);

  // Helper lấy tên khách sạn mặc định của công ty để điền sẵn vào Điểm đi
  const applyDefaultHotelPointForPhieu = (congTyIdStr: string) => {
    const cty = congTyList.find((c) => String(c.id) === String(congTyIdStr));
    if (!cty) return;
    const defaultPoint = (cty.tenKhachSan || cty.tenCongTyDoiTac || '').trim();
    if (!defaultPoint) return;
    // Nếu chưa đang sửa phiếu cũ, tự động để sẵn tên khách sạn vào Điểm đi
    if (!editingPhieuId) {
      setPhieuDiemDi(defaultPoint);
    }
  };

  // Handler when user changes Ma So The -> auto-fill company if matched
  const handleMaSoTheChange = (val: string) => {
    setPhieuMaSoThe(val);
    const trimmed = val.trim();
    if (!trimmed) return;

    if (phieuLoaiThe === 'QRCODE') {
      const found = theDoiTacList.find(
        (t) => t.loaiThe === 'QRCODE' && String(t.maSoQr || '').trim() === trimmed
      );
      if (found) {
        const cid = String(found.congTyDoiTacId);
        setPhieuCongTyId(cid);
        applyDefaultHotelPointForPhieu(cid);
      }
    } else {
      const num = Number(trimmed);
      if (Number.isInteger(num)) {
        const found = theDoiTacList.find(
          (t) =>
            t.loaiThe === 'GIAY' &&
            t.tuSo !== null &&
            t.denSo !== null &&
            num >= Number(t.tuSo) &&
            num <= Number(t.denSo)
        );
        if (found) {
          const cid = String(found.congTyDoiTacId);
          setPhieuCongTyId(cid);
          applyDefaultHotelPointForPhieu(cid);
        }
      }
    }
  };

  // Selected Company Object
  const selectedCongTy = useMemo(() => {
    if (!phieuCongTyId) return null;
    return congTyList.find((c) => c.id === Number(phieuCongTyId)) || null;
  }, [phieuCongTyId, congTyList]);

  // Routes declared for selected Company
  const companyRoutes = useMemo(() => {
    if (!selectedCongTy) return [];
    return giaHopDongList.filter((g) => g.congTyDoiTacId === selectedCongTy.id);
  }, [selectedCongTy, giaHopDongList]);

  // Match route (Điểm đi - Điểm đến) against selected company's contracts (chỉ áp dụng chiều ngược nếu lộ trình có tick 2 chiều)
  const matchedContractRoute = useMemo(() => {
    if (!selectedCongTy) return null;
    const normDi = normalizeRouteText(phieuDiemDi);
    const normDen = normalizeRouteText(phieuDiemDen);
    if (!normDi || !normDen) return null;
    return (
      companyRoutes.find(
        (r) =>
          (normalizeRouteText(r.diemDi) === normDi && normalizeRouteText(r.diemDen) === normDen) ||
          (Boolean(r.isHaiChieu) &&
            normalizeRouteText(r.diemDi) === normDen &&
            normalizeRouteText(r.diemDen) === normDi)
      ) || null
    );
  }, [selectedCongTy, companyRoutes, phieuDiemDi, phieuDiemDen]);

  // Handle vehicle input change -> auto fill BKS & seat count
  const handleSoHieuXeChange = (val: string) => {
    setPhieuSoHieuXe(val);
    const trimmed = val.trim().toUpperCase();
    if (!trimmed) return;
    const foundVehicle = phuongTiens.find(
      (pt) => pt.soTai.toUpperCase() === trimmed || pt.bks.toUpperCase() === trimmed
    );
    if (foundVehicle) {
      setPhieuBienKiemSoat(foundVehicle.bks || '');
      setPhieuSoCho(foundVehicle.soCho >= 7 ? 7 : 4);
    }
  };

  // Live calculation preview
  const liveCalc = useMemo(() => {
    const soTienBienLaiNum = Math.max(0, Number(String(phieuSoTienBienLai).replace(/[^\d.-]/g, '')) || 0);
    const phanTramThue = selectedCongTy ? Number(selectedCongTy.phanTramThue || 0) : 0;
    const phanTramChietKhau = selectedCongTy ? Number(selectedCongTy.phanTramChietKhau || 0) : 0;

    const coTrongHopDong = Boolean(matchedContractRoute);
    const isGiaTheoBienLai = matchedContractRoute ? Boolean(matchedContractRoute.isGiaTheoBienLai) : true;
    const gia4ChoHd = matchedContractRoute ? Number(matchedContractRoute.gia4Cho || 0) : 0;
    const gia7ChoHd = matchedContractRoute ? Number(matchedContractRoute.gia7Cho || 0) : 0;

    let giaHopDong = soTienBienLaiNum;
    if (coTrongHopDong && !isGiaTheoBienLai) {
      giaHopDong = phieuSoCho === 7 ? gia7ChoHd : gia4ChoHd;
    }

    const chenhLech = soTienBienLaiNum - giaHopDong;

    let heSoThue = 1;
    if (phanTramThue > 0) {
      heSoThue = phanTramThue > 2 ? 1 + phanTramThue / 100 : phanTramThue;
    }
    const giaChuaThue = heSoThue > 0 ? Math.round(giaHopDong / heSoThue) : giaHopDong;
    const soTienChietKhau = Math.round((giaChuaThue * phanTramChietKhau) / 100);
    const tongPhaiThu = giaHopDong - soTienChietKhau;

    return {
      coTrongHopDong,
      isGiaTheoBienLai,
      soTienBienLai: soTienBienLaiNum,
      giaHopDong,
      chenhLech,
      phanTramThue,
      giaChuaThue,
      phanTramChietKhau,
      soTienChietKhau,
      tongPhaiThu,
    };
  }, [phieuSoTienBienLai, selectedCongTy, matchedContractRoute, phieuSoCho]);

  // Reset Phieu form
  const resetPhieuForm = () => {
    setEditingPhieuId(null);
    setPhieuMaSoThe('');
    setPhieuSelectedRouteId('CUSTOM');
    setPhieuDiemDi('');
    setPhieuDiemDen('');
    setPhieuSoHieuXe('');
    setPhieuBienKiemSoat('');
    setPhieuSoCho(4);
    setPhieuSoTienBienLai('');
    setPhieuPhanLoaiCuoc('Cuốc thường');
    setPhieuGhiChu('');
  };

  // Submit Phieu Cong No (Create or Update)
  const handleSubmitPhieu = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phieuCongTyId) {
      showNotice('error', 'Vui lòng chọn Công ty đối tác (hoặc nhập mã thẻ hợp lệ)!');
      return;
    }
    if (!phieuMaSoThe.trim()) {
      showNotice('error', 'Vui lòng nhập Mã số thẻ (QRCode 4 số hoặc Mã số giấy)!');
      return;
    }
    if (phieuLoaiThe === 'QRCODE' && !/^\d{4}$/.test(phieuMaSoThe.trim())) {
      showNotice('error', 'Mã số QRCode phải gồm đúng 4 chữ số (ví dụ: 0125)!');
      return;
    }
    if (!phieuDiemDi.trim() || !phieuDiemDen.trim()) {
      showNotice('error', 'Vui lòng nhập đầy đủ Điểm đi và Điểm đến!');
      return;
    }
    if (!phieuSoHieuXe.trim()) {
      showNotice('error', 'Vui lòng nhập hoặc chọn Số hiệu xe!');
      return;
    }

    setIsSubmitting(true);
    try {
      const method = editingPhieuId ? 'PUT' : 'POST';
      const payload = {
        entity: 'phieu-cong-no',
        id: editingPhieuId,
        ngay: phieuNgay,
        congTyDoiTacId: Number(phieuCongTyId),
        loaiThe: phieuLoaiThe,
        maSoThe: phieuMaSoThe.trim(),
        diemDi: phieuDiemDi.trim(),
        diemDen: phieuDiemDen.trim(),
        coTrongHopDong: liveCalc.coTrongHopDong,
        giaHopDongId: matchedContractRoute ? matchedContractRoute.id : null,
        soHieuXe: phieuSoHieuXe.trim(),
        bienKiemSoat: phieuBienKiemSoat.trim(),
        soCho: phieuSoCho,
        soTienBienLai: liveCalc.soTienBienLai,
        giaHopDong: liveCalc.giaHopDong,
        phanLoaiCuoc: phieuPhanLoaiCuoc,
        ghiChu: phieuGhiChu.trim(),
        nguoiTao: currentUser?.hoTen || currentUser?.tenDangNhap || 'Admin',
      };

      const res = await fetch('/api/cong-no-tra-sau', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (json.success) {
        showNotice('success', json.message || 'Đã lưu phiếu công nợ thành công!');
        resetPhieuForm();
        fetchCongNoData();
      } else {
        showNotice('error', json.error || 'Lỗi khi lưu phiếu công nợ');
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'Lỗi kết nối khi lưu phiếu công nợ');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEditPhieu = (item: PhieuCongNoTraSau) => {
    setEditingPhieuId(item.id);
    setPhieuNgay(normalizeDateYMD(item.ngay));
    setPhieuCongTyId(String(item.congTyDoiTacId));
    setPhieuLoaiThe(item.loaiThe === 'GIAY' ? 'GIAY' : 'QRCODE');
    setPhieuMaSoThe(item.maSoThe || '');
    setPhieuDiemDi(item.diemDi || '');
    setPhieuDiemDen(item.diemDen || '');
    setPhieuSelectedRouteId(item.giaHopDongId ? String(item.giaHopDongId) : 'CUSTOM');
    setPhieuSoHieuXe(item.soHieuXe || '');
    setPhieuBienKiemSoat(item.bienKiemSoat || '');
    setPhieuSoCho(item.soCho === 7 ? 7 : 4);
    setPhieuSoTienBienLai(String(item.soTienBienLai || 0));
    const rawPlc = String(item.phanLoaiCuoc || '').trim();
    setPhieuPhanLoaiCuoc(
      rawPlc === 'Cuốc hành lý'
        ? 'Cuốc hành lý'
        : rawPlc === 'Cuốc hành khách'
        ? 'Cuốc hành khách'
        : 'Cuốc thường'
    );
    setPhieuGhiChu(item.ghiChu || '');
    setShowPhieuForm(true);
    setSubTab('NHAP_LIEU');
  };

  const handleUpdatePhanLoaiPhieu = async (
    item: PhieuCongNoTraSau,
    nextVal: 'Cuốc thường' | 'Cuốc hành lý' | 'Cuốc hành khách'
  ) => {
    const rawCur = String(item.phanLoaiCuoc || '').trim();
    const currentVal =
      rawCur === 'Cuốc hành lý'
        ? 'Cuốc hành lý'
        : rawCur === 'Cuốc hành khách'
        ? 'Cuốc hành khách'
        : 'Cuốc thường';
    if (currentVal === nextVal) return;
    setPhieuCongNoList((prev) =>
      prev.map((p) => (p.id === item.id ? { ...p, phanLoaiCuoc: nextVal } : p))
    );
    try {
      const res = await fetch('/api/cong-no-tra-sau', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'update-phan-loai-cuoc',
          id: item.id,
          phanLoaiCuoc: nextVal,
        }),
      });
      const json = await res.json();
      if (json.success) {
        showNotice('success', `Đã chuyển phiếu #${item.maSoThe} sang "${nextVal}"!`);
      } else {
        setPhieuCongNoList((prev) =>
          prev.map((p) => (p.id === item.id ? { ...p, phanLoaiCuoc: currentVal } : p))
        );
        showNotice('error', json.error || 'Lỗi khi đổi phân loại cuốc');
      }
    } catch (err: any) {
      setPhieuCongNoList((prev) =>
        prev.map((p) => (p.id === item.id ? { ...p, phanLoaiCuoc: currentVal } : p))
      );
      showNotice('error', err?.message || 'Lỗi kết nối');
    }
  };

  const handleDeletePhieu = async (id: number) => {
    const ok = await confirm({
      title: 'Xác nhận xóa phiếu công nợ',
      message: 'Bạn có chắc chắn muốn xóa phiếu công nợ này?',
      confirmLabel: 'Xóa phiếu',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/cong-no-tra-sau?entity=phieu-cong-no&id=${id}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (json.success) {
        showNotice('success', 'Đã xóa phiếu công nợ!');
        fetchCongNoData();
      } else {
        showNotice('error', json.error || 'Không thể xóa phiếu công nợ');
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'Lỗi khi xóa phiếu');
    }
  };

  // ============================================================================
  // HANDLERS CHO TAB 2: KHAI BÁO CÔNG TY ĐỐI TÁC
  // ============================================================================
  const resetCongTyForm = () => {
    setEditingCongTyId(null);
    setCtTenCongTy('');
    setCtTenKhachSan('');
    setCtMaSoThue('');
    setCtDiaChi('');
    setCtPhanTramChietKhau('0');
    setCtPhanTramThue('8');
    setCtGhiChu('');
  };

  const handleSubmitCongTy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ctTenCongTy.trim()) {
      showNotice('error', 'Vui lòng nhập Tên công ty đối tác!');
      return;
    }
    setIsSubmitting(true);
    try {
      const method = editingCongTyId ? 'PUT' : 'POST';
      const res = await fetch('/api/cong-no-tra-sau', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'cong-ty',
          id: editingCongTyId,
          tenCongTyDoiTac: ctTenCongTy.trim(),
          tenKhachSan: ctTenKhachSan.trim(),
          maSoThue: ctMaSoThue.trim(),
          diaChi: ctDiaChi.trim(),
          phanTramChietKhau: Number(ctPhanTramChietKhau) || 0,
          phanTramThue: Number(ctPhanTramThue) || 0,
          ghiChu: ctGhiChu.trim(),
        }),
      });
      const json = await res.json();
      if (json.success) {
        showNotice('success', json.message || 'Đã lưu thông tin công ty đối tác!');
        resetCongTyForm();
        fetchCongNoData();
      } else {
        showNotice('error', json.error || 'Lỗi khi lưu công ty đối tác');
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'Lỗi kết nối máy chủ');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteCongTy = async (id: number, name: string) => {
    const ok = await confirm({
      title: 'Xác nhận xóa công ty đối tác',
      message: `Xóa công ty đối tác "${name}"?`,
      confirmLabel: 'Xóa công ty',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/cong-no-tra-sau?entity=cong-ty&id=${id}`, { method: 'DELETE' });
      const json = await res.json();
      if (json.success) {
        showNotice('success', json.message || 'Đã xóa công ty đối tác!');
        fetchCongNoData();
      } else {
        showNotice('error', json.error || 'Lỗi khi xóa công ty');
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'Lỗi kết nối');
    }
  };

  const handleCopyPartnerLink = async (congTy: CongTyDoiTac) => {
    if (!congTy?.shareToken) {
      showNotice('error', 'Công ty này chưa có mã link đối tác, vui lòng bấm Làm mới!');
      return;
    }
    const url = `${window.location.origin}/tra-cuu-cong-no/${congTy.shareToken}`;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
      } else {
        const textArea = document.createElement('textarea');
        textArea.value = url;
        textArea.style.position = 'fixed';
        textArea.style.left = '-9999px';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
      }
      showNotice(
        'success',
        `Đã sao chép link tra cứu công nợ cố định của "${congTy.tenKhachSan || congTy.tenCongTyDoiTac}"!`
      );
    } catch {
      showNotice('error', 'Không thể sao chép tự động, vui lòng mở link trong tab mới.');
    }
  };

  const handleRegeneratePartnerLink = async (congTy: CongTyDoiTac) => {
    const ok = await confirm({
      title: 'Đổi link cố định mới (Thu hồi link cũ)',
      message: `Bạn có chắc chắn muốn tạo đường link mới cho "${congTy.tenCongTyDoiTac}"? Đường link cũ đã gửi cho đối tác trước đây sẽ bị vô hiệu hóa ngay lập tức.`,
      confirmLabel: 'Tạo link mới',
      variant: 'warning',
    });
    if (!ok) return;
    try {
      const res = await fetch('/api/cong-no-tra-sau', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'regenerate-share-token',
          id: congTy.id,
        }),
      });
      const json = await res.json();
      if (json.success) {
        showNotice('success', json.message || 'Đã tạo link mới và thu hồi link cũ!');
        fetchCongNoData();
      } else {
        showNotice('error', json.error || 'Lỗi khi tạo link mới');
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'Lỗi kết nối máy chủ');
    }
  };

  // ============================================================================
  // HANDLERS CHO TAB 3: KHAI BÁO GIÁ HỢP ĐỒNG
  // ============================================================================
  const resetGiaHdForm = () => {
    setEditingGiaHdId(null);
    const selectedCty = congTyList.find((c) => String(c.id) === String(ghdCongTyId));
    setGhdDiemDi(selectedCty ? (selectedCty.tenKhachSan || selectedCty.tenCongTyDoiTac || '') : '');
    setGhdDiemDen('');
    setGhdGia4Cho('');
    setGhdGia7Cho('');
    setGhdIsGiaTheoBienLai(false);
    setGhdIsHaiChieu(false);
    setGhdGhiChu('');
  };

  const handleSubmitGiaHd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ghdCongTyId) {
      showNotice('error', 'Vui lòng chọn Công ty đối tác!');
      return;
    }
    if (!ghdDiemDi.trim() || !ghdDiemDen.trim()) {
      showNotice('error', 'Vui lòng nhập Điểm đi và Điểm đến của lộ trình hợp đồng!');
      return;
    }
    setIsSubmitting(true);
    try {
      const method = editingGiaHdId ? 'PUT' : 'POST';
      const res = await fetch('/api/cong-no-tra-sau', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'gia-hop-dong',
          id: editingGiaHdId,
          congTyDoiTacId: Number(ghdCongTyId),
          diemDi: ghdDiemDi.trim(),
          diemDen: ghdDiemDen.trim(),
          gia4Cho: ghdIsGiaTheoBienLai ? 0 : Number(String(ghdGia4Cho).replace(/[^\d.-]/g, '')) || 0,
          gia7Cho: ghdIsGiaTheoBienLai ? 0 : Number(String(ghdGia7Cho).replace(/[^\d.-]/g, '')) || 0,
          isGiaTheoBienLai: ghdIsGiaTheoBienLai,
          isHaiChieu: ghdIsHaiChieu,
          ghiChu: ghdGhiChu.trim(),
        }),
      });
      const json = await res.json();
      if (json.success) {
        showNotice('success', json.message || 'Đã lưu giá hợp đồng!');
        resetGiaHdForm();
        fetchCongNoData();
      } else {
        showNotice('error', json.error || 'Lỗi khi lưu giá hợp đồng');
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'Lỗi kết nối máy chủ');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteGiaHd = async (id: number) => {
    const ok = await confirm({
      title: 'Xác nhận xóa lộ trình giá hợp đồng',
      message: 'Bạn có chắc chắn muốn xóa lộ trình giá hợp đồng này?',
      confirmLabel: 'Xóa lộ trình',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/cong-no-tra-sau?entity=gia-hop-dong&id=${id}`, { method: 'DELETE' });
      const json = await res.json();
      if (json.success) {
        showNotice('success', 'Đã xóa lộ trình giá hợp đồng!');
        fetchCongNoData();
      } else {
        showNotice('error', json.error || 'Lỗi khi xóa');
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'Lỗi kết nối');
    }
  };

  // ============================================================================
  // HANDLERS CHO TAB 4: KHAI BÁO THẺ ĐỐI TÁC (QRCODE 4 SỐ / THẺ GIẤY TỪ SỐ - ĐẾN SỐ)
  // ============================================================================
  const resetTheForm = () => {
    setEditingTheId(null);
    setTheMaSoQr('');
    setTheTuSo('');
    setTheDenSo('');
    setTheGhiChu('');
  };

  const handleSubmitThe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!theCongTyId) {
      showNotice('error', 'Vui lòng chọn Công ty đối tác sở hữu thẻ!');
      return;
    }
    if (theLoaiThe === 'QRCODE' && !/^\d{4}$/.test(theMaSoQr.trim())) {
      showNotice('error', 'Mã số QRCode phải cố định đúng 4 chữ số (ví dụ: 0125)!');
      return;
    }
    if (theLoaiThe === 'GIAY') {
      const tu = Number(theTuSo);
      const den = Number(theDenSo);
      if (!Number.isInteger(tu) || !Number.isInteger(den) || tu <= 0 || den < tu) {
        showNotice('error', 'Dải mã số giấy phải là số nguyên dương hợp lệ (ví dụ: Từ số 100 đến số 200)!');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const method = editingTheId ? 'PUT' : 'POST';
      const res = await fetch('/api/cong-no-tra-sau', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'the-doi-tac',
          id: editingTheId,
          congTyDoiTacId: Number(theCongTyId),
          loaiThe: theLoaiThe,
          maSoQr: theLoaiThe === 'QRCODE' ? theMaSoQr.trim() : null,
          tuSo: theLoaiThe === 'GIAY' ? Number(theTuSo) : null,
          denSo: theLoaiThe === 'GIAY' ? Number(theDenSo) : null,
          ghiChu: theGhiChu.trim(),
        }),
      });
      const json = await res.json();
      if (json.success) {
        showNotice('success', json.message || 'Đã lưu khai báo thẻ công ty!');
        resetTheForm();
        fetchCongNoData();
      } else {
        showNotice('error', json.error || 'Lỗi khi lưu khai báo thẻ');
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'Lỗi kết nối máy chủ');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteThe = async (id: number) => {
    const ok = await confirm({
      title: 'Xác nhận xóa khai báo thẻ',
      message: 'Bạn có chắc chắn muốn xóa khai báo thẻ này?',
      confirmLabel: 'Xóa thẻ',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/cong-no-tra-sau?entity=the-doi-tac&id=${id}`, { method: 'DELETE' });
      const json = await res.json();
      if (json.success) {
        showNotice('success', 'Đã xóa khai báo thẻ!');
        fetchCongNoData();
      } else {
        showNotice('error', json.error || 'Lỗi khi xóa thẻ');
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'Lỗi kết nối');
    }
  };

  // ============================================================================
  // STATE SẮP XẾP ĐA CỘT (A -> Z / Z -> A) CHO CÁC BẢNG
  // ============================================================================
  const [phieuSortRules, setPhieuSortRules] = useState<MultiSortRule[]>([]);
  const [congTySortRules, setCongTySortRules] = useState<MultiSortRule[]>([]);
  const [giaHdSortRules, setGiaHdSortRules] = useState<MultiSortRule[]>([]);
  const [theSortRules, setTheSortRules] = useState<MultiSortRule[]>([]);

  const handleSortPhieu = useCallback((key: string, explicitDir?: SortDir | null) => {
    setPhieuSortRules((prev) => toggleMultiSortRules(prev, key, explicitDir));
  }, []);
  const handleSortCongTy = useCallback((key: string, explicitDir?: SortDir | null) => {
    setCongTySortRules((prev) => toggleMultiSortRules(prev, key, explicitDir));
  }, []);
  const handleSortGiaHd = useCallback((key: string, explicitDir?: SortDir | null) => {
    setGiaHdSortRules((prev) => toggleMultiSortRules(prev, key, explicitDir));
  }, []);
  const handleSortThe = useCallback((key: string, explicitDir?: SortDir | null) => {
    setTheSortRules((prev) => toggleMultiSortRules(prev, key, explicitDir));
  }, []);

  const PHIEU_SORT_LABELS: Record<string, string> = useMemo(
    () => ({
      ngay: 'Ngày',
      tenCongTyDoiTac: 'Công ty đối tác',
      tenKhachSan: 'Tên khách sạn',
      loaiThe: 'Hình thức',
      maSoThe: 'Mã số thẻ',
      loTrinh: 'Lộ trình',
      coTrongHopDong: 'Trong HĐ',
      soHieuXe: 'Số xe',
      soCho: 'Số chỗ',
      soTienBienLai: 'Tiền biên lai',
      giaHopDong: 'Giá hợp đồng',
      chenhLech: 'Chênh lệch',
      giaChuaThue: 'Giá chưa thuế',
      phanTramChietKhau: '% CK',
      soTienChietKhau: 'Tiền chiết khấu',
      tongPhaiThu: 'Tổng phải thu',
      ghiChu: 'Ghi chú',
    }),
    []
  );

  const CONG_TY_SORT_LABELS: Record<string, string> = useMemo(
    () => ({
      tenCongTyDoiTac: 'Tên công ty đối tác',
      tenKhachSan: 'Tên khách sạn',
      maSoThue: 'Mã số thuế',
      diaChi: 'Địa chỉ',
      phanTramChietKhau: '% Chiết khấu',
      phanTramThue: '% Thuế',
      ghiChu: 'Ghi chú',
    }),
    []
  );

  const GIA_HD_SORT_LABELS: Record<string, string> = useMemo(
    () => ({
      tenCongTyDoiTac: 'Công ty đối tác',
      tenKhachSan: 'Khách sạn',
      diemDi: 'Điểm đi',
      diemDen: 'Điểm đến',
      gia4Cho: 'Giá 4 chỗ HĐ',
      gia7Cho: 'Giá 7 chỗ HĐ',
      isGiaTheoBienLai: 'Tính theo biên lai',
      ghiChu: 'Ghi chú',
    }),
    []
  );

  const THE_SORT_LABELS: Record<string, string> = useMemo(
    () => ({
      tenCongTyDoiTac: 'Công ty đối tác',
      tenKhachSan: 'Tên khách sạn',
      loaiThe: 'Hình thức thẻ',
      maThe: 'Mã QRCode / Dải thẻ giấy',
      ghiChu: 'Ghi chú',
    }),
    []
  );

  // ============================================================================
  // LỌC TỨC THỜI TRÊN CLIENT + SẮP XẾP ĐA CỘT + TOTALS & EXCEL EXPORT
  // ============================================================================
  const filteredPhieuCongNoList = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase();
    const filtered = phieuCongNoList.filter((r) => {
      const ngayYMD = normalizeDateYMD(r.ngay);
      if (tuNgayFilter && ngayYMD && ngayYMD < tuNgayFilter) return false;
      if (denNgayFilter && ngayYMD && ngayYMD > denNgayFilter) return false;
      if (filterCongTyId && filterCongTyId !== 'ALL' && String(r.congTyDoiTacId) !== String(filterCongTyId)) {
        return false;
      }
      if (filterLoaiThe && filterLoaiThe !== 'ALL' && String(r.loaiThe).toUpperCase() !== filterLoaiThe.toUpperCase()) {
        return false;
      }
      if (filterPhanLoaiCuoc && filterPhanLoaiCuoc !== 'ALL') {
        const plc = String(r.phanLoaiCuoc || '').trim() || 'Cuốc thường';
        if (filterPhanLoaiCuoc === 'CUOC_HANH_LY' && plc !== 'Cuốc hành lý') return false;
        if (filterPhanLoaiCuoc === 'CUOC_HANH_KHACH' && plc !== 'Cuốc hành khách') return false;
        if (filterPhanLoaiCuoc === 'CUOC_THUONG' && plc !== 'Cuốc thường') return false;
      }
      if (kw) {
        const matchText = [
          r.maSoThe,
          r.soHieuXe,
          r.bienKiemSoat,
          r.tenCongTyDoiTac,
          r.tenKhachSan,
          r.diemDi,
          r.diemDen,
          r.phanLoaiCuoc,
          r.ghiChu,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!matchText.includes(kw)) return false;
      }
      return true;
    });

    if (phieuSortRules.length === 0) return filtered;

    return [...filtered].sort((a, b) => {
      for (const rule of phieuSortRules) {
        let cmp = 0;
        switch (rule.key) {
          case 'ngay':
            cmp = compareMultiSortValues(a.ngay, b.ngay, rule.dir, 'date');
            break;
          case 'tenCongTyDoiTac':
            cmp = compareMultiSortValues(
              a.tenCongTyDoiTacDisplay || a.tenCongTyDoiTac,
              b.tenCongTyDoiTacDisplay || b.tenCongTyDoiTac,
              rule.dir
            );
            break;
          case 'tenKhachSan':
            cmp = compareMultiSortValues(
              a.tenKhachSanDisplay || a.tenKhachSan,
              b.tenKhachSanDisplay || b.tenKhachSan,
              rule.dir
            );
            break;
          case 'loaiThe':
            cmp = compareMultiSortValues(
              a.loaiThe === 'QRCODE' ? 'QRCode' : 'Thẻ giấy',
              b.loaiThe === 'QRCODE' ? 'QRCode' : 'Thẻ giấy',
              rule.dir
            );
            break;
          case 'maSoThe':
            cmp = compareMultiSortValues(a.maSoThe, b.maSoThe, rule.dir);
            break;
          case 'loTrinh':
            cmp = compareMultiSortValues(
              `${a.diemDi || ''} -> ${a.diemDen || ''}`,
              `${b.diemDi || ''} -> ${b.diemDen || ''}`,
              rule.dir
            );
            break;
          case 'coTrongHopDong':
            cmp = compareMultiSortValues(
              a.coTrongHopDong ? 'Có HĐ' : 'Ngoài HĐ',
              b.coTrongHopDong ? 'Có HĐ' : 'Ngoài HĐ',
              rule.dir
            );
            break;
          case 'soHieuXe':
            cmp = compareMultiSortValues(a.soHieuXe, b.soHieuXe, rule.dir);
            break;
          case 'soCho':
            cmp = compareMultiSortValues(a.soCho, b.soCho, rule.dir, 'num');
            break;
          case 'soTienBienLai':
            cmp = compareMultiSortValues(a.soTienBienLai, b.soTienBienLai, rule.dir, 'num');
            break;
          case 'giaHopDong':
            cmp = compareMultiSortValues(a.giaHopDong, b.giaHopDong, rule.dir, 'num');
            break;
          case 'chenhLech':
            cmp = compareMultiSortValues(a.chenhLech, b.chenhLech, rule.dir, 'num');
            break;
          case 'giaChuaThue':
            cmp = compareMultiSortValues(a.giaChuaThue, b.giaChuaThue, rule.dir, 'num');
            break;
          case 'phanTramChietKhau':
            cmp = compareMultiSortValues(a.phanTramChietKhau, b.phanTramChietKhau, rule.dir, 'num');
            break;
          case 'soTienChietKhau':
            cmp = compareMultiSortValues(a.soTienChietKhau, b.soTienChietKhau, rule.dir, 'num');
            break;
          case 'tongPhaiThu':
            cmp = compareMultiSortValues(a.tongPhaiThu, b.tongPhaiThu, rule.dir, 'num');
            break;
          case 'ghiChu': {
            const gA = String(a.phanLoaiCuoc || '').trim() || 'Cuốc thường';
            const gB = String(b.phanLoaiCuoc || '').trim() || 'Cuốc thường';
            cmp = compareMultiSortValues(gA, gB, rule.dir);
            break;
          }
          default:
            break;
        }
        if (cmp !== 0) return cmp;
      }
      return 0;
    });
  }, [
    phieuCongNoList,
    tuNgayFilter,
    denNgayFilter,
    filterCongTyId,
    filterLoaiThe,
    filterPhanLoaiCuoc,
    searchKeyword,
    phieuSortRules,
  ]);

  const sortedCongTyList = useMemo(() => {
    const filtered = congTyList.filter((c) => {
      if (!searchCongTyTab.trim()) return true;
      const q = searchCongTyTab.toLowerCase();
      return (
        c.tenCongTyDoiTac.toLowerCase().includes(q) ||
        (c.tenKhachSan || '').toLowerCase().includes(q) ||
        (c.maSoThue || '').toLowerCase().includes(q)
      );
    });
    if (congTySortRules.length === 0) return filtered;
    return [...filtered].sort((a, b) => {
      for (const rule of congTySortRules) {
        let cmp = 0;
        switch (rule.key) {
          case 'tenCongTyDoiTac':
            cmp = compareMultiSortValues(a.tenCongTyDoiTac, b.tenCongTyDoiTac, rule.dir);
            break;
          case 'tenKhachSan':
            cmp = compareMultiSortValues(a.tenKhachSan, b.tenKhachSan, rule.dir);
            break;
          case 'maSoThue':
            cmp = compareMultiSortValues(a.maSoThue, b.maSoThue, rule.dir);
            break;
          case 'diaChi':
            cmp = compareMultiSortValues(a.diaChi, b.diaChi, rule.dir);
            break;
          case 'phanTramChietKhau':
            cmp = compareMultiSortValues(a.phanTramChietKhau, b.phanTramChietKhau, rule.dir, 'num');
            break;
          case 'phanTramThue':
            cmp = compareMultiSortValues(a.phanTramThue, b.phanTramThue, rule.dir, 'num');
            break;
          case 'ghiChu':
            cmp = compareMultiSortValues(a.ghiChu, b.ghiChu, rule.dir);
            break;
          default:
            break;
        }
        if (cmp !== 0) return cmp;
      }
      return 0;
    });
  }, [congTyList, searchCongTyTab, congTySortRules]);

  const sortedGiaHopDongList = useMemo(() => {
    const filtered = giaHopDongList.filter((g) => {
      if (filterGiaHdCongTyId !== 'ALL' && String(g.congTyDoiTacId) !== filterGiaHdCongTyId) {
        return false;
      }
      if (!searchGiaHdTab.trim()) return true;
      const q = searchGiaHdTab.toLowerCase().trim();
      return (
        (g.tenCongTyDoiTac || '').toLowerCase().includes(q) ||
        (g.tenKhachSan || '').toLowerCase().includes(q) ||
        (g.diemDi || '').toLowerCase().includes(q) ||
        (g.diemDen || '').toLowerCase().includes(q)
      );
    });
    if (giaHdSortRules.length === 0) return filtered;
    return [...filtered].sort((a, b) => {
      for (const rule of giaHdSortRules) {
        let cmp = 0;
        switch (rule.key) {
          case 'tenCongTyDoiTac':
            cmp = compareMultiSortValues(a.tenCongTyDoiTac, b.tenCongTyDoiTac, rule.dir);
            break;
          case 'tenKhachSan':
            cmp = compareMultiSortValues(a.tenKhachSan, b.tenKhachSan, rule.dir);
            break;
          case 'diemDi':
            cmp = compareMultiSortValues(a.diemDi, b.diemDi, rule.dir);
            break;
          case 'diemDen':
            cmp = compareMultiSortValues(a.diemDen, b.diemDen, rule.dir);
            break;
          case 'gia4Cho':
            cmp = compareMultiSortValues(a.isGiaTheoBienLai ? -1 : a.gia4Cho, b.isGiaTheoBienLai ? -1 : b.gia4Cho, rule.dir, 'num');
            break;
          case 'gia7Cho':
            cmp = compareMultiSortValues(a.isGiaTheoBienLai ? -1 : a.gia7Cho, b.isGiaTheoBienLai ? -1 : b.gia7Cho, rule.dir, 'num');
            break;
          case 'isGiaTheoBienLai':
            cmp = compareMultiSortValues(
              a.isGiaTheoBienLai ? 'Giá theo biên lai' : 'Giá cố định HĐ',
              b.isGiaTheoBienLai ? 'Giá theo biên lai' : 'Giá cố định HĐ',
              rule.dir
            );
            break;
          case 'ghiChu':
            cmp = compareMultiSortValues(a.ghiChu, b.ghiChu, rule.dir);
            break;
          default:
            break;
        }
        if (cmp !== 0) return cmp;
      }
      return 0;
    });
  }, [giaHopDongList, filterGiaHdCongTyId, searchGiaHdTab, giaHdSortRules]);

  const sortedTheDoiTacList = useMemo(() => {
    const filtered = theDoiTacList.filter((t) => {
      if (filterTheCongTyId !== 'ALL' && String(t.congTyDoiTacId) !== filterTheCongTyId) {
        return false;
      }
      if (!searchTheTab.trim()) return true;
      const q = searchTheTab.toLowerCase().trim();
      return (
        (t.tenCongTyDoiTac || '').toLowerCase().includes(q) ||
        (t.tenKhachSan || '').toLowerCase().includes(q) ||
        (t.maSoQr || '').toLowerCase().includes(q) ||
        String(t.tuSo || '').includes(q) ||
        String(t.denSo || '').includes(q)
      );
    });
    if (theSortRules.length === 0) return filtered;
    return [...filtered].sort((a, b) => {
      for (const rule of theSortRules) {
        let cmp = 0;
        switch (rule.key) {
          case 'tenCongTyDoiTac':
            cmp = compareMultiSortValues(a.tenCongTyDoiTac, b.tenCongTyDoiTac, rule.dir);
            break;
          case 'tenKhachSan':
            cmp = compareMultiSortValues(a.tenKhachSan, b.tenKhachSan, rule.dir);
            break;
          case 'loaiThe':
            cmp = compareMultiSortValues(
              a.loaiThe === 'QRCODE' ? 'QRCode' : 'Mã số giấy',
              b.loaiThe === 'QRCODE' ? 'QRCode' : 'Mã số giấy',
              rule.dir
            );
            break;
          case 'maThe':
            cmp = compareMultiSortValues(
              a.loaiThe === 'QRCODE' ? a.maSoQr : `${a.tuSo ?? 0}`,
              b.loaiThe === 'QRCODE' ? b.maSoQr : `${b.tuSo ?? 0}`,
              rule.dir
            );
            break;
          case 'ghiChu':
            cmp = compareMultiSortValues(a.ghiChu, b.ghiChu, rule.dir);
            break;
          default:
            break;
        }
        if (cmp !== 0) return cmp;
      }
      return 0;
    });
  }, [theDoiTacList, filterTheCongTyId, searchTheTab, theSortRules]);

  const summaryTotals = useMemo(() => {
    return filteredPhieuCongNoList.reduce(
      (acc, r) => {
        acc.soChuyen += 1;
        acc.soTienBienLai += Number(r.soTienBienLai || 0);
        acc.giaHopDong += Number(r.giaHopDong || 0);
        acc.chenhLech += Number(r.chenhLech || 0);
        acc.giaChuaThue += Number(r.giaChuaThue || 0);
        acc.soTienChietKhau += Number(r.soTienChietKhau || 0);
        acc.tongPhaiThu += Number(r.tongPhaiThu || 0);
        return acc;
      },
      {
        soChuyen: 0,
        soTienBienLai: 0,
        giaHopDong: 0,
        chenhLech: 0,
        giaChuaThue: 0,
        soTienChietKhau: 0,
        tongPhaiThu: 0,
      }
    );
  }, [filteredPhieuCongNoList]);

  const handleExportExcel = async () => {
    if (filteredPhieuCongNoList.length === 0) {
      await showAlert({
        title: 'Chưa có dữ liệu',
        message: 'Không có dữ liệu công nợ để xuất Excel!',
        variant: 'warning',
      });
      return;
    }

    const headers = [
      'STT',
      'NGÀY',
      'TÊN CÔNG TY ĐỐI TÁC',
      'TÊN KHÁCH SẠN',
      'SỐ QRCODE/GIẤY',
      'ĐIỂM ĐI',
      'ĐIỂM ĐẾN',
      'SỐ CHỖ',
      'SỐ TÀI',
      'SỐ TIỀN BIÊN LAI',
      'GIÁ HỢP ĐỒNG',
      'CHÊNH LỆCH',
      'GIÁ CHƯA THUẾ',
      '% CHIẾT KHẤU',
      'SỐ TIỀN CHIẾT KHẤU',
      'TỔNG PHẢI THU',
      'HÌNH THỨC',
      'GHI CHÚ',
    ];

    const rows = filteredPhieuCongNoList.map((r, idx) => {
      const tenCongTy = String(r.tenCongTyDoiTacDisplay || r.tenCongTyDoiTac || '').trim();
      const tenKhachSan = String(r.tenKhachSanDisplay || r.tenKhachSan || '').trim();
      return [
        idx + 1,
        formatDateVN(r.ngay),
        tenCongTy,
        tenKhachSan,
        r.maSoThe || '',
        r.diemDi || '',
        r.diemDen || '',
        r.soCho || 4,
        r.soHieuXe || '',
        Math.round(Number(r.soTienBienLai || 0)),
        Math.round(Number(r.giaHopDong || 0)),
        Math.round(Number(r.chenhLech || 0)),
        Math.round(Number(r.giaChuaThue || 0)),
        `${r.phanTramChietKhau ?? 0}%`,
        Math.round(Number(r.soTienChietKhau || 0)),
        Math.round(Number(r.tongPhaiThu || 0)),
        String(r.loaiThe || '').toUpperCase() === 'GIAY' ? 'GIẤY' : 'QRCODE',
        String(r.phanLoaiCuoc || '').trim() === 'Cuốc hành lý'
          ? 'Cuốc hành lý'
          : String(r.phanLoaiCuoc || '').trim() === 'Cuốc hành khách'
          ? 'Cuốc hành khách'
          : 'Cuốc thường',
      ];
    });

    const totalRow = [
      '',
      'TỔNG CỘNG',
      '',
      '',
      `${summaryTotals.soChuyen} chuyến`,
      '',
      '',
      '',
      '',
      Math.round(summaryTotals.soTienBienLai),
      Math.round(summaryTotals.giaHopDong),
      Math.round(summaryTotals.chenhLech),
      Math.round(summaryTotals.giaChuaThue),
      '',
      Math.round(summaryTotals.soTienChietKhau),
      Math.round(summaryTotals.tongPhaiThu),
      '',
      '',
    ];

    const tuNgayDisplay = formatDateVN(tuNgayFilter) || '...';
    const denNgayDisplay = formatDateVN(denNgayFilter) || '...';
    const titleRow = [`Số liệu từ ngày ${tuNgayDisplay} đến ngày ${denNgayDisplay}`];

    const ws = XLSX.utils.aoa_to_sheet([titleRow, [], headers, ...rows, totalRow]);
    ws['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: headers.length - 1 } },
    ];
    ws['!cols'] = [
      { wch: 6 },   // STT
      { wch: 13 },  // NGÀY
      { wch: 46 },  // TÊN CÔNG TY ĐỐI TÁC
      { wch: 24 },  // TÊN KHÁCH SẠN
      { wch: 16 },  // SỐ QRCODE/GIẤY
      { wch: 20 },  // ĐIỂM ĐI
      { wch: 20 },  // ĐIỂM ĐẾN
      { wch: 9 },   // SỐ CHỖ
      { wch: 12 },  // SỐ TÀI
      { wch: 18 },  // SỐ TIỀN BIÊN LAI
      { wch: 18 },  // GIÁ HỢP ĐỒNG
      { wch: 15 },  // CHÊNH LỆCH
      { wch: 18 },  // GIÁ CHƯA THUẾ
      { wch: 14 },  // % CHIẾT KHẤU
      { wch: 20 },  // SỐ TIỀN CHIẾT KHẤU
      { wch: 18 },  // TỔNG PHẢI THU
      { wch: 13 },  // HÌNH THỨC
      { wch: 16 },  // GHI CHÚ
    ];

    // Định dạng phân cách hàng nghìn cho các cột số tiền trên Sheet 1
    const moneyColsSheet1 = [9, 10, 11, 12, 14, 15];
    const totalRowIdxSheet1 = 3 + rows.length;
    for (let rIdx = 3; rIdx <= totalRowIdxSheet1; rIdx++) {
      for (const cIdx of moneyColsSheet1) {
        const addr = XLSX.utils.encode_cell({ r: rIdx, c: cIdx });
        if (ws[addr] && typeof ws[addr].v === 'number') {
          ws[addr].z = '#,##0';
        }
      }
    }

    // Sheet 2: Tổng hợp (SUM) TỔNG PHẢI THU theo Tên Khách Sạn
    const hotelMap = new Map<
      string,
      {
        tenKhachSan: string;
        congTySet: Set<string>;
        soChuyen: number;
        tongPhaiThu: number;
      }
    >();

    for (const r of filteredPhieuCongNoList) {
      const rawHotel = String(r.tenKhachSanDisplay || r.tenKhachSan || '').trim();
      const rawCompany = String(r.tenCongTyDoiTacDisplay || r.tenCongTyDoiTac || '').trim();
      const groupKey = rawHotel
        ? rawHotel.replace(/\s+/g, ' ').toLowerCase()
        : `__no_hotel__::${rawCompany.replace(/\s+/g, ' ').toLowerCase()}`;
      const hotelLabel = rawHotel || (rawCompany ? `(Chưa khai báo KS) - ${rawCompany}` : 'Chưa khai báo khách sạn');

      let entry = hotelMap.get(groupKey);
      if (!entry) {
        entry = {
          tenKhachSan: hotelLabel,
          congTySet: new Set<string>(),
          soChuyen: 0,
          tongPhaiThu: 0,
        };
        hotelMap.set(groupKey, entry);
      }
      if (rawCompany) {
        entry.congTySet.add(rawCompany);
      }
      entry.soChuyen += 1;
      entry.tongPhaiThu += Number(r.tongPhaiThu || 0);
    }

    const sortedHotels = Array.from(hotelMap.values()).sort((a, b) => {
      if (b.tongPhaiThu !== a.tongPhaiThu) return b.tongPhaiThu - a.tongPhaiThu;
      return a.tenKhachSan.localeCompare(b.tenKhachSan, 'vi');
    });

    const hotelHeaders = [
      'STT',
      'TÊN KHÁCH SẠN',
      'TÊN CÔNG TY ĐỐI TÁC',
      'SỐ CHUYẾN',
      'TỔNG PHẢI THU',
    ];

    const hotelRows = sortedHotels.map((item, idx) => [
      idx + 1,
      item.tenKhachSan,
      Array.from(item.congTySet).join('; '),
      item.soChuyen,
      Math.round(item.tongPhaiThu),
    ]);

    const hotelTotalRow = [
      '',
      'TỔNG CỘNG',
      '',
      summaryTotals.soChuyen,
      Math.round(summaryTotals.tongPhaiThu),
    ];

    const hotelTitleRow = [
      `TỔNG HỢP PHẢI THU THEO TÊN KHÁCH SẠN (Từ ngày ${tuNgayDisplay} đến ngày ${denNgayDisplay})`,
    ];

    const wsHotelSummary = XLSX.utils.aoa_to_sheet([
      hotelTitleRow,
      [],
      hotelHeaders,
      ...hotelRows,
      hotelTotalRow,
    ]);
    wsHotelSummary['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: hotelHeaders.length - 1 } },
    ];
    wsHotelSummary['!cols'] = [
      { wch: 6 },   // STT
      { wch: 28 },  // TÊN KHÁCH SẠN
      { wch: 48 },  // TÊN CÔNG TY ĐỐI TÁC
      { wch: 14 },  // SỐ CHUYẾN
      { wch: 20 },  // TỔNG PHẢI THU
    ];

    const totalRowIdxSheet2 = 3 + hotelRows.length;
    for (let rIdx = 3; rIdx <= totalRowIdxSheet2; rIdx++) {
      for (const cIdx of [3, 4]) {
        const addr = XLSX.utils.encode_cell({ r: rIdx, c: cIdx });
        if (wsHotelSummary[addr] && typeof wsHotelSummary[addr].v === 'number') {
          wsHotelSummary[addr].z = '#,##0';
        }
      }
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'CongNoTaxiTraSau');
    XLSX.utils.book_append_sheet(wb, wsHotelSummary, 'TongHopTheoKhachSan');
    XLSX.writeFile(wb, `CongNoTaxiTraSau_${tuNgayFilter}_${denNgayFilter}.xlsx`);
  };

  const handleExportZip = async () => {
    if (filteredPhieuCongNoList.length === 0) {
      await showAlert({
        title: 'Chưa có dữ liệu',
        message: 'Không có dữ liệu công nợ trong khoảng ngày đã chọn để xuất file ZIP!',
        variant: 'warning',
      });
      return;
    }

    setIsExportingZip(true);
    try {
      const congTyById = new Map<number, CongTyDoiTac>();
      for (const c of congTyList) {
        congTyById.set(Number(c.id), c);
      }

      const companyGroups = new Map<
        string,
        {
          tenCongTyDoiTac: string;
          tenKhachSan: string;
          maSoThue: string;
          diaChi: string;
          items: PhieuCongNoTraSau[];
        }
      >();

      for (const r of filteredPhieuCongNoList) {
        const cid = Number(r.congTyDoiTacId || 0);
        const cty = cid > 0 ? congTyById.get(cid) : undefined;
        const tenCongTy = String(
          cty?.tenCongTyDoiTac || r.tenCongTyDoiTacDisplay || r.tenCongTyDoiTac || 'Chưa khai báo tên công ty'
        ).trim();
        const tenKhachSan = String(cty?.tenKhachSan || r.tenKhachSanDisplay || r.tenKhachSan || '').trim();
        const maSoThue = String(cty?.maSoThue || r.maSoThue || '').trim();
        const diaChi = String(cty?.diaChi || r.diaChi || '').trim();

        const groupKey =
          cid > 0 ? `id:${cid}` : `name:${tenCongTy.replace(/\s+/g, ' ').toLowerCase()}`;

        let group = companyGroups.get(groupKey);
        if (!group) {
          group = {
            tenCongTyDoiTac: tenCongTy,
            tenKhachSan,
            maSoThue,
            diaChi,
            items: [],
          };
          companyGroups.set(groupKey, group);
        } else {
          if (!group.maSoThue && maSoThue) group.maSoThue = maSoThue;
          if (!group.diaChi && diaChi) group.diaChi = diaChi;
          if (!group.tenKhachSan && tenKhachSan) group.tenKhachSan = tenKhachSan;
        }
        group.items.push(r);
      }

      const sortedGroups = Array.from(companyGroups.values()).sort((a, b) =>
        a.tenCongTyDoiTac.localeCompare(b.tenCongTyDoiTac, 'vi')
      );

      const tuNgayDisplay = formatDateVN(tuNgayFilter) || '...';
      const denNgayDisplay = formatDateVN(denNgayFilter) || '...';
      const thinBorder = {
        top: { style: 'thin', color: { rgb: 'CBD5E1' } },
        bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
        left: { style: 'thin', color: { rgb: 'CBD5E1' } },
        right: { style: 'thin', color: { rgb: 'CBD5E1' } },
      };
      const headerBorder = {
        top: { style: 'thin', color: { rgb: '94A3B8' } },
        bottom: { style: 'medium', color: { rgb: '64748B' } },
        left: { style: 'thin', color: { rgb: '94A3B8' } },
        right: { style: 'thin', color: { rgb: '94A3B8' } },
      };

      const tableHeaders = [
        'STT',
        'NGÀY',
        'SỐ QRCODE/GIẤY',
        'ĐIỂM ĐI',
        'ĐIỂM ĐẾN',
        'SỐ CHỖ',
        'SỐ TÀI',
        'GIÁ HỢP ĐỒNG (BAO GỒM VAT)',
        'GIÁ HỢP ĐỒNG TRƯỚC THUẾ',
        'VAT',
        'SỐ TIỀN CHIẾT KHẤU',
        'TỔNG PHẢI THU',
        'LOẠI XE',
        'GHI CHÚ',
      ];

      const usedFileNames = new Set<string>();
      const zipEntries: ZipFileEntry[] = [];

      for (const group of sortedGroups) {
        const sortedItems =
          phieuSortRules.length > 0
            ? [...group.items]
            : [...group.items].sort((a, b) => {
                const dA = normalizeDateYMD(a.ngay);
                const dB = normalizeDateYMD(b.ngay);
                if (dA !== dB) return dA.localeCompare(dB);
                return Number(a.id || 0) - Number(b.id || 0);
              });

        let sumGiaHopDong = 0;
        let sumGiaChuaThue = 0;
        let sumVat = 0;
        let sumChietKhau = 0;
        let sumTongPhaiThu = 0;

        const dataRows = sortedItems.map((r, idx) => {
          const giaHopDong = Math.round(Number(r.giaHopDong || 0));
          const giaChuaThue = Math.round(Number(r.giaChuaThue || 0));
          const vat = Math.max(0, giaHopDong - giaChuaThue);
          const soTienChietKhau = Math.round(Number(r.soTienChietKhau || 0));
          const tongPhaiThu = Math.round(Number(r.tongPhaiThu || 0));

          sumGiaHopDong += giaHopDong;
          sumGiaChuaThue += giaChuaThue;
          sumVat += vat;
          sumChietKhau += soTienChietKhau;
          sumTongPhaiThu += tongPhaiThu;

          const rawPlc = String(r.phanLoaiCuoc || '').trim();
          const ghiChuDisplay =
            rawPlc === 'Cuốc hành lý'
              ? 'Cuốc hành lý'
              : rawPlc === 'Cuốc hành khách'
              ? 'Cuốc hành khách'
              : 'Cuốc thường';

          return [
            idx + 1,
            formatDateVN(r.ngay),
            String(r.maSoThe || ''),
            r.diemDi || '',
            r.diemDen || '',
            Number(r.soCho || 4),
            r.soHieuXe || '',
            giaHopDong,
            giaChuaThue,
            vat,
            soTienChietKhau,
            tongPhaiThu,
            r.loaiXe || '',
            ghiChuDisplay,
          ];
        });

        const totalRow = [
          '',
          `TỔNG CỘNG (${sortedItems.length} chuyến)`,
          '',
          '',
          '',
          '',
          '',
          sumGiaHopDong,
          sumGiaChuaThue,
          sumVat,
          sumChietKhau,
          sumTongPhaiThu,
          '',
          '',
        ];

        const aoa: any[][] = [
          ['BẢNG KÊ ĐỐI CHIẾU CÔNG NỢ TAXI TRẢ SAU'],
          [`Từ ngày ${tuNgayDisplay} đến ngày ${denNgayDisplay}`],
          [],
          ['Tên Công ty đối tác:', '', group.tenCongTyDoiTac],
          ['Mã số thuế:', '', group.maSoThue || ''],
          ['Địa chỉ:', '', group.diaChi || ''],
          [],
          tableHeaders,
          ...dataRows,
          totalRow,
        ];

        const ws = XLSXStyle.utils.aoa_to_sheet(aoa);
        const colCount = tableHeaders.length; // 14 cột (0..13)
        const headerRowIdx = 7;
        const firstDataRowIdx = 8;
        const totalRowIdx = firstDataRowIdx + dataRows.length;

        ws['!merges'] = [
          { s: { r: 0, c: 0 }, e: { r: 0, c: colCount - 1 } },
          { s: { r: 1, c: 0 }, e: { r: 1, c: colCount - 1 } },
          { s: { r: 3, c: 0 }, e: { r: 3, c: 1 } },
          { s: { r: 3, c: 2 }, e: { r: 3, c: colCount - 1 } },
          { s: { r: 4, c: 0 }, e: { r: 4, c: 1 } },
          { s: { r: 4, c: 2 }, e: { r: 4, c: colCount - 1 } },
          { s: { r: 5, c: 0 }, e: { r: 5, c: 1 } },
          { s: { r: 5, c: 2 }, e: { r: 5, c: colCount - 1 } },
          { s: { r: totalRowIdx, c: 1 }, e: { r: totalRowIdx, c: 6 } },
        ];

        ws['!cols'] = [
          { wch: 6 },   // STT
          { wch: 13 },  // NGÀY
          { wch: 16 },  // SỐ QRCODE/GIẤY
          { wch: 24 },  // ĐIỂM ĐI
          { wch: 24 },  // ĐIỂM ĐẾN
          { wch: 9 },   // SỐ CHỖ
          { wch: 12 },  // SỐ TÀI
          { wch: 26 },  // GIÁ HỢP ĐỒNG (BAO GỒM VAT)
          { wch: 24 },  // GIÁ HỢP ĐỒNG TRƯỚC THUẾ
          { wch: 15 },  // VAT
          { wch: 20 },  // SỐ TIỀN CHIẾT KHẤU
          { wch: 18 },  // TỔNG PHẢI THU
          { wch: 22 },  // LOẠI XE
          { wch: 16 },  // GHI CHÚ
        ];

        ws['!rows'] = [
          { hpt: 26 },
          { hpt: 20 },
          { hpt: 8 },
          { hpt: 20 },
          { hpt: 20 },
          { hpt: 22 },
          { hpt: 8 },
          { hpt: 28 },
        ];

        // Style tiêu đề chính & kỳ đối soát
        const titleCell = XLSXStyle.utils.encode_cell({ r: 0, c: 0 });
        if (ws[titleCell]) {
          ws[titleCell].s = {
            font: { bold: true, sz: 14, color: { rgb: '1B5E20' } },
            alignment: { horizontal: 'center', vertical: 'center' },
          };
        }
        const periodCell = XLSXStyle.utils.encode_cell({ r: 1, c: 0 });
        if (ws[periodCell]) {
          ws[periodCell].s = {
            font: { italic: true, bold: true, sz: 11, color: { rgb: '334155' } },
            alignment: { horizontal: 'center', vertical: 'center' },
          };
        }

        // Style khối thông tin Công ty đối tác (Tên công ty, Mã số thuế, Địa chỉ)
        for (const infoRow of [3, 4, 5]) {
          const lblAddr = XLSXStyle.utils.encode_cell({ r: infoRow, c: 0 });
          const valAddr = XLSXStyle.utils.encode_cell({ r: infoRow, c: 2 });
          if (ws[lblAddr]) {
            ws[lblAddr].s = {
              font: { bold: true, sz: 11, color: { rgb: '0F172A' } },
              alignment: { horizontal: 'left', vertical: 'center' },
            };
          }
          if (ws[valAddr]) {
            ws[valAddr].t = 's';
            ws[valAddr].z = '@';
            ws[valAddr].s = {
              font: { bold: infoRow !== 5, sz: 11, color: { rgb: '0F172A' } },
              alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
            };
          }
        }

        // Style dòng tiêu đề bảng
        for (let c = 0; c < colCount; c++) {
          const addr = XLSXStyle.utils.encode_cell({ r: headerRowIdx, c });
          if (!ws[addr]) ws[addr] = { t: 's', v: '' };
          ws[addr].s = {
            font: { bold: true, sz: 10, color: { rgb: '0F172A' } },
            fill: { fgColor: { rgb: 'D9EAD3' } },
            alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
            border: headerBorder,
          };
        }

        // Style các dòng dữ liệu
        const centerCols = new Set([0, 1, 2, 5, 6, 13]);
        const moneyCols = new Set([7, 8, 9, 10, 11]);
        for (let rIdx = firstDataRowIdx; rIdx < totalRowIdx; rIdx++) {
          for (let c = 0; c < colCount; c++) {
            const addr = XLSXStyle.utils.encode_cell({ r: rIdx, c });
            if (!ws[addr]) ws[addr] = { t: 's', v: '' };
            if (c === 2) {
              ws[addr].t = 's';
              ws[addr].z = '@';
            } else if (moneyCols.has(c) && typeof ws[addr].v === 'number') {
              ws[addr].z = '#,##0';
            }
            ws[addr].s = {
              font: { sz: 10, color: { rgb: '0F172A' } },
              alignment: {
                horizontal: moneyCols.has(c)
                  ? 'right'
                  : centerCols.has(c)
                  ? 'center'
                  : 'left',
                vertical: 'center',
              },
              border: thinBorder,
            };
          }
        }

        // Style dòng TỔNG CỘNG
        for (let c = 0; c < colCount; c++) {
          const addr = XLSXStyle.utils.encode_cell({ r: totalRowIdx, c });
          if (!ws[addr]) ws[addr] = { t: 's', v: '' };
          if (moneyCols.has(c) && typeof ws[addr].v === 'number') {
            ws[addr].z = '#,##0';
          }
          ws[addr].s = {
            font: { bold: true, sz: 10, color: { rgb: '0F172A' } },
            fill: { fgColor: { rgb: 'F1F8E9' } },
            alignment: {
              horizontal: moneyCols.has(c) ? 'right' : c === 1 ? 'center' : 'left',
              vertical: 'center',
            },
            border: headerBorder,
          };
        }

        const wb = XLSXStyle.utils.book_new();
        XLSXStyle.utils.book_append_sheet(wb, ws, 'BangKeCongNo');
        const wbArrayBuffer = XLSXStyle.write(wb, { bookType: 'xlsx', type: 'array' });
        const xlsxBytes = new Uint8Array(wbArrayBuffer);

        const cleanCompany = group.tenCongTyDoiTac
          .replace(/[\\/:*?"<>|]/g, '-')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 75);
        const cleanHotel = group.tenKhachSan
          .replace(/[\\/:*?"<>|]/g, '-')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 30);
        const baseLabel = cleanHotel ? `${cleanCompany} (${cleanHotel})` : cleanCompany;

        let candidateName = `${baseLabel}_${tuNgayFilter}_${denNgayFilter}.xlsx`;
        let dupIdx = 2;
        while (usedFileNames.has(candidateName.toLowerCase())) {
          candidateName = `${baseLabel}_${dupIdx}_${tuNgayFilter}_${denNgayFilter}.xlsx`;
          dupIdx++;
        }
        usedFileNames.add(candidateName.toLowerCase());

        zipEntries.push({
          name: candidateName,
          data: xlsxBytes,
        });
      }

      const zipBytes = buildZipArchive(zipEntries);
      const blob = new Blob([zipBytes.buffer as ArrayBuffer], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `CongNoTaxiTraSau_TheoCongTy_${tuNgayFilter}_${denNgayFilter}.zip`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 5000);

      showNotice(
        'success',
        `Đã xuất file ZIP gồm ${zipEntries.length} công ty đối tác (${filteredPhieuCongNoList.length} chuyến)!`
      );
    } catch (err: any) {
      showNotice('error', err?.message || 'Lỗi khi tạo file ZIP công nợ đối tác');
    } finally {
      setIsExportingZip(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
      {/* Top Sub-Navigation Bar */}
      <div className="px-3 py-2 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {!isCardManagerOnly && (
            <button
              type="button"
              onClick={() => setSubTab('NHAP_LIEU')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                subTab === 'NHAP_LIEU'
                  ? 'bg-[#8BC34A] text-slate-950 shadow-2xs'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-[#F1F8E9]'
              }`}
            >
              <Calculator size={14} />
              <span>1. Nhập Liệu & Sổ Công Nợ Trả Sau</span>
              <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-slate-900/10 text-slate-900">
                {filteredPhieuCongNoList.length}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setSubTab('CONG_TY')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              subTab === 'CONG_TY'
                ? 'bg-[#8BC34A] text-slate-950 shadow-2xs'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-[#F1F8E9]'
            }`}
          >
            <Building2 size={14} />
            <span>{isCardManagerOnly ? '1.' : '2.'} Khai Báo Công Ty ({congTyList.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('GIA_HOP_DONG')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              subTab === 'GIA_HOP_DONG'
                ? 'bg-[#8BC34A] text-slate-950 shadow-2xs'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-[#F1F8E9]'
            }`}
          >
            <Route size={14} />
            <span>{isCardManagerOnly ? '2.' : '3.'} Khai Báo Giá Hợp Đồng ({giaHopDongList.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('THE_DOI_TAC')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              subTab === 'THE_DOI_TAC'
                ? 'bg-[#8BC34A] text-slate-950 shadow-2xs'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-[#F1F8E9]'
            }`}
          >
            <CreditCard size={14} />
            <span>{isCardManagerOnly ? '3.' : '4.'} Khai Báo Thẻ QRCode / Thẻ Giấy ({theDoiTacList.length})</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {subTab === 'NHAP_LIEU' && !isCardManagerOnly && (
            <button
              type="button"
              onClick={() => {
                if (showPhieuForm && !editingPhieuId) {
                  setShowPhieuForm(false);
                } else {
                  resetPhieuForm();
                  setShowPhieuForm(true);
                }
              }}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition ${
                showPhieuForm
                  ? 'bg-slate-200 hover:bg-slate-300 text-slate-800 border border-slate-300'
                  : 'bg-[#8BC34A] hover:bg-[#7cb342] text-slate-950 shadow-2xs'
              }`}
            >
              {showPhieuForm ? <X size={13} /> : <Plus size={13} />}
              <span>{showPhieuForm ? 'Đóng nhập liệu' : 'Nhập liệu'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={fetchCongNoData}
            disabled={isLoading}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
          >
            <RefreshCw size={13} className={isLoading ? 'animate-spin text-emerald-600' : ''} />
            <span>Làm mới</span>
          </button>
          {subTab === 'NHAP_LIEU' && !isCardManagerOnly && (
            <>
              <button
                type="button"
                onClick={handleExportExcel}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
              >
                <Download size={13} />
                <span>Xuất Excel</span>
              </button>
              <button
                type="button"
                onClick={handleExportZip}
                disabled={isExportingZip || isLoading}
                title="Xuất file ZIP tách riêng bảng kê Excel theo từng Công ty đối tác trong khoảng ngày đã chọn"
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer transition"
              >
                <Archive size={13} className={isExportingZip ? 'animate-pulse' : ''} />
                <span>{isExportingZip ? 'Đang nén ZIP...' : 'Xuất ZIP'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`px-3 py-1.5 text-xs font-semibold flex items-center justify-between border-b shrink-0 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          <div className="flex items-center gap-1.5">
            {feedback.type === 'success' ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
            <span>{feedback.text}</span>
          </div>
          <button type="button" onClick={() => setFeedback(null)} className="p-0.5 hover:opacity-75 cursor-pointer">
            <X size={13} />
          </button>
        </div>
      )}

      {/* ========================================================================
          TAB 1: NHẬP LIỆU & SỔ CÔNG NỢ TRẢ SAU
         ======================================================================== */}
      {subTab === 'NHAP_LIEU' && !isCardManagerOnly && (
        <div className="flex-1 flex flex-col min-h-0 overflow-y-auto p-2.5 space-y-2.5">
          {/* Form Nhập Liệu Công Nợ Trả Sau (Chỉ hiển thị khi bấm nút Nhập liệu hoặc Sửa) */}
          {showPhieuForm && (
            <form
              onSubmit={handleSubmitPhieu}
              className="bg-[#fafcf7] border border-[#8BC34A]/50 rounded-xl p-3 shadow-2xs space-y-2.5 shrink-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-md bg-[#8BC34A] text-slate-950 flex items-center justify-center font-bold text-xs">
                    {editingPhieuId ? <Edit3 size={13} /> : <Plus size={14} />}
                  </span>
                  <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                    {editingPhieuId
                      ? `Đang chỉnh sửa phiếu công nợ #${editingPhieuId}`
                      : 'Nhập Liệu Phiếu Công Nợ Taxi Trả Sau'}
                  </h3>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  {selectedCongTy && (
                    <>
                      <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 border border-blue-200 font-semibold flex items-center gap-1">
                        <Hotel size={12} />
                        Khách sạn: <strong>{selectedCongTy.tenKhachSan || 'Chưa khai báo'}</strong>
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                        Thuế: <strong>{selectedCongTy.phanTramThue}%</strong>
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-purple-50 text-purple-800 border border-purple-200 font-semibold">
                        Chiết khấu: <strong>{selectedCongTy.phanTramChietKhau}%</strong>
                      </span>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      resetPhieuForm();
                      setShowPhieuForm(false);
                    }}
                    className="p-1 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 transition cursor-pointer"
                    title="Đóng giao diện nhập liệu"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>

            {/* Dòng 1: Ngày, Hình thức thẻ, Nhập mã số thẻ, Chọn Công ty, Hiển thị Tên khách sạn */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
              {/* 1. Ngày */}
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  1. Ngày phát sinh <span className="text-rose-600">*</span>
                </label>
                <input
                  type="date"
                  value={phieuNgay}
                  onChange={(e) => setPhieuNgay(e.target.value)}
                  className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#8BC34A]"
                  required
                />
              </div>

              {/* 2. Hình thức thẻ */}
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  2. Hình thức mã số <span className="text-rose-600">*</span>
                </label>
                <div className="grid grid-cols-2 gap-1 h-8">
                  <button
                    type="button"
                    onClick={() => {
                      setPhieuLoaiThe('QRCODE');
                      handleMaSoTheChange(phieuMaSoThe);
                    }}
                    className={`flex items-center justify-center gap-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                      phieuLoaiThe === 'QRCODE'
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <QrCode size={12} />
                    <span>QRCode (4 số)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPhieuLoaiThe('GIAY');
                      handleMaSoTheChange(phieuMaSoThe);
                    }}
                    className={`flex items-center justify-center gap-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                      phieuLoaiThe === 'GIAY'
                        ? 'bg-blue-600 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <Ticket size={12} />
                    <span>Mã số giấy</span>
                  </button>
                </div>
              </div>

              {/* 3. Nhập số thẻ (QRCode 4 số hoặc Mã số giấy) */}
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  3. Nhập số ({phieuLoaiThe === 'QRCODE' ? '4 chữ số' : 'Số phiếu giấy'}) <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  maxLength={phieuLoaiThe === 'QRCODE' ? 4 : 12}
                  value={phieuMaSoThe}
                  onChange={(e) => handleMaSoTheChange(e.target.value)}
                  placeholder={phieuLoaiThe === 'QRCODE' ? 'VD: 0125' : 'VD: 150'}
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#8BC34A]"
                />
                {phieuMaSoThe.trim() && (
                  <div className="mt-0.5 text-[10px]">
                    {matchedCardRecord ? (
                      <span className="text-emerald-700 font-semibold">
                        ✓ Thuộc: {matchedCardRecord.tenCongTyDoiTac}
                      </span>
                    ) : (
                      <span className="text-amber-600 font-medium">
                        Chưa khai báo trong danh mục thẻ
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* 4. Chọn Công ty đối tác */}
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  4. Công ty đối tác <span className="text-rose-600">*</span>
                </label>
                <select
                  value={phieuCongTyId}
                  onChange={(e) => {
                    const cid = e.target.value;
                    setPhieuCongTyId(cid);
                    setPhieuSelectedRouteId('CUSTOM');
                    applyDefaultHotelPointForPhieu(cid);
                  }}
                  className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#8BC34A]"
                  required
                >
                  <option value="">-- Chọn công ty đối tác --</option>
                  {congTyList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.tenCongTyDoiTac} {c.tenKhachSan ? `(${c.tenKhachSan})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* 5. Hiển thị Tên Khách Sạn (tự động từ công ty) */}
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  5. Tên khách sạn (Tự động hiển thị)
                </label>
                <div className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-100/80 flex items-center gap-1.5 text-xs font-bold text-blue-900 truncate">
                  <Hotel size={13} className="text-blue-600 shrink-0" />
                  <span className="truncate">
                    {selectedCongTy
                      ? selectedCongTy.tenKhachSan || '(Công ty chưa khai báo tên khách sạn)'
                      : 'Chọn công ty hoặc nhập số thẻ...'}
                  </span>
                </div>
              </div>
            </div>

            {/* Dòng 2: Lộ trình Điểm đi - Điểm đến, Trạng thái Hợp đồng, Số hiệu xe, Số chỗ, Tiền biên lai */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 pt-1">
              {/* Chọn nhanh lộ trình hợp đồng của công ty */}
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  6. Chọn nhanh lộ trình HĐ ({companyRoutes.length} lộ trình)
                </label>
                <select
                  value={phieuSelectedRouteId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPhieuSelectedRouteId(val);
                    if (val !== 'CUSTOM') {
                      const [rawId, dir] = val.split(':');
                      const found = companyRoutes.find((r) => String(r.id) === rawId);
                      if (found) {
                        if (dir === 'REV') {
                          setPhieuDiemDi(found.diemDen);
                          setPhieuDiemDen(found.diemDi);
                        } else {
                          setPhieuDiemDi(found.diemDi);
                          setPhieuDiemDen(found.diemDen);
                        }
                      }
                    }
                  }}
                  className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#8BC34A]"
                >
                  <option value="CUSTOM">-- Tự nhập lộ trình hoặc chọn từ HĐ --</option>
                  {companyRoutes.flatMap((r) => {
                    const priceNote = r.isGiaTheoBienLai
                      ? '(Theo giá biên lai)'
                      : `(4C: ${formatVND(r.gia4Cho)} | 7C: ${formatVND(r.gia7Cho)})`;
                    const items = [
                      <option key={`${r.id}:FWD`} value={`${r.id}:FWD`}>
                        {r.diemDi} → {r.diemDen} {priceNote}
                      </option>,
                    ];
                    if (
                      Boolean(r.isHaiChieu) &&
                      normalizeRouteText(r.diemDi) !== normalizeRouteText(r.diemDen)
                    ) {
                      items.push(
                        <option key={`${r.id}:REV`} value={`${r.id}:REV`}>
                          {r.diemDen} → {r.diemDi} (Chiều về) {priceNote}
                        </option>
                      );
                    }
                    return items;
                  })}
                </select>
              </div>

              {/* Điểm đi */}
              <div className="lg:col-span-2">
                <div className="flex items-center justify-between mb-0.5">
                  <label className="block text-[11px] font-bold text-slate-700">
                    Điểm đi <span className="text-rose-600">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const tmp = phieuDiemDi;
                      setPhieuDiemDi(phieuDiemDen);
                      setPhieuDiemDen(tmp);
                      setPhieuSelectedRouteId('CUSTOM');
                    }}
                    title="Đảo chiều Điểm đi ⇄ Điểm đến"
                    className="text-[10px] font-bold text-emerald-700 hover:text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-1.5 rounded cursor-pointer"
                  >
                    ⇄ Đảo chiều
                  </button>
                </div>
                <input
                  type="text"
                  value={phieuDiemDi}
                  onChange={(e) => {
                    setPhieuDiemDi(e.target.value);
                    setPhieuSelectedRouteId('CUSTOM');
                  }}
                  placeholder="Nhập điểm đi..."
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#8BC34A]"
                  required
                />
              </div>

              {/* Điểm đến */}
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  Điểm đến <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  value={phieuDiemDen}
                  onChange={(e) => {
                    setPhieuDiemDen(e.target.value);
                    setPhieuSelectedRouteId('CUSTOM');
                  }}
                  placeholder="Nhập điểm đến..."
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#8BC34A]"
                  required
                />
              </div>

              {/* Số hiệu xe */}
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  7. Số hiệu xe <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  list="congno-phuongtien-list"
                  value={phieuSoHieuXe}
                  onChange={(e) => handleSoHieuXeChange(e.target.value)}
                  placeholder="VD: NT01, 105..."
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#8BC34A]"
                  required
                />
                <datalist id="congno-phuongtien-list">
                  {phuongTiens.map((pt, idx) => (
                    <option key={`${pt.soTai}-${idx}`} value={pt.soTai}>
                      {pt.bks} ({pt.soCho} chỗ - {pt.tenCongTy})
                    </option>
                  ))}
                </datalist>
              </div>

              {/* Số chỗ (4 chỗ / 7 chỗ) */}
              <div className="lg:col-span-1">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  8. Số chỗ
                </label>
                <select
                  value={phieuSoCho}
                  onChange={(e) => setPhieuSoCho(Number(e.target.value) === 7 ? 7 : 4)}
                  className="w-full h-8 px-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#8BC34A]"
                >
                  <option value={4}>4 chỗ</option>
                  <option value={7}>7 chỗ</option>
                </select>
              </div>

              {/* Số tiền trên biên lai */}
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  9. Tiền trên biên lai (VNĐ) <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatNumericInputVN(phieuSoTienBienLai)}
                  onChange={(e) => setPhieuSoTienBienLai(parseNumericInputVN(e.target.value))}
                  placeholder="VD: 250.000"
                  className="w-full h-8 px-2.5 rounded-lg border border-emerald-500 bg-white text-xs font-bold text-emerald-900 focus:outline-none focus:ring-2 focus:ring-[#8BC34A]"
                  required
                />
              </div>
            </div>

            {/* Dòng 3: Bảng Kết Quả Tự Động Tính Toán & Kiểm Tra Hợp Đồng */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2 pt-1.5">
              {/* Trạng thái lộ trình có trong hợp đồng hay không */}
              <div
                className={`p-2 rounded-lg border ${
                  liveCalc.coTrongHopDong
                    ? 'bg-emerald-50/90 border-emerald-300 text-emerald-900'
                    : 'bg-amber-50/90 border-amber-300 text-amber-900'
                }`}
              >
                <div className="text-[10px] font-bold uppercase opacity-75">Kiểm tra lộ trình HĐ</div>
                <div className="text-xs font-extrabold mt-0.5 flex items-center gap-1">
                  {liveCalc.coTrongHopDong ? (
                    <>
                      <CheckCircle2 size={13} className="text-emerald-600 shrink-0" />
                      <span>
                        Có trong HĐ {liveCalc.isGiaTheoBienLai ? '(Theo BL)' : `(${phieuSoCho} chỗ)`}
                      </span>
                    </>
                  ) : (
                    <>
                      <Info size={13} className="text-amber-600 shrink-0" />
                      <span>Ngoài HĐ (= Giá BL)</span>
                    </>
                  )}
                </div>
              </div>

              {/* Giá hợp đồng */}
              <div className="p-2 rounded-lg border border-blue-200 bg-blue-50/70">
                <div className="text-[10px] font-bold text-blue-700 uppercase">Giá hợp đồng</div>
                <div className="text-sm font-extrabold text-blue-950 mt-0.5">
                  {formatVND(liveCalc.giaHopDong)} đ
                </div>
              </div>

              {/* Chênh lệch (Biên lai - Giá HĐ) */}
              <div className="p-2 rounded-lg border border-slate-200 bg-white">
                <div className="text-[10px] font-bold text-slate-500 uppercase">
                  Chênh lệch (BL - HĐ)
                </div>
                <div
                  className={`text-sm font-extrabold mt-0.5 ${
                    liveCalc.chenhLech > 0
                      ? 'text-amber-700'
                      : liveCalc.chenhLech < 0
                      ? 'text-rose-600'
                      : 'text-slate-800'
                  }`}
                >
                  {liveCalc.chenhLech > 0 ? '+' : ''}
                  {formatVND(liveCalc.chenhLech)} đ
                </div>
              </div>

              {/* Giá chưa thuế */}
              <div className="p-2 rounded-lg border border-slate-200 bg-white">
                <div className="text-[10px] font-bold text-slate-500 uppercase">
                  Giá chưa thuế ({liveCalc.phanTramThue}%)
                </div>
                <div className="text-sm font-extrabold text-slate-900 mt-0.5">
                  {formatVND(liveCalc.giaChuaThue)} đ
                </div>
              </div>

              {/* Phần trăm chiết khấu */}
              <div className="p-2 rounded-lg border border-purple-200 bg-purple-50/60">
                <div className="text-[10px] font-bold text-purple-700 uppercase">
                  % Chiết khấu công ty
                </div>
                <div className="text-sm font-extrabold text-purple-950 mt-0.5">
                  {liveCalc.phanTramChietKhau}%
                </div>
              </div>

              {/* Số tiền chiết khấu */}
              <div className="p-2 rounded-lg border border-rose-200 bg-rose-50/60">
                <div className="text-[10px] font-bold text-rose-700 uppercase">
                  Số tiền chiết khấu
                </div>
                <div className="text-sm font-extrabold text-rose-900 mt-0.5">
                  {formatVND(liveCalc.soTienChietKhau)} đ
                </div>
              </div>

              {/* Tổng phải thu */}
              <div className="p-2 rounded-lg border-2 border-emerald-500 bg-emerald-50">
                <div className="text-[10px] font-extrabold text-emerald-800 uppercase">
                  TỔNG PHẢI THU (HĐ - CK)
                </div>
                <div className="text-sm font-extrabold text-emerald-950 mt-0.5">
                  {formatVND(liveCalc.tongPhaiThu)} đ
                </div>
              </div>
            </div>

            {/* Dòng 4: Phân loại cuốc + Ghi chú + Nút Lưu */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-300">
                <button
                  type="button"
                  onClick={() => setPhieuPhanLoaiCuoc('Cuốc thường')}
                  className={`h-7 px-2.5 rounded-md text-xs font-bold transition cursor-pointer ${
                    phieuPhanLoaiCuoc === 'Cuốc thường'
                      ? 'bg-slate-800 text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Cuốc thường
                </button>
                <button
                  type="button"
                  onClick={() => setPhieuPhanLoaiCuoc('Cuốc hành lý')}
                  className={`h-7 px-2.5 rounded-md text-xs font-bold transition cursor-pointer ${
                    phieuPhanLoaiCuoc === 'Cuốc hành lý'
                      ? 'bg-amber-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-amber-50'
                  }`}
                >
                  🧳 Cuốc hành lý
                </button>
                <button
                  type="button"
                  onClick={() => setPhieuPhanLoaiCuoc('Cuốc hành khách')}
                  className={`h-7 px-2.5 rounded-md text-xs font-bold transition cursor-pointer ${
                    phieuPhanLoaiCuoc === 'Cuốc hành khách'
                      ? 'bg-sky-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-sky-50'
                  }`}
                >
                  👤 Cuốc hành khách
                </button>
              </div>

              <input
                type="text"
                value={phieuGhiChu}
                onChange={(e) => setPhieuGhiChu(e.target.value)}
                placeholder="Ghi chú thêm (nếu có)..."
                className="flex-1 min-w-[200px] h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#8BC34A]"
              />

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    resetPhieuForm();
                    setShowPhieuForm(false);
                  }}
                  className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  {editingPhieuId ? 'Hủy sửa' : 'Đóng'}
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="h-8 px-4 rounded-lg bg-[#8BC34A] hover:bg-[#7cb342] text-slate-950 text-xs font-extrabold flex items-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <Check size={14} />
                  <span>{editingPhieuId ? 'Cập nhật phiếu công nợ' : 'Lưu phiếu công nợ'}</span>
                </button>
              </div>
            </div>
          </form>
          )}

          {/* Bộ lọc Sổ Công Nợ Trả Sau */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-bold text-slate-600">Từ ngày:</span>
                <input
                  type="date"
                  value={tuNgayFilter}
                  onChange={(e) => setTuNgayFilter(e.target.value)}
                  className="h-7 px-2 rounded border border-slate-300 bg-white text-xs font-semibold"
                />
              </div>
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-bold text-slate-600">Đến ngày:</span>
                <input
                  type="date"
                  value={denNgayFilter}
                  onChange={(e) => setDenNgayFilter(e.target.value)}
                  className="h-7 px-2 rounded border border-slate-300 bg-white text-xs font-semibold"
                />
              </div>

              <select
                value={filterCongTyId}
                onChange={(e) => setFilterCongTyId(e.target.value)}
                className="h-7 px-2 rounded border border-slate-300 bg-white text-xs font-semibold"
              >
                <option value="ALL">Tất cả công ty đối tác</option>
                {congTyList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.tenCongTyDoiTac}
                  </option>
                ))}
              </select>

              {filterCongTyId !== 'ALL' && (() => {
                const selectedPartner = congTyList.find((c) => String(c.id) === String(filterCongTyId));
                if (!selectedPartner?.shareToken) return null;
                return (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleCopyPartnerLink(selectedPartner)}
                      className="h-7 px-2.5 rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      title="Sao chép link cố định gửi cho công ty đối tác này"
                    >
                      <Copy size={12} />
                      <span>Copy Link Đối Tác</span>
                    </button>
                    <a
                      href={`/tra-cuu-cong-no/${selectedPartner.shareToken}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-7 px-2 rounded border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-bold flex items-center gap-1"
                      title="Mở trang đối chiếu công nợ của đối tác trong tab mới"
                    >
                      <ExternalLink size={12} />
                      <span>Mở trang</span>
                    </a>
                  </div>
                );
              })()}

              <select
                value={filterLoaiThe}
                onChange={(e) => setFilterLoaiThe(e.target.value)}
                className="h-7 px-2 rounded border border-slate-300 bg-white text-xs font-semibold"
              >
                <option value="ALL">Tất cả hình thức thẻ</option>
                <option value="QRCODE">Mã số QRCode (4 số)</option>
                <option value="GIAY">Mã số giấy</option>
              </select>

              <select
                value={filterPhanLoaiCuoc}
                onChange={(e) => setFilterPhanLoaiCuoc(e.target.value)}
                className="h-7 px-2 rounded border border-slate-300 bg-white text-xs font-semibold"
              >
                <option value="ALL">Tất cả loại cuốc</option>
                <option value="CUOC_THUONG">Cuốc thường</option>
                <option value="CUOC_HANH_LY">🧳 Cuốc hành lý</option>
                <option value="CUOC_HANH_KHACH">👤 Cuốc hành khách</option>
              </select>

              <div className="flex items-center gap-1">
                <div className="relative">
                  <Search size={13} className="absolute left-2 top-1.5 text-slate-400" />
                  <input
                    type="text"
                    value={searchKeyword}
                    onChange={(e) => setSearchKeyword(e.target.value)}
                    placeholder="Tìm tên công ty, khách sạn, số thẻ, số xe..."
                    className="h-7 pl-7 pr-6 rounded border border-slate-300 bg-white text-xs w-64"
                  />
                  {searchKeyword && (
                    <button
                      type="button"
                      onClick={() => setSearchKeyword('')}
                      className="absolute right-1.5 top-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      title="Xóa tìm kiếm"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSearchKeyword((prev) => prev.trim())}
                  className="h-7 px-2.5 rounded bg-[#8BC34A] hover:bg-[#7cb342] text-slate-950 text-xs font-bold flex items-center gap-1 cursor-pointer shadow-2xs"
                >
                  <Search size={12} />
                  <span>Tìm kiếm</span>
                </button>
              </div>
            </div>

            <div className="text-xs font-bold text-slate-700">
              Tổng cộng: <span className="text-emerald-700">{summaryTotals.soChuyen}</span> chuyến | Phải thu:{' '}
              <span className="text-emerald-800 font-extrabold">{formatVND(summaryTotals.tongPhaiThu)} đ</span>
            </div>
          </div>

          {/* Thanh trạng thái các mục đang sắp xếp (Tab 1) */}
          <MultiSortActiveBar
            rules={phieuSortRules}
            labels={PHIEU_SORT_LABELS}
            onToggleDir={(key, nextDir) => handleSortPhieu(key, nextDir)}
            onRemove={(key) => handleSortPhieu(key, null)}
            onClearAll={() => setPhieuSortRules([])}
          />

          {/* Bảng Dữ Liệu Sổ Công Nợ Trả Sau */}
          <div className="flex-1 min-h-[260px] border border-slate-200 rounded-xl overflow-auto bg-white">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 border-b border-slate-200 font-bold uppercase text-[10px]">
                <tr>
                  <th className="py-2 px-2 text-center w-9">#</th>
                  <MultiSortTh sortKey="ngay" sortRules={phieuSortRules} onSort={handleSortPhieu} className="py-2 px-2 whitespace-nowrap">
                    Ngày
                  </MultiSortTh>
                  <MultiSortTh sortKey="tenCongTyDoiTac" sortRules={phieuSortRules} onSort={handleSortPhieu} className="py-2 px-2">
                    Công ty đối tác
                  </MultiSortTh>
                  <MultiSortTh sortKey="tenKhachSan" sortRules={phieuSortRules} onSort={handleSortPhieu} className="py-2 px-2">
                    Tên khách sạn
                  </MultiSortTh>
                  <MultiSortTh sortKey="loaiThe" sortRules={phieuSortRules} onSort={handleSortPhieu} align="center" className="py-2 px-2 text-center whitespace-nowrap">
                    Hình thức
                  </MultiSortTh>
                  <MultiSortTh sortKey="maSoThe" sortRules={phieuSortRules} onSort={handleSortPhieu} align="center" className="py-2 px-2 text-center whitespace-nowrap">
                    Mã số thẻ
                  </MultiSortTh>
                  <MultiSortTh sortKey="loTrinh" sortRules={phieuSortRules} onSort={handleSortPhieu} className="py-2 px-2">
                    Lộ trình (Điểm đi → Điểm đến)
                  </MultiSortTh>
                  <MultiSortTh sortKey="coTrongHopDong" sortRules={phieuSortRules} onSort={handleSortPhieu} align="center" className="py-2 px-2 text-center whitespace-nowrap">
                    Trong HĐ
                  </MultiSortTh>
                  <MultiSortTh sortKey="soHieuXe" sortRules={phieuSortRules} onSort={handleSortPhieu} align="center" className="py-2 px-2 text-center whitespace-nowrap">
                    Số xe
                  </MultiSortTh>
                  <MultiSortTh sortKey="soCho" sortRules={phieuSortRules} onSort={handleSortPhieu} align="center" className="py-2 px-2 text-center whitespace-nowrap">
                    Số chỗ
                  </MultiSortTh>
                  <MultiSortTh sortKey="soTienBienLai" sortRules={phieuSortRules} onSort={handleSortPhieu} align="right" className="py-2 px-2 text-right whitespace-nowrap">
                    Tiền biên lai
                  </MultiSortTh>
                  <MultiSortTh sortKey="giaHopDong" sortRules={phieuSortRules} onSort={handleSortPhieu} align="right" className="py-2 px-2 text-right whitespace-nowrap">
                    Giá hợp đồng
                  </MultiSortTh>
                  <MultiSortTh sortKey="chenhLech" sortRules={phieuSortRules} onSort={handleSortPhieu} align="right" className="py-2 px-2 text-right whitespace-nowrap">
                    Chênh lệch
                  </MultiSortTh>
                  <MultiSortTh sortKey="giaChuaThue" sortRules={phieuSortRules} onSort={handleSortPhieu} align="right" className="py-2 px-2 text-right whitespace-nowrap">
                    Giá chưa thuế
                  </MultiSortTh>
                  <MultiSortTh sortKey="phanTramChietKhau" sortRules={phieuSortRules} onSort={handleSortPhieu} align="center" className="py-2 px-2 text-center whitespace-nowrap">
                    % CK
                  </MultiSortTh>
                  <MultiSortTh sortKey="soTienChietKhau" sortRules={phieuSortRules} onSort={handleSortPhieu} align="right" className="py-2 px-2 text-right whitespace-nowrap">
                    Tiền chiết khấu
                  </MultiSortTh>
                  <MultiSortTh sortKey="tongPhaiThu" sortRules={phieuSortRules} onSort={handleSortPhieu} align="right" className="py-2 px-2 text-right bg-emerald-50 text-emerald-900 whitespace-nowrap">
                    Tổng phải thu
                  </MultiSortTh>
                  <MultiSortTh sortKey="ghiChu" sortRules={phieuSortRules} onSort={handleSortPhieu} align="center" className="py-2 px-2 text-center whitespace-nowrap">
                    Ghi chú
                  </MultiSortTh>
                  <th className="py-2 px-2 text-center w-16">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredPhieuCongNoList.length === 0 ? (
                  <tr>
                    <td colSpan={19} className="py-10 text-center text-slate-400 text-xs">
                      Chưa có phiếu công nợ trả sau nào trong khoảng thời gian này.
                    </td>
                  </tr>
                ) : (
                  filteredPhieuCongNoList.map((item, idx) => (
                    <tr key={item.id} className="hover:bg-[#F1F8E9]/60 transition-colors">
                      <td className="py-1.5 px-2 text-center text-slate-500 font-medium">{idx + 1}</td>
                      <td className="py-1.5 px-2 font-semibold text-slate-800 whitespace-nowrap">
                        {formatDateVN(item.ngay)}
                      </td>
                      <td className="py-1.5 px-2 font-bold text-slate-900">{item.tenCongTyDoiTac}</td>
                      <td className="py-1.5 px-2 text-blue-800 font-semibold">{item.tenKhachSan || '-'}</td>
                      <td className="py-1.5 px-2 text-center whitespace-nowrap">
                        {item.loaiThe === 'QRCODE' ? (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                            QRCode
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-bold text-[10px]">
                            Thẻ giấy
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 px-2 text-center font-mono font-bold text-slate-900">
                        {item.maSoThe}
                      </td>
                      <td className="py-1.5 px-2 font-medium text-slate-800">
                        <span>{item.diemDi}</span>
                        <ArrowRight size={11} className="inline mx-1 text-slate-400" />
                        <span>{item.diemDen}</span>
                      </td>
                      <td className="py-1.5 px-2 text-center whitespace-nowrap">
                        {item.coTrongHopDong ? (
                          <span className="px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                            Có HĐ
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">
                            Ngoài HĐ
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 px-2 text-center font-bold text-slate-900">{item.soHieuXe}</td>
                      <td className="py-1.5 px-2 text-center font-semibold text-slate-700">{item.soCho}C</td>
                      <td className="py-1.5 px-2 text-right font-semibold text-slate-800">
                        {formatVND(item.soTienBienLai)}
                      </td>
                      <td className="py-1.5 px-2 text-right font-bold text-blue-900">
                        {formatVND(item.giaHopDong)}
                      </td>
                      <td
                        className={`py-1.5 px-2 text-right font-bold ${
                          item.chenhLech > 0
                            ? 'text-amber-700'
                            : item.chenhLech < 0
                            ? 'text-rose-600'
                            : 'text-slate-500'
                        }`}
                      >
                        {item.chenhLech > 0 ? '+' : ''}
                        {formatVND(item.chenhLech)}
                      </td>
                      <td className="py-1.5 px-2 text-right font-medium text-slate-700">
                        {formatVND(item.giaChuaThue)}
                      </td>
                      <td className="py-1.5 px-2 text-center font-bold text-purple-800">
                        {item.phanTramChietKhau}%
                      </td>
                      <td className="py-1.5 px-2 text-right font-semibold text-rose-700">
                        {formatVND(item.soTienChietKhau)}
                      </td>
                      <td className="py-1.5 px-2 text-right font-extrabold bg-emerald-50/60 text-emerald-900">
                        {formatVND(item.tongPhaiThu)}
                      </td>
                      <td className="py-1.5 px-2 text-center whitespace-nowrap">
                        <select
                          value={
                            String(item.phanLoaiCuoc || '').trim() === 'Cuốc hành lý'
                              ? 'Cuốc hành lý'
                              : String(item.phanLoaiCuoc || '').trim() === 'Cuốc hành khách'
                              ? 'Cuốc hành khách'
                              : 'Cuốc thường'
                          }
                          onChange={(e) =>
                            handleUpdatePhanLoaiPhieu(
                              item,
                              e.target.value as 'Cuốc thường' | 'Cuốc hành lý' | 'Cuốc hành khách'
                            )
                          }
                          title="Chọn phân loại: Cuốc thường / Cuốc hành lý / Cuốc hành khách"
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition cursor-pointer focus:outline-none ${
                            String(item.phanLoaiCuoc || '').trim() === 'Cuốc hành lý'
                              ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300'
                              : String(item.phanLoaiCuoc || '').trim() === 'Cuốc hành khách'
                              ? 'bg-sky-50 hover:bg-sky-100 text-sky-800 border-sky-300'
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                          }`}
                        >
                          <option value="Cuốc thường">Cuốc thường</option>
                          <option value="Cuốc hành lý">🧳 Cuốc hành lý</option>
                          <option value="Cuốc hành khách">👤 Cuốc hành khách</option>
                        </select>
                      </td>
                      <td className="py-1.5 px-2 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleEditPhieu(item)}
                            title="Sửa phiếu"
                            className="p-1 rounded hover:bg-blue-100 text-blue-600 cursor-pointer"
                          >
                            <Edit3 size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePhieu(item.id)}
                            title="Xóa phiếu"
                            className="p-1 rounded hover:bg-rose-100 text-rose-600 cursor-pointer"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {filteredPhieuCongNoList.length > 0 && (
                <tfoot className="sticky bottom-0 z-10 bg-slate-900 text-white font-extrabold text-xs">
                  <tr>
                    <td colSpan={10} className="py-2 px-3 text-right uppercase tracking-wider">
                      TỔNG CỘNG ({summaryTotals.soChuyen} chuyến):
                    </td>
                    <td className="py-2 px-2 text-right">{formatVND(summaryTotals.soTienBienLai)}</td>
                    <td className="py-2 px-2 text-right text-sky-300">{formatVND(summaryTotals.giaHopDong)}</td>
                    <td className="py-2 px-2 text-right text-amber-300">{formatVND(summaryTotals.chenhLech)}</td>
                    <td className="py-2 px-2 text-right">{formatVND(summaryTotals.giaChuaThue)}</td>
                    <td className="py-2 px-2 text-center">-</td>
                    <td className="py-2 px-2 text-right text-rose-300">
                      {formatVND(summaryTotals.soTienChietKhau)}
                    </td>
                    <td className="py-2 px-2 text-right text-[#8BC34A] text-sm">
                      {formatVND(summaryTotals.tongPhaiThu)}
                    </td>
                    <td></td>
                    <td></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* ========================================================================
          TAB 2: KHAI BÁO CÔNG TY ĐỐI TÁC
         ======================================================================== */}
      {subTab === 'CONG_TY' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-y-auto p-3 space-y-3">
          <form
            onSubmit={handleSubmitCongTy}
            className="bg-[#fafcf7] border border-slate-200 rounded-xl p-3 space-y-2.5 shrink-0"
          >
            <div className="text-xs font-bold text-slate-900 uppercase flex items-center gap-1.5">
              <Building2 size={15} className="text-[#558B2F]" />
              <span>
                {editingCongTyId
                  ? `Cập nhật Công ty đối tác #${editingCongTyId}`
                  : 'Khai Báo Công Ty Đối Tác Mới'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  Tên công ty đối tác <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  value={ctTenCongTy}
                  onChange={(e) => setCtTenCongTy(e.target.value)}
                  placeholder="VD: Công ty TNHH Du lịch Phú Quốc..."
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                  required
                />
              </div>

              <div className="lg:col-span-1">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  Tên khách sạn
                </label>
                <input
                  type="text"
                  value={ctTenKhachSan}
                  onChange={(e) => setCtTenKhachSan(e.target.value)}
                  placeholder="VD: Khách sạn Mường Thanh..."
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                />
              </div>

              <div className="lg:col-span-1">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  Mã số thuế
                </label>
                <input
                  type="text"
                  value={ctMaSoThue}
                  onChange={(e) => setCtMaSoThue(e.target.value)}
                  placeholder="VD: 1702123456"
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                />
              </div>

              <div className="lg:col-span-1">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  Phần trăm chiết khấu (%)
                </label>
                <input
                  type="number"
                  step="any"
                  min={0}
                  max={100}
                  value={ctPhanTramChietKhau}
                  onChange={(e) => setCtPhanTramChietKhau(e.target.value)}
                  placeholder="VD: 10"
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-purple-800"
                />
              </div>

              <div className="lg:col-span-1">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  Phần trăm thuế (%)
                </label>
                <input
                  type="number"
                  step="any"
                  min={0}
                  max={100}
                  value={ctPhanTramThue}
                  onChange={(e) => setCtPhanTramThue(e.target.value)}
                  placeholder="VD: 8 hoặc 10"
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-amber-800"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-5">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">Địa chỉ</label>
                <input
                  type="text"
                  value={ctDiaChi}
                  onChange={(e) => setCtDiaChi(e.target.value)}
                  placeholder="Nhập địa chỉ công ty / khách sạn..."
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">Ghi chú</label>
                <input
                  type="text"
                  value={ctGhiChu}
                  onChange={(e) => setCtGhiChu(e.target.value)}
                  placeholder="Ghi chú hợp đồng, liên hệ..."
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                />
              </div>
              <div className="sm:col-span-3 flex items-end justify-end gap-2">
                {editingCongTyId && (
                  <button
                    type="button"
                    onClick={resetCongTyForm}
                    className="h-8 px-3 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Hủy
                  </button>
                )}
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="h-8 px-4 rounded-lg bg-[#8BC34A] hover:bg-[#7cb342] text-slate-950 text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                >
                  <Plus size={14} />
                  <span>{editingCongTyId ? 'Cập nhật công ty' : 'Thêm công ty'}</span>
                </button>
              </div>
            </div>
          </form>

          {/* Thanh tìm kiếm công ty đối tác / khách sạn */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <div className="relative">
                <Search size={14} className="absolute left-2.5 top-2 text-slate-400" />
                <input
                  type="text"
                  value={searchCongTyTab}
                  onChange={(e) => setSearchCongTyTab(e.target.value)}
                  placeholder="Tìm theo tên công ty đối tác, tên khách sạn, mã số thuế..."
                  className="h-8 pl-8 pr-7 rounded-lg border border-slate-300 bg-white text-xs w-80 sm:w-96"
                />
                {searchCongTyTab && (
                  <button
                    type="button"
                    onClick={() => setSearchCongTyTab('')}
                    className="absolute right-2 top-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    title="Xóa từ khóa"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSearchCongTyTab((prev) => prev.trim())}
                className="h-8 px-3 rounded-lg bg-[#8BC34A] hover:bg-[#7cb342] text-slate-950 text-xs font-bold flex items-center gap-1 cursor-pointer shadow-2xs"
              >
                <Search size={13} />
                <span>Tìm kiếm</span>
              </button>
            </div>
            <div className="text-xs font-semibold text-slate-600">
               Tổng số: <span className="font-bold text-slate-900">{congTyList.length}</span> công ty / khách sạn
            </div>
          </div>

          <MultiSortActiveBar
            rules={congTySortRules}
            labels={CONG_TY_SORT_LABELS}
            onToggleDir={(key, nextDir) => handleSortCongTy(key, nextDir)}
            onRemove={(key) => handleSortCongTy(key, null)}
            onClearAll={() => setCongTySortRules([])}
          />

          {/* Danh sách công ty đối tác */}
          <div className="flex-1 border border-slate-200 rounded-xl overflow-auto bg-white">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-100 text-slate-700 border-b border-slate-200 font-bold uppercase text-[10px]">
                <tr>
                  <th className="py-2 px-3 w-10 text-center">#</th>
                  <MultiSortTh sortKey="tenCongTyDoiTac" sortRules={congTySortRules} onSort={handleSortCongTy} className="py-2 px-3">
                    Tên công ty đối tác
                  </MultiSortTh>
                  <MultiSortTh sortKey="tenKhachSan" sortRules={congTySortRules} onSort={handleSortCongTy} className="py-2 px-3">
                    Tên khách sạn
                  </MultiSortTh>
                  <MultiSortTh sortKey="maSoThue" sortRules={congTySortRules} onSort={handleSortCongTy} className="py-2 px-3">
                    Mã số thuế
                  </MultiSortTh>
                  <MultiSortTh sortKey="diaChi" sortRules={congTySortRules} onSort={handleSortCongTy} className="py-2 px-3">
                    Địa chỉ
                  </MultiSortTh>
                  <MultiSortTh sortKey="phanTramChietKhau" sortRules={congTySortRules} onSort={handleSortCongTy} align="center" className="py-2 px-3 text-center whitespace-nowrap">
                    % Chiết khấu
                  </MultiSortTh>
                  <MultiSortTh sortKey="phanTramThue" sortRules={congTySortRules} onSort={handleSortCongTy} align="center" className="py-2 px-3 text-center whitespace-nowrap">
                    % Thuế
                  </MultiSortTh>
                  <MultiSortTh sortKey="ghiChu" sortRules={congTySortRules} onSort={handleSortCongTy} className="py-2 px-3">
                    Ghi chú
                  </MultiSortTh>
                  <th className="py-2 px-3 text-center">Link Cố Định Cho Đối Tác</th>
                  <th className="py-2 px-3 text-center w-24">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedCongTyList.map((c, idx) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 text-center text-slate-500">{idx + 1}</td>
                      <td className="py-2 px-3 font-bold text-slate-900">{c.tenCongTyDoiTac}</td>
                      <td className="py-2 px-3 font-semibold text-blue-800">{c.tenKhachSan || '-'}</td>
                      <td className="py-2 px-3 font-mono text-slate-700">{c.maSoThue || '-'}</td>
                      <td className="py-2 px-3 text-slate-700">{c.diaChi || '-'}</td>
                      <td className="py-2 px-3 text-center font-bold text-purple-800">
                        {c.phanTramChietKhau}%
                      </td>
                      <td className="py-2 px-3 text-center font-bold text-amber-800">
                        {c.phanTramThue}%
                      </td>
                      <td className="py-2 px-3 text-slate-600">{c.ghiChu || '-'}</td>
                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        {c.shareToken ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleCopyPartnerLink(c)}
                              className="px-2 py-1 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-800 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                              title="Sao chép link cố định gửi cho công ty đối tác"
                            >
                              <Copy size={12} />
                              <span>Copy Link</span>
                            </button>
                            <a
                              href={`/tra-cuu-cong-no/${c.shareToken}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1 rounded-md bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700"
                              title="Mở trang tra cứu công nợ của đối tác trong tab mới"
                            >
                              <ExternalLink size={13} />
                            </a>
                            <button
                              type="button"
                              onClick={() => handleRegeneratePartnerLink(c)}
                              className="p-1 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-700 cursor-pointer"
                              title="Đổi link mới (Thu hồi link cũ)"
                            >
                              <RefreshCw size={13} />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleRegeneratePartnerLink(c)}
                            className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] cursor-pointer"
                          >
                            Tạo Link
                          </button>
                        )}
                      </td>
                      <td className="py-2 px-3 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCongTyId(c.id);
                              setCtTenCongTy(c.tenCongTyDoiTac);
                              setCtTenKhachSan(c.tenKhachSan || '');
                              setCtMaSoThue(c.maSoThue || '');
                              setCtDiaChi(c.diaChi || '');
                              setCtPhanTramChietKhau(String(c.phanTramChietKhau || 0));
                              setCtPhanTramThue(String(c.phanTramThue || 0));
                              setCtGhiChu(c.ghiChu || '');
                            }}
                            className="p-1 rounded hover:bg-blue-100 text-blue-600 cursor-pointer"
                            title="Sửa công ty"
                          >
                            <Edit3 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCongTy(c.id, c.tenCongTyDoiTac)}
                            className="p-1 rounded hover:bg-rose-100 text-rose-600 cursor-pointer"
                            title="Xóa công ty"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================================
          TAB 3: KHAI BÁO GIÁ HỢP ĐỒNG
         ======================================================================== */}
      {subTab === 'GIA_HOP_DONG' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-y-auto p-3 space-y-3">
          <form
            onSubmit={handleSubmitGiaHd}
            className="bg-[#fafcf7] border border-slate-200 rounded-xl p-3 space-y-2.5 shrink-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900 uppercase flex items-center gap-1.5">
                <Route size={15} className="text-[#558B2F]" />
                <span>
                  {editingGiaHdId
                    ? `Cập nhật Giá Hợp Đồng #${editingGiaHdId}`
                    : 'Khai Báo Giá Hợp Đồng Theo Lộ Trình'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  Hợp đồng của công ty <span className="text-rose-600">*</span>
                </label>
                <select
                  value={ghdCongTyId}
                  onChange={(e) => {
                    const cid = e.target.value;
                    setGhdCongTyId(cid);
                    const cty = congTyList.find((c) => String(c.id) === String(cid));
                    if (cty && !editingGiaHdId) {
                      setGhdDiemDi(cty.tenKhachSan || cty.tenCongTyDoiTac || '');
                    }
                  }}
                  className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                  required
                >
                  <option value="">-- Chọn công ty đối tác --</option>
                  {congTyList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.tenCongTyDoiTac} {c.tenKhachSan ? `(${c.tenKhachSan})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-2">
                <div className="flex items-center justify-between mb-0.5">
                  <label className="block text-[11px] font-bold text-slate-700">
                    Điểm đi <span className="text-rose-600">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const tmp = ghdDiemDi;
                      setGhdDiemDi(ghdDiemDen);
                      setGhdDiemDen(tmp);
                    }}
                    title="Đổi vị trí Điểm đi ⇄ Điểm đến"
                    className="text-[10px] font-bold text-emerald-700 hover:text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-1.5 rounded cursor-pointer"
                  >
                    ⇄ Đảo
                  </button>
                </div>
                <input
                  type="text"
                  value={ghdDiemDi}
                  onChange={(e) => setGhdDiemDi(e.target.value)}
                  placeholder="VD: Khách sạn Ancarine"
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                  required
                />
              </div>

              <div className="lg:col-span-2">
                <div className="flex items-center justify-between mb-0.5">
                  <label className="block text-[11px] font-bold text-slate-700">
                    Điểm đến <span className="text-rose-600">*</span>
                  </label>
                  {ghdCongTyId && (
                    <button
                      type="button"
                      onClick={() => {
                        const cty = congTyList.find((c) => String(c.id) === String(ghdCongTyId));
                        if (cty) setGhdDiemDen(cty.tenKhachSan || cty.tenCongTyDoiTac || '');
                      }}
                      title="Điền tên khách sạn của công ty vào Điểm đến"
                      className="text-[10px] font-semibold text-blue-700 hover:underline cursor-pointer"
                    >
                      + Khách sạn
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={ghdDiemDen}
                  onChange={(e) => setGhdDiemDen(e.target.value)}
                  placeholder="VD: Sân Bay"
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                  required
                />
              </div>

              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  Giá 4 chỗ hợp đồng (VNĐ)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  disabled={ghdIsGiaTheoBienLai}
                  value={formatNumericInputVN(ghdGia4Cho)}
                  onChange={(e) => setGhdGia4Cho(parseNumericInputVN(e.target.value))}
                  placeholder={ghdIsGiaTheoBienLai ? 'Theo biên lai' : 'VD: 305.000'}
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white disabled:bg-slate-100 text-xs font-bold text-blue-900"
                />
              </div>

              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  Giá 7 chỗ hợp đồng (VNĐ)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  disabled={ghdIsGiaTheoBienLai}
                  value={formatNumericInputVN(ghdGia7Cho)}
                  onChange={(e) => setGhdGia7Cho(parseNumericInputVN(e.target.value))}
                  placeholder={ghdIsGiaTheoBienLai ? 'Theo biên lai' : 'VD: 335.000'}
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white disabled:bg-slate-100 text-xs font-bold text-blue-900"
                />
              </div>

              <div className="lg:col-span-1 flex items-end">
                <label
                  title="Tick chọn để áp dụng lộ trình này cho cả 2 chiều: Điểm đi → Điểm đến và Điểm đến → Điểm đi"
                  className={`flex items-center gap-1.5 h-8 px-2 rounded-lg border text-[11px] font-bold cursor-pointer select-none w-full justify-center transition ${
                    ghdIsHaiChieu
                      ? 'border-emerald-500 bg-emerald-100 text-emerald-950'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={ghdIsHaiChieu}
                    onChange={(e) => setGhdIsHaiChieu(e.target.checked)}
                    className="rounded text-emerald-600"
                  />
                  <span>2 chiều ⇄</span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ghdIsHaiChieu}
                    onChange={(e) => setGhdIsHaiChieu(e.target.checked)}
                  />
                  <span>Áp dụng 2 chiều (Điểm đi ⇄ Điểm đến dùng chung giá HĐ)</span>
                </label>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ghdIsGiaTheoBienLai}
                    onChange={(e) => setGhdIsGiaTheoBienLai(e.target.checked)}
                  />
                  <span>Tick chọn giá hợp đồng theo giá biên lai (Giá HĐ = Giá biên lai)</span>
                </label>
                <input
                  type="text"
                  value={ghdGhiChu}
                  onChange={(e) => setGhdGhiChu(e.target.value)}
                  placeholder="Ghi chú lộ trình..."
                  className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs w-56"
                />
              </div>

              <div className="flex items-center gap-2">
                {editingGiaHdId && (
                  <button
                    type="button"
                    onClick={resetGiaHdForm}
                    className="h-8 px-3 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Hủy
                  </button>
                )}
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="h-8 px-4 rounded-lg bg-[#8BC34A] hover:bg-[#7cb342] text-slate-950 text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                >
                  <Plus size={14} />
                  <span>{editingGiaHdId ? 'Cập nhật lộ trình HĐ' : 'Thêm lộ trình HĐ'}</span>
                </button>
              </div>
            </div>
          </form>

          {/* Filter & Search by Company / Hotel */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-700">Lọc theo công ty:</span>
              <select
                value={filterGiaHdCongTyId}
                onChange={(e) => setFilterGiaHdCongTyId(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold max-w-xs"
              >
                <option value="ALL">Tất cả công ty ({giaHopDongList.length} lộ trình)</option>
                {congTyList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.tenCongTyDoiTac} {c.tenKhachSan ? `(${c.tenKhachSan})` : ''}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1.5">
                <div className="relative">
                  <Search size={14} className="absolute left-2.5 top-2 text-slate-400" />
                  <input
                    type="text"
                    value={searchGiaHdTab}
                    onChange={(e) => setSearchGiaHdTab(e.target.value)}
                    placeholder="Tìm tên công ty, khách sạn, điểm đi/đến..."
                    className="h-8 pl-8 pr-7 rounded-lg border border-slate-300 bg-white text-xs w-72"
                  />
                  {searchGiaHdTab && (
                    <button
                      type="button"
                      onClick={() => setSearchGiaHdTab('')}
                      className="absolute right-2 top-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      title="Xóa tìm kiếm"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSearchGiaHdTab((prev) => prev.trim())}
                  className="h-8 px-3 rounded-lg bg-[#8BC34A] hover:bg-[#7cb342] text-slate-950 text-xs font-bold flex items-center gap-1 cursor-pointer shadow-2xs"
                >
                  <Search size={13} />
                  <span>Tìm kiếm</span>
                </button>
              </div>
            </div>
          </div>

          <MultiSortActiveBar
            rules={giaHdSortRules}
            labels={GIA_HD_SORT_LABELS}
            onToggleDir={(key, nextDir) => handleSortGiaHd(key, nextDir)}
            onRemove={(key) => handleSortGiaHd(key, null)}
            onClearAll={() => setGiaHdSortRules([])}
          />

          {/* Table Gia Hop Dong */}
          <div className="flex-1 border border-slate-200 rounded-xl overflow-auto bg-white">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-100 text-slate-700 border-b border-slate-200 font-bold uppercase text-[10px]">
                <tr>
                  <th className="py-2 px-3 w-10 text-center">#</th>
                  <MultiSortTh sortKey="tenCongTyDoiTac" sortRules={giaHdSortRules} onSort={handleSortGiaHd} className="py-2 px-3">
                    Công ty đối tác
                  </MultiSortTh>
                  <MultiSortTh sortKey="tenKhachSan" sortRules={giaHdSortRules} onSort={handleSortGiaHd} className="py-2 px-3">
                    Khách sạn
                  </MultiSortTh>
                  <MultiSortTh sortKey="diemDi" sortRules={giaHdSortRules} onSort={handleSortGiaHd} className="py-2 px-3">
                    Điểm đi
                  </MultiSortTh>
                  <MultiSortTh sortKey="diemDen" sortRules={giaHdSortRules} onSort={handleSortGiaHd} className="py-2 px-3">
                    Điểm đến
                  </MultiSortTh>
                  <MultiSortTh sortKey="gia4Cho" sortRules={giaHdSortRules} onSort={handleSortGiaHd} align="right" className="py-2 px-3 text-right whitespace-nowrap">
                    Giá 4 chỗ HĐ
                  </MultiSortTh>
                  <MultiSortTh sortKey="gia7Cho" sortRules={giaHdSortRules} onSort={handleSortGiaHd} align="right" className="py-2 px-3 text-right whitespace-nowrap">
                    Giá 7 chỗ HĐ
                  </MultiSortTh>
                  <MultiSortTh sortKey="isGiaTheoBienLai" sortRules={giaHdSortRules} onSort={handleSortGiaHd} align="center" className="py-2 px-3 text-center whitespace-nowrap">
                    Tính theo biên lai
                  </MultiSortTh>
                  <MultiSortTh sortKey="ghiChu" sortRules={giaHdSortRules} onSort={handleSortGiaHd} className="py-2 px-3">
                    Ghi chú
                  </MultiSortTh>
                  <th className="py-2 px-3 text-center w-24">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedGiaHopDongList.map((g, idx) => (
                    <tr key={g.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 text-center text-slate-500">{idx + 1}</td>
                      <td className="py-2 px-3 font-bold text-slate-900">{g.tenCongTyDoiTac}</td>
                      <td className="py-2 px-3 text-blue-800 font-semibold">{g.tenKhachSan || '-'}</td>
                      <td className="py-2 px-3 font-semibold text-slate-800">{g.diemDi}</td>
                      <td className="py-2 px-3 font-semibold text-slate-800">
                        {g.isHaiChieu ? (
                          <span className="inline-flex items-center px-1.5 py-0.2 mr-1.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]" title="Áp dụng 2 chiều (Điểm đi ⇄ Điểm đến)">
                            ⇄ 2 chiều
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-1.5 py-0.2 mr-1.5 rounded bg-slate-100 text-slate-600 font-semibold text-[10px]" title="Chỉ áp dụng 1 chiều (Điểm đi → Điểm đến)">
                            → 1 chiều
                          </span>
                        )}
                        {g.diemDen}
                      </td>
                      <td className="py-2 px-3 text-right font-bold text-blue-900">
                        {g.isGiaTheoBienLai ? 'Theo biên lai' : `${formatVND(g.gia4Cho)} đ`}
                      </td>
                      <td className="py-2 px-3 text-right font-bold text-blue-900">
                        {g.isGiaTheoBienLai ? 'Theo biên lai' : `${formatVND(g.gia7Cho)} đ`}
                      </td>
                      <td className="py-2 px-3 text-center">
                        {g.isGiaTheoBienLai ? (
                          <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">
                            Giá theo biên lai
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                            Giá cố định HĐ
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-600">{g.ghiChu || '-'}</td>
                      <td className="py-2 px-3 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingGiaHdId(g.id);
                              setGhdCongTyId(String(g.congTyDoiTacId));
                              setGhdDiemDi(g.diemDi);
                              setGhdDiemDen(g.diemDen);
                              setGhdGia4Cho(String(g.gia4Cho || 0));
                              setGhdGia7Cho(String(g.gia7Cho || 0));
                              setGhdIsGiaTheoBienLai(Boolean(g.isGiaTheoBienLai));
                              setGhdIsHaiChieu(Boolean(g.isHaiChieu));
                              setGhdGhiChu(g.ghiChu || '');
                            }}
                            className="p-1 rounded hover:bg-blue-100 text-blue-600 cursor-pointer"
                          >
                            <Edit3 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteGiaHd(g.id)}
                            className="p-1 rounded hover:bg-rose-100 text-rose-600 cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================================
          TAB 4: KHAI BÁO THẺ CHO CÔNG TY (QRCODE 4 SỐ / THẺ GIẤY TỪ SỐ - ĐẾN SỐ)
         ======================================================================== */}
      {subTab === 'THE_DOI_TAC' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-y-auto p-3 space-y-3">
          <form
            onSubmit={handleSubmitThe}
            className="bg-[#fafcf7] border border-slate-200 rounded-xl p-3 space-y-2.5 shrink-0"
          >
            <div className="text-xs font-bold text-slate-900 uppercase flex items-center gap-1.5">
              <CreditCard size={15} className="text-[#558B2F]" />
              <span>
                {editingTheId
                  ? `Cập nhật Khai Báo Thẻ #${editingTheId}`
                  : 'Khai Báo Thẻ Cho Công Ty (QRCode 4 Số Hoặc Dải Thẻ Giấy)'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
              <div className="lg:col-span-4">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  Công ty đối tác sở hữu thẻ <span className="text-rose-600">*</span>
                </label>
                <select
                  value={theCongTyId}
                  onChange={(e) => setTheCongTyId(e.target.value)}
                  className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                  required
                >
                  <option value="">-- Chọn công ty đối tác --</option>
                  {congTyList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.tenCongTyDoiTac} {c.tenKhachSan ? `(${c.tenKhachSan})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-3">
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                  Hình thức thẻ <span className="text-rose-600">*</span>
                </label>
                <div className="grid grid-cols-2 gap-1.5 h-8">
                  <button
                    type="button"
                    onClick={() => setTheLoaiThe('QRCODE')}
                    className={`rounded-lg text-xs font-bold border flex items-center justify-center gap-1 cursor-pointer ${
                      theLoaiThe === 'QRCODE'
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    <QrCode size={13} />
                    <span>QRCode (4 số)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheLoaiThe('GIAY')}
                    className={`rounded-lg text-xs font-bold border flex items-center justify-center gap-1 cursor-pointer ${
                      theLoaiThe === 'GIAY'
                        ? 'bg-blue-600 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    <Ticket size={13} />
                    <span>Mã số giấy</span>
                  </button>
                </div>
              </div>

              {theLoaiThe === 'QRCODE' ? (
                <div className="lg:col-span-3">
                  <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                    Mã số QRCode (Cố định 4 chữ số) <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    maxLength={4}
                    value={theMaSoQr}
                    onChange={(e) => setTheMaSoQr(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="VD: 0125"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold text-emerald-800"
                    required
                  />
                </div>
              ) : (
                <>
                  <div className="lg:col-span-1">
                    <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                      Từ số <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={theTuSo}
                      onChange={(e) => setTheTuSo(e.target.value)}
                      placeholder="100"
                      className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold text-blue-800"
                      required
                    />
                  </div>
                  <div className="lg:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                      Đến số <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={theDenSo}
                      onChange={(e) => setTheDenSo(e.target.value)}
                      placeholder="200"
                      className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold text-blue-800"
                      required
                    />
                  </div>
                </>
              )}

              <div className="lg:col-span-2 flex items-end justify-end gap-1.5">
                {editingTheId && (
                  <button
                    type="button"
                    onClick={resetTheForm}
                    className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Hủy
                  </button>
                )}
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="h-8 px-3.5 rounded-lg bg-[#8BC34A] hover:bg-[#7cb342] text-slate-950 text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                >
                  <Plus size={14} />
                  <span>{editingTheId ? 'Cập nhật thẻ' : 'Lưu thẻ'}</span>
                </button>
              </div>
            </div>
          </form>

          {/* Filter & Search by Company / Hotel */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-700">Lọc theo công ty:</span>
              <select
                value={filterTheCongTyId}
                onChange={(e) => setFilterTheCongTyId(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold max-w-xs"
              >
                <option value="ALL">Tất cả công ty ({theDoiTacList.length} khai báo thẻ)</option>
                {congTyList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.tenCongTyDoiTac} {c.tenKhachSan ? `(${c.tenKhachSan})` : ''}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1.5">
                <div className="relative">
                  <Search size={14} className="absolute left-2.5 top-2 text-slate-400" />
                  <input
                    type="text"
                    value={searchTheTab}
                    onChange={(e) => setSearchTheTab(e.target.value)}
                    placeholder="Tìm tên công ty, khách sạn, mã thẻ QR/giấy..."
                    className="h-8 pl-8 pr-7 rounded-lg border border-slate-300 bg-white text-xs w-72"
                  />
                  {searchTheTab && (
                    <button
                      type="button"
                      onClick={() => setSearchTheTab('')}
                      className="absolute right-2 top-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      title="Xóa tìm kiếm"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSearchTheTab((prev) => prev.trim())}
                  className="h-8 px-3 rounded-lg bg-[#8BC34A] hover:bg-[#7cb342] text-slate-950 text-xs font-bold flex items-center gap-1 cursor-pointer shadow-2xs"
                >
                  <Search size={13} />
                  <span>Tìm kiếm</span>
                </button>
              </div>
            </div>
          </div>

          <MultiSortActiveBar
            rules={theSortRules}
            labels={THE_SORT_LABELS}
            onToggleDir={(key, nextDir) => handleSortThe(key, nextDir)}
            onRemove={(key) => handleSortThe(key, null)}
            onClearAll={() => setTheSortRules([])}
          />

          {/* Table The Doi Tac */}
          <div className="flex-1 border border-slate-200 rounded-xl overflow-auto bg-white">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-100 text-slate-700 border-b border-slate-200 font-bold uppercase text-[10px]">
                <tr>
                  <th className="py-2 px-3 w-10 text-center">#</th>
                  <MultiSortTh sortKey="tenCongTyDoiTac" sortRules={theSortRules} onSort={handleSortThe} className="py-2 px-3">
                    Công ty đối tác
                  </MultiSortTh>
                  <MultiSortTh sortKey="tenKhachSan" sortRules={theSortRules} onSort={handleSortThe} className="py-2 px-3">
                    Tên khách sạn
                  </MultiSortTh>
                  <MultiSortTh sortKey="loaiThe" sortRules={theSortRules} onSort={handleSortThe} align="center" className="py-2 px-3 text-center whitespace-nowrap">
                    Hình thức thẻ
                  </MultiSortTh>
                  <MultiSortTh sortKey="maThe" sortRules={theSortRules} onSort={handleSortThe} align="center" className="py-2 px-3 text-center whitespace-nowrap">
                    Mã QRCode (4 số) / Dải số thẻ giấy
                  </MultiSortTh>
                  <MultiSortTh sortKey="ghiChu" sortRules={theSortRules} onSort={handleSortThe} className="py-2 px-3">
                    Ghi chú
                  </MultiSortTh>
                  <th className="py-2 px-3 text-center w-24">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedTheDoiTacList.map((t, idx) => (
                    <tr key={t.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 text-center text-slate-500">{idx + 1}</td>
                      <td className="py-2 px-3 font-bold text-slate-900">{t.tenCongTyDoiTac}</td>
                      <td className="py-2 px-3 text-blue-800 font-semibold">{t.tenKhachSan || '-'}</td>
                      <td className="py-2 px-3 text-center">
                        {t.loaiThe === 'QRCODE' ? (
                          <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                            Mã số QRCode (4 số)
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-bold text-[10px]">
                            Mã số giấy (Theo dải)
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-center font-mono font-bold text-sm">
                        {t.loaiThe === 'QRCODE' ? (
                          <span className="text-emerald-800">{t.maSoQr}</span>
                        ) : (
                          <span className="text-blue-800">
                            Từ số {t.tuSo} → Đến số {t.denSo}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-600">{t.ghiChu || '-'}</td>
                      <td className="py-2 px-3 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTheId(t.id);
                              setTheCongTyId(String(t.congTyDoiTacId));
                              setTheLoaiThe(t.loaiThe === 'GIAY' ? 'GIAY' : 'QRCODE');
                              setTheMaSoQr(t.maSoQr || '');
                              setTheTuSo(t.tuSo !== null ? String(t.tuSo) : '');
                              setTheDenSo(t.denSo !== null ? String(t.denSo) : '');
                              setTheGhiChu(t.ghiChu || '');
                            }}
                            className="p-1 rounded hover:bg-blue-100 text-blue-600 cursor-pointer"
                          >
                            <Edit3 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteThe(t.id)}
                            className="p-1 rounded hover:bg-rose-100 text-rose-600 cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

