import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextResponse } from 'next/server';
import { httpGetJsonWithRetry } from '@/lib/eastmoney-etf';
import { setCachedNewsHeadlines } from '@/lib/news-catalyst';
import { getDynamicCacheTtlMs } from '@/lib/market-utils';
import { registerServerCacheClearer } from '@/lib/server-cache-registry';

export interface MarketNewsItem {
  id: string;
  title: string;
  summary: string;
  publishedAt: string;
  timeShort: string;
  source: '东财要闻' | '新浪7×24';
  isImportant: boolean;
  url: string | null;
  linkedTsCodes: string[];
}

export interface UnusualAlertItem {
  id: string;
  time: string;
  tsCode: string;
  name: string;
  typeCode: number;
  typeLabel: string;
  direction: 'bull' | 'bear';
  detail: string;
}

export interface LhbRankItem {
  tsCode: string;
  code: string;
  name: string;
  tradeDate: string;
  close: number;
  changePct: number;
  netYi: number;
  buyYi: number;
  sellYi: number;
  reason: string;
}

export interface MainForceStockRankItem {
  tsCode: string;
  code: string;
  name: string;
  price: number;
  changePct: number;
  mainNetYi: number;
  superLargeYi: number;
  mainNetPct: number;
}

export interface MarketNewsPayload {
  updatedAt: string;
  items: MarketNewsItem[];
  unusualAlerts: UnusualAlertItem[];
  unusualTotalCount?: number;
  lhbDate: string | null;
  lhbList: LhbRankItem[];
  mainBuyList: MainForceStockRankItem[];
  mainSellList: MainForceStockRankItem[];
}

const UNUSUAL_TYPE_META: Record<
  number,
  { label: string; direction: 'bull' | 'bear' }
> = {
  8201: { label: '火箭发射', direction: 'bull' },
  8202: { label: '快速反弹', direction: 'bull' },
  8193: { label: '大笔买入', direction: 'bull' },
  4: { label: '封涨停板', direction: 'bull' },
  16: { label: '打开跌停', direction: 'bull' },
  64: { label: '有大买盘', direction: 'bull' },
  8207: { label: '竞价上涨', direction: 'bull' },
  8209: { label: '高开5日线', direction: 'bull' },
  8203: { label: '高台跳水', direction: 'bear' },
  8204: { label: '加速下跌', direction: 'bear' },
  8194: { label: '大笔卖出', direction: 'bear' },
  8: { label: '封跌停板', direction: 'bear' },
  32: { label: '打开涨停', direction: 'bear' },
  128: { label: '有大卖盘', direction: 'bear' },
  8208: { label: '竞价下跌', direction: 'bear' },
};

function formatAlertTime(tm: number | string | undefined): string {
  const s = String(tm ?? '').padStart(6, '0');
  if (s.length < 6) return '--:--';
  return `${s.slice(0, 2)}:${s.slice(2, 4)}:${s.slice(4, 6)}`;
}

function parseAlertDetail(typeCode: number, rawInfo: string | undefined): string {
  const parts = String(rawInfo ?? '').split(',');
  // Volume-amount style alerts: [volShares, price, pct, amountYuan]
  if ([8193, 8194, 64, 128].includes(typeCode) && parts.length >= 4) {
    const pct = (Number(parts[2]) || 0) * 100;
    const amtWan = (Number(parts[3]) || 0) / 10000;
    const amtText =
      amtWan >= 10000
        ? `${(amtWan / 10000).toFixed(2)}亿`
        : `${Math.round(amtWan)}万`;
    const pctText = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
    return `${amtText} · ${pctText}`;
  }
  // Price-speed / limit alerts: [price, ..., pct]
  if (parts.length >= 4) {
    const pct = (Number(parts[3]) || Number(parts[2]) || 0) * 100;
    if (Number.isFinite(pct) && Math.abs(pct) < 50) {
      return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
    }
  }
  return '';
}

