<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# 项目记忆与开发规范（A股国家队与主力博弈暨牛熊预判终端）

本项目是一个面向 A 股实盘监控、多维资金博弈追踪（国家队 / 机构聪明钱 / 量化高频资金行为 / 游资 / 散户）与牛熊周期/诱多筑底量化预判的桌面级单页分析终端，基于 **Next.js 16.4.6**（开启 `cacheComponents` 与 Turbopack）、**React 19**、**TypeScript** 与 **Tailwind CSS v4** 构建。

> 说明：上方 `BEGIN/END nextjs-agent-rules` 区块由 Next.js 自动维护，请勿删除或修改。

---

## 一、常用命令与运行环境（Windows PowerShell）

- **安装依赖**：`npm install`
- **本地开发**：`npm run dev`
- **提交/交付前强制全检**：
  ```powershell
  npx tsc --noEmit; if ($?) { npm run lint }; if ($?) { npm run build }
  ```
- **启动生产服务**：`npx next start -p 3000`
- **PowerShell 环境铁律**：
  1. PowerShell **不支持 `&&`**，串联命令统一使用 `; if ($?) { ... }`。
  2. 执行 `npm run build` 前**必须先停止**占用 `.next` 目录与 `3000` 端口的 `next start` / `next dev` 后台进程，防止文件锁死失败。

---

## 二、核心目录与架构速览

- **页面入口与主控**：[src/app/page.tsx](src/app/page.tsx)、[src/components/MonitorTerminal.tsx](src/components/MonitorTerminal.tsx)（主控编排 + 分层轮询：快通道 **盘中 `3s` / 休市 `60s`** 拉取 ETF 实时、48 行业/四维流、快讯异动、自选行情；慢通道 **盘中 `30s` / 休市 `120s`** 拉取长短轨迹、ETF 份额与聚合、打新日历）。
- **顶部行情与决策指挥舱**：
  - `GlobalStockSearch.tsx` & `WatchlistBar.tsx`：全 A 个股搜索与顶部自选价格栏。
  - `MarketIndicesOverlayCard.tsx`（导出 `HeaderIndicesStrip`）：首屏 6 列大盘指数分时脉冲卡（上证/深证/创业板/科创50/沪深300/中证1000）、全 A 涨跌宽度与可展开 12 项全球跨市场风向。
  - `CapitalSignalBar.tsx`：3 列资金攻防与仓位指挥舱（`主力攻防` 买vs卖、`国家队攻防` 买vs卖、`建议仓位` 成数 + 半凯利风控 + 10 格能量仪 + 全球四象限标签）与精简决策底栏（周期标签 + 诱多/诱空/筑底徽章 + 量化脉搏徽章 + 一句话操作指令 + `[?]` 技术拆解 + **`看详析 & 剧本`**）。
  - `WallStreetBriefModal.tsx`：华尔街首席研判弹窗，展示聪明钱/汪汪队/主线承接/量化高频四维侧写、12 资产跨市场四象限、**华尔街首席配置备忘录（20日波动率 / 动量Z值 / 半凯利100%配置桶）**、诱多/诱空/抄底验证、4 路预警触发器与次日多空剧本。
  - `TermTip.tsx`：基于 `createPortal(..., document.body)` 的暗色磨砂 `?` 术语科普浮窗。
- **Stage 1 轨迹对照与实时情报**：
  - `CapitalTrajectoryCard.tsx`：国家队 vs 主力多周期曲线（今日双线分时+早午盘拆解、20日 `★ 逆势护盘`、内置「查区间」自定义日期计算、两行稳态游标，以及可开关叠加的「ETF成交放量」与 `300/50 vs 500/1000` 梯队拆解）。
  - `IpoSpotlightCard.tsx`：**3 合 1** 实时情报卡（`异动` 虚拟滚动 / `电报` / `打新`）。
- **Stage 2 板块雷达与榜单共振**：
  - `SectorParticleFlowCard.tsx`：48 行业资金雷达（`资金雷达` 双向 Canvas 2D 贝塞尔粒子流、`面积热力图`、`5日轮动`、`五周期手法`），内嵌 `CapitalTraceCenter.tsx`（5 周期资金手法画像与趋势推演）；支持点击板块查看实时龙头/净买个股，并通过「查机构重仓」联动过滤下方季报重仓表（经由 `src/lib/sector-map.ts` 同义词映射）。
  - 右侧 `#sec-boards` 3 合 1 榜单卡：`MainForceBoardCard.tsx`（主力买卖）、`LhbBoardCard.tsx`（龙虎榜与席位）、`LadderTraceCard.tsx`（连板天梯与封板情绪）。
