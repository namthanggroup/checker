import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import {
  normalizeDriverCode,
  sqlNormalizeDriverCode,
  sqlAltDriverCodeForJoin,
} from '@/lib/driverCodeNormalizer';
import sql from 'mssql';

function getShiftDateStr(dt: Date | string | null | undefined): string {
  if (!dt) return '';
  const parsed = dt instanceof Date ? dt : new Date(dt);
  if (isNaN(parsed.getTime())) return '';
  const d = new Date(parsed.getTime() - 5 * 3600 * 1000);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * GET /api/checker/tra-truoc-tra-sau
 * Lấy danh sách các cuốc xe (đồng hồ / số liệu cuốc khách) mà BKS / Số tài đó đã chạy trong ca kinh doanh
 * để người dùng tiện đối chiếu khi kiểm tra tính hợp lệ của giao dịch thẻ Trả trước / Trả sau.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const { searchParams } = new URL(request.url);
    const mode = (searchParams.get('mode') || '').trim();

    // 0. MODE = 'options': Lấy danh sách Số tài (Phương tiện) và Lái xe (Họ tên - Mã NV) theo đúng công ty của User
    if (mode === 'options') {
      const pool = await getDbPool();
      const requestedKhuVuc = (searchParams.get('khuVuc') || '').trim();
      const caDoiSoatParam = (searchParams.get('caDoiSoat') || searchParams.get('ngay') || '').trim();

      // Xác định danh sách tiền tố (prefix) Số tài & Mã nhân viên theo Công ty mà User quản lý
      const prefixes = new Set<string>();
      const regionKeywords = new Set<string>();

      const addByRegionText = (txt: string) => {
        const lower = (txt || '').toLowerCase();
        if (lower.includes('phú quốc') || lower.includes('phu quoc') || lower === 'pq') {
          prefixes.add('PQ');
          regionKeywords.add('Phú Quốc');
        }
        if (lower.includes('cà mau') || lower.includes('ca mau') || lower.includes('bảo gia') || lower === 'cm') {
          prefixes.add('CM');
          regionKeywords.add('Cà Mau');
        }
        if (lower.includes('an giang') || lower === 'ag' || lower.startsWith('cn_') || lower.startsWith('cn-') || lower.startsWith('chi nhánh')) {
          prefixes.add('AG');
          regionKeywords.add('An Giang');
        } else if (lower.includes('rạch giá') || lower.includes('rach gia') || lower.includes('kiên giang') || lower === 'rg') {
          prefixes.add('RG');
          prefixes.add('KG');
          prefixes.add('TH');
          regionKeywords.add('Rạch Giá');
        }
        if (lower.includes('vĩnh long') || lower.includes('vinh long') || lower === 'vl') {
          prefixes.add('VL');
          prefixes.add('CT');
          regionKeywords.add('Vĩnh Long');
        }
        if (lower.includes('cần thơ') || lower.includes('can tho') || lower === 'ct') {
          prefixes.add('CT');
          regionKeywords.add('Cần Thơ');
        }
        if (
          lower.includes('bạc liêu') ||
          lower.includes('bac lieu') ||
          lower.includes('sóc trăng') ||
          lower.includes('hậu giang') ||
          lower === 'bl' ||
          lower === 'st' ||
          lower === 'hg'
        ) {
          prefixes.add('BL');
          prefixes.add('ST');
          prefixes.add('HG');
          regionKeywords.add('Bạc Liêu');
          regionKeywords.add('Sóc Trăng');
          regionKeywords.add('Hậu Giang');
        }
      };

      if (auth && !auth.isAdmin) {
        if (auth.congTyId === 6) addByRegionText('Phú Quốc');
        else if (auth.congTyId === 5) addByRegionText('Cà Mau');
        else if (auth.congTyId === 4) addByRegionText('Bạc Liêu');
        else if (auth.congTyId === 3) addByRegionText('Vĩnh Long');
        else if (auth.congTyId === 2) addByRegionText('Rạch Giá');
        else if (auth.congTyId === 1) addByRegionText('An Giang');

        if (auth.user?.tenCongTy) addByRegionText(auth.user.tenCongTy);
        if (auth.user?.maCongTy) addByRegionText(auth.user.maCongTy);
        if (auth.allowedKhuVucs && auth.allowedKhuVucs.length > 0) {
          auth.allowedKhuVucs.forEach((kv) => addByRegionText(kv));
        }
      } else if (requestedKhuVuc && requestedKhuVuc !== 'ALL') {
        addByRegionText(requestedKhuVuc);
      }

      const prefixArr = Array.from(prefixes);
      const vehWhere =
        prefixArr.length > 0
          ? `(${prefixArr.map((p) => `LTRIM(RTRIM(COALESCE(NULLIF(LTRIM(RTRIM(ca.soTai)), ''), pt.soTai))) LIKE '${p}%'`).join(' OR ')})`
          : '1=1';

      let startWindow: Date | null = null;
      let endWindow: Date | null = null;
      if (caDoiSoatParam && /^\d{4}-\d{2}-\d{2}$/.test(caDoiSoatParam)) {
        startWindow = new Date(`${caDoiSoatParam}T05:00:00.000Z`);
        endWindow = new Date(startWindow.getTime() + 24 * 3600 * 1000);
      }

      const vReq = pool.request();
      if (startWindow && endWindow) {
        vReq.input('startWindow', sql.DateTime, startWindow);
        vReq.input('endWindow', sql.DateTime, endWindow);
      }

      const vRes = await vReq.query(`
        SELECT
          LTRIM(RTRIM(COALESCE(NULLIF(LTRIM(RTRIM(ca.soTai)), ''), pt.soTai))) AS soTai,
          LTRIM(RTRIM(ISNULL(pt.bienKiemSoat, ''))) AS bienKiemSoat,
          ISNULL(pt.soCho, 5) AS soCho,
          ca.maTaiXe,
          ca.hoTenTaiXe,
          ca.sdtTaiXe
        FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
        OUTER APPLY (
          SELECT TOP 1
            hdpt.soTai,
            ${sqlNormalizeDriverCode('nk.maTaiXe')} AS maTaiXe,
            COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen) AS hoTenTaiXe,
            COALESCE(nv.soDienThoai, nv_alt.soDienThoai, dt.soDienThoai) AS sdtTaiXe
          FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK)
          LEFT JOIN [qlpt-namthang].[dbo].[hopDongPhuongTien] hdpt WITH (NOLOCK) ON nk.hopDongPhuongTienId = hdpt.id
          LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv WITH (NOLOCK)
            ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
          LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt WITH (NOLOCK)
            ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
            AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
          LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt WITH (NOLOCK) ON nk.taiXeId = dt.id
          WHERE nk.phuongTienId = pt.id
            AND nk.ngayXoa IS NULL
            ${
              startWindow && endWindow
                ? 'AND nk.thoiGianBatDau < @endWindow AND (nk.thoiGianKetThuc > @startWindow OR nk.thoiGianKetThuc IS NULL)'
                : ''
            }
          ORDER BY CASE WHEN nk.maTaiXe IS NOT NULL AND LTRIM(RTRIM(nk.maTaiXe)) <> '' THEN 0 ELSE 1 END ASC, nk.thoiGianBatDau DESC
        ) ca
        WHERE COALESCE(NULLIF(LTRIM(RTRIM(ca.soTai)), ''), pt.soTai) IS NOT NULL
          AND LTRIM(RTRIM(COALESCE(NULLIF(LTRIM(RTRIM(ca.soTai)), ''), pt.soTai))) <> ''
          AND ${vehWhere}
        ORDER BY LTRIM(RTRIM(COALESCE(NULLIF(LTRIM(RTRIM(ca.soTai)), ''), pt.soTai))) ASC
      `);

      const driverPrefixWhere =
        prefixArr.length > 0
          ? `(${prefixArr.map((p) => `LTRIM(RTRIM(maTaiXe)) LIKE '${p}%'`).join(' OR ')})`
          : '1=1';

      const dRes = await pool.request().query(`
        SELECT DISTINCT
          LTRIM(RTRIM(maTaiXe)) AS maTaiXe,
          LTRIM(RTRIM(hoTenTaiXe)) AS hoTenTaiXe,
          LTRIM(RTRIM(ISNULL(sdtTaiXe, ''))) AS sdtTaiXe
        FROM (
          SELECT
            maNhanVien AS maTaiXe,
            hoTen AS hoTenTaiXe,
            soDienThoai AS sdtTaiXe
          FROM [nhansu-namthang].[dbo].[nhanVien] WITH (NOLOCK)
          WHERE maNhanVien IS NOT NULL AND LTRIM(RTRIM(maNhanVien)) <> ''
            AND hoTen IS NOT NULL AND LTRIM(RTRIM(hoTen)) <> ''
            AND (khoiNhanSu IS NULL OR khoiNhanSu <> N'VĂN PHÒNG')
          UNION
          SELECT
            nk.maTaiXe,
            COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen) AS hoTenTaiXe,
            COALESCE(nv.soDienThoai, nv_alt.soDienThoai, dt.soDienThoai) AS sdtTaiXe
          FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK)
          LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv WITH (NOLOCK)
            ON nk.maTaiXe = nv.maNhanVien AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
          LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt WITH (NOLOCK)
            ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('nk.maTaiXe')}
            AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
          LEFT JOIN [qlpt-namthang].[dbo].[doiTac] dt WITH (NOLOCK) ON nk.taiXeId = dt.id
          WHERE nk.maTaiXe IS NOT NULL AND LTRIM(RTRIM(nk.maTaiXe)) <> ''
            AND COALESCE(nv.hoTen, nv_alt.hoTen, dt.hoTen) IS NOT NULL
          UNION
          SELECT
            maTaiXe,
            hoTenTaiXe,
            sdtTaiXe
          FROM [checker-namthang].[dbo].[phanCongBaiXeTaiXe] WITH (NOLOCK)
          WHERE isActive = 1
            AND maTaiXe IS NOT NULL AND LTRIM(RTRIM(maTaiXe)) <> ''
            AND hoTenTaiXe IS NOT NULL AND LTRIM(RTRIM(hoTenTaiXe)) <> ''
        ) combined
        WHERE ${driverPrefixWhere}
        ORDER BY maTaiXe ASC, hoTenTaiXe ASC
      `);

      // Khử trùng lặp theo maTaiXe (đã chuẩn hóa thêm B)
      const driverMap = new Map<string, { maTaiXe: string; hoTenTaiXe: string; sdtTaiXe: string }>();
      for (const r of dRes.recordset || []) {
        const code = normalizeDriverCode(r.maTaiXe);
        if (!code) continue;
        if (!driverMap.has(code)) {
          driverMap.set(code, {
            maTaiXe: code,
            hoTenTaiXe: String(r.hoTenTaiXe || '').trim(),
            sdtTaiXe: String(r.sdtTaiXe || '').trim(),
          });
        }
      }

      return NextResponse.json({
        success: true,
        vehicles: vRes.recordset || [],
        drivers: Array.from(driverMap.values()),
        prefixes: prefixArr,
      });
    }

    const bienKiemSoat = (searchParams.get('bienKiemSoat') || searchParams.get('soXe') || '').trim();
    const soTai = (searchParams.get('soTai') || '').trim();
    const caDoiSoatParam = (searchParams.get('caDoiSoat') || searchParams.get('ngay') || '').trim();
    const thoiDiemGiaoDichParam = (searchParams.get('thoiDiemGiaoDich') || '').trim();
    const soTienParam = Number(searchParams.get('soTien') || 0);

    if (!bienKiemSoat && !soTai) {
      return NextResponse.json({
        success: true,
        trips: [],
        source: 'none',
      });
    }

    const cleanBks = bienKiemSoat.replace(/[-.\s]/g, '').toUpperCase();
    const cleanSoTai = soTai.replace(/[-.\s]/g, '').toUpperCase();

    let txDate: Date | null = null;
    if (thoiDiemGiaoDichParam) {
      const d = new Date(thoiDiemGiaoDichParam);
      if (!isNaN(d.getTime())) {
        txDate = d;
      }
    }

    const targetCa = caDoiSoatParam || (txDate ? getShiftDateStr(txDate) : '');
    let startWindow: Date | null = null;
    let endWindow: Date | null = null;

    if (targetCa && /^\d{4}-\d{2}-\d{2}$/.test(targetCa)) {
      startWindow = new Date(`${targetCa}T05:00:00.000Z`);
      endWindow = new Date(startWindow.getTime() + 24 * 3600 * 1000);
    }

    const pool = await getDbPool();
    const req = pool.request();
    req.input('cleanBks', sql.NVarChar(50), cleanBks);
    req.input('soTai', sql.NVarChar(50), cleanSoTai);
    req.input('targetCa', sql.VarChar(20), targetCa);
    req.input('txTime', sql.DateTime, txDate);
    req.input('soTien', sql.Decimal(18, 2), soTienParam);
    if (startWindow && endWindow) {
      req.input('startWindow', sql.DateTime, startWindow);
      req.input('endWindow', sql.DateTime, endWindow);
    }

    const vehicleCondDh = `(
      (@cleanBks <> '' AND dh.cleanBienSo = @cleanBks)
      OR (@soTai <> '' AND (
        dh.cleanSoHieu = @soTai
        OR dh.cleanSoHieu = REPLACE(@soTai, 'CM', '')
        OR 'CM' + dh.cleanSoHieu = @soTai
        OR REPLACE(dh.cleanSoHieu, 'PQ', '') = REPLACE(@soTai, 'PQ', '')
      ))
    )`;

    const shiftCondDh =
      startWindow && endWindow
        ? `(
            dh.caDoiSoat = @targetCa
            OR (dh.caDoiSoat IS NULL AND COALESCE(dh.ckBatDau, dh.batDau) >= @startWindow AND COALESCE(dh.ckBatDau, dh.batDau) < @endWindow)
          )`
        : targetCa
        ? `dh.caDoiSoat = @targetCa`
        : '1=1';

    const dhSql = `
      SELECT TOP 100
        dh.id,
        dh.soHieu AS soTai,
        dh.bienSo AS bienKiemSoat,
        COALESCE(dh.ckBatDau, ck.ckBatDau, dh.batDau) AS batDau,
        COALESCE(dh.ckKetThuc, ck.ckKetThuc, dh.ketThuc) AS ketThuc,
        dh.batDau AS batDauGps,
        dh.ketThuc AS ketThucGps,
        ISNULL(dh.kmCoKhach, 0) AS kmCoKhach,
        ISNULL(dh.tongKm, 0) AS tongKm,
        ISNULL(dh.thanhTien, 0) AS thanhTien,
        ISNULL(COALESCE(dh.thucThu, ck.thucThu, dh.thanhTien), 0) AS thucThu,
        ISNULL(COALESCE(dh.thoiGianCho, ck.thoiGianCho), 0) AS thoiGianCho,
        COALESCE(NULLIF(LTRIM(RTRIM(dh.diemDau)), ''), ck.diemDau) AS diemDau,
        COALESCE(NULLIF(LTRIM(RTRIM(dh.diemCuoi)), ''), ck.diemCuoi) AS diemCuoi,
        dh.loaiCuoc,
        dh.maCuoc,
        dh.maHopDong,
        dh.orderIdXanhSm,
        dh.maCuocVnpay,
        ISNULL(dh.isTruCuoc, 0) AS isTruCuoc,
        ttLinked.linkedTraTruocId,
        ttLinked.linkedMaGiaoDich,
        ttLinked.linkedSoThe,
        ttLinked.linkedDichVu,
        ttLinked.linkedIsHopLe,
        CASE
          WHEN ttLinked.linkedTraTruocId IS NOT NULL OR dh.loaiCuoc = N'Trả sau' OR dh.loaiCuoc = N'Trả trước' THEN 1
          ELSE 0
        END AS isDaChonTraTruoc,
        CASE
          WHEN @txTime IS NOT NULL AND COALESCE(dh.ckKetThuc, ck.ckKetThuc, dh.ketThuc) IS NOT NULL
          THEN DATEDIFF(MINUTE, COALESCE(dh.ckKetThuc, ck.ckKetThuc, dh.ketThuc), @txTime)
          ELSE NULL
        END AS phutLechKetThuc,
        CASE
          WHEN @txTime IS NOT NULL AND COALESCE(dh.ckBatDau, ck.ckBatDau, dh.batDau) IS NOT NULL
          THEN ABS(DATEDIFF(MINUTE, COALESCE(dh.ckKetThuc, ck.ckKetThuc, dh.ketThuc, dh.batDau), @txTime))
          ELSE 999999
        END AS absPhutLech
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
      OUTER APPLY (
        SELECT TOP 1
          tt.id AS linkedTraTruocId,
          tt.maGiaoDich AS linkedMaGiaoDich,
          tt.soThe AS linkedSoThe,
          tt.dichVu AS linkedDichVu,
          tt.isHopLe AS linkedIsHopLe
        FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau] tt WITH (NOLOCK)
        WHERE tt.cuocDongHoId = dh.id
        ORDER BY tt.id DESC
      ) ttLinked
      OUTER APPLY (
        SELECT TOP 1
          c.thoiGianCho,
          c.thucThu,
          c.batDau AS ckBatDau,
          c.ketThuc AS ckKetThuc,
          c.diemDau,
          c.diemCuoi
        FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] c WITH (NOLOCK, INDEX(IX_SoLieuCuocKhachChot_Ca_SoHieu_Perf))
        WHERE c.isLatest = 1
          AND c.ngayDoiSoat = TRY_CAST(dh.caDoiSoat AS DATE)
          AND c.cleanSoHieu = dh.cleanSoHieu
          AND ABS(DATEDIFF(MINUTE, dh.batDau, c.batDau)) <= 45
        ORDER BY ABS(DATEDIFF(MINUTE, dh.ketThuc, c.ketThuc)) ASC
      ) ck
      WHERE ${vehicleCondDh}
        AND ${shiftCondDh}
        AND ISNULL(dh.isTruCuoc, 0) = 0
      ORDER BY
        COALESCE(dh.ckBatDau, ck.ckBatDau, dh.batDau) ASC,
        dh.id ASC
    `;

    const dhRes = await req.query(dhSql);
    let trips = dhRes.recordset || [];
    let source = 'duLieuCuocDongHo';

    // Nếu chưa import Cuốc Xe Đồng Hồ (Tab 3), fallback lấy từ Số Liệu Cuốc Khách Chốt (Tab 1)
    if (trips.length === 0) {
      const vehicleCondCk = `(
        (@cleanBks <> '' AND REPLACE(REPLACE(REPLACE(ISNULL(c.bienKiemSoat, ''), '-', ''), '.', ''), ' ', '') = @cleanBks)
        OR (@soTai <> '' AND (
          c.soHieu = @soTai
          OR c.soHieu = REPLACE(@soTai, 'CM', '')
          OR 'CM' + c.soHieu = @soTai
        ))
      )`;
      const shiftCondCk =
        startWindow && endWindow
          ? `(c.batDau >= @startWindow AND c.batDau < @endWindow)`
          : '1=1';

      const ckSql = `
        SELECT TOP 100
          c.id,
          c.soHieu AS soTai,
          c.bienKiemSoat,
          c.batDau,
          c.ketThuc,
          ISNULL(c.kmCoKhach, 0) AS kmCoKhach,
          ISNULL(c.tongKm, 0) AS tongKm,
          ISNULL(c.thanhTien, 0) AS thanhTien,
          ISNULL(c.thucThu, 0) AS thucThu,
          ISNULL(c.thoiGianCho, 0) AS thoiGianCho,
          c.diemDau,
          c.diemCuoi,
          c.hinhThucThanhToan AS loaiCuoc,
          CASE
            WHEN @txTime IS NOT NULL AND c.ketThuc IS NOT NULL
            THEN DATEDIFF(MINUTE, c.ketThuc, @txTime)
            ELSE NULL
          END AS phutLechKetThuc,
          CASE
            WHEN @txTime IS NOT NULL AND c.ketThuc IS NOT NULL
            THEN ABS(DATEDIFF(MINUTE, c.ketThuc, @txTime))
            ELSE 999999
          END AS absPhutLech
        FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] c WITH (NOLOCK)
        WHERE c.isLatest = 1
          AND ${vehicleCondCk}
          AND ${shiftCondCk}
        ORDER BY c.batDau ASC, c.id ASC
      `;
      const ckRes = await req.query(ckSql);
      trips = ckRes.recordset || [];
      source = 'soLieuCuocKhachChot';
    }

    return NextResponse.json({
      success: true,
      trips,
      source,
      targetCa,
    });
  } catch (error: any) {
    console.error('Error in GET /api/checker/tra-truoc-tra-sau:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi tải danh sách cuốc xe trong ca' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const body = await request.json();
    const pool = await getDbPool();

    // Đảm bảo các cột mới tồn tại trong bảng duLieuTraTruocTraSau
    await pool.request().query(`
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
      IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'loaiThe')
        ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD loaiThe VARCHAR(20) NULL;
      IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'cuocDongHoId')
        ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD cuocDongHoId INT NULL;
      IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'phanLoaiCuoc')
        ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD phanLoaiCuoc NVARCHAR(50) NOT NULL DEFAULT N'Cuốc thường';
      IF EXISTS (SELECT * FROM [data-checker].sys.tables WHERE name = 'congNoPhieuTraSau')
      BEGIN
        IF NOT EXISTS (SELECT * FROM [data-checker].sys.columns WHERE object_id = OBJECT_ID('[data-checker].[dbo].[congNoPhieuTraSau]') AND name = 'phanLoaiCuoc')
          ALTER TABLE [data-checker].[dbo].[congNoPhieuTraSau] ADD phanLoaiCuoc NVARCHAR(50) NOT NULL DEFAULT N'Cuốc thường';
      END
    `);

    // 1. THÊM MỚI DÒNG THỦ CÔNG (action === 'CREATE')
    if (body.action === 'CREATE') {
      const soTai = String(body.soTai || '').trim().toUpperCase();
      let bienKiemSoat = String(body.bienKiemSoat || body.soXe || '').trim().toUpperCase();
      const soTien = Number(String(body.soTien ?? 0).replace(/[^\d.-]/g, '')) || 0;
      const dichVu = String(body.dichVu || 'Trả sau').trim() || 'Trả sau';
      const isTraTruoc =
        dichVu.toLowerCase().includes('trả trước') || dichVu.toLowerCase().includes('tra truoc');

      if (!soTai && !bienKiemSoat) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập Số tài hoặc Số xe (Biển kiểm soát)!' },
          { status: 400 }
        );
      }
      if (soTien <= 0) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập Số tiền hợp lệ (> 0)!' },
          { status: 400 }
        );
      }

      const isHopLe =
        body.isHopLe !== undefined && body.isHopLe !== null
          ? Boolean(body.isHopLe)
          : isTraTruoc;
      const diemDi = String(body.diemDi || '').trim();
      const diemDen = String(body.diemDen || '').trim();

      if (!isTraTruoc && isHopLe && (!diemDi || !diemDen)) {
        return NextResponse.json(
          {
            success: false,
            error: 'Giao dịch Trả sau ở trạng thái Hợp lệ bắt buộc phải có Điểm đi và Điểm đến!',
          },
          { status: 400 }
        );
      }

      const maGiaoDich = String(body.maGiaoDich || '').trim();
      const kieuThanhToan = String(body.kieuThanhToan || 'Lái xe chủ động').trim() || 'Lái xe chủ động';
      const tkThanhToan = String(body.tkThanhToan || '').trim();
      const soThe = String(body.soThe || '').trim();
      let hoTenLaiXe = String(body.hoTenLaiXe || '').trim();
      let maLaiXe = normalizeDriverCode(body.maLaiXe);
      const ghiChu = String(body.ghiChu || '').trim();
      let khuVuc = String(body.khuVuc || '').trim();

      let thoiDiemGiaoDich: Date = new Date();
      if (body.thoiDiemGiaoDich) {
        const parsed = new Date(body.thoiDiemGiaoDich);
        if (!isNaN(parsed.getTime())) {
          thoiDiemGiaoDich = parsed;
        }
      }
      const caDoiSoat =
        String(body.caDoiSoat || body.ngayDoiSoat || '').trim() ||
        getShiftDateStr(thoiDiemGiaoDich);

      // Tự động tra cứu BKS từ bảng phương tiện nếu chỉ nhập Số tài (hoặc ngược lại)
      const ptReq = pool.request();
      ptReq.input('soTai', sql.NVarChar(50), soTai);
      ptReq.input('cleanBks', sql.NVarChar(50), bienKiemSoat.replace(/[-.\s]/g, ''));
      const ptRes = await ptReq.query(`
        SELECT TOP 1 soTai, bienKiemSoat
        FROM [qlpt-namthang].[dbo].[phuongTien] WITH (NOLOCK)
        WHERE (@soTai <> '' AND (soTai = @soTai OR soTai = REPLACE(@soTai, 'CM', '') OR vehicleCode = @soTai))
           OR (@cleanBks <> '' AND REPLACE(REPLACE(REPLACE(ISNULL(bienKiemSoat, ''), '-', ''), '.', ''), ' ', '') = @cleanBks)
      `);
      const ptRow = ptRes.recordset?.[0];
      const finalSoTai = soTai || ptRow?.soTai || '';
      if (!bienKiemSoat && ptRow?.bienKiemSoat) {
        bienKiemSoat = ptRow.bienKiemSoat;
      }
      if (!khuVuc) {
        if (finalSoTai.startsWith('PQ')) khuVuc = 'Phú Quốc';
        else if (finalSoTai.startsWith('CM')) khuVuc = 'Cà Mau';
        else if (finalSoTai.startsWith('RG') || finalSoTai.startsWith('KG') || finalSoTai.startsWith('TH')) khuVuc = 'Rạch Giá';
        else if (finalSoTai.startsWith('AG')) khuVuc = 'An Giang';
        else if (finalSoTai.startsWith('VL')) khuVuc = 'Vĩnh Long';
        else if (finalSoTai.startsWith('CT')) khuVuc = 'Cần Thơ';
        else if (finalSoTai.startsWith('BL')) khuVuc = 'Bạc Liêu';
        else if (finalSoTai.startsWith('ST')) khuVuc = 'Sóc Trăng';
        else if (finalSoTai.startsWith('HG')) khuVuc = 'Hậu Giang';
      }

      // Kiểm tra phân loại Xe Checker / Xe Không Checker (Mục 44 - dò theo cả BKS và Số tài thuộc công ty)
      const { getKhongCheckerSet, isVehicleKhongChecker } = await import('@/lib/tongHopDoanhThuService');
      const viewerCongTyId = auth && !auth.isAdmin ? auth.congTyId : null;
      const khongCheckerSet = await getKhongCheckerSet(pool, viewerCongTyId);
      const isKhongChecker = isVehicleKhongChecker(
        khongCheckerSet,
        bienKiemSoat,
        finalSoTai,
        viewerCongTyId
      );
      const loaiChecker = isKhongChecker ? 'Không Checker' : 'Checker';

      // Đối chiếu Mã số QRCode (4 số cuối) hoặc Mã số Giấy (theo dải số) với Khai báo Thẻ / Phiếu đối tác
      const loaiThe = String(body.loaiThe || 'QRCODE').trim().toUpperCase() === 'GIAY' ? 'GIAY' : 'QRCODE';
      let congTyDoiTacId: number | null = body.congTyDoiTacId ? Number(body.congTyDoiTacId) : null;
      let tenCongTyDoiTac: string | null = body.tenCongTyDoiTac ? String(body.tenCongTyDoiTac).trim() : null;
      let tenKhachSan: string | null = body.tenKhachSan ? String(body.tenKhachSan).trim() : null;

      const cleanCard = soThe.replace(/\s+/g, '');
      if (loaiThe === 'GIAY') {
        const soPhieuNum = parseInt(cleanCard.replace(/[^\d]/g, ''), 10);
        if (!isNaN(soPhieuNum) && soPhieuNum > 0) {
          const giayReq = pool.request();
          giayReq.input('soPhieu', sql.Int, soPhieuNum);
          const giayRes = await giayReq.query(`
            SELECT TOP 1
              the.congTyDoiTacId,
              cty.tenCongTyDoiTac,
              cty.tenKhachSan
            FROM [data-checker].[dbo].[congNoTheDoiTac] the WITH (NOLOCK)
            INNER JOIN [data-checker].[dbo].[congNoCongTyDoiTac] cty WITH (NOLOCK)
              ON cty.id = the.congTyDoiTacId AND cty.isActive = 1
            WHERE the.isActive = 1
              AND the.loaiThe = 'GIAY'
              AND the.tuSo <= @soPhieu
              AND the.denSo >= @soPhieu
            ORDER BY the.id DESC
          `);
          const giayRow = giayRes.recordset?.[0];
          if (giayRow) {
            congTyDoiTacId = Number(giayRow.congTyDoiTacId);
            tenCongTyDoiTac = giayRow.tenCongTyDoiTac || null;
            tenKhachSan = giayRow.tenKhachSan || null;
          }
        }
      } else {
        const last4Digits = cleanCard.length >= 4 ? cleanCard.slice(-4) : cleanCard;
        if (last4Digits) {
          const qrReq = pool.request();
          qrReq.input('maSoQr', sql.NVarChar(20), last4Digits);
          const qrRes = await qrReq.query(`
            SELECT TOP 1
              the.congTyDoiTacId,
              cty.tenCongTyDoiTac,
              cty.tenKhachSan
            FROM [data-checker].[dbo].[congNoTheDoiTac] the WITH (NOLOCK)
            INNER JOIN [data-checker].[dbo].[congNoCongTyDoiTac] cty WITH (NOLOCK)
              ON cty.id = the.congTyDoiTacId AND cty.isActive = 1
            WHERE the.isActive = 1
              AND the.loaiThe = 'QRCODE'
              AND LTRIM(RTRIM(the.maSoQr)) = @maSoQr
            ORDER BY the.id DESC
          `);
          const qrRow = qrRes.recordset?.[0];
          if (qrRow) {
            congTyDoiTacId = Number(qrRow.congTyDoiTacId);
            tenCongTyDoiTac = qrRow.tenCongTyDoiTac || null;
            tenKhachSan = qrRow.tenKhachSan || null;
          }
        }
      }

      const nguoiTao = auth?.user?.tenDangNhap || auth?.user?.hoTen || 'Checker';
      const nguoiDuyet = isHopLe ? (auth?.user?.hoTen || auth?.user?.tenDangNhap || 'Checker') : null;
      const rawPlcCreate = String(body.phanLoaiCuoc || '').trim();
      const phanLoaiCuoc =
        rawPlcCreate === 'Cuốc hành lý'
          ? 'Cuốc hành lý'
          : rawPlcCreate === 'Cuốc hành khách'
          ? 'Cuốc hành khách'
          : 'Cuốc thường';

      const insReq = pool.request();
      insReq.input('maGiaoDich', sql.NVarChar(100), maGiaoDich || null);
      insReq.input('kieuThanhToan', sql.NVarChar(150), kieuThanhToan);
      insReq.input('tkThanhToan', sql.NVarChar(100), tkThanhToan || null);
      insReq.input('soThe', sql.NVarChar(100), soThe || null);
      insReq.input('loaiThe', sql.VarChar(20), loaiThe);
      insReq.input('congTyDoiTacId', sql.Int, congTyDoiTacId);
      insReq.input('tenCongTyDoiTac', sql.NVarChar(255), tenCongTyDoiTac);
      insReq.input('tenKhachSan', sql.NVarChar(255), tenKhachSan);
      insReq.input('soTai', sql.NVarChar(50), finalSoTai || null);
      insReq.input('bienKiemSoat', sql.NVarChar(50), bienKiemSoat || null);
      insReq.input('hoTenLaiXe', sql.NVarChar(150), hoTenLaiXe || null);
      insReq.input('maLaiXe', sql.NVarChar(50), maLaiXe || null);
      insReq.input('soTien', sql.Decimal(18, 2), soTien);
      insReq.input('dichVu', sql.NVarChar(100), dichVu);
      insReq.input('ghiChu', sql.NVarChar(500), ghiChu || null);
      insReq.input('phanLoaiCuoc', sql.NVarChar(50), phanLoaiCuoc);
      insReq.input('thoiDiemGiaoDich', sql.DateTime, thoiDiemGiaoDich);
      insReq.input('loaiChecker', sql.NVarChar(50), loaiChecker);
      insReq.input('isHopLe', sql.Bit, isHopLe ? 1 : 0);
      insReq.input('trangThaiHopLe', sql.NVarChar(50), isHopLe ? 'Hợp lệ' : 'Không hợp lệ');
      insReq.input('diemDi', sql.NVarChar(255), diemDi || null);
      insReq.input('diemDen', sql.NVarChar(255), diemDen || null);
      insReq.input('nguoiDuyet', sql.NVarChar(100), nguoiDuyet);
      insReq.input('khuVuc', sql.NVarChar(100), khuVuc || null);
      insReq.input('caDoiSoat', sql.VarChar(20), caDoiSoat);
      insReq.input('nguoiTao', sql.NVarChar(100), nguoiTao);

      const insRes = await insReq.query(`
        DECLARE @nextStt INT = ISNULL((
          SELECT MAX(stt)
          FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau] WITH (NOLOCK)
          WHERE caDoiSoat = @caDoiSoat
        ), 0) + 1;

        INSERT INTO [checker-namthang].[dbo].[duLieuTraTruocTraSau] (
          stt, maGiaoDich, kieuThanhToan, tkThanhToan, soThe, loaiThe,
          congTyDoiTacId, tenCongTyDoiTac, tenKhachSan,
          soTai, bienKiemSoat, hoTenLaiXe, maLaiXe,
          soTien, dichVu, ghiChu, phanLoaiCuoc, thoiDiemGiaoDich,
          loaiChecker, isHopLe, trangThaiHopLe, diemDi, diemDen,
          nguoiDuyet, thoiGianDuyet,
          khuVuc, caDoiSoat, nguoiTao
        )
        OUTPUT INSERTED.*
        VALUES (
          @nextStt, @maGiaoDich, @kieuThanhToan, @tkThanhToan, @soThe, @loaiThe,
          @congTyDoiTacId, @tenCongTyDoiTac, @tenKhachSan,
          @soTai, @bienKiemSoat, @hoTenLaiXe, @maLaiXe,
          @soTien, @dichVu, @ghiChu, @phanLoaiCuoc, @thoiDiemGiaoDich,
          @loaiChecker, @isHopLe, @trangThaiHopLe, @diemDi, @diemDen,
          @nguoiDuyet, CASE WHEN @isHopLe = 1 THEN GETDATE() ELSE NULL END,
          @khuVuc, @caDoiSoat, @nguoiTao
        );
      `);

      invalidateShiftWorksCache();
      return NextResponse.json({
        success: true,
        record: insRes.recordset?.[0] || null,
        message: `Đã thêm mới giao dịch ${dichVu} cho xe ${finalSoTai || bienKiemSoat} thành công!`,
      });
    }

    // 2. XÓA DÒNG GIAO DỊCH TRẢ TRƯỚC / TRẢ SAU (action === 'DELETE')
    const rawIds = Array.isArray(body.ids) ? body.ids : body.id ? [body.id] : [];
    const ids = rawIds
      .map((id: any) => Number(id))
      .filter((id: number) => Number.isFinite(id) && id > 0);

    if (body.action === 'DELETE') {
      if (ids.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng chọn ít nhất 1 dòng giao dịch để xóa!' },
          { status: 400 }
        );
      }

      const delReq = pool.request();
      delReq.input('jsonIds', sql.NVarChar(sql.MAX), JSON.stringify(ids));

      const delRes = await delReq.query(`
        -- 1. Giải phóng cuốc đồng hồ đã gắn với các giao dịch sắp xóa (nếu có)
        UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
        SET loaiCuoc = N'Cuốc lẻ'
        WHERE id IN (
          SELECT cuocDongHoId
          FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau] WITH (NOLOCK)
          WHERE id IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(@jsonIds))
            AND cuocDongHoId IS NOT NULL
        ) AND (loaiCuoc = N'Trả sau' OR loaiCuoc = N'Trả trước');

        -- 2. Xóa các dòng giao dịch Trả trước / Trả sau
        DELETE FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau]
        WHERE id IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(@jsonIds));
      `);

      const deletedCount = delRes.rowsAffected?.[1] ?? delRes.rowsAffected?.[0] ?? ids.length;
      invalidateShiftWorksCache();

      return NextResponse.json({
        success: true,
        deleted: deletedCount,
        message: `Đã xóa ${deletedCount} dòng giao dịch Trả trước / Trả sau!`,
      });
    }

    // 2.5. SỬA SỐ TIỀN GIAO DỊCH TRẢ TRƯỚC / TRẢ SAU
    if (body.action === 'UPDATE_SO_TIEN') {
      const targetId = Number(body.id || ids[0]);
      const soTien = Number(String(body.soTien ?? 0).replace(/[^\d.-]/g, '')) || 0;
      const ghiChu = body.ghiChu !== undefined ? String(body.ghiChu || '').trim() : undefined;

      if (!targetId || !Number.isFinite(targetId) || targetId <= 0) {
        return NextResponse.json(
          { success: false, error: 'Thiếu ID giao dịch cần sửa số tiền!' },
          { status: 400 }
        );
      }
      if (soTien <= 0) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng nhập Số tiền lớn hơn 0!' },
          { status: 400 }
        );
      }

      const nguoiSua = auth?.user?.hoTen || auth?.user?.tenDangNhap || 'Checker';
      const uReq = pool.request();
      uReq.input('id', sql.Int, targetId);
      uReq.input('soTien', sql.Decimal(18, 2), soTien);
      uReq.input('nguoiDuyet', sql.NVarChar(100), nguoiSua);
      if (ghiChu !== undefined) {
        uReq.input('ghiChu', sql.NVarChar(500), ghiChu || null);
      }

      await uReq.query(`
        UPDATE [checker-namthang].[dbo].[duLieuTraTruocTraSau]
        SET soTien = @soTien,
            ${ghiChu !== undefined ? 'ghiChu = @ghiChu,' : ''}
            nguoiDuyet = @nguoiDuyet,
            thoiGianDuyet = GETDATE()
        WHERE id = @id;
      `);

      invalidateShiftWorksCache();

      return NextResponse.json({
        success: true,
        message: `Đã cập nhật số tiền giao dịch thành ${soTien.toLocaleString('vi-VN')} đ!`,
      });
    }

    // 2.6. PHÂN LOẠI CUỐC HÀNH LÝ / CUỐC THƯỜNG (action === 'UPDATE_PHAN_LOAI_CUOC')
    if (body.action === 'UPDATE_PHAN_LOAI_CUOC') {
      if (ids.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng chọn ít nhất 1 giao dịch để phân loại cuốc!' },
          { status: 400 }
        );
      }
      const rawPlcCreate = String(body.phanLoaiCuoc || '').trim();
      const phanLoaiCuoc =
        rawPlcCreate === 'Cuốc hành lý'
          ? 'Cuốc hành lý'
          : rawPlcCreate === 'Cuốc hành khách'
          ? 'Cuốc hành khách'
          : 'Cuốc thường';

      const plReq = pool.request();
      plReq.input('jsonIds', sql.NVarChar(sql.MAX), JSON.stringify(ids));
      plReq.input('phanLoaiCuoc', sql.NVarChar(50), phanLoaiCuoc);

      await plReq.query(`
        UPDATE [checker-namthang].[dbo].[duLieuTraTruocTraSau]
        SET phanLoaiCuoc = @phanLoaiCuoc
        WHERE id IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(@jsonIds));

        IF EXISTS (SELECT * FROM [data-checker].sys.tables WHERE name = 'congNoPhieuTraSau')
        BEGIN
          UPDATE [data-checker].[dbo].[congNoPhieuTraSau]
          SET phanLoaiCuoc = @phanLoaiCuoc
          WHERE traTruocTraSauId IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(@jsonIds));
        END
      `);

      invalidateShiftWorksCache();
      return NextResponse.json({
        success: true,
        phanLoaiCuoc,
        message: `Đã chuyển ${ids.length} giao dịch sang "${phanLoaiCuoc}"!`,
      });
    }

    // 3. CHUYỂN TRẠNG THÁI HỢP LỆ / KHÔNG HỢP LỆ
    if (ids.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng chọn ít nhất 1 giao dịch để chuyển trạng thái!' },
        { status: 400 }
      );
    }

    const isHopLe =
      body.action === 'HOP_LE' ||
      body.isHopLe === true ||
      body.isHopLe === 1 ||
      body.trangThaiHopLe === 'Hợp lệ';

    const diemDi = String(body.diemDi || '').trim();
    const diemDen = String(body.diemDen || '').trim();

    if (isHopLe && (!diemDi || !diemDen)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Khi chuyển sang trạng thái Hợp lệ, bắt buộc phải điền đầy đủ Điểm đi và Điểm đến!',
        },
        { status: 400 }
      );
    }

    const nguoiDuyet = auth?.user?.hoTen || auth?.user?.tenDangNhap || body.nguoiDuyet || 'Checker';
    const rawCuocDongHoId = body.cuocDongHoId != null ? Number(body.cuocDongHoId) : null;
    const cuocDongHoId =
      rawCuocDongHoId && Number.isFinite(rawCuocDongHoId) && rawCuocDongHoId > 0
        ? rawCuocDongHoId
        : null;

    // Kiểm tra xem cuốc xe này trước đó đã được chọn cho giao dịch trả trước / trả sau khác chưa
    if (isHopLe && cuocDongHoId) {
      const checkReq = pool.request();
      checkReq.input('cuocDongHoId', sql.Int, cuocDongHoId);
      checkReq.input('jsonIds', sql.NVarChar(sql.MAX), JSON.stringify(ids));
      const checkRes = await checkReq.query(`
        SELECT TOP 1 id, maGiaoDich, soThe, dichVu
        FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau] WITH (NOLOCK)
        WHERE cuocDongHoId = @cuocDongHoId
          AND id NOT IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(@jsonIds))
      `);
      if (checkRes.recordset && checkRes.recordset.length > 0) {
        const conflict = checkRes.recordset[0];
        return NextResponse.json(
          {
            success: false,
            error: `Cuốc xe đồng hồ này trước đó đã được chọn cho giao dịch ${conflict.dichVu || 'Trả sau'} #${conflict.maGiaoDich || conflict.id} (Thẻ: ${conflict.soThe || '—'}). Không thể chọn lại!`,
          },
          { status: 400 }
        );
      }
    }

    const updReq = pool.request();
    updReq.input('jsonIds', sql.NVarChar(sql.MAX), JSON.stringify(ids));
    updReq.input('isHopLe', sql.Bit, isHopLe ? 1 : 0);
    updReq.input('trangThaiHopLe', sql.NVarChar(50), isHopLe ? 'Hợp lệ' : 'Không hợp lệ');
    updReq.input('diemDi', sql.NVarChar(255), isHopLe ? diemDi : null);
    updReq.input('diemDen', sql.NVarChar(255), isHopLe ? diemDen : null);
    updReq.input('cuocDongHoId', sql.Int, isHopLe ? cuocDongHoId : null);
    updReq.input('nguoiDuyet', sql.NVarChar(100), nguoiDuyet);

    const customSoTien =
      ids.length === 1 && body.soTien != null && Number(String(body.soTien).replace(/[^\d.-]/g, '')) > 0
        ? Number(String(body.soTien).replace(/[^\d.-]/g, ''))
        : null;
    if (customSoTien !== null) {
      updReq.input('customSoTien', sql.Decimal(18, 2), customSoTien);
    }
    const customGhiChu =
      body.ghiChu !== undefined && String(body.ghiChu).trim() !== ''
        ? String(body.ghiChu).trim()
        : null;
    if (customGhiChu !== null) {
      updReq.input('customGhiChu', sql.NVarChar(500), customGhiChu);
    }
    const rawCustomPlc = body.phanLoaiCuoc !== undefined ? String(body.phanLoaiCuoc).trim() : '';
    const customPhanLoaiCuoc =
      rawCustomPlc !== ''
        ? rawCustomPlc === 'Cuốc hành lý'
          ? 'Cuốc hành lý'
          : rawCustomPlc === 'Cuốc hành khách'
          ? 'Cuốc hành khách'
          : 'Cuốc thường'
        : null;
    if (customPhanLoaiCuoc !== null) {
      updReq.input('customPhanLoaiCuoc', sql.NVarChar(50), customPhanLoaiCuoc);
    }

    const result = await updReq.query(`
      -- 1. Nếu chuyển sang Không hợp lệ hoặc đổi sang cuốc khác, giải phóng cuốc đồng hồ cũ
      UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
      SET loaiCuoc = N'Cuốc lẻ'
      WHERE id IN (
        SELECT cuocDongHoId FROM [checker-namthang].[dbo].[duLieuTraTruocTraSau]
        WHERE id IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(@jsonIds))
          AND cuocDongHoId IS NOT NULL
          AND (@isHopLe = 0 OR @cuocDongHoId IS NULL OR cuocDongHoId <> @cuocDongHoId)
      ) AND (loaiCuoc = N'Trả sau' OR loaiCuoc = N'Trả trước');

      -- 2. Cập nhật bảng dữ liệu Trả trước / Trả sau
      UPDATE [checker-namthang].[dbo].[duLieuTraTruocTraSau]
      SET
        isHopLe = @isHopLe,
        trangThaiHopLe = @trangThaiHopLe,
        diemDi = @diemDi,
        diemDen = @diemDen,
        ${customSoTien !== null ? 'soTien = @customSoTien,' : ''}
        ${customGhiChu !== null ? 'ghiChu = @customGhiChu,' : ''}
        ${customPhanLoaiCuoc !== null ? 'phanLoaiCuoc = @customPhanLoaiCuoc,' : ''}
        cuocDongHoId = CASE WHEN @isHopLe = 1 THEN @cuocDongHoId ELSE NULL END,
        nguoiDuyet = @nguoiDuyet,
        thoiGianDuyet = GETDATE()
      WHERE id IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(@jsonIds));

      ${
        customPhanLoaiCuoc !== null
          ? `
      IF EXISTS (SELECT * FROM [data-checker].sys.tables WHERE name = 'congNoPhieuTraSau')
      BEGIN
        UPDATE [data-checker].[dbo].[congNoPhieuTraSau]
        SET phanLoaiCuoc = @customPhanLoaiCuoc
        WHERE traTruocTraSauId IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(@jsonIds));
      END`
          : ''
      }

      -- 3. Nếu là hợp lệ và có cuốc đồng hồ mới, đánh dấu loại cuốc là Trả sau
      IF @isHopLe = 1 AND @cuocDongHoId IS NOT NULL
      BEGIN
        UPDATE [checker-namthang].[dbo].[duLieuCuocDongHo]
        SET loaiCuoc = N'Trả sau'
        WHERE id = @cuocDongHoId;
      END
    `);

    const affected = result.rowsAffected?.[0] || ids.length;
    invalidateShiftWorksCache();

    return NextResponse.json({
      success: true,
      affected,
      message: isHopLe
        ? `Đã chuyển ${affected} giao dịch sang trạng thái HỢP LỆ (Lộ trình: ${diemDi} -> ${diemDen})!`
        : `Đã chuyển ${affected} giao dịch về trạng thái KHÔNG HỢP LỆ!`,
    });
  } catch (error: any) {
    console.error('Error in POST /api/checker/tra-truoc-tra-sau:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi cập nhật trạng thái giao dịch' },
      { status: 500 }
    );
  }
}

