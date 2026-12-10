import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { BoundedDiskCache } from '@/lib/disk-cache';

const tmpDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-disk-cache-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors on Windows
    }
  }
});

describe('BoundedDiskCache (Server L2 Disk Cache)', () => {
  it('persists entries atomically and reloads cleanly in a new instance', () => {
    const dir = makeTempDir();
    const cache1 = new BoundedDiskCache<{ bars: number[] }>({
      name: 'test-kline',
      maxEntries: 50,
      defaultTtlMs: 60_000,
      cacheDir: dir,
      flushDelayMs: 0,
    });
    cache1.set('AAPL', { bars: [100, 102, 105] });
    cache1.set('NVDA', { bars: [120, 125] });

    const cache2 = new BoundedDiskCache<{ bars: number[] }>({
      name: 'test-kline',
      maxEntries: 50,
      defaultTtlMs: 60_000,
      cacheDir: dir,
      flushDelayMs: 0,
    });
    expect(cache2.get('AAPL')).toEqual({ bars: [100, 102, 105] });
    expect(cache2.get('NVDA')).toEqual({ bars: [120, 125] });
    expect(cache2.size()).toBe(2);
  });

  it('evicts least-recently-used entries beyond maxEntries cap', () => {
    const dir = makeTempDir();
    const cache = new BoundedDiskCache<number>({
      name: 'test-lru',
      maxEntries: 10,
      defaultTtlMs: 60_000,
      cacheDir: dir,
      flushDelayMs: 0,
    });
    for (let i = 0; i < 12; i++) {
      cache.set(`SYM${i}`, i);
    }
    expect(cache.size()).toBeLessThanOrEqual(10);
    expect(cache.get('SYM11')).toBe(11);
  });

  it('recovers gracefully from corrupted cache JSON and supports clear()', () => {
    const dir = makeTempDir();
    const badPath = path.join(dir, 'corrupt.json');
    fs.writeFileSync(badPath, '{not valid json!!!', 'utf-8');

    const cache = new BoundedDiskCache<string>({
      name: 'corrupt',
      maxEntries: 20,
      defaultTtlMs: 60_000,
      cacheDir: dir,
      flushDelayMs: 0,
    });
    expect(cache.get('ANY')).toBeNull();
    cache.set('RECOVERED', 'ok');
    expect(cache.get('RECOVERED')).toBe('ok');

    const cleared = cache.clear();
    expect(cleared).toBe(1);
    expect(cache.size()).toBe(0);
    expect(fs.existsSync(badPath)).toBe(false);
  });
});
