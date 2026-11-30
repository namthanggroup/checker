"use client";

import React, { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Search, Check, X } from "lucide-react";
import clsx from "clsx";

export interface SearchableOption {
  value: string | number;
  label: string;
  subLabel?: string;
  sublabel?: string;
  badge?: string;
  disabled?: boolean;
}

export type SelectOption = SearchableOption;

export interface SearchableSelectProps {
  label?: string;
  options: SearchableOption[];
  value: string | number | null | undefined;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  required?: boolean;
  disabled?: boolean;
  allowClear?: boolean;
  clearable?: boolean;
  mono?: boolean;
  size?: "sm" | "md";
  className?: string;
  id?: string;
}

export function removeVietnameseTones(str: string): string {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .trim();
}

export function SearchableSelect({
  label,
  options,
  value,
  onChange,
  placeholder = "-- Chọn mục --",
  searchPlaceholder = "Gõ từ khóa để tìm nhanh...",
  emptyText = "Không tìm thấy kết quả phù hợp",
  required = false,
  disabled = false,
  allowClear = false,
  clearable,
  mono = false,
  size = "md",
  className = "",
  id,
}: SearchableSelectProps) {
  const effectiveAllowClear = clearable !== undefined ? clearable : allowClear;
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    openUpward: boolean;
  }>({ top: 0, left: 0, width: 260, openUpward: false });

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const stringValue = value === null || value === undefined ? "" : String(value);

  const selectedOption = useMemo(
    () => options.find((opt) => String(opt.value) === stringValue),
    [options, stringValue]
  );

  const filteredOptions = useMemo(() => {
    if (!searchQuery.trim()) return options;
    const normalizedQuery = removeVietnameseTones(searchQuery);
    const rawLower = searchQuery.toLowerCase().trim();
    return options.filter((opt) => {
      const hay = `${opt.label} ${opt.subLabel || ""} ${opt.badge || ""} ${opt.value}`;
      return (
        hay.toLowerCase().includes(rawLower) ||
        removeVietnameseTones(hay).includes(normalizedQuery)
      );
    });
  }, [options, searchQuery]);

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const spaceBelow = viewportHeight - rect.bottom;
    const estimatedHeight = 320;
    const openUpward = spaceBelow < estimatedHeight && rect.top > spaceBelow;
    const width = Math.max(rect.width, 240);

    setCoords({
      top: openUpward ? rect.top - 4 : rect.bottom + 4,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      width,
      openUpward,
    });
  }, []);

  const handleOpen = () => {
    if (disabled) return;
    updatePosition();
    setSearchQuery("");
    const currentIdx = options.findIndex((o) => String(o.value) === stringValue);
    setHighlightIndex(currentIdx >= 0 ? currentIdx : 0);
    setIsOpen(true);
  };

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 15);

    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        dropdownRef.current &&
        !dropdownRef.current.contains(target)
      ) {
        setIsOpen(false);
      }
    };

    const handleScrollOrResize = (e: Event) => {
      if (dropdownRef.current && e.target && dropdownRef.current.contains(e.target as Node)) {
        return;
      }
      updatePosition();
    };

    window.addEventListener("mousedown", handleOutsideClick);
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("scroll", handleScrollOrResize, true);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("mousedown", handleOutsideClick);
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("scroll", handleScrollOrResize, true);
    };
  }, [isOpen, updatePosition]);

  useEffect(() => {
    setHighlightIndex(0);
  }, [searchQuery]);

  const handleSelect = (val: string | number) => {
    onChange(String(val));
    setIsOpen(false);
    setSearchQuery("");
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen) {
      if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
        e.preventDefault();
        handleOpen();
      }
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIndex((prev) =>
        filteredOptions.length > 0 ? (prev + 1) % filteredOptions.length : 0
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIndex((prev) =>
        filteredOptions.length > 0
          ? (prev - 1 + filteredOptions.length) % filteredOptions.length
          : 0
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = filteredOptions[highlightIndex];
      if (item && !item.disabled) {
        handleSelect(item.value);
      }
    }
  };

  const heightClass = size === "sm" ? "h-8 text-xs" : "h-9 text-sm";

  return (
    <div ref={containerRef} className={clsx("relative w-full", className)}>
      {label && (
        <label className="block text-[13px] font-medium text-[#334155] mb-1.5">
          {label}
        </label>
      )}
      {/* Hidden input để hỗ trợ HTML5 required validation trong form */}
      {required && (
        <input
          type="text"
          required
          value={stringValue}
          onChange={() => {}}
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only pointer-events-none absolute inset-0 opacity-0"
        />
      )}

      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => (isOpen ? setIsOpen(false) : handleOpen())}
        onKeyDown={handleKeyDown}
        className={clsx(
          "w-full px-3 rounded-md border text-left flex items-center justify-between gap-2 transition-all cursor-pointer select-none",
          heightClass,
          mono && "font-mono",
          disabled
            ? "bg-[#F1F5F9] text-[#94A3B8] border-[#E2E8F0] cursor-not-allowed"
            : isOpen
            ? "bg-white border-[#8BC34A] ring-2 ring-[#8BC34A]/30 text-[#0F172A]"
            : "bg-white border-[#CBD5E1] hover:border-[#94A3B8] text-[#0F172A]"
        )}
      >
        <span
          className={clsx(
            "truncate flex-1",
            selectedOption ? "font-medium text-[#0F172A]" : "text-[#64748B]"
          )}
        >
          {selectedOption ? selectedOption.label : placeholder}
        </span>

        <span className="flex items-center gap-1 shrink-0">
          {allowClear && stringValue !== "" && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                onChange("");
              }}
              className="p-0.5 rounded hover:bg-[#F1F5F9] text-[#64748B] hover:text-[#DC2626]"
              title="Xóa lựa chọn"
            >
              <X className="w-3.5 h-3.5" />
            </span>
          )}
          <ChevronDown
            className={clsx(
              "w-4 h-4 text-[#64748B] transition-transform duration-150",
              isOpen && "rotate-180 text-[#2E7D32]"
            )}
          />
        </span>
      </button>

      {isOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={dropdownRef}
            style={{
              position: "fixed",
              top: coords.openUpward ? undefined : coords.top,
              bottom: coords.openUpward ? window.innerHeight - coords.top : undefined,
              left: coords.left,
              width: coords.width,
              zIndex: 10050,
            }}
            className="bg-white rounded-lg border border-[#CBD5E1] shadow-xl overflow-hidden animate-in fade-in duration-100"
          >
            {/* Thanh tìm kiếm cố định trên đầu Dropdown */}
            <div className="p-2 bg-[#F8FAFC] border-b border-[#E2E8F0]">
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={searchPlaceholder}
                  className="w-full h-8 pl-8 pr-7 text-xs rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#8BC34A] focus:ring-2 focus:ring-[#8BC34A]/25"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      searchInputRef.current?.focus();
                    }}
                    className="absolute right-2 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                    title="Xóa từ khóa"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="mt-1 flex items-center justify-between px-1 text-[10px] text-[#64748B]">
                <span>
                  Hiển thị{" "}
                  <strong className="font-mono text-[#0F172A]">{filteredOptions.length}</strong> /{" "}
                  <span className="font-mono">{options.length}</span> mục
                </span>
                <span>↑↓ Chọn · Enter Xác nhận</span>
              </div>
            </div>

            {/* Danh sách lựa chọn */}
            <div className="max-h-60 overflow-y-auto divide-y divide-[#F1F5F9] py-1">
              {filteredOptions.length === 0 ? (
                <div className="py-5 px-3 text-center text-xs text-[#64748B]">{emptyText}</div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = String(opt.value) === stringValue;
                  const isHighlighted = idx === highlightIndex;

                  return (
                    <button
                      key={`${opt.value}_${idx}`}
                      type="button"
                      disabled={opt.disabled}
                      onMouseEnter={() => setHighlightIndex(idx)}
                      onClick={() => !opt.disabled && handleSelect(opt.value)}
                      className={clsx(
                        "w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer",
                        mono && "font-mono",
                        opt.disabled
                          ? "opacity-50 cursor-not-allowed bg-slate-50"
                          : isSelected
                          ? "bg-[#F1F8E9] text-[#0F1F0E] font-semibold"
                          : isHighlighted
                          ? "bg-[#F8FAFC] text-[#0F172A]"
                          : "text-[#0F172A] hover:bg-[#F1F8E9]/60"
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate">{opt.label}</div>
                        {opt.subLabel && (
                          <div className="text-[11px] text-[#64748B] truncate mt-0.5 font-mono font-normal">
                            {opt.subLabel}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {opt.badge && (
                          <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded bg-[#E0F2FE] text-[#0369A1] border border-[#BAE6FD]">
                            {opt.badge}
                          </span>
                        )}
                        {isSelected && <Check className="w-4 h-4 text-[#2E7D32] shrink-0" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
