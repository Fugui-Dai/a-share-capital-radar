import { withTenantRoute } from '@/lib/tenant-route';
import { NextRequest, NextResponse } from 'next/server';
import { matchNationalTeamInstitution } from '@/lib/constants';
import {
  fetchBatchStockQuotes,
  fetchStockDailyMainFlow,
  fetchStockIntradayVwap,
} from '@/lib/stock-flow';
import { computeStockValuation } from '@/lib/stock-valuation';
import { InstitutionCategory } from '@/lib/types';

export interface StockStructure60d {
  days: number;
  low60: number;
  high60: number;
  avg60Close: number;
  pos60dPct: number;
  drawdownFromHigh60Pct: number;
  ret60dPct: number;
  net60dMainYi: number;
  net60dSuperYi: number;
}

export interface ChipBin {
  lowPrice: number;
  highPrice: number;
  midPrice: number;
  weightPct: number;
  mainNetYi: number;
  isBelowCurrent: boolean;
}

export interface StockChipProfile60d {
  ma5: number;
  ma10: number;
  ma20: number;
  ma60: number;
  maAlignment: '多头排列' | '空头压制' | '均线粘合';
  avgCostPrice: number;
  profitRatioPct: number;
  concentrationPct: number;
  bins: ChipBin[];
}

interface EmHistoryRow {
  END_DATE: string;
  HOLDER_NAME: string;
  HOLD_NUM: number;
  FREE_HOLDNUM_RATIO: number;
  HOLDER_MARKET_CAP: number;
  HOLD_NUM_CHANGE: number | string | null;
  HOLDER_STATE: string | null;
}

interface EmLhbSeatRow {
  TRADE_DATE?: string;
  OPERATEDEPT_NAME?: string;
  BUY?: number;
  SELL?: number;
  NET?: number;
}

export interface LhbSeatDetail {
  tradeDate: string;
  side: 'buy' | 'sell';
  deptName: string;
  buyWan: number;
  sellWan: number;
  netWan: number;
}

async function fetchRecentLhbSeats(code6: string): Promise<LhbSeatDetail[]> {
  const filter = encodeURIComponent(`(SECURITY_CODE="${code6}")`);
  const cols = 'TRADE_DATE,OPERATEDEPT_NAME,BUY,SELL,NET';
  const buyUrl = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_BILLBOARD_DAILYDETAILSBUY&columns=${cols}&filter=${filter}&sortColumns=TRADE_DATE,BUY&sortTypes=-1,-1&pageSize=6`;
  const sellUrl = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_BILLBOARD_DAILYDETAILSSELL&columns=${cols}&filter=${filter}&sortColumns=TRADE_DATE,SELL&sortTypes=-1,-1&pageSize=6`;
  const [bRes, sRes] = await Promise.all([
    fetch(buyUrl, { cache: 'no-store', signal: AbortSignal.timeout(5000) }).catch(() => null),
    fetch(sellUrl, { cache: 'no-store', signal: AbortSignal.timeout(5000) }).catch(() => null),
  ]);

  const rows: LhbSeatDetail[] = [];
  const parseSide = async (res: Response | null, side: 'buy' | 'sell') => {
    if (!res || !res.ok) return;
    const j = (await res.json().catch(() => null)) as { result?: { data?: EmLhbSeatRow[] } } | null;
    const list = j?.result?.data ?? [];
    const latestDate = list[0]?.TRADE_DATE?.slice(0, 10);
    if (!latestDate) return;
    for (const r of list) {
      if (r.TRADE_DATE?.slice(0, 10) !== latestDate) continue;
      rows.push({
        tradeDate: latestDate,
        side,
        deptName: String(r.OPERATEDEPT_NAME || '').trim(),
        buyWan: Number(((Number(r.BUY) || 0) / 10000).toFixed(0)),
        sellWan: Number(((Number(r.SELL) || 0) / 10000).toFixed(0)),
        netWan: Number(((Number(r.NET) || 0) / 10000).toFixed(0)),
      });
    }
  };

  await Promise.all([parseSide(bRes, 'buy'), parseSide(sRes, 'sell')]);
  return rows;
}

export interface StockNoticeItem {
  id: string;
  title: string;
  date: string;
  category: string;
  severity: 'risk' | 'positive' | 'neutral';
  url: string | null;
}

