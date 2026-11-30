import type sql from 'mssql';

interface NodeFsSync {
  existsSync(p: string): boolean;
  readFileSync(p: string, enc: string): string;
  writeFileSync(p: string, data: string, enc: string): void;
}

let serverFs: NodeFsSync | null = null;
let syncFilePath = '';

if (typeof window === 'undefined' && typeof process !== 'undefined' && process.versions?.node) {
  try {
    const req = eval('require') as NodeRequire;
    serverFs = req('fs') as NodeFsSync;
    const osMod = req('os') as { tmpdir(): string };
    const pathMod = req('path') as { join(...parts: string[]): string };
    syncFilePath = pathMod.join(osMod.tmpdir(), 'appchecker_cluster_cache_v1.json');
  } catch {
    serverFs = null;
  }
}

interface CacheEntry<T> {
  value: T;
  freshUntil: number;
  expiresAt: number;
  version: number;
}

interface CheckerGlobalCacheState {
  dataVersion: number;
  authVersion: number;
  khongCheckerVersion: number;
  lastSyncCheckAt: number;
  schemaEnsured: boolean;
  schemaEnsuringPromise: Promise<void> | null;
  authCache: Map<string, CacheEntry<any>>;
  khongCheckerRowsCache: CacheEntry<any[]> | null;
  phanCongBaiXeCache: CacheEntry<any[]> | null;
  dropdownCache: Map<string, CacheEntry<any>>;
  tongHopBaseCache: Map<string, CacheEntry<any>>;
  tabResponseCache: Map<string, CacheEntry<any>>;
  inFlightMap: Map<string, Promise<any>>;
}

const globalForCheckerCache = globalThis as unknown as {
  __appCheckerCacheState?: CheckerGlobalCacheState;
};

function getState(): CheckerGlobalCacheState {
  if (!globalForCheckerCache.__appCheckerCacheState) {
    globalForCheckerCache.__appCheckerCacheState = {
      dataVersion: 1,
      authVersion: 1,
      khongCheckerVersion: 1,
      lastSyncCheckAt: 0,
      schemaEnsured: false,
      schemaEnsuringPromise: null,
      authCache: new Map(),
      khongCheckerRowsCache: null,
      phanCongBaiXeCache: null,
      dropdownCache: new Map(),
      tongHopBaseCache: new Map(),
      tabResponseCache: new Map(),
      inFlightMap: new Map(),
    };
    syncClusterStateFromDisk(globalForCheckerCache.__appCheckerCacheState, true);
  } else {
    syncClusterStateFromDisk(globalForCheckerCache.__appCheckerCacheState, false);
  }
  return globalForCheckerCache.__appCheckerCacheState;
}

/**
 * Đồng bộ version cache giữa các worker PM2 cluster thông qua shared file trong os.tmpdir()
 * (Chỉ kiểm tra tối đa mỗi 150ms/lần để tốn 0ms CPU)
 */
function syncClusterStateFromDisk(s: CheckerGlobalCacheState, force: boolean): void {
  if (!serverFs || !syncFilePath) return;
  const now = Date.now();
  if (!force && now - s.lastSyncCheckAt < 150) return;
  s.lastSyncCheckAt = now;
  try {
    if (!serverFs.existsSync(syncFilePath)) return;
    const raw = serverFs.readFileSync(syncFilePath, 'utf8');
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (typeof parsed.dataVersion === 'number' && parsed.dataVersion > s.dataVersion) {
      s.dataVersion = parsed.dataVersion;
      s.phanCongBaiXeCache = null;
      s.dropdownCache.clear();
      s.tongHopBaseCache.clear();
      s.tabResponseCache.clear();
    }
    if (typeof parsed.khongCheckerVersion === 'number' && parsed.khongCheckerVersion > s.khongCheckerVersion) {
      s.khongCheckerVersion = parsed.khongCheckerVersion;
      s.khongCheckerRowsCache = null;
      s.tongHopBaseCache.clear();
      s.tabResponseCache.clear();
    }
    if (typeof parsed.authVersion === 'number' && parsed.authVersion > s.authVersion) {
      s.authVersion = parsed.authVersion;
      s.authCache.clear();
    }
  } catch {
    // Bỏ qua lỗi đọc file nếu 2 worker ghi cùng lúc
  }
}

