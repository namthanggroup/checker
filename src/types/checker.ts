export type CheckerTabType =
  | 'so-lieu-cuoc-khach'
  | 'danh-sach-len-ca'
  | 'cuoc-xe-dong-ho'
  | 'hop-dong-tour'
  | 'cuoc-xe-app'
  | 'khuyen-mai-app'
  | 'cuoc-xe-vnpay'
  | 'cuoc-xe-xanh-sm'
  | 'tra-truoc-tra-sau'
  | 'tong-hop-doanh-thu'
  | 'dong-ho-gps'
  | 'viec-can-lam'
  | 'trips';

export interface CuocXeTraTruocTraSauRecord {
  id?: number | string;
  stt?: number | string | null;
  maGiaoDich?: string | null;       // Mã giao dịch
  kieuThanhToan?: string | null;    // Kiểu thanh toán (ví dụ: Lái xe chủ động)
  tkThanhToan?: string | null;      // TK thanh toán (ví dụ: 0917910700)
  soThe?: string | null;            // Số thẻ (ví dụ: 11000202******8295)
  soTai?: string | null;            // Số tài (ví dụ: PQ1223)
  bienKiemSoat?: string | null;     // Số xe / Biển số (ví dụ: 68A-138.86)
  soXe?: string | null;             // Alias cho Số xe
  hoTenLaiXe?: string | null;       // Họ tên lái xe (ví dụ: Nguyễn Phi Hùng)
  maLaiXe?: string | null;          // Mã lái xe (ví dụ: PQ2249)
  soTien?: number | null;           // Số tiền (ví dụ: 150000)
  dichVu?: string | null;           // Dịch vụ (Trả sau / Trả trước)
  ghiChu?: string | null;           // Ghi chú
  phanLoaiCuoc?: 'Cuốc thường' | 'Cuốc hành lý' | 'Cuốc hành khách' | string | null; // Phân loại Cuốc thường / Cuốc hành lý / Cuốc hành khách
  thoiDiemGiaoDich?: string | null; // Thời điểm giao dịch (2026-10-29 07:28:20)
  khuVuc?: string | null;
  caDoiSoat?: string | null;
  loaiChecker?: 'Checker' | 'Không Checker' | string | null;
  loaiHinhChecker?: 'CHECKER' | 'KHÔNG CHECKER' | string | null;
  isHopLe?: boolean | null;         // Trả trước mặc định Hợp lệ (true), Trả sau mặc định Không hợp lệ (false)
  trangThaiHopLe?: 'Hợp lệ' | 'Không hợp lệ' | string | null;
  diemDi?: string | null;           // Điểm đi (bắt buộc nhập khi chuyển trạng thái Hợp lệ)
  diemDen?: string | null;          // Điểm đến (bắt buộc nhập khi chuyển trạng thái Hợp lệ)
  loaiThe?: 'QRCODE' | 'GIAY' | string | null; // Hình thức thẻ/phiếu: QRCODE hoặc GIAY
  maSoQr4So?: string | null;        // 4 số cuối của Số thẻ đối chiếu với mã QRCode
  congTyDoiTacId?: number | null;   // ID công ty đối tác (link từ 4 số cuối thẻ QRCode hoặc mã số giấy)
  tenCongTyDoiTac?: string | null;  // Tên công ty đối tác
  tenKhachSan?: string | null;      // Tên khách sạn của đối tác
  soCho?: number | null;
  soTienBienLai?: number | null;
  giaHopDong?: number | null;
  chenhLech?: number | null;
  phanTramThue?: number | null;
  giaChuaThue?: number | null;
  phanTramChietKhau?: number | null;
  soTienChietKhau?: number | null;
  tongPhaiThu?: number | null;
  nguoiDuyet?: string | null;
  thoiGianDuyet?: string | null;
  ngayTao?: string | null;
  nguoiTao?: string | null;
}

export interface TripRecord {
  id: number | string;
  soHieu: string;              // Số hiệu xe (CM8004, CM8005...)
  batDau: string;              // Ngày giờ đón
  ketThuc: string;             // Ngày giờ trả
  gioDon?: string;             // Ngày giờ đón
  gioTra?: string;             // Ngày giờ trả
  kmCoKhach: number;           // Km có khách
  doanhThuThucTe: number;      // Doanh thu thực tế
  diemDi: string;              // Điểm đi
  diemDen: string;             // Điểm đến
  diemDau?: string | null;     // Điểm đầu (alias)
  diemCuoi?: string | null;    // Điểm cuối (alias)
  loaiCuoc: 'CUỐC LẺ' | 'APP KHÁCH HÀNG' | 'VNPAY' | 'Xanh SM' | string; // Loại cuốc
  hoTenMaNhanVien: string;     // Họ tên - Mã nhân viên
  createdAt: string;           // Lấy theo ngày checker
  areas: string;               // Tạm để trống
  // Các trường bổ sung
  bienSo?: string | null;
  maTaiXe?: string | null;
  hoTenTaiXe?: string | null;
  laiXeDisplay?: string | null;
  thanhTien?: number;
  khuVuc?: string | null;
  baiXe?: string | null;
}

export interface DanhSachLenCaRecord {
  id: string | number;
  thoiGianLenCa: string;
  thoiGianTraCa?: string | null;
  thoiGianXuongCa?: string | null;
  soTai: string;
  bienKiemSoat: string;
  soCho?: string | number | null;
  maTaiXe?: string | null;
  hoTenTaiXe: string;
  sdtTaiXe?: string | null;
  khuVuc: string;
  loaiHinhHopTac?: string | null;
  hinhThucKinhDoanh?: string | null;
  hinhThucLuong?: string | null;
  trangThaiCa?: string | null;
  phanLoaiCa?: string | null;
  loaiHoatDong?: string | null;
  lyDoXuongCa?: string | null;
  odoNhanCa?: number | null;
  odoTraCa?: number | null;
  nhanVienTao?: string | null;
  ghiChu?: string | null;
  ngayTao?: string;
  nguoiTao?: string;
}

