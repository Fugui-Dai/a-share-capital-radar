import { withTenantRoute } from '@/lib/tenant-route';
import { NextRequest, NextResponse } from 'next/server';
import { matchNationalTeamInstitution } from '@/lib/constants';
import {
  buildHoldingsSummary,
  readConfig,
  readIndustryMapCache,
  writeConfig,
  writeHoldingsCache,
  writeIndustryMapCache,
} from '@/lib/storage';
import { HoldingChangeType, HoldingRecord } from '@/lib/types';

interface TushareResponse {
  code: number;
  msg: string;
  data?: {
    fields: string[];
    items: (string | number | null)[][];
  };
}

interface EastmoneyDatacenterRes<T> {
  success: boolean;
  message?: string;
  result?: {
    pages: number;
    count: number;
    data: T[];
  };
}

interface EmFreeholderRow {
  SECUCODE: string;
  SECURITY_CODE: string;
  SECURITY_NAME_ABBR: string;
  END_DATE: string;
  NOTICE_DATE: string;
  HOLDER_NAME: string;
  HOLD_NUM: number;
  FREE_HOLDNUM_RATIO: number;
  HOLDER_MARKET_CAP: number;
  HOLD_NUM_CHANGE: number | string | null;
  HOLDER_STATE: string | null;
  HOLDER_STATE_NEW?: string | null;
}

interface EmOrgInfoRow {
  SECUCODE: string;
  INDUSTRYCSRC1: string;
}

function formatPeriodToDashed(period: string): string {
  return `${period.slice(0, 4)}-${period.slice(4, 6)}-${period.slice(6, 8)}`;
}

const INDUSTRY_SHORT_MAP: Record<string, string> = {
  '计算机、通信和其他电子设备制造业': '电子通信设备',
  '化学原料和化学制品制造业': '化学原料制品',
  '电气机械和器材制造业': '电气机械器材',
  '电力、热力生产和供应业': '电力热力供应',
  '软件和信息技术服务业': '软件信息技术',
  '医药制造业': '医药制造',
  '通用设备制造业': '通用设备',
  '专用设备制造业': '专用设备',
  '汽车制造业': '汽车制造',
  '货币金融服务': '银行金融',
  '资本市场服务': '证券金融',
  '保险业': '保险业',
  '煤炭开采和洗选业': '煤炭开采',
  '石油和天然气开采业': '油气开采',
  '有色金属矿采选业': '有色矿采选',
  '有色金属冶炼和压延加工业': '有色冶炼',
  '黑色金属冶炼和压延加工业': '钢铁冶炼',
  '酒、饮料和精制茶制造业': '酒饮制造',
  '铁路、船舶、航空航天和其他运输设备制造业': '交运装备',
  '仪器仪表制造业': '仪器仪表',
};

function cleanIndustryName(raw: string | undefined): string {
  if (!raw) return '其他';
  const parts = raw.split('-');
  const target = (parts[1] || parts[0]).trim();
  if (INDUSTRY_SHORT_MAP[target]) return INDUSTRY_SHORT_MAP[target];
  return target
    .replace(/制造业$/, '')
    .replace(/服务业$/, '')
    .replace(/业$/, '')
    .slice(0, 8);
}

async function fetchDatacenterPage<T>(
  reportName: string,
  columns: string,
  filter: string,
  pageNumber: number,
  pageSize = 500,
  sortColumns = 'SECUCODE,HOLDER_RANK',
  sortTypes = '1,1'
): Promise<EastmoneyDatacenterRes<T>> {
  const url = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=${reportName}&columns=${columns}&filter=${encodeURIComponent(
    filter
  )}&sortColumns=${sortColumns}&sortTypes=${sortTypes}&pageNumber=${pageNumber}&pageSize=${pageSize}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        return (await res.json()) as EastmoneyDatacenterRes<T>;
      }
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    } catch {
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    }
  }
  throw new Error(`东财数据中心请求失败 (${reportName} p${pageNumber})`);
}

