import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextResponse } from 'next/server';
import { isAShareTradingSession } from '@/lib/ashare-time';
import { httpGetJsonWithRetry } from '@/lib/eastmoney-etf';
import { fetchDailyTrendCheck } from '@/lib/live-quotes';
import { registerServerCacheClearer } from '@/lib/server-cache-registry';
import { readIndustryMapCache } from '@/lib/storage';

export interface StealthSleeperItem {
  tsCode: string;
  code: string;
  name: string;
  sector: string;
  price: number;
  changePct: number;
  volumeRatio: number;
  turnoverRate: number;
  circMvYi: number;
  amountYi: number;
  mainNetYi: number;
  superLargeYi: number;
  mainNetRatioPct: number;
  stealthScore: number;
  ma20: number | null;
  ret5dPct: number | null;
  trendOk: boolean;
  hasExplosiveGene60d: boolean;
  maxSingleDayPct60d: number;
  range10dPct: number;
  baseNote: string;
}

export interface StealthSleeperPayload {
  items: StealthSleeperItem[];
  scannedPoolSize: number;
  updatedAt: string;
  source?: 'eastmoney' | 'sina-tencent';
  degraded?: boolean;
  stale?: boolean;
  error?: string;
}

type PreCandidate = Omit<
  StealthSleeperItem,
  | 'stealthScore'
  | 'ma20'
  | 'ret5dPct'
  | 'trendOk'
  | 'hasExplosiveGene60d'
  | 'maxSingleDayPct60d'
  | 'range10dPct'
  | 'baseNote'
>;

interface EmClistRow {
  f12?: string;
  f13?: number;
  f14?: string;
  f2?: number | string;
  f3?: number | string;
  f6?: number | string;
  f8?: number | string;
  f10?: number | string;
  f21?: number | string;
  f62?: number | string;
  f66?: number | string;
  f100?: string;
  f184?: number | string;
}

interface SinaMoneyFlowRow {
  symbol?: string;
  name?: string;
  trade?: number | string;
  changeratio?: number | string;
  turnover?: number | string;
  amount?: number | string;
  netamount?: number | string;
  ratioamount?: number | string;
  r0_net?: number | string;
}

const stealthCacheKey = '__stealthSleeperCache__' as const;

registerServerCacheClearer('api-market-stealth', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  delete g[stealthCacheKey];
});

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function isStealthCandidateValid(c: {
  code: string;
  name: string;
  price: number;
  changePct: number;
  circMvYi: number;
  volumeRatio: number;
  mainNetRatioPct: number;
  amountYi: number;
  mainNetYi: number;
}): boolean {
  if (!/^\d{6}$/.test(c.code) || !c.name) return false;
  if (c.name.includes('ST') || c.name.includes('退') || c.code.startsWith('92')) {
    return false;
  }
  if (c.price <= 1.5) return false;
  // Quiet price suppression zone: -2.5% to +3.8% (ignored by momentum chasers)
  if (c.changePct < -2.5 || c.changePct > 3.8) return false;
  // Explosive mid/small-cap elasticity: 15亿 ~ 220亿 circ market cap
  if (c.circMvYi < 15 || c.circMvYi > 220) return false;
  // Stealth volume amplification without overheating: 1.25x ~ 4.5x
  if (c.volumeRatio < 1.25 || c.volumeRatio > 4.5) return false;
  // Meaningful dark-pool main-force absorption: >= 5% net ratio & >= 0.4亿 turnover
  if (c.mainNetRatioPct < 5 || c.amountYi < 0.4 || c.mainNetYi <= 0.05) return false;
  return true;
}

