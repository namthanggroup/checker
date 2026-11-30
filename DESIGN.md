---
name: "Nam Thắng Group — Eco-Industrial Mobility Design System"
description: "Hệ thống Thiết kế Doanh nghiệp (Impeccable Operate Mode + 12-Pillar Standard) cho hệ sinh thái Taxi Điện, Xe Máy Điện & Vận tải Tập đoàn Nam Thắng."
colors:
  brand-primary: "#8BC34A"
  brand-hover: "#7CB342"
  brand-active: "#689F38"
  brand-deep-forest: "#2E7D32"
  brand-on-primary: "#0F1F0E"
  brand-tint-row: "#F1F8E9"
  ev-technical-cyan: "#0288D1"
  ev-surface-tint: "#E0F2FE"
  ev-border: "#BAE6FD"
  ev-text: "#0369A1"
  status-success: "#16A34A"
  status-warning: "#D97706"
  status-danger: "#DC2626"
  status-neutral: "#64748B"
  surface-canvas: "#F8FAFC"
  surface-card: "#FFFFFF"
  border-subtle: "#E2E8F0"
  border-control: "#CBD5E1"
  ink-primary: "#0F172A"
  ink-secondary: "#475569"
  ink-muted: "#64748B"
typography:
  display:
    fontFamily: "Plus Jakarta Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 800
    lineHeight: "2.25rem"
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Plus Jakarta Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 700
    lineHeight: "1.875rem"
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Plus Jakarta Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: "1.625rem"
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Plus Jakarta Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.25rem"
  label:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Consolas, monospace"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: "1.125rem"
rounded:
  md: "6px"
  lg: "8px"
  xl: "12px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
components:
  button-primary:
    backgroundColor: "{colors.brand-primary}"
    textColor: "{colors.brand-on-primary}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 14px"
  button-primary-hover:
    backgroundColor: "{colors.brand-hover}"
  button-secondary:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 14px"
  button-ev:
    backgroundColor: "{colors.ev-surface-tint}"
    textColor: "{colors.ev-text}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 14px"
  input-control:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 12px"
  plate-badge:
    backgroundColor: "#F1F5F9"
    textColor: "{colors.ink-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "2px 8px"
---

# Design System: Nam Thắng Group — Eco-Industrial Mobility

## Overview

**Creative North Star: "The Eco-Industrial Dispatch Deck"**

Hệ thống thiết kế kết hợp triết lý **`Operate` Mode** và **Craft Floor** của **Impeccable (`pbakaus/impeccable`)** với **12 Nhóm Chuẩn Hóa Doanh Nghiệp** của **Tập đoàn Nam Thắng**. Giao diện được thiết kế chuyên biệt cho điều độ viên taxi điện, kế toán hợp đồng, quản lý kho xe (VIN) và kỹ thuật viên xưởng làm việc liên tục trên bảng dữ liệu mật độ cao dưới ánh sáng văn phòng chuẩn Light Mode.

Trên bề mặt `Operate`, công cụ phải hòa làm một với tác vụ: độ tương phản cao, cấu trúc bảng sạch sẽ không có nút bấm gây nhiễu trên từng dòng, mọi trường chọn (`Dropdown`) đều có thanh tìm kiếm nhanh qua Portal, và nhấp đúp (`Double-click`) vào dòng để mở Modal **View Detail** chứa toàn bộ các nút chức năng nghiệp vụ.

**Key Characteristics:**
- **Operate Mode Precision:** Ưu tiên tốc độ đọc quét (scanability), mật độ thông tin cao, không dùng hiệu ứng trang trí rườm rà.
- **Ecological Brand Identity:** Phối hợp xanh lá Nam Thắng (`#8BC34A`, `#2E7D32`) với xanh Cyan công nghệ xe điện (`#0288D1`).
- **Zero-Slop Craft Floor:** Chỉ dùng 1 icon SVG duy nhất trên mỗi nhãn/nút (cấm ghép Emoji), cấm lồng Card trong Card, cấm chữ trắng trên nền `#8BC34A`.
- **Progressive Disclosure (`Double-click` Row $\rightarrow$ View Detail):** Giữ bảng dữ liệu tinh gọn, đưa các nút chức năng nghiệp vụ vào bên trong Modal Xem Chi Tiết.

