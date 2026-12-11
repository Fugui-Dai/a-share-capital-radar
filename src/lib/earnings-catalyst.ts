import {
  fetchUpcomingEarningsSchedule,
  type EarningsScheduleItem,
} from './earnings-calendar';
import { registerServerCacheClearer } from './server-cache-registry';

export type EarningsVerdict = 'BEAT_HIGH' | 'SOLID' | 'MISS_DROP' | 'LOSS_ALERT';
export type CatalystSentiment = 'BULL' | 'BEAR' | 'NEUTRAL';
export type CatalystSeverity = 'S' | 'A' | 'B';

export interface EarningsReleaseItem {
  tsCode: string;
  name: string;
  reportPeriod: string;
  noticeDate: string;
  revenueYi: number | null;
  revenueYoyPct: number | null;
  netProfitYi: number | null;
  netProfitYoyPct: number | null;
  roePct: number | null;
  eps: number | null;
  verdict: EarningsVerdict;
  verdictLabel: string;
  summary: string;
}

export interface EarningsForecastItem {
  tsCode: string;
  name: string;
  reportPeriod: string;
  noticeDate: string;
  predictType: string;
  profitChangeMinPct: number | null;
  profitChangeMaxPct: number | null;
  reason: string;
  sentiment: CatalystSentiment;
}

export interface StockCatalystNotice {
  id: string;
  tsCode: string;
  name: string;
  title: string;
  noticeDate: string;
  category: string;
  sentiment: CatalystSentiment;
  severity: CatalystSeverity;
  url: string | null;
}

export interface EarningsCatalystSummaryStats {
  releaseCount: number;
  beatHighCount: number;
  lossAlertCount: number;
  forecastBullCount: number;
  forecastBearCount: number;
  upcomingCount: number;
  bullNoticeCount: number;
  bearNoticeCount: number;
}

export interface EarningsCatalystDigest {
  updatedAt: string;
  releases: EarningsReleaseItem[];
  forecasts: EarningsForecastItem[];
  upcomingAppointments: EarningsScheduleItem[];
  bullishNotices: StockCatalystNotice[];
  bearishNotices: StockCatalystNotice[];
  allNotices: StockCatalystNotice[];
  summaryStats: EarningsCatalystSummaryStats;
  degraded: boolean;
}

export interface CatalystToxicVetoResult {
  blocked: boolean;
  reason: string | null;
}

const digestCacheKey = '__marketEarningsCatalystDigest__' as const;

registerServerCacheClearer('api-market-earnings-catalyst', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  delete g[digestCacheKey];
});

function toTsCode(code: string): string {
  const clean = code.trim();
  if (clean.startsWith('6')) return `${clean}.SH`;
  if (clean.startsWith('8') || clean.startsWith('4') || clean.startsWith('92')) {
    return `${clean}.BJ`;
  }
  return `${clean}.SZ`;
}

function toFiniteNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Pure earnings verdict classifier for official financial releases.
 */
export function classifyEarningsVerdict(input: {
  netProfitYoyPct: number | null;
  revenueYoyPct: number | null;
  netProfitYi: number | null;
}): { verdict: EarningsVerdict; label: string } {
  const npYoy = input.netProfitYoyPct;
  const revYoy = input.revenueYoyPct;
  const npYi = input.netProfitYi;

  if (
    (typeof npYi === 'number' && npYi < 0) ||
    (typeof npYoy === 'number' && npYoy <= -40)
  ) {
    return { verdict: 'LOSS_ALERT', label: '业绩暴雷/重挫' };
  }

  if (
    typeof npYoy === 'number' &&
    npYoy >= 50 &&
    (revYoy === null || revYoy >= 15) &&
    (npYi === null || npYi > 0)
  ) {
    return { verdict: 'BEAT_HIGH', label: '高增超预期' };
  }

  if (
    typeof npYoy === 'number' &&
    npYoy >= 10 &&
    (npYi === null || npYi > 0)
  ) {
    return { verdict: 'SOLID', label: '稳健增长' };
  }

  return { verdict: 'MISS_DROP', label: '增速承压' };
}