async function fetchEastmoneyStealthCandidates(): Promise<{
  scannedPoolSize: number;
  candidates: PreCandidate[];
} | null> {
  const url =
    'http://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=180&po=1&np=1&ut=bd1d9ddb04089700cf9c27f6f7426281&fltt=2&invt=2&fid=f184&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23&fields=f12,f13,f14,f2,f3,f6,f8,f10,f21,f62,f66,f100,f184';
  const json = await httpGetJsonWithRetry<{ data?: { diff?: EmClistRow[] } }>(url, 0);
  const rawList = json?.data?.diff ?? [];
  if (rawList.length === 0) return null;

  const candidates: PreCandidate[] = [];
  for (const row of rawList) {
    const code = String(row.f12 ?? '').trim();
    const name = String(row.f14 ?? '').trim();
    const price = num(row.f2);
    const changePct = num(row.f3);
    const amountYi = Number((num(row.f6) / 1e8).toFixed(2));
    const turnoverRate = num(row.f8);
    const volumeRatio = num(row.f10);
    const circMvYi = Number((num(row.f21) / 1e8).toFixed(1));
    const mainNetYi = Number((num(row.f62) / 1e8).toFixed(2));
    const superLargeYi = Number((num(row.f66) / 1e8).toFixed(2));
    const mainNetRatioPct = Number(num(row.f184).toFixed(2));
    const sector = String(row.f100 ?? '综合潜伏').trim() || '综合潜伏';

    if (
      !isStealthCandidateValid({
        code,
        name,
        price,
        changePct,
        circMvYi,
        volumeRatio,
        mainNetRatioPct,
        amountYi,
        mainNetYi,
      })
    ) {
      continue;
    }

    const suffix =
      row.f13 === 1
        ? 'SH'
        : code.startsWith('8') || code.startsWith('4')
          ? 'BJ'
          : 'SZ';
    candidates.push({
      tsCode: `${code}.${suffix}`,
      code,
      name,
      sector,
      price,
      changePct,
      volumeRatio: Number(volumeRatio.toFixed(2)),
      turnoverRate: Number(turnoverRate.toFixed(2)),
      circMvYi,
      amountYi,
      mainNetYi,
      superLargeYi,
      mainNetRatioPct,
    });
  }

  return { scannedPoolSize: rawList.length, candidates };
}

