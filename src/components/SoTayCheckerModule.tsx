'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  BookOpen,
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  Plus,
  Search,
  Trash2,
  Edit3,
  Loader2,
  CheckCheck,
  Save,
  X,
  User,
  Flag,
  ImagePlus,
  ZoomIn,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { TaiKhoanRecord } from '@/types/quanly';

export interface SoTayCheckerItem {
  id: number;
  ngayGhiChu: string;
  noiDung: string;
  ghiChuChiTiet?: string | null;
  hinhAnhs?: string[];
  mucDoUuTien: 'Bình thường' | 'Quan trọng' | 'Khẩn cấp' | string;
  isHoanThanh: boolean;
  trangThai: string;
  congTyId?: number | null;
  tenCongTy?: string | null;
  nguoiTao?: string | null;
  ngayTao?: string | null;
  nguoiHoanThanh?: string | null;
  thoiGianHoanThanh?: string | null;
  ngayCapNhat?: string | null;
}

interface SoTayCheckerModuleProps {
  currentUser?: TaiKhoanRecord | null;
  ngayDoiSoatProp?: string;
  embeddedInChecker?: boolean;
  onOpenFullSoTay?: () => void;
  onStatsChange?: (stats: {
    tongCong: number;
    chuaHoanThanh: number;
    daHoanThanh: number;
    chuaHoanThanhToanBo: number;
  }) => void;
}

function getTodayStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getYesterdayStr(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDateVN(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return clean;
}

function formatDateTimeVN(dt?: string | null): string {
  if (!dt) return '';
  const d = new Date(dt);
  if (isNaN(d.getTime())) return String(dt);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}:${ss}`;
}

// Nén ảnh phía client để tải nhanh và không làm nặng dung lượng ổ cứng VPS
async function compressImageToFile(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') {
    return file;
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const MAX_DIM = 1600;
        let { width, height } = img;
        if (width > MAX_DIM || height > MAX_DIM) {
          if (width >= height) {
            height = Math.round((height * MAX_DIM) / width);
            width = MAX_DIM;
          } else {
            width = Math.round((width * MAX_DIM) / height);
            height = MAX_DIM;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(file);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              resolve(file);
              return;
            }
            const compressed = new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), {
              type: 'image/jpeg',
            });
            resolve(compressed);
          },
          'image/jpeg',
          0.84
        );
      };
      img.onerror = () => resolve(file);
      img.src = String(ev.target?.result || '');
    };
    reader.onerror = () => resolve(file);
    reader.readAsDataURL(file);
  });
}

export default function SoTayCheckerModule({
  currentUser,
  ngayDoiSoatProp,
  embeddedInChecker = false,
  onOpenFullSoTay,
  onStatsChange,
}: SoTayCheckerModuleProps) {
  const [selectedNgay, setSelectedNgay] = useState<string>(() => ngayDoiSoatProp || getTodayStr());
  const [viewAllDates, setViewAllDates] = useState<boolean>(false);
  const [filterTrangThai, setFilterTrangThai] = useState<'ALL' | 'CHUA_HOAN_THANH' | 'DA_HOAN_THANH'>('ALL');
  const [search, setSearch] = useState<string>('');

  // Form tạo mới
  const [newNgay, setNewNgay] = useState<string>(() => ngayDoiSoatProp || getTodayStr());
  const [newNoiDung, setNewNoiDung] = useState<string>('');
  const [newGhiChuChiTiet, setNewGhiChuChiTiet] = useState<string>('');
  const [newHinhAnhs, setNewHinhAnhs] = useState<string[]>([]);
  const [newUuTien, setNewUuTien] = useState<'Bình thường' | 'Quan trọng' | 'Khẩn cấp'>('Bình thường');
  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [isUploadingNewImages, setIsUploadingNewImages] = useState<boolean>(false);
  const createFileInputRef = useRef<HTMLInputElement | null>(null);

  // Dữ liệu danh sách
  const [items, setItems] = useState<SoTayCheckerItem[]>([]);
  const [stats, setStats] = useState({
    tongCong: 0,
    chuaHoanThanh: 0,
    daHoanThanh: 0,
    chuaHoanThanhToanBo: 0,
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [togglingId, setTogglingId] = useState<number | null>(null);

  // Chỉnh sửa mục ghi chú
  const [editingItem, setEditingItem] = useState<{
    id: number;
    ngayGhiChu: string;
    noiDung: string;
    ghiChuChiTiet: string;
    mucDoUuTien: string;
    hinhAnhs: string[];
  } | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);
  const [isUploadingEditImages, setIsUploadingEditImages] = useState<boolean>(false);
  const editFileInputRef = useRef<HTMLInputElement | null>(null);

  // Xem ảnh phóng to (Lightbox)
  const [previewLightbox, setPreviewLightbox] = useState<{
    urls: string[];
    index: number;
    caption?: string;
  } | null>(null);

  // Khi thay đổi Ca kinh doanh đối soát từ bên ngoài (Đối soát Checker), tự động đồng bộ ngày sổ tay
  useEffect(() => {
    if (ngayDoiSoatProp) {
      setViewAllDates(false);
      setSelectedNgay(ngayDoiSoatProp);
      setNewNgay(ngayDoiSoatProp);
    }
  }, [ngayDoiSoatProp]);

  // Đồng bộ ngày mặc định của form tạo mới khi user đổi ngày lọc
  useEffect(() => {
    if (selectedNgay && selectedNgay !== 'ALL') {
      setNewNgay(selectedNgay);
    }
  }, [selectedNgay]);

  const uploadImageFiles = async (files: File[]): Promise<string[]> => {
    const validFiles = files.filter((f) => f.type.startsWith('image/'));
    if (validFiles.length === 0) return [];

    const compressedFiles = await Promise.all(validFiles.map((f) => compressImageToFile(f)));
    const formData = new FormData();
    compressedFiles.forEach((f) => formData.append('files', f));

    const res = await fetch('/api/so-tay-checker/upload', {
      method: 'POST',
      body: formData,
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Không thể tải ảnh đính kèm lên');
    }
    return Array.isArray(json.urls) ? json.urls : [];
  };

  const handleUploadForCreate = async (files: File[]) => {
    if (files.length === 0) return;
    try {
      setIsUploadingNewImages(true);
      const urls = await uploadImageFiles(files);
      if (urls.length > 0) {
        setNewHinhAnhs((prev) => [...prev, ...urls]);
      }
    } catch (err: any) {
      alert(err?.message || 'Lỗi khi đính kèm hình ảnh');
    } finally {
      setIsUploadingNewImages(false);
      if (createFileInputRef.current) createFileInputRef.current.value = '';
    }
  };

  const handleUploadForEdit = async (files: File[]) => {
    if (files.length === 0 || !editingItem) return;
    try {
      setIsUploadingEditImages(true);
      const urls = await uploadImageFiles(files);
      if (urls.length > 0) {
        setEditingItem((prev) =>
          prev ? { ...prev, hinhAnhs: [...prev.hinhAnhs, ...urls] } : null
        );
      }
    } catch (err: any) {
      alert(err?.message || 'Lỗi khi đính kèm hình ảnh');
    } finally {
      setIsUploadingEditImages(false);
      if (editFileInputRef.current) editFileInputRef.current.value = '';
    }
  };

  // Hỗ trợ Ctrl+V dán ảnh chụp màn hình trực tiếp vào form Tạo mới hoặc form Chỉnh sửa
  const extractImagesFromClipboard = (e: React.ClipboardEvent): File[] => {
    const clipboardItems = e.clipboardData?.items;
    if (!clipboardItems) return [];
    const pastedFiles: File[] = [];
    for (let i = 0; i < clipboardItems.length; i++) {
      const item = clipboardItems[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) pastedFiles.push(file);
      }
    }
    return pastedFiles;
  };

  const fetchItems = useCallback(async () => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      if (embeddedInChecker) {
        params.set('ngay', ngayDoiSoatProp || 'ALL');
        params.set('trangThai', 'ALL');
      } else {
        params.set('ngay', viewAllDates ? 'ALL' : selectedNgay);
        params.set('trangThai', filterTrangThai);
        if (search.trim()) params.set('search', search.trim());
      }

      const headers: Record<string, string> = {};
      if (currentUser?.id) {
        headers['x-user-id'] = String(currentUser.id);
      }

      const res = await fetch(`/api/so-tay-checker?${params.toString()}`, { headers });
      const json = await res.json();
      if (json.success) {
        setItems(json.data || []);
        if (json.stats) {
          setStats(json.stats);
          if (onStatsChange) {
            onStatsChange(json.stats);
          }
        }
      }
    } catch (err) {
      console.error('Lỗi tải Sổ tay Checker:', err);
    } finally {
      setIsLoading(false);
    }
  }, [embeddedInChecker, ngayDoiSoatProp, selectedNgay, viewAllDates, filterTrangThai, search, currentUser?.id, onStatsChange]);

  useEffect(() => {
    fetchItems();
  }, [fetchItems]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNoiDung.trim()) {
      alert('Vui lòng nhập nội dung việc cần làm!');
      return;
    }
    if (!newNgay) {
      alert('Vui lòng chọn ngày ghi chú!');
      return;
    }

    try {
      setIsCreating(true);
      const res = await fetch('/api/so-tay-checker', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(currentUser?.id ? { 'x-user-id': String(currentUser.id) } : {}),
        },
        body: JSON.stringify({
          action: 'create',
          ngayGhiChu: newNgay,
          noiDung: newNoiDung.trim(),
          ghiChuChiTiet: newGhiChuChiTiet.trim() || null,
          hinhAnhs: newHinhAnhs,
          mucDoUuTien: newUuTien,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Không thể tạo ghi chú');
      }

      setNewNoiDung('');
      setNewGhiChuChiTiet('');
      setNewHinhAnhs([]);
      setNewUuTien('Bình thường');

      if (!viewAllDates && newNgay !== selectedNgay) {
        setSelectedNgay(newNgay);
      } else {
        await fetchItems();
      }
    } catch (err: any) {
      alert(err?.message || 'Lỗi khi thêm việc cần làm');
    } finally {
      setIsCreating(false);
    }
  };

  const handleToggleStatus = async (item: SoTayCheckerItem) => {
    const nextDone = !item.isHoanThanh;
    setTogglingId(item.id);

    setItems((prev) =>
      prev.map((it) =>
        it.id === item.id
          ? {
              ...it,
              isHoanThanh: nextDone,
              trangThai: nextDone ? 'Đã hoàn thành' : 'Chưa hoàn thành',
              nguoiHoanThanh: nextDone
                ? currentUser?.hoTen || currentUser?.tenDangNhap || 'Checker'
                : null,
              thoiGianHoanThanh: nextDone ? new Date().toISOString() : null,
            }
          : it
      )
    );

    try {
      const res = await fetch('/api/so-tay-checker', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(currentUser?.id ? { 'x-user-id': String(currentUser.id) } : {}),
        },
        body: JSON.stringify({
          action: 'toggle_status',
          id: item.id,
          isHoanThanh: nextDone,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Không thể cập nhật trạng thái');
      }
      await fetchItems();
    } catch (err: any) {
      alert(err?.message || 'Lỗi khi cập nhật trạng thái công việc');
      await fetchItems();
    } finally {
      setTogglingId(null);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem || !editingItem.noiDung.trim()) return;

    try {
      setIsSavingEdit(true);
      const res = await fetch('/api/so-tay-checker', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(currentUser?.id ? { 'x-user-id': String(currentUser.id) } : {}),
        },
        body: JSON.stringify({
          action: 'update',
          id: editingItem.id,
          ngayGhiChu: editingItem.ngayGhiChu,
          noiDung: editingItem.noiDung.trim(),
          ghiChuChiTiet: editingItem.ghiChuChiTiet.trim() || null,
          hinhAnhs: editingItem.hinhAnhs,
          mucDoUuTien: editingItem.mucDoUuTien,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Không thể lưu chỉnh sửa');
      }
      setEditingItem(null);
      await fetchItems();
    } catch (err: any) {
      alert(err?.message || 'Lỗi khi lưu chỉnh sửa');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleDelete = async (item: SoTayCheckerItem) => {
    if (!window.confirm(`Xóa ghi chú công việc: "${item.noiDung}"?`)) return;
    try {
      const res = await fetch('/api/so-tay-checker', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(currentUser?.id ? { 'x-user-id': String(currentUser.id) } : {}),
        },
        body: JSON.stringify({
          action: 'delete',
          id: item.id,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Không thể xóa mục này');
      }
      await fetchItems();
    } catch (err: any) {
      alert(err?.message || 'Lỗi khi xóa mục ghi chú');
    }
  };

  const todayStr = getTodayStr();
  const yesterdayStr = getYesterdayStr();

  return (
    <div className="flex-1 flex flex-col min-h-0 space-y-3 overflow-hidden">
      {/* KHUNG 1: CHỈ HIỂN THỊ TRONG TRANG SỔ TAY CHECKER (ẨN KHI NHÚNG TRONG ĐỐI SOÁT CHECKER) */}
      {!embeddedInChecker && (
      <div
        className="bg-white rounded-xl border border-slate-200 shadow-2xs p-3.5 space-y-3 shrink-0"
        onPaste={(e) => {
          const pasted = extractImagesFromClipboard(e);
          if (pasted.length > 0) {
            e.preventDefault();
            handleUploadForCreate(pasted);
          }
        }}
      >
        {/* Hàng trên: Chọn ngày làm việc & Thống kê */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 pr-2 border-r border-slate-200">
              <div className="w-8 h-8 rounded-lg bg-[#8BC34A]/20 border border-[#8BC34A]/40 flex items-center justify-center text-[#2E7D32]">
                <BookOpen size={17} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-extrabold text-slate-900">
                    {embeddedInChecker
                      ? `Các Việc Cần Làm Trong Ngày Đối Soát (${formatDateVN(selectedNgay)})`
                      : 'Sổ Tay Công Việc Checker'}
                  </h2>
                  {embeddedInChecker && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                      Đồng bộ từ Sổ tay Checker
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">
                  {embeddedInChecker
                    ? 'Liên kết trực tiếp với Sổ tay Checker • Có thể đính kèm / dán ảnh (Ctrl+V) và click xác nhận hoàn thành'
                    : 'Ghi chú việc cần làm theo ngày • Hỗ trợ đính kèm / dán ảnh chụp màn hình (Ctrl+V)'}
                </p>
              </div>
            </div>

            {embeddedInChecker && onOpenFullSoTay && (
              <button
                type="button"
                onClick={onOpenFullSoTay}
                className="px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-50 text-indigo-800 border border-indigo-200 hover:bg-indigo-100 transition cursor-pointer flex items-center gap-1.5"
                title="Mở trang Sổ tay Checker đầy đủ"
              >
                <BookOpen size={13} />
                <span>Mở Sổ Tay Checker</span>
              </button>
            )}

            {/* Bộ chọn ngày */}
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1">
              <Calendar size={14} className="text-emerald-700 shrink-0" />
              <span className="text-xs font-bold text-slate-700">Ngày sổ tay:</span>
              <input
                type="date"
                value={selectedNgay}
                onChange={(e) => {
                  setViewAllDates(false);
                  setSelectedNgay(e.target.value);
                }}
                className="text-xs font-mono font-bold text-slate-900 bg-white border border-slate-300 rounded px-2 py-0.5 focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
              />
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setViewAllDates(false);
                  setSelectedNgay(yesterdayStr);
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                  !viewAllDates && selectedNgay === yesterdayStr
                    ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Hôm qua ({formatDateVN(yesterdayStr).slice(0, 5)})
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewAllDates(false);
                  setSelectedNgay(todayStr);
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                  !viewAllDates && selectedNgay === todayStr
                    ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Hôm nay ({formatDateVN(todayStr).slice(0, 5)})
              </button>
              <button
                type="button"
                onClick={() => setViewAllDates(true)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer flex items-center gap-1 ${
                  viewAllDates
                    ? 'bg-indigo-600 text-white border-indigo-700 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <span>Tất cả các ngày</span>
                {stats.chuaHoanThanhToanBo > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                      viewAllDates ? 'bg-white text-indigo-800' : 'bg-amber-100 text-amber-900 border border-amber-300'
                    }`}
                    title="Tổng số việc chưa hoàn thành của tất cả các ngày"
                  >
                    {stats.chuaHoanThanhToanBo} chưa xong
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Thống kê nhanh */}
          <div className="flex items-center gap-2 text-xs">
            <div className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-800 font-bold">
              Tổng: <span className="font-mono font-extrabold">{stats.tongCong}</span>
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-bold flex items-center gap-1">
              <Clock size={13} className="text-amber-600" />
              <span>Chưa hoàn thành:</span>
              <span className="font-mono font-extrabold">{stats.chuaHoanThanh}</span>
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold flex items-center gap-1">
              <CheckCircle2 size={13} className="text-emerald-600" />
              <span>Đã hoàn thành:</span>
              <span className="font-mono font-extrabold">{stats.daHoanThanh}</span>
            </div>
          </div>
        </div>

        {/* Hàng dưới: Form tạo mới việc cần làm + Đính kèm hình ảnh */}
        <form onSubmit={handleCreate} className="space-y-2.5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-end">
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Ngày thực hiện <span className="text-rose-600">*</span>
              </label>
              <input
                type="date"
                required
                value={newNgay}
                onChange={(e) => setNewNgay(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900"
              />
            </div>

            <div className="lg:col-span-3">
              <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center justify-between">
                <span>
                  Nội dung việc cần làm <span className="text-rose-600">*</span>
                </span>
                <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200">
                  Mặc định: Chưa xong
                </span>
              </label>
              <input
                type="text"
                required
                value={newNoiDung}
                onChange={(e) => setNewNoiDung(e.target.value)}
                placeholder="VD: Kiểm tra cuốc Xanh SM xe VL1012 (có thể Ctrl+V dán ảnh)..."
                className="w-full px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900"
              />
            </div>

            <div className="lg:col-span-3">
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Ghi chú chi tiết (Tùy chọn)
              </label>
              <input
                type="text"
                value={newGhiChuChiTiet}
                onChange={(e) => setNewGhiChuChiTiet(e.target.value)}
                placeholder="Số tài, BKS, mã cuốc hoặc lưu ý thêm..."
                className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-800"
              />
            </div>

            <div className="lg:col-span-1">
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Mức độ</label>
              <select
                value={newUuTien}
                onChange={(e) => setNewUuTien(e.target.value as any)}
                className="w-full px-2 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-800 cursor-pointer"
              >
                <option value="Bình thường">Bình thường</option>
                <option value="Quan trọng">Quan trọng</option>
                <option value="Khẩn cấp">Khẩn cấp</option>
              </select>
            </div>

            <div className="lg:col-span-1">
              <input
                ref={createFileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  handleUploadForCreate(files);
                }}
              />
              <button
                type="button"
                disabled={isUploadingNewImages}
                onClick={() => createFileInputRef.current?.click()}
                title="Đính kèm hình ảnh từ máy tính hoặc bấm Ctrl+V để dán ảnh chụp màn hình"
                className="w-full py-1.5 px-2.5 rounded-lg bg-slate-100 hover:bg-indigo-50 text-slate-800 hover:text-indigo-800 font-bold text-xs border border-slate-300 hover:border-indigo-300 flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              >
                {isUploadingNewImages ? (
                  <Loader2 size={14} className="animate-spin text-indigo-600" />
                ) : (
                  <ImagePlus size={14} className="text-indigo-600 shrink-0" />
                )}
                <span>Đính ảnh{newHinhAnhs.length > 0 ? ` (${newHinhAnhs.length})` : ''}</span>
              </button>
            </div>

            <div className="lg:col-span-2">
              <button
                type="submit"
                disabled={isCreating || isUploadingNewImages || !newNoiDung.trim()}
                className="w-full py-1.5 px-3 rounded-lg bg-[#8BC34A] hover:bg-[#7CB342] text-[#0F1F0E] font-extrabold text-xs border border-[#689F38] shadow-2xs flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              >
                {isCreating ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>Đang lưu...</span>
                  </>
                ) : (
                  <>
                    <Plus size={15} />
                    <span>Thêm Việc Cần Làm</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Danh sách ảnh đang đính kèm trước khi bấm Thêm */}
          {newHinhAnhs.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1.5 px-2.5 py-2 rounded-lg bg-indigo-50/50 border border-indigo-200/80">
              <span className="text-[11px] font-bold text-indigo-900 mr-1">
                Ảnh đính kèm ({newHinhAnhs.length}):
              </span>
              {newHinhAnhs.map((url, idx) => (
                <div
                  key={url + idx}
                  className="relative group w-14 h-14 rounded-lg overflow-hidden border border-indigo-300 bg-white shadow-2xs"
                >
                  <img
                    src={url}
                    alt={`Đính kèm ${idx + 1}`}
                    onClick={() =>
                      setPreviewLightbox({
                        urls: newHinhAnhs,
                        index: idx,
                        caption: newNoiDung || 'Ảnh đính kèm mới',
                      })
                    }
                    className="w-full h-full object-cover cursor-zoom-in"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setNewHinhAnhs((prev) => prev.filter((_, i) => i !== idx))
                    }
                    title="Gỡ ảnh này"
                    className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center text-[10px] shadow cursor-pointer hover:bg-rose-700"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
        </form>
      </div>
      )}

      {/* KHUNG 2: DANH SÁCH VIỆC CẦN LÀM */}
      <div className="flex-1 bg-white rounded-xl border border-slate-200 shadow-2xs flex flex-col min-h-0 overflow-hidden">
        {/* Thanh công cụ lọc: chỉ hiển thị ở Sổ tay Checker độc lập */}
        {!embeddedInChecker && (
        <div className="px-4 py-2.5 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilterTrangThai('ALL')}
              className={`px-3 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                filterTrangThai === 'ALL'
                  ? 'bg-slate-800 text-white border-slate-900 shadow-2xs'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              Tất cả ({stats.tongCong})
            </button>
            <button
              type="button"
              onClick={() => setFilterTrangThai('CHUA_HOAN_THANH')}
              className={`px-3 py-1 rounded-lg text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                filterTrangThai === 'CHUA_HOAN_THANH'
                  ? 'bg-amber-600 text-white border-amber-700 shadow-2xs'
                  : 'bg-white text-amber-900 border-amber-300 hover:bg-amber-50'
              }`}
            >
              <Clock size={12} />
              <span>Chưa hoàn thành ({stats.chuaHoanThanh})</span>
            </button>
            <button
              type="button"
              onClick={() => setFilterTrangThai('DA_HOAN_THANH')}
              className={`px-3 py-1 rounded-lg text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                filterTrangThai === 'DA_HOAN_THANH'
                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
                  : 'bg-white text-emerald-900 border-emerald-300 hover:bg-emerald-50'
              }`}
            >
              <CheckCircle2 size={12} />
              <span>Đã hoàn thành ({stats.daHoanThanh})</span>
            </button>
          </div>

          <div className="relative w-full sm:w-72">
            <Search size={14} className="absolute left-2.5 top-2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm nội dung công việc, người tạo..."
              className="w-full pl-8 pr-7 py-1 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-800"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
        )}

        {/* Bảng danh sách */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-200/80">
          {isLoading ? (
            <div className="py-16 flex flex-col items-center justify-center text-slate-500 space-y-2">
              <Loader2 size={24} className="animate-spin text-emerald-600" />
              <span className="text-xs font-medium">Đang tải danh sách việc cần làm...</span>
            </div>
          ) : items.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center text-center px-4">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 mb-3">
                <BookOpen size={24} />
              </div>
              <div className="text-sm font-bold text-slate-700">
                {embeddedInChecker
                  ? `Không có việc cần làm nào trong ca đối soát ${ngayDoiSoatProp ? `ngày ${formatDateVN(ngayDoiSoatProp)}` : ''}`
                  : `Chưa có ghi chú việc cần làm nào ${viewAllDates ? 'trong sổ tay' : `cho ngày ${formatDateVN(selectedNgay)}`}`}
              </div>
              {!embeddedInChecker && (
                <p className="text-xs text-slate-500 mt-1 max-w-md">
                  Hãy chọn ngày, nhập nội dung công việc (có thể đính kèm hoặc Ctrl+V dán hình ảnh) ở khung phía trên để tạo việc cần làm mới.
                </p>
              )}
            </div>
          ) : (
            items.map((item, idx) => {
              const isDone = item.isHoanThanh;
              const isToggling = togglingId === item.id;
              const isUrgent = item.mucDoUuTien === 'Khẩn cấp';
              const isImportant = item.mucDoUuTien === 'Quan trọng';
              const itemImages = Array.isArray(item.hinhAnhs) ? item.hinhAnhs : [];

              return (
                <div
                  key={item.id}
                  className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition ${
                    isDone
                      ? 'bg-emerald-50/25 hover:bg-emerald-50/50'
                      : isUrgent
                      ? 'bg-rose-50/25 hover:bg-rose-50/40'
                      : 'bg-white hover:bg-slate-50/80'
                  }`}
                >
                  {/* Bên trái: Nút click hoàn thành + Nội dung + Ảnh đính kèm */}
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <button
                      type="button"
                      disabled={isToggling}
                      onClick={() => handleToggleStatus(item)}
                      title={
                        isDone
                          ? 'Đã hoàn thành — Click để chuyển lại về Chưa hoàn thành'
                          : 'Chưa hoàn thành — Click vào đây để xác nhận Đã hoàn thành!'
                      }
                      className={`mt-0.5 w-6 h-6 rounded-lg flex items-center justify-center border-2 transition cursor-pointer shrink-0 ${
                        isDone
                          ? 'bg-emerald-600 border-emerald-600 text-white shadow-2xs hover:bg-emerald-700'
                          : 'bg-white border-amber-400 text-transparent hover:border-emerald-600 hover:bg-emerald-50 hover:text-emerald-600'
                      }`}
                    >
                      {isToggling ? (
                        <Loader2 size={13} className="animate-spin text-current" />
                      ) : (
                        <CheckCircle2 size={15} />
                      )}
                    </button>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-mono font-bold text-slate-400">
                          #{idx + 1}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-800 font-mono font-bold text-[11px] flex items-center gap-1">
                          <Calendar size={11} className="text-slate-500" />
                          {formatDateVN(item.ngayGhiChu)}
                        </span>

                        {item.mucDoUuTien && item.mucDoUuTien !== 'Bình thường' && (
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-extrabold border inline-flex items-center gap-1 ${
                              isUrgent
                                ? 'bg-rose-100 text-rose-800 border-rose-300'
                                : isImportant
                                ? 'bg-amber-100 text-amber-900 border-amber-300'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            <Flag size={10} />
                            {item.mucDoUuTien}
                          </span>
                        )}

                        <span
                          onClick={() => handleToggleStatus(item)}
                          className={`text-xs sm:text-sm font-bold cursor-pointer select-none ${
                            isDone ? 'line-through text-slate-400' : 'text-slate-900 hover:text-emerald-800'
                          }`}
                        >
                          {item.noiDung}
                        </span>
                      </div>

                      {item.ghiChuChiTiet && (
                        <div
                          className={`text-xs pl-1 ${
                            isDone ? 'text-slate-400 line-through' : 'text-slate-600'
                          }`}
                        >
                          {item.ghiChuChiTiet}
                        </div>
                      )}

                      {/* Hiển thị danh sách hình ảnh đính kèm */}
                      {itemImages.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5 pl-1">
                          {itemImages.map((imgUrl, imgIdx) => (
                            <button
                              key={imgUrl + imgIdx}
                              type="button"
                              onClick={() =>
                                setPreviewLightbox({
                                  urls: itemImages,
                                  index: imgIdx,
                                  caption: item.noiDung,
                                })
                              }
                              className="group relative w-16 h-16 sm:w-20 sm:h-16 rounded-lg overflow-hidden border border-slate-300 hover:border-emerald-500 bg-slate-100 shadow-2xs transition cursor-zoom-in"
                              title="Click để phóng to hình ảnh đính kèm"
                            >
                              <img
                                src={imgUrl}
                                alt={`Ảnh ${imgIdx + 1}`}
                                loading="lazy"
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-150"
                              />
                              <span className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/25 flex items-center justify-center opacity-0 group-hover:opacity-100 transition">
                                <ZoomIn size={15} className="text-white drop-shadow" />
                              </span>
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 pt-0.5">
                        <span className="inline-flex items-center gap-1">
                          <User size={11} />
                          Tạo bởi: <strong className="text-slate-600">{item.nguoiTao || 'Checker'}</strong>
                          {item.ngayTao ? ` (${formatDateTimeVN(item.ngayTao)})` : ''}
                        </span>
                        {isDone && item.nguoiHoanThanh && (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCheck size={12} />
                            Hoàn thành bởi: <strong>{item.nguoiHoanThanh}</strong>
                            {item.thoiGianHoanThanh ? ` (${formatDateTimeVN(item.thoiGianHoanThanh)})` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Bên phải: Nút trạng thái lớn + Sửa / Xóa */}
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      disabled={isToggling}
                      onClick={() => handleToggleStatus(item)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-extrabold border transition flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95 ${
                        isDone
                          ? 'bg-emerald-100 hover:bg-emerald-200 text-emerald-900 border-emerald-300'
                          : 'bg-amber-100 hover:bg-emerald-600 hover:text-white text-amber-950 border-amber-300 hover:border-emerald-700'
                      }`}
                      title={
                        isDone
                          ? 'Click để hoàn tác về trạng thái Chưa hoàn thành'
                          : 'Click vào để xác nhận Đã hoàn thành công việc này'
                      }
                    >
                      {isToggling ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : isDone ? (
                        <>
                          <CheckCircle2 size={14} className="text-emerald-700" />
                          <span>Đã hoàn thành</span>
                        </>
                      ) : (
                        <>
                          <Circle size={13} className="opacity-80" />
                          <span>Chưa hoàn thành (Click xác nhận)</span>
                        </>
                      )}
                    </button>

                    {!embeddedInChecker && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingItem({
                            id: item.id,
                            ngayGhiChu: String(item.ngayGhiChu).slice(0, 10),
                            noiDung: item.noiDung,
                            ghiChuChiTiet: item.ghiChuChiTiet || '',
                            mucDoUuTien: item.mucDoUuTien || 'Bình thường',
                            hinhAnhs: Array.isArray(item.hinhAnhs) ? [...item.hinhAnhs] : [],
                          })
                        }
                        className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 hover:border-indigo-200 transition cursor-pointer"
                        title="Sửa nội dung hoặc thêm/xóa hình ảnh đính kèm"
                      >
                        <Edit3 size={13} />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDelete(item)}
                      className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-400 hover:text-rose-700 hover:bg-rose-50 hover:border-rose-200 transition cursor-pointer"
                      title="Xóa ghi chú"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* MODAL CHỈNH SỬA GHI CHÚ & ĐÍNH KÈM ẢNH */}
      {editingItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => !isSavingEdit && setEditingItem(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
            onPaste={(e) => {
              const pasted = extractImagesFromClipboard(e);
              if (pasted.length > 0) {
                e.preventDefault();
                handleUploadForEdit(pasted);
              }
            }}
          >
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Edit3 size={16} className="text-[#8BC34A]" />
                <h3 className="text-sm font-bold">Chỉnh Sửa Ghi Chú &amp; Hình Ảnh Sổ Tay</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Ngày thực hiện *</label>
                  <input
                    type="date"
                    required
                    value={editingItem.ngayGhiChu}
                    onChange={(e) =>
                      setEditingItem({ ...editingItem, ngayGhiChu: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Mức độ ưu tiên</label>
                  <select
                    value={editingItem.mucDoUuTien}
                    onChange={(e) =>
                      setEditingItem({ ...editingItem, mucDoUuTien: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-bold text-slate-900 bg-white"
                  >
                    <option value="Bình thường">Bình thường</option>
                    <option value="Quan trọng">Quan trọng</option>
                    <option value="Khẩn cấp">Khẩn cấp</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Nội dung việc cần làm *
                </label>
                <input
                  type="text"
                  required
                  value={editingItem.noiDung}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, noiDung: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-medium text-slate-900"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Ghi chú chi tiết</label>
                <textarea
                  rows={3}
                  value={editingItem.ghiChuChiTiet}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, ghiChuChiTiet: e.target.value })
                  }
                  placeholder="Ghi chú thêm hoặc bấm Ctrl+V để dán ảnh trực tiếp..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-slate-800"
                />
              </div>

              {/* Phần quản lý hình ảnh đính kèm trong popup Sửa */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-700">
                    Hình ảnh đính kèm ({editingItem.hinhAnhs.length})
                  </label>
                  <div>
                    <input
                      ref={editFileInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        const files = Array.from(e.target.files || []);
                        handleUploadForEdit(files);
                      }}
                    />
                    <button
                      type="button"
                      disabled={isUploadingEditImages}
                      onClick={() => editFileInputRef.current?.click()}
                      className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold text-[11px] flex items-center gap-1.5 cursor-pointer"
                    >
                      {isUploadingEditImages ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <ImagePlus size={13} />
                      )}
                      <span>Thêm ảnh (hoặc Ctrl+V)</span>
                    </button>
                  </div>
                </div>

                {editingItem.hinhAnhs.length > 0 ? (
                  <div className="flex flex-wrap gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                    {editingItem.hinhAnhs.map((url, idx) => (
                      <div
                        key={url + idx}
                        className="relative w-16 h-16 rounded-lg overflow-hidden border border-slate-300 bg-white shadow-2xs"
                      >
                        <img
                          src={url}
                          alt={`Ảnh ${idx + 1}`}
                          onClick={() =>
                            setPreviewLightbox({
                              urls: editingItem.hinhAnhs,
                              index: idx,
                              caption: editingItem.noiDung,
                            })
                          }
                          className="w-full h-full object-cover cursor-zoom-in"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setEditingItem({
                              ...editingItem,
                              hinhAnhs: editingItem.hinhAnhs.filter((_, i) => i !== idx),
                            })
                          }
                          title="Xóa ảnh này"
                          className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center text-[10px] shadow cursor-pointer hover:bg-rose-700"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-400 italic">
                    Chưa có hình ảnh đính kèm. Bấm &quot;Thêm ảnh&quot; hoặc nhấn Ctrl+V để dán ảnh chụp màn hình.
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  className="px-4 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit || isUploadingEditImages}
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSavingEdit ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                  <span>Lưu Thay Đổi</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL XEM ẢNH PHÓNG TO (LIGHTBOX) */}
      {previewLightbox && (
        <div
          className="fixed inset-0 z-[60] flex flex-col items-center justify-center p-4 bg-slate-950/85 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => setPreviewLightbox(null)}
        >
          <div
            className="relative max-w-5xl w-full max-h-[88vh] flex flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between text-white pb-2.5 px-1">
              <div className="text-xs sm:text-sm font-bold truncate pr-4">
                {previewLightbox.caption || 'Hình ảnh đính kèm'} ({previewLightbox.index + 1}/
                {previewLightbox.urls.length})
              </div>
              <button
                type="button"
                onClick={() => setPreviewLightbox(null)}
                className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <X size={15} />
                <span>Đóng</span>
              </button>
            </div>

            <div className="relative flex items-center justify-center w-full max-h-[80vh]">
              {previewLightbox.urls.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setPreviewLightbox((prev) =>
                      prev
                        ? {
                            ...prev,
                            index: (prev.index - 1 + prev.urls.length) % prev.urls.length,
                          }
                        : null
                    )
                  }
                  className="absolute left-2 z-10 w-9 h-9 rounded-full bg-slate-900/70 hover:bg-slate-900 text-white flex items-center justify-center border border-white/20 cursor-pointer"
                >
                  <ChevronLeft size={20} />
                </button>
              )}

              <img
                src={previewLightbox.urls[previewLightbox.index]}
                alt="Xem ảnh đính kèm"
                className="max-h-[78vh] max-w-full object-contain rounded-xl shadow-2xl border border-white/15 bg-slate-900"
              />

              {previewLightbox.urls.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setPreviewLightbox((prev) =>
                      prev
                        ? {
                            ...prev,
                            index: (prev.index + 1) % prev.urls.length,
                          }
                        : null
                    )
                  }
                  className="absolute right-2 z-10 w-9 h-9 rounded-full bg-slate-900/70 hover:bg-slate-900 text-white flex items-center justify-center border border-white/20 cursor-pointer"
                >
                  <ChevronRight size={20} />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
