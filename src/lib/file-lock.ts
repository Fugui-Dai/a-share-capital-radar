/**
 * 跨进程文件互斥锁。
 *
 * 为什么需要：`withPaperAccountLock` / `withGlobalPaperLock` / `withEvolutionLock`
 * 原本只是进程内 `globalThis` Promise 链。一旦同时存在两个 Node 进程
 * （例如 `npm run dev` 与 `next start` 并行、或 Windows 服务 + 手动启动），
 * 两边的写队列互不可见，会互相覆盖账本。
 *
 * 实现：`data/.locks/<name>.lock` 以 `wx`（O_EXCL）原子创建；持有期间每 10s 刷新
 * mtime 作为心跳；崩溃残留的锁在超过 `STALE_MS` 后被下一个持有者回收。
 * 释放时校验 token，避免误删别人的锁。
 *
 * 边界：这是「协作式」锁 —— 只保护同样走本模块的写入者；不阻止外部进程直接改文件。
 * 且不可重入：同一异步上下文重复获取同一把锁会立即抛错（否则会死等自己）。
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getTenantDataDir } from './tenant-context';

const LOCK_DIR_NAME = '.locks';
const HEARTBEAT_MS = 10_000;
/** 超过该时长无心跳视为持有者已崩溃（异步任务间隙 10s 心跳可刷新，余量 12 倍） */
const STALE_MS = 120_000;
const RETRY_MS = 15;
/** 获取超时必须大于 STALE_MS，否则持有者崩溃后等待者会先超时 */
const DEFAULT_ACQUIRE_TIMEOUT_MS = 150_000;
const HEARTBEAT_FAIL_ALERT = 3;

const heldLocks = new AsyncLocalStorage<ReadonlySet<string>>();
/** 本进程当前确实持有的锁名（用于区分「上下文残留」与「真正持锁」） */
const activeLocks = new Set<string>();

/** 当前异步上下文是否已持有某把锁（用于重入检测）。 */
export function isLockHeldByCurrentContext(name: string): boolean {
  return activeLocks.has(name) && (heldLocks.getStore()?.has(name) ?? false);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function lockFilePath(name: string, dirOverride?: string): string {
  const dir = path.join(dirOverride ?? getTenantDataDir(), LOCK_DIR_NAME);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${name}.lock`);
}

export class FileLockTimeoutError extends Error {
  constructor(name: string) {
    super(`跨进程文件锁获取超时: ${name}`);
    this.name = 'FileLockTimeoutError';
  }
}

export class FileLockReentrancyError extends Error {
  constructor(name: string) {
    super(`检测到同上下文重入获取文件锁 ${name}：会永久自锁，已拒绝`);
    this.name = 'FileLockReentrancyError';
  }
}

function tryBreakStale(file: string): boolean {
  try {
    const st = fs.statSync(file);
    if (Date.now() - st.mtimeMs <= STALE_MS) return false;
    fs.unlinkSync(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * 在跨进程互斥下执行 task。同一进程内的并发仍应由调用方的 Promise 链串行化。
 * `dirOverride` 仅供单元测试注入临时目录，生产调用一律省略。
 */
export async function withFileLock<T>(
  name: string,
  task: () => Promise<T> | T,
  dirOverride?: string,
  acquireTimeoutMs: number = DEFAULT_ACQUIRE_TIMEOUT_MS
): Promise<T> {
  if (isLockHeldByCurrentContext(name)) throw new FileLockReentrancyError(name);

  const file = lockFilePath(name, dirOverride);
  const token = `${process.pid}:${crypto.randomUUID()}`;
  const started = Date.now();

  for (;;) {
    try {
      const fd = fs.openSync(file, 'wx');
      try {
        fs.writeFileSync(fd, token, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw err;
      if (tryBreakStale(file)) continue;
      if (Date.now() - started > acquireTimeoutMs) throw new FileLockTimeoutError(name);
      await delay(RETRY_MS);
    }
  }

  let heartbeatFailures = 0;
  const heartbeat = setInterval(() => {
    try {
      if (fs.readFileSync(file, 'utf8') !== token) {
        heartbeatFailures += 1;
        console.error(`[file-lock] 锁 ${name} 的 token 已被替换，可能被判定为陈旧并回收`);
        return;
      }
      const now = new Date();
      fs.utimesSync(file, now, now);
      heartbeatFailures = 0;
    } catch {
      heartbeatFailures += 1;
      if (heartbeatFailures === HEARTBEAT_FAIL_ALERT) {
        console.error(`[file-lock] 锁 ${name} 心跳连续失败 ${heartbeatFailures} 次，互斥可能已失效`);
      }
    }
  }, HEARTBEAT_MS);
  heartbeat.unref?.();

  try {
    const nextHeld = new Set(heldLocks.getStore() ?? []);
    nextHeld.add(name);
    activeLocks.add(name);
    return await heldLocks.run(nextHeld, task);
  } finally {
    activeLocks.delete(name);
    clearInterval(heartbeat);
    try {
      if (fs.readFileSync(file, 'utf8') === token) fs.unlinkSync(file);
    } catch {
      // 已被回收或不存在
    }
  }
}

/** 测试 / 运维用：当前租户持有的锁文件列表。 */
export function listHeldLocks(dirOverride?: string): string[] {
  try {
    const dir = path.join(dirOverride ?? getTenantDataDir(), LOCK_DIR_NAME);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.lock'));
  } catch {
    return [];
  }
}
