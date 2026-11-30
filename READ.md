# AppChecker — Hệ Thống Đối Soát & Quản Lý Ca Xe Nam Thắng Group

> **Tài liệu kỹ thuật & vận hành trung tâm (`READ.md`)** dành cho các kỹ sư phát triển và các phiên làm việc của AI Agent tiếp theo.
> Mọi thay đổi lớn về kiến trúc, cơ sở dữ liệu, công thức tính doanh thu, phân quyền hoặc quy trình triển khai VPS cần được cập nhật đầy đủ và chuẩn xác vào tài liệu này.

---

## 1. Tổng Quan Dự Án & Hạ Tầng Máy Chủ

### 1.1. Phạm vi & Mục tiêu hệ thống
**AppChecker** (`https://checker.namthanggroup.vn/`) là nền tảng WebApp vận hành và đối soát doanh thu trung tâm của **Tập đoàn Nam Thắng (Nam Thắng Group)**, phục vụ:
- Theo dõi nhật ký lên/xuống ca xe thời gian thực và giám sát đồng hồ GPS Skysoft.
- Đối soát chéo dữ liệu cuốc xe từ nhiều nguồn: **Đồng hồ tính tiền (Skysoft / Điều hành Taxi)**, **Hợp đồng / Tour**, **Xanh SM (GSM)**, **App Khách Hàng**, **VNPAY**, và **Thẻ Trả Trước / Trả Sau**.
- Hỗ trợ tạo cuốc xe thủ công, gán/hủy gán cuốc đồng hồ, chuyển cuốc qua 5h sáng, đổi lái xe, phân công đội xe / bãi xe và ghim cố định cột tùy chọn trên các bảng đối soát.
- Tổng hợp báo cáo doanh thu 52 chỉ tiêu (`Tổng Hợp DT`) theo từng ca kinh doanh (`05:00 ngày T` → `05:00 ngày T+1`) và chốt dữ liệu sang kho dữ liệu tập trung `[data-checker]`.
- Xuất và đồng bộ **Phiếu Checker** (`ShiftWorks`, `Contracts`, `Trips`, `Chuyển khoản dư - thiếu`) sang hệ thống tra cứu tài xế & tạo mã VietQR thu tiền ca (`taxinamthang.com` và `[data-checker]`).
- Quản lý công nợ taxi trả sau (kèm trang tra cứu công nợ public theo token), sổ tay Checker, phân quyền theo công ty thành viên / chi nhánh / bãi xe.

### 1.2. Môi trường Production & Mạng Nội Bộ (Tailscale)
- **Domain Production:** `https://checker.namthanggroup.vn/`
- **VPS Public IP:** `103.67.196.240` (Hostname: `TDC-251226318`)
- **VPS Tailscale IP:** `100.97.234.6` (Mạng `appsheetnt@`, cổng SSH `22`, User: `root`).
- **Thư mục mã nguồn:** `/var/www/checker-namthang`
- **Cổng App nội bộ (Node/Next.js):** `3008` (PM2 process `id=11`, tên `checker-namthang`, `cluster_mode`).
- **Nginx Reverse Proxy:** `443 SSL` $\rightarrow$ `http://127.0.0.1:3008` (Config tại `/etc/nginx/sites-available/checker.namthanggroup.vn`).
- **Máy chủ Database (MS SQL Server):** `100.92.125.84:1433` (Kết nối nội bộ qua Tailscale, User: `sa`, Pool kết nối tại `src/lib/db.ts`).

### 1.3. Công nghệ sử dụng (Tech Stack)
- **Framework:** Next.js `16.3.6` (App Router, Route Handlers trong `src/app/api/**`).
- **Frontend:** React `19.3.0`, TypeScript `5.6`, Tailwind CSS `v4` (`@tailwindcss/postcss`), `lucide-react` icons, `leaflet` (bản đồ lộ trình GPS).
- **Design System:** Chuẩn **Nam Thắng Group — Eco-Industrial Mobility** (chi tiết tại [`DESIGN.md`](./DESIGN.md)):
  - Màu chủ đạo: Eco Lime `#8BC34A` (chữ tối `#0F1F0E`), Deep Forest `#2E7D32`, EV Cyan `#0288D1`.
  - Font chữ: `Plus Jakarta Sans` (UI) & `JetBrains Mono` (`font-mono tabular-nums` cho biển số, số hiệu xe, mã NV, tiền tệ, thời gian).
- **Database Driver:** Microsoft SQL Server (`mssql` v12 / `tedious` v20), kết nối qua connection pool singleton tại `src/lib/db.ts` (`useUTC: false` để giữ nguyên giờ địa phương VN `GMT+7`).
- **Xử lý Excel:** `xlsx` và `xlsx-js-style` (nhập/xuất báo cáo định dạng nhiều sheet).

---

## 2. Kiến Trúc Cơ Sở Dữ Liệu (MS SQL Server)

Hệ thống kết nối tới máy chủ SQL Server nội bộ qua mạng Tailscale (`DB_SERVER=100.92.125.84`, port `1433`) và truy vấn liên kết qua **4 Databases**:

### 2.1. `[checker-namthang]` (Database vận hành tạm — Staging cuốn chiếu 5 ngày)
> **Quy tắc cuốn chiếu 5 ngày (`autoPruneOlderThan5Days`):** Các bảng dữ liệu đối soát theo ca trong `[checker-namthang]` chỉ lưu **5 ngày (5 ca) gần nhất** (`caDoiSoat >= Today - 4 days`) cộng với các ca chưa chốt doanh thu và các cuốc **Quá 5h (`isQua5h = 1`)** chuyển sang ca nằm trong cửa sổ hoạt động.

| Bảng | Vai trò nghiệp vụ |
| :--- | :--- |
| `taiKhoan` | Tài khoản người dùng, vai trò (`ADMIN`, `QUAN_LY_CONG_TY`, `NHAN_VIEN_BAI_XE`, `NHAN_VIEN_QUAN_LY_THE`), `congTyId` |
| `congTy` | Danh mục công ty/chi nhánh thành viên, cấu hình `bankId` (VietQR) và `area` |
| `duLieuCuocDongHo` | Dữ liệu cuốc xe đồng hồ (gán hợp đồng, Xanh SM, App KH, VNPAY, trừ cuốc, quá 5h, đổi lái xe, tạo cuốc thủ công) |
| `duLieuHopDongTour` | Danh sách hợp đồng / tour trong ca đối soát (`lyDoHuy`, `isQua5h`, `isChuyenQuaCaKhac`...) |
| `duLieuCuocXanhSm` | Cuốc xe đồng bộ từ cổng đối tác GSM / Xanh SM (`veViGsm`, `tipAmount`, `discount`, `completedTime`, `tienVeViGsmApDung`, `ghiChuVeViGsm`, `lyDoHuy`...) |
| `duLieuCuocApp` | Cuốc xe từ App Khách Hàng Nam Thắng (`lyDoHuy`, `isQua5h`, `isChuyenQuaCaKhac`...) |
| `duLieuCuocVnpay` | Giao dịch/cuốc thanh toán qua VNPAY (`lyDoHuy`, `isQua5h`, `isChuyenQuaCaKhac`...) |
| `duLieuDanhSachLenCa` | Danh sách ca xe import/đồng bộ tại bộ phận Checker |
| `duLieuTraTruocTraSau` | Giao dịch thẻ taxi trả trước / trả sau trong ca (dữ liệu staging 5 ngày gần nhất) |
| `duLieuChuyenKhoanDuThieu`| Dữ liệu Chuyển khoản dư - thiếu của lái xe trong ca (Tab 4 Phiếu Checker) |
| `dieuChinhTongHopDoanhThu`| Các khoản điều chỉnh thủ công Mục 30, 31, 32, 33, ghi chú Mục 12 và đội xe Mục 34 |
| `soLieuCuocKhachChot` | Dữ liệu cuốc khách đã chốt lưu trữ tại staging (tự động dọn nháp, giữ bản `isLatest = 1` trong 5 ngày gần nhất) |
| `lichSuChotDoanhThu` | Nhật ký các lần chốt doanh thu (`ngayDoiSoat`, `lanChot`, `nguoiChot`, `congTyId`, `ghiChu`, `thoiGianChot`) |
| `cauHinhXanhSm`, `cauHinhSkysoft`, `cauHinhDieuHanhTaxi`, `cauHinhGoogleSheet` | Cấu hình tài khoản và kết nối đồng bộ tự động với các hệ thống ngoài (GSM Portal, Skysoft GPS, Điều hành Taxi, Google Sheets) |

### 2.2. `[data-checker]` (Kho dữ liệu chốt vĩnh viễn, Phiếu Checker v2 & Sổ cái Công Nợ Trả Sau)
> **Quy tắc bất biến trên `[data-checker]`:** Tuyệt đối **không bao giờ bị xóa** bởi luồng dọn dẹp dữ liệu tạm; chỉ được cập nhật / ghi đè (`MERGE` / `Overwrite` theo ca) khi bấm **Chốt Doanh Thu**, **Nhập Phiếu Checker (v2)** hoặc thao tác trên sổ cái Công nợ trả sau.

| Bảng | Vai trò nghiệp vụ |
| :--- | :--- |
| `duLieuDoanhThu` | Bảng lưu 52 cột Tổng Hợp Doanh Thu sau khi bấm **Chốt Doanh Thu** (dùng để tính `Doanh thu tổng tháng` từ ngày 01 đến `ngày đối soát - 1`) |
| `tongHopCuocXeDongHo`, `xanhSM`, `hopDong`, `appKhachHang`, `appVNPAY` | Các bảng chi tiết cuốc xe đã chốt sang kho `data-checker` |
| `ShiftWorks`, `Contracts`, `Trips` | 3 bảng lưu trực tiếp khi chạy chức năng **Nhập Phiếu Checker (v2)** |
| `congNoPhieuTraSau` | Sổ cái công nợ phiếu taxi trả sau đã chốt (bảo toàn vĩnh viễn để đối chiếu & xuất công nợ khách hàng/khách sạn; có `SYNONYM` tương thích ngược bên `[checker-namthang]`) |
| `congNoCongTyDoiTac`, `congNoGiaHopDong`, `congNoTheDoiTac` | 3 bảng danh mục gốc của phân hệ Công nợ trả sau (Khai báo công ty đối tác & `shareToken`, bảng giá hợp đồng tuyến cố định 4/7 chỗ/2 chiều, khai báo mã thẻ QR 4 số & dải thẻ giấy `tuSo - denSo`) |

