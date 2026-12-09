import { withTenantRoute } from '@/lib/tenant-route';
import { NextRequest, NextResponse } from 'next/server';
import {
  maybeAutoArchiveLearningJournal,
  renderLearningEntryMarkdown,
  upsertLearningEntry,
  type LearningCadence,
} from '@/lib/quant-learning-journal';

async function handleGET(req: NextRequest) {
  try {
    const store = await maybeAutoArchiveLearningJournal();
    const exportId = req.nextUrl.searchParams.get('exportId');
    if (exportId) {
      const target = store.entries.find((e) => e.id === exportId);
      if (!target) {
        return NextResponse.json({ ok: false, error: '未找到指定复盘档案' }, { status: 404 });
      }
      const md = renderLearningEntryMarkdown(target);
      return new NextResponse(md, {
        status: 200,
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="quant-review-${target.id}.md"`,
        },
      });
    }

    return NextResponse.json({
      ok: true,
      updatedAt: store.updatedAt,
      entries: store.entries,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : '读取复盘日志失败' },
      { status: 500 }
    );
  }
}

async function handlePOST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { cadence?: string };
    const cadence: LearningCadence = body.cadence === 'WEEKLY' ? 'WEEKLY' : 'DAILY';
    const { entry, store } = await upsertLearningEntry(cadence, 'MANUAL');
    return NextResponse.json({
      ok: true,
      entry,
      entries: store.entries,
      updatedAt: store.updatedAt,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : '生成复盘总结失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
export const POST = withTenantRoute(handlePOST);
