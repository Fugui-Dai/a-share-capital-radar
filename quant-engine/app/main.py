"""
FastAPI research sidecar for a-share-capital-radar.

Scope (deliberately narrow, matching AGENTS.md red lines):
  * **Research only.** No broker / exchange order routing, no credentials, no live trading.
    本项目铁律：模拟盘与真实券商资金接口彻底隔离，本 sidecar 只做参数扫描与回传统计。
  * The Next.js app calls `/research/param-sweep` when `QUANT_ENGINE_URL` is set;
    otherwise its built-in TypeScript sweep is used.

The sweep below is a *small, explicit, conservative* vectorised model — it is NOT
VectorBT / Qlib / NautilusTrader. Do not claim otherwise in docs or UI.
"""

from __future__ import annotations

import os
from typing import List

import numpy as np
from fastapi import FastAPI
from pydantic import BaseModel, Field

app = FastAPI(title="Capital Radar Quant Research Sidecar", version="0.2.0")

# ---------------------------------------------------------------- 交易成本口径
DEFAULT_COMMISSION_BPS = 2.5      # 双边佣金（万 2.5，含最低 5 元前近似）
DEFAULT_STAMP_DUTY_BPS = 5.0      # A 股卖出印花税 0.05%（2023-08 起）
DEFAULT_SLIPPAGE_BPS = 2.0        # 保守滑点假设


class SweepBar(BaseModel):
    date: str
    open: float
    high: float
    low: float
    close: float


class ParamSweepRequest(BaseModel):
    symbol: str
    bars: List[SweepBar]
    ma_windows: List[int] = Field(default_factory=lambda: [5, 10, 15, 20, 30])
    stop_losses: List[float] = Field(default_factory=lambda: [3.0, 5.0, 7.0, 9.0, 12.0])
    commission_bps: float = DEFAULT_COMMISSION_BPS
    stamp_duty_bps: float = DEFAULT_STAMP_DUTY_BPS
    slippage_bps: float = DEFAULT_SLIPPAGE_BPS


class SweepCell(BaseModel):
    maWindow: int
    stopLossPct: float
    sharpe: float
    returnPct: float
    maxDrawdownPct: float
    trades: int
    winRatePct: float


def _clean_bars(bars: List[SweepBar]) -> List[SweepBar]:
    """按日期去重排序，剔除 OHLC 非法或非正的脏 bar。"""
    seen: set[str] = set()
    rows: List[SweepBar] = []
    for b in sorted(bars, key=lambda x: x.date):
        if b.date in seen:
            continue
        if min(b.open, b.high, b.low, b.close) <= 0:
            continue
        if b.high < b.low:
            continue
        seen.add(b.date)
        rows.append(b)
    return rows


def _sharpe(daily_returns: np.ndarray, periods: int = 252) -> float:
    if daily_returns.size < 3:
        return 0.0
    sd = float(np.std(daily_returns, ddof=1))
    if sd <= 1e-12:
        return 0.0
    return float(np.mean(daily_returns) / sd * np.sqrt(periods))


def _run_single(
    bars: List[SweepBar],
    ma_window: int,
    stop_loss_pct: float,
    commission_rate: float,
    stamp_duty_rate: float,
    slippage_rate: float,
) -> SweepCell:
    """
    因果、保守的单标的均线策略：

    * 第 i 根 bar 收盘产生信号，**第 i+1 根 bar 开盘**成交（杜绝同 bar 未来函数）；
    * 止损用当根 bar 的 low 触发，成交价取 `min(止损价, 开盘价)`（向下保守）；
    * 买入付佣金 + 滑点，卖出付佣金 + 滑点 + 印花税；
    * 未持仓时现金收益按 0 计。
    """
    closes = np.array([b.close for b in bars], dtype=np.float64)
    opens = np.array([b.open for b in bars], dtype=np.float64)
    lows = np.array([b.low for b in bars], dtype=np.float64)

    kernel = np.ones(ma_window) / ma_window
    ma = np.convolve(closes, kernel, mode="full")[: closes.size]
    # 前 ma_window-1 根是部分和，置为 NaN 防止早期伪信号
    ma[: ma_window - 1] = np.nan

    buy_cost = commission_rate + slippage_rate
    sell_cost = commission_rate + slippage_rate + stamp_duty_rate

    cash = 1.0
    shares = 0.0
    entry_px = 0.0
    equity_curve = np.empty(closes.size, dtype=np.float64)
    trades = 0
    wins = 0
    pending_entry = False
    pending_exit = False

    for i in range(closes.size):
        # ---- 执行上一根 bar 的委托（以本根开盘价成交）----
        if pending_exit and shares > 0:
            px = opens[i] * (1.0 - sell_cost)
            pnl = px * shares - entry_px * shares
            cash = px * shares
            if pnl > 0:
                wins += 1
            trades += 1
            shares = 0.0
            pending_exit = False
        if pending_entry and shares == 0:
            px = opens[i] * (1.0 + buy_cost)
            if px > 0:
                shares = cash / px
                entry_px = px
                cash = 0.0
            pending_entry = False

        # ---- 盘中止损（当根 low 触发）----
        if shares > 0 and stop_loss_pct > 0:
            stop_px = entry_px * (1.0 - stop_loss_pct / 100.0)
            if lows[i] <= stop_px:
                fill = min(stop_px, opens[i]) * (1.0 - sell_cost)
                pnl = fill * shares - entry_px * shares
                if pnl > 0:
                    wins += 1
                cash = fill * shares
                shares = 0.0
                trades += 1

        # ---- 收盘估值 ----
        equity_curve[i] = cash + shares * closes[i]

        # ---- 收盘后产生明日委托 ----
        if i + 1 < closes.size and not np.isnan(ma[i]) and not np.isnan(ma[i - 1] if i > 0 else np.nan):
            prev_ma = ma[i - 1] if i > 0 else np.nan
            crossed_up = not np.isnan(prev_ma) and closes[i] > ma[i] and closes[i - 1] <= prev_ma
            crossed_down = not np.isnan(prev_ma) and closes[i] < ma[i] and closes[i - 1] >= prev_ma
            if shares > 0 and crossed_down:
                pending_exit = True
            elif shares == 0 and crossed_up:
                pending_entry = True

    if shares > 0:
        final_equity = shares * closes[-1] * (1.0 - sell_cost)
        if final_equity - entry_px * shares > 0:
            wins += 1
        trades += 1
        equity_curve[-1] = final_equity

    daily_returns = np.diff(equity_curve) / equity_curve[:-1]
    peak = np.maximum.accumulate(equity_curve)
    drawdown = (peak - equity_curve) / peak
    max_dd = float(np.max(drawdown) * 100.0) if drawdown.size else 0.0
    total_return = float((equity_curve[-1] / equity_curve[0] - 1.0) * 100.0) if equity_curve.size else 0.0

    return SweepCell(
        maWindow=ma_window,
        stopLossPct=stop_loss_pct,
        sharpe=round(_sharpe(daily_returns), 2),
        returnPct=round(total_return, 2),
        maxDrawdownPct=round(max_dd, 2),
        trades=trades,
        winRatePct=round((wins / trades * 100.0) if trades else 0.0, 1),
    )


