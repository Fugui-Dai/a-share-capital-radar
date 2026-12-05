'use client';

import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Compass,
  Gem,
  Radar,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { EtfSharesPayload } from '@/app/api/etf/shares/route';
import type { LongTrajectoryPayload } from '@/app/api/market/long-trajectory/route';
import type { UnusualAlertItem } from '@/app/api/market/news/route';
import type {
  DailyTrajectoryPoint,
  IntradayBucketPoint,
} from '@/app/api/market/trajectory/route';
import { evaluateNationalTeamCaution } from '@/lib/caution-signal';
import { formatArrowYiSmart } from '@/lib/market-utils';
import { evaluateMarketQuantAdvice } from '@/lib/quant-advisor';
import TermTip from '@/components/TermTip';
import { LiveFlashNumber } from '@/components/LiveTickerValue';
import type {
  EtfRealtimeItem,
  MarketFlowPayload,
  ResonanceScore,
} from '@/lib/types';

interface CapitalSignalBarProps {
  etfItems: EtfRealtimeItem[];
  totalTurnoverYi?: number;
  alertCount?: number;
  resonanceScore?: ResonanceScore;
  etfShares: EtfSharesPayload | null;
  longData?: LongTrajectoryPayload | null;
  dailyTrajectory?: DailyTrajectoryPoint[];
  intradayTrajectory?: IntradayBucketPoint[];
  marketFlow: MarketFlowPayload | null;
  unusualAlerts?: UnusualAlertItem[];
  holdingsCount?: number;
  onOpenArchive?: (target: 'holdings' | 'etf') => void;
}

function BattleEnergyBar({
  buyYi,
  sellYi,
  buyPct,
  buyLabel = '买',
  sellLabel = '卖',
  tooltip,
}: {
  buyYi: number;
  sellYi: number;
  buyPct: number;
  buyLabel?: string;
  sellLabel?: string;
  tooltip?: string;
}) {
  return (
    <div title={tooltip} className="w-full space-y-1">
      <div className="flex items-center justify-between gap-2 font-mono text-xs tabular-nums">
        <span className="font-semibold text-red-400">
          {buyLabel} ↑{buyYi >= 100 ? buyYi.toFixed(0) : buyYi.toFixed(1)}亿
        </span>
        <span className="text-xs font-medium text-slate-400">
          {Math.round(buyPct)}% : {Math.round(100 - buyPct)}%
        </span>
        <span className="font-semibold text-emerald-400">
          {sellLabel} ↓{sellYi >= 100 ? sellYi.toFixed(0) : sellYi.toFixed(1)}亿
        </span>
      </div>
      <div className="relative flex h-1.5 w-full gap-0.5 overflow-hidden rounded-[2px] bg-[#161c26]">
        <div
          className="h-full rounded-l-[2px] bg-red-500 transition-all duration-500"
          style={{ width: `${buyPct}%` }}
        />
        <div
          className="h-full rounded-r-[2px] bg-emerald-500 transition-all duration-500"
          style={{ width: `${100 - buyPct}%` }}
        />
      </div>
    </div>
  );
}

/**
 * 3-Column Financial Command Deck:
 * Left: Today's Main Force (4-tier Institutional vs Retail + Margin)
 * Middle: National Team Action & Multi-Frequency Retreat Alert Radar
 * Right: 4-Factor Quant Regime, Suggested Position Sizing & Style Bias
 */