const NOTICE_RISK_RE =
  /减持|问询函|警示函|立案|预亏|亏损|下修|解禁|质押|诉讼|处罚|退市|风险提示|异常波动|延期回复/i;
const NOTICE_POSITIVE_RE =
  /回购|增持|预增|扭亏|中标|分红|权益分派|战略合作|业绩快报|获批|超额完成/i;

async function fetchStockNotices(code6: string): Promise<StockNoticeItem[]> {
  try {
    const res = await fetch(
      `https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=8&page_index=1&ann_type=A&client_source=web&stock_list=${code6}&f_node=0&s_node=0`,
      {
        cache: 'no-store',
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Referer: 'https://data.eastmoney.com/',
        },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: {
        list?: {
          art_code?: string;
          title?: string;
          notice_date?: string;
          columns?: { column_name?: string }[];
        }[];
      };
    };
    const rows = json?.data?.list ?? [];
    return rows
      .filter((r) => Boolean(r.title))
      .slice(0, 8)
      .map((r, idx) => {
        const title = String(r.title || '').trim();
        const category = String(r.columns?.[0]?.column_name || '公司公告').trim();
        const combined = `${title} ${category}`;
        const severity: StockNoticeItem['severity'] = NOTICE_RISK_RE.test(combined)
          ? 'risk'
          : NOTICE_POSITIVE_RE.test(combined)
            ? 'positive'
            : 'neutral';
        const artCode = String(r.art_code || '').trim();
        return {
          id: artCode || `${code6}-${idx}`,
          title,
          date: String(r.notice_date || '').slice(0, 10),
          category,
          severity,
          url: artCode
            ? `https://data.eastmoney.com/notices/detail/${code6}/${artCode}.html`
            : null,
        };
      });
  } catch {
    return [];
  }
}

export interface OrderBookLevel {
  price: number;
  volumeLots: number;
}

export interface StockOrderBook5 {
  bids: OrderBookLevel[]; // 买1..买5
  asks: OrderBookLevel[]; // 卖1..卖5
  preClose: number;
  weibiPct: number; // 委比 %
  weichaLots: number; // 委差 (手)
}

export interface CapitalTierFlow {
  key: 'super' | 'large' | 'medium' | 'small';
  label: string;
  inflowWan: number;
  outflowWan: number;
  netWan: number;
}

export interface StockCapitalDistribution {
  mainNetWan: number;
  tiers: CapitalTierFlow[];
}

function tsCodeToTencentSym(tsCode: string): string {
  const [code6, market] = tsCode.split('.');
  const prefix = market === 'SH' ? 'sh' : market === 'BJ' ? 'bj' : 'sz';
  return `${prefix}${code6}`;
}

function tsCodeToEmSecid(tsCode: string): string {
  const [code6, market] = tsCode.split('.');
  const m = market === 'SH' ? '1' : '0';
  return `${m}.${code6}`;
}

