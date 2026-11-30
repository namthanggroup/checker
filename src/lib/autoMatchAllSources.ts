import sql from 'mssql';
import { dongBoTatCaCuocXeHopDong } from './checkerHopDongCalc';
import { dongBoTatCaCuocXeXanhSm } from './checkerXanhSmCalc';
import { dongBoTatCaCuocXeApp } from './checkerAppCalc';
import { dongBoTatCaCuocXeVnpay } from './checkerVnpayCalc';
import { invalidateCheckerCache } from './checkerCache';
import { invalidateShiftWorksCache } from './phieuCheckerCache';
import { normalizeCaDoiSoatKey } from './chuyenKhoanDuThieuService';
import {
  buildSqlCompanyKhuVucCondition,
  buildSqlCompanySoHieuCondition,
  buildSqlHasAnyKnownCompanyPrefix,
} from './companyScope';

interface NodeFsSync {
  existsSync(p: string): boolean;
  readFileSync(p: string, enc: string): string;
  writeFileSync(p: string, data: string, enc: string): void;
}

let serverFs: NodeFsSync | null = null;
let sigFilePath = '';
let lockFilePath = '';

if (typeof window === 'undefined' && typeof process !== 'undefined' && process.versions?.node) {
  try {
    const req = eval('require') as NodeRequire;
    serverFs = req('fs') as NodeFsSync;
    const osMod = req('os') as { tmpdir(): string };
    const pathMod = req('path') as { join(...parts: string[]): string };
    sigFilePath = pathMod.join(osMod.tmpdir(), 'appchecker_automatch_sig_v2.json');
    lockFilePath = pathMod.join(osMod.tmpdir(), 'appchecker_automatch_lock_v2.json');
  } catch {
    serverFs = null;
  }
}

const inFlightAutoMatch = new Map<string, Promise<boolean>>();
const localSigMap = new Map<string, { sig: string; checkedAt: number }>();

function tryAcquireCrossWorkerLock(lockKey: string, ttlMs: number = 25000): boolean {
  if (!serverFs || !lockFilePath) return true;
  try {
    const now = Date.now();
    let locks: Record<string, number> = {};
    if (serverFs.existsSync(lockFilePath)) {
      try {
        locks = JSON.parse(serverFs.readFileSync(lockFilePath, 'utf8')) || {};
      } catch {}
    }
    const existingTs = Number(locks[lockKey] || 0);
    if (existingTs > 0 && now - existingTs < ttlMs) {
      return false;
    }
    locks[lockKey] = now;
    serverFs.writeFileSync(lockFilePath, JSON.stringify(locks), 'utf8');
    return true;
  } catch {
    return true;
  }
}

function releaseCrossWorkerLock(lockKey: string): void {
  if (!serverFs || !lockFilePath) return;
  try {
    if (!serverFs.existsSync(lockFilePath)) return;
    const locks = JSON.parse(serverFs.readFileSync(lockFilePath, 'utf8')) || {};
    delete locks[lockKey];
    serverFs.writeFileSync(lockFilePath, JSON.stringify(locks), 'utf8');
  } catch {}
}

function readSharedSig(sigKey: string): string | null {
  if (!serverFs || !sigFilePath) return null;
  try {
    if (!serverFs.existsSync(sigFilePath)) return null;
    const parsed = JSON.parse(serverFs.readFileSync(sigFilePath, 'utf8'));
    return typeof parsed?.[sigKey] === 'string' ? parsed[sigKey] : null;
  } catch {
    return null;
  }
}

function writeSharedSig(sigKey: string, sig: string): void {
  localSigMap.set(sigKey, { sig, checkedAt: Date.now() });
  if (!serverFs || !sigFilePath) return;
  try {
    let cur: Record<string, string> = {};
    if (serverFs.existsSync(sigFilePath)) {
      try {
        cur = JSON.parse(serverFs.readFileSync(sigFilePath, 'utf8')) || {};
      } catch {}
    }
    cur[sigKey] = sig;
    // Giữ tối đa 180 khóa gần nhất (30 ngày x 6 công ty)
    const keys = Object.keys(cur);
    if (keys.length > 210) {
      for (const k of keys.slice(0, keys.length - 180)) {
        delete cur[k];
      }
    }
    serverFs.writeFileSync(sigFilePath, JSON.stringify(cur), 'utf8');
  } catch {}
}

