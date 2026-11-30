"use client";

import React from "react";
import clsx from "clsx";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "ev"
  | "ev-solid"
  | "danger"
  | "danger-solid"
  | "warning-solid"
  | "ghost";

export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
  leftIcon?: React.ReactNode | React.ElementType;
  rightIcon?: React.ReactNode | React.ElementType;
}

function renderBtnIcon(icon?: React.ReactNode | React.ElementType): React.ReactNode {
  if (!icon) return null;
  if (React.isValidElement(icon)) return icon;
  if (
    typeof icon === "function" ||
    (typeof icon === "object" && icon !== null && "$$typeof" in icon)
  ) {
    const IconComp = icon as React.ElementType;
    return <IconComp className="w-4 h-4 shrink-0" aria-hidden="true" />;
  }
  return icon as React.ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  // Primary Nam Thắng: Nền #8BC34A + Chữ tối #0F1F0E (WCAG AAA)
  primary:
    "bg-[#8BC34A] text-[#0F1F0E] border border-[#7CB342] hover:bg-[#7CB342] active:bg-[#689F38] shadow-2xs font-semibold",
  // Secondary Enterprise: Nền trắng + Viền #CBD5E1
  secondary:
    "bg-white text-[#1F2937] border border-[#CBD5E1] hover:bg-[#F1F5F9] active:bg-slate-200 shadow-2xs font-medium",
  // EV Technical Outline/Tint: Dành cho nút Đồng bộ ODO/GPS/Thiết bị
  ev: "bg-[#E0F2FE]/70 text-[#0369A1] border border-[#BAE6FD] hover:bg-[#E0F2FE] active:bg-[#BAE6FD]/60 font-semibold",
  // EV Solid
  "ev-solid":
    "bg-[#0288D1] text-white border border-[#0369A1] hover:bg-[#0369A1] active:bg-[#075985] shadow-2xs font-semibold",
  // Danger Outline (dùng trên bảng/form)
  danger:
    "bg-white text-[#DC2626] border border-[#FECACA] hover:bg-[#FEF2F2] hover:border-[#DC2626]/40 active:bg-red-100 font-medium",
  // Danger Solid (dùng trong Popup xác nhận xóa)
  "danger-solid":
    "bg-[#DC2626] text-white border border-[#B91C1C] hover:bg-[#B91C1C] active:bg-red-800 shadow-2xs font-semibold",
  // Warning Solid (dùng trong Popup cảnh báo)
  "warning-solid":
    "bg-[#D97706] text-white border border-[#B45309] hover:bg-[#B45309] active:bg-amber-800 shadow-2xs font-semibold",
  // Ghost
  ghost:
    "bg-transparent text-[#475569] border border-transparent hover:bg-[#F1F5F9] hover:text-[#0F172A] font-medium",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-8 px-2.5 text-xs gap-1.5 rounded-md",
  md: "h-9 px-3.5 text-sm gap-2 rounded-md",
  lg: "h-10 px-4 text-sm gap-2 rounded-md",
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = "primary",
      size = "md",
      isLoading = false,
      leftIcon,
      rightIcon,
      className,
      disabled,
      children,
      type = "button",
      ...props
    },
    ref
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || isLoading}
        className={clsx(
          "inline-flex items-center justify-center whitespace-nowrap transition-colors cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8BC34A]/50 disabled:opacity-50 disabled:pointer-events-none",
          VARIANT_CLASSES[variant],
          SIZE_CLASSES[size],
          className
        )}
        {...props}
      >
        {isLoading ? (
          <svg
            className="animate-spin h-4 w-4 shrink-0 text-current"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="3"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
            />
          </svg>
        ) : (
          leftIcon && <span className="shrink-0 inline-flex items-center">{renderBtnIcon(leftIcon)}</span>
        )}
        <span className="inline-flex items-center gap-1.5 truncate">{children}</span>
        {!isLoading && rightIcon && (
          <span className="shrink-0 inline-flex items-center">{renderBtnIcon(rightIcon)}</span>
        )}
      </button>
    );
  }
);

Button.displayName = "Button";
