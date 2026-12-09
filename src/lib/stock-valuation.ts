import http from 'http';
import { detectListingBoard } from './four-camp-warroom';

export interface OrderBookSnapshot {
  preClose?: number;
}

export interface StockFundamentals {
  reportDate: string;
  price: number;
  peTtm: number | null;
  peStatic: number | null;
  peDynamic: number | null;
  pb: number | null;
  roeTtmPct: number | null;
  grossMarginPct: number | null;
  netMarginPct: number | null;
  revenueYoYPct: number | null;
  profitYoYPct: number | null;
  debtRatioPct: number | null;
  dividendYieldPct: number | null;
  ttmDpsYuan: number | null;
  bps: number | null;
  epsTtm: number | null;
}

export interface ValuationModelItem {
  key: 'pe_history' | 'pb_history' | 'pb_roe' | 'peg' | 'dividend';
  name: string;
  fairPrice: number;
  weightPct: number;
  formulaNote: string;
}

export interface QuarterlyFinancialPoint {
  reportDate: string;
  reportLabel: string;
  revenueYi: number | null;
  revenueYoYPct: number | null;
  netProfitYi: number | null;
  profitYoYPct: number | null;
  deductedProfitYi: number | null;
  roePct: number | null;
  grossMarginPct: number | null;
  netMarginPct: number | null;
  debtRatioPct: number | null;
  ocfPerShare: number | null;
  eps: number | null;
}

export interface StockUnlockEvent {
  unlockDate: string;
  daysFromToday: number;
  shareType: string;
  unlockSharesWan: number | null;
  unlockMarketCapYi: number | null;
  ratioOfFloatPct: number | null;
  status: 'EXPIRED_RECENT' | 'UPCOMING_SOON' | 'PAST' | 'FUTURE';
}

export interface StockCompanyProfile {
  exchange: string;
  board: string;
  limitPct: number;
  listingDate: string | null;
  province: string | null;
  mainBusiness: string | null;
  coreThemes: { name: string; reason: string }[];
  partnerHighlights: string[];
  unlockEvents: StockUnlockEvent[];
}

export interface StockValuationResult {
  valuationType:
    | '稳健蓝筹/白马'
    | '高成长赛道'
    | '高股息红利'
    | '低估周期/资产'
    | '亏损/微利观察';
  verdict:
    | '明显低估'
    | '偏低合理'
    | '估值中性'
    | '估值偏贵'
    | '严重高估'
    | '按净资产观察';
  verdictTone: 'undervalued' | 'fair_low' | 'neutral' | 'expensive' | 'bubble';
  fairPriceLow: number | null;
  fairPriceMid: number | null;
  fairPriceHigh: number | null;
  upsidePct: number | null;
  pe4yPercentile: number | null;
  pe4yMedian: number | null;
  pe4yMin: number | null;
  pe4yMax: number | null;
  pb4yPercentile: number | null;
  pb4yMedian: number | null;
  pb4yMin: number | null;
  pb4yMax: number | null;
  fundamentals: StockFundamentals | null;
  quarterlySeries?: QuarterlyFinancialPoint[];
  companyProfile?: StockCompanyProfile | null;
  models: ValuationModelItem[];
  methodologySummary: string;
}

interface EmOrgInfoRow {
  LISTING_DATE?: string;
  PROVINCE?: string;
  MAIN_BUSINESS?: string;
  ORG_PROFILE?: string;
  TRADE_MARKET?: string;
}

interface EmCoreThemeRow {
  BOARD_NAME?: string;
  SELECTED_BOARD_REASON?: string;
}

interface EmLiftStageRow {
  FREE_DATE?: string;
  FREE_SHARES?: number;
  CURRENT_FREE_SHARES?: number;
  FREE_MARKET_CAP?: number;
  FREE_RATIO?: number;
  SHARE_TYPE?: string;
}

interface EmMainFinRow {
  REPORT_DATE?: string;
  REPORT_DATE_NAME?: string;
  EPSJB?: number;
  BPS?: number;
  ROEJQ?: number;
  TOTALOPERATEREVE?: number;
  PARENTNETPROFIT?: number;
  KCFJCXSYJLR?: number;
  TOTALOPERATEREVETZ?: number;
  PARENTNETPROFITTZ?: number;
  XSMLL?: number;
  XSJLL?: number;
  ZCFZL?: number;
  MGJYXJJE?: number;
}