async function fetchSinaTencentStealthCandidates(): Promise<{
  scannedPoolSize: number;
  candidates: PreCandidate[];
} | null> {
  const pages = await Promise.all(
    [1, 2, 3].map(async (page) => {
      try {
        const res = await fetch(
          `http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_ssggzj?page=${page}&num=100&sort=ratioamount&asc=0`,
          {
            cache: 'no-store',
            headers: {
              'User-Agent': 'Mozilla/5.0',
              Referer: 'https://finance.sina.com.cn/',
            },
            signal: AbortSignal.timeout(5000),
          }
        );
        if (!res.ok) return [] as SinaMoneyFlowRow[];
        const parsed = (await res.json()) as unknown;
        return Array.isArray(parsed) ? (parsed as SinaMoneyFlowRow[]) : [];
      } catch {
        return [] as SinaMoneyFlowRow[];
      }
    })
  );

  const rawRows = pages.flat();
  if (rawRows.length === 0) return null;

  const preFiltered: {
    sym: string;
    tsCode: string;
    code: string;
    name: string;
    price: number;
    changePct: number;
    amountYi: number;
    mainNetYi: number;
    superLargeYi: number;
    mainNetRatioPct: number;
    turnoverRateHint: number;
  }[] = [];
  const seen = new Set<string>();

  for (const row of rawRows) {
    const sym = String(row.symbol ?? '').trim().toLowerCase();
    const symMatch = sym.match(/^(sh|sz)(\d{6})$/);
    if (!symMatch) continue;
    const [, mktPrefix, code] = symMatch;
    if (!/^(sh60|sh68|sz00|sz30)/.test(sym) || seen.has(code)) continue;
    seen.add(code);

    const name = String(row.name ?? '').trim();
    if (!name || name.includes('ST') || name.includes('退') || code.startsWith('92')) {
      continue;
    }

    const price = num(row.trade);
    const changePct = Number((num(row.changeratio) * 100).toFixed(2));
    const amountYi = Number((num(row.amount) / 1e8).toFixed(2));
    const mainNetYi = Number((num(row.netamount) / 1e8).toFixed(2));
    const superLargeYi = Number((num(row.r0_net) / 1e8).toFixed(2));
    const mainNetRatioPct = Number((num(row.ratioamount) * 100).toFixed(2));

    if (price <= 1.5 || changePct < -2.5 || changePct > 3.8) continue;
    if (mainNetRatioPct < 5 || amountYi < 0.4 || mainNetYi <= 0.05) continue;

    preFiltered.push({
      sym,
      tsCode: `${code}.${mktPrefix.toUpperCase()}`,
      code,
      name,
      price,
      changePct,
      amountYi,
      mainNetYi,
      superLargeYi,
      mainNetRatioPct,
      turnoverRateHint: Number((num(row.turnover) / 100).toFixed(2)),
    });
  }

  if (preFiltered.length === 0) {
    return { scannedPoolSize: rawRows.length, candidates: [] };
  }

  // Hydrate real circMvYi, turnoverRate, and volumeRatio from Tencent batch quotes
  const tencentStats = new Map<
    string,
    { circMvYi: number; turnoverRate: number; volumeRatio: number }
  >();
  for (let i = 0; i < preFiltered.length; i += 45) {
    const chunk = preFiltered.slice(i, i + 45);
    try {
      const res = await fetch(
        `https://qt.gtimg.cn/q=${chunk.map((c) => c.sym).join(',')}`,
        {
          cache: 'no-store',
          headers: { Referer: 'https://gu.qq.com/' },
          signal: AbortSignal.timeout(5000),
        }
      );
      if (!res.ok) continue;
      const text = new TextDecoder('gbk').decode(await res.arrayBuffer());
      for (const line of text.split('\n')) {
        const prefixMatch = line.match(/^v_((?:sh|sz)\d{6})="([^"]*)"/);
        if (!prefixMatch) continue;
        const fields = prefixMatch[2].split('~');
        if (fields.length < 50) continue;
        tencentStats.set(prefixMatch[1], {
          turnoverRate: Number(num(fields[38]).toFixed(2)),
          circMvYi: Number(num(fields[44]).toFixed(1)),
          volumeRatio: Number(num(fields[49]).toFixed(2)),
        });
      }
    } catch {
      // ignore transient chunk error
    }
  }

  const industryMap = readIndustryMapCache() ?? {};
  const candidates: PreCandidate[] = [];
  for (const item of preFiltered) {
    const tq = tencentStats.get(item.sym);
    if (!tq) continue;
    if (
      !isStealthCandidateValid({
        code: item.code,
        name: item.name,
        price: item.price,
        changePct: item.changePct,
        circMvYi: tq.circMvYi,
        volumeRatio: tq.volumeRatio,
        mainNetRatioPct: item.mainNetRatioPct,
        amountYi: item.amountYi,
        mainNetYi: item.mainNetYi,
      })
    ) {
      continue;
    }

    candidates.push({
      tsCode: item.tsCode,
      code: item.code,
      name: item.name,
      sector: industryMap[item.tsCode] || '综合潜伏',
      price: item.price,
      changePct: item.changePct,
      volumeRatio: tq.volumeRatio,
      turnoverRate: tq.turnoverRate || item.turnoverRateHint,
      circMvYi: tq.circMvYi,
      amountYi: item.amountYi,
      mainNetYi: item.mainNetYi,
      superLargeYi: item.superLargeYi,
      mainNetRatioPct: item.mainNetRatioPct,
    });
  }

  return { scannedPoolSize: rawRows.length, candidates };
}