function isTransientSqlError(err: any): boolean {
  const num = Number(err?.number ?? err?.originalError?.info?.number ?? 0);
  if (num === 1205 || num === 1222 || num === -2) return true;
  const code = String(err?.code || '').toUpperCase();
  if (code === 'ETIMEOUT' || code === 'ESOCKET') return true;
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('deadlock') || msg.includes('lock request time out') || msg.includes('timeout');
}

async function queryShiftSourceSignature(pool: sql.ConnectionPool, caKey: string): Promise<{
  sig: string;
  hasDh: boolean;
  hasXsm: boolean;
  hasApp: boolean;
  hasVnp: boolean;
  hasHd: boolean;
}> {
  const res = await pool
    .request()
    .input('ca', sql.VarChar(20), caKey)
    .input('caDate', sql.Date, caKey)
    .query(`
      SELECT
        ISNULL((SELECT MAX(id) FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK) WHERE caDoiSoat = @ca), 0) AS maxDhId,
        ISNULL((SELECT COUNT(1) FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK) WHERE caDoiSoat = @ca AND ISNULL(isTruCuoc, 0) = 0), 0) AS cntDh,
        ISNULL((SELECT CHECKSUM_AGG(BINARY_CHECKSUM(id, soHieu, bienSo, thanhTien, thucThu, kmCoKhach, thoiGianCho, isTruCuoc, isQua5h, maHopDong, idXanhSm, idCuocApp, idCuocVnpay)) FROM [checker-namthang].[dbo].[duLieuCuocDongHo] WITH (NOLOCK) WHERE caDoiSoat = @ca), 0) AS chkDh,
        ISNULL((SELECT MAX(id) FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] WITH (NOLOCK) WHERE ngayDoiSoat = @caDate AND isLatest = 1), 0) AS maxCkId,
        ISNULL((SELECT CHECKSUM_AGG(BINARY_CHECKSUM(id, soHieu, bienKiemSoat, thoiGianCho, thucThu, thanhTien, kmCoKhach)) FROM [checker-namthang].[dbo].[soLieuCuocKhachChot] WITH (NOLOCK) WHERE ngayDoiSoat = @caDate AND isLatest = 1), 0) AS chkCk,
        ISNULL((SELECT MAX(id) FROM [checker-namthang].[dbo].[duLieuHopDongTour] WITH (NOLOCK) WHERE caDoiSoat = @ca), 0) AS maxHdId,
        ISNULL((SELECT CHECKSUM_AGG(BINARY_CHECKSUM(id, maHopDong, soTai, bienKiemSoat, giaHopDong, tienKhuyenMai, isHuy, isQua5h, cuocDongHoId)) FROM [checker-namthang].[dbo].[duLieuHopDongTour] WITH (NOLOCK) WHERE caDoiSoat = @ca), 0) AS chkHd,
        ISNULL((SELECT MAX(id) FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK) WHERE caDoiSoat = @ca), 0) AS maxXsmId,
        ISNULL((SELECT CHECKSUM_AGG(BINARY_CHECKSUM(id, soTai, bienKiemSoat, totalFeeDisplay, totalPayDisplay, isHuy, isQua5h, cuocDongHoId)) FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] WITH (NOLOCK) WHERE caDoiSoat = @ca), 0) AS chkXsm,
        ISNULL((SELECT MAX(id) FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK) WHERE caDoiSoat = @ca), 0) AS maxAppId,
        ISNULL((SELECT CHECKSUM_AGG(BINARY_CHECKSUM(id, soTai, bienKiemSoat, giaApp, isHuy, isQua5h, cuocDongHoId)) FROM [checker-namthang].[dbo].[duLieuCuocApp] WITH (NOLOCK) WHERE caDoiSoat = @ca), 0) AS chkApp,
        ISNULL((SELECT MAX(id) FROM [checker-namthang].[dbo].[duLieuCuocVnpay] WITH (NOLOCK) WHERE caDoiSoat = @ca), 0) AS maxVnpId,
        ISNULL((SELECT CHECKSUM_AGG(BINARY_CHECKSUM(id, soTai, bienKiemSoat, veViVnpay, doanhThuVnpay, isHuy, isQua5h, cuocDongHoId)) FROM [checker-namthang].[dbo].[duLieuCuocVnpay] WITH (NOLOCK) WHERE caDoiSoat = @ca), 0) AS chkVnp
    `);
  const r = res.recordset[0] || {};
  const sig = `${r.maxDhId || 0}_${r.cntDh || 0}_${r.chkDh || 0}_${r.maxCkId || 0}_${r.chkCk || 0}_${r.maxHdId || 0}_${r.chkHd || 0}_${r.maxXsmId || 0}_${r.chkXsm || 0}_${r.maxAppId || 0}_${r.chkApp || 0}_${r.maxVnpId || 0}_${r.chkVnp || 0}`;
  return {
    sig,
    hasDh: Number(r.cntDh || 0) > 0,
    hasHd: Number(r.maxHdId || 0) > 0 || Number(r.maxCkId || 0) > 0,
    hasXsm: Number(r.maxXsmId || 0) > 0,
    hasApp: Number(r.maxAppId || 0) > 0,
    hasVnp: Number(r.maxVnpId || 0) > 0,
  };
}

