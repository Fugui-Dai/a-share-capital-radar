/**
 * 系统全盘初始化 · 持久化数据清空器
 *
 * 「初始化」必须回到真正的出厂态：data/ 下所有落盘文件与子目录（含访客沙箱、
 * 行情/季报缓存、特征快照、审计流水、学习日志、模型与赛马档案）一律删除，
 * 以及 docs/ 下由运行时生成的旧业绩报告。
 *
 * 注意事项：
 * - 只允许 owner 调用（由 API 层守卫），且必须在账户与全局写锁内部执行，
 *   避免守护进程在删除与重建之间把旧账本写回来；
 * - 删除后由调用方立刻写入全新的 ¥100万 / 0 持仓 / 托管暂停 账户；
 * - 所有被删文件在读取端都有「文件不存在 → 干净默认值」的回退，不会报错。
 */
import fs from 'node:fs';
import path from 'node:path';
import { getTenantDataDir } from './tenant-context';

export interface FullResetReport {
  removedFiles: string[];
  removedDirs: string[];
  removedDocs: string[];
  /** 受保护而未被删除的主机配置（如 data/config.json 里的 Tushare Token / 阈值） */
  keptFiles: string[];
  errors: string[];
  freedBytes: number;
}

/**
 * 「初始化」只应清空交易/行情/学习数据，绝不删除主机配置。
 * data/config.json 存放 Tushare Token 与量比阈值，删掉会静默丢失且无任何提示。
 */
export const RESET_PROTECTED_FILES: readonly string[] = ['config.json'];

/**
 * 跨进程锁目录必须保留：全盘初始化本身就在账本锁内执行，
 * 删掉 `data/.locks/paper-account.lock` 会让另一个进程立刻抢到锁并写回旧账本。
 */
export const RESET_PROTECTED_DIRS: readonly string[] = ['.locks'];

/**
 * 判断 data/ 下的相对路径是否为受保护配置。
 * 文件名白名单只匹配根层；锁目录 `.locks` 在**任意层级**都受保护
 * （访客沙箱同样在 `users/<id>/.locks/` 下取锁）。
 */
export function isProtectedResetPath(relPath: string): boolean {
  const rel = relPath.split(path.sep).join('/');
  if (RESET_PROTECTED_FILES.includes(rel)) return true;
  // 任意层级的锁目录都要保留：访客沙箱同样在 users/<qr_uid>/.locks/ 下取锁
  return RESET_PROTECTED_DIRS.some((dir) => rel === dir || rel.startsWith(`${dir}/`) || rel.includes(`/${dir}/`));
}

/** 运行期自动生成的旧业绩报告，删除后由策略基准回滚 / 下次复盘重新生成。 */
const GENERATED_DOCS = [
  path.join('docs', 'STRATEGY_FACTORS.md'),
  path.join('docs', 'STRATEGY_UPGRADE_BRIEF.md'),
];

interface WalkEntry {
  abs: string;
  rel: string;
  isDir: boolean;
  size: number;
}

/** Windows 上文件被并发写入时 unlink 会抛 EPERM/EBUSY，短暂等待后重试即可成功。 */
function unlinkWithRetry(abs: string, attempts = 4): boolean {
  for (let i = 0; i < attempts; i += 1) {
    try {
      fs.unlinkSync(abs);
      return true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      // 宿主 safe-delete 等非文件锁错误不做重试，直接如实上报
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') return false;
      try {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
      } catch {
        // 极端环境下没有 SharedArrayBuffer，直接进入下一次重试
      }
    }
  }
  return false;
}

function walk(root: string, rel = ''): WalkEntry[] {
  const dir = path.join(root, rel);
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: WalkEntry[] = [];
  for (const entry of entries) {
    const childRel = rel ? path.join(rel, entry.name) : entry.name;
    const abs = path.join(root, childRel);
    if (entry.isDirectory()) {
      out.push({ abs, rel: childRel, isDir: true, size: 0 });
      out.push(...walk(root, childRel));
    } else if (entry.isFile()) {
      let size = 0;
      try {
        size = fs.statSync(abs).size;
      } catch {
        size = 0;
      }
      out.push({ abs, rel: childRel, isDir: false, size });
    }
  }
  return out;
}

/** 兜底清扫 docs/ 下原子写失败遗留的 *.tmp（基准回滚会重新生成报告，可能再次残留）。 */
export function sweepDocsTempFiles(): string[] {
  const removed: string[] = [];
  try {
    const docsDir = path.join(process.cwd(), 'docs');
    for (const name of fs.readdirSync(docsDir)) {
      if (!name.endsWith('.tmp')) continue;
      const abs = path.join(docsDir, name);
      if (unlinkWithRetry(abs)) removed.push(`docs/${name}`);
    }
  } catch {
    // docs 目录不存在时无需处理
  }
  return removed;
}

export interface ResetOptions {
  /** 覆盖 data 根目录（默认当前租户目录；测试用） */
  dataRoot?: string;
  /** 覆盖 docs 根目录（默认 process.cwd()/docs；测试用） */
  docsRoot?: string;
}

export function resetAllPersistedData(options?: ResetOptions): FullResetReport {
  const root = options?.dataRoot ?? getTenantDataDir();
  const docsRoot = options?.docsRoot ?? path.join(process.cwd(), 'docs');
  const report: FullResetReport = {
    removedFiles: [],
    removedDirs: [],
    removedDocs: [],
    keptFiles: [],
    errors: [],
    freedBytes: 0,
  };

  const entries = walk(root);

  // 1) 先删文件（受保护配置原样保留）
  for (const entry of entries) {
    if (entry.isDir) continue;
    const rel = entry.rel.split(path.sep).join('/');
    if (isProtectedResetPath(rel)) {
      report.keptFiles.push(rel);
      continue;
    }
    if (unlinkWithRetry(entry.abs)) {
      report.removedFiles.push(rel);
      report.freedBytes += entry.size;
    } else {
      report.errors.push(rel);
    }
  }

  // 2) 自底向上清理空目录（含 users/<qr_uid>/ 这类访客沙箱）
  const dirs = entries
    .filter((e) => e.isDir)
    .sort((a, b) => b.rel.length - a.rel.length);
  for (const dir of dirs) {
    const dirRel = dir.rel.split(path.sep).join('/');
    if (isProtectedResetPath(dirRel)) continue;
    try {
      if (fs.readdirSync(dir.abs).length > 0) continue;
      fs.rmdirSync(dir.abs);
      report.removedDirs.push(dir.rel.split(path.sep).join('/'));
    } catch {
      // 目录非空或被占用时保留，不视为失败
    }
  }

  // 3) 旧业绩报告 + 写入中途遗留的 *.tmp（原子写失败时会残留）
  const docsTargets = [...GENERATED_DOCS];
  try {
    for (const name of fs.readdirSync(docsRoot)) {
      if (name.endsWith('.tmp')) docsTargets.push(path.join('docs', name));
    }
  } catch {
    // docs 目录不存在时无需处理
  }
  for (const rel of docsTargets) {
    const abs = path.join(path.dirname(docsRoot), rel);
    try {
      if (!fs.existsSync(abs)) continue;
      const size = fs.statSync(abs).size;
      if (unlinkWithRetry(abs)) {
        report.removedDocs.push(rel.split(path.sep).join('/'));
        report.freedBytes += size;
      } else {
        report.errors.push(rel.split(path.sep).join('/'));
      }
    } catch {
      report.errors.push(rel.split(path.sep).join('/'));
    }
  }

  return report;
}
