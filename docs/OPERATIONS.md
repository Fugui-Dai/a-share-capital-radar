# 运维手册（OPERATIONS）

> 一页速查：数据哪些入库、日志在哪、怎么重置、怎么升级依赖。
> 工程铁律与常用命令见 [`AGENTS.md`](../AGENTS.md)，架构与功能见 [`README.md`](../README.md)。

---

## 1. 数据分层（哪些入库 / 哪些不入库）

### 1.1 入库：跨机同步的核心状态（**勿随意删除**）

| 文件 | 内容 |
| :--- | :--- |
| `data/paper-account.json` | A 股模拟盘主账本（持仓 / 委托 / 净值） |
| `data/global-paper-accounts.json` | 海外 7 市场模拟盘分市场账本 |
| `data/strategy-playbook.json` | 策略簇参数与配权手册 |
| `data/strategy-evolution.json` | 自进化档案（轮次、评分、变更记录） |
| `data/quant-models.json` | ML 模型权重与训练元数据 |
| `data/auto-learning-state.json` | 自学习调度状态 |
| `data/quant-learning-log.json` | 复盘/学习日志（结构化 JSON，非滚动日志） |

这些文件通过 Git 在机器之间同步；写盘由账本锁保证原子性（`.bak.json` → `.tmp` → rename），因此目录里同名的 `*.bak.json` 是**最近一次写盘的备份**，可用于崩溃后人工恢复。

### 1.2 不入库：运行时可再生 / 本机私有

| 路径 | 性质 | 丢失后果 |
| :--- | :--- | :--- |
| `data/cache/`（含 `a-share-daily-l2.json`，约 3.5MB） | 上游行情/日线 L2 缓存 | 无损失，重启后按需重新拉取 |
| `data/*-cache.json`（如 `quarterly-cache.json`、`sse-daily-shares-cache.json`） | 接口结果缓存 | 无损失，自动重建 |
| `data/industry-map.json`、`data/sse-shares-history.json` | 行业映射 / 交易所份额历史快照 | 无损失，自动重建 |
| `data/trade-audit*.jsonl` | 交易审计日志（按月分片，不可篡改哈希链） | **不可再生**，删前先归档 |
| `data/audit-head.json`、`data/audit-head.marker` | 审计链头锚点 + 锚点初始化标记（最新分片 / seq / hash / 行数） | **不可再生**；只删锚点会触发「锚点缺失」告警 |
| `data/.locks/` | 跨进程写锁（`paper-account.lock` 等） | 无损失；残留会导致写盘超时，见 §3.4 |
| `data/users/<qr_uid>/` | 局域网/手机访客沙箱账本 | 仅影响该访客的独立沙箱 |
| `data/server-daemon-state.json` | 24h 守护进程运行状态 | 重启后重建 |
| `data/config.json`、`.env.local` | 本机阈值与密钥（含 `QR_OWNER_KEY`） | 需重新生成/认领，见 §3.5 |

> 规则集中在仓库根 [`.gitignore`](../.gitignore) 的 `# Runtime state & regenerable artifacts` 一节；新增运行期文件请同步补进该节。

---

## 2. 日志位置

- **服务运行日志**：没有独立的日志文件，全部输出到 **stdout / stderr**。
  - 本机：PowerShell 启动窗口（`npm run dev` / `npm run start` / `.bat` 启动器）。
  - 容器：`docker logs -f <container>`。
  - 启动横幅（真实局域网 IP、构建新鲜度、一次性认领链接）由 [`scripts/dev-banner.mjs`](../scripts/dev-banner.mjs) 打印。
- **交易审计日志**：`data/trade-audit-YYYYMM.jsonl`，**按自然月分片**（如 `data/trade-audit-202612.jsonl`），JSONL 逐行追加，每行带 `seq` + `prevHash` + `sha256` 组成哈希链；`data/audit-head.json` 记录链头锚点，用于发现「尾部截断 / 整个最新分片被删」。旧的单文件 `data/trade-audit.jsonl` 仅作为历史遗留存在，不再追加（接口返回时标记 `legacy: true`）。链完整性可用 `GET /api/paper/audit?verify=1` 校验（返回 `integrity.ok`、`anchored` 与首个断链位置）。
- **存活探针**：`GET /api/health` 返回服务时间、uptime、Node 版本与当日交易日历状态；不读账本、不触网、不需要 Cookie，供容器 HEALTHCHECK 与外部监控使用。
- **策略因子演化日志**：[`docs/STRATEGY_FACTORS.md`](./STRATEGY_FACTORS.md) 为 `strategy-playbook.json` / `strategy-evolution.json` 的**自动同步产物**，手改会被覆盖。
- **学习复盘**：`data/quant-learning-log.json`（结构化记录，建议直接读 JSON 而非 `tail`）。
- **守护进程状态**：`data/server-daemon-state.json`（判断 24h 守护是否在跑）。

---

## 3. 如何重置

> 通用前提：先**停止服务**（避免运行中的写盘把刚删的文件重新写回），并确认没有 `node.exe` 仍占用 `3000` 端口；改动前建议整目录备份 `data/`。

### 3.1 只清缓存（最常用，无损）
- 停服务后删除 `data/cache/`、`data/*-cache.json`、`data/industry-map.json`、`data/sse-shares-history.json`，重启即自动重建。
- 也可调用应用内的缓存/重置接口 `POST /api/cache/clear`（实现见 [`src/app/api/cache/clear/route.ts`](../src/app/api/cache/clear/route.ts)，具体清理范围以该路由为准）。