export interface KetQuaDoiSoatRecord {
  id: number;
  thoiGianTao: string;
  bienKiemSoat?: string | null;
  soTai?: string | null;
  maNhanVien?: string | null;
  hoTen?: string | null;
  congTy?: string | null;
  baiXe?: string | null;
  kmDongHo: number;
  kmApp: number;
  doLechKm: number;
  nguongChoPhep: number;
  giaThoDongHo: number;
  giaApp: number;
  giaHopDong: number;
  giaThuThucTe: number;
  chenhLech: number;
  nguonApDung: 'GIA_APP' | 'GIA_DONG_HO' | 'GIA_HOP_DONG' | string;
  lyDoApDung: string;
  maHopDong?: string | null;
  maCuocApp?: string | null;
  ngayDoiSoat?: string;
  nguoiDoiSoat?: string;
}

export interface SoLieuCuocKhachRecord {
  id?: number | string;
  // 6 CỘT QUAN TÂM CHÍNH
  soHieu: string;             // Số hiệu (CM8004, CM8005...)
  bienKiemSoat: string;       // Biển kiểm soát / Biển số (69H-020.94...)
  batDau: string;             // Bắt đầu (06/10/2026 07:06:56)
  ketThuc: string;            // Kết thúc (06/10/2026 07:39:53)
  thoiGianCho: number;        // Thời gian chờ (p) (2, 5, 316...)
  thucThu: number;            // Thực thu (248500, 390500...)
  // CÁC CỘT BỔ SUNG TRONG FILE EXCEL
  laiXe?: string | null;      // Lái xe (Nguyễn Phương Nam...)
  kmCoKhach?: number;         // KM có khách
  kmRong?: number;            // KM rỗng
  tongKm?: number;            // Tổng KM
  phiCho?: number;            // Phí chờ
  thanhTien?: number;         // Thành tiền
  hinhThucThanhToan?: string; // Hình thức thanh toán (Đi theo đồng hồ...)
  diemDau?: string | null;    // Điểm đầu
  diemCuoi?: string | null;   // Điểm cuối
  daKhop?: boolean;           // Đã khớp tham chiếu đồng hồ chưa
  ngayTao?: string;
  isLatest?: boolean;
  lanChot?: number;
  // Các trường tương thích cũ nếu cần
  maDuLieuDoanhThu?: string;
  thoiGianTao?: string;
  bienSo?: string | null;
  soTai?: string | null;
  maNhanVien?: string | null;
  hoTen?: string | null;
  congTy?: string | null;
  baiXe?: string | null;
  soCuoc?: number;
  kmVanDoanh?: number;
  tyLeCoKhach?: number;
  doanhThu?: number;
  tienPhaiThu?: number;
}

export interface CuocXeDongHoRecord {
  id?: number;
  soHieu: string;        // Số hiệu (CM8004, CM8005...)
  bienSo: string;        // Biển số (69H-020.94...)
  batDau: string;        // Bắt đầu (06/10/2026 07:06:56)
  ketThuc: string;       // Kết thúc (06/10/2026 07:39:53)
  kmCoKhach: number;     // KM có khách (19.99)
  kmRong: number;        // KM rỗng (16.07)
  tongKm: number;        // Tổng KM (36.06)
  thanhTien: number;     // Thành tiền đồng hồ (248500)
  diemDau?: string | null;  // Điểm đầu
  diemCuoi?: string | null; // Điểm cuối
  // 2 CỘT LẤY TỪ THAM CHIẾU CUỐC KHÁCH
  thoiGianCho?: number;     // Thời gian chờ (p)
  thucThu?: number;         // Số tiền thực thu TX nhập (Tham khảo)
  daKhop?: boolean;         // Đã khớp tham chiếu từ số liệu cuốc khách chưa
  chenhLech?: number;       // Chênh lệch (thucThu - thanhTien)
  ckBatDau?: string | null; // Thời gian bắt đầu từ Số liệu cuốc khách
  ckKetThuc?: string | null;// Thời gian kết thúc từ Số liệu cuốc khách
  // CÁC CỘT HỢP ĐỒNG / TOUR ĐỐI CHIẾU, TRUY THU & DOANH THU THỰC TẾ
  maHopDong?: string | null;     // ID / Mã hợp đồng (2a621f83-31b772ed)
  giaHopDong?: number | null;    // Phải thu theo hợp đồng (Giá HĐ gốc)
  kmQuyDinh?: number | null;     // Số km quy định của HĐ
  gioChoQuyDinh?: number | null; // Số giờ chờ quy định của HĐ
  soCho?: string | null;         // Số chỗ xe quy định trên HĐ (5 chỗ, 7 chỗ)
  kmVuot?: number | null;        // Kilomet vượt quy định
  donGiaKm?: number | null;      // Đơn giá vượt: Mặc định (5c = 8500, 7c = 10500); Phú Quốc (5c = 10500, 7c = 12500)
  tienTruyThuKm?: number | null; // Tiền truy thu km vượt
  phutChoVuot?: number | null;   // Số phút chờ vượt quy định
  tienTruyThuGioCho?: number | null; // Tiền truy thu giờ chờ vượt
  tienTruyThuChenhLech?: number | null; // Tiền truy thu chênh lệch khi thực thu lái xe nhập > tính toán
  tongTruyThu?: number | null;   // Tổng tiền truy thu = km + giờ chờ + chênh lệch
  doanhThuThucTe?: number | null;// Doanh thu thực tế: Giá HĐ + Truy thu (hoặc Thành tiền ĐH nếu ko có HĐ)
  isHuyKhongDu20Km?: boolean | null; // Hủy do không đủ 20km (KM thực tế < 20km)
  isHuyTrungXanhSm?: boolean | null; // Huỷ do trùng cuốc xanh SM
  isHuyTrungVnpay?: boolean | null;  // Huỷ do trùng cuốc VNPAY
  isManualHopDong?: boolean;     // Người dùng tự gán thủ công ID hợp đồng
  loaiCuoc?: string | null;      // Loại cuốc: Cuốc hợp đồng, Cuốc lẻ, Cuốc app khách hàng, Cuốc app Xanh SM, Cuốc app VNPAY
  maCuoc?: string | null;        // Mã cuốc (có thể là mã hợp đồng, xanh sm, app khách hàng, vnpay)
  // Thao tác Trừ cuốc xe đó ra (loại trừ cuốc, không tính doanh thu)
  isTruCuoc?: boolean | null;    // Đã chọn trừ cuốc xe đó ra
  lyDoTruCuoc?: string | null;   // Lý do trừ cuốc xe
  thoiGianTruCuoc?: string | null; // Thời gian trừ cuốc
  // Đối chiếu tham chiếu Xanh SM & Cuốc App & VNPAY
  idXanhSm?: number | null;      // ID cuốc xe Xanh SM khớp
  orderIdXanhSm?: string | null; // Order ID Xanh SM khớp
  idCuocApp?: number | null;      // ID cuốc xe App Khách Hàng khớp
  maCuocApp?: string | null;      // Mã cuốc App Khách Hàng khớp
  idCuocVnpay?: number | null;    // ID cuốc xe VNPAY khớp
  maCuocVnpay?: string | null;    // Mã cuốc VNPAY khớp
  nguoiTruCuoc?: string | null;  // Người thao tác trừ cuốc
  // THÔNG TIN LÁI XE ĐỐI CHIẾU TỪ DANH SÁCH LÊN CA
  maTaiXe?: string | null;       // Mã nhân viên / lái xe (CM0322, CM0041...)
  hoTenTaiXe?: string | null;    // Họ tên lái xe (CHUNG THANH TUẤN...)
  laiXeDisplay?: string | null;  // Họ tên - Mã NV hoặc "Xuống ca", "Không tìm được"
  baiXe?: string | null;         // Bãi xe hoạt động
  trangThaiCa?: 'LEN_CA' | 'XUONG_CA' | 'KHONG_TIM_THAY' | string | null; // Trạng thái ca xe lúc chạy cuốc
  isManualDriver?: boolean | null; // Đã đổi/chỉnh sửa lái xe thủ công
  ghiChuLaiXe?: string | null;    // Ghi chú lý do thay đổi lái xe
  lanChot?: number;
  thoiGianChot?: string;
  ngayTao?: string;
  nguoiTao?: string;
  // Chuyển ca / Quá 5h sáng
  caDoiSoat?: string | null;
  isQua5h?: boolean | null;
  ngayGoc?: string | null;
  thoiGianChuyenQua5h?: string | null;
  // THÔNG TIN CƠ BẢN CỦA HỢP ĐỒNG ĐÃ GÁN (KHI HOVER / TOOLTIP)
  hdThoiGianBatDau?: string | null;
  hdThoiGianKetThuc?: string | null;
  hdKmQuyDinh?: number | null;
  hdGioChoQuyDinh?: number | null;
  hdChieuDi?: string | null;
  hdLoaiHopDong?: string | null;
  hdGiaHopDong?: number | null;
  hdDiemDon?: string | null;
  hdDiemTra?: string | null;
  hdSoCho?: string | null;
  hdKhachDoiTuong?: string | null;
  // Các trường tương thích ngược
  bienKiemSoat?: string | null;
  soTai?: string | null;
  thoiGianTao?: string;
  doanhThu?: number;
}

