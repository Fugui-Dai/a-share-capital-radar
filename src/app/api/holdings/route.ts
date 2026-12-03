import { connection, NextRequest, NextResponse } from 'next/server';
import { listCachedQuarters, readHoldingsCache } from '@/lib/storage';

export async function GET(req: NextRequest) {
  await connection();
  const period = req.nextUrl.searchParams.get('period') || undefined;
  const summary = readHoldingsCache(period);
  const cachedQuarters = listCachedQuarters();
  return NextResponse.json({
    ...summary,
    cachedQuarters,
  });
}
