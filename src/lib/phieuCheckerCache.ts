// In-memory + shared tmpdir cache for ShiftWorks & Import Payload in Phieu Checker
// Synchronized across all PM2 cluster workers via checkerCache dataVersion
import crypto from 'crypto';
import { getCheckerDataVersion, invalidateCheckerCache } from './checkerCache';

interface VersionedCacheItem<T = any> {
  timestamp: number;
  dataVersion: number;
  data: T;
}

interface NodeFsSync {
  existsSync(p: string): boolean;
  readFileSync(p: string, enc: string): string;
  writeFileSync(p: string, data: string, enc: string): void;
  unlinkSync?(p: string): void;
}

let serverFs: NodeFsSync | null = null;
let tmpDirPath = '';

if (typeof window === 'undefined' && typeof process !== 'undefined' && process.versions?.node) {
  try {
    const req = eval('require') as NodeRequire;
    serverFs = req('fs') as NodeFsSync;
    const osMod = req('os') as { tmpdir(): string };
    tmpDirPath = osMod.tmpdir();
  } catch {
    serverFs = null;
  }
}

const shiftWorksCache = new Map<string, VersionedCacheItem<any[]>>();
const importBundleCache = new Map<string, VersionedCacheItem<any>>();
const CACHE_TTL_MS = 180 * 1000; // 180 giây TTL (tự động hủy tức thì ngay khi dataVersion thay đổi)

function getSharedFilePath(prefix: string, key: string): string {
  if (!tmpDirPath) return '';
  const hash = crypto.createHash('md5').update(key).digest('hex').slice(0, 16);
  const req = eval('require') as NodeRequire;
  const pathMod = req('path') as { join(...parts: string[]): string };
  return pathMod.join(tmpDirPath, `${prefix}_${hash}.json`);
}

function readCacheEntry<T>(
  memMap: Map<string, VersionedCacheItem<T>>,
  prefix: string,
  key: string
): T | null {
  const currentVersion = getCheckerDataVersion();
  const now = Date.now();
  const item = memMap.get(key);
  if (item) {
    if (item.dataVersion === currentVersion && now - item.timestamp < CACHE_TTL_MS) {
      return item.data;
    }
    if (item.dataVersion !== currentVersion) {
      memMap.delete(key);
    }
  }

  if (serverFs && tmpDirPath) {
    try {
      const fp = getSharedFilePath(prefix, key);
      if (fp && serverFs.existsSync(fp)) {
        const parsed = JSON.parse(serverFs.readFileSync(fp, 'utf8')) as VersionedCacheItem<T>;
        if (
          parsed &&
          parsed.dataVersion === currentVersion &&
          now - parsed.timestamp < CACHE_TTL_MS &&
          parsed.data !== undefined
        ) {
          memMap.set(key, parsed);
          return parsed.data;
        }
      }
    } catch {
      // Ignore concurrent read/write error
    }
  }

  return null;
}

function writeCacheEntry<T>(
  memMap: Map<string, VersionedCacheItem<T>>,
  prefix: string,
  key: string,
  data: T
): void {
  const entry: VersionedCacheItem<T> = {
    timestamp: Date.now(),
    dataVersion: getCheckerDataVersion(),
    data,
  };
  memMap.set(key, entry);

  if (serverFs && tmpDirPath) {
    try {
      const fp = getSharedFilePath(prefix, key);
      if (fp) {
        serverFs.writeFileSync(fp, JSON.stringify(entry), 'utf8');
      }
    } catch {
      // Ignore disk write error
    }
  }
}

export function getCachedShiftWorks(key: string): any[] | null {
  return readCacheEntry(shiftWorksCache, 'appchecker_sw_v3', key);
}

export function setCachedShiftWorks(key: string, data: any[]): void {
  writeCacheEntry(shiftWorksCache, 'appchecker_sw_v3', key, data);
}

export function getCachedImportBundle(key: string): any | null {
  return readCacheEntry(importBundleCache, 'appchecker_imp_v3', key);
}

export function setCachedImportBundle(key: string, data: any): void {
  writeCacheEntry(importBundleCache, 'appchecker_imp_v3', key, data);
}

/**
 * Xóa cache của Phiếu Checker và Đối soát Checker trên mọi PM2 worker:
 * - Tăng dataVersion toàn cục trong checkerCache (vô hiệu hóa cả RAM lẫn file tmp trên mọi worker)
 */
export function invalidateShiftWorksCache(caDoiSoat?: string): void {
  invalidateCheckerCache('phieu-checker-update');
  if (!caDoiSoat) {
    shiftWorksCache.clear();
    importBundleCache.clear();
    return;
  }
  for (const key of shiftWorksCache.keys()) {
    if (key.startsWith(caDoiSoat)) {
      shiftWorksCache.delete(key);
    }
  }
  for (const key of importBundleCache.keys()) {
    if (key.startsWith(caDoiSoat)) {
      importBundleCache.delete(key);
    }
  }
}
