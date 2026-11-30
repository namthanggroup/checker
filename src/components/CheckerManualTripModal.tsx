'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Plus,
  Loader2,
  Car,
  User,
  Clock,
  MapPin,
  Coins,
  FileText,
  Smartphone,
  CreditCard,
  Zap,
  Gauge,
  CheckCircle2,
  CornerDownLeft,
} from 'lucide-react';
import { normalizeDriverCode } from '@/lib/driverCodeNormalizer';
import SmartDateTimeInput, {
  parseSmartDateTimeInput,
  addMinutesToIsoLocal,
} from '@/components/SmartDateTimeInput';

export type ManualCreatableTab =
  | 'cuoc-xe-dong-ho'
  | 'hop-dong-tour'
  | 'cuoc-xe-app'
  | 'cuoc-xe-vnpay'
  | 'cuoc-xe-xanh-sm';

interface VehicleOption {
  soTai: string;
  bienKiemSoat: string;
  soCho?: number;
  maTaiXe?: string;
  hoTenTaiXe?: string;
  sdtTaiXe?: string;
}

interface DriverOption {
  maTaiXe: string;
  hoTenTaiXe: string;
  sdtTaiXe?: string;
}

interface CheckerManualTripModalProps {
  isOpen: boolean;
  initialTab: ManualCreatableTab;
  caDoiSoat: string;
  selectedKhuVuc: string;
  currentUserId?: number | string | null;
  onClose: () => void;
  onCreated: () => Promise<void> | void;
}

const TAB_CONFIGS: {
  id: ManualCreatableTab;
  label: string;
  fullTitle: string;
  badgeColor: string;
  icon: React.ReactNode;
}[] = [
  {
    id: 'cuoc-xe-dong-ho',
    label: 'Đồng Hồ (Thô)',
    fullTitle: 'Tạo Thủ Công Cuốc Xe Đồng Hồ (Thô)',
    badgeColor: 'bg-emerald-600 text-white',
    icon: <Gauge size={14} />,
  },
  {
    id: 'hop-dong-tour',
    label: 'Hợp Đồng',
    fullTitle: 'Tạo Thủ Công Hợp Đồng / Tour',
    badgeColor: 'bg-purple-600 text-white',
    icon: <FileText size={14} />,
  },
  {
    id: 'cuoc-xe-app',
    label: 'App KH',
    fullTitle: 'Tạo Thủ Công Cuốc App Khách Hàng',
    badgeColor: 'bg-sky-600 text-white',
    icon: <Smartphone size={14} />,
  },
  {
    id: 'cuoc-xe-vnpay',
    label: 'VNPAY',
    fullTitle: 'Tạo Thủ Công Cuốc Xe VNPAY',
    badgeColor: 'bg-indigo-600 text-white',
    icon: <CreditCard size={14} />,
  },
  {
    id: 'cuoc-xe-xanh-sm',
    label: 'Xanh SM',
    fullTitle: 'Tạo Thủ Công Cuốc Xe Xanh SM (GSM)',
    badgeColor: 'bg-teal-600 text-white',
    icon: <Zap size={14} />,
  },
];

