'use client';

import React, { useState, useEffect } from 'react';
import { CuocXeHopDongTourRecord } from '@/types/checker';
import {
  FileText,
  Clock,
  Car,
  Search,
  CheckCircle2,
  AlertCircle,
  Link as LinkIcon,
  Unlink,
  RefreshCw,
  Coins,
  ArrowRight,
  TrendingUp,
  X,
  Maximize2,
  Minimize2,
  MapPin,
  Ban,
  RotateCcw,
  Zap,
  Copy,
  Check
} from 'lucide-react';
import AssignedHopDongTooltip, { AssignedHopDongInfo } from './AssignedHopDongTooltip';
import AssignedXanhSmTooltip, { AssignedXanhSmInfo } from './AssignedXanhSmTooltip';

function formatTimeWithSecondsVN(val?: string | null): string {
  if (!val) return '—';
  try {
    const d = new Date(val);
    if (isNaN(d.getTime())) return String(val);
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    const seconds = String(d.getSeconds()).padStart(2, '0');
    return `${hours}:${minutes}:${seconds}`;
  } catch {
    return String(val);
  }
}

function formatDateVN(val?: string | null): string {
  if (!val) return '—';
  try {
    const d = new Date(val);
    if (isNaN(d.getTime())) return String(val);
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  } catch {
    return String(val);
  }
}

import { formatDateTimeWithSecondsVN as formatDateTimeVN } from '@/lib/dateTimeUtils';
import { useConfirm } from '@/components/ui';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  hopDong: CuocXeHopDongTourRecord | null;
  onSuccess: () => void;
  ngayDoiSoat?: string;
}