export interface LichSuChotRecord {
  id: number;
  ngayChot: string;
  lanChot: number;
  thoiGianChot: string;
  nguoiChot: string;
  tongCuoc: number;
  tongThucThu: number;
  tongThanhTien: number;
  tongKmCoKhach?: number;
  tongKmVanDoanh?: number;
  tongThoiGianCho?: number;
  isLatest: boolean;
  ghiChu?: string;
}

export interface CuocXeHopDongTourRecord {
  id: string | number;
  maHopDong: string;              // Cột A: ID (2a621f83-31b772ed)
  ngay?: string | null;           // Cột B: Ngày (06/10/2026)
  gio?: string | null;            // Cột C: Giờ (15:52:00)
  thoiGianBatDau?: string | null; // Ghép Ngày + Giờ
  thoiGianKetThuc?: string | null;
  soTai: string;                  // Cột D: Số Tài (CM8084)
  bienKiemSoat?: string | null;   // Biển số xe
  diemDon?: string | null;        // Cột E: Điểm Đón (Bệnh viện sản nhi)
  diemTra?: string | null;        // Cột F: Điểm Trả (Xã khánh an)
  kmQuyDinh?: number | null;      // Cột G: Số km quy định (20)
  gioChoQuyDinh?: number | null;  // Cột H: Số giờ chờ quy định (1)
  giaHopDong: number;             // Cột I: Giá hợp đồng (Sau giảm 15% nếu có tag Khách BV - Bến Tàu)
  giaHopDongGoc?: number | null;  // Giá hợp đồng gốc trước giảm
  isGiam15?: boolean | null;      // Có tag ở cột Khách BV - Bến Tàu (được giảm 15%)
  tienGiam15?: number | null;     // Số tiền được giảm 15% (hoặc tiền khuyến mãi thực tế áp dụng)
  tienKhuyenMai?: number | null;  // Tiền khuyến mãi tùy chỉnh (nếu = 0 là chỉnh về 0 do gian lận)
  isGianLan?: boolean | null;     // Đánh dấu phát hiện gian lận
  lyDoHuyKhuyenMai?: string | null; // Lý do hủy/điều chỉnh KM
  nguoiSuaKhuyenMai?: string | null; // Người sửa KM
  thoiGianSuaKhuyenMai?: string | null; // Thời gian sửa KM
  soCho?: string | null;          // Cột J: Số chỗ (5 chỗ)
  chieuDi?: string | null;        // Cột K: Số chiều (1 chiều)
  khachDoiTuong?: string | null;  // Cột L: Khách Bệnh viện-Bến tàu
  logXuLy?: string | null;        // Cột M: LOG
  nguoiPhatDiem?: string | null;  // Cột N: Người phát điểm (Lái xe)
  loaiHopDong?: string | null;    // Cột O: Loại hợp đồng(3) (Hợp đồng thường)
  loaiXuLy?: string | null;       // Cột P: Loại (Tạo mới)
  ghiChu?: string | null;         // Cột Q: Ghi chú
  ghiChuSuaHopDong?: string | null; // Ghi chú khi user chỉnh sửa thông tin hợp đồng
  maNhanVien?: string | null;
  hoTen?: string | null;
  khuVuc?: string | null;
  ngayTao?: string;
  nguoiTao?: string;
  daDoDuoc?: boolean | null;      // Đã dò được (khớp với cuốc xe đồng hồ)
  trangThaiDo?: string | null;    // Trạng thái dò: 'Đã dò được' | 'Chưa dò được' | 'Đã hủy' | 'Đã chuyển đi' | 'Hủy do không đủ 20km' | 'Huỷ do trùng cuốc xanh SM' | 'Huỷ do trùng cuốc VNPAY'
  isHuyKhongDu20Km?: boolean | null; // Hủy do không đủ 20km (KM thực tế < 20km)
  isHuyTrungXanhSm?: boolean | null; // Huỷ do trùng cuốc xanh SM
  isHuyTrungVnpay?: boolean | null;  // Huỷ do trùng cuốc VNPAY
  isHuy?: boolean | null;         // Đã đánh dấu hủy
  lyDoHuy?: string | null;        // Lý do hủy
  cuocDongHoId?: number | null;  // ID của cuốc xe đồng hồ khớp
  // Dữ liệu đối chiếu từ cuốc xe đồng hồ
  kmThucTe?: number | null;       // KM thực tế tham chiếu đã làm tròn (ví dụ 24.12 -> 24, 24.52 -> 25)
  kmThucTeGoc?: number | null;    // KM thực tế gốc trước làm tròn
  thoiGianChoThucTe?: number | null; // Thời gian chờ thực tế (phút)
  kmVuot?: number | null;         // KM vượt quy định hợp đồng
  tienTruyThuKm?: number | null;  // Tiền truy thu KM (5c: 8.5k, 7c: 10.5k)
  phutChoVuot?: number | null;    // Phút chờ vượt quy định
  tienTruyThuGioCho?: number | null; // Tiền truy thu giờ chờ
  truyThuChuaDuKm?: number | null;   // Truy thu HĐ đi chưa đủ Km đăng ký (giaHopDongGoc - thanhTienDongHo)
  tienTruyThuChenhLech?: number | null; // Tiền truy thu chênh lệch khi thực thu lái xe nhập > tính toán
  truyThuThucThu?: number | null;       // Alias cho tiền truy thu chênh lệch thực thu
  truKhuyenMai?: number | null;         // Trừ tiền khuyến mãi
  truHopDongTour?: number | null; // Số tiền đồng hồ - Số tiền đăng ký ban đầu phải giảm trừ
  tongTruyThu?: number | null;    // Tổng tiền truy thu = KM + Giờ chờ + Chênh lệch
  doanhThuThucTe?: number | null; // Doanh thu thực tế
  doanhThuHopDong?: number | null; // Doanh thu tính theo hợp đồng (Hủy hoặc tính theo Xanh SM / VNPAY trả về 0)
  idXanhSm?: number | null;       // ID cuốc xe Xanh SM khớp với cuốc đồng hồ
  orderIdXanhSm?: string | null;  // Order ID Xanh SM khớp
  idCuocVnpay?: number | null;    // ID cuốc xe VNPAY khớp với cuốc đồng hồ
  maCuocVnpay?: string | null;    // Mã cuốc VNPAY khớp
  loaiCuocDongHo?: string | null; // Phân loại cuốc xe đồng hồ khớp
  loaiCuoc?: string | null;
  thanhTienDongHo?: number | null;// Thành tiền hiển thị trên đồng hồ gốc
  thucThu?: number | null;        // Thực thu (lái xe nhập tham khảo)
  diemDonThucTe?: string | null;  // Điểm đón thực tế (ưu tiên từ số liệu cuốc khách)
  diemTraThucTe?: string | null;  // Điểm trả thực tế (ưu tiên từ số liệu cuốc khách)
  diemDonDongHo?: string | null;  // Điểm đầu lấy trực tiếp từ Đồng Hồ (Thô)
  diemTraDongHo?: string | null;  // Điểm cuối lấy trực tiếp từ Đồng Hồ (Thô)
  thoiGianBatDauThucTe?: string | null; // Thời gian bắt đầu thực tế từ cuốc xe đồng hồ
  thoiGianKetThucThucTe?: string | null; // Thời gian kết thúc thực tế từ cuốc xe đồng hồ
  ckBatDau?: string | null;       // Giờ bắt đầu từ số liệu cuốc khách
  ckKetThuc?: string | null;      // Giờ kết thúc từ số liệu cuốc khách
  trangThaiNhap?: string | null;  // Trạng thái nhập: 'Có nhập' | 'Không nhập' | '—'
  // Chuyển ca / Qua 5h sáng
  caDoiSoat?: string | null;      // Ca đối soát (YYYY-MM-DD)
  isQua5h?: boolean | null;       // Đánh dấu là hợp đồng qua 5h sáng (chuyển sang ca tiếp theo)
  ngayGoc?: string | null;        // Ca đối soát gốc ban đầu
  thoiGianChuyenQua5h?: string | null; // Thời gian thực hiện chuyển ca
  // Tương thích ngược cũ
  ngay_di_hop_dong?: string | null;
  so_cho?: string | null;
  chieu_di?: string | null;
  nguoi_phatdiem?: string | null;
  loai_hopdong?: string | null;
  ho_ten_msnv?: string | null;
  khu_vuc?: string | null;
  gia_hop_dong?: number | null;
}

