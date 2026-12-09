# Design System Master File — QUANTUM RADAR v6.0 (Hybrid Citadel Holo Fusion)

> **Project:** A-Share Capital Radar & 8-Market Wall Street Quant Terminal
> **Version:** QUANTUM RADAR v6.0 (Obsidian Foundation + Precision Titanium HUD & Real-Data Holo VFX)
> **Updated:** 2026-12-09
> **Design Dials:** Contrast 9/10 (High-Clarity Institutional) | Motion 7/10 (60fps Real-Data Canvas/Laser VFX, Reduced-Motion Safe) | Density 9/10 (Zero-Clipping Pro Trading Desk)

---

## 1. Color System & Semantic Decoupling

### Core Surfaces & Themes

| Role | Hex / RGBA | CSS Variable / Utility |
|------|------------|------------------------|
| Canvas Background | `#05070B` | `--background` / `.hud-grid-bg` |
| Panel / Card Surface | `#0B0F17` | `--surface-card` / `.bd-card` |
| Titanium HUD Panel (Primary v5/v6) | `#0F1623` → `#080C14` + corner brackets | `.v5-hud-panel` (`::before` Cyan / `::after` Amber brackets) |
| Elevated Modal / Hero | `#0E1420` → `#080C13` | `--surface-elevated` / `.bd-hero-frame` |
| Inset Slot / Input / Tab Well | `#080C13` | `--surface-inset` / `.bd-inset` |
| Hairline Border (Default) | `rgba(148, 163, 184, 0.14)` | `--border-subtle` |
| Active Focus Ring / Border | `rgba(56, 189, 248, 0.36)` | `--border-strong` |
| Bloomberg Amber Theme Override | `#060608` / `#F59E0B` accents | `html[data-theme="bloomberg"]` |
| Primary Foreground | `#F1F5F9` | `--foreground` |
| Muted Secondary Text | `#94A3B8` | `text-slate-400` |

### Strict Directional & PnL Color Decoupling

Never mix Long/Short order direction colors with Profit/Loss colors:

| Semantics | Color | Hex | Tailwind Class |
|-----------|-------|-----|----------------|
| **Profit / Gain / Up / Net Inflow** (A-Share Red) | Crimson Red | `#EF4444` / `#FB7185` | `text-red-400` / `bg-red-500/20` |
| **Loss / Drop / Down / Net Outflow** (A-Share Emerald) | Emerald Green | `#10B981` / `#34D399` | `text-emerald-400` / `bg-emerald-500/20` |
| **Order Side: BUY / LONG** | Steel Sky | `#38BDF8` | `text-sky-300` / `bg-sky-500/25` |
| **Order Side: SHORT** | Institutional Purple | `#A855F7` | `text-purple-300` / `bg-purple-500/25` |
| **Order Side: SELL (A-Share Close) / Warning / SL** | Bloomberg Amber | `#F59E0B` | `text-amber-300` / `bg-amber-500/20` |
| **Safe Cash / Neutral Baseline** | Neutral Slate | `#94A3B8` | `text-slate-300` |

---

## 2. Typography, Readability & Anti-Clipping Rules

- **UI Sans:** `Inter`, `"PingFang SC"`, `"Microsoft YaHei"`, system-ui (base `14px`, line-height `1.48`).
- **Minimum Readability Floor:** Do NOT use sub-`10px` (`text-[8px]` / `text-[9px]`) body or chip labels for Chinese copy. Use crisp `text-[11px]` or `text-xs` with natural wrapping (`flex-wrap`) so strategy tags (`高盈利高成长`, `主力抢筹`), risk guardrails, and sector names never truncate unreadable strings.
- **Numeric / Ticker Mono:** `JetBrains Mono`, ui-monospace — **every price, PnL, %, R-multiple, and timestamp MUST use `.font-mono.tabular-nums`** so live ticks never jitter horizontally.
- **Anti-Clipping Tiles:** Multi-market tiles in `HoloHeroStage` (`4×2` grid covering A/HK/US/JP/KR/TW/FUT/CRYPTO) MUST use `min-h-[92px] overflow-visible` inside non-clipped card containers.
- **Dynamic Price Precision:** Crypto / FX / low-price tickers MUST use smart precision (`fmtSmartPx` / `decimals`), never hardcoded `.toFixed(2)`.

---

## 3. Workspace Architecture (Zero Duplication & Zero-CLS Layout)

