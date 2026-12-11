# A股资金雷达 · 华尔街 8 市场机构级量化终端 (`a-share-capital-radar`)

面向 **华尔街 8 大市场（A 股 / 港股 / 美股 / 日股 / 韩股 / 台股 / 全球期货 / 虚拟币永续）统一量化模拟操盘** 与 **A 股深度资金博弈追踪（国家队 / 龙虎榜游资基因 / 主力暗盘）** 的一体化桌面级机构终端（**QUANTUM RADAR v6.0 · Hybrid Citadel Holo Fusion**）。

基于 **Next.js 16.4.6 + React 19 + TypeScript + Tailwind CSS v4 + TradingView `lightweight-charts` v5** 构建，**无需配置任何付费 API Key，克隆即用**。

> **合规与真实数据声明**
> 1. **100% 真实实时行情与严禁造假**：所有股价、五档盘口、逐笔成交、多周期 K 线、全行业资金流、龙虎榜席位、ETF 真实份额、F10 财报指标与永续资金费率均直连公开财经/交易所接口；无实时样本时直接显示 `--` 或诚实空态，**严禁伪造报价、模拟兜底数字或虚假预测曲线**；全站 3D 星核、概率扇锥、信号三角与因子热力矩阵亦 **100% 由实盘数据计算驱动**。
> 2. **纯本地模拟账本与多租户访客沙箱**：本机访问（`localhost` / `127.0.0.1`）读写本地 `data/` 目录；局域网/手机访客通过 `src/proxy.ts` 自动分配 `qr_uid` HttpOnly Cookie 并隔离至 `data/users/<qr_uid>/` 独立沙箱，互不串数据且禁止修改主机共享配置；核心模拟账本、ML 模型与自进化档案可随 Git 跨电脑同步（`config.json`、`users/` 及临时缓存仍被 `.gitignore` 严格排除），**不连接任何真实券商或真实资金账户，不构成任何投资建议**。

---

## 核心亮点（QUANTUM RADAR v6.0 · 对标机构自营终端）

