'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Plus,
  Trash2,
  Search,
  ShieldAlert,
  RefreshCw,
  CarFront,
  X,
  Save,
  FileSpreadsheet,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { ModalShell } from '@/components/ui/ModalShell';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { formatDateTimeWithSecondsVN } from '@/lib/dateTimeUtils';

interface XeKhongCheckerRecord {
  id: number;
  bienKiemSoat: string;
  soHieu?: string | null;
  congTyId?: number | null;
  tenCongTy?: string | null;
  lyDo?: string | null;
  khuVuc?: string | null;
  ghiChu?: string | null;
  isActive: boolean;
  ngayTao?: string | null;
  nguoiTao?: string | null;
}

interface BksOption {
  bienKiemSoat: string;
  soHieu?: string | null;
}

type SortField = 'soHieu' | 'bienKiemSoat' | 'ngayTao';
type SortDir = 'asc' | 'desc';

interface XeKhongCheckerModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  onUpdated?: () => void;
  currentUser?: any;
  khuVucs?: string[];
  isInline?: boolean;
}

export default function XeKhongCheckerModal({
  isOpen,
  onClose,
  onUpdated,
  currentUser,
  isInline = false,
}: XeKhongCheckerModalProps) {
  const { confirm, showAlert, showToast } = useConfirm();
  const [records, setRecords] = useState<XeKhongCheckerRecord[]>([]);
  const [bksOptions, setBksOptions] = useState<BksOption[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Filter & Sort (Mặc định sắp xếp theo Số tài A-Z)
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<SortField>('soHieu');
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  // Form Thêm mới (BKS + Số tài)
  const [selectedPlate, setSelectedPlate] = useState('');
  const [selectedSoHieu, setSelectedSoHieu] = useState('');
  const [viewingRecord, setViewingRecord] = useState<XeKhongCheckerRecord | null>(null);
  const [editSoHieuValue, setEditSoHieuValue] = useState('');
  const [isUpdatingRow, setIsUpdatingRow] = useState(false);

  const searchableBksOptions = useMemo(
    () =>
      bksOptions.map((opt) => ({
        value: opt.soHieu ? `${opt.bienKiemSoat}|${opt.soHieu}` : opt.bienKiemSoat,
        label: opt.bienKiemSoat,
        badge: opt.soHieu || undefined,
      })),
    [bksOptions]
  );

  const fetchRecords = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());

      const headers: Record<string, string> = {};
      if (currentUser?.id) {
        headers['x-user-id'] = String(currentUser.id);
      }

      const res = await fetch(`/api/checker/xe-khong-checker?${params.toString()}`, {
        headers,
      });
      const json = await res.json();
      if (json.success) {
        setRecords(json.data || []);
        if (json.danhSachBksOptions) {
          setBksOptions(json.danhSachBksOptions);
        }
      } else {
        setErrorMessage(json.error || 'Không thể tải danh sách xe không Checker');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Lỗi kết nối khi tải danh sách');
    } finally {
      setIsLoading(false);
    }
  }, [search, currentUser?.id]);

  useEffect(() => {
    if (isInline || isOpen) {
      fetchRecords();
      setErrorMessage(null);
    }
  }, [isInline, isOpen, fetchRecords]);

  const sortedRecords = useMemo(() => {
    const list = [...records];
    list.sort((a, b) => {
      if (sortField === 'soHieu') {
        const aSh = (a.soHieu || '').trim();
        const bSh = (b.soHieu || '').trim();
        if (!aSh && bSh) return 1;
        if (aSh && !bSh) return -1;
        const cmp = aSh.localeCompare(bSh, 'vi', { numeric: true, sensitivity: 'base' });
        if (cmp !== 0) return sortDir === 'asc' ? cmp : -cmp;
        return (a.bienKiemSoat || '').localeCompare(b.bienKiemSoat || '', 'vi', {
          numeric: true,
          sensitivity: 'base',
        });
      }
      if (sortField === 'bienKiemSoat') {
        const cmp = (a.bienKiemSoat || '').localeCompare(b.bienKiemSoat || '', 'vi', {
          numeric: true,
          sensitivity: 'base',
        });
        if (cmp !== 0) return sortDir === 'asc' ? cmp : -cmp;
        return (a.soHieu || '').localeCompare(b.soHieu || '', 'vi', {
          numeric: true,
          sensitivity: 'base',
        });
      }
      const aTime = a.ngayTao ? new Date(a.ngayTao).getTime() : 0;
      const bTime = b.ngayTao ? new Date(b.ngayTao).getTime() : 0;
      const diff = aTime - bTime;
      return sortDir === 'asc' ? diff : -diff;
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

  const handleExportExcel = async () => {
    if (!sortedRecords || sortedRecords.length === 0) {
      await showAlert({
        title: 'Chưa có dữ liệu',
        message: 'Không có dữ liệu xe không Checker để xuất Excel.',
        variant: 'warning',
      });
      return;
    }

    const exportData = sortedRecords.map((r, idx) => ({
      STT: idx + 1,
      'SỐ HIỆU XE (SỐ TÀI)': r.soHieu || '',
      'BIỂN KIỂM SOÁT': r.bienKiemSoat || '',
      'LOẠI HÌNH': 'KHÔNG CHECKER',
      'ĐƠN VỊ / CÔNG TY': r.tenCongTy || '',
      'NGÀY KHAI BÁO': r.ngayTao
        ? new Date(r.ngayTao).toLocaleString('vi-VN', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : '',
      'NGƯỜI KHAI BÁO': r.nguoiTao || '',
    }));

    const ws = XLSX.utils.json_to_sheet(exportData);
    ws['!cols'] = [
      { wch: 6 },
      { wch: 20 },
      { wch: 18 },
      { wch: 18 },
      { wch: 36 },
      { wch: 20 },
      { wch: 20 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Xe_Khong_Checker');
    XLSX.writeFile(wb, `DanhSach_XeKhongChecker_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  // Tự động điền Số tài nếu người dùng gõ đúng 1 Biển kiểm soát có trong danh sách gợi ý
  const handlePlateInputChange = (val: string) => {
    setSelectedPlate(val);
    const cleanInput = val.replace(/[-.\s]/g, '').toUpperCase();
    if (cleanInput && !val.includes(',') && !selectedSoHieu.trim()) {
      const matched = bksOptions.find(
        (o) =>
          o.bienKiemSoat.replace(/[-.\s]/g, '').toUpperCase() === cleanInput &&
          Boolean(o.soHieu)
      );
      if (matched?.soHieu) {
        setSelectedSoHieu(matched.soHieu);
      }
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlate.trim()) {
      setErrorMessage('Vui lòng chọn hoặc nhập biển kiểm soát.');
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser?.id) {
        headers['x-user-id'] = String(currentUser.id);
      }

      const res = await fetch('/api/checker/xe-khong-checker', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          bienKiemSoat: selectedPlate.trim(),
          soHieu: selectedSoHieu.trim() || undefined,
        }),
      });

      const json = await res.json();
      if (json.success) {
        showToast({
          title: 'Khai báo thành công',
          message:
            json.message || 'Đã thêm xe vào danh sách KHÔNG CHECKER thành công!',
          variant: 'success',
        });
        setSelectedPlate('');
        setSelectedSoHieu('');
        await fetchRecords();
        if (onUpdated) onUpdated();
      } else {
        setErrorMessage(json.error || 'Lỗi khi lưu dữ liệu');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Lỗi kết nối khi lưu');
    } finally {
      setIsSaving(false);
    }
  };

  const handleUpdateRowSoHieu = async (record: XeKhongCheckerRecord, newSoHieu: string) => {
    const cleanSh = newSoHieu.trim().toUpperCase();
    if (!cleanSh) {
      setErrorMessage('Vui lòng nhập Số tài (Số hiệu xe)!');
      return;
    }
    try {
      setIsUpdatingRow(true);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser?.id) {
        headers['x-user-id'] = String(currentUser.id);
      }
      const res = await fetch('/api/checker/xe-khong-checker', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'update_row',
          id: record.id,
          bienKiemSoat: record.bienKiemSoat,
          soHieu: cleanSh,
        }),
      });
      const json = await res.json();
      if (json.success) {
        showToast({
          title: 'Đã cập nhật Số tài',
          message: json.message || `Đã cập nhật Số tài ${cleanSh} cho xe ${record.bienKiemSoat}.`,
          variant: 'success',
        });
        setViewingRecord(null);
        await fetchRecords();
        if (onUpdated) onUpdated();
      } else {
        setErrorMessage(json.error || 'Không thể cập nhật Số tài');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Lỗi kết nối khi cập nhật Số tài');
    } finally {
      setIsUpdatingRow(false);
    }
  };

  const handleDelete = async (item: XeKhongCheckerRecord) => {
    const ok = await confirm({
      title: 'Xác nhận xóa khỏi danh sách Không Checker',
      message: `Xác nhận xóa xe ${item.bienKiemSoat}${item.soHieu ? ` (Số tài: ${item.soHieu})` : ''} khỏi danh sách KHÔNG CHECKER?`,
      description: 'Cặp BKS + Số tài này sẽ chuyển về loại hình CHECKER mặc định.',
      confirmText: 'Đồng ý xóa',
      variant: 'danger',
    });
    if (!ok) return;

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser?.id) {
        headers['x-user-id'] = String(currentUser.id);
      }

      const res = await fetch('/api/checker/xe-khong-checker', {
        method: 'DELETE',
        headers,
        body: JSON.stringify({
          id: item.id,
          bienKiemSoat: item.bienKiemSoat,
          soHieu: item.soHieu,
        }),
      });

      const json = await res.json();
      if (json.success) {
        showToast({
          title: 'Đã xóa khỏi danh sách',
          message: `Đã xóa xe ${item.bienKiemSoat}${item.soHieu ? ` (${item.soHieu})` : ''} khỏi danh sách KHÔNG CHECKER.`,
          variant: 'success',
        });
        setViewingRecord(null);
        await fetchRecords();
        if (onUpdated) onUpdated();
      } else {
        await showAlert({
          title: 'Lỗi xóa dữ liệu',
          message: json.error || 'Không thể xóa xe khỏi danh sách.',
          variant: 'danger',
        });
      }
    } catch (err: any) {
      await showAlert({
        title: 'Lỗi kết nối',
        message: err.message || 'Lỗi kết nối khi xóa.',
        variant: 'danger',
      });
    }
  };

  if (!isInline && !isOpen) return null;

  const contentNode = (
    <div className={isInline ? 'flex-1 min-h-0 flex flex-col gap-3' : 'space-y-3.5'}>
      {errorMessage && (
        <div className="shrink-0">
          <AlertBanner variant="danger" title="Thông báo lỗi" onDismiss={() => setErrorMessage(null)}>
            {errorMessage}
          </AlertBanner>
        </div>
      )}

      {/* 1. FORM CHỌN BKS + SỐ TÀI */}
      <form
        onSubmit={handleAdd}
        className="shrink-0 p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5"
      >
        <div className="text-xs font-bold text-[#0F172A] flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <Plus size={15} className="text-[#2E7D32]" />
            <span>Chọn hoặc nhập Biển Kiểm Soát &amp; Số Tài để khai báo KHÔNG CHECKER</span>
          </div>
          <span className="text-[11px] font-medium text-[#64748B]">
            Hệ thống dò chính xác theo cặp <strong>BKS + Số Tài</strong> thuộc đơn vị quản lý
          </span>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1">
            <input
              type="text"
              placeholder="Biển kiểm soát (VD: 68A-123.45, hoặc 68A-123.45 RG1234)..."
              value={selectedPlate}
              onChange={(e) => handlePlateInputChange(e.target.value)}
              className="nt-input font-mono font-bold uppercase text-xs"
              required
            />
          </div>

          <div className="sm:w-44">
            <input
              type="text"
              placeholder="Số tài (VD: RG1234)"
              value={selectedSoHieu}
              onChange={(e) => setSelectedSoHieu(e.target.value.toUpperCase())}
              className="nt-input font-mono font-bold uppercase text-xs"
            />
          </div>

          {searchableBksOptions.length > 0 && (
            <div className="sm:w-64">
              <SearchableSelect
                options={searchableBksOptions}
                value=""
                onChange={(val) => {
                  if (val) {
                    const [bksPart, shPart] = val.split('|');
                    if (!selectedPlate.trim()) {
                      setSelectedPlate(bksPart || val);
                      if (shPart) setSelectedSoHieu(shPart);
                    } else {
                      const formatted = shPart ? `${bksPart} (${shPart})` : bksPart;
                      setSelectedPlate((prev) =>
                        prev.trim() ? `${prev.trim()}, ${formatted}` : formatted
                      );
                    }
                  }
                }}
                placeholder={`Chọn nhanh từ ${searchableBksOptions.length} xe...`}
                mono
              />
            </div>
          )}

          <Button
            type="submit"
            variant="primary"
            isLoading={isSaving}
            leftIcon={<Plus size={14} />}
          >
            Thêm Vào Danh Sách
          </Button>
        </div>
      </form>

      {/* 2. THANH TÌM KIẾM, SẮP XẾP & XUẤT EXCEL */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-sm">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none"
            />
            <input
              type="text"
              placeholder="Tìm kiếm biển số hoặc số tài đã khai báo..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="nt-input pl-9 pr-8 text-xs h-9"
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
              <option value="soHieu:asc">Số tài (A → Z)</option>
              <option value="soHieu:desc">Số tài (Z → A)</option>
              <option value="bienKiemSoat:asc">Biển kiểm soát (A → Z)</option>
              <option value="bienKiemSoat:desc">Biển kiểm soát (Z → A)</option>
              <option value="ngayTao:desc">Ngày khai báo (Mới nhất)</option>
              <option value="ngayTao:asc">Ngày khai báo (Cũ nhất)</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={handleExportExcel}
            leftIcon={<FileSpreadsheet size={14} className="text-[#2E7D32]" />}
          >
            Xuất Excel
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={fetchRecords}
            leftIcon={<RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />}
          >
            Làm mới
          </Button>
        </div>
      </div>

      {/* 3. BẢNG DANH SÁCH (Full height khi hiển thị trên trang chính) */}
      <div
        className={
          isInline
            ? 'flex-1 min-h-0 flex flex-col border border-[#E2E8F0] rounded-xl overflow-hidden bg-white'
            : 'border border-[#E2E8F0] rounded-xl overflow-hidden bg-white'
        }
      >
        <div className={isInline ? 'flex-1 min-h-0 overflow-auto' : 'max-h-[52vh] overflow-auto'}>
          <table className="w-full text-left text-[13px] border-collapse">
            <thead className="bg-[#F8FAFC] text-[#475569] text-[11px] uppercase font-bold sticky top-0 z-10 border-b border-[#E2E8F0]">
              <tr>
                <th className="py-2.5 px-3 text-center w-14 border-r border-slate-100">STT</th>
                <th
                  onClick={() => toggleSort('soHieu')}
                  className="py-2.5 px-4 cursor-pointer select-none hover:bg-slate-100/80 transition border-r border-slate-100"
                  title="Bấm để sắp xếp theo Số hiệu xe (Số tài)"
                >
                  <div className="inline-flex items-center gap-1.5">
                    <span>Số Hiệu Xe (Số Tài)</span>
                    {renderSortIcon('soHieu')}
                  </div>
                </th>
                <th
                  onClick={() => toggleSort('bienKiemSoat')}
                  className="py-2.5 px-4 cursor-pointer select-none hover:bg-slate-100/80 transition border-r border-slate-100"
                  title="Bấm để sắp xếp theo Biển kiểm soát"
                >
                  <div className="inline-flex items-center gap-1.5">
                    <span>Biển Kiểm Soát</span>
                    {renderSortIcon('bienKiemSoat')}
                  </div>
                </th>
                <th className="py-2.5 px-4 border-r border-slate-100">Loại Hình</th>
                <th
                  onClick={() => toggleSort('ngayTao')}
                  className="py-2.5 px-4 cursor-pointer select-none hover:bg-slate-100/80 transition border-r border-slate-100"
                  title="Bấm để sắp xếp theo Ngày khai báo"
                >
                  <div className="inline-flex items-center gap-1.5">
                    <span>Ngày Khai Báo</span>
                    {renderSortIcon('ngayTao')}
                  </div>
                </th>
                <th className="py-2.5 px-4 text-center w-24">Thao Tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-[#64748B] text-xs">
                    <RefreshCw size={20} className="animate-spin mx-auto mb-2 text-[#2E7D32]" />
                    Đang tải danh sách...
                  </td>
                </tr>
              ) : sortedRecords.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-[#64748B] text-xs">
                    <CarFront size={28} className="mx-auto mb-1.5 text-[#CBD5E1]" />
                    Chưa có xe nào trong danh sách KHÔNG CHECKER của đơn vị. Chọn BKS &amp; Số tài ở trên để thêm vào!
                  </td>
                </tr>
              ) : (
                sortedRecords.map((r, idx) => (
                  <tr
                    key={r.id}
                    onDoubleClick={() => {
                      setViewingRecord(r);
                      setEditSoHieuValue(r.soHieu || '');
                    }}
                    title="Nhấp đúp (Double-click) để xem chi tiết & cập nhật Số tài"
                    className="hover:bg-[#F1F8E9]/65 even:bg-slate-50/40 transition-colors cursor-pointer select-none"
                  >
                    <td className="py-2.5 px-3 text-center text-[#64748B] font-mono text-xs border-r border-slate-100/80">
                      {idx + 1}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-bold text-[#0F172A] border-r border-slate-100/80">
                      {r.soHieu ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-50 text-emerald-900 border border-emerald-200 text-xs font-extrabold">
                          {r.soHieu}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setViewingRecord(r);
                            setEditSoHieuValue('');
                          }}
                          className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-bold hover:bg-rose-100 cursor-pointer"
                        >
                          + Nhập số tài
                        </button>
                      )}
                    </td>
                    <td className="py-2.5 px-4 border-r border-slate-100/80">
                      <span className="nt-plate-badge">{r.bienKiemSoat}</span>
                    </td>
                    <td className="py-2.5 px-4 border-r border-slate-100/80">
                      <StatusBadge tier="warning" label="KHÔNG CHECKER" showDot size="xs" />
                    </td>
                    <td className="py-2.5 px-4 text-[#475569] font-mono text-xs border-r border-slate-100/80">
                      {r.ngayTao
                        ? new Date(r.ngayTao).toLocaleString('vi-VN', {
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-center">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDelete(r);
                        }}
                        aria-label="Xóa khỏi danh sách"
                        title="Xóa khỏi danh sách (trở về loại hình CHECKER)"
                        className="p-1.5 text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEE2E2] rounded-md transition-colors cursor-pointer"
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
            Hiển thị <strong className="font-mono text-[#0F172A]">{sortedRecords.length}</strong> xe không Checker
          </span>
          <span>
            Nhấp vào tiêu đề cột <strong>Số Hiệu Xe (Số Tài)</strong> hoặc <strong>Biển Kiểm Soát</strong> để đảo chiều sắp xếp
          </span>
        </div>
      </div>

      {/* View Detail Modal on Double Click */}
      {viewingRecord && (
        <ModalShell
          open={Boolean(viewingRecord)}
          onClose={() => setViewingRecord(null)}
          variant="warning"
          size="sm"
          icon={ShieldAlert}
          title={`Chi Tiết Xe Không Checker: ${viewingRecord.bienKiemSoat}`}
          footer={
            <>
              <Button
                variant="danger"
                leftIcon={<Trash2 size={14} />}
                onClick={() => handleDelete(viewingRecord)}
              >
                Gỡ khỏi danh sách
              </Button>
              <Button
                variant="primary"
                isLoading={isUpdatingRow}
                leftIcon={<Save size={14} />}
                onClick={() => handleUpdateRowSoHieu(viewingRecord, editSoHieuValue)}
              >
                Lưu Số Tài
              </Button>
              <Button variant="secondary" onClick={() => setViewingRecord(null)}>
                Đóng
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-4 text-xs">
              <div>
                <span className="text-[#64748B] block mb-0.5">Biển kiểm soát:</span>
                <span className="nt-plate-badge">{viewingRecord.bienKiemSoat}</span>
              </div>
              <div>
                <span className="text-[#64748B] block mb-0.5">Số hiệu xe (Số tài):</span>
                <input
                  type="text"
                  value={editSoHieuValue}
                  onChange={(e) => setEditSoHieuValue(e.target.value.toUpperCase())}
                  placeholder="Nhập số tài (VD: RG1234)"
                  className="nt-input font-mono font-bold uppercase text-xs mt-0.5"
                />
              </div>
              <div>
                <span className="text-[#64748B] block mb-0.5">Loại hình áp dụng:</span>
                <StatusBadge tier="warning" label="KHÔNG CHECKER" showDot size="xs" />
              </div>
              <div>
                <span className="text-[#64748B] block mb-0.5">Ngày khai báo:</span>
                <span className="font-mono text-[#0F172A]">
                  {viewingRecord.ngayTao
                    ? formatDateTimeWithSecondsVN(viewingRecord.ngayTao)
                    : '—'}
                </span>
              </div>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );

  if (isInline) {
    return (
      <div className="flex-1 h-full min-h-0 flex flex-col bg-white rounded-xl border border-[#E2E8F0] shadow-xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[#E2E8F0] bg-[#F8FAFC] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#FEF3C7] border border-[#FDE68A] flex items-center justify-center text-[#D97706]">
              <ShieldAlert size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-[#0F172A]">
                  Khai Báo Xe Không Checker (Mục 44)
                </h3>
                <StatusBadge tier="warning" label={`${sortedRecords.length} xe`} size="xs" />
              </div>
              <p className="text-xs text-[#64748B]">
                Nhấp đúp (Double-click) vào dòng bất kỳ để xem chi tiết &amp; cập nhật Số tài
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
      open={Boolean(isOpen)}
      onClose={onClose || (() => {})}
      variant="warning"
      size="xl"
      icon={ShieldAlert}
      title="Khai Báo Xe Không Checker (Mục 44)"
      subtitle="Xe khớp cả BKS và Số tài trong danh sách của công ty sẽ nhận loại hình KHÔNG CHECKER"
      headerBadges={<StatusBadge tier="warning" label={`${sortedRecords.length} xe`} size="xs" />}
      footer={
        <div className="w-full flex items-center justify-between">
          <span className="text-xs text-[#64748B]">
            Tổng cộng: <strong className="font-mono text-[#0F172A]">{sortedRecords.length}</strong> xe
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
