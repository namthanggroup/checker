'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowLeftRight,
  Layers,
  Trash2,
  Loader2,
  RefreshCw,
  Clock,
  CheckCircle2,
  AlertCircle,
  Plus,
  Pencil,
  Check,
  X,
  ClipboardPaste,
  Search,
} from 'lucide-react';
import { TaiKhoanRecord } from '@/types/quanly';
import { formatDateOnlyVN } from '@/lib/dateTimeUtils';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { removeVietnameseTones } from '@/components/ui/SearchableSelect';
import { normalizeDriverCode, normalizeDriverDisplayText } from '@/lib/driverCodeNormalizer';
import { getCompanyNameById, resolveCompanyIdFromUser } from '@/lib/companyScope';

interface TongHopPhieuV2ControlsProps {
  currentUser?: TaiKhoanRecord | null;
  caDoiSoat: string;
  selectedKhuVuc?: string;
  onAfterImport?: () => void;
}

/**
 * Tạo link mở nhanh trang xem Phiếu Checker (v2) trực tiếp cho từng dòng lái xe trên Tổng Hợp DT
 */
export function buildQuickSlipV2UrlForTongHopRow(row: any, caDoiSoat?: string | null): string | null {
  if (!row || !caDoiSoat) return null;
  if (String(row.loaiHinhChecker || '').trim().toUpperCase() === 'KHÔNG CHECKER') return null;
  const trangThaiCa = String(row.trangThaiCa || '').trim().toUpperCase();
  if (trangThaiCa === 'XUỐNG CA' || trangThaiCa === 'XUONG_CA') return null;

  const normMaTaiXe = normalizeDriverCode(row.maTaiXe);
  const rawHoTenMaNV =
    row.hoTenMaNhanVien ||
    row.laiXeDisplay ||
    (row.hoTenTaiXe ? (normMaTaiXe ? `${row.hoTenTaiXe} - ${normMaTaiXe}` : row.hoTenTaiXe) : '');
  const hoTenMaNV = normalizeDriverDisplayText(rawHoTenMaNV).trim();

  if (!hoTenMaNV || hoTenMaNV === '-' || hoTenMaNV === '—') return null;
  const upper = hoTenMaNV.toUpperCase();
  if (
    upper.includes('XUỐNG CA') ||
    upper.includes('KHÔNG TÌM ĐƯỢC') ||
    upper.includes('CHƯA PHÂN CÔNG') ||
    upper.includes('CHƯA CÓ LÁI XE')
  ) {
    return null;
  }

  return `/phieu-checker-v2?userId=${encodeURIComponent(hoTenMaNV)}&date=${encodeURIComponent(caDoiSoat)}`;
}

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

function resolvePhieuV2Scope(
  currentUser?: TaiKhoanRecord | null,
  selectedKhuVuc?: string
): { congTyId: number | null; khuVuc: string; scopeLabel: string } {
  const isAdmin = currentUser?.vaiTro === 'ADMIN';
  if (!isAdmin) {
    const userCtyId = resolveCompanyIdFromUser(currentUser) ?? null;
    return {
      congTyId: userCtyId,
      khuVuc: 'ALL',
      scopeLabel: getCompanyNameById(userCtyId, currentUser?.tenCongTy) || 'Công ty được phân quyền',
    };
  }

  const kv = String(selectedKhuVuc || 'ALL').trim();
  if (!kv || kv === 'ALL') {
    return {
      congTyId: null,
      khuVuc: 'ALL',
      scopeLabel: 'Toàn hệ thống Nam Thắng Group',
    };
  }

  const kvNorm = removeVietnameseTones(kv).toLowerCase();
  let mappedCongTyId: number | null = null;
  if (kvNorm.includes('an giang') || kvNorm.includes('long xuyen') || kvNorm.includes('chau doc')) {
    mappedCongTyId = 1;
  } else if (kvNorm.includes('phu quoc')) {
    mappedCongTyId = 6;
  } else if (kvNorm.includes('rach gia') || kvNorm.includes('kien giang')) {
    mappedCongTyId = 2;
  } else if (kvNorm.includes('vinh long') || kvNorm.includes('can tho') || kvNorm.includes('tra vinh')) {
    mappedCongTyId = 3;
  } else if (kvNorm.includes('bac lieu') || kvNorm.includes('soc trang') || kvNorm.includes('hau giang')) {
    mappedCongTyId = 4;
  } else if (kvNorm.includes('ca mau') || kvNorm.includes('bao gia')) {
    mappedCongTyId = 5;
  }

  if (mappedCongTyId) {
    return {
      congTyId: mappedCongTyId,
      khuVuc: 'ALL',
      scopeLabel: getCompanyNameById(mappedCongTyId) || `Chi nhánh: ${kv}`,
    };
  }

  return {
    congTyId: null,
    khuVuc: kv,
    scopeLabel: `Chi nhánh: ${kv}`,
  };
}