export default function GanCuocVaoHopDongModal({ isOpen, onClose, hopDong, onSuccess, ngayDoiSoat }: Props) {
  const { confirm } = useConfirm();
  const [isMaximized, setIsMaximized] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchAllTrips, setSearchAllTrips] = useState(false);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [candidateTrips, setCandidateTrips] = useState<any[]>([]);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [showCancelPrompt, setShowCancelPrompt] = useState(false);
  const [cancelNoteInput, setCancelNoteInput] = useState('');
  const [cancelNoteError, setCancelNoteError] = useState('');

  useEffect(() => {
    if (isOpen && hopDong) {
      setSearchQuery('');
      setSearchAllTrips(false);
      setMessage(null);
      setShowCancelPrompt(false);
      setCancelNoteInput('');
      setCancelNoteError('');
      fetchCandidateTrips('', false);
    }
  }, [isOpen, hopDong]);

  // Hover tooltip state cho hợp đồng đã gán
  const [hoveredHd, setHoveredHd] = useState<{
    pos: { top: number; left: number };
    data: AssignedHopDongInfo;
  } | null>(null);

  // Hover tooltip state cho Xanh SM đã gán (interactive copy)
  const [hoveredXsm, setHoveredXsm] = useState<{
    pos: { top: number; left: number };
    data: AssignedXanhSmInfo;
  } | null>(null);
  const xsmHideTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copiedBadgeId, setCopiedBadgeId] = useState<string | null>(null);

  const handleMouseEnterXsmBadge = (e: React.MouseEvent<HTMLElement>, trip: any) => {
    if (xsmHideTimerRef.current) {
      clearTimeout(xsmHideTimerRef.current);
      xsmHideTimerRef.current = null;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const tooltipWidth = 340;
    const tooltipHeight = 230;

    let top = rect.top - tooltipHeight - 6;
    if (top < 10) {
      top = rect.bottom + 6;
    }

    let left = rect.left;
    if (left + tooltipWidth > window.innerWidth - 10) {
      left = window.innerWidth - tooltipWidth - 10;
    }
    if (left < 10) left = 10;

    setHoveredXsm({
      pos: { top, left },
      data: {
        idXanhSm: trip.idXanhSm,
        orderId: trip.xsmOrderId || trip.orderIdXanhSm,
        orderTime: trip.xsmOrderTime || trip.ckBatDau || trip.batDau,
        totalFee: trip.xsmTotalFee ?? trip.doanhThuThucTe ?? trip.thanhTien,
        totalPay: trip.xsmTotalPay ?? trip.doanhThuThucTe ?? trip.thanhTien,
        distance: trip.xsmDistance ?? trip.kmCoKhach,
        paymentMethod: trip.xsmPaymentMethod,
        pickUpAddress: trip.xsmPickUpAddress || trip.diemDau,
        dropOffAddress: trip.xsmDropOffAddress || trip.diemCuoi,
        status: trip.xsmStatus,
      },
    });
  };

  const handleMouseLeaveXsmBadge = () => {
    if (xsmHideTimerRef.current) clearTimeout(xsmHideTimerRef.current);
    xsmHideTimerRef.current = setTimeout(() => {
      setHoveredXsm(null);
    }, 180);
  };

  const handleCopyXsmOrderId = async (e: React.MouseEvent, trip: any) => {
    e.stopPropagation();
    const orderIdToCopy = String(trip.xsmOrderId || trip.orderIdXanhSm || trip.idXanhSm || '');
    if (!orderIdToCopy) return;
    try {
      await navigator.clipboard.writeText(orderIdToCopy);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = orderIdToCopy;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedBadgeId(orderIdToCopy);
    setTimeout(() => setCopiedBadgeId(null), 1500);
  };

  const handleMouseEnterHdBadge = (e: React.MouseEvent<HTMLElement>, trip: any) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const tooltipWidth = 320;
    const tooltipHeight = 220;

    let top = rect.top - tooltipHeight - 8;
    if (top < 10) {
      top = rect.bottom + 8;
    }

    let left = rect.left;
    if (left + tooltipWidth > window.innerWidth - 10) {
      left = window.innerWidth - tooltipWidth - 10;
    }
    if (left < 10) left = 10;

    setHoveredHd({
      pos: { top, left },
      data: {
        maHopDong: trip.maHopDong,
        thoiGianBatDau: trip.hdThoiGianBatDau,
        thoiGianKetThuc: trip.hdThoiGianKetThuc,
        kmQuyDinh: trip.hdKmQuyDinh,
        gioChoQuyDinh: trip.hdGioChoQuyDinh,
        chieuDi: trip.hdChieuDi,
        loaiHopDong: trip.hdLoaiHopDong,
        giaHopDong: trip.hdGiaHopDong,
        diemDon: trip.hdDiemDon,
        diemTra: trip.hdDiemTra,
        soCho: trip.hdSoCho,
        khachDoiTuong: trip.hdKhachDoiTuong,
      },
    });
  };

  const handleMouseLeaveHdBadge = () => {
    setHoveredHd(null);
  };

  const fetchCandidateTrips = async (search = '', all = searchAllTrips) => {
    if (!hopDong) return;
    try {
      setLoading(true);
      const params = new URLSearchParams();
      params.set('type', 'cuoc-xe');
      params.set('maHopDong', hopDong.maHopDong);
      if (hopDong.id) {
        params.set('hopDongId', String(hopDong.id));
      }
      params.set('soTai', hopDong.soTai || '');
      params.set('bienKiemSoat', hopDong.bienKiemSoat || '');
      
      if (ngayDoiSoat) {
        params.set('ngay', ngayDoiSoat);
      } else if (hopDong.caDoiSoat) {
        params.set('ngay', hopDong.caDoiSoat);
      } else if (hopDong.thoiGianBatDau) {
        const d = new Date(hopDong.thoiGianBatDau);
        if (!isNaN(d.getTime())) {
          const shifted = new Date(d.getTime() - 5 * 3600 * 1000);
          const y = shifted.getFullYear();
          const m = String(shifted.getMonth() + 1).padStart(2, '0');
          const day = String(shifted.getDate()).padStart(2, '0');
          params.set('ngay', `${y}-${m}-${day}`);
        } else {
          params.set('ngay', String(hopDong.thoiGianBatDau).slice(0, 10));
        }
      } else if (hopDong.ngay) {
        const parts = hopDong.ngay.split('/');
        if (parts.length === 3) {
          params.set('ngay', `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`);
        }
      }

      if (search) {
        params.set('search', search);
      }
      if (all) {
        params.set('all', 'true');
      }

      const res = await fetch(`/api/checker/gan-hop-dong?${params.toString()}`);
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        const filtered = json.data.filter((t: any) => !t.isTruCuoc);
        filtered.sort((a: any, b: any) => {
          const tA = new Date(a.ckBatDau || a.batDau || 0).getTime() || 0;
          const tB = new Date(b.ckBatDau || b.batDau || 0).getTime() || 0;
          if (tA !== tB) return tA - tB;
          return Number(a.id || 0) - Number(b.id || 0);
        });
        setCandidateTrips(filtered);
      } else {
        setCandidateTrips([]);
      }
    } catch (err: any) {
      console.error('Lỗi tải danh sách cuốc xe đồng hồ:', err);
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen || !hopDong) return null;

  const isPhuQuoc = Boolean(
    (hopDong.soTai && String(hopDong.soTai).toUpperCase().startsWith('PQ')) ||
    (hopDong.khuVuc && /phú quốc|phu quoc|^pq$/i.test(String(hopDong.khuVuc)))
  );
  const isChienLuocPq = Boolean(
    isPhuQuoc && /chiến lược|chien luoc/i.test(String(hopDong.loaiHopDong || ''))
  );
  const currentLinkedTrip = candidateTrips.find(
    (c) => c.isCurrentLinked === 1 || (hopDong.cuocDongHoId != null && c.id === hopDong.cuocDongHoId)
  );
  const isHopDongHuyDuoi20Km = !isChienLuocPq && (
    currentLinkedTrip
      ? Math.round(Number(currentLinkedTrip.kmCoKhach || 0)) < 20
      : Boolean(
          hopDong.isHuyKhongDu20Km ||
          hopDong.trangThaiDo === 'Hủy do không đủ 20km' ||
          (hopDong.kmThucTeGoc != null && Number(hopDong.kmThucTeGoc) > 0 && Math.round(Number(hopDong.kmThucTeGoc)) < 20)
        )
  );
  const is7Cho = Boolean(hopDong.soCho && hopDong.soCho.includes('7'));
  const donGiaKm = isPhuQuoc ? (is7Cho ? 12500 : 10500) : (is7Cho ? 10500 : 8500);
  const kmQd = Number(hopDong.kmQuyDinh || 0);
  const gioChoQd = Number(hopDong.gioChoQuyDinh || 0);
  const giaHd = Number(hopDong.giaHopDong || 0);

  // Xử lý gán cuốc xe vào hợp đồng
  const handleAssignTrip = async (cuocDongHoId: number) => {
    try {
      setActionLoading(true);
      setMessage(null);
      const res = await fetch('/api/checker/gan-hop-dong', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cuocDongHoId,
          maHopDong: hopDong.maHopDong,
          hopDongId: hopDong.id,
          ngayDoiSoat,
        }),
      });
      const json = await res.json();
      if (json.success) {
        setMessage({
          type: 'success',
          text: json.message || `Đã gán thành công cuốc #${cuocDongHoId} vào hợp đồng ${hopDong.maHopDong}!`,
        });
        setTimeout(() => {
          onSuccess();
          onClose();
        }, 900);
      } else {
        setMessage({ type: 'error', text: json.error || 'Có lỗi xảy ra khi gán cuốc xe' });
      }
    } catch (err: any) {
      setMessage({ type: 'error', text: err?.message || 'Lỗi kết nối máy chủ' });
    } finally {
      setActionLoading(false);
    }
  };

  // Xử lý hủy gán hợp đồng
  const handleUnlink = async () => {
    const ok = await confirm({
      title: 'Xác nhận hủy gán hợp đồng',
      message: `Bạn có chắc chắn muốn hủy gán cuốc xe cho hợp đồng ${hopDong.maHopDong}? Cuốc xe sẽ được chuyển về cuốc lẻ.`,
      confirmLabel: 'Hủy gán',
      variant: 'warning',
    });
    if (!ok) {
      return;
    }
    try {
      setActionLoading(true);
      setMessage(null);
      const res = await fetch('/api/checker/gan-hop-dong', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'unlink-hd',
          maHopDong: hopDong.maHopDong,
        }),
      });
      const json = await res.json();
      if (json.success) {
        setMessage({ type: 'success', text: json.message || 'Đã hủy gán thành công!' });
        setTimeout(() => {
          onSuccess();
          onClose();
        }, 900);
      } else {
        setMessage({ type: 'error', text: json.error || 'Có lỗi xảy ra khi hủy gán' });
      }
    } catch (err: any) {
      setMessage({ type: 'error', text: err?.message || 'Lỗi kết nối máy chủ' });
    } finally {
      setActionLoading(false);
    }
  };

  // Xử lý HỦY / KHÔI PHỤC HỢP ĐỒNG trực tiếp từ popup (bắt buộc nhập ghi chú khi hủy)
  const handleToggleHuyHopDong = async () => {
    if (!hopDong) return;
    const isCancel = !hopDong.isHuy;
    if (isCancel) {
      setCancelNoteInput('');
      setCancelNoteError('');
      setShowCancelPrompt(true);
      return;
    }

    const ok = await confirm({
      title: `KHÔI PHỤC hợp đồng "${hopDong.maHopDong}"`,
      message: `Bạn có chắc chắn muốn KHÔI PHỤC hợp đồng "${hopDong.maHopDong}"?`,
      confirmLabel: 'KHÔI PHỤC',
      variant: 'warning',
    });
    if (!ok) return;

    try {
      setActionLoading(true);
      setMessage(null);
      const res = await fetch('/api/checker/huy-cuoc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tab: 'hop-dong-tour',
          ids: [hopDong.id],
          action: 'restore',
          lyDoHuy: null,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Không thể khôi phục hợp đồng');
      }

      setMessage({
        type: 'success',
        text: 'Đã khôi phục hợp đồng thành công!',
      });

      setTimeout(() => {
        onSuccess();
        onClose();
      }, 700);
    } catch (err: any) {
      console.error('Lỗi khi khôi phục hợp đồng:', err);
      setMessage({ type: 'error', text: err?.message || 'Không thể khôi phục hợp đồng' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmCancelWithNote = async () => {
    if (!hopDong) return;
    const trimmed = cancelNoteInput.trim();
    if (!trimmed) {
      setCancelNoteError('Vui lòng nhập lý do/ghi chú trước khi xác nhận hủy hợp đồng!');
      return;
    }

    try {
      setActionLoading(true);
      setCancelNoteError('');
      setMessage(null);
      const res = await fetch('/api/checker/huy-cuoc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tab: 'hop-dong-tour',
          ids: [hopDong.id],
          action: 'cancel',
          lyDoHuy: trimmed,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Không thể hủy hợp đồng');
      }

      setShowCancelPrompt(false);
      setMessage({
        type: 'success',
        text: 'Đã hủy hợp đồng và lưu ghi chú thành công!',
      });

      setTimeout(() => {
        onSuccess();
        onClose();
      }, 700);
    } catch (err: any) {
      console.error('Lỗi khi thao tác hủy hợp đồng:', err);
      setCancelNoteError(err?.message || 'Không thể thao tác hủy hợp đồng');
    } finally {
      setActionLoading(false);
    }
  };

  const getCurrentShiftDateStr = (): string => {
    if (ngayDoiSoat && String(ngayDoiSoat).trim()) {
      return String(ngayDoiSoat).trim().slice(0, 10);
    }
    if (hopDong?.caDoiSoat && String(hopDong.caDoiSoat).trim()) {
      return String(hopDong.caDoiSoat).trim().slice(0, 10);
    }
    if (hopDong?.thoiGianBatDau) {
      const d = new Date(hopDong.thoiGianBatDau);
      if (!isNaN(d.getTime())) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
      }
      return String(hopDong.thoiGianBatDau).slice(0, 10);
    }
    return new Date().toISOString().slice(0, 10);
  };

  const getNextShiftDateStr = (dateStr: string): string => {
    if (!dateStr || !dateStr.includes('-')) return dateStr;
    const [y, m, d] = dateStr.split('-').map(Number);
    const next = new Date(y, m - 1, d + 1);
    const ny = next.getFullYear();
    const nm = String(next.getMonth() + 1).padStart(2, '0');
    const nd = String(next.getDate()).padStart(2, '0');
    return `${ny}-${nm}-${nd}`;
  };

  const formatDateOnlyVN = (dateStr: string): string => {
    if (!dateStr || !dateStr.includes('-')) return dateStr;
    const [y, m, d] = dateStr.split('-');
    return `${d}/${m}/${y}`;
  };

  const currentShiftStr = getCurrentShiftDateStr();
  const nextShiftStr = getNextShiftDateStr(currentShiftStr);
  const nextShiftVN = formatDateOnlyVN(nextShiftStr);

  // Xử lý CHUYỂN TIẾP LÊN CA TIẾP THEO trực tiếp từ popup
  const handleChuyenTiepCaTiepTheo = async () => {
    if (!hopDong) return;
    const ok = await confirm({
      title: 'Chuyển tiếp hợp đồng sang ca sau',
      message: `Bạn có chắc chắn muốn chuyển tiếp hợp đồng "${hopDong.maHopDong}" (Số tài: ${hopDong.soTai || '—'}) sang ca đối soát tiếp theo (${nextShiftVN})?`,
      confirmLabel: 'Chuyển tiếp',
      variant: 'warning',
    });
    if (!ok) {
      return;
    }

    try {
      setActionLoading(true);
      setMessage(null);
      const res = await fetch('/api/checker/hop-dong-qua-5h', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: [hopDong.id],
          action: 'CHUYEN_QUA_5H',
          ngayHienTai: currentShiftStr,
          ngayMoi: nextShiftStr,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Không thể chuyển hợp đồng sang ca tiếp theo');
      }

      setMessage({
        type: 'success',
        text: data.message || `Đã chuyển tiếp hợp đồng sang ca ${nextShiftVN} thành công!`,
      });

      setTimeout(() => {
        onSuccess();
        onClose();
      }, 700);
    } catch (err: any) {
      console.error('Lỗi khi chuyển tiếp hợp đồng sang ca tiếp theo:', err);
      setMessage({
        type: 'error',
        text: err?.message || 'Không thể chuyển tiếp hợp đồng sang ca tiếp theo',
      });
    } finally {
      setActionLoading(false);
    }
  };

  const formatCurrency = (val: number | null | undefined) => {
    if (val == null) return '0 đ';
    return Number(val).toLocaleString('vi-VN') + ' đ';
  };

  const formatNumber = (val: number | null | undefined, dec = 1) => {
    if (val == null) return '0';
    return Number(val).toLocaleString('vi-VN', { minimumFractionDigits: 0, maximumFractionDigits: dec });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-2 sm:p-4 animate-in fade-in duration-200 font-main">
      <div className={`bg-white border border-slate-200/90 shadow-2xl overflow-hidden flex flex-col transition-all duration-200 ${
        isMaximized
          ? 'w-[99vw] h-[98vh] max-w-none max-h-none rounded-xl'
          : 'w-full max-w-[97vw] 2xl:max-w-[1700px] h-[93vh] max-h-[95vh] rounded-2xl'
      }`}>
        {/* Modal Header */}
        <div className="px-6 py-3.5 border-b border-slate-100 bg-gradient-to-r from-[#F4F9EE] via-white to-white flex items-center justify-between flex-none">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-[#8BC34A]/20 text-[#33691E] border border-[#8BC34A]/30 shadow-2xs">
              <LinkIcon size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900 font-heading tracking-tight">
                  Gán Cuốc Xe Đồng Hồ Vào Hợp Đồng
                </h3>
                <span className="font-mono text-xs px-2.5 py-0.5 rounded-md bg-[#8BC34A]/15 text-[#2E6815] border border-[#8BC34A]/40 font-bold">
                  {hopDong.maHopDong}
                </span>
              </div>
              <p className="text-xs text-slate-500 font-main">
                Tìm và chọn cuốc xe đồng hồ thực tế để khớp với hợp đồng, tự động tính truy thu vượt KM và giờ chờ
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsMaximized(!isMaximized)}
              className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg hover:bg-slate-100 transition cursor-pointer"
              title={isMaximized ? 'Thu nhỏ cửa sổ' : 'Phóng to toàn màn hình'}
            >
              {isMaximized ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
            </button>
            <button
              onClick={onClose}
              className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg hover:bg-slate-100 transition cursor-pointer"
              title="Đóng popup (Esc)"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Contract Info Summary Card - Tinted with brand #8BC34A */}
        <div className="px-6 py-3 bg-[#F4F9EE]/70 border-b border-[#C5E1A5]/60 text-xs flex-none">
          <div className="flex flex-wrap items-center justify-between gap-y-2 gap-x-4">
            <div className="whitespace-nowrap flex items-center">
              <span className="text-slate-500 text-[11px] font-medium mr-1.5">Số tài / Biển số:</span>
              <span className="px-1.5 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 rounded font-bold font-mono text-[12px]">{hopDong.soTai}</span>
              {hopDong.bienKiemSoat && (
                <span className="text-slate-700 text-[11px] font-semibold font-mono ml-1.5">{hopDong.bienKiemSoat}</span>
              )}
            </div>

            <div className="whitespace-nowrap flex items-center">
              <span className="text-slate-500 text-[11px] font-medium mr-1.5">Giờ đi đăng ký:</span>
              <span className="font-bold text-slate-800 font-mono text-[12px]">
                {formatDateTimeVN(hopDong.thoiGianBatDau) !== '—' ? formatDateTimeVN(hopDong.thoiGianBatDau) : (hopDong.gio || '—')}
              </span>
            </div>

            <div className="whitespace-nowrap flex items-center">
              <span className="text-slate-500 text-[11px] font-medium mr-1.5">Định mức KM &amp; Chờ:</span>
              <span className="font-bold text-[#2E6815] text-[12px] font-mono">
                {kmQd > 0 ? `${formatNumber(kmQd)} km` : 'Chưa nhập'} • {gioChoQd}h chờ
              </span>
            </div>

            <div className="whitespace-nowrap flex items-center">
              <span className="text-slate-500 text-[11px] font-medium mr-1.5">Số chỗ / Đơn giá vượt:</span>
              <span className="font-bold text-slate-800 text-[12px]">
                {hopDong.soCho || '5 chỗ'} <span className="text-[10px] text-slate-500 font-normal">({formatCurrency(donGiaKm)}/km)</span>
              </span>
            </div>

            <div className="whitespace-nowrap flex items-center">
              <span className="text-slate-500 text-[11px] font-medium mr-1.5">Giá hợp đồng:</span>
              <span className="font-black text-amber-700 text-[13px] font-mono font-heading">
                {formatCurrency(hopDong.giaHopDong)}
              </span>
              {hopDong.isGiam15 && (
                <span className="text-[9px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-1 py-0.2 rounded ml-1.5" title="Khách BV - Bến Tàu: Giảm 15% trên tổng (Giá HĐ + Phụ thu)">
                  BV (-15% tổng)
                </span>
              )}
            </div>

            <div className="whitespace-nowrap flex items-center gap-1.5">
              <span className="text-slate-500 text-[11px] font-medium">Trạng thái:</span>
              {hopDong.daDoDuoc ? (
                <div className="flex items-center gap-1.5">
                  {isHopDongHuyDuoi20Km ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-950 bg-amber-100 px-2 py-0.5 rounded border border-amber-300">
                      <AlertCircle size={11} className="text-amber-700" />
                      <span>Hủy do không đủ 20km (Cuốc #{hopDong.cuocDongHoId})</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded border border-emerald-300">
                      <CheckCircle2 size={11} className="text-emerald-700" />
                      <span>Cuốc #{hopDong.cuocDongHoId}</span>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleUnlink}
                    disabled={actionLoading}
                    className="text-[10px] text-rose-600 hover:text-rose-800 underline font-semibold cursor-pointer disabled:opacity-50"
                    title="Hủy gán cuốc xe này"
                  >
                    Hủy gán
                  </button>
                </div>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-900 bg-amber-100 px-2 py-0.5 rounded border border-amber-300">
                  <AlertCircle size={11} className="text-amber-700" />
                  <span>Chưa dò được</span>
                </span>
              )}
            </div>
          </div>

          {/* Lộ trình */}
          <div className="mt-2 pt-2 border-t border-[#C5E1A5]/50 flex items-center gap-2 text-slate-700 text-[11px] whitespace-nowrap overflow-x-auto">
            <span className="text-slate-500 font-semibold shrink-0">Lộ trình:</span>
            <span className="text-slate-900 font-medium shrink-0" title={hopDong.diemDon || ''}>
              {hopDong.diemDon || '—'}
            </span>
            <ArrowRight size={12} className="text-[#33691E] shrink-0" />
            <span className="text-slate-900 font-medium shrink-0" title={hopDong.diemTra || ''}>
              {hopDong.diemTra || '—'}
            </span>
            {hopDong.khachDoiTuong && (
              <span className="ml-auto text-[10px] bg-white border border-slate-200 px-2 py-0.5 rounded text-slate-700 font-medium shrink-0">
                {hopDong.khachDoiTuong}
              </span>
            )}
          </div>
        </div>

        {/* Search & Candidate Filter Bar */}
        <div className="p-3.5 bg-white border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 flex-none">
          <div className="flex items-center gap-2 flex-1 min-w-[240px]">
            <div className="relative flex-1">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Tìm cuốc theo ID, số tài, điểm đón/trả, biển số..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    fetchCandidateTrips(searchQuery, searchAllTrips);
                  }
                }}
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#8BC34A] focus:ring-2 focus:ring-[#8BC34A]/20 transition"
              />
            </div>
            <button
              type="button"
              onClick={() => fetchCandidateTrips(searchQuery, searchAllTrips)}
              className="px-3.5 py-1.5 bg-[#8BC34A] hover:bg-[#7CB342] text-slate-950 font-extrabold text-xs rounded-lg transition shadow-xs cursor-pointer flex items-center gap-1 shrink-0"
            >
              <Search size={13} />
              <span>Tìm kiếm</span>
            </button>
          </div>

          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none font-medium">
              <input
                type="checkbox"
                checked={searchAllTrips}
                onChange={(e) => {
                  const val = e.target.checked;
                  setSearchAllTrips(val);
                  fetchCandidateTrips(searchQuery, val);
                }}
                className="rounded border-slate-300 text-[#8BC34A] focus:ring-[#8BC34A]"
              />
              <span>Tìm trên tất cả số tài (không giới hạn {hopDong.soTai})</span>
            </label>
            <button
              type="button"
              onClick={() => fetchCandidateTrips(searchQuery, searchAllTrips)}
              className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-100 transition cursor-pointer"
              title="Làm mới danh sách"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* Message Banner */}
        {message && (
          <div
            className={`p-3 mx-4 mt-3 rounded-xl border text-xs flex items-center justify-between gap-2 flex-none ${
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

        {/* Candidate Trips Table */}
        <div className="flex-1 overflow-auto p-4 min-h-[220px]">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-400">
              <RefreshCw size={24} className="animate-spin text-[#8BC34A]" />
              <span className="text-xs text-slate-600 font-medium">Đang tìm kiếm cuốc xe đồng hồ phù hợp...</span>
            </div>
          ) : candidateTrips.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-400 text-center">
              <AlertCircle size={28} className="text-slate-400" />
              <div className="font-semibold text-slate-700">Không tìm thấy cuốc xe đồng hồ nào phù hợp</div>
              <p className="text-xs text-slate-500 max-w-md">
                Không có cuốc xe nào của số tài <strong>{hopDong.soTai}</strong> trong ngày tương ứng. Hãy thử tích chọn <strong>&quot;Tìm trên tất cả số tài&quot;</strong> hoặc nhập từ khóa tìm kiếm.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="text-[11px] text-slate-500 font-semibold flex items-center justify-between px-0.5">
                <span>Tìm thấy {candidateTrips.length} cuốc xe khả dụng (sắp xếp theo thời gian):</span>
                <span className="text-[#33691E] font-bold">Bấm &quot;Gán cuốc này&quot; để liên kết và cập nhật doanh thu</span>
              </div>

              <div
                onScroll={() => {
                  setHoveredHd(null);
                  setHoveredXsm(null);
                }}
                className="overflow-x-auto border border-slate-200 rounded-xl bg-white shadow-xs max-h-[calc(93vh-240px)] overflow-y-auto"
              >
                <table className="w-full min-w-max text-left text-xs border-collapse whitespace-nowrap">
                  <thead className="sticky top-0 bg-[#F4F9EE] text-[#285316] font-extrabold border-b border-[#C5E1A5] uppercase text-[10px] tracking-wider whitespace-nowrap z-20 shadow-2xs">
                    <tr>
                      <th className="py-2.5 px-3 whitespace-nowrap">Cuốc #ID</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Số Tài / BKS</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Bắt Đầu &amp; Kết Thúc</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Lộ Trình Thực Tế (Đón → Trả)</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">KM Khách</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Chờ (p)</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Đồng Hồ (Thô)</th>
                      <th className="py-2.5 px-3 text-right bg-slate-100/70 border-l border-slate-200 text-slate-800 whitespace-nowrap" title="Số tiền thực thu do tài xế tự nhập">
                        Thực Thu (TX)
                      </th>
                      <th className="py-2.5 px-3 text-right bg-blue-50/60 border-l border-blue-100 text-blue-950 font-bold whitespace-nowrap">
                        KM Vượt
                      </th>
                      <th className="py-2.5 px-3 text-right bg-amber-50/70 border-l border-amber-200 text-amber-950 font-extrabold whitespace-nowrap">
                        Truy Thu KM
                      </th>
                      <th className="py-2.5 px-3 text-right bg-emerald-100/70 border-l border-emerald-300 text-emerald-950 font-black whitespace-nowrap">
                        Doanh Thu Thực Tế
                      </th>
                      <th className="py-2.5 px-3 text-center sticky right-0 bg-[#F4F9EE] shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.06)] border-l border-[#C5E1A5] whitespace-nowrap z-30">
                        Thao Tác
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-800 whitespace-nowrap">
                    {candidateTrips.map((c) => {
                      const isCurrent = c.isCurrentLinked === 1 || c.maHopDong === hopDong.maHopDong;
                      const hasOtherHd = c.maHopDong && c.maHopDong !== hopDong.maHopDong;
                      const preview = c.preview || {};
                      const kmCoKhachNum = Number(c.kmCoKhach || 0);
                      const isCandHuyKhongDu20Km = Boolean(!isChienLuocPq && (preview.isHuyKhongDu20Km || Math.round(kmCoKhachNum) < 20));
                      const kmVuot = isCandHuyKhongDu20Km ? 0 : (preview.kmVuot != null ? preview.kmVuot : 0);
                      const tienTruyThuKm = isCandHuyKhongDu20Km ? 0 : (preview.tienTruyThuKm != null ? preview.tienTruyThuKm : 0);
                      const doanhThuThucTe = isCandHuyKhongDu20Km ? Number(c.thanhTien || 0) : (preview.doanhThuThucTe != null ? preview.doanhThuThucTe : giaHd);

                      return (
                        <tr
                          key={c.id}
                          className={`transition-colors whitespace-nowrap ${
                            isCurrent
                              ? isCandHuyKhongDu20Km
                                ? 'bg-amber-50/40 border-l-4 border-l-amber-500'
                                : 'bg-[#F1F8E9] border-l-4 border-l-[#8BC34A]'
                              : isCandHuyKhongDu20Km
                              ? 'hover:bg-amber-50/20'
                              : 'hover:bg-[#F9FDF5]'
                          }`}
                        >
                          {/* 1. ID Cuốc */}
                          <td className="py-2.5 px-3 font-mono font-bold whitespace-nowrap">
                            <div className="flex flex-wrap items-center gap-1.5 whitespace-nowrap">
                              <span className="text-slate-900 font-extrabold text-[12px]">#{c.id}</span>
                              
                              {/* Trạng thái liên kết nguồn khác */}
                              {hasOtherHd ? (
                                <span
                                  onMouseEnter={(e) => handleMouseEnterHdBadge(e, c)}
                                  onMouseLeave={handleMouseLeaveHdBadge}
                                  className="text-[10px] text-amber-900 bg-amber-100 hover:bg-amber-200 px-1.5 py-0.5 rounded border border-amber-300 font-semibold cursor-help transition flex items-center gap-1 shadow-2xs"
                                  title="Rê chuột xem thông tin: Giờ đăng ký, KM đăng ký, Số chiều, Loại HĐ"
                                >
                                  <FileText size={10} className="text-amber-700" />
                                  <span>HĐ: {c.maHopDong}</span>
                                </span>
                              ) : null}

                              {isCurrent && c.maHopDong ? (
                                <span
                                  onMouseEnter={(e) =>
                                    handleMouseEnterHdBadge(e, {
                                      ...c,
                                      hdThoiGianBatDau: c.hdThoiGianBatDau || hopDong.thoiGianBatDau,
                                      hdKmQuyDinh: c.hdKmQuyDinh != null ? c.hdKmQuyDinh : hopDong.kmQuyDinh,
                                      hdGioChoQuyDinh: c.hdGioChoQuyDinh != null ? c.hdGioChoQuyDinh : hopDong.gioChoQuyDinh,
                                      hdChieuDi: c.hdChieuDi || hopDong.chieuDi,
                                      hdLoaiHopDong: c.hdLoaiHopDong || hopDong.loaiHopDong,
                                      hdGiaHopDong: c.hdGiaHopDong != null ? c.hdGiaHopDong : hopDong.giaHopDong,
                                      hdDiemDon: c.hdDiemDon || hopDong.diemDon,
                                      hdDiemTra: c.hdDiemTra || hopDong.diemTra,
                                      hdKhachDoiTuong: c.hdKhachDoiTuong || hopDong.khachDoiTuong,
                                    })
                                  }
                                  onMouseLeave={handleMouseLeaveHdBadge}
                                  className="text-[10px] text-emerald-900 bg-emerald-100 hover:bg-emerald-200 px-1.5 py-0.5 rounded border border-emerald-300 font-bold cursor-help transition flex items-center gap-1 shadow-2xs"
                                  title="Rê chuột xem thông tin: Giờ đăng ký, KM đăng ký, Số chiều, Loại HĐ"
                                >
                                  <CheckCircle2 size={10} className="text-emerald-700" />
                                  <span>Khớp HĐ này</span>
                                </span>
                              ) : null}

                              {c.idXanhSm ? (() => {
                                const xsmDisplayId = c.xsmOrderId || c.orderIdXanhSm || `#${c.idXanhSm}`;
                                const isCopied = copiedBadgeId === String(xsmDisplayId);
                                return (
                                  <span
                                    onMouseEnter={(e) => handleMouseEnterXsmBadge(e, c)}
                                    onMouseLeave={handleMouseLeaveXsmBadge}
                                    onClick={(e) => handleCopyXsmOrderId(e, c)}
                                    className="text-[10px] text-emerald-950 bg-emerald-100 hover:bg-emerald-200 px-1.5 py-0.5 rounded border border-emerald-300 font-semibold cursor-pointer transition inline-flex items-center gap-1 shadow-2xs"
                                    title="Rê chuột xem thời gian & giá cước Xanh SM • Bấm để copy ID Xanh SM"
                                  >
                                    <Zap size={10} className="text-emerald-700 shrink-0" />
                                    <span className="font-mono font-bold">Xanh SM ({xsmDisplayId})</span>
                                    {isCopied ? (
                                      <Check size={10} className="text-emerald-700 shrink-0" />
                                    ) : (
                                      <Copy size={9} className="text-emerald-700/70 shrink-0" />
                                    )}
                                  </span>
                                );
                              })() : null}

                              {c.idCuocVnpay ? (
                                <span className="text-[10px] text-sky-900 bg-sky-100 px-1.5 py-0.5 rounded border border-sky-300 font-semibold" title={`Cuốc này đã liên kết với VNPAY (#${c.idCuocVnpay}). Có thể gán trùng hợp đồng (ưu tiên tính doanh thu theo VNPAY).`}>
                                  VNPAY (#{c.idCuocVnpay})
                                </span>
                              ) : null}

                              {c.idCuocApp ? (
                                <span className="text-[10px] text-purple-900 bg-purple-100 px-1.5 py-0.5 rounded border border-purple-300 font-semibold" title={`Cuốc này đã liên kết với App Khách Hàng (#${c.idCuocApp}). Có thể gán trùng hợp đồng (ưu tiên tính doanh thu theo Hợp đồng).`}>
                                  App KH (#{c.idCuocApp})
                                </span>
                              ) : null}

                              {!c.idXanhSm && !c.idCuocVnpay && !c.idCuocApp && !c.maHopDong && c.loaiCuoc ? (
                                <span className="text-[10px] text-slate-600 font-normal bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200/80">
                                  {c.loaiCuoc}
                                </span>
                              ) : null}
                            </div>
                          </td>

                          {/* 2. Số tài / BKS */}
                          <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px]">
                            <div className="flex items-center gap-1.5 whitespace-nowrap">
                              <span className="font-extrabold text-slate-900 bg-amber-50 text-amber-900 border border-amber-200 px-1.5 py-0.5 rounded">
                                {c.soHieu}
                              </span>
                              {c.bienSo && (
                                <span className="text-slate-600 font-semibold">{c.bienSo}</span>
                              )}
                            </div>
                          </td>

                          {/* 3. Bắt đầu & Kết thúc */}
                          <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px]">
                            {(() => {
                              const isFromCk = Boolean(c.ckBatDau);
                              const displayBatDau = isFromCk ? c.ckBatDau : c.batDau;
                              const displayKetThuc = isFromCk
                                ? (c.ckKetThuc && c.ckKetThuc !== c.ckBatDau ? c.ckKetThuc : null)
                                : c.ketThuc;
                              return (
                                <div className="flex flex-col gap-0.5">
                                  <div className="flex items-center gap-1.5 whitespace-nowrap text-slate-800 font-medium">
                                    <span className={isFromCk ? "font-bold text-slate-900" : ""}>{formatDateTimeVN(displayBatDau)}</span>
                                    <span className="text-slate-400">→</span>
                                    <span className={isFromCk ? "font-bold text-slate-900" : ""}>{formatDateTimeVN(displayKetThuc)}</span>
                                    {isFromCk && (
                                      <span 
                                        className="text-[9px] px-1 py-0.2 rounded font-semibold bg-amber-100 text-amber-800 border border-amber-300 ml-0.5" 
                                        title={`Thời gian theo Số liệu cuốc khách (đi thực tế).\nGiờ đồng hồ: ${formatDateTimeVN(c.batDau)} → ${formatDateTimeVN(c.ketThuc)}`}
                                      >
                                        CK
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })()}
                          </td>

                          {/* 4. Lộ trình thực tế */}
                          <td className="py-2.5 px-3 text-[11px] whitespace-nowrap" title={`Điểm đón: ${c.diemDau || '—'} | Điểm trả: ${c.diemCuoi || '—'}`}>
                            {c.diemDau || c.diemCuoi ? (
                              <div className="flex items-center gap-1 text-slate-700 whitespace-nowrap">
                                <span className="font-medium text-slate-900">{c.diemDau || '—'}</span>
                                <span className="text-slate-400 shrink-0">→</span>
                                <span className="font-medium text-slate-900">{c.diemCuoi || '—'}</span>
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          {/* 5. KM khách (Làm tròn khi tham chiếu) */}
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                              <span>{formatNumber(Math.round(Number(c.kmCoKhach || 0)), 0)} km</span>
                              {c.kmCoKhach != null && Math.abs(c.kmCoKhach - Math.round(c.kmCoKhach)) > 0.001 && (
                                <span className="text-[10px] text-slate-400 font-normal">
                                  (gốc: {formatNumber(c.kmCoKhach, 2)})
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 6. Chờ */}
                          <td className="py-2.5 px-3 text-right font-mono text-slate-700 whitespace-nowrap">
                            {(() => {
                              if (isPhuQuoc && c.batDau && c.ketThuc) {
                                const t1 = new Date(c.batDau).getTime();
                                const t2 = new Date(c.ketThuc).getTime();
                                if (t2 > t1) return `${Math.round((t2 - t1) / 60000)} p`;
                              }
                              return `${c.thoiGianCho || 0} p`;
                            })()}
                          </td>

                          {/* 7. Đồng hồ thô */}
                          <td className="py-2.5 px-3 text-right font-mono text-blue-700 font-bold bg-blue-50/20 whitespace-nowrap">
                            {formatCurrency(c.thanhTien)}
                          </td>

                          {/* 8. Thực thu (TX nhập) */}
                          <td className="py-2.5 px-3 text-right font-mono text-[11px] bg-slate-50/60 border-l border-slate-100 whitespace-nowrap">
                            {c.thucThu != null && Number(c.thucThu) > 0 ? (
                              <span className="font-bold text-slate-800">{formatCurrency(c.thucThu)}</span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          {/* 9. KM vượt (Preview) */}
                          <td className="py-2.5 px-3 text-right font-mono bg-blue-50/30 border-l border-blue-100 whitespace-nowrap">
                            {kmVuot > 0 ? (
                              <span className="font-extrabold text-amber-700">
                                +{formatNumber(kmVuot, 0)} km
                              </span>
                            ) : (
                              <span className="text-emerald-700 font-medium">0 km</span>
                            )}
                          </td>

                          {/* 10. Truy thu KM (Preview) */}
                          <td className="py-2.5 px-3 text-right font-mono bg-amber-50/40 border-l border-amber-200 whitespace-nowrap">
                            {isCandHuyKhongDu20Km ? (
                              <span className="text-amber-800 text-[10px] font-semibold">0 đ (Hủy &lt;20km)</span>
                            ) : tienTruyThuKm > 0 ? (
                              <span className="font-extrabold text-amber-800">
                                +{formatCurrency(tienTruyThuKm)}
                              </span>
                            ) : (
                              <span className="text-slate-400">0 đ</span>
                            )}
                          </td>

                          {/* 11. Doanh thu thực tế (Preview) */}
                          <td className="py-2.5 px-3 text-right font-mono font-black text-emerald-900 text-[12px] bg-emerald-50/60 border-l border-emerald-200 font-heading whitespace-nowrap">
                            <div className="flex flex-col items-end justify-center gap-0.5 whitespace-nowrap">
                              <div className="flex items-center gap-1">
                                <span>{formatCurrency(c.doanhThuThucTePreview ?? doanhThuThucTe)}</span>
                                {isCandHuyKhongDu20Km && !c.idXanhSm && !c.idCuocVnpay ? (
                                  <span className="text-[9px] font-bold text-amber-900 bg-amber-100 border border-amber-300 px-1 py-0.2 rounded" title="KM thực tế < 20km -> Doanh thu tính theo ĐH thô">
                                    ĐH thô (&lt;20km)
                                  </span>
                                ) : preview.isGiam15 && !c.idXanhSm && !c.idCuocVnpay ? (
                                  <span className="text-[9px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-1 py-0.2 rounded">
                                    -15% BV
                                  </span>
                                ) : null}
                              </div>

                              {/* Ghi chú thứ tự ưu tiên */}
                              {c.idXanhSm ? (
                                <span className="text-[9px] text-emerald-800 bg-emerald-50 px-1 py-0.2 rounded border border-emerald-200 font-bold" title="Trùng hợp đồng và Xanh SM: Ưu tiên tính doanh thu theo Xanh SM">
                                  ✓ Ưu tiên Xanh SM
                                </span>
                              ) : c.idCuocVnpay ? (
                                <span className="text-[9px] text-sky-800 bg-sky-50 px-1 py-0.2 rounded border border-sky-200 font-bold" title="Trùng hợp đồng và VNPAY: Ưu tiên tính doanh thu theo VNPAY">
                                  ✓ Ưu tiên VNPAY
                                </span>
                              ) : c.idCuocApp ? (
                                <span className="text-[9px] text-amber-800 bg-amber-50 px-1 py-0.2 rounded border border-amber-200 font-bold" title="Trùng hợp đồng và App Khách Hàng: Ưu tiên tính doanh thu theo Hợp đồng">
                                  ✓ Ưu tiên Hợp đồng
                                </span>
                              ) : null}
                            </div>
                          </td>

                          {/* 12. Nút thao tác */}
                          <td className={`py-2.5 px-3 text-center sticky right-0 shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.06)] border-l border-slate-200 whitespace-nowrap z-10 ${
                            isCurrent
                              ? isCandHuyKhongDu20Km ? 'bg-amber-50' : 'bg-[#F1F8E9]'
                              : 'bg-white'
                          }`}>
                            {isCurrent ? (
                              <div className="flex items-center justify-center gap-1.5 whitespace-nowrap">
                                <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                                  isCandHuyKhongDu20Km
                                    ? 'bg-amber-100 border-amber-300 text-amber-950'
                                    : 'bg-emerald-100 border-emerald-300 text-emerald-800'
                                }`}>
                                  {isCandHuyKhongDu20Km ? 'Hủy < 20km (Đang gán)' : '✓ Đang gán'}
                                </span>
                                <button
                                  type="button"
                                  onClick={handleUnlink}
                                  disabled={actionLoading}
                                  className="px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
                                  title="Hủy gán cuốc này"
                                >
                                  Hủy gán
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleAssignTrip(c.id)}
                                disabled={actionLoading}
                                className={`px-3 py-1 rounded-md text-[11px] font-extrabold transition cursor-pointer disabled:opacity-50 flex items-center gap-1 mx-auto whitespace-nowrap ${
                                  isCandHuyKhongDu20Km && !c.idXanhSm && !c.idCuocVnpay
                                    ? 'bg-amber-500 hover:bg-amber-600 text-white shadow-2xs'
                                    : hasOtherHd
                                    ? 'bg-amber-500 hover:bg-amber-600 text-white shadow-2xs'
                                    : 'bg-[#8BC34A] hover:bg-[#7CB342] text-slate-950 shadow-xs'
                                }`}
                                title={
                                  isCandHuyKhongDu20Km && !c.idXanhSm && !c.idCuocVnpay
                                    ? 'Cuốc có km thực tế < 20km -> Gán sẽ ghi nhận Hủy do không đủ 20km và tính theo đồng hồ thô'
                                    : hasOtherHd
                                    ? `Đang gán cho HĐ khác (${c.maHopDong}). Bấm để chuyển sang HĐ này.`
                                    : c.idXanhSm
                                    ? `Gán cuốc này vào hợp đồng (Giữ nguyên liên kết Xanh SM, ưu tiên doanh thu Xanh SM)`
                                    : c.idCuocVnpay
                                    ? `Gán cuốc này vào hợp đồng (Giữ nguyên liên kết VNPAY, ưu tiên doanh thu VNPAY)`
                                    : c.idCuocApp
                                    ? `Gán cuốc này vào hợp đồng (Giữ nguyên liên kết App KH, ưu tiên doanh thu Hợp đồng)`
                                    : 'Gán cuốc này cho hợp đồng'
                                }
                              >
                                <LinkIcon size={12} />
                                <span>{isCandHuyKhongDu20Km && !c.idXanhSm && !c.idCuocVnpay ? 'Gán (Hủy < 20km)' : hasOtherHd ? 'Chuyển sang HĐ này' : 'Gán cuốc này'}</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3 border-t border-slate-100 bg-[#F4F9EE]/60 flex items-center justify-between flex-none text-xs text-slate-600">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#8BC34A]"></span>
            <span>
              Quy chuẩn Nam Thắng: Xe 5 chỗ truy thu <strong>8.500 đ/km</strong>, 7 chỗ <strong>10.500 đ/km</strong>. Giờ chờ miễn phí 15p đầu.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleChuyenTiepCaTiepTheo}
              disabled={actionLoading}
              className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 font-bold rounded-lg transition cursor-pointer text-xs flex items-center gap-1.5 disabled:opacity-50 shadow-2xs"
              title={`Chuyển tiếp hợp đồng này sang ca đối soát tiếp theo (${nextShiftVN})`}
            >
              <Clock size={13} />
              <span>Chuyển tiếp lên ca tiếp theo ({nextShiftVN})</span>
            </button>
            {hopDong.isHuy ? (
              <button
                type="button"
                onClick={handleToggleHuyHopDong}
                disabled={actionLoading}
                className="px-3 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-300 font-bold rounded-lg transition cursor-pointer text-xs flex items-center gap-1.5 disabled:opacity-50 shadow-2xs"
                title="Khôi phục hợp đồng này"
              >
                <RotateCcw size={13} />
                <span>Khôi phục HĐ</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleToggleHuyHopDong}
                disabled={actionLoading}
                className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 font-bold rounded-lg transition cursor-pointer text-xs flex items-center gap-1.5 disabled:opacity-50 shadow-2xs"
                title="Hủy hợp đồng này (doanh thu về 0 và gỡ liên kết)"
              >
                <Ban size={13} />
                <span>Hủy Hợp Đồng</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-lg transition cursor-pointer text-xs"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>

      {/* Popup bắt buộc nhập lý do/ghi chú khi Hủy Hợp Đồng */}
      {showCancelPrompt && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-lg w-full overflow-hidden flex flex-col animate-in zoom-in-95 duration-150">
            <div className="px-5 py-4 text-white flex items-center justify-between bg-gradient-to-r from-rose-600 via-rose-700 to-red-700">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center shadow-inner">
                  <Ban size={20} className="text-white" />
                </div>
                <div>
                  <h3 className="font-bold text-sm font-heading">
                    Xác Nhận Hủy Hợp Đồng ({hopDong.maHopDong})
                  </h3>
                  <div className="text-[11px] text-white/85">
                    Doanh thu về 0 đ, ghi chú hiển thị tại cột GHI CHÚ &amp; Mục 12
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCancelPrompt(false)}
                disabled={actionLoading}
                className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/80 hover:text-white transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <div className="p-3 rounded-xl border bg-rose-50 border-rose-200 text-rose-950 space-y-1">
                <p className="font-bold text-rose-950 flex items-center gap-1.5">
                  <AlertCircle size={14} className="text-rose-600 shrink-0" />
                  <span>Quy định bắt buộc khi hủy hợp đồng:</span>
                </p>
                <p className="text-[11px] text-rose-900 leading-relaxed">
                  • Hệ thống sẽ tự động gỡ bỏ liên kết với cuốc đồng hồ và đưa doanh thu hợp đồng về 0 đ.
                </p>
                <p className="text-[11px] text-rose-900 leading-relaxed">
                  • <strong>Bắt buộc phải nhập lý do/ghi chú hủy</strong>. Ghi chú này sẽ xuất hiện tại <strong>cột GHI CHÚ</strong> trong tab Hợp Đồng và <strong>Mục 12. GHI CHÚ</strong> (Tổng Hợp DT).
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1.5">
                  Gợi ý lý do nhanh:
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'Khách hủy chuyến',
                    'Trùng cuốc xe',
                    'Khách đi phương tiện khác',
                    'Sai thông tin cuốc/hợp đồng',
                    'Khách không liên lạc được',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setCancelNoteInput(preset);
                        setCancelNoteError('');
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-rose-50 hover:border-rose-300 hover:text-rose-800 text-[11px] font-semibold text-slate-700 transition cursor-pointer"
                    >
                      + {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1 flex items-center justify-between">
                  <span>
                    Lý do / Ghi chú hủy <span className="text-rose-600 font-black">* (Bắt buộc)</span>
                  </span>
                  <span className="text-[10.5px] font-normal text-slate-500">
                    Hiển thị tại cột GHI CHÚ (Hợp Đồng)
                  </span>
                </label>
                <textarea
                  rows={3}
                  autoFocus
                  value={cancelNoteInput}
                  onChange={(e) => {
                    setCancelNoteInput(e.target.value);
                    setCancelNoteError('');
                  }}
                  placeholder="Nhập chi tiết lý do hủy hợp đồng (ví dụ: Khách hủy chuyến, trùng cuốc xe, sai thông tin 2 chiều...)..."
                  className={`w-full px-3 py-2 text-xs rounded-xl border bg-slate-50 focus:bg-white focus:outline-none transition resize-none ${
                    cancelNoteError
                      ? 'border-rose-500 ring-2 ring-rose-500/20'
                      : 'border-slate-300 focus:border-rose-500 focus:ring-1 focus:ring-rose-500'
                  }`}
                />
                {cancelNoteError && (
                  <p className="text-[11px] text-rose-600 font-bold mt-1 flex items-center gap-1">
                    <AlertCircle size={12} className="shrink-0" />
                    <span>{cancelNoteError}</span>
                  </p>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowCancelPrompt(false)}
                disabled={actionLoading}
                className="px-4 py-2 rounded-xl border border-slate-200 hover:bg-white text-slate-700 font-medium transition cursor-pointer text-xs"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={actionLoading || !cancelNoteInput.trim()}
                onClick={handleConfirmCancelWithNote}
                className={`px-5 py-2 rounded-xl text-white font-bold transition cursor-pointer text-xs flex items-center gap-1.5 shadow-sm ${
                  !cancelNoteInput.trim() || actionLoading
                    ? 'bg-rose-300 cursor-not-allowed'
                    : 'bg-rose-700 hover:bg-rose-800'
                }`}
              >
                <Ban size={13} />
                <span>{actionLoading ? 'Đang xử lý hủy...' : 'Xác Nhận Hủy Hợp Đồng'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Tooltip hiển thị thông tin hợp đồng khi hover */}
      <AssignedHopDongTooltip
        data={hoveredHd?.data || null}
        position={hoveredHd?.pos || null}
      />

      {/* Floating Tooltip hiển thị thông tin Xanh SM (cho phép copy ID, xem thời gian & giá cước) */}
      <AssignedXanhSmTooltip
        data={hoveredXsm?.data || null}
        position={hoveredXsm?.pos || null}
        onMouseEnter={() => {
          if (xsmHideTimerRef.current) {
            clearTimeout(xsmHideTimerRef.current);
            xsmHideTimerRef.current = null;
          }
        }}
        onMouseLeave={handleMouseLeaveXsmBadge}
      />
    </div>
  );
}
