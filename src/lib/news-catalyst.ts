export interface NewsHeadlineInput {
  title: string;
  summary?: string;
  publishedAt?: string;
}

export interface NewsScanResult {
  blackSwanHits: string[];
  catalystHits: string[];
  vetoKeywordsMatched: string[];
  macroRiskOff: boolean;
  macroRiskOn: boolean;
  macroSentimentScore: number;
  macroNote: string;
}

const TOXIC_KEYWORDS = [
  '立案调查',
  '证监会立案',
  '退市风险',
  '强制退市',
  '暂停上市',
  '业绩大幅预亏',
  '预亏',
  '财务造假',
  '违规减持',
  '债务违约',
  '爆雷',
  '黑客攻击',
  '被盗',
  'SEC起诉',
  'sec charges',
  'sec sues',
  'bankruptcy',
  'chapter 11',
  'delisting',
  'accounting fraud',
  'hacked',
  'exploit',
  'insolvency',
  'trading halt',
];

const CATALYST_KEYWORDS = [
  '并购重组',
  '重大资产重组',
  '大额回购',
  '业绩暴增',
  '业绩预增',
  '产品提价',
  '涨价',
  '签下大单',
  '重大合同',
  '算力突破',
  '降息',
  'ETF获批',
  '超预期',
  'beats estimates',
  'guidance raised',
  'share buyback',
  'repurchase',
  'etf approved',
  'rate cut',
  'major contract',
  'breakthrough',
  'surge in demand',
];

const GLOBAL_RISK_OFF_WORDS = [
  '加息预期',
  '突发关税',
  '地缘冲突升级',
  '黑天鹅',
  '系统性风险',
  '停摆',
  'rate hike',
  'tariff shock',
  'escalation',
  'recession fears',
  'credit crunch',
  'shutdown',
];

const GLOBAL_RISK_ON_WORDS = [
  '超预期降息',
  '央行放水',
  '降准',
  '互降关税',
  '重磅利好',
  'dovish pivot',
  'stimulus',
  'rate cut',
  'tariff truce',
  'soft landing',
];

