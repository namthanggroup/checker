'use client';

import React, { useState, useEffect } from 'react';
import {
  Smartphone,
  Building2,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Save,
  ExternalLink,
  Navigation,
  RefreshCw,
  Check,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { useConfirm } from '@/components/ui/ConfirmDialog';

interface DieuHanhTaxiConfigItem {
  id?: number;
  congTyId: number;
  maCongTy: string;
  tenCongTy: string;
  baseUrl: string;
  tenDangNhap: string;
  matKhau: string;
  ghiChu?: string | null;
  trangThai?: string;
  ngayCapNhat?: string;
}

export default function CauHinhDieuHanhTaxiPanel() {
  const { showAlert, showToast } = useConfirm();
  const [configs, setConfigs] = useState<DieuHanhTaxiConfigItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showPasswordMap, setShowPasswordMap] = useState<Record<number, boolean>>({});
  const [testingId, setTestingId] = useState<number | null>(null);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [testResultMap, setTestResultMap] = useState<
    Record<number, { success: boolean; message: string }>
  >({});
  const [saveSuccessMap, setSaveSuccessMap] = useState<Record<number, boolean>>({});

  const fetchConfigs = async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/dieu-hanh-taxi/config');
      const json = await res.json();
      if (json.success) {
        setConfigs(json.data || []);
      } else {
        setErrorMessage(json.error || 'Lỗi khi tải cấu hình tài khoản điều hành taxi');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Lỗi kết nối máy chủ');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchConfigs();
  }, []);

  const handleFieldChange = (
    congTyId: number,
    field: 'baseUrl' | 'tenDangNhap' | 'matKhau' | 'ghiChu',
    value: string
  ) => {
    setConfigs((prev) =>
      prev.map((c) => (c.congTyId === congTyId ? { ...c, [field]: value } : c))
    );
  };

  const toggleShowPassword = (congTyId: number) => {
    setShowPasswordMap((prev) => ({ ...prev, [congTyId]: !prev[congTyId] }));
  };

  const handleTestConnection = async (item: DieuHanhTaxiConfigItem) => {
    setTestingId(item.congTyId);
    setTestResultMap((prev) => {
      const copy = { ...prev };
      delete copy[item.congTyId];
      return copy;
    });

    try {
      const res = await fetch('/api/dieu-hanh-taxi/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          congTyId: item.congTyId,
          baseUrl: item.baseUrl,
          tenDangNhap: item.tenDangNhap,
          matKhau: item.matKhau,
        }),
      });

      const json = await res.json();
      setTestResultMap((prev) => ({
        ...prev,
        [item.congTyId]: {
          success: json.success,
          message: json.success ? json.message : json.error,
        },
      }));
    } catch (err: any) {
      setTestResultMap((prev) => ({
        ...prev,
        [item.congTyId]: {
          success: false,
          message: err.message || 'Lỗi kiểm tra kết nối',
        },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleSave = async (item: DieuHanhTaxiConfigItem) => {
    setSavingId(item.congTyId);
    try {
      const res = await fetch('/api/dieu-hanh-taxi/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          congTyId: item.congTyId,
          baseUrl: item.baseUrl,
          tenDangNhap: item.tenDangNhap,
          matKhau: item.matKhau,
          ghiChu: item.ghiChu,
        }),
      });

      const json = await res.json();
      if (json.success) {
        setSaveSuccessMap((prev) => ({ ...prev, [item.congTyId]: true }));
        showToast({
          title: 'Đã lưu cấu hình Điều hành Taxi',
          message: `Đã lưu tài khoản Ali cho ${item.tenCongTy}.`,
          variant: 'success',
        });
        setTimeout(() => {
          setSaveSuccessMap((prev) => ({ ...prev, [item.congTyId]: false }));
        }, 3000);
      } else {
        await showAlert({
          title: 'Lỗi lưu cấu hình',
          message: json.error || 'Có lỗi xảy ra khi lưu cấu hình.',
          variant: 'danger',
        });
      }
    } catch (err: any) {
      await showAlert({
        title: 'Lỗi kết nối',
        message: err.message || 'Lỗi kết nối khi lưu cấu hình.',
        variant: 'danger',
      });
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white overflow-hidden p-4 sm:p-5 space-y-4">
      {/* Banner / Guide */}
      <div className="p-4 rounded-lg bg-[#E0F2FE]/70 border border-[#BAE6FD] flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-white border border-[#BAE6FD] flex items-center justify-center text-[#0369A1] shrink-0">
            <Smartphone size={20} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm sm:text-base font-bold text-[#0F172A]">
                Cấu Hình Tài Khoản Ali (Tra Lộ Trình App Khách Hàng)
              </h3>
              <StatusBadge tier="ev" label="admin.nhaxeviet.vn" size="xs" />
            </div>
            <p className="text-xs text-[#475569] mt-0.5">
              Thiết lập tài khoản đăng nhập Ali cho từng công ty thành viên để tự động đồng bộ và tra cứu lộ trình cuốc App Khách Hàng.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="https://admin.nhaxeviet.vn/account/login"
            target="_blank"
            rel="noopener noreferrer"
            className="h-9 px-3 rounded-md bg-white hover:bg-[#F8FAFC] text-[#0369A1] text-xs font-semibold border border-[#BAE6FD] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ExternalLink size={13} />
            <span>Mở admin.nhaxeviet.vn</span>
          </a>
          <Button
            variant="secondary"
            size="md"
            onClick={fetchConfigs}
            disabled={isLoading}
            leftIcon={<RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />}
          >
            Làm mới
          </Button>
        </div>
      </div>

      {errorMessage && (
        <AlertBanner variant="danger" title="Lỗi tải cấu hình">
          {errorMessage}
        </AlertBanner>
      )}

      {/* Main Table */}
      <div className="flex-1 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden flex flex-col min-h-0">
        <div className="overflow-y-auto flex-1">
          {isLoading ? (
            <div className="py-16 text-center text-[#64748B] space-y-2">
              <Loader2 size={26} className="animate-spin mx-auto text-[#2E7D32]" />
              <p className="text-xs">Đang tải danh sách cấu hình Ali các công ty...</p>
            </div>
          ) : configs.length === 0 ? (
            <div className="py-16 text-center text-[#64748B] text-xs">
              Chưa có dữ liệu công ty nào được tìm thấy.
            </div>
          ) : (
            <table className="w-full text-left text-[13px] border-collapse">
              <thead className="sticky top-0 bg-[#F8FAFC] text-[#475569] font-semibold border-b border-[#E2E8F0] uppercase text-[11px] tracking-wider z-10">
                <tr>
                  <th className="py-3 px-4 w-12 text-center">STT</th>
                  <th className="py-3 px-4 w-72">Công Ty / Đơn Vị</th>
                  <th className="py-3 px-4 w-60">Tài Khoản Ali</th>
                  <th className="py-3 px-4 w-60">Mật Khẩu</th>
                  <th className="py-3 px-4">Ghi Chú</th>
                  <th className="py-3 px-4 text-center w-56">Thao Tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {configs.map((item, idx) => {
                  const isShowPass = showPasswordMap[item.congTyId] || false;
                  const isTesting = testingId === item.congTyId;
                  const isSaving = savingId === item.congTyId;
                  const testResult = testResultMap[item.congTyId];
                  const isSaved = saveSuccessMap[item.congTyId];

                  return (
                    <tr
                      key={item.congTyId}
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
                              {item.tenCongTy}
                            </div>
                            <span className="nt-plate-badge mt-0.5">{item.maCongTy}</span>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <input
                          type="text"
                          value={item.tenDangNhap}
                          onChange={(e) =>
                            handleFieldChange(item.congTyId, 'tenDangNhap', e.target.value)
                          }
                          placeholder="Ví dụ: adminrachgia"
                          className="nt-input font-mono text-xs"
                        />
                      </td>

                      <td className="py-3 px-4">
                        <div className="relative">
                          <input
                            type={isShowPass ? 'text' : 'password'}
                            value={item.matKhau}
                            onChange={(e) =>
                              handleFieldChange(item.congTyId, 'matKhau', e.target.value)
                            }
                            placeholder="Nhập mật khẩu Ali"
                            className="nt-input pr-8 font-mono text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => toggleShowPassword(item.congTyId)}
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
                          value={item.ghiChu || ''}
                          onChange={(e) =>
                            handleFieldChange(item.congTyId, 'ghiChu', e.target.value)
                          }
                          placeholder="Ghi chú thêm..."
                          className="nt-input text-xs"
                        />
                        {testResult && (
                          <div
                            className={`mt-1.5 p-1.5 rounded-md text-[11px] flex items-center gap-1.5 leading-tight border ${
                              testResult.success
                                ? 'bg-[#DCFCE7] text-[#15803D] border-[#86EFAC]'
                                : 'bg-[#FEE2E2] text-[#B91C1C] border-[#FECACA]'
                            }`}
                          >
                            {testResult.success ? (
                              <CheckCircle2 size={13} className="text-[#16A34A] shrink-0" />
                            ) : (
                              <AlertCircle size={13} className="text-[#DC2626] shrink-0" />
                            )}
                            <span className="truncate" title={testResult.message}>
                              {testResult.message}
                            </span>
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <Button
                            variant="ev"
                            size="sm"
                            disabled={isTesting || !item.tenDangNhap || !item.matKhau}
                            isLoading={isTesting}
                            leftIcon={<Navigation size={12} />}
                            onClick={() => handleTestConnection(item)}
                          >
                            Kiểm tra
                          </Button>

                          <Button
                            variant="primary"
                            size="sm"
                            isLoading={isSaving}
                            leftIcon={isSaved ? <Check size={12} /> : <Save size={12} />}
                            onClick={() => handleSave(item)}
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
    </div>
  );
}
