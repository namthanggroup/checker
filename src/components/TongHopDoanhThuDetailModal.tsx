'use client';

import React, { useState, useEffect } from 'react';
import {
  X,
  Save,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Car,
  User,
  Building2,
  MapPin,
  TrendingDown,
  TrendingUp,
  FileText,
  DollarSign,
  Activity,
  Calculator,
  Calendar,
  Layers,
  Wallet,
  Fuel,
} from 'lucide-react';
import { TongHopDoanhThuRecord } from '@/types/checker';
import { formatDateOnlyVN, formatNumericInputVN, parseNumericInputVN } from '@/lib/dateTimeUtils';

interface TongHopDoanhThuDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  record: TongHopDoanhThuRecord | null;
  onSuccess: () => Promise<void>;
}

function formatCurrencyVN(val?: number | null): string {
  if (val === null || val === undefined) return '0 đ';
  return `${Math.round(Number(val)).toLocaleString('vi-VN')} đ`;
}

function formatNumberVN(val?: number | null, decimals: number = 1): string {
  if (val === null || val === undefined) return '0';
  return Number(val).toLocaleString('vi-VN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export default function TongHopDoanhThuDetailModal({
  isOpen,
  onClose,
  record,
  onSuccess,
}: TongHopDoanhThuDetailModalProps) {
  const [truKhac, setTruKhac] = useState<string>('0');
  const [truyThuKhac, setTruyThuKhac] = useState<string>('0');
  const [tienXang, setTienXang] = useState<string>('0');
  const [ghiChu, setGhiChu] = useState<string>('');
  const [baiXe, setBaiXe] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  useEffect(() => {
    if (isOpen && record) {
      setTruKhac(String(Math.round(record.truKhac || 0)));
      setTruyThuKhac(String(Math.round(record.truyThuKhac || 0)));
      setTienXang(String(Math.round(record.tienXang || 0)));
      setGhiChu(record.ghiChuThuCong !== undefined ? record.ghiChuThuCong : (record.ghiChu || ''));
      setBaiXe(record.baiXe || '');
      setErrorMsg('');
      setSuccessMsg('');
      setIsSubmitting(false);
    }
  }, [isOpen, record]);

  if (!isOpen || !record) return null;

  const numTruKhac = Math.max(0, Math.round(Number(truKhac) || 0));
  const numTruyThuKhac = Math.max(0, Math.round(Number(truyThuKhac) || 0));
  const numTienXang = Math.max(0, Math.round(Number(tienXang) || 0));
  const veViTipGsmGoc = Math.max(0, Math.round(Number(record.tienVeViTipGsmGoc ?? record.tienVeViTipGsmApDung ?? 0)));
  const numVeViTipGsm = veViTipGsmGoc;

  // Tính tổng khoản trừ gốc (không bao gồm trừ khác)
  const truChenhLechHD = Number(record.truChenhLechHopDong || 0); // 20
  const truCupCo = Number(record.truCupCo || 0); // 21
  const truAppKH = Number(record.truAppKhachHang || 0); // 22
  const truQua5h = Number(record.truCuocQua5h || 0); // 27
  const truAppXSM = Number(record.truAppXanhSm || 0); // 35
  const truAppVNP = Number(record.truAppVnpay || 0); // 39
  const tongKhoanTruGoc = truChenhLechHD + truCupCo + truAppKH + truQua5h + truAppXSM + truAppVNP;
  const currentTongKhoanTru = tongKhoanTruGoc + numTruKhac;

  // Tính tổng khoản truy thu gốc (không bao gồm truy thu khác)
  const truyThuKmHD = Number(record.truyThuKmHopDong || 0); // 23
  const truyThuAppXSM = Number(record.truyThuAppXanhSm || 0); // 24
  const truyThuAppKH = Number(record.truyThuAppKhachHang || 0); // 25
  const truyThuThucThu = Number(record.truyThuThucThu || 0); // 31
  const truyThuGioCho = Number(record.truyThuGioCho || 0); // 32
  const truyThuAppVNP = Number(record.truyThuAppVnpay || 0); // 38
  const tongKhoanTruyThuGoc = truyThuKmHD + truyThuAppXSM + truyThuAppKH + truyThuThucThu + truyThuGioCho + truyThuAppVNP;
  const currentTongKhoanTruyThu = tongKhoanTruyThuGoc + numTruyThuKhac;

  // Tính Doanh thu thực tế (Mục 6) và Thực thu (Mục 14) gốc và realtime
  const baseDttt = (record.doanhThuThucTe || 0) + Number(record.truKhac || 0) - Number(record.truyThuKhac || 0);
  const currentDttt = Math.max(0, baseDttt - numTruKhac + numTruyThuKhac);

  // Mục 14: Tổng tiền thực thu = Mục 6 (Doanh thu thực tế) - Mục 26 - Mục 28 - Mục 29 - Mục 37 - Mục 40
  const veViTipGSM = numVeViTipGsm;
  const kmGSM = Number(record.truKhuyenMaiGsm || 0);
  const kmAppKH = Number(record.truKhuyenMaiAppKhach || 0);
  const truTraTruocTraSau = Number(record.truTraTruocTraSau || 0);
  const veViVNP = Number(record.veViVnpay || 0);
  const tongCacKhoanTruVaoThucThu = veViTipGSM + kmGSM + kmAppKH + truTraTruocTraSau + veViVNP;
  const tongCacKhoanTruVaoThucThuGoc = veViTipGsmGoc + kmGSM + kmAppKH + truTraTruocTraSau + veViVNP;

  const currentThucThu = currentDttt - tongCacKhoanTruVaoThucThu;
  const baseThucThu = baseDttt - tongCacKhoanTruVaoThucThuGoc;

  const isMandatoryNote = numTruKhac > 0 || numTruyThuKhac > 0;

  const handleSave = async () => {
    setErrorMsg('');
    setSuccessMsg('');

    // Kiểm tra quy định: Bắt buộc nhập ghi chú khi có khoản trừ khác hoặc truy thu khác
    if (isMandatoryNote && !ghiChu.trim()) {
      setErrorMsg('Bắt buộc phải nhập "12. Ghi chú" khi chỉnh sửa "30. Trừ khác" hoặc "33. Truy thu khác"!');
      return;
    }

    try {
      setIsSubmitting(true);
      const res = await fetch('/api/checker/tong-hop-doanh-thu/dieu-chinh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ngayChecker: record.ngayChecker,
          bienSo: record.bienSo,
          soHieu: record.soHieu,
          maTaiXe: record.maTaiXe,
          hoTenTaiXe: record.hoTenTaiXe,
          truKhac: numTruKhac,
          truyThuKhac: numTruyThuKhac,
          tienXang: numTienXang,
          tienVeViTipGsmApDung: null,
          ghiChu: ghiChu.trim(),
          baiXe: baiXe.trim(),
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Không thể lưu thông tin điều chỉnh');
      }

      setSuccessMsg('Đã lưu thành công điều chỉnh và ghi chú!');
      await onSuccess();
      setTimeout(() => {
        onClose();
      }, 700);
    } catch (err: any) {
      setErrorMsg(err.message || 'Lỗi khi lưu dữ liệu');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden transform transition-all"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-linear-to-r from-slate-900 via-slate-800 to-indigo-950 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center border border-white/15 text-emerald-400 shadow-inner">
              <Calculator size={22} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold tracking-tight text-white">
                  Chi Tiết Tổng Hợp Doanh Thu Ca Xe
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-[#8BC34A] text-slate-950">
                  {record.soHieu || '—'}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-400 text-amber-950 font-mono">
                  {record.bienSo}
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5 flex items-center gap-2">
                <span className="flex items-center gap-1">
                  <Calendar size={13} className="text-slate-400" />
                  Ngày checker: <strong className="text-white">{record.ngayChecker ? formatDateOnlyVN(record.ngayChecker) : '—'}</strong>
                </span>
                <span>•</span>
                <span>{record.tenCongTy}</span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto space-y-5 text-slate-700 text-xs">
          {/* 4 Cards Thống Kê Tổng Quan */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {/* 6. Doanh thu thực tế */}
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3">
              <div className="text-[11px] text-emerald-800 font-bold uppercase tracking-wider flex items-center justify-between">
                <span>6. Doanh thu thực tế</span>
                <DollarSign size={14} className="text-emerald-600" />
              </div>
              <div className="text-base sm:text-lg font-black font-mono text-emerald-950 mt-1">
                {formatCurrencyVN(currentDttt)}
              </div>
              <div className="text-[10px] text-emerald-700 mt-0.5">
                Gốc: {formatCurrencyVN(baseDttt)}
                {numTruKhac > 0 || numTruyThuKhac > 0 ? (
                  <span>
                    {' '}(
                    {numTruKhac > 0 ? `-${formatCurrencyVN(numTruKhac)}` : ''}
                    {numTruyThuKhac > 0 ? ` +${formatCurrencyVN(numTruyThuKhac)}` : ''}
                    )
                  </span>
                ) : null}
              </div>
            </div>

            {/* 14. Tổng tiền thực thu */}
            <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3">
              <div className="text-[11px] text-blue-800 font-bold uppercase tracking-wider flex items-center justify-between">
                <span>14. Thực thu</span>
                <Activity size={14} className="text-blue-600" />
              </div>
              <div className="text-base sm:text-lg font-black font-mono text-blue-950 mt-1">
                {formatCurrencyVN(currentThucThu)}
              </div>
              <div className="text-[10px] text-blue-700 mt-0.5">
                Gốc: {formatCurrencyVN(baseThucThu)}
                {numTruKhac > 0 || numTruyThuKhac > 0 ? (
                  <span>
                    {' '}(
                    {numTruKhac > 0 ? `-${formatCurrencyVN(numTruKhac)}` : ''}
                    {numTruyThuKhac > 0 ? ` +${formatCurrencyVN(numTruyThuKhac)}` : ''}
                    )
                  </span>
                ) : null}
              </div>
            </div>

            {/* 10. Tổng khoản trừ */}
            <div className="bg-rose-50/70 border border-rose-200 rounded-xl p-3">
              <div className="text-[11px] text-rose-800 font-bold uppercase tracking-wider flex items-center justify-between">
                <span>10. Tổng khoản trừ</span>
                <TrendingDown size={14} className="text-rose-600" />
              </div>
              <div className="text-base sm:text-lg font-black font-mono text-rose-950 mt-1">
                {formatCurrencyVN(currentTongKhoanTru)}
              </div>
              <div className="text-[10px] text-rose-700 mt-0.5">
                Gốc: {formatCurrencyVN(tongKhoanTruGoc)} + Trừ khác
              </div>
            </div>

            {/* 11. Tổng khoản truy thu */}
            <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3">
              <div className="text-[11px] text-amber-800 font-bold uppercase tracking-wider flex items-center justify-between">
                <span>11. Tổng truy thu</span>
                <TrendingUp size={14} className="text-amber-600" />
              </div>
              <div className="text-base sm:text-lg font-black font-mono text-amber-950 mt-1">
                {formatCurrencyVN(currentTongKhoanTruyThu)}
              </div>
              <div className="text-[10px] text-amber-700 mt-0.5">
                Gốc: {formatCurrencyVN(tongKhoanTruyThuGoc)} + TT khác
              </div>
            </div>
          </div>

          {/* Hộp Giải Thích Công Thức Trực Quan: Áp dụng vào Mục 6 & Mục 14 */}
          <div className="bg-gradient-to-r from-emerald-50/90 via-teal-50/80 to-blue-50/90 border border-emerald-200/90 rounded-xl p-3 space-y-2 shadow-2xs">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <Calculator size={15} className="text-emerald-700 shrink-0" />
              <span>Cơ Chế Tính Toán Trực Tiếp Vào Mục 6 &amp; Mục 14:</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
              <div className="bg-white/90 p-2.5 rounded-lg border border-emerald-200/80 shadow-2xs">
                <div className="font-extrabold text-emerald-950 flex items-center justify-between">
                  <span>6. DOANH THU THỰC TẾ:</span>
                  <span className="font-mono text-emerald-800 text-xs">{formatCurrencyVN(currentDttt)}</span>
                </div>
                <div className="text-[10.5px] text-slate-600 mt-1 space-y-0.5 leading-relaxed">
                  <div>= Doanh thu ca gốc ({formatCurrencyVN(baseDttt)})</div>
                  <div className="text-rose-700 font-semibold">• Trừ Mục 30 (Trừ khác): -{formatCurrencyVN(numTruKhac)}</div>
                  <div className="text-amber-800 font-semibold">• Cộng Mục 33 (Truy thu khác): +{formatCurrencyVN(numTruyThuKhac)}</div>
                </div>
              </div>

              <div className="bg-white/90 p-2.5 rounded-lg border border-blue-200/80 shadow-2xs">
                <div className="font-extrabold text-blue-950 flex items-center justify-between">
                  <span>14. TỔNG TIỀN THỰC THU:</span>
                  <span className="font-mono text-blue-800 text-xs">{formatCurrencyVN(currentThucThu)}</span>
                </div>
                <div className="text-[10.5px] text-slate-600 mt-1 space-y-0.5 leading-relaxed">
                  <div>= 6. Doanh thu thực tế ({formatCurrencyVN(currentDttt)})</div>
                  <div>- Tiền về ví &amp; Tip GSM (26): {formatCurrencyVN(veViTipGSM)}</div>
                  <div>- Trừ KM GSM (28), KM App KH (29: {formatCurrencyVN(kmAppKH)}) &amp; VNPAY (40): {formatCurrencyVN(kmGSM + kmAppKH + veViVNP)}</div>
                </div>
              </div>
            </div>
          </div>

          {/* Thông tin phương tiện & tài xế */}
          <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5 space-y-2">
            <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5 border-b border-slate-200 pb-2">
              <User size={14} className="text-indigo-600" />
              <span>Thông Tin Xe &amp; Tài Xế Hoạt Động Trong Ca</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-y-2 gap-x-4 text-[11px]">
              <div>
                <span className="text-slate-500">Lái xe:</span>{' '}
                <strong className="text-slate-800">{record.hoTenMaNhanVien || record.laiXeDisplay || '—'}</strong>
              </div>
              <div>
                <span className="text-slate-500">Bãi xe / Đội xe (34):</span>{' '}
                <strong className="text-indigo-700">{baiXe || record.baiXe || '—'}</strong>
              </div>
              <div>
                <span className="text-slate-500">Loại hình HT (19):</span>{' '}
                <strong className="text-slate-800">{record.loaiHinhHopTac || '—'}</strong>
              </div>
              <div>
                <span className="text-slate-500">Trạng thái ca (45):</span>{' '}
                <span className={`inline-flex px-1.5 py-0.5 rounded font-bold text-[10px] ${
                  record.trangThaiCa?.includes('Xuống') ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                }`}>
                  {record.trangThaiCa || '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-500">Tổng cuốc (7):</span>{' '}
                <strong className="text-slate-900">{record.tongCuocXe || 0} cuốc</strong>
              </div>
              <div>
                <span className="text-slate-500">Hợp đồng (17):</span>{' '}
                <strong className="text-slate-800">{record.soCuocHopDong || 0}</strong>
              </div>
              <div>
                <span className="text-slate-500">Xanh SM (18):</span>{' '}
                <strong className="text-emerald-700">{record.soCuocGsm || 0}</strong>
              </div>
              <div>
                <span className="text-slate-500">App KH (41):</span>{' '}
                <strong className="text-indigo-700">{record.soCuocAppKhach || 0}</strong>
              </div>
              <div>
                <span className="text-slate-500">KM vận doanh (8):</span>{' '}
                <strong className="text-slate-800 font-mono">{formatNumberVN(record.tongKmVanDoanh, 1)} km</strong>
              </div>
              <div>
                <span className="text-slate-500">KM có khách (9):</span>{' '}
                <strong className="text-blue-900 font-mono">{formatNumberVN(record.kmCoKhach, 1)} km</strong>
              </div>
              <div>
                <span className="text-slate-500">KM rỗng (13):</span>{' '}
                <strong className="text-slate-700 font-mono">{formatNumberVN(record.kmRong, 1)} km</strong>
              </div>
              <div>
                <span className="text-slate-500">Hình thức KD (36):</span>{' '}
                <strong className="text-slate-700">{record.hinhThucKinhDoanh || '—'}</strong>
              </div>
            </div>

            {/* Mục 34: Khai báo Đội xe ngay trong Tổng Hợp Doanh Thu */}
            {(() => {
              const ctyUpper = (record.tenCongTy || '').toUpperCase();
              const shUpper = (record.soHieu || '').trim().toUpperCase();
              const isCnAg = shUpper.startsWith('AG') || ctyUpper.startsWith('CN-') || ctyUpper.startsWith('CN_') || ctyUpper.startsWith('CHI NHÁNH');
              const isRg = !isCnAg && (ctyUpper.includes('RẠCH GIÁ') || shUpper.startsWith('RG') || shUpper.startsWith('KG') || shUpper.startsWith('TH'));
              const isPq = ctyUpper.includes('PHÚ QUỐC') || ctyUpper.includes('PHU QUOC') || shUpper.startsWith('PQ');
              const isCheckerMissingDoiXe = (isRg || isPq) && (record.loaiHinhChecker || '').toUpperCase() === 'CHECKER' && !baiXe.trim();
              const quickTeams = isRg
                ? ['Kiên Giang Rạch Giá', 'Kiên Giang Hà Tiên']
                : isPq
                ? ['67Ha', 'Phương Vy', 'Trung Hậu', 'Phú Quốc']
                : ['Kiên Giang Rạch Giá', 'Kiên Giang Hà Tiên', '67Ha', 'Phương Vy', 'Trung Hậu', 'Cà Mau', 'An Giang', 'Bạc Liêu', 'Vĩnh Long', 'Cần Thơ'];

              return (
                <div className={`mt-2 pt-2.5 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                  isCheckerMissingDoiXe ? 'border-rose-300 bg-rose-50/70 p-2.5 rounded-lg' : 'border-slate-200/80'
                }`}>
                  <div className="space-y-0.5">
                    <label className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <MapPin size={14} className={isCheckerMissingDoiXe ? 'text-rose-600' : 'text-indigo-600'} />
                      <span>34. Khai báo Đội xe:</span>
                      {isCheckerMissingDoiXe && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-300 text-[10px] font-extrabold">
                          Bắt buộc khai báo để chốt doanh thu
                        </span>
                      )}
                    </label>
                    <p className="text-[10.5px] text-slate-500">
                      Chọn nhanh hoặc nhập Đội xe cho lái xe / xe này (tự động đồng bộ vào danh mục Đội xe tài xế).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {quickTeams.map((team) => (
                      <button
                        key={team}
                        type="button"
                        onClick={() => setBaiXe(team)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                          baiXe.trim() === team
                            ? 'bg-indigo-600 text-white border-indigo-700 shadow-2xs'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-indigo-50 hover:border-indigo-300'
                        }`}
                      >
                        {team}
                      </button>
                    ))}
                    <input
                      type="text"
                      value={baiXe}
                      onChange={(e) => setBaiXe(e.target.value)}
                      placeholder="Hoặc nhập tên Đội xe..."
                      className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-bold text-indigo-950 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 w-44"
                    />
                  </div>
                </div>
              );
            })()}
          </div>

          {/* 2 Khung chính: Mục 30 Trừ khác & Mục 33 Truy thu khác */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* KHUNG MỤC 10 & 30: TRỪ */}
            <div className="border border-rose-200 bg-rose-50/20 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-rose-200/70 pb-2">
                <div className="flex items-center gap-1.5 font-bold text-rose-950 text-xs">
                  <TrendingDown size={15} className="text-rose-600" />
                  <span>10. CÁC KHOẢN TRỪ DOANH THU</span>
                </div>
                <span className="font-mono font-black text-rose-900 text-xs">
                  = {formatCurrencyVN(currentTongKhoanTru)}
                </span>
              </div>

              {/* Các khoản trừ tự động */}
              <div className="space-y-1.5 text-[11px] text-slate-600">
                <div className="flex justify-between py-0.5 border-b border-slate-100">
                  <span>20. Trừ chênh lệch HĐ/Tour + KM BV:</span>
                  <span className="font-mono text-slate-800 font-semibold">{formatCurrencyVN(truChenhLechHD)}</span>
                </div>
                <div className="flex justify-between py-0.5 border-b border-slate-100">
                  <span>21. Trừ cụp cò (lỗi thiết bị / công vụ):</span>
                  <span className="font-mono text-slate-800 font-semibold">{formatCurrencyVN(truCupCo)}</span>
                </div>
                <div className="flex justify-between py-0.5 border-b border-slate-100">
                  <span>22. Trừ App khách hàng (ĐH &gt; App):</span>
                  <span className="font-mono text-slate-800 font-semibold">{formatCurrencyVN(truAppKH)}</span>
                </div>
                <div className="flex justify-between py-0.5 border-b border-slate-100">
                  <span>27. Trừ cuốc quá 5h sáng:</span>
                  <span className="font-mono text-slate-800 font-semibold">{formatCurrencyVN(truQua5h)}</span>
                </div>
                <div className="flex justify-between py-0.5 border-b border-slate-100">
                  <span>35. Trừ App Xanh SM (ĐH &gt; Total Fee):</span>
                  <span className="font-mono text-slate-800 font-semibold">{formatCurrencyVN(truAppXSM)}</span>
                </div>
                <div className="flex justify-between py-0.5 border-b border-slate-100">
                  <span>39. Trừ App VNPAY (ĐH &gt; VNPAY):</span>
                  <span className="font-mono text-slate-800 font-semibold">{formatCurrencyVN(truAppVNP)}</span>
                </div>
              </div>

              {/* Ô NHẬP: MỤC 30 TRỪ KHÁC */}
              <div className="pt-2 border-t border-rose-200">
                <label className="block text-xs font-bold text-rose-900 mb-1 flex items-center justify-between">
                  <span>30. Trừ khác (Nhập thủ công):</span>
                  <span className="text-[10px] text-rose-700 font-bold">Cộng Mục 10 • Giảm Mục 6 &amp; 14</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formatNumericInputVN(truKhac)}
                    onChange={(e) => setTruKhac(parseNumericInputVN(e.target.value))}
                    placeholder="0"
                    className="w-full pl-3 pr-10 py-2 border-2 border-rose-300 rounded-lg text-sm font-mono font-bold text-rose-950 focus:border-rose-500 focus:ring-rose-200 bg-white"
                  />
                  <span className="absolute right-3 top-2.5 text-xs text-rose-600 font-semibold font-mono">
                    đ
                  </span>
                </div>
                {/* Gợi ý nút chọn nhanh */}
                <div className="flex items-center gap-1.5 mt-1.5">
                  <span className="text-[10px] text-slate-500">Nhanh:</span>
                  {[0, 20000, 50000, 100000, 200000].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setTruKhac(String(v))}
                      className="px-1.5 py-0.5 text-[10px] bg-white border border-rose-200 hover:bg-rose-100 text-rose-800 rounded font-mono transition-colors cursor-pointer"
                    >
                      {v === 0 ? '0' : `+${v / 1000}k`}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* KHUNG MỤC 11 & 33: TRUY THU */}
            <div className="border border-amber-200 bg-amber-50/20 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-amber-200/70 pb-2">
                <div className="flex items-center gap-1.5 font-bold text-amber-950 text-xs">
                  <TrendingUp size={15} className="text-amber-600" />
                  <span>11. CÁC KHOẢN TRUY THU</span>
                </div>
                <span className="font-mono font-black text-amber-900 text-xs">
                  = {formatCurrencyVN(currentTongKhoanTruyThu)}
                </span>
              </div>

              {/* Các khoản truy thu tự động */}
              <div className="space-y-1.5 text-[11px] text-slate-600">
                <div className="flex justify-between py-0.5 border-b border-slate-100">
                  <span>23. Truy thu KM hợp đồng:</span>
                  <span className="font-mono text-slate-800 font-semibold">{formatCurrencyVN(truyThuKmHD)}</span>
                </div>
                <div className="flex justify-between py-0.5 border-b border-slate-100">
                  <span>24. Truy thu App Xanh SM (Fee &gt; ĐH):</span>
                  <span className="font-mono text-slate-800 font-semibold">{formatCurrencyVN(truyThuAppXSM)}</span>
                </div>
                <div className="flex justify-between py-0.5 border-b border-slate-100">
                  <span>25. Truy thu App khách hàng (App &gt; ĐH):</span>
                  <span className="font-mono text-slate-800 font-semibold">{formatCurrencyVN(truyThuAppKH)}</span>
                </div>
                <div className="flex justify-between py-0.5 border-b border-slate-100">
                  <span>31. Truy thu thực thu (lái xe nhập sai):</span>
                  <span className="font-mono text-slate-800 font-semibold">{formatCurrencyVN(truyThuThucThu)}</span>
                </div>
                <div className="flex justify-between py-0.5 border-b border-slate-100">
                  <span>32. Truy thu giờ chờ vượt quy định:</span>
                  <span className="font-mono text-slate-800 font-semibold">{formatCurrencyVN(truyThuGioCho)}</span>
                </div>
                <div className="flex justify-between py-0.5 border-b border-slate-100">
                  <span>38. Truy thu App VNPAY (VNPAY &gt; ĐH):</span>
                  <span className="font-mono text-slate-800 font-semibold">{formatCurrencyVN(truyThuAppVNP)}</span>
                </div>
              </div>

              {/* Ô NHẬP: MỤC 33 TRUY THU KHÁC */}
              <div className="pt-2 border-t border-amber-200">
                <label className="block text-xs font-bold text-amber-900 mb-1 flex items-center justify-between">
                  <span>33. Truy thu khác (Nhập thủ công):</span>
                  <span className="text-[10px] text-amber-800 font-bold">Cộng Mục 11 • Tăng Mục 6 &amp; 14</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formatNumericInputVN(truyThuKhac)}
                    onChange={(e) => setTruyThuKhac(parseNumericInputVN(e.target.value))}
                    placeholder="0"
                    className="w-full pl-3 pr-10 py-2 border-2 border-amber-300 rounded-lg text-sm font-mono font-bold text-amber-950 focus:border-amber-500 focus:ring-amber-200 bg-white"
                  />
                  <span className="absolute right-3 top-2.5 text-xs text-amber-700 font-semibold font-mono">
                    đ
                  </span>
                </div>
                {/* Gợi ý nút chọn nhanh */}
                <div className="flex items-center gap-1.5 mt-1.5">
                  <span className="text-[10px] text-slate-500">Nhanh:</span>
                  {[0, 20000, 50000, 100000, 200000].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setTruyThuKhac(String(v))}
                      className="px-1.5 py-0.5 text-[10px] bg-white border border-amber-200 hover:bg-amber-100 text-amber-900 rounded font-mono transition-colors cursor-pointer"
                    >
                      {v === 0 ? '0' : `+${v / 1000}k`}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* CÁC KHOẢN TRỪ TRỰC TIẾP VÀO MỤC 14 (TỔNG TIỀN THỰC THU) */}
          <div className="border border-emerald-200/90 bg-emerald-50/20 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between border-b border-emerald-200/60 pb-2">
              <div className="flex items-center gap-1.5 font-bold text-emerald-950 text-xs">
                <Wallet size={14} className="text-emerald-700" />
                <span>CÁC KHOẢN TRỪ VÀO 14. TỔNG TIỀN THỰC THU</span>
              </div>
              <span className="font-mono font-black text-emerald-900 text-xs">
                = -{formatCurrencyVN(tongCacKhoanTruVaoThucThu)}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-[11px] text-slate-700">
              <div className="flex justify-between items-center p-2 bg-white rounded-lg border border-slate-100 shadow-2xs">
                <span className="text-slate-600" title="Chỉ chỉnh sửa tại tab Cuốc xe Xanh SM">
                  26. Tiền về ví &amp; Tip GSM:
                </span>
                <span className="font-mono font-bold text-slate-900">{formatCurrencyVN(veViTipGSM)}</span>
              </div>
              <div className="flex justify-between p-2 bg-white rounded-lg border border-slate-100 shadow-2xs">
                <span className="text-slate-600">28. Trừ KM GSM:</span>
                <span className="font-mono font-bold text-slate-900">{formatCurrencyVN(kmGSM)}</span>
              </div>
              <div className={`flex justify-between p-2 rounded-lg border shadow-2xs ${kmAppKH > 0 ? 'bg-rose-50 border-rose-300 text-rose-950 font-bold' : 'bg-white border-slate-100'}`}>
                <span className={kmAppKH > 0 ? 'text-rose-900' : 'text-slate-600'}>29. Trừ KM APP KH:</span>
                <span className={`font-mono ${kmAppKH > 0 ? 'text-rose-700 font-extrabold' : 'text-slate-900 font-bold'}`}>
                  {formatCurrencyVN(kmAppKH)}
                </span>
              </div>
              <div className="flex justify-between p-2 bg-white rounded-lg border border-slate-100 shadow-2xs">
                <span className="text-slate-600">37. Trừ trước/sau:</span>
                <span className="font-mono font-bold text-slate-900">{formatCurrencyVN(truTraTruocTraSau)}</span>
              </div>
              <div className="flex justify-between p-2 bg-white rounded-lg border border-slate-100 shadow-2xs">
                <span className="text-slate-600">40. Trừ ví VNPAY:</span>
                <span className="font-mono font-bold text-slate-900">{formatCurrencyVN(veViVNP)}</span>
              </div>
              <div className="flex justify-between p-2 bg-emerald-100/70 border border-emerald-300 rounded-lg text-emerald-950 font-extrabold shadow-2xs">
                <span>14. Thực thu sau trừ:</span>
                <span className="font-mono text-emerald-900">{formatCurrencyVN(currentThucThu)}</span>
              </div>
            </div>
          </div>

          {/* MỤC 52: TIỀN XĂNG (NHẬP THỦ CÔNG) */}
          <div className="border border-amber-200/90 bg-linear-to-r from-amber-50/40 via-orange-50/30 to-amber-50/40 rounded-xl p-3.5 space-y-2.5 shadow-2xs">
            <div className="flex items-center justify-between border-b border-amber-200/60 pb-2">
              <div className="flex items-center gap-1.5 font-bold text-amber-950 text-xs">
                <Fuel size={15} className="text-amber-600" />
                <span>52. TIỀN XĂNG (NHẬP THỦ CÔNG)</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-amber-800">Khoản tiền xăng:</span>
                <span className="font-mono font-black text-amber-900 text-xs">
                  {formatCurrencyVN(numTienXang)}
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <div className="relative flex-1">
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatNumericInputVN(tienXang)}
                  onChange={(e) => setTienXang(parseNumericInputVN(e.target.value))}
                  placeholder="0"
                  className="w-full pl-3 pr-10 py-2 border-2 border-amber-300 rounded-lg text-sm font-mono font-bold text-amber-950 focus:border-amber-500 focus:ring-amber-200 bg-white"
                />
                <span className="absolute right-3 top-2.5 text-xs text-amber-700 font-semibold font-mono">
                  đ
                </span>
              </div>

              {/* Nút chọn nhanh */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] text-slate-500 shrink-0">Nhanh:</span>
                {[0, 100000, 200000, 300000, 500000, 700000, 1000000].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setTienXang(String(v))}
                    className={`px-2 py-1 text-[11px] rounded font-mono transition-colors cursor-pointer border ${
                      numTienXang === v
                        ? 'bg-amber-500 text-white border-amber-600 font-bold shadow-2xs'
                        : 'bg-white border-amber-200 hover:bg-amber-100 text-amber-900'
                    }`}
                  >
                    {v === 0 ? '0' : `+${v / 1000}k`}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-[10.5px] text-slate-500">
              * Khoản tiền xăng này sẽ được lưu và đồng bộ trực tiếp vào bảng Tổng Hợp Doanh Thu và tab Phiếu Checker (ShiftWorks - Cột 52).
            </p>
          </div>

          {/* Ô NHẬP MỤC 12: GHI CHÚ BẮT BUỘC KHI CÓ ĐIỀU CHỈNH */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <label className="block text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <FileText size={15} className="text-indigo-600" />
                <span>12. Ghi chú giải trình (Hiển thị tại Mục 12. GHI CHÚ)</span>
                {isMandatoryNote && (
                  <span className="text-rose-600 font-bold text-[11px]">* (Bắt buộc phải nhập)</span>
                )}
              </label>
              {isMandatoryNote && (
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800">
                  Có chỉnh sửa Trừ khác / Truy thu khác
                </span>
              )}
            </div>

            {record.ghiChuTuDong && (
              <div className="p-2.5 rounded-lg bg-amber-50/90 border border-amber-200 text-[11px] text-amber-950 space-y-1">
                <div className="font-bold text-amber-900 flex items-center gap-1.5">
                  <span>📌 Ghi chú tự động từ Sửa tiền về ví GSM &amp; Sửa hợp đồng (đã gộp vào Mục 12):</span>
                </div>
                <div className="font-medium text-slate-800 leading-relaxed pl-1">
                  {record.ghiChuTuDong}
                </div>
              </div>
            )}

            <textarea
              rows={3}
              value={ghiChu}
              onChange={(e) => {
                setGhiChu(e.target.value);
                if (errorMsg) setErrorMsg('');
              }}
              placeholder={
                isMandatoryNote
                  ? 'Bắt buộc nhập lý do trừ khác hoặc truy thu khác...'
                  : 'Ghi chú thêm cho ca xe này (tùy chọn)...'
              }
              className={`w-full p-2.5 border rounded-lg text-xs leading-relaxed focus:ring-2 focus:outline-hidden bg-white ${
                isMandatoryNote && !ghiChu.trim()
                  ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
                  : 'border-slate-300 focus:border-indigo-500 focus:ring-indigo-100'
              }`}
            />
            {isMandatoryNote && !ghiChu.trim() && (
              <p className="text-[11px] text-rose-600 font-medium flex items-center gap-1">
                <AlertTriangle size={12} />
                Bạn phải nhập lý do giải trình vào ô ghi chú trước khi bấm Lưu thay đổi.
              </p>
            )}
          </div>

          {/* Thông báo lỗi / thành công */}
          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
              <AlertTriangle size={16} className="shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
              <CheckCircle2 size={16} className="shrink-0 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between shrink-0">
          <div className="text-[11px] text-slate-500">
            {isMandatoryNote ? (
              <span className="text-emerald-800 font-semibold">
                * Thay đổi sẽ tự động áp dụng trực tiếp vào Mục 6 (Doanh thu thực tế), Mục 14 (Tổng tiền thực thu), Mục 10 (Tổng trừ) &amp; Mục 11 (Tổng truy thu).
              </span>
            ) : (
              <span>Có thể click vào bất kỳ dòng nào trên bảng để mở chi tiết này.</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSubmitting}
              className="px-5 py-2 text-xs font-bold text-white bg-linear-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 rounded-lg shadow-sm flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Đang lưu...</span>
                </>
              ) : (
                <>
                  <Save size={14} />
                  <span>Lưu Thay Đổi</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
