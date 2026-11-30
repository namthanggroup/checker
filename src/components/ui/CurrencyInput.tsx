"use client";

import React, { useState, useEffect } from "react";

export interface CurrencyInputProps {
  value: number | string | null | undefined;
  onChange: (numericValue: number) => void;
  placeholder?: string;
  disabled?: boolean;
  allowNegative?: boolean;
  suffix?: string;
  size?: "sm" | "md";
  align?: "right" | "left";
  className?: string;
  id?: string;
}

export function formatThousandDots(val: number | string | null | undefined, allowNegative = false): string {
  if (val === null || val === undefined || val === "") return "";
  const rawStr = String(val).trim();
  const isNeg = allowNegative && rawStr.startsWith("-");
  const digits = rawStr.replace(/\D/g, "");
  if (!digits) return isNeg ? "-" : "";
  const num = Number(digits);
  if (isNaN(num)) return "";
  const formatted = new Intl.NumberFormat("vi-VN").format(num);
  return isNeg ? `-${formatted}` : formatted;
}

export function parseThousandDots(displayStr: string, allowNegative = false): number {
  if (!displayStr) return 0;
  const isNeg = allowNegative && displayStr.trim().startsWith("-");
  const digits = displayStr.replace(/\D/g, "");
  if (!digits) return 0;
  const num = Number(digits);
  return isNeg ? -num : num;
}

export function CurrencyInput({
  value,
  onChange,
  placeholder = "0",
  disabled = false,
  allowNegative = false,
  suffix = "đ",
  size = "md",
  align = "right",
  className = "",
  id,
}: CurrencyInputProps) {
  const [displayValue, setDisplayValue] = useState<string>(() =>
    formatThousandDots(value, allowNegative)
  );
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!isFocused) {
      setDisplayValue(formatThousandDots(value, allowNegative));
    }
  }, [value, allowNegative, isFocused]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw === "" || (allowNegative && raw === "-")) {
      setDisplayValue(raw);
      onChange(0);
      return;
    }

    const formatted = formatThousandDots(raw, allowNegative);
    setDisplayValue(formatted);
    const numeric = parseThousandDots(formatted, allowNegative);
    onChange(numeric);
  };

  const heightClass = size === "sm" ? "h-8 text-xs" : "h-9 text-sm";
  const alignClass = align === "right" ? "text-right" : "text-left";

  return (
    <div className={`relative flex items-center w-full ${className}`}>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        disabled={disabled}
        value={displayValue}
        placeholder={placeholder}
        onFocus={(e) => {
          setIsFocused(true);
          e.target.select();
        }}
        onBlur={() => {
          setIsFocused(false);
          setDisplayValue(formatThousandDots(value, allowNegative));
        }}
        onChange={handleChange}
        className={`w-full ${heightClass} ${
          suffix ? "pr-7 pl-3" : "px-3"
        } ${alignClass} font-mono font-semibold rounded-md border transition-all ${
          disabled
            ? "bg-[#F1F5F9] text-[#94A3B8] border-[#E2E8F0] cursor-not-allowed"
            : "bg-white text-[#0F172A] border-[#CBD5E1] focus:outline-none focus:border-[#8BC34A] focus:ring-2 focus:ring-[#8BC34A]/30"
        }`}
      />
      {suffix && (
        <span className="absolute right-2.5 text-xs font-mono text-[#64748B] pointer-events-none select-none">
          {suffix}
        </span>
      )}
    </div>
  );
}
