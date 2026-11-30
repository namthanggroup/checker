'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Landmark,
  Plus,
  Search,
  Edit,
  Trash2,
  QrCode,
  Copy,
  Check,
  RefreshCw,
  Building2,
  CheckCircle2,
  XCircle,
  LayoutGrid,
  Table as TableIcon,
  ExternalLink,
  ShieldAlert,
  CreditCard,
} from 'lucide-react';
import { TaiKhoanRecord } from '@/types/quanly';
import { ModalShell } from '@/components/ui/ModalShell';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';

export interface BankRecord {
  bank_Id: string;
  bank_NumberId: string;
  bank_Name: string;
  bank_NumberCard: string;
  bank_Type: string;
  bank_AccountName: string;
  bank_Url: string;
  bank_Status: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
  shiftWorkCount?: number;
  linkedCompanies?: Array<{
    id: number;
    maCongTy: string;
    tenCongTy: string;
    area: string;
  }>;
}

interface QuanLyNganHangProps {
  currentUser?: TaiKhoanRecord | null;
}

const VIETQR_BANK_PRESETS: Array<{ bin: string; shortName: string; fullName: string }> = [
  { bin: '970432', shortName: 'VPBank', fullName: 'Ngân hàng TMCP Việt Nam Thịnh Vượng (VPBank)' },
  { bin: '970437', shortName: 'HDBank', fullName: 'Ngân hàng TMCP Phát triển TP.HCM (HDBank)' },
  { bin: '970418', shortName: 'BIDV', fullName: 'Ngân hàng TMCP Đầu tư và Phát triển Việt Nam (BIDV)' },
  { bin: '970448', shortName: 'OCB', fullName: 'Ngân hàng TMCP Phương Đông (OCB)' },
  { bin: '970436', shortName: 'Vietcombank', fullName: 'Ngân hàng TMCP Ngoại thương Việt Nam (Vietcombank)' },
  { bin: '970415', shortName: 'VietinBank', fullName: 'Ngân hàng TMCP Công thương Việt Nam (VietinBank)' },
  { bin: '970422', shortName: 'MBBank', fullName: 'Ngân hàng TMCP Quân đội (MBBank)' },
  { bin: '970407', shortName: 'Techcombank', fullName: 'Ngân hàng TMCP Kỹ thương Việt Nam (Techcombank)' },
  { bin: '970416', shortName: 'ACB', fullName: 'Ngân hàng TMCP Á Châu (ACB)' },
  { bin: '970405', shortName: 'Agribank', fullName: 'Ngân hàng Nông nghiệp và PTNT Việt Nam (Agribank)' },
  { bin: '970423', shortName: 'TPBank', fullName: 'Ngân hàng TMCP Tiên Phong (TPBank)' },
  { bin: '970403', shortName: 'Sacombank', fullName: 'Ngân hàng TMCP Sài Gòn Thương Tín (Sacombank)' },
  { bin: '970441', shortName: 'VIB', fullName: 'Ngân hàng TMCP Quốc tế Việt Nam (VIB)' },
  { bin: '970426', shortName: 'MSB', fullName: 'Ngân hàng TMCP Hàng Hải Việt Nam (MSB)' },
  { bin: '970443', shortName: 'SHB', fullName: 'Ngân hàng TMCP Sài Gòn - Hà Nội (SHB)' },
  { bin: '970449', shortName: 'LPBank', fullName: 'Ngân hàng TMCP Lộc Phát Việt Nam (LPBank)' },
  { bin: '970431', shortName: 'Eximbank', fullName: 'Ngân hàng TMCP Xuất Nhập khẩu Việt Nam (Eximbank)' },
  { bin: '970440', shortName: 'SeABank', fullName: 'Ngân hàng TMCP Đông Nam Á (SeABank)' },
  { bin: '970428', shortName: 'NamABank', fullName: 'Ngân hàng TMCP Nam Á (Nam A Bank)' },
  { bin: '970452', shortName: 'KienlongBank', fullName: 'Ngân hàng TMCP Kiên Long (KienlongBank)' },
  { bin: '970454', shortName: 'VietCapitalBank', fullName: 'Ngân hàng TMCP Bản Việt (BVBank)' },
  { bin: '970412', shortName: 'PVcomBank', fullName: 'Ngân hàng TMCP Đại Chúng Việt Nam (PVcomBank)' },
  { bin: '970425', shortName: 'ABBank', fullName: 'Ngân hàng TMCP An Bình (ABBank)' },
];

