import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import { readRecentTradeAuditLogs } from '@/lib/trade-audit-log';

async function handleGET(req: NextRequest) {
  await connection();
  const limitRaw = Number(req.nextUrl.searchParams.get('limit') ?? 80);
  const limit = Number.isFinite(limitRaw) ? Math.max(10, Math.min(200, Math.round(limitRaw))) : 80;
  const logs = readRecentTradeAuditLogs(limit);
  return NextResponse.json({
    ok: true,
    count: logs.length,
    logs,
  });
}

export const GET = withTenantRoute(handleGET);
