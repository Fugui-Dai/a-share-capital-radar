import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import {
  ALL_AUTOPILOT_MARKET_IDS,
  applyAutopilotToAShareAccount,
  applyAutopilotToGlobalStore,
} from '@/lib/autopilot-batch';
import {
  appendDecisionLog,
  readPaperAccount,
  withPaperAccountLock,
  writePaperAccount,
} from '@/lib/paper-trading';
import {
  readGlobalPaperStore,
  withGlobalPaperLock,
  writeGlobalPaperStore,
} from '@/lib/global-paper-trading';

/**
 * 一键切换 8 个市场（A 股 + 7 个全球市场）的 AI 托管状态。
 * 锁顺序与 /api/cache/clear 保持一致：A 股锁（外）→ 全球锁（内），避免与其它写入路径死锁。
 */
async function handlePOST(req: NextRequest) {
  await connection();
  try {
    const body = await req.json().catch(() => ({}));
    const enabled = Boolean(body?.enabled ?? body?.autoPilotEnabled);

    await withPaperAccountLock(() =>
      withGlobalPaperLock(async () => {
        const account = appendDecisionLog(
          applyAutopilotToAShareAccount(readPaperAccount(), enabled),
          {
            tag: 'MACRO',
            title: '全市场 AI 托管批量切换',
            detail: enabled
              ? '已对 A 股与 7 个全球市场统一开启 AI 自动托管（各市场仍按自身交易时段与风控门控决定是否开仓）'
              : '已对 A 股与 7 个全球市场统一暂停 AI 自动托管（资金与持仓原封保留）',
            tone: 'indigo',
          }
        );
        writePaperAccount(account);
        writeGlobalPaperStore(applyAutopilotToGlobalStore(readGlobalPaperStore(), enabled));
      })
    );

    return NextResponse.json({
      ok: true,
      enabled,
      markets: ALL_AUTOPILOT_MARKET_IDS,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '全市场 AI 托管切换失败' },
      { status: 500 }
    );
  }
}

export const POST = withTenantRoute(handlePOST);
