import { withTenantRoute } from '@/lib/tenant-route';
import http from 'http';
import { NextRequest, NextResponse } from 'next/server';

interface SinaHistRow {
  opendate?: string;
  avg_changeratio?: string;
  netamount?: string;
  r0_net?: string;
  turnover?: string;
}

interface SinaStockRow {
  symbol?: string;
  name?: string;
  trade?: string;
  changepercent?: string;
  amount?: number;
  turnoverratio?: number;
}

interface SinaStockFlowRow {
  symbol?: string;
  name?: string;
  trade?: string;
  changeratio?: string;
  amount?: string;
  netamount?: string;
  ratioamount?: string;
  r0_net?: string;
  r0_ratio?: string;
  turnover?: string;
}

export interface SectorStockFlowItem {
  symbol: string;
  tsCode: string;
  name: string;
  price: number;
  changePct: number;
  amountYi: number;
  netYi: number;
  superYi: number;
  netRatioPct: number;
  turnoverRate: number;
}

function prefixSymbolToTsCode(sym: string): string {
  const m = sym.trim().match(/^(sh|sz|bj)(\d{6})$/i);
  if (!m) return sym;
  return `${m[2]}.${m[1].toUpperCase()}`;
}

function httpGetJson<T>(url: string): Promise<T | null> {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 8000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        resolve(null);
        return;
      }
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        try {
          const raw = Buffer.concat(chunks).toString('utf-8');
          resolve(JSON.parse(raw) as T);
        } catch {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}

function mapFlowRow(r: SinaStockFlowRow): SectorStockFlowItem {
  const symbol = String(r.symbol ?? '').trim();
  const netYuan = Number(r.netamount) || 0;
  const superYuan = Number(r.r0_net) || 0;
  const amountYuan = Number(r.amount) || 0;
  return {
    symbol,
    tsCode: prefixSymbolToTsCode(symbol),
    name: String(r.name ?? '').trim(),
    price: Number(r.trade) || 0,
    changePct: Number(((Number(r.changeratio) || 0) * 100).toFixed(2)),
    amountYi: Number((amountYuan / 1e8).toFixed(2)),
    netYi: Number((netYuan / 1e8).toFixed(2)),
    superYi: Number((superYuan / 1e8).toFixed(2)),
    netRatioPct: Number(((Number(r.ratioamount) || 0) * 100).toFixed(1)),
    turnoverRate: Number(((Number(r.turnover) || 0) / 100).toFixed(2)),
  };
}

async function handleGET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code') || '';
  if (!/^[a-z0-9_]+$/i.test(code)) {
    return NextResponse.json({ error: '无效的行业代码' }, { status: 400 });
  }

  try {
    const encCode = encodeURIComponent(code);
    const histUrl = `http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_zjlrqs?page=1&num=20&sort=opendate&asc=0&bankuai=${encCode}`;
    const stocksUrl = `http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=1&num=12&sort=amount&asc=0&node=${encCode}`;
    const inflowUrl = `http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_ssggzj?page=1&num=12&sort=netamount&asc=0&bankuai=${encCode}`;
    const outflowUrl = `http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_ssggzj?page=1&num=8&sort=netamount&asc=1&bankuai=${encCode}`;

    const [histRaw, stocksRaw, inflowRaw, outflowRaw] = await Promise.all([
      httpGetJson<SinaHistRow[]>(histUrl),
      httpGetJson<SinaStockRow[]>(stocksUrl),
      httpGetJson<SinaStockFlowRow[]>(inflowUrl),
      httpGetJson<SinaStockFlowRow[]>(outflowUrl),
    ]);

    const sortedHist = Array.isArray(histRaw)
      ? [...histRaw].sort((a, b) =>
          String(a.opendate ?? '').localeCompare(String(b.opendate ?? ''))
        )
      : [];

    let cumFactor = 1;
    const dailyFlow20d = sortedHist.map((r) => {
      const chgRatio = Number(r.avg_changeratio) || 0;
      cumFactor *= 1 + chgRatio;
      return {
        date: String(r.opendate ?? ''),
        changePct: Number((chgRatio * 100).toFixed(2)),
        cumReturnPct: Number(((cumFactor - 1) * 100).toFixed(2)),
        netYi: Number(((Number(r.netamount) || 0) / 1e8).toFixed(2)),
        mainR0Yi: Number(((Number(r.r0_net) || 0) / 1e8).toFixed(2)),
      };
    });

    const netInflowStocks = Array.isArray(inflowRaw)
      ? inflowRaw.map(mapFlowRow).filter((s) => Boolean(s.symbol && s.name))
      : [];
    const netOutflowStocks = Array.isArray(outflowRaw)
      ? outflowRaw
          .map(mapFlowRow)
          .filter((s) => Boolean(s.symbol && s.name && s.netYi < 0))
      : [];

    const flowLookup = new Map<string, SectorStockFlowItem>();
    for (const s of [...netInflowStocks, ...netOutflowStocks]) {
      flowLookup.set(s.symbol, s);
    }

    const leadStocks = Array.isArray(stocksRaw)
      ? stocksRaw.map((s) => {
          const symbol = String(s.symbol ?? '').trim();
          const matchedFlow = flowLookup.get(symbol);
          return {
            symbol,
            tsCode: prefixSymbolToTsCode(symbol),
            name: String(s.name ?? '').trim(),
            price: Number(s.trade) || 0,
            changePct: Number(s.changepercent) || 0,
            amountYi: Number(((Number(s.amount) || 0) / 1e8).toFixed(2)),
            netYi: matchedFlow?.netYi ?? null,
            superYi: matchedFlow?.superYi ?? null,
            netRatioPct: matchedFlow?.netRatioPct ?? null,
            turnoverRate:
              Number(s.turnoverratio) || matchedFlow?.turnoverRate || 0,
          };
        })
      : [];

    return NextResponse.json({
      code,
      dailyFlow20d,
      leadStocks,
      netInflowStocks,
      netOutflowStocks,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '获取行业走势明细失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
