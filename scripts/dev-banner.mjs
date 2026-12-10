import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Prints a clean TrueColor ASCII typography banner on `npm run dev` / `npm run start`,
 * plus UTF-8 launcher messages & smart build freshness detection for `启动A股资金雷达.bat`.
 * Zero external dependencies.
 */

const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';

const WORDMARK = [
  '  ██████╗  █████╗ ██████╗ ██╗████████╗ █████╗ ██╗         ██████╗  █████╗ ██████╗  █████╗ ██████╗ ',
  ' ██╔════╝ ██╔══██╗██╔══██╗██║╚══██╔══╝██╔══██╗██║         ██╔══██╗██╔══██╗██╔══██╗██╔══██╗██╔══██╗',
  ' ██║      ███████║██████╔╝██║   ██║   ███████║██║         ██████╔╝███████║██║  ██║███████║██████╔╝',
  ' ██║      ██╔══██║██╔═══╝ ██║   ██║   ██╔══██║██║         ██╔══██╗██╔══██║██║  ██║██╔══██║██╔══██╗',
  ' ╚██████╗ ██║  ██║██║     ██║   ██║   ██║  ██║███████╗    ██║  ██║██║  ██║██████╔╝██║  ██║██║  ██║',
  '  ╚═════╝ ╚═╝  ╚═╝╚═╝     ╚═╝   ╚═╝   ╚═╝  ╚═╝╚══════╝    ╚═╝  ╚═╝╚═╝  ╚═╝╚═════╝ ╚═╝  ╚═╝╚═╝  ╚═╝',
];

const GRADIENT_STOPS = [
  [56, 189, 248],  // sky
  [99, 102, 241],  // indigo
  [168, 85, 247],  // violet
  [244, 63, 94],   // crimson
  [245, 158, 11],  // amber
];

const IRIDESCENT_STOPS = [
  [255, 126, 179], // pastel pink
  [255, 174, 133], // peach
  [255, 241, 168], // butter yellow
  [152, 245, 196], // mint
  [114, 229, 255], // cyan
  [88, 180, 255],  // sky blue
];

function lerp(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function sampleStops(stops, t) {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const c0 = stops[idx];
  const c1 = stops[idx + 1];
  return [lerp(c0[0], c1[0], frac), lerp(c0[1], c1[1], frac), lerp(c0[2], c1[2], frac)];
}

function rgbFg(r, g, b) {
  return `\x1b[38;2;${r};${g};${b}m`;
}

function printGradientText(text, stops = GRADIENT_STOPS) {
  let out = '';
  const chars = Array.from(text);
  const len = Math.max(1, chars.length - 1);
  chars.forEach((ch, idx) => {
    if (ch === ' ') {
      out += ' ';
      return;
    }
    const [r, g, b] = sampleStops(stops, idx / len);
    out += `${rgbFg(r, g, b)}${BOLD}${ch}`;
  });
  return `${out}${RESET}`;
}

function getLatestMtimeMs(dirPath) {
  let latest = 0;
  let entries = [];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const ent of entries) {
    const full = path.join(dirPath, ent.name);
    if (ent.isDirectory()) {
      latest = Math.max(latest, getLatestMtimeMs(full));
    } else if (ent.isFile()) {
      try {
        latest = Math.max(latest, fs.statSync(full).mtimeMs);
      } catch {
        // ignore transient file errors
      }
    }
  }
  return latest;
}

function isProductionBuildFresh() {
  const cwd = process.cwd();
  const buildIdPath = path.join(cwd, '.next', 'BUILD_ID');
  let buildMtime = 0;
  try {
    buildMtime = fs.statSync(buildIdPath).mtimeMs;
  } catch {
    return false;
  }
  const srcLatest = getLatestMtimeMs(path.join(cwd, 'src'));
  let pkgMtime = 0;
  try {
    pkgMtime = fs.statSync(path.join(cwd, 'package.json')).mtimeMs;
  } catch {
    pkgMtime = 0;
  }
  let cfgMtime = 0;
  try {
    cfgMtime = fs.statSync(path.join(cwd, 'next.config.ts')).mtimeMs;
  } catch {
    cfgMtime = 0;
  }
  return buildMtime >= Math.max(srcLatest, pkgMtime, cfgMtime);
}

