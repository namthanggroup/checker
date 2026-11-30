'use client';

import React, { useState, useEffect } from 'react';
import { CuocXeDongHoRecord } from '@/types/checker';
import { tinhToanTruyThuHopDong } from '@/lib/checkerHopDongCalc';
import {
  FileText,
  X,
  Search,
  CheckCircle2,
  AlertCircle,
  Clock,
  Coins,
  ArrowRight,
  RefreshCw,
  Trash2,
  Car,
} from 'lucide-react';

import { formatDateTimeWithSecondsVN } from '@/lib/dateTimeUtils';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  cuocXe: CuocXeDongHoRecord | null;
  onSuccess: () => void;
}

export default function GanHopDongModal({ isOpen, onClose, cuocXe, onSuccess }: Props) {
  const [maHopDongInput, setMaHopDongInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [suggestedHds, setSuggestedHds] = useState<any[]>([]);
  const [selectedHd, setSelectedHd] = useState<any | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (isOpen && cuocXe) {
      setMaHopDongInput(cuocXe.maHopDong || '');
      setSelectedHd(null);
      setMessage(null);
      fetchSuggestedHopDong();
    }
  }, [isOpen, cuocXe]);

  const fetchSuggestedHopDong = async (search = '') => {
    if (!cuocXe) return;
    try {
      setLoading(true);
      const params = new URLSearchParams();
      params.set('soTai', cuocXe.soHieu || cuocXe.soTai || '');
      if (cuocXe.caDoiSoat) {
        params.set('ngay', cuocXe.caDoiSoat);
      } else if (cuocXe.batDau) {
        const d = new Date(cuocXe.batDau);
        if (!isNaN(d.getTime())) {
          const y = d.getFullYear();
          const m = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          params.set('ngay', `${y}-${m}-${day}`);
        } else {
          params.set('ngay', cuocXe.batDau.slice(0, 10));
        }
      }
      if (search) {
        params.set('search', search);
      }

      const res = await fetch(`/api/checker/gan-hop-dong?${params.toString()}`);
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setSuggestedHds(json.data);
        if (cuocXe.maHopDong) {
          const match = json.data.find((h: any) => h.maHopDong === cuocXe.maHopDong);
          if (match) setSelectedHd(match);
        }
      }
    } catch (err: any) {
      console.error('Lỗi tải danh sách gợi ý hợp đồng:', err);
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen || !cuocXe) return null;

  // Tính toán preview
  const kmThucTe = Number(cuocXe.kmCoKhach || 0);
  const thoiGianChoThucTe = Number(cuocXe.thoiGianCho || 0);
  const thanhTienDongHo = Number(cuocXe.thanhTien || 0);

  const previewHd = selectedHd || (maHopDongInput.trim() ? {
    maHopDong: maHopDongInput.trim(),
    giaHopDong: cuocXe.giaHopDong || 0,
    kmQuyDinh: cuocXe.kmQuyDinh,
    gioChoQuyDinh: cuocXe.gioChoQuyDinh,
    soCho: cuocXe.soCho || '5',
  } : null);

  const previewCalc = tinhToanTruyThuHopDong({
    thanhTienDongHo,
    kmThucTe,
    thoiGianChoThucTe,
    batDau: (cuocXe as any).ckBatDau || cuocXe.batDau || previewHd?.thoiGianBatDau,
    ketThuc: (cuocXe as any).ckKetThuc || cuocXe.ketThuc || previewHd?.thoiGianKetThuc,
    thucThu: cuocXe.thucThu != null ? Number(cuocXe.thucThu) : null,
    hopDong: previewHd ? {
      maHopDong: previewHd.maHopDong,
      giaHopDong: Number(previewHd.giaHopDong || 0),
      kmQuyDinh: previewHd.kmQuyDinh != null ? Number(previewHd.kmQuyDinh) : null,
      gioChoQuyDinh: previewHd.gioChoQuyDinh != null ? Number(previewHd.gioChoQuyDinh) : null,
      soCho: previewHd.soCho,
      khachDoiTuong: previewHd.khachDoiTuong,
      thoiGianBatDau: previewHd.thoiGianBatDau,
      thoiGianKetThuc: previewHd.thoiGianKetThuc,
      soTai: previewHd.soTai || (cuocXe as any).soTai || cuocXe.soHieu,
      khuVuc: previewHd.khuVuc,
    } : null,
  });

  const handleSelectSuggested = (hd: any) => {
    setSelectedHd(hd);
    setMaHopDongInput(hd.maHopDong);
  };

  const handleSave = async (maHd: string | null) => {
    try {
      setSaving(true);
      setMessage(null);
      const res = await fetch('/api/checker/gan-hop-dong', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cuocDongHoId: cuocXe.id,
          maHopDong: maHd,
        }),
      });
      const json = await res.json();
      if (json.success) {
        setMessage({ type: 'success', text: json.message || 'Thao tác thành công!' });
        setTimeout(() => {
          onSuccess();
          onClose();
        }, 800);
      } else {
        setMessage({ type: 'error', text: json.error || 'Có lỗi xảy ra khi gán hợp đồng' });
      }
    } catch (err: any) {
      setMessage({ type: 'error', text: err?.message || 'Lỗi kết nối máy chủ' });
    } finally {
      setSaving(false);
    }
  };

  const formatCurrency = (val: number | null | undefined) => {
    if (val == null) return '0 đ';
    return Number(val).toLocaleString('vi-VN') + ' đ';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 backdrop-blur-xs p-4 animate-in fade-in duration-200 font-main">
      <div className="bg-white border border-slate-200/90 rounded-2xl w-full max-w-4xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 bg-gradient-to-r from-[#F4F9EE] via-white to-white flex items-center justify-between flex-none">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-[#8BC34A]/20 text-[#33691E] border border-[#8BC34A]/30 shadow-2xs">
              <FileText size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900 font-heading tracking-tight">
                  Gán Hợp Đồng Vào Cuốc Xe Đồng Hồ
                </h3>
                <span className="font-mono text-xs px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 font-bold">
                  #{cuocXe.id}
                </span>
              </div>
              <p className="text-xs text-slate-500 font-main">
                Tự gán ID hợp đồng thủ công & tự động tính truy thu vượt KM, giờ chờ
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg hover:bg-slate-100 transition cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {message && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                message.type === 'success'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-rose-50 border-rose-300 text-rose-800'
              }`}
            >
              <div className="flex items-center gap-2">
                <span>{message.type === 'success' ? '✓' : '⚠️'}</span>
                <span className="font-semibold">{message.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setMessage(null)}
                className="text-xs opacity-70 hover:opacity-100 cursor-pointer font-bold"
              >
                ✕
              </button>
            </div>
          )}

          {/* Thông tin cuốc xe thô hiện tại - Brand card */}
          <div className="bg-[#F4F9EE]/70 border border-[#C5E1A5]/60 rounded-xl p-3.5">
            <div className="text-[11px] font-bold text-[#33691E] uppercase tracking-wider mb-2 flex items-center justify-between">
              <span>Thông tin cuốc xe đồng hồ</span>
              <span className="text-slate-500 font-mono font-medium">Cuốc #{cuocXe.id}</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <span className="text-slate-500 text-[11px] block">Số hiệu / Tài:</span>
                <span className="font-bold text-slate-900 font-mono text-[12px] bg-amber-100 text-amber-900 px-1.5 py-0.2 rounded border border-amber-300 inline-block mt-0.5">
                  {cuocXe.soHieu || cuocXe.soTai}
                </span>
              </div>
              <div>
                <span className="text-slate-500 text-[11px] block">Biển số:</span>
                <span className="font-bold text-slate-800 font-mono text-[12px] block mt-0.5">
                  {cuocXe.bienSo || cuocXe.bienKiemSoat || '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 text-[11px] block">Bắt đầu:</span>
                <span className="text-slate-700 text-[11px] font-mono block mt-0.5">
                  {formatDateTimeWithSecondsVN(cuocXe.batDau)}
                </span>
              </div>
              <div>
                <span className="text-slate-500 text-[11px] block">Km đồng hồ:</span>
                <span className="font-bold text-emerald-800 font-mono text-[12px] block mt-0.5">
                  {kmThucTe} km
                </span>
              </div>
              <div>
                <span className="text-slate-500 text-[11px] block">Thời gian chờ:</span>
                <span className="font-bold text-amber-800 font-mono text-[12px] block mt-0.5">
                  {thoiGianChoThucTe} phút
                </span>
              </div>
              <div>
                <span className="text-slate-500 text-[11px] block">Thành tiền thô:</span>
                <span className="font-bold text-blue-700 font-mono text-[12px] block mt-0.5">
                  {formatCurrency(thanhTienDongHo)}
                </span>
              </div>
              <div className="col-span-2">
                <span className="text-slate-500 text-[11px] block">Hợp đồng hiện tại:</span>
                {cuocXe.maHopDong ? (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-[#8BC34A]/20 text-[#2E6815] border border-[#8BC34A]/40 mt-0.5">
                    {cuocXe.maHopDong}
                    <span className="text-[10px] font-normal text-slate-600">
                      ({cuocXe.isManualHopDong ? 'Thủ công' : 'Tự động'})
                    </span>
                  </span>
                ) : (
                  <span className="text-slate-400 italic text-[11px] mt-0.5 block">
                    Chưa có hợp đồng gán kèm
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Ô nhập mã hợp đồng thủ công */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider">
              Nhập mã hợp đồng / tour cần gán
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={maHopDongInput}
                onChange={(e) => {
                  setMaHopDongInput(e.target.value);
                  setSelectedHd(null);
                }}
                placeholder="Ví dụ: 2a621f83-31b772ed..."
                className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#8BC34A] focus:ring-2 focus:ring-[#8BC34A]/20 font-mono text-xs transition"
              />
              <button
                type="button"
                onClick={() => fetchSuggestedHopDong(maHopDongInput.trim())}
                className="px-3.5 py-2 bg-[#8BC34A] hover:bg-[#7CB342] text-slate-950 font-bold rounded-xl text-xs transition shadow-2xs cursor-pointer flex items-center gap-1 shrink-0"
              >
                <Search size={13} />
                <span>Tìm HĐ</span>
              </button>
            </div>
          </div>

          {/* Bảng xem trước tính toán truy thu */}
          <div className="bg-white border border-[#C5E1A5] rounded-xl p-3.5 space-y-3 shadow-2xs">
            <div className="text-[11px] font-bold text-[#33691E] uppercase tracking-wider flex items-center justify-between pb-1.5 border-b border-[#C5E1A5]/50">
              <span className="flex items-center gap-1.5">
                <Coins size={14} />
                <span>Xem Trước Doanh Thu Thực Tế (Theo quy tắc)</span>
              </span>
              <span className="text-[10px] font-semibold text-slate-600">
                {previewCalc.hasHopDong ? '✓ Có Hợp Đồng' : '• Không có HĐ (Theo đồng hồ)'}
              </span>
            </div>

            {previewCalc.hasHopDong ? (
              <div className="space-y-2 text-xs">
                {previewCalc.isHuyKhongDu20Km && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 flex items-center gap-2 text-xs">
                    <AlertCircle size={15} className="text-amber-700 shrink-0" />
                    <div>
                      <span className="font-extrabold">Hủy do không đủ 20km: </span>
                      <span>Kilomet thực tế ({kmThucTe} km) dưới 20 km. Doanh thu thực tế sẽ tính theo đồng hồ thô ({formatCurrency(thanhTienDongHo)}).</span>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2 pb-2 border-b border-slate-100">
                  <div>
                    <span className="text-slate-500 block text-[11px]">Giá gốc HĐ:</span>
                    <span className="font-extrabold text-amber-800 font-mono text-[13px] block mt-0.5">
                      {formatCurrency(previewCalc.giaHopDong)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Km quy định:</span>
                    <span className="font-medium text-slate-800 font-mono block mt-0.5">
                      {previewCalc.kmQuyDinh || 0} km ({previewCalc.soCho || '5 chỗ'})
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Giờ chờ quy định:</span>
                    <span className="font-medium text-slate-800 font-mono block mt-0.5">
                      {previewCalc.gioChoQuyDinh || 0} tiếng
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5 pt-0.5">
                  {/* Dòng truy thu KM */}
                  <div className="flex items-center justify-between py-1 px-2.5 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-700 font-medium">1. Truy thu Kilomet vượt:</span>
                      <span className="text-slate-400 text-[11px]">
                        ({kmThucTe} km / QĐ: {previewCalc.kmQuyDinh || 0} km)
                      </span>
                    </div>
                    <div className="text-right">
                      {previewCalc.isHuyKhongDu20Km ? (
                        <span className="text-amber-800 font-semibold text-[11px]">Hủy do không đủ 20km (0 đ)</span>
                      ) : previewCalc.kmVuot > 0 ? (
                        <span className="text-amber-800 font-bold font-mono">
                          +{previewCalc.kmVuot} km x {previewCalc.donGiaKm.toLocaleString('vi-VN')} đ = +{formatCurrency(previewCalc.tienTruyThuKm)}
                        </span>
                      ) : (
                        <span className="text-emerald-700 font-medium">Không vượt (0 đ)</span>
                      )}
                    </div>
                  </div>

                  {/* Dòng truy thu Giờ chờ */}
                  <div className="flex items-center justify-between py-1 px-2.5 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-700 font-medium">2. Truy thu Giờ chờ vượt:</span>
                      <span className="text-slate-400 text-[11px]">
                        ({thoiGianChoThucTe}p / QĐ: {Math.round((previewCalc.gioChoQuyDinh || 0) * 60)}p)
                      </span>
                    </div>
                    <div className="text-right">
                      {previewCalc.isHuyKhongDu20Km ? (
                        <span className="text-emerald-700 font-medium">0 đ</span>
                      ) : previewCalc.phutChoVuot > 0 && previewCalc.tienTruyThuGioCho > 0 ? (
                        <span className="text-amber-800 font-bold font-mono">
                          +{previewCalc.phutChoVuot}p = +{formatCurrency(previewCalc.tienTruyThuGioCho)}
                        </span>
                      ) : (
                        <span className="text-emerald-700 font-medium">
                          {previewCalc.phutChoVuot > 0 ? `Vượt ${previewCalc.phutChoVuot}p (Miễn phí)` : 'Không vượt (0 đ)'}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Phụ thu chênh lệch lái xe nhập nếu có */}
                  {previewCalc.tienTruyThuChenhLech && previewCalc.tienTruyThuChenhLech > 0 ? (
                    <div className="flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-blue-50 border border-blue-200">
                      <div>
                        <span className="font-semibold text-blue-900 block">Truy thu chênh lệch LX nhập:</span>
                        <span className="text-[10px] text-blue-700">
                          (Thực thu {formatCurrency(previewCalc.thucThu || 0)} &gt; Tính được)
                        </span>
                      </div>
                      <span className="text-blue-900 font-bold font-mono text-xs">
                        +{formatCurrency(previewCalc.tienTruyThuChenhLech)}
                      </span>
                    </div>
                  ) : null}

                  {/* Tổng truy thu */}
                  <div className="flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-amber-50 border border-amber-200">
                    <span className="text-amber-900 font-semibold">Tổng tiền truy thu:</span>
                    <span className="text-amber-900 font-bold font-mono text-xs">
                      +{formatCurrency(previewCalc.tongTruyThu)}
                    </span>
                  </div>

                  {/* DOANH THU THỰC TẾ */}
                  <div className="flex items-center justify-between py-2 px-3 rounded-xl bg-[#F4F9EE] border-2 border-[#8BC34A] mt-2">
                    <div>
                      <span className="text-[#2E6815] font-extrabold text-xs block font-heading">
                        DOANH THU THỰC TẾ:
                      </span>
                      <span className="text-[10px] text-slate-500">
                        {previewCalc.isHuyKhongDu20Km ? 'Hủy do không đủ 20km -> Tính theo đồng hồ thô' : '= Giá HĐ + Tổng truy thu vượt'}
                      </span>
                    </div>
                    <span className="text-base font-black text-[#2E6815] font-mono">
                      {formatCurrency(previewCalc.doanhThuThucTe)}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-2.5 text-center text-slate-500 text-xs">
                Chưa gán hợp đồng. Doanh thu thực tế sẽ bằng thành tiền đồng hồ thô:{' '}
                <strong className="text-slate-900 font-mono">{formatCurrency(thanhTienDongHo)}</strong>
              </div>
            )}
          </div>

          {/* Danh sách hợp đồng gợi ý */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                Gợi ý hợp đồng cùng số tài / thời gian ({suggestedHds.length})
              </span>
              {loading && <span className="text-xs text-[#33691E] animate-pulse">Đang tải...</span>}
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden max-h-40 overflow-y-auto divide-y divide-slate-100 bg-white">
              {suggestedHds.length === 0 ? (
                <div className="p-4 text-center text-slate-400 text-xs">
                  {loading ? 'Đang tìm kiếm hợp đồng...' : 'Không tìm thấy hợp đồng khả dụng nào cho số tài này.'}
                </div>
              ) : (
                suggestedHds.map((hd) => {
                  const isSelected = (selectedHd?.maHopDong === hd.maHopDong) || (maHopDongInput.trim() === hd.maHopDong);
                  return (
                    <div
                      key={hd.id}
                      onClick={() => handleSelectSuggested(hd)}
                      className={`p-2.5 flex items-center justify-between cursor-pointer transition ${
                        isSelected
                          ? 'bg-[#F4F9EE] border-l-4 border-[#8BC34A]'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-slate-900 text-xs">{hd.maHopDong}</span>
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300 font-bold">
                            {hd.soTai}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            {hd.thoiGianBatDau && <span className="font-mono text-slate-700 font-semibold mr-1">🕒 {formatDateTimeWithSecondsVN(hd.thoiGianBatDau)} •</span>}
                            {hd.soCho || '5 chỗ'} • {hd.kmQuyDinh || 0} km • {hd.gioChoQuyDinh || 0}h chờ
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600">
                          {hd.diemDon || 'Điểm đón'} → {hd.diemTra || 'Điểm trả'}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-amber-800 font-mono text-xs">
                          {formatCurrency(hd.giaHopDong)}
                        </div>
                        <button
                          type="button"
                          className={`mt-1 text-[10px] px-2 py-0.5 rounded font-bold transition cursor-pointer ${
                            isSelected
                              ? 'bg-[#8BC34A] text-slate-950'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {isSelected ? 'Đã chọn' : 'Chọn gán'}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between flex-none">
          <div>
            {cuocXe.maHopDong && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave(null)}
                className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded-lg text-xs font-semibold transition disabled:opacity-50 cursor-pointer flex items-center gap-1"
              >
                <Trash2 size={12} />
                <span>Hủy gán HĐ</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg text-xs font-semibold transition cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={saving || !maHopDongInput.trim()}
              onClick={() => handleSave(maHopDongInput.trim())}
              className="px-4 py-1.5 bg-[#8BC34A] hover:bg-[#7CB342] text-slate-950 rounded-lg text-xs font-extrabold transition shadow-xs disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
            >
              {saving ? 'Đang lưu...' : '✓ Xác nhận gán'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
