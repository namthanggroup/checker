'use client';

import React from 'react';
import {
  Clock,
  CalendarRange,
  BarChart3,
  Database,
  Users,
  Activity,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  Building2,
  Landmark,
  LogOut,
  X,
  ShieldAlert,
  Warehouse,
  Radio,
  ClipboardList,
  CreditCard,
  BookOpen,
} from 'lucide-react';
import { TaiKhoanRecord } from '@/types/quanly';
import { BrandLogo } from '@/components/ui/BrandLogo';

interface SidebarProps {
  activeTab: string;
  onSelectTab: (tabId: string) => void;
  activeCount?: number;
  isOpenMobile?: boolean;
  onCloseMobile?: () => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  currentUser?: TaiKhoanRecord | null;
  onLogout?: () => void;
}

type NavItem = {
  id: string;
  label: string;
  icon: any;
  badge?: string | number | null;
  badgeType?: 'red' | 'green' | 'blue' | 'lime';
};

export default function Sidebar({
  activeTab = 'nhat-ky-ca-xe',
  onSelectTab,
  activeCount = 0,
  isOpenMobile = false,
  onCloseMobile,
  isCollapsed = false,
  onToggleCollapse,
  currentUser,
  onLogout,
}: SidebarProps) {
  const isCardManagerOnly = currentUser?.vaiTro === 'NHAN_VIEN_QUAN_LY_THE';

  const allVanHanhNavItems: NavItem[] = [
    {
      id: 'nhat-ky-ca-xe',
      label: 'Nhật ký ca xe',
      icon: Clock,
      badge: null,
    },
    {
      id: 'view-checker',
      label: 'Đối soát Checker',
      icon: ShieldCheck,
      badge: null,
    },
    {
      id: 'phieu-checker',
      label: 'Phiếu Checker',
      icon: ClipboardList,
      badge: null,
    },
    {
      id: 'so-tay-checker',
      label: 'Sổ tay Checker',
      icon: BookOpen,
      badge: null,
    },
    {
      id: 'cong-no-tra-sau',
      label: 'Công nợ taxi trả sau',
      icon: CreditCard,
      badge: null,
    },
    {
      id: 'dong-ho-gps',
      label: 'Đồng hồ GPS (Skysoft)',
      icon: Radio,
      badge: null,
    },
  ];

  const allQuanTriNavItems: NavItem[] = [
    {
      id: 'quan-ly-tai-khoan',
      label: 'Quản lý tài khoản',
      icon: Users,
      badge: null,
    },
    {
      id: 'quan-ly-cong-ty',
      label: 'Công ty & Bãi xe',
      icon: Building2,
      badge: null,
    },
    {
      id: 'quan-ly-ngan-hang',
      label: 'Tài khoản ngân hàng',
      icon: Landmark,
      badge: null,
    },
    {
      id: 'xe-khong-checker',
      label: 'Xe không Checker',
      icon: ShieldAlert,
      badge: null,
    },
    {
      id: 'tai-xe-bai-xe',
      label: 'Đội xe tài xế',
      icon: Warehouse,
      badge: null,
    },
  ];

  const vanHanhNavItems = isCardManagerOnly
    ? allVanHanhNavItems.filter((item) => item.id === 'cong-no-tra-sau')
    : allVanHanhNavItems;

  const quanTriNavItems = isCardManagerOnly
    ? allQuanTriNavItems.filter((item) => item.id === 'quan-ly-tai-khoan')
    : allQuanTriNavItems;

  const renderNavLinks = (itemList: NavItem[], collapsed: boolean) => {
    return itemList.map((item) => {
      const Icon = item.icon;
      const active = activeTab === item.id;

      return (
        <button
          key={item.id}
          type="button"
          onClick={() => {
            onSelectTab(item.id);
            if (onCloseMobile) onCloseMobile();
          }}
          title={item.label}
          className={`w-full group flex items-center ${
            collapsed ? 'justify-center px-2 py-2.5' : 'justify-between px-3 py-2'
          } rounded-md text-xs transition-colors duration-150 cursor-pointer text-left border ${
            active
              ? 'bg-[#8BC34A] text-[#0F1F0E] font-semibold border-[#7CB342] shadow-2xs'
              : 'font-medium text-[#475569] border-transparent hover:bg-[#F1F8E9] hover:text-[#0F172A]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Icon
              size={17}
              className={
                active
                  ? 'text-[#0F1F0E] shrink-0'
                  : 'text-[#64748B] group-hover:text-[#0F172A] transition-colors shrink-0'
              }
            />
            {!collapsed && <span className="truncate">{item.label}</span>}
          </div>

          {!collapsed && item.badge && !active && (
            item.badgeType === 'red' ? (
              <span className="bg-[#FEE2E2] text-[#B91C1C] border border-[#FECACA] text-[10px] font-semibold rounded-md px-1.5 py-0.5 shrink-0">
                {item.badge}
              </span>
            ) : item.badgeType === 'green' ? (
              <span className="bg-[#DCFCE7] text-[#15803D] border border-[#86EFAC] text-[10px] font-semibold px-1.5 py-0.5 rounded-md shrink-0">
                {item.badge}
              </span>
            ) : item.badgeType === 'blue' ? (
              <span className="bg-[#E0F2FE] text-[#0369A1] border border-[#BAE6FD] text-[10px] font-semibold px-1.5 py-0.5 rounded-md shrink-0">
                {item.badge}
              </span>
            ) : null
          )}
        </button>
      );
    });
  };

  return (
    <>
      {/* DESKTOP SIDEBAR (256px mở rộng <-> 72px thu gọn theo chuẩn nam-thang-taxi-ui) */}
      <aside
        className={`hidden lg:flex flex-col ${
          isCollapsed ? 'w-[72px]' : 'w-64'
        } h-[calc(100vh-4rem)] sticky top-16 bg-white border-r border-[#E2E8F0] shrink-0 select-none justify-between transition-all duration-150 z-20`}
      >
        <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
          {/* Collapse Toggle Button */}
          {onToggleCollapse && (
            <div
              className={`flex items-center ${
                isCollapsed ? 'justify-center' : 'justify-between px-2'
              } pb-1.5 border-b border-[#E2E8F0]`}
            >
              {!isCollapsed && (
                <span className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                  Danh mục chức năng
                </span>
              )}
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label={isCollapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
                className="p-1.5 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] transition-colors cursor-pointer"
                title={isCollapsed ? 'Mở rộng menu' : 'Thu gọn menu để mở rộng bảng'}
              >
                {isCollapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
              </button>
            </div>
          )}

          {/* Nhóm 1: VẬN HÀNH */}
          <div>
            {!isCollapsed && (
              <div className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wider px-2 pb-1">
                Vận hành & Đối soát
              </div>
            )}
            <nav className="space-y-1">{renderNavLinks(vanHanhNavItems, isCollapsed)}</nav>
          </div>

          {/* Nhóm 2: QUẢN TRỊ & PHÂN QUYỀN */}
          {currentUser?.vaiTro !== 'NHAN_VIEN_BAI_XE' && (
            <div>
              {!isCollapsed && (
                <div className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wider px-2 pb-1">
                  Quản trị & Bãi xe
                </div>
              )}
              <nav className="space-y-1">{renderNavLinks(quanTriNavItems, isCollapsed)}</nav>
            </div>
          )}
        </div>

        {/* Footer Sidebar Desktop (No-Nested-Card Rule: flat surface bg-[#F8FAFC] border border-[#E2E8F0]) */}
        <div className="border-t border-[#E2E8F0] p-2.5 bg-white">
          {!isCollapsed ? (
            <div className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <div className="w-7 h-7 rounded-md bg-[#8BC34A] text-[#0F1F0E] flex items-center justify-center text-[11px] font-bold shrink-0">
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
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-[#0F172A] truncate">
                      {currentUser?.hoTen || currentUser?.tenDangNhap || 'Quản trị viên'}
                    </div>
                    <div className="text-[10px] text-[#475569] truncate flex items-center gap-1">
                      <ShieldCheck size={11} className="text-[#16A34A] shrink-0" />
                      <span className="truncate">{currentUser?.tenCongTy || 'checker-namthang'}</span>
                    </div>
                  </div>
                </div>

                {onLogout && (
                  <button
                    type="button"
                    onClick={onLogout}
                    aria-label="Đăng xuất khỏi hệ thống"
                    title="Đăng xuất khỏi hệ thống"
                    className="p-1.5 rounded-md text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEE2E2] transition-colors cursor-pointer"
                  >
                    <LogOut size={14} />
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1.5 py-1">
              <div
                className="w-8 h-8 rounded-md bg-[#8BC34A] text-[#0F1F0E] flex items-center justify-center text-xs font-bold"
                title={`${currentUser?.hoTen || 'Quản trị viên'} (${currentUser?.tenCongTy || 'checker-namthang'})`}
              >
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
              {onLogout && (
                <button
                  type="button"
                  onClick={onLogout}
                  aria-label="Đăng xuất"
                  title="Đăng xuất"
                  className="p-1.5 rounded-md text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEE2E2] transition-colors cursor-pointer"
                >
                  <LogOut size={14} />
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* MOBILE DRAWER NAVIGATION */}
      {isOpenMobile && (
        <div className="fixed inset-0 z-50 lg:hidden select-none">
          <div
            className="fixed inset-0 bg-slate-900/55 backdrop-blur-[2px] transition-opacity"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="fixed inset-y-0 left-0 w-64 bg-white z-50 shadow-2xl flex flex-col border-r border-[#E2E8F0]">
            <div className="h-16 border-b border-[#E2E8F0] px-4 flex items-center justify-between">
              <BrandLogo
                appName="Đối Soát & Quản Lý Ca Xe"
                size="sm"
                onClick={onCloseMobile}
              />
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Đóng menu"
                title="Đóng menu"
                className="p-1.5 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
              <div>
                <div className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wider px-2 pb-1">
                  Vận hành & Đối soát
                </div>
                <nav className="space-y-1">{renderNavLinks(vanHanhNavItems, false)}</nav>
              </div>

              {currentUser?.vaiTro !== 'NHAN_VIEN_BAI_XE' && (
                <div>
                  <div className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wider px-2 pb-1">
                    Quản trị & Bãi xe
                  </div>
                  <nav className="space-y-1">{renderNavLinks(quanTriNavItems, false)}</nav>
                </div>
              )}
            </div>

            <div className="border-t border-[#E2E8F0] p-3 bg-[#F8FAFC] space-y-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-md bg-[#8BC34A] text-[#0F1F0E] flex items-center justify-center text-xs font-bold shrink-0">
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
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-[#0F172A] truncate">
                    {currentUser?.hoTen || currentUser?.tenDangNhap || 'Quản trị viên'}
                  </div>
                  <div className="text-[10px] text-[#475569] truncate">
                    {currentUser?.tenCongTy || 'checker-namthang'}
                  </div>
                </div>
              </div>
              {onLogout && (
                <button
                  type="button"
                  onClick={() => {
                    if (onCloseMobile) onCloseMobile();
                    onLogout();
                  }}
                  className="w-full h-9 flex items-center justify-center gap-1.5 px-3 rounded-md border border-[#FECACA] bg-white text-[#DC2626] text-xs font-semibold hover:bg-[#FEF2F2] transition-colors cursor-pointer"
                >
                  <LogOut size={14} />
                  <span>Đăng xuất</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
