# 桌面端（PC 客户端）实施计划

> 目标：把现有 QUANTUM RADAR 网页终端封装成 Windows 桌面应用，保留全部研究与交易能力，
> 并补上网页做不到的桌面能力（常驻、托盘、置顶盯盘、全局快捷键、开机自启、后台不节流）。

## 0. 为什么是「桌面壳 + 本地服务」而不是重写

顶级机构的实际形态是**双轨**：

- 执行 / 盯盘 / 风控台：厚客户端（Bloomberg Terminal、FlexTRADER 明确支持 Mac/Linux/Unix/Windows、
  国内 QMT 为纯本地客户端），因为要低延迟渲染、多屏、全局快捷键、断网可用、进程常驻。
- 研究 / 报表 / 权限后台：Web / Jupyter。

本项目已经有一套完整的 Next.js 前端与本地服务，重写成原生客户端没有收益。
正确做法是 **Electron 外壳 + 本机 `next start`**：数据、锁、审计全部留在本地，
前端一行不改，桌面层只负责进程管理、窗口、托盘与系统集成。

## 1. 交付物

| 文件 | 职责 |
| --- | --- |
| `desktop/main.js` | 主进程：单实例、端口探测、子进程管理、健康检查、窗口/托盘/菜单、owner 认领、退出清理 |
| `desktop/preload.js` | 最小暴露面：版本、平台、是否桌面端、外链打开、置顶切换 |
| `desktop/icon.js` | 运行时生成 32×32 PNG 图标（无二进制资产入库） |
| `desktop/electron-builder.json` | 打包配置（NSIS 安装包），默认 `asar: false` 以兼容 Next 的 node_modules 路径 |
| `package.json` | `desktop` / `desktop:dev` / `desktop:smoke` / `desktop:package` 脚本 |
| `docs/DESKTOP_APP.md` | 使用与打包说明 |

## 2. 架构

```
┌──────────────── Electron 主进程 ────────────────┐
│ 单实例锁 / 窗口状态持久化 / 托盘 / 全局快捷键     │
│        │ spawn(ELECTRON_RUN_AS_NODE)            │
│        ▼                                        │
│  next start -p 3123 -H 127.0.0.1                │
│        │ 轮询 GET /api/health                   │
│        ▼                                        │
│  BrowserWindow 加载 http://127.0.0.1:3123       │
│  （首次带 ?ownerKey=… 认领主机身份，随后跳回 /）  │
└─────────────────────────────────────────────────┘
```

关键决策：

1. **只监听 127.0.0.1**，不暴露局域网；局域网访问仍由用户自己起的 `npm run dev` 负责。
2. **不改前端**：所有桌面能力通过主进程菜单 / 托盘 / 快捷键提供，避免污染 3500 行的终端组件。
3. **复用 `QR_OWNER_KEY`**：主进程读 `.env.local` 里的密钥，首次加载 `/?ownerKey=…`
   让 Electron 自己的 session 拿到 `qr_owner` Cookie，之后正常打开 `/`。
   不做「跳过鉴权」的旁路，安全模型与网页完全一致。
4. **端口不抢 3000**：默认 3123 起探测，避免与用户正在跑的 dev server 冲突；
   两个进程同时写账本由 `file-lock` 的跨进程锁保护（本轮刚加固）。
5. **后台不节流**：`backgroundThrottling: false`，最小化后 3s/30s 轮询照常跑，
   否则托盘里的盯盘会「睡着」。
6. **进程树清理**：Windows 上用 `taskkill /PID <pid> /T /F`，保证退出后不留孤儿 next 进程。

## 3. 功能清单（本次实现）

- 单实例：重复启动只聚焦已有窗口
- 端口探测：3123→3127→3130，全占用则弹窗报错
- 启动闸门：先显示「正在启动本地量化服务…」过渡页，`/api/health` 通过后才进主界面
- 窗口：1600×950，最小 1280×800，深色底 `#05070B`，记忆位置/尺寸/最大化状态
- 托盘：显示主窗口 / 置顶 / 在浏览器打开 / 重启本地服务 / 开机启动 / 退出
- 菜单：视图（刷新、缩放、全屏、开发者工具）、服务（重启、打开日志目录）、帮助（关于）
- 全局快捷键：`Ctrl+Alt+R` 唤起并聚焦
- 外链拦截：非本机 origin 一律交给系统浏览器，不在应用内打开
- 服务崩溃：最多自动重启 2 次，之后弹窗提示并保留日志
- 日志：`%APPDATA%/quantum-radar/server.log`
- `--smoke`：无窗口自检模式，起服务→健康检查→退出码 0，用于 CI/排障
- `--dev`：用 `next dev` 而不是 `next start`，并自动打开 DevTools

## 4. 验收标准

1. `npx electron . --smoke` 退出码 0，标准输出含 `[desktop] server ready`。
2. `npm run desktop` 打开窗口，标题为 QUANTUM RADAR，地址栏不可见，界面与浏览器一致。
3. 托盘菜单五项可用；`Ctrl+Alt+R` 可从最小化唤起。
4. 关闭窗口 → 应用退到托盘（Windows），托盘「退出」才真正结束进程。
5. 退出后 `tasklist | findstr next` 无残留。
6. 桌面端运行时 `/api/health` 返回 `ok:true`，`/api/paper/audit?verify=1` 为 `ok:true, anchored:true`。
7. 不新增任何测试文件；现有 `npm test`（133 项）、`tsc`、`eslint`、`build` 保持全绿。

## 5. 打包（可选，需联网装 electron-builder）

```powershell
npm i -D electron-builder
npm run desktop:package
# 产物：desktop/dist/QuantumRadar-Setup-<version>.exe
```

未签名安装包会被 SmartScreen 提示；正式分发需要代码签名证书。

## 6. 不做的事（本轮）

- 不做自动更新（auto-update 需要发布服务器与签名）
- 不做多显示器独立窗口拆分（后续可按 `BrowserWindow` 多开）
- 不改任何 `src/` 业务代码（桌面层只读环境变量与 HTTP）