interface EmDividendRow {
  REPORT_DATE?: string;
  EX_DIVIDEND_DATE?: string;
  PRETAX_BONUS_RMB?: number;
}

interface SinaKlineRow {
  day?: string;
  close?: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function median(vals: number[]): number | null {
  if (vals.length === 0) return null;
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function percentileRank(vals: number[], current: number): number | null {
  if (vals.length === 0 || !Number.isFinite(current)) return null;
  const leCount = vals.filter((v) => v <= current).length;
  return Number(((leCount / vals.length) * 100).toFixed(1));
}

function fetchSinaDailyKlines(sym: string, len = 1000): Promise<SinaKlineRow[]> {
  return new Promise((resolve) => {
    const req = http.get(
      `http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${sym}&scale=240&ma=no&datalen=${len}`,
      { timeout: 6000, headers: { 'User-Agent': 'Mozilla/5.0' } },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve([]);
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
            resolve(Array.isArray(parsed) ? (parsed as SinaKlineRow[]) : []);
          } catch {
            resolve([]);
          }
        });
      }
    );
    req.on('error', () => resolve([]));
    req.on('timeout', () => {
      req.destroy();
      resolve([]);
    });
  });
}

function tsCodeToSymAndSecid(tsCode: string): {
  sym: string;
  secid: string;
} | null {
  const m = tsCode.match(/^(\d{6})\.(SH|SZ|BJ)$/i);
  if (!m) return null;
  const code = m[1];
  const mkt = m[2].toUpperCase();
  const sym = `${mkt.toLowerCase()}${code}`;
  const secid = `${mkt === 'SH' ? '1' : '0'}.${code}`;
  return { sym, secid };
}

/**
 * Fetches real 4-year financial statements, trailing dividends, live valuation multiples,
 * and 1000-day price history to compute a multi-model institutional valuation band.
 */