export interface CuocXeAppRecord {
  id?: number | string;
  ID?: string | number;
  orderId?: string | null;
  maCuocApp?: string | null;
  thoiGianLenXe?: string | null;
  thoiGianXuongXe?: string | null;
  thoiGianDatXe?: string | null;
  bienKiemSoat?: string | null;
  soTai?: string | null;
  dienThoaiTaiXe?: string | null;
  dienThoaiKh?: string | null;
  hoTenKh?: string | null;
  tenKhachHang?: string | null;
  sdtKhachHang?: string | null;
  diaDiem?: string | null;
  diaDiemDon?: string | null;
  diaDiemTra?: string | null;
  kmApp?: number | null;
  giaApp?: number | null;
  tienKhuyenMai?: number | null; // Tiền khuyến mãi app khách hàng
  trangThai?: string | null;
  loaiDichVu?: string | null;
  doiTac?: string | null;
  khuVuc?: string | null;
  caDoiSoat?: string | null;
  isQua5h?: boolean | null;
  ngayGoc?: string | null;
  thoiGianChuyenQua5h?: string | null;
  // Đối chiếu với Cuốc xe đồng hồ (Thô)
  cuocDongHoId?: number | null;
  kmThucTe?: number | null;
  giaDongHo?: number | null;
  chenhLechKm?: number | null;
  chenhLechChoPhep?: string | null;
  isVuotNguongKm?: boolean | null;
  doanhThuThucTe?: number | null;
  isManualMatch?: boolean | null;
  isHuy?: boolean | null;         // Đã đánh dấu hủy
  lyDoHuy?: string | null;        // Lý do hủy
  isTinhTheoHopDong?: boolean | null; // Hủy do có đăng ký hợp đồng hợp lệ trùng cuốc ĐH
  trangThaiDo?: string | null;
  maHopDong?: string | null;
  trangThaiThu?: 'THU_APP' | 'THU_DONG_HO' | string | null;
  giamTruSoVoiDongHo?: number | null; // Số tiền giảm trừ so với đồng hồ khi thu theo App
  truyThuSoVoiDongHo?: number | null; // Số tiền truy thu thêm so với đồng hồ khi thu theo App
  thoiDiemDatXe?: string | null;
  cuocXeTu?: string | null;
  loaiChecker?: 'Checker' | 'Không Checker' | string | null;
  loaiHinhChecker?: string | null;
  nghiGianLan?: {
    id: number;
    level: 'HIGH' | 'MEDIUM';
    reasons: string[];
    shortBadges: string[];
    durationSec: number | null;
    durationMin: number | null;
    avgSpeedKmh: number | null;
    repeatPhoneDay: number;
    repeatPhone7d: number;
    repeatPhoneDiscount7d: number;
    isSelfPhone: boolean;
    dhTimeDiffMin: number | null;
    windowDhKm: number | null;
  } | null;
}

