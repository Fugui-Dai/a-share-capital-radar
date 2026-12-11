import { getDataRoot } from './tenant-context';
import fs from 'fs';
import path from 'path';

export interface DiskCacheEntry<T> {
  value: T;
  savedAt: number;
  expiresAt: number;
  lastAccessAt: number;
}

interface DiskCacheFileSchema<T> {
  version: number;
  updatedAt: string;
  entries: Record<string, DiskCacheEntry<T>>;
}

export interface DiskCacheOptions {
  /** Cache namespace file stem under data/cache/<name>.json */
  name: string;
  /** Maximum number of entries retained (LRU eviction beyond cap) */
  maxEntries: number;
  /** Default TTL in milliseconds */
  defaultTtlMs: number;
  /** Optional override directory (used by unit tests) */
  cacheDir?: string;
  /** Debounce delay for disk flushes (ms) */
  flushDelayMs?: number;
}

const CACHE_SCHEMA_VERSION = 1;
const DEFAULT_CACHE_DIR = path.join(getDataRoot(), 'cache');

/**
 * Bounded, atomic, debounced L2 server disk cache for slow-changing public market data
 * (historical daily/weekly K-lines, financial snapshots, symbol metadata).
 *
 * Strictly NEVER used for mutable user ledgers (cash/positions/fills) or live orderbook ticks.
 */
