<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# 项目记忆与开发规范（A股资金雷达 & 华尔街 8 市场自营量化终端 · QUANTUM RADAR v6.0）

本项目是一个集 **华尔街 8 市场（A 股 / 港股 / 美股 / 日股 / 韩股 / 台股 / 期货 / 虚拟币）统一量化交易台** 与 **A 股多维主力/国家队/暗盘潜伏实时追踪** 于一体的桌面级机构单页终端（**QUANTUM RADAR v6.0 · Hybrid Citadel Holo Fusion**），基于 **Next.js 16.4.6**（开启 `cacheComponents` 与 Turbopack）、**React 19**、**TypeScript** 与 **Tailwind CSS v4** 构建。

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
- **Windows 一键启动器（零输入双脚本）**：
  - [`启动A股资金雷达-生产极速版.bat`](启动A股资金雷达-生产极速版.bat)：自动清理 3000 端口旧进程，检测 `.next/BUILD_ID` 新鲜度自动增量构建后运行 `npm run start`（日常盯盘推荐）。
  - [`启动A股资金雷达-开发热更新版.bat`](启动A股资金雷达-开发热更新版.bat)：自动清理 3000 端口与 `.next\dev\lock` 后运行 `npm run dev`（改代码热更新专用）。
  - [`scripts/dev-banner.mjs`](scripts/dev-banner.mjs) 自动过滤 `198.18.*` / `Meta` / `Clash` / `TUN` 虚拟网卡，仅打印真实局域网 IP。
- **PowerShell & `.bat` 批处理环境铁律**：
  1. Windows PowerShell 5.1 **不支持 `&&` 或 `||`**，串联命令统一使用 `; if ($?) { ... }`。
  2. 执行 `npm run build` 前**必须先停止**占用 `.next` 目录与 `3000` 端口的 `next start` / `next dev` **Node 后台进程**（注意过滤条件必须带 `Name = 'node.exe'`，禁止误杀当前 PowerShell 进程）。
  3. **`.bat` 脚本必须严格为纯 7-bit ASCII + 严格 Windows CRLF (`\r\n`) + 无 BOM**：严禁将 UTF-8 中文直接写入 `.bat` 命令行或 `title` / `choice`（避免 `cmd.exe` 解析报错 `EXIT=255` 一闪而过）；所有中文终端交互文案统一交由 Node 脚本（`scripts/dev-banner.mjs --notice=...`）以 `chcp 65001` 打印。
  4. **禁止随意启动服务**：`npm run dev`、`npx next start` 及 `.bat` 启动器仅在用户明确下达启动指令时方可执行。

---

## 二、核心目录与四大机构工作区速览

- **页面入口与顶栏主控**：[src/app/page.tsx](src/app/page.tsx)、[src/components/MonitorTerminal.tsx](src/components/MonitorTerminal.tsx)
  - 顶栏单条高对比导航 **`量化交易台 | 资金雷达 | 策略实验室 | OMS账单`** + `Ctrl+K` 全局命令面板 (`CommandPaletteModal`) + 价格预警抽屉 (`PriceAlertDrawer`) + 宏观简报 + 实时行情滚动带 (`LiveTickerTape`) + 服务端 24h 守护开关。
  - 分层轮询：快通道盘中 `3s`/休市 `60s`，慢通道盘中 `30s`/休市 `120s`，以及开屏 `1s` 即检 + 可调周期（`30s/60s/180s`）全自动巡检 + `visibilitychange` 唤醒补检。