| 模块 | 核心能力 |
| :--- | :--- |
| **1. 量化交易台 (`trade`，默认首屏)** | **8 市场统一智能驾驶舱 (`HoloHeroStage`) + 四栏执行workbench**：顶部金库面板总览 8 市场联合净值、资金配置条、负载/夏普双圆环、**组合净敞口 / 总杠杆 / 35% 行业集中度红线矩阵**与 **磷光面积净值曲线 + 脉冲信标**；下方四栏集成：`HoloWatchlistRail`（含`高成长 / 估值 / 主力抢筹`等快速筛选）、`HoloAnalysisStage`（**TradingView v5 多周期 K 线** + **F10 财报与估值剖析** + **11 射线蒙特卡洛 7 日波动扇锥** + **`SIGNAL DECIDER` 三顶点向量平衡三角** + **五维因子风控雷达**）、`OrderbookLadderPanel`（**激光前沿 DOM 盘口** + 大单逐笔脉冲 + 做 T 快挂）与 `HoloOrderTicket`（**市价 / 限价 / 止盈损 / 追踪 / TWAP** 五模下单票 + 持仓金额/股数直显）。 |
| **华尔街稳健风控 & 24h 服务端守护** | 机构安全杠杆上限（美/日/韩/台/港股票 `≤ 3.0x`、期货 `≤ 4.0x`、加密主力 `≤ 5.0x`、高波动自动压降 `≤ 2.0x`）+ `1.8×~2.5× ATR` 自适应止损 + `1.5R` 阶梯保本与追踪止盈防卖飞；支持切换 **服务端后台 24h 守护巡检 (`/api/paper/server-daemon`)**，关闭浏览器标签后在本地 Node 服务存活期仍可持续自动盯盘；人工开仓严格标记 `owner: 'MANUAL'` 受保护，AI 严禁越权平仓。 |
| **2. 资金雷达 (`radar`)** | 收敛为 3 个无冗余频道：**`星图与榜单`**（[SectorCapitalRadarCanvas](./src/components/SectorCapitalRadarCanvas.tsx) **3D 透视旋转粒子球 `SIGNAL SHELL` + 贝塞尔突触激光连线**，支持切换全市场面积热力图与成分股下钻）、**`5日轮动与连板`**、**`国家队与宽基ETF`**；顶部配以 `HeaderIndicesStrip` 与 `CapitalSignalBar`（**双极能量对撞条** + 市场情绪温度计）。 |
| **3. 策略实验室 (`strategy`)** | **A 股 + 海外 7 市场全覆盖的 12 因子截面诊断 + 12 因子神经激活发光热力矩阵**（实盘多空头部标的 × 12 因子 `Z-Score` 实时热力方格与净 Alpha 悬浮读数）+ 6 策略簇配权与 3 套一键模板 + **Walk-Forward Ridge Alpha & Triple-Barrier ML 模型训练 (`/api/paper/train`)** + 90/180/250 日无未来函数回测（含高盈利/高成长等条件选股规则）+ Walk-Forward 样本内外验证 + 相关性矩阵与 2D 参数高原扫描 + `QuantLearningJournalCard` 自进化复盘日志（详见 [docs/STRATEGY_FACTORS.md](./docs/STRATEGY_FACTORS.md)）。 |
| **4. OMS 账单与回合复盘 (`blotter`)** | **6+6 并置「组合净值曲线 × 84 日交易盈亏日历热力矩阵 (`PnlCalendarHeatmap`)」** + 默认 **回合复盘（Round-Trip）**与逐笔流水切换：展示 **R 倍数分布**、**策略簇胜率/期望矩阵**、**MFE/MAE 抓肉效率**、点击历史回合弹出带 `B/S` 锚点K线复盘弹窗，以及 **VaR 与极端黑天鹅压力测试审计**、CSV 导出。 |
| **全局快捷键、多币种、业绩排雷与 H5 适配** | `Ctrl+K` 全局命令面板 (`CommandPaletteModal`)、Bloomberg 琥珀主题与高密度视图切换、8 市场原生币种（人民币+A股两融 / 港币 / 美元 / 日元 / 韩元 / 新台币）、业绩报告与利好/利空公告排雷墙 (`EarningsCatalystPanel`)、价格异动预警抽屉 (`PriceAlertDrawer`)、顶部实盘滚动行情带 (`LiveTickerTape`)、底部持仓`卡片 / 矩阵表`双视图 (`HoloBottomAnalyticsRow`)，以及完整移动端 H5 响应式布局。 |

---

## 系统全景架构

```mermaid
flowchart TD
    Nav["顶栏 4 大工作区 + Ctrl+K 命令面板<br/>量化交易台 (trade · 默认) | 资金雷达 (radar) | 策略实验室 (strategy) | OMS账单 (blotter)"]
    Nav --> T["量化交易台 (QuantTradingWorkspace)<br/>Hero金库(8市场+35%红线矩阵+磷光曲线) · K线/财报/11射线波动锥/三顶点平衡三角 · 激光DOM盘口 · 五模下单票"]
    Nav --> R["资金雷达 (MonitorTerminal)<br/>指数广度 · 双极对撞能量条 · 3D粒子球星图/热力图 · 5日轮动连板 · 国家队三路共振 & 12宽基ETF"]
    Nav --> S["策略实验室 (StrategyLabWorkspace)<br/>6策略簇 & 模板 · 12因子神经激活热力矩阵 · Walk-Forward ML训练 · 条件回测 · 参数高原扫描"]
    Nav --> B["OMS 账单 (OmsBlotterWorkspace)<br/>Round-Trip回合复盘 · 84日盈亏热力日历 · 交互式K线B/S复盘弹窗 · 黑天鹅压测 & VaR审计"]
    Nav -.后台守护.-> D["服务端 24h 守护引擎 (server-autopilot.ts)<br/>/api/paper/server-daemon 定时巡检与风控"]
    S -.可选高速计算桥接.-> Py["quant-engine/ (可选 Python FastAPI Sidecar)<br/>研究级参数扫描 · 仅纸面，无券商连接"]
```