export interface CuocXeVnpayRecord {
  id?: number;
  idDoiTac?: string | null;           // ID ĐỐI TÁC
  idCongTy?: string | null;           // ID CÔNG TY
  idHeThong?: string | null;          // ID HỆ THỐNG (Order ID)
  maGiaoDich?: string | null;         // Mã giao dịch
  thoiGianPhatSinh?: string | null;   // Thời điểm phát sinh cuốc đi
  thoiGianGiaoDich?: string | null;   // Thời gian giao dịch (tương thích)
  dienThoaiKh?: string | null;        // SĐT khách hàng
  tenKhachHang?: string | null;       // Tên khách hàng
  kmVnpay?: number | null;            // Quãng đường (km)
  tienCuoc?: number | null;           // Tiền cước (VNPAY)
  hinhThucThanhToan?: string | null;  // Hình thức Thanh toán
  trangThaiThanhToan?: string | null; // Trạng thái thanh toán
  dienThoaiLaiXe?: string | null;     // Điện thoại Lái xe
  maLaiXe?: string | null;            // Mã Lái xe
  soTai?: string | null;              // Số tài (CM8005)
  bienKiemSoat?: string | null;       // Biển số xe
  trangThaiChuyenDi?: string | null;  // Trạng thái chuyến đi
  diemDon?: string | null;            // Điểm đón
  diemTra?: string | null;            // Điểm trả
  dichVu?: string | null;             // Dịch vụ
  khuVuc?: string | null;             // Khu vực
  caDoiSoat?: string | null;          // Ca đối soát
  isQua5h?: boolean | null;
  ngayGoc?: string | null;
  thoiGianChuyenQua5h?: string | null;
  // Đối chiếu với Cuốc xe đồng hồ (Thô)
  cuocDongHoId?: number | null;
  kmThucTe?: number | null;
  giaDongHo?: number | null;
  chenhLechKm?: number | null;
  chenhLechChoPhep?: string | null;
  isVuotNguongKm?: boolean | null;
  doanhThuThucTe?: number | null;
  isManualMatch?: boolean | null;
  isHuy?: boolean | null;         // Đã đánh dấu hủy
  lyDoHuy?: string | null;        // Lý do hủy
  isTinhTheoHopDong?: boolean | null; // Hủy do có đăng ký hợp đồng hợp lệ trùng cuốc ĐH
  trangThaiDo?: string | null;
  maHopDong?: string | null;
  trangThaiThu?: 'THU_APP' | 'THU_DONG_HO' | string | null;
  giamTruSoVoiDongHo?: number | null; // Số tiền giảm trừ so với đồng hồ khi thu theo VNPAY
  truyThuSoVoiDongHo?: number | null; // Số tiền truy thu thêm so với đồng hồ khi thu theo VNPAY
  // Số tiền về ví được áp dụng (= Tiền Cước VNPAY nếu đã dò và gán được id)
  tienVeViVnpayApDung?: number | null;
  // Các trường tương thích cũ
  maDuLieuDoanhThu?: string;
  thoiGianTao?: string;
  maNhanVien?: string | null;
  hoTen?: string | null;
  congTy?: string | null;
  baiXe?: string | null;
  veViVnpay?: number;
  truVnpay?: number;
  truyThuVnpay?: number;
  traTruocTraSau?: number;
  soCuoc?: number;
  doanhThu?: number;
  loaiChecker?: 'Checker' | 'Không Checker' | string | null;
  loaiHinhChecker?: string | null;
  nghiGianLan?: {
    id: number;
    level: 'HIGH' | 'MEDIUM';
    reasons: string[];
    shortBadges: string[];
    durationSec: number | null;
    durationMin: number | null;
    avgSpeedKmh: number | null;
    repeatPhoneDay: number;
    repeatPhone7d: number;
    repeatPhoneDiscount7d: number;
    isSelfPhone: boolean;
    dhTimeDiffMin: number | null;
    windowDhKm: number | null;
  } | null;
}