/**
 * Xây dựng bộ lọc SQL khoanh vùng theo công ty (congTyId = 1..6) cho cả 4 nguồn đối soát.
 * - Nếu bản ghi có đầu mã số tài chuẩn công ty -> đối chiếu trực tiếp siêu tốc (SARGable).
 * - Nếu bản ghi nguồn chưa có số tài (chỉ có biển kiểm soát / driverVehiclePlate) -> tra bảng phuongTien theo đầu mã số tài của công ty đó.
 */
export function buildCompanyVehicleScopeSql(congTyId?: number | null): VehicleScopeSql | null {
  const cId = Number(congTyId || 0);
  if (!Number.isFinite(cId) || cId < 1 || cId > 6) {
    return null;
  }

  const buildDhCond = (stCol: string) => buildSqlCompanySoHieuCondition(stCol, cId);

  const buildSrcOrHdCond = (stCol: string, kvCol: string) => {
    const stTrim = `LTRIM(RTRIM(ISNULL(${stCol}, '')))`;
    const matchPrefix = buildSqlCompanySoHieuCondition(stCol, cId);
    const hasAnyPrefix = buildSqlHasAnyKnownCompanyPrefix(stTrim);
    const kvMatch = buildSqlCompanyKhuVucCondition(kvCol, cId);
    return `(${matchPrefix} OR ((${stTrim} = '' OR NOT ${hasAnyPrefix}) AND ${kvMatch}))`;
  };

  return {
    hasScope: true,
    dhNoAlias: buildDhCond('soHieu'),
    dhAlias: buildDhCond('dh.soHieu'),
    srcNoAlias: buildSrcOrHdCond('soTai', 'khuVuc'),
    srcAlias: (alias: string) => buildSrcOrHdCond(`${alias}soTai`, `${alias}khuVuc`),
    hdNoAlias: buildSrcOrHdCond('soTai', 'khuVuc'),
    hdAlias: buildSrcOrHdCond('h.soTai', 'h.khuVuc'),
  };
}

/**
 * Tự động dò khớp toàn bộ 4 nguồn cuốc xe (Hợp đồng -> Xanh SM -> App Khách Hàng -> VNPAY)
 * với bảng Cuốc xe đồng hồ thô (duLieuCuocDongHo) của ca kinh doanh, bảo toàn các cuốc đã gán tay.
 * Hỗ trợ khoanh vùng theo công ty (congTyId) và tự động retry khi gặp xung đột khóa tạm thời (Deadlock 1205).
 */