export function classifyForecastSentiment(
  predictType: string,
  maxPct: number | null
): CatalystSentiment {
  const t = predictType.trim();
  if (
    t.includes('预增') ||
    t.includes('扭亏') ||
    t.includes('略增') ||
    t.includes('续盈') ||
    (typeof maxPct === 'number' && maxPct >= 30)
  ) {
    return 'BULL';
  }
  if (
    t.includes('首亏') ||
    t.includes('续亏') ||
    t.includes('预减') ||
    t.includes('略减') ||
    t.includes('增亏') ||
    (typeof maxPct === 'number' && maxPct <= -20)
  ) {
    return 'BEAR';
  }
  return 'NEUTRAL';
}

interface CatalystRule {
  pattern: RegExp;
  category: string;
  sentiment: CatalystSentiment;
  severity: CatalystSeverity;
}

const BEARISH_RULES: CatalystRule[] = [
  {
    pattern: /立案调查|证监会立案|行政处罚|退市风险|终止上市|暂停上市|实施退市|财务造假/,
    category: '立案/退市红线',
    sentiment: 'BEAR',
    severity: 'S',
  },
  {
    pattern: /首亏|续亏|业绩预亏|大幅预减|业绩下修|业绩预告修正.*减|业绩预告修正.*亏/,
    category: '业绩预亏/下修',
    sentiment: 'BEAR',
    severity: 'S',
  },
  {
    pattern: /减持股份|减持计划|大宗交易减持|股东减持|清仓式减持/,
    category: '股东减持',
    sentiment: 'BEAR',
    severity: 'A',
  },
  {
    pattern: /问询函|关注函|监管函|警示函|通报批评|违规担保|资金占用|债务违约|股份冻结|司法冻结|质押爆仓/,
    category: '监管问询/风险',
    sentiment: 'BEAR',
    severity: 'A',
  },
  {
    pattern: /重大诉讼|仲裁|停产|计提减值|商誉减值|终止重大资产重组|终止收购/,
    category: '诉讼/减值/终止',
    sentiment: 'BEAR',
    severity: 'B',
  },
];

const BULLISH_RULES: CatalystRule[] = [
  {
    pattern: /业绩预增|扭亏为盈|净利润.*增|业绩暴增|业绩快报.*增/,
    category: '业绩预增/扭亏',
    sentiment: 'BULL',
    severity: 'S',
  },
  {
    pattern: /重大资产重组|发行股份购买资产|并购重组|收购.*股权|控制权变更/,
    category: '并购重组',
    sentiment: 'BULL',
    severity: 'S',
  },
  {
    pattern: /重大合同|中标|签订.*框架协议|日常经营重大合同|战略合作协议|大单/,
    category: '重大合同/中标',
    sentiment: 'BULL',
    severity: 'A',
  },
  {
    pattern: /回购股份|回购公司股份|增持股份|增持计划|实控人增持|高管增持/,
    category: '回购/增持',
    sentiment: 'BULL',
    severity: 'A',
  },
  {
    pattern: /权益分派|高送转|分红预案|获批|临床试验批准|注册证|产品提价|涨价/,
    category: '分红/获批/提价',
    sentiment: 'BULL',
    severity: 'B',
  },
];

/**
 * Pure announcement classifier mapping Chinese A-share official filing titles
 * into structured BULL / BEAR / NEUTRAL sentiment, category, and severity (S/A/B).
 */
export function classifyAnnouncementCatalyst(title: string): {
  sentiment: CatalystSentiment;
  category: string;
  severity: CatalystSeverity;
} {
  const clean = title.trim();
  if (!clean) {
    return { sentiment: 'NEUTRAL', category: '常规公告', severity: 'B' };
  }
  for (const rule of BEARISH_RULES) {
    if (rule.pattern.test(clean)) {
      return {
        sentiment: rule.sentiment,
        category: rule.category,
        severity: rule.severity,
      };
    }
  }
  for (const rule of BULLISH_RULES) {
    if (rule.pattern.test(clean)) {
      return {
        sentiment: rule.sentiment,
        category: rule.category,
        severity: rule.severity,
      };
    }
  }
  return { sentiment: 'NEUTRAL', category: '常规公告', severity: 'B' };
}

/**
 * Pure pre-trade toxic catalyst veto for A-share AI quant trader.
 * Blocks new entries when a stock has a recent S-tier bearish announcement
 * or official LOSS_ALERT earnings release / bearish forecast.
 */
