/**
 * Bộ chuyển đổi chuẩn hóa toàn bộ mã trạng thái trong hệ thống sang Tiếng Việt 100%
 * kèm Hệ màu Ngữ nghĩa 5 cấp chuẩn Tập đoàn Nam Thắng (Taxi Điện).
 * Đảm bảo các bảng, nhãn, bộ lọc không hiển thị từ tiếng Anh hoặc mã enum kỹ thuật.
 */

export type SemanticStatusTier = "success" | "warning" | "danger" | "ev" | "neutral";

const STATUS_MAP: Record<string, string> = {
  // Phương tiện & Chung
  ACTIVE: "Đang hoạt động",
  HOAT_DONG: "Đang hoạt động",
  DANG_HOAT_DONG: "Đang hoạt động",
  INACTIVE: "Ngừng hoạt động",
  NGUNG_HOAT_DONG: "Ngừng hoạt động",
  MAINTENANCE: "Đang bảo dưỡng",
  BAO_DUONG: "Đang bảo dưỡng",
  REPAIR: "Đang sửa chữa",
  SUA_CHUA: "Đang sửa chữa",
  DISPOSED: "Đã thanh lý",
  THANH_LY: "Đã thanh lý",

  // Nhiên liệu
  XANG: "Xe xăng",
  DIEN: "Xe điện",
  "XĂNG": "Xe xăng",
  "ĐIỆN": "Xe điện",
  "Điện": "Xe điện",
  "Xăng": "Xe xăng",
  "Dầu": "Xe dầu",
  "HYBRID": "Xe Hybrid",

  // Nhân viên lái xe
  DANG_LAM_VIEC: "Đang làm việc",
  RESIGNED: "Đã nghỉ việc",
  DA_NGHI_VIEC: "Đã nghỉ việc",
  ON_LEAVE: "Nghỉ phép",
  NGHI_PHEP: "Nghỉ phép",
  PROBATION: "Thử việc",
  THU_VIEC: "Thử việc",
  TAM_DINH_CHI: "Tạm đình chỉ",

  // Hợp đồng
  DRAFT: "Bản nháp",
  BAN_NHAP: "Bản nháp",
  HIEU_LUC: "Đang hiệu lực",
  DANG_HIEU_LUC: "Đang hiệu lực",
  SUSPENDED: "Tạm dừng",
  TAM_DUNG: "Tạm dừng",
  TAM_NGHI: "Tạm nghỉ",
  EXPIRED: "Hết hạn",
  HET_HAN: "Hết hạn",
  TERMINATED: "Đã chấm dứt",
  CHAM_DUT: "Đã chấm dứt",
  DA_CHAM_DUT: "Đã chấm dứt",
  CANCELLED: "Đã hủy",
  DA_HUY: "Đã hủy",
  HUY: "Đã hủy",

  // Trạng thái kinh doanh hợp đồng
  DANG_KINH_DOANH: "Đang kinh doanh",
  NGUNG_KINH_DOANH: "Ngừng kinh doanh",
  CHO_KINH_DOANH: "Chờ kinh doanh",

  // Ca hoạt động
  DANG_CHAY: "Đang chạy ca",
  RUNNING: "Đang chạy ca",
  DA_TRA_CA: "Đã trả ca",
  KET_THUC: "Đã kết thúc",
  DA_KET_THUC: "Đã kết thúc",
  ENDED: "Đã kết thúc",

  // Bảo dưỡng & Sửa chữa
  COMPLETED: "Hoàn thành",
  HOAN_THANH: "Hoàn thành",
  DA_HOAN_THANH: "Đã hoàn thành",
  IN_PROGRESS: "Đang thực hiện",
  DANG_THUC_HIEN: "Đang thực hiện",
  DANG_SUA_CHUA: "Đang sửa chữa",
  PENDING: "Chờ xử lý",
  CHO_XU_LY: "Chờ xử lý",

  // Niêm phong chì
  DANG_NIEM: "Đang niêm phong",
  DANG_NIEM_PHONG: "Đang niêm phong",
  SEALED: "Đang niêm phong",
  DA_GO: "Đã gỡ niêm",
  GO_NIEM: "Đã gỡ niêm",
  UNSEALED: "Đã gỡ niêm",
  HIEN_HANH: "Hiện hành",
  LICH_SU: "Lịch sử",

  // Thanh toán
  HOAN_TAT: "Hoàn tất",
  PAID: "Đã thanh toán",
  DA_THANH_TOAN: "Đã thanh toán",
  CHO_THANH_TOAN: "Chờ thanh toán",
  CHUA_HOAN_THANH: "Chưa hoàn thành",
  THAT_BAI: "Thất bại",
  FAILED: "Thất bại",

  // Nguồn ODO
  MANUAL: "Nhập thủ công",
  THU_CONG: "Nhập thủ công",
  GPS: "Đồng bộ GPS",
  SKYSOFT_GPS: "GPS Skysoft",
  SHIFT: "Từ ca xe",
  CA_XE: "Từ ca xe",

  // Kiểm toán
  CREATE: "Tạo mới",
  UPDATE: "Cập nhật",
  DELETE: "Xóa",
  SOFT_DELETE: "Xóa tạm",
  RESTORE: "Khôi phục",
  TRANSITION: "Đổi trạng thái",
};

