'use client';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
} from 'react';
import { createPortal } from 'react-dom';
import { Pin, PinOff, Sparkles, Search, X, Check } from 'lucide-react';
import { CheckerTabType } from '@/types/checker';

export type PinSide = 'left' | 'right';
export type TabPinnedMap = Record<number, PinSide>;
export type AllTabsPinnedState = Record<string, TabPinnedMap>;

export const PINNABLE_CHECKER_TABS: CheckerTabType[] = [
  'cuoc-xe-dong-ho',
  'hop-dong-tour',
  'cuoc-xe-app',
  'cuoc-xe-vnpay',
  'cuoc-xe-xanh-sm',
];

export function isPinnableCheckerTab(tab: CheckerTabType): boolean {
  return PINNABLE_CHECKER_TABS.includes(tab);
}

export const TAB_COLUMN_CATALOG: Record<string, string[]> = {
  'cuoc-xe-dong-ho': [
    'Ô chọn',
    'Họ Tên - Mã NV',
    'Số hiệu',
    'Biển số',
    'Bãi xe',
    'Bắt đầu',
    'Kết thúc',
    'KM có khách',
    'KM rỗng',
    'Tổng kilomet',
    'Thành tiền',
    'Thực thu (lái xe nhập)',
    'Doanh thu thực tế',
    'Thời gian chờ',
    'Loại cuốc',
    'Trừ Quá 5h',
    'Mã cuốc & Thao tác',
  ],
  'hop-dong-tour': [
    'Ô chọn',
    'ID Hợp Đồng',
    'Trạng Thái Dò',
    'Ngày Giờ Đi',
    'Số Tài',
    'Biển Số',
    'Số Chỗ',
    'Số Chiều',
    'Loại HĐ',
    'Ghi Chú',
    'Điểm Đón',
    'Điểm Trả',
    'Giá HĐ Đăng Ký',
    'KM Quy Định / TT',
    'Giờ Chờ QĐ',
    'Giờ Chờ Thực Tế',
    'Thành Tiền ĐH',
    'Thực Thu (LX)',
    'TT Nhập',
    'Trừ HĐ/Tour',
    'Trừ Khuyến Mãi',
    'Truy Thu KM Vượt',
    'Truy Thu Giờ Chờ',
    'Truy thu HĐ đi chưa đủ Km đăng ký',
    'Truy Thu Thực Thu',
    'Doanh Thu HĐ',
  ],
  'cuoc-xe-app': [
    'Ô chọn',
    '# (STT)',
    'Mã Cuốc (Order ID)',
    'Trạng thái dò',
    'Loại Checker',
    'Thời Gian Lên Xe',
    'Số Tài',
    'Biển Số',
    'Khu Vực',
    'Khách Hàng',
    'SĐT Tài Xế',
    'Địa Điểm Đón',
    'Địa Điểm Trả',
    'Dịch Vụ',
    'Km App',
    'Km thực tế',
    'Giá Đồng Hồ',
    'Chênh Lệch thực tế',
    'Chênh lệch cho phép',
    'Giá Cước App',
    'Tiền KM',
    'Trạng thái thu',
    'Giảm trừ',
    'Truy thu',
    'Doanh thu thực tế',
  ],
  'cuoc-xe-vnpay': [
    'Ô chọn',
    '# (STT)',
    'Mã Cuốc (Order ID)',
    'Trạng thái dò',
    'Loại Checker',
    'Thời Gian Phát Sinh',
    'Số Tài',
    'Biển Số',
    'Khu Vực',
    'Khách Hàng',
    'SĐT Lái Xe',
    'Điểm Đón',
    'Điểm Trả',
    'Dịch Vụ',
    'Km VNPAY',
    'Km thực tế',
    'Giá Đồng Hồ',
    'Chênh Lệch thực tế',
    'Chênh lệch cho phép',
    'Tiền Cước VNPAY',
    'Về ví áp dụng',
    'Trạng thái thu',
    'Giảm trừ',
    'Truy thu',
    'Doanh thu thực tế',
  ],
  'cuoc-xe-xanh-sm': [
    'Ô chọn',
    '# (STT)',
    'Order ID',
    'Trạng thái dò',
    'Loại Checker',
    'Order Time',
    'Completed Time',
    'Driver Phone Number',
    'Driver Vehicle Plate',
    'Số hiệu',
    'Khu vực',
    'Lái xe (Họ tên - Mã NV)',
    'Pick Up Address',
    'Drop Off Address',
    'Distance',
    'Km thực tế',
    'Giá Đồng Hồ',
    'Chênh Lệch thực tế',
    'Chênh lệch cho phép',
    '% Khớp (GPS)',
    'Payment Method',
    'Discount',
    'Tip Amount',
    'Total Fee Display',
    'Total Pay Display',
    'Tiền KM áp dụng',
    'Tiền Tip áp dụng',
    'Về ví GSM áp dụng',
    'Trạng thái thu',
    'Giảm trừ',
    'Truy thu',
    'Doanh thu thực tế',
  ],
};