async function fetchUnusualAlerts(): Promise<{
  items: UnusualAlertItem[];
  totalCount: number;
}> {
  try {
    const types = '8201,8202,8193,4,32,64,8207,8204,8203,8194,8,16,128,8208';
    const url = `https://push2ex.eastmoney.com/getAllStockChanges?type=${types}&pageindex=0&pagesize=20000&ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wzchanges`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Referer: 'https://quote.eastmoney.com/changes/',
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return { items: [], totalCount: 0 };
    const json = (await res.json()) as {
      data?: {
        tc?: number;
        allstock?: {
          tm?: number;
          c?: string;
          m?: number;
          n?: string;
          t?: number;
          i?: string;
        }[];
      };
    };
    const rows = json?.data?.allstock ?? [];
    const totalCount = Number(json?.data?.tc) || rows.length;
    const out: UnusualAlertItem[] = [];
    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const code = String(r.c || '').trim();
      const name = String(r.n || '').trim();
      const typeCode = Number(r.t) || 0;
      const meta = UNUSUAL_TYPE_META[typeCode];
      if (!/^\d{6}$/.test(code) || !name || !meta) continue;
      const tsCode =
        r.m === 1 ? `${code}.SH` : stockCodeToTsCode(code);
      out.push({
        id: `ua-${r.tm}-${code}-${typeCode}-${idx}`,
        time: formatAlertTime(r.tm),
        tsCode,
        name,
        typeCode,
        typeLabel: meta.label,
        direction: meta.direction,
        detail: parseAlertDetail(typeCode, r.i),
      });
    }
    return { items: out, totalCount };
  } catch {
    return { items: [], totalCount: 0 };
  }
}

interface EmFastNewsRow {
  code?: string;
  title?: string;
  summary?: string;
  showTime?: string;
  stockList?: string[];
}

interface SinaFeedRow {
  id?: number | string;
  rich_text?: string;
  create_time?: string;
  docurl?: string;
}

let newsCache: {
  expiresAt: number;
  payload: MarketNewsPayload | null;
} = {
  expiresAt: 0,
  payload: null,
};

let lhbCache: {
  expiresAt: number;
  date: string | null;
  list: LhbRankItem[];
} = {
  expiresAt: 0,
  date: null,
  list: [],
};

registerServerCacheClearer('api-market-news', () => {
  newsCache = { expiresAt: 0, payload: null };
  lhbCache = { expiresAt: 0, date: null, list: [] };
});

function stockCodeToTsCode(code: string): string {
  const c = String(code || '').trim();
  if (/^6/.test(c)) return `${c}.SH`;
  if (/^[03]/.test(c)) return `${c}.SZ`;
  return `${c}.BJ`;
}

async function fetchDailyLhbList(): Promise<{
  date: string | null;
  list: LhbRankItem[];
}> {
  const now = Date.now();
  if (now < lhbCache.expiresAt && lhbCache.list.length > 0) {
    return { date: lhbCache.date, list: lhbCache.list };
  }
  try {
    const url =
      'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_DAILYBILLBOARD_DETAILSNEW&columns=SECURITY_CODE,SECURITY_NAME_ABBR,TRADE_DATE,EXPLANATION,CLOSE_PRICE,CHANGE_RATE,BILLBOARD_NET_AMT,BILLBOARD_BUY_AMT,BILLBOARD_SELL_AMT&pageSize=80&sortColumns=TRADE_DATE,BILLBOARD_NET_AMT&sortTypes=-1,-1';
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Referer: 'https://data.eastmoney.com/',
      },
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) return { date: lhbCache.date, list: lhbCache.list };
    const json = (await res.json()) as {
      result?: {
        data?: {
          SECURITY_CODE?: string;
          SECURITY_NAME_ABBR?: string;
          TRADE_DATE?: string;
          EXPLANATION?: string;
          CLOSE_PRICE?: number;
          CHANGE_RATE?: number;
          BILLBOARD_NET_AMT?: number;
          BILLBOARD_BUY_AMT?: number;
          BILLBOARD_SELL_AMT?: number;
        }[];
      };
    };
    const raw = json?.result?.data ?? [];
    const latestDate = raw[0]?.TRADE_DATE?.slice(0, 10) ?? null;
    if (!latestDate) return { date: null, list: [] };

    const dedup = new Map<string, LhbRankItem>();
    for (const r of raw) {
      const d = r.TRADE_DATE?.slice(0, 10) ?? '';
      if (d !== latestDate) continue;
      const code = String(r.SECURITY_CODE || '').trim();
      const name = String(r.SECURITY_NAME_ABBR || '').trim();
      if (!/^\d{6}$/.test(code) || !name) continue;
      const netYi = Number(((Number(r.BILLBOARD_NET_AMT) || 0) / 1e8).toFixed(2));
      const prev = dedup.get(code);
      if (prev && Math.abs(prev.netYi) >= Math.abs(netYi)) continue;
      dedup.set(code, {
        tsCode: stockCodeToTsCode(code),
        code,
        name,
        tradeDate: d,
        close: Number(r.CLOSE_PRICE) || 0,
        changePct: Number((Number(r.CHANGE_RATE) || 0).toFixed(2)),
        netYi,
        buyYi: Number(((Number(r.BILLBOARD_BUY_AMT) || 0) / 1e8).toFixed(2)),
        sellYi: Number(((Number(r.BILLBOARD_SELL_AMT) || 0) / 1e8).toFixed(2)),
        reason: String(r.EXPLANATION || '').trim(),
      });
    }
    const list = Array.from(dedup.values()).sort(
      (a, b) => Math.abs(b.netYi) - Math.abs(a.netYi)
    );
    if (list.length > 0) {
      lhbCache = { expiresAt: now + 120_000, date: latestDate, list };
    }
    return { date: latestDate, list };
  } catch {
    return { date: lhbCache.date, list: lhbCache.list };
  }
}

