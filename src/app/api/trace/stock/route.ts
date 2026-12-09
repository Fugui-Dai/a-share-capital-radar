import { withTenantRoute } from '@/lib/tenant-route';
import { NextRequest, NextResponse } from 'next/server';
import { matchNationalTeamInstitution } from '@/lib/constants';
import { httpGetJsonWithRetry } from '@/lib/eastmoney-etf';
import {
  fetchBatchStockQuotes,
  fetchStockDailyMainFlow,
  StockDailyMainFlowPoint,
  tsCodeToEmSecid,
  tsCodeToPrefixSymbol,
} from '@/lib/stock-flow';
import { InstitutionCategory } from '@/lib/types';

export type SeatCategory =
  | '机构专用'
  | '北向资金'
  | '拉萨散户营'
  | '游资/营业部';

export interface Flow120dPoint extends StockDailyMainFlowPoint {
  cumMainYi: number;
  cumSuperYi: number;
}

export interface Price3yPoint {
  date: string;
  close: number;
  turnoverYi: number;
}

export interface BlockTradeTraceItem {
  tradeDate: string;
  dealPrice: number;
  premiumPct: number;
  dealAmtWan: number;
  buyerName: string;
  sellerName: string;
}

export interface LhbAppearanceItem {
  tradeDate: string;
  close: number;
  changePct: number;
  netWan: number;
  buyWan: number;
  sellWan: number;
  reason: string;
}

export interface SeatTraceItem {
  deptName: string;
  category: SeatCategory;
  firstDate: string;
  lastDate: string;
  spanDays: number;
  appearances: number;
  totalBuyWan: number;
  totalSellWan: number;
  netRetentionWan: number;
  statusTag: string;
  events: {
    tradeDate: string;
    buyWan: number;
    sellWan: number;
    netWan: number;
  }[];
}

export interface TraceVerdict {
  phaseTag: string;
  headline: string;
  grossBuy120Yi: number;
  grossSell120Yi: number;
  retentionPct: number;
  majorWaveStartDate: string | null;
  majorWaveDays: number;
  majorWaveNetYi: number;
  high3y: number | null;
  low3y: number | null;
  pricePos3yPct: number | null;
  high1y: number | null;
  low1y: number | null;
  pricePos1yPct: number | null;
}

export interface NationalQuarterTracePoint {
  period: string;
  totalHoldWan: number;
  totalMvYi: number;
  totalFloatRatio: number;
  deltaWan: number;
  holders: {
    holderName: string;
    institution: InstitutionCategory;
    holdWan: number;
    mvYi: number;
    state: string;
  }[];
}

function classifySeat(deptName: string): SeatCategory {
  if (/机构专用/.test(deptName)) return '机构专用';
  if (/(沪股通|深股通|港股通)专用/.test(deptName)) return '北向资金';
  if (/拉萨/.test(deptName)) return '拉萨散户营';
  return '游资/营业部';
}

function calcSpanDays(startDate: string, endDate: string): number {
  const t1 = Date.parse(`${startDate}T00:00:00Z`);
  const t2 = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 0;
  return Math.max(0, Math.round((t2 - t1) / 86400000));
}