const QR_TEMPLATES = [
  { value: 'print.png', label: 'print.png (Chuẩn đầy đủ thông tin)' },
  { value: 'compact2.png', label: 'compact2.png (Gọn + Kèm số TK)' },
  { value: 'compact.png', label: 'compact.png (Gọn + Logo)' },
  { value: 'qr_only.png', label: 'qr_only.png (Chỉ mã QR)' },
];

function buildVietQrPreviewUrl(
  bank: {
    bank_NumberId?: string;
    bank_NumberCard?: string;
    bank_Type?: string;
    bank_AccountName?: string;
    bank_Url?: string;
  },
  amount = 500000,
  addInfo = 'CHUYEN TIEN DOANH THU CA'
): string {
  const bin = (bank.bank_NumberId || '').trim();
  const card = (bank.bank_NumberCard || '').trim();
  if (!bin || !card) return '';
  const baseUrl = ((bank.bank_Url || 'https://img.vietqr.io/image/').trim()).replace(/\/?$/, '/');
  const type = (bank.bank_Type || 'print.png').trim() || 'print.png';
  const accName = (bank.bank_AccountName || '').trim();
  const q = [
    `amount=${Math.max(0, Math.round(amount || 0))}`,
    `addInfo=${encodeURIComponent(addInfo)}`,
    ...(accName ? [`accountName=${encodeURIComponent(accName)}`] : []),
  ].join('&');
  return `${baseUrl}${bin}-${card}-${type}?${q}`;
}

