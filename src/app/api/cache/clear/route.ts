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
import { rollbackEvolutionToBaseline, withEvolutionLock } from '@/lib/strategy-evolution';

const DATA_DIR = path.join(process.cwd(), 'data');

export async function POST(req: NextRequest) {
  await connection();
  try {
    const body = await req.json().catch(() => ({}));
    const resetAccounts = Boolean(body?.resetAccounts);

    const report = clearAllServerCaches();
    let accountsReset = false;

    if (resetAccounts) {
      await Promise.all([
        withPaperAccountLock(async () => {
          const fresh = createDefaultPaperAccount(1_000_000);
          writePaperAccount(fresh);
          const bakPath = path.join(DATA_DIR, 'paper-account.bak.json');
          if (fs.existsSync(bakPath)) {
            fs.writeFileSync(bakPath, JSON.stringify(fresh, null, 2), 'utf-8');
          }
        }),
        withGlobalPaperLock(async () => {
          const freshGlobal = createDefaultGlobalPaperStore(1_000_000);
          writeGlobalPaperStore(freshGlobal);
          const gBakPath = path.join(DATA_DIR, 'global-paper-accounts.bak.json');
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
      ...report,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : '全盘初始化失败',
      },
      { status: 500 }
    );
  }
}
