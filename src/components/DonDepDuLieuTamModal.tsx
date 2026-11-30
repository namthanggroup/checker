'use client';

import React, { useState, useEffect } from 'react';
import { Trash2, ShieldCheck, RefreshCw, Database } from 'lucide-react';
import {
  ModalShell,
  Button,
  AlertBanner,
  StatusBadge,
  SearchableSelect,
} from '@/components/ui';

interface EligibleDate {
  ngayChot: string;
  thoiGianChot: string;
  nguoiChot: string;
  hasDataChecker: boolean;
  stagingCount: number;
}

interface DonDepDuLieuTamModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  currentDate?: string;
  currentUserId?: number | string | null;
}

export default function DonDepDuLieuTamModal({
  isOpen,
  onClose,
  onSuccess,
  currentUserId,
}: DonDepDuLieuTamModalProps) {
  const [loading, setLoading] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [dates, setDates] = useState<EligibleDate[]>([]);
  const [tenCongTy, setTenCongTy] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>('ALL');
  const [resultMessage, setResultMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchEligibleDates = async () => {
    try {
      setLoading(true);
      setError(null);
      const headers: Record<string, string> = {};
      if (currentUserId) headers['x-user-id'] = String(currentUserId);
      const res = await fetch('/api/checker/cleanup', { headers });
      const json = await res.json();
      if (json.success) {
        setDates(json.data || []);
        setTenCongTy(json.tenCongTy || null);
      } else {
        setError(json.error || 'Không thể lấy danh sách ngày có thể dọn dẹp');
      }
    } catch (err: any) {
      setError(err?.message || 'Lỗi kết nối khi kiểm tra dữ liệu');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setResultMessage(null);
      setError(null);
      fetchEligibleDates();
    }
  }, [isOpen]);

  const handleCleanup = async () => {
    try {
      setCleaning(true);
      setError(null);
      setResultMessage(null);

      const targetDate = selectedDate === 'ALL' ? undefined : selectedDate;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUserId) headers['x-user-id'] = String(currentUserId);
      const res = await fetch('/api/checker/cleanup', {
        method: 'POST',
        headers,
        body: JSON.stringify({ date: targetDate }),
      });
      const json = await res.json();

      if (json.success) {
        setResultMessage(json.message);
        await fetchEligibleDates();
        if (onSuccess) onSuccess();
      } else {
        setError(json.message || json.error || 'Dọn dẹp thất bại');
      }
    } catch (err: any) {
      setError(err?.message || 'Lỗi khi gọi dọn dẹp dữ liệu');
    } finally {
      setCleaning(false);
    }
  };

  const totalStagingRows = dates.reduce((acc, d) => acc + (d.stagingCount || 0), 0);

  const dateOptions = [
    {
      value: 'ALL',
      label: `Dọn dẹp tất cả (${dates.length} ngày - ~${totalStagingRows.toLocaleString('vi-VN')} bản ghi tạm)`,
    },
    ...dates.map((d) => ({
      value: d.ngayChot,
      label: `Ngày ${d.ngayChot} - ${d.stagingCount.toLocaleString('vi-VN')} dòng tạm`,
      sublabel: `Người chốt: ${d.nguoiChot || 'Admin'}`,
    })),
  ];

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      title="Dọn Dẹp Dữ Liệu Tạm (Sau 00h)"
      subtitle="Giải phóng dữ liệu import tạm ở [checker-namthang] sau khi đã chốt vào [data-checker]"
      icon={Database}
      variant="danger"
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button
            variant="danger"
            leftIcon={Trash2}
            isLoading={cleaning}
            disabled={dates.length === 0}
            onClick={handleCleanup}
          >
            Thực Hiện Dọn Dẹp
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {/* Cam kết an toàn */}
        <div className="p-4 rounded-lg bg-[#E8F5E9] border border-[#A5D6A7] flex items-start gap-3 text-xs text-[#1B5E20] leading-relaxed">
          <ShieldCheck size={20} className="text-[#2E7D32] shrink-0 mt-0.5" />
          <div>
            <span className="font-bold">
              Cơ chế an toàn tuyệt đối {tenCongTy ? `(${tenCongTy})` : ''}:
            </span>
            <ul className="list-disc pl-4 mt-1 space-y-0.5">
              <li>
                <b>Cô lập theo công ty:</b> Công ty nào chỉ được dọn dẹp dữ liệu tạm của đúng công ty đó, không ảnh hưởng công ty khác.
              </li>
              <li>
                Chỉ xóa các ngày <b>đã qua 00h</b> (ngày cũ), không chạm vào ngày làm việc hôm nay.
              </li>
              <li>
                <b>BẢO VỆ NGUYÊN VẸN</b> các cuốc Xanh SM, VNPAY, App khách hàng, Hợp đồng đã chuyển qua ca khác (quá 5h) để ca sau đối soát.
              </li>
            </ul>
          </div>
        </div>

        {resultMessage && (
          <AlertBanner
            variant="success"
            title="Thao tác hoàn tất!"
            message={resultMessage}
            onDismiss={() => setResultMessage(null)}
          />
        )}

        {error && (
          <AlertBanner
            variant="danger"
            title="Thông báo lỗi"
            message={error}
            onDismiss={() => setError(null)}
          />
        )}

        {/* Danh sách ngày đủ điều kiện */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-[#0F1F0E] uppercase tracking-wider">
              Chọn phạm vi dọn dẹp ({dates.length} ngày đủ điều kiện):
            </label>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              leftIcon={RefreshCw}
              isLoading={loading}
              onClick={fetchEligibleDates}
            >
              Làm mới
            </Button>
          </div>

          {loading ? (
            <div className="py-8 text-center text-xs text-[#64748B] flex items-center justify-center gap-2">
              <RefreshCw size={14} className="animate-spin text-[#2E7D32]" />
              Đang kiểm tra các ca đã chốt...
            </div>
          ) : dates.length === 0 ? (
            <div className="p-4 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-center text-xs text-[#64748B]">
              Hiện không có ngày cũ nào cần dọn dẹp. Dữ liệu lưu tạm đã được giải phóng sạch sẽ hoặc chưa chốt qua 00h.
            </div>
          ) : (
            <div className="space-y-3">
              <SearchableSelect
                options={dateOptions}
                value={selectedDate}
                onChange={(val) => setSelectedDate(val || 'ALL')}
                clearable={false}
              />

              <div className="max-h-48 overflow-y-auto rounded-lg border border-[#E2E8F0] divide-y divide-[#F1F5F9] text-xs bg-white">
                {dates.map((d) => (
                  <div
                    key={d.ngayChot}
                    className="px-3.5 py-2.5 flex items-center justify-between hover:bg-[#F8FAFC] transition"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-[#0F1F0E]">Ngày {d.ngayChot}</span>
                      {d.hasDataChecker ? (
                        <StatusBadge status="success" label="Đã lưu data-checker" size="sm" showDot={false} />
                      ) : (
                        <StatusBadge status="warning" label="Dữ liệu tạm tồn đọng" size="sm" showDot={false} />
                      )}
                    </div>
                    <div className="text-right">
                      <span className="font-mono font-bold text-[#C62828]">
                        {d.stagingCount.toLocaleString('vi-VN')} dòng tạm
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
