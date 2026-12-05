<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# 项目记忆与开发规范（A股资金雷达 & 华尔街 7 市场自营量化终端 · Obsidian Pro v2）

本项目是一个集 **华尔街 7 市场（A 股 / 美股 / 日股 / 韩股 / 台股 / 期货 / 虚拟币）统一量化交易台** 与 **A 股多维主力/国家队/暗盘潜伏实时追踪** 于一体的桌面级机构单页终端，基于 **Next.js 16.4.6**（开启 `cacheComponents` 与 Turbopack）、**React 19**、**TypeScript** 与 **Tailwind CSS v4** 构建。

> 说明：上方 `BEGIN/END nextjs-agent-rules` 区块由 Next.js 自动维护，请勿删除或修改。

---

## 一、常用命令与运行环境（Windows PowerShell 5.1）

- **安装依赖**：`npm install`
- **本地开发**：`npm run dev`
- **提交/交付前强制全检**：
  ```powershell
  npm test; if ($?) { npx tsc --noEmit }; if ($?) { npm run lint }; if ($?) { npm run build }
  ```
- **启动生产服务**：`npx next start -p 3000`
- **PowerShell 环境铁律**：
  1. Windows PowerShell 5.1 **不支持 `&&` 或 `||`**，串联命令统一使用 `; if ($?) { ... }`。
  2. 执行 `npm run build` 前**必须先停止**占用 `.next` 目录与 `3000` 端口的 `next start` / `next dev` 后台进程，防止文件锁死失败。
  3. **禁止随意启动服务**：`npm run dev`、`npx next start` 及 `启动A股资金雷达.bat` 仅在用户明确下达启动指令时方可执行。

---

## 二、核心目录与四大机构工作区速览

- **页面入口与顶栏主控**：[src/app/page.tsx](src/app/page.tsx)、[src/components/MonitorTerminal.tsx](src/components/MonitorTerminal.tsx)
  - 默认首屏直达 **工作区 1 — 量化交易台 (`trade`)**；顶栏收敛为高对比度机构单条导航 **`量化交易台 | 资金雷达 | 策略实验室 | OMS账单`** + 全局检索 + 宏观简报 + 实时心跳胶囊，无底部重复切换条。
  - 分层轮询：快通道盘中 `3s`/休市 `60s`，慢通道盘中 `30s`/休市 `120s`，以及开屏 `1s` 即检 + `30s` 全自动巡检 + `visibilitychange` 唤醒补检。
- **工作区 1 — 7 市场统一量化交易台 (`trade` -> `QuantTradingWorkspace.tsx` + `QuantChartCanvas.tsx` + `OrderbookLadderPanel.tsx`)**：
  - 已彻底移除冗余低效的 3D 粒子装饰舱，聚焦 Bloomberg / Binance Pro + 国内 QMT 融合四栏执行舱（支持热键 `B` 买/多、`S` 卖/空、`F` 大视野 K 线、`Esc` 重置）：
    - 左栏：带火花线与星标置顶的全市场扫盘标的池；
    - 中栏：F10 估值/主力摘要条 + TradingView `lightweight-charts` v5 多周期 K 线（`15m | 1h | 1d | 1w`）+ `B / S / T+ / T-` 锚点 + 实时挂单预览线 + 12 因子行业中性化信号透视；
    - 中右栏：**`分屏 | 盘口 | 逐笔`** 实时五档 DOM 盘口（GPU `scaleX` 深度条脉动 + 点选价位直填限价 + 一键 `T卖 / T买`）；
    - 右栏：**`市价 / 限价 / 止盈损 (Bracket) / 追踪止损 (Trailing Stop) / TWAP`** 五模机构下单台，内置 **ATR 智能填价**、**实时 R:R 盈亏比可视化条**、**A 股 T+1 可卖/锁仓进度条**、**海外强平安全缓冲条**、Pre-Trade GO/NO-GO 门控与成交光扫微动效。
