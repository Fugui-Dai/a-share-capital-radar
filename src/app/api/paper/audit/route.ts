import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import { readRecentTradeAuditLogs, verifyTradeAuditChain } from '@/lib/trade-audit-log';

async function handleGET(req: NextRequest) {
  await connection();
  const limitRaw = Number(req.nextUrl.searchParams.get('limit') ?? 80);
  const limit = Number.isFinite(limitRaw) ? Math.max(10, Math.min(200, Math.round(limitRaw))) : 80;
  const logs = readRecentTradeAuditLogs(limit);
  // 显式要求时才做全量链校验（按月分片全量扫描，成本随历史线性增长）
  const wantsVerify = req.nextUrl.searchParams.get('verify') === '1';
  return NextResponse.json({
    ok: true,
    count: logs.length,
    logs,
    ...(wantsVerify ? { integrity: verifyTradeAuditChain() } : {}),
  });
}

export const GET = withTenantRoute(handleGET);
