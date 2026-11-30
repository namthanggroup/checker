'use client';

import React, { useState, useEffect, useRef } from 'react';
import { normalizeDriverCode } from '@/lib/driverCodeNormalizer';
import {
  User,
  Search,
  CheckCircle2,
  RotateCcw,
  Loader2,
  Car,
  Clock,
  Coins,
  ShieldCheck,
  Edit3,
} from 'lucide-react';
import { CuocXeDongHoRecord } from '@/types/checker';
import { formatDateTimeVN } from './NhatKyTable';
import {
  ModalShell,
  Button,
  AlertBanner,
  StatusBadge,
  useConfirm,
} from '@/components/ui';

function formatCurrencyVN(val?: number | null): string {
  if (val === null || val === undefined) return '0 đ';
  return `${Number(val).toLocaleString('vi-VN')} đ`;
}

interface DoiLaiXeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  selectedTrips: CuocXeDongHoRecord[];
}

interface DriverSuggestion {
  maTaiXe: string;
  hoTenTaiXe: string;
  sdtTaiXe?: string | null;
  nguon?: string;
}

export default function DoiLaiXeModal({
  isOpen,
  onClose,
  onSuccess,
  selectedTrips,
}: DoiLaiXeModalProps) {
  const { confirm } = useConfirm();
  const [searchTerm, setSearchTerm] = useState('');
  const [suggestions, setSuggestions] = useState<DriverSuggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const [hoTenTaiXe, setHoTenTaiXe] = useState('');
  const [maTaiXe, setMaTaiXe] = useState('');
  const [ghiChu, setGhiChu] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const searchBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    setErrorMsg(null);
    setSearchTerm('');
    setShowSuggestions(false);

    if (selectedTrips.length === 1) {
      const trip = selectedTrips[0];
      setHoTenTaiXe(trip.hoTenTaiXe || '');
      setMaTaiXe(trip.maTaiXe || '');
      setGhiChu(trip.ghiChuLaiXe || '');
    } else {
      setHoTenTaiXe('');
      setMaTaiXe('');
      setGhiChu('');
    }
  }, [isOpen, selectedTrips]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (searchBoxRef.current && !searchBoxRef.current.contains(event.target as Node)) {
        setShowSuggestions(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const res = await fetch(`/api/checker/doi-lai-xe?q=${encodeURIComponent(searchTerm)}`);
        const json = await res.json();
        if (json.success) {
          setSuggestions(json.data || []);
        }
      } catch (err) {
        console.error('Error fetching driver suggestions:', err);
      } finally {
        setIsSearching(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [searchTerm, isOpen]);

  if (!isOpen || selectedTrips.length === 0) return null;

  const isMultiple = selectedTrips.length > 1;
  const singleTrip = !isMultiple ? selectedTrips[0] : null;
  const hasManualDriver = selectedTrips.some((t) => t.isManualDriver);

  const handleSelectDriver = (driver: DriverSuggestion) => {
    setHoTenTaiXe(driver.hoTenTaiXe);
    setMaTaiXe(driver.maTaiXe || '');
    setShowSuggestions(false);
    setSearchTerm('');
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!hoTenTaiXe.trim()) {
      setErrorMsg('Vui lòng nhập họ tên lái xe!');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/checker/doi-lai-xe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: selectedTrips.map((t) => t.id),
          action: 'UPDATE',
          hoTenTaiXe: hoTenTaiXe.trim().toUpperCase(),
          maTaiXe: normalizeDriverCode(maTaiXe),
          ghiChu: ghiChu.trim(),
        }),
      });

      const json = await res.json();
      if (json.success) {
        onSuccess();
        onClose();
      } else {
        setErrorMsg(json.error || 'Có lỗi xảy ra khi cập nhật');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Lỗi kết nối máy chủ');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetToAuto = async () => {
    const ok = await confirm({
      title: 'Khôi phục đối chiếu tự động',
      message: `Khôi phục đối chiếu tự động cho ${selectedTrips.length} cuốc xe đã chọn?`,
      confirmLabel: 'Khôi phục tự động',
      variant: 'warning',
    });
    if (!ok) return;

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/checker/doi-lai-xe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: selectedTrips.map((t) => t.id),
          action: 'RESET',
        }),
      });

      const json = await res.json();
      if (json.success) {
        onSuccess();
        onClose();
      } else {
        setErrorMsg(json.error || 'Có lỗi xảy ra khi khôi phục');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Lỗi kết nối máy chủ');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmXuongCa = async () => {
    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/checker/doi-lai-xe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: selectedTrips.map((t) => t.id),
          action: 'XUONG_CA',
          ghiChu: ghiChu.trim() || 'Xác nhận xe xuống ca (không checker - không tính doanh thu)',
        }),
      });

      const json = await res.json();
      if (json.success) {
        onSuccess();
        onClose();
      } else {
        setErrorMsg(json.error || 'Có lỗi xảy ra khi xác nhận xe xuống ca');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Lỗi kết nối máy chủ');
    } finally {
      setIsSubmitting(false);
    }
  };

  const presetReasons = [
    'Tăng ca ngoài giờ',
    'Chạy hộ xe khác',
    'Đổi ca đột xuất',
    'Thanh tra xác nhận',
  ];

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      title={
        isMultiple
          ? `Chỉnh Sửa Lái Xe (${selectedTrips.length} cuốc đã chọn)`
          : 'Chỉnh Sửa Lái Xe (Trường hợp đặc biệt)'
      }
      subtitle="Chủ động cập nhật họ tên, mã nhân viên khi có phát sinh ngoài ca"
      icon={Edit3}
      variant="brand"
      size="md"
      footer={
        <div className="flex items-center justify-between w-full">
          {hasManualDriver ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={RotateCcw}
              disabled={isSubmitting}
              onClick={handleResetToAuto}
            >
              Khôi phục tự động
            </Button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={isSubmitting}
              onClick={onClose}
            >
              Hủy bỏ
            </Button>
            <Button
              type="button"
              variant="primary"
              leftIcon={CheckCircle2}
              isLoading={isSubmitting}
              onClick={() => handleSubmit()}
            >
              Lưu Thay Đổi
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Thông tin cuốc xe đang chọn */}
        <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
          {singleTrip ? (
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="flex items-center gap-1.5 text-[#334155]">
                <Car size={13} className="text-[#2E7D32] shrink-0" />
                <span>
                  Số hiệu:{' '}
                  <span className="nt-plate-badge">
                    {singleTrip.soHieu || '—'}
                  </span>{' '}
                  <span className="font-mono">
                    ({singleTrip.bienSo || singleTrip.bienKiemSoat || '—'})
                  </span>
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[#334155]">
                <Clock size={13} className="text-[#0288D1] shrink-0" />
                <span>
                  Bắt đầu:{' '}
                  <strong className="font-mono text-[#0F1F0E]">
                    {formatDateTimeVN(singleTrip.batDau)}
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[#334155]">
                <Coins size={13} className="text-[#E65100] shrink-0" />
                <span>
                  Doanh thu:{' '}
                  <strong className="font-mono text-[#2E7D32] font-bold">
                    {formatCurrencyVN(
                      singleTrip.doanhThuThucTe ?? (singleTrip.thanhTien || 0)
                    )}
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[#334155]">
                <ShieldCheck size={13} className="text-[#2E7D32] shrink-0" />
                <span>
                  Hiện tại:{' '}
                  {singleTrip.laiXeDisplay === 'Xuống ca' ? (
                    <StatusBadge status="warning" label="Xuống ca" size="sm" showDot={false} />
                  ) : singleTrip.laiXeDisplay === 'Không tìm được' ? (
                    <StatusBadge status="neutral" label="Không tìm được" size="sm" showDot={false} />
                  ) : (
                    <strong className="text-[#0F1F0E] font-semibold">
                      {singleTrip.laiXeDisplay || 'Chưa có'}
                    </strong>
                  )}
                </span>
              </div>
            </div>
          ) : (
            <div className="text-xs text-[#334155] flex items-center justify-between">
              <span>
                Áp dụng thay đổi cho{' '}
                <strong className="text-[#2E7D32] font-bold font-mono">
                  {selectedTrips.length} cuốc xe
                </strong>{' '}
                được tick chọn:
              </span>
              <span className="text-[11px] font-mono text-[#64748B]">
                {selectedTrips
                  .slice(0, 3)
                  .map((t) => t.soHieu)
                  .filter(Boolean)
                  .join(', ')}
                {selectedTrips.length > 3 ? '...' : ''}
              </span>
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMsg && (
            <AlertBanner
              variant="danger"
              message={errorMsg}
              onDismiss={() => setErrorMsg(null)}
            />
          )}

          {/* Nút thao tác nhanh: Xác nhận Xe Xuống Ca */}
          <div className="p-3 rounded-lg bg-[#FFF8E1] border border-[#FFE082] flex items-center justify-between gap-3">
            <div className="text-[11px] text-[#B45309] leading-snug">
              <div className="font-bold text-[#E65100]">
                Trường hợp Xe Xuống Ca (Không Checker)
              </div>
              <div className="mt-0.5">
                Chuyển {selectedTrips.length} cuốc đã chọn sang <strong>Xuống ca</strong>, đưa doanh thu thực tế về <strong className="font-mono">0 đ</strong> và không tính vào phiếu checker.
              </div>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isSubmitting}
              onClick={handleConfirmXuongCa}
              className="shrink-0 border-[#FFE082] text-[#E65100] hover:bg-[#FFECB3]"
            >
              Xác nhận Xuống ca (0 đ)
            </Button>
          </div>

          {/* Ô Tìm kiếm lái xe nhanh từ hệ thống */}
          <div className="relative" ref={searchBoxRef}>
            <label className="block text-[13px] font-medium text-[#334155] mb-1.5">
              Tìm kiếm & Gán nhanh Lái xe từ hệ thống
            </label>
            <div className="relative">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]"
              />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setShowSuggestions(true);
                }}
                onFocus={() => setShowSuggestions(true)}
                placeholder="Gõ tên hoặc mã nhân viên (VD: Chung Thanh Tuấn, CM0322, TX00067...)"
                className="nt-input pl-8 pr-8 text-xs"
              />
              {isSearching && (
                <Loader2
                  size={14}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 animate-spin text-[#64748B]"
                />
              )}
            </div>

            {showSuggestions && suggestions.length > 0 && (
              <div className="absolute top-full left-0 right-0 mt-1 max-h-48 overflow-y-auto bg-white border border-[#E2E8F0] rounded-lg shadow-lg z-50 divide-y divide-[#F1F5F9]">
                {suggestions.map((d, idx) => (
                  <button
                    key={`${d.maTaiXe}-${d.hoTenTaiXe}-${idx}`}
                    type="button"
                    onClick={() => handleSelectDriver(d)}
                    className="w-full px-3 py-2 text-left hover:bg-[#F8FAFC] flex items-center justify-between text-xs transition cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <div className="w-6 h-6 rounded-full bg-[#E8F5E9] text-[#1B5E20] flex items-center justify-center font-bold text-[10px]">
                        {d.hoTenTaiXe.charAt(0)}
                      </div>
                      <div>
                        <div className="font-bold text-[#0F1F0E]">
                          {d.hoTenTaiXe}
                        </div>
                        {d.sdtTaiXe && (
                          <div className="text-[10px] font-mono text-[#64748B]">
                            SĐT: {d.sdtTaiXe}
                          </div>
                        )}
                      </div>
                    </div>
                    {d.maTaiXe && (
                      <span className="nt-plate-badge">
                        {d.maTaiXe}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Họ tên và Mã NV trực tiếp */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[13px] font-medium text-[#334155] mb-1.5">
                Họ và tên lái xe <span className="text-[#C62828]">*</span>
              </label>
              <div className="relative">
                <User
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]"
                />
                <input
                  type="text"
                  required
                  value={hoTenTaiXe}
                  onChange={(e) => setHoTenTaiXe(e.target.value)}
                  placeholder="NGUYỄN VĂN A"
                  className="nt-input pl-8 text-xs font-bold uppercase"
                />
              </div>
            </div>

            <div>
              <label className="block text-[13px] font-medium text-[#334155] mb-1.5">
                Mã nhân viên / Mã TX
              </label>
              <input
                type="text"
                value={maTaiXe}
                onChange={(e) => setMaTaiXe(e.target.value)}
                placeholder="CM0014, TX00067..."
                className="nt-input text-xs font-mono font-bold uppercase"
              />
            </div>
          </div>

          {/* Lý do / Ghi chú */}
          <div>
            <label className="block text-[13px] font-medium text-[#334155] mb-1.5">
              Lý do thay đổi (Trường hợp đặc biệt)
            </label>
            <input
              type="text"
              value={ghiChu}
              onChange={(e) => setGhiChu(e.target.value)}
              placeholder="VD: Tăng ca ngoài giờ, Chạy hộ xe khác, Thanh tra xác nhận..."
              className="nt-input text-xs mb-1.5"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#64748B]">Gợi ý nhanh:</span>
              {presetReasons.map((reason) => (
                <button
                  key={reason}
                  type="button"
                  onClick={() => setGhiChu(reason)}
                  className="text-[11px] px-2 py-0.5 rounded bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#334155] font-medium transition cursor-pointer border border-[#E2E8F0]"
                >
                  {reason}
                </button>
              ))}
            </div>
          </div>
        </form>
      </div>
    </ModalShell>
  );
}
