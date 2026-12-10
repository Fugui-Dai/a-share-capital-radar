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
      const isOwner = isCurrentTenantOwner();

      // 全服缓存清理影响所有人，仅主机可执行；访客只能重置自己的沙箱账户
      if (!isOwner && !resetAccounts) {
        return NextResponse.json({ error: GUEST_FORBIDDEN_MESSAGE }, { status: 403 });
      }
      const report = isOwner
        ? { ...clearAllServerCaches(), diskCaches: clearAllDiskCaches() }
        : {};
      let accountsReset = false;

      if (resetAccounts) {
        const dataDir = getTenantDataDir();
        await Promise.all([
          withPaperAccountLock(async () => {
            const fresh = createDefaultPaperAccount(1_000_000);
            writePaperAccount(fresh);
            const bakPath = path.join(dataDir, 'paper-account.bak.json');
            if (fs.existsSync(bakPath)) {
              fs.writeFileSync(bakPath, JSON.stringify(fresh, null, 2), 'utf-8');
            }
          }),
          withGlobalPaperLock(async () => {
            const freshGlobal = createDefaultGlobalPaperStore(1_000_000);
            writeGlobalPaperStore(freshGlobal);
            const gBakPath = path.join(dataDir, 'global-paper-accounts.bak.json');
            if (fs.existsSync(gBakPath)) {
              fs.writeFileSync(gBakPath, JSON.stringify(freshGlobal, null, 2), 'utf-8');
            }
          }),
          withEvolutionLock(() => {
            rollbackEvolutionToBaseline('ALL');
          }),
        ]);
        accountsReset = true;
      }

      return NextResponse.json({
        ok: true,
        accountsReset,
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