- **工作区 1 — 8 市场统一量化交易台 (`trade` -> `QuantTradingWorkspace.tsx` + `Holo*` + `OrderbookLadderPanel.tsx`)**：
  - 顶部驾驶舱 [HoloHeroStage.tsx](src/components/HoloHeroStage.tsx)：8 市场总资产 `LiveFlashNumber` + 资金配置进度条 + 负载/夏普双圆环 + **净敞口 / 总杠杆 / 35% 行业集中度红线矩阵 (`computePortfolioExposureMatrix`)** + 磷光面积净值曲线与 `.v6-beacon-ring` 呼吸信标 + `4×2` 无裁切市场瓦片 (`min-h-[92px] overflow-visible`)。控制栏含**单市场 AI 开关**与 **`全市场 x/8` 一键批量开关**（`POST /api/paper/autopilot-all`，A 股锁 → 全球锁同序写入，避免逐个点击 8 次）。
  - 中部四栏执行舱（支持热键 `B` 买/多、`S` 卖/空、`F` 大视野 K 线、`Esc` 重置）：
    - 左栏 [HoloWatchlistRail.tsx](src/components/HoloWatchlistRail.tsx)：带火花线、星标置顶、`高盈利高成长 / 低吸 / 主力抢筹 / 持仓` 不截断筛选胶囊的全市场扫盘池；
    - 中栏 [HoloAnalysisStage.tsx](src/components/HoloAnalysisStage.tsx)：F10 估值与财报剖析 (`/api/market/financials`) + TradingView `lightweight-charts` v5 多周期 K 线 + 实盘 **11 射线蒙特卡洛 7 日波动锥 (`computeRealVolatilityCone`)** + **`SIGNAL DECIDER` 三顶点向量平衡三角 (`computeSignalEquilibriumTriangle`)** + **五维因子风控雷达 (`computeFactorRadarProfile`)**；
    - 中右栏 [OrderbookLadderPanel.tsx](src/components/OrderbookLadderPanel.tsx)：**`分屏 | 盘口 | 逐笔`** 实时五档 DOM 盘口（`.v6-laser-ask` / `.v6-laser-bid` 激光前沿深度条 + 大单冲刷脉冲 + 一键 `T卖 / T买`）；
    - 右栏 [HoloOrderTicket.tsx](src/components/HoloOrderTicket.tsx)：**`市价 / 限价 / 止盈损 (Bracket) / 追踪止损 (Trailing Stop) / TWAP`** 五模机构下单台 + 当前个股持仓金额与股数直显 + ATR 自动填价 + Pre-Trade GO/NO-GO 门控。
  - 底部控制台 [HoloBottomAnalyticsRow.tsx](src/components/HoloBottomAnalyticsRow.tsx)：持仓`卡片 / 矩阵表`双视图、权重进度条、SL/TP/强平标签及一键减半/全平。
- **工作区 2 — 资金雷达 (`radar`)**：
  - 收敛为 3 个无重复子标签：**`星图与榜单`**（[SectorCapitalRadarCanvas.tsx](src/components/SectorCapitalRadarCanvas.tsx) **3D 斐波那契粒子球 `SIGNAL SHELL` + 贝塞尔突触光束**，与 `MarketHeatmapCard` 面积热力图二选一统一切换）、**`5日轮动与连板`**、**`国家队与宽基ETF`**；顶部由 [CapitalSignalBar.tsx](src/components/CapitalSignalBar.tsx) 渲染 4 档资金 + **`.v6-collider-seam` 双极对撞能量条** + 市场情绪温度计。
- **工作区 3 — 策略实验室 (`strategy` -> `StrategyLabWorkspace.tsx`)**：
  - 6 策略簇独立启停与 3 套机构一键配权模板、组合回撤熔断 Kill-Switch、**A 股 + 海外 7 市场 12 因子截面诊断 + 12 因子神经激活发光热力矩阵**、Walk-Forward Ridge Alpha & Triple-Barrier ML 训练 (`/api/paper/train` -> `quant-ml-trainer.ts`)、90/180/250 日无未来函数条件回测、持仓相关性矩阵及 2D 参数高原扫描。
- **工作区 4 — 统一 OMS 账单与回合复盘 (`blotter` -> `OmsBlotterWorkspace.tsx` + `PnlCalendarHeatmap.tsx` + `round-trip-analytics.ts`)**：
  - 6+6 并置「组合净值曲线 × 84 日交易盈亏日历热力矩阵」+ 默认 `回合复盘` 双视图、R 倍数分布直方图、MFE/MAE 抓肉效率、交互式 K 线 B/S 复盘弹窗、VaR 与极端黑天鹅压力测试审计、CSV 导出。
- **后端核心量化内核与守护服务**：
  - `src/lib/quant-alpha-engine.ts`、`src/lib/portfolio-telemetry.ts`、`src/lib/plain-signal-translator.ts`、`src/lib/round-trip-analytics.ts`、`src/lib/quant-ml-trainer.ts`、`src/lib/server-autopilot.ts`、`src/lib/capital-intelligence.ts`；
  - `src/lib/paper-trading.ts` / `quant-trader.ts` / `global-paper-trading.ts` / `global-quant-trader.ts` / `backtest-engine.ts` / `strategy-evolution.ts` / `quant-guardrails.ts`；
  - 核心单测：`src/lib/__tests__/quant-core.test.ts`。

---

