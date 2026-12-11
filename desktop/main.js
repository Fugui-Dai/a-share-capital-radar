'use strict';

/**
 * QUANTUM RADAR · 桌面客户端主进程
 *
 * 设计要点（详见 docs/DESKTOP_APP_PLAN.md）：
 *  1. 只监听 127.0.0.1，不把局域网暴露面扩大；
 *  2. 复用现有 Next.js 生产构建，前端零改动；
 *  3. 主机身份仍走 QR_OWNER_KEY 认领，不做跳过鉴权的旁路；
 *  4. 桌面端负责：单实例、端口探测、进程树清理、托盘、置顶、全局快捷键、窗口状态。
 */

const electron = require('electron');

// 明确报错，避免在 ELECTRON_RUN_AS_NODE=1 的 shell 里得到 "undefined.on" 这种天书
if (!electron || !electron.app) {
  console.error(
    '[desktop] 当前进程不是 Electron 主进程（检测到 ELECTRON_RUN_AS_NODE）。\n' +
      '          请在普通终端中运行 npm run desktop，或先执行：Remove-Item Env:ELECTRON_RUN_AS_NODE'
  );
  process.exit(2);
}

const { app, BrowserWindow, Menu, Tray, dialog, globalShortcut, ipcMain, nativeImage, session, shell } = electron;
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { createIconPng } = require('./icon');

const ROOT = path.resolve(__dirname, '..');
const HOST = '127.0.0.1';
const PORT_CANDIDATES = [3123, 3124, 3125, 3127, 3130];
const ARGS = new Set(process.argv.slice(1));
const IS_SMOKE = ARGS.has('--smoke');
const IS_SMOKE_WINDOW = ARGS.has('--smoke-window');
const IS_DEV_MODE = ARGS.has('--dev');

/** @type {import('node:child_process').ChildProcess | null} */
let serverProcess = null;
/** @type {BrowserWindow | null} */
let mainWindow = null;
/** @type {Tray | null} */
let tray = null;
let isQuitting = false;
let restartAttempts = 0;
let baseUrl = '';
let appIcon = null;
let logStream = null;
let saveStateTimer = null;

const windowStateFile = () => path.join(app.getPath('userData'), 'window-state.json');
const serverLogFile = () => path.join(app.getPath('userData'), 'server.log');

// ------------------------------------------------------------------ 工具

function log(...args) {
  const line = `[desktop] ${args.join(' ')}`;
  console.log(line);
  try {
    if (!logStream) logStream = fs.createWriteStream(path.join(app.getPath('userData'), 'desktop.log'), { flags: 'a' });
    logStream.write(`${new Date().toISOString()} ${line}\n`);
  } catch {
    // 日志失败不影响主流程
  }
}

function readOwnerKey() {
  try {
    const envPath = path.join(ROOT, '.env.local');
    if (!fs.existsSync(envPath)) return null;
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*QR_OWNER_KEY\s*=\s*(.+?)\s*$/);
      if (!m) continue;
      const value = m[1].replace(/^['"]|['"]$/g, '').trim();
      if (value.length >= 16) return value;
    }
    return null;
  } catch {
    return null;
  }
}

function hasProductionBuild() {
  return fs.existsSync(path.join(ROOT, '.next', 'BUILD_ID'));
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, HOST);
  });
}

async function pickPort() {
  for (const port of PORT_CANDIDATES) {
    if (await isPortFree(port)) return port;
  }
  throw new Error(`端口 ${PORT_CANDIDATES.join(' / ')} 全部被占用，请先释放后再启动桌面端`);
}

function loadWindowState() {
  const fallback = {
    width: 1600,
    height: 950,
    x: undefined,
    y: undefined,
    maximized: false,
    alwaysOnTop: false,
    zoomLevel: 0,
  };
  try {
    const raw = JSON.parse(fs.readFileSync(windowStateFile(), 'utf8'));
    return { ...fallback, ...raw };
  } catch {
    return fallback;
  }
}