function writeClusterStateToDisk(s: CheckerGlobalCacheState): void {
  if (!serverFs || !syncFilePath) return;
  try {
    s.lastSyncCheckAt = Date.now();
    serverFs.writeFileSync(
      syncFilePath,
      JSON.stringify({
        dataVersion: s.dataVersion,
        authVersion: s.authVersion,
        khongCheckerVersion: s.khongCheckerVersion,
        updatedAt: s.lastSyncCheckAt,
      }),
      'utf8'
    );
  } catch {
    // Ignore
  }
}

export function getCheckerDataVersion(): number {
  return getState().dataVersion;
}

/**
 * Xóa toàn bộ cache dữ liệu đối soát ngay lập tức trên mọi PM2 worker khi có thao tác ghi/cập nhật
 */
export function invalidateCheckerCache(_reason?: string): void {
  const s = getState();
  s.dataVersion = Math.max(s.dataVersion + 1, Date.now());
  s.khongCheckerVersion = Math.max(s.khongCheckerVersion + 1, Date.now());
  s.khongCheckerRowsCache = null;
  s.phanCongBaiXeCache = null;
  s.dropdownCache.clear();
  s.tongHopBaseCache.clear();
  s.tabResponseCache.clear();
  writeClusterStateToDisk(s);
}

export function invalidateAuthCache(): void {
  const s = getState();
  s.authVersion = Math.max(s.authVersion + 1, Date.now());
  s.authCache.clear();
  writeClusterStateToDisk(s);
}

export function invalidateKhongCheckerCache(): void {
  const s = getState();
  s.khongCheckerVersion = Math.max(s.khongCheckerVersion + 1, Date.now());
  s.dataVersion = Math.max(s.dataVersion + 1, Date.now());
  s.khongCheckerRowsCache = null;
  s.tongHopBaseCache.clear();
  s.tabResponseCache.clear();
  writeClusterStateToDisk(s);
}

export async function getOrSetAuthCache<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttlMs = 45000
): Promise<T> {
  const s = getState();
  const now = Date.now();
  const existing = s.authCache.get(key);
  if (existing && existing.version === s.authVersion && existing.expiresAt > now) {
    return existing.value;
  }
  const val = await fetcher();
  if (val) {
    if (s.authCache.size > 500) {
      s.authCache.clear();
    }
    s.authCache.set(key, {
      value: val,
      freshUntil: now + ttlMs,
      expiresAt: now + ttlMs,
      version: s.authVersion,
    });
  }
  return val;
}

export async function getCachedKhongCheckerRows(
  pool: sql.ConnectionPool,
  ttlMs = 45000
): Promise<any[]> {
  const s = getState();
  const now = Date.now();
  if (
    s.khongCheckerRowsCache &&
    s.khongCheckerRowsCache.version === s.khongCheckerVersion &&
    s.khongCheckerRowsCache.expiresAt > now
  ) {
    return s.khongCheckerRowsCache.value;
  }
  const kcRes = await pool.request().query(`
    SELECT bienKiemSoat, soHieu, congTyId
    FROM [checker-namthang].[dbo].[danhSachXeKhongChecker] WITH (NOLOCK)
    WHERE isActive = 1
  `);
  const rows = kcRes.recordset || [];
  s.khongCheckerRowsCache = {
    value: rows,
    freshUntil: now + ttlMs,
    expiresAt: now + ttlMs,
    version: s.khongCheckerVersion,
  };
  return rows;
}

export async function getCachedPhanCongBaiXeRows(
  pool: sql.ConnectionPool,
  ttlMs = 45000
): Promise<any[]> {
  const s = getState();
  const now = Date.now();
  if (
    s.phanCongBaiXeCache &&
    s.phanCongBaiXeCache.version === s.dataVersion &&
    s.phanCongBaiXeCache.expiresAt > now
  ) {
    return s.phanCongBaiXeCache.value;
  }
  const pcRes = await pool.request().query(`
    SELECT maTaiXe, hoTenTaiXe, tenBaiXe, khuVuc
    FROM [checker-namthang].[dbo].[phanCongBaiXeTaiXe] WITH (NOLOCK)
    WHERE isActive = 1
  `);
  const rows = pcRes.recordset || [];
  s.phanCongBaiXeCache = {
    value: rows,
    freshUntil: now + ttlMs,
    expiresAt: now + ttlMs,
    version: s.dataVersion,
  };
  return rows;
}

