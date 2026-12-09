import { withTenantRoute } from '@/lib/tenant-route';
import { NextRequest, NextResponse } from 'next/server';
import { computeStockValuation, type StockValuationResult } from '@/lib/stock-valuation';

interface CachedValuationEntry {
  expiresAt: number;
  data: StockValuationResult | null;
}

const CACHE_TTL_MS = 300_000;
const financialCache = new Map<string, CachedValuationEntry>();

/**
 * GET /api/market/financials?tsCode=600519.SH&price=1500
 * Lightweight cached gateway wrapping computeStockValuation for live cockpit financial checks.
 */
async function handleGET(req: NextRequest) {
  try {
    const searchParams = req.nextUrl.searchParams;
    const rawCode = (searchParams.get('tsCode') ?? '').trim().toUpperCase();
    const rawPrice = Number(searchParams.get('price') ?? '0');
    const fallbackPrice = Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : 0;

    if (!rawCode || !/^\d{6}\.(SH|SZ|BJ)$/i.test(rawCode)) {
      return NextResponse.json(
        { error: '请提供有效的 A 股证券代码（例如 600519.SH）' },
        { status: 400 }
      );
    }

    const now = Date.now();
    const cached = financialCache.get(rawCode);
    if (cached && cached.expiresAt > now) {
      return NextResponse.json({
        tsCode: rawCode,
        cached: true,
        valuation: cached.data,
      });
    }

    const valuation = await computeStockValuation(rawCode, fallbackPrice);
    financialCache.set(rawCode, {
      expiresAt: now + CACHE_TTL_MS,
      data: valuation,
    });

    if (financialCache.size > 240) {
      const oldestKey = financialCache.keys().next().value;
      if (oldestKey) financialCache.delete(oldestKey);
    }

    return NextResponse.json({
      tsCode: rawCode,
      cached: false,
      valuation,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '个股财报数据拉取失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