function writeWindowStateNow() {
  if (!mainWindow) return;
  try {
    const bounds = mainWindow.getNormalBounds();
    const state = {
      ...bounds,
      maximized: mainWindow.isMaximized(),
      alwaysOnTop: mainWindow.isAlwaysOnTop(),
      zoomLevel: mainWindow.webContents.getZoomLevel(),
    };
    fs.writeFileSync(windowStateFile(), JSON.stringify(state), 'utf8');
  } catch {
    // 忽略
  }
}

function saveWindowState() {
  if (!mainWindow) return;
  // 拖动/缩放会高频触发，400ms 合并一次写盘
  if (saveStateTimer) clearTimeout(saveStateTimer);
  saveStateTimer = setTimeout(writeWindowStateNow, 400);
}

function flushWindowState() {
  if (saveStateTimer) {
    clearTimeout(saveStateTimer);
    saveStateTimer = null;
  }
  writeWindowStateNow();
}

function ensureIconFile() {
  const iconPath = path.join(app.getPath('userData'), 'app-icon.png');
  try {
    if (!fs.existsSync(iconPath)) fs.writeFileSync(iconPath, createIconPng(64));
  } catch {
    // 图标写失败不影响启动
  }
  try {
    return nativeImage.createFromPath(iconPath);
  } catch {
    return nativeImage.createEmpty();
  }
}

// ------------------------------------------------------------------ 本地服务

function resolveNextBin() {
  const candidates = [
    path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'),
    path.join(ROOT, 'node_modules', '.bin', 'next.cmd'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('未找到 next 可执行文件，请先执行 npm install');
}

function startServer(port) {
  const useProd = !IS_DEV_MODE && hasProductionBuild();
  const nextBin = resolveNextBin();
  const args = [nextBin, useProd ? 'start' : 'dev', '-p', String(port), '-H', HOST];

  log(`spawn: ${useProd ? 'next start' : 'next dev'} on ${HOST}:${port}`);

  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    windowsHide: true,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NEXT_TELEMETRY_DISABLED: '1',
      PORT: String(port),
      HOSTNAME: HOST,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const stream = fs.createWriteStream(serverLogFile(), { flags: 'a' });
  const pipe = (source) => {
    source.on('data', (buf) => {
      stream.write(buf);
      if (IS_DEV_MODE) process.stdout.write(buf);
    });
  };
  pipe(child.stdout);
  pipe(child.stderr);

  child.on('exit', (code, signal) => {
    serverProcess = null;
    if (isQuitting) return;
    log(`server exited code=${code} signal=${signal}`);
    if (IS_SMOKE) return;
    if (restartAttempts >= 2) {
      dialog.showErrorBox(
        '本地量化服务已停止',
        `服务进程连续退出，已停止自动重启。\n日志：${serverLogFile()}`
      );
      return;
    }
    void autoRestart(port);
  });

  child.on('error', (err) => {
    log(`server spawn error: ${err.message}`);
  });

  return child;
}

async function waitForHealth(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(3000) });
      if (res.ok) {
        const json = await res.json();
        if (json && json.ok) return json;
      }
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err && err.message ? err.message : String(err);
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error(`本地服务启动超时（${lastError}）`);
}

/** 自动重启：起来后刷新窗口，并把失败计数清零（否则活过一次崩溃后就再也不会重启）。 */
async function autoRestart(port) {
  restartAttempts += 1;
  log(`restarting server (attempt ${restartAttempts})`);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  if (isQuitting) return;
  try {
    serverProcess = startServer(port);
    await waitForHealth(baseUrl, 60000);
    restartAttempts = 0;
    log('server back online, reloading window');
    if (mainWindow) mainWindow.webContents.reload();
  } catch (err) {
    log(`restart failed: ${err.message}`);
  }
}