## Colors

Bảng màu cân bằng giữa nhận diện thương hiệu năng lượng xanh và hệ thống 5 cấp màu trạng thái vận hành.

### Primary
- **Nam Thắng Eco Lime** (`#8BC34A`): Màu chủ đạo cho nút hành động chính (`Primary Button`), mục menu đang chọn trên Sidebar và thanh viền đỉnh `3px` (`Top Accent Bar`) của Modal. Hover: `#7CB342`, Active: `#689F38`.
- **Deep Carbon On-Lime** (`#0F1F0E`): Màu chữ tối bắt buộc trên nền `#8BC34A` để đạt tương phản chuẩn WCAG AAA.

### Secondary
- **Deep Forest Green** (`#2E7D32`): Dùng cho tên ứng dụng phụ dưới dòng `NAM THẮNG GROUP`, gạch chân tab đang chọn (`2px solid #2E7D32`), mã đơn/hợp đồng nổi bật và caret nhập liệu.
- **Soft Meadow Row Tint** (`#F1F8E9`): Nền xanh nhạt khi di chuột (`hover`) lên dòng dữ liệu trong bảng hoặc mục đang chọn trong `<SearchableSelect />`.

### Tertiary
- **EV Technical Cyan** (`#0288D1`, nền `#E0F2FE`, viền `#BAE6FD`, chữ `#0369A1`): Dành riêng cho ngữ cảnh Xe điện, Pin LFP, Đồng bộ ODO/GPS Skysoft, Kiểm tra kỹ thuật PDI và Thiết bị ngoại vi.

### Neutral
- **Cool Slate Canvas** (`#F8FAFC`): Nền tổng thể của vùng làm việc chính, header bảng và footer cố định của Modal.
- **Pure Surface Card** (`#FFFFFF`): Nền của thẻ KPI, bảng dữ liệu, ô nhập liệu và khung Modal.
- **Subtle Structural Border** (`#E2E8F0`) & **Control Border** (`#CBD5E1`): Đường kẻ phân tách khu vực và viền chuẩn của Input / `SearchableSelect`.
- **Deep Slate Ink** (`#0F172A`), **Secondary Slate** (`#475569`), **Muted Slate** (`#64748B`): Phân cấp chữ chính, chữ phụ và nhãn gợi ý.

### Named Rules
**The Carbon-On-Lime Rule.** Mọi bề mặt mang nền xanh `#8BC34A` bắt buộc sử dụng chữ tối `#0F1F0E` (`font-semibold`). Tuyệt đối cấm sử dụng chữ trắng (`#FFFFFF`) trên nền `#8BC34A`.

**The 5-Tier Semantic Discipline Rule.** Toàn bộ trạng thái nghiệp vụ phải quy về đúng 5 cấp màu ngữ nghĩa: `success` (`#16A34A`), `warning` (`#D97706`), `danger` (`#DC2626`), `ev` (`#0288D1`), và `neutral` (`#64748B`).

## Typography

**Display & UI Font:** `Plus Jakarta Sans` (Weights: 400, 500, 600, 700, 800)
**Telemetry & Identifier Mono Font:** `JetBrains Mono` (Weights: 500, 600, 700, `font-variant-numeric: tabular-nums`)

**Character:** Sắc nét, hiện đại, sử dụng thang cỡ chữ cố định (`fixed scale`) chuẩn `Operate` Mode của Impeccable thay vì `clamp()` co giãn, kết hợp các cột số liệu và định danh căn thẳng hàng tuyệt đối theo chiều dọc.

