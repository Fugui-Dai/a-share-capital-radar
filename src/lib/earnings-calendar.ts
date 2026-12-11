/**
 * 财报预约披露日程（原文件名 market-calendar.ts 已更名，避免与真正的交易所交易日历
 * `trading-calendar.ts` 混淆）。用于财报窗口隔离与「事件窗口禁买」判定。
 */
import { registerServerCacheClearer } from './server-cache-registry';

interface EmAppointRow {
  SECURITY_CODE?: string;
  SECURITY_NAME_ABBR?: string;
  REPORT_DATE?: string;
  FIRST_APPOINT_DATE?: string;
  ACTUAL_PUBLISH_DATE?: string;
}

export interface EarningsScheduleItem {
  tsCode: string;
  name: string;
  reportPeriod: string;
  appointDate: string;
  daysFromToday: number;
}

export interface EarningsSchedulePayload {
  items: EarningsScheduleItem[];
  updatedAt: string;
  degraded?: boolean;
}

export interface EarningsBlackoutCheck {
  blocked: boolean;
  reason: string | null;
  item: EarningsScheduleItem | null;
}

const earningsCacheKey = '__marketEarningsScheduleCache__' as const;

registerServerCacheClearer('api-market-earnings', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  delete g[earningsCacheKey];
});

function toTsCode(code: string): string {
  const clean = code.trim();
  if (clean.startsWith('6')) return `${clean}.SH`;
  if (clean.startsWith('8') || clean.startsWith('4') || clean.startsWith('92')) {
    return `${clean}.BJ`;
  }
  return `${clean}.SZ`;
}

function fmtDateYmd(ms: number): string {
  const d = new Date(ms + 8 * 3600_000);
  return d.toISOString().slice(0, 10);
}

/**
 * Pure pre-trade earnings blackout check.
 * Blocks new A-share entries within [0, maxDaysAhead] days before scheduled earnings release
 * to prevent overnight gap-down blowouts bypassing stop-loss orders.
 */
export function checkEarningsBlackout(
  tsCode: string,
  schedule: EarningsScheduleItem[],
  maxDaysAhead = 2
): EarningsBlackoutCheck {
  if (!tsCode || !Array.isArray(schedule) || schedule.length === 0) {
    return { blocked: false, reason: null, item: null };
  }
  const norm = tsCode.trim().toUpperCase();
  const codeOnly = norm.split('.')[0];

  const match = schedule.find((item) => {
    const iNorm = item.tsCode.trim().toUpperCase();
    const iCode = iNorm.split('.')[0];
    if (iNorm !== norm && iCode !== codeOnly) return false;
    return item.daysFromToday >= 0 && item.daysFromToday <= maxDaysAhead;
  });

  if (!match) {
    return { blocked: false, reason: null, item: null };
  }

  const timing =
    match.daysFromToday === 0
      ? `今日(${match.appointDate})`
      : `${match.daysFromToday}日后(${match.appointDate})`;

  return {
    blocked: true,
    reason: `财报静默窗拦截(EARNINGS_BLACKOUT)：${match.name} ${timing} 预约披露财报(${match.reportPeriod})，防跳空暴雷禁止新开仓`,
    item: match,
  };
}

/**
 * Fetches and caches real A-share upcoming earnings appointment dates (0d to +5d)
 * from public Eastmoney DataCenter RPT_PUBLIC_BS_APPOINT.
 */
export async function fetchUpcomingEarningsSchedule(
  forceRefresh = false
): Promise<EarningsSchedulePayload> {
  const g = globalThis as unknown as Record<
    string,
    { expiresAt: number; payload: EarningsSchedulePayload } | undefined
  >;
  const cached = g[earningsCacheKey];
  if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
    return cached.payload;
  }

  try {
    const nowMs = Date.now();
    const startStr = fmtDateYmd(nowMs);
    const endStr = fmtDateYmd(nowMs + 5 * 86_400_000);
    const filter = `(FIRST_APPOINT_DATE>='${startStr}')(FIRST_APPOINT_DATE<='${endStr}')`;
    const url = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_PUBLIC_BS_APPOINT&columns=SECURITY_CODE,SECURITY_NAME_ABBR,REPORT_DATE,FIRST_APPOINT_DATE,ACTUAL_PUBLISH_DATE&filter=${encodeURIComponent(
      filter
    )}&pageSize=80&sortColumns=FIRST_APPOINT_DATE&sortTypes=1`;

    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Referer: 'https://data.eastmoney.com/',
      },
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      throw new Error(`Eastmoney earnings schedule HTTP ${res.status}`);
    }
    const json = (await res.json()) as { result?: { data?: EmAppointRow[] } };
    const rows = Array.isArray(json?.result?.data) ? json.result.data : [];
    const todayMidnight = new Date(`${startStr}T00:00:00+08:00`).getTime();

    const items: EarningsScheduleItem[] = [];
    for (const row of rows) {
      const code = String(row.SECURITY_CODE ?? '').trim();
      const name = String(row.SECURITY_NAME_ABBR ?? '').trim();
      const appointDate = String(row.FIRST_APPOINT_DATE ?? '').slice(0, 10);
      if (!code || !name || !appointDate) continue;
      // Skip if already published
      if (row.ACTUAL_PUBLISH_DATE && String(row.ACTUAL_PUBLISH_DATE).trim().length >= 10) {
        continue;
      }
      const dMs = new Date(`${appointDate}T00:00:00+08:00`).getTime();
      const daysFromToday = Number.isFinite(dMs)
        ? Math.round((dMs - todayMidnight) / 86_400_000)
        : 0;
      items.push({
        tsCode: toTsCode(code),
        name,
        reportPeriod: String(row.REPORT_DATE ?? '').slice(0, 10) || '定期报告',
        appointDate,
        daysFromToday,
      });
    }

    const payload: EarningsSchedulePayload = {
      items,
      updatedAt: new Date().toISOString(),
    };
    g[earningsCacheKey] = {
      expiresAt: Date.now() + 60 * 60_000,
      payload,
    };
    return payload;
  } catch {
    return {
      items: [],
      updatedAt: new Date().toISOString(),
      degraded: true,
    };
  }
}