export function checkCatalystToxicVeto(
  tsCode: string,
  digest: Pick<EarningsCatalystDigest, 'releases' | 'forecasts' | 'bearishNotices'>
): CatalystToxicVetoResult {
  if (!tsCode) return { blocked: false, reason: null };
  const norm = tsCode.trim().toUpperCase();
  const codeOnly = norm.split('.')[0];
  const matchesCode = (c: string) => {
    const cn = c.trim().toUpperCase();
    return cn === norm || cn.split('.')[0] === codeOnly;
  };

  const toxicNotice = digest.bearishNotices.find(
    (n) => matchesCode(n.tsCode) && n.severity === 'S'
  );
  if (toxicNotice) {
    return {
      blocked: true,
      reason: `重大利空公告拦截(CATALYST_TOXIC_VETO)：${toxicNotice.name} [${toxicNotice.category}]「${toxicNotice.title.slice(0, 32)}」，禁止新开仓`,
    };
  }

  const toxicRelease = digest.releases.find(
    (r) => matchesCode(r.tsCode) && r.verdict === 'LOSS_ALERT'
  );
  if (toxicRelease) {
    return {
      blocked: true,
      reason: `业绩暴雷拦截(CATALYST_TOXIC_VETO)：${toxicRelease.name} 最新财报(${toxicRelease.reportPeriod}) ${toxicRelease.summary}，禁止抄底接飞刀`,
    };
  }

  const toxicForecast = digest.forecasts.find(
    (f) =>
      matchesCode(f.tsCode) &&
      f.sentiment === 'BEAR' &&
      (f.predictType.includes('首亏') ||
        f.predictType.includes('续亏') ||
        (typeof f.profitChangeMinPct === 'number' && f.profitChangeMinPct <= -50))
  );
  if (toxicForecast) {
    return {
      blocked: true,
      reason: `业绩预亏拦截(CATALYST_TOXIC_VETO)：${toxicForecast.name} 预告「${toxicForecast.predictType}」，禁止新开仓`,
    };
  }

  return { blocked: false, reason: null };
}

interface EmReleaseRow {
  SECURITY_CODE?: string;
  SECURITY_NAME_ABBR?: string;
  REPORTDATE?: string;
  UPDATE_DATE?: string;
  NOTICE_DATE?: string;
  TOTAL_OPERATE_INCOME?: number;
  YSTZ?: number;
  PARENT_NETPROFIT?: number;
  SJLTZ?: number;
  WEIGHTAVG_ROE?: number;
  BASIC_EPS?: number;
}

interface EmForecastRow {
  SECURITY_CODE?: string;
  SECURITY_NAME_ABBR?: string;
  REPORT_DATE?: string;
  NOTICE_DATE?: string;
  PREDICT_TYPE?: string;
  ADD_AMP_LOWER?: number;
  ADD_AMP_UPPER?: number;
  CHANGE_REASON_EXPLAIN?: string;
}

interface EmAnnouncementItem {
  art_code?: string;
  title?: string;
  notice_date?: string;
  codes?: { stock_code?: string; short_name?: string }[];
}

