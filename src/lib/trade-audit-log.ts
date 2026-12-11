/**
 * Server-only append-only JSONL trade audit log + short-window clientOrderId idempotency cache.
 * Inspired by quants.md `trade-audit-log` and `paper-trading-runbook`.
 * Never throws or blocks the primary order execution path.
 *
 * 合规要求（见 .agents/rules/institutional-quant-persona.md 第 8 条）：
 * 委托 / 撤单 / 成交必须留存不可篡改流水。因此这里做四件事：
 *   1. 按月分片写 `trade-audit-YYYYMM.jsonl`，**永不截断**（旧实现超 8MB 会丢历史）；
 *   2. 每行带 `seq` + `prevHash` + `sha256` 哈希链，改写任意一行都会暴露；
 *   3. 独立的链头锚点 `audit-head.json` 记录「最新分片 / seq / hash」，使**尾部截断**
 *      （删掉最后 N 行或整个最新月分片）也能被发现 —— 单靠链本身无法发现；
 *   4. 追加操作在 `data/.locks/trade-audit.lock` 下串行，避免双进程写出重复 seq。
 *
 * 已知边界：本机 chmod 级别的对手可以同时改写分片与锚点。真正抗内部人篡改需要外部
 * WORM 存储或服务端签名密钥托管；这里提供的是「低成本、可自证」的完整性证据。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getCurrentTenantId, getTenantDataDir } from './tenant-context';
import { getBeijingDateStr } from './trading-calendar';

export interface TradeAuditEvent {
  timestamp: string;
  event: 'ORDER_SUBMITTED' | 'ORDER_FILLED' | 'ORDER_REJECTED' | 'ORDER_DUPLICATE' | 'ORDER_CANCELLED' | 'FLATTEN_ALL';
  market: string;
  actor: 'AI' | 'MANUAL';
  clientOrderId?: string;
  orderId?: string;
  symbol?: string;
  side?: string;
  orderType?: string;
  notionalRmb?: number;
  price?: number;
  gateVerdict?: 'GO' | 'NO_GO';
  lossAtStopRmb?: number;
  reason?: string;
  /** 旧版单文件 `trade-audit.jsonl` 的历史记录：无哈希链，展示时标记 */
  legacy?: boolean;
}

/** 兼容旧版单文件审计日志（只读）。 */
const LEGACY_AUDIT_FILE = 'trade-audit.jsonl';
const AUDIT_FILE_PREFIX = 'trade-audit-';
const HEAD_FILE = 'audit-head.json';
/** 锚点初始化标记：标记存在但锚点缺失，说明锚点被删除（而非首次升级迁移） */
const HEAD_MARKER = 'audit-head.marker';
const TAMPER_FILE = 'audit-tamper.jsonl';
const GENESIS_HASH = '0'.repeat(64);
const AUDIT_LOCK_STALE_MS = 180_000;
const AUDIT_LOCK_WAIT_MS = 250;

/**
 * 多租户：主机 → data/；访客 → data/users/<qr_uid>/。
 * `dirOverride` 仅供单元测试注入临时目录，生产调用一律省略。
 */
const auditDir = (dirOverride?: string) => dirOverride ?? getTenantDataDir();

export function auditMonthKey(now: Date = new Date()): string {
  return getBeijingDateStr(now).slice(0, 7).replace('-', '');
}

export function auditFileForMonth(monthKey: string, dirOverride?: string): string {
  return path.join(auditDir(dirOverride), `${AUDIT_FILE_PREFIX}${monthKey}.jsonl`);
}

export interface TradeAuditRecord extends TradeAuditEvent {
  /** 全局单调递增序号（跨月分片连续，便于整链校验） */
  seq: number;
  /** 上一行哈希；整条链首行为 64 个 0 */
  prevHash: string;
  /** sha256(prevHash + '\n' + stableJson(body)) */
  hash: string;
}

