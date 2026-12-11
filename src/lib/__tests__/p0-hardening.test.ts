import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildAssetFactor } from '@/lib/global-market-feeds';
import { GLOBAL_INSTRUMENTS } from '@/lib/global-markets';
import { isProtectedResetPath, resetAllPersistedData } from '@/lib/full-reset';
import { atomicReplaceFile, quarantineCorruptLedger } from '@/lib/ledger-file-io';
import { reconcileAShareAccount } from '@/lib/ledger-reconciler';
import { createDefaultPaperAccount, executePaperOrder, repricePaperAccount } from '@/lib/paper-trading';
import {
  OWNER_TENANT_ID,
  generateGuestTenantId,
  resolveTenantIdFromRequest,
  runWithTenant,
} from '@/lib/tenant-context';
import { claimIdempotentOrder, releaseIdempotentOrder } from '@/lib/trade-audit-log';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qr-p0-'));
afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const fx = {
  USD_CNY: 7.2,
  USDT_CNY: 7.2,
  HKD_CNY: 0.92,
  JPY_CNY: 0.048,
  KRW_CNY: 0.0052,
  TWD_CNY: 0.225,
  usdcnhChgPct: 0,
  usdhkd: 7.8,
  usdhkdChgPct: 0,
  usdjpy: 150,
  usdjpyChgPct: 0,
  usdkrw: 1385,
  usdkrwChgPct: 0,
  usdtwd: 32,
  usdtwdChgPct: 0,
  fxLive: true,
  updatedAt: '2026-12-09T12:00:00Z',
};

