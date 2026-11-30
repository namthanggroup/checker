"use client";

import React from "react";
import clsx from "clsx";
import type { SemanticStatusTier } from "@/lib/utils/status-vietnamese";

export interface AlertBannerProps {
  variant?: SemanticStatusTier;
  title?: string;
  message?: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
  onDismiss?: () => void;
  className?: string;
}

const BANNER_STYLES: Record<
  SemanticStatusTier,
  { container: string; iconColor: string; iconPath: string }
> = {
  success: {
    container: "bg-[#DCFCE7]/70 border-[#86EFAC] text-[#15803D]",
    iconColor: "text-[#16A34A]",
    iconPath: "M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z",
  },
  warning: {
    container: "bg-[#FEF3C7]/80 border-[#FDE68A] text-[#B45309]",
    iconColor: "text-[#D97706]",
    iconPath:
      "M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z",
  },
  danger: {
    container: "bg-[#FEE2E2]/80 border-[#FECACA] text-[#B91C1C]",
    iconColor: "text-[#DC2626]",
    iconPath:
      "M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  },
  ev: {
    container: "bg-[#E0F2FE]/80 border-[#BAE6FD] text-[#0369A1]",
    iconColor: "text-[#0288D1]",
    iconPath:
      "M13 10V3L4 14h7v7l9-11h-7z",
  },
  neutral: {
    container: "bg-[#F1F5F9] border-[#E2E8F0] text-[#475569]",
    iconColor: "text-[#64748B]",
    iconPath:
      "M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  },
};

export function AlertBanner({
  variant = "warning",
  title,
  message,
  children,
  action,
  onDismiss,
  className,
}: AlertBannerProps) {
  const s = BANNER_STYLES[variant];
  const content = children ?? message;

  return (
    <div
      role="alert"
      className={clsx(
        "rounded-lg border px-4 py-3 flex items-start justify-between gap-3 text-xs sm:text-sm",
        s.container,
        className
      )}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <svg
          className={clsx("w-5 h-5 shrink-0 mt-0.5", s.iconColor)}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={s.iconPath} />
        </svg>
        <div className="min-w-0">
          {title && <div className="font-bold leading-snug mb-0.5">{title}</div>}
          <div className="leading-relaxed">{content}</div>
        </div>
      </div>

      {(action || onDismiss) && (
        <div className="flex items-center gap-2 shrink-0">
          {action}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Đóng thông báo"
              className="p-1 rounded-md hover:bg-black/5 transition-colors cursor-pointer"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
