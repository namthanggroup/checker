'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { normalizeDriverCode } from '@/lib/driverCodeNormalizer';
import {
  Plus,
  Trash2,
  Search,
  Warehouse,
  RefreshCw,
  User,
  Edit2,
  Upload,
  FileSpreadsheet,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import ImportDoiXeModal from './ImportDoiXeModal';
import {
  ModalShell,
  Button,
  AlertBanner,
  StatusBadge,
  SearchableSelect,
  useConfirm,
} from '@/components/ui';

interface PhanCongRecord {
  id: number;
  maTaiXe: string;
  hoTenTaiXe: string;
  sdtTaiXe?: string | null;
  tenBaiXe: string;
  khuVuc?: string | null;
  isActive: boolean;
  ngayTao?: string | null;
}

interface BaiXeOption {
  tenBaiXe: string;
  khuVuc?: string;
}

interface NhanVienOption {
  maTaiXe: string;
  hoTenTaiXe: string;
}

interface StatByBaiXe {
  tenBaiXe: string;
  count: number;
  khuVuc: string;
}

type SortField = 'maTaiXe' | 'hoTenTaiXe' | 'tenBaiXe';
type SortDir = 'asc' | 'desc';

interface TaiXeBaiXeModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  onUpdated?: () => void;
  currentUser?: any;
  khuVucs?: string[];
  isInline?: boolean;
}

