import { EtfDefinition, InstitutionCategory } from './types';

export const NATIONAL_TEAM_ETFS: EtfDefinition[] = [
  {
    code: '510300',
    market: 'sh',
    tsCode: '510300.SH',
    name: '华泰柏瑞沪深300ETF',
    indexName: '沪深300',
    tier: '核心主力',
  },
  {
    code: '510310',
    market: 'sh',
    tsCode: '510310.SH',
    name: '易方达沪深300ETF',
    indexName: '沪深300',
    tier: '核心主力',
  },
  {
    code: '159919',
    market: 'sz',
    tsCode: '159919.SZ',
    name: '嘉实沪深300ETF',
    indexName: '沪深300',
    tier: '核心主力',
  },
  {
    code: '510330',
    market: 'sh',
    tsCode: '510330.SH',
    name: '华夏沪深300ETF',
    indexName: '沪深300',
    tier: '核心主力',
  },
  {
    code: '510050',
    market: 'sh',
    tsCode: '510050.SH',
    name: '华夏上证50ETF',
    indexName: '上证50',
    tier: '核心主力',
  },
  {
    code: '510500',
    market: 'sh',
    tsCode: '510500.SH',
    name: '南方中证500ETF',
    indexName: '中证500',
    tier: '中盘托底',
  },
  {
    code: '512100',
    market: 'sh',
    tsCode: '512100.SH',
    name: '南方中证1000ETF',
    indexName: '中证1000',
    tier: '小盘流动性',
  },
  {
    code: '159845',
    market: 'sz',
    tsCode: '159845.SZ',
    name: '华夏中证1000ETF',
    indexName: '中证1000',
    tier: '小盘流动性',
  },
  {
    code: '560010',
    market: 'sh',
    tsCode: '560010.SH',
    name: '广发中证1000ETF',
    indexName: '中证1000',
    tier: '小盘流动性',
  },
  {
    code: '159915',
    market: 'sz',
    tsCode: '159915.SZ',
    name: '易方达创业板ETF',
    indexName: '创业板指',
    tier: '成长/央企',
  },
  {
    code: '588000',
    market: 'sh',
    tsCode: '588000.SH',
    name: '华夏科创50ETF',
    indexName: '科创50',
    tier: '成长/央企',
  },
  {
    code: '515600',
    market: 'sh',
    tsCode: '515600.SH',
    name: '广发央企创新驱动ETF',
    indexName: '央企创新',
    tier: '成长/央企',
  },
];

export const INSTITUTION_RULES: {
  category: InstitutionCategory;
  keywords: string[];
}[] = [
  {
    category: '汇金系',
    keywords: ['中央汇金资产管理', '中央汇金投资', '汇金资管'],
  },
  {
    category: '证金系',
    keywords: ['中国证券金融', '中证金融资产管理', '证金公司'],
  },
  {
    category: '外管局',
    keywords: ['梧桐树投资', '凤山投资', '坤藤投资'],
  },
  {
    category: '社保基金',
    keywords: ['全国社保基金', '全国社会保障基金', '社保基金'],
  },
  {
    category: '养老基金',
    keywords: ['基本养老保险基金'],
  },
  {
    category: '国新诚通',
    keywords: ['国新投资', '国新央企', '国新宏盛', '国新发展', '诚通金控', '北京诚通'],
  },
];

export function matchNationalTeamInstitution(
  holderName: string
): InstitutionCategory | null {
  for (const rule of INSTITUTION_RULES) {
    if (rule.keywords.some((kw) => holderName.includes(kw))) {
      return rule.category;
    }
  }
  return null;
}

export const INSTITUTION_COLORS: Record<InstitutionCategory, string> = {
  汇金系: '#ef4444',
  证金系: '#f97316',
  外管局: '#eab308',
  社保基金: '#3b82f6',
  养老基金: '#06b6d4',
  国新诚通: '#a855f7',
};

export type OverlayIndexKey = 'sh' | 'sz' | 'cyb' | 'hs300' | 'kc50' | 'zz1000';

export interface OverlayIndexMeta {
  key: OverlayIndexKey;
  label: string;
  symbol: string;
  color: string;
  dash: string;
  defaultOn: boolean;
}

export const TRAJECTORY_OVERLAY_INDICES: OverlayIndexMeta[] = [
  { key: 'sh', label: '上证', symbol: 'sh000001', color: '#f59e0b', dash: '5 2.5', defaultOn: true },
  { key: 'sz', label: '深证', symbol: 'sz399001', color: '#c084fc', dash: '3 2', defaultOn: true },
  { key: 'cyb', label: '创业板', symbol: 'sz399006', color: '#34d399', dash: '6 2 2 2', defaultOn: true },
  { key: 'hs300', label: '沪深300', symbol: 'sh000300', color: '#38bdf8', dash: '4 2.5', defaultOn: false },
  { key: 'kc50', label: '科创50', symbol: 'sh000688', color: '#fb7185', dash: '2 2', defaultOn: false },
  { key: 'zz1000', label: '中证1000', symbol: 'sh000852', color: '#fb923c', dash: '5 2', defaultOn: false },
];

export const DEFAULT_OVERLAY_INDEX_KEYS: OverlayIndexKey[] =
  TRAJECTORY_OVERLAY_INDICES.filter((i) => i.defaultOn).map((i) => i.key);
