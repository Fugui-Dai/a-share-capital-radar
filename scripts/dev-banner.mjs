/**
 * Prints a clean TrueColor ASCII typography banner on `npm run dev` / `npm run start`.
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

function lerp(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function sampleGradient(t) {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (GRADIENT_STOPS.length - 1);
  const idx = Math.min(GRADIENT_STOPS.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const c0 = GRADIENT_STOPS[idx];
  const c1 = GRADIENT_STOPS[idx + 1];
  return [lerp(c0[0], c1[0], frac), lerp(c0[1], c1[1], frac), lerp(c0[2], c1[2], frac)];
}

function rgbFg(r, g, b) {
  return `\x1b[38;2;${r};${g};${b}m`;
}

function printGradientText(text) {
  let out = '';
  const chars = Array.from(text);
  const len = Math.max(1, chars.length - 1);
  chars.forEach((ch, idx) => {
    if (ch === ' ') {
      out += ' ';
      return;
    }
    const [r, g, b] = sampleGradient(idx / len);
    out += `${rgbFg(r, g, b)}${BOLD}${ch}`;
  });
  return `${out}${RESET}`;
}

function main() {
  if (process.env.SKIP_DEV_BANNER === '1') {
    return;
  }

  if (process.env.NO_COLOR) {
    console.log('\n  [CAPITAL RADAR · QUANT PRO] A股资金雷达 · 华尔街7市场自营量化终端\n');
    return;
  }

  console.log('');
  for (const line of WORDMARK) {
    console.log(printGradientText(line));
  }
  console.log('');
  console.log(
    `  ${printGradientText('CAPITAL RADAR · QUANT PRO')} ${DIM}│${RESET} ${BOLD}A股资金雷达 & 7市场自营量化终端${RESET}`
  );
  console.log(
    `  ${DIM}国家队ETF底仓 · 12因子行业中性化Alpha · 实时五档逐笔盘口 · 统一OMS台账${RESET}`
  );
  console.log('');
}

try {
  main();
} catch {
  // Never block `next dev` startup if terminal formatting encounters an exotic environment
}
