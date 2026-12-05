'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  ExternalLink,
  Newspaper,
  Search,
  X,
  Zap,
} from 'lucide-react';
import type {
  IpoCalendarItem,
  IpoCalendarPayload,
} from '@/app/api/market/ipo/route';
import type { MarketNewsPayload } from '@/app/api/market/news/route';
import { getIpoExternalUrl, isIpoTradableStock } from '@/lib/market-utils';

interface IntelligenceRadarDeckProps {
  ipoData: IpoCalendarPayload | null;
  marketNews: MarketNewsPayload | null;
  onSelectStock?: (tsCode: string) => void;
}

const ALERT_ROW_STRIDE = 48;
const ALERT_OVERSCAN = 6;

function statusPillClass(status: IpoCalendarItem['status']): string {
  if (status === 'apply_today') {
    return 'border-rose-500/50 bg-rose-500/20 text-rose-200 shadow-[0_0_12px_-3px_rgba(244,63,94,0.45)]';
  }
  if (status === 'list_today') {
    return 'border-amber-500/50 bg-amber-500/20 text-amber-200';
  }
  if (status === 'upcoming_apply' || status === 'upcoming_list') {
    return 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200';
  }
  return 'border-white/[0.1] bg-white/[0.04] text-slate-300';
}

function formatHeadlineTime(
  publishedAt: string,
  timeShort: string,
  today?: string
): string {
  if (today && publishedAt.startsWith(today)) {
    return publishedAt.slice(11, 16) || timeShort;
  }
  return publishedAt.slice(5, 16) || timeShort;
}

type IntelTabKey = 'alerts' | 'news' | 'ipo';

/**
 * Compact 3-in-1 Market Intelligence & Tape Card (designed to sit beside
 * CapitalTrajectoryCard in a 4-col slot with zero-jump internal tabs):
 * - Tab 1: Real-Time Intraday Abnormal Tape Movements (virtualized, uncapped)
 * - Tab 2: 7x24 Live Financial News Wire (filterable & searchable)
 * - Tab 3: Full IPO & Convertible Bond Calendar (apply/list status)
 */