export async function autoMatchAllSourcesWithDongHo(
  pool: sql.ConnectionPool,
  caDoiSoat?: string | null,
  forceRun: boolean = false,
  congTyId?: number | null,
  options?: { throwOnError?: boolean }
): Promise<boolean> {
  const caKey = normalizeCaDoiSoatKey(caDoiSoat);
  if (!caKey || !/^\d{4}-\d{2}-\d{2}$/.test(caKey)) return false;

  const validCongTyId = congTyId && Number(congTyId) >= 1 && Number(congTyId) <= 6 ? Number(congTyId) : null;
  const lockKey = validCongTyId ? `${caKey}_CTY${validCongTyId}` : `${caKey}_ALL`;
  const throwOnError = Boolean(options?.throwOnError);

  // Chống chạy trùng song song trên cùng 1 ca + phạm vi công ty
  const existingPromise = inFlightAutoMatch.get(lockKey);
  if (existingPromise) {
    return await existingPromise;
  }

  if (!forceRun) {
    const mem = localSigMap.get(lockKey);
    if (mem && Date.now() - mem.checkedAt < 10000) {
      return false;
    }
  }

  const task = (async (): Promise<boolean> => {
    try {
      const info = await queryShiftSourceSignature(pool, caKey);
      if (!info.hasDh) {
        localSigMap.set(lockKey, { sig: info.sig, checkedAt: Date.now() });
        return false;
      }

      const prevSig = localSigMap.get(lockKey)?.sig ?? readSharedSig(lockKey);
      if (!forceRun && prevSig === info.sig) {
        localSigMap.set(lockKey, { sig: info.sig, checkedAt: Date.now() });
        return false;
      }

      if (!tryAcquireCrossWorkerLock(lockKey, 25000)) {
        if (!forceRun) {
          return false;
        }
        // Chờ worker PM2 khác đang chạy trên cùng phạm vi hoàn tất thay vì chạy đè
        let acquired = false;
        for (let attempt = 0; attempt < 50; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 300));
          if (tryAcquireCrossWorkerLock(lockKey, 25000)) {
            acquired = true;
            break;
          }
        }
        if (!acquired) {
          if (throwOnError) {
            throw new Error('Hệ thống đang bận đồng bộ dữ liệu ca này từ phiên khác, vui lòng bấm lại sau vài giây.');
          }
          return false;
        }
      }

      try {
        const vScope = buildCompanyVehicleScopeSql(validCongTyId);
        // Đối với Xanh SM có thêm cột driverVehiclePlate khi dùng srcNoAlias
        const xsmScope: VehicleScopeSql | null = vScope
          ? {
              ...vScope,
              srcNoAlias: vScope.srcAlias('', 'driverVehiclePlate'),
            }
          : null;

        let lastErr: any = null;
        const maxAttempts = 3;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          try {
            lastErr = null;
            if (info.hasHd) {
              await dongBoTatCaCuocXeHopDong(pool, caKey, validCongTyId, vScope);
            }
            if (info.hasXsm) {
              await dongBoTatCaCuocXeXanhSm(pool, caKey, undefined, xsmScope);
            }
            if (info.hasApp) {
              await dongBoTatCaCuocXeApp(pool, caKey, undefined, vScope);
            }
            if (info.hasVnp) {
              await dongBoTatCaCuocXeVnpay(pool, caKey, undefined, vScope);
            }
            break;
          } catch (stepErr: any) {
            lastErr = stepErr;
            if (attempt < maxAttempts && isTransientSqlError(stepErr)) {
              const delayMs = 250 * attempt + Math.floor(Math.random() * 150);
              console.warn(
                `[autoMatchAllSourcesWithDongHo] Xung đột khóa tạm thời (${lockKey}, lần ${attempt}/${maxAttempts}), tự động thử lại sau ${delayMs}ms...`
              );
              await new Promise((resolve) => setTimeout(resolve, delayMs));
              continue;
            }
            throw stepErr;
          }
        }

        if (lastErr) {
          throw lastErr;
        }

        const afterInfo = await queryShiftSourceSignature(pool, caKey);
        writeSharedSig(lockKey, afterInfo.sig);
        if (!validCongTyId) {
          writeSharedSig(`${caKey}_ALL`, afterInfo.sig);
        }
        invalidateCheckerCache('auto-match-sources');
        invalidateShiftWorksCache(caKey);
        return true;
      } finally {
        releaseCrossWorkerLock(lockKey);
      }
    } catch (err) {
      console.warn(`[autoMatchAllSourcesWithDongHo] Lỗi khi tự động gán cuốc (${lockKey}):`, err);
      if (throwOnError) {
        throw err;
      }
      return false;
    } finally {
      inFlightAutoMatch.delete(lockKey);
    }
  })();

  inFlightAutoMatch.set(lockKey, task);
  return await task;
}