export interface CuocXeXanhSmRecord {
  id?: number | string;
  // 11 CỘT CHÍNH YÊU CẦU THEO FILE ORDERS CỦA APP XANH SM
  orderTime?: string | null;           // 1. Order Time
  completedTime?: string | null;       // Thời gian hoàn thành cuốc trên App Xanh SM (Completed Time)
  driverPhoneNumber?: string | null;   // 2. Driver Phone Number
  driverVehiclePlate?: string | null;  // 3. Driver Vehicle Plate
  pickUpAddress?: string | null;       // 4. Pick Up Address
  dropOffAddress?: string | null;      // 5. Drop Off Address
  distance?: number | null;            // 6. Distance
  paymentMethod?: string | null;       // 7. Payment Method
  discount?: number | null;            // 8. Discount
  tipAmount?: number | null;           // 9. Tip Amount
  totalFeeDisplay?: number | null;     // 10. Total Fee Display
  totalPayDisplay?: number | null;     // 11. Total Pay Display
  // Các cột thông tin bổ sung từ App Xanh SM
  orderId?: string | null;
  status?: string | null;
  customerPhoneNumber?: string | null;
  serviceName?: string | null;
  caDoiSoat?: string | null;
  isQua5h?: boolean | null;
  ngayGoc?: string | null;
  thoiGianChuyenQua5h?: string | null;
  khuVuc?: string | null;
  khuVucGoc?: string | null;
  isKhuVucKhac?: boolean | null;
  // Thông tin đối chiếu với Cuốc xe đồng hồ (Thô)
  cuocDongHoId?: number | null;        // ID của cuốc xe đồng hồ khớp
  kmThucTe?: number | null;            // Km thực tế (kmCoKhach trên đồng hồ)
  giaDongHo?: number | null;           // Giá đồng hồ (thanhTien trên đồng hồ)
  chenhLechKm?: number | null;         // Chênh lệch thực tế (|kmThucTe - distance|)
  chenhLechChoPhep?: string | null;    // Chênh lệch cho phép (0.5 km, 1 km, hoặc 7%)
  isVuotNguongKm?: boolean | null;     // Cờ đánh dấu có vượt mức chênh lệch cho phép không
  tyLeKhopLoTrinh?: number | null;     // Tỷ lệ % trùng khớp giữa lộ trình App và GPS Skysoft
  doanhThuThucTe?: number | null;      // Doanh thu thực tế: Thu theo App (Total Pay Display) nếu chênh lệch <= cho phép, Thu theo Đồng hồ nếu vượt cho phép
  giamTruSoVoiDongHo?: number | null;  // Số tiền giảm trừ so với đồng hồ khi thu theo App
  truyThuSoVoiDongHo?: number | null;  // Số tiền truy thu thêm so với đồng hồ khi thu theo App
  isManualMatch?: boolean | null;      // Đánh dấu người dùng tự gán cuốc đồng hồ thủ công
  isHuy?: boolean | null;              // Đã đánh dấu hủy
  lyDoHuy?: string | null;             // Lý do hủy
  // Số tiền áp dụng đối với những dòng đã dò và gán được id
  tienKMApDung?: number | null;        // Số tiền khuyến mãi được áp dụng (= Discount nếu đã dò/gán ID)
  tienTipApDung?: number | null;       // Số tiền tip được áp dụng (= Tip Amount nếu đã dò/gán ID)
  tienVeViGsmApDung?: number | null;   // Số tiền về ví GSM được áp dụng (= Total Pay Display nếu đã dò/gán ID và Payment Method <> 'cash', hoặc giá trị user chỉnh sửa)
  customVeViGsmApDung?: number | null; // Giá trị Về ví GSM áp dụng do user chỉnh sửa thủ công (null = mặc định theo hệ thống)
  ghiChuVeViGsm?: string | null;       // Ghi chú bắt buộc khi user chỉnh sửa tiền về ví GSM áp dụng
  // Các trường tương thích ngược với hệ thống
  maDuLieuDoanhThu?: string;
  maCuocGsm?: string;
  thoiGianTao?: string;
  thoiGianCuoc?: string;
  bienKiemSoat?: string | null;
  soTai?: string | null;
  maNhanVien?: string | null;
  hoTen?: string | null;
  laiXeDisplay?: string | null;
  congTy?: string | null;
  baiXe?: string | null;
  soCuocGsm?: number;
  giaGsm?: number;
  veViGsm?: number;
  truyThuGsm?: number;
  truChenhLechGsm?: number;
  truKmGsm?: number;
  doanhThu?: number;
  kmGsm?: number;
  loaiChecker?: 'Checker' | 'Không Checker' | string | null;
  loaiHinhChecker?: string | null;
  nghiGianLan?: {
    id: number;
    level: 'HIGH' | 'MEDIUM';
    reasons: string[];
    shortBadges: string[];
    durationSec: number | null;
    durationMin: number | null;
    avgSpeedKmh: number | null;
    repeatPhoneDay: number;
    repeatPhone7d: number;
    repeatPhoneDiscount7d: number;
    isSelfPhone: boolean;
    dhTimeDiffMin: number | null;
    windowDhKm: number | null;
  } | null;
}