/** 键名排序后的 JSON 序列化，保证跨进程 / 跨版本可复现同一哈希。 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function computeAuditHash(prevHash: string, body: Omit<TradeAuditRecord, 'hash'>): string {
  return crypto.createHash('sha256').update(`${prevHash}\n${stableStringify(body)}`).digest('hex');
}

interface AuditHead {
  shard: string;
  seq: number;
  hash: string;
  lines: number;
  updatedAt: string;
}

function headFile(dir: string): string {
  return path.join(dir, HEAD_FILE);
}

function readAuditHead(dir: string): AuditHead | null {
  try {
    const raw = fs.readFileSync(headFile(dir), 'utf8');
    const parsed = JSON.parse(raw) as Partial<AuditHead>;
    if (
      typeof parsed.shard === 'string' &&
      typeof parsed.seq === 'number' &&
      typeof parsed.hash === 'string' &&
      typeof parsed.lines === 'number'
    ) {
      return parsed as AuditHead;
    }
    return null;
  } catch {
    return null;
  }
}

function writeAuditHead(dir: string, head: AuditHead): void {
  const target = headFile(dir);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(head), 'utf8');
    fs.renameSync(tmp, target);
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore
    }
  }
}

/** 同步等待（审计锁竞争窗口极短，避免引入异步破坏现有同步调用方）。 */
function sleepSync(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    // 极端环境无 SharedArrayBuffer：退化为忙等
    const end = Date.now() + ms;
    while (Date.now() < end) {
      /* spin */
    }
  }
}

/**
 * 审计专用同步锁：跨进程串行化「读链尾 → 追加 → 更新锚点」。
 * 超时后 fail-open 继续写（审计不得阻塞交易），双进程极端并发下可能产生重复 seq，
 * 届时 `verifyTradeAuditChain` 会如实报错，而不是静默损坏。
 */
function withAuditLockSync<T>(dir: string, fn: () => T): T {
  const lockFile = path.join(dir, '.locks', 'trade-audit.lock');
  try {
    fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  } catch {
    return fn();
  }
  const token = `${process.pid}:${crypto.randomUUID()}`;
  const deadline = Date.now() + AUDIT_LOCK_WAIT_MS;
  for (;;) {
    try {
      fs.writeFileSync(lockFile, token, { flag: 'wx' });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') return fn();
      try {
        const st = fs.statSync(lockFile);
        if (Date.now() - st.mtimeMs > AUDIT_LOCK_STALE_MS) {
          fs.unlinkSync(lockFile);
          continue;
        }
      } catch {
        // 锁刚被释放，重试
      }
      if (Date.now() > deadline) return fn();
      sleepSync(4);
    }
  }
  try {
    return fn();
  } finally {
    try {
      if (fs.readFileSync(lockFile, 'utf8') === token) fs.unlinkSync(lockFile);
    } catch {
      // 已被回收
    }
  }
}

interface AuditTailState {
  size: number;
  seq: number;
  hash: string;
  lines: number;
}

const globalAuditTail = globalThis as unknown as {
  __qrAuditTailCache?: Map<string, AuditTailState>;
};

function getTailCache(): Map<string, AuditTailState> {
  if (!globalAuditTail.__qrAuditTailCache) globalAuditTail.__qrAuditTailCache = new Map();
  return globalAuditTail.__qrAuditTailCache;
}

/**
 * 读取最后一行。`knownLines` 由链头锚点提供时不再整份扫描计数，
 * 避免「分片永不截断」后进程重启首笔审计随历史线性变慢。
 */
function readLastLine(file: string, knownLines?: number): { line: string; lines: number } | null {
  try {
    const rows = readTailLines(file, 1);
    const line = rows[rows.length - 1];
    if (!line) return null;
    let lines = knownLines;
    if (typeof lines !== 'number') {
      const raw = fs.readFileSync(file, 'utf8');
      lines = 0;
      for (const row of raw.split(/\r?\n/)) if (row.trim()) lines++;
    }
    return { line, lines };
  } catch {
    return null;
  }
}

type TailState = { seq: number; hash: string; lines: number; corrupt?: boolean; freshShard?: boolean };

function readTailState(file: string, knownLines?: number): TailState {
  const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
  const cache = getTailCache();
  const cached = cache.get(file);
  if (cached && cached.size === size) return { seq: cached.seq, hash: cached.hash, lines: cached.lines };

  const last = readLastLine(file, knownLines);
  if (!last) return { seq: 0, hash: GENESIS_HASH, lines: 0 };
  try {
    const rec = JSON.parse(last.line) as Partial<TradeAuditRecord>;
    if (typeof rec.seq === 'number' && typeof rec.hash === 'string' && /^[0-9a-f]{64}$/.test(rec.hash)) {
      cache.set(file, { size, seq: rec.seq, hash: rec.hash, lines: last.lines });
      return { seq: rec.seq, hash: rec.hash, lines: last.lines };
    }
  } catch {
    // 末行损坏（写一半被杀 / 磁盘满）——交给调用方隔离
  }
  return { seq: 0, hash: GENESIS_HASH, lines: 0, corrupt: true };
}

