import { describe, expect, it } from 'vitest';
import {
  CN_CALENDAR_YEARS,
  CN_HOLIDAYS,
  getAShareCalendarStatus,
  getBeijingDateStr,
  isCNCalendarYearCovered,
  uncoveredCalendarReason,
} from '@/lib/trading-calendar';
import { isAShareAutoTradingSession, isAShareTradingDay, isAShareTradingSession } from '@/lib/ashare-time';

/** 北京时间 10:00 对应 UTC 02:00 */
const bj = (iso: string) => new Date(`${iso}T02:00:00.000Z`);

describe('A 股交易日历（官方休市安排）', () => {
  it('工作日假期被判为休市：2026 国庆 / 2025 春节 / 2024 清明', () => {
    const nationalDay = getAShareCalendarStatus(bj('2026-10-01'));
    expect(nationalDay.isTradingDay).toBe(false);
    expect(nationalDay.holidayName).toBe('国庆节');

    const springFestival = getAShareCalendarStatus(bj('2025-01-29'));
    expect(springFestival.isTradingDay).toBe(false);
    expect(springFestival.holidayName).toBe('春节');

    const qingming = getAShareCalendarStatus(bj('2024-04-04'));
    expect(qingming.isTradingDay).toBe(false);
    expect(qingming.holidayName).toBe('清明节');
  });

  it('假期结束后的首个工作日恢复交易', () => {
    expect(getAShareCalendarStatus(bj('2026-10-08')).isTradingDay).toBe(true);
    expect(getAShareCalendarStatus(bj('2026-02-24')).isTradingDay).toBe(true);
    expect(getAShareCalendarStatus(bj('2024-02-19')).isTradingDay).toBe(true);
  });

  it('普通周末休市', () => {
    // 2026-12-12 是周六
    expect(getAShareCalendarStatus(bj('2026-12-12')).isWeekend).toBe(true);
    expect(getAShareCalendarStatus(bj('2026-12-12')).isTradingDay).toBe(false);
  });

  it('休市日的 10:00 不再被判定为盘中会话', () => {
    expect(isAShareTradingSession(bj('2026-10-01'))).toBe(false);
    expect(isAShareTradingDay(bj('2026-10-01'))).toBe(false);
  });

  it('正常交易日 10:00 允许自动交易', () => {
    expect(isAShareAutoTradingSession(bj('2026-12-11'))).toBe(true);
  });

  it('日历未覆盖的年份 fail-closed：允许展示，但禁止 AI 自动开仓', () => {
    const future = bj('2030-06-03'); // 周一
    const status = getAShareCalendarStatus(future);
    expect(status.yearCovered).toBe(false);
    expect(status.isTradingDay).toBe(true); // 展示层仍按工作日
    expect(isCNCalendarYearCovered(2030)).toBe(false);
    expect(isCNCalendarYearCovered(2027)).toBe(true);
    expect(isAShareAutoTradingSession(future)).toBe(false);
    expect(uncoveredCalendarReason(future)).toContain('2030');
    expect(uncoveredCalendarReason(bj('2026-12-11'))).toBeNull();
  });

  it('北京时区日期不受宿主时区影响', () => {
    // UTC 2026-12-10T16:30 = 北京 2026-12-11 00:30
    expect(getBeijingDateStr(new Date('2026-12-10T16:30:00.000Z'))).toBe('2026-12-11');
  });

  it('2027 休市安排已入库：元旦 / 春节 / 劳动节 / 国庆边界', () => {
    expect(isAShareAutoTradingSession(bj('2027-01-01'))).toBe(false); // 周五元旦
    expect(getAShareCalendarStatus(bj('2027-01-04')).isTradingDay).toBe(true);
    expect(getAShareCalendarStatus(bj('2027-02-05')).isTradingDay).toBe(false); // 除夕
    expect(getAShareCalendarStatus(bj('2027-02-12')).isTradingDay).toBe(false);
    expect(getAShareCalendarStatus(bj('2027-02-15')).isTradingDay).toBe(true); // 节后首日
    expect(getAShareCalendarStatus(bj('2027-05-04')).isTradingDay).toBe(false);
    expect(getAShareCalendarStatus(bj('2027-10-04')).isTradingDay).toBe(false);
    expect(getAShareCalendarStatus(bj('2027-10-08')).isTradingDay).toBe(true);
  });

  it('日历表自身一致性：所有休市日期都落在已声明年份内，且每年至少有 5 天休市', () => {
    const perYear = new Map<number, number>();
    for (const day of Object.keys(CN_HOLIDAYS)) {
      const year = Number(day.slice(0, 4));
      expect(CN_CALENDAR_YEARS).toContain(year);
      perYear.set(year, (perYear.get(year) ?? 0) + 1);
    }
    for (const year of CN_CALENDAR_YEARS) {
      expect(perYear.get(year) ?? 0).toBeGreaterThanOrEqual(5);
    }
  });

  it('已覆盖年份必须连续且包含当前年（避免多年后悄悄失效）', () => {
    const sorted = [...CN_CALENDAR_YEARS].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i]).toBe(sorted[i - 1] + 1);
    }
    expect(sorted[sorted.length - 1]).toBeGreaterThanOrEqual(new Date().getFullYear());
  });
});
