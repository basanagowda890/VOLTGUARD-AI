# VoltGuard AI — FastAPI Backend (Phase 1)

Software-only backend for **VoltGuard AI – AI-Based Electricity Theft Detection Using Machine Learning**.

## Phase 1 Scope
- Modular FastAPI application layout (`app/core`, `app/integrations`, `app/api/routes`, `app/schemas`, `app/services`, `app/repositories`, `app/ml`, `app/utils`)
- Environment configuration via Pydantic Settings (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_DB_URL`, `FRONTEND_URL`)
- Structured logging and JWT verification foundation for Supabase Auth
- Supabase client & PostgreSQL (`psycopg`) health verification
- Health endpoints (`GET /api/health`, `GET /api/health/supabase`)
- Pytest unit/integration test suite (`tests/test_health.py`)

## Setup & Run

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
uvicorn app.main:app --reload --port 8000
```

## Run Tests

```powershell
pytest -v
```
