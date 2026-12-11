import { getAShareCalendarStatus } from './trading-calendar';

/**
 * Maps an A-share intraday HH:mm or HHmm timestamp onto [0, 1] across the
 * fixed 240-minute trading session (09:30-11:30 = 0..0.5, 13:00-15:00 = 0.5..1).
 */
export function timeToTradingProgress(rawTime: string): number {
  const digits = rawTime.replace(/[^0-9]/g, '');
  if (digits.length < 4) return 0;
  const hh = Number(digits.slice(0, 2));
  const mm = Number(digits.slice(2, 4));
  const totalMins = hh * 60 + mm;

  const amStart = 9 * 60 + 30; // 570
  const amEnd = 11 * 60 + 30; // 690
  const pmStart = 13 * 60; // 780
  const pmEnd = 15 * 60; // 900

  if (totalMins <= amStart) return 0;
  if (totalMins <= amEnd) return (totalMins - amStart) / 240;
  if (totalMins < pmStart) return 0.5;
  if (totalMins <= pmEnd) return 0.5 + (totalMins - pmStart) / 240;
  return 1;
}

export const TRADING_AXIS_TICKS = [
  { label: '09:30', progress: 0 },
  { label: '10:30', progress: 0.25 },
  { label: '11:30/13:00', progress: 0.5 },
  { label: '14:00', progress: 0.75 },
  { label: '15:00', progress: 1 },
];

export const TRADING_HALF_HOUR_TICKS = [
  { label: '09:30', progress: 0 },
  { label: '10:00', progress: 0.125 },
  { label: '10:30', progress: 0.25 },
  { label: '11:00', progress: 0.375 },
  { label: '11:30/13:00', progress: 0.5 },
  { label: '13:30', progress: 0.625 },
  { label: '14:00', progress: 0.75 },
  { label: '14:30', progress: 0.875 },
  { label: '15:00', progress: 1 },
];

export function formatHHMM(rawTime: string): string {
  const digits = rawTime.replace(/[^0-9]/g, '');
  if (digits.length < 4) return rawTime;
  return `${digits.slice(0, 2)}:${digits.slice(2, 4)}`;
}

/**
 * Checks whether the Beijing date is an actual A-share trading day
 * (weekday AND not an exchange holiday). Holiday data lives in `trading-calendar.ts`.
 */
export function isAShareTradingDay(now: Date = new Date()): boolean {
  return getAShareCalendarStatus(now).isTradingDay;
}

/**
 * Checks whether Beijing time is in the pre-open auction window (Mon-Fri 09:15-09:29),
 * before continuous trading and real sector money flow begin at 09:30.
 */
export function isASharePreOpenAuction(now: Date = new Date()): boolean {
  if (!isAShareTradingDay(now)) return false;
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  return mins >= 9 * 60 + 15 && mins < 9 * 60 + 30;
}

export type AShareSessionPhase =
  | 'pre_open'
  | 'morning'
  | 'midday_close'
  | 'afternoon'
  | 'day_close';

/**
 * Classifies current Beijing market session phase for midday/closing desk summaries.
 */
export function getAShareSessionPhase(
  now: Date = new Date()
): AShareSessionPhase {
  if (!isAShareTradingDay(now)) return 'day_close';
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  if (mins >= 9 * 60 + 15 && mins < 9 * 60 + 30) return 'pre_open';
  if (mins >= 9 * 60 + 30 && mins <= 11 * 60 + 30) return 'morning';
  if (mins > 11 * 60 + 30 && mins < 13 * 60) return 'midday_close';
  if (mins >= 13 * 60 && mins <= 15 * 60) return 'afternoon';
  return 'day_close';
}

/**
 * Checks whether Beijing time is within an active A-share trading session
 * (Mon-Fri 09:15-11:35 or 12:55-15:05).
 */
export function isAShareTradingSession(now: Date = new Date()): boolean {
  if (!isAShareTradingDay(now)) return false;
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  return (mins >= 9 * 60 + 15 && mins <= 11 * 60 + 35) || (mins >= 12 * 60 + 55 && mins <= 15 * 60 + 5);
}

/**
 * 自动交易门控：在 `isAShareTradingSession` 之上叠加「交易日历必须已覆盖当年」的硬约束。
 *
 * 未覆盖年份（官方休市安排尚未入库）时 fail-closed：宁可暂停 AI 开仓，也不能在
 * 未知假期按陈旧收盘价撮合。人工委托不受此函数影响（走限价挂单）。
 */
export function isAShareAutoTradingSession(now: Date = new Date()): boolean {
  if (!getAShareCalendarStatus(now).yearCovered) return false;
  return isAShareTradingSession(now);
}

/**
 * Generates recent A-share quarterly report periods dynamically relative to Beijing date.
 */
export function getRecentQuarterOptions(
  count = 6,
  now: Date = new Date()
): { value: string; label: string }[] {
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  const yr = bj.getUTCFullYear();
  const mmdd = (bj.getUTCMonth() + 1) * 100 + bj.getUTCDate();

  const anchors = [
    { suffix: '1231', tag: '年报 (12-31)' },
    { suffix: '0930', tag: '三季报 (09-30)' },
    { suffix: '0630', tag: '半年报 (06-30)' },
    { suffix: '0331', tag: '一季报 (03-31)' },
  ];

  // Include all quarters that have already ended or are within the current quarter window
  const list: { value: string; label: string }[] = [];
  for (let y = yr; y >= yr - 2 && list.length < count; y--) {
    for (const a of anchors) {
      if (y === yr && Number(a.suffix) > mmdd && !(a.suffix === '1231' && mmdd >= 1201)) {
        continue;
      }
      list.push({ value: `${y}${a.suffix}`, label: `${y} ${a.tag}` });
      if (list.length >= count) break;
    }
  }
  return list;
}
