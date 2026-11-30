import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import {
  stripDriverCodeB,
  sqlNormalizeDriverCode,
  sqlAltDriverCodeForJoin,
} from '@/lib/driverCodeNormalizer';

export const dynamic = 'force-dynamic';

let cachedDropdowns: {
  khuVucs: string[];
  loaiHinhs: string[];
  lyDoXuongCas: string[];
  timestamp: number;
} | null = null;

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);

    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const rawPageSize = parseInt(searchParams.get('pageSize') || '20', 10);
    const isAll = rawPageSize >= 10000 || rawPageSize === -1 || searchParams.get('pageSize') === 'all';
    const pageSize = isAll ? 100000 : Math.min(500, Math.max(5, rawPageSize));
    const search = searchParams.get('search')?.trim() || '';
    const trangThai = searchParams.get('trangThai')?.trim() || '';
    const requestedKhuVuc = searchParams.get('khuVuc')?.trim() || '';
    const loaiHinh = searchParams.get('loaiHinh')?.trim() || '';
    
    // Business rule: lyDoXuongCa trống = Lên ca, có giá trị = Xuống ca
    const phanLoaiCa = searchParams.get('phanLoaiCa')?.trim() || 'ALL';
    const lyDoXuongCa = searchParams.get('lyDoXuongCa')?.trim() || '';

    // Reconciliation parameters (dd/MM/yyyy HH:mm)
    const tuNgayGio = searchParams.get('tuNgayGio')?.trim() || '';
    const denNgayGio = searchParams.get('denNgayGio')?.trim() || '';
    const kieuDoiSoat = (searchParams.get('kieuDoiSoat')?.trim() || 'ALL').toUpperCase();

    const sortBy = searchParams.get('sortBy')?.trim() || 'id';
    const sortOrder = searchParams.get('sortOrder')?.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    const pool = await getDbPool();

    // Base WHERE conditions
    const conditions: string[] = ['nk.ngayXoa IS NULL'];
    const countReq = pool.request();
    const dataReq = pool.request();

    if (search) {
      const cleanSearch = search.replace(/[-.\s]/g, '');
      const searchNoB = stripDriverCodeB(cleanSearch);
      conditions.push(`(
        COALESCE(NULLIF(LTRIM(RTRIM(hd.soTai)), ''), pt.soTai) LIKE @search OR 
        pt.soTai LIKE @search OR 
        pt.bienKiemSoat LIKE @search OR 
        REPLACE(REPLACE(REPLACE(pt.bienKiemSoat, '-', ''), '.', ''), ' ', '') LIKE @cleanSearch OR
        nk.maTaiXe LIKE @search OR 
        (@searchNoB <> '' AND nk.maTaiXe LIKE @searchNoB) OR
        nv.hoTen LIKE @search OR
        nv_alt.hoTen LIKE @search OR
        dt.hoTen LIKE @search
      )`);
      countReq.input('search', sql.NVarChar, `%${search}%`);
      dataReq.input('search', sql.NVarChar, `%${search}%`);
      countReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
      dataReq.input('cleanSearch', sql.NVarChar, `%${cleanSearch}%`);
      countReq.input('searchNoB', sql.NVarChar, searchNoB ? `%${searchNoB}%` : '');
      dataReq.input('searchNoB', sql.NVarChar, searchNoB ? `%${searchNoB}%` : '');
    }

    if (trangThai && trangThai !== 'ALL') {
      conditions.push('nk.trangThai = @trangThai');
      countReq.input('trangThai', sql.NVarChar, trangThai);
      dataReq.input('trangThai', sql.NVarChar, trangThai);
    }

    // PHÂN QUYỀN DỮ LIỆU THEO CÔNG TY & BÃI XE
    if (auth && !auth.isAdmin) {
      if (!auth.allowedKhuVucs || auth.allowedKhuVucs.length === 0) {
        // Tài khoản công ty chưa có bãi xe hoặc khu vực nào -> Không thấy dữ liệu của công ty khác
        return NextResponse.json({
          success: true,
          total: 0,
          page: 1,
          pageSize,
          totalPages: 0,
          data: [],
          summary: {
            khuVucs: [],
            loaiHinhs: [],
            lyDoXuongCas: [],
          },
        });
      }

      if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
        if (auth.allowedKhuVucs.includes(requestedKhuVuc)) {
          conditions.push('nk.khuVuc = @khuVuc');
          countReq.input('khuVuc', sql.NVarChar, requestedKhuVuc);
          dataReq.input('khuVuc', sql.NVarChar, requestedKhuVuc);
        } else {
          // Yêu cầu khu vực ngoài quyền hạn -> Khóa chặt về danh sách khu vực được cấp quyền
          const kvParams = auth.allowedKhuVucs.map((kv, i) => {
            const p = `authKv_${i}`;
            countReq.input(p, sql.NVarChar, kv);
            dataReq.input(p, sql.NVarChar, kv);
            return `@${p}`;
          });
          conditions.push(`nk.khuVuc IN (${kvParams.join(',')})`);
        }
      } else {
        // Không chỉ định khu vực cụ thể -> Lọc tất cả khu vực trực thuộc bãi xe/công ty của user
        const kvParams = auth.allowedKhuVucs.map((kv, i) => {
          const p = `authKv_${i}`;
          countReq.input(p, sql.NVarChar, kv);
          dataReq.input(p, sql.NVarChar, kv);
          return `@${p}`;
        });
        conditions.push(`nk.khuVuc IN (${kvParams.join(',')})`);
      }
    } else {
      // Quyền ADMIN: Có thể xem tất cả hoặc lọc bất kỳ khu vực nào
      if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
        conditions.push('nk.khuVuc = @khuVuc');
        countReq.input('khuVuc', sql.NVarChar, requestedKhuVuc);
        dataReq.input('khuVuc', sql.NVarChar, requestedKhuVuc);
      }
    }

    if (loaiHinh && loaiHinh !== 'ALL') {
      conditions.push('nk.loaiHinhHopTac = @loaiHinh');
      countReq.input('loaiHinh', sql.NVarChar, loaiHinh);
      dataReq.input('loaiHinh', sql.NVarChar, loaiHinh);
    }

    // Filter by Phan Loai Ca: LEN_CA vs XUONG_CA (theo loaiHoatDong)
    if (phanLoaiCa === 'LEN_CA') {
      conditions.push("(nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)");
    } else if (phanLoaiCa === 'XUONG_CA') {
      conditions.push("(nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA')");
    }

    // Filter by specific lyDoXuongCa
    if (lyDoXuongCa && lyDoXuongCa !== 'ALL') {
      conditions.push('nk.lyDo = @lyDoXuongCa');
      countReq.input('lyDoXuongCa', sql.NVarChar, lyDoXuongCa);
      dataReq.input('lyDoXuongCa', sql.NVarChar, lyDoXuongCa);
    }

    // --- RECONCILIATION FILTER THEO ĐÚNG ĐỊNH NGHĨA LÊN CA / XUỐNG CA THEO loaiHoatDong ---
    const hasDoiSoat = Boolean(tuNgayGio || denNgayGio);
    let startDate: Date | null = null;
    let endDate: Date | null = null;

    if (tuNgayGio) {
      startDate = new Date(tuNgayGio);
      countReq.input('tuNgayGio', sql.DateTime2, startDate);
      dataReq.input('tuNgayGio', sql.DateTime2, startDate);
    }
    if (denNgayGio) {
      endDate = new Date(denNgayGio);
      countReq.input('denNgayGio', sql.DateTime2, endDate);
      dataReq.input('denNgayGio', sql.DateTime2, endDate);
    }

    if (startDate && endDate) {
      if (kieuDoiSoat === 'LEN_CA') {
        // Chỉ sự kiện XE LÊN CA trong khoảng nửa mở [@tuNgayGio, @denNgayGio)
        conditions.push(`(
          (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL)
          AND nk.thoiGianBatDau >= @tuNgayGio 
          AND nk.thoiGianBatDau < @denNgayGio
        )`);
      } else if (kieuDoiSoat === 'XUONG_CA') {
        // Chỉ sự kiện XE XUỐNG CA trong khoảng nửa mở [@tuNgayGio, @denNgayGio) (loại ca kết thúc đúng mốc đầu ca @tuNgayGio)
        conditions.push(`(
          (nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA')
          AND (
            (nk.thoiGianKetThuc IS NOT NULL AND nk.thoiGianKetThuc > @tuNgayGio AND nk.thoiGianKetThuc < @denNgayGio)
            OR (nk.thoiGianKetThuc IS NULL AND nk.thoiGianBatDau >= @tuNgayGio AND nk.thoiGianBatDau < @denNgayGio)
          )
        )`);
      } else if (kieuDoiSoat === 'DANG_CHAY') {
        // Xe đang vận hành trong khoảng nửa mở [@tuNgayGio, @denNgayGio) (loại ca kết thúc đúng @tuNgayGio và ca bắt đầu đúng @denNgayGio)
        conditions.push('(nk.thoiGianBatDau < @denNgayGio AND (nk.thoiGianKetThuc > @tuNgayGio OR nk.thoiGianKetThuc IS NULL))');
      } else {
        // Mặc định ALL: Chuẩn nửa mở [@tuNgayGio, @denNgayGio)
        // - Sự kiện bắt đầu trong [@tuNgayGio, @denNgayGio) (kể cả Xuống ca lúc đúng 05:00 đầu ca)
        // - HOẶC ca đang hoạt động xuyên qua mốc @tuNgayGio (batDau < @denNgayGio VÀ ketThuc > @tuNgayGio hoặc NULL)
        // => Ca kết thúc ĐÚNG mốc 05:00 đầu ca (VD 16/11 17:08 -> 17/11 05:00) sẽ KHÔNG tính vào ca 17/11
        conditions.push(`(
          ( nk.thoiGianBatDau >= @tuNgayGio AND nk.thoiGianBatDau < @denNgayGio )
          OR
          ( nk.thoiGianBatDau < @denNgayGio AND (nk.thoiGianKetThuc > @tuNgayGio OR nk.thoiGianKetThuc IS NULL) )
        )`);
      }
    } else if (startDate) {
      if (kieuDoiSoat === 'XUONG_CA') {
        conditions.push('((nk.loaiHoatDongMa = \'XE_XUONG_CA\' OR nk.loaiHoatDong = N\'Xuống ca\' OR nk.loaiHoatDong = \'XE_XUONG_CA\' OR nk.loaiHoatDong = \'XUONG_CA\') AND (nk.thoiGianKetThuc > @tuNgayGio OR (nk.thoiGianKetThuc IS NULL AND nk.thoiGianBatDau >= @tuNgayGio)))');
      } else if (kieuDoiSoat === 'LEN_CA') {
        conditions.push('((nk.loaiHoatDongMa = \'LEN_CA\' OR nk.loaiHoatDong = N\'Lên ca\' OR nk.loaiHoatDong = \'LEN_CA\' OR nk.loaiHoatDong IS NULL) AND nk.thoiGianBatDau >= @tuNgayGio)');
      } else {
        conditions.push('(nk.thoiGianBatDau >= @tuNgayGio OR nk.thoiGianKetThuc > @tuNgayGio OR nk.trangThai = \'DANG_DIEN_RA\')');
      }
    } else if (endDate) {
      conditions.push('(nk.thoiGianBatDau < @denNgayGio)');
    }

    const whereClause = conditions.join(' AND ');

    // 1. Get filtered total count
    const countSql = `
      SELECT COUNT(*) AS total
      FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk
      LEFT JOIN [qlpt-namthang].[dbo].[phuongTien] pt ON nk.phuongTienId = pt.id
      LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv
        ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
      LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt
        ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
        AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
      LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt ON nk.taiXeId = dt.id
      LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hd ON nk.hopDongPhuongTienId = hd.id
      WHERE ${whereClause}
    `;
    const countResult = await countReq.query(countSql);
    const total = countResult.recordset[0]?.total || 0;

    // 2. Map safe sort column
    const validSortCols: Record<string, string> = {
      id: 'nk.id',
      thoiGianNhanCa: 'nk.thoiGianBatDau',
      thoiGianTraCa: 'nk.thoiGianKetThuc',
      bks: 'pt.bienKiemSoat',
      bienKiemSoat: 'pt.bienKiemSoat',
      soTai: "COALESCE(NULLIF(LTRIM(RTRIM(hd.soTai)), ''), pt.soTai)",
      soCho: 'pt.soCho',
      maTaiXe: sqlNormalizeDriverCode('nk.maTaiXe'),
      hoTenTaiXe: 'COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen)',
      loaiHinhHopTac: 'nk.loaiHinhHopTac',
      hinhThucKinhDoanh: 'nk.hinhThucKinhDoanh',
      hinhThucLuong: 'nk.hinhThucLuong',
      lyDoXuongCa: 'nk.lyDo',
      phanLoaiCa: 'nk.loaiHoatDong',
      trangThaiCa: 'nk.trangThai',
      khuVuc: 'nk.khuVuc',
      odoNhanCa: 'nk.odoBatDau',
      odoTraCa: 'nk.odoKetThuc',
    };
    const orderCol = validSortCols[sortBy] || 'nk.id';

    // 3. Computed reconciliation event expression in SQL theo loaiHoatDong
    let suKienExpr = 'NULL AS suKienDoiSoat';
    if (startDate && endDate) {
      suKienExpr = `
        CASE 
          WHEN (nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA')
           AND ((nk.thoiGianKetThuc > @tuNgayGio AND nk.thoiGianKetThuc < @denNgayGio) OR (nk.thoiGianKetThuc IS NULL AND nk.thoiGianBatDau >= @tuNgayGio AND nk.thoiGianBatDau < @denNgayGio))
            THEN 'XUONG_CA'
          WHEN (nk.loaiHoatDongMa = 'LEN_CA' OR nk.loaiHoatDong = N'Lên ca' OR nk.loaiHoatDong = 'LEN_CA' OR nk.loaiHoatDong IS NULL) 
           AND nk.thoiGianBatDau >= @tuNgayGio AND nk.thoiGianBatDau < @denNgayGio 
            THEN 'LEN_CA'
          WHEN nk.thoiGianBatDau < @denNgayGio AND (nk.thoiGianKetThuc > @tuNgayGio OR nk.thoiGianKetThuc IS NULL)
            THEN 'XUYEN_SUOT'
          ELSE NULL 
        END AS suKienDoiSoat
      `;
    }

    // 4. Get paged data with exact user requested columns:
    // Thời Gian Nhận Ca, Thời Gian Trả Ca, BKS, Số Tài, Số chỗ, Mã Tài Xế, Họ Tên Tài Xế (nhansu-namthang..nhanVien),
    // Loại Hình Hợp Tác, Hình Thức Kinh Doanh, Lý do xuống ca, Trạng thái
    const offset = (page - 1) * pageSize;
    dataReq.input('offset', sql.Int, offset);
    dataReq.input('pageSize', sql.Int, pageSize);

    const dataSql = `
      SELECT 
        nk.id,
        nk.thoiGianBatDau AS thoiGianNhanCa,
        nk.thoiGianKetThuc AS thoiGianTraCa,
        pt.bienKiemSoat AS bks,
        pt.bienKiemSoat,
        COALESCE(NULLIF(LTRIM(RTRIM(hd.soTai)), ''), pt.soTai) AS soTai,
        pt.soCho,
        ${sqlNormalizeDriverCode('nk.maTaiXe')} AS maTaiXe,
        COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen, '') AS hoTenTaiXe,
        COALESCE(nv.soDienThoai, nv_alt.soDienThoai, dt.soDienThoai, '') AS soDienThoaiTaiXe,
        COALESCE(nv.soCccd, nv_alt.soCccd, dt.soCccd, '') AS soCccdTaiXe,
        nk.loaiHinhHopTac,
        nk.hinhThucKinhDoanh,
        nk.lyDo AS lyDoXuongCa,
        nk.trangThai AS trangThaiCa,
        nk.phuongTienId,
        nk.hopDongPhuongTienId,
        nk.taiXeId,
        nk.odoBatDau AS odoNhanCa,
        nk.odoKetThuc AS odoTraCa,
        nk.hinhThucLuong,
        nk.khuVuc,
        nk.ghiChu,
        nk.thoiGianBatDau AS thoiGian,
        nk.maNguon,
        nk.ngayTao,
        pt.loaiXe,
        pt.mauXe,
        pt.namSanXuat,
        pt.dienXang,
        hd.soHopDong,
        nk.loaiHoatDong,
        CASE 
          WHEN nk.loaiHoatDongMa = 'XE_XUONG_CA' OR nk.loaiHoatDong = N'Xuống ca' OR nk.loaiHoatDong = 'XE_XUONG_CA' OR nk.loaiHoatDong = 'XUONG_CA' THEN 'XUONG_CA' 
          ELSE 'LEN_CA' 
        END AS phanLoaiCa,
        ${suKienExpr}
      FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk
      LEFT JOIN [qlpt-namthang].[dbo].[phuongTien] pt ON nk.phuongTienId = pt.id
      LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv
        ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
      LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt
        ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
        AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
      LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt ON nk.taiXeId = dt.id
      LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hd ON nk.hopDongPhuongTienId = hd.id
      WHERE ${whereClause}
      ORDER BY ${orderCol} ${sortOrder}
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `;

    const dataResult = await dataReq.query(dataSql);

    // 5. In-memory cached dropdown options (refreshed every 10 mins to avoid slow repeated table scans)
    if (!cachedDropdowns || Date.now() - cachedDropdowns.timestamp > 10 * 60 * 1000) {
      try {
        const ddReq = pool.request();
        const ddSql = `
          SELECT DISTINCT khuVuc FROM [qlpt-namthang].[dbo].[nhatKyCaXe] WHERE khuVuc IS NOT NULL AND khuVuc <> '';
          SELECT DISTINCT loaiHinhHopTac FROM [qlpt-namthang].[dbo].[nhatKyCaXe] WHERE loaiHinhHopTac IS NOT NULL AND loaiHinhHopTac <> '';
          SELECT DISTINCT lyDo AS lyDoXuongCa 
          FROM [qlpt-namthang].[dbo].[nhatKyCaXe] 
          WHERE lyDo IS NOT NULL AND LTRIM(RTRIM(lyDo)) <> '';
        `;
        const ddRes = await ddReq.query(ddSql);
        cachedDropdowns = {
          khuVucs: (ddRes.recordsets[0] || []).map((r: any) => r.khuVuc),
          loaiHinhs: (ddRes.recordsets[1] || []).map((r: any) => r.loaiHinhHopTac),
          lyDoXuongCas: (ddRes.recordsets[2] || []).map((r: any) => r.lyDoXuongCa),
          timestamp: Date.now(),
        };
      } catch (err) {
        console.warn('Failed to refresh dropdown cache:', err);
      }
    }

    return NextResponse.json({
      success: true,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
      data: dataResult.recordset,
      summary: {
        khuVucs:
          auth && !auth.isAdmin && auth.allowedKhuVucs
            ? auth.allowedKhuVucs
            : cachedDropdowns?.khuVucs || [],
        loaiHinhs: cachedDropdowns?.loaiHinhs || [],
        lyDoXuongCas: cachedDropdowns?.lyDoXuongCas || [],
      },
    });
  } catch (error: any) {
    console.error('Error fetching nhatKyCaXe:', error);
    return NextResponse.json(
      {
        success: false,
        error: error?.message || 'Không thể lấy dữ liệu nhật ký ca xe',
        data: [],
        total: 0,
      },
      { status: 500 }
    );
  }
}