async function fetchOfficialReleases(): Promise<{ items: EarningsReleaseItem[]; ok: boolean }> {
  try {
    const url =
      'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_LICO_FN_CPD&columns=SECURITY_CODE,SECURITY_NAME_ABBR,REPORTDATE,UPDATE_DATE,NOTICE_DATE,TOTAL_OPERATE_INCOME,YSTZ,PARENT_NETPROFIT,SJLTZ,WEIGHTAVG_ROE,BASIC_EPS&pageSize=40&sortColumns=UPDATE_DATE,SECURITY_CODE&sortTypes=-1,-1';
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Referer: 'https://data.eastmoney.com/',
      },
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) return { items: [], ok: false };
    const json = (await res.json()) as { result?: { data?: EmReleaseRow[] } };
    const rows = Array.isArray(json?.result?.data) ? json.result.data : [];

    const seen = new Set<string>();
    const items: EarningsReleaseItem[] = [];
    for (const row of rows) {
      const code = String(row.SECURITY_CODE ?? '').trim();
      const name = String(row.SECURITY_NAME_ABBR ?? '').trim();
      if (!code || !name || seen.has(code)) continue;
      seen.add(code);

      const revRaw = toFiniteNum(row.TOTAL_OPERATE_INCOME);
      const npRaw = toFiniteNum(row.PARENT_NETPROFIT);
      const revenueYi = revRaw !== null ? Number((revRaw / 1e8).toFixed(2)) : null;
      const netProfitYi = npRaw !== null ? Number((npRaw / 1e8).toFixed(2)) : null;
      const revenueYoyPct = toFiniteNum(row.YSTZ);
      const netProfitYoyPct = toFiniteNum(row.SJLTZ);
      const roePct = toFiniteNum(row.WEIGHTAVG_ROE);
      const eps = toFiniteNum(row.BASIC_EPS);

      const { verdict, label } = classifyEarningsVerdict({
        netProfitYoyPct,
        revenueYoyPct,
        netProfitYi,
      });

      const npStr =
        netProfitYi !== null
          ? `净利${netProfitYi >= 0 ? '' : '亏'}${Math.abs(netProfitYi).toFixed(2)}亿`
          : '净利--';
      const yoyStr =
        netProfitYoyPct !== null
          ? `同比${netProfitYoyPct >= 0 ? '+' : ''}${netProfitYoyPct.toFixed(1)}%`
          : '';
      const revStr =
        revenueYoyPct !== null
          ? `营收${revenueYoyPct >= 0 ? '+' : ''}${revenueYoyPct.toFixed(1)}%`
          : '';

      items.push({
        tsCode: toTsCode(code),
        name,
        reportPeriod: String(row.REPORTDATE ?? '').slice(0, 10) || '定期报告',
        noticeDate:
          String(row.NOTICE_DATE ?? row.UPDATE_DATE ?? '').slice(0, 10) || '--',
        revenueYi,
        revenueYoyPct: revenueYoyPct !== null ? Number(revenueYoyPct.toFixed(1)) : null,
        netProfitYi,
        netProfitYoyPct: netProfitYoyPct !== null ? Number(netProfitYoyPct.toFixed(1)) : null,
        roePct: roePct !== null ? Number(roePct.toFixed(2)) : null,
        eps: eps !== null ? Number(eps.toFixed(2)) : null,
        verdict,
        verdictLabel: label,
        summary: [npStr, yoyStr, revStr].filter(Boolean).join(' · '),
      });
    }
    return { items, ok: true };
  } catch {
    return { items: [], ok: false };
  }
}

async function fetchEarningsForecasts(): Promise<{ items: EarningsForecastItem[]; ok: boolean }> {
  try {
    const url =
      'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_PUBLIC_OP_NEWPREDICT&columns=SECURITY_CODE,SECURITY_NAME_ABBR,REPORT_DATE,NOTICE_DATE,PREDICT_TYPE,ADD_AMP_LOWER,ADD_AMP_UPPER,CHANGE_REASON_EXPLAIN&pageSize=40&sortColumns=NOTICE_DATE,SECURITY_CODE&sortTypes=-1,-1';
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Referer: 'https://data.eastmoney.com/',
      },
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) return { items: [], ok: false };
    const json = (await res.json()) as { result?: { data?: EmForecastRow[] } };
    const rows = Array.isArray(json?.result?.data) ? json.result.data : [];

    const seen = new Set<string>();
    const items: EarningsForecastItem[] = [];
    for (const row of rows) {
      const code = String(row.SECURITY_CODE ?? '').trim();
      const name = String(row.SECURITY_NAME_ABBR ?? '').trim();
      const predictType = String(row.PREDICT_TYPE ?? '').trim() || '业绩预告';
      if (!code || !name || seen.has(`${code}-${predictType}`)) continue;
      seen.add(`${code}-${predictType}`);

      const minPct = toFiniteNum(row.ADD_AMP_LOWER);
      const maxPct = toFiniteNum(row.ADD_AMP_UPPER);
      const sentiment = classifyForecastSentiment(predictType, maxPct ?? minPct);

      items.push({
        tsCode: toTsCode(code),
        name,
        reportPeriod: String(row.REPORT_DATE ?? '').slice(0, 10) || '预告期',
        noticeDate: String(row.NOTICE_DATE ?? '').slice(0, 10) || '--',
        predictType,
        profitChangeMinPct: minPct !== null ? Number(minPct.toFixed(1)) : null,
        profitChangeMaxPct: maxPct !== null ? Number(maxPct.toFixed(1)) : null,
        reason: String(row.CHANGE_REASON_EXPLAIN ?? '').replace(/\s+/g, ' ').trim().slice(0, 96),
        sentiment,
      });
    }
    return { items, ok: true };
  } catch {
    return { items: [], ok: false };
  }
}

