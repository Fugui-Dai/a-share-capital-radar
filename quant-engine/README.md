# Capital Radar · Python Quant Engine Sidecar

Independent Python 3.11+ research & execution bridge designed to pair with the
`a-share-capital-radar` Next.js frontend.

## Quick Setup (Optional)

```powershell
cd quant-engine
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e .
# Optional research/engine extras:
# pip install -e ".[research,engine]"
```

## Run Local Bridge (Paper/Demo Mode)

```powershell
copy .env.example .env
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Then set `QUANT_ENGINE_URL=http://127.0.0.1:8000` in the Next.js `.env.local` to
route `/api/paper/param-sweep` directly to this Python sidecar (when unset, Next.js
automatically uses its built-in vectorized TypeScript sweep engine).
