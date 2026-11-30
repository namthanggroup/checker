'use client';

import React, { useState } from 'react';
import {
  Lock,
  User,
  Eye,
  EyeOff,
  ArrowRight,
} from 'lucide-react';
import { TaiKhoanRecord } from '@/types/quanly';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { Button } from '@/components/ui/Button';
import { AlertBanner } from '@/components/ui/AlertBanner';

interface LoginPageProps {
  onLoginSuccess: (user: TaiKhoanRecord) => void;
}

export default function LoginPage({ onLoginSuccess }: LoginPageProps) {
  const [tenDangNhap, setTenDangNhap] = useState('');
  const [matKhau, setMatKhau] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenDangNhap.trim() || !matKhau.trim()) {
      setErrorMessage('Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu để tiếp tục.');
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenDangNhap: tenDangNhap.trim(),
          matKhau: matKhau.trim(),
        }),
      });

      const json = await res.json();

      if (json.success && json.data) {
        localStorage.setItem('appchecker_user', JSON.stringify(json.data));
        try {
          document.cookie = `appchecker_user=${encodeURIComponent(
            JSON.stringify(json.data)
          )}; path=/; max-age=${60 * 60 * 24 * 7}; SameSite=Lax`;
        } catch {}
        onLoginSuccess(json.data);
      } else {
        setErrorMessage(
          json.error || 'Tên đăng nhập hoặc mật khẩu không đúng. Vui lòng kiểm tra lại.'
        );
      }
    } catch (err: any) {
      setErrorMessage(
        err?.message || 'Không thể kết nối đến máy chủ xác thực. Vui lòng kiểm tra lại kết nối mạng.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-center items-center p-4 font-sans select-none">
      {/* Main Enterprise Login Card (rounded-xl = 12px + Top Accent Bar 3px) */}
      <div className="w-full max-w-[440px] bg-white rounded-xl shadow-2xl border border-[#E2E8F0] overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Top Accent Bar 3px */}
        <div className="h-[3px] w-full bg-[#8BC34A]" />

        {/* Header with BrandLogo ratio 9X:5.8X */}
        <div className="px-6 pt-6 pb-4 border-b border-[#E2E8F0] bg-white flex flex-col items-center text-center">
          <BrandLogo appName="Hệ Thống Đối Soát & Quản Lý Ca Xe" size="lg" />
          <p className="text-xs text-[#64748B] mt-3">
            Đăng nhập bằng tài khoản được phân quyền theo đơn vị thành viên
          </p>
        </div>

        {/* Form Container */}
        <div className="p-6 space-y-4">
          {errorMessage && (
            <AlertBanner
              variant="danger"
              title="Đăng nhập không thành công"
              onDismiss={() => setErrorMessage(null)}
            >
              {errorMessage}
            </AlertBanner>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Tên đăng nhập */}
            <div>
              <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                Tên đăng nhập <span className="text-[#DC2626]">*</span>
              </label>
              <div className="relative flex items-center">
                <User
                  size={16}
                  className="text-[#64748B] absolute left-3 pointer-events-none"
                />
                <input
                  type="text"
                  required
                  autoFocus
                  value={tenDangNhap}
                  onChange={(e) => setTenDangNhap(e.target.value)}
                  placeholder="Nhập tên đăng nhập..."
                  className="nt-input pl-9"
                />
              </div>
            </div>

            {/* Mật khẩu */}
            <div>
              <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                Mật khẩu <span className="text-[#DC2626]">*</span>
              </label>
              <div className="relative flex items-center">
                <Lock
                  size={16}
                  className="text-[#64748B] absolute left-3 pointer-events-none"
                />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={matKhau}
                  onChange={(e) => setMatKhau(e.target.value)}
                  placeholder="Nhập mật khẩu..."
                  className="nt-input pl-9 pr-9"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  className="absolute right-2.5 p-1 rounded-md text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {/* Submit Button (Carbon-On-Lime Rule: #8BC34A + #0F1F0E) */}
            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={isLoading}
              rightIcon={<ArrowRight size={16} />}
              className="w-full mt-2"
            >
              {isLoading ? 'Đang xác thực...' : 'Đăng nhập hệ thống'}
            </Button>
          </form>
        </div>
      </div>

      <footer className="mt-5 text-center text-xs text-[#64748B]">
        <p>© 2026 Tập đoàn Nam Thắng • Trung tâm Điều hành & Công nghệ Thông tin</p>
      </footer>
    </div>
  );
}