export const TAB_RECOMMENDED_PRESETS: Record<string, TabPinnedMap> = {
  'cuoc-xe-dong-ho': { 0: 'left', 1: 'left', 2: 'left', 16: 'right' },
  'hop-dong-tour': { 0: 'left', 1: 'left', 2: 'left', 4: 'left', 24: 'right' },
  'cuoc-xe-app': { 0: 'left', 2: 'left', 3: 'left', 6: 'left', 24: 'right' },
  'cuoc-xe-vnpay': { 0: 'left', 2: 'left', 3: 'left', 6: 'left', 24: 'right' },
  'cuoc-xe-xanh-sm': { 0: 'left', 2: 'left', 3: 'left', 9: 'left', 31: 'right' },
};

export interface CheckerColumnPinContextValue {
  enabled: boolean;
  pinnedMap: TabPinnedMap;
  totalCols: number;
  toggleColumnPin: (colIdx: number, side?: PinSide) => void;
}

export const CheckerColumnPinContext = createContext<CheckerColumnPinContextValue>({
  enabled: false,
  pinnedMap: {},
  totalCols: 0,
  toggleColumnPin: () => {},
});

export function useCheckerColumnPin() {
  return useContext(CheckerColumnPinContext);
}

function resolveOpaqueHeaderBg(cls: string, pinSide?: PinSide): string {
  if (pinSide === 'left') return '#ebf5e0';
  if (pinSide === 'right') return '#e8f0fe';
  if (cls.includes('bg-emerald-')) return '#ecfdf5';
  if (cls.includes('bg-indigo-')) return '#eef2ff';
  if (cls.includes('bg-amber-')) return '#fffbeb';
  if (cls.includes('bg-orange-')) return '#fff7ed';
  if (cls.includes('bg-rose-')) return '#fff1f2';
  if (cls.includes('bg-blue-')) return '#eff6ff';
  if (cls.includes('bg-teal-')) return '#f0fdfa';
  if (cls.includes('bg-slate-100')) return '#f1f5f9';
  return '#f8fafc';
}

function resolveOpaqueBodyCellBg(trCls: string, tdCls: string): string {
  if (trCls.includes('rose-') || trCls.includes('red-')) return '#fff5f5';
  if (trCls.includes('amber-') || trCls.includes('yellow-')) return '#fffbeb';
  if (trCls.includes('indigo-') || trCls.includes('purple-')) return '#f5f7ff';
  if (trCls.includes('emerald-')) return '#f0fdf4';

  if (tdCls.includes('bg-emerald-')) return '#f2fbf6';
  if (tdCls.includes('bg-indigo-')) return '#f5f7ff';
  if (tdCls.includes('bg-rose-')) return '#fff5f6';
  if (tdCls.includes('bg-amber-')) return '#fffdf2';
  if (tdCls.includes('bg-blue-')) return '#f4f8ff';
  if (tdCls.includes('bg-teal-')) return '#f2fbfa';
  if (tdCls.includes('bg-slate-50') || tdCls.includes('bg-slate-100')) return '#f8fafc';
  return '#ffffff';
}

