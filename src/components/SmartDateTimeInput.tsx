'use client';

import React, { useState, useEffect, useRef } from 'react';
import { Calendar, X } from 'lucide-react';

const pad2 = (n: number) => String(n).padStart(2, '0');

export function isValidCalendarParts(
  y: number,
  mo: number,
  d: number,
  hh: number,
  mi: number,
  ss: number
): boolean {
  if (
    !Number.isInteger(y) ||
    !Number.isInteger(mo) ||
    !Number.isInteger(d) ||
    !Number.isInteger(hh) ||
    !Number.isInteger(mi) ||
    !Number.isInteger(ss)
  ) {
    return false;
  }
  if (y < 2000 || y > 2100) return false;
  if (mo < 1 || mo > 12) return false;
  const maxDay = new Date(y, mo, 0).getDate();
  if (d < 1 || d > maxDay) return false;
  if (hh < 0 || hh > 23) return false;
  if (mi < 0 || mi > 59) return false;
  if (ss < 0 || ss > 59) return false;
  return true;
}

function buildResult(
  y: number,
  mo: number,
  d: number,
  hh: number,
  mi: number,
  ss: number
): { iso: string; display: string } | null {
  if (!isValidCalendarParts(y, mo, d, hh, mi, ss)) return null;
  const iso = `${y}-${pad2(mo)}-${pad2(d)}T${pad2(hh)}:${pad2(mi)}:${pad2(ss)}`;
  const display = `${pad2(d)}/${pad2(mo)}/${y} ${pad2(hh)}:${pad2(mi)}:${pad2(ss)}`;
  return { iso, display };
}

/**
 * Xác định ngày mặc định khi người dùng chỉ gõ nhanh Giờ:Phút(:Giây).
 * Ca kinh doanh đối soát chạy từ 05:00 ngày D đến 05:00 ngày D+1:
 * - Giờ >= 05:00 -> ghép ngày caDoiSoat (D)
 * - Giờ 00:00..04:59 -> ghép ngày kế tiếp (D + 1)
 */
export function resolveDateForTimeOnly(
  hh: number,
  caDoiSoat?: string
): { y: number; mo: number; d: number } {
  const m = String(caDoiSoat || '')
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (hh >= 0 && hh < 5) {
      const dt = new Date(Date.UTC(y, mo - 1, d + 1));
      return {
        y: dt.getUTCFullYear(),
        mo: dt.getUTCMonth() + 1,
        d: dt.getUTCDate(),
      };
    }
    return { y, mo, d };
  }
  const now = new Date();
  return {
    y: now.getFullYear(),
    mo: now.getMonth() + 1,
    d: now.getDate(),
  };
}

/**
 * Giải mã linh hoạt mọi kiểu gõ phím / dán chuỗi ngày giờ sang chuẩn ISO local & VN:
 * - Gõ đủ số liền mạch: 251120261620 -> 25/11/2026 16:20:00
 * - Gõ đủ 14 số có giây: 25112026162045 -> 25/11/2026 16:20:45
 * - Gõ tắt chỉ giờ phút (3-6 số): 930 -> 09:30:00, 1620 -> 16:20:00, 162045 -> 16:20:45 (tự ghép ngày caDoiSoat)
 * - Chuỗi chuẩn VN / ISO / Excel: "25/11/2026 16:20", "2026-11-25T16:20:00", "16:20:30 25/11/2026", "16h20"...
 */
