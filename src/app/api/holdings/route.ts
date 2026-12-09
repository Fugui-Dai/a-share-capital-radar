import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import { listCachedQuarters, readHoldingsCache } from '@/lib/storage';

async function handleGET(req: NextRequest) {
  await connection();
  const period = req.nextUrl.searchParams.get('period') || undefined;
  const summary = readHoldingsCache(period);
  const cachedQuarters = listCachedQuarters();
  return NextResponse.json({
    ...summary,
    cachedQuarters,
  });
}

export const GET = withTenantRoute(handleGET);
