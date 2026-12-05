# A股资金雷达 · 华尔街 7 市场机构级量化终端 (`a-share-capital-radar`)

面向 **华尔街 7 大市场（A 股 / 美股 / 日股 / 韩股 / 台股 / 全球期货 / 虚拟币永续）统一量化模拟操盘** 与 **A 股深度资金博弈追踪（国家队 / 龙虎榜游资基因 / 主力暗盘）** 的一体化桌面级机构终端（**Obsidian Pro v2**）。

基于 **Next.js 16.4.6 + React 19 + TypeScript + Tailwind CSS v4 + TradingView `lightweight-charts` v5** 构建，**无需配置任何付费 API Key，克隆即用**。

> **合规与真实数据声明**
> 1. **100% 真实实时行情与严禁造假**：所有股价、五档盘口、逐笔成交、多周期 K 线、48 行业资金流、龙虎榜席位、ETF 真实份额与永续资金费率均直连公开财经/交易所接口；无实时样本时直接显示 `--` 或诚实空态，**严禁伪造报价、模拟兜底数字或虚假预测曲线**。
> 2. **纯本地模拟账本**：所有模拟交易、持仓与复盘流水均以原子锁持久化在本地 `data/` 目录（已加入 `.gitignore`），**不连接任何真实券商或真实资金账户，不构成任何投资建议**。

---

## 核心亮点（对标 Bloomberg / Binance Pro / 国内 QMT 终端）

| 模块 | 核心能力 |
| :--- | :--- |
| **1. 量化交易台 (`trade`，默认首屏)** | **7 市场统一四栏专业执行舱**：左栏带火花线与星标置顶的全市场扫盘标的池；中栏 F10 估值摘要 + **TradingView v5 多周期 K 线**（保持用户手动缩放视野 + `B/S/T+/T-` 锚点 + 实时挂单预览线 + 快捷键 `B` 买/`S` 卖/`F` 大视野/`Esc` 重置）；中右栏 **`分屏 \| 盘口 \| 逐笔`** 实时五档 DOM 盘口（GPU `scaleX` 深度条脉动 + 点选价位直填限价 + 一键 `T卖/T买`）；右栏 **`市价 / 限价 / 止盈损 (Bracket) / 追踪 (Trailing Stop) / TWAP`** 五模下单票，内置 **ATR 智能填价**、**实时 R:R 盈亏比条**、**A 股 T+1 可卖/锁仓条** 与 **海外强平安全缓冲条**。 |
| **华尔街稳健风控 & 手工/AI 持仓隔离** | 机构安全杠杆上限（美/日/韩/台股票 `≤ 3.0x`、期货 `≤ 4.0x`、加密主力 `≤ 5.0x`、高波动自动压降 `≤ 2.0x`）+ `1.8×~2.5× ATR` 自适应止损 + `1.5R` 阶梯保本与追踪止盈防卖飞；持仓严格标记 `owner: 'AI' \| 'MANUAL'`，**手工开仓默认受保护，AI 严禁对其自动止损、止盈或减仓**，支持一键 `[转人工]` / `[交AI]` 与在线调整 SL/TP/追踪回撤。 |
| **2. 资金雷达 (`radar`)** | **48 行业 SVG Sankey 流光主航道 + Finviz 风格全市场面积热力图**、**国家队季报底仓 + 12 只宽基 ETF 实时脉冲**、**龙虎榜席位基因穿透**（机构净买 / 一线游资 / 量化高频 / 拉萨散户席位自动定性）、**三路共振池**、**华尔街首席宏观展望**、**暗盘潜伏 60 日爆发基因雷达**。 |
| **3. 策略实验室 (`strategy`)** | **A 股 + 海外 6 市场全覆盖的 12 因子行业中性化 Alpha 截面诊断**（MAD 去极值 + 行业中性 Z-Score + 滚动 Rank ICIR + Pre-Trade TCA 门控 + 相关性防同源 `ρ ≤ 0.72` + 单行业敞口 `≤ 35%`）+ 90/180/250 日无未来函数回测 + **Walk-Forward 样本内外验证** + 水下回撤曲线 + **N×N 持仓相关性矩阵** + **VectorBT 风格 2D 参数高原扫描**（详见 [docs/STRATEGY_FACTORS.md](./docs/STRATEGY_FACTORS.md)）。 |
| **4. OMS 账单与回合复盘 (`blotter`)** | 默认 **回合复盘（Round-Trip）** + 逐笔流水双视图：自动配对开平仓回合，展示 **R 倍数分布直方图**、**策略簇胜率/盈亏因子/期望矩阵**、**MFE/MAE 抓肉效率**、佣金与滑点磨损；**点击任意历史回合弹出带 B/S 标注与入离场逻辑的交互式 K 线复盘弹窗**，支持 CSV 导出、盈亏日历与 VaR 风险审计。 |