export default function TongHopPhieuV2Controls({
  currentUser,
  caDoiSoat,
  selectedKhuVuc = 'ALL',
  onAfterImport,
}: TongHopPhieuV2ControlsProps) {
  const scope = useMemo(
    () => resolvePhieuV2Scope(currentUser, selectedKhuVuc),
    [currentUser, selectedKhuVuc]
  );

  // Trạng thái Nhập / Xóa Phiếu (v2)
  const [isImportingV2, setIsImportingV2] = useState(false);
  const [isDeletingV2, setIsDeletingV2] = useState(false);
  const [syncProgressModal, setSyncProgressModal] = useState<{
    title: string;
    sourceLabel: string;
    companyLabel: string;
    stepText: string;
    startedAt: number;
  } | null>(null);
  const [syncElapsedMs, setSyncElapsedMs] = useState(0);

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

  // Trạng thái Modal Chuyển khoản dư - thiếu
  const [ckCountBadge, setCkCountBadge] = useState(0);
  const [isCkModalOpen, setIsCkModalOpen] = useState(false);
  const [isLoadingCkList, setIsLoadingCkList] = useState(false);
  const [ckRows, setCkRows] = useState<any[]>([]);
  const [ckStats, setCkStats] = useState<any>({});
  const [ckDrivers, setCkDrivers] = useState<any[]>([]);
  const [ckSearch, setCkSearch] = useState('');

  const [editingCkId, setEditingCkId] = useState<number | null>(null);
  const [ckDriverInput, setCkDriverInput] = useState('');
  const [ckSoHieuXe, setCkSoHieuXe] = useState('');
  const [ckSoTien, setCkSoTien] = useState<number>(0);
  const [ckGhiChu, setCkGhiChu] = useState('');
  const [isSavingCk, setIsSavingCk] = useState(false);
  const [isDriverDropdownOpen, setIsDriverDropdownOpen] = useState(false);
  const [isBulkCkModalOpen, setIsBulkCkModalOpen] = useState(false);
  const [bulkCkText, setBulkCkText] = useState('');
  const [isSavingBulkCk, setIsSavingBulkCk] = useState(false);

  const formatMoney = (val?: number | null) => {
    if (val == null) return '0 ₫';
    return Number(val).toLocaleString('vi-VN') + ' ₫';
  };

  // Tải siêu nhẹ số lượng bản ghi CK Dư - Thiếu của ca (~3ms, không tính lại ShiftWorks)
  const fetchCkBadgeCount = useCallback(async () => {
    if (!caDoiSoat) {
      setCkCountBadge(0);
      return;
    }
    try {
      const params = new URLSearchParams({ caDoiSoat });
      if (scope.congTyId) params.set('congTyId', String(scope.congTyId));
      if (currentUser?.id) params.set('userId', String(currentUser.id));
      const headers: Record<string, string> = {};
      if (currentUser?.id) headers['x-user-id'] = String(currentUser.id);

      const res = await fetch(`/api/phieu-checker/chuyen-khoan-du-thieu?${params.toString()}`, {
        headers,
        cache: 'no-store',
      });
      const json = await res.json();
      if (json?.success && typeof json.count === 'number') {
        setCkCountBadge(json.count);
      }
    } catch {
      // Ignore badge fetch errors
    }
  }, [caDoiSoat, scope.congTyId, currentUser?.id]);

  useEffect(() => {
    fetchCkBadgeCount();
  }, [fetchCkBadgeCount]);

  // Tải danh sách chi tiết CK Dư - Thiếu + danh sách lái xe trong ca khi mở Modal
  const fetchCkModalData = useCallback(
    async (forceRefresh: boolean = false) => {
      if (!caDoiSoat) return;
      setIsLoadingCkList(true);
      try {
        const params = new URLSearchParams({
          tab: 'chuyen-khoan-du-thieu',
          caDoiSoat,
          khuVuc: scope.khuVuc,
          page: '1',
          pageSize: 'all',
        });
        if (forceRefresh) {
          params.set('refresh', '1');
          params.set('_t', String(Date.now()));
        }
        if (scope.congTyId) params.set('congTyId', String(scope.congTyId));
        if (currentUser?.id) params.set('userId', String(currentUser.id));

        const headers: Record<string, string> = {};
        if (currentUser?.id) headers['x-user-id'] = String(currentUser.id);

        const res = await fetch(`/api/phieu-checker?${params.toString()}`, {
          headers,
          cache: 'no-store',
        });
        const json = await res.json();
        if (json?.success) {
          const list = Array.isArray(json.data) ? json.data : [];
          setCkRows(list);
          setCkStats(json.stats || {});
          if (Array.isArray(json.drivers)) {
            setCkDrivers(json.drivers);
          }
          setCkCountBadge(json.total ?? list.length);
        }
      } catch (err) {
        console.warn('Lỗi tải danh sách CK Dư - Thiếu:', err);
      } finally {
        setIsLoadingCkList(false);
      }
    },
    [caDoiSoat, scope.khuVuc, scope.congTyId, currentUser?.id]
  );

  const handleOpenCkModal = () => {
    setIsCkModalOpen(true);
    fetchCkModalData(false);
  };

  const resetCkForm = () => {
    setEditingCkId(null);
    setCkDriverInput('');
    setCkSoHieuXe('');
    setCkSoTien(0);
    setCkGhiChu('');
    setIsDriverDropdownOpen(false);
  };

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

  const matchedPreviewDriver = useMemo(() => {
    const raw = ckDriverInput.replace(/[\u2010-\u2015\u2212]/g, '-').trim();
    if (!raw || ckDrivers.length === 0) return null;
    const normUpper = normalizeDriverDisplayText(raw.replace(/\s*-\s*/g, ' - ').replace(/\s+/g, ' ').toUpperCase());
    const dashMatch = raw.match(/-\s*([A-Za-z0-9_]{2,25})\s*$/);
    const compactCode = raw.replace(/[-.\s]/g, '').toUpperCase();
    const extractedMa = normalizeDriverCode(
      dashMatch ? dashMatch[1].toUpperCase() : /^[A-Z]{1,5}\d{2,10}$/.test(compactCode) ? compactCode : ''
    );

    if (ckSoHieuXe) {
      const exactCar = ckDrivers.find(
        (d) =>
          String(d.soHieuXe || '').toUpperCase() === ckSoHieuXe.toUpperCase() &&
          ((extractedMa && String(d.maNhanVien || '').toUpperCase() === extractedMa) ||
            String(d.hoTenMaNhanVien || '')
              .replace(/[\u2010-\u2015\u2212]/g, '-')
              .replace(/\s*-\s*/g, ' - ')
              .toUpperCase() === normUpper)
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

  const displayedCkRows = useMemo(() => {
    const q = ckSearch.trim().toLowerCase();
    if (!q) return ckRows;
    const normQ = removeVietnameseTones(q);
    return ckRows.filter((item) => {
      const hay = `${item.hoTenMaNhanVienMatched || item.hoTenMaNhanVien || ''} ${item.soHieuXeMatched || item.soHieuXe || ''} ${item.ghiChu || ''}`;
      return hay.toLowerCase().includes(q) || removeVietnameseTones(hay).includes(normQ);
    });
  }, [ckRows, ckSearch]);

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
          congTyId: scope.congTyId,
          khuVuc: scope.khuVuc,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Không thể lưu Chuyển khoản dư - thiếu');
      }
      resetCkForm();
      await fetchCkModalData(true);
    } catch (err: any) {
      window.alert(err?.message || 'Lỗi khi lưu Chuyển khoản dư - thiếu');
    } finally {
      setIsSavingCk(false);
    }
  };

  const handleDeleteCkRow = async (row: any) => {
    const ok = window.confirm(
      `Xóa điều chỉnh chuyển khoản dư - thiếu (${Number(row.soTien || 0).toLocaleString('vi-VN')} ₫) của lái xe "${row.hoTenMaNhanVien}"?\n\nSố tiền 14. Tổng tiền thực thu trên Phiếu v2 sẽ quay về mức gốc.`
    );
    if (!ok) return;
    try {
      const headers: Record<string, string> = {};
      if (currentUser?.id) headers['x-user-id'] = String(currentUser.id);
      const params = new URLSearchParams({
        id: String(row.id),
        caDoiSoat,
      });
      if (scope.congTyId) params.set('congTyId', String(scope.congTyId));

      const res = await fetch(`/api/phieu-checker/chuyen-khoan-du-thieu?${params.toString()}`, {
        method: 'DELETE',
        headers,
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Không thể xóa bản ghi');
      }
      if (editingCkId === row.id) resetCkForm();
      await fetchCkModalData(true);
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
          congTyId: scope.congTyId,
          khuVuc: scope.khuVuc,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Không thể nhập danh sách Chuyển khoản dư - thiếu');
      }
      setIsBulkCkModalOpen(false);
      setBulkCkText('');
      await fetchCkModalData(true);
    } catch (err: any) {
      window.alert(err?.message || 'Lỗi khi nhập hàng loạt Chuyển khoản dư - thiếu');
    } finally {
      setIsSavingBulkCk(false);
    }
  };

  // Đồng bộ dữ liệu Cuốc Khách tạm trong localStorage (nếu có) trước khi bấm Nhập Phiếu (v2)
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

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 25000);
        try {
          const res = await fetch('/api/checker/import', {
            method: 'POST',
            headers,
            signal: controller.signal,
            body: JSON.stringify({
              tab: 'so-lieu-cuoc-khach',
              rows: parsed,
              ngayDoiSoat: targetCa,
              skipMergedRows: true,
            }),
          });
          const json = await res.json().catch(() => null);
          if (json?.success) {
            sessionStorage.setItem(flushKey, '1');
            sessionStorage.setItem(`synced_ck_v3_${targetCa}_${parsed.length}`, '1');
          }
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // Ignore localStorage errors
      }
    },
    [currentUser?.id, currentUser?.tenDangNhap]
  );

  // Nút Nhập Phiếu (v2): lưu trực tiếp ShiftWorks, Contracts, Trips vào [data-checker]
  const handleImportPhieuV2 = async () => {
    if (!caDoiSoat) {
      window.alert('Vui lòng chọn ngày Ca kinh doanh đối soát trước khi Nhập Phiếu (v2)!');
      return;
    }

    const confirmed = window.confirm(
      `Nhập Phiếu Checker (v2) ca ${formatDateOnlyVN(caDoiSoat)}?\n\n` +
        `Phạm vi: ${scope.scopeLabel}\n` +
        `Toàn bộ ShiftWorks, Contracts và Trips mới nhất sẽ được tổng hợp trực tiếp trên máy chủ và đẩy vào 3 bảng [ShiftWorks], [Contracts], [Trips] trong database [data-checker].`
    );
    if (!confirmed) return;

    const startMs = Date.now();
    setIsImportingV2(true);
    setSyncProgressModal({
      title: 'Đang nhập Phiếu Checker (v2)',
      sourceLabel: 'ShiftWorks • Contracts • Trips → Database data-checker',
      companyLabel: scope.scopeLabel,
      stepText: 'Đang cập nhật đối soát mới nhất và đẩy ShiftWorks, Contracts, Trips vào database data-checker...',
      startedAt: startMs,
    });

    try {
      await flushPendingStagingCuocKhach(caDoiSoat);

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser?.id) headers['x-user-id'] = String(currentUser.id);

      const response = await fetch('/api/phieu-checker/import-v2', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          caDoiSoat,
          khuVuc: scope.khuVuc,
          congTyId: scope.congTyId,
          userId: currentUser?.id ?? null,
          forceRefresh: true,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result?.success) {
        throw new Error(result?.error || 'Không thể thực hiện Nhập Phiếu Checker (v2)');
      }

      onAfterImport?.();
      fetchCkBadgeCount();

      const unmatchedContracts = Number(result?.unmatched?.contracts || 0);
      const unmatchedTrips = Number(result?.unmatched?.trips || 0);
      const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(1);
      setSyncProgressModal(null);

      window.alert(
        `✅ Đã lưu Phiếu Checker (v2) vào database data-checker thành công.\n` +
          `Phạm vi: ${scope.scopeLabel}\n` +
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
      window.alert(`❌ Nhập Phiếu Checker (v2) thất bại: ${error?.message || 'Lỗi không xác định'}\n⏱️ Thời gian xử lý: ${elapsedSec} giây`);
    } finally {
      setIsImportingV2(false);
      setSyncProgressModal(null);
    }
  };

  // Nút Xóa Phiếu (v2): xóa ShiftWorks, Contracts, Trips của ca & đơn vị khỏi [data-checker]
  const handleDeletePhieuV2 = async () => {
    if (!caDoiSoat) {
      window.alert('Vui lòng chọn ngày Ca kinh doanh đối soát cần xóa Phiếu (v2)!');
      return;
    }

    const confirmed = window.confirm(
      `Xóa Phiếu Checker (v2) ca ${formatDateOnlyVN(caDoiSoat)}?\n\n` +
        `Phạm vi xóa: ${scope.scopeLabel}\n` +
        `Toàn bộ dữ liệu ShiftWorks, Contracts và Trips đã lưu trong database [data-checker] của ca và phạm vi trên sẽ bị xóa.`
    );
    if (!confirmed) return;

    const startMs = Date.now();
    setIsDeletingV2(true);
    setSyncProgressModal({
      title: 'Đang xóa Phiếu Checker (v2)',
      sourceLabel: 'Xóa ShiftWorks • Contracts • Trips khỏi Database data-checker',
      companyLabel: scope.scopeLabel,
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
          khuVuc: scope.khuVuc,
          congTyId: scope.congTyId,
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
          `Phạm vi: ${result.scopeLabel || scope.scopeLabel}\n` +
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
      setIsDeletingV2(false);
      setSyncProgressModal(null);
    }
  };

  return (
    <>
      {/* Cụm nút Phiếu Checker (v2) tích hợp trực tiếp trên thanh công cụ Tổng Hợp DT */}
      <button
        type="button"
        onClick={handleOpenCkModal}
        disabled={isImportingV2 || isDeletingV2}
        className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-purple-300 bg-purple-50 hover:bg-purple-100 text-purple-900 text-xs font-extrabold shadow-2xs transition-all duration-150 cursor-pointer disabled:opacity-50 active:scale-98"
        title="Nhập Chuyển khoản dư (-) hoặc thiếu (+) để tự động cộng/trừ vào thực thu trên Phiếu QR (v2) của lái xe"
      >
        <ArrowLeftRight size={14} className="text-purple-700" />
        <span>CK Dư - Thiếu</span>
        {ckCountBadge > 0 && (
          <span className="px-1.5 py-0.2 rounded-full bg-purple-700 text-white font-mono text-[10px] font-black">
            {ckCountBadge}
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={handleImportPhieuV2}
        disabled={isImportingV2 || isDeletingV2}
        className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-extrabold shadow-xs border border-indigo-800 transition-all duration-150 cursor-pointer disabled:opacity-50 active:scale-98"
        title={`Tổng hợp mới nhất & đẩy trực tiếp ShiftWorks, Contracts, Trips lên database [data-checker] (${scope.scopeLabel})`}
      >
        {isImportingV2 ? <Loader2 size={14} className="animate-spin" /> : <Layers size={14} />}
        <span>{isImportingV2 ? 'Đang nhập (v2)...' : 'Nhập Phiếu (v2)'}</span>
      </button>

      <button
        type="button"
        onClick={handleDeletePhieuV2}
        disabled={isImportingV2 || isDeletingV2}
        className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-2xs border border-rose-700 transition-all duration-150 cursor-pointer disabled:opacity-50 active:scale-98"
        title={`Xóa dữ liệu Phiếu Checker (v2) (ShiftWorks, Contracts, Trips) của ca ${formatDateOnlyVN(caDoiSoat)} khỏi database [data-checker]`}
      >
        {isDeletingV2 ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
        <span>{isDeletingV2 ? 'Đang xóa (v2)...' : 'Xóa Phiếu (v2)'}</span>
      </button>

      {/* Modal Quản lý Chuyển Khoản Dư - Thiếu (tích hợp trực tiếp tại Tổng Hợp DT) */}
      {isCkModalOpen && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4 animate-in fade-in duration-150"
          onClick={() => setIsCkModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="bg-gradient-to-r from-purple-900 via-purple-800 to-indigo-900 px-5 py-3.5 text-white flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                  <ArrowLeftRight size={18} className="text-purple-200" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm sm:text-base font-extrabold">
                      Điều Chỉnh Chuyển Khoản Dư - Thiếu (Phiếu QR v2)
                    </h3>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-black bg-amber-400 text-slate-950">
                      Ca {formatDateOnlyVN(caDoiSoat)}
                    </span>
                  </div>
                  <p className="text-[11px] text-purple-200">
                    Đơn vị: <strong>{scope.scopeLabel}</strong> • Tự động cộng (+) hoặc trừ (-) vào thực thu trên Phiếu v2 khi bấm Nhập Phiếu (v2)
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => fetchCkModalData(true)}
                  disabled={isLoadingCkList}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50"
                  title="Làm mới danh sách lái xe trong ca"
                >
                  <RefreshCw size={13} className={isLoadingCkList ? 'animate-spin' : ''} />
                  <span className="hidden sm:inline">Làm mới</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsCkModalOpen(false)}
                  className="p-1.5 rounded-lg text-purple-200 hover:text-white hover:bg-white/15 transition cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Form thêm / sửa nhanh */}
            <form
              onSubmit={handleSaveCkDuThieu}
              className="p-4 bg-purple-50/50 border-b border-purple-100 shrink-0"
            >
              <div className="flex flex-wrap items-end gap-2.5">
                <div className="relative flex-1 min-w-[240px]">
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
                      placeholder="Chọn hoặc dán VD: HUỲNH VĂN HIẾU - RG3410 (-10.000)..."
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

                    {isDriverDropdownOpen && filteredCkDrivers.length > 0 && (
                      <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white border border-slate-200 rounded-xl shadow-xl max-h-60 overflow-y-auto divide-y divide-slate-100">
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
                              <div className="font-bold text-slate-900 truncate">{d.hoTenMaNhanVien}</div>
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

                <div className="w-full sm:w-60">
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

                <div className="w-full sm:w-52">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Ghi chú (tùy chọn)</label>
                  <input
                    type="text"
                    value={ckGhiChu}
                    onChange={(e) => setCkGhiChu(e.target.value)}
                    placeholder="VD: CK dư ca trước..."
                    className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder-slate-400 focus:outline-hidden focus:border-purple-600"
                  />
                </div>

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
                    <span>Dán nhiều dòng</span>
                  </button>
                </div>
              </div>

              {ckDriverInput.trim() !== '' && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                  {matchedPreviewDriver ? (
                    <div className="inline-flex flex-wrap items-center gap-2 px-3 py-1 rounded-lg bg-white border border-purple-200 shadow-2xs">
                      <span className="text-emerald-700 font-bold flex items-center gap-1">
                        <CheckCircle2 size={13} /> Khớp xe{' '}
                        <strong className="font-mono text-slate-900">{matchedPreviewDriver.soHieuXe}</strong> ({matchedPreviewDriver.hoTenMaNhanVien})
                      </span>
                      <span className="text-slate-300">|</span>
                      <span className="text-slate-600">
                        14. Thực thu gốc:{' '}
                        <strong className="font-mono text-slate-900">{formatMoney(matchedPreviewDriver.tongTienThucThuGoc)}</strong>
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
                        Chưa tìm thấy lái xe <strong>&ldquo;{ckDriverInput.trim()}&rdquo;</strong> trong ca {formatDateOnlyVN(caDoiSoat)}. Bạn vẫn có thể lưu trước, hệ thống sẽ tự khớp khi có ca xe.
                      </span>
                    </div>
                  )}
                </div>
              )}
            </form>

            {/* Thanh tìm kiếm & thống kê nhanh */}
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-1 rounded-lg bg-purple-100/80 text-purple-900 font-bold border border-purple-200">
                  Tổng: {ckRows.length} lái xe
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 font-bold border border-emerald-200 font-mono">
                  CK Dư (-): {formatMoney(ckStats.tongTienDu || 0)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-800 font-bold border border-rose-200 font-mono">
                  CK Thiếu (+): +{formatMoney(ckStats.tongTienThieu || 0)}
                </span>
              </div>

              <div className="relative w-64">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={ckSearch}
                  onChange={(e) => setCkSearch(e.target.value)}
                  placeholder="Tìm tên, mã NV, số hiệu xe..."
                  className="w-full h-8 pl-8 pr-7 text-xs bg-white border border-slate-300 rounded-lg focus:outline-hidden focus:border-purple-600"
                />
                {ckSearch && (
                  <button
                    type="button"
                    onClick={() => setCkSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </div>

            {/* Bảng danh sách */}
            <div className="flex-1 min-h-0 overflow-auto">
              {isLoadingCkList ? (
                <div className="py-14 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs">
                  <Loader2 size={24} className="animate-spin text-purple-600" />
                  <span>Đang tải danh sách điều chỉnh Chuyển khoản dư - thiếu...</span>
                </div>
              ) : displayedCkRows.length === 0 ? (
                <div className="py-14 text-center text-slate-400 text-xs">
                  Chưa có điều chỉnh Chuyển khoản dư - thiếu nào trong ca {formatDateOnlyVN(caDoiSoat)}.
                </div>
              ) : (
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[10px] sticky top-0 z-10 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3 w-10">#</th>
                      <th className="py-2.5 px-3">Số hiệu xe</th>
                      <th className="py-2.5 px-3">Họ tên - Mã NV</th>
                      <th className="py-2.5 px-3 text-center">Trạng thái khớp</th>
                      <th className="py-2.5 px-3 text-right">14. Thực thu gốc</th>
                      <th className="py-2.5 px-3 text-right">CK Dư (-) / Thiếu (+)</th>
                      <th className="py-2.5 px-3 text-right">Thực thu trên Phiếu v2</th>
                      <th className="py-2.5 px-3">Ghi chú</th>
                      <th className="py-2.5 px-3 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {displayedCkRows.map((row, idx) => {
                      const isDu = Number(row.soTien || 0) < 0;
                      return (
                        <tr
                          key={row.id || idx}
                          className={`hover:bg-purple-50/40 transition-colors ${editingCkId === row.id ? 'bg-purple-50' : ''}`}
                        >
                          <td className="py-2.5 px-3 text-slate-400 font-mono text-[11px]">{idx + 1}</td>
                          <td className="py-2.5 px-3 font-bold text-slate-900 font-mono whitespace-nowrap">
                            {row.soHieuXeMatched || row.soHieuXe || '-'}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap">
                            {row.hoTenMaNhanVienMatched || row.hoTenMaNhanVien}
                          </td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            {row.isMatched ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300">
                                <CheckCircle2 size={11} className="text-emerald-600" /> Đã khớp ca xe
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
                                isDu ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'
                              }`}
                            >
                              {row.soTien > 0 ? `+${formatMoney(row.soTien)}` : formatMoney(row.soTien)}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-black text-slate-900 font-mono whitespace-nowrap">
                            {row.tongTienThucThuSau != null ? formatMoney(row.tongTienThucThuSau) : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 max-w-[200px] truncate" title={row.ghiChu || ''}>
                            {row.ghiChu || '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCkId(row.id);
                                  setCkDriverInput(row.hoTenMaNhanVien);
                                  setCkSoHieuXe(row.soHieuXeMatched || row.soHieuXe || '');
                                  setCkSoTien(Number(row.soTien || 0));
                                  setCkGhiChu(row.ghiChu || '');
                                }}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-purple-700 hover:bg-purple-100 transition cursor-pointer"
                                title="Sửa dòng điều chỉnh này"
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCkRow(row)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-100 transition cursor-pointer"
                                title="Xóa dòng điều chỉnh này"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0 text-xs">
              <span className="text-slate-500">
                Sau khi lưu điều chỉnh, bấm <strong>Nhập Phiếu (v2)</strong> để cập nhật số tiền QR mới nhất lên hệ thống.
              </span>
              <button
                type="button"
                onClick={() => setIsCkModalOpen(false)}
                className="px-4 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-xl font-bold transition cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sub-modal Dán Nhanh Nhiều Dòng */}
      {isBulkCkModalOpen && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4"
          onClick={() => setIsBulkCkModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-xl w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-purple-900 px-5 py-3.5 text-white flex items-center justify-between">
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

      {/* Popup Đang Xử Lý Nhập / Xóa Phiếu (v2) & Đếm Số Giây Thời Gian Thực */}
      {syncProgressModal && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl shadow-2xl border border-emerald-200 max-w-md w-full overflow-hidden">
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

            <div className="p-5 space-y-4">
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

              <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium">Nguồn dữ liệu:</span>
                  <span className="font-bold text-slate-800 text-right">{syncProgressModal.sourceLabel}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium">Đơn vị / Phạm vi:</span>
                  <span className="font-bold text-emerald-700 text-right">{syncProgressModal.companyLabel}</span>
                </div>
                {caDoiSoat && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-medium">Ca kinh doanh:</span>
                    <span className="font-bold text-slate-800 text-right">{formatDateOnlyVN(caDoiSoat)}</span>
                  </div>
                )}
              </div>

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
    </>
  );
}