/** 把损坏分片改名隔离，绝不在同一文件里重置 seq（否则旧行永久孤立）。 */
function quarantineCorruptShard(file: string): string | null {
  try {
    const target = `${file}.corrupt-${Date.now()}`;
    fs.renameSync(file, target);
    getTailCache().delete(file);
    return path.basename(target);
  } catch {
    return null;
  }
}

/** 末行损坏时，向前找最后一条可解析记录，并按**字节**截断到该记录末尾（WAL 式恢复）。 */
function recoverTailFromFile(file: string): TailState | null {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const size = fs.statSync(file).size;
    // 保留原始换行符（CRLF 分片不能按 '\n' 重建，否则字节数会少算每个 \r）
    const parts = raw.split(/(\r?\n)/);
    let offset = 0;
    let lines = 0;
    let lastEnd = 0;
    let lastRec: Partial<TradeAuditRecord> | null = null;
    for (let i = 0; i < parts.length; i += 2) {
      const text = parts[i] ?? '';
      const sep = parts[i + 1] ?? '';
      offset += Buffer.byteLength(text + sep, 'utf8');
      if (!text.trim()) continue;
      try {
        const rec = JSON.parse(text) as Partial<TradeAuditRecord>;
        if (typeof rec.seq === 'number' && typeof rec.hash === 'string' && /^[0-9a-f]{64}$/.test(rec.hash)) {
          lastRec = rec;
          lastEnd = offset;
          lines += 1;
        }
      } catch {
        // 损坏行：继续向后找
      }
    }
    if (!lastRec) return null;

    if (lastEnd < size) fs.truncateSync(file, lastEnd);
    // 保证以换行结尾，避免下一次追加与残留字节粘连
    try {
      const fd = fs.openSync(file, 'r+');
      try {
        const st = fs.fstatSync(fd);
        if (st.size > 0) {
          const b = Buffer.alloc(1);
          fs.readSync(fd, b, 0, 1, st.size - 1);
          if (b[0] !== 0x0a) fs.writeSync(fd, '\n', st.size);
        }
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      // 结尾修正失败不阻断；追加时仍会换行
    }
    getTailCache().delete(file);
    return { seq: lastRec.seq as number, hash: lastRec.hash as string, lines };
  } catch {
    return null;
  }
}

/**
 * 新月份首行需要接续上一分片的链尾（否则删掉整月文件无法被发现）。
 * 当月文件已存在且非空时直接用其末行；`knownLines` 来自链头锚点，避免整份扫描。
 */
function resolveTail(file: string, dirOverride?: string, knownLines?: number): TailState {
  const exists = fs.existsSync(file) && fs.statSync(file).size > 0;
  if (exists) {
    const tail = readTailState(file, knownLines);
    if (!tail.corrupt) return tail;
    // 尾部半行：截断后继续写同一分片，链保持连续（不另起新链、不伪造 genesis）
    const recovered = recoverTailFromFile(file);
    if (recovered) return recovered;
    // 整份都不可解析：隔离后按「新分片」起链
    quarantineCorruptShard(file);
  }
  for (const prev of listTradeAuditFiles(dirOverride)) {
    if (path.basename(prev) === LEGACY_AUDIT_FILE) continue;
    if (prev === file) continue;
    let tail = readTailState(prev);
    if (tail.corrupt) {
      // 上月末行半行：同样先截断恢复，否则跨月会从 genesis 重新起链
      const recovered = recoverTailFromFile(prev);
      if (recovered) tail = recovered;
    }
    // 跨月/新分片：链尾来自另一个文件，本文件行数从 0 起算
    if (tail.seq > 0) return { ...tail, lines: 0, freshShard: true };
  }
  return { seq: 0, hash: GENESIS_HASH, lines: 0, freshShard: true };
}

export interface AuditTamperFinding {
  reason: string;
  shard: string;
  expectedSeq: number | null;
  expectedHash: string | null;
  actualSeq: number;
  actualHash: string;
  detectedAt: string;
}