---

## 系统全景架构

```mermaid
flowchart TD
    Nav["顶栏 4 大机构工作区<br/>量化交易台 (trade · 默认首屏) | 资金雷达 (radar) | 策略实验室 (strategy) | OMS账单 (blotter)"]
    Nav --> T["量化交易台<br/>7市场四栏执行舱 · DOM五档盘口/逐笔 · TradingView v5 K线 · 5模下单票(含追踪止损) · ATR智能填价 · R:R条"]
    Nav --> R["资金雷达<br/>6指数+24全球风向 · 华尔街宏观展望 · 48行业Sankey/热力图 · 国家队/龙虎榜/主力三路共振 · 12宽基ETF"]
    Nav --> S["策略实验室<br/>4策略簇配权 · A股+海外12因子截面诊断 · Walk-Forward回测 · 相关性矩阵 · 2D参数高原扫描"]
    Nav --> B["OMS 账单与回合复盘<br/>Round-Trip回合配对 · R倍数分布 · MFE/MAE抓肉率 · 交互式K线B/S复盘弹窗 · VaR压测与审计"]
    S -.可选高速计算桥接.-> Py["quant-engine/ (可选 Python FastAPI Sidecar)<br/>VectorBT 扫描 · NautilusTrader / MiniQMT 适配器骨架"]
```

---

## 真实数据源覆盖全表

| 市场 / 维度 | 真实上游公开数据源 | 拉取内容 |
| :--- | :--- | :--- |
| A 股行情 / 盘口 / 资金流 | 腾讯财经 (`qt.gtimg.cn`)、东方财富 (`push2` / `push2his` / `push2ex` / `datacenter-web`)、新浪资金流、上交所 (`query.sse.com.cn`) | 实时股价、真实五档盘口与逐笔成交、多周期 K 线、48 行业主力净流、暗盘潜伏、龙虎榜席位明细、ETF 真实申赎份额 |
| 盘中快讯与排雷 | 东方财富 / 财联社盘中快讯 (`/api/market/news`) | 突发利空排雷否决 + 利好催化标注 |
| 美股 / 日股 / 韩股 / 台股 | Yahoo Finance、TradingView Scanner、台湾证交所 TWSE、新浪美股 | 多周期 OHLCV K 线、90s 动态异动选股池、`^VIX`、`^TNX` 10Y 美债、主要股指 |
| 全球期货与外汇 | TradingView Futures Scanner、新浪外盘期货、Yahoo 期货主连、新浪汇率 | 实时保证金折算 CNY、富时 A50、股指/贵金属/能源/农产品多空因子 |
| 虚拟币永续 | OKX 公开行情、L2 盘口、逐笔、K 线与资金费率 API | 全网 USDT 永续实时扫描、L2 深度盘口与逐笔成交、8 小时资金费率真结算 |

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

Windows 用户也可直接双击根目录的 [`启动A股资金雷达.bat`](./启动A股资金雷达.bat)，自动检测 Node 环境、安装依赖并拉起浏览器。

### 可选配置（非必需）
复制 [`.env.example`](./.env.example) 为 `.env.local`（已被 `.gitignore` 忽略，绝不会泄露到 Git）：
- `QUANT_ENGINE_URL`：可选指向本地运行的 Python [`quant-engine/`](./quant-engine/README.md) FastAPI Sidecar（不配置时自动使用内置 TypeScript 量化与参数扫描引擎）。
- `TUSHARE_TOKEN`：可选，仅在需要额外同步历史季报数据时配置；日常看盘与模拟交易**完全不需要**。

