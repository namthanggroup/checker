'use client';

import React, { useState, useEffect } from 'react';
import {
  FileSpreadsheet,
  Building2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Save,
  ExternalLink,
  RefreshCw,
  Check,
  Link2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { useConfirm } from '@/components/ui/ConfirmDialog';

export interface GoogleSheetConfigItem {
  id?: number;
  congTyId: number;
  maCongTy: string;
  tenCongTy: string;
  sheetUrl: string;
  sheetSoLieuCuocKhach: string;
  sheetCuocXeDongHo: string;
  ghiChu?: string | null;
  trangThai?: string;
  ngayCapNhat?: string;
}

interface CauHinhGoogleSheetPanelProps {
  onConfigSaved?: () => void;
}

export default function CauHinhGoogleSheetPanel({ onConfigSaved }: CauHinhGoogleSheetPanelProps = {}) {
  const { showAlert, showToast } = useConfirm();
  const [configs, setConfigs] = useState<GoogleSheetConfigItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [testResultMap, setTestResultMap] = useState<
    Record<number, { success: boolean; message: string }>
  >({});
  const [saveSuccessMap, setSaveSuccessMap] = useState<Record<number, boolean>>({});

  const fetchConfigs = async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/checker/google-sheet-config');
      const json = await res.json();
      if (json.success) {
        setConfigs(json.data || []);
      } else {
        setErrorMessage(json.error || 'Lỗi khi tải cấu hình File Google Sheet');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Lỗi kết nối máy chủ');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchConfigs();
  }, []);

  const handleFieldChange = (
    congTyId: number,
    field: 'sheetUrl' | 'sheetSoLieuCuocKhach' | 'sheetCuocXeDongHo' | 'ghiChu',
    value: string
  ) => {
    setConfigs((prev) =>
      prev.map((c) => (c.congTyId === congTyId ? { ...c, [field]: value } : c))
    );
  };

  const handleTestConnection = async (item: GoogleSheetConfigItem) => {
    setTestingId(item.congTyId);
    setTestResultMap((prev) => {
      const copy = { ...prev };
      delete copy[item.congTyId];
      return copy;
    });

    try {
      const res = await fetch('/api/checker/google-sheet-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          congTyId: item.congTyId,
          sheetUrl: item.sheetUrl,
          sheetSoLieuCuocKhach: item.sheetSoLieuCuocKhach,
          sheetCuocXeDongHo: item.sheetCuocXeDongHo,
        }),
      });

      const json = await res.json();
      setTestResultMap((prev) => ({
        ...prev,
        [item.congTyId]: {
          success: json.success,
          message: json.success ? json.message : json.error,
        },
      }));
    } catch (err: any) {
      setTestResultMap((prev) => ({
        ...prev,
        [item.congTyId]: {
          success: false,
          message: err.message || 'Lỗi kiểm tra kết nối Google Sheet',
        },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleSave = async (item: GoogleSheetConfigItem) => {
    setSavingId(item.congTyId);
    try {
      const res = await fetch('/api/checker/google-sheet-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save',
          congTyId: item.congTyId,
          sheetUrl: item.sheetUrl,
          sheetSoLieuCuocKhach: item.sheetSoLieuCuocKhach,
          sheetCuocXeDongHo: item.sheetCuocXeDongHo,
          ghiChu: item.ghiChu,
        }),
      });

      const json = await res.json();
      if (json.success) {
        setSaveSuccessMap((prev) => ({ ...prev, [item.congTyId]: true }));
        showToast({
          title: 'Đã lưu cấu hình Google Sheet',
          message: `Đã lưu đường dẫn File Google Sheet cho ${item.tenCongTy}.`,
          variant: 'success',
        });
        if (onConfigSaved) onConfigSaved();
        setTimeout(() => {
          setSaveSuccessMap((prev) => ({ ...prev, [item.congTyId]: false }));
        }, 3000);
      } else {
        await showAlert({
          title: 'Lỗi lưu cấu hình',
          message: json.error || 'Có lỗi xảy ra khi lưu cấu hình Google Sheet.',
          variant: 'danger',
        });
      }
    } catch (err: any) {
      await showAlert({
        title: 'Lỗi kết nối',
        message: err.message || 'Lỗi kết nối khi lưu cấu hình.',
        variant: 'danger',
      });
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white overflow-hidden p-4 sm:p-5 space-y-4">
      {/* Banner / Guide */}
      <div className="p-4 rounded-lg bg-emerald-50/80 border border-emerald-200 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-white border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
            <FileSpreadsheet size={20} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm sm:text-base font-bold text-[#0F172A]">
                Cấu Hình File Google Sheet (Số Liệu Cuốc Khách &amp; Cuốc Xe Đồng Hồ Thô)
              </h3>
              <StatusBadge tier="success" label="Google Sheets Sync" size="xs" />
            </div>
            <p className="text-xs text-[#475569] mt-0.5">
              Dán đường dẫn (Link) File Google Sheet của từng công ty. File cần bật quyền chia sẻ{' '}
              <strong>&quot;Bất kỳ ai có đường liên kết đều có thể xem&quot;</strong> và gồm 2 sheet:{' '}
              <strong>Số Liệu Cuốc Khách</strong> &amp; <strong>Cuốc Xe Đồng Hồ (Thô)</strong>.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="md"
            onClick={fetchConfigs}
            disabled={isLoading}
            leftIcon={<RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />}
          >
            Làm mới
          </Button>
        </div>
      </div>

      {errorMessage && (
        <AlertBanner variant="danger" title="Lỗi tải cấu hình">
          {errorMessage}
        </AlertBanner>
      )}

      {/* Main Table */}
      <div className="flex-1 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden flex flex-col min-h-0">
        <div className="overflow-y-auto flex-1">
          {isLoading ? (
            <div className="py-16 text-center text-[#64748B] space-y-2">
              <Loader2 size={26} className="animate-spin mx-auto text-[#2E7D32]" />
              <p className="text-xs">Đang tải danh sách cấu hình File Google Sheet các công ty...</p>
            </div>
          ) : configs.length === 0 ? (
            <div className="py-16 text-center text-[#64748B] text-xs">
              Chưa có dữ liệu công ty nào được tìm thấy.
            </div>
          ) : (
            <table className="w-full text-left text-[13px] border-collapse">
              <thead className="sticky top-0 bg-[#F8FAFC] text-[#475569] font-semibold border-b border-[#E2E8F0] uppercase text-[11px] tracking-wider z-10">
                <tr>
                  <th className="py-3 px-3 w-12 text-center">STT</th>
                  <th className="py-3 px-4 w-64">Công Ty / Đơn Vị</th>
                  <th className="py-3 px-4 min-w-[320px]">Link File Google Sheet</th>
                  <th className="py-3 px-3 w-48">Tên Sheet Cuốc Khách</th>
                  <th className="py-3 px-3 w-48">Tên Sheet ĐH (Thô)</th>
                  <th className="py-3 px-3 text-center w-52">Thao Tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {configs.map((item, idx) => {
                  const isTesting = testingId === item.congTyId;
                  const isSaving = savingId === item.congTyId;
                  const testResult = testResultMap[item.congTyId];
                  const isSaved = saveSuccessMap[item.congTyId];
                  const hasUrl = Boolean(item.sheetUrl && item.sheetUrl.trim());

                  return (
                    <tr
                      key={item.congTyId}
                      className="hover:bg-[#F1F8E9]/50 transition-colors align-top"
                    >
                      <td className="py-3.5 px-3 text-center font-mono text-[#64748B] font-bold">
                        {idx + 1}
                      </td>

                      {/* Công Ty */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-start gap-2.5">
                          <div className="p-1.5 rounded-md bg-[#F1F5F9] text-[#0F172A] mt-0.5 shrink-0">
                            <Building2 size={15} />
                          </div>
                          <div>
                            <div className="font-bold text-[#0F172A] leading-snug">
                              {item.tenCongTy}
                            </div>
                            <div className="flex items-center gap-1.5 mt-1">
                              <span className="inline-block px-1.5 py-0.5 text-[10px] font-mono font-bold bg-[#E2E8F0] text-[#334155] rounded">
                                {item.maCongTy}
                              </span>
                              {hasUrl ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-800 rounded">
                                  <CheckCircle2 size={10} />
                                  Đã có link
                                </span>
                              ) : (
                                <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 rounded">
                                  Chưa điền link
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Link File Google Sheet */}
                      <td className="py-3.5 px-4">
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5">
                            <div className="relative flex-1">
                              <Link2
                                size={13}
                                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                              />
                              <input
                                type="text"
                                value={item.sheetUrl || ''}
                                onChange={(e) =>
                                  handleFieldChange(item.congTyId, 'sheetUrl', e.target.value)
                                }
                                placeholder="Dán link https://docs.google.com/spreadsheets/d/..."
                                className="w-full h-9 pl-8 pr-3 rounded-md border border-[#CBD5E1] bg-white text-xs text-[#0F172A] font-mono focus:outline-none focus:ring-2 focus:ring-[#2E7D32]/20 focus:border-[#2E7D32]"
                              />
                            </div>
                            {hasUrl && (
                              <a
                                href={item.sheetUrl.trim()}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Mở File Google Sheet trong tab mới"
                                className="h-9 w-9 rounded-md border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 transition-colors"
                              >
                                <ExternalLink size={14} />
                              </a>
                            )}
                          </div>

                          {testResult && (
                            <div
                              className={`flex items-start gap-1.5 text-[11px] px-2.5 py-1.5 rounded-md border ${
                                testResult.success
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                  : 'bg-rose-50 border-rose-200 text-rose-800'
                              }`}
                            >
                              {testResult.success ? (
                                <CheckCircle2 size={13} className="text-emerald-600 shrink-0 mt-0.5" />
                              ) : (
                                <AlertCircle size={13} className="text-rose-600 shrink-0 mt-0.5" />
                              )}
                              <span className="font-medium leading-snug">{testResult.message}</span>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Tên Sheet Số Liệu Cuốc Khách */}
                      <td className="py-3.5 px-3">
                        <input
                          type="text"
                          value={item.sheetSoLieuCuocKhach || ''}
                          onChange={(e) =>
                            handleFieldChange(
                              item.congTyId,
                              'sheetSoLieuCuocKhach',
                              e.target.value
                            )
                          }
                          placeholder="Số Liệu Cuốc Khách"
                          className="w-full h-9 px-2.5 rounded-md border border-[#CBD5E1] bg-white text-xs text-[#0F172A] font-semibold focus:outline-none focus:ring-2 focus:ring-[#2E7D32]/20 focus:border-[#2E7D32]"
                        />
                      </td>

                      {/* Tên Sheet Cuốc Xe Đồng Hồ (Thô) */}
                      <td className="py-3.5 px-3">
                        <input
                          type="text"
                          value={item.sheetCuocXeDongHo || ''}
                          onChange={(e) =>
                            handleFieldChange(item.congTyId, 'sheetCuocXeDongHo', e.target.value)
                          }
                          placeholder="Cuốc Xe Đồng Hồ (Thô)"
                          className="w-full h-9 px-2.5 rounded-md border border-[#CBD5E1] bg-white text-xs text-[#0F172A] font-semibold focus:outline-none focus:ring-2 focus:ring-[#2E7D32]/20 focus:border-[#2E7D32]"
                        />
                      </td>

                      {/* Thao Tác */}
                      <td className="py-3.5 px-3 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleTestConnection(item)}
                            disabled={isTesting || isSaving}
                            className="h-8 px-2.5 rounded-md border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[#334155] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                            title="Kiểm tra kết nối và đếm số dòng trong Google Sheet"
                          >
                            {isTesting ? (
                              <Loader2 size={13} className="animate-spin text-[#0284C7]" />
                            ) : (
                              <CheckCircle2 size={13} className="text-[#0284C7]" />
                            )}
                            <span>Kiểm tra</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleSave(item)}
                            disabled={isSaving || isTesting}
                            className={`h-8 px-3 rounded-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                              isSaved
                                ? 'bg-[#16A34A] text-white'
                                : 'bg-[#2E7D32] hover:bg-[#1B5E20] text-white'
                            }`}
                          >
                            {isSaving ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : isSaved ? (
                              <Check size={13} />
                            ) : (
                              <Save size={13} />
                            )}
                            <span>{isSaved ? 'Đã lưu' : 'Lưu'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