function stopServer() {
  return new Promise((resolve) => {
    const child = serverProcess;
    if (!child || !child.pid) {
      resolve();
      return;
    }
    serverProcess = null;
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      killer.on('exit', () => resolve());
      killer.on('error', () => resolve());
    } else {
      try {
        child.kill('SIGTERM');
      } catch {
        // 忽略
      }
      setTimeout(resolve, 800);
    }
  });
}

// ------------------------------------------------------------------ 窗口 / 托盘 / 菜单

const SPLASH_HTML = `
<!doctype html><html><head><meta charset="utf-8"><title>QUANTUM RADAR</title>
<style>
  html,body{height:100%;margin:0;background:#05070B;color:#e2e8f0;
    font-family:"Segoe UI","Microsoft YaHei",system-ui,sans-serif;
    display:flex;align-items:center;justify-content:center;flex-direction:column;gap:18px}
  .ring{width:44px;height:44px;border-radius:50%;border:2px solid rgba(56,189,248,.18);
    border-top-color:#38bdf8;animation:spin 1s linear infinite}
  @keyframes spin{to{transform:rotate(360deg)}}
  .t{font-size:13px;letter-spacing:.16em;color:#94a3b8}
  .s{font-size:11px;color:#475569}
</style></head><body>
  <div class="ring"></div>
  <div class="t">QUANTUM RADAR</div>
  <div class="s">正在启动本地量化服务…</div>
  <style>@media (prefers-reduced-motion: reduce){.ring{animation:none}}</style>
</body></html>`;

function createWindow(state) {
  const win = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 1280,
    minHeight: 800,
    show: false,
    backgroundColor: '#05070B',
    autoHideMenuBar: true,
    title: 'QUANTUM RADAR',
    icon: appIcon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // 盯盘必须常驻刷新：最小化 / 被遮挡时也不要降频
      backgroundThrottling: false,
      webSecurity: true,
    },
  });

  if (state.maximized) win.maximize();
  if (state.alwaysOnTop) win.setAlwaysOnTop(true);

  win.once('ready-to-show', () => win.show());

  // 外链一律交给系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (baseUrl && !url.startsWith(baseUrl)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  // 渲染进程崩溃（OOM / GPU 掉驱动）→ 自动恢复一次，避免白屏
  win.webContents.on('render-process-gone', (_event, details) => {
    log(`renderer gone: ${details.reason}`);
    if (!isQuitting) {
      setTimeout(() => {
        try {
          win.reload();
        } catch {
          // 忽略
        }
      }, 800);
    }
  });

  // 恢复上次的缩放级别
  if (typeof state.zoomLevel === 'number') {
    win.webContents.on('did-finish-load', () => {
      try {
        win.webContents.setZoomLevel(state.zoomLevel);
      } catch {
        // 忽略
      }
    });
  }

  // 关闭按钮 → 收进托盘，真正退出走托盘/菜单
  win.on('close', (event) => {
    if (isQuitting) {
      flushWindowState();
      return;
    }
    event.preventDefault();
    flushWindowState();
    win.hide();
  });
  win.on('resize', saveWindowState);
  win.on('move', saveWindowState);

  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    log(`did-fail-load ${code} ${desc} ${url}`);
  });

  return win;
}