export async function computeStockValuation(
  tsCode: string,
  fallbackPrice = 0
): Promise<StockValuationResult | null> {
  const ids = tsCodeToSymAndSecid(tsCode);
  if (!ids) return null;

  const hdr = {
    'User-Agent': 'Mozilla/5.0',
    Referer: 'https://quote.eastmoney.com/',
  };

  try {
    const pureCode = tsCode.split('.')[0] ?? '';
    const [emQuoteRes, finRes, divRes, klines, orgRes, themeRes, liftRes] = await Promise.all([
      fetch(
        `https://push2.eastmoney.com/api/qt/stock/get?invt=2&fltt=2&secid=${ids.secid}&fields=f43,f105,f116,f162,f163,f164,f167,f173,f184,f185,f186,f187,f188`,
        { cache: 'no-store', headers: hdr, signal: AbortSignal.timeout(5000) }
      ).catch(() => null),
      fetch(
        `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_F10_FINANCE_MAINFINADATA&columns=REPORT_DATE,REPORT_DATE_NAME,EPSJB,BPS,ROEJQ,TOTALOPERATEREVE,PARENTNETPROFIT,KCFJCXSYJLR,TOTALOPERATEREVETZ,PARENTNETPROFITTZ,XSMLL,XSJLL,ZCFZL,MGJYXJJE&filter=${encodeURIComponent(
          `(SECUCODE="${tsCode}")`
        )}&pageSize=22&sortColumns=REPORT_DATE&sortTypes=-1`,
        { cache: 'no-store', headers: hdr, signal: AbortSignal.timeout(5000) }
      ).catch(() => null),
      fetch(
        `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_SHAREBONUS_DET&columns=REPORT_DATE,EX_DIVIDEND_DATE,PRETAX_BONUS_RMB&filter=${encodeURIComponent(
          `(SECUCODE="${tsCode}")`
        )}&pageSize=8&sortColumns=REPORT_DATE&sortTypes=-1`,
        { cache: 'no-store', headers: hdr, signal: AbortSignal.timeout(5000) }
      ).catch(() => null),
      fetchSinaDailyKlines(ids.sym, 1000),
      fetch(
        `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_F10_BASIC_ORGINFO&columns=LISTING_DATE,PROVINCE,MAIN_BUSINESS,ORG_PROFILE,TRADE_MARKET&filter=${encodeURIComponent(
          `(SECUCODE="${tsCode}")`
        )}&pageSize=1`,
        { cache: 'no-store', headers: hdr, signal: AbortSignal.timeout(4500) }
      ).catch(() => null),
      fetch(
        `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_F10_CORETHEME_BOARDTYPE&columns=BOARD_NAME,SELECTED_BOARD_REASON&filter=${encodeURIComponent(
          `(SECUCODE="${tsCode}")`
        )}&pageSize=8`,
        { cache: 'no-store', headers: hdr, signal: AbortSignal.timeout(4500) }
      ).catch(() => null),
      fetch(
        `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_LIFT_STAGE&columns=FREE_DATE,FREE_SHARES,CURRENT_FREE_SHARES,FREE_MARKET_CAP,FREE_RATIO,SHARE_TYPE&filter=${encodeURIComponent(
          `(SECURITY_CODE="${pureCode}")`
        )}&pageSize=6&sortColumns=FREE_DATE&sortTypes=-1`,
        { cache: 'no-store', headers: hdr, signal: AbortSignal.timeout(4500) }
      ).catch(() => null),
    ]);

    const emJson = emQuoteRes?.ok
      ? ((await emQuoteRes.json()) as { data?: Record<string, number | string> })
      : null;
    const finJson = finRes?.ok
      ? ((await finRes.json()) as { result?: { data?: EmMainFinRow[] } })
      : null;
    const divJson = divRes?.ok
      ? ((await divRes.json()) as { result?: { data?: EmDividendRow[] } })
      : null;
    const orgJson = orgRes?.ok
      ? ((await orgRes.json()) as { result?: { data?: EmOrgInfoRow[] } })
      : null;
    const themeJson = themeRes?.ok
      ? ((await themeRes.json()) as { result?: { data?: EmCoreThemeRow[] } })
      : null;
    const liftJson = liftRes?.ok
      ? ((await liftRes.json()) as { result?: { data?: EmLiftStageRow[] } })
      : null;

    const em = emJson?.data;
    const fins = finJson?.result?.data ?? [];
    const divs = divJson?.result?.data ?? [];

    const toNum = (v: unknown): number | null => {
      if (v === null || v === undefined || v === '-') return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };

    const liveClose = klines.length
      ? Number(klines[klines.length - 1]?.close) || 0
      : 0;
    const price = toNum(em?.f43) ?? (fallbackPrice > 0 ? fallbackPrice : liveClose);
    if (!price || price <= 0) return null;

    const peTtm = toNum(em?.f162);
    const peDynamic = toNum(em?.f163);
    const peStatic = toNum(em?.f164);
    const pb = toNum(em?.f167);
    const grossMarginPct = toNum(em?.f186) ?? toNum(fins[0]?.XSMLL);
    const netMarginPct = toNum(em?.f187) ?? toNum(fins[0]?.XSJLL);
    const revenueYoYPct = toNum(em?.f184) ?? toNum(fins[0]?.TOTALOPERATEREVETZ);
    const profitYoYPct = toNum(em?.f185) ?? toNum(fins[0]?.PARENTNETPROFITTZ);
    const debtRatioPct = toNum(em?.f188);

    // Build quarterly TTM Net Profit, implied shares & BPS series (split-invariant)
    const finByDate = new Map<string, EmMainFinRow>();
    for (const row of fins) {
      const d = String(row.REPORT_DATE ?? '').slice(0, 10);
      if (d) finByDate.set(d, row);
    }

    interface QuarterAnchor {
      date: string;
      bps: number | null;
      ttmNp: number | null;
      impliedShares: number | null;
      epsTtm: number | null;
    }

    const quarterAnchors: QuarterAnchor[] = fins
      .map((row) => {
        const dt = String(row.REPORT_DATE ?? '').slice(0, 10);
        if (!dt) return null;
        const yr = Number(dt.slice(0, 4));
        const mmdd = dt.slice(5);
        const bps = toNum(row.BPS);
        const eps = toNum(row.EPSJB);
        const np = toNum(row.PARENTNETPROFIT);

        let ttmNp: number | null = null;
        if (np !== null) {
          if (mmdd === '12-31') {
            ttmNp = np;
          } else {
            const prevFy = toNum(finByDate.get(`${yr - 1}-12-31`)?.PARENTNETPROFIT);
            const prevSame = toNum(
              finByDate.get(`${yr - 1}-${mmdd}`)?.PARENTNETPROFIT
            );
            if (prevFy !== null && prevSame !== null) {
              ttmNp = np + (prevFy - prevSame);
            }
          }
        }

        let epsTtm: number | null = null;
        if (eps !== null) {
          if (mmdd === '12-31') {
            epsTtm = eps;
          } else {
            const prevFyEps = toNum(finByDate.get(`${yr - 1}-12-31`)?.EPSJB);
            const prevSameEps = toNum(
              finByDate.get(`${yr - 1}-${mmdd}`)?.EPSJB
            );
            if (prevFyEps !== null && prevSameEps !== null) {
              epsTtm = eps + (prevFyEps - prevSameEps);
            }
          }
        }

        const impliedShares =
          np !== null && eps !== null && Math.abs(eps) > 0.001
            ? Math.abs(np / eps)
            : null;

        return { date: dt, bps, ttmNp, impliedShares, epsTtm };
      })
      .filter((x): x is QuarterAnchor => Boolean(x))
      .sort((a, b) => a.date.localeCompare(b.date));

    const latestFin = fins[0];
    const latestAnchor =
      quarterAnchors.length > 0
        ? quarterAnchors[quarterAnchors.length - 1]
        : null;
    const latestBps = toNum(latestFin?.BPS) ?? (pb && pb > 0 ? price / pb : null);
    const epsTtm =
      peTtm && peTtm > 0
        ? Number((price / peTtm).toFixed(3))
        : latestAnchor?.epsTtm ?? null;

    // Annualized TTM ROE (%) = EPS_TTM / BPS * 100 (or direct ROE if FY)
    const rawLatestRoe = toNum(em?.f173) ?? toNum(latestFin?.ROEJQ);
    let roeTtmPct: number | null = null;
    if (epsTtm !== null && latestBps !== null && latestBps > 0) {
      roeTtmPct = Number(((epsTtm / latestBps) * 100).toFixed(2));
    } else if (rawLatestRoe !== null && latestAnchor) {
      const mmdd = latestAnchor.date.slice(5);
      const mult =
        mmdd === '03-31' ? 4 : mmdd === '06-30' ? 2 : mmdd === '09-30' ? 4 / 3 : 1;
      roeTtmPct = Number((rawLatestRoe * mult).toFixed(2));
    }

    // Trailing 12M Cash Dividend Per Share (RMB)
    const nowYear = new Date().getFullYear();
    const recentCashDivs = divs.filter((d) => {
      const amt = toNum(d.PRETAX_BONUS_RMB);
      const yr = Number(String(d.REPORT_DATE ?? '').slice(0, 4));
      return amt !== null && amt > 0 && yr >= nowYear - 2;
    });
    // Sum latest at most 2 cash payouts within last ~12 months (annual + interim if both exist)
    let ttmDpsYuan: number | null = null;
    if (recentCashDivs.length > 0) {
      const firstDate = String(recentCashDivs[0].REPORT_DATE ?? '').slice(0, 10);
      const firstTime = new Date(firstDate).getTime();
      let sumPer10 = 0;
      for (const r of recentCashDivs) {
        const dt = String(r.REPORT_DATE ?? '').slice(0, 10);
        const diffDays = Math.abs(firstTime - new Date(dt).getTime()) / 86400000;
        if (diffDays <= 355 && (toNum(r.PRETAX_BONUS_RMB) ?? 0) > 0) {
          sumPer10 += toNum(r.PRETAX_BONUS_RMB) ?? 0;
        }
      }
      if (sumPer10 > 0) ttmDpsYuan = Number((sumPer10 / 10).toFixed(3));
    }
    const dividendYieldPct =
      ttmDpsYuan && ttmDpsYuan > 0
        ? Number(((ttmDpsYuan / price) * 100).toFixed(2))
        : null;

    // Build 4-year daily historical PE(TTM) & PB distribution
    const peHistory: number[] = [];
    const pbHistory: number[] = [];
    if (klines.length > 0 && quarterAnchors.length > 0) {
      let qIdx = 0;
      for (const k of klines) {
        const day = k.day ?? '';
        const close = Number(k.close) || 0;
        if (!day || close <= 0) continue;
        while (
          qIdx + 1 < quarterAnchors.length &&
          quarterAnchors[qIdx + 1].date <= day
        ) {
          qIdx++;
        }
        const q = quarterAnchors[qIdx];
        if (q.bps && q.bps > 0) {
          const histPb = close / q.bps;
          if (histPb > 0.1 && histPb < 100) pbHistory.push(histPb);
        }
        if (q.ttmNp && q.ttmNp > 0 && q.impliedShares && q.impliedShares > 0) {
          const histMv = close * q.impliedShares;
          const histPe = histMv / q.ttmNp;
          if (histPe > 1 && histPe < 300) peHistory.push(histPe);
        }
      }
    }

    const curPb = pb ?? (latestBps && latestBps > 0 ? price / latestBps : null);
    const curPe = peTtm && peTtm > 0 ? peTtm : null;

    const pe4yMedian = median(peHistory);
    const pe4yMin = peHistory.length
      ? Number(Math.min(...peHistory).toFixed(1))
      : null;
    const pe4yMax = peHistory.length
      ? Number(Math.max(...peHistory).toFixed(1))
      : null;
    const pe4yPercentile =
      curPe && peHistory.length >= 20 ? percentileRank(peHistory, curPe) : null;

    const pb4yMedian = median(pbHistory);
    const pb4yMin = pbHistory.length
      ? Number(Math.min(...pbHistory).toFixed(2))
      : null;
    const pb4yMax = pbHistory.length
      ? Number(Math.max(...pbHistory).toFixed(2))
      : null;
    const pb4yPercentile =
      curPb && pbHistory.length >= 20 ? percentileRank(pbHistory, curPb) : null;

    // Candidate Valuation Models
    const models: ValuationModelItem[] = [];

    const peHistPrice =
      curPe && pe4yMedian
        ? Number((price * (pe4yMedian / curPe)).toFixed(2))
        : null;
    const pbHistPrice =
      curPb && pb4yMedian
        ? Number((price * (pb4yMedian / curPb)).toFixed(2))
        : null;

    // PB-ROE Gordon fair multiple: Fair_PB = (ROE - g) / (r - g), r = 9%
    let pbRoePrice: number | null = null;
    let fairPbTarget: number | null = null;
    if (
      roeTtmPct !== null &&
      roeTtmPct > 1 &&
      latestBps !== null &&
      latestBps > 0
    ) {
      const roeDec = roeTtmPct / 100;
      const gDec = clamp(roeDec * 0.14, 0, 0.04);
      const rDec = 0.09;
      fairPbTarget = Number(
        clamp((roeDec - gDec) / Math.max(0.04, rDec - gDec), 0.55, 6.2).toFixed(
          2
        )
      );
      if (curPb && curPb > 0) {
        pbRoePrice = Number((price * (fairPbTarget / curPb)).toFixed(2));
      } else {
        pbRoePrice = Number((latestBps * fairPbTarget).toFixed(2));
      }
    }

    // PEG Growth Fair Value (PEG = 1.0 on blended revenue/profit growth)
    let pegPrice: number | null = null;
    let pegTargetPe: number | null = null;
    if (
      curPe &&
      curPe > 0 &&
      profitYoYPct !== null &&
      profitYoYPct > 6
    ) {
      const revTerm =
        revenueYoYPct !== null ? Math.max(0, revenueYoYPct) : profitYoYPct;
      const blendedG = clamp(profitYoYPct * 0.72 + revTerm * 0.28, 10, 38);
      pegTargetPe = Number(blendedG.toFixed(1));
      pegPrice = Number((price * (pegTargetPe / curPe)).toFixed(2));
    }

    // Dividend Yield Floor (4.0% cash yield anchor for dividend payers)
    let divPrice: number | null = null;
    if (ttmDpsYuan && ttmDpsYuan > 0 && (dividendYieldPct ?? 0) >= 2.5) {
      divPrice = Number((ttmDpsYuan / 0.04).toFixed(2));
    }

    // Classify & Assign Dynamic Model Weights
    const isLossOrMicroProfit = !curPe || curPe > 140;
    const isHighDividend =
      !isLossOrMicroProfit && (dividendYieldPct ?? 0) >= 3.4;
    const isHighGrowth =
      !isLossOrMicroProfit &&
      !isHighDividend &&
      (profitYoYPct ?? 0) >= 18 &&
      (revenueYoYPct ?? 0) >= 10;
    const isAssetCyclical =
      !isLossOrMicroProfit &&
      !isHighDividend &&
      ((curPb !== null && curPb < 1.35) || (roeTtmPct ?? 10) < 7.5);

    const valuationType: StockValuationResult['valuationType'] =
      isLossOrMicroProfit
        ? '亏损/微利观察'
        : isHighDividend
          ? '高股息红利'
          : isHighGrowth
            ? '高成长赛道'
            : isAssetCyclical
              ? '低估周期/资产'
              : '稳健蓝筹/白马';

    const rawWeighted: {
      item: Omit<ValuationModelItem, 'weightPct'>;
      rawW: number;
    }[] = [];

    if (peHistPrice !== null && pe4yMedian !== null) {
      rawWeighted.push({
        item: {
          key: 'pe_history',
          name: '4年PE中枢法',
          fairPrice: peHistPrice,
          formulaNote: `4年PE中位数 ${pe4yMedian.toFixed(1)}x (现 ${curPe?.toFixed(1)}x)`,
        },
        rawW: isLossOrMicroProfit
          ? 0
          : isHighGrowth
            ? 38
            : isHighDividend
              ? 30
              : isAssetCyclical
                ? 25
                : 45,
      });
    }

    if (pbHistPrice !== null && pb4yMedian !== null) {
      rawWeighted.push({
        item: {
          key: 'pb_history',
          name: '4年PB中枢法',
          fairPrice: pbHistPrice,
          formulaNote: `4年PB中位数 ${pb4yMedian.toFixed(2)}x (现 ${curPb?.toFixed(2)}x)`,
        },
        rawW: isLossOrMicroProfit
          ? 65
          : isAssetCyclical
            ? 40
            : isHighDividend
              ? 20
              : isHighGrowth
                ? 12
                : 25,
      });
    }

    if (pbRoePrice !== null && fairPbTarget !== null && roeTtmPct !== null) {
      rawWeighted.push({
        item: {
          key: 'pb_roe',
          name: 'PB-ROE质量法',
          fairPrice: pbRoePrice,
          formulaNote: `ROE(TTM) ${roeTtmPct.toFixed(1)}% 对应合理PB ${fairPbTarget.toFixed(2)}x`,
        },
        rawW: isLossOrMicroProfit
          ? 35
          : isHighGrowth
            ? 20
            : isHighDividend
              ? 25
              : isAssetCyclical
                ? 35
                : 30,
      });
    }

    if (pegPrice !== null && pegTargetPe !== null) {
      rawWeighted.push({
        item: {
          key: 'peg',
          name: 'PEG成长法',
          fairPrice: pegPrice,
          formulaNote: `结合增速 ${profitYoYPct?.toFixed(1)}% 给合理PE ${pegTargetPe.toFixed(1)}x`,
        },
        rawW: isHighGrowth ? 30 : isLossOrMicroProfit || isHighDividend ? 0 : 18,
      });
    }

    if (divPrice !== null && ttmDpsYuan !== null) {
      rawWeighted.push({
        item: {
          key: 'dividend',
          name: '4%红利底价',
          fairPrice: divPrice,
          formulaNote: `近12月每股分红 ${ttmDpsYuan.toFixed(2)}元 ÷ 4%`,
        },
        rawW: isHighDividend ? 25 : 10,
      });
    }

    const usable = rawWeighted.filter((m) => m.rawW > 0);
    const totalRawW = usable.reduce((s, m) => s + m.rawW, 0);
    if (totalRawW > 0) {
      let assignedSum = 0;
      usable.forEach((m, idx) => {
        const w =
          idx === usable.length - 1
            ? Math.max(0, 100 - assignedSum)
            : Math.round((m.rawW / totalRawW) * 100);
        assignedSum += w;
        models.push({ ...m.item, weightPct: w });
      });
    }

    let fairPriceMid: number | null = null;
    if (models.length > 0) {
      fairPriceMid = Number(
        models
          .reduce((s, m) => s + m.fairPrice * (m.weightPct / 100), 0)
          .toFixed(2)
      );
    }

    const fairPriceLow = fairPriceMid
      ? Number((fairPriceMid * 0.88).toFixed(2))
      : null;
    const fairPriceHigh = fairPriceMid
      ? Number((fairPriceMid * 1.12).toFixed(2))
      : null;
    const upsidePct =
      fairPriceMid && price > 0
        ? Number((((fairPriceMid - price) / price) * 100).toFixed(1))
        : null;

    let verdict: StockValuationResult['verdict'] = '估值中性';
    let verdictTone: StockValuationResult['verdictTone'] = 'neutral';
    if (isLossOrMicroProfit && fairPriceMid === null) {
      verdict = '按净资产观察';
      verdictTone = 'neutral';
    } else if (upsidePct !== null) {
      if (upsidePct >= 20) {
        verdict = '明显低估';
        verdictTone = 'undervalued';
      } else if (upsidePct >= 6) {
        verdict = '偏低合理';
        verdictTone = 'fair_low';
      } else if (upsidePct > -8) {
        verdict = '估值中性';
        verdictTone = 'neutral';
      } else if (upsidePct > -22) {
        verdict = '估值偏贵';
        verdictTone = 'expensive';
      } else {
        verdict = '严重高估';
        verdictTone = 'bubble';
      }
    }

    const summaryParts: string[] = [];
    if (valuationType === '亏损/微利观察') {
      summaryParts.push('当前亏损或市盈率失真，不宜用PE估值，改用近4年PB净资产中枢衡量安全边际');
    } else if (valuationType === '高股息红利') {
      summaryParts.push(
        `近12月股息率 ${dividendYieldPct?.toFixed(2)}%，采用「4%红利底价 + PB-ROE + 历史PE/PB中枢」联合定价`
      );
    } else if (valuationType === '高成长赛道') {
      summaryParts.push(
        `净利增速 ${profitYoYPct?.toFixed(1)}%，结合「PEG成长锚 + 4年PE中枢 + ROE质量」衡量成长性价比`
      );
    } else if (valuationType === '低估周期/资产') {
      summaryParts.push(
        '重资产或偏低PB标的，优先盯紧「4年PB中枢 + PB-ROE盈利质量」避免被单季周期利润误导'
      );
    } else {
      summaryParts.push(
        '盈利稳健白马股，以「近4年PE/PB历史中枢 + PB-ROE盈利能力」交叉锚定合理价值区间'
      );
    }

    const fundamentals: StockFundamentals = {
      reportDate: String(latestFin?.REPORT_DATE ?? '').slice(0, 10) || '--',
      price,
      peTtm: curPe,
      peStatic,
      peDynamic,
      pb: curPb,
      roeTtmPct,
      grossMarginPct,
      netMarginPct,
      revenueYoYPct,
      profitYoYPct,
      debtRatioPct: debtRatioPct ?? toNum(latestFin?.ZCFZL),
      dividendYieldPct,
      ttmDpsYuan,
      bps: latestBps ? Number(latestBps.toFixed(2)) : null,
      epsTtm,
    };

    const quarterlySeries: QuarterlyFinancialPoint[] = fins
      .slice(0, 8)
      .map((row) => {
        const dt = String(row.REPORT_DATE ?? '').slice(0, 10);
        const revRaw = toNum(row.TOTALOPERATEREVE);
        const npRaw = toNum(row.PARENTNETPROFIT);
        const kcfRaw = toNum(row.KCFJCXSYJLR);
        const rawLabel = String(row.REPORT_DATE_NAME ?? '').trim();
        const mmdd = dt.slice(5);
        const fallbackLabel =
          mmdd === '03-31'
            ? `${dt.slice(0, 4)}Q1`
            : mmdd === '06-30'
              ? `${dt.slice(0, 4)}Q2`
              : mmdd === '09-30'
                ? `${dt.slice(0, 4)}Q3`
                : mmdd === '12-31'
                  ? `${dt.slice(0, 4)}Q4`
                  : dt;
        return {
          reportDate: dt,
          reportLabel: rawLabel || fallbackLabel,
          revenueYi: revRaw !== null ? Number((revRaw / 1e8).toFixed(2)) : null,
          revenueYoYPct: toNum(row.TOTALOPERATEREVETZ),
          netProfitYi: npRaw !== null ? Number((npRaw / 1e8).toFixed(2)) : null,
          profitYoYPct: toNum(row.PARENTNETPROFITTZ),
          deductedProfitYi: kcfRaw !== null ? Number((kcfRaw / 1e8).toFixed(2)) : null,
          roePct: toNum(row.ROEJQ),
          grossMarginPct: toNum(row.XSMLL),
          netMarginPct: toNum(row.XSJLL),
          debtRatioPct: toNum(row.ZCFZL),
          ocfPerShare: toNum(row.MGJYXJJE),
          eps: toNum(row.EPSJB),
        };
      })
      .filter((q) => Boolean(q.reportDate))
      .reverse();

    const boardMeta = detectListingBoard(tsCode);
    const orgRow = orgJson?.result?.data?.[0];
    const themeRows = themeJson?.result?.data ?? [];
    const liftRows = liftJson?.result?.data ?? [];

    const coreThemes = themeRows
      .filter((t) => Boolean(t.BOARD_NAME))
      .slice(0, 6)
      .map((t) => ({
        name: String(t.BOARD_NAME ?? '').trim(),
        reason: String(t.SELECTED_BOARD_REASON ?? '').replace(/\s+/g, ' ').trim().slice(0, 140),
      }));

    const partnerHighlights: string[] = [];
    for (const th of coreThemes) {
      if (/合作|客户|供应|订单|华为|英伟达|特斯拉|苹果|宁德|阿里|腾讯|字节|比亚迪|中芯|微软|谷歌|三大运营商|国家电网|中国移动|中国电信/.test(th.reason)) {
        partnerHighlights.push(`${th.name}：${th.reason.slice(0, 88)}`);
      }
      if (partnerHighlights.length >= 3) break;
    }

    const nowMs = Date.now();
    const unlockEvents: StockUnlockEvent[] = liftRows
      .map((r) => {
        const dtStr = String(r.FREE_DATE ?? '').slice(0, 10);
        const dtMs = Date.parse(dtStr);
        const daysFromToday = Number.isFinite(dtMs)
          ? Math.round((dtMs - nowMs) / 86_400_000)
          : 0;
        const sharesRaw = toNum(r.CURRENT_FREE_SHARES) ?? toNum(r.FREE_SHARES);
        const mvRaw = toNum(r.FREE_MARKET_CAP);
        const ratioRaw = toNum(r.FREE_RATIO);
        const status: StockUnlockEvent['status'] =
          daysFromToday >= -30 && daysFromToday <= 0
            ? 'EXPIRED_RECENT'
            : daysFromToday > 0 && daysFromToday <= 60
              ? 'UPCOMING_SOON'
              : daysFromToday < -30
                ? 'PAST'
                : 'FUTURE';
        return {
          unlockDate: dtStr,
          daysFromToday,
          shareType: String(r.SHARE_TYPE ?? '限售股').trim() || '限售股',
          unlockSharesWan: sharesRaw !== null ? Number((sharesRaw / 1e4).toFixed(1)) : null,
          unlockMarketCapYi: mvRaw !== null ? Number((mvRaw / 1e8).toFixed(2)) : null,
          ratioOfFloatPct:
            ratioRaw !== null
              ? Number((ratioRaw <= 1 ? ratioRaw * 100 : ratioRaw).toFixed(2))
              : null,
          status,
        };
      })
      .filter((u) => Boolean(u.unlockDate));

    const companyProfile: StockCompanyProfile = {
      exchange: boardMeta.exchange,
      board: boardMeta.board,
      limitPct: boardMeta.limitPct,
      listingDate: orgRow?.LISTING_DATE ? String(orgRow.LISTING_DATE).slice(0, 10) : null,
      province: orgRow?.PROVINCE ? String(orgRow.PROVINCE).trim() : null,
      mainBusiness: orgRow?.MAIN_BUSINESS
        ? String(orgRow.MAIN_BUSINESS).replace(/\s+/g, ' ').trim().slice(0, 180)
        : null,
      coreThemes,
      partnerHighlights,
      unlockEvents,
    };

    return {
      valuationType,
      verdict,
      verdictTone,
      fairPriceLow,
      fairPriceMid,
      fairPriceHigh,
      upsidePct,
      pe4yPercentile,
      pe4yMedian: pe4yMedian ? Number(pe4yMedian.toFixed(1)) : null,
      pe4yMin,
      pe4yMax,
      pb4yPercentile,
      pb4yMedian: pb4yMedian ? Number(pb4yMedian.toFixed(2)) : null,
      pb4yMin,
      pb4yMax,
      fundamentals,
      quarterlySeries,
      companyProfile,
      models,
      methodologySummary: summaryParts[0],
    };
  } catch {
    return null;
  }
}
