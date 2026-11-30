'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Sidebar from '@/components/Sidebar';
import Header from '@/components/Header';
import NhatKyTable, { formatDateTimeVN } from '@/components/NhatKyTable';
import NhatKyDetailModal from '@/components/NhatKyDetailModal';
import QuanLyTaiKhoan from '@/components/QuanLyTaiKhoan';
import QuanLyCongTy from '@/components/QuanLyCongTy';
import QuanLyNganHang from '@/components/QuanLyNganHang';
import ViewChecker from '@/components/ViewChecker';
import GiamSatGpsSkysoft from '@/components/GiamSatGpsSkysoft';
import XeKhongCheckerModal from '@/components/XeKhongCheckerModal';
import TaiXeBaiXeModal from '@/components/TaiXeBaiXeModal';
import PhieuCheckerModule from '@/components/PhieuCheckerModule';
import SoTayCheckerModule from '@/components/SoTayCheckerModule';
import QuanLyCongNoTraSau from '@/components/QuanLyCongNoTraSau';
import LoginPage from '@/components/LoginPage';
import {
  NhatKyCaXeRecord,
  NhatKyQueryParams,
  NhatKyResponse,
  ServerHealthStatus,
} from '@/types/nhatky';
import { TaiKhoanRecord } from '@/types/quanly';
import { Loader2 } from 'lucide-react';
import * as XLSX from 'xlsx';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';