export interface VehicleScopeSql {
  hasScope: boolean;
  dhNoAlias: string;
  dhAlias: string;
  srcNoAlias: string;
  srcAlias: (alias: string, extraPlateCol?: string) => string;
  hdNoAlias: string;
  hdAlias: string;
}

/**
 * Tìm danh sách Số tài & Biển số của các bản ghi vừa thao tác (Quá 5h / Hoàn tác)
 * để chỉ dò ghép lại đúng những xe bị ảnh hưởng (~15ms) thay vì quét lại toàn bộ 1.500 xe (~1.800ms).
 */
export async function buildVehicleScopeConditions(
  pool: sql.ConnectionPool,
  tableName: 'duLieuHopDongTour' | 'duLieuCuocXanhSm' | 'duLieuCuocApp' | 'duLieuCuocVnpay' | 'duLieuCuocDongHo',
  ids: number[]
): Promise<VehicleScopeSql> {
  const empty: VehicleScopeSql = {
    hasScope: false,
    dhNoAlias: '1=1',
    dhAlias: '1=1',
    srcNoAlias: '1=1',
    srcAlias: () => '1=1',
    hdNoAlias: '1=1',
    hdAlias: '1=1',
  };
  const validIds = (ids || []).map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0);
  if (validIds.length === 0 || validIds.length > 200) return empty;

  const idListStr = validIds.join(',');
  let rawSelect = '';
  if (tableName === 'duLieuCuocXanhSm') {
    rawSelect = `
      SELECT x.soTai AS soTai, COALESCE(NULLIF(LTRIM(RTRIM(x.bienKiemSoat)), ''), x.driverVehiclePlate) AS bienSo, x.cuocDongHoId
      FROM [checker-namthang].[dbo].[duLieuCuocXanhSm] x WITH (NOLOCK)
      WHERE x.id IN (${idListStr})
    `;
  } else if (tableName === 'duLieuCuocDongHo') {
    rawSelect = `
      SELECT dh.soHieu AS soTai, dh.bienSo AS bienSo, dh.id AS cuocDongHoId
      FROM [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK)
      WHERE dh.id IN (${idListStr})
    `;
  } else {
    rawSelect = `
      SELECT t.soTai AS soTai, t.bienKiemSoat AS bienSo, t.cuocDongHoId
      FROM [checker-namthang].[dbo].[${tableName}] t WITH (NOLOCK)
      WHERE t.id IN (${idListStr})
    `;
  }

  try {
    const res = await pool.request().query(`
      ;WITH RawTarget AS (
        ${rawSelect}
      ),
      CombinedVehicles AS (
        SELECT soTai, bienSo FROM RawTarget
        UNION ALL
        SELECT dh.soHieu AS soTai, dh.bienSo AS bienSo
        FROM RawTarget r
        INNER JOIN [checker-namthang].[dbo].[duLieuCuocDongHo] dh WITH (NOLOCK) ON r.cuocDongHoId = dh.id
        WHERE r.cuocDongHoId IS NOT NULL
      )
      SELECT DISTINCT
        UPPER(REPLACE(LTRIM(RTRIM(ISNULL(u.soTai, ''))), 'CM', '')) AS cleanSoTai,
        UPPER(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(u.bienSo, ''))), '-', ''), '.', ''), ' ', '')) AS cleanBienSo
      FROM CombinedVehicles c
      LEFT JOIN [qlpt-namthang].[dbo].[phuongTien] pt WITH (NOLOCK)
        ON (c.soTai IS NOT NULL AND LTRIM(RTRIM(c.soTai)) <> '' AND REPLACE(LTRIM(RTRIM(pt.soTai)), 'CM', '') = REPLACE(LTRIM(RTRIM(c.soTai)), 'CM', ''))
        OR (c.bienSo IS NOT NULL AND LTRIM(RTRIM(c.bienSo)) <> '' AND REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(pt.bienKiemSoat)), '-', ''), '.', ''), ' ', '') = REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(c.bienSo)), '-', ''), '.', ''), ' ', ''))
      CROSS APPLY (
        VALUES
          (c.soTai, c.bienSo),
          (pt.soTai, pt.bienKiemSoat)
      ) u(soTai, bienSo)
      WHERE (u.soTai IS NOT NULL AND LTRIM(RTRIM(u.soTai)) <> '')
         OR (u.bienSo IS NOT NULL AND LTRIM(RTRIM(u.bienSo)) <> '')
    `);

    const soTais = Array.from(
      new Set(
        (res.recordset || [])
          .map((r: any) => String(r.cleanSoTai || '').replace(/[^A-Z0-9]/gi, '').toUpperCase())
          .filter(Boolean)
      )
    );
    const bienSos = Array.from(
      new Set(
        (res.recordset || [])
          .map((r: any) => String(r.cleanBienSo || '').replace(/[^A-Z0-9]/gi, '').toUpperCase())
          .filter(Boolean)
      )
    );

    if (soTais.length === 0 && bienSos.length === 0) return empty;

    const stIn = soTais.map((s) => `N'${s}'`).join(',');
    const bsIn = bienSos.map((b) => `N'${b}'`).join(',');

    const buildCond = (stCol: string, bsCol: string, extraBsCol?: string) => {
      const parts: string[] = [];
      if (stIn) {
        parts.push(`REPLACE(LTRIM(RTRIM(ISNULL(${stCol}, ''))), 'CM', '') IN (${stIn})`);
      }
      if (bsIn) {
        parts.push(`REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(${bsCol}, ''))), '-', ''), '.', ''), ' ', '') IN (${bsIn})`);
        if (extraBsCol) {
          parts.push(`REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(${extraBsCol}, ''))), '-', ''), '.', ''), ' ', '') IN (${bsIn})`);
        }
      }
      return parts.length > 0 ? `(${parts.join(' OR ')})` : '1=1';
    };

    return {
      hasScope: true,
      dhNoAlias: buildCond('soHieu', 'bienSo'),
      dhAlias: buildCond('dh.soHieu', 'dh.bienSo'),
      srcNoAlias: buildCond('soTai', 'bienKiemSoat', tableName === 'duLieuCuocXanhSm' ? 'driverVehiclePlate' : undefined),
      srcAlias: (alias: string, extraPlateCol?: string) =>
        buildCond(`${alias}soTai`, `${alias}bienKiemSoat`, extraPlateCol ? `${alias}${extraPlateCol}` : undefined),
      hdNoAlias: buildCond('soTai', 'bienKiemSoat'),
      hdAlias: buildCond('h.soTai', 'h.bienKiemSoat'),
    };
  } catch (err) {
    console.warn('[buildVehicleScopeConditions] Fallback full shift:', err);
    return empty;
  }
}

/**
 * Cập nhật ngay chữ ký trạng thái của ca sau khi các route đơn lẻ (Quá 5h / Gán cuốc / Trừ cuốc)
 * đã tự đồng bộ xong, giúp lệnh tiếp theo không chạy lại autoMatchAllSourcesWithDongHo không cần thiết.
 */
export async function refreshAutoMatchSignature(
  pool: sql.ConnectionPool,
  caDoiSoat?: string | null,
  congTyId?: number | null
): Promise<void> {
  const caKey = normalizeCaDoiSoatKey(caDoiSoat);
  if (!caKey || !/^\d{4}-\d{2}-\d{2}$/.test(caKey)) return;
  try {
    const afterInfo = await queryShiftSourceSignature(pool, caKey);
    writeSharedSig(`${caKey}_ALL`, afterInfo.sig);
    if (congTyId && Number(congTyId) >= 1 && Number(congTyId) <= 6) {
      writeSharedSig(`${caKey}_CTY${Number(congTyId)}`, afterInfo.sig);
    } else {
      for (let c = 1; c <= 6; c++) {
        writeSharedSig(`${caKey}_CTY${c}`, afterInfo.sig);
      }
    }
  } catch {}
}
