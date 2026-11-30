'use client';

import React, { useState, useEffect } from 'react';
import {
  Building2,
  Plus,
  Search,
  Warehouse,
  MapPin,
  Phone,
  UserCheck,
  Edit,
  Trash2,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { CongTyRecord, BaiXeRecord } from '@/types/quanly';
import { ModalShell } from '@/components/ui/ModalShell';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { formatNumericInputVN, parseNumericInputVN } from '@/lib/dateTimeUtils';

export default function QuanLyCongTy() {
  const { confirm, showAlert, showToast } = useConfirm();
  const [companies, setCompanies] = useState<CongTyRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [expandedCompanies, setExpandedCompanies] = useState<number[]>([]);

  // Modal Company state
  const [isCompanyModalOpen, setIsCompanyModalOpen] = useState(false);
  const [editingCompany, setEditingCompany] = useState<CongTyRecord | null>(null);
  const [companyForm, setCompanyForm] = useState({
    maCongTy: '',
    tenCongTy: '',
    diaChi: '',
    soDienThoai: '',
    email: '',
    nguoiDaiDien: '',
    chucVuNguoiDaiDien: '',
    bankId: '',
    area: '',
    trangThai: 'ACTIVE',
  });
  const [companyFormError, setCompanyFormError] = useState<string | null>(null);

  // Modal Parking Lot state
  const [isBaiXeModalOpen, setIsBaiXeModalOpen] = useState(false);
  const [targetCompany, setTargetCompany] = useState<CongTyRecord | null>(null);
  const [editingBaiXe, setEditingBaiXe] = useState<BaiXeRecord | null>(null);
  const [baiXeForm, setBaiXeForm] = useState({
    maBaiXe: '',
    tenBaiXe: '',
    diaChi: '',
    khuVuc: '',
    sucChua: 50,
    nguoiQuanLy: '',
    soDienThoai: '',
    ghiChu: '',
  });
  const [baiXeFormError, setBaiXeFormError] = useState<string | null>(null);

  const fetchCompanies = async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/cong-ty?search=${encodeURIComponent(search.trim())}`);
      const json = await res.json();
      if (json.success) {
        setCompanies(json.data);
        setExpandedCompanies(json.data.map((c: CongTyRecord) => c.id));
      }
    } catch (err: any) {
      console.error('Lỗi tải danh sách công ty:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchCompanies();
  }, []);

  const handleToggleExpand = (id: number) => {
    setExpandedCompanies((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  // Company Form Handlers
  const handleOpenCreateCompany = () => {
    setEditingCompany(null);
    setCompanyForm({
      maCongTy: '',
      tenCongTy: '',
      diaChi: '',
      soDienThoai: '',
      email: '',
      nguoiDaiDien: '',
      chucVuNguoiDaiDien: '',
      bankId: '',
      area: '',
      trangThai: 'ACTIVE',
    });
    setCompanyFormError(null);
    setIsCompanyModalOpen(true);
  };

  const handleOpenEditCompany = (c: CongTyRecord) => {
    setEditingCompany(c);
    setCompanyForm({
      maCongTy: c.maCongTy,
      tenCongTy: c.tenCongTy,
      diaChi: c.diaChi || '',
      soDienThoai: c.soDienThoai || '',
      email: c.email || '',
      nguoiDaiDien: c.nguoiDaiDien || '',
      chucVuNguoiDaiDien: c.chucVuNguoiDaiDien || '',
      bankId: c.bankId || '',
      area: c.area || '',
      trangThai: c.trangThai || 'ACTIVE',
    });
    setCompanyFormError(null);
    setIsCompanyModalOpen(true);
  };

  const handleSubmitCompany = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setCompanyFormError(null);

    if (!companyForm.tenCongTy.trim()) {
      setCompanyFormError('Vui lòng nhập tên công ty.');
      return;
    }
    if (!editingCompany && !companyForm.maCongTy.trim()) {
      setCompanyFormError('Vui lòng nhập mã công ty.');
      return;
    }

    try {
      const url = '/api/cong-ty';
      const method = editingCompany ? 'PUT' : 'POST';
      const payload: any = {
        ...companyForm,
        id: editingCompany?.id,
      };

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (!json.success) throw new Error(json.error);

      showToast({
        title: editingCompany ? 'Cập nhật công ty thành công' : 'Thêm công ty thành công',
        message: `Đã lưu thông tin công ty "${companyForm.tenCongTy}".`,
        variant: 'success',
      });
      setIsCompanyModalOpen(false);
      fetchCompanies();
    } catch (err: any) {
      setCompanyFormError(err.message || 'Lỗi khi lưu công ty');
    }
  };

  // Parking Lot Form Handlers
  const handleOpenCreateBaiXe = (c: CongTyRecord) => {
    setTargetCompany(c);
    setEditingBaiXe(null);
    setBaiXeForm({
      maBaiXe: `BX_${c.maCongTy}_`,
      tenBaiXe: '',
      diaChi: c.diaChi || '',
      khuVuc: c.tenCongTy
        .replace(/CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG /i, '')
        .replace(/CÔNG TY CỔ PHẦN NAM THẮNG /i, '')
        .replace(/CÔNG TY CỔ PHẦN BẢO GIA /i, '')
        .replace(/CÔNG TY TNHH NAM THẮNG /i, '')
        .replace(/CHI NHÁNH NAM THẮNG /i, ''),
      sucChua: 50,
      nguoiQuanLy: '',
      soDienThoai: '',
      ghiChu: '',
    });
    setBaiXeFormError(null);
    setIsBaiXeModalOpen(true);
  };

  const handleOpenEditBaiXe = (c: CongTyRecord, bx: BaiXeRecord) => {
    setTargetCompany(c);
    setEditingBaiXe(bx);
    setBaiXeForm({
      maBaiXe: bx.maBaiXe,
      tenBaiXe: bx.tenBaiXe,
      diaChi: bx.diaChi || '',
      khuVuc: bx.khuVuc || '',
      sucChua: bx.sucChua || 50,
      nguoiQuanLy: bx.nguoiQuanLy || '',
      soDienThoai: bx.soDienThoai || '',
      ghiChu: bx.ghiChu || '',
    });
    setBaiXeFormError(null);
    setIsBaiXeModalOpen(true);
  };

  const handleSubmitBaiXe = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!targetCompany) return;
    setBaiXeFormError(null);

    if (!baiXeForm.maBaiXe.trim() || !baiXeForm.tenBaiXe.trim()) {
      setBaiXeFormError('Vui lòng nhập mã bãi xe và tên bãi xe.');
      return;
    }

    try {
      const url = '/api/bai-xe';
      const method = editingBaiXe ? 'PUT' : 'POST';
      const payload: any = {
        ...baiXeForm,
        congTyId: targetCompany.id,
        id: editingBaiXe?.id,
      };

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (!json.success) throw new Error(json.error);

      showToast({
        title: editingBaiXe ? 'Cập nhật bãi xe thành công' : 'Thêm bãi xe thành công',
        message: `Đã lưu thông tin bãi xe "${baiXeForm.tenBaiXe}".`,
        variant: 'success',
      });
      setIsBaiXeModalOpen(false);
      fetchCompanies();
    } catch (err: any) {
      setBaiXeFormError(err.message || 'Lỗi khi lưu bãi xe');
    }
  };

  const handleDeleteBaiXe = async (bx: BaiXeRecord) => {
    const ok = await confirm({
      title: 'Xác nhận xóa bãi xe',
      message: `Bạn có chắc chắn muốn xóa bãi xe "${bx.tenBaiXe}" (${bx.maBaiXe})?`,
      confirmText: 'Đồng ý xóa',
      variant: 'danger',
    });
    if (!ok) return;

    try {
      const res = await fetch(`/api/bai-xe?id=${bx.id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      showToast({
        title: 'Đã xóa bãi xe',
        message: `Đã xóa bãi xe "${bx.tenBaiXe}".`,
        variant: 'success',
      });
      fetchCompanies();
    } catch (err: any) {
      await showAlert({
        title: 'Lỗi xóa bãi xe',
        message: err.message || 'Không thể xóa bãi xe.',
        variant: 'danger',
      });
    }
  };

  const totalBaiXeAll = companies.reduce((acc, c) => acc + (c.soLuongBaiXe || 0), 0);

  return (
    <div className="flex flex-col flex-1 h-full min-h-0 bg-white rounded-lg border border-[#E2E8F0] shadow-2xs overflow-hidden select-text">
      {/* 1. Header Toolbar */}
      <div className="flex-none p-3 sm:p-4 border-b border-[#E2E8F0] bg-[#F8FAFC] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-[#8BC34A] text-[#0F1F0E] font-bold">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-[18px] font-bold text-[#0F172A]">
                  Quản Lý Công Ty & Các Bãi Xe Trực Thuộc
                </h2>
                <StatusBadge tier="success" label="checker-namthang" size="xs" />
              </div>
              <p className="text-xs text-[#64748B] mt-0.5">
                Mỗi công ty thành viên quản lý các bãi xe và khu vực vận hành riêng biệt
              </p>
            </div>
          </div>

          <Button
            variant="primary"
            size="md"
            onClick={handleOpenCreateCompany}
            leftIcon={<Plus size={16} />}
          >
            Thêm Công Ty Mới
          </Button>
        </div>

        {/* Search & KPIs */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[#E2E8F0]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              fetchCompanies();
            }}
            className="relative min-w-[220px] max-w-sm flex-1"
          >
            <Search
              size={15}
              className="text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm công ty, mã công ty, địa chỉ..."
              className="nt-input pl-9 pr-14 h-9 text-xs"
            />
            <button
              type="submit"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1 bg-[#8BC34A] hover:bg-[#7CB342] text-[#0F1F0E] text-[11px] font-semibold rounded-md transition-colors cursor-pointer"
            >
              Tìm
            </button>
          </form>

          <div className="flex items-center gap-2 text-xs font-mono">
            <StatusBadge tier="neutral" label={`Tổng: ${companies.length} công ty`} size="sm" />
            <StatusBadge
              tier="success"
              label={`${totalBaiXeAll} bãi xe trực thuộc`}
              showDot
              size="sm"
            />
          </div>
        </div>
      </div>

      {/* 2. Companies & Parking Lots List */}
      <div className="flex-1 min-h-0 overflow-auto p-3 sm:p-4 space-y-3 bg-[#F8FAFC]">
        {isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="bg-white rounded-lg p-4 border border-[#E2E8F0] animate-pulse space-y-3"
              >
                <div className="h-5 bg-slate-200 rounded w-1/3" />
                <div className="h-4 bg-slate-100 rounded w-2/3" />
              </div>
            ))}
          </div>
        ) : companies.length === 0 ? (
          <div className="bg-white rounded-lg p-12 text-center border border-[#E2E8F0] text-[#64748B]">
            <Building2 className="w-10 h-10 text-[#CBD5E1] mx-auto mb-2" />
            <p className="font-bold text-[#0F172A]">Không tìm thấy công ty nào phù hợp</p>
          </div>
        ) : (
          companies.map((c) => {
            const isExpanded = expandedCompanies.includes(c.id);
            const baiXeList = c.danhSachBaiXe || [];

            return (
              <div
                key={c.id}
                className="bg-white rounded-lg border border-[#E2E8F0] shadow-2xs overflow-hidden transition-all duration-150"
              >
                {/* Company Header */}
                <div
                  onClick={() => handleToggleExpand(c.id)}
                  onDoubleClick={() => handleOpenEditCompany(c)}
                  title="Nhấp để thu gọn/mở rộng • Nhấp đúp (Double-click) để sửa thông tin công ty"
                  className="p-3.5 sm:p-4 bg-white hover:bg-[#F1F8E9]/50 cursor-pointer flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      aria-label={isExpanded ? 'Thu gọn danh sách bãi xe' : 'Mở rộng danh sách bãi xe'}
                      className="p-1 text-[#64748B] hover:text-[#0F172A] transition-colors"
                    >
                      {isExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                    </button>

                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="nt-plate-badge">{c.maCongTy}</span>
                        <h3 className="font-bold text-sm sm:text-base text-[#0F172A]">
                          {c.tenCongTy}
                        </h3>
                        <StatusBadge
                          tier="neutral"
                          label={`${baiXeList.length} bãi xe`}
                          size="xs"
                        />
                        {c.bankId && (
                          <StatusBadge
                            tier="warning"
                            label={`Mã NH: ${c.bankId}`}
                            size="xs"
                          />
                        )}
                        {c.area && (
                          <StatusBadge tier="ev" label={`Khu vực: ${c.area}`} size="xs" />
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#64748B] mt-1">
                        {c.diaChi && (
                          <div className="flex items-center gap-1">
                            <MapPin size={12} className="text-[#64748B] shrink-0" />
                            <span className="truncate max-w-[320px]">{c.diaChi}</span>
                          </div>
                        )}
                        {c.soDienThoai && (
                          <div className="flex items-center gap-1 font-mono">
                            <Phone size={12} className="text-[#64748B] shrink-0" />
                            <span>{c.soDienThoai}</span>
                          </div>
                        )}
                        {c.nguoiDaiDien && (
                          <div className="flex items-center gap-1">
                            <UserCheck size={12} className="text-[#16A34A] shrink-0" />
                            <span>Đại diện: {c.nguoiDaiDien}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Actions for Company */}
                  <div
                    className="flex items-center gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Button
                      variant="primary"
                      size="sm"
                      leftIcon={<Plus size={14} />}
                      onClick={() => handleOpenCreateBaiXe(c)}
                    >
                      Thêm Bãi Xe
                    </Button>

                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<Edit size={14} />}
                      onClick={() => handleOpenEditCompany(c)}
                      title="Sửa thông tin công ty"
                    >
                      Sửa
                    </Button>
                  </div>
                </div>

                {/* Sub-list: Parking Lots of this Company (Flat containers per No-Nested-Card Rule) */}
                {isExpanded && (
                  <div className="p-3.5 sm:p-4 bg-[#F8FAFC] space-y-2.5">
                    <div className="flex items-center justify-between text-xs text-[#475569] font-bold">
                      <span className="flex items-center gap-1.5">
                        <Warehouse size={15} className="text-[#2E7D32]" />
                        <span>Danh sách bãi xe thuộc quyền quản lý của {c.tenCongTy}:</span>
                      </span>
                    </div>

                    {baiXeList.length === 0 ? (
                      <div className="p-4 rounded-lg border border-dashed border-[#CBD5E1] bg-white text-center text-xs text-[#64748B]">
                        Chưa có bãi xe nào trực thuộc công ty này.{' '}
                        <button
                          type="button"
                          onClick={() => handleOpenCreateBaiXe(c)}
                          className="font-bold text-[#2E7D32] hover:underline cursor-pointer ml-1"
                        >
                          Thêm bãi xe ngay
                        </button>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {baiXeList.map((bx) => (
                          <div
                            key={bx.id}
                            onDoubleClick={() => handleOpenEditBaiXe(c, bx)}
                            title="Nhấp đúp (Double-click) để sửa thông tin bãi xe"
                            className="bg-white p-3 rounded-lg border border-[#E2E8F0] hover:border-[#8BC34A] transition-colors space-y-2 cursor-pointer"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <span className="nt-plate-badge">{bx.maBaiXe}</span>
                                <h4
                                  className="font-bold text-[#0F172A] text-xs mt-1 truncate"
                                  title={bx.tenBaiXe}
                                >
                                  {bx.tenBaiXe}
                                </h4>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleOpenEditBaiXe(c, bx);
                                  }}
                                  aria-label="Sửa bãi xe"
                                  title="Sửa bãi xe"
                                  className="p-1 text-[#64748B] hover:text-[#0F172A] rounded-md hover:bg-[#F1F5F9] transition-colors cursor-pointer"
                                >
                                  <Edit size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteBaiXe(bx);
                                  }}
                                  aria-label="Xóa bãi xe"
                                  title="Xóa bãi xe"
                                  className="p-1 text-[#64748B] hover:text-[#DC2626] rounded-md hover:bg-[#FEE2E2] transition-colors cursor-pointer"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </div>

                            <div className="space-y-1 text-[11px] text-[#475569]">
                              {bx.diaChi && (
                                <p
                                  className="truncate text-[#64748B] flex items-center gap-1"
                                  title={bx.diaChi}
                                >
                                  <MapPin size={11} className="shrink-0 text-[#64748B]" />
                                  <span className="truncate">{bx.diaChi}</span>
                                </p>
                              )}
                              <div className="flex items-center justify-between text-[#0F172A] font-semibold pt-1.5 border-t border-[#E2E8F0]">
                                <span>Khu vực: {bx.khuVuc || 'Chưa định'}</span>
                                <StatusBadge
                                  tier="success"
                                  label={`Sức chứa: ${bx.sucChua} xe`}
                                  size="xs"
                                />
                              </div>
                              {bx.nguoiQuanLy && (
                                <p className="text-[10px] text-[#64748B] pt-0.5">
                                  Phụ trách: {bx.nguoiQuanLy}{' '}
                                  {bx.soDienThoai ? `(${bx.soDienThoai})` : ''}
                                </p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* 3. Modal Thêm / Sửa Công Ty (ModalShell) */}
      {isCompanyModalOpen && (
        <ModalShell
          open={isCompanyModalOpen}
          onClose={() => setIsCompanyModalOpen(false)}
          variant="brand"
          size="md"
          icon={Building2}
          title={
            editingCompany ? `Sửa Công Ty: ${editingCompany.maCongTy}` : 'Thêm Công Ty Mới'
          }
          subtitle="Cấu hình thông tin pháp nhân và mã đối soát Phiếu Checker"
          footer={
            <>
              <Button variant="secondary" onClick={() => setIsCompanyModalOpen(false)}>
                Hủy bỏ
              </Button>
              <Button variant="primary" onClick={() => handleSubmitCompany()}>
                {editingCompany ? 'Cập Nhật' : 'Thêm Công Ty'}
              </Button>
            </>
          }
        >
          <form onSubmit={handleSubmitCompany} className="space-y-3.5 text-xs">
            {companyFormError && (
              <AlertBanner variant="danger" title="Lỗi thông tin công ty">
                {companyFormError}
              </AlertBanner>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                Mã công ty <span className="text-[#DC2626]">*</span>
              </label>
              <input
                type="text"
                disabled={Boolean(editingCompany)}
                value={companyForm.maCongTy}
                onChange={(e) => setCompanyForm({ ...companyForm, maCongTy: e.target.value })}
                placeholder="Ví dụ: NTVL"
                className="nt-input font-mono disabled:bg-[#F1F5F9]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                Tên công ty <span className="text-[#DC2626]">*</span>
              </label>
              <input
                type="text"
                value={companyForm.tenCongTy}
                onChange={(e) => setCompanyForm({ ...companyForm, tenCongTy: e.target.value })}
                placeholder="Ví dụ: CÔNG TY CỔ PHẦN NAM THẮNG VĨNH LONG"
                className="nt-input"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                Địa chỉ trụ sở
              </label>
              <input
                type="text"
                value={companyForm.diaChi}
                onChange={(e) => setCompanyForm({ ...companyForm, diaChi: e.target.value })}
                placeholder="Địa chỉ công ty"
                className="nt-input"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Số điện thoại
                </label>
                <input
                  type="text"
                  value={companyForm.soDienThoai}
                  onChange={(e) =>
                    setCompanyForm({ ...companyForm, soDienThoai: e.target.value })
                  }
                  placeholder="02703888999"
                  className="nt-input font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Người đại diện
                </label>
                <input
                  type="text"
                  value={companyForm.nguoiDaiDien}
                  onChange={(e) =>
                    setCompanyForm({ ...companyForm, nguoiDaiDien: e.target.value })
                  }
                  placeholder="Trần Bá Thắng"
                  className="nt-input"
                />
              </div>
            </div>

            {/* Khai báo BANK_ID và AREA cho Phiếu Checker (Flat surface per No-Nested-Card Rule) */}
            <div className="grid grid-cols-2 gap-3 p-3.5 bg-[#F8FAFC] rounded-lg border border-[#E2E8F0]">
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Mã ngân hàng (Phiếu Checker)
                </label>
                <input
                  type="text"
                  value={companyForm.bankId}
                  onChange={(e) =>
                    setCompanyForm({ ...companyForm, bankId: e.target.value.toUpperCase() })
                  }
                  placeholder="VD: AX1002"
                  className="nt-input font-mono font-bold uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Mã khu vực (Phiếu Checker)
                </label>
                <input
                  type="text"
                  value={companyForm.area}
                  onChange={(e) =>
                    setCompanyForm({ ...companyForm, area: e.target.value.toUpperCase() })
                  }
                  placeholder="VD: RACHGIA"
                  className="nt-input font-mono font-bold uppercase"
                />
              </div>
            </div>
          </form>
        </ModalShell>
      )}

      {/* 4. Modal Thêm / Sửa Bãi Xe (ModalShell) */}
      {isBaiXeModalOpen && targetCompany && (
        <ModalShell
          open={isBaiXeModalOpen}
          onClose={() => setIsBaiXeModalOpen(false)}
          variant="brand"
          size="md"
          icon={Warehouse}
          title={editingBaiXe ? `Sửa Bãi Xe: ${editingBaiXe.tenBaiXe}` : 'Thêm Bãi Xe Mới'}
          subtitle={`Trực thuộc: ${targetCompany.tenCongTy}`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setIsBaiXeModalOpen(false)}>
                Hủy bỏ
              </Button>
              <Button variant="primary" onClick={() => handleSubmitBaiXe()}>
                {editingBaiXe ? 'Cập Nhật' : 'Thêm Bãi Xe'}
              </Button>
            </>
          }
        >
          <form onSubmit={handleSubmitBaiXe} className="space-y-3.5 text-xs">
            {baiXeFormError && (
              <AlertBanner variant="danger" title="Lỗi thông tin bãi xe">
                {baiXeFormError}
              </AlertBanner>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Mã bãi xe <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  type="text"
                  disabled={Boolean(editingBaiXe)}
                  value={baiXeForm.maBaiXe}
                  onChange={(e) => setBaiXeForm({ ...baiXeForm, maBaiXe: e.target.value })}
                  placeholder="BX_VL_01"
                  className="nt-input font-mono disabled:bg-[#F1F5F9]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Sức chứa (xe)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatNumericInputVN(baiXeForm.sucChua)}
                  onChange={(e) =>
                    setBaiXeForm({
                      ...baiXeForm,
                      sucChua: parseInt(parseNumericInputVN(e.target.value), 10) || 0,
                    })
                  }
                  className="nt-input font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                Tên bãi xe <span className="text-[#DC2626]">*</span>
              </label>
              <input
                type="text"
                value={baiXeForm.tenBaiXe}
                onChange={(e) => setBaiXeForm({ ...baiXeForm, tenBaiXe: e.target.value })}
                placeholder="Bãi xe Trung tâm Vĩnh Long"
                className="nt-input"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">Khu vực</label>
                <input
                  type="text"
                  value={baiXeForm.khuVuc}
                  onChange={(e) => setBaiXeForm({ ...baiXeForm, khuVuc: e.target.value })}
                  placeholder="Vĩnh Long"
                  className="nt-input"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Người quản lý
                </label>
                <input
                  type="text"
                  value={baiXeForm.nguoiQuanLy}
                  onChange={(e) => setBaiXeForm({ ...baiXeForm, nguoiQuanLy: e.target.value })}
                  placeholder="Họ tên người phụ trách"
                  className="nt-input"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                Địa chỉ bãi xe
              </label>
              <input
                type="text"
                value={baiXeForm.diaChi}
                onChange={(e) => setBaiXeForm({ ...baiXeForm, diaChi: e.target.value })}
                placeholder="Địa chỉ cụ thể của bãi xe"
                className="nt-input"
              />
            </div>
          </form>
        </ModalShell>
      )}
    </div>
  );
}
