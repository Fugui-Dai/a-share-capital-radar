# Design System Master File — Obsidian Pro v2

> **Project:** A-Share Capital Radar & 7-Market Wall Street Quant Terminal
> **Version:** Obsidian Pro v2 (Bloomberg / Binance Pro / QMT Fusion)
> **Updated:** 2026-12-05
> **Design Dials:** Contrast 9/10 (High-Clarity Institutional) | Motion 5/10 (60fps GPU Micro-Pulse, Reduced-Motion Safe) | Density 9/10 (Pro Trading Desk)

---

## 1. Color System & Semantic Decoupling

### Core Surfaces

| Role | Hex / RGBA | CSS Variable / Utility |
|------|------------|------------------------|
| Canvas Background | `#05070B` | `--background` / `.hud-grid-bg` |
| Panel / Card Surface | `#0B0F17` | `--surface-card` / `.bd-card` |
| Elevated Modal / Hero | `#0E1420` → `#080C13` | `--surface-elevated` / `.bd-hero-frame` |
| Inset Slot / Input / Tab Well | `#080C13` | `--surface-inset` / `.bd-inset` |
| Hairline Border (Default) | `rgba(148, 163, 184, 0.14)` | `--border-subtle` |
| Active Focus Ring / Border | `rgba(56, 189, 248, 0.36)` | `--border-strong` |
| Primary Foreground | `#F1F5F9` | `--foreground` |
| Muted Secondary Text | `#94A3B8` | `text-slate-400` |

### Strict Directional & PnL Color Decoupling

Never mix Long/Short order direction colors with Profit/Loss colors:

| Semantics | Color | Hex | Tailwind Class |
|-----------|-------|-----|----------------|
| **Profit / Gain / Up / Net Inflow** (A-Share Red) | Crimson Red | `#EF4444` | `text-red-400` / `bg-red-500/20` |
| **Loss / Drop / Down / Net Outflow** (A-Share Emerald) | Emerald Green | `#10B981` | `text-emerald-400` / `bg-emerald-500/20` |
| **Order Side: BUY / LONG** | Steel Sky | `#38BDF8` | `text-sky-300` / `bg-sky-500/25` |
| **Order Side: SHORT** | Institutional Purple | `#A855F7` | `text-purple-300` / `bg-purple-500/25` |
| **Order Side: SELL (A-Share Close) / Warning / SL** | Bloomberg Amber | `#F59E0B` | `text-amber-300` / `bg-amber-500/20` |
| **Safe Cash / Neutral Baseline** | Neutral Slate | `#94A3B8` | `text-slate-300` |

---

## 2. Typography & Tabular Precision

- **UI Sans:** `Inter`, `"PingFang SC"`, `"Microsoft YaHei"`, system-ui (base `14px`, line-height `1.48`).
- **Numeric / Ticker Mono:** `JetBrains Mono`, ui-monospace — **every price, PnL, %, R-multiple, and timestamp MUST use `.font-mono.tabular-nums`** so live ticks never jitter horizontally.
- **Dynamic Price Precision:** Crypto / FX / low-price tickers MUST use smart precision (`fmtSmartPx` / `decimals`), never hardcoded `.toFixed(2)`.

---

## 3. Workspace Architecture & Zero-CLS Layout

1. **Single Unified Top Bar:** 4 workspaces (`量化交易台 | 资金雷达 | 策略实验室 | OMS账单`) + global search + macro brief + telemetry capsule. Default landing workspace is **`量化交易台`**. Never add duplicate bottom nav bars.
2. **4-Column Pro Execution Desk (`QuantTradingWorkspace`):**
   - Left (`col-span-3`): Scanner & pinned ticker pool with sparklines.
   - Center (`col-span-4`): F10 strip + TradingView `lightweight-charts` v5 multi-timeframe K-line (`15m | 1h | 1d | 1w`) + live order preview lines + 12-factor alpha inspector.
   - Center-Right (`col-span-2`): Live 5-level DOM Orderbook & Tape (`OrderbookLadderPanel`) with `scaleX` depth bars, spread bps, click-to-fill limit price, and intraday T+0 presets.
   - Right (`col-span-3`): 5-mode order ticket (`MARKET | LIMIT | BRACKET | TRAILING_STOP | TWAP`) with ATR auto-fill, live R:R risk-reward bar, A-share T+1 lock bar, Global liquidation safety buffer bar, and Pre-Trade GO/NO-GO gate.
3. **Round-Trip OMS Blotter (`OmsBlotterWorkspace`):** Default `回合复盘` view with R-multiple distribution histogram, strategy sleeve matrix, MFE/MAE capture efficiency, and click-to-open Portal K-line replay modal.
4. **Zero-CLS Skeletons & Portals:** All async sections reserve fixed heights; tooltips (`TermTip`) and modals render via `createPortal(..., document.body)`.

---

## 4. 60fps Motion & Charting Standards

- **GPU-Only Micro-Motion:**
  - `.vfx-panel-enter` (`190ms cubic-bezier(0.22, 1, 0.36, 1)`): workspace & view transitions.
  - `.vfx-modal-enter` / `.vfx-modal-backdrop` (`130ms~190ms`): crisp modal reveal without overshoot.
  - `.vfx-price-flash-up` / `.vfx-price-flash-down` (`560ms`): directional quote flash.
  - `.vfx-order-flash` (`620ms`): execution confirmation border sweep on the order ticket.
  - `.vfx-depth-bar` (`transform: scaleX`, `220ms`) & `.vfx-bar-fill` (`width`, `260ms`): smooth DOM & risk-bar updates.
- **Accessibility:** `@media (prefers-reduced-motion: reduce)` MUST disable all keyframe animations and transitions.

---

## 5. Forbidden Anti-Patterns

- ❌ No native emojis as UI icons (use `lucide-react` SVGs exclusively).
- ❌ No neon text-shadow glows, cyberpunk scanlines, or decorative 3D particle scenes in the trading flow.
- ❌ No US green-up / red-down color convention.
- ❌ No `Date.now()` / `new Date()` in Client Component render or `useState` initializers.
- ❌ No synchronous `setState` inside `useEffect` bodies.
- ❌ No fabricated fallback numbers or synthetic equity curves — show `--` when live data is unavailable.
