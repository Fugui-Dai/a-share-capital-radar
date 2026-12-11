import { getDataRoot } from './tenant-context';
import fs from 'fs';
import path from 'path';
import { atomicReplaceFile } from './ledger-file-io';
import {
  HoldingRecord,
  HoldingsSummary,
  IndustryFlowItem,
  InstitutionCategory,
} from './types';

const DATA_DIR = getDataRoot();
const QUARTERS_DIR = path.join(DATA_DIR, 'quarters');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const CACHE_FILE = path.join(DATA_DIR, 'quarterly-cache.json');
const INDUSTRY_MAP_FILE = path.join(DATA_DIR, 'industry-map.json');

export interface AppConfig {
  tushareToken: string;
  volumeRatioThreshold: number;
}

const DEFAULT_CONFIG: AppConfig = {
  tushareToken: '',
  volumeRatioThreshold: 1.8,
};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function readConfig(): AppConfig {
  try {
    ensureDataDir();
    if (!fs.existsSync(CONFIG_FILE)) {
      return { ...DEFAULT_CONFIG };
    }
    const raw = fs.readFileSync(CONFIG_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function writeConfig(partial: Partial<AppConfig>): AppConfig {
  ensureDataDir();
  const current = readConfig();
  const next: AppConfig = {
    ...current,
    ...partial,
  };
  // config.json 存 Tushare Token 与阈值：直接 writeFileSync 在进程中断时会留下半截 JSON，
  // 随后 readConfig 静默回退默认值等于把 Token 清空。tmp → rename 保证整文件替换。
  const tmpFile = `${CONFIG_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(next, null, 2), 'utf-8');
  atomicReplaceFile(tmpFile, CONFIG_FILE);
  return next;
}

export function buildHoldingsSummary(
  records: HoldingRecord[],
  reportPeriod: string,
  updatedAt: string,
  isDemo: boolean
): HoldingsSummary {
  const uniqueStocks = new Set(records.map((r) => r.tsCode));
  let totalMarketValueYi = 0;
  let newCount = 0;
  let increasedCount = 0;
  let reducedCount = 0;
  let unchangedCount = 0;

  const instMap = new Map<
    InstitutionCategory,
    { stocks: Set<string>; mv: number }
  >();
  const indMap = new Map<string, { stocks: Set<string>; mv: number }>();
  const flowMap = new Map<
    string,
    { add: number; reduce: number; stocks: Set<string> }
  >();

  for (const r of records) {
    totalMarketValueYi += r.marketValueYi;
    if (r.changeType === '新进') newCount++;
    else if (r.changeType === '增持') increasedCount++;
    else if (r.changeType === '减持') reducedCount++;
    else unchangedCount++;

    const instEntry = instMap.get(r.institution) ?? {
      stocks: new Set<string>(),
      mv: 0,
    };
    instEntry.stocks.add(r.tsCode);
    instEntry.mv += r.marketValueYi;
    instMap.set(r.institution, instEntry);

    const indName = r.industry || '其他';
    const indEntry = indMap.get(indName) ?? {
      stocks: new Set<string>(),
      mv: 0,
    };
    indEntry.stocks.add(r.tsCode);
    indEntry.mv += r.marketValueYi;
    indMap.set(indName, indEntry);

    const flowEntry = flowMap.get(indName) ?? {
      add: 0,
      reduce: 0,
      stocks: new Set<string>(),
    };
    flowEntry.stocks.add(r.tsCode);
    if (r.holdAmount > 0 && r.changeAmount !== 0) {
      const estChangeMvYi = (r.changeAmount / r.holdAmount) * r.marketValueYi;
      if (estChangeMvYi > 0) flowEntry.add += estChangeMvYi;
      else flowEntry.reduce += Math.abs(estChangeMvYi);
    }
    flowMap.set(indName, flowEntry);
  }

  const byInstitution = Array.from(instMap.entries())
    .map(([institution, val]) => ({
      institution,
      stockCount: val.stocks.size,
      marketValueYi: Number(val.mv.toFixed(2)),
    }))
    .sort((a, b) => b.marketValueYi - a.marketValueYi);

  const byIndustry = Array.from(indMap.entries())
    .map(([industry, val]) => ({
      industry,
      stockCount: val.stocks.size,
      marketValueYi: Number(val.mv.toFixed(2)),
    }))
    .sort((a, b) => b.marketValueYi - a.marketValueYi);

  const industryFlow: IndustryFlowItem[] = Array.from(flowMap.entries())
    .map(([industry, val]) => ({
      industry,
      addMvYi: Number(val.add.toFixed(2)),
      reduceMvYi: Number(val.reduce.toFixed(2)),
      netMvYi: Number((val.add - val.reduce).toFixed(2)),
      stockCount: val.stocks.size,
    }))
    .filter((item) => item.addMvYi > 0 || item.reduceMvYi > 0)
    .sort(
      (a, b) =>
        Math.abs(b.addMvYi + b.reduceMvYi) -
        Math.abs(a.addMvYi + a.reduceMvYi)
    );

  return {
    reportPeriod,
    updatedAt,
    isDemo,
    totalMarketValueYi: Number(totalMarketValueYi.toFixed(2)),
    totalStockCount: uniqueStocks.size,
    newCount,
    increasedCount,
    reducedCount,
    unchangedCount,
    byInstitution,
    byIndustry,
    industryFlow,
    records,
  };
}

export function readHoldingsCache(period?: string): HoldingsSummary {
  try {
    ensureDataDir();
    const targetFile =
      period && /^\d{8}$/.test(period)
        ? path.join(QUARTERS_DIR, `${period}.json`)
        : CACHE_FILE;
    if (fs.existsSync(targetFile)) {
      const raw = fs.readFileSync(targetFile, 'utf-8');
      const parsed = JSON.parse(raw) as HoldingsSummary;
      if (parsed && Array.isArray(parsed.records) && parsed.records.length > 0) {
        if (!Array.isArray(parsed.industryFlow)) {
          return buildHoldingsSummary(
            parsed.records,
            parsed.reportPeriod,
            parsed.updatedAt,
            parsed.isDemo
          );
        }
        return parsed;
      }
    }
  } catch {
    // Fallback
  }

  return buildHoldingsSummary(
    [],
    period && /^\d{8}$/.test(period) ? period : '待同步',
    new Date().toISOString(),
    false
  );
}

export function writeHoldingsCache(summary: HoldingsSummary): void {
  ensureDataDir();
  if (!fs.existsSync(QUARTERS_DIR)) {
    fs.mkdirSync(QUARTERS_DIR, { recursive: true });
  }
  fs.writeFileSync(CACHE_FILE, JSON.stringify(summary, null, 2), 'utf-8');
  if (/^\d{8}$/.test(summary.reportPeriod)) {
    fs.writeFileSync(
      path.join(QUARTERS_DIR, `${summary.reportPeriod}.json`),
      JSON.stringify(summary, null, 2),
      'utf-8'
    );
  }
}

export function listCachedQuarters(): {
  reportPeriod: string;
  totalMarketValueYi: number;
  totalStockCount: number;
}[] {
  try {
    ensureDataDir();
    if (!fs.existsSync(QUARTERS_DIR)) return [];
    const files = fs
      .readdirSync(QUARTERS_DIR)
      .filter((f) => /^\d{8}\.json$/.test(f))
      .sort();
    const out: {
      reportPeriod: string;
      totalMarketValueYi: number;
      totalStockCount: number;
    }[] = [];
    for (const f of files) {
      try {
        const parsed = JSON.parse(
          fs.readFileSync(path.join(QUARTERS_DIR, f), 'utf-8')
        ) as HoldingsSummary;
        out.push({
          reportPeriod: parsed.reportPeriod,
          totalMarketValueYi: parsed.totalMarketValueYi,
          totalStockCount: parsed.totalStockCount,
        });
      } catch {
        // skip
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function readIndustryMapCache(): Record<string, string> | null {
  try {
    ensureDataDir();
    if (!fs.existsSync(INDUSTRY_MAP_FILE)) return null;
    const stat = fs.statSync(INDUSTRY_MAP_FILE);
    // Refresh industry map if older than 7 days
    if (Date.now() - stat.mtimeMs > 7 * 24 * 3600 * 1000) return null;
    return JSON.parse(fs.readFileSync(INDUSTRY_MAP_FILE, 'utf-8'));
  } catch {
    return null;
  }
}

export function writeIndustryMapCache(map: Record<string, string>): void {
  ensureDataDir();
  fs.writeFileSync(INDUSTRY_MAP_FILE, JSON.stringify(map), 'utf-8');
}