### 3.2 重置模拟账本（会丢历史持仓与净值）
1. 停服务；
2. 删除或移走 `data/paper-account.json`、`data/global-paper-accounts.json` 及其 `*.bak.json`；
3. 重启，应用会以空账本 + 初始资金重建。
4. **注意**：缺文件重建走的是「全新安装」默认值 —— A 股账本会带着 `autoPilotEnabled: true` 启动。若不希望重启后立刻自动托管，重建后先到交易台把 AI 托管关掉，或改用应用内「全盘初始化」（该路径会显式置为暂停）。
5. **不要**顺手删 `strategy-playbook.json` / `strategy-evolution.json`，否则策略进化档案一并清零。

### 3.3 清理审计日志（不可再生，先归档）
归档后再删除对应月份分片，例如 `data/trade-audit-202612.jsonl`；模式串 `data/trade-audit*.jsonl` 全部匹配。
**注意**：审计日志是哈希链结构，删除中间月份会造成 `verify=1` 断链告警（`prevHash 与上一行不衔接`）。合规场景请整链归档，不要抽删单月。
若目录里存在 `*.corrupt-*`（整份文件都无法解析时的隔离副本），`verify=1` 对审计目录会返回 `ok:false`（`存在被隔离的损坏分片`）。这类文件只是**现场证据**，移走它可以消除该条告警，但**不会**把断掉的链接回去——此后若仍报 `prevHash 与上一行不衔接`，说明确实丢了记录，需要按合规流程人工登记。审计分片只有「末行半行」损坏时不会隔离，而是在下次追加时按字节截掉半行续写，链保持连续。

### 3.4 解锁残留锁文件
现象：写盘被拒 / 账本长时间不更新。处理：停服务 → 确认无 `node.exe` 存活 → 删除 `data/.locks/` 下的残留 → 重启。锁是并发保护，**禁止在服务运行中删除**。锁在心跳停止 180s 后会被自动判为陈旧并回收，因此正常崩溃无需手工清理。

### 3.5 轮换主机密钥与访客沙箱
- `QR_OWNER_KEY` 由启动横幅自动写入 `.env.local`：删除 `.env.local` 后重启即可重新生成，再用新打印的 `http://localhost:3000/?ownerKey=...` 链接认领一次。**严禁置空或改成固定弱口令。**
- 单个访客：删除 `data/users/<qr_uid>/` 即清空该访客沙箱。

---

## 4. 如何升级 Node 依赖

```powershell
# 0) 开分支，保证可回滚（本仓库禁止代理擅自 commit，人工确认后再提交）
git switch -c chore/deps-upgrade

# 1) 看有哪些可升级
npm outdated

# 2) 升级（示例：只升单个包；全量可用 npm update 后逐项核对）
npm install next@latest react@latest react-dom@latest

# 3) 严格按 lockfile 重装校验，确保 lock 与 package.json 同步
npm ci

# 4) 全检四连（Windows PowerShell 5.1 语法）
npm test; if ($?) { npx tsc --noEmit }; if ($?) { npm run lint }; if ($?) { npm run build }
```

注意事项：
- **升级 Next.js 前必读**内置文档 `node_modules/next/dist/docs/`：本项目为 Next.js 16 + `cacheComponents`，存在破坏性变更，不要凭旧版本经验改代码。
- 升级后同步检查三处版本口径：`package.json` 中 `next` / `eslint-config-next`、`.github/workflows/ci.yml` 的 `node-version`、`Dockerfile` 的基础镜像 `node:22-*`。
- **Node.js 大版本升级**（如 22 → 24）需要同时改 CI 与 Dockerfile 的镜像标签，并重跑全检；本地仅升级不影响打包脚本。
- 回滚：`git checkout -- package.json package-lock.json; npm ci`，再重跑全检。
- 升级涉及 `src/` 时遵守 [`AGENTS.md`](../AGENTS.md) 的渲染与数据真实性铁律（禁止渲染期 `Date.now()`、禁止 `useEffect` 内同步 `setState`、禁止合成数据兜底）。

---

## 5. 容器化运行速查
```powershell
docker build -t a-share-capital-radar:local .
docker run --rm -p 3000:3000 -v radar-data:/app/data -e QR_OWNER_KEY=<强随机密钥> a-share-capital-radar:local
```

- `data/` 不进镜像，务必挂卷，否则容器重建即丢账本。
- 镜像直接 `next start`，不会执行 `scripts/dev-banner.mjs`，因此 `QR_OWNER_KEY` 需显式注入；未注入时所有请求按访客沙箱处理。
- 局域网暴露前请确认 `QR_OWNER_KEY` 已设置（伪造 `Host` / `X-Forwarded-For` 可冒充主机，无密钥则不受保护）。

---

## 6. 已知限制（务必知情）

1. **客户端超时 ≠ 服务端取消**：下单/巡检的客户端超时为 30–60s，服务端可能仍在执行并最终成交。超时后**先刷新持仓再决定是否重试**；带 `clientOrderId` 的委托有幂等去重，自动巡检没有。
2. **跨进程锁是协作式的**：只保护同样走 `withPaperAccountLock` / `withGlobalPaperLock` / `withEvolutionLock` 的写入者，不阻止外部程序直接改文件；锁 token 被替换时只记 `console.error`，没有 fencing（不中断正在写的任务）。
3. **审计哈希链防的是「事后静默改账」**：锚点 + `audit-tamper.jsonl` 留痕能发现尾部截断、删月、改行、删锚点；但本机管理员若同时删掉分片、锚点与标记，仍无法证明尾部完整。合同级合规请外接 WORM 存储。
4. **交易日历需每年维护**：未覆盖年份会 fail-closed（AI 停开仓、人工只能限价）。见 [`TRADING_CALENDAR.md`](./TRADING_CALENDAR.md)。
5. **A 股撮合是纸面简化模型**：无部分成交、无排队位置、无逐笔停牌校验；涨跌停不可成交与 T+1 由 `quant-guardrails` 近似。