function formatMoneyInput(val: string): string {
  const digits = String(val || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  return Number(digits).toLocaleString('vi-VN');
}

function getDefaultDateTimeLocal(caDoiSoat: string, offsetMinutes = 0): string {
  const now = new Date();
  now.setMinutes(now.getMinutes() + offsetMinutes);
  const pad = (n: number) => String(n).padStart(2, '0');
  const hh = now.getHours();
  let datePart = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (caDoiSoat && /^\d{4}-\d{2}-\d{2}$/.test(caDoiSoat)) {
    if (hh < 5) {
      const [y, mo, d] = caDoiSoat.split('-').map(Number);
      const nextDay = new Date(Date.UTC(y, mo - 1, d + 1));
      datePart = `${nextDay.getUTCFullYear()}-${pad(nextDay.getUTCMonth() + 1)}-${pad(
        nextDay.getUTCDate()
      )}`;
    } else {
      datePart = caDoiSoat;
    }
  }
  return `${datePart}T${pad(hh)}:${pad(now.getMinutes())}:00`;
}

export default function CheckerManualTripModal({
  isOpen,
  initialTab,
  caDoiSoat,
  selectedKhuVuc,
  currentUserId,
  onClose,
  onCreated,
}: CheckerManualTripModalProps) {
  const [tab, setTab] = useState<ManualCreatableTab>(initialTab);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const batDauInputRef = useRef<HTMLInputElement | null>(null);
  const rawBatDauRef = useRef<string>('');
  const rawKetThucRef = useRef<string>('');
  const [hasEditedKetThuc, setHasEditedKetThuc] = useState(false);

  const [vehicles, setVehicles] = useState<VehicleOption[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [showSoTaiDropdown, setShowSoTaiDropdown] = useState(false);
  const [showDriverDropdown, setShowDriverDropdown] = useState(false);

  // Common fields
  const [soTai, setSoTai] = useState('');
  const [bienKiemSoat, setBienKiemSoat] = useState('');
  const [soCho, setSoCho] = useState<'5 chỗ' | '7 chỗ'>('5 chỗ');
  const [hoTenLaiXe, setHoTenLaiXe] = useState('');
  const [maNhanVien, setMaNhanVien] = useState('');
  const [sdtLaiXe, setSdtLaiXe] = useState('');
  const [diemDi, setDiemDi] = useState('');
  const [diemDen, setDiemDen] = useState('');
  const [ghiChu, setGhiChu] = useState('');

  // Time fields
  const [thoiGianBatDau, setThoiGianBatDau] = useState('');
  const [thoiGianKetThuc, setThoiGianKetThuc] = useState('');

  // Tab-specific fields
  const [maDon, setMaDon] = useState(''); // maHopDong / maCuocApp / maGiaoDich / orderId
  const [kmCoKhach, setKmCoKhach] = useState('');
  const [kmRong, setKmRong] = useState('');
  const [thoiGianCho, setThoiGianCho] = useState('0');
  const [thanhTien, setThanhTien] = useState('');
  const [thucThu, setThucThu] = useState('');

  // Hợp đồng
  const [giaHopDong, setGiaHopDong] = useState('');
  const [kmQuyDinh, setKmQuyDinh] = useState('');
  const [gioChoQuyDinh, setGioChoQuyDinh] = useState('1');
  const [chieuDi, setChieuDi] = useState<'1 chiều' | '2 chiều'>('1 chiều');
  const [loaiHopDong, setLoaiHopDong] = useState('Hợp đồng thường');
  const [khachDoiTuong, setKhachDoiTuong] = useState('');
  const [tienKhuyenMai, setTienKhuyenMai] = useState('');

  // App KH & VNPAY
  const [hoTenKhachHang, setHoTenKhachHang] = useState('');
  const [sdtKhachHang, setSdtKhachHang] = useState('');

  // Xanh SM
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [veViGsmCustom, setVeViGsmCustom] = useState('');
  const [tipAmount, setTipAmount] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setTab(initialTab);
    setErrorMsg(null);
    setSuccessMsg(null);
    setHasEditedKetThuc(false);
    setSoTai('');
    setBienKiemSoat('');
    setSoCho('5 chỗ');
    setHoTenLaiXe('');
    setMaNhanVien('');
    setSdtLaiXe('');
    setDiemDi('');
    setDiemDen('');
    setGhiChu('');
    setMaDon('');
    setKmCoKhach('');
    setKmRong('');
    setThoiGianCho('0');
    setThanhTien('');
    setThucThu('');
    setGiaHopDong('');
    setKmQuyDinh('');
    setGioChoQuyDinh('1');
    setChieuDi('1 chiều');
    setLoaiHopDong('Hợp đồng thường');
    setKhachDoiTuong('');
    setTienKhuyenMai('');
    setHoTenKhachHang('');
    setSdtKhachHang('');
    setPaymentMethod('cash');
    setVeViGsmCustom('');
    setTipAmount('');
    const initStart = getDefaultDateTimeLocal(caDoiSoat, -15);
    const initEnd = getDefaultDateTimeLocal(caDoiSoat, 0);
    setThoiGianBatDau(initStart);
    setThoiGianKetThuc(initEnd);
    rawBatDauRef.current = initStart;
    rawKetThucRef.current = initEnd;

    // Load vehicles & drivers
    const params = new URLSearchParams({
      mode: 'options',
      caDoiSoat: caDoiSoat || '',
      khuVuc: selectedKhuVuc || 'ALL',
    });
    fetch(`/api/checker/tra-truoc-tra-sau?${params.toString()}`, {
      headers: {
        ...(currentUserId ? { 'x-user-id': String(currentUserId) } : {}),
      },
    })
      .then((r) => r.json())
      .then((json) => {
        if (json.success) {
          setVehicles(Array.isArray(json.vehicles) ? json.vehicles : []);
          setDrivers(Array.isArray(json.drivers) ? json.drivers : []);
        }
      })
      .catch(() => {});
  }, [isOpen, initialTab, caDoiSoat, selectedKhuVuc, currentUserId]);

  const filteredVehicles = useMemo(() => {
    const q = soTai.trim().toLowerCase();
    if (!q) return vehicles.slice(0, 30);
    return vehicles
      .filter(
        (v) =>
          v.soTai.toLowerCase().includes(q) ||
          (v.bienKiemSoat || '').toLowerCase().includes(q) ||
          (v.hoTenTaiXe || '').toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [vehicles, soTai]);

  const filteredDrivers = useMemo(() => {
    const q = (hoTenLaiXe || maNhanVien).trim().toLowerCase();
    if (!q) return drivers.slice(0, 30);
    return drivers
      .filter(
        (d) =>
          d.hoTenTaiXe.toLowerCase().includes(q) ||
          d.maTaiXe.toLowerCase().includes(q) ||
          (d.sdtTaiXe || '').includes(q)
      )
      .slice(0, 30);
  }, [drivers, hoTenLaiXe, maNhanVien]);

  if (!isOpen) return null;

  const activeCfg = TAB_CONFIGS.find((t) => t.id === tab) || TAB_CONFIGS[0];

  const handleSelectVehicle = (v: VehicleOption) => {
    setSoTai(v.soTai);
    if (v.bienKiemSoat) setBienKiemSoat(v.bienKiemSoat);
    setSoCho(Number(v.soCho) >= 7 ? '7 chỗ' : '5 chỗ');
    if (v.hoTenTaiXe) setHoTenLaiXe(v.hoTenTaiXe);
    if (v.maTaiXe) setMaNhanVien(normalizeDriverCode(v.maTaiXe));
    if (v.sdtTaiXe) setSdtLaiXe(v.sdtTaiXe);
    setShowSoTaiDropdown(false);
  };

  const handleSelectDriver = (d: DriverOption) => {
    setHoTenLaiXe(d.hoTenTaiXe);
    setMaNhanVien(normalizeDriverCode(d.maTaiXe));
    if (d.sdtTaiXe) setSdtLaiXe(d.sdtTaiXe);
    setShowDriverDropdown(false);
  };

  const handleBatDauChange = (newIso: string) => {
    setThoiGianBatDau(newIso);
    if (newIso && !hasEditedKetThuc) {
      const offsetMins = tab === 'hop-dong-tour' ? 60 : 15;
      const autoEnd = addMinutesToIsoLocal(newIso, offsetMins, caDoiSoat);
      setThoiGianKetThuc(autoEnd);
      rawKetThucRef.current = autoEnd;
    }
  };

  const submitTrip = async (keepOpenForNext: boolean) => {
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!soTai.trim() && !bienKiemSoat.trim()) {
      setErrorMsg('Vui lòng nhập Số hiệu xe (Số tài) hoặc Biển kiểm soát!');
      return;
    }

    // Chuẩn hóa & kiểm tra chặt chẽ ngày giờ bắt đầu / kết thúc (kể cả khi user bấm Enter/Ctrl+Enter ngay khi vừa gõ 1620)
    const rawStartCandidate = (rawBatDauRef.current || thoiGianBatDau || '').trim();
    const parsedStart = parseSmartDateTimeInput(rawStartCandidate, caDoiSoat);
    if (!parsedStart) {
      setErrorMsg(
        'Thời gian bắt đầu / đón chưa hợp lệ! Vui lòng gõ theo dạng DD/MM/YYYY HH:mm:ss (hoặc chỉ gõ nhanh GiờPhút VD: 1620).'
      );
      batDauInputRef.current?.focus();
      return;
    }
    const finalBatDau = parsedStart.iso;
    setThoiGianBatDau(finalBatDau);

    let finalKetThuc = '';
    if (tab !== 'cuoc-xe-vnpay') {
      const rawEndCandidate = (rawKetThucRef.current || thoiGianKetThuc || '').trim();
      if (rawEndCandidate) {
        const parsedEnd = parseSmartDateTimeInput(rawEndCandidate, caDoiSoat);
        if (!parsedEnd) {
          setErrorMsg(
            'Thời gian kết thúc / trả chưa hợp lệ! Vui lòng gõ theo dạng DD/MM/YYYY HH:mm:ss (hoặc gõ nhanh GiờPhút VD: 1635, hoặc để trống).'
          );
          return;
        }
        if (parsedEnd.iso < finalBatDau) {
          setErrorMsg(
            `Thời gian kết thúc (${parsedEnd.display}) không được nhỏ hơn Thời gian bắt đầu (${parsedStart.display})!`
          );
          return;
        }
        finalKetThuc = parsedEnd.iso;
        setThoiGianKetThuc(finalKetThuc);
      }
    }

    const payload: Record<string, any> = {
      tab,
      caDoiSoat,
      khuVuc: selectedKhuVuc !== 'ALL' ? selectedKhuVuc : undefined,
      soTai: soTai.trim().toUpperCase(),
      bienKiemSoat: bienKiemSoat.trim().toUpperCase(),
      ghiChu: ghiChu.trim(),
    };

    if (tab === 'cuoc-xe-dong-ho') {
      payload.batDau = finalBatDau;
      payload.ketThuc = finalKetThuc || finalBatDau;
      payload.kmCoKhach = kmCoKhach;
      payload.kmRong = kmRong;
      payload.thoiGianCho = thoiGianCho;
      payload.thanhTien = thanhTien;
      payload.thucThu = thucThu || thanhTien;
      payload.diemDau = diemDi.trim();
      payload.diemCuoi = diemDen.trim();
      payload.hoTenTaiXe = hoTenLaiXe.trim();
      payload.maTaiXe = normalizeDriverCode(maNhanVien);
      payload.maCuoc = maDon.trim();
    } else if (tab === 'hop-dong-tour') {
      payload.maHopDong = maDon.trim();
      payload.thoiGianBatDau = finalBatDau;
      payload.thoiGianKetThuc = finalKetThuc;
      payload.diemDon = diemDi.trim();
      payload.diemTra = diemDen.trim();
      payload.giaHopDong = giaHopDong;
      payload.kmQuyDinh = kmQuyDinh;
      payload.gioChoQuyDinh = gioChoQuyDinh;
      payload.soCho = soCho;
      payload.chieuDi = chieuDi;
      payload.loaiHopDong = loaiHopDong;
      payload.khachDoiTuong = khachDoiTuong.trim();
      payload.tienKhuyenMai = tienKhuyenMai;
      payload.hoTen = hoTenLaiXe.trim();
      payload.maNhanVien = normalizeDriverCode(maNhanVien);
    } else if (tab === 'cuoc-xe-app') {
      payload.maCuocApp = maDon.trim();
      payload.thoiGianLenXe = finalBatDau;
      payload.thoiGianXuongXe = finalKetThuc || finalBatDau;
      payload.kmApp = kmCoKhach;
      payload.giaApp = thanhTien;
      payload.tienKhuyenMai = tienKhuyenMai;
      payload.diaDiemDon = diemDi.trim();
      payload.diaDiemTra = diemDen.trim();
      payload.hoTenKh = hoTenKhachHang.trim();
      payload.dienThoaiKh = sdtKhachHang.trim();
      payload.dienThoaiTaiXe = sdtLaiXe.trim();
      payload.loaiDichVu = soCho === '7 chỗ' ? 'Taxi 7 chỗ' : 'Taxi 4 chỗ';
    } else if (tab === 'cuoc-xe-vnpay') {
      payload.maGiaoDich = maDon.trim();
      payload.thoiGianPhatSinh = finalBatDau;
      payload.kmVnpay = kmCoKhach;
      payload.tienCuoc = thanhTien;
      payload.diemDon = diemDi.trim();
      payload.diemTra = diemDen.trim();
      payload.hoTen = hoTenLaiXe.trim();
      payload.maLaiXe = normalizeDriverCode(maNhanVien);
      payload.dienThoaiLaiXe = sdtLaiXe.trim();
      payload.tenKhachHang = hoTenKhachHang.trim();
      payload.dienThoaiKh = sdtKhachHang.trim();
      payload.dichVu = soCho === '7 chỗ' ? 'Taxi 7 chỗ' : 'Taxi 4 chỗ';
    } else if (tab === 'cuoc-xe-xanh-sm') {
      payload.orderId = maDon.trim();
      payload.orderTime = finalBatDau;
      payload.completedTime = finalKetThuc || undefined;
      payload.distance = kmCoKhach;
      payload.totalFeeDisplay = thanhTien;
      payload.discount = tienKhuyenMai;
      payload.tipAmount = tipAmount;
      payload.totalPayDisplay = veViGsmCustom || undefined;
      payload.paymentMethod = paymentMethod;
      payload.pickUpAddress = diemDi.trim();
      payload.dropOffAddress = diemDen.trim();
      payload.hoTen = hoTenLaiXe.trim();
      payload.maNhanVien = normalizeDriverCode(maNhanVien);
      payload.driverPhoneNumber = sdtLaiXe.trim();
      payload.customerPhoneNumber = sdtKhachHang.trim();
    }

    try {
      setIsSubmitting(true);
      const res = await fetch('/api/checker/tao-cuoc-thu-cong', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(currentUserId ? { 'x-user-id': String(currentUserId) } : {}),
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Không thể tạo cuốc xe thủ công');
      }
      await onCreated();

      if (!keepOpenForNext) {
        onClose();
        return;
      }

      // Chế độ Nhập liên tục: giữ nguyên thông tin xe/lái xe, tịnh tiến giờ bắt đầu = giờ kết thúc cuốc vừa tạo
      const nextStart = finalKetThuc || addMinutesToIsoLocal(finalBatDau, 5, caDoiSoat);
      const nextEnd = addMinutesToIsoLocal(
        nextStart,
        tab === 'hop-dong-tour' ? 60 : 15,
        caDoiSoat
      );
      setHasEditedKetThuc(false);
      setThoiGianBatDau(nextStart);
      setThoiGianKetThuc(nextEnd);
      rawBatDauRef.current = nextStart;
      rawKetThucRef.current = nextEnd;

      setMaDon('');
      setDiemDi('');
      setDiemDen('');
      setKmCoKhach('');
      setKmRong('');
      setThoiGianCho('0');
      setThanhTien('');
      setThucThu('');
      setGiaHopDong('');
      setKmQuyDinh('');
      setTienKhuyenMai('');
      setVeViGsmCustom('');
      setTipAmount('');
      setHoTenKhachHang('');
      setSdtKhachHang('');
      setGhiChu('');
      setSuccessMsg(
        `${json.message || 'Đã tạo cuốc thành công!'} — Mời gõ tiếp giờ cho cuốc tiếp theo.`
      );

      requestAnimationFrame(() => {
        batDauInputRef.current?.focus();
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Có lỗi xảy ra khi lưu dữ liệu');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitTrip(false);
  };

  const handleFormKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !isSubmitting) {
      e.preventDefault();
      submitTrip(true);
    }
  };

  const computedTongKm =
    (Number(String(kmCoKhach || '0').replace(',', '.')) || 0) +
    (Number(String(kmRong || '0').replace(',', '.')) || 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-3"
      onClick={() => !isSubmitting && onClose()}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-gradient-to-r from-slate-900 to-slate-800 text-white flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold ${activeCfg.badgeColor}`}>
                {activeCfg.icon}
                {activeCfg.label}
              </span>
              <h3 className="text-sm sm:text-base font-bold">{activeCfg.fullTitle}</h3>
            </div>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Ca kinh doanh đối soát: <strong className="text-emerald-300">{caDoiSoat || 'Hiện tại'}</strong> — Tự động tham chiếu & dò khớp ngay sau khi tạo
            </p>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Quick Tab Switcher */}
        <div className="px-5 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-slate-500 mr-1">Loại cuốc tạo:</span>
          {TAB_CONFIGS.map((cfg) => {
            const active = cfg.id === tab;
            return (
              <button
                key={cfg.id}
                type="button"
                onClick={() => {
                  setTab(cfg.id);
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  active
                    ? `${cfg.badgeColor} shadow-xs`
                    : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {cfg.icon}
                <span>{cfg.label}</span>
              </button>
            );
          })}
        </div>

        {/* Form Body */}
        <form
          onSubmit={handleSubmit}
          onKeyDown={handleFormKeyDown}
          className="p-5 overflow-y-auto space-y-4 text-xs"
        >
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold text-xs">
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold text-xs flex items-center gap-2">
              <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Section 1: Phương tiện & Lái xe */}
          <div className="p-3.5 rounded-xl bg-slate-50/90 border border-slate-200 space-y-3">
            <div className="font-bold text-slate-700 flex items-center gap-1.5 text-xs">
              <Car size={14} className="text-emerald-600" />
              <span>1. Thông tin Phương tiện & Lái xe</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {/* Số tài */}
              <div className="relative">
                <label className="block font-bold text-slate-700 mb-1">
                  Số hiệu xe (Số tài) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={soTai}
                  onFocus={() => setShowSoTaiDropdown(true)}
                  onBlur={() => setTimeout(() => setShowSoTaiDropdown(false), 180)}
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase();
                    setSoTai(val);
                    setShowSoTaiDropdown(true);
                    const exact = vehicles.find((v) => v.soTai.toUpperCase() === val.trim());
                    if (exact) {
                      if (exact.bienKiemSoat) setBienKiemSoat(exact.bienKiemSoat);
                      setSoCho(Number(exact.soCho) >= 7 ? '7 chỗ' : '5 chỗ');
                      if (!hoTenLaiXe && exact.hoTenTaiXe) setHoTenLaiXe(exact.hoTenTaiXe);
                      if (!maNhanVien && exact.maTaiXe) setMaNhanVien(normalizeDriverCode(exact.maTaiXe));
                      if (!sdtLaiXe && exact.sdtTaiXe) setSdtLaiXe(exact.sdtTaiXe);
                    }
                  }}
                  placeholder="VD: CM8156, PQ1223..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                {showSoTaiDropdown && filteredVehicles.length > 0 && (
                  <div className="absolute z-30 left-0 right-0 mt-1 max-h-48 overflow-y-auto bg-white rounded-lg border border-slate-200 shadow-lg divide-y divide-slate-100">
                    {filteredVehicles.map((v) => (
                      <button
                        key={`${v.soTai}_${v.bienKiemSoat}`}
                        type="button"
                        onMouseDown={(ev) => {
                          ev.preventDefault();
                          handleSelectVehicle(v);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-emerald-50 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div>
                          <span className="font-mono font-bold text-emerald-700">{v.soTai}</span>
                          <span className="text-slate-500 ml-1.5">({v.bienKiemSoat || '—'})</span>
                        </div>
                        {v.hoTenTaiXe && (
                          <span className="text-[10px] text-slate-500 truncate max-w-[140px]">
                            {v.hoTenTaiXe}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Biển kiểm soát */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">Biển kiểm soát</label>
                <input
                  type="text"
                  value={bienKiemSoat}
                  onChange={(e) => setBienKiemSoat(e.target.value.toUpperCase())}
                  placeholder="Tự điền theo số tài..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {/* Số chỗ */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">Loại xe / Số chỗ</label>
                <select
                  value={soCho}
                  onChange={(e) => setSoCho(e.target.value as '5 chỗ' | '7 chỗ')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="5 chỗ">4 - 5 chỗ</option>
                  <option value="7 chỗ">7 chỗ</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {/* Họ tên lái xe */}
              <div className="relative">
                <label className="block font-bold text-slate-700 mb-1">
                  <User size={12} className="inline mr-1 text-slate-500" />
                  Họ tên lái xe
                </label>
                <input
                  type="text"
                  value={hoTenLaiXe}
                  onFocus={() => setShowDriverDropdown(true)}
                  onBlur={() => setTimeout(() => setShowDriverDropdown(false), 180)}
                  onChange={(e) => {
                    setHoTenLaiXe(e.target.value);
                    setShowDriverDropdown(true);
                  }}
                  placeholder="Nhập hoặc chọn lái xe..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                {showDriverDropdown && filteredDrivers.length > 0 && (
                  <div className="absolute z-30 left-0 right-0 mt-1 max-h-48 overflow-y-auto bg-white rounded-lg border border-slate-200 shadow-lg divide-y divide-slate-100">
                    {filteredDrivers.map((d) => (
                      <button
                        key={d.maTaiXe}
                        type="button"
                        onMouseDown={(ev) => {
                          ev.preventDefault();
                          handleSelectDriver(d);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-emerald-50 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="font-semibold text-slate-800 truncate">{d.hoTenTaiXe}</span>
                        <span className="font-mono text-[11px] font-bold text-emerald-700 shrink-0">
                          {d.maTaiXe}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Mã nhân viên */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">Mã NV lái xe</label>
                <input
                  type="text"
                  value={maNhanVien}
                  onChange={(e) => setMaNhanVien(e.target.value.toUpperCase())}
                  onBlur={() => setMaNhanVien((prev) => normalizeDriverCode(prev))}
                  placeholder="VD: CMB0526, RGB3410..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {/* SĐT lái xe */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">SĐT lái xe</label>
                <input
                  type="text"
                  value={sdtLaiXe}
                  onChange={(e) => setSdtLaiXe(e.target.value)}
                  placeholder="Tuỳ chọn..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Thời gian, Mã đơn & Lộ trình */}
          <div className="p-3.5 rounded-xl bg-slate-50/90 border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <div className="font-bold text-slate-700 flex items-center gap-1.5 text-xs">
                <Clock size={14} className="text-sky-600" />
                <span>2. Thời gian & Lộ trình chuyến đi</span>
              </div>
              <span className="text-[10.5px] text-slate-500 bg-white px-2 py-0.5 rounded-md border border-slate-200">
                Mẹo: Gõ liền số <strong className="font-mono text-emerald-700">1620</strong> (giờ phút) hoặc{' '}
                <strong className="font-mono text-emerald-700">251120261620</strong> rồi nhấn{' '}
                <strong className="font-mono text-slate-700">Tab</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {tab === 'cuoc-xe-vnpay'
                    ? 'Thời điểm phát sinh'
                    : tab === 'cuoc-xe-xanh-sm'
                    ? 'Thời gian đặt (Order Time)'
                    : 'Thời gian bắt đầu / đón'}{' '}
                  <span className="text-rose-500">*</span>
                </label>
                <SmartDateTimeInput
                  inputRef={batDauInputRef}
                  required
                  caDoiSoat={caDoiSoat}
                  value={thoiGianBatDau}
                  onChange={handleBatDauChange}
                  onRawChange={(raw) => {
                    rawBatDauRef.current = raw;
                  }}
                />
              </div>

              {tab !== 'cuoc-xe-vnpay' && (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {tab === 'cuoc-xe-xanh-sm' ? 'Thời gian hoàn thành' : 'Thời gian kết thúc / trả'}
                  </label>
                  <SmartDateTimeInput
                    caDoiSoat={caDoiSoat}
                    value={thoiGianKetThuc}
                    onUserInteract={() => setHasEditedKetThuc(true)}
                    onChange={(val) => setThoiGianKetThuc(val)}
                    onRawChange={(raw) => {
                      rawKetThucRef.current = raw;
                    }}
                  />
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {tab === 'hop-dong-tour'
                    ? 'Mã Hợp Đồng'
                    : tab === 'cuoc-xe-xanh-sm'
                    ? 'Mã Cuốc GSM (Order ID)'
                    : tab === 'cuoc-xe-vnpay'
                    ? 'Mã Giao Dịch VNPAY'
                    : tab === 'cuoc-xe-app'
                    ? 'Mã Cuốc App KH'
                    : 'Mã Cuốc (tuỳ chọn)'}
                </label>
                <input
                  type="text"
                  value={maDon}
                  onChange={(e) => setMaDon(e.target.value)}
                  placeholder="Bỏ trống = tự sinh mã"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  <MapPin size={12} className="inline mr-1 text-emerald-600" />
                  Điểm đón / Điểm đầu {tab === 'hop-dong-tour' && <span className="text-rose-500">*</span>}
                </label>
                <input
                  type="text"
                  value={diemDi}
                  onChange={(e) => setDiemDi(e.target.value)}
                  placeholder="Nhập địa điểm đón khách..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  <MapPin size={12} className="inline mr-1 text-rose-500" />
                  Điểm trả / Điểm cuối {tab === 'hop-dong-tour' && <span className="text-rose-500">*</span>}
                </label>
                <input
                  type="text"
                  value={diemDen}
                  onChange={(e) => setDiemDen(e.target.value)}
                  placeholder="Nhập địa điểm trả khách..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>
          </div>

          {/* Section 3: Cước phí & KM theo từng loại tab */}
          <div className="p-3.5 rounded-xl bg-emerald-50/50 border border-emerald-200 space-y-3">
            <div className="font-bold text-emerald-900 flex items-center gap-1.5 text-xs">
              <Coins size={14} className="text-emerald-700" />
              <span>3. Thông số KM & Doanh thu cước xe</span>
            </div>

            {tab === 'cuoc-xe-dong-ho' && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">KM có khách</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={kmCoKhach}
                      onChange={(e) => setKmCoKhach(e.target.value)}
                      placeholder="VD: 12.5"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">KM rỗng</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={kmRong}
                      onChange={(e) => setKmRong(e.target.value)}
                      placeholder="VD: 3.2"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Tổng KM</label>
                    <input
                      type="text"
                      readOnly
                      value={computedTongKm.toFixed(2)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-100 font-mono font-bold text-slate-700"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">TG chờ (phút)</label>
                    <input
                      type="number"
                      min="0"
                      value={thoiGianCho}
                      onChange={(e) => setThoiGianCho(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Thành tiền đồng hồ (đ) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={formatMoneyInput(thanhTien)}
                      onChange={(e) => setThanhTien(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="VD: 150.000"
                      className="w-full px-3 py-2 rounded-lg border border-emerald-400 bg-white font-mono font-bold text-emerald-800 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Thực thu lái xe nhập (đ)
                    </label>
                    <input
                      type="text"
                      value={formatMoneyInput(thucThu)}
                      onChange={(e) => setThucThu(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="Bỏ trống = bằng Thành tiền"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </div>
              </>
            )}

            {tab === 'hop-dong-tour' && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="col-span-2">
                    <label className="block font-bold text-slate-700 mb-1">
                      Giá hợp đồng đăng ký (đ) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={formatMoneyInput(giaHopDong)}
                      onChange={(e) => setGiaHopDong(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="VD: 350.000"
                      className="w-full px-3 py-2 rounded-lg border border-purple-400 bg-white font-mono font-bold text-purple-800 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">KM quy định</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={kmQuyDinh}
                      onChange={(e) => setKmQuyDinh(e.target.value)}
                      placeholder="VD: 30"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-purple-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Giờ chờ QĐ (giờ)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={gioChoQuyDinh}
                      onChange={(e) => setGioChoQuyDinh(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-purple-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Số chiều</label>
                    <select
                      value={chieuDi}
                      onChange={(e) => setChieuDi(e.target.value as '1 chiều' | '2 chiều')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800"
                    >
                      <option value="1 chiều">1 chiều</option>
                      <option value="2 chiều">2 chiều</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Loại hợp đồng</label>
                    <select
                      value={loaiHopDong}
                      onChange={(e) => setLoaiHopDong(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800"
                    >
                      <option value="Hợp đồng thường">Hợp đồng thường</option>
                      <option value="Hợp đồng chiến lược">Hợp đồng chiến lược</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Tiền khuyến mãi (đ)</label>
                    <input
                      type="text"
                      value={formatMoneyInput(tienKhuyenMai)}
                      onChange={(e) => setTienKhuyenMai(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="0"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-800"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Đối tượng khách (Bệnh viện / Bến tàu - nếu có)
                  </label>
                  <input
                    type="text"
                    value={khachDoiTuong}
                    onChange={(e) => setKhachDoiTuong(e.target.value)}
                    placeholder="Bỏ trống nếu là khách thường..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800"
                  />
                </div>
              </>
            )}

            {tab === 'cuoc-xe-app' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Giá cước App KH (đ) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={formatMoneyInput(thanhTien)}
                      onChange={(e) => setThanhTien(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="VD: 85.000"
                      className="w-full px-3 py-2 rounded-lg border border-sky-400 bg-white font-mono font-bold text-sky-800 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Quãng đường App (KM)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={kmCoKhach}
                      onChange={(e) => setKmCoKhach(e.target.value)}
                      placeholder="VD: 5.8"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Tiền khuyến mãi (đ)</label>
                    <input
                      type="text"
                      value={formatMoneyInput(tienKhuyenMai)}
                      onChange={(e) => setTienKhuyenMai(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="0"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-800"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Tên khách hàng</label>
                    <input
                      type="text"
                      value={hoTenKhachHang}
                      onChange={(e) => setHoTenKhachHang(e.target.value)}
                      placeholder="Tuỳ chọn..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">SĐT khách hàng</label>
                    <input
                      type="text"
                      value={sdtKhachHang}
                      onChange={(e) => setSdtKhachHang(e.target.value)}
                      placeholder="Tuỳ chọn..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800"
                    />
                  </div>
                </div>
              </>
            )}

            {tab === 'cuoc-xe-vnpay' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Tiền cước / Về ví VNPAY (đ) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={formatMoneyInput(thanhTien)}
                      onChange={(e) => setThanhTien(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="VD: 120.000"
                      className="w-full px-3 py-2 rounded-lg border border-indigo-400 bg-white font-mono font-bold text-indigo-800 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Quãng đường VNPAY (KM)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={kmCoKhach}
                      onChange={(e) => setKmCoKhach(e.target.value)}
                      placeholder="VD: 7.4"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-slate-800"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Tên khách hàng</label>
                    <input
                      type="text"
                      value={hoTenKhachHang}
                      onChange={(e) => setHoTenKhachHang(e.target.value)}
                      placeholder="Khách VNPAY..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">SĐT khách hàng</label>
                    <input
                      type="text"
                      value={sdtKhachHang}
                      onChange={(e) => setSdtKhachHang(e.target.value)}
                      placeholder="Tuỳ chọn..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800"
                    />
                  </div>
                </div>
              </>
            )}

            {tab === 'cuoc-xe-xanh-sm' && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Giá GSM (Total Fee) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={formatMoneyInput(thanhTien)}
                      onChange={(e) => setThanhTien(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="VD: 95.000"
                      className="w-full px-3 py-2 rounded-lg border border-teal-400 bg-white font-mono font-bold text-teal-800 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Khuyến mãi (đ)</label>
                    <input
                      type="text"
                      value={formatMoneyInput(tienKhuyenMai)}
                      onChange={(e) => setTienKhuyenMai(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="0"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Khách trả / Về ví</label>
                    <input
                      type="text"
                      value={formatMoneyInput(veViGsmCustom)}
                      onChange={(e) => setVeViGsmCustom(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="Tự tính = Giá - KM"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Tiền Tip (đ)</label>
                    <input
                      type="text"
                      value={formatMoneyInput(tipAmount)}
                      onChange={(e) => setTipAmount(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="0"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-800"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Quãng đường GSM (KM)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={kmCoKhach}
                      onChange={(e) => setKmCoKhach(e.target.value)}
                      placeholder="VD: 6.5"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Hình thức thanh toán</label>
                    <select
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800"
                    >
                      <option value="cash">Tiền mặt (cash)</option>
                      <option value="card">Thẻ / Ví trả trước (card)</option>
                      <option value="ewallet">Ví điện tử (ewallet)</option>
                      <option value="corporate">Thẻ doanh nghiệp (corporate)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">SĐT khách hàng</label>
                    <input
                      type="text"
                      value={sdtKhachHang}
                      onChange={(e) => setSdtKhachHang(e.target.value)}
                      placeholder="Tuỳ chọn..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label className="block font-bold text-slate-700 mb-1">Ghi chú</label>
              <input
                type="text"
                value={ghiChu}
                onChange={(e) => setGhiChu(e.target.value)}
                placeholder="Ghi chú bổ sung (nếu có)..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800"
              />
            </div>
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-200">
            <span className="text-[11px] text-slate-500 hidden sm:inline">
              Phím tắt: <strong className="font-mono text-slate-700">Ctrl + Enter</strong> để Lưu & Nhập tiếp
            </span>
            <div className="flex items-center justify-end gap-2 ml-auto">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-bold hover:bg-slate-50 transition cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => submitTrip(true)}
                title="Lưu cuốc này và giữ nguyên xe để gõ tiếp cuốc kế tiếp (Ctrl + Enter)"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold transition cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? <Loader2 size={13} className="animate-spin" /> : <CornerDownLeft size={13} />}
                <span>Lưu & Nhập tiếp</span>
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs transition cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                <span>{isSubmitting ? 'Đang lưu & dò khớp...' : `Tạo ${activeCfg.label}`}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
