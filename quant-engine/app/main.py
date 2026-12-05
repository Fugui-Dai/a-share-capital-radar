"""
FastAPI Bridge Sidecar for a-share-capital-radar.
Connects the Next.js frontend to Python research (VectorBT / Qlib) and
NautilusTrader (OKX / IBKR / MiniQMT) execution adapters.
"""

from __future__ import annotations

import importlib.util
import os
from typing import List

import numpy as np
from fastapi import FastAPI
from pydantic import BaseModel, Field

app = FastAPI(title="Capital Radar Quant Engine Sidecar", version="0.1.0")


def _has_pkg(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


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
    fee_bps: float = 10.0


@app.get("/health")
def health() -> dict:
    return {
        "ok": True,
        "omsMode": os.getenv("OMS_MODE", "paper"),
        "packages": {
            "vectorbt": _has_pkg("vectorbt"),
            "qlib": _has_pkg("qlib"),
            "nautilus_trader": _has_pkg("nautilus_trader"),
            "xtquant": _has_pkg("xtquant"),
        },
    }


@app.get("/oms/status")
def oms_status() -> dict:
    return {
        "ok": True,
        "mode": os.getenv("OMS_MODE", "paper"),
        "adapters": {
            "okx": {
                "ready": _has_pkg("nautilus_trader"),
                "demo": os.getenv("OKX_DEMO", "true").lower() == "true",
            },
            "ibkr": {
                "ready": _has_pkg("nautilus_trader"),
                "port": int(os.getenv("IBKR_PORT", "4002")),
            },
            "miniqmt": {
                "ready": _has_pkg("xtquant") and bool(os.getenv("MINIQMT_USERDATA_PATH")),
            },
        },
        "riskLimits": {
            "maxSingleOrderRmb": float(os.getenv("MAX_SINGLE_ORDER_RMB", "50000")),
            "maxDailyDrawdownPct": float(os.getenv("MAX_DAILY_DRAWDOWN_PCT", "4.0")),
            "maxSectorWeightPct": float(os.getenv("MAX_SECTOR_WEIGHT_PCT", "35.0")),
        },
    }


@app.post("/research/param-sweep")
def run_param_sweep(req: ParamSweepRequest) -> dict:
    closes = np.array([b.close for b in req.bars if b.close > 0], dtype=np.float64)
    if closes.size < 35:
        return {"ok": False, "error": "Insufficient bars (need >= 35)"}

    fee_rate = max(0.0, req.fee_bps) / 10_000.0
    cells = []
    sharpe_grid = np.zeros((len(req.ma_windows), len(req.stop_losses)), dtype=np.float64)

    for r_idx, ma_w in enumerate(req.ma_windows):
        kernel = np.ones(ma_w) / ma_w
        ma_series = np.convolve(closes, kernel, mode="full")[: closes.size]
        for c_idx, sl_pct in enumerate(req.stop_losses):
            equity = 1.0
            peak_eq = 1.0
            max_dd = 0.0
            in_pos = False
            entry_px = 0.0
            daily_rets = []
            trades = 0

            for i in range(max(ma_w, 20), closes.size):
                px = closes[i]
                prev_px = closes[i - 1]
                bar_ret = 0.0
                if in_pos:
                    bar_ret = (px - prev_px) / prev_px if prev_px > 0 else 0.0
                    equity *= 1.0 + bar_ret
                    if px <= entry_px * (1.0 - sl_pct / 100.0) or px < ma_series[i]:
                        equity *= 1.0 - fee_rate
                        in_pos = False
                        trades += 1
                else:
                    if px > ma_series[i] and closes[i - 1] <= ma_series[i - 1]:
                        equity *= 1.0 - fee_rate
                        in_pos = True
                        entry_px = px
                if equity > peak_eq:
                    peak_eq = equity
                dd = (peak_eq - equity) / peak_eq * 100.0 if peak_eq > 0 else 0.0
                if dd > max_dd:
                    max_dd = dd
                daily_rets.append(bar_ret)

            arr = np.array(daily_rets, dtype=np.float64)
            sd = float(np.std(arr)) if arr.size > 2 else 0.0
            sharpe = float((np.mean(arr) / sd) * np.sqrt(252.0)) if sd > 1e-9 else 0.0
            ret_pct = (equity - 1.0) * 100.0
            sharpe_grid[r_idx, c_idx] = sharpe
            cells.append(
                {
                    "maWindow": ma_w,
                    "stopLossPct": sl_pct,
                    "sharpe": round(sharpe, 2),
                    "returnPct": round(ret_pct, 2),
                    "maxDrawdownPct": round(max_dd, 2),
                    "trades": trades,
                }
            )

    best_idx = int(np.argmax([c["sharpe"] for c in cells]))
    best = cells[best_idx]
    positive_ratio = float(np.mean(sharpe_grid > 0.3)) * 100.0

    return {
        "ok": True,
        "engine": "python-vectorbt-sidecar",
        "symbol": req.symbol,
        "maWindows": req.ma_windows,
        "stopLosses": req.stop_losses,
        "cells": cells,
        "best": best,
        "plateauStabilityPct": round(positive_ratio, 1),
    }