async function loadAppInto(win) {
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(SPLASH_HTML)}`);

  const ownerKey = readOwnerKey();
  try {
    if (ownerKey) {
      await win.loadURL(`${baseUrl}/?ownerKey=${encodeURIComponent(ownerKey)}`);
      const cookies = await session.defaultSession.cookies.get({ name: 'qr_owner' });
      if (cookies.length === 0) {
        log('owner claim failed: qr_owner cookie missing');
        if (!IS_SMOKE) {
          dialog.showMessageBox(win, {
            type: 'warning',
            title: '主机身份未认领',
            message: '未能用 QR_OWNER_KEY 认领主机身份，当前会以访客沙箱打开。',
            detail: `请确认 ${path.join(ROOT, '.env.local')} 中的 QR_OWNER_KEY 与服务端一致。`,
            buttons: ['继续以访客沙箱进入'],
          });
        }
      }
      await win.loadURL(baseUrl);
    } else {
      log('QR_OWNER_KEY not found, opening as guest sandbox');
      await win.loadURL(baseUrl);
    }
  } catch (err) {
    log(`load app failed: ${err.message}`);
    throw err;
  }
}

function toggleWindow() {
  if (!mainWindow) return;
  if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
    mainWindow.hide();
  } else {
    mainWindow.show();
    mainWindow.focus();
  }
}

function buildTray() {
  try {
    const trayIcon = appIcon && !appIcon.isEmpty() ? appIcon.resize({ width: 16, height: 16 }) : null;
    if (!trayIcon) throw new Error('图标不可用');
    tray = new Tray(trayIcon);
  } catch (err) {
    // 托盘不可用时不阻断主流程：window-all-closed 会退化为「关窗即退出」
    log(`tray unavailable: ${err.message}`);
    tray = null;
    return;
  }
  tray.setToolTip('QUANTUM RADAR · 8 市场量化终端');
  const refresh = () => {
    if (!mainWindow) return;
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '显示主窗口', click: () => { mainWindow.show(); mainWindow.focus(); } },
        {
          label: '窗口置顶（盯盘）',
          type: 'checkbox',
          checked: mainWindow.isAlwaysOnTop(),
          click: (item) => mainWindow.setAlwaysOnTop(item.checked),
        },
        { type: 'separator' },
        { label: '在浏览器中打开', click: () => shell.openExternal(baseUrl) },
        { label: '重启本地服务', click: () => restartServer() },
        { label: '打开服务日志', click: () => shell.openPath(serverLogFile()) },
        { type: 'separator' },
        {
          label: '开机启动',
          type: 'checkbox',
          checked: app.getLoginItemSettings().openAtLogin,
          click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
        },
        { type: 'separator' },
        { label: '退出', click: () => { isQuitting = true; app.quit(); } },
      ])
    );
  };
  refresh();
  tray.on('click', toggleWindow);
  tray.on('right-click', refresh);
}

function buildMenu() {
  const template = [
    {
      label: '应用',
      submenu: [
        {
          label: '关于 QUANTUM RADAR',
          click: () => {
            dialog.showMessageBox({
              type: 'info',
              title: '关于 QUANTUM RADAR',
              message: `QUANTUM RADAR 桌面端 v${app.getVersion()}`,
              detail: [
                `Electron ${process.versions.electron}`,
                `Chromium ${process.versions.chrome}`,
                `Node ${process.versions.node}`,
                '',
                '本地纸面交易终端 · 不接入真实券商资金接口',
                `服务地址：${baseUrl || '未启动'}`,
              ].join('\n'),
              buttons: ['确定'],
            });
          },
        },
        { type: 'separator' },
        { label: '开机启动', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
          click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }) },
        { type: 'separator' },
        { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '刷新' },
        { role: 'forceReload', label: '强制刷新' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    {
      label: '服务',
      submenu: [
        { label: '重启本地服务', click: () => restartServer() },
        { label: '在浏览器中打开', click: () => shell.openExternal(baseUrl) },
        { label: '打开服务日志', click: () => shell.openPath(serverLogFile()) },
        { label: '打开数据目录', click: () => shell.openPath(path.join(ROOT, 'data')) },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '桌面端说明',
          click: () => shell.openPath(path.join(ROOT, 'docs', 'DESKTOP_APP.md')),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function restartServer() {
  if (!baseUrl) return;
  const port = Number(new URL(baseUrl).port);
  log('manual restart requested');
  await stopServer();
  restartAttempts = 0;
  serverProcess = startServer(port);
  try {
    await waitForHealth(baseUrl, 60000);
    if (mainWindow) await mainWindow.loadURL(baseUrl);
  } catch (err) {
    dialog.showErrorBox('重启失败', err.message);
  }
}

// ------------------------------------------------------------------ 启动

async function bootstrap() {
  // Windows 任务栏身份 / 通知归属
  app.setAppUserModelId('com.quantumradar.desktop');
  // 这个终端不需要任何浏览器权限（摄像头/麦克风/定位/通知一律拒绝）
  try {
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  } catch {
    // 忽略
  }

  appIcon = ensureIconFile();

  const wantDev = IS_DEV_MODE || !hasProductionBuild();
  // Next 的 dev 模式共用 .next/dev 锁；仓库里已经跑着 npm run dev 时会互相踩踏
  if (wantDev && fs.existsSync(path.join(ROOT, '.next', 'dev', 'lock'))) {
    const detail = IS_DEV_MODE
      ? '检测到 .next/dev/lock：已有 npm run dev 在运行。请先关闭它，再执行 npm run desktop:dev。'
      : '未找到生产构建，且 .next/dev/lock 存在。请先关闭 npm run dev，然后执行 npm run build，再启动桌面端。';
    await stopServer();
    if (IS_SMOKE) {
      console.error(`[desktop] ${detail}`);
      app.exit(1);
      return;
    }
    dialog.showErrorBox('无法启动桌面端', detail);
    app.exit(1);
    return;
  }

  const port = await pickPort();
  baseUrl = `http://${HOST}:${port}`;
  serverProcess = startServer(port);

  try {
    const health = await waitForHealth(baseUrl, IS_DEV_MODE ? 180000 : 60000);
    restartAttempts = 0;
    log(`server ready: ${baseUrl} (calendar yearCovered=${health.tradingCalendar?.yearCovered})`);
  } catch (err) {
    if (IS_SMOKE) {
      console.error(`[desktop] smoke failed: ${err.message}`);
      await stopServer();
      app.exit(1);
      return;
    }
    await stopServer();
    dialog.showErrorBox('本地量化服务启动失败', `${err.message}\n日志：${serverLogFile()}`);
    app.exit(1);
    return;
  }

  if (IS_SMOKE) {
    console.log('[desktop] server ready');
    await stopServer();
    app.exit(0);
    return;
  }

  const state = loadWindowState();
  mainWindow = createWindow(state);
  buildMenu();
  buildTray();

  const registered = globalShortcut.register('CommandOrControl+Alt+R', toggleWindow);
  log(`global shortcut registered: ${registered}`);

  await loadAppInto(mainWindow).catch((err) => {
    log(`failed to load UI: ${err.message}`);
    if (!IS_SMOKE_WINDOW) {
      dialog.showErrorBox('界面加载失败', `${err.message}\n日志：${serverLogFile()}`);
    }
  });

  if (IS_SMOKE_WINDOW) {
    console.log(`[desktop] window ready: title="${mainWindow.getTitle()}" url="${mainWindow.webContents.getURL()}"`);
    await stopServer();
    app.exit(0);
  }
}

ipcMain.on('desktop:open-external', (_event, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) shell.openExternal(url);
});
ipcMain.on('desktop:set-always-on-top', (_event, flag) => {
  if (mainWindow) mainWindow.setAlwaysOnTop(Boolean(flag));
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.on('window-all-closed', () => {
    // 有托盘 → 常驻；托盘创建失败 → 必须退出，否则会留下无界面残留进程
    if (!tray) {
      isQuitting = true;
      app.quit();
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
    try {
      globalShortcut.unregisterAll();
    } catch {
      // 忽略
    }
    flushWindowState();
  });

  app.on('will-quit', (event) => {
    if (serverProcess) {
      event.preventDefault();
      stopServer().finally(() => {
        serverProcess = null;
        app.exit(0);
      });
    }
  });

  app.whenReady().then(bootstrap).catch((err) => {
    console.error(`[desktop] fatal: ${err && err.stack ? err.stack : err}`);
    app.exit(1);
  });
}
