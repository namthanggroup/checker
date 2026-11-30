'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { normalizeDriverCode, normalizeDriverDisplayText } from '@/lib/driverCodeNormalizer';
import {
  getAllowedKhuVucsByCongTyId,
  getCompanyNameById,
  isKhuVucAllowedForCompany,
  resolveCompanyIdFromUser,
} from '@/lib/companyScope';
import {
  ClipboardList,
  Calendar,
  Search,
  RefreshCw,
  Download,
  Filter,
  Car,
  FileText,
  Navigation,
  DollarSign,
  Clock,
  Layers,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Loader2,
  ExternalLink,
  Tag,
  Building2,
  MapPin,
  Eye,
  X,
  FileSpreadsheet,
  Award,
  Lock,
  UploadCloud,
  ArrowLeftRight,
  Plus,
  Pencil,
  Trash2,
  ClipboardPaste,
  Check,
} from 'lucide-react';
import { TaiKhoanRecord } from '@/types/quanly';
import { formatDateTimeVN, formatDateTimeWithSecondsVN, formatDateOnlyVN } from '@/lib/dateTimeUtils';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { removeVietnameseTones } from '@/components/ui/SearchableSelect';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import * as XLSX from 'xlsx';

interface PhieuCheckerProps {
  currentUser?: TaiKhoanRecord | null;
  ngayDoiSoatProp?: string;
}

type PhieuTab = 'shiftworks' | 'contracts' | 'trips' | 'chuyen-khoan-du-thieu';

// Tách nhanh chuỗi dán gộp "HUỲNH VĂN HIẾU - RG3410 (-10.000)" hoặc "HUỲNH VĂN HIẾU - RG3410 -10.000"
function tryParseCombinedDriverAmount(input: string): { driver: string; amount: number; note?: string } | null {
  const s = String(input || '').trim();
  if (!s) return null;
  const parseAmt = (rawAmt: string): number | null => {
    const unwrapped = rawAmt.trim().replace(/^\((.*)\)$/, '$1').trim();
    const isNeg = /^[\-–—]/.test(unwrapped);
    const digits = unwrapped.replace(/[^\d]/g, '');
    if (!digits) return null;
    const n = Number(digits);
    if (!Number.isFinite(n) || n === 0) return null;
    return isNeg ? -n : n;
  };
  const paren = s.match(/^(.*?)\s*\(\s*([+\-–—]?\s*\d[\d.,]*)\s*(?:đ|₫|vnd|vnđ)?\s*\)\s*(.*)$/i);
  if (paren && paren[1].trim()) {
    const amt = parseAmt(paren[2]);
    if (amt !== null) {
      return { driver: paren[1].trim(), amount: amt, note: paren[3]?.trim() || undefined };
    }
  }
  const trailing = s.match(/^(.*?)\s+([+\-–—]\s*\d[\d.,]*)\s*(?:đ|₫|vnd|vnđ)?$/i);
  if (trailing && trailing[1].trim()) {
    const amt = parseAmt(trailing[2]);
    if (amt !== null) {
      return { driver: trailing[1].trim(), amount: amt };
    }
  }
  return null;
}