export interface TongHopDoanhThuRecord {
  id?: string | number;
  // 0. Trạng thái GPS (chỉ để xem, không lưu vào database chốt doanh thu)
  trangThaiGps?: string | null;
  // 1. Ngày checker
  ngayChecker?: string;
  // 2. Bks
  bienSo: string;
  // 3. mã nhân viên
  maTaiXe?: string | null;
  // 4. tên công ty
  tenCongTy?: string;
  // 5. Họ tên - mã nhân viên
  hoTenMaNhanVien?: string;
  hoTenTaiXe?: string | null;
  laiXeDisplay?: string;
  // 6. doanh thu thực tế
  doanhThuThucTe: number;
  // 7. tổng số cuốc
  tongCuocXe: number;
  soCuocHopLe?: number;
  soCuocBiTru?: number;
  // 8. tổng kilomet vận doanh (bc đồng hồ thô)
  tongKmVanDoanh: number;
  // 9. kilomet có khách (bc đồng hồ thô)
  kmCoKhach: number;
  // 10. tổng khoản trừ (mục 20+21+22+27+30+35+39)
  tongKhoanTru: number;
  // 11. tổng khoản truy thu (mục 23+24+25+31+32+33+38)
  tongKhoanTruyThu: number;
  // 12. ghi chú
  ghiChu?: string;
  ghiChuThuCong?: string;
  ghiChuTuDong?: string;
  // 13. kilomet rỗng (tổng kilomet - kilomet có khách)
  kmRong: number;
  // 14. tổng tiền thực thu (doanh thu thực tế - mục 26 - mục 28 - mục 29 - mục 37 - mục 40)
  tongTienThucThu: number;
  // 15. số hiệu xe
  soHieu: string;
  // 16. số cuốc hủy (tạm để trống)
  soCuocHuy?: number;
  // 17. tổng số cuốc hợp đồng hoàn thành trong ngày
  soCuocHopDong: number;
  // 18. tổng số cuốc gsm hoàn thành trong ngày
  soCuocGsm: number;
  // 19. loại hình hợp tác (lấy theo danh sách lên xuống ca)
  loaiHinhHopTac?: string;
  // 20. trừ chênh lệch hợp đồng/tour (số tiền chênh lệch giữa đồng hồ và tiền đăng ký hợp đồng ban đầu + số tiền khuyến mãi bệnh viện bến tàu)
  truChenhLechHopDong: number;
  // 21. trừ cụp cò (số tiền trừ cụp cò/test xe/lỗi thiết bị/công vụ trong bc đồng hồ thô)
  truCupCo: number;
  // 22. trừ app khách hàng (số tiền chênh lệch giữa app khách hàng và đồng hồ khi thu theo giá app và giá app < giá đồng hồ)
  truAppKhachHang: number;
  // 23. truy thu kilomet hợp đồng (tổng tiền truy thu kilomet hợp đồng)
  truyThuKmHopDong: number;
  // 24. truy thu app app xanh sm (số tiền chênh lệch giữa app xanh sm và đồng hồ khi thu theo giá app và giá app > giá đồng hồ)
  truyThuAppXanhSm: number;
  // 25. truy thu app app khách hàng (số tiền chênh lệch giữa app khách hàng và đồng hồ khi thu theo giá app và giá app > giá đồng hồ)
  truyThuAppKhachHang: number;
  // 26. Tiền về ví app xanh sm áp dụng + Tip gsm áp dụng
  tienVeViTipGsmApDung: number;
  tienVeViTipGsmGoc?: number;
  customVeViTipGsmApDung?: number | null;
  // 27. Trừ cuốc xe quá 5h (trong bc đồng hồ thô)
  truCuocQua5h: number;
  // 28. Trừ khuyến mãi gsm áp dụng
  truKhuyenMaiGsm: number;
  // 29. Trừ khuyến mãi app khách hàng (tạm để trống)
  truKhuyenMaiAppKhach: number;
  // 30. Trừ khác (tạm để trống)
  truKhac: number;
  // 31. truy thu thực thu (số tiền truy thu các hợp đồng mà trạng thái là có nhập nếu cao hơn giá hợp đồng app tự tính được + số tiền thu chênh lệch khi đăng ký hợp đồng hợp lệ nhưng chạy không đủ kilomet vẫn phải tính theo hợp đồng)
  truyThuThucThu: number;
  // 32. truy thu giờ chờ (số tiền truy thu vượt giờ chờ trong hợp đồng)
  truyThuGioCho: number;
  // 33. truy thu khác (tạm để trống)
  truyThuKhac: number;
  // 34. bãi xe (tạm để trống)
  baiXe?: string;
  // 35. trừ app xanh sm (số tiền chênh lệch giữa app xanh sm và đồng hồ khi thu theo giá app và giá app < giá đồng hồ)
  truAppXanhSm: number;
  // 36. hình thức kinh doanh (lấy theo danh sách lên xuống ca)
  hinhThucKinhDoanh?: string;
  // 37. trừ trả trước - trả sau (tạm để trống)
  truTraTruocTraSau: number;
  // 38. truy thu app app vnpay (số tiền chênh lệch giữa app vnpay và đồng hồ khi thu theo giá app và giá app > giá đồng hồ)
  truyThuAppVnpay: number;
  // 39. trừ app app vnpay (số tiền chênh lệch giữa app vnpay và đồng hồ khi thu theo giá app và giá app < giá đồng hồ)
  truAppVnpay: number;
  // 40. về ví vnpay (số tiền về ví vnpay được áp dụng)
  veViVnpay: number;
  // 41. số cuốc app khách hàng (tổng cuốc app khách hàng hoàn thành trong ca)
  soCuocAppKhach: number;
  // 42. hình thức lương ngày/tháng (lấy theo danh sách lên xuống ca)
  hinhThucLuong?: string;
  // 43. Số chỗ
  soCho?: number | string;
  // 44. loại hình checker (tạm để trống)
  loaiHinhChecker?: string;
  // 45. trạng thái lên/xuống ca
  trangThaiCa?: string;
  // 46. tổng số tiền trên đồng hồ thô
  tongTienDongHoTho: number;
  // 47. lý do xuống ca (nếu có)
  lyDoXuongCa?: string;
  // 48. ngày nhập
  ngayNhap?: string;
  // 49. Hỗ trợ tai nạn (tạm để trống)
  hoTroTaiNan: number;
  // 50. Kinh doanh tiếp thị (tạm để trống)
  kdTiepThi: number;
  // 51. rửa xe (tạm để trống)
  ruaXe: number;
  // 52. Tiền xăng (tạm để trống)
  tienXang: number;

  khuVuc?: string | null;
}

