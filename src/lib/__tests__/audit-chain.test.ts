import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  appendTradeAuditLog,
  auditMonthKey,
  listTradeAuditFiles,
  readRecentTradeAuditLogs,
  verifyTradeAuditChain,
} from '@/lib/trade-audit-log';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qr-audit-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function sampleOrder(reason: string) {
  return {
    event: 'ORDER_SUBMITTED' as const,
    market: 'A',
    actor: 'AI' as const,
    symbol: '510300.SH',
    side: 'BUY',
    orderType: 'MARKET',
    notionalRmb: 10_000,
    price: 4.21,
    gateVerdict: 'GO' as const,
    reason,
  };
}

function shardPath(): string {
  const files = listTradeAuditFiles(dir).filter((f) => path.basename(f) !== 'trade-audit.jsonl');
  return files[0];
}

describe('交易审计日志哈希链', () => {
  it('按月分片写入，带 seq / prevHash / sha256', () => {
    for (let i = 0; i < 3; i++) appendTradeAuditLog(sampleOrder(`r${i}`), dir);

    const files = listTradeAuditFiles(dir);
    expect(files.length).toBe(1);
    expect(path.basename(files[0])).toBe(`trade-audit-${auditMonthKey()}.jsonl`);

    const rows = fs
      .readFileSync(files[0], 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { seq: number; prevHash: string; hash: string });
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3]);
    expect(rows[0].prevHash).toBe('0'.repeat(64));
    expect(rows[1].prevHash).toBe(rows[0].hash);
    expect(rows[2].hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('完整链校验通过，并写入链头锚点', () => {
    appendTradeAuditLog(sampleOrder('a'), dir);
    appendTradeAuditLog(sampleOrder('b'), dir);
    const res = verifyTradeAuditChain(dir);
    expect(res.ok).toBe(true);
    expect(res.lines).toBe(2);
    expect(res.anchored).toBe(true);
    expect(fs.existsSync(path.join(dir, 'audit-head.json'))).toBe(true);
  });

  it('改写任意一行内容会被哈希链发现', () => {
    appendTradeAuditLog(sampleOrder('a'), dir);
    appendTradeAuditLog(sampleOrder('b'), dir);
    appendTradeAuditLog(sampleOrder('c'), dir);

    const file = shardPath();
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
    const tampered = JSON.parse(lines[1]) as Record<string, unknown>;
    tampered.notionalRmb = 999_999;
    lines[1] = JSON.stringify(tampered);
    fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');

    const res = verifyTradeAuditChain(dir);
    expect(res.ok).toBe(false);
    expect(res.brokenAt).toContain(':L2');
  });

  it('删除中间行会触发 seq 断裂', () => {
    for (const r of ['a', 'b', 'c']) appendTradeAuditLog(sampleOrder(r), dir);
    const file = shardPath();
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
    fs.writeFileSync(file, `${[lines[0], lines[2]].join('\n')}\n`, 'utf8');

    const res = verifyTradeAuditChain(dir);
    expect(res.ok).toBe(false);
    expect(res.reason).toBeTruthy();
  });

  it('删除末尾若干行（尾部截断）会被锚点发现', () => {
    for (const r of ['a', 'b', 'c', 'd']) appendTradeAuditLog(sampleOrder(r), dir);
    const file = shardPath();
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
    fs.writeFileSync(file, `${lines.slice(0, 2).join('\n')}\n`, 'utf8');

    const res = verifyTradeAuditChain(dir);
    expect(res.ok).toBe(false);
    expect(res.reason).toContain('截断');
  });

  it('删除整个最新月分片会被锚点发现', () => {
    appendTradeAuditLog(sampleOrder('a'), dir);
    appendTradeAuditLog(sampleOrder('b'), dir);
    fs.rmSync(shardPath(), { force: true });

    const res = verifyTradeAuditChain(dir);
    expect(res.ok).toBe(false);
    expect(res.reason).toContain('分片不存在');
  });

  it('末行损坏时截断半行并续写同一分片，链保持连续', () => {
    appendTradeAuditLog(sampleOrder('a'), dir);
    appendTradeAuditLog(sampleOrder('b'), dir);
    const file = shardPath();
    fs.appendFileSync(file, '{"seq":3,"timesta', 'utf8'); // 模拟写一半被杀

    appendTradeAuditLog(sampleOrder('c'), dir);

    const rows = fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { seq: number });
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3]);
    expect(fs.readdirSync(dir).filter((f) => f.includes('.corrupt-')).length).toBe(0);
    expect(verifyTradeAuditChain(dir).ok).toBe(true);
  });

  it('篡改后再写一笔，不会被洗白（尾部截断永久留痕）', () => {
    for (const r of ['a', 'b', 'c', 'd']) appendTradeAuditLog(sampleOrder(r), dir);
    const file = shardPath();
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
    fs.writeFileSync(file, `${lines.slice(0, 2).join('\n')}\n`, 'utf8');

    appendTradeAuditLog(sampleOrder('after-tamper'), dir);

    expect(fs.existsSync(path.join(dir, 'audit-tamper.jsonl'))).toBe(true);
    const res = verifyTradeAuditChain(dir);
    expect(res.ok).toBe(false);
    expect(res.reason).toContain('篡改');
  });

  it('删除整个分片后再写一笔，同样留痕', () => {
    appendTradeAuditLog(sampleOrder('a'), dir);
    appendTradeAuditLog(sampleOrder('b'), dir);
    fs.rmSync(shardPath(), { force: true });

    appendTradeAuditLog(sampleOrder('after-delete'), dir);

    const res = verifyTradeAuditChain(dir);
    expect(res.ok).toBe(false);
    expect(res.reason).toContain('篡改');
  });

  it('末行改写并重算 hash 后再写一笔，同样留痕', () => {
    appendTradeAuditLog(sampleOrder('a'), dir);
    appendTradeAuditLog(sampleOrder('b'), dir);
    const file = shardPath();
    const rows = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
    const last = JSON.parse(rows[rows.length - 1]) as Record<string, unknown>;
    last.notionalRmb = 1;
    rows[rows.length - 1] = JSON.stringify(last);
    fs.writeFileSync(file, `${rows.join('\n')}\n`, 'utf8');

    appendTradeAuditLog(sampleOrder('after-rewrite'), dir);

    expect(verifyTradeAuditChain(dir).ok).toBe(false);
  });

  it('账本隔离文件不会污染审计链校验', () => {
    appendTradeAuditLog(sampleOrder('a'), dir);
    fs.writeFileSync(path.join(dir, 'paper-account.json.corrupt-1765000000000'), '{}', 'utf8');
    expect(verifyTradeAuditChain(dir).ok).toBe(true);
  });

  it('删除链头锚点后再写一笔，同样留痕', () => {
    appendTradeAuditLog(sampleOrder('a'), dir);
    appendTradeAuditLog(sampleOrder('b'), dir);
    fs.rmSync(path.join(dir, 'audit-head.json'), { force: true });

    const before = verifyTradeAuditChain(dir);
    expect(before.ok).toBe(false);
    expect(before.reason).toContain('锚点');

    appendTradeAuditLog(sampleOrder('c'), dir);
    expect(verifyTradeAuditChain(dir).ok).toBe(false);
  });

  it('CRLF 分片末行损坏时按字节截断，不破坏最后一条完整记录', () => {
    appendTradeAuditLog(sampleOrder('a'), dir);
    appendTradeAuditLog(sampleOrder('b'), dir);
    const file = shardPath();
    // 转成 CRLF（真实仓库在 Windows 上就是 CRLF），再制造半行
    const crlf = fs.readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n');
    fs.writeFileSync(file, `${crlf}{"seq":3,"timesta`, 'utf8');

    appendTradeAuditLog(sampleOrder('c'), dir);

    const rows = fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { seq: number; reason: string });
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3]);
    expect(rows[1].reason).toBe('b');
    expect(verifyTradeAuditChain(dir).ok).toBe(true);
  });

  it('读取按从新到旧返回，且不影响写入', () => {
    appendTradeAuditLog(sampleOrder('first'), dir);
    appendTradeAuditLog(sampleOrder('second'), dir);
    const recent = readRecentTradeAuditLogs(10, dir);
    expect(recent.length).toBe(2);
    expect(recent[0].reason).toBe('second');
    expect(recent[1].reason).toBe('first');
  });

  it('旧版单文件被标记为 legacy，且不影响链校验', () => {
    fs.writeFileSync(
      path.join(dir, 'trade-audit.jsonl'),
      `${JSON.stringify({
        timestamp: '2025-01-02T01:00:00.000Z',
        event: 'ORDER_FILLED',
        market: 'A',
        actor: 'MANUAL',
        reason: 'legacy-row',
      })}\n`,
      'utf8'
    );
    appendTradeAuditLog(sampleOrder('new'), dir);

    const recent = readRecentTradeAuditLogs(10, dir);
    expect(recent.some((r) => r.reason === 'new' && !r.legacy)).toBe(true);
    expect(recent.some((r) => r.reason === 'legacy-row' && r.legacy === true)).toBe(true);
    expect(verifyTradeAuditChain(dir).ok).toBe(true);
  });

  it('审计写入永不抛错（磁盘不可写时静默降级）', () => {
    const missing = path.join(dir, 'no-such-dir', 'deep');
    expect(() => appendTradeAuditLog(sampleOrder('x'), missing)).not.toThrow();
  });
});