async function fetchOrderBook5(tsCode: string): Promise<StockOrderBook5 | null> {
  try {
    const sym = tsCodeToTencentSym(tsCode);
    const res = await fetch(`https://qt.gtimg.cn/q=${sym}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const text = new TextDecoder('gbk').decode(buf);
    const parts = text.split('~');
    if (parts.length < 30) return null;
    const preClose = Number(parts[4]) || 0;
    const bids: OrderBookLevel[] = [];
    const asks: OrderBookLevel[] = [];
    for (let i = 0; i < 5; i++) {
      const bp = Number(parts[9 + i * 2]) || 0;
      const bv = Number(parts[10 + i * 2]) || 0;
      if (bp > 0 || bv > 0) bids.push({ price: bp, volumeLots: bv });
      const ap = Number(parts[19 + i * 2]) || 0;
      const av = Number(parts[20 + i * 2]) || 0;
      if (ap > 0 || av > 0) asks.push({ price: ap, volumeLots: av });
    }
    if (bids.length === 0 && asks.length === 0) return null;
    const totalBid = bids.reduce((s, b) => s + b.volumeLots, 0);
    const totalAsk = asks.reduce((s, a) => s + a.volumeLots, 0);
    const weichaLots = totalBid - totalAsk;
    const denom = totalBid + totalAsk;
    const weibiPct = denom > 0 ? Number(((weichaLots / denom) * 100).toFixed(2)) : 0;
    return { bids, asks, preClose, weibiPct, weichaLots };
  } catch {
    return null;
  }
}

async function fetchCapitalDistribution(
  tsCode: string
): Promise<StockCapitalDistribution | null> {
  try {
    const secid = tsCodeToEmSecid(tsCode);
    const url = `https://push2.eastmoney.com/api/qt/stock/get?secid=${secid}&fields=f137,f138,f139,f140,f141,f142,f143,f144,f145,f146,f147,f148,f149`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Referer: 'https://quote.eastmoney.com/',
      },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: Record<string, number | string> };
    const d = json?.data;
    if (!d) return null;
    const toWan = (v: unknown) => {
      const n = Number(v);
      return Number.isFinite(n) ? Number((n / 10000).toFixed(1)) : 0;
    };
    const tiers: CapitalTierFlow[] = [
      {
        key: 'super',
        label: '超大单',
        inflowWan: toWan(d.f138),
        outflowWan: toWan(d.f139),
        netWan: toWan(d.f140),
      },
      {
        key: 'large',
        label: '大单',
        inflowWan: toWan(d.f141),
        outflowWan: toWan(d.f142),
        netWan: toWan(d.f143),
      },
      {
        key: 'medium',
        label: '中单',
        inflowWan: toWan(d.f144),
        outflowWan: toWan(d.f145),
        netWan: toWan(d.f146),
      },
      {
        key: 'small',
        label: '小单',
        inflowWan: toWan(d.f147),
        outflowWan: toWan(d.f148),
        netWan: toWan(d.f149),
      },
    ];
    const hasData = tiers.some((t) => t.inflowWan > 0 || t.outflowWan > 0);
    if (!hasData) return null;
    return {
      mainNetWan: toWan(d.f137),
      tiers,
    };
  } catch {
    return null;
  }
}

