import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { dongBoTatCaCuocXeApp } from '@/lib/checkerAppCalc';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

const GOOGLE_SHEET_CSV_URL =
  'https://docs.google.com/spreadsheets/d/1rMB8_QIkPG_rJWF_4sph9YPjTqNQ7XIWfzkGWzWVM1k/export?format=csv&gid=777025477';

const GOOGLE_SHEET_KM_URL =
  'https://docs.google.com/spreadsheets/d/1rMB8_QIkPG_rJWF_4sph9YPjTqNQ7XIWfzkGWzWVM1k/export?format=csv&gid=2041033965';

// Tải nội dung từ URL (hỗ trợ chuyển hướng redirect)
async function fetchGoogleSheetCsv(url: string): Promise<string> {
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; AppChecker/1.0)',
      Accept: 'text/csv,text/plain,*/*',
    },
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`Không thể tải dữ liệu từ Google Sheet (HTTP ${res.status}: ${res.statusText})`);
  }

  return await res.text();
}

// Bộ phân tích RFC-4180 CSV chuẩn
function parseCSV(text: string): Record<string, string>[] {
  const lines: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (inQuotes) {
      if (char === '"' && nextChar === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
      } else if (char === ',') {
        row.push(field);
        field = '';
      } else if (char === '\r') {
        if (nextChar === '\n') i++;
        row.push(field);
        field = '';
        lines.push(row);
        row = [];
      } else if (char === '\n') {
        row.push(field);
        field = '';
        lines.push(row);
        row = [];
      } else {
        field += char;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    lines.push(row);
  }

  if (lines.length === 0) return [];
  const headers = lines[0].map((h) => h.trim().replace(/^[\uFEFF]/, ''));
  return lines
    .slice(1)
    .filter((r) => r.some((c) => c && c.trim()))
    .map((r) => {
      const o: Record<string, string> = {};
      headers.forEach((h, idx) => {
        o[h] = r[idx] !== undefined ? r[idx].trim() : '';
      });
      return o;
    });
}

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

  const n = parseFloat(str);
  return isNaN(n) ? 0 : Math.round(n);
}

