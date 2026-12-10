import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import { normalizeToTsCode, tsCodeToSecid } from '@/lib/live-quotes';

export interface OrderbookLevel {
  label: string;
  price: number;
  size: number;
  depthPct: number;
}

export interface TapeTradeItem {
  id: string;
  time: string;
  price: number;
  size: number;
  side: 'BUY' | 'SELL' | 'NEUTRAL';
  isWhale: boolean;
}

export interface OrderbookQuoteSnapshot {
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  limitUpPrice: number | null;
  limitDownPrice: number | null;
  turnoverRatePct: number | null;
  volumeRatio: number | null;
  committeeRatioPct: number | null;
  totalMvYi: number | null;
  floatMvYi: number | null;
  limitStatus: 'LIMIT_UP' | 'LIMIT_DOWN' | 'ONE_WORD_UP' | 'ONE_WORD_DOWN' | 'NORMAL';
}

export interface OrderbookPayload {
  ok: boolean;
  mode: 'LIVE_BOOK' | 'TECH_LADDER';
  symbol: string;
  lastPrice: number;
  spreadBps: number | null;
  bidRatioPct: number;
  asks: OrderbookLevel[]; // sorted highest -> lowest (Ask5..Ask1)
  bids: OrderbookLevel[]; // sorted highest -> lowest (Bid1..Bid5)
  trades: TapeTradeItem[]; // latest real tick trades (newest first)
  quoteSnapshot?: OrderbookQuoteSnapshot | null;
  updatedAt: string;
}

function buildTechnicalLadder(
  symbol: string,
  price: number,
  atrPct: number,
  trades: TapeTradeItem[] = []
): OrderbookPayload {
  const stepUnit = Math.max(0.004, Math.min(0.035, (atrPct || 2.0) / 100));
  const askSpecs = [
    { label: '强阻+2.0A', mult: 2.0, weight: 95 },
    { label: '止盈+1.4A', mult: 1.4, weight: 82 },
    { label: '高抛+0.9A', mult: 0.9, weight: 68 },
    { label: 'T卖+0.5A', mult: 0.5, weight: 52 },
    { label: '卖压+0.2A', mult: 0.2, weight: 36 },
  ];
  const bidSpecs = [
    { label: '买托-0.2A', mult: -0.2, weight: 38 },
    { label: 'T买-0.5A', mult: -0.5, weight: 55 },
    { label: '低吸-0.9A', mult: -0.9, weight: 72 },
    { label: '支撑-1.4A', mult: -1.4, weight: 86 },
    { label: '止损-2.0A', mult: -2.0, weight: 98 },
  ];

  const decimals = price < 0.01 ? 6 : price < 1 ? 4 : price < 20 ? 3 : 2;
  const fmt = (v: number) => Number(Math.max(0, v).toFixed(decimals));

  return {
    ok: true,
    mode: 'TECH_LADDER',
    symbol,
    lastPrice: price,
    spreadBps: null,
    bidRatioPct: 50,
    asks: askSpecs.map((s) => ({
      label: s.label,
      price: fmt(price * (1 + s.mult * stepUnit)),
      size: 0,
      depthPct: s.weight,
    })),
    bids: bidSpecs.map((s) => ({
      label: s.label,
      price: fmt(price * (1 + s.mult * stepUnit)),
      size: 0,
      depthPct: s.weight,
    })),
    trades,
    updatedAt: new Date().toISOString(),
  };
}

async function fetchAShareRecentTicks(secid: string): Promise<TapeTradeItem[]> {
  try {
    const url = `https://push2.eastmoney.com/api/qt/stock/details/get?secid=${encodeURIComponent(secid)}&fields1=f1,f2,f3,f4&fields2=f51,f52,f53,f54,f55&pos=-24`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: { details?: string[] } };
    const rows = json?.data?.details ?? [];
    if (!Array.isArray(rows) || rows.length === 0) return [];
    const parsed = rows
      .map((row, idx) => {
        // format: "14:56:03,15.23,120,2,2" -> time, price, lots, count, bsFlag(2=BUY,1=SELL,4=NEUTRAL)
        const parts = String(row).split(',');
        const time = parts[0] ?? '';
        const price = Number(parts[1]) || 0;
        const size = Number(parts[2]) || 0;
        const bsCode = parts[4] ?? '';
        const side: TapeTradeItem['side'] =
          bsCode === '2' ? 'BUY' : bsCode === '1' ? 'SELL' : 'NEUTRAL';
        const notional = price * size * 100;
        return {
          id: `em-${time}-${idx}`,
          time: time.slice(0, 8),
          price,
          size,
          side,
          isWhale: notional >= 500_000 || size >= 500,
        };
      })
      .filter((t) => t.price > 0 && t.size > 0)
      .reverse()
      .slice(0, 18);
    return parsed;
  } catch {
    return [];
  }
}