function clearCellPinStyles(cell: HTMLElement) {
  delete cell.dataset.pinnedCell;
  delete cell.dataset.pinSide;
  cell.style.position = '';
  cell.style.left = '';
  cell.style.right = '';
  cell.style.top = '';
  cell.style.bottom = '';
  cell.style.zIndex = '';
  cell.style.backgroundColor = '';
  cell.style.boxShadow = '';
}

export function useApplyPinnedTableColumns(params: {
  containerRef: React.RefObject<HTMLDivElement | null>;
  activeTab: CheckerTabType;
  pinnedMap: TabPinnedMap;
  deps: any[];
}) {
  const { containerRef, activeTab, pinnedMap, deps } = params;
  const enabled = isPinnableCheckerTab(activeTab);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const table = container.querySelector('table') as HTMLTableElement | null;
    if (!table) return;

    const applyStyles = () => {
      // 1. Dọn sạch inline style cũ nếu chuyển tab hoặc bỏ ghim
      const prevPinned = table.querySelectorAll<HTMLElement>('[data-pinned-managed="1"]');
      prevPinned.forEach((el) => {
        delete el.dataset.pinnedManaged;
        clearCellPinStyles(el);
      });

      if (!enabled) return;

      const headerRow = table.tHead?.rows?.[0];
      if (!headerRow) return;

      const ths = Array.from(headerRow.cells) as HTMLElement[];
      if (ths.length === 0) return;

      // 2. Đo chiều rộng thực tế từng cột từ dòng tiêu đề
      const widths = ths.map((th) => th.getBoundingClientRect().width);

      const leftCols = Object.keys(pinnedMap)
        .map(Number)
        .filter((idx) => idx >= 0 && idx < ths.length && pinnedMap[idx] === 'left')
        .sort((a, b) => a - b);

      const rightCols = Object.keys(pinnedMap)
        .map(Number)
        .filter((idx) => idx >= 0 && idx < ths.length && pinnedMap[idx] === 'right')
        .sort((a, b) => b - a);

      const leftOffsets: Record<number, number> = {};
      let accLeft = 0;
      for (const idx of leftCols) {
        leftOffsets[idx] = Math.round(accLeft * 10) / 10;
        accLeft += widths[idx] || 0;
      }

      const rightOffsets: Record<number, number> = {};
      let accRight = 0;
      for (const idx of rightCols) {
        rightOffsets[idx] = Math.round(accRight * 10) / 10;
        accRight += widths[idx] || 0;
      }

      const lastLeftCol = leftCols.length > 0 ? leftCols[leftCols.length - 1] : -1;
      const firstRightCol = rightCols.length > 0 ? rightCols[rightCols.length - 1] : -1;

      const getEdgeShadow = (colIdx: number, side: PinSide, isHeaderOrFooter: boolean): string => {
        if (side === 'left') {
          if (colIdx === lastLeftCol) {
            return 'inset -2px 0 0 #8bc34a, 4px 0 8px -2px rgba(15, 23, 42, 0.14)';
          }
          return isHeaderOrFooter
            ? 'inset -1px 0 0 #cbd5e1'
            : 'inset -1px 0 0 #e2e8f0';
        }
        if (colIdx === firstRightCol) {
          return 'inset 2px 0 0 #6366f1, -4px 0 8px -2px rgba(15, 23, 42, 0.14)';
        }
        return isHeaderOrFooter
          ? 'inset 1px 0 0 #cbd5e1'
          : 'inset 1px 0 0 #e2e8f0';
      };

      // 3. Áp dụng cho THEAD (sticky top: 0 cho mọi th, cộng thêm left/right & z-30 cho th được cố định)
      ths.forEach((th, colIdx) => {
        const side = pinnedMap[colIdx];
        th.dataset.pinnedManaged = '1';
        th.style.position = 'sticky';
        th.style.top = '0px';
        th.style.backgroundColor = resolveOpaqueHeaderBg(th.className || '', side);
        if (side === 'left') {
          th.dataset.pinnedCell = '1';
          th.dataset.pinSide = 'left';
          th.style.left = `${leftOffsets[colIdx]}px`;
          th.style.zIndex = '30';
          th.style.boxShadow = `${getEdgeShadow(colIdx, 'left', true)}, inset 0 -1px 0 #cbd5e1`;
        } else if (side === 'right') {
          th.dataset.pinnedCell = '1';
          th.dataset.pinSide = 'right';
          th.style.right = `${rightOffsets[colIdx]}px`;
          th.style.zIndex = '30';
          th.style.boxShadow = `${getEdgeShadow(colIdx, 'right', true)}, inset 0 -1px 0 #cbd5e1`;
        } else {
          th.style.zIndex = '20';
          th.style.boxShadow = 'inset 0 -1px 0 #cbd5e1';
        }
      });

      // 4. Áp dụng cho TBODY (chỉ can thiệp các ô thuộc cột đã ghim và không có colSpan > 1)
      if (leftCols.length > 0 || rightCols.length > 0) {
        const tBodies = Array.from(table.tBodies);
        for (const tbody of tBodies) {
          const rows = Array.from(tbody.rows);
          for (const tr of rows) {
            const trCls = tr.className || '';
            let logicalCol = 0;
            const cells = Array.from(tr.cells) as HTMLTableCellElement[];
            for (const td of cells) {
              const span = td.colSpan || 1;
              if (span === 1) {
                const side = pinnedMap[logicalCol];
                if (side === 'left' || side === 'right') {
                  td.dataset.pinnedManaged = '1';
                  td.dataset.pinnedCell = '1';
                  td.dataset.pinSide = side;
                  td.style.position = 'sticky';
                  td.style.zIndex = '10';
                  td.style.backgroundColor = resolveOpaqueBodyCellBg(trCls, td.className || '');
                  if (side === 'left') {
                    td.style.left = `${leftOffsets[logicalCol]}px`;
                    td.style.boxShadow = getEdgeShadow(logicalCol, 'left', false);
                  } else {
                    td.style.right = `${rightOffsets[logicalCol]}px`;
                    td.style.boxShadow = getEdgeShadow(logicalCol, 'right', false);
                  }
                }
              }
              logicalCol += span;
            }
          }
        }
      }

      // 5. Áp dụng cho TFOOT (sticky bottom: 0 cho toàn dòng tổng cộng + cố định cột nếu đơn ô)
      if (table.tFoot) {
        const footRows = Array.from(table.tFoot.rows);
        for (const tr of footRows) {
          let logicalCol = 0;
          const cells = Array.from(tr.cells) as HTMLTableCellElement[];
          for (const td of cells) {
            const span = td.colSpan || 1;
            const side = span === 1 ? pinnedMap[logicalCol] : undefined;
            td.dataset.pinnedManaged = '1';
            td.style.position = 'sticky';
            td.style.bottom = '0px';
            if (side === 'left') {
              td.dataset.pinnedCell = '1';
              td.dataset.pinSide = 'left';
              td.style.left = `${leftOffsets[logicalCol]}px`;
              td.style.zIndex = '30';
              td.style.backgroundColor = '#e6f3dc';
              td.style.boxShadow = `${getEdgeShadow(logicalCol, 'left', true)}, inset 0 2px 0 #c5e1a5`;
            } else if (side === 'right') {
              td.dataset.pinnedCell = '1';
              td.dataset.pinSide = 'right';
              td.style.right = `${rightOffsets[logicalCol]}px`;
              td.style.zIndex = '30';
              td.style.backgroundColor = '#e4ecfc';
              td.style.boxShadow = `${getEdgeShadow(logicalCol, 'right', true)}, inset 0 2px 0 #c5e1a5`;
            } else {
              td.style.zIndex = '20';
              td.style.backgroundColor = '#f4f9ee';
              td.style.boxShadow = 'inset 0 2px 0 #c5e1a5';
            }
            logicalCol += span;
          }
        }
      }
    };

    applyStyles();

    let rafId = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(applyStyles);
    });
    ro.observe(table);
    if (table.tHead) ro.observe(table.tHead);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, activeTab, pinnedMap, ...deps]);
}

