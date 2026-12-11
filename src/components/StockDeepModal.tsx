'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  ExternalLink,
  Flame,
  History,
  Layers,
  Radar,
  Scale,
  Search,
  ShieldAlert,
  Star,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import type {
  LhbSeatDetail,
  StockCapitalDistribution,
  StockChipProfile60d,
  StockNoticeItem,
  StockOrderBook5,
  StockStructure60d,
} from '@/app/api/holdings/history/route';
import type {
  BlockTradeTraceItem,
  Flow120dPoint,
  NationalQuarterTracePoint,
  Price3yPoint,
  SeatCategory,
  SeatTraceItem,
} from '@/app/api/trace/stock/route';
import { FlowNum } from '@/components/FlowValue';
import { timeToTradingProgress } from '@/lib/ashare-time';
import { INSTITUTION_COLORS } from '@/lib/constants';
import { formatArrowPct } from '@/lib/market-utils';
import {
  getSvgIndexFromClientX,
  getSvgNearestIndexByProgress,
} from '@/lib/popover-position';
import {
  evaluateStockHealthScore,
  evaluateStockTrendProjection,
  type GlobalMacroLevel,
  type MacroCyclePhase,
  type TrapBottomStatus,
} from '@/lib/quant-advisor';
import type { CautionLevel } from '@/lib/caution-signal';
import type {
  StockDailyMainFlowPoint,
  StockIntradayVwapPoint,
  StockRealtimeQuote,
} from '@/lib/stock-flow';
import type { StockValuationResult } from '@/lib/stock-valuation';
import { HoldingRecord, InstitutionCategory } from '@/lib/types';

interface TimelinePoint {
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

interface DeepHistoryPayload {
  timeline: TimelinePoint[];
  realtimeQuote: StockRealtimeQuote | null;
  mainFlow20d: StockDailyMainFlowPoint[];
  intradayMinutes?: StockIntradayVwapPoint[];
  lhbSeats?: LhbSeatDetail[];
  notices?: StockNoticeItem[];
  orderBook?: StockOrderBook5 | null;
  capitalDistribution?: StockCapitalDistribution | null;
  levels20d?: {
    avg20Close: number;
    high20: number;
    low20: number;
  } | null;
  structure60d?: StockStructure60d | null;
  chipProfile60d?: StockChipProfile60d | null;
  valuation?: StockValuationResult | null;
  net5dMainYi: number;
  net5dSuperYi: number;
  net20dMainYi: number;
}

interface StockTracePayload {
  flow120d: Flow120dPoint[];
  flowStats: {
    net120dMainYi: number;
    net120dSuperYi: number;
    inflowDays: number;
    outflowDays: number;
    currentStreakDays: number;
    estCost20d: number | null;
    estCost120d: number | null;
    costDev120Pct: number | null;
  };
  priceHistory3y?: Price3yPoint[];
  blockTrades?: BlockTradeTraceItem[];
  lhbSummary: {
    appearancesCount: number;
    categoryTotals: {
      instWan: number;
      northWan: number;
      lasaWan: number;
      hotMoneyWan: number;
    };
    seatTraces: SeatTraceItem[];
  };
  nationalSummary: {
    quarters: NationalQuarterTracePoint[];
  };
}

const SEAT_BADGE: Record<SeatCategory, string> = {
  机构专用: 'border-rose-400/50 bg-rose-500/20 text-rose-100',
  北向资金: 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100',
  拉萨散户营: 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100',
  '游资/营业部': 'border-amber-400/50 bg-amber-500/20 text-amber-100',
};

const DEEP_STOCK_TTL_MS = 60_000;
const STOCK_TRACE_TTL_MS = 5 * 60_000;
const deepStockCache = new Map<string, { data: DeepHistoryPayload; expiresAt: number }>();
const stockTraceCache = new Map<string, { data: StockTracePayload; expiresAt: number }>();

export function clearStockDeepCaches(): void {
  deepStockCache.clear();
  stockTraceCache.clear();
}

interface StockDeepModalProps {
  tsCode: string | null;
  allRecords: HoldingRecord[];
  cacheResetSeq?: number;
  onJumpHoldings?: (q: string) => void;
  onTradeStock?: (tsCode: string) => void;
  isWatched?: boolean;
  onToggleWatch?: (tsCode: string) => void;
  marketContext?: {
    trapStatus?: TrapBottomStatus;
    cautionLevel?: CautionLevel;
    globalLevel?: GlobalMacroLevel;
    cyclePhase?: MacroCyclePhase;
    hs300ChangePct?: number | null;
  };
  onClose: () => void;
}

export default function StockDeepModal(props: StockDeepModalProps) {
  if (!props.tsCode) return null;
  return (
    <StockDeepModalInner
      key={`${props.tsCode}:${props.cacheResetSeq ?? 0}`}
      {...props}
      tsCode={props.tsCode}
    />
  );
}

function StockDeepModalInner({
  tsCode,
  allRecords,
  onJumpHoldings,
  onTradeStock,
  isWatched,
  onToggleWatch,
  marketContext,
  onClose,
}: Omit<StockDeepModalProps, 'tsCode'> & { tsCode: string }) {
  const [detail, setDetail] = useState<DeepHistoryPayload | null>(null);
  const [stockTrace, setStockTrace] = useState<StockTracePayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [chartTab, setChartTab] = useState<
    'flow20d' | 'intraday' | 'flow60d' | 'flow120d' | 'price3y'
  >('flow20d');
  const [flowMetric, setFlowMetric] = useState<'main' | 'super'>('main');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverIntradayIdx, setHoverIntradayIdx] = useState<number | null>(null);
  const [hoverTraceIdx, setHoverTraceIdx] = useState<number | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const now = Date.now();
    const cachedDetailEntry = deepStockCache.get(tsCode);
    const cachedTraceEntry = stockTraceCache.get(tsCode);
    const cachedDetail =
      cachedDetailEntry && now < cachedDetailEntry.expiresAt
        ? cachedDetailEntry.data
        : null;
    const cachedTrace =
      cachedTraceEntry && now < cachedTraceEntry.expiresAt
        ? cachedTraceEntry.data
        : null;

    if (cachedDetail && cachedTrace) {
      const id = requestAnimationFrame(() => {
        setDetail(cachedDetail);
        setStockTrace(cachedTrace);
        setLoading(false);
      });
      return () => cancelAnimationFrame(id);
    }

