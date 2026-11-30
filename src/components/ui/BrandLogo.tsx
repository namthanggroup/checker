"use client";

import Link from "next/link";

export interface BrandLogoProps {
  /** Tên ứng dụng hiển thị dưới dòng NAM THẮNG GROUP */
  appName?: string;
  /** Chế độ thu gọn (chỉ hiện hình Logo tỉ lệ 9:5.8 khi thu gọn Sidebar) */
  collapsed?: boolean;
  /** Đường dẫn khi bấm vào Logo */
  href?: string;
  /** Callback khi click (ví dụ đóng mobile drawer) */
  onClick?: () => void;
  /** Kích thước hiển thị: sm (cao 29px), md (cao 35px - chuẩn Sidebar), lg (cao 46px) */
  size?: "sm" | "md" | "lg";
}

const SIZE_MAP = {
  // Tỉ lệ chuẩn Ngang 9X : Cao 5.8X (aspect-[90/58])
  sm: { box: "w-[45px] h-[29px]", title: "text-xs", sub: "text-[10px]" },
  md: { box: "w-[54px] h-[35px]", title: "text-[13px]", sub: "text-[11px]" },
  lg: { box: "w-[72px] h-[46px]", title: "text-base", sub: "text-xs" },
};

export function BrandLogo({
  appName = "Quản Lý Phương Tiện",
  collapsed = false,
  href = "/",
  onClick,
  size = "md",
}: BrandLogoProps) {
  const s = SIZE_MAP[size];

  return (
    <Link
      href={href}
      onClick={onClick}
      className="inline-flex items-center gap-2.5 group select-none focus:outline-none"
      title={`NAM THẮNG GROUP - ${appName}`}
    >
      {/* Khung Logo khóa cứng tỉ lệ Ngang 9X : Cao 5.8X */}
      <div
        className={`${s.box} aspect-[90/58] shrink-0 relative flex items-center justify-center rounded-md bg-white p-0.5 border border-slate-200/80 shadow-2xs group-hover:border-[#8BC34A] transition-colors overflow-hidden`}
      >
        <img
          src="/images/logo-nam-thang.png"
          alt="Nam Thắng Group Logo"
          className="w-full h-full object-contain"
        />
      </div>

      {/* Cụm chữ Thương hiệu & Tên App */}
      {!collapsed && (
        <div className="flex flex-col min-w-0">
          <span
            className={`font-heading font-extrabold text-[#0F172A] ${s.title} tracking-tight leading-tight uppercase group-hover:text-[#2E7D32] transition-colors truncate`}
          >
            NAM THẮNG GROUP
          </span>
          <span
            className={`${s.sub} font-semibold text-[#2E7D32] leading-tight truncate mt-0.5`}
          >
            {appName}
          </span>
        </div>
      )}
    </Link>
  );
}
