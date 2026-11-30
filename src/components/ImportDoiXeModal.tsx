'use client';

import React, { useState, useRef, useMemo, useEffect } from 'react';
import { normalizeDriverCode } from '@/lib/driverCodeNormalizer';
import {
  X,
  Upload,
  FileSpreadsheet,
  Download,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  ClipboardPaste,
  FileText,
  HelpCircle,
  Check,
  ChevronRight,
  ShieldCheck,
} from 'lucide-react';
import * as XLSX from 'xlsx';

export interface ParsedDoiXeRow {
  stt: number;
  rawCol1: string;
  rawCol2: string;
  hoTenTaiXe: string;
  maTaiXe: string;
  tenBaiXe: string;
  status: 'valid' | 'warning' | 'invalid';
  note?: string;
}

interface ImportDoiXeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  distinctBaiXeList?: string[];
}

// Hàm trích xuất Họ tên và Mã NV từ chuỗi dạng: "LƯƠNG PHƯỚC HẬU - RG4128" hoặc "RG4128 - LƯƠNG PHƯỚC HẬU"
function parseHoTenAndMaNV(raw: string): { hoTen: string; maNV: string } {
  if (!raw) return { hoTen: '', maNV: '' };
  const text = raw.trim();

  // 1. Dạng mở ngoặc: "LƯƠNG PHƯỚC HẬU (RG4128)" hoặc "RG4128 (LƯƠNG PHƯỚC HẬU)"
  const parenMatch = text.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (parenMatch) {
    const p1 = parenMatch[1].trim();
    const p2 = parenMatch[2].trim();
    if (/^[A-Za-z0-9._-]+$/.test(p2) && p2.length <= 15) {
      return { hoTen: p1, maNV: p2.toUpperCase().replace(/\s+/g, '') };
    }
    if (/^[A-Za-z0-9._-]+$/.test(p1) && p1.length <= 15) {
      return { hoTen: p2, maNV: p1.toUpperCase().replace(/\s+/g, '') };
    }
  }

  // 2. Dạng phân tách bằng dấu gạch ngang " - " hoặc "-"
  if (text.includes('-')) {
    const parts = text.split('-').map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const lastPart = parts[parts.length - 1];
      const firstPart = parts.slice(0, -1).join(' - ');

      // Kiểm tra phần tử cuối có phải mã NV (không chứa dấu cách, chỉ gồm chữ số)
      const cleanLast = lastPart.replace(/\s+/g, '');
      if (/^[A-Za-z0-9._]+$/.test(cleanLast) && cleanLast.length <= 15) {
        return { hoTen: firstPart, maNV: cleanLast.toUpperCase() };
      }

      // Ngược lại, kiểm tra phần tử đầu có phải mã NV
      const cleanFirst = parts[0].replace(/\s+/g, '');
      if (/^[A-Za-z0-9._]+$/.test(cleanFirst) && cleanFirst.length <= 15) {
        return { hoTen: parts.slice(1).join(' - '), maNV: cleanFirst.toUpperCase() };
      }

      // Mặc định: Giả định phần cuối là mã NV
      return { hoTen: firstPart, maNV: cleanLast.toUpperCase() };
    }
  }

  // 3. Nếu chuỗi trông giống mã NV độc lập (không có tên)
  const cleanSingle = text.replace(/\s+/g, '');
  if (/^[A-Za-z0-9._-]+$/.test(cleanSingle) && cleanSingle.length <= 15) {
    return { hoTen: '', maNV: cleanSingle.toUpperCase() };
  }

  // 4. Nếu chỉ có tên, chưa có mã
  return { hoTen: text, maNV: '' };
}

