'use client';

import React, { useState, useRef, useEffect, useId } from 'react';
import { Calendar, Clock, ChevronLeft, ChevronRight, X, Check } from 'lucide-react';

interface DateTimePickerVNProps {
  value?: string; // ISO string 'YYYY-MM-DDTHH:mm' or empty
  onChange: (isoValue: string) => void;
  placeholder?: string;
  className?: string;
  label?: string;
  id?: string;
  size?: 'sm' | 'md';
}

// Convert ISO string '2026-10-01T05:00' to '01/10/2026 05:00'
export function isoToVnDateTime(iso?: string | null): string {
  if (!iso) return '';
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (match) {
    const [, y, m, d, h, min] = match;
    return `${d}/${m}/${y} ${h}:${min}`;
  }
  try {
    const dt = new Date(iso);
    if (isNaN(dt.getTime())) return iso;
    const d = String(dt.getDate()).padStart(2, '0');
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const y = dt.getFullYear();
    const h = String(dt.getHours()).padStart(2, '0');
    const min = String(dt.getMinutes()).padStart(2, '0');
    return `${d}/${m}/${y} ${h}:${min}`;
  } catch {
    return iso;
  }
}

// Convert '01/10/2026 05:00', '01-10-2026 05:00', '011020261200', etc. to ISO string '2026-10-01T05:00'
export function vnDateTimeToIso(vnStr?: string | null): string {
  if (!vnStr) return '';
  const clean = vnStr.trim();

  // Pattern 1: dd/MM/yyyy HH:mm or dd-MM-yyyy HH:mm (or without time)
  const matchVn = clean.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[\sT]+(\d{1,2})[:](\d{1,2}))?/);
  if (matchVn) {
    const [, d, m, y, h = '00', min = '00'] = matchVn;
    const pad = (s: string) => s.padStart(2, '0');
    const day = parseInt(d, 10);
    const month = parseInt(m, 10);
    const year = parseInt(y, 10);
    const hour = parseInt(h, 10);
    const minute = parseInt(min, 10);

    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return `${year}-${pad(String(month))}-${pad(String(day))}T${pad(String(hour))}:${pad(String(minute))}`;
    }
  }

  // Pattern 2: Continuous digits ddmmyyyyhhmm (12 digits) or ddmmyyyy (8 digits)
  const matchDigits = clean.match(/^(\d{2})(\d{2})(\d{4})(?:(\d{2})(\d{2}))?$/);
  if (matchDigits) {
    const [, d, m, y, h = '00', min = '00'] = matchDigits;
    const pad = (s: string) => s.padStart(2, '0');
    const day = parseInt(d, 10);
    const month = parseInt(m, 10);
    const year = parseInt(y, 10);
    const hour = parseInt(h, 10);
    const minute = parseInt(min, 10);

    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return `${year}-${pad(String(month))}-${pad(String(day))}T${pad(String(hour))}:${pad(String(minute))}`;
    }
  }

  // Pattern 3: ISO standard yyyy-MM-ddTHH:mm or yyyy-MM-dd HH:mm
  const matchIso = clean.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})(?:[\sT]+(\d{1,2})[:](\d{1,2}))?/);
  if (matchIso) {
    const [, y, m, d, h = '00', min = '00'] = matchIso;
    const pad = (s: string) => s.padStart(2, '0');
    const day = parseInt(d, 10);
    const month = parseInt(m, 10);
    const year = parseInt(y, 10);
    const hour = parseInt(h, 10);
    const minute = parseInt(min, 10);

    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return `${year}-${pad(String(month))}-${pad(String(day))}T${pad(String(hour))}:${pad(String(minute))}`;
    }
  }

  return '';
}