export default function CapitalSignalBar({
  etfItems,
  totalTurnoverYi,
  alertCount = 0,
  resonanceScore,
  etfShares,
  longData,
  dailyTrajectory,
  intradayTrajectory,
  marketFlow,
  unusualAlerts,
  holdingsCount,
  onOpenArchive,
}: CapitalSignalBarProps) {
  const topEtf = useMemo(
    () => [...etfItems].sort((a, b) => b.volumeRatio - a.volumeRatio)[0] ?? null,
    [etfItems]
  );

  const fourTier = marketFlow?.fourTierFlow;
  const margin = marketFlow?.marginFlow;
  const mainNet =
    fourTier?.mainYi ?? marketFlow?.totalSectorMainNetYi ?? null;

  const mainBuySell = useMemo(() => {
    const sectors = marketFlow?.sectors ?? [];
    if (sectors.length === 0) return null;
    const buyYi = sectors.reduce((s, x) => s + Math.max(0, x.inAmountYi), 0);
    const sellYi = sectors.reduce((s, x) => s + Math.max(0, x.outAmountYi), 0);
    const total = buyYi + sellYi;
    const buyPct =
      total > 0 ? Math.max(8, Math.min(92, (buyYi / total) * 100)) : 50;
    return { buyYi, sellYi, buyPct };
  }, [marketFlow?.sectors]);

  const nationalBuySell = useMemo(() => {
    const bars = (etfShares?.dailyFlowBars ?? []).slice(-10);
    const buy10dYi = bars
      .filter((b) => b.netFlowYi > 0)
      .reduce((s, b) => s + b.netFlowYi, 0);
    const sell10dYi = bars
      .filter((b) => b.netFlowYi < 0)
      .reduce((s, b) => s + Math.abs(b.netFlowYi), 0);
    const total10d = buy10dYi + sell10dYi;
    const buyPct =
      total10d > 0
        ? Math.max(8, Math.min(92, (buy10dYi / total10d) * 100))
        : 50;

    const intra = intradayTrajectory ?? [];
    const intraBuyYi = intra
      .filter((b) => b.isUpBar)
      .reduce((s, b) => s + b.etfTurnoverYi, 0);
    const intraSellYi = intra
      .filter((b) => !b.isUpBar)
      .reduce((s, b) => s + b.etfTurnoverYi, 0);

    return {
      has10d: bars.length > 0,
      daysCount: bars.length,
      buy10dYi,
      sell10dYi,
      buyPct,
      hasIntra: intra.length > 0,
      intraBuyYi,
      intraSellYi,
    };
  }, [etfShares?.dailyFlowBars, intradayTrajectory]);

  const caution = useMemo(
    () =>
      evaluateNationalTeamCaution(
        longData,
        dailyTrajectory,
        etfShares,
        fourTier
      ),
    [longData, dailyTrajectory, etfShares, fourTier]
  );

  const advice = useMemo(
    () =>
      evaluateMarketQuantAdvice({
        marketFlow,
        caution,
        resonanceScore,
        etfShares,
        dailyTrajectory,
        longData,
        alertCount,
        unusualAlerts,
      }),
    [
      marketFlow,
      caution,
      resonanceScore,
      etfShares,
      dailyTrajectory,
      longData,
      alertCount,
      unusualAlerts,
    ]
  );

  const mainVerdict = useMemo(() => {
    if (mainNet === null) {
      return {
        label: '读取流向中...',
        badgeCls: 'border-slate-700 bg-slate-800/70 text-slate-300',
        summary: '等待两市最新资金成交统计',
      };
    }
    const abs = Math.abs(mainNet);
    if (abs < 25) {
      return {
        label: '主力小幅观望',
        badgeCls: 'border-slate-600/60 bg-slate-800/80 text-slate-200',
        summary: `大资金全天观望为主，净变动 ${formatArrowYiSmart(mainNet)}`,
      };
    }
    if (mainNet >= 150) {
      return {
        label: '主力大举扫货',
        badgeCls: 'border-rose-500/45 bg-rose-500/20 text-rose-200',
        summary: `两市大资金积极抢筹，净买入 ${formatArrowYiSmart(mainNet)}`,
      };
    }
    if (mainNet >= 25) {
      return {
        label: '主力温和进场',
        badgeCls: 'border-red-500/35 bg-red-500/15 text-red-200',
        summary: `大资金偏多买入，净流入 ${formatArrowYiSmart(mainNet)}`,
      };
    }
    if (mainNet <= -150) {
      return {
        label: '主力明显撤退',
        badgeCls: 'border-emerald-500/45 bg-emerald-500/20 text-emerald-200',
        summary: `大资金兑现抛压较大，净卖出 ${formatArrowYiSmart(mainNet)}`,
      };
    }
    return {
      label: '主力小幅流出',
      badgeCls: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200',
      summary: `大资金小幅减仓观望，净流出 ${formatArrowYiSmart(mainNet)}`,
    };
  }, [mainNet]);

  const tierHint = useMemo(() => {
    if (!fourTier) return null;
    if (fourTier.mainYi < -30 && fourTier.smallYi > 30) {
      return '大资金卖 · 散户接盘';
    }
    if (fourTier.mainYi > 30 && fourTier.smallYi < -30) {
      return '散户卖 · 大资金吸筹';
    }
    if (fourTier.mainYi > 30 && fourTier.smallYi > 30) {
      return '机构散户同步做多';
    }
    if (fourTier.mainYi < -30 && fourTier.smallYi < -30) {
      return '场内整体偏谨慎';
    }
    return '多空分歧不大';
  }, [fourTier]);

  const net5d = etfShares?.period5dNetFlowYi;
  const net10d = etfShares?.period10dNetFlowYi;
  const score = resonanceScore?.totalScore;

  const teamVerdict = useMemo(() => {
    if (caution.level === 'evacuate') {
      return {
        label: '触发撤退警报',
        badgeCls: 'border-rose-500/60 bg-rose-500/25 text-rose-100',
        detail:
          caution.retreatReasons[0] ??
          `半年累计净撤 ${Math.abs(caution.flow6mYi).toFixed(0)}亿`,
      };
    }
    const ratio = topEtf?.volumeRatio ?? 0;
    if (alertCount >= 2 || ratio >= 1.5) {
      return {
        label: '明显出手护盘',
        badgeCls: 'border-rose-500/50 bg-rose-500/20 text-rose-200',
        detail: `${alertCount > 0 ? `${alertCount}只` : '核心'}大盘ETF放量（${topEtf?.indexName ?? '宽基'} ${ratio.toFixed(2)}x）`,
      };
    }
    if (alertCount === 1 || ratio >= 1.2) {
      return {
        label: '小幅托底',
        badgeCls: 'border-amber-500/45 bg-amber-500/15 text-amber-200',
        detail: `${topEtf?.indexName ?? '大盘ETF'} 放量 ${ratio.toFixed(2)}x 局部托底`,
      };
    }
    return {
      label: '国队暂观望',
      badgeCls: 'border-slate-700 bg-slate-800/70 text-slate-300',
      detail: topEtf
        ? `大盘ETF平稳（${topEtf.indexName} ${ratio.toFixed(2)}x）`
        : '大盘ETF成交平稳，无异常放量',
    };
  }, [caution, alertCount, topEtf]);

  const teamFrameCls =
    caution.level === 'evacuate'
      ? 'border-rose-500/45 bg-[#120e14]'
      : caution.level === 'caution'
        ? 'border-amber-500/35 bg-[#12110e]'
        : '';

  const regimeColors: Record<string, { badge: string; bar: string; text: string }> = {
    积极做多: {
      badge: 'border-red-500/40 bg-red-500/15 text-red-200',
      bar: 'bg-red-500',
      text: 'text-red-400',
    },
    结构轮动: {
      badge: 'border-sky-500/35 bg-sky-500/15 text-sky-200',
      bar: 'bg-sky-400',
      text: 'text-sky-300',
    },
    控仓防守: {
      badge: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
      bar: 'bg-amber-400',
      text: 'text-amber-300',
    },
    撤退避险: {
      badge: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
      bar: 'bg-emerald-500',
      text: 'text-emerald-400',
    },
  };
  const rStyle = regimeColors[advice.regime] ?? regimeColors['结构轮动'];
  const diag = advice.macroDiagnosis;

  const cycleStyles: Record<
    typeof diag.cyclePhase,
    { border: string; badge: string; accent: string }
  > = {
    牛市多头: {
      border: 'border-red-500/40 border-l-2 border-l-red-500 bg-[#0f131a]',
      badge: 'border-red-500/45 bg-red-500/15 text-red-200',
      accent: 'text-red-300',
    },
    结构震荡: {
      border: 'border-slate-700/80 border-l-2 border-l-sky-400 bg-[#0f131a]',
      badge: 'border-sky-500/40 bg-sky-500/15 text-sky-200',
      accent: 'text-slate-200',
    },
    磨底筑底: {
      border: 'border-sky-500/35 border-l-2 border-l-sky-400 bg-[#0f131a]',
      badge: 'border-sky-500/45 bg-sky-500/15 text-sky-200',
      accent: 'text-sky-200',
    },
    阴跌熊市: {
      border: 'border-amber-500/40 border-l-2 border-l-amber-400 bg-[#0f131a]',
      badge: 'border-amber-500/45 bg-amber-500/15 text-amber-200',
      accent: 'text-amber-200',
    },
    股灾踩踏: {
      border: 'border-rose-500/50 border-l-2 border-l-rose-500 bg-[#130e13]',
      badge: 'border-rose-500/50 bg-rose-500/20 text-rose-100',
      accent: 'text-rose-200',
    },
  };
  const cStyle = cycleStyles[diag.cyclePhase];

  const minCheng = Math.max(0, Math.round(advice.positionMin / 10));
  const maxCheng = Math.max(minCheng, Math.round(advice.positionMax / 10));
  const chengLabel =
    minCheng === maxCheng ? `${minCheng}成仓` : `${minCheng}~${maxCheng}成`;
  const activeSegments = Math.max(
    0,
    Math.min(10, Math.round(advice.positionMid / 10))
  );

  const shortActionLabel = useMemo(() => {
    if (diag.isCrash || advice.regime === '撤退避险') return '空仓/轻仓避险';
    if (diag.isBullTrap || advice.trapBottom.status === 'bull_trap')
      return '冲高减仓·别追高';
    if (advice.trapBottom.status === 'bottom_window')
      return '冰点试错·买阴不追阳';
    if (advice.trapBottom.status === 'bear_trap')
      return '诱空洗盘·拿稳别割';
    if (advice.quantAlgo.level === 'churn_alert')
      return '电风扇行情·别追急拉';
    if (advice.regime === '积极做多') return '顺势拿住主线';
    if (advice.regime === '控仓防守') return '高抛低吸·勿满仓';
    return '分批低吸·别追高';
  }, [
    diag.isCrash,
    diag.isBullTrap,
    advice.regime,
    advice.trapBottom.status,
    advice.quantAlgo.level,
  ]);

  const verdictTechTip = [
    `诱多 ${advice.trapBottom.trapScore}/100`,
    `诱空 ${advice.trapBottom.bearTrapScore}/100`,
    `抄底 ${advice.trapBottom.bottomScore}/100`,
    `量化高频 ${advice.quantAlgo.score}/100`,
    advice.riskModel.trendZScore20d !== null
      ? `20日趋势Z ${advice.riskModel.trendZScore20d >= 0 ? '+' : ''}${advice.riskModel.trendZScore20d}σ`
      : null,
    diag.vsMa20Pct !== null
      ? `沪深300偏离20日线 ${diag.vsMa20Pct >= 0 ? '+' : ''}${diag.vsMa20Pct}%`
      : null,
    `二八差 ${diag.twoEightSpreadPct >= 0 ? '+' : ''}${diag.twoEightSpreadPct}%`,
  ]
    .filter(Boolean)
    .join(' · ');

  const marketTotalYi = marketFlow?.breadth?.totalTurnoverYi ?? 0;
  const etfSharePct =
    totalTurnoverYi !== undefined && marketTotalYi > 0
      ? Number(((totalTurnoverYi / marketTotalYi) * 100).toFixed(1))
      : null;

  return (
    <div aria-label="资金攻防与仓位指挥舱" className="space-y-1.5">
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-12">
        {/* Column 1: Today's Main Force Buy vs Sell Battle Card */}
        <div
          className={`hud-frame relative flex flex-col justify-between gap-2 overflow-hidden rounded-lg border px-3.5 py-2 text-xs tabular-nums lg:col-span-4 ${
            (mainNet ?? 0) >= 25
              ? 'border-red-500/35'
              : (mainNet ?? 0) <= -25
                ? 'border-emerald-500/35'
                : 'border-slate-700/70'
          }`}
        >
          <div className="flex flex-nowrap items-center justify-between gap-1.5 whitespace-nowrap">
            <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  (mainNet ?? 0) >= 0 ? 'bg-red-500' : 'bg-emerald-500'
                }`}
              />
              <Radar className="h-3.5 w-3.5 shrink-0 text-slate-300" aria-hidden="true" />
              <span className="text-turbopack shrink-0 font-bold">主力攻防</span>
              <TermTip
                term="主力资金"
                desc="统计两市48个行业今日主动性大单的买入与卖出总额（净额 = 买 - 卖）。"
                tip="红条占比越大说明大资金在主动抢筹；绿条占优说明机构逢高兑现。"
              />
              <span
                className={`shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-semibold ${mainVerdict.badgeCls}`}
              >
                {mainVerdict.label}
              </span>
            </div>

            <strong
              className={`shrink-0 whitespace-nowrap font-mono text-2xl font-black tracking-tight ${
                (mainNet ?? 0) >= 0 ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {mainNet !== null ? (
                <LiveFlashNumber value={mainNet} format={formatArrowYiSmart} />
              ) : (
                '--'
              )}
            </strong>
          </div>

          {mainBuySell ? (
            <BattleEnergyBar
              buyYi={mainBuySell.buyYi}
              sellYi={mainBuySell.sellYi}
              buyPct={mainBuySell.buyPct}
              buyLabel="主力买"
              sellLabel="主力卖"
            />
          ) : (
            <div className="text-xs text-slate-400">{mainVerdict.summary}</div>
          )}

          <div className="grid grid-cols-3 gap-1.5 border-t border-white/[0.06] pt-1.5 text-xs tabular-nums">
            <div className="flex flex-col justify-center rounded-md border border-white/[0.07] bg-[#101520] px-2 py-1">
              <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-xs text-slate-400">
                <span>超大单</span>
                <TermTip
                  term="超大单"
                  desc="单笔超过 100 万元或 50 万股的成交，代表机构与核心游资最真实的态度。"
                />
              </span>
              <strong
                className={`mt-0.5 truncate font-mono text-[13px] font-black whitespace-nowrap ${
                  fourTier
                    ? fourTier.superLargeYi >= 0
                      ? 'text-red-300'
                      : 'text-emerald-300'
                    : 'text-slate-400'
                }`}
              >
                {fourTier ? formatArrowYiSmart(fourTier.superLargeYi) : '--'}
              </strong>
            </div>

            <div className="flex flex-col justify-center rounded-md border border-white/[0.07] bg-[#101520] px-2 py-1">
              <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-xs text-slate-400">
                <span>散户</span>
                <TermTip
                  term="散户小单"
                  desc="单笔低于 4 万元的小额成交汇总。若「主力大卖 + 散户大买」，往往是短期见顶接盘信号。"
                />
              </span>
              <strong
                className={`mt-0.5 truncate font-mono text-[13px] font-black whitespace-nowrap ${
                  fourTier
                    ? fourTier.smallYi >= 0
                      ? 'text-red-300'
                      : 'text-emerald-300'
                    : 'text-slate-400'
                }`}
              >
                {fourTier ? formatArrowYiSmart(fourTier.smallYi) : tierHint ?? '--'}
              </strong>
            </div>

            <div className="flex flex-col justify-center rounded-md border border-white/[0.07] bg-[#101520] px-2 py-1">
              <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-xs text-slate-400">
                <span>两融</span>
                <TermTip
                  term="两融净买入"
                  desc={
                    margin
                      ? `融资融券最新净买入金额（统计日 ${margin.date}，余额 ${margin.balanceWanYi} 万亿）。`
                      : '融资融券最新净买入金额，反映杠杆资金做多或撤退意愿。'
                  }
                  tip="反映高风险偏好的杠杆资金是在加仓借钱买，还是在撤退还钱。"
                />
              </span>
              <strong
                className={`mt-0.5 truncate font-mono text-[13px] font-black whitespace-nowrap ${
                  margin
                    ? margin.netBuyYi >= 0
                      ? 'text-red-300'
                      : 'text-emerald-300'
                    : 'text-slate-400'
                }`}
              >
                {margin
                  ? `${margin.netBuyYi >= 0 ? '↑' : '↓'}${Math.abs(margin.netBuyYi).toFixed(0)}亿`
                  : '--'}
              </strong>
            </div>
          </div>
        </div>

        {/* Column 2: National Team Buy (Sub) vs Sell (Redemp) Battle Card */}
        <div
          className={`hud-frame flex flex-col justify-between gap-2 overflow-hidden rounded-lg border px-3.5 py-2 text-xs tabular-nums lg:col-span-4 ${
            caution.level === 'evacuate' || (net10d ?? 0) <= -15
              ? 'border-emerald-500/35'
              : (net10d ?? 0) >= 15 || alertCount >= 1
                ? 'border-red-500/35'
                : 'border-slate-700/70'
          } ${teamFrameCls}`}
        >
          <div className="flex flex-nowrap items-center justify-between gap-1.5 whitespace-nowrap">
            <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
              {caution.level === 'evacuate' ? (
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-rose-400" aria-hidden="true" />
              ) : caution.level === 'caution' ? (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />
              )}
              <span className="text-turbopack shrink-0 font-bold">国家队攻防</span>
              <TermTip
                term="汪汪队 = 国家队"
                desc="即汇金、证金等护盘资金，通常通过沪深300、上证50等宽基ETF大额申购来托底大盘。"
                tip="左看10日真实净申购(买)/赎回(卖)，盘中看下方宽基「脉冲」感知动向。"
              />
              <span
                className={`truncate whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-semibold ${
                  caution.level === 'evacuate'
                    ? 'border-rose-500/45 bg-rose-500/15 text-rose-200'
                    : caution.level === 'caution'
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                      : teamVerdict.badgeCls
                }`}
              >
                {caution.level === 'safe' ? teamVerdict.label : caution.retreatHeadline}
              </span>
              {onOpenArchive && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onOpenArchive('holdings')}
                    title="直达国家队季报重仓底仓与行业增减持"
                    className="cursor-pointer rounded border border-sky-400/35 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/20"
                  >
                    底仓{holdingsCount ? ` ${holdingsCount}只` : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenArchive('etf')}
                    title="直达12只宽基ETF实时监测"
                    className="cursor-pointer rounded border border-white/[0.12] bg-[#101520] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-200 transition hover:border-sky-400/45 hover:text-white"
                  >
                    12宽基{alertCount > 0 ? `·${alertCount}放量` : ''}
                  </button>
                </div>
              )}
            </div>

            <strong
              className={`shrink-0 whitespace-nowrap font-mono text-2xl font-black tracking-tight ${
                (net10d ?? 0) >= 0 ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {net10d !== undefined ? (
                <LiveFlashNumber value={net10d} format={formatArrowYiSmart} />
              ) : (
                '--'
              )}
            </strong>
          </div>

          {nationalBuySell.has10d ? (
            <BattleEnergyBar
              buyYi={nationalBuySell.buy10dYi}
              sellYi={nationalBuySell.sell10dYi}
              buyPct={nationalBuySell.buyPct}
              buyLabel={`${nationalBuySell.daysCount}日申购`}
              sellLabel="赎回"
            />
          ) : (
            <div className="text-xs text-slate-400">
              正在读取上交所ETF申赎流水...
            </div>
          )}

          <div className="grid grid-cols-3 gap-1.5 border-t border-white/[0.06] pt-1.5 text-xs tabular-nums">
            <div className="flex flex-col justify-center rounded-md border border-white/[0.07] bg-[#101520] px-2 py-1">
              <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-xs text-slate-400">
                <span>
                  {etfSharePct !== null ? `宽基(占${etfSharePct}%)` : '宽基成交'}
                </span>
                <TermTip
                  term="宽基ETF成交占比 & 脉冲"
                  desc="宽基是沪深300/中证500等指数基金。因盘中不公布实时份额，系统按每5分钟宽基K线涨跌成交额拆分「脉冲买(↑)/卖(↓)」来提前追踪，并统计宽基占两市成交比。"
                  tip="盘中脉冲看方向，占比看国家队/被动指数存在感，收盘后看上交所申赎定真假。"
                />
              </span>
              <span className="mt-0.5 truncate font-mono text-[13px] font-black whitespace-nowrap text-white">
                {totalTurnoverYi !== undefined ? `${totalTurnoverYi.toFixed(0)}亿` : '--'}
              </span>
            </div>

            <div className="flex flex-col justify-center rounded-md border border-white/[0.07] bg-[#101520] px-2 py-1">
              <span className="whitespace-nowrap text-xs text-slate-400">5日份额</span>
              <strong
                className={`mt-0.5 truncate font-mono text-[13px] font-black whitespace-nowrap ${
                  (net5d ?? 0) >= 0 ? 'text-red-400' : 'text-emerald-400'
                }`}
              >
                {net5d !== undefined ? formatArrowYiSmart(net5d) : '--'}
              </strong>
            </div>

            <div className="flex flex-col justify-center rounded-md border border-white/[0.07] bg-[#101520] px-2 py-1">
              <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-xs text-slate-400">
                <span>护盘分</span>
                <TermTip
                  term="护盘共振评分"
                  desc="综合12只大盘宽基ETF实时放量倍数、涨幅协同度计算的 0–100 分护盘强度。"
                />
              </span>
              <strong className="mt-0.5 truncate font-mono text-[13px] font-black whitespace-nowrap text-sky-300">
                {score !== undefined ? `${score}分` : '--'}
              </strong>
            </div>
          </div>
        </div>

        {/* Column 3: Position Sizing (Cheng + 10-Segment Meter + Short Action) */}
        <div
          className={`hud-frame flex flex-col justify-between gap-2 overflow-hidden rounded-lg border px-3.5 py-2 text-xs tabular-nums lg:col-span-4 ${
            advice.regime === '积极做多'
              ? 'border-red-500/35'
              : advice.regime === '撤退避险'
                ? 'border-emerald-500/35'
                : 'border-slate-700/70'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <Compass className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
              <span className="text-turbopack font-bold">建议仓位</span>
              <TermTip
                term="双层风控仓位模型"
                desc="底层用20日年化波动率锚定波控上限（11%目标波动率），再结合主力净流向、国家队托底与全球18核心/24风向标四象限得出建议总仓位（10成=满仓）。"
                tip={`综合打分 ${advice.score}/100 · ${advice.riskModel.guardrailSummary}`}
              />
              <span
                className={`rounded border px-1.5 py-0.5 text-xs font-semibold ${rStyle.badge}`}
              >
                {advice.regime}
              </span>
              {advice.trapBottom.status !== 'normal' && (
                <span
                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-semibold ${
                    advice.trapBottom.status === 'bull_trap'
                      ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                      : advice.trapBottom.status === 'bear_trap'
                        ? 'border-sky-500/45 bg-sky-500/15 text-sky-200'
                        : 'border-sky-500/45 bg-sky-500/15 text-sky-200'
                  }`}
                >
                  {advice.trapBottom.status === 'bottom_window' ? (
                    <Gem className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  <span>{advice.trapBottom.badge}</span>
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-baseline gap-1.5 font-mono">
              <strong className={`text-2xl font-black tracking-tight ${rStyle.text}`}>
                {chengLabel}
              </strong>
              <span className="text-[13px] font-semibold text-slate-300">
                ({advice.positionMin}–{advice.positionMax}%)
              </span>
            </div>
          </div>

          <div className="w-full space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-100">
                {shortActionLabel}
              </span>
              <span className="font-mono text-slate-400">
                {activeSegments}/10 格
              </span>
            </div>
            {/* 10-Segment Institutional Position Gauge */}
            <div
              className="grid grid-cols-10 gap-1"
              aria-label={`建议仓位 ${activeSegments} 成`}
            >
              {Array.from({ length: 10 }, (_, idx) => {
                const lit = idx < activeSegments;
                return (
                  <span
                    key={idx}
                    className={`h-1.5 rounded-[2px] transition-all duration-300 ${
                      lit ? rStyle.bar : 'bg-[#1c2330]'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-1 text-xs text-slate-300">
            <span className="truncate font-medium text-slate-200">
              偏好：{advice.styleBias}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 font-mono text-slate-200">
              <span
                className={
                  advice.globalMacro.quadrant === 'goldilocks' ||
                  advice.globalMacro.quadrant === 'asia_decouple'
                    ? 'font-semibold text-red-300'
                    : advice.globalMacro.quadrant === 'stagflation' ||
                        advice.globalMacro.quadrant === 'tightening'
                      ? 'font-semibold text-amber-300'
                      : 'text-slate-200'
                }
              >
                {advice.globalMacro.ready ? advice.globalMacro.quadrantLabel : '外盘连接中'}
              </span>
              <TermTip
                term={`全球四象限 · ${advice.globalMacro.quadrantLabel}`}
                desc={
                  advice.globalMacro.ready
                    ? `${advice.globalMacro.quadrantNote}（${advice.globalMacro.summary}）`
                    : '追踪美股、日韩、虚拟币、金银、大宗商品与国内外期货全球指标。'
                }
                tip={advice.riskModel.guardrailSummary}
              />
            </span>
          </div>
        </div>
      </div>

      {/* Streamlined Single-Line Plain-Language Verdict Bar */}
      {advice.ready && (
        <div
          className={`hud-frame relative flex flex-wrap items-center justify-between gap-2 overflow-hidden rounded-lg border px-3.5 py-1.5 text-xs tabular-nums ${cStyle.border}`}
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <span
              className={`shrink-0 rounded border px-1.5 py-0.5 text-xs font-bold ${cStyle.badge}`}
            >
              {diag.cyclePhase}
            </span>
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-semibold ${
                diag.isBullTrap
                  ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                  : diag.isBearTrap
                    ? 'border-sky-500/45 bg-sky-500/15 text-sky-200'
                    : diag.isCrash
                      ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                      : diag.isBottomWindow
                        ? 'border-sky-500/45 bg-sky-500/15 text-sky-200'
                        : 'border-slate-600/70 bg-slate-800/80 text-slate-200'
              }`}
            >
              {diag.isBullTrap ? (
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
              ) : diag.isBottomWindow || diag.isBearTrap ? (
                <Gem className="h-3 w-3 shrink-0" aria-hidden="true" />
              ) : diag.isCrash ? (
                <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
              )}
              <span>{diag.tacticalBadge}</span>
            </span>
            {advice.quantAlgo.level !== 'calm' && (
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-semibold ${
                  advice.quantAlgo.level === 'churn_alert'
                    ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                    : 'border-slate-600/70 bg-slate-800/80 text-slate-200'
                }`}
              >
                <span>{advice.quantAlgo.badge}</span>
                <TermTip
                  term={`量化高频信号 (${advice.quantAlgo.score}/100)`}
                  desc={advice.quantAlgo.headline}
                  tip={advice.quantAlgo.signals.slice(0, 2).join('；') || undefined}
                />
              </span>
            )}
            <span className={`min-w-0 truncate font-medium ${cStyle.accent}`}>
              {diag.actionInstruction}
            </span>
            <TermTip
              term="盘面量化体检数据"
              desc={verdictTechTip}
              tip="下方「板块资金雷达」右侧同步常驻展示大盘体检与五大风险警报灯（含外盘与大宗）。"
            />
          </div>
        </div>
      )}
    </div>
  );
}