/**
 * Nhãn hiển thị riêng cho nguồn cập nhật ODO (tránh nhầm BAO_DUONG với trạng thái xe).
 */
export function nhanNguonOdo(nguon: string | null | undefined): string {
  if (!nguon) return "—";
  const s = String(nguon).trim().toUpperCase();
  if (s === "THU_CONG" || s === "MANUAL") return "Nhập thủ công";
  if (s === "SKYSOFT_GPS" || s === "GPS") return "GPS Skysoft";
  if (s === "BAO_DUONG" || s === "MAINTENANCE") return "Tại xưởng";
  if (s === "CA_XE" || s === "SHIFT") return "Ca xe";
  return toVietnameseStatus(nguon);
}

/**
 * Trả về chuỗi Tiếng Việt chuẩn hóa cho bất kỳ mã trạng thái nào.
 */
export function toVietnameseStatus(status: string | null | undefined): string {
  if (!status) return "—";
  const trimmed = String(status).trim();
  if (STATUS_MAP[trimmed]) return STATUS_MAP[trimmed];
  const upper = trimmed.toUpperCase();
  if (STATUS_MAP[upper]) return STATUS_MAP[upper];

  return trimmed.replace(/_/g, " ");
}

/**
 * Bảng class 5 cấp màu ngữ nghĩa chuẩn Tập đoàn Nam Thắng (Taxi Điện)
 */
export const SEMANTIC_TIER_STYLES: Record<
  SemanticStatusTier,
  { badgeClass: string; dotClass: string }
> = {
  success: {
    badgeClass: "bg-[#DCFCE7] text-[#15803D] border-[#86EFAC]",
    dotClass: "bg-[#16A34A]",
  },
  warning: {
    badgeClass: "bg-[#FEF3C7] text-[#B45309] border-[#FDE68A]",
    dotClass: "bg-[#D97706]",
  },
  danger: {
    badgeClass: "bg-[#FEE2E2] text-[#B91C1C] border-[#FECACA]",
    dotClass: "bg-[#DC2626]",
  },
  ev: {
    badgeClass: "bg-[#E0F2FE] text-[#0369A1] border-[#BAE6FD]",
    dotClass: "bg-[#0288D1]",
  },
  neutral: {
    badgeClass: "bg-[#F1F5F9] text-[#475569] border-[#E2E8F0]",
    dotClass: "bg-[#64748B]",
  },
};

/**
 * Xác định style màu sắc 5 cấp hiển thị phù hợp theo trạng thái nghiệp vụ.
 */