### Hierarchy
- **Display / KPI Metric** (`800`, `28px`, `36px`): Con số thống kê chính trên thẻ KPI.
- **Headline / Page Title H1** (`700`, `22px–24px`, `30px`): Tiêu đề chính của từng phân hệ.
- **Title / Modal Header H2–H3** (`700`, `18px`, `26px`): Tiêu đề của `<ModalShell>` và các khối nghiệp vụ lớn.
- **Body / Form Control** (`400–500`, `14px`, `20px`): Chữ nội dung chuẩn, Input, `SearchableSelect`, Button.
- **Table Cell** (`400–600`, `13px`, `18px`): Dữ liệu trong ô bảng danh sách.
- **Label / Table Header / Badge** (`600`, `11px–12px`, `16px`, uppercase cho Table Header): Tiêu đề cột bảng, nhãn trường form và `StatusBadge`.

### Named Rules
**The Tabular Telemetry Rule.** Bắt buộc áp dụng `font-mono` (`JetBrains Mono` với `tabular-nums`) cho Biển kiểm soát (`68A-100.81`), Số tài, Số khung (VIN), Số máy, Số Serial Pin, Số ODO, Mã hợp đồng/đơn hàng, Số tiền (`VNĐ`) và Thời gian.

**The No-Eyebrow Rule.** Theo chuẩn Impeccable Craft Floor, không đặt dòng chữ nhỏ trang trí (kicker/eyebrow) phía trên các tiêu đề `H1/H2/H3`; để tiêu đề tự mang sức nặng phân cấp.

## Layout

- **Full-Width Operate Canvas:** Vùng làm việc chính trải rộng toàn màn hình (`w-full px-4 sm:px-5 lg:px-6 py-5`), không bó hẹp `max-w-7xl mx-auto` để hiển thị trọn vẹn các bảng dữ liệu nhiều cột.
- **Collapsible Sidebar (`256px` $\leftrightarrow$ `72px`):** Cố định bên trái trên Desktop, có nút thu gọn xuống `72px` và chuyển thành Drawer trượt trên Mobile (`<1024px`).
- **Sticky Header (`64px` / `h-16`):** Cố định trên cùng (`sticky top-0 z-30`), hiển thị tên phân hệ hiện tại, cửa hàng/chi nhánh đang làm việc và trạng thái hệ thống.

## Elevation & Depth

Hệ thống ưu tiên bề mặt phẳng sắc nét (**Flat-By-Default**) phân tách bằng viền `1px solid #E2E8F0` và tầng nền xám nhạt `#F8FAFC`, chỉ sử dụng đổ bóng có độ lệch dọc mềm khi phần tử nổi lên trên bề mặt (Dropdown Portal, Toast, Modal).

### Shadow Vocabulary
- **Card / Table Rest (`shadow-2xs`):** `0 1px 2px rgba(15, 23, 42, 0.04)` kết hợp viền `#E2E8F0`.
- **Floating Portal Dropdown (`shadow-xl`):** `0 12px 28px -6px rgba(15, 23, 42, 0.14)` cho `<SearchableSelect />`.
- **Enterprise Modal (`shadow-2xl`):** `0 24px 48px -12px rgba(15, 23, 42, 0.22)` kết hợp nền mờ `bg-slate-900/55 backdrop-blur-[2px]`.

### Named Rules
**The No-Nested-Card Rule.** Tuyệt đối không lồng Card có đổ bóng bên trong một Card khác. Khi cần nhóm thông tin bên trong Card hoặc Modal, sử dụng khung nền phẳng `bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-4`.

## Shapes

- **Controls & Badges (`6px` / `rounded-md`):** Button, `.nt-input`, `SearchableSelect`, `StatusBadge`, `.nt-plate-badge`.
- **Containers & Portals (`8px` / `rounded-lg`):** Thẻ KPI, Khung bảng dữ liệu, `AlertBanner`, Toast, Menu xổ xuống của `SearchableSelect`.
- **Modals (`12px` / `rounded-xl`):** `<ModalShell />` và `<ConfirmDialog />` với thanh viền đỉnh `3px` (`Top Accent Bar`).

## Components

### BrandLogo (`<BrandLogo />`)
- Khóa cứng tỉ lệ khung hình **Ngang `9X` : Cao `5.8X`** (`aspect-[90/58]`), dòng 1 `NAM THẮNG GROUP` in hoa đậm, dòng 2 tên ứng dụng màu `#2E7D32`.