### 2.3. `[qlpt-namthang]` & `[nhansu-namthang]` (Hệ thống dữ liệu Phương tiện & Nhân sự)
- `[qlpt-namthang].[dbo].[phuongTien]`: Tra cứu số tài, biển kiểm soát, số chỗ (`4 chỗ`, `7 chỗ`), trạng thái hoạt động.
- `[qlpt-namthang].[dbo].[nhatKyCaXe]`, `[hopDongPhuongTien]`, `[doiTac]`: Tra cứu lịch sử lên/xuống ca gốc, thông tin hợp tác kinh doanh.
- `[nhansu-namthang].[dbo].[nhanVien]`: Tra cứu họ tên, số điện thoại, chức vụ và mã nhân viên tài xế (`IX_nhanVien_maNhanVien`).

---

## 3. Ma Trận Phân Quyền Đa Công Ty (`companyScope.ts`) & Cách Ly Dữ Liệu

Hệ thống được thiết kế phục vụ đồng thời **6 công ty thành viên** trực thuộc Nam Thắng Group. Dữ liệu giữa các công ty được cách ly hoàn toàn ở cả tầng Client (Giao diện) lẫn tầng Server (SQL Queries).

### 3.1. Danh mục 6 công ty & Tiền tố Số hiệu xe (`COMPANY_SCOPES`)

| ID (`congTyId`) | Mã công ty | Tên đầy đủ công ty | Khu vực / Bãi xe trực thuộc | Tiền tố Số hiệu xe (`soHieu`) |
| :---: | :--- | :--- | :--- | :--- |
| **1** | `CN_NTRG` | CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ | An Giang | `AG` |
| **2** | `NTRG` | CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ | Rạch Giá, Kiên Giang, Hà Tiên | `RG`, `KG`, `TH` |
| **3** | `NTVL` | CÔNG TY CỔ PHẦN NAM THẮNG VĨNH LONG | Vĩnh Long, Cần Thơ | `VL`, `CT` |
| **4** | `NTBL` | CÔNG TY CỔ PHẦN NAM THẮNG BẠC LIÊU | Bạc Liêu, Sóc Trăng, Hậu Giang | `BL`, `ST`, `HG` |
| **5** | `BGCM` | CÔNG TY CỔ PHẦN BẢO GIA CÀ MAU | Cà Mau | `CM` (hoặc số thuần) |
| **6** | `NTPQ` | CÔNG TY CỔ PHẦN NAM THẮNG PHÚ QUỐC | Phú Quốc | `PQ` |

> [!IMPORTANT]
> **Quy tắc phân biệt Công ty Rạch Giá & Chi Nhánh An Giang:**
> - Chi nhánh An Giang (`congTyId = 1`, `CN_NTRG`) có tiền tố xe `AG`.
> - Tránh nhận nhầm chuỗi: Phải kiểm tra Chi nhánh An Giang **trước** Công ty Rạch Giá để không bị trùng từ khóa `"RẠCH GIÁ"` trong tên đầy đủ `"CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ"`.

### 3.2. Cơ chế lọc dữ liệu Server & Client
- **Nhận diện quyền người dùng:** API `/api/auth/me` trả về `userData` kèm `congTyId`, `maCongTy`, `tenCongTy`, và `allowedKhuVucs`.
- **Hàm kiểm tra dòng dữ liệu (`isRowBelongingToCompany`):**
  - Ưu tiên số 1: Kiểm tra tiền tố số hiệu xe (`soHieu`, `soTai`, `soHieuXe`) qua `inferCongTyIdFromSoHieuStrict`.
  - Ưu tiên số 2: Kiểm tra khu vực / bãi xe (`khuVuc`, `baiXe`) qua `inferCongTyIdFromKhuVucText`.
  - Fallback: Kiểm tra `congTyId`, `tenCongTy` hoặc người tạo (`nguoiTao`).
- **Hàm sinh SQL an toàn:**
  - `buildSqlStrictCompanyFilterForDongHo(dhAlias, congTyId, authCongTyParam)`
  - `buildSqlStrictCompanyFilterForHopDong(hdAlias, dhAlias, congTyId, authCongTyParam)`
  - `buildSqlLichSuChotCompanyFilter(alias, congTyId, authCongTyParam, hasCongTyIdCol)`

### 3.3. Bảo vệ an toàn dữ liệu Chốt Doanh Thu theo từng công ty
- Bảng `[checker-namthang].[dbo].[lichSuChotDoanhThu]` có cột `congTyId`. Mọi truy vấn lịch sử chốt, lần chốt gần nhất (`lanChot`) đều gắn chặt với công ty của tài khoản đang đăng nhập.
- Modal **Xác Nhận Chốt Doanh Thu**:
  - Hiển thị rõ tên Công ty và Bãi xe được phân quyền.
  - Số liệu cuốc khách, tổng thời gian chờ, tổng doanh thu thực thu (`Mục 6`) và tổng tiền thực thu (`Mục 14`) hiển thị trên modal chốt chỉ tính cho **riêng công ty của user**.
  - Không bao giờ bị ghi đè hoặc xung đột kể cả khi hai tài khoản thuộc hai công ty khác nhau có cùng họ tên (ví dụ: `ndpthanh_pq` và `ndpthanh_vl`) cùng thao tác chốt ca cùng một ngày.

---

## 4. Quy Chuẩn Khung Giờ Ca Kinh Doanh & Dò Khớp Cuốc Xe

### 4.1. Ranh giới ca kinh doanh nửa mở `[05:00:00 ngày T, 05:00:00 ngày T+1)`
- Mọi ca kinh doanh ngày `YYYY-MM-DD` được định nghĩa chính xác theo khoảng nửa mở:
  $$\text{Ca kinh doanh } T = [05:00:00\text{ ngày } T,\ 05:00:00\text{ ngày } T+1)$$
- **Quy tắc chặn mốc 05:00:00:**
  - Ca cũ kết thúc **đúng `05:00:00` ngày T** thuộc về ca `T-1`, **tuyệt đối không tính vào ca T** (Ví dụ: Ca lên lúc `16/11 17:08:00` xuống ca lúc `17/11 05:00:00` hoàn toàn thuộc ca 16/11, không hiển thị trong ca 17/11).
  - Ca mới kết thúc hoặc bắt đầu lúc **`05:00:00` ngày T+1** sẽ thuộc về ca kế tiếp `T+1` (`thoiGianXuongCa < @endWindow`).
  - Sự kiện bắt đầu đúng `05:00:00` ngày T được tính vào ca T (`thoiGianLenCa >= @startWindow`).

### 4.2. Cơ chế xử lý cuốc xe Quá 5h sáng (`isQua5h = 1`)
- **Định nghĩa cuốc Quá 5h:** Các cuốc xe khách (Hợp đồng, App KH, VNPAY, Xanh SM) phát sinh trong đêm nhưng kết thúc sau `05:00:00` sáng ngày hôm sau (`completedTime >= 05:00:00` hoặc kết thúc ca sau 05h).
- **Trạng thái chuyển ca (`isChuyenQuaCaKhac = true`):**
  - Khi cuốc xe được chuyển sang ca ngày kế tiếp, trên bảng hiển thị badge **`Qua 5h`** hoặc **`Đã chuyển đi`**.
  - **Quy tắc UI:** Ẩn hoàn toàn nút thao tác **"Chưa dò / Gán cuốc"** (màu vàng) đối với các cuốc Quá 5h chuyển đi để tránh nhầm lẫn cho checker.
  - **Bộ lọc API:** Các cuốc Quá 5h chuyển đi tự động được loại trừ khỏi danh sách và số đếm của bộ lọc `Trạng thái: Chưa dò được` (`trangThaiDo=CHUA_DO`).
  - **Xuất Excel:** Ghi rõ trạng thái `'Qua 5h'` thay vì ghi `'Chưa dò được'`.

### 4.3. Quy tắc bắt buộc nhập lý do khi Hủy cuốc xe / Hợp đồng
Áp dụng trên toàn bộ **4 phân hệ nguồn**: **Xanh SM**, **Hợp Đồng / Tour**, **VNPAY**, và **App Khách Hàng**.
- **Backend Validation (`/api/checker/huy-cuoc/route.ts`):** Chặn mọi yêu cầu hủy nếu `lyDoHuy` để trống hoặc chỉ có khoảng trắng; trả về lỗi HTTP 400. Lưu giá trị vào cột `lyDoHuy` của 4 bảng staging.
- **Frontend Modal (`huyCuocModal` trong `ViewChecker.tsx`):**
  - Thay thế hộp thoại confirm đơn giản bằng Modal xác nhận hủy chuyên dụng.
  - Cung cấp các chip chọn nhanh lý do phổ biến: `"Khách hủy chuyến"`, `"Trùng cuốc xe"`, `"Khách đi xe khác"`, `"Sai thông tin cuốc"`, `"Lỗi ứng dụng"`.
  - Ô Textarea nhập chi tiết bắt buộc; nút "Xác nhận hủy" chỉ kích hoạt khi đã có nội dung lý do.
- **Hiển thị trực quan:** Huy hiệu **`Đã hủy`** trên bảng có tooltip (`title="Lý do hủy: ..."`) để nhân viên checker rê chuột xem lại lý do bất cứ lúc nào.

