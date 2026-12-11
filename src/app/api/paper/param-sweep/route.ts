import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import { fetchEtfDailyBars } from '@/lib/eastmoney-etf';
import { fetchSymbolHistoryForChart } from '@/lib/global-market-feeds';
import { GLOBAL_MARKET_IDS, type AllMarketTabId, type GlobalMarketId } from '@/lib/global-markets';

export interface ParamSweepCell {
  maWindow: number;
  stopLossPct: number;
  sharpe: number;
  returnPct: number;
  maxDrawdownPct: number;
  trades: number;
  /** 仅 Python sidecar 返回（原生 TS 引擎不统计胜率） */
  winRatePct?: number;
}

export interface ParamSweepPayload {
  ok: boolean;
  engine: 'native-ts-vector' | 'python-vectorbt-sidecar' | 'builtin-numpy-sweep';
  market: AllMarketTabId;
  symbol: string;
  maWindows: number[];
  stopLosses: number[];
  cells: ParamSweepCell[];
  best: ParamSweepCell;
  plateauStabilityPct: number;
  barCount: number;
}

const DEFAULT_SYMBOL_BY_MARKET: Record<AllMarketTabId, string> = {
  A: '510300.SH',
  HK: '0700.HK',
  US: 'SPY',
  JP: '1306.T',
  KR: '005930.KS',
  TW: '2330.TW',
  FUT: 'GC=F',
  CRYPTO: 'BTC-USDT',
};

function isGlobalMarketId(v: string): v is GlobalMarketId {
  return (GLOBAL_MARKET_IDS as string[]).includes(v);
}

function runNativeSweep(
  market: AllMarketTabId,
  symbol: string,
  bars: { date: string; close: number }[],
  maWindows: number[],
  stopLosses: number[],
  feeBps: number
): ParamSweepPayload {
  const closes = bars.map((b) => b.close).filter((c) => Number.isFinite(c) && c > 0);
  const feeRate = Math.max(0, feeBps) / 10_000;
  const cells: ParamSweepCell[] = [];
  let positiveCount = 0;

  for (const maW of maWindows) {
    const maArr = new Array<number>(closes.length).fill(0);
    let winSum = 0;
    for (let i = 0; i < closes.length; i++) {
      winSum += closes[i];
      if (i >= maW) winSum -= closes[i - maW];
      maArr[i] = winSum / Math.min(i + 1, maW);
    }

    for (const slPct of stopLosses) {
      let equity = 1;
      let peakEq = 1;
      let maxDd = 0;
      let inPos = false;
      let entryPx = 0;
      let trades = 0;
      const dailyRets: number[] = [];

      const startIdx = Math.max(maW, 20);
      for (let i = startIdx; i < closes.length; i++) {
        const px = closes[i];
        const prevPx = closes[i - 1];
        let barRet = 0;
        if (inPos) {
          barRet = prevPx > 0 ? (px - prevPx) / prevPx : 0;
          equity *= 1 + barRet;
          if (px <= entryPx * (1 - slPct / 100) || px < maArr[i]) {
            equity *= 1 - feeRate;
            inPos = false;
            trades += 1;
          }
        } else if (px > maArr[i] && closes[i - 1] <= maArr[i - 1]) {
          equity *= 1 - feeRate;
          inPos = true;
          entryPx = px;
        }
        if (equity > peakEq) peakEq = equity;
        const dd = peakEq > 0 ? ((peakEq - equity) / peakEq) * 100 : 0;
        if (dd > maxDd) maxDd = dd;
        dailyRets.push(barRet);
      }

      const n = dailyRets.length;
      const meanRet = n > 0 ? dailyRets.reduce((s, r) => s + r, 0) / n : 0;
      const variance =
        n > 1
          ? dailyRets.reduce((s, r) => s + (r - meanRet) * (r - meanRet), 0) / (n - 1)
          : 0;
      const sd = Math.sqrt(Math.max(0, variance));
      const sharpe = sd > 1e-9 ? (meanRet / sd) * Math.sqrt(252) : 0;
      if (sharpe > 0.3) positiveCount += 1;

      cells.push({
        maWindow: maW,
        stopLossPct: slPct,
        sharpe: Number(sharpe.toFixed(2)),
        returnPct: Number(((equity - 1) * 100).toFixed(2)),
        maxDrawdownPct: Number(maxDd.toFixed(2)),
        trades,
      });
    }
  }

  const best = [...cells].sort((a, b) => b.sharpe - a.sharpe)[0] ?? {
    maWindow: maWindows[0],
    stopLossPct: stopLosses[0],
    sharpe: 0,
    returnPct: 0,
    maxDrawdownPct: 0,
    trades: 0,
  };
  const plateauStabilityPct =
    cells.length > 0 ? Number(((positiveCount / cells.length) * 100).toFixed(1)) : 0;

  return {
    ok: true,
    engine: 'native-ts-vector',
    market,
    symbol,
    maWindows,
    stopLosses,
    cells,
    best,
    plateauStabilityPct,
    barCount: closes.length,
  };
}

async function handlePOST(req: NextRequest) {
  await connection();
  try {
    const body = (await req.json().catch(() => ({}))) as {
      market?: string;
      symbol?: string;
    };
    const mRaw = String(body.market ?? 'A').toUpperCase();
    const market: AllMarketTabId =
      mRaw === 'A' || isGlobalMarketId(mRaw) ? (mRaw as AllMarketTabId) : 'A';
    const symbol = String(body.symbol ?? '').trim() || DEFAULT_SYMBOL_BY_MARKET[market];
    const maWindows = [5, 10, 15, 20, 30];
    const stopLosses = [3, 5, 7, 9, 12];
    const feeBps = market === 'A' ? 10 : 8;

    let bars: { date: string; open: number; high: number; low: number; close: number }[] = [];
    if (market === 'A') {
      const raw = await fetchEtfDailyBars(symbol, 220).catch(() => []);
      bars = raw.map((b) => ({
        date: b.date,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      }));
    } else {
      const raw = await fetchSymbolHistoryForChart(market, symbol).catch(() => []);
      bars = raw.map((b) => ({
        date: b.date,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      }));
    }

    if (bars.length < 35) {
      return NextResponse.json(
        { ok: false, error: `${symbol} 真实历史日K不足 35 根，无法执行参数高原扫描` },
        { status: 400 }
      );
    }

    // Optional Python research sidecar delegation when QUANT_ENGINE_URL is configured
    const sidecarUrl = process.env.QUANT_ENGINE_URL?.trim();
    if (sidecarUrl) {
      try {
        const res = await fetch(`${sidecarUrl.replace(/\/$/, '')}/research/param-sweep`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol,
            bars,
            ma_windows: maWindows,
            stop_losses: stopLosses,
            // 成本口径必须与 sidecar 对齐：佣金 + A 股卖出印花税 + 滑点（不重复计价）
            commission_bps: feeBps,
            stamp_duty_bps: market === 'A' ? 5 : 0,
            slippage_bps: 0,
          }),
          signal: AbortSignal.timeout(60_000),
        });
        if (res.ok) {
          const pyJson = await res.json();
          if (pyJson?.ok) {
            return NextResponse.json({
              ...pyJson,
              market,
              barCount: bars.length,
            });
          }
        }
      } catch {
        // Fall back seamlessly to native TS vector sweep
      }
    }

    const result = runNativeSweep(market, symbol, bars, maWindows, stopLosses, feeBps);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : '参数扫描异常' },
      { status: 500 }
    );
  }
}

export const POST = withTenantRoute(handlePOST);