- **工作区 2 — 资金雷达 (`radar`)**：内置四组紧凑子视图（`全景资金流向 & 暗盘潜伏` / `全市场面积热力图` / `连板天梯 · 5日轮动 & 全球风向` / `国家队季报底仓 & 12只宽基ETF`），并将 ETF 放量阈值调节收纳至雷达子条内。
- **工作区 3 — 策略实验室 (`strategy` -> `StrategyLabWorkspace.tsx`)**：
  - 4 大量化策略簇独立启停与配权、组合回撤熔断 Kill-Switch 与 Vol-Target 调节、90/180/250 日无未来函数回测 + Walk-Forward 样本内外验证 + 水下回撤曲线、持仓 N×N 相关性热力图、2D 参数高原扫描，以及 **A 股 + 海外 6 市场全覆盖的 12 因子实时截面诊断**。
- **工作区 4 — 统一 OMS 账单与回合复盘 (`blotter` -> `OmsBlotterWorkspace.tsx` + `src/lib/round-trip-analytics.ts`)**：
  - 默认展示 **回合复盘（Round-Trip）** 双视图（`回合复盘 | 逐笔流水 | 清仓逃顶追踪 | 盈亏日历与净值 | VaR 风险与审计`）：自动将开平仓流水配对为完整交易回合，输出 **R 倍数分布直方图**、**策略簇胜率/盈亏因子/期望矩阵**、**MFE/MAE 抓肉效率**、佣金与滑点侵蚀，支持**点击任意历史回合弹出带 B/S 标注的交互式 K 线复盘弹窗**及 CSV 导出。
- **后端核心量化内核与路由**：
  - 机构多因子与 ATR 风控内核：`src/lib/quant-alpha-engine.ts`（12 维量价+基本面因子、行业中性化 MAD+Z-Score、Rolling Rank ICIR、相关性防同源、Pre-Trade TCA、**`resolveInstitutionalLeverageCap` 机构杠杆上限**、**`computeAdaptiveExitLevels` 1.8×~2.5×ATR 自适应止损与 1.5R 阶梯保本**、**`evaluateTrailingStopTrigger` 移动追踪止盈**）；
  - 回合复盘分析内核：`src/lib/round-trip-analytics.ts`；
  - A 股 & 海外 OMS 引擎：`src/lib/paper-types.ts`、`src/lib/paper-trading.ts`、`src/lib/quant-trader.ts`、`src/lib/global-paper-types.ts`、`src/lib/global-paper-trading.ts`、`src/lib/global-quant-trader.ts`、`src/app/api/paper/{trade,global,autopilot,backtest,evolution,param-sweep,correlation}/route.ts`；
  - 核心量化单测：`src/lib/__tests__/quant-core.test.ts`。

---

## 三、开发与产品铁律（必须严格遵守）

### 1. 数据真实性、华尔街稳健风控与混合量化红线
- **严禁伪造报价、模拟兜底数字或无 K 线盲买（零合成数据铁律）**：无论是 AI 自动下单、人工委托还是前端图表/因子面板，严禁硬编码兜底指标或伪造折线；无实时样本时统一显示 `--` 与诚实空态。
- **华尔街稳健机构风控参数（禁止回退到高倍激进裸奔）**：
  - 机构杠杆上限：美/日/韩/台股票 `≤ 3.0x`、期货 `≤ 4.0x`、加密主力 `≤ 5.0x`（动态热点 `≤ 3.0x`），高波动（ATR ≥ 5.5%）自动压降至 `≤ 2.0x`（极端波动 `≤ 1.5x`）。
  - 止损与止盈纪律：统一采用 `1.8×~2.5× ATR` 波动率自适应止损（保证金硬止损 `-11%~-22%` 随杠杆缩放，严禁 `-6%` 过窄洗盘止损）；盈利达 `1.5R` 自动上移至保本+费用线并启动 ATR 追踪止盈防卖飞；最短软离场保护 `≥ 8` 分钟。
