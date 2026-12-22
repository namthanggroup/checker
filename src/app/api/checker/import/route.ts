import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { CheckerTabType } from '@/types/checker';
import { dongBoTatCaCuocXeHopDong, capNhatTruyThuHopDongDaGhep } from '@/lib/checkerHopDongCalc';
import { dongBoTatCaCuocXeXanhSm } from '@/lib/checkerXanhSmCalc';
import { dongBoTatCaCuocXeApp } from '@/lib/checkerAppCalc';
import { dongBoTatCaCuocXeVnpay } from '@/lib/checkerVnpayCalc';
import { buildCompanyVehicleScopeSql } from '@/lib/autoMatchAllSources';
import { captureSkysoftGpsSnapshot } from '@/lib/skysoftSnapshot';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import {
  CK_STRICT_SECOND_MATCH_FROM_CA,
  buildStrict1To1CkDhMatchSql,
} from '@/lib/ckDhMatchSql';
import {
  detectBatchCurrencyDotIsDecimal,
  parseSmartVNCurrency,
} from '@/lib/ckCurrencyParse';
import {
  normalizeDriverCode,
  sqlNormalizeDriverCode,
} from '@/lib/driverCodeNormalizer';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

function parseVNKM(val: any): number {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : Number(val.toPrecision(12));
  let str = String(val).trim().replace(/[^\d.,\-]/g, '');
  if (!str) return 0;

  if (str.includes('.') && str.includes(',')) {
    const lastDot = str.lastIndexOf('.');
    const lastComma = str.lastIndexOf(',');
    if (lastDot > lastComma) {
      str = str.replace(/,/g, '');
    } else {
      str = str.replace(/\./g, '').replace(',', '.');
    }
  } else if (str.includes(',')) {
    str = str.replace(',', '.');
  }

  const num = parseFloat(str);
  return isNaN(num) ? 0 : Number(num.toPrecision(12));
}

function roundKm2(val: number): number {
  if (!val || isNaN(val)) return 0;
  return Math.round(Number(val.toPrecision(12)) * 100) / 100;
}

function parseVNCurrency(val: any): number {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : Math.round(val);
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
    if (parts.length > 2 || (parts[1] && parts[1].length === 3)) {
      str = str.replace(/\./g, '');
      return Math.round(parseFloat(str) || 0);
    }
    return Math.round(parseFloat(str) || 0);
  }

  const num = parseFloat(str);
  return isNaN(num) ? 0 : Math.round(num);
}

function parseVNNumber(val: any): number {
  return parseVNCurrency(val);
}

function parseVNMinute(val: any): number {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : Math.round(val);
  let str = String(val).trim().replace(/[^\d.,\-]/g, '');
  if (!str) return 0;
  str = str.replace(/,/g, '.');
  const num = parseFloat(str);
  return isNaN(num) ? 0 : Math.round(num);
}

function parseVNDateTime(val: any): Date | null {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  if (typeof val === 'number') {
    const utcMs = Math.round((val - 25569) * 86400) * 1000;
    const d = new Date(utcMs);
    return new Date(
      d.getUTCFullYear(),
      d.getUTCMonth(),
      d.getUTCDate(),
      d.getUTCHours(),
      d.getUTCMinutes(),
      d.getUTCSeconds()
    );
  }
  const str = String(val).trim();
  if (!str || str === '—' || str === '-') return null;

  // 0. Chuỗi ISO có hậu tố Z hoặc offset múi giờ (ví dụ: 2026-11-16T02:45:15.000Z) -> đổi chuẩn sang giờ Việt Nam (Asia/Ho_Chi_Minh)
  if (/^\d{4}-\d{2}-\d{2}T.*([Zz]|[+-]\d{2}:?\d{2})$/.test(str)) {
    const parsed = new Date(str);
    if (!isNaN(parsed.getTime())) {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).formatToParts(parsed);
      const get = (t: string) => parseInt(parts.find((p) => p.type === t)?.value || '0', 10);
      const hh = get('hour') === 24 ? 0 : get('hour');
      return new Date(get('year'), get('month') - 1, get('day'), hh, get('minute'), get('second'));
    }
  }

  // 1. DD/MM/YYYY hoặc DD-MM-YYYY (Chuẩn Việt Nam: ngày trước, tháng sau)
  const vnMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\s*(AM|PM))?)?$/i);
  if (vnMatch) {
    let day = parseInt(vnMatch[1], 10);
    let month = parseInt(vnMatch[2], 10) - 1;
    let year = parseInt(vnMatch[3], 10);
    if (year < 100) year += 2000;
    let hour = vnMatch[4] ? parseInt(vnMatch[4], 10) : 0;
    const min = vnMatch[5] ? parseInt(vnMatch[5], 10) : 0;
    const sec = vnMatch[6] ? parseInt(vnMatch[6], 10) : 0;
    const ampm = (vnMatch[7] || '').toUpperCase();
    if (ampm === 'PM' && hour < 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;

    // Nếu day <= 12 và month + 1 > 12 thì đây là MM/DD/YYYY
    if (day <= 12 && month + 1 > 12) {
      const temp = day;
      day = month + 1;
      month = temp - 1;
    }
    return new Date(year, month, day, hour, min, sec);
  }

  // 2. YYYY-MM-DD hoặc YYYY/MM/DD KHÔNG có Z / offset -> giữ nguyên giờ địa phương VN
  const isoMatch = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\.\d+)?)?$/);
  if (isoMatch) {
    const year = parseInt(isoMatch[1], 10);
    const month = parseInt(isoMatch[2], 10) - 1;
    const day = parseInt(isoMatch[3], 10);
    const hour = isoMatch[4] ? parseInt(isoMatch[4], 10) : 0;
    const min = isoMatch[5] ? parseInt(isoMatch[5], 10) : 0;
    const sec = isoMatch[6] ? parseInt(isoMatch[6], 10) : 0;
    return new Date(year, month, day, hour, min, sec);
  }

  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

