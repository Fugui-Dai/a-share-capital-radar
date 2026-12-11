import { withTenantRoute } from '@/lib/tenant-route';
import { NextRequest, NextResponse } from 'next/server';
import { fetchBatchLiveQuotes, normalizeToTsCode } from '@/lib/live-quotes';
import { isAShareAutoTradingSession } from '@/lib/ashare-time';
import {
  appendDecisionLog,
  createDefaultPaperAccount,
  createDefaultRiskControls,
  createDefaultStrategySleeves,
  DEFAULT_TWAP_INTERVAL_SEC,
  executePaperOrder,
  getSellableShares,
  getShanghaiDateStr,
  readPaperAccount,
  repricePaperAccount,
  withPaperAccountLock,
  writePaperAccount,
  type AShareMarginMode,
  type AShareOrderSide,
  type OmsOrder,
  type OmsOrderType,
  type StrategySleeveId,
} from '@/lib/paper-trading';
import { resetEvolutionMarket } from '@/lib/strategy-evolution';
import {
  appendTradeAuditLog,
  claimIdempotentOrder,
  getIdempotentOrderReceipt,
  releaseIdempotentOrder,
  rememberIdempotentOrderReceipt,
} from '@/lib/trade-audit-log';

async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: '无效的 JSON 请求体' }, { status: 400 });
    }
    const action = String(body?.action ?? 'CONFIG').toUpperCase();

    if (action === 'RESET') {
      const rawCap = Number(body?.initialCapital);
      const cap =
        Number.isFinite(rawCap) && rawCap >= 50_000 && rawCap <= 100_000_000
          ? Math.round(rawCap)
          : 1_000_000;
      const summary = await withPaperAccountLock(async () => {
        // 重置后默认暂停托管，避免初始化数秒内被自动巡检重新开仓
        const fresh = createDefaultPaperAccount(cap, { autoPilotEnabled: false });
        writePaperAccount(fresh);
        resetEvolutionMarket('A');
        return repricePaperAccount(fresh, new Map());
      });
      return NextResponse.json({ ok: true, summary });
    }

    if (action === 'DEPOSIT') {
      const rawAmt = Number(body?.amount);
      if (!Number.isFinite(rawAmt) || rawAmt < 10_000 || rawAmt > 20_000_000) {
        return NextResponse.json(
          { error: '单笔追加入金须在 ¥1万 ~ ¥2,000万 之间' },
          { status: 400 }
        );
      }
      const amt = Math.round(rawAmt);
      const summary = await withPaperAccountLock(async () => {
        let account = readPaperAccount();
        account.initialCapital = Number((account.initialCapital + amt).toFixed(2));
        account.cash = Number((account.cash + amt).toFixed(2));
        account = appendDecisionLog(account, {
          tag: 'MACRO',
          title: `追加入金 +¥${(amt / 10_000).toFixed(amt % 10_000 === 0 ? 0 : 1)}万（翻盘子弹就位）`,
          detail: `原持仓与历史战绩完整保留；累计本金调增至 ¥${Math.round(account.initialCapital).toLocaleString('zh-CN')}，可用现金增至 ¥${Math.round(account.cash).toLocaleString('zh-CN')}，盈亏口径严格不虚增。`,
          tone: 'indigo',
        });
        writePaperAccount(account);
        const quotes = await fetchBatchLiveQuotes(account.positions.map((p) => p.tsCode));
        return repricePaperAccount(account, quotes);
      });
      return NextResponse.json({ ok: true, summary });
    }

    if (action === 'WITHDRAW') {
      const FLOOR_CAPITAL = 1_000_000;
      const rawAmt = Number(body?.amount);
      if (!Number.isFinite(rawAmt) || rawAmt < 10_000 || rawAmt > 20_000_000) {
        return NextResponse.json(
          { error: '单笔减资出金须在 ¥1万 ~ ¥2,000万 之间' },
          { status: 400 }
        );
      }
      const reqAmt = Math.round(rawAmt);
      const result = await withPaperAccountLock(async () => {
        let account = readPaperAccount();
        const maxByCap = Math.max(0, account.initialCapital - FLOOR_CAPITAL);
        const maxByCash = Math.max(0, Math.floor(account.cash));
        const maxAllowed = Math.min(maxByCap, maxByCash);
        if (maxAllowed < 10_000 || reqAmt > maxAllowed + 500) {
          return {
            ok: false as const,
            error: `底仓 ¥100万 不可减且不可超出现金余额，当前最多可撤出 ¥${(maxAllowed / 10_000).toFixed(2)}万`,
          };
        }
        const amt = Math.min(reqAmt, maxAllowed);
        account.initialCapital = Math.max(FLOOR_CAPITAL, Number((account.initialCapital - amt).toFixed(2)));
        account.cash = Math.max(0, Number((account.cash - amt).toFixed(2)));
        account = appendDecisionLog(account, {
          tag: 'MACRO',
          title: `减资出金 -¥${(amt / 10_000).toFixed(amt % 10_000 === 0 ? 0 : 1)}万（守住 ¥100万 底仓）`,
          detail: `原持仓与历史盈亏不受影响；投入本金调减至 ¥${Math.round(account.initialCapital).toLocaleString('zh-CN')}，可用现金剩余 ¥${Math.round(account.cash).toLocaleString('zh-CN')}。`,
          tone: 'amber',
        });
        writePaperAccount(account);
        const quotes = await fetchBatchLiveQuotes(account.positions.map((p) => p.tsCode));
        return { ok: true as const, summary: repricePaperAccount(account, quotes) };
      });
      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: 400 });
      }
      return NextResponse.json({ ok: true, summary: result.summary });
    }

    if (action === 'CONFIG') {
      const summary = await withPaperAccountLock(async () => {
        let account = readPaperAccount();
        if (typeof body?.autoPilotEnabled === 'boolean') {
          account.autoPilotEnabled = body.autoPilotEnabled;
          const changedLabel = body.autoPilotEnabled
            ? '开启 AI 全权自主操盘（页面打开且盘中自动择时定仓，关闭页面即停并保留全部资金持仓）'
            : '暂停 AI 自动操盘（当前资金与持仓原封保留）';
          account = appendDecisionLog(account, {
            tag: 'MACRO',
            title: '交易台运行状态更新',
            detail: changedLabel,
            tone: 'indigo',
          });
        }
        writePaperAccount(account);
        const quotes = await fetchBatchLiveQuotes(account.positions.map((p) => p.tsCode));
        return repricePaperAccount(account, quotes);
      });
      return NextResponse.json({ ok: true, summary });
    }

    if (action === 'PLACE_ORDER') {
      const clientOrderId =
        typeof body?.clientOrderId === 'string' && body.clientOrderId.trim()
          ? body.clientOrderId.trim()
          : undefined;
      const cachedReceipt = getIdempotentOrderReceipt<Record<string, unknown>>(
        'A:PLACE_ORDER',
        clientOrderId
      );
      if (cachedReceipt) {
        appendTradeAuditLog({
          event: 'ORDER_DUPLICATE',
          market: 'A',
          actor: 'MANUAL',
          clientOrderId,
          symbol: String(body?.tsCode ?? body?.symbol ?? ''),
          reason: '检测到相同 clientOrderId 重复提交，返回已有回执（幂等防重）',
        });
        return NextResponse.json({ ...cachedReceipt, duplicate: true });
      }

      const rawCode = String(body?.tsCode ?? body?.symbol ?? '').trim();
      const tsCode = normalizeToTsCode(rawCode);
      if (!tsCode) {
        return NextResponse.json({ error: '请输入合法的 A 股代码（如 600519.SH / 510300.SH）' }, { status: 400 });
      }
      const rawSide = String(body?.side ?? 'BUY').toUpperCase();
      const side: AShareOrderSide =
        rawSide === 'SELL'
          ? 'SELL'
          : rawSide === 'SHORT_OPEN'
            ? 'SHORT_OPEN'
            : rawSide === 'COVER_SHORT'
              ? 'COVER_SHORT'
              : 'BUY';
      const rawMarginMode = String(body?.marginMode ?? 'CASH').toUpperCase();
      const rawLev = Number(body?.leverage);
      const marginMode: AShareMarginMode =
        side === 'SHORT_OPEN' || side === 'COVER_SHORT' || rawMarginMode === 'SHORT_LENDING'
          ? 'SHORT_LENDING'
          : rawMarginMode === 'FINANCING' || (Number.isFinite(rawLev) && rawLev > 1.01)
            ? 'FINANCING'
            : 'CASH';
      const leverage =
        marginMode === 'FINANCING'
          ? Number(Math.min(2, Math.max(1, Number.isFinite(rawLev) ? rawLev : 2)).toFixed(2))
          : marginMode === 'SHORT_LENDING'
            ? Number(Math.min(1.5, Math.max(1, Number.isFinite(rawLev) ? rawLev : 1)).toFixed(2))
            : 1;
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
      const requestedShares = Number(body?.shares);
      const budgetYuan = Number(body?.budgetYuan);
      const limitPrice = Number(body?.limitPrice);
      const stopLossPrice = Number(body?.stopLossPrice);
      const takeProfitPrice = Number(body?.takeProfitPrice);

      const quotes = await fetchBatchLiveQuotes([tsCode]);
      const live = quotes.get(tsCode);
      if (!live || live.price <= 0) {
        return NextResponse.json({ error: `未获取到 ${tsCode} 实时行情，禁止盲目下单` }, { status: 400 });
      }

      // 保守撮合：休市时报价是陈旧收盘价，任何「需要即时成交」的委托类型一律拒绝；
      // 只有限价单可入队，等开盘后由撮合器按真实报价成交。
      const sessionClosed = !isAShareAutoTradingSession();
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
            error: `A 股当前休市（或交易日历未覆盖当年），${orderLabel}需要即时成交，已拒绝；休市期间仅支持限价挂单，开盘后自动撮合`,
          },
          { status: 400 }
        );
      }

      if (!claimIdempotentOrder('A:PLACE_ORDER', clientOrderId)) {
        return NextResponse.json(
          { error: '相同 clientOrderId 的委托正在处理中，已拦截重复提交', duplicate: true },
          { status: 409 }
        );
      }

      const outcome = await withPaperAccountLock(async () => {
        let account = readPaperAccount();
        const nowIso = new Date().toISOString();

        if (orderType === 'TWAP') {
          const sliceBudget = Number.isFinite(budgetYuan) && budgetYuan > 0 ? budgetYuan / twapSlices : undefined;
          const sliceShares =
            Number.isFinite(requestedShares) && requestedShares > 0
              ? Math.max(100, Math.floor(requestedShares / twapSlices / 100) * 100)
              : undefined;
          const res = executePaperOrder({
            account,
            actor: 'MANUAL',
            strategyId: 'manual',
            orderType: 'TWAP',
            slippageBps: 1,
            side,
            marginMode,
            leverage,
            tsCode,
            name: live.name || tsCode,
            sector: String(body?.sector ?? 'TWAP算法单'),
            price: live.price,
            changePct: live.changePct,
            requestedShares: sliceShares,
            budgetYuan: sliceBudget,
            stopLossPrice: Number.isFinite(stopLossPrice) && stopLossPrice > 0 ? stopLossPrice : undefined,
            takeProfitPrice: Number.isFinite(takeProfitPrice) && takeProfitPrice > 0 ? takeProfitPrice : undefined,
            reason: `[TWAP拆单 1/${twapSlices}] ${String(body?.note ?? '算法切片执行')}`,
          });
          if (!res.ok) return { ok: false as const, error: res.error || 'TWAP 首片下单失败' };
          account = res.account;
          const remBudget = Number.isFinite(budgetYuan) && budgetYuan > 0 ? Math.max(0, budgetYuan - (sliceBudget ?? 0)) : undefined;
          const remShares =
            Number.isFinite(requestedShares) && requestedShares > 0 && res.fill
              ? Math.max(0, requestedShares - res.fill.shares)
              : undefined;
          const twapOrd: OmsOrder = {
            id: `twap-A-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            createdAt: nowIso,
            updatedAt: nowIso,
            market: 'A',
            actor: 'MANUAL',
            strategyId: 'manual',
            symbol: tsCode,
            name: live.name || tsCode,
            side,
            marginMode,
            leverage,
            orderType: 'TWAP',
            qty: remShares,
            budgetYuan: remBudget,
            stopLossPrice: Number.isFinite(stopLossPrice) && stopLossPrice > 0 ? stopLossPrice : undefined,
            takeProfitPrice: Number.isFinite(takeProfitPrice) && takeProfitPrice > 0 ? takeProfitPrice : undefined,
            twapTotalSlices: twapSlices,
            twapFilledSlices: 1,
            twapIntervalSec: DEFAULT_TWAP_INTERVAL_SEC,
            lastSliceFilledAt: nowIso,
            status: 'WORKING',
            note: String(body?.note ?? 'TWAP 算法拆单'),
          };
          account.pendingOrders = [twapOrd, ...(account.pendingOrders ?? [])].slice(0, 60);
          account = appendDecisionLog(account, {
            tag: 'ORDER',
            title: `[TWAP启动 1/${twapSlices}] ${live.name} ${res.fill?.shares ?? 0}股 @ ¥${res.fill?.price}`,
            detail: `首片已成交，剩余 ${twapSlices - 1} 片已进入 OMS 队列随轮询自动切片执行。`,
            tone: 'indigo',
          });
          writePaperAccount(account);
          const qMap = await fetchBatchLiveQuotes(account.positions.map((p) => p.tsCode));
          return { ok: true as const, queued: true, fill: res.fill, summary: repricePaperAccount(account, qMap) };
        }

        if (orderType === 'LIMIT') {
          if (!Number.isFinite(limitPrice) || limitPrice <= 0) {
            return { ok: false as const, error: '限价单必须填写有效委托价格' };
          }
          const needQueue =
            sessionClosed ||
            ((side === 'BUY' || side === 'COVER_SHORT') && live.price > limitPrice) ||
            ((side === 'SELL' || side === 'SHORT_OPEN') && live.price < limitPrice);
          if (needQueue) {
            const ord: OmsOrder = {
              id: `ord-A-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              createdAt: nowIso,
              updatedAt: nowIso,
              market: 'A',
              actor: 'MANUAL',
              strategyId: 'manual',
              symbol: tsCode,
              name: live.name || tsCode,
              side,
              marginMode,
              leverage,
              orderType: 'LIMIT',
              qty: Number.isFinite(requestedShares) && requestedShares > 0 ? Math.floor(requestedShares / 100) * 100 : undefined,
              budgetYuan: Number.isFinite(budgetYuan) && budgetYuan > 0 ? budgetYuan : undefined,
              limitPrice,
              stopLossPrice: Number.isFinite(stopLossPrice) && stopLossPrice > 0 ? stopLossPrice : undefined,
              takeProfitPrice: Number.isFinite(takeProfitPrice) && takeProfitPrice > 0 ? takeProfitPrice : undefined,
              status: 'WORKING',
              note: String(body?.note ?? '人工限价委托'),
            };
            account.pendingOrders = [ord, ...(account.pendingOrders ?? [])].slice(0, 60);
            const sideVerb =
              side === 'SHORT_OPEN'
                ? '融券卖出'
                : side === 'COVER_SHORT'
                  ? '买券还券'
                  : side === 'SELL'
                    ? '卖出'
                    : marginMode === 'FINANCING'
                      ? `融资买入(${leverage}x)`
                      : '买入';
            account = appendDecisionLog(account, {
              tag: 'ORDER',
              title: `[人工限价挂单] ${sideVerb} ${live.name} @ ¥${limitPrice}`,
              detail: `当前市价 ¥${live.price.toFixed(3)}，已挂入 OMS 撮合队列等待触发。`,
              tone: 'indigo',
            });
            writePaperAccount(account);
            const qMap = await fetchBatchLiveQuotes(account.positions.map((p) => p.tsCode));
            return { ok: true as const, queued: true, summary: repricePaperAccount(account, qMap) };
          }
        }

        const res = executePaperOrder({
          account,
          actor: 'MANUAL',
          strategyId: 'manual',
          orderType,
          slippageBps: orderType === 'LIMIT' ? 0 : 2,
          side,
          marginMode,
          leverage,
          tsCode,
          name: live.name || tsCode,
          sector: String(body?.sector ?? '手工交易'),
          price: live.price,
          changePct: live.changePct,
          requestedShares: Number.isFinite(requestedShares) && requestedShares > 0 ? requestedShares : undefined,
          budgetYuan: Number.isFinite(budgetYuan) && budgetYuan > 0 ? budgetYuan : undefined,
          stopLossPrice: Number.isFinite(stopLossPrice) && stopLossPrice > 0 ? stopLossPrice : undefined,
          takeProfitPrice: Number.isFinite(takeProfitPrice) && takeProfitPrice > 0 ? takeProfitPrice : undefined,
          trailingCallbackPct:
            orderType === 'TRAILING_STOP' && Number.isFinite(trailingCallbackPct) && trailingCallbackPct > 0
              ? Math.max(0.5, Math.min(20, trailingCallbackPct))
              : undefined,
          reason: String(
            body?.note ??
              (orderType === 'TRAILING_STOP'
                ? `人工追踪止损单(回撤 ${Number.isFinite(trailingCallbackPct) ? trailingCallbackPct : 2.5}%)`
                : orderType === 'BRACKET'
                  ? '人工Bracket条件委托'
                  : side === 'SHORT_OPEN'
                    ? '人工融券卖出委托'
                    : side === 'COVER_SHORT'
                      ? '人工买券还券委托'
                      : marginMode === 'FINANCING'
                        ? `人工融资买入(${leverage}x)`
                        : '人工市价委托')
          ),
        });
        if (!res.ok) {
          return { ok: false as const, error: res.error || '下单失败' };
        }
        account = res.account;
        if (res.fill) {
          const fillVerb =
            side === 'SHORT_OPEN'
              ? '融券卖出'
              : side === 'COVER_SHORT'
                ? '买券还券'
                : side === 'SELL'
                  ? '卖出'
                  : marginMode === 'FINANCING'
                    ? `融资买入(${leverage}x)`
                    : '买入';
          account = appendDecisionLog(account, {
            tag: 'ORDER',
            title: `[人工${fillVerb}] ${live.name} ${res.fill.shares}股 @ ¥${res.fill.price}`,
            detail: `金额 ¥${Math.round(res.fill.amount).toLocaleString('zh-CN')} · 佣金印花 ¥${(res.fill.fee + res.fill.stampDuty).toFixed(2)}`,
            tone: side === 'BUY' || side === 'COVER_SHORT' ? 'rose' : 'emerald',
          });
        }
        writePaperAccount(account);
        const qMap = await fetchBatchLiveQuotes(account.positions.map((p) => p.tsCode));
        return { ok: true as const, queued: false, fill: res.fill, summary: repricePaperAccount(account, qMap) };
      }).catch((err: unknown) => {
        releaseIdempotentOrder('A:PLACE_ORDER', clientOrderId);
        throw err;
      });
      if (!outcome.ok) {
        releaseIdempotentOrder('A:PLACE_ORDER', clientOrderId);
        return NextResponse.json({ error: outcome.error }, { status: 400 });
      }
      rememberIdempotentOrderReceipt('A:PLACE_ORDER', clientOrderId, outcome);
      releaseIdempotentOrder('A:PLACE_ORDER', clientOrderId);
      return NextResponse.json(outcome);
    }

    if (action === 'CLOSE_POSITION') {
      const tsCode = normalizeToTsCode(String(body?.tsCode ?? body?.symbol ?? ''));
      const fraction = Math.max(0.1, Math.min(1, Number(body?.fraction ?? 1)));
      const reqPosSide = String(body?.positionSide ?? '').toUpperCase();
      if (!tsCode) {
        return NextResponse.json({ error: '缺少标的代码' }, { status: 400 });
      }
      const quotes = await fetchBatchLiveQuotes([tsCode]);
      const outcome = await withPaperAccountLock(async () => {
        let account = readPaperAccount();
        const pos =
          (reqPosSide === 'SHORT'
            ? account.positions.find((p) => p.tsCode === tsCode && p.positionSide === 'SHORT')
            : reqPosSide === 'LONG'
              ? account.positions.find((p) => p.tsCode === tsCode && p.positionSide !== 'SHORT')
              : undefined) ?? account.positions.find((p) => p.tsCode === tsCode);
        if (!pos) return { ok: false as const, error: `未持有 ${tsCode}` };
        const isShort = pos.positionSide === 'SHORT';
        const live = quotes.get(tsCode);
        const price = live && live.price > 0 ? live.price : pos.lastPrice;
        const closeable = isShort ? pos.shares : getSellableShares(pos, getShanghaiDateStr());
        const targetShares =
          fraction >= 0.99
            ? closeable
            : Math.max(100, Math.floor((closeable * fraction) / 100) * 100);
        const res = executePaperOrder({
          account,
          actor: 'MANUAL',
          strategyId: pos.strategyId ?? 'manual',
          orderType: 'MARKET',
          slippageBps: 2,
          side: isShort ? 'COVER_SHORT' : 'SELL',
          tsCode: pos.tsCode,
          name: pos.name,
          price,
          changePct: live?.changePct ?? pos.changePct,
          requestedShares: targetShares,
          reason: isShort
            ? `人工买券还券 (${Math.round(fraction * 100)}%)`
            : `人工一键平仓 (${Math.round(fraction * 100)}%)`,
        });
        if (!res.ok) return { ok: false as const, error: res.error || '平仓失败' };
        account = res.account;
        if (res.fill) {
          account = appendDecisionLog(account, {
            tag: 'ORDER',
            title: `[人工平仓] ${pos.name} ${res.fill.shares}股 @ ¥${res.fill.price}`,
            detail: `实现盈亏 ${(res.fill.realizedPnl ?? 0) >= 0 ? '+' : ''}¥${Math.round(res.fill.realizedPnl ?? 0).toLocaleString('zh-CN')}`,
            tone: (res.fill.realizedPnl ?? 0) >= 0 ? 'rose' : 'emerald',
          });
        }
        writePaperAccount(account);
        const qMap = await fetchBatchLiveQuotes(account.positions.map((p) => p.tsCode));
        return { ok: true as const, summary: repricePaperAccount(account, qMap) };
      });
      if (!outcome.ok) {
        return NextResponse.json({ error: outcome.error }, { status: 400 });
      }
      return NextResponse.json(outcome);
    }

    if (action === 'FLATTEN_ALL') {
      const outcome = await withPaperAccountLock(async () => {
        let account = readPaperAccount();
        const qMap = await fetchBatchLiveQuotes(account.positions.map((p) => p.tsCode));
        const today = getShanghaiDateStr();
        let closedCount = 0;
        let blockedT1 = 0;
        for (const pos of [...account.positions]) {
          const isShort = pos.positionSide === 'SHORT';
          const sellable = isShort ? pos.shares : getSellableShares(pos, today);
          if (sellable <= 0) {
            blockedT1 += 1;
            continue;
          }
          const live = qMap.get(pos.tsCode);
          const res = executePaperOrder({
            account,
            actor: 'MANUAL',
            strategyId: pos.strategyId ?? 'manual',
            orderType: 'MARKET',
            slippageBps: 3,
            side: isShort ? 'COVER_SHORT' : 'SELL',
            tsCode: pos.tsCode,
            name: pos.name,
            price: live && live.price > 0 ? live.price : pos.lastPrice,
            changePct: live?.changePct ?? pos.changePct,
            reason: '一键紧急全平指令',
          });
          if (res.ok) {
            account = res.account;
            closedCount += 1;
          }
        }
        const cancelled: OmsOrder[] = (account.pendingOrders ?? []).map((o): OmsOrder => ({
          ...o,
          status: 'CANCELLED',
          updatedAt: new Date().toISOString(),
        }));
        account.pendingOrders = [];
        account.orderHistory = [...cancelled, ...(account.orderHistory ?? [])].slice(0, 120);
        account = appendDecisionLog(account, {
          tag: 'RISK',
          title: `一键全平执行：平仓 ${closedCount} 只 / 撤单 ${cancelled.length} 笔`,
          detail:
            blockedT1 > 0
              ? `另有 ${blockedT1} 只因 A 股 T+1 限制今日不可卖，已保留至明日开盘可平。`
              : '所有可卖头寸与挂单已全部清理完毕。',
          tone: 'amber',
        });
        writePaperAccount(account);
        return { ok: true as const, closedCount, blockedT1, summary: repricePaperAccount(account, qMap) };
      });
      return NextResponse.json(outcome);
    }

    if (action === 'EDIT_ORDER') {
      const orderId = String(body?.orderId ?? '');
      const limitPrice = body?.limitPrice !== undefined ? Number(body.limitPrice) : undefined;
      const stopLossPrice = body?.stopLossPrice !== undefined ? Number(body.stopLossPrice) : undefined;
      const takeProfitPrice = body?.takeProfitPrice !== undefined ? Number(body.takeProfitPrice) : undefined;
      const outcome = await withPaperAccountLock(async () => {
        let account = readPaperAccount();
        const ord = (account.pendingOrders ?? []).find((o) => o.id === orderId && o.status === 'WORKING');
        if (!ord) return { ok: false as const, error: '未找到可修改的活动委托' };
        if (limitPrice !== undefined) {
          if (!Number.isFinite(limitPrice) || limitPrice <= 0) {
            return { ok: false as const, error: '委托限价须大于 0' };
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
        account = appendDecisionLog(account, {
          tag: 'ORDER',
          title: `[委托改单] ${ord.name}`,
          detail: `限价 ¥${ord.limitPrice ?? '--'} · 止损 ¥${ord.stopLossPrice ?? '--'} · 止盈 ¥${ord.takeProfitPrice ?? '--'}`,
          tone: 'indigo',
        });
        writePaperAccount(account);
        const qMap = await fetchBatchLiveQuotes(account.positions.map((p) => p.tsCode));
        return { ok: true as const, summary: repricePaperAccount(account, qMap) };
      });
      if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: 400 });
      return NextResponse.json(outcome);
    }

    if (action === 'CANCEL_ORDER') {
      const orderId = String(body?.orderId ?? '');
      const summary = await withPaperAccountLock(async () => {
        const account = readPaperAccount();
        const idx = (account.pendingOrders ?? []).findIndex((o) => o.id === orderId);
        if (idx >= 0) {
          const ord = account.pendingOrders![idx];
          account.pendingOrders!.splice(idx, 1);
          const cancelledOrd: OmsOrder = {
            ...ord,
            status: 'CANCELLED',
            updatedAt: new Date().toISOString(),
          };
          account.orderHistory = [
            cancelledOrd,
            ...(account.orderHistory ?? []),
          ].slice(0, 120);
          writePaperAccount(account);
        }
        const qMap = await fetchBatchLiveQuotes(account.positions.map((p) => p.tsCode));
        return repricePaperAccount(account, qMap);
      });
      return NextResponse.json({ ok: true, summary });
    }

    if (action === 'UPDATE_STRATEGY_CONFIG') {
      const summary = await withPaperAccountLock(async () => {
        let account = readPaperAccount();
        const sleeves = account.strategySleeves ?? createDefaultStrategySleeves();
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
          account.strategySleeves = sleeves;
        }
        const rc = account.riskControls ?? createDefaultRiskControls(35);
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
          account.riskControls = rc;
        }
        account = appendDecisionLog(account, {
          tag: 'MACRO',
          title: '更新 A 股策略矩阵与组合风控阈值',
          detail: `回撤熔断 ${rc.maxDrawdownKillPct}% · 目标波动率 ${rc.volTargetPct}% · 熔断状态 ${rc.killSwitchActive ? '已激活' : '正常'}`,
          tone: 'indigo',
        });
        writePaperAccount(account);
        const qMap = await fetchBatchLiveQuotes(account.positions.map((p) => p.tsCode));
        return repricePaperAccount(account, qMap);
      });
      return NextResponse.json({ ok: true, summary });
    }

    if (action === 'MODIFY_POSITION_RISK') {
      const tsCode = normalizeToTsCode(String(body?.tsCode ?? body?.symbol ?? ''));
      const sl = Number(body?.stopLossPrice);
      const tp = Number(body?.takeProfitPrice);
      const trail = Number(body?.trailingCallbackPct);
      if (!tsCode) return NextResponse.json({ error: '缺少标的代码' }, { status: 400 });
      const outcome = await withPaperAccountLock(async () => {
        let account = readPaperAccount();
        const idx = account.positions.findIndex((p) => p.tsCode === tsCode);
        if (idx < 0) return { ok: false as const, error: `未持有 ${tsCode}` };
        const pos = account.positions[idx];
        const nextTrail =
          Number.isFinite(trail) && trail > 0 ? Math.max(0.5, Math.min(20, trail)) : undefined;
        account.positions[idx] = {
          ...pos,
          stopLossPrice: Number.isFinite(sl) && sl > 0 ? sl : undefined,
          takeProfitPrice: Number.isFinite(tp) && tp > 0 ? tp : undefined,
          trailingCallbackPct: nextTrail,
        };
        account = appendDecisionLog(account, {
          tag: 'RISK',
          title: `[调整止盈止损] ${pos.name}`,
          detail: `SL: ${Number.isFinite(sl) && sl > 0 ? `¥${sl}` : '未设'} · TP: ${Number.isFinite(tp) && tp > 0 ? `¥${tp}` : '未设'} · 追踪: ${nextTrail ? `${nextTrail}%` : '未设'}`,
          tone: 'amber',
        });
        writePaperAccount(account);
        const qMap = await fetchBatchLiveQuotes(account.positions.map((p) => p.tsCode));
        return { ok: true as const, summary: repricePaperAccount(account, qMap) };
      });
      if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: 400 });
      return NextResponse.json(outcome);
    }

    if (action === 'TOGGLE_POSITION_OWNER') {
      const tsCode = normalizeToTsCode(String(body?.tsCode ?? body?.symbol ?? ''));
      const positionSideRaw = String(body?.positionSide ?? '').toUpperCase();
      const targetSide =
        positionSideRaw === 'SHORT' ? 'SHORT' : positionSideRaw === 'LONG' ? 'LONG' : null;
      const nextOwner: 'AI' | 'MANUAL' =
        String(body?.owner ?? '').toUpperCase() === 'AI' ? 'AI' : 'MANUAL';
      if (!tsCode) return NextResponse.json({ error: '缺少标的代码' }, { status: 400 });
      const outcome = await withPaperAccountLock(async () => {
        let account = readPaperAccount();
        const idx = account.positions.findIndex(
          (p) =>
            p.tsCode === tsCode &&
            (!targetSide || (p.positionSide ?? 'LONG') === targetSide)
        );
        if (idx < 0) return { ok: false as const, error: `未持有 ${tsCode}` };
        const pos = account.positions[idx];
        account.positions[idx] = { ...pos, owner: nextOwner };
        account = appendDecisionLog(account, {
          tag: 'MACRO',
          title: `[托管切换] ${pos.name} → ${nextOwner === 'MANUAL' ? '人工接管（AI免干预）' : '交由AI自动托管'}`,
          detail:
            nextOwner === 'MANUAL'
              ? '已锁定为人工持仓，AI 自动巡检不再对该仓位执行止损、止盈或换仓。'
              : '已移交 AI 量化引擎自动管理移动止盈与风控。',
          tone: nextOwner === 'MANUAL' ? 'amber' : 'indigo',
        });
        writePaperAccount(account);
        const qMap = await fetchBatchLiveQuotes(account.positions.map((p) => p.tsCode));
        return { ok: true as const, summary: repricePaperAccount(account, qMap) };
      });
      if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: 400 });
      return NextResponse.json(outcome);
    }

    return NextResponse.json({ error: `未知操作指令: ${action}` }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '请求处理失败' },
      { status: 500 }
    );
  }
}

export const POST = withTenantRoute(handlePOST);