export default function DashboardPage() {
  const { showAlert, showToast } = useConfirm();
  const [currentUser, setCurrentUser] = useState<TaiKhoanRecord | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);

  const [activeTab, setActiveTab] = useState('nhat-ky-ca-xe');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  // Server health state
  const [serverStatus, setServerStatus] = useState<ServerHealthStatus | null>(null);
  const [isLoadingHealth, setIsLoadingHealth] = useState(true);

  // Data state
  const [records, setRecords] = useState<NhatKyCaXeRecord[]>([]);
  const [totalRecords, setTotalRecords] = useState(0);
  const [dropdownOptions, setDropdownOptions] = useState({
    khuVucs: [] as string[],
    loaiHinhs: [] as string[],
    lyDoXuongCas: [] as string[],
  });
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Query filter state
  const [filters, setFilters] = useState<NhatKyQueryParams>({
    page: 1,
    pageSize: 20,
    search: '',
    trangThai: 'ALL',
    khuVuc: 'ALL',
    loaiHinhHopTac: 'ALL',
    phanLoaiCa: 'ALL',
    lyDoXuongCa: 'ALL',
    tuNgayGio: undefined,
    denNgayGio: undefined,
    kieuDoiSoat: 'ALL',
    sortBy: 'id',
    sortOrder: 'DESC',
  });

  // Ca đối soát chung (05:00 dd/mm/yyyy - 05:00 dd/mm/yyyy T+1): Mặc định ngày hôm qua
  const [ngayDoiSoat, setNgayDoiSoat] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  });

  // Selected detail modal
  const [selectedRecord, setSelectedRecord] = useState<NhatKyCaXeRecord | null>(null);

  // 0. Check User Session
  useEffect(() => {
    const verifyAuth = async () => {
      try {
        const local = localStorage.getItem('appchecker_user');
        let localUser: any = null;
        if (local) {
          try {
            localUser = JSON.parse(local);
            setCurrentUser(localUser);
          } catch {}
        }

        const headers: Record<string, string> = {};
        if (localUser?.id) {
          headers['x-user-id'] = String(localUser.id);
        }

        const res = await fetch('/api/auth/me', { headers });
        const json = await res.json();
        if (json.authenticated && json.user) {
          setCurrentUser(json.user);
          localStorage.setItem('appchecker_user', JSON.stringify(json.user));
        } else {
          localStorage.removeItem('appchecker_user');
          setCurrentUser(null);
        }
      } catch (err) {
        console.error('Lỗi kiểm tra phiên đăng nhập:', err);
      } finally {
        setIsCheckingAuth(false);
      }
    };

    verifyAuth();
  }, []);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    localStorage.removeItem('appchecker_user');
    setCurrentUser(null);
  };

  // 1. Check Server Health
  const checkHealth = useCallback(async () => {
    setIsLoadingHealth(true);
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      setServerStatus(data);
    } catch (err: any) {
      setServerStatus({
        online: false,
        server: '100.92.125.84',
        database: 'checker-namthang',
        latencyMs: 0,
        timestamp: new Date().toISOString(),
        error: 'Lỗi mạng khi kết nối tới API kiểm tra trạng thái máy chủ',
      });
    } finally {
      setIsLoadingHealth(false);
    }
  }, []);

  // 2. Fetch Nhat Ky Ca Xe Data
  const fetchData = useCallback(async (currentFilters: NhatKyQueryParams) => {
    setIsLoadingData(true);
    setErrorMessage(null);
    try {
      const params = new URLSearchParams();
      if (currentFilters.page) params.set('page', currentFilters.page.toString());
      if (currentFilters.pageSize) params.set('pageSize', currentFilters.pageSize.toString());
      if (currentFilters.search) params.set('search', currentFilters.search);
      if (currentFilters.trangThai && currentFilters.trangThai !== 'ALL')
        params.set('trangThai', currentFilters.trangThai);
      if (currentFilters.khuVuc && currentFilters.khuVuc !== 'ALL')
        params.set('khuVuc', currentFilters.khuVuc);
      if (currentFilters.loaiHinhHopTac && currentFilters.loaiHinhHopTac !== 'ALL')
        params.set('loaiHinh', currentFilters.loaiHinhHopTac);
      if (currentFilters.phanLoaiCa && currentFilters.phanLoaiCa !== 'ALL')
        params.set('phanLoaiCa', currentFilters.phanLoaiCa);
      if (currentFilters.lyDoXuongCa && currentFilters.lyDoXuongCa !== 'ALL')
        params.set('lyDoXuongCa', currentFilters.lyDoXuongCa);
      if (currentFilters.tuNgayGio) params.set('tuNgayGio', currentFilters.tuNgayGio);
      if (currentFilters.denNgayGio) params.set('denNgayGio', currentFilters.denNgayGio);
      if (currentFilters.kieuDoiSoat) params.set('kieuDoiSoat', currentFilters.kieuDoiSoat);
      if (currentFilters.sortBy) params.set('sortBy', currentFilters.sortBy);
      if (currentFilters.sortOrder) params.set('sortOrder', currentFilters.sortOrder);

      const res = await fetch(`/api/nhat-ky-ca-xe?${params.toString()}`);
      const json: NhatKyResponse = await res.json();

      if (json.success) {
        setRecords(json.data);
        setTotalRecords(json.total);
        if (json.summary) {
          setDropdownOptions({
            khuVucs: json.summary.khuVucs || [],
            loaiHinhs: json.summary.loaiHinhs || [],
            lyDoXuongCas: json.summary.lyDoXuongCas || [],
          });
        }
      } else {
        setErrorMessage(json.error || 'Lỗi khi tải dữ liệu ca xe');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Không thể kết nối đến máy chủ API');
    } finally {
      setIsLoadingData(false);
    }
  }, []);

  useEffect(() => {
    checkHealth();
  }, [checkHealth]);

  useEffect(() => {
    if (!currentUser) return;
    if (currentUser.vaiTro === 'NHAN_VIEN_QUAN_LY_THE') {
      if (activeTab !== 'cong-no-tra-sau' && activeTab !== 'quan-ly-tai-khoan') {
        setActiveTab('cong-no-tra-sau');
      }
    }
  }, [currentUser, activeTab]);

  useEffect(() => {
    if (!isCheckingAuth && currentUser && currentUser.vaiTro !== 'NHAN_VIEN_QUAN_LY_THE') {
      fetchData(filters);
    }
  }, [filters, fetchData, isCheckingAuth, currentUser]);

  const handleFilterChange = (newFilters: Partial<NhatKyQueryParams>) => {
    setFilters((prev) => ({ ...prev, ...newFilters }));
  };

  const handleResetFilters = () => {
    setFilters({
      page: 1,
      pageSize: 20,
      search: '',
      trangThai: 'ALL',
      khuVuc: 'ALL',
      loaiHinhHopTac: 'ALL',
      phanLoaiCa: 'ALL',
      lyDoXuongCa: 'ALL',
      tuNgayGio: undefined,
      denNgayGio: undefined,
      kieuDoiSoat: 'ALL',
      sortBy: 'id',
      sortOrder: 'DESC',
    });
  };

  // Export Excel (.xlsx) - Xuất TOÀN BỘ dữ liệu theo bộ lọc
  const handleExportCsv = async () => {
    if (totalRecords === 0 && records.length === 0) {
      await showAlert({
        title: 'Chưa có dữ liệu xuất Excel',
        message: 'Danh sách hiện tại đang trống. Vui lòng điều chỉnh bộ lọc trước khi xuất file.',
        variant: 'warning',
      });
      return;
    }

    try {
      const params = new URLSearchParams();
      params.set('page', '1');
      params.set('pageSize', 'all');
      if (filters.search) params.set('search', filters.search);
      if (filters.trangThai && filters.trangThai !== 'ALL')
        params.set('trangThai', filters.trangThai);
      if (filters.khuVuc && filters.khuVuc !== 'ALL')
        params.set('khuVuc', filters.khuVuc);
      if (filters.loaiHinhHopTac && filters.loaiHinhHopTac !== 'ALL')
        params.set('loaiHinh', filters.loaiHinhHopTac);
      if (filters.phanLoaiCa && filters.phanLoaiCa !== 'ALL')
        params.set('phanLoaiCa', filters.phanLoaiCa);
      if (filters.lyDoXuongCa && filters.lyDoXuongCa !== 'ALL')
        params.set('lyDoXuongCa', filters.lyDoXuongCa);
      if (filters.tuNgayGio) params.set('tuNgayGio', filters.tuNgayGio);
      if (filters.denNgayGio) params.set('denNgayGio', filters.denNgayGio);
      if (filters.kieuDoiSoat) params.set('kieuDoiSoat', filters.kieuDoiSoat);
      if (filters.sortBy) params.set('sortBy', filters.sortBy);
      if (filters.sortOrder) params.set('sortOrder', filters.sortOrder);

      const res = await fetch(`/api/nhat-ky-ca-xe?${params.toString()}`);
      const json: NhatKyResponse = await res.json();
      const exportList: NhatKyCaXeRecord[] =
        json.success && json.data && json.data.length > 0 ? json.data : records;

      if (!exportList || exportList.length === 0) {
        await showAlert({
          title: 'Chưa có dữ liệu xuất Excel',
          message: 'Không tìm thấy bản ghi phù hợp với bộ lọc hiện tại.',
          variant: 'warning',
        });
        return;
      }

      const headers = [
        'Thời Gian Nhận Ca',
        'Thời Gian Trả Ca',
        'BKS',
        'Số Tài',
        'Số chỗ',
        'Mã Tài Xế',
        'Họ Tên Tài Xế',
        'Loại Hình Hợp Tác',
        'Hình Thức Kinh Doanh',
        'Hình Thức Lương',
        'Khu Vực',
        'Lý do xuống ca',
        'Trạng thái',
        'Vận Hành',
        'Số ĐT Tài Xế',
        'Số CCCD Tài Xế',
        'ODO Nhận',
        'ODO Trả',
        'Số KM Chạy',
        'Mã Ca (ID)',
        'Số Hợp Đồng',
        'Ghi Chú',
        'Ngày Tạo',
      ];

      const rows = exportList.map((r) => {
        const km =
          r.odoTraCa !== null &&
          r.odoTraCa !== undefined &&
          r.odoNhanCa !== null &&
          r.odoNhanCa !== undefined
            ? Number(r.odoTraCa) - Number(r.odoNhanCa)
            : '';

        const isLenCa =
          r.loaiHoatDong === 'LEN_CA' ||
          r.loaiHoatDong === 'Lên ca' ||
          r.phanLoaiCa === 'LEN_CA' ||
          (!r.loaiHoatDong && r.trangThaiCa === 'Lên ca');
        const trangThaiText = isLenCa ? 'Lên ca' : 'Xuống ca';
        const bks = r.bks || r.bienKiemSoat || '';

        return [
          formatDateTimeVN(r.thoiGianNhanCa),
          formatDateTimeVN(r.thoiGianTraCa),
          bks,
          r.soTai || '',
          r.soCho ?? '',
          r.maTaiXe || '',
          r.hoTenTaiXe || '',
          r.loaiHinhHopTac || '',
          r.hinhThucKinhDoanh || '',
          r.hinhThucLuong || '',
          r.khuVuc || '',
          r.lyDoXuongCa || '',
          trangThaiText,
          r.trangThaiCa === 'DANG_CHAY' ? 'Đang chạy' : 'Đã kết thúc',
          r.soDienThoaiTaiXe || '',
          r.soCccdTaiXe || '',
          r.odoNhanCa ?? '',
          r.odoTraCa ?? '',
          km,
          r.id,
          r.soHopDong || '',
          r.ghiChu || '',
          formatDateTimeVN(r.ngayTao),
        ];
      });

      const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      const colWidths = headers.map((h, i) => {
        let maxLen = h.length;
        for (const row of rows) {
          const val = row[i];
          if (val !== null && val !== undefined) {
            const strLen = String(val).length;
            if (strLen > maxLen) maxLen = strLen;
          }
        }
        return { wch: Math.min(50, Math.max(12, maxLen + 2)) };
      });
      ws['!cols'] = colWidths;

      // --- SHEET 2: TỔNG HỢP SỐ NGÀY THEO BỘ LỌC (Mỗi xe - mỗi ngày chỉ phân bổ cho 1 trạng thái chiếm thời lượng lớn nhất, không trùng ngày chuyển giao) ---
      const parseToLocalDate = (val?: string | Date | null): Date | null => {
        if (!val) return null;
        const formatted = formatDateTimeVN(val);
        if (!formatted || formatted === '—') return null;
        const m = formatted.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
        if (m) {
          return new Date(
            Number(m[3]),
            Number(m[2]) - 1,
            Number(m[1]),
            Number(m[4] || 0),
            Number(m[5] || 0),
            Number(m[6] || 0)
          );
        }
        const d = new Date(val);
        return isNaN(d.getTime()) ? null : d;
      };

      const toIsoDayKey = (dt: Date): string => {
        const y = dt.getFullYear();
        const m = String(dt.getMonth() + 1).padStart(2, '0');
        const d = String(dt.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
      };

      const filterStartDt = filters.tuNgayGio ? parseToLocalDate(filters.tuNgayGio) : null;
      const filterEndDt = filters.denNgayGio ? parseToLocalDate(filters.denNgayGio) : null;
      const nowDt = new Date();

      const filterStartDay = filterStartDt
        ? new Date(filterStartDt.getFullYear(), filterStartDt.getMonth(), filterStartDt.getDate())
        : null;
      let filterEndDay = filterEndDt
        ? new Date(filterEndDt.getFullYear(), filterEndDt.getMonth(), filterEndDt.getDate())
        : null;
      // Nếu mốc Đến kết thúc đúng <= 05:00:00 sáng ngày hôm sau (ví dụ lọc theo ca 01/11 05:00 -> 26/11 05:00 = 25 ngày ca),
      // thì 05:00 sáng ngày cuối chỉ là điểm đóng ca của ngày liền trước, không tính sang ngày mới.
      if (
        filterStartDay &&
        filterEndDay &&
        filterEndDt &&
        filterEndDay.getTime() > filterStartDay.getTime() &&
        (filterEndDt.getHours() < 5 ||
          (filterEndDt.getHours() === 5 && filterEndDt.getMinutes() === 0 && filterEndDt.getSeconds() === 0))
      ) {
        filterEndDay = new Date(filterEndDay.getFullYear(), filterEndDay.getMonth(), filterEndDay.getDate() - 1);
      }

      // Đồng bộ cặp BKS <-> Số Tài nếu có dòng khuyết 1 trong 2 trường trên cùng 1 xe
      const bksToSoTai = new Map<string, string>();
      const soTaiToBks = new Map<string, string>();
      for (const r of exportList) {
        const b = (r.bks || r.bienKiemSoat || '').trim();
        const s = (r.soTai || '').trim();
        if (b && s) {
          if (!bksToSoTai.has(b)) bksToSoTai.set(b, s);
          if (!soTaiToBks.has(s)) soTaiToBks.set(s, b);
        }
      }

      interface SummaryGroup {
        bks: string;
        soTai: string;
        trangThai: string;
        lyDoXuongCa: string;
        khuVuc: string;
        daysSet: Set<string>;
        touchedDaysSet: Set<string>;
        recordCount: number;
        earliestStartStr: string;
        earliestStartMs: number;
        latestEndStr: string;
        latestEndMs: number;
        hasOngoing: boolean;
      }

      interface DayClaimInfo {
        durationMs: number;
        latestStartMs: number;
      }

      const summaryMap = new Map<string, SummaryGroup>();
      const entityDayClaims = new Map<string, Map<string, Map<string, DayClaimInfo>>>();

      for (const r of exportList) {
        let bks = (r.bks || r.bienKiemSoat || '').trim();
        let soTai = (r.soTai || '').trim();
        if (bks && !soTai && bksToSoTai.has(bks)) soTai = bksToSoTai.get(bks)!;
        if (soTai && !bks && soTaiToBks.has(soTai)) bks = soTaiToBks.get(soTai)!;

        const maTaiXe = (r.maTaiXe || '').trim();
        const isLenCa =
          r.loaiHoatDong === 'LEN_CA' ||
          r.loaiHoatDong === 'Lên ca' ||
          r.phanLoaiCa === 'LEN_CA' ||
          (!r.loaiHoatDong && r.trangThaiCa === 'Lên ca');
        const trangThaiText = isLenCa ? 'Lên ca' : 'Xuống ca';
        const lyDo = (r.lyDoXuongCa || '').trim();
        const khuVuc = (r.khuVuc || '').trim();

        const rawStart = parseToLocalDate(r.thoiGianNhanCa);
        const isOngoing = !r.thoiGianTraCa;
        const rawEnd = isOngoing
          ? filterEndDt && filterEndDt < nowDt
            ? filterEndDt
            : nowDt
          : parseToLocalDate(r.thoiGianTraCa);

        if (!rawStart || !rawEnd || rawEnd.getTime() < rawStart.getTime()) {
          continue;
        }

        // Quy tắc ca kinh doanh 05:00 sáng: nếu ca bắt đầu từ ngày trước và kết thúc lúc <= 05:00:00 sáng hôm sau,
        // phần 00:00 -> 05:00 sáng đó thuộc ca ngày hôm trước (tránh tính dư 1 ngày đầu tháng như ca 31/10 -> 01/11 05:00).
        const rawStartDay = new Date(rawStart.getFullYear(), rawStart.getMonth(), rawStart.getDate());
        const rawEndDay = new Date(rawEnd.getFullYear(), rawEnd.getMonth(), rawEnd.getDate());
        let adjustedRawEnd = rawEnd;
        if (
          !isOngoing &&
          rawEndDay.getTime() > rawStartDay.getTime() &&
          (rawEnd.getHours() < 5 ||
            (rawEnd.getHours() === 5 && rawEnd.getMinutes() === 0 && rawEnd.getSeconds() === 0))
        ) {
          adjustedRawEnd = new Date(
            rawEndDay.getFullYear(),
            rawEndDay.getMonth(),
            rawEndDay.getDate() - 1,
            23,
            59,
            59,
            999
          );
        }

        const effStart = filterStartDt && rawStart < filterStartDt ? filterStartDt : rawStart;
        const effEnd = filterEndDt && adjustedRawEnd > filterEndDt ? filterEndDt : adjustedRawEnd;

        // Nếu sau khi cắt mốc 05:00 đầu ca, bản ghi nằm hoàn toàn trước khoảng lọc (VD ca tháng trước trả đúng 05:00 ngày 01) -> bỏ qua ở bảng tổng hợp ngày
        if (effEnd.getTime() < effStart.getTime()) {
          continue;
        }

        const entityKey = soTai || bks ? `VEH:${soTai}||${bks}` : `DRV:${maTaiXe || r.hoTenTaiXe || r.id}`;
        const groupKey =
          soTai || bks
            ? `${bks}||${soTai}||${trangThaiText}||${lyDo}`
            : `DRV:${maTaiXe || r.hoTenTaiXe || r.id}||${trangThaiText}||${lyDo}`;

        let grp = summaryMap.get(groupKey);
        if (!grp) {
          grp = {
            bks: bks || (maTaiXe ? `(TX: ${maTaiXe})` : ''),
            soTai,
            trangThai: trangThaiText,
            lyDoXuongCa: lyDo,
            khuVuc,
            daysSet: new Set<string>(),
            touchedDaysSet: new Set<string>(),
            recordCount: 0,
            earliestStartStr: formatDateTimeVN(r.thoiGianNhanCa),
            earliestStartMs: Number.MAX_SAFE_INTEGER,
            latestEndStr: r.thoiGianTraCa ? formatDateTimeVN(r.thoiGianTraCa) : '—',
            latestEndMs: 0,
            hasOngoing: false,
          };
          summaryMap.set(groupKey, grp);
        }
        grp.recordCount += 1;
        if (!grp.khuVuc && khuVuc) grp.khuVuc = khuVuc;

        if (rawStart.getTime() < grp.earliestStartMs) {
          grp.earliestStartMs = rawStart.getTime();
          grp.earliestStartStr = formatDateTimeVN(r.thoiGianNhanCa);
        }
        if (isOngoing) {
          grp.hasOngoing = true;
          grp.latestEndStr = '—';
        } else if (!grp.hasOngoing && rawEnd.getTime() > grp.latestEndMs) {
          grp.latestEndMs = rawEnd.getTime();
          grp.latestEndStr = formatDateTimeVN(r.thoiGianTraCa);
        }

        let startDay = new Date(effStart.getFullYear(), effStart.getMonth(), effStart.getDate());
        let endDay = new Date(effEnd.getFullYear(), effEnd.getMonth(), effEnd.getDate());
        if (filterStartDay && startDay < filterStartDay) startDay = new Date(filterStartDay.getTime());
        if (filterEndDay && endDay > filterEndDay) endDay = new Date(filterEndDay.getTime());

        let dayMap = entityDayClaims.get(entityKey);
        if (!dayMap) {
          dayMap = new Map();
          entityDayClaims.set(entityKey, dayMap);
        }

        const cmpStart = filterStartDt && rawStart < filterStartDt ? filterStartDt : rawStart;
        const cmpEnd = filterEndDt && rawEnd > filterEndDt ? filterEndDt : rawEnd;

        const cur = new Date(startDay.getTime());
        let safety = 0;
        while (cur.getTime() <= endDay.getTime() && safety < 400) {
          const y = cur.getFullYear();
          const m = cur.getMonth();
          const d = cur.getDate();
          const iso = toIsoDayKey(cur);
          grp.touchedDaysSet.add(iso);

          // Tính thời lượng thực tế trong khung ca kinh doanh [05:00 ngày D -> 05:00 ngày D+1]
          const shiftWinStart = new Date(y, m, d, 5, 0, 0, 0).getTime();
          const shiftWinEnd = new Date(y, m, d + 1, 5, 0, 0, 0).getTime();
          const ovShift = Math.min(cmpEnd.getTime(), shiftWinEnd) - Math.max(cmpStart.getTime(), shiftWinStart);

          let durationMs = Math.max(0, ovShift);
          if (durationMs === 0) {
            // Dự phòng trường hợp phát sinh ngắn hoàn toàn trong khoảng 00:00 -> 05:00 sáng của ngày D
            const calStart = new Date(y, m, d, 0, 0, 0, 0).getTime();
            const calEnd = new Date(y, m, d, 23, 59, 59, 999).getTime();
            durationMs = Math.max(1, Math.min(effEnd.getTime(), calEnd) - Math.max(effStart.getTime(), calStart));
          }

          let claimsForDay = dayMap.get(iso);
          if (!claimsForDay) {
            claimsForDay = new Map();
            dayMap.set(iso, claimsForDay);
          }
          const prev = claimsForDay.get(groupKey);
          if (!prev) {
            claimsForDay.set(groupKey, { durationMs, latestStartMs: rawStart.getTime() });
          } else {
            prev.durationMs += durationMs;
            if (rawStart.getTime() > prev.latestStartMs) {
              prev.latestStartMs = rawStart.getTime();
            }
          }

          cur.setDate(cur.getDate() + 1);
          safety++;
        }
      }

      // Phân bổ mỗi ngày của từng xe cho duy nhất 1 nhóm trạng thái chiếm thời lượng lớn nhất trong ngày đó
      for (const [, dayMap] of entityDayClaims.entries()) {
        for (const [iso, claimsForDay] of dayMap.entries()) {
          let winnerGroupKey: string | null = null;
          let bestClaim: DayClaimInfo | null = null;
          for (const [gk, claim] of claimsForDay.entries()) {
            if (
              !bestClaim ||
              claim.durationMs > bestClaim.durationMs ||
              (claim.durationMs === bestClaim.durationMs && claim.latestStartMs > bestClaim.latestStartMs)
            ) {
              bestClaim = claim;
              winnerGroupKey = gk;
            }
          }
          if (winnerGroupKey) {
            summaryMap.get(winnerGroupKey)?.daysSet.add(iso);
          }
        }
      }

      const summaryHeaders = [
        'BKS',
        'Số Tài',
        'Trạng Thái',
        'Lý do xuống ca',
        'Tổng số ngày',
        'Khu Vực',
        'Thời Gian Nhận Ca',
        'Thời Gian Trả Ca',
        'Số Lần Phát Sinh',
        'Các Ngày Trong Bộ Lọc',
      ];

      const summaryList = Array.from(summaryMap.values()).sort((a, b) => {
        const diffDays = b.daysSet.size - a.daysSet.size;
        if (diffDays !== 0) return diffDays;
        return (a.soTai || a.bks).localeCompare(b.soTai || b.bks, 'vi');
      });

      const formatShortDayList = (days: Set<string>) =>
        Array.from(days)
          .sort()
          .map((iso) => {
            const parts = iso.split('-');
            return `${parts[2]}/${parts[1]}`;
          })
          .join(', ');

      const summaryRows = summaryList.map((g) => {
        const assignedDaysCount = g.daysSet.size;
        const sortedDays =
          assignedDaysCount > 0
            ? formatShortDayList(g.daysSet)
            : g.touchedDaysSet.size > 0
            ? `(Ngắn hạn trong ngày ${formatShortDayList(g.touchedDaysSet)} - đã tính vào trạng thái chính)`
            : '';

        return [
          g.bks,
          g.soTai,
          g.trangThai,
          g.lyDoXuongCa,
          assignedDaysCount,
          g.khuVuc,
          g.earliestStartStr,
          g.hasOngoing ? '—' : g.latestEndStr,
          g.recordCount,
          sortedDays,
        ];
      });

      const wsSummary = XLSX.utils.aoa_to_sheet([summaryHeaders, ...summaryRows]);
      wsSummary['!cols'] = summaryHeaders.map((h, i) => {
        let maxLen = h.length;
        for (const row of summaryRows) {
          const val = row[i];
          if (val !== null && val !== undefined) {
            const strLen = String(val).length;
            if (strLen > maxLen) maxLen = strLen;
          }
        }
        return { wch: Math.min(55, Math.max(14, maxLen + 3)) };
      });

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'NhatKyCaXe');
      XLSX.utils.book_append_sheet(wb, wsSummary, 'TongHopSoNgay');
      XLSX.writeFile(wb, `DoiSoat_NhatKyCaXe_${new Date().toISOString().slice(0, 10)}.xlsx`);
      showToast({
        title: 'Xuất file Excel thành công',
        message: `Đã kết xuất ${exportList.length.toLocaleString('vi-VN')} bản ghi nhật ký và ${summaryRows.length.toLocaleString('vi-VN')} dòng tổng hợp số ngày.`,
        variant: 'success',
      });
    } catch (err: any) {
      console.error('Lỗi khi xuất file Excel:', err);
      await showAlert({
        title: 'Lỗi xuất file Excel',
        message: 'Có lỗi xảy ra khi tạo tệp Excel: ' + (err?.message || 'Không xác định'),
        variant: 'danger',
      });
    }
  };

  // Compute dynamic page title (100% Vietnamese per Rule #8)
  const getPageTitle = () => {
    switch (activeTab) {
      case 'view-checker':
        return 'Đối Soát Dữ Liệu Checker (6 Kênh Dữ Liệu)';
      case 'phieu-checker':
        return 'Phiếu Checker (Ca Xe, Hợp Đồng & Cuốc Xe)';
      case 'so-tay-checker':
        return 'Sổ Tay Công Việc Checker';
      case 'cong-no-tra-sau':
        return 'Quản Lý Công Nợ Taxi Trả Sau (Mã QR & Thẻ Giấy)';
      case 'dong-ho-gps':
        return 'Đồng Hồ GPS & Giám Sát Xe (Skysoft Trực Tuyến)';
      case 'quan-ly-tai-khoan':
        return 'Quản Lý Tài Khoản & Phân Quyền Theo Công Ty';
      case 'quan-ly-cong-ty':
        return 'Quản Lý Danh Mục Công Ty & Bãi Xe';
      case 'quan-ly-ngan-hang':
        return 'Quản Lý Tài Khoản Ngân Hàng & Cấu Hình VietQR (Bảng Banks)';
      case 'xe-khong-checker':
        return 'Khai Báo Xe Không Checker (Mục 44)';
      case 'tai-xe-bai-xe':
        return 'Khai Báo Đội Xe Của Tài Xế (Mục 34)';
      case 'doi-soat-gio':
        return 'Đối Soát Nhận / Trả Ca Xe';
      case 'phan-tich-ca':
        return 'Thống Kê & Phân Tích Ca Xe';
      default:
        return 'Đối Soát Nhật Ký Ca Xe';
    }
  };

  // 1. Loading state during auth check
  if (isCheckingAuth) {
    return (
      <div className="h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-4 select-none">
        <div className="flex flex-col items-center space-y-3 p-8 rounded-xl bg-white border border-[#E2E8F0] shadow-2xs text-center max-w-xs">
          <BrandLogo appName="Đối Soát & Quản Lý Ca Xe" size="lg" />
          <div className="text-xs text-[#64748B] mt-1">Đang khởi tạo phiên làm việc...</div>
          <Loader2 size={18} className="animate-spin text-[#2E7D32]" />
        </div>
      </div>
    );
  }

  // 2. Unauthenticated state -> Show Login Interface
  if (!currentUser) {
    return <LoginPage onLoginSuccess={(user) => setCurrentUser(user)} />;
  }

  // 3. Authenticated state -> Main Dashboard (Full-Width Operate Canvas #F8FAFC)
  return (
    <div className="h-screen bg-[#F8FAFC] flex flex-col font-sans overflow-hidden">
      <Header
        onToggleMobileMenu={() => setIsMobileMenuOpen(true)}
        pageTitle={getPageTitle()}
        serverStatus={serverStatus}
        isLoadingHealth={isLoadingHealth}
        onRefreshData={() => {
          checkHealth();
          if (activeTab === 'nhat-ky-ca-xe') {
            fetchData(filters);
          }
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('appchecker:force-refresh'));
          }
        }}
        isRefreshingData={isLoadingData}
        onExportCsv={activeTab === 'nhat-ky-ca-xe' ? handleExportCsv : undefined}
        totalRecords={activeTab === 'nhat-ky-ca-xe' ? totalRecords : undefined}
        currentUser={currentUser}
        onLogout={handleLogout}
        ngayDoiSoat={ngayDoiSoat}
        onNgayDoiSoatChange={setNgayDoiSoat}
        showCaKinhDoanh={activeTab === 'view-checker' || activeTab === 'nhat-ky-ca-xe'}
      />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          isOpenMobile={isMobileMenuOpen}
          onCloseMobile={() => setIsMobileMenuOpen(false)}
          isCollapsed={isSidebarCollapsed}
          onToggleCollapse={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
          currentUser={currentUser}
          onLogout={handleLogout}
        />

        {/* Main Operate Canvas - Full width */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 w-full px-3 sm:px-4 lg:px-5 py-2.5 overflow-hidden space-y-2">
          {serverStatus && !serverStatus.online && (
            <AlertBanner
              variant="danger"
              title="Mất kết nối máy chủ SQL Server (100.92.125.84:1433)"
              action={
                <Button variant="danger-solid" size="sm" onClick={checkHealth}>
                  Thử lại
                </Button>
              }
            >
              {serverStatus.error}
            </AlertBanner>
          )}

          {errorMessage && activeTab === 'nhat-ky-ca-xe' && (
            <AlertBanner
              variant="warning"
              title="Cảnh báo tải dữ liệu"
              action={
                <Button variant="secondary" size="sm" onClick={() => fetchData(filters)}>
                  Tải lại
                </Button>
              }
            >
              {errorMessage}
            </AlertBanner>
          )}

          {activeTab === 'dong-ho-gps' ? (
            <GiamSatGpsSkysoft currentUser={currentUser} caDoiSoatProp={ngayDoiSoat} />
          ) : activeTab === 'quan-ly-tai-khoan' ? (
            <QuanLyTaiKhoan currentUser={currentUser} />
          ) : activeTab === 'quan-ly-cong-ty' ? (
            <QuanLyCongTy />
          ) : activeTab === 'quan-ly-ngan-hang' ? (
            <QuanLyNganHang currentUser={currentUser} />
          ) : activeTab === 'xe-khong-checker' ? (
            <XeKhongCheckerModal
              isInline={true}
              currentUser={currentUser}
              khuVucs={dropdownOptions.khuVucs}
            />
          ) : activeTab === 'tai-xe-bai-xe' ? (
            <TaiXeBaiXeModal
              isInline={true}
              currentUser={currentUser}
              khuVucs={dropdownOptions.khuVucs}
            />
          ) : activeTab === 'phieu-checker' ? (
            <PhieuCheckerModule
              currentUser={currentUser}
              ngayDoiSoatProp={ngayDoiSoat}
            />
          ) : activeTab === 'so-tay-checker' ? (
            <SoTayCheckerModule
              currentUser={currentUser}
              ngayDoiSoatProp={ngayDoiSoat}
            />
          ) : activeTab === 'cong-no-tra-sau' ? (
            <QuanLyCongNoTraSau
              currentUser={currentUser}
              ngayDoiSoatProp={ngayDoiSoat}
            />
          ) : activeTab === 'view-checker' ? (
            <ViewChecker
              currentUser={currentUser}
              ngayDoiSoatProp={ngayDoiSoat}
              onNgayDoiSoatChangeProp={setNgayDoiSoat}
              onOpenSoTayChecker={() => setActiveTab('so-tay-checker')}
            />
          ) : (
            <NhatKyTable
              data={records}
              total={totalRecords}
              page={filters.page || 1}
              pageSize={filters.pageSize || 20}
              totalPages={Math.ceil(totalRecords / (filters.pageSize || 20))}
              isLoading={isLoadingData}
              khuVucs={dropdownOptions.khuVucs}
              loaiHinhs={dropdownOptions.loaiHinhs}
              lyDoXuongCas={dropdownOptions.lyDoXuongCas}
              filters={filters}
              onFilterChange={handleFilterChange}
              onResetFilters={handleResetFilters}
              onViewDetail={(record) => setSelectedRecord(record)}
              onExportCsv={handleExportCsv}
            />
          )}
        </main>
      </div>

      {/* Detail Modal */}
      <NhatKyDetailModal
        record={selectedRecord}
        onClose={() => setSelectedRecord(null)}
      />
    </div>
  );
}
