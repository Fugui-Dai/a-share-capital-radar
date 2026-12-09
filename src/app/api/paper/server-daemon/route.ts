import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import {
  getServerAutopilotStatus,
  runAuthoritativeServerTick,
  startServerAutopilotDaemon,
  stopServerAutopilotDaemon,
} from '@/lib/server-autopilot';

async function handleGET() {
  await connection();
  return NextResponse.json({
    ok: true,
    status: getServerAutopilotStatus(),
  });
}

async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === 'string' ? body.action.toUpperCase() : 'STATUS';

    if (action === 'START') {
      const intervalSec = typeof body?.intervalSec === 'number' ? body.intervalSec : 45;
      const status = startServerAutopilotDaemon(intervalSec);
      const tick = body?.runNow ? await runAuthoritativeServerTick() : null;
      return NextResponse.json({
        ok: true,
        status: getServerAutopilotStatus(),
        tick,
        message: `服务端独立守护已启动 (${status.intervalSec}s 心跳)`,
      });
    }

    if (action === 'STOP') {
      const status = stopServerAutopilotDaemon();
      return NextResponse.json({
        ok: true,
        status,
        message: '服务端独立守护已停止',
      });
    }

    if (action === 'TICK') {
      const tick = await runAuthoritativeServerTick();
      return NextResponse.json({
        ok: tick.ok,
        status: getServerAutopilotStatus(),
        tick,
      });
    }

    return NextResponse.json({
      ok: true,
      status: getServerAutopilotStatus(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '服务端守护控制失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
export const POST = withTenantRoute(handlePOST, { ownerOnly: true });