---

## 研发验证与质量门禁

```powershell
# 运行量化内核单元测试 (Vitest)
npm test

# TypeScript 严格类型检查
npx tsc --noEmit

# ESLint 代码规范检查（React 19 编译器规则 0 告警）
npm run lint

# 生产构建检查
npm run build
```

---

## 核心目录结构

```text
src/
├── app/
│   ├── globals.css                     # Obsidian Pro v2 高对比度主题 Token 与 60fps 微动效
│   ├── page.tsx                        # 终端入口页
│   └── api/
│       ├── cache/clear/route.ts        # 全盘缓存与模拟账本重置接口
│       ├── config/route.ts             # 本地阈值与配置接口
│       ├── etf/{aggregate,detail,realtime,shares}/route.ts
│       ├── holdings/{history,route,sync}/route.ts
│       ├── market/{flow,ipo,kline,long-trajectory,news,orderbook,quant-pool,quotes,search,sector-detail,stealth,trajectory}/route.ts
│       ├── paper/{audit,autopilot,backtest,cleared-track,correlation,evolution,global,learning-journal,param-sweep,preopen-plan,route,trade}/route.ts
│       └── trace/{ladder,sector,stock}/route.ts
├── components/
│   ├── MonitorTerminal.tsx             # 主控终端（默认量化交易台、4 大工作区、分层轮询）
│   ├── QuantTradingWorkspace.tsx       # 7 市场统一四栏专业交易台（5模下单/ATR填价/R:R/T+1/强平条）
│   ├── QuantChartCanvas.tsx            # TradingView v5 K线（缩放视野保持）/ 净值 / 水下回撤图
│   ├── OrderbookLadderPanel.tsx        # 真实五档 DOM 盘口 + 逐笔成交 + 一键 T卖/T买
│   ├── StrategyLabWorkspace.tsx        # 策略矩阵、A股+海外12因子截面诊断、回测、相关性矩阵与 2D 扫描
│   ├── OmsBlotterWorkspace.tsx         # 回合复盘 (Round-Trip) + 逐笔台账 + 交互式 K 线复盘弹窗
│   ├── CapitalResonancePanel.tsx       # 国家队 × 龙虎榜 × 主力三路共振意图面板
│   ├── WallStreetOutlookCard.tsx       # 华尔街首席多空情景与风控展望卡
│   ├── MarketHeatmapCard.tsx           # Finviz 风格全市场面积热力图
│   └── ...                             # 行业 Sankey、龙虎榜、暗盘潜伏、个股深度诊股弹窗等
└── lib/
    ├── quant-alpha-engine.ts           # 12 因子中性化 Alpha、Rank ICIR、TCA、ATR 风控与杠杆上限内核
    ├── round-trip-analytics.ts         # Round-Trip 回合配对、MFE/MAE 抓肉率与策略簇期望矩阵
    ├── capital-intelligence.ts         # 龙虎榜席位基因、国家队意图与华尔街宏观推演引擎
    ├── paper-trading.ts / quant-trader.ts
    ├── global-paper-trading.ts / global-quant-trader.ts
    ├── backtest-engine.ts / strategy-evolution.ts / quant-guardrails.ts
    └── __tests__/quant-core.test.ts    # Vitest 核心量化与风控单元测试
quant-engine/                           # 可选 Python FastAPI / VectorBT / NautilusTrader / MiniQMT 桥接骨架
design-system/a-share-capital-radar/MASTER.md  # Obsidian Pro v2 设计规范主文档
docs/STRATEGY_FACTORS.md                # 策略因子字典与进化审计日志
AGENTS.md                               # 项目架构与工程开发铁律
```

---

## 免责声明

本项目仅供个人量化研究、数据可视化与模拟盘演练学习使用。所有行情与资金流数据均来自公开网络接口，可能存在延迟或上游限流；任何策略评分、回测结果或模拟盈亏均**不构成真实投资建议**，使用者应自行承担投资决策风险。