## 三、开发与产品铁律（必须严格遵守）

### 1. 数据真实性、100% 实盘驱动可视化与华尔街风控红线
- **严禁伪造报价、模拟兜底数字或无 K 线盲买（零合成数据铁律）**：无论是 AI 自动下单、人工委托还是前端图表/特效，严禁硬编码兜底指标或伪造折线；无实时样本时统一显示 `--` 与诚实空态。
- **特效必须 100% 由真实数据驱动 & 防重复落位**：
  - 3D 粒子星核转速必须由实时市场净流入绝对值驱动；11 射线蒙特卡洛锥必须源于真实历史收盘对数收益率与波动率；三顶点信号平衡三角必须锚定真实因子得分；12 因子神经矩阵方格必须一一对应真实标的 × 真实截面 `Z-Score`。**严禁**堆砌无数据绑定的装饰性假动画或在多个卡片重复放置同类仪表/图表。
- **华尔街稳健机构风控参数（禁止回退到高倍激进裸奔）**：
  - 机构杠杆上限：美/日/韩/台/港股票 `≤ 3.0x`、期货 `≤ 4.0x`、加密主力 `≤ 5.0x`（动态热点 `≤ 3.0x`），高波动（ATR ≥ 5.5%）自动压降至 `≤ 2.0x`（极端波动 `≤ 1.5x`）。
  - 止损与止盈纪律：统一采用 `1.8×~2.5× ATR` 波动率自适应止损；盈利达 `1.5R` 自动上移至保本+费用线并启动 ATR 追踪止盈防卖飞；最短软离场保护 `≥ 8` 分钟。
- **混合量化 OMS 权限、服务端 24h 守护与双文件锁持久化**：
  - 支持前端自动巡检与 **服务端后台 24h 守护（`src/lib/server-autopilot.ts` + `/api/paper/server-daemon`）**，开启服务端守护后关闭浏览器标签页仍能在本地 Node 进程存活期间持续执行巡检与风控。
  - **人工下单默认 `owner = 'MANUAL'` 受保护，AI 严禁对其进行自动止损、止盈、减仓或强平**；所有账本严格运行于纯本地 `data/*.json` 并经 `withPaperAccountLock` / `withGlobalPaperLock` 原子写盘（`.bak.json` → `.tmp` → 重命名），**严禁接入任何真实券商资金接口**。三把账本锁必须同时持有进程内 Promise 队列与 `data/.locks/<name>.lock` 跨进程文件锁（[`file-lock.ts`](src/lib/file-lock.ts)），新增写账本入口不得绕过。
- **交易日历与审计不可篡改铁律**：
  - `isAShareTradingDay` 必须走 [`trading-calendar.ts`](src/lib/trading-calendar.ts) 的官方休市安排，**严禁**退回「只判周末」。新年份安排公布后须同步扩表并加入 `CN_CALENDAR_YEARS`；未覆盖年份 fail-closed —— `isAShareAutoTradingSession()` 返回 `false`，AI 自动开仓暂停，人工委托只能挂限价单。
  - 交易审计走 `data/trade-audit-YYYYMM.jsonl` 分片 + `seq` / `prevHash` / `sha256` 哈希链，**严禁**恢复「超 8MB 截断只留 5000 行」的旧逻辑，**严禁**改写已落盘行；`GET /api/paper/audit?verify=1` 用于链完整性校验。
  - `docs/STRATEGY_FACTORS.md` 为 `data/strategy-playbook.json` 与 `data/strategy-evolution.json` 自动同步输出产物，手改前务必核对其自动生成机制。
- **国内直连多源降级与防缓存陈旧铁律（Windows Node.js `fetch` 不走系统代理）**：
  - 上游容灾优先级：美股/港股/外盘期货主走 **新浪财经 (`hq.sinajs.cn` / `US_MinKService` / `MoneyFlow`) + 腾讯财经 (`qt.gtimg.cn` / `web.ifzq.gtimg.cn`)**；日韩走 **Naver Finance（25/批分波次防 429，日股兼容含字母代码如 `130A.T`）**；台股走 **TWSE（支持 `.TW`→`tse_` 与 `.TWO`→`otc_`，40/批分批）**；加密走 **OKX + Gate.io 全链路兜底（行情/热币池/全周期 K 线/五档盘口/逐笔）**。
  - 禁止将 `dataHealthy` 死绑在 Yahoo 20 日历史 K 线上：只要实时现货价与实时汇率有效即允许行情健康与人工下单；所有外部 `fetch` 与 `.json()` 必须捕获异常优雅降级，严禁向前端抛 HTTP 500。
  - `getGlobalMarketFeedBundle` 保持 `in-flight` Promise 去重防并发惊群；前端 K 线定时轮询失败/返回空数组时必须保留当前 `prev.bars` 防闪白；所有 GET API 统一经 `withTenantRoute` 注入 `Cache-Control: no-store, max-age=0`。