- **Stage 3 宽基监测与季报档案**：
  - `EtfDetailTable.tsx`、`EtfDetailDrawer.tsx`、`EtfSparkline.tsx`：12 只核心宽基 ETF 实时脉冲表与轻量侧边详情抽屉。
  - `IndustryDivergingHistogram.tsx`、`StructureDonutCard.tsx`、`HoldingsDetailTable.tsx`：季报行业增减持对称柱图、2×2 四宫格「持仓与资金结构」（内嵌 1Y/2Y/5Y/10Y 国家队总仓位水位曲线）与固定高度季报重仓明细表。
- **弹窗、量化决策引擎与后端 API**：
  - `StockDeepModal.tsx`：点击新闻/板块/榜单/持仓/已上市新股中的股票，**原地弹出** 20 日量价叠加、分时均线、60 日筹码、估值诊断与个股趋势推演，**不强行滚到底部**。
  - **量化预判与风控引擎**：`src/lib/quant-advisor.ts`（`MacroCyclePhase` 牛熊五段周期、`MarketTrapBottomEvaluation` 诱多/诱空洗盘/筑底识别、`evaluateQuantAlgoActivity` 量化高频收割/高切低侧写、`GlobalMacroSignal` 12 资产桥水四象限、`evaluateWallStreetRiskModel` 20日波动率Z值与半凯利上限、`ChiefMacroMemo` 资产配置桶、成数仓位建议、`WallStreetDeskBrief`、个股趋势推演）、`src/lib/caution-signal.ts`、`src/lib/market-sentiment.ts`、`src/lib/stock-valuation.ts`。
  - **后端 API 与持久化**：`src/app/api/{config,etf,holdings,market,trace}/**` 与 `src/lib/**`（含 `data/*.json` 本地缓存持久化）。

---

## 三、开发与产品铁律（必须遵守）

### 1. 数据真实性与量化预判口径（零造假红线）
- **严禁伪造或兜底假数据**：绝不允许生成模拟行情、固定假数字或恢复样本持仓兜底（`demo-data` 已删除）；若本地季报缓存缺失，直接展示真实空状态并引导用户同步东财真实季报。
- **量化结论必须可追溯至真实盘面因子（兼顾量化高频行为口径边界）**：所有牛熊阶段、诱多/诱空预警、抄底窗口、仓位成数与剧本推演（`quant-advisor.ts` / `caution-signal.ts`），必须严格由真实资金流、ETF 份额、指数偏离、涨跌停情绪与外盘因子推导，严禁写死虚假定性结论，并保留清晰触发阈值供回溯校验；同时注意公开行情与龙虎榜仅划分 `机构专用 / 北向资金 / 拉萨散户营 / 游资/营业部`，对**量化资金**的判断必须通过盘口异动、炸板率、五周期脉冲诱多、高切低轮动及大小盘剪刀差等可观测行为表达，**严禁捏造或伪造所谓“量化席位”接口字段**。
- **分时代理口径必须显式披露**：盘中上交所不公布实时 ETF 份额，因此「分时」模式下累积曲线为“5 分钟成交额按涨跌方向加权的盘中代理”，必须保留界面口径说明；日 K 及历史区间必须使用上交所真实份额 × 对应 ETF 每日真实收盘价计算（见 `src/app/api/market/trajectory/route.ts`）。
- **行业命名同义词一致性**：新浪 48 行业（如 `酿酒行业`、`水泥行业`）与东财季报 69 行业（如 `酒饮制造`、`非金属矿物制品`）存在分类差异，任何行业跳转/筛选必须经过 `src/lib/sector-map.ts` 映射，禁止粗暴截断字符串导致搜出空表。