1. **Single Unified Top Bar:** 4 workspaces (`量化交易台 | 资金雷达 | 策略实验室 | OMS账单`) + `Ctrl+K` Command Palette + global search + macro brief + 24h daemon toggle + `LiveTickerTape` continuous ribbon. Never duplicate macro index strips inside sub-cards.
2. **Pro Execution Cockpit (`QuantTradingWorkspace`):**
   - **Hero (`HoloHeroStage`):** 8-market aggregated `PORTFOLIO VAULT` + live rolling asset counter (`LiveFlashNumber`) + multi-market allocation bar + Load/Sharpe circular rings + **Portfolio Exposure & 35% Sector Cap Matrix** + **Phosphor Area Vault Curve** + 4×2 market cards.
   - **4-Column Desk:** `HoloWatchlistRail` (left) | `HoloAnalysisStage` (`K线` + `财报/估值` + `量化参考`) | `OrderbookLadderPanel` (`分屏 | 盘口 | 逐笔`) | `HoloOrderTicket` (`市价/限价/止盈损/追踪/TWAP` + live held share/amount badges).
   - **Bottom Dock (`HoloBottomAnalyticsRow`):** Switchable `卡片 / 矩阵表` positions view, pending orders, and risk logs.
3. **Radar Workspace (`MonitorTerminal`):** Consolidated into 3 non-overlapping sub-tabs (`星图与榜单 | 5日轮动与连板 | 国家队与宽基ETF`). Area heatmap and polar sector radar share one toggle inside `SectorParticleFlowCard`.
4. **Strategy & Blotter Workspaces:** Strategy Lab combines 6 strategy sleeves, **12-Factor Neural Activation Matrix**, Walk-Forward ML trainer, and conditional backtest; OMS Blotter pairs live Equity Curve with the 84-day `PnlCalendarHeatmap` above Round-Trip & Audit views.
5. **Zero-CLS Skeletons & Portals:** All async sections reserve fixed heights; tooltips (`TermTip`) and modals render via `createPortal(..., document.body)`.

---

## 4. 60fps Motion & v6.0 Surgical Optical VFX Standards

All futuristic VFX follow **"Obsidian Text Floor + Luminous Data Focal Points"**: keep text containers dark/matte (`#060911` / `#080C13`) while confining optical shaders to telemetry visuals:

1. **Radar Core (`SectorCapitalRadarCanvas`):** 3D perspective Fibonacci particle sphere (`168` sphere vertices + `44` tilted orbital ring particles, `lighter` composite blend) whose rotation rate scales with real net flow amplitude, paired with glowing Bezier synaptic conduits and a high-contrast translucent readout plate. Must accept `paused` prop to freeze cleanly behind open modals.
2. **Bipolar Energy Collider (`CapitalSignalBar`):** `.v6-collider-seam` glowing focal seam separating crimson inflow vs emerald outflow gradients inside `BattleEnergyBar`.
3. **Vault Phosphor Curve (`HoloHeroStage`):** SVG `#v6VaultGlow` filter + dashed threshold baseline + pulsing `.v6-beacon-ring` endpoint beacon.
4. **Monte Carlo Cone & Vector Triangle (`HoloAnalysisStage -> 量化参考`):** `11` real ATR/20D quantile drift rays (`+1.95σ` to `-1.85σ`) with hover 3-point crosshair cursor + equilateral `SIGNAL DECIDER` barycentric equilibrium triangle (`资金 flow / 动量 trend / 风控 risk`).
5. **Laser DOM Depth Bars (`OrderbookLadderPanel`):** `.v6-laser-ask` (emerald right edge laser) and `.v6-laser-bid` (crimson right edge laser) + directional arrival sweeps (`.vfx-tape-flash-buy` / `sell` / `whale`).
6. **12-Factor Neural Matrix (`StrategyLabWorkspace`):** Deterministic Z-Score heatmap grid (`crossSectionalAlpha`) mapping live factor activation intensity without decorative randomness.
7. **Accessibility:** `@media (prefers-reduced-motion: reduce)` MUST disable `.v6-beacon-ring`, `.vfx-tape-flash-*`, `.vfx-panel-enter`, `.v4-ticker-track`, and Canvas animation loops.

---

## 5. Forbidden Anti-Patterns

- ❌ No decorative or ungrounded VFX — every 3D particle speed, cone ray, vector coordinate, and matrix cell MUST compute directly from real market/portfolio telemetry.
- ❌ No duplicate modules across tabs (never repeat macro strips, duplicate position cards, or multiple overlapping radar/heatmap cards).
- ❌ No native emojis as UI icons (use `lucide-react` SVGs exclusively).
- ❌ No US green-up / red-down color convention.
- ❌ No `Date.now()` / `new Date()` in Client Component render or `useState` initializers; no synchronous `setState` inside `useEffect` bodies.
- ❌ No fabricated fallback numbers or synthetic equity curves — show `--` when live data is unavailable.
