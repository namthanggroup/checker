'use client';

import React, { useState, useEffect } from 'react';
import {
  ShieldAlert,
  AlertTriangle,
  RotateCcw,
  CheckCircle2,
  X,
  Loader2,
  DollarSign,
  FileText,
  HelpCircle,
} from 'lucide-react';
import { CuocXeHopDongTourRecord } from '@/types/checker';

function formatCurrencyVN(val?: number | null): string {
  if (val === null || val === undefined) return '0 đ';
  return `${Math.round(Number(val)).toLocaleString('vi-VN')} đ`;
}

interface ChinhKhuyenMaiModalProps {
  isOpen: boolean;
  onClose: () => void;
  contracts: CuocXeHopDongTourRecord[];
  onSuccess: () => Promise<void>;
}

const LY_DO_PRESETS = [
  'Lái xe gian lận khai báo khách BV',
  'Không có biên nhận / hóa đơn khám bệnh BV',
  'Khách tự gọi riêng ngoài chương trình BV',
  'Sai đối tượng ưu đãi BV - Bến Tàu',
  'Không đúng quy định hợp đồng khuyến mãi',
];

export default function ChinhKhuyenMaiModal({
  isOpen,
  onClose,
  contracts,
  onSuccess,
}: ChinhKhuyenMaiModalProps) {
  const [actionType, setActionType] = useState<'CHINH_VE_0' | 'TUY_CHINH' | 'KHOI_PHUC'>('CHINH_VE_0');
  const [customTienKm, setCustomTienKm] = useState<string>('0');
  const [lyDo, setLyDo] = useState<string>('Lái xe gian lận khai báo khách BV');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  useEffect(() => {
    if (isOpen) {
      setErrorMsg('');
      setIsSubmitting(false);
      // Nếu tất cả hợp đồng đã bị gian lận/về 0 thì gợi ý có thể khôi phục
      const allAlreadyGianLan = contracts.length > 0 && contracts.every((c) => c.isGianLan || c.tienKhuyenMai === 0);
      if (allAlreadyGianLan) {
        setActionType('KHOI_PHUC');
        setLyDo('');
      } else {
        setActionType('CHINH_VE_0');
        setLyDo('Lái xe gian lận khai báo khách BV');
      }
      setCustomTienKm('0');
    }
  }, [isOpen, contracts]);

  if (!isOpen || contracts.length === 0) return null;

  const isMultiple = contracts.length > 1;
  const firstContract = contracts[0];

  const handleSubmit = async () => {
    try {
      setIsSubmitting(true);
      setErrorMsg('');

      let payloadTienKm: number | null = 0;
      let payloadIsGianLan = true;

      if (actionType === 'CHINH_VE_0') {
        payloadTienKm = 0;
        payloadIsGianLan = true;
      } else if (actionType === 'TUY_CHINH') {
        const parsed = parseInt(customTienKm.replace(/\D/g, ''), 10);
        payloadTienKm = isNaN(parsed) ? 0 : parsed;
        payloadIsGianLan = payloadTienKm === 0;
      } else if (actionType === 'KHOI_PHUC') {
        payloadTienKm = null;
        payloadIsGianLan = false;
      }

      const res = await fetch('/api/checker/chinh-khuyen-mai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: contracts.map((c) => c.id),
          action: actionType,
          tienKhuyenMai: payloadTienKm,
          isGianLan: payloadIsGianLan,
          lyDo: lyDo.trim(),
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Có lỗi xảy ra khi cập nhật khuyến mãi');
      }

      await onSuccess();
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || 'Lỗi kết nối khi gửi dữ liệu');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95 duration-150">
        {/* Modal Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-rose-700 via-rose-600 to-amber-600 text-white flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center backdrop-blur-xs text-white">
              <ShieldAlert size={20} />
            </div>
            <div>
              <h3 className="font-extrabold text-sm sm:text-base leading-tight">
                Chỉnh Tiền Khuyến Mãi (BV - Bến Tàu)
              </h3>
              <p className="text-xs text-rose-100 font-medium">
                {isMultiple
                  ? `Đang chọn ${contracts.length} hợp đồng để xử lý gian lận`
                  : `Hợp đồng: ${firstContract.maHopDong || '#' + firstContract.id} - Số tài: ${firstContract.soTai}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center transition cursor-pointer text-white"
          >
            <X size={16} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs text-slate-700">
          {/* Thông tin hợp đồng */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
            <div className="font-bold text-slate-800 text-[11px] uppercase tracking-wider flex items-center gap-1.5">
              <FileText size={13} className="text-rose-600" />
              <span>Thông tin đối tượng & khuyến mãi</span>
            </div>

            {isMultiple ? (
              <div className="text-xs text-slate-600">
                Áp dụng chỉnh sửa hàng loạt cho <strong>{contracts.length}</strong> hợp đồng:{' '}
                <span className="font-mono text-slate-800">
                  {contracts.map((c) => c.soTai).filter(Boolean).slice(0, 8).join(', ')}
                  {contracts.length > 8 ? '...' : ''}
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-slate-500">Mã hợp đồng:</span>{' '}
                  <strong className="font-mono text-slate-900">{firstContract.maHopDong || '—'}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Số tài / BKS:</span>{' '}
                  <strong className="text-slate-900">
                    {firstContract.soTai} {firstContract.bienKiemSoat ? `(${firstContract.bienKiemSoat})` : ''}
                  </strong>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-500">Đối tượng khách:</span>{' '}
                  <strong className="text-rose-700">
                    {firstContract.khachDoiTuong || 'Khách BV - Bến Tàu'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">Giá HĐ gốc:</span>{' '}
                  <strong className="font-mono text-slate-900">
                    {formatCurrencyVN(firstContract.giaHopDongGoc ?? firstContract.giaHopDong)}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">Khuyến mãi hiện tại:</span>{' '}
                  <strong className="font-mono text-rose-700">
                    {firstContract.isGianLan || firstContract.tienKhuyenMai === 0
                      ? '0 đ (Đã hủy do gian lận)'
                      : `-${formatCurrencyVN(firstContract.tienGiam15 || 0)} (-15%)`}
                  </strong>
                </div>
                {firstContract.lyDoHuyKhuyenMai && (
                  <div className="col-span-2 bg-amber-50 text-amber-900 border border-amber-200 rounded p-1.5 text-[11px]">
                    <strong>Ghi chú hiện tại:</strong> {firstContract.lyDoHuyKhuyenMai}
                    {firstContract.nguoiSuaKhuyenMai && (
                      <span className="text-slate-500 block text-[10px]">
                        Người sửa: {firstContract.nguoiSuaKhuyenMai}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Chọn hình thức xử lý */}
          <div className="space-y-2">
            <label className="font-bold text-slate-800 text-xs block">
              Chọn thao tác xử lý khuyến mãi:
            </label>

            <div className="grid grid-cols-1 gap-2">
              {/* Option 1: Về 0 đ do gian lận */}
              <label
                className={`flex items-start gap-3 p-3 rounded-xl border-2 transition cursor-pointer ${
                  actionType === 'CHINH_VE_0'
                    ? 'border-rose-500 bg-rose-50/70 text-rose-950 shadow-2xs'
                    : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                }`}
              >
                <input
                  type="radio"
                  name="actionType"
                  value="CHINH_VE_0"
                  checked={actionType === 'CHINH_VE_0'}
                  onChange={() => setActionType('CHINH_VE_0')}
                  className="mt-0.5 text-rose-600 focus:ring-rose-500"
                />
                <div className="flex-1">
                  <div className="font-extrabold text-xs text-rose-800 flex items-center gap-1.5">
                    <ShieldAlert size={14} className="text-rose-600 shrink-0" />
                    <span>Đưa tiền khuyến mãi về 0 đ (Phát hiện gian lận)</span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    <strong>Chỉ trừ tiền khuyến mãi (về 0 đ), cuốc xe vẫn tính là Hợp đồng:</strong> Giữ nguyên Giá HĐ gốc, định mức KM QĐ, Giờ chờ QĐ và tính đầy đủ phụ thu vượt KM / giờ chờ theo quy chế hợp đồng. Lái xe phải nộp đủ 100% doanh thu theo hợp đồng (không được giảm trừ 15%).
                  </p>
                </div>
              </label>

              {/* Option 2: Tùy chỉnh số tiền */}
              <label
                className={`flex items-start gap-3 p-3 rounded-xl border-2 transition cursor-pointer ${
                  actionType === 'TUY_CHINH'
                    ? 'border-amber-500 bg-amber-50/70 text-amber-950 shadow-2xs'
                    : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                }`}
              >
                <input
                  type="radio"
                  name="actionType"
                  value="TUY_CHINH"
                  checked={actionType === 'TUY_CHINH'}
                  onChange={() => setActionType('TUY_CHINH')}
                  className="mt-0.5 text-amber-600 focus:ring-amber-500"
                />
                <div className="flex-1">
                  <div className="font-bold text-xs text-amber-900 flex items-center gap-1.5">
                    <DollarSign size={14} className="text-amber-600 shrink-0" />
                    <span>Điều chỉnh số tiền khuyến mãi cụ thể</span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Nhập số tiền khuyến mãi mong muốn (ví dụ 0 đ hoặc số tiền phạt / giảm khác).
                  </p>
                </div>
              </label>

              {/* Option 3: Khôi phục */}
              <label
                className={`flex items-start gap-3 p-3 rounded-xl border-2 transition cursor-pointer ${
                  actionType === 'KHOI_PHUC'
                    ? 'border-emerald-500 bg-emerald-50/70 text-emerald-950 shadow-2xs'
                    : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                }`}
              >
                <input
                  type="radio"
                  name="actionType"
                  value="KHOI_PHUC"
                  checked={actionType === 'KHOI_PHUC'}
                  onChange={() => setActionType('KHOI_PHUC')}
                  className="mt-0.5 text-emerald-600 focus:ring-emerald-500"
                />
                <div className="flex-1">
                  <div className="font-bold text-xs text-emerald-900 flex items-center gap-1.5">
                    <RotateCcw size={14} className="text-emerald-600 shrink-0" />
                    <span>Khôi phục khuyến mãi mặc định (-15%)</span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Hủy trạng thái gian lận, tính lại mức khuyến mãi giảm 15% tự động theo quy định cho khách BV - Bến Tàu.
                  </p>
                </div>
              </label>
            </div>
          </div>

          {/* Ô nhập số tiền tùy chỉnh nếu chọn TUY_CHINH */}
          {actionType === 'TUY_CHINH' && (
            <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-3 space-y-1.5 animate-in fade-in">
              <label className="font-bold text-amber-950 text-xs">
                Số tiền khuyến mãi áp dụng (VNĐ):
              </label>
              <div className="relative">
                <input
                  type="text"
                  value={customTienKm}
                  onChange={(e) => {
                    const raw = e.target.value.replace(/\D/g, '');
                    const num = parseInt(raw || '0', 10);
                    setCustomTienKm(num.toLocaleString('vi-VN'));
                  }}
                  className="w-full text-sm font-mono font-bold px-3 py-2 bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                  placeholder="0"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold text-xs">
                  đ
                </span>
              </div>
              <p className="text-[10px] text-amber-800">
                * Nếu nhập 0 đ, hệ thống sẽ tự động coi là hủy khuyến mãi do phát hiện gian lận.
              </p>
            </div>
          )}

          {/* Nhập lý do gian lận / điều chỉnh */}
          {actionType !== 'KHOI_PHUC' && (
            <div className="space-y-2">
              <label className="font-bold text-slate-800 text-xs flex items-center justify-between">
                <span>Lý do / Căn cứ gian lận:</span>
                <span className="text-[10px] font-normal text-slate-500">Bắt buộc ghi nhận để đối soát</span>
              </label>

              {/* Quick preset buttons */}
              <div className="flex flex-wrap gap-1.5">
                {LY_DO_PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setLyDo(p)}
                    className={`text-[10px] px-2 py-1 rounded-md border transition cursor-pointer ${
                      lyDo === p
                        ? 'bg-rose-100 border-rose-300 text-rose-900 font-bold shadow-2xs'
                        : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>

              <textarea
                rows={2}
                value={lyDo}
                onChange={(e) => setLyDo(e.target.value)}
                placeholder="Nhập lý do chi tiết..."
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-rose-500"
              />
            </div>
          )}

          {/* Lỗi nếu có */}
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex items-center gap-2">
              <AlertTriangle size={15} className="text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-200 transition cursor-pointer"
          >
            Đóng
          </button>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting}
            className={`px-4 py-2 rounded-xl text-xs font-bold text-white shadow-sm flex items-center gap-1.5 transition cursor-pointer ${
              actionType === 'CHINH_VE_0'
                ? 'bg-rose-600 hover:bg-rose-700'
                : actionType === 'TUY_CHINH'
                ? 'bg-amber-600 hover:bg-amber-700'
                : 'bg-emerald-600 hover:bg-emerald-700'
            } disabled:opacity-50`}
          >
            {isSubmitting ? (
              <>
                <Loader2 size={14} className="animate-spin" />
                <span>Đang lưu...</span>
              </>
            ) : actionType === 'CHINH_VE_0' ? (
              <>
                <ShieldAlert size={14} />
                <span>Xác nhận đưa về 0 đ (Gian lận)</span>
              </>
            ) : actionType === 'TUY_CHINH' ? (
              <>
                <CheckCircle2 size={14} />
                <span>Áp dụng số tiền KM mới</span>
              </>
            ) : (
              <>
                <RotateCcw size={14} />
                <span>Khôi phục KM 15%</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
