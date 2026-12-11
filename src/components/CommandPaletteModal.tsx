'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  ArrowRight,
  Bot,
  Command,
  FileSpreadsheet,
  Layers,
  Loader2,
  Palette,
  RefreshCw,
  Search,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import type { StockSearchResultItem } from '@/app/api/market/search/route';
import {
  GLOBAL_INSTRUMENTS,
  GLOBAL_MARKET_META,
  type AllMarketTabId,
} from '@/lib/global-markets';
import type { GlobalMarketFeedBundle } from '@/lib/global-paper-types';

export type PaletteCommandAction =
  | { type: 'WORKSPACE'; tab: 'trade' | 'radar' | 'strategy' | 'blotter' }
  | { type: 'TRADE_SYMBOL'; market: AllMarketTabId; symbol: string }
  | { type: 'DEEP_STOCK'; tsCode: string }
  | { type: 'TOGGLE_THEME' }
  | { type: 'TOGGLE_DENSITY' }
  | { type: 'REFRESH_ALL' }
  | { type: 'OPEN_BRIEF' };

interface CommandPaletteModalProps {
  open: boolean;
  initialQuery: string;
  globalFeeds: GlobalMarketFeedBundle | null;
  theme: 'obsidian' | 'bloomberg';
  density: 'normal' | 'compact';
  onClose: () => void;
  onExecute: (action: PaletteCommandAction) => void;
}

interface PaletteCandidate {
  id: string;
  kind: 'ACTION' | 'ASHARE' | 'GLOBAL';
  title: string;
  subtitle: string;
  badge: string;
  badgeCls: string;
  action: PaletteCommandAction;
  altAction?: PaletteCommandAction;
}