---

## 真实数据源覆盖全表（8 大市场）

| 市场 / 维度 | 真实上游公开数据源 | 拉取内容 |
| :--- | :--- | :--- |
| A 股行情 / 盘口 / 资金流 / 财报 | 腾讯财经 (`qt.gtimg.cn` / `web.ifzq.gtimg.cn`)、东方财富 (`push2` / `push2his` / `push2ex` / `datacenter-web`)、新浪资金流 (`MoneyFlow`)、上交所 (`query.sse.com.cn`) | 实时股价、五档 DOM 盘口与逐笔成交（腾讯兜底）、多周期 K 线、全行业资金流、龙虎榜席位、F10 财务估值与业绩预告/排雷、ETF 真实申赎份额 |
| 盘中快讯与排雷 | 东方财富 / 财联社盘中快讯 (`/api/market/news`、`/api/market/earnings-catalyst`) | 突发利空排雷否决 + 业绩预增/预亏与利好催化标注 |
| 港股 / 美股 / 日股 / 韩股 / 台股 | 新浪财经 (`hq.sinajs.cn` / `US_MinKService`)、腾讯港股 (`web.ifzq.gtimg.cn`)、Naver Finance（日/韩分批直连）、台湾证交所 TWSE/OTC (`.TW`/`.TWO`)、Yahoo Finance、TradingView Scanner | 国内直连秒级现价、多周期 OHLCV K 线、动态异动选股池、`^VIX`、`^TNX` 10Y 美债、主要股指与实时汇率折算 |
| 全球期货与外汇 | 新浪外盘期货 (`hf_*`)、新浪汇率、TradingView Futures Scanner、Yahoo 期货主连 | 实时保证金折算 CNY、富时 A50、股指/贵金属/能源/农产品多空因子 |
| 虚拟币永续 | OKX + Gate.io 全链路公开 API（行情、热币池、L2 盘口、逐笔、全周期 K 线与资金费率） | 全网 USDT 永续实时扫描（OKX 超时自动无缝切换 Gate.io）、L2 深度盘口与逐笔成交、8 小时资金费率真结算 |

---

## 快速开始（克隆即用，无需 API Key）

需要 **Node.js 20+**（推荐 20 LTS 或 22 LTS）：

```bash
# 1. 克隆仓库
git clone https://github.com/<your-username>/a-share-capital-radar.git
cd a-share-capital-radar

# 2. 安装依赖
npm install

# 3. 启动本地开发终端（默认 http://localhost:3000）
npm run dev
```

### Windows 一键启动器（零输入双脚本）
Windows 用户可直接双击根目录对应的 `.bat` 脚本（纯 7-bit ASCII + CRLF 格式，零终端交互输入，彻底杜绝 `cmd.exe` 编码闪退）：
- **[`启动A股资金雷达-生产极速版.bat`](./启动A股资金雷达-生产极速版.bat)**（日常盯盘推荐）：自动重启 `3000` 端口旧进程，通过 [`scripts/dev-banner.mjs`](./scripts/dev-banner.mjs) 检测 `.next/BUILD_ID` 新鲜度，源码有改动时自动增量 `npm run build`，随后秒开 **`npm run start`** 并自动打开浏览器。
- **[`启动A股资金雷达-开发热更新版.bat`](./启动A股资金雷达-开发热更新版.bat)**（改代码调试专用）：自动清理 `3000` 端口与 `.next\dev\lock` 后启动 **`npm run dev`**（支持热更新）。
- 终端横幅自动过滤 `198.18.*` / `Meta` / `Clash` / `TUN` 虚拟网卡，仅展示真实局域网访问地址（同网段手机/他人访问自动进入独立访客沙箱）。