export default function ImportDoiXeModal({
  isOpen,
  onClose,
  onSuccess,
  distinctBaiXeList = [],
}: ImportDoiXeModalProps) {
  const [activeTab, setActiveTab] = useState<'upload' | 'paste'>('upload');
  const [pasteContent, setPasteContent] = useState('');
  const [fileName, setFileName] = useState('');
  const [defaultTenBaiXe, setDefaultTenBaiXe] = useState('Kiên Giang Rạch Giá');
  const [rawGrid, setRawGrid] = useState<string[][]>([]);
  const [parsedRows, setParsedRows] = useState<ParsedDoiXeRow[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setPasteContent('');
      setFileName('');
      setRawGrid([]);
      setParsedRows([]);
      setErrorMsg(null);
      setSuccessMsg(null);
    }
  }, [isOpen]);

  // Danh sách các đội xe gợi ý
  const baiXeOptions = Array.from(
    new Set([
      'Kiên Giang Rạch Giá',
      'Kiên Giang Hà Tiên',
      'Năm Căn',
      'Sông Đốc',
      'Cà Mau',
      'Bạc Liêu',
      'Vĩnh Long',
      'Phú Quốc',
      'Sóc Trăng',
      'Hậu Giang',
      'Cần Thơ',
      'An Giang',
      ...distinctBaiXeList,
    ])
  ).filter(Boolean);

  // 1. Phân tích dữ liệu từ mảng 2D (từ Excel hoặc dán clipboard)
  const processRawGrid = (grid: string[][], fallbackBaiXe: string = defaultTenBaiXe) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setRawGrid(grid || []);
    if (!grid || grid.length === 0) {
      setParsedRows([]);
      return;
    }

    const results: ParsedDoiXeRow[] = [];
    let startRow = 0;

    // Kiểm tra dòng đầu tiên có phải là Tiêu đề không (ví dụ "Họ Tên - MNV", "ĐỘI XE")
    const firstRowStr = (grid[0] || []).join(' ').toLowerCase();
    if (
      firstRowStr.includes('họ tên') ||
      firstRowStr.includes('mnv') ||
      firstRowStr.includes('mã') ||
      firstRowStr.includes('đội') ||
      firstRowStr.includes('bãi') ||
      firstRowStr.includes('lái xe') ||
      firstRowStr.includes('tài xế')
    ) {
      startRow = 1;
    }

    for (let i = startRow; i < grid.length; i++) {
      const row = grid[i];
      if (!row || row.length === 0) continue;

      const col0 = String(row[0] || '').trim();
      const col1 = String(row[1] || '').trim();
      const col2 = String(row[2] || '').trim();

      if (!col0 && !col1 && !col2) continue;

      let hoTen = '';
      let maNV = '';
      let tenBaiXe = '';

      // Trường hợp 1: Có 3 cột riêng (Họ tên, Mã NV, Đội xe)
      if (col2 && col1) {
        // Kiểm tra xem cột 0 là Tên hay Mã
        const c0IsCode = /^[A-Za-z0-9._-]+$/.test(col0.replace(/\s+/g, ''));
        const c1IsCode = /^[A-Za-z0-9._-]+$/.test(col1.replace(/\s+/g, ''));

        if (c1IsCode && !c0IsCode) {
          hoTen = col0;
          maNV = col1.toUpperCase().replace(/\s+/g, '');
          tenBaiXe = col2;
        } else if (c0IsCode && !c1IsCode) {
          maNV = col0.toUpperCase().replace(/\s+/g, '');
          hoTen = col1;
          tenBaiXe = col2;
        } else {
          hoTen = col0;
          maNV = col1.toUpperCase().replace(/\s+/g, '');
          tenBaiXe = col2;
        }
      }
      // Trường hợp 2: Đúng định dạng ảnh của người dùng:
      // Cột 0: "Họ Tên - MNV" (e.g. LƯƠNG PHƯỚC HẬU - RG4128)
      // Cột 1: "ĐỘI XE" (e.g. Kiên Giang Rạch Giá)
      else if (col0) {
        const parsed = parseHoTenAndMaNV(col0);
        hoTen = parsed.hoTen;
        maNV = parsed.maNV;
        tenBaiXe = col1 || fallbackBaiXe;
      }

      let status: 'valid' | 'warning' | 'invalid' = 'valid';
      let note = '';

      if (!maNV) {
        status = 'invalid';
        note = 'Không tìm thấy Mã NV';
      } else {
        maNV = normalizeDriverCode(maNV);
        if (!tenBaiXe) {
          status = 'warning';
          note = 'Chưa có Đội xe (sẽ dùng Đội xe mặc định)';
          tenBaiXe = fallbackBaiXe;
        }
      }

      results.push({
        stt: results.length + 1,
        rawCol1: col0,
        rawCol2: col1,
        hoTenTaiXe: hoTen,
        maTaiXe: maNV,
        tenBaiXe: tenBaiXe || fallbackBaiXe,
        status,
        note,
      });
    }

    setParsedRows(results);
    if (results.length === 0) {
      setErrorMsg('Không tìm thấy dòng dữ liệu nào hợp lệ trong nội dung đã chọn.');
    }
  };

  useEffect(() => {
    if (rawGrid.length > 0) {
      processRawGrid(rawGrid, defaultTenBaiXe);
    }
  }, [defaultTenBaiXe]);

  // 2. Xử lý đọc file Excel (.xlsx, .xls, .csv)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFileName(file.name);
    setIsProcessing(true);
    setErrorMsg(null);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary', cellDates: false });
        const firstSheetName = wb.SheetNames[0];
        const ws = wb.Sheets[firstSheetName];
        const data: string[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

        processRawGrid(data);
      } catch (err: any) {
        setErrorMsg('Lỗi khi đọc file Excel: ' + (err.message || 'Định dạng file không hỗ trợ'));
      } finally {
        setIsProcessing(false);
      }
    };
    reader.readAsBinaryString(file);
  };

  // 3. Xử lý dán dữ liệu trực tiếp từ Clipboard
  const handleParsePaste = () => {
    if (!pasteContent.trim()) {
      setErrorMsg('Vui lòng dán dữ liệu từ Excel vào khung văn bản.');
      return;
    }

    setIsProcessing(true);
    try {
      const lines = pasteContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const grid = lines.map((line) => {
        // Tách theo tab nếu copy từ Excel, hoặc dấu phẩy / dấu chấm phẩy
        if (line.includes('\t')) {
          return line.split('\t').map((s) => s.trim());
        }
        if (line.includes(';')) {
          return line.split(';').map((s) => s.trim());
        }
        return [line.trim()];
      });

      processRawGrid(grid);
    } catch (err: any) {
      setErrorMsg('Lỗi phân tích nội dung dán: ' + err.message);
    } finally {
      setIsProcessing(false);
    }
  };

  // 4. Tải file mẫu Excel (.xlsx)
  const handleDownloadTemplate = () => {
    const templateData = [
      {
        'Họ Tên - MNV': 'LƯƠNG PHƯỚC HẬU - RG4128',
        'ĐỘI XE': 'Kiên Giang Rạch Giá',
      },
      {
        'Họ Tên - MNV': 'HUỲNH QUỐC KHẢI - RG4079',
        'ĐỘI XE': 'Kiên Giang Rạch Giá',
      },
      {
        'Họ Tên - MNV': 'DƯƠNG TẤN AN - RG4049',
        'ĐỘI XE': 'Kiên Giang Rạch Giá',
      },
      {
        'Họ Tên - MNV': 'NGUYỄN MINH TÂM - RG3951',
        'ĐỘI XE': 'Kiên Giang Rạch Giá',
      },
      {
        'Họ Tên - MNV': 'NGUYỄN PHƯƠNG NAM - CM0696',
        'ĐỘI XE': 'Sông Đốc',
      },
    ];

    const ws = XLSX.utils.json_to_sheet(templateData);
    // Tự động căn chỉnh độ rộng cột
    ws['!cols'] = [{ wch: 35 }, { wch: 25 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Mau_Import_DoiXe');
    XLSX.writeFile(wb, 'Mau_Import_NhanVien_DoiXe.xlsx');
  };

  // 5. Gửi dữ liệu lên API để Import
  const handleConfirmImport = async () => {
    const validRows = parsedRows.filter((r) => r.status !== 'invalid' && r.maTaiXe);
    if (validRows.length === 0) {
      setErrorMsg('Không có bản ghi hợp lệ nào để import.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const payload = {
        defaultTenBaiXe,
        items: validRows.map((r) => ({
          maTaiXe: r.maTaiXe,
          hoTenTaiXe: r.hoTenTaiXe || undefined,
          tenBaiXe: r.tenBaiXe || defaultTenBaiXe,
          ghiChu: 'Import Excel Mục 34',
        })),
      };

      const res = await fetch('/api/checker/tai-xe-bai-xe/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (json.success) {
        setSuccessMsg(
          json.message ||
            `Đã import thành công ${validRows.length} nhân viên vào danh sách Đội xe!`
        );
        setTimeout(() => {
          onSuccess();
          onClose();
        }, 1500);
      } else {
        setErrorMsg(json.error || 'Lỗi khi lưu dữ liệu import');
      }
    } catch (err: any) {
      setErrorMsg('Lỗi kết nối máy chủ: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Thống kê nhanh
  const stats = useMemo(() => {
    const total = parsedRows.length;
    const valid = parsedRows.filter((r) => r.status === 'valid').length;
    const warning = parsedRows.filter((r) => r.status === 'warning').length;
    const invalid = parsedRows.filter((r) => r.status === 'invalid').length;
    return { total, valid, warning, invalid };
  }, [parsedRows]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* HEADER */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-linear-to-r from-indigo-500/10 via-slate-50 to-white flex-none">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 border border-indigo-700 flex items-center justify-center text-white shadow-xs">
              <FileSpreadsheet size={22} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900 font-heading">
                  Import Nhân Viên & Đội Xe (Mục 34)
                </h3>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                  Chuẩn hóa Excel
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Nhập file Excel hoặc dán trực tiếp danh sách nhân viên để phân công Đội xe hàng loạt.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
              title="Tải file mẫu Excel (.xlsx)"
            >
              <Download size={14} />
              <span>Tải file mẫu Excel</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* THÔNG BÁO LỖI / THÀNH CÔNG */}
        {errorMsg && (
          <div className="mx-6 mt-3 px-4 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2 flex-none">
            <AlertCircle size={16} className="text-rose-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
        {successMsg && (
          <div className="mx-6 mt-3 px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2 flex-none">
            <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* NỘI DUNG CHÍNH */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4 min-h-0">
          {/* TÙY CHỌN ĐỘI XE MẶC ĐỊNH & PHƯƠNG THỨC NHẬP */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
            <div className="sm:col-span-6">
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Đội xe mặc định (nếu dòng Excel chưa có cột Đội xe)
              </label>
              <select
                value={defaultTenBaiXe}
                onChange={(e) => setDefaultTenBaiXe(e.target.value)}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 font-bold text-indigo-900 shadow-2xs focus:ring-2 focus:ring-indigo-500 cursor-pointer"
              >
                {baiXeOptions.map((bx) => (
                  <option key={bx} value={bx}>
                    {bx}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-6 flex flex-col justify-end">
              <div className="flex bg-slate-200/80 p-0.5 rounded-lg text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setActiveTab('upload')}
                  className={`flex-1 py-1.5 rounded-md flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    activeTab === 'upload'
                      ? 'bg-white text-indigo-700 font-bold shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Upload size={14} />
                  <span>Tải tệp Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('paste')}
                  className={`flex-1 py-1.5 rounded-md flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    activeTab === 'paste'
                      ? 'bg-white text-indigo-700 font-bold shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ClipboardPaste size={14} />
                  <span>Dán từ Excel (Ctrl+V)</span>
                </button>
              </div>
            </div>
          </div>

          {/* TAB 1: UPLOAD FILE EXCEL */}
          {activeTab === 'upload' && (
            <div
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-indigo-200 hover:border-indigo-400 bg-indigo-50/40 hover:bg-indigo-50/70 rounded-xl p-6 text-center cursor-pointer transition flex flex-col items-center justify-center gap-2 group"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileUpload}
                className="hidden"
              />
              <div className="w-12 h-12 rounded-full bg-white shadow-2xs border border-indigo-200 flex items-center justify-center text-indigo-600 group-hover:scale-110 transition">
                <Upload size={22} />
              </div>
              <div className="text-xs">
                <span className="font-bold text-indigo-900">Nhấn vào đây để chọn tệp</span> hoặc kéo thả file Excel vào đây
              </div>
              <div className="text-[11px] text-slate-400">
                Hỗ trợ định dạng .xlsx, .xls, .csv (Đúng cấu trúc Cột 1: <code className="bg-white px-1 py-0.5 rounded text-indigo-700 border border-indigo-100 font-mono">Họ Tên - MNV</code>, Cột 2: <code className="bg-white px-1 py-0.5 rounded text-indigo-700 border border-indigo-100 font-mono">ĐỘI XE</code>)
              </div>
              {fileName && (
                <div className="mt-1 px-3 py-1 bg-white text-indigo-800 font-bold text-xs rounded-full border border-indigo-200 flex items-center gap-1.5">
                  <FileSpreadsheet size={14} className="text-emerald-600" />
                  <span>{fileName}</span>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: DÁN TRỰC TIẾP TỪ CLIPBOARD */}
          {activeTab === 'paste' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Copy 2 cột từ file Excel của bạn và dán vào đây:</span>
                <span className="text-[11px] text-indigo-600">Định dạng: Họ Tên - MNV [Tab] Đội xe</span>
              </div>
              <textarea
                rows={5}
                value={pasteContent}
                onChange={(e) => setPasteContent(e.target.value)}
                placeholder="Ví dụ dán vào đây:&#10;LƯƠNG PHƯỚC HẬU - RG4128	Kiên Giang Rạch Giá&#10;HUỲNH QUỐC KHẢI - RG4079	Kiên Giang Rạch Giá&#10;DƯƠNG TẤN AN - RG4049	Kiên Giang Rạch Giá"
                className="w-full text-xs font-mono p-3 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 bg-slate-50 focus:bg-white resize-y shadow-2xs"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleParsePaste}
                  disabled={!pasteContent.trim() || isProcessing}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-lg shadow-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw size={14} className={isProcessing ? 'animate-spin' : ''} />
                  <span>Xử lý & Xem trước ({pasteContent.split(/\r?\n/).filter(Boolean).length} dòng)</span>
                </button>
              </div>
            </div>
          )}

          {/* XEM TRƯỚC DỮ LIỆU ĐÃ PHÂN TÍCH */}
          {parsedRows.length > 0 && (
            <div className="space-y-3 pt-2">
              {/* THẺ THỐNG KÊ */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-2.5 rounded-lg bg-slate-100 border border-slate-200">
                  <div className="text-[10px] uppercase font-bold text-slate-500">Tổng dòng đọc được</div>
                  <div className="text-base font-extrabold text-slate-800">{stats.total}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200">
                  <div className="text-[10px] uppercase font-bold text-emerald-700">Hợp lệ & Rõ ràng</div>
                  <div className="text-base font-extrabold text-emerald-800">{stats.valid}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200">
                  <div className="text-[10px] uppercase font-bold text-amber-700">Dùng bãi mặc định</div>
                  <div className="text-base font-extrabold text-amber-800">{stats.warning}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200">
                  <div className="text-[10px] uppercase font-bold text-rose-700">Không tìm thấy mã</div>
                  <div className="text-base font-extrabold text-rose-800">{stats.invalid}</div>
                </div>
              </div>

              {/* BẢNG XEM TRƯỚC */}
              <div className="border border-slate-200 rounded-xl overflow-hidden shadow-2xs bg-white">
                <div className="px-3.5 py-2 bg-slate-100 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">
                    Danh sách xem trước ({parsedRows.length} nhân viên)
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Sẽ ghi đè / cập nhật đội xe theo Mã nhân viên
                  </span>
                </div>
                <div className="max-h-[260px] overflow-y-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 text-slate-700 font-bold sticky top-0 border-b border-slate-200 z-10">
                      <tr>
                        <th className="py-2 px-3 text-center w-12">STT</th>
                        <th className="py-2 px-3">Mã Nhân Viên</th>
                        <th className="py-2 px-3">Họ Tên</th>
                        <th className="py-2 px-3">Đội Xe (Mục 34)</th>
                        <th className="py-2 px-3 text-center w-28">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {parsedRows.map((r) => (
                        <tr
                          key={r.stt}
                          className={`hover:bg-slate-50/80 transition ${
                            r.status === 'invalid'
                              ? 'bg-rose-50/40 text-rose-800'
                              : r.status === 'warning'
                              ? 'bg-amber-50/30'
                              : ''
                          }`}
                        >
                          <td className="py-1.5 px-3 text-center text-slate-400 font-mono text-[11px]">
                            {r.stt}
                          </td>
                          <td className="py-1.5 px-3 font-mono font-bold text-indigo-900">
                            {r.maTaiXe || <span className="text-rose-500 italic">Thiếu mã</span>}
                          </td>
                          <td className="py-1.5 px-3 font-semibold text-slate-800">
                            {r.hoTenTaiXe || (
                              <span className="text-slate-400 italic font-normal">
                                (Tự động tra cứu từ DB)
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-3">
                            <span className="px-2 py-0.5 rounded-md font-bold text-[11px] bg-slate-100 text-slate-800 border border-slate-200">
                              {r.tenBaiXe}
                            </span>
                          </td>
                          <td className="py-1.5 px-3 text-center">
                            {r.status === 'valid' ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-semibold">
                                <Check size={13} className="text-emerald-600" />
                                Hợp lệ
                              </span>
                            ) : r.status === 'warning' ? (
                              <span className="inline-flex items-center gap-1 text-[10px] text-amber-700 font-semibold" title={r.note}>
                                <AlertCircle size={12} className="text-amber-600" />
                                Mặc định
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[10px] text-rose-700 font-semibold" title={r.note}>
                                <X size={12} className="text-rose-600" />
                                Lỗi mã
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* FOOTER ACTION BUTTONS */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between flex-none">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <ShieldCheck size={15} className="text-indigo-600" />
            <span>
              Đảm bảo tất cả nhân viên Rạch Giá có Đội xe Mục 34 để chốt doanh thu chuẩn xác.
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition cursor-pointer shadow-2xs"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={isSubmitting || parsedRows.filter((r) => r.status !== 'invalid').length === 0}
              onClick={handleConfirmImport}
              className="px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw size={14} className="animate-spin" />
                  <span>Đang Import...</span>
                </>
              ) : (
                <>
                  <Check size={15} />
                  <span>
                    Xác nhận Import ({parsedRows.filter((r) => r.status !== 'invalid').length} nhân viên)
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