### 2. 上游数据源与接口约束
- 东方财富 HTTPS `push2.eastmoney.com` 在本机环境容易断开连接，全站统一走已验证可用的实盘通道：
  - 日K与个股主力流：`http://push2his.eastmoney.com/...`
  - 板块与个股超大单 R0：`http://vip.stock.finance.sina.com.cn/...`
  - 实时股价与指数快照：`https://qt.gtimg.cn/...`
  - 十大流通股东/龙虎榜/大宗/两融：`https://datacenter-web.eastmoney.com/...`
  - 涨跌停与炸板情绪池：`https://push2ex.eastmoney.com/...`
  - 上交所 ETF 每日份额：`http://query.sse.com.cn/...`
- 新增接口必须具备容错超时（`AbortSignal.timeout` / 节假日回溯），严禁单个上游异常拖垮整页渲染。

### 3. Next.js 16 与 React 19 渲染规范
- **禁止在 `'use client'` 渲染期同步读取 `new Date()`**：由于启用了 `cacheComponents`，在客户端组件首屏渲染路径同步调用 `new Date()` 会触发 `blocking-prerender-current-time-client` 构建报错，所有当前时间判定与动态季度列表必须放进 `useEffect`（参见 `src/lib/ashare-time.ts` 的客户端用法）。
- **禁止在 `useEffect` 内同步调用 `setState`**：React 19 `eslint-plugin-react-hooks` 启用了 `react-hooks/set-state-in-effect` 检查。涉及 Portal（如 `TermTip.tsx`）或派生状态时，使用事件驱动或 `open && typeof document !== 'undefined'` 条件渲染，严禁写出 `useEffect(() => setMounted(true), [])`。
- **轮询分层与零浪费请求**：实时行情/板块与历史曲线/量化因子分快（`3s/60s`）慢（`30s/120s`）双通道；禁止向后端请求前端未消费的冗余数据字段。

### 4. UI 视觉、大白话呈现与零抖动规则
- **「界面简洁看得懂 + 专业术语进 `?` 浮窗」原则**：
  - 首屏与各模块标题保持精炼，优先用 **红绿买卖能量条、10 格成数仓位仪、短操作指令** 传达结论，避免在主卡片堆砌大段说明文字；
  - 所有需要解释的专业术语（如 `主力资金`、`超大单`、`散户小单`、`汪汪队`、`宽基 ETF`、`五周期手法`、`护盘共振评分`、`连板天梯`）统一接入 `src/components/TermTip.tsx`（通过 Portal 挂载至 `document.body`，避免被父容器 `overflow-hidden` 裁切）。
- **A 股色彩与专业措辞**：涨/流入统一红色向上箭头 `↑`，跌/流出统一翠绿色向下箭头 `↓`（优先复用 `src/components/FlowValue.tsx`）；严禁在指标和文案中出现 `跑了`、`+加` 等口语化错词，统一使用 `净流入`、`净流出`、`净撤出`、`增持`、`减仓`。
- **绝对禁止悬停挤动 UI / 遮挡数据**：
  - 图表顶部的游标读数条必须锁死固定单行高度（`h-7 flex-nowrap overflow-hidden whitespace-nowrap`），不得因出现 `★逆势买`、`放量警报` 等标签导致换行把下方图表往下挤。
  - 图表内悬停信息一律放在图表外独立读数条，禁止在 SVG 内部叠盖半透明悬浮框遮挡曲线或柱顶标签；列表行内数值与行业长名称需保留足够列宽，避免出现 `非金属矿物制...` 类误导截断。
- **悬停 vs 点击交互边界**：悬停看轻量速览或 `?` 释义，点击整行在当前视野原地打开弹窗；非经用户要求，不得强行滚动页面破坏当前阅读位置。
- **代码整洁与安全**：禁止向浏览器暴露 `Tushare Token`（仅存服务端 `data/config.json` 并脱敏返回）；复用公共组件与工具函数，避免在多组件中重复实现同类格式化或 SVG 逻辑；改完代码后必须同时跑通 `npx tsc --noEmit`、`npm run lint`、`npm run build` 并重启服务验证页面无控制台与网络报错。
- **Git 操作铁律（禁止自动 commit 与 push）**：未经用户在当前对话中明确指示，**严禁**自行执行 `git commit` 或 `git push`；所有改动在本地完成构建验证后保持未提交状态交由用户验收，仅在用户明确要求时才可执行提交或推送。