async function getEastmoneyIndustryMap(): Promise<Record<string, string>> {
  const cached = readIndustryMapCache();
  if (cached && Object.keys(cached).length > 1000) {
    return cached;
  }

  const filter = '(SECURITY_TYPE_CODE="058001001")';
  const first = await fetchDatacenterPage<EmOrgInfoRow>(
    'RPT_F10_BASIC_ORGINFO',
    'SECUCODE,INDUSTRYCSRC1',
    filter,
    1,
    500,
    'SECUCODE',
    '1'
  );
  const map: Record<string, string> = {};
  for (const r of first.result?.data ?? []) {
    if (r.SECUCODE) map[r.SECUCODE] = cleanIndustryName(r.INDUSTRYCSRC1);
  }

  const totalPages = Math.min(30, first.result?.pages ?? 1);
  for (let p = 2; p <= totalPages; p += 6) {
    const batch = [];
    for (let k = p; k < p + 6 && k <= totalPages; k++) {
      batch.push(
        fetchDatacenterPage<EmOrgInfoRow>(
          'RPT_F10_BASIC_ORGINFO',
          'SECUCODE,INDUSTRYCSRC1',
          filter,
          k,
          500,
          'SECUCODE',
          '1'
        )
      );
    }
    const results = await Promise.all(batch);
    for (const res of results) {
      for (const r of res.result?.data ?? []) {
        if (r.SECUCODE) map[r.SECUCODE] = cleanIndustryName(r.INDUSTRYCSRC1);
      }
    }
  }

  if (Object.keys(map).length > 1000) {
    writeIndustryMapCache(map);
  }
  return map;
}

async function syncFromEastmoney(period: string): Promise<HoldingRecord[]> {
  const dashedDate = formatPeriodToDashed(period);
  const filter = `(END_DATE='${dashedDate}')(IS_HOLDORG=1)`;
  const cols =
    'SECUCODE,SECURITY_CODE,SECURITY_NAME_ABBR,END_DATE,NOTICE_DATE,HOLDER_NAME,HOLD_NUM,FREE_HOLDNUM_RATIO,HOLDER_MARKET_CAP,HOLD_NUM_CHANGE,HOLDER_STATE,HOLDER_STATE_NEW';

  const [industryMap, first] = await Promise.all([
    getEastmoneyIndustryMap(),
    fetchDatacenterPage<EmFreeholderRow>(
      'RPT_F10_EH_FREEHOLDERS',
      cols,
      filter,
      1,
      500
    ),
  ]);

  if (!first.success || !first.result) {
    throw new Error(
      `东财暂无报告期 ${period} 的十大流通股东数据 (${first.message || '无记录'})`
    );
  }

  const allRows: EmFreeholderRow[] = [...(first.result.data ?? [])];
  const totalPages = first.result.pages ?? 1;

  for (let p = 2; p <= totalPages; p += 8) {
    const batch = [];
    for (let k = p; k < p + 8 && k <= totalPages; k++) {
      batch.push(
        fetchDatacenterPage<EmFreeholderRow>(
          'RPT_F10_EH_FREEHOLDERS',
          cols,
          filter,
          k,
          500
        )
      );
    }
    const results = await Promise.all(batch);
    for (const res of results) {
      if (res.result?.data) allRows.push(...res.result.data);
    }
  }

  const records: HoldingRecord[] = [];
  const dedupe = new Set<string>();

  for (const row of allRows) {
    const holderName = String(row.HOLDER_NAME ?? '').trim();
    const institution = matchNationalTeamInstitution(holderName);
    if (!institution) continue;

    const tsCode = String(row.SECUCODE ?? '');
    const key = `${tsCode}::${holderName}`;
    if (dedupe.has(key)) continue;
    dedupe.add(key);

    const holdAmount = Number(row.HOLD_NUM) || 0;
    const holdFloatRatio = Number(row.FREE_HOLDNUM_RATIO) || 0;
    const marketValueYi = Number(
      ((Number(row.HOLDER_MARKET_CAP) || 0) / 1e8).toFixed(2)
    );

    const stateRaw = String(row.HOLDER_STATE ?? row.HOLDER_STATE_NEW ?? '');
    const rawChange = Number(row.HOLD_NUM_CHANGE);
    let changeAmount = Number.isFinite(rawChange) ? rawChange : 0;
    let changeType: HoldingChangeType = '不变';

    if (stateRaw.includes('新进')) {
      changeType = '新进';
      changeAmount = holdAmount;
    } else if (stateRaw.includes('加仓') || stateRaw.includes('增') || changeAmount > 0) {
      changeType = '增持';
      if (changeAmount < 0) changeAmount = Math.abs(changeAmount);
    } else if (stateRaw.includes('减') || changeAmount < 0) {
      changeType = '减持';
      if (changeAmount > 0) changeAmount = -changeAmount;
    }

    records.push({
      tsCode,
      symbol: String(row.SECURITY_CODE ?? tsCode.slice(0, 6)),
      name: String(row.SECURITY_NAME_ABBR ?? tsCode),
      industry: industryMap[tsCode] || '其他',
      reportPeriod: period,
      annDate: String(row.NOTICE_DATE ?? '').slice(0, 10).replace(/-/g, ''),
      holderName,
      institution,
      holdAmount,
      holdFloatRatio: Number(holdFloatRatio.toFixed(2)),
      marketValueYi,
      changeAmount,
      changeType,
    });
  }

  records.sort((a, b) => b.marketValueYi - a.marketValueYi);
  return records;
}

