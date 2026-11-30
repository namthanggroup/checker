"use client";

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useRef,
  useEffect,
  type ReactNode,
} from "react";

export type ConfirmVariant = "danger" | "warning" | "info" | "success" | "ev";

export interface ConfirmOptions {
  title?: string;
  message: string | ReactNode;
  description?: string;
  confirmText?: string;
  confirmLabel?: string;
  cancelText?: string;
  cancelLabel?: string;
  variant?: ConfirmVariant;
}

export interface AlertOptions {
  title?: string;
  message: string | ReactNode;
  buttonText?: string;
  variant?: ConfirmVariant;
}

export interface ToastOptions {
  title?: string;
  message: string | ReactNode;
  variant?: ConfirmVariant;
  durationMs?: number;
}

interface ToastItem {
  id: string;
  title: string;
  message: string | ReactNode;
  variant: ConfirmVariant;
}

interface ConfirmContextType {
  confirm: (options: ConfirmOptions | string) => Promise<boolean>;
  showAlert: (options: AlertOptions | string) => Promise<void>;
  showToast: (options: ToastOptions | string, variant?: ConfirmVariant) => void;
}

const ConfirmContext = createContext<ConfirmContextType | null>(null);

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    throw new Error("useConfirm must be used within a ConfirmProvider");
  }
  return ctx;
}

interface DialogState {
  isOpen: boolean;
  isAlert?: boolean;
  title: string;
  message: string | ReactNode;
  description?: string;
  confirmText: string;
  cancelText: string;
  variant: ConfirmVariant;
  resolve: (value: boolean) => void;
}

const VARIANT_CONFIG: Record<
  ConfirmVariant,
  {
    topBar: string;
    iconWrap: string;
    btnClass: string;
    toastBorder: string;
    iconPath: string;
  }
