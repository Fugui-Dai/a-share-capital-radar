import { connection, NextRequest, NextResponse } from 'next/server';
import { fetchEarningsCatalystDigest } from '@/lib/earnings-catalyst';

export async function GET(req: NextRequest) {
  await connection();
  const forceRefresh = req.nextUrl.searchParams.get('refresh') === '1';
  const payload = await fetchEarningsCatalystDigest(forceRefresh);
  return NextResponse.json(payload, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