async function handleGET(req: NextRequest) {
  const tsCode = req.nextUrl.searchParams.get('tsCode') || '';
  if (!/^\d{6}\.(SH|SZ|BJ)$/.test(tsCode)) {
    return NextResponse.json({ error: '无效的股票代码' }, { status: 400 });
  }

  try {
    const filter = `(SECUCODE="${tsCode}")`;
    const cols =
      'END_DATE,HOLDER_NAME,HOLD_NUM,FREE_HOLDNUM_RATIO,HOLDER_MARKET_CAP,HOLD_NUM_CHANGE,HOLDER_STATE';
    const url = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_F10_EH_FREEHOLDERS&columns=${cols}&filter=${encodeURIComponent(
      filter
    )}&sortColumns=END_DATE&sortTypes=-1&pageNumber=1&pageSize=120`;

    const [
      emRes,
      quotesMap,
      mainFlow60d,
      intradayMinutes,
      lhbSeats,
      notices,
      orderBook,
      capitalDistribution,
      valuationRaw,
    ] = await Promise.all([
      fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8_000) }),
      fetchBatchStockQuotes([tsCode]),
      fetchStockDailyMainFlow(tsCode, 60),
      fetchStockIntradayVwap(tsCode),
      fetchRecentLhbSeats(tsCode.slice(0, 6)),
      fetchStockNotices(tsCode.slice(0, 6)),
      fetchOrderBook5(tsCode),
      fetchCapitalDistribution(tsCode),
      computeStockValuation(tsCode),
    ]);

    const mainFlow20d = mainFlow60d.slice(-20);

    const json = emRes.ok ? await emRes.json().catch(() => null) : null;
    const rows: EmHistoryRow[] = json?.result?.data ?? [];

    const periodMap = new Map<
      string,
      {
        period: string;
        totalHoldWan: number;
        totalMarketValueYi: number;
        totalFloatRatio: number;
        holders: {
          holderName: string;
          institution: InstitutionCategory;
          holdWan: number;
          marketValueYi: number;
          state: string;
        }[];
      }
    >();

    for (const r of rows) {
      const holderName = String(r.HOLDER_NAME ?? '').trim();
      const institution = matchNationalTeamInstitution(holderName);
      if (!institution) continue;

      const period = String(r.END_DATE ?? '').slice(0, 10);
      if (!period) continue;

      const holdWan = Number(((Number(r.HOLD_NUM) || 0) / 10000).toFixed(1));
      const marketValueYi = Number(
        ((Number(r.HOLDER_MARKET_CAP) || 0) / 1e8).toFixed(2)
      );
      const floatRatio = Number(r.FREE_HOLDNUM_RATIO) || 0;

      const entry = periodMap.get(period) ?? {
        period,
        totalHoldWan: 0,
        totalMarketValueYi: 0,
        totalFloatRatio: 0,
        holders: [],
      };

      entry.totalHoldWan = Number((entry.totalHoldWan + holdWan).toFixed(1));
      entry.totalMarketValueYi = Number(
        (entry.totalMarketValueYi + marketValueYi).toFixed(2)
      );
      entry.totalFloatRatio = Number(
        (entry.totalFloatRatio + floatRatio).toFixed(2)
      );
      entry.holders.push({
        holderName,
        institution,
        holdWan,
        marketValueYi,
        state: String(r.HOLDER_STATE || '不变'),
      });
      periodMap.set(period, entry);
    }

    const timeline = Array.from(periodMap.values())
      .sort((a, b) => a.period.localeCompare(b.period))
      .slice(-6);

    const mainFlow10d = mainFlow20d.slice(-10);
    const net5dMainYi = Number(
      mainFlow20d
        .slice(-5)
        .reduce((sum, pt) => sum + pt.mainNetYi, 0)
        .toFixed(2)
    );
    const net5dSuperYi = Number(
      mainFlow20d
        .slice(-5)
        .reduce((sum, pt) => sum + pt.superLargeNetYi, 0)
        .toFixed(2)
    );
    const net20dMainYi = Number(
      mainFlow20d.reduce((sum, pt) => sum + pt.mainNetYi, 0).toFixed(2)
    );

    const closes = mainFlow20d.map((pt) => pt.close).filter((c) => c > 0);
    const levels20d =
      closes.length > 0
        ? {
            avg20Close: Number(
              (closes.reduce((s, c) => s + c, 0) / closes.length).toFixed(2)
            ),
            high20: Number(Math.max(...closes).toFixed(2)),
            low20: Number(Math.min(...closes).toFixed(2)),
          }
        : null;

    const closes60 = mainFlow60d.map((pt) => pt.close).filter((c) => c > 0);
    const realtimeQuote = quotesMap.get(tsCode) ?? null;
    const refLatestPrice =
      realtimeQuote?.price && realtimeQuote.price > 0
        ? realtimeQuote.price
        : closes60[closes60.length - 1] ?? 0;

    let structure60d: StockStructure60d | null = null;
    if (closes60.length > 0 && refLatestPrice > 0) {
      const low60 = Math.min(...closes60, refLatestPrice);
      const high60 = Math.max(...closes60, refLatestPrice);
      const avg60Close = closes60.reduce((s, c) => s + c, 0) / closes60.length;
      const span60 = high60 - low60;
      const pos60dPct =
        span60 > 0 ? ((refLatestPrice - low60) / span60) * 100 : 50;
      const drawdownFromHigh60Pct =
        high60 > 0 ? ((refLatestPrice - high60) / high60) * 100 : 0;
      const first60 = closes60[0] ?? refLatestPrice;
      const ret60dPct =
        first60 > 0 ? ((refLatestPrice - first60) / first60) * 100 : 0;
      const net60dMainYi = mainFlow60d.reduce((s, pt) => s + pt.mainNetYi, 0);
      const net60dSuperYi = mainFlow60d.reduce(
        (s, pt) => s + pt.superLargeNetYi,
        0
      );
      structure60d = {
        days: mainFlow60d.length,
        low60: Number(low60.toFixed(2)),
        high60: Number(high60.toFixed(2)),
        avg60Close: Number(avg60Close.toFixed(2)),
        pos60dPct: Number(pos60dPct.toFixed(1)),
        drawdownFromHigh60Pct: Number(drawdownFromHigh60Pct.toFixed(1)),
        ret60dPct: Number(ret60dPct.toFixed(1)),
        net60dMainYi: Number(net60dMainYi.toFixed(2)),
        net60dSuperYi: Number(net60dSuperYi.toFixed(2)),
      };
    }

    let chipProfile60d: StockChipProfile60d | null = null;
    if (mainFlow60d.length >= 10 && refLatestPrice > 0) {
      const validPts = mainFlow60d.filter((p) => p.close > 0);
      const avgLast = (n: number) => {
        const sub = validPts.slice(-n);
        return sub.length > 0
          ? Number((sub.reduce((s, p) => s + p.close, 0) / sub.length).toFixed(2))
          : refLatestPrice;
      };
      const ma5 = avgLast(5);
      const ma10 = avgLast(10);
      const ma20 = avgLast(20);
      const ma60 = avgLast(60);
      const maAlignment: StockChipProfile60d['maAlignment'] =
        refLatestPrice >= ma5 && ma5 >= ma10 && ma10 >= ma20
          ? '多头排列'
          : refLatestPrice < ma5 && ma5 < ma10 && ma10 < ma20
            ? '空头压制'
            : '均线粘合';

      const loC = Math.min(...validPts.map((p) => p.close), refLatestPrice);
      const hiC = Math.max(...validPts.map((p) => p.close), refLatestPrice);
      const binCount = 10;
      const binSpan = Math.max(0.01, (hiC - loC) / binCount);
      const rawBins = Array.from({ length: binCount }, (_, bi) => ({
        lowPrice: Number((loC + bi * binSpan).toFixed(2)),
        highPrice: Number((loC + (bi + 1) * binSpan).toFixed(2)),
        midPrice: Number((loC + (bi + 0.5) * binSpan).toFixed(2)),
        weight: 0,
        mainNetYi: 0,
      }));

      let totalWeight = 0;
      let weightedPriceSum = 0;
      validPts.forEach((pt, idx) => {
        const recency = 0.45 + 0.55 * (idx / Math.max(1, validPts.length - 1));
        const flowBoost = 1 + Math.min(2.5, Math.abs(pt.mainNetYi) * 0.45);
        const w = recency * flowBoost;
        const bi = Math.min(
          binCount - 1,
          Math.max(0, Math.floor((pt.close - loC) / binSpan))
        );
        rawBins[bi].weight += w;
        rawBins[bi].mainNetYi += pt.mainNetYi;
        totalWeight += w;
        weightedPriceSum += pt.close * w;
      });

      const avgCostPrice =
        totalWeight > 0
          ? Number((weightedPriceSum / totalWeight).toFixed(2))
          : refLatestPrice;
      let profitWeight = 0;
      let cumW = 0;
      let p15Price = loC;
      let p85Price = hiC;
      let got15 = false;
      let got85 = false;

      const bins: ChipBin[] = rawBins.map((b) => {
        const weightPct =
          totalWeight > 0 ? Number(((b.weight / totalWeight) * 100).toFixed(1)) : 0;
        const prevCum = cumW;
        cumW += weightPct;
        if (!got15 && cumW >= 15) {
          p15Price = b.midPrice;
          got15 = true;
        }
        if (!got85 && cumW >= 85 && prevCum <= 100) {
          p85Price = b.midPrice;
          got85 = true;
        }
        const isBelowCurrent = b.midPrice <= refLatestPrice;
        if (isBelowCurrent) profitWeight += b.weight;
        return {
          lowPrice: b.lowPrice,
          highPrice: b.highPrice,
          midPrice: b.midPrice,
          weightPct,
          mainNetYi: Number(b.mainNetYi.toFixed(2)),
          isBelowCurrent,
        };
      });

      const profitRatioPct =
        totalWeight > 0
          ? Number(((profitWeight / totalWeight) * 100).toFixed(1))
          : 50;
      const concentrationPct =
        p85Price + p15Price > 0
          ? Number(
              (((p85Price - p15Price) / (p85Price + p15Price)) * 100).toFixed(1)
            )
          : 0;

      chipProfile60d = {
        ma5,
        ma10,
        ma20,
        ma60,
        maAlignment,
        avgCostPrice,
        profitRatioPct,
        concentrationPct,
        bins,
      };
    }

    return NextResponse.json({
      tsCode,
      timeline,
      realtimeQuote,
      mainFlow10d,
      mainFlow20d,
      intradayMinutes,
      lhbSeats,
      notices,
      orderBook,
      capitalDistribution,
      levels20d,
      structure60d,
      chipProfile60d,
      valuation: valuationRaw,
      net5dMainYi,
      net5dSuperYi,
      net20dMainYi,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '获取个股历史失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