export default function PhieuCheckerModule({
  currentUser,
  ngayDoiSoatProp,
}: PhieuCheckerProps) {
  // Tab State
  const [activeTab, setActiveTab] = useState<PhieuTab>('shiftworks');

  // Business Shift Date is strictly locked to Đối soát Checker (ngayDoiSoatProp), default yesterday
  const caDoiSoat = useMemo(() => {
    if (ngayDoiSoatProp) return ngayDoiSoatProp;
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }, [ngayDoiSoatProp]);
  const isAdminUser = currentUser?.vaiTro === 'ADMIN';
  const userCongTyId = useMemo(() => resolveCompanyIdFromUser(currentUser), [currentUser]);
  const userCompanyName = useMemo(
    () => getCompanyNameById(userCongTyId, currentUser?.tenCongTy) || 'Công ty được phân quyền',
    [userCongTyId, currentUser?.tenCongTy]
  );
  const userAllowedKhuVucs = useMemo(() => {
    if (isAdminUser) return null;
    if (Array.isArray(currentUser?.allowedKhuVucs) && currentUser.allowedKhuVucs.length > 0) {
      return currentUser.allowedKhuVucs;
    }
    return getAllowedKhuVucsByCongTyId(userCongTyId);
  }, [isAdminUser, currentUser?.allowedKhuVucs, userCongTyId]);

  const [khuVuc, setKhuVuc] = useState<string>('ALL');

  // Khóa chặt bộ lọc khu vực trong phạm vi công ty đối với tài khoản không phải ADMIN
  useEffect(() => {
    if (!isAdminUser && khuVuc !== 'ALL' && !isKhuVucAllowedForCompany(khuVuc, userCongTyId, userAllowedKhuVucs)) {
      setKhuVuc('ALL');
    }
  }, [isAdminUser, khuVuc, userCongTyId, userAllowedKhuVucs]);
  const [search, setSearch] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);

  // Data & Status State
  const [data, setData] = useState<any[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [stats, setStats] = useState<any>({});
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Chuyển khoản dư - thiếu State
  const [ckDrivers, setCkDrivers] = useState<any[]>([]);
  const [ckCountBadge, setCkCountBadge] = useState<number>(0);
  const [editingCkId, setEditingCkId] = useState<number | null>(null);
  const [ckDriverInput, setCkDriverInput] = useState<string>('');
  const [ckSoHieuXe, setCkSoHieuXe] = useState<string>('');
  const [ckSoTien, setCkSoTien] = useState<number>(0);
  const [ckGhiChu, setCkGhiChu] = useState<string>('');
  const [isSavingCk, setIsSavingCk] = useState<boolean>(false);
  const [isDriverDropdownOpen, setIsDriverDropdownOpen] = useState<boolean>(false);
  const [isBulkCkModalOpen, setIsBulkCkModalOpen] = useState<boolean>(false);
  const [bulkCkText, setBulkCkText] = useState<string>('');
  const [isSavingBulkCk, setIsSavingBulkCk] = useState<boolean>(false);

  // Selected row for detail modal
  const [selectedRow, setSelectedRow] = useState<any | null>(null);
  const [isExportingAll, setIsExportingAll] = useState<boolean>(false);
  const [isExportingSheet, setIsExportingSheet] = useState<boolean>(false);
  const [isImportingChecker, setIsImportingChecker] = useState<boolean>(false);
  const [isImportingCheckerV2, setIsImportingCheckerV2] = useState<boolean>(false);
  const [isDeletingCheckerV2, setIsDeletingCheckerV2] = useState<boolean>(false);

  // Popup hiển thị trạng thái đang xử lý Nhập Phiếu Checker & đếm số giây theo thời gian thực
  const [syncProgressModal, setSyncProgressModal] = useState<{
    title: string;
    sourceLabel: string;
    companyLabel: string;
    stepText: string;
    startedAt: number;
  } | null>(null);
  const [syncElapsedMs, setSyncElapsedMs] = useState<number>(0);

  useEffect(() => {
    if (!syncProgressModal) {
      setSyncElapsedMs(0);
      return;
    }
    setSyncElapsedMs(Math.max(0, Date.now() - syncProgressModal.startedAt));
    const timer = setInterval(() => {
      setSyncElapsedMs(Math.max(0, Date.now() - syncProgressModal.startedAt));
    }, 100);
    return () => clearInterval(timer);
  }, [syncProgressModal?.startedAt, Boolean(syncProgressModal)]);

  // Real-time Live State
  const [isLive, setIsLive] = useState<boolean>(false);
  const [refreshInterval, setRefreshInterval] = useState<number>(15);
  const [countdown, setCountdown] = useState<number>(15);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [isSilentRefreshing, setIsSilentRefreshing] = useState<boolean>(false);

  // Helper get today date string YYYY-MM-DD
  const getTodayDateString = useCallback(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }, []);

  // Fetch Data Function (hỗ trợ forceRefresh để xóa & tính mới bộ nhớ đệm cache)
  const { showToast } = useConfirm();
  const [isManualRefreshing, setIsManualRefreshing] = useState<boolean>(false);
  const refreshedShiftKeysRef = React.useRef<Set<string>>(new Set());

  // Tự động đồng bộ Số Liệu Cuốc Khách đang lưu tạm trong localStorage (nếu có) trước khi tính Tổng Hợp DT / Nhập Phiếu Checker
  const flushPendingStagingCuocKhach = useCallback(
    async (targetCa: string) => {
      if (!targetCa) return;
      try {
        const uKey = currentUser?.id || currentUser?.tenDangNhap || 'default';
        const lsKey = `checker_staging_cuockhach_${uKey}_${targetCa}`;
        const raw = localStorage.getItem(lsKey);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length === 0) return;

        const firstBd = parsed[0]?.batDau || '';
        const lastBd = parsed[parsed.length - 1]?.batDau || '';
        const flushKey = `flushed_ck_phieu_${uKey}_${targetCa}_${parsed.length}_${firstBd}_${lastBd}`;
        if (sessionStorage.getItem(flushKey) === '1') return;

        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (currentUser?.id) headers['x-user-id'] = String(currentUser.id);

        const res = await fetch('/api/checker/import', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            tab: 'so-lieu-cuoc-khach',
            rows: parsed,
            ngayDoiSoat: targetCa,
          }),
        });
        const json = await res.json().catch(() => null);
        if (json?.success) {
          sessionStorage.setItem(flushKey, '1');
          sessionStorage.setItem(`synced_ck_v3_${targetCa}_${parsed.length}`, '1');
        }
      } catch {
        // Bỏ qua nếu không đọc được localStorage
      }
    },
    [currentUser?.id, currentUser?.tenDangNhap]
  );

  const fetchData = useCallback(async (isSilent: boolean = false, forceRefresh: boolean = false): Promise<boolean> => {
    if (!isSilent) {
      setIsLoading(true);
    } else {
      setIsSilentRefreshing(true);
    }
    setErrorMessage(null);
    let ok = false;
    try {
      const params = new URLSearchParams({
        tab: activeTab,
        caDoiSoat,
        khuVuc,
        search,
        page: page.toString(),
        pageSize: pageSize.toString(),
      });
      if (forceRefresh) {
        params.set('refresh', '1');
        params.set('_t', Date.now().toString());
      }
      if (currentUser?.congTyId) {
        params.set('congTyId', currentUser.congTyId.toString());
      }
      if (currentUser?.id) {
        params.set('userId', currentUser.id.toString());
      }

      const headers: Record<string, string> = {};
      if (currentUser?.id) {
        headers['x-user-id'] = currentUser.id.toString();
      }

      const res = await fetch(`/api/phieu-checker?${params.toString()}`, {
        headers,
        cache: 'no-store',
      });
      const json = await res.json();

      if (json.success) {
        setData(json.data || []);
        setTotal(json.total || 0);
        setTotalPages(json.totalPages || 1);
        setStats(json.stats || {});
        if (Array.isArray(json.drivers)) {
          setCkDrivers(json.drivers);
        }
        if (activeTab === 'chuyen-khoan-du-thieu') {
          setCkCountBadge(json.total || 0);
        } else if (activeTab === 'shiftworks' && typeof json.stats?.soCaCoChuyenKhoanDuThieu === 'number') {
          setCkCountBadge(json.stats.soCaCoChuyenKhoanDuThieu);
        }
        setLastUpdated(new Date());
        ok = true;
      } else {
        setErrorMessage(json.error || 'Lỗi khi tải dữ liệu Phiếu checker');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Lỗi kết nối máy chủ');
    } finally {
      if (!isSilent) setIsLoading(false);
      setIsSilentRefreshing(false);
    }
    return ok;
  }, [activeTab, caDoiSoat, khuVuc, search, page, pageSize, currentUser]);

  const handleManualRefresh = useCallback(async () => {
    setIsManualRefreshing(true);
    try {
      const ok = await fetchData(false, true);
      if (ok) {
        showToast({
          title: 'Đã làm mới dữ liệu mới nhất',
          message: `Phiếu Checker ca ${formatDateOnlyVN(caDoiSoat)} đã tải dữ liệu mới nhất (không đẩy dữ liệu lên SQL).`,
          variant: 'success',
        });
      }
    } finally {
      setIsManualRefreshing(false);
    }
  }, [fetchData, showToast, caDoiSoat]);

  useEffect(() => {
    const onGlobalForceRefresh = () => {
      handleManualRefresh();
    };
    window.addEventListener('appchecker:force-refresh', onGlobalForceRefresh);
    return () => window.removeEventListener('appchecker:force-refresh', onGlobalForceRefresh);
  }, [handleManualRefresh]);

  // Reset page & form edit when caDoiSoat, activeTab or khuVuc changes
  useEffect(() => {
    setPage(1);
    setEditingCkId(null);
  }, [caDoiSoat, activeTab, khuVuc]);

  // Khi mở menu Phiếu Checker hoặc đổi bộ lọc: chỉ làm mới dữ liệu hiển thị mới nhất (TUYỆT ĐỐI KHÔNG đẩy dữ liệu gì lên SQL)
  useEffect(() => {
    const shiftScopeKey = `${caDoiSoat}_${currentUser?.id || 'anon'}`;
    const isFirstLoadOfShift = !refreshedShiftKeysRef.current.has(shiftScopeKey);
    if (isFirstLoadOfShift) {
      refreshedShiftKeysRef.current.add(shiftScopeKey);
    }
    let cancelled = false;
    (async () => {
      if (!cancelled) {
        await fetchData(false, isFirstLoadOfShift);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchData, caDoiSoat, currentUser?.id]);

  // Live Auto-Refresh Effect
  useEffect(() => {
    if (!isLive) return;

    setCountdown(refreshInterval);
    const intervalTimer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          fetchData(true);
          return refreshInterval;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(intervalTimer);
  }, [isLive, refreshInterval, fetchData]);

  // Handle Tab Change
  const handleTabChange = (newTab: PhieuTab) => {
    setActiveTab(newTab);
    setPage(1);
  };

  // Handle Search submit
  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    fetchData(false);
  };

  // Lọc danh sách gợi ý lái xe trong ca cho tab Chuyển khoản dư - thiếu
  const filteredCkDrivers = useMemo(() => {
    const q = ckDriverInput.trim();
    if (!q) return ckDrivers.slice(0, 80);
    const normQ = removeVietnameseTones(q);
    const rawLower = q.toLowerCase();
    return ckDrivers
      .filter((d) => {
        const hay = `${d.hoTenMaNhanVien || ''} ${d.soHieuXe || ''} ${d.maNhanVien || ''}`;
        return hay.toLowerCase().includes(rawLower) || removeVietnameseTones(hay).includes(normQ);
      })
      .slice(0, 60);
  }, [ckDrivers, ckDriverInput]);

  // Tìm dòng ShiftWorks khớp với lái xe đang nhập để hiển thị Preview Thực thu trực tiếp
  const matchedPreviewDriver = useMemo(() => {
    const raw = ckDriverInput.replace(/[\u2010-\u2015\u2212]/g, '-').trim();
    if (!raw || ckDrivers.length === 0) return null;
    const normUpper = normalizeDriverDisplayText(raw.replace(/\s*-\s*/g, ' - ').replace(/\s+/g, ' ').toUpperCase());
    const dashMatch = raw.match(/-\s*([A-Za-z0-9_]{2,25})\s*$/);
    const compactCode = raw.replace(/[-.\s]/g, '').toUpperCase();
    const extractedMa = normalizeDriverCode(
      dashMatch
        ? dashMatch[1].toUpperCase()
        : /^[A-Z]{1,5}\d{2,10}$/.test(compactCode)
        ? compactCode
        : ''
    );

    if (ckSoHieuXe) {
      const exactCar = ckDrivers.find(
        (d) =>
          String(d.soHieuXe || '').toUpperCase() === ckSoHieuXe.toUpperCase() &&
          ((extractedMa && String(d.maNhanVien || '').toUpperCase() === extractedMa) ||
            String(d.hoTenMaNhanVien || '').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s*-\s*/g, ' - ').toUpperCase() === normUpper)
      );
      if (exactCar) return exactCar;
    }
    if (extractedMa) {
      const byMa = ckDrivers.find((d) => String(d.maNhanVien || '').toUpperCase() === extractedMa);
      if (byMa) return byMa;
    }
    return (
      ckDrivers.find(
        (d) =>
          String(d.hoTenMaNhanVien || '')
            .replace(/[\u2010-\u2015\u2212]/g, '-')
            .replace(/\s*-\s*/g, ' - ')
            .replace(/\s+/g, ' ')
            .toUpperCase() === normUpper
      ) || null
    );
  }, [ckDriverInput, ckSoHieuXe, ckDrivers]);

  const resetCkForm = () => {
    setEditingCkId(null);
    setCkDriverInput('');
    setCkSoHieuXe('');
    setCkSoTien(0);
    setCkGhiChu('');
    setIsDriverDropdownOpen(false);
  };

  const handleSaveCkDuThieu = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const driverText = (matchedPreviewDriver?.hoTenMaNhanVien || ckDriverInput || '').trim();
    if (!driverText) {
      window.alert('Vui lòng chọn hoặc nhập Họ tên - Mã nhân viên của lái xe!');
      return;
    }
    if (!ckSoTien || ckSoTien === 0) {
      window.alert('Vui lòng nhập số tiền khác 0 (Ví dụ: -10.000 nếu chuyển khoản dư, hoặc 10.000 nếu chuyển khoản thiếu)!');
      return;
    }

    setIsSavingCk(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser?.id) headers['x-user-id'] = String(currentUser.id);

      const res = await fetch('/api/phieu-checker/chuyen-khoan-du-thieu', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id: editingCkId,
          caDoiSoat,
          soHieuXe: ckSoHieuXe || matchedPreviewDriver?.soHieuXe || '',
          hoTenMaNhanVien: driverText,
          soTien: ckSoTien,
          ghiChu: ckGhiChu.trim(),
          congTyId: currentUser?.congTyId,
          khuVuc,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Không thể lưu Chuyển khoản dư - thiếu');
      }
      resetCkForm();
      await fetchData(false, true);
    } catch (err: any) {
      window.alert(err?.message || 'Lỗi khi lưu Chuyển khoản dư - thiếu');
    } finally {
      setIsSavingCk(false);
    }
  };

  const handleDeleteCkRow = async (row: any) => {
    const ok = window.confirm(
      `Xóa điều chỉnh chuyển khoản dư - thiếu (${Number(row.soTien || 0).toLocaleString('vi-VN')} ₫) của lái xe "${row.hoTenMaNhanVien}"?\n\nSố tiền 14. Tổng tiền thực thu sẽ quay về mức gốc.`
    );
    if (!ok) return;
    try {
      const headers: Record<string, string> = {};
      if (currentUser?.id) headers['x-user-id'] = String(currentUser.id);
      const params = new URLSearchParams({
        id: String(row.id),
        caDoiSoat,
      });
      if (currentUser?.congTyId) params.set('congTyId', String(currentUser.congTyId));

      const res = await fetch(`/api/phieu-checker/chuyen-khoan-du-thieu?${params.toString()}`, {
        method: 'DELETE',
        headers,
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Không thể xóa bản ghi');
      }
      if (editingCkId === row.id) resetCkForm();
      await fetchData(false, true);
    } catch (err: any) {
      window.alert(err?.message || 'Lỗi khi xóa bản ghi');
    }
  };

  const handleSaveBulkCk = async () => {
    if (!bulkCkText.trim()) {
      window.alert('Vui lòng dán danh sách lái xe và số tiền cần điều chỉnh!');
      return;
    }
    setIsSavingBulkCk(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser?.id) headers['x-user-id'] = String(currentUser.id);
      const res = await fetch('/api/phieu-checker/chuyen-khoan-du-thieu', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'bulk',
          caDoiSoat,
          rawText: bulkCkText,
          congTyId: currentUser?.congTyId,
          khuVuc,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Không thể nhập danh sách Chuyển khoản dư - thiếu');
      }
      setIsBulkCkModalOpen(false);
      setBulkCkText('');
      await fetchData(false, true);
    } catch (err: any) {
      window.alert(err?.message || 'Lỗi khi nhập hàng loạt Chuyển khoản dư - thiếu');
    } finally {
      setIsSavingBulkCk(false);
    }
  };

  // Export All 3 Tabs
  const handleExportAll = () => {
    setIsExportingAll(true);
    const userParams = `${currentUser?.congTyId ? `&congTyId=${currentUser.congTyId}` : ''}${currentUser?.id ? `&userId=${currentUser.id}` : ''}`;
    const url = `/api/phieu-checker?action=export-all&caDoiSoat=${caDoiSoat}&khuVuc=${encodeURIComponent(khuVuc)}${userParams}`;
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Phieu_Checker_${caDoiSoat}.xlsx`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => setIsExportingAll(false), 2000);
  };

  // Export Current Tab to Excel (Xuất đầy đủ 100% các row)
  const handleExportCurrentTab = () => {
    setIsExportingSheet(true);
    const userParams = `${currentUser?.congTyId ? `&congTyId=${currentUser.congTyId}` : ''}${currentUser?.id ? `&userId=${currentUser.id}` : ''}`;
    const searchParam = search ? `&search=${encodeURIComponent(search)}` : '';
    const sheetName =
      activeTab === 'shiftworks'
        ? 'ShiftWorks'
        : activeTab === 'contracts'
        ? 'Contracts'
        : activeTab === 'chuyen-khoan-du-thieu'
        ? 'ChuyenKhoanDuThieu'
        : 'Trips';
    const url = `/api/phieu-checker?action=export-sheet&tab=${activeTab}&caDoiSoat=${caDoiSoat}&khuVuc=${encodeURIComponent(khuVuc)}${searchParam}${userParams}`;
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `PhieuChecker_${sheetName}_${caDoiSoat}.xlsx`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => setIsExportingSheet(false), 2000);
  };

  // Gửi Phiếu Checker sang API (v1: taxinamthang.com) hoặc lưu trực tiếp vào database data-checker (v2: ShiftWorks, Contracts, Trips).
  // Dữ liệu được lấy trực tiếp từ 3 phân hệ hiện tại, không cần xuất/nhập Excel trung gian.
  const runImportChecker = async (version: 'v1' | 'v2') => {
    const isV2 = version === 'v2';
    const label = isV2 ? 'Nhập Phiếu Checker (v2)' : 'Nhập Phiếu Checker';
    const confirmed = window.confirm(
      `${label} ca ${formatDateOnlyVN(caDoiSoat)}?\n\n` +
        (isV2
          ? 'Toàn bộ ShiftWorks, Contracts và Trips của ca đang chọn sẽ được lưu trực tiếp vào 3 bảng ShiftWorks, Contracts, Trips trong database data-checker.'
          : 'Toàn bộ ShiftWorks, Contracts và Trips của ca đang chọn sẽ được gửi sang hệ thống Phiếu Checker.')
    );
    if (!confirmed) return;

    const startMs = Date.now();
    const companyLabel =
      currentUser?.tenCongTy ||
      (khuVuc && khuVuc !== 'ALL' ? `Chi nhánh: ${khuVuc}` : 'Toàn hệ thống Nam Thắng Group');

    if (isV2) {
      setIsImportingCheckerV2(true);
    } else {
      setIsImportingChecker(true);
    }
    setSyncProgressModal({
      title: isV2 ? 'Đang nhập Phiếu Checker (v2)' : 'Đang nhập Phiếu Checker',
      sourceLabel: isV2
        ? 'ShiftWorks • Contracts • Trips → Database data-checker'
        : 'ShiftWorks • Contracts • Trips → Hệ thống Phiếu Checker',
      companyLabel,
      stepText: isV2
        ? 'Đang tự động cập nhật đối soát Tổng Hợp DT mới nhất và lưu vào database data-checker...'
        : 'Đang tự động cập nhật đối soát Tổng Hợp DT mới nhất và đồng bộ song song lên hệ thống Phiếu Checker...',
      startedAt: startMs,
    });
    try {
      await flushPendingStagingCuocKhach(caDoiSoat);

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser?.id) headers['x-user-id'] = String(currentUser.id);

      const endpoint = isV2 ? '/api/phieu-checker/import-v2' : '/api/phieu-checker/import';
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          caDoiSoat,
          khuVuc,
          congTyId: currentUser?.congTyId ?? null,
          userId: currentUser?.id ?? null,
          forceRefresh: true,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result?.success) {
        throw new Error(result?.error || `Không thể thực hiện ${label}`);
      }

      // Làm mới lại danh sách hiển thị ngay trên trang Phiếu Checker để đồng bộ 100% với bản vừa nhập
      fetchData(true, true);

      const unmatchedContracts = Number(result?.unmatched?.contracts || 0);
      const unmatchedTrips = Number(result?.unmatched?.trips || 0);

      const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(1);
      setSyncProgressModal(null);
      window.alert(
        (isV2
          ? `✅ Đã lưu Phiếu Checker (v2) vào database data-checker thành công.\n`
          : `✅ Đã nhập Phiếu Checker thành công.\n`) +
          `ShiftWorks: ${result.counts.shiftWorks}\n` +
          `Contracts: ${result.counts.contracts}\n` +
          `Trips: ${result.counts.trips}` +
          (unmatchedContracts || unmatchedTrips
            ? `\nKhông ghép được: ${unmatchedContracts} hợp đồng, ${unmatchedTrips} cuốc xe.`
            : '') +
          `\n⏱️ Thời gian xử lý: ${elapsedSec} giây`
      );
    } catch (error: any) {
      const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(1);
      setSyncProgressModal(null);
      window.alert(`❌ ${label} thất bại: ${error?.message || 'Lỗi không xác định'}\n⏱️ Thời gian xử lý: ${elapsedSec} giây`);
    } finally {
      if (isV2) {
        setIsImportingCheckerV2(false);
      } else {
        setIsImportingChecker(false);
      }
      setSyncProgressModal(null);
    }
  };

  const handleImportChecker = () => runImportChecker('v1');
  const handleImportCheckerV2 = () => runImportChecker('v2');

  const handleDeleteCheckerV2 = async () => {
    const companyLabel =
      currentUser?.tenCongTy ||
      (khuVuc && khuVuc !== 'ALL' ? `Chi nhánh: ${khuVuc}` : 'Toàn hệ thống Nam Thắng Group');

    const confirmed = window.confirm(
      `Xóa Phiếu Checker (v2) ca ${formatDateOnlyVN(caDoiSoat)}?\n\n` +
        `Phạm vi xóa: ${companyLabel}\n` +
        `Toàn bộ dữ liệu ShiftWorks, Contracts và Trips đã lưu trong database [data-checker] của ca và phạm vi trên sẽ bị xóa.`
    );
    if (!confirmed) return;

    const startMs = Date.now();
    setIsDeletingCheckerV2(true);
    setSyncProgressModal({
      title: 'Đang xóa Phiếu Checker (v2)',
      sourceLabel: 'Xóa ShiftWorks • Contracts • Trips khỏi Database data-checker',
      companyLabel,
      stepText: 'Đang xóa dữ liệu Phiếu Checker (v2) trong database data-checker...',
      startedAt: startMs,
    });
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser?.id) headers['x-user-id'] = String(currentUser.id);

      const response = await fetch('/api/phieu-checker/import-v2', {
        method: 'DELETE',
        headers,
        body: JSON.stringify({
          caDoiSoat,
          khuVuc,
          congTyId: currentUser?.congTyId ?? null,
          userId: currentUser?.id ?? null,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result?.success) {
        throw new Error(result?.error || 'Không thể xóa Phiếu Checker (v2)');
      }

      const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(1);
      setSyncProgressModal(null);
      window.alert(
        `🗑️ Đã xóa Phiếu Checker (v2) khỏi database data-checker thành công.\n` +
          `Ca đối soát: ${formatDateOnlyVN(caDoiSoat)}\n` +
          `Phạm vi: ${result.scopeLabel || companyLabel}\n` +
          `Đã xóa ShiftWorks: ${result.counts?.shiftWorks || 0}\n` +
          `Đã xóa Contracts: ${result.counts?.contracts || 0}\n` +
          `Đã xóa Trips: ${result.counts?.trips || 0}\n` +
          `⏱️ Thời gian xử lý: ${elapsedSec} giây`
      );
    } catch (error: any) {
      const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(1);
      setSyncProgressModal(null);
      window.alert(`❌ Xóa Phiếu Checker (v2) thất bại: ${error?.message || 'Lỗi không xác định'}\n⏱️ Thời gian xử lý: ${elapsedSec} giây`);
    } finally {
      setIsDeletingCheckerV2(false);
      setSyncProgressModal(null);
    }
  };

  // Format currency
  const formatMoney = (val?: number | null) => {
    if (val == null) return '0 ₫';
    return Number(val).toLocaleString('vi-VN') + ' ₫';
  };

  // Tạo link mở nhanh phiếu Checker của từng lái xe trên taxinamthang.com (v1)
  const buildQuickSlipUrl = (hoTenMaNhanVien?: string | null): string | null => {
    const val = String(hoTenMaNhanVien || '').trim();
    if (!val || val === '-') return null;
    return `http://taxinamthang.com/api/Crypto/open-user?id=${encodeURIComponent(val)}`;
  };

  // Tạo link mở nhanh phiếu Checker v2 trực tiếp trên AppChecker (lấy dữ liệu từ [data-checker])
  const buildQuickSlipV2Url = (hoTenMaNhanVien?: string | null): string | null => {
    const val = String(hoTenMaNhanVien || '').trim();
    if (!val || val === '-') return null;
    return `/phieu-checker-v2?userId=${encodeURIComponent(val)}&date=${encodeURIComponent(caDoiSoat)}`;
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#f8fafc] overflow-hidden select-none">
      {/* 1. Header Toolbar */}
      <div className="bg-white border-b border-slate-200 px-4 py-3 shrink-0 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Title & Badge */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white flex items-center justify-center shadow-sm shrink-0">
              <ClipboardList size={22} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
                  Phiếu Checker
                </h1>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300">
                  4 Phân Hệ Dữ Liệu
                </span>
              </div>
              <p className="text-xs text-slate-500 hidden sm:block">
                Quản lý và đối soát dữ liệu:{' '}
                <strong className="text-emerald-700">ShiftWorks</strong> (Tổng Hợp Doanh Thu),{' '}
                <strong className="text-blue-700">Contracts</strong> (Hợp đồng),{' '}
                <strong className="text-amber-700">Trips</strong> (Cuốc xe),{' '}
                <strong className="text-purple-700">Chuyển khoản dư - thiếu</strong>
              </p>
            </div>
          </div>

          {/* Tab Navigation Pill Buttons */}
          <div className="flex flex-wrap items-center bg-slate-100 p-1 rounded-xl border border-slate-200 shadow-2xs gap-0.5">
            <button
              type="button"
              onClick={() => handleTabChange('shiftworks')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                activeTab === 'shiftworks'
                  ? 'bg-white text-emerald-800 shadow-sm border border-slate-200/80 font-black'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Car size={14} className={activeTab === 'shiftworks' ? 'text-emerald-600' : ''} />
              <span>ShiftWorks</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                  activeTab === 'shiftworks' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                }`}
              >
                {activeTab === 'shiftworks' ? total.toLocaleString('vi-VN') : 'Ca checker'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleTabChange('contracts')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                activeTab === 'contracts'
                  ? 'bg-white text-blue-800 shadow-sm border border-slate-200/80 font-black'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText size={14} className={activeTab === 'contracts' ? 'text-blue-600' : ''} />
              <span>Contracts</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                  activeTab === 'contracts' ? 'bg-blue-100 text-blue-800' : 'bg-slate-200 text-slate-600'
                }`}
              >
                {activeTab === 'contracts' ? total.toLocaleString('vi-VN') : 'Hợp đồng'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleTabChange('trips')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                activeTab === 'trips'
                  ? 'bg-white text-amber-800 shadow-sm border border-slate-200/80 font-black'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Navigation size={14} className={activeTab === 'trips' ? 'text-amber-600' : ''} />
              <span>Trips</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                  activeTab === 'trips' ? 'bg-amber-100 text-amber-800' : 'bg-slate-200 text-slate-600'
                }`}
              >
                {activeTab === 'trips' ? total.toLocaleString('vi-VN') : 'Cuốc xe'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleTabChange('chuyen-khoan-du-thieu')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                activeTab === 'chuyen-khoan-du-thieu'
                  ? 'bg-white text-purple-800 shadow-sm border border-slate-200/80 font-black'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Nhập Chuyển khoản dư (-) hoặc thiếu (+) để tự động tăng/giảm 14. Tổng tiền thực thu của lái xe"
            >
              <ArrowLeftRight size={14} className={activeTab === 'chuyen-khoan-du-thieu' ? 'text-purple-600' : ''} />
              <span>CHUYỂN KHOẢN DƯ - THIẾU</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                  activeTab === 'chuyen-khoan-du-thieu'
                    ? 'bg-purple-100 text-purple-800'
                    : ckCountBadge > 0
                    ? 'bg-purple-100 text-purple-800 font-bold'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                {activeTab === 'chuyen-khoan-du-thieu'
                  ? total.toLocaleString('vi-VN')
                  : ckCountBadge > 0
                  ? ckCountBadge.toLocaleString('vi-VN')
                  : 'Điều chỉnh'}
              </span>
            </button>
          </div>

          {/* Quick Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isManualRefreshing || isLoading}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#8BC34A] hover:bg-[#7CB342] text-slate-950 border border-[#7CB342] text-xs font-extrabold shadow-xs transition cursor-pointer disabled:opacity-50 active:scale-98"
              title="Làm mới dữ liệu hiển thị mới nhất từ máy chủ (Chỉ đọc, không đẩy dữ liệu lên SQL)"
            >
              <RefreshCw size={14} className={isManualRefreshing || isLoading || isSilentRefreshing ? 'animate-spin text-slate-950' : 'text-slate-950'} />
              <span>{isManualRefreshing || (isLoading && !isSilentRefreshing) ? 'Đang cập nhật...' : 'Cập nhật'}</span>
            </button>

            <button
              type="button"
              onClick={handleImportChecker}
              disabled={isImportingChecker || isImportingCheckerV2 || isExportingAll || isExportingSheet}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              title="Gửi ShiftWorks, Contracts và Trips sang hệ thống Phiếu Checker"
            >
              {isImportingChecker ? <Loader2 size={14} className="animate-spin" /> : <UploadCloud size={14} />}
              <span className="hidden sm:inline">
                {isImportingChecker ? 'Đang nhập...' : 'Nhập Phiếu Checker'}
              </span>
              <span className="sm:hidden">Nhập</span>
            </button>

            <button
              type="button"
              onClick={handleImportCheckerV2}
              disabled={isImportingChecker || isImportingCheckerV2 || isDeletingCheckerV2 || isExportingAll || isExportingSheet}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-700 hover:bg-indigo-800 text-white rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              title="Lưu trực tiếp ShiftWorks, Contracts và Trips vào database data-checker"
            >
              {isImportingCheckerV2 ? <Loader2 size={14} className="animate-spin" /> : <Layers size={14} />}
              <span className="hidden sm:inline">
                {isImportingCheckerV2 ? 'Đang nhập (v2)...' : 'Nhập Phiếu Checker (v2)'}
              </span>
              <span className="sm:hidden">Nhập (v2)</span>
            </button>

            <button
              type="button"
              onClick={handleDeleteCheckerV2}
              disabled={isImportingChecker || isImportingCheckerV2 || isDeletingCheckerV2 || isExportingAll || isExportingSheet}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              title="Xóa dữ liệu Phiếu Checker (v2) (ShiftWorks, Contracts, Trips) của ca và đơn vị đang chọn khỏi database data-checker"
            >
              {isDeletingCheckerV2 ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
              <span className="hidden sm:inline">
                {isDeletingCheckerV2 ? 'Đang xóa (v2)...' : 'Xóa Phiếu (v2)'}
              </span>
              <span className="sm:hidden">Xóa (v2)</span>
            </button>

            <button
              type="button"
              onClick={handleExportAll}
              disabled={isExportingAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer disabled:opacity-50"
              title="Xuất file Excel chứa đầy đủ 3 sheet: ShiftWorks, Contracts, Trips"
            >
              {isExportingAll ? <Loader2 size={14} className="animate-spin" /> : <FileSpreadsheet size={14} />}
              <span className="hidden sm:inline">Xuất Trọn Bộ (3 Sheets)</span>
              <span className="sm:hidden">Xuất Bộ</span>
            </button>

            <button
              type="button"
              onClick={handleExportCurrentTab}
              disabled={isExportingSheet}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer disabled:opacity-50"
              title="Xuất đầy đủ tất cả các row của sheet hiện tại ra Excel"
            >
              {isExportingSheet ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              <span className="hidden sm:inline">Xuất Sheet</span>
            </button>

            {/* Live Auto-Refresh Toggle Button */}
            <div className="flex items-center bg-white border border-slate-300 rounded-xl p-0.5 shadow-2xs">
              <button
                type="button"
                onClick={() => {
                  const nextLive = !isLive;
                  setIsLive(nextLive);
                  if (nextLive) {
                    setCountdown(refreshInterval);
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  isLive
                    ? 'bg-emerald-50 text-emerald-700 font-black shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
                title={isLive ? 'Bấm để tắt Auto-Refresh Realtime' : 'Bấm để bật Auto-Refresh Realtime'}
              >
                <span className="relative flex h-2 w-2">
                  {isLive && (
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  )}
                  <span
                    className={`relative inline-flex rounded-full h-2 w-2 ${
                      isLive ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  ></span>
                </span>
                <span>{isLive ? 'LIVE' : 'Real-time'}</span>
                {isLive && (
                  <span className="text-[10px] font-mono font-black text-emerald-800 bg-emerald-100 px-1 rounded">
                    {countdown}s
                  </span>
                )}
              </button>

              {isLive && (
                <select
                  value={refreshInterval}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setRefreshInterval(val);
                    setCountdown(val);
                  }}
                  className="text-[11px] font-semibold text-slate-600 focus:outline-hidden bg-transparent border-l border-slate-200 pl-1.5 pr-1 py-1 cursor-pointer"
                  title="Chu kỳ tự động làm mới"
                >
                  <option value={15}>15s</option>
                  <option value={30}>30s</option>
                  <option value={60}>60s</option>
                </select>
              )}
            </div>
          </div>
        </div>

        {/* 2. Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 mt-2.5 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            {/* Ca Đối Soát (Khóa chặt chẽ theo Ca kinh doanh Đối Soát Checker) */}
            <div 
              className="flex items-center gap-2 bg-amber-50/90 border border-amber-300/80 rounded-lg px-2.5 py-1 shadow-2xs text-amber-900" 
              title="Ca kinh doanh được khóa đồng bộ trực tiếp từ Ca bên Đối soát Checker"
            >
              <Lock size={13} className="text-amber-700 shrink-0" />
              <span className="text-[11px] font-bold text-amber-900">Ca KD Đối Soát:</span>
              <span className="text-xs font-black text-slate-900 font-mono bg-white px-2 py-0.5 rounded border border-amber-200 shadow-2xs">
                {caDoiSoat ? formatDateOnlyVN(caDoiSoat) : 'Chưa chọn'}
              </span>
              <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-1.5 py-0.5 rounded border border-emerald-300 flex items-center gap-1">
                <CheckCircle2 size={11} className="text-emerald-600" /> Đã khóa đồng bộ
              </span>
            </div>

            {/* Khu vực / Phạm vi công ty */}
            {isAdminUser ? (
              <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2.5 py-1 shadow-2xs">
                <Building2 size={13} className="text-slate-400" />
                <select
                  value={khuVuc}
                  onChange={(e) => {
                    setKhuVuc(e.target.value);
                    setPage(1);
                  }}
                  className="text-xs font-semibold text-slate-800 focus:outline-hidden bg-transparent cursor-pointer"
                >
                  <option value="ALL">Tất cả chi nhánh</option>
                  <option value="Cà Mau">Cà Mau</option>
                  <option value="Rạch Giá">Rạch Giá</option>
                  <option value="Phú Quốc">Phú Quốc</option>
                  <option value="Bạc Liêu">Bạc Liêu</option>
                  <option value="Vĩnh Long">Vĩnh Long</option>
                  <option value="An Giang">An Giang</option>
                </select>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                <div
                  className="flex items-center gap-1.5 bg-emerald-50/90 border border-emerald-300/90 rounded-lg px-2.5 py-1 shadow-2xs text-emerald-950"
                  title="Tài khoản chỉ được xem và thao tác dữ liệu Phiếu Checker thuộc công ty của mình"
                >
                  <Building2 size={13} className="text-emerald-700 shrink-0" />
                  <span className="text-xs font-extrabold truncate max-w-[260px]">
                    {userCompanyName}
                  </span>
                </div>
                {userAllowedKhuVucs && userAllowedKhuVucs.length > 1 && (
                  <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2.5 py-1 shadow-2xs">
                    <MapPin size={13} className="text-slate-400" />
                    <select
                      value={khuVuc}
                      onChange={(e) => {
                        setKhuVuc(e.target.value);
                        setPage(1);
                      }}
                      className="text-xs font-semibold text-slate-800 focus:outline-hidden bg-transparent cursor-pointer"
                    >
                      <option value="ALL">Tất cả bãi xe công ty</option>
                      {userAllowedKhuVucs.map((kv) => (
                        <option key={kv} value={kv}>
                          {kv}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            {/* Timestamp Cập nhật */}
            {lastUpdated && (
              <div className="hidden lg:flex items-center gap-1 text-[11px] text-slate-500 bg-white px-2 py-1 rounded-lg border border-slate-200 shadow-2xs">
                <Clock size={11} className="text-slate-400" />
                <span>Cập nhật: <strong className="text-slate-700">{formatDateTimeWithSecondsVN(lastUpdated)}</strong></span>
                {isSilentRefreshing && (
                  <Loader2 size={10} className="animate-spin text-emerald-600 ml-0.5" />
                )}
              </div>
            )}

            {/* Search Input */}
            <form onSubmit={handleSearchSubmit} className="relative min-w-[200px] max-w-xs flex-1">
              <Search size={13} className="text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  activeTab === 'shiftworks'
                    ? 'Tìm số hiệu xe, tài xế, mã NV...'
                    : activeTab === 'contracts'
                    ? 'Tìm mã HĐ, số tài, lái xe...'
                    : activeTab === 'chuyen-khoan-du-thieu'
                    ? 'Tìm họ tên, mã NV, số hiệu xe...'
                    : 'Tìm mã cuốc, số hiệu, biển số...'
                }
                className="w-full pl-8 pr-7 py-1 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder-slate-400 focus:outline-hidden focus:border-emerald-500 shadow-2xs h-8"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setPage(1);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X size={12} />
                </button>
              )}
            </form>
          </div>

          {/* KPI Badge Strip for Active Tab */}
          <div className="flex items-center gap-2 text-xs">
            {activeTab === 'shiftworks' && (
              <>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
                  Tổng ca Checker: {stats.totalShifts?.toLocaleString('vi-VN') || total}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 font-bold hidden md:inline-block">
                  6. DT Thực tế: {formatMoney(stats.tongDoanhThuThucTe)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-teal-50 border border-teal-200 text-teal-900 font-bold hidden lg:inline-block">
                  14. Thực thu: {formatMoney(stats.tongTienThucThu)}
                </span>
                {Number(stats.tongChuyenKhoanDuThieu || 0) !== 0 && (
                  <span className="px-2.5 py-1 rounded-lg bg-purple-50 border border-purple-200 text-purple-900 font-bold hidden lg:inline-block">
                    CK Dư/Thiếu: {stats.tongChuyenKhoanDuThieu > 0 ? '+' : ''}
                    {formatMoney(stats.tongChuyenKhoanDuThieu)}
                  </span>
                )}
                <span className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 font-semibold hidden xl:inline-block">
                  30. Trừ khác: {formatMoney(stats.tongTruKhac ?? stats.tongKhoanTru)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold hidden xl:inline-block">
                  33. Truy thu khác: {formatMoney(stats.tongTruyThuKhac ?? stats.tongKhoanTruyThu)}
                </span>
              </>
            )}

            {activeTab === 'contracts' && (
              <>
                <span className="px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 font-bold">
                  Tổng HĐ: {stats.totalContracts?.toLocaleString('vi-VN') || total}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
                  DT Thực tế: {formatMoney(stats.tongDoanhThuThucTe || stats.tongGiaHopDong)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold hidden md:inline-block">
                  Tổng truy thu: {formatMoney(stats.tongTruyThu)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 font-semibold hidden lg:inline-block">
                  Giá HĐ gốc: {formatMoney(stats.tongGiaHopDong)}
                </span>
              </>
            )}

            {activeTab === 'trips' && (
              <>
                <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-bold">
                  Tổng cuốc: {stats.totalTrips?.toLocaleString('vi-VN') || total}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
                  DT Thực tế: {formatMoney(stats.tongThucThu)}
                </span>
                <span className="px-2 py-1 rounded-lg bg-slate-100 border border-slate-300 text-slate-800 font-bold text-[11px] hidden md:inline-block">
                  Cuốc lẻ: {Number(stats.tongCuocLe || 0).toLocaleString('vi-VN')}
                </span>
                <span className="px-2 py-1 rounded-lg bg-emerald-100/70 border border-emerald-300 text-emerald-900 font-bold text-[11px] hidden md:inline-block">
                  Xanh SM: {Number(stats.tongCuocXanhSm || 0).toLocaleString('vi-VN')}
                </span>
                <span className="px-2 py-1 rounded-lg bg-blue-100/70 border border-blue-300 text-blue-900 font-bold text-[11px] hidden lg:inline-block">
                  App KH: {Number(stats.tongCuocApp || 0).toLocaleString('vi-VN')}
                </span>
                <span className="px-2 py-1 rounded-lg bg-purple-100/70 border border-purple-300 text-purple-900 font-bold text-[11px] hidden lg:inline-block">
                  VNPAY: {Number(stats.tongCuocVnpay || 0).toLocaleString('vi-VN')}
                </span>
                <span className="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 font-medium text-[11px] hidden xl:inline-block">
                  Tiền ĐH: {formatMoney(stats.tongThanhTien)}
                </span>
              </>
            )}

            {activeTab === 'chuyen-khoan-du-thieu' && (
              <>
                <span className="px-2.5 py-1 rounded-lg bg-purple-50 border border-purple-200 text-purple-900 font-bold">
                  Tổng lái xe điều chỉnh: {Number(stats.totalItems ?? total).toLocaleString('vi-VN')}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold hidden md:inline-block">
                  CK Dư (-): {formatMoney(stats.tongTienDu)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 font-bold hidden md:inline-block">
                  CK Thiếu (+): {stats.tongTienThieu > 0 ? `+${formatMoney(stats.tongTienThieu)}` : '0 ₫'}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-300 text-slate-900 font-bold font-mono hidden lg:inline-block">
                  Chênh lệch ròng: {stats.tongChenhLech > 0 ? '+' : ''}
                  {formatMoney(stats.tongChenhLech)}
                </span>
              </>
            )}
          </div>
        </div>

        {/* 2b. Thanh Nhập Nhanh Chuyển Khoản Dư - Thiếu */}
        {activeTab === 'chuyen-khoan-du-thieu' && (
          <form
            onSubmit={handleSaveCkDuThieu}
            className="mt-2.5 pt-2.5 border-t border-purple-100 bg-purple-50/50 -mx-4 px-4 pb-1"
          >
            <div className="flex flex-wrap items-end gap-2.5">
              {/* Ô chọn / nhập Họ tên - Mã nhân viên (có gợi ý tức thì từ ShiftWorks) */}
              <div className="relative flex-1 min-w-[260px]">
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Họ tên - Mã nhân viên lái xe <span className="text-rose-600">*</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={ckDriverInput}
                    onFocus={() => setIsDriverDropdownOpen(true)}
                    onBlur={() => {
                      setTimeout(() => setIsDriverDropdownOpen(false), 180);
                    }}
                    onChange={(e) => {
                      const val = e.target.value;
                      const parsed = tryParseCombinedDriverAmount(val);
                      if (parsed) {
                        setCkDriverInput(parsed.driver);
                        setCkSoTien(parsed.amount);
                        if (parsed.note && !ckGhiChu) setCkGhiChu(parsed.note);
                        setIsDriverDropdownOpen(false);
                      } else {
                        setCkDriverInput(val);
                        setCkSoHieuXe('');
                        setIsDriverDropdownOpen(true);
                      }
                    }}
                    placeholder="Chọn hoặc nhập VD: HUỲNH VĂN HIẾU - RG3410 (hoặc dán cả dòng kèm số tiền)..."
                    className="w-full h-9 pl-3 pr-8 text-xs font-semibold bg-white border border-slate-300 rounded-lg text-slate-900 placeholder-slate-400 focus:outline-hidden focus:border-purple-600 focus:ring-2 focus:ring-purple-500/20"
                  />
                  {ckDriverInput && (
                    <button
                      type="button"
                      onClick={() => {
                        setCkDriverInput('');
                        setCkSoHieuXe('');
                      }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  )}

                  {/* Dropdown danh sách lái xe trong ca */}
                  {isDriverDropdownOpen && filteredCkDrivers.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white border border-slate-200 rounded-xl shadow-xl max-h-64 overflow-y-auto divide-y divide-slate-100">
                      {filteredCkDrivers.map((d, i) => (
                        <button
                          key={`${d.soHieuXe}_${d.hoTenMaNhanVien}_${i}`}
                          type="button"
                          onMouseDown={(ev) => {
                            ev.preventDefault();
                            setCkDriverInput(d.hoTenMaNhanVien);
                            setCkSoHieuXe(d.soHieuXe || '');
                            setIsDriverDropdownOpen(false);
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-purple-50 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">
                              {d.hoTenMaNhanVien}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              Xe: <strong className="text-slate-700">{d.soHieuXe || '-'}</strong> • 14. Thực thu gốc:{' '}
                              <strong className="text-emerald-700">{formatMoney(d.tongTienThucThuGoc)}</strong>
                            </div>
                          </div>
                          {d.chuyenKhoanDuThieu !== 0 && (
                            <span className="shrink-0 px-2 py-0.5 rounded bg-purple-100 text-purple-800 font-mono text-[10px] font-bold">
                              Đang ĐC: {d.chuyenKhoanDuThieu > 0 ? '+' : ''}
                              {formatMoney(d.chuyenKhoanDuThieu)}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Ô nhập Số tiền Dư (-) / Thiếu (+) */}
              <div className="w-full sm:w-64">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-slate-700">
                    Số tiền ĐC <span className="text-rose-600">*</span>
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (ckSoTien > 0) setCkSoTien(-ckSoTien);
                      }}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold border cursor-pointer transition ${
                        ckSoTien < 0
                          ? 'bg-emerald-600 text-white border-emerald-700'
                          : 'bg-white text-emerald-700 border-emerald-300 hover:bg-emerald-50'
                      }`}
                      title="Chuyển khoản dư: trừ giảm 14. Tổng tiền thực thu (Số âm)"
                    >
                      CK Dư (-)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (ckSoTien < 0) setCkSoTien(Math.abs(ckSoTien));
                      }}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold border cursor-pointer transition ${
                        ckSoTien > 0
                          ? 'bg-rose-600 text-white border-rose-700'
                          : 'bg-white text-rose-700 border-rose-300 hover:bg-rose-50'
                      }`}
                      title="Chuyển khoản thiếu: cộng tăng 14. Tổng tiền thực thu (Số dương)"
                    >
                      CK Thiếu (+)
                    </button>
                  </div>
                </div>
                <CurrencyInput
                  value={ckSoTien === 0 ? '' : ckSoTien}
                  onChange={(val) => setCkSoTien(val)}
                  allowNegative={true}
                  placeholder="VD: -10.000 hoặc 10.000"
                  suffix="₫"
                />
              </div>

              {/* Ghi chú */}
              <div className="w-full sm:w-56">
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Ghi chú (tùy chọn)
                </label>
                <input
                  type="text"
                  value={ckGhiChu}
                  onChange={(e) => setCkGhiChu(e.target.value)}
                  placeholder="VD: CK dư ca 14/11..."
                  className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder-slate-400 focus:outline-hidden focus:border-purple-600"
                />
              </div>

              {/* Nút Lưu & Dán nhanh nhiều dòng */}
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={isSavingCk}
                  className="h-9 inline-flex items-center gap-1.5 px-4 bg-purple-700 hover:bg-purple-800 text-white rounded-lg text-xs font-bold transition shadow-2xs cursor-pointer disabled:opacity-50"
                >
                  {isSavingCk ? <Loader2 size={14} className="animate-spin" /> : editingCkId ? <Check size={14} /> : <Plus size={14} />}
                  <span>{editingCkId ? 'Cập nhật' : 'Lưu áp dụng'}</span>
                </button>

                {editingCkId && (
                  <button
                    type="button"
                    onClick={resetCkForm}
                    className="h-9 px-3 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-xs font-bold transition cursor-pointer"
                  >
                    Hủy sửa
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setIsBulkCkModalOpen(true)}
                  className="h-9 inline-flex items-center gap-1.5 px-3 bg-white hover:bg-purple-50 text-purple-800 border border-purple-300 rounded-lg text-xs font-bold transition cursor-pointer"
                  title="Dán nhanh nhiều dòng từ Excel / Zalo"
                >
                  <ClipboardPaste size={14} />
                  <span className="hidden md:inline">Dán nhiều dòng</span>
                </button>
              </div>
            </div>

            {/* Thanh Xem Trước Trực Tiếp (Live Preview) 14. Tổng Tiền Thực Thu */}
            {ckDriverInput.trim() !== '' && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                {matchedPreviewDriver ? (
                  <div className="inline-flex flex-wrap items-center gap-2 px-3 py-1 rounded-lg bg-white border border-purple-200 shadow-2xs">
                    <span className="text-emerald-700 font-bold flex items-center gap-1">
                      <CheckCircle2 size={13} /> Khớp xe{' '}
                      <strong className="font-mono text-slate-900">{matchedPreviewDriver.soHieuXe}</strong> ({matchedPreviewDriver.hoTenMaNhanVien})
                    </span>
                    <span className="text-slate-300">|</span>
                    <span className="text-slate-600">
                      14. Thực thu gốc:{' '}
                      <strong className="font-mono text-slate-900">
                        {formatMoney(matchedPreviewDriver.tongTienThucThuGoc)}
                      </strong>
                    </span>
                    <span className="text-slate-400">➔</span>
                    <span className="text-slate-700">
                      Sau điều chỉnh ({ckSoTien >= 0 ? `+${formatMoney(ckSoTien)}` : formatMoney(ckSoTien)}):{' '}
                      <strong className="font-mono text-purple-800 bg-purple-100 px-1.5 py-0.5 rounded">
                        {formatMoney(Number(matchedPreviewDriver.tongTienThucThuGoc || 0) + Number(ckSoTien || 0))}
                      </strong>
                    </span>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-medium">
                    <AlertCircle size={13} className="text-amber-600 shrink-0" />
                    <span>
                      Chưa tìm thấy lái xe <strong>&ldquo;{ckDriverInput.trim()}&rdquo;</strong> trong ShiftWorks ca {formatDateOnlyVN(caDoiSoat)}. Bạn vẫn có thể lưu trước, hệ thống sẽ tự khớp khi có ca xe.
                    </span>
                  </div>
                )}
              </div>
            )}
          </form>
        )}
      </div>

      {/* 3. Main Data Table */}
      <div className="flex-1 min-h-0 overflow-auto bg-white">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-500 gap-3">
            <Loader2 size={32} className="animate-spin text-emerald-600" />
            <span className="text-xs font-bold">Đang tải dữ liệu {activeTab}...</span>
          </div>
        ) : errorMessage ? (
          <div className="m-6 p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
            <AlertCircle size={16} className="text-rose-600 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        ) : data.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-400 gap-2">
            <ClipboardList size={40} className="stroke-1 text-slate-300" />
            <span className="text-xs font-semibold">
              {activeTab === 'chuyen-khoan-du-thieu'
                ? `Chưa có điều chỉnh Chuyển khoản dư - thiếu nào trong ca ${formatDateOnlyVN(caDoiSoat)}.`
                : `Không có dữ liệu ${activeTab} trong ca ${caDoiSoat}.`}
            </span>
            {activeTab === 'chuyen-khoan-du-thieu' && (
              <span className="text-[11px] text-slate-400">
                Chọn lái xe trên thanh nhập nhanh ở trên (VD: HUỲNH VĂN HIẾU - RG3410 với -10.000) để điều chỉnh 14. Tổng tiền thực thu.
              </span>
            )}
          </div>
        ) : (
          <table className="w-full text-left text-xs text-slate-800 border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-100 text-[11px] font-extrabold text-slate-700 uppercase tracking-wider border-b border-slate-200 shadow-2xs">
              {activeTab === 'shiftworks' && (
                <tr>
                  <th className="py-2.5 px-3 whitespace-nowrap">STT</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap" title="Ranking = Doanh Thu Tổng Tháng + Doanh Thu Thực Tế">Ranking</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Số Hiệu Xe</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Họ Tên - Mã Nhân Viên</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Doanh Thu Tổng Tháng</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">6. Doanh Thu Thực Tế</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">30. Trừ Khác</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">33. Truy Thu Khác</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">14. Tổng Tiền Thực Thu</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap" title="= 26. Về ví GSM + Tip + 40. Về ví VNPAY (Tổng Hợp DT) → ánh xạ [walletGSM]">26. Về Ví GSM + Tip</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap" title="Ánh xạ sang cột [discountGSM] khi Nhập Phiếu Checker">28. Trừ KM GSM</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap" title="Ánh xạ sang cột [discountNT] khi Nhập Phiếu Checker">29. Trừ KM App KH</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">42. Hình Thức Lương</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">52. Tiền Xăng</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">37. Trả Trước Trả Sau</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">createdAt</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">qrContext</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">qrUrl</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">bank_Id</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">area</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Thao Tác</th>
                </tr>
              )}

              {activeTab === 'contracts' && (
                <tr>
                  <th className="py-2.5 px-3 whitespace-nowrap">STT</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Số Hiệu Xe</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Họ Tên - Mã NV</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Lộ Trình Hợp Đồng</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Giá HĐ Đăng Ký</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">KM - Giờ Chờ QĐ</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">KM - Giờ Chờ Vượt</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Tổng Truy Thu</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Tổng Giảm Trừ</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">DT Thực Tế</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">CreatedAt</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Thao Tác</th>
                </tr>
              )}

              {activeTab === 'trips' && (
                <tr>
                  <th className="py-2.5 px-3 whitespace-nowrap">STT</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Số Hiệu</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Biển Số</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Họ Tên - Mã NV</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Ngày Giờ Đón</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Ngày Giờ Trả</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">KM Khách</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Doanh Thu TT</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Điểm Đi</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Điểm Đến</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Loại Cuốc</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">CreatedAt</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Thao Tác</th>
                </tr>
              )}

              {activeTab === 'chuyen-khoan-du-thieu' && (
                <tr>
                  <th className="py-2.5 px-3 whitespace-nowrap">STT</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Số Hiệu Xe</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Họ Tên - Mã Nhân Viên</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">Trạng Thái Khớp Ca</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">14. Thực Thu Gốc</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">CK Dư (-) / Thiếu (+)</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">14. Tổng Tiền Thực Thu Mới</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Ghi Chú</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Người Nhập / Cập Nhật</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Thao Tác</th>
                </tr>
              )}
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((row, idx) => {
                const rowNum = (page - 1) * pageSize + idx + 1;

                if (activeTab === 'shiftworks') {
                  const ckAdj = Number(row.chuyenKhoanDuThieu || 0);
                  const quickSlipUrl = buildQuickSlipUrl(row.hoTenMaNhanVien);
                  const quickSlipV2Url = buildQuickSlipV2Url(row.hoTenMaNhanVien);
                  return (
                    <tr
                      key={row.id || idx}
                      className={`hover:bg-slate-50 transition-colors group cursor-pointer ${
                        ckAdj !== 0 ? 'bg-purple-50/35' : ''
                      }`}
                      onClick={() => setSelectedRow(row)}
                    >
                      <td className="py-2 px-3 text-slate-400 font-mono text-[11px]">{rowNum}</td>
                      <td className="py-2 px-3 text-center">
                        <span
                          className={`inline-flex items-center justify-center px-2 py-0.5 rounded-md text-[11px] font-black ${
                            row.ranking <= 3
                              ? 'bg-amber-100 text-amber-900 border border-amber-300 font-mono shadow-2xs'
                              : 'bg-slate-100 text-slate-700 font-mono'
                          }`}
                        >
                          #{row.ranking}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-bold text-slate-900 font-mono">{row.soHieuXe || '-'}</td>
                      <td className="py-2 px-3 font-semibold text-slate-800 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <span>{row.hoTenMaNhanVien || '-'}</span>
                          {quickSlipUrl && (
                            <a
                              href={quickSlipUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center justify-center p-1 rounded-md text-emerald-600 hover:text-emerald-800 hover:bg-emerald-50 border border-transparent hover:border-emerald-200 transition"
                              title={`Mở xem nhanh phiếu Checker (v1 - taxinamthang.com): ${row.hoTenMaNhanVien}`}
                            >
                              <ExternalLink size={13} />
                            </a>
                          )}
                          {quickSlipV2Url && (
                            <a
                              href={quickSlipV2Url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center justify-center gap-0.5 px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white border border-indigo-200 transition text-[10px] font-black"
                              title={`Xem Phiếu Checker (v2) ca ${formatDateOnlyVN(caDoiSoat)}: ${row.hoTenMaNhanVien}`}
                            >
                              <ExternalLink size={11} />
                              <span>v2</span>
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="py-2 px-3 text-right font-bold text-blue-800 whitespace-nowrap font-mono">
                        {formatMoney(row.doanhThuTongThang)}
                      </td>
                      <td className="py-2 px-3 text-right font-black text-emerald-700 whitespace-nowrap font-mono">
                        {formatMoney(row.doanhThuThucTe)}
                      </td>
                      <td className="py-2 px-3 text-right text-rose-700 font-medium whitespace-nowrap font-mono">
                        {formatMoney(row.truKhac ?? row.tongKhoanTru)}
                      </td>
                      <td className="py-2 px-3 text-right text-amber-700 font-medium whitespace-nowrap font-mono">
                        {formatMoney(row.truyThuKhac ?? row.tongKhoanTruyThu)}
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <div className={`font-black font-mono ${Number(row.tongTienThucThu ?? 0) < 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                          {formatMoney(row.tongTienThucThu)}
                        </div>
                        {ckAdj !== 0 && (
                          <div
                            className={`text-[10px] font-mono font-bold ${
                              ckAdj < 0 ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                            title={`Thực thu gốc: ${formatMoney(row.tongTienThucThuGoc)} | Chuyển khoản dư/thiếu: ${ckAdj > 0 ? '+' : ''}${formatMoney(ckAdj)}${row.ghiChuChuyenKhoan ? ` (${row.ghiChuChuyenKhoan})` : ''}`}
                          >
                            Gốc {formatMoney(row.tongTienThucThuGoc)} ({ckAdj > 0 ? '+' : ''}
                            {formatMoney(ckAdj)})
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right text-slate-700 font-medium whitespace-nowrap font-mono">
                        <div>{formatMoney(row.veViGsmTipGsm)}</div>
                        {Number(row.veViVnpay || 0) > 0 && (
                          <div
                            className="text-[10px] font-mono text-purple-700 font-semibold"
                            title={`26. Về ví GSM + Tip: ${formatMoney(row.veViGsmTipGsmGoc)} | 40. Về ví VNPAY: ${formatMoney(row.veViVnpay)}`}
                          >
                            +VNPAY {formatMoney(row.veViVnpay)}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right text-rose-700 font-medium whitespace-nowrap font-mono">
                        {formatMoney(row.truKhuyenMaiGsm)}
                      </td>
                      <td className="py-2 px-3 text-right text-slate-700 font-medium whitespace-nowrap font-mono">
                        {formatMoney((row as any).truKhuyenMaiAppKhach ?? row.truAppKhachHang)}
                      </td>
                      <td className="py-2 px-3 text-center">
                        {row.hinhThucLuong ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-200">
                            {row.hinhThucLuong}
                          </span>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="py-2 px-3 text-right text-slate-600 whitespace-nowrap font-mono">
                        {formatMoney(row.tienXang)}
                      </td>
                      <td className="py-2 px-3 text-right text-slate-600 whitespace-nowrap font-mono">
                        {formatMoney(row.traTruocTraSau)}
                      </td>
                      <td className="py-2 px-3 text-slate-500 font-mono text-[11px] whitespace-nowrap">
                        {row.createdAt ? formatDateTimeWithSecondsVN(row.createdAt) : '-'}
                      </td>
                      <td
                        className={`py-2 px-3 font-mono text-[11px] whitespace-nowrap ${
                          row.qrContext
                            ? 'text-left text-slate-700 font-medium'
                            : 'text-center text-slate-300'
                        }`}
                      >
                        {row.qrContext || '-'}
                      </td>
                      <td className="py-2 px-3 text-center text-slate-300 font-mono text-[11px]">
                        {row.qrUrl || '-'}
                      </td>
                      <td className="py-2 px-3 text-center text-slate-300 font-mono text-[11px]">
                        {row.bank_Id || '-'}
                      </td>
                      <td className="py-2 px-3 text-center text-slate-300 font-mono text-[11px]">
                        {row.area || '-'}
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1">
                          {quickSlipUrl && (
                            <a
                              href={quickSlipUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="p-1 rounded-lg text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 transition"
                              title={`Mở xem nhanh phiếu Checker (v1): ${row.hoTenMaNhanVien}`}
                            >
                              <ExternalLink size={14} />
                            </a>
                          )}
                          {quickSlipV2Url && (
                            <a
                              href={quickSlipV2Url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white border border-indigo-200 transition text-[10px] font-black"
                              title={`Xem Phiếu Checker (v2) ca ${formatDateOnlyVN(caDoiSoat)}: ${row.hoTenMaNhanVien}`}
                            >
                              <ExternalLink size={11} />
                              <span>v2</span>
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedRow(row);
                            }}
                            className="p-1 rounded-lg text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 transition"
                            title="Xem chi tiết"
                          >
                            <Eye size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                } else if (activeTab === 'chuyen-khoan-du-thieu') {
                  const isDu = Number(row.soTien || 0) < 0;
                  return (
                    <tr
                      key={row.id || idx}
                      className={`hover:bg-purple-50/40 transition-colors ${
                        editingCkId === row.id ? 'bg-purple-50' : ''
                      }`}
                    >
                      <td className="py-2.5 px-3 text-slate-400 font-mono text-[11px]">{rowNum}</td>
                      <td className="py-2.5 px-3 font-bold text-slate-900 font-mono whitespace-nowrap">
                        {row.soHieuXeMatched || row.soHieuXe || '-'}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap">
                        {row.hoTenMaNhanVienMatched || row.hoTenMaNhanVien}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {row.isMatched ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300">
                            <CheckCircle2 size={11} className="text-emerald-600" /> Đã khớp ShiftWorks
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-300">
                            <AlertCircle size={11} className="text-amber-600" /> Chưa khớp ca xe
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-slate-600 font-mono whitespace-nowrap">
                        {row.tongTienThucThuGoc != null ? formatMoney(row.tongTienThucThuGoc) : '-'}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md font-mono font-black text-xs border ${
                            isDu
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-rose-50 text-rose-800 border-rose-200'
                          }`}
                        >
                          {row.soTien > 0 ? `+${formatMoney(row.soTien)}` : formatMoney(row.soTien)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-black text-slate-900 font-mono whitespace-nowrap">
                        {row.tongTienThucThuSau != null ? formatMoney(row.tongTienThucThuSau) : '-'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 max-w-[240px] truncate" title={row.ghiChu || ''}>
                        {row.ghiChu || '-'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 text-[11px] whitespace-nowrap">
                        <span className="font-semibold text-slate-700">{row.nguoiTao || '-'}</span>
                        {row.ngayCapNhat && (
                          <span className="font-mono text-slate-400 ml-1.5">
                            ({formatDateTimeWithSecondsVN(row.ngayCapNhat)})
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCkId(row.id);
                              setCkDriverInput(row.hoTenMaNhanVienMatched || row.hoTenMaNhanVien || '');
                              setCkSoHieuXe(row.soHieuXeMatched || row.soHieuXe || '');
                              setCkSoTien(Number(row.soTien || 0));
                              setCkGhiChu(row.ghiChu || '');
                            }}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-purple-700 hover:bg-purple-50 transition cursor-pointer"
                            title="Sửa số tiền / ghi chú"
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCkRow(row)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 transition cursor-pointer"
                            title="Xóa điều chỉnh"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                } else if (activeTab === 'contracts') {
                  return (
                    <tr
                      key={row.id || idx}
                      className="hover:bg-slate-50 transition-colors group cursor-pointer"
                      onClick={() => setSelectedRow(row)}
                    >
                      <td className="py-2 px-3 text-slate-400 font-mono text-[11px]">{rowNum}</td>
                      <td className="py-2 px-3 font-bold text-slate-900 font-mono">{row.soHieuXe || row.soTai || '-'}</td>
                      <td className="py-2 px-3 font-medium text-slate-900 whitespace-nowrap">
                        {row.hoTenMaNhanVien || row.hoTen || '-'}
                      </td>
                      <td className="py-2 px-3 text-slate-600 text-[11px] max-w-[240px] truncate" title={row.loTrinhHopDong || ''}>
                        {row.loTrinhHopDong || (row.diemDon ? `${row.diemDon} → ${row.diemTra || ''}` : '-')}
                      </td>
                      <td className="py-2 px-3 text-right font-bold text-slate-900 whitespace-nowrap">
                        {formatMoney(row.giaHopDongDangKy ?? row.giaHopDong)}
                      </td>
                      <td className="py-2 px-3 text-center text-slate-600 text-[11px] whitespace-nowrap">
                        {row.kmGioChoQuyDinh || '-'}
                      </td>
                      <td className="py-2 px-3 text-center text-slate-600 text-[11px] whitespace-nowrap">
                        {row.kmGioChoVuot || '-'}
                      </td>
                      <td className="py-2 px-3 text-right font-semibold text-amber-700 whitespace-nowrap">
                        {formatMoney(row.tongTruyThu)}
                      </td>
                      <td className="py-2 px-3 text-right font-semibold text-rose-700 whitespace-nowrap">
                        {formatMoney(row.tongGiamTru ?? row.tienKhuyenMai)}
                      </td>
                      <td className="py-2 px-3 text-right font-black text-emerald-700 whitespace-nowrap">
                        {formatMoney(row.doanhThuThucTe)}
                      </td>
                      <td className="py-2 px-3 text-slate-400 font-mono text-[11px] whitespace-nowrap">
                        {formatDateTimeWithSecondsVN(row.createdAt || caDoiSoat)}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedRow(row);
                          }}
                          className="p-1 rounded-lg text-slate-400 hover:text-blue-700 hover:bg-blue-50 transition"
                          title="Xem chi tiết"
                        >
                          <Eye size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                } else {
                  return (
                    <tr
                      key={row.id || idx}
                      className="hover:bg-slate-50 transition-colors group cursor-pointer"
                      onClick={() => setSelectedRow(row)}
                    >
                      <td className="py-2 px-3 text-slate-400 font-mono text-[11px]">{rowNum}</td>
                      <td className="py-2 px-3 font-bold text-slate-900 font-mono">{row.soHieu || row.soHieuXe || '-'}</td>
                      <td className="py-2 px-3 font-semibold text-slate-700 font-mono">{row.bienSo || '-'}</td>
                      <td className="py-2 px-3 font-medium text-slate-900 whitespace-nowrap">
                        {row.hoTenMaNhanVien || row.hoTenTaiXeResolved || row.hoTenTaiXe || '-'}
                      </td>
                      <td className="py-2 px-3 text-slate-500 font-mono text-[11px] whitespace-nowrap">
                        {row.batDau ? formatDateTimeVN(row.batDau) : '-'}
                      </td>
                      <td className="py-2 px-3 text-slate-500 font-mono text-[11px] whitespace-nowrap">
                        {row.ketThuc ? formatDateTimeVN(row.ketThuc) : '-'}
                      </td>
                      <td className="py-2 px-3 text-right font-semibold text-slate-800">
                        {row.kmCoKhach != null ? `${Number(row.kmCoKhach).toLocaleString('vi-VN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} km` : '-'}
                      </td>
                      <td className="py-2 px-3 text-right font-black text-emerald-700 whitespace-nowrap">
                        {formatMoney(row.doanhThuThucTe ?? row.thanhTien)}
                      </td>
                      <td className="py-2 px-3 text-slate-600 text-[11px] max-w-[180px] truncate" title={row.diemDau || row.diemDi || ''}>
                        {row.diemDau || row.diemDi || '-'}
                      </td>
                      <td className="py-2 px-3 text-slate-600 text-[11px] max-w-[180px] truncate" title={row.diemCuoi || row.diemDen || ''}>
                        {row.diemCuoi || row.diemDen || '-'}
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${
                            (row.loaiCuocDisplay || row.loaiCuoc) === 'Xanh SM'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : (row.loaiCuocDisplay || row.loaiCuoc) === 'APP KHÁCH HÀNG'
                              ? 'bg-blue-50 text-blue-800 border-blue-300'
                              : (row.loaiCuocDisplay || row.loaiCuoc) === 'VNPAY'
                              ? 'bg-purple-50 text-purple-800 border-purple-300'
                              : 'bg-slate-100 text-slate-800 border-slate-200'
                          }`}
                        >
                          {row.loaiCuocDisplay || row.loaiCuoc || 'CUỐC LẺ'}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-slate-400 font-mono text-[11px] whitespace-nowrap">
                        {formatDateTimeWithSecondsVN(row.createdAt || caDoiSoat)}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedRow(row);
                          }}
                          className="p-1 rounded-lg text-slate-400 hover:text-amber-700 hover:bg-amber-50 transition"
                          title="Xem chi tiết"
                        >
                          <Eye size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                }
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* 4. Pagination Footer */}
      <div className="bg-white border-t border-slate-200 px-4 py-2.5 shrink-0 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
        <div className="flex items-center gap-2">
          <span>
            Hiển thị <strong>{total === 0 ? 0 : (page - 1) * pageSize + 1}</strong> -{' '}
            <strong>{Math.min(page * pageSize, total)}</strong> trong tổng số <strong>{total.toLocaleString('vi-VN')}</strong> bản ghi
          </span>
          <span className="text-slate-300">•</span>
          <div className="flex items-center gap-1.5">
            <span>Dòng/trang:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="bg-slate-100 border border-slate-300 rounded px-1.5 py-0.5 text-xs font-semibold focus:outline-hidden"
            >
              <option value={20}>20</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={200}>200</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPage(1)}
            disabled={page <= 1}
            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 transition"
            title="Trang đầu"
          >
            <ChevronsLeft size={14} />
          </button>
          <button
            type="button"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1}
            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 transition"
            title="Trang trước"
          >
            <ChevronLeft size={14} />
          </button>
          <span className="px-3 py-1 font-bold text-slate-800">
            {page} / {totalPages}
          </span>
          <button
            type="button"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={page >= totalPages}
            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 transition"
            title="Trang sau"
          >
            <ChevronRight size={14} />
          </button>
          <button
            type="button"
            onClick={() => setPage(totalPages)}
            disabled={page >= totalPages}
            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 transition"
            title="Trang cuối"
          >
            <ChevronsRight size={14} />
          </button>
        </div>
      </div>

      {/* 5. Detail Modal Popup */}
      {selectedRow && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-lg w-full max-h-[85vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Tag size={16} className="text-emerald-400" />
                <h3 className="text-sm font-bold">
                  Chi Tiết Bản Ghi: {activeTab === 'shiftworks' ? 'ShiftWorks' : activeTab.toUpperCase()}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRow(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 overflow-auto flex-1 text-xs space-y-2.5 divide-y divide-slate-100">
              {Object.entries(selectedRow).map(([k, v]) => {
                let label = k;
                if (activeTab === 'shiftworks') {
                  const labelMap: Record<string, string> = {
                    soHieuXe: 'Số hiệu xe',
                    hoTenMaNhanVien: 'Họ tên - mã nhân viên',
                    maNhanVien: 'Mã nhân viên',
                    doanhThuTongThang: 'Doanh thu tổng tháng (từ ngày 01 đến ngày đối soát)',
                    doanhThuThangTruoc: 'Doanh thu lũy kế trước ca (từ ngày 01 đến ngày đối soát - 1)',
                    doanhThuThucTe: '6. DOANH THU THỰC TẾ',
                    qrContext: 'qrContext',
                    truKhac: '30. Trừ khác',
                    tongKhoanTru: '30. Trừ khác',
                    truyThuKhac: '33. Truy thu khác',
                    tongKhoanTruyThu: '33. Truy thu khác',
                    tongTienThucThuGoc: '14. Thực thu gốc (trước CK dư/thiếu)',
                    chuyenKhoanDuThieu: 'Chuyển khoản dư (-) / thiếu (+)',
                    ghiChuChuyenKhoan: 'Ghi chú Chuyển khoản dư - thiếu',
                    tongTienThucThu: '14. Tổng tiền thực thu (sau điều chỉnh)',
                    veViGsmTipGsm: '26. Về ví GSM + Tip (+ 40. Về ví VNPAY)',
                    veViGsmTipGsmGoc: '26. Về ví GSM + Tip (gốc)',
                    veViVnpay: '40. Về ví VNPAY',
                    truKhuyenMaiGsm: '28. Trừ KM GSM ([discountGSM])',
                    truAppKhachHang: '29. Trừ KM App KH ([discountNT])',
                    bank_Id: 'bank_Id',
                    createdAt: 'createdAt',
                    hinhThucLuong: '42. Hình thức lương',
                    area: 'area',
                    ranking: 'Ranking (Doanh thu tổng tháng + Doanh thu thực tế)',
                    tienXang: '52. Tiền Xăng',
                    traTruocTraSau: '37. Trả Trước Trả Sau',
                  };
                  label = labelMap[k] || k;
                } else if (activeTab === 'contracts') {
                  const contractLabelMap: Record<string, string> = {
                    soHieuXe: 'Số hiệu xe',
                    soTai: 'Số hiệu xe',
                    bienKiemSoat: 'Biển số xe',
                    hoTenMaNhanVien: 'Họ tên - mã nhân viên',
                    loTrinhHopDong: 'Lộ trình hợp đồng (Điểm đăng ký -> Điểm kết thúc)',
                    diemDon: 'Điểm đăng ký / đón',
                    diemTra: 'Điểm kết thúc / trả',
                    giaHopDongDangKy: 'Giá hợp đồng đăng ký',
                    giaHopDong: 'Giá hợp đồng đăng ký',
                    kmGioChoQuyDinh: 'Km - giờ chờ quy định',
                    kmGioChoVuot: 'Km - giờ chờ vượt',
                    kmVuot: 'Km vượt',
                    phutChoVuot: 'Phút chờ vượt',
                    tongTruyThu: 'Tổng truy thu hợp đồng',
                    tongGiamTru: 'Tổng giảm trừ hợp đồng',
                    tienKhuyenMai: 'Khuyến mãi / Giảm trừ',
                    doanhThuThucTe: 'Doanh thu thực tế từ hợp đồng',
                    createdAt: 'createdAt',
                  };
                  label = contractLabelMap[k] || k;
                } else if (activeTab === 'trips') {
                  const tripLabelMap: Record<string, string> = {
                    soHieuXe: 'Số hiệu xe',
                    soHieu: 'Số hiệu xe',
                    bienSo: 'Biển số xe',
                    hoTenMaNhanVien: 'Họ tên - mã nhân viên',
                    hoTenTaiXeResolved: 'Tên lái xe',
                    maTaiXeResolved: 'Mã số nhân viên',
                    ngayGioDon: 'Ngày giờ đón khách',
                    batDau: 'Thời gian đón',
                    ngayGioTra: 'Ngày giờ trả khách',
                    ketThuc: 'Thời gian trả',
                    kmCoKhach: 'Km có khách',
                    doanhThuThucTe: 'Doanh thu thực tế',
                    thanhTien: 'Tiền đồng hồ',
                    thucThu: 'Tiền thực thu',
                    diemDi: 'Điểm đi',
                    diemDau: 'Điểm đi',
                    diemDen: 'Điểm đến',
                    diemCuoi: 'Điểm đến',
                    loaiCuocDisplay: 'Loại cuốc',
                    loaiCuoc: 'Loại cuốc',
                    createdAt: 'createdAt',
                    areas: 'areas',
                  };
                  label = tripLabelMap[k] || k;
                }

                const isMoney = [
                  'doanhThuTongThang',
                  'doanhThuThangTruoc',
                  'doanhThuThucTe',
                  'tongKhoanTru',
                  'tongKhoanTruyThu',
                  'tongTienThucThuGoc',
                  'chuyenKhoanDuThieu',
                  'tongTienThucThu',
                  'veViGsmTipGsm',
                  'veViGsmTipGsmGoc',
                  'veViVnpay',
                  'truKhuyenMaiGsm',
                  'truAppKhachHang',
                  'tienXang',
                  'traTruocTraSau',
                  'giaHopDong',
                  'giaHopDongDangKy',
                  'tongTruyThu',
                  'tongGiamTru',
                  'thanhTien',
                  'thucThu',
                  'soTien',
                ].includes(k);

                const isDateField = [
                  'createdAt',
                  'ngayGioDon',
                  'batDau',
                  'ngayGioTra',
                  'ketThuc',
                  'ngayTao',
                  'ngayCapNhat',
                ].includes(k);

                const displayVal =
                  v == null || v === ''
                    ? '-'
                    : isMoney
                    ? formatMoney(v as number)
                    : isDateField
                    ? formatDateTimeWithSecondsVN(String(v))
                    : typeof v === 'boolean'
                    ? v
                      ? 'Có'
                      : 'Không'
                    : String(v);

                return (
                  <div key={k} className="pt-2 first:pt-0 flex items-start justify-between gap-3">
                    <span className="font-bold text-slate-500 uppercase tracking-wider text-[10px]">
                      {label}
                    </span>
                    <span className="font-semibold text-slate-900 text-right break-all">
                      {displayVal}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 flex-wrap">
              {activeTab === 'shiftworks' && buildQuickSlipUrl(selectedRow?.hoTenMaNhanVien) ? (
                <div className="inline-flex items-center gap-2 flex-wrap">
                  <a
                    href={buildQuickSlipUrl(selectedRow?.hoTenMaNhanVien)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs transition shadow-2xs"
                    title={`Mở xem nhanh phiếu Checker (v1) của ${selectedRow?.hoTenMaNhanVien}`}
                  >
                    <ExternalLink size={14} />
                    <span>Xem phiếu lái xe</span>
                  </a>
                  {buildQuickSlipV2Url(selectedRow?.hoTenMaNhanVien) && (
                    <a
                      href={buildQuickSlipV2Url(selectedRow?.hoTenMaNhanVien)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs transition shadow-2xs"
                      title={`Xem Phiếu Checker (v2) ca ${formatDateOnlyVN(caDoiSoat)} của ${selectedRow?.hoTenMaNhanVien}`}
                    >
                      <ExternalLink size={14} />
                      <span>Xem phiếu v2</span>
                    </a>
                  )}
                </div>
              ) : (
                <div />
              )}
              <button
                type="button"
                onClick={() => setSelectedRow(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl font-bold text-xs transition cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5b. Modal Dán Nhanh Nhiều Dòng Chuyển Khoản Dư - Thiếu */}
      {isBulkCkModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-purple-200 max-w-xl w-full flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="px-5 py-4 bg-purple-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ClipboardPaste size={17} className="text-purple-300" />
                <h3 className="text-sm font-bold">
                  Dán Nhanh Nhiều Dòng Chuyển Khoản Dư - Thiếu (Ca {formatDateOnlyVN(caDoiSoat)})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsBulkCkModalOpen(false)}
                className="p-1 rounded-lg text-purple-200 hover:text-white hover:bg-purple-800 transition cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <div className="bg-purple-50 border border-purple-200 rounded-xl p-3 text-purple-900 space-y-1">
                <div className="font-bold">Hỗ trợ dán trực tiếp từ Excel hoặc tin nhắn (mỗi lái xe 1 dòng):</div>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px] font-mono text-purple-800">
                  <li>HUỲNH VĂN HIẾU - RG3410 (-10.000)</li>
                  <li>HUỲNH VĂN HIẾU - RG3410 -10.000</li>
                  <li>LÝ VĂN NHI - RG3713 +20.000</li>
                  <li>Copy 2 cột từ Excel: Họ tên - Mã NV [Tab] Số tiền</li>
                </ul>
              </div>

              <textarea
                rows={8}
                value={bulkCkText}
                onChange={(e) => setBulkCkText(e.target.value)}
                placeholder={`HUỲNH VĂN HIẾU - RG3410 (-10.000)\nLÝ VĂN NHI - RG3713 15.000`}
                className="w-full p-3 text-xs font-mono bg-white border border-slate-300 rounded-xl text-slate-900 placeholder-slate-400 focus:outline-hidden focus:border-purple-600 focus:ring-2 focus:ring-purple-500/20"
              />
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsBulkCkModalOpen(false)}
                className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl font-bold text-xs transition cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isSavingBulkCk}
                onClick={handleSaveBulkCk}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-purple-700 hover:bg-purple-800 text-white rounded-xl font-bold text-xs transition cursor-pointer disabled:opacity-50"
              >
                {isSavingBulkCk ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                <span>Lưu tất cả</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Popup Đang Xử Lý Nhập Phiếu Checker & Đếm Số Giây Thời Gian Thực */}
      {syncProgressModal && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl shadow-2xl border border-emerald-200 max-w-md w-full overflow-hidden">
            {/* Header */}
            <div className="bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 px-5 py-4 text-white flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                <RefreshCw size={22} className="animate-spin text-white" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-100">
                  Hệ thống đang xử lý tác vụ
                </div>
                <h3 className="text-base font-extrabold truncate">{syncProgressModal.title}</h3>
              </div>
            </div>

            {/* Body */}
            <div className="p-5 space-y-4">
              {/* Đồng hồ đếm số giây */}
              <div className="bg-slate-900 text-white rounded-2xl px-5 py-4 flex items-center justify-between shadow-inner border border-slate-800">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <Clock size={13} className="text-emerald-400 animate-pulse" />
                    Thời gian đang xử lý
                  </div>
                  <div className="text-xs text-slate-300 mt-0.5 font-medium">
                    Đếm giây trực tiếp đến khi hoàn tất
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-mono text-3xl font-black text-emerald-400 tracking-tight tabular-nums">
                    {(syncElapsedMs / 1000).toFixed(1)}
                    <span className="text-base font-bold text-emerald-300 ml-1">giây</span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                    {String(Math.floor(syncElapsedMs / 60000)).padStart(2, '0')}:
                    {String(Math.floor((syncElapsedMs % 60000) / 1000)).padStart(2, '0')}.
                    {Math.floor((syncElapsedMs % 1000) / 100)}
                  </div>
                </div>
              </div>

              {/* Thông tin ca & phạm vi */}
              <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium">Nguồn dữ liệu:</span>
                  <span className="font-bold text-slate-800 text-right">{syncProgressModal.sourceLabel}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium">Đơn vị / Khu vực:</span>
                  <span className="font-bold text-emerald-700 text-right">{syncProgressModal.companyLabel}</span>
                </div>
                {caDoiSoat && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-medium">Ca kinh doanh:</span>
                    <span className="font-bold text-slate-800 text-right">{formatDateOnlyVN(caDoiSoat)}</span>
                  </div>
                )}
              </div>

              {/* Tiến trình hiện tại */}
              <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-xl bg-emerald-50/80 border border-emerald-200 text-emerald-900 text-xs font-semibold">
                <Loader2 size={16} className="animate-spin text-emerald-600 shrink-0 mt-0.5" />
                <div className="leading-relaxed">{syncProgressModal.stepText}</div>
              </div>

              <p className="text-[11px] text-center text-slate-400 font-medium">
                Vui lòng giữ nguyên màn hình, cửa sổ sẽ tự động đóng ngay khi hoàn tất.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