async function fetchStock3yKlines(tsCode: string): Promise<Price3yPoint[]> {
  const txSym = tsCodeToPrefixSymbol(tsCode);
  if (txSym) {
    try {
      const txRes = await fetch(
        `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${txSym},day,,,750,qfq`,
        {
          cache: 'no-store',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Referer: 'https://gu.qq.com/',
          },
          signal: AbortSignal.timeout(5500),
        }
      );
      if (txRes.ok) {
        const txJson = (await txRes.json()) as {
          data?: Record<string, { qfqday?: unknown[][]; day?: unknown[][] }>;
        };
        const rows =
          txJson?.data?.[txSym]?.qfqday ?? txJson?.data?.[txSym]?.day ?? [];
        const pts: Price3yPoint[] = [];
        for (const r of rows) {
          if (!Array.isArray(r) || r.length < 3) continue;
          const date = String(r[0] || '').slice(0, 10);
          const close = Number(r[2]) || 0;
          if (!date || close <= 0) continue;
          pts.push({ date, close, turnoverYi: 0 });
        }
        if (pts.length > 0) return pts;
      }
    } catch {
      // Fall through to Eastmoney fallback
    }
  }

  const secid = tsCodeToEmSecid(tsCode);
  if (!secid) return [];
  const emJson = await httpGetJsonWithRetry<{ data?: { klines?: string[] } }>(
    `http://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&fields1=f1,f2&fields2=f51,f53,f57&klt=101&fqt=1&end=20500101&lmt=750`,
    1
  ).catch(() => null);
  return (emJson?.data?.klines ?? [])
    .map((row) => {
      const p = row.split(',');
      return {
        date: p[0] || '',
        close: Number(p[1]) || 0,
        turnoverYi: Number(((Number(p[2]) || 0) / 1e8).toFixed(2)),
      };
    })
    .filter((x) => Boolean(x.date) && x.close > 0);
}