### 4.4. Động cơ tự động dò khớp dữ liệu (`autoMatchAllSources.ts`)
- **Tự động kích hoạt (`autoMatchAllSourcesWithDongHo`):** Ngay khi có dữ liệu đồng hồ thô mới (import file, đồng bộ Google Sheets, bấm nút "Cập nhật"), hệ thống tự động dò khớp chéo giữa Đồng Hồ Thô với Hợp Đồng, Xanh SM, App KH và VNPAY.
- **Bảo toàn gán tay:** Tuyệt đối không ghi đè các cuốc đã được nhân viên gán tay (`isManualMatch = 1`, `isManualHopDong = 1`).
- **Tối ưu theo xe (`vehicleScope`):** Khi người dùng thao tác chuyển ca Quá 5h hoặc hoàn tác trên một xe cụ thể, thuật toán chỉ quét lại duy nhất phương tiện đó, giảm thời gian xử lý xuống dưới **`0.9 giây`**.

---

## 5. Báo Cáo Tổng Hợp Doanh Thu 52 Chỉ Tiêu & Bảng Điều Chỉnh Thủ Công

### 5.1. Danh mục 52 chỉ tiêu và phân nhóm nghiệp vụ
File tính toán trung tâm: `src/lib/tongHopDoanhThuService.ts` (`getTongHopDoanhThuRows`).

- **Nhóm 1: Thông tin định danh & Ca xe (Cột 1 - 5, 43 - 47)**
  - `1. STT`, `2. KHU VỰC`, `3. SỐ HIỆU XE`, `4. BIỂN SỐ XE`, `5. HỌ TÊN - MÃ NV`
  - `43. SỐ CHỖ`, `44. LOẠI HÌNH CHECKER`, `45. TRẠNG THÁI CA`, `46. TỔNG TIỀN ĐH THÔ`, `47. LÝ DO XUỐNG CA`
- **Nhóm 2: Doanh thu & Thu tiền ca (Cột 6 - 14)**
  - `6. DOANH THU THỰC TẾ`, `7. ĐỒNG HỒ CÓ KHÁCH`, `8. HỢP ĐỒNG`, `9. APP KH`, `10. VNPAY`, `11. XANH SM`
  - `12. GHI CHÚ`, `13. NỢ CA TRƯỚC`, `14. TỔNG TIỀN THỰC THU`
- **Nhóm 3: Chi tiết trừ & truy thu theo nguồn (Cột 15 - 42)**
  - Nhóm Hợp Đồng: `15. THỰC THU HĐ`, `16. DOANH THU HĐ`, `17. TRUY THU THỰC THU HĐ`, `18. TRUY THU GIỜ CHỜ HĐ`, `19. TRỪ HĐ`
  - Nhóm App KH: `20. THỰC THU APP KH`, `21. DOANH THU APP KH`, `22. TRỪ APP KH`, `29. TRỪ KM APP KH`, `41. CUỐC APP KH`
  - Nhóm Xanh SM: `23. THỰC THU XANH SM`, `24. DOANH THU XANH SM`, `25. TRUY THU GIỜ CHỜ XANH SM`, `26. VỀ VÍ GSM + TIP`, `27. TRỪ XANH SM`, `28. TRỪ KM GSM`, `35. TRỪ APP XANH SM`
  - Nhóm VNPAY: `38. TRUY THU VNPAY`, `39. TRỪ APP VNPAY`, `40. VỀ VÍ VNPAY`
  - Nhóm Điều chỉnh & Trả trước/sau: `30. TRỪ KHÁC`, `31. TRUY THU THỰC THU`, `32. TRUY THU GIỜ CHỜ`, `33. TRUY THU KHÁC`, `34. ĐỘI XE`, `36. HÌNH THỨC KD`, `37. TRẢ TRƯỚC/SAU`, `42. HÌNH THỨC LƯƠNG`
- **Nhóm 4: Siêu dữ liệu & Hỗ trợ (Cột 48 - 52)**
  - `48. NGÀY NHẬP`, `49. HỖ TRỢ TN`, `50. HỖ TRỢ XĂNG/ĐIỆN`, `51. LƯƠNG NGÀY`, `52. TÊN CÔNG TY`

### 5.2. Công thức tính các chỉ tiêu cốt lõi
1. **Mục 6. DOANH THU THỰC TẾ (`doanhThuThucTe`):**
   $$\text{Mục 6} = \text{Doanh thu cuốc hợp lệ} - \text{Mục 30 (Trừ khác)} + \text{Mục 33 (Truy thu khác)}$$
2. **Mục 14. TỔNG TIỀN THỰC THU gốc tại Tổng Hợp DT (`tongTienThucThu`):**
   $$\text{Mục 14} = \text{Mục 6} - \text{Mục 26 (Về ví GSM + Tip)} - \text{Mục 28 (Trừ KM GSM)} - \text{Mục 29 (Trừ KM App KH)} - \text{Mục 37 (Trả trước/sau)} - \text{Mục 40 (Về ví VNPAY)}$$
   > [!NOTE]
   > **Quy tắc cho phép số âm:** Mục 14 **cho phép nhận giá trị âm** khi tổng các khoản trừ vào thực thu lớn hơn doanh thu thực tế (ví dụ: `Mục 6 = 908.500 đ`, `Mục 26 = 767.000 đ`, `Mục 28 = 150.000 đ` $\Rightarrow$ `Mục 14 = -8.500 đ`), không mặc định bị ép về `0`. Trên giao diện web (Tổng Hợp DT & Phiếu Checker), các giá trị âm được hiển thị nổi bật màu đỏ (`text-rose-700 bg-rose-50`).

