# 桌面客户端使用说明

QUANTUM RADAR 桌面端 = **Electron 外壳 + 本机 Next.js 服务**。
它不复制一份业务代码：数据、账本、审计链、锁，全部还是仓库里的那一套，只是把浏览器换成常驻桌面窗口。

## 快速开始

**方式一：双击** `启动A股资金雷达-桌面客户端.bat`（自动检查 Electron、缺构建时自动 build，然后开窗）。

**方式二：命令行**

```powershell
# 首次：确保有可用的生产构建（桌面端默认 next start，启动快、不编译）
npm run build

# 打开桌面窗口
npm run desktop

# 改代码时用（走 next dev，自动开 DevTools，首次加载会编译，较慢）
npm run desktop:dev

# 无窗口自检：起服务 → 健康检查 → 退出码 0（排障/CI 用）
npm run desktop:smoke
```

## 它做了什么

| 能力 | 说明 |
| --- | --- |
| 单实例 | 重复双击只聚焦已有窗口，不会起第二个服务 |
| 端口隔离 | 默认 `127.0.0.1:3123`，被占用则顺延到 3124 / 3125 / 3127 / 3130，**不抢你的 3000** |
| 启动闸门 | 先显示深色启动页，`/api/health` 通过后才进主界面 |
| 主机身份 | 读 `.env.local` 的 `QR_OWNER_KEY`，首次加载 `/?ownerKey=…` 让桌面端自己的 session 拿到 `qr_owner` Cookie，之后正常打开 `/`；**没有跳过鉴权的旁路** |
| 托盘 | 显示主窗口 / 置顶盯盘 / 在浏览器打开 / 重启服务 / 打开日志 / 开机启动 / 退出 |
| 菜单 | 视图（刷新、缩放、全屏、DevTools）、服务（重启、日志、数据目录）、帮助 |
| 全局快捷键 | `Ctrl+Alt+R` 随时唤起/收起窗口 |
| 窗口记忆 | 位置、尺寸、最大化、置顶状态存到 `%APPDATA%\a-share-capital-radar\window-state.json` |
| 后台不节流 | `backgroundThrottling: false`，最小化/被遮挡时 3s / 30s 轮询照常跑 |
| 崩溃自愈 | 本地服务异常退出自动重启，最多 2 次，之后弹窗并保留日志 |
| 安全 | `contextIsolation` + `sandbox` + `nodeIntegration:false`；外链一律交给系统浏览器 |

## 日志与状态

| 路径 | 内容 |
| --- | --- |
| `%APPDATA%\a-share-capital-radar\desktop.log` | 桌面端主进程日志 |
| `%APPDATA%\a-share-capital-radar\server.log` | 本地 Next 服务 stdout/stderr |
| `%APPDATA%\a-share-capital-radar\window-state.json` | 窗口位置与置顶状态 |
| `<仓库>\data\` | 账本、审计、缓存（与网页端共用） |

## 关闭行为

- 点窗口右上角 × → **收进托盘**，服务继续跑（盯盘常驻）。
- 托盘「退出」/ 菜单「退出」→ 结束本地服务进程树（Windows 用 `taskkill /T /F`），无残留。
- 强制结束桌面端（任务管理器）后，残留的锁会在 120s 内被判定为陈旧并自动回收。

## 打包成安装包（可选）

需要联网安装打包器（约 100MB）：

```powershell
npm i -D electron-builder
npm run desktop:package
# 产物：desktop\dist\QuantumRadar-Setup-0.1.0.exe
```

说明：

- 采用 `asar: false`（见 `desktop/electron-builder.json`）：Next 需要从 `node_modules` 里按真实路径解析，
  asar 打包会让 `next start` 找不到依赖。代价是安装目录体积较大（含 node_modules）。
- 安装包未做代码签名，Windows SmartScreen 会提示「未知发布者」；正式分发需购买代码签名证书。
- 打包前务必先 `npm run build`，否则桌面端会回退到 `next dev`。

## 故障排查

| 现象 | 处理 |
| --- | --- |
| 启动页卡住 | 看 `server.log`；常见原因是端口被占或 `.next` 损坏，`npm run build` 后重试 |
| 打开后是访客沙箱 | `.env.local` 里 `QR_OWNER_KEY` 缺失或与服务端不一致；删掉 `.env.local` 重启一次网页端会重新生成 |
| 白屏 | 菜单 → 视图 → 开发者工具，看 Console；或 `npm run desktop:smoke` 判断是否服务起不来 |
| 托盘图标不见 | Windows 会把新图标收进「^」折叠区，拖出来固定即可 |
| 想换端口 | 改 `desktop/main.js` 里的 `PORT_CANDIDATES` |
| 报错 `Cannot read properties of undefined (reading 'on')` | 说明环境里有 `ELECTRON_RUN_AS_NODE=1`（常见于被别的工具注入的 shell）。执行 `Remove-Item Env:ELECTRON_RUN_AS_NODE` 后重试；`.bat` 启动器已自动清空该变量 |
| 启动时提示「.next/dev/lock 存在」 | Next 的 dev 模式共用 `.next/dev` 锁：已有 `npm run dev` 在跑时，`desktop:dev` 会互相踩踏。先关掉 3000 的 dev server；或直接 `npm run build` 后用生产模式（`npm run desktop` / 双击 .bat） |
| Electron 未安装（`node_modules\electron\dist` 为空） | `npm install` 后若仍为空：`$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'; node node_modules\electron\install.js` |