> = {
  danger: {
    topBar: "bg-[#DC2626]",
    iconWrap: "bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA]",
    btnClass:
      "bg-[#DC2626] text-white border border-[#B91C1C] hover:bg-[#B91C1C] active:bg-red-800",
    toastBorder: "border-l-4 border-l-[#DC2626]",
    iconPath:
      "M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16",
  },
  warning: {
    topBar: "bg-[#D97706]",
    iconWrap: "bg-[#FEF3C7] text-[#D97706] border border-[#FDE68A]",
    btnClass:
      "bg-[#D97706] text-white border border-[#B45309] hover:bg-[#B45309] active:bg-amber-800",
    toastBorder: "border-l-4 border-l-[#D97706]",
    iconPath:
      "M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z",
  },
  success: {
    topBar: "bg-[#8BC34A]",
    iconWrap: "bg-[#DCFCE7] text-[#16A34A] border border-[#86EFAC]",
    btnClass:
      "bg-[#8BC34A] text-[#0F1F0E] border border-[#7CB342] hover:bg-[#7CB342] active:bg-[#689F38]",
    toastBorder: "border-l-4 border-l-[#16A34A]",
    iconPath: "M5 13l4 4L19 7",
  },
  info: {
    topBar: "bg-[#0288D1]",
    iconWrap: "bg-[#E0F2FE] text-[#0288D1] border border-[#BAE6FD]",
    btnClass:
      "bg-[#8BC34A] text-[#0F1F0E] border border-[#7CB342] hover:bg-[#7CB342] active:bg-[#689F38]",
    toastBorder: "border-l-4 border-l-[#0288D1]",
    iconPath: "M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  },
  ev: {
    topBar: "bg-[#0288D1]",
    iconWrap: "bg-[#E0F2FE] text-[#0288D1] border border-[#BAE6FD]",
    btnClass:
      "bg-[#0288D1] text-white border border-[#0369A1] hover:bg-[#0369A1] active:bg-[#075985]",
    toastBorder: "border-l-4 border-l-[#0288D1]",
    iconPath: "M13 10V3L4 14h7v7l9-11h-7z",
  },
};

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (options: ToastOptions | string, variantArg?: ConfirmVariant) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const item: ToastItem =
        typeof options === "string"
          ? { id, title: "Thành công", message: options, variant: variantArg || "success" }
          : {
              id,
              title:
                options.title ||
                (options.variant === "danger"
                  ? "Lỗi thao tác"
                  : options.variant === "warning"
                  ? "Cảnh báo"
                  : "Thông báo"),
              message: options.message,
              variant: options.variant || "success",
            };

      const duration = typeof options === "object" && options.durationMs ? options.durationMs : 3200;
      setToasts((prev) => [...prev.slice(-3), item]);
      setTimeout(() => {
        dismissToast(id);
      }, duration);
    },
    [dismissToast]
  );

  const confirm = useCallback((options: ConfirmOptions | string): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      if (typeof options === "string") {
        setDialog({
          isOpen: true,
          isAlert: false,
          title: "Xác nhận thao tác",
          message: options,
          confirmText: "Xác nhận",
          cancelText: "Hủy bỏ",
          variant: "danger",
          resolve,
        });
      } else {
        setDialog({
          isOpen: true,
          isAlert: false,
          title:
            options.title ||
            (options.variant === "danger" ? "Xác nhận xóa" : "Xác nhận thao tác"),
          message: options.message,
          description: options.description,
          confirmText:
            options.confirmText ||
            options.confirmLabel ||
            (options.variant === "danger" ? "Đồng ý xóa" : "Xác nhận"),
          cancelText: options.cancelText || options.cancelLabel || "Hủy bỏ",
          variant: options.variant || "danger",
          resolve,
        });
      }
    });
  }, []);

  const showAlert = useCallback(
    (options: AlertOptions | string): Promise<void> => {
      // Nếu là thông báo thành công (success), hiển thị Toast tự đóng sau 3s theo chuẩn UX Patterns Nhóm 5
      if (typeof options === "object" && options.variant === "success") {
        showToast({
          title: options.title || "Thao tác thành công",
          message: options.message,
          variant: "success",
        });
        return Promise.resolve();
      }

      return new Promise<void>((resolve) => {
        if (typeof options === "string") {
          setDialog({
            isOpen: true,
            isAlert: true,
            title: "Thông báo hệ thống",
            message: options,
            confirmText: "Đã hiểu",
            cancelText: "",
            variant: "info",
            resolve: () => resolve(),
          });
        } else {
          setDialog({
            isOpen: true,
            isAlert: true,
            title: options.title || "Thông báo hệ thống",
            message: options.message,
            confirmText: options.buttonText || "Đã hiểu",
            cancelText: "",
            variant: options.variant || "info",
            resolve: () => resolve(),
          });
        }
      });
    },
    [showToast]
  );

  const handleClose = (result: boolean) => {
    if (dialog) {
      dialog.resolve(result);
      setDialog(null);
    }
  };

  useEffect(() => {
    if (!dialog?.isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        handleClose(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [dialog]);

  useEffect(() => {
    if (dialog?.isOpen) {
      setTimeout(() => {
        confirmBtnRef.current?.focus();
      }, 50);
    }
  }, [dialog?.isOpen]);

  const cfg = dialog ? VARIANT_CONFIG[dialog.variant] : VARIANT_CONFIG.danger;

  return (
    <ConfirmContext.Provider value={{ confirm, showAlert, showToast }}>
      {children}

      {/* 1. Toast Notification Stack (Góc trên bên phải, tự đóng sau 3s) */}
      {toasts.length > 0 && (
        <div className="fixed top-4 right-4 z-[10000] flex flex-col gap-2.5 max-w-sm w-full pointer-events-none">
          {toasts.map((t) => {
            const tCfg = VARIANT_CONFIG[t.variant];
            return (
              <div
                key={t.id}
                role="status"
                className={`pointer-events-auto bg-white rounded-lg shadow-lg border border-[#E2E8F0] ${tCfg.toastBorder} p-3.5 flex items-start gap-3 animate-in slide-in-from-right duration-200`}
              >
                <div
                  className={`w-7 h-7 rounded-md shrink-0 flex items-center justify-center ${tCfg.iconWrap}`}
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d={tCfg.iconPath}
                    />
                  </svg>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-[#0F172A] leading-tight">{t.title}</p>
                  <div className="text-xs text-[#475569] mt-0.5 leading-snug break-words">
                    {t.message}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(t.id)}
                  aria-label="Đóng thông báo"
                  className="text-[#64748B] hover:text-[#0F172A] p-0.5 rounded cursor-pointer"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M6 18L18 6M6 6l12 12"
                    />
                  </svg>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* 2. Modal Xác Nhận / Cảnh Báo Chuẩn Enterprise (SM 440px + Top Accent Bar 3px) */}
      {dialog?.isOpen && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 overflow-y-auto">
          <div
            className="fixed inset-0 bg-slate-900/55 backdrop-blur-[2px] transition-opacity animate-in fade-in duration-150"
            onClick={() => handleClose(false)}
            aria-hidden="true"
          />

          <div
            role="dialog"
            aria-modal="true"
            className="relative bg-white rounded-xl shadow-2xl border border-[#E2E8F0] max-w-[440px] w-full z-10 animate-in zoom-in-95 duration-150 overflow-hidden"
          >
            {/* Top Accent Bar 3px */}
            <div className={`h-[3px] w-full ${cfg.topBar}`} />

            {/* Body */}
            <div className="p-5 flex items-start gap-3.5">
              <div
                className={`w-10 h-10 rounded-lg shrink-0 flex items-center justify-center ${cfg.iconWrap}`}
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d={cfg.iconPath}
                  />
                </svg>
              </div>

              <div className="flex-1 min-w-0">
                <h3 className="text-[17px] font-bold text-[#0F172A] leading-snug">
                  {dialog.title}
                </h3>
                <div className="text-sm text-[#475569] mt-1.5 leading-relaxed whitespace-pre-line">
                  {dialog.message}
                </div>
                {dialog.description && (
                  <p className="text-xs text-[#64748B] mt-2.5 bg-[#F8FAFC] p-2.5 rounded-md border border-[#E2E8F0]">
                    {dialog.description}
                  </p>
                )}
              </div>
            </div>

            {/* Sticky Footer */}
            <div className="px-5 py-3 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-end gap-2.5">
              {!dialog.isAlert && (
                <button
                  type="button"
                  onClick={() => handleClose(false)}
                  className="h-9 px-3.5 rounded-md border border-[#CBD5E1] bg-white text-[#1F2937] text-sm font-medium hover:bg-[#F1F5F9] active:bg-slate-200 transition-colors cursor-pointer"
                >
                  {dialog.cancelText}
                </button>
              )}

              <button
                ref={confirmBtnRef}
                type="button"
                onClick={() => handleClose(true)}
                className={`h-9 px-4 rounded-md text-sm font-semibold transition-colors cursor-pointer shadow-2xs ${cfg.btnClass}`}
              >
                {dialog.confirmText}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}
