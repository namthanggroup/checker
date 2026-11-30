import type { Metadata } from 'next';
import { Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import { ConfirmProvider } from '@/components/ui/ConfirmDialog';
import './globals.css';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-jakarta',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin', 'vietnamese'],
  weight: ['500', '600', '700'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Checker Nam Thắng Group',
  description:
    'Hệ thống đối soát doanh thu ca xe, giám sát GPS Skysoft, hợp đồng và phương tiện theo tiêu chuẩn Enterprise Design System Tập đoàn Nam Thắng.',
  icons: {
    icon: '/images/logo-nam-thang.png',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="vi"
      className={`light ${plusJakartaSans.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <link rel="icon" href="/images/logo-nam-thang.png" />
      </head>
      <body
        className="bg-[#F8FAFC] text-[#0F172A] min-h-screen antialiased font-sans"
        suppressHydrationWarning
      >
        <ConfirmProvider>{children}</ConfirmProvider>
      </body>
    </html>
  );
}
