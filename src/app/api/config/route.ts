import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import { readConfig, writeConfig } from '@/lib/storage';

function maskToken(token: string): string {
  if (!token) return '';
  if (token.length <= 8) return '****';
  return `${token.slice(0, 4)}****${token.slice(-4)}`;
}

async function handleGET() {
  await connection();
  const cfg = readConfig();
  return NextResponse.json({
    hasToken: Boolean(cfg.tushareToken),
    maskedToken: maskToken(cfg.tushareToken),
    volumeRatioThreshold: cfg.volumeRatioThreshold,
  });
}

async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json();
    const updates: { tushareToken?: string; volumeRatioThreshold?: number } = {};

    if (typeof body.tushareToken === 'string') {
      updates.tushareToken = body.tushareToken.trim();
    }
    if (
      typeof body.volumeRatioThreshold === 'number' &&
      body.volumeRatioThreshold >= 1.1 &&
      body.volumeRatioThreshold <= 10
    ) {
      updates.volumeRatioThreshold = Number(
        body.volumeRatioThreshold.toFixed(1)
      );
    }

    const next = writeConfig(updates);
    return NextResponse.json({
      hasToken: Boolean(next.tushareToken),
      maskedToken: maskToken(next.tushareToken),
      volumeRatioThreshold: next.volumeRatioThreshold,
    });
  } catch {
    return NextResponse.json({ error: '无效的请求体' }, { status: 400 });
  }
}

export const GET = withTenantRoute(handleGET);
export const POST = withTenantRoute(handlePOST, { ownerOnly: true });