/**
 * 追加前用旧锚点交叉校验链尾。
 * - `actualSeq > head.seq`：上一笔 append 成功但锚点未更新（崩溃窗口），正常；
 * - `actualSeq === head.seq && hash 相同`：正常（跨月接续即属此类）；
 * - 其余一律判定为篡改/丢失，写入 `audit-tamper.jsonl` 永久留痕。
 */
function detectTamper(
  head: AuditHead | null,
  tail: TailState,
  shardName: string
): AuditTamperFinding | null {
  if (!head) return null;
  if (tail.seq === head.seq && tail.hash === head.hash) return null;
  if (tail.seq > head.seq) return null;
  const reason =
    tail.seq < head.seq
      ? head.shard !== shardName
        ? '锚点分片缺失或链尾回退（可能删除了最新月分片）'
        : '链尾回退（尾部记录被删除或截断）'
      : '锚点 hash 与链尾不一致（末行被改写）';
  return {
    reason,
    shard: shardName,
    expectedSeq: head.seq,
    expectedHash: head.hash,
    actualSeq: tail.seq,
    actualHash: tail.hash,
    detectedAt: new Date().toISOString(),
  };
}

const globalTamperSig = globalThis as unknown as { __qrAuditTamperSig?: Map<string, string> };

function recordTamper(dir: string, finding: AuditTamperFinding): void {
  const sig = `${finding.reason}|${finding.expectedSeq}|${finding.actualSeq}|${finding.actualHash}`;
  const cache = (globalTamperSig.__qrAuditTamperSig ??= new Map());
  if (cache.get(dir) === sig) return;
  try {
    fs.appendFileSync(path.join(dir, TAMPER_FILE), `${JSON.stringify(finding)}\n`, 'utf8');
    cache.set(dir, sig);
    console.error(`[audit] 检测到审计链异常：${finding.reason}（期望 seq=${finding.expectedSeq}，实际 seq=${finding.actualSeq}）`);
  } catch {
    // 留痕失败也不能阻塞交易链路
  }
}

function readTamperFindings(dir: string): AuditTamperFinding[] {
  try {
    const file = path.join(dir, TAMPER_FILE);
    if (!fs.existsSync(file)) return [];
    const rows = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim());
    const out: AuditTamperFinding[] = [];
    for (const row of rows) {
      try {
        out.push(JSON.parse(row) as AuditTamperFinding);
      } catch {
        // skip
      }
    }
    return out;
  } catch {
    return [];
  }
}
export function appendTradeAuditLog(
  event: Omit<TradeAuditEvent, 'timestamp'>,
  dirOverride?: string
): void {
  try {
    const dir = auditDir(dirOverride);
    const now = new Date();
    const file = auditFileForMonth(auditMonthKey(now), dir);
    withAuditLockSync(dir, () => {
      const shardName = path.basename(file);
      const head = readAuditHead(dir);
      // 锚点属于当前分片时，可直接复用它记录的行数，避免整份扫描
      const knownLines = head && head.shard === shardName ? head.lines : undefined;
      const tail = resolveTail(file, dirOverride, knownLines);
      const markerPath = path.join(dir, HEAD_MARKER);
      if (!head) {
        // 标记存在但锚点没了 = 有人删掉锚点想掩盖截断；首次升级迁移则只建标记
        if (fs.existsSync(markerPath) && tail.seq > 0) {
          recordTamper(dir, {
            reason: '锚点文件缺失（可能被删除以掩盖截断或删月）',
            shard: shardName,
            expectedSeq: null,
            expectedHash: null,
            actualSeq: tail.seq,
            actualHash: tail.hash,
            detectedAt: new Date().toISOString(),
          });
        }
        try {
          if (!fs.existsSync(markerPath)) {
            fs.writeFileSync(markerPath, JSON.stringify({ initializedAt: new Date().toISOString() }), 'utf8');
          }
        } catch {
          // 标记写失败不影响主流程
        }
      }
      // 关键：任何「链尾相对旧锚点回退 / 同 seq 不同 hash」都必须留痕，绝不能被下一笔委托洗白
      const tamper = detectTamper(head, tail, shardName);
      if (tamper) recordTamper(dir, tamper);
      const body: Omit<TradeAuditRecord, 'hash'> = {
        seq: tail.seq + 1,
        timestamp: now.toISOString(),
        prevHash: tail.hash,
        ...event,
      };
      const record: TradeAuditRecord = { ...body, hash: computeAuditHash(tail.hash, body) };
      fs.appendFileSync(file, `${JSON.stringify(record)}\n`, 'utf8');
      const size = fs.statSync(file).size;
      const lines = tail.lines + 1;
      getTailCache().set(file, { size, seq: record.seq, hash: record.hash, lines });
      writeAuditHead(dir, {
        shard: path.basename(file),
        seq: record.seq,
        hash: record.hash,
        lines,
        updatedAt: record.timestamp,
      });
    });
  } catch {
    // Non-blocking audit log per quants.md `trade-audit-log` principle
  }
}

