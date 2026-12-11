# Capital Radar · Python Quant Research Sidecar

Optional FastAPI sidecar for parameter sweeps and offline research.
It is **research only** — no broker connectivity, no credentials, no live order routing
(project red line: paper trading must stay fully decoupled from real-money APIs).

## What it actually does

- `POST /research/param-sweep` — causal MA-cross + stop-loss grid over daily bars, with an
  explicit A-share cost model (commission / stamp duty on sell / slippage), next-bar-open
  fills and intrabar stop triggers. Returns Sharpe / return / max drawdown / trade count /
  plateau stability, plus a `warnings` block.
- `GET /health` — liveness + `executionMode: paper-only`.

It is **not** VectorBT, Qlib or NautilusTrader. Those packages are not required and not used.
The Next.js app falls back to its built-in TypeScript sweep when `QUANT_ENGINE_URL` is unset.

## Setup (optional)

```powershell
cd quant-engine
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e .
copy .env.example .env
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Then set `QUANT_ENGINE_URL=http://127.0.0.1:8000` in the repository's `.env.local`.

## Known limitations

- Single symbol, daily bars only; no limit-up/limit-down, suspension or partial-fill modelling.
- Grid search has multiple-testing bias — results are hypotheses, not validated alphas.
- `app/adapters/miniqmt_bridge.py` is a pure validation helper (board price limits, 100-share
  lots, T+1 lock). It never imports `xtquant` and never sends an order.