export default function CommandPaletteModal({
  open,
  initialQuery,
  globalFeeds,
  theme,
  density,
  onClose,
  onExecute,
}: CommandPaletteModalProps) {
  const [query, setQuery] = useState('');
  const [aShareHits, setAShareHits] = useState<StockSearchResultItem[]>([]);
  const [loadingA, setLoadingA] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const raf = requestAnimationFrame(() => {
      setQuery(initialQuery);
      setActiveIdx(0);
      if (!initialQuery.trim()) {
        setAShareHits([]);
        setLoadingA(false);
      }
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [open, initialQuery]);

  // Debounced live A-share search
  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (!q || q.startsWith('>')) {
      const raf = requestAnimationFrame(() => {
        setAShareHits([]);
        setLoadingA(false);
      });
      return () => cancelAnimationFrame(raf);
    }

    let cancelled = false;
    const startRaf = requestAnimationFrame(() => {
      if (!cancelled) setLoadingA(true);
    });
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/market/search?q=${encodeURIComponent(q)}`, {
          signal: AbortSignal.timeout(8_000),
          cache: 'no-store',
        });
        if (!cancelled && res.ok) {
          const json = (await res.json()) as { items?: StockSearchResultItem[] };
          setAShareHits(Array.isArray(json.items) ? json.items : []);
          setActiveIdx(0);
        }
      } catch {
        if (!cancelled) setAShareHits([]);
      } finally {
        if (!cancelled) setLoadingA(false);
      }
    }, 160);

    return () => {
      cancelled = true;
      cancelAnimationFrame(startRaf);
      clearTimeout(timer);
    };
  }, [open, query]);

  const staticActions = useMemo<PaletteCandidate[]>(
    () => [
      {
        id: 'act-trade',
        kind: 'ACTION',
        title: '前往工作区：量化交易台 (Trade Desk)',
        subtitle: '多周期分时/K线 · 实时盘口 · 五模机构下单',
        badge: '工作区',
        badgeCls: 'bg-sky-500/20 text-sky-200',
        action: { type: 'WORKSPACE', tab: 'trade' },
      },
      {
        id: 'act-radar',
        kind: 'ACTION',
        title: '前往工作区：A股资金雷达 (Capital Radar)',
        subtitle: '48行业极坐标流向 · 暗盘潜伏 · 国家队底仓',
        badge: '工作区',
        badgeCls: 'bg-sky-500/20 text-sky-200',
        action: { type: 'WORKSPACE', tab: 'radar' },
      },
      {
        id: 'act-strategy',
        kind: 'ACTION',
        title: '前往工作区：策略与风控实验室 (Strategy Lab)',
        subtitle: '6簇策略配权 · 条件回测 · 相关性矩阵 · ML校准',
        badge: '工作区',
        badgeCls: 'bg-emerald-500/20 text-emerald-200',
        action: { type: 'WORKSPACE', tab: 'strategy' },
      },
      {
        id: 'act-blotter',
        kind: 'ACTION',
        title: '前往工作区：OMS 账单与回合复盘 (Blotter)',
        subtitle: 'Round-Trip 回合胜率 · R倍数分布 · 逐笔审计',
        badge: '工作区',
        badgeCls: 'bg-amber-500/20 text-amber-200',
        action: { type: 'WORKSPACE', tab: 'blotter' },
      },
      {
        id: 'act-theme',
        kind: 'ACTION',
        title: `切换终端主题：当前 ${theme === 'obsidian' ? 'Obsidian Pro 深曜' : 'Bloomberg Amber 琥珀'}`,
        subtitle: '在 Obsidian 曜石黑 与 Bloomberg 经典琥珀间一键切换',
        badge: '外观',
        badgeCls: 'bg-amber-500/20 text-amber-200',
        action: { type: 'TOGGLE_THEME' },
      },
      {
        id: 'act-density',
        kind: 'ACTION',
        title: `切换看盘密度：当前 ${density === 'normal' ? '标准分析模式' : '紧凑专业模式'}`,
        subtitle: '调整信息排版留白与高密度看盘视野',
        badge: '视图',
        badgeCls: 'bg-white/[0.08] text-slate-200',
        action: { type: 'TOGGLE_DENSITY' },
      },
      {
        id: 'act-brief',
        kind: 'ACTION',
        title: '打开大盘宏观简报 (Wall Street Macro Brief)',
        subtitle: '查看 A股情绪温度、国家队动态与全球宏观风向',
        badge: '研报',
        badgeCls: 'bg-purple-500/20 text-purple-200',
        action: { type: 'OPEN_BRIEF' },
      },
      {
        id: 'act-refresh',
        kind: 'ACTION',
        title: '立即强制同步全市场行情与持仓账本',
        subtitle: '刷新 A股 + 7 大海外市场实盘数据',
        badge: '同步',
        badgeCls: 'bg-sky-500/20 text-sky-200',
        action: { type: 'REFRESH_ALL' },
      },
    ],
    [theme, density]
  );

  const globalAssetsPool = useMemo(() => {
    const map = new Map<
      string,
      { market: AllMarketTabId; symbol: string; name: string; category: string; price?: number }
    >();
    for (const spec of GLOBAL_INSTRUMENTS) {
      map.set(`${spec.market}:${spec.symbol}`, {
        market: spec.market,
        symbol: spec.symbol,
        name: spec.name,
        category: spec.category,
      });
    }
    if (globalFeeds) {
      for (const mkt of Object.keys(globalFeeds.assets) as Exclude<AllMarketTabId, 'A'>[]) {
        for (const a of globalFeeds.assets[mkt] ?? []) {
          map.set(`${mkt}:${a.symbol}`, {
            market: mkt,
            symbol: a.symbol,
            name: a.name,
            category: a.category,
            price: a.price,
          });
        }
      }
    }
    return Array.from(map.values());
  }, [globalFeeds]);

  const candidates = useMemo<PaletteCandidate[]>(() => {
    const raw = query.trim();
    const isCommandMode = raw.startsWith('>');
    const cleanQ = (isCommandMode ? raw.slice(1) : raw).trim().toLowerCase();

    if (!cleanQ) {
      return [
        ...staticActions.slice(0, 6),
        ...globalAssetsPool.slice(0, 4).map((g) => ({
          id: `g-${g.market}-${g.symbol}`,
          kind: 'GLOBAL' as const,
          title: `${g.name} (${g.symbol})`,
          subtitle: `${GLOBAL_MARKET_META[g.market as Exclude<AllMarketTabId, 'A'>].shortLabel} · ${g.category}`,
          badge: g.market,
          badgeCls: 'bg-purple-500/20 text-purple-200',
          action: { type: 'TRADE_SYMBOL' as const, market: g.market, symbol: g.symbol },
        })),
      ];
    }

    const out: PaletteCandidate[] = [];

    for (const st of aShareHits) {
      out.push({
        id: `a-${st.tsCode}`,
        kind: 'ASHARE',
        title: `${st.name} (${st.tsCode})`,
        subtitle: `${st.marketLabel}${st.pinYin ? ` · ${st.pinYin}` : ''} · Enter 直达交易台 / 点击研判看F10`,
        badge: 'A股',
        badgeCls: 'bg-red-500/20 text-red-200',
        action: { type: 'TRADE_SYMBOL', market: 'A', symbol: st.tsCode },
        altAction: { type: 'DEEP_STOCK', tsCode: st.tsCode },
      });
    }

    if (!isCommandMode) {
      const matchedGlobals = globalAssetsPool
        .filter(
          (g) =>
            g.symbol.toLowerCase().includes(cleanQ) ||
            g.name.toLowerCase().includes(cleanQ) ||
            g.category.toLowerCase().includes(cleanQ)
        )
        .slice(0, 8);
      for (const g of matchedGlobals) {
        out.push({
          id: `g-${g.market}-${g.symbol}`,
          kind: 'GLOBAL',
          title: `${g.name} (${g.symbol})`,
          subtitle: `${GLOBAL_MARKET_META[g.market as Exclude<AllMarketTabId, 'A'>].shortLabel} · ${g.category}${
            typeof g.price === 'number' && Number.isFinite(g.price) && g.price > 0
              ? ` · 现价 ${g.price < 1 ? g.price.toFixed(4) : g.price.toFixed(2)}`
              : ''
          }`,
          badge: g.market,
          badgeCls: 'bg-sky-500/20 text-sky-200',
          action: { type: 'TRADE_SYMBOL', market: g.market, symbol: g.symbol },
        });
      }
    }

    const matchedActions = staticActions.filter(
      (a) =>
        a.title.toLowerCase().includes(cleanQ) ||
        a.subtitle.toLowerCase().includes(cleanQ) ||
        a.badge.toLowerCase().includes(cleanQ)
    );
    out.push(...matchedActions);

    return out;
  }, [query, aShareHits, globalAssetsPool, staticActions]);

  if (!open || typeof document === 'undefined') return null;

  const safeIdx = Math.max(0, Math.min(candidates.length - 1, activeIdx));

  return createPortal(
    <div
      onClick={onClose}
      className="vfx-modal-backdrop fixed inset-0 z-[100] flex items-start justify-center bg-black/70 px-4 pt-[11vh] backdrop-blur-sm"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="全局键盘精灵与命令面板"
        onClick={(e) => e.stopPropagation()}
        className="vfx-modal-enter w-full max-w-2xl overflow-hidden rounded-2xl border border-sky-400/35 bg-[#0a0f18]/98 shadow-2xl"
      >
        {/* Search Input Bar */}
        <div className="flex items-center gap-2.5 border-b border-white/[0.08] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-sky-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (candidates.length > 0) {
                  setActiveIdx((i) => (i + 1) % candidates.length);
                }
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (candidates.length > 0) {
                  setActiveIdx((i) => (i - 1 + candidates.length) % candidates.length);
                }
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const picked = candidates[safeIdx];
                if (!picked) return;
                if (e.shiftKey && picked.altAction) {
                  onExecute(picked.altAction);
                } else {
                  onExecute(picked.action);
                }
                onClose();
              }
            }}
            placeholder="键盘精灵：输入股票代码/拼音/美股/币种（如 600519、AAPL、BTC）或 > 命令..."
            className="flex-1 bg-transparent font-mono text-sm text-white placeholder:font-sans placeholder:text-slate-500 focus:outline-none"
          />
          {loadingA && <Loader2 className="h-4 w-4 animate-spin text-amber-400" />}
          <kbd className="hidden rounded border border-white/[0.12] bg-white/[0.05] px-1.5 py-0.5 font-mono text-[11px] text-slate-400 sm:inline">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭命令面板"
            className="rounded-lg p-1 text-slate-400 hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Results */}
        <div className="max-h-[400px] overflow-y-auto p-2">
          {candidates.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              {loadingA ? '正在全市场实时检索...' : '未找到匹配的标的或命令，试试 600519 / NVDA / BTC'}
            </div>
          ) : (
            <div className="space-y-1">
              {candidates.map((item, idx) => {
                const isActive = idx === safeIdx;
                return (
                  <div
                    key={item.id}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => {
                      onExecute(item.action);
                      onClose();
                    }}
                    className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-xs transition ${
                      isActive
                        ? 'bg-sky-500/20 ring-1 ring-sky-400/50'
                        : 'hover:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${item.badgeCls}`}
                      >
                        {item.kind === 'ASHARE' ? (
                          <Zap className="h-3.5 w-3.5" />
                        ) : item.kind === 'GLOBAL' ? (
                          <Activity className="h-3.5 w-3.5" />
                        ) : item.id === 'act-theme' ? (
                          <Palette className="h-3.5 w-3.5" />
                        ) : item.id === 'act-refresh' ? (
                          <RefreshCw className="h-3.5 w-3.5" />
                        ) : item.id === 'act-strategy' ? (
                          <Layers className="h-3.5 w-3.5" />
                        ) : item.id === 'act-blotter' ? (
                          <FileSpreadsheet className="h-3.5 w-3.5" />
                        ) : item.id === 'act-trade' ? (
                          <Bot className="h-3.5 w-3.5" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-bold text-white">{item.title}</div>
                        <div className="truncate text-[11px] text-slate-400">{item.subtitle}</div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {item.altAction && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onExecute(item.altAction!);
                            onClose();
                          }}
                          className="rounded border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
                        >
                          深度研判
                        </button>
                      )}
                      <span className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${item.badgeCls}`}>
                        {item.badge}
                      </span>
                      {isActive && <ArrowRight className="h-3.5 w-3.5 text-sky-300" />}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Shortcut Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] bg-[#070b12] px-4 py-2 text-[11px] text-slate-400">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <Command className="h-3 w-3 text-sky-400" />
              <span>Ctrl+K / 任意键呼出</span>
            </span>
            <span>↑↓ 选择</span>
            <span>Enter 交易</span>
            <span>Shift+Enter A股深度研判</span>
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            8 MARKETS LIVE TELEMETRY
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}
