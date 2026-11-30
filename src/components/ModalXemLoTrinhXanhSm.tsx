'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  ExternalLink,
  RotateCcw,
  Loader2,
  AlertCircle,
  AlertTriangle,
  MapPin,
  Copy,
  Check,
  Zap,
  Maximize2,
  Minimize2,
  Navigation,
  Compass,
  CheckCircle2,
  ShieldCheck,
  Clock,
  Car,
  Flag,
  Play,
  Pause,
  Layers,
  ArrowRight,
  TrendingUp,
} from 'lucide-react';
import { CuocXeXanhSmRecord } from '@/types/checker';
import { GPSPoint, RouteMatchResult } from '@/lib/routeMatching';

interface ModalXemLoTrinhXanhSmProps {
  isOpen: boolean;
  onClose: () => void;
  orderId: string | null;
  record?: CuocXeXanhSmRecord | null;
}

interface ApiResponseData {
  success: boolean;
  orderId: string;
  market?: string;
  html?: string;
  message?: string;
  appRoute?: {
    pickup: [number, number] | null;
    dropoff: [number, number] | null;
    estPoints: [number, number][];
    actPoints: [number, number][];
    distanceKm: number;
    orderTime?: string;
  };
  cuocDongHo?: {
    id: number;
    soHieu: string;
    bienSo: string;
    batDau: string;
    ketThuc: string;
    ckBatDau?: string;
    ckKetThuc?: string;
    kmCoKhach: number;
    thanhTien: number;
  } | null;
  gpsRoute?: {
    vehiclePlate: string;
    pointsCount: number;
    points: GPSPoint[];
    startTime: string;
    endTime: string;
    gpsKm: number;
    hasGpsData: boolean;
    error?: string;
  };
  comparison?: RouteMatchResult & {
    kmApp: number;
    kmDongHo: number | null;
    kmGps: number | null;
    diffKm: number | null;
  };
}

