/**
 * Tự động nhận diện quy ước dấu phân cách hàng nghìn / thập phân của cột tiền tệ
 * khi Import / Đồng bộ Báo cáo Cuốc Khách (ví dụ: file định dạng #,##0.000 xuất "317,000.000"
 * và "242.000" — dấu '.' là dấu thập phân chứ không phải hàng nghìn tiếng Việt).
 *
 * Chỉ kích hoạt từ ca kinh doanh 2026-12-22 trở đi để bảo toàn 100% số liệu
 * của ca hiện tại (2026-12-21) và các ca lịch sử trước đó.
 */

export const CK_SMART_CURRENCY_FROM_CA = '2026-12-22';

export function normalizeShiftDateIso(dateStr?: string | null): string {
  if (!dateStr) return '';
  const s = String(dateStr).trim();
  if (!s) return '';
  const mIso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (mIso) {
    return `${mIso[1]}-${mIso[2].padStart(2, '0')}-${mIso[3].padStart(2, '0')}`;
  }
  const mVn = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (mVn) {
    return `${mVn[3]}-${mVn[2].padStart(2, '0')}-${mVn[1].padStart(2, '0')}`;
  }
  return '';
}

export function inferShiftDateFromDateTimeText(dtVal: any): string {
  if (!dtVal) return '';
  const s = String(dtVal).trim();
  const mVnDt = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+(\d{1,2}):(\d{1,2}))?/);
  if (mVnDt) {
    const day = parseInt(mVnDt[1], 10);
    const month = parseInt(mVnDt[2], 10) - 1;
    const year = parseInt(mVnDt[3], 10);
    const hour = mVnDt[4] ? parseInt(mVnDt[4], 10) : 12;
    const min = mVnDt[5] ? parseInt(mVnDt[5], 10) : 0;
    const shifted = new Date(Date.UTC(year, month, day, hour, min, 0) - 5 * 3600 * 1000);
    if (!isNaN(shifted.getTime())) {
      return shifted.toISOString().slice(0, 10);
    }
  }
  const mIsoDt = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2}))?/);
  if (mIsoDt) {
    const year = parseInt(mIsoDt[1], 10);
    const month = parseInt(mIsoDt[2], 10) - 1;
    const day = parseInt(mIsoDt[3], 10);
    const hour = mIsoDt[4] ? parseInt(mIsoDt[4], 10) : 12;
    const min = mIsoDt[5] ? parseInt(mIsoDt[5], 10) : 0;
    const shifted = new Date(Date.UTC(year, month, day, hour, min, 0) - 5 * 3600 * 1000);
    if (!isNaN(shifted.getTime())) {
      return shifted.toISOString().slice(0, 10);
    }
  }
  return '';
}

export function isSmartCurrencyShift(ngayDoiSoat?: string | null): boolean {
  const iso = normalizeShiftDateIso(ngayDoiSoat);
  return Boolean(iso && iso >= CK_SMART_CURRENCY_FROM_CA);
}

export function isCurrencyHeaderName(header?: string | null): boolean {
  if (!header) return false;
  const hNoTone = String(header)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
  return (
    hNoTone.includes('thuc thu') ||
    hNoTone === 'thucthu' ||
    hNoTone.includes('thanh tien') ||
    hNoTone === 'thanhtien' ||
    hNoTone.includes('phi cho') ||
    hNoTone === 'phicho' ||
    hNoTone.includes('doanh thu') ||
    hNoTone === 'doanhthu' ||
    hNoTone.includes('so tien') ||
    hNoTone === 'sotien'
  );
}

/**
 * Quét tập mẫu giá trị chuỗi của cột tiền để phát hiện chuẩn Anh/Mỹ:
 * ',' là phân cách hàng nghìn và '.' là dấu thập phân (ví dụ: "317,000.000", "25,000", "1,424,500.00").
 */