    let cancelled = false;
    const loadAll = async () => {
      if (!cachedDetail && !cachedTrace) {
        setLoading(true);
      } else {
        if (cachedDetail) setDetail(cachedDetail);
        if (cachedTrace) setStockTrace(cachedTrace);
      }
      try {
        const [nextDetail, nextTrace] = await Promise.all([
          cachedDetail
            ? Promise.resolve(cachedDetail)
            : fetch(`/api/holdings/history?tsCode=${encodeURIComponent(tsCode)}`, {
                signal: AbortSignal.timeout(8_000),
                cache: 'no-store',
              })
                .then(async (res) => {
                  if (!res.ok) return null;
                  const data = await res.json();
                  const payload: DeepHistoryPayload = {
                    timeline: data.timeline ?? [],
                    realtimeQuote: data.realtimeQuote ?? null,
                    mainFlow20d: data.mainFlow20d ?? data.mainFlow10d ?? [],
                    intradayMinutes: data.intradayMinutes ?? [],
                    lhbSeats: data.lhbSeats ?? [],
                    notices: data.notices ?? [],
                    orderBook: data.orderBook ?? null,
                    capitalDistribution: data.capitalDistribution ?? null,
                    levels20d: data.levels20d ?? null,
                    structure60d: data.structure60d ?? null,
                    chipProfile60d: data.chipProfile60d ?? null,
                    valuation: data.valuation ?? null,
                    net5dMainYi: Number(data.net5dMainYi) || 0,
                    net5dSuperYi: Number(data.net5dSuperYi) || 0,
                    net20dMainYi: Number(data.net20dMainYi) || 0,
                  };
                  deepStockCache.set(tsCode, {
                    data: payload,
                    expiresAt: Date.now() + DEEP_STOCK_TTL_MS,
                  });
                  return payload;
                })
                .catch(() => null),
          cachedTrace
            ? Promise.resolve(cachedTrace)
            : fetch(`/api/trace/stock?tsCode=${encodeURIComponent(tsCode)}`, {
                signal: AbortSignal.timeout(8_000),
                cache: 'no-store',
              })
                .then(async (res) => {
                  if (!res.ok) return null;
                  const tData = (await res.json()) as StockTracePayload;
                  stockTraceCache.set(tsCode, {
                    data: tData,
                    expiresAt: Date.now() + STOCK_TRACE_TTL_MS,
                  });
                  return tData;
                })
                .catch(() => null),
        ]);

        if (!cancelled) {
          if (nextDetail) setDetail(nextDetail);
          if (nextTrace) setStockTrace(nextTrace);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadAll();
    return () => {
      cancelled = true;
    };
  }, [tsCode]);

  const stockRecords = useMemo(
    () => allRecords.filter((r) => r.tsCode === tsCode),
    [allRecords, tsCode]
  );

  const traceLoading = loading && !stockTrace;
  const quote = detail?.realtimeQuote ?? null;
  const flow20d = detail?.mainFlow20d ?? [];
  const timeline = detail?.timeline ?? [];

  const head = stockRecords[0];
  const displayName = head?.name ?? quote?.name ?? tsCode;
  const displayIndustry = head?.industry ?? 'A股全市场标的';

  const totalMvYi = stockRecords.reduce((s, r) => s + r.marketValueYi, 0);
  const totalFloatRatio = stockRecords.reduce(
    (s, r) => s + r.holdFloatRatio,
    0
  );

  // 20D SVG chart geometry (upper price line + lower main/super flow bars)
  const W = 720;
  const H = 220;
  const padL = 48;
  const padR = 48;
  const pTop = 14;
  const pH = 92;
  const bTop = 122;
  const bH = 68;
  const plotW = W - padL - padR;

  const closes = flow20d.map((f) => f.close).filter((c) => c > 0);
  const minClose = closes.length ? Math.min(...closes) * 0.985 : 0;
  const maxClose = closes.length ? Math.max(...closes) * 1.015 : 10;
  const closeSpan = maxClose - minClose || 1;
  const yClose = (c: number) =>
    pTop + pH - Math.max(0, Math.min(1, (c - minClose) / closeSpan)) * pH;

  const metricVals = flow20d.map((f) =>
    flowMetric === 'main' ? f.mainNetYi : f.superLargeNetYi
  );
  const maxAbsFlow = Math.max(...metricVals.map((v) => Math.abs(v)), 0.1);
  const bMidY = bTop + bH / 2;

  const xAt = (i: number) =>
    padL + ((i + 0.5) / Math.max(1, flow20d.length)) * plotW;

  const pricePath = flow20d
    .map((f, i) =>
      f.close > 0
        ? `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yClose(f.close).toFixed(1)}`
        : ''
    )
    .filter(Boolean)
    .join(' ');

  const activeIdx =
    hoverIdx !== null
      ? Math.min(Math.max(0, hoverIdx), Math.max(0, flow20d.length - 1))
      : Math.max(0, flow20d.length - 1);
  const activePt = flow20d[activeIdx] ?? null;
  const maxHistHold = Math.max(...timeline.map((t) => t.totalHoldWan), 1);

  // Real 5D / 20D position & cost-deviation metrics to prevent high-chase losses
  const latestPrice = quote?.price && quote.price > 0 ? quote.price : closes[closes.length - 1] ?? 0;
  const base20Close = closes[0] ?? 0;
  const base5Close = closes.length >= 6 ? closes[closes.length - 6] : closes[0] ?? 0;
  const ret20dPct =
    base20Close > 0 && latestPrice > 0
      ? ((latestPrice - base20Close) / base20Close) * 100
      : null;
  const ret5dPct =
    base5Close > 0 && latestPrice > 0
      ? ((latestPrice - base5Close) / base5Close) * 100
      : null;
  const avg20dClose =
    closes.length > 0 ? closes.reduce((s, c) => s + c, 0) / closes.length : 0;
  const costDevPct =
    avg20dClose > 0 && latestPrice > 0
      ? ((latestPrice - avg20dClose) / avg20dClose) * 100
      : null;

  let posBadge: { text: string; toneClass: string } | null = null;
  if (ret20dPct !== null) {
    if (ret20dPct >= 25 || (costDevPct !== null && costDevPct >= 14)) {
      posBadge = {
        text: '高位追涨预警 · 20日已大涨',
        toneClass: 'border-amber-500/45 bg-amber-500/15 text-amber-300',
      };
    } else if (ret20dPct <= 10 && (detail?.net5dMainYi ?? 0) > 0) {
      posBadge = {
        text: '低位承接吸筹 · 资金先于涨幅',
        toneClass: 'border-rose-500/45 bg-rose-500/15 text-rose-300',
      };
    } else {
      posBadge = {
        text: '区间震荡位置',
        toneClass: 'border-slate-700 bg-slate-800/80 text-slate-300',
      };
    }
  }

  const stockHealth = detail
    ? evaluateStockHealthScore({
        valuation: detail.valuation,
        chipProfile60d: detail.chipProfile60d,
        structure60d: detail.structure60d,
        capitalDistribution: detail.capitalDistribution,
        net5dMainYi: detail.net5dMainYi,
        net5dSuperYi: detail.net5dSuperYi,
        net20dMainYi: detail.net20dMainYi,
        ret20dPct,
        stockRecords,
        marketContext,
      })
    : null;

  interface TacticEvidence {
    title: string;
    detail: string;
    signal: 'bull' | 'bear' | 'warn' | 'neutral';
  }
  interface MainForceTacticDiag {
    pattern:
      | '拉高出货'
      | '反弹出货'
      | '主跌派发'
      | '低位吸筹'
      | '缩量洗盘'
      | '主升抢筹'
      | '中性震荡';
    headline: string;
    toneClass: string;
    actionAdvice: string;
    evidences: TacticEvidence[];
  }

  let tacticDiag: MainForceTacticDiag | null = null;
  let divergenceDiag: { label: string; toneClass: string } | null = null;

  if (ret20dPct !== null && detail) {
    const s60 = detail.structure60d;
    const pos60 =
      s60?.pos60dPct ??
      (detail.levels20d && detail.levels20d.high20 > detail.levels20d.low20
        ? ((latestPrice - detail.levels20d.low20) /
            (detail.levels20d.high20 - detail.levels20d.low20)) *
          100
        : 50);
    const dd60 = s60?.drawdownFromHigh60Pct ?? 0;
    const todayPct = quote?.changePct ?? 0;
    const todayMainNetWan = detail.capitalDistribution?.mainNetWan ?? 0;
    const smallNetWan =
      detail.capitalDistribution?.tiers.find((t) => t.key === 'small')?.netWan ??
      0;
    const superNetWan =
      detail.capitalDistribution?.tiers.find((t) => t.key === 'super')?.netWan ??
      0;
    const lastMin = detail.intradayMinutes?.[detail.intradayMinutes.length - 1];
    const belowVwap =
      lastMin && lastMin.vwap > 0 ? lastMin.price < lastMin.vwap * 0.998 : false;
    const upperShadowPct =
      quote && quote.high > 0 && latestPrice > 0 && quote.prevClose > 0
        ? ((quote.high - latestPrice) / quote.prevClose) * 100
        : 0;

    const isHighPosition =
      ret20dPct >= 25 || (costDevPct !== null && costDevPct >= 14);
    const isHighArea =
      pos60 >= 62 ||
      ret20dPct >= 15 ||
      (costDevPct !== null && costDevPct >= 10);
    const isReboundZone = dd60 <= -9 || pos60 <= 52;
    const isPriceLifting =
      (ret5dPct ?? 0) > 1.0 || todayPct > 0.8 || upperShadowPct >= 2.2;
    const hasTodaySell =
      todayMainNetWan < -500 || (todayMainNetWan < 0 && smallNetWan > 0);
    const isDistributing =
      detail.net5dMainYi < 0 ||
      (hasTodaySell && detail.net5dMainYi <= 0.08) ||
      (smallNetWan > 500 && todayMainNetWan < -500);
    const isLowUnexploded =
      ret20dPct <= 10 &&
      (costDevPct === null || costDevPct < 10) &&
      (ret5dPct === null || ret5dPct < 10);

    const fmtWanSign = (w: number) =>
      `${w >= 0 ? '↑' : '↓'}${Math.abs(w) >= 10000 ? `${(Math.abs(w) / 10000).toFixed(2)}亿` : `${Math.round(Math.abs(w))}万`}`;

    const evidences: TacticEvidence[] = [
      {
        title: '60日位置与回撤',
        detail: s60
          ? `处60日区间 ${pos60.toFixed(0)}% 分位，距高点(${s60.high60.toFixed(2)}) ${dd60.toFixed(1)}%`
          : `20日涨幅 ${ret20dPct >= 0 ? '+' : ''}${ret20dPct.toFixed(1)}%`,
        signal: isHighArea ? 'warn' : isReboundZone ? 'neutral' : 'bull',
      },
      {
        title: '涨跌 vs 5日主力方向',
        detail: `5日${(ret5dPct ?? 0) >= 0 ? '涨' : '跌'} ${Math.abs(ret5dPct ?? 0).toFixed(1)}%，主力 ${detail.net5dMainYi >= 0 ? '净买' : '净卖'} ${Math.abs(detail.net5dMainYi).toFixed(2)}亿`,
        signal:
          isPriceLifting && detail.net5dMainYi < 0
            ? 'bear'
            : detail.net5dMainYi > 0
              ? 'bull'
              : 'warn',
      },
      {
        title: '今日机构 vs 散户接盘',
        detail: detail.capitalDistribution
          ? `今日主力 ${fmtWanSign(todayMainNetWan)} (超大单 ${fmtWanSign(superNetWan)}) · 小单散户 ${fmtWanSign(smallNetWan)}`
          : `今日${todayPct >= 0 ? '涨' : '跌'} ${Math.abs(todayPct).toFixed(2)}%${belowVwap ? ' · 跌破分时均价线' : ''}`,
        signal:
          todayMainNetWan < -300 && smallNetWan > 200
            ? 'bear'
            : todayMainNetWan > 300
              ? 'bull'
              : upperShadowPct >= 2.2 || belowVwap
                ? 'warn'
                : 'neutral',
      },
      {
        title: '20日中期底仓趋势',
        detail: `20日主力累计 ${detail.net20dMainYi >= 0 ? '净流入' : '净流出'} ${Math.abs(detail.net20dMainYi).toFixed(2)}亿${upperShadowPct >= 2 ? ` · 今日冲高回落 ${upperShadowPct.toFixed(1)}%` : ''}`,
        signal: detail.net20dMainYi > 0 ? 'bull' : 'bear',
      },
    ];

    if (isHighArea && isPriceLifting && isDistributing) {
      tacticDiag = {
        pattern: '拉高出货',
        headline: '拉高出货嫌疑 · 高位诱多暗中派发',
        toneClass: 'border-red-500/50 bg-red-500/15 text-red-300',
        actionAdvice:
          '股价处于高位区且仍在拉升或冲高，但近5日/今日主力资金却借机派发、散户小单追买接盘，谨防见顶回落，切忌追涨。',
        evidences,
      };
    } else if (
      isReboundZone &&
      !isHighArea &&
      isPriceLifting &&
      (detail.net5dMainYi < 0 || detail.net20dMainYi < 0 || hasTodaySell)
    ) {
      tacticDiag = {
        pattern: '反弹出货',
        headline: '反弹出货警惕 · 跌破高位后弱反抽减仓',
        toneClass: 'border-amber-500/50 bg-amber-500/15 text-amber-300',
        actionAdvice:
          '股价已从60日高点明显回落，近期反弹但5日/20日或今日主力仍在净卖出，属于下降途中的反抽借机出货，切勿误判反转去抄底。',
        evidences,
      };
    } else if (
      !isPriceLifting &&
      detail.net5dMainYi < 0 &&
      (detail.net20dMainYi < 0 || todayMainNetWan < -300)
    ) {
      tacticDiag = {
        pattern: '主跌派发',
        headline: '主力派发撤离 · 价跌资金出勿接飞刀',
        toneClass: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300',
        actionAdvice:
          '5日与20日主力双双净流出且股价走弱，尚未出现大资金低位承接拐点，建议耐心等待放量止跌。',
        evidences,
      };
    } else if (
      isLowUnexploded &&
      pos60 <= 50 &&
      detail.net20dMainYi > 0 &&
      detail.net5dMainYi > 0
    ) {
      tacticDiag = {
        pattern: '低位吸筹',
        headline: '低位潜伏吸筹 · 主力20日持续拿货未大涨',
        toneClass: 'border-cyan-500/45 bg-cyan-500/15 text-cyan-200',
        actionAdvice:
          '股价处于近60日偏低分位且20日涨幅克制，但5日与20日主力双双净买入，属于典型资金先于股价的潜伏建仓形态。',
        evidences,
      };
    } else if (
      (ret5dPct ?? 0) <= 0.5 &&
      detail.net20dMainYi > 0 &&
      detail.net5dMainYi >= -0.35
    ) {
      tacticDiag = {
        pattern: '缩量洗盘',
        headline: '震荡洗盘整理 · 20日主力底仓未撤',
        toneClass: 'border-purple-500/45 bg-purple-500/15 text-purple-200',
        actionAdvice:
          '短线小幅回踩洗浮筹，但近20日主力累计净流入底仓稳固、近5日无明显出逃，后续放量站稳均价线可重点跟踪。',
        evidences,
      };
    } else if (
      isPriceLifting &&
      detail.net5dMainYi > 0 &&
      todayMainNetWan >= 0
    ) {
      tacticDiag = {
        pattern: '主升抢筹',
        headline: isHighPosition
          ? '高位主升加速 · 乖离较大忌盲目追高'
          : '量价共振抢筹 · 主力真金白银推升',
        toneClass: isHighPosition
          ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
          : 'border-rose-500/45 bg-rose-500/15 text-rose-300',
        actionAdvice: isHighPosition
          ? '资金仍在抢筹推高，但20日已大涨且乖离较大，适合沿均线持有防冲高回落，不宜重仓追高。'
          : '股价抬升与5日/今日主力净流入完全同向共振，资金合力较强，关注分时均价线支撑即可。',
        evidences,
      };
    } else {
      tacticDiag = {
        pattern: '中性震荡',
        headline: '分歧换手震荡 · 暂无单边派发或抢筹',
        toneClass: 'border-slate-700 bg-slate-800/80 text-slate-300',
        actionAdvice:
          '当前多空筹码处于平衡拉锯区，未出现显著的拉高出货或底部吸筹背离信号，结合估值位置耐心等待方向确认。',
        evidences,
      };
    }

    divergenceDiag = {
      label: tacticDiag.headline,
      toneClass: tacticDiag.toneClass,
    };
  }

  const trendProjection = detail
    ? evaluateStockTrendProjection({
        latestPrice,
        changePct: quote?.changePct ?? 0,
        ret5dPct,
        ret20dPct,
        net5dMainYi: detail.net5dMainYi,
        net5dSuperYi: detail.net5dSuperYi,
        net20dMainYi: detail.net20dMainYi,
        tacticPattern: tacticDiag?.pattern,
        levels20d: detail.levels20d,
        structure60d: detail.structure60d,
        chipProfile60d: detail.chipProfile60d,
        valuation: detail.valuation,
        marketContext,
      })
    : null;

  const emUrl = `https://quote.eastmoney.com/${
    tsCode.endsWith('.SH') ? 'sh' : tsCode.endsWith('.BJ') ? 'bj' : 'sz'
  }${tsCode.slice(0, 6)}.html`;

  return (
    <div
      onClick={onClose}
      className="vfx-modal-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/82 p-0 sm:items-center sm:p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${displayName} 深度研判弹窗`}
        onClick={(e) => e.stopPropagation()}
        className="bd-hero-frame vfx-modal-enter flex h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl border pb-[env(safe-area-inset-bottom)] shadow-[0_24px_72px_rgba(0,0,0,0.92)] sm:h-[88vh] sm:rounded-2xl sm:pb-0"
      >
        {/* Modal Top Header */}
        <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2.5 border-b border-white/[0.08] bg-[#0b0e14] px-3.5 py-3 sm:gap-3 sm:px-5 sm:py-3.5">
          <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-2.5 overflow-x-auto no-scrollbar whitespace-nowrap">
            <h2 className="text-turbopack shrink-0 whitespace-nowrap text-lg font-extrabold tracking-tight">{displayName}</h2>
            <span className="shrink-0 whitespace-nowrap font-mono text-xs font-semibold text-slate-300">{tsCode}</span>
            <span className="shrink-0 whitespace-nowrap rounded bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-200">
              {displayIndustry}
            </span>
            {quote && quote.price > 0 && (
              <span
                className={`shrink-0 whitespace-nowrap font-mono text-lg font-black tabular-nums ${
                  quote.changePct >= 0 ? 'text-red-400' : 'text-emerald-400'
                }`}
              >
                {quote.price.toFixed(2)} ({formatArrowPct(quote.changePct, 2)})
              </span>
            )}
            {quote && (
              <span className="shrink-0 whitespace-nowrap font-mono text-xs text-slate-300 tabular-nums">
                成交 {Number.isFinite(quote.turnoverYi) ? quote.turnoverYi.toFixed(2) : '--'}亿 · 换手{' '}
                {Number.isFinite(quote.turnoverRate) ? quote.turnoverRate.toFixed(2) : '--'}%
                {quote.peTtm ? ` · PE ${quote.peTtm.toFixed(1)}` : ''}
              </span>
            )}
          </div>

          <div className="flex shrink-0 flex-nowrap items-center gap-2 whitespace-nowrap">
            {onTradeStock && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onTradeStock(tsCode);
                }}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-sky-400/50 bg-sky-500/20 px-2.5 py-1 text-xs font-semibold text-sky-100 transition hover:bg-sky-500/35"
              >
                <Zap className="h-3 w-3 shrink-0" />
                <span>去交易</span>
              </button>
            )}
            {onToggleWatch && (
              <button
                type="button"
                onClick={() => onToggleWatch(tsCode)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
                  isWatched
                    ? 'border-amber-400/55 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                    : 'border-slate-700/80 bg-[#131822] text-slate-200 hover:border-amber-400/50 hover:text-amber-200'
                }`}
              >
                <Star className="h-3 w-3 shrink-0" fill={isWatched ? 'currentColor' : 'none'} />
                <span>{isWatched ? '已加自选' : '加自选'}</span>
              </button>
            )}
            {stockRecords.length > 0 && onJumpHoldings && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpHoldings(tsCode);
                }}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-indigo-400/40 bg-indigo-500/15 px-2.5 py-1 text-xs font-semibold text-indigo-100 transition hover:bg-indigo-500/25"
              >
                <Search className="h-3 w-3 shrink-0" />
                <span>在下方持仓表定位</span>
              </button>
            )}
            <a
              href={emUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-slate-700/80 bg-[#131822] px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-indigo-400/50 hover:text-white"
            >
              <span>东财个股页</span>
              <ExternalLink className="h-3 w-3 shrink-0" />
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭弹窗"
              className="shrink-0 rounded-lg border border-slate-700/80 bg-[#131822] p-1.5 text-slate-200 transition hover:border-slate-500 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Unified Content Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto [scrollbar-gutter:stable] p-3.5 sm:p-5">
          {loading && !detail ? (
            <div className="flex h-full min-h-[360px] flex-col gap-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    className="h-14 rounded-lg border border-slate-700/60 bg-[#131822]/80 px-3 py-2"
                  >
                    <div className="h-2.5 w-14 rounded bg-slate-800" />
                    <div className="mt-2 h-4 w-16 rounded bg-slate-800/80" />
                  </div>
                ))}
              </div>
              <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-slate-700/70 bg-[#131822]/75 p-6 text-center">
                <Activity className="h-5 w-5 animate-spin text-indigo-400" />
                <div className="text-sm font-semibold text-slate-200">
                  正在同步实盘分时、建仓成本与近60次龙虎榜席位轨迹...
                </div>
                <div className="font-mono text-xs text-slate-400">{tsCode}</div>
              </div>
            </div>
          ) : (
            <>
          {/* 0. 4-Factor Quant Health Score Strip */}
          {stockHealth && (
            <div className="rounded-xl border border-slate-700/80 bg-[#131822] px-3.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-white">
                    四因子量化体检
                  </span>
                  <span
                    className={`rounded border px-2 py-0.5 text-xs font-semibold ${stockHealth.toneClass}`}
                  >
                    {stockHealth.grade} · {stockHealth.score}分
                  </span>
                  <span className="text-slate-300">
                    {stockHealth.verdictText}
                  </span>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-xs">
                {stockHealth.factors.map((f) => (
                  <span
                    key={f.key}
                    className="rounded border border-white/[0.08] bg-[#0b0f17] px-2 py-0.5 text-slate-300"
                  >
                    {f.label}{' '}
                    <strong
                      className={
                        f.score >= 65
                          ? 'text-rose-300'
                          : f.score <= 40
                            ? 'text-emerald-300'
                            : 'text-slate-200'
                      }
                    >
                      {f.score}
                    </strong>{' '}
                    <span className="text-slate-300">({f.note})</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* 1. Real-Time Capital Snapshot */}
          <div className="rounded-xl border border-slate-700/80 bg-[#131822] p-3.5">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                <Radar className="h-3.5 w-3.5 text-rose-400" />
                实盘资金流与季报底仓快照
              </span>
              <span className="text-slate-300">
                汇总 国家队季报 · 5日/20日主力 · 超大单R0
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 py-2 text-xs">
                <div className="text-slate-400">5日主力净流</div>
                <div className="mt-0.5 text-base font-extrabold">
                  {detail ? <FlowNum val={detail.net5dMainYi} /> : '--'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 py-2 text-xs">
                <div className="text-slate-400">5日超大单</div>
                <div className="mt-0.5 text-base font-extrabold">
                  {detail ? <FlowNum val={detail.net5dSuperYi} /> : '--'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 py-2 text-xs">
                <div className="text-slate-400">20日累计主力</div>
                <div className="mt-0.5 text-base font-extrabold">
                  {detail ? <FlowNum val={detail.net20dMainYi} /> : '--'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 py-2 text-xs">
                <div className="text-slate-400">120日累计主力</div>
                <div className="mt-0.5 text-base font-extrabold">
                  {stockTrace ? <FlowNum val={stockTrace.flowStats.net120dMainYi} /> : '--'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 py-2 text-xs">
                <div className="text-slate-400">120日建仓成本</div>
                <div className="mt-0.5 font-mono text-base font-extrabold text-amber-300 tabular-nums">
                  {stockTrace?.flowStats.estCost120d
                    ? `¥${stockTrace.flowStats.estCost120d.toFixed(2)}`
                    : '--'}
                  {stockTrace?.flowStats.costDev120Pct !== null &&
                    stockTrace?.flowStats.costDev120Pct !== undefined && (
                      <span
                        className={`ml-1 text-xs font-bold ${
                          stockTrace.flowStats.costDev120Pct >= 0
                            ? 'text-red-300'
                            : 'text-emerald-300'
                        }`}
                      >
                        ({formatArrowPct(stockTrace.flowStats.costDev120Pct, 1)})
                      </span>
                    )}
                </div>
              </div>
              <div className="rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 py-2 text-xs">
                <div className="text-slate-400">国家队季报</div>
                <div className="mt-0.5 truncate font-mono text-base font-extrabold text-white tabular-nums">
                  {stockRecords.length > 0
                    ? `${totalMvYi.toFixed(1)}亿(${totalFloatRatio.toFixed(1)}%)`
                    : '未入前十流通'}
                </div>
              </div>
            </div>
          </div>

          {/* 2. Multi-Horizon Price, VWAP, Build-Cost & Capital Flow Chart */}
          <div className="rounded-xl border border-slate-700/80 bg-[#131822] p-3.5">
            <div className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap">
              <div className="flex min-w-0 shrink-0 items-center gap-1.5 text-xs whitespace-nowrap">
                <Flame className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span className="text-turbopack truncate text-sm font-bold">
                  {chartTab === 'intraday'
                    ? '今日分时与均价VWAP'
                    : chartTab === 'price3y'
                      ? '近3年股价与季报落点'
                      : chartTab === 'flow60d' || chartTab === 'flow120d'
                        ? `${chartTab === 'flow60d' ? '60日' : '120日'}主力建仓与成本线`
                        : `近20日量价 (${flowMetric === 'main' ? '主力净流' : '超大单净流'})`}
                </span>
                {(loading || traceLoading) && (
                  <Activity className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-400" />
                )}
              </div>

              <div className="inline-flex shrink-0 flex-nowrap items-center whitespace-nowrap rounded-md border border-slate-800 bg-slate-900 p-0.5 text-xs">
                {(
                  [
                    ['intraday', '今日分时'],
                    ['flow20d', '20日量价'],
                    ['flow60d', '60日建仓'],
                    ['flow120d', '120日建仓'],
                    ['price3y', '3年股价'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setChartTab(k);
                      setHoverTraceIdx(null);
                    }}
                    className={`shrink-0 whitespace-nowrap rounded px-2.5 py-0.5 font-medium transition ${
                      chartTab === k
                        ? 'bg-cyan-500/20 text-cyan-200'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            {/* Price Position & High-Chase Prevention Bar */}
            {ret20dPct !== null && (
              <div className="mt-2 flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 py-1.5 text-xs tabular-nums">
                <div className="flex shrink-0 flex-nowrap items-center gap-3 font-mono whitespace-nowrap">
                  <span className="shrink-0 text-slate-300">
                    近5日涨幅{' '}
                    <strong
                      className={
                        (ret5dPct ?? 0) >= 0 ? 'text-red-400' : 'text-emerald-400'
                      }
                    >
                      {(ret5dPct ?? 0) >= 0 ? '+' : ''}
                      {(ret5dPct ?? 0).toFixed(1)}%
                    </strong>
                  </span>
                  <span className="shrink-0 text-slate-300">
                    近20日涨幅{' '}
                    <strong
                      className={
                        ret20dPct >= 0 ? 'text-red-400' : 'text-emerald-400'
                      }
                    >
                      {ret20dPct >= 0 ? '+' : ''}
                      {ret20dPct.toFixed(1)}%
                    </strong>
                  </span>
                  {costDevPct !== null && (
                    <span className="shrink-0 text-slate-300">
                      较20日均价偏离{' '}
                      <strong
                        className={
                          costDevPct >= 12
                            ? 'text-amber-300'
                            : costDevPct >= 0
                            ? 'text-red-300'
                            : 'text-emerald-300'
                        }
                      >
                        {costDevPct >= 0 ? '+' : ''}
                        {costDevPct.toFixed(1)}%
                      </strong>
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap">
                  {posBadge && (
                    <span
                      className={`shrink-0 whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium ${posBadge.toneClass}`}
                    >
                      {posBadge.text}
                    </span>
                  )}
                  {divergenceDiag && (
                    <span
                      className={`shrink-0 whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium ${divergenceDiag.toneClass}`}
                    >
                      {divergenceDiag.label}
                    </span>
                  )}
                </div>
              </div>
            )}

            {chartTab === 'intraday' ? (
              (() => {
                const mins = detail?.intradayMinutes ?? [];
                const refPrev =
                  quote?.prevClose && quote.prevClose > 0
                    ? quote.prevClose
                    : mins[0]?.price ?? 0;
                const minIdx =
                  hoverIntradayIdx !== null
                    ? Math.min(Math.max(0, hoverIntradayIdx), Math.max(0, mins.length - 1))
                    : Math.max(0, mins.length - 1);
                const activeMin = mins[minIdx] ?? null;

                if (mins.length < 2) {
                  return (
                    <>
                      <div className="mt-2 flex h-9 flex-nowrap items-center gap-3 overflow-x-auto no-scrollbar whitespace-nowrap rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 font-mono text-xs text-slate-400">
                        <span>今日分时与均价VWAP</span>
                      </div>
                      <div className="mt-2 flex h-[220px] items-center justify-center rounded-lg border border-slate-700/80 bg-[#0b0f17] text-center text-xs text-slate-300">
                        {loading ? '正在加载分时与均价线...' : '暂无今日分时曲线数据'}
                      </div>
                    </>
                  );
                }

                const allVals = [
                  refPrev,
                  ...mins.map((m) => m.price),
                  ...mins.map((m) => m.vwap),
                ].filter((v) => v > 0);
                const maxDiff = Math.max(
                  ...allVals.map((v) => Math.abs(v - refPrev)),
                  refPrev * 0.005 || 0.05
                );
                const loV = refPrev - maxDiff * 1.12;
                const hiV = refPrev + maxDiff * 1.12;
                const spanV = hiV - loV || 1;
                const yV = (p: number) =>
                  pTop + 145 - ((p - loV) / spanV) * 145;
                const xM = (timeStr: string) =>
                  padL + timeToTradingProgress(timeStr) * plotW;

                const priceD = mins
                  .map(
                    (m, idx) =>
                      `${idx === 0 ? 'M' : 'L'} ${xM(m.time).toFixed(1)} ${yV(
                        m.price
                      ).toFixed(1)}`
                  )
                  .join(' ');
                const vwapD = mins
                  .map(
                    (m, idx) =>
                      `${idx === 0 ? 'M' : 'L'} ${xM(m.time).toFixed(1)} ${yV(
                        m.vwap
                      ).toFixed(1)}`
                  )
                  .join(' ');
                const isAboveAvg =
                  activeMin && activeMin.price >= activeMin.vwap;
                const pctDiff =
                  activeMin && refPrev > 0
                    ? ((activeMin.price - refPrev) / refPrev) * 100
                    : 0;
                const minProgresses = mins.map((m) =>
                  timeToTradingProgress(m.time)
                );
                const maxPctSpan =
                  refPrev > 0 ? ((hiV - refPrev) / refPrev) * 100 : 0;

                return (
                  <>
                    <div className="mt-2 flex h-9 flex-nowrap items-center gap-3 overflow-x-auto no-scrollbar whitespace-nowrap rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 font-mono text-xs tabular-nums">
                      {activeMin && (
                        <>
                          <span className="shrink-0 font-semibold text-slate-300">
                            {activeMin.time}
                          </span>
                          <span className="shrink-0 text-white">
                            现价{' '}
                            <strong
                              className={
                                pctDiff >= 0 ? 'text-red-400' : 'text-emerald-400'
                              }
                            >
                              {activeMin.price.toFixed(2)} ({pctDiff >= 0 ? '↑' : '↓'}
                              {Math.abs(pctDiff).toFixed(2)}%)
                            </strong>
                          </span>
                          <span className="shrink-0 text-amber-300">
                            分时均价VWAP {activeMin.vwap.toFixed(2)}
                          </span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${
                              isAboveAvg
                                ? 'bg-red-500/15 text-red-300'
                                : 'bg-emerald-500/15 text-emerald-300'
                            }`}
                          >
                            {isAboveAvg ? '站上均价承接' : '均价下方承压'}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="mt-2 h-[220px] overflow-hidden rounded-lg border border-slate-700/80 bg-[#0b0f17] p-1">
                      <svg
                        viewBox={`0 0 ${W} ${H}`}
                        className="h-full w-full touch-pan-y select-none"
                        onMouseLeave={() => setHoverIntradayIdx(null)}
                        onMouseMove={(e) =>
                          setHoverIntradayIdx(
                            getSvgNearestIndexByProgress(
                              e.currentTarget,
                              e.clientX,
                              W,
                              padL,
                              plotW,
                              minProgresses
                            )
                          )
                        }
                        onTouchStart={(e) => {
                          const t = e.touches[0];
                          if (!t) return;
                          setHoverIntradayIdx(
                            getSvgNearestIndexByProgress(
                              e.currentTarget,
                              t.clientX,
                              W,
                              padL,
                              plotW,
                              minProgresses
                            )
                          );
                        }}
                        onTouchMove={(e) => {
                          const t = e.touches[0];
                          if (!t) return;
                          setHoverIntradayIdx(
                            getSvgNearestIndexByProgress(
                              e.currentTarget,
                              t.clientX,
                              W,
                              padL,
                              plotW,
                              minProgresses
                            )
                          );
                        }}
                      >
                        {/* 11:30 / 13:00 midday session divider */}
                        <line
                          x1={padL + plotW * 0.5}
                          y1={pTop}
                          x2={padL + plotW * 0.5}
                          y2={pTop + 145}
                          stroke="#1e293b"
                          strokeDasharray="3 3"
                          strokeWidth={1}
                        />
                        {/* Previous Close Baseline */}
                        <line
                          x1={padL}
                          y1={yV(refPrev)}
                          x2={W - padR}
                          y2={yV(refPrev)}
                          stroke="#475569"
                          strokeDasharray="3 3"
                          strokeWidth={1}
                        />
                        <text
                          x={padL - 6}
                          y={yV(hiV) + 10}
                          textAnchor="end"
                          fill="#f87171"
                          fontSize={12}
                          fontFamily="monospace"
                        >
                          {hiV.toFixed(2)}
                        </text>
                        <text
                          x={padL - 6}
                          y={yV(refPrev) + 3}
                          textAnchor="end"
                          fill="#cbd5e1"
                          fontSize={12}
                          fontFamily="monospace"
                        >
                          {refPrev.toFixed(2)}
                        </text>
                        <text
                          x={padL - 6}
                          y={yV(loV)}
                          textAnchor="end"
                          fill="#34d399"
                          fontSize={12}
                          fontFamily="monospace"
                        >
                          {loV.toFixed(2)}
                        </text>

                        {/* Right-side % labels */}
                        <text
                          x={W - padR + 6}
                          y={yV(hiV) + 10}
                          textAnchor="start"
                          fill="#f87171"
                          fontSize={12}
                          fontFamily="monospace"
                        >
                          +{maxPctSpan.toFixed(2)}%
                        </text>
                        <text
                          x={W - padR + 6}
                          y={yV(refPrev) + 3}
                          textAnchor="start"
                          fill="#cbd5e1"
                          fontSize={12}
                          fontFamily="monospace"
                        >
                          0.00%
                        </text>
                        <text
                          x={W - padR + 6}
                          y={yV(loV)}
                          textAnchor="start"
                          fill="#34d399"
                          fontSize={12}
                          fontFamily="monospace"
                        >
                          -{maxPctSpan.toFixed(2)}%
                        </text>

                        <path
                          d={vwapD}
                          fill="none"
                          stroke="#fbbf24"
                          strokeWidth={1.4}
                          strokeDasharray="3 2"
                        />
                        <path
                          d={priceD}
                          fill="none"
                          stroke="#22d3ee"
                          strokeWidth={1.9}
                        />

                        {activeMin && (
                          <>
                            <line
                              x1={xM(activeMin.time)}
                              y1={pTop}
                              x2={xM(activeMin.time)}
                              y2={pTop + 145}
                              stroke="#94a3b8"
                              strokeDasharray="2 2"
                            />
                            <line
                              x1={padL}
                              y1={yV(activeMin.price)}
                              x2={W - padR}
                              y2={yV(activeMin.price)}
                              stroke="#475569"
                              strokeDasharray="2 2"
                              opacity={0.7}
                            />
                            <circle
                              cx={xM(activeMin.time)}
                              cy={yV(activeMin.vwap)}
                              r={3}
                              fill="#fbbf24"
                              stroke="#0B0F17"
                              strokeWidth={1}
                            />
                            <circle
                              cx={xM(activeMin.time)}
                              cy={yV(activeMin.price)}
                              r={3.8}
                              fill="#22d3ee"
                              stroke="#0B0F17"
                              strokeWidth={1.2}
                            />
                          </>
                        )}

                        {[
                          { label: '09:30', prog: 0, anchor: 'start' as const },
                          { label: '10:30', prog: 0.25, anchor: 'middle' as const },
                          {
                            label: '11:30/13:00',
                            prog: 0.5,
                            anchor: 'middle' as const,
                          },
                          { label: '14:00', prog: 0.75, anchor: 'middle' as const },
                          { label: '15:00', prog: 1, anchor: 'end' as const },
                        ].map((tk) => (
                          <text
                            key={tk.label}
                            x={padL + tk.prog * plotW}
                            y={H - 8}
                            textAnchor={tk.anchor}
                            fill="#cbd5e1"
                            fontSize={12}
                            fontFamily="monospace"
                          >
                            {tk.label}
                          </text>
                        ))}
                      </svg>
                    </div>
                  </>
                );
              })()
            ) : chartTab === 'flow60d' || chartTab === 'flow120d' || chartTab === 'price3y' ? (
              (() => {
                if (chartTab === 'price3y') {
                  const p3 = stockTrace?.priceHistory3y ?? [];
                  if (p3.length < 2) {
                    return (
                      <>
                        <div className="mt-2 flex h-9 flex-nowrap items-center gap-3 overflow-x-auto no-scrollbar whitespace-nowrap rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 font-mono text-xs text-slate-400">
                          <span>近3年股价与季报落点</span>
                        </div>
                        <div className="mt-2 flex h-[220px] items-center justify-center rounded-lg border border-slate-700/80 bg-[#0b0f17] text-center text-xs text-slate-300">
                          {traceLoading ? '正在加载近3年日线轨迹...' : '暂无近3年日线数据'}
                        </div>
                      </>
                    );
                  }
                  const active3 =
                    hoverTraceIdx !== null
                      ? p3[Math.min(Math.max(0, hoverTraceIdx), p3.length - 1)]
                      : p3[p3.length - 1];
                  const cs = p3.map((p) => p.close).filter((c) => c > 0);
                  const lo = cs.length ? Math.min(...cs) * 0.96 : 0;
                  const hi = cs.length ? Math.max(...cs) * 1.03 : 10;
                  const sp = hi - lo || 1;
                  const maxTurn = Math.max(...p3.map((p) => p.turnoverYi), 1);
                  const x3 = (i: number) => padL + (i / Math.max(1, p3.length - 1)) * plotW;
                  const y3 = (c: number) => pTop + (pH + 55) - ((c - lo) / sp) * (pH + 55);
                  const qDots = stockTrace?.nationalSummary?.quarters ?? [];

                  return (
                    <>
                      <div className="mt-2 flex h-9 flex-nowrap items-center gap-3 overflow-x-auto no-scrollbar whitespace-nowrap rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 font-mono text-xs tabular-nums">
                        {active3 && (
                          <>
                            <span className="shrink-0 font-semibold text-slate-200">{active3.date}</span>
                            <span className="shrink-0 font-bold text-white">¥{active3.close.toFixed(2)}</span>
                            <span className="shrink-0 text-cyan-200">成交 {active3.turnoverYi.toFixed(2)}亿</span>
                          </>
                        )}
                      </div>
                      <div className="mt-2 h-[220px] overflow-hidden rounded-lg border border-slate-700/80 bg-[#0b0f17] p-1">
                        <svg
                          viewBox={`0 0 ${W} ${H}`}
                          className="h-full w-full touch-pan-y select-none"
                          onMouseLeave={() => setHoverTraceIdx(null)}
                          onMouseMove={(e) =>
                            setHoverTraceIdx(
                              getSvgIndexFromClientX(e.currentTarget, e.clientX, W, padL, plotW, p3.length, 'round')
                            )
                          }
                          onTouchStart={(e) => {
                            const t = e.touches[0];
                            if (!t) return;
                            setHoverTraceIdx(
                              getSvgIndexFromClientX(e.currentTarget, t.clientX, W, padL, plotW, p3.length, 'round')
                            );
                          }}
                          onTouchMove={(e) => {
                            const t = e.touches[0];
                            if (!t) return;
                            setHoverTraceIdx(
                              getSvgIndexFromClientX(e.currentTarget, t.clientX, W, padL, plotW, p3.length, 'round')
                            );
                          }}
                        >
                          <text x={padL - 4} y={pTop + 8} textAnchor="end" fill="#fda4af" fontSize={12} fontFamily="monospace">
                            {hi.toFixed(1)}
                          </text>
                          <text x={padL - 4} y={pTop + pH + 55} textAnchor="end" fill="#6ee7b7" fontSize={12} fontFamily="monospace">
                            {lo.toFixed(1)}
                          </text>
                          {p3.map((pt, i) => {
                            const tH = Math.max(1.5, (pt.turnoverYi / maxTurn) * 42);
                            const bw = Math.max(1.2, (plotW / p3.length) * 0.7);
                            return (
                              <rect
                                key={pt.date}
                                x={x3(i) - bw / 2}
                                y={pTop + pH + 55 - tH}
                                width={bw}
                                height={tH}
                                fill="#38bdf8"
                                opacity={hoverTraceIdx === i ? 0.9 : 0.38}
                              />
                            );
                          })}
                          <path
                            d={p3.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${x3(i).toFixed(1)} ${y3(pt.close).toFixed(1)}`).join(' ')}
                            fill="none"
                            stroke="#f8fafc"
                            strokeWidth={2}
                          />
                          {qDots.map((q) => {
                            const ni = p3.findIndex((pt) => pt.date >= q.period);
                            const idx = ni >= 0 ? ni : p3.length - 1;
                            const pt = p3[idx];
                            if (!pt) return null;
                            const fill = q.deltaWan > 0 ? '#f43f5e' : q.deltaWan < 0 ? '#10b981' : '#c084fc';
                            return (
                              <circle key={`qd-${q.period}`} cx={x3(idx)} cy={y3(pt.close)} r={4} fill={fill} stroke="#0b0f17" strokeWidth={1.3} />
                            );
                          })}
                          {[0, Math.floor((p3.length - 1) / 2), p3.length - 1].map((idx) => (
                            <text
                              key={idx}
                              x={x3(idx)}
                              y={H - 6}
                              textAnchor={idx === 0 ? 'start' : idx === p3.length - 1 ? 'end' : 'middle'}
                              fill="#cbd5e1"
                              fontSize={12}
                              fontFamily="monospace"
                            >
                              {p3[idx]?.date}
                            </text>
                          ))}
                          {hoverTraceIdx !== null && p3[hoverTraceIdx] && (
                            <line
                              x1={x3(hoverTraceIdx)}
                              y1={pTop}
                              x2={x3(hoverTraceIdx)}
                              y2={pTop + pH + 55}
                              stroke="#94a3b8"
                              strokeDasharray="2 2"
                            />
                          )}
                        </svg>
                      </div>
                    </>
                  );
                }

                const raw120 = stockTrace?.flow120d ?? [];
                const winCount = chartTab === 'flow60d' ? 60 : raw120.length;
                const slice = raw120.slice(-winCount);
                if (slice.length < 2) {
                  return (
                    <>
                      <div className="mt-2 flex h-9 flex-nowrap items-center gap-3 overflow-x-auto no-scrollbar whitespace-nowrap rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 font-mono text-xs text-slate-400">
                        <span>{chartTab === 'flow60d' ? '60日' : '120日'}主力建仓轨迹</span>
                      </div>
                      <div className="mt-2 flex h-[220px] items-center justify-center rounded-lg border border-slate-700/80 bg-[#0b0f17] text-center text-xs text-slate-300">
                        {traceLoading ? '正在加载长周期主力建仓流水...' : '暂无对应周期日线数据'}
                      </div>
                    </>
                  );
                }
                let accM = 0;
                const tFlow = slice.map((pt) => {
                  accM += pt.mainNetYi;
                  return { ...pt, cumMainYi: Number(accM.toFixed(2)) };
                });
                const activeF =
                  hoverTraceIdx !== null
                    ? tFlow[Math.min(Math.max(0, hoverTraceIdx), tFlow.length - 1)]
                    : tFlow[tFlow.length - 1];
                const tCloses = tFlow.map((f) => f.close).filter((c) => c > 0);
                const cost120 = stockTrace?.flowStats.estCost120d ?? null;
                if (cost120) tCloses.push(cost120);
                const loC = tCloses.length ? Math.min(...tCloses) * 0.97 : 0;
                const hiC = tCloses.length ? Math.max(...tCloses) * 1.03 : 10;
                const spC = hiC - loC || 1;
                const maxDay = Math.max(...tFlow.map((f) => Math.abs(f.mainNetYi)), 0.1);
                const cums = tFlow.map((f) => f.cumMainYi);
                const loCum = Math.min(0, ...cums);
                const hiCum = Math.max(0, ...cums);
                const spCum = hiCum - loCum || 1;
                const xF = (i: number) => padL + (i / Math.max(1, tFlow.length - 1)) * plotW;
                const yF = (c: number) => pTop + pH - ((c - loC) / spC) * pH;
                const yCum = (m: number) => bTop + bH - ((m - loCum) / spCum) * bH;
                const zY = yCum(0);
                const barW = Math.max(1.5, (plotW / tFlow.length) * 0.68);

                return (
                  <>
                    <div className="mt-2 flex h-9 flex-nowrap items-center gap-3 overflow-x-auto no-scrollbar whitespace-nowrap rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 font-mono text-xs tabular-nums">
                      {activeF && (
                        <>
                          <span className="shrink-0 font-semibold text-slate-200">{activeF.date}</span>
                          <span className="shrink-0 font-bold text-white">¥{activeF.close.toFixed(2)}</span>
                          <span className="shrink-0">
                            当日 <FlowNum val={activeF.mainNetYi} />
                          </span>
                          <span className="shrink-0">
                            区间累计 <FlowNum val={activeF.cumMainYi} />
                          </span>
                        </>
                      )}
                    </div>
                    <div className="mt-2 h-[220px] overflow-hidden rounded-lg border border-slate-700/80 bg-[#0b0f17] p-1">
                      <svg
                        viewBox={`0 0 ${W} ${H}`}
                        className="h-full w-full touch-pan-y select-none"
                        onMouseLeave={() => setHoverTraceIdx(null)}
                        onMouseMove={(e) =>
                          setHoverTraceIdx(
                            getSvgIndexFromClientX(e.currentTarget, e.clientX, W, padL, plotW, tFlow.length, 'round')
                          )
                        }
                        onTouchStart={(e) => {
                          const t = e.touches[0];
                          if (!t) return;
                          setHoverTraceIdx(
                            getSvgIndexFromClientX(e.currentTarget, t.clientX, W, padL, plotW, tFlow.length, 'round')
                          );
                        }}
                        onTouchMove={(e) => {
                          const t = e.touches[0];
                          if (!t) return;
                          setHoverTraceIdx(
                            getSvgIndexFromClientX(e.currentTarget, t.clientX, W, padL, plotW, tFlow.length, 'round')
                          );
                        }}
                      >
                        <text x={padL - 4} y={pTop + 8} textAnchor="end" fill="#cbd5e1" fontSize={12} fontFamily="monospace">
                          {hiC.toFixed(1)}
                        </text>
                        <text x={padL - 4} y={pTop + pH} textAnchor="end" fill="#cbd5e1" fontSize={12} fontFamily="monospace">
                          {loC.toFixed(1)}
                        </text>
                        {cost120 && (
                          <>
                            <line
                              x1={padL}
                              y1={yF(cost120)}
                              x2={W - padR}
                              y2={yF(cost120)}
                              stroke="#fbbf24"
                              strokeDasharray="4 3"
                              strokeWidth={1.2}
                            />
                            <text
                              x={padL + 6}
                              y={Math.max(pTop + 11, yF(cost120) - 4)}
                              fill="#fde68a"
                              fontSize={12}
                              fontFamily="monospace"
                            >
                              120日建仓成本 ¥{cost120.toFixed(2)}
                            </text>
                          </>
                        )}
                        <path
                          d={tFlow.map((f, i) => `${i === 0 ? 'M' : 'L'} ${xF(i).toFixed(1)} ${yF(f.close).toFixed(1)}`).join(' ')}
                          fill="none"
                          stroke="#f8fafc"
                          strokeWidth={1.9}
                        />
                        <line x1={padL} y1={zY} x2={W - padR} y2={zY} stroke="#475569" strokeDasharray="3 3" />
                        {tFlow.map((f, i) => {
                          const bh = Math.max(1.5, (Math.abs(f.mainNetYi) / maxDay) * (bH * 0.45));
                          return (
                            <rect
                              key={f.date}
                              x={xF(i) - barW / 2}
                              y={f.mainNetYi >= 0 ? zY - bh : zY}
                              width={barW}
                              height={bh}
                              fill={f.mainNetYi >= 0 ? '#f43f5e' : '#10b981'}
                              opacity={hoverTraceIdx === i ? 0.95 : 0.68}
                            />
                          );
                        })}
                        <path
                          d={tFlow.map((f, i) => `${i === 0 ? 'M' : 'L'} ${xF(i).toFixed(1)} ${yCum(f.cumMainYi).toFixed(1)}`).join(' ')}
                          fill="none"
                          stroke="#38bdf8"
                          strokeWidth={2}
                        />
                        {[0, Math.floor((tFlow.length - 1) / 2), tFlow.length - 1].map((idx) => (
                          <text
                            key={idx}
                            x={xF(idx)}
                            y={H - 6}
                            textAnchor={idx === 0 ? 'start' : idx === tFlow.length - 1 ? 'end' : 'middle'}
                            fill="#cbd5e1"
                            fontSize={12}
                            fontFamily="monospace"
                          >
                            {tFlow[idx]?.date}
                          </text>
                        ))}
                        {hoverTraceIdx !== null && tFlow[hoverTraceIdx] && (
                          <line
                            x1={xF(hoverTraceIdx)}
                            y1={pTop}
                            x2={xF(hoverTraceIdx)}
                            y2={bTop + bH}
                            stroke="#94a3b8"
                            strokeDasharray="2 2"
                          />
                        )}
                      </svg>
                    </div>
                  </>
                );
              })()
            ) : (
              <>
            {/* Fixed Top Crosshair Inspector Readout + Single-Line Metric Switch */}
            <div className="mt-2 flex h-9 flex-nowrap items-center justify-between gap-2 whitespace-nowrap rounded-lg border border-slate-700/80 bg-[#0b0f17] px-2.5 font-mono text-xs tabular-nums">
              <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-3 overflow-x-auto no-scrollbar whitespace-nowrap">
                {activePt ? (
                  <>
                    <span className="shrink-0 text-slate-300">{activePt.date}</span>
                    <span className="shrink-0 text-white">
                      收盘{' '}
                      <strong className="text-cyan-300">
                        {activePt.close.toFixed(2)}
                      </strong>
                    </span>
                    <span className="shrink-0">
                      主力 <FlowNum val={activePt.mainNetYi} />
                    </span>
                    <span className="shrink-0">
                      超大单 <FlowNum val={activePt.superLargeNetYi} />
                    </span>
                    <span className="shrink-0 text-slate-300">
                      主力占比{' '}
                      <strong
                        className={
                          activePt.mainNetPct >= 0
                            ? 'text-red-400'
                            : 'text-emerald-400'
                        }
                      >
                        {activePt.mainNetPct >= 0 ? '↑' : '↓'}
                        {Math.abs(activePt.mainNetPct).toFixed(2)}%
                      </strong>
                    </span>
                  </>
                ) : (
                  <span className="text-slate-300">
                    {loading ? '正在拉取近20日主力流水...' : '暂无近20日数据'}
                  </span>
                )}
              </div>

              <div className="inline-flex shrink-0 flex-nowrap items-center whitespace-nowrap rounded-md border border-slate-800 bg-slate-900 p-0.5 font-sans text-xs">
                <button
                  type="button"
                  onClick={() => setFlowMetric('main')}
                  className={`shrink-0 whitespace-nowrap rounded px-2 py-0.5 font-medium transition ${
                    flowMetric === 'main'
                      ? 'bg-red-500/20 text-red-300'
                      : 'text-slate-300 hover:text-slate-200'
                  }`}
                >
                  主力净额
                </button>
                <button
                  type="button"
                  onClick={() => setFlowMetric('super')}
                  className={`shrink-0 whitespace-nowrap rounded px-2 py-0.5 font-medium transition ${
                    flowMetric === 'super'
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'text-slate-300 hover:text-slate-200'
                  }`}
                >
                  超大单净额
                </button>
              </div>
            </div>

            {flow20d.length > 0 ? (
              <div className="mt-2 h-[220px] overflow-hidden rounded-lg border border-slate-700/80 bg-[#0b0f17] p-1">
                <svg
                  viewBox={`0 0 ${W} ${H}`}
                  className="h-full w-full touch-pan-y select-none"
                  onMouseLeave={() => setHoverIdx(null)}
                  onTouchStart={(e) => {
                    const t = e.touches[0];
                    if (!t) return;
                    setHoverIdx(
                      getSvgIndexFromClientX(
                        e.currentTarget,
                        t.clientX,
                        W,
                        padL,
                        plotW,
                        flow20d.length,
                        'floor'
                      )
                    );
                  }}
                  onTouchMove={(e) => {
                    const t = e.touches[0];
                    if (!t) return;
                    setHoverIdx(
                      getSvgIndexFromClientX(
                        e.currentTarget,
                        t.clientX,
                        W,
                        padL,
                        plotW,
                        flow20d.length,
                        'floor'
                      )
                    );
                  }}
                >
                  {/* Upper Price Panel */}
                  <line
                    x1={padL}
                    y1={pTop}
                    x2={W - padR}
                    y2={pTop}
                    stroke="#1e293b"
                    strokeWidth={0.7}
                  />
                  <line
                    x1={padL}
                    y1={pTop + pH}
                    x2={W - padR}
                    y2={pTop + pH}
                    stroke="#1e293b"
                    strokeWidth={0.7}
                  />
                  <text
                    x={padL - 6}
                    y={pTop + 8}
                    textAnchor="end"
                    fill="#cbd5e1"
                    fontSize={12}
                    fontFamily="monospace"
                  >
                    {maxClose.toFixed(2)}
                  </text>
                  <text
                    x={padL - 6}
                    y={pTop + pH}
                    textAnchor="end"
                    fill="#cbd5e1"
                    fontSize={12}
                    fontFamily="monospace"
                  >
                    {minClose.toFixed(2)}
                  </text>
                  {pricePath && (
                    <path
                      d={pricePath}
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth={2}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  )}
                  {flow20d.map((f, i) =>
                    f.close > 0 ? (
                      <circle
                        key={`p-${f.date}`}
                        cx={xAt(i)}
                        cy={yClose(f.close)}
                        r={activeIdx === i ? 4 : 2}
                        fill={activeIdx === i ? '#f8fafc' : '#38bdf8'}
                      />
                    ) : null
                  )}

                  {/* Lower Flow Bars Panel */}
                  <line
                    x1={padL}
                    y1={bMidY}
                    x2={W - padR}
                    y2={bMidY}
                    stroke="#475569"
                    strokeWidth={0.9}
                    strokeDasharray="3 3"
                  />
                  <text
                    x={W - padR + 6}
                    y={bTop + 8}
                    fill="#f87171"
                    fontSize={12}
                    fontFamily="monospace"
                  >
                    +{maxAbsFlow.toFixed(1)}亿
                  </text>
                  <text
                    x={W - padR + 6}
                    y={bTop + bH}
                    fill="#34d399"
                    fontSize={12}
                    fontFamily="monospace"
                  >
                    -{maxAbsFlow.toFixed(1)}亿
                  </text>

                  {flow20d.map((f, i) => {
                    const val =
                      flowMetric === 'main' ? f.mainNetYi : f.superLargeNetYi;
                    const barW = Math.max(8, plotW / flow20d.length - 8);
                    const bh = Math.max(
                      3,
                      (Math.abs(val) / maxAbsFlow) * (bH / 2 - 4)
                    );
                    const isPos = val >= 0;
                    const cx = xAt(i);
                    return (
                      <g key={`b-${f.date}`}>
                        <rect
                          x={cx - barW / 2}
                          y={isPos ? bMidY - bh : bMidY}
                          width={barW}
                          height={bh}
                          rx={2}
                          fill={
                            isPos
                              ? activeIdx === i
                                ? '#f87171'
                                : '#ef4444cc'
                              : activeIdx === i
                              ? '#34d399'
                              : '#10b981cc'
                          }
                        />
                        {(i === 0 ||
                          i === flow20d.length - 1 ||
                          i % 4 === 0) && (
                          <text
                            x={cx}
                            y={H - 6}
                            textAnchor="middle"
                            fill="#cbd5e1"
                            fontSize={12}
                            fontFamily="monospace"
                          >
                            {f.date.slice(5)}
                          </text>
                        )}
                      </g>
                    );
                  })}

                  {hoverIdx !== null && (
                    <line
                      x1={xAt(activeIdx)}
                      y1={pTop}
                      x2={xAt(activeIdx)}
                      y2={bTop + bH}
                      stroke="#94a3b8"
                      strokeWidth={1}
                      strokeDasharray="2 2"
                    />
                  )}

                  {flow20d.map((f, i) => {
                    const stepW = plotW / Math.max(1, flow20d.length);
                    return (
                      <rect
                        key={`h-${f.date}`}
                        x={padL + i * stepW}
                        y={pTop}
                        width={stepW}
                        height={bTop + bH - pTop}
                        fill="transparent"
                        onMouseEnter={() => setHoverIdx(i)}
                        onMouseLeave={() => setHoverIdx(null)}
                      />
                    );
                  })}
                </svg>
              </div>
            ) : (
              <div className="mt-2 flex h-[220px] items-center justify-center rounded-lg border border-slate-700/80 bg-[#0b0f17] text-center text-xs text-slate-300">
                {loading ? '正在拉取近20日主力流水...' : '暂无近20日量价数据'}
              </div>
            )}
              </>
            )}
          </div>

          {/* 2.4 Moomoo-style Capital Distribution (Extra-Large / Large / Medium / Small) */}
          {detail?.capitalDistribution && (
            <div className="rounded-xl border border-slate-700/80 bg-[#131822] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-white">
                    今日四档资金分布（机构 vs 散户）
                  </span>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-xs text-slate-300">
                    实时实盘
                  </span>
                </div>
                <span className="font-mono text-xs tabular-nums text-slate-300">
                  主力净流：
                  <strong
                    className={
                      detail.capitalDistribution.mainNetWan >= 0
                        ? 'text-red-400'
                        : 'text-emerald-400'
                    }
                  >
                    {detail.capitalDistribution.mainNetWan >= 0 ? '↑' : '↓'}
                    {Math.abs(detail.capitalDistribution.mainNetWan) >= 10000
                      ? `${(Math.abs(detail.capitalDistribution.mainNetWan) / 10000).toFixed(2)}亿`
                      : `${Math.round(Math.abs(detail.capitalDistribution.mainNetWan))}万`}
                  </strong>
                </span>
              </div>

              {(() => {
                const tiers = detail.capitalDistribution.tiers;
                const maxSide = Math.max(
                  ...tiers.flatMap((t) => [t.inflowWan, t.outflowWan]),
                  1
                );
                const fmtWan = (v: number) => {
                  const abs = Math.abs(v);
                  if (abs >= 10000) return `${(abs / 10000).toFixed(2)}亿`;
                  if (abs >= 10) return `${Math.round(abs)}万`;
                  return `${abs.toFixed(1)}万`;
                };
                return (
                  <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {tiers.map((t) => {
                      const inPct = Math.min(100, (t.inflowWan / maxSide) * 100);
                      const outPct = Math.min(100, (t.outflowWan / maxSide) * 100);
                      const isPos = t.netWan >= 0;
                      return (
                        <div
                          key={t.key}
                          className="rounded-lg border border-slate-700/80 bg-[#0b0f17] p-2.5 text-xs tabular-nums"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-slate-200">
                              {t.label}
                            </span>
                            <span
                              className={`font-mono font-semibold ${
                                isPos ? 'text-red-400' : 'text-emerald-400'
                              }`}
                            >
                              {isPos ? '+' : '-'}
                              {fmtWan(t.netWan)}
                            </span>
                          </div>
                          <div className="mt-2 space-y-1 font-mono text-xs">
                            <div className="flex items-center gap-1.5">
                              <span className="w-6 shrink-0 text-slate-300">买</span>
                              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800/90">
                                <div
                                  className="h-full rounded-full bg-red-500/85"
                                  style={{ width: `${Math.max(2, inPct)}%` }}
                                />
                              </div>
                              <span className="w-12 shrink-0 text-right text-red-300">
                                {fmtWan(t.inflowWan)}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="w-6 shrink-0 text-slate-300">卖</span>
                              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800/90">
                                <div
                                  className="h-full rounded-full bg-emerald-500/85"
                                  style={{ width: `${Math.max(2, outPct)}%` }}
                                />
                              </div>
                              <span className="w-12 shrink-0 text-right text-emerald-300">
                                {fmtWan(t.outflowWan)}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          )}

          {/* 2.45 Company Reasonable Valuation + Main Force Distribution vs Accumulation Verdict */}
          {(detail?.valuation || tacticDiag) && (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
              {/* Left: Reasonable Valuation Calculator */}
              <div className="flex flex-col justify-between rounded-xl border border-slate-700/80 bg-[#131822] p-3.5 lg:col-span-7">
                {detail?.valuation ? (
                  (() => {
                    const v = detail.valuation;
                    const f = v.fundamentals;
                    const verdictToneCls =
                      v.verdictTone === 'undervalued'
                        ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                        : v.verdictTone === 'fair_low'
                          ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-200'
                          : v.verdictTone === 'neutral'
                            ? 'border-slate-700 bg-slate-800 text-slate-200'
                            : v.verdictTone === 'expensive'
                              ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                              : 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300';

                    // Ruler positioning across [low*0.72 .. high*1.28]
                    const curP = f?.price ?? latestPrice;
                    const rulerLo = (v.fairPriceLow ?? 0) * 0.72;
                    const rulerHi = (v.fairPriceHigh ?? 1) * 1.28;
                    const rulerSpan = Math.max(0.01, rulerHi - rulerLo);
                    const toRulerPct = (p: number) =>
                      Math.max(2, Math.min(98, ((p - rulerLo) / rulerSpan) * 100));
                    const lowBandPct = v.fairPriceLow ? toRulerPct(v.fairPriceLow) : 31;
                    const highBandPct = v.fairPriceHigh ? toRulerPct(v.fairPriceHigh) : 61;
                    const markerPct =
                      v.fairPriceLow && v.fairPriceHigh && curP > 0
                        ? toRulerPct(curP)
                        : null;

                    return (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Scale className="h-3.5 w-3.5 text-cyan-400" />
                            <span className="font-semibold text-white">
                              公司合理估值测算
                            </span>
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-xs text-slate-300">
                              {v.valuationType}
                            </span>
                          </div>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${verdictToneCls}`}
                          >
                            {v.verdict}
                            {v.upsidePct !== null
                              ? ` (${v.upsidePct >= 0 ? '空间+' : '溢价'}${v.upsidePct.toFixed(1)}%)`
                              : ''}
                          </span>
                        </div>

                        {/* Fair Value Range Strip */}
                        {v.fairPriceLow && v.fairPriceMid && v.fairPriceHigh && (
                          <div className="rounded-lg border border-slate-700/80 bg-[#0b0f17] p-2.5">
                            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs tabular-nums">
                              <div>
                                <span className="text-xs text-slate-300">
                                  合理估值区间{' '}
                                </span>
                                <span className="font-mono text-sm font-bold text-white">
                                  ¥{v.fairPriceLow.toFixed(2)} ~ ¥{v.fairPriceHigh.toFixed(2)}
                                </span>
                                <span className="ml-2 font-mono text-xs text-cyan-300">
                                  中枢 ¥{v.fairPriceMid.toFixed(2)}
                                </span>
                              </div>
                              <span className="font-mono text-xs text-slate-300">
                                现价 ¥{curP.toFixed(2)}
                              </span>
                            </div>

                            {/* Visual Valuation Ruler */}
                            <div className="relative mt-2 h-2 w-full rounded-full bg-gradient-to-r from-rose-500/45 via-cyan-500/40 to-emerald-500/45">
                              {/* Fair value center band highlight */}
                              <div
                                className="absolute inset-y-0 rounded-full border border-cyan-400/60 bg-cyan-400/20"
                                style={{
                                  left: `${lowBandPct}%`,
                                  width: `${Math.max(8, highBandPct - lowBandPct)}%`,
                                }}
                              />
                              {markerPct !== null && (
                                <div
                                  title={`当前现价 ¥${curP.toFixed(2)}`}
                                  className="absolute -top-1 h-4 w-2 -translate-x-1/2 rounded-sm border border-slate-950 bg-white shadow"
                                  style={{ left: `${markerPct}%` }}
                                />
                              )}
                            </div>
                            <div className="mt-1 flex justify-between text-xs text-slate-300">
                              <span>低估区 (&lt;¥{v.fairPriceLow.toFixed(1)})</span>
                              <span>合理区间</span>
                              <span>偏贵区 (&gt;¥{v.fairPriceHigh.toFixed(1)})</span>
                            </div>
                          </div>
                        )}

                        {/* Multi-model weights breakdown */}
                        {v.models.length > 0 && (
                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                            {v.models.map((m) => (
                              <div
                                key={m.key}
                                className="flex items-center justify-between gap-2 rounded-lg border border-slate-700/80 bg-[#0b0f17] px-2.5 py-1.5 text-xs tabular-nums"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-medium text-slate-200">
                                      {m.name}
                                    </span>
                                    <span className="rounded bg-slate-800 px-1 text-xs text-slate-300">
                                      权重{m.weightPct}%
                                    </span>
                                  </div>
                                  <div className="truncate text-xs text-slate-300">
                                    {m.formulaNote}
                                  </div>
                                </div>
                                <span className="shrink-0 font-mono font-semibold text-cyan-300">
                                  ¥{m.fairPrice.toFixed(2)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* 4Y Historical Percentiles + Core Financial Health */}
                        <div className="grid grid-cols-2 gap-1.5 text-xs tabular-nums sm:grid-cols-4">
                          <div className="rounded bg-[#0b0f17] px-2 py-1">
                            <div className="text-xs text-slate-300">4年PE分位</div>
                            <div className="font-mono font-semibold text-white">
                              {v.pe4yPercentile !== null
                                ? `${v.pe4yPercentile.toFixed(0)}%分位`
                                : '--'}
                            </div>
                          </div>
                          <div className="rounded bg-[#0b0f17] px-2 py-1">
                            <div className="text-xs text-slate-300">4年PB分位</div>
                            <div className="font-mono font-semibold text-white">
                              {v.pb4yPercentile !== null
                                ? `${v.pb4yPercentile.toFixed(0)}%分位`
                                : '--'}
                            </div>
                          </div>
                          <div className="rounded bg-[#0b0f17] px-2 py-1">
                            <div className="text-xs text-slate-300">
                              ROE / 净利同比
                            </div>
                            <div className="font-mono font-semibold text-slate-200">
                              {f?.roeTtmPct !== null && f?.roeTtmPct !== undefined
                                ? `${f.roeTtmPct.toFixed(1)}%`
                                : '--'}
                              {' / '}
                              <span
                                className={
                                  (f?.profitYoYPct ?? 0) >= 0
                                    ? 'text-red-400'
                                    : 'text-emerald-400'
                                }
                              >
                                {f?.profitYoYPct !== null &&
                                f?.profitYoYPct !== undefined
                                  ? `${f.profitYoYPct >= 0 ? '+' : ''}${f.profitYoYPct.toFixed(1)}%`
                                  : '--'}
                              </span>
                            </div>
                          </div>
                          <div className="rounded bg-[#0b0f17] px-2 py-1">
                            <div className="text-xs text-slate-300">
                              毛利率 / 股息率
                            </div>
                            <div className="font-mono font-semibold text-slate-200">
                              {f?.grossMarginPct !== null &&
                              f?.grossMarginPct !== undefined
                                ? `${f.grossMarginPct.toFixed(0)}%`
                                : '--'}
                              {' / '}
                              <span className="text-amber-300">
                                {f?.dividendYieldPct !== null &&
                                f?.dividendYieldPct !== undefined
                                  ? `${f.dividendYieldPct.toFixed(2)}%`
                                  : '--'}
                              </span>
                            </div>
                          </div>
                        </div>

                        <p className="text-xs leading-relaxed text-slate-300">
                          定价逻辑：{v.methodologySummary}（财报基准期 {f?.reportDate ?? '--'}）
                        </p>
                      </div>
                    );
                  })()
                ) : (
                  <div className="py-8 text-center text-xs text-slate-300">
                    {loading ? '正在结合4年财报与分位测算合理估值...' : '暂无足够财报数据进行估值测算'}
                  </div>
                )}
              </div>

              {/* Right: Pull-up Distribution vs Bounce Distribution Diagnosis */}
              <div className="flex flex-col justify-between rounded-xl border border-slate-700/80 bg-[#131822] p-3.5 lg:col-span-5">
                {tacticDiag ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-white">
                        主力手法精判（拉高 vs 反弹出货）
                      </span>
                      <span
                        className={`shrink-0 rounded-md border px-2 py-0.5 text-xs font-bold ${tacticDiag.toneClass}`}
                      >
                        {tacticDiag.pattern}
                      </span>
                    </div>

                    <div className="rounded-lg border border-slate-700/80 bg-[#0b0f17] p-2.5 text-xs leading-relaxed text-slate-300">
                      {tacticDiag.actionAdvice}
                    </div>

                    <div className="space-y-1.5">
                      {tacticDiag.evidences.map((ev) => {
                        const dotCls =
                          ev.signal === 'bull'
                            ? 'bg-red-400'
                            : ev.signal === 'bear'
                              ? 'bg-emerald-400'
                              : ev.signal === 'warn'
                                ? 'bg-amber-400'
                                : 'bg-slate-400';
                        return (
                          <div
                            key={ev.title}
                            className="flex items-start gap-2 rounded-lg border border-slate-700/80 bg-[#0b0f17] px-2.5 py-1.5 text-xs"
                          >
                            <span
                              className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${dotCls}`}
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-slate-200">
                                {ev.title}
                              </div>
                              <div className="font-mono text-xs text-slate-300 tabular-nums">
                                {ev.detail}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="py-8 text-center text-xs text-slate-300">
                    正在结合60日结构与大小单拆解主力出货/吸筹手法...
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2.47 Individual Stock 1~5D Trend Projection & Market-Coupling Pre-Judgment */}
          {trendProjection && (
            <div className="rounded-xl border border-cyan-500/35 bg-[#131822] p-3.5 shadow-[0_0_24px_-12px_rgba(56,189,248,0.28)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700/80 pb-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-cyan-300" />
                  <span className="text-sm font-bold text-white">
                    未来 1~5 个交易日走势推演 × 大盘联动预判
                  </span>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-xs font-bold ${
                      trendProjection.tone === 'rose'
                        ? 'border-rose-400/60 bg-rose-500/20 text-rose-100'
                        : trendProjection.tone === 'amber'
                          ? 'border-amber-400/60 bg-amber-500/20 text-amber-100'
                          : trendProjection.tone === 'emerald'
                            ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-100'
                            : 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                    }`}
                  >
                    {trendProjection.stanceBadge}
                  </span>
                </div>
                <span className="rounded border border-purple-400/50 bg-purple-500/20 px-2 py-0.5 text-xs font-semibold text-purple-100">
                  大盘映射：{trendProjection.marketCouplingBadge}
                </span>
              </div>

              {/* Market-Linkage Pre-Judgment Callout */}
              <p className="mt-2 rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 py-2 text-xs leading-relaxed text-slate-100">
                <strong className="text-cyan-300">市场联动预判：</strong>
                {trendProjection.marketCouplingText}
              </p>

              {/* Visual 5-Anchor Price Track with Live Pulse Node */}
              {(() => {
                const { defensePrice, supportPrice, currentPrice, breakoutPrice, targetPrice } =
                  trendProjection.priceLadder;
                const span = Math.max(0.01, targetPrice - defensePrice);
                const pct = (p: number) =>
                  Math.max(2, Math.min(98, ((p - defensePrice) / span) * 100));
                const curPct = pct(currentPrice);
                return (
                  <div className="mt-2.5 rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 py-2">
                    <div className="relative h-2.5 rounded-full bg-gradient-to-r from-emerald-500/35 via-cyan-500/30 to-rose-500/35">
                      <span
                        title={`支撑 ¥${supportPrice.toFixed(2)}`}
                        className="absolute top-1/2 h-3 w-0.5 -translate-y-1/2 bg-cyan-300"
                        style={{ left: `${pct(supportPrice)}%` }}
                      />
                      <span
                        title={`突破位 ¥${breakoutPrice.toFixed(2)}`}
                        className="absolute top-1/2 h-3 w-0.5 -translate-y-1/2 bg-amber-300"
                        style={{ left: `${pct(breakoutPrice)}%` }}
                      />
                      <span
                        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                        style={{ left: `${curPct}%` }}
                      >
                        <span className="relative block h-3 w-3 rounded-full border-2 border-[#0d1424] bg-white shadow-[0_0_8px_rgba(255,255,255,0.75)]" />
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* 5-Anchor Price Ladder (Defense -> Support -> Current -> Breakout -> Target) */}
              <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-xs tabular-nums sm:grid-cols-5">
                <div className="rounded-lg border border-emerald-500/35 bg-[#0b0f17] px-2.5 py-1.5">
                  <div className="font-sans text-xs text-emerald-300">破位防守线</div>
                  <div className="mt-0.5 text-base font-black text-emerald-200">
                    ¥{trendProjection.priceLadder.defensePrice.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-lg border border-cyan-500/35 bg-[#0b0f17] px-2.5 py-1.5">
                  <div className="font-sans text-xs text-cyan-300">成本/均线支撑</div>
                  <div className="mt-0.5 text-base font-black text-cyan-100">
                    ¥{trendProjection.priceLadder.supportPrice.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-lg border border-white/25 bg-[#1b2844] px-2.5 py-1.5">
                  <div className="font-sans text-xs text-slate-200">当前实时价</div>
                  <div className="mt-0.5 text-base font-black text-white">
                    ¥{trendProjection.priceLadder.currentPrice.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-lg border border-amber-500/35 bg-[#0b0f17] px-2.5 py-1.5">
                  <div className="font-sans text-xs text-amber-300">突破确认位</div>
                  <div className="mt-0.5 text-base font-black text-amber-200">
                    ¥{trendProjection.priceLadder.breakoutPrice.toFixed(2)}
                  </div>
                </div>
                <div className="col-span-2 rounded-lg border border-rose-500/35 bg-[#0b0f17] px-2.5 py-1.5 sm:col-span-1">
                  <div className="font-sans text-xs text-rose-300">波段目标压力</div>
                  <div className="mt-0.5 text-base font-black text-rose-200">
                    ¥{trendProjection.priceLadder.targetPrice.toFixed(2)}
                  </div>
                </div>
              </div>

              {/* 3 Probabilistic Trajectory Scenarios */}
              <div className="mt-2.5 grid grid-cols-1 gap-2 lg:grid-cols-3">
                {trendProjection.scenarios.map((sc) => {
                  const barCls =
                    sc.tone === 'rose'
                      ? 'bg-rose-400'
                      : sc.tone === 'emerald'
                        ? 'bg-emerald-400'
                        : 'bg-cyan-400';
                  const pctCls =
                    sc.tone === 'rose'
                      ? 'text-rose-300'
                      : sc.tone === 'emerald'
                        ? 'text-emerald-300'
                        : 'text-cyan-300';
                  const borderCls =
                    sc.tone === 'rose'
                      ? 'border-l-rose-400'
                      : sc.tone === 'emerald'
                        ? 'border-l-emerald-400'
                        : 'border-l-cyan-400';

                  return (
                    <div
                      key={sc.key}
                      className={`rounded-lg border border-slate-700/80 border-l-[3px] ${borderCls} bg-[#0b0f17] p-2.5 text-xs`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white">{sc.title}</span>
                        <strong className={`shrink-0 font-mono text-sm ${pctCls}`}>
                          {sc.probPct}%
                        </strong>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className={`h-full ${barCls}`}
                          style={{ width: `${sc.probPct}%` }}
                        />
                      </div>
                      <p className="mt-2 leading-relaxed text-slate-200">
                        <span className="text-slate-300">触发：</span>
                        {sc.triggerCondition}
                      </p>
                      <p className="mt-1 leading-relaxed text-slate-200">
                        <span className="text-slate-300">路径：</span>
                        {sc.expectedPath}
                      </p>
                      <p className="mt-1 leading-relaxed text-amber-200">
                        <span className="font-semibold text-amber-300">应对：</span>
                        {sc.actionRule}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 2.48 60D Chip Distribution & Multi-MA Cost Profile (Tonghuashun L2 style) */}
          {detail?.chipProfile60d && (
            <div className="rounded-xl border border-slate-700/80 bg-[#131822] p-3.5">
              {(() => {
                const cp = detail.chipProfile60d;
                const maxBinW = Math.max(...cp.bins.map((b) => b.weightPct), 1);
                const costDiffPct =
                  cp.avgCostPrice > 0 && latestPrice > 0
                    ? ((latestPrice - cp.avgCostPrice) / cp.avgCostPrice) * 100
                    : 0;
                const maList = [
                  { label: 'MA5', val: cp.ma5 },
                  { label: 'MA10', val: cp.ma10 },
                  { label: 'MA20', val: cp.ma20 },
                  { label: 'MA60', val: cp.ma60 },
                ];
                return (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-white">
                          60日主力筹码分布与均线成本
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-xs font-semibold ${
                            cp.maAlignment === '多头排列'
                              ? 'bg-red-500/15 text-red-300'
                              : cp.maAlignment === '空头压制'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {cp.maAlignment}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums">
                        <span className="text-slate-300">
                          60日平均成本{' '}
                          <strong className="text-amber-300">
                            ¥{cp.avgCostPrice.toFixed(2)}
                          </strong>{' '}
                          <span
                            className={
                              costDiffPct >= 0 ? 'text-red-300' : 'text-emerald-300'
                            }
                          >
                            ({costDiffPct >= 0 ? '浮盈+' : '浮亏'}
                            {costDiffPct.toFixed(1)}%)
                          </span>
                        </span>
                        <span className="text-slate-300">
                          获利盘{' '}
                          <strong
                            className={
                              cp.profitRatioPct >= 75
                                ? 'text-red-300'
                                : cp.profitRatioPct <= 25
                                  ? 'text-emerald-300'
                                  : 'text-cyan-300'
                            }
                          >
                            {cp.profitRatioPct.toFixed(0)}%
                          </strong>
                        </span>
                        <span className="text-slate-300">
                          70%集中度 {cp.concentrationPct.toFixed(1)}%
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
                      {/* Horizontal Chip Distribution Histogram (Top price down to bottom price) */}
                      <div className="space-y-1 rounded-lg border border-slate-700/80 bg-[#0b0f17] p-2.5 lg:col-span-8">
                        {[...cp.bins].reverse().map((bin, idx) => {
                          const wPct = Math.min(100, (bin.weightPct / maxBinW) * 100);
                          const isCostBin =
                            cp.avgCostPrice >= bin.lowPrice &&
                            cp.avgCostPrice <= bin.highPrice + 0.01;
                          return (
                            <div
                              key={`${bin.lowPrice}-${idx}`}
                              className="flex items-center gap-2 font-mono text-xs tabular-nums"
                            >
                              <span className="w-16 shrink-0 text-right text-slate-300">
                                {bin.midPrice.toFixed(2)}
                              </span>
                              <div className="relative h-2.5 flex-1 overflow-hidden rounded-sm bg-slate-900">
                                <div
                                  className={`h-full rounded-sm ${
                                    bin.isBelowCurrent
                                      ? 'bg-red-500/75'
                                      : 'bg-emerald-500/65'
                                  }`}
                                  style={{ width: `${Math.max(2, wPct)}%` }}
                                />
                              </div>
                              <span className="w-10 shrink-0 text-right text-slate-300">
                                {bin.weightPct.toFixed(0)}%
                              </span>
                              <span className="w-14 shrink-0 text-right text-xs">
                                {isCostBin ? (
                                  <span className="rounded bg-amber-500/20 px-1 text-amber-300">
                                    成本峰
                                  </span>
                                ) : bin.mainNetYi !== 0 ? (
                                  <span
                                    className={
                                      bin.mainNetYi >= 0
                                        ? 'text-red-300'
                                        : 'text-emerald-300'
                                    }
                                  >
                                    {bin.mainNetYi >= 0 ? '+' : ''}
                                    {bin.mainNetYi.toFixed(1)}亿
                                  </span>
                                ) : (
                                  '--'
                                )}
                              </span>
                            </div>
                          );
                        })}
                        <div className="flex items-center justify-between pt-1 text-xs text-slate-300">
                          <span>红条 = 现价下方获利筹码 · 绿条 = 上方套牢盘</span>
                          <span>右侧数字 = 60日该价位区主力净买/卖</span>
                        </div>
                      </div>

                      {/* Multi-Period Moving Average Support/Resistance Matrix */}
                      <div className="grid grid-cols-2 gap-2 lg:col-span-4">
                        {maList.map((m) => {
                          const above = latestPrice >= m.val;
                          const gapPct =
                            m.val > 0 ? ((latestPrice - m.val) / m.val) * 100 : 0;
                          return (
                            <div
                              key={m.label}
                              className="flex flex-col justify-between rounded-lg border border-slate-700/80 bg-[#0b0f17] p-2.5 text-xs tabular-nums"
                            >
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-semibold text-slate-300">
                                  {m.label}
                                </span>
                                <span
                                  className={`rounded px-1 text-xs ${
                                    above
                                      ? 'bg-red-500/15 text-red-300'
                                      : 'bg-emerald-500/15 text-emerald-300'
                                  }`}
                                >
                                  {above ? '支撑' : '压力'}
                                </span>
                              </div>
                              <div className="mt-1 font-mono text-sm font-bold text-white">
                                ¥{m.val.toFixed(2)}
                              </div>
                              <div
                                className={`font-mono text-xs ${
                                  above ? 'text-red-300' : 'text-emerald-300'
                                }`}
                              >
                                {gapPct >= 0 ? '线上+' : '线下'}
                                {gapPct.toFixed(1)}%
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* 2.5 Brokerage Level-2 VIP: Order Book, Outer/Inner Pressure, Valuation & LHB Seats */}
          {(quote || detail?.levels20d || (detail?.lhbSeats?.length ?? 0) > 0) && (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
              {/* Order Book & Active Buy/Sell Ratio */}
              <div className="rounded-xl border border-slate-700/80 bg-[#131822] p-3.5 lg:col-span-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">
                    买卖盘口与内外盘压
                  </span>
                  {quote && quote.outerVol + quote.innerVol > 0 && (
                    <span className="font-mono text-xs text-slate-300">
                      外盘{' '}
                      {(
                        (quote.outerVol / (quote.outerVol + quote.innerVol)) *
                        100
                      ).toFixed(0)}
                      %
                    </span>
                  )}
                </div>

                {quote && quote.outerVol + quote.innerVol > 0 && (
                  <div className="mt-2 space-y-1 text-xs tabular-nums">
                    <div className="flex justify-between font-mono">
                      <span className="text-red-400">
                        主动外盘 {(quote.outerVol / 10000).toFixed(1)}万手
                      </span>
                      <span className="text-emerald-400">
                        主动内盘 {(quote.innerVol / 10000).toFixed(1)}万手
                      </span>
                    </div>
                    <div className="flex h-2 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="bg-red-500"
                        style={{
                          width: `${
                            (quote.outerVol /
                              (quote.outerVol + quote.innerVol)) *
                            100
                          }%`,
                        }}
                      />
                      <div
                        className="bg-emerald-500"
                        style={{
                          width: `${
                            (quote.innerVol /
                              (quote.outerVol + quote.innerVol)) *
                            100
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {(() => {
                  const bids = detail?.orderBook?.bids?.length
                    ? detail.orderBook.bids.map((b) => ({
                        price: b.price,
                        lots: b.volumeLots,
                      }))
                    : (quote?.orderBook.bids ?? []);
                  const asks = detail?.orderBook?.asks?.length
                    ? detail.orderBook.asks.map((a) => ({
                        price: a.price,
                        lots: a.volumeLots,
                      }))
                    : (quote?.orderBook.asks ?? []);
                  if (bids.length === 0 && asks.length === 0) {
                    return (
                      <div className="mt-2.5 rounded border border-slate-700/80 bg-[#0b0f17] px-2.5 py-2 text-xs text-slate-300">
                        盘后休市或封板阶段挂单清空，可参考上方内外盘成交比及今日均价线{' '}
                        {quote?.avgPrice ? `${quote.avgPrice.toFixed(2)} 元` : ''}
                      </div>
                    );
                  }
                  const maxLots = Math.max(
                    ...bids.map((x) => x.lots),
                    ...asks.map((x) => x.lots),
                    1
                  );
                  const weibiPct = detail?.orderBook?.weibiPct;
                  return (
                    <div className="mt-2.5 space-y-2">
                      {typeof weibiPct === 'number' && (
                        <div className="flex items-center justify-between font-mono text-xs tabular-nums text-slate-300">
                          <span>
                            五档委比{' '}
                            <strong
                              className={
                                weibiPct >= 0 ? 'text-red-400' : 'text-emerald-400'
                              }
                            >
                              {weibiPct >= 0 ? '+' : ''}
                              {weibiPct.toFixed(1)}%
                            </strong>
                          </span>
                          <span>
                            委差{' '}
                            <strong
                              className={
                                (detail?.orderBook?.weichaLots ?? 0) >= 0
                                  ? 'text-red-400'
                                  : 'text-emerald-400'
                              }
                            >
                              {(detail?.orderBook?.weichaLots ?? 0) >= 0 ? '+' : ''}
                              {detail?.orderBook?.weichaLots ?? 0}手
                            </strong>
                          </span>
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                        <div className="space-y-0.5">
                          {bids.slice(0, 5).map((b, idx) => (
                            <div
                              key={`b-${idx}`}
                              className="relative flex justify-between overflow-hidden rounded bg-[#0b0f17] px-1.5 py-0.5"
                            >
                              <div
                                className="pointer-events-none absolute inset-y-0 right-0 bg-red-500/20"
                                style={{
                                  width: `${Math.max(4, (b.lots / maxLots) * 100)}%`,
                                }}
                              />
                              <span className="relative text-slate-300">买{idx + 1}</span>
                              <span className="relative text-red-300">
                                {b.price.toFixed(2)}
                              </span>
                              <span className="relative text-slate-200">{b.lots}</span>
                            </div>
                          ))}
                        </div>
                        <div className="space-y-0.5">
                          {asks.slice(0, 5).map((a, idx) => (
                            <div
                              key={`a-${idx}`}
                              className="relative flex justify-between overflow-hidden rounded bg-[#0b0f17] px-1.5 py-0.5"
                            >
                              <div
                                className="pointer-events-none absolute inset-y-0 left-0 bg-emerald-500/20"
                                style={{
                                  width: `${Math.max(4, (a.lots / maxLots) * 100)}%`,
                                }}
                              />
                              <span className="relative text-slate-300">卖{idx + 1}</span>
                              <span className="relative text-emerald-300">
                                {a.price.toFixed(2)}
                              </span>
                              <span className="relative text-slate-200">{a.lots}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Valuation & 20D Chip Box Levels */}
              <div className="rounded-xl border border-slate-700/80 bg-[#131822] p-3.5 lg:col-span-4">
                <div className="text-xs font-semibold text-white">
                  估值市值 · 20日箱体支撑/压力
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs tabular-nums">
                  <div className="rounded-lg bg-[#0b0f17] px-2.5 py-1.5">
                    <div className="text-xs text-slate-300">流通 / 总市值</div>
                    <div className="font-mono font-semibold text-white">
                      {quote?.circMvYi ? `${quote.circMvYi.toFixed(0)}亿` : '--'}{' '}
                      <span className="text-slate-300">
                        / {quote?.totalMvYi ? `${quote.totalMvYi.toFixed(0)}亿` : '--'}
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#0b0f17] px-2.5 py-1.5">
                    <div className="text-xs text-slate-300">PE(TTM) / PB</div>
                    <div className="font-mono font-semibold text-cyan-300">
                      {quote?.peTtm ? quote.peTtm.toFixed(1) : '--'}{' '}
                      <span className="text-slate-300">
                        / {quote?.pb ? quote.pb.toFixed(2) : '--'}
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#0b0f17] px-2.5 py-1.5">
                    <div className="text-xs text-slate-300">20日均价 / 振幅</div>
                    <div className="font-mono font-semibold text-amber-300">
                      {detail?.levels20d ? detail.levels20d.avg20Close.toFixed(2) : '--'}{' '}
                      <span className="text-slate-300">
                        · {quote ? `${quote.amplitudePct.toFixed(1)}%` : '--'}
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#0b0f17] px-2.5 py-1.5">
                    <div className="text-xs text-slate-300">20日低支撑 / 高压</div>
                    <div className="font-mono font-semibold">
                      <span className="text-emerald-400">
                        {detail?.levels20d ? detail.levels20d.low20.toFixed(2) : '--'}
                      </span>
                      <span className="mx-1 text-slate-300">/</span>
                      <span className="text-red-400">
                        {detail?.levels20d ? detail.levels20d.high20.toFixed(2) : '--'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* LHB Specific Seat Breakdown */}
              <div className="rounded-xl border border-slate-700/80 bg-[#131822] p-3.5 lg:col-span-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">
                    近期龙虎榜席位透视
                  </span>
                  {detail?.lhbSeats?.[0] && (
                    <span className="font-mono text-xs text-slate-300">
                      {detail.lhbSeats[0].tradeDate}
                    </span>
                  )}
                </div>
                {detail?.lhbSeats && detail.lhbSeats.length > 0 ? (
                  <div className="mt-2 max-h-36 space-y-1 overflow-y-auto pr-1 text-xs tabular-nums">
                    {detail.lhbSeats.slice(0, 6).map((seat, i) => {
                      const isInst = seat.deptName.includes('机构');
                      const isNorth = seat.deptName.includes('股通');
                      const isLhasa = seat.deptName.includes('拉萨');
                      return (
                        <div
                          key={`${seat.side}-${seat.deptName}-${i}`}
                          className="flex items-center justify-between gap-2 rounded bg-[#0b0f17] px-2 py-1"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span
                              className={`shrink-0 rounded px-1 py-0.5 text-xs font-medium ${
                                seat.side === 'buy'
                                  ? 'bg-red-500/15 text-red-300'
                                  : 'bg-emerald-500/15 text-emerald-300'
                              }`}
                            >
                              {seat.side === 'buy' ? '买' : '卖'}
                            </span>
                            <span
                              className={`truncate ${
                                isInst
                                  ? 'font-semibold text-purple-300'
                                  : isNorth
                                  ? 'font-semibold text-cyan-300'
                                  : isLhasa
                                  ? 'text-slate-300'
                                  : 'text-slate-200'
                              }`}
                            >
                              {seat.deptName}
                            </span>
                          </div>
                          <span
                            className={`shrink-0 font-mono ${
                              seat.netWan >= 0 ? 'text-red-400' : 'text-emerald-400'
                            }`}
                          >
                            {seat.netWan >= 0 ? '+' : ''}
                            {(seat.netWan / 10000).toFixed(2)}亿
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="mt-2.5 rounded border border-slate-700/80 bg-[#0b0f17] px-2.5 py-4 text-center text-xs text-slate-300">
                    近期无上榜龙虎榜营业部记录
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2.6 Long-Window LHB 60-Seat Lifecycle Trace & Block Trades */}
          {stockTrace &&
            ((stockTrace.lhbSummary?.seatTraces?.length ?? 0) > 0 ||
              (stockTrace.blockTrades?.length ?? 0) > 0) && (
              <div className="space-y-3">
                {stockTrace.lhbSummary.seatTraces.length > 0 && (
                  <div className="rounded-xl border border-slate-700/80 bg-[#131822] p-3.5">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                        <History className="h-3.5 w-3.5 text-amber-300" />
                        近60次龙虎榜席位轨迹溯源（进出时间 · 留存状态）
                      </span>
                      <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-slate-300">
                        <span>上榜 {stockTrace.lhbSummary.appearancesCount} 次</span>
                        <span
                          className={
                            stockTrace.lhbSummary.categoryTotals.instWan >= 0
                              ? 'text-red-300'
                              : 'text-emerald-300'
                          }
                        >
                          机构 {stockTrace.lhbSummary.categoryTotals.instWan >= 0 ? '↑' : '↓'}
                          {Math.abs(stockTrace.lhbSummary.categoryTotals.instWan)}万
                        </span>
                        <span>游资 {stockTrace.lhbSummary.categoryTotals.hotMoneyWan}万</span>
                      </div>
                    </div>

                    <div className="grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto pr-1 md:grid-cols-2">
                      {stockTrace.lhbSummary.seatTraces.map((s) => (
                        <div
                          key={s.deptName}
                          className="rounded-lg border border-slate-700/75 bg-[#0b0f17] px-2.5 py-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span
                                className={`shrink-0 rounded border px-1.5 py-0.5 text-xs font-semibold ${
                                  SEAT_BADGE[s.category]
                                }`}
                              >
                                {s.category}
                              </span>
                              <span title={s.deptName} className="truncate font-medium text-white">
                                {s.deptName}
                              </span>
                            </div>
                            <strong
                              className={`shrink-0 font-mono tabular-nums ${
                                s.netRetentionWan >= 0 ? 'text-red-400' : 'text-emerald-400'
                              }`}
                            >
                              {s.netRetentionWan >= 0 ? '↑' : '↓'}
                              {Math.abs(s.netRetentionWan)}万
                            </strong>
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-2 font-mono text-xs text-slate-400">
                            <span>
                              {s.firstDate === s.lastDate
                                ? `上榜 ${s.firstDate}`
                                : `${s.firstDate.slice(5)}→${s.lastDate.slice(5)} (${s.appearances}次)`}
                            </span>
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-sans text-xs text-cyan-200">
                              {s.statusTag}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {(stockTrace.blockTrades?.length ?? 0) > 0 && (
                  <div className="rounded-xl border border-slate-700/80 bg-[#131822] p-3.5">
                    <div className="mb-2 flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                        <ArrowLeftRight className="h-3.5 w-3.5 text-cyan-300" />
                        大宗交易大额筹码转手追踪
                      </span>
                      <span className="font-mono text-slate-300">
                        近 {stockTrace.blockTrades!.length} 笔
                      </span>
                    </div>
                    <div className="grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto pr-1 md:grid-cols-2 lg:grid-cols-3">
                      {stockTrace.blockTrades!.map((b, i) => (
                        <div
                          key={`${b.tradeDate}-${i}`}
                          className="rounded-lg border border-slate-700/75 bg-[#0b0f17] px-2.5 py-1.5 text-xs"
                        >
                          <div className="flex items-center justify-between font-mono">
                            <span className="text-slate-300">{b.tradeDate}</span>
                            <span className="font-bold text-white">
                              ¥{b.dealPrice.toFixed(2)}{' '}
                              <span
                                className={
                                  b.premiumPct >= 0 ? 'text-red-300' : 'text-emerald-300'
                                }
                              >
                                ({formatArrowPct(b.premiumPct, 1)})
                              </span>
                            </span>
                            <span className="font-semibold text-cyan-200">{b.dealAmtWan}万</span>
                          </div>
                          <div className="mt-1 truncate text-xs text-slate-400">
                            买：{b.buyerName}
                          </div>
                          <div className="truncate text-xs text-slate-400">
                            卖：{b.sellerName}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

          {/* 2.8 Latest Announcements & Risk-Radar ("公告排雷针") */}
          {detail?.notices && detail.notices.length > 0 && (() => {
            const riskCount = detail.notices.filter(
              (n) => n.severity === 'risk'
            ).length;
            const posCount = detail.notices.filter(
              (n) => n.severity === 'positive'
            ).length;
            return (
              <div className="rounded-xl border border-slate-700/80 bg-[#131822] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                    <ShieldAlert
                      className={`h-3.5 w-3.5 ${
                        riskCount > 0 ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    />
                    公告排雷针 · 最新交易所公告
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {riskCount > 0 ? (
                      <span className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 font-medium text-rose-300">
                        检出 {riskCount} 条风险提示（减持/问询/预亏/解禁等）
                      </span>
                    ) : (
                      <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                        近 8 条公告未见减持/问询等明显雷区
                      </span>
                    )}
                    {posCount > 0 && (
                      <span className="rounded border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-amber-300">
                        {posCount} 条催化利好
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-2.5 grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto pr-1 md:grid-cols-2">
                  {detail.notices.map((n) => {
                    const badge =
                      n.severity === 'risk'
                        ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                        : n.severity === 'positive'
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                          : 'border-slate-700 bg-slate-800/80 text-slate-300';
                    const badgeText =
                      n.severity === 'risk'
                        ? '排雷警示'
                        : n.severity === 'positive'
                          ? '催化利好'
                          : n.category.slice(0, 6);
                    return (
                      <div
                        key={n.id}
                        className={`flex items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                          n.severity === 'risk'
                            ? 'border-rose-500/30 bg-rose-950/15'
                            : 'border-slate-700/80 bg-[#0b0f17]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs text-slate-300 tabular-nums">
                              {n.date}
                            </span>
                            <span
                              className={`rounded border px-1 py-0.2 text-xs font-medium ${badge}`}
                            >
                              {badgeText}
                            </span>
                          </div>
                          <div className="mt-0.5 line-clamp-2 leading-snug text-slate-200">
                            {n.title}
                          </div>
                        </div>
                        {n.url && (
                          <a
                            href={n.url}
                            target="_blank"
                            rel="noreferrer"
                            className="shrink-0 pt-0.5 text-slate-300 hover:text-cyan-300"
                            title="查看公告原文"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* 3. Multi-Quarter Holdings Timeline + Detailed Institutional Seats */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            <div className="rounded-xl border border-slate-700/80 bg-[#131822] p-3.5 lg:col-span-5">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                  <TrendingUp className="h-3.5 w-3.5 text-cyan-400" />
                  多期国家队持仓演变
                </span>
                <span className="text-slate-300">{timeline.length} 期</span>
              </div>

              {timeline.length > 0 ? (
                <div className="mt-3 flex items-end gap-2 pt-2">
                  {timeline.map((t, idx) => {
                    const hPx = Math.max(12, (t.totalHoldWan / maxHistHold) * 64);
                    const prev = idx > 0 ? timeline[idx - 1].totalHoldWan : null;
                    const isInc = prev !== null && t.totalHoldWan > prev;
                    const isDec = prev !== null && t.totalHoldWan < prev;
                    return (
                      <div
                        key={t.period}
                        className="flex flex-1 flex-col items-center gap-1 tabular-nums"
                      >
                        <span className="font-mono text-xs text-slate-300">
                          {t.totalHoldWan >= 10000
                            ? `${(t.totalHoldWan / 10000).toFixed(1)}亿`
                            : `${t.totalHoldWan.toFixed(0)}万`}
                        </span>
                        <div className="flex h-16 w-full items-end justify-center">
                          <div
                            className={`w-full max-w-[28px] rounded-t ${
                              isInc
                                ? 'bg-red-500/85'
                                : isDec
                                ? 'bg-emerald-500/85'
                                : 'bg-blue-500/80'
                            }`}
                            style={{ height: `${hPx}px` }}
                          />
                        </div>
                        <span className="font-mono text-xs text-slate-300">
                          {t.period.slice(2, 7)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-8 text-center text-xs text-slate-300">
                  {loading ? '加载季报历史...' : '暂无国家队前十流通股东记录'}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-700/80 bg-[#131822] p-3.5 lg:col-span-7">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                  <Layers className="h-3.5 w-3.5 text-purple-400" />
                  当期国家队席位详情
                </span>
                <span className="text-slate-300">
                  {stockRecords.length > 0
                    ? `共 ${stockRecords.length} 路机构持仓`
                    : '全市场资金异动标的非必须入围季报前十'}
                </span>
              </div>

              {stockRecords.length > 0 ? (
                <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1 text-xs">
                  {stockRecords.map((r, idx) => {
                    const color = INSTITUTION_COLORS[r.institution];
                    return (
                      <div
                        key={`${r.holderName}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 py-2"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium"
                            style={{
                              backgroundColor: `${color}28`,
                              color,
                            }}
                          >
                            {r.institution}
                          </span>
                          <span className="truncate text-slate-200">
                            {r.holderName}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 font-mono tabular-nums">
                          <span className="text-slate-300">
                            {(r.holdAmount / 10000).toFixed(0)}万股 (
                            {r.holdFloatRatio.toFixed(2)}%)
                          </span>
                          <span className="font-semibold text-white">
                            {r.marketValueYi.toFixed(2)}亿
                          </span>
                          <span
                            className={
                              r.changeType === '新进'
                                ? 'text-purple-400'
                                : r.changeType === '增持'
                                ? 'text-red-400'
                                : r.changeType === '减持'
                                ? 'text-emerald-400'
                                : 'text-slate-300'
                            }
                          >
                            {r.changeType}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 py-6 text-center text-xs text-slate-300">
                  该股票暂未在最新季报国家队（汇金/证金/社保/养老金）前十大流通股中披露，属于盘中活跃主力/机构/杠杆资金异动标的。
                </div>
              )}
            </div>
          </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