/** 当前租户已产生的审计分片，按时间倒序（新的在前）。 */
export function listTradeAuditFiles(dirOverride?: string): string[] {
  try {
    const dir = auditDir(dirOverride);
    if (!fs.existsSync(dir)) return [];
    const files = fs
      .readdirSync(dir)
      .filter((f) => f === LEGACY_AUDIT_FILE || (f.startsWith(AUDIT_FILE_PREFIX) && f.endsWith('.jsonl')))
      .map((f) => path.join(dir, f))
      .filter((p) => {
        try {
          return fs.statSync(p).size > 0;
        } catch {
          return false;
        }
      });
    // trade-audit-202612.jsonl > trade-audit-202611.jsonl > trade-audit.jsonl(legacy)
    return files.sort((a, b) => {
      const ka = path.basename(a) === LEGACY_AUDIT_FILE ? '' : path.basename(a);
      const kb = path.basename(b) === LEGACY_AUDIT_FILE ? '' : path.basename(b);
      return kb.localeCompare(ka);
    });
  } catch {
    return [];
  }
}

/** 从文件尾部按块反向读取，避免「永不截断」后整份载入大分片。 */
function readTailLines(file: string, maxLines: number): string[] {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    if (size === 0) return [];
    let chunk = 64 * 1024;
    let pos = Math.max(0, size - chunk);
    let buf = Buffer.alloc(0);
    for (;;) {
      const len = size - pos;
      const piece = Buffer.alloc(len);
      const read = fs.readSync(fd, piece, 0, len, pos);
      buf = Buffer.concat([piece.subarray(0, read), buf]);
      const rows = buf.toString('utf8').split(/\r?\n/).filter((l) => l.trim());
      if (rows.length > maxLines || pos === 0) return rows.slice(-maxLines);
      chunk *= 4;
      pos = Math.max(0, pos - chunk);
    }
  } catch {
    return [];
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

export function readRecentTradeAuditLogs(limit = 80, dirOverride?: string): TradeAuditEvent[] {
  try {
    const cap = Math.max(1, Math.min(300, limit));
    const out: TradeAuditEvent[] = [];
    for (const file of listTradeAuditFiles(dirOverride)) {
      const isLegacy = path.basename(file) === LEGACY_AUDIT_FILE;
      const lines = readTailLines(file, cap);
      for (let i = lines.length - 1; i >= 0 && out.length < cap; i--) {
        try {
          const obj = JSON.parse(lines[i]) as TradeAuditEvent;
          if (obj && typeof obj.timestamp === 'string') {
            out.push(isLegacy ? { ...obj, legacy: true } : obj);
          }
        } catch {
          // skip corrupted line
        }
      }
      if (out.length >= cap) break;
    }
    return out;
  } catch {
    return [];
  }
}

export interface AuditChainVerification {
  ok: boolean;
  files: number;
  lines: number;
  /** 首个断链位置，形如 `trade-audit-202612.jsonl:L42` */
  brokenAt: string | null;
  reason: string | null;
  /** 是否存在链头锚点（旧库升级后首次写入前为 false） */
  anchored: boolean;
}

/**
 * 校验哈希链完整性 + 链头锚点。任何一行被编辑 / 删除 / 重排都会导致 `ok=false`；
 * 锚点使「删除末尾若干行」与「删除整个最新月分片」同样可被发现。
 * 旧格式 `trade-audit.jsonl` 无哈希链，跳过但不报错（其记录标记 `legacy: true`）。
 */
export function verifyTradeAuditChain(dirOverride?: string): AuditChainVerification {
  const files = listTradeAuditFiles(dirOverride).slice().reverse(); // 旧 → 新
  const hashedFiles = files.filter((f) => path.basename(f) !== LEGACY_AUDIT_FILE);
  // 被隔离的损坏分片（整份无法解析后改名）：属于数据缺失，必须显式报出来。
  // 只匹配审计自身文件，避免账本 `paper-account.json.corrupt-*` 造成假阳性。
  const dir = auditDir(dirOverride);
  let quarantined: string[] = [];
  try {
    quarantined = fs
      .readdirSync(dir)
      .filter((f) => /^trade-audit-.*\.jsonl\.corrupt-/.test(f) || (f.startsWith(HEAD_FILE) && f.includes('.corrupt-')));
  } catch {
    quarantined = [];
  }
  if (quarantined.length > 0) {
    return {
      ok: false,
      files: files.length,
      lines: 0,
      brokenAt: quarantined[0],
      reason: `存在被隔离的损坏分片（${quarantined.length} 个），链不完整`,
      anchored: readAuditHead(dir) !== null,
    };
  }
  const tamperFindings = readTamperFindings(dir);
  if (tamperFindings.length > 0) {
    return {
      ok: false,
      files: files.length,
      lines: 0,
      brokenAt: TAMPER_FILE,
      reason: `检测到 ${tamperFindings.length} 次历史篡改告警：${tamperFindings[tamperFindings.length - 1].reason}`,
      anchored: readAuditHead(dir) !== null,
    };
  }
  let prevHash = GENESIS_HASH;
  let prevSeq = 0;
  let lines = 0;
  const shardRows = new Map<string, TradeAuditRecord[]>();

  for (const file of hashedFiles) {
    const name = path.basename(file);
    let raw: string;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const rows = raw.split(/\r?\n/).filter((l) => l.trim());
    const parsedRows: TradeAuditRecord[] = [];
    for (let i = 0; i < rows.length; i++) {
      let rec: TradeAuditRecord;
      try {
        rec = JSON.parse(rows[i]) as TradeAuditRecord;
      } catch {
        return {
          ok: false,
          files: files.length,
          lines,
          brokenAt: `${name}:L${i + 1}`,
          reason: 'JSON 解析失败',
          anchored: false,
        };
      }
      const { hash, ...body } = rec;
      const expectPrev = prevSeq === 0 ? GENESIS_HASH : prevHash;
      if (body.prevHash !== expectPrev) {
        return {
          ok: false,
          files: files.length,
          lines,
          brokenAt: `${name}:L${i + 1}`,
          reason: 'prevHash 与上一行不衔接',
          anchored: false,
        };
      }
      if (body.seq !== prevSeq + 1) {
        return {
          ok: false,
          files: files.length,
          lines,
          brokenAt: `${name}:L${i + 1}`,
          reason: `seq 断裂（期望 ${prevSeq + 1}，实际 ${body.seq}）`,
          anchored: false,
        };
      }
      if (computeAuditHash(body.prevHash, body) !== hash) {
        return {
          ok: false,
          files: files.length,
          lines,
          brokenAt: `${name}:L${i + 1}`,
          reason: 'sha256 校验失败（内容被改写）',
          anchored: false,
        };
      }
      prevHash = hash;
      prevSeq = body.seq;
      lines++;
      parsedRows.push(rec);
    }
    shardRows.set(name, parsedRows);
  }

  const dirRef = auditDir(dirOverride);
  const head = readAuditHead(dirRef);
  if (!head) {
    // 锚点初始化标记存在却找不到锚点：无法证明尾部完整（可能被删除后重新锚定）
    let markerExists = false;
    try {
      markerExists = fs.existsSync(path.join(dirRef, HEAD_MARKER));
    } catch {
      markerExists = false;
    }
    if (markerExists && prevSeq > 0) {
      return {
        ok: false,
        files: files.length,
        lines,
        brokenAt: HEAD_FILE,
        reason: '锚点文件缺失（audit-head.json 被删除，无法证明尾部完整）',
        anchored: false,
      };
    }
    return { ok: true, files: files.length, lines, brokenAt: null, reason: null, anchored: false };
  }

  const headRows = shardRows.get(head.shard);
  if (!headRows) {
    return {
      ok: false,
      files: files.length,
      lines,
      brokenAt: head.shard,
      reason: '链头锚点指向的分片不存在（最新月分片被删除？）',
      anchored: true,
    };
  }
  if (headRows.length < head.lines) {
    return {
      ok: false,
      files: files.length,
      lines,
      brokenAt: `${head.shard}:L${headRows.length + 1}`,
      reason: `尾部被截断（锚点记录 ${head.lines} 行，实际 ${headRows.length} 行）`,
      anchored: true,
    };
  }
  const anchorRow = headRows[headRows.length - 1];
  if (anchorRow.seq < head.seq) {
    return {
      ok: false,
      files: files.length,
      lines,
      brokenAt: `${head.shard}:L${headRows.length}`,
      reason: '锚点 seq 不在分片末行（尾部被截断）',
      anchored: true,
    };
  }
  const matched = headRows.find((r) => r.seq === head.seq);
  if (!matched || matched.hash !== head.hash) {
    return {
      ok: false,
      files: files.length,
      lines,
      brokenAt: `${head.shard}:L${head.seq}`,
      reason: '锚点 hash 与落盘记录不一致（末行被改写）',
      anchored: true,
    };
  }

  return { ok: true, files: files.length, lines, brokenAt: null, reason: null, anchored: true };
}

interface IdempotencyEntry {
  storedAtMs: number;
  payload: unknown;
}

const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;

const globalIdempotency = globalThis as unknown as {
  __aShareRadarIdempotencyMap?: Map<string, IdempotencyEntry>;
};

function getIdempotencyMap(): Map<string, IdempotencyEntry> {
  if (!globalIdempotency.__aShareRadarIdempotencyMap) {
    globalIdempotency.__aShareRadarIdempotencyMap = new Map();
  }
  return globalIdempotency.__aShareRadarIdempotencyMap;
}

export function getIdempotentOrderReceipt<T = unknown>(
  scope: string,
  clientOrderId: string | undefined | null
): T | null {
  if (!clientOrderId || typeof clientOrderId !== 'string') return null;
  const trimmed = clientOrderId.trim();
  if (!trimmed) return null;
  const map = getIdempotencyMap();
  const key = `${getCurrentTenantId()}:${scope}:${trimmed}`;
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.storedAtMs > IDEMPOTENCY_TTL_MS) {
    map.delete(key);
    return null;
  }
  return hit.payload as T;
}

