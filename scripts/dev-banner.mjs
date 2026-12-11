import crypto from 'node:crypto';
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

const OWNER_KEY_MIN_LEN = 16;
const ENV_LOCAL_FILE = path.join(process.cwd(), '.env.local');
const OWNER_KEY_RE = /^\s*(?:export\s+)?QR_OWNER_KEY\s*=\s*(.*)$/;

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

function readEnvLocalOwnerKey() {
  try {
    if (!fs.existsSync(ENV_LOCAL_FILE)) return null;
    const raw = fs.readFileSync(ENV_LOCAL_FILE, 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const m = OWNER_KEY_RE.exec(line);
      if (!m) continue;
      const v = m[1].trim().replace(/^["']|["']$/g, '');
      if (v.length >= OWNER_KEY_MIN_LEN) return v;
    }
  } catch {
    // .env.local 不可读时按未配置处理
  }
  return null;
}

/**
 * 主机密钥（QR_OWNER_KEY）是区分「本机主人」与「同网段访客」的唯一可信凭据：
 * 未配置时服务端只能依据 Host / X-Forwarded-For 判定，而这些请求头可被局域网任意伪造。
 * 因此首次启动自动生成并写入 .env.local（已被 .gitignore 忽略），并打印一次性认领链接。
 */
function ensureOwnerKey() {
  const fromEnv = (process.env.QR_OWNER_KEY ?? '').trim();
  if (fromEnv.length >= OWNER_KEY_MIN_LEN) {
    return { url: null, created: false, source: 'env' };
  }
  const existing = readEnvLocalOwnerKey();
  if (existing) {
    return { url: `http://localhost:3000/?ownerKey=${existing}`, created: false, source: 'env.local' };
  }
  const key = crypto.randomBytes(18).toString('base64url');
  try {
    let raw = '';
    if (fs.existsSync(ENV_LOCAL_FILE)) {
      raw = fs.readFileSync(ENV_LOCAL_FILE, 'utf-8');
    }
    const lines = raw.split(/\r?\n/);
    let replaced = false;
    const nextLines = lines.map((line) => {
      if (!OWNER_KEY_RE.test(line)) return line;
      replaced = true;
      return `QR_OWNER_KEY=${key}`;
    });
    let content = nextLines.join('\n');
    if (!replaced) {
      if (content.length > 0 && !content.endsWith('\n')) content += '\n';
      // 已有空的 QR_OWNER_KEY= 行时上面会就地替换，避免「先空行后有效行」导致 dotenv 取到空值
      if (content.trim().length === 0) {
        content = '# Auto-generated by scripts/dev-banner.mjs · host owner key (never commit)\n';
      }
      content += `QR_OWNER_KEY=${key}\n`;
    } else if (!content.endsWith('\n')) {
      content += '\n';
    }
    fs.writeFileSync(ENV_LOCAL_FILE, content, 'utf-8');
  } catch {
    return { url: null, created: false, source: 'failed' };
  }
  return { url: `http://localhost:3000/?ownerKey=${key}`, created: true, source: 'generated' };
}

function printOwnerKeyNotice(info) {
  if (info.source === 'failed') {
    console.log(
      `  ${DIM}[主机密钥] 无法写入 .env.local，本机与局域网均按回环请求头判定（存在被伪造风险），建议手动配置 QR_OWNER_KEY。${RESET}`
    );
    return;
  }
  if (!info.url) return;
  const head = info.created ? '已生成本机专属 QR_OWNER_KEY 并写入 .env.local' : '检测到 .env.local 中的 QR_OWNER_KEY';
  console.log(`  ${DIM}[主机密钥] ${head}${RESET}`);
  console.log(`  ${DIM}[主机密钥] 首次请用本机浏览器打开（一次即可，有效期 1 年）：${RESET}`);
  console.log(`  ${BOLD}${info.url}${RESET}`);
  console.log(
    `  ${DIM}[主机密钥] 未认领时本机进入访客沙箱；局域网设备始终是独立沙箱，无法触碰主机账本。${RESET}`
  );
  console.log('');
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
  // 主机密钥必须在 next dev / next start 之前就位，且不受 --notice / SKIP_DEV_BANNER 影响
  const ownerKeyInfo = ensureOwnerKey();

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
        if (ownerKeyInfo.url) {
          console.log(`  [主机密钥] 首次请用本机浏览器打开认领（一次即可）：${ownerKeyInfo.url}\n`);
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
    printOwnerKeyNotice(ownerKeyInfo);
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
  printOwnerKeyNotice(ownerKeyInfo);
}

try {
  main();
} catch {
  // Never block `next dev` / `next start` startup if terminal formatting encounters an exotic environment
}
