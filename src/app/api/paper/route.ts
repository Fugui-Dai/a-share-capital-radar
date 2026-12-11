import { withTenantRoute } from '@/lib/tenant-route';
import { isCurrentTenantOwner } from '@/lib/tenant-context';
import { connection, NextRequest, NextResponse } from 'next/server';
import { isAShareAutoTradingSession, isAShareTradingSession } from '@/lib/ashare-time';
import { getAShareCalendarStatus } from '@/lib/trading-calendar';
import { fetchBatchLiveQuotes } from '@/lib/live-quotes';
import {
  matchPendingPaperOrders,
  readPaperAccount,
  repricePaperAccount,
  withPaperAccountLock,
  writePaperAccount,
} from '@/lib/paper-trading';

async function handleGET(req: NextRequest) {
  await connection();
  try {
    const allowTwap = req.nextUrl.searchParams.get('runTick') === '1';
    const initial = readPaperAccount();
    const heldCodes = Array.from(
      new Set([
        ...initial.positions.map((p) => p.tsCode),
        ...(initial.pendingOrders ?? []).map((o) => o.symbol),
      ])
    );
    const quotesMap = await fetchBatchLiveQuotes(heldCodes);

    // Re-read latest disk state under lock so concurrent autopilot fills are never overwritten
    const summary = await withPaperAccountLock(async () => {
      let latest = readPaperAccount();
      const missingCodes = Array.from(
        new Set([
          ...latest.positions.map((p) => p.tsCode),
          ...(latest.pendingOrders ?? []).map((o) => o.symbol),
        ])
      ).filter((c) => !quotesMap.has(c));
      if (missingCodes.length > 0) {
        const extra = await fetchBatchLiveQuotes(missingCodes);
        for (const [k, v] of extra.entries()) quotesMap.set(k, v);
      }

      // 休市时报价是收盘陈旧价，挂单/条件单不得撮合（与 autopilot 路由的时段门控一致）。
      // 必须用 isAShareAutoTradingSession：未覆盖年份/节假日一律不许撮合，避免按陈旧收盘价成交。
      if (isAShareAutoTradingSession()) {
        const matched = matchPendingPaperOrders(latest, quotesMap, { allowTwap });
        latest = matched.account;
      }
      const repriced = repricePaperAccount(latest, quotesMap);
      writePaperAccount({
        ...latest,
        peakAssets: repriced.peakAssets,
        positions: repriced.positions,
        equityCurve: repriced.equityCurve,
        intradayEquityTrail: repriced.intradayEquityTrail,
      });
      return repriced;
    });

    return NextResponse.json({
      summary,
      inTradingSession: isAShareTradingSession(),
      calendarPaused: !getAShareCalendarStatus().yearCovered,
      tenantMode: isCurrentTenantOwner() ? 'OWNER' : 'GUEST_SANDBOX',
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '读取模拟账户失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