const globalInFlight = globalThis as unknown as {
  __aShareRadarIdempotencyInFlight?: Set<string>;
};

function getInFlightSet(): Set<string> {
  if (!globalInFlight.__aShareRadarIdempotencyInFlight) {
    globalInFlight.__aShareRadarIdempotencyInFlight = new Set();
  }
  return globalInFlight.__aShareRadarIdempotencyInFlight;
}

/**
 * 同步占位：同一 clientOrderId 的第二个并发请求在第一个落定前直接被拒，
 * 防止"查回执 → 排队等锁"期间双击/重试导致重复成交。无 clientOrderId 时恒返回 true。
 */
export function claimIdempotentOrder(scope: string, clientOrderId: string | undefined | null): boolean {
  if (!clientOrderId || typeof clientOrderId !== 'string' || !clientOrderId.trim()) return true;
  const key = `${getCurrentTenantId()}:${scope}:${clientOrderId.trim()}`;
  const set = getInFlightSet();
  if (set.has(key)) return false;
  set.add(key);
  return true;
}

export function releaseIdempotentOrder(scope: string, clientOrderId: string | undefined | null): void {
  if (!clientOrderId || typeof clientOrderId !== 'string' || !clientOrderId.trim()) return;
  getInFlightSet().delete(`${getCurrentTenantId()}:${scope}:${clientOrderId.trim()}`);
}

export function rememberIdempotentOrderReceipt(
  scope: string,
  clientOrderId: string | undefined | null,
  payload: unknown
): void {
  if (!clientOrderId || typeof clientOrderId !== 'string') return;
  const trimmed = clientOrderId.trim();
  if (!trimmed) return;
  const map = getIdempotencyMap();
  const now = Date.now();
  // Prune expired entries opportunistically
  if (map.size > 200) {
    for (const [k, v] of map.entries()) {
      if (now - v.storedAtMs > IDEMPOTENCY_TTL_MS) map.delete(k);
    }
  }
  map.set(`${getCurrentTenantId()}:${scope}:${trimmed}`, { storedAtMs: now, payload });
}
