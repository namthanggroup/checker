'use client';

import React, { useEffect, useRef, useState, useMemo } from 'react';
import {
  X,
  MapPin,
  Navigation,
  ExternalLink,
  Clock,
  User,
  Phone,
  Car,
  Gauge,
  Layers,
  RotateCcw,
  AlertCircle,
  Loader2,
  Calendar,
  CheckCircle2,
  Compass,
  Zap,
  TrendingUp,
  Maximize2,
  Minimize2,
  Play,
  Pause,
  Copy,
  Check,
  Flag,
  ArrowRight,
} from 'lucide-react';
import 'leaflet/dist/leaflet.css';

interface GpsPoint {
  lat: number;
  lng: number;
  speed?: number;
  bear?: number;
  time?: string;
  phone?: string;
}

interface CuocDongHoData {
  id: number;
  soHieu: string;
  bienSo: string;
  batDau: string;
  ketThuc: string;
  kmCoKhach: number;
  thanhTien: number;
  diemDau?: string;
  diemCuoi?: string;
}

interface ComparisonData {
  matchPercent: number;
  matchedPoints: number;
  totalPoints: number;
  avgDistanceMeters: number;
  maxDistanceMeters: number;
  pickupDistanceMeters: number | null;
  dropoffDistanceMeters: number | null;
  evaluation: 'EXCELLENT' | 'GOOD' | 'FAIR' | 'POOR';
  evaluationText: string;
  kmApp: number;
  kmDongHo: number | null;
  kmGps: number;
  diffKm: number;
  isVuotNguong?: boolean;
}

interface TripRouteDetail {
  orderId: string;
  status?: string;
  pickup?: {
    address?: string;
    lat?: number | null;
    lng?: number | null;
  };
  dropoff?: {
    address?: string;
    lat?: number | null;
    lng?: number | null;
  };
  driver?: {
    phone?: string;
    soTai?: string;
    bienSo?: string;
  };
  client?: {
    name?: string;
    phone?: string;
  };
  fare?: string;
  distanceKm?: string;
  timeDat?: string;
  timeLen?: string;
  timeXuong?: string;
  points: GpsPoint[];
  webUrl: string;
  appRoute?: {
    pickup: [number, number] | null;
    dropoff: [number, number] | null;
    estPoints: [number, number][];
    actPoints: [number, number][];
    distanceKm: number;
  };
  cuocDongHo?: CuocDongHoData | null;
  comparison?: ComparisonData | null;
}

interface BanDoLoTrinhCuocAppModalProps {
  isOpen: boolean;
  orderId: string | null;
  onClose: () => void;
  extraInfo?: {
    soTai?: string;
    bienSo?: string;
    khuVuc?: string;
    khachHang?: string;
    diaDiemDon?: string;
    diaDiemTra?: string;
  };
}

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