### Buttons (`<Button />`)
- Chiều cao chuẩn `36px` (`h-9`), bo góc `6px` (`rounded-md`), chữ không xuống dòng (`whitespace-nowrap`).
- **The Single-Icon Rule:** Chỉ sử dụng **1 icon SVG duy nhất** (`leftIcon` hoặc `rightIcon` từ `lucide-react`). Cấm chèn thêm Emoji (`📊`, `➕`, `🔍`...) vào trong nhãn nút.

### Searchable Dropdown (`<SearchableSelect />`)
- **Bắt buộc cho 100% trường có Dropdown** trong Form và Thanh bộ lọc (thay thế hoàn toàn thẻ `<select>` thuần).
- Kết xuất qua `createPortal(..., document.body)` (`z-index: 10050`) để thoát khỏi mọi khung `overflow: hidden/auto` của Modal hoặc Bảng.
- Tích hợp sẵn **thanh tìm kiếm nhanh (Search Input)** cố định ở đầu menu xổ xuống, hỗ trợ lọc tức thì theo **Tiếng Việt có dấu & không dấu** (`removeVietnameseTones`), hiển thị `subLabel`, `badge`, phím tắt `↑↓` / `Enter` / `Esc` và thuộc tính `required`.

### Data Tables & Double-Click View Detail (`DataTable` + `<ModalShell />`)
- **The Double-Click Progressive Disclosure Rule:**
  - Mọi dòng (`<tr>`) trong bảng dữ liệu bắt buộc hỗ trợ `onDoubleClick={() => setRecordXemChiTiet(row)}` kèm hiệu ứng `hover:bg-[#F1F8E9]/60 transition-colors cursor-pointer select-none` và dòng hướng dẫn dưới tiêu đề trang.
  - **Đưa các nút chức năng vào trong Modal View Detail:** Bảng danh sách giữ tinh gọn (không dàn trải nhiều nút chức năng trên từng dòng). Khi người dùng nhấp đúp vào dòng, mở `<ModalShell>` hiển thị chi tiết bản ghi ở phần `body` và đặt toàn bộ các nút chức năng nghiệp vụ tương ứng ở phần `footer` cố định (Sticky Footer).

### Modals (`<ModalShell />`)
- Cấu trúc 4 phần khóa cứng: `Top Accent Bar (3px)` + `Sticky Header` (tối đa 1 icon bên trái) + `Scrollable Body` + `Sticky Footer`.

## Do's and Don'ts

### Do:
- **Do** sử dụng `<SearchableSelect />` có thanh Search tìm nhanh Tiếng Việt không dấu cho mọi trường chọn (Dropdown) trong Form và Thanh bộ lọc.
- **Do** gắn `onDoubleClick` vào mọi dòng bảng dữ liệu để mở Modal **View Detail**, và đặt các nút chức năng nghiệp vụ bên trong Modal View Detail đó.
- **Do** bọc `.nt-input` trong `@layer components` tại `globals.css` để các lớp tiện ích như `pl-9` (ô tìm kiếm có icon kính lúp) hoạt động chuẩn xác, không đè chữ.
- **Do** áp dụng `font-mono` (`JetBrains Mono`) cho toàn bộ Biển số, Số khung (VIN), Số máy, ODO, Mã đơn/HĐ và Số tiền.

### Don't:
- **Don't** gắn 2 icon trên cùng một Label, Button hoặc Header Modal (tuyệt đối cấm ghép cả icon SVG `lucide-react` lẫn Emoji như `📊 Xuất Excel`).
- **Don't** dùng thẻ `<select>` thuần của HTML không có thanh tìm kiếm.
- **Don't** nhồi nhét hàng loạt nút chức năng lên từng dòng của bảng danh sách gây rối mắt và quá tải nhận thức (vượt quá giới hạn 4 mục của Miller's Law).
- **Don't** dùng chữ trắng (`text-white`) trên nền xanh `#8BC34A`, hoặc dùng `window.alert()` / `window.confirm()` / `window.prompt()`.
