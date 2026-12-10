'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  CalendarDays,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  LearningCadence,
  QuantLearningEntry,
} from '@/lib/quant-learning-journal';

function fmtSignedRmb(v: number): string {
  if (!Number.isFinite(v)) return '--';
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  return `${sign}¥${Math.abs(Math.round(v)).toLocaleString('zh-CN')}`;
}

export default function QuantLearningJournalCard() {
  const [entries, setEntries] = useState<QuantLearningEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyCadence, setBusyCadence] = useState<LearningCadence | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const fetchJournal = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/paper/learning-journal', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || '读取持续学习档案失败');
      }
      const list = Array.isArray(json.entries) ? (json.entries as QuantLearningEntry[]) : [];
      setEntries(list);
      setSelectedId((prev) =>
        prev && list.some((e) => e.id === prev) ? prev : list[0]?.id ?? null
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取复盘日志异常');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      void fetchJournal();
    });
    return () => cancelAnimationFrame(raf);
  }, [fetchJournal]);

  const handleGenerate = async (cadence: LearningCadence) => {
    setBusyCadence(cadence);
    setError(null);
    try {
      const res = await fetch('/api/paper/learning-journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cadence }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || '生成复盘报告失败');
      }
      const list = Array.isArray(json.entries) ? (json.entries as QuantLearningEntry[]) : [];
      setEntries(list);
      if (json.entry?.id) {
        setSelectedId(json.entry.id as string);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成复盘报告异常');
    } finally {
      setBusyCadence(null);
    }
  };

  const active = entries.find((e) => e.id === selectedId) ?? entries[0] ?? null;

  return (
    <div className="hud-frame rounded-xl border p-3.5 text-xs tabular-nums">
      {/* Header Bar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <BookOpenCheck className="h-4 w-4 text-emerald-300" />
          <h3 className="text-sm font-bold text-white">
            量化持续学习 & 复盘档案（日度 / 周度自动归档）
          </h3>
          <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-200">
            本地 data/ 隐私隔离 · 100% 真实平仓归因
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busyCadence !== null}
            onClick={() => void handleGenerate('DAILY')}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-sky-500/20 px-2.5 py-1 text-xs font-semibold text-sky-200 ring-1 ring-sky-400/40 transition hover:bg-sky-500/30 disabled:opacity-50"
          >
            {busyCadence === 'DAILY' ? (
              <RefreshCw className="h-3 w-3 animate-spin" />
            ) : (
              <Sparkles className="h-3 w-3" />
            )}
            <span>生成今日复盘</span>
          </button>

          <button
            type="button"
            disabled={busyCadence !== null}
            onClick={() => void handleGenerate('WEEKLY')}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-violet-500/20 px-2.5 py-1 text-xs font-semibold text-violet-200 ring-1 ring-violet-400/40 transition hover:bg-violet-500/30 disabled:opacity-50"
          >
            {busyCadence === 'WEEKLY' ? (
              <RefreshCw className="h-3 w-3 animate-spin" />
            ) : (
              <CalendarDays className="h-3 w-3" />
            )}
            <span>生成本周复盘</span>
          </button>

          {active && (
            <a
              href={`/api/paper/learning-journal?exportId=${encodeURIComponent(active.id)}`}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#111722] px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-sky-400/45 hover:text-white"
            >
              <Download className="h-3 w-3 text-sky-300" />
              <span>导出 Markdown</span>
            </a>
          )}
        </div>
      </div>

      {error && (
        <div className="mb-2.5 rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-200">
          {error}
        </div>
      )}

      {/* Archived Period Pills */}
      {entries.length > 0 && (
        <div className="mb-3 flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {entries.slice(0, 14).map((e) => {
            const isSel = active?.id === e.id;
            return (
              <button
                key={e.id}
                type="button"
                onClick={() => setSelectedId(e.id)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] transition ${
                  isSel
                    ? 'border-sky-400/60 bg-sky-500/20 font-bold text-white'
                    : 'border-white/[0.08] bg-[#0a0e16] text-slate-400 hover:border-white/20 hover:text-slate-200'
                }`}
              >
                <span
                  className={`rounded px-1.5 text-[11px] font-bold ${
                    e.cadence === 'WEEKLY'
                      ? 'bg-violet-500/25 text-violet-200'
                      : 'bg-sky-500/20 text-sky-200'
                  }`}
                >
                  {e.cadence === 'WEEKLY' ? '周' : '日'}
                </span>
                <span>{e.periodKey}</span>
                <span
                  className={
                    e.totalRealizedPnlRmb >= 0 ? 'text-red-300' : 'text-emerald-300'
                  }
                >
                  {fmtSignedRmb(e.totalRealizedPnlRmb)}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {active ? (
        <div className="space-y-3">
          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5 sm:grid-cols-5">
            <div>
              <div className="text-[10px] text-slate-400">复盘周期 / 来源</div>
              <div className="mt-0.5 font-mono font-bold text-white">
                {active.periodLabel} · {active.source === 'AUTO' ? '自动' : '手动'}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">周期已平仓</div>
              <div className="mt-0.5 font-mono font-bold text-sky-200">
                {active.totalClosedTrades} 笔
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">周期综合胜率</div>
              <div className="mt-0.5 font-mono font-bold text-white">
                {active.overallWinRatePct !== null ? `${active.overallWinRatePct}%` : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">已实现净盈亏</div>
              <div
                className={`mt-0.5 font-mono font-bold ${
                  active.totalRealizedPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'
                }`}
              >
                {fmtSignedRmb(active.totalRealizedPnlRmb)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">全局卖点校准</div>
              <div className="mt-0.5 font-mono font-bold text-amber-200">
                卖飞 {active.soldTooEarlyTotal} / 逃顶 {active.dodgedDropTotal}
              </div>
            </div>
          </div>

          {/* 2-Column Middle: Strategy Sleeves + 7-Market Breakdown */}
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
            {/* Strategy Sleeve Attribution */}
            <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2.5 xl:col-span-6">
              <div className="mb-1.5 flex items-center justify-between border-b border-white/[0.06] pb-1 font-bold text-slate-200">
                <span>策略簇归因（AI 策略 vs 人工自主）</span>
                <span className="font-mono text-[10px] text-slate-500">笔数 / 胜率 / 盈亏 / 均R</span>
              </div>
              <div className="space-y-1.5">
                {active.sleeveBreakdown.map((s) => (
                  <div
                    key={s.sleeveId}
                    className="flex items-center justify-between rounded bg-[#0d121d] px-2 py-1"
                  >
                    <span className="font-medium text-slate-200">{s.label}</span>
                    <div className="flex items-center gap-3 font-mono text-[11px]">
                      <span className="text-slate-400">{s.closedCount}笔</span>
                      <span className="w-10 text-right text-slate-300">
                        {s.winRatePct !== null ? `${s.winRatePct}%` : '--'}
                      </span>
                      <span
                        className={`w-20 text-right font-bold ${
                          s.realizedPnlRmb > 0
                            ? 'text-red-400'
                            : s.realizedPnlRmb < 0
                              ? 'text-emerald-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {fmtSignedRmb(s.realizedPnlRmb)}
                      </span>
                      <span className="w-11 text-right text-sky-300">
                        {s.avgRMultiple !== null ? `${s.avgRMultiple}R` : '--'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* 7-Market Breakdown */}
            <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2.5 xl:col-span-6">
              <div className="mb-1.5 flex items-center justify-between border-b border-white/[0.06] pb-1 font-bold text-slate-200">
                <span>8 市场实盘战绩拆解</span>
                <span className="font-mono text-[10px] text-slate-500">平仓 / 胜率 / 盈亏 / 账户收益</span>
              </div>
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {active.marketBreakdown.map((m) => (
                  <div
                    key={m.market}
                    className="flex items-center justify-between rounded bg-[#0d121d] px-2 py-1 font-mono text-[11px]"
                  >
                    <span className="font-sans font-semibold text-slate-200">{m.label}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400">{m.closedCount}笔</span>
                      <span
                        className={
                          m.realizedPnlRmb > 0
                            ? 'font-bold text-red-400'
                            : m.realizedPnlRmb < 0
                              ? 'font-bold text-emerald-400'
                              : 'text-slate-400'
                        }
                      >
                        {fmtSignedRmb(m.realizedPnlRmb)}
                      </span>
                      <span
                        className={`text-[10px] ${
                          m.equityReturnPct >= 0 ? 'text-red-300' : 'text-emerald-300'
                        }`}
                      >
                        ({m.equityReturnPct >= 0 ? '+' : ''}
                        {m.equityReturnPct.toFixed(1)}%)
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 3-Column Bottom: Mistake Book | Factor IC Rank | Actionable Discipline Checklist */}
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
            {/* Mistake Book */}
            <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2.5 xl:col-span-4">
              <div className="mb-1.5 flex items-center gap-1.5 border-b border-white/[0.06] pb-1 font-bold text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>实盘错题本（回吐 / 扛单 / 磨损）</span>
              </div>
              {active.mistakeBook.length > 0 ? (
                <div className="space-y-1.5">
                  {active.mistakeBook.slice(0, 4).map((mk) => (
                    <div key={mk.id} className="rounded bg-[#0d121d] p-2">
                      <div className="flex items-center justify-between gap-1">
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                          {mk.categoryLabel}
                        </span>
                        <span className="font-mono font-bold text-emerald-400">
                          {fmtSignedRmb(mk.realizedPnlRmb)}
                        </span>
                      </div>
                      <div className="mt-1 font-semibold text-white">
                        {mk.marketLabel} · {mk.name} ({mk.symbol})
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-slate-400">{mk.detail}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-6 text-center text-slate-500">
                  本周期无高位回吐、重度扛单或高频震荡错题
                </div>
              )}
            </div>

            {/* Real Factor IC Rank */}
            <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2.5 xl:col-span-4">
              <div className="mb-1.5 flex items-center gap-1.5 border-b border-white/[0.06] pb-1 font-bold text-sky-200">
                <TrendingUp className="h-3.5 w-3.5" />
                <span>真实因子 IC 贡献排行</span>
              </div>
              {active.factorIcRank.length > 0 ? (
                <div className="space-y-1">
                  {active.factorIcRank.slice(0, 6).map((f, i) => (
                    <div
                      key={`${f.market}-${f.factorName}-${i}`}
                      className="flex items-center justify-between rounded bg-[#0d121d] px-2 py-1 font-mono text-[11px]"
                    >
                      <span className="truncate font-sans text-slate-200">
                        <span className="mr-1 rounded bg-white/[0.07] px-1 text-[10px] text-slate-300">
                          {f.marketLabel}
                        </span>
                        {f.factorName}
                      </span>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="text-[10px] text-slate-400">{f.samples}笔</span>
                        <span
                          className={`font-bold ${f.ic >= 0 ? 'text-red-300' : 'text-emerald-300'}`}
                        >
                          IC {f.ic >= 0 ? '+' : ''}
                          {f.ic.toFixed(2)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-6 text-center text-slate-500">
                  等待更多已平仓样本计算各因子真实 IC
                </div>
              )}
            </div>

            {/* Actionable Discipline Checklist */}
            <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2.5 xl:col-span-4">
              <div className="mb-1.5 flex items-center gap-1.5 border-b border-white/[0.06] pb-1 font-bold text-emerald-200">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>下一阶段可执行纪律清单</span>
              </div>
              <ul className="space-y-1.5 text-[11px] leading-relaxed text-slate-200">
                {active.actionChecklist.map((line, idx) => (
                  <li key={idx} className="flex items-start gap-1.5 rounded bg-[#0d121d] p-2">
                    <span className="mt-0.5 shrink-0 font-mono font-bold text-sky-300">
                      {idx + 1}.
                    </span>
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Dual-Layer Autopsy & Code Upgrade Brief */}
          {active.autopsyReport && (
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
              {/* 6-Dimension Post-Trade Autopsy Distribution */}
              <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2.5 xl:col-span-5">
                <div className="mb-2 flex items-center justify-between gap-2 border-b border-white/[0.06] pb-1">
                  <span className="flex items-center gap-1.5 font-bold text-amber-200">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span className="whitespace-nowrap">6 维交易错题与抓肉归因</span>
                  </span>
                  <span className="whitespace-nowrap font-mono text-[10px] text-slate-400">
                    样本 {active.autopsyReport.totalAnalyzed} 笔
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {active.autopsyReport.buckets.map((b) => (
                    <div
                      key={b.tag}
                      className="rounded-md border border-white/[0.06] bg-[#0d121d] px-2 py-1.5"
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        <span
                          className={`whitespace-nowrap font-bold ${
                            b.tone === 'danger'
                              ? 'text-rose-300'
                              : b.tone === 'warn'
                                ? 'text-amber-200'
                                : 'text-emerald-300'
                          }`}
                        >
                          {b.label}
                        </span>
                        <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-slate-400">
                          {b.count}笔 ({b.sharePct}%)
                        </span>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          className={`h-full rounded-full ${
                            b.tone === 'danger'
                              ? 'bg-rose-400/80'
                              : b.tone === 'warn'
                                ? 'bg-amber-400/80'
                                : 'bg-emerald-400/80'
                          }`}
                          style={{ width: `${Math.max(b.count > 0 ? 8 : 0, Math.min(100, b.sharePct))}%` }}
                        />
                      </div>
                      <div
                        className={`mt-1 font-mono text-[10px] font-semibold ${
                          b.netPnlRmb > 0
                            ? 'text-red-300'
                            : b.netPnlRmb < 0
                              ? 'text-emerald-300'
                              : 'text-slate-400'
                        }`}
                      >
                        {fmtSignedRmb(b.netPnlRmb)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Layer 1 (Auto Param) & Layer 2 (Code/Factor Upgrade) Proposals */}
              <div className="rounded-lg border border-sky-400/20 bg-[#090d14] p-2.5 xl:col-span-7">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-1">
                  <span className="flex items-center gap-1.5 font-bold text-sky-200">
                    <Cpu className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                    <span className="whitespace-nowrap">双层策略进化提案（自动调参 + 代码迭代）</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const text = active.autopsyReport?.aiUpgradePrompt ?? '';
                      if (!text) return;
                      void navigator.clipboard?.writeText(text).then(() => {
                        setCopiedPrompt(true);
                        setTimeout(() => setCopiedPrompt(false), 2000);
                      });
                    }}
                    className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md bg-sky-500/20 px-2 text-[11px] font-semibold text-sky-200 ring-1 ring-sky-400/35 transition hover:bg-sky-500/32"
                    title="复制结构化升级提示词，直接发给 AI 程序员新增因子/升级策略代码"
                  >
                    {copiedPrompt ? (
                      <>
                        <Check className="h-3 w-3 shrink-0 text-emerald-300" />
                        <span>已复制提示词</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3 shrink-0" />
                        <span>复制 AI 代码升级提示词</span>
                      </>
                    )}
                  </button>
                </div>
                <div className="space-y-1.5">
                  {active.autopsyReport.proposals.slice(0, 4).map((p) => (
                    <div
                      key={p.id}
                      className="rounded-md border border-white/[0.06] bg-[#0d121d] px-2.5 py-2"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                            p.priority === 'P0'
                              ? 'bg-rose-500/25 text-rose-200'
                              : p.priority === 'P1'
                                ? 'bg-amber-500/20 text-amber-200'
                                : 'bg-white/[0.08] text-slate-300'
                          }`}
                        >
                          {p.priority}
                        </span>
                        <span
                          className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            p.layer === 'LAYER2_CODE'
                              ? 'bg-indigo-500/25 text-indigo-200'
                              : 'bg-sky-500/20 text-sky-200'
                          }`}
                        >
                          {p.layer === 'LAYER2_CODE' ? 'Layer 2 · 代码/新因子' : 'Layer 1 · 参数调优'}
                        </span>
                        <span className="font-semibold text-white">{p.title}</span>
                      </div>
                      <p className="mt-1 text-[11px] leading-snug text-slate-300">
                        <span className="text-slate-400">证据：</span>
                        {p.evidence}
                      </p>
                      <p className="mt-0.5 text-[11px] leading-snug text-sky-200/90">
                        <span className="text-slate-400">动作：</span>
                        {p.action}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Wall Street 4D Attribution + Online Bandit Pod Router + Negative-IC Shield */}
          {(active.attribution4D || active.banditRouting) && (
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
              {active.attribution4D && (
                <div className="min-w-0 max-w-full rounded-lg border border-indigo-400/20 bg-[#090d14] p-2.5 xl:col-span-5">
                  <div className="mb-2 flex items-center justify-between gap-2 border-b border-white/[0.06] pb-1.5">
                    <span className="whitespace-nowrap font-bold text-indigo-200">
                      华尔街四维机构归因（Beta / Alpha / 摩擦 / 止损）
                    </span>
                    <span className="shrink-0 whitespace-nowrap rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-200">
                      Alpha 质量 {active.attribution4D.alphaQualityScore}/100
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
                    <div className="rounded bg-[#0d121d] px-2 py-1.5">
                      <div className="font-sans text-[10px] text-slate-400">多头 / 空头 Beta 拆分</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={
                            active.attribution4D.longPnlRmb >= 0 ? 'text-red-300' : 'text-emerald-300'
                          }
                        >
                          多 {fmtSignedRmb(active.attribution4D.longPnlRmb)}
                        </span>
                        <span className="text-slate-600">/</span>
                        <span
                          className={
                            active.attribution4D.shortPnlRmb >= 0 ? 'text-red-300' : 'text-emerald-300'
                          }
                        >
                          空 {fmtSignedRmb(active.attribution4D.shortPnlRmb)}
                        </span>
                      </div>
                    </div>
                    <div className="rounded bg-[#0d121d] px-2 py-1.5">
                      <div className="font-sans text-[10px] text-slate-400">手续费 + 滑点摩擦</div>
                      <div className="mt-0.5 text-amber-200">
                        ¥{Math.round(active.attribution4D.executionFrictionRmb).toLocaleString('zh-CN')}
                        {active.attribution4D.frictionDragPctOfGross !== null
                          ? ` (${active.attribution4D.frictionDragPctOfGross}%)`
                          : ''}
                      </div>
                    </div>
                    <div className="rounded bg-[#0d121d] px-2 py-1.5">
                      <div className="font-sans text-[10px] text-slate-400">MFE 利润捕获率</div>
                      <div className="mt-0.5 text-sky-200">
                        {active.attribution4D.avgMfeCapturePct !== null
                          ? `${active.attribution4D.avgMfeCapturePct}%`
                          : '--'}
                      </div>
                    </div>
                    <div className="rounded bg-[#0d121d] px-2 py-1.5">
                      <div className="font-sans text-[10px] text-slate-400">噪波洗损占比</div>
                      <div
                        className={`mt-0.5 ${
                          (active.attribution4D.whipsawLossRatePct ?? 0) >= 40
                            ? 'text-rose-300'
                            : 'text-emerald-300'
                        }`}
                      >
                        {active.attribution4D.whipsawLossRatePct !== null
                          ? `${active.attribution4D.whipsawLossRatePct}%`
                          : '--'}
                      </div>
                    </div>
                  </div>
                  <p className="mt-2 rounded bg-white/[0.03] px-2 py-1.5 text-[11px] leading-snug text-slate-300">
                    {active.attribution4D.diagnosis}
                  </p>
                  {active.negativeIcShields && active.negativeIcShields.length > 0 && (
                    <div className="mt-2 space-y-1 rounded border border-amber-400/20 bg-amber-500/[0.06] px-2 py-1.5 text-[11px]">
                      <div className="font-semibold text-amber-200">负 IC 因子自动熔断保护（已生效）</div>
                      {active.negativeIcShields.map((s) => (
                        <div key={s.market} className="text-slate-300">
                          <span className="font-semibold text-amber-100">{s.marketLabel}：</span>
                          {s.shields.join('；')}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {active.banditRouting && (
                <div className="min-w-0 max-w-full rounded-lg border border-emerald-400/20 bg-[#090d14] p-2.5 xl:col-span-7">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-1.5">
                    <span className="whitespace-nowrap font-bold text-emerald-200">
                      Online Bandit 多策略 Pod 实时资金路由
                    </span>
                    <span className="shrink-0 whitespace-nowrap rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-200">
                      体制 {active.banditRouting.regime}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {active.banditRouting.summaryList.map((pod) => (
                      <div
                        key={pod.sleeveId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#0d121d] px-2 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="whitespace-nowrap font-semibold text-slate-100">
                              {pod.label}
                            </span>
                            <span
                              className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                pod.status === 'BOOST'
                                  ? 'bg-red-500/20 text-red-200'
                                  : pod.status === 'THROTTLE'
                                    ? 'bg-emerald-500/20 text-emerald-200'
                                    : 'bg-white/[0.08] text-slate-300'
                              }`}
                            >
                              {pod.sizingMultiplier.toFixed(2)}x
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-[10px] text-slate-400">{pod.note}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5 font-mono text-[11px]">
                          <span className="text-slate-400">{pod.samples}笔</span>
                          <span className="w-12 text-right text-sky-300">
                            {pod.targetWeightPct.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex h-24 flex-col items-center justify-center rounded-lg border border-dashed border-white/[0.08] bg-[#090d14] text-center text-slate-400">
          <span>
            {loading
              ? '正在读取本地持续学习复盘档案...'
              : '尚无已归档的复盘报告。点击右上角「生成今日复盘」或「生成本周复盘」，或在收盘后自动归档。'}
          </span>
        </div>
      )}
    </div>
  );
}
