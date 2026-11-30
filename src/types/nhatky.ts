export interface NhatKyCaXeRecord {
  id: number;
  phuongTienId?: number | null;
  hopDongPhuongTienId?: number | null;
  taiXeId?: number | null;
  maTaiXe?: string | null;
  thoiGianNhanCa?: string | null;
  thoiGianTraCa?: string | null;
  odoNhanCa?: number | null;
  odoTraCa?: number | null;
  trangThaiCa: string; // 'DANG_CHAY' | 'DA_KET_THUC'
  loaiHinhHopTac?: string | null;
  hinhThucKinhDoanh?: string | null;
  hinhThucLuong?: string | null;
  lyDoXuongCa?: string | null;
  khuVuc?: string | null;
  ghiChu?: string | null;
  thoiGian?: string | null;
  maNguon?: string | null;
  ngayTao: string;
  taoBoiId?: number | null;
  capNhatBoiId?: number | null;
  ngayXoa?: string | null;
  xoaBoiId?: number | null;

  // Exact user requested columns & joined data
  bks?: string | null; // Biển kiểm soát từ phuongTien
  bienKiemSoat?: string | null;
  soTai?: string | null;
  soCho?: number | null; // Số chỗ từ phuongTien (5 chỗ, 7 chỗ...)
  loaiXe?: string | null;
  mauXe?: string | null;
  namSanXuat?: number | null;
  dienXang?: string | null;
  
  // Driver information from [nhansu-namthang].[dbo].[nhanVien]
  hoTenTaiXe?: string | null;
  soDienThoaiTaiXe?: string | null;
  soCccdTaiXe?: string | null;
  soHopDong?: string | null;

  // Trạng thái Lên Xuống Ca lấy theo loaiHoatDong: LEN_CA = Lên ca, XE_XUONG_CA = Xuống ca
  loaiHoatDong?: string | null;
  phanLoaiCa: 'LEN_CA' | 'XUONG_CA';

  // Computed reconciliation event tag within query date window
  suKienDoiSoat?: 'LEN_CA' | 'XUONG_CA' | 'TRON_CA' | 'XUYEN_SUOT' | null;
}

export interface NhatKyQueryParams {
  page?: number;
  pageSize?: number;
  search?: string;
  trangThai?: string;
  khuVuc?: string;
  loaiHinhHopTac?: string;
  phanLoaiCa?: 'ALL' | 'LEN_CA' | 'XUONG_CA';
  lyDoXuongCa?: string;
  tuNgayGio?: string; // YYYY-MM-DDTHH:mm
  denNgayGio?: string; // YYYY-MM-DDTHH:mm
  kieuDoiSoat?: 'ALL' | 'LEN_CA' | 'XUONG_CA' | 'DANG_CHAY';
  sortBy?: string;
  sortOrder?: 'ASC' | 'DESC';
}

export interface DoiSoatStats {
  isActive: boolean;
  soXeLenCa: number;
  soXeXuongCa: number;
  soXeHoatDongTrongKy: number;
  tuNgayGioFormatted?: string;
  denNgayGioFormatted?: string;
}

export interface NhatKyResponse {
  success: boolean;
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  data: NhatKyCaXeRecord[];
  summary: {
    totalRecords: number;
    dangChay: number;
    daKetThuc: number;
    tongLenCa: number;
    tongXuongCa: number;
    khuVucs: string[];
    loaiHinhs: string[];
    lyDoXuongCas: string[];
  };
  doiSoat?: DoiSoatStats;
  error?: string;
}

export interface ServerHealthStatus {
  online: boolean;
  server: string;
  database: string;
  latencyMs: number;
  timestamp: string;
  version?: string;
  error?: string;
}