### 可选配置（非必需）
复制 [`.env.example`](./.env.example) 为 `.env.local`（已被 `.gitignore` 忽略，绝不会泄露到 Git）：
- `QUANT_ENGINE_URL`：可选指向本地运行的 Python [`quant-engine/`](./quant-engine/README.md) FastAPI Sidecar（不配置时自动使用内置 TypeScript 量化与参数扫描引擎）。
- `TUSHARE_TOKEN`：可选，仅在需要额外同步历史季报数据时配置；日常看盘与模拟交易**完全不需要**。
- `QR_OWNER_KEY`：**无需手工配置**——首次执行 `npm run dev` / `npm run start` / 任一 `.bat` 时，[`scripts/dev-banner.mjs`](./scripts/dev-banner.mjs) 会自动生成 24 位随机密钥写入 `.env.local`，并在启动横幅打印一次性认领链接（形如 `http://localhost:3000/?ownerKey=...`）。用**本机浏览器打开该链接一次**即写入 HttpOnly Cookie（有效期 1 年），此后本机即为主机身份；未认领时本机也会降级为独立访客沙箱。

> **为什么必须有主机密钥**：服务端无法直接读取 TCP 对端地址，未配置密钥时只能依据 `Host` / `X-Forwarded-For` 判定请求是否来自本机，而同网段任意设备都可伪造这两个请求头冒充主机（清空账本、改写策略参数）。配置密钥后，凡未携带合法 `qr_owner` Cookie 的请求**一律按访客沙箱处理**，伪造请求头不再有效。**严禁手工置空该变量或改成固定弱口令**；若需轮换，删除 `.env.local` 后重启重新生成并重新认领即可。

---

## 研发验证与质量门禁

Windows PowerShell 5.1 请使用 `; if ($?) { ... }` 串联命令：

```powershell
# 运行量化内核单元测试 (Vitest)
npm test

# 全链路质量门禁（单测 -> TS严格类型检查 -> ESLint -> 生产构建）
npm test; if ($?) { npx tsc --noEmit }; if ($?) { npm run lint }; if ($?) { npm run build }
```

---

## 核心目录结构

