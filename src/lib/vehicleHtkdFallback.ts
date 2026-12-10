import sql from 'mssql';

export interface VehicleBusinessFallbackEntry {
  hinhThucKinhDoanh: string | null;
  loaiHinhHopTac: string | null;
  hinhThucLuong: string | null;
}

export interface VehicleHtkdFallbackLookup {
  resolveHtkd: (rawHtkd: any, soHieu?: any, bienSo?: any) => string;
  resolveLhht: (rawLhht: any, soHieu?: any, bienSo?: any) => string;
  resolveHtl: (rawHtl: any, soHieu?: any, bienSo?: any) => string;
}

function normalizeCleanBks(val: any): string {
  if (!val) return '';
  const s = String(val)
    .trim()
    .toUpperCase()
    .replace(/[-.\s]/g, '');
  if (!s || s === '—' || s === '-' || s === 'NULL' || s === 'UNDEFINED') return '';
  return s;
}

function normalizeCleanSoTai(val: any): string {
  if (!val) return '';
  const s = String(val).trim().toUpperCase();
  if (!s || s === '—' || s === '-' || s === 'NULL' || s === 'UNDEFINED') return '';
  return s;
}

function cleanNonEmptyText(val: any): string {
  if (val === null || val === undefined) return '';
  const s = String(val).trim();
  if (!s || s === '—' || s === '-' || s.toLowerCase() === 'null' || s.toLowerCase() === 'undefined') {
    return '';
  }
  return s;
}

const LEGACY_DEFAULT_LOOKUP: VehicleHtkdFallbackLookup = {
  resolveHtkd: (rawHtkd: any) => cleanNonEmptyText(rawHtkd) || 'Taxi điện',
  resolveLhht: (rawLhht: any) => cleanNonEmptyText(rawLhht) || 'Xe Công ty',
  resolveHtl: (rawHtl: any) => cleanNonEmptyText(rawHtl) || 'Lương ngày',
};

const fallbackCache = new Map<
  string,
  { expiresAt: number; lookup: VehicleHtkdFallbackLookup }
>();

/**
 * Tra cứu fallback Hình thức kinh doanh / Loại hình hợp tác / Hình thức lương cho các ca >= 2026-12-10
 * khi xe chưa kịp khai báo dòng 'Lên ca' trong #ActiveShifts:
 *   1. Nhật ký ca xe gần nhất của xe đó (nhatKyCaXe, kể cả bản ghi Xuống ca hoặc Lên ca liền trước),
 *      trừ khi Hợp đồng phương tiện đang kinh doanh có ngayBatDauKinhDoanh mới hơn.
 *   2. Hợp đồng phương tiện đang hiệu lực ([qlpt-namthang].[dbo].[hopDongPhuongTien] có trangThaiKinhDoanh = N'Đang kinh doanh').
 *   3. Mặc định 'Taxi điện' nếu cả 2 nguồn trên đều trống.
 * Đối với các ca < 2026-12-10: giữ nguyên 100% logic cũ (trả về LEGACY_DEFAULT_LOOKUP).
 */
