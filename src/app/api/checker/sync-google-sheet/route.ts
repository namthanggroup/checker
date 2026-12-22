import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import {
  ensureCauHinhGoogleSheetTable,
  extractSpreadsheetId,
} from '@/app/api/checker/google-sheet-config/route';
import { dongBoTatCaCuocXeHopDong } from '@/lib/checkerHopDongCalc';
import { dongBoTatCaCuocXeXanhSm } from '@/lib/checkerXanhSmCalc';
import { dongBoTatCaCuocXeApp } from '@/lib/checkerAppCalc';
import { dongBoTatCaCuocXeVnpay } from '@/lib/checkerVnpayCalc';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import {
  CK_STRICT_SECOND_MATCH_FROM_CA,
  isStrictSecondCkMatchShift,
  buildStrict1To1CkDhMatchSql,
} from '@/lib/ckDhMatchSql';
import {
  detectBatchCurrencyDotIsDecimal,
  detectEnglishDecimalDotFromSamples,
  isCurrencyHeaderName,
  isSmartCurrencyShift,
  parseSmartVNCurrency,
} from '@/lib/ckCurrencyParse';
import sql from 'mssql';
import * as XLSX from 'xlsx';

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
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Date) {
    return isNaN(val.getTime()) || val.getFullYear() < 2000 ? null : val;
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val <= 30000) return null;
    const ms = Math.round((val - 25569) * 86400 * 1000);
    const d = new Date(ms);
    const offset = d.getTimezoneOffset() * 60000;
    const adjusted = new Date(ms + offset);
    return isNaN(adjusted.getTime()) || adjusted.getFullYear() < 2000 ? null : adjusted;
  }
  const str = String(val).trim();
  if (
    !str ||
    str === '-' ||
    str === '—' ||
    str === '0' ||
    /^0{1,2}:0{2}(?::0{2})?$/.test(str) ||
    /^(null|undefined|#n\/a|#value!|#ref!)$/i.test(str)
  ) {
    return null;
  }

  const vnMatch = str.match(
    /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/
  );
  if (vnMatch) {
    let day = parseInt(vnMatch[1], 10);
    let month = parseInt(vnMatch[2], 10) - 1;
    let year = parseInt(vnMatch[3], 10);
    if (year < 100) year += 2000;
    if (year < 2000) return null;
    const hour = vnMatch[4] ? parseInt(vnMatch[4], 10) : 0;
    const min = vnMatch[5] ? parseInt(vnMatch[5], 10) : 0;
    const sec = vnMatch[6] ? parseInt(vnMatch[6], 10) : 0;

    if (day <= 12 && month + 1 > 12) {
      const temp = day;
      day = month + 1;
      month = temp - 1;
    }
    const parsedVn = new Date(year, month, day, hour, min, sec);
    return isNaN(parsedVn.getTime()) || parsedVn.getFullYear() < 2000 ? null : parsedVn;
  }

  const isoMatch = str.match(
    /^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/
  );
  if (isoMatch) {
    const year = parseInt(isoMatch[1], 10);
    if (year < 2000) return null;
    const month = parseInt(isoMatch[2], 10) - 1;
    const day = parseInt(isoMatch[3], 10);
    const hour = isoMatch[4] ? parseInt(isoMatch[4], 10) : 0;
    const min = isoMatch[5] ? parseInt(isoMatch[5], 10) : 0;
    const sec = isoMatch[6] ? parseInt(isoMatch[6], 10) : 0;
    const parsedIso = new Date(year, month, day, hour, min, sec);
    return isNaN(parsedIso.getTime()) || parsedIso.getFullYear() < 2000 ? null : parsedIso;
  }

  const d = new Date(str);
  return isNaN(d.getTime()) || d.getFullYear() < 2000 ? null : d;
}

