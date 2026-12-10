'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowDownUp,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import type { OrderbookPayload } from '@/app/api/market/orderbook/route';
import type { AllMarketTabId } from '@/lib/global-markets';
import { MARKET_CURRENCY_META } from '@/lib/currency-format';
import { computeAdaptiveExitLevels } from '@/lib/quant-alpha-engine';
import type { PreTradeGateResult } from '@/lib/quant-guardrails';
import {
  getSellableShares,
  type AShareMarginMode,
  type OmsOrderType,
  type PaperAccountSummary,
} from '@/lib/paper-types';
import type {
  GlobalPaperPosition,
  GlobalSubAccountSummary,
} from '@/lib/global-paper-types';
import {
  computePortfolioConcentrationAdvice,
  translatePreTradeGatePlain,
} from '@/lib/plain-signal-translator';
import OrderbookLadderPanel from './OrderbookLadderPanel';
import type { HoloTickerItem } from './HoloWatchlistRail';

interface HoloOrderTicketProps {
  activeMarketTab: AllMarketTabId;
  isA: boolean;
  ticker: HoloTickerItem | null;
  orderFlashSeq: number;
  orderType: OmsOrderType;
  onOrderTypeChange: (ot: OmsOrderType) => void;
  aSide: 'BUY' | 'SELL';
  onASideChange: (side: 'BUY' | 'SELL') => void;
  aMarginMode?: AShareMarginMode;
  onAMarginModeChange?: (mode: AShareMarginMode) => void;
  aLeverage?: number;
  onALeverageChange?: (lv: number) => void;
  gSide: 'LONG' | 'SHORT';
  onGSideChange: (side: 'LONG' | 'SHORT') => void;
  limitPriceInput: string;
  onLimitPriceChange: (v: string) => void;
  allocPct: number;
  onAllocPctChange: (pct: number) => void;
  exactSharesInput: string;
  onExactSharesChange: (v: string) => void;
  twapSlices: number;
  onTwapSlicesChange: (n: number) => void;
  leverage: number;
  maxLevForMarket: number;
  leveragePresets: number[];
  onLeverageChange: (lv: number) => void;
  slPriceInput: string;
  onSlPriceChange: (v: string) => void;
  tpPriceInput: string;
  onTpPriceChange: (v: string) => void;
  trailingCallbackInput: string;
  onTrailingCallbackChange: (v: string) => void;
  liveAtr14Pct: number | null;
  curCash: number;
  curEquity?: number;
  estOrderRmb: number;
  estLiqPx: number | null;
  isClosingMode: boolean;
  summaryA: PaperAccountSummary | null;
  summaryG?: GlobalSubAccountSummary | null;
  activePositionA: PaperAccountSummary['positions'][number] | null;
  activePositionGlobal: GlobalPaperPosition | null;
  activeOrderGate: PreTradeGateResult | null;
  orderBusy: boolean;
  inTradingSession?: boolean;
  onBookUpdate?: (payload: OrderbookPayload) => void;
  confirmQuickKey: string | null;
  onArmQuickAction: (key: string, fn: () => void) => void;
  onClosePosition: (symbol: string, fraction: number, positionSide?: 'LONG' | 'SHORT') => void;
  onReverseGlobal: (symbol: string) => void;
  onPlaceOrder: () => void;
  onPushToast: (ok: boolean, msg: string) => void;
  hideEmbeddedOrderbook?: boolean;
  formatPrice: (px: number, dec: number) => string;
  formatRmb: (v: number) => string;
  formatSignedRmb: (v: number) => string;
}