function getLanIpv4Urls() {
  const urls = [];
  try {
    const nets = os.networkInterfaces();
    for (const [name, list] of Object.entries(nets)) {
      const lower = name.toLowerCase();
      if (
        lower.includes('loopback') ||
        lower.includes('vethernet') ||
        lower.includes('vmware') ||
        lower.includes('meta') ||
        lower.includes('clash') ||
        lower.includes('mihomo') ||
        lower.includes('tun') ||
        lower.includes('wintun')
      ) {
        continue;
      }
      for (const iface of list ?? []) {
        if (
          iface.family === 'IPv4' &&
          !iface.internal &&
          iface.address &&
          !iface.address.startsWith('198.18.') &&
          !iface.address.startsWith('169.254.')
        ) {
          urls.push(`http://${iface.address}:3000`);
        }
      }
    }
  } catch {
    // ignore
  }
  return Array.from(new Set(urls));
}

const NOTICES = {
  init: '  [Init] 未检测到依赖目录，正在执行 npm install...',
  init_err: '\n  [Error] npm install 失败，请检查网络后重试。',
  port_busy: '  [提示] 检测到 3000 端口已有服务在运行。\n  [R] 重启服务加载最新代码  /  [O] 直接打开浏览器 (4秒后默认 R): ',
  restart: '  [Restart] 检测到 3000 端口已占用，正在自动关闭旧进程并重启...',
  auto_build: '  [Build] 检测到代码有新改动，正在自动重新构建生产包（完成后自动启动）...\n',
  build_err: '\n  [Error] 生产构建失败，请查看上方日志排查。',
  clean_lock: '  [Clean] 清理残留 Next.js 开发锁文件...',
  mode_select: '  [启动模式] 已检测到最新生产构建：\n    [P] 生产极速模式（秒开 · 含实时访问日志）\n    [D] 开发热更新模式（改代码免重启 · 完整 200 耗时日志）\n  请按键选择 [P / D]（3秒后自动进入 P 生产极速模式）: ',
  start_prod: '  [Start] 启动极速生产模式 http://localhost:3000（就绪后自动打开浏览器，窗口将输出实时请求日志）...\n',
  start_dev: '  [Start] 启动热更新开发模式 http://localhost:3000（改代码免重启，就绪后自动打开浏览器）...\n',
  stopped: '  [Stopped] 服务已退出，请查看上方日志排查。',
};

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--check-mode')) {
    process.exit(isProductionBuildFresh() ? 0 : 10);
    return;
  }
  const noticeArg = args.find((a) => a.startsWith('--notice='));
  if (noticeArg) {
    const key = noticeArg.slice('--notice='.length);
    const msg = NOTICES[key] ?? '';
    if (key === 'mode_select' || key === 'port_busy') {
      process.stdout.write(msg);
    } else {
      console.log(msg);
      if (key === 'start_prod' || key === 'start_dev') {
        const lanUrls = getLanIpv4Urls();
        if (lanUrls.length > 0) {
          console.log(`  [手机H5 / 局域网IP访问] ${lanUrls.join('  |  ')}\n`);
        }
      }
    }
    return;
  }

  if (process.env.SKIP_DEV_BANNER === '1') {
    return;
  }

  if (process.env.NO_COLOR) {
    console.log('\n  [QUANTUM RADAR] 华尔街全息量化驾驶舱 · 8市场自营终端\n');
    return;
  }

  console.log('');
  for (const line of WORDMARK) {
    console.log(printGradientText(line));
  }
  console.log('');
  console.log(
    `  ${printGradientText('QUANTUM RADAR')} ${DIM}│${RESET} ${printGradientText('✦ Hybrid Citadel Holo Fusion · 8市场机构级量化终端 ✦', IRIDESCENT_STOPS)}`
  );
  console.log(
    `  ${DIM}四阵营作战复盘与解禁排雷 · 18因子MVO与动态冲击滑点 · 3D粒子星核 · 统一OMS账本${RESET}`
  );
  console.log('');
}

try {
  main();
} catch {
  // Never block `next dev` / `next start` startup if terminal formatting encounters an exotic environment
}