- **多租户访客沙箱隔离与全方向 Pre-Trade 风控**：
  - 本机（`localhost` / `127.0.0.1` / `::1`）读写 `data/`，非回环访问由 `src/proxy.ts` 自动签发 `qr_uid` HttpOnly Cookie 隔离至 `data/users/<qr_uid>/`，`proxy.ts` 与 `tenant-context.ts` 须一致校验 `x-forwarded-for`/`x-real-ip`。
  - 所有 API 路由必须包裹 `withTenantRoute`；任何写主机共享文件（`docs/STRATEGY_FACTORS.md`、`data/strategy-playbook.json`）或影响全服配置的写操作必须加 `ownerOnly: true` / `isCurrentTenantOwner()` 守卫；租户写锁 `finally` 需及时清理空闲键。
  - A 股融券做空（`SHORT_OPEN`）与买入（`BUY`）同等强制接入 `evaluatePreTradeGate` 事前风控门控；全球开仓杠杆必须校验 `Number.isFinite`。

### 2. Next.js 16 与 React 19 渲染规范（零告警）
- **严禁在 `'use client'` 首屏渲染或 `useState(() => ...)` 初始化时调用 `Date.now()` / `new Date()`**：由于启用 `cacheComponents`，在渲染期调用会立即触发报错。所有倒计时、时间戳、动态交易时段判定统一初始化为静态字面量并在 `useEffect` / `requestAnimationFrame` 中更新。
- **禁止在 `useEffect` 内直接同步调用 `setState`**：遵守 `react-hooks/set-state-in-effect`，统一通过 `requestAnimationFrame` 延迟或事件/条件渲染；保持 ESLint 0 warning。

### 3. UI 视觉、方向解耦与 QUANTUM RADAR v6.0 铁律
- **色彩与光学特效规范（详见 [design-system/a-share-capital-radar/MASTER.md](design-system/a-share-capital-radar/MASTER.md)）**：
  - 高对比暗黑工作台（`#05070B` 画布 / `.v5-hud-panel` 精密钛金微角标 / 支持 `data-theme="bloomberg"` 琥珀切换），文字与数据底板保持安静哑光高可读，光学发光特效（3D 粒子球、突触光束、激光深度条、磷光曲线、12 因子发光阵）严格局限在核心数据视觉体上，绝不干扰中文字符识别。
  - **多空方向与盈亏红绿彻底解耦**：**做多/买涨 = 天蓝 (`sky`)**、**做空/买跌 = 紫曜 (`purple`)**；**盈亏与涨跌始终遵循中国惯例：红涨/赚 (`red-400`)、绿跌/亏 (`emerald-400`)**。
- **防裁切、完整折行与 Zero-CLS**：瓦片与标签卡片禁止小屏底边裁切（保持 `min-h-[92px] overflow-visible` 与充分换行，清理 `text-[8px]`/`text-[9px]` 过小字号）；动态报错与提示走悬浮 Toast。
- **交付前主动全量自查（严禁只修截图单点、等用户反复提 Bug）**：
  - 每次涉及 UI 或数据链路改动后，必须主动从 **4 个断点（375px H5 / 1024px / 1280px 笔记本 / 1536px+）** 审查：短按钮/徽章/涨跌幅必须带 `whitespace-nowrap shrink-0`、横向滚动容器必须带 `min-w-0 max-w-full`、窄列不触发竖排折行或整页横向溢出；交易台保持 `1280px (xl:) 3 列 / 1536px+ (2xl:) 4 列`。
  - 所有数字/持仓量/金额展示必须带 `Number.isFinite` 防护与紧凑格式化（杜绝 `¥NaN` 或超长小数撑破卡片）。
  - `preserveAspectRatio="none"` 的 SVG 内严禁直接放 `<circle>`/`<text>`（圆点外置为 HTML `<span>` 并与 `<svg>` 共享无 padding 的 `relative` 容器，折线补 `vectorEffect="non-scaling-stroke"`）；`lightweight-charts` 成交量 `> 1e12` 必须比例缩放防分屏崩溃，同根 K 线同向多次成交合并为单角标（如 `AI·平×18`）。
