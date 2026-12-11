import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const RENAME_RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RENAME_MAX_ATTEMPTS = 5;

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * tmp → 目标文件的原子替换。Windows 下杀软/索引器短暂占用会让 rename 报 EPERM/EBUSY，
 * 先指数退避重试，仍失败才退回非原子的 copy（此时目标已有 .bak 兜底）。
 */
export function atomicReplaceFile(tmpFile: string, targetFile: string): void {
  for (let attempt = 1; attempt <= RENAME_MAX_ATTEMPTS; attempt++) {
    try {
      fs.renameSync(tmpFile, targetFile);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code ?? '';
      if (!RENAME_RETRY_CODES.has(code) || attempt === RENAME_MAX_ATTEMPTS) break;
      sleepSync(15 * 2 ** (attempt - 1));
    }
  }
  fs.copyFileSync(tmpFile, targetFile);
  try {
    fs.unlinkSync(tmpFile);
  } catch {
    // ignore cleanup error
  }
}

/** 把无法解析的账本文件复制为 `<name>.corrupt-<时间戳>`，保留现场供人工恢复。 */
export function quarantineCorruptLedger(files: string[]): void {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const file of files) {
    try {
      if (!fs.existsSync(file)) continue;
      // 同一份损坏内容只留一份现场：账本读取是高频路径，否则每次读都会再复制一个新文件
      let contentHash: string | null = null;
      try {
        contentHash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
      } catch {
        contentHash = null;
      }
      if (contentHash) {
        const dir = path.dirname(file);
        const prefix = `${path.basename(file)}.corrupt-`;
        const dup = fs
          .readdirSync(dir)
          .filter((f) => f.startsWith(prefix))
          .some((f) => {
            try {
              const h = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex');
              return h === contentHash;
            } catch {
              return false;
            }
          });
        if (dup) continue;
      }
      fs.copyFileSync(file, `${file}.corrupt-${stamp}`);
      console.error(`[ledger] 账本无法解析，已隔离留档：${file}.corrupt-${stamp}`);
    } catch {
      // 隔离失败不阻断读取
    }
  }
}
