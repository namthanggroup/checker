import { autoPruneOlderThan5Days } from '@/lib/cleanupStagingService';
import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { dongBoTatCaCuocXeHopDong, capNhatTruyThuHopDongDaGhep } from '@/lib/checkerHopDongCalc';
import {
  dongBoChotDoanhThuSangDataChecker,
  prefetchDataCheckerShiftInputs,
  PrefetchedDataCheckerShiftInputs,
} from '@/lib/chotDoanhThuDataChecker';
import { getTongHopDoanhThuRows } from '@/lib/tongHopDoanhThuService';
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
  buildSqlLichSuChotCompanyFilter,
  buildSqlStrictCompanyFilterForDh,
  getCompanyNameById,
  inferCongTyIdFromKhuVucText,
  isRowBelongingToCompany,
  resolveCompanyIdFromUser,
} from '@/lib/companyScope';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

function getVietnamYesterdayIsoDate(now: Date = new Date()): string {
  const vnYesterdayMs = now.getTime() + 7 * 3600 * 1000 - 24 * 3600 * 1000;
  const d = new Date(vnYesterdayMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function normalizeIsoDateYMD(dateStr?: string | null): string {
  const s = String(dateStr || '').trim();
  if (!s) return '';
  const mIso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (mIso) {
    return `${mIso[1]}-${mIso[2].padStart(2, '0')}-${mIso[3].padStart(2, '0')}`;
  }
  const mSlash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (mSlash) {
    return `${mSlash[3]}-${mSlash[2].padStart(2, '0')}-${mSlash[1].padStart(2, '0')}`;
  }
  return s.slice(0, 10);
}

let lichSuChotCongTyColEnsured = false;
async function ensureLichSuChotCongTyIdColumn(pool: sql.ConnectionPool): Promise<boolean> {
  if (lichSuChotCongTyColEnsured) return true;
  try {
    const chk = await pool.request().query(`
      SELECT CASE WHEN COL_LENGTH('[checker-namthang].[dbo].[lichSuChotDoanhThu]', 'congTyId') IS NOT NULL THEN 1 ELSE 0 END AS ok
    `);
    if (chk.recordset?.[0]?.ok !== 1) {
      await pool.request().query(`
        ALTER TABLE [checker-namthang].[dbo].[lichSuChotDoanhThu] ADD congTyId INT NULL;
      `);
    }
    lichSuChotCongTyColEnsured = true;
    return true;
  } catch (err) {
    console.warn('Không thể kiểm tra/bổ sung cột congTyId cho lichSuChotDoanhThu:', err);
    return false;
  }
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
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  if (typeof val === 'number') {
    const ms = Math.round((val - 25569) * 86400 * 1000);
    const d = new Date(ms);
    const offset = d.getTimezoneOffset() * 60000;
    return new Date(ms + offset);
  }
  const str = String(val).trim();
  if (!str) return null;

  // 1. DD/MM/YYYY hoặc DD-MM-YYYY (Chuẩn Việt Nam: ngày trước, tháng sau)
  const vnMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (vnMatch) {
    let day = parseInt(vnMatch[1], 10);
    let month = parseInt(vnMatch[2], 10) - 1;
    let year = parseInt(vnMatch[3], 10);
    if (year < 100) year += 2000;
    const hour = vnMatch[4] ? parseInt(vnMatch[4], 10) : 0;
    const min = vnMatch[5] ? parseInt(vnMatch[5], 10) : 0;
    const sec = vnMatch[6] ? parseInt(vnMatch[6], 10) : 0;

    // Nếu day <= 12 và month + 1 > 12 thì đây là MM/DD/YYYY
    if (day <= 12 && month + 1 > 12) {
      const temp = day;
      day = month + 1;
      month = temp - 1;
    }
    return new Date(year, month, day, hour, min, sec);
  }

  // 2. YYYY-MM-DD hoặc YYYY/MM/DD (ISO standard)
  const isoMatch = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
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

let congNoTraSauSchemaEnsured = false;

// Đồng bộ tự động các Thẻ Trả Sau HỢP LỆ trong ca đối soát sang Module Công nợ taxi trả sau (congNoPhieuTraSau)
async function dongBoTheTraSauHopLeSangCongNo(
  pool: sql.ConnectionPool,
  ngay: string,
  nguoiChot: string,
  targetCompanyCode: 'CM' | 'RG' | 'AG' | 'BL' | 'VL' | 'CT' | 'PQ' | 'ALL',
  userCongTyId?: number | null
): Promise<{ syncedCount: number; insertedCount: number; updatedCount: number }> {
  // 1. Kiểm tra nhanh metadata trong RAM của SQL Server (COL_LENGTH = 0ms) thay vì quét sys.tables/sys.columns mỗi khi khởi động worker
  if (!congNoTraSauSchemaEnsured) {
    const quickChk = await pool.request().query(`
      SELECT CASE WHEN COL_LENGTH('[data-checker].[dbo].[congNoPhieuTraSau]', 'phanLoaiCuoc') IS NOT NULL THEN 1 ELSE 0 END AS ok
    `);
    if (quickChk.recordset?.[0]?.ok === 1) {
      congNoTraSauSchemaEnsured = true;
    }
  }
  if (!congNoTraSauSchemaEnsured) {
    await pool.request().query(`
      IF NOT EXISTS (SELECT * FROM [data-checker].sys.tables WHERE name = 'congNoPhieuTraSau')
      BEGIN
        CREATE TABLE [data-checker].[dbo].[congNoPhieuTraSau] (
          id INT IDENTITY(1,1) PRIMARY KEY,
          ngay DATE NOT NULL,
          congTyDoiTacId INT NOT NULL,
          tenCongTyDoiTac NVARCHAR(255) NULL,
          tenKhachSan NVARCHAR(255) NULL,
          loaiThe VARCHAR(20) NOT NULL,
          maSoThe NVARCHAR(50) NOT NULL,
          diemDi NVARCHAR(255) NOT NULL,
          diemDen NVARCHAR(255) NOT NULL,
          coTrongHopDong BIT NOT NULL DEFAULT 0,
          giaHopDongId INT NULL,
          soHieuXe NVARCHAR(50) NOT NULL,
          bienKiemSoat NVARCHAR(50) NULL,
          soCho INT NOT NULL DEFAULT 4,
          soTienBienLai DECIMAL(18, 2) NOT NULL DEFAULT 0,
          giaHopDong DECIMAL(18, 2) NOT NULL DEFAULT 0,
          chenhLech DECIMAL(18, 2) NOT NULL DEFAULT 0,
          phanTramThue DECIMAL(10, 2) NOT NULL DEFAULT 0,
          giaChuaThue DECIMAL(18, 2) NOT NULL DEFAULT 0,
          phanTramChietKhau DECIMAL(10, 2) NOT NULL DEFAULT 0,
          soTienChietKhau DECIMAL(18, 2) NOT NULL DEFAULT 0,
          tongPhaiThu DECIMAL(18, 2) NOT NULL DEFAULT 0,
          ghiChu NVARCHAR(500) NULL,
          congTyId INT NULL,
          traTruocTraSauId INT NULL,
          ngayTao DATETIME NOT NULL DEFAULT GETDATE(),
          nguoiTao NVARCHAR(100) NULL
        );
      END

      IF NOT EXISTS (
        SELECT * FROM [data-checker].sys.columns 
        WHERE object_id = OBJECT_ID('[data-checker].[dbo].[congNoPhieuTraSau]') AND name = 'traTruocTraSauId'
      )
      BEGIN
        ALTER TABLE [data-checker].[dbo].[congNoPhieuTraSau] ADD traTruocTraSauId INT NULL;
      END

      IF NOT EXISTS (
        SELECT * FROM [data-checker].sys.columns 
        WHERE object_id = OBJECT_ID('[data-checker].[dbo].[congNoPhieuTraSau]') AND name = 'phanLoaiCuoc'
      )
      BEGIN
        ALTER TABLE [data-checker].[dbo].[congNoPhieuTraSau] ADD phanLoaiCuoc NVARCHAR(50) NOT NULL DEFAULT N'Cuốc thường';
      END

      IF NOT EXISTS (
        SELECT 1 FROM [data-checker].sys.indexes
        WHERE object_id = OBJECT_ID('[data-checker].[dbo].[congNoPhieuTraSau]') AND name = 'IX_congNoPhieuTraSau_traTruocTraSauId'
      )
      BEGIN
        CREATE NONCLUSTERED INDEX IX_congNoPhieuTraSau_traTruocTraSauId
          ON [data-checker].[dbo].[congNoPhieuTraSau](traTruocTraSauId)
          WHERE traTruocTraSauId IS NOT NULL;
      END
    `);
    congNoTraSauSchemaEnsured = true;
  }

  // Điều kiện lọc theo công ty quản lý
  let companyFilter = '1=1';
  if (targetCompanyCode === 'CM') {
    companyFilter = `(t.soTai LIKE 'CM%' OR t.khuVuc LIKE N'%Cà Mau%')`;
  } else if (targetCompanyCode === 'PQ') {
    companyFilter = `(t.soTai LIKE 'PQ%' OR t.khuVuc LIKE N'%Phú Quốc%')`;
  } else if (targetCompanyCode === 'AG') {
    companyFilter = `(t.soTai LIKE 'AG%' OR t.khuVuc LIKE N'%An Giang%')`;
  } else if (targetCompanyCode === 'RG') {
    companyFilter = `(t.soTai LIKE 'RG%' OR t.soTai LIKE 'KG%' OR t.soTai LIKE 'TH%' OR t.khuVuc LIKE N'%Rạch Giá%' OR t.khuVuc LIKE N'%Kiên Giang%')`;
  } else if (targetCompanyCode === 'BL') {
    companyFilter = `(t.soTai LIKE 'BL%' OR t.soTai LIKE 'ST%' OR t.soTai LIKE 'HG%' OR t.khuVuc LIKE N'%Bạc Liêu%' OR t.khuVuc LIKE N'%Sóc Trăng%' OR t.khuVuc LIKE N'%Hậu Giang%')`;
  } else if (targetCompanyCode === 'VL') {
    companyFilter = `(t.soTai LIKE 'VL%' OR t.soTai LIKE 'CT%' OR t.khuVuc LIKE N'%Vĩnh Long%' OR t.khuVuc LIKE N'%Cần Thơ%')`;
  }

  const startWindow = `${ngay} 05:00:00`;
  const nextDateStr = new Date(new Date(ngay).getTime() + 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  const endWindow = `${nextDateStr} 05:00:00`;

  // TUYỆT ĐỐI KHÔNG XÓA DỮ LIỆU TRONG congNoPhieuTraSau KHI CHỐT DOANH THU / DỌN DẸP DỮ LIỆU TẠM.
  // Module Công nợ taxi trả sau là sổ cái công nợ kế toán cố định, phải giữ nguyên 100% dữ liệu lịch sử.

  // Lấy danh sách các thẻ Trả sau HỢP LỆ trong ca đối soát
  const validReq = pool.request();
  validReq.input('caDoiSoat', sql.VarChar(20), ngay);
  validReq.input('startWindow', sql.DateTime, new Date(startWindow));
  validReq.input('endWindow', sql.DateTime, new Date(endWindow));
  const validRes = await validReq.query(`
    SELECT t.*
    FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau] t
    WHERE (
      t.caDoiSoat = @caDoiSoat
      OR (t.caDoiSoat IS NULL AND t.thoiDiemGiaoDich >= @startWindow AND t.thoiDiemGiaoDich < @endWindow)
    )
    AND ISNULL(t.isHopLe, 0) = 1
    AND LOWER(LTRIM(RTRIM(ISNULL(t.dichVu, N'')))) NOT LIKE N'%trả trước%'
    AND LOWER(LTRIM(RTRIM(ISNULL(t.dichVu, N'')))) NOT LIKE N'%tra truoc%'
    AND (${companyFilter})
    ORDER BY t.id ASC
  `);

  const validCards = validRes.recordset || [];
  if (validCards.length === 0) {
    return { syncedCount: 0, insertedCount: 0, updatedCount: 0 };
  }

  // Tải danh mục Công ty đối tác, Thẻ đối tác, Giá hợp đồng, và Số chỗ phương tiện
  const [ctyRes, theRes, hdRes, ptRes] = await Promise.all([
    pool.request().query(`
      SELECT * FROM [data-checker].[dbo].[congNoCongTyDoiTac] WHERE isActive = 1
    `).catch(() => ({ recordset: [] as any[] })),
    pool.request().query(`
      SELECT * FROM [data-checker].[dbo].[congNoTheDoiTac] WHERE isActive = 1
    `).catch(() => ({ recordset: [] as any[] })),
    pool.request().query(`
      SELECT * FROM [data-checker].[dbo].[congNoGiaHopDong] WHERE isActive = 1
    `).catch(() => ({ recordset: [] as any[] })),
    pool.request().query(`
      SELECT 
        UPPER(LTRIM(RTRIM(ISNULL(soTai, '')))) AS soTai,
        UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(bienKiemSoat, ''))), '-', ''), '.', ''), ' ', '')) AS cleanBks,
        CASE WHEN ISNULL(soCho, 4) >= 7 THEN 7 ELSE 4 END AS soCho
      FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
    `).catch(() => ({ recordset: [] as any[] })),
  ]);

  const ctyList = ctyRes.recordset || [];
  const theList = theRes.recordset || [];
  const hdList = hdRes.recordset || [];
  const ptSoChoBySoTai = new Map<string, number>();
  const ptSoChoByBks = new Map<string, number>();
  for (const pt of ptRes.recordset || []) {
    if (pt.soTai) ptSoChoBySoTai.set(pt.soTai, Number(pt.soCho) === 7 ? 7 : 4);
    if (pt.cleanBks) ptSoChoByBks.set(pt.cleanBks, Number(pt.soCho) === 7 ? 7 : 4);
  }

  const stagedCards: any[] = [];

  for (const card of validCards) {
    const rawSoThe = String(card.soThe || '').trim();
    const isGiay = String(card.loaiThe || '').toUpperCase() === 'GIAY';
    const loaiThe: 'QRCODE' | 'GIAY' = isGiay ? 'GIAY' : 'QRCODE';

    let maSoThe = rawSoThe;
    if (loaiThe === 'QRCODE') {
      const noSpace = rawSoThe.replace(/\s+/g, '');
      maSoThe = noSpace.length >= 4 ? noSpace.slice(-4) : noSpace || '0000';
    } else {
      maSoThe = rawSoThe || '0';
    }

    let matchedCty = card.congTyDoiTacId
      ? ctyList.find((c: any) => Number(c.id) === Number(card.congTyDoiTacId))
      : null;

    if (!matchedCty) {
      if (loaiThe === 'GIAY') {
        const paperNum = parseInt(maSoThe.replace(/[^\d]/g, ''), 10);
        if (!isNaN(paperNum) && paperNum > 0) {
          const matchedThe = theList.find(
            (th: any) =>
              String(th.loaiThe || '').toUpperCase() === 'GIAY' &&
              Number(th.tuSo) <= paperNum &&
              Number(th.denSo) >= paperNum
          );
          if (matchedThe) {
            matchedCty = ctyList.find((c: any) => Number(c.id) === Number(matchedThe.congTyDoiTacId));
          }
        }
      } else {
        const matchedThe = theList.find(
          (th: any) =>
            String(th.loaiThe || '').toUpperCase() === 'QRCODE' &&
            String(th.maSoQr || '').trim() === maSoThe
        );
        if (matchedThe) {
          matchedCty = ctyList.find((c: any) => Number(c.id) === Number(matchedThe.congTyDoiTacId));
        }
      }
    }

    const congTyDoiTacId = matchedCty ? Number(matchedCty.id) : Number(card.congTyDoiTacId || 0);
    const tenCongTyDoiTac =
      matchedCty?.tenCongTyDoiTac ||
      card.tenCongTyDoiTac ||
      (loaiThe === 'GIAY' ? `Chưa khai báo Giấy #${maSoThe}` : `Chưa khai báo QR #${maSoThe}`);
    const tenKhachSan = matchedCty?.tenKhachSan || card.tenKhachSan || null;
    const phanTramThue = Number(matchedCty?.phanTramThue ?? 8);
    const phanTramChietKhau = Number(matchedCty?.phanTramChietKhau ?? 0);

    const soHieuXe = String(card.soTai || card.bienKiemSoat || 'CHƯA RÕ').trim().toUpperCase();
    const bienKiemSoat = card.bienKiemSoat ? String(card.bienKiemSoat).trim().toUpperCase() : null;
    const cleanBks = String(bienKiemSoat || '').replace(/[-.\s]/g, '');
    const soCho = ptSoChoBySoTai.get(soHieuXe) || ptSoChoByBks.get(cleanBks) || 4;

    const diemDi = String(card.diemDi || 'Chưa rõ').trim();
    const diemDen = String(card.diemDen || 'Chưa rõ').trim();
    const diemDiLower = diemDi.toLowerCase();
    const diemDenLower = diemDen.toLowerCase();

    const matchedHd =
      congTyDoiTacId > 0
        ? hdList.find((h: any) => {
            if (Number(h.congTyDoiTacId) !== congTyDoiTacId) return false;
            const hDi = String(h.diemDi || '').trim().toLowerCase();
            const hDen = String(h.diemDen || '').trim().toLowerCase();
            const isFwd = hDi === diemDiLower && hDen === diemDenLower;
            const isRev = Boolean(h.isHaiChieu) && hDi === diemDenLower && hDen === diemDiLower;
            return isFwd || isRev;
          })
        : null;

    const soTienBienLai = Number(card.soTien || 0);
    let coTrongHopDong = false;
    let giaHopDongId: number | null = null;
    let giaHopDong = soTienBienLai;

    if (matchedHd) {
      coTrongHopDong = true;
      giaHopDongId = Number(matchedHd.id);
      if (matchedHd.isGiaTheoBienLai) {
        giaHopDong = soTienBienLai;
      } else {
        giaHopDong = soCho === 7 ? Number(matchedHd.gia7Cho || 0) : Number(matchedHd.gia4Cho || 0);
      }
    }

    const chenhLech = soTienBienLai - giaHopDong;
    let heSoThue = 1;
    if (phanTramThue > 0) {
      heSoThue = phanTramThue > 1 && phanTramThue < 2 ? phanTramThue : 1 + phanTramThue / 100;
    }
    const giaChuaThue = heSoThue > 0 ? Math.round(giaHopDong / heSoThue) : giaHopDong;
    const soTienChietKhau = phanTramChietKhau > 0 ? Math.round((giaChuaThue * phanTramChietKhau) / 100) : 0;
    const tongPhaiThu = giaHopDong - soTienChietKhau;

    const ghiChuAuto =
      card.ghiChu ||
      (card.maGiaoDich ? `Đồng bộ từ chốt DT (Mã GD: #${card.maGiaoDich})` : 'Đồng bộ tự động khi chốt doanh thu');

    const phanLoaiCuocVal =
      String(card.phanLoaiCuoc || '').trim() === 'Cuốc hành lý' ? 'Cuốc hành lý' : 'Cuốc thường';

    stagedCards.push({
      traTruocTraSauId: Number(card.id),
      congTyDoiTacId,
      tenCongTyDoiTac: String(tenCongTyDoiTac).slice(0, 255),
      tenKhachSan: tenKhachSan ? String(tenKhachSan).slice(0, 255) : null,
      loaiThe,
      maSoThe: String(maSoThe).slice(0, 50),
      diemDi: diemDi.slice(0, 255),
      diemDen: diemDen.slice(0, 255),
      coTrongHopDong: coTrongHopDong ? 1 : 0,
      giaHopDongId,
      soHieuXe: soHieuXe.slice(0, 50),
      bienKiemSoat: bienKiemSoat ? bienKiemSoat.slice(0, 50) : null,
      soCho,
      soTienBienLai,
      giaHopDong,
      chenhLech,
      phanTramThue,
      giaChuaThue,
      phanTramChietKhau,
      soTienChietKhau,
      tongPhaiThu,
      ghiChu: String(ghiChuAuto).slice(0, 500),
      phanLoaiCuoc: phanLoaiCuocVal,
    });
  }

  let insertedCount = 0;
  let updatedCount = 0;

  if (stagedCards.length > 0) {
    const upReq = pool.request();
    upReq.input('ngay', sql.Date, String(ngay || '').slice(0, 10));
    upReq.input('congTyId', sql.Int, userCongTyId || null);
    upReq.input('nguoiTao', sql.NVarChar(100), nguoiChot);
    upReq.input('jsonCards', sql.NVarChar(sql.MAX), JSON.stringify(stagedCards));

    const upRes = await upReq.query(`
      SET NOCOUNT ON;
      DECLARE @Actions TABLE (act VARCHAR(20));

      MERGE [data-checker].[dbo].[congNoPhieuTraSau] AS target
      USING (
        SELECT * FROM OPENJSON(@jsonCards) WITH (
          traTruocTraSauId INT,
          congTyDoiTacId INT,
          tenCongTyDoiTac NVARCHAR(255),
          tenKhachSan NVARCHAR(255),
          loaiThe VARCHAR(20),
          maSoThe NVARCHAR(50),
          diemDi NVARCHAR(255),
          diemDen NVARCHAR(255),
          coTrongHopDong BIT,
          giaHopDongId INT,
          soHieuXe NVARCHAR(50),
          bienKiemSoat NVARCHAR(50),
          soCho INT,
          soTienBienLai DECIMAL(18, 2),
          giaHopDong DECIMAL(18, 2),
          chenhLech DECIMAL(18, 2),
          phanTramThue DECIMAL(10, 2),
          giaChuaThue DECIMAL(18, 2),
          phanTramChietKhau DECIMAL(10, 2),
          soTienChietKhau DECIMAL(18, 2),
          tongPhaiThu DECIMAL(18, 2),
          ghiChu NVARCHAR(500),
          phanLoaiCuoc NVARCHAR(50)
        )
      ) AS src
      ON target.ngay = @ngay AND target.traTruocTraSauId = src.traTruocTraSauId
      WHEN MATCHED THEN
        UPDATE SET
          ngay = @ngay,
          congTyDoiTacId = src.congTyDoiTacId,
          tenCongTyDoiTac = src.tenCongTyDoiTac,
          tenKhachSan = src.tenKhachSan,
          loaiThe = src.loaiThe,
          maSoThe = src.maSoThe,
          diemDi = src.diemDi,
          diemDen = src.diemDen,
          coTrongHopDong = src.coTrongHopDong,
          giaHopDongId = src.giaHopDongId,
          soHieuXe = src.soHieuXe,
          bienKiemSoat = src.bienKiemSoat,
          soCho = src.soCho,
          soTienBienLai = src.soTienBienLai,
          giaHopDong = src.giaHopDong,
          chenhLech = src.chenhLech,
          phanTramThue = src.phanTramThue,
          giaChuaThue = src.giaChuaThue,
          phanTramChietKhau = src.phanTramChietKhau,
          soTienChietKhau = src.soTienChietKhau,
          tongPhaiThu = src.tongPhaiThu,
          ghiChu = src.ghiChu,
          phanLoaiCuoc = src.phanLoaiCuoc
      WHEN NOT MATCHED THEN
        INSERT (
          ngay, congTyDoiTacId, tenCongTyDoiTac, tenKhachSan, loaiThe, maSoThe,
          diemDi, diemDen, coTrongHopDong, giaHopDongId, soHieuXe, bienKiemSoat,
          soCho, soTienBienLai, giaHopDong, chenhLech, phanTramThue, giaChuaThue,
          phanTramChietKhau, soTienChietKhau, tongPhaiThu, ghiChu, phanLoaiCuoc, congTyId,
          traTruocTraSauId, nguoiTao
        )
        VALUES (
          @ngay, src.congTyDoiTacId, src.tenCongTyDoiTac, src.tenKhachSan, src.loaiThe, src.maSoThe,
          src.diemDi, src.diemDen, src.coTrongHopDong, src.giaHopDongId, src.soHieuXe, src.bienKiemSoat,
          src.soCho, src.soTienBienLai, src.giaHopDong, src.chenhLech, src.phanTramThue, src.giaChuaThue,
          src.phanTramChietKhau, src.soTienChietKhau, src.tongPhaiThu, src.ghiChu, src.phanLoaiCuoc, @congTyId,
          src.traTruocTraSauId, @nguoiTao
        )
      OUTPUT $action INTO @Actions(act);

      SELECT
        COUNT(CASE WHEN act = 'INSERT' THEN 1 END) AS insertedCnt,
        COUNT(CASE WHEN act = 'UPDATE' THEN 1 END) AS updatedCnt
      FROM @Actions;
    `);
    insertedCount = Number(upRes.recordset?.[0]?.insertedCnt || 0);
    updatedCount = Number(upRes.recordset?.[0]?.updatedCnt || 0);
  }

  return {
    syncedCount: validCards.length,
    insertedCount,
    updatedCount,
  };
}

// POST: Thực hiện chốt doanh thu lên SQL
// Hỗ trợ chốt nhiều lần trong ngày, hệ thống tự động đánh dấu bản ghi mới nhất là isLatest = 1
export async function POST(request: NextRequest) {
  try {
    let auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const {
      ngay, // 'YYYY-MM-DD'
      cuocKhachList = [],
      ghiChu = '',
    } = body;

    if (!ngay) {
      return NextResponse.json(
        { success: false, error: 'Thiếu ngày đối soát' },
        { status: 400 }
      );
    }

    // QUY TẮC KHÓA NGÀY CHỐT: Chỉ cho phép chốt doanh thu ở ca ngày hôm qua (today - 1 theo giờ Việt Nam UTC+7).
    // Tất cả các ngày khác (< today - 1 hoặc >= today) đều không được phép chốt hoặc chốt lại.
    const normalizedNgay = normalizeIsoDateYMD(ngay);
    const allowedYesterdayIso = getVietnamYesterdayIsoDate();
    if (!normalizedNgay || normalizedNgay !== allowedYesterdayIso) {
      const [ay, am, ad] = allowedYesterdayIso.split('-');
      const allowedYesterdayVN = `${ad}/${am}/${ay}`;
      return NextResponse.json(
        {
          success: false,
          error: `Chỉ cho phép chốt doanh thu ở ngày hôm qua (${allowedYesterdayVN}). Các ngày khác không được phép chốt lại!`,
        },
        { status: 403 }
      );
    }

    const pool = await getDbPool();
    const hasCongTyIdCol = await ensureLichSuChotCongTyIdColumn(pool);

    // 0. Xác định danh tính user và công ty của user
    if (!auth && body.userId) {
      const uReq = pool.request().input('uid', sql.Int, body.userId);
      const uRes = await uReq.query(`
        SELECT tk.*, c.tenCongTy, c.maCongTy 
        FROM [checker-namthang].[dbo].[taiKhoan] tk
        LEFT JOIN [checker-namthang].[dbo].[congTy] c ON tk.congTyId = c.id
        WHERE tk.id = @uid AND tk.trangThai = 'ACTIVE'
      `);
      if (uRes.recordset.length > 0) {
        const u = uRes.recordset[0];
        let danhSachBaiXeIds: number[] = [];
        try {
          if (u.danhSachBaiXeJson) danhSachBaiXeIds = JSON.parse(u.danhSachBaiXeJson);
        } catch {}
        auth = {
          user: u,
          isAdmin: u.vaiTro === 'ADMIN',
          isCompanyManager: u.vaiTro === 'QUAN_LY_CONG_TY',
          isYardStaff: u.vaiTro === 'NHAN_VIEN_BAI_XE',
          congTyId: u.congTyId,
          allowedKhuVucs: null,
          allowedBaiXeIds: danhSachBaiXeIds,
        };
      }
    }

    const nguoiChot = String(auth?.user?.hoTen || auth?.user?.tenDangNhap || body.nguoiChot || 'ADMIN').trim().toUpperCase();

    // QUY TẮC: User nào bấm chốt thì sẽ chốt của công ty đó!
    let targetBaiXes: string[] | null = null;
    let targetCompanyCode: 'CM' | 'RG' | 'AG' | 'BL' | 'VL' | 'CT' | 'PQ' | 'ALL' = 'ALL';
    let targetCompanyName = '';
    const userCongTyId = auth?.congTyId || auth?.user?.congTyId || (body.congTyId ? Number(body.congTyId) : null);
    const userTenCongTy = (auth?.user?.tenCongTy || body.tenCongTy || '').trim();
    const userTenCongTyUpper = userTenCongTy.toUpperCase();

    if (!auth?.isAdmin && (userCongTyId || userTenCongTy)) {
      // User thuộc công ty: BẮT BUỘC chỉ chốt cho công ty của user
      if (userCongTyId === 5 || userTenCongTyUpper.includes('CÀ MAU') || userTenCongTyUpper.includes('BẢO GIA')) {
        targetCompanyCode = 'CM';
        targetCompanyName = 'CÔNG TY CỔ PHẦN BẢO GIA CÀ MAU';
        targetBaiXes = ['Cà Mau', 'Bãi xe Cà Mau', 'Sông Đốc', 'Năm Căn', 'Cái Nước'];
      } else if (userCongTyId === 6 || userTenCongTyUpper.includes('PHÚ QUỐC') || userTenCongTyUpper.includes('PHU QUOC')) {
        targetCompanyCode = 'PQ';
        targetCompanyName = 'CÔNG TY CỔ PHẦN NAM THẮNG PHÚ QUỐC';
        targetBaiXes = ['Phú Quốc', 'Bãi xe Phú Quốc'];
      } else if (
        userCongTyId === 1 ||
        userTenCongTyUpper.startsWith('CN_') ||
        userTenCongTyUpper.startsWith('CN-') ||
        userTenCongTyUpper.startsWith('CHI NHÁNH') ||
        userTenCongTyUpper.includes('AN GIANG')
      ) {
        targetCompanyCode = 'AG';
        targetCompanyName = 'CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ';
        targetBaiXes = ['An Giang', 'Bãi xe An Giang'];
      } else if (userCongTyId === 2 || userTenCongTyUpper.includes('RẠCH GIÁ') || userTenCongTyUpper.includes('KIÊN GIANG')) {
        targetCompanyCode = 'RG';
        targetCompanyName = 'CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ';
        targetBaiXes = ['Rạch Giá', 'Bãi xe Rạch Giá', 'Kiên Giang', 'Hà Tiên', 'Kiên Giang Rạch Giá', 'Kiên Giang Hà Tiên'];
      } else if (userCongTyId === 4 || userTenCongTyUpper.includes('BẠC LIÊU')) {
        targetCompanyCode = 'BL';
        targetCompanyName = 'CÔNG TY CỔ PHẦN NAM THẮNG BẠC LIÊU';
        targetBaiXes = ['Bạc Liêu', 'Sóc Trăng', 'Hậu Giang'];
      } else if (userCongTyId === 3 || userTenCongTyUpper.includes('VĨNH LONG') || userTenCongTyUpper.includes('CẦN THƠ')) {
        targetCompanyCode = 'VL';
        targetCompanyName = 'CÔNG TY CỔ PHẦN NAM THẮNG VĨNH LONG';
        targetBaiXes = ['Vĩnh Long', 'Cần Thơ'];
      } else {
        targetCompanyName = userTenCongTy.toUpperCase();
        targetBaiXes = auth?.allowedKhuVucs || [userTenCongTy];
      }
    } else {
      // Admin: Nếu chọn bãi xe/khu vực hoặc công ty cụ thể thì chốt công ty đó
      const reqKv = (body.khuVuc || body.baiXe || '').toLowerCase().trim();
      const reqCty = (body.tenCongTy || '').toLowerCase().trim();

      if (userCongTyId === 5 || reqKv.includes('cà mau') || reqKv.includes('ca mau') || reqKv === 'cm' || reqCty.includes('cà mau') || reqCty.includes('bảo gia')) {
        targetCompanyCode = 'CM';
        targetCompanyName = 'CÔNG TY CỔ PHẦN BẢO GIA CÀ MAU';
        targetBaiXes = ['Cà Mau', 'Bãi xe Cà Mau', 'Sông Đốc', 'Năm Căn', 'Cái Nước'];
      } else if (userCongTyId === 6 || reqKv.includes('phú quốc') || reqKv.includes('phu quoc') || reqKv === 'pq' || reqCty.includes('phú quốc')) {
        targetCompanyCode = 'PQ';
        targetCompanyName = 'CÔNG TY CỔ PHẦN NAM THẮNG PHÚ QUỐC';
        targetBaiXes = ['Phú Quốc', 'Bãi xe Phú Quốc'];
      } else if (
        userCongTyId === 1 ||
        reqKv.includes('an giang') ||
        reqKv === 'ag' ||
        reqCty.startsWith('cn_') ||
        reqCty.startsWith('cn-') ||
        reqCty.startsWith('chi nhánh') ||
        reqCty.includes('an giang')
      ) {
        targetCompanyCode = 'AG';
        targetCompanyName = 'CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ';
        targetBaiXes = ['An Giang', 'Bãi xe An Giang'];
      } else if (userCongTyId === 2 || reqKv.includes('rạch giá') || reqKv.includes('rach gia') || reqKv.includes('kiên giang') || reqKv.includes('kien giang') || reqKv === 'rg' || reqKv === 'kg' || reqCty.includes('rạch giá')) {
        targetCompanyCode = 'RG';
        targetCompanyName = 'CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ';
        targetBaiXes = ['Rạch Giá', 'Bãi xe Rạch Giá', 'Kiên Giang', 'Hà Tiên', 'Kiên Giang Rạch Giá', 'Kiên Giang Hà Tiên'];
      } else if (userCongTyId === 4 || reqKv.includes('bạc liêu') || reqKv.includes('bac lieu') || reqKv.includes('sóc trăng') || reqKv.includes('hậu giang') || reqKv === 'bl' || reqCty.includes('bạc liêu')) {
        targetCompanyCode = 'BL';
        targetCompanyName = 'CÔNG TY CỔ PHẦN NAM THẮNG BẠC LIÊU';
        targetBaiXes = ['Bạc Liêu', 'Sóc Trăng', 'Hậu Giang'];
      } else if (userCongTyId === 3 || reqKv.includes('vĩnh long') || reqKv.includes('vinh long') || reqKv.includes('cần thơ') || reqKv.includes('can tho') || reqKv === 'vl' || reqKv === 'ct' || reqCty.includes('vĩnh long') || reqCty.includes('cần thơ')) {
        targetCompanyCode = 'VL';
        targetCompanyName = 'CÔNG TY CỔ PHẦN NAM THẮNG VĨNH LONG';
        targetBaiXes = ['Vĩnh Long', 'Cần Thơ'];
      } else if (reqKv && reqKv !== 'all') {
        targetBaiXes = [body.khuVuc];
      } else {
        targetCompanyCode = 'ALL';
        targetBaiXes = null;
      }
    }

    // Điều kiện lọc theo công ty cho bảng cuốc xe đồng hồ
    let companyDhFilter = '1=1';
    if (targetCompanyCode === 'CM') {
      companyDhFilter = `(soHieu LIKE 'CM%')`;
    } else if (targetCompanyCode === 'PQ') {
      companyDhFilter = `(soHieu LIKE 'PQ%')`;
    } else if (targetCompanyCode === 'AG') {
      companyDhFilter = `(soHieu LIKE 'AG%')`;
    } else if (targetCompanyCode === 'RG') {
      companyDhFilter = `(soHieu LIKE 'RG%' OR soHieu LIKE 'KG%' OR soHieu LIKE 'TH%')`;
    } else if (targetCompanyCode === 'BL') {
      companyDhFilter = `(soHieu LIKE 'BL%' OR soHieu LIKE 'ST%' OR soHieu LIKE 'HG%')`;
    } else if (targetCompanyCode === 'VL') {
      companyDhFilter = `(soHieu LIKE 'VL%' OR soHieu LIKE 'CT%')`;
    }

    // 0. KIỂM TRA ĐIỀU KIỆN CHỐT DOANH THU:
    // Chỉ riêng 2 công ty (Công ty Cổ phần Nam Thắng Rạch Giá & Công ty Cổ phần Nam Thắng Phú Quốc)
    // mới cần khai báo Mục 34. ĐỘI XE theo họ tên mã nhân viên (nhân viên nào trạng thái CHECKER mà không khai báo thì không được chốt doanh thu).
    // Các công ty còn lại (kể cả CN_Công ty Cổ phần Nam Thắng Rạch Giá) ĐỘI XE lấy mặc định theo Bãi Xe.
    const isScopeRachGia =
      targetCompanyCode === 'RG' ||
      (targetCompanyCode === 'ALL' &&
        (!targetBaiXes ||
          targetBaiXes.some(
            bx =>
              (bx.toLowerCase().includes('rạch giá') || bx.toLowerCase().includes('rach gia') || bx.toLowerCase().includes('kiên giang')) &&
              !bx.toLowerCase().startsWith('cn_') &&
              !bx.toLowerCase().startsWith('cn-') &&
              !bx.toLowerCase().startsWith('chi nhánh')
          )));
    const isScopePhuQuoc =
      targetCompanyCode === 'PQ' ||
      (targetCompanyCode === 'ALL' &&
        (!targetBaiXes ||
          targetBaiXes.some(bx => bx.toLowerCase().includes('phú quốc') || bx.toLowerCase().includes('phu quoc') || bx.toLowerCase() === 'pq')));

    const targetCongTyId: number | null =
      targetCompanyCode === 'AG' ? 1
      : targetCompanyCode === 'RG' ? 2
      : targetCompanyCode === 'VL' ? 3
      : targetCompanyCode === 'BL' ? 4
      : targetCompanyCode === 'CM' ? 5
      : targetCompanyCode === 'PQ' ? 6
      : (!auth?.isAdmin ? (userCongTyId ?? null) : null);

    // QUY TẮC BẮT BUỘC: Lọc cuocKhachList theo ĐÚNG công ty của user (tránh import nhầm file nhiều công ty)
    const rawCuocKhachList = Array.isArray(cuocKhachList) ? cuocKhachList : [];
    const scopedCuocKhachList = targetCongTyId
      ? rawCuocKhachList.filter((item: any) =>
          isRowBelongingToCompany(
            {
              soHieu: item?.soHieu || item?.['Số hiệu'] || item?.soTai || item?.['Số tài'],
              khuVuc: item?.khuVuc || item?.['Khu vực'],
              tenCongTy: item?.tenCongTy || item?.['Công ty'],
            },
            targetCongTyId
          )
        )
      : rawCuocKhachList;

    const authWhereChot = targetCongTyId
      ? ` AND ${buildSqlLichSuChotCompanyFilter('', targetCongTyId, 'authCongTyId', hasCongTyIdCol)}`
      : '';
    const authWhereChotAliasL = targetCongTyId
      ? ` AND ${buildSqlLichSuChotCompanyFilter('l', targetCongTyId, 'authCongTyId', hasCongTyIdCol)}`
      : '';
    const strictCompanyDhFilter = targetCongTyId
      ? buildSqlStrictCompanyFilterForDh('', targetCongTyId, 'authCongTyId')
      : companyDhFilter;

    const hasNewCuocKhachEarly = scopedCuocKhachList.length > 0;
    const earlyTongHopPromise: Promise<any[]> | null = !hasNewCuocKhachEarly
      ? getTongHopDoanhThuRows(pool, {
          ngay,
          khuVuc: targetCompanyCode === 'RG' ? 'Rạch Giá' : targetCompanyCode === 'PQ' ? 'Phú Quốc' : undefined,
          allowedKhuVucs: targetBaiXes,
          congTyId: targetCongTyId ?? userCongTyId,
          username: auth?.user?.tenDangNhap,
        })
      : null;

    const earlyPrefetchPromise: Promise<PrefetchedDataCheckerShiftInputs> | null = !hasNewCuocKhachEarly
      ? prefetchDataCheckerShiftInputs(pool, ngay, targetBaiXes)
      : null;

    const earlyStatsPromise: Promise<sql.IResult<any>> | null = !hasNewCuocKhachEarly
      ? (() => {
          const nextDateEarly = new Date(new Date(ngay).getTime() + 24 * 60 * 60 * 1000).toISOString().split('T')[0];
          const sr = pool.request();
          sr.input('ngayChot', sql.Date, ngay);
          sr.input('ngayDoiSoat', sql.VarChar(20), ngay);
          sr.input('startWindow', sql.DateTime, new Date(`${ngay} 05:00:00`));
          sr.input('endWindow', sql.DateTime, new Date(`${nextDateEarly} 05:00:00`));
          sr.input('nguoiChot', sql.NVarChar, nguoiChot);
          sr.input('authCongTyId', sql.Int, targetCongTyId ?? null);
          return sr.query(`
            SELECT
              (
                SELECT ISNULL(MAX(lanChot), 0)
                FROM [checker-namthang].[dbo].[lichSuChotDoanhThu] WITH (NOLOCK)
                WHERE ngayChot = @ngayChot ${authWhereChot}
              ) AS maxLanChot,
              COUNT(*) AS tongCuoc,
              SUM(COALESCE(thucThu, thanhTien, 0)) AS tongThucThu,
              SUM(ISNULL(thanhTien, 0)) AS tongThanhTien,
              SUM(ISNULL(kmCoKhach, 0)) AS tongKmCoKhach,
              SUM(ISNULL(tongKm, 0)) AS tongKmVanDoanh,
              SUM(ISNULL(thoiGianCho, 0)) AS tongThoiGianCho
            FROM (
              SELECT thucThu, thanhTien, kmCoKhach, tongKm, thoiGianCho
              FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK)
              WHERE caDoiSoat = @ngayDoiSoat
                AND NOT (ISNULL(isQua5h, 0) = 1 AND ngayGoc = @ngayDoiSoat AND caDoiSoat <> @ngayDoiSoat)
                AND (${strictCompanyDhFilter})
              UNION ALL
              SELECT thucThu, thanhTien, kmCoKhach, tongKm, thoiGianCho
              FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK)
              WHERE caDoiSoat IS NULL
                AND ISNULL(isQua5h, 0) = 0
                AND batDau >= @startWindow
                AND batDau < @endWindow
                AND (${strictCompanyDhFilter})
            ) u
          `);
        })()
      : null;

    let precalculatedTongHopRows: any[] | null = null;
    if (isScopeRachGia || isScopePhuQuoc) {
      precalculatedTongHopRows = earlyTongHopPromise
        ? await earlyTongHopPromise
        : await getTongHopDoanhThuRows(pool, {
            ngay,
            khuVuc: targetCompanyCode === 'RG' ? 'Rạch Giá' : targetCompanyCode === 'PQ' ? 'Phú Quốc' : undefined,
            allowedKhuVucs: targetBaiXes,
            congTyId: userCongTyId,
            username: auth?.user?.tenDangNhap,
          });

      const unassignedRows = precalculatedTongHopRows.filter((r: any) => {
        const cty = (r.tenCongTy || '').trim().toUpperCase();
        const sh = (r.soHieu || '').trim().toUpperCase();

        const isCnAg =
          sh.startsWith('AG') ||
          cty.startsWith('CN-') ||
          cty.startsWith('CN_') ||
          cty.startsWith('CHI NHÁNH');
        if (isCnAg) return false;

        const isRgRow =
          isScopeRachGia &&
          (cty === 'CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ' ||
            (cty.includes('RẠCH GIÁ') && !cty.startsWith('CN-') && !cty.startsWith('CN_') && !cty.startsWith('CHI NHÁNH')) ||
            sh.startsWith('RG') ||
            sh.startsWith('KG') ||
            sh.startsWith('TH'));

        const isPqRow =
          isScopePhuQuoc &&
          (cty.includes('PHÚ QUỐC') ||
            cty.includes('PHU QUOC') ||
            sh.startsWith('PQ'));

        if (!isRgRow && !isPqRow) return false;

        // Quy tắc bắt buộc cho 2 công ty (CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ & CÔNG TY CỔ PHẦN NAM THẮNG PHÚ QUỐC):
        // Nếu có bất kỳ row nào có 44. LOẠI HÌNH CHECKER là CHECKER mà chưa khai báo mục 34. ĐỘI XE thì không thể chốt doanh thu
        const loaiHinhChecker = (r.loaiHinhChecker || '').trim().toUpperCase();
        if (loaiHinhChecker !== 'CHECKER') return false;

        const baiXe = (r.baiXe || '').trim();
        return !baiXe;
      });

      if (unassignedRows.length > 0) {
        const sampleList = unassignedRows.slice(0, 15).map((r: any) => {
          const nv = r.hoTenMaNhanVien && r.hoTenMaNhanVien !== '—' ? r.hoTenMaNhanVien : (r.laiXeDisplay || 'Chưa rõ tài xế');
          return `• ${r.soHieu} (${r.bienSo}): ${nv}`;
        });
        const more = unassignedRows.length - sampleList.length;
        const moreMsg = more > 0 ? `\n... và còn ${more} dòng khác.` : '';
        const companyLabel =
          targetCompanyCode === 'PQ'
            ? 'CÔNG TY CỔ PHẦN NAM THẮNG PHÚ QUỐC'
            : targetCompanyCode === 'RG'
            ? 'CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ'
            : 'CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ / PHÚ QUỐC';

        return NextResponse.json(
          {
            success: false,
            error: `Không thể chốt doanh thu: Tại ${companyLabel} có ${unassignedRows.length} dòng có LOẠI HÌNH CHECKER là CHECKER chưa được khai báo Mục 34 (ĐỘI XE):\n${sampleList.join('\n')}${moreMsg}\n\nVui lòng khai báo ĐỘI XE ngay trong phần Tổng Hợp Doanh Thu trước khi chốt doanh thu!`,
            unassignedCount: unassignedRows.length,
            unassignedDrivers: unassignedRows.map((r: any) => ({
              id: r.id,
              ngayChecker: r.ngayChecker,
              soHieu: r.soHieu,
              bienSo: r.bienSo,
              tenCongTy: r.tenCongTy,
              nhanVien: r.hoTenMaNhanVien || r.laiXeDisplay,
              hoTenMaNhanVien: r.hoTenMaNhanVien || r.laiXeDisplay,
              maTaiXe: r.maTaiXe,
              hoTenTaiXe: r.hoTenTaiXe,
              baiXe: r.baiXe,
              loaiHinhChecker: r.loaiHinhChecker,
            })),
          },
          { status: 400 }
        );
      }
    }

    const hasNewCuocKhach = scopedCuocKhachList.length > 0;
    let lanChotMoi = 1;
    let tongCuoc = hasNewCuocKhach ? scopedCuocKhachList.length : 0;
    let tongThucThu = 0;
    let tongThanhTien = 0;
    let tongKmCoKhach = 0;
    let tongKmVanDoanh = 0;
    let tongThoiGianCho = 0;
    let chotId: number | undefined;

    if (!hasNewCuocKhach && earlyStatsPromise) {
      const earlyRow = (await earlyStatsPromise).recordset?.[0] || {};
      lanChotMoi = (earlyRow.maxLanChot || 0) + 1;
      tongCuoc = earlyRow.tongCuoc || 0;
      tongThucThu = earlyRow.tongThucThu || 0;
      tongThanhTien = earlyRow.tongThanhTien || 0;
      tongKmCoKhach = earlyRow.tongKmCoKhach || 0;
      tongKmVanDoanh = earlyRow.tongKmVanDoanh || 0;
      tongThoiGianCho = earlyRow.tongThoiGianCho || 0;

      // Gộp UPDATE isLatest=0 + INSERT lichSuChotDoanhThu + promote/snapshot soLieuCuocKhachChot vào 1 roundtrip duy nhất
      const nextDateStrNoCk = new Date(new Date(ngay).getTime() + 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      const ckCompanyCond = companyDhFilter.replace(/\bbienSo\b/g, 'bienKiemSoat');
      const dhCompanyCond = targetCongTyId
        ? buildSqlStrictCompanyFilterForDh('dh', targetCongTyId, 'authCongTyId')
        : companyDhFilter
            .replace(/(?<![\.\w])soHieu\b/g, 'dh.soHieu')
            .replace(/(?<![\.\w])bienSo\b/g, 'dh.bienSo');

      const fastHistoryReq = pool.request();
      fastHistoryReq.input('ngayChot', sql.Date, ngay);
      fastHistoryReq.input('ngayDoiSoatStr', sql.VarChar(20), ngay);
      fastHistoryReq.input('startWindow', sql.DateTime, new Date(`${ngay} 05:00:00`));
      fastHistoryReq.input('endWindow', sql.DateTime, new Date(`${nextDateStrNoCk} 05:00:00`));
      fastHistoryReq.input('lanChot', sql.Int, lanChotMoi);
      fastHistoryReq.input('nguoiChot', sql.NVarChar, nguoiChot);
      fastHistoryReq.input('authCongTyId', sql.Int, targetCongTyId ?? null);
      fastHistoryReq.input('tongCuoc', sql.Int, tongCuoc);
      fastHistoryReq.input('tongThucThu', sql.Decimal(18, 2), tongThucThu);
      fastHistoryReq.input('tongThanhTien', sql.Decimal(18, 2), tongThanhTien);
      fastHistoryReq.input('tongKmCoKhach', sql.Decimal(10, 2), tongKmCoKhach);
      fastHistoryReq.input('tongKmVanDoanh', sql.Decimal(10, 2), tongKmVanDoanh);
      fastHistoryReq.input('tongThoiGianCho', sql.Decimal(10, 2), tongThoiGianCho);
      fastHistoryReq.input('ghiChu', sql.NVarChar, ghiChu || `Chốt doanh thu lần #${lanChotMoi}`);

      const fastRes = await fastHistoryReq.query(`
        SET NOCOUNT ON;
        UPDATE [checker-namthang].[dbo].[lichSuChotDoanhThu]
        SET isLatest = 0
        WHERE ngayChot = @ngayChot ${authWhereChot};

        DECLARE @insertedIds TABLE (id INT);
        INSERT INTO [checker-namthang].[dbo].[lichSuChotDoanhThu] (
          ngayChot, lanChot, thoiGianChot, nguoiChot, tongCuoc, tongThucThu,
          tongThanhTien, tongKmCoKhach, tongKmVanDoanh, tongThoiGianCho, isLatest, ghiChu${hasCongTyIdCol ? ', congTyId' : ''}
        )
        OUTPUT INSERTED.id INTO @insertedIds(id)
        VALUES (
          @ngayChot, @lanChot, GETDATE(), @nguoiChot, @tongCuoc, @tongThucThu,
          @tongThanhTien, @tongKmCoKhach, @tongKmVanDoanh, @tongThoiGianCho, 1, @ghiChu${hasCongTyIdCol ? ', @authCongTyId' : ''}
        );

        DECLARE @newChotId INT = (SELECT TOP 1 id FROM @insertedIds);
        DECLARE @promCnt INT = 0;

        UPDATE [checker-namthang].[dbo].[soLieuCuocKhachChot]
        SET chotId = @newChotId, lanChot = @lanChot, isLatest = 1
        WHERE ngayDoiSoat = @ngayChot
          AND isLatest = 1
          AND (${ckCompanyCond});
        SET @promCnt = @@ROWCOUNT;

        IF NOT EXISTS (
          SELECT 1 FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] WITH (NOLOCK)
          WHERE ngayDoiSoat = @ngayChot AND isLatest = 1 AND (${ckCompanyCond})
        )
        BEGIN
          INSERT INTO [checker-namthang].[dbo].[soLieuCuocKhachChot] (
            chotId, ngayDoiSoat, lanChot, soHieu, bienKiemSoat, batDau, ketThuc,
            thoiGianCho, thucThu, laiXe, kmCoKhach, kmRong, tongKm,
            phiCho, thanhTien, hinhThucThanhToan, diemDau, diemCuoi, isLatest
          )
          SELECT
            @newChotId,
            @ngayChot,
            @lanChot,
            ISNULL(dh.soHieu, ''),
            ISNULL(dh.bienSo, ''),
            COALESCE(dh.ckBatDau, dh.batDau),
            COALESCE(dh.ckKetThuc, dh.ketThuc),
            ISNULL(dh.thoiGianCho, 0),
            COALESCE(NULLIF(dh.thucThu, 0), dh.thanhTien, 0),
            ISNULL(dh.hoTenTaiXe, ''),
            ISNULL(dh.kmCoKhach, 0),
            ISNULL(dh.kmRong, 0),
            ISNULL(dh.tongKm, 0),
            0,
            ISNULL(dh.thanhTien, 0),
            ISNULL(dh.loaiCuoc, N'Đi theo đồng hồ'),
            ISNULL(dh.diemDau, ''),
            ISNULL(dh.diemCuoi, ''),
            1
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
          WHERE (
            dh.caDoiSoat = @ngayDoiSoatStr
            OR (dh.caDoiSoat IS NULL AND ISNULL(dh.isQua5h, 0) = 0 AND dh.batDau >= @startWindow AND dh.batDau < @endWindow)
          )
          AND NOT (ISNULL(dh.isQua5h, 0) = 1 AND dh.ngayGoc = @ngayDoiSoatStr AND dh.caDoiSoat <> @ngayDoiSoatStr)
          AND (${dhCompanyCond});
        END

        SELECT @newChotId AS chotId, @promCnt AS promCnt;
      `);

      chotId = fastRes.recordset?.[0]?.chotId;
      const promotedUnclosedCount = Number(fastRes.recordset?.[0]?.promCnt || 0);
      if (promotedUnclosedCount > 0) {
        await capNhatTruyThuHopDongDaGhep(pool, ngay, targetCompanyCode === 'ALL' ? null : userCongTyId, true);
      }
    } else {
      // Nhánh có cuocKhachList mới được truyền lên (đã lọc chặt theo công ty user)
      const checkLanReq = pool.request();
      checkLanReq.input('ngayChot', sql.Date, ngay);
      checkLanReq.input('nguoiChot', sql.NVarChar, nguoiChot);
      checkLanReq.input('authCongTyId', sql.Int, targetCongTyId ?? null);

      const checkLanChot = await checkLanReq.query(`
          SELECT ISNULL(MAX(lanChot), 0) AS maxLanChot 
          FROM [checker-namthang].[dbo].[lichSuChotDoanhThu]
          WHERE ngayChot = @ngayChot ${authWhereChot}
        `);
      lanChotMoi = (checkLanChot.recordset[0]?.maxLanChot || 0) + 1;

      const updateLatestReq = pool.request();
      updateLatestReq.input('ngayChot', sql.Date, ngay);
      updateLatestReq.input('nguoiChot', sql.NVarChar, nguoiChot);
      updateLatestReq.input('authCongTyId', sql.Int, targetCongTyId ?? null);

      const ckCondUnaliased = companyDhFilter.replace(/\bbienSo\b/g, 'bienKiemSoat');
      const ckCondAliasS = companyDhFilter
        .replace(/(?<![\.\w])soHieu\b/g, 's.soHieu')
        .replace(/(?<![\.\w])bienSo\b/g, 's.bienKiemSoat');

      const toLocalSqlDateTime = (d: Date) => {
        const pad = (n: number) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
      };
      const chotDotIsDecimal = detectBatchCurrencyDotIsDecimal(scopedCuocKhachList, ngay);
      const jsonPayload = JSON.stringify(scopedCuocKhachList.map((item: any, idx: number) => {
        const soHieu = String(item.soHieu || item['Số hiệu'] || item.soTai || item['Số tài'] || '').trim();
        const bienKiemSoat = String(item.bienKiemSoat || item.bienSo || item['Biển số'] || item['Biển kiểm soát'] || item['BKS'] || '').trim();
        const batDau = parseVNDateTime(item.batDau || item['Bắt đầu'] || item.thoiGianBatDau) || new Date();
        const ketThuc = parseVNDateTime(item.ketThuc || item['Kết thúc'] || item.thoiGianKetThuc);
        const thoiGianCho = parseVNMinute(item.thoiGianCho ?? item['Thời gian chờ (p)'] ?? item['Thời gian chờ']);
        const thucThu = parseSmartVNCurrency(item.thucThu ?? item['Thực thu'], chotDotIsDecimal);
        const laiXe = String(item.laiXe || item['Lái xe'] || item.hoTenTaiXe || '').trim().toUpperCase();
        const kmCoKhach = roundKm2(parseVNKM(item.kmCoKhach ?? item['KM có khách']));
        const kmRong = roundKm2(parseVNKM(item.kmRong ?? item['KM rỗng']));
        const tongKm = roundKm2(parseVNKM(item.tongKm ?? item['Tổng KM']));
        const phiCho = parseSmartVNCurrency(item.phiCho ?? item['Phí chờ'], chotDotIsDecimal);
        const thanhTien = parseSmartVNCurrency(item.thanhTien ?? item['Thành tiền'], chotDotIsDecimal);
        const hinhThucThanhToan = String(item.hinhThucThanhToan || item['Hình thức thanh toán'] || 'Đi theo đồng hồ').trim();
        const diemDau = String(item.diemDau || item['Điểm đầu'] || '').trim();
        const diemCuoi = String(item.diemCuoi || item['Điểm cuối'] || '').trim();

        return {
          ckIdx: idx + 1,
          sh: soHieu,
          bks: bienKiemSoat,
          bd: toLocalSqlDateTime(batDau),
          kt: ketThuc ? toLocalSqlDateTime(ketThuc) : null,
          tgc: thoiGianCho,
          tt: thucThu,
          lx: laiXe,
          kmck: kmCoKhach,
          kmr: kmRong,
          tkm: tongKm,
          pc: phiCho,
          tien: thanhTien,
          httt: hinhThucThanhToan,
          dd: diemDau,
          dc: diemCuoi
        };
      }));

      // Gộp (Upsert) cuốc mới vào danh sách isLatest = 1 hiện có của đơn vị (bảo toàn 100% các cuốc cũ đã import trước đó)
      const bReq = pool.request();
      bReq.input('ngayChot', sql.Date, ngay);
      bReq.input('lanChot', sql.Int, lanChotMoi);
      bReq.input('nguoiChot', sql.NVarChar, nguoiChot);
      bReq.input('authCongTyId', sql.Int, targetCongTyId ?? null);
      bReq.input('ghiChu', sql.NVarChar, ghiChu || `Chốt doanh thu lần #${lanChotMoi}`);
      bReq.input('jsonPayload', sql.NVarChar(sql.MAX), jsonPayload);

      const mergeChotRes = await bReq.query(`
        SET NOCOUNT ON;
        DROP TABLE IF EXISTS #IncomingChotCkRaw;
        DROP TABLE IF EXISTS #IncomingChotCk;
        DROP TABLE IF EXISTS #MatchedChotCk;

        SELECT
          j.ckIdx,
          LTRIM(RTRIM(ISNULL(j.sh, N''))) AS soHieu,
          UPPER(REPLACE(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(j.sh, N''))), '-', ''), '.', ''), ' ', ''), 'CM', '')) AS cleanSoHieu,
          LTRIM(RTRIM(ISNULL(j.bks, N''))) AS bienKiemSoat,
          UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(j.bks, N''))), '-', ''), '.', ''), ' ', '')) AS cleanBks,
          j.bd AS batDau,
          j.kt AS ketThuc,
          j.tgc AS thoiGianCho,
          j.tt AS thucThu,
          j.lx AS laiXe,
          j.kmck AS kmCoKhach,
          j.kmr AS kmRong,
          j.tkm AS tongKm,
          j.pc AS phiCho,
          j.tien AS thanhTien,
          j.httt AS hinhThucThanhToan,
          j.dd AS diemDau,
          j.dc AS diemCuoi
        INTO #IncomingChotCkRaw
        FROM OPENJSON(@jsonPayload)
        WITH (
          ckIdx INT,
          sh NVARCHAR(50),
          bks NVARCHAR(50),
          bd DATETIME,
          kt DATETIME,
          tgc DECIMAL(10, 2),
          tt DECIMAL(18, 2),
          lx NVARCHAR(255),
          kmck DECIMAL(10, 2),
          kmr DECIMAL(10, 2),
          tkm DECIMAL(10, 2),
          pc DECIMAL(18, 2),
          tien DECIMAL(18, 2),
          httt NVARCHAR(100),
          dd NVARCHAR(500),
          dc NVARCHAR(500)
        ) j
        WHERE LTRIM(RTRIM(ISNULL(j.sh, N''))) <> N'' OR LTRIM(RTRIM(ISNULL(j.bks, N''))) <> N'';

        ;WITH DedupChot AS (
          SELECT
            *,
            ROW_NUMBER() OVER (
              PARTITION BY
                CASE WHEN cleanSoHieu <> '' THEN 'SH:' + cleanSoHieu ELSE 'BKS:' + cleanBks END,
                batDau
              ORDER BY ckIdx DESC
            ) AS rn
          FROM #IncomingChotCkRaw
        )
        SELECT * INTO #IncomingChotCk FROM DedupChot WHERE rn = 1;

        ;WITH MatchChotCand AS (
          SELECT
            c.ckIdx,
            s.id AS existingId,
            ROW_NUMBER() OVER (
              PARTITION BY c.ckIdx
              ORDER BY ABS(DATEDIFF(SECOND, s.batDau, c.batDau)) ASC, s.id DESC
            ) AS rn_c,
            ROW_NUMBER() OVER (
              PARTITION BY s.id
              ORDER BY ABS(DATEDIFF(SECOND, s.batDau, c.batDau)) ASC, c.ckIdx DESC
            ) AS rn_s
          FROM #IncomingChotCk c
          INNER JOIN [checker-namthang].[dbo].[soLieuCuocKhachChot] s WITH (NOLOCK)
            ON s.isLatest = 1
           AND s.ngayDoiSoat = @ngayChot
           AND (
             (c.cleanSoHieu <> '' AND REPLACE(REPLACE(REPLACE(REPLACE(s.cleanSoHieu, '-', ''), '.', ''), ' ', ''), 'CM', '') = c.cleanSoHieu)
             OR (c.cleanSoHieu = '' AND c.cleanBks <> '' AND s.cleanBks = c.cleanBks)
           )
           AND (
             s.batDau = c.batDau
             OR (
               ABS(DATEDIFF(SECOND, s.batDau, c.batDau)) <= 59
               AND ABS(ISNULL(s.kmCoKhach, 0) - ISNULL(c.kmCoKhach, 0)) <= 0.25
             )
           )
        )
        SELECT ckIdx, existingId INTO #MatchedChotCk FROM MatchChotCand WHERE rn_c = 1 AND rn_s = 1;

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
        INNER JOIN #MatchedChotCk m ON s.id = m.existingId
        INNER JOIN #IncomingChotCk c ON c.ckIdx = m.ckIdx;

        INSERT INTO [checker-namthang].[dbo].[soLieuCuocKhachChot] (
          chotId, ngayDoiSoat, lanChot, soHieu, bienKiemSoat, batDau, ketThuc,
          thoiGianCho, thucThu, laiXe, kmCoKhach, kmRong, tongKm, phiCho,
          thanhTien, hinhThucThanhToan, diemDau, diemCuoi, isLatest
        )
        SELECT
          0, @ngayChot, @lanChot, c.soHieu, c.bienKiemSoat, c.batDau, c.ketThuc,
          c.thoiGianCho, c.thucThu, c.laiXe, c.kmCoKhach, c.kmRong, c.tongKm, c.phiCho,
          c.thanhTien, c.hinhThucThanhToan, c.diemDau, c.diemCuoi, 1
        FROM #IncomingChotCk c
        WHERE NOT EXISTS (SELECT 1 FROM #MatchedChotCk m WHERE m.ckIdx = c.ckIdx);

        -- Tính tổng trên toàn bộ danh sách cuốc khách cộng dồn của đơn vị
        DECLARE @sumCuoc INT = 0,
                @sumThucThu DECIMAL(18, 2) = 0,
                @sumThanhTien DECIMAL(18, 2) = 0,
                @sumKmCk DECIMAL(10, 2) = 0,
                @sumKmVd DECIMAL(10, 2) = 0,
                @sumTgCho DECIMAL(10, 2) = 0;

        SELECT
          @sumCuoc = COUNT(1),
          @sumThucThu = ISNULL(SUM(ISNULL(s.thucThu, 0)), 0),
          @sumThanhTien = ISNULL(SUM(ISNULL(s.thanhTien, 0)), 0),
          @sumKmCk = ISNULL(SUM(ISNULL(s.kmCoKhach, 0)), 0),
          @sumKmVd = ISNULL(SUM(ISNULL(s.tongKm, 0)), 0),
          @sumTgCho = ISNULL(SUM(ISNULL(s.thoiGianCho, 0)), 0)
        FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] s WITH (NOLOCK)
        WHERE s.ngayDoiSoat = @ngayChot
          AND s.isLatest = 1
          AND (${ckCondAliasS});

        UPDATE [checker-namthang].[dbo].[lichSuChotDoanhThu]
        SET isLatest = 0
        WHERE ngayChot = @ngayChot ${authWhereChot};

        DECLARE @newHistIds TABLE (id INT);
        INSERT INTO [checker-namthang].[dbo].[lichSuChotDoanhThu] (
          ngayChot, lanChot, thoiGianChot, nguoiChot, tongCuoc, tongThucThu,
          tongThanhTien, tongKmCoKhach, tongKmVanDoanh, tongThoiGianCho, isLatest, ghiChu${hasCongTyIdCol ? ', congTyId' : ''}
        )
        OUTPUT INSERTED.id INTO @newHistIds(id)
        VALUES (
          @ngayChot, @lanChot, GETDATE(), @nguoiChot, @sumCuoc, @sumThucThu,
          @sumThanhTien, @sumKmCk, @sumKmVd, @sumTgCho, 1, @ghiChu${hasCongTyIdCol ? ', @authCongTyId' : ''}
        );

        DECLARE @createdChotId INT = (SELECT TOP 1 id FROM @newHistIds);

        UPDATE s
        SET s.chotId = @createdChotId,
            s.lanChot = @lanChot,
            s.isLatest = 1
        FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] s
        WHERE s.ngayDoiSoat = @ngayChot
          AND s.isLatest = 1
          AND (${ckCondAliasS});

        SELECT
          @createdChotId AS chotId,
          @sumCuoc AS tongCuoc,
          @sumThucThu AS tongThucThu,
          @sumThanhTien AS tongThanhTien,
          @sumKmCk AS tongKmCoKhach,
          @sumKmVd AS tongKmVanDoanh,
          @sumTgCho AS tongThoiGianCho;

        DROP TABLE IF EXISTS #IncomingChotCkRaw;
        DROP TABLE IF EXISTS #IncomingChotCk;
        DROP TABLE IF EXISTS #MatchedChotCk;
      `);

      const mergedRowSummary = mergeChotRes.recordset?.[0] || {};
      chotId = mergedRowSummary.chotId;
      tongCuoc = Number(mergedRowSummary.tongCuoc || scopedCuocKhachList.length);
      tongThucThu = Number(mergedRowSummary.tongThucThu || 0);
      tongThanhTien = Number(mergedRowSummary.tongThanhTien || 0);
      tongKmCoKhach = Number(mergedRowSummary.tongKmCoKhach || 0);
      tongKmVanDoanh = Number(mergedRowSummary.tongKmVanDoanh || 0);
      tongThoiGianCho = Number(mergedRowSummary.tongThoiGianCho || 0);

      const nextDateStr = new Date(new Date(ngay).getTime() + 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      const updateAllDhReq = pool.request();
      updateAllDhReq.input('chotId', sql.Int, chotId);
      updateAllDhReq.input('ngayDoiSoat', sql.VarChar(20), ngay);
      updateAllDhReq.input('startWindow', sql.DateTime, new Date(`${ngay} 05:00:00`));
      updateAllDhReq.input('endWindow', sql.DateTime, new Date(`${nextDateStr} 05:00:00`));
      updateAllDhReq.input('nguoiTao', sql.NVarChar, auth?.user?.tenDangNhap || nguoiChot);

      await updateAllDhReq.query(`
        SET NOCOUNT ON;

        SELECT 
          ck.id,
          ck.soHieu,
          ISNULL(REPLACE(ck.soHieu, 'CM', ''), '') AS cleanSoHieu,
          ck.bienKiemSoat,
          ISNULL(REPLACE(REPLACE(REPLACE(ck.bienKiemSoat, '-', ''), '.', ''), ' ', ''), '') AS cleanBks,
          ck.batDau, ck.ketThuc, ck.thoiGianCho, ck.thucThu, ck.thanhTien, ck.kmCoKhach, ck.kmRong, ck.tongKm,
          ck.diemDau, ck.diemCuoi, ck.lanChot
        INTO #TmpCk
        FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] ck
        WHERE ck.chotId = @chotId;

        CREATE NONCLUSTERED INDEX IX_TmpCk_cleanSoHieu ON #TmpCk(cleanSoHieu, batDau);
        CREATE NONCLUSTERED INDEX IX_TmpCk_cleanBks ON #TmpCk(cleanBks, batDau);

        SELECT 
          dh.id,
          dh.soHieu,
          ISNULL(REPLACE(dh.soHieu, 'CM', ''), '') AS cleanSoHieu,
          dh.bienSo,
          ISNULL(REPLACE(REPLACE(REPLACE(dh.bienSo, '-', ''), '.', ''), ' ', ''), '') AS cleanBks,
          dh.batDau, dh.ketThuc, dh.thanhTien, dh.kmCoKhach
        INTO #TmpDh
        FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh
        WHERE (
          dh.caDoiSoat = @ngayDoiSoat 
          OR (dh.batDau >= @startWindow AND dh.batDau < @endWindow)
        )
        AND (${companyDhFilter.replace(/\bsoHieu\b/g, 'dh.soHieu').replace(/\bbienSo\b/g, 'dh.bienSo')});

        CREATE NONCLUSTERED INDEX IX_TmpDh_cleanSoHieu ON #TmpDh(cleanSoHieu, batDau);
        CREATE NONCLUSTERED INDEX IX_TmpDh_cleanBks ON #TmpDh(cleanBks, batDau);

        IF @ngayDoiSoat IS NOT NULL AND @ngayDoiSoat >= '${CK_STRICT_SECOND_MATCH_FROM_CA}'
        BEGIN
          ${buildStrict1To1CkDhMatchSql({
            dhTable: '#TmpDh',
            ckTable: '#TmpCk',
            dhSoHieuCol: 'cleanSoHieu',
            dhBksCol: 'cleanBks',
            ckSoHieuCol: 'cleanSoHieu',
            ckBksCol: 'cleanBks',
            ckKeyCol: 'id',
            includeLanChot: true,
            caSqlExpr: '@ngayDoiSoat',
            outputTempTable: '#StrictChotMatched',
          })}

          UPDATE realDh
          SET realDh.thoiGianCho = m.newThoiGianCho,
              realDh.thucThu = m.newThucThu,
              realDh.ckBatDau = m.newCkBatDau,
              realDh.ckKetThuc = m.newCkKetThuc,
              realDh.lanChot = m.newLanChot,
              realDh.thoiGianChot = GETDATE()
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] realDh
          INNER JOIN #StrictChotMatched m ON m.dhId = realDh.id;

          DROP TABLE IF EXISTS #StrictChotMatched;
        END
        ELSE
        BEGIN
          ;WITH CandidatePairs AS (
            SELECT dh.id AS dhId, ck.id AS ckId
            FROM #TmpDh dh
            INNER JOIN #TmpCk ck
              ON dh.cleanSoHieu <> '' AND dh.cleanSoHieu = ck.cleanSoHieu
             AND ck.batDau >= DATEADD(HOUR, -3, dh.batDau) AND ck.batDau <= DATEADD(HOUR, 3, dh.batDau)
            UNION
            SELECT dh.id AS dhId, ck.id AS ckId
            FROM #TmpDh dh
            INNER JOIN #TmpCk ck
              ON dh.cleanBks <> '' AND dh.cleanBks = ck.cleanBks
             AND ck.batDau >= DATEADD(HOUR, -3, dh.batDau) AND ck.batDau <= DATEADD(HOUR, 3, dh.batDau)
          ),
          Matched AS (
            SELECT 
              dh.id AS dhId,
              ck.thoiGianCho AS newThoiGianCho,
              ck.thucThu AS newThucThu,
              ck.batDau AS newCkBatDau,
              ck.ketThuc AS newCkKetThuc,
              ck.lanChot AS newLanChot,
              ROW_NUMBER() OVER (
                PARTITION BY dh.id 
                ORDER BY 
                  CASE WHEN ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)) <= 5 THEN 0 ELSE 1 END ASC,
                  ISNULL(ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)), 999999) ASC,
                  ABS(DATEDIFF(MINUTE, dh.batDau, ck.batDau)) ASC
              ) AS rn_dh,
              ROW_NUMBER() OVER (
                PARTITION BY ck.id 
                ORDER BY 
                  CASE WHEN ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)) <= 5 THEN 0 ELSE 1 END ASC,
                  ISNULL(ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)), 999999) ASC,
                  ABS(DATEDIFF(MINUTE, dh.batDau, ck.batDau)) ASC
              ) AS rn_ck
            FROM CandidatePairs cp
            INNER JOIN #TmpDh dh ON dh.id = cp.dhId
            INNER JOIN #TmpCk ck ON ck.id = cp.ckId
            WHERE (
              ABS(DATEDIFF(MINUTE, dh.batDau, ck.batDau)) <= 45
              OR ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)) <= 30
              OR (
                ABS(DATEDIFF(MINUTE, dh.ketThuc, ck.ketThuc)) <= 90
                AND (ABS(ISNULL(dh.thanhTien, 0) - ck.thanhTien) <= 1000 OR ABS(ISNULL(dh.kmCoKhach, 0) - ck.kmCoKhach) <= 0.5)
              )
            )
          )
          UPDATE realDh
          SET realDh.thoiGianCho = m.newThoiGianCho,
              realDh.thucThu = m.newThucThu,
              realDh.ckBatDau = m.newCkBatDau,
              realDh.ckKetThuc = m.newCkKetThuc,
              realDh.lanChot = m.newLanChot,
              realDh.thoiGianChot = GETDATE()
          FROM [checker-namthang].[dbo].[duLieuCuocDongHo] realDh
          INNER JOIN Matched m ON m.dhId = realDh.id
          WHERE m.rn_dh = 1 AND m.rn_ck = 1;
        END

        IF NOT EXISTS (SELECT 1 FROM #TmpDh)
        BEGIN
          INSERT INTO [checker-namthang].[dbo].[duLieuCuocDongHo] (
            soHieu, bienSo, batDau, ketThuc, kmCoKhach, kmRong, tongKm,
            thanhTien, thoiGianCho, thucThu, diemDau, diemCuoi, lanChot, thoiGianChot, nguoiTao,
            ckBatDau, ckKetThuc, caDoiSoat
          )
          SELECT 
            c.soHieu, c.bienKiemSoat, c.batDau, c.ketThuc, c.kmCoKhach, c.kmRong, c.tongKm,
            ISNULL(c.thanhTien, c.thucThu), c.thoiGianCho, c.thucThu, c.diemDau, c.diemCuoi, c.lanChot, GETDATE(), @nguoiTao,
            c.batDau, c.ketThuc, @ngayDoiSoat
          FROM #TmpCk c;
        END

        DROP TABLE #TmpCk;
        DROP TABLE #TmpDh;
      `);

      await capNhatTruyThuHopDongDaGhep(pool, ngay, targetCompanyCode === 'ALL' ? null : userCongTyId);
    }

    // 9 & 10. Đồng bộ song song vào 6 bảng data-checker VÀ Thẻ Trả Sau Hợp Lệ sang Công Nợ Trả Sau
    let dataCheckerSync: any = null;
    let congNoTraSauSync: { syncedCount: number; insertedCount: number; updatedCount: number } | null = null;
    await Promise.all([
      (async () => {
        try {
          const [resolvedTongHop, resolvedPrefetch] = await Promise.all([
            !precalculatedTongHopRows || hasNewCuocKhach
              ? (!hasNewCuocKhach && earlyTongHopPromise)
                ? earlyTongHopPromise
                : getTongHopDoanhThuRows(pool, {
                    ngay,
                    allowedKhuVucs: targetBaiXes,
                    congTyId: userCongTyId,
                    username: auth?.user?.tenDangNhap,
                  })
              : Promise.resolve(precalculatedTongHopRows),
            !hasNewCuocKhach && earlyPrefetchPromise ? earlyPrefetchPromise : Promise.resolve(null),
          ]);
          precalculatedTongHopRows = resolvedTongHop;

          dataCheckerSync = await dongBoChotDoanhThuSangDataChecker(
            pool,
            ngay,
            nguoiChot,
            targetBaiXes,
            precalculatedTongHopRows,
            resolvedPrefetch
          );
          if (dataCheckerSync && !dataCheckerSync.success) {
            await new Promise((r) => setTimeout(r, 200));
            dataCheckerSync = await dongBoChotDoanhThuSangDataChecker(
              pool,
              ngay,
              nguoiChot,
              targetBaiXes,
              precalculatedTongHopRows
            );
          }
        } catch (dcErr: any) {
          console.error('Lỗi khi đồng bộ sang data-checker:', dcErr);
          dataCheckerSync = { success: false, error: dcErr?.message || String(dcErr) };
        }
      })(),
      (async () => {
        try {
          congNoTraSauSync = await dongBoTheTraSauHopLeSangCongNo(
            pool,
            ngay,
            nguoiChot,
            targetCompanyCode,
            userCongTyId
          );
        } catch (cnErr) {
          console.error('Lỗi khi đồng bộ thẻ trả sau hợp lệ sang module Công nợ trả sau:', cnErr);
        }
      })(),
    ]);

    invalidateCheckerCache(ngay);
    invalidateShiftWorksCache(ngay);
    autoPruneOlderThan5Days(pool, true).catch((e) => console.warn('Auto prune 5-day staging warning:', e));

    if (dataCheckerSync && !dataCheckerSync.success) {
      return NextResponse.json(
        {
          success: false,
          error: `Lỗi khi ghi dữ liệu chốt doanh thu vào data-checker: ${dataCheckerSync.error || 'Không xác định'}`,
        },
        { status: 500 }
      );
    }

    const dcCounts = dataCheckerSync?.counts;
    const baiXeText = targetBaiXes && targetBaiXes.length > 0 ? ` (Bãi xe: ${targetBaiXes.join(', ')})` : '';
    const dcSummary = dcCounts
      ? ` Đồng thời nạp vào 6 bảng data-checker${baiXeText}: ${dcCounts.tongHopCuocXeDongHo} cuốc ĐH, ${dcCounts.xanhSM} Xanh SM, ${dcCounts.hopDong} HĐ, ${dcCounts.appKhachHang} App KH, ${dcCounts.appVNPAY} VNPAY, ${dcCounts.duLieuDoanhThu || 0} dòng Tổng Hợp Doanh Thu (52 cột).`
      : '';
    const congNoSummary =
      congNoTraSauSync && congNoTraSauSync.syncedCount > 0
        ? ` Đã tự động chuyển ${congNoTraSauSync.syncedCount} thẻ trả sau hợp lệ sang Sổ Công Nợ Trả Sau.`
        : '';

    return NextResponse.json({
      success: true,
      message: `Đã chốt doanh thu thành công lần #${lanChotMoi} cho ngày ${ngay}!${dcSummary}${congNoSummary}`,
      data: {
        chotId,
        ngayChot: ngay,
        lanChot: lanChotMoi,
        nguoiChot,
        tongCuoc,
        tongThucThu,
        tongThanhTien,
        tongThoiGianCho,
        thoiGianChot: new Date().toISOString(),
        dataChecker: dataCheckerSync,
        congNoTraSauSync,
      },
    });
  } catch (error: any) {
    console.error('Error in /api/checker/chot-doanh-thu:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi chốt doanh thu lên SQL' },
      { status: 500 }
    );
  }
}

// GET: Lấy lịch sử, lần chốt gần nhất và số liệu xem trước chốt doanh thu THEO ĐÚNG CÔNG TY USER
export async function GET(request: NextRequest) {
  try {
    let auth = await getAuthenticatedUser(request);
    const { searchParams } = new URL(request.url);
    const ngay = searchParams.get('ngay'); // 'YYYY-MM-DD'
    const khuVucParam = searchParams.get('khuVuc') || '';
    const includePreview = searchParams.get('preview') === '1';
    const clientUserId = searchParams.get('userId') || request.headers.get('x-user-id');

    if (!ngay) {
      return NextResponse.json({ success: false, error: 'Thiếu tham số ngay' }, { status: 400 });
    }

    const pool = await getDbPool();
    const hasCongTyIdCol = await ensureLichSuChotCongTyIdColumn(pool);

    if (!auth && clientUserId) {
      const uid = parseInt(String(clientUserId), 10);
      if (Number.isFinite(uid) && uid > 0) {
        const uRes = await pool.request().input('uid', sql.Int, uid).query(`
          SELECT tk.*, c.tenCongTy, c.maCongTy
          FROM [checker-namthang].[dbo].[taiKhoan] tk WITH (NOLOCK)
          LEFT JOIN [checker-namthang].[dbo].[congTy] c WITH (NOLOCK) ON tk.congTyId = c.id
          WHERE tk.id = @uid AND tk.trangThai = 'ACTIVE'
        `);
        if (uRes.recordset.length > 0) {
          const u = uRes.recordset[0];
          auth = {
            user: u,
            isAdmin: u.vaiTro === 'ADMIN',
            isCompanyManager: u.vaiTro === 'QUAN_LY_CONG_TY',
            isYardStaff: u.vaiTro === 'NHAN_VIEN_BAI_XE',
            congTyId: u.congTyId,
            allowedKhuVucs: null,
            allowedBaiXeIds: null,
          };
        }
      }
    }

    const isAdmin = Boolean(auth?.isAdmin);
    let targetCongTyId: number | null = null;
    if (!isAdmin) {
      targetCongTyId = auth ? (auth.congTyId ?? resolveCompanyIdFromUser(auth.user)) : null;
    } else if (khuVucParam && khuVucParam !== 'ALL') {
      targetCongTyId = inferCongTyIdFromKhuVucText(khuVucParam);
    }

    // Nếu không phải ADMIN mà chưa có công ty -> trả trống để tránh lộ dữ liệu công ty khác
    if (!isAdmin && !targetCongTyId) {
      return NextResponse.json({
        success: true,
        hasChot: false,
        latest: null,
        history: [],
        companyName: '',
        preview: includePreview
          ? { companyId: null, companyName: '', tongCuoc: 0, tongThoiGianCho: 0, tongThucThu: 0, tongThanhTien: 0 }
          : undefined,
      });
    }

    const companyWhere = targetCongTyId
      ? ` AND ${buildSqlLichSuChotCompanyFilter('', targetCongTyId, 'authCongTyId', hasCongTyIdCol)}`
      : '';

    const latestReq = pool.request().input('ngayChot', sql.Date, ngay);
    const historyReq = pool.request().input('ngayChot', sql.Date, ngay);
    if (targetCongTyId) {
      latestReq.input('authCongTyId', sql.Int, targetCongTyId);
      historyReq.input('authCongTyId', sql.Int, targetCongTyId);
    }

    const previewPromise = includePreview
      ? (async () => {
          const nextDateStr = new Date(new Date(ngay).getTime() + 24 * 60 * 60 * 1000).toISOString().split('T')[0];
          const pReq = pool.request();
          pReq.input('ngayDoiSoat', sql.VarChar(20), ngay);
          pReq.input('startWindow', sql.DateTime, new Date(`${ngay} 05:00:00`));
          pReq.input('endWindow', sql.DateTime, new Date(`${nextDateStr} 05:00:00`));
          let dhCond = '1=1';
          if (targetCongTyId) {
            pReq.input('authCongTyId', sql.Int, targetCongTyId);
            dhCond = buildSqlStrictCompanyFilterForDh('', targetCongTyId, 'authCongTyId');
          }
          const pRes = await pReq.query(`
            SELECT
              COUNT(*) AS tongCuoc,
              ISNULL(SUM(COALESCE(thucThu, thanhTien, 0)), 0) AS tongThucThu,
              ISNULL(SUM(ISNULL(thanhTien, 0)), 0) AS tongThanhTien,
              ISNULL(SUM(ISNULL(thoiGianCho, 0)), 0) AS tongThoiGianCho
            FROM (
              SELECT thucThu, thanhTien, thoiGianCho
              FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK)
              WHERE caDoiSoat = @ngayDoiSoat
                AND NOT (ISNULL(isQua5h, 0) = 1 AND ngayGoc = @ngayDoiSoat AND caDoiSoat <> @ngayDoiSoat)
                AND (${dhCond})
              UNION ALL
              SELECT thucThu, thanhTien, thoiGianCho
              FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK)
              WHERE caDoiSoat IS NULL
                AND ISNULL(isQua5h, 0) = 0
                AND batDau >= @startWindow
                AND batDau < @endWindow
                AND (${dhCond})
            ) u
          `);
          const row = pRes.recordset?.[0] || {};
          return {
            companyId: targetCongTyId,
            companyName: getCompanyNameById(targetCongTyId, auth?.user?.tenCongTy) || (isAdmin ? 'Toàn bộ hệ thống' : ''),
            tongCuoc: Number(row.tongCuoc || 0),
            tongThoiGianCho: Number(row.tongThoiGianCho || 0),
            tongThucThu: Number(row.tongThucThu || 0),
            tongThanhTien: Number(row.tongThanhTien || 0),
          };
        })()
      : Promise.resolve(undefined);

    const [latestRes, historyRes, preview] = await Promise.all([
      latestReq.query(`
        SELECT TOP 1 *
        FROM [checker-namthang].[dbo].[lichSuChotDoanhThu] WITH (NOLOCK)
        WHERE ngayChot = @ngayChot AND isLatest = 1 ${companyWhere}
        ORDER BY lanChot DESC, id DESC
      `),
      historyReq.query(`
        SELECT *
        FROM [checker-namthang].[dbo].[lichSuChotDoanhThu] WITH (NOLOCK)
        WHERE ngayChot = @ngayChot ${companyWhere}
        ORDER BY lanChot DESC, id DESC
      `),
      previewPromise,
    ]);

    const latest = latestRes.recordset[0] || null;

    return NextResponse.json({
      success: true,
      hasChot: !!latest,
      latest,
      history: historyRes.recordset,
      companyName: getCompanyNameById(targetCongTyId, auth?.user?.tenCongTy) || (isAdmin ? 'Toàn bộ hệ thống' : ''),
      preview,
    });
  } catch (error: any) {
    console.error('Error getting chot doanh thu info:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi truy vấn thông tin chốt doanh thu' },
      { status: 500 }
    );
  }
}