async function fetchOkxRecentTicks(instId: string): Promise<TapeTradeItem[]> {
  try {
    const url = `https://www.okx.com/api/v5/market/trades?instId=${encodeURIComponent(instId)}&limit=18`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: { tradeId?: string; px?: string; sz?: string; side?: string; ts?: string }[];
    };
    const rows = json?.data ?? [];
    if (!Array.isArray(rows) || rows.length === 0) return [];
    const sizes = rows.map((r) => Number(r.sz) || 0).filter((s) => s > 0);
    const avgSz = sizes.length > 0 ? sizes.reduce((a, b) => a + b, 0) / sizes.length : 0;
    return rows
      .map((r, idx) => {
        const price = Number(r.px) || 0;
        const size = Number(r.sz) || 0;
        const ms = Number(r.ts) || 0;
        const dt = ms > 0 ? new Date(ms + 8 * 3600_000) : null;
        const time = dt
          ? `${String(dt.getUTCHours()).padStart(2, '0')}:${String(dt.getUTCMinutes()).padStart(2, '0')}:${String(dt.getUTCSeconds()).padStart(2, '0')}`
          : '--:--:--';
        return {
          id: r.tradeId ?? `okx-${idx}`,
          time,
          price,
          size,
          side: r.side === 'buy' ? ('BUY' as const) : ('SELL' as const),
          isWhale: avgSz > 0 && size >= avgSz * 2.8,
        };
      })
      .filter((t) => t.price > 0 && t.size > 0);
  } catch {
    return [];
  }
}

