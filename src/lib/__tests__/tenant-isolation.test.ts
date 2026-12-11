import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readGlobalPaperStore } from '@/lib/global-paper-trading';
import { readPaperAccount, withPaperAccountLock, writePaperAccount } from '@/lib/paper-trading';
import {
  OWNER_TENANT_ID,
  generateGuestTenantId,
  getCurrentTenantId,
  getTenantDataDir,
  resolveTenantIdFromRequest,
  runWithTenant,
  sanitizeGuestTenantId,
} from '@/lib/tenant-context';
import {
  appendTradeAuditLog,
  getIdempotentOrderReceipt,
  readRecentTradeAuditLogs,
  rememberIdempotentOrderReceipt,
} from '@/lib/trade-audit-log';

const DATA_DIR = process.env.QR_DATA_DIR
  ? path.resolve(process.env.QR_DATA_DIR)
  : path.join(process.cwd(), 'data');
const guestA = generateGuestTenantId();
const guestB = generateGuestTenantId();

function hashOwnerFile(name: string): string | null {
  const p = path.join(DATA_DIR, name);
  if (!fs.existsSync(p)) return null;
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

/** 审计日志按月分片，聚合主机侧全部 trade-audit*.jsonl 后取哈希。 */
function hashOwnerAuditFiles(): string {
  const h = crypto.createHash('sha256');
  if (!fs.existsSync(DATA_DIR)) return h.digest('hex');
  const files = fs
    .readdirSync(DATA_DIR)
    .filter((f) => /^trade-audit.*\.jsonl$/.test(f))
    .sort();
  for (const f of files) {
    h.update(f);
    h.update(fs.readFileSync(path.join(DATA_DIR, f)));
  }
  return h.digest('hex');
}

afterAll(() => {
  for (const id of [guestA, guestB]) {
    fs.rmSync(path.join(DATA_DIR, 'users', id), { recursive: true, force: true });
  }
});

describe('多租户访客沙箱隔离', () => {
  it('租户 ID 校验与请求解析：本机 → owner，局域网 → 访客，伪造头无效', () => {
    expect(sanitizeGuestTenantId(guestA)).toBe(guestA);
    expect(sanitizeGuestTenantId('owner')).toBeNull();
    expect(sanitizeGuestTenantId('u_../../etc')).toBeNull();
    expect(getCurrentTenantId()).toBe(OWNER_TENANT_ID);

    const local = new Request('http://localhost:3000/api/paper', {
      headers: { host: 'localhost:3000' },
    });
    expect(resolveTenantIdFromRequest(local)).toBe(OWNER_TENANT_ID);

    const lanWithCookie = new Request('http://192.168.8.69:3000/api/paper', {
      headers: { host: '192.168.8.69:3000', cookie: `qr_uid=${guestA}` },
    });
    expect(resolveTenantIdFromRequest(lanWithCookie)).toBe(guestA);

    const lanSpoofOwner = new Request('http://192.168.8.69:3000/api/paper', {
      headers: { host: '192.168.8.69:3000', 'x-qr-tenant': 'owner' },
    });
    const spoofed = resolveTenantIdFromRequest(lanSpoofOwner);
    expect(spoofed).not.toBe(OWNER_TENANT_ID);
    expect(sanitizeGuestTenantId(spoofed)).toBe(spoofed);

    const localHostButRemoteForwarded = new Request('http://localhost:3000/api/paper', {
      headers: { host: 'localhost:3000', 'x-forwarded-for': '203.0.113.9' },
    });
    expect(resolveTenantIdFromRequest(localHostButRemoteForwarded)).not.toBe(OWNER_TENANT_ID);
  });

  it('两个访客各自独立账户与审计日志，主机账户文件字节级不变', async () => {
    const ownerPaperBefore = hashOwnerFile('paper-account.json');
    const ownerGlobalBefore = hashOwnerFile('global-paper-accounts.json');
    const ownerAuditBefore = hashOwnerAuditFiles();

    await runWithTenant(guestA, async () => {
      expect(getTenantDataDir()).toBe(path.join(DATA_DIR, 'users', guestA));
      await withPaperAccountLock(async () => {
        const acc = readPaperAccount();
        expect(acc.initialCapital).toBe(1_000_000);
        expect(acc.positions).toHaveLength(0);
        writePaperAccount({ ...acc, cash: 123_456 });
      });
      const g = readGlobalPaperStore();
      expect(Object.keys(g.accounts).length).toBeGreaterThan(0);
      appendTradeAuditLog({ event: 'ORDER_SUBMITTED', market: 'A', actor: 'MANUAL', symbol: 'GUEST_A' });
      rememberIdempotentOrderReceipt('A', 'cid-1', { who: 'A' });
    });

    await runWithTenant(guestB, async () => {
      const acc = readPaperAccount();
      expect(acc.cash).toBe(1_000_000);
      expect(readRecentTradeAuditLogs(50).some((e) => e.symbol === 'GUEST_A')).toBe(false);
      expect(getIdempotentOrderReceipt('A', 'cid-1')).toBeNull();
    });

    await runWithTenant(guestA, async () => {
      expect(readPaperAccount().cash).toBe(123_456);
      expect(readRecentTradeAuditLogs(50).some((e) => e.symbol === 'GUEST_A')).toBe(true);
      expect(getIdempotentOrderReceipt('A', 'cid-1')).toEqual({ who: 'A' });
    });

    expect(getIdempotentOrderReceipt('A', 'cid-1')).toBeNull();
    expect(hashOwnerFile('paper-account.json')).toBe(ownerPaperBefore);
    expect(hashOwnerFile('global-paper-accounts.json')).toBe(ownerGlobalBefore);
    expect(hashOwnerAuditFiles()).toBe(ownerAuditBefore);
    expect(fs.existsSync(path.join(DATA_DIR, 'users', guestA, 'paper-account.json'))).toBe(true);
  });
});