- **混合量化 OMS 权限与人工/AI 持仓严格隔离**：`POST /api/paper/trade` 与 `POST /api/paper/global` 支持 `MARKET / LIMIT / BRACKET / TRAILING_STOP / TWAP`、`MODIFY_POSITION_RISK`、`TOGGLE_POSITION_OWNER`、`CLOSE_POSITION`、`REVERSE_POSITION`、`FLATTEN_ALL`、`CANCEL_ORDER`。**人工下单开仓的持仓默认 `owner = 'MANUAL'`，AI 自动巡检严禁对其进行自动止损、止盈、减仓或换强平仓（仅尊重用户自设 Bracket SL/TP、Trailing Stop 与强平线）**；所有账本严格运行于纯本地 JSON 模拟账本，**严禁接入任何真实券商资金接口**。
- **页面关闭即停机 + 双文件锁持久化**：AI 自动巡检随前端页面生命周期运转；`data/paper-account.json` 与 `data/global-paper-accounts.json` 必须经 `withPaperAccountLock` / `withGlobalPaperLock` 串行互斥排队，先备份 `.bak.json` 再写 `.tmp` 原子重命名。

### 2. Next.js 16 与 React 19 渲染规范（零告警）
- **严禁在 `'use client'` 首屏渲染或 `useState(() => ...)` 初始化时调用 `Date.now()` / `new Date()`**：由于启用 `cacheComponents`，在渲染期调用会立即触发报错。所有倒计时、时间戳、动态交易时段判定统一初始化为静态字面量并在 `useEffect` / `requestAnimationFrame` 中更新。
- **禁止在 `useEffect` 内直接同步调用 `setState`**：遵守 `react-hooks/set-state-in-effect`，统一通过 `requestAnimationFrame` 延迟或事件/条件渲染；保持 ESLint 0 warning。

### 3. UI 视觉、方向解耦与 Obsidian Pro v2 铁律
- **色彩规范（详见 [design-system/a-share-capital-radar/MASTER.md](design-system/a-share-capital-radar/MASTER.md)）**：
  - 高对比度纯黑哑光工作台（`#05070B` 画布 / `#0B0F17` 面板 / `#080C13` 内嵌槽 / 1px 发丝边框），严禁霓虹大发光与粉蓝渐变标题。
  - **多空方向与盈亏红绿彻底解耦**：**做多/买涨 = 天蓝 (`sky`)**、**做空/买跌 = 紫曜 (`purple`)**；**盈亏与涨跌始终遵循中国惯例：红涨/赚 (`red-400`)、绿跌/亏 (`emerald-400`)**。
- **首屏零挤压（Zero-CLS）与交互零跳动**：核心区块数据返回前必须渲染等高骨架占位；工作区与表格筛选容器保持固定高度；动态报错与操作提示统一走悬浮 Toast，绝不挤入文档流。
- **零 Emoji 图标与 60fps 克制动效**：所有图标统一使用 `lucide-react`；所有动效仅使用 GPU 合成层属性（`transform` / `opacity` / 背景闪脉），严格遵守 `prefers-reduced-motion: reduce`。

### 4. 代码安全、进程启动与 Git 铁律（最高优先级）
- **严禁随意启动服务或后台进程（除非用户明确要求启动）**：未经用户在当前对话中明确下达「启动」「跑起来」「打开服务」等指令，**绝对禁止**擅自执行 `npm run dev`、`npx next start`、`启动A股资金雷达.bat` 或启动浏览器预览；开发完结后仅做 `npm test`、`npx tsc --noEmit`、`npm run lint`、`npm run build` 验证。
- 绝不向浏览器暴露 `Tushare Token`；
- **严禁自动执行 `git commit` 或 `git push`**：未经用户在当前对话明确下达提交/推送指令，所有工作区修改均保留未提交状态交付用户验收。
