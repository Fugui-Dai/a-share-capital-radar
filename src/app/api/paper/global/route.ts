import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import {
  GLOBAL_MARKET_IDS,
  resolveInstrumentMicrostructure,
  roundToTickSize,
  type GlobalMarketId,
} from '@/lib/global-markets';
import { getGlobalMarketFeedBundle, getGlobalMarketFeedBundleWithFallback } from '@/lib/global-market-feeds';
import {
  appendGlobalLog,
  buildAllGlobalSummaries,
  closeGlobalMarginPosition,
  createDefaultGlobalPaperStore,
  createDefaultGlobalSubAccount,
  matchPendingGlobalOrders,
  openGlobalMarginPosition,
  readGlobalPaperStore,
  withGlobalPaperLock,
  writeGlobalPaperStore,
} from '@/lib/global-paper-trading';
import {
  createDefaultRiskControls,
  createDefaultStrategySleeves,
  DEFAULT_TWAP_INTERVAL_SEC,
  type OmsOrder,
  type OmsOrderType,
  type StrategySleeveId,
} from '@/lib/paper-types';
import { resetEvolutionMarket } from '@/lib/strategy-evolution';
import {
  appendTradeAuditLog,
  claimIdempotentOrder,
  getIdempotentOrderReceipt,
  releaseIdempotentOrder,
  rememberIdempotentOrderReceipt,
} from '@/lib/trade-audit-log';

function isGlobalMarketId(v: unknown): v is GlobalMarketId {
  return typeof v === 'string' && (GLOBAL_MARKET_IDS as string[]).includes(v);
}

async function handleGET(req: NextRequest) {
  await connection();
  try {
    const force = req.nextUrl.searchParams.get('force') === '1';
    const allowTwap = req.nextUrl.searchParams.get('runTick') === '1';
    // 只读展示路径允许「超时降级到上一份快照」，否则海外行情长尾会让右侧 8 市场面板长时间不刷新
    const { bundle: feeds, degraded } = await getGlobalMarketFeedBundleWithFallback(
      force ? 20_000 : 8_000
    );
    const summaries = await withGlobalPaperLock(async () => {
      const store = readGlobalPaperStore();
      for (const m of GLOBAL_MARKET_IDS) {
        // 休市市场的报价为收盘陈旧价，挂单/条件单不撮合
        if (feeds.drivers[m]?.sessionOpen === false) continue;
        // 降级快照可能已过期 → 只做重估，绝不用陈旧报价撮合
        if (degraded) continue;
        const assetMap = new Map((feeds.assets[m] ?? []).map((a) => [a.symbol, a]));
        matchPendingGlobalOrders(store.accounts[m], assetMap, feeds.fx, { allowTwap });
      }
      const repriced = buildAllGlobalSummaries(store, feeds.assets, feeds.fx);
      for (const m of GLOBAL_MARKET_IDS) {
        store.accounts[m] = {
          ...store.accounts[m],
          peakEquityRmb: repriced[m].peakEquityRmb,
          positions: repriced[m].positions,
          equityCurve: repriced[m].equityCurve,
          intradayEquityTrail: repriced[m].intradayEquityTrail,
        };
      }
      writeGlobalPaperStore(store);
      return repriced;
    });

    return NextResponse.json({
      feeds,
      summaries,
      // true = 本次用的是上一份快照（行情源超时），前端可显示「数据延迟」
      degraded,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '读取全球多市场模拟舱失败' },
      { status: 500 }
    );
  }
}