describe('P0 hardening', () => {
  it('in-flight idempotency claim blocks a concurrent duplicate until released', () => {
    runWithTenant(generateGuestTenantId(), () => {
      expect(claimIdempotentOrder('US:PLACE_ORDER', 'cid-1')).toBe(true);
      expect(claimIdempotentOrder('US:PLACE_ORDER', 'cid-1')).toBe(false);
      // 不同 scope / 不同 id 互不影响
      expect(claimIdempotentOrder('HK:PLACE_ORDER', 'cid-1')).toBe(true);
      releaseIdempotentOrder('US:PLACE_ORDER', 'cid-1');
      expect(claimIdempotentOrder('US:PLACE_ORDER', 'cid-1')).toBe(true);
      // 无 clientOrderId 时不做拦截
      expect(claimIdempotentOrder('US:PLACE_ORDER', undefined)).toBe(true);
      expect(claimIdempotentOrder('US:PLACE_ORDER', undefined)).toBe(true);
    });
  });

  it('corrupt ledgers are quarantined before being replaced', () => {
    const file = path.join(tmpRoot, 'ledger.json');
    fs.writeFileSync(file, '{ broken', 'utf-8');
    quarantineCorruptLedger([file, path.join(tmpRoot, 'missing.json')]);
    const kept = fs.readdirSync(tmpRoot).filter((f) => f.startsWith('ledger.json.corrupt-'));
    expect(kept.length).toBe(1);
    expect(fs.readFileSync(path.join(tmpRoot, kept[0]), 'utf-8')).toBe('{ broken');
  });

  it('atomicReplaceFile swaps tmp into target', () => {
    const target = path.join(tmpRoot, 'target.json');
    const tmp = path.join(tmpRoot, 'target.json.tmp');
    fs.writeFileSync(target, 'old', 'utf-8');
    fs.writeFileSync(tmp, 'new', 'utf-8');
    atomicReplaceFile(tmp, target);
    expect(fs.readFileSync(target, 'utf-8')).toBe('new');
    expect(fs.existsSync(tmp)).toBe(false);
  });

  it('stale quotes are displayed but never marked tradable', () => {
    const spec = GLOBAL_INSTRUMENTS.find((s) => s.market === 'US');
    expect(spec).toBeTruthy();
    const bars = Array.from({ length: 70 }, (_, i) => {
      const c = 100 + i * 0.3;
      return { high: c * 1.01, low: c * 0.99, close: c };
    });
    const base = { price: 121, prevClose: 120.5, changePct: 0.41, bars, fx };
    expect(buildAssetFactor(spec!, base).dataHealthy).toBe(true);
    const stale = buildAssetFactor(spec!, { ...base, quoteStale: true });
    expect(stale.dataHealthy).toBe(false);
    expect(stale.recommendedAction).toBe('FLAT');
    expect(stale.price).toBe(121);
  });

  it('A-share reconciler balances an open securities-lending short (no false BREACH)', () => {
    const opened = executePaperOrder({
      account: createDefaultPaperAccount(1_000_000),
      actor: 'MANUAL',
      orderType: 'LIMIT',
      slippageBps: 0,
      side: 'SHORT_OPEN',
      marginMode: 'SHORT_LENDING',
      leverage: 1,
      tsCode: '000001.SZ',
      name: '平安测试',
      price: 20,
      changePct: -1,
      budgetYuan: 100_000,
      reason: '融券对账测试',
    });
    expect(opened.ok).toBe(true);
    const quotes = new Map([
      [
        '000001.SZ',
        {
          tsCode: '000001.SZ',
          code: '000001',
          name: '平安测试',
          price: 18,
          prevClose: 20,
          changePct: -10,
          open: 20,
          high: 20,
          low: 18,
          turnoverYi: 5,
          mainNetYi: -0.4,
          superLargeYi: -0.2,
          mainNetPct: -4,
        },
      ],
    ]);
    const summary = repricePaperAccount(opened.account, quotes);
    const row = reconcileAShareAccount(summary);
    expect(Math.abs(row.structuralDiffRmb)).toBeLessThanOrEqual(1);
    expect(row.status).not.toBe('RECONCILE_BREACH');
    expect(row.aiEntryPaused).toBe(false);
  });

  it('full reset keeps host config.json (Tushare token) but wipes ledgers', () => {
    const sandbox = path.join(tmpRoot, 'reset-sandbox');
    const dataRoot = path.join(sandbox, 'data');
    const docsRoot = path.join(sandbox, 'docs');
    fs.mkdirSync(path.join(dataRoot, 'users', 'u_aaaaaaaaaaaaaaaa'), { recursive: true });
    fs.mkdirSync(docsRoot, { recursive: true });
    fs.writeFileSync(
      path.join(dataRoot, 'config.json'),
      JSON.stringify({ tushareToken: 'tk_secret', volumeRatioThreshold: 1.8 })
    );
    fs.writeFileSync(path.join(dataRoot, 'paper-account.json'), '{"cash":1}');
    fs.writeFileSync(path.join(dataRoot, 'users', 'u_aaaaaaaaaaaaaaaa', 'paper-account.json'), '{"cash":2}');
    fs.writeFileSync(path.join(docsRoot, 'STRATEGY_FACTORS.md'), '# stale report');

    const report = resetAllPersistedData({ dataRoot, docsRoot });

    expect(isProtectedResetPath('config.json')).toBe(true);
    expect(isProtectedResetPath('users/config.json')).toBe(false);
    expect(fs.existsSync(path.join(dataRoot, 'config.json'))).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(dataRoot, 'config.json'), 'utf-8')).tushareToken).toBe('tk_secret');
    expect(report.keptFiles).toContain('config.json');
    expect(fs.existsSync(path.join(dataRoot, 'paper-account.json'))).toBe(false);
    expect(fs.existsSync(path.join(dataRoot, 'users', 'u_aaaaaaaaaaaaaaaa'))).toBe(false);
    expect(fs.existsSync(path.join(docsRoot, 'STRATEGY_FACTORS.md'))).toBe(false);
  });

  it('QR_OWNER_KEY blocks forged localhost headers and accepts the owner cookie', () => {
    const forged = { host: 'localhost:3000', 'x-forwarded-for': '127.0.0.1' };
    const prev = process.env.QR_OWNER_KEY;
    try {
      delete process.env.QR_OWNER_KEY;
      // 未配置密钥时的兜底判定（启动器 scripts/dev-banner.mjs 会自动生成并写入 .env.local，
      // 因此真实运行不会长期停留在这一不安全状态）
      expect(resolveTenantIdFromRequest(new Request('http://localhost:3000/', { headers: forged }))).toBe(OWNER_TENANT_ID);

      process.env.QR_OWNER_KEY = 'k'.repeat(24);
      expect(resolveTenantIdFromRequest(new Request('http://localhost:3000/', { headers: forged }))).not.toBe(OWNER_TENANT_ID);
      expect(
        resolveTenantIdFromRequest(
          new Request('http://localhost:3000/', { headers: { ...forged, cookie: 'qr_owner=' + 'x'.repeat(24) } })
        )
      ).not.toBe(OWNER_TENANT_ID);
      expect(
        resolveTenantIdFromRequest(
          new Request('http://localhost:3000/', { headers: { host: 'localhost:3000', cookie: 'qr_owner=' + 'k'.repeat(24) } })
        )
      ).toBe(OWNER_TENANT_ID);
    } finally {
      if (prev === undefined) delete process.env.QR_OWNER_KEY;
      else process.env.QR_OWNER_KEY = prev;
    }
  });
});