interface CheckerColumnPinDropdownProps {
  activeTab: CheckerTabType;
  pinnedMap: TabPinnedMap;
  onChangePinnedMap: (next: TabPinnedMap) => void;
}

export function CheckerColumnPinDropdown({
  activeTab,
  pinnedMap,
  onChangePinnedMap,
}: CheckerColumnPinDropdownProps) {
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const columns = TAB_COLUMN_CATALOG[activeTab] || [];
  const pinnedIndices = useMemo(
    () =>
      Object.keys(pinnedMap)
        .map(Number)
        .filter((idx) => idx >= 0 && idx < columns.length && Boolean(pinnedMap[idx])),
    [pinnedMap, columns.length]
  );
  const pinnedCount = pinnedIndices.length;

  useEffect(() => {
    setOpen(false);
    setKeyword('');
  }, [activeTab]);

  useEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const rect = btnRef.current?.getBoundingClientRect();
      if (!rect) return;
      const popWidth = 330;
      let left = rect.right - popWidth;
      if (left < 8) left = 8;
      if (left + popWidth > window.innerWidth - 8) {
        left = Math.max(8, window.innerWidth - popWidth - 8);
      }
      setCoords({
        top: rect.bottom + 6,
        left,
      });
    };
    updatePosition();

    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!isPinnableCheckerTab(activeTab) || columns.length === 0) return null;

  const filteredCols = columns
    .map((label, idx) => ({ idx, label }))
    .filter((item) => !keyword.trim() || item.label.toLowerCase().includes(keyword.trim().toLowerCase()));

  const handleToggleCol = (idx: number) => {
    const next = { ...pinnedMap };
    if (next[idx]) {
      delete next[idx];
    } else {
      // Cột cuối cùng mặc định ghim Phải, các cột còn lại mặc định ghim Trái
      next[idx] = idx === columns.length - 1 ? 'right' : 'left';
    }
    onChangePinnedMap(next);
  };

  const handleSetSide = (idx: number, side: PinSide) => {
    onChangePinnedMap({
      ...pinnedMap,
      [idx]: side,
    });
  };

  const handleApplyPreset = () => {
    const preset = TAB_RECOMMENDED_PRESETS[activeTab] || { 0: 'left', 1: 'left', 2: 'left' };
    onChangePinnedMap({ ...preset });
  };

  const handleClearAll = () => {
    onChangePinnedMap({});
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition shadow-2xs cursor-pointer shrink-0 ${
          pinnedCount > 0
            ? 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100 font-bold'
            : 'bg-white border-slate-200 text-slate-700 hover:text-slate-900 hover:bg-slate-100'
        }`}
        title="Chọn các cột muốn cố định (ghim trái/phải) khi cuộn ngang bảng"
      >
        <Pin size={13} className={pinnedCount > 0 ? 'text-emerald-700 fill-emerald-600/20 rotate-12' : 'text-slate-500'} />
        <span>Cố định cột</span>
        {pinnedCount > 0 && (
          <span className="px-1.5 py-0.2 rounded-full bg-emerald-600 text-white text-[10px] font-extrabold leading-tight">
            {pinnedCount}
          </span>
        )}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popRef}
            style={{ top: coords.top, left: coords.left, width: 330 }}
            className="fixed z-[9999] bg-white rounded-xl shadow-xl border border-slate-200 overflow-hidden text-xs select-none animate-in fade-in zoom-in-95 duration-100"
          >
            {/* Header */}
            <div className="px-3 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-slate-800">
                <Pin size={13} className="text-emerald-600" />
                <span>Cố định cột tùy chọn</span>
                {pinnedCount > 0 && (
                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded-full">
                    Đang ghim {pinnedCount}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
              >
                <X size={13} />
              </button>
            </div>

            {/* Quick actions & Search */}
            <div className="p-2.5 border-b border-slate-100 space-y-2 bg-white">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleApplyPreset}
                  className="flex-1 flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-[11px] transition cursor-pointer"
                  title="Tự động cố định các cột nhận diện xe & cột kết quả cuối bảng"
                >
                  <Sparkles size={12} className="text-emerald-600" />
                  <span>Gợi ý nhanh</span>
                </button>
                <button
                  type="button"
                  disabled={pinnedCount === 0}
                  onClick={handleClearAll}
                  className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-slate-600 border border-slate-200 font-semibold text-[11px] transition cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
                >
                  <PinOff size={12} />
                  <span>Bỏ cố định hết</span>
                </button>
              </div>

              {columns.length > 10 && (
                <div className="relative">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder="Tìm nhanh tên cột..."
                    className="w-full pl-7 pr-7 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-emerald-400 focus:outline-hidden text-[11px] text-slate-800"
                  />
                  {keyword && (
                    <button
                      type="button"
                      onClick={() => setKeyword('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Column Checklist */}
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
              {filteredCols.length === 0 ? (
                <div className="py-6 text-center text-slate-400 text-[11px]">
                  Không tìm thấy cột phù hợp
                </div>
              ) : (
                filteredCols.map(({ idx, label }) => {
                  const side = pinnedMap[idx];
                  const isPinned = Boolean(side);
                  return (
                    <div
                      key={idx}
                      onClick={() => handleToggleCol(idx)}
                      className={`flex items-center justify-between gap-2 px-3 py-2 cursor-pointer transition ${
                        isPinned
                          ? side === 'right'
                            ? 'bg-indigo-50/60 hover:bg-indigo-50'
                            : 'bg-emerald-50/60 hover:bg-emerald-50'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition ${
                            isPinned
                              ? side === 'right'
                                ? 'bg-indigo-600 border-indigo-600 text-white'
                                : 'bg-emerald-600 border-emerald-600 text-white'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {isPinned && <Check size={10} strokeWidth={3} />}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400 w-5 shrink-0">
                          #{idx + 1}
                        </span>
                        <span
                          className={`truncate text-[11px] ${
                            isPinned ? 'font-bold text-slate-900' : 'font-medium text-slate-700'
                          }`}
                        >
                          {label}
                        </span>
                      </div>

                      {isPinned && (
                        <div
                          className="flex items-center bg-white rounded-md border border-slate-200 p-0.5 shrink-0 shadow-2xs"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => handleSetSide(idx, 'left')}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer transition ${
                              side === 'left'
                                ? 'bg-emerald-600 text-white'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                            title="Ghim cố định bên mép trái bảng"
                          >
                            Trái
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSetSide(idx, 'right')}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer transition ${
                              side === 'right'
                                ? 'bg-indigo-600 text-white'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                            title="Ghim cố định bên mép phải bảng"
                          >
                            Phải
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer Tip */}
            <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 text-[10px] text-slate-500 flex items-center justify-between">
              <span>💡 Bấm 📌 trên tiêu đề cột để ghim/bỏ ghim nhanh</span>
              <span className="font-semibold text-slate-600">Tự lưu theo tài khoản</span>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
