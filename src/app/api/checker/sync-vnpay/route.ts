import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { dongBoTatCaCuocXeVnpay } from '@/lib/checkerVnpayCalc';
import { normalizeDriverCode } from '@/lib/driverCodeNormalizer';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

const GOOGLE_SHEET_VNPAY_URL =
  'https://docs.google.com/spreadsheets/d/1rMB8_QIkPG_rJWF_4sph9YPjTqNQ7XIWfzkGWzWVM1k/export?format=csv&gid=1139863537';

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

  if (h >= 5) {
    return new Date(y, m - 1, day, h, min, s);
  } else {
    const nextDay = new Date(y, m - 1, day + 1, h, min, s);
    return nextDay;
  }
}

function isTripBelongingToCompany(
  row: Record<string, string>,
  congTyId?: number | null,
  maCongTy?: string | null,
  tenCongTy?: string | null,
  khuVucFilter?: string | null
): boolean {
  const sheetCompany = (row['Công ty'] || '').toLowerCase();
  const soTai = (row['Số tài'] || row['Số Tài'] || '').toUpperCase();

  if (congTyId === 5 || maCongTy === 'BGCM') {
    return sheetCompany.includes('bảo gia') || sheetCompany.includes('cà mau') || soTai.startsWith('CM');
  }

  if (congTyId === 4 || maCongTy === 'NTBL') {
    return (
      sheetCompany.includes('bạc liêu') ||
      ['BL', 'ST', 'HG'].some((p) => soTai.startsWith(p))
    );
  }

  if (congTyId === 3 || maCongTy === 'NTVL') {
    return sheetCompany.includes('vĩnh long') || soTai.startsWith('VL') || soTai.startsWith('CT');
  }

  if (congTyId === 2 || maCongTy === 'NTRG') {
    return (
      (sheetCompany.includes('nam thắng rạch giá') && !sheetCompany.startsWith('cn_') && !sheetCompany.startsWith('cn-') && !sheetCompany.startsWith('chi nhánh')) ||
      ['RG', 'TH', 'KG'].some((p) => soTai.startsWith(p))
    );
  }

  if (congTyId === 1 || maCongTy === 'CN_NTRG') {
    return sheetCompany.startsWith('cn_') || sheetCompany.startsWith('cn-') || sheetCompany.startsWith('chi nhánh') || sheetCompany.includes('an giang') || soTai.startsWith('AG');
  }

  if (tenCongTy) {
    const tcLower = tenCongTy.toLowerCase();
    if (tcLower.includes('cà mau') || tcLower.includes('bảo gia')) {
      return sheetCompany.includes('bảo gia') || sheetCompany.includes('cà mau') || soTai.startsWith('CM');
    }
    if (tcLower.includes('bạc liêu')) {
      return sheetCompany.includes('bạc liêu') || ['BL', 'ST', 'HG'].some((p) => soTai.startsWith(p));
    }
    if (tcLower.includes('vĩnh long')) {
      return sheetCompany.includes('vĩnh long') || soTai.startsWith('VL') || soTai.startsWith('CT');
    }
    if (tcLower.startsWith('cn_') || tcLower.startsWith('cn-') || tcLower.startsWith('chi nhánh') || tcLower.includes('an giang')) {
      return sheetCompany.startsWith('cn_') || sheetCompany.startsWith('cn-') || sheetCompany.startsWith('chi nhánh') || sheetCompany.includes('an giang') || soTai.startsWith('AG');
    }
    if (tcLower.includes('rạch giá')) {
      return (
        (sheetCompany.includes('nam thắng rạch giá') && !sheetCompany.startsWith('cn_') && !sheetCompany.startsWith('cn-') && !sheetCompany.startsWith('chi nhánh')) ||
        ['RG', 'TH', 'KG'].some((p) => soTai.startsWith(p))
      );
    }
  }

  if (khuVucFilter && khuVucFilter !== 'ALL') {
    const kvLower = khuVucFilter.toLowerCase();
    if (kvLower.includes('cà mau')) {
      return sheetCompany.includes('bảo gia') || sheetCompany.includes('cà mau') || soTai.startsWith('CM');
    }
    if (kvLower.includes('bạc liêu') || kvLower.includes('sóc trăng') || kvLower.includes('hậu giang')) {
      return sheetCompany.includes('bạc liêu') || ['BL', 'ST', 'HG'].some((p) => soTai.startsWith(p));
    }
    if (kvLower.includes('vĩnh long')) {
      return sheetCompany.includes('vĩnh long') || soTai.startsWith('VL') || soTai.startsWith('CT');
    }
    if (kvLower.includes('an giang')) {
      return sheetCompany.startsWith('cn_') || sheetCompany.startsWith('cn-') || sheetCompany.startsWith('chi nhánh') || sheetCompany.includes('an giang') || soTai.startsWith('AG');
    }
    if (kvLower.includes('rạch giá')) {
      return (
        (sheetCompany.includes('nam thắng rạch giá') && !sheetCompany.startsWith('cn_') && !sheetCompany.startsWith('cn-') && !sheetCompany.startsWith('chi nhánh')) ||
        ['RG', 'TH', 'KG'].some((p) => soTai.startsWith(p))
      );
    }
  }

  return true;
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json().catch(() => ({}));
    const { ngay: ngayDoiSoatTarget, khuVuc: requestedKhuVuc, congTyId: clientCongTyId, userId: clientUserId } = body;

    const pool = await getDbPool();

    let congTyId = auth?.congTyId ?? null;
    let tenDangNhap = auth?.user?.tenDangNhap || 'VnpaySync';
    let isAdmin = auth?.isAdmin ?? false;
    let tenCongTy = auth?.user?.tenCongTy || null;
    let maCongTy = auth?.user?.maCongTy || null;

    if (!auth && clientUserId) {
      const uRes = await pool
        .request()
        .input('uid', sql.Int, parseInt(clientUserId, 10))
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

    if (!isAdmin && !congTyId && !tenCongTy) {
      return NextResponse.json(
        {
          success: false,
          error: 'Tài khoản của bạn chưa được phân quyền thuộc Công ty nào, không thể đồng bộ cuốc VNPAY!',
        },
        { status: 403 }
      );
    }

    console.log(`[SyncVnpay] Đang tải Google Sheet ĐỐI TÁC VNPAY TRÊN ALI: ${GOOGLE_SHEET_VNPAY_URL}`);
    const csvContent = await fetchGoogleSheetCsv(GOOGLE_SHEET_VNPAY_URL);
    if (!csvContent || csvContent.trim().length === 0) {
      return NextResponse.json(
        { success: false, error: 'Không thể đọc nội dung Google Sheet VNPAY hoặc dữ liệu trống.' },
        { status: 400 }
      );
    }

    const allRows = parseCSV(csvContent);
    console.log(`[SyncVnpay] Tổng số dòng VNPAY đọc được: ${allRows.length}`);

    if (allRows.length === 0) {
      return NextResponse.json({
        success: true,
        count: 0,
        message: 'Google Sheet VNPAY hiện không có cuốc xe nào.',
      });
    }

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
      `[SyncVnpay] Số cuốc VNPAY phù hợp với công ty (${tenCongTy || congTyId || 'Tất cả'}): ${companyRows.length}/${allRows.length}`
    );

    if (companyRows.length === 0) {
      const coNameDisplay = tenCongTy || (congTyId ? `Công ty #${congTyId}` : 'công ty của bạn');
      return NextResponse.json({
        success: true,
        count: 0,
        matchedCount: 0,
        message: `Không tìm thấy cuốc xe VNPAY nào thuộc ${coNameDisplay} trên Google Sheet.`,
      });
    }

    // Xóa các cuốc xe đã tồn tại theo idHeThong / maGiaoDich để tránh nhân đôi
    const incomingVnpayIds = Array.from(
      new Set(
        companyRows
          .map((r) =>
            String(
              r['ID HỆ THỐNG'] ||
              r.idHeThong ||
              r['ID ĐỐI TÁC'] ||
              r.idDoiTac ||
              r.orderId ||
              r.maGiaoDich ||
              ''
            ).trim()
          )
          .filter((id) => id.length > 0)
      )
    );

    for (let k = 0; k < incomingVnpayIds.length; k += 500) {
      const idBatch = incomingVnpayIds.slice(k, k + 500);
      const delReq = pool.request();
      const inClause = idBatch
        .map((id, idx) => {
          delReq.input(`del_${idx}`, id);
          return `@del_${idx}`;
        })
        .join(',');

      await delReq.query(`
        DELETE FROM [checker-namthang].[dbo].[duLieuCuocVnpay]
        WHERE (idHeThong IN (${inClause}) OR maGiaoDich IN (${inClause})) AND ISNULL(isQua5h, 0) = 0;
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

    let inserted = 0;
    const CHUNK_SIZE = 50;
    const uniqueCaDatesSet = new Set<string>();

    for (let i = 0; i < companyRows.length; i += CHUNK_SIZE) {
      const chunk = companyRows.slice(i, i + CHUNK_SIZE);
      const req = pool.request();
      const valueClauses: string[] = [];

      chunk.forEach((r, idx) => {
        const p = `_vnp${idx}_`;
        const idDoiTac = String(r['ID ĐỐI TÁC'] || r.idDoiTac || '').trim();
        const idCongTy = String(r['ID CÔNG TY'] || r.idCongTy || '').trim();
        const idHeThong = String(r['ID HỆ THỐNG'] || r.idHeThong || r.orderId || r.maGiaoDich || '').trim();
        
        const rawDate = parseAppDate(r['Thời điểm phát sinh cuốc đi'] || r.thoiGianPhatSinh || r.thoiGianGiaoDich);
        const thoiGianPhatSinh = rawDate || (ngayDoiSoatTarget ? new Date(`${ngayDoiSoatTarget}T12:00:00`) : new Date());

        const dienThoaiKh = String(r['SĐT khách hàng'] || r['SĐT KH'] || r.dienThoaiKh || '').trim();
        const tenKhachHang = String(r['Tên khách hàng'] || r['Tên KH'] || r.tenKhachHang || r.hoTen || '').trim();
        const kmVnpay = parseVNKM(r['Quãng đường'] || r['Quãng đường (Km)'] || r.kmVnpay || 0);
        const tienCuoc = parseVNCurrency(r['Tiền cước'] || r['Cước VNPAY'] || r.tienCuoc || 0);
        const hinhThucThanhToan = String(r['Hình thức Thanh toán'] || r.hinhThucThanhToan || 'Mobile banking').trim();
        const trangThaiThanhToan = String(r['Trạng thái thanh toán'] || r.trangThaiThanhToan || 'Đã thanh toán').trim();
        const dienThoaiLaiXe = String(r['Điện thoại Lái xe'] || r.dienThoaiLaiXe || '').trim();
        const maLaiXe = normalizeDriverCode(r['Mã Lái xe'] || r.maLaiXe || r.maNhanVien || '');
        const soTai = String(r['Số tài'] || r['Số Tài'] || r.soTai || '').trim();
        const rawBienSo = String(r['Biển số xe'] || r['Biển Số'] || r['BKS'] || r.bienKiemSoat || '').trim();
        const trangThaiChuyenDi = String(r['Trạng thái chuyến đi'] || r.trangThaiChuyenDi || 'Hoàn thành').trim();
        const diemDon = String(r['Điểm đón'] || r.diemDon || '').trim();
        const diemTra = String(r['Điểm trả'] || r.diemTra || '').trim();
        const dichVu = String(r['Dịch vụ'] || r.dichVu || '').trim();

        const cleanSoTai = soTai.toUpperCase();
        const foundPt = ptMap.get(cleanSoTai) || ptMap.get(cleanSoTai.replace(/^CM/, ''));
        const bienKiemSoat = foundPt?.bienKiemSoat || rawBienSo || '';

        let khuVuc = '';
        if (cleanSoTai.startsWith('CM') || diemDon.includes('Cà Mau') || diemTra.includes('Cà Mau')) {
          khuVuc = 'Cà Mau';
        } else if (cleanSoTai.startsWith('BL') || diemDon.includes('Bạc Liêu')) {
          khuVuc = 'Bạc Liêu';
        } else if (cleanSoTai.startsWith('VL') || cleanSoTai.startsWith('CT') || diemDon.includes('Vĩnh Long') || diemDon.includes('Cần Thơ')) {
          khuVuc = 'Vĩnh Long';
        } else if (cleanSoTai.startsWith('RG') || diemDon.includes('Rạch Giá') || diemTra.includes('Rạch Giá')) {
          khuVuc = 'Rạch Giá';
        } else if (cleanSoTai.startsWith('AG') || diemDon.includes('An Giang') || diemTra.includes('An Giang')) {
          khuVuc = 'An Giang';
        } else {
          khuVuc = 'Vĩnh Long';
        }

        let caDoiSoatStr = '';
        if (rawDate) {
          const d = new Date(rawDate);
          if (d.getHours() < 5) {
            d.setDate(d.getDate() - 1);
          }
          const y = d.getFullYear();
          const m = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          caDoiSoatStr = `${y}-${m}-${day}`;
        }
        if (!caDoiSoatStr) {
          caDoiSoatStr = ngayDoiSoatTarget || '2026-10-06';
        }
        if (caDoiSoatStr) {
          uniqueCaDatesSet.add(caDoiSoatStr);
        }

        req.input(`${p}idDoiTac`, idDoiTac || null);
        req.input(`${p}idCongTy`, idCongTy || null);
        req.input(`${p}idHeThong`, idHeThong || null);
        req.input(`${p}maGiaoDich`, idHeThong || idDoiTac || null);
        req.input(`${p}thoiGianPhatSinh`, thoiGianPhatSinh);
        req.input(`${p}thoiGianGiaoDich`, thoiGianPhatSinh);
        req.input(`${p}dienThoaiKh`, dienThoaiKh || null);
        req.input(`${p}tenKhachHang`, tenKhachHang || null);
        req.input(`${p}kmVnpay`, kmVnpay);
        req.input(`${p}veViVnpay`, tienCuoc);
        req.input(`${p}truVnpay`, 0);
        req.input(`${p}doanhThuVnpay`, tienCuoc);
        req.input(`${p}hinhThucThanhToan`, hinhThucThanhToan || null);
        req.input(`${p}trangThaiThanhToan`, trangThaiThanhToan || null);
        req.input(`${p}dienThoaiLaiXe`, dienThoaiLaiXe || null);
        req.input(`${p}maLaiXe`, maLaiXe || null);
        req.input(`${p}soTai`, soTai || null);
        req.input(`${p}bienKiemSoat`, bienKiemSoat || null);
        req.input(`${p}trangThaiChuyenDi`, trangThaiChuyenDi || null);
        req.input(`${p}diemDon`, diemDon || null);
        req.input(`${p}diemTra`, diemTra || null);
        req.input(`${p}dichVu`, dichVu || null);
        req.input(`${p}khuVuc`, khuVuc || null);
        req.input(`${p}caDoiSoat`, caDoiSoatStr);
        req.input(`${p}ngayGoc`, caDoiSoatStr);
        req.input(`${p}isQua5h`, 0);
        req.input(`${p}doanhThuThucTe`, 0);
        req.input(`${p}nguoiTao`, tenDangNhap);

        valueClauses.push(`(
          @${p}idDoiTac, @${p}idCongTy, @${p}idHeThong, @${p}maGiaoDich, @${p}thoiGianPhatSinh, @${p}thoiGianGiaoDich,
          @${p}dienThoaiKh, @${p}tenKhachHang, @${p}kmVnpay, @${p}veViVnpay, @${p}truVnpay, @${p}doanhThuVnpay,
          @${p}hinhThucThanhToan, @${p}trangThaiThanhToan, @${p}dienThoaiLaiXe, @${p}maLaiXe, @${p}soTai,
          @${p}bienKiemSoat, @${p}trangThaiChuyenDi, @${p}diemDon, @${p}diemTra, @${p}dichVu, @${p}khuVuc,
          @${p}caDoiSoat, @${p}ngayGoc, @${p}isQua5h, @${p}doanhThuThucTe, @${p}nguoiTao
        )`);
      });

      if (valueClauses.length > 0) {
        await req.query(`
          INSERT INTO [checker-namthang].[dbo].[duLieuCuocVnpay] (
            idDoiTac, idCongTy, idHeThong, maGiaoDich, thoiGianPhatSinh, thoiGianGiaoDich,
            dienThoaiKh, tenKhachHang, kmVnpay, veViVnpay, truVnpay, doanhThuVnpay,
            hinhThucThanhToan, trangThaiThanhToan, dienThoaiLaiXe, maLaiXe, soTai,
            bienKiemSoat, trangThaiChuyenDi, diemDon, diemTra, dichVu, khuVuc,
            caDoiSoat, ngayGoc, isQua5h, doanhThuThucTe, nguoiTao
          ) VALUES ${valueClauses.join(',\n')}
        `);
        inserted += chunk.length;
      }
    }

    let matchedCount = 0;
    try {
      const caDatesToSync = Array.from(uniqueCaDatesSet);
      if (ngayDoiSoatTarget && !caDatesToSync.includes(ngayDoiSoatTarget)) {
        caDatesToSync.push(ngayDoiSoatTarget);
      }
      if (caDatesToSync.length === 0) caDatesToSync.push('');

      for (const caDate of caDatesToSync) {
        const syncResult = await dongBoTatCaCuocXeVnpay(pool, caDate || undefined, tenDangNhap);
        matchedCount += syncResult?.matchedCount || 0;
      }
    } catch (syncErr) {
      console.warn('[SyncVnpay] Lỗi khi tự động đối soát cuốc VNPAY sang Đồng hồ:', syncErr);
    }

    const coNameMsg = tenCongTy || (congTyId ? `Công ty #${congTyId}` : 'toàn hệ thống');
    return NextResponse.json({
      success: true,
      count: inserted,
      matchedCount,
      company: coNameMsg,
      message: `Đồng bộ thành công ${inserted} cuốc xe VNPAY của ${coNameMsg}! Đã tự động ghép nối ${matchedCount} cuốc với đồng hồ.`,
    });
  } catch (error: any) {
    console.error('[SyncVnpay] Lỗi:', error);
    return NextResponse.json(
      {
        success: false,
        error: error.message || 'Lỗi không xác định khi đồng bộ VNPAY từ Google Sheet',
      },
      { status: 500 }
    );
  }
}
