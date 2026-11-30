export interface CongTyRecord {
  id: number;
  maCongTy: string;
  tenCongTy: string;
  diaChi?: string | null;
  soDienThoai?: string | null;
  email?: string | null;
  nguoiDaiDien?: string | null;
  chucVuNguoiDaiDien?: string | null;
  bankId?: string | null;
  area?: string | null;
  trangThai: string; // 'ACTIVE' | 'INACTIVE'
  ngayTao?: string;
  ngayCapNhat?: string;
  soLuongBaiXe?: number;
  soLuongTaiKhoan?: number;
  danhSachBaiXe?: BaiXeRecord[];
}

export interface BaiXeRecord {
  id: number;
  congTyId: number;
  tenCongTy?: string;
  maCongTy?: string;
  maBaiXe: string;
  tenBaiXe: string;
  diaChi?: string | null;
  khuVuc?: string | null;
  sucChua: number;
  nguoiQuanLy?: string | null;
  soDienThoai?: string | null;
  ghiChu?: string | null;
  trangThai: string; // 'ACTIVE' | 'INACTIVE'
  ngayTao?: string;
  ngayCapNhat?: string;
  soXeDangTrongBai?: number;
}

export type VaiTroNguoiDung =
  | 'ADMIN'
  | 'QUAN_LY_CONG_TY'
  | 'NHAN_VIEN_BAI_XE'
  | 'NHAN_VIEN_QUAN_LY_THE';

export interface TaiKhoanRecord {
  id: number;
  tenDangNhap: string;
  matKhau?: string;
  hoTen: string;
  email?: string | null;
  soDienThoai?: string | null;
  vaiTro: VaiTroNguoiDung;
  congTyId?: number | null;
  tenCongTy?: string | null;
  maCongTy?: string | null;
  danhSachBaiXeJson?: string | null;
  danhSachBaiXeIds?: number[];
  ghiChu?: string | null;
  trangThai: string; // 'ACTIVE' | 'LOCKED'
  ngayTao?: string;
  ngayCapNhat?: string;
  lanDangNhapCuoi?: string | null;
  isAdmin?: boolean;
  allowedKhuVucs?: string[];
}