async function handleGET(req: NextRequest) {
  const tsCode = (req.nextUrl.searchParams.get('tsCode') || '').trim().toUpperCase();
  if (!/^\d{6}\.(SH|SZ|BJ)$/.test(tsCode)) {
    return NextResponse.json({ error: '无效股票代码' }, { status: 400 });
  }
  const code6 = tsCode.slice(0, 6);

  try {
    const lhbFilter = encodeURIComponent(`(SECURITY_CODE="${code6}")`);
    const holderFilter = encodeURIComponent(`(SECUCODE="${tsCode}")`);
    const lhbAppearUrl = `http://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_DAILYBILLBOARD_DETAILSNEW&columns=TRADE_DATE,CLOSE_PRICE,CHANGE_RATE,BILLBOARD_NET_AMT,BILLBOARD_BUY_AMT,BILLBOARD_SELL_AMT,EXPLANATION&filter=${lhbFilter}&sortColumns=TRADE_DATE&sortTypes=-1&pageSize=60`;
    const lhbBuyUrl = `http://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_BILLBOARD_DAILYDETAILSBUY&columns=TRADE_DATE,OPERATEDEPT_NAME,BUY,SELL,NET&filter=${lhbFilter}&sortColumns=TRADE_DATE,BUY&sortTypes=-1,-1&pageSize=120`;
    const lhbSellUrl = `http://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_BILLBOARD_DAILYDETAILSSELL&columns=TRADE_DATE,OPERATEDEPT_NAME,BUY,SELL,NET&filter=${lhbFilter}&sortColumns=TRADE_DATE,SELL&sortTypes=-1,-1&pageSize=120`;
    const holderUrl = `http://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_F10_EH_FREEHOLDERS&columns=END_DATE,HOLDER_NAME,HOLD_NUM,FREE_HOLDNUM_RATIO,HOLDER_MARKET_CAP,HOLD_NUM_CHANGE,HOLDER_STATE&filter=${holderFilter}&sortColumns=END_DATE&sortTypes=-1&pageNumber=1&pageSize=400`;
    const blockUrl = `http://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_DATA_BLOCKTRADE&columns=TRADE_DATE,DEAL_PRICE,PREMIUM_RATIO,DEAL_AMT,BUYER_NAME,SELLER_NAME&filter=${holderFilter}&sortColumns=TRADE_DATE&sortTypes=-1&pageSize=20`;

    const [
      quotesMap,
      rawFlow,
      lhbAppearJson,
      lhbBuyJson,
      lhbSellJson,
      holderJson,
      blockJson,
      rawKline3y,
    ] = await Promise.all([
      fetchBatchStockQuotes([tsCode]),
      fetchStockDailyMainFlow(tsCode, 120),
      httpGetJsonWithRetry<{
        result?: {
          data?: {
            TRADE_DATE?: string;
            CLOSE_PRICE?: number;
            CHANGE_RATE?: number;
            BILLBOARD_NET_AMT?: number;
            BILLBOARD_BUY_AMT?: number;
            BILLBOARD_SELL_AMT?: number;
            EXPLANATION?: string;
          }[];
        };
      }>(lhbAppearUrl, 1).catch(() => null),
      httpGetJsonWithRetry<{
        result?: {
          data?: {
            TRADE_DATE?: string;
            OPERATEDEPT_NAME?: string;
            BUY?: number;
            SELL?: number;
            NET?: number;
          }[];
        };
      }>(lhbBuyUrl, 1).catch(() => null),
      httpGetJsonWithRetry<{
        result?: {
          data?: {
            TRADE_DATE?: string;
            OPERATEDEPT_NAME?: string;
            BUY?: number;
            SELL?: number;
            NET?: number;
          }[];
        };
      }>(lhbSellUrl, 1).catch(() => null),
      httpGetJsonWithRetry<{
        result?: {
          data?: {
            END_DATE?: string;
            HOLDER_NAME?: string;
            HOLD_NUM?: number;
            FREE_HOLDNUM_RATIO?: number;
            HOLDER_MARKET_CAP?: number;
            HOLDER_STATE?: string | null;
            HOLD_STATE?: string | null;
          }[];
        };
      }>(holderUrl, 1).catch(() => null),
      httpGetJsonWithRetry<{
        result?: {
          data?: {
            TRADE_DATE?: string;
            DEAL_PRICE?: number;
            PREMIUM_RATIO?: number;
            DEAL_AMT?: number;
            BUYER_NAME?: string;
            SELLER_NAME?: string;
          }[];
        };
      }>(blockUrl, 1).catch(() => null),
      fetchStock3yKlines(tsCode),
    ]);

    const quote = quotesMap.get(tsCode) ?? null;

    // 1. 120-Day Main Force Trajectory & Cost Estimation
    let cumMain = 0;
    let cumSuper = 0;
    const flow120d: Flow120dPoint[] = rawFlow.map((pt) => {
      cumMain += pt.mainNetYi;
      cumSuper += pt.superLargeNetYi;
      return {
        ...pt,
        cumMainYi: Number(cumMain.toFixed(2)),
        cumSuperYi: Number(cumSuper.toFixed(2)),
      };
    });

    let inflowDays = 0;
    let outflowDays = 0;
    let maxInStreak = 0;
    let maxOutStreak = 0;
    let curIn = 0;
    let curOut = 0;
    let wPriceSum120 = 0;
    let wSum120 = 0;

    for (const pt of flow120d) {
      if (pt.mainNetYi > 0) {
        inflowDays += 1;
        curIn += 1;
        curOut = 0;
        if (curIn > maxInStreak) maxInStreak = curIn;
        if (pt.close > 0) {
          wPriceSum120 += pt.close * pt.mainNetYi;
          wSum120 += pt.mainNetYi;
        }
      } else if (pt.mainNetYi < 0) {
        outflowDays += 1;
        curOut += 1;
        curIn = 0;
        if (curOut > maxOutStreak) maxOutStreak = curOut;
      }
    }

    let currentStreakDays = 0;
    for (let i = flow120d.length - 1; i >= 0; i--) {
      const v = flow120d[i].mainNetYi;
      if (i === flow120d.length - 1) {
        if (v > 0) currentStreakDays = 1;
        else if (v < 0) currentStreakDays = -1;
        else break;
      } else if (currentStreakDays > 0 && v > 0) {
        currentStreakDays += 1;
      } else if (currentStreakDays < 0 && v < 0) {
        currentStreakDays -= 1;
      } else {
        break;
      }
    }

    const flow20d = flow120d.slice(-20);
    let wPrice20 = 0;
    let wSum20 = 0;
    for (const pt of flow20d) {
      if (pt.mainNetYi > 0 && pt.close > 0) {
        wPrice20 += pt.close * pt.mainNetYi;
        wSum20 += pt.mainNetYi;
      }
    }

    const latestPrice =
      quote && quote.price > 0
        ? quote.price
        : flow120d[flow120d.length - 1]?.close ?? 0;

    const estCost120d =
      wSum120 > 0
        ? Number((wPriceSum120 / wSum120).toFixed(2))
        : flow120d.length > 0
          ? Number(
              (
                flow120d.reduce((s, p) => s + p.close, 0) / flow120d.length
              ).toFixed(2)
            )
          : null;
    const estCost20d =
      wSum20 > 0
        ? Number((wPrice20 / wSum20).toFixed(2))
        : flow20d.length > 0
          ? Number(
              (
                flow20d.reduce((s, p) => s + p.close, 0) / flow20d.length
              ).toFixed(2)
            )
          : null;

    const costDev120Pct =
      estCost120d && estCost120d > 0 && latestPrice > 0
        ? Number((((latestPrice - estCost120d) / estCost120d) * 100).toFixed(1))
        : null;
    const costDev20Pct =
      estCost20d && estCost20d > 0 && latestPrice > 0
        ? Number((((latestPrice - estCost20d) / estCost20d) * 100).toFixed(1))
        : null;

    const net120dMainYi = Number(
      flow120d.reduce((s, p) => s + p.mainNetYi, 0).toFixed(2)
    );
    const net120dSuperYi = Number(
      flow120d.reduce((s, p) => s + p.superLargeNetYi, 0).toFixed(2)
    );
    const net20dMainYi = Number(
      flow20d.reduce((s, p) => s + p.mainNetYi, 0).toFixed(2)
    );
    const net5dMainYi = Number(
      flow120d
        .slice(-5)
        .reduce((s, p) => s + p.mainNetYi, 0)
        .toFixed(2)
    );

    // 2. LHB Appearances & Seat Lifecycle Traces
    const lhbAppearances: LhbAppearanceItem[] = (lhbAppearJson?.result?.data ?? [])
      .map((r) => ({
        tradeDate: String(r.TRADE_DATE || '').slice(0, 10),
        close: Number(r.CLOSE_PRICE) || 0,
        changePct: Number(r.CHANGE_RATE) || 0,
        netWan: Number(((Number(r.BILLBOARD_NET_AMT) || 0) / 1e4).toFixed(0)),
        buyWan: Number(((Number(r.BILLBOARD_BUY_AMT) || 0) / 1e4).toFixed(0)),
        sellWan: Number(((Number(r.BILLBOARD_SELL_AMT) || 0) / 1e4).toFixed(0)),
        reason: String(r.EXPLANATION || '').trim(),
      }))
      .filter((x) => Boolean(x.tradeDate));

    const seatEventMap = new Map<
      string,
      Map<string, { buyWan: number; sellWan: number; netWan: number }>
    >();
    const absorbSeats = (
      rows: {
        TRADE_DATE?: string;
        OPERATEDEPT_NAME?: string;
        BUY?: number;
        SELL?: number;
        NET?: number;
      }[]
    ) => {
      for (const r of rows) {
        const dept = String(r.OPERATEDEPT_NAME || '').trim();
        const td = String(r.TRADE_DATE || '').slice(0, 10);
        if (!dept || !td) continue;
        const buyWan = (Number(r.BUY) || 0) / 1e4;
        const sellWan = (Number(r.SELL) || 0) / 1e4;
        const netWan = (Number(r.NET) || 0) / 1e4;
        const dateMap = seatEventMap.get(dept) ?? new Map();
        const prev = dateMap.get(td);
        // Deduplicate same dept appearing in both top buy and top sell tables on same day
        if (!prev || Math.abs(netWan) >= Math.abs(prev.netWan)) {
          dateMap.set(td, {
            buyWan: Number(buyWan.toFixed(0)),
            sellWan: Number(sellWan.toFixed(0)),
            netWan: Number(netWan.toFixed(0)),
          });
        }
        seatEventMap.set(dept, dateMap);
      }
    };
    absorbSeats(lhbBuyJson?.result?.data ?? []);
    absorbSeats(lhbSellJson?.result?.data ?? []);

    const categoryTotals: Record<SeatCategory, number> = {
      机构专用: 0,
      北向资金: 0,
      拉萨散户营: 0,
      '游资/营业部': 0,
    };

    const seatTraces: SeatTraceItem[] = [];
    for (const [deptName, dateMap] of seatEventMap.entries()) {
      const events = Array.from(dateMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([tradeDate, vals]) => ({ tradeDate, ...vals }));
      const totalBuyWan = events.reduce((s, e) => s + e.buyWan, 0);
      const totalSellWan = events.reduce((s, e) => s + e.sellWan, 0);
      const netRetentionWan = events.reduce((s, e) => s + e.netWan, 0);
      const cat = classifySeat(deptName);
      categoryTotals[cat] += netRetentionWan;
      const firstDate = events[0].tradeDate;
      const lastDate = events[events.length - 1].tradeDate;
      const netRound = Math.round(netRetentionWan);
      const buyRound = Math.round(totalBuyWan);
      const sellRound = Math.round(totalSellWan);
      let statusTag = '多空换手';
      if (netRound < -100) statusTag = '已净卖出兑现';
      else if (events.length === 1 && netRound > 0) statusTag = '单日新进锁仓';
      else if (buyRound > 0 && netRound / buyRound >= 0.7) statusTag = '多日加码锁筹';
      else if (buyRound > 0 && sellRound > buyRound * 0.6 && netRound > 0)
        statusTag = '高抛低吸留底仓';
      else if (netRound > 0) statusTag = '净留存未走';
      seatTraces.push({
        deptName,
        category: cat,
        firstDate,
        lastDate,
        spanDays: calcSpanDays(firstDate, lastDate),
        appearances: events.length,
        totalBuyWan: buyRound,
        totalSellWan: sellRound,
        netRetentionWan: netRound,
        statusTag,
        events,
      });
    }
    seatTraces.sort(
      (a, b) => Math.abs(b.netRetentionWan) - Math.abs(a.netRetentionWan)
    );

    // 3. National Team Multi-Quarter Holdings Trace (up to ~30 quarters / 7.5 years)
    const quarterMap = new Map<string, NationalQuarterTracePoint>();
    for (const r of holderJson?.result?.data ?? []) {
      const holderName = String(r.HOLDER_NAME || '').trim();
      const inst = matchNationalTeamInstitution(holderName);
      const period = String(r.END_DATE || '').slice(0, 10);
      if (!inst || !period) continue;
      const holdWan = (Number(r.HOLD_NUM) || 0) / 1e4;
      const mvYi = (Number(r.HOLDER_MARKET_CAP) || 0) / 1e8;
      const ratio = Number(r.FREE_HOLDNUM_RATIO) || 0;
      const entry = quarterMap.get(period) ?? {
        period,
        totalHoldWan: 0,
        totalMvYi: 0,
        totalFloatRatio: 0,
        deltaWan: 0,
        holders: [],
      };
      entry.totalHoldWan += holdWan;
      entry.totalMvYi += mvYi;
      entry.totalFloatRatio += ratio;
      entry.holders.push({
        holderName,
        institution: inst,
        holdWan: Number(holdWan.toFixed(1)),
        mvYi: Number(mvYi.toFixed(2)),
        state: String(r.HOLDER_STATE || r.HOLD_STATE || '').trim() || '不变',
      });
      quarterMap.set(period, entry);
    }

    const nationalQuarters = Array.from(quarterMap.values())
      .sort((a, b) => a.period.localeCompare(b.period))
      .map((q, idx, arr) => {
        const prevHold = idx > 0 ? arr[idx - 1].totalHoldWan : 0;
        const deltaWan = idx === 0 ? q.totalHoldWan : q.totalHoldWan - prevHold;
        return {
          ...q,
          totalHoldWan: Number(q.totalHoldWan.toFixed(1)),
          totalMvYi: Number(q.totalMvYi.toFixed(2)),
          totalFloatRatio: Number(q.totalFloatRatio.toFixed(2)),
          deltaWan: Number(deltaWan.toFixed(1)),
        };
      });

    const latestNat = nationalQuarters[nationalQuarters.length - 1] ?? null;
    const firstNat = nationalQuarters[0] ?? null;

    // 4. Block Trades (大宗交易大额筹码转手)
    const blockTrades: BlockTradeTraceItem[] = (blockJson?.result?.data ?? [])
      .map((r) => ({
        tradeDate: String(r.TRADE_DATE || '').slice(0, 10),
        dealPrice: Number(r.DEAL_PRICE) || 0,
        premiumPct: Number(((Number(r.PREMIUM_RATIO) || 0) * 100).toFixed(2)),
        dealAmtWan: Number(((Number(r.DEAL_AMT) || 0) / 1e4).toFixed(0)),
        buyerName: String(r.BUYER_NAME || '--').trim(),
        sellerName: String(r.SELLER_NAME || '--').trim(),
      }))
      .filter((x) => Boolean(x.tradeDate) && x.dealAmtWan > 0);

    // 5. 3-Year Price Context (Tencent 750 qfqday bars -> sampled ~180 points for crisp SVG + 1Y/3Y high-low quantiles)
    const kline1y = rawKline3y.slice(-245);
    const high3y =
      rawKline3y.length > 0
        ? Number(Math.max(...rawKline3y.map((p) => p.close)).toFixed(2))
        : null;
    const low3y =
      rawKline3y.length > 0
        ? Number(Math.min(...rawKline3y.map((p) => p.close)).toFixed(2))
        : null;
    const high1y =
      kline1y.length > 0
        ? Number(Math.max(...kline1y.map((p) => p.close)).toFixed(2))
        : null;
    const low1y =
      kline1y.length > 0
        ? Number(Math.min(...kline1y.map((p) => p.close)).toFixed(2))
        : null;
    const pricePos3yPct =
      high3y !== null && low3y !== null && high3y > low3y && latestPrice > 0
        ? Math.min(
            100,
            Math.max(
              0,
              Math.round(((latestPrice - low3y) / (high3y - low3y)) * 100)
            )
          )
        : null;
    const pricePos1yPct =
      high1y !== null && low1y !== null && high1y > low1y && latestPrice > 0
        ? Math.min(
            100,
            Math.max(
              0,
              Math.round(((latestPrice - low1y) / (high1y - low1y)) * 100)
            )
          )
        : null;

    // Sample up to 180 points for lightweight 3Y price backdrop chart while preserving exact start & end
    const stride3y = Math.max(1, Math.floor(rawKline3y.length / 180));
    const priceHistory3y = rawKline3y.filter(
      (_, idx) => idx % stride3y === 0 || idx === rawKline3y.length - 1
    );

    // 6. Crystal-Clear "一目了然" Trace Accounting & Narrative Verdict
    const grossBuy120Yi = Number(
      flow120d
        .filter((p) => p.mainNetYi > 0)
        .reduce((s, p) => s + p.mainNetYi, 0)
        .toFixed(2)
    );
    const grossSell120Yi = Number(
      flow120d
        .filter((p) => p.mainNetYi < 0)
        .reduce((s, p) => s + Math.abs(p.mainNetYi), 0)
        .toFixed(2)
    );
    const retentionPct =
      grossBuy120Yi > 0
        ? Math.round(
            ((grossBuy120Yi - grossSell120Yi) / grossBuy120Yi) * 100
          )
        : 0;

    // Locate major cumulative trough -> latest accumulation wave
    let minCumIdx = 0;
    let minCumVal = Infinity;
    flow120d.forEach((pt, idx) => {
      if (pt.cumMainYi < minCumVal) {
        minCumVal = pt.cumMainYi;
        minCumIdx = idx;
      }
    });
    const waveSlice = flow120d.slice(minCumIdx);
    const majorWaveStartDate = waveSlice[0]?.date ?? flow120d[0]?.date ?? null;
    const majorWaveDays = waveSlice.length;
    const majorWaveNetYi = Number(
      waveSlice.reduce((s, p) => s + p.mainNetYi, 0).toFixed(2)
    );

    let phaseTag = '多空均衡换手';
    if (net120dMainYi > 0 && net20dMainYi > 0 && net5dMainYi >= 0) {
      phaseTag =
        (costDev120Pct ?? 0) >= 22 ? '主升持仓锁筹' : '阶梯吸筹建仓';
    } else if (net120dMainYi > 0 && net20dMainYi < 0) {
      phaseTag =
        (costDev120Pct ?? 0) >= 15 ? '拉升兑现派发' : '洗盘回踩成本区';
    } else if (net120dMainYi <= 0 && net20dMainYi > 0) {
      phaseTag = '底部回补建仓';
    } else if (net120dMainYi < 0 && net20dMainYi < 0) {
      phaseTag = '主力持续撤离';
    }

    const natTag = latestNat
      ? `国家队已连持 ${nationalQuarters.length} 季（约${nationalQuarters.length * 90}天，最新持仓 ${latestNat.totalMvYi.toFixed(1)} 亿）`
      : '未入国家队季报前十大流通';
    const retentionNote =
      retentionPct >= 20
        ? `主力累计留存率 +${retentionPct}%（买多卖少未撤）`
        : retentionPct > 0
          ? `主力净留存 +${retentionPct}%（边拉边换手）`
          : `阶段卖出反超买入 ${Math.abs(retentionPct)}%（筹码偏派发）`;

    const headline =
      `近120日主力共买 ${grossBuy120Yi.toFixed(1)}亿、共卖 ${grossSell120Yi.toFixed(1)}亿，${retentionNote}；自 ${majorWaveStartDate ?? '--'} 低点波段净流入 ${majorWaveNetYi >= 0 ? '+' : ''}${majorWaveNetYi.toFixed(1)}亿（历时 ${majorWaveDays} 个交易日）。${natTag}。`;

    const traceVerdict: TraceVerdict = {
      phaseTag,
      headline,
      grossBuy120Yi,
      grossSell120Yi,
      retentionPct,
      majorWaveStartDate,
      majorWaveDays,
      majorWaveNetYi,
      high3y,
      low3y,
      pricePos3yPct,
      high1y,
      low1y,
      pricePos1yPct,
    };

    return NextResponse.json({
      tsCode,
      name: quote?.name ?? tsCode,
      price: latestPrice,
      changePct: quote?.changePct ?? 0,
      flow120d,
      flowStats: {
        daysCount: flow120d.length,
        startDate: flow120d[0]?.date ?? null,
        endDate: flow120d[flow120d.length - 1]?.date ?? null,
        net5dMainYi,
        net20dMainYi,
        net120dMainYi,
        net120dSuperYi,
        inflowDays,
        outflowDays,
        currentStreakDays,
        maxInStreak,
        maxOutStreak,
        estCost20d,
        estCost120d,
        costDev20Pct,
        costDev120Pct,
      },
      traceVerdict,
      priceHistory3y,
      blockTrades,
      lhbSummary: {
        appearancesCount: lhbAppearances.length,
        appearances: lhbAppearances,
        categoryTotals: {
          instWan: Math.round(categoryTotals['机构专用']),
          northWan: Math.round(categoryTotals['北向资金']),
          lasaWan: Math.round(categoryTotals['拉萨散户营']),
          hotMoneyWan: Math.round(categoryTotals['游资/营业部']),
        },
        seatTraces: seatTraces.slice(0, 24),
      },
      nationalSummary: {
        quartersHeld: nationalQuarters.length,
        approxDaysHeld: nationalQuarters.length * 90,
        firstEntryPeriod: firstNat?.period ?? null,
        latestPeriod: latestNat?.period ?? null,
        latestHoldWan: latestNat?.totalHoldWan ?? 0,
        latestMvYi: latestNat?.totalMvYi ?? 0,
        quarters: nationalQuarters,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '个股资金溯源失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