function computeDecayWeight(publishedAt: string | undefined, halfLifeHours: number, nowMs: number): number {
  if (!publishedAt) return 1;
  const ts = new Date(publishedAt).getTime();
  if (!Number.isFinite(ts) || ts <= 0) return 1;
  const ageHrs = Math.max(0, (nowMs - ts) / 3_600_000);
  if (ageHrs > halfLifeHours * 6) return 0.02;
  return Math.exp((-Math.LN2 * ageHrs) / Math.max(0.5, halfLifeHours));
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildNameTokens(name: string): string[] {
  const raw = name.trim().toLowerCase();
  if (!raw) return [];
  const tokens = new Set<string>();
  const compact = raw.replace(/\s+/g, '');
  if (compact.length >= 2) tokens.add(compact);
  for (const part of raw.match(/[\u4e00-\u9fa5]{2,}|[a-z0-9]{2,}/g) ?? []) {
    if (part.length >= 2) tokens.add(part);
  }
  return Array.from(tokens);
}

const cachedHeadlinesKey = '__marketNewsCatalystHeadlines__' as const;

export function setCachedNewsHeadlines(headlines: NewsHeadlineInput[]): void {
  const g = globalThis as unknown as Record<string, NewsHeadlineInput[] | undefined>;
  g[cachedHeadlinesKey] = headlines.slice(0, 80);
}

export function getCachedNewsHeadlines(): NewsHeadlineInput[] {
  const g = globalThis as unknown as Record<string, NewsHeadlineInput[] | undefined>;
  return g[cachedHeadlinesKey] ?? [];
}

/**
 * Evaluates live news headlines against any symbol/name/sector for toxic black-swan vetoes,
 * positive thematic catalysts, and a continuous bounded sentimentScore [-10, +10].
 * Never skips later black-swan headlines after a positive hit.
 */
export function evaluateStockNewsImpact(
  name: string,
  code: string,
  sector: string,
  headlines: NewsHeadlineInput[]
): {
  vetoReason: string | null;
  catalystBonus: number;
  catalystNote: string | null;
  sentimentScore: number;
} {
  if (!headlines || headlines.length === 0) {
    return { vetoReason: null, catalystBonus: 0, catalystNote: null, sentimentScore: 0 };
  }

  const cleanCode = code
    .replace(/-USDT(-SWAP)?$/i, '')
    .replace(/=F$/i, '')
    .replace(/\.(SH|SZ|BJ|HK|KS|TW|T|SS)$/i, '')
    .replace(/^\^/, '')
    .trim()
    .toLowerCase();
  const codeWordRe =
    cleanCode.length >= 2 && cleanCode.length <= 5
      ? new RegExp(`(?:^|[^a-z0-9])${escapeRegex(cleanCode)}(?:$|[^a-z0-9])`, 'i')
      : null;
  const nameTokens = buildNameTokens(name);
  const cleanSector = sector.trim().toLowerCase();

  let bestCatalyst: { catalystBonus: number; catalystNote: string } | null = null;
  const nowMs = Date.now();

  for (const h of headlines) {
    const text = `${h.title} ${h.summary ?? ''}`;
    const low = text.toLowerCase();
    const mentionsStock =
      nameTokens.some((tok) => low.includes(tok)) ||
      (cleanCode.length >= 4 && low.includes(cleanCode)) ||
      (codeWordRe !== null && codeWordRe.test(low));

    if (mentionsStock) {
      const hitToxic = TOXIC_KEYWORDS.find((kw) => low.includes(kw.toLowerCase()));
      const decayToxic = computeDecayWeight(h.publishedAt, 6, nowMs);
      if (hitToxic && decayToxic >= 0.2) {
        return {
          vetoReason: `快讯突发排雷（命中「${hitToxic}」）：${h.title.slice(0, 48)}`,
          catalystBonus: 0,
          catalystNote: null,
          sentimentScore: Number((-9.5 * Math.max(0.4, decayToxic)).toFixed(2)),
        };
      }
      const hitCatalyst = CATALYST_KEYWORDS.find((kw) => low.includes(kw.toLowerCase()));
      const decayCat = computeDecayWeight(h.publishedAt, 36, nowMs);
      const bonus = Math.round(10 * Math.max(0.35, decayCat));
      if (hitCatalyst && (!bestCatalyst || bestCatalyst.catalystBonus < bonus)) {
        bestCatalyst = {
          catalystBonus: bonus,
          catalystNote: `快讯个股强催化（${hitCatalyst}）`,
        };
      }
    }

    if (cleanSector.length >= 2 && low.includes(cleanSector)) {
      const hitSectorCat = CATALYST_KEYWORDS.find((kw) => low.includes(kw.toLowerCase()));
      const decaySec = computeDecayWeight(h.publishedAt, 48, nowMs);
      const secBonus = Math.round(5 * Math.max(0.4, decaySec));
      if (hitSectorCat && !bestCatalyst) {
        bestCatalyst = {
          catalystBonus: secBonus,
          catalystNote: `板块快讯催化（${hitSectorCat}）`,
        };
      }
    }
  }

  return bestCatalyst
    ? {
        vetoReason: null,
        ...bestCatalyst,
        sentimentScore: Number(Math.min(10, Math.max(-10, bestCatalyst.catalystBonus * 0.9)).toFixed(2)),
      }
    : { vetoReason: null, catalystBonus: 0, catalystNote: null, sentimentScore: 0 };
}

/**
 * Summarizes time-decayed global macro risk-off vs risk-on news pressure across bilingual tape.
 */
export function scanMacroNewsTape(headlines: NewsHeadlineInput[]): NewsScanResult {
  const blackSwanHits: string[] = [];
  const catalystHits: string[] = [];
  const vetoKeywordsMatched: string[] = [];
  let riskOffScore = 0;
  let riskOnScore = 0;
  const nowMs = Date.now();

  for (const h of headlines.slice(0, 50)) {
    const text = `${h.title} ${h.summary ?? ''}`;
    const low = text.toLowerCase();
    const wDecay = computeDecayWeight(h.publishedAt, 12, nowMs);
    if (GLOBAL_RISK_OFF_WORDS.some((w) => low.includes(w.toLowerCase()))) {
      riskOffScore += 2.5 * wDecay;
      blackSwanHits.push(h.title.slice(0, 42));
    }
    if (GLOBAL_RISK_ON_WORDS.some((w) => low.includes(w.toLowerCase()))) {
      riskOnScore += 2.5 * wDecay;
      catalystHits.push(h.title.slice(0, 42));
    }
    for (const tw of TOXIC_KEYWORDS) {
      if (low.includes(tw.toLowerCase()) && !vetoKeywordsMatched.includes(tw)) {
        vetoKeywordsMatched.push(tw);
      }
    }
  }

  const macroSentimentScore = Number(
    Math.max(-10, Math.min(10, riskOnScore - riskOffScore)).toFixed(2)
  );
  const macroRiskOff = riskOffScore >= 1.5 || blackSwanHits.length > 0;
  const macroRiskOn = !macroRiskOff && (riskOnScore >= 1.5 || catalystHits.length > 0);

  const macroNote = macroRiskOff
    ? `快讯预警利空（${blackSwanHits[0] ?? '宏观承压'}）`
    : macroRiskOn
      ? `快讯强催化（${catalystHits[0] ?? '宏观转暖'}）`
      : `快讯舆情平稳（扫盘${headlines.length}条）`;

  return {
    blackSwanHits,
    catalystHits,
    vetoKeywordsMatched,
    macroRiskOff,
    macroRiskOn,
    macroSentimentScore,
    macroNote,
  };
}