export interface CheckerSummaryStats {
  soCaPhaiThuAm?: number;
  tongCuoc: number;
  tongDoanhThu: number;
  tongVeVi: number;
  tongTruTien: number;
  tongKmCoKhach?: number;
  tongKmVanDoanh?: number;
  tongKmRong?: number;
  tongKmApp?: number;
  tongCuocHuy?: number;
  tongCuocApp?: number;
  tongCuocGsm?: number;
  tyLeCoKhachTb?: number;
  isReconciled?: boolean;
  soCuocGiaApp?: number;
  soCuocGiaHopDong?: number;
  soCuocVuotNguong?: number;
  soCuocDongHoThuan?: number;
  tongGiaTho?: number;
  tongThucThu?: number;
  tongChenhLech?: number;
  tongThoiGianCho?: number;
  nguongChoPhep?: number;
  tongCa?: number;
  tongLenCa?: number;
  tongXuongCa?: number;
  tongXe?: number;
  tongTaiXe?: number;
  tongXeCongTy?: number;
  tongXeThuongQuyen?: number;
  // CÁC CHỈ SỐ DOANH THU THỰC TẾ & HỢP ĐỒNG
  tongDoanhThuThucTe?: number;
  tongPhaiThuHopDong?: number;
  tongThanhTienDongHo?: number;
  soCuocHopDong?: number;
  tongTienTruyThuKm?: number;
  tongTruyThuKm?: number;
  tongTienTruyThuGioCho?: number;
  tongTruyThu?: number;
  // CÁC CHỈ SỐ HỢP ĐỒNG ĐÃ DÒ / CHƯA DÒ
  soHopDongDaDo?: number;
  soHopDongChuaDo?: number;
  soHopDongQua5h?: number; // Số HĐ nhận từ ca trước do qua 5h
  soHopDongDaChuyenDi?: number; // Số HĐ của ca này đã chuyển sang ca sau do qua 5h
  soHopDongHuyKhongDu20Km?: number; // Số hợp đồng hủy do không đủ 20km
  soHopDongDaHuy?: number; // Số hợp đồng người dùng bấm Hủy
  soHopDongDangKyTre?: number; // Số hợp đồng đăng ký sau thời gian chạy thực tế
  soHopDongChuaDuKm?: number; // Số hợp đồng đi chưa đủ Km đăng ký (Giá HĐ > Thành tiền ĐH)
  soCuocDaHuy?: number; // Số cuốc xe (App/VNPAY/Xanh SM) người dùng bấm Hủy
  tongGiaHopDongDaDo?: number;
  tongGiaHopDongChuaDo?: number;
  // CÁC CHỈ SỐ PHÂN LOẠI CUỐC XE ĐỒNG HỒ
  soCuocLe?: number;
  soCuocAppKhach?: number;
  soCuocAppXanhSm?: number;
  soCuocAppVnpay?: number;
  soCuocBiTru?: number;       // Số cuốc xe đồng hồ đã chọn trừ ra
  tongTienTruCuoc?: number;   // Tổng số tiền của các cuốc đã trừ ra
  soCuocXanhSmQua5h?: number; // Số cuốc Xanh SM nhận từ ca trước do qua 5h
  soCuocXanhSmDaChuyenDi?: number; // Số cuốc Xanh SM của ca này đã chuyển sang ca sau do qua 5h
  soCuocAppQua5h?: number;    // Số cuốc App Khách Hàng nhận từ ca trước
  soCuocAppDaChuyenDi?: number; // Số cuốc App Khách Hàng đã chuyển sang ca sau
  soCuocVnpayQua5h?: number;  // Số cuốc VNPAY nhận từ ca trước
  soCuocVnpayDaChuyenDi?: number; // Số cuốc VNPAY đã chuyển sang ca sau
  soCuocQua5h?: number;       // Số cuốc chung nhận từ ca trước do qua 5h
  soCuocDaChuyenDi?: number;  // Số cuốc chung đã chuyển sang ca sau do qua 5h
  soCuocKhopDongHo?: number;       // Số cuốc Xanh SM đã khớp cuốc đồng hồ
  soCuocChuaDo?: number;           // Số cuốc Xanh SM chưa khớp cuốc đồng hồ
  soCuocNghiGianLan?: number;      // Số cuốc Xanh SM có dấu hiệu nghi vấn gian lận khuyến mãi
  soCuocVuotNguongKm?: number;     // Số cuốc Xanh SM có chênh lệch KM vượt mức cho phép (thu theo ĐH)
  tongTienKhuyenMai?: number;      // Tổng tiền khuyến mãi app khách hàng tài trợ
  soCuocTrongNguongKm?: number;    // Số cuốc Xanh SM có chênh lệch KM trong mức cho phép (thu theo App)
  tongDiscountApDung?: number;     // Tổng tiền khuyến mãi được áp dụng (Xanh SM)
  tongTipApDung?: number;          // Tổng tiền tip được áp dụng (Xanh SM)
  tongVeViGsmApDung?: number;      // Tổng tiền về ví GSM được áp dụng (Xanh SM)
  tongVeViVnpayApDung?: number;    // Tổng tiền về ví VNPAY được áp dụng (VNPAY)
  // CÁC CHỈ SỐ ĐỐI CHIẾU LÁI XE / CA XE
  soCuocLenCa?: number;       // Số cuốc xe có lái xe trong ca
  soCuocXuongCa?: number;     // Số cuốc xe xuống ca
  soCuocKhongTimThay?: number;// Số cuốc xe không tìm được lái xe
  soCuocChecker?: number;     // Số cuốc xe Checker
  soCuocKhongChecker?: number;// Số cuốc xe Không Checker
  soCuocTraTruoc?: number;    // Số giao dịch Trả trước
  soCuocTraSau?: number;      // Số giao dịch Trả sau
  tongTienTraTruoc?: number;  // Tổng tiền Trả trước
  tongTienTraSau?: number;    // Tổng tiền Trả sau
  soCuocHopLeTraTruocTraSau?: number;      // Số giao dịch Trả trước/Trả sau Hợp lệ
  soCuocKhongHopLeTraTruocTraSau?: number; // Số giao dịch Trả trước/Trả sau Không hợp lệ
  tongTienHopLeTraTruocTraSau?: number;    // Tổng tiền giao dịch Hợp lệ
  tongTienKhongHopLeTraTruocTraSau?: number; // Tổng tiền giao dịch Không hợp lệ
  soCuocThuong?: number;                   // Số cuốc thường
  soCuocHanhLy?: number;                   // Số cuốc hành lý
  soCuocHanhKhach?: number;                // Số cuốc hành khách
}

export interface CheckerResponse<T = any> {
  success: boolean;
  tab: CheckerTabType;
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  data: T[];
  stats?: CheckerSummaryStats;
  khuVucs?: string[];
  loaiHopDongs?: string[];
  soChos?: number[];
  loaiHinhHopTacs?: string[];
  hinhThucKinhDoanhs?: string[];
  error?: string;
  isReconciled?: boolean;
  daChot?: boolean;
  thongTinChot?: LichSuChotRecord | null;
}