export class BoundedDiskCache<T> {
  private readonly filePath: string;
  private readonly dirPath: string;
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly flushDelayMs: number;
  private map = new Map<string, DiskCacheEntry<T>>();
  private loaded = false;
  private dirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(opts: DiskCacheOptions) {
    this.dirPath = opts.cacheDir ?? DEFAULT_CACHE_DIR;
    this.filePath = path.join(this.dirPath, `${opts.name}.json`);
    this.maxEntries = Math.max(10, opts.maxEntries);
    this.defaultTtlMs = Math.max(1_000, opts.defaultTtlMs);
    this.flushDelayMs = Math.max(0, opts.flushDelayMs ?? 1_500);
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as Partial<DiskCacheFileSchema<T>>;
      if (parsed.version !== CACHE_SCHEMA_VERSION || !parsed.entries || typeof parsed.entries !== 'object') {
        return;
      }
      const now = Date.now();
      for (const [k, entry] of Object.entries(parsed.entries)) {
        if (
          entry &&
          typeof entry.expiresAt === 'number' &&
          entry.expiresAt > now &&
          entry.value !== undefined
        ) {
          this.map.set(k, {
            value: entry.value,
            savedAt: typeof entry.savedAt === 'number' ? entry.savedAt : now,
            expiresAt: entry.expiresAt,
            lastAccessAt: typeof entry.lastAccessAt === 'number' ? entry.lastAccessAt : now,
          });
        }
      }
    } catch {
      // Corrupted cache file is safely ignored and overwritten on next flush
      this.map.clear();
    }
  }

  private scheduleFlush(): void {
    this.dirty = true;
    if (this.flushDelayMs === 0) {
      this.flushSync();
      return;
    }
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushSync();
    }, this.flushDelayMs);
    // Allow Node to exit cleanly without being blocked by pending cache flush timer
    if (typeof this.flushTimer.unref === 'function') {
      this.flushTimer.unref();
    }
  }

  private pruneAndEvict(now: number): void {
    for (const [k, v] of this.map.entries()) {
      if (v.expiresAt <= now) {
        this.map.delete(k);
      }
    }
    if (this.map.size <= this.maxEntries) return;
    const sorted = [...this.map.entries()].sort(
      (a, b) => a[1].lastAccessAt - b[1].lastAccessAt
    );
    const removeCount = this.map.size - this.maxEntries;
    for (let i = 0; i < removeCount; i++) {
      this.map.delete(sorted[i][0]);
    }
  }

  get(key: string): T | null {
    this.ensureLoaded();
    const hit = this.map.get(key);
    if (!hit) return null;
    const now = Date.now();
    if (hit.expiresAt <= now) {
      this.map.delete(key);
      return null;
    }
    hit.lastAccessAt = now;
    return hit.value;
  }

  getMeta(key: string): { value: T; savedAt: number; expiresAt: number } | null {
    this.ensureLoaded();
    const hit = this.map.get(key);
    if (!hit) return null;
    const now = Date.now();
    if (hit.expiresAt <= now) {
      this.map.delete(key);
      return null;
    }
    hit.lastAccessAt = now;
    return { value: hit.value, savedAt: hit.savedAt, expiresAt: hit.expiresAt };
  }

  set(key: string, value: T, ttlMs?: number): void {
    this.ensureLoaded();
    const now = Date.now();
    const ttl = typeof ttlMs === 'number' && ttlMs > 0 ? ttlMs : this.defaultTtlMs;
    this.map.set(key, {
      value,
      savedAt: now,
      expiresAt: now + ttl,
      lastAccessAt: now,
    });
    if (this.map.size > this.maxEntries) {
      this.pruneAndEvict(now);
    }
    this.scheduleFlush();
  }

  flushSync(): void {
    if (!this.dirty) return;
    this.dirty = false;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    const now = Date.now();
    this.pruneAndEvict(now);
    try {
      if (!fs.existsSync(this.dirPath)) {
        fs.mkdirSync(this.dirPath, { recursive: true });
      }
      const entriesObj: Record<string, DiskCacheEntry<T>> = {};
      for (const [k, v] of this.map.entries()) {
        entriesObj[k] = v;
      }
      const payload: DiskCacheFileSchema<T> = {
        version: CACHE_SCHEMA_VERSION,
        updatedAt: new Date(now).toISOString(),
        entries: entriesObj,
      };
      const tmpPath = `${this.filePath}.${process.pid}.${now}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf-8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Disk write errors are non-fatal; in-memory data continues operating normally
    }
  }

  clear(): number {
    this.ensureLoaded();
    const count = this.map.size;
    this.map.clear();
    this.dirty = false;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    try {
      if (fs.existsSync(this.filePath)) {
        fs.unlinkSync(this.filePath);
      }
    } catch {
      // ignore
    }
    return count;
  }

  size(): number {
    this.ensureLoaded();
    return this.map.size;
  }
}

type GlobalDiskCaches = {
  globalKline?: BoundedDiskCache<unknown>;
  aShareDaily?: BoundedDiskCache<unknown>;
};

const diskRegistryKey = '__aShareRadarDiskCaches_v1__' as const;

function getDiskRegistry(): GlobalDiskCaches {
  const g = globalThis as unknown as Record<string, GlobalDiskCaches | undefined>;
  if (!g[diskRegistryKey]) {
    g[diskRegistryKey] = {};
  }
  return g[diskRegistryKey]!;
}

/**
 * Shared L2 disk cache for global daily K-line bars (18h TTL, max 1200 symbols).
 */
export function getGlobalKlineDiskCache<T>(): BoundedDiskCache<T> {
  const reg = getDiskRegistry();
  if (!reg.globalKline) {
    reg.globalKline = new BoundedDiskCache<unknown>({
      name: 'global-kline-l2',
      maxEntries: 1200,
      defaultTtlMs: 18 * 3_600_000,
      flushDelayMs: 1_800,
    });
  }
  return reg.globalKline as BoundedDiskCache<T>;
}

/**
 * Shared L2 disk cache for A-share daily K-line bars (12h TTL, max 1000 symbols).
 */
export function getAShareDailyDiskCache<T>(): BoundedDiskCache<T> {
  const reg = getDiskRegistry();
  if (!reg.aShareDaily) {
    reg.aShareDaily = new BoundedDiskCache<unknown>({
      name: 'a-share-daily-l2',
      maxEntries: 1000,
      defaultTtlMs: 12 * 3_600_000,
      flushDelayMs: 1_800,
    });
  }
  return reg.aShareDaily as BoundedDiskCache<T>;
}

/**
 * Clears all server L2 disk caches (called by /api/cache/clear).
 */
export function clearAllDiskCaches(): { globalKlineCleared: number; aShareDailyCleared: number } {
  const globalKlineCleared = getGlobalKlineDiskCache().clear();
  const aShareDailyCleared = getAShareDailyDiskCache().clear();
  return { globalKlineCleared, aShareDailyCleared };
}