export default function BanDoLoTrinhCuocAppModal({
  isOpen,
  orderId,
  onClose,
  extraInfo,
}: BanDoLoTrinhCuocAppModalProps) {
  const [activeTab, setActiveTab] = useState<'compare' | 'dieuhanhtaxi_portal'>('compare');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tripData, setTripData] = useState<TripRouteDetail | null>(null);
  const [mapType, setMapType] = useState<'streets' | 'satellite'>('streets');
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [isCopied, setIsCopied] = useState(false);

  // Layer toggles
  const [showAppRoute, setShowAppRoute] = useState(true);
  const [showGpsRoute, setShowGpsRoute] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);

  // Playback state
  const [playbackIndex, setPlaybackIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(2);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const leafletMapRef = useRef<any>(null);
  const appPolylineRef = useRef<any>(null);
  const gpsPolylineRef = useRef<any>(null);
  const playedPolylineRef = useRef<any>(null);
  const carMarkerRef = useRef<any>(null);
  const markersRef = useRef<any[]>([]);
  const animIntervalRef = useRef<any>(null);

  // Tải dữ liệu
  const loadData = () => {
    if (!orderId) return;
    setLoading(true);
    setError(null);

    fetch(`/api/checker/app-trip-route?orderId=${encodeURIComponent(orderId)}`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || 'Không thể tải lộ trình từ hệ thống điều hành');
        }
        return json.data;
      })
      .then((data: TripRouteDetail) => {
        setTripData(data);
        setPlaybackIndex(0);
        setIsPlaying(false);
        setLoading(false);
      })
      .catch((err) => {
        setError(err.message || 'Lỗi không xác định');
        setLoading(false);
      });
  };

  useEffect(() => {
    if (isOpen && orderId) {
      loadData();
    } else {
      setTripData(null);
      setError(null);
      setIsPlaying(false);
    }
  }, [isOpen, orderId]);

  // Khởi tạo và vẽ bản đồ
  useEffect(() => {
    if (!isOpen || !mapContainerRef.current || typeof window === 'undefined' || activeTab !== 'compare') return;

    let L: any;
    try {
      L = require('leaflet');
    } catch {
      return;
    }

    if (leafletMapRef.current) {
      leafletMapRef.current.remove();
      leafletMapRef.current = null;
    }

    const defaultCenter: [number, number] = [10.012, 105.08];
    const map = L.map(mapContainerRef.current, {
      center: defaultCenter,
      zoom: 13,
      zoomControl: true,
    });
    leafletMapRef.current = map;

    // Tile layer
    const tileUrl =
      mapType === 'satellite'
        ? 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}'
        : 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}';

    L.tileLayer(tileUrl, {
      maxZoom: 20,
      attribution: '© Google Maps / Nam Thắng CRM',
    }).addTo(map);

    if (!tripData) return;

    const bounds = L.latLngBounds([]);
    markersRef.current = [];

    // 1. Vẽ Lớp Lộ Trình App Đề Xuất (Màu tím/hồng nét đứt)
    const estPoints = tripData.appRoute?.estPoints || [];
    if (estPoints.length > 0 && showAppRoute) {
      const appLine = L.polyline(estPoints, {
        color: '#8b5cf6',
        weight: 4.5,
        opacity: 0.85,
        dashArray: '8, 6',
        lineCap: 'round',
      }).addTo(map);

      appLine.bindPopup(`
        <div style="font-family: inherit; font-size: 13px;">
          <b style="color: #7c3aed;">🧭 Lộ trình App đề xuất ban đầu:</b><br/>
          Quãng đường ước tính: <b>${tripData.appRoute?.distanceKm || tripData.distanceKm || '---'}</b>
        </div>
      `);
      appPolylineRef.current = appLine;
      estPoints.forEach((pt) => bounds.extend(pt));
    }

    // 2. Vẽ Lớp Lộ Trình GPS Thực Tế (Màu xanh dương)
    const gpsPts = tripData.points || [];
    if (gpsPts.length > 0 && showGpsRoute) {
      const latlngs: [number, number][] = gpsPts.map((p) => [p.lat, p.lng]);

      // Viền shadow bên dưới
      L.polyline(latlngs, {
        color: '#1e3a8a',
        weight: 7,
        opacity: 0.35,
      }).addTo(map);

      // Đường chính
      const gpsLine = L.polyline(latlngs, {
        color: '#2563eb',
        weight: 4.5,
        opacity: 0.95,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(map);

      gpsLine.bindPopup(`
        <div style="font-family: inherit; font-size: 13px;">
          <b style="color: #1d4ed8;">📍 Lộ trình GPS thực tế xe chạy:</b><br/>
          Tổng điểm GPS: <b>${gpsPts.length} điểm</b><br/>
          Km GPS thực tế: <b>${tripData.comparison?.kmGps ?? '---'} km</b>
        </div>
      `);
      gpsPolylineRef.current = gpsLine;
      latlngs.forEach((pt) => bounds.extend(pt));

      // Điểm đánh dấu chấm tròn trên đường chạy
      gpsPts.forEach((pt, i) => {
        if (i % 2 === 0 || i === gpsPts.length - 1) {
          const circle = L.circleMarker([pt.lat, pt.lng], {
            radius: 3.5,
            fillColor: '#3b82f6',
            color: '#ffffff',
            weight: 1.5,
            opacity: 1,
            fillOpacity: 0.9,
          }).addTo(map);

          circle.bindTooltip(
            `<div><b>${pt.time?.split(' ')[1] || ''}</b>: ${pt.speed ?? 0} km/h</div>`,
            { direction: 'top', offset: [0, -4] }
          );
        }
      });
    }

    // 3. Điểm đón & Điểm trả (Markers)
    if (showMarkers) {
      const pickupIcon = L.divIcon({
        className: 'custom-map-icon',
        html: `
          <div style="display:flex; flex-direction:column; align-items:center; transform: translate(-50%, -100%);">
            <div style="background:#10b981; color:#fff; font-size:10px; font-weight:800; padding:2px 7px; border-radius:10px; box-shadow:0 2px 5px rgba(0,0,0,0.3); border:1.5px solid #fff; white-space:nowrap; margin-bottom:2px;">
              ĐÓN KHÁCH
            </div>
            <div style="width:28px; height:28px; background:#10b981; border:3px solid #fff; border-radius:50%; display:flex; align-items:center; justify-content:center; box-shadow:0 3px 8px rgba(16,185,129,0.5);">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
            </div>
          </div>
        `,
        iconSize: [0, 0],
      });

      const dropoffIcon = L.divIcon({
        className: 'custom-map-icon',
        html: `
          <div style="display:flex; flex-direction:column; align-items:center; transform: translate(-50%, -100%);">
            <div style="background:#ef4444; color:#fff; font-size:10px; font-weight:800; padding:2px 7px; border-radius:10px; box-shadow:0 2px 5px rgba(0,0,0,0.3); border:1.5px solid #fff; white-space:nowrap; margin-bottom:2px;">
              TRẢ KHÁCH
            </div>
            <div style="width:28px; height:28px; background:#ef4444; border:3px solid #fff; border-radius:50%; display:flex; align-items:center; justify-content:center; box-shadow:0 3px 8px rgba(239,68,68,0.5);">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
            </div>
          </div>
        `,
        iconSize: [0, 0],
      });

      if (tripData.pickup?.lat && tripData.pickup?.lng) {
        const m = L.marker([tripData.pickup.lat, tripData.pickup.lng], { icon: pickupIcon }).addTo(map);
        m.bindPopup(`
          <div style="font-size:13px; line-height:1.4;">
            <b style="color:#10b981;">📍 Điểm đón:</b><br/>
            <span>${tripData.pickup.address || 'Không rõ địa chỉ'}</span><br/>
            <small style="color:#64748b;">Thời điểm lên xe: ${tripData.timeLen || '---'}</small>
          </div>
        `);
        markersRef.current.push(m);
        bounds.extend([tripData.pickup.lat, tripData.pickup.lng]);
      }

      if (tripData.dropoff?.lat && tripData.dropoff?.lng) {
        const m = L.marker([tripData.dropoff.lat, tripData.dropoff.lng], { icon: dropoffIcon }).addTo(map);
        m.bindPopup(`
          <div style="font-size:13px; line-height:1.4;">
            <b style="color:#ef4444;">🏁 Điểm trả:</b><br/>
            <span>${tripData.dropoff.address || 'Không rõ địa chỉ'}</span><br/>
            <small style="color:#64748b;">Thời điểm xuống xe: ${tripData.timeXuong || '---'}</small>
          </div>
        `);
        markersRef.current.push(m);
        bounds.extend([tripData.dropoff.lat, tripData.dropoff.lng]);
      }
    }

    // 4. Car marker cho playback
    if (gpsPts.length > 0) {
      const currentPt = gpsPts[playbackIndex] || gpsPts[0];
      const carIcon = L.divIcon({
        className: 'car-playback-marker',
        html: `
          <div style="width:32px; height:32px; background:#0284c7; border:2.5px solid #fff; border-radius:50%; display:flex; align-items:center; justify-content:center; box-shadow:0 3px 10px rgba(0,0,0,0.4); transform: translate(-50%, -50%);">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>
          </div>
        `,
        iconSize: [0, 0],
      });
      const cMarker = L.marker([currentPt.lat, currentPt.lng], { icon: carIcon, zIndexOffset: 1000 }).addTo(map);
      carMarkerRef.current = cMarker;
    }

    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
    }

    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 250);

    return () => {
      clearTimeout(timer);
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
    };
  }, [isOpen, tripData, mapType, showAppRoute, showGpsRoute, showMarkers, activeTab]);

  // Cập nhật vị trí xe theo Playback index
  useEffect(() => {
    if (!leafletMapRef.current || !carMarkerRef.current || !tripData?.points) return;
    const pt = tripData.points[playbackIndex];
    if (pt) {
      carMarkerRef.current.setLatLng([pt.lat, pt.lng]);
    }
  }, [playbackIndex, tripData]);

  // Playback timer loop
  useEffect(() => {
    if (!isPlaying || !tripData?.points || tripData.points.length === 0) {
      if (animIntervalRef.current) {
        clearInterval(animIntervalRef.current);
        animIntervalRef.current = null;
      }
      return;
    }

    const intervalTime = Math.max(100, Math.floor(1000 / playbackSpeed));
    animIntervalRef.current = setInterval(() => {
      setPlaybackIndex((prev) => {
        if (prev >= (tripData.points.length - 1)) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalTime);

    return () => {
      if (animIntervalRef.current) clearInterval(animIntervalRef.current);
    };
  }, [isPlaying, playbackSpeed, tripData]);

  if (!isOpen || !orderId) return null;

  const comparison = tripData?.comparison;
  const matchPercent = comparison?.matchPercent ?? null;

  const getMatchBadgeStyle = (pct: number | null) => {
    if (pct === null) return 'bg-slate-100 text-slate-700 border-slate-300';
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

  const currentPt = tripData?.points?.[playbackIndex];

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4 bg-slate-900/75 backdrop-blur-xs animate-in fade-in duration-200">
      <div
        className={`bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden border border-slate-200 transition-all duration-300 ${isFullScreen
          ? 'w-full h-full max-w-none max-h-none rounded-none'
          : 'w-full max-w-6xl h-[94vh] max-h-[950px]'
          }`}
      >
        {/* HEADER MODAL */}
        <div className="px-4 py-3 bg-gradient-to-r from-blue-900 via-indigo-900 to-slate-900 text-white flex items-center justify-between shadow-xs select-none shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center text-white shrink-0 backdrop-blur-xs shadow-inner">
              <Compass size={20} className="text-blue-300 animate-pulse" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-sm sm:text-base tracking-wide flex items-center gap-1.5">
                  Đối Soát Lộ Trình Cuốc Xe App Khách Hàng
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
              <div className="flex items-center gap-2 text-xs text-blue-100/90 truncate mt-0.5">
                <span className="font-mono font-bold text-yellow-300 flex items-center gap-1">
                  <Zap size={11} className="text-yellow-300" />
                  #{orderId}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(orderId);
                    setIsCopied(true);
                    setTimeout(() => setIsCopied(false), 2000);
                  }}
                  className="p-0.5 rounded hover:bg-white/20 transition cursor-pointer"
                  title="Sao chép mã đơn hàng"
                >
                  {isCopied ? <Check size={12} className="text-emerald-300" /> : <Copy size={12} />}
                </button>
                {(tripData?.driver?.bienSo || extraInfo?.bienSo) && (
                  <span className="hidden sm:inline-flex items-center gap-1 text-[11px] bg-white/10 px-1.5 py-0.5 rounded">
                    <span>Xe:</span>
                    <b className="text-white">{tripData?.driver?.bienSo || extraInfo?.bienSo}</b>
                  </span>
                )}
                {(tripData?.driver?.soTai || extraInfo?.soTai) && (
                  <span className="hidden sm:inline-flex items-center gap-1 text-[11px] bg-white/10 px-1.5 py-0.5 rounded">
                    <span>Số tài:</span>
                    <b className="text-white">{tripData?.driver?.soTai || extraInfo?.soTai}</b>
                  </span>
                )}
                {tripData?.cuocDongHo?.batDau && (
                  <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] bg-blue-950/70 border border-blue-400/30 px-2 py-0.5 rounded text-blue-200 shadow-2xs">
                    <Clock size={11} className="text-amber-300" />
                    <span>Đồng hồ:</span>
                    <b className="text-amber-200 font-mono">
                      {formatTimeVN(tripData.cuocDongHo.batDau)} → {formatTimeVN(tripData.cuocDongHo.ketThuc)}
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
                className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${activeTab === 'compare'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-blue-100 hover:text-white hover:bg-white/10'
                  }`}
              >
                <Compass size={13} />
                <span>So Sánh Lộ Trình & % Khớp</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('dieuhanhtaxi_portal')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${activeTab === 'dieuhanhtaxi_portal'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-blue-100 hover:text-white hover:bg-white/10'
                  }`}
              >
                <Layers size={13} />
                <span>Cổng Điều Hành (adminphuquoc2)</span>
              </button>
            </div>

            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition cursor-pointer disabled:opacity-50"
              title="Tải lại lộ trình"
            >
              <RotateCcw size={16} className={loading ? 'animate-spin' : ''} />
            </button>
            {tripData?.webUrl && (
              <a
                href={tripData.webUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                title="Mở cổng điều hành taxi trên tab mới"
              >
                <ExternalLink size={13} />
                <span className="hidden sm:inline">Web Điều Hành</span>
              </a>
            )}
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

        {/* SUB-HEADER CHO MOBILE */}
        <div className="flex md:hidden bg-slate-100 border-b border-slate-200 p-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('compare')}
            className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition text-center ${activeTab === 'compare' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
          >
            🧭 So Sánh Lộ Trình
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('dieuhanhtaxi_portal')}
            className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition text-center ${activeTab === 'dieuhanhtaxi_portal' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
          >
            🌐 Chi Tiết Cổng Điều Hành
          </button>
        </div>

        {/* BODY MODAL */}
        <div className="flex-1 bg-slate-100 relative overflow-hidden flex flex-col">
          {loading && (
            <div className="absolute inset-0 z-20 bg-white/85 backdrop-blur-xs flex flex-col items-center justify-center gap-3">
              <Loader2 size={38} className="animate-spin text-blue-600" />
              <div className="text-center">
                <div className="font-bold text-slate-800 text-sm">
                  Đang phân tích & đối soát tỷ lệ khớp % lộ trình App...
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Đang kết nối cổng điều hành và CSDL cuốc xe #{orderId}
                </div>
              </div>
            </div>
          )}

          {error && !loading && (
            <div className="flex-1 flex items-center justify-center p-6">
              <div className="bg-white rounded-2xl shadow-md border border-slate-200 p-6 max-w-md w-full text-center">
                <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto mb-3">
                  <AlertCircle size={26} />
                </div>
                <h4 className="text-base font-bold text-slate-900 mb-1">Không Thể Tải Lộ Trình</h4>
                <p className="text-xs text-slate-600 mb-5 leading-relaxed">{error}</p>
                <div className="flex items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={loadData}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold transition cursor-pointer shadow-xs flex items-center gap-1.5"
                  >
                    <RotateCcw size={13} />
                    <span>Thử lại</span>
                  </button>
                  {tripData?.webUrl && (
                    <a
                      href={tripData.webUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer border border-slate-300 flex items-center gap-1.5"
                    >
                      <ExternalLink size={13} />
                      <span>Mở Web Điều Hành</span>
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 1: BẢN ĐỒ SO SÁNH LỘ TRÌNH VÀ % KHỚP */}
          {activeTab === 'compare' && tripData && (
            <div className="flex-1 flex flex-col overflow-hidden">
              {/* THANH THỐNG KÊ 5 CARD KPI ĐỐI SOÁT */}
              <div className="bg-white border-b border-slate-200 p-3 shadow-2xs shrink-0">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">

                  {/* Card 1: Độ trùng khớp % */}
                  <div className="bg-gradient-to-br from-slate-50 to-blue-50/40 border border-slate-200 rounded-xl p-2.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold mb-1">
                      <span>TỶ LỆ KHỚP LỘ TRÌNH</span>
                      <CheckCircle2 size={13} className="text-blue-600" />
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
                    <div className="text-[10px] text-slate-500 mt-1 truncate" title={comparison?.evaluationText}>
                      {comparison?.evaluationText || 'Đang tính toán'}
                    </div>
                  </div>

                  {/* Card 2: Mốc thời gian Đón & Trả */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold mb-1">
                      <span>MỐC THỜI GIAN</span>
                      <Clock size={13} className="text-amber-600" />
                    </div>
                    <div className="space-y-0.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 text-[11px] flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                          Lên xe:
                        </span>
                        <b className="text-emerald-800 font-mono font-bold text-[11px]">
                          {tripData.timeLen || formatTimeVN(tripData.cuocDongHo?.batDau) || '---'}
                        </b>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 text-[11px] flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                          Xuống xe:
                        </span>
                        <b className="text-rose-800 font-mono font-bold text-[11px]">
                          {tripData.timeXuong || formatTimeVN(tripData.cuocDongHo?.ketThuc) || '---'}
                        </b>
                      </div>
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1 flex items-center justify-between border-t border-slate-200/60 pt-0.5 truncate">
                      <span>Thời lượng:</span>
                      <b className="font-bold text-slate-800">
                        {calculateDurationStr(
                          tripData.timeLen || tripData.cuocDongHo?.batDau,
                          tripData.timeXuong || tripData.cuocDongHo?.ketThuc
                        ) || '—'}
                      </b>
                    </div>
                  </div>

                  {/* Card 3: Quãng đường App vs Thực tế */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold mb-1">
                      <span>QUÃNG ĐƯỜNG (KM)</span>
                      <TrendingUp size={13} className="text-blue-600" />
                    </div>
                    <div className="flex items-baseline justify-between">
                      <div>
                        <span className="text-xs text-slate-400">App: </span>
                        <b className="text-sm font-extrabold text-blue-700">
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
                        className={`font-mono font-bold ${comparison?.diffKm && comparison.diffKm > 1.0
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

                  {/* Card 4: Sai lệch đón & trả */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold mb-1">
                      <span>SAI LỆCH TỌA ĐỘ</span>
                      <MapPin size={13} className="text-rose-600" />
                    </div>
                    <div className="space-y-0.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 text-[11px]">Lệch đón:</span>
                        <b className="text-slate-800 font-mono text-[11px]">
                          {comparison?.pickupDistanceMeters != null
                            ? `${comparison.pickupDistanceMeters}m`
                            : '--'}
                        </b>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 text-[11px]">Lệch trả:</span>
                        <b className="text-slate-800 font-mono text-[11px]">
                          {comparison?.dropoffDistanceMeters != null
                            ? `${comparison.dropoffDistanceMeters}m`
                            : '--'}
                        </b>
                      </div>
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1 flex items-center justify-between border-t border-slate-200/60 pt-0.5">
                      <span>Lệch tim đường:</span>
                      <b className="text-slate-700 font-mono font-semibold">
                        ~{comparison?.avgDistanceMeters ?? 0}m
                      </b>
                    </div>
                  </div>

                  {/* Card 5: Cước phí & Đồng hồ */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold mb-1">
                      <span>CƯỚC PHÍ & ĐỒNG HỒ</span>
                      <Zap size={13} className="text-emerald-600" />
                    </div>
                    <div className="flex items-baseline justify-between">
                      <div>
                        <span className="text-xs text-slate-400">App: </span>
                        <b className="text-sm font-extrabold text-emerald-700">
                          {tripData.fare || '---'}
                        </b>
                      </div>
                      <div className="text-slate-300">/</div>
                      <div>
                        <span className="text-xs text-slate-400">ĐH: </span>
                        <b className="text-sm font-extrabold text-amber-700">
                          {tripData.cuocDongHo?.thanhTien
                            ? `${tripData.cuocDongHo.thanhTien.toLocaleString('vi-VN')} đ`
                            : 'Chưa dò'}
                        </b>
                      </div>
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1 flex items-center justify-between border-t border-slate-200/60 pt-0.5 truncate">
                      <span>Tài xế:</span>
                      <b className="text-slate-800 font-semibold truncate">
                        {tripData.driver?.soTai || extraInfo?.soTai || '---'} ({tripData.driver?.phone || '---'})
                      </b>
                    </div>
                  </div>
                </div>
              </div>

              {/* KHU VỰC BẢN ĐỒ & BẢNG ĐIỀU KHIỂN LAYER / PLAYBACK */}
              <div className="relative flex-1 w-full bg-slate-100 min-h-[350px]">
                {/* MAP CONTAINER */}
                <div ref={mapContainerRef} className="w-full h-full z-0" />

                {/* BẢNG ĐIỀU KHIỂN LAYER & TÙY CHỌN (GÓC TRÊN BÊN TRÁI) */}
                <div className="absolute top-3 left-3 z-[400] flex flex-col gap-2">
                  <div className="bg-white/95 backdrop-blur-md rounded-xl shadow-lg border border-slate-200 p-2 text-xs space-y-1.5">
                    <div className="font-bold text-[11px] text-slate-500 uppercase tracking-wider mb-1 flex items-center gap-1">
                      <Layers size={12} className="text-blue-600" />
                      <span>Lớp Bản Đồ</span>
                    </div>

                    <label className="flex items-center gap-2 cursor-pointer select-none text-slate-700 hover:text-slate-900">
                      <input
                        type="checkbox"
                        checked={showAppRoute}
                        onChange={(e) => setShowAppRoute(e.target.checked)}
                        className="rounded border-slate-300 text-purple-600 focus:ring-purple-500"
                      />
                      <span className="flex items-center gap-1.5">
                        <span className="w-3.5 h-0.5 bg-purple-500 rounded border border-dashed border-purple-700 inline-block"></span>
                        <span className="font-medium text-[11px]">Lộ trình App (Đề xuất)</span>
                      </span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer select-none text-slate-700 hover:text-slate-900">
                      <input
                        type="checkbox"
                        checked={showGpsRoute}
                        onChange={(e) => setShowGpsRoute(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="flex items-center gap-1.5">
                        <span className="w-3.5 h-1 bg-blue-600 rounded-sm inline-block"></span>
                        <span className="font-medium text-[11px]">Lộ trình GPS thực tế ({tripData.points.length} điểm)</span>
                      </span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer select-none text-slate-700 hover:text-slate-900">
                      <input
                        type="checkbox"
                        checked={showMarkers}
                        onChange={(e) => setShowMarkers(e.target.checked)}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      <span className="flex items-center gap-1.5">
                        <MapPin size={12} className="text-rose-500" />
                        <span className="font-medium text-[11px]">Điểm đón & Trả khách</span>
                      </span>
                    </label>
                  </div>
                </div>

                {/* BẢNG ĐIỀU KHIỂN MAP TYPE & ZOOM FIT (GÓC TRÊN BÊN PHẢI) */}
                <div className="absolute top-3 right-3 z-[400] flex flex-col gap-2">
                  <div className="bg-white/95 backdrop-blur-md rounded-lg shadow-md border border-slate-200 p-1 flex">
                    <button
                      type="button"
                      onClick={() => setMapType('streets')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all ${mapType === 'streets'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                        }`}
                    >
                      Đường phố
                    </button>
                    <button
                      type="button"
                      onClick={() => setMapType('satellite')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all ${mapType === 'satellite'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                        }`}
                    >
                      Vệ tinh
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (leafletMapRef.current && tripData) {
                        const L = require('leaflet');
                        const b = L.latLngBounds([]);
                        if (tripData.pickup?.lat && tripData.pickup?.lng) {
                          b.extend([tripData.pickup.lat, tripData.pickup.lng]);
                        }
                        if (tripData.dropoff?.lat && tripData.dropoff?.lng) {
                          b.extend([tripData.dropoff.lat, tripData.dropoff.lng]);
                        }
                        tripData.points.forEach((p) => b.extend([p.lat, p.lng]));
                        if (b.isValid()) {
                          leafletMapRef.current.fitBounds(b, { padding: [40, 40] });
                        }
                      }
                    }}
                    className="bg-white/95 backdrop-blur-md p-2 rounded-lg shadow-md border border-slate-200 text-slate-700 hover:text-blue-600 hover:bg-white flex items-center justify-center transition-all"
                    title="Căn giữa toàn bộ lộ trình"
                  >
                    <Navigation className="w-4 h-4" />
                  </button>
                </div>

                {/* THANH TUA HÀNH TRÌNH (PLAYBACK CONTROL - DƯỚI CÙNG BẢN ĐỒ) */}
                {tripData.points && tripData.points.length > 0 && (
                  <div className="absolute bottom-3 left-3 right-3 z-[400] bg-white/95 backdrop-blur-md rounded-2xl shadow-xl border border-slate-200 p-2.5 flex flex-col sm:flex-row items-center gap-3">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (playbackIndex >= tripData.points.length - 1) {
                            setPlaybackIndex(0);
                          }
                          setIsPlaying(!isPlaying);
                        }}
                        className="w-8 h-8 rounded-xl bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center transition cursor-pointer shadow-sm"
                        title={isPlaying ? 'Tạm dừng' : 'Chạy lại lộ trình'}
                      >
                        {isPlaying ? <Pause size={15} /> : <Play size={15} className="ml-0.5" />}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setPlaybackIndex(0);
                          setIsPlaying(false);
                        }}
                        className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center transition cursor-pointer"
                        title="Về điểm xuất phát"
                      >
                        <RotateCcw size={14} />
                      </button>

                      {/* Tốc độ playback */}
                      <select
                        value={playbackSpeed}
                        onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
                        className="text-xs bg-slate-100 border border-slate-200 rounded-lg px-2 py-1 font-semibold text-slate-700 cursor-pointer"
                        title="Tốc độ tua"
                      >
                        <option value={1}>1x</option>
                        <option value={2}>2x</option>
                        <option value={4}>4x</option>
                        <option value={8}>8x</option>
                      </select>
                    </div>

                    {/* Timeline Slider */}
                    <div className="flex-1 w-full flex items-center gap-2 min-w-0">
                      <input
                        type="range"
                        min={0}
                        max={tripData.points.length - 1}
                        value={playbackIndex}
                        onChange={(e) => setPlaybackIndex(Number(e.target.value))}
                        className="flex-1 h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-blue-600"
                      />
                      <span className="font-mono text-xs text-slate-500 font-bold whitespace-nowrap">
                        {playbackIndex + 1}/{tripData.points.length}
                      </span>
                    </div>

                    {/* Current point info */}
                    {currentPt && (
                      <div className="hidden md:flex items-center gap-3 text-xs bg-slate-100 px-3 py-1.5 rounded-xl border border-slate-200 shrink-0">
                        <div className="flex items-center gap-1 text-slate-600">
                          <Clock size={12} className="text-amber-600" />
                          <b className="font-mono">{currentPt.time?.split(' ')[1] || '---'}</b>
                        </div>
                        <div className="flex items-center gap-1 text-slate-600">
                          <Gauge size={12} className="text-emerald-600" />
                          <b className="font-mono">{currentPt.speed ?? 0} km/h</b>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: CHI TIẾT CỔNG ĐIỀU HÀNH GỐC */}
          {activeTab === 'dieuhanhtaxi_portal' && tripData && (
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-50">
              <div className="max-w-4xl mx-auto space-y-4">
                <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
                    <h4 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                      <Layers className="w-4 h-4 text-blue-600" />
                      Thông Tin Gốc Từ Cổng Điều Hành (admin.nhaxeviet.vn)
                    </h4>
                    {tripData.webUrl && (
                      <a
                        href={tripData.webUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="px-3 py-1.5 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition"
                      >
                        <ExternalLink size={13} />
                        Mở trang web điều hành gốc
                      </a>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-2">
                      <div className="flex justify-between p-2 bg-slate-50 rounded-lg">
                        <span className="text-slate-500">Mã chuyến đi:</span>
                        <b className="font-mono text-slate-800">{tripData.orderId}</b>
                      </div>
                      <div className="flex justify-between p-2 bg-slate-50 rounded-lg">
                        <span className="text-slate-500">Trạng thái chuyến:</span>
                        <b className="text-emerald-700">{tripData.status || '---'}</b>
                      </div>
                      <div className="flex justify-between p-2 bg-slate-50 rounded-lg">
                        <span className="text-slate-500">Khách hàng:</span>
                        <b className="text-slate-800">{tripData.client?.phone || extraInfo?.khachHang || '---'}</b>
                      </div>
                      <div className="flex justify-between p-2 bg-slate-50 rounded-lg">
                        <span className="text-slate-500">Tài xế & Số tài:</span>
                        <b className="text-slate-800">{tripData.driver?.soTai || '---'} ({tripData.driver?.phone || '---'})</b>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex justify-between p-2 bg-slate-50 rounded-lg">
                        <span className="text-slate-500">Cước phí khách trả:</span>
                        <b className="font-bold text-emerald-700">{tripData.fare || '---'}</b>
                      </div>
                      <div className="flex justify-between p-2 bg-slate-50 rounded-lg">
                        <span className="text-slate-500">Quãng đường App:</span>
                        <b className="text-blue-700">{tripData.distanceKm || '---'}</b>
                      </div>
                      <div className="flex justify-between p-2 bg-slate-50 rounded-lg">
                        <span className="text-slate-500">Thời điểm lên xe:</span>
                        <b className="text-slate-800">{tripData.timeLen || '---'}</b>
                      </div>
                      <div className="flex justify-between p-2 bg-slate-50 rounded-lg">
                        <span className="text-slate-500">Thời điểm xuống xe:</span>
                        <b className="text-slate-800">{tripData.timeXuong || '---'}</b>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 pt-4 border-t border-slate-100 space-y-2 text-xs">
                    <div className="p-3 bg-emerald-50/60 rounded-xl border border-emerald-100">
                      <b className="text-emerald-900 block mb-1">📍 Địa chỉ lên xe:</b>
                      <span className="text-slate-700">{tripData.pickup?.address || '---'}</span>
                      {tripData.pickup?.lat && (
                        <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                          Tọa độ: [{tripData.pickup.lat}, {tripData.pickup.lng}]
                        </div>
                      )}
                    </div>
                    <div className="p-3 bg-rose-50/60 rounded-xl border border-rose-100">
                      <b className="text-rose-900 block mb-1">🏁 Địa chỉ xuống xe:</b>
                      <span className="text-slate-700">{tripData.dropoff?.address || '---'}</span>
                      {tripData.dropoff?.lat && (
                        <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                          Tọa độ: [{tripData.dropoff.lat}, {tripData.dropoff.lng}]
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* FOOTER */}
        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500 shrink-0">
          <div className="flex items-center gap-2">
            <span>
              Cổng điều hành: <b>admin.nhaxeviet.vn</b>
            </span>
            <span className="text-slate-300">|</span>
            <span>
              Thuật toán so khớp: <b>calculateRouteMatch (75m tolerance)</b>
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold rounded-lg transition-colors cursor-pointer"
          >
            Đóng cửa sổ
          </button>
        </div>
      </div>
    </div>
  );
}
