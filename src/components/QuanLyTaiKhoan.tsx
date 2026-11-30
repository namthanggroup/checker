'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Users,
  UserPlus,
  Search,
  Key,
  Lock,
  Unlock,
  Trash2,
  Edit,
  RotateCcw,
  Phone,
  Mail,
  Navigation,
  Smartphone,
  Zap,
  Eye,
  EyeOff,
  Building2,
  RefreshCw,
  Loader2,
  Save,
  Check,
  FileSpreadsheet,
} from 'lucide-react';
import { TaiKhoanRecord, CongTyRecord, BaiXeRecord, VaiTroNguoiDung } from '@/types/quanly';
import CauHinhSkysoftPanel from './CauHinhSkysoftPanel';
import CauHinhDieuHanhTaxiPanel from './CauHinhDieuHanhTaxiPanel';
import CauHinhXanhSmPanel from './CauHinhXanhSmPanel';
import CauHinhGoogleSheetPanel from './CauHinhGoogleSheetPanel';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { ModalShell } from '@/components/ui/ModalShell';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { useConfirm } from '@/components/ui/ConfirmDialog';

const VAI_TRO_FILTER_OPTIONS = [
  { value: 'ALL', label: 'Mọi vai trò' },
  { value: 'ADMIN', label: 'Quản trị viên (Toàn hệ thống)' },
  { value: 'QUAN_LY_CONG_TY', label: 'Quản lý Công ty' },
  { value: 'NHAN_VIEN_QUAN_LY_THE', label: 'Nhân viên Quản lý thẻ' },
  { value: 'NHAN_VIEN_BAI_XE', label: 'Nhân viên Bãi xe' },
];

const VAI_TRO_FORM_OPTIONS = [
  { value: 'QUAN_LY_CONG_TY', label: 'Quản lý Công ty' },
  { value: 'NHAN_VIEN_QUAN_LY_THE', label: 'Nhân viên Quản lý thẻ' },
  { value: 'NHAN_VIEN_BAI_XE', label: 'Nhân viên Bãi xe' },
  { value: 'ADMIN', label: 'Quản trị viên (Toàn hệ thống)' },
];

interface QuanLyTaiKhoanProps {
  currentUser?: TaiKhoanRecord | null;
}