export async function getCachedDropdownData<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttlMs = 180000
): Promise<T> {
  const s = getState();
  const now = Date.now();
  const existing = s.dropdownCache.get(key);
  if (existing && existing.expiresAt > now) {
    return existing.value;
  }
  const val = await fetcher();
  s.dropdownCache.set(key, {
    value: val,
    freshUntil: now + ttlMs,
    expiresAt: now + ttlMs,
    version: s.dataVersion,
  });
  return val;
}

export function getTongHopBaseCache<T>(key: string): T | null {
  const s = getState();
  const now = Date.now();
  const existing = s.tongHopBaseCache.get(key);
  if (existing && existing.version === s.dataVersion && existing.expiresAt > now) {
    return existing.value as T;
  }
  return null;
}

export function getTongHopBaseCacheWithSWR<T>(
  key: string
): { value: T; isStale: boolean } | null {
  const s = getState();
  const now = Date.now();
  const existing = s.tongHopBaseCache.get(key);
  if (existing && existing.version === s.dataVersion && existing.expiresAt > now && existing.value !== null && existing.value !== undefined) {
    return {
      value: existing.value as T,
      isStale: now > existing.freshUntil,
    };
  }
  return null;
}

export function setTongHopBaseCache<T>(
  key: string,
  value: T,
  freshTtlMs = 20000,
  staleTtlMs = 120000
): void {
  const s = getState();
  const now = Date.now();
  if (s.tongHopBaseCache.size > 100) {
    for (const [k, v] of s.tongHopBaseCache.entries()) {
      if (v.expiresAt <= now || v.version !== s.dataVersion) {
        s.tongHopBaseCache.delete(k);
      }
    }
    if (s.tongHopBaseCache.size > 100) {
      s.tongHopBaseCache.clear();
    }
  }
  s.tongHopBaseCache.set(key, {
    value,
    freshUntil: now + freshTtlMs,
    expiresAt: now + Math.max(freshTtlMs, staleTtlMs),
    version: s.dataVersion,
  });
}

export function getTabResponseCache<T>(key: string): T | null {
  const s = getState();
  const now = Date.now();
  const existing = s.tabResponseCache.get(key);
  if (existing && existing.version === s.dataVersion && existing.expiresAt > now) {
    return existing.value as T;
  }
  return null;
}

export function getTabResponseCacheWithSWR<T>(
  key: string
): { value: T; isStale: boolean } | null {
  const s = getState();
  const now = Date.now();
  const existing = s.tabResponseCache.get(key);
  if (existing && existing.version === s.dataVersion && existing.expiresAt > now && existing.value !== null && existing.value !== undefined) {
    return {
      value: existing.value as T,
      isStale: now > existing.freshUntil,
    };
  }
  return null;
}

export function setTabResponseCache<T>(
  key: string,
  value: T,
  freshTtlMs = 15000,
  staleTtlMs = 90000
): void {
  const s = getState();
  const now = Date.now();
  if (s.tabResponseCache.size > 300) {
    for (const [k, v] of s.tabResponseCache.entries()) {
      if (v.expiresAt <= now || v.version !== s.dataVersion) {
        s.tabResponseCache.delete(k);
      }
    }
    if (s.tabResponseCache.size > 300) {
      s.tabResponseCache.clear();
    }
  }
  s.tabResponseCache.set(key, {
    value,
    freshUntil: now + freshTtlMs,
    expiresAt: now + Math.max(freshTtlMs, staleTtlMs),
    version: s.dataVersion,
  });
}

/**
 * Gộp các request trùng hệt nhau đang chạy đồng thời (deduplicate concurrent identical queries)
 */
export async function withInFlightDedup<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const s = getState();
  const existingPromise = s.inFlightMap.get(key);
  if (existingPromise) {
    return existingPromise as Promise<T>;
  }
  const p = fn().finally(() => {
    s.inFlightMap.delete(key);
  });
  s.inFlightMap.set(key, p);
  return p;
}

/**
 * Chạy làm mới ngầm (Stale-While-Revalidate) không chặn luồng trả kết quả cho user
 */