export default function HoloOrderTicket({
  activeMarketTab,
  isA,
  ticker,
  orderFlashSeq,
  orderType,
  onOrderTypeChange,
  aSide,
  onASideChange,
  aMarginMode = 'CASH',
  onAMarginModeChange,
  aLeverage = 2,
  onALeverageChange,
  gSide,
  onGSideChange,
  limitPriceInput,
  onLimitPriceChange,
  allocPct,
  onAllocPctChange,
  exactSharesInput,
  onExactSharesChange,
  twapSlices,
  onTwapSlicesChange,
  leverage,
  maxLevForMarket,
  leveragePresets,
  onLeverageChange,
  slPriceInput,
  onSlPriceChange,
  tpPriceInput,
  onTpPriceChange,
  trailingCallbackInput,
  onTrailingCallbackChange,
  liveAtr14Pct,
  curCash,
  curEquity = 1_000_000,
  estOrderRmb,
  estLiqPx,
  isClosingMode,
  summaryA,
  summaryG = null,
  activePositionA,
  activePositionGlobal,
  activeOrderGate,
  orderBusy,
  inTradingSession = true,
  onBookUpdate,
  confirmQuickKey,
  onArmQuickAction,
  onClosePosition,
  onReverseGlobal,
  onPlaceOrder,
  onPushToast,
  hideEmbeddedOrderbook = false,
  formatPrice,
  formatRmb,
  formatSignedRmb,
}: HoloOrderTicketProps) {
  const [ticketTab, setTicketTab] = useState<'order' | 'book'>('order');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const effectiveTicketTab = hideEmbeddedOrderbook ? 'order' : ticketTab;

  const isAShort = isA && aMarginMode === 'SHORT_LENDING';
  const aSellable = activePositionA
    ? activePositionA.positionSide === 'SHORT'
      ? activePositionA.shares
      : getSellableShares(activePositionA, summaryA?.todayDate ?? '')
    : 0;

  const plainGate = useMemo(
    () =>
      translatePreTradeGatePlain({
        gate: activeOrderGate,
        hasActiveTicker: Boolean(ticker),
        isClosingMode,
        availableCashRmb: curCash,
        estOrderRmb,
        isAShare: isA,
        aSellableShares: aSellable,
        aTotalShares: activePositionA?.shares ?? 0,
      }),
    [
      activeOrderGate,
      ticker,
      isClosingMode,
      curCash,
      estOrderRmb,
      isA,
      aSellable,
      activePositionA,
    ]
  );

  const concentrationAdvice = useMemo(() => {
    const holdingsList = isA
      ? (summaryA?.positions ?? []).map((p) => ({
          symbol: p.tsCode,
          sector: p.sector || 'A股现货',
          notionalRmb: p.shares * p.lastPrice,
        }))
      : (summaryG?.positions ?? []).map((p) => ({
          symbol: p.symbol,
          sector: p.category || activeMarketTab,
          notionalRmb: p.notionalRmb,
        }));
    return computePortfolioConcentrationAdvice({
      totalEquityRmb: curEquity,
      cashRmb: curCash,
      holdings: holdingsList,
      candidateSector: ticker?.subLabel ?? null,
    });
  }, [isA, summaryA, summaryG, activeMarketTab, curEquity, curCash, ticker]);

  const refEntryPx =
    orderType === 'LIMIT' && Number(limitPriceInput) > 0
      ? Number(limitPriceInput)
      : ticker?.price ?? 0;
  const slNum = Number(slPriceInput);
  const tpNum = Number(tpPriceInput);
  const hasSlPreview = refEntryPx > 0 && Number.isFinite(slNum) && slNum > 0;
  const hasTpPreview = refEntryPx > 0 && Number.isFinite(tpNum) && tpNum > 0;
  const riskPct = hasSlPreview ? Math.abs(((refEntryPx - slNum) / refEntryPx) * 100) : 0;
  const rewardPct = hasTpPreview ? Math.abs(((tpNum - refEntryPx) / refEntryPx) * 100) : 0;
  const effLev = isA
    ? aMarginMode === 'FINANCING'
      ? Math.max(1, Math.min(2, aLeverage))
      : aMarginMode === 'SHORT_LENDING'
        ? Math.max(1, Math.min(1.5, aLeverage))
        : 1
    : leverage;
  const estLossAtSlRmb = Math.round(estOrderRmb * effLev * (riskPct / 100));
  const estGainAtTpRmb = Math.round(estOrderRmb * effLev * (rewardPct / 100));
  const feeBps = isA ? (aSide === 'SELL' ? 11.5 : 2.5) : 6.0;
  const estFeeRmb = estOrderRmb > 0 ? Math.max(isA ? 5 : 0.5, estOrderRmb * effLev * (feeBps / 10_000)) : 0;
  const nativeCurrencyCode = MARKET_CURRENCY_META[activeMarketTab].shortLabel;

  const stepLimitPrice = (dir: -1 | 1) => {
    const base =
      Number(limitPriceInput) > 0 ? Number(limitPriceInput) : ticker?.price ?? 0;
    if (!base || base <= 0) return;
    const dec = ticker?.decimals ?? 2;
    const step = Math.max(Math.pow(10, -dec), Number((base * 0.002).toFixed(dec)));
    const next = Math.max(Math.pow(10, -dec), Number((base + dir * step).toFixed(dec)));
    onLimitPriceChange(String(next));
  };

  const applyPresetSlPct = (pct: number) => {
    const base = refEntryPx > 0 ? refEntryPx : ticker?.price ?? 0;
    if (!base || base <= 0) return;
    const dec = ticker?.decimals ?? 2;
    const isShort = isA ? isAShort : gSide === 'SHORT';
    const px = isShort ? base * (1 + pct / 100) : base * (1 - pct / 100);
    onSlPriceChange(px.toFixed(dec));
    if (orderType === 'MARKET') onOrderTypeChange('BRACKET');
  };

  const applyPresetTpPct = (pct: number) => {
    const base = refEntryPx > 0 ? refEntryPx : ticker?.price ?? 0;
    if (!base || base <= 0) return;
    const dec = ticker?.decimals ?? 2;
    const isShort = isA ? isAShort : gSide === 'SHORT';
    const px = isShort ? Math.max(Math.pow(10, -dec), base * (1 - pct / 100)) : base * (1 + pct / 100);
    onTpPriceChange(px.toFixed(dec));
    if (orderType === 'MARKET') onOrderTypeChange('BRACKET');
  };

  const fillAiSlTp = () => {
    if (!ticker || ticker.price <= 0) return;
    if (orderType === 'MARKET') {
      onOrderTypeChange('BRACKET');
    }
    const sideDir = isA ? (isAShort ? 'SHORT' : 'LONG') : gSide;
    const lvl = computeAdaptiveExitLevels({
      entryPrice: refEntryPx > 0 ? refEntryPx : ticker.price,
      side: sideDir,
      atr14Pct: liveAtr14Pct ?? 2.4,
      leverage: effLev,
    });
    onSlPriceChange(String(lvl.stopLossPrice));
    onTpPriceChange(String(lvl.takeProfitPrice));
    onTrailingCallbackChange(String(lvl.trailingCallbackSpotPct));
    onPushToast(
      true,
      `已填充参考保护线：止损 ${formatPrice(lvl.stopLossPrice, ticker.decimals)} / 止盈 ${formatPrice(lvl.takeProfitPrice, ticker.decimals)}`
    );
  };

  return (
    <div
      key={`holo-ticket-${orderFlashSeq}`}
      className={`v5-hud-panel flex min-h-[460px] flex-col justify-between overflow-y-auto rounded-xl p-3 sm:p-3.5 xl:h-full xl:min-h-0 ${
        orderFlashSeq > 0 ? 'vfx-order-flash' : ''
      }`}
    >
      {/* Top Sub-Tabs or Pro Order Header */}
      <div className="mb-2.5 shrink-0 border-b border-white/[0.08] pb-2">
        {hideEmbeddedOrderbook ? (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5 text-sky-400" />
              <span className="text-[13px] font-bold text-white">委托下单</span>
              <span className="font-mono text-[11px] tracking-wider text-slate-400">ORDER TICKET</span>
            </div>
            {ticker && (
              <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
                {ticker.symbol}
              </span>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/[0.04] p-1 text-xs">
            <button
              type="button"
              onClick={() => setTicketTab('order')}
              className={`inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg font-bold transition ${
                effectiveTicketTab === 'order' ? 'bg-sky-500/25 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Zap className="h-3.5 w-3.5 text-sky-300" />
              <span>下单交易</span>
            </button>
            <button
              type="button"
              onClick={() => setTicketTab('book')}
              className={`inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg font-bold transition ${
                effectiveTicketTab === 'book' ? 'bg-sky-500/25 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5 text-amber-300" />
              <span>五档盘口</span>
            </button>
          </div>
        )}
      </div>

      {effectiveTicketTab === 'book' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <OrderbookLadderPanel
            market={activeMarketTab}
            symbol={ticker?.symbol ?? ''}
            lastPrice={ticker?.price ?? 0}
            changePct={ticker?.changePct ?? 0}
            decimals={ticker?.decimals ?? 2}
            atrPct={liveAtr14Pct}
            entryPrice={
              activePositionA?.avgCost ?? activePositionGlobal?.avgEntryPrice ?? null
            }
            canSellForT={Boolean(activePositionA || activePositionGlobal)}
            inTradingSession={inTradingSession}
            onBookUpdate={onBookUpdate}
            onPickLimitPrice={(px, sideHint) => {
              onOrderTypeChange('LIMIT');
              onLimitPriceChange(String(px));
              if (isA) {
                onASideChange(sideHint === 'SELL' ? 'SELL' : 'BUY');
              } else {
                onGSideChange(sideHint === 'SELL' ? 'SHORT' : 'LONG');
              }
              setTicketTab('order');
              onPushToast(true, `已填入限价 ${formatPrice(px, ticker?.decimals ?? 2)}`);
            }}
            onQuickSwingT={(mode, px) => {
              onOrderTypeChange('LIMIT');
              onLimitPriceChange(String(px));
              onAllocPctChange(50);
              onExactSharesChange('');
              if (isA) {
                onASideChange(mode === 'HIGH_SELL' ? 'SELL' : 'BUY');
              } else {
                onGSideChange(mode === 'HIGH_SELL' ? 'SHORT' : 'LONG');
              }
              setTicketTab('order');
              onPushToast(
                true,
                mode === 'HIGH_SELL'
                  ? `已设半仓高抛价 ${formatPrice(px, ticker?.decimals ?? 2)}`
                  : `已设半仓低吸价 ${formatPrice(px, ticker?.decimals ?? 2)}`
              );
            }}
          />
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-0.5">
            {/* Direction Buttons */}
            {isA ? (
              <div className="space-y-2">
                {onAMarginModeChange && (
                  <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/[0.06] bg-white/[0.03] p-1 text-[11px]">
                    {(
                      [
                        { id: 'CASH', label: '普通现货' },
                        { id: 'FINANCING', label: '融资做多' },
                        { id: 'SHORT_LENDING', label: '融券做空' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          onAMarginModeChange(m.id);
                          if (m.id === 'FINANCING' && onALeverageChange && aLeverage < 1.5) {
                            onALeverageChange(2);
                          } else if (m.id === 'SHORT_LENDING' && onALeverageChange && aLeverage > 1.5) {
                            onALeverageChange(1);
                          }
                        }}
                        className={`h-7 cursor-pointer whitespace-nowrap rounded-lg font-bold transition ${
                          aMarginMode === m.id
                            ? m.id === 'SHORT_LENDING'
                              ? 'bg-purple-500/28 text-purple-100 ring-1 ring-purple-400/50'
                              : m.id === 'FINANCING'
                                ? 'bg-amber-500/25 text-amber-100 ring-1 ring-amber-400/50'
                                : 'bg-sky-500/25 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onASideChange('BUY')}
                    className={`flex h-10 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-xl px-1.5 text-xs font-black transition ${
                      aSide === 'BUY'
                        ? isAShort
                          ? 'holo-btn-short text-white'
                          : 'holo-btn-long text-white'
                        : 'bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:text-white'
                    }`}
                  >
                    {isAShort ? <TrendingDown className="h-3.5 w-3.5 shrink-0" /> : <TrendingUp className="h-3.5 w-3.5 shrink-0" />}
                    <span className="truncate">
                      {isAShort
                        ? '融券卖出'
                        : aMarginMode === 'FINANCING'
                          ? `融资买(${effLev}x)`
                          : '买入做多'}
                    </span>
                    <kbd className="shrink-0 rounded border border-white/[0.18] px-1 font-mono text-[11px] opacity-80">
                      B
                    </kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() => onASideChange('SELL')}
                    className={`flex h-10 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-xl px-1.5 text-xs font-black transition ${
                      aSide === 'SELL'
                        ? 'bg-amber-500/25 text-amber-100 ring-1 ring-amber-400'
                        : 'bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:text-white'
                    }`}
                  >
                    <TrendingDown className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {isAShort
                        ? '买券还券'
                        : aMarginMode === 'FINANCING'
                          ? '卖券还款'
                          : '卖出平仓'}
                    </span>
                    <kbd className="shrink-0 rounded border border-white/[0.18] px-1 font-mono text-[11px] opacity-80">
                      S
                    </kbd>
                  </button>
                </div>

                {aMarginMode !== 'CASH' && onALeverageChange && !isClosingMode && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.025] px-2.5 py-1.5 text-[11px]">
                    <span className="text-slate-300">
                      {isAShort ? '融券倍数 (年息8.5%)' : '融资倍数 (年息6.5%)'}
                    </span>
                    <div className="flex items-center gap-1">
                      {(isAShort ? [1, 1.5] : [1.5, 2]).map((lv) => (
                        <button
                          key={lv}
                          type="button"
                          onClick={() => onALeverageChange(lv)}
                          className={`h-6 cursor-pointer rounded px-2 font-mono font-bold ${
                            Math.abs(effLev - lv) < 0.05
                              ? 'bg-amber-500/30 text-amber-100 ring-1 ring-amber-400/50'
                              : 'bg-white/[0.05] text-slate-400 hover:text-white'
                          }`}
                        >
                          {lv}x
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onGSideChange('LONG')}
                  className={`flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl text-xs font-black transition ${
                    gSide === 'LONG'
                      ? 'holo-btn-long text-white'
                      : 'bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  <TrendingUp className="h-4 w-4" />
                  <span>买涨做多</span>
                  <kbd className="rounded border border-white/[0.18] px-1 font-mono text-[11px] opacity-80">
                    B
                  </kbd>
                </button>
                <button
                  type="button"
                  onClick={() => onGSideChange('SHORT')}
                  className={`flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl text-xs font-black transition ${
                    gSide === 'SHORT'
                      ? 'holo-btn-short text-white'
                      : 'bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  <TrendingDown className="h-4 w-4" />
                  <span>买跌做空</span>
                  <kbd className="rounded border border-white/[0.18] px-1 font-mono text-[11px] opacity-80">
                    S
                  </kbd>
                </button>
              </div>
            )}

            {/* Order Type Bar */}
            <div className="space-y-1.5">
              <div className="grid grid-cols-4 gap-1 rounded-xl bg-white/[0.03] p-1 text-xs">
                {(
                  [
                    { id: 'MARKET', label: '市价' },
                    { id: 'LIMIT', label: '限价' },
                    { id: 'BRACKET', label: '止盈损' },
                  ] as const
                ).map((ot) => (
                  <button
                    key={ot.id}
                    type="button"
                    onClick={() => onOrderTypeChange(ot.id)}
                    className={`h-8 cursor-pointer rounded-lg font-semibold transition ${
                      orderType === ot.id ? 'bg-sky-500/25 text-white' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {ot.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className={`inline-flex h-8 cursor-pointer items-center justify-center gap-0.5 rounded-lg font-semibold transition ${
                    orderType === 'TRAILING_STOP' || orderType === 'TWAP' || showAdvanced
                      ? 'bg-sky-500/20 text-sky-200'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <span>高级</span>
                  {showAdvanced ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </button>
              </div>

              {showAdvanced && (
                <div className="space-y-2 rounded-xl bg-white/[0.03] p-2.5 text-xs">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOrderTypeChange('TRAILING_STOP')}
                      className={`h-8 cursor-pointer rounded-lg font-semibold ${
                        orderType === 'TRAILING_STOP' ? 'bg-sky-500/25 text-white' : 'bg-white/[0.05] text-slate-300'
                      }`}
                    >
                      移动追踪止损
                    </button>
                    <button
                      type="button"
                      onClick={() => onOrderTypeChange('TWAP')}
                      className={`h-8 cursor-pointer rounded-lg font-semibold ${
                        orderType === 'TWAP' ? 'bg-sky-500/25 text-white' : 'bg-white/[0.05] text-slate-300'
                      }`}
                    >
                      分批拆单
                    </button>
                  </div>
                  {!isClosingMode && (
                    <input
                      type="number"
                      value={exactSharesInput}
                      onChange={(e) => onExactSharesChange(e.target.value)}
                      placeholder={isA ? '精确股数 (100整数倍，可留空)' : `精确保证金金额 (${nativeCurrencyCode}，可留空)`}
                      className="h-9 w-full rounded-lg bg-[#05080f] px-3 font-mono text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-sky-400"
                    />
                  )}
                  {orderType === 'TWAP' && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">拆单笔数 {twapSlices}</span>
                      <input
                        type="range"
                        min={2}
                        max={8}
                        step={1}
                        value={twapSlices}
                        onChange={(e) => onTwapSlicesChange(Number(e.target.value))}
                        className="flex-1 accent-sky-400"
                      />
                    </div>
                  )}
                  {orderType === 'TRAILING_STOP' && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">回撤触发 (%)</span>
                      <input
                        type="number"
                        step="0.1"
                        min="0.5"
                        max="20"
                        value={trailingCallbackInput}
                        onChange={(e) => onTrailingCallbackChange(e.target.value)}
                        className="h-8 w-24 rounded-lg bg-[#05080f] px-2.5 text-right font-mono text-white"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {orderType === 'LIMIT' && (
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.03] p-2.5">
                <div className="mb-1.5 flex items-center justify-between text-xs text-slate-300">
                  <span>委托限价</span>
                  {ticker && (
                    <button
                      type="button"
                      onClick={() => onLimitPriceChange(String(ticker.price))}
                      className="cursor-pointer font-mono font-semibold text-sky-300 hover:underline"
                    >
                      填入现价 {formatPrice(ticker.price, ticker.decimals)}
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => stepLimitPrice(-1)}
                    aria-label="调低委托价"
                    className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/[0.08] bg-[#080c13] font-mono text-sm font-bold text-slate-300 hover:border-sky-400/50 hover:text-white"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    step="any"
                    value={limitPriceInput}
                    onChange={(e) => onLimitPriceChange(e.target.value)}
                    placeholder={ticker ? String(ticker.price) : '输入价格'}
                    className="h-9 min-w-0 flex-1 rounded-lg bg-[#05080f] px-3 text-center font-mono text-xs font-bold text-white focus:outline-none focus:ring-1 focus:ring-sky-400"
                  />
                  <button
                    type="button"
                    onClick={() => stepLimitPrice(1)}
                    aria-label="调高委托价"
                    className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/[0.08] bg-[#080c13] font-mono text-sm font-bold text-slate-300 hover:border-sky-400/50 hover:text-white"
                  >
                    +
                  </button>
                </div>
              </div>
            )}

            {/* Allocation Bar */}
            <div className="space-y-2 rounded-xl bg-white/[0.03] p-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200">{isClosingMode ? '卖出比例' : '仓位比例'}</span>
                <span className="font-mono font-bold text-sky-300">{allocPct}%</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { pct: 25, label: '1/4' },
                  { pct: 50, label: '半仓' },
                  { pct: 75, label: '3/4' },
                  { pct: 100, label: '全仓' },
                ].map((opt) => (
                  <button
                    key={opt.pct}
                    type="button"
                    onClick={() => {
                      onAllocPctChange(opt.pct);
                      onExactSharesChange('');
                    }}
                    className={`h-8 cursor-pointer rounded-lg text-xs font-bold transition ${
                      allocPct === opt.pct && !exactSharesInput
                        ? 'bg-sky-500/28 text-white ring-1 ring-sky-400/60'
                        : 'bg-white/[0.05] text-slate-300 hover:bg-white/[0.1]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 pt-0.5 text-[11px]">
                <span className="whitespace-nowrap text-slate-400">可用({nativeCurrencyCode}) {formatRmb(curCash)}</span>
                <span className="whitespace-nowrap font-mono font-semibold text-white">
                  {isClosingMode ? '预计回款' : effLev > 1 ? `买入力(${effLev}x)` : '预计投入'}{' '}
                  {formatRmb(isClosingMode ? estOrderRmb : estOrderRmb * effLev)}
                </span>
              </div>
            </div>

            {/* Leverage Slider for Non-A-Shares */}
            {!isA && !isClosingMode && (
              <div className="rounded-xl bg-white/[0.03] p-2.5">
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="text-slate-300">杠杆倍数 (上限 {maxLevForMarket}x)</span>
                  <span className="font-mono font-bold text-sky-300">{leverage}x</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={maxLevForMarket}
                  step={maxLevForMarket > 20 ? 1 : 0.5}
                  value={leverage}
                  onChange={(e) => onLeverageChange(Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {leveragePresets.map((lv) => (
                    <button
                      key={lv}
                      type="button"
                      onClick={() => onLeverageChange(lv)}
                      className={`h-7 cursor-pointer rounded-md px-2 font-mono text-xs font-semibold ${
                        leverage === lv ? 'bg-sky-500/30 text-white' : 'bg-white/[0.05] text-slate-300'
                      }`}
                    >
                      {lv}x
                    </button>
                  ))}
                </div>
                {estLiqPx && ticker && ticker.price > 0 && (() => {
                  const distPct = Math.abs(((ticker.price - estLiqPx) / ticker.price) * 100);
                  const bufRatio = Math.min(100, Math.max(8, (distPct / 35) * 100));
                  const bufColor = distPct >= 18 ? 'bg-emerald-400' : distPct >= 8 ? 'bg-amber-400' : 'bg-red-500';
                  return (
                    <div className="mt-2 space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-purple-200">
                        <span>预估强平 {formatPrice(estLiqPx, ticker.decimals)}</span>
                        <span className="font-mono font-bold">安全缓冲 {distPct.toFixed(1)}%</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div className={`h-full rounded-full ${bufColor}`} style={{ width: `${bufRatio}%` }} />
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Stop Loss / Take Profit Inputs with 1-Click % Presets */}
            {!isClosingMode && (
              <div className="space-y-2 rounded-xl border border-white/[0.06] bg-white/[0.03] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">风控止损 / 止盈</span>
                  {ticker && ticker.price > 0 && (
                    <button
                      type="button"
                      onClick={fillAiSlTp}
                      className="h-7 shrink-0 cursor-pointer whitespace-nowrap rounded-md bg-sky-500/20 px-2.5 text-xs font-bold text-sky-200 transition hover:bg-sky-500/30"
                    >
                      AI 自动算价
                    </button>
                  )}
                </div>
                {ticker && ticker.price > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                    <div className="flex items-center gap-1">
                      {[3, 5, 8].map((pct) => (
                        <button
                          key={`sl-${pct}`}
                          type="button"
                          onClick={() => applyPresetSlPct(pct)}
                          className="shrink-0 cursor-pointer whitespace-nowrap rounded bg-amber-500/15 px-1.5 py-0.5 font-mono font-semibold text-amber-200 hover:bg-amber-500/28"
                        >
                          损-{pct}%
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1">
                      {[6, 10, 15].map((pct) => (
                        <button
                          key={`tp-${pct}`}
                          type="button"
                          onClick={() => applyPresetTpPct(pct)}
                          className="shrink-0 cursor-pointer whitespace-nowrap rounded bg-red-500/15 px-1.5 py-0.5 font-mono font-semibold text-red-200 hover:bg-red-500/28"
                        >
                          盈+{pct}%
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs text-amber-300">止损价</label>
                    <input
                      type="number"
                      step="any"
                      value={slPriceInput}
                      onChange={(e) => {
                        onSlPriceChange(e.target.value);
                        if (orderType === 'MARKET' && e.target.value) onOrderTypeChange('BRACKET');
                      }}
                      placeholder="可选"
                      className="h-9 w-full rounded-lg bg-[#05080f] px-2.5 font-mono text-xs text-white placeholder:text-slate-600 focus:outline-none focus:ring-1 focus:ring-amber-400"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-red-300">止盈价</label>
                    <input
                      type="number"
                      step="any"
                      value={tpPriceInput}
                      onChange={(e) => {
                        onTpPriceChange(e.target.value);
                        if (orderType === 'MARKET' && e.target.value) onOrderTypeChange('BRACKET');
                      }}
                      placeholder="可选"
                      className="h-9 w-full rounded-lg bg-[#05080f] px-2.5 font-mono text-xs text-white placeholder:text-slate-600 focus:outline-none focus:ring-1 focus:ring-red-400"
                    />
                  </div>
                </div>
                {(hasSlPreview || hasTpPreview) && (
                  <div className="flex items-center justify-between font-mono text-xs">
                    <span className="text-emerald-300">
                      {hasSlPreview ? `止损约亏 -${formatRmb(estLossAtSlRmb)}` : '--'}
                    </span>
                    <span className="text-red-300">
                      {hasTpPreview ? `止盈约赚 +${formatRmb(estGainAtTpRmb)}` : '--'}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Quick Position Actions */}
            {(activePositionA || activePositionGlobal) && ticker && (
              <div className="rounded-xl bg-sky-500/[0.08] p-2.5 text-xs">
                <div className="mb-1.5 flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-200">当前标的持仓</span>
                    {activePositionA?.positionSide === 'SHORT' ? (
                      <span className="rounded bg-purple-500/25 px-1.5 py-0.5 text-[11px] font-bold text-purple-200">
                        融券空
                      </span>
                    ) : (activePositionA?.borrowedRmb ?? 0) > 0 ? (
                      <span className="rounded bg-amber-500/25 px-1.5 py-0.5 text-[11px] font-bold text-amber-200">
                        融资{activePositionA?.leverage ?? 2}x
                      </span>
                    ) : null}
                  </div>
                  {(() => {
                    const aPnl = activePositionA
                      ? activePositionA.positionSide === 'SHORT'
                        ? (activePositionA.avgCost - activePositionA.lastPrice) *
                          activePositionA.shares
                        : (activePositionA.lastPrice - activePositionA.avgCost) *
                          activePositionA.shares
                      : activePositionGlobal?.unrealizedPnlRmb ?? 0;
                    return (
                      <span
                        className={`font-mono font-bold ${
                          aPnl >= 0 ? 'text-red-400' : 'text-emerald-400'
                        }`}
                      >
                        {formatSignedRmb(aPnl)}
                      </span>
                    );
                  })()}
                </div>
                <div className="mb-2 grid grid-cols-2 gap-1.5 rounded-lg bg-[#080c13]/75 px-2.5 py-1.5 font-mono text-[11px]">
                  {activePositionA ? (
                    <>
                      <div className="text-slate-300">
                        <span className="font-sans text-slate-400">
                          {activePositionA.positionSide === 'SHORT' ? '融券 ' : '持股 '}
                        </span>
                        <strong className="text-white">
                          {activePositionA.shares.toLocaleString('zh-CN')}股
                        </strong>
                        {activePositionA.positionSide !== 'SHORT' &&
                          aSellable < activePositionA.shares && (
                            <span className="ml-1 text-[11px] text-amber-300">
                              (可卖{aSellable.toLocaleString('zh-CN')})
                            </span>
                          )}
                      </div>
                      <div className="text-right text-slate-300">
                        <span className="font-sans text-slate-400">
                          {(activePositionA.borrowedRmb ?? 0) > 0 ? '负债 ' : '金额 '}
                        </span>
                        <strong className="text-sky-200">
                          {formatRmb(
                            (activePositionA.borrowedRmb ?? 0) > 0
                              ? (activePositionA.borrowedRmb ?? 0)
                              : activePositionA.lastPrice * activePositionA.shares
                          )}
                        </strong>
                      </div>
                    </>
                  ) : (
                    activePositionGlobal && (
                      <>
                        <div className="text-slate-300">
                          <span className="font-sans text-slate-400">数量 </span>
                          <strong className="text-white">
                            {Math.abs(activePositionGlobal.qty) >= 100 &&
                            Math.abs(activePositionGlobal.qty - Math.round(activePositionGlobal.qty)) < 1e-6
                              ? Math.round(activePositionGlobal.qty).toLocaleString('zh-CN')
                              : Number(activePositionGlobal.qty.toFixed(4)).toString()}
                          </strong>
                          <span className="ml-1 text-[11px] text-slate-400">
                            ({activePositionGlobal.leverage}x)
                          </span>
                        </div>
                        <div className="text-right text-slate-300">
                          <span className="font-sans text-slate-400">金额 </span>
                          <strong className="text-sky-200">
                            {formatRmb(activePositionGlobal.notionalRmb)}
                          </strong>
                        </div>
                      </>
                    )
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={orderBusy}
                    onClick={() =>
                      onArmQuickAction(`h-half:${ticker.symbol}`, () =>
                        onClosePosition(ticker.symbol, 0.5, activePositionA?.positionSide)
                      )
                    }
                    className="h-8 flex-1 cursor-pointer rounded-lg bg-white/[0.07] text-xs font-semibold text-slate-200 hover:bg-amber-500/20"
                  >
                    {confirmQuickKey === `h-half:${ticker.symbol}` ? '点此确认' : '平半仓'}
                  </button>
                  <button
                    type="button"
                    disabled={orderBusy}
                    onClick={() =>
                      onArmQuickAction(`h-full:${ticker.symbol}`, () =>
                        onClosePosition(ticker.symbol, 1, activePositionA?.positionSide)
                      )
                    }
                    className="h-8 flex-1 cursor-pointer rounded-lg bg-red-500/20 text-xs font-semibold text-red-200 hover:bg-red-500/30"
                  >
                    {confirmQuickKey === `h-full:${ticker.symbol}` ? '确认全平' : '全部平仓'}
                  </button>
                  {!isA && (
                    <button
                      type="button"
                      disabled={orderBusy}
                      onClick={() =>
                        onArmQuickAction(`h-rev:${ticker.symbol}`, () =>
                          onReverseGlobal(ticker.symbol)
                        )
                      }
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-purple-500/20 px-2.5 text-xs font-semibold text-purple-200 hover:bg-purple-500/30"
                    >
                      <ArrowDownUp className="h-3.5 w-3.5" />
                      <span>反手</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Bottom Gate & Execute Button (Zero Truncation: Full Readable Warnings) */}
          <div className="mt-2.5 shrink-0 space-y-2 border-t border-white/[0.08] pt-2.5">
            {!isClosingMode && concentrationAdvice.status !== 'HEALTHY' && (
              <div className="rounded-lg border border-amber-400/25 bg-amber-500/12 px-2.5 py-1.5 text-xs leading-snug text-amber-200 break-words">
                {concentrationAdvice.headline}
              </div>
            )}

            <div
              className={`flex items-start gap-2 rounded-lg px-2.5 py-2 text-xs leading-snug ${
                plainGate.canTrade
                  ? 'bg-emerald-500/[0.09] text-emerald-200'
                  : 'border border-amber-400/30 bg-amber-500/[0.14] text-amber-200'
              }`}
            >
              {plainGate.canTrade ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              )}
              <div className="min-w-0 flex-1 space-y-0.5 break-words">
                <div className="font-semibold">{plainGate.headline}</div>
                {!plainGate.canTrade && plainGate.detail && (
                  <div className="text-[11px] text-amber-200/85">{plainGate.detail}</div>
                )}
              </div>
            </div>

            <button
              type="button"
              disabled={!ticker || orderBusy || !plainGate.canTrade}
              onClick={onPlaceOrder}
              className={`h-11 w-full cursor-pointer rounded-xl text-sm font-black text-white shadow-lg transition disabled:cursor-not-allowed disabled:opacity-45 ${
                isA
                  ? aSide === 'BUY'
                    ? 'holo-btn-long'
                    : 'bg-amber-600/85 hover:bg-amber-500'
                  : gSide === 'LONG'
                    ? 'holo-btn-long'
                    : 'holo-btn-short'
              }`}
            >
              {orderBusy
                ? '提交中...'
                : !ticker
                  ? '请先在左侧选股'
                  : isA
                    ? isAShort
                      ? aSide === 'BUY'
                        ? `融券卖出 ${ticker.name}`
                        : `买券还券 ${ticker.name}`
                      : aSide === 'BUY'
                        ? aMarginMode === 'FINANCING'
                          ? `融资买入 ${ticker.name} (${effLev}x)`
                          : `买入 ${ticker.name}`
                        : aMarginMode === 'FINANCING'
                          ? `卖券还款 ${ticker.name}`
                          : `卖出 ${ticker.name}`
                    : isClosingMode
                      ? `平仓 ${allocPct}% · ${ticker.symbol}`
                      : gSide === 'LONG'
                        ? `做多 ${ticker.symbol} (${leverage}x)`
                        : `做空 ${ticker.symbol} (${leverage}x)`}
            </button>

            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-sky-400/80" />
                <span>纯本地模拟账本</span>
              </span>
              {estFeeRmb > 0 && (
                <span className="font-mono text-slate-400">
                  预估费 <strong className="text-slate-200">{formatRmb(estFeeRmb)}</strong>
                </span>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
