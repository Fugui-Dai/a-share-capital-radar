import { withTenantRoute } from '@/lib/tenant-route';
import { NextRequest, NextResponse } from 'next/server';
import { fetchEtfDailyBars, fetchEtfMinuteTrends } from '@/lib/eastmoney-etf';
import { EtfDailyBar } from '@/lib/types';

async function handleGET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get('symbol') || '';
  if (!/^(sh|sz)\d{6}$/.test(symbol)) {
    return NextResponse.json({ error: '无效的 ETF 代码参数' }, { status: 400 });
  }

  try {
    const [entries, minTrend] = await Promise.all([
      fetchEtfDailyBars(symbol, 21),
      fetchEtfMinuteTrends(symbol),
    ]);

    const dailyBars: EtfDailyBar[] = entries.map(
      ({ date, open, close, high, low, turnoverYi, changePct }) => ({
        date,
        open,
        close,
        high,
        low,
        turnoverYi,
        changePct,
      })
    );

    return NextResponse.json({
      symbol,
      dailyBars,
      minutePoints: minTrend.points,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '获取详情失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