interface SinaMoneyFlowRow {
  symbol?: string;
  name?: string;
  trade?: string | number;
  changeratio?: string | number;
  netamount?: string | number;
  r0_net?: string | number;
  ratioamount?: string | number;
}

/** 新浪全 A 主力资金净流入/净流出排行兜底（东方财富 push2 断连时无缝接管） */
async function fetchSinaMainForceRank(po: 0 | 1): Promise<MainForceStockRankItem[]> {
  try {
    const asc = po === 1 ? 0 : 1;
    const url = `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_ssggzj?page=1&num=80&sort=netamount&asc=${asc}&bankuai=&shichang=`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Referer: 'https://vip.stock.finance.sina.com.cn/',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const rows = (await res.json()) as SinaMoneyFlowRow[];
    if (!Array.isArray(rows) || rows.length === 0) return [];
    const out: MainForceStockRankItem[] = [];
    for (const r of rows) {
      const rawSym = String(r.symbol ?? '').trim().toLowerCase();
      // 仅保留 A 股个股（过滤货币/债券 ETF 如 sh511xxx）
      const m = /^(sh|sz|bj)(\d{6})$/.exec(rawSym);
      if (!m) continue;
      const prefix = m[1];
      const code = m[2];
      const isAShareStock =
        (prefix === 'sh' && (code.startsWith('60') || code.startsWith('68'))) ||
        (prefix === 'sz' && (code.startsWith('00') || code.startsWith('30'))) ||
        (prefix === 'bj' && /^[489]/.test(code));
      if (!isAShareStock) continue;

      const name = String(r.name ?? '').trim();
      if (!name) continue;
      const mainNetYi = Number(((Number(r.netamount) || 0) / 1e8).toFixed(2));
      if (po === 1 && mainNetYi <= 0) continue;
      if (po === 0 && mainNetYi >= 0) continue;
      const superLargeYi = Number(((Number(r.r0_net) || 0) / 1e8).toFixed(2));
      const mainNetPct = Number(((Number(r.ratioamount) || 0) * 100).toFixed(2));
      const changePct = Number(((Number(r.changeratio) || 0) * 100).toFixed(2));
      const price = Number(r.trade) || 0;
      const tsCode = `${code}.${prefix.toUpperCase()}`;
      out.push({
        tsCode,
        code,
        name,
        price,
        changePct,
        mainNetYi,
        superLargeYi,
        mainNetPct,
      });
      if (out.length >= 45) break;
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchMainForceRank(po: 0 | 1): Promise<MainForceStockRankItem[]> {
  try {
    const url = `http://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=45&po=${po}&np=1&ut=bd1d9ddb04089700cf9c27f6f7426281&fltt=2&invt=2&fid=f62&fs=m:0+t:6+f:!2,m:0+t:13+f:!2,m:0+t:80+f:!2,m:1+t:2+f:!2,m:1+t:23+f:!2&fields=f12,f13,f14,f2,f3,f62,f184,f66`;
    const json = await httpGetJsonWithRetry<{
      data?: {
        diff?: {
          f2?: number;
          f3?: number;
          f12?: string;
          f13?: number;
          f14?: string;
          f62?: number;
          f66?: number;
          f184?: number;
        }[];
      };
    }>(url, 1);
    const diff = json?.data?.diff ?? [];
    const out: MainForceStockRankItem[] = [];
    for (const r of diff) {
      const code = String(r.f12 || '').trim();
      const name = String(r.f14 || '').trim();
      const mainNetYi = Number(((Number(r.f62) || 0) / 1e8).toFixed(2));
      if (!/^\d{6}$/.test(code) || !name) continue;
      if (po === 1 && mainNetYi <= 0) continue;
      if (po === 0 && mainNetYi >= 0) continue;
      const tsCode = r.f13 === 1 ? `${code}.SH` : stockCodeToTsCode(code);
      out.push({
        tsCode,
        code,
        name,
        price: Number(r.f2) || 0,
        changePct: Number((Number(r.f3) || 0).toFixed(2)),
        mainNetYi,
        superLargeYi: Number(((Number(r.f66) || 0) / 1e8).toFixed(2)),
        mainNetPct: Number((Number(r.f184) || 0).toFixed(2)),
      });
    }
    if (out.length > 0) return out;
  } catch {
    // Fallback to Sina MoneyFlow below
  }
  return fetchSinaMainForceRank(po);
}

const IMPORTANT_RE =
  /央行|证监会|国务院|发改委|财政部|降准|降息|重磅|印花税|汇金|国家队|ETF|涨停|跌停|算力|DeepSeek|芯片|回购|分红|两融|关税|刺激|消费|AI/i;

function emSecidToTsCode(secid: string): string | null {
  const m = String(secid || '').match(/^([01])\.(\d{6})$/);
  if (!m) return null;
  return m[1] === '1' ? `${m[2]}.SH` : `${m[2]}.SZ`;
}

function splitSinaRichText(raw: string): { title: string; summary: string } {
  const clean = raw.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const bracketMatch = clean.match(/^【([^】]{4,48})】(.*)$/);
  if (bracketMatch) {
    return {
      title: bracketMatch[1].trim(),
      summary: (bracketMatch[2] || '').trim() || bracketMatch[1].trim(),
    };
  }
  const shortTitle =
    clean.length > 52 ? `${clean.slice(0, 52).trim()}...` : clean;
  return { title: shortTitle, summary: clean };
}

async function handleGET() {
  await connection();
  const now = Date.now();
  if (now < newsCache.expiresAt && newsCache.payload) {
    return NextResponse.json(newsCache.payload);
  }

  try {
    const [
      em101Res,
      em102Res,
      sina1Res,
      sina2Res,
      unusualRes,
      lhbRes,
      mainBuyList,
      mainSellList,
    ] = await Promise.all([
      fetch(
        'https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_news_col&fastColumn=101&sortEnd=&pageSize=100&req_trace=1',
        {
          cache: 'no-store',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Referer: 'https://kuaixun.eastmoney.com/',
          },
          signal: AbortSignal.timeout(5500),
        }
      ).catch(() => null),
      fetch(
        'https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_news_col&fastColumn=102&sortEnd=&pageSize=200&req_trace=1',
        {
          cache: 'no-store',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Referer: 'https://kuaixun.eastmoney.com/',
          },
          signal: AbortSignal.timeout(5500),
        }
      ).catch(() => null),
      fetch(
        'https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=100&zhibo_id=152&tag_id=0&dire=f&dpc=1',
        {
          cache: 'no-store',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Referer: 'https://finance.sina.com.cn/7x24/',
          },
          signal: AbortSignal.timeout(5500),
        }
      ).catch(() => null),
      fetch(
        'https://zhibo.sina.com.cn/api/zhibo/feed?page=2&page_size=100&zhibo_id=152&tag_id=0&dire=f&dpc=1',
        {
          cache: 'no-store',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Referer: 'https://finance.sina.com.cn/7x24/',
          },
          signal: AbortSignal.timeout(5500),
        }
      ).catch(() => null),
      fetchUnusualAlerts(),
      fetchDailyLhbList(),
      fetchMainForceRank(1),
      fetchMainForceRank(0),
    ]);

    const merged: MarketNewsItem[] = [];

    const parseEmList = async (
      res: Response | null,
      forceImportant: boolean
    ) => {
      if (!res || !res.ok) return;
      try {
        const json = (await res.json()) as {
          data?: { fastNewsList?: EmFastNewsRow[] };
        };
        for (const row of json?.data?.fastNewsList ?? []) {
          const title = String(row.title || '').trim();
          const publishedAt = String(row.showTime || '').trim();
          if (!title || !publishedAt) continue;
          const linkedTsCodes = (row.stockList ?? [])
            .map(emSecidToTsCode)
            .filter((c): c is string => Boolean(c));
          const code = String(row.code || '').trim();
          merged.push({
            id: `em-${code || publishedAt}-${title.slice(0, 8)}`,
            title,
            summary: String(row.summary || title).trim(),
            publishedAt,
            timeShort: publishedAt.slice(5, 16) || publishedAt,
            source: '东财要闻',
            isImportant: forceImportant || IMPORTANT_RE.test(title),
            url: code ? `https://finance.eastmoney.com/a/${code}.html` : null,
            linkedTsCodes,
          });
        }
      } catch {
        // ignore malformed upstream payload
      }
    };

    const parseSinaList = async (res: Response | null) => {
      if (!res || !res.ok) return;
      try {
        const json = (await res.json()) as {
          result?: { data?: { feed?: { list?: SinaFeedRow[] } } };
        };
        for (const row of json?.result?.data?.feed?.list ?? []) {
          const raw = String(row.rich_text || '').trim();
          const publishedAt = String(row.create_time || '').trim();
          if (!raw || !publishedAt) continue;
          const { title, summary } = splitSinaRichText(raw);
          merged.push({
            id: `sina-${row.id ?? publishedAt}`,
            title,
            summary,
            publishedAt,
            timeShort: publishedAt.slice(5, 16) || publishedAt,
            source: '新浪7×24',
            isImportant: IMPORTANT_RE.test(`${title} ${summary}`),
            url: row.docurl ? String(row.docurl) : null,
            linkedTsCodes: [],
          });
        }
      } catch {
        // ignore malformed upstream payload
      }
    };

    await Promise.all([
      parseEmList(em101Res, true),
      parseEmList(em102Res, false),
      parseSinaList(sina1Res),
      parseSinaList(sina2Res),
    ]);

    // Sort newest first, deduplicate cleanly without artificial item count limits
    merged.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

    const seenKeys = new Set<string>();
    const deduped: MarketNewsItem[] = [];
    for (const item of merged) {
      const normKey = item.title
        .replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '')
        .slice(0, 14);
      if (!normKey || seenKeys.has(normKey)) continue;
      seenKeys.add(normKey);
      deduped.push(item);
    }

    const payload: MarketNewsPayload = {
      updatedAt: new Date().toISOString(),
      items: deduped,
      unusualAlerts: unusualRes.items,
      unusualTotalCount: unusualRes.totalCount,
      lhbDate: lhbRes.date,
      lhbList: lhbRes.list,
      mainBuyList,
      mainSellList,
    };

    if (deduped.length > 0) {
      setCachedNewsHeadlines(
        deduped.map((it) => ({
          title: it.title,
          summary: it.summary,
          publishedAt: it.publishedAt,
        }))
      );
      newsCache = {
        expiresAt: now + getDynamicCacheTtlMs(5_000, 30_000),
        payload,
      };
    }
    return NextResponse.json(payload);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '财经快讯获取失败', items: [] },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