```text
src/
├── app/
│   ├── globals.css                     # QUANTUM RADAR 视觉 Token (.v5-hud-panel / .v6-laser-* / Bloomberg 主题 / 60fps动效)
│   ├── page.tsx                        # 终端入口页
│   └── api/
│       ├── cache/clear/route.ts        # 全盘缓存与模拟账本重置接口
│       ├── config/route.ts             # 本地阈值与配置接口
│       ├── etf/{aggregate,detail,realtime,shares}/route.ts
│       ├── holdings/{history,route,sync}/route.ts
│       ├── market/{earnings-catalyst,financials,flow,ipo,kline,long-trajectory,news,orderbook,quant-pool,quotes,search,sector-detail,stealth,trajectory,unlocks}/route.ts
│       ├── paper/{audit,autopilot,backtest,cleared-track,correlation,evolution,global,global/autopilot,learning-journal,param-sweep,preopen-plan,route,server-daemon,trade,train}/route.ts
│       └── trace/{ladder,sector,stock}/route.ts
├── components/
│   ├── MonitorTerminal.tsx             # 主控终端（4 大工作区、CommandPalette、服务端守护状态、分层轮询）
│   ├── QuantTradingWorkspace.tsx       # 8 市场统一专业交易台主容器
│   ├── HoloHeroStage.tsx               # 顶部 Portfolio Vault 金库、8 市场瓷砖、35%集中度红线矩阵与磷光净值曲线
│   ├── HoloWatchlistRail.tsx           # 扫盘筛选边栏（高盈利高成长 / 低吸 / 主力 / 置顶与火花线）
│   ├── HoloAnalysisStage.tsx           # TradingView v5 K线、F10 财报剖析、11射线蒙特卡洛锥、信号三角与五维因子雷达
│   ├── HoloOrderTicket.tsx             # 五模机构下单台（ATR自动填价、持仓股数/金额联动、Pre-Trade 门控）
│   ├── HoloBottomAnalyticsRow.tsx      # 底部持仓/委托/风控控制台（卡片 & 矩阵表双视图）
│   ├── OrderbookLadderPanel.tsx        # 激光前沿 DOM 五档盘口 + 逐笔成交脉冲 + 做 T 价差快挂
│   ├── SectorParticleFlowCard.tsx      # 板块资金舞台容器（切换星图雷达 / 全市场面积热力图）
│   ├── SectorSankeyFlowStage.tsx       # 雷达下栏资金温度计、TOP 5 净流排行与全板块可折叠矩阵
│   ├── SectorCapitalRadarCanvas.tsx    # 3D 斐波那契粒子球星核 + 贝塞尔突触激光流光 Canvas 引擎
│   ├── CapitalSignalBar.tsx            # 4档资金拆解、国家队双极能量对撞条与市场情绪温度计
│   ├── StrategyLabWorkspace.tsx        # 6策略簇配权、12因子神经激活发光热力矩阵、ML训练、Walk-Forward回测与2D扫描
│   ├── OmsBlotterWorkspace.tsx         # 回合复盘 (Round-Trip)、逐笔台账与 VaR/黑天鹅审计
│   ├── PnlCalendarHeatmap.tsx          # 12 周（84 日）交易盈亏日历热力矩阵
│   ├── LiveTickerTape.tsx / CommandPaletteModal.tsx / PriceAlertDrawer.tsx / TerminalStatusFooter.tsx
│   └── ...                             # 国家队三路共振、5日轮动连板、暗盘潜伏、个股深度诊股弹窗等
├── proxy.ts                            # 多租户访客沙箱 Cookie 签发、反代回环校验与生产请求日志
└── lib/
    ├── tenant-context.ts / tenant-route.ts  # AsyncLocalStorage 多租户隔离、ownerOnly 守卫与 GET no-store 注入
    ├── quant-alpha-engine.ts           # 12 因子中性化 Alpha、Rank ICIR、TCA、ATR 自适应止损与杠杆上限
    ├── portfolio-telemetry.ts          # 组合敞口与35%集中度矩阵、五维因子雷达、84日日历、价格预警与夏普工具
    ├── plain-signal-translator.ts      # 11 射线蒙特卡洛波动锥、3 顶点信号平衡三角、大白话信号与温度计推演
    ├── quant-ml-trainer.ts             # Walk-Forward Ridge Alpha & Triple-Barrier Meta-Labeling 训练引擎
    ├── server-autopilot.ts             # 后台 24h 守护定时巡检引擎
    ├── round-trip-analytics.ts         # Round-Trip 回合配对、MFE/MAE 抓肉率与策略簇期望矩阵
    ├── capital-intelligence.ts         # 龙虎榜席位基因、国家队意图与华尔街宏观推演
    ├── global-markets.ts / global-market-feeds.ts / global-paper-trading.ts / global-quant-trader.ts
    ├── paper-trading.ts / quant-trader.ts / backtest-engine.ts / strategy-evolution.ts / quant-guardrails.ts
    └── stat-arb-engine.ts / portfolio-optimizer.ts / feature-store.ts / execution-adapter.ts
scripts/dev-banner.mjs                  # 终端 TrueColor ASCII 横幅 + 生产构建新鲜度检查 + 虚拟网卡过滤
启动A股资金雷达-生产极速版.bat           # Windows 一键生产启动脚本（自动增量构建 + next start）
启动A股资金雷达-开发热更新版.bat         # Windows 一键开发启动脚本（热更新 next dev）
quant-engine/                           # 可选 Python FastAPI 研究 sidecar（参数扫描，无券商连接）
design-system/a-share-capital-radar/MASTER.md  # QUANTUM RADAR v6.0 视觉与交互设计规范主文档
docs/STRATEGY_FACTORS.md                # 策略因子字典与进化审计日志（由 playbook/evolution JSON 自动同步）
AGENTS.md                               # 项目架构与工程开发铁律
```

---

## 桌面客户端（Windows PC）

机构做法是双轨：**执行/盯盘台用厚客户端**（Bloomberg Terminal、FlexTRADER、国内 QMT 均为本地客户端），
**研究与报表用 Web**。本项目因此保留网页端，同时提供 Electron 桌面壳，二者共用同一套本地数据与风控。