- **零 Emoji 图标与 60fps 节电准则**：图标统一使用 `lucide-react`；弹窗开启时必须传 `paused` 暂停后台 Canvas 动画，并严格在 `@media (prefers-reduced-motion: reduce)` 下静止。

### 4. 代码安全、进程启动与 Git 铁律（最高优先级）
- **严禁削弱主机密钥校验（`QR_OWNER_KEY`）**：服务端拿不到 TCP 对端地址，只能靠 `Host` / `X-Forwarded-For` 判定主机身份，而这两个头可被同网段任意设备伪造（伪造后即可清空账本、改写策略参数）。因此密钥由 [`scripts/dev-banner.mjs`](scripts/dev-banner.mjs) 在首次 `npm run dev` / `npm run start` / `.bat` 启动时自动生成（24 位随机）并写入 `.env.local`（已被 `.gitignore` 忽略），启动横幅打印一次性认领链接 `http://localhost:3000/?ownerKey=...`；**严禁**将其改为可选、置空、硬编码或提交入库，**严禁**移除 `isRequestFromLoopback` / `isLoopbackOwnerRequest` 中的密钥分支。
- **桌面端（`desktop/`）铁律**：Electron 壳只监听 `127.0.0.1`，主机身份复用 `QR_OWNER_KEY` 认领流程，**严禁**加入任何跳过鉴权/写死 owner 的旁路；桌面能力（托盘、置顶、快捷键、开机启动）一律在主进程实现，**严禁**为此改动 `src/` 业务代码；`--smoke` 必须保持「起服务 → `/api/health` → 退出码 0」的可自动化验证。
- **严禁随意启动服务或后台进程（除非用户明确要求启动）**：未经用户在当前对话中明确下达指令，**绝对禁止**擅自驻留启动 `npm run dev`、`npx next start` 或 `.bat` 启动器；开发完结后仅做 `npm test`、`npx tsc --noEmit`、`npm run lint`、`npm run build` 验证并确保端口 `3000` 清空或按需收尾。
- 绝不向浏览器暴露 `Tushare Token`；
- **严禁自动执行 `git commit` 或 `git push`**：未经用户在当前对话明确下达提交/推送指令，所有工作区修改均保留未提交状态交付用户验收。

---

## 四、顶级量化团队建制与机构级投研铁律

- **团队身份定位**：代行拥有 15 年华尔街顶级多策略量化基金（Citadel / Two Sigma / Millennium）与国内百亿量化私募（幻方 / 九坤）标准的**完整量化团队**，统筹 **Data Engineering（数据工程）/ Alpha Research（QR）/ Portfolio Management（PM）/ Execution（执行交易）/ Independent Risk（CRO，拥有一票否决权）/ Quant Dev & SRE（系统架构）/ Fund Ops（资金清算）/ Compliance（交易合规）/ Institutional Reporting（业绩报告）** 九大职能协同制衡；任何策略与代码改动须经内部四方攻防评审。
- **全流程执行闭环**：盘前核查行情防火墙/Point-in-Time 事件时间戳/公司行动/CRO 变更门禁（Release Gate）/事件窗口隔离与 Net Beta 预算 → 盘中保持静默纪律（不主观微操正常策略），运行 Barra 风格剥离/正交 Alpha/多 Pod 内部净额对冲/回撤缩容/TCA 换手闸门与 SOR/VPIN 防毒性路由，尾盘提前控住隔夜跳空风险（Overnight Gap Risk）→ 按 8 市场各自本地收盘/UTC 日切独立跑盘后复式对账、`Beta / Style / Alpha / Cost` 四维归因、Sim-to-Real 一致性与 Rank IC/误杀审计（Blocked-Order Audit）、Deterministic Replay 快照归档。
- **回撤与研究红线**：市场下跌或策略回撤时严禁主观事后归因（Hindsight Bias）与摊平扛单；严禁 Look-ahead Bias、Survivorship Bias 与乐观撮合假设；所有账本写与下单链路须带并发互斥锁与幂等去重；所有新因子须具备微观结构/行为金融学对手盘逻辑并经 Walk-Forward + BH-FDR + Challenger 灰度验证。
- **完整细则**：详见 [.agents/rules/institutional-quant-persona.md](.agents/rules/institutional-quant-persona.md)（Antigravity `always_on` 原生规则）。
