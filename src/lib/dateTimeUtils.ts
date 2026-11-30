/**
 * Tiện ích định dạng ngày giờ chuẩn Việt Nam (Asia/Ho_Chi_Minh - UTC+7)
 * Đảm bảo hiển thị chính xác ngày giờ khớp 100% với dữ liệu trong SQL Server,
 * không bị lệch múi giờ bất kể môi trường hệ điều hành hoặc browser client.
 */

export function formatDateTimeWithSecondsVN(val?: string | Date | null): string {
  if (!val) return '—';

  if (typeof val === 'string') {
    const s = val.trim();
    // 1. Dạng YYYY-MM-DD HH:mm:ss(.SSS) hoặc YYYY-MM-DDTHH:mm:ss(.SSS) (không có Z / không timezone offset)
    const mSql = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\.\d+)?$/);
    if (mSql) {
      const day = mSql[3].padStart(2, '0');
      const month = mSql[2].padStart(2, '0');
      const year = mSql[1];
      const hour = mSql[4].padStart(2, '0');
      const min = mSql[5].padStart(2, '0');
      const sec = (mSql[6] || '00').padStart(2, '0');
      return `${day}/${month}/${year} ${hour}:${min}:${sec}`;
    }

    // 1b. Dạng YYYY-MM-DD thuần
    const mDateOnly = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (mDateOnly) {
      const day = mDateOnly[3].padStart(2, '0');
      const month = mDateOnly[2].padStart(2, '0');
      const year = mDateOnly[1];
      return `${day}/${month}/${year} 00:00:00`;
    }

    // 2. Dạng DD/MM/YYYY HH:mm:ss
    const mVn = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
    if (mVn) {
      const day = mVn[1].padStart(2, '0');
      const month = mVn[2].padStart(2, '0');
      const year = mVn[3];
      const hour = (mVn[4] || '00').padStart(2, '0');
      const min = (mVn[5] || '00').padStart(2, '0');
      const sec = (mVn[6] || '00').padStart(2, '0');
      return `${day}/${month}/${year} ${hour}:${min}:${sec}`;
    }
  }

  try {
    const d = typeof val === 'string' ? new Date(val) : val;
    if (isNaN(d.getTime())) return String(val);
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(d);

    const get = (type: string) => parts.find(p => p.type === type)?.value || '00';
    return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}:${get('second')}`;
  } catch {
    return String(val);
  }
}

export function formatDateTimeVN(val?: string | Date | null): string {
  return formatDateTimeWithSecondsVN(val);
}

export function formatDateOnlyVN(val?: string | Date | null): string {
  if (!val) return '—';

  if (typeof val === 'string') {
    const s = val.trim();
    // 1. Dạng YYYY-MM-DD
    const mIso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (mIso && !s.includes('T') && !s.includes('Z')) {
      const day = mIso[3].padStart(2, '0');
      const month = mIso[2].padStart(2, '0');
      const year = mIso[1];
      return `${day}/${month}/${year}`;
    }

    // 2. Dạng DD/MM/YYYY
    const mVn = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (mVn) {
      const day = mVn[1].padStart(2, '0');
      const month = mVn[2].padStart(2, '0');
      const year = mVn[3];
      return `${day}/${month}/${year}`;
    }
  }

  try {
    const d = typeof val === 'string' ? new Date(val) : val;
    if (isNaN(d.getTime())) return String(val);
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(d);

    const get = (type: string) => parts.find(p => p.type === type)?.value || '00';
    return `${get('day')}/${get('month')}/${get('year')}`;
  } catch {
    return String(val);
  }
}

export function formatNumericInputVN(val?: string | number | null): string {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number') {
    if (isNaN(val)) return '';
    return Math.round(val).toLocaleString('vi-VN');
  }
  const s = String(val).trim();
  if (!s) return '';
  if (s === '-') return '-';
  const isNeg = s.startsWith('-');
  const digits = s.replace(/\D/g, '');
  if (!digits) return isNeg ? '-' : '';
  const num = Number(digits);
  if (isNaN(num)) return '';
  return (isNeg ? '-' : '') + num.toLocaleString('vi-VN');
}

export function parseNumericInputVN(raw: string, allowNegative = false): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const isNeg = allowNegative && s.startsWith('-');
  const digits = s.replace(/\D/g, '');
  if (!digits) return isNeg ? '-' : '';
  const cleanDigits = digits.replace(/^0+(?=\d)/, '');
  return (isNeg ? '-' : '') + cleanDigits;
}
