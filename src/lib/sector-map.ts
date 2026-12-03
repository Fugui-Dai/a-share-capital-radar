/**
 * Maps Sina 48 sector labels to substrings matching Eastmoney quarterly
 * holdings industry names (avoiding empty table filters on mismatched names).
 */
const SINA_TO_HOLDINGS_KEYWORDS: Record<string, string[]> = {
  酿酒行业: ['酒饮制造', '白酒'],
  石油行业: ['油气开采', '石油'],
  水泥行业: ['非金属矿物', '建筑'],
  玻璃行业: ['非金属矿物', '玻璃'],
  陶瓷行业: ['非金属矿物'],
  供水供气: ['电力热力', '生态环保', '燃气'],
  发电设备: ['电气机械'],
  电力行业: ['电力热力'],
  煤炭行业: ['煤炭开采'],
  钢铁行业: ['钢铁冶炼'],
  有色金属: ['有色冶炼', '有色矿'],
  化工行业: ['化学原料', '化工'],
  化肥行业: ['化学原料'],
  农药化肥: ['化学原料'],
  化纤行业: ['化学纤维', '化学原料'],
  塑料制品: ['橡胶和塑料'],
  造纸行业: ['造纸'],
  印刷包装: ['印刷', '造纸'],
  食品行业: ['食品', '农副食品'],
  农林牧渔: ['农业', '畜牧', '渔业', '林业'],
  交通运输: ['铁路运输', '水上运输', '航空运输', '装卸搬运'],
  公路桥梁: ['道路运输', '土木工程'],
  船舶制造: ['交运装备'],
  飞机制造: ['交运装备'],
  电子器件: ['电子通信设备', '半导体'],
  电子信息: ['电子通信设备', '软件信息技术'],
  电器行业: ['电气机械'],
  仪器仪表: ['仪器仪表'],
  机械行业: ['专用设备', '通用设备'],
  纺织机械: ['专用设备', '纺织'],
  纺织行业: ['纺织', '服饰'],
  服装鞋类: ['纺织服装'],
  金融行业: ['银行', '证券', '保险'],
  房地产业: ['房地产'],
  房地产: ['房地产'],
  建筑建材: ['土木工程', '建筑', '非金属矿物'],
  家具行业: ['家具'],
  家电行业: ['电气机械', '电子'],
  商业百货: ['零售', '批发'],
  物资外贸: ['批发', '商务'],
  生物制药: ['医药制造'],
  医疗器械: ['医药制造', '专用设备'],
  传媒娱乐: ['新闻', '广播电视', '文化'],
  酒店旅游: ['住宿', '餐饮', '旅游'],
  环保行业: ['生态环保'],
  煤炭石油: ['煤炭开采', '油气开采'],
  汽车制造: ['汽车制造'],
  摩托车: ['交运装备'],
  综合行业: ['综合'],
};

/**
 * Returns a space-separated query string or primary industry token for
 * matching `HoldingRecord.industry` in the client filter.
 */
export function matchHoldingsIndustry(
  recordIndustry: string,
  sectorOrFilterQuery: string
): boolean {
  const q = sectorOrFilterQuery.trim().toLowerCase();
  if (!q) return true;
  if (recordIndustry.toLowerCase().includes(q)) return true;
  const aliases = SINA_TO_HOLDINGS_KEYWORDS[sectorOrFilterQuery.trim()];
  if (aliases) {
    const indLower = recordIndustry.toLowerCase();
    return aliases.some((a) => indLower.includes(a.toLowerCase()));
  }
  return false;
}

export function getSectorFilterLabel(sectorName: string): string {
  const aliases = SINA_TO_HOLDINGS_KEYWORDS[sectorName.trim()];
  if (aliases && aliases.length > 0) {
    return sectorName.trim();
  }
  return sectorName.replace(/(行业|板块)$/g, '');
}
