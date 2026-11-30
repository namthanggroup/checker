"use client";

import clsx from "clsx";
import {
  toVietnameseStatus,
  getStatusStyle,
  SEMANTIC_TIER_STYLES,
  type SemanticStatusTier,
} from "@/lib/utils/status-vietnamese";

export interface StatusBadgeProps {
  /** Giá trị mã trạng thái (ví dụ: ACTIVE, DANG_CHAY, HET_HAN...) */
  value?: string | null;
  /** Nhãn ghi đè nếu muốn hiển thị chuỗi tùy chỉnh */
  label?: string;
  /** Ép cấp màu ngữ nghĩa trực tiếp (nếu không truyền sẽ tự suy luận từ value/label) */
  tier?: SemanticStatusTier;
  /** Alias cho tier */
  status?: SemanticStatusTier | "info";
  /** Hiển thị chấm tròn trạng thái bên trái */
  showDot?: boolean;
  /** Cỡ hiển thị */
  size?: "xs" | "sm";
  className?: string;
}

export function StatusBadge({
  value,
  label,
  tier,
  status,
  showDot = false,
  size = "sm",
  className,
}: StatusBadgeProps) {
  const raw = label || value || "";
  const text = toVietnameseStatus(raw);
  const autoStyle = getStatusStyle(raw);
  const effectiveTier: SemanticStatusTier | undefined =
    tier || (status === "info" ? "ev" : status);
  const resolvedStyle = effectiveTier ? SEMANTIC_TIER_STYLES[effectiveTier] : autoStyle;

  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1.5 rounded-md font-semibold border leading-tight whitespace-nowrap",
        size === "xs" ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-0.5 text-xs",
        resolvedStyle.badgeClass,
        className
      )}
    >
      {showDot && (
        <span
          className={clsx("w-1.5 h-1.5 rounded-full shrink-0", resolvedStyle.dotClass)}
          aria-hidden="true"
        />
      )}
      <span>{text}</span>
    </span>
  );
}