export async function getVehicleHtkdFallbackLookup(
  pool: sql.ConnectionPool,
  ngayDoiSoat: string | null | undefined,
  endWindow?: Date | null
): Promise<VehicleHtkdFallbackLookup> {
  const cleanNgay = String(ngayDoiSoat || '').trim().slice(0, 10);
  if (!cleanNgay || cleanNgay < '2026-12-10') {
    return LEGACY_DEFAULT_LOOKUP;
  }

  const cacheKey = `${cleanNgay}|${endWindow ? endWindow.toISOString() : 'NO_END'}`;
  const now = Date.now();
  const cached = fallbackCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.lookup;
  }

  try {
    let effectiveEnd = endWindow || null;
    if (!effectiveEnd && /^\d{4}-\d{2}-\d{2}$/.test(cleanNgay)) {
      const nextDayMs = new Date(`${cleanNgay}T00:00:00Z`).getTime() + 24 * 3600 * 1000;
      const nextDayStr = new Date(nextDayMs).toISOString().slice(0, 10);
      effectiveEnd = new Date(`${nextDayStr} 05:00:00`);
    }

    const req = pool.request();
    req.input('endWindow', sql.DateTime, effectiveEnd);

    const res = await req.query(`
      ;WITH LatestNk AS (
        SELECT
          nk.phuongTienId,
          nk.thoiGianBatDau,
          NULLIF(LTRIM(RTRIM(nk.hinhThucKinhDoanh)), N'') AS hinhThucKinhDoanh,
          NULLIF(LTRIM(RTRIM(nk.loaiHinhHopTac)), N'') AS loaiHinhHopTac,
          NULLIF(LTRIM(RTRIM(nk.hinhThucLuong)), N'') AS hinhThucLuong,
          ROW_NUMBER() OVER (
            PARTITION BY nk.phuongTienId
            ORDER BY nk.thoiGianBatDau DESC, nk.id DESC
          ) AS rn
        FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK)
        WHERE nk.ngayXoa IS NULL
          AND nk.hinhThucKinhDoanh IS NOT NULL
          AND LTRIM(RTRIM(nk.hinhThucKinhDoanh)) <> N''
          AND (@endWindow IS NULL OR nk.thoiGianBatDau < @endWindow)
      ),
      LatestNkLuong AS (
        SELECT
          nk.phuongTienId,
          NULLIF(LTRIM(RTRIM(nk.hinhThucLuong)), N'') AS hinhThucLuong,
          ROW_NUMBER() OVER (
            PARTITION BY nk.phuongTienId
            ORDER BY nk.thoiGianBatDau DESC, nk.id DESC
          ) AS rn
        FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK)
        WHERE nk.ngayXoa IS NULL
          AND nk.hinhThucLuong IS NOT NULL
          AND LTRIM(RTRIM(nk.hinhThucLuong)) <> N''
          AND (@endWindow IS NULL OR nk.thoiGianBatDau < @endWindow)
      ),
      ActiveHdpt AS (
        SELECT
          hd.phuongTienId,
          hd.trangThaiKinhDoanh,
          hd.ngayBatDauKinhDoanh,
          NULLIF(LTRIM(RTRIM(hd.soTai)), N'') AS hdSoTai,
          NULLIF(LTRIM(RTRIM(hd.hinhThucKinhDoanh)), N'') AS hinhThucKinhDoanh,
          NULLIF(LTRIM(RTRIM(hd.loaiHinhHopTac)), N'') AS loaiHinhHopTac,
          ROW_NUMBER() OVER (
            PARTITION BY hd.phuongTienId
            ORDER BY
              CASE WHEN hd.trangThaiKinhDoanh = N'Đang kinh doanh' THEN 0 ELSE 1 END ASC,
              hd.id DESC
          ) AS rn
        FROM [qlpt-namthang].[dbo].[hopDongPhuongTien] hd WITH (NOLOCK)
        WHERE hd.ngayXoa IS NULL
          AND (
            (hd.hinhThucKinhDoanh IS NOT NULL AND LTRIM(RTRIM(hd.hinhThucKinhDoanh)) <> N'')
            OR (hd.soTai IS NOT NULL AND LTRIM(RTRIM(hd.soTai)) <> N'')
          )
      )
      SELECT
        NULLIF(LTRIM(RTRIM(pt.soTai)), N'') AS ptSoTai,
        CASE WHEN hd.trangThaiKinhDoanh = N'Đang kinh doanh' THEN hd.hdSoTai ELSE NULL END AS activeHdSoTai,
        NULLIF(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(pt.bienKiemSoat, N''))), '-', ''), '.', ''), ' ', ''), N'') AS cleanBks,
        CASE
          WHEN hd.trangThaiKinhDoanh = N'Đang kinh doanh'
               AND hd.hinhThucKinhDoanh IS NOT NULL
               AND (nk.thoiGianBatDau IS NULL OR (hd.ngayBatDauKinhDoanh IS NOT NULL AND hd.ngayBatDauKinhDoanh > nk.thoiGianBatDau))
          THEN hd.hinhThucKinhDoanh
          ELSE COALESCE(nk.hinhThucKinhDoanh, hd.hinhThucKinhDoanh)
        END AS hinhThucKinhDoanh,
        CASE
          WHEN hd.trangThaiKinhDoanh = N'Đang kinh doanh'
               AND hd.loaiHinhHopTac IS NOT NULL
               AND (nk.thoiGianBatDau IS NULL OR (hd.ngayBatDauKinhDoanh IS NOT NULL AND hd.ngayBatDauKinhDoanh > nk.thoiGianBatDau))
          THEN hd.loaiHinhHopTac
          ELSE COALESCE(nk.loaiHinhHopTac, hd.loaiHinhHopTac)
        END AS loaiHinhHopTac,
        COALESCE(nk.hinhThucLuong, nkl.hinhThucLuong) AS hinhThucLuong
      FROM [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
      LEFT JOIN LatestNk nk ON nk.phuongTienId = pt.id AND nk.rn = 1
      LEFT JOIN LatestNkLuong nkl ON nkl.phuongTienId = pt.id AND nkl.rn = 1
      LEFT JOIN ActiveHdpt hd ON hd.phuongTienId = pt.id AND hd.rn = 1
      WHERE pt.ngayXoa IS NULL
        AND (
          COALESCE(nk.hinhThucKinhDoanh, hd.hinhThucKinhDoanh) IS NOT NULL
          OR COALESCE(nk.loaiHinhHopTac, hd.loaiHinhHopTac) IS NOT NULL
          OR COALESCE(nk.hinhThucLuong, nkl.hinhThucLuong) IS NOT NULL
        );
    `);

    const byBks = new Map<string, VehicleBusinessFallbackEntry>();
    const bySoTai = new Map<string, VehicleBusinessFallbackEntry>();

    for (const r of res.recordset || []) {
      const entry: VehicleBusinessFallbackEntry = {
        hinhThucKinhDoanh: cleanNonEmptyText(r.hinhThucKinhDoanh) || null,
        loaiHinhHopTac: cleanNonEmptyText(r.loaiHinhHopTac) || null,
        hinhThucLuong: cleanNonEmptyText(r.hinhThucLuong) || null,
      };
      const cb = normalizeCleanBks(r.cleanBks);
      if (cb) byBks.set(cb, entry);

      const stActive = normalizeCleanSoTai(r.activeHdSoTai);
      if (stActive) bySoTai.set(stActive, entry);

      const stPt = normalizeCleanSoTai(r.ptSoTai);
      if (stPt && !bySoTai.has(stPt)) bySoTai.set(stPt, entry);
    }

    const findEntry = (soHieu?: any, bienSo?: any): VehicleBusinessFallbackEntry | undefined => {
      const cb = normalizeCleanBks(bienSo);
      if (cb) {
        const hit = byBks.get(cb);
        if (hit) return hit;
      }
      const st = normalizeCleanSoTai(soHieu);
      if (st) {
        const hit = bySoTai.get(st);
        if (hit) return hit;
      }
      return undefined;
    };

    const lookup: VehicleHtkdFallbackLookup = {
      resolveHtkd: (rawHtkd: any, soHieu?: any, bienSo?: any) => {
        const direct = cleanNonEmptyText(rawHtkd);
        if (direct) return direct;
        return findEntry(soHieu, bienSo)?.hinhThucKinhDoanh || 'Taxi điện';
      },
      resolveLhht: (rawLhht: any, soHieu?: any, bienSo?: any) => {
        const direct = cleanNonEmptyText(rawLhht);
        if (direct) return direct;
        return findEntry(soHieu, bienSo)?.loaiHinhHopTac || 'Xe Công ty';
      },
      resolveHtl: (rawHtl: any, soHieu?: any, bienSo?: any) => {
        const direct = cleanNonEmptyText(rawHtl);
        if (direct) return direct;
        return findEntry(soHieu, bienSo)?.hinhThucLuong || 'Lương ngày';
      },
    };

    if (fallbackCache.size > 20) {
      fallbackCache.clear();
    }
    fallbackCache.set(cacheKey, { expiresAt: now + 15000, lookup });
    return lookup;
  } catch (err) {
    console.warn('[vehicleHtkdFallback] Error fetching vehicle business model fallback:', err);
    return LEGACY_DEFAULT_LOOKUP;
  }
}