@app.get("/health")
def health() -> dict:
    return {
        "ok": True,
        "engine": "builtin-numpy-sweep",
        "executionMode": "paper-only",
        "liveBroker": "disabled-by-policy",
        "python": os.getenv("PYTHON_VERSION", ""),
    }


@app.post("/research/param-sweep")
def run_param_sweep(req: ParamSweepRequest) -> dict:
    bars = _clean_bars(req.bars)
    min_bars = max(35, max(req.ma_windows or [1]) + 5)
    if len(bars) < min_bars:
        return {"ok": False, "error": f"Insufficient bars: need >= {min_bars}, got {len(bars)}"}

    commission_rate = max(0.0, req.commission_bps) / 10_000.0
    stamp_duty_rate = max(0.0, req.stamp_duty_bps) / 10_000.0
    slippage_rate = max(0.0, req.slippage_bps) / 10_000.0

    cells: List[dict] = []
    for ma_w in req.ma_windows:
        if ma_w < 2 or ma_w >= len(bars):
            continue
        for sl in req.stop_losses:
            cell = _run_single(bars, ma_w, sl, commission_rate, stamp_duty_rate, slippage_rate)
            cells.append(cell.model_dump())

    if not cells:
        return {"ok": False, "error": "No valid parameter combination"}

    cells.sort(key=lambda c: (-c["sharpe"], c["maxDrawdownPct"]))
    best = cells[0]
    # 参数平原稳定性：邻居（相邻 MA / 相邻止损）夏普都不塌的比例
    sharpe_grid = np.array(
        [
            [next(c["sharpe"] for c in cells if c["maWindow"] == w and c["stopLossPct"] == s) for s in req.stop_losses]
            for w in req.ma_windows
            if any(c["maWindow"] == w for c in cells)
        ],
        dtype=np.float64,
    )
    stable = 0
    total = 0
    for r in range(sharpe_grid.shape[0]):
        for cix in range(sharpe_grid.shape[1]):
            if sharpe_grid[r, cix] <= 0.3:
                continue
            total += 1
            neighbours = []
            for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                rr, cc = r + dr, cix + dc
                if 0 <= rr < sharpe_grid.shape[0] and 0 <= cc < sharpe_grid.shape[1]:
                    neighbours.append(sharpe_grid[rr, cc])
            if neighbours and min(neighbours) > 0:
                stable += 1

    return {
        "ok": True,
        "engine": "builtin-numpy-sweep",
        "symbol": req.symbol,
        "bars": len(bars),
        "costModel": {
            "commissionBps": req.commission_bps,
            "stampDutyBps": req.stamp_duty_bps,
            "slippageBps": req.slippage_bps,
            "fillRule": "next-bar-open + intrabar stop",
        },
        "maWindows": req.ma_windows,
        "stopLosses": req.stop_losses,
        "cells": cells,
        "best": best,
        "plateauStabilityPct": round(stable / total * 100.0, 1) if total else 0.0,
        "warnings": [
            "单标的日线级简化撮合，不含涨跌停/停牌/部分成交，结论不可直接用于实盘配权",
            "参数扫描存在多重检验偏差，需用 Purged Walk-Forward 样本外复核",
        ],
    }
