import { connection, NextResponse } from 'next/server';
import { getAShareCalendarStatus } from '@/lib/trading-calendar';

/**
 * 无状态存活探针：不读账本、不触网、不需要租户 Cookie，供 Docker HEALTHCHECK
 * 与外部监控使用。故意不返回任何密钥 / 路径 / 账户信息。
 */
export async function GET() {
  await connection();
  const calendar = getAShareCalendarStatus();
  return NextResponse.json(
    {
      ok: true,
      serverTime: new Date().toISOString(),
      uptimeSec: Math.round(process.uptime()),
      nodeVersion: process.version,
      tradingCalendar: {
        date: calendar.date,
        isTradingDay: calendar.isTradingDay,
        holidayName: calendar.holidayName,
        yearCovered: calendar.yearCovered,
      },
    },
    // 与其它 GET 保持同一口径：禁止任何中间层缓存（health 例外：不注入 tenant 头，供探针免 Cookie 调用）
    { headers: { 'Cache-Control': 'no-store, max-age=0' } }
  );
}
