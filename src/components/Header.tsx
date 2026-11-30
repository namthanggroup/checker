'use client';

import React from 'react';
import {
  Menu,
  RefreshCw,
  FileSpreadsheet,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { ServerHealthStatus } from '@/types/nhatky';
import { TaiKhoanRecord } from '@/types/quanly';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { Button } from '@/components/ui/Button';

export function getCaKinhDoanhLabel(dateStr?: string | null): string {
  if (!dateStr) return '';
  let y = 0,
    m = 0,
    d = 0;
  if (dateStr.includes('/')) {
    const parts = dateStr.split('/').map(Number);
    if (parts[2] > 1000) {
      d = parts[0];
      m = parts[1];
      y = parts[2];
    } else {
      y = parts[0];
      m = parts[1];
      d = parts[2];
    }
  } else if (dateStr.includes('-')) {
    const parts = dateStr.split('-').map(Number);
    if (parts[0] > 1000) {
      y = parts[0];
      m = parts[1];
      d = parts[2];
    } else {
      d = parts[0];
      m = parts[1];
      y = parts[2];
    }
  }
  if (!y || !m || !d) return dateStr;
  const cur = new Date(y, m - 1, d);
  const next = new Date(y, m - 1, d + 1);

  const pad = (n: number) => String(n).padStart(2, '0');
  const curStr = `${pad(cur.getDate())}/${pad(cur.getMonth() + 1)}/${cur.getFullYear()}`;
  const nextStr = `${pad(next.getDate())}/${pad(next.getMonth() + 1)}/${next.getFullYear()}`;

  return `05:00 ${curStr} - 05:00 ${nextStr}`;
}

interface HeaderProps {
  onToggleMobileMenu: () => void;
  pageTitle?: string;
  serverStatus: ServerHealthStatus | null;
  isLoadingHealth?: boolean;
  onRefreshData?: () => void;
  isRefreshingData?: boolean;
  onExportCsv?: () => void;
  totalRecords?: number;
  currentUser?: TaiKhoanRecord | null;
  onLogout?: () => void;
  ngayDoiSoat?: string;
  onNgayDoiSoatChange?: (d: string) => void;
  showCaKinhDoanh?: boolean;
}

export default function Header({
  onToggleMobileMenu,
  pageTitle = 'Nhật Ký Ca Xe',
  serverStatus,
  isLoadingHealth = false,
  onRefreshData,
  isRefreshingData = false,
  onExportCsv,
  currentUser,
  onLogout,
}: HeaderProps) {
  const isOnline = serverStatus?.online ?? false;

  return (
    <header className="flex-none sticky top-0 z-30 h-16 bg-white border-b border-[#E2E8F0] px-4 sm:px-5 lg:px-6 flex items-center justify-between shadow-2xs select-none">
      {/* Left side: Hamburger + BrandLogo + Page Title */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onToggleMobileMenu}
          className="lg:hidden p-2 rounded-md text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] transition-colors cursor-pointer"
          aria-label="Mở menu điều hướng"
          title="Mở menu điều hướng"
        >
          <Menu size={20} />
        </button>

        <BrandLogo appName="Đối Soát & Quản Lý Ca Xe" size="md" />

        <div className="hidden md:flex items-center gap-3 pl-3 ml-1 border-l border-[#E2E8F0] min-w-0">
          {currentUser && (
            <div className="flex items-center gap-1.5 text-xs lg:text-sm font-bold text-emerald-800 bg-emerald-50 px-3 py-1.5 rounded-lg border border-emerald-200 truncate">
              <ShieldCheck size={15} className="text-emerald-600 shrink-0" />
              <span className="truncate">
                Phạm vi: {currentUser.tenCongTy || (currentUser.vaiTro === 'ADMIN' ? 'Toàn hệ thống Nam Thắng Group' : 'Công ty quản lý')}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Right side: User pill & Action buttons */}
      <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
        {/* Current User Pill */}
        <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs">
          <div className="w-6 h-6 rounded-md bg-[#8BC34A] text-[#0F1F0E] flex items-center justify-center text-[10px] font-bold shrink-0">
            {currentUser?.hoTen
              ? currentUser.hoTen
                  .split(' ')
                  .map((w) => w[0])
                  .filter(Boolean)
                  .slice(-2)
                  .join('')
                  .toUpperCase()
              : 'SA'}
          </div>
          <div className="hidden sm:block text-left min-w-0">
            <div className="font-bold text-[#0F172A] text-xs leading-none truncate max-w-[140px]">
              {currentUser?.hoTen || currentUser?.tenDangNhap || 'Quản trị viên'}
            </div>
            <div className="text-[10px] text-[#475569] flex items-center gap-1 mt-0.5 truncate max-w-[140px]">
              {currentUser?.tenCongTy ? (
                <span className="truncate">{currentUser.tenCongTy}</span>
              ) : currentUser?.vaiTro === 'ADMIN' ? (
                <span className="text-[#2E7D32] font-semibold">Toàn quyền Admin</span>
              ) : (
                <span className="font-mono">checker-namthang</span>
              )}
            </div>
          </div>
          <span
            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md border shrink-0 ${
              currentUser?.vaiTro === 'ADMIN'
                ? 'bg-[#DCFCE7] text-[#15803D] border-[#86EFAC]'
                : currentUser?.vaiTro === 'QUAN_LY_CONG_TY'
                ? 'bg-[#E0F2FE] text-[#0369A1] border-[#BAE6FD]'
                : currentUser?.vaiTro === 'NHAN_VIEN_QUAN_LY_THE'
                ? 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A]'
                : 'bg-[#F1F5F9] text-[#475569] border-[#E2E8F0]'
            }`}
          >
            {currentUser?.vaiTro === 'ADMIN'
              ? 'Quản trị'
              : currentUser?.vaiTro === 'QUAN_LY_CONG_TY'
              ? 'Quản lý'
              : currentUser?.vaiTro === 'NHAN_VIEN_QUAN_LY_THE'
              ? 'QL Thẻ'
              : 'Nhân viên'}
          </span>
        </div>

        {/* Quick Refresh Button */}
        {onRefreshData && (
          <button
            type="button"
            onClick={onRefreshData}
            disabled={isRefreshingData}
            aria-label="Làm mới dữ liệu"
            title="Làm mới dữ liệu từ máy chủ SQL"
            className="h-9 w-9 inline-flex items-center justify-center rounded-md text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F8E9] border border-[#CBD5E1] hover:border-[#8BC34A] transition-colors cursor-pointer disabled:opacity-50 bg-white shadow-2xs"
          >
            <RefreshCw size={15} className={isRefreshingData ? 'animate-spin text-[#2E7D32]' : ''} />
          </button>
        )}

        {/* Quick Export Excel Action (Carbon-On-Lime Primary Button, Single SVG Icon) */}
        {onExportCsv && (
          <Button
            variant="primary"
            size="md"
            onClick={onExportCsv}
            leftIcon={<FileSpreadsheet className="w-4 h-4" />}
            title="Xuất bảng đối soát ra file Excel (.xlsx)"
          >
            <span className="hidden md:inline">Xuất Excel</span>
          </Button>
        )}

        {/* LOGOUT BUTTON */}
        {onLogout && (
          <Button
            variant="danger"
            size="md"
            onClick={onLogout}
            leftIcon={<LogOut className="w-4 h-4" />}
            title="Đăng xuất khỏi tài khoản"
          >
            <span className="hidden sm:inline">Đăng xuất</span>
          </Button>
        )}
      </div>
    </header>
  );
}