export function getStatusStyle(status: string | null | undefined): {
  badgeClass: string;
  dotClass: string;
  tier: SemanticStatusTier;
} {
  const s = String(status || "").toUpperCase();

  // 1. Nhóm Xanh lá (#16A34A - Success: Hoạt động / Đang chạy / Đang hiệu lực / Hoàn thành)
  if (
    s.includes("ACTIVE") ||
    s.includes("HOAT_DONG") ||
    s.includes("DANG_LAM_VIEC") ||
    s.includes("COMPLETED") ||
    s.includes("HOAN_THANH") ||
    s.includes("HOAN_TAT") ||
    s.includes("HIEN_HANH") ||
    s.includes("HIEU_LUC") ||
    s.includes("DANG_NIEM") ||
    s.includes("SEALED") ||
    s.includes("PAID") ||
    s.includes("DA_THANH_TOAN") ||
    s.includes("KÝ MỚI") ||
    s.includes("ĐANG KINH DOANH") ||
    s.includes("DANG_KINH_DOANH") ||
    s.includes("CREATE")
  ) {
    return { ...SEMANTIC_TIER_STYLES.success, tier: "success" };
  }

  // 2. Nhóm Xanh điện (#0288D1 - EV / Technical: Xe điện, Đồng bộ GPS, Đang chạy ca, Tái ký)
  if (
    s.includes("DIEN") ||
    s.includes("ĐIỆN") ||
    s.includes("GPS") ||
    s.includes("SKYSOFT") ||
    s.includes("TÁI KÝ") ||
    s.includes("DANG_CHAY") ||
    s.includes("IN_PROGRESS") ||
    s.includes("DANG_THUC_HIEN") ||
    s.includes("RUNNING") ||
    s.includes("UPDATE") ||
    s.includes("RESTORE")
  ) {
    return { ...SEMANTIC_TIER_STYLES.ev, tier: "ev" };
  }

  // 3. Nhóm Vàng hổ phách (#D97706 - Warning: Sắp hết hạn, Chờ xử lý, Tạm dừng, Thử việc, Bản nháp)
  if (
    s.includes("DRAFT") ||
    s.includes("BAN_NHAP") ||
    s.includes("PENDING") ||
    s.includes("CHO_") ||
    s.includes("CHỜ") ||
    s.includes("SUSPENDED") ||
    s.includes("TAM_") ||
    s.includes("TẠM") ||
    s.includes("ON_LEAVE") ||
    s.includes("NGHI_PHEP") ||
    s.includes("PROBATION") ||
    s.includes("THU_VIEC") ||
    s.includes("DỪNG KINH DOANH") ||
    s.includes("THU HỒI") ||
    s.includes("TRANSITION")
  ) {
    return { ...SEMANTIC_TIER_STYLES.warning, tier: "warning" };
  }

  // 4. Nhóm Đỏ (#DC2626 - Danger: Quá hạn, Sự cố, Đang sửa chữa/bảo dưỡng nằm xưởng, Đã hủy, Xóa)
  if (
    s.includes("MAINTENANCE") ||
    s.includes("BAO_DUONG") ||
    s.includes("REPAIR") ||
    s.includes("SUA_CHUA") ||
    s.includes("KẾT THÚC HỢP ĐỒNG") ||
    s.includes("THANH LÝ") ||
    s.includes("THANH_LY") ||
    s.includes("DISPOSED") ||
    s.includes("TERMINATED") ||
    s.includes("CHAM_DUT") ||
    s.includes("EXPIRED") ||
    s.includes("HET_HAN") ||
    s.includes("HẾT HẠN") ||
    s.includes("RESIGNED") ||
    s.includes("NGHI_VIEC") ||
    s.includes("CANCEL") ||
    s.includes("HUY") ||
    s.includes("FAIL") ||
    s.includes("THAT_BAI") ||
    s.includes("DELETE")
  ) {
    return { ...SEMANTIC_TIER_STYLES.danger, tier: "danger" };
  }

  // 5. Nhóm Xám trung tính (#64748B - Neutral: Xuống ca, Trong kho, Xe công ty, Lịch sử)
  return { ...SEMANTIC_TIER_STYLES.neutral, tier: "neutral" };
}