export function detectEnglishDecimalDotFromSamples(samples: any[]): boolean {
  if (!Array.isArray(samples) || samples.length === 0) return false;
  let enSignals = 0;
  let vnSignals = 0;

  for (let i = 0; i < samples.length; i++) {
    const raw = samples[i];
    if (typeof raw !== 'string') continue;
    const str = raw.trim().replace(/[^\d.,\-]/g, '');
    if (!str) continue;

    const hasDot = str.includes('.');
    const hasComma = str.includes(',');

    if (hasDot && hasComma) {
      if (str.lastIndexOf('.') > str.lastIndexOf(',')) {
        // Ví dụ: "317,000.000" -> chắc chắn '.' là dấu thập phân
        enSignals += 2;
      } else {
        // Ví dụ: "317.000,00" -> chắc chắn '.' là phân cách hàng nghìn VN
        vnSignals += 2;
      }
    } else if (hasComma && !hasDot) {
      // Ví dụ: "317,000" hoặc "1,424,500" -> ',' là phân cách hàng nghìn chuẩn Anh/Mỹ
      if (/^-?\d{1,3}(?:,\d{3})+$/.test(str)) {
        enSignals += 1;
      }
    } else if (hasDot && !hasComma) {
      // Ví dụ: "1.424.500" (từ 2 dấu chấm trở lên) -> chắc chắn '.' là phân cách hàng nghìn VN
      if (/^-?\d{1,3}(?:\.\d{3}){2,}$/.test(str)) {
        vnSignals += 2;
      }
    }
  }

  return enSignals > 0 && enSignals > vnSignals;
}

export function detectBatchCurrencyDotIsDecimal(
  rows: any[],
  ngayDoiSoat?: string | null
): boolean {
  if (!Array.isArray(rows) || rows.length === 0) return false;

  let effectiveShift = normalizeShiftDateIso(ngayDoiSoat);
  if (!effectiveShift) {
    const r0 = rows[0] || {};
    const dtCandidate =
      r0['Bắt đầu'] ??
      r0['batDau'] ??
      r0['Thời gian bắt đầu'] ??
      r0['Giờ Đón'] ??
      r0['thoiGianTao'];
    effectiveShift = inferShiftDateFromDateTimeText(dtCandidate);
  }

  if (!isSmartCurrencyShift(effectiveShift)) return false;

  const samples: string[] = [];
  const limit = Math.min(rows.length, 600);
  for (let i = 0; i < limit; i++) {
    const r = rows[i];
    if (!r || typeof r !== 'object') continue;
    if (r.__wsDotIsDecimal === true) return true;
    for (const k of Object.keys(r)) {
      if (isCurrencyHeaderName(k) && typeof r[k] === 'string') {
        samples.push(r[k]);
      }
    }
  }

  return detectEnglishDecimalDotFromSamples(samples);
}

export function parseSmartVNCurrency(val: any, dotIsDecimal = false): number {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') {
    return isNaN(val) ? 0 : Math.round(val);
  }
  let str = String(val).trim().replace(/[^\d.,\-]/g, '');
  if (!str) return 0;

  if (str.includes('.') && str.includes(',')) {
    const lastDot = str.lastIndexOf('.');
    const lastComma = str.lastIndexOf(',');
    if (lastDot > lastComma) {
      str = str.replace(/,/g, '');
      return Math.round(parseFloat(str) || 0);
    } else {
      str = str.replace(/\./g, '').replace(',', '.');
      return Math.round(parseFloat(str) || 0);
    }
  }

  if (str.includes(',')) {
    str = str.replace(/,/g, '');
    return Math.round(parseFloat(str) || 0);
  }

  if (str.includes('.')) {
    const parts = str.split('.');
    if (dotIsDecimal && parts.length === 2) {
      // Cột tiền của file đã xác định dùng '.' làm dấu thập phân (ví dụ "242.000" -> 242)
      return Math.round(parseFloat(str) || 0);
    }
    if (parts.length > 2 || (parts[1] && parts[1].length === 3)) {
      str = str.replace(/\./g, '');
      return Math.round(parseFloat(str) || 0);
    }
    return Math.round(parseFloat(str) || 0);
  }

  const num = parseFloat(str);
  return isNaN(num) ? 0 : Math.round(num);
}