async function callTushare(
  token: string,
  apiName: string,
  params: Record<string, string | number>,
  fields?: string
): Promise<Record<string, string | number | null>[]> {
  const res = await fetch('https://api.tushare.pro', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_name: apiName,
      token,
      params,
      fields: fields || '',
    }),
    signal: AbortSignal.timeout(8_000),
  });

  if (!res.ok) {
    throw new Error(`Tushare 网络请求失败: HTTP ${res.status}`);
  }
  const json: TushareResponse = await res.json();
  if (json.code !== 0) {
    throw new Error(`Tushare 接口返回错误 (${json.code}): ${json.msg}`);
  }
  if (!json.data) return [];

  const { fields: colNames, items } = json.data;
  return items.map((row) => {
    const obj: Record<string, string | number | null> = {};
    colNames.forEach((col, idx) => {
      obj[col] = row[idx];
    });
    return obj;
  });
}

function getPreviousQuarter(period: string): string {
  const year = Number(period.slice(0, 4));
  const mmdd = period.slice(4);
  if (mmdd === '0331') return `${year - 1}1231`;
  if (mmdd === '0630') return `${year}0331`;
  if (mmdd === '0930') return `${year}0630`;
  return `${year}0930`;
}

async function syncFromTushare(
  token: string,
  period: string
): Promise<HoldingRecord[]> {
  const stockList = await callTushare(
    token,
    'stock_basic',
    { list_status: 'L' },
    'ts_code,symbol,name,industry'
  );
  const stockMap = new Map<
    string,
    { symbol: string; name: string; industry: string }
  >();
  for (const s of stockList) {
    const tsCode = String(s.ts_code ?? '');
    stockMap.set(tsCode, {
      symbol: String(s.symbol ?? tsCode.slice(0, 6)),
      name: String(s.name ?? tsCode),
      industry: String(s.industry ?? '其他'),
    });
  }

  const prevPeriod = getPreviousQuarter(period);
  const fetchAllHoldersForPeriod = async (p: string) => {
    const all: Record<string, string | number | null>[] = [];
    let offset = 0;
    const limit = 5000;
    for (let page = 0; page < 15; page++) {
      const batch = await callTushare(
        token,
        'top10_floatholders',
        { period: p, limit, offset },
        'ts_code,ann_date,end_date,holder_name,hold_amount,hold_float_ratio'
      );
      all.push(...batch);
      if (batch.length < limit) break;
      offset += limit;
    }
    return all;
  };

  const [currHolders, prevHolders] = await Promise.all([
    fetchAllHoldersForPeriod(period),
    fetchAllHoldersForPeriod(prevPeriod).catch(() => []),
  ]);

  const prevMap = new Map<string, number>();
  for (const h of prevHolders) {
    const tsCode = String(h.ts_code ?? '');
    const holderName = String(h.holder_name ?? '');
    if (!matchNationalTeamInstitution(holderName)) continue;
    prevMap.set(`${tsCode}::${holderName}`, Number(h.hold_amount) || 0);
  }

  const priceMap = new Map<string, number>();
  try {
    const cal = await callTushare(
      token,
      'trade_cal',
      { exchange: 'SSE', is_open: '1', end_date: period, limit: 5 },
      'cal_date'
    );
    const latestTradeDate = cal[0]?.cal_date
      ? String(cal[0].cal_date)
      : undefined;
    if (latestTradeDate) {
      const dailyRows = await callTushare(
        token,
        'daily_basic',
        { trade_date: latestTradeDate },
        'ts_code,close'
      );
      for (const d of dailyRows) {
        priceMap.set(String(d.ts_code ?? ''), Number(d.close) || 0);
      }
    }
  } catch {
    // Non-fatal
  }

  const records: HoldingRecord[] = [];
  for (const h of currHolders) {
    const holderName = String(h.holder_name ?? '');
    const institution = matchNationalTeamInstitution(holderName);
    if (!institution) continue;

    const tsCode = String(h.ts_code ?? '');
    const meta = stockMap.get(tsCode) ?? {
      symbol: tsCode.slice(0, 6),
      name: tsCode,
      industry: '其他',
    };
    const holdAmount = Number(h.hold_amount) || 0;
    const holdFloatRatio = Number(h.hold_float_ratio) || 0;
    const closePrice = priceMap.get(tsCode) || 0;
    const marketValueYi = Number(((holdAmount * closePrice) / 1e8).toFixed(2));

    const prevKey = `${tsCode}::${holderName}`;
    const hasPrev = prevMap.has(prevKey);
    const prevAmount = prevMap.get(prevKey) ?? 0;
    const changeAmount = holdAmount - prevAmount;

    let changeType: HoldingChangeType = '不变';
    if (!hasPrev) {
      changeType = '新进';
    } else if (changeAmount > 0) {
      changeType = '增持';
    } else if (changeAmount < 0) {
      changeType = '减持';
    }

    records.push({
      tsCode,
      symbol: meta.symbol,
      name: meta.name,
      industry: meta.industry,
      reportPeriod: String(h.end_date ?? period),
      annDate: String(h.ann_date ?? ''),
      holderName,
      institution,
      holdAmount,
      holdFloatRatio,
      marketValueYi,
      changeAmount,
      changeType,
    });
  }

  records.sort((a, b) => b.marketValueYi - a.marketValueYi);
  return records;
}

async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const period: string =
      typeof body.period === 'string' && /^\d{8}$/.test(body.period)
        ? body.period
        : '20260930';
    const source: 'eastmoney' | 'tushare' =
      body.source === 'tushare' ? 'tushare' : 'eastmoney';

    let records: HoldingRecord[];

    if (source === 'tushare') {
      let token = readConfig().tushareToken;
      if (typeof body.token === 'string' && body.token.trim()) {
        token = body.token.trim();
        writeConfig({ tushareToken: token });
      }
      if (!token) {
        return NextResponse.json(
          { error: '使用 Tushare 通道请先在右上角设置中填写 Token，或直接选择免费的东财免Token同步' },
          { status: 400 }
        );
      }
      records = await syncFromTushare(token, period);
    } else {
      records = await syncFromEastmoney(period);
    }

    const summary = buildHoldingsSummary(
      records,
      period,
      new Date().toISOString(),
      false
    );
    if (records.length > 0) {
      writeHoldingsCache(summary);
    }

    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : '同步全市场季报数据时发生未知错误',
      },
      { status: 500 }
    );
  }
}

export const POST = withTenantRoute(handlePOST, { ownerOnly: true });