export default function DateTimePickerVN({
  value = '',
  onChange,
  placeholder = 'dd/MM/yyyy hh:mm',
  className = '',
  label,
  id,
  size = 'md',
}: DateTimePickerVNProps) {
  const generatedId = useId();
  const inputId = id || generatedId;

  // Display text formatted as dd/MM/yyyy HH:mm
  const [displayText, setDisplayText] = useState(() => isoToVnDateTime(value));
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Picker internal state
  const initialDate = value ? new Date(value) : new Date();
  const validInitialDate = isNaN(initialDate.getTime()) ? new Date() : initialDate;

  const [pickerYear, setPickerYear] = useState(validInitialDate.getFullYear());
  const [pickerMonth, setPickerMonth] = useState(validInitialDate.getMonth()); // 0-11
  const [pickerDay, setPickerDay] = useState(validInitialDate.getDate());
  const [pickerHour, setPickerHour] = useState(validInitialDate.getHours());
  const [pickerMinute, setPickerMinute] = useState(validInitialDate.getMinutes());

  // Sync displayText when parent value changes
  useEffect(() => {
    const currentParsed = vnDateTimeToIso(displayText);
    if (value && value !== currentParsed) {
      setDisplayText(isoToVnDateTime(value));
    } else if (!value && displayText && currentParsed) {
      setDisplayText('');
    }
    if (value) {
      const d = new Date(value);
      if (!isNaN(d.getTime())) {
        setPickerYear(d.getFullYear());
        setPickerMonth(d.getMonth());
        setPickerDay(d.getDate());
        setPickerHour(d.getHours());
        setPickerMinute(d.getMinutes());
      }
    }
  }, [value]);

  // Click outside listener
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  // Handle direct text typing
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setDisplayText(raw);

    // If matches full dd/MM/yyyy HH:mm, auto trigger onChange
    const iso = vnDateTimeToIso(raw);
    if (iso) {
      onChange(iso);
    } else if (raw === '') {
      onChange('');
    }
  };

  const handleInputBlur = () => {
    if (!displayText.trim()) {
      onChange('');
      setDisplayText('');
      return;
    }
    const iso = vnDateTimeToIso(displayText);
    if (iso) {
      onChange(iso);
      setDisplayText(isoToVnDateTime(iso));
    } else {
      // Revert if invalid
      setDisplayText(isoToVnDateTime(value));
    }
  };

  // Calendar logic
  const daysInMonth = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
  const firstDayOfWeek = (y: number, m: number) => {
    // 0 = Sunday, 1 = Monday ... convert to Monday = 0, Sunday = 6
    const day = new Date(y, m, 1).getDay();
    return (day + 6) % 7;
  };

  const handlePrevMonth = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (pickerMonth === 0) {
      setPickerMonth(11);
      setPickerYear((y) => y - 1);
    } else {
      setPickerMonth((m) => m - 1);
    }
  };

  const handleNextMonth = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (pickerMonth === 11) {
      setPickerMonth(0);
      setPickerYear((y) => y + 1);
    } else {
      setPickerMonth((m) => m + 1);
    }
  };

  const handleSelectDay = (day: number) => {
    setPickerDay(day);
    commitSelection(pickerYear, pickerMonth, day, pickerHour, pickerMinute);
  };

  const handleSelectTime = (h: number, min: number) => {
    setPickerHour(h);
    setPickerMinute(min);
    commitSelection(pickerYear, pickerMonth, pickerDay, h, min);
  };

  const commitSelection = (y: number, m: number, d: number, h: number, min: number) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    const iso = `${y}-${pad(m + 1)}-${pad(d)}T${pad(h)}:${pad(min)}`;
    onChange(iso);
    setDisplayText(`${pad(d)}/${pad(m + 1)}/${y} ${pad(h)}:${pad(min)}`);
  };

  const handleSetCurrent = () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const d = now.getDate();
    const h = now.getHours();
    const min = now.getMinutes();

    setPickerYear(y);
    setPickerMonth(m);
    setPickerDay(d);
    setPickerHour(h);
    setPickerMinute(min);
    commitSelection(y, m, d, h, min);
    setIsOpen(false);
  };

  const handleClear = () => {
    onChange('');
    setDisplayText('');
    setIsOpen(false);
  };

  const totalDays = daysInMonth(pickerYear, pickerMonth);
  const startDay = firstDayOfWeek(pickerYear, pickerMonth);

  const isSmall = size === 'sm';

  return (
    <div className={`relative ${className}`} ref={containerRef}>
      {label && (
        <label
          htmlFor={inputId}
          className={`block font-bold text-slate-800 font-heading ${
            isSmall ? 'text-[11px] mb-0.5' : 'text-xs sm:text-sm mb-1.5'
          }`}
        >
          {label}
        </label>
      )}

      {/* Main Input Box */}
      <div className="relative flex items-center">
        <input
          id={inputId}
          type="text"
          value={displayText}
          onChange={handleInputChange}
          onBlur={handleInputBlur}
          placeholder={placeholder}
          onClick={() => setIsOpen(true)}
          className={`w-full bg-white border border-slate-300 text-slate-950 font-semibold font-mono placeholder:text-slate-400 placeholder:font-mono focus:outline-hidden focus:border-[#8BC34A] focus:ring-2 focus:ring-[#8BC34A]/20 transition-all shadow-2xs ${
            isSmall
              ? 'text-xs sm:text-[13px] px-3 py-1.5 pr-11 rounded-lg h-9'
              : 'text-xs sm:text-sm px-3.5 py-2 pr-14 rounded-xl h-10 shadow-xs'
          }`}
        />

        <div className="absolute right-1.5 flex items-center gap-1">
          {displayText && (
            <button
              type="button"
              onClick={handleClear}
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
              title="Xóa giá trị"
            >
              <X size={isSmall ? 13 : 15} />
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            className={`rounded-md text-slate-600 hover:text-slate-950 hover:bg-[#F1F8E9] transition border border-transparent hover:border-slate-200 cursor-pointer ${
              isSmall ? 'p-1' : 'p-1.5'
            }`}
            title="Mở lịch chọn ngày giờ (dd/MM/yyyy HH:mm)"
          >
            <Calendar size={isSmall ? 14 : 17} className="text-[#33691E]" />
          </button>
        </div>
      </div>

      {/* Floating Popover Picker */}
      {isOpen && (
        <div className="absolute left-0 top-full mt-1.5 z-50 bg-white border border-slate-200 rounded-2xl shadow-2xl p-4 w-[320px] sm:w-[350px] animate-in fade-in zoom-in-95 duration-150 select-none">
          {/* Popover Header: Month & Year Navigator */}
          <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-100">
            <button
              type="button"
              onClick={handlePrevMonth}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-700 transition cursor-pointer"
              title="Tháng trước"
            >
              <ChevronLeft size={18} />
            </button>

            <div className="text-xs sm:text-sm font-bold text-slate-900 font-heading">
              Tháng {pickerMonth + 1} / {pickerYear}
            </div>

            <button
              type="button"
              onClick={handleNextMonth}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-700 transition cursor-pointer"
              title="Tháng sau"
            >
              <ChevronRight size={18} />
            </button>
          </div>

          {/* Days of week header */}
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-slate-400 mb-1">
            <span>T2</span>
            <span>T3</span>
            <span>T4</span>
            <span>T5</span>
            <span>T6</span>
            <span>T7</span>
            <span className="text-rose-500">CN</span>
          </div>

          {/* Calendar grid */}
          <div className="grid grid-cols-7 gap-1 text-xs">
            {/* Empty slots before month start */}
            {Array.from({ length: startDay }).map((_, i) => (
              <div key={`empty-${i}`} className="h-8" />
            ))}

            {/* Days in month */}
            {Array.from({ length: totalDays }).map((_, i) => {
              const day = i + 1;
              const isSelected =
                day === pickerDay &&
                displayText.includes(`${String(day).padStart(2, '0')}/${String(pickerMonth + 1).padStart(2, '0')}/${pickerYear}`);

              const now = new Date();
              const isToday =
                day === now.getDate() &&
                pickerMonth === now.getMonth() &&
                pickerYear === now.getFullYear();

              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => handleSelectDay(day)}
                  className={`h-8 rounded-lg font-mono text-xs font-semibold flex items-center justify-center transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[#8BC34A] text-slate-950 font-black shadow-xs'
                      : isToday
                      ? 'border border-[#8BC34A] text-[#33691E] font-bold hover:bg-[#F1F8E9]'
                      : 'hover:bg-slate-100 text-slate-800'
                  }`}
                >
                  {day}
                </button>
              );
            })}
          </div>

          {/* Time Picker Section */}
          <div className="mt-3 pt-3 border-t border-slate-100">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 font-heading">
                <Clock size={14} className="text-[#33691E]" /> Giờ & Phút (HH:mm)
              </span>
              <span className="font-mono text-xs font-extrabold text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                {String(pickerHour).padStart(2, '0')}:{String(pickerMinute).padStart(2, '0')}
              </span>
            </div>

            {/* Time select controls */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="text-[10px] font-semibold text-slate-500 uppercase block mb-1">
                  Giờ (0 - 23h)
                </label>
                <select
                  value={pickerHour}
                  onChange={(e) => handleSelectTime(parseInt(e.target.value, 10), pickerMinute)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-900 focus:outline-hidden focus:border-[#8BC34A]"
                >
                  {Array.from({ length: 24 }).map((_, h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')} giờ
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-[10px] font-semibold text-slate-500 uppercase block mb-1">
                  Phút (0 - 59p)
                </label>
                <select
                  value={pickerMinute}
                  onChange={(e) => handleSelectTime(pickerHour, parseInt(e.target.value, 10))}
                  className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-900 focus:outline-hidden focus:border-[#8BC34A]"
                >
                  {Array.from({ length: 60 }).map((_, m) => (
                    <option key={m} value={m}>
                      {String(m).padStart(2, '0')} phút
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Quick time shortcuts */}
            <div className="flex flex-wrap items-center gap-1 mt-2.5">
              {[
                { label: '00:00', h: 0, m: 0 },
                { label: '05:00', h: 5, m: 0 },
                { label: '06:00', h: 6, m: 0 },
                { label: '12:00', h: 12, m: 0 },
                { label: '18:00', h: 18, m: 0 },
                { label: '23:59', h: 23, m: 59 },
              ].map((t) => (
                <button
                  key={t.label}
                  type="button"
                  onClick={() => handleSelectTime(t.h, t.m)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold transition cursor-pointer ${
                    pickerHour === t.h && pickerMinute === t.m
                      ? 'bg-[#8BC34A] text-slate-950 border border-[#8BC34A]'
                      : 'bg-slate-100 hover:bg-[#F1F8E9] text-slate-700 hover:text-slate-950 border border-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* Action Footer */}
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSetCurrent}
                className="text-[11px] font-bold text-[#33691E] hover:underline cursor-pointer"
              >
                Hiện tại
              </button>
              <span className="text-slate-300">|</span>
              <button
                type="button"
                onClick={handleClear}
                className="text-[11px] font-medium text-slate-500 hover:text-slate-800 hover:underline cursor-pointer"
              >
                Xóa
              </button>
            </div>

            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="inline-flex items-center gap-1 px-3 py-1 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg transition cursor-pointer shadow-2xs"
            >
              <Check size={13} />
              <span>Xong</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
