import { NextRequest } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getOrSetAuthCache } from '@/lib/checkerCache';
import sql from 'mssql';
import { TaiKhoanRecord } from '@/types/quanly';

export interface UserPermissionContext {
  user: TaiKhoanRecord;
  isAdmin: boolean;
  isCompanyManager: boolean;
  isYardStaff: boolean;
  isCardManager?: boolean;
  congTyId: number | null;
  allowedKhuVucs: string[] | null; // null có nghĩa là xem toàn bộ hệ thống (ADMIN)
  allowedBaiXeIds: number[] | null; // null có nghĩa là xem toàn bộ bãi xe
}

export async function getAuthenticatedUser(request: NextRequest): Promise<UserPermissionContext | null> {
  const cookieValue = request.cookies.get('appchecker_user')?.value;
  let userId: number | null = null;
  let cookieUsername: string | null = null;
  let cookieCongTyId: number | null = null;

  if (cookieValue) {
    try {
      const parsed = JSON.parse(cookieValue);
      if (parsed?.id) userId = parseInt(parsed.id, 10);
      if (parsed?.tenDangNhap) cookieUsername = String(parsed.tenDangNhap).trim();
      if (parsed?.congTyId) cookieCongTyId = parseInt(parsed.congTyId, 10);
    } catch {}
  }

  // Hỗ trợ header x-user-id nếu gửi từ client fetch
  const headerUserId = request.headers.get('x-user-id');
  if (!userId && headerUserId) {
    userId = parseInt(headerUserId, 10);
  }

  if (!userId && !cookieUsername && !cookieCongTyId) {
    return null;
  }

  const cacheKey = `u:${userId || 0}|n:${(cookieUsername || '').toLowerCase()}|c:${cookieCongTyId || 0}`;
  return getOrSetAuthCache(cacheKey, async () => {
    const pool = await getDbPool();
    const req = pool.request();
    req.input('id', sql.Int, userId || -1);

    let res = await req.query(`
      SELECT 
        tk.id,
        tk.tenDangNhap,
        tk.hoTen,
        tk.email,
        tk.soDienThoai,
        tk.vaiTro,
        tk.congTyId,
        c.tenCongTy,
        c.maCongTy,
        tk.danhSachBaiXeJson,
        tk.ghiChu,
        tk.trangThai
      FROM [checker-namthang].[dbo].[taiKhoan] tk WITH (NOLOCK)
      LEFT JOIN [checker-namthang].[dbo].[congTy] c WITH (NOLOCK) ON tk.congTyId = c.id
      WHERE tk.id = @id AND tk.trangThai = 'ACTIVE'
    `);

    // Nếu tài khoản cũ đã bị xóa/tạo lại ID mới nhưng phiên trình duyệt vẫn giữ cookie cũ của cùng công ty
    if (res.recordset.length === 0 && (cookieUsername || cookieCongTyId)) {
      const fbReq = pool.request();
      fbReq.input('uName', sql.NVarChar, cookieUsername || '');
      fbReq.input('cId', sql.Int, cookieCongTyId || -1);
      res = await fbReq.query(`
        SELECT TOP 1
          tk.id,
          tk.tenDangNhap,
          tk.hoTen,
          tk.email,
          tk.soDienThoai,
          tk.vaiTro,
          tk.congTyId,
          c.tenCongTy,
          c.maCongTy,
          tk.danhSachBaiXeJson,
          tk.ghiChu,
          tk.trangThai
        FROM [checker-namthang].[dbo].[taiKhoan] tk WITH (NOLOCK)
        LEFT JOIN [checker-namthang].[dbo].[congTy] c WITH (NOLOCK) ON tk.congTyId = c.id
        WHERE tk.trangThai = 'ACTIVE'
          AND (
            (@uName <> '' AND LOWER(tk.tenDangNhap) = LOWER(@uName))
            OR (@cId > 0 AND tk.congTyId = @cId)
          )
        ORDER BY CASE WHEN @uName <> '' AND LOWER(tk.tenDangNhap) = LOWER(@uName) THEN 0 ELSE 1 END, tk.id ASC
      `);
    }

    if (res.recordset.length === 0) {
      return null;
    }

    const user = res.recordset[0];
    let danhSachBaiXeIds: number[] = [];
    if (user.danhSachBaiXeJson) {
      try {
        danhSachBaiXeIds = JSON.parse(user.danhSachBaiXeJson);
      } catch {
        danhSachBaiXeIds = [];
      }
    }

    const isAdmin = user.vaiTro === 'ADMIN';
    const isCompanyManager = user.vaiTro === 'QUAN_LY_CONG_TY';
    const isYardStaff = user.vaiTro === 'NHAN_VIEN_BAI_XE';
    const isCardManager = user.vaiTro === 'NHAN_VIEN_QUAN_LY_THE';

    let allowedKhuVucs: string[] | null = null;
    let allowedBaiXeIds: number[] | null = null;

    const NAM_THANG_REGIONS = [
      'Cà Mau', 'Rạch Giá', 'Phú Quốc', 'Vĩnh Long', 'Cần Thơ',
      'Bạc Liêu', 'Hậu Giang', 'Sóc Trăng', 'An Giang'
    ];

    if (!isAdmin) {
      if (user.congTyId) {
        const bxReq = pool.request();
        bxReq.input('congTyId', sql.Int, user.congTyId);

        const validBaiXeIds = danhSachBaiXeIds.filter((n) => typeof n === 'number' && !isNaN(n));

        let bxQuery = `SELECT id, tenBaiXe, khuVuc FROM [checker-namthang].[dbo].[baiXe] WITH (NOLOCK) WHERE congTyId = @congTyId`;
        if (validBaiXeIds.length > 0) {
          bxQuery += ` AND id IN (${validBaiXeIds.join(',')})`;
        }

        const bxRes = await bxReq.query(bxQuery);
        allowedBaiXeIds = bxRes.recordset.map((r: any) => r.id);
        
        // Thu thập khu vực từ các bãi xe mà công ty đó quản lý (lấy theo tenBaiXe)
        const kvs = new Set<string>();
        for (const row of bxRes.recordset) {
          let addedFromRow = false;
          if (row.tenBaiXe) {
            const matchedName = NAM_THANG_REGIONS.find((reg) => row.tenBaiXe.includes(reg));
            if (matchedName) {
              kvs.add(matchedName);
              addedFromRow = true;
            } else if (row.tenBaiXe.trim()) {
              kvs.add(row.tenBaiXe.trim());
              addedFromRow = true;
            }
          }
          // Chỉ xét row.khuVuc khi tenBaiXe chưa xác định được và row.khuVuc không phải là tên công ty (ví dụ CN_Công ty...)
          if (!addedFromRow && row.khuVuc) {
            const kvTrim = row.khuVuc.trim();
            const isCompanyName =
              kvTrim.toLowerCase().includes('công ty') ||
              kvTrim.toLowerCase().startsWith('chi nhánh') ||
              kvTrim.startsWith('CN_') ||
              kvTrim.startsWith('CN-');
            if (!isCompanyName) {
              const matched = NAM_THANG_REGIONS.find((reg) => kvTrim.includes(reg));
              if (matched) {
                kvs.add(matched);
              } else {
                kvs.add(kvTrim);
              }
            }
          }
        }

        // Nếu chưa tạo bãi xe cụ thể, tự suy luận khu vực qua mã/tên công ty (phân biệt rõ CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ = An Giang)
        if (kvs.size === 0 && (user.tenCongTy || user.maCongTy)) {
          const tenCty = (user.tenCongTy || '').trim();
          const tenCtyUpper = tenCty.toUpperCase();
          const maCty = (user.maCongTy || '').trim().toUpperCase();
          if (user.congTyId === 1 || maCty === 'CN_NTRG' || tenCtyUpper.startsWith('CN_') || tenCtyUpper.startsWith('CN-') || tenCtyUpper.startsWith('CHI NHÁNH')) {
            kvs.add('An Giang');
          } else {
            const matchedCompany = NAM_THANG_REGIONS.find((reg) => tenCtyUpper.includes(reg.toUpperCase()));
            if (matchedCompany) {
              kvs.add(matchedCompany);
            }
          }
        }

        allowedKhuVucs = Array.from(kvs);
      } else {
        // Tài khoản không phải ADMIN nhưng chưa được gán công ty thì không được xem dữ liệu
        allowedBaiXeIds = [];
        allowedKhuVucs = [];
      }
    }

    return {
      user: {
        ...user,
        danhSachBaiXeIds,
      },
      isAdmin,
      isCompanyManager,
      isYardStaff,
      isCardManager,
      congTyId: user.congTyId,
      allowedKhuVucs,
      allowedBaiXeIds,
    };
  }, 30000);
}