function formatSqlDateTime(d: Date | null): string | null {
  if (!d || isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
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

function parseExcelWorksheet(
  ws: any,
  preserveWaitingMinutes = false,
  smartCurrencyShift = false
): any[] {
  if (!ws || !ws['!ref']) return [];
  try {
    const range = XLSX.utils.decode_range(ws['!ref']);
    const headers: string[] = [];
    for (let C = range.s.c; C <= range.e.c; ++C) {
      const cell = ws[XLSX.utils.encode_cell({ r: range.s.r, c: C })];
      headers.push(cell ? String(cell.v).trim().replace(/\r\n/g, '\n') : `col_${C}`);
    }

    let wsDotIsDecimal = false;
    if (smartCurrencyShift) {
      const currencySamples: string[] = [];
      const scanEndRow = Math.min(range.e.r, range.s.r + 500);
      for (let C = range.s.c; C <= range.e.c; ++C) {
        if (!isCurrencyHeaderName(headers[C - range.s.c])) continue;
        for (let R = range.s.r + 1; R <= scanEndRow; ++R) {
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

    const rows: any[] = [];
    for (let R = range.s.r + 1; R <= range.e.r; ++R) {
      const row: any = {};
      if (wsDotIsDecimal) {
        Object.defineProperty(row, '__wsDotIsDecimal', { value: true, enumerable: false });
      }
      let hasData = false;
      for (let C = range.s.c; C <= range.e.c; ++C) {
        const header = headers[C - range.s.c];
        if (!header) continue;
        const cell = ws[XLSX.utils.encode_cell({ r: R, c: C })];
        if (!cell) {
          row[header] = '';
          continue;
        }
        hasData = true;
        const hLower = header.toLowerCase();
        const hNoTone = preserveWaitingMinutes
          ? hLower
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .replace(/đ/g, 'd')
          : '';
        const isWaitingOrFeeCol =
          preserveWaitingMinutes &&
          (/\b(cho|phut|tien|phi)\b/.test(hNoTone) || hLower.includes('(p)'));

        if (
          !isWaitingOrFeeCol &&
          (hLower.includes('bắt đầu') ||
            hLower.includes('kết thúc') ||
            hLower.includes('ngày') ||
            hLower.includes('giờ') ||
            hLower.includes('thời gian') ||
            hLower.includes('thời điểm') ||
            hLower.includes('time') ||
            hLower.includes('date'))
        ) {
          if (typeof cell.v === 'number' && cell.v > 30000) {
            const d = XLSX.SSF.parse_date_code(cell.v);
            if (d) {
              const pad = (n: number) => String(n).padStart(2, '0');
              row[header] = `${pad(d.d)}/${pad(d.m)}/${d.y} ${pad(d.H)}:${pad(d.M)}:${pad(Math.round(d.S || 0))}`;
            } else {
              row[header] = cell.w || '';
            }
          } else if (typeof cell.v === 'number' && cell.v <= 30000) {
            row[header] = '';
          } else {
            row[header] = cell.w !== undefined ? cell.w : cell.v !== undefined ? cell.v : '';
          }
        } else if (cell.t === 'n') {
          if (typeof cell.w === 'string') {
            const wTrim = cell.w.trim();
            if (/^-?\d+[.,]\d{2}$/.test(wTrim)) {
              const parsedW = parseFloat(wTrim.replace(',', '.'));
              if (!isNaN(parsedW) && Math.abs(parsedW - cell.v) <= 0.01) {
                row[header] = parsedW;
                continue;
              }
            }
          }
          row[header] = cell.v;
        } else {
          if (wsDotIsDecimal && isCurrencyHeaderName(header) && typeof cell.v === 'string') {
            const trimmed = cell.v.trim();
            if (/^-?\d[\d.,]*$/.test(trimmed)) {
              row[header] = parseSmartVNCurrency(trimmed, true);
              continue;
            }
          }
          row[header] = cell.w !== undefined ? cell.w : cell.v !== undefined ? cell.v : '';
        }
      }
      if (hasData) rows.push(row);
    }
    return rows;
  } catch {
    return XLSX.utils.sheet_to_json(ws, { raw: true, defval: '' });
  }
}

function normalizeSheetName(s: string): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]/g, '');
}

function findSheetByName(
  sheetNames: string[],
  configuredName: string,
  fallbackKeyword: string
): string | null {
  const exact = sheetNames.find(
    (n) => n.trim().toLowerCase() === configuredName.trim().toLowerCase()
  );
  if (exact) return exact;
  const normConfig = normalizeSheetName(configuredName);
  const byNorm = sheetNames.find((n) => normalizeSheetName(n) === normConfig);
  if (byNorm) return byNorm;
  const byInc = sheetNames.find((n) => normalizeSheetName(n).includes(fallbackKeyword));
  return byInc || null;
}

function mapKhuVucToMaCongTy(khuVuc?: string | null): string | null {
  if (!khuVuc || khuVuc === 'ALL') return null;
  const kv = khuVuc.toLowerCase();
  if (kv.includes('an giang')) return 'CN_NTRG';
  if (kv.includes('phú quốc') || kv.includes('phu quoc') || kv.includes('67ha') || kv.includes('bãi thơm') || kv.includes('rạch vẹm') || kv.includes('grand world')) return 'NTPQ';
  if (kv.includes('rạch giá') || kv.includes('rach gia') || kv.includes('kiên giang') || kv.includes('tân hiệp') || kv.includes('hà tiên')) return 'NTRG';
  if (kv.includes('vĩnh long') || kv.includes('cần thơ')) return 'NTVL';
  if (kv.includes('bạc liêu') || kv.includes('sóc trăng') || kv.includes('hậu giang')) return 'NTBL';
  if (kv.includes('cà mau')) return 'BGCM';
  return null;
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json().catch(() => ({}));
    const {
      mode = 'both', // 'so-lieu-cuoc-khach' | 'cuoc-xe-dong-ho' | 'both'
      ngayDoiSoat,
      congTyId: requestedCongTyId,
      khuVuc: requestedKhuVuc,
    } = body;

    const pool = await getDbPool();
    await ensureCauHinhGoogleSheetTable(pool);

    const nguoiTao = auth?.user?.tenDangNhap || 'GoogleSheetSync';
    const isAdmin = !auth || auth.isAdmin;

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

    // Lấy danh sách cấu hình Google Sheet theo phân quyền công ty
    const cfgRes = await pool.request().query(`
      SELECT
        c.id AS congTyId,
        c.maCongTy,
        c.tenCongTy,
        ISNULL(cfg.sheetUrl, '') AS sheetUrl,
        ISNULL(NULLIF(LTRIM(RTRIM(cfg.sheetSoLieuCuocKhach)), ''), N'Số Liệu Cuốc Khách') AS sheetSoLieuCuocKhach,
        ISNULL(NULLIF(LTRIM(RTRIM(cfg.sheetCuocXeDongHo)), ''), N'Cuốc Xe Đồng Hồ (Thô)') AS sheetCuocXeDongHo
      FROM [checker-namthang].[dbo].[congTy] c
      LEFT JOIN [checker-namthang].[dbo].[cauHinhGoogleSheet] cfg ON c.id = cfg.congTyId
      ORDER BY c.id ASC
    `);

    const allConfigs = cfgRes.recordset || [];
    let targetConfigs = allConfigs;

    if (!isAdmin && auth?.congTyId) {
      targetConfigs = allConfigs.filter((c) => Number(c.congTyId) === Number(auth.congTyId));
    } else if (requestedCongTyId && requestedCongTyId !== 'ALL') {
      targetConfigs = allConfigs.filter((c) => Number(c.congTyId) === Number(requestedCongTyId));
    } else if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
      const mappedMa = mapKhuVucToMaCongTy(requestedKhuVuc);
      if (mappedMa) {
        targetConfigs = allConfigs.filter((c) => c.maCongTy === mappedMa);
      }
    } else {
      // Nếu là Admin và đang chọn Tất cả khu vực: lấy tất cả các công ty đã cấu hình link Google Sheet
      targetConfigs = allConfigs.filter((c) => String(c.sheetUrl || '').trim() !== '');
    }

    const activeConfigs = targetConfigs.filter((c) => String(c.sheetUrl || '').trim() !== '');
    if (activeConfigs.length === 0) {
      const targetName =
        targetConfigs.length === 1
          ? targetConfigs[0].tenCongTy
          : 'đơn vị đang chọn';
      return NextResponse.json(
        {
          success: false,
          error: `${targetName} chưa được cấu hình Link File Google Sheet. Vui lòng bấm nút "Cấu Hình Google Sheet" để dán đường dẫn file trước khi đồng bộ!`,
        },
        { status: 400 }
      );
    }

    const syncDongHo = mode === 'cuoc-xe-dong-ho' || mode === 'both';
    const syncCuocKhach = mode === 'so-lieu-cuoc-khach' || mode === 'both';

    let totalDongHoSynced = 0;
    let totalCuocKhachSynced = 0;
    const allStagingCuocKhachRows: any[] = [];
    const syncedCompanyNames: string[] = [];

    for (const cfg of activeConfigs) {
      const spreadsheetId = extractSpreadsheetId(cfg.sheetUrl);
      if (!spreadsheetId) {
        continue;
      }

      const exportUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=xlsx`;
      const res = await fetch(exportUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        cache: 'no-store',
      });

      if (!res.ok) {
        return NextResponse.json(
          {
            success: false,
            error: `Không thể tải File Google Sheet của ${cfg.tenCongTy} (HTTP ${res.status}). Vui lòng kiểm tra quyền chia sẻ Công khai của file Google Sheet.`,
          },
          { status: 400 }
        );
      }

      const arrayBuf = await res.arrayBuffer();
      const wb = XLSX.read(Buffer.from(arrayBuf), { type: 'buffer', cellDates: false });
      const sheetNames = wb.SheetNames || [];

      syncedCompanyNames.push(cfg.tenCongTy);

      // 1. ĐỒNG BỘ CUỐC XE ĐỒNG HỒ (THÔ) TRƯỚC (để có dữ liệu cho Số liệu cuốc khách đối chiếu ngay sau đó)
      if (syncDongHo) {
        const dhSheetName = findSheetByName(sheetNames, cfg.sheetCuocXeDongHo, 'dongho');
        if (!dhSheetName) {
          return NextResponse.json(
            {
              success: false,
              error: `Không tìm thấy sheet "${cfg.sheetCuocXeDongHo}" trong File Google Sheet của ${cfg.tenCongTy}. Các sheet hiện có: [${sheetNames.join(', ')}]`,
            },
            { status: 400 }
          );
        }

        const rawDhRows = parseExcelWorksheet(
          wb.Sheets[dhSheetName],
          isStrictSecondCkMatchShift(caDoiSoatTarget),
          isSmartCurrencyShift(caDoiSoatTarget)
        );
        if (rawDhRows.length > 0) {
          const dhDotIsDecimal = detectBatchCurrencyDotIsDecimal(rawDhRows, caDoiSoatTarget);
          const payloadItems = rawDhRows
            .map((r: any) => {
              const soHieu = String(
                findVal(r, ['soHieu', 'Số hiệu', 'Số Tài', 'soTai', 'Mã xe']) || ''
              ).trim();
              const bienSo = String(
                findVal(r, ['bienSo', 'Biển số', 'BKS', 'bienKiemSoat', 'Biển Kiểm Soát']) || ''
              ).trim();
              const batDau = parseVNDateTime(
                findVal(r, [
                  'batDau',
                  'Bắt đầu',
                  'Giờ Đón',
                  'Thời Gian',
                  'thoiGianTao',
                  'Giờ đi',
                  'Thời gian đón',
                  'GioDon',
                  'BatDau',
                ])
              );
              const ketThuc = parseVNDateTime(
                findVal(r, [
                  'ketThuc',
                  'Kết thúc',
                  'Giờ Trả',
                  'Thời Gian Kết Thúc',
                  'Giờ đến',
                  'Thời gian trả',
                  'GioTra',
                  'KetThuc',
                ])
              );
              const kmCoKhach = roundKm2(
                parseVNKM(
                  findVal(r, ['kmCoKhach', 'KM có khách', 'KM CK', 'Km khách', 'KmCoKhach'])
                )
              );
              const kmRong = roundKm2(
                parseVNKM(
                  findVal(r, ['kmRong', 'KM rỗng', 'KM Rỗng', 'KM trống', 'KmRong'])
                )
              );
              const rawTongKm = findVal(r, [
                'tongKm',
                'Tổng KM',
                'KM Tổng',
                'kmVanDoanh',
                'Tổng kilomet',
                'TongKm',
                'KmTong',
              ]);
              const tongKm =
                rawTongKm !== undefined && rawTongKm !== null && rawTongKm !== ''
                  ? roundKm2(parseVNKM(rawTongKm))
                  : roundKm2(kmCoKhach + kmRong);
              const thanhTien = parseSmartVNCurrency(
                findVal(r, [
                  'thanhTien',
                  'Thành tiền',
                  'Thành Tiền',
                  'Doanh Thu',
                  'doanhThu',
                  'Giá Thô',
                  'Tổng tiền',
                  'ThanhTien',
                ]),
                dhDotIsDecimal
              );
              const diemDau = String(
                findVal(r, [
                  'diemDau',
                  'Điểm đầu',
                  'Điểm Đi',
                  'Địa Điểm Đón',
                  'Điểm đón',
                  'DiemDau',
                  'DiemDi',
                ]) || ''
              )
                .trim()
                .slice(0, 255);
              const diemCuoi = String(
                findVal(r, [
                  'diemCuoi',
                  'Điểm cuối',
                  'Điểm Đón',
                  'Điểm Đến',
                  'Địa Điểm Trả',
                  'Điểm trả',
                  'DiemCuoi',
                  'DiemDon',
                  'DiemDen',
                ]) || ''
              )
                .trim()
                .slice(0, 255);
              const thoiGianCho = parseVNMinute(
                findVal(r, [
                  'thoiGianCho',
                  'Thời gian chờ (p)',
                  'Thời gian chờ',
                  'Phút chờ',
                  'Thời gian chờ (phút)',
                  'ThoiGianCho',
                ])
              );
              const thucThu = parseSmartVNCurrency(
                findVal(r, [
                  'thucThu',
                  'Thực thu',
                  'Thực thu (lái xe nhập)',
                  'Số tiền thực thu',
                  'Thực thu TX nhập',
                  'ThucThu',
                ]),
                dhDotIsDecimal
              );

              if (!soHieu && !bienSo) return null;

              let rowCaDoiSoat = caDoiSoatTarget;
              if (!rowCaDoiSoat && batDau) {
                const shifted = new Date(batDau.getTime() - 5 * 60 * 60 * 1000);
                const y = shifted.getFullYear();
                const m = String(shifted.getMonth() + 1).padStart(2, '0');
                const d = String(shifted.getDate()).padStart(2, '0');
                rowCaDoiSoat = `${y}-${m}-${d}`;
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
            })
            .filter(Boolean) as any[];

          if (payloadItems.length > 0) {
            const effectiveCa = caDoiSoatTarget || payloadItems[0]?.caDoiSoat || null;

            // Xóa dữ liệu cũ của các xe thuộc file Google Sheet trong ca này (bảo lưu các cuốc đã đánh dấu Trừ cụp cò và các cuốc Qua 5h)
            const cleanVehicles = Array.from(
              new Set(
                payloadItems
                  .map((p) => String(p.soHieu || '').trim().toUpperCase())
                  .filter(Boolean)
              )
            );

            // Lưu lại các cuốc đã đánh dấu Trừ cụp cò (isTruCuoc = 1) trước khi làm mới
            const savedTruCuocRes = effectiveCa
              ? await pool
                  .request()
                  .input('ca', sql.VarChar(20), effectiveCa)
                  .query(`
                    SELECT soHieu, bienSo, batDau, thanhTien, isTruCuoc, lyDoTruCuoc, nguoiTruCuoc, thoiGianTruCuoc
                    FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK)
                    WHERE caDoiSoat = @ca AND ISNULL(isTruCuoc, 0) = 1 AND ISNULL(isQua5h, 0) = 0
                  `)
              : { recordset: [] };

            if (effectiveCa && cleanVehicles.length > 0) {
              const delReq = pool.request();
              delReq.input('ca', sql.VarChar(20), effectiveCa);
              delReq.input('vehJson', sql.NVarChar(sql.MAX), JSON.stringify(cleanVehicles));
              await delReq.query(`
                DELETE dh
                FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
                WHERE dh.caDoiSoat = @ca
                  AND ISNULL(dh.isQua5h, 0) = 0
                  AND dh.thoiGianChuyenQua5h IS NULL
                  AND dh.cleanSoHieu IN (SELECT value FROM OPENJSON(@vehJson));
              `);
            }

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
                  TRY_CONVERT(DATETIME, NULLIF(j.batDau, '')),
                  TRY_CONVERT(DATETIME, NULLIF(j.ketThuc, '')),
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
              totalDongHoSynced += chunk.length;
            }

            // Khôi phục lại đánh dấu Trừ cụp cò nếu có
            if (savedTruCuocRes.recordset.length > 0 && effectiveCa) {
              const restoreReq = pool.request();
              restoreReq.input('ca', sql.VarChar(20), effectiveCa);
              restoreReq.input(
                'truJson',
                sql.NVarChar(sql.MAX),
                JSON.stringify(
                  savedTruCuocRes.recordset.map((t: any) => ({
                    soHieu: String(t.soHieu || '').trim().toUpperCase(),
                    batDau: formatSqlDateTime(t.batDau ? new Date(t.batDau) : null),
                    thanhTien: Number(t.thanhTien || 0),
                    lyDoTruCuoc: t.lyDoTruCuoc,
                    nguoiTruCuoc: t.nguoiTruCuoc,
                  }))
                )
              );
              await restoreReq.query(`
                UPDATE dh
                SET dh.isTruCuoc = 1,
                    dh.lyDoTruCuoc = t.lyDoTruCuoc,
                    dh.nguoiTruCuoc = t.nguoiTruCuoc,
                    dh.thoiGianTruCuoc = GETDATE(),
                    dh.doanhThuThucTe = 0
                FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
                INNER JOIN OPENJSON(@truJson) WITH (
                  soHieu NVARCHAR(50),
                  batDau VARCHAR(50),
                  thanhTien DECIMAL(18,2),
                  lyDoTruCuoc NVARCHAR(255),
                  nguoiTruCuoc NVARCHAR(100)
                ) t ON dh.cleanSoHieu = t.soHieu
                   AND ABS(DATEDIFF(SECOND, dh.batDau, TRY_CONVERT(DATETIME, t.batDau))) <= 5
                   AND ABS(ISNULL(dh.thanhTien, 0) - ISNULL(t.thanhTien, 0)) <= 100
                WHERE dh.caDoiSoat = @ca;
              `);
            }
          }
        }
      }

      // 2. ĐỒNG BỘ SỐ LIỆU CUỐC KHÁCH
      if (syncCuocKhach) {
        const ckSheetName = findSheetByName(sheetNames, cfg.sheetSoLieuCuocKhach, 'cuockhach');
        if (!ckSheetName) {
          return NextResponse.json(
            {
              success: false,
              error: `Không tìm thấy sheet "${cfg.sheetSoLieuCuocKhach}" trong File Google Sheet của ${cfg.tenCongTy}. Các sheet hiện có: [${sheetNames.join(', ')}]`,
            },
            { status: 400 }
          );
        }

        const rawCkRows = parseExcelWorksheet(
          wb.Sheets[ckSheetName],
          isStrictSecondCkMatchShift(caDoiSoatTarget),
          isSmartCurrencyShift(caDoiSoatTarget)
        );
        if (rawCkRows.length > 0) {
          allStagingCuocKhachRows.push(...rawCkRows);
          const ckDotIsDecimal = detectBatchCurrencyDotIsDecimal(rawCkRows, caDoiSoatTarget);

          const payloadItems = rawCkRows
            .map((r: any, idx: number) => {
              const soHieu = String(
                findVal(r, ['soHieu', 'Số hiệu', 'Số Tài', 'soTai', 'Mã xe']) || ''
              ).trim();
              const bienKiemSoat = String(
                findVal(r, ['bienKiemSoat', 'Biển kiểm soát', 'bienSo', 'Biển số', 'BKS']) || ''
              ).trim();
              const batDau = parseVNDateTime(
                findVal(r, ['batDau', 'Bắt đầu', 'Thời gian bắt đầu', 'Giờ Đón', 'thoiGianTao'])
              );
              const ketThuc = parseVNDateTime(
                findVal(r, ['ketThuc', 'Kết thúc', 'Thời gian kết thúc', 'Giờ Trả'])
              );
              const thoiGianCho = parseVNMinute(
                findVal(r, [
                  'thoiGianCho',
                  'Thời gian chờ (p)',
                  'Thời gian chờ',
                  'Phút chờ',
                  'Thời gian chờ (phút)',
                  'Giờ chờ',
                  'gioCho',
                ])
              );
              const thucThu = parseSmartVNCurrency(
                findVal(r, ['thucThu', 'Thực thu', 'Số tiền thực thu', 'Thực thu (lái xe nhập)']),
                ckDotIsDecimal
              );
              const thanhTien = parseSmartVNCurrency(
                findVal(r, ['thanhTien', 'Thành tiền', 'Thành Tiền', 'Doanh Thu', 'doanhThu']),
                ckDotIsDecimal
              );
              const kmCoKhach = roundKm2(
                parseVNKM(
                  findVal(r, ['kmCoKhach', 'KM có khách', 'KM CK', 'Km khách'])
                )
              );
              const kmRong = roundKm2(
                parseVNKM(
                  findVal(r, ['kmRong', 'KM rỗng', 'KM Rỗng', 'KM trống'])
                )
              );
              const rawTongKm = findVal(r, ['tongKm', 'Tổng KM', 'KM Tổng']);
              const tongKm =
                rawTongKm !== undefined && rawTongKm !== null && rawTongKm !== ''
                  ? roundKm2(parseVNKM(rawTongKm))
                  : roundKm2(kmCoKhach + kmRong);
              const phiCho = parseSmartVNCurrency(findVal(r, ['phiCho', 'Phí chờ']), ckDotIsDecimal);
              const laiXe = String(
                findVal(r, ['laiXe', 'Lái xe', 'Họ tên tài xế', 'hoTenTaiXe']) || ''
              )
                .trim()
                .slice(0, 255);
              const hinhThucThanhToan = String(
                findVal(r, ['hinhThucThanhToan', 'Hình thức thanh toán']) || 'Đi theo đồng hồ'
              )
                .trim()
                .slice(0, 100);
              const diemDau = String(
                findVal(r, ['diemDau', 'Điểm đầu', 'Điểm đón']) || ''
              )
                .trim()
                .slice(0, 500);
              const diemCuoi = String(
                findVal(r, ['diemCuoi', 'Điểm cuối', 'Điểm trả']) || ''
              )
                .trim()
                .slice(0, 500);

              if (!soHieu && !bienKiemSoat) return null;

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
            })
            .filter(Boolean) as any[];

          if (payloadItems.length > 0) {
            totalCuocKhachSynced += payloadItems.length;

            let targetCa = caDoiSoatTarget;
            if (!targetCa && payloadItems[0].bd) {
              const d0 = parseVNDateTime(payloadItems[0].bd);
              if (d0) {
                const shifted = new Date(d0.getTime() - 5 * 60 * 60 * 1000);
                const y = shifted.getFullYear();
                const m = String(shifted.getMonth() + 1).padStart(2, '0');
                const d = String(shifted.getDate()).padStart(2, '0');
                targetCa = `${y}-${m}-${d}`;
              }
            }

            const startW = targetCa
              ? new Date(`${targetCa} 05:00:00`)
              : new Date('1970-01-01');
            const nextDateStr = targetCa
              ? new Date(new Date(targetCa).getTime() + 24 * 60 * 60 * 1000)
                  .toISOString()
                  .split('T')[0]
              : '2099-12-31';
            const endW = targetCa
              ? new Date(`${nextDateStr} 05:00:00`)
              : new Date('2099-12-31');

            const syncReq = pool.request();
            syncReq.input('jsonPayload', sql.NVarChar(sql.MAX), JSON.stringify(payloadItems));
            syncReq.input('caDoiSoat', sql.VarChar(20), targetCa || null);
            syncReq.input('startWindow', sql.DateTime, startW);
            syncReq.input('endWindow', sql.DateTime, endW);

            await syncReq.query(`
              SET NOCOUNT ON;
              DROP TABLE IF EXISTS #TmpCkStaging;
              DROP TABLE IF EXISTS #TmpDhStaging;

              SELECT
                j.ckIdx,
                j.sh AS soHieu,
                ISNULL(REPLACE(j.sh, 'CM', ''), '') AS cleanSoHieu,
                j.bks AS bienKiemSoat,
                ISNULL(REPLACE(REPLACE(REPLACE(j.bks, '-', ''), '.', ''), ' ', ''), '') AS cleanBks,
                TRY_CONVERT(DATETIME, NULLIF(j.bd, '')) AS batDau,
                TRY_CONVERT(DATETIME, NULLIF(j.kt, '')) AS ketThuc,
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
              INTO #TmpCkStaging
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
              ) j;

              CREATE NONCLUSTERED INDEX IX_TmpCkSt_SH ON #TmpCkStaging(cleanSoHieu, batDau);
              CREATE NONCLUSTERED INDEX IX_TmpCkSt_BKS ON #TmpCkStaging(cleanBks, batDau);

              IF @caDoiSoat IS NOT NULL
              BEGIN
                DROP TABLE IF EXISTS #DedupGsCk;
                DROP TABLE IF EXISTS #MatchedGsCk;

                ;WITH DedupGs AS (
                  SELECT
                    *,
                    UPPER(REPLACE(REPLACE(REPLACE(cleanSoHieu, '-', ''), '.', ''), ' ', '')) AS normSh,
                    UPPER(cleanBks) AS normBks,
                    ROW_NUMBER() OVER (
                      PARTITION BY
                        CASE WHEN LTRIM(RTRIM(cleanSoHieu)) <> '' THEN 'SH:' + UPPER(REPLACE(REPLACE(REPLACE(cleanSoHieu, '-', ''), '.', ''), ' ', '')) ELSE 'BKS:' + UPPER(cleanBks) END,
                        ISNULL(batDau, @startWindow)
                      ORDER BY ckIdx DESC
                    ) AS rn
                  FROM #TmpCkStaging
                )
                SELECT * INTO #DedupGsCk FROM DedupGs WHERE rn = 1;

                ;WITH MatchCandGs AS (
                  SELECT
                    c.ckIdx,
                    s.id AS existingId,
                    ROW_NUMBER() OVER (
                      PARTITION BY c.ckIdx
                      ORDER BY ABS(DATEDIFF(SECOND, s.batDau, ISNULL(c.batDau, @startWindow))) ASC, s.id DESC
                    ) AS rn_c,
                    ROW_NUMBER() OVER (
                      PARTITION BY s.id
                      ORDER BY ABS(DATEDIFF(SECOND, s.batDau, ISNULL(c.batDau, @startWindow))) ASC, c.ckIdx DESC
                    ) AS rn_s
                  FROM #DedupGsCk c
                  INNER JOIN [checker-namthang].[dbo].[soLieuCuocKhachChot] s WITH (NOLOCK)
                    ON s.isLatest = 1
                   AND s.ngayDoiSoat = CAST(@caDoiSoat AS DATE)
                   AND (
                     (c.normSh <> '' AND REPLACE(REPLACE(REPLACE(REPLACE(s.cleanSoHieu, '-', ''), '.', ''), ' ', ''), 'CM', '') = c.normSh)
                     OR (c.normSh = '' AND c.normBks <> '' AND s.cleanBks = c.normBks)
                   )
                   AND (
                     s.batDau = ISNULL(c.batDau, @startWindow)
                     OR (
                       ABS(DATEDIFF(SECOND, s.batDau, ISNULL(c.batDau, @startWindow))) <= 59
                       AND ABS(ISNULL(s.kmCoKhach, 0) - ISNULL(c.kmCoKhach, 0)) <= 0.25
                     )
                   )
                )
                SELECT ckIdx, existingId INTO #MatchedGsCk FROM MatchCandGs WHERE rn_c = 1 AND rn_s = 1;

                UPDATE s
                SET s.soHieu = COALESCE(NULLIF(c.soHieu, N''), s.soHieu),
                    s.bienKiemSoat = COALESCE(NULLIF(c.bienKiemSoat, N''), s.bienKiemSoat),
                    s.batDau = ISNULL(c.batDau, s.batDau),
                    s.ketThuc = CASE WHEN @caDoiSoat <= '2026-11-26' THEN COALESCE(c.ketThuc, s.ketThuc) ELSE c.ketThuc END,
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
                INNER JOIN #MatchedGsCk m ON s.id = m.existingId
                INNER JOIN #DedupGsCk c ON c.ckIdx = m.ckIdx;

                INSERT INTO [checker-namthang].[dbo].[soLieuCuocKhachChot] (
                  chotId, ngayDoiSoat, lanChot, soHieu, bienKiemSoat, batDau, ketThuc,
                  thoiGianCho, thucThu, laiXe, kmCoKhach, kmRong, tongKm, phiCho,
                  thanhTien, hinhThucThanhToan, diemDau, diemCuoi, isLatest
                )
                SELECT
                  0,
                  CAST(@caDoiSoat AS DATE),
                  0,
                  c.soHieu,
                  c.bienKiemSoat,
                  ISNULL(c.batDau, @startWindow),
                  CASE WHEN @caDoiSoat <= '2026-11-26' THEN ISNULL(c.ketThuc, ISNULL(c.batDau, @startWindow)) ELSE c.ketThuc END,
                  c.thoiGianCho, c.thucThu, c.laiXe, c.kmCoKhach, c.kmRong, c.tongKm, c.phiCho,
                  c.thanhTien, c.hinhThucThanhToan, c.diemDau, c.diemCuoi, 1
                FROM #DedupGsCk c
                WHERE NOT EXISTS (SELECT 1 FROM #MatchedGsCk m WHERE m.ckIdx = c.ckIdx);

                DROP TABLE IF EXISTS #DedupGsCk;
                DROP TABLE IF EXISTS #MatchedGsCk;
              END

              SELECT
                dh.id,
                dh.soHieu,
                ISNULL(REPLACE(dh.soHieu, 'CM', ''), '') AS cleanSoHieu,
                dh.bienSo,
                dh.cleanBienSo AS cleanBks,
                dh.batDau,
                dh.ketThuc,
                dh.thanhTien,
                dh.kmCoKhach
              INTO #TmpDhStaging
              FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
              WHERE (
                @caDoiSoat IS NULL
                OR dh.caDoiSoat = @caDoiSoat
                OR (dh.caDoiSoat IS NULL AND dh.batDau >= @startWindow AND dh.batDau < @endWindow)
              );

              CREATE NONCLUSTERED INDEX IX_TmpDhSt_SH ON #TmpDhStaging(cleanSoHieu, batDau);
              CREATE NONCLUSTERED INDEX IX_TmpDhSt_BKS ON #TmpDhStaging(cleanBks, batDau);

              IF @caDoiSoat IS NOT NULL AND @caDoiSoat >= '${CK_STRICT_SECOND_MATCH_FROM_CA}'
              BEGIN
                ${buildStrict1To1CkDhMatchSql({
                  dhTable: '#TmpDhStaging',
                  ckTable: '#TmpCkStaging',
                  dhSoHieuCol: 'cleanSoHieu',
                  dhBksCol: 'cleanBks',
                  ckSoHieuCol: 'cleanSoHieu',
                  ckBksCol: 'cleanBks',
                  ckKeyCol: 'ckIdx',
                  caSqlExpr: '@caDoiSoat',
                  outputTempTable: '#StrictGsMatched',
                })}

                UPDATE realDh
                SET realDh.thoiGianCho = m.newThoiGianCho,
                    realDh.thucThu = m.newThucThu,
                    realDh.ckBatDau = m.newCkBatDau,
                    realDh.ckKetThuc = m.newCkKetThuc
                FROM [checker-namthang].[dbo].[duLieuCuocDongHo] realDh
                INNER JOIN #StrictGsMatched m ON m.dhId = realDh.id;

                DROP TABLE IF EXISTS #StrictGsMatched;
              END
              ELSE
              BEGIN
                ;WITH Matched AS (
                  SELECT
                    dh.id AS dhId,
                    ck.thoiGianCho AS newThoiGianCho,
                    ck.thucThu AS newThucThu,
                    ck.batDau AS newCkBatDau,
                    ck.ketThuc AS newCkKetThuc,
                    ROW_NUMBER() OVER (
                      PARTITION BY dh.id
                      ORDER BY
                        CASE WHEN ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)) <= 5 THEN 0 ELSE 1 END ASC,
                        ISNULL(ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)), 999999) ASC,
                        ABS(DATEDIFF(MINUTE, dh.batDau, ck.batDau)) ASC
                    ) AS rn_dh,
                    ROW_NUMBER() OVER (
                      PARTITION BY ck.ckIdx
                      ORDER BY
                        CASE WHEN ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)) <= 5 THEN 0 ELSE 1 END ASC,
                        ISNULL(ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)), 999999) ASC,
                        ABS(DATEDIFF(MINUTE, dh.batDau, ck.batDau)) ASC
                    ) AS rn_ck
                  FROM #TmpDhStaging dh
                  INNER JOIN #TmpCkStaging ck
                    ON (
                      (dh.cleanSoHieu <> '' AND dh.cleanSoHieu = ck.cleanSoHieu)
                      OR (dh.cleanBks <> '' AND dh.cleanBks = ck.cleanBks)
                    )
                    AND (
                      ABS(DATEDIFF(MINUTE, dh.batDau, ck.batDau)) <= 45
                      OR ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)) <= 30
                      OR (
                        ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)) <= 90
                        AND (ABS(ISNULL(dh.thanhTien, 0) - ISNULL(ck.thanhTien, 0)) <= 1000 OR ABS(ISNULL(dh.kmCoKhach, 0) - ISNULL(ck.kmCoKhach, 0)) <= 0.5)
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
                WHERE m.rn_dh = 1 AND m.rn_ck = 1;
              END

              DROP TABLE IF EXISTS #TmpCkStaging;
              DROP TABLE IF EXISTS #TmpDhStaging;
            `);
          }
        }
      }
    }

    // Tự động chạy đối soát lại Hợp đồng, Xanh SM, App, VNPAY
    const filterCa = caDoiSoatTarget || undefined;
    try {
      await dongBoTatCaCuocXeHopDong(pool, filterCa);
    } catch (hdErr) {
      console.warn('Lỗi khi đồng bộ Hợp đồng sau khi sync Google Sheet:', hdErr);
    }

    if ((syncDongHo || syncCuocKhach) && filterCa) {
      try {
        const [hasX, hasApp, hasVnp] = await Promise.all([
          pool
            .request()
            .input('ca', filterCa)
            .query('SELECT TOP 1 1 AS ex FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK) WHERE caDoiSoat = @ca'),
          pool
            .request()
            .input('ca', filterCa)
            .query('SELECT TOP 1 1 AS ex FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK) WHERE caDoiSoat = @ca'),
          pool
            .request()
            .input('ca', filterCa)
            .query('SELECT TOP 1 1 AS ex FROM [checker-namthang].[dbo].[duLieuCuocVnpay] WITH (NOLOCK) WHERE caDoiSoat = @ca'),
        ]);

        if (hasX.recordset.length) await dongBoTatCaCuocXeXanhSm(pool, filterCa);
        if (hasApp.recordset.length) await dongBoTatCaCuocXeApp(pool, filterCa);
        if (hasVnp.recordset.length) await dongBoTatCaCuocXeVnpay(pool, filterCa);
      } catch (otherErr) {
        console.warn('Lỗi khi đồng bộ các nguồn cuốc xe sau khi sync Google Sheet:', otherErr);
      }
    }

    invalidateCheckerCache('sync-google-sheet');

    const parts: string[] = [];
    if (syncDongHo) {
      parts.push(`${totalDongHoSynced.toLocaleString('vi-VN')} cuốc xe đồng hồ (thô)`);
    }
    if (syncCuocKhach) {
      parts.push(`${totalCuocKhachSynced.toLocaleString('vi-VN')} số liệu cuốc khách`);
    }

    return NextResponse.json({
      success: true,
      mode,
      dongHoCount: totalDongHoSynced,
      cuocKhachCount: totalCuocKhachSynced,
      stagingRows: syncCuocKhach ? allStagingCuocKhachRows : undefined,
      message: `Đã đồng bộ thành công ${parts.join(' và ')} từ Google Sheet (${syncedCompanyNames.join(', ')})!`,
    });
  } catch (error: any) {
    console.error('Error in /api/checker/sync-google-sheet:', error);
    return NextResponse.json(
      {
        success: false,
        error: error?.message || 'Lỗi khi đồng bộ dữ liệu từ Google Sheet',
      },
      { status: 500 }
    );
  }
}

