/**
 * Next.js 启动钩子。
 *
 * 为什么需要：`/api/paper/global` 首次请求要聚合 7 个海外市场行情，冷启动可达 20–40s。
 * 这里在服务端起来后**后台预热**一次快照，让首屏拿到的不是「空」，而是已有缓存或最多一次
 * 降级快照（`degraded: true`）。预热失败不影响任何业务路径。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  if (process.env.QR_DISABLE_FEED_WARMUP === '1') return;

  try {
    const { getGlobalMarketFeedBundle } = await import('./lib/global-market-feeds');
    // 不 await：不阻塞服务启动；结果只进进程内缓存
    void getGlobalMarketFeedBundle(false).catch(() => undefined);
  } catch {
    // 预热失败允许静默：正常运行时会按需拉取
  }
}