async function handleGET() {
  await connection();
  const g = globalThis as unknown as Record<
    string,
    { expiresAt: number; payload: StealthSleeperPayload } | undefined
  >;
  const cached = g[stealthCacheKey];
  if (cached && Date.now() < cached.expiresAt) {
    return NextResponse.json(cached.payload);
  }

  try {
    let source: 'eastmoney' | 'sina-tencent' = 'eastmoney';
    let scanResult = await fetchEastmoneyStealthCandidates();
    if (!scanResult) {
      source = 'sina-tencent';
      scanResult = await fetchSinaTencentStealthCandidates();
    }

    if (!scanResult) {
      if (cached?.payload) {
        return NextResponse.json({ ...cached.payload, stale: true });
      }
      return NextResponse.json({
        items: [],
        scannedPoolSize: 0,
        updatedAt: new Date().toISOString(),
        degraded: true,
        error: '主力潜伏上游行情源暂不可达',
      });
    }

    const preCandidates = scanResult.candidates;

    // Stage 2: Verify 25-day K-line base position in parallel on top 18 candidates
    const topSlice = preCandidates.slice(0, 18);
    const kChecks = await Promise.all(
      topSlice.map((c) => fetchDailyTrendCheck(c.tsCode, c.price).catch(() => null))
    );

    const items: StealthSleeperItem[] = [];
    topSlice.forEach((c, idx) => {
      const k = kChecks[idx];
      // Reject stocks that already spiked > 12% in past 5 days (no longer a cold sleeper)
      if (k && k.ret5dPct > 12) return;
      // Reject steep broken downtrends (>5% below MA20)
      if (k && k.ma20 > 0 && c.price < k.ma20 * 0.94) return;

      let score = 48;
      // Main-force net absorption share (strongest stealth signature)
      score += Math.min(24, c.mainNetRatioPct * 0.85);
      // Ideal stealth volume ratio (1.5x ~ 3.2x)
      if (c.volumeRatio >= 1.4 && c.volumeRatio <= 3.3) score += 10;
      else score += 5;
      // Price tightly coiled (-1.5% ~ +2.0% gets extra credit for unnoticed accumulation)
      if (c.changePct >= -1.5 && c.changePct <= 2.2) score += 8;
      else score += 3;
      // Sweet spot circ market cap (20 ~ 90亿) for multi-board ignition
      if (c.circMvYi >= 18 && c.circMvYi <= 90) score += 6;
      else if (c.circMvYi <= 140) score += 3;
      // Super-large institutional block buying
      if (c.superLargeYi >= 0.1) score += Math.min(6, c.superLargeYi * 4);
      // Coiled base above or right on MA20 without 5d chase
      if (k?.trendOk && k.ret5dPct >= -4 && k.ret5dPct <= 5.5) score += 6;
      // 60-day hot-money explosive gene (>=7.5% surge memory) & tight 10-day compression box
      if (k?.hasExplosiveGene60d) score += 6;
      if (k && typeof k.range10dPct === 'number' && k.range10dPct > 0 && k.range10dPct <= 11.5) {
        score += 4;
      }

      const stealthScore = Math.min(99, Math.round(score));
      const geneTxt = k?.hasExplosiveGene60d
        ? `60日暴涨基因(+${k.maxSingleDayPct60d ?? 8}%)`
        : '平盘蓄势';
      const rangeTxt =
        k && typeof k.range10dPct === 'number' && k.range10dPct > 0
          ? `10日压缩${k.range10dPct}%`
          : '';
      const baseNote = k
        ? `${k.aboveMa20 ? '企稳MA20' : '贴近MA20'} · ${geneTxt}${rangeTxt ? ` · ${rangeTxt}` : ''} · 净比+${c.mainNetRatioPct}%`
        : `暗盘吸筹 · 量比${c.volumeRatio}x · 净比+${c.mainNetRatioPct}%`;

      items.push({
        ...c,
        stealthScore,
        ma20: k?.ma20 ?? null,
        ret5dPct: k?.ret5dPct ?? null,
        trendOk: Boolean(k?.trendOk),
        hasExplosiveGene60d: Boolean(k?.hasExplosiveGene60d),
        maxSingleDayPct60d: k?.maxSingleDayPct60d ?? 0,
        range10dPct: k?.range10dPct ?? 0,
        baseNote,
      });
    });

    items.sort((a, b) => b.stealthScore - a.stealthScore);

    const payload: StealthSleeperPayload = {
      items: items.slice(0, 15),
      scannedPoolSize: scanResult.scannedPoolSize,
      updatedAt: new Date().toISOString(),
      source,
    };

    if (scanResult.scannedPoolSize > 0) {
      g[stealthCacheKey] = {
        expiresAt: Date.now() + (isAShareTradingSession() ? 60_000 : 600_000),
        payload,
      };
    }

    return NextResponse.json(payload);
  } catch (err) {
    if (cached?.payload) {
      return NextResponse.json({
        ...cached.payload,
        stale: true,
        error: err instanceof Error ? err.message : '潜伏扫描失败',
      });
    }
    return NextResponse.json({
      items: [],
      scannedPoolSize: 0,
      updatedAt: new Date().toISOString(),
      degraded: true,
      error: err instanceof Error ? err.message : '潜伏扫描失败',
    });
  }
}

export const GET = withTenantRoute(handleGET);