export default function TaiXeBaiXeModal({
  isOpen,
  onClose,
  onUpdated,
  currentUser,
  khuVucs = [],
  isInline = false,
}: TaiXeBaiXeModalProps) {
  const { confirm, showAlert, showToast } = useConfirm();
  const [records, setRecords] = useState<PhanCongRecord[]>([]);
  const [baiXeOptions, setBaiXeOptions] = useState<BaiXeOption[]>([]);
  const [nhanVienOptions, setNhanVienOptions] = useState<NhanVienOption[]>([]);
  const [statsByBaiXe, setStatsByBaiXe] = useState<StatByBaiXe[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [detailItem, setDetailItem] = useState<PhanCongRecord | null>(null);

  // Filters & Sort (Mặc định sắp xếp Mã nhân viên A-Z)
  const [search, setSearch] = useState('');
  const [selectedFilterBaiXe, setSelectedFilterBaiXe] = useState('ALL');
  const [sortField, setSortField] = useState<SortField>('maTaiXe');
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  // Form Thêm mới - Chỉ cần Bãi Xe + Mã Nhân Viên (tự động hiện Tên Nhân Viên)
  const [inputTenBaiXe, setInputTenBaiXe] = useState('Kiên Giang Rạch Giá');
  const [customTenBaiXe, setCustomTenBaiXe] = useState('');
  const [inputMaNV, setInputMaNV] = useState('');
  const [detectedTenNV, setDetectedTenNV] = useState('');

  // Chỉnh sửa bãi xe nhanh cho 1 dòng
  const [editingRowId, setEditingRowId] = useState<number | null>(null);
  const [editingNewBaiXe, setEditingNewBaiXe] = useState('');

  const onUpdatedRef = useRef(onUpdated);
  useEffect(() => {
    onUpdatedRef.current = onUpdated;
  }, [onUpdated]);

  useEffect(() => {
    if (isInline || typeof window === 'undefined') return;

    const syncStagingCuocKhachFromLocal = async () => {
      try {
        const keys = Object.keys(localStorage).filter((k) => k.startsWith('checker_staging_cuockhach_'));
        for (const k of keys) {
          const raw = localStorage.getItem(k);
          if (!raw) continue;
          let parsed: any[] = [];
          try {
            parsed = JSON.parse(raw);
          } catch {
            continue;
          }
          if (!Array.isArray(parsed) || parsed.length === 0) continue;

          const dateMatch = k.match(/(\d{4}-\d{2}-\d{2})$/);
          const ngayDoiSoat = dateMatch ? dateMatch[1] : '';
          const firstBd = String(parsed[0]?.batDau || '');
          const syncFlagKey = `synced_ck_staging_v2_${k}_${parsed.length}_${firstBd}`;
          if (sessionStorage.getItem(syncFlagKey) === '1') continue;

          sessionStorage.setItem(syncFlagKey, '1');
          const res = await fetch('/api/checker/import', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(currentUser?.id ? { 'x-user-id': String(currentUser.id) } : {}),
            },
            body: JSON.stringify({
              tab: 'so-lieu-cuoc-khach',
              rows: parsed,
              ngayDoiSoat,
            }),
          });
          if (res.ok) {
            onUpdatedRef.current?.();
          } else {
            sessionStorage.removeItem(syncFlagKey);
          }
        }
      } catch (err) {
        console.warn('Auto-sync stagingCuocKhach error:', err);
      }
    };

    syncStagingCuocKhachFromLocal();
  }, [isInline, currentUser?.id, onUpdated]);

  const employeeMap = useMemo(() => {
    const map = new Map<string, string>();
    nhanVienOptions.forEach((nv) => {
      if (nv.maTaiXe) {
        map.set(nv.maTaiXe.toUpperCase().replace(/\s+/g, ''), nv.hoTenTaiXe);
      }
    });
    return map;
  }, [nhanVienOptions]);

  useEffect(() => {
    const clean = inputMaNV.trim().toUpperCase().replace(/\s+/g, '');
    if (!clean) {
      setDetectedTenNV('');
      return;
    }

    if (clean.includes(',') || clean.includes('\n') || clean.includes(';')) {
      const codes = clean
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      setDetectedTenNV(`Đã nhập danh sách ${codes.length} mã nhân viên`);
      return;
    }

    const normClean = normalizeDriverCode(clean);
    if (employeeMap.has(normClean)) {
      setDetectedTenNV(employeeMap.get(normClean)!);
    } else if (employeeMap.has(clean)) {
      setDetectedTenNV(employeeMap.get(clean)!);
    } else {
      const existing = records.find(
        (r) => r.maTaiXe.toUpperCase() === normClean || r.maTaiXe.toUpperCase() === clean
      );
      if (existing) {
        setDetectedTenNV(existing.hoTenTaiXe);
      } else {
        setDetectedTenNV('');
      }
    }
  }, [inputMaNV, employeeMap, records]);

  const fetchRecords = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (selectedFilterBaiXe && selectedFilterBaiXe !== 'ALL') {
        params.set('tenBaiXe', selectedFilterBaiXe);
      }

      const headers: Record<string, string> = {};
      if (currentUser?.id) {
        headers['x-user-id'] = String(currentUser.id);
      }

      const res = await fetch(`/api/checker/tai-xe-bai-xe?${params.toString()}`, { headers });
      const json = await res.json();
      if (json.success) {
        setRecords(json.data || []);
        if (json.danhSachBaiXeOptions) {
          setBaiXeOptions(json.danhSachBaiXeOptions);
        }
        if (json.danhSachNhanVienOptions) {
          setNhanVienOptions(json.danhSachNhanVienOptions);
        }
        if (json.statsByBaiXe) {
          setStatsByBaiXe(json.statsByBaiXe);
        }
      } else {
        setErrorMessage(json.error || 'Không thể tải danh sách phân công bãi xe tài xế');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Lỗi kết nối khi tải danh sách');
    } finally {
      setIsLoading(false);
    }
  }, [search, selectedFilterBaiXe, currentUser?.id]);

  useEffect(() => {
    if (isInline || isOpen) {
      fetchRecords();
      setSuccessMessage(null);
      setErrorMessage(null);
    }
  }, [isInline, isOpen, fetchRecords]);

  const sortedRecords = useMemo(() => {
    const list = [...records];
    list.sort((a, b) => {
      if (sortField === 'maTaiXe') {
        const cmp = (a.maTaiXe || '').localeCompare(b.maTaiXe || '', 'vi', {
          numeric: true,
          sensitivity: 'base',
        });
        if (cmp !== 0) return sortDir === 'asc' ? cmp : -cmp;
        return (a.hoTenTaiXe || '').localeCompare(b.hoTenTaiXe || '', 'vi', {
          sensitivity: 'base',
        });
      }
      if (sortField === 'hoTenTaiXe') {
        const cmp = (a.hoTenTaiXe || '').localeCompare(b.hoTenTaiXe || '', 'vi', {
          sensitivity: 'base',
        });
        if (cmp !== 0) return sortDir === 'asc' ? cmp : -cmp;
        return (a.maTaiXe || '').localeCompare(b.maTaiXe || '', 'vi', {
          numeric: true,
          sensitivity: 'base',
        });
      }
      const cmp = (a.tenBaiXe || '').localeCompare(b.tenBaiXe || '', 'vi', {
        numeric: true,
        sensitivity: 'base',
      });
      if (cmp !== 0) return sortDir === 'asc' ? cmp : -cmp;
      return (a.maTaiXe || '').localeCompare(b.maTaiXe || '', 'vi', {
        numeric: true,
        sensitivity: 'base',
      });
    });
    return list;
  }, [records, sortField, sortDir]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown size={12} className="text-slate-400 opacity-70" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp size={12} className="text-[#2E7D32]" />
    ) : (
      <ArrowDown size={12} className="text-[#2E7D32]" />
    );
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputMaNV.trim()) {
      setErrorMessage('Vui lòng chọn hoặc nhập Mã nhân viên');
      return;
    }

    const finalTenBaiXe = inputTenBaiXe === 'KHAC' ? customTenBaiXe.trim() : inputTenBaiXe.trim();
    if (!finalTenBaiXe) {
      setErrorMessage('Vui lòng chọn hoặc nhập Tên bãi xe (Ví dụ: Năm Căn, Sông Đốc...)');
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser?.id) {
        headers['x-user-id'] = String(currentUser.id);
      }

      const res = await fetch('/api/checker/tai-xe-bai-xe', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          maTaiXe: inputMaNV.trim(),
          tenBaiXe: finalTenBaiXe,
          hoTenTaiXe: detectedTenNV && !detectedTenNV.startsWith('Đã nhập') ? detectedTenNV : undefined,
        }),
      });

      const json = await res.json();
      if (json.success) {
        setSuccessMessage(json.message || `Đã phân công tài xế vào bãi xe "${finalTenBaiXe}" thành công!`);
        setInputMaNV('');
        setDetectedTenNV('');
        setCustomTenBaiXe('');
        await fetchRecords();
        if (onUpdated) onUpdated();
      } else {
        setErrorMessage(json.error || 'Lỗi khi lưu phân công bãi xe');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Lỗi kết nối khi lưu');
    } finally {
      setIsSaving(false);
    }
  };

  const handleQuickUpdateBaiXe = async (item: PhanCongRecord, newBaiXe: string) => {
    if (!newBaiXe.trim()) return;
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser?.id) {
        headers['x-user-id'] = String(currentUser.id);
      }
      const res = await fetch('/api/checker/tai-xe-bai-xe', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          maTaiXe: item.maTaiXe,
          hoTenTaiXe: item.hoTenTaiXe,
          tenBaiXe: newBaiXe.trim(),
        }),
      });
      const json = await res.json();
      if (json.success) {
        setEditingRowId(null);
        showToast(`Đã cập nhật đội xe cho ${item.hoTenTaiXe} thành "${newBaiXe.trim()}"`, 'success');
        await fetchRecords();
        if (onUpdated) onUpdated();
      } else {
        await showAlert({
          title: 'Lỗi cập nhật đội xe',
          message: json.error || 'Lỗi khi cập nhật bãi xe',
          variant: 'danger',
        });
      }
    } catch (err: any) {
      await showAlert({
        title: 'Lỗi kết nối',
        message: err.message || 'Lỗi kết nối',
        variant: 'danger',
      });
    }
  };

  const handleDelete = async (item: PhanCongRecord) => {
    const ok = await confirm({
      title: 'Xác nhận xóa phân công đội xe',
      message: `Xác nhận xóa tài xế ${item.hoTenTaiXe} (${item.maTaiXe}) khỏi bãi xe "${item.tenBaiXe}"?`,
      confirmLabel: 'Xóa phân công',
      variant: 'danger',
    });
    if (!ok) return;

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser?.id) {
        headers['x-user-id'] = String(currentUser.id);
      }
      const res = await fetch('/api/checker/tai-xe-bai-xe', {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ id: item.id, maTaiXe: item.maTaiXe }),
      });

      const json = await res.json();
      if (json.success) {
        setSuccessMessage(`Đã xóa tài xế ${item.hoTenTaiXe} khỏi bãi xe!`);
        if (detailItem?.id === item.id) setDetailItem(null);
        await fetchRecords();
        if (onUpdated) onUpdated();
      } else {
        await showAlert({
          title: 'Lỗi xóa phân công',
          message: json.error || 'Lỗi khi xóa',
          variant: 'danger',
        });
      }
    } catch (err: any) {
      await showAlert({
        title: 'Lỗi kết nối',
        message: err.message || 'Lỗi kết nối khi xóa',
        variant: 'danger',
      });
    }
  };

  const handleExportExcel = async () => {
    if (!sortedRecords || sortedRecords.length === 0) {
      await showAlert({
        title: 'Chưa có dữ liệu',
        message: 'Không có dữ liệu phân công đội xe để xuất Excel',
        variant: 'warning',
      });
      return;
    }
    const exportData = sortedRecords.map((r, idx) => ({
      STT: idx + 1,
      'MÃ NHÂN VIÊN': r.maTaiXe || '',
      'HỌ VÀ TÊN': r.hoTenTaiXe || '',
      'Họ Tên - MNV': `${r.hoTenTaiXe || ''} - ${r.maTaiXe || ''}`.trim(),
      'ĐỘI XE (MỤC 34)': r.tenBaiXe || '',
      'KHU VỰC': r.khuVuc || '',
      'SỐ ĐIỆN THOẠI': r.sdtTaiXe || '',
    }));
    const ws = XLSX.utils.json_to_sheet(exportData);
    ws['!cols'] = [
      { wch: 6 },
      { wch: 16 },
      { wch: 26 },
      { wch: 34 },
      { wch: 24 },
      { wch: 16 },
      { wch: 16 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'DoiXe_TaiXe');
    XLSX.writeFile(wb, `DanhSach_DoiXe_Muc34_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  if (!isInline && !isOpen) return null;

  const distinctBaiXeList = Array.from(
    new Set([
      'Kiên Giang Rạch Giá',
      'Kiên Giang Hà Tiên',
      'Năm Căn',
      'Sông Đốc',
      'Cà Mau',
      'Bạc Liêu',
      'Vĩnh Long',
      'Phú Quốc',
      'Sóc Trăng',
      'Hậu Giang',
      'Cần Thơ',
      ...baiXeOptions.map((b) => b.tenBaiXe),
    ])
  ).filter(Boolean);

  const baiXeSelectOptions = [
    ...distinctBaiXeList.map((bx) => ({ value: bx, label: bx })),
    { value: 'KHAC', label: '+ Nhập đội xe khác...' },
  ];

  const totalCountAll = statsByBaiXe.reduce((sum, s) => sum + Number(s.count || 0), 0) || sortedRecords.length;

  const contentNode = (
    <div className={isInline ? 'flex-1 min-h-0 flex flex-col gap-3' : 'space-y-3.5'}>
      {errorMessage && (
        <div className="shrink-0">
          <AlertBanner
            variant="danger"
            message={errorMessage}
            onDismiss={() => setErrorMessage(null)}
          />
        </div>
      )}
      {successMessage && (
        <div className="shrink-0">
          <AlertBanner
            variant="success"
            message={successMessage}
            onDismiss={() => setSuccessMessage(null)}
          />
        </div>
      )}

      {/* 1. FORM TINH GỌN: CHỌN ĐỘI XE & MÃ NV */}
      <form
        onSubmit={handleAdd}
        className="shrink-0 p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-bold text-[#0F1F0E] flex items-center gap-1.5">
            <Plus size={15} className="text-[#2E7D32]" />
            <span>Phân công đội xe cho tài xế</span>
          </div>
          {!isInline && (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={Upload}
                onClick={() => setIsImportModalOpen(true)}
              >
                Import Excel
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={FileSpreadsheet}
                onClick={handleExportExcel}
              >
                Xuất Excel
              </Button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          {/* 1. Chọn Đội xe */}
          <div className="sm:col-span-4">
            <SearchableSelect
              label="Đội xe *"
              options={baiXeSelectOptions}
              value={inputTenBaiXe}
              onChange={(val) => setInputTenBaiXe(val || 'Kiên Giang Rạch Giá')}
              placeholder="Chọn đội xe..."
              clearable={false}
            />
          </div>

          {inputTenBaiXe === 'KHAC' && (
            <div className="sm:col-span-3">
              <label className="block text-[13px] font-medium text-[#334155] mb-1.5">
                Tên đội xe mới <span className="text-[#C62828]">*</span>
              </label>
              <input
                type="text"
                placeholder="Ví dụ: Đội 1, Đội 2, Rạch Giá 1..."
                value={customTenBaiXe}
                onChange={(e) => setCustomTenBaiXe(e.target.value)}
                className="nt-input text-xs"
                required
              />
            </div>
          )}

          {/* 2. Chọn hoặc Nhập Mã Nhân Viên */}
          <div className="sm:col-span-5">
            <label className="block text-[13px] font-medium text-[#334155] mb-1.5 flex items-center justify-between">
              <span>
                Mã nhân viên <span className="text-[#C62828]">*</span>
              </span>
              <span className="text-[11px] text-[#64748B] font-normal">
                (hoặc dán danh sách mã cách nhau dấu phẩy)
              </span>
            </label>
            <div className="relative">
              <input
                type="text"
                list="employee-code-list"
                placeholder="Chọn hoặc nhập mã (Ví dụ: CM0713, CM0579...)"
                value={inputMaNV}
                onChange={(e) => setInputMaNV(e.target.value)}
                className="nt-input text-xs font-mono font-bold uppercase"
                required
              />
              <datalist id="employee-code-list">
                {nhanVienOptions.map((nv, idx) => (
                  <option
                    key={`${nv.maTaiXe}_${idx}`}
                    value={nv.maTaiXe}
                    label={`${nv.maTaiXe} - ${nv.hoTenTaiXe}`}
                  />
                ))}
              </datalist>
            </div>
          </div>

          {/* Nút Submit */}
          <div className={inputTenBaiXe === 'KHAC' ? 'sm:col-span-12 flex justify-end' : 'sm:col-span-3'}>
            <Button
              type="submit"
              variant="primary"
              isLoading={isSaving}
              leftIcon={Plus}
              className="w-full"
            >
              Lưu Phân Công
            </Button>
          </div>
        </div>

        {detectedTenNV && (
          <div className="p-2.5 rounded-lg bg-[#E8F5E9] border border-[#A5D6A7] flex items-center gap-2">
            <User size={15} className="text-[#2E7D32] shrink-0" />
            <div className="text-xs">
              <span className="text-[#475569]">Tên nhân viên: </span>
              <strong className="text-[#1B5E20] font-bold uppercase text-[13px]">
                {detectedTenNV}
              </strong>
              {inputTenBaiXe !== 'KHAC' && (
                <span className="text-[#475569] ml-2">
                  → Hoạt động tại bãi:{' '}
                  <strong className="text-[#0F1F0E]">{inputTenBaiXe}</strong>
                </span>
              )}
            </div>
          </div>
        )}
      </form>

      {/* 2. THỐNG KÊ NHANH ĐỘI XE (CLICK ĐỂ LỌC) */}
      {statsByBaiXe.length > 0 && (
        <div className="shrink-0 flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] font-bold text-[#64748B] mr-1 flex items-center gap-1">
            <Warehouse size={13} /> Lọc theo bãi:
          </span>
          <button
            type="button"
            onClick={() => setSelectedFilterBaiXe('ALL')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer border ${
              selectedFilterBaiXe === 'ALL'
                ? 'bg-[#8BC34A] text-[#0F1F0E] border-[#7CB342] font-bold'
                : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-[#F8FAFC]'
            }`}
          >
            Tất cả ({selectedFilterBaiXe === 'ALL' ? sortedRecords.length : totalCountAll})
          </button>
          {statsByBaiXe.map((st) => (
            <button
              key={st.tenBaiXe}
              type="button"
              onClick={() => setSelectedFilterBaiXe(st.tenBaiXe)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer flex items-center gap-1 border ${
                selectedFilterBaiXe === st.tenBaiXe
                  ? 'bg-[#8BC34A] text-[#0F1F0E] border-[#7CB342] font-bold'
                  : 'bg-[#F8FAFC] text-[#334155] border-[#E2E8F0] hover:bg-[#F1F5F9]'
              }`}
            >
              <span>{st.tenBaiXe}</span>
              <span className="font-mono font-bold text-[10px] opacity-80">({st.count})</span>
            </button>
          ))}
        </div>
      )}

      {/* 3. THANH TÌM KIẾM, SẮP XẾP & XUẤT EXCEL */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-sm">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none"
            />
            <input
              type="text"
              placeholder="Tìm kiếm mã tài xế, tên nhân viên, tên đội xe..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="nt-input pl-8 pr-8 h-9 text-xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Xóa từ khóa"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-[#64748B] hidden md:inline">Sắp xếp:</span>
            <select
              value={`${sortField}:${sortDir}`}
              onChange={(e) => {
                const [f, d] = e.target.value.split(':') as [SortField, SortDir];
                setSortField(f);
                setSortDir(d);
              }}
              className="h-9 px-2.5 text-xs font-semibold bg-white border border-[#CBD5E1] rounded-md text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#8BC34A]/40 cursor-pointer"
            >
              <option value="maTaiXe:asc">Mã nhân viên (A → Z)</option>
              <option value="maTaiXe:desc">Mã nhân viên (Z → A)</option>
              <option value="hoTenTaiXe:asc">Tên nhân viên (A → Z)</option>
              <option value="hoTenTaiXe:desc">Tên nhân viên (Z → A)</option>
              <option value="tenBaiXe:asc">Đội xe (A → Z)</option>
              <option value="tenBaiXe:desc">Đội xe (Z → A)</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={Upload}
            onClick={() => setIsImportModalOpen(true)}
          >
            Import Excel
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<FileSpreadsheet size={14} className="text-[#2E7D32]" />}
            onClick={handleExportExcel}
          >
            Xuất Excel
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={RefreshCw}
            onClick={fetchRecords}
            isLoading={isLoading}
          >
            Làm mới
          </Button>
        </div>
      </div>

      {/* 4. BẢNG DANH SÁCH (Full height khi hiển thị trên trang chính) */}
      <div
        className={
          isInline
            ? 'flex-1 min-h-0 flex flex-col border border-[#E2E8F0] rounded-xl overflow-hidden bg-white'
            : 'border border-[#E2E8F0] rounded-xl overflow-hidden bg-white'
        }
      >
        <div className={isInline ? 'flex-1 min-h-0 overflow-auto' : 'max-h-[52vh] overflow-auto'}>
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-[#F8FAFC] text-[#475569] font-bold uppercase tracking-wider text-[11px] sticky top-0 z-10 border-b border-[#E2E8F0]">
              <tr>
                <th className="py-2.5 px-3 text-center w-14 border-r border-slate-100">STT</th>
                <th
                  onClick={() => toggleSort('maTaiXe')}
                  className="py-2.5 px-4 cursor-pointer select-none hover:bg-slate-100/80 transition border-r border-slate-100"
                  title="Bấm để sắp xếp theo Mã nhân viên"
                >
                  <div className="inline-flex items-center gap-1.5">
                    <span>Mã Nhân Viên</span>
                    {renderSortIcon('maTaiXe')}
                  </div>
                </th>
                <th
                  onClick={() => toggleSort('hoTenTaiXe')}
                  className="py-2.5 px-4 cursor-pointer select-none hover:bg-slate-100/80 transition border-r border-slate-100"
                  title="Bấm để sắp xếp theo Tên nhân viên"
                >
                  <div className="inline-flex items-center gap-1.5">
                    <span>Tên Nhân Viên</span>
                    {renderSortIcon('hoTenTaiXe')}
                  </div>
                </th>
                <th
                  onClick={() => toggleSort('tenBaiXe')}
                  className="py-2.5 px-4 cursor-pointer select-none hover:bg-slate-100/80 transition border-r border-slate-100"
                  title="Bấm để sắp xếp theo Đội xe"
                >
                  <div className="inline-flex items-center gap-1.5">
                    <span>Đội Xe (Mục 34)</span>
                    {renderSortIcon('tenBaiXe')}
                  </div>
                </th>
                <th className="py-2.5 px-4 text-center w-24">Thao Tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {isLoading ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-[#64748B]">
                    <RefreshCw size={20} className="animate-spin mx-auto mb-2 text-[#2E7D32]" />
                    Đang tải danh sách...
                  </td>
                </tr>
              ) : sortedRecords.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-[#64748B]">
                    <Warehouse size={28} className="mx-auto mb-1.5 text-[#94A3B8]" />
                    Chưa có tài xế nào được phân công đội xe. Hãy chọn mã nhân viên ở trên để phân công!
                  </td>
                </tr>
              ) : (
                sortedRecords.map((r, idx) => (
                  <tr
                    key={r.id}
                    onDoubleClick={() => setDetailItem(r)}
                    title="Nhấn đúp để xem chi tiết"
                    className="hover:bg-[#F1F8E9]/65 even:bg-slate-50/40 transition cursor-pointer"
                  >
                    <td className="py-2.5 px-3 text-center text-[#64748B] font-mono text-[11px] border-r border-slate-100/80">
                      {idx + 1}
                    </td>
                    <td className="py-2.5 px-4 border-r border-slate-100/80">
                      <span className="nt-plate-badge">{r.maTaiXe}</span>
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-[#0F1F0E] uppercase border-r border-slate-100/80">
                      {r.hoTenTaiXe || '—'}
                    </td>
                    <td className="py-2.5 px-4 border-r border-slate-100/80" onClick={(e) => e.stopPropagation()}>
                      {editingRowId === r.id ? (
                        <div className="flex items-center gap-1.5">
                          <select
                            value={editingNewBaiXe}
                            onChange={(e) => setEditingNewBaiXe(e.target.value)}
                            className="text-xs bg-white border border-[#8BC34A] rounded px-2 py-1 focus:outline-none"
                          >
                            {distinctBaiXeList.map((bx) => (
                              <option key={bx} value={bx}>
                                {bx}
                              </option>
                            ))}
                          </select>
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            onClick={() => handleQuickUpdateBaiXe(r, editingNewBaiXe)}
                          >
                            Lưu
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => setEditingRowId(null)}
                          >
                            Hủy
                          </Button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <StatusBadge status="info" label={r.tenBaiXe} showDot={false} />
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRowId(r.id);
                              setEditingNewBaiXe(r.tenBaiXe);
                            }}
                            className="text-[#64748B] hover:text-[#2E7D32] p-1 transition cursor-pointer"
                            title="Đổi đội xe"
                          >
                            <Edit2 size={13} />
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => handleDelete(r)}
                        className="p-1.5 text-[#64748B] hover:text-[#C62828] hover:bg-[#FFEBEE] rounded-md transition cursor-pointer"
                        title="Xóa phân công đội xe"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Footer tóm tắt bảng */}
        <div className="shrink-0 px-4 py-2 bg-[#F8FAFC] border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
          <span>
            Hiển thị <strong className="font-mono text-[#0F172A]">{sortedRecords.length}</strong> tài xế đã phân công đội xe
          </span>
          <span>
            Nhấp vào tiêu đề cột <strong>Mã Nhân Viên</strong>, <strong>Tên Nhân Viên</strong> hoặc <strong>Đội Xe</strong> để đảo chiều sắp xếp
          </span>
        </div>
      </div>

      {/* Modal Xem chi tiết khi Double Click */}
      <ModalShell
        isOpen={Boolean(detailItem)}
        onClose={() => setDetailItem(null)}
        title="Chi Tiết Phân Công Đội Xe"
        subtitle={detailItem ? `${detailItem.hoTenTaiXe} (${detailItem.maTaiXe})` : ''}
        icon={Warehouse}
        size="md"
        footer={
          detailItem ? (
            <div className="flex items-center justify-between w-full">
              <Button
                variant="danger"
                size="sm"
                leftIcon={Trash2}
                onClick={() => handleDelete(detailItem)}
              >
                Xóa phân công
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setDetailItem(null)}>
                Đóng
              </Button>
            </div>
          ) : undefined
        }
      >
        {detailItem && (
          <div className="p-4 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] grid grid-cols-2 gap-3 text-xs">
            <div>
              <div className="text-[#64748B] mb-1">Mã Nhân Viên</div>
              <div className="nt-plate-badge">{detailItem.maTaiXe}</div>
            </div>
            <div>
              <div className="text-[#64748B] mb-1">Họ Và Tên</div>
              <div className="font-bold text-[#0F1F0E] text-sm uppercase">
                {detailItem.hoTenTaiXe || '—'}
              </div>
            </div>
            <div>
              <div className="text-[#64748B] mb-1">Đội Xe (Mục 34)</div>
              <StatusBadge status="info" label={detailItem.tenBaiXe} showDot={false} />
            </div>
            <div>
              <div className="text-[#64748B] mb-1">Số Điện Thoại</div>
              <div className="font-mono font-semibold text-[#334155]">
                {detailItem.sdtTaiXe || '—'}
              </div>
            </div>
          </div>
        )}
      </ModalShell>

      <ImportDoiXeModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onSuccess={() => {
          fetchRecords();
          if (onUpdated) onUpdated();
        }}
        distinctBaiXeList={distinctBaiXeList}
      />
    </div>
  );

  if (isInline) {
    return (
      <div className="flex-1 h-full min-h-0 flex flex-col bg-white rounded-xl border border-[#E2E8F0] shadow-xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[#E2E8F0] bg-[#F8FAFC] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#E8F5E9] border border-[#A5D6A7] flex items-center justify-center text-[#2E7D32]">
              <Warehouse size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-[#0F1F0E]">
                  Khai Báo Đội Xe Cho Tài Xế (Mục 34)
                </h3>
                <StatusBadge status="success" label={`${sortedRecords.length} tài xế`} showDot={false} />
              </div>
              <p className="text-xs text-[#64748B]">
                Đội xe (Mục 34) khai báo theo Họ tên &amp; Mã nhân viên. Nhấn đúp vào dòng để xem chi tiết.
              </p>
            </div>
          </div>
        </div>
        <div className="flex-1 min-h-0 flex flex-col p-4 overflow-hidden">{contentNode}</div>
      </div>
    );
  }

  return (
    <ModalShell
      isOpen={Boolean(isOpen)}
      onClose={onClose || (() => {})}
      title="Khai Báo Đội Xe Cho Tài Xế (Mục 34)"
      subtitle={`Tổng cộng ${sortedRecords.length} tài xế đã được phân công đội xe`}
      icon={Warehouse}
      size="xl"
      variant="brand"
      footer={
        <div className="flex items-center justify-between w-full">
          <span className="text-xs text-[#64748B]">
            Tổng cộng: <strong className="font-mono text-[#0F1F0E]">{sortedRecords.length}</strong> tài xế
          </span>
          {onClose && (
            <Button variant="secondary" onClick={onClose}>
              Đóng
            </Button>
          )}
        </div>
      }
    >
      {contentNode}
    </ModalShell>
  );
}