function combineNgayGio(ngayVal: any, gioVal: any): Date | null {
  if (!ngayVal && !gioVal) return null;

  let year = 0, month = 0, day = 0;

  // 1. Parse date part
  if (typeof ngayVal === 'string') {
    const str = ngayVal.trim();
    const vnMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
    const isoMatch = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
    if (vnMatch) {
      day = parseInt(vnMatch[1], 10);
      month = parseInt(vnMatch[2], 10) - 1;
      year = parseInt(vnMatch[3], 10);
    } else if (isoMatch) {
      year = parseInt(isoMatch[1], 10);
      month = parseInt(isoMatch[2], 10) - 1;
      day = parseInt(isoMatch[3], 10);
    } else {
      const d = new Date(str);
      if (!isNaN(d.getTime())) {
        year = d.getFullYear();
        month = d.getMonth();
        day = d.getDate();
      }
    }
  } else if (ngayVal instanceof Date && !isNaN(ngayVal.getTime())) {
    year = ngayVal.getFullYear();
    month = ngayVal.getMonth();
    day = ngayVal.getDate();
  } else if (typeof ngayVal === 'number' && ngayVal > 30000) {
    const ms = (ngayVal - 25569) * 86400 * 1000;
    const d = new Date(ms);
    year = d.getUTCFullYear();
    month = d.getUTCMonth();
    day = d.getUTCDate();
  }

  if (!year) {
    const now = new Date();
    year = now.getFullYear();
    month = now.getMonth();
    day = now.getDate();
  }

  // 2. Parse time part
  let hour = 0, min = 0, sec = 0;
  if (gioVal !== undefined && gioVal !== null && gioVal !== '') {
    if (typeof gioVal === 'number' && gioVal < 1) {
      const totalSec = Math.round(gioVal * 86400);
      hour = Math.floor(totalSec / 3600);
      min = Math.floor((totalSec % 3600) / 60);
      sec = totalSec % 60;
    } else if (typeof gioVal === 'string') {
      const gStr = gioVal.trim();
      if (gStr.includes('T') && gStr.endsWith('Z')) {
        const d = new Date(gStr);
        if (!isNaN(d.getTime())) {
          hour = d.getHours();
          min = d.getMinutes();
          sec = d.getSeconds();
        }
      } else {
        const mTime = gStr.match(/(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/);
        if (mTime) {
          hour = parseInt(mTime[1], 10);
          min = parseInt(mTime[2], 10);
          sec = mTime[3] ? parseInt(mTime[3], 10) : 0;
        }
      }
    } else if (gioVal instanceof Date && !isNaN(gioVal.getTime())) {
      hour = gioVal.getHours();
      min = gioVal.getMinutes();
      sec = gioVal.getSeconds();
    }
  }

  return new Date(year, month, day, hour, min, sec);
}

function findVal(r: any, candidates: string[]): any {
  if (!r || typeof r !== 'object') return undefined;
  for (const c of candidates) {
    if (r[c] !== undefined && r[c] !== null && r[c] !== '') return r[c];
  }
  const rKeys = Object.keys(r);
  for (const c of candidates) {
    const cleanC = c.toLowerCase().replace(/[\s_.-]/g, '');
    for (const k of rKeys) {
      if (k.toLowerCase().replace(/[\s_.-]/g, '') === cleanC) {
        if (r[k] !== undefined && r[k] !== null && r[k] !== '') return r[k];
      }
    }
  }
  return undefined;
}

function formatSqlDateTime(d: Date | null): string | null {
  if (!d || isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function isHopDongRowOfCongTy(soTai?: string | null, khuVuc?: string | null, congTyId?: number | null): boolean {
  if (!congTyId) return true;
  const st = String(soTai || '').replace(/[-.\s]/g, '').toUpperCase();
  const kv = String(khuVuc || '').trim().toLowerCase();
  switch (Number(congTyId)) {
    case 1:
      return st.startsWith('AG') || (!st && kv.includes('an giang'));
    case 2:
      return st.startsWith('RG') || st.startsWith('KG') || st.startsWith('TH') || (!st && (kv.includes('rạch giá') || kv.includes('rach gia') || kv.includes('kiên giang') || kv.includes('kien giang')));
    case 3:
      return st.startsWith('VL') || st.startsWith('CT') || (!st && (kv.includes('vĩnh long') || kv.includes('vinh long') || kv.includes('cần thơ') || kv.includes('can tho')));
    case 4:
      return st.startsWith('BL') || st.startsWith('ST') || st.startsWith('HG') || st.startsWith('PLFBL') || st.startsWith('PLFST') || (!st && (kv.includes('bạc liêu') || kv.includes('bac lieu') || kv.includes('sóc trăng') || kv.includes('soc trang') || kv.includes('hậu giang') || kv.includes('hau giang')));
    case 5:
      return st.startsWith('CM') || /^\d+$/.test(st) || (!st && (kv.includes('cà mau') || kv.includes('ca mau')));
    case 6:
      return st.startsWith('PQ') || (!st && (kv.includes('phú quốc') || kv.includes('phu quoc')));
    default:
      return true;
  }
}

function buildCompanyHopDongSqlFilter(congTyId: number, prefix = ''): string {
  const st = `${prefix}soTai`;
  const kv = `${prefix}khuVuc`;
  const emptySt = `ISNULL(LTRIM(RTRIM(${st})), '') = ''`;
  switch (Number(congTyId)) {
    case 1:
      return `(${st} LIKE 'AG%' OR (${emptySt} AND ${kv} LIKE N'%An Giang%'))`;
    case 2:
      return `(${st} LIKE 'RG%' OR ${st} LIKE 'KG%' OR ${st} LIKE 'TH%' OR (${emptySt} AND (${kv} LIKE N'%Rạch Giá%' OR ${kv} LIKE N'%Kiên Giang%')))`;
    case 3:
      return `(${st} LIKE 'VL%' OR ${st} LIKE 'CT%' OR (${emptySt} AND (${kv} LIKE N'%Vĩnh Long%' OR ${kv} LIKE N'%Cần Thơ%')))`;
    case 4:
      return `(${st} LIKE 'BL%' OR ${st} LIKE 'ST%' OR ${st} LIKE 'HG%' OR ${st} LIKE 'PLFBL%' OR ${st} LIKE 'PLFST%' OR (${emptySt} AND (${kv} LIKE N'%Bạc Liêu%' OR ${kv} LIKE N'%Sóc Trăng%' OR ${kv} LIKE N'%Hậu Giang%')))`;
    case 5:
      return `(${st} LIKE 'CM%' OR (${emptySt} AND ${kv} LIKE N'%Cà Mau%'))`;
    case 6:
      return `(${st} LIKE 'PQ%' OR (${emptySt} AND ${kv} LIKE N'%Phú Quốc%'))`;
    default:
      return '1=1';
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const { tab, rows, ngayDoiSoat } = body;

    if (!tab || !Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Dữ liệu import không hợp lệ hoặc danh sách rỗng' },
        { status: 400 }
      );
    }

    // Chuẩn hóa ca đối soát chỉ định từ client (YYYY-MM-DD)
    let caDoiSoatTarget = '';
    if (ngayDoiSoat) {
      const s = String(ngayDoiSoat).trim();
      const mIso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
      const mVn = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
      if (mIso) {
        caDoiSoatTarget = `${mIso[1]}-${mIso[2].padStart(2, '0')}-${mIso[3].padStart(2, '0')}`;
      } else if (mVn) {
        caDoiSoatTarget = `${mVn[3]}-${mVn[2].padStart(2, '0')}-${mVn[1].padStart(2, '0')}`;
      } else {
        caDoiSoatTarget = s.slice(0, 10);
      }
    }

    const pool = await getDbPool();
    const nguoiTao = auth?.user?.tenDangNhap || 'Admin';

    // 0. IMPORT SỐ LIỆU CUỐC KHÁCH (RÀ SOÁT) -> LƯU VÀO soLieuCuocKhachChot, CẬP NHẬT THỰC THU & THỜI GIAN CHỜ SANG CUỐC ĐỒNG HỒ VÀ TÍNH LẠI TRUY THU HỢP ĐỒNG (MỤC 31 & 32)
    if (tab === 'so-lieu-cuoc-khach') {
      const ckDotIsDecimal = detectBatchCurrencyDotIsDecimal(rows, caDoiSoatTarget);
      const payloadItems = rows.map((r: any, idx: number) => {
        const soHieu = String(findVal(r, ['soHieu', 'Số hiệu', 'Số Tài', 'soTai', 'Mã xe']) || '').trim();
        const bienKiemSoat = String(findVal(r, ['bienKiemSoat', 'Biển kiểm soát', 'bienSo', 'Biển số', 'BKS']) || '').trim();
        const batDau = parseVNDateTime(findVal(r, ['batDau', 'Bắt đầu', 'Thời gian bắt đầu', 'Giờ Đón', 'thoiGianTao']));
        const ketThuc = parseVNDateTime(findVal(r, ['ketThuc', 'Kết thúc', 'Thời gian kết thúc', 'Giờ Trả']));
        const thoiGianCho = parseVNMinute(findVal(r, ['thoiGianCho', 'Thời gian chờ (p)', 'Thời gian chờ', 'Phút chờ', 'Thời gian chờ (phút)']));
        const thucThu = parseSmartVNCurrency(findVal(r, ['thucThu', 'Thực thu', 'Số tiền thực thu', 'Thực thu (lái xe nhập)']), ckDotIsDecimal);
        const thanhTien = parseSmartVNCurrency(findVal(r, ['thanhTien', 'Thành tiền', 'Thành Tiền', 'Doanh Thu', 'doanhThu']), ckDotIsDecimal);
        const kmCoKhach = roundKm2(parseVNKM(findVal(r, ['kmCoKhach', 'KM có khách', 'KM CK', 'Km khách'])));
        const kmRong = roundKm2(parseVNKM(findVal(r, ['kmRong', 'KM rỗng', 'KM Rỗng', 'KM trống'])));
        const rawTongKm = findVal(r, ['tongKm', 'Tổng KM', 'KM Tổng']);
        const tongKm = rawTongKm !== undefined && rawTongKm !== null && rawTongKm !== '' ? roundKm2(parseVNKM(rawTongKm)) : roundKm2(kmCoKhach + kmRong);
        const phiCho = parseSmartVNCurrency(findVal(r, ['phiCho', 'Phí chờ']), ckDotIsDecimal);
        const laiXe = String(findVal(r, ['laiXe', 'Lái xe', 'Họ tên tài xế', 'hoTenTaiXe']) || '').trim().toUpperCase().slice(0, 255);
        let hinhThucThanhToan = String(findVal(r, ['hinhThucThanhToan', 'Hình thức thanh toán']) || 'Đi theo đồng hồ').trim().slice(0, 100);
        let diemDau = String(findVal(r, ['diemDau', 'Điểm đầu', 'Điểm đón']) || '').trim().slice(0, 500);
        let diemCuoi = String(findVal(r, ['diemCuoi', 'Điểm cuối', 'Điểm trả']) || '').trim().slice(0, 500);
        const isShiftedPayMethod = (v: string) =>
          v === 'Đi theo đồng hồ' || v === 'Đi theo hợp đồng' || v === 'App to App' || v.startsWith('App XanhSM');
        if (isShiftedPayMethod(diemDau)) {
          hinhThucThanhToan = diemDau;
          diemDau = isShiftedPayMethod(diemCuoi) ? '' : diemCuoi;
          const extraEnd = String(findVal(r, ['__EMPTY', '__EMPTY_1', '__EMPTY_2']) || '').trim().slice(0, 500);
          diemCuoi = extraEnd && !isShiftedPayMethod(extraEnd) ? extraEnd : '';
        }

        return {
          ckIdx: idx + 1,
          sh: soHieu,
          bks: bienKiemSoat,
          bd: formatSqlDateTime(batDau),
          kt: formatSqlDateTime(ketThuc),
          tgc: thoiGianCho,
          tt: thucThu,
          tien: thanhTien,
          kmck: kmCoKhach,
          kmr: kmRong,
          tkm: tongKm,
          pc: phiCho,
          lx: laiXe,
          httt: hinhThucThanhToan,
          dd: diemDau,
          dc: diemCuoi,
        };
      });

      let targetCa = caDoiSoatTarget;
      if (!targetCa && payloadItems.length > 0 && payloadItems[0].bd) {
        const d0 = parseVNDateTime(payloadItems[0].bd);
        if (d0) {
          const shifted = new Date(d0.getTime() - 5 * 60 * 60 * 1000);
          const y = shifted.getFullYear();
          const m = String(shifted.getMonth() + 1).padStart(2, '0');
          const d = String(shifted.getDate()).padStart(2, '0');
          targetCa = `${y}-${m}-${d}`;
        }
      }

      const startW = targetCa ? new Date(`${targetCa} 05:00:00`) : new Date('1970-01-01');
      const nextDateStr = targetCa ? new Date(new Date(targetCa).getTime() + 24 * 60 * 60 * 1000).toISOString().split('T')[0] : '2099-12-31';
      const endW = targetCa ? new Date(`${nextDateStr} 05:00:00`) : new Date('2099-12-31');

      const scopedCongTyId = auth?.isAdmin ? null : (auth?.congTyId ?? null);
      const dhCompanyScope =
        scopedCongTyId === 1 ? "AND dh.soHieu LIKE 'AG%'"
        : scopedCongTyId === 2 ? "AND (dh.soHieu LIKE 'RG%' OR dh.soHieu LIKE 'KG%' OR dh.soHieu LIKE 'TH%')"
        : scopedCongTyId === 3 ? "AND (dh.soHieu LIKE 'VL%' OR dh.soHieu LIKE 'CT%')"
        : scopedCongTyId === 4 ? "AND (dh.soHieu LIKE 'BL%' OR dh.soHieu LIKE 'ST%' OR dh.soHieu LIKE 'HG%')"
        : scopedCongTyId === 5 ? "AND (dh.soHieu LIKE 'CM%' OR (dh.soHieu <> '' AND dh.soHieu NOT LIKE '[A-Z]%'))"
        : scopedCongTyId === 6 ? "AND dh.soHieu LIKE 'PQ%'"
        : '';

      const ckCompanyScope =
        scopedCongTyId === 1 ? "AND s.soHieu LIKE 'AG%'"
        : scopedCongTyId === 2 ? "AND (s.soHieu LIKE 'RG%' OR s.soHieu LIKE 'KG%' OR s.soHieu LIKE 'TH%')"
        : scopedCongTyId === 3 ? "AND (s.soHieu LIKE 'VL%' OR s.soHieu LIKE 'CT%')"
        : scopedCongTyId === 4 ? "AND (s.soHieu LIKE 'BL%' OR s.soHieu LIKE 'ST%' OR s.soHieu LIKE 'HG%')"
        : scopedCongTyId === 5 ? "AND (s.soHieu LIKE 'CM%' OR (s.soHieu <> '' AND s.soHieu NOT LIKE '[A-Z]%'))"
        : scopedCongTyId === 6 ? "AND s.soHieu LIKE 'PQ%'"
        : '';

      const skipMergedRows = Boolean(body?.skipMergedRows);
      const syncReq = pool.request();
      syncReq.input('jsonPayload', sql.NVarChar(sql.MAX), JSON.stringify(payloadItems));
      syncReq.input('caDoiSoat', sql.VarChar(20), targetCa || null);
      syncReq.input('startWindow', sql.DateTime, startW);
      syncReq.input('endWindow', sql.DateTime, endW);
      syncReq.input('skipMergedRows', sql.Bit, skipMergedRows ? 1 : 0);

      const syncCkRes = await syncReq.query(`
        SET NOCOUNT ON;
        DROP TABLE IF EXISTS #TmpCkRaw;
        DROP TABLE IF EXISTS #TmpCkStaging;
        DROP TABLE IF EXISTS #ExistingShiftCk;
        DROP TABLE IF EXISTS #MatchedExistingCk;
        DROP TABLE IF EXISTS #DistinctStageSH;
        DROP TABLE IF EXISTS #DistinctStageBKS;
        DROP TABLE IF EXISTS #AllVehCkForMatch;
        DROP TABLE IF EXISTS #TmpDhStaging;
        DROP TABLE IF EXISTS #BrokenCkDiem;

        SELECT
          j.ckIdx,
          LTRIM(RTRIM(ISNULL(j.sh, N''))) AS soHieu,
          UPPER(REPLACE(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(j.sh, N''))), '-', ''), '.', ''), ' ', ''), 'CM', '')) AS cleanSoHieu,
          LTRIM(RTRIM(ISNULL(j.bks, N''))) AS bienKiemSoat,
          UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(j.bks, N''))), '-', ''), '.', ''), ' ', '')) AS cleanBks,
          TRY_CONVERT(DATETIME, j.bd) AS batDau,
          TRY_CONVERT(DATETIME, j.kt) AS ketThuc,
          j.tgc AS thoiGianCho,
          j.tt AS thucThu,
          j.tien AS thanhTien,
          j.kmck AS kmCoKhach,
          j.kmr AS kmRong,
          j.tkm AS tongKm,
          j.pc AS phiCho,
          j.lx AS laiXe,
          j.httt AS hinhThucThanhToan,
          j.dd AS diemDau,
          j.dc AS diemCuoi
        INTO #TmpCkRaw
        FROM OPENJSON(@jsonPayload)
        WITH (
          ckIdx INT,
          sh NVARCHAR(50),
          bks NVARCHAR(50),
          bd VARCHAR(50),
          kt VARCHAR(50),
          tgc DECIMAL(10,2),
          tt DECIMAL(18,2),
          tien DECIMAL(18,2),
          kmck DECIMAL(10,2),
          kmr DECIMAL(10,2),
          tkm DECIMAL(10,2),
          pc DECIMAL(18,2),
          lx NVARCHAR(255),
          httt NVARCHAR(100),
          dd NVARCHAR(500),
          dc NVARCHAR(500)
        ) j
        WHERE LTRIM(RTRIM(ISNULL(j.sh, N''))) <> N'' OR LTRIM(RTRIM(ISNULL(j.bks, N''))) <> N'';

        -- Khử trùng lặp ngay trong file vừa tải lên (nếu cùng 1 xe + cùng giờ bắt đầu xuất hiện 2 lần thì lấy dòng cuối)
        ;WITH DedupIncoming AS (
          SELECT
            *,
            ROW_NUMBER() OVER (
              PARTITION BY
                CASE WHEN cleanSoHieu <> '' THEN 'SH:' + cleanSoHieu ELSE 'BKS:' + cleanBks END,
                ISNULL(batDau, @startWindow)
              ORDER BY ckIdx DESC
            ) AS rn
          FROM #TmpCkRaw
        )
        SELECT
          ckIdx, soHieu, cleanSoHieu, bienKiemSoat, cleanBks, batDau, ketThuc,
          thoiGianCho, thucThu, thanhTien, kmCoKhach, kmRong, tongKm, phiCho,
          laiXe, hinhThucThanhToan, diemDau, diemCuoi,
          ISNULL(batDau, @startWindow) AS effBatDau
        INTO #TmpCkStaging
        FROM DedupIncoming
        WHERE rn = 1;

        CREATE NONCLUSTERED INDEX IX_TmpCkSt_SH ON #TmpCkStaging(cleanSoHieu, effBatDau);
        CREATE NONCLUSTERED INDEX IX_TmpCkSt_BKS ON #TmpCkStaging(cleanBks, effBatDau);

        DECLARE @insertedCkCount INT = 0;
        DECLARE @updatedCkCount INT = 0;
        DECLARE @updatedDhCount INT = 0;

        CREATE TABLE #ExistingShiftCk (
          id INT PRIMARY KEY,
          normSoHieu NVARCHAR(50),
          normBks NVARCHAR(50),
          batDau DATETIME,
          ketThuc DATETIME,
          thoiGianCho DECIMAL(10,2),
          thucThu DECIMAL(18,2),
          thanhTien DECIMAL(18,2),
          kmCoKhach DECIMAL(10,2)
        );
        CREATE NONCLUSTERED INDEX IX_ExCk_SH ON #ExistingShiftCk(normSoHieu, batDau);
        CREATE NONCLUSTERED INDEX IX_ExCk_BKS ON #ExistingShiftCk(normBks, batDau);

        -- CƠ CHẾ CỘNG DỒN / GỘP CUỐC LẺ (TỐI ƯU TEMP TABLE + INDEX, LOẠI BỎ HOÀN TOÀN OR JOIN & HÀM REPLACE LỒNG NHAU)
        IF @caDoiSoat IS NOT NULL
        BEGIN
          DECLARE @caDate DATE = CAST(@caDoiSoat AS DATE);

          INSERT INTO #ExistingShiftCk (id, normSoHieu, normBks, batDau, ketThuc, thoiGianCho, thucThu, thanhTien, kmCoKhach)
          SELECT
            s.id,
            UPPER(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(s.cleanSoHieu, ISNULL(s.soHieu, N'')), '-', ''), '.', ''), ' ', ''), 'CM', '')) AS normSoHieu,
            UPPER(REPLACE(REPLACE(REPLACE(ISNULL(s.cleanBks, ISNULL(s.bienKiemSoat, N'')), '-', ''), '.', ''), ' ', '')) AS normBks,
            s.batDau,
            s.ketThuc,
            s.thoiGianCho,
            s.thucThu,
            s.thanhTien,
            s.kmCoKhach
          FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] s WITH (NOLOCK)
          WHERE s.isLatest = 1
            AND s.ngayDoiSoat = @caDate;

          WITH RawMatchUnion AS (
            SELECT c.ckIdx, s.id AS existingId, s.batDau AS sBatDau, c.effBatDau
            FROM #TmpCkStaging c
            INNER JOIN #ExistingShiftCk s
              ON c.cleanSoHieu <> '' AND s.normSoHieu = c.cleanSoHieu
             AND s.batDau >= DATEADD(SECOND, -59, c.effBatDau)
             AND s.batDau <= DATEADD(SECOND, 59, c.effBatDau)
             AND (s.batDau = c.effBatDau OR ABS(ISNULL(s.kmCoKhach, 0) - ISNULL(c.kmCoKhach, 0)) <= 0.25)
            UNION
            SELECT c.ckIdx, s.id AS existingId, s.batDau AS sBatDau, c.effBatDau
            FROM #TmpCkStaging c
            INNER JOIN #ExistingShiftCk s
              ON c.cleanSoHieu = '' AND c.cleanBks <> '' AND s.normBks = c.cleanBks
             AND s.batDau >= DATEADD(SECOND, -59, c.effBatDau)
             AND s.batDau <= DATEADD(SECOND, 59, c.effBatDau)
             AND (s.batDau = c.effBatDau OR ABS(ISNULL(s.kmCoKhach, 0) - ISNULL(c.kmCoKhach, 0)) <= 0.25)
          ),
          ExistingMatchCandidates AS (
            SELECT
              u.ckIdx,
              u.existingId,
              ROW_NUMBER() OVER (
                PARTITION BY u.ckIdx
                ORDER BY ABS(DATEDIFF(SECOND, u.sBatDau, u.effBatDau)) ASC, u.existingId DESC
              ) AS rn_c,
              ROW_NUMBER() OVER (
                PARTITION BY u.existingId
                ORDER BY ABS(DATEDIFF(SECOND, u.sBatDau, u.effBatDau)) ASC, u.ckIdx DESC
              ) AS rn_s
            FROM RawMatchUnion u
          )
          SELECT ckIdx, existingId
          INTO #MatchedExistingCk
          FROM ExistingMatchCandidates
          WHERE rn_c = 1 AND rn_s = 1;

          CREATE UNIQUE CLUSTERED INDEX IX_MatchedExCk_Idx ON #MatchedExistingCk(ckIdx);

          -- 1. Cập nhật các cuốc đã tồn tại CHỈ KHI có ít nhất 1 trường thay đổi giá trị (0ms khóa nếu dữ liệu giống hệt)
          UPDATE s
          SET s.soHieu = COALESCE(NULLIF(c.soHieu, N''), s.soHieu),
              s.bienKiemSoat = COALESCE(NULLIF(c.bienKiemSoat, N''), s.bienKiemSoat),
              s.batDau = ISNULL(c.batDau, s.batDau),
              s.ketThuc = COALESCE(c.ketThuc, s.ketThuc),
              s.thoiGianCho = c.thoiGianCho,
              s.thucThu = c.thucThu,
              s.laiXe = COALESCE(NULLIF(c.laiXe, N''), s.laiXe),
              s.kmCoKhach = c.kmCoKhach,
              s.kmRong = c.kmRong,
              s.tongKm = c.tongKm,
              s.phiCho = c.phiCho,
              s.thanhTien = c.thanhTien,
              s.hinhThucThanhToan = COALESCE(NULLIF(c.hinhThucThanhToan, N''), s.hinhThucThanhToan),
              s.diemDau = COALESCE(NULLIF(c.diemDau, N''), s.diemDau),
              s.diemCuoi = COALESCE(NULLIF(c.diemCuoi, N''), s.diemCuoi)
          FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] s
          INNER JOIN #MatchedExistingCk m ON s.id = m.existingId
          INNER JOIN #TmpCkStaging c ON c.ckIdx = m.ckIdx
          WHERE ISNULL(s.soHieu, N'') <> ISNULL(COALESCE(NULLIF(c.soHieu, N''), s.soHieu), N'')
             OR ISNULL(s.bienKiemSoat, N'') <> ISNULL(COALESCE(NULLIF(c.bienKiemSoat, N''), s.bienKiemSoat), N'')
             OR ISNULL(s.batDau, '1900-01-01') <> ISNULL(ISNULL(c.batDau, s.batDau), '1900-01-01')
             OR ISNULL(s.ketThuc, '1900-01-01') <> ISNULL(COALESCE(c.ketThuc, s.ketThuc), '1900-01-01')
             OR ABS(ISNULL(s.thoiGianCho, -1) - ISNULL(c.thoiGianCho, -1)) > 0.01
             OR ABS(ISNULL(s.thucThu, -1) - ISNULL(c.thucThu, -1)) > 0.01
             OR ISNULL(s.laiXe, N'') <> ISNULL(COALESCE(NULLIF(c.laiXe, N''), s.laiXe), N'')
             OR ABS(ISNULL(s.kmCoKhach, -1) - ISNULL(c.kmCoKhach, -1)) > 0.01
             OR ABS(ISNULL(s.thanhTien, -1) - ISNULL(c.thanhTien, -1)) > 0.01
             OR ISNULL(s.hinhThucThanhToan, N'') <> ISNULL(COALESCE(NULLIF(c.hinhThucThanhToan, N''), s.hinhThucThanhToan), N'')
             OR ISNULL(s.diemDau, N'') <> ISNULL(COALESCE(NULLIF(c.diemDau, N''), s.diemDau), N'')
             OR ISNULL(s.diemCuoi, N'') <> ISNULL(COALESCE(NULLIF(c.diemCuoi, N''), s.diemCuoi), N'');
          SET @updatedCkCount = @@ROWCOUNT;

          -- 2. Chèn cộng dồn các cuốc mới (kể cả cuốc lẻ mới của cùng xe hoặc xe mới)
          INSERT INTO [checker-namthang].[dbo].[soLieuCuocKhachChot] (
            chotId, ngayDoiSoat, lanChot, soHieu, bienKiemSoat, batDau, ketThuc,
            thoiGianCho, thucThu, laiXe, kmCoKhach, kmRong, tongKm, phiCho,
            thanhTien, hinhThucThanhToan, diemDau, diemCuoi, isLatest
          )
          SELECT
            0, @caDate, 0, c.soHieu, c.bienKiemSoat, c.effBatDau, c.ketThuc,
            c.thoiGianCho, c.thucThu, c.laiXe, c.kmCoKhach, c.kmRong, c.tongKm, c.phiCho,
            c.thanhTien, c.hinhThucThanhToan, c.diemDau, c.diemCuoi, 1
          FROM #TmpCkStaging c
          WHERE NOT EXISTS (SELECT 1 FROM #MatchedExistingCk m WHERE m.ckIdx = c.ckIdx);
          SET @insertedCkCount = @@ROWCOUNT;
        END

        SELECT
          dh.id,
          dh.soHieu,
          UPPER(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(dh.soHieu, N''), '-', ''), '.', ''), ' ', ''), 'CM', '')) AS cleanSoHieu,
          dh.bienSo,
          UPPER(REPLACE(REPLACE(REPLACE(ISNULL(dh.bienSo, N''), '-', ''), '.', ''), ' ', '')) AS cleanBks,
          dh.batDau,
          dh.ketThuc,
          dh.thanhTien,
          dh.kmCoKhach,
          dh.diemDau,
          dh.diemCuoi
        INTO #TmpDhStaging
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
        WHERE ${
          targetCa
            ? `(dh.caDoiSoat = @caDoiSoat OR (dh.caDoiSoat IS NULL AND dh.batDau >= @startWindow AND dh.batDau < @endWindow))`
            : `1=1`
        } ${dhCompanyScope};

        CREATE NONCLUSTERED INDEX IX_TmpDhSt_SH ON #TmpDhStaging(cleanSoHieu, batDau);
        CREATE NONCLUSTERED INDEX IX_TmpDhSt_BKS ON #TmpDhStaging(cleanBks, batDau);

        -- Lấy toàn bộ cuốc khách đang active của các xe liên quan bằng UNION 2 nhánh có Index (< 10ms thay vì 180s EXISTS OR)
        CREATE TABLE #AllVehCkForMatch (
          ckIdx INT PRIMARY KEY,
          cleanSoHieu NVARCHAR(50),
          cleanBks NVARCHAR(50),
          batDau DATETIME,
          ketThuc DATETIME,
          thoiGianCho DECIMAL(10,2),
          thucThu DECIMAL(18,2),
          thanhTien DECIMAL(18,2),
          kmCoKhach DECIMAL(10,2)
        );

        IF @caDoiSoat IS NOT NULL
        BEGIN
          SELECT DISTINCT cleanSoHieu INTO #DistinctStageSH FROM #TmpCkStaging WHERE cleanSoHieu <> '';
          CREATE UNIQUE CLUSTERED INDEX IX_DSSH ON #DistinctStageSH(cleanSoHieu);

          SELECT DISTINCT cleanBks INTO #DistinctStageBKS FROM #TmpCkStaging WHERE cleanBks <> '';
          CREATE UNIQUE CLUSTERED INDEX IX_DSBKS ON #DistinctStageBKS(cleanBks);

          -- Làm mới #ExistingShiftCk nếu vừa có insert hoặc update
          IF (@insertedCkCount > 0 OR @updatedCkCount > 0)
          BEGIN
            TRUNCATE TABLE #ExistingShiftCk;
            INSERT INTO #ExistingShiftCk (id, normSoHieu, normBks, batDau, ketThuc, thoiGianCho, thucThu, thanhTien, kmCoKhach)
            SELECT
              s.id,
              UPPER(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(s.cleanSoHieu, ISNULL(s.soHieu, N'')), '-', ''), '.', ''), ' ', ''), 'CM', '')) AS normSoHieu,
              UPPER(REPLACE(REPLACE(REPLACE(ISNULL(s.cleanBks, ISNULL(s.bienKiemSoat, N'')), '-', ''), '.', ''), ' ', '')) AS normBks,
              s.batDau,
              s.ketThuc,
              s.thoiGianCho,
              s.thucThu,
              s.thanhTien,
              s.kmCoKhach
            FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] s WITH (NOLOCK)
            WHERE s.isLatest = 1
              AND s.ngayDoiSoat = CAST(@caDoiSoat AS DATE);
          END

          INSERT INTO #AllVehCkForMatch (ckIdx, cleanSoHieu, cleanBks, batDau, ketThuc, thoiGianCho, thucThu, thanhTien, kmCoKhach)
          SELECT u.id, u.normSoHieu, u.normBks, u.batDau, u.ketThuc, u.thoiGianCho, u.thucThu, u.thanhTien, u.kmCoKhach
          FROM (
            SELECT s.id, s.normSoHieu, s.normBks, s.batDau, s.ketThuc, s.thoiGianCho, s.thucThu, s.thanhTien, s.kmCoKhach
            FROM #ExistingShiftCk s
            INNER JOIN #DistinctStageSH dsh ON s.normSoHieu = dsh.cleanSoHieu
            UNION
            SELECT s.id, s.normSoHieu, s.normBks, s.batDau, s.ketThuc, s.thoiGianCho, s.thucThu, s.thanhTien, s.kmCoKhach
            FROM #ExistingShiftCk s
            INNER JOIN #DistinctStageBKS dbks ON s.normBks = dbks.cleanBks
          ) u;
        END
        ELSE
        BEGIN
          INSERT INTO #AllVehCkForMatch (ckIdx, cleanSoHieu, cleanBks, batDau, ketThuc, thoiGianCho, thucThu, thanhTien, kmCoKhach)
          SELECT ckIdx, cleanSoHieu, cleanBks, batDau, ketThuc, thoiGianCho, thucThu, thanhTien, kmCoKhach
          FROM #TmpCkStaging;
        END

        CREATE NONCLUSTERED INDEX IX_AllVehCk_SH ON #AllVehCkForMatch(cleanSoHieu, batDau, ketThuc);
        CREATE NONCLUSTERED INDEX IX_AllVehCk_BKS ON #AllVehCkForMatch(cleanBks, batDau, ketThuc);

        IF @caDoiSoat IS NOT NULL AND @caDoiSoat >= '${CK_STRICT_SECOND_MATCH_FROM_CA}'
        BEGIN
          ${buildStrict1To1CkDhMatchSql({
            dhTable: '#TmpDhStaging',
            ckTable: '#AllVehCkForMatch',
            dhSoHieuCol: 'cleanSoHieu',
            dhBksCol: 'cleanBks',
            ckSoHieuCol: 'cleanSoHieu',
            ckBksCol: 'cleanBks',
            ckKeyCol: 'ckIdx',
            caSqlExpr: '@caDoiSoat',
            outputTempTable: '#StrictImportMatched',
          })}

          UPDATE realDh
          SET realDh.thoiGianCho = m.newThoiGianCho,
              realDh.thucThu = m.newThucThu,
              realDh.ckBatDau = m.newCkBatDau,
              realDh.ckKetThuc = m.newCkKetThuc
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] realDh
          INNER JOIN #StrictImportMatched m ON m.dhId = realDh.id
          WHERE ABS(ISNULL(realDh.thoiGianCho, -1) - ISNULL(m.newThoiGianCho, -1)) > 0.01
             OR ABS(ISNULL(realDh.thucThu, -1) - ISNULL(m.newThucThu, -1)) > 0.01
             OR ISNULL(realDh.ckBatDau, '1900-01-01') <> ISNULL(m.newCkBatDau, '1900-01-01')
             OR ISNULL(realDh.ckKetThuc, '1900-01-01') <> ISNULL(m.newCkKetThuc, '1900-01-01');
          SET @updatedDhCount = @@ROWCOUNT;

          DROP TABLE IF EXISTS #StrictImportMatched;
        END
        ELSE
        BEGIN
          ;WITH CandidatePairs AS (
            SELECT
              dh.id AS dhId, dh.batDau AS dhBatDau, dh.ketThuc AS dhKetThuc, dh.thanhTien AS dhThanhTien, dh.kmCoKhach AS dhKmCoKhach,
              ck.ckIdx, ck.thoiGianCho, ck.thucThu, ck.batDau AS ckBatDau, ck.ketThuc AS ckKetThuc, ck.thanhTien AS ckThanhTien, ck.kmCoKhach AS ckKmCoKhach
            FROM #TmpDhStaging dh
            INNER JOIN #AllVehCkForMatch ck
              ON dh.cleanSoHieu <> '' AND dh.cleanSoHieu = ck.cleanSoHieu
             AND ck.batDau >= DATEADD(HOUR, -3, dh.batDau) AND ck.batDau <= DATEADD(HOUR, 3, dh.batDau)
            UNION
            SELECT
              dh.id AS dhId, dh.batDau AS dhBatDau, dh.ketThuc AS dhKetThuc, dh.thanhTien AS dhThanhTien, dh.kmCoKhach AS dhKmCoKhach,
              ck.ckIdx, ck.thoiGianCho, ck.thucThu, ck.batDau AS ckBatDau, ck.ketThuc AS ckKetThuc, ck.thanhTien AS ckThanhTien, ck.kmCoKhach AS ckKmCoKhach
            FROM #TmpDhStaging dh
            INNER JOIN #AllVehCkForMatch ck
              ON dh.cleanBks <> '' AND dh.cleanBks = ck.cleanBks
             AND ck.batDau >= DATEADD(HOUR, -3, dh.batDau) AND ck.batDau <= DATEADD(HOUR, 3, dh.batDau)
          ),
          Matched AS (
            SELECT
              dhId,
              thoiGianCho AS newThoiGianCho,
              thucThu AS newThucThu,
              ckBatDau AS newCkBatDau,
              ckKetThuc AS newCkKetThuc,
              ROW_NUMBER() OVER (
                PARTITION BY dhId
                ORDER BY
                  CASE WHEN ABS(DATEDIFF(MINUTE, dhKetThuc, ckKetThuc)) <= 5 THEN 0 ELSE 1 END ASC,
                  ISNULL(ABS(DATEDIFF(MINUTE, dhKetThuc, ckKetThuc)), 999999) ASC,
                  ABS(DATEDIFF(MINUTE, dhBatDau, ckBatDau)) ASC
              ) AS rn_dh,
              ROW_NUMBER() OVER (
                PARTITION BY ckIdx
                ORDER BY
                  CASE WHEN ABS(DATEDIFF(MINUTE, dhKetThuc, ckKetThuc)) <= 5 THEN 0 ELSE 1 END ASC,
                  ISNULL(ABS(DATEDIFF(MINUTE, dhKetThuc, ckKetThuc)), 999999) ASC,
                  ABS(DATEDIFF(MINUTE, dhBatDau, ckBatDau)) ASC
              ) AS rn_ck
            FROM CandidatePairs
            WHERE (
                ABS(DATEDIFF(MINUTE, dhBatDau, ckBatDau)) <= 45
                OR ABS(DATEDIFF(MINUTE, dhKetThuc, ckKetThuc)) <= 30
                OR (
                  ABS(DATEDIFF(MINUTE, dhKetThuc, ckKetThuc)) <= 90
                  AND (ABS(ISNULL(dhThanhTien, 0) - ISNULL(ckThanhTien, 0)) <= 1000 OR ABS(ISNULL(dhKmCoKhach, 0) - ISNULL(ckKmCoKhach, 0)) <= 0.5)
                )
              )
          )
          UPDATE realDh
          SET realDh.thoiGianCho = m.newThoiGianCho,
              realDh.thucThu = m.newThucThu,
              realDh.ckBatDau = m.newCkBatDau,
              realDh.ckKetThuc = m.newCkKetThuc
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] realDh
          INNER JOIN Matched m ON m.dhId = realDh.id
          WHERE m.rn_dh = 1 AND m.rn_ck = 1
            AND (
              ABS(ISNULL(realDh.thoiGianCho, -1) - ISNULL(m.newThoiGianCho, -1)) > 0.01
              OR ABS(ISNULL(realDh.thucThu, -1) - ISNULL(m.newThucThu, -1)) > 0.01
              OR realDh.ckBatDau IS NULL
              OR (realDh.caDoiSoat > '2026-11-26' AND ISNULL(realDh.ckKetThuc, '1900-01-01') <> ISNULL(m.newCkKetThuc, '1900-01-01'))
            );
          SET @updatedDhCount = @@ROWCOUNT;
        END

        -- Tự động khôi phục diemDau, diemCuoi chuẩn từ #TmpDhStaging (có sẵn Index, không quét OR bảng lớn)
        IF @caDoiSoat IS NOT NULL AND (@insertedCkCount > 0 OR @updatedCkCount > 0)
        BEGIN
          DECLARE @caDateFix DATE = CAST(@caDoiSoat AS DATE);
          SELECT
            ck.id,
            UPPER(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(ck.cleanSoHieu, ISNULL(ck.soHieu, N'')), '-', ''), '.', ''), ' ', ''), 'CM', '')) AS normSoHieu,
            UPPER(REPLACE(REPLACE(REPLACE(ISNULL(ck.cleanBks, ISNULL(ck.bienKiemSoat, N'')), '-', ''), '.', ''), ' ', '')) AS normBks,
            ck.batDau,
            ck.ketThuc,
            ck.thanhTien,
            ck.diemDau,
            ck.diemCuoi
          INTO #BrokenCkDiem
          FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] ck WITH (NOLOCK)
          WHERE ck.ngayDoiSoat = @caDateFix
            AND ck.isLatest = 1
            AND (
              ISNULL(ck.diemDau, N'') = N''
              OR ISNULL(ck.diemCuoi, N'') = N''
              OR ck.diemDau IN (N'Đi theo đồng hồ', N'Đi theo hợp đồng', N'App to App')
              OR ck.diemDau LIKE N'App XanhSM%'
              OR ck.diemCuoi IN (N'Đi theo đồng hồ', N'Đi theo hợp đồng', N'App to App')
              OR ck.diemCuoi LIKE N'App XanhSM%'
            );

          IF EXISTS (SELECT 1 FROM #BrokenCkDiem)
          BEGIN
            WITH FixCand AS (
              SELECT b.id AS ckId, d.diemDau, d.diemCuoi,
                     ABS(DATEDIFF(SECOND, d.batDau, b.batDau)) AS diffBd,
                     ABS(DATEDIFF(SECOND, ISNULL(d.ketThuc, d.batDau), ISNULL(b.ketThuc, b.batDau))) AS diffKt,
                     ABS(ISNULL(d.thanhTien, 0) - ISNULL(b.thanhTien, 0)) AS diffTien
              FROM #BrokenCkDiem b
              INNER JOIN #TmpDhStaging d
                ON b.normSoHieu <> '' AND d.cleanSoHieu = b.normSoHieu
               AND d.batDau >= DATEADD(MINUTE, -45, b.batDau) AND d.batDau <= DATEADD(MINUTE, 45, b.batDau)
              UNION ALL
              SELECT b.id AS ckId, d.diemDau, d.diemCuoi,
                     ABS(DATEDIFF(SECOND, d.batDau, b.batDau)) AS diffBd,
                     ABS(DATEDIFF(SECOND, ISNULL(d.ketThuc, d.batDau), ISNULL(b.ketThuc, b.batDau))) AS diffKt,
                     ABS(ISNULL(d.thanhTien, 0) - ISNULL(b.thanhTien, 0)) AS diffTien
              FROM #BrokenCkDiem b
              INNER JOIN #TmpDhStaging d
                ON b.normBks <> '' AND d.cleanBks = b.normBks
               AND NOT (b.normSoHieu <> '' AND d.cleanSoHieu = b.normSoHieu)
               AND d.batDau >= DATEADD(MINUTE, -45, b.batDau) AND d.batDau <= DATEADD(MINUTE, 45, b.batDau)
            ),
            BestFix AS (
              SELECT ckId, diemDau, diemCuoi,
                     ROW_NUMBER() OVER (
                       PARTITION BY ckId
                       ORDER BY CASE WHEN diffBd <= 60 THEN 0 ELSE 1 END, diffKt ASC, diffTien ASC
                     ) AS rn
              FROM FixCand
            )
            UPDATE ck
            SET
              ck.hinhThucThanhToan = CASE
                WHEN ck.diemDau IN (N'Đi theo đồng hồ', N'Đi theo hợp đồng', N'App to App') OR ck.diemDau LIKE N'App XanhSM%'
                THEN ck.diemDau
                ELSE ck.hinhThucThanhToan
              END,
              ck.diemDau = COALESCE(NULLIF(bf.diemDau, N''), ck.diemDau),
              ck.diemCuoi = COALESCE(NULLIF(bf.diemCuoi, N''), ck.diemCuoi)
            FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] ck
            INNER JOIN BestFix bf ON bf.ckId = ck.id AND bf.rn = 1;
          END
        END

        SELECT @insertedCkCount AS insertedCount, @updatedCkCount AS updatedCount, @updatedDhCount AS updatedDhCount;

        IF @caDoiSoat IS NOT NULL AND @skipMergedRows = 0
        BEGIN
          DECLARE @caDateOut DATE = CAST(@caDoiSoat AS DATE);
          SELECT
            s.id,
            ISNULL(s.soHieu, N'') AS soHieu,
            ISNULL(s.bienKiemSoat, N'') AS bienKiemSoat,
            CONVERT(VARCHAR(19), s.batDau, 120) AS batDau,
            CONVERT(VARCHAR(19), s.ketThuc, 120) AS ketThuc,
            ISNULL(s.thoiGianCho, 0) AS thoiGianCho,
            ISNULL(s.thucThu, 0) AS thucThu,
            ISNULL(s.laiXe, N'') AS laiXe,
            ISNULL(s.kmCoKhach, 0) AS kmCoKhach,
            ISNULL(s.kmRong, 0) AS kmRong,
            ISNULL(s.tongKm, 0) AS tongKm,
            ISNULL(s.phiCho, 0) AS phiCho,
            ISNULL(s.thanhTien, 0) AS thanhTien,
            ISNULL(s.hinhThucThanhToan, N'Đi theo đồng hồ') AS hinhThucThanhToan,
            ISNULL(s.diemDau, N'') AS diemDau,
            ISNULL(s.diemCuoi, N'') AS diemCuoi
          FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] s WITH (NOLOCK)
          WHERE s.isLatest = 1
            AND s.ngayDoiSoat = @caDateOut
            ${ckCompanyScope}
          ORDER BY s.batDau ASC, s.id ASC;
        END

        DROP TABLE IF EXISTS #TmpCkRaw;
        DROP TABLE IF EXISTS #TmpCkStaging;
        DROP TABLE IF EXISTS #ExistingShiftCk;
        DROP TABLE IF EXISTS #MatchedExistingCk;
        DROP TABLE IF EXISTS #DistinctStageSH;
        DROP TABLE IF EXISTS #DistinctStageBKS;
        DROP TABLE IF EXISTS #AllVehCkForMatch;
        DROP TABLE IF EXISTS #TmpDhStaging;
        DROP TABLE IF EXISTS #BrokenCkDiem;
      `);

      const ckRecordsets = (syncCkRes as any)?.recordsets || [];
      const countMeta = ckRecordsets[0]?.[0] || {};
      const mergedRows = Array.isArray(ckRecordsets[1]) ? ckRecordsets[1] : undefined;
      const insertedCount = Number(countMeta.insertedCount ?? 0);
      const updatedCount = Number(countMeta.updatedCount ?? 0);
      const updatedDhCount = Number(countMeta.updatedDhCount ?? 0);
      const hasAnyCkDataChange = insertedCount > 0 || updatedCount > 0 || updatedDhCount > 0;
      const ckVehicleScope = buildCompanyVehicleScopeSql(scopedCongTyId);

      // Chỉ chạy dò lại các nguồn khi thực sự có dữ liệu Cuốc khách mới / thay đổi (tiết kiệm 100% truy vấn thừa khi flush lặp lại)
      if (hasAnyCkDataChange) {
        let needFullHdMatch = false;
        if (targetCa) {
          const hdCoCond = dhCompanyScope.replace(/\bdh\.soHieu\b/g, 'soTai');
          const chkHd = await pool
            .request()
            .input('ca', sql.VarChar(20), targetCa)
            .query(`
              SELECT
                SUM(CASE WHEN ISNULL(daDoDuoc, 0) = 1 THEN 1 ELSE 0 END) AS matchedCnt,
                SUM(CASE WHEN ISNULL(daDoDuoc, 0) = 0 AND ISNULL(isHuy, 0) = 0 AND ISNULL(isQua5h, 0) = 0 THEN 1 ELSE 0 END) AS unmatchedCnt
              FROM [checker-namthang].[dbo].[duLieuHopDongTour] WITH (NOLOCK)
              WHERE caDoiSoat = @ca ${hdCoCond}
            `);
          const rHd = chkHd.recordset?.[0];
          if (Number(rHd?.matchedCnt || 0) === 0 && Number(rHd?.unmatchedCnt || 0) > 0) {
            needFullHdMatch = true;
          }
        }
        if (needFullHdMatch) {
          await dongBoTatCaCuocXeHopDong(pool, targetCa || undefined, scopedCongTyId, ckVehicleScope);
        } else {
          await capNhatTruyThuHopDongDaGhep(pool, targetCa || undefined, scopedCongTyId, true);
        }

        if (targetCa) {
          try {
            const [hasX, hasApp, hasVnp] = await Promise.all([
              pool.request().input('ca', sql.VarChar(20), targetCa).query('SELECT TOP 1 1 AS ex FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK) WHERE caDoiSoat = @ca'),
              pool.request().input('ca', sql.VarChar(20), targetCa).query('SELECT TOP 1 1 AS ex FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK) WHERE caDoiSoat = @ca'),
              pool.request().input('ca', sql.VarChar(20), targetCa).query('SELECT TOP 1 1 AS ex FROM [checker-namthang].[dbo].[duLieuCuocVnpay] WITH (NOLOCK) WHERE caDoiSoat = @ca'),
            ]);
            if (hasX.recordset.length) await dongBoTatCaCuocXeXanhSm(pool, targetCa, nguoiTao, ckVehicleScope);
            if (hasApp.recordset.length) await dongBoTatCaCuocXeApp(pool, targetCa, nguoiTao, ckVehicleScope);
            if (hasVnp.recordset.length) await dongBoTatCaCuocXeVnpay(pool, targetCa, nguoiTao, ckVehicleScope);
          } catch (syncOtherErr) {
            console.warn('Lỗi khi tự động gán Xanh SM / App / VNPAY sau khi đồng bộ cuốc khách:', syncOtherErr);
          }
        }

        invalidateCheckerCache(targetCa || undefined);
        invalidateShiftWorksCache(targetCa || undefined);
      }

      const totalMergedCount = Array.isArray(mergedRows) ? mergedRows.length : payloadItems.length;

      return NextResponse.json({
        success: true,
        insertedCount,
        updatedCount,
        totalMergedCount,
        mergedRows,
        message: `Đã gộp cuốc khách thành công (thêm mới ${insertedCount} cuốc, cập nhật ${updatedCount} cuốc — tổng ${totalMergedCount} cuốc trong ca) và tự động cập nhật đối soát!`,
      });
    }

    // 1. IMPORT CUỐC XE ĐỒNG HỒ (THÔ) - 10 CỘT CHUẨN THEO SHEET (TỐI ƯU SIÊU TỐC BẰNG OPENJSON)
    if (tab === 'cuoc-xe-dong-ho') {
      const dhDotIsDecimal = detectBatchCurrencyDotIsDecimal(rows, caDoiSoatTarget);
      const payloadItems = rows.map((r: any) => {
        const soHieu = String(findVal(r, ['soHieu', 'Số hiệu', 'Số Tài', 'soTai', 'Mã xe']) || '').trim();
        const bienSo = String(findVal(r, ['bienSo', 'Biển số', 'BKS', 'bienKiemSoat', 'Biển Kiểm Soát']) || '').trim();
        const batDau = parseVNDateTime(findVal(r, ['batDau', 'Bắt đầu', 'Giờ Đón', 'Thời Gian', 'thoiGianTao', 'Giờ đi', 'Thời gian đón', 'GioDon', 'BatDau']));
        const ketThuc = parseVNDateTime(findVal(r, ['ketThuc', 'Kết thúc', 'Giờ Trả', 'Thời Gian Kết Thúc', 'Giờ đến', 'Thời gian trả', 'GioTra', 'KetThuc']));
        const kmCoKhach = roundKm2(parseVNKM(findVal(r, ['kmCoKhach', 'KM có khách', 'KM CK', 'Km khách', 'KmCoKhach'])));
        const kmRong = roundKm2(parseVNKM(findVal(r, ['kmRong', 'KM rỗng', 'KM Rỗng', 'KM trống', 'KmRong'])));
        const rawTongKm = findVal(r, ['tongKm', 'Tổng KM', 'KM Tổng', 'kmVanDoanh', 'Tổng kilomet', 'TongKm', 'KmTong']);
        const tongKm = rawTongKm !== undefined && rawTongKm !== null && rawTongKm !== '' ? roundKm2(parseVNKM(rawTongKm)) : roundKm2(kmCoKhach + kmRong);
        const thanhTien = parseSmartVNCurrency(findVal(r, ['thanhTien', 'Thành tiền', 'Thành Tiền', 'Doanh Thu', 'doanhThu', 'Giá Thô', 'Tổng tiền', 'ThanhTien']), dhDotIsDecimal);
        const diemDau = String(findVal(r, ['diemDau', 'Điểm đầu', 'Điểm Đi', 'Địa Điểm Đón', 'Điểm đón', 'DiemDau', 'DiemDi']) || '').trim().slice(0, 255);
        const diemCuoi = String(findVal(r, ['diemCuoi', 'Điểm cuối', 'Điểm Đón', 'Điểm Đến', 'Địa Điểm Trả', 'Điểm trả', 'DiemCuoi', 'DiemDon', 'DiemDen']) || '').trim().slice(0, 255);
        const thoiGianCho = parseVNMinute(findVal(r, ['thoiGianCho', 'Thời gian chờ (p)', 'Thời gian chờ', 'Phút chờ', 'Thời gian chờ (phút)', 'ThoiGianCho']));
        const thucThu = parseSmartVNCurrency(findVal(r, ['thucThu', 'Thực thu', 'Thực thu (lái xe nhập)', 'Số tiền thực thu', 'Thực thu TX nhập', 'Thực thu TX nhập (Tham khảo)', 'ThucThu']), dhDotIsDecimal);

        let rowCaDoiSoat = caDoiSoatTarget;
        if (!rowCaDoiSoat && batDau) {
          const shifted = new Date(batDau.getTime() - 5 * 60 * 60 * 1000);
          const y = shifted.getFullYear();
          const m = String(shifted.getMonth() + 1).padStart(2, '0');
          const d = String(shifted.getDate()).padStart(2, '0');
          rowCaDoiSoat = `${y}-${m}-${d}`;
        }
        if (!rowCaDoiSoat && ngayDoiSoat) {
          rowCaDoiSoat = String(ngayDoiSoat).slice(0, 10);
        }

        return {
          soHieu,
          bienSo,
          batDau: formatSqlDateTime(batDau),
          ketThuc: formatSqlDateTime(ketThuc),
          kmCoKhach,
          kmRong,
          tongKm,
          thanhTien,
          diemDau,
          diemCuoi,
          thoiGianCho: thoiGianCho > 0 ? thoiGianCho : null,
          thucThu: thucThu > 0 ? thucThu : null,
          nguoiTao,
          caDoiSoat: rowCaDoiSoat || null,
          ngayGoc: rowCaDoiSoat || null,
        };
      });

      // Insert hàng loạt bằng OPENJSON (2500 dòng/query - siêu tốc)
      let inserted = 0;
      const CHUNK_SIZE = 2500;
      for (let i = 0; i < payloadItems.length; i += CHUNK_SIZE) {
        const chunk = payloadItems.slice(i, i + CHUNK_SIZE);
        const insReq = pool.request();
        insReq.input('jsonPayload', sql.NVarChar(sql.MAX), JSON.stringify(chunk));
        await insReq.query(`
          INSERT INTO [checker-namthang].[dbo].[duLieuCuocDongHo] (
            soHieu, bienSo, batDau, ketThuc, kmCoKhach, kmRong, tongKm, thanhTien,
            diemDau, diemCuoi, thoiGianCho, thucThu, nguoiTao, caDoiSoat, ngayGoc
          )
          SELECT 
            j.soHieu,
            j.bienSo,
            TRY_CONVERT(DATETIME, j.batDau),
            TRY_CONVERT(DATETIME, j.ketThuc),
            TRY_CONVERT(DECIMAL(10,2), j.kmCoKhach),
            TRY_CONVERT(DECIMAL(10,2), j.kmRong),
            TRY_CONVERT(DECIMAL(10,2), j.tongKm),
            TRY_CONVERT(DECIMAL(18,2), j.thanhTien),
            j.diemDau,
            j.diemCuoi,
            TRY_CONVERT(DECIMAL(10,2), j.thoiGianCho),
            TRY_CONVERT(DECIMAL(18,2), j.thucThu),
            j.nguoiTao,
            j.caDoiSoat,
            j.ngayGoc
          FROM OPENJSON(@jsonPayload)
          WITH (
            soHieu NVARCHAR(50),
            bienSo NVARCHAR(50),
            batDau VARCHAR(50),
            ketThuc VARCHAR(50),
            kmCoKhach DECIMAL(10,2),
            kmRong DECIMAL(10,2),
            tongKm DECIMAL(10,2),
            thanhTien DECIMAL(18,2),
            diemDau NVARCHAR(255),
            diemCuoi NVARCHAR(255),
            thoiGianCho DECIMAL(10,2),
            thucThu DECIMAL(18,2),
            nguoiTao NVARCHAR(100),
            caDoiSoat NVARCHAR(50),
            ngayGoc NVARCHAR(50)
          ) AS j
        `);
        inserted += chunk.length;
      }

      // Tự động đồng bộ ngay Hợp đồng & Số liệu cuốc khách trước khi trả kết quả để UI cập nhật tức thì
      const filterCa = ngayDoiSoat ? String(ngayDoiSoat).slice(0, 10) : (caDoiSoatTarget || undefined);
      const dhScopedCongTyId = auth?.isAdmin ? null : (auth?.congTyId ?? null);
      const dhImportVScope = buildCompanyVehicleScopeSql(dhScopedCongTyId);
      try {
        if (filterCa) {
          const hasHdOrCk = await pool
            .request()
            .input('ca', sql.VarChar(20), filterCa)
            .input('caDate', sql.Date, filterCa)
            .query(`
              SELECT TOP 1 1 AS ex FROM [checker-namthang].[dbo].[duLieuHopDongTour] WITH (NOLOCK) WHERE caDoiSoat = @ca
              UNION ALL
              SELECT TOP 1 1 AS ex FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] WITH (NOLOCK) WHERE ngayDoiSoat = @caDate AND isLatest = 1
            `);
          if (hasHdOrCk.recordset.length) {
            await dongBoTatCaCuocXeHopDong(pool, filterCa, dhScopedCongTyId, dhImportVScope);
          }
        }
      } catch (syncHdErr) {
        console.warn('Lỗi khi đồng bộ Hợp đồng sau khi import cuốc đồng hồ:', syncHdErr);
      }

      // Tự động dò & gán ngay lập tức Xanh SM, App Khách Hàng, VNPAY với cuốc Đồng hồ thô vừa import
      if (filterCa) {
        try {
          const [hasX, hasApp, hasVnp] = await Promise.all([
            pool.request().input('ca', sql.VarChar(20), filterCa).query('SELECT TOP 1 1 as ex FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK) WHERE caDoiSoat = @ca'),
            pool.request().input('ca', sql.VarChar(20), filterCa).query('SELECT TOP 1 1 as ex FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK) WHERE caDoiSoat = @ca'),
            pool.request().input('ca', sql.VarChar(20), filterCa).query('SELECT TOP 1 1 as ex FROM [checker-namthang].[dbo].[duLieuCuocVnpay] WITH (NOLOCK) WHERE caDoiSoat = @ca'),
          ]);
          if (hasX.recordset.length) await dongBoTatCaCuocXeXanhSm(pool, filterCa, nguoiTao, dhImportVScope);
          if (hasApp.recordset.length) await dongBoTatCaCuocXeApp(pool, filterCa, nguoiTao, dhImportVScope);
          if (hasVnp.recordset.length) await dongBoTatCaCuocXeVnpay(pool, filterCa, nguoiTao, dhImportVScope);
        } catch (syncErr) {
          console.warn('Lỗi khi đồng bộ các nguồn cuốc xe sang cuốc xe đồng hồ:', syncErr);
        }
      }

      invalidateCheckerCache(filterCa || 'import-cuoc-xe-dong-ho');
      return NextResponse.json({ success: true, message: `Đã import thành công ${inserted} cuốc xe đồng hồ (thô) và tự động gán các cuốc Xanh SM, App KH, VNPAY thỏa điều kiện!` });
    }

    // 1.5. IMPORT DANH SÁCH LÊN CA (TỐI ƯU SIÊU TỐC BẰNG OPENJSON)
    if (tab === 'danh-sach-len-ca') {
      const payloadItems = rows.map((r: any) => {
        const soTai = String(r['Số tài'] || r['soTai'] || r['Số hiệu'] || r['soHieu'] || '').trim();
        const bienKiemSoat = String(r['Biển số'] || r['bienSo'] || r['BKS'] || r['bienKiemSoat'] || '').trim();
        const soCho = parseInt(r['Số chỗ'] || r['soCho'] || '5', 10) || 5;
        const maTaiXe = normalizeDriverCode(r['Mã NV'] || r['maNV'] || r['maTaiXe'] || r['Mã tài xế'] || '');
        const hoTenTaiXe = String(r['Họ tên'] || r['hoTen'] || r['hoTenTaiXe'] || r['Tài xế'] || r['Họ tên tài xế'] || '').trim().toUpperCase();
        const sdtTaiXe = String(r['SĐT'] || r['sdt'] || r['sdtTaiXe'] || r['Số điện thoại'] || '').trim();
        const khuVuc = String(r['Khu vực'] || r['khuVuc'] || r['Bãi xe'] || r['baiXe'] || '').trim();
        const loaiHinhHopTac = String(r['Loại hình hợp tác'] || r['loaiHinhHopTac'] || r['Loại hình'] || 'Xe Công ty').trim();
        const hinhThucKinhDoanh = String(r['Hình thức kinh doanh'] || r['hinhThucKinhDoanh'] || 'Taxi điện').trim();
        const hinhThucLuong = String(r['Hình thức lương'] || r['hinhThucLuong'] || 'Lương Ngày').trim();
        const thoiGianLenCa = parseVNDateTime(r['Thời gian lên ca'] || r['thoiGianLenCa'] || r['Lên ca'] || r['Thời gian nhận ca'] || r['thoiGianNhanCa'] || r['Bắt đầu']) || new Date();
        const thoiGianTraCa = parseVNDateTime(r['Thời gian trả ca'] || r['thoiGianTraCa'] || r['Xuống ca']);
        const trangThaiCa = String(r['Trạng thái ca'] || r['trangThaiCa'] || r['Trạng thái'] || 'Lên ca').trim();
        const lyDoXuongCa = String(r['Lý do xuống ca'] || r['lyDoXuongCa'] || '').trim();
        const nhanVienTao = String(r['Nhân viên tạo'] || r['nhanVienTao'] || r['Người tạo'] || nguoiTao).trim();
        const ghiChu = String(r['Ghi chú'] || r['ghiChu'] || '').trim();

        return {
          soTai,
          bienKiemSoat,
          soCho,
          maTaiXe,
          hoTenTaiXe,
          sdtTaiXe,
          khuVuc,
          loaiHinhHopTac,
          hinhThucKinhDoanh,
          hinhThucLuong,
          thoiGianLenCa: formatSqlDateTime(thoiGianLenCa),
          thoiGianTraCa: formatSqlDateTime(thoiGianTraCa),
          trangThaiCa,
          lyDoXuongCa,
          nhanVienTao,
          ghiChu,
          nguoiTao,
        };
      });

      let inserted = 0;
      const CHUNK_SIZE = 2500;
      for (let i = 0; i < payloadItems.length; i += CHUNK_SIZE) {
        const chunk = payloadItems.slice(i, i + CHUNK_SIZE);
        const insReq = pool.request();
        insReq.input('jsonPayload', sql.NVarChar(sql.MAX), JSON.stringify(chunk));
        await insReq.query(`
          INSERT INTO [checker-namthang].[dbo].[duLieuDanhSachLenCa] (
            soTai, bienKiemSoat, soCho, maTaiXe, hoTenTaiXe, sdtTaiXe, khuVuc,
            loaiHinhHopTac, hinhThucKinhDoanh, hinhThucLuong, thoiGianLenCa,
            thoiGianTraCa, trangThaiCa, lyDoXuongCa, nhanVienTao, ghiChu, nguoiTao
          )
          SELECT 
            j.soTai,
            j.bienKiemSoat,
            j.soCho,
            j.maTaiXe,
            j.hoTenTaiXe,
            j.sdtTaiXe,
            j.khuVuc,
            j.loaiHinhHopTac,
            j.hinhThucKinhDoanh,
            j.hinhThucLuong,
            TRY_CONVERT(DATETIME, j.thoiGianLenCa),
            TRY_CONVERT(DATETIME, j.thoiGianTraCa),
            j.trangThaiCa,
            j.lyDoXuongCa,
            j.nhanVienTao,
            j.ghiChu,
            j.nguoiTao
          FROM OPENJSON(@jsonPayload)
          WITH (
            soTai NVARCHAR(50),
            bienKiemSoat NVARCHAR(50),
            soCho INT,
            maTaiXe NVARCHAR(50),
            hoTenTaiXe NVARCHAR(255),
            sdtTaiXe NVARCHAR(50),
            khuVuc NVARCHAR(100),
            loaiHinhHopTac NVARCHAR(100),
            hinhThucKinhDoanh NVARCHAR(100),
            hinhThucLuong NVARCHAR(100),
            thoiGianLenCa VARCHAR(50),
            thoiGianTraCa VARCHAR(50),
            trangThaiCa NVARCHAR(50),
            lyDoXuongCa NVARCHAR(255),
            nhanVienTao NVARCHAR(100),
            ghiChu NVARCHAR(500),
            nguoiTao NVARCHAR(100)
          ) AS j
        `);
        inserted += chunk.length;
      }
      invalidateCheckerCache();
      return NextResponse.json({ success: true, message: `Đã import thành công ${inserted} ca trong danh sách lên ca!` });
    }

    // 2. IMPORT HỢP ĐỒNG / TOUR - 17 CỘT CHUẨN THEO FILE EXCEL
    if (tab === 'hop-dong-tour') {
      let inserted = 0;

      // Tra cứu nhanh phương tiện để điền Biển số chuẩn chỉ bằng 1 query duy nhất
      const ptRes = await pool.request().query(`
        SELECT soTai, vehicleCode, bienKiemSoat 
        FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
      `);
      const ptMap = new Map<string, string>();
      for (const pt of ptRes.recordset) {
        if (pt.soTai) {
          const st = String(pt.soTai).trim().toUpperCase();
          ptMap.set(st, pt.bienKiemSoat || '');
          ptMap.set(st.replace(/^[A-Z]+/, ''), pt.bienKiemSoat || '');
        }
      }

      const payloadItems = rows.map((r: any) => {
        const maHopDong = String(r['ID'] || r['id'] || r['maHopDong'] || r['Mã Hợp Đồng'] || r['ID Hợp Đồng'] || r['Mã HĐ'] || '').trim();
        if (!maHopDong) return null;

        const ngayVal = r['Ngày'] || r['ngay'] || r['Ngày Đi'] || r['ngayDi'] || r['Ngày đi'];
        const gioVal = r['Giờ'] || r['gio'] || r['Giờ Đi'] || r['gioDi'] || r['Giờ đi'];
        const thoiGianBatDau = combineNgayGio(ngayVal, gioVal) || parseVNDateTime(r['thoiGianBatDau'] || r['Thời Gian Bắt Đầu']) || new Date();
        const thoiGianKetThuc = parseVNDateTime(r['thoiGianKetThuc'] || r['Thời Gian Kết Thúc']) || thoiGianBatDau;
        const soTai = String(r['Số Tài'] || r['soTai'] || r['Số tài'] || r['Số hiệu'] || r['soHieu'] || '').trim();
        let bienKiemSoat = String(r['Biển số'] || r['bienSo'] || r['Biển kiểm soát'] || r['bienKiemSoat'] || r['BKS'] || '').trim();

        if (!bienKiemSoat && soTai) {
          const cleanSt = soTai.trim().toUpperCase();
          bienKiemSoat = ptMap.get(cleanSt) || ptMap.get(cleanSt.replace(/^[A-Z]+/, '')) || '';
        }

        const diemDon = String(r['Đón'] || r['don'] || r['Điểm Đón'] || r['diemDon'] || r['Điểm đón'] || '').trim();
        const diemTra = String(r['Trả'] || r['tra'] || r['Điểm Trả'] || r['diemTra'] || r['Điểm trả'] || '').trim();
        const kmQuyDinh = parseVNKM(r['Số km'] || r['Số KM'] || r['soKm'] || r['Số km quy định'] || r['kmQuyDinh'] || r['KM quy định'] || r['KM']);
        const gioChoQuyDinh = parseVNKM(r['Số giờ chờ quy định'] || r['gioChoQuyDinh'] || r['Số giờ chờ'] || r['Giờ chờ'] || r['gioCho'] || 1);
        const giaHopDong = parseVNCurrency(r['Giá'] || r['gia'] || r['giaHopDong'] || r['Giá Hợp Đồng'] || r['Giá HĐ'] || r['Doanh Thu'] || r['Phải thu theo hợp đồng']);
        const soCho = String(r['Số chỗ'] || r['soCho'] || r['Số Chỗ'] || '5 chỗ').trim();
        const chieuDi = String(r['SC(4)'] || r['SC'] || r['Số chiều'] || r['chieuDi'] || r['Chiều Đi'] || r['Chiều'] || '1 chiều').trim();
        const khachDoiTuong = String(r['Khách Bệnh viện-Bến tàu'] || r['khachDoiTuong'] || r['Khách Bệnh viện'] || r['Khách hàng'] || '').trim();
        const logXuLy = String(r['LOG'] || r['log'] || r['logXuLy'] || '').trim();
        const nguoiPhatDiem = String(r['Người phát điểm'] || r['nguoiPhatDiem'] || r['Người Phát Điểm'] || 'Lái xe').trim();
        const loaiHopDong = String(r['Loại hợp đồng(3)'] || r['Loại hợp đồng'] || r['loaiHopDong'] || 'Hợp đồng thường').trim();
        const loaiXuLy = String(r['Loại'] || r['loaiXuLy'] || r['Trạng thái'] || r['trang_thai'] || 'Tạo mới').trim();
        const lowerTrangThai = loaiXuLy.toLowerCase();
        if (lowerTrangThai.includes('hủy') || lowerTrangThai.includes('huỷ') || lowerTrangThai === 'huy') {
          return null;
        }
        const ghiChu = String(r['Ghi chú'] || r['ghiChu'] || r['Ghi Chú'] || '').trim();
        const maNhanVien = normalizeDriverCode(r['Mã NV'] || r['maNV'] || r['maNhanVien'] || '');
        const hoTen = String(r['Họ Tên'] || r['hoTen'] || r['Tài Xế'] || '').trim().toUpperCase();
        const khuVuc = String(r['Khu Vực'] || r['khuVuc'] || '').trim();

        let contractCaDoiSoat = caDoiSoatTarget;
        if (!contractCaDoiSoat && thoiGianBatDau) {
          try {
            const shiftD = new Date(thoiGianBatDau);
            if (shiftD.getHours() < 5) {
              shiftD.setDate(shiftD.getDate() - 1);
            }
            const sy = shiftD.getFullYear();
            const sm = String(shiftD.getMonth() + 1).padStart(2, '0');
            const sd = String(shiftD.getDate()).padStart(2, '0');
            contractCaDoiSoat = `${sy}-${sm}-${sd}`;
          } catch { }
        }
        if (!contractCaDoiSoat) {
          contractCaDoiSoat = '2026-10-06';
        }

        return {
          maHopDong,
          thoiGianBatDau: formatSqlDateTime(thoiGianBatDau),
          thoiGianKetThuc: formatSqlDateTime(thoiGianKetThuc),
          bienKiemSoat,
          soTai,
          maNhanVien,
          hoTen,
          loaiHopDong,
          giaHopDong,
          khuVuc,
          chieuDi,
          diemDon,
          diemTra,
          kmQuyDinh,
          gioChoQuyDinh,
          soCho,
          khachDoiTuong,
          logXuLy,
          nguoiPhatDiem,
          loaiXuLy,
          ghiChu,
          nguoiTao,
          caDoiSoat: contractCaDoiSoat,
        };
      }).filter((item: any) => {
        if (!item) return false;
        if (auth && !auth.isAdmin && auth.congTyId) {
          return isHopDongRowOfCongTy(item.soTai, item.khuVuc, auth.congTyId);
        }
        return true;
      });

      inserted = 0;
      const CHUNK_SIZE = 2500;
      for (let i = 0; i < payloadItems.length; i += CHUNK_SIZE) {
        const chunk = payloadItems.slice(i, i + CHUNK_SIZE);
        const insReq = pool.request();
        insReq.input('jsonPayload', sql.NVarChar(sql.MAX), JSON.stringify(chunk));
        await insReq.query(`
          MERGE [checker-namthang].[dbo].[duLieuHopDongTour] AS target
          USING (
            SELECT 
              j.maHopDong,
              TRY_CONVERT(DATETIME, j.thoiGianBatDau) AS thoiGianBatDau,
              TRY_CONVERT(DATETIME, j.thoiGianKetThuc) AS thoiGianKetThuc,
              j.bienKiemSoat, j.soTai, j.maNhanVien, j.hoTen,
              j.loaiHopDong, TRY_CONVERT(DECIMAL(18,2), j.giaHopDong) AS giaHopDong,
              j.khuVuc, j.chieuDi, j.diemDon, j.diemTra,
              TRY_CONVERT(DECIMAL(10,2), j.kmQuyDinh) AS kmQuyDinh,
              TRY_CONVERT(DECIMAL(10,2), j.gioChoQuyDinh) AS gioChoQuyDinh,
              j.soCho, j.khachDoiTuong, j.logXuLy, j.nguoiPhatDiem, j.loaiXuLy,
              j.ghiChu, j.nguoiTao, j.caDoiSoat
            FROM OPENJSON(@jsonPayload)
            WITH (
              maHopDong NVARCHAR(50),
              thoiGianBatDau VARCHAR(50),
              thoiGianKetThuc VARCHAR(50),
              bienKiemSoat NVARCHAR(50),
              soTai NVARCHAR(50),
              maNhanVien NVARCHAR(50),
              hoTen NVARCHAR(100),
              loaiHopDong NVARCHAR(100),
              giaHopDong DECIMAL(18,2),
              khuVuc NVARCHAR(100),
              chieuDi NVARCHAR(50),
              diemDon NVARCHAR(255),
              diemTra NVARCHAR(255),
              kmQuyDinh DECIMAL(10,2),
              gioChoQuyDinh DECIMAL(10,2),
              soCho NVARCHAR(50),
              khachDoiTuong NVARCHAR(100),
              logXuLy NVARCHAR(255),
              nguoiPhatDiem NVARCHAR(100),
              loaiXuLy NVARCHAR(100),
              ghiChu NVARCHAR(500),
              nguoiTao NVARCHAR(100),
              caDoiSoat NVARCHAR(50)
            ) AS j
          ) AS source
          ON target.maHopDong = source.maHopDong
          WHEN MATCHED THEN
            UPDATE SET
              thoiGianBatDau = source.thoiGianBatDau,
              thoiGianKetThuc = source.thoiGianKetThuc,
              bienKiemSoat = COALESCE(NULLIF(source.bienKiemSoat, ''), target.bienKiemSoat),
              soTai = source.soTai,
              maNhanVien = source.maNhanVien,
              hoTen = source.hoTen,
              loaiHopDong = source.loaiHopDong,
              giaHopDong = source.giaHopDong,
              khuVuc = source.khuVuc,
              chieuDi = source.chieuDi,
              diemDon = source.diemDon,
              diemTra = source.diemTra,
              kmQuyDinh = source.kmQuyDinh,
              gioChoQuyDinh = source.gioChoQuyDinh,
              soCho = source.soCho,
              khachDoiTuong = source.khachDoiTuong,
              logXuLy = source.logXuLy,
              nguoiPhatDiem = source.nguoiPhatDiem,
              loaiXuLy = source.loaiXuLy,
              ghiChu = source.ghiChu,
              caDoiSoat = CASE WHEN target.isQua5h = 1 THEN target.caDoiSoat ELSE source.caDoiSoat END,
              ngayGoc = COALESCE(NULLIF(target.ngayGoc, ''), source.caDoiSoat)
          WHEN NOT MATCHED THEN
            INSERT (
              maHopDong, thoiGianBatDau, thoiGianKetThuc, bienKiemSoat, soTai, maNhanVien, hoTen,
              loaiHopDong, giaHopDong, khuVuc, chieuDi, diemDon, diemTra, kmQuyDinh, gioChoQuyDinh,
              soCho, khachDoiTuong, logXuLy, nguoiPhatDiem, loaiXuLy, ghiChu, nguoiTao,
              caDoiSoat, isQua5h, ngayGoc
            ) VALUES (
              source.maHopDong, source.thoiGianBatDau, source.thoiGianKetThuc, source.bienKiemSoat, source.soTai, source.maNhanVien, source.hoTen,
              source.loaiHopDong, source.giaHopDong, source.khuVuc, source.chieuDi, source.diemDon, source.diemTra, source.kmQuyDinh, source.gioChoQuyDinh,
              source.soCho, source.khachDoiTuong, source.logXuLy, source.nguoiPhatDiem, source.loaiXuLy, source.ghiChu, source.nguoiTao,
              source.caDoiSoat, 0, source.caDoiSoat
            );
        `);
        inserted += chunk.length;
      }

      // TỰ ĐỘNG GÁN ID HỢP ĐỒNG SANG BẢNG CUỐC XE ĐỒNG HỒ (THÔ) & TÍNH DOANH THU THỰC TẾ
      try {
        const filterCa = ngayDoiSoat ? String(ngayDoiSoat).slice(0, 10) : (caDoiSoatTarget || undefined);
        await dongBoTatCaCuocXeHopDong(pool, filterCa, auth?.isAdmin ? null : (auth?.congTyId ?? null));
      } catch (linkErr) {
        console.warn('Lỗi khi liên kết hợp đồng sang cuốc xe đồng hồ:', linkErr);
      }

      return NextResponse.json({
        success: true,
        message: `Đã nạp và tiếp nối thành công ${inserted} hợp đồng / tour${caDoiSoatTarget ? ` vào ca ${caDoiSoatTarget}` : ''}!`,
      });
    }

    // 3. IMPORT CUỐC XE APP KHÁCH HÀNG (ALI / APP KHÁCH) & KHUYẾN MÃI APP KHÁCH HÀNG
    if (tab === 'cuoc-xe-app' || tab === 'khuyen-mai-app') {
      // Kiểm tra nếu là file KHUYẾN MÃI (có ID cuốc xe và Tiền khuyến mãi)
      const isPromotionFile =
        tab === 'khuyen-mai-app' ||
        rows.some(
          (r: any) =>
            (r['ID cuốc xe'] !== undefined || r['idCuocXe'] !== undefined || r['ID Cuốc xe'] !== undefined) &&
            (r['Tiền khuyến mãi'] !== undefined || r['tienKhuyenMai'] !== undefined || r['Khuyến Mãi'] !== undefined || r['KHUYẾN MÃI'] !== undefined)
        );

      if (isPromotionFile) {
        let updatedCount = 0;
        const validRows = rows.filter((r: any) => {
          const id = String(r['ID cuốc xe'] || r.idCuocXe || r['ID Cuốc xe'] || r.maCuocApp || r.ID || r.id || '').trim();
          return Boolean(id);
        });

        const CHUNK_SIZE = 50;
        for (let i = 0; i < validRows.length; i += CHUNK_SIZE) {
          const chunk = validRows.slice(i, i + CHUNK_SIZE);
          const req = pool.request();
          const valueList: string[] = [];

          chunk.forEach((r: any, idx: number) => {
            const idCuoc = String(r['ID cuốc xe'] || r.idCuocXe || r['ID Cuốc xe'] || r.maCuocApp || r.ID || r.id || '').trim();
            const tienKM = parseVNCurrency(r['Tiền khuyến mãi'] || r.tienKhuyenMai || r['Khuyến Mãi'] || r['KHUYẾN MÃI'] || r['Tiền Khuyến Mãi'] || 0);
            req.input(`id_${idx}`, sql.NVarChar, idCuoc);
            req.input(`km_${idx}`, sql.Decimal(18, 2), tienKM);
            valueList.push(`(@id_${idx}, @km_${idx})`);
          });

          if (valueList.length > 0) {
            const updateRes = await req.query(`
              UPDATE app
              SET app.tienKhuyenMai = vals.tienKM
              FROM [checker-namthang].[dbo].[duLieuCuocApp] app
              INNER JOIN (VALUES ${valueList.join(', ')}) AS vals(idCuoc, tienKM)
                ON app.maCuocApp = vals.idCuoc OR CAST(app.id AS NVARCHAR(50)) = vals.idCuoc;
              SELECT @@ROWCOUNT AS matchedCount;
            `);
            updatedCount += updateRes.recordset[0]?.matchedCount || 0;
          }
        }

        invalidateCheckerCache();
        return NextResponse.json({
          success: true,
          message: `Đã đối soát và cập nhật thành công Tiền khuyến mãi cho ${updatedCount} / ${validRows.length} cuốc xe App Khách Hàng (dò theo ID cuốc xe)!`,
        });
      }

      let inserted = 0;

      // Xóa các cuốc xe đã tồn tại theo maCuocApp để tránh trùng lặp khi nạp lại file
      const incomingOrderIds = Array.from(
        new Set(
          rows
            .map((r: any) => String(r.ID || r.id || r['ID'] || r.maCuocApp || r['Mã Cuốc'] || r['ID Cuốc'] || '').trim())
            .filter((id: string) => id.length > 0)
        )
      );

      for (let k = 0; k < incomingOrderIds.length; k += 500) {
        const idBatch = incomingOrderIds.slice(k, k + 500);
        const delReq = pool.request();
        const inClause = idBatch
          .map((id, idx) => {
            delReq.input(`del_${idx}`, sql.NVarChar, id);
            return `@del_${idx}`;
          })
          .join(',');
        await delReq.query(
          `DELETE FROM [checker-namthang].[dbo].[duLieuCuocApp] 
           WHERE maCuocApp IN (${inClause}) AND ISNULL(isQua5h, 0) = 0`
        );
      }

      function parseAppDate(val: any): Date | null {
        if (!val) return null;
        if (val instanceof Date && !isNaN(val.getTime())) return val;
        if (typeof val === 'number') {
          const ms = Math.round((val - 25569) * 86400 * 1000);
          const d = new Date(ms);
          const offset = d.getTimezoneOffset() * 60000;
          return new Date(ms + offset);
        }
        const str = String(val).trim();
        if (!str) return null;
        // 1. DD-MM-YYYY hoặc DD/MM/YYYY (ví dụ: 05-10-2026 22:45:55)
        const m1 = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
        if (m1) {
          const [, d, m, y, h, min, s] = m1;
          return new Date(Number(y), Number(m) - 1, Number(d), Number(h || 0), Number(min || 0), Number(s || 0));
        }
        // 2. YYYY-MM-DD hoặc YYYY/MM/DD
        const m2 = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
        if (m2) {
          const [, y, m, d, h, min, s] = m2;
          return new Date(Number(y), Number(m) - 1, Number(d), Number(h || 0), Number(min || 0), Number(s || 0));
        }
        const d = new Date(str);
        return isNaN(d.getTime()) ? null : d;
      }

      function extractAppTimeValue(r: any): string {
        if (r['Thời điểm đặt xe \n lên/xuống xe']) return String(r['Thời điểm đặt xe \n lên/xuống xe']);
        if (r['Thời điểm đặt xe\nlên/xuống xe']) return String(r['Thời điểm đặt xe\nlên/xuống xe']);
        if (r['Thời điểm đặt xe lên/xuống xe']) return String(r['Thời điểm đặt xe lên/xuống xe']);
        if (r['thoiDiemDatXe']) return String(r['thoiDiemDatXe']);
        if (r['Thời gian lên xe']) return String(r['Thời gian lên xe']);
        if (r['Thời Gian Lên Xe']) return String(r['Thời Gian Lên Xe']);
        if (r['thoiGianLenXe']) return String(r['thoiGianLenXe']);
        if (r['Thời gian đặt xe']) return String(r['Thời gian đặt xe']);

        const keys = Object.keys(r);
        for (const k of keys) {
          const cleanK = k.replace(/[\r\n\s]+/g, ' ').trim().toLowerCase();
          if (
            cleanK.includes('thời điểm đặt xe') ||
            cleanK.includes('lên/xuống xe') ||
            cleanK.includes('thời điểm') ||
            (cleanK.includes('đặt xe') && !cleanK.includes('loại dịch vụ') && !cleanK.includes('dịch vụ')) ||
            (cleanK.includes('lên xe') && !cleanK.includes('lên ca'))
          ) {
            const val = r[k];
            if (val !== undefined && val !== null && String(val).trim() !== '') {
              return String(val);
            }
          }
        }
        return '';
      }

      const payloadItems = rows.map((r: any) => {
        const maCuocApp = String(r.ID || r.id || r['ID'] || r.maCuocApp || r['Mã Cuốc'] || r['ID Cuốc'] || '').trim();
        if (!maCuocApp) return null;

        const rawTimes = extractAppTimeValue(r);
        const timeLines = String(rawTimes).split(/\r?\n/).map((s: string) => s.trim()).filter(Boolean);

        // Lấy dòng thời gian đầu tiên theo yêu cầu của người dùng
        const dtDauTien = parseAppDate(timeLines[0]) || parseAppDate(r.thoiGianDatXe || r['Thời Gian Đặt Xe'] || r['Thời gian đặt xe'] || r.thoiGianLenXe || r['Thời Gian Lên Xe']);
        const dtDatXe = dtDauTien;
        const dtLenXe = dtDauTien || (caDoiSoatTarget ? new Date(`${caDoiSoatTarget}T12:00:00`) : new Date());
        const dtXuongXe = (timeLines.length >= 2 ? parseAppDate(timeLines[timeLines.length - 1]) : null) || parseAppDate(r.thoiGianXuongXe || r['Thời Gian Xuống Xe'] || r['Thời gian xuống xe']) || dtLenXe;

        let caDoiSoatStr = '';
        let isQua5h = false;
        if (dtDauTien) {
          const h = dtDauTien.getHours();
          const d = new Date(dtDauTien);
          if (h < 5) {
            d.setDate(d.getDate() - 1);
          }
          const y = d.getFullYear();
          const m = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          caDoiSoatStr = `${y}-${m}-${day}`;
        }
        if (!caDoiSoatStr && caDoiSoatTarget) {
          caDoiSoatStr = caDoiSoatTarget;
        }

        const rawDiaDiem = String(r['Địa điểm'] || r.diaDiem || '').trim();
        const diaDiemLines = rawDiaDiem.split(/\r?\n/).map((s: string) => s.trim()).filter(Boolean);
        const diaDiemDon = String(r['Địa Điểm Đón'] || r.diaDiemDon || diaDiemLines[0] || '').trim();
        const diaDiemTra = String(r['Địa Điểm Trả'] || r.diaDiemTra || diaDiemLines[1] || '').trim();

        const soTai = String(r['Số tài'] || r['Số Tài'] || r.soTai || '').trim();
        let khuVuc = String(r['Khu Vực'] || r['Khu vực'] || r.khuVuc || '').trim();
        if (!khuVuc) {
          if (soTai.startsWith('CM') || rawDiaDiem.includes('Cà Mau')) {
            khuVuc = 'Cà Mau';
          } else if (soTai.startsWith('RG') || rawDiaDiem.includes('Rạch Giá') || rawDiaDiem.includes('Kiên Giang')) {
            khuVuc = 'Rạch Giá';
          } else if (soTai.startsWith('PQ') || rawDiaDiem.includes('Phú Quốc')) {
            khuVuc = 'Phú Quốc';
          } else if (soTai.startsWith('AG') || rawDiaDiem.includes('An Giang')) {
            khuVuc = 'An Giang';
          } else {
            khuVuc = 'Cà Mau';
          }
        }

        const kmApp = parseVNKM(r['Quãng đường (Km)'] || r['Quãng đường'] || r['KM App'] || r['Kilomet'] || r.kmApp || 0);
        const giaApp = parseVNCurrency(r['Tiền cước'] || r['Giá App'] || r['Cước App'] || r['Doanh Thu'] || r.giaApp || 0);
        const tienKhuyenMai = parseVNCurrency(r['KHUYẾN MÃI'] || r['Khuyến Mãi'] || r['Tiền khuyến mãi'] || r['Tiền Khuyến Mãi'] || r['tiền khuyến mãi'] || r.tienKhuyenMai || 0);
        const hoTenKh = String(r['Họ tên'] || r['Họ Tên'] || r.hoTenKh || r.hoTen || '').trim();
        const dienThoaiKh = String(r['Điện thoại KH'] || r['SĐT Khách Hàng'] || r.dienThoaiKh || '').trim();
        const dienThoaiTaiXe = String(r['Điện thoại tài xế'] || r['SĐT Tài Xế'] || r.dienThoaiTaiXe || '').trim();
        const trangThai = String(r['Trạng thái'] || r['Trạng Thái'] || r.trangThai || 'Hoàn thành').trim();
        const loaiDichVu = String(r['Loại dịch vụ'] || r['Loại Dịch Vụ'] || r.loaiDichVu || 'Taxi').trim();
        const doiTac = String(r['Đối tác'] || r['Đối Tác'] || r.doiTac || 'APP Khách hàng').trim();
        const bienKiemSoat = String(r['Biển Số'] || r['BKS'] || r.bienKiemSoat || '').trim();

        return {
          maCuocApp,
          thoiGianLenXe: formatSqlDateTime(dtLenXe),
          thoiGianXuongXe: formatSqlDateTime(dtXuongXe),
          thoiGianDatXe: formatSqlDateTime(dtDatXe),
          bienKiemSoat,
          soTai,
          dienThoaiTaiXe,
          dienThoaiKh,
          hoTenKh,
          diaDiemDon,
          diaDiemTra,
          diaDiem: rawDiaDiem,
          kmApp,
          giaApp,
          tienKhuyenMai,
          trangThai,
          loaiDichVu,
          doiTac,
          khuVuc,
          caDoiSoat: caDoiSoatStr || null,
          ngayGoc: caDoiSoatStr || null,
          isQua5h: isQua5h ? 1 : 0,
          doanhThuThucTe: 0,
          nguoiTao,
        };
      }).filter(Boolean);

      const CHUNK_SIZE = 2500;
      for (let i = 0; i < payloadItems.length; i += CHUNK_SIZE) {
        const chunk = payloadItems.slice(i, i + CHUNK_SIZE);
        const insReq = pool.request();
        insReq.input('jsonPayload', sql.NVarChar(sql.MAX), JSON.stringify(chunk));
        await insReq.query(`
          INSERT INTO [checker-namthang].[dbo].[duLieuCuocApp] (
            maCuocApp, thoiGianLenXe, thoiGianXuongXe, thoiGianDatXe, bienKiemSoat, soTai, dienThoaiTaiXe,
            dienThoaiKh, hoTenKh, diaDiemDon, diaDiemTra, diaDiem, kmApp, giaApp, tienKhuyenMai, trangThai, loaiDichVu, 
            doiTac, khuVuc, caDoiSoat, ngayGoc, isQua5h, doanhThuThucTe, nguoiTao
          )
          SELECT 
            j.maCuocApp, TRY_CONVERT(DATETIME, j.thoiGianLenXe), TRY_CONVERT(DATETIME, j.thoiGianXuongXe), TRY_CONVERT(DATETIME, j.thoiGianDatXe),
            j.bienKiemSoat, j.soTai, j.dienThoaiTaiXe, j.dienThoaiKh, j.hoTenKh, j.diaDiemDon, j.diaDiemTra, j.diaDiem,
            TRY_CONVERT(DECIMAL(10,2), j.kmApp), TRY_CONVERT(DECIMAL(18,2), j.giaApp), TRY_CONVERT(DECIMAL(18,2), j.tienKhuyenMai),
            j.trangThai, j.loaiDichVu, j.doiTac, j.khuVuc, j.caDoiSoat, j.ngayGoc, j.isQua5h, TRY_CONVERT(DECIMAL(18,2), j.doanhThuThucTe), j.nguoiTao
          FROM OPENJSON(@jsonPayload)
          WITH (
            maCuocApp NVARCHAR(50),
            thoiGianLenXe VARCHAR(50),
            thoiGianXuongXe VARCHAR(50),
            thoiGianDatXe VARCHAR(50),
            bienKiemSoat NVARCHAR(50),
            soTai NVARCHAR(50),
            dienThoaiTaiXe NVARCHAR(50),
            dienThoaiKh NVARCHAR(50),
            hoTenKh NVARCHAR(100),
            diaDiemDon NVARCHAR(500),
            diaDiemTra NVARCHAR(500),
            diaDiem NVARCHAR(500),
            kmApp DECIMAL(10,2),
            giaApp DECIMAL(18,2),
            tienKhuyenMai DECIMAL(18,2),
            trangThai NVARCHAR(50),
            loaiDichVu NVARCHAR(50),
            doiTac NVARCHAR(100),
            khuVuc NVARCHAR(100),
            caDoiSoat NVARCHAR(50),
            ngayGoc NVARCHAR(50),
            isQua5h BIT,
            doanhThuThucTe DECIMAL(18,2),
            nguoiTao NVARCHAR(100)
          ) AS j
        `);
        inserted += chunk.length;
      }

      // Tự động tham chiếu và gán ID Cuốc App sang Cuốc xe đồng hồ (Thô)
      try {
        await dongBoTatCaCuocXeApp(
          pool,
          caDoiSoatTarget || undefined,
          nguoiTao,
          buildCompanyVehicleScopeSql(auth?.isAdmin ? null : (auth?.congTyId ?? null))
        );
      } catch (syncAppErr) {
        console.warn('Lỗi khi đồng bộ tham chiếu Cuốc App sang Cuốc xe đồng hồ:', syncAppErr);
      }

      return NextResponse.json({
        success: true,
        message: `Đã nạp và tiếp nối thành công ${inserted} cuốc xe App Khách Hàng${caDoiSoatTarget ? ` vào ca ${caDoiSoatTarget}` : ''}!`,
      });
    }

    // 4. IMPORT CUỐC XE VNPAY (CUỐC APP VNPAY.XLSX & VNPAY CHI TIẾT)
    if (tab === 'cuoc-xe-vnpay') {
      let inserted = 0;

      // Xóa các cuốc xe đã tồn tại theo idHeThong / maGiaoDich để tránh nhân đôi khi nạp lại file
      const incomingVnpayIds = Array.from(
        new Set(
          rows
            .map((r: any) =>
              String(
                r['ID HỆ THỐNG'] ||
                r.idHeThong ||
                r['ID ĐỐI TÁC'] ||
                r.idDoiTac ||
                r.orderId ||
                r.maGiaoDich ||
                r['Mã Giao Dịch'] ||
                ''
              ).trim()
            )
            .filter((id: string) => id.length > 0)
        )
      );

      if (incomingVnpayIds.length > 0) {
        const delReq = pool.request();
        delReq.input('jsonIds', sql.NVarChar(sql.MAX), JSON.stringify(incomingVnpayIds));
        await delReq.query(`
          DELETE FROM [checker-namthang].[dbo].[duLieuCuocVnpay]
          WHERE (idHeThong IN (SELECT value FROM OPENJSON(@jsonIds)) OR maGiaoDich IN (SELECT value FROM OPENJSON(@jsonIds))) 
            AND ISNULL(isQua5h, 0) = 0;
        `);
      }

      // Tra cứu nhanh phương tiện để điền Biển số chuẩn
      const ptRes = await pool.request().query(`
        SELECT soTai, vehicleCode, bienKiemSoat 
        FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
      `);
      const ptMap = new Map<string, { bienKiemSoat: string }>();
      for (const pt of ptRes.recordset) {
        if (pt.soTai) ptMap.set(String(pt.soTai).trim().toUpperCase(), pt);
        if (pt.vehicleCode) ptMap.set(String(pt.vehicleCode).trim().toUpperCase(), pt);
      }

      const payloadItems = rows.map((r: any) => {
        const idDoiTac = String(r['ID ĐỐI TÁC'] || r.idDoiTac || '').trim();
        const idCongTy = String(r['ID CÔNG TY'] || r.idCongTy || '').trim();
        const idHeThong = String(r['ID HỆ THỐNG'] || r.idHeThong || r.orderId || r.maGiaoDich || r['Mã Giao Dịch'] || '').trim();
        const thoiGianPhatSinh = parseVNDateTime(
          r['Thời điểm phát sinh cuốc đi'] ||
          r.thoiGianPhatSinh ||
          r.thoiGianGiaoDich ||
          r['Thời Gian Giao Dịch'] ||
          r['Thời Gian']
        );
        const dienThoaiKh = String(r['SĐT khách hàng'] || r['SĐT KH'] || r.dienThoaiKh || '').trim();
        const tenKhachHang = String(r['Tên khách hàng'] || r['Tên KH'] || r.tenKhachHang || r.hoTen || '').trim();
        const kmVnpay = parseVNKM(r['Quãng đường'] || r['Quãng đường (Km)'] || r.kmVnpay || r['KM VNPAY'] || 0);
        const tienCuoc = parseVNCurrency(
          r['Tiền cước'] ||
          r['Cước VNPAY'] ||
          r.tienCuoc ||
          r.veViVnpay ||
          r['Vé Ví VNPAY'] ||
          r.doanhThuVnpay ||
          r['Doanh Thu VNPAY'] ||
          0
        );
        const hinhThucThanhToan = String(r['Hình thức Thanh toán'] || r.hinhThucThanhToan || '').trim();
        const trangThaiThanhToan = String(r['Trạng thái thanh toán'] || r.trangThaiThanhToan || '').trim();
        const dienThoaiLaiXe = String(r['Điện thoại Lái xe'] || r.dienThoaiLaiXe || '').trim();
        const maLaiXe = normalizeDriverCode(r['Mã Lái xe'] || r.maLaiXe || r.maNhanVien || r['Mã NV'] || '');
        const soTai = String(r['Số tài'] || r['Số Tài'] || r.soTai || '').trim();
        const rawBienSo = String(r['Biển số xe'] || r['Biển Số'] || r['BKS'] || r.bienKiemSoat || '').trim();
        const trangThaiChuyenDi = String(r['Trạng thái chuyến đi'] || r.trangThaiChuyenDi || 'Hoàn thành').trim();
        const diemDon = String(r['Điểm đón'] || r.diemDon || '').trim();
        const diemTra = String(r['Điểm trả'] || r.diemTra || '').trim();
        const dichVu = String(r['Dịch vụ'] || r.dichVu || '').trim();

        const cleanSoTai = soTai.toUpperCase();
        const foundPt = ptMap.get(cleanSoTai) || ptMap.get(cleanSoTai.replace(/^CM/, ''));
        const bienKiemSoat = foundPt?.bienKiemSoat || rawBienSo || null;

        let khuVuc = String(r['Khu Vực'] || r['Khu vực'] || r.khuVuc || '').trim();
        if (!khuVuc) {
          if (cleanSoTai.startsWith('CM') || diemDon.includes('Cà Mau') || diemTra.includes('Cà Mau')) {
            khuVuc = 'Cà Mau';
          } else if (cleanSoTai.startsWith('RG') || diemDon.includes('Rạch Giá') || diemTra.includes('Rạch Giá')) {
            khuVuc = 'Rạch Giá';
          } else if (cleanSoTai.startsWith('PQ') || diemDon.includes('Phú Quốc') || diemTra.includes('Phú Quốc')) {
            khuVuc = 'Phú Quốc';
          } else if (cleanSoTai.startsWith('AG') || diemDon.includes('An Giang') || diemTra.includes('An Giang')) {
            khuVuc = 'An Giang';
          } else {
            khuVuc = 'Cà Mau';
          }
        }

        let caDoiSoatStr = caDoiSoatTarget;
        let isQua5h = false;
        if (!caDoiSoatStr && thoiGianPhatSinh) {
          const h = thoiGianPhatSinh.getHours();
          const d = new Date(thoiGianPhatSinh);
          if (h < 5) {
            d.setDate(d.getDate() - 1);
          }
          const y = d.getFullYear();
          const m = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          caDoiSoatStr = `${y}-${m}-${day}`;
        }

        return {
          idDoiTac: idDoiTac || null,
          idCongTy: idCongTy || null,
          idHeThong: idHeThong || null,
          maGiaoDich: idHeThong || idDoiTac || null,
          thoiGianPhatSinh: formatSqlDateTime(thoiGianPhatSinh),
          thoiGianGiaoDich: formatSqlDateTime(thoiGianPhatSinh),
          dienThoaiKh: dienThoaiKh || null,
          tenKhachHang: tenKhachHang || null,
          kmVnpay,
          veViVnpay: tienCuoc,
          truVnpay: 0,
          doanhThuVnpay: tienCuoc,
          hinhThucThanhToan: hinhThucThanhToan || null,
          trangThaiThanhToan: trangThaiThanhToan || null,
          dienThoaiLaiXe: dienThoaiLaiXe || null,
          maLaiXe: maLaiXe || null,
          soTai: soTai || null,
          bienKiemSoat: bienKiemSoat || null,
          trangThaiChuyenDi: trangThaiChuyenDi || null,
          diemDon: diemDon || null,
          diemTra: diemTra || null,
          dichVu: dichVu || null,
          khuVuc: khuVuc || null,
          caDoiSoat: caDoiSoatStr || null,
          ngayGoc: caDoiSoatStr || null,
          isQua5h: isQua5h ? 1 : 0,
          doanhThuThucTe: 0,
          nguoiTao,
        };
      });

      const CHUNK_SIZE = 2500;
      for (let i = 0; i < payloadItems.length; i += CHUNK_SIZE) {
        const chunk = payloadItems.slice(i, i + CHUNK_SIZE);
        const insReq = pool.request();
        insReq.input('jsonPayload', sql.NVarChar(sql.MAX), JSON.stringify(chunk));
        await insReq.query(`
          INSERT INTO [checker-namthang].[dbo].[duLieuCuocVnpay] (
            idDoiTac, idCongTy, idHeThong, maGiaoDich, thoiGianPhatSinh, thoiGianGiaoDich,
            dienThoaiKh, tenKhachHang, kmVnpay, veViVnpay, truVnpay, doanhThuVnpay,
            hinhThucThanhToan, trangThaiThanhToan, dienThoaiLaiXe, maLaiXe, soTai,
            bienKiemSoat, trangThaiChuyenDi, diemDon, diemTra, dichVu, khuVuc,
            caDoiSoat, ngayGoc, isQua5h, doanhThuThucTe, nguoiTao
          )
          SELECT
            j.idDoiTac, j.idCongTy, j.idHeThong, j.maGiaoDich,
            TRY_CONVERT(DATETIME, j.thoiGianPhatSinh),
            TRY_CONVERT(DATETIME, j.thoiGianGiaoDich),
            j.dienThoaiKh, j.tenKhachHang,
            TRY_CONVERT(DECIMAL(10,2), j.kmVnpay),
            TRY_CONVERT(DECIMAL(18,2), j.veViVnpay),
            TRY_CONVERT(DECIMAL(18,2), j.truVnpay),
            TRY_CONVERT(DECIMAL(18,2), j.doanhThuVnpay),
            j.hinhThucThanhToan, j.trangThaiThanhToan, j.dienThoaiLaiXe, j.maLaiXe, j.soTai,
            j.bienKiemSoat, j.trangThaiChuyenDi, j.diemDon, j.diemTra, j.dichVu, j.khuVuc,
            j.caDoiSoat, j.ngayGoc,
            TRY_CONVERT(BIT, j.isQua5h),
            TRY_CONVERT(DECIMAL(18,2), j.doanhThuThucTe),
            j.nguoiTao
          FROM OPENJSON(@jsonPayload)
          WITH (
            idDoiTac NVARCHAR(100),
            idCongTy NVARCHAR(100),
            idHeThong NVARCHAR(100),
            maGiaoDich NVARCHAR(100),
            thoiGianPhatSinh VARCHAR(50),
            thoiGianGiaoDich VARCHAR(50),
            dienThoaiKh NVARCHAR(50),
            tenKhachHang NVARCHAR(150),
            kmVnpay DECIMAL(10,2),
            veViVnpay DECIMAL(18,2),
            truVnpay DECIMAL(18,2),
            doanhThuVnpay DECIMAL(18,2),
            hinhThucThanhToan NVARCHAR(100),
            trangThaiThanhToan NVARCHAR(100),
            dienThoaiLaiXe NVARCHAR(50),
            maLaiXe NVARCHAR(50),
            soTai NVARCHAR(50),
            bienKiemSoat NVARCHAR(50),
            trangThaiChuyenDi NVARCHAR(100),
            diemDon NVARCHAR(255),
            diemTra NVARCHAR(255),
            dichVu NVARCHAR(100),
            khuVuc NVARCHAR(100),
            caDoiSoat VARCHAR(20),
            ngayGoc VARCHAR(20),
            isQua5h BIT,
            doanhThuThucTe DECIMAL(18,2),
            nguoiTao NVARCHAR(100)
          ) AS j
        `);
        inserted += chunk.length;
      }

      // Tự động tham chiếu và gán ID Cuốc VNPAY sang Cuốc xe đồng hồ (Thô)
      try {
        await dongBoTatCaCuocXeVnpay(
          pool,
          caDoiSoatTarget || undefined,
          nguoiTao,
          buildCompanyVehicleScopeSql(auth?.isAdmin ? null : (auth?.congTyId ?? null))
        );
      } catch (syncVnpErr) {
        console.warn('Lỗi khi đồng bộ tham chiếu Cuốc VNPAY sang Cuốc xe đồng hồ:', syncVnpErr);
      }

      return NextResponse.json({
        success: true,
        message: `Đã nạp và tiếp nối thành công ${inserted} cuốc xe VNPAY${caDoiSoatTarget ? ` vào ca ${caDoiSoatTarget}` : ''}!`,
      });
    }

    // 5. IMPORT CUỐC XE XANH SM (ORDERS.XLSX & GSM)
    if (tab === 'cuoc-xe-xanh-sm') {
      let inserted = 0;

      await pool.request().query(`
        IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'completedTime') IS NULL
          ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD completedTime DATETIME NULL;
        IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'tienVeViGsmApDung') IS NULL
          ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD tienVeViGsmApDung DECIMAL(18, 2) NULL;
        IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'ghiChuVeViGsm') IS NULL
          ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD ghiChuVeViGsm NVARCHAR(500) NULL;
      `);

      // Xóa các cuốc xe đã tồn tại theo orderId để tránh nhân đôi khi nạp lại file (giữ lại tipAmount > 0 và tienVeViGsmApDung nếu đã có)
      const incomingOrderIds = Array.from(
        new Set(
          rows
            .map((r: any) => String(r['Order ID'] || r.orderId || r.maCuocGsm || r['Mã Cuốc GSM'] || r['Mã Cuốc'] || '').trim())
            .filter((id: string) => id.length > 0)
        )
      );

      const existingImportPreserveMap = new Map<
        string,
        { tipAmount: number; tienVeViGsmApDung: number | null; ghiChuVeViGsm: string | null }
      >();
      if (incomingOrderIds.length > 0) {
        const selReq = pool.request();
        selReq.input('jsonIds', sql.NVarChar(sql.MAX), JSON.stringify(incomingOrderIds));
        const exRes = await selReq.query(`
          SELECT orderId, maCuocGsm, ISNULL(tipAmount, 0) AS tipAmount, tienVeViGsmApDung, ghiChuVeViGsm
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK)
          WHERE (orderId IN (SELECT value FROM OPENJSON(@jsonIds)) OR maCuocGsm IN (SELECT value FROM OPENJSON(@jsonIds)))
            AND (ISNULL(tipAmount, 0) > 0 OR tienVeViGsmApDung IS NOT NULL OR (ghiChuVeViGsm IS NOT NULL AND ghiChuVeViGsm <> ''))
        `);
        for (const row of exRes.recordset || []) {
          const k = String(row.orderId || row.maCuocGsm || '').trim();
          if (k) {
            existingImportPreserveMap.set(k, {
              tipAmount: Math.round(Number(row.tipAmount) || 0),
              tienVeViGsmApDung: row.tienVeViGsmApDung != null ? Number(row.tienVeViGsmApDung) : null,
              ghiChuVeViGsm: row.ghiChuVeViGsm || null,
            });
          }
        }

        const delReq = pool.request();
        delReq.input('jsonIds', sql.NVarChar(sql.MAX), JSON.stringify(incomingOrderIds));
        await delReq.query(`
          DELETE FROM [checker-namthang].[dbo].[duLieuCuocXanhSm]
          WHERE (orderId IN (SELECT value FROM OPENJSON(@jsonIds)) OR maCuocGsm IN (SELECT value FROM OPENJSON(@jsonIds)))
            AND ISNULL(isQua5h, 0) = 0;
        `);
      }

      const payloadItems = rows.map((r: any) => {
        const orderId = String(r['Order ID'] || r.orderId || r.maCuocGsm || r['Mã Cuốc GSM'] || r['Mã Cuốc'] || '').trim();
        const orderTime = parseVNDateTime(r['Order Time'] || r.orderTime || r['Thời Gian Cuốc'] || r.thoiGianCuoc || r['Create Time'] || r['Completed Time']);
        const completedTime = parseVNDateTime(
          r['Completed Time'] ||
            r['Complete Time'] ||
            r.completedTime ||
            r['Thời Gian Hoàn Thành'] ||
            r['Thời điểm hoàn thành'] ||
            r['Thời điểm kết thúc']
        );
        const driverPhoneNumber = String(r['Driver Phone Number'] || r.driverPhoneNumber || r['SĐT Tài Xế'] || '').trim();
        const driverVehiclePlate = String(r['Driver Vehicle Plate'] || r.driverVehiclePlate || r['Biển Số'] || r['BKS'] || r.bienKiemSoat || '').trim();
        const pickUpAddress = String(r['Pick Up Address'] || r.pickUpAddress || r['Địa Điểm Đón'] || '').trim();
        const dropOffAddress = String(r['Drop Off Address'] || r.dropOffAddress || r['Địa Điểm Trả'] || '').trim();
        const distance = parseVNKM(r['Distance'] || r.distance || r['KM GSM'] || r.kmGsm);
        const paymentMethod = String(r['Payment Method'] || r.paymentMethod || r['Hình thức thanh toán'] || 'cash').trim();
        const discount = parseVNCurrency(r['Discount'] || r['Khuyến mãi'] || r.discount);
        const rawTip = parseVNCurrency(
          r['Tip Amount'] ??
            r['TIP AMOUNT'] ??
            r['Tip'] ??
            r['TIP'] ??
            r['Tiền tip'] ??
            r['Tiền Tip'] ??
            r['Tiền Tip áp dụng'] ??
            r.tipAmount
        );
        const preserved = orderId ? existingImportPreserveMap.get(orderId) : undefined;
        const tipAmount = Math.max(rawTip, preserved?.tipAmount || 0);
        const totalFeeDisplay = parseVNCurrency(r['Total Fee Display'] || r.totalFeeDisplay || r['Giá GSM'] || r.giaGsm);
        const totalPayDisplay = parseVNCurrency(r['Total Pay Display'] || r.totalPayDisplay || r['Vé Ví GSM'] || r.veViGsm || totalFeeDisplay);
        const maNhanVien = normalizeDriverCode(r['Sap Profile Id'] || r['Mã NV'] || r.maNhanVien || '');
        const soTai = String(r['Số Tài'] || r['Số Hiệu'] || r.soTai || '').trim();
        const status = String(r['Status'] || r.status || 'COMPLETED').trim();
        const customerPhoneNumber = String(r['Customer Phone Number'] || r.customerPhoneNumber || '').trim();
        const serviceName = String(r['Service Name'] || r.serviceName || 'Taxi điện Nam Thắng').trim();
        const khuVuc = String(r['Pickup City'] || r.khuVuc || r['Khu Vực'] || '').trim();
        const hoTen = String(r['Họ Tên'] || r.hoTen || '').trim().toUpperCase();

        let rowCaDoiSoat = caDoiSoatTarget;
        if (!rowCaDoiSoat && orderTime) {
          const shifted = new Date(orderTime.getTime() - 5 * 60 * 60 * 1000);
          const y = shifted.getFullYear();
          const m = String(shifted.getMonth() + 1).padStart(2, '0');
          const d = String(shifted.getDate()).padStart(2, '0');
          rowCaDoiSoat = `${y}-${m}-${d}`;
        }

        const truChenhLech = Math.max(0, totalFeeDisplay - totalPayDisplay);

        return {
          orderId: orderId || null,
          orderTime: formatSqlDateTime(orderTime),
          completedTime: formatSqlDateTime(completedTime),
          driverPhoneNumber: driverPhoneNumber || null,
          driverVehiclePlate: driverVehiclePlate || null,
          pickUpAddress: pickUpAddress || null,
          dropOffAddress: dropOffAddress || null,
          distance,
          paymentMethod: paymentMethod || 'cash',
          discount,
          tipAmount,
          totalFeeDisplay,
          totalPayDisplay,
          soTai: soTai || null,
          status: status || null,
          customerPhoneNumber: customerPhoneNumber || null,
          serviceName: serviceName || null,
          khuVuc: khuVuc || null,
          caDoiSoat: rowCaDoiSoat || null,
          ngayGoc: rowCaDoiSoat || null,
          isQua5h: 0,
          maNhanVien: maNhanVien || null,
          hoTen: hoTen || null,
          truChenhLech,
          nguoiTao,
          tienVeViGsmApDung: preserved?.tienVeViGsmApDung ?? null,
          ghiChuVeViGsm: preserved?.ghiChuVeViGsm ?? null,
        };
      });

      const CHUNK_SIZE = 2500;
      for (let i = 0; i < payloadItems.length; i += CHUNK_SIZE) {
        const chunk = payloadItems.slice(i, i + CHUNK_SIZE);
        const insReq = pool.request();
        insReq.input('jsonPayload', sql.NVarChar(sql.MAX), JSON.stringify(chunk));
        await insReq.query(`
          INSERT INTO [checker-namthang].[dbo].[duLieuCuocXanhSm] (
            orderId, maCuocGsm, orderTime, thoiGianCuoc, completedTime,
            driverPhoneNumber, driverVehiclePlate, bienKiemSoat,
            pickUpAddress, dropOffAddress, distance, kmGsm,
            paymentMethod, discount, tipAmount,
            totalFeeDisplay, giaGsm, totalPayDisplay, veViGsm,
            soTai, status, customerPhoneNumber, serviceName,
            khuVuc, caDoiSoat, ngayGoc, isQua5h, maNhanVien, hoTen, truChenhLechGsm, nguoiTao,
            tienVeViGsmApDung, ghiChuVeViGsm
          )
          SELECT 
            j.orderId, j.orderId, TRY_CONVERT(DATETIME, j.orderTime), TRY_CONVERT(DATETIME, j.orderTime), TRY_CONVERT(DATETIME, NULLIF(j.completedTime, '')),
            j.driverPhoneNumber, j.driverVehiclePlate, j.driverVehiclePlate,
            j.pickUpAddress, j.dropOffAddress, TRY_CONVERT(DECIMAL(10,2), j.distance), TRY_CONVERT(DECIMAL(10,2), j.distance),
            j.paymentMethod, TRY_CONVERT(DECIMAL(18,2), j.discount), TRY_CONVERT(DECIMAL(18,2), j.tipAmount),
            TRY_CONVERT(DECIMAL(18,2), j.totalFeeDisplay), TRY_CONVERT(DECIMAL(18,2), j.totalFeeDisplay),
            TRY_CONVERT(DECIMAL(18,2), j.totalPayDisplay), TRY_CONVERT(DECIMAL(18,2), j.totalPayDisplay),
            j.soTai, j.status, j.customerPhoneNumber, j.serviceName,
            j.khuVuc, j.caDoiSoat, j.ngayGoc, j.isQua5h, j.maNhanVien, j.hoTen, TRY_CONVERT(DECIMAL(18,2), j.truChenhLech), j.nguoiTao,
            TRY_CONVERT(DECIMAL(18,2), j.tienVeViGsmApDung), j.ghiChuVeViGsm
          FROM OPENJSON(@jsonPayload)
          WITH (
            orderId NVARCHAR(50),
            orderTime VARCHAR(50),
            completedTime VARCHAR(50),
            driverPhoneNumber NVARCHAR(50),
            driverVehiclePlate NVARCHAR(50),
            pickUpAddress NVARCHAR(500),
            dropOffAddress NVARCHAR(500),
            distance DECIMAL(10,2),
            paymentMethod NVARCHAR(50),
            discount DECIMAL(18,2),
            tipAmount DECIMAL(18,2),
            totalFeeDisplay DECIMAL(18,2),
            totalPayDisplay DECIMAL(18,2),
            soTai NVARCHAR(50),
            status NVARCHAR(50),
            customerPhoneNumber NVARCHAR(50),
            serviceName NVARCHAR(100),
            khuVuc NVARCHAR(100),
            caDoiSoat NVARCHAR(50),
            ngayGoc NVARCHAR(50),
            isQua5h BIT,
            maNhanVien NVARCHAR(50),
            hoTen NVARCHAR(100),
            truChenhLech DECIMAL(18,2),
            nguoiTao NVARCHAR(100),
            tienVeViGsmApDung DECIMAL(18,2),
            ghiChuVeViGsm NVARCHAR(500)
          ) AS j
        `);
        inserted += chunk.length;
      }

      // Tự động nhận diện Số hiệu (Số tài) và Lái xe (Họ tên - Mã NV) dựa vào Driver Vehicle Plate và Order Time (giới hạn ca vừa nạp)
      try {
        const matchReq = pool.request();
        matchReq.input('targetCa', sql.VarChar(20), caDoiSoatTarget || null);
        await matchReq.query(`
          DROP TABLE IF EXISTS #PlateToSoTai;
          DROP TABLE IF EXISTS #ActiveShifts;

          SELECT 
            REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '') AS cleanPlate,
            MAX(soTai) AS soTai
          INTO #PlateToSoTai
          FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
          WHERE bienKiemSoat IS NOT NULL AND soTai IS NOT NULL
          GROUP BY REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '');

          CREATE UNIQUE CLUSTERED INDEX IX_Plate ON #PlateToSoTai(cleanPlate);

          -- 1. Cập nhật Số hiệu (Số tài) bằng JOIN thẳng bảng tạm
          UPDATE x
          SET x.soTai = COALESCE(NULLIF(x.soTai, ''), pt.soTai)
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
          INNER JOIN #PlateToSoTai pt 
            ON pt.cleanPlate = REPLACE(REPLACE(REPLACE(COALESCE(x.driverVehiclePlate, x.bienKiemSoat), '-', ''), '.', ''), ' ', '')
          WHERE (@targetCa IS NULL OR @targetCa = '' OR x.caDoiSoat = @targetCa);

          -- 2. Cập nhật Số hiệu xe suy ra khu vực ban đầu
          UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
          SET khuVuc = CASE
            WHEN soTai LIKE 'CM%' THEN N'Cà Mau'
            WHEN soTai LIKE 'RG%' THEN N'Rạch Giá'
            WHEN soTai LIKE 'PQ%' THEN N'Phú Quốc'
            WHEN soTai LIKE 'AG%' THEN N'An Giang'
            WHEN soTai LIKE 'CT%' THEN N'Cần Thơ'
            WHEN soTai LIKE 'BL%' THEN N'Bạc Liêu'
            WHEN soTai LIKE 'VL%' THEN N'Vĩnh Long'
            WHEN soTai LIKE 'ST%' THEN N'Sóc Trăng'
            WHEN soTai LIKE 'HG%' THEN N'Hậu Giang'
          END
          WHERE (soTai LIKE 'CM%' OR soTai LIKE 'RG%' OR soTai LIKE 'PQ%' 
              OR soTai LIKE 'AG%' OR soTai LIKE 'CT%' OR soTai LIKE 'BL%' 
              OR soTai LIKE 'VL%' OR soTai LIKE 'ST%' OR soTai LIKE 'HG%')
            AND (khuVuc IS NULL OR khuVuc LIKE N'%Tỉnh%' OR khuVuc LIKE N'%Thành phố%')
            AND (@targetCa IS NULL OR @targetCa = '' OR caDoiSoat = @targetCa);

          -- 3. Tạo bảng tạm ca trực từ duLieuDanhSachLenCa
          SELECT 
            REPLACE(REPLACE(REPLACE(bienKiemSoat, '-', ''), '.', ''), ' ', '') AS cleanPlate,
            soTai,
            ${sqlNormalizeDriverCode('maTaiXe')} AS maTaiXe,
            hoTenTaiXe,
            khuVuc,
            thoiGianLenCa,
            ISNULL(thoiGianTraCa, '2099-01-01') AS thoiGianTraCa
          INTO #ActiveShifts
          FROM [checker-namthang].[dbo].[duLieuDanhSachLenCa] WITH (NOLOCK)
          WHERE (trangThaiCa IS NULL OR trangThaiCa NOT LIKE N'%xuống%');

          CREATE NONCLUSTERED INDEX IX_Shifts_BS ON #ActiveShifts(cleanPlate, thoiGianLenCa);
          CREATE NONCLUSTERED INDEX IX_Shifts_ST ON #ActiveShifts(soTai, thoiGianLenCa);

          UPDATE x
          SET 
            x.maNhanVien = COALESCE(NULLIF(x.maNhanVien, ''), ca_active.maTaiXe),
            x.hoTen = COALESCE(NULLIF(x.hoTen, ''), ca_active.hoTenTaiXe),
            x.khuVuc = COALESCE(ca_active.khuVuc, x.khuVuc)
          FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x
          OUTER APPLY (
            SELECT TOP 1 s.maTaiXe, s.hoTenTaiXe, s.khuVuc
            FROM #ActiveShifts s
            WHERE (
              s.cleanPlate = REPLACE(REPLACE(REPLACE(COALESCE(x.driverVehiclePlate, x.bienKiemSoat), '-', ''), '.', ''), ' ', '')
              OR (s.soTai IS NOT NULL AND x.soTai IS NOT NULL AND s.soTai = x.soTai)
            )
            AND s.thoiGianLenCa <= x.orderTime
            AND s.thoiGianTraCa >= x.orderTime
            ORDER BY s.thoiGianLenCa DESC
          ) ca_active
          WHERE (x.hoTen IS NULL OR x.hoTen = '' OR x.maNhanVien IS NULL OR x.maNhanVien = '' OR x.khuVuc IS NULL OR x.khuVuc LIKE N'%Tỉnh%' OR x.khuVuc LIKE N'%Thành phố%')
            AND (@targetCa IS NULL OR @targetCa = '' OR x.caDoiSoat = @targetCa);

          -- 4. Chuẩn hóa các khu vực còn lại
          UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
          SET khuVuc = CASE
            WHEN khuVuc LIKE N'%Kiên Giang%' THEN N'Rạch Giá'
            WHEN khuVuc LIKE N'%Cà Mau%' THEN N'Cà Mau'
            WHEN khuVuc LIKE N'%An Giang%' THEN N'An Giang'
            WHEN khuVuc LIKE N'%Cần Thơ%' THEN N'Cần Thơ'
            WHEN khuVuc LIKE N'%Bạc Liêu%' THEN N'Bạc Liêu'
            WHEN khuVuc LIKE N'%Vĩnh Long%' THEN N'Vĩnh Long'
            WHEN khuVuc LIKE N'%Hậu Giang%' THEN N'Hậu Giang'
            WHEN khuVuc LIKE N'%Sóc Trăng%' THEN N'Sóc Trăng'
            ELSE REPLACE(REPLACE(khuVuc, N'Tỉnh ', ''), N'Thành phố ', '')
          END
          WHERE (khuVuc LIKE N'%Tỉnh%' OR khuVuc LIKE N'%Thành phố%')
            AND (@targetCa IS NULL OR @targetCa = '' OR caDoiSoat = @targetCa);

          DROP TABLE IF EXISTS #PlateToSoTai;
          DROP TABLE IF EXISTS #ActiveShifts;
        `);
      } catch (matchErr) {
        console.warn('Lỗi khi tự động nhận diện Số hiệu và Lái xe cuốc Xanh SM:', matchErr);
      }

      // Tự động tham chiếu và gán ID Xanh SM sang Cuốc xe đồng hồ (Thô)
      try {
        await dongBoTatCaCuocXeXanhSm(
          pool,
          caDoiSoatTarget || undefined,
          nguoiTao,
          buildCompanyVehicleScopeSql(auth?.isAdmin ? null : (auth?.congTyId ?? null))
        );
      } catch (syncXanhErr) {
        console.warn('Lỗi khi đồng bộ tham chiếu Xanh SM sang Cuốc xe đồng hồ:', syncXanhErr);
      }

      return NextResponse.json({
        success: true,
        message: `Đã nạp và tiếp nối thành công ${inserted} cuốc xe Xanh SM${caDoiSoatTarget ? ` vào ca ${caDoiSoatTarget}` : ''}!`,
      });
    }

    // 6. IMPORT TRẢ TRƯỚC / TRẢ SAU (THẺ / TÀI KHOẢN THANH TOÁN)
    if (tab === 'tra-truoc-tra-sau') {
      // Đảm bảo bảng duLieuTraTruocTraSau tồn tại
      await pool.request().query(`
        IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.tables WHERE name = 'duLieuTraTruocTraSau')
        BEGIN
          CREATE TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] (
            id INT IDENTITY(1,1) PRIMARY KEY,
            stt INT NULL,
            maGiaoDich NVARCHAR(100) NULL,
            kieuThanhToan NVARCHAR(150) NULL,
            tkThanhToan NVARCHAR(100) NULL,
            soThe NVARCHAR(100) NULL,
            soTai NVARCHAR(50) NULL,
            bienKiemSoat NVARCHAR(50) NULL,
            hoTenLaiXe NVARCHAR(150) NULL,
            maLaiXe NVARCHAR(50) NULL,
            soTien DECIMAL(18, 2) NOT NULL DEFAULT 0,
            dichVu NVARCHAR(100) NULL,
            ghiChu NVARCHAR(500) NULL,
            thoiDiemGiaoDich DATETIME NULL,
            loaiChecker NVARCHAR(50) NULL,
            isHopLe BIT NOT NULL DEFAULT 0,
            trangThaiHopLe NVARCHAR(50) NOT NULL DEFAULT N'Không hợp lệ',
            diemDi NVARCHAR(255) NULL,
            diemDen NVARCHAR(255) NULL,
            nguoiDuyet NVARCHAR(100) NULL,
            thoiGianDuyet DATETIME NULL,
            khuVuc NVARCHAR(100) NULL,
            caDoiSoat VARCHAR(20) NULL,
            ngayTao DATETIME DEFAULT GETDATE(),
            nguoiTao NVARCHAR(100) NULL
          );
          CREATE INDEX IX_TraTruocTraSau_Ca ON [checker-namthang].[dbo].[duLieuTraTruocTraSau](caDoiSoat, thoiDiemGiaoDich);
          CREATE INDEX IX_TraTruocTraSau_MaGD ON [checker-namthang].[dbo].[duLieuTraTruocTraSau](maGiaoDich);
        END

        IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'isHopLe')
          ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD isHopLe BIT NOT NULL DEFAULT 0;
        IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'trangThaiHopLe')
          ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD trangThaiHopLe NVARCHAR(50) NOT NULL DEFAULT N'Không hợp lệ';
        IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'diemDi')
          ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD diemDi NVARCHAR(255) NULL;
        IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'diemDen')
          ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD diemDen NVARCHAR(255) NULL;
        IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'nguoiDuyet')
          ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD nguoiDuyet NVARCHAR(100) NULL;
        IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'thoiGianDuyet')
          ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD thoiGianDuyet DATETIME NULL;
        IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'congTyDoiTacId')
          ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD congTyDoiTacId INT NULL;
        IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'tenCongTyDoiTac')
          ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD tenCongTyDoiTac NVARCHAR(255) NULL;
        IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'tenKhachSan')
          ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD tenKhachSan NVARCHAR(255) NULL;
        IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'phanLoaiCuoc')
          ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD phanLoaiCuoc NVARCHAR(50) NOT NULL DEFAULT N'Cuốc thường';
      `);

      // Tra cứu danh sách thẻ QRCode (4 số cuối) từ module Công nợ taxi trả sau để link sang Công ty đối tác / Khách sạn
      const qrCardMap = new Map<string, { id: number; tenCongTyDoiTac: string; tenKhachSan: string }>();
      try {
        const qrRes = await pool.request().query(`
          IF EXISTS (SELECT * FROM [data-checker].sys.tables WHERE name = 'congNoTheDoiTac')
             AND EXISTS (SELECT * FROM [data-checker].sys.tables WHERE name = 'congNoCongTyDoiTac')
          BEGIN
            SELECT
              LTRIM(RTRIM(the.maSoQr)) AS maSoQr,
              cty.id AS congTyDoiTacId,
              cty.tenCongTyDoiTac,
              cty.tenKhachSan
            FROM [data-checker].[dbo].[congNoTheDoiTac] the WITH (NOLOCK)
            INNER JOIN [data-checker].[dbo].[congNoCongTyDoiTac] cty WITH (NOLOCK)
              ON cty.id = the.congTyDoiTacId AND cty.isActive = 1
            WHERE the.isActive = 1 AND the.loaiThe = 'QRCODE' AND the.maSoQr IS NOT NULL
          END
        `);
        for (const row of qrRes.recordset || []) {
          const qr = String(row.maSoQr || '').trim();
          if (qr) {
            qrCardMap.set(qr, {
              id: Number(row.congTyDoiTacId),
              tenCongTyDoiTac: String(row.tenCongTyDoiTac || '').trim(),
              tenKhachSan: String(row.tenKhachSan || '').trim(),
            });
          }
        }
      } catch (qrErr) {
        console.warn('Lỗi đọc congNoTheDoiTac khi import Trả trước / Trả sau:', qrErr);
      }

      // Lấy danh sách Xe Không Checker (Mục 44) đang hoạt động (dò theo cả BKS và Số tài thuộc công ty quản lý)
      const { getKhongCheckerSet, isVehicleKhongChecker } = await import('@/lib/tongHopDoanhThuService');
      const importCongTyId = auth && !auth.isAdmin ? auth.congTyId : null;
      const khongCheckerSet = await getKhongCheckerSet(pool, importCongTyId);

      // Tra cứu phương tiện để bổ sung Biển số hoặc Số tài nếu thiếu 1 trong 2
      const ptBySoTai = new Map<string, string>();
      const ptByCleanPlate = new Map<string, string>();
      try {
        const ptRes = await pool.request().query(`
          SELECT soTai, vehicleCode, bienKiemSoat
          FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
        `);
        for (const pt of ptRes.recordset || []) {
          const bks = pt.bienKiemSoat ? String(pt.bienKiemSoat).trim() : '';
          const st = pt.soTai ? String(pt.soTai).trim().toUpperCase() : '';
          const vc = pt.vehicleCode ? String(pt.vehicleCode).trim().toUpperCase() : '';
          if (st && bks) ptBySoTai.set(st, bks);
          if (vc && bks) ptBySoTai.set(vc, bks);
          if (bks && st) ptByCleanPlate.set(bks.replace(/[-.\s]/g, '').toUpperCase(), st);
        }
      } catch {}

      let soXeCheckerCount = 0;
      let soXeKhongCheckerCount = 0;

      const payloadItems = rows
        .map((r: any, idx: number) => {
          const sttVal = parseVNNumber(findVal(r, ['STT', 'stt', 'Stt']) ?? (idx + 1));
          const maGiaoDich = String(findVal(r, ['Mã giao dịch', 'Mã Giao Dịch', 'maGiaoDich', 'MaGiaoDich', 'ID giao dịch']) || '').trim();
          const kieuThanhToan = String(findVal(r, ['Kiểu thanh toán', 'Kiểu Thanh Toán', 'kieuThanhToan', 'Hình thức thanh toán']) || '').trim();
          const tkThanhToan = String(findVal(r, ['TK thanh toán', 'TK Thanh Toán', 'tkThanhToan', 'Tài khoản thanh toán']) || '').trim();
          const soThe = String(findVal(r, ['Số thẻ', 'Số Thẻ', 'soThe', 'SoThe']) || '').trim();
          let soTai = String(findVal(r, ['Số tài', 'Số Tài', 'soTai', 'SoTai', 'Số hiệu', 'soHieu']) || '').trim();
          let bienKiemSoat = String(findVal(r, ['Số xe', 'Số Xe', 'soXe', 'Biển số', 'Biển số xe', 'bienKiemSoat', 'bienSo', 'BKS']) || '').trim();
          const hoTenLaiXe = String(findVal(r, ['Họ tên lái xe', 'Họ Tên Lái Xe', 'hoTenLaiXe', 'Lái xe', 'Họ tên', 'hoTen']) || '').trim().toUpperCase();
          const maLaiXe = normalizeDriverCode(findVal(r, ['Mã lái xe', 'Mã Lái Xe', 'maLaiXe', 'Mã NV', 'maNhanVien']) || '');
          const soTien = parseVNCurrency(findVal(r, ['Số tiền', 'Số Tiền', 'soTien', 'SoTien', 'Thành tiền', 'Tiền cước']) || 0);
          const dichVu = String(findVal(r, ['Dịch vụ', 'Dịch Vụ', 'dichVu', 'DichVu', 'Loại dịch vụ']) || '').trim();
          const ghiChu = String(findVal(r, ['Ghi chú', 'Ghi Chú', 'ghiChu', 'GhiChu']) || '').trim();
          const thoiDiemGiaoDich = parseVNDateTime(
            findVal(r, ['Thời điểm giao dịch', 'Thời Điểm Giao Dịch', 'thoiDiemGiaoDich', 'Thời gian giao dịch', 'thoiGianGiaoDich', 'Thời gian'])
          );

          // Bỏ qua dòng hoàn toàn trống
          if (!maGiaoDich && !soTai && !bienKiemSoat && !soTien && !soThe && !tkThanhToan) {
            return null;
          }

          const cleanSoTai = soTai.replace(/[-.\s]/g, '').toUpperCase();
          const cleanPlate = bienKiemSoat.replace(/[-.\s]/g, '').toUpperCase();

          if (!bienKiemSoat && cleanSoTai) {
            bienKiemSoat = ptBySoTai.get(cleanSoTai) || ptBySoTai.get(cleanSoTai.replace(/^CM/, '')) || '';
          }
          if (!soTai && cleanPlate) {
            soTai = ptByCleanPlate.get(cleanPlate) || '';
          }

          const finalCleanSoTai = soTai.replace(/[-.\s]/g, '').toUpperCase();
          const finalCleanPlate = bienKiemSoat.replace(/[-.\s]/g, '').toUpperCase();

          // Phân loại Xe Checker vs Xe Không Checker đối chiếu Mục 44 (dò theo cả BKS và Số tài)
          const isKhongChecker = isVehicleKhongChecker(
            khongCheckerSet,
            bienKiemSoat,
            soTai,
            importCongTyId
          );

          const loaiChecker = isKhongChecker ? 'Không Checker' : 'Checker';
          if (isKhongChecker) {
            soXeKhongCheckerCount++;
          } else {
            soXeCheckerCount++;
          }

          // Suy ra khu vực từ Số tài
          let khuVuc = String(findVal(r, ['Khu vực', 'Khu Vực', 'khuVuc']) || '').trim();
          if (!khuVuc) {
            if (finalCleanSoTai.startsWith('PQ')) {
              khuVuc = 'Phú Quốc';
            } else if (finalCleanSoTai.startsWith('CM')) {
              khuVuc = 'Cà Mau';
            } else if (finalCleanSoTai.startsWith('RG') || finalCleanSoTai.startsWith('KG') || finalCleanSoTai.startsWith('TH')) {
              khuVuc = 'Rạch Giá';
            } else if (finalCleanSoTai.startsWith('AG')) {
              khuVuc = 'An Giang';
            } else if (finalCleanSoTai.startsWith('CT')) {
              khuVuc = 'Cần Thơ';
            } else if (finalCleanSoTai.startsWith('BL')) {
              khuVuc = 'Bạc Liêu';
            } else if (finalCleanSoTai.startsWith('VL')) {
              khuVuc = 'Vĩnh Long';
            } else if (finalCleanSoTai.startsWith('ST')) {
              khuVuc = 'Sóc Trăng';
            } else if (finalCleanSoTai.startsWith('HG')) {
              khuVuc = 'Hậu Giang';
            }
          }

          let rowCaDoiSoat = caDoiSoatTarget;
          if (!rowCaDoiSoat && thoiDiemGiaoDich) {
            const shifted = new Date(thoiDiemGiaoDich.getTime() - 5 * 60 * 60 * 1000);
            const y = shifted.getFullYear();
            const m = String(shifted.getMonth() + 1).padStart(2, '0');
            const d = String(shifted.getDate()).padStart(2, '0');
            rowCaDoiSoat = `${y}-${m}-${d}`;
          }

          // Các dòng Trả trước mặc định là Hợp lệ sẵn, các dòng Trả sau mặc định là Không hợp lệ
          const dichVuLower = dichVu.toLowerCase();
          const isTraTruocRow = dichVuLower.includes('trả trước') || dichVuLower.includes('tra truoc');
          const isHopLeVal = isTraTruocRow ? 1 : 0;
          const trangThaiHopLeVal = isTraTruocRow ? 'Hợp lệ' : 'Không hợp lệ';

          // Đối chiếu 4 số cuối của Số thẻ với mã QRCode của Công ty đối tác
          const cleanSoThe = soThe.replace(/\s+/g, '');
          const qr4 = cleanSoThe.length >= 4 ? cleanSoThe.slice(-4) : '';
          const matchedPartner = qr4 ? qrCardMap.get(qr4) : undefined;

          return {
            stt: sttVal || idx + 1,
            maGiaoDich: maGiaoDich || null,
            kieuThanhToan: kieuThanhToan || null,
            tkThanhToan: tkThanhToan || null,
            soThe: soThe || null,
            soTai: soTai || null,
            bienKiemSoat: bienKiemSoat || null,
            hoTenLaiXe: hoTenLaiXe || null,
            maLaiXe: maLaiXe || null,
            soTien,
            dichVu: dichVu || null,
            ghiChu: ghiChu || null,
            thoiDiemGiaoDich: formatSqlDateTime(thoiDiemGiaoDich),
            loaiChecker,
            isHopLe: isHopLeVal,
            trangThaiHopLe: trangThaiHopLeVal,
            congTyDoiTacId: matchedPartner ? matchedPartner.id : null,
            tenCongTyDoiTac: matchedPartner ? matchedPartner.tenCongTyDoiTac : null,
            tenKhachSan: matchedPartner ? matchedPartner.tenKhachSan : null,
            khuVuc: khuVuc || null,
            caDoiSoat: rowCaDoiSoat || null,
            nguoiTao,
          };
        })
        .filter(Boolean);

      // Xóa các giao dịch trùng Mã giao dịch để tránh nhân đôi khi import lại file
      const incomingMaGDs = Array.from(
        new Set(
          payloadItems
            .map((item: any) => item.maGiaoDich)
            .filter((id: any) => typeof id === 'string' && id.length > 0)
        )
      );

      if (incomingMaGDs.length > 0) {
        const delReq = pool.request();
        delReq.input('jsonIds', sql.NVarChar(sql.MAX), JSON.stringify(incomingMaGDs));
        await delReq.query(`
          DELETE FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau]
          WHERE maGiaoDich IN (SELECT value FROM OPENJSON(@jsonIds));
        `);
      }

      let inserted = 0;
      const CHUNK_SIZE = 2500;
      for (let i = 0; i < payloadItems.length; i += CHUNK_SIZE) {
        const chunk = payloadItems.slice(i, i + CHUNK_SIZE);
        const insReq = pool.request();
        insReq.input('jsonPayload', sql.NVarChar(sql.MAX), JSON.stringify(chunk));
        await insReq.query(`
          INSERT INTO [checker-namthang].[dbo].[duLieuTraTruocTraSau] (
            stt, maGiaoDich, kieuThanhToan, tkThanhToan, soThe,
            soTai, bienKiemSoat, hoTenLaiXe, maLaiXe, soTien,
            dichVu, ghiChu, thoiDiemGiaoDich, loaiChecker,
            isHopLe, trangThaiHopLe, diemDi, diemDen,
            congTyDoiTacId, tenCongTyDoiTac, tenKhachSan,
            khuVuc, caDoiSoat, nguoiTao
          )
          SELECT
            TRY_CONVERT(INT, j.stt),
            j.maGiaoDich,
            j.kieuThanhToan,
            j.tkThanhToan,
            j.soThe,
            j.soTai,
            j.bienKiemSoat,
            j.hoTenLaiXe,
            j.maLaiXe,
            TRY_CONVERT(DECIMAL(18,2), j.soTien),
            j.dichVu,
            j.ghiChu,
            TRY_CONVERT(DATETIME, j.thoiDiemGiaoDich),
            j.loaiChecker,
            ISNULL(TRY_CONVERT(BIT, j.isHopLe), 0),
            ISNULL(j.trangThaiHopLe, N'Không hợp lệ'),
            NULL,
            NULL,
            TRY_CONVERT(INT, j.congTyDoiTacId),
            j.tenCongTyDoiTac,
            j.tenKhachSan,
            j.khuVuc,
            j.caDoiSoat,
            j.nguoiTao
          FROM OPENJSON(@jsonPayload)
          WITH (
            stt INT,
            maGiaoDich NVARCHAR(100),
            kieuThanhToan NVARCHAR(150),
            tkThanhToan NVARCHAR(100),
            soThe NVARCHAR(100),
            soTai NVARCHAR(50),
            bienKiemSoat NVARCHAR(50),
            hoTenLaiXe NVARCHAR(150),
            maLaiXe NVARCHAR(50),
            soTien DECIMAL(18,2),
            dichVu NVARCHAR(100),
            ghiChu NVARCHAR(500),
            thoiDiemGiaoDich VARCHAR(50),
            loaiChecker NVARCHAR(50),
            isHopLe INT,
            trangThaiHopLe NVARCHAR(50),
            congTyDoiTacId INT,
            tenCongTyDoiTac NVARCHAR(255),
            tenKhachSan NVARCHAR(255),
            khuVuc NVARCHAR(100),
            caDoiSoat VARCHAR(20),
            nguoiTao NVARCHAR(100)
          ) AS j
        `);
        inserted += chunk.length;
      }

      invalidateCheckerCache();
      return NextResponse.json({
        success: true,
        message: `Đã import thành công ${inserted} giao dịch Trả trước / Trả sau${caDoiSoatTarget ? ` vào ca ${caDoiSoatTarget}` : ''} (Phân loại: ${soXeCheckerCount} cuốc Xe Checker, ${soXeKhongCheckerCount} cuốc Xe Không Checker)!`,
        inserted,
        soXeChecker: soXeCheckerCount,
        soXeKhongChecker: soXeKhongCheckerCount,
      });
    }

    return NextResponse.json({ success: false, error: 'Tab không hỗ trợ import' }, { status: 400 });
  } catch (error: any) {
    console.error('Error in /api/checker/import:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi import dữ liệu' },
      { status: 500 }
    );
  }
}

// Xóa dữ liệu của tab để người dùng import lại (Chỉ xóa dữ liệu import, giữ nguyên cuốc từ ngày/ca khác chuyển qua)
export async function DELETE(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) {
      return NextResponse.json(
        { success: false, error: 'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại!' },
        { status: 401 }
      );
    }
    const { searchParams } = new URL(request.url);
    const tab = searchParams.get('tab');
    const ngayDoiSoatParam = searchParams.get('ngayDoiSoat') || searchParams.get('ngay');
    const normalizedNgay = ngayDoiSoatParam ? String(ngayDoiSoatParam).trim().slice(0, 10) : '';
    const pool = await getDbPool();

    let table = '';
    if (tab === 'cuoc-xe-dong-ho') table = 'duLieuCuocDongHo';
    else if (tab === 'danh-sach-len-ca') table = 'duLieuDanhSachLenCa';
    else if (tab === 'hop-dong-tour') table = 'duLieuHopDongTour';
    else if (tab === 'cuoc-xe-app') table = 'duLieuCuocApp';
    else if (tab === 'cuoc-xe-vnpay') table = 'duLieuCuocVnpay';
    else if (tab === 'cuoc-xe-xanh-sm') table = 'duLieuCuocXanhSm';
    else if (tab === 'tra-truoc-tra-sau') table = 'duLieuTraTruocTraSau';
    else if (tab === 'so-lieu-cuoc-khach') table = 'ketQuaDoiSoatCuocKhach';

    if (!table) {
      return NextResponse.json({ success: false, error: 'Tab không hợp lệ' }, { status: 400 });
    }

    // Xác định điều kiện lọc theo công ty / người tạo khi không phải ADMIN
    let creatorFilter = '';
    const setupAuthParams = (req: sql.Request, prefix = '') => {
      if (auth && !auth.isAdmin) {
        if (auth.congTyId) {
          if (!req.parameters || !req.parameters['authCongTyId']) {
            req.input('authCongTyId', auth.congTyId);
          }
          if (!req.parameters || !req.parameters['authUsername']) {
            req.input('authUsername', auth.user?.tenDangNhap || '');
          }
          return ` AND (${prefix}nguoiTao = @authUsername OR ${prefix}nguoiTao IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WHERE congTyId = @authCongTyId))`;
        } else if (auth.user?.tenDangNhap) {
          if (!req.parameters || !req.parameters['authUsername']) {
            req.input('authUsername', auth.user.tenDangNhap);
          }
          return ` AND ${prefix}nguoiTao = @authUsername`;
        }
      }
      return '';
    };

    let parsedBody: any = null;
    try {
      const rawText = await request.text();
      if (rawText && rawText.trim()) {
        parsedBody = JSON.parse(rawText);
      }
    } catch {}

    const rawIdsParam = searchParams.get('ids');
    const requestedDeleteIds: number[] = Array.isArray(parsedBody?.ids)
      ? parsedBody.ids.map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0)
      : rawIdsParam
      ? rawIdsParam
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isInteger(n) && n > 0)
      : [];

    if (!normalizedNgay && !(tab === 'cuoc-xe-dong-ho' && requestedDeleteIds.length > 0)) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng chọn ngày/ca đối soát cụ thể trước khi thực hiện xóa dữ liệu!' },
        { status: 400 }
      );
    }

    // 1. Tab HỢP ĐỒNG / TOUR: Chỉ xóa dữ liệu import, tuyệt đối KHÔNG xóa cuốc từ ngày hôm khác chuyển qua (isQua5h = 1)
    if (tab === 'hop-dong-tour') {
      const delReq = pool.request();
      delReq.input('caDoiSoat', sql.VarChar(20), normalizedNgay);
      const authFilter =
        auth && !auth.isAdmin && auth.congTyId
          ? ` AND ${buildCompanyHopDongSqlFilter(auth.congTyId, '')}`
          : setupAuthParams(delReq, '');

      // Reset các cuốc xe đồng hồ chỉ của các hợp đồng import sắp bị xóa (bảo lưu nguyên vẹn hợp đồng chuyển ca / qua 5h)
      await delReq.query(`
        UPDATE dh
        SET dh.maHopDong = NULL,
            dh.giaHopDong = NULL,
            dh.kmVuot = 0,
            dh.tienTruyThuKm = 0,
            dh.phutChoVuot = 0,
            dh.tienTruyThuGioCho = 0,
            dh.tienTruyThuChenhLech = 0,
            dh.tongTruyThu = 0,
            dh.doanhThuThucTe = CASE 
              WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL OR dh.idCuocApp IS NOT NULL THEN dh.doanhThuThucTe
              ELSE dh.thanhTien 
            END,
            dh.loaiCuoc = CASE 
              WHEN dh.idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
              WHEN dh.idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
              WHEN dh.idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng'
              ELSE N'Cuốc lẻ'
            END,
            dh.maCuoc = COALESCE(dh.orderIdXanhSm, dh.maCuocVnpay, dh.maCuocApp),
            dh.isManualHopDong = 0
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
        WHERE dh.maHopDong IN (
          SELECT maHopDong FROM [checker-namthang].[dbo].[duLieuHopDongTour]
          WHERE caDoiSoat = @caDoiSoat
            AND ISNULL(isQua5h, 0) = 0 
            AND thoiGianChuyenQua5h IS NULL 
            AND (ngayGoc IS NULL OR ngayGoc = caDoiSoat)
            AND NOT (ISNULL(isQua5h, 0) = 1 OR thoiGianChuyenQua5h IS NOT NULL OR (ngayGoc IS NOT NULL AND ngayGoc <> caDoiSoat))
            ${authFilter}
        );

        DELETE FROM [checker-namthang].[dbo].[duLieuHopDongTour]
        WHERE caDoiSoat = @caDoiSoat
          AND ISNULL(isQua5h, 0) = 0 
          AND thoiGianChuyenQua5h IS NULL 
          AND (ngayGoc IS NULL OR ngayGoc = caDoiSoat)
          AND NOT (ISNULL(isQua5h, 0) = 1 OR thoiGianChuyenQua5h IS NOT NULL OR (ngayGoc IS NOT NULL AND ngayGoc <> caDoiSoat))
          ${authFilter};
      `);

      // Đồng bộ lại với các hợp đồng còn lại (hợp đồng chuyển qua từ ngày khác)
      try {
        await dongBoTatCaCuocXeHopDong(pool, normalizedNgay || undefined, auth?.isAdmin ? null : (auth?.congTyId ?? null));
      } catch { }

      return NextResponse.json({
        success: true,
        message: `Đã xóa dữ liệu import tab Hợp đồng / Tour${normalizedNgay ? ` của ca ${normalizedNgay}` : ''}! Các cuốc từ ngày hôm khác chuyển qua được bảo lưu nguyên vẹn.`,
      });
    }

    // 2. Tab XANH SM: Chỉ xóa dữ liệu import, tuyệt đối KHÔNG xóa cuốc từ ngày hôm khác chuyển qua
    if (tab === 'cuoc-xe-xanh-sm') {
      const delReq = pool.request();
      delReq.input('caDoiSoat', sql.VarChar(20), normalizedNgay || null);
      const authFilter = setupAuthParams(delReq, '');

      await delReq.query(`
        UPDATE dh
        SET dh.idXanhSm = NULL,
            dh.orderIdXanhSm = NULL,
            dh.loaiCuoc = CASE 
              WHEN dh.idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
              WHEN dh.maHopDong IS NOT NULL THEN N'Cuốc hợp đồng' 
              WHEN dh.idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng'
              ELSE N'Cuốc lẻ' 
            END,
            dh.maCuoc = COALESCE(dh.maCuocVnpay, dh.maHopDong, dh.maCuocApp),
            dh.doanhThuThucTe = CASE 
              WHEN dh.idCuocVnpay IS NOT NULL OR dh.idCuocApp IS NOT NULL THEN dh.doanhThuThucTe
              WHEN dh.maHopDong IS NOT NULL THEN CASE 
                WHEN ISNULL(dh.kmVuot, 0) = 0 AND ISNULL(dh.tongTruyThu, 0) = 0 AND ISNULL(dh.giaHopDong, 0) > 0 AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 THEN dh.thanhTien
                ELSE ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0) - ISNULL((SELECT TOP 1 ISNULL(tienKhuyenMai, 0) FROM [checker-namthang].[dbo].[duLieuHopDongTour] WHERE maHopDong = dh.maHopDong OR cuocDongHoId = dh.id), 0)
              END
              ELSE dh.thanhTien 
            END
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
        WHERE dh.idXanhSm IN (
          SELECT id FROM [checker-namthang].[dbo].[duLieuCuocXanhSm]
          WHERE ISNULL(isQua5h, 0) = 0 
            AND thoiGianChuyenQua5h IS NULL 
            AND (ngayGoc IS NULL OR ngayGoc = caDoiSoat)
            AND (@caDoiSoat IS NULL OR caDoiSoat = @caDoiSoat)
            ${authFilter}
        );

        DELETE FROM [checker-namthang].[dbo].[duLieuCuocXanhSm]
        WHERE ISNULL(isQua5h, 0) = 0 
          AND thoiGianChuyenQua5h IS NULL 
          AND (ngayGoc IS NULL OR ngayGoc = caDoiSoat)
          AND (@caDoiSoat IS NULL OR caDoiSoat = @caDoiSoat)
          ${authFilter};
      `);

      try {
        await dongBoTatCaCuocXeXanhSm(pool, normalizedNgay || undefined);
      } catch { }

      return NextResponse.json({
        success: true,
        message: `Đã xóa dữ liệu import tab Cuốc xe Xanh SM${normalizedNgay ? ` của ca ${normalizedNgay}` : ''}! Các cuốc từ ngày hôm khác chuyển qua được bảo lưu nguyên vẹn.`,
      });
    }

    // 3. Tab APP KHÁCH HÀNG: Chỉ xóa dữ liệu import, tuyệt đối KHÔNG xóa cuốc từ ngày hôm khác chuyển qua
    if (tab === 'cuoc-xe-app') {
      const delReq = pool.request();
      delReq.input('caDoiSoat', sql.VarChar(20), normalizedNgay || null);
      const authFilter = setupAuthParams(delReq, '');

      await delReq.query(`
        UPDATE dh
        SET dh.idCuocApp = NULL,
            dh.maCuocApp = NULL,
            dh.loaiCuoc = CASE 
              WHEN dh.idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
              WHEN dh.idCuocVnpay IS NOT NULL THEN N'Cuốc app VNPAY'
              WHEN dh.maHopDong IS NOT NULL THEN N'Cuốc hợp đồng' 
              ELSE N'Cuốc lẻ' 
            END,
            dh.maCuoc = COALESCE(dh.orderIdXanhSm, dh.maCuocVnpay, dh.maHopDong),
            dh.doanhThuThucTe = CASE 
              WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocVnpay IS NOT NULL THEN dh.doanhThuThucTe
              WHEN dh.maHopDong IS NOT NULL THEN CASE 
                WHEN ISNULL(dh.kmVuot, 0) = 0 AND ISNULL(dh.tongTruyThu, 0) = 0 AND ISNULL(dh.giaHopDong, 0) > 0 AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 THEN dh.thanhTien
                ELSE ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0) - ISNULL((SELECT TOP 1 ISNULL(tienKhuyenMai, 0) FROM [checker-namthang].[dbo].[duLieuHopDongTour] WHERE maHopDong = dh.maHopDong OR cuocDongHoId = dh.id), 0)
              END
              ELSE dh.thanhTien 
            END
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
        WHERE dh.idCuocApp IN (
          SELECT id FROM [checker-namthang].[dbo].[duLieuCuocApp]
          WHERE ISNULL(isQua5h, 0) = 0 
            AND thoiGianChuyenQua5h IS NULL 
            AND (ngayGoc IS NULL OR ngayGoc = caDoiSoat)
            AND (@caDoiSoat IS NULL OR caDoiSoat = @caDoiSoat)
            ${authFilter}
        );

        DELETE FROM [checker-namthang].[dbo].[duLieuCuocApp]
        WHERE ISNULL(isQua5h, 0) = 0 
          AND thoiGianChuyenQua5h IS NULL 
          AND (ngayGoc IS NULL OR ngayGoc = caDoiSoat)
          AND (@caDoiSoat IS NULL OR caDoiSoat = @caDoiSoat)
          ${authFilter};
      `);

      try {
        await dongBoTatCaCuocXeApp(pool, normalizedNgay || undefined);
      } catch { }

      return NextResponse.json({
        success: true,
        message: `Đã xóa dữ liệu import tab Cuốc xe App Khách Hàng${normalizedNgay ? ` của ca ${normalizedNgay}` : ''}! Các cuốc từ ngày hôm khác chuyển qua được bảo lưu nguyên vẹn.`,
      });
    }

    // 3.1 Tab Khuyến mãi App Khách Hàng: Đặt lại tiền khuyến mãi về 0
    if (tab === 'khuyen-mai-app') {
      const delReq = pool.request();
      delReq.input('caDoiSoat', sql.VarChar(20), normalizedNgay || null);

      await delReq.query(`
        UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
        SET tienKhuyenMai = 0
        WHERE (@caDoiSoat IS NULL OR caDoiSoat = @caDoiSoat)
          ${setupAuthParams(delReq, '')};
      `);

      invalidateCheckerCache();
      return NextResponse.json({
        success: true,
        message: `Đã đặt lại Tiền khuyến mãi về 0 cho tất cả cuốc xe App Khách Hàng${normalizedNgay ? ` của ca ${normalizedNgay}` : ''}!`,
      });
    }

    // 4. Tab VNPAY: Chỉ xóa dữ liệu import, tuyệt đối KHÔNG xóa cuốc từ ngày hôm khác chuyển qua
    if (tab === 'cuoc-xe-vnpay') {
      const delReq = pool.request();
      delReq.input('caDoiSoat', sql.VarChar(20), normalizedNgay || null);
      const authFilter = setupAuthParams(delReq, '');

      await delReq.query(`
        UPDATE dh
        SET dh.idCuocVnpay = NULL,
            dh.maCuocVnpay = NULL,
            dh.loaiCuoc = CASE 
              WHEN dh.idXanhSm IS NOT NULL THEN N'Cuốc app Xanh SM'
              WHEN dh.maHopDong IS NOT NULL THEN N'Cuốc hợp đồng' 
              WHEN dh.idCuocApp IS NOT NULL THEN N'Cuốc app khách hàng'
              ELSE N'Cuốc lẻ' 
            END,
            dh.maCuoc = COALESCE(dh.orderIdXanhSm, dh.maHopDong, dh.maCuocApp),
            dh.doanhThuThucTe = CASE 
              WHEN dh.idXanhSm IS NOT NULL OR dh.idCuocApp IS NOT NULL THEN dh.doanhThuThucTe
              WHEN dh.maHopDong IS NOT NULL THEN CASE 
                WHEN ISNULL(dh.kmVuot, 0) = 0 AND ISNULL(dh.tongTruyThu, 0) = 0 AND ISNULL(dh.giaHopDong, 0) > 0 AND ROUND(ISNULL(dh.kmCoKhach, 0), 0) < 20 THEN dh.thanhTien
                ELSE ISNULL(dh.giaHopDong, 0) + ISNULL(dh.tongTruyThu, 0) - ISNULL((SELECT TOP 1 ISNULL(tienKhuyenMai, 0) FROM [checker-namthang].[dbo].[duLieuHopDongTour] WHERE maHopDong = dh.maHopDong OR cuocDongHoId = dh.id), 0)
              END
              ELSE dh.thanhTien 
            END
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
        WHERE dh.idCuocVnpay IN (
          SELECT id FROM [checker-namthang].[dbo].[duLieuCuocVnpay]
          WHERE ISNULL(isQua5h, 0) = 0 
            AND thoiGianChuyenQua5h IS NULL 
            AND (ngayGoc IS NULL OR ngayGoc = caDoiSoat)
            AND (@caDoiSoat IS NULL OR caDoiSoat = @caDoiSoat)
            ${authFilter}
        );

        DELETE FROM [checker-namthang].[dbo].[duLieuCuocVnpay]
        WHERE ISNULL(isQua5h, 0) = 0 
          AND thoiGianChuyenQua5h IS NULL 
          AND (ngayGoc IS NULL OR ngayGoc = caDoiSoat)
          AND (@caDoiSoat IS NULL OR caDoiSoat = @caDoiSoat)
          ${authFilter};
      `);

      try {
        await dongBoTatCaCuocXeVnpay(pool, normalizedNgay || undefined);
      } catch { }

      return NextResponse.json({
        success: true,
        message: `Đã xóa dữ liệu import tab Cuốc xe VNPAY${normalizedNgay ? ` của ca ${normalizedNgay}` : ''}! Các cuốc từ ngày hôm khác chuyển qua được bảo lưu nguyên vẹn.`,
      });
    }

    // Tab cuoc-xe-dong-ho:
    // - Hỗ trợ xóa từng dòng / nhiều dòng được chọn (ids)
    // - Khi xóa toàn bộ dữ liệu của ca: xóa TẤT CẢ các dòng thuộc ca & phạm vi đơn vị (bao gồm cả dòng đã trừ quá 5h, test xe / cụp cò / xuống ca)
    if (tab === 'cuoc-xe-dong-ho') {
      const delReq = pool.request();
      delReq.input('caDoiSoat', sql.VarChar(20), normalizedNgay || null);

      let dhScopeSql = '';
      if (auth && !auth.isAdmin) {
        const cid = Number(auth.congTyId || 0);
        const soHieuExpr =
          cid === 1
            ? `dh.soHieu LIKE 'AG%'`
            : cid === 2
            ? `(dh.soHieu LIKE 'RG%' OR dh.soHieu LIKE 'KG%' OR dh.soHieu LIKE 'TH%')`
            : cid === 3
            ? `(dh.soHieu LIKE 'VL%' OR dh.soHieu LIKE 'CT%')`
            : cid === 4
            ? `(dh.soHieu LIKE 'BL%' OR dh.soHieu LIKE 'ST%' OR dh.soHieu LIKE 'HG%')`
            : cid === 5
            ? `(dh.soHieu LIKE 'CM%' OR (LTRIM(RTRIM(ISNULL(dh.soHieu, ''))) <> '' AND LTRIM(RTRIM(dh.soHieu)) NOT LIKE '[A-Z]%'))`
            : cid === 6
            ? `dh.soHieu LIKE 'PQ%'`
            : '';

        if (cid > 0 && soHieuExpr) {
          delReq.input('authCongTyId', sql.Int, cid);
          delReq.input('authUsername', sql.NVarChar, auth.user?.tenDangNhap || '');
          dhScopeSql = `
            AND (
              (ISNULL(LTRIM(RTRIM(dh.soHieu)), '') <> '' AND (${soHieuExpr}))
              OR dh.nguoiTao = @authUsername
              OR dh.nguoiTao IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WHERE congTyId = @authCongTyId)
            )
            AND (
              (ISNULL(LTRIM(RTRIM(dh.soHieu)), '') <> '' AND (${soHieuExpr}))
              OR dh.nguoiTao IS NULL
              OR dh.nguoiTao NOT IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WHERE congTyId IS NOT NULL AND congTyId <> @authCongTyId)
            )
          `;
        } else {
          dhScopeSql = setupAuthParams(delReq, 'dh.');
        }
      }

      if (requestedDeleteIds.length > 0) {
        delReq.input('deleteIdsJson', sql.VarChar(sql.MAX), JSON.stringify(requestedDeleteIds));
        const delRes = await delReq.query(`
          SET NOCOUNT ON;
          DROP TABLE IF EXISTS #TargetDeleteDh;

          SELECT dh.id
          INTO #TargetDeleteDh
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          INNER JOIN OPENJSON(@deleteIdsJson) WITH (id INT '$') j ON dh.id = j.id
          WHERE 1=1
            ${dhScopeSql};

          UPDATE [checker-namthang].[dbo].[duLieuHopDongTour]
          SET cuocDongHoId = NULL, daDoDuoc = 0
          WHERE cuocDongHoId IN (SELECT id FROM #TargetDeleteDh);

          UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
          SET cuocDongHoId = NULL,
              kmThucTe = NULL,
              giaDongHo = NULL,
              chenhLechKm = NULL,
              chenhLechChoPhep = NULL,
              isVuotNguongKm = 0,
              isManualMatch = 0,
              doanhThuThucTe = ISNULL(totalPayDisplay, ISNULL(veViGsm, 0))
          WHERE cuocDongHoId IN (SELECT id FROM #TargetDeleteDh);

          UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
          SET cuocDongHoId = NULL,
              kmThucTe = NULL,
              giaDongHo = NULL,
              chenhLechKm = NULL,
              chenhLechChoPhep = NULL,
              isVuotNguongKm = 0,
              isManualMatch = 0,
              doanhThuThucTe = ISNULL(giaApp, 0)
          WHERE cuocDongHoId IN (SELECT id FROM #TargetDeleteDh);

          UPDATE [checker-namthang].[dbo].[duLieuCuocVnpay]
          SET cuocDongHoId = NULL,
              kmThucTe = NULL,
              giaDongHo = NULL,
              chenhLechKm = NULL,
              chenhLechChoPhep = NULL,
              isVuotNguongKm = 0,
              isManualMatch = 0,
              doanhThuThucTe = ISNULL(veViVnpay, ISNULL(doanhThuVnpay, 0))
          WHERE cuocDongHoId IN (SELECT id FROM #TargetDeleteDh);

          DELETE FROM [checker-namthang].[dbo].[duLieuCuocDongHo]
          WHERE id IN (SELECT id FROM #TargetDeleteDh);

          SELECT @@ROWCOUNT AS deletedCount;
        `);
        const deletedCount = Number(delRes.recordset?.[0]?.deletedCount ?? requestedDeleteIds.length);
        invalidateCheckerCache('delete-dong-ho-rows');
        invalidateShiftWorksCache(normalizedNgay || undefined);
        return NextResponse.json({
          success: true,
          deletedCount,
          message: `Đã xóa ${deletedCount} dòng cuốc xe đồng hồ đã chọn!`,
        });
      }

      const delAllRes = await delReq.query(`
        SET NOCOUNT ON;
        DROP TABLE IF EXISTS #TargetDeleteAllDh;

        SELECT dh.id
        INTO #TargetDeleteAllDh
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
        WHERE (
          @caDoiSoat IS NULL
          OR dh.caDoiSoat = @caDoiSoat
          OR dh.ngayGoc = @caDoiSoat
          OR (
            dh.caDoiSoat IS NULL
            AND dh.batDau >= DATEADD(hour, 5, CAST(CAST(@caDoiSoat AS DATE) AS DATETIME))
            AND dh.batDau < DATEADD(hour, 29, CAST(CAST(@caDoiSoat AS DATE) AS DATETIME))
          )
        )
        ${dhScopeSql};

        UPDATE [checker-namthang].[dbo].[duLieuHopDongTour]
        SET cuocDongHoId = NULL, daDoDuoc = 0
        WHERE cuocDongHoId IN (SELECT id FROM #TargetDeleteAllDh);

        UPDATE [checker-namthang].[dbo].[duLieuCuocXanhSm]
        SET cuocDongHoId = NULL,
            kmThucTe = NULL,
            giaDongHo = NULL,
            chenhLechKm = NULL,
            chenhLechChoPhep = NULL,
            isVuotNguongKm = 0,
            isManualMatch = 0,
            doanhThuThucTe = ISNULL(totalPayDisplay, ISNULL(veViGsm, 0))
        WHERE cuocDongHoId IN (SELECT id FROM #TargetDeleteAllDh);

        UPDATE [checker-namthang].[dbo].[duLieuCuocApp]
        SET cuocDongHoId = NULL,
            kmThucTe = NULL,
            giaDongHo = NULL,
            chenhLechKm = NULL,
            chenhLechChoPhep = NULL,
            isVuotNguongKm = 0,
            isManualMatch = 0,
            doanhThuThucTe = ISNULL(giaApp, 0)
        WHERE cuocDongHoId IN (SELECT id FROM #TargetDeleteAllDh);

        UPDATE [checker-namthang].[dbo].[duLieuCuocVnpay]
        SET cuocDongHoId = NULL,
            kmThucTe = NULL,
            giaDongHo = NULL,
            chenhLechKm = NULL,
            chenhLechChoPhep = NULL,
            isVuotNguongKm = 0,
            isManualMatch = 0,
            doanhThuThucTe = ISNULL(veViVnpay, ISNULL(doanhThuVnpay, 0))
        WHERE cuocDongHoId IN (SELECT id FROM #TargetDeleteAllDh);

        DELETE FROM [checker-namthang].[dbo].[duLieuCuocDongHo]
        WHERE id IN (SELECT id FROM #TargetDeleteAllDh);

        SELECT @@ROWCOUNT AS deletedCount;
      `);
      const deletedAllCount = Number(delAllRes.recordset?.[0]?.deletedCount ?? 0);
      invalidateCheckerCache('delete-all-dong-ho');
      invalidateShiftWorksCache(normalizedNgay || undefined);
      return NextResponse.json({
        success: true,
        deletedCount: deletedAllCount,
        message: `Đã xóa toàn bộ ${deletedAllCount} dòng Cuốc xe đồng hồ (thô)${normalizedNgay ? ` của ca ${normalizedNgay}` : ''} (bao gồm cả các dòng đã trừ quá 5h, test xe/cụp cò)!`,
      });
    }

    // Tab so-lieu-cuoc-khach: Xóa toàn bộ số liệu cuốc khách rà soát (staging), lịch sử chốt (nếu trong ca được phép chốt) và kết quả đối soát theo đúng phạm vi công ty
    if (tab === 'so-lieu-cuoc-khach') {
      const delReq = pool.request();
      delReq.input('caDoiSoat', sql.VarChar(20), normalizedNgay || null);
      const authFilter = setupAuthParams(delReq, '');

      const scopedCongTyId = auth && !auth.isAdmin ? (auth.congTyId ?? -1) : null;
      if (scopedCongTyId !== null && scopedCongTyId <= 0) {
        return NextResponse.json(
          { success: false, error: 'Tài khoản chưa được phân quyền công ty để xóa số liệu cuốc khách!' },
          { status: 403 }
        );
      }

      const buildSoHieuCompanyCond = (col: string) =>
        scopedCongTyId === 1
          ? `(${col} LIKE 'AG%')`
          : scopedCongTyId === 2
          ? `(${col} LIKE 'RG%' OR ${col} LIKE 'KG%' OR ${col} LIKE 'TH%')`
          : scopedCongTyId === 3
          ? `(${col} LIKE 'VL%' OR ${col} LIKE 'CT%')`
          : scopedCongTyId === 4
          ? `(${col} LIKE 'BL%' OR ${col} LIKE 'ST%' OR ${col} LIKE 'HG%')`
          : scopedCongTyId === 5
          ? `(${col} LIKE 'CM%' OR (LTRIM(RTRIM(ISNULL(${col}, ''))) <> '' AND LTRIM(RTRIM(${col})) NOT LIKE '[A-Z]%'))`
          : scopedCongTyId === 6
          ? `(${col} LIKE 'PQ%')`
          : '1=1';

      const ckScopeWhere =
        scopedCongTyId !== null
          ? ` AND (
              ${buildSoHieuCompanyCond('s.soHieu')}
              OR (
                ISNULL(LTRIM(RTRIM(s.soHieu)), '') = ''
                AND ISNULL(LTRIM(RTRIM(s.bienKiemSoat)), '') <> ''
                AND EXISTS (
                  SELECT 1 FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
                  WHERE UPPER(REPLACE(REPLACE(REPLACE(ISNULL(pt.bienKiemSoat, ''), '-', ''), '.', ''), ' ', ''))
                      = UPPER(REPLACE(REPLACE(REPLACE(ISNULL(s.bienKiemSoat, ''), '-', ''), '.', ''), ' ', ''))
                    AND ${buildSoHieuCompanyCond('pt.soTai')}
                )
              )
            )`
          : '';

      const dhScopeWhere =
        scopedCongTyId !== null
          ? ` AND (
              (ISNULL(LTRIM(RTRIM(dh.soHieu)), '') <> '' AND ${buildSoHieuCompanyCond('dh.soHieu')})
              OR (ISNULL(LTRIM(RTRIM(dh.soHieu)), '') = '' ${authFilter ? ` AND (1=1 ${authFilter.replace(/\bnguoiTao\b/g, 'dh.nguoiTao')})` : ' AND 1=0'})
            )`
          : '';

      const kqScopeWhere =
        scopedCongTyId !== null ? ` AND ${buildSoHieuCompanyCond('soTai')}` : '';

      let authChotWhere = '';
      if (scopedCongTyId !== null) {
        delReq.input('authHoTen', sql.NVarChar, auth?.user?.hoTen || '');
        delReq.input('authTenDangNhap', sql.NVarChar, auth?.user?.tenDangNhap || '');
        delReq.input('authChotCongTyId', sql.Int, scopedCongTyId);
        authChotWhere = ` AND (
          l.congTyId = @authChotCongTyId
          OR (
            l.congTyId IS NULL
            AND (
              l.nguoiChot = @authHoTen
              OR l.nguoiChot = @authTenDangNhap
              OR l.nguoiChot IN (SELECT hoTen FROM [checker-namthang].[dbo].[taiKhoan] WHERE congTyId = @authChotCongTyId)
              OR l.nguoiChot IN (SELECT tenDangNhap FROM [checker-namthang].[dbo].[taiKhoan] WHERE congTyId = @authChotCongTyId)
            )
          )
        )`;
      }
      const authChotWhereDirect = authChotWhere.replace(/\bl\./g, '');

      // Chỉ xóa bản chốt chính thức (chotId > 0) nếu ca đang chọn >= today - 1 (giờ VN); các ngày cũ đã khóa chốt thì bảo lưu bản chốt chính thức
      const vnYesterdayMs = Date.now() + 7 * 3600 * 1000 - 24 * 3600 * 1000;
      const vnY = new Date(vnYesterdayMs);
      const allowedYesterdayIso = `${vnY.getUTCFullYear()}-${String(vnY.getUTCMonth() + 1).padStart(2, '0')}-${String(vnY.getUTCDate()).padStart(2, '0')}`;
      const allowClearFinalizedChot = Boolean(normalizedNgay && normalizedNgay >= allowedYesterdayIso);

      if (normalizedNgay) {
        await delReq.query(`
          DELETE s
          FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] s
          WHERE s.chotId = 0 AND s.ngayDoiSoat = @caDoiSoat ${ckScopeWhere};

          ${
            allowClearFinalizedChot
              ? `
          DELETE s
          FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] s
          INNER JOIN [checker-namthang].[dbo].[lichSuChotDoanhThu] l ON s.chotId = l.id
          WHERE (l.ngayChot = @caDoiSoat OR s.ngayDoiSoat = @caDoiSoat)
            ${authChotWhere};

          DELETE FROM [checker-namthang].[dbo].[lichSuChotDoanhThu]
          WHERE ngayChot = @caDoiSoat ${authChotWhereDirect};
          `
              : ''
          }

          DELETE FROM [checker-namthang].[dbo].[ketQuaDoiSoatCuocKhach]
          WHERE (ngayDoiSoat = @caDoiSoat OR CONVERT(VARCHAR(10), DATEADD(hour, -5, thoiGianTao), 23) = @caDoiSoat)
            ${kqScopeWhere};

          ${
            allowClearFinalizedChot
              ? `
          UPDATE dh
          SET dh.thoiGianCho = NULL,
              dh.thucThu = NULL,
              dh.ckBatDau = NULL,
              dh.ckKetThuc = NULL,
              dh.lanChot = NULL,
              dh.thoiGianChot = NULL
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
          WHERE (dh.caDoiSoat = @caDoiSoat OR (dh.caDoiSoat IS NULL AND CONVERT(VARCHAR(10), DATEADD(hour, -5, dh.batDau), 23) = @caDoiSoat))
            ${dhScopeWhere};
          `
              : ''
          }
        `);
      } else {
        await delReq.query(`
          DELETE s
          FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] s
          WHERE s.chotId = 0 ${ckScopeWhere};
        `);
      }

      if (allowClearFinalizedChot) {
        await capNhatTruyThuHopDongDaGhep(pool, normalizedNgay || undefined);
      }
      invalidateCheckerCache('delete-cuoc-khach');
      invalidateShiftWorksCache(normalizedNgay || undefined);

      return NextResponse.json({
        success: true,
        message: `Đã xóa toàn bộ số liệu cuốc khách${normalizedNgay ? ` của ca ${normalizedNgay}` : ''}!`,
      });
    }

    // Các bảng còn lại: danh-sach-len-ca, tra-truoc-tra-sau
    const delReq = pool.request();
    if (tab === 'tra-truoc-tra-sau') {
      delReq.input('caDoiSoat', sql.VarChar(20), normalizedNgay || null);
      await delReq.query(`
        IF EXISTS (SELECT * FROM [checker-namthang].sys.tables WHERE name = 'duLieuTraTruocTraSau')
        BEGIN
          DELETE FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau]
          WHERE (@caDoiSoat IS NULL OR caDoiSoat = @caDoiSoat OR CONVERT(VARCHAR(10), DATEADD(hour, -5, thoiDiemGiaoDich), 23) = @caDoiSoat)
            ${setupAuthParams(delReq, '')};
        END
      `);
      invalidateCheckerCache();
      return NextResponse.json({
        success: true,
        message: `Đã xóa dữ liệu import tab Trả Trước / Trả Sau${normalizedNgay ? ` của ca ${normalizedNgay}` : ''}!`,
      });
    }

    if (normalizedNgay && tab === 'danh-sach-len-ca') {
      delReq.input('caDoiSoat', sql.VarChar(20), normalizedNgay);
      const col = 'thoiGianLenCa';
      await delReq.query(`DELETE FROM [checker-namthang].[dbo].[${table}] WHERE CONVERT(VARCHAR(10), DATEADD(hour, -5, ${col}), 23) = @caDoiSoat ${setupAuthParams(delReq, '')}`);
    } else {
      await delReq.query(`DELETE FROM [checker-namthang].[dbo].[${table}] WHERE 1=1 ${setupAuthParams(delReq, '')}`);
    }

    invalidateCheckerCache();
    return NextResponse.json({
      success: true,
      message: `Đã xóa dữ liệu bảng ${table}!`,
    });
  } catch (error: any) {
    console.error('Error clearing data:', error);
    return NextResponse.json({ success: false, error: error?.message }, { status: 500 });
  }
}
