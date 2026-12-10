import { describe, expect, it } from 'vitest';
import {
  buildTradeAutopsyReport,
  classifyTradeAutopsy,
  detectFactorDecayAlerts,
} from '../trade-autopsy-engine';
import type { MarketFactorScorecard } from '../strategy-playbook';

describe('trade-autopsy-engine', () => {
  it('classifies all 6 post-trade autopsy patterns accurately', () => {
    const giveback = classifyTradeAutopsy({
      id: '1',
      market: 'A',
      marketLabel: 'A股',
      symbol: '600519.SH',
      name: '贵州茅台',
      realizedPnlRmb: -1200,
      returnPct: -1.1,
      mfePct: 4.2,
      maePct: -1.5,
      holdMinutes: 300,
    });
    expect(giveback.tag).toBe('PROFIT_GIVEBACK');

    const heavy = classifyTradeAutopsy({
      id: '2',
      market: 'CRYPTO',
      marketLabel: '虚拟币',
      symbol: 'BTC-USDT',
      name: 'BTC',
      realizedPnlRmb: -15000,
      returnPct: -6.5,
      rMultiple: -2.1,
      mfePct: 0.4,
      maePct: -6.5,
    });
    expect(heavy.tag).toBe('HEAVY_STOP_OUT');

    const chase = classifyTradeAutopsy({
      id: '3',
      market: 'US',
      marketLabel: '美股',
      symbol: 'NVDA',
      name: '英伟达',
      realizedPnlRmb: -3200,
      returnPct: -3.1,
      mfePct: 0.3,
      maePct: -3.2,
      holdMinutes: 240,
    });
    expect(chase.tag).toBe('CHASE_HIGH');

    const chop = classifyTradeAutopsy({
      id: '4',
      market: 'A',
      marketLabel: 'A股',
      symbol: '300750.SZ',
      name: '宁德时代',
      realizedPnlRmb: -800,
      returnPct: -1.2,
      mfePct: 1.0,
      maePct: -1.3,
      holdMinutes: 90,
      exitReason: '触发止损',
    });
    expect(chop.tag).toBe('CHOP_WHIPSAW');

    const early = classifyTradeAutopsy({
      id: '5',
      market: 'US',
      marketLabel: '美股',
      symbol: 'TSLA',
      name: '特斯拉',
      realizedPnlRmb: 1100,
      returnPct: 1.4,
      mfePct: 4.5,
      maePct: -0.5,
      holdMinutes: 400,
    });
    expect(early.tag).toBe('PREMATURE_EXIT');

    const clean = classifyTradeAutopsy({
      id: '6',
      market: 'HK',
      marketLabel: '港股',
      symbol: '0700.HK',
      name: '腾讯控股',
      realizedPnlRmb: 9800,
      returnPct: 5.2,
      rMultiple: 2.3,
      mfePct: 6.0,
      maePct: -0.6,
    });
    expect(clean.tag).toBe('CLEAN_ALPHA');
  });

  it('detects decaying and strong factors and generates dual-layer upgrade proposals', () => {
    const scorecard: MarketFactorScorecard = {
      trend: { samples: 12, winRatePct: 68, avgPnlRmb: 2400, icScore: 0.32 },
      momentum: { samples: 10, winRatePct: 30, avgPnlRmb: -1800, icScore: -0.24 },
      flowOrVol: { samples: 6, winRatePct: 50, avgPnlRmb: 120, icScore: 0.04 },
      macroOrNews: { samples: 2, winRatePct: 50, avgPnlRmb: 0, icScore: 0 },
      highAtr: { samples: 5, winRatePct: 40, avgPnlRmb: -500, icScore: -0.12 },
      updatedAt: '2026-12-10T00:00:00.000Z',
    };

    const alerts = detectFactorDecayAlerts(
      { US: scorecard },
      { A: 'A股', HK: '港股', US: '美股', JP: '日股', KR: '韩股', TW: '台股', FUT: '期货', CRYPTO: '虚拟币' }
    );
    expect(alerts[0]?.status).toBe('DECAYING');
    expect(alerts[0]?.factorKey).toBe('momentum');
    expect(alerts.some((a) => a.status === 'ALPHA_STRONG' && a.factorKey === 'trend')).toBe(true);

    const report = buildTradeAutopsyReport({
      trades: [
        { id: 'c1', market: 'US', marketLabel: '美股', symbol: 'NVDA', name: 'NVDA', realizedPnlRmb: -3000, returnPct: -3.2, mfePct: 0.2, maePct: -3.2 },
        { id: 'c2', market: 'US', marketLabel: '美股', symbol: 'AMD', name: 'AMD', realizedPnlRmb: -2800, returnPct: -2.9, mfePct: 0.3, maePct: -3.0 },
        { id: 'g1', market: 'A', marketLabel: 'A股', symbol: '600519.SH', name: '茅台', realizedPnlRmb: -900, returnPct: -0.9, mfePct: 3.8, maePct: -1.1 },
      ],
      scorecards: { US: scorecard },
      marketLabels: { A: 'A股', HK: '港股', US: '美股', JP: '日股', KR: '韩股', TW: '台股', FUT: '期货', CRYPTO: '虚拟币' },
    });

    expect(report.totalAnalyzed).toBe(3);
    expect(report.proposals.some((p) => p.layer === 'LAYER2_CODE')).toBe(true);
    expect(report.proposals.some((p) => p.layer === 'LAYER1_PARAM')).toBe(true);
    expect(report.aiUpgradePrompt).toContain('追高接盘');
    expect(report.aiUpgradePrompt).toContain('衰变因子预警');
  });
});
