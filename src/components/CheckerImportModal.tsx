'use client';

import React, { useState, useRef, useEffect } from 'react';
import {
  Upload,
  FileSpreadsheet,
  Download,
  X,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Trash2,
  Sparkles,
  HelpCircle,
  Table,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { CheckerTabType } from '@/types/checker';
import { useConfirm } from '@/components/ui';
import {
  detectEnglishDecimalDotFromSamples,
  inferShiftDateFromDateTimeText,
  isCurrencyHeaderName,
  isSmartCurrencyShift,
  normalizeShiftDateIso,
  parseSmartVNCurrency,
} from '@/lib/ckCurrencyParse';

interface CheckerImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: CheckerTabType;
  ngayDoiSoat?: string;
  onImportSuccess: (importedTab?: CheckerTabType) => void;
  onImportStaging?: (
    tab: CheckerTabType,
    rows: any[],
    options?: { isFullMergedFromServer?: boolean }
  ) => void;
}

export default function CheckerImportModal({
  isOpen,
  onClose,
  activeTab,
  ngayDoiSoat,
  onImportSuccess,
  onImportStaging,
}: CheckerImportModalProps) {
  const { confirm, showAlert } = useConfirm();
  const [selectedTab, setSelectedTab] = useState<CheckerTabType>(activeTab);
  const [file, setFile] = useState<File | null>(null);
  const [previewRows, setPreviewRows] = useState<any[]>([]);
  const [totalRows, setTotalRows] = useState<number>(0);
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Tự động đồng bộ danh mục theo tab hiện tại khi mở modal hoặc activeTab thay đổi
  useEffect(() => {
    if (isOpen) {
      setSelectedTab(activeTab);
      setFile(null);
      setPreviewRows([]);
      setTotalRows(0);
      setStatusMessage(null);
    }
  }, [isOpen, activeTab]);

  if (!isOpen) return null;

  const categories = [
    { id: 'so-lieu-cuoc-khach' as CheckerTabType, label: '1. Số Liệu Cuốc Khách (Rà soát & Chốt Doanh Thu)' },
    { id: 'danh-sach-len-ca' as CheckerTabType, label: '2. Danh Sách Lên Xuống Ca (05:00 - 05:00 T+1)' },
    { id: 'cuoc-xe-dong-ho' as CheckerTabType, label: '3. Cuốc Xe Đồng Hồ (Dữ liệu thô)' },
    { id: 'hop-dong-tour' as CheckerTabType, label: '4. Hợp đồng / Tour (Giá trọn gói)' },
    { id: 'cuoc-xe-app' as CheckerTabType, label: '5. Cuốc xe App Khách Hàng (Ali)' },
    { id: 'khuyen-mai-app' as CheckerTabType, label: '5.1. Khuyến Mãi App Khách Hàng (Dò theo ID Cuốc)' },
    { id: 'cuoc-xe-vnpay' as CheckerTabType, label: '6. Cuốc xe VNPAY' },
    { id: 'cuoc-xe-xanh-sm' as CheckerTabType, label: '7. Cuốc xe Xanh SM (Orders.xlsx - GSM)' },
    { id: 'tra-truoc-tra-sau' as CheckerTabType, label: '8. Trả Trước / Trả Sau (Thẻ / TK Thanh Toán)' },
  ];

  // 1. Download Template Excel (.xlsx)
  const handleDownloadTemplate = () => {
    let templateData: any[] = [];
    let fileName = '';

    if (selectedTab === 'so-lieu-cuoc-khach') {
      fileName = 'Mau_SoLieuCuocKhach.xlsx';
      templateData = [
        {
          'Số hiệu': 'CM8004',
          'Biển số': '69H-020.94',
          'Lái xe': 'Nguyễn Phương Nam',
          'Bắt đầu': '06/10/2026 7:06',
          'Kết thúc': '06/10/2026 7:39',
          'KM có khách': 19.99,
          'KM rỗng': 45.95,
          'Tổng KM': 65.97,
          'Thời gian chờ (p)': 2,
          'Phí chờ': 0,
          'Thành tiền': 248500,
          'Thực thu': 248500,
          'Hình thức thanh toán': 'Đi theo đồng hồ',
          'Điểm đầu': 'Xã Trần Phán, Cà Mau',
          'Điểm cuối': 'Xã Thanh Tùng, Cà Mau',
        },
        {
          'Số hiệu': 'CM8004',
          'Biển số': '69H-020.94',
          'Lái xe': 'Nguyễn Phương Nam',
          'Bắt đầu': '06/10/2026 8:08',
          'Kết thúc': '06/10/2026 9:07',
          'KM có khách': 34.94,
          'KM rỗng': 13.89,
          'Tổng KM': 48.86,
          'Thời gian chờ (p)': 5,
          'Phí chờ': 0,
          'Thành tiền': 390500,
          'Thực thu': 390500,
          'Hình thức thanh toán': 'Đi theo đồng hồ',
          'Điểm đầu': 'Xã Đầm Dơi, Cà Mau',
          'Điểm cuối': 'Phường An Xuyên, Cà Mau',
        },
        {
          'Số hiệu': 'CM8004',
          'Biển số': '69H-020.94',
          'Lái xe': 'Nguyễn Phương Nam',
          'Bắt đầu': '06/10/2026 9:24',
          'Kết thúc': '06/10/2026 21:06',
          'KM có khách': 312.38,
          'KM rỗng': 6.55,
          'Tổng KM': 318.93,
          'Thời gian chờ (p)': 316,
          'Phí chờ': 150500,
          'Thành tiền': 3176500,
          'Thực thu': 3176500,
          'Hình thức thanh toán': 'Đi theo đồng hồ',
          'Điểm đầu': 'Đường Trần Văn Phú, Phường Tân Thành, Cà Mau',
          'Điểm cuối': 'đường Đầm Dơi - Tân Tiến, Xã Đầm Dơi, Cà Mau',
        },
        {
          'Số hiệu': 'CM8004',
          'Biển số': '69H-020.94',
          'Lái xe': 'Nguyễn Phương Nam',
          'Bắt đầu': '06/10/2026 22:35',
          'Kết thúc': '06/10/2026 23:27',
          'KM có khách': 21.98,
          'KM rỗng': 7.7,
          'Tổng KM': 29.68,
          'Thời gian chờ (p)': 0,
          'Phí chờ': 0,
          'Thành tiền': 267000,
          'Thực thu': 267000,
          'Hình thức thanh toán': 'Đi theo đồng hồ',
          'Điểm đầu': 'Đường An Khương Nam - Tạ An Khương Đông, Xã Đầm Dơi',
          'Điểm cuối': 'Xã Tân Tiến, Cà Mau',
        },
        {
          'Số hiệu': 'CM8005',
          'Biển số': '69H-020.61',
          'Lái xe': 'Trịnh Phương Em',
          'Bắt đầu': '06/10/2026 14:43',
          'Kết thúc': '06/10/2026 15:12',
          'KM có khách': 4.54,
          'KM rỗng': 80.77,
          'Tổng KM': 85.31,
          'Thời gian chờ (p)': 18,
          'Phí chờ': 1500,
          'Thành tiền': 64000,
          'Thực thu': 64000,
          'Hình thức thanh toán': 'Đi theo đồng hồ',
          'Điểm đầu': 'BV đa khoa tỉnh CM, Phường Hòa Thành, Cà Mau',
          'Điểm cuối': 'Đường Quản Lộ - Phụng Hiệp, Phường Tân Thành, Cà Mau',
        },
        {
          'Số hiệu': 'CM8005',
          'Biển số': '69H-020.61',
          'Lái xe': 'Trịnh Phương Em',
          'Bắt đầu': '06/10/2026 17:42',
          'Kết thúc': '06/10/2026 17:57',
          'KM có khách': 5.33,
          'KM rỗng': 17.36,
          'Tổng KM': 22.69,
          'Thời gian chờ (p)': 2,
          'Phí chờ': 0,
          'Thành tiền': 72000,
          'Thực thu': 72000,
          'Hình thức thanh toán': 'Đi theo đồng hồ',
          'Điểm đầu': 'Phường Hòa Thành, Cà Mau',
          'Điểm cuối': 'Phường Lý Văn Lâm, Cà Mau',
        },
        {
          'Số hiệu': 'CM8007',
          'Biển số': '69H-020.37',
          'Lái xe': 'Tô Văn Trưởng',
          'Bắt đầu': '06/10/2026 8:29',
          'Kết thúc': '06/10/2026 8:47',
          'KM có khách': 5.84,
          'KM rỗng': 9.22,
          'Tổng KM': 15.06,
          'Thời gian chờ (p)': 2,
          'Phí chờ': 0,
          'Thành tiền': 78500,
          'Thực thu': 78500,
          'Hình thức thanh toán': 'Đi theo đồng hồ',
          'Điểm đầu': 'BV đa khoa tỉnh CM, Phường Hòa Thành, Cà Mau',
          'Điểm cuối': 'Phường Lý Văn Lâm, Cà Mau',
        },
        {
          'Số hiệu': 'CM8008',
          'Biển số': '69H-020.97',
          'Lái xe': 'Nguyễn Trường Sơn',
          'Bắt đầu': '06/10/2026 5:56',
          'Kết thúc': '06/10/2026 7:22',
          'KM có khách': 44.45,
          'KM rỗng': 56.51,
          'Tổng KM': 100.96,
          'Thời gian chờ (p)': 20,
          'Phí chờ': 2500,
          'Thành tiền': 483000,
          'Thực thu': 382000,
          'Hình thức thanh toán': 'Đi theo đồng hồ',
          'Điểm đầu': 'Xã Đá Bạc, Cà Mau',
          'Điểm cuối': 'BV đa khoa tỉnh CM, Đường Hải Thượng Lãn Ông, Phường Hòa Thành',
        },
      ];
    } else if (selectedTab === 'cuoc-xe-dong-ho') {
      fileName = 'Mau_CuocXeDongHo_Tho.xlsx';
      templateData = [
        {
          'Số hiệu': 'CM8004',
          'Biển số': '69H-020.94',
          'Bắt đầu': '06/10/2026 07:06:56',
          'Kết thúc': '06/10/2026 07:39:53',
          'KM có khách': 19.99,
          'KM rỗng': 16.07,
          'Tổng KM': 36.06,
          'Thành tiền': 248500,
          'Điểm đầu': 'Xã Trần Phán, Cà Mau',
          'Điểm cuối': 'Xã Thanh Tùng, Cà Mau',
        },
        {
          'Số hiệu': 'CM8004',
          'Biển số': '69H-020.94',
          'Bắt đầu': '06/10/2026 08:08:36',
          'Kết thúc': '06/10/2026 09:07:30',
          'KM có khách': 34.94,
          'KM rỗng': 13.45,
          'Tổng KM': 48.39,
          'Thành tiền': 390500,
          'Điểm đầu': 'Xã Đầm Dơi, Cà Mau',
          'Điểm cuối': 'Phường An Xuyên, Cà Mau',
        },
      ];
    } else if (selectedTab === 'danh-sach-len-ca') {
      fileName = 'Mau_DanhSachLenXuongCa.xlsx';
      templateData = [
        {
          'Số Tài': 'CM8004',
          'Biển Số': '69H-020.94',
          'Số Chỗ': 5,
          'Mã NV': 'NV-CM0004',
          'Họ Tên': 'Trần Văn Nam',
          'SĐT': '0918123456',
          'Bãi Xe': 'Cà Mau',
          'Loại Hình Hợp Tác': 'Xe Công ty',
          'Hình Thức Kinh Doanh': 'Taxi điện',
          'Hình Thức Lương': 'Lương Ngày',
          'Thời Gian Lên Ca': '06/10/2026 05:00:00',
          'Thời Gian Trả Ca': '',
          'Trạng Thái Ca': 'Lên ca',
          'Lý Do Xuống Ca': '',
          'Nhân Viên Tạo': 'Trương Trung Tiệp',
          'Ghi Chú': 'Lên ca đúng giờ',
        },
        {
          'Số Tài': 'CM8005',
          'Biển Số': '69H-020.61',
          'Số Chỗ': 5,
          'Mã NV': 'NV-CM0005',
          'Họ Tên': 'Nguyễn Văn Hùng',
          'SĐT': '0919234567',
          'Bãi Xe': 'Cà Mau',
          'Loại Hình Hợp Tác': 'Xe Công ty',
          'Hình Thức Kinh Doanh': 'Taxi điện',
          'Hình Thức Lương': 'Lương Ngày',
          'Thời Gian Lên Ca': '06/10/2026 05:15:00',
          'Thời Gian Trả Ca': '',
          'Trạng Thái Ca': 'Lên ca',
          'Lý Do Xuống Ca': '',
          'Nhân Viên Tạo': 'Trương Trung Tiệp',
          'Ghi Chú': 'Nhận bàn giao ca 1',
        },
        {
          'Số Tài': 'CM8008',
          'Biển Số': '69H-020.97',
          'Số Chỗ': 5,
          'Mã NV': 'NV-CM0008',
          'Họ Tên': 'Phạm Minh Tuấn',
          'SĐT': '0916456789',
          'Bãi Xe': 'Cà Mau',
          'Loại Hình Hợp Tác': 'Xe thương quyền trả góp',
          'Hình Thức Kinh Doanh': 'Taxi điện',
          'Hình Thức Lương': 'Lương Tháng',
          'Thời Gian Lên Ca': '06/10/2026 05:05:00',
          'Thời Gian Trả Ca': '',
          'Trạng Thái Ca': 'Lên ca',
          'Lý Do Xuống Ca': '',
          'Nhân Viên Tạo': 'Trương Trung Tiệp',
          'Ghi Chú': 'Chạy tăng cường chuyến sáng',
        },
      ];
    } else if (selectedTab === 'hop-dong-tour') {
      fileName = 'Mau_HopDongTour.xlsx';
      templateData = [
        {
          'ID': '2a621f83-31b772ed',
          'Ngày': '06/10/2026',
          'Giờ': '15:52:00',
          'Số Tài': 'CM8084',
          'Điểm Đón': 'Bệnh viện sản nhi',
          'Điểm Trả': 'Xã khánh an',
          'Số km quy định': 20,
          'Số giờ chờ quy định': 1,
          'Giá': 170000,
          'Số chỗ': '5 chỗ',
          'Số chiều': '1 chiều',
          'Khách Bệnh viện-Bến tàu': 'Bệnh viện Sản Nhi TP.Cà Mau (giảm 15%)',
          'LOG': '- [CLICK] LÃM [LÃI XE] - Trạng thái: Tạo mới',
          'Người phát điểm': 'Lái xe',
          'Loại hợp đồng(3)': 'Hợp đồng thường',
          'Loại': 'Tạo mới',
          'Ghi chú': '',
        },
        {
          'ID': '3b712a94-42c883fe',
          'Ngày': '06/10/2026',
          'Giờ': '09:24:00',
          'Số Tài': 'CM8004',
          'Điểm Đón': 'Đường Trần Văn Phú, Phường Tân Thành',
          'Điểm Trả': 'Đầm Dơi - Tân Tiến',
          'Số km quy định': 315,
          'Số giờ chờ quy định': 5,
          'Giá': 3200000,
          'Số chỗ': '5 chỗ',
          'Số chiều': '2 chiều',
          'Khách Bệnh viện-Bến tàu': 'Khách hợp đồng tour du lịch',
          'LOG': '- [CLICK] TIỆP [ĐIỀU HÀNH] - Trạng thái: Tạo mới',
          'Người phát điểm': 'Điều hành',
          'Loại hợp đồng(3)': 'Hợp đồng Tour du lịch',
          'Loại': 'Tạo mới',
          'Ghi chú': 'Tour du lịch Đầm Dơi trọn gói',
        },
      ];
    } else if (selectedTab === 'cuoc-xe-app') {
      fileName = 'Mau_CuocXeAppKhachHang.xlsx';
      templateData = [
        {
          'Mã Cuốc': 'ALI-88912',
          'Thời Gian Lên Xe': '2026-10-07 08:32',
          'Thời Gian Xuống Xe': '2026-10-07 09:05',
          'Biển Số': '68H-061.42',
          'Số Tài': 'PQ9403',
          'SĐT Tài Xế': '0912345678',
          'SĐT Khách Hàng': '0987654321',
          'Địa Điểm Đón': '123 Trần Phú, Rạch Giá',
          'Địa Điểm Trả': 'Cảng tàu Rạch Giá',
          'KM App': 16.0,
          'Giá App': 195000,
          'Trạng Thái': 'Hoàn thành',
          'Loại Dịch Vụ': 'Taxi 5 chỗ',
          'Khu Vực': 'Rạch Giá',
        },
      ];
    } else if (selectedTab === 'khuyen-mai-app') {
      fileName = 'Mau_KhuyenMaiAppKhachHang.xlsx';
      templateData = [
        {
          'ID cuốc xe': '80658895',
          'Mã đối tác': '10471',
          'SĐT lái xe': '0912345678',
          'Tiền cước cuốc xe': 120000,
          'Tiền khuyến mãi': 20000,
          'Khách hàng phải trả': 100000,
          'Thời gian tạo': '05/10/2026 08:30:00',
        },
      ];
    } else if (selectedTab === 'cuoc-xe-vnpay') {
      fileName = 'Mau_CuocXeVNPAY.xlsx';
      templateData = [
        {
          'Mã Giao Dịch': 'VNP-99231',
          'Thời Gian Giao Dịch': '2026-10-07 08:35',
          'Biển Số': '68H-061.42',
          'Số Tài': 'PQ9403',
          'Mã NV': 'PQ0123',
          'Họ Tên': 'NGUYỄN VĂN AN',
          'KM VNPAY': 15.8,
          'Vé Ví VNPAY': 200000,
          'Trừ VNPAY': 10000,
          'Doanh Thu VNPAY': 200000,
          'Khu Vực': 'Rạch Giá',
        },
      ];
    } else if (selectedTab === 'cuoc-xe-xanh-sm') {
      fileName = 'Mau_CuocXeXanhSM_Orders.xlsx';
      templateData = [
        {
          'Order ID': '01M49KD5DFXBHQB5V3CM6JF8VX',
          'Order Time': '2026-10-06 05:04:36',
          'Completed Time': '2026-10-06 05:14:12',
          'Driver Phone Number': '+84931010007',
          'Driver Vehicle Plate': '68E01162',
          'Pick Up Address': 'A5-9 Đường Nguyễn Cảnh Chân Khu Tái Định Cư An Hòa, Phường Rạch Giá, Tỉnh Kiên Giang, Việt Nam',
          'Drop Off Address': '647 Nguyễn Trung Trực P.Rạch Giá, An Giang, 91000, Vietnam',
          'Distance': 3.34,
          'Payment Method': 'cash',
          'Discount': 0,
          'Tip Amount': 0,
          'Total Fee Display': 62000,
          'Total Pay Display': 62000,
          'Status': 'COMPLETED',
          'Customer Phone Number': '+84919697789',
          'Service Name': 'Taxi điện Nam Thắng',
        },
      ];
    } else if (selectedTab === 'tra-truoc-tra-sau') {
      fileName = 'Mau_TraTruocTraSau.xlsx';
      templateData = [
        {
          'STT': 1,
          'Mã giao dịch': '114773',
          'Kiểu thanh toán': 'Lái xe chủ động',
          'TK thanh toán': '0917910700',
          'Số thẻ': '11000202******8295',
          'Số tài': 'PQ1223',
          'Số xe': '68A-138.86',
          'Họ tên lái xe': 'Nguyễn Phi Hùng',
          'Mã lái xe': 'PQ2249',
          'Số tiền': 150000,
          'Dịch vụ': 'Trả sau',
          'Ghi chú': '',
          'Thời điểm giao dịch': '2026-10-29 07:28:20',
        },
        {
          'STT': 2,
          'Mã giao dịch': '114771',
          'Kiểu thanh toán': 'Lái xe chủ động',
          'TK thanh toán': '0939534590',
          'Số thẻ': '11000202******4880',
          'Số tài': 'PQ9402',
          'Số xe': '68A-088.85',
          'Họ tên lái xe': 'Huỳnh Minh Tiến',
          'Mã lái xe': 'PQ3048',
          'Số tiền': 400000,
          'Dịch vụ': 'Trả trước',
          'Ghi chú': '',
          'Thời điểm giao dịch': '2026-10-29 02:07:06',
        },
      ];
    }

    const ws = XLSX.utils.json_to_sheet(templateData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Template');
    XLSX.writeFile(wb, fileName);
  };

  // Helper đọc worksheet giữ nguyên giá trị số và chuỗi định dạng ngày giờ chuẩn Việt Nam (có giây, tự nhận dòng tiêu đề nếu có banner báo cáo phía trên)
  const parseExcelWorksheet = (ws: any): any[] => {
    if (!ws || !ws['!ref']) return [];
    try {
      const range = XLSX.utils.decode_range(ws['!ref']);

      // Tự động dò dòng header thật sự trong 15 dòng đầu (hỗ trợ cả file gốc "BÁO CÁO CUỐC KHÁCH" có các dòng tiêu đề/biển số/từ ngày ở trên)
      const knownHeaderKeywords = [
        'số hiệu',
        'sohieu',
        'số tài',
        'sotai',
        'biển số',
        'biển kiểm soát',
        'bắt đầu',
        'kết thúc',
        'thành tiền',
        'thực thu',
        'order id',
        'mã hợp đồng',
        'mã giao dịch',
        'số thẻ',
        'thời gian lên ca',
      ];
      let headerRowIdx = range.s.r;
      const maxScanRow = Math.min(range.e.r, range.s.r + 15);
      for (let rIdx = range.s.r; rIdx <= maxScanRow; rIdx++) {
        let matchHits = 0;
        for (let cIdx = range.s.c; cIdx <= range.e.c; cIdx++) {
          const cell = ws[XLSX.utils.encode_cell({ r: rIdx, c: cIdx })];
          if (!cell || cell.v === undefined || cell.v === null) continue;
          const txt = String(cell.v).trim().toLowerCase();
          if (txt && knownHeaderKeywords.some((kw) => txt === kw || txt.includes(kw))) {
            matchHits++;
          }
        }
        if (matchHits >= 2) {
          headerRowIdx = rIdx;
          break;
        }
      }

      const headers: string[] = [];
      for (let C = range.s.c; C <= range.e.c; ++C) {
        const cell = ws[XLSX.utils.encode_cell({ r: headerRowIdx, c: C })];
        headers.push(cell && cell.v !== undefined && cell.v !== null ? String(cell.v).trim().replace(/\r\n/g, '\n') : `col_${C}`);
      }

      let wsDotIsDecimal = false;
      if (selectedTab === 'so-lieu-cuoc-khach' || selectedTab === 'cuoc-xe-dong-ho') {
        let effectiveModalCa = normalizeShiftDateIso(ngayDoiSoat);
        if (!effectiveModalCa) {
          const dtColIdx = headers.findIndex((h) => /bắt đầu|batdau|giờ đón|thời gian/i.test(h));
          if (dtColIdx >= 0 && headerRowIdx + 1 <= range.e.r) {
            const firstDtCell = ws[XLSX.utils.encode_cell({ r: headerRowIdx + 1, c: range.s.c + dtColIdx })];
            if (firstDtCell) {
              if (typeof firstDtCell.v === 'number' && firstDtCell.v > 30000) {
                const utcMs = Math.round((firstDtCell.v - 25569) * 86400) * 1000;
                const shifted = new Date(utcMs - 5 * 3600 * 1000);
                if (!isNaN(shifted.getTime())) effectiveModalCa = shifted.toISOString().slice(0, 10);
              } else {
                effectiveModalCa = inferShiftDateFromDateTimeText(firstDtCell.v ?? firstDtCell.w);
              }
            }
          }
        }
        if (isSmartCurrencyShift(effectiveModalCa)) {
          const currencySamples: string[] = [];
          const scanEndRow = Math.min(range.e.r, headerRowIdx + 500);
          for (let C = range.s.c; C <= range.e.c; ++C) {
            if (!isCurrencyHeaderName(headers[C - range.s.c])) continue;
            for (let R = headerRowIdx + 1; R <= scanEndRow; ++R) {
              const cObj = ws[XLSX.utils.encode_cell({ r: R, c: C })];
              if (!cObj) continue;
              if (typeof cObj.v === 'string' && cObj.v.trim()) {
                currencySamples.push(cObj.v);
              } else if (typeof cObj.w === 'string' && cObj.w.trim()) {
                currencySamples.push(cObj.w);
              }
            }
          }
          wsDotIsDecimal = detectEnglishDecimalDotFromSamples(currencySamples);
        }
      }

      const rows: any[] = [];
      for (let R = headerRowIdx + 1; R <= range.e.r; ++R) {
        const row: any = {};
        if (wsDotIsDecimal) {
          Object.defineProperty(row, '__wsDotIsDecimal', { value: true, enumerable: false });
        }
        let hasData = false;
        let isSummaryRow = false;
        for (let C = range.s.c; C <= range.e.c; ++C) {
          const header = headers[C - range.s.c];
          if (!header) continue;
          const cell = ws[XLSX.utils.encode_cell({ r: R, c: C })];
          if (!cell) {
            row[header] = '';
            continue;
          }
          const rawStr = cell.v !== undefined && cell.v !== null ? String(cell.v).trim() : '';
          if (/^(tổng cộng|tong cong|total)$/i.test(rawStr)) {
            isSummaryRow = true;
          }
          hasData = true;
          const hLower = header.toLowerCase();
          // Cột ngày giờ: nếu là serial number của Excel thì chuyển thành DD/MM/YYYY HH:mm:ss chuẩn Việt Nam (không bị lệch múi giờ trình duyệt)
          if (
            hLower.includes('bắt đầu') ||
            hLower.includes('kết thúc') ||
            hLower.includes('ngày') ||
            hLower.includes('giờ') ||
            hLower.includes('thời gian') ||
            hLower.includes('thời điểm') ||
            hLower.includes('time') ||
            hLower.includes('date')
          ) {
            if (typeof cell.v === 'number' && cell.v > 30000) {
              const utcMs = Math.round((cell.v - 25569) * 86400) * 1000;
              const dt = new Date(utcMs);
              const pad = (n: number) => String(n).padStart(2, '0');
              row[header] = `${pad(dt.getUTCDate())}/${pad(dt.getUTCMonth() + 1)}/${dt.getUTCFullYear()} ${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}:${pad(dt.getUTCSeconds())}`;
            } else if (cell.v instanceof Date && !isNaN(cell.v.getTime())) {
              const pad = (n: number) => String(n).padStart(2, '0');
              row[header] = `${pad(cell.v.getDate())}/${pad(cell.v.getMonth() + 1)}/${cell.v.getFullYear()} ${pad(cell.v.getHours())}:${pad(cell.v.getMinutes())}:${pad(cell.v.getSeconds())}`;
            } else {
              // Ưu tiên chuỗi gốc cell.v nếu là string để tránh SheetJS tự đổi sang định dạng Mỹ m/d/yy trong cell.w
              row[header] = typeof cell.v === 'string' ? cell.v.trim() : (cell.w !== undefined ? cell.w : (cell.v !== undefined ? cell.v : ''));
            }
          } else if (cell.t === 'n') {
            if (
              (selectedTab === 'cuoc-xe-dong-ho' || selectedTab === 'so-lieu-cuoc-khach') &&
              typeof cell.w === 'string'
            ) {
              const wTrim = cell.w.trim();
              if (/^-?\d+[.,]\d{2}$/.test(wTrim)) {
                const parsedW = parseFloat(wTrim.replace(',', '.'));
                if (!isNaN(parsedW) && Math.abs(parsedW - cell.v) <= 0.01) {
                  row[header] = parsedW;
                  continue;
                }
              }
            }
            // Cột số: giữ nguyên giá trị số gốc cell.v (number)
            row[header] = cell.v;
          } else {
            if (wsDotIsDecimal && isCurrencyHeaderName(header) && typeof cell.v === 'string') {
              const trimmed = cell.v.trim();
              if (/^-?\d[\d.,]*$/.test(trimmed)) {
                row[header] = parseSmartVNCurrency(trimmed, true);
                continue;
              }
            }
            row[header] = typeof cell.v === 'string' ? cell.v.trim() : (cell.w !== undefined ? cell.w : (cell.v !== undefined ? cell.v : ''));
          }
        }
        if (isSummaryRow) {
          const sh = String(row['Số hiệu'] || row['soHieu'] || row['Số tài'] || row['Biển số'] || row['bienSo'] || '').trim();
          if (!sh) continue;
        }
        if (hasData) rows.push(row);
      }
      return rows;
    } catch {
      return XLSX.utils.sheet_to_json(ws, { raw: true, defval: '' });
    }
  };

  // 2. Handle File Upload & Parse
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const uploadedFile = files[0];
    setFile(uploadedFile);
    setStatusMessage(null);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary', cellDates: false });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = parseExcelWorksheet(ws);

        setTotalRows(data.length);
        setPreviewRows(data.slice(0, 5));

        // Dữ liệu hàng xem trước (không tự động đổi danh mục vì người dùng đã chọn hoặc mở từ tab tương ứng)
      } catch (err: any) {
        setStatusMessage({ type: 'error', text: 'Lỗi đọc file: ' + err.message });
      }
    };
    reader.readAsBinaryString(uploadedFile);
  };

  // 3. Submit Import to API hoặc nạp vào App Staging (đối với Số liệu cuốc khách)
  const handleSaveImport = async () => {
    if (!file || totalRows === 0) {
      await showAlert({
        title: 'Chưa chọn file Excel',
        message: 'Vui lòng chọn file Excel hợp lệ.',
        variant: 'warning',
      });
      return;
    }

    setIsProcessing(true);
    setStatusMessage(null);

    try {
      const reader = new FileReader();
      reader.onload = async (evt) => {
        try {
          const bstr = evt.target?.result;
          const wb = XLSX.read(bstr, { type: 'binary', cellDates: false });
          const wsname = wb.SheetNames[0];
          const ws = wb.Sheets[wsname];
          const allRows = parseExcelWorksheet(ws);

          // NẾU LÀ TAB SỐ LIỆU CUỐC KHÁCH:
          // Cộng dồn / gộp thêm cuốc mới vào danh sách cũ trên cả SQL lẫn giao diện (không ghi đè mất cuốc cũ của cùng xe hoặc xe khác)
          if (selectedTab === 'so-lieu-cuoc-khach') {
            let serverMergedRows: any[] | null = null;
            let insertedCnt = allRows.length;
            let updatedCnt = 0;
            let totalMergedCnt = allRows.length;

            try {
              const syncRes = await fetch('/api/checker/import', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  tab: 'so-lieu-cuoc-khach',
                  rows: allRows,
                  ngayDoiSoat: ngayDoiSoat || '',
                }),
              });
              const syncJson = await syncRes.json().catch(() => null);
              if (syncJson?.success) {
                insertedCnt = Number(syncJson.insertedCount ?? allRows.length);
                updatedCnt = Number(syncJson.updatedCount ?? 0);
                if (Array.isArray(syncJson.mergedRows)) {
                  serverMergedRows = syncJson.mergedRows;
                  totalMergedCnt = serverMergedRows.length;
                } else {
                  totalMergedCnt = Number(syncJson.totalMergedCount ?? allRows.length);
                }
              }
            } catch (syncErr) {
              console.warn('Lỗi khi đồng bộ gộp số liệu cuốc khách lên SQL:', syncErr);
            }

            if (onImportStaging) {
              if (serverMergedRows) {
                onImportStaging('so-lieu-cuoc-khach', serverMergedRows, {
                  isFullMergedFromServer: true,
                });
              } else {
                onImportStaging('so-lieu-cuoc-khach', allRows, {
                  isFullMergedFromServer: false,
                });
              }
            }

            onImportSuccess('so-lieu-cuoc-khach');
            setStatusMessage({
              type: 'success',
              text: serverMergedRows
                ? `Đã gộp thành công: thêm mới ${insertedCnt.toLocaleString('vi-VN')} cuốc, cập nhật ${updatedCnt.toLocaleString('vi-VN')} cuốc — Tổng danh sách: ${totalMergedCnt.toLocaleString('vi-VN')} cuốc khách!`
                : `Đã gộp ${allRows.length.toLocaleString('vi-VN')} cuốc khách vào danh sách hiện tại!`,
            });
            setTimeout(() => {
              onClose();
            }, 1200);
            return;
          }

          // CÁC TAB KHÁC: Lưu trực tiếp vào CSDL
          const res = await fetch('/api/checker/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              tab: selectedTab,
              rows: allRows,
              ngayDoiSoat: ngayDoiSoat || '',
            }),
          });
          const json = await res.json();

          if (json.success) {
            setStatusMessage({ type: 'success', text: json.message || 'Import thành công!' });
            onImportSuccess(selectedTab === 'khuyen-mai-app' ? 'cuoc-xe-app' : selectedTab);
            setTimeout(() => {
              onClose();
            }, 1500);
          } else {
            setStatusMessage({ type: 'error', text: json.error || 'Lỗi khi lưu dữ liệu' });
          }
        } catch (err: any) {
          setStatusMessage({ type: 'error', text: err.message });
        } finally {
          setIsProcessing(false);
        }
      };
      reader.readAsBinaryString(file);
    } catch (err: any) {
      setIsProcessing(false);
      setStatusMessage({ type: 'error', text: err.message });
    }
  };

  // 5. Delete records of this tab (chỉ xóa dữ liệu import, không xóa cuốc từ ngày hôm khác chuyển qua)
  const handleClearTab = async () => {
    const isSpecialTab = ['hop-dong-tour', 'cuoc-xe-app', 'khuyen-mai-app', 'cuoc-xe-xanh-sm', 'cuoc-xe-vnpay'].includes(selectedTab);
    const caMsg = ngayDoiSoat ? ` của ca ${ngayDoiSoat}` : '';
    const noteMsg = isSpecialTab
      ? `\n\n(Lưu ý: Hệ thống CHỈ XÓA dữ liệu import, các cuốc từ ngày/ca khác chuyển qua sẽ được BẢO LƯU NGUYÊN VẸN).`
      : selectedTab === 'cuoc-xe-dong-ho'
      ? `\n\n(Lưu ý: Toàn bộ các dòng Đồng Hồ (Thô)${caMsg} thuộc đơn vị của bạn — kể cả dòng đã trừ quá 5h hoặc test xe/cụp cò — sẽ bị xóa sạch).`
      : '';

    const ok = await confirm({
      title: 'Xác nhận xóa dữ liệu đã import',
      message: `Bạn có chắc muốn xóa dữ liệu đã import của tab này${caMsg} không?${noteMsg}`,
      confirmLabel: 'Xóa dữ liệu',
      variant: 'danger',
    });
    if (!ok) {
      return;
    }

    setIsProcessing(true);
    try {
      const url = `/api/checker/import?tab=${selectedTab}${ngayDoiSoat ? `&ngayDoiSoat=${encodeURIComponent(ngayDoiSoat)}` : ''}`;
      const res = await fetch(url, { method: 'DELETE' });
      const json = await res.json();
      if (json.success) {
        if (selectedTab === 'so-lieu-cuoc-khach') {
          try {
            if (ngayDoiSoat) {
              localStorage.removeItem(`checker_staging_cuockhach_${ngayDoiSoat}`);
            }
            Object.keys(localStorage).forEach((k) => {
              if (k.startsWith('checker_staging_cuockhach')) {
                localStorage.removeItem(k);
              }
            });
          } catch {}
          onImportStaging?.('so-lieu-cuoc-khach', []);
        }
        setStatusMessage({ type: 'success', text: json.message });
        onImportSuccess(selectedTab === 'khuyen-mai-app' ? 'cuoc-xe-app' : selectedTab);
      } else {
        setStatusMessage({ type: 'error', text: json.error });
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message });
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-900/60 backdrop-blur-xs select-none animate-in fade-in duration-200">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#8BC34A]/25 text-[#33691E] flex items-center justify-center">
              <Upload size={18} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 font-heading">
                Import Dữ Liệu Excel Vào Checker
              </h2>
              <p className="text-[11px] text-slate-500">
                Nạp dữ liệu vào CSDL checker-namthang để phục vụ so sánh và đối soát cuốc xe
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 flex-1 overflow-y-auto space-y-4 text-xs">
          {/* 1. Chọn danh mục cần import */}
          <div>
            <label className="block font-bold text-slate-800 mb-1.5">
              1. Chọn danh mục dữ liệu cần Import:
            </label>
            <select
              value={selectedTab}
              onChange={(e) => {
                setSelectedTab(e.target.value as CheckerTabType);
                setFile(null);
                setPreviewRows([]);
                setTotalRows(0);
                setStatusMessage(null);
              }}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-slate-800 font-semibold focus:outline-none focus:ring-2 focus:ring-[#8BC34A]"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          {/* Quick Action: Download Template & Seed Sample */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-emerald-50/60 border border-emerald-200/80 rounded-xl">
            <div className="flex items-center gap-2 text-emerald-950 font-medium">
              <FileSpreadsheet size={16} className="text-emerald-700 shrink-0" />
              <span>Chưa có file Excel mẫu chuẩn theo định dạng?</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white text-emerald-800 font-bold border border-emerald-300 rounded-lg hover:bg-emerald-100 transition shadow-2xs cursor-pointer text-xs"
              >
                <Download size={13} />
                <span>Tải File Mẫu Excel (.xlsx)</span>
              </button>
            </div>
          </div>

          {/* 2. File Upload Box */}
          <div>
            <label className="block font-bold text-slate-800 mb-1.5">
              2. Tải lên tệp Excel (.xlsx, .xls, .csv):
            </label>
            <div
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-slate-300 hover:border-[#8BC34A] hover:bg-slate-50/60 rounded-xl p-5 text-center cursor-pointer transition flex flex-col items-center justify-center gap-2"
            >
              <Upload size={28} className="text-slate-400" />
              <div className="font-semibold text-slate-700">
                {file ? file.name : 'Bấm để chọn file hoặc kéo thả tệp vào đây'}
              </div>
              <div className="text-[11px] text-slate-400">
                Hỗ trợ tệp định dạng .xlsx, .xls, .csv dung lượng tối đa 15MB
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileChange}
                className="hidden"
              />
            </div>
          </div>

          {/* 3. Preview Parsed Rows */}
          {previewRows.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="font-bold text-slate-800 flex items-center gap-1.5">
                  <Table size={14} className="text-[#33691E]" />
                  Xem trước dữ liệu (5 / {totalRows} dòng tìm thấy):
                </span>
                <span className="text-[11px] text-emerald-700 font-bold">
                  ✓ Tệp hợp lệ, sẵn sàng lưu
                </span>
              </div>
              <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-40 bg-slate-50/50">
                <table className="w-full text-left text-[11px] border-collapse">
                  <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                    <tr>
                      {Object.keys(previewRows[0] || {}).map((k) => (
                        <th key={k} className="p-2 whitespace-nowrap">
                          {k}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-slate-800">
                    {previewRows.map((row, i) => (
                      <tr key={i} className="hover:bg-white">
                        {Object.values(row).map((val: any, j) => (
                          <td key={j} className="p-2 whitespace-nowrap">
                            {String(val ?? '')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Status Message */}
          {statusMessage && (
            <div
              className={`p-3 rounded-lg text-xs flex items-center gap-2 ${
                statusMessage.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border border-rose-200'
              }`}
            >
              {statusMessage.type === 'success' ? (
                <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle size={16} className="text-rose-600 shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
          <button
            type="button"
            onClick={handleClearTab}
            disabled={isProcessing}
            className="flex items-center gap-1.5 text-rose-600 hover:text-rose-800 text-xs font-semibold px-2 py-1 rounded hover:bg-rose-50 transition cursor-pointer disabled:opacity-50"
            title="Chỉ xóa dữ liệu đã import của tab này (các cuốc từ ngày khác chuyển qua được bảo lưu)"
          >
            <Trash2 size={13} />
            <span>Xóa dữ liệu import tab này</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-100 transition cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              onClick={handleSaveImport}
              disabled={isProcessing || !file || totalRows === 0}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#8BC34A] text-slate-950 font-bold hover:bg-[#7CB342] shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isProcessing && <Loader2 size={14} className="animate-spin" />}
              <span>
                {isProcessing
                  ? (selectedTab === 'so-lieu-cuoc-khach' ? `Đang nạp ${totalRows} cuốc...` : `Đang lưu ${totalRows} dòng...`)
                  : (selectedTab === 'so-lieu-cuoc-khach' ? `Nạp Vào App Rà Soát (${totalRows} cuốc)` : `Lưu Vào CSDL (${totalRows} dòng)`)}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
