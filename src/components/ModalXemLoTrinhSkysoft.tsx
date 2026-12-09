'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  MapPin,
  Navigation,
  Clock,
  Gauge,
  ExternalLink,
  Copy,
  Check,
  AlertCircle,
  AlertTriangle,
  Loader2,
  RefreshCw,
  Car,
  ChevronRight,
  Shield,
  Layers,
  Key,
  Play,
  Pause,
  RotateCcw,
  Plus,
  Minus,
  Radio,
  LocateFixed,
  FileText,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-react';
import { formatDateTimeWithSecondsVN } from '@/lib/dateTimeUtils';

interface ModalXemLoTrinhSkysoftProps {
  isOpen: boolean;
  onClose: () => void;
  contract: {
    id: string | number;
    maHopDong?: string;
    soTai?: string;
    bienKiemSoat?: string;
    thoiGianBatDauThucTe?: string;
    thoiGianKetThucThucTe?: string;
    thoiGianBatDau?: string;
    thoiGianKetThuc?: string;
    diemDon?: string;
    diemDonThucTe?: string;
    diemTra?: string;
    diemTraThucTe?: string;
    kmQuyDinh?: number;
    gioChoQuyDinh?: number;
    kmThucTe?: number;
    congTyId?: number;
    modeXem?: 'ALL' | 'CHAY_TRUOC_DANG_KY';
    isDangKySauThucTe?: boolean;
  } | null;
  onOpenSkysoftConfig?: () => void;
}

interface GPSPoint {
  index: number;
  lat: number;
  lng: number;
  speed: number;
  time: string;
  engineOn: boolean;
  km: number;
  address?: string;
}

// Hàm tính góc hướng di chuyển (bearing angle)
function calculateBearing(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLng = (lng2 - lng1) * (Math.PI / 180);
  const y = Math.sin(dLng) * Math.cos(lat2 * (Math.PI / 180));
  const x =
    Math.cos(lat1 * (Math.PI / 180)) * Math.sin(lat2 * (Math.PI / 180)) -
    Math.sin(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) * Math.cos(dLng);
  const brng = Math.atan2(y, x) * (180 / Math.PI);
  return (brng + 360) % 360;
}

// Tính khoảng cách Haversine (mét)
function getDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Chuyển chuỗi thời gian thành timestamp epoch (ms) chuẩn múi giờ Việt Nam (+07:00)
function parsePointTimestamp(tStr?: string | null): number {
  if (!tStr) return 0;
  try {
    const s = String(tStr).trim();
    // 1. Chuỗi YYYY-MM-DD[T ]HH:mm:ss(.SSS) KHÔNG kèm Z hoặc offset -> hiểu là giờ Việt Nam (+07:00)
    const plainIso = s.match(
      /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\.\d+)?$/
    );
    if (plainIso) {
      const y = parseInt(plainIso[1], 10);
      const m = parseInt(plainIso[2], 10);
      const day = parseInt(plainIso[3], 10);
      const h = parseInt(plainIso[4], 10);
      const min = parseInt(plainIso[5], 10);
      const sec = plainIso[6] ? parseInt(plainIso[6], 10) : 0;
      return Date.UTC(y, m - 1, day, h, min, sec) - 7 * 3600 * 1000;
    }

    // 2. Chuỗi DD/MM/YYYY HH:mm:ss -> hiểu là giờ Việt Nam (+07:00)
    const vnMatch = s.match(
      /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/
    );
    if (vnMatch) {
      const day = parseInt(vnMatch[1], 10);
      const m = parseInt(vnMatch[2], 10);
      const y = parseInt(vnMatch[3], 10);
      const h = vnMatch[4] ? parseInt(vnMatch[4], 10) : 0;
      const min = vnMatch[5] ? parseInt(vnMatch[5], 10) : 0;
      const sec = vnMatch[6] ? parseInt(vnMatch[6], 10) : 0;
      return Date.UTC(y, m - 1, day, h, min, sec) - 7 * 3600 * 1000;
    }

    // 3. Chuỗi có sẵn Z hoặc timezone offset (+0700, +07:00...)
    const parsed = new Date(s);
    return isNaN(parsed.getTime()) ? 0 : parsed.getTime();
  } catch {
    return 0;
  }
}

// Chuyển đổi mốc thời gian thành định dạng Skysoft YYYY-MM-DDTHH:mm:ss+0700 (chuẩn giờ VN +07:00)
function formatToSkysoftTime(timeInput: any): string {
  if (!timeInput) return '';
  const pad = (n: number) => n.toString().padStart(2, '0');

  if (typeof timeInput === 'number') {
    const vnDt = new Date(timeInput + 7 * 3600 * 1000);
    if (!isNaN(vnDt.getTime())) {
      return `${vnDt.getUTCFullYear()}-${pad(vnDt.getUTCMonth() + 1)}-${pad(vnDt.getUTCDate())}T${pad(
        vnDt.getUTCHours()
      )}:${pad(vnDt.getUTCMinutes())}:${pad(vnDt.getUTCSeconds())}+0700`;
    }
    return '';
  }

  const s = String(timeInput).trim();

  // Đã chuẩn Skysoft format
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+0700$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/.test(s)) return s.replace('+07:00', '+0700');

  // Nếu là dạng DD/MM/YYYY HH:mm:ss
  const vnMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (vnMatch) {
    const day = parseInt(vnMatch[1], 10);
    const month = parseInt(vnMatch[2], 10);
    const year = parseInt(vnMatch[3], 10);
    const hour = vnMatch[4] ? parseInt(vnMatch[4], 10) : 0;
    const minute = vnMatch[5] ? parseInt(vnMatch[5], 10) : 0;
    const second = vnMatch[6] ? parseInt(vnMatch[6], 10) : 0;
    return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}+0700`;
  }

  // Nếu là chuỗi datetime KHÔNG có Z / KHÔNG có timezone offset (VD: 2026-12-08 18:13:41)
  const plainIsoMatch = s.match(
    /^(\d{4})-(\d{1,2})-(\d{1,2})[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\.\d+)?$/
  );
  if (plainIsoMatch) {
    const year = parseInt(plainIsoMatch[1], 10);
    const month = parseInt(plainIsoMatch[2], 10);
    const day = parseInt(plainIsoMatch[3], 10);
    const hour = parseInt(plainIsoMatch[4], 10);
    const minute = parseInt(plainIsoMatch[5], 10);
    const second = plainIsoMatch[6] ? parseInt(plainIsoMatch[6], 10) : 0;
    return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}+0700`;
  }

  // Chuỗi ISO có Z hoặc timezone offset (VD: 2026-12-08T11:13:41.000Z từ API) -> quy đổi chuẩn sang UTC+7
  const dt = new Date(s);
  if (!isNaN(dt.getTime())) {
    const vnDt = new Date(dt.getTime() + 7 * 3600 * 1000);
    return `${vnDt.getUTCFullYear()}-${pad(vnDt.getUTCMonth() + 1)}-${pad(vnDt.getUTCDate())}T${pad(
      vnDt.getUTCHours()
    )}:${pad(vnDt.getUTCMinutes())}:${pad(vnDt.getUTCSeconds())}+0700`;
  }

  return s;
}