function parseAppDate(val: any): Date | null {
  if (!val) return null;
  if (val instanceof Date && !isNaN(val.getTime())) return val;
  const str = String(val).trim();
  if (!str) return null;

  // DD-MM-YYYY hoặc DD/MM/YYYY HH:mm:ss
  const m1 = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (m1) {
    const [, d, m, y, h, min, s] = m1;
    return new Date(Number(y), Number(m) - 1, Number(d), Number(h || 0), Number(min || 0), Number(s || 0));
  }

  // YYYY-MM-DD hoặc YYYY/MM/DD
  const m2 = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (m2) {
    const [, y, m, d, h, min, s] = m2;
    return new Date(Number(y), Number(m) - 1, Number(d), Number(h || 0), Number(min || 0), Number(s || 0));
  }

  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

// Ánh xạ mốc thời gian cuốc xe vào đúng ca kinh doanh đang đối soát
function alignDateToCa(d: Date | null, caTargetStr?: string | null): Date | null {
  if (!d) return null;
  if (!caTargetStr) return d;

  const parts = caTargetStr.split(/[-/]/).map(Number);
  let y = 0, m = 0, day = 0;
  if (parts[0] > 1000) {
    y = parts[0]; m = parts[1]; day = parts[2];
  } else {
    day = parts[0]; m = parts[1]; y = parts[2];
  }
  if (!y || !m || !day) return d;

  const h = d.getHours();
  const min = d.getMinutes();
  const s = d.getSeconds();

  // Chu kỳ ca: từ 05:00 hôm nay đến 05:00 sáng hôm sau
  if (h >= 5) {
    return new Date(y, m - 1, day, h, min, s);
  } else {
    // Sau 00:00 và trước 05:00 sáng thuộc nửa sau của ca (ngày tiếp theo)
    const nextDay = new Date(y, m - 1, day + 1, h, min, s);
    return nextDay;
  }
}

function extractAppTimeValue(r: any): string {
  if (r['Thời điểm đặt xe \n lên/xuống xe']) return String(r['Thời điểm đặt xe \n lên/xuống xe']);
  if (r['Thời điểm đặt xe\nlên/xuống xe']) return String(r['Thời điểm đặt xe\nlên/xuống xe']);
  if (r['Thời điểm đặt xe lên/xuống xe']) return String(r['Thời điểm đặt xe lên/xuống xe']);
  if (r['thoiDiemDatXe']) return String(r['thoiDiemDatXe']);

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

// Kiểm tra cuốc xe từ Google Sheet có thuộc công ty chỉ định hay không
function isTripBelongingToCompany(
  row: Record<string, string>,
  congTyId?: number | null,
  maCongTy?: string | null,
  tenCongTy?: string | null,
  khuVucFilter?: string | null
): boolean {
  const sheetCompany = (row['Công ty'] || '').toLowerCase();
  const doiXe = (row['Đội Xe'] || '').toUpperCase();
  const soTai = (row['Số tài'] || row['Mã đối tác'] || row['Mã Lái xe'] || row['Mã lái xe'] || '').toUpperCase();

  // 1. Phân loại theo congTyId nếu có
  if (congTyId === 5 || maCongTy === 'BGCM') {
    // Cà Mau
    return (
      sheetCompany.includes('bảo gia') ||
      sheetCompany.includes('cà mau') ||
      doiXe === 'CM' ||
      soTai.startsWith('CM')
    );
  }

  if (congTyId === 4 || maCongTy === 'NTBL') {
    // Bạc Liêu (kèm Sóc Trăng, Hậu Giang nếu bãi xe thuộc Bạc Liêu)
    return (
      sheetCompany.includes('bạc liêu') ||
      ['BL', 'ST', 'HG'].includes(doiXe) ||
      ['BL', 'ST', 'HG'].some((p) => soTai.startsWith(p))
    );
  }

  if (congTyId === 3 || maCongTy === 'NTVL') {
    // Vĩnh Long
    return (
      sheetCompany.includes('vĩnh long') ||
      doiXe === 'VL' ||
      soTai.startsWith('VL')
    );
  }

  if (congTyId === 2 || maCongTy === 'NTRG') {
    // Rạch Giá (không bao gồm chi nhánh An Giang)
    return (
      (sheetCompany.includes('nam thắng rạch giá') && !sheetCompany.startsWith('cn_') && !sheetCompany.startsWith('cn-') && !sheetCompany.startsWith('chi nhánh')) ||
      ['RG', 'TH', 'KG'].includes(doiXe) ||
      ['RG', 'TH', 'KG'].some((p) => soTai.startsWith(p))
    );
  }

  if (congTyId === 1 || maCongTy === 'CN_NTRG') {
    // Chi nhánh An Giang
    return (
      sheetCompany.startsWith('cn_') ||
      sheetCompany.startsWith('cn-') ||
      sheetCompany.startsWith('chi nhánh') ||
      sheetCompany.includes('an giang') ||
      doiXe === 'AG' ||
      soTai.startsWith('AG')
    );
  }

  // 2. Phân loại theo tên công ty nếu không có congTyId
  if (tenCongTy) {
    const tcLower = tenCongTy.toLowerCase();
    if (tcLower.includes('cà mau') || tcLower.includes('bảo gia')) {
      return (
        sheetCompany.includes('bảo gia') ||
        sheetCompany.includes('cà mau') ||
        doiXe === 'CM' ||
        soTai.startsWith('CM')
      );
    }
    if (tcLower.includes('bạc liêu')) {
      return (
        sheetCompany.includes('bạc liêu') ||
        ['BL', 'ST', 'HG'].includes(doiXe) ||
        ['BL', 'ST', 'HG'].some((p) => soTai.startsWith(p))
      );
    }
    if (tcLower.includes('vĩnh long')) {
      return (
        sheetCompany.includes('vĩnh long') ||
        doiXe === 'VL' ||
        soTai.startsWith('VL')
      );
    }
    if (tcLower.startsWith('cn_') || tcLower.startsWith('cn-') || tcLower.startsWith('chi nhánh') || tcLower.includes('an giang')) {
      return (
        sheetCompany.startsWith('cn_') ||
        sheetCompany.startsWith('cn-') ||
        sheetCompany.startsWith('chi nhánh') ||
        sheetCompany.includes('an giang') ||
        doiXe === 'AG' ||
        soTai.startsWith('AG')
      );
    }
    if (tcLower.includes('rạch giá')) {
      return (
        (sheetCompany.includes('nam thắng rạch giá') && !sheetCompany.startsWith('cn_') && !sheetCompany.startsWith('cn-') && !sheetCompany.startsWith('chi nhánh')) ||
        ['RG', 'TH', 'KG'].includes(doiXe) ||
        ['RG', 'TH', 'KG'].some((p) => soTai.startsWith(p))
      );
    }
  }

  // 3. Phân loại theo khuVucFilter (dành cho Admin khi chọn khu vực bãi xe)
  if (khuVucFilter && khuVucFilter !== 'ALL') {
    const kvLower = khuVucFilter.toLowerCase();
    if (kvLower.includes('cà mau')) {
      return (
        sheetCompany.includes('bảo gia') ||
        sheetCompany.includes('cà mau') ||
        doiXe === 'CM' ||
        soTai.startsWith('CM')
      );
    }
    if (kvLower.includes('bạc liêu') || kvLower.includes('sóc trăng') || kvLower.includes('hậu giang')) {
      return (
        sheetCompany.includes('bạc liêu') ||
        ['BL', 'ST', 'HG'].includes(doiXe) ||
        ['BL', 'ST', 'HG'].some((p) => soTai.startsWith(p))
      );
    }
    if (kvLower.includes('vĩnh long')) {
      return (
        sheetCompany.includes('vĩnh long') ||
        doiXe === 'VL' ||
        soTai.startsWith('VL')
      );
    }
    if (kvLower.includes('an giang')) {
      return (
        sheetCompany.startsWith('cn_') ||
        sheetCompany.startsWith('cn-') ||
        sheetCompany.startsWith('chi nhánh') ||
        sheetCompany.includes('an giang') ||
        doiXe === 'AG' ||
        soTai.startsWith('AG')
      );
    }
    if (kvLower.includes('rạch giá')) {
      return (
        (sheetCompany.includes('nam thắng rạch giá') && !sheetCompany.startsWith('cn_') && !sheetCompany.startsWith('cn-') && !sheetCompany.startsWith('chi nhánh')) ||
        ['RG', 'TH', 'KG'].includes(doiXe) ||
        ['RG', 'TH', 'KG'].some((p) => soTai.startsWith(p))
      );
    }
  }

  // Mặc định nếu là Admin và chọn ALL: Lấy tất cả
  return true;
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json().catch(() => ({}));
    const { ngay: ngayDoiSoatTarget, khuVuc: requestedKhuVuc, congTyId: clientCongTyId, userId: clientUserId } = body;

    const pool = await getDbPool();

    // Xác định thông tin người dùng và quyền hạn
    let congTyId = auth?.congTyId ?? null;
    let tenDangNhap = auth?.user?.tenDangNhap || 'AppSync';
    let isAdmin = auth?.isAdmin ?? false;
    let tenCongTy = auth?.user?.tenCongTy || null;
    let maCongTy = auth?.user?.maCongTy || null;

    // Hỗ trợ nếu gọi từ client có truyền userId dự phòng
    if (!auth && clientUserId) {
      const uRes = await pool
        .request()
        .input('uid', parseInt(clientUserId, 10))
        .query(`
          SELECT tk.id, tk.tenDangNhap, tk.vaiTro, tk.congTyId, c.tenCongTy, c.maCongTy
          FROM [checker-namthang].[dbo].[taiKhoan] tk
          LEFT JOIN [checker-namthang].[dbo].[congTy] c ON tk.congTyId = c.id
          WHERE tk.id = @uid AND tk.trangThai = 'ACTIVE'
        `);
      if (uRes.recordset.length > 0) {
        const u = uRes.recordset[0];
        tenDangNhap = u.tenDangNhap;
        congTyId = u.congTyId;
        tenCongTy = u.tenCongTy;
        maCongTy = u.maCongTy;
        isAdmin = u.vaiTro === 'ADMIN';
      }
    }

    if (clientCongTyId && isAdmin) {
      congTyId = parseInt(clientCongTyId, 10);
    }

    // Nếu không phải ADMIN và không thuộc công ty nào -> Báo lỗi
    if (!isAdmin && !congTyId && !tenCongTy) {
      return NextResponse.json(
        {
          success: false,
          error: 'Tài khoản của bạn chưa được phân quyền thuộc Công ty nào, không thể đồng bộ cuốc App!',
        },
        { status: 403 }
      );
    }

    // 1. Tải CSV từ Google Sheet
    console.log(`[SyncAppKhachHang] Đang tải Google Sheet từ URL: ${GOOGLE_SHEET_CSV_URL}`);
    const csvContent = await fetchGoogleSheetCsv(GOOGLE_SHEET_CSV_URL);
    if (!csvContent || csvContent.trim().length === 0) {
      return NextResponse.json(
        { success: false, error: 'Không thể đọc nội dung Google Sheet hoặc dữ liệu trống.' },
        { status: 400 }
      );
    }

    // 2. Parse dữ liệu CSV
    const allRows = parseCSV(csvContent);
    console.log(`[SyncAppKhachHang] Tổng số dòng đọc được từ Google Sheet: ${allRows.length}`);

    if (allRows.length === 0) {
      return NextResponse.json({
        success: true,
        count: 0,
        message: 'Google Sheet hiện không có cuốc xe nào.',
      });
    }

    // 3. Lọc cuốc xe theo công ty của người dùng ("công ty nào thì lấy của công ty đó")
    const companyRows = allRows.filter((r) =>
      isTripBelongingToCompany(
        r,
        congTyId,
        maCongTy,
        tenCongTy,
        requestedKhuVuc || (isAdmin ? 'ALL' : null)
      )
    );

    console.log(
      `[SyncAppKhachHang] Số cuốc xe phù hợp với công ty (${tenCongTy || congTyId || 'Tất cả'}): ${companyRows.length}/${allRows.length}`
    );

    if (companyRows.length === 0) {
      const coNameDisplay = tenCongTy || (congTyId ? `Công ty #${congTyId}` : 'công ty của bạn');
      return NextResponse.json({
        success: true,
        count: 0,
        matchedCount: 0,
        message: `Không tìm thấy cuốc xe App Khách Hàng nào thuộc ${coNameDisplay} trên Google Sheet.`,
      });
    }

    // 4. Lấy danh sách ID cuốc xe sắp nạp để tránh nhân đôi
    const incomingOrderIds = Array.from(
      new Set(
        companyRows
          .map((r) => String(r.ID || r.id || r['ID'] || r.maCuocApp || '').trim())
          .filter((id) => id.length > 0)
      )
    );

    // Xóa các cuốc xe đã tồn tại theo maCuocApp (giữ lại các cuốc đã qua 5h được chỉnh sửa thủ công)
    for (let k = 0; k < incomingOrderIds.length; k += 500) {
      const idBatch = incomingOrderIds.slice(k, k + 500);
      const delReq = pool.request();
      const inClause = idBatch
        .map((id, idx) => {
          delReq.input(`del_${idx}`, id);
          return `@del_${idx}`;
        })
        .join(',');
      await delReq.query(
        `DELETE FROM [checker-namthang].[dbo].[duLieuCuocApp] 
         WHERE maCuocApp IN (${inClause}) AND ISNULL(isQua5h, 0) = 0`
      );
    }

    // 5. Chuẩn bị và Insert dữ liệu theo từng Chunk
    let inserted = 0;
    let currentShiftCount = 0;
    const CHUNK_SIZE = 50;
    const uniqueCaDatesSet = new Set<string>();

    for (let i = 0; i < companyRows.length; i += CHUNK_SIZE) {
      const chunk = companyRows.slice(i, i + CHUNK_SIZE);
      const req = pool.request();
      const valueClauses: string[] = [];

      chunk.forEach((r, idx) => {
        const p = `_app${idx}_`;
        const maCuocApp = String(r.ID || r.id || r['ID'] || r.maCuocApp || '').trim();
        if (!maCuocApp) return;

        const rawTimes = extractAppTimeValue(r);
        const timeLines = String(rawTimes).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

        // Mốc thời gian ban đầu (dòng đầu tiên trong ô "Thời điểm đặt xe \n lên/xuống xe")
        // DÙ CẬP NHẬT Ở CA CHECKER NÀO CŨNG PHẢI GIỮ NGUYÊN LẤY MỐC THỜI GIAN BAN ĐẦU NÀY
        const dtBanDau = parseAppDate(timeLines[0]) || parseAppDate(rawTimes) || (ngayDoiSoatTarget ? new Date(`${ngayDoiSoatTarget}T12:00:00`) : new Date());
        const dtDatXe = dtBanDau;
        const dtLenXe = dtBanDau;
        const dtXuongXe = (timeLines.length >= 2 ? parseAppDate(timeLines[timeLines.length - 1]) : null) || dtBanDau;

        // Ca kinh doanh được tính trực tiếp từ chính mốc thời gian ban đầu (từ 05:00 hôm nay đến 05:00 hôm sau)
        let caDoiSoatStr = '';
        if (dtBanDau) {
          const d = new Date(dtBanDau);
          const h = d.getHours();
          if (h < 5) {
            d.setDate(d.getDate() - 1);
          }
          const y = d.getFullYear();
          const m = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          caDoiSoatStr = `${y}-${m}-${day}`;
        }
        if (!caDoiSoatStr && ngayDoiSoatTarget) {
          caDoiSoatStr = ngayDoiSoatTarget;
        }
        if (caDoiSoatStr) {
          uniqueCaDatesSet.add(caDoiSoatStr);
        }

        currentShiftCount++;

        const rawDiaDiem = String(r['Địa điểm'] || r.diaDiem || '').trim();
        const diaDiemLines = rawDiaDiem.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        const diaDiemDon = String(r['Địa Điểm Đón'] || diaDiemLines[0] || '').trim();
        const diaDiemTra = String(r['Địa Điểm Trả'] || diaDiemLines[1] || '').trim();

        const soTai = String(r['Số tài'] || r.soTai || '').trim();
        const doiXe = String(r['Đội Xe'] || '').trim().toUpperCase();
        let khuVuc = '';

        if (soTai.startsWith('CM') || doiXe === 'CM') {
          khuVuc = 'Cà Mau';
        } else if (soTai.startsWith('BL') || doiXe === 'BL') {
          khuVuc = 'Bạc Liêu';
        } else if (soTai.startsWith('ST') || doiXe === 'ST') {
          khuVuc = 'Sóc Trăng';
        } else if (soTai.startsWith('HG') || doiXe === 'HG') {
          khuVuc = 'Hậu Giang';
        } else if (soTai.startsWith('VL') || doiXe === 'VL') {
          khuVuc = 'Vĩnh Long';
        } else if (soTai.startsWith('CT') || doiXe === 'CT') {
          khuVuc = 'Cần Thơ';
        } else if (soTai.startsWith('RG') || soTai.startsWith('TH') || soTai.startsWith('KG') || doiXe === 'RG') {
          khuVuc = 'Rạch Giá';
        } else if (soTai.startsWith('AG') || doiXe === 'AG') {
          khuVuc = 'An Giang';
        } else if (soTai.startsWith('PQ') || doiXe === 'PQ') {
          khuVuc = 'Phú Quốc';
        } else if (rawDiaDiem.includes('Cà Mau')) {
          khuVuc = 'Cà Mau';
        } else if (rawDiaDiem.includes('Bạc Liêu')) {
          khuVuc = 'Bạc Liêu';
        } else if (rawDiaDiem.includes('Vĩnh Long')) {
          khuVuc = 'Vĩnh Long';
        } else if (rawDiaDiem.includes('Rạch Giá') || rawDiaDiem.includes('Kiên Giang')) {
          khuVuc = 'Rạch Giá';
        } else if (rawDiaDiem.includes('An Giang')) {
          khuVuc = 'An Giang';
        } else {
          khuVuc = 'Bạc Liêu';
        }

        const kmApp = parseVNKM(r['KM'] || r['Quãng đường (Km)'] || r.kmApp || 0);
        const giaApp = parseVNCurrency(r['Tiền cước'] || r['Giá App'] || r.giaApp || 0);
        const tienKhuyenMai = parseVNCurrency(r['KHUYẾN MÃI'] || r['Khuyến Mãi'] || 0);
        const hoTenKh = String(r['Họ tên'] || r.hoTenKh || '').trim();
        const dienThoaiKh = String(r['Điện thoại KH'] || r.dienThoaiKh || '').trim();
        const dienThoaiTaiXe = String(r['Điện thoại tài xế'] || r.dienThoaiTaiXe || '').trim();
        const trangThai = String(r['Trạng thái'] || r.trangThai || 'Hoàn thành').trim();
        const ghiChu = String(r['Ghi chú'] || '').trim();

        req.input(`${p}maCuocApp`, maCuocApp);
        req.input(`${p}thoiGianLenXe`, dtLenXe);
        req.input(`${p}thoiGianXuongXe`, dtXuongXe);
        req.input(`${p}thoiGianDatXe`, dtDatXe);
        req.input(`${p}bienKiemSoat`, '');
        req.input(`${p}soTai`, soTai);
        req.input(`${p}dienThoaiTaiXe`, dienThoaiTaiXe);
        req.input(`${p}dienThoaiKh`, dienThoaiKh);
        req.input(`${p}hoTenKh`, hoTenKh);
        req.input(`${p}diaDiemDon`, diaDiemDon);
        req.input(`${p}diaDiemTra`, diaDiemTra);
        req.input(`${p}diaDiem`, rawDiaDiem);
        req.input(`${p}kmApp`, kmApp);
        req.input(`${p}giaApp`, giaApp);
        req.input(`${p}tienKhuyenMai`, tienKhuyenMai);
        req.input(`${p}trangThai`, trangThai);
        req.input(`${p}loaiDichVu`, ghiChu || 'Taxi');
        req.input(`${p}doiTac`, 'APP Khách hàng');
        req.input(`${p}khuVuc`, khuVuc);
        req.input(`${p}caDoiSoat`, caDoiSoatStr || null);
        req.input(`${p}ngayGoc`, caDoiSoatStr || null);
        req.input(`${p}isQua5h`, 0);
        req.input(`${p}doanhThuThucTe`, 0);
        req.input(`${p}nguoiTao`, tenDangNhap);

        valueClauses.push(`(
          @${p}maCuocApp, @${p}thoiGianLenXe, @${p}thoiGianXuongXe, @${p}thoiGianDatXe, @${p}bienKiemSoat, @${p}soTai, @${p}dienThoaiTaiXe,
          @${p}dienThoaiKh, @${p}hoTenKh, @${p}diaDiemDon, @${p}diaDiemTra, @${p}diaDiem, @${p}kmApp, @${p}giaApp, @${p}tienKhuyenMai, @${p}trangThai, @${p}loaiDichVu,
          @${p}doiTac, @${p}khuVuc, @${p}caDoiSoat, @${p}ngayGoc, @${p}isQua5h, @${p}doanhThuThucTe, @${p}nguoiTao
        )`);
      });

      if (valueClauses.length > 0) {
        await req.query(`
          INSERT INTO [checker-namthang].[dbo].[duLieuCuocApp] (
            maCuocApp, thoiGianLenXe, thoiGianXuongXe, thoiGianDatXe, bienKiemSoat, soTai, dienThoaiTaiXe,
            dienThoaiKh, hoTenKh, diaDiemDon, diaDiemTra, diaDiem, kmApp, giaApp, tienKhuyenMai, trangThai, loaiDichVu, 
            doiTac, khuVuc, caDoiSoat, ngayGoc, isQua5h, doanhThuThucTe, nguoiTao
          ) VALUES ${valueClauses.join(',\n')}
        `);
        inserted += chunk.length;
      }
    }

    // 5.2. TỰ ĐỘNG ĐỒNG BỘ THÊM SHEET KHUYẾN MÃI (Khuyến mãi App Khách Hàng)
    let kmUpdatedCount = 0;
    try {
      console.log(`[SyncAppKhachHang] Đang tải Google Sheet KHUYẾN MÃI: ${GOOGLE_SHEET_KM_URL}`);
      const kmCsv = await fetchGoogleSheetCsv(GOOGLE_SHEET_KM_URL);
      if (kmCsv && kmCsv.trim().length > 0) {
        const kmRows = parseCSV(kmCsv);
        // Lọc các dòng khuyến mãi khớp với cuốc xe vừa đồng bộ hoặc thuộc công ty của người dùng
        const companyKmRows = kmRows.filter((r) => {
          const idCuoc = String(r['ID cuốc xe'] || r.idCuocXe || r['ID Cuốc xe'] || r.maCuocApp || r.ID || r.id || '').trim();
          if (idCuoc && incomingOrderIds.includes(idCuoc)) return true;
          return isTripBelongingToCompany(
            r,
            congTyId,
            maCongTy,
            tenCongTy,
            requestedKhuVuc || (isAdmin ? 'ALL' : null)
          );
        });

        console.log(`[SyncAppKhachHang] Số dòng khuyến mãi phù hợp công ty: ${companyKmRows.length}/${kmRows.length}`);

        const CHUNK_KM = 50;
        for (let i = 0; i < companyKmRows.length; i += CHUNK_KM) {
          const chunk = companyKmRows.slice(i, i + CHUNK_KM);
          const kmReq = pool.request();
          const valueList: string[] = [];

          chunk.forEach((r, idx) => {
            const idCuoc = String(r['ID cuốc xe'] || r.idCuocXe || r['ID Cuốc xe'] || r.maCuocApp || r.ID || r.id || '').trim();
            if (!idCuoc) return;
            const tienKM = parseVNCurrency(r['Tiền khuyến mãi'] || r.tienKhuyenMai || r['Khuyến Mãi'] || r['KHUYẾN MÃI'] || r['Tiền voucher'] || 0);
            kmReq.input(`km_id_${idx}`, idCuoc);
            kmReq.input(`km_val_${idx}`, tienKM);
            valueList.push(`(@km_id_${idx}, @km_val_${idx})`);
          });

          if (valueList.length > 0) {
            const updateRes = await kmReq.query(`
              DECLARE @appCount INT;
              UPDATE app
              SET app.tienKhuyenMai = vals.tienKM
              FROM [checker-namthang].[dbo].[duLieuCuocApp] app
              INNER JOIN (VALUES ${valueList.join(', ')}) AS vals(idCuoc, tienKM)
                ON app.maCuocApp = vals.idCuoc;
              SET @appCount = @@ROWCOUNT;

              SELECT @appCount AS matchedCount;
            `);
            kmUpdatedCount += updateRes.recordset[0]?.matchedCount || 0;
          }
        }
      }
    } catch (kmErr) {
      console.warn('[SyncAppKhachHang] Lỗi khi đồng bộ sheet Khuyến Mãi:', kmErr);
    }

    // 6. Tự động đối soát và tham chiếu Cuốc App sang Cuốc xe đồng hồ cho tất cả ca kinh doanh có dữ liệu
    let matchedCount = 0;
    try {
      const caDatesToSync = Array.from(uniqueCaDatesSet);
      if (ngayDoiSoatTarget && !caDatesToSync.includes(ngayDoiSoatTarget)) {
        caDatesToSync.push(ngayDoiSoatTarget);
      }
      if (caDatesToSync.length === 0) caDatesToSync.push('');

      for (const caDate of caDatesToSync) {
        const syncResult = await dongBoTatCaCuocXeApp(pool, caDate || undefined, tenDangNhap);
        matchedCount += syncResult?.matchedCount || 0;
      }
    } catch (syncErr) {
      console.warn('[SyncAppKhachHang] Lỗi khi tự động đối soát cuốc App sang Đồng hồ:', syncErr);
    }

    const coNameMsg = tenCongTy || (congTyId ? `Công ty #${congTyId}` : 'toàn hệ thống');
    return NextResponse.json({
      success: true,
      count: inserted,
      currentShiftCount,
      kmUpdatedCount,
      matchedCount,
      company: coNameMsg,
      message: `Đồng bộ thành công ${inserted} cuốc xe App Khách Hàng của ${coNameMsg}! Đã cập nhật tiền khuyến mãi cho ${kmUpdatedCount} cuốc và tự động ghép nối ${matchedCount} cuốc với đồng hồ.`,
    });
  } catch (error: any) {
    console.error('[SyncAppKhachHang] Lỗi:', error);
    return NextResponse.json(
      {
        success: false,
        error: error.message || 'Lỗi không xác định khi đồng bộ từ Google Sheet',
      },
      { status: 500 }
    );
  }
}