export function parseSmartDateTimeInput(
  raw: string,
  caDoiSoat?: string
): { iso: string; display: string } | null {
  const s = String(raw || '').trim();
  if (!s) return null;

  // 1. ISO: YYYY[-/]MM[-/]DD([T ]HH:mm(:ss)?)?
  const mIso = s.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+(\d{1,2})[:hH](\d{1,2})(?:[:mM](\d{1,2}))?)?$/
  );
  if (mIso) {
    const [, y, mo, d, hh = '0', mi = '0', ss = '0'] = mIso;
    return buildResult(Number(y), Number(mo), Number(d), Number(hh), Number(mi), Number(ss));
  }

  // 2. VN 4-digit year: DD[-/]MM[-/]YYYY([T ]HH:mm(:ss)?)?
  const mVn = s.match(
    /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[T\s,]+(\d{1,2})[:hH](\d{1,2})(?:[:mM](\d{1,2}))?)?$/
  );
  if (mVn) {
    const [, d, mo, y, hh = '0', mi = '0', ss = '0'] = mVn;
    return buildResult(Number(y), Number(mo), Number(d), Number(hh), Number(mi), Number(ss));
  }

  // 3. VN 2-digit year with separators: DD[-/]MM[-/]YY([T ]HH:mm(:ss)?)?
  const mVn2 = s.match(
    /^(\d{1,2})[-/](\d{1,2})[-/](\d{2})(?:[T\s,]+(\d{1,2})[:hH](\d{1,2})(?:[:mM](\d{1,2}))?)?$/
  );
  if (mVn2) {
    const [, d, mo, yy, hh = '0', mi = '0', ss = '0'] = mVn2;
    return buildResult(
      2000 + Number(yy),
      Number(mo),
      Number(d),
      Number(hh),
      Number(mi),
      Number(ss)
    );
  }

  // 4. Giờ trước - Ngày sau (hay gặp khi copy từ báo cáo/GPS): HH:mm(:ss)? DD/MM/YYYY
  const mTimeFirst = s.match(
    /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?[\s,]+(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/
  );
  if (mTimeFirst) {
    const [, hh, mi, ss = '0', d, mo, y] = mTimeFirst;
    return buildResult(Number(y), Number(mo), Number(d), Number(hh), Number(mi), Number(ss));
  }

  // 5. Chỉ gõ giờ có dấu : hoặc h (VD: "9:30", "16:20", "16:20:15", "16h20")
  if (!s.includes('/') && !s.includes('-')) {
    const mTimeColon = s.match(/^(\d{1,2})[:hH](\d{1,2})(?:[:mM](\d{1,2}))?[sS]?$/);
    if (mTimeColon) {
      const hh = Number(mTimeColon[1]);
      const mi = Number(mTimeColon[2]);
      const ss = Number(mTimeColon[3] || '0');
      const { y, mo, d } = resolveDateForTimeOnly(hh, caDoiSoat);
      return buildResult(y, mo, d, hh, mi, ss);
    }
  }

  // 6. Giải mã dãy chữ số liền mạch (không cần gõ dấu phân cách)
  const digits = s.replace(/\D/g, '');
  if (!digits) return null;

  // 3-6 chữ số -> hiểu là Giờ:Phút(:Giây) trong ca đối soát (trừ khi user chủ động gõ 2 dấu /)
  const slashCount = (s.match(/\//g) || []).length;
  if (slashCount < 2 && digits.length >= 3 && digits.length <= 6) {
    let hh = -1;
    let mi = -1;
    let ss = 0;
    if (digits.length === 3) {
      // VD: 830 -> 08:30:00
      hh = Number(digits[0]);
      mi = Number(digits.slice(1, 3));
    } else if (digits.length === 4) {
      // VD: 1620 -> 16:20:00, 0910 -> 09:10:00
      hh = Number(digits.slice(0, 2));
      mi = Number(digits.slice(2, 4));
    } else if (digits.length === 5) {
      // VD: 83015 -> 08:30:15
      hh = Number(digits[0]);
      mi = Number(digits.slice(1, 3));
      ss = Number(digits.slice(3, 5));
    } else if (digits.length === 6) {
      // VD: 162045 -> 16:20:45
      hh = Number(digits.slice(0, 2));
      mi = Number(digits.slice(2, 4));
      ss = Number(digits.slice(4, 6));
    }
    const { y, mo, d } = resolveDateForTimeOnly(hh, caDoiSoat);
    return buildResult(y, mo, d, hh, mi, ss);
  }

  // 8 chữ số: DDMMYYYY -> 00:00:00
  if (digits.length === 8) {
    const d = Number(digits.slice(0, 2));
    const mo = Number(digits.slice(2, 4));
    const y = Number(digits.slice(4, 8));
    return buildResult(y, mo, d, 0, 0, 0);
  }

  // 10 chữ số: DDMMYYYYHH hoặc DDMMYYHHmm
  if (digits.length === 10) {
    const d = Number(digits.slice(0, 2));
    const mo = Number(digits.slice(2, 4));
    const y4 = Number(digits.slice(4, 8));
    if (y4 >= 2000 && y4 <= 2099) {
      const hh = Number(digits.slice(8, 10));
      const res4 = buildResult(y4, mo, d, hh, 0, 0);
      if (res4) return res4;
    }
    const y2 = 2000 + Number(digits.slice(4, 6));
    const hh = Number(digits.slice(6, 8));
    const mi = Number(digits.slice(8, 10));
    return buildResult(y2, mo, d, hh, mi, 0);
  }

  // 11 chữ số: DDMMYYYYHmm (VD: 25112026830 -> 25/11/2026 08:30:00)
  if (digits.length === 11) {
    const d = Number(digits.slice(0, 2));
    const mo = Number(digits.slice(2, 4));
    const y = Number(digits.slice(4, 8));
    const hh = Number(digits[8]);
    const mi = Number(digits.slice(9, 11));
    return buildResult(y, mo, d, hh, mi, 0);
  }

  // 12 chữ số: DDMMYYYYHHmm (VD: 251120261620 -> 25/11/2026 16:20:00)
  if (digits.length === 12) {
    const d = Number(digits.slice(0, 2));
    const mo = Number(digits.slice(2, 4));
    const y = Number(digits.slice(4, 8));
    const hh = Number(digits.slice(8, 10));
    const mi = Number(digits.slice(10, 12));
    return buildResult(y, mo, d, hh, mi, 0);
  }

  // 13 chữ số: DDMMYYYYHHmms (hoặc DDMMYYYYHmmss)
  if (digits.length === 13) {
    const d = Number(digits.slice(0, 2));
    const mo = Number(digits.slice(2, 4));
    const y = Number(digits.slice(4, 8));
    const hh2 = Number(digits.slice(8, 10));
    const mi2 = Number(digits.slice(10, 12));
    const ss1 = Number(digits[12]) * 10;
    const res = buildResult(y, mo, d, hh2, mi2, ss1);
    if (res) return res;
  }

  // 14 chữ số: DDMMYYYYHHmmss
  if (digits.length === 14) {
    const d = Number(digits.slice(0, 2));
    const mo = Number(digits.slice(2, 4));
    const y = Number(digits.slice(4, 8));
    const hh = Number(digits.slice(8, 10));
    const mi = Number(digits.slice(10, 12));
    const ss = Number(digits.slice(12, 14));
    return buildResult(y, mo, d, hh, mi, ss);
  }

  return null;
}

export function isoToDisplayVN(val: string, caDoiSoat?: string): string {
  if (!val) return '';
  const parsed = parseSmartDateTimeInput(val, caDoiSoat);
  return parsed ? parsed.display : val;
}

export function addMinutesToIsoLocal(isoOrRaw: string, addMinutes: number, caDoiSoat?: string): string {
  const parsed = parseSmartDateTimeInput(isoOrRaw, caDoiSoat);
  if (!parsed) return isoOrRaw;
  const m = parsed.iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return parsed.iso;
  const [, y, mo, d, hh, mi, ss] = m.map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d, hh, mi + addMinutes, ss));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}T${pad2(
    dt.getUTCHours()
  )}:${pad2(dt.getUTCMinutes())}:${pad2(dt.getUTCSeconds())}`;
}

function positionAfterNthDigit(formatted: string, n: number): number {
  if (n <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (/\d/.test(formatted[i])) {
      seen++;
      if (seen === n) return i + 1;
    }
  }
  return formatted.length;
}

function formatDigitsAsVNDateTime(d: string): string {
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  if (d.length <= 8) return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
  if (d.length <= 10) return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4, 8)} ${d.slice(8)}`;
  if (d.length <= 12) {
    return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4, 8)} ${d.slice(8, 10)}:${d.slice(10)}`;
  }
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4, 8)} ${d.slice(8, 10)}:${d.slice(
    10,
    12
  )}:${d.slice(12, 14)}`;
}