```powershell
npm run build      # 桌面端默认走 next start，需要生产构建
npm run desktop    # 打开常驻桌面窗口（127.0.0.1:3123，不抢 3000 端口）
npm run desktop:dev     # 改代码时用：next dev + DevTools
npm run desktop:smoke   # 无窗口自检：起服务 → /api/health → 退出码 0
```

- 能力：单实例、托盘常驻、窗口置顶盯盘、`Ctrl+Alt+R` 全局唤起、开机启动、后台不节流、崩溃自愈。
- 安全：桌面端只监听 `127.0.0.1`，主机身份仍靠 `.env.local` 的 `QR_OWNER_KEY` 认领，**没有跳过鉴权的旁路**。
- 详见 [docs/DESKTOP_APP.md](docs/DESKTOP_APP.md)，实施计划见 [docs/DESKTOP_APP_PLAN.md](docs/DESKTOP_APP_PLAN.md)。

## 工程与运维

**提交前全检**（Windows PowerShell 5.1 语法，`&&` / `||` 不可用，统一用 `; if ($?) { ... }` 串联；`npm run build` 前须先停掉占用 `.next` 与 `3000` 端口的 `next start` / `next dev` 进程）：

```powershell
npm test; if ($?) { npx tsc --noEmit }; if ($?) { npm run lint }; if ($?) { npm run build }
```

**CI（[`.github/workflows/ci.yml`](./.github/workflows/ci.yml)）**：每次 `push` / `pull_request` 在 `ubuntu-latest`（Node 22）上按同一顺序执行「单测 → `tsc --noEmit` → ESLint → `next build`」，任一步失败即拦截，作为合入前的自动化质量门禁（与本地全检双保险）。

**Docker（[`Dockerfile`](./Dockerfile) / [`.dockerignore`](./.dockerignore)）**：多阶段构建（deps → build → runner），最终以 `next start -p 3000 -H 0.0.0.0` 暴露 `3000` 端口，用于在任意装好 Docker 的机器上复现与本地一致的生产运行环境。注意本项目 `next.config.ts` **未启用** `output: 'standalone'`，镜像采用「`.next` + 生产依赖」的常规方案；`data/` 不入镜像，需持久化时以卷挂载（`-v radar-data:/app/data`）。

**数据分层（入库 / 不入库）**：跨机同步的核心状态（`data/paper-account.json`、`data/global-paper-accounts.json`、`data/strategy-playbook.json`、`data/strategy-evolution.json`、`data/quant-models.json`、`data/auto-learning-state.json`、`data/quant-learning-log.json`）继续入库；而 `data/cache/`（如 3.5MB 的 `data/cache/a-share-daily-l2.json` 日线 L2 缓存）、`data/trade-audit*.jsonl`、`data/*.lock`、`data/.locks/`、`data/industry-map.json`、`data/sse-shares-history.json` 属**运行时可再生文件**，已被 `.gitignore` 排除并移出 Git 索引（磁盘文件保留），避免大文件与逐次变动的状态污染仓库历史。

**审计日志分片**：交易审计日志按自然月分片写入 `data/trade-audit-YYYYMM.jsonl`，每行带 `seq` + `prevHash` + `sha256` 哈希链，**永不截断**；链头锚点写在 `data/audit-head.json`，使「删除末尾若干行 / 删除整个最新分片」也能被发现。`GET /api/paper/audit?verify=1` 可校验链完整性（返回 `integrity.ok` / `anchored` / 首个断链位置）。忽略规则 `data/trade-audit*.jsonl`、`data/audit-head.json` 已覆盖，均不入库。

更多日常运维细则（数据分层、日志位置、重置与依赖升级）见 [`docs/OPERATIONS.md`](./docs/OPERATIONS.md)。

---

## 免责声明

本项目仅供个人量化研究、数据可视化与模拟盘演练学习使用。所有行情与资金流数据均来自公开网络接口，可能存在延迟或上游限流；任何策略评分、回测结果或模拟盈亏均**不构成真实投资建议**，使用者应自行承担投资决策风险。