export function triggerBackgroundRevalidate(key: string, fn: () => Promise<any>): void {
  const s = getState();
  const bgKey = `swr:${key}`;
  if (s.inFlightMap.has(bgKey) || s.inFlightMap.has(key)) {
    return;
  }
  const p = fn()
    .catch((err) => {
      console.warn('Background SWR revalidation warning:', err);
    })
    .finally(() => {
      s.inFlightMap.delete(bgKey);
    });
  s.inFlightMap.set(bgKey, p);
}

/**
 * Chỉ kiểm tra các cột / bảng / computed columns / indexes / views đúng 1 lần khi khởi động tiến trình Server
 * (Tránh chạy ALTER TABLE / COL_LENGTH trên mỗi request GET)
 */
export async function ensureCheckerSchemasOnce(pool: sql.ConnectionPool): Promise<void> {
  const s = getState();
  if (s.schemaEnsured) return;
  if (s.schemaEnsuringPromise) return s.schemaEnsuringPromise;

  s.schemaEnsuringPromise = (async () => {
    try {
      const fastCheck = await pool.request().query(`
        SELECT CASE 
          WHEN OBJECT_ID('[checker-namthang].[dbo].[vw_OrderedNhatKyCaXe]', 'V') IS NOT NULL
           AND COL_LENGTH('[checker-namthang].[dbo].[duLieuTraTruocTraSau]', 'cleanSoTai') IS NOT NULL
           AND COL_LENGTH('[checker-namthang].[dbo].[dieuChinhTongHopDoanhThu]', 'tienVeViTipGsmApDung') IS NOT NULL
          THEN 1 ELSE 0 END AS isReady
      `);
      if (fastCheck.recordset?.[0]?.isReady === 1) {
        s.schemaEnsured = true;
        return;
      }

      await pool.request().query(`
        IF COL_LENGTH('[checker-namthang].[dbo].[dieuChinhTongHopDoanhThu]', 'baiXe') IS NULL
        BEGIN
          ALTER TABLE [checker-namthang].[dbo].[dieuChinhTongHopDoanhThu] ADD baiXe NVARCHAR(150) NULL;
        END
        IF COL_LENGTH('[checker-namthang].[dbo].[dieuChinhTongHopDoanhThu]', 'tienVeViTipGsmApDung') IS NULL
        BEGIN
          ALTER TABLE [checker-namthang].[dbo].[dieuChinhTongHopDoanhThu] ADD tienVeViTipGsmApDung DECIMAL(18, 2) NULL;
        END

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
        IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'loaiThe')
          ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD loaiThe VARCHAR(20) NULL;
        IF NOT EXISTS (SELECT * FROM [checker-namthang].sys.columns WHERE object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]') AND name = 'phanLoaiCuoc')
          ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD phanLoaiCuoc NVARCHAR(50) NOT NULL DEFAULT N'Cuốc thường';

        -- Bước A: Tạo Persisted Computed Columns trước (tách riêng batch với CREATE INDEX để tránh lỗi compile-time Invalid column name 'cleanBks')
        IF OBJECT_ID('[qlpt-namthang].[dbo].[phuongTien]', 'U') IS NOT NULL
        BEGIN
          IF COL_LENGTH('[qlpt-namthang].[dbo].[phuongTien]', 'cleanBks') IS NULL
            ALTER TABLE [qlpt-namthang].[dbo].[phuongTien] ADD cleanBks AS UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(bienKiemSoat, ''))), '-', ''), '.', ''), ' ', '')) PERSISTED;
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[duLieuDanhSachLenCa]', 'U') IS NOT NULL
        BEGIN
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuDanhSachLenCa]', 'cleanBks') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuDanhSachLenCa] ADD cleanBks AS UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(bienKiemSoat, ''))), '-', ''), '.', ''), ' ', '')) PERSISTED;
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuDanhSachLenCa]', 'cleanSoTai') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuDanhSachLenCa] ADD cleanSoTai AS UPPER(LTRIM(RTRIM(ISNULL(soTai, '')))) PERSISTED;
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[soLieuCuocKhachChot]', 'U') IS NOT NULL
        BEGIN
          IF COL_LENGTH('[checker-namthang].[dbo].[soLieuCuocKhachChot]', 'cleanBks') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[soLieuCuocKhachChot] ADD cleanBks AS UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(bienKiemSoat, ''))), '-', ''), '.', ''), ' ', '')) PERSISTED;
          IF COL_LENGTH('[checker-namthang].[dbo].[soLieuCuocKhachChot]', 'cleanSoHieu') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[soLieuCuocKhachChot] ADD cleanSoHieu AS UPPER(LTRIM(RTRIM(ISNULL(soHieu, '')))) PERSISTED;
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[danhSachXeKhongChecker]', 'U') IS NOT NULL
        BEGIN
          IF COL_LENGTH('[checker-namthang].[dbo].[danhSachXeKhongChecker]', 'cleanBks') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[danhSachXeKhongChecker] ADD cleanBks AS UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(bienKiemSoat, ''))), '-', ''), '.', ''), ' ', '')) PERSISTED;
          IF COL_LENGTH('[checker-namthang].[dbo].[danhSachXeKhongChecker]', 'cleanSoHieu') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[danhSachXeKhongChecker] ADD cleanSoHieu AS UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(soHieu, ''))), '-', ''), '.', ''), ' ', '')) PERSISTED;
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocDongHo]', 'U') IS NOT NULL
        BEGIN
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocDongHo]', 'cleanBienSo') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuCuocDongHo] ADD cleanBienSo AS UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(bienSo, ''))), '-', ''), '.', ''), ' ', '')) PERSISTED;
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocDongHo]', 'cleanSoHieu') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuCuocDongHo] ADD cleanSoHieu AS UPPER(LTRIM(RTRIM(ISNULL(soHieu, '')))) PERSISTED;
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[duLieuHopDongTour]', 'U') IS NOT NULL
        BEGIN
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuHopDongTour]', 'cleanBks') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuHopDongTour] ADD cleanBks AS UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(bienKiemSoat, ''))), '-', ''), '.', ''), ' ', '')) PERSISTED;
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuHopDongTour]', 'cleanSoTai') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuHopDongTour] ADD cleanSoTai AS UPPER(LTRIM(RTRIM(ISNULL(soTai, '')))) PERSISTED;
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'U') IS NOT NULL
        BEGIN
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'completedTime') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD completedTime DATETIME NULL;
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'cleanBks') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD cleanBks AS UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(COALESCE(driverVehiclePlate, bienKiemSoat), ''))), '-', ''), '.', ''), ' ', '')) PERSISTED;
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'cleanSoTai') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuCuocXanhSm] ADD cleanSoTai AS UPPER(LTRIM(RTRIM(ISNULL(soTai, '')))) PERSISTED;
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocApp]', 'U') IS NOT NULL
        BEGIN
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocApp]', 'cleanBks') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuCuocApp] ADD cleanBks AS UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(bienKiemSoat, ''))), '-', ''), '.', ''), ' ', '')) PERSISTED;
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocApp]', 'cleanSoTai') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuCuocApp] ADD cleanSoTai AS UPPER(LTRIM(RTRIM(ISNULL(soTai, '')))) PERSISTED;
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocVnpay]', 'U') IS NOT NULL
        BEGIN
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocVnpay]', 'cleanBks') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuCuocVnpay] ADD cleanBks AS UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(bienKiemSoat, ''))), '-', ''), '.', ''), ' ', '')) PERSISTED;
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuCuocVnpay]', 'cleanSoTai') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuCuocVnpay] ADD cleanSoTai AS UPPER(LTRIM(RTRIM(ISNULL(soTai, '')))) PERSISTED;
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[duLieuTraTruocTraSau]', 'U') IS NOT NULL
        BEGIN
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuTraTruocTraSau]', 'cleanBks') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD cleanBks AS UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(bienKiemSoat, ''))), '-', ''), '.', ''), ' ', '')) PERSISTED;
          IF COL_LENGTH('[checker-namthang].[dbo].[duLieuTraTruocTraSau]', 'cleanSoTai') IS NULL
            ALTER TABLE [checker-namthang].[dbo].[duLieuTraTruocTraSau] ADD cleanSoTai AS UPPER(LTRIM(RTRIM(ISNULL(soTai, '')))) PERSISTED;
        END
      `);

      // Bước B: Tạo Covering Indexes & Views sau khi các cột Computed đã tồn tại
      await pool.request().query(`
        IF OBJECT_ID('[checker-namthang].[dbo].[danhSachXeKhongChecker]', 'U') IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM [checker-namthang].sys.indexes WHERE name = 'IX_XeKhongChecker_Clean_Perf' AND object_id = OBJECT_ID('[checker-namthang].[dbo].[danhSachXeKhongChecker]'))
        BEGIN
          CREATE NONCLUSTERED INDEX IX_XeKhongChecker_Clean_Perf ON [checker-namthang].[dbo].[danhSachXeKhongChecker](isActive, cleanBks, cleanSoHieu) INCLUDE (congTyId, bienKiemSoat, soHieu);
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocDongHo]', 'U') IS NOT NULL
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM [checker-namthang].sys.indexes WHERE name = 'IX_CuocDongHo_CaDoiSoat_Perf' AND object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocDongHo]'))
            CREATE NONCLUSTERED INDEX IX_CuocDongHo_CaDoiSoat_Perf ON [checker-namthang].[dbo].[duLieuCuocDongHo](caDoiSoat, batDau DESC) INCLUDE (soHieu, bienSo, maTaiXe, thanhTien, doanhThuThucTe, kmCoKhach, kmRong, tongKm, loaiCuoc, maHopDong, idXanhSm, idCuocApp, idCuocVnpay, isTruCuoc, isQua5h);
          IF NOT EXISTS (SELECT 1 FROM [checker-namthang].sys.indexes WHERE name = 'IX_CuocDongHo_CleanBks_Perf' AND object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocDongHo]'))
            CREATE NONCLUSTERED INDEX IX_CuocDongHo_CleanBks_Perf ON [checker-namthang].[dbo].[duLieuCuocDongHo](caDoiSoat, cleanBienSo, cleanSoHieu) INCLUDE (id, batDau, ketThuc, thanhTien, doanhThuThucTe, kmCoKhach, isTruCuoc, isQua5h);
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[duLieuHopDongTour]', 'U') IS NOT NULL
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM [checker-namthang].sys.indexes WHERE name = 'IX_HopDongTour_CaDoiSoat_Perf' AND object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuHopDongTour]'))
            CREATE NONCLUSTERED INDEX IX_HopDongTour_CaDoiSoat_Perf ON [checker-namthang].[dbo].[duLieuHopDongTour](caDoiSoat, ngayGoc) INCLUDE (maHopDong, soTai, bienKiemSoat, cuocDongHoId, daDoDuoc, isHuy, isQua5h, giaHopDong);
          IF NOT EXISTS (SELECT 1 FROM [checker-namthang].sys.indexes WHERE name = 'IX_HopDongTour_CuocDongHoId_Perf' AND object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuHopDongTour]'))
            CREATE NONCLUSTERED INDEX IX_HopDongTour_CuocDongHoId_Perf ON [checker-namthang].[dbo].[duLieuHopDongTour](cuocDongHoId, maHopDong) INCLUDE (id, isHuy, loaiHopDong, soTai, khuVuc, giaHopDong, tienKhuyenMai, khachDoiTuong, isGianLan, gioChoQuyDinh);
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocXanhSm]', 'U') IS NOT NULL
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM [checker-namthang].sys.indexes WHERE name = 'IX_CuocXanhSm_CaDoiSoat_Perf' AND object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocXanhSm]'))
            CREATE NONCLUSTERED INDEX IX_CuocXanhSm_CaDoiSoat_Perf ON [checker-namthang].[dbo].[duLieuCuocXanhSm](caDoiSoat, ngayGoc) INCLUDE (orderId, soTai, bienKiemSoat, cuocDongHoId, isHuy, isQua5h, doanhThuThucTe, veViGsm, tienVeViGsmApDung);
          IF NOT EXISTS (SELECT 1 FROM [checker-namthang].sys.indexes WHERE name = 'IX_CuocXanhSm_CuocDongHoId_Perf' AND object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocXanhSm]'))
            CREATE NONCLUSTERED INDEX IX_CuocXanhSm_CuocDongHoId_Perf ON [checker-namthang].[dbo].[duLieuCuocXanhSm](cuocDongHoId, orderId) INCLUDE (id, isHuy, isVuotNguongKm, totalFeeDisplay, giaGsm, totalPayDisplay, veViGsm, tienVeViGsmApDung, paymentMethod, tipAmount, discount);
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocApp]', 'U') IS NOT NULL
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM [checker-namthang].sys.indexes WHERE name = 'IX_CuocApp_CaDoiSoat_Perf' AND object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocApp]'))
            CREATE NONCLUSTERED INDEX IX_CuocApp_CaDoiSoat_Perf ON [checker-namthang].[dbo].[duLieuCuocApp](caDoiSoat, ngayGoc) INCLUDE (maCuocApp, soTai, bienKiemSoat, cuocDongHoId, isHuy, isQua5h, giaApp, doanhThuThucTe);
          IF NOT EXISTS (SELECT 1 FROM [checker-namthang].sys.indexes WHERE name = 'IX_CuocApp_CuocDongHoId_Perf' AND object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocApp]'))
            CREATE NONCLUSTERED INDEX IX_CuocApp_CuocDongHoId_Perf ON [checker-namthang].[dbo].[duLieuCuocApp](cuocDongHoId, maCuocApp) INCLUDE (id, isHuy, isVuotNguongKm, giaApp, doanhThuThucTe, tienKhuyenMai);
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocVnpay]', 'U') IS NOT NULL
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM [checker-namthang].sys.indexes WHERE name = 'IX_CuocVnpay_CaDoiSoat_Perf' AND object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocVnpay]'))
            CREATE NONCLUSTERED INDEX IX_CuocVnpay_CaDoiSoat_Perf ON [checker-namthang].[dbo].[duLieuCuocVnpay](caDoiSoat, ngayGoc) INCLUDE (maGiaoDich, soTai, bienKiemSoat, cuocDongHoId, isHuy, isQua5h, doanhThuVnpay, veViVnpay, doanhThuThucTe);
          IF NOT EXISTS (SELECT 1 FROM [checker-namthang].sys.indexes WHERE name = 'IX_CuocVnpay_CuocDongHoId_Perf' AND object_id = OBJECT_ID('[checker-namthang].[dbo].[duLieuCuocVnpay]'))
            CREATE NONCLUSTERED INDEX IX_CuocVnpay_CuocDongHoId_Perf ON [checker-namthang].[dbo].[duLieuCuocVnpay](cuocDongHoId, maGiaoDich) INCLUDE (id, isHuy, isVuotNguongKm, veViVnpay, doanhThuVnpay, doanhThuThucTe, idHeThong);
        END

        IF OBJECT_ID('[checker-namthang].[dbo].[dieuChinhTongHopDoanhThu]', 'U') IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM [checker-namthang].sys.indexes WHERE name = 'IX_DieuChinhTHDT_NgayChecker_Perf' AND object_id = OBJECT_ID('[checker-namthang].[dbo].[dieuChinhTongHopDoanhThu]'))
        BEGIN
          CREATE NONCLUSTERED INDEX IX_DieuChinhTHDT_NgayChecker_Perf
          ON [checker-namthang].[dbo].[dieuChinhTongHopDoanhThu](ngayChecker)
          INCLUDE (bienSo, soHieu, maTaiXe, rowKey, truKhac, truyThuKhac, tienXang, tienVeViTipGsmApDung, ghiChu, baiXe);
        END

        EXEC('
          CREATE OR ALTER VIEW [dbo].[vw_OrderedNhatKyCaXe] AS
          SELECT 
            nk.*,
            CASE
              WHEN nk.thoiGianKetThuc IS NOT NULL THEN nk.thoiGianKetThuc
              WHEN nk.phuongTienId IS NULL THEN NULL
              ELSE (
                SELECT MIN(n2.thoiGianBatDau)
                FROM [qlpt-namthang].[dbo].[nhatKyCaXe] n2 WITH (NOLOCK)
                WHERE n2.phuongTienId = nk.phuongTienId
                  AND n2.ngayXoa IS NULL
                  AND n2.id > nk.id
                  AND n2.thoiGianBatDau >= nk.thoiGianBatDau
                  AND n2.thoiGianKetThuc IS NULL
              )
            END AS thoiGianKetThucEffective
          FROM [qlpt-namthang].[dbo].[nhatKyCaXe] nk WITH (NOLOCK)
          WHERE nk.ngayXoa IS NULL
        ');
      `);
      s.schemaEnsured = true;
    } catch (err) {
      console.warn('ensureCheckerSchemasOnce warning:', err);
    } finally {
      s.schemaEnsuringPromise = null;
    }
  })();

  return s.schemaEnsuringPromise;
}