function formatDigitsAsTimeOnly(d: string): string {
  if (d.length === 3 && Number(d.slice(0, 2)) > 23) {
    // VD: 930 -> 9:30
    return `${d[0]}:${d.slice(1, 3)}`;
  }
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}:${d.slice(2)}`;
  return `${d.slice(0, 2)}:${d.slice(2, 4)}:${d.slice(4, 6)}`;
}

export function formatLiveTyping(
  rawInput: string,
  cursorIndex: number,
  prevText: string
): { formatted: string; nextCursor: number } {
  if (!rawInput.trim()) {
    return { formatted: '', nextCursor: 0 };
  }

  // Nếu dán chuỗi ISO (YYYY-MM-DD...) -> chuyển ngay sang DD/MM/YYYY HH:mm:ss
  if (/^\s*\d{4}-\d{1,2}-\d{1,2}/.test(rawInput)) {
    const parsed = parseSmartDateTimeInput(rawInput);
    if (parsed) {
      return { formatted: parsed.display, nextCursor: parsed.display.length };
    }
  }

  // Tự động thêm số 0 đứng trước nếu người dùng chủ động gõ dấu / hoặc : sau 1 chữ số (VD: "5/" -> "05/")
  let normalizedRaw = rawInput;
  let cursorAdjust = 0;
  if (/^\d\/$/.test(normalizedRaw)) {
    normalizedRaw = `0${normalizedRaw}`;
    cursorAdjust = 1;
  } else if (/^\d{2}\/\d\/$/.test(normalizedRaw)) {
    normalizedRaw = `${normalizedRaw.slice(0, 3)}0${normalizedRaw.slice(3)}`;
    cursorAdjust = 1;
  } else if (/^\d{2}\/\d{2}\/\d{4}\s+\d:$/.test(normalizedRaw)) {
    normalizedRaw = `${normalizedRaw.slice(0, 11)}0${normalizedRaw.slice(11)}`;
    cursorAdjust = 1;
  }

  const adjCursor = Math.min(normalizedRaw.length, Math.max(0, cursorIndex + cursorAdjust));

  // Nếu người dùng tự gõ giờ có dấu ':' hoặc 'h' mà không có dấu '/' (VD: "9:30", "16:20")
  if (!normalizedRaw.includes('/') && /[:hH]/.test(normalizedRaw) && normalizedRaw.length <= 10) {
    const cleaned = normalizedRaw.replace(/[^\d:hH]/g, '');
    return { formatted: cleaned, nextCursor: Math.min(cleaned.length, adjCursor) };
  }

  const prevDigits = prevText.replace(/\D/g, '');
  let rawDigits = normalizedRaw.replace(/\D/g, '');
  let digitsBeforeCursor = normalizedRaw.slice(0, adjCursor).replace(/\D/g, '').length;

  // Chế độ ghi đè thông minh (Overwrite): khi ô đã đầy đủ 14 chữ số mà user đặt con trỏ ở giữa và gõ thêm 1 số
  if (prevDigits.length === 14 && rawDigits.length === 15 && digitsBeforeCursor >= 1) {
    const idx = digitsBeforeCursor - 1;
    rawDigits = rawDigits.slice(0, idx + 1) + rawDigits.slice(idx + 2);
  }

  const digits = rawDigits.slice(0, 14);
  digitsBeforeCursor = Math.min(digits.length, digitsBeforeCursor);

  // Nhận diện sớm khi user xóa trắng và chỉ gõ nhanh Giờ:Phút (VD: 1620, 0830, 930, 0015)
  const isDefinitelyTimeOnly =
    !normalizedRaw.includes('/') &&
    digits.length <= 6 &&
    ((digits.length >= 2 && Number(digits.slice(0, 2)) === 0) ||
      (digits.length === 3 && Number(digits.slice(0, 2)) > 31) ||
      (digits.length >= 3 &&
        Number(digits.slice(0, 2)) <= 23 &&
        Number(digits[2]) >= 2 &&
        Number(digits[2]) <= 5));

  const formatted = isDefinitelyTimeOnly
    ? formatDigitsAsTimeOnly(digits)
    : formatDigitsAsVNDateTime(digits);

  const nextCursor = positionAfterNthDigit(formatted, digitsBeforeCursor);
  return { formatted, nextCursor };
}

export interface SmartDateTimeInputProps {
  value: string;
  onChange: (isoLocalValue: string) => void;
  onRawChange?: (rawText: string) => void;
  onUserInteract?: () => void;
  caDoiSoat?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

export default function SmartDateTimeInput({
  value,
  onChange,
  onRawChange,
  onUserInteract,
  caDoiSoat,
  required = false,
  disabled = false,
  placeholder = 'DD/MM/YYYY HH:mm:ss (hoặc gõ 1620)',
  className = '',
  inputRef,
}: SmartDateTimeInputProps) {
  const internalRef = useRef<HTMLInputElement | null>(null);
  const resolvedInputRef = inputRef || internalRef;
  const hiddenPickerRef = useRef<HTMLInputElement | null>(null);
  const isFocusedRef = useRef(false);
  const isPointerDownRef = useRef(false);
  const lastEmittedIsoRef = useRef<string>(value);

  const [text, setText] = useState<string>(() => isoToDisplayVN(value, caDoiSoat));
  const [hasError, setHasError] = useState(false);

  const emitChange = (nextIso: string) => {
    lastEmittedIsoRef.current = nextIso;
    onChange(nextIso);
  };

  useEffect(() => {
    const externalChanged = value !== lastEmittedIsoRef.current;
    if (!isFocusedRef.current || externalChanged) {
      lastEmittedIsoRef.current = value;
      const nextDisplay = isoToDisplayVN(value, caDoiSoat);
      setText(nextDisplay);
      onRawChange?.(nextDisplay);
      setHasError(false);

      if (
        externalChanged &&
        isFocusedRef.current &&
        !isPointerDownRef.current &&
        /^\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}(:\d{2})?$/.test(nextDisplay)
      ) {
        const target = resolvedInputRef.current;
        requestAnimationFrame(() => {
          if (target && document.activeElement === target) {
            target.setSelectionRange(11, nextDisplay.length);
          }
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, caDoiSoat]);

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    isFocusedRef.current = true;
    const currentVal = e.currentTarget.value;
    const fromPointer = isPointerDownRef.current;
    isPointerDownRef.current = false;

    // Khi di chuyển bằng phím Tab (không phải click chuột trực tiếp vào vị trí cụ thể):
    // Tự động bôi đen phần Giờ:Phút:Giây (16:20:00) để user chỉ cần gõ 4 phím số (VD: 1435) rồi Tab tiếp!
    // Nếu muốn gõ lại cả ngày tháng, user chỉ cần nhấn Ctrl+A.
    if (!fromPointer && /^\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}(:\d{2})?$/.test(currentVal)) {
      const target = e.currentTarget;
      requestAnimationFrame(() => {
        if (document.activeElement === target) {
          target.setSelectionRange(11, currentVal.length);
        }
      });
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onUserInteract?.();
    const rawVal = e.target.value;
    const caret = e.target.selectionStart ?? rawVal.length;
    const { formatted, nextCursor } = formatLiveTyping(rawVal, caret, text);

    setText(formatted);
    onRawChange?.(formatted);
    setHasError(false);

    if (!formatted.trim()) {
      emitChange('');
    } else {
      // Chỉ emit ngay khi đã đủ độ dài rõ ràng (12/14 số ngày+giờ hoặc chuỗi chuẩn),
      // còn gõ tắt 3-6 số (VD: 1620) sẽ tự hoàn chỉnh ngay khi nhấn Tab / Blur / Submit
      const digitCount = formatted.replace(/\D/g, '').length;
      if (digitCount === 12 || digitCount === 14) {
        const parsed = parseSmartDateTimeInput(formatted, caDoiSoat);
        if (parsed) {
          emitChange(parsed.iso);
        }
      }
    }

    const inputEl = e.target;
    requestAnimationFrame(() => {
      if (document.activeElement === inputEl) {
        inputEl.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const commitCurrentText = (currentText: string) => {
    const trimmed = currentText.trim();
    if (!trimmed) {
      setHasError(false);
      emitChange('');
      onRawChange?.('');
      return;
    }
    const parsed = parseSmartDateTimeInput(trimmed, caDoiSoat);
    if (parsed) {
      setText(parsed.display);
      onRawChange?.(parsed.display);
      setHasError(false);
      emitChange(parsed.iso);
    } else {
      setHasError(true);
    }
  };

  const handleBlur = () => {
    isFocusedRef.current = false;
    isPointerDownRef.current = false;
    commitCurrentText(text);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      // Chuẩn hóa ngay trước khi form xử lý submit hoặc Ctrl+Enter
      commitCurrentText(text);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (!pasted) return;
    const parsed = parseSmartDateTimeInput(pasted.trim(), caDoiSoat);
    if (parsed) {
      e.preventDefault();
      onUserInteract?.();
      setText(parsed.display);
      onRawChange?.(parsed.display);
      setHasError(false);
      emitChange(parsed.iso);
    }
  };

  const openNativePicker = () => {
    if (disabled) return;
    const picker = hiddenPickerRef.current;
    if (!picker) return;
    try {
      if (typeof (picker as any).showPicker === 'function') {
        (picker as any).showPicker();
      } else {
        picker.focus();
        picker.click();
      }
    } catch {
      picker.focus();
      picker.click();
    }
  };

  const pickerValue = (() => {
    const parsed = parseSmartDateTimeInput(text || value, caDoiSoat);
    return parsed ? parsed.iso : '';
  })();

  return (
    <div className="relative">
      <div className="relative flex items-center">
        <input
          ref={resolvedInputRef}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          required={required}
          disabled={disabled}
          value={text}
          placeholder={placeholder}
          onMouseDown={() => {
            isPointerDownRef.current = true;
          }}
          onFocus={handleFocus}
          onChange={handleChange}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          title="Gõ liên tục số DDMMYYYYHHmm (VD: 251120261620) hoặc chỉ cần gõ GiờPhút (VD: 1620) rồi nhấn Tab"
          className={
            className ||
            `w-full pl-2.5 ${!required && text ? 'pr-12' : 'pr-8'} py-2 rounded-lg border ${
              hasError
                ? 'border-rose-400 bg-rose-50/40 focus:ring-rose-500'
                : 'border-slate-300 bg-white focus:ring-emerald-500'
            } font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 transition`
          }
        />

        <div className="absolute right-1.5 inset-y-0 flex items-center gap-0.5">
          {!required && text && !disabled && (
            <button
              type="button"
              tabIndex={-1}
              onClick={() => {
                onUserInteract?.();
                setText('');
                onRawChange?.('');
                setHasError(false);
                emitChange('');
                resolvedInputRef.current?.focus();
              }}
              title="Xóa thời gian"
              className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
            >
              <X size={12} />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            onClick={openNativePicker}
            title="Chọn từ lịch (hoặc gõ phím trực tiếp vào ô)"
            className="p-1 rounded text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 transition cursor-pointer"
          >
            <Calendar size={13} />
          </button>
        </div>

        <input
          ref={hiddenPickerRef}
          type="datetime-local"
          step="1"
          tabIndex={-1}
          aria-hidden="true"
          value={pickerValue}
          onChange={(e) => {
            const v = e.target.value;
            if (!v) return;
            onUserInteract?.();
            const parsed = parseSmartDateTimeInput(v, caDoiSoat);
            if (parsed) {
              setText(parsed.display);
              onRawChange?.(parsed.display);
              setHasError(false);
              emitChange(parsed.iso);
            }
          }}
          className="sr-only pointer-events-none absolute right-0 bottom-0 opacity-0 w-0 h-0"
        />
      </div>

      {hasError && (
        <p className="mt-0.5 text-[10px] font-semibold text-rose-600">
          Chưa đúng ngày giờ (VD: <span className="font-mono">25/11/2026 16:20</span> hoặc gõ{' '}
          <span className="font-mono">1620</span>)
        </p>
      )}
    </div>
  );
}