export function IntelligenceRadarDeck({
  ipoData,
  marketNews,
  onSelectStock,
}: IntelligenceRadarDeckProps) {
  const [activeTab, setActiveTab] = useState<IntelTabKey>('alerts');

  // ---- Tab 1: Tape Alerts State ----
  const [alertDirFilter, setAlertDirFilter] = useState<'all' | 'bull' | 'bear'>(
    'all'
  );
  const [alertQuery, setAlertQuery] = useState('');
  const alertsScrollRef = useRef<HTMLDivElement | null>(null);
  const [alertsScrollTop, setAlertsScrollTop] = useState(0);
  const [alertsViewportH, setAlertsViewportH] = useState(340);

  // ---- Tab 2: 7x24 Financial News State ----
  const [importantOnly, setImportantOnly] = useState(false);
  const [newsQuery, setNewsQuery] = useState('');

  // ---- Tab 3: IPO Filter State ----
  const [ipoQuery, setIpoQuery] = useState('');

  useEffect(() => {
    if (activeTab !== 'alerts') return;
    const el = alertsScrollRef.current;
    if (!el) return;
    const syncHeight = () => {
      if (el.clientHeight > 0) setAlertsViewportH(el.clientHeight);
    };
    syncHeight();
    const ro = new ResizeObserver(syncHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeTab]);

  const allAlerts = useMemo(
    () => marketNews?.unusualAlerts ?? [],
    [marketNews]
  );
  const bullCount = useMemo(
    () => allAlerts.filter((a) => a.direction === 'bull').length,
    [allAlerts]
  );
  const bearCount = useMemo(
    () => allAlerts.filter((a) => a.direction === 'bear').length,
    [allAlerts]
  );

  const normalizedAlertQuery = alertQuery.trim().toLowerCase();
  const filteredAlerts = useMemo(() => {
    return allAlerts.filter((a) => {
      if (alertDirFilter !== 'all' && a.direction !== alertDirFilter) {
        return false;
      }
      if (!normalizedAlertQuery) return true;
      return (
        a.name.toLowerCase().includes(normalizedAlertQuery) ||
        a.tsCode.toLowerCase().includes(normalizedAlertQuery) ||
        a.typeLabel.toLowerCase().includes(normalizedAlertQuery)
      );
    });
  }, [allAlerts, alertDirFilter, normalizedAlertQuery]);

  const alertsTotalH = filteredAlerts.length * ALERT_ROW_STRIDE;
  const maxScrollTop = Math.max(0, alertsTotalH - alertsViewportH);
  const clampedScrollTop = Math.min(alertsScrollTop, maxScrollTop);
  const startIdx = Math.max(
    0,
    Math.floor(clampedScrollTop / ALERT_ROW_STRIDE) - ALERT_OVERSCAN
  );
  const endIdx = Math.min(
    filteredAlerts.length,
    Math.ceil((clampedScrollTop + alertsViewportH) / ALERT_ROW_STRIDE) +
      ALERT_OVERSCAN
  );
  const visibleAlerts = filteredAlerts.slice(startIdx, endIdx);

  const handleDirFilterChange = (dir: 'all' | 'bull' | 'bear') => {
    setAlertDirFilter(dir);
    if (alertsScrollRef.current) alertsScrollRef.current.scrollTop = 0;
    setAlertsScrollTop(0);
  };

  // News filtering
  const allHeadlines = useMemo(() => marketNews?.items ?? [], [marketNews]);
  const importantCount = useMemo(
    () => allHeadlines.filter((h) => h.isImportant).length,
    [allHeadlines]
  );
  const normalizedNewsQuery = newsQuery.trim().toLowerCase();
  const filteredHeadlines = useMemo(() => {
    return allHeadlines.filter((h) => {
      if (importantOnly && !h.isImportant) return false;
      if (!normalizedNewsQuery) return true;
      return (
        h.title.toLowerCase().includes(normalizedNewsQuery) ||
        h.summary.toLowerCase().includes(normalizedNewsQuery) ||
        h.linkedTsCodes.some((c) => c.toLowerCase().includes(normalizedNewsQuery))
      );
    });
  }, [allHeadlines, importantOnly, normalizedNewsQuery]);

  // IPO filtering
  const ipoItems = useMemo(() => ipoData?.items ?? [], [ipoData]);
  const normalizedIpoQuery = ipoQuery.trim().toLowerCase();
  const filteredIpos = useMemo(() => {
    if (!normalizedIpoQuery) return ipoItems;
    return ipoItems.filter(
      (i) =>
        i.name.toLowerCase().includes(normalizedIpoQuery) ||
        i.applyCode.toLowerCase().includes(normalizedIpoQuery) ||
        i.market.toLowerCase().includes(normalizedIpoQuery)
    );
  }, [ipoItems, normalizedIpoQuery]);

  const urgentCount =
    (ipoData?.todayApplyCount ?? 0) + (ipoData?.todayListCount ?? 0);

  return (
    <section className="hud-frame flex h-full flex-col overflow-hidden rounded-xl border p-3.5">
      {/* Compact Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 pb-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-slate-700 bg-[#141923] text-amber-400">
            <Zap className="h-3.5 w-3.5" />
          </div>
          <h2 className="text-turbopack truncate text-sm font-bold tracking-tight">
            异动 · 快讯 · 打新
          </h2>
        </div>

        <span className="shrink-0 font-mono text-xs text-slate-400">
          {ipoData?.today ?? '--'}
        </span>
      </div>

      {/* 3-Tab Switcher Bar */}
      <div className="bd-inset mt-2 grid shrink-0 grid-cols-3 gap-1 rounded-lg border p-1 text-xs">
        <button
          type="button"
          onClick={() => setActiveTab('alerts')}
          className={`flex cursor-pointer items-center justify-center gap-1 rounded px-1.5 py-1.5 font-semibold transition ${
            activeTab === 'alerts'
              ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
              : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
          }`}
        >
          <Zap className="hidden h-3 w-3 shrink-0 text-amber-400 2xl:inline" />
          <span>异动</span>
          <span className="rounded bg-[#111620] px-1 py-0.5 font-mono text-xs font-bold leading-none tabular-nums text-slate-200">
            {allAlerts.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('news')}
          className={`flex cursor-pointer items-center justify-center gap-1 rounded px-1.5 py-1.5 font-semibold transition ${
            activeTab === 'news'
              ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
              : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
          }`}
        >
          <Newspaper className="hidden h-3 w-3 shrink-0 text-sky-400 2xl:inline" />
          <span>快讯</span>
          <span className="rounded bg-[#111620] px-1 py-0.5 font-mono text-xs font-bold leading-none tabular-nums text-slate-200">
            {allHeadlines.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('ipo')}
          className={`flex cursor-pointer items-center justify-center gap-1 rounded px-1.5 py-1.5 font-semibold transition ${
            activeTab === 'ipo'
              ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
              : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
          }`}
        >
          <CalendarClock className="hidden h-3 w-3 shrink-0 text-slate-300 2xl:inline" />
          <span>打新</span>
          <span
            className={`rounded px-1 py-0.5 font-mono text-xs font-bold leading-none tabular-nums ${
              urgentCount > 0
                ? 'bg-amber-400 text-slate-950'
                : 'bg-[#111620] text-slate-200'
            }`}
          >
            {urgentCount > 0 ? `今${urgentCount}` : ipoItems.length}
          </span>
        </button>
      </div>

      {/* Active Tab Content */}
      <div className="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Tab 1: Intraday Abnormal Tape Movements */}
        {activeTab === 'alerts' && (
          <div className="bd-inset flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border p-2.5">
            <div className="flex shrink-0 flex-nowrap items-center justify-between gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap text-xs">
              <div className="inline-flex shrink-0 flex-nowrap whitespace-nowrap rounded-lg border border-slate-700/80 bg-[#0b1323] p-0.5">
                <button
                  type="button"
                  onClick={() => handleDirFilterChange('all')}
                  className={`shrink-0 cursor-pointer whitespace-nowrap rounded-md px-2 py-0.5 font-semibold tabular-nums transition ${
                    alertDirFilter === 'all'
                      ? 'bg-white/[0.15] text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  全({allAlerts.length})
                </button>
                <button
                  type="button"
                  onClick={() => handleDirFilterChange('bull')}
                  className={`shrink-0 cursor-pointer whitespace-nowrap rounded-md px-2 py-0.5 font-semibold tabular-nums transition ${
                    alertDirFilter === 'bull'
                      ? 'bg-red-500/25 text-red-200'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  多({bullCount})
                </button>
                <button
                  type="button"
                  onClick={() => handleDirFilterChange('bear')}
                  className={`shrink-0 cursor-pointer whitespace-nowrap rounded-md px-2 py-0.5 font-semibold tabular-nums transition ${
                    alertDirFilter === 'bear'
                      ? 'bg-emerald-500/25 text-emerald-200'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  空({bearCount})
                </button>
              </div>

              <div className="relative flex min-w-[100px] flex-1 items-center rounded-lg border border-slate-700/80 bg-[#0b1323] px-2 py-1">
                <Search className="mr-1.5 h-3 w-3 shrink-0 text-slate-300" />
                <input
                  type="text"
                  value={alertQuery}
                  onChange={(e) => {
                    setAlertQuery(e.target.value);
                    if (alertsScrollRef.current) {
                      alertsScrollRef.current.scrollTop = 0;
                    }
                    setAlertsScrollTop(0);
                  }}
                  placeholder="代码/名称/异动"
                  className="w-full bg-transparent text-xs text-slate-100 placeholder-slate-400 outline-none"
                />
                {alertQuery && (
                  <button
                    type="button"
                    onClick={() => setAlertQuery('')}
                    className="cursor-pointer text-slate-300 hover:text-white"
                    aria-label="清空异动筛选"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

          <div
            ref={alertsScrollRef}
            onScroll={(e) => setAlertsScrollTop(e.currentTarget.scrollTop)}
            className="mt-2 min-h-0 flex-1 overflow-y-auto pr-1 text-[13px]"
          >
            {filteredAlerts.length > 0 ? (
              <div className="relative w-full" style={{ height: alertsTotalH }}>
                {visibleAlerts.map((alert, idx) => {
                  const rowIndex = startIdx + idx;
                  return (
                    <div
                      key={alert.id}
                      style={{
                        position: 'absolute',
                        top: rowIndex * ALERT_ROW_STRIDE,
                        left: 0,
                        right: 2,
                        height: ALERT_ROW_STRIDE - 6,
                      }}
                      className="flex items-center justify-between gap-1.5 rounded-lg border border-slate-700/80 bg-[#0b1323] px-2.5 transition hover:border-cyan-400/60"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectStock?.(alert.tsCode)}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                      >
                        <span className="shrink-0 font-mono text-xs text-slate-300 tabular-nums">
                          {alert.time.slice(0, 5)}
                        </span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold ${
                            alert.direction === 'bull'
                              ? 'bg-red-500/25 text-red-200'
                              : 'bg-emerald-500/25 text-emerald-200'
                          }`}
                        >
                          {alert.typeLabel}
                        </span>
                        <span className="truncate font-bold text-white hover:text-cyan-200">
                          {alert.name}
                        </span>
                      </button>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {alert.detail && (
                          <span
                            className={`font-mono text-xs font-semibold tabular-nums ${
                              alert.direction === 'bull'
                                ? 'text-red-300'
                                : 'text-emerald-300'
                            }`}
                          >
                            {alert.detail}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex h-full items-center justify-center rounded-lg border border-slate-700/70 bg-[#0b1323] py-10 text-center text-sm text-slate-300">
                {alertQuery ? '未找到匹配的盘口异动信号' : '当前暂无实盘盘口异动信号'}
              </div>
            )}
          </div>
        </div>
        )}

        {/* Tab 2: 7x24 Live Financial News Wire */}
        {activeTab === 'news' && (
          <div className="bd-inset flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border p-2.5">
            <div className="flex shrink-0 flex-nowrap items-center justify-between gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap text-xs">
              <div className="inline-flex shrink-0 flex-nowrap whitespace-nowrap rounded-lg border border-slate-700/80 bg-[#0b1323] p-0.5">
                <button
                  type="button"
                  onClick={() => setImportantOnly(false)}
                  className={`shrink-0 cursor-pointer whitespace-nowrap rounded-md px-2 py-0.5 font-semibold tabular-nums transition ${
                    !importantOnly
                      ? 'bg-white/[0.15] text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  全部 ({allHeadlines.length})
                </button>
                <button
                  type="button"
                  onClick={() => setImportantOnly(true)}
                  className={`shrink-0 cursor-pointer whitespace-nowrap rounded-md px-2 py-0.5 font-semibold tabular-nums transition ${
                    importantOnly
                      ? 'bg-rose-500/25 text-rose-100'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  重磅 ({importantCount})
                </button>
              </div>

              <div className="relative flex min-w-[100px] flex-1 items-center rounded-lg border border-slate-700/80 bg-[#0b1323] px-2 py-1">
                <Search className="mr-1.5 h-3 w-3 shrink-0 text-slate-300" />
                <input
                  type="text"
                  value={newsQuery}
                  onChange={(e) => setNewsQuery(e.target.value)}
                  placeholder="关键词/关联代码"
                  className="w-full bg-transparent text-xs text-slate-100 placeholder-slate-400 outline-none"
                />
                {newsQuery && (
                  <button
                    type="button"
                    onClick={() => setNewsQuery('')}
                    className="cursor-pointer text-slate-300 hover:text-white"
                    aria-label="清空快讯搜索"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

          <div className="mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
            {filteredHeadlines.length > 0 ? (
              filteredHeadlines.map((item) => (
                <div
                  key={item.id}
                  className={`flex flex-col justify-between rounded-lg border p-2.5 ${
                    item.isImportant
                      ? 'border-rose-400/50 bg-rose-950/25'
                      : 'border-slate-700/80 bg-[#0b1323]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-slate-300 tabular-nums">
                          {formatHeadlineTime(
                            item.publishedAt,
                            item.timeShort,
                            ipoData?.today
                          )}
                        </span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-xs text-slate-200">
                          {item.source}
                        </span>
                        {item.isImportant && (
                          <span className="rounded bg-rose-500/25 px-1.5 py-0.5 text-xs font-semibold text-rose-200">
                            重磅
                          </span>
                        )}
                      </div>
                      {item.url && (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 text-slate-300 transition hover:text-cyan-200"
                        >
                          <span>原文</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-100">
                      {item.title}
                    </p>
                  </div>

                  {item.linkedTsCodes.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {item.linkedTsCodes.map((code) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => onSelectStock?.(code)}
                          className="inline-flex cursor-pointer items-center rounded border border-cyan-400/45 bg-cyan-500/15 px-2 py-0.5 font-mono text-xs text-cyan-200 transition hover:bg-cyan-500/25"
                        >
                          {code.slice(0, 6)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))
            ) : (
              <div className="flex h-full items-center justify-center rounded-lg border border-slate-700/70 bg-[#0b1323] py-10 text-center text-sm text-slate-300">
                暂无符合条件的实时快讯
              </div>
            )}
          </div>
        </div>
        )}

        {/* Tab 3: Full IPO & Convertible Bond Calendar */}
        {activeTab === 'ipo' && (
          <div className="bd-inset flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border p-2.5">
            <div className="flex shrink-0 items-center gap-2 text-xs tabular-nums">
              <div className="flex items-center gap-2 rounded-lg border border-slate-700/80 bg-[#0b1323] px-2.5 py-1">
                <span className="text-slate-300">申购</span>
                <strong className="font-mono text-sm font-bold text-rose-300">
                  {ipoData?.todayApplyCount ?? 0}
                </strong>
                <span className="text-slate-600">|</span>
                <span className="text-slate-300">上市</span>
                <strong className="font-mono text-sm font-bold text-amber-300">
                  {ipoData?.todayListCount ?? 0}
                </strong>
              </div>
              <div className="relative flex min-w-0 flex-1 items-center rounded-lg border border-slate-700/80 bg-[#0b1323] px-2 py-1">
                <Search className="mr-1.5 h-3 w-3 shrink-0 text-slate-300" />
                <input
                  type="text"
                  value={ipoQuery}
                  onChange={(e) => setIpoQuery(e.target.value)}
                  placeholder="搜名称/申购码"
                  className="w-full bg-transparent text-xs text-slate-100 placeholder-slate-400 outline-none"
                />
                {ipoQuery && (
                  <button
                    type="button"
                    onClick={() => setIpoQuery('')}
                    className="cursor-pointer text-slate-300 hover:text-white"
                    aria-label="清空打新搜索"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

          <div className="mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 text-[13px]">
            {filteredIpos.length > 0 ? (
              filteredIpos.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg border border-slate-700/80 bg-[#0b1323] px-2.5 py-2 tabular-nums transition hover:border-cyan-400/60"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 text-xs font-semibold ${statusPillClass(
                          item.status
                        )}`}
                      >
                        {item.statusLabel}
                      </span>
                      {isIpoTradableStock(item, ipoData?.today) ? (
                        <button
                          type="button"
                          onClick={() => onSelectStock?.(item.tsCode)}
                          className="cursor-pointer truncate font-bold text-white transition hover:text-cyan-200"
                        >
                          {item.name}
                        </button>
                      ) : (
                        <a
                          href={getIpoExternalUrl(item)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-w-0 items-center gap-1 truncate font-bold text-white transition hover:text-amber-300"
                        >
                          <span className="truncate">{item.name}</span>
                          <ExternalLink className="h-3 w-3 shrink-0 text-slate-300" />
                        </a>
                      )}
                      <span className="shrink-0 font-mono text-xs text-slate-300">
                        {item.applyCode}
                      </span>
                    </div>
                    <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-xs text-slate-200">
                      {item.market}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-300">
                    {item.applyDate && (
                      <span>
                        申购{' '}
                        <strong className="font-mono text-white">
                          {item.applyDate.slice(5)}
                        </strong>
                      </span>
                    )}
                    {item.listingDate && (
                      <span>
                        上市{' '}
                        <strong className="font-mono text-amber-300">
                          {item.listingDate.slice(5)}
                        </strong>
                      </span>
                    )}
                    {item.issuePrice !== null && (
                      <span>
                        发行价{' '}
                        <strong className="font-mono text-white">
                          {item.issuePrice.toFixed(2)}
                        </strong>
                      </span>
                    )}
                  </div>
                </div>
              ))
            ) : (
              <div className="flex h-full items-center justify-center rounded-lg border border-slate-700/70 bg-[#0b1323] py-6 text-center text-sm text-slate-300">
                近期暂无新股或可转债申购上市安排
              </div>
            )}
          </div>
        </div>
        )}
      </div>
    </section>
  );
}

export default IntelligenceRadarDeck;
