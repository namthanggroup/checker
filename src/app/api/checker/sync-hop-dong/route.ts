import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { dongBoTatCaCuocXeHopDong } from '@/lib/checkerHopDongCalc';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import { normalizeDriverCode } from '@/lib/driverCodeNormalizer';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

const INTERNAL_CRON_SECRET = process.env.CRON_SECRET || 'checker_namthang_daily_cron_2026';

function parseDateToVnParts(dStr: string): { date1: string; date2: string } {
  // dStr có dạng YYYY-MM-DD
  const parts = dStr.split(/[-/]/).map(Number);
  let y = parts[0], m = parts[1], day = parts[2];
  if (parts[2] > 1000) {
    day = parts[0]; m = parts[1]; y = parts[2];
  }

  const d1Obj = new Date(y, m - 1, day);
  const d2Obj = new Date(y, m - 1, day + 1);

  const pad = (n: number) => String(n).padStart(2, '0');
  const date1 = `${pad(d1Obj.getDate())}/${pad(d1Obj.getMonth() + 1)}/${d1Obj.getFullYear()}`;
  const date2 = `${pad(d2Obj.getDate())}/${pad(d2Obj.getMonth() + 1)}/${d2Obj.getFullYear()}`;

  return { date1, date2 };
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json().catch(() => ({}));
    const { ngay: ngayDoiSoatTarget, khuVuc: requestedKhuVuc, congTyId: clientCongTyId, userId: clientUserId } = body;

    const pool = await getDbPool();

    const isCronRequest =
      request.headers.get('x-cron-secret') === INTERNAL_CRON_SECRET ||
      body.cronSecret === INTERNAL_CRON_SECRET;

    let congTyId = isCronRequest ? null : (auth?.congTyId ?? null);
    let tenDangNhap = isCronRequest ? 'AutoSync_05h30' : (auth?.user?.tenDangNhap || 'HopDongSync');
    let isAdmin = isCronRequest ? true : (auth?.isAdmin ?? false);
    let tenCongTy = isCronRequest ? null : (auth?.user?.tenCongTy || null);
    let maCongTy = isCronRequest ? null : (auth?.user?.maCongTy || null);

    if (!isCronRequest && !auth && clientUserId) {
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
          error: 'Tài khoản của bạn chưa được phân quyền thuộc Công ty nào, không thể đồng bộ Hợp đồng / Tour!',
        },
        { status: 403 }
      );
    }

    const caDateStr = ngayDoiSoatTarget || '2026-10-06';
    const { date1, date2 } = parseDateToVnParts(caDateStr);

    console.log(`[SyncHopDong] Đồng bộ HĐ từ NhapHopDong cho ca ${caDateStr} (Từ ${date1} 05:00 đến ${date2} 05:00)`);

    // Xây dựng điều kiện lọc công ty
    let companyWhere = '1=1';
    const queryReq = pool.request();
    queryReq.input('d1', sql.VarChar(20), date1);
    queryReq.input('d2', sql.VarChar(20), date2);

    if (congTyId === 5 || maCongTy === 'BGCM') {
      // Cà Mau
      companyWhere = `(nhd.don_vi LIKE N'%Cà Mau%' OR nhd.so_tai LIKE 'CM%')`;
    } else if (congTyId === 4 || maCongTy === 'NTBL') {
      // Bạc Liêu (kèm Sóc Trăng, Hậu Giang)
      companyWhere = `(nhd.don_vi IN (N'Bạc Liêu', N'Sóc Trăng', N'Hậu Giang', N'Sóc Trăng (Hậu Giang)', N'Sóc Trăng (Cần Thơ)') OR nhd.so_tai LIKE 'BL%' OR nhd.so_tai LIKE 'ST%' OR nhd.so_tai LIKE 'HG%' OR nhd.so_tai LIKE 'PLFBL%' OR nhd.so_tai LIKE 'PLFST%')`;
    } else if (congTyId === 3 || maCongTy === 'NTVL') {
      // Vĩnh Long (kèm Cần Thơ)
      companyWhere = `(nhd.don_vi IN (N'Vĩnh Long', N'Cần Thơ') OR nhd.so_tai LIKE 'VL%' OR nhd.so_tai LIKE 'CT%')`;
    } else if (congTyId === 6 || maCongTy === 'NTPQ') {
      // Phú Quốc
      companyWhere = `(nhd.don_vi LIKE N'%Phú Quốc%' OR nhd.so_tai LIKE 'PQ%')`;
    } else if (congTyId === 2 || maCongTy === 'NTRG') {
      // Rạch Giá (không lấy Phú Quốc, không lấy An Giang)
      companyWhere = `(nhd.don_vi IN (N'Rạch Giá', N'Kiên Giang') OR nhd.so_tai LIKE 'RG%' OR nhd.so_tai LIKE 'TH%' OR nhd.so_tai LIKE 'KG%')`;
    } else if (congTyId === 1 || maCongTy === 'CN_NTRG') {
      // Chi nhánh An Giang
      companyWhere = `(nhd.don_vi = N'An Giang' OR nhd.so_tai LIKE 'AG%')`;
    } else if (tenCongTy) {
      const tcLower = tenCongTy.toLowerCase();
      if (tcLower.includes('cà mau') || tcLower.includes('bảo gia')) {
        companyWhere = `(nhd.don_vi LIKE N'%Cà Mau%' OR nhd.so_tai LIKE 'CM%')`;
      } else if (tcLower.includes('bạc liêu')) {
        companyWhere = `(nhd.don_vi IN (N'Bạc Liêu', N'Sóc Trăng', N'Hậu Giang', N'Sóc Trăng (Hậu Giang)', N'Sóc Trăng (Cần Thơ)') OR nhd.so_tai LIKE 'BL%' OR nhd.so_tai LIKE 'ST%' OR nhd.so_tai LIKE 'HG%' OR nhd.so_tai LIKE 'PLFBL%' OR nhd.so_tai LIKE 'PLFST%')`;
      } else if (tcLower.includes('vĩnh long') || tcLower.includes('cần thơ')) {
        companyWhere = `(nhd.don_vi IN (N'Vĩnh Long', N'Cần Thơ') OR nhd.so_tai LIKE 'VL%' OR nhd.so_tai LIKE 'CT%')`;
      } else if (tcLower.startsWith('cn_') || tcLower.startsWith('cn-') || tcLower.startsWith('chi nhánh') || tcLower.includes('an giang')) {
        companyWhere = `(nhd.don_vi = N'An Giang' OR nhd.so_tai LIKE 'AG%')`;
      } else if (tcLower.includes('phú quốc')) {
        companyWhere = `(nhd.don_vi LIKE N'%Phú Quốc%' OR nhd.so_tai LIKE 'PQ%')`;
      } else if (tcLower.includes('rạch giá')) {
        companyWhere = `(nhd.don_vi IN (N'Rạch Giá', N'Kiên Giang') OR nhd.so_tai LIKE 'RG%' OR nhd.so_tai LIKE 'TH%' OR nhd.so_tai LIKE 'KG%')`;
      }
    } else if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
      const kvLower = requestedKhuVuc.toLowerCase();
      if (kvLower.includes('cà mau')) {
        companyWhere = `(nhd.don_vi LIKE N'%Cà Mau%' OR nhd.so_tai LIKE 'CM%')`;
      } else if (kvLower.includes('bạc liêu') || kvLower.includes('sóc trăng') || kvLower.includes('hậu giang')) {
        companyWhere = `(nhd.don_vi IN (N'Bạc Liêu', N'Sóc Trăng', N'Hậu Giang', N'Sóc Trăng (Hậu Giang)', N'Sóc Trăng (Cần Thơ)') OR nhd.so_tai LIKE 'BL%' OR nhd.so_tai LIKE 'ST%' OR nhd.so_tai LIKE 'HG%' OR nhd.so_tai LIKE 'PLFBL%' OR nhd.so_tai LIKE 'PLFST%')`;
      } else if (kvLower.includes('vĩnh long') || kvLower.includes('cần thơ')) {
        companyWhere = `(nhd.don_vi IN (N'Vĩnh Long', N'Cần Thơ') OR nhd.so_tai LIKE 'VL%' OR nhd.so_tai LIKE 'CT%')`;
      } else if (kvLower.includes('an giang')) {
        companyWhere = `(nhd.don_vi = N'An Giang' OR nhd.so_tai LIKE 'AG%')`;
      } else if (kvLower.includes('phú quốc')) {
        companyWhere = `(nhd.don_vi LIKE N'%Phú Quốc%' OR nhd.so_tai LIKE 'PQ%')`;
      } else if (kvLower.includes('rạch giá')) {
        companyWhere = `(nhd.don_vi IN (N'Rạch Giá', N'Kiên Giang') OR nhd.so_tai LIKE 'RG%' OR nhd.so_tai LIKE 'TH%' OR nhd.so_tai LIKE 'KG%')`;
      }
    }

    const nhdCols = `
      nhd.id, nhd.ngay_di_hop_dong, nhd.thoigian_batdau, nhd.so_tai, nhd.bien_kiem_soat,
      nhd.so_cho, nhd.sdt_khachhang, nhd.diem_di, nhd.diem_den, nhd.chieu_di,
      nhd.sokm_quydinh, nhd.sotien_hopdong, nhd.so_giocho_quydinh_gio, nhd.ghi_chu,
      nhd.nguoi_phatdiem, nhd.trang_thai, nhd.khach_khambenh, nhd.loai_hopdong,
      nhd.hoten_lx, nhd.don_vi, nhd.log
    `;

    // Chạy song song: Dọn hợp đồng hủy + Đọc hợp đồng trong ca + Tra cứu danh mục phương tiện
    const [, nhdRes, ptRes] = await Promise.all([
      pool
        .request()
        .input('caClean', sql.VarChar(20), caDateStr)
        .input('d1Clean', sql.VarChar(20), date1)
        .input('d2Clean', sql.VarChar(20), date2)
        .query(`
          DELETE FROM [checker-namthang].[dbo].[duLieuHopDongTour]
          WHERE caDoiSoat = @caClean
            AND ISNULL(isQua5h, 0) = 0
            AND ISNULL(isHuy, 0) = 0
            AND (
              loaiXuLy LIKE N'%Hủy%'
              OR loaiXuLy LIKE N'%Huỷ%'
              OR loaiXuLy LIKE N'%Huy%'
              OR maHopDong IN (
                SELECT CAST(id AS NVARCHAR(50))
                FROM [dangKyHopDongv2-NamThang].[dbo].[NhapHopDong] WITH (NOLOCK)
                WHERE ngay_di_hop_dong = @d1Clean
                  AND (trang_thai LIKE N'%Hủy%' OR trang_thai LIKE N'%Huỷ%' OR trang_thai LIKE N'%Huy%')
                UNION ALL
                SELECT CAST(id AS NVARCHAR(50))
                FROM [dangKyHopDongv2-NamThang].[dbo].[NhapHopDong] WITH (NOLOCK)
                WHERE ngay_di_hop_dong = @d2Clean
                  AND (trang_thai LIKE N'%Hủy%' OR trang_thai LIKE N'%Huỷ%' OR trang_thai LIKE N'%Huy%')
              )
            );
        `),
      queryReq.query(`
        SELECT ${nhdCols}
        FROM [dangKyHopDongv2-NamThang].[dbo].[NhapHopDong] nhd WITH (NOLOCK)
        WHERE nhd.ngay_di_hop_dong = @d1 AND nhd.thoigian_batdau >= '05:00'
          AND (nhd.trang_thai IS NULL OR (nhd.trang_thai NOT LIKE N'%Hủy%' AND nhd.trang_thai NOT LIKE N'%Huỷ%' AND nhd.trang_thai NOT LIKE N'%Huy%'))
          AND ${companyWhere}
        UNION ALL
        SELECT ${nhdCols}
        FROM [dangKyHopDongv2-NamThang].[dbo].[NhapHopDong] nhd WITH (NOLOCK)
        WHERE nhd.ngay_di_hop_dong = @d2 AND nhd.thoigian_batdau < '05:00'
          AND (nhd.trang_thai IS NULL OR (nhd.trang_thai NOT LIKE N'%Hủy%' AND nhd.trang_thai NOT LIKE N'%Huỷ%' AND nhd.trang_thai NOT LIKE N'%Huy%'))
          AND ${companyWhere}
      `),
      pool.request().query(`
        SELECT soTai, vehicleCode, bienKiemSoat 
        FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
      `),
    ]);

    const contracts = nhdRes.recordset;
    console.log(`[SyncHopDong] Tìm thấy ${contracts.length} hợp đồng phù hợp trong ca ${caDateStr}`);

    if (contracts.length === 0) {
      const coNameDisplay = tenCongTy || (congTyId ? `Công ty #${congTyId}` : 'công ty của bạn');
      return NextResponse.json({
        success: true,
        count: 0,
        message: `Không có hợp đồng/tour nào của ${coNameDisplay} phát sinh trong ca ${caDateStr} (từ 05:00 ${date1} đến 05:00 ${date2}).`,
      });
    }

    const ptMap = new Map<string, string>();
    for (const pt of ptRes.recordset) {
      if (pt.soTai && pt.bienKiemSoat) ptMap.set(String(pt.soTai).trim().toUpperCase(), pt.bienKiemSoat);
      if (pt.vehicleCode && pt.bienKiemSoat) ptMap.set(String(pt.vehicleCode).trim().toUpperCase(), pt.bienKiemSoat);
    }

    // Lưu lại thông tin các hợp đồng đã có trong duLieuHopDongTour bằng OPENJSON (1 roundtrip) & chỉ ghi những hợp đồng mới hoặc có thay đổi
    const incomingHdIds = contracts.map((c) => String(c.id).trim()).filter(Boolean);
    const existingHdMap = new Map<string, any>();
    if (incomingHdIds.length > 0) {
      const existingRes = await pool
        .request()
        .input('idsJson', sql.VarChar(sql.MAX), JSON.stringify(incomingHdIds))
        .query(`
          SELECT h.id, h.maHopDong, h.soTai, h.bienKiemSoat, h.kmQuyDinh, h.gioChoQuyDinh, h.giaHopDong,
                 h.chieuDi, h.loaiHopDong, h.diemDon, h.diemTra, h.soCho, h.khachDoiTuong, h.loaiXuLy,
                 h.ghiChu, h.ghiChuSuaHopDong, h.tienKhuyenMai, h.isGianLan, h.lyDoHuyKhuyenMai,
                 h.nguoiSuaKhuyenMai, h.thoiGianSuaKhuyenMai, h.daDoDuoc, h.cuocDongHoId, h.isQua5h,
                 ISNULL(h.isHuy, 0) AS isHuy, h.lyDoHuy,
                 h.caDoiSoat, h.ngayGoc
          FROM [checker-namthang].[dbo].[duLieuHopDongTour] h WITH (NOLOCK)
          INNER JOIN OPENJSON(@idsJson) j ON h.maHopDong = j.[value]
          ORDER BY ISNULL(h.isQua5h, 0) DESC, ISNULL(h.isHuy, 0) DESC, h.id ASC
        `);
      for (const row of existingRes.recordset) {
        if (row.maHopDong) {
          const key = String(row.maHopDong).trim();
          if (!existingHdMap.has(key)) {
            existingHdMap.set(key, row);
          }
        }
      }
    }

    // Không chèn trùng hoặc ghi đè các hợp đồng đã được chuyển qua 5h sáng (isQua5h = 1) hoặc đã hủy tay (isHuy = 1)
    const contractsCandidate = contracts.filter((c) => {
      const maHd = String(c.id || '').trim();
      const ex = existingHdMap.get(maHd);
      return !(ex && (ex.isQua5h || ex.isHuy));
    });

    const pad2 = (n: number) => String(n).padStart(2, '0');
    const toSqlIso = (d: Date) =>
      `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;

    const allPreparedItems = contractsCandidate.map((c) => {
      const maHopDong = String(c.id).trim();
      const soTai = String(c.so_tai || '').trim();
      const cleanSoTai = soTai.toUpperCase();
      const bienKiemSoat = String(
        c.bien_kiem_soat || ptMap.get(cleanSoTai) || ptMap.get(cleanSoTai.replace(/^[A-Z]+/, '')) || ''
      ).trim();

      let hoTen = String(c.hoten_lx || '').trim();
      let maNhanVien = '';
      if (hoTen.includes('-')) {
        const parts = hoTen.split('-').map((s) => s.trim());
        hoTen = parts[0];
        maNhanVien = normalizeDriverCode(parts[1] || '');
      }

      const [dPart, mPart, yPart] = String(c.ngay_di_hop_dong || '').split(/[-/]/).map(Number);
      const [hPart, minPart] = String(c.thoigian_batdau || '00:00').split(':').map(Number);
      let thoiGianBatDau: Date;
      if (dPart && mPart && yPart) {
        thoiGianBatDau = new Date(yPart, mPart - 1, dPart, hPart || 0, minPart || 0, 0);
      } else {
        thoiGianBatDau = new Date(`${caDateStr}T${String(c.thoigian_batdau || '12:00')}:00`);
      }
      const thoiGianKetThuc = new Date(thoiGianBatDau.getTime() + 2 * 60 * 60 * 1000);

      const existingRow = existingHdMap.get(maHopDong);
      return {
        maHopDong,
        thoiGianBatDau: toSqlIso(thoiGianBatDau),
        thoiGianKetThuc: toSqlIso(thoiGianKetThuc),
        bienKiemSoat,
        soTai,
        maNhanVien,
        hoTen,
        loaiHopDong: existingRow?.loaiHopDong || c.loai_hopdong || 'Hợp đồng thường',
        giaHopDong: existingRow?.giaHopDong != null ? Number(existingRow.giaHopDong) : (Number(c.sotien_hopdong) || 0),
        khuVuc: c.don_vi || '',
        chieuDi: existingRow?.chieuDi || c.chieu_di || '1 chiều',
        diemDon: c.diem_di || '',
        diemTra: c.diem_den || '',
        kmQuyDinh: existingRow?.kmQuyDinh != null ? Number(existingRow.kmQuyDinh) : (Number(c.sokm_quydinh) || 0),
        gioChoQuyDinh: existingRow?.gioChoQuyDinh != null ? Number(existingRow.gioChoQuyDinh) : (Number(c.so_giocho_quydinh_gio) || 1),
        soCho: c.so_cho || '5 chỗ',
        khachDoiTuong: c.khach_khambenh || '',
        logXuLy: c.log || '',
        nguoiPhatDiem: c.nguoi_phatdiem || 'Lái xe',
        loaiXuLy: c.trang_thai || 'Tạo mới',
        ghiChu: existingRow?.ghiChu || c.ghi_chu || '',
        ghiChuSuaHopDong: existingRow?.ghiChuSuaHopDong || null,
        nguoiTao: isCronRequest ? 'AutoSync_05h30' : 'HopDongSync',
        caDoiSoat: caDateStr,
        ngayGoc: caDateStr,
      };
    });

    const jsonItems = allPreparedItems.filter((item) => {
      const ex = existingHdMap.get(item.maHopDong);
      if (!ex) return true;
      return (
        String(ex.soTai || '').trim() !== item.soTai ||
        String(ex.bienKiemSoat || '').trim() !== item.bienKiemSoat ||
        Math.round(Number(ex.giaHopDong || 0)) !== Math.round(Number(item.giaHopDong || 0)) ||
        Number(ex.kmQuyDinh || 0) !== Number(item.kmQuyDinh || 0) ||
        Number(ex.gioChoQuyDinh || 0) !== Number(item.gioChoQuyDinh || 0) ||
        String(ex.diemDon || '') !== item.diemDon ||
        String(ex.diemTra || '') !== item.diemTra ||
        String(ex.loaiXuLy || '') !== item.loaiXuLy ||
        String(ex.caDoiSoat || '') !== item.caDoiSoat
      );
    });

    const inserted = allPreparedItems.length;
    if (jsonItems.length > 0) {
      const changedIds = jsonItems.map((i) => i.maHopDong);
      const insReq = pool.request();
      insReq.input('changedIdsJson', sql.VarChar(sql.MAX), JSON.stringify(changedIds));
      insReq.input('jsonPayload', sql.NVarChar(sql.MAX), JSON.stringify(jsonItems));
      await insReq.query(`
        SET NOCOUNT ON;
        DELETE h
        FROM [checker-namthang].[dbo].[duLieuHopDongTour] h
        INNER JOIN OPENJSON(@changedIdsJson) j ON h.maHopDong = j.[value]
        WHERE ISNULL(h.isQua5h, 0) = 0
          AND ISNULL(h.isHuy, 0) = 0;

        INSERT INTO [checker-namthang].[dbo].[duLieuHopDongTour] (
          maHopDong, thoiGianBatDau, thoiGianKetThuc, bienKiemSoat, soTai, maNhanVien, hoTen,
          loaiHopDong, giaHopDong, khuVuc, chieuDi, diemDon, diemTra, kmQuyDinh, gioChoQuyDinh,
          soCho, khachDoiTuong, logXuLy, nguoiPhatDiem, loaiXuLy, ghiChu, ghiChuSuaHopDong, nguoiTao,
          caDoiSoat, isQua5h, ngayGoc
        )
        SELECT
          j.maHopDong, j.thoiGianBatDau, j.thoiGianKetThuc, j.bienKiemSoat, j.soTai, j.maNhanVien, j.hoTen,
          j.loaiHopDong, j.giaHopDong, j.khuVuc, j.chieuDi, j.diemDon, j.diemTra, j.kmQuyDinh, j.gioChoQuyDinh,
          j.soCho, j.khachDoiTuong, j.logXuLy, j.nguoiPhatDiem, j.loaiXuLy, j.ghiChu, j.ghiChuSuaHopDong, j.nguoiTao,
          j.caDoiSoat, 0, j.ngayGoc
        FROM OPENJSON(@jsonPayload) WITH (
          maHopDong NVARCHAR(50),
          thoiGianBatDau DATETIME,
          thoiGianKetThuc DATETIME,
          bienKiemSoat NVARCHAR(50),
          soTai NVARCHAR(50),
          maNhanVien NVARCHAR(50),
          hoTen NVARCHAR(255),
          loaiHopDong NVARCHAR(100),
          giaHopDong DECIMAL(18, 2),
          khuVuc NVARCHAR(100),
          chieuDi NVARCHAR(50),
          diemDon NVARCHAR(500),
          diemTra NVARCHAR(500),
          kmQuyDinh DECIMAL(10, 2),
          gioChoQuyDinh DECIMAL(10, 2),
          soCho NVARCHAR(50),
          khachDoiTuong NVARCHAR(255),
          logXuLy NVARCHAR(MAX),
          nguoiPhatDiem NVARCHAR(100),
          loaiXuLy NVARCHAR(100),
          ghiChu NVARCHAR(500),
          ghiChuSuaHopDong NVARCHAR(500),
          nguoiTao NVARCHAR(100),
          caDoiSoat VARCHAR(20),
          ngayGoc VARCHAR(20)
        ) j;
      `);
    }

    // Tự động đối soát và gắn Hợp đồng sang cuốc xe đồng hồ (giới hạn đúng ca & công ty đang đồng bộ)
    try {
      await dongBoTatCaCuocXeHopDong(pool, caDateStr, isAdmin ? null : congTyId);
    } catch (syncErr) {
      console.warn('[SyncHopDong] Lỗi khi tự động đối soát Hợp đồng sang Đồng hồ:', syncErr);
    }

    invalidateCheckerCache(caDateStr);

    const coNameMsg = tenCongTy || (congTyId ? `Công ty #${congTyId}` : 'toàn hệ thống');
    return NextResponse.json({
      success: true,
      count: inserted,
      company: coNameMsg,
      message: `Đồng bộ thành công ${inserted} hợp đồng / tour của ${coNameMsg} từ cơ sở dữ liệu Nhập Hợp Đồng vào ca ${caDateStr}!`,
    });
  } catch (error: any) {
    console.error('[SyncHopDong] Lỗi:', error);
    return NextResponse.json(
      {
        success: false,
        error: error.message || 'Lỗi không xác định khi đồng bộ Hợp đồng',
      },
      { status: 500 }
    );
  }
}