function formatDateTimeDisplay(val?: string | null): string {
  if (!val) return '—';
  const d = new Date(val);
  if (isNaN(d.getTime())) return String(val);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function QuanLyNganHang({ currentUser }: QuanLyNganHangProps) {
  const { confirm, showToast } = useConfirm();
  const isAdmin = currentUser?.vaiTro === 'ADMIN';

  const [banks, setBanks] = useState<BankRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create / Edit Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editingBank, setEditingBank] = useState<BankRecord | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
    bank_Id: '',
    bank_NumberId: '970448',
    bank_Name: 'OCB',
    bank_NumberCard: '',
    bank_Type: 'print.png',
    bank_AccountName: '',
    bank_Url: 'https://img.vietqr.io/image/',
    bank_Status: true,
  });

  // QR Preview Modal
  const [previewBank, setPreviewBank] = useState<BankRecord | null>(null);
  const [previewAmount, setPreviewAmount] = useState<number>(500000);
  const [previewContext, setPreviewContext] = useState<string>('NGUYEN VAN A CHUYEN TIEN');

  const fetchBanks = async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/banks', { cache: 'no-store' });
      const json = await res.json();
      if (json.success) {
        setBanks(json.data || []);
      } else {
        showToast({
          title: 'Không thể tải danh sách ngân hàng',
          message: json.error || 'Đã xảy ra lỗi khi tải bảng Banks.',
          variant: 'danger',
        });
      }
    } catch (err: any) {
      console.error('Lỗi tải Banks:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchBanks();
  }, []);

  const filteredBanks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return banks.filter((b) => {
      if (statusFilter === 'ACTIVE' && !b.bank_Status) return false;
      if (statusFilter === 'INACTIVE' && b.bank_Status) return false;
      if (!q) return true;
      const compText = (b.linkedCompanies || [])
        .map((c) => `${c.maCongTy} ${c.tenCongTy} ${c.area}`)
        .join(' ')
        .toLowerCase();
      return (
        b.bank_Id.toLowerCase().includes(q) ||
        b.bank_NumberId.toLowerCase().includes(q) ||
        b.bank_Name.toLowerCase().includes(q) ||
        b.bank_NumberCard.toLowerCase().includes(q) ||
        b.bank_AccountName.toLowerCase().includes(q) ||
        compText.includes(q)
      );
    });
  }, [banks, search, statusFilter]);

  const stats = useMemo(() => {
    const total = banks.length;
    const active = banks.filter((b) => b.bank_Status).length;
    const inactive = total - active;
    const linked = banks.filter((b) => (b.linkedCompanies?.length || 0) > 0).length;
    return { total, active, inactive, linked };
  }, [banks]);

  const handleCopy = (text: string, key: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId(null), 1800);
    }
  };

  const handleOpenCreate = () => {
    setEditingBank(null);
    setForm({
      bank_Id: '',
      bank_NumberId: '970448',
      bank_Name: 'OCB',
      bank_NumberCard: '',
      bank_Type: 'print.png',
      bank_AccountName: '',
      bank_Url: 'https://img.vietqr.io/image/',
      bank_Status: true,
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (b: BankRecord) => {
    setEditingBank(b);
    setForm({
      bank_Id: b.bank_Id,
      bank_NumberId: b.bank_NumberId,
      bank_Name: b.bank_Name,
      bank_NumberCard: b.bank_NumberCard,
      bank_Type: b.bank_Type || 'print.png',
      bank_AccountName: b.bank_AccountName,
      bank_Url: b.bank_Url || 'https://img.vietqr.io/image/',
      bank_Status: Boolean(b.bank_Status),
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!form.bank_Id.trim() || !form.bank_NumberId.trim() || !form.bank_Name.trim() || !form.bank_NumberCard.trim() || !form.bank_AccountName.trim()) {
      setFormError('Vui lòng nhập đầy đủ Mã tài khoản (bank_Id), Mã BIN, Tên ngân hàng, Số tài khoản và Tên chủ tài khoản.');
      return;
    }

    setIsSubmitting(true);
    try {
      const method = editingBank ? 'PUT' : 'POST';
      const payload = editingBank
        ? { ...form, originalBankId: editingBank.bank_Id }
        : form;

      const res = await fetch('/api/banks', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.success) {
        setFormError(json.error || 'Không thể lưu tài khoản ngân hàng.');
        return;
      }

      setIsModalOpen(false);
      showToast({
        title: editingBank ? 'Đã cập nhật tài khoản ngân hàng' : 'Đã thêm tài khoản ngân hàng',
        message: json.message,
        variant: 'success',
      });
      fetchBanks();
    } catch (err: any) {
      setFormError(err?.message || 'Lỗi kết nối máy chủ.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleStatus = async (b: BankRecord) => {
    if (!isAdmin) return;
    try {
      const nextStatus = !b.bank_Status;
      const res = await fetch('/api/banks', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...b,
          originalBankId: b.bank_Id,
          bank_Status: nextStatus,
        }),
      });
      const json = await res.json();
      if (json.success) {
        showToast({
          title: 'Đã cập nhật trạng thái',
          message: `Tài khoản ${b.bank_Id} đã chuyển sang ${nextStatus ? 'Đang hoạt động (1)' : 'Tạm ngưng (0)'}.`,
          variant: 'success',
        });
        fetchBanks();
      } else {
        showToast({
          title: 'Lỗi cập nhật trạng thái',
          message: json.error || 'Không thể đổi trạng thái.',
          variant: 'danger',
        });
      }
    } catch (err: any) {
      console.error('Lỗi đổi trạng thái bank:', err);
    }
  };

  const handleDelete = async (b: BankRecord) => {
    if (!isAdmin) return;
    const linkedWarn =
      (b.linkedCompanies?.length || 0) > 0
        ? `\n\n⚠️ Lưu ý: Mã '${b.bank_Id}' đang được gắn cho công ty: ${b.linkedCompanies?.map((c) => c.tenCongTy).join(', ')}.`
        : '';
    const swWarn =
      (b.shiftWorkCount || 0) > 0
        ? `\nHiện có ${b.shiftWorkCount?.toLocaleString('vi-VN')} ca ShiftWorks đang tham chiếu tới mã '${b.bank_Id}'.`
        : '';

    const ok = await confirm({
      title: `Xóa tài khoản ngân hàng ${b.bank_Id}?`,
      message: `Bạn có chắc chắn muốn xóa tài khoản '${b.bank_Id}' (${b.bank_Name} - STK: ${b.bank_NumberCard} - ${b.bank_AccountName}) khỏi bảng [data-checker].[dbo].[Banks]?${linkedWarn}${swWarn}`,
      confirmText: 'Xác nhận xóa',
      cancelText: 'Hủy',
      variant: 'danger',
    });
    if (!ok) return;

    try {
      const res = await fetch(`/api/banks?bank_Id=${encodeURIComponent(b.bank_Id)}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (json.success) {
        showToast({
          title: 'Đã xóa tài khoản ngân hàng',
          message: json.message,
          variant: 'success',
        });
        fetchBanks();
      } else {
        showToast({
          title: 'Không thể xóa tài khoản',
          message: json.error || 'Đã xảy ra lỗi khi xóa.',
          variant: 'danger',
        });
      }
    } catch (err: any) {
      showToast({
        title: 'Lỗi kết nối',
        message: err?.message || 'Không thể kết nối máy chủ.',
        variant: 'danger',
      });
    }
  };

  const liveFormQrUrl = useMemo(() => buildVietQrPreviewUrl(form, 500000, 'TEST VIETQR NAM THANG'), [form]);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden">
      {/* Header Toolbar */}
      <div className="px-4 py-3 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shadow-2xs">
            <Landmark size={19} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-black text-slate-900">
                Quản Lý Tài Khoản Ngân Hàng &amp; Cấu Hình VietQR
              </h2>
              <span className="px-2 py-0.5 text-[10px] font-mono font-bold rounded bg-slate-200/80 text-slate-700">
                [data-checker].[dbo].[Banks]
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Quản lý trực quan danh sách tài khoản ngân hàng nhận tiền doanh thu ca Checker và cấu hình sinh mã VietQR tự động
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Stats pills */}
          <div className="hidden md:flex items-center gap-1.5 mr-1">
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700">
              Tổng TK: <strong className="text-slate-950">{stats.total}</strong>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">
              Hoạt động: <strong>{stats.active}</strong>
            </span>
            {stats.inactive > 0 && (
              <span className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">
                Tạm ngưng: <strong>{stats.inactive}</strong>
              </span>
            )}
            <span className="px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-xs font-bold text-blue-800">
              Đã gắn Công ty: <strong>{stats.linked}</strong>
            </span>
          </div>

          <button
            type="button"
            onClick={fetchBanks}
            disabled={isLoading}
            className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-2xs"
          >
            <RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />
            <span>Làm mới</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={handleOpenCreate}
              className="h-8 px-3.5 rounded-lg bg-[#8BC34A] hover:bg-[#7CB342] text-slate-950 font-extrabold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs border border-[#7CB342]"
            >
              <Plus size={15} />
              <span>Thêm Tài Khoản Ngân Hàng</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter & View Switcher Bar */}
      <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-md">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm mã bank_Id, tên ngân hàng, số tài khoản, tên chủ TK, mã BIN, công ty..."
              className="w-full h-8 pl-8 pr-3 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#8BC34A]"
            />
          </div>

          <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
            <button
              type="button"
              onClick={() => setStatusFilter('ALL')}
              className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer transition ${
                statusFilter === 'ALL' ? 'bg-white text-slate-900 shadow-2xs font-bold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tất cả ({stats.total})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('ACTIVE')}
              className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer transition ${
                statusFilter === 'ACTIVE' ? 'bg-emerald-600 text-white shadow-2xs font-bold' : 'text-emerald-700 hover:bg-emerald-50'
              }`}
            >
              Hoạt động ({stats.active})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('INACTIVE')}
              className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer transition ${
                statusFilter === 'INACTIVE' ? 'bg-rose-600 text-white shadow-2xs font-bold' : 'text-rose-700 hover:bg-rose-50'
              }`}
            >
              Tạm ngưng ({stats.inactive})
            </button>
          </div>
        </div>

        <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
          <button
            type="button"
            onClick={() => setViewMode('cards')}
            className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1.5 cursor-pointer transition ${
              viewMode === 'cards' ? 'bg-white text-slate-900 shadow-2xs font-bold' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <LayoutGrid size={13} />
            <span>Thẻ trực quan &amp; QR</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1.5 cursor-pointer transition ${
              viewMode === 'table' ? 'bg-white text-slate-900 shadow-2xs font-bold' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <TableIcon size={13} />
            <span>Bảng SQL (Banks)</span>
          </button>
        </div>
      </div>

      {!isAdmin && (
        <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 text-amber-900 text-xs flex items-center gap-2">
          <ShieldAlert size={14} className="text-amber-600 shrink-0" />
          <span>Bạn đang xem ở chế độ chỉ đọc. Chỉ tài khoản Quản trị viên (Admin) mới có quyền thêm, sửa hoặc xóa tài khoản trong bảng Banks.</span>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 overflow-auto p-4 bg-slate-50/40">
        {isLoading ? (
          <div className="h-60 flex flex-col items-center justify-center text-slate-500 text-xs gap-2">
            <RefreshCw size={20} className="animate-spin text-emerald-600" />
            <span>Đang tải danh sách tài khoản ngân hàng từ [data-checker].[dbo].[Banks]...</span>
          </div>
        ) : filteredBanks.length === 0 ? (
          <div className="h-60 flex flex-col items-center justify-center text-slate-500 text-xs gap-2">
            <Landmark size={28} className="text-slate-300" />
            <span>Không tìm thấy tài khoản ngân hàng nào phù hợp.</span>
          </div>
        ) : viewMode === 'cards' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredBanks.map((b) => {
              const qrThumbUrl = buildVietQrPreviewUrl(b, 500000, `NOP DOANH THU ${b.bank_Id}`);
              return (
                <div
                  key={b.bank_Id}
                  className={`rounded-xl bg-white border transition shadow-2xs flex flex-col justify-between overflow-hidden ${
                    b.bank_Status ? 'border-slate-200 hover:border-emerald-400' : 'border-rose-200 bg-rose-50/20 opacity-85'
                  }`}
                >
                  <div>
                    {/* Card Top Header */}
                    <div className="px-4 py-3 bg-gradient-to-r from-slate-900 to-slate-800 text-white flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-2 py-0.5 rounded bg-[#8BC34A] text-slate-950 font-mono font-black text-xs tracking-wide">
                          {b.bank_Id}
                        </span>
                        <span className="font-extrabold text-sm truncate">{b.bank_Name}</span>
                        <span className="text-[11px] text-slate-300 font-mono">BIN: {b.bank_NumberId}</span>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleToggleStatus(b)}
                        disabled={!isAdmin}
                        title={isAdmin ? 'Bấm để bật/tắt trạng thái hoạt động' : ''}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1 cursor-pointer ${
                          b.bank_Status
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                            : 'bg-rose-500/20 text-rose-300 border border-rose-400/40'
                        }`}
                      >
                        {b.bank_Status ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
                        <span>{b.bank_Status ? 'Active (1)' : 'Ngưng (0)'}</span>
                      </button>
                    </div>

                    {/* Card Body with Info + QR Thumbnail */}
                    <div className="p-4 flex items-start justify-between gap-3">
                      <div className="space-y-2.5 flex-1 min-w-0">
                        <div>
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Số tài khoản (bank_NumberCard)
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="font-mono text-base font-black text-emerald-700 tracking-wide">
                              {b.bank_NumberCard}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(b.bank_NumberCard, `card-${b.bank_Id}`)}
                              className="p-1 rounded hover:bg-slate-100 text-slate-500 hover:text-slate-800 cursor-pointer"
                              title="Sao chép số tài khoản"
                            >
                              {copiedId === `card-${b.bank_Id}` ? (
                                <Check size={13} className="text-emerald-600" />
                              ) : (
                                <Copy size={13} />
                              )}
                            </button>
                          </div>
                        </div>

                        <div>
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Chủ tài khoản (bank_AccountName)
                          </div>
                          <div className="font-bold text-xs text-slate-900 mt-0.5 truncate">
                            {b.bank_AccountName}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                          <div className="bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-100">
                            <span className="text-slate-400 block text-[10px]">Mẫu QR (bank_Type)</span>
                            <span className="font-mono font-semibold text-slate-700">{b.bank_Type}</span>
                          </div>
                          <div className="bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-100">
                            <span className="text-slate-400 block text-[10px]">Ca ShiftWorks sử dụng</span>
                            <span className="font-mono font-bold text-slate-800">
                              {(b.shiftWorkCount || 0).toLocaleString('vi-VN')} ca
                            </span>
                          </div>
                        </div>

                        {/* Linked Companies */}
                        <div className="pt-1">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                            Đơn vị / Công ty đang gắn mã {b.bank_Id}
                          </div>
                          {b.linkedCompanies && b.linkedCompanies.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {b.linkedCompanies.map((c) => (
                                <span
                                  key={c.id}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 border border-blue-200 text-[11px] font-semibold"
                                >
                                  <Building2 size={11} />
                                  <span>{c.tenCongTy}</span>
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400 italic">
                              Chưa gắn trực tiếp trong bảng Công ty
                            </span>
                          )}
                        </div>
                      </div>

                      {/* VietQR Thumbnail */}
                      {qrThumbUrl && (
                        <div
                          onClick={() => {
                            setPreviewBank(b);
                            setPreviewAmount(500000);
                            setPreviewContext(`NOP DOANH THU ${b.bank_Id}`);
                          }}
                          className="w-24 shrink-0 flex flex-col items-center border border-slate-200 rounded-lg p-1.5 bg-white hover:border-emerald-500 cursor-pointer group transition"
                          title="Bấm để phóng to và kiểm tra mã VietQR"
                        >
                          <img
                            src={qrThumbUrl}
                            alt={`QR ${b.bank_Id}`}
                            className="w-20 h-20 object-contain rounded"
                            loading="lazy"
                          />
                          <span className="text-[10px] font-bold text-emerald-700 group-hover:underline mt-1 flex items-center gap-0.5">
                            <QrCode size={10} />
                            Xem QR
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200/80 flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-400 truncate" title={`Tạo: ${formatDateTimeDisplay(b.createdAt)} | Cập nhật: ${formatDateTimeDisplay(b.updatedAt)}`}>
                      Cập nhật: {formatDateTimeDisplay(b.updatedAt || b.createdAt)}
                    </span>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewBank(b);
                          setPreviewAmount(500000);
                          setPreviewContext(`NOP DOANH THU ${b.bank_Id}`);
                        }}
                        className="px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <QrCode size={12} />
                        <span>Thử QR</span>
                      </button>

                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(b)}
                            className="px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Edit size={12} />
                            <span>Sửa</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(b)}
                            className="px-2 py-1 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold flex items-center gap-1 cursor-pointer"
                            title="Xóa tài khoản ngân hàng"
                          >
                            <Trash2 size={12} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* SQL Table View */
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto shadow-2xs">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                  <th className="py-2.5 px-3 whitespace-nowrap">#</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">bank_Id</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">bank_NumberId (BIN)</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">bank_Name</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">bank_NumberCard</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">bank_AccountName</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">bank_Type</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">bank_Url</th>
                  <th className="py-2.5 px-3 whitespace-nowrap text-center">bank_Status</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Đơn vị sử dụng</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">updatedAt</th>
                  <th className="py-2.5 px-3 whitespace-nowrap text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredBanks.map((b, idx) => (
                  <tr key={b.bank_Id} className="hover:bg-slate-50/80">
                    <td className="py-2.5 px-3 font-mono text-slate-400">{idx + 1}</td>
                    <td className="py-2.5 px-3 font-mono font-black text-slate-900 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-lime-100 text-lime-900 border border-lime-300">
                        {b.bank_Id}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">{b.bank_NumberId}</td>
                    <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap">{b.bank_Name}</td>
                    <td className="py-2.5 px-3 font-mono font-bold text-emerald-700 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span>{b.bank_NumberCard}</span>
                        <button
                          type="button"
                          onClick={() => handleCopy(b.bank_NumberCard, `tbl-${b.bank_Id}`)}
                          className="p-1 rounded hover:bg-slate-200 text-slate-500 cursor-pointer"
                          title="Sao chép STK"
                        >
                          {copiedId === `tbl-${b.bank_Id}` ? (
                            <Check size={12} className="text-emerald-600" />
                          ) : (
                            <Copy size={12} />
                          )}
                        </button>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-bold text-slate-800 whitespace-nowrap">{b.bank_AccountName}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">{b.bank_Type}</td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500 max-w-[180px] truncate" title={b.bank_Url}>
                      {b.bank_Url}
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(b)}
                        disabled={!isAdmin}
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold cursor-pointer ${
                          b.bank_Status
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                            : 'bg-rose-100 text-rose-800 border border-rose-300'
                        }`}
                      >
                        {b.bank_Status ? '1 (Active)' : '0 (Off)'}
                      </button>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {b.linkedCompanies && b.linkedCompanies.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {b.linkedCompanies.map((c) => (
                            <span
                              key={c.id}
                              className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 text-[10px] font-semibold"
                            >
                              {c.maCongTy}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                      {formatDateTimeDisplay(b.updatedAt || b.createdAt)}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewBank(b);
                            setPreviewAmount(500000);
                            setPreviewContext(`NOP DOANH THU ${b.bank_Id}`);
                          }}
                          className="p-1.5 rounded border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                          title="Xem thử mã VietQR"
                        >
                          <QrCode size={13} />
                        </button>
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(b)}
                              className="p-1.5 rounded border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 cursor-pointer"
                              title="Chỉnh sửa"
                            >
                              <Edit size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(b)}
                              className="p-1.5 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                              title="Xóa"
                            >
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal Add / Edit Bank Account */}
      <ModalShell
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={
          editingBank
            ? `Chỉnh sửa Tài Khoản Ngân Hàng: ${editingBank.bank_Id}`
            : 'Thêm Tài Khoản Ngân Hàng Mới (Bảng Banks)'
        }
        subtitle="Cấu hình thông tin tài khoản nhận tiền và định dạng sinh ảnh VietQR cho Phiếu Checker"
        size="lg"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <Button variant="secondary" onClick={() => setIsModalOpen(false)}>
              Hủy
            </Button>
            <Button variant="primary" onClick={handleSave} disabled={isSubmitting}>
              {isSubmitting ? 'Đang lưu...' : editingBank ? 'Lưu cập nhật' : 'Tạo tài khoản'}
            </Button>
          </div>
        }
      >
        <form onSubmit={handleSave} className="grid grid-cols-1 md:grid-cols-12 gap-5">
          <div className="md:col-span-7 space-y-3.5">
            {formError && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Mã định danh (<code className="text-emerald-700">bank_Id</code>) *
                </label>
                <input
                  type="text"
                  value={form.bank_Id}
                  onChange={(e) => setForm({ ...form, bank_Id: e.target.value.toUpperCase() })}
                  placeholder="VD: AGBANK0001, CM1001..."
                  className="w-full h-9 px-3 text-xs font-mono font-bold border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#8BC34A]"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Chọn nhanh Ngân hàng (VietQR BIN)
                </label>
                <select
                  value={
                    VIETQR_BANK_PRESETS.some((p) => p.bin === form.bank_NumberId)
                      ? form.bank_NumberId
                      : 'CUSTOM'
                  }
                  onChange={(e) => {
                    const preset = VIETQR_BANK_PRESETS.find((p) => p.bin === e.target.value);
                    if (preset) {
                      setForm({
                        ...form,
                        bank_NumberId: preset.bin,
                        bank_Name: preset.shortName,
                      });
                    }
                  }}
                  className="w-full h-9 px-2.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-[#8BC34A]"
                >
                  {VIETQR_BANK_PRESETS.map((p) => (
                    <option key={p.bin} value={p.bin}>
                      {p.shortName} ({p.bin})
                    </option>
                  ))}
                  <option value="CUSTOM">-- Nhập mã BIN khác --</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Tên ngân hàng (<code className="text-emerald-700">bank_Name</code>) *
                </label>
                <input
                  type="text"
                  value={form.bank_Name}
                  onChange={(e) => setForm({ ...form, bank_Name: e.target.value })}
                  placeholder="VD: VPBank, HDBank, BIDV, OCB..."
                  className="w-full h-9 px-3 text-xs font-bold border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#8BC34A]"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Mã BIN (<code className="text-emerald-700">bank_NumberId</code>) *
                </label>
                <input
                  type="text"
                  value={form.bank_NumberId}
                  onChange={(e) => setForm({ ...form, bank_NumberId: e.target.value })}
                  placeholder="VD: 970448"
                  className="w-full h-9 px-3 text-xs font-mono font-bold border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#8BC34A]"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Số tài khoản (<code className="text-emerald-700">bank_NumberCard</code>) *
                </label>
                <input
                  type="text"
                  value={form.bank_NumberCard}
                  onChange={(e) => setForm({ ...form, bank_NumberCard: e.target.value.trim() })}
                  placeholder="VD: 0911880058"
                  className="w-full h-9 px-3 text-xs font-mono font-black text-emerald-800 border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#8BC34A]"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Tên chủ tài khoản (<code className="text-emerald-700">bank_AccountName</code>) *
                </label>
                <input
                  type="text"
                  value={form.bank_AccountName}
                  onChange={(e) => setForm({ ...form, bank_AccountName: e.target.value.toUpperCase() })}
                  placeholder="VD: NGUYEN THI DIEU LINH"
                  className="w-full h-9 px-3 text-xs font-bold uppercase border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#8BC34A]"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Mẫu ảnh QR (<code className="text-emerald-700">bank_Type</code>)
                </label>
                <select
                  value={form.bank_Type}
                  onChange={(e) => setForm({ ...form, bank_Type: e.target.value })}
                  className="w-full h-9 px-2.5 text-xs font-mono border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-[#8BC34A]"
                >
                  {QR_TEMPLATES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Trạng thái (<code className="text-emerald-700">bank_Status</code>)
                </label>
                <select
                  value={form.bank_Status ? '1' : '0'}
                  onChange={(e) => setForm({ ...form, bank_Status: e.target.value === '1' })}
                  className="w-full h-9 px-2.5 text-xs font-bold border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-[#8BC34A]"
                >
                  <option value="1">1 - Đang hoạt động (Active)</option>
                  <option value="0">0 - Tạm ngưng (Inactive)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Base URL VietQR (<code className="text-emerald-700">bank_Url</code>)
              </label>
              <input
                type="text"
                value={form.bank_Url}
                onChange={(e) => setForm({ ...form, bank_Url: e.target.value })}
                placeholder="https://img.vietqr.io/image/"
                className="w-full h-9 px-3 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#8BC34A]"
              />
            </div>
          </div>

          {/* Right Panel: Live VietQR Preview */}
          <div className="md:col-span-5 flex flex-col items-center justify-center bg-slate-50 border border-slate-200 rounded-xl p-4">
            <div className="text-xs font-extrabold text-slate-700 mb-2 flex items-center gap-1.5">
              <QrCode size={14} className="text-emerald-600" />
              <span>Xem trước mã VietQR trực tiếp</span>
            </div>
            {liveFormQrUrl ? (
              <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-2xs flex flex-col items-center">
                <img
                  src={liveFormQrUrl}
                  alt="VietQR Preview"
                  className="w-52 h-52 object-contain"
                />
                <div className="mt-2 text-center">
                  <div className="text-xs font-black text-slate-900">
                    {form.bank_Name} • {form.bank_NumberCard}
                  </div>
                  <div className="text-[11px] font-bold text-emerald-700">
                    {form.bank_AccountName}
                  </div>
                </div>
              </div>
            ) : (
              <div className="h-48 flex items-center justify-center text-xs text-slate-400 text-center px-4">
                Nhập Mã BIN và Số tài khoản để hiển thị mã VietQR xem trước
              </div>
            )}
          </div>
        </form>
      </ModalShell>

      {/* Modal QR Test Preview */}
      <ModalShell
        isOpen={Boolean(previewBank)}
        onClose={() => setPreviewBank(null)}
        title={previewBank ? `Kiểm tra Mã VietQR: ${previewBank.bank_Id} (${previewBank.bank_Name})` : 'Kiểm tra Mã VietQR'}
        subtitle={previewBank ? `STK: ${previewBank.bank_NumberCard} • Chủ TK: ${previewBank.bank_AccountName}` : ''}
        size="md"
        footer={
          <div className="flex items-center justify-between w-full">
            {previewBank && (
              <a
                href={buildVietQrPreviewUrl(previewBank, previewAmount, previewContext)}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-bold text-blue-600 hover:underline flex items-center gap-1"
              >
                <ExternalLink size={13} />
                <span>Mở ảnh gốc VietQR</span>
              </a>
            )}
            <Button variant="primary" onClick={() => setPreviewBank(null)}>
              Đóng
            </Button>
          </div>
        }
      >
        {previewBank && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Số tiền thử nghiệm (VNĐ)
                </label>
                <input
                  type="number"
                  value={previewAmount}
                  onChange={(e) => setPreviewAmount(Number(e.target.value || 0))}
                  className="w-full h-8 px-2.5 text-xs font-mono font-bold border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Nội dung chuyển khoản
                </label>
                <input
                  type="text"
                  value={previewContext}
                  onChange={(e) => setPreviewContext(e.target.value)}
                  className="w-full h-8 px-2.5 text-xs font-semibold border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col items-center">
              <img
                src={buildVietQrPreviewUrl(previewBank, previewAmount, previewContext)}
                alt="VietQR Full Preview"
                className="w-72 max-h-80 object-contain rounded-lg bg-white p-2 border border-slate-200 shadow-2xs"
              />
              <div className="mt-2.5 text-center space-y-0.5">
                <div className="text-xs font-black text-slate-900">
                  {previewBank.bank_Name} ({previewBank.bank_NumberId}) — {previewBank.bank_NumberCard}
                </div>
                <div className="text-xs font-bold text-emerald-700">{previewBank.bank_AccountName}</div>
              </div>
            </div>
          </div>
        )}
      </ModalShell>
    </div>
  );
}
