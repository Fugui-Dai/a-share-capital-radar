export interface NewsHeadlineInput {
  title: string;
  summary?: string;
}

export interface NewsScanResult {
  blackSwanHits: string[];
  catalystHits: string[];
  vetoKeywordsMatched: string[];
  macroRiskOff: boolean;
  macroRiskOn: boolean;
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
];

const GLOBAL_RISK_OFF_WORDS = [
  '加息预期',
  '突发关税',
  '地缘冲突升级',
  '黑天鹅',
  '系统性风险',
  '停摆',
];

const GLOBAL_RISK_ON_WORDS = ['超预期降息', '央行放水', '降准', '互降关税', '重磅利好'];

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

/**
 * Evaluates live news headlines against any symbol/name/sector for toxic black-swan vetoes
 * or positive thematic catalysts. Never skips later black-swan headlines after a positive hit.
 */
export function evaluateStockNewsImpact(
  name: string,
  code: string,
  sector: string,
  headlines: NewsHeadlineInput[]
): { vetoReason: string | null; catalystBonus: number; catalystNote: string | null } {
  if (!headlines || headlines.length === 0) {
    return { vetoReason: null, catalystBonus: 0, catalystNote: null };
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

  for (const h of headlines) {
    const text = `${h.title} ${h.summary ?? ''}`;
    const low = text.toLowerCase();
    const mentionsStock =
      nameTokens.some((tok) => low.includes(tok)) ||
      (cleanCode.length >= 4 && low.includes(cleanCode)) ||
      (codeWordRe !== null && codeWordRe.test(low));

    if (mentionsStock) {
      const hitToxic = TOXIC_KEYWORDS.find((kw) => text.includes(kw));
      if (hitToxic) {
        return {
          vetoReason: `快讯突发排雷（命中「${hitToxic}」）：${h.title.slice(0, 48)}`,
          catalystBonus: 0,
          catalystNote: null,
        };
      }
      const hitCatalyst = CATALYST_KEYWORDS.find((kw) => text.includes(kw));
      if (hitCatalyst && (!bestCatalyst || bestCatalyst.catalystBonus < 10)) {
        bestCatalyst = {
          catalystBonus: 10,
          catalystNote: `快讯个股强催化（${hitCatalyst}）`,
        };
      }
    }

    if (cleanSector.length >= 2 && low.includes(cleanSector)) {
      const hitSectorCat = CATALYST_KEYWORDS.find((kw) => text.includes(kw));
      if (hitSectorCat && !bestCatalyst) {
        bestCatalyst = {
          catalystBonus: 5,
          catalystNote: `板块快讯催化（${hitSectorCat}）`,
        };
      }
    }
  }

  return bestCatalyst
    ? { vetoReason: null, ...bestCatalyst }
    : { vetoReason: null, catalystBonus: 0, catalystNote: null };
}

/**
 * Summarizes global macro risk-off vs risk-on news pressure across live market news tape.
 */
export function scanMacroNewsTape(headlines: NewsHeadlineInput[]): NewsScanResult {
  const blackSwanHits: string[] = [];
  const catalystHits: string[] = [];
  const vetoKeywordsMatched: string[] = [];
  let macroRiskOff = false;
  let macroRiskOn = false;

  for (const h of headlines.slice(0, 40)) {
    const text = `${h.title} ${h.summary ?? ''}`;
    if (GLOBAL_RISK_OFF_WORDS.some((w) => text.includes(w))) {
      macroRiskOff = true;
      blackSwanHits.push(h.title.slice(0, 42));
    }
    if (GLOBAL_RISK_ON_WORDS.some((w) => text.includes(w))) {
      macroRiskOn = true;
      catalystHits.push(h.title.slice(0, 42));
    }
    for (const tw of TOXIC_KEYWORDS) {
      if (text.includes(tw) && !vetoKeywordsMatched.includes(tw)) {
        vetoKeywordsMatched.push(tw);
      }
    }
  }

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
    macroNote,
  };
}
