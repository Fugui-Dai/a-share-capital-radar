import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileLockReentrancyError, FileLockTimeoutError, listHeldLocks, withFileLock } from '@/lib/file-lock';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qr-lock-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('跨进程文件锁', () => {
  it('串行化并发任务，临界区不重叠', async () => {
    let active = 0;
    let maxActive = 0;
    const order: number[] = [];

    await Promise.all(
      [0, 1, 2, 3].map((i) =>
        withFileLock(
          'ledger',
          async () => {
            active++;
            maxActive = Math.max(maxActive, active);
            await new Promise((r) => setTimeout(r, 10));
            order.push(i);
            active--;
          },
          dir
        )
      )
    );

    expect(maxActive).toBe(1);
    expect(order.length).toBe(4);
  });

  it('任务抛错后仍释放锁', async () => {
    await expect(
      withFileLock(
        'ledger',
        () => {
          throw new Error('boom');
        },
        dir
      )
    ).rejects.toThrow('boom');
    expect(listHeldLocks(dir)).toEqual([]);

    const value = await withFileLock('ledger', () => 42, dir);
    expect(value).toBe(42);
  });

  it('同上下文重入立即抛错，不会永久自锁', async () => {
    await expect(
      withFileLock(
        'ledger',
        async () => {
          await withFileLock('ledger', () => 'inner', dir);
        },
        dir
      )
    ).rejects.toBeInstanceOf(FileLockReentrancyError);
  });

  it('回收崩溃进程遗留的旧锁', async () => {
    const lockDir = path.join(dir, '.locks');
    fs.mkdirSync(lockDir, { recursive: true });
    const stale = path.join(lockDir, 'ledger.lock');
    fs.writeFileSync(stale, 'dead:holder', 'utf8');
    const old = new Date(Date.now() - 10 * 60 * 1000);
    fs.utimesSync(stale, old, old);

    const value = await withFileLock('ledger', () => 'ok', dir);
    expect(value).toBe('ok');
  });

  it('不会误删他人的活跃锁，并在超时后如实失败', async () => {
    const lockDir = path.join(dir, '.locks');
    fs.mkdirSync(lockDir, { recursive: true });
    const fresh = path.join(lockDir, 'ledger.lock');
    fs.writeFileSync(fresh, 'other-process:token', 'utf8');

    await expect(withFileLock('ledger', () => 'x', dir, 800)).rejects.toBeInstanceOf(FileLockTimeoutError);
    expect(fs.readFileSync(fresh, 'utf8')).toBe('other-process:token');
  });
});