async function fetchStockCatalystNotices(): Promise<{ items: StockCatalystNotice[]; ok: boolean }> {
  try {
    const url =
      'https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=60&page_index=1&ann_type=A&client_source=web&f_node=0&s_node=0';
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Referer: 'https://data.eastmoney.com/',
      },
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) return { items: [], ok: false };
    const json = (await res.json()) as { data?: { list?: EmAnnouncementItem[] } };
    const rows = Array.isArray(json?.data?.list) ? json.data.list : [];

    const items: StockCatalystNotice[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const title = String(row.title ?? '').trim();
      const firstCode = row.codes?.[0];
      const code = String(firstCode?.stock_code ?? '').trim();
      const name = String(firstCode?.short_name ?? '').trim();
      const artCode = String(row.art_code ?? '').trim();
      if (!title || !code || !name) continue;
      const key = `${code}:${title}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const { sentiment, category, severity } = classifyAnnouncementCatalyst(title);
      items.push({
        id: artCode || `${code}-${items.length}`,
        tsCode: toTsCode(code),
        name,
        title,
        noticeDate: String(row.notice_date ?? '').slice(0, 10) || '--',
        category,
        sentiment,
        severity,
        url: artCode ? `https://data.eastmoney.com/notices/detail/${code}/${artCode}.html` : null,
      });
    }
    return { items, ok: true };
  } catch {
    return { items: [], ok: false };
  }
}

/**
 * Aggregates live A-share official earnings releases, earnings forecasts,
 * upcoming earnings appointment calendar, and classified bullish/bearish announcements.
 */
export async function fetchEarningsCatalystDigest(
  forceRefresh = false
): Promise<EarningsCatalystDigest> {
  const g = globalThis as unknown as Record<
    string,
    { expiresAt: number; payload: EarningsCatalystDigest } | undefined
  >;
  const cached = g[digestCacheKey];
  if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
    return cached.payload;
  }

  const [relRes, fcRes, upcomingRes, noticeRes] = await Promise.all([
    fetchOfficialReleases(),
    fetchEarningsForecasts(),
    fetchUpcomingEarningsSchedule(forceRefresh),
    fetchStockCatalystNotices(),
  ]);

  const bullishNotices = noticeRes.items
    .filter((n) => n.sentiment === 'BULL')
    .sort((a, b) => (a.severity === 'S' ? -1 : b.severity === 'S' ? 1 : 0));
  const bearishNotices = noticeRes.items
    .filter((n) => n.sentiment === 'BEAR')
    .sort((a, b) => (a.severity === 'S' ? -1 : b.severity === 'S' ? 1 : 0));

  const digest: EarningsCatalystDigest = {
    updatedAt: new Date().toISOString(),
    releases: relRes.items,
    forecasts: fcRes.items,
    upcomingAppointments: upcomingRes.items,
    bullishNotices,
    bearishNotices,
    allNotices: noticeRes.items,
    summaryStats: {
      releaseCount: relRes.items.length,
      beatHighCount: relRes.items.filter((r) => r.verdict === 'BEAT_HIGH').length,
      lossAlertCount: relRes.items.filter((r) => r.verdict === 'LOSS_ALERT').length,
      forecastBullCount: fcRes.items.filter((f) => f.sentiment === 'BULL').length,
      forecastBearCount: fcRes.items.filter((f) => f.sentiment === 'BEAR').length,
      upcomingCount: upcomingRes.items.length,
      bullNoticeCount: bullishNotices.length,
      bearNoticeCount: bearishNotices.length,
    },
    degraded: !relRes.ok && !fcRes.ok && !noticeRes.ok,
  };

  g[digestCacheKey] = {
    expiresAt: Date.now() + 15 * 60_000,
    payload: digest,
  };
  return digest;
}