async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: '无效的 JSON 请求体' }, { status: 400 });
    }
    const action = String(body?.action ?? '');
    const marketRaw: unknown = body?.market;

    const isValidResetOne = action === 'RESET_ONE' && isGlobalMarketId(marketRaw);
    const isValidResetAll = action === 'RESET_ALL';
    const isValidDepositOne = action === 'DEPOSIT_ONE' && isGlobalMarketId(marketRaw);
    const isValidWithdrawOne = action === 'WITHDRAW_ONE' && isGlobalMarketId(marketRaw);
    const isValidToggle = action === 'TOGGLE_AUTOPILOT' && isGlobalMarketId(marketRaw);
    const isValidOmsAction =
      [
        'PLACE_ORDER',
        'CLOSE_POSITION',
        'REVERSE_POSITION',
        'FLATTEN_ALL',
        'CANCEL_ORDER',
        'EDIT_ORDER',
        'MODIFY_POSITION_RISK',
        'TOGGLE_POSITION_OWNER',
        'UPDATE_STRATEGY_CONFIG',
      ].includes(action) &&
      (isGlobalMarketId(marketRaw) || (action === 'UPDATE_STRATEGY_CONFIG' && marketRaw === 'ALL'));

    if (
      !isValidResetOne &&
      !isValidResetAll &&
      !isValidDepositOne &&
      !isValidWithdrawOne &&
      !isValidToggle &&
      !isValidOmsAction
    ) {
      return NextResponse.json(
        { error: `不支持的操作指令或市场标识: ${action}` },
        { status: 400 }
      );
    }

    const feeds = await getGlobalMarketFeedBundle(false);

    if (isValidResetOne) {
      const market: GlobalMarketId = marketRaw;
      const cap =
        typeof body?.initialCapitalRmb === 'number' &&
        body.initialCapitalRmb >= 50_000 &&
        body.initialCapitalRmb <= 100_000_000
          ? Math.round(body.initialCapitalRmb)
          : 1_000_000;
      const summaries = await withGlobalPaperLock(async () => {
        const store = readGlobalPaperStore();
        // 单市场重置后默认暂停托管，需人工确认后再恢复 AI 巡检
        store.accounts[market] = createDefaultGlobalSubAccount(market, cap, {
          autoPilotEnabled: false,
        });
        writeGlobalPaperStore(store);
        resetEvolutionMarket(market);
        return buildAllGlobalSummaries(store, feeds.assets, feeds.fx);
      });
      return NextResponse.json({ ok: true, feeds, summaries });
    }

    if (action === 'RESET_ALL') {
      const cap =
        typeof body?.initialCapitalRmb === 'number' &&
        body.initialCapitalRmb >= 50_000 &&
        body.initialCapitalRmb <= 100_000_000
          ? Math.round(body.initialCapitalRmb)
          : 1_000_000;
      const summaries = await withGlobalPaperLock(async () => {
        const fresh = createDefaultGlobalPaperStore(cap, { autoPilotEnabled: false });
        writeGlobalPaperStore(fresh);
        for (const m of GLOBAL_MARKET_IDS) resetEvolutionMarket(m);
        return buildAllGlobalSummaries(fresh, feeds.assets, feeds.fx);
      });
      return NextResponse.json({ ok: true, feeds, summaries });
    }

    if (isValidDepositOne || isValidWithdrawOne) {
      const market: GlobalMarketId = marketRaw;
      const reqCurrency = String(body?.currency ?? 'CNY').toUpperCase();
      const fxRate =
        reqCurrency === 'USDT'
          ? feeds.fx.USDT_CNY
          : reqCurrency === 'USD'
            ? feeds.fx.USD_CNY
            : reqCurrency === 'HKD'
              ? feeds.fx.HKD_CNY
              : reqCurrency === 'JPY'
                ? feeds.fx.JPY_CNY
                : reqCurrency === 'KRW'
                  ? feeds.fx.KRW_CNY
                  : reqCurrency === 'TWD'
                    ? feeds.fx.TWD_CNY
                    : 1;

      let amtRmb = 0;
      let displayTag = '';

      if (['USD', 'USDT', 'HKD', 'JPY', 'KRW', 'TWD'].includes(reqCurrency)) {
        if (feeds.fx.fxLive === false || !Number.isFinite(fxRate) || fxRate <= 0) {
          return NextResponse.json(
            { error: `实时汇率暂未就绪，无法按 ${reqCurrency} 折算，请先点击刷新或改用人民币操作` },
            { status: 503 }
          );
        }
        const rawForeign = Number(body?.rawAmount);
        const convertedRmb = Number.isFinite(rawForeign) ? Math.round(rawForeign * fxRate) : 0;
        if (!Number.isFinite(rawForeign) || convertedRmb < 5_000 || convertedRmb > 20_000_000) {
          return NextResponse.json(
            { error: `单笔 ${reqCurrency} 折合人民币须在 ¥0.5万 ~ ¥2,000万 之间` },
            { status: 400 }
          );
        }
        amtRmb = convertedRmb;
        const wanRmb = (amtRmb / 10_000).toFixed(1);
        const sym =
          reqCurrency === 'HKD'
            ? 'HK$'
            : reqCurrency === 'JPY'
              ? 'JP¥'
              : reqCurrency === 'KRW'
                ? '₩'
                : reqCurrency === 'TWD'
                  ? 'NT$'
                  : '$';
        displayTag = `${sym}${Math.round(rawForeign).toLocaleString('en-US')} ${reqCurrency} (折合¥${wanRmb}万)`;
      } else {
        const rawAmt = Number(body?.amountRmb);
        if (!Number.isFinite(rawAmt) || rawAmt < 10_000 || rawAmt > 20_000_000) {
          return NextResponse.json(
            { error: '单笔人民币追加/减资范围须在 ¥1万 ~ ¥2,000万 之间' },
            { status: 400 }
          );
        }
        amtRmb = Math.round(rawAmt);
        displayTag = `¥${(amtRmb / 10_000).toFixed(amtRmb % 10_000 === 0 ? 0 : 1)}万`;
      }

      if (isValidDepositOne) {
        const summaries = await withGlobalPaperLock(async () => {
          const store = readGlobalPaperStore();
          const acc = store.accounts[market];
          acc.initialCapitalRmb = Number((acc.initialCapitalRmb + amtRmb).toFixed(2));
          acc.cashRmb = Number((acc.cashRmb + amtRmb).toFixed(2));
          acc.peakEquityRmb = Number(((acc.peakEquityRmb || 0) + amtRmb).toFixed(2));
          acc.circuitLockedReason = null;
          appendGlobalLog(acc, {
            tag: 'MACRO',
            title: `追加入金 +${displayTag}（保留持仓与战绩）`,
            detail: `累计本金同步调增至 ¥${Math.round(acc.initialCapitalRmb).toLocaleString('zh-CN')}，可用现金增至 ¥${Math.round(acc.cashRmb).toLocaleString('zh-CN')}，真实盈亏不虚增。`,
            tone: 'indigo',
          });
          writeGlobalPaperStore(store);
          return buildAllGlobalSummaries(store, feeds.assets, feeds.fx);
        });
        return NextResponse.json({ ok: true, feeds, summaries });
      }

      // WITHDRAW_ONE: Enforce strict ¥1,000,000 base floor AND available cash ceiling
      const FLOOR_RMB = 1_000_000;
      const withdrawOutcome = await withGlobalPaperLock(async () => {
        const store = readGlobalPaperStore();
        const acc = store.accounts[market];
        const maxByCapital = Math.max(0, acc.initialCapitalRmb - FLOOR_RMB);
        const maxByCash = Math.max(0, Math.floor(acc.cashRmb));
        const maxAllowed = Math.min(maxByCapital, maxByCash);
        if (maxAllowed < 10_000 || amtRmb > maxAllowed + 2500) {
          return {
            ok: false as const,
            error: `底仓 ¥100万 不可减且不可超出现金余额，当前最多可撤出 ¥${(maxAllowed / 10_000).toFixed(2)}万`,
          };
        }
        const finalWithdrawRmb = Math.min(amtRmb, maxAllowed);
        acc.initialCapitalRmb = Math.max(
          FLOOR_RMB,
          Number((acc.initialCapitalRmb - finalWithdrawRmb).toFixed(2))
        );
        acc.cashRmb = Math.max(0, Number((acc.cashRmb - finalWithdrawRmb).toFixed(2)));
        acc.peakEquityRmb = Math.max(
          0,
          Number(((acc.peakEquityRmb || 0) - finalWithdrawRmb).toFixed(2))
        );
        appendGlobalLog(acc, {
          tag: 'MACRO',
          title: `减资出金 -¥${(finalWithdrawRmb / 10_000).toFixed(1)}万（守住 ¥100万 底仓）`,
          detail: `申请撤出 ${displayTag}；原持仓与历史战绩完整保留，累计本金调减至 ¥${Math.round(acc.initialCapitalRmb).toLocaleString('zh-CN')}，可用现金剩余 ¥${Math.round(acc.cashRmb).toLocaleString('zh-CN')}。`,
          tone: 'amber',
        });
        writeGlobalPaperStore(store);
        return {
          ok: true as const,
          summaries: buildAllGlobalSummaries(store, feeds.assets, feeds.fx),
        };
      });
      if (!withdrawOutcome.ok) {
        return NextResponse.json({ error: withdrawOutcome.error }, { status: 400 });
      }
      return NextResponse.json({ ok: true, feeds, summaries: withdrawOutcome.summaries });
    }

    if (action === 'TOGGLE_AUTOPILOT' && isGlobalMarketId(marketRaw)) {
      const market: GlobalMarketId = marketRaw;
      const enabled = Boolean(body?.autoPilotEnabled);
      const summaries = await withGlobalPaperLock(async () => {
        const store = readGlobalPaperStore();
        store.accounts[market].autoPilotEnabled = enabled;
        writeGlobalPaperStore(store);
        return buildAllGlobalSummaries(store, feeds.assets, feeds.fx);
      });
      return NextResponse.json({ ok: true, feeds, summaries });
    }

    if (action === 'PLACE_ORDER' && isGlobalMarketId(marketRaw)) {
      const market: GlobalMarketId = marketRaw;
      const clientOrderId =
        typeof body?.clientOrderId === 'string' && body.clientOrderId.trim()
          ? body.clientOrderId.trim()
          : undefined;
      const cachedReceipt = getIdempotentOrderReceipt<Record<string, unknown>>(
        `${market}:PLACE_ORDER`,
        clientOrderId
      );
      if (cachedReceipt) {
        appendTradeAuditLog({
          event: 'ORDER_DUPLICATE',
          market,
          actor: 'MANUAL',
          clientOrderId,
          symbol: String(body?.symbol ?? ''),
          reason: '检测到相同 clientOrderId 重复提交，返回已有回执（幂等防重）',
        });
        return NextResponse.json({ ...cachedReceipt, feeds, duplicate: true });
      }
      const symbol = String(body?.symbol ?? '').trim().toUpperCase();
      const sideRaw = String(body?.side ?? 'BUY_LONG').toUpperCase();
      const side =
        sideRaw === 'SHORT_OPEN' || sideRaw === 'SELL_LONG' || sideRaw === 'COVER_SHORT'
          ? sideRaw
          : 'BUY_LONG';
      const orderTypeRaw = String(body?.orderType ?? 'MARKET').toUpperCase();
      const orderType: OmsOrderType =
        orderTypeRaw === 'LIMIT'
          ? 'LIMIT'
          : orderTypeRaw === 'BRACKET'
            ? 'BRACKET'
            : orderTypeRaw === 'TRAILING_STOP'
              ? 'TRAILING_STOP'
              : orderTypeRaw === 'TWAP'
                ? 'TWAP'
                : 'MARKET';
      const twapSlices = Math.max(2, Math.min(10, Math.round(Number(body?.twapSlices ?? 4))));
      const trailingCallbackPct = Number(body?.trailingCallbackPct);
      const leverage = Math.max(1, Number(body?.leverage ?? 2));
      const marginBudgetRmb = Math.max(0, Number(body?.marginBudgetRmb ?? 0));
      const closeFraction = Math.max(0.1, Math.min(1, Number(body?.closeFraction ?? 1)));
      const limitPrice = Number(body?.limitPrice);
      const stopLossPrice = Number(body?.stopLossPrice);
      const takeProfitPrice = Number(body?.takeProfitPrice);

      const asset = (feeds.assets[market] ?? []).find(
        (a) => a.symbol.toUpperCase() === symbol
      );
      if (!asset || !asset.dataHealthy || asset.price <= 0) {
        return NextResponse.json(
          { error: `${symbol} 未通过实时行情与 K 线健康度校验，禁止下单` },
          { status: 400 }
        );
      }

      // 保守撮合：休市时任何即时成交都只能按收盘陈旧价撮合，一律拒绝；限价单改为挂单待开盘撮合
      const sessionClosed = feeds.drivers[market]?.sessionOpen === false;
      if (sessionClosed && orderType !== 'LIMIT') {
        const orderLabel =
          orderType === 'MARKET'
            ? '市价单'
            : orderType === 'TWAP'
              ? 'TWAP 拆单'
              : orderType === 'BRACKET'
                ? '括号单（止盈损）'
                : '追踪止损单';
        return NextResponse.json(
          {
            error: `${market} 当前休市，${orderLabel}需要即时成交，已拒绝；休市期间仅支持限价挂单，开盘后自动撮合`,
          },
          { status: 400 }
        );
      }

      const idemScope = `${market}:PLACE_ORDER`;
      if (!claimIdempotentOrder(idemScope, clientOrderId)) {
        return NextResponse.json(
          { error: '相同 clientOrderId 的委托正在处理中，已拦截重复提交', duplicate: true },
          { status: 409 }
        );
      }

      const outcome = await withGlobalPaperLock(async () => {
        const store = readGlobalPaperStore();
        const acc = store.accounts[market];
        const nowIso = new Date().toISOString();

        if (orderType === 'TWAP') {
          const totalBudget = marginBudgetRmb > 0 ? marginBudgetRmb : acc.cashRmb * 0.25;
          const sliceMargin = totalBudget / twapSlices;
          let filledPx = asset.price;
          if (side === 'BUY_LONG' || side === 'SHORT_OPEN') {
            const res = openGlobalMarginPosition(acc, {
              asset,
              side: side === 'BUY_LONG' ? 'LONG' : 'SHORT',
              leverage,
              marginBudgetRmb: sliceMargin,
              reason: `[TWAP拆单 1/${twapSlices}] ${String(body?.note ?? '算法切片开仓')}`,
              actor: 'MANUAL',
              strategyId: 'manual',
              orderType: 'TWAP',
              slippageBps: 1,
              stopLossPrice: Number.isFinite(stopLossPrice) && stopLossPrice > 0 ? stopLossPrice : undefined,
              takeProfitPrice: Number.isFinite(takeProfitPrice) && takeProfitPrice > 0 ? takeProfitPrice : undefined,
            });
            if (!res.ok) return { ok: false as const, error: res.message };
            filledPx = res.fill?.price ?? asset.price;
          } else {
            const firstSliceFrac = Math.min(1, closeFraction / twapSlices);
            const res = closeGlobalMarginPosition(acc, {
              symbol: asset.symbol,
              price: asset.price,
              fxToCny: asset.fxToCny,
              fraction: firstSliceFrac,
              reason: `[TWAP平仓拆单 1/${twapSlices} · 目标${Math.round(closeFraction * 100)}%]`,
              actor: 'MANUAL',
              strategyId: 'manual',
              orderType: 'TWAP',
              slippageBps: 1,
            });
            if (!res.ok) return { ok: false as const, error: res.message };
            filledPx = res.fill?.price ?? asset.price;
          }
          const twapOrd: OmsOrder = {
            id: `gtwap-${market}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            createdAt: nowIso,
            updatedAt: nowIso,
            market,
            actor: 'MANUAL',
            strategyId: 'manual',
            symbol: asset.symbol,
            name: asset.name,
            side,
            orderType: 'TWAP',
            marginBudgetRmb: Math.max(0, totalBudget - sliceMargin),
            closeFraction,
            leverage,
            stopLossPrice: Number.isFinite(stopLossPrice) && stopLossPrice > 0 ? stopLossPrice : undefined,
            takeProfitPrice: Number.isFinite(takeProfitPrice) && takeProfitPrice > 0 ? takeProfitPrice : undefined,
            twapTotalSlices: twapSlices,
            twapFilledSlices: 1,
            twapIntervalSec: DEFAULT_TWAP_INTERVAL_SEC,
            lastSliceFilledAt: nowIso,
            status: 'WORKING',
            note: String(body?.note ?? 'TWAP 算法拆单'),
          };
          acc.pendingOrders = [twapOrd, ...(acc.pendingOrders ?? [])].slice(0, 60);
          appendGlobalLog(acc, {
            tag: 'ORDER',
            title: `[TWAP启动 1/${twapSlices}] ${side} ${asset.symbol} @ ${filledPx}`,
            detail: `首片成交完成，剩余 ${twapSlices - 1} 片已挂入 OMS 队列随轮询推进。`,
            tone: 'indigo',
          });
          writeGlobalPaperStore(store);
          return { ok: true as const, queued: true, summaries: buildAllGlobalSummaries(store, feeds.assets, feeds.fx) };
        }

        if (orderType === 'LIMIT') {
          if (!Number.isFinite(limitPrice) || limitPrice <= 0) {
            return { ok: false as const, error: '限价单必须输入有效的委托价格' };
          }
          const micro = resolveInstrumentMicrostructure({
            symbol: asset.symbol,
            market,
            decimals: asset.decimals,
            priceHint: asset.price,
          });
          const snappedLimitPrice = roundToTickSize(limitPrice, micro.tickSize);
          const snappedSl =
            Number.isFinite(stopLossPrice) && stopLossPrice > 0
              ? roundToTickSize(stopLossPrice, micro.tickSize)
              : undefined;
          const snappedTp =
            Number.isFinite(takeProfitPrice) && takeProfitPrice > 0
              ? roundToTickSize(takeProfitPrice, micro.tickSize)
              : undefined;
          const needQueue =
            sessionClosed ||
            (side === 'BUY_LONG' && asset.price > snappedLimitPrice) ||
            (side === 'SELL_LONG' && asset.price < snappedLimitPrice) ||
            (side === 'SHORT_OPEN' && asset.price < snappedLimitPrice) ||
            (side === 'COVER_SHORT' && asset.price > snappedLimitPrice);
          if (needQueue) {
            const ord: OmsOrder = {
              id: `gord-${market}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              createdAt: nowIso,
              updatedAt: nowIso,
              market,
              actor: 'MANUAL',
              strategyId: 'manual',
              symbol: asset.symbol,
              name: asset.name,
              side,
              orderType: 'LIMIT',
              marginBudgetRmb: marginBudgetRmb > 0 ? marginBudgetRmb : undefined,
              closeFraction,
              leverage,
              limitPrice: snappedLimitPrice,
              stopLossPrice: snappedSl,
              takeProfitPrice: snappedTp,
              status: 'WORKING',
              note: String(body?.note ?? '人工限价委托'),
            };
            acc.pendingOrders = [ord, ...(acc.pendingOrders ?? [])].slice(0, 60);
            appendGlobalLog(acc, {
              tag: 'ORDER',
              title: `[人工限价挂单] ${side} ${asset.symbol} @ ${snappedLimitPrice}`,
              detail: `当前市价 ${asset.price}，已按最小跳价 ${micro.tickSize} 挂入 OMS 队列等待撮合。`,
              tone: 'indigo',
            });
            writeGlobalPaperStore(store);
            return { ok: true as const, queued: true, summaries: buildAllGlobalSummaries(store, feeds.assets, feeds.fx) };
          }
        }

        if (side === 'BUY_LONG' || side === 'SHORT_OPEN') {
          const res = openGlobalMarginPosition(acc, {
            asset,
            side: side === 'BUY_LONG' ? 'LONG' : 'SHORT',
            leverage,
            marginBudgetRmb: marginBudgetRmb > 0 ? marginBudgetRmb : acc.cashRmb * 0.25,
            reason: String(
              body?.note ??
                (orderType === 'TRAILING_STOP'
                  ? `人工追踪止损开仓(回撤 ${Number.isFinite(trailingCallbackPct) ? trailingCallbackPct : 2.5}%)`
                  : orderType === 'BRACKET'
                    ? '人工Bracket条件开仓'
                    : '人工市价开仓')
            ),
            actor: 'MANUAL',
            strategyId: 'manual',
            orderType,
            slippageBps: orderType === 'LIMIT' ? 0 : 2,
            stopLossPrice: Number.isFinite(stopLossPrice) && stopLossPrice > 0 ? stopLossPrice : undefined,
            takeProfitPrice: Number.isFinite(takeProfitPrice) && takeProfitPrice > 0 ? takeProfitPrice : undefined,
            trailingCallbackPct:
              orderType === 'TRAILING_STOP' && Number.isFinite(trailingCallbackPct) && trailingCallbackPct > 0
                ? Math.max(0.5, Math.min(20, trailingCallbackPct))
                : undefined,
          });
          if (!res.ok) return { ok: false as const, error: res.message };
          appendGlobalLog(acc, {
            tag: 'ORDER',
            title: `[人工开仓] ${side === 'BUY_LONG' ? '做多' : '做空'} ${asset.symbol} ${res.fill?.leverage ?? leverage}x @ ${res.fill?.price}`,
            detail: `保证金 ¥${Math.round(res.fill?.marginDeltaRmb ?? 0).toLocaleString('zh-CN')} · 名义 ¥${Math.round(res.fill?.notionalRmb ?? 0).toLocaleString('zh-CN')}`,
            tone: side === 'BUY_LONG' ? 'rose' : 'emerald',
          });
        } else {
          const res = closeGlobalMarginPosition(acc, {
            symbol: asset.symbol,
            price: asset.price,
            fxToCny: asset.fxToCny,
            fraction: closeFraction,
            reason: String(body?.note ?? '人工市价平仓'),
            actor: 'MANUAL',
            strategyId: 'manual',
            orderType,
            slippageBps: orderType === 'LIMIT' ? 0 : 2,
          });
          if (!res.ok) return { ok: false as const, error: res.message };
          appendGlobalLog(acc, {
            tag: 'ORDER',
            title: `[人工平仓] ${asset.symbol} @ ${res.fill?.price}`,
            detail: `净盈亏 ${(res.fill?.realizedPnlRmb ?? 0) >= 0 ? '+' : ''}¥${Math.round(res.fill?.realizedPnlRmb ?? 0).toLocaleString('zh-CN')}`,
            tone: (res.fill?.realizedPnlRmb ?? 0) >= 0 ? 'rose' : 'emerald',
          });
        }
        writeGlobalPaperStore(store);
        return { ok: true as const, queued: false, summaries: buildAllGlobalSummaries(store, feeds.assets, feeds.fx) };
      }).catch((err: unknown) => {
        releaseIdempotentOrder(idemScope, clientOrderId);
        throw err;
      });

      if (!outcome.ok) {
        releaseIdempotentOrder(idemScope, clientOrderId);
        return NextResponse.json({ error: outcome.error }, { status: 400 });
      }
      rememberIdempotentOrderReceipt(idemScope, clientOrderId, outcome);
      releaseIdempotentOrder(idemScope, clientOrderId);
      return NextResponse.json({ ...outcome, feeds });
    }

    if (action === 'CLOSE_POSITION' && isGlobalMarketId(marketRaw)) {
      const market: GlobalMarketId = marketRaw;
      const symbol = String(body?.symbol ?? '').trim().toUpperCase();
      const fraction = Math.max(0.1, Math.min(1, Number(body?.fraction ?? 1)));
      const outcome = await withGlobalPaperLock(async () => {
        const store = readGlobalPaperStore();
        const acc = store.accounts[market];
        const pos = acc.positions.find((p) => p.symbol.toUpperCase() === symbol);
        if (!pos) return { ok: false as const, error: `未持有 ${symbol}` };
        const asset = (feeds.assets[market] ?? []).find((a) => a.symbol === pos.symbol);
        const res = closeGlobalMarginPosition(acc, {
          symbol: pos.symbol,
          price: asset && asset.price > 0 ? asset.price : pos.lastPrice,
          fxToCny: asset && asset.fxToCny > 0 ? asset.fxToCny : pos.fxToCny,
          fraction,
          reason: `人工一键平仓 (${Math.round(fraction * 100)}%)`,
          actor: 'MANUAL',
          strategyId: pos.strategyId ?? 'manual',
          orderType: 'MARKET',
          slippageBps: 2,
        });
        if (!res.ok) return { ok: false as const, error: res.message };
        appendGlobalLog(acc, {
          tag: 'ORDER',
          title: `[人工平仓] ${pos.symbol} (${Math.round(fraction * 100)}%) @ ${res.fill?.price}`,
          detail: `实现净盈亏 ${(res.fill?.realizedPnlRmb ?? 0) >= 0 ? '+' : ''}¥${Math.round(res.fill?.realizedPnlRmb ?? 0).toLocaleString('zh-CN')}`,
          tone: (res.fill?.realizedPnlRmb ?? 0) >= 0 ? 'rose' : 'emerald',
        });
        writeGlobalPaperStore(store);
        return { ok: true as const, summaries: buildAllGlobalSummaries(store, feeds.assets, feeds.fx) };
      });
      if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: 400 });
      return NextResponse.json({ ok: true, feeds, summaries: outcome.summaries });
    }

    if (action === 'REVERSE_POSITION' && isGlobalMarketId(marketRaw)) {
      const market: GlobalMarketId = marketRaw;
      const symbol = String(body?.symbol ?? '').trim().toUpperCase();
      const outcome = await withGlobalPaperLock(async () => {
        const store = readGlobalPaperStore();
        const acc = store.accounts[market];
        const pos = acc.positions.find((p) => p.symbol.toUpperCase() === symbol);
        if (!pos) return { ok: false as const, error: `未持有 ${symbol}` };
        const asset = (feeds.assets[market] ?? []).find((a) => a.symbol === pos.symbol);
        if (!asset || !asset.dataHealthy || asset.price <= 0) {
          return { ok: false as const, error: `${symbol} 行情不健康，无法反手` };
        }
        const prevSide = pos.side;
        const prevMargin = pos.marginUsedRmb;
        const prevLev = pos.leverage;
        const closeRes = closeGlobalMarginPosition(acc, {
          symbol: pos.symbol,
          price: asset.price,
          fxToCny: asset.fxToCny,
          fraction: 1,
          reason: '人工一键反手平旧仓',
          actor: 'MANUAL',
          strategyId: 'manual',
          orderType: 'MARKET',
          slippageBps: 2,
        });
        if (!closeRes.ok) return { ok: false as const, error: closeRes.message };
        const nextSide = prevSide === 'LONG' ? 'SHORT' : 'LONG';
        const openRes = openGlobalMarginPosition(acc, {
          asset,
          side: nextSide,
          leverage: prevLev,
          marginBudgetRmb: prevMargin,
          reason: `人工一键反手开${nextSide === 'LONG' ? '多' : '空'}`,
          actor: 'MANUAL',
          strategyId: 'manual',
          orderType: 'MARKET',
          slippageBps: 2,
        });
        if (!openRes.ok) return { ok: false as const, error: `旧仓已平，但反手开仓失败：${openRes.message}` };
        appendGlobalLog(acc, {
          tag: 'ORDER',
          title: `[一键反手] ${pos.symbol} ${prevSide} → ${nextSide} (${prevLev}x)`,
          detail: `已按市价平旧开新，保证金 ¥${Math.round(openRes.fill?.marginDeltaRmb ?? 0).toLocaleString('zh-CN')}`,
          tone: 'indigo',
        });
        writeGlobalPaperStore(store);
        return { ok: true as const, summaries: buildAllGlobalSummaries(store, feeds.assets, feeds.fx) };
      });
      if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: 400 });
      return NextResponse.json({ ok: true, feeds, summaries: outcome.summaries });
    }

    if (action === 'FLATTEN_ALL' && isGlobalMarketId(marketRaw)) {
      const market: GlobalMarketId = marketRaw;
      const summaries = await withGlobalPaperLock(async () => {
        const store = readGlobalPaperStore();
        const acc = store.accounts[market];
        const assetMap = new Map((feeds.assets[market] ?? []).map((a) => [a.symbol, a]));
        let closedCount = 0;
        for (const pos of [...acc.positions]) {
          const live = assetMap.get(pos.symbol);
          const res = closeGlobalMarginPosition(acc, {
            symbol: pos.symbol,
            price: live && live.price > 0 ? live.price : pos.lastPrice,
            fxToCny: live && live.fxToCny > 0 ? live.fxToCny : pos.fxToCny,
            fraction: 1,
            reason: '一键紧急全平指令',
            actor: 'MANUAL',
            strategyId: pos.strategyId ?? 'manual',
            orderType: 'MARKET',
            slippageBps: 3,
          });
          if (res.ok) closedCount += 1;
        }
        const cancelled: OmsOrder[] = (acc.pendingOrders ?? []).map((o): OmsOrder => ({
          ...o,
          status: 'CANCELLED',
          updatedAt: new Date().toISOString(),
        }));
        acc.pendingOrders = [];
        acc.orderHistory = [...cancelled, ...(acc.orderHistory ?? [])].slice(0, 120);
        appendGlobalLog(acc, {
          tag: 'RISK',
          title: `一键全平执行：平仓 ${closedCount} 笔 / 撤单 ${cancelled.length} 笔`,
          detail: `${market} 账户已清仓并释放全部保证金。`,
          tone: 'amber',
        });
        writeGlobalPaperStore(store);
        return buildAllGlobalSummaries(store, feeds.assets, feeds.fx);
      });
      return NextResponse.json({ ok: true, feeds, summaries });
    }

    if (action === 'EDIT_ORDER' && isGlobalMarketId(marketRaw)) {
      const market: GlobalMarketId = marketRaw;
      const orderId = String(body?.orderId ?? '');
      const limitPrice = body?.limitPrice !== undefined ? Number(body.limitPrice) : undefined;
      const stopLossPrice = body?.stopLossPrice !== undefined ? Number(body.stopLossPrice) : undefined;
      const takeProfitPrice = body?.takeProfitPrice !== undefined ? Number(body.takeProfitPrice) : undefined;
      const outcome = await withGlobalPaperLock(async () => {
        const store = readGlobalPaperStore();
        const acc = store.accounts[market];
        const ord = (acc.pendingOrders ?? []).find((o) => o.id === orderId && o.status === 'WORKING');
        if (!ord) return { ok: false as const, error: '未找到可修改的活动委托' };
        if (limitPrice !== undefined) {
          if (!Number.isFinite(limitPrice) || limitPrice <= 0) {
            return { ok: false as const, error: '限价须大于 0' };
          }
          ord.limitPrice = limitPrice;
        }
        if (stopLossPrice !== undefined) {
          ord.stopLossPrice = Number.isFinite(stopLossPrice) && stopLossPrice > 0 ? stopLossPrice : undefined;
        }
        if (takeProfitPrice !== undefined) {
          ord.takeProfitPrice = Number.isFinite(takeProfitPrice) && takeProfitPrice > 0 ? takeProfitPrice : undefined;
        }
        ord.updatedAt = new Date().toISOString();
        appendGlobalLog(acc, {
          tag: 'ORDER',
          title: `[委托改单] ${ord.symbol}`,
          detail: `限价 ${ord.limitPrice ?? '--'} · 止损 ${ord.stopLossPrice ?? '--'} · 止盈 ${ord.takeProfitPrice ?? '--'}`,
          tone: 'indigo',
        });
        writeGlobalPaperStore(store);
        return { ok: true as const, summaries: buildAllGlobalSummaries(store, feeds.assets, feeds.fx) };
      });
      if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: 400 });
      return NextResponse.json({ ok: true, feeds, summaries: outcome.summaries });
    }

    if (action === 'CANCEL_ORDER' && isGlobalMarketId(marketRaw)) {
      const market: GlobalMarketId = marketRaw;
      const orderId = String(body?.orderId ?? '');
      const summaries = await withGlobalPaperLock(async () => {
        const store = readGlobalPaperStore();
        const acc = store.accounts[market];
        const idx = (acc.pendingOrders ?? []).findIndex((o) => o.id === orderId);
        if (idx >= 0) {
          const ord = acc.pendingOrders![idx];
          acc.pendingOrders!.splice(idx, 1);
          const cancelledOrd: OmsOrder = {
            ...ord,
            status: 'CANCELLED',
            updatedAt: new Date().toISOString(),
          };
          acc.orderHistory = [
            cancelledOrd,
            ...(acc.orderHistory ?? []),
          ].slice(0, 120);
          writeGlobalPaperStore(store);
        }
        return buildAllGlobalSummaries(store, feeds.assets, feeds.fx);
      });
      return NextResponse.json({ ok: true, feeds, summaries });
    }

    if (action === 'UPDATE_STRATEGY_CONFIG') {
      const targetMarkets: GlobalMarketId[] =
        marketRaw === 'ALL' ? GLOBAL_MARKET_IDS : isGlobalMarketId(marketRaw) ? [marketRaw] : [];
      const summaries = await withGlobalPaperLock(async () => {
        const store = readGlobalPaperStore();
        for (const m of targetMarkets) {
          const acc = store.accounts[m];
          const sleeves = acc.strategySleeves ?? createDefaultStrategySleeves();
          const incomingSleeves = body?.strategySleeves as
            | Partial<Record<StrategySleeveId, { enabled?: boolean; weightPct?: number }>>
            | undefined;
          if (incomingSleeves && typeof incomingSleeves === 'object') {
            for (const key of ['trend_cta', 'breakout_momentum', 'mean_reversion', 'stealth_event', 'carry_basis', 'stat_arb_pairs'] as StrategySleeveId[]) {
              const patch = incomingSleeves[key];
              if (!patch) continue;
              if (typeof patch.enabled === 'boolean') sleeves[key].enabled = patch.enabled;
              if (typeof patch.weightPct === 'number' && patch.weightPct >= 5 && patch.weightPct <= 80) {
                sleeves[key].weightPct = Math.round(patch.weightPct);
              }
            }
            acc.strategySleeves = sleeves;
          }
          const rc = acc.riskControls ?? createDefaultRiskControls(45);
          const incomingRc = body?.riskControls as Record<string, unknown> | undefined;
          if (incomingRc && typeof incomingRc === 'object') {
            if (typeof incomingRc.maxDrawdownKillPct === 'number') {
              rc.maxDrawdownKillPct = Math.max(3, Math.min(100, incomingRc.maxDrawdownKillPct));
            }
            if (typeof incomingRc.volTargetPct === 'number') {
              rc.volTargetPct = Math.max(5, Math.min(100, incomingRc.volTargetPct));
            }
            if (typeof incomingRc.maxSingleWeightPct === 'number') {
              rc.maxSingleWeightPct = Math.max(10, Math.min(100, incomingRc.maxSingleWeightPct));
            }
            if (typeof incomingRc.dailyLossLimitPct === 'number') {
              rc.dailyLossLimitPct = Math.max(1, Math.min(100, incomingRc.dailyLossLimitPct));
            }
            if (typeof incomingRc.maxSingleOrderNotionalRmb === 'number') {
              rc.maxSingleOrderNotionalRmb = Math.max(
                50_000,
                Math.min(100_000_000, Math.round(incomingRc.maxSingleOrderNotionalRmb))
              );
            }
            if (typeof incomingRc.killSwitchActive === 'boolean') {
              rc.killSwitchActive = incomingRc.killSwitchActive;
              if (!incomingRc.killSwitchActive) rc.killSwitchReason = null;
            }
            acc.riskControls = rc;
          }
          appendGlobalLog(acc, {
            tag: 'MACRO',
            title: `更新 ${m} 策略矩阵与组合风控`,
            detail: `回撤熔断 ${rc.maxDrawdownKillPct}% · 目标波动率 ${rc.volTargetPct}% · 熔断 ${rc.killSwitchActive ? '已激活' : '正常'}`,
            tone: 'indigo',
          });
        }
        writeGlobalPaperStore(store);
        return buildAllGlobalSummaries(store, feeds.assets, feeds.fx);
      });
      return NextResponse.json({ ok: true, feeds, summaries });
    }

    if (action === 'MODIFY_POSITION_RISK' && isGlobalMarketId(marketRaw)) {
      const market: GlobalMarketId = marketRaw;
      const symbol = String(body?.symbol ?? '').trim().toUpperCase();
      const sl = Number(body?.stopLossPrice);
      const tp = Number(body?.takeProfitPrice);
      const trail = Number(body?.trailingCallbackPct);
      const outcome = await withGlobalPaperLock(async () => {
        const store = readGlobalPaperStore();
        const acc = store.accounts[market];
        const pos = acc.positions.find((p) => p.symbol.toUpperCase() === symbol);
        if (!pos) return { ok: false as const, error: `未持有 ${symbol}` };
        const nextTrail =
          Number.isFinite(trail) && trail > 0 ? Math.max(0.5, Math.min(20, trail)) : undefined;
        pos.stopLossPrice = Number.isFinite(sl) && sl > 0 ? sl : undefined;
        pos.takeProfitPrice = Number.isFinite(tp) && tp > 0 ? tp : undefined;
        pos.trailingCallbackPct = nextTrail;
        appendGlobalLog(acc, {
          tag: 'RISK',
          title: `[调整止盈止损] ${pos.symbol}`,
          detail: `SL: ${Number.isFinite(sl) && sl > 0 ? sl : '未设'} · TP: ${Number.isFinite(tp) && tp > 0 ? tp : '未设'} · 追踪: ${nextTrail ? `${nextTrail}%` : '未设'}`,
          tone: 'amber',
        });
        writeGlobalPaperStore(store);
        return { ok: true as const, summaries: buildAllGlobalSummaries(store, feeds.assets, feeds.fx) };
      });
      if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: 400 });
      return NextResponse.json({ ok: true, feeds, summaries: outcome.summaries });
    }

    if (action === 'TOGGLE_POSITION_OWNER' && isGlobalMarketId(marketRaw)) {
      const market: GlobalMarketId = marketRaw;
      const symbol = String(body?.symbol ?? '').trim().toUpperCase();
      const nextOwner: 'AI' | 'MANUAL' =
        String(body?.owner ?? '').toUpperCase() === 'AI' ? 'AI' : 'MANUAL';
      const outcome = await withGlobalPaperLock(async () => {
        const store = readGlobalPaperStore();
        const acc = store.accounts[market];
        const pos = acc.positions.find((p) => p.symbol.toUpperCase() === symbol);
        if (!pos) return { ok: false as const, error: `未持有 ${symbol}` };
        pos.owner = nextOwner;
        appendGlobalLog(acc, {
          tag: 'MACRO',
          title: `[托管切换] ${pos.symbol} → ${nextOwner === 'MANUAL' ? '人工接管（AI免平仓）' : '交由AI自动托管'}`,
          detail:
            nextOwner === 'MANUAL'
              ? '已锁定为人工持仓，AI 引擎不再自动平仓、减仓或换仓（强平线与自设 SL/TP 仍有效）。'
              : '已移交 AI 量化引擎自动管理移动止盈与组合换强。',
          tone: nextOwner === 'MANUAL' ? 'amber' : 'indigo',
        });
        writeGlobalPaperStore(store);
        return { ok: true as const, summaries: buildAllGlobalSummaries(store, feeds.assets, feeds.fx) };
      });
      if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: 400 });
      return NextResponse.json({ ok: true, feeds, summaries: outcome.summaries });
    }

    return NextResponse.json({ error: `未处理的指令: ${action}` }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '操作全球模拟账本失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
export const POST = withTenantRoute(handlePOST);