export default function ModalXemLoTrinhSkysoft({
  isOpen,
  onClose,
  contract,
  onOpenSkysoftConfig,
}: ModalXemLoTrinhSkysoftProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [needsConfig, setNeedsConfig] = useState(false);
  const [points, setPoints] = useState<GPSPoint[]>([]);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [skysoftUser, setSkysoftUser] = useState<string>('namthangrg');

  // Chế độ xem: 'ALL' (Toàn bộ) hoặc 'CHAY_TRUOC_DANG_KY' (Chỉ đoạn trước khi đăng ký HĐ)
  const [viewMode, setViewMode] = useState<'ALL' | 'CHAY_TRUOC_DANG_KY'>('ALL');
  // Phạm vi thời gian tra cứu: 'TOAN_BO' (bao trọn HĐ và thực tế), 'HOP_DONG' (theo giờ hợp đồng), 'THUC_TE' (theo giờ đón/trả thực tế)
  const [timeScope, setTimeScope] = useState<'TOAN_BO' | 'HOP_DONG' | 'THUC_TE'>('TOAN_BO');

  // Playback & Slider state
  const [playbackIndex, setPlaybackIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(3); // 1x, 2x, 3x, 5x, 10x
  const [autoFollow, setAutoFollow] = useState<boolean>(true);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const markersRef = useRef<any[]>([]);
  const polylinesRef = useRef<any[]>([]);
  const carMarkerRef = useRef<any>(null);
  const tableRowsRef = useRef<(HTMLTableRowElement | null)[]>([]);

  // Đặt viewMode & timeScope ban đầu theo prop khi mở hợp đồng mới
  useEffect(() => {
    if (isOpen) {
      setTimeScope('TOAN_BO');
      if (contract?.modeXem) {
        setViewMode(contract.modeXem);
      } else {
        setViewMode('ALL');
      }
    }
  }, [isOpen, contract?.id, contract?.modeXem]);

  // Copy helper
  const handleCopy = (text: string, fieldName: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    setTimeout(() => setCopiedField(null), 2000);
  };

  // Tính toán thời điểm đăng ký vs thời điểm đón thực tế
  const regAnalysis = useMemo(() => {
    if (!contract) return null;
    const tStart = parsePointTimestamp(contract.thoiGianBatDauThucTe);
    const tDangKy = parsePointTimestamp(contract.thoiGianBatDau);

    const isDangKySau = tStart > 0 && tDangKy > 0 && tDangKy > tStart;
    const diffSeconds = isDangKySau ? Math.round((tDangKy - tStart) / 1000) : 0;
    const diffMinutes = Math.floor(diffSeconds / 60);

    return {
      tStart,
      tDangKy,
      isDangKySau,
      diffMinutes,
      diffSeconds,
    };
  }, [contract]);

  // Phân tích điểm đăng ký trong danh sách points GPS
  const regPointInfo = useMemo(() => {
    if (!regAnalysis?.isDangKySau || points.length === 0) {
      return { idxDangKy: -1, kmChayTruocDangKy: 0, isGianLan7km: false, pDangKy: null };
    }

    const { tDangKy } = regAnalysis;
    let idxDangKy = -1;
    let minDiff = Infinity;

    for (let i = 0; i < points.length; i++) {
      const pTime = parsePointTimestamp(points[i].time);
      if (pTime > 0) {
        const diff = Math.abs(pTime - tDangKy);
        if (diff < minDiff) {
          minDiff = diff;
          idxDangKy = i;
        }
      }
    }

    if (idxDangKy < 0) idxDangKy = 0;

    let kmChayTruocDangKy = 0;
    if (idxDangKy > 0 && points[idxDangKy]) {
      if (points[idxDangKy].km && points[0].km !== undefined && points[idxDangKy].km > points[0].km) {
        kmChayTruocDangKy = Math.round((points[idxDangKy].km - points[0].km) * 100) / 100;
      } else {
        let meters = 0;
        for (let i = 0; i < idxDangKy; i++) {
          meters += getDistanceMeters(points[i].lat, points[i].lng, points[i + 1].lat, points[i + 1].lng);
        }
        kmChayTruocDangKy = Math.round((meters / 1000) * 100) / 100;
      }
    }

    const isGianLan7km = kmChayTruocDangKy >= 7.0;

    return {
      idxDangKy,
      kmChayTruocDangKy,
      isGianLan7km,
      pDangKy: points[idxDangKy] || null,
    };
  }, [regAnalysis, points]);

  // Fetch GPS route từ Skysoft
  const fetchRoute = async () => {
    if (!contract || !contract.bienKiemSoat) return;
    setIsLoading(true);
    setErrorMessage(null);
    setNeedsConfig(false);
    setIsPlaying(false);
    setPlaybackIndex(0);

    try {
      let tuNgay = '';
      let denNgay = '';

      const tHdStart = parsePointTimestamp(contract.thoiGianBatDau);
      const tHdEnd = parsePointTimestamp(contract.thoiGianKetThuc);
      const tTtStart = parsePointTimestamp(contract.thoiGianBatDauThucTe);
      const tTtEnd = parsePointTimestamp(contract.thoiGianKetThucThucTe);

      if (timeScope === 'HOP_DONG') {
        // Chỉ lấy theo toàn bộ thời gian hợp đồng (từ giờ hợp đồng bắt đầu đến kết thúc giả định +2h)
        tuNgay = formatToSkysoftTime(tHdStart || tTtStart || contract.thoiGianBatDau || contract.thoiGianBatDauThucTe);
        let endMs = tHdEnd;
        if (!endMs || endMs <= tHdStart) {
          endMs = tTtEnd && tTtEnd > tHdStart ? tTtEnd : tHdStart + 2 * 3600 * 1000;
        }
        denNgay = formatToSkysoftTime(endMs);
      } else if (timeScope === 'THUC_TE') {
        // Chỉ lấy theo thời gian chạy thực tế từ cuốc đồng hồ (TT đón -> TT đến)
        tuNgay = formatToSkysoftTime(tTtStart || tHdStart || contract.thoiGianBatDauThucTe || contract.thoiGianBatDau);
        const endTtMs =
          tTtEnd && tTtEnd > (tTtStart || 0)
            ? tTtEnd
            : (tTtStart || tHdStart) + 2 * 3600 * 1000;
        denNgay = formatToSkysoftTime(endTtMs);
      } else {
        // Mặc định 'TOAN_BO' (HĐ + Thực tế):
        // - Điểm bắt đầu: lấy mốc sớm hơn giữa ĐK HĐ và TT Đón (để soi cả đoạn chạy trước ĐK nếu đăng ký trễ).
        // - Điểm kết thúc: khi đã có giờ trả khách thực tế (TT Đến), cắt ĐÚNG tại giờ trả khách thực tế (tTtEnd),
        //   KHÔNG kéo dài sang mốc giả định +2h (tHdEnd) để tránh lấy thêm quãng đường xe chạy rỗng sau khi trả khách.
        if (tTtStart > 0 && tTtEnd > 0) {
          const startMs = tHdStart > 0 && tHdStart < tTtStart ? tHdStart : tTtStart;
          const endMs = tHdStart > tTtEnd ? tHdStart : tTtEnd;
          tuNgay = formatToSkysoftTime(startMs);
          denNgay = formatToSkysoftTime(endMs);
        } else {
          const validStarts = [tHdStart, tTtStart].filter((t) => t > 0);
          const minStart = validStarts.length > 0 ? Math.min(...validStarts) : tHdStart || tTtStart;

          const validEnds = [tTtEnd, tHdEnd].filter((t) => t > 0);
          let maxEnd = tTtEnd > 0 ? tTtEnd : validEnds.length > 0 ? Math.max(...validEnds) : 0;

          if (!maxEnd || maxEnd <= minStart) {
            maxEnd = minStart + 2 * 3600 * 1000;
          }

          tuNgay = formatToSkysoftTime(minStart || contract.thoiGianBatDau);
          denNgay = formatToSkysoftTime(maxEnd || contract.thoiGianKetThuc);
        }
      }

      const res = await fetch('/api/skysoft/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bienSo: contract.bienKiemSoat,
          soTai: contract.soTai,
          tuNgay,
          denNgay,
          congTyId: contract.congTyId,
        }),
      });

      const json = await res.json();
      if (json.success) {
        const fetchedPoints: GPSPoint[] = json.data.points || [];
        setPoints(fetchedPoints);
        if (json.data.skysoftAccount) {
          setSkysoftUser(json.data.skysoftAccount);
        }
      } else {
        setErrorMessage(json.error || 'Không thể lấy dữ liệu lộ trình từ Skysoft');
        if (json.needsConfig) {
          setNeedsConfig(true);
        }
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Lỗi kết nối khi tra cứu lộ trình');
    } finally {
      setIsLoading(false);
    }
  };

  // Khởi tạo Leaflet
  useEffect(() => {
    if (!isOpen) return;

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
        }).setView([10.02, 105.4], 9);

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '© OpenStreetMap contributors',
        }).addTo(map);

        mapInstanceRef.current = map;
      }

      fetchRoute();
    });

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
      setIsPlaying(false);
    };
  }, [isOpen, contract, timeScope]);

  const totalKm = points.length > 0 ? points[points.length - 1].km : 0;

  // Cập nhật các đường Polyline và Markers trên bản đồ
  useEffect(() => {
    if (!mapInstanceRef.current || !(window as any).L) return;
    const L = (window as any).L;
    const map = mapInstanceRef.current;

    // Xóa markers & polylines cũ
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    polylinesRef.current.forEach((p) => p.remove());
    polylinesRef.current = [];

    if (carMarkerRef.current) {
      carMarkerRef.current.remove();
      carMarkerRef.current = null;
    }

    if (points.length === 0) return;

    const { isDangKySau } = regAnalysis || {};
    const { idxDangKy, kmChayTruocDangKy, isGianLan7km, pDangKy } = regPointInfo;

    const bounds = L.latLngBounds([]);

    // 1. VẼ ĐƯỜNG POLYLINE LỘ TRÌNH
    // Luôn vẽ đường polyline chính bao quát toàn bộ lộ trình di chuyển khi ở chế độ ALL
    const allPts = points.map((p) => [p.lat, p.lng]);
    const mainPolyline = L.polyline(allPts, {
      color: '#2563eb', // Xanh dương chuẩn cho toàn bộ hành trình
      weight: 5,
      opacity: viewMode === 'CHAY_TRUOC_DANG_KY' ? 0.25 : 0.9,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(map);

    mainPolyline.bindPopup(`
      <div style="font-size:13px; line-height:1.4;">
        <b style="color: #2563eb;">Lộ trình di chuyển toàn thời gian hợp đồng:</b><br/>
        Tổng điểm GPS: <b>${points.length} điểm</b><br/>
        Tổng quãng đường: <b>${totalKm.toFixed(1)} km</b>
      </div>
    `);
    polylinesRef.current.push(mainPolyline);

    if (viewMode === 'ALL') {
      allPts.forEach((pt: any) => bounds.extend(pt));
    }

    // ĐOẠN ĐẶC BIỆT: TỪ ĐÓN KHÁCH THỰC TẾ ĐẾN LÚC ĐĂNG KÝ HỢP ĐỒNG (Nếu có đăng ký trễ)
    if (isDangKySau && idxDangKy > 0) {
      const ptsBefore = points.slice(0, idxDangKy + 1).map((p) => [p.lat, p.lng]);
      const colorBefore = isGianLan7km ? '#dc2626' : '#ea580c';

      // Viền shadow cho đoạn trước đăng ký
      const shadowBefore = L.polyline(ptsBefore, {
        color: colorBefore,
        weight: 8,
        opacity: 0.35,
      }).addTo(map);
      polylinesRef.current.push(shadowBefore);

      const lineBefore = L.polyline(ptsBefore, {
        color: colorBefore,
        weight: 5.5,
        opacity: 0.95,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(map);

      lineBefore.bindPopup(`
        <div style="font-size:13px; line-height:1.4;">
          <b style="color: ${colorBefore};">⚠️ Đoạn xe chạy TRƯỚC KHI đăng ký HĐ:</b><br/>
          Quãng đường đã chạy: <b>${kmChayTruocDangKy} km</b><br/>
          Thời gian trễ: <b>${regAnalysis?.diffMinutes} phút</b><br/>
          Trạng thái: <b>${isGianLan7km ? '🚨 DẤU HIỆU GIAN LẬN (>= 7km)' : '✅ Trong mức cho phép (< 7km)'}</b>
        </div>
      `);
      polylinesRef.current.push(lineBefore);

      if (viewMode === 'CHAY_TRUOC_DANG_KY') {
        ptsBefore.forEach((pt: any) => bounds.extend(pt));
      }
    }

    // 2. MARKER ĐIỂM ĐÓN (A - Xanh lá): ưu tiên neo đúng tọa độ tại thời điểm TT ĐÓN nếu có
    const tPickupTarget = parsePointTimestamp(contract?.thoiGianBatDauThucTe);
    let startPoint = points[0];
    if (tPickupTarget > 0 && timeScope !== 'HOP_DONG') {
      let bestDiff = Infinity;
      for (const pt of points) {
        const ptMs = parsePointTimestamp(pt.time);
        if (ptMs > 0) {
          const diff = Math.abs(ptMs - tPickupTarget);
          if (diff < bestDiff) {
            bestDiff = diff;
            startPoint = pt;
          }
        }
      }
    }
    const startIcon = L.divIcon({
      className: 'custom-start-marker',
      html: `<div style="background-color: #10b981; color: white; width: 26px; height: 26px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: bold; font-size: 11px; border: 2px solid white; box-shadow: 0 2px 6px rgba(0,0,0,0.4);">A</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });
    const startMarker = L.marker([startPoint.lat, startPoint.lng], { icon: startIcon })
      .bindPopup(
        `<b>Điểm Đón Khách (A)</b><br/>GPS: ${formatDateTimeWithSecondsVN(startPoint.time)}<br/>VT: ${startPoint.speed} km/h`
      )
      .addTo(map);
    markersRef.current.push(startMarker);

    // 3. MARKER ĐẶC BIỆT: ĐIỂM ĐĂNG KÝ HỢP ĐỒNG (C - Cam/Tím nếu đăng ký sau)
    if (isDangKySau && pDangKy && idxDangKy > 0) {
      const regColor = isGianLan7km ? '#dc2626' : '#d97706';
      const regIcon = L.divIcon({
        className: 'custom-reg-marker',
        html: `
          <div style="display:flex; flex-direction:column; align-items:center; transform: translate(-50%, -100%);">
            <div style="background:${regColor}; color:#fff; font-size:10px; font-weight:800; padding:2px 7px; border-radius:10px; box-shadow:0 2px 5px rgba(0,0,0,0.3); border:1.5px solid #fff; white-space:nowrap; margin-bottom:2px;">
              ĐĂNG KÝ HĐ (+${kmChayTruocDangKy}km)
            </div>
            <div style="width:28px; height:28px; background:${regColor}; border:2.5px solid #fff; border-radius:50%; display:flex; align-items:center; justify-content:center; box-shadow:0 3px 8px rgba(0,0,0,0.4);">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
            </div>
          </div>
        `,
        iconSize: [0, 0],
      });

      const regMarker = L.marker([pDangKy.lat, pDangKy.lng], { icon: regIcon, zIndexOffset: 900 })
        .bindPopup(`
          <div style="font-size:13px; line-height:1.4;">
            <b style="color:${regColor};">📍 VỊ TRÍ ĐĂNG KÝ HỢP ĐỒNG</b><br/>
            Thời điểm đăng ký: <b>${contract?.thoiGianBatDau ? formatDateTimeWithSecondsVN(contract.thoiGianBatDau) : '---'}</b><br/>
            Xe đã chạy trước đó: <b style="color:${regColor}; font-size:14px;">${kmChayTruocDangKy} km</b><br/>
            Trễ so với đón thực tế: <b>${regAnalysis?.diffMinutes} phút</b><br/>
            Đánh giá: <b>${isGianLan7km ? '🚨 DẤU HIỆU GIAN LẬN (>= 7km)' : '✅ HỢP LỆ (< 7km)'}</b>
          </div>
        `)
        .addTo(map);
      markersRef.current.push(regMarker);
      bounds.extend([pDangKy.lat, pDangKy.lng]);
    }

    // 4. MARKER ĐIỂM TRẢ (B - Đỏ): luôn neo đúng tọa độ tại thời điểm trả khách thực tế (TT ĐẾN) nếu có
    if (viewMode === 'ALL') {
      const tDropoffTarget = parsePointTimestamp(contract?.thoiGianKetThucThucTe);
      let endPoint = points[points.length - 1];
      if (tDropoffTarget > 0) {
        let lastBeforeOrAt: GPSPoint | null = null;
        let closestPt: GPSPoint | null = null;
        let minDiff = Infinity;
        for (const pt of points) {
          const ptMs = parsePointTimestamp(pt.time);
          if (ptMs > 0) {
            if (ptMs <= tDropoffTarget) {
              lastBeforeOrAt = pt;
            }
            const diff = Math.abs(ptMs - tDropoffTarget);
            if (diff < minDiff) {
              minDiff = diff;
              closestPt = pt;
            }
          }
        }
        endPoint = lastBeforeOrAt || closestPt || endPoint;
      }
      const endIcon = L.divIcon({
        className: 'custom-end-marker',
        html: `<div style="background-color: #ef4444; color: white; width: 26px; height: 26px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: bold; font-size: 11px; border: 2px solid white; box-shadow: 0 2px 6px rgba(0,0,0,0.4);">B</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
      const endMarker = L.marker([endPoint.lat, endPoint.lng], { icon: endIcon })
        .bindPopup(
          `<b>Điểm Trả Khách (B)</b><br/>GPS: ${formatDateTimeWithSecondsVN(endPoint.time)}<br/>VT: ${endPoint.speed} km/h`
        )
        .addTo(map);
      markersRef.current.push(endMarker);
      bounds.extend([endPoint.lat, endPoint.lng]);
    }

    // 5. ANIMATED CAR MARKER
    const carIcon = L.divIcon({
      className: 'skysoft-car-marker',
      html: `
        <div id="skysoft-car-arrow" style="transform: rotate(0deg); transition: transform 0.15s ease;">
          <div style="background: #ea580c; width: 30px; height: 30px; border-radius: 50%; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 12px rgba(234, 88, 12, 0.9), 0 2px 6px rgba(0,0,0,0.4); border: 2.5px solid white;">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="white" stroke="white" stroke-width="2">
              <polygon points="12 2 19 21 12 17 5 21 12 2"></polygon>
            </svg>
          </div>
        </div>
      `,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });

    const carMarker = L.marker([startPoint.lat, startPoint.lng], { icon: carIcon, zIndexOffset: 1000 }).addTo(map);
    carMarkerRef.current = carMarker;

    // Fit map bounds
    setTimeout(() => {
      try {
        map.invalidateSize();
        if (bounds.isValid()) {
          map.fitBounds(bounds, { padding: [50, 50] });
        }
      } catch (e) {}
    }, 150);
  }, [points, viewMode, regAnalysis, regPointInfo, contract, timeScope]);

  // Timer Playback
  useEffect(() => {
    if (!isPlaying || points.length === 0) return;

    const maxIndex =
      viewMode === 'CHAY_TRUOC_DANG_KY' && regPointInfo.idxDangKy > 0
        ? regPointInfo.idxDangKy
        : points.length - 1;

    const intervalMs = Math.max(15, Math.floor(150 / playbackSpeed));

    const timer = setInterval(() => {
      setPlaybackIndex((prev) => {
        if (prev >= maxIndex) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);

    return () => clearInterval(timer);
  }, [isPlaying, points.length, playbackSpeed, viewMode, regPointInfo]);

  // Update vehicle position khi playbackIndex thay đổi
  useEffect(() => {
    if (points.length === 0 || !mapInstanceRef.current) return;
    const currentPt = points[playbackIndex];
    if (!currentPt) return;

    const nextPt = points[playbackIndex + 1] || points[playbackIndex];
    const prevPt = points[playbackIndex - 1] || points[playbackIndex];
    const targetPtForAngle = nextPt !== currentPt ? nextPt : prevPt;
    const bearing = calculateBearing(prevPt.lat, prevPt.lng, targetPtForAngle.lat, targetPtForAngle.lng);

    if (carMarkerRef.current) {
      carMarkerRef.current.setLatLng([currentPt.lat, currentPt.lng]);
      const arrowElem = document.getElementById('skysoft-car-arrow');
      if (arrowElem) {
        arrowElem.style.transform = `rotate(${Math.round(bearing)}deg)`;
      }
    }

    if (autoFollow && isPlaying) {
      mapInstanceRef.current.panTo([currentPt.lat, currentPt.lng], { animate: true, duration: 0.15 });
    }

    const rowEl = tableRowsRef.current[playbackIndex];
    if (rowEl) {
      rowEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [playbackIndex, points, autoFollow, isPlaying]);

  if (!isOpen || !contract) return null;

  const currentPoint = points[playbackIndex] || (points.length > 0 ? points[0] : null);
  const currentKm = currentPoint ? currentPoint.km : 0;

  const tuNgayDisplay = contract.thoiGianBatDauThucTe
    ? formatDateTimeWithSecondsVN(contract.thoiGianBatDauThucTe)
    : contract.thoiGianBatDau
    ? formatDateTimeWithSecondsVN(contract.thoiGianBatDau)
    : '—';

  const denNgayDisplay = contract.thoiGianKetThucThucTe
    ? formatDateTimeWithSecondsVN(contract.thoiGianKetThucThucTe)
    : '—';

  const thoiGianHdongDisplay = contract.thoiGianBatDau
    ? formatDateTimeWithSecondsVN(contract.thoiGianBatDau)
    : '—';

  const { isDangKySau, diffMinutes } = regAnalysis || {};
  const { idxDangKy, kmChayTruocDangKy, isGianLan7km } = regPointInfo;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-2 sm:p-4 md:p-6 animate-fadeIn">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-7xl h-[95vh] flex flex-col overflow-hidden">
        {/* MODAL HEADER */}
        <div className="px-6 py-3 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white flex items-center justify-between shrink-0 border-b border-slate-700">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#33691E] flex items-center justify-center text-[#AEEA00] shadow-md">
              <Navigation size={20} className="animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-amber-400 text-slate-950 tracking-wider">
                  {contract.bienKiemSoat || 'CHƯA CÓ BKS'}
                </span>
                <span className="text-xs font-mono text-emerald-400 font-bold">
                  {contract.soTai || ''}
                </span>
                <span className="text-slate-400 text-xs">• HĐ: {contract.maHopDong || contract.id}</span>
                {isDangKySau && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-bold border flex items-center gap-1 ${
                      isGianLan7km
                        ? 'bg-rose-500/20 text-rose-300 border-rose-500/40 animate-pulse'
                        : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    }`}
                  >
                    <AlertTriangle size={11} />
                    <span>ĐK trễ {diffMinutes}p ({kmChayTruocDangKy} km)</span>
                  </span>
                )}
              </div>
              <h3 className="text-sm font-bold text-white tracking-tight">
                Tra Cứu & Đối Soát Lộ Trình Xe Chạy (Skysoft GPS)
              </h3>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a
              href="https://go.skysoft.vn/"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 hover:text-white text-xs font-semibold transition cursor-pointer border border-slate-600"
              title="Mở hệ thống giám sát hành trình Skysoft trên tab mới"
            >
              <ExternalLink size={13} />
              <span>Mở go.skysoft.vn</span>
            </a>

            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* CẢNH BÁO QUY ĐỊNH GIAN LẬN 7KM NẾU ĐĂNG KÝ SAU THỜI GIAN CHẠY THỰC TẾ */}
        {isDangKySau && (
          <div
            className={`px-6 py-2.5 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shrink-0 transition-colors ${
              isGianLan7km
                ? 'bg-rose-50 border-rose-200 text-rose-950'
                : 'bg-amber-50/90 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-start sm:items-center gap-2.5 min-w-0">
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center font-bold text-white shrink-0 ${
                  isGianLan7km ? 'bg-rose-600 shadow-md animate-bounce' : 'bg-amber-500'
                }`}
              >
                {isGianLan7km ? '7km!' : 'ĐK'}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <b
                    className={`text-xs sm:text-sm font-extrabold uppercase tracking-wide flex items-center gap-1.5 ${
                      isGianLan7km ? 'text-rose-800' : 'text-amber-800'
                    }`}
                  >
                    {isGianLan7km ? (
                      <>
                        <ShieldAlert size={16} className="text-rose-600" />
                        CẢNH BÁO DẤU HIỆU GIAN LẬN: LÁI XE ĐÃ CHẠY {kmChayTruocDangKy} KM MỚI ĐĂNG KÝ HỢP ĐỒNG!
                      </>
                    ) : (
                      <>
                        <AlertTriangle size={15} className="text-amber-600" />
                        Lái xe đăng ký hợp đồng sau khi đã đón khách ({kmChayTruocDangKy} km - Hợp lệ &lt; 7km)
                      </>
                    )}
                  </b>
                </div>
                <p className="text-[11.5px] mt-0.5 leading-snug">
                  Thời điểm đón thực tế: <b>{tuNgayDisplay}</b> → Đăng ký HĐ: <b>{thoiGianHdongDisplay}</b> (trễ{' '}
                  <b>{diffMinutes} phút</b>).{' '}
                  {isGianLan7km ? (
                    <span className="font-semibold text-rose-700">
                      Quy định công ty: Lái xe đã chạy từ <b>7km trở lên</b> mới đăng ký là có dấu hiệu gian lận cuốc xe!
                    </span>
                  ) : (
                    <span className="text-slate-600">
                      Quãng đường đã chạy trước khi đăng ký nằm trong phạm vi cho phép (&lt; 7km).
                    </span>
                  )}
                </p>
              </div>
            </div>

            {/* BỘ LỌC CHUYỂN ĐỔI CHẾ ĐỘ XEM TRÊN BẢN ĐỒ */}
            <div className="flex items-center gap-1.5 shrink-0 bg-white/80 p-1 rounded-xl border border-slate-200/80 shadow-2xs self-end sm:self-auto">
              <button
                type="button"
                onClick={() => setViewMode('ALL')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  viewMode === 'ALL'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Toàn bộ lộ trình
              </button>
              <button
                type="button"
                onClick={() => setViewMode('CHAY_TRUOC_DANG_KY')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  viewMode === 'CHAY_TRUOC_DANG_KY'
                    ? isGianLan7km
                      ? 'bg-rose-600 text-white shadow-xs'
                      : 'bg-amber-600 text-white shadow-xs'
                    : 'text-amber-800 hover:bg-amber-100/60'
                }`}
                title="Chỉ soi đoạn xe chạy từ lúc đón khách đến thời điểm tài xế bấm đăng ký hợp đồng"
              >
                <AlertTriangle size={12} />
                <span>Chỉ xem đoạn trước ĐK ({kmChayTruocDangKy} km)</span>
              </button>
            </div>
          </div>
        )}

        {/* INFO STRIP: THỜI GIAN & ĐIỂM ĐÓN TRẢ */}
        <div className="px-6 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-slate-500 uppercase text-[10px]">HĐ Đăng Ký:</span>
              <span className="font-mono font-bold text-purple-800 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                {thoiGianHdongDisplay}
              </span>
            </div>

            <span className="text-slate-300">|</span>

            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-slate-500 uppercase text-[10px]">TT đón:</span>
              <span className="font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                {tuNgayDisplay}
              </span>
              <button
                type="button"
                onClick={() => handleCopy(tuNgayDisplay, 'tuNgay')}
                className="text-slate-400 hover:text-slate-700 p-0.5 cursor-pointer"
                title="Sao chép giờ đi"
              >
                {copiedField === 'tuNgay' ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
              </button>
            </div>

            <span className="text-slate-300">→</span>

            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-slate-500 uppercase text-[10px]">TT đến:</span>
              <span className="font-mono font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                {denNgayDisplay}
              </span>
              <button
                type="button"
                onClick={() => handleCopy(denNgayDisplay, 'denNgay')}
                className="text-slate-400 hover:text-slate-700 p-0.5 cursor-pointer"
                title="Sao chép giờ đến"
              >
                {copiedField === 'denNgay' ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-3 text-slate-700">
            <div className="flex items-center gap-1">
              <span className="text-emerald-600 font-bold">A (Đón):</span>
              <span className="max-w-xs truncate" title={contract.diemDonThucTe || contract.diemDon || '—'}>
                {contract.diemDonThucTe || contract.diemDon || '—'}
              </span>
            </div>
            <span className="text-slate-300">|</span>
            <div className="flex items-center gap-1">
              <span className="text-rose-600 font-bold">B (Trả):</span>
              <span className="max-w-xs truncate" title={contract.diemTraThucTe || contract.diemTra || '—'}>
                {contract.diemTraThucTe || contract.diemTra || '—'}
              </span>
            </div>
          </div>
        </div>

        {/* THANH LỰA CHỌN PHẠM VI THỜI GIAN TRA CỨU GPS */}
        <div className="px-6 py-1.5 bg-slate-100/90 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-600 text-[11px] uppercase tracking-wider flex items-center gap-1">
              <Clock size={12} className="text-slate-500" />
              <span>Phạm vi thời gian tra cứu GPS:</span>
            </span>
            <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 shadow-2xs">
              <button
                type="button"
                onClick={() => setTimeScope('TOAN_BO')}
                className={`px-2.5 py-0.8 rounded-md text-[11px] font-bold transition cursor-pointer ${
                  timeScope === 'TOAN_BO'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Lấy từ thời điểm sớm hơn giữa ĐK HĐ và TT Đón đến đúng thời điểm trả khách thực tế (TT Đến)"
              >
                Toàn thời gian (HĐ + Thực tế)
              </button>
              <button
                type="button"
                onClick={() => setTimeScope('HOP_DONG')}
                className={`px-2.5 py-0.8 rounded-md text-[11px] font-bold transition cursor-pointer ${
                  timeScope === 'HOP_DONG'
                    ? 'bg-purple-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-purple-700'
                }`}
                title="Tra cứu GPS theo toàn bộ khung thời gian của Hợp đồng"
              >
                Thời gian Hợp đồng
              </button>
              <button
                type="button"
                onClick={() => setTimeScope('THUC_TE')}
                className={`px-2.5 py-0.8 rounded-md text-[11px] font-bold transition cursor-pointer ${
                  timeScope === 'THUC_TE'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-emerald-700'
                }`}
                title="Tra cứu GPS theo khung giờ đón khách và trả khách thực tế trên đồng hồ"
              >
                Thời gian Thực tế
              </button>
            </div>
          </div>

          <div className="text-[11px] text-slate-500 italic">
            * Bấm chuyển đổi để tải lại tọa độ GPS theo khung thời gian mong muốn
          </div>
        </div>

        {/* MAIN BODY: 2 COLUMNS (LEFT PANEL & RIGHT MAP) */}
        <div className="flex-1 flex flex-col md:flex-row overflow-hidden relative min-h-0">
          {/* LEFT PANEL: TABLE OF POINTS */}
          <div className="w-full md:w-88 border-r border-slate-200 flex flex-col bg-slate-50/70 shrink-0">
            {/* Action Bar */}
            <div className="p-3 border-b border-slate-200 bg-white flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Gauge size={15} className="text-slate-500" />
                <span className="text-xs font-bold text-slate-800">
                  {points.length > 0 ? `${points.length} Điểm GPS (Skysoft)` : 'Lịch sử di chuyển'}
                </span>
              </div>
              <button
                type="button"
                disabled={isLoading}
                onClick={fetchRoute}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                title="Tải lại lộ trình từ Skysoft"
              >
                {isLoading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                <span>Tải lại</span>
              </button>
            </div>

            {/* Error Message */}
            {errorMessage && (
              <div className="p-3 m-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle size={15} className="text-amber-600 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">{errorMessage}</p>
                </div>
                {needsConfig && onOpenSkysoftConfig && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSkysoftConfig();
                    }}
                    className="w-full mt-1 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 shadow-2xs"
                  >
                    <Key size={13} />
                    <span>Cấu hình tài khoản Skysoft ngay</span>
                  </button>
                )}
              </div>
            )}

            {/* Points Table */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {isLoading ? (
                <div className="p-8 text-center text-slate-400 space-y-2">
                  <Loader2 size={24} className="animate-spin mx-auto text-[#33691E]" />
                  <p className="text-xs">Đang kết nối Skysoft và tải dữ liệu GPS...</p>
                </div>
              ) : points.length === 0 ? (
                <div className="p-6 text-center text-slate-400 text-xs space-y-1">
                  <p>Chưa có dữ liệu tọa độ GPS cho cuốc xe này.</p>
                  <p className="text-[11px] text-slate-500">
                    Bấm <strong>"Mở go.skysoft.vn"</strong> ở góc trên để tra cứu trực tiếp.
                  </p>
                </div>
              ) : (
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 bg-[#0288d1] text-white text-[11px] font-bold border-b border-sky-600 z-10 shadow-xs">
                    <tr>
                      <th className="py-2 px-2.5">Thời điểm</th>
                      <th className="py-2 px-2 text-right">VT</th>
                      <th className="py-2 px-2 text-right">Km</th>
                      <th className="py-2 px-2 text-center">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {points.map((pt, idx) => {
                      const isCurrent = playbackIndex === idx;
                      const isBeforeReg = isDangKySau && idxDangKy >= 0 && idx <= idxDangKy;
                      const isRegPoint = isDangKySau && idx === idxDangKy;

                      let dateStr = '';
                      let timeStr = pt.time || '';
                      if (pt.time && pt.time.includes('T')) {
                        const parts = pt.time.split('T');
                        const ymd = parts[0].split('-');
                        if (ymd.length === 3) dateStr = `${ymd[2]}/${ymd[1]}/${ymd[0]}`;
                        timeStr = parts[1].replace('+0700', '').trim();
                      } else if (pt.time && pt.time.includes(' ')) {
                        const parts = pt.time.split(' ');
                        dateStr = parts[0];
                        timeStr = parts[1];
                      }

                      return (
                        <tr
                          key={idx}
                          ref={(el) => {
                            tableRowsRef.current[idx] = el;
                          }}
                          onClick={() => {
                            setPlaybackIndex(idx);
                            setIsPlaying(false);
                          }}
                          className={`cursor-pointer transition-colors ${
                            isCurrent
                              ? 'bg-amber-100/90 font-bold text-slate-900 border-l-4 border-amber-600'
                              : isRegPoint
                              ? 'bg-amber-50/90 text-amber-950 font-bold border-l-4 border-amber-500'
                              : isBeforeReg
                              ? 'bg-orange-50/40 text-orange-950'
                              : idx % 2 === 0
                              ? 'bg-white hover:bg-slate-50'
                              : 'bg-slate-50/50 hover:bg-slate-100'
                          }`}
                        >
                          <td className="py-2 px-2.5">
                            <div className="font-mono text-[11px] leading-tight flex items-center gap-1">
                              <span>{timeStr}</span>
                              {isRegPoint && (
                                <span className="px-1 py-0.2 rounded bg-amber-500 text-white text-[9px] font-black">
                                  ĐK HĐ
                                </span>
                              )}
                            </div>
                            {dateStr && <div className="text-[10px] text-slate-400">{dateStr}</div>}
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-[11px]">
                            <span className={pt.speed > 0 ? 'text-emerald-700 font-bold' : 'text-slate-400'}>
                              {pt.speed}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-[11px] text-slate-600">
                            {pt.km.toFixed(1)}
                          </td>
                          <td className="py-2 px-2 text-center">
                            {pt.engineOn ? (
                              <span className="text-[10px] font-bold text-emerald-600">BẬT</span>
                            ) : (
                              <span className="text-[10px] text-slate-400">TẮT</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* RIGHT MAP & TIMELINE CONTROLS */}
          <div className="flex-1 flex flex-col relative min-h-0 bg-slate-100">
            {/* MAP CANVAS */}
            <div ref={mapContainerRef} className="flex-1 w-full h-full z-0" />

            {/* CHÚ THÍCH BẢN ĐỒ (TOP LEFT) */}
            <div className="absolute top-3 left-3 z-[400] bg-white/95 backdrop-blur-md rounded-xl shadow-md border border-slate-200 p-2.5 text-[11px] space-y-1.5">
              <div className="font-bold text-[10.5px] text-slate-500 uppercase tracking-wider">Lộ trình GPS</div>
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-emerald-500 border border-white inline-block"></span>
                <span>Điểm đón khách (A)</span>
              </div>
              {isDangKySau && (
                <div className="flex items-center gap-2">
                  <span
                    className={`w-3.5 h-1 rounded-sm inline-block ${
                      isGianLan7km ? 'bg-rose-600' : 'bg-amber-500'
                    }`}
                  ></span>
                  <span className="font-semibold text-slate-800">
                    Đoạn trước ĐK ({kmChayTruocDangKy} km)
                  </span>
                </div>
              )}
              {viewMode === 'ALL' && isDangKySau && (
                <div className="flex items-center gap-2">
                  <span className="w-3.5 h-1 bg-blue-600 rounded-sm inline-block"></span>
                  <span>Đoạn sau khi đăng ký HĐ</span>
                </div>
              )}
              {viewMode === 'ALL' && (
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full bg-rose-500 border border-white inline-block"></span>
                  <span>Điểm trả khách (B)</span>
                </div>
              )}
            </div>

            {/* PLAYBACK PLAYER CONTROLS (BOTTOM) */}
            <div className="p-3 bg-white/95 backdrop-blur-md border-t border-slate-200 shrink-0 z-10 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-md">
              <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-start">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (playbackIndex >= points.length - 1) {
                        setPlaybackIndex(0);
                      }
                      setIsPlaying(!isPlaying);
                    }}
                    disabled={points.length === 0}
                    className="w-9 h-9 rounded-xl bg-[#33691E] hover:bg-[#2E7D32] text-white flex items-center justify-center transition cursor-pointer shadow-sm disabled:opacity-50"
                    title={isPlaying ? 'Tạm dừng' : 'Chạy lại lộ trình'}
                  >
                    {isPlaying ? <Pause size={16} /> : <Play size={16} className="ml-0.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPlaybackIndex(0);
                      setIsPlaying(false);
                    }}
                    disabled={points.length === 0}
                    className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center transition cursor-pointer disabled:opacity-50"
                    title="Về điểm xuất phát"
                  >
                    <RotateCcw size={15} />
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-500">Tốc độ:</span>
                  <select
                    value={playbackSpeed}
                    onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
                    className="text-xs bg-slate-100 border border-slate-200 rounded-lg px-2 py-1 font-bold text-slate-700 cursor-pointer"
                  >
                    <option value={1}>1x</option>
                    <option value={2}>2x</option>
                    <option value={3}>3x</option>
                    <option value={5}>5x</option>
                    <option value={10}>10x</option>
                  </select>
                </div>

                <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoFollow}
                    onChange={(e) => setAutoFollow(e.target.checked)}
                    className="rounded border-slate-300 text-[#33691E] focus:ring-[#33691E]"
                  />
                  <span>Cuộn theo xe</span>
                </label>
              </div>

              {/* TIMELINE SLIDER */}
              <div className="flex-1 w-full max-w-xl flex items-center gap-3">
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, points.length - 1)}
                  value={playbackIndex}
                  onChange={(e) => {
                    setPlaybackIndex(Number(e.target.value));
                    setIsPlaying(false);
                  }}
                  disabled={points.length === 0}
                  className="flex-1 h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-[#33691E]"
                />
                <span className="text-xs font-mono font-bold text-slate-600 whitespace-nowrap min-w-[70px] text-right">
                  {points.length > 0 ? `${playbackIndex + 1}/${points.length}` : '0/0'}
                </span>
              </div>

              {/* CURRENT STATS */}
              {currentPoint && (
                <div className="hidden lg:flex items-center gap-3 bg-slate-100 px-3 py-1.5 rounded-xl border border-slate-200 text-xs">
                  <div className="flex items-center gap-1 text-slate-700">
                    <Clock size={12} className="text-amber-600" />
                    <span className="font-mono font-bold">{currentPoint.time?.split(' ')[1] || '---'}</span>
                  </div>
                  <div className="flex items-center gap-1 text-slate-700">
                    <Gauge size={12} className="text-emerald-600" />
                    <span className="font-mono font-bold">{currentPoint.speed} km/h</span>
                  </div>
                  <div className="flex items-center gap-1 text-slate-700">
                    <Navigation size={12} className="text-blue-600" />
                    <span className="font-mono font-bold">{currentPoint.km.toFixed(1)} km</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* FOOTER */}
        <div className="px-6 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500 shrink-0">
          <div className="flex items-center gap-2">
            <span>
              Hệ thống: <b>Skysoft GPS (go.skysoft.vn)</b>
            </span>
            <span className="text-slate-300">|</span>
            <span>
              Tài khoản: <b>{skysoftUser}</b>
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
