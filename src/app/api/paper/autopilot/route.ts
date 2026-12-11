import { withTenantRoute } from '@/lib/tenant-route';
import { NextRequest, NextResponse } from 'next/server';
import { isAShareAutoTradingSession, isAShareTradingSession } from '@/lib/ashare-time';
import { getAShareCalendarStatus, uncoveredCalendarReason } from '@/lib/trading-calendar';
import { fetchAShareQuantPool } from '@/lib/eastmoney-etf';
import { fetchBatchLiveQuotes } from '@/lib/live-quotes';
import {
  matchPendingPaperOrders,
  readPaperAccount,
  repricePaperAccount,
  withPaperAccountLock,
  writePaperAccount,
} from '@/lib/paper-trading';
import {
  runWallStreetQuantCycle,
  type QuantEtfCandidate,
  type QuantStockCandidate,
  type TraderTelemetryInput,
} from '@/lib/quant-trader';

async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: '无效的 JSON 请求体' }, { status: 400 });
    }
    const force = Boolean(body?.force);
    const account = readPaperAccount();
    // 交易日历 + 盘中时段是硬约束：force 只允许绕过 25s 冷却与 autoPilotEnabled，
    // **不得**绕过休市日 / 未覆盖年份 / 午休盘前盘后——否则「立即执行一次」会按陈旧价开仓。
    const calendar = getAShareCalendarStatus();
    const calendarPaused = !calendar.yearCovered;
    const calendarBlocked = calendarPaused || !calendar.isTradingDay;
    const sessionBlocked = !isAShareTradingSession();
    const skipReason = calendarBlocked
      ? calendarPaused
        ? uncoveredCalendarReason()
        : `今日休市（${calendar.holidayName ?? '非交易日'}），AI 不得开仓`
      : sessionBlocked
        ? '当前非 A 股连续交易时段（盘前 / 午休 / 盘后），AI 不得开仓'
        : null;

    if (calendarBlocked || sessionBlocked || (!force && !account.autoPilotEnabled)) {
      const targetCodes = Array.from(
        new Set([
          ...account.positions.map((p) => p.tsCode),
          ...(account.pendingOrders ?? []).map((o) => o.symbol),
        ])
      );
      const heldQuotes = await fetchBatchLiveQuotes(targetCodes);
      if (!calendarBlocked && isAShareAutoTradingSession()) {
        const omsOutcome = await withPaperAccountLock(async () => {
          const latest = readPaperAccount();
          const matched = matchPendingPaperOrders(latest, heldQuotes);
          const repriced = repricePaperAccount(matched.account, heldQuotes);
          if (matched.filledCount > 0) {
            writePaperAccount({
              ...matched.account,
              peakAssets: repriced.peakAssets,
              positions: repriced.positions,
              equityCurve: repriced.equityCurve,
              intradayEquityTrail: repriced.intradayEquityTrail,
            });
          }
          return { summary: repriced, filledCount: matched.filledCount };
        });
        return NextResponse.json({
          ok: true,
          skipped: true,
          executedCount: omsOutcome.filledCount,
          summary: omsOutcome.summary,
          calendarPaused,
          skipReason,
        });
      }
      const summary = repricePaperAccount(account, heldQuotes);
      return NextResponse.json({
        ok: true,
        skipped: true,
        executedCount: 0,
        summary,
        calendarPaused,
        skipReason,
      });
    }

    // Enforce anti-churn cooldown (25s) for 30s background auto ticks
    if (!force && account.lastAutopilotAt) {
      const elapsedMs = Date.now() - new Date(account.lastAutopilotAt).getTime();
      if (elapsedMs < 25_000) {
        const heldQuotes = await fetchBatchLiveQuotes(account.positions.map((p) => p.tsCode));
        const summary = repricePaperAccount(account, heldQuotes);
        return NextResponse.json({
          ok: true,
          skipped: true,
          executedCount: 0,
          summary,
          calendarPaused,
          skipReason,
        });
      }
    }

    const clientEtfs: QuantEtfCandidate[] = Array.isArray(body?.etfCandidates)
      ? body.etfCandidates
      : [];
    const clientStocks: QuantStockCandidate[] = Array.isArray(body?.stockCandidates)
      ? body.stockCandidates
      : [];

    // Expand A-share live universe with Eastmoney liquid ETFs + HS300 turnover leaders
    const poolSnap = await fetchAShareQuantPool().catch(() => ({ etfs: [], stocks: [] }));
    const etfSeen = new Set(clientEtfs.map((e) => e.tsCode));
    const etfCandidates: QuantEtfCandidate[] = [...clientEtfs];
    for (const pe of poolSnap.etfs) {
      if (etfSeen.has(pe.tsCode)) continue;
      etfSeen.add(pe.tsCode);
      etfCandidates.push({
        tsCode: pe.tsCode,
        code: pe.code,
        name: pe.name,
        indexName: '全市场高流动ETF',
        tier: '高流动行业',
        price: pe.price,
        changePct: pe.changePct,
        volumeRatio: pe.volumeRatio,
        signalLevel: pe.volumeRatio >= 1.5 && pe.changePct > 0 ? 'WATCH' : 'NORMAL',
      });
    }

    const stockSeen = new Set(clientStocks.map((s) => s.tsCode));
    const stockCandidates: QuantStockCandidate[] = [...clientStocks];
    for (const ps of poolSnap.stocks) {
      if (stockSeen.has(ps.tsCode)) continue;
      stockSeen.add(ps.tsCode);
      stockCandidates.push({
        tsCode: ps.tsCode,
        code: ps.code,
        name: ps.name,
        sector: ps.sector || '全市场核心',
        price: ps.price,
        changePct: ps.changePct,
        mainNetYi: ps.mainNetYi,
        superLargeYi: ps.superLargeYi,
        sourceTag: '全市场漏斗500强',
        volumeRatio: ps.volumeRatio,
        mainNetRatioPct: ps.mainNetRatioPct,
        circMvYi: ps.circMvYi,
        peTtm: ps.peTtm ?? null,
        pb: ps.pb ?? null,
        roePct: ps.roePct ?? null,
      });
    }

    // Re-fetch real-time server quotes for held positions + client picks + top 120 funnel finalists (tail already hydrated from poolSnap)
    const allCodes = [
      ...account.positions.map((p) => p.tsCode),
      ...clientEtfs.map((e) => e.tsCode),
      ...clientStocks.map((s) => s.tsCode),
      ...poolSnap.etfs.slice(0, 30).map((e) => e.tsCode),
      ...poolSnap.stocks.slice(0, 90).map((s) => s.tsCode),
    ];
    const quotesMap = await fetchBatchLiveQuotes(allCodes);

    // 客户端提交的价格不可信：服务端拿不到实时报价的客户端候选直接剔除，绝不回落到 body 内的 price。
    // 无实时报价时，仅允许使用服务端漏斗快照自带的价格。
    const clientCodes = new Set<string>([...clientEtfs, ...clientStocks].map((c) => c.tsCode));
    const serverPoolPx = new Map<string, { price: number; changePct: number }>();
    for (const pe of [...poolSnap.etfs, ...poolSnap.stocks]) {
      if (Number.isFinite(pe.price) && pe.price > 0) {
        serverPoolPx.set(pe.tsCode, { price: pe.price, changePct: pe.changePct });
      }
    }

    const hydratedEtfs = etfCandidates.flatMap((e) => {
      const live = quotesMap.get(e.tsCode);
      if (live && live.price > 0) {
        return [{ ...e, price: live.price, changePct: live.changePct, name: live.name || e.name }];
      }
      if (!clientCodes.has(e.tsCode)) return [e];
      const srv = serverPoolPx.get(e.tsCode);
      return srv ? [{ ...e, price: srv.price, changePct: srv.changePct }] : [];
    });

    const hydratedStocks = stockCandidates.flatMap((s) => {
      const live = quotesMap.get(s.tsCode);
      if (live && live.price > 0) {
        return [
          {
            ...s,
            price: live.price,
            changePct: live.changePct,
            name: live.name || s.name,
            mainNetYi: live.mainNetYi ?? s.mainNetYi,
            superLargeYi: live.superLargeYi ?? s.superLargeYi,
          },
        ];
      }
      if (!clientCodes.has(s.tsCode)) return [s];
      const srv = serverPoolPx.get(s.tsCode);
      return srv ? [{ ...s, price: srv.price, changePct: srv.changePct }] : [];
    });

    const telemetry: TraderTelemetryInput = {
      // 风险门控（数据新鲜度 / 噪声窗口 / 时段）不得被「立即执行一次」绕过，
      // force 仅用于路由层的冷却与托管开关。
      force: false,
      cautionLevel:
        body?.cautionLevel === 'evacuate' || body?.cautionLevel === 'caution'
          ? body.cautionLevel
          : 'safe',
      resonanceScore:
        typeof body?.resonanceScore === 'number' ? body.resonanceScore : 50,
      breadthAdvancePct:
        typeof body?.breadthAdvancePct === 'number' ? body.breadthAdvancePct : null,
      hs300ChangePct:
        typeof body?.hs300ChangePct === 'number' ? body.hs300ChangePct : null,
      cyclePhase: typeof body?.cyclePhase === 'string' ? body.cyclePhase : undefined,
      sealRatePct:
        typeof body?.sealRatePct === 'number' ? body.sealRatePct : null,
      limitDownCount:
        typeof body?.limitDownCount === 'number' ? body.limitDownCount : null,
      promotionRatePct:
        typeof body?.promotionRatePct === 'number' ? body.promotionRatePct : null,
      usdcnhChangePct:
        typeof body?.usdcnhChangePct === 'number' ? body.usdcnhChangePct : null,
      a50ChangePct:
        typeof body?.a50ChangePct === 'number' ? body.a50ChangePct : null,
      topInflowSectors: Array.isArray(body?.topInflowSectors)
        ? body.topInflowSectors
        : [],
      sectorStreaks: Array.isArray(body?.sectorStreaks)
        ? body.sectorStreaks
        : [],
      etfCandidates: hydratedEtfs,
      stockCandidates: hydratedStocks,
      newsItems: Array.isArray(body?.newsItems) ? body.newsItems : [],
      warRoomDirective:
        body?.warRoomDirective === 'EMPTY_CASH' ||
        body?.warRoomDirective === 'WAIT_AND_SEE' ||
        body?.warRoomDirective === 'DIP_BUY' ||
        body?.warRoomDirective === 'BOTTOM_FISH_BATCH' ||
        body?.warRoomDirective === 'RIDE_TREND' ||
        body?.warRoomDirective === 'TAKE_PROFIT_TRIM'
          ? body.warRoomDirective
          : undefined,
    };

    const result = await withPaperAccountLock(async () => {
      const latestAccount = readPaperAccount();
      if (calendarBlocked || sessionBlocked || (!force && !latestAccount.autoPilotEnabled)) {
        const heldQuotes = await fetchBatchLiveQuotes(latestAccount.positions.map((p) => p.tsCode));
        return { skipped: true as const, executedCount: 0, summary: repricePaperAccount(latestAccount, heldQuotes) };
      }
      if (!force && latestAccount.lastAutopilotAt) {
        const elapsedMs = Date.now() - new Date(latestAccount.lastAutopilotAt).getTime();
        if (elapsedMs < 25_000) {
          const heldQuotes = await fetchBatchLiveQuotes(latestAccount.positions.map((p) => p.tsCode));
          return { skipped: true as const, executedCount: 0, summary: repricePaperAccount(latestAccount, heldQuotes) };
        }
      }
      const missingHeld = latestAccount.positions
        .map((p) => p.tsCode)
        .filter((c) => !quotesMap.has(c));
      if (missingHeld.length > 0) {
        const extra = await fetchBatchLiveQuotes(missingHeld);
        for (const [k, v] of extra.entries()) quotesMap.set(k, v);
      }

      const cycleRes = await runWallStreetQuantCycle(
        latestAccount,
        quotesMap,
        telemetry
      );

      writePaperAccount({
        ...cycleRes.summary,
        positions: cycleRes.summary.positions,
        trades: cycleRes.summary.trades,
        decisionLogs: cycleRes.summary.decisionLogs,
        equityCurve: cycleRes.summary.equityCurve,
        intradayEquityTrail: cycleRes.summary.intradayEquityTrail,
      });

      return { skipped: false as const, ...cycleRes };
    });

    return NextResponse.json({
      ok: true,
      skipped: result.skipped,
      executedCount: result.executedCount,
      summary: result.summary,
      calendarPaused,
      skipReason,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'AI操盘引擎执行失败' },
      { status: 500 }
    );
  }
}

export const POST = withTenantRoute(handlePOST);