export default function QuanLyTaiKhoan({ currentUser }: QuanLyTaiKhoanProps = {}) {
  const isAdmin = !currentUser || currentUser.vaiTro === 'ADMIN';
  const isCardManagerOnly = currentUser?.vaiTro === 'NHAN_VIEN_QUAN_LY_THE';
  const { confirm, showAlert, showToast } = useConfirm();
  const [accounts, setAccounts] = useState<TaiKhoanRecord[]>([]);
  const [companies, setCompanies] = useState<CongTyRecord[]>([]);
  const [allParkingLots, setAllParkingLots] = useState<BaiXeRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Sub-tabs: 'users' | 'skysoft' | 'dieuhanh_taxi' | 'xanh_sm' | 'google_sheet'
  const [subTab, setSubTab] = useState<'users' | 'skysoft' | 'dieuhanh_taxi' | 'xanh_sm' | 'google_sheet'>('users');

  // Filters
  const [search, setSearch] = useState('');
  const [selectedCongTyId, setSelectedCongTyId] = useState<string>('ALL');
  const [selectedVaiTro, setSelectedVaiTro] = useState<string>('ALL');

  // View Detail Modal (Double-click row)
  const [viewingAccount, setViewingAccount] = useState<TaiKhoanRecord | null>(null);

  // Create / Edit Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<TaiKhoanRecord | null>(null);
  const [formData, setFormData] = useState({
    tenDangNhap: '',
    matKhau: '',
    hoTen: '',
    email: '',
    soDienThoai: '',
    vaiTro: 'QUAN_LY_CONG_TY' as VaiTroNguoiDung,
    congTyId: '' as string | number,
    danhSachBaiXeIds: [] as number[],
    ghiChu: '',
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Password reset modal
  const [resetPassModalAccount, setResetPassModalAccount] = useState<TaiKhoanRecord | null>(null);
  const [newPassword, setNewPassword] = useState('');

  // Inline table editing states (matching Skysoft UI)
  const [showPasswordMap, setShowPasswordMap] = useState<Record<number, boolean>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [saveSuccessMap, setSaveSuccessMap] = useState<Record<number, boolean>>({});

  const toggleShowPassword = (id: number) => {
    setShowPasswordMap((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleInlineFieldChange = (
    id: number,
    field: 'tenDangNhap' | 'matKhau' | 'ghiChu',
    value: string
  ) => {
    setAccounts((prev) => prev.map((acc) => (acc.id === id ? { ...acc, [field]: value } : acc)));
  };

  const handleInlineSave = async (acc: TaiKhoanRecord) => {
    if (!acc.tenDangNhap?.trim()) {
      await showAlert({
        title: 'Thiếu thông tin',
        message: 'Tên đăng nhập không được để trống.',
        variant: 'warning',
      });
      return;
    }

    setSavingId(acc.id);
    try {
      const res = await fetch('/api/tai-khoan', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: acc.id,
          tenDangNhap: acc.tenDangNhap.trim(),
          matKhau: acc.matKhau?.trim() || undefined,
          ghiChu: acc.ghiChu?.trim() || null,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);

      setSaveSuccessMap((prev) => ({ ...prev, [acc.id]: true }));
      showToast({
        title: 'Đã lưu tài khoản',
        message: `Đã lưu thông tin tài khoản "${acc.tenDangNhap}" (${acc.hoTen}).`,
        variant: 'success',
      });
      setTimeout(() => {
        setSaveSuccessMap((prev) => ({ ...prev, [acc.id]: false }));
      }, 3000);
    } catch (err: any) {
      await showAlert({
        title: 'Lỗi lưu tài khoản',
        message: err.message || 'Không thể lưu thay đổi.',
        variant: 'danger',
      });
    } finally {
      setSavingId(null);
    }
  };

  const congTyFilterOptions = useMemo(
    () => [
      { value: 'ALL', label: 'Tất cả công ty' },
      ...companies.map((c) => ({
        value: String(c.id),
        label: c.tenCongTy,
        badge: c.maCongTy,
      })),
    ],
    [companies]
  );

  const congTyFormOptions = useMemo(
    () =>
      companies.map((c) => ({
        value: String(c.id),
        label: c.tenCongTy,
        badge: c.maCongTy,
      })),
    [companies]
  );

  // Fetch data
  const fetchData = async (overrides?: { congTyId?: string; vaiTro?: string; search?: string }) => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const params = new URLSearchParams();
      const effCongTy = overrides?.congTyId ?? selectedCongTyId;
      const effVaiTro = overrides?.vaiTro ?? selectedVaiTro;
      const effSearch = overrides?.search ?? search;
      if (effCongTy !== 'ALL') params.set('congTyId', effCongTy);
      if (effVaiTro !== 'ALL') params.set('vaiTro', effVaiTro);
      if (effSearch.trim()) params.set('search', effSearch.trim());

      const resAcc = await fetch(`/api/tai-khoan?${params.toString()}`);
      const jsonAcc = await resAcc.json();
      if (jsonAcc.success) {
        const rawList: TaiKhoanRecord[] = jsonAcc.data || [];
        setAccounts(
          currentUser && currentUser.vaiTro !== 'ADMIN'
            ? rawList.filter((a) => a.id === currentUser.id)
            : rawList
        );
      } else {
        setErrorMessage(jsonAcc.error);
      }

      const resCty = await fetch('/api/cong-ty');
      const jsonCty = await resCty.json();
      if (jsonCty.success) {
        setCompanies(jsonCty.data);
      }

      const resBx = await fetch('/api/bai-xe');
      const jsonBx = await resBx.json();
      if (jsonBx.success) {
        setAllParkingLots(jsonBx.data);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Lỗi khi tải dữ liệu tài khoản');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [selectedCongTyId, selectedVaiTro]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchData();
  };

  const handleOpenCreateModal = () => {
    setEditingAccount(null);
    setFormData({
      tenDangNhap: '',
      matKhau: '',
      hoTen: '',
      email: '',
      soDienThoai: '',
      vaiTro: 'QUAN_LY_CONG_TY',
      congTyId: companies.length > 0 ? String(companies[0].id) : '',
      danhSachBaiXeIds: [],
      ghiChu: '',
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (acc: TaiKhoanRecord) => {
    setEditingAccount(acc);
    setFormData({
      tenDangNhap: acc.tenDangNhap,
      matKhau: '',
      hoTen: acc.hoTen,
      email: acc.email || '',
      soDienThoai: acc.soDienThoai || '',
      vaiTro: acc.vaiTro,
      congTyId: acc.congTyId ? String(acc.congTyId) : '',
      danhSachBaiXeIds: acc.danhSachBaiXeIds || [],
      ghiChu: acc.ghiChu || '',
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleToggleBaiXe = (baiXeId: number) => {
    setFormData((prev) => {
      const exists = prev.danhSachBaiXeIds.includes(baiXeId);
      if (exists) {
        return { ...prev, danhSachBaiXeIds: prev.danhSachBaiXeIds.filter((id) => id !== baiXeId) };
      } else {
        return { ...prev, danhSachBaiXeIds: [...prev.danhSachBaiXeIds, baiXeId] };
      }
    });
  };

  const handleSubmitForm = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setFormError(null);

    if (!formData.hoTen.trim()) {
      setFormError('Vui lòng nhập họ và tên người dùng.');
      return;
    }

    if (!editingAccount) {
      if (!formData.tenDangNhap.trim()) {
        setFormError('Vui lòng nhập tên đăng nhập.');
        return;
      }
      if (!formData.matKhau.trim()) {
        setFormError('Vui lòng nhập mật khẩu khởi tạo.');
        return;
      }
    }

    if (formData.vaiTro !== 'ADMIN' && !formData.congTyId) {
      setFormError('Vui lòng chọn Công ty mà tài khoản này trực thuộc.');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload: any = {
        hoTen: formData.hoTen.trim(),
        email: formData.email.trim() || null,
        soDienThoai: formData.soDienThoai.trim() || null,
        vaiTro: formData.vaiTro,
        congTyId: formData.vaiTro === 'ADMIN' ? null : Number(formData.congTyId),
        danhSachBaiXeIds: formData.danhSachBaiXeIds,
        ghiChu: formData.ghiChu.trim() || null,
      };

      if (!editingAccount) {
        payload.tenDangNhap = formData.tenDangNhap.trim();
        payload.matKhau = formData.matKhau.trim();
        const res = await fetch('/api/tai-khoan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = await res.json();
        if (!json.success) throw new Error(json.error);
        showToast({
          title: 'Tạo tài khoản thành công',
          message: `Đã thêm tài khoản "${payload.tenDangNhap}" (${payload.hoTen}).`,
          variant: 'success',
        });
      } else {
        payload.id = editingAccount.id;
        if (formData.matKhau.trim()) {
          payload.matKhau = formData.matKhau.trim();
        }
        const res = await fetch('/api/tai-khoan', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = await res.json();
        if (!json.success) throw new Error(json.error);
        showToast({
          title: 'Cập nhật tài khoản thành công',
          message: `Đã lưu thông tin tài khoản "${editingAccount.tenDangNhap}".`,
          variant: 'success',
        });
      }

      setIsModalOpen(false);
      setViewingAccount(null);
      fetchData();
    } catch (err: any) {
      setFormError(err.message || 'Lỗi khi lưu tài khoản');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Toggle Lock/Unlock account
  const handleToggleLock = async (acc: TaiKhoanRecord) => {
    const newStatus = acc.trangThai === 'ACTIVE' ? 'LOCKED' : 'ACTIVE';
    const actionText = newStatus === 'LOCKED' ? 'khóa' : 'mở khóa';
    const ok = await confirm({
      title: newStatus === 'LOCKED' ? 'Xác nhận khóa tài khoản' : 'Xác nhận mở khóa tài khoản',
      message: `Bạn có chắc chắn muốn ${actionText} tài khoản "${acc.tenDangNhap}" (${acc.hoTen})?`,
      confirmText: newStatus === 'LOCKED' ? 'Đồng ý khóa' : 'Đồng ý mở khóa',
      variant: newStatus === 'LOCKED' ? 'warning' : 'success',
    });
    if (!ok) return;

    try {
      const res = await fetch('/api/tai-khoan', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: acc.id, trangThai: newStatus }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      showToast({
        title: 'Đã cập nhật trạng thái',
        message: `Tài khoản "${acc.tenDangNhap}" đã được ${actionText}.`,
        variant: 'success',
      });
      setViewingAccount(null);
      fetchData();
    } catch (err: any) {
      await showAlert({
        title: 'Lỗi cập nhật trạng thái',
        message: err.message || 'Không thể cập nhật trạng thái tài khoản.',
        variant: 'danger',
      });
    }
  };

  // Delete account
  const handleDeleteAccount = async (acc: TaiKhoanRecord) => {
    const ok = await confirm({
      title: 'Xác nhận xóa tài khoản',
      message: `Bạn có chắc chắn muốn xóa vĩnh viễn tài khoản "${acc.tenDangNhap}" (${acc.hoTen})?`,
      description: 'Hành động này không thể hoàn tác.',
      confirmText: 'Đồng ý xóa',
      variant: 'danger',
    });
    if (!ok) return;

    try {
      const res = await fetch(`/api/tai-khoan?id=${acc.id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      showToast({
        title: 'Đã xóa tài khoản',
        message: `Đã xóa tài khoản "${acc.tenDangNhap}".`,
        variant: 'success',
      });
      setViewingAccount(null);
      fetchData();
    } catch (err: any) {
      await showAlert({
        title: 'Lỗi xóa tài khoản',
        message: err.message || 'Không thể xóa tài khoản.',
        variant: 'danger',
      });
    }
  };

  // Reset password
  const handleResetPassword = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!resetPassModalAccount || !newPassword.trim()) return;

    try {
      const res = await fetch('/api/tai-khoan', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: resetPassModalAccount.id, matKhau: newPassword.trim() }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      showToast({
        title: 'Đổi mật khẩu thành công',
        message: `Đã đặt lại mật khẩu cho tài khoản "${resetPassModalAccount.tenDangNhap}".`,
        variant: 'success',
      });
      setResetPassModalAccount(null);
      setNewPassword('');
    } catch (err: any) {
      await showAlert({
        title: 'Lỗi đổi mật khẩu',
        message: err.message || 'Không thể đổi mật khẩu.',
        variant: 'danger',
      });
    }
  };

  const availableParkingLots = allParkingLots.filter(
    (bx) => formData.congTyId && bx.congTyId === Number(formData.congTyId)
  );

  const totalAdmin = accounts.filter((a) => a.vaiTro === 'ADMIN').length;
  const totalQuanLy = accounts.filter((a) => a.vaiTro === 'QUAN_LY_CONG_TY').length;
  const totalNhanVien = accounts.filter((a) => a.vaiTro === 'NHAN_VIEN_BAI_XE').length;

  return (
    <div className="flex flex-col flex-1 h-full min-h-0 bg-white rounded-lg border border-[#E2E8F0] shadow-2xs overflow-hidden select-text">
      {/* 1. Header & Stats Toolbar */}
      <div className="flex-none p-3 sm:p-4 border-b border-[#E2E8F0] bg-[#F8FAFC] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-[#8BC34A] text-[#0F1F0E] font-bold">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-[18px] font-bold text-[#0F172A]">
                  Quản Lý Tài Khoản Theo Công Ty
                </h2>
              </div>
              <p className="text-xs text-[#64748B] mt-0.5">
                Nhấp đúp (Double-click) vào dòng bất kỳ để xem chi tiết & thực hiện các thao tác nghiệp vụ
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center bg-[#E2E8F0]/70 p-0.5 rounded-md border border-[#CBD5E1]">
              <button
                type="button"
                onClick={() => setSubTab('users')}
                className={`flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  subTab === 'users'
                    ? 'bg-white text-[#0F172A] shadow-2xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <Users size={14} />
                <span>Người Dùng ({accounts.length})</span>
              </button>
              {!isCardManagerOnly && (
                <>
                  <button
                    type="button"
                    onClick={() => setSubTab('skysoft')}
                    className={`flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      subTab === 'skysoft'
                        ? 'bg-white text-[#0369A1] shadow-2xs'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    <Navigation size={14} className="text-[#0288D1]" />
                    <span>Cấu Hình Skysoft GPS</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubTab('dieuhanh_taxi')}
                    className={`flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      subTab === 'dieuhanh_taxi'
                        ? 'bg-white text-[#2E7D32] shadow-2xs'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    <Smartphone size={14} className="text-[#16A34A]" />
                    <span>Tài Khoản Ali (Lộ Trình App)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubTab('xanh_sm')}
                    className={`flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      subTab === 'xanh_sm'
                        ? 'bg-white text-[#0E7490] shadow-2xs'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    <Zap size={14} className="text-[#0891B2]" />
                    <span>Tài Khoản Xanh SM (Lộ Trình GSM)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubTab('google_sheet')}
                    className={`flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      subTab === 'google_sheet'
                        ? 'bg-white text-[#15803D] shadow-2xs'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    <FileSpreadsheet size={14} className="text-[#16A34A]" />
                    <span>Cấu Hình File Google Sheet</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {subTab === 'skysoft' ? (
        <CauHinhSkysoftPanel />
      ) : subTab === 'dieuhanh_taxi' ? (
        <CauHinhDieuHanhTaxiPanel />
      ) : subTab === 'xanh_sm' ? (
        <CauHinhXanhSmPanel />
      ) : subTab === 'google_sheet' ? (
        <CauHinhGoogleSheetPanel />
      ) : (
        <div className="flex-1 flex flex-col min-h-0 bg-white overflow-hidden p-4 sm:p-5 space-y-4">
          {/* Banner / Guide (Skysoft Style) */}
          <div className="p-4 rounded-lg bg-[#E0F2FE]/70 border border-[#BAE6FD] flex flex-wrap items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-lg bg-white border border-[#BAE6FD] flex items-center justify-center text-[#0369A1] shrink-0">
                <Users size={20} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm sm:text-base font-bold text-[#0F172A]">
                    Cấu Hình Tài Khoản Người Dùng Hệ Thống
                  </h3>
                  <StatusBadge tier="ev" label="Phân quyền đơn vị" size="xs" />
                </div>
                <p className="text-xs text-[#475569] mt-0.5">
                  Thiết lập tài khoản đăng nhập hệ thống đối soát cho từng công ty thành viên và phân quyền quản lý bãi xe.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && companies.length > 1 && (
                <div className="w-[210px]">
                  <SearchableSelect
                    options={congTyFilterOptions}
                    value={selectedCongTyId}
                    onChange={(val) => setSelectedCongTyId(val || 'ALL')}
                    placeholder="Tất cả công ty"
                    size="md"
                  />
                </div>
              )}
              {isAdmin && (
                <Button
                  variant="primary"
                  size="md"
                  onClick={handleOpenCreateModal}
                  leftIcon={<UserPlus size={14} />}
                >
                  Tạo Tài Khoản Mới
                </Button>
              )}
              <Button
                variant="secondary"
                size="md"
                onClick={() => fetchData()}
                disabled={isLoading}
                leftIcon={<RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />}
              >
                Làm mới
              </Button>
            </div>
          </div>

          {errorMessage && (
            <AlertBanner variant="danger" title="Lỗi tải danh sách tài khoản">
              {errorMessage}
            </AlertBanner>
          )}

          {/* Main Table (Skysoft Style) */}
          <div className="flex-1 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden flex flex-col min-h-0">
            <div className="overflow-y-auto flex-1">
              {isLoading ? (
                <div className="py-16 text-center text-[#64748B] space-y-2">
                  <Loader2 size={26} className="animate-spin mx-auto text-[#2E7D32]" />
                  <p className="text-xs">Đang tải danh sách tài khoản người dùng các công ty...</p>
                </div>
              ) : accounts.length === 0 ? (
                <div className="py-16 text-center text-[#64748B] text-xs">
                  Chưa có tài khoản người dùng nào được tìm thấy.
                </div>
              ) : (
                <table className="w-full text-left text-[13px] border-collapse">
                  <thead className="sticky top-0 bg-[#F8FAFC] text-[#475569] font-semibold border-b border-[#E2E8F0] uppercase text-[11px] tracking-wider z-10">
                    <tr>
                      <th className="py-3 px-4 w-12 text-center">STT</th>
                      <th className="py-3 px-4 w-72">Công Ty / Đơn Vị</th>
                      <th className="py-3 px-4 w-60">Tài Khoản Người Dùng</th>
                      <th className="py-3 px-4 w-60">Mật Khẩu</th>
                      <th className="py-3 px-4">Ghi Chú</th>
                      <th className="py-3 px-4 text-center w-56">Thao Tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {accounts.map((acc, idx) => {
                      const isShowPass = showPasswordMap[acc.id] || false;
                      const isSaving = savingId === acc.id;
                      const isSaved = saveSuccessMap[acc.id];

                      return (
                        <tr
                          key={acc.id}
                          onDoubleClick={() => setViewingAccount(acc)}
                          className="hover:bg-[#F1F8E9]/50 transition-colors"
                        >
                          <td className="py-3 px-4 text-center font-mono text-[#64748B] font-bold">
                            {idx + 1}
                          </td>

                          <td className="py-3 px-4">
                            <div className="flex items-start gap-2.5">
                              <div className="p-1.5 rounded-md bg-[#E0F2FE] text-[#0369A1] shrink-0 mt-0.5 border border-[#BAE6FD]">
                                <Building2 size={16} />
                              </div>
                              <div>
                                <div className="font-bold text-[#0F172A] text-xs">
                                  {acc.tenCongTy || 'Toàn hệ thống Nam Thắng Group'}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                  <span className="nt-plate-badge">
                                    {acc.maCongTy || 'ADMIN'}
                                  </span>
                                  <span className="text-[11px] font-semibold text-[#475569]">
                                    • {acc.hoTen}
                                  </span>
                                  {acc.vaiTro === 'NHAN_VIEN_QUAN_LY_THE' && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                      Nhân viên Quản lý thẻ
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-4">
                            <input
                              type="text"
                              value={acc.tenDangNhap}
                              onChange={(e) =>
                                handleInlineFieldChange(acc.id, 'tenDangNhap', e.target.value)
                              }
                              placeholder="Ví dụ: checker_rg"
                              className="nt-input font-mono text-xs"
                            />
                          </td>

                          <td className="py-3 px-4">
                            <div className="relative">
                              <input
                                type={isShowPass ? 'text' : 'password'}
                                value={acc.matKhau || ''}
                                onChange={(e) =>
                                  handleInlineFieldChange(acc.id, 'matKhau', e.target.value)
                                }
                                placeholder="Nhập mật khẩu"
                                className="nt-input pr-8 font-mono text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => toggleShowPassword(acc.id)}
                                aria-label={isShowPass ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                                title={isShowPass ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A] cursor-pointer p-0.5"
                              >
                                {isShowPass ? <EyeOff size={14} /> : <Eye size={14} />}
                              </button>
                            </div>
                          </td>

                          <td className="py-3 px-4">
                            <input
                              type="text"
                              value={acc.ghiChu || ''}
                              onChange={(e) =>
                                handleInlineFieldChange(acc.id, 'ghiChu', e.target.value)
                              }
                              placeholder="Ghi chú thêm..."
                              className="nt-input text-xs"
                            />
                          </td>

                          <td className="py-3 px-4 text-center">
                            <div className="flex items-center justify-center gap-2">
                              <Button
                                variant="ev"
                                size="sm"
                                leftIcon={<Edit size={12} />}
                                onClick={() => setViewingAccount(acc)}
                              >
                                Chi tiết
                              </Button>

                              <Button
                                variant="primary"
                                size="sm"
                                isLoading={isSaving}
                                leftIcon={isSaved ? <Check size={12} /> : <Save size={12} />}
                                onClick={() => handleInlineSave(acc)}
                              >
                                {isSaved ? 'Đã lưu' : 'Lưu'}
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* 3. Modal View Detail (Double-Click Progressive Disclosure - Action Buttons in Sticky Footer) */}
          {viewingAccount && (
            <ModalShell
              open={Boolean(viewingAccount)}
              onClose={() => setViewingAccount(null)}
              variant="brand"
              size="md"
              icon={Users}
              title={`Chi Tiết Tài Khoản: ${viewingAccount.hoTen}`}
              subtitle={`Mã định danh #${viewingAccount.id} • Tên đăng nhập: ${viewingAccount.tenDangNhap}`}
              headerBadges={
                <>
                  <StatusBadge
                    tier={viewingAccount.trangThai === 'ACTIVE' ? 'success' : 'danger'}
                    label={viewingAccount.trangThai === 'ACTIVE' ? 'Đang hoạt động' : 'Đã khóa'}
                    showDot
                    size="xs"
                  />
                  <StatusBadge
                    tier={
                      viewingAccount.vaiTro === 'ADMIN'
                        ? 'ev'
                        : viewingAccount.vaiTro === 'QUAN_LY_CONG_TY'
                        ? 'success'
                        : viewingAccount.vaiTro === 'NHAN_VIEN_QUAN_LY_THE'
                        ? 'warning'
                        : 'neutral'
                    }
                    label={
                      viewingAccount.vaiTro === 'ADMIN'
                        ? 'Quản trị hệ thống'
                        : viewingAccount.vaiTro === 'QUAN_LY_CONG_TY'
                        ? 'Quản lý Công ty'
                        : viewingAccount.vaiTro === 'NHAN_VIEN_QUAN_LY_THE'
                        ? 'Nhân viên Quản lý thẻ'
                        : 'Nhân viên Bãi xe'
                    }
                    size="xs"
                  />
                </>
              }
              footer={
                <>
                  {isAdmin &&
                    !(
                      viewingAccount.id === 1 ||
                      viewingAccount.id === 2 ||
                      viewingAccount.vaiTro === 'ADMIN'
                    ) && (
                      <>
                        <Button
                          variant="danger"
                          size="md"
                          leftIcon={<Trash2 size={14} />}
                          onClick={() => handleDeleteAccount(viewingAccount)}
                        >
                          Xóa tài khoản
                        </Button>
                        <Button
                          variant={viewingAccount.trangThai === 'ACTIVE' ? 'warning-solid' : 'ev'}
                          size="md"
                          leftIcon={
                            viewingAccount.trangThai === 'ACTIVE' ? (
                              <Lock size={14} />
                            ) : (
                              <Unlock size={14} />
                            )
                          }
                          onClick={() => handleToggleLock(viewingAccount)}
                        >
                          {viewingAccount.trangThai === 'ACTIVE' ? 'Khóa tài khoản' : 'Mở khóa'}
                        </Button>
                      </>
                    )}
                  <Button
                    variant="secondary"
                    size="md"
                    leftIcon={<Key size={14} />}
                    onClick={() => {
                      setResetPassModalAccount(viewingAccount);
                      setNewPassword('');
                    }}
                  >
                    Đổi mật khẩu
                  </Button>
                  <Button
                    variant="primary"
                    size="md"
                    leftIcon={<Edit size={14} />}
                    onClick={() => {
                      const target = viewingAccount;
                      setViewingAccount(null);
                      handleOpenEditModal(target);
                    }}
                  >
                    Chỉnh sửa
                  </Button>
                  <Button variant="secondary" size="md" onClick={() => setViewingAccount(null)}>
                    Đóng
                  </Button>
                </>
              }
            >
              <div className="grid grid-cols-2 gap-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-4 text-xs">
                <div>
                  <span className="text-[#64748B] block mb-0.5">Tên đăng nhập:</span>
                  <span className="nt-plate-badge">{viewingAccount.tenDangNhap}</span>
                </div>
                <div>
                  <span className="text-[#64748B] block mb-0.5">Họ và tên:</span>
                  <span className="font-bold text-[#0F172A] text-sm">{viewingAccount.hoTen}</span>
                </div>
                <div>
                  <span className="text-[#64748B] block mb-0.5">Số điện thoại:</span>
                  <span className="font-mono font-semibold text-[#0F172A]">
                    {viewingAccount.soDienThoai || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[#64748B] block mb-0.5">Địa chỉ Email:</span>
                  <span className="font-medium text-[#0F172A]">{viewingAccount.email || '—'}</span>
                </div>
                <div className="col-span-2">
                  <span className="text-[#64748B] block mb-0.5">Công ty trực thuộc:</span>
                  <span className="font-bold text-[#2E7D32]">
                    {viewingAccount.tenCongTy
                      ? `${viewingAccount.tenCongTy} (${viewingAccount.maCongTy})`
                      : 'Toàn hệ thống Tập đoàn Nam Thắng'}
                  </span>
                </div>
                {viewingAccount.ghiChu && (
                  <div className="col-span-2">
                    <span className="text-[#64748B] block mb-0.5">Ghi chú:</span>
                    <span className="text-[#475569] italic">{viewingAccount.ghiChu}</span>
                  </div>
                )}
              </div>
            </ModalShell>
          )}

          {/* 4. Modal Tạo / Sửa Tài Khoản (ModalShell) */}
          {isModalOpen && (
            <ModalShell
              open={isModalOpen}
              onClose={() => setIsModalOpen(false)}
              variant="brand"
              size="md"
              icon={UserPlus}
              title={
                editingAccount
                  ? `Chỉnh Sửa Tài Khoản: ${editingAccount.tenDangNhap}`
                  : 'Tạo Tài Khoản Mới Theo Công Ty'
              }
              subtitle="Phân quyền truy cập dữ liệu đối soát ca xe theo từng đơn vị thành viên"
              footer={
                <>
                  <Button
                    variant="secondary"
                    onClick={() => setIsModalOpen(false)}
                    disabled={isSubmitting}
                  >
                    Hủy bỏ
                  </Button>
                  <Button
                    variant="primary"
                    isLoading={isSubmitting}
                    onClick={() => handleSubmitForm()}
                  >
                    {editingAccount ? 'Cập Nhật Tài Khoản' : 'Tạo Tài Khoản'}
                  </Button>
                </>
              }
            >
              <form onSubmit={handleSubmitForm} className="space-y-3.5 text-xs">
                {formError && (
                  <AlertBanner variant="danger" title="Vui lòng kiểm tra thông tin">
                    {formError}
                  </AlertBanner>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                      Tên đăng nhập <span className="text-[#DC2626]">*</span>
                    </label>
                    <input
                      type="text"
                      disabled={Boolean(editingAccount)}
                      value={formData.tenDangNhap}
                      onChange={(e) => setFormData({ ...formData, tenDangNhap: e.target.value })}
                      placeholder="Ví dụ: ql_vinhlong"
                      className="nt-input font-mono disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                      {editingAccount
                        ? 'Mật khẩu mới (để trống nếu giữ nguyên)'
                        : 'Mật khẩu khởi tạo *'}
                    </label>
                    <input
                      type="password"
                      value={formData.matKhau}
                      onChange={(e) => setFormData({ ...formData, matKhau: e.target.value })}
                      placeholder={editingAccount ? '••••••••' : 'Nhập mật khẩu'}
                      className="nt-input"
                      required={!editingAccount}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                    Họ và tên người dùng <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    type="text"
                    value={formData.hoTen}
                    onChange={(e) => setFormData({ ...formData, hoTen: e.target.value })}
                    placeholder="Ví dụ: Nguyễn Văn An"
                    className="nt-input"
                    required
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                      Số điện thoại
                    </label>
                    <input
                      type="text"
                      value={formData.soDienThoai}
                      onChange={(e) => setFormData({ ...formData, soDienThoai: e.target.value })}
                      placeholder="0912345678"
                      className="nt-input font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#0F172A] mb-1">Email</label>
                    <input
                      type="email"
                      value={formData.email}
                      onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                      placeholder="user@namthang.vn"
                      className="nt-input"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                      Vai trò hệ thống <span className="text-[#DC2626]">*</span>
                    </label>
                    <SearchableSelect
                      options={VAI_TRO_FORM_OPTIONS}
                      value={formData.vaiTro}
                      disabled={!isAdmin}
                      onChange={(val) =>
                        setFormData({ ...formData, vaiTro: (val || 'QUAN_LY_CONG_TY') as VaiTroNguoiDung })
                      }
                      placeholder="Chọn vai trò"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                      Trực thuộc Công ty{' '}
                      {formData.vaiTro !== 'ADMIN' && <span className="text-[#DC2626]">*</span>}
                    </label>
                    <SearchableSelect
                      options={
                        formData.vaiTro === 'ADMIN'
                          ? [{ value: '', label: 'Toàn hệ thống (Quản trị viên)' }]
                          : congTyFormOptions
                      }
                      value={formData.vaiTro === 'ADMIN' ? '' : String(formData.congTyId || '')}
                      disabled={!isAdmin || formData.vaiTro === 'ADMIN'}
                      onChange={(val) =>
                        setFormData({
                          ...formData,
                          congTyId: val,
                          danhSachBaiXeIds: [],
                        })
                      }
                      placeholder="Chọn công ty thành viên"
                    />
                  </div>
                </div>

                {formData.vaiTro !== 'ADMIN' && formData.congTyId && (
                  <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[#0F172A]">
                        Phân quyền quản lý bãi xe (trực thuộc công ty đã chọn):
                      </span>
                      <span className="text-[11px] font-mono text-[#64748B]">
                        {formData.danhSachBaiXeIds.length === 0
                          ? 'Mặc định: Toàn bộ bãi xe'
                          : `Đã chọn: ${formData.danhSachBaiXeIds.length} bãi`}
                      </span>
                    </div>

                    {availableParkingLots.length === 0 ? (
                      <p className="text-[#64748B] italic text-[11px]">
                        Công ty này hiện chưa có bãi xe nào. Bạn có thể thêm bãi xe tại mục
                        &quot;Công ty & Bãi xe&quot;.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto pr-1">
                        {availableParkingLots.map((bx) => {
                          const isChecked = formData.danhSachBaiXeIds.includes(bx.id);
                          return (
                            <label
                              key={bx.id}
                              className={`flex items-center gap-2 p-2 rounded-md border text-xs cursor-pointer transition-colors ${
                                isChecked
                                  ? 'bg-[#F1F8E9] border-[#8BC34A] text-[#0F1F0E] font-semibold'
                                  : 'bg-white border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC]'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => handleToggleBaiXe(bx.id)}
                                className="w-4 h-4 accent-[#8BC34A] rounded border-[#CBD5E1]"
                              />
                              <div className="min-w-0 flex-1 truncate">
                                <span className="block truncate">{bx.tenBaiXe}</span>
                                <span className="text-[10px] font-mono text-[#64748B] block font-normal">
                                  {bx.maBaiXe} ({bx.khuVuc || ''})
                                </span>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] mb-1">Ghi chú</label>
                  <input
                    type="text"
                    value={formData.ghiChu}
                    onChange={(e) => setFormData({ ...formData, ghiChu: e.target.value })}
                    placeholder="Ghi chú phân quyền hoặc ghi chú nội bộ"
                    className="nt-input"
                  />
                </div>
              </form>
            </ModalShell>
          )}

          {/* 5. Modal Đổi Mật Khẩu Nhanh (ModalShell) */}
          {resetPassModalAccount && (
            <ModalShell
              open={Boolean(resetPassModalAccount)}
              onClose={() => setResetPassModalAccount(null)}
              variant="warning"
              size="sm"
              icon={Key}
              title="Đặt Lại Mật Khẩu"
              subtitle={`Tài khoản: ${resetPassModalAccount.tenDangNhap} (${resetPassModalAccount.hoTen})`}
              footer={
                <>
                  <Button variant="secondary" onClick={() => setResetPassModalAccount(null)}>
                    Hủy bỏ
                  </Button>
                  <Button variant="primary" onClick={() => handleResetPassword()}>
                    Xác Nhận Đổi
                  </Button>
                </>
              }
            >
              <form onSubmit={handleResetPassword} className="space-y-3 text-xs">
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                    Mật khẩu mới <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    type="password"
                    autoFocus
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Nhập mật khẩu mới..."
                    className="nt-input"
                    required
                  />
                </div>
              </form>
            </ModalShell>
          )}
        </div>
      )}
    </div>
  );
}