// Hàm chuẩn hóa & hiển thị giờ:phút:giây tiếng Việt theo múi giờ địa phương
function formatTimeVN(dStr?: string | Date | null, includeDate = true): string {
  if (!dStr) return '—';
  try {
    const d = typeof dStr === 'string' ? new Date(dStr) : dStr;
    if (d instanceof Date && !isNaN(d.getTime())) {
      const pad = (n: number) => String(n).padStart(2, '0');
      const timePart = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
      return includeDate ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${timePart}` : timePart;
    }
    return String(dStr);
  } catch {
    return String(dStr);
  }
}

// Hàm tính thời lượng giữa 2 mốc thời gian
function calculateDurationStr(startStr?: string | Date | null, endStr?: string | Date | null): string {
  if (!startStr || !endStr) return '';
  try {
    const t1 = new Date(startStr).getTime();
    const t2 = new Date(endStr).getTime();
    if (isNaN(t1) || isNaN(t2) || t2 < t1) return '';
    const diffSec = Math.round((t2 - t1) / 1000);
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    if (mins === 0) return `${secs}s`;
    return secs > 0 ? `${mins}p ${secs}s` : `${mins} phút`;
  } catch {
    return '';
  }
}

export default function ModalXemLoTrinhXanhSm({
  isOpen,
  onClose,
  orderId,
  record,
}: ModalXemLoTrinhXanhSmProps) {
  // Tab state: 'compare' (So sánh App vs Skysoft) hoặc 'gsm_portal' (Cổng GSM gốc)
  const [activeTab, setActiveTab] = useState<'compare' | 'gsm_portal'>('compare');

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [apiData, setApiData] = useState<ApiResponseData | null>(null);
  const [isCopied, setIsCopied] = useState<boolean>(false);
  const [isFullScreen, setIsFullScreen] = useState<boolean>(false);

  // Layer toggles trên bản đồ so sánh
  const [showAppRoute, setShowAppRoute] = useState<boolean>(true);
  const [showGpsRoute, setShowGpsRoute] = useState<boolean>(true);
  const [showMarkers, setShowMarkers] = useState<boolean>(true);

  // Playback state cho lộ trình GPS
  const [playbackIndex, setPlaybackIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(2);

  // Map refs
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const appPolylineRef = useRef<any>(null);
  const gpsPolylineRef = useRef<any>(null);
  const playedPolylineRef = useRef<any>(null);
  const markersRef = useRef<any[]>([]);
  const carMarkerRef = useRef<any>(null);
  const animIntervalRef = useRef<any>(null);

  const fetchDetail = async (id: string) => {
    setIsLoading(true);
    setErrorMessage(null);
    setApiData(null);

    try {
      const res = await fetch(`/api/checker/xanh-sm-lo-trinh?orderId=${encodeURIComponent(id)}`);
      const data: ApiResponseData = await res.json();

      if (!res.ok || !data.success) {
        setErrorMessage(data.message || 'Không thể tải thông tin lộ trình chuyến xe.');
      } else {
        setApiData(data);
      }
    } catch (err: any) {
      console.error('Lỗi khi gọi API lộ trình Xanh SM:', err);
      setErrorMessage('Lỗi mạng hoặc không thể kết nối tới máy chủ GSM Nam Thắng.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && orderId) {
      setActiveTab('compare');
      fetchDetail(orderId);
    } else {
      setApiData(null);
      setErrorMessage(null);
      setIsPlaying(false);
    }
  }, [isOpen, orderId]);

  // Lắng nghe sự kiện postMessage đóng modal từ bên trong iframe
  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      if (e.data && e.data.type === 'CLOSE_GSM_MODAL') {
        onClose();
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onClose]);

  // Phím tắt ESC để đóng modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Khởi tạo bản đồ Leaflet khi ở Tab Compare
  useEffect(() => {
    if (!isOpen || activeTab !== 'compare' || !apiData) return;

    const loadLeaflet = () => {
      return new Promise<void>((resolve) => {
        if ((window as any).L) {
          resolve();
          return;
        }

        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
        document.head.appendChild(link);

        const script = document.createElement('script');
        script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
        script.onload = () => resolve();
        document.body.appendChild(script);
      });
    };

    loadLeaflet().then(() => {
      if (!mapContainerRef.current) return;
      const L = (window as any).L;

      if (!mapInstanceRef.current) {
        const map = L.map(mapContainerRef.current, {
          zoomControl: true,
          attributionControl: false,
        }).setView([10.02, 105.4], 13);

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
        }).addTo(map);

        mapInstanceRef.current = map;
      }

      renderMapLayers();
    });

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
      setIsPlaying(false);
    };
  }, [isOpen, activeTab, apiData]);

  // Cập nhật các đường và điểm trên bản đồ
  const renderMapLayers = () => {
    if (!mapInstanceRef.current || !(window as any).L || !apiData) return;
    const L = (window as any).L;
    const map = mapInstanceRef.current;

    // Xóa layer cũ
    if (appPolylineRef.current) {
      appPolylineRef.current.remove();
      appPolylineRef.current = null;
    }
    if (gpsPolylineRef.current) {
      gpsPolylineRef.current.remove();
      gpsPolylineRef.current = null;
    }
    if (playedPolylineRef.current) {
      playedPolylineRef.current.remove();
      playedPolylineRef.current = null;
    }
    if (carMarkerRef.current) {
      carMarkerRef.current.remove();
      carMarkerRef.current = null;
    }
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    const boundsGroup: any[] = [];

    const estPoints = apiData.appRoute?.estPoints || [];
    const gpsPoints = apiData.gpsRoute?.points || [];

    // 1. Vẽ Lộ Trình App Xanh SM (Đường nét liền Cyan/Blue sang trọng)
    if (showAppRoute && estPoints.length > 0) {
      const appLine = L.polyline(estPoints, {
        color: '#0284c7', // Sky Blue / Cyan
        weight: 5.5,
        opacity: 0.85,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(map);

      appLine.bindPopup(
        `<div style="font-size:12px;font-family:sans-serif">
          <b style="color:#0284c7">🔷 Lộ Trình Định Tuyến App Xanh SM</b><br/>
          Quãng đường dự kiến: <b>${apiData.appRoute?.distanceKm ?? '--'} km</b>
        </div>`
      );

      appPolylineRef.current = appLine;
      boundsGroup.push(...estPoints);
    }

    // 2. Vẽ Lộ Trình GPS Thực Tế Skysoft (Đường nét Cam Neon rực rỡ)
    if (showGpsRoute && gpsPoints.length > 0) {
      const gpsLatLngs = gpsPoints.map((p) => [p.lat, p.lng]);
      const gpsLine = L.polyline(gpsLatLngs, {
        color: '#ea580c', // Orange-600
        weight: 4.5,
        opacity: 0.95,
        dashArray: '8, 6', // Nét đứt phân biệt với App
      }).addTo(map);

      gpsLine.bindPopup(
        `<div style="font-size:12px;font-family:sans-serif">
          <b style="color:#ea580c">🔶 Lộ Trình Thực Tế (Skysoft GPS)</b><br/>
          Số điểm GPS: <b>${gpsPoints.length}</b><br/>
          Km thực tế GPS: <b>${apiData.gpsRoute?.gpsKm ?? '--'} km</b>
        </div>`
      );

      gpsPolylineRef.current = gpsLine;
      boundsGroup.push(...gpsLatLngs);

      // Điểm xe chạy trong playback
      const initialSliced = gpsPoints.slice(0, playbackIndex + 1).map((p) => [p.lat, p.lng]);
      playedPolylineRef.current = L.polyline(initialSliced, {
        color: '#b91c1c',
        weight: 5,
        opacity: 1,
      }).addTo(map);
    }

    if (gpsPoints.length > 0) {
      const currentPt = gpsPoints[playbackIndex] || gpsPoints[0];
      if (currentPt) {
        const carIcon = L.divIcon({
          className: 'custom-car-icon',
          html: `<div style="background-color:#b91c1c;color:white;width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;box-shadow:0 0 10px rgba(220,38,38,0.8);border:2px solid white;font-size:14px;">🚕</div>`,
          iconSize: [30, 30],
          iconAnchor: [15, 15],
        });
        carMarkerRef.current = L.marker([currentPt.lat, currentPt.lng], { icon: carIcon }).addTo(map);
      }
    }

    // 3. Đánh Dấu Các Điểm Mốc Đón / Trả
    if (showMarkers) {
      // 3.1. Điểm đón App (🟢 Đ - Green)
      if (apiData.appRoute?.pickup) {
        const [pLat, pLng] = apiData.appRoute.pickup;
        const pickupIcon = L.divIcon({
          className: 'custom-icon',
          html: `<div style="background-color:#10b981;color:white;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:12px;border:3px solid white;box-shadow:0 3px 8px rgba(0,0,0,0.35);">Đ</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });
        const m = L.marker([pLat, pLng], { icon: pickupIcon })
          .bindPopup(
            `<div style="font-size:12px;min-width:180px;">
              <b style="color:#10b981">🟢 ĐIỂM ĐÓN KHÁCH (APP)</b><br/>
              ${record?.orderTime || apiData.appRoute?.orderTime ? `Thời gian đặt App: <b>${formatTimeVN(record?.orderTime || apiData.appRoute?.orderTime, true)}</b><br/>` : ''}
              ${(apiData.cuocDongHo?.ckBatDau || apiData.cuocDongHo?.batDau) ? `Cuốc khách đón (CK): <b style="color:#059669">${formatTimeVN(apiData.cuocDongHo.ckBatDau || apiData.cuocDongHo.batDau, true)}</b><br/>` : ''}
              Địa chỉ: ${record?.pickUpAddress || 'Theo đơn hàng App'}
            </div>`
          )
          .addTo(map);
        markersRef.current.push(m);
        boundsGroup.push([pLat, pLng]);
      }

      // 3.2. Điểm trả App (🔴 T - Red)
      if (apiData.appRoute?.dropoff) {
        const [dLat, dLng] = apiData.appRoute.dropoff;
        const dropoffIcon = L.divIcon({
          className: 'custom-icon',
          html: `<div style="background-color:#ef4444;color:white;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:12px;border:3px solid white;box-shadow:0 3px 8px rgba(0,0,0,0.35);">T</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });
        const m = L.marker([dLat, dLng], { icon: dropoffIcon })
          .bindPopup(
            `<div style="font-size:12px;min-width:180px;">
              <b style="color:#ef4444">🔴 ĐIỂM TRẢ KHÁCH (APP)</b><br/>
              ${(apiData.cuocDongHo?.ckKetThuc || apiData.cuocDongHo?.ketThuc) ? `Cuốc khách trả (CK): <b style="color:#dc2626">${formatTimeVN(apiData.cuocDongHo.ckKetThuc || apiData.cuocDongHo.ketThuc, true)}</b><br/>` : ''}
              Địa chỉ: ${record?.dropOffAddress || 'Theo đơn hàng App'}
            </div>`
          )
          .addTo(map);
        markersRef.current.push(m);
        boundsGroup.push([dLat, dLng]);
      }

      // 3.3. Điểm xe xuất phát thực tế từ GPS (🚗)
      if (gpsPoints.length > 0) {
        const startGps = gpsPoints[0];
        const gpsStartIcon = L.divIcon({
          className: 'custom-icon',
          html: `<div style="background-color:#f97316;color:white;width:24px;height:24px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:12px;border:2px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.3);">🚗</div>`,
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        });
        const mStart = L.marker([startGps.lat, startGps.lng], { icon: gpsStartIcon })
          .bindPopup(
            `<div style="font-size:12px;min-width:190px;">
              <b style="color:#f97316">🚗 Vị trí xe bắt đầu chạy (GPS)</b><br/>
              ${(apiData.cuocDongHo?.ckBatDau || apiData.cuocDongHo?.batDau) ? `Giờ cuốc khách (CK): <b style="color:#059669">${formatTimeVN(apiData.cuocDongHo.ckBatDau || apiData.cuocDongHo.batDau, true)}</b><br/>` : ''}
              Giờ vệ tinh GPS: <b>${formatTimeVN(startGps.time, true)}</b><br/>
              Lệch điểm đón App: <b>${apiData.comparison?.pickupDistanceMeters ?? 0} m</b>
            </div>`
          )
          .addTo(map);
        markersRef.current.push(mStart);

        // 3.4. Điểm xe dừng trả thực tế từ GPS (🏁)
        const endGps = gpsPoints[gpsPoints.length - 1];
        const gpsEndIcon = L.divIcon({
          className: 'custom-icon',
          html: `<div style="background-color:#7c3aed;color:white;width:24px;height:24px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:12px;border:2px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.3);">🏁</div>`,
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        });
        const mEnd = L.marker([endGps.lat, endGps.lng], { icon: gpsEndIcon })
          .bindPopup(
            `<div style="font-size:12px;min-width:190px;">
              <b style="color:#7c3aed">🏁 Vị trí xe kết thúc cuốc (GPS)</b><br/>
              ${(apiData.cuocDongHo?.ckKetThuc || apiData.cuocDongHo?.ketThuc) ? `Giờ cuốc khách (CK): <b style="color:#dc2626">${formatTimeVN(apiData.cuocDongHo.ckKetThuc || apiData.cuocDongHo.ketThuc, true)}</b><br/>` : ''}
              Giờ vệ tinh GPS: <b>${formatTimeVN(endGps.time, true)}</b><br/>
              Lệch điểm trả App: <b>${apiData.comparison?.dropoffDistanceMeters ?? 0} m</b>
            </div>`
          )
          .addTo(map);
        markersRef.current.push(mEnd);
      }
    }

    // Zoom vừa khung hình bao bọc cả 2 lộ trình
    if (boundsGroup.length > 0) {
      try {
        const bounds = L.latLngBounds(boundsGroup);
        map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
      } catch {}
    }
  };

  // Re-render khi người dùng bật tắt các lớp (Layers)
  useEffect(() => {
    if (activeTab === 'compare' && apiData) {
      renderMapLayers();
    }
  }, [showAppRoute, showGpsRoute, showMarkers]);

  // Animation Playback GPS Route
  useEffect(() => {
    if (!isPlaying) {
      if (animIntervalRef.current) clearInterval(animIntervalRef.current);
      return;
    }

    const gpsPoints = apiData?.gpsRoute?.points || [];
    if (gpsPoints.length === 0) return;

    const interval = Math.max(80, Math.floor(1000 / (playbackSpeed * 3)));

    animIntervalRef.current = setInterval(() => {
      setPlaybackIndex((prev) => {
        if (prev >= gpsPoints.length - 1) {
          setIsPlaying(false);
          return 0;
        }
        return prev + 1;
      });
    }, interval);

    return () => {
      if (animIntervalRef.current) clearInterval(animIntervalRef.current);
    };
  }, [isPlaying, playbackSpeed, apiData]);

  // Cập nhật marker xe chạy khi playbackIndex thay đổi
  useEffect(() => {
    const gpsPoints = apiData?.gpsRoute?.points || [];
    if (!mapInstanceRef.current || !(window as any).L || gpsPoints.length === 0) return;
    const L = (window as any).L;
    const map = mapInstanceRef.current;

    const currentPt = gpsPoints[playbackIndex];
    if (!currentPt) return;

    // Cập nhật polyline đã chạy
    if (playedPolylineRef.current) {
      const sliced = gpsPoints.slice(0, playbackIndex + 1).map((p) => [p.lat, p.lng]);
      playedPolylineRef.current.setLatLngs(sliced);
    }

    // Marker xe di chuyển
    if (!carMarkerRef.current) {
      const carIcon = L.divIcon({
        className: 'custom-car-icon',
        html: `<div style="background-color:#b91c1c;color:white;width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;box-shadow:0 0 10px rgba(220,38,38,0.8);border:2px solid white;font-size:14px;">🚕</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });
      carMarkerRef.current = L.marker([currentPt.lat, currentPt.lng], { icon: carIcon }).addTo(map);
    } else {
      carMarkerRef.current.setLatLng([currentPt.lat, currentPt.lng]);
    }
  }, [playbackIndex, apiData]);

  if (!isOpen || !orderId) return null;

  const handleCopyOrderId = () => {
    if (!orderId) return;
    navigator.clipboard.writeText(orderId);
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 2000);
  };

  const gsmPortalDirectUrl = 'https://gsm-nt.namthanggroup.vn/orders';
  const comparison = apiData?.comparison;
  const matchPercent = comparison?.matchPercent ?? null;

  // Màu sắc badge độ khớp
  const getMatchBadgeStyle = (pct: number | null) => {
    if (pct === null) return 'bg-slate-100 text-slate-600 border-slate-300';
    if (pct >= 85) return 'bg-emerald-50 text-emerald-800 border-emerald-300';
    if (pct >= 70) return 'bg-amber-50 text-amber-800 border-amber-300';
    return 'bg-rose-50 text-rose-800 border-rose-300';
  };

  const getMatchProgressColor = (pct: number | null) => {
    if (pct === null) return 'bg-slate-300';
    if (pct >= 85) return 'bg-emerald-500';
    if (pct >= 70) return 'bg-amber-500';
    return 'bg-rose-500';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/75 backdrop-blur-xs animate-in fade-in duration-200">
      <div
        className={`bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden border border-slate-200 transition-all duration-300 ${
          isFullScreen
            ? 'w-full h-full max-w-none max-h-none rounded-none'
            : 'w-full max-w-6xl h-[94vh] max-h-[950px]'
        }`}
      >
        {/* HEADER MODAL */}
        <div className="px-4 py-3 bg-gradient-to-r from-emerald-800 via-teal-800 to-cyan-900 text-white flex items-center justify-between shadow-xs select-none shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center text-white shrink-0 backdrop-blur-xs shadow-inner">
              <Compass size={20} className="text-emerald-300" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-sm sm:text-base tracking-wide flex items-center gap-1.5">
                  Đối Soát Lộ Trình Cuốc Xe Xanh SM
                </span>
                {matchPercent !== null && (
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-black border shadow-2xs ${getMatchBadgeStyle(
                      matchPercent
                    )}`}
                  >
                    Độ khớp: {matchPercent}%
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 text-xs text-emerald-100/90 truncate mt-0.5">
                <span className="font-mono font-bold text-yellow-300 flex items-center gap-1">
                  <Zap size={11} className="text-yellow-300" />
                  {orderId}
                </span>
                <button
                  type="button"
                  onClick={handleCopyOrderId}
                  className="p-0.5 rounded hover:bg-white/20 transition cursor-pointer"
                  title="Sao chép mã đơn hàng"
                >
                  {isCopied ? <Check size={12} className="text-emerald-300" /> : <Copy size={12} />}
                </button>
                {apiData?.gpsRoute?.vehiclePlate && (
                  <span className="hidden sm:inline-flex items-center gap-1 text-[11px] bg-white/10 px-1.5 py-0.5 rounded">
                    <span>Xe:</span>
                    <b className="text-white">{apiData.gpsRoute.vehiclePlate}</b>
                  </span>
                )}
                {apiData?.cuocDongHo?.soHieu && (
                  <span className="hidden sm:inline-flex items-center gap-1 text-[11px] bg-white/10 px-1.5 py-0.5 rounded">
                    <span>Số tài:</span>
                    <b className="text-white">{apiData.cuocDongHo.soHieu}</b>
                  </span>
                )}
                {(apiData?.cuocDongHo?.ckBatDau || apiData?.cuocDongHo?.batDau || apiData?.gpsRoute?.startTime) && (
                  <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] bg-emerald-950/70 border border-emerald-500/40 px-2 py-0.5 rounded text-emerald-200 shadow-2xs">
                    <Clock size={11} className="text-amber-300" />
                    <span>Cuốc khách (CK):</span>
                    <b className="text-amber-200 font-mono">
                      {formatTimeVN(apiData.cuocDongHo?.ckBatDau || apiData.cuocDongHo?.batDau || apiData.gpsRoute?.startTime)} → {formatTimeVN(apiData.cuocDongHo?.ckKetThuc || apiData.cuocDongHo?.ketThuc || apiData.gpsRoute?.endTime)}
                    </b>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* TABS CHUYỂN ĐỔI CHẾ ĐỘ XEM */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="hidden md:flex items-center bg-black/20 p-1 rounded-xl border border-white/10 mr-2">
              <button
                type="button"
                onClick={() => setActiveTab('compare')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  activeTab === 'compare'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-emerald-100 hover:text-white hover:bg-white/10'
                }`}
              >
                <Compass size={13} />
                <span>So Sánh Lộ Trình & % Khớp</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('gsm_portal')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  activeTab === 'gsm_portal'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-emerald-100 hover:text-white hover:bg-white/10'
                }`}
              >
                <Layers size={13} />
                <span>Cổng Điều Hành GSM</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => fetchDetail(orderId)}
              disabled={isLoading}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition cursor-pointer disabled:opacity-50"
              title="Tải lại lộ trình"
            >
              <RotateCcw size={16} className={isLoading ? 'animate-spin' : ''} />
            </button>
            <a
              href={gsmPortalDirectUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
              title="Mở cổng điều hành GSM trên tab mới"
            >
              <ExternalLink size={13} />
              <span className="hidden sm:inline">Web GSM</span>
            </a>
            <button
              type="button"
              onClick={() => setIsFullScreen(!isFullScreen)}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition cursor-pointer hidden sm:flex"
              title={isFullScreen ? 'Thu nhỏ' : 'Toàn màn hình'}
            >
              {isFullScreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-rose-500 text-white transition cursor-pointer ml-1"
              title="Đóng cửa sổ"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* SUB-HEADER SWITCH CHO MOBILE */}
        <div className="flex md:hidden bg-slate-100 border-b border-slate-200 p-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('compare')}
            className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition text-center ${
              activeTab === 'compare' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            🧭 So Sánh Lộ Trình
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('gsm_portal')}
            className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition text-center ${
              activeTab === 'gsm_portal' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            🌐 Chi Tiết GSM Gốc
          </button>
        </div>

        {/* BODY MODAL */}
        <div className="flex-1 bg-slate-100 relative overflow-hidden flex flex-col">
          {isLoading && (
            <div className="absolute inset-0 z-20 bg-white/85 backdrop-blur-xs flex flex-col items-center justify-center gap-3">
              <Loader2 size={38} className="animate-spin text-emerald-600" />
              <div className="text-center">
                <div className="font-bold text-slate-800 text-sm">
                  Đang phân tích & so sánh lộ trình App với Skysoft GPS...
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Đang kết nối hệ thống GSM và đồng hồ GPS xe{' '}
                  <span className="font-mono font-bold text-emerald-700">
                    {record?.driverVehiclePlate || orderId}
                  </span>
                </div>
              </div>
            </div>
          )}

          {errorMessage && !isLoading && (
            <div className="flex-1 flex items-center justify-center p-6">
              <div className="bg-white rounded-2xl shadow-md border border-slate-200 p-6 max-w-md w-full text-center">
                <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto mb-3">
                  <AlertCircle size={26} />
                </div>
                <h4 className="text-base font-bold text-slate-900 mb-1">
                  Không Thể Tải Lộ Trình
                </h4>
                <p className="text-xs text-slate-600 mb-5 leading-relaxed">
                  {errorMessage}
                </p>
                <div className="flex items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => fetchDetail(orderId)}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold transition cursor-pointer shadow-xs flex items-center gap-1.5"
                  >
                    <RotateCcw size={13} />
                    <span>Thử lại</span>
                  </button>
                  <a
                    href={gsmPortalDirectUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer border border-slate-300 flex items-center gap-1.5"
                  >
                    <ExternalLink size={13} />
                    <span>Mở Web GSM</span>
                  </a>
                </div>
              </div>
            </div>
          )}

          {/* TAB 1: BẢN ĐỒ SO SÁNH LỘ TRÌNH VÀ ĐỘ KHỚP */}
          {activeTab === 'compare' && apiData && (
            <div className="flex-1 flex flex-col overflow-hidden">
              {/* THANH THỐNG KÊ KPI ĐỐI SOÁT */}
              <div className="bg-white border-b border-slate-200 p-3 shadow-2xs shrink-0">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                  {/* Card 1: Độ trùng khớp % */}
                  <div className="bg-gradient-to-br from-slate-50 to-emerald-50/40 border border-slate-200 rounded-xl p-2.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold mb-1">
                      <span>TỶ LỆ KHỚP LỘ TRÌNH</span>
                      <CheckCircle2 size={13} className="text-emerald-600" />
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                        {matchPercent !== null ? `${matchPercent}%` : '--%'}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.2 rounded-full ${getMatchBadgeStyle(
                          matchPercent
                        )}`}
                      >
                        {comparison?.evaluation === 'EXCELLENT'
                          ? 'Rất khớp'
                          : comparison?.evaluation === 'GOOD'
                          ? 'Khớp tốt'
                          : comparison?.evaluation === 'FAIR'
                          ? 'Khớp một phần'
                          : 'Lệch lộ trình'}
                      </span>
                    </div>
                    <div className="w-full bg-slate-200 h-1.5 rounded-full overflow-hidden mt-1.5">
                      <div
                        className={`h-full transition-all duration-500 ${getMatchProgressColor(matchPercent)}`}
                        style={{ width: `${matchPercent || 0}%` }}
                      />
                    </div>
                  </div>

                  {/* Card 2: Giờ Đón & Giờ Trả Thực Tế (Số Liệu Cuốc Khách - CK) */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold mb-1">
                      <div className="flex items-center gap-1.5 truncate">
                        <span className="truncate">SỐ LIỆU CUỐC KHÁCH</span>
                        {apiData.cuocDongHo?.ckBatDau && (
                          <span
                            className="px-1 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[9px] font-black"
                            title="Thời gian chuẩn theo Số liệu Cuốc Khách (CK)"
                          >
                            CK
                          </span>
                        )}
                      </div>
                      <Clock size={13} className="text-amber-600 shrink-0" />
                    </div>
                    <div className="space-y-0.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 text-[11px] flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                          Đón:
                        </span>
                        <b
                          className="text-emerald-800 font-mono font-extrabold text-[11px]"
                          title={
                            apiData.cuocDongHo?.ckBatDau
                              ? `Số liệu cuốc khách (CK): ${formatTimeVN(apiData.cuocDongHo.ckBatDau, true)}`
                              : 'Thời điểm bắt đầu cuốc'
                          }
                        >
                          {formatTimeVN(
                            apiData.cuocDongHo?.ckBatDau ||
                              apiData.cuocDongHo?.batDau ||
                              apiData.gpsRoute?.startTime,
                            true
                          )}
                        </b>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 text-[11px] flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                          Trả:
                        </span>
                        <b
                          className="text-rose-800 font-mono font-extrabold text-[11px]"
                          title={
                            apiData.cuocDongHo?.ckKetThuc
                              ? `Số liệu cuốc khách (CK): ${formatTimeVN(apiData.cuocDongHo.ckKetThuc, true)}`
                              : 'Thời điểm kết thúc cuốc'
                          }
                        >
                          {formatTimeVN(
                            apiData.cuocDongHo?.ckKetThuc ||
                              apiData.cuocDongHo?.ketThuc ||
                              apiData.gpsRoute?.endTime,
                            true
                          )}
                        </b>
                      </div>
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1 flex items-center justify-between border-t border-slate-200/60 pt-0.5 truncate">
                      <span>Thời lượng:</span>
                      <b className="font-bold text-slate-800">
                        {calculateDurationStr(
                          apiData.cuocDongHo?.ckBatDau ||
                            apiData.cuocDongHo?.batDau ||
                            apiData.gpsRoute?.startTime,
                          apiData.cuocDongHo?.ckKetThuc ||
                            apiData.cuocDongHo?.ketThuc ||
                            apiData.gpsRoute?.endTime
                        ) || '—'}
                      </b>
                    </div>
                  </div>

                  {/* Card 3: Quãng đường App vs Đồng Hồ */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold mb-1">
                      <span>QUÃNG ĐƯỜNG (KM)</span>
                      <TrendingUp size={13} className="text-blue-600" />
                    </div>
                    <div className="flex items-baseline justify-between">
                      <div>
                        <span className="text-xs text-slate-400">App: </span>
                        <b className="text-sm font-extrabold text-sky-700">
                          {comparison?.kmApp ? `${comparison.kmApp} km` : '--'}
                        </b>
                      </div>
                      <div className="text-slate-300">→</div>
                      <div>
                        <span className="text-xs text-slate-400">Thực tế: </span>
                        <b className="text-sm font-extrabold text-amber-700">
                          {comparison?.kmDongHo ?? comparison?.kmGps ?? '--'} km
                        </b>
                      </div>
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1 flex items-center justify-between">
                      <span>Độ lệch:</span>
                      <b
                        className={`font-mono ${
                          comparison?.diffKm && comparison.diffKm > 0.5
                            ? 'text-rose-600'
                            : 'text-emerald-700'
                        }`}
                      >
                        {comparison?.diffKm != null
                          ? `${comparison.diffKm > 0 ? '+' : ''}${comparison.diffKm} km`
                          : '--'}
                      </b>
                    </div>
                  </div>

                  {/* Card 3: Sai lệch đón / trả */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold mb-1">
                      <span>VỊ TRÍ ĐÓN & TRẢ</span>
                      <MapPin size={13} className="text-rose-600" />
                    </div>
                    <div className="space-y-0.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 text-[11px]">Lệch đón:</span>
                        <b className="text-slate-800 font-mono text-[11px]">
                          {comparison?.pickupDistanceMeters != null
                            ? `${comparison.pickupDistanceMeters} m`
                            : '--'}
                        </b>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 text-[11px]">Lệch trả:</span>
                        <b className="text-slate-800 font-mono text-[11px]">
                          {comparison?.dropoffDistanceMeters != null
                            ? `${comparison.dropoffDistanceMeters} m`
                            : '--'}
                        </b>
                      </div>
                    </div>
                    <div className="text-[10px] text-slate-400 truncate mt-0.5">
                      Lệch trung bình: <b>{comparison?.avgDistanceMeters ?? 0}m</b>
                    </div>
                  </div>

                  {/* Card 4: Thông tin cuốc đồng hồ */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold mb-1">
                      <span>XE & ĐỒNG HỒ</span>
                      <Car size={13} className="text-indigo-600" />
                    </div>
                    <div className="text-xs space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 text-[11px]">Số tài:</span>
                        <b className="font-mono text-indigo-900 font-extrabold text-[11px]">
                          {apiData.cuocDongHo?.soHieu || record?.soTai || '—'}
                        </b>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 text-[11px]">Tiền ĐH:</span>
                        <b className="font-mono text-emerald-800 font-extrabold text-[11px]">
                          {apiData.cuocDongHo?.thanhTien != null
                            ? `${Number(apiData.cuocDongHo.thanhTien).toLocaleString('vi-VN')} đ`
                            : 'Chưa dò'}
                        </b>
                      </div>
                    </div>
                    <div className="text-[10px] text-slate-500 truncate mt-0.5">
                      {apiData.cuocDongHo?.id
                        ? `Khớp cuốc ĐH #${apiData.cuocDongHo.id}`
                        : 'Chưa dò cuốc đồng hồ'}
                    </div>
                  </div>
                </div>

                {/* Cảnh báo nếu không có GPS */}
                {!apiData.gpsRoute?.hasGpsData && (
                  <div className="mt-2.5 px-3 py-1.5 bg-amber-50 border border-amber-300 rounded-lg text-amber-900 text-xs flex items-center gap-2">
                    <AlertTriangle size={14} className="text-amber-600 shrink-0" />
                    <span>
                      {apiData.gpsRoute?.error ||
                        'Chưa tìm thấy dữ liệu GPS Skysoft của xe trong khoảng thời gian này. Vui lòng kiểm tra cấu hình tài khoản Skysoft GPS hoặc xem bản đồ GSM gốc.'}
                    </span>
                  </div>
                )}
              </div>

              {/* BẢN ĐỒ SO SÁNH & CONTROLS */}
              <div className="flex-1 relative overflow-hidden flex flex-col">
                {/* THANH ĐIỀU KHIỂN LAYER & PLAYBACK NỔI TRÊN BẢN ĐỒ */}
                <div className="absolute top-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
                  {/* BỘ LỌC LAYER */}
                  <div className="bg-white/95 backdrop-blur-md rounded-xl p-1.5 shadow-md border border-slate-200/80 flex items-center gap-2 pointer-events-auto text-xs">
                    <label className="flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-slate-100 cursor-pointer transition font-semibold text-sky-800">
                      <input
                        type="checkbox"
                        checked={showAppRoute}
                        onChange={(e) => setShowAppRoute(e.target.checked)}
                        className="rounded border-sky-400 text-sky-600 focus:ring-sky-500 cursor-pointer"
                      />
                      <span className="w-2.5 h-2.5 rounded-full bg-sky-600" />
                      <span>Lộ trình App Xanh SM</span>
                    </label>

                    <label className="flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-slate-100 cursor-pointer transition font-semibold text-amber-900">
                      <input
                        type="checkbox"
                        checked={showGpsRoute}
                        onChange={(e) => setShowGpsRoute(e.target.checked)}
                        className="rounded border-amber-400 text-amber-600 focus:ring-amber-500 cursor-pointer"
                      />
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-600" />
                      <span>Lộ trình GPS Skysoft</span>
                    </label>

                    <label className="hidden sm:flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-slate-100 cursor-pointer transition font-semibold text-slate-700">
                      <input
                        type="checkbox"
                        checked={showMarkers}
                        onChange={(e) => setShowMarkers(e.target.checked)}
                        className="rounded border-slate-300 text-slate-600 focus:ring-slate-500 cursor-pointer"
                      />
                      <span>Điểm Đón / Trả</span>
                    </label>
                  </div>

                  {/* THANH PLAYBACK CHO GPS NẾU CÓ DỮ LIỆU */}
                  {apiData.gpsRoute?.points && apiData.gpsRoute.points.length > 0 && (
                    <div className="bg-white/95 backdrop-blur-md rounded-xl p-1.5 shadow-md border border-slate-200/80 flex items-center gap-2 pointer-events-auto text-xs">
                      <button
                        type="button"
                        onClick={() => setIsPlaying(!isPlaying)}
                        className="w-7 h-7 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center transition cursor-pointer shadow-2xs"
                        title={isPlaying ? 'Tạm dừng' : 'Phát lại hành trình'}
                      >
                        {isPlaying ? <Pause size={13} /> : <Play size={13} className="ml-0.5" />}
                      </button>

                      <div className="flex items-center gap-1.5 text-[11px] text-slate-600 font-mono">
                        <span>{playbackIndex + 1}/{apiData.gpsRoute.points.length}</span>
                        <input
                          type="range"
                          min={0}
                          max={apiData.gpsRoute.points.length - 1}
                          value={playbackIndex}
                          onChange={(e) => {
                            setPlaybackIndex(parseInt(e.target.value, 10));
                            setIsPlaying(false);
                          }}
                          className="w-20 sm:w-28 accent-emerald-600 cursor-pointer"
                        />
                        {apiData.gpsRoute.points[playbackIndex] && (
                          <span className="hidden sm:inline-block font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 text-[10px]">
                            {formatTimeVN(apiData.gpsRoute.points[playbackIndex].time)} ({apiData.gpsRoute.points[playbackIndex].speed} km/h)
                          </span>
                        )}
                      </div>

                      <select
                        value={playbackSpeed}
                        onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
                        className="text-[11px] bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 font-bold text-slate-700 cursor-pointer"
                        title="Tốc độ phát lại"
                      >
                        <option value={1}>1x</option>
                        <option value={2}>2x</option>
                        <option value={5}>5x</option>
                      </select>
                    </div>
                  )}
                </div>

                {/* CONTAINER BẢN ĐỒ LEAFLET */}
                <div ref={mapContainerRef} className="w-full h-full z-0" />
              </div>
            </div>
          )}

          {/* TAB 2: CỔNG ĐIỀU HÀNH GSM NGUYÊN BẢN */}
          {activeTab === 'gsm_portal' && apiData?.html && (
            <iframe
              srcDoc={apiData.html}
              title={`Chi tiết đơn hàng ${orderId}`}
              className="w-full h-full border-none bg-white flex-1"
              sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
            />
          )}
        </div>
      </div>
    </div>
  );
}
