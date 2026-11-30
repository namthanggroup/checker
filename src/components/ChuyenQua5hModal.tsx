'use client';

import React, { useState, useEffect } from 'react';
import { Clock, RotateCcw, AlertTriangle, Loader2 } from 'lucide-react';
function formatCurrencyVN(val?: number | null): string {
  if (val === null || val === undefined) return '0 đ';
  return `${Number(val).toLocaleString('vi-VN')} đ`;
}

function formatDateOnlyVN(val?: string | null): string {
  if (!val) return '—';
  try {
    const d = new Date(val);
    if (isNaN(d.getTime())) return val;
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  } catch {
    return val;
  }
}

export interface ChuyenQua5hItem {
  id: string | number;
  code: string;
  soTai?: string;
  bienKiemSoat?: string;
  amount?: number | null;
  time?: string | null;
}

export interface ChuyenQua5hModalProps {
  isOpen: boolean;
  onClose: () => void;
  sourceLabel: string; // 'Hợp đồng' | 'Cuốc xe Xanh SM' | 'Cuốc xe App' | 'Cuốc xe VNPAY' | 'Cuốc xe đồng hồ'
  ids: (string | number)[];
  action: 'CHUYEN_QUA_5H' | 'HUY_QUA_5H';
  targetShift: string;
  items: ChuyenQua5hItem[];
  onConfirm: (ids: (string | number)[], action: 'CHUYEN_QUA_5H' | 'HUY_QUA_5H', targetShift: string) => Promise<void>;
  isLoading?: boolean;
}

export function ChuyenQua5hModal({
  isOpen,
  onClose,
  sourceLabel,
  ids,
  action,
  targetShift: initialTargetShift,
  items,
  onConfirm,
  isLoading = false,
}: ChuyenQua5hModalProps) {
  const [targetShift, setTargetShift] = useState(initialTargetShift);

  useEffect(() => {
    setTargetShift(initialTargetShift);
  }, [initialTargetShift, isOpen]);

  if (!isOpen) return null;

  const isChuyenQua = action === 'CHUYEN_QUA_5H';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-lg w-full overflow-hidden animate-in zoom-in-95 duration-150">
        {/* Header */}
        <div
          className={`px-5 py-4 flex items-center justify-between text-white ${
            isChuyenQua
              ? 'bg-gradient-to-r from-amber-600 to-amber-700'
              : 'bg-gradient-to-r from-blue-600 to-blue-700'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
              {isChuyenQua ? <Clock size={20} /> : <RotateCcw size={20} />}
            </div>
            <div>
              <h3 className="font-black text-base leading-tight">
                {isChuyenQua
                  ? `Chuyển ${sourceLabel} Quá 5h (Qua ca khác)`
                  : `Hoàn Tác ${sourceLabel} Về Ca Ban Đầu`}
              </h3>
              <div className="text-[11px] text-white/80">
                {isChuyenQua
                  ? `Chuyển ${ids.length} ${sourceLabel.toLowerCase()} sang ca đối soát ngày mai (${formatDateOnlyVN(targetShift)})`
                  : `Chuyển ${ids.length} ${sourceLabel.toLowerCase()} về lại ca đối soát ban đầu (${formatDateOnlyVN(targetShift)})`}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/80 hover:text-white transition cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs">
          <div
            className={`p-3.5 rounded-xl border space-y-2 ${
              isChuyenQua
                ? 'bg-amber-50 border-amber-200 text-amber-950'
                : 'bg-blue-50 border-blue-200 text-blue-950'
            }`}
          >
            {isChuyenQua ? (
              <>
                <p className="font-semibold text-slate-800">
                  Bạn đang thao tác{' '}
                  <strong className="text-amber-900 font-black">"Chuyển tiếp lên ca tiếp theo"</strong> cho{' '}
                  {ids.length} {sourceLabel.toLowerCase()}.
                </p>
                <p className="text-[11px] text-slate-600">
                  • Các cuốc xe này sẽ chuyển sang ca đối soát{' '}
                  <strong className="text-amber-800 font-bold">{formatDateOnlyVN(targetShift)}</strong>.
                </p>
                <p className="text-[11px] text-slate-600">
                  • Mọi liên kết đồng bộ/ghép cuốc cũ với ca hiện tại sẽ được tự động giải phóng an toàn.
                </p>
              </>
            ) : (
              <>
                <p className="font-semibold text-blue-950">
                  Bạn đang thao tác{' '}
                  <strong className="text-blue-900 font-black">"Chuyển về lại ca ban đầu"</strong> cho{' '}
                  {ids.length} {sourceLabel.toLowerCase()}.
                </p>
                <p className="text-[11px] text-blue-800">
                  • Cuốc xe này sẽ được hoàn tác và đưa về ca đối soát ban đầu{' '}
                  <strong className="font-bold underline">{formatDateOnlyVN(targetShift)}</strong>.
                </p>
              </>
            )}

            {/* Bộ chọn ca đích */}
            <div className="flex items-center gap-2 pt-2 border-t border-slate-200/80">
              <span className="font-bold text-[11px] text-slate-700">Ca đối soát đích:</span>
              <input
                type="date"
                value={targetShift}
                onChange={(e) => {
                  if (e.target.value) setTargetShift(e.target.value);
                }}
                className="px-2.5 py-1 rounded-lg border border-slate-300 font-mono text-xs bg-white text-slate-900 shadow-2xs focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer"
              />
            </div>
          </div>

          {/* Danh sách cuốc xe chọn */}
          <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200">
            {items.map((item) => (
              <div
                key={item.id}
                className="py-2 px-3 flex items-center justify-between text-[11px] hover:bg-slate-50 gap-2"
              >
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-mono font-bold text-slate-900">#{item.code}</span>
                  {item.soTai && (
                    <span className="text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded font-mono">
                      {item.soTai}
                    </span>
                  )}
                  {item.bienKiemSoat && (
                    <span className="text-amber-900 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 font-mono">
                      {item.bienKiemSoat}
                    </span>
                  )}
                  {item.time && (
                    <span className="text-slate-400 font-mono text-[10px]">
                      {item.time}
                    </span>
                  )}
                </div>
                {item.amount != null && (
                  <span className="font-bold text-emerald-800 font-mono shrink-0">
                    {formatCurrencyVN(item.amount)}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isLoading}
            className="px-4 py-2 rounded-xl border border-slate-200 hover:bg-white text-slate-700 font-medium transition cursor-pointer text-xs"
          >
            Hủy bỏ
          </button>
          <button
            type="button"
            onClick={() => onConfirm(ids, action, targetShift)}
            disabled={isLoading}
            className={`px-5 py-2 rounded-xl text-white font-bold transition cursor-pointer text-xs flex items-center gap-2 shadow-xs ${
              isChuyenQua
                ? 'bg-amber-600 hover:bg-amber-700 active:scale-95'
                : 'bg-blue-600 hover:bg-blue-700 active:scale-95'
            }`}
          >
            {isLoading ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                <span>Đang xử lý...</span>
              </>
            ) : isChuyenQua ? (
              <>
                <Clock size={13} />
                <span>Xác nhận chuyển ca</span>
              </>
            ) : (
              <>
                <RotateCcw size={13} />
                <span>Xác nhận hoàn tác</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
