import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import { fetchEarningsCatalystDigest } from '@/lib/earnings-catalyst';

async function handleGET(req: NextRequest) {
  await connection();
  const forceRefresh = req.nextUrl.searchParams.get('refresh') === '1';
  const payload = await fetchEarningsCatalystDigest(forceRefresh);
  return NextResponse.json(payload, {
    headers: { 'Cache-Control': 'no-store' },
  });
}

export const GET = withTenantRoute(handleGET);