### 5.3. Định dạng Mục 43. SỐ CHỖ ("5 chỗ" / "7 chỗ")
- Cột `43. SỐ CHỖ` (`soCho`) được chuẩn hóa hiển thị đồng bộ trên:
  - Giao diện bảng web Tổng Hợp Doanh Thu ([ViewChecker.tsx](file:///var/www/checker-namthang/src/components/ViewChecker.tsx)).
  - Báo cáo xuất file Excel (`handleExportExcel` và `handleExportBcTongHop`).
  - Dữ liệu API Backend ([tongHopDoanhThuService.ts](file:///var/www/checker-namthang/src/lib/tongHopDoanhThuService.ts) & [route.ts](file:///var/www/checker-namthang/src/app/api/checker/route.ts)).
  - Dữ liệu chốt doanh thu lưu vào `[data-checker].[dbo].[duLieuDoanhThu]`.
- **Quy tắc định dạng:**
  ```typescript
  const formattedSoCho = soCho ? (String(soCho).includes('chỗ') ? String(soCho) : `${soCho} chỗ`) : '5 chỗ';
  ```

### 5.4. Mục 12. GHI CHÚ: Tự động gom ghi chú hủy & điều chỉnh thủ công
Cột `12. GHI CHÚ` trên bảng Tổng Hợp DT tự động tổng hợp từ 2 nguồn:
1. **Ghi chú điều chỉnh thủ công** từ bảng `dieuChinhTongHopDoanhThu` (do checker nhập trực tiếp trên dòng xe).
2. **Lý do hủy cuốc từ 4 phân hệ đối soát** (truy xuất các cuốc `isHuy = 1` và `lyDoHuy IS NOT NULL` trong ca):
   - Xanh SM: `Hủy Xanh SM ({orderId}): {lyDoHuy}`
   - Hợp Đồng: `Hủy HĐ (#{maHopDong}): {lyDoHuy}`
   - App Khách Hàng: `Hủy App KH ({maCuocApp}): {lyDoHuy}`
   - VNPAY: `Hủy VNPAY ({idHeThong}): {lyDoHuy}`
   - Tự động map chính xác theo số xe (`soHieuXe`), lái xe (`maLaiXe`) hoặc ca xe của phương tiện.

### 5.5. Bảng điều chỉnh thủ công (`dieuChinhTongHopDoanhThu`)
Lưu các giá trị điều chỉnh do Checker can thiệp theo cặp `(caDoiSoat, soTai, maLaiXe)`:
- `truKhac` (Mục 30), `truyThuThucThu` (Mục 31), `truyThuGioCho` (Mục 32), `truyThuKhac` (Mục 33).
- `doiXe` (Mục 34): Khai báo đội xe (bắt buộc đối với Rạch Giá và Phú Quốc trước khi chốt doanh thu).
- `ghiChu` (Mục 12): Ghi chú riêng của Checker cho dòng xe.

---

## 6. Phân Hệ Phiếu Checker & Đồng Bộ VietQR Lái Xe

### 6.1. 4 Tab chức năng của Phiếu Checker (`PhieuCheckerModule.tsx`)
1. **Tab `ShiftWorks`:** Báo cáo tổng hợp tiền nộp ca của từng lái xe (lọc từ các dòng `CHECKER = 'CHECKER'`), liên kết trực tiếp với link tra cứu phiếu lái xe trên `taxinamthang.com`.
2. **Tab `Contracts`:** Danh sách hợp đồng tour trong ca của tài xế.
3. **Tab `Trips`:** Chi tiết từng cuốc xe đồng hồ của tài xế trong ca (giờ đón `tpTimeStart`, giờ trả `tpTimeEnd` bảo toàn múi giờ Việt Nam).
4. **Tab `CHUYỂN KHOẢN DƯ - THIẾU`:** Quản lý các khoản chuyển dư hoặc thiếu tiền ca của lái xe.

### 6.2. Cột 26. VỀ VÍ GSM + TIP (Cộng thêm Mục 40. VỀ VÍ VNPAY)
- Trên phân hệ Phiếu Checker, giá trị cột **`26. VỀ VÍ GSM + TIP`** (`walletGSM` / `veViGsmTipGsm`) được tính bằng:
  $$\text{Cột 26 (Phiếu Checker)} = \text{Tiền Về Ví GSM + Tip} + \text{Mục 40. VỀ VÍ VNPAY}$$
- Giao diện bảng `ShiftWorks` hiển thị số tổng, kèm dòng phụ màu tím `(+ VNPAY: ... đ)` để Checker dễ dàng đối chiếu.
- Khi xuất Excel hoặc gọi API **Nhập Phiếu Checker** (`v1` sang `taxinamthang.com` và `v2` vào `[data-checker].[dbo].[ShiftWorks]`), trường `walletGSM` lấy trọn vẹn số tiền đã cộng VNPAY.

### 6.3. Tab Chuyển Khoản Dư - Thiếu (`duLieuChuyenKhoanDuThieu`)
- **Bảng lưu trữ:** `[checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu]` (lọc theo `caDoiSoat` và `congTyId`).
- **Nghiệp vụ:** Khi tài xế chuyển khoản thừa (dư tiền) hoặc thiếu tiền ca trước, Checker nhập vào tab này. Khoản tiền này tự động được bù trừ vào cột **`14. TỔNG TIỀN THỰC THU`** (`totalPrice`) trên `ShiftWorks`:
  $$\text{Tổng tiền thực thu sau bù trừ} = \text{Tổng tiền thực thu gốc} + \text{Chuyển thiếu} - \text{Chuyển dư}$$
- Bảng hiển thị rõ giá trị gốc và giá trị chênh lệch (ví dụ: `Gốc 557.000 đ (-67.000 đ)`).

### 6.4. Chuẩn hóa nội dung VietQR (`qrContext`) & Xem phiếu lái xe
- **Nội dung VietQR (`buildDriverQrContext` trong `phieuCheckerPayloadService.ts`):** Tự động tách họ tên lái xe, chuyển sang tiếng Việt không dấu in hoa theo định dạng chuẩn:
  $$\text{qrContext} = \text{"<HO TEN LAI XE KHONG DAU> CHUYEN TIEN"}$$
  *(Ví dụ: `"DANH THE TRUNG CHUYEN TIEN"`; loại bỏ các chuỗi hệ thống như `XUONG CA`, `CHUA PHAN CONG`)*.
- **Xem phiếu lái xe:** Biểu tượng `ExternalLink` mở trực tiếp phiếu cá nhân tài xế tại `http://taxinamthang.com/api/Crypto/open-user?id=<HỌ TÊN - MÃ NHÂN VIÊN>`.

### 6.5. Quy trình Nhập Phiếu Checker (`v1` & `v2`)
- **Nhập Phiếu Checker (v1):** Gửi gói dữ liệu (`ShiftWorks`, `Contracts`, `Trips`) sang API của `taxinamthang.com` (tách luồng song song theo từng công ty/area).
- **Nhập Phiếu Checker (v2):** Ghi trực tiếp gói dữ liệu vào 3 bảng lưu trữ vĩnh viễn trên SQL Server: `[data-checker].[dbo].[ShiftWorks]`, `[Contracts]`, `[Trips]`.

---

## 7. Cấu Trúc Thư Mục Mã Nguồn & Tiện Ích Lõi

### 7.1. Cây thư mục dự án
```text
/var/www/checker-namthang/
├── src/
│   ├── app/
│   │   ├── page.tsx                          # Shell điều hướng chính của WebApp
│   │   ├── tra-cuu-cong-no/[token]/page.tsx  # Trang public tra cứu công nợ trả sau
│   │   └── api/
│   │       ├── auth/                         # Xác thực tài khoản (/login, /me, /logout)
│   │       ├── checker/                      # Toàn bộ API Đối soát Checker & Chốt Doanh Thu
│   │       │   ├── route.ts                  # Query dữ liệu các tab & Tổng Hợp DT
│   │       │   ├── chot-doanh-thu/route.ts   # Chốt doanh thu sang [data-checker]
│   │       │   ├── huy-cuoc/route.ts         # Hủy cuốc (bắt buộc lý do)
│   │       │   ├── tao-cuoc-thu-cong/route.ts# Tạo cuốc thủ công trên 5 tab
│   │       │   ├── *-qua-5h/route.ts         # Chuyển ca quá 5h sáng & hoàn tác
│   │       │   └── import/route.ts           # Import dữ liệu Excel
│   │       ├── phieu-checker/                # API Phiếu Checker (ShiftWorks, Contracts, Trips, v1, v2)
│   │       │   ├── route.ts                  # Lấy danh sách 4 tab
│   │       │   ├── import/route.ts           # Nhập v1 sang taxinamthang.com
│   │       │   ├── import-v2/route.ts        # Nhập v2 vào [data-checker]
│   │       │   └── chuyen-khoan-du-thieu/    # Quản lý chuyển khoản dư - thiếu
│   │       ├── nhat-ky-ca-xe/                # API Nhật ký ca xe
│   │       ├── cong-no-tra-sau/              # API Quản lý công nợ thẻ taxi trả sau
│   │       ├── so-tay-checker/               # API Sổ tay hướng dẫn Checker
│   │       ├── bai-xe/, cong-ty/, tai-khoan/ # API Quản trị danh mục & tài khoản
│   │       └── health/route.ts               # API Health Check hệ thống
│   ├── components/
│   │   ├── ViewChecker.tsx                   # UI phân hệ Đối soát Checker & Tổng Hợp DT
│   │   ├── PhieuCheckerModule.tsx            # UI phân hệ Phiếu Checker (4 Tabs)
│   │   ├── CheckerManualTripModal.tsx        # Modal tạo cuốc thủ công trên 5 tab
│   │   ├── CheckerImportModal.tsx            # Modal import file báo cáo Excel
│   │   ├── CheckerColumnPinControl.tsx       # Bộ điều khiển ghim cố định cột trên bảng
│   │   ├── NhatKyTable.tsx                   # UI Nhật ký ca xe
│   │   ├── GiamSatGpsSkysoft.tsx             # Bản đồ giám sát GPS & lộ trình Skysoft
│   │   ├── QuanLyCongNoTraSau.tsx            # UI Quản lý & xuất Excel công nợ trả sau
│   │   └── SoTayCheckerModule.tsx            # UI Sổ tay hướng dẫn
│   ├── lib/
│   │   ├── db.ts                             # Connection Pool MSSQL singleton
│   │   ├── auth.ts                           # Middleware xác thực & phiên làm việc
│   │   ├── companyScope.ts                   # Ma trận phân quyền 6 công ty & SQL Scoping
│   │   ├── driverCodeNormalizer.ts           # Chuẩn hóa Mã NV lái xe (thêm 'B' cho 9 chi nhánh)
│   │   ├── tongHopDoanhThuService.ts         # Tính toán 52 chỉ tiêu Tổng Hợp Doanh Thu
│   │   ├── chotDoanhThuDataChecker.ts        # Chốt dữ liệu sang database [data-checker]
│   │   ├── phieuCheckerPayloadService.ts     # Gom gói dữ liệu ShiftWorks, Contracts, Trips & QR
│   │   ├── chuyenKhoanDuThieuService.ts      # Nghiệp vụ tính chuyển khoản dư - thiếu
│   │   ├── autoMatchAllSources.ts            # Tự động dò khớp cuốc xe các nguồn với Đồng hồ
│   │   ├── cleanupStagingService.ts          # Dọn dẹp dữ liệu staging cuốn chiếu 5 ngày
│   │   ├── checkerCache.ts                   # Cache tầng bộ nhớ & file sync PM2 cluster
│   │   └── phieuCheckerCache.ts              # Cache tối ưu tốc độ Phiếu Checker
│   └── types/                                # Định nghĩa TypeScript interfaces
├── cron-daily-sync.sh                        # Script cron đồng bộ dữ liệu lúc 05:30 sáng
├── DESIGN.md                                 # Quy chuẩn thiết kế Nam Thắng Eco-Industrial
└── READ.md                                   # Tài liệu kỹ thuật trung tâm (file này)
```

### 7.2. Các thư viện tiện ích cốt lõi (`src/lib/*`)
- **`companyScope.ts`:** Trung tâm phân quyền công ty; kiểm tra dòng dữ liệu và sinh mệnh đề `WHERE` SQL cách ly theo từng công ty.
- **`driverCodeNormalizer.ts`:** Tự động thêm tiền tố **`B`** vào mã số nhân viên của **9 chi nhánh** lái xe: `RG`, `PQ`, `VL`, `BL`, `ST`, `CM`, `AG`, `CT`, `HG` (ví dụ: `RG0001` $\rightarrow$ `RGB0001`). Cung cấp hàm SQL `sqlAltDriverCodeForJoin` giúp `LEFT JOIN` hai chiều SARGABLE (Index Seek) với các database ngoài.
- **`tongHopDoanhThuService.ts`:** Tính toán 52 cột của Tổng Hợp Doanh Thu, tích hợp tự động ghi chú hủy cuốc và định dạng chuẩn số chỗ.

### 7.3. Đồng bộ Cache giữa các Worker PM2 Cluster
- **Cơ chế:** Khi chạy PM2 ở chế độ `cluster_mode`, mỗi worker Node.js có một không gian bộ nhớ riêng.
- **Giải pháp (`checkerCache.ts` & `phieuCheckerCache.ts`):** Sử dụng một file con dấu `/tmp/checker_data_version.txt` lưu phiên bản dữ liệu (`dataVersion`).
- Khi bất kỳ worker nào thực hiện thay đổi (thêm cuốc, gán cuốc, chuyển ca, nhập chuyển khoản dư - thiếu, chốt doanh thu, hoặc người dùng bấm nút **"Cập nhật"**), hệ thống tăng `dataVersion`. Các worker khác kiểm tra con dấu này và tự động làm mới bộ nhớ cache ngay lập tức.

---

## 8. Quy Trình Vận Hành & Deploy Production Trên VPS

### 8.1. Thông số máy chủ & Ports
- **Môi trường:** Ubuntu 22.04 LTS trên VPS Public `103.67.196.240` / Tailscale `100.97.234.6`.
- **Thư mục dự án:** `/var/www/checker-namthang`.
- **Cổng App nội bộ:** **`3008`** *(Lưu ý: Port 3000 dành cho ứng dụng khác `taxi-shift-webapp`; cổng dev local trong package.json là `8005`)*.
- **PM2 Process:** Tiến trình số **`11`**, tên **`checker-namthang`**.

### 8.2. Quy trình Deploy chuẩn từng bước
Khi có thay đổi mã nguồn, thực hiện tuần tự theo các bước sau:

1. **Kiểm tra TypeScript tại môi trường phát triển:**
   ```bash
   npx tsc --noEmit
   ```
   *Đảm bảo không có bất kỳ lỗi TypeScript nào trước khi triển khai.*

2. **Upload các file chỉnh sửa lên VPS qua kết nối Tailscale (`100.97.234.6`):**
   - Đảm bảo máy phát triển đã bật Tailscale.
   - Sử dụng SFTP/SCP upload chính xác vào `/var/www/checker-namthang/...`.
   - **Tuyệt đối không** ghi đè hoặc làm mất các file cấu hình môi trường: `.env`, `.env.local`.

3. **Build Production trên VPS:**
   ```bash
   ssh root@100.97.234.6
   cd /var/www/checker-namthang
   npm run build
   ```

4. **Reload tiến trình PM2:**
   ```bash
   pm2 reload checker-namthang
   pm2 status checker-namthang
   ```

5. **Kiểm tra sau Deploy (Health Check):**
   ```bash
   # Kiểm tra API cục bộ trên VPS (Port 3008):
   curl -s http://127.0.0.1:3008/api/health
   # Kết quả mong đợi: {"ok":true,"serverTime":"..."}

   # Kiểm tra qua Domain Production:
   curl -s https://checker.namthanggroup.vn/api/health
   ```

---

## 9. Nhật Ký Cập Nhật Chi Tiết (Changelog)

### Phiên cập nhật: `18/11/2026`

1. **Khóa phân quyền chặt theo Công ty User cho toàn bộ Module Phiếu Checker & Luồng Chốt Doanh Thu:**
   - **Xây dựng thư viện dùng chung `src/lib/companyScope.ts`:** Định nghĩa danh mục chuẩn 6 công ty (`COMPANY_SCOPES`), cơ chế nhận diện công ty từ số hiệu xe, khu vực, bãi xe và sinh điều kiện lọc SQL an toàn cho `duLieuCuocDongHo`, `duLieuHopDongTour`, `lichSuChotDoanhThu`.
   - **Auth (`/api/auth/me`, `/api/auth/login`):** Bổ sung trường `allowedKhuVucs` trong `userData` giúp Client nhận diện chính xác danh sách bãi xe trực thuộc công ty của user.
   - **Phiếu Checker (`PhieuCheckerModule.tsx`, `/api/phieu-checker/route.ts`, `phieuCheckerPayloadService.ts`, `/api/phieu-checker/chuyen-khoan-du-thieu/route.ts`):**
     - Khóa chặt quyền xem, xuất và nhập dữ liệu của tài khoản không phải `ADMIN` theo đúng `congTyId` trên cả 4 tab: `ShiftWorks`, `Contracts`, `Trips`, và `Chuyển khoản dư - thiếu`.
     - Khắc phục triệt để lỗ hổng rò rỉ dữ liệu khi file import chứa xe của nhiều công ty khác nhau.
     - Trên giao diện `PhieuCheckerModule.tsx`, tài khoản công ty chỉ hiển thị tên công ty mình và các bãi xe nội bộ trực thuộc.
   - **Chốt Doanh Thu (`/api/checker/chot-doanh-thu/route.ts`, `/api/checker/route.ts`, `ViewChecker.tsx`):**
     - Bổ sung cột `congTyId` vào bảng `[checker-namthang].[dbo].[lichSuChotDoanhThu]`.
     - Lọc lịch sử chốt theo `congTyId` kết hợp tên công ty trong `ghiChu`, xử lý triệt để trường hợp hai tài khoản khác công ty trùng họ tên (ví dụ: `ndpthanh_pq` & `ndpthanh_vl`) vô tình ghi đè hoặc xóa nhầm dữ liệu chốt của nhau.
     - Nâng cấp Modal **Xác Nhận Chốt Doanh Thu**: Hiển thị tên Công ty / Bãi xe phân quyền cụ thể, số lượng cuốc khách và số tiền doanh thu thực thu (`Mục 6` & `Mục 14`) chỉ của **riêng công ty user**.

2. **Cột `26. VỀ VÍ GSM + TIP` trên Phiếu Checker cộng thêm `40. VỀ VÍ VNPAY` (Tổng Hợp DT):**
   - Cập nhật hàm `getShiftWorksList` trong `src/lib/phieuCheckerPayloadService.ts`: Tự động cộng thêm số tiền `veViVnpay` (Mục 40 Tổng Hợp DT) vào cột `26. VỀ VÍ GSM + TIP` (`veViGsmTipGsm = tienVeViTipGsmApDung + veViVnpay`).
   - Giữ lại các trường `veViGsmTipGsmGoc` và `veViVnpay` để hiển thị dòng phụ ghi chú `(+ VNPAY: ... đ)` trên giao diện bảng UI và modal chi tiết của `PhieuCheckerModule.tsx`.
   - Tự động áp dụng đồng bộ khi xuất file Excel báo cáo và khi gọi API **Nhập Phiếu Checker** (`v1` sang `taxinamthang.com` và `v2` vào `[data-checker].[dbo].[ShiftWorks]`).

3. **Chuẩn hóa ranh giới ca kinh doanh nửa mở `[05:00 T, 05:00 T+1)` cho Lên/Xuống ca, Nhật ký ca xe & Tổng Hợp DT:**
   - Cập nhật điều kiện lọc thời gian ca trong:
     - `src/app/api/nhat-ky-ca-xe/route.ts`
     - `src/app/api/checker/route.ts` (`danh-sach-len-ca`, `#AllShifts`, `#ActiveShifts`)
     - `src/lib/tongHopDoanhThuService.ts`
     - `src/app/api/checker/tra-truoc-tra-sau/route.ts`
     - `src/app/api/phieu-checker/route.ts` & `src/lib/phieuCheckerPayloadService.ts`
     - `src/lib/chotDoanhThuDataChecker.ts`
   - Loại bỏ hoàn toàn các ca cũ kết thúc **đúng mốc đầu ca** `05:00:00` (ví dụ: ca lên `16/11 17:08:00` xuống `17/11 05:00:00` không còn bị tính nhầm vào ca `17/11`).
   - Ca mới bắt đầu đúng mốc cuối ca `05:00:00` ngày hôm sau được tính cho ca kế tiếp (`< @endWindow`), đồng thời bảo toàn tra cứu tài xế cho các cuốc Quá 5h sáng.

4. **Ẩn nút thao tác "Chưa dò / Gán cuốc" cho các cuốc xe & hợp đồng Quá 5h (chuyển sang ca hôm sau):**
   - Trên cả 4 phân hệ nguồn đối soát: **Hợp Đồng Tour**, **App Khách Hàng**, **VNPAY**, và **Xanh SM** (`src/components/ViewChecker.tsx`):
     - Khi cuốc xe / hợp đồng kết thúc sau mốc `05:00:00` sáng và chuyển sang ca đối soát kế tiếp (`isChuyenQuaCaKhac = true`), bảng hiển thị chỉ giữ duy nhất huy hiệu **`Qua 5h`** (hoặc `Đã chuyển đi`), loại bỏ hoàn toàn nút bấm **`Chưa dò / Gán cuốc`** màu vàng.
     - Chuẩn hóa bộ lọc API `GET /api/checker?trangThaiDo=CHUA_DO`: Tự động loại trừ các cuốc Quá 5h chuyển đi khỏi bộ lọc "Chưa dò được" của ca hiện tại, giúp số lượng hiển thị trên nút tab và danh sách dòng bảng khớp chính xác 100%.
     - Đồng bộ file xuất Excel (`handleExportExcel`): Các dòng cuốc Quá 5h chuyển đi được ghi rõ trạng thái `'Qua 5h'` thay vì ghi `'Chưa dò được'`.

5. **Bắt buộc nhập Lý do / Ghi chú khi Hủy Cuốc Xe / Hợp Đồng (4 phân hệ) & Tự động xuất hiện tại Mục 12. GHI CHÚ (Tổng Hợp DT):**
   - **Bắt buộc nhập ghi chú hủy (Backend & Frontend):**
     - **Backend (`/api/checker/huy-cuoc/route.ts`):** Bổ sung validation chặn yêu cầu hủy nếu `lyDoHuy` trống hoặc chỉ chứa khoảng trắng, trả về mã lỗi HTTP 400. Lưu chính xác `lyDoHuy` vào 4 bảng (`duLieuHopDongTour`, `duLieuCuocXanhSm`, `duLieuCuocApp`, `duLieuCuocVnpay`).
     - **Frontend (`src/components/ViewChecker.tsx`):** Thay thế hộp thoại confirm đơn giản bằng Modal xác nhận hủy chuyên dụng (`huyCuocModal`) cho cả 4 phân hệ (hỗ trợ cả hủy đơn lẻ trên từng dòng và hủy hàng loạt trên toolbar). Cung cấp các chip chọn nhanh lý do, textarea nhập chi tiết bắt buộc, nút xác nhận chỉ kích hoạt khi đã có lý do.
     - Bổ sung tooltip trên huy hiệu **`Đã hủy`** ở 4 tab (`title="Lý do hủy: ..."`), giúp checker dễ dàng rê chuột tra cứu lại.
   - **Tự động liên kết và hiển thị ghi chú hủy tại Mục 12. GHI CHÚ trong Báo Cáo Tổng Hợp Doanh Thu (`tongHopDoanhThuService.ts` & `/api/checker/route.ts`):**
     - Mở rộng query `notesRes` truy xuất tất cả các cuốc xe / hợp đồng bị hủy trong ca (`isHuy = 1` và `lyDoHuy IS NOT NULL`) của cả 4 nguồn:
       - Xanh SM: `Hủy Xanh SM ({orderId}): {lyDoHuy}`
       - Hợp Đồng: `Hủy HĐ (#{maHopDong}): {lyDoHuy}`
       - App Khách Hàng: `Hủy App KH ({maCuocApp}): {lyDoHuy}`
       - VNPAY: `Hủy VNPAY ({idHeThong}): {lyDoHuy}`
     - Phân bổ tự động theo Số hiệu / Biển số xe (`editNotesVehTotalMap`), Lái xe trong ca (`editNotesDriverMap`), hoặc dòng ca của phương tiện (`editNotesVehUnassignedMap`).
     - Tự động ghép nối vào **`12. GHI CHÚ`** trên bảng Tổng Hợp DT và đồng bộ khi xuất file Excel.

6. **Định dạng hiển thị Mục `43. SỐ CHỖ` trong Báo cáo Tổng Hợp Doanh Thu thành "5 chỗ" / "7 chỗ":**
   - Chuẩn hóa hiển thị cột `43. SỐ CHỖ` (`soCho`) trên giao diện web bảng Tổng Hợp DT ([ViewChecker.tsx](file:///var/www/checker-namthang/src/components/ViewChecker.tsx)), file xuất Excel (`handleExportExcel`), API Backend ([tongHopDoanhThuService.ts](file:///var/www/checker-namthang/src/lib/tongHopDoanhThuService.ts) & [route.ts](file:///var/www/checker-namthang/src/app/api/checker/route.ts)), và luồng chốt doanh thu ([chotDoanhThuDataChecker.ts](file:///var/www/checker-namthang/src/lib/chotDoanhThuDataChecker.ts)):
     - Hiển thị đầy đủ định dạng **`"5 chỗ"`**, **`"7 chỗ"`** thay vì chỉ để số thô (`5`, `7`).
     - Tự động fallback mặc định `'5 chỗ'` nếu dữ liệu số chỗ của phương tiện chưa khai báo.

7. **Cho phép Mục `14. TỔNG TIỀN THỰC THU` hiển thị giá trị âm (không chặn mặc định về 0):**
   - **Nghiệp vụ**: Khi phương tiện có các khoản trừ thực thu (Về ví + Tip GSM, Trừ KM GSM, Trừ KM App KH, Trả trước/sau, Về ví VNPAY) vượt quá Doanh thu thực tế (Mục 6), cột **`14. TỔNG TIỀN THỰC THU`** thể hiện chính xác số âm thay vì bị ép về 0 (ví dụ xe `AG6181` / `19H-101.54` có `Mục 6 = 908.500 đ`, `Mục 26 = 767.000 đ`, `Mục 28 = 150.000 đ` thì `Mục 14 = -8.500 đ`).
   - **Kỹ thuật**:
     - Gỡ bỏ hoàn toàn `Math.max(0, ...)` tại `src/lib/tongHopDoanhThuService.ts` (`tongTienThucThu`), `src/app/api/checker/route.ts` (`tongTienThucThu`), và `src/components/TongHopDoanhThuDetailModal.tsx` (`currentThucThu`, `baseThucThu`).
     - Chuẩn hóa `src/lib/phieuCheckerPayloadService.ts`: `thucThuGoc` dùng `Number(r.tongTienThucThu ?? 0)` và hàm `numberValue` bảo toàn số âm khi đưa vào `ShiftWorks` và đẩy lên SQL Server / API `taxinamthang.com`.
     - Cập nhật hiển thị giao diện: Trên bảng Tổng Hợp DT (`ViewChecker.tsx`) và Phiếu Checker (`PhieuCheckerModule.tsx`), các số tiền thực thu âm tự động hiển thị nổi bật màu đỏ (`text-rose-700 bg-rose-50 border-rose-300`).

---

8. **Đồng bộ bảng `Banks` sang `[data-checker]` & Xây dựng API công khai `GET /api/ShiftWork`:**
   - Tạo bảng `[data-checker].[dbo].[Banks]` (`PK_Banks` trên `bank_Id`) và copy toàn bộ 7 bản ghi tài khoản ngân hàng VietQR từ `[taxiNT-v1].[dbo].[Banks]` (`100.103.91.42`).
   - Tạo index `IX_ShiftWorks_UserId_CaDoiSoat` trên `[data-checker].[dbo].[ShiftWorks](userId, caDoiSoat, createdAt DESC)`.
   - Triển khai API **`GET https://checker.namthanggroup.vn/api/ShiftWork?userId=<HỌ TÊN - MÃ NV>&date=<YYYY-MM-DD>`** (`src/app/api/ShiftWork/route.ts`, có CORS headers):
     - Truy vấn trực tiếp 4 bảng `[data-checker].[dbo].[ShiftWorks]`, `[Banks]`, `[Trips]`, `[Contracts]`.
     - Tự động dựng `qrUrl` VietQR động từ `[data-checker].[dbo].[Banks]` theo `bank_Id`, `totalPrice` và `qrContext`.
     - Hỗ trợ chuẩn hóa mã lái xe hai chiều (có/không tiền tố `B`, ví dụ `ST0260` <-> `STB0260`), hỗ trợ `date` tùy chọn (bỏ trống sẽ lấy ca gần nhất), và trả về cấu trúc JSON khớp 100% chuẩn API `ShiftWork` (`trips`, `contracts` với `ctId`, `totalTrips`, `totalContracts`, `totalTripPrice`, `totalContractPrice`).

---

9. **Trang xem Phiếu Checker v2 (`/phieu-checker-v2`) & Nút xem phiếu v2 trên Tab `ShiftWorks`:**
   - Xây dựng trang độc lập **`/phieu-checker-v2`** (`src/app/phieu-checker-v2/page.tsx`) gọi trực tiếp `GET /api/ShiftWork?userId=...&date=...` lấy dữ liệu từ `[data-checker]` (`ShiftWorks`, `Banks`, `Trips`, `Contracts`):
     - Hiển thị đầy đủ giao diện phiếu tài xế: Header `PHIẾU CHECKER v2` + pill chọn ngày ca kinh doanh, thẻ thông tin tài xế (`Số hiệu`, `TÊN`, `Doanh thu tháng = revenueByMonth + revenueByDate`, `XẾP HẠNG`), bảng `HỢP ĐỒNG` (header xanh dương + `TỔNG TIỀN HĐ`), bảng `CUỐC LẺ` (header xanh lá + `TỔNG TIỀN CUỐC LẺ`), và khung `TỔNG KẾT CA LÀM` (hiển thị chi tiết các khoản trừ/truy thu, `SỐ TIỀN THỰC NỘP` hỗ trợ số âm, `DOANH THU NGÀY`) kèm mã **VietQR nộp tiền** sinh từ bảng `Banks`.
     - Hỗ trợ chọn đổi ngày ca kinh doanh ngay trên trang và nút **In phiếu**.
   - Cập nhật `src/components/PhieuCheckerModule.tsx`: bổ sung nút **`v2`** màu tím indigo (`bg-indigo-50 text-indigo-700 hover:bg-indigo-600`) ngay cạnh biểu tượng mở link màu xanh lá (`v1`) tại cột `HỌ TÊN - MÃ NHÂN VIÊN`, cột `Thao Tác`, và nút **`Xem phiếu v2`** trong popup chi tiết dòng.

---

### Phiên cập nhật: `17/11/2026`

- **Khởi tạo tài liệu `READ.md`:** Phân tích tổng thể kiến trúc dự án AppChecker, hệ thống 4 database SQL Server, cơ chế cache PM2 cluster và quy trình deploy chuẩn lên VPS `checker.namthanggroup.vn`.
- **Phiếu Checker — Bổ sung cột `28. TRỪ KM GSM` (`[discountGSM]`):**
  - Lấy trường `truKhuyenMaiGsm` (Mục 28 bên Tổng Hợp DT - Đối Soát Checker) đưa vào danh sách `ShiftWorks` ngay sau cột `26. VỀ VÍ GSM + TIP` (trên bảng UI, modal chi tiết và xuất Excel).
  - Ánh xạ `discountGSM: numberValue(row.truKhuyenMaiGsm)` khi gọi API **Nhập Phiếu Checker** (`v1` sang `taxinamthang.com` và `v2` vào `[data-checker].[dbo].[ShiftWorks]`).
- **Phiếu Checker — Bổ sung Tab thứ 4 `CHUYỂN KHOẢN DƯ - THIẾU`:**
  - Tạo bảng `[checker-namthang].[dbo].[duLieuChuyenKhoanDuThieu]` và API `/api/phieu-checker/chuyen-khoan-du-thieu` (hỗ trợ thêm/cập nhật theo lái xe, nhập/dán nhanh nhiều dòng, xóa bản ghi, xuất sheet Excel).
  - Tự động khớp `Họ tên - Mã nhân viên` (hoặc Mã NV) của lái xe trong ca đối soát để tăng/giảm tương ứng cột **`14. TỔNG TIỀN THỰC THU`** (`tongTienThucThu` / `totalPrice`).
  - Nâng cấp `src/lib/phieuCheckerCache.ts` đồng bộ `dataVersion` với `checkerCache.ts` để xóa cache tức thì trên toàn bộ các worker PM2 Cluster ngay sau khi cập nhật.
- **Phiếu Checker & Tổng Hợp DT — Bổ sung nút `"Cập nhật"`:**
  - Bổ sung nút **"Cập nhật"** trực quan trên thanh công cụ của **Phiếu Checker** (`PhieuCheckerModule.tsx`) và **Tổng Hợp DT / Đối Soát Checker** (`ViewChecker.tsx`).
  - Khi bấm **"Cập nhật"** (`refresh=1`), hệ thống tự động xóa sạch cache trên tất cả PM2 cluster workers, chạy dò khớp lại toàn bộ nguồn cuốc xe của ca kinh doanh và tải dữ liệu mới nhất 100%.
- **Tự động dò & gán Xanh SM, App Khách Hàng, VNPAY với `ĐỒNG HỒ THÔ` (`duLieuCuocDongHo`):**
  - Gỡ bỏ bộ lọc giới hạn `nguoiTao` trong `checkerAppCalc.ts` và `checkerVnpayCalc.ts`, bổ sung vòng lặp đa lượt (`WHILE` 20 passes) cho VNPAY và ánh xạ chéo `soTai <-> bienKiemSoat` từ `[qlpt-namthang].[dbo].[phuongTien]`.
  - Hỗ trợ so khớp đồng thời theo cả giờ hiệu lực (`ckBatDau/ckKetThuc`) và giờ gốc của **`ĐỒNG HỒ THÔ`** (`dh.batDau/dh.ketThuc`), bao gồm cả giao dịch VNPAY quét QR lúc kết thúc cuốc (`|ketThuc - thoiGianGiaoDich| <= 15 phút`).
  - Bổ sung `src/lib/autoMatchAllSources.ts` (`autoMatchAllSourcesWithDongHo`) tự động kích hoạt dò gán ngay khi có dữ liệu `ĐỒNG HỒ THÔ` mới (khi import Excel, đồng bộ Google Sheet, tải bảng hoặc bấm nút **"Cập nhật"**), đồng thời bảo toàn tuyệt đối các cuốc đã gán thủ công (`isManualMatch = 1`, `isManualHopDong = 1`).
- **Công nợ Taxi Trả Sau — Nâng cấp Xuất Excel (`QuanLyCongNoTraSau.tsx`):**
  - Bổ sung 2 cột **`TÊN CÔNG TY ĐỐI TÁC`** và **`TÊN KHÁCH SẠN`** đứng ngay trước cột **`SỐ QRCODE/GIẤY`** trên sheet chi tiết `CongNoTaxiTraSau`.
  - Bổ sung thêm sheet thứ 2 **`TongHopTheoKhachSan`** tự động tổng hợp (`SUM`) **`TỔNG PHẢI THU`** (kèm số chuyến và tên công ty đối tác) theo từng **`Tên Khách Sạn`**.
- **Phân loại Loại Cuốc Đồng Hồ (`checkerHopDongCalc.ts`):**
  - Gỡ bỏ quy tắc phụ (`#SpecialCk`) tự động ghi đè `dh.loaiCuoc` theo chuỗi văn bản `hinhThucThanhToan` từ bảng `soLieuCuocKhachChot`. Loại cuốc của `duLieuCuocDongHo` chỉ được gắn nhãn `Cuốc hợp đồng` / `Cuốc app Xanh SM` / `Cuốc app VNPAY` / `Cuốc app khách hàng` khi thực sự khớp được bản ghi liên kết tương ứng; ngược lại giữ chuẩn là `Cuốc lẻ`.
- **Phiếu Checker — Sửa lệch múi giờ (`-7h` UTC) Ngày giờ đón - trả của `Trips` khi Nhập lên SQL:**
  - Trả `CONVERT(varchar(19), dh.batDau/ketThuc, 120)` tại API `/api/phieu-checker?tab=trips` kết hợp chuẩn hóa múi giờ `Asia/Ho_Chi_Minh` (`YYYY-MM-DDTHH:mm:ss`) tại `PhieuCheckerModule.tsx` và `src/app/api/phieu-checker/import-v2/route.ts` để giữ chính xác 100% ngày giờ đón (`tpTimeStart`) và trả (`tpTimeEnd`) khi lưu vào `[data-checker].[dbo].[Trips]` cũng như đồng bộ API.
- **Bảo toàn vĩnh viễn dữ liệu Công nợ taxi trả sau & Tối ưu tốc độ Nhập Phiếu Checker:**
  - **Bảo toàn dữ liệu Công nợ taxi trả sau (`congNoPhieuTraSau`)**: Gỡ bỏ hoàn toàn lệnh `DELETE` tự động trên bảng `congNoPhieuTraSau` trong `src/app/api/checker/chot-doanh-thu/route.ts` (nguyên nhân khiến dữ liệu đã chốt bị xóa khi công ty khác bấm Chốt doanh thu sau khi đã dọn dẹp dữ liệu tạm `duLieuTraTruocTraSau`), bổ sung điều kiện bảo vệ các thẻ trả sau hợp lệ chưa đồng bộ trong `src/lib/cleanupStagingService.ts`, và khôi phục 39 cuốc trả sau hợp lệ ngày `11/11/2026` từ bảng lưu trữ `duLieuTraTruocTraSau_Backup_20261115`.
  - **Tối ưu tốc độ Nhập Phiếu Checker (`v1` & `v2`)**: Chuyển toàn bộ quy trình gom 3 phân hệ (`ShiftWorks`, `Contracts`, `Trips`) lên xử lý trực tiếp trên máy chủ (`src/lib/phieuCheckerPayloadService.ts`) với truy vấn SQL tinh gọn và bộ nhớ đệm chia sẻ giữa các worker PM2 (`src/lib/phieuCheckerCache.ts`), tách luồng gửi song song theo từng công ty (`area`) khi đồng bộ `taxinamthang.com` (`src/app/api/phieu-checker/import/route.ts`), và giải mã `OPENJSON` ra bảng tạm trước `BEGIN TRAN` trong `src/app/api/phieu-checker/import-v2/route.ts`.
- **Sửa lỗi lệch múi giờ -7h khi import & hiển thị Số Liệu Cuốc Khách trên Webapp:**
  - Sửa hàm `normalizeToVNDateTime` trong `src/components/ViewChecker.tsx` chuyển đổi chuẩn các chuỗi ISO có hậu tố `Z`/offset từ API SQL sang múi giờ `Asia/Ho_Chi_Minh` (`UTC+7`) thay vì cắt chuỗi trực tiếp gây lệch `-7 tiếng`, đồng thời giữ đầy đủ phần giây `:ss` và giữ trống `ketThuc` khi cuốc chưa kết thúc.
  - Chuẩn hóa truy vấn `/api/checker?tab=so-lieu-cuoc-khach` (`src/app/api/checker/route.ts`) trả `CONVERT(VARCHAR(19), batDau/ketThuc, 120)` theo đúng giờ Việt Nam lưu trong SQL Server.
  - Nâng cấp `parseExcelWorksheet` trong `src/components/CheckerImportModal.tsx` và `parseVNDateTime` trong `src/app/api/checker/import/route.ts`: giữ đầy đủ giây `:ss` từ số serial Excel không phụ thuộc múi giờ trình duyệt, tự động nhận diện dòng header khi import thẳng file báo cáo gốc (`BÁO CÁO CUỐC KHÁCH`) và bỏ qua dòng `Tổng cộng`.
- **Tính năng cố định các cột tùy chọn trên 5 tab Đối Soát Checker:**
  - Bổ sung module điều khiển `src/components/CheckerColumnPinControl.tsx` và tích hợp vào `src/components/ViewChecker.tsx` cho 5 tab: **Đồng Hồ (Thô)**, **Hợp Đồng**, **App KH**, **VNPAY**, **Xanh SM**.
  - Cho phép người dùng chọn cố định bất kỳ cột nào (ghim mép **Trái** hoặc mép **Phải** bảng, hỗ trợ nút **Gợi ý nhanh**, tìm kiếm tên cột, hoặc bấm trực tiếp biểu tượng 📌 trên tiêu đề từng cột `SortTh`), tự động đo kích thước thực tế từng cột bằng `ResizeObserver` và tự động lưu cấu hình riêng theo từng tài khoản/tab trong `localStorage`.
- **Chuẩn hóa Mã Nhân Viên Lái Xe toàn hệ thống — `driverCodeNormalizer.ts`:**
  - Xây dựng thư viện `src/lib/driverCodeNormalizer.ts` tự động thêm chữ **`B`** vào trước dãy số đối với 9 đầu mã chi nhánh lái xe (`RG`, `PQ`, `VL`, `BL`, `ST`, `CM`, `AG`, `CT`, `HG`, ví dụ `RG0001` $\rightarrow$ `RGB0001`, giữ nguyên mã đã có `B` hoặc mã đặc biệt, tuyệt đối không áp dụng cho Số hiệu xe / Số tài).
  - Cung cấp các hàm chuẩn hóa trên cả TypeScript (`normalizeDriverCode`, `normalizeDriverDisplayText`, `isSameDriverCode`) và SQL Server (`sqlNormalizeDriverCode`, `sqlAltDriverCodeForJoin` hỗ trợ `LEFT JOIN` hai chiều có `B` $\leftrightarrow$ không `B` dạng SARGABLE / Index Seek với `[nhansu-namthang].[dbo].[nhanVien]` và `[qlpt-namthang].[dbo].[nhatKyCaXe]`).
  - Áp dụng đồng bộ trên toàn bộ API và UI: Nhật ký ca xe, Đối soát Checker (import Excel, đồng bộ các nguồn, đổi lái xe, phân công đội xe / bãi xe), Tổng hợp doanh thu (`tongHopDoanhThuService.ts`), Chốt doanh thu (`chotDoanhThuDataChecker.ts`), Chuyển khoản dư - thiếu (`chuyenKhoanDuThieuService.ts`) và Phiếu Checker (`phieuCheckerPayloadService.ts`).
- **Tính năng Tạo Cuốc Thủ Công trên 5 tab Đối Soát Checker:**
  - Bổ sung modal `src/components/CheckerManualTripModal.tsx` và API `POST /api/checker/tao-cuoc-thu-cong` (`src/app/api/checker/tao-cuoc-thu-cong/route.ts`), tích hợp nút tạo cuốc thủ công trên `ViewChecker.tsx` cho cả 5 tab: **Đồng Hồ (Thô)** (`duLieuCuocDongHo`), **Hợp Đồng / Tour** (`duLieuHopDongTour`), **App KH** (`duLieuCuocApp`), **VNPAY** (`duLieuCuocVnpay`) và **Xanh SM** (`duLieuCuocXanhSm`).
  - Tự động tra cứu chéo `soTai` $\leftrightarrow$ `bienKiemSoat` và số chỗ từ `[qlpt-namthang].[dbo].[phuongTien]`, chuẩn hóa mã nhân viên lái xe (`normalizeDriverCode`), giữ chuẩn giờ địa phương Việt Nam (`YYYY-MM-DD HH:mm:ss`), tự động kích hoạt dò khớp (`dongBoTatCaCuocXe*`) với cuốc đồng hồ ngay sau khi tạo và xóa cache trên toàn bộ PM2 workers.
- **Chuẩn hóa nội dung `qrContext` VietQR Lái Xe trong Phiếu Checker:**
  - Bổ sung hàm `buildDriverQrContext` trong `src/lib/phieuCheckerPayloadService.ts` và áp dụng đồng bộ tại `PhieuCheckerModule.tsx`, `/api/phieu-checker/import` và `/api/phieu-checker/import-v2`.
  - Tự động tách họ tên lái xe từ chuỗi `Họ tên - Mã NV`, chuyển sang tiếng Việt không dấu viết hoa theo định dạng chuẩn **`"<HO TEN LAI XE KHONG DAU> CHUYEN TIEN"`** (ví dụ: `"DANH THE TRUNG CHUYEN TIEN"`) và loại bỏ các chuỗi trạng thái không phải tên tài xế (`XUONG CA`, `KHONG TIM DUOC`, `CHUA PHAN CONG`).
- **Nâng cấp Đồng bộ Xanh SM từ cổng GSM — `sync-xanh-sm/route.ts`:**
  - Hỗ trợ đồng bộ đầy đủ các cuốc **Đặt lịch trước (`isSchedule`)** và **Cuốc vớt theo giờ hoàn thành (`matchedByCompletedTime` / `completedTime`)** từ `/api/orders/checker-sync`, kết hợp tra cứu bổ sung tiền Tip và khuyến mãi từ `/api/orders/checker-tips` cho các cuốc không tiền mặt.
  - Bảo vệ dữ liệu khi đồng bộ lại: chống nhân đôi cuốc đã chuyển **Qua 5h** (`isQua5h = 1`) hoặc cuốc vớt theo `completedTime` đã thuộc ca trước; cập nhật tại chỗ (`UPDATE` thay vì `DELETE + INSERT`) đối với các cuốc trong ca đã được **gán tay đồng hồ** (`isManualMatch = 1`) hoặc **hủy tay** (`isHuy = 1`); bảo toàn `tipAmount > 0`, `tienVeViGsmApDung` và `ghiChuVeViGsm`.
- **Phiếu Checker — Biểu tượng mở nhanh link Xem Phiếu Lái Xe trên tab `ShiftWorks`:**
  - Bổ sung biểu tượng liên kết nhanh (`ExternalLink`) ngay cạnh tên lái xe ở cột **`HỌ TÊN - MÃ NHÂN VIÊN`**, cột **`Thao Tác`** và trong popup chi tiết của tab **`ShiftWorks`** (`src/components/PhieuCheckerModule.tsx`).
  - Khi bấm vào biểu tượng sẽ mở trực tiếp trang phiếu của lái xe trên tab mới theo đường dẫn `http://taxinamthang.com/api/Crypto/open-user?id=<HỌ TÊN - MÃ NHÂN VIÊN>` mà không ảnh hưởng đến luồng hay sự kiện click dòng hiện tại.
- **Kiến trúc Database: Chuyển trọn bộ 4 bảng Công Nợ sang `[data-checker]` & Cơ chế lưu cuốn chiếu 5 ngày trên `[checker-namthang]`:**
  - Di chuyển toàn bộ 4 bảng thuộc phân hệ Công nợ trả sau (`congNoPhieuTraSau`, `congNoCongTyDoiTac`, `congNoGiaHopDong`, `congNoTheDoiTac`) từ `[checker-namthang].[dbo]` sang kho lưu trữ vĩnh viễn **`[data-checker].[dbo]`** (giữ nguyên `IDENTITY id`, `Index`, đồng bộ sẵn cột `phanLoaiCuoc` và tạo `SYNONYM` tương thích ngược tại `[checker-namthang].[dbo]`).
  - Thống nhất quy tắc bất biến: mọi dữ liệu trên `[data-checker]` không bao giờ bị xóa bởi luồng dọn dẹp dữ liệu tạm, chỉ cập nhật/ghi đè khi bấm **Chốt Doanh Thu** hoặc **Nhập Phiếu Checker**.
  - Thiết lập cơ chế tự động dọn cuốn chiếu `autoPruneOlderThan5Days` (`src/lib/cleanupStagingService.ts` & `src/app/api/checker/chot-doanh-thu/route.ts`): chỉ giữ lại **5 ngày (5 ca) gần nhất** (`caDoiSoat >= Today - 4 days`) trên `[checker-namthang]`, tự động xóa các bản nháp cũ `isLatest = 0` trong `soLieuCuocKhachChot`, bảo vệ tuyệt đối 100% các cuốc **Quá 5h (`isQua5h = 1`)** chuyển sang ca hôm sau và các ca chưa chốt doanh thu.
- **Tối ưu hóa tốc độ phản hồi toàn hệ thống & Cô lập dò ghép theo từng xe khi Chuyển ca Quá 5h / Hoàn tác:**
  - Tạo bổ sung 3 Index hiệu năng cao trên SQL Server: `IX_nhanVien_maNhanVien` (`[nhansu-namthang].[dbo].[nhanVien]`), `IX_nhatKyCaXe_Active_ThoiGian` (`[qlpt-namthang].[dbo].[nhatKyCaXe]`), và `IX_soLieuCuocKhachChot_Ngay_Latest` (`[checker-namthang].[dbo].[soLieuCuocKhachChot]`).
  - Nâng cấp `src/lib/autoMatchAllSources.ts`: bổ sung kiểm tra chữ ký toàn vẹn `CHECKSUM_AGG(BINARY_CHECKSUM(...))` trên 6 bảng ca đối soát, hàm `refreshAutoMatchSignature` và hàm `buildVehicleScopeConditions` cô lập phạm vi dò ghép theo đúng xe (`soTai` / `bienKiemSoat`) vừa thao tác.
  - Áp dụng `vehicleScope` và `refreshAutoMatchSignature` cho cả 5 API chuyển ca Quá 5h / Hoàn tác (`hop-dong-qua-5h`, `xanh-sm-qua-5h`, `app-qua-5h`, `vnpay-qua-5h`, `cuoc-dong-ho-qua-5h`) cùng cập nhật Optimistic UI trên `ViewChecker.tsx`, giúp giảm thời gian chuyển ca / hoàn tác từ `5–8 giây` xuống **`0.5s – 0.9s`** và mở tab Phiếu Checker (`ShiftWorks`) từ `3.05s` xuống **`0.24s`**.
- **Bổ sung Sheet thứ 9 `'SKYSOFT'` khi Xuất BC TỔNG HỢP — `ViewChecker.tsx`:**
  - Trong chức năng **Xuất BC TỔNG HỢP** (`handleExportBcTongHop` tại `src/components/ViewChecker.tsx`), bổ sung sheet thứ 9 tên **`SKYSOFT`** gồm 7 cột (`Số hiệu`, `Biển số`, `Tổng cuốc`, `KM có khách`, `KM rỗng`, `Tổng KM`, `Thành Tiền Đồng Hồ`).
  - Tổng hợp theo từng phương tiện từ toàn bộ danh sách cuốc xe đồng hồ thô trong ca (bao gồm cả dữ liệu user import và nhập tay, tính tất cả các cuốc xe kể cả cuốc xe trừ).
- **Tách cột "Truy thu HĐ đi chưa đủ Km đăng ký" & Bộ lọc nhanh trên Tab Hợp Đồng (`hop-dong-tour`):**
  - **Nghiệp vụ**: Khi hợp đồng đã dò khớp hợp lệ (`!isResetThamChieu && daDoDuoc = 1`) có `giaHopDongGoc > thanhTienDongHo > 0` (ví dụ HĐ đăng ký `40km = 340.000 đ` gán vào cuốc đồng hồ `30km = 300.000 đ`), khoản chênh lệch `+40.000 đ` (`giaHopDongGoc - thanhTienDongHo`) được hiển thị riêng ở cột **`Truy thu HĐ đi chưa đủ Km đăng ký`** (`sortKey="truyThuChuaDuKm"`, kèm badge số km thiếu như `-10km`), tách biệt với cột **`Truy Thu Thực Thu`** (`tienTruyThuChenhLech`: chênh lệch khi Thực thu LX nhập > Doanh thu tính toán).
  - **Bộ lọc nhanh**: Nút lọc **`Truy thu HĐ đi chưa đủ Km đăng ký ({soHopDongChuaDuKm})`** ngay cạnh nút `ĐK trễ > 10p` trên thanh công cụ tab Hợp Đồng (`chuaDuKm=CHUA_DU_KM` trong `/api/checker`).
  - **Bảo toàn công thức**: Tổng `Doanh Thu HĐ` và Mục 31 (`TRUY THU THỰC THU`) trên bảng `Tổng Hợp Doanh Thu` (`tongHopDoanhThuService.ts`) giữ nguyên 100%.
