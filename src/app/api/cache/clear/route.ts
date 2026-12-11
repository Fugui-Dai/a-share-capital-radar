import fs from 'fs';
import path from 'path';
import { connection, NextRequest, NextResponse } from 'next/server';
import {
  createDefaultGlobalPaperStore,
  withGlobalPaperLock,
  writeGlobalPaperStore,
} from '@/lib/global-paper-trading';
import {
  createDefaultPaperAccount,
  withPaperAccountLock,
  writePaperAccount,
} from '@/lib/paper-trading';
import { clearAllServerCaches } from '@/lib/server-cache-registry';
import { clearAllDiskCaches } from '@/lib/disk-cache';
import {
  resetAllPersistedData,
  sweepDocsTempFiles,
  type FullResetReport,
} from '@/lib/full-reset';
import { restartAutoLearningClock } from '@/lib/auto-learning-orchestrator';
import {
  getServerAutopilotStatus,
  startServerAutopilotDaemon,
  stopServerAutopilotDaemon,
} from '@/lib/server-autopilot';
import { rollbackEvolutionToBaseline, withEvolutionLock } from '@/lib/strategy-evolution';
import {
  GUEST_FORBIDDEN_MESSAGE,
  getTenantDataDir,
  isCurrentTenantOwner,
  runWithTenantFromRequest,
} from '@/lib/tenant-context';

export async function POST(req: NextRequest) {
  await connection();
  return runWithTenantFromRequest(req, async () => {
    try {
      const body = await req.json().catch(() => ({}));
      const resetAccounts = Boolean(body?.resetAccounts);
      // wipeAll：清空 data/ 下全部持久化数据（含访客沙箱、行情/季报缓存、特征快照、
      // 审计流水、学习日志、模型、赛马档案）与 docs/ 旧业绩报告；wipeDerived 为兼容别名。
      const requestedWipeAll = Boolean(body?.wipeAll) || Boolean(body?.wipeDerived);
      const isOwner = isCurrentTenantOwner();

      // 全服缓存与持久化数据清空影响所有人，仅主机可执行；访客只能重置自己的沙箱账户
      if (!isOwner && (!resetAccounts || requestedWipeAll)) {
        return NextResponse.json({ error: GUEST_FORBIDDEN_MESSAGE }, { status: 403 });
      }

      // 全盘初始化 (wipeAll) 是账户重置的超集：即使调用方只传 wipeAll 而不带
      // resetAccounts，也必须在清空后立刻重建干净的 ¥100万 / 0 持仓账户。
      // 否则账本文件缺失时读取端会回退到默认值（autoPilotEnabled=true），
      // 可能被自动巡检在数秒内重新开仓，违背「出厂态」。
      const doFullReset = requestedWipeAll && isOwner;
      const doAccountReset = resetAccounts || doFullReset;

      const report = isOwner
        ? { ...clearAllServerCaches(), diskCaches: clearAllDiskCaches() }
        : {};
      let accountsReset = false;
      const holder: { report: FullResetReport | null } = { report: null };

      // 服务端 24h 守护会在「删除 → 重建」的窗口边缘把旧账本/状态写回磁盘；
      // 全盘初始化前先暂停，完成后按原运行状态恢复，保证清空窗口内无后台回写。
      const daemonStatus = doFullReset ? getServerAutopilotStatus() : null;
      const daemonWasRunning = Boolean(daemonStatus?.running);
      if (doFullReset && daemonWasRunning) stopServerAutopilotDaemon();

      try {
        if (doAccountReset) {
          const dataDir = getTenantDataDir();
          // 重建后的账户默认暂停 AI 托管：避免初始化完成数秒内被自动巡检重新开仓，
          // 让用户先确认账户确实回到「¥100万 / 0 持仓」的干净状态。
          const paused = { autoPilotEnabled: false };

          // 关键顺序：删除与重写必须在两把账本锁内部同步完成，
          // 否则守护进程可能在「删完 / 还没写」的窗口里把旧账本重新落盘。
          await withPaperAccountLock(() =>
            withGlobalPaperLock(async () => {
              if (doFullReset) holder.report = resetAllPersistedData();

              const fresh = createDefaultPaperAccount(1_000_000, paused);
              writePaperAccount(fresh);
              fs.writeFileSync(
                path.join(dataDir, 'paper-account.bak.json'),
                JSON.stringify(fresh, null, 2),
                'utf-8'
              );

              const freshGlobal = createDefaultGlobalPaperStore(1_000_000, paused);
              writeGlobalPaperStore(freshGlobal);
              fs.writeFileSync(
                path.join(dataDir, 'global-paper-accounts.bak.json'),
                JSON.stringify(freshGlobal, null, 2),
                'utf-8'
              );
            })
          );

          // 策略基因回到基准（会重新生成 strategy-playbook / evolution / docs 因子字典）
          await withEvolutionLock(() => {
            rollbackEvolutionToBaseline('ALL');
          });

          // 状态文件被清空时调度器会立即补跑一轮学习，把刚删掉的学习日志/模型写回来；
          // 这里重置计时起点，让「出厂态」维持完整的一个学习周期。
          if (doFullReset) {
            restartAutoLearningClock();
            if (holder.report) holder.report.removedDocs.push(...sweepDocsTempFiles());
          }

          accountsReset = true;
        }
      } finally {
        // 按原运行状态恢复守护巡检（含重置中途抛错的情况，避免守护静默停摆）：
        // 新账户托管已暂停，恢复守护不会触发自动开仓。
        if (doFullReset && daemonWasRunning) {
          startServerAutopilotDaemon(daemonStatus?.intervalSec ?? 45);
        }
      }

      return NextResponse.json({
        ok: true,
        accountsReset,
        autoPilotPaused: accountsReset,
        fullReset: holder.report,
        tenantMode: isOwner ? 'OWNER' : 'GUEST_SANDBOX',
        ...report,
      });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : '全盘初始化失败' },
        { status: 500 }
      );
    }
  });
}
