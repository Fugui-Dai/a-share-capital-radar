# 交易日历维护手册

## 为什么需要

`isAShareTradingDay` 早期只判「周一到周五」，导致国庆 / 春节 / 清明等**落在工作日的假期**
被判定为开市：

- 服务端 24h 守护与前端自动巡检会在休市日继续跑 AI 策略；
- A 股行情接口在休市日仍返回最近一个交易日的收盘价（不是错误），
- 结果就是**按陈旧收盘价撮合下单**，直接违反「零合成数据、100% 实盘驱动」红线。

## 现在怎么做

1. 官方休市安排集中在 [`src/lib/trading-calendar.ts`](../src/lib/trading-calendar.ts)
   的 `CN_HOLIDAYS`（键为 `YYYY-MM-DD`，值为节假日名称）。
2. 已覆盖年份记录在 `CN_CALENDAR_YEARS`（当前 2024–2027：2024–2026 来自沪深北交易所公告，
   2027 来自《国务院办公厅关于 2027 年部分节假日安排的通知》国办发明电〔2026〕10 号；
   交易所 2027 公告发布后需逐条复核）。
3. 判定链路：
   `isAShareTradingDay` → `getAShareCalendarStatus().isTradingDay`（周末 或 节假日 → 休市）；
   `isAShareAutoTradingSession` = 交易时段 **且** 当年日历已覆盖。
   **所有撮合入口**（`/api/paper` 挂单撮合、`/api/paper/autopilot`、24h 守护、`/api/paper/trade`）
   都必须走 `isAShareAutoTradingSession`，且 `force` 参数**不得**绕过交易日判定。
4. **未覆盖年份 fail-closed**：`isAShareAutoTradingSession()` 返回 `false`，
   自动开仓全部暂停，人工委托退化为「只能挂限价单，开盘后撮合」。

## 每年 12 月的维护动作

国务院通常 11 月发布次年放假安排，交易所在 12 月中下旬发布次年《部分节假日休市安排》。拿到公告后：

1. 把次年所有休市日期（含落在周末的日期，便于与公告逐条核对）加进 `CN_HOLIDAYS`；
2. 把年份加进 `CN_CALENDAR_YEARS`；
3. 跑 `npx vitest run src/lib/__tests__/trading-calendar.test.ts`；
4. 抽查三个日期：元旦、春节首个工作日、国庆首个工作日。

## 已知边界

- 只覆盖 A 股（沪深北）。港股 / 美股 / 日股等海外市场的开市判定走各自行情源的
  `sessionOpen` 与 `quoteStale` 标记，不依赖本表。
- **A 股链路目前没有逐笔停牌/报价新鲜度校验**：`/api/paper/trade` 只用「取到报价且价格 > 0」
  作为可交易前提，未比对报价日期。临时休市（台风、突发公告）无法预知，遇此类情况请关闭
  AI 托管，只用人工限价单。
- 北交所与沪深休市安排一致，无需单独维护。

## 一致性校验

`GET /api/health` 会返回当日 `tradingCalendar`（`date` / `isTradingDay` / `holidayName` / `yearCovered`），
可用来快速核对线上判定与手头日历是否一致。