async function fetchTencentAShareOrderbook(
  tsCode: string,
  fallbackPrice: number,
  ticks: OrderbookPayload['trades']
): Promise<OrderbookPayload | null> {
  const m = /^(\d{6})\.(SH|SZ|BJ)$/i.exec(tsCode);
  if (!m) return null;
  const txCode = `${m[2].toLowerCase()}${m[1]}`;
  try {
    const res = await fetch(`https://qt.gtimg.cn/q=${encodeURIComponent(txCode)}`, {
      cache: 'no-store',
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const text = new TextDecoder('gbk').decode(await res.arrayBuffer());
    const match = text.match(/="([^"]*)"/);
    if (!match || !match[1]) return null;
    const p = match[1].split('~');
    if (p.length < 49) return null;

    const pos = (i: number) => {
      const v = Number(p[i]);
      return Number.isFinite(v) && v > 0 ? v : 0;
    };
    const optPos = (i: number): number | null => {
      const v = Number(p[i]);
      return Number.isFinite(v) && v > 0 ? v : null;
    };
    const optNum = (i: number): number | null => {
      const v = Number(p[i]);
      return Number.isFinite(v) ? v : null;
    };

    const lastPrice = pos(3) || fallbackPrice;
    const prevClosePx = optPos(4);
    const openPx = optPos(5);
    const highPx = optPos(33);
    const lowPx = optPos(34);
    const limitUpPrice = optPos(47);
    const limitDownPrice = optPos(48);
    const turnoverRatePct = optNum(38);
    const volumeRatio = optPos(49);
    const floatMvYi = optPos(44) !== null ? Number(optPos(44)!.toFixed(1)) : null;
    const totalMvYi = optPos(45) !== null ? Number(optPos(45)!.toFixed(1)) : null;

    const rawAsks = [
      { label: '卖5', price: pos(27), size: pos(28) },
      { label: '卖4', price: pos(25), size: pos(26) },
      { label: '卖3', price: pos(23), size: pos(24) },
      { label: '卖2', price: pos(21), size: pos(22) },
      { label: '卖1', price: pos(19), size: pos(20) },
    ].filter((x) => x.price > 0);
    const rawBids = [
      { label: '买1', price: pos(9), size: pos(10) },
      { label: '买2', price: pos(11), size: pos(12) },
      { label: '买3', price: pos(13), size: pos(14) },
      { label: '买4', price: pos(15), size: pos(16) },
      { label: '买5', price: pos(17), size: pos(18) },
    ].filter((x) => x.price > 0);

    if (rawAsks.length === 0 && rawBids.length === 0) return null;

    const totalAsk = rawAsks.reduce((s, x) => s + x.size, 0);
    const totalBid = rawBids.reduce((s, x) => s + x.size, 0);
    const committeeRatioPct =
      totalAsk + totalBid > 0
        ? Number((((totalBid - totalAsk) / (totalBid + totalAsk)) * 100).toFixed(2))
        : null;

    let limitStatus: OrderbookQuoteSnapshot['limitStatus'] = 'NORMAL';
    if (limitUpPrice && lastPrice >= limitUpPrice - 0.001) {
      limitStatus =
        highPx && lowPx && Math.abs(highPx - lowPx) < 0.002 ? 'ONE_WORD_UP' : 'LIMIT_UP';
    } else if (limitDownPrice && lastPrice <= limitDownPrice + 0.001) {
      limitStatus =
        highPx && lowPx && Math.abs(highPx - lowPx) < 0.002 ? 'ONE_WORD_DOWN' : 'LIMIT_DOWN';
    }

    const maxVol = Math.max(1, ...rawAsks.map((x) => x.size), ...rawBids.map((x) => x.size));
    const bidRatioPct =
      totalAsk + totalBid > 0 ? Math.round((totalBid / (totalAsk + totalBid)) * 100) : 50;
    const bestAsk = rawAsks[rawAsks.length - 1]?.price ?? 0;
    const bestBid = rawBids[0]?.price ?? 0;
    const spreadBps =
      bestAsk > 0 && bestBid > 0
        ? Number((((bestAsk - bestBid) / bestBid) * 10_000).toFixed(1))
        : null;

    return {
      ok: true,
      mode: 'LIVE_BOOK',
      symbol: tsCode,
      lastPrice,
      spreadBps,
      bidRatioPct,
      asks: rawAsks.map((x) => ({
        ...x,
        depthPct: Math.max(8, Math.round((x.size / maxVol) * 100)),
      })),
      bids: rawBids.map((x) => ({
        ...x,
        depthPct: Math.max(8, Math.round((x.size / maxVol) * 100)),
      })),
      trades: ticks,
      quoteSnapshot: {
        open: openPx,
        high: highPx,
        low: lowPx,
        prevClose: prevClosePx,
        limitUpPrice,
        limitDownPrice,
        turnoverRatePct,
        volumeRatio,
        committeeRatioPct,
        totalMvYi,
        floatMvYi,
        limitStatus,
      },
      updatedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function handleGET(req: NextRequest) {
  await connection();
  const market = (req.nextUrl.searchParams.get('market') ?? 'A').toUpperCase();
  const symbolRaw = (req.nextUrl.searchParams.get('symbol') ?? '').trim();
  const fallbackPrice = Number(req.nextUrl.searchParams.get('price') ?? 0);
  const atrPct = Number(req.nextUrl.searchParams.get('atrPct') ?? 2.0);

  if (!symbolRaw) {
    return NextResponse.json({ ok: false, error: 'Missing symbol' }, { status: 400 });
  }

  try {
    if (market === 'A') {
      const tsCode = normalizeToTsCode(symbolRaw) ?? symbolRaw;
      const secid = tsCodeToSecid(tsCode);
      if (secid) {
        const url = `https://push2.eastmoney.com/api/qt/stock/get?secid=${encodeURIComponent(secid)}&fltt=2&invt=2&fields=f43,f44,f45,f46,f50,f51,f52,f57,f58,f60,f116,f117,f168,f170,f191,f31,f32,f33,f34,f35,f36,f37,f38,f39,f40,f11,f12,f13,f14,f15,f16,f17,f18,f19,f20`;
        const [bookRes, ticks] = await Promise.all([
          fetch(url, {
            cache: 'no-store',
            headers: { 'User-Agent': 'Mozilla/5.0' },
            signal: AbortSignal.timeout(4500),
          }).catch(() => null),
          fetchAShareRecentTicks(secid),
        ]);
        if (bookRes && bookRes.ok) {
          const json = (await bookRes.json().catch(() => null)) as {
            data?: Record<string, unknown>;
          } | null;
          const d = json?.data;
          if (d) {
            const num = (k: string) => {
              const v = Number(d[k]);
              return Number.isFinite(v) && v > 0 ? v : 0;
            };
            const optNum = (k: string): number | null => {
              if (d[k] === '-' || d[k] === null || d[k] === undefined) return null;
              const v = Number(d[k]);
              return Number.isFinite(v) && v > 0 ? v : null;
            };
            const signedNum = (k: string): number | null => {
              if (d[k] === '-' || d[k] === null || d[k] === undefined) return null;
              const v = Number(d[k]);
              return Number.isFinite(v) ? v : null;
            };
            const lastPrice = num('f43') || fallbackPrice;
            const openPx = optNum('f46');
            const highPx = optNum('f44');
            const lowPx = optNum('f45');
            const prevClosePx = optNum('f60');
            const limitUpPrice = optNum('f51');
            const limitDownPrice = optNum('f52');
            const turnoverRatePct = signedNum('f168');
            const volumeRatio = optNum('f50');
            const totalMvRaw = optNum('f116');
            const floatMvRaw = optNum('f117');
            const rawAsks = [
              { label: '卖5', price: num('f31'), size: num('f32') },
              { label: '卖4', price: num('f33'), size: num('f34') },
              { label: '卖3', price: num('f35'), size: num('f36') },
              { label: '卖2', price: num('f37'), size: num('f38') },
              { label: '卖1', price: num('f39'), size: num('f40') },
            ].filter((x) => x.price > 0);
            const rawBids = [
              { label: '买1', price: num('f19'), size: num('f20') },
              { label: '买2', price: num('f17'), size: num('f18') },
              { label: '买3', price: num('f15'), size: num('f16') },
              { label: '买4', price: num('f13'), size: num('f14') },
              { label: '买5', price: num('f11'), size: num('f12') },
            ].filter((x) => x.price > 0);

            const totalAsk = rawAsks.reduce((s, x) => s + x.size, 0);
            const totalBid = rawBids.reduce((s, x) => s + x.size, 0);
            const computedCommittee =
              totalAsk + totalBid > 0
                ? Number((((totalBid - totalAsk) / (totalBid + totalAsk)) * 100).toFixed(2))
                : null;
            const committeeRatioPct = signedNum('f191') ?? computedCommittee;

            let limitStatus: OrderbookQuoteSnapshot['limitStatus'] = 'NORMAL';
            if (limitUpPrice && lastPrice >= limitUpPrice - 0.001) {
              limitStatus =
                highPx && lowPx && Math.abs(highPx - lowPx) < 0.002 ? 'ONE_WORD_UP' : 'LIMIT_UP';
            } else if (limitDownPrice && lastPrice <= limitDownPrice + 0.001) {
              limitStatus =
                highPx && lowPx && Math.abs(highPx - lowPx) < 0.002 ? 'ONE_WORD_DOWN' : 'LIMIT_DOWN';
            }

            const quoteSnapshot: OrderbookQuoteSnapshot = {
              open: openPx,
              high: highPx,
              low: lowPx,
              prevClose: prevClosePx,
              limitUpPrice,
              limitDownPrice,
              turnoverRatePct,
              volumeRatio,
              committeeRatioPct,
              totalMvYi: totalMvRaw ? Number((totalMvRaw / 1e8).toFixed(1)) : null,
              floatMvYi: floatMvRaw ? Number((floatMvRaw / 1e8).toFixed(1)) : null,
              limitStatus,
            };

            if (rawAsks.length > 0 || rawBids.length > 0) {
              const maxVol = Math.max(
                1,
                ...rawAsks.map((x) => x.size),
                ...rawBids.map((x) => x.size)
              );
              const bidRatioPct =
                totalAsk + totalBid > 0
                  ? Math.round((totalBid / (totalAsk + totalBid)) * 100)
                  : 50;
              const bestAsk = rawAsks[rawAsks.length - 1]?.price ?? 0;
              const bestBid = rawBids[0]?.price ?? 0;
              const spreadBps =
                bestAsk > 0 && bestBid > 0
                  ? Number((((bestAsk - bestBid) / bestBid) * 10_000).toFixed(1))
                  : null;

              const payload: OrderbookPayload = {
                ok: true,
                mode: 'LIVE_BOOK',
                symbol: tsCode,
                lastPrice,
                spreadBps,
                bidRatioPct,
                asks: rawAsks.map((x) => ({
                  ...x,
                  depthPct: Math.max(8, Math.round((x.size / maxVol) * 100)),
                })),
                bids: rawBids.map((x) => ({
                  ...x,
                  depthPct: Math.max(8, Math.round((x.size / maxVol) * 100)),
                })),
                trades: ticks,
                quoteSnapshot,
                updatedAt: new Date().toISOString(),
              };
              return NextResponse.json(payload);
            }
          }
        }
        const txPayload = await fetchTencentAShareOrderbook(tsCode, fallbackPrice, ticks);
        if (txPayload) {
          return NextResponse.json(txPayload);
        }
        if (fallbackPrice > 0) {
          return NextResponse.json(buildTechnicalLadder(tsCode, fallbackPrice, atrPct, ticks));
        }
      }
    }

    if (market === 'CRYPTO') {
      const clean = symbolRaw.toUpperCase().replace(/-SWAP$/, '');
      const instId = clean.includes('-USDT') ? `${clean}-SWAP` : `${clean}-USDT-SWAP`;
      const url = `https://www.okx.com/api/v5/market/books?instId=${encodeURIComponent(instId)}&sz=6`;
      const [bookRes, ticks] = await Promise.all([
        fetch(url, {
          cache: 'no-store',
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(4500),
        }).catch(() => null),
        fetchOkxRecentTicks(instId),
      ]);
      if (bookRes && bookRes.ok) {
        const json = (await bookRes.json().catch(() => null)) as {
          data?: { asks?: string[][]; bids?: string[][] }[];
        } | null;
        const book = json?.data?.[0];
        if (book && ((book.asks?.length ?? 0) > 0 || (book.bids?.length ?? 0) > 0)) {
          const parsedAsks = (book.asks ?? [])
            .slice(0, 5)
            .map((r, idx) => ({
              label: `卖${idx + 1}`,
              price: Number(r[0]) || 0,
              size: Number(r[1]) || 0,
            }))
            .filter((x) => x.price > 0)
            .reverse();
          const parsedBids = (book.bids ?? [])
            .slice(0, 5)
            .map((r, idx) => ({
              label: `买${idx + 1}`,
              price: Number(r[0]) || 0,
              size: Number(r[1]) || 0,
            }))
            .filter((x) => x.price > 0);
          const maxVol = Math.max(
            1,
            ...parsedAsks.map((x) => x.size),
            ...parsedBids.map((x) => x.size)
          );
          const totalAsk = parsedAsks.reduce((s, x) => s + x.size, 0);
          const totalBid = parsedBids.reduce((s, x) => s + x.size, 0);
          const bidRatioPct =
            totalAsk + totalBid > 0
              ? Math.round((totalBid / (totalAsk + totalBid)) * 100)
              : 50;
          const bestAsk = parsedAsks[parsedAsks.length - 1]?.price ?? 0;
          const bestBid = parsedBids[0]?.price ?? 0;
          const spreadBps =
            bestAsk > 0 && bestBid > 0
              ? Number((((bestAsk - bestBid) / bestBid) * 10_000).toFixed(1))
              : null;

          const payload: OrderbookPayload = {
            ok: true,
            mode: 'LIVE_BOOK',
            symbol: symbolRaw.toUpperCase(),
            lastPrice: fallbackPrice || bestBid || bestAsk,
            spreadBps,
            bidRatioPct,
            asks: parsedAsks.map((x) => ({
              ...x,
              depthPct: Math.max(8, Math.round((x.size / maxVol) * 100)),
            })),
            bids: parsedBids.map((x) => ({
              ...x,
              depthPct: Math.max(8, Math.round((x.size / maxVol) * 100)),
            })),
            trades: ticks,
            updatedAt: new Date().toISOString(),
          };
          return NextResponse.json(payload);
        }
      }
      // OKX 不可达时自动降级 Gate.io 永续合约实时盘口与逐笔
      const gateContract = clean.includes('-USDT')
        ? clean.replace('-USDT', '_USDT')
        : `${clean}_USDT`;
      const [gateBookRes, gateTradesRes] = await Promise.all([
        fetch(
          `https://api.gateio.ws/api/v4/futures/usdt/order_book?contract=${encodeURIComponent(gateContract)}&limit=6`,
          {
            cache: 'no-store',
            headers: { 'User-Agent': 'Mozilla/5.0' },
            signal: AbortSignal.timeout(4500),
          }
        ).catch(() => null),
        fetch(
          `https://api.gateio.ws/api/v4/futures/usdt/trades?contract=${encodeURIComponent(gateContract)}&limit=12`,
          {
            cache: 'no-store',
            headers: { 'User-Agent': 'Mozilla/5.0' },
            signal: AbortSignal.timeout(4500),
          }
        ).catch(() => null),
      ]);
      const gateTicks: OrderbookPayload['trades'] = [...ticks];
      if (gateTicks.length === 0 && gateTradesRes && gateTradesRes.ok) {
        const tRows = (await gateTradesRes.json().catch(() => null)) as
          | { create_time?: number; price?: string; size?: number }[]
          | null;
        for (const [idx, tr] of (Array.isArray(tRows) ? tRows.slice(0, 12) : []).entries()) {
          const px = Number(tr.price) || 0;
          const sz = Number(tr.size) || 0;
          if (px <= 0 || sz === 0) continue;
          const dt = new Date((tr.create_time ?? Date.now() / 1000) * 1000);
          const hh = String((dt.getUTCHours() + 8) % 24).padStart(2, '0');
          const mm = String(dt.getUTCMinutes()).padStart(2, '0');
          const ss = String(dt.getUTCSeconds()).padStart(2, '0');
          const absSz = Math.abs(sz);
          gateTicks.push({
            id: `gate-${tr.create_time ?? 0}-${idx}`,
            time: `${hh}:${mm}:${ss}`,
            price: px,
            size: absSz,
            side: sz > 0 ? 'BUY' : 'SELL',
            isWhale: px * absSz >= 50_000,
          });
        }
      }
      if (gateBookRes && gateBookRes.ok) {
        const gBook = (await gateBookRes.json().catch(() => null)) as {
          asks?: { p?: string; s?: number }[];
          bids?: { p?: string; s?: number }[];
        } | null;
        if (gBook && ((gBook.asks?.length ?? 0) > 0 || (gBook.bids?.length ?? 0) > 0)) {
          const parsedAsks = (gBook.asks ?? [])
            .slice(0, 5)
            .map((r, idx) => ({
              label: `卖${idx + 1}`,
              price: Number(r.p) || 0,
              size: Math.abs(Number(r.s) || 0),
            }))
            .filter((x) => x.price > 0)
            .reverse();
          const parsedBids = (gBook.bids ?? [])
            .slice(0, 5)
            .map((r, idx) => ({
              label: `买${idx + 1}`,
              price: Number(r.p) || 0,
              size: Math.abs(Number(r.s) || 0),
            }))
            .filter((x) => x.price > 0);
          const maxVol = Math.max(
            1,
            ...parsedAsks.map((x) => x.size),
            ...parsedBids.map((x) => x.size)
          );
          const totalAsk = parsedAsks.reduce((s, x) => s + x.size, 0);
          const totalBid = parsedBids.reduce((s, x) => s + x.size, 0);
          const bidRatioPct =
            totalAsk + totalBid > 0
              ? Math.round((totalBid / (totalAsk + totalBid)) * 100)
              : 50;
          const bestAsk = parsedAsks[parsedAsks.length - 1]?.price ?? 0;
          const bestBid = parsedBids[0]?.price ?? 0;
          const spreadBps =
            bestAsk > 0 && bestBid > 0
              ? Number((((bestAsk - bestBid) / bestBid) * 10_000).toFixed(1))
              : null;
          const payload: OrderbookPayload = {
            ok: true,
            mode: 'LIVE_BOOK',
            symbol: symbolRaw.toUpperCase(),
            lastPrice: fallbackPrice || bestBid || bestAsk,
            spreadBps,
            bidRatioPct,
            asks: parsedAsks.map((x) => ({
              ...x,
              depthPct: Math.max(8, Math.round((x.size / maxVol) * 100)),
            })),
            bids: parsedBids.map((x) => ({
              ...x,
              depthPct: Math.max(8, Math.round((x.size / maxVol) * 100)),
            })),
            trades: gateTicks,
            updatedAt: new Date().toISOString(),
          };
          return NextResponse.json(payload);
        }
      }
      if (fallbackPrice > 0) {
        return NextResponse.json(buildTechnicalLadder(symbolRaw, fallbackPrice, atrPct, gateTicks));
      }
    }
  } catch {
    // Gracefully fall back to real-price technical ladder below
  }

  if (fallbackPrice > 0) {
    return NextResponse.json(buildTechnicalLadder(symbolRaw, fallbackPrice, atrPct));
  }

  return NextResponse.json({
    ok: false,
    mode: 'TECH_LADDER',
    symbol: symbolRaw,
    lastPrice: 0,
    spreadBps: null,
    bidRatioPct: 50,
    asks: [],
    bids: [],
    trades: [],
    updatedAt: new Date().toISOString(),
  });
}

export const GET = withTenantRoute(handleGET);
