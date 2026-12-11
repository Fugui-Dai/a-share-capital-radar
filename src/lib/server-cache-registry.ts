import { getDataRoot } from './tenant-context';
import fs from 'fs';
import path from 'path';

const REGISTRY_KEY = '__appServerCacheClearers__' as const;

const KNOWN_GLOBAL_CACHE_KEYS = [
  '__globalMarketFeedCache__',
  '__globalMarketKlineCache__',
  '__globalHotYahooCache__',
  '__globalLastGoodFx__',
  '__globalBacktestHistCache__',
  '__stealthSleeperCache__',
] as const;

const DATA_DIR = getDataRoot();
const DISK_CACHE_FILES = [
  'sse-daily-shares-cache.json',
  'sse-shares-history.json',
  'etf-quarterly-gmbd-v2.json',
  'industry-map.json',
  'quarterly-cache.json',
] as const;

function getClearerMap(): Map<string, () => void> {
  const g = globalThis as unknown as Record<
    string,
    Map<string, () => void> | undefined
  >;
  if (!g[REGISTRY_KEY]) {
    g[REGISTRY_KEY] = new Map<string, () => void>();
  }
  return g[REGISTRY_KEY]!;
}

/** Register a module's in-memory cache reset handler for one-click global clear. */
export function registerServerCacheClearer(name: string, fn: () => void): void {
  getClearerMap().set(name, fn);
}

export interface ClearServerCachesReport {
  clearedMemoryModules: string[];
  clearedDiskFiles: string[];
  clearedAt: string;
}

/**
 * Purges all registered server in-memory caches, known globalThis cache keys,
 * and market-data disk cache files under data/, while strictly preserving
 * paper-trading ledgers (paper-account*.json, global-paper-accounts*.json) and config.json.
 */
export function clearAllServerCaches(): ClearServerCachesReport {
  const clearedMemoryModules: string[] = [];
  const clearedDiskFiles: string[] = [];

  for (const [name, clearFn] of getClearerMap().entries()) {
    try {
      clearFn();
      clearedMemoryModules.push(name);
    } catch {
      // keep clearing remaining modules
    }
  }

  const g = globalThis as unknown as Record<string, unknown>;
  for (const key of KNOWN_GLOBAL_CACHE_KEYS) {
    if (key in g && g[key] !== undefined) {
      const val = g[key];
      if (val instanceof Map) {
        val.clear();
      } else {
        delete g[key];
      }
      if (!clearedMemoryModules.includes(`global:${key}`)) {
        clearedMemoryModules.push(`global:${key}`);
      }
    }
  }

  for (const relFile of DISK_CACHE_FILES) {
    const absPath = path.join(DATA_DIR, relFile);
    try {
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
        clearedDiskFiles.push(relFile);
      }
    } catch {
      // ignore locked/unlinked errors
    }
  }

  const quartersDir = path.join(DATA_DIR, 'quarters');
  try {
    if (fs.existsSync(quartersDir)) {
      const files = fs.readdirSync(quartersDir);
      for (const f of files) {
        if (f.endsWith('.json')) {
          try {
            fs.unlinkSync(path.join(quartersDir, f));
            clearedDiskFiles.push(`quarters/${f}`);
          } catch {
            // ignore
          }
        }
      }
    }
  } catch {
    // ignore
  }

  return {
    clearedMemoryModules,
    clearedDiskFiles,
    clearedAt: new Date().toISOString(),
  };
}
