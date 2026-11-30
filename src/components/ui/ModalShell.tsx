"use client";

import React, { useEffect, useRef, useState } from "react";
import clsx from "clsx";

export type ModalVariant = "brand" | "danger" | "warning" | "ev" | "neutral";
export type ModalSize = "sm" | "md" | "lg" | "xl";

export interface ModalShellProps {
  /** Trạng thái mở/đóng (mặc định true nếu component được render có điều kiện) */
  isOpen?: boolean;
  /** Alias cho isOpen */
  open?: boolean;
  /** Callback khi đóng Popup (nút X, phím Esc, hoặc click backdrop) */
  onClose: () => void;
  /** Tiêu đề chính của Popup (18px bold) */
  title?: React.ReactNode;
  /** Mô tả phụ bên dưới tiêu đề */
  subtitle?: React.ReactNode;
  /** Huy hiệu / Mã định danh hiển thị phía trên tiêu đề */
  headerBadges?: React.ReactNode;
  /** Icon hiển thị bên trái tiêu đề (chấp nhận cả JSXNode hoặc Component Lucide) */
  icon?: React.ReactNode | React.ElementType;
  /** Màu thanh viền 3px trên đỉnh Popup (Top Accent Bar) */
  variant?: ModalVariant;
  /** Kích thước Popup chuẩn Enterprise: sm (440px), md (640px), lg (800px), xl (1024px) */
  size?: ModalSize;
  /** Nội dung phần thân (chỉ phần này cuộn dọc) */
  children: React.ReactNode;
  /** Nội dung thanh Footer cố định bên dưới (chứa các nút chức năng nghiệp vụ / Lưu / Đóng) */
  footer?: React.ReactNode;
  /** Cho phép đóng khi bấm ra ngoài nền mờ (mặc định true) */
  closeOnBackdropClick?: boolean;
  /** Class tùy chỉnh cho phần body */
  bodyClassName?: string;
}

const TOP_ACCENT_BAR: Record<ModalVariant, string> = {
  brand: "bg-[#8BC34A]",
  danger: "bg-[#DC2626]",
  warning: "bg-[#D97706]",
  ev: "bg-[#0288D1]",
  neutral: "bg-[#64748B]",
};

const SIZE_CLASSES: Record<ModalSize, string> = {
  sm: "max-w-[440px]",
  md: "max-w-[640px]",
  lg: "max-w-[800px]",
  xl: "max-w-[1024px]",
};

function renderModalIcon(icon: React.ReactNode | React.ElementType): React.ReactNode {
  if (!icon) return null;
  if (React.isValidElement(icon)) return icon;
  if (
    typeof icon === "function" ||
    (typeof icon === "object" && icon !== null && "$$typeof" in icon)
  ) {
    const IconComponent = icon as React.ElementType;
    return (
      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#F1F8E9] text-[#2E7D32]">
        <IconComponent className="h-5 w-5" />
      </span>
    );
  }
  return icon as React.ReactNode;
}

// Bộ đếm thứ tự mở toàn cục: modal mở sau luôn nằm trên modal mở trước
let modalOpenSequence = 0;
const openModalStack: number[] = [];

export function ModalShell({
  isOpen,
  open,
  onClose,
  title,
  subtitle,
  headerBadges,
  icon,
  variant = "brand",
  size = "lg",
  children,
  footer,
  closeOnBackdropClick = true,
  bodyClassName,
}: ModalShellProps) {
  const activeOpen = open !== undefined ? open : isOpen !== undefined ? isOpen : true;
  const [stackOrder, setStackOrder] = useState(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!activeOpen) return;
    modalOpenSequence += 1;
    const myOrder = modalOpenSequence;
    openModalStack.push(myOrder);
    setStackOrder(myOrder);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && openModalStack[openModalStack.length - 1] === myOrder) {
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      const idx = openModalStack.indexOf(myOrder);
      if (idx >= 0) openModalStack.splice(idx, 1);
    };
  }, [activeOpen]);

  if (!activeOpen) return null;

  return (
    <div
      className="fixed inset-0 flex items-center justify-center p-3 sm:p-5 overflow-hidden"
      style={{ zIndex: 50 + stackOrder }}
    >
      {/* Backdrop mờ chuẩn */}
      <div
        className="fixed inset-0 bg-slate-900/55 backdrop-blur-[2px] transition-opacity animate-in fade-in duration-150"
        onClick={closeOnBackdropClick ? onClose : undefined}
        aria-hidden="true"
      />

      {/* Khung Modal chuẩn Enterprise (rounded-xl = 12px, cố định Header & Footer, chỉ cuộn Body) */}
      <div
        role="dialog"
        aria-modal="true"
        className={clsx(
          "relative z-10 w-full bg-white rounded-xl shadow-2xl border border-[#E2E8F0] flex flex-col max-h-[90vh] overflow-hidden animate-in fade-in zoom-in-95 duration-150",
          SIZE_CLASSES[size]
        )}
      >
        {/* 1. Thanh viền màu trên đỉnh (Top Accent Bar 3px) */}
        <div className={clsx("h-[3px] w-full shrink-0", TOP_ACCENT_BAR[variant])} />

        {/* 2. Sticky Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] bg-white flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            {icon && <div className="shrink-0 mt-0.5">{renderModalIcon(icon)}</div>}
            <div className="min-w-0">
              {headerBadges && (
                <div className="flex flex-wrap items-center gap-1.5 mb-1">
                  {headerBadges}
                </div>
              )}
              {title && (
                <h3 className="text-[18px] leading-[26px] font-bold text-[#0F172A] tracking-tight flex items-center gap-2">
                  {title}
                </h3>
              )}
              {subtitle && (
                <p className="text-xs text-[#64748B] mt-0.5 leading-relaxed">
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ"
            title="Đóng (Esc)"
            className="p-1.5 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] transition-colors cursor-pointer shrink-0"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* 3. Scrollable Body */}
        <div
          className={clsx(
            "flex-1 overflow-y-auto overscroll-contain",
            bodyClassName ?? "p-5 space-y-5"
          )}
        >
          {children}
        </div>

        {/* 4. Sticky Footer */}
        {footer && (
          <div className="px-5 py-3.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-end gap-2.5 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
