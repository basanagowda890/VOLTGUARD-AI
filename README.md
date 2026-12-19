# VOLTGUARD AI — Intelligent Electricity Theft Detection Platform

**AI-Based Electricity Theft Detection Using Machine Learning**

VOLTGUARD AI is a software-only enterprise analytics and anomaly detection platform designed to ingest, validate, preprocess, and analyze historical electricity consumption CSV datasets (with native support for the **SGCC Electricity Theft Detection** schema: `CONS_NO`, `FLAG`, and daily kWh consumption columns) using a decoupled **React + TypeScript** frontend and **Python FastAPI + Supabase PostgreSQL** backend.

> **Important Scope & Integrity Principles**
> - **Software-only platform:** No physical smart-meter hardware, live IoT streaming, or real-time telemetry sensors.
> - **Advisory AI signals:** Machine learning risk scores and anomaly predictions identify suspicious consumption patterns requiring human investigation — never proof of electricity theft.
> - **No fabricated data:** Consumer locations are never invented for SGCC records; missing values are never silently converted to `0` without explicit, recorded preprocessing configuration.

---

## Table of Contents

1. [Project Status & Roadmap](#1-project-status--roadmap)
2. [Technology Stack](#2-technology-stack)
3. [System Architecture Diagram](#3-system-architecture-diagram)
4. [Entity-Relationship (ER) Diagram](#4-entity-relationship-er-diagram)
5. [UML Diagrams](#5-uml-diagrams)
   - [UML Class Diagram (Backend Architecture)](#51-uml-class-diagram-backend-architecture)
   - [UML Sequence Diagram — Authentication & RBAC](#52-uml-sequence-diagram--authentication--rbac)
   - [UML Sequence Diagram — Streamed CSV Upload, Validation & Batch Processing](#53-uml-sequence-diagram--streamed-csv-upload-validation--batch-processing)
   - [UML State Diagram — Dataset & Upload Lifecycle](#54-uml-state-diagram--dataset--upload-lifecycle)
   - [UML Use Case & Role Access Overview](#55-uml-use-case--role-access-overview)
6. [Database Schema, Security & Row Level Security (RLS)](#6-database-schema-security--row-level-security-rls)
7. [API Endpoints Reference](#7-api-endpoints-reference)
8. [Frontend Application Modules](#8-frontend-application-modules)
9. [Project Structure](#9-project-structure)
10. [Setup, Configuration & Startup](#10-setup-configuration--startup)
11. [Database Migrations & Admin Bootstrap](#11-database-migrations--admin-bootstrap)
12. [Testing & Verification](#12-testing--verification)

---

## 1. Project Status & Roadmap

| Phase | Scope | Status |
| :--- | :--- | :--- |
| **Phase 1** | Separate `frontend/` & `backend/`, FastAPI foundation, CORS, Supabase PostgreSQL (`SELECT 1`) & Gateway health checks | **Completed** |
| **Phase 2** | 13 PostgreSQL tables, foreign keys, indexes, triggers, non-recursive RLS, private Storage buckets, Supabase Auth (ES256 JWKS) & React protected routes | **Completed** |
| **Phase 3** | Streamed CSV upload (up to 500 MB FastAPI cap), TUS resumable Storage (>6 MB), header preflight, Pandas/NumPy chunked SGCC validation, data quality analytics, reproducible preprocessing & batched PostgreSQL ingestion | **Completed** |
| **Phases 4–9** | Real Scikit-learn & XGBoost ML detection (Isolation Forest, LOF, Random Forest, XGBoost), Geospatial Clustering (K-Means++, DBSCAN), Dashboard Analytics, Consumer History, Early Warnings, Investigations & Notes, CSV/PDF Report Exports, and full React-to-FastAPI live integration | **Completed** |

---

## 2. Technology Stack

### Frontend (`frontend/`)
- **Core:** React 18, TypeScript (`~5.6.2`), Vite (`^5.4.11`), React Router DOM (`^6.28.1`)
- **UI & Styling:** Tailwind CSS (`^3.4.17`), Framer Motion (`^11.15.0`), Lucide React (`^0.468.0`), Sonner (`^1.7.2`)
- **Data Visualization & Maps:** Recharts (`^2.15.0`), Leaflet (`^1.9.4`), React Leaflet (`^4.2.1`) + OpenStreetMap / Nominatim
- **Forms, Validation & HTTP:** React Hook Form (`^7.54.2`), Zod (`^3.24.1`), Axios (`^1.7.9`)

### Backend (`backend/`)
- **API Framework:** Python 3.11+, FastAPI, Uvicorn, Pydantic v2, Pydantic Settings, Python-Multipart
- **Data, ML & Reporting:** Pandas, NumPy, Scikit-learn (Isolation Forest, Local Outlier Factor, Random Forest, K-Means++, DBSCAN), XGBoost, Joblib, ReportLab (PDF exports)
- **Security & HTTP:** PyJWT (`pyjwt[crypto]`, ES256/RS256 JWKS verification), HTTPX
- **Cloud & Database:** Supabase Python SDK (`supabase`), `psycopg[binary]` (PostgreSQL driver)
- **Testing:** Pytest

---

## 3. System Architecture Diagram

```mermaid
flowchart TB
    subgraph Client["Client Layer - Browser (http://localhost:5173)"]
        UI["React 18 + Vite + Tailwind UI (9 Workspace Pages + Auth + ProtectedRoute)"]
        Ctx["React Contexts (AuthContext, SystemHealthContext, AppStateContext)"]
        Axios["Centralized Axios Client (apiClient, Bearer JWT Interceptor, Normalized Errors)"]
        UI --> Ctx --> Axios
    end

    subgraph API["Application Layer - FastAPI Backend (http://127.0.0.1:8001)"]
        Gateway["FastAPI App + CORSMiddleware (localhost:5173, 127.0.0.1:5173)"]
        Sec["Security & RBAC Layer (JWKS ES256/RS256 Verifier + PostgreSQL Role Guard)"]
        Routes["API Routers (/api: health, auth, profiles, dashboard, datasets, consumers, geographic, detection, early-warning, models, investigations, reports)"]
        Services["Service Layer (AuthService, ProfileService, DatasetService, DetectionService, ReportService)"]
        Pipeline["ML & Data Pipeline (Pandas, NumPy, Scikit-learn, XGBoost, Joblib, ReportLab)"]
        Repos["Repository Layer (ProfileRepository, DatasetRepository, AnalyticsRepository, WorkflowRepository via psycopg)"]
        Gateway --> Sec --> Routes --> Services
        Services --> Pipeline
        Services --> Repos
    end

    subgraph Cloud["Data & Cloud Layer - Supabase"]
        SupaAuth["Supabase Auth (GoTrue + JWKS /.well-known/jwks.json)"]
        SupaDB[("Supabase PostgreSQL (13 Tables + Triggers + RLS Policies)")]
        SupaStore[("Private Supabase Storage (datasets, reports: public = false, Standard + 6 MB TUS)")]
    end

    Axios -- "HTTP + JSON / Multipart FormData" --> Gateway
    Sec -- "Verify Signing Keys" --> SupaAuth
    Services -- "SignUp / Login / Logout / Recovery" --> SupaAuth
    Services -- "Stream Upload / TUS / Download / Delete" --> SupaStore
    Repos -- "Parameterized SQL & Batch Upserts" --> SupaDB
```

---

## 4. Entity-Relationship (ER) Diagram

All 13 application tables in `public` plus the upstream `auth.users` identity table from `001_phase2_schema_and_rls.sql` and `002_phase3_dataset_metadata_columns.sql`:

```mermaid
erDiagram
    AUTH_USERS {
        uuid id PK
        text email
    }

    PROFILES {
        uuid id PK, FK
        text full_name
        text email UK
        text avatar_url
        text role "admin | analyst | investigator | viewer"
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    DATASETS {
        uuid id PK
        text name
        text original_filename
        text storage_path
        text file_type
        bigint file_size
        integer total_consumers
        bigint total_records
        text status "uploaded | validating | processing | completed | failed"
        uuid uploaded_by FK
        jsonb validation_summary
        jsonb quality_report
        jsonb preprocessing_config
        jsonb preprocessing_summary
        jsonb processing_metadata
        timestamptz uploaded_at
    }

    DATASET_COLUMNS {
        uuid id PK
        uuid dataset_id FK
        text column_name
        text data_type
        boolean is_required
        integer missing_count
        jsonb metadata
        timestamptz created_at
    }

    CONSUMERS {
        uuid id PK
        uuid dataset_id FK
        text consumer_number "Unique per dataset_id"
        smallint theft_flag "0 | 1 | null"
        numeric total_consumption
        numeric average_consumption
        numeric minimum_consumption
        numeric maximum_consumption
        integer missing_values_count
        timestamptz created_at
        timestamptz updated_at
    }

    CONSUMER_LOCATIONS {
        uuid id PK
        uuid consumer_id FK
        numeric latitude
        numeric longitude
        text region
        text district
        text state
        text location_source "manual_area_selection | verified_csv_import | utility_registry"
        text verification_status "unverified | verified | disputed"
    }

    MODEL_VERSIONS {
        uuid id PK
        text model_name
        text algorithm
        text version
        text model_file_path
        uuid training_dataset_id FK
        boolean is_active
        timestamptz created_at
    }

    MODEL_EVALUATIONS {
        uuid id PK
        uuid model_version_id FK
        numeric accuracy
        numeric precision
        numeric recall
        numeric f1_score
        numeric roc_auc
        jsonb confusion_matrix
        jsonb evaluation_details
        timestamptz evaluated_at
    }

    DETECTION_RUNS {
        uuid id PK
        uuid dataset_id FK
        uuid model_version_id FK
        text algorithm
        text status "queued | running | completed | failed"
        integer total_consumers
        integer suspicious_consumers
        numeric execution_time
        uuid created_by FK
    }

    DETECTION_RESULTS {
        uuid id PK
        uuid detection_run_id FK
        uuid consumer_id FK
        numeric anomaly_score
        text risk_level "low | medium | high | critical"
        text predicted_label "normal | suspicious_requires_review"
        jsonb explanation
        text investigation_status "pending | in_progress | verified | dismissed | closed"
    }

    EARLY_WARNINGS {
        uuid id PK
        uuid consumer_id FK
        uuid detection_run_id FK
        text warning_type
        text severity "low | medium | high | critical"
        text description
        text status "open | acknowledged | escalated | resolved | dismissed"
        timestamptz resolved_at
    }

    INVESTIGATIONS {
        uuid id PK
        uuid detection_result_id FK
        uuid consumer_id FK
        uuid assigned_to FK
        text status "pending | in_progress | verified | dismissed | closed"
        text priority "low | medium | high | critical"
        text findings
        text conclusion
        timestamptz closed_at
    }

    INVESTIGATION_NOTES {
        uuid id PK
        uuid investigation_id FK
        uuid user_id FK
        text note
        timestamptz created_at
    }

    GENERATED_REPORTS {
        uuid id PK
        text report_name
        text report_type
        text storage_path
        uuid dataset_id FK
        uuid detection_run_id FK
        uuid generated_by FK
        timestamptz created_at
    }

    AUTH_USERS ||--|| PROFILES : "1:1 identity (trigger)"
    PROFILES ||--o{ DATASETS : "uploads (uploaded_by)"
    PROFILES ||--o{ DETECTION_RUNS : "initiates (created_by)"
    PROFILES ||--o{ INVESTIGATIONS : "assigned_to"
    PROFILES ||--o{ INVESTIGATION_NOTES : "authors (user_id)"
    PROFILES ||--o{ GENERATED_REPORTS : "generates (generated_by)"

    DATASETS ||--o{ DATASET_COLUMNS : "defines schema (CASCADE)"
    DATASETS ||--o{ CONSUMERS : "contains (RESTRICT)"
    DATASETS ||--o{ DETECTION_RUNS : "analyzed by (RESTRICT)"
    DATASETS ||--o{ MODEL_VERSIONS : "trains (training_dataset_id)"
    DATASETS ||--o{ GENERATED_REPORTS : "summarized in"

    CONSUMERS ||--o{ CONSUMER_LOCATIONS : "mapped coordinates (CASCADE)"
    CONSUMERS ||--o{ DETECTION_RESULTS : "evaluated in (RESTRICT)"
    CONSUMERS ||--o{ EARLY_WARNINGS : "flagged in (RESTRICT)"
    CONSUMERS ||--o{ INVESTIGATIONS : "reviewed in (RESTRICT)"

    MODEL_VERSIONS ||--o{ MODEL_EVALUATIONS : "measured by (CASCADE)"
    MODEL_VERSIONS ||--o{ DETECTION_RUNS : "used by (RESTRICT)"

    DETECTION_RUNS ||--o{ DETECTION_RESULTS : "produces (RESTRICT)"
    DETECTION_RUNS ||--o{ EARLY_WARNINGS : "emits batch warnings (RESTRICT)"
    DETECTION_RUNS ||--o{ GENERATED_REPORTS : "reported in"

    DETECTION_RESULTS ||--o{ INVESTIGATIONS : "escalates to (RESTRICT)"
    INVESTIGATIONS ||--o{ INVESTIGATION_NOTES : "logs audit notes (RESTRICT)"
```

---

## 5. UML Diagrams

### 5.1 UML Class Diagram (Backend Architecture)

```mermaid
classDiagram
    class Settings {
        +str app_name
        +str supabase_url
        +str supabase_publishable_key
        +str supabase_secret_key
        +str supabase_db_url
        +int max_dataset_upload_bytes
        +int csv_chunk_rows
        +int dataset_batch_size
        +str dataset_storage_bucket
        +cors_origins() list~str~
    }

    class AuthenticatedUser {
        +str user_id
        +str email
        +str role
        +str raw_token
    }

    class AuthService {
        -ProfileRepository _profile_repo
        +register(payload, settings) AuthSessionResponse
        +login(payload, settings) AuthSessionResponse
        +logout(access_token, settings) MessageResponse
        +request_password_reset(payload, settings) MessageResponse
    }

    class ProfileService {
        -ProfileRepository _profile_repo
        +update_own_profile(profile, payload, settings) ProfileResponse
        +list_profiles(limit, offset, settings) list~ProfileResponse~
        +admin_update_role(admin, target_id, payload, settings) ProfileResponse
    }

    class ProfileRepository {
        +get_by_id(user_id, settings) ProfileResponse
        +ensure_profile(user_id, email, full_name) ProfileResponse
        +update_self_profile(user_id, full_name, avatar_url) ProfileResponse
        +admin_update_role_and_status(target_id, role, is_active) ProfileResponse
    }

    class DatasetService {
        -DatasetRepository _repo
        +upload_dataset(file, name, user, settings) DatasetDetailResponse
        +list_datasets(limit, offset, status, settings) PaginatedDatasetsResponse
        +validate_dataset(dataset_id, mapping, settings) DatasetValidationResponse
        +configure_preprocessing(dataset_id, config, settings) DatasetDetailResponse
        +process_dataset(dataset_id, config, settings) DatasetProcessResponse
        +list_consumers(dataset_id, limit, offset, search, flag) PaginatedDatasetConsumersResponse
        +delete_dataset(dataset_id, settings) DeleteDatasetResponse
    }

    class DatasetRepository {
        +create_dataset(...) DatasetDetailResponse
        +update_validation_and_columns(...) DatasetDetailResponse
        +save_preprocessing(...) DatasetDetailResponse
        +batch_upsert_consumers_and_complete(dataset_id, rows, batch_size) int
        +list_dataset_consumers(...) tuple
        +delete_dataset_safely(dataset_id) str
    }

    class SgccPipeline {
        +inspect_csv_header_fast(file_path) HeaderPreflightBundle
        +analyze_csv_file(file_path, mapping, chunk_rows) AnalysisBundle
        +preprocess_and_summarize_consumers_from_file(file_path, config, chunk_rows) PreprocessedDatasetResult
    }

    AuthService --> ProfileRepository : uses
    ProfileService --> ProfileRepository : uses
    DatasetService --> DatasetRepository : uses
    DatasetService ..> SgccPipeline : invokes
    DatasetService ..> Settings : reads config
    AuthService ..> Settings : reads config
```

---

### 5.2 UML Sequence Diagram — Authentication & RBAC

```mermaid
sequenceDiagram
    actor User
    participant React as React Frontend (AuthContext + apiClient)
    participant FastAPI as FastAPI (/api/auth, /api/profiles)
    participant SupaAuth as Supabase Auth (GoTrue + JWKS)
    participant PG as Supabase PostgreSQL (public.profiles + RLS)

    User->>React: Submit Registration Form
    React->>FastAPI: POST /api/auth/register {full_name, email, password}
    FastAPI->>SupaAuth: auth.sign_up(email, password, metadata)
    SupaAuth->>PG: Trigger handle_new_auth_user() (forces role='viewer')
    FastAPI->>PG: ensure_profile(id, email) [ON CONFLICT DO NOTHING]
    FastAPI-->>React: 201 Created (user profile + session or email verification notice)

    User->>React: Submit Login Credentials
    React->>FastAPI: POST /api/auth/login {email, password}
    FastAPI->>SupaAuth: auth.sign_in_with_password()
    SupaAuth-->>FastAPI: Signed ES256 Access JWT + Refresh Token
    FastAPI->>PG: ensure_profile(sub) & check is_active
    FastAPI-->>React: 200 OK {access_token, user}
    React->>React: Persist JWT & user session

    User->>React: Open Protected Route (/)
    React->>FastAPI: GET /api/auth/me (Authorization: Bearer JWT)
    FastAPI->>SupaAuth: Fetch & Cache Public Key (/.well-known/jwks.json)
    FastAPI->>FastAPI: Verify ES256 signature, iss, aud="authenticated", exp, sub
    FastAPI->>PG: SELECT profile WHERE id = JWT.sub
    FastAPI-->>React: 200 OK ProfileResponse (role='viewer'|'analyst'|'investigator'|'admin')
```

---

### 5.3 UML Sequence Diagram — Streamed CSV Upload, Validation & Batch Processing

```mermaid
sequenceDiagram
    actor Analyst as Admin / Analyst
    participant Page as DatasetPage.tsx (React)
    participant API as FastAPI (/api/datasets)
    participant Store as Private Supabase Storage (datasets)
    participant Pipe as SGCC Pipeline (Pandas + NumPy)
    participant DB as Supabase PostgreSQL

    Analyst->>Page: Select CSV (<= 500 MB) & click Upload CSV
    Note over Page: stage = 'uploading' (0% -> 100%)
    Page->>API: POST /api/datasets/upload (multipart/form-data + Bearer JWT)
    API->>API: Verify JWT + RBAC (admin or analyst)
    API->>API: Stream 1 MB chunks to temp file (validate actual bytes <= 524,288,000)
    API->>Pipe: inspect_csv_header_fast(tmp_path) [O(1) preflight]
    API->>Store: Upload file (Standard <= 6 MB | TUS 6 MB chunks > 6 MB)
    API->>DB: INSERT datasets (status='uploaded') & dataset_columns
    API-->>Page: 201 Created (temp file deleted cleanly)
    Note over Page: stage = 'uploaded' (Upload lock released!)

    Note over Page: stage = 'validating' (separate lifecycle state)
    Page->>API: POST /api/datasets/{id}/validate
    API->>Store: Download original CSV to temp file
    API->>Pipe: analyze_csv_file(tmp_path, chunk_rows=5000)
    API->>DB: UPDATE datasets (validation_summary, quality_report) & dataset_columns
    API-->>Page: 200 OK Validation & Quality Metrics

    Analyst->>Page: Configure Missing/Duplicate/Negative Handling & Confirm Process
    Note over Page: stage = 'processing'
    Page->>API: POST /api/datasets/{id}/process {preprocessing_config}
    API->>Pipe: preprocess_and_summarize_consumers_from_file(tmp_path)
    API->>DB: Batch upsert consumers (batch_size=1000, ON CONFLICT DO UPDATE)
    API->>DB: UPDATE datasets SET status='completed', processing_metadata
    API-->>Page: 200 OK {processed_consumers, rejected_records, elapsed_sec}
    Note over Page: stage = 'completed'
```

---

### 5.4 UML State Diagram — Dataset & Upload Lifecycle

```mermaid
stateDiagram-v2
    [*] --> idle : Page Loaded / File Cleared
    idle --> uploading : Click Upload CSV (<= 500 MB client check)
    uploading --> failed : Size > 500 MB (HTTP 413), Invalid CSV, or Storage Error
    uploading --> uploaded : FastAPI HTTP 201 (Header Preflight + Stored)

    uploaded --> validating : POST /api/datasets/{id}/validate
    validating --> uploaded : Full SGCC Quality Report Saved
    validating --> failed : Malformed CSV / Validation Error

    uploaded --> processing : POST /api/datasets/{id}/process
    processing --> completed : Batch Consumer Upsert Committed (status='completed')
    processing --> failed : Processing / DB Transaction Rolled Back

    failed --> uploading : Retry Upload
    failed --> validating : Retry Validation
    failed --> processing : Retry Processing
    completed --> validating : Re-Validate SGCC
    completed --> processing : Re-Process with Updated Config
```

---

### 5.5 UML Use Case & Role Access Overview

```mermaid
flowchart LR
    Viewer(["Viewer (Default Role)"])
    Analyst(["Analyst"])
    Investigator(["Investigator"])
    Admin(["Administrator"])

    UC1["View Health, Dashboard, Datasets & Quality Metrics"]
    UC2["Manage Own Profile & Password Recovery"]
    UC3["Upload CSV Datasets to Private Storage"]
    UC4["Run SGCC Validation, Preprocessing & Batch Consumer Ingestion"]
    UC5["Run AI Detection & Model Evaluations (Planned Phase 4+)"]
    UC6["Review Investigations, Add Audit Notes & Update Locations"]
    UC7["Manage User Roles, Active Status & Delete Unreferenced Datasets"]

    Viewer --> UC1
    Viewer --> UC2

    Analyst --> UC1
    Analyst --> UC2
    Analyst --> UC3
    Analyst --> UC4
    Analyst --> UC5
    Analyst --> UC6

    Investigator --> UC1
    Investigator --> UC2
    Investigator --> UC6

    Admin --> UC1
    Admin --> UC2
    Admin --> UC3
    Admin --> UC4
    Admin --> UC5
    Admin --> UC6
    Admin --> UC7
```

---

## 6. Database Schema, Security & Row Level Security (RLS)

### Key Constraints & Data Integrity Rules
- **No self-assigned admin privileges:** `handle_new_auth_user()` trigger on `auth.users` forces `role = 'viewer'` on registration, and `trg_profiles_prevent_role_escalation` + RLS `WITH CHECK` prevent non-admins from changing `role` or `is_active`.
- **Consumer uniqueness:** `uq_consumers_dataset_consumer_number UNIQUE (dataset_id, consumer_number)`.
- **Safe deletion (`ON DELETE RESTRICT`):** Datasets referenced by `detection_runs` or `investigations` cannot be deleted (`HTTP 409 Conflict`).
- **Non-recursive RLS:** All 13 tables enable RLS (`rowsecurity = true`), revoke anonymous access (`anon`), and evaluate roles via `SECURITY DEFINER` helpers (`public.current_user_role()`, `public.is_admin()`, `public.has_any_role(TEXT[])`) with safe `SET search_path = public, pg_catalog`.
- **Private Storage Buckets:** `datasets` and `reports` are configured with `public = false` and storage RLS policies restricting writes to authorized roles.
- **Upload Limit vs. Supabase Plan Note:** FastAPI and React enforce up to **500 MB** (`524,288,000` bytes) via chunked disk streaming, and use 6 MB **TUS resumable chunks** for objects `> 6 MB`. On the active **Supabase Free Plan**, both standard uploads and TUS `Upload-Length` are capped by Supabase at **50 MB** (`52,428,800` bytes) per object (failing cleanly with `HTTP 413`). Upgrading to a Supabase Pro plan removes the 50 MB cloud ceiling without changing application code.

---

## 7. API Endpoints Reference

Interactive OpenAPI documentation is available at `http://127.0.0.1:8001/docs`.

### Implemented Endpoints

| Category | Method & Path | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| **Root / Docs** | `GET /`, `GET /docs` | Public | Service metadata & Swagger UI |
| **Health** | `GET /api/health` | Public | FastAPI service & config flags |
| **Health** | `GET /api/health/database` | Public | Live PostgreSQL `SELECT 1` connectivity check |
| **Health** | `GET /api/health/supabase` | Public | Live Supabase gateway & PostgreSQL status |
| **Auth** | `POST /api/auth/register` | Public | Register user in Supabase Auth + idempotent `viewer` profile |
| **Auth** | `POST /api/auth/login` | Public | Sign in via Supabase Auth, return ES256 JWT + profile |
| **Auth** | `POST /api/auth/logout` | Authenticated | Invalidate current Supabase Auth session |
| **Auth** | `POST /api/auth/forgot-password` | Public | Trigger Supabase password recovery email |
| **Auth** | `GET /api/auth/me` | Authenticated | Verify Bearer JWT via JWKS & return current profile |
| **Profiles** | `GET /api/profiles/me` | Authenticated | Get authenticated user's profile |
| **Profiles** | `PATCH /api/profiles/me` | Authenticated | Update own `full_name` / `avatar_url` (role locked) |
| **Profiles** | `GET /api/profiles` | `admin` | List all user profiles |
| **Profiles** | `PATCH /api/profiles/{id}/role` | `admin` | Assign role / active status (guards last active admin) |
| **Datasets** | `POST /api/datasets/upload` | `admin`, `analyst` | Stream CSV (<=500 MB), header preflight, store in private bucket & PostgreSQL |
| **Datasets** | `GET /api/datasets` | Authenticated | Paginated list of uploaded datasets |
| **Datasets** | `GET /api/datasets/{id}` | Authenticated | Dataset metadata, columns, validation & quality details |
| **Datasets** | `GET /api/datasets/{id}/validation` | Authenticated | SGCC validation diagnostics |
| **Datasets** | `GET /api/datasets/{id}/statistics` | Authenticated | Data quality metrics, distributions & preprocessing summary |
| **Datasets** | `POST /api/datasets/{id}/validate` | `admin`, `analyst` | Run full chunked Pandas/NumPy SGCC validation |
| **Datasets** | `POST /api/datasets/{id}/preprocess` | `admin`, `analyst` | Configure & preview reproducible preprocessing (`keep \| mean \| median \| zero`) |
| **Datasets** | `POST /api/datasets/{id}/process` | `admin`, `analyst` | Preprocess & batch-upsert `consumers` into PostgreSQL |
| **Datasets** | `GET /api/datasets/{id}/consumers` | Authenticated | Paginated processed consumers with search & `theft_flag` filter |
| **Datasets** | `GET /api/datasets/{id}/quality` | Authenticated | Alias for dataset quality metrics |
| **Datasets** | `GET /api/datasets/{id}/download` | `admin`, `analyst` | Stream original CSV download from private Storage |
| **Datasets** | `DELETE /api/datasets/{id}` | `admin` | Delete unreferenced dataset & private storage file (`409` if referenced) |
| **Profiles** | `GET /api/profiles/assignees` | `admin`, `analyst`, `investigator` | List eligible operators for investigation assignment |
| **Dashboard** | `GET /api/dashboard/summary`, `/consumption-trends`, `/recent-activity`, `/overview` | Authenticated | Real PostgreSQL cohort KPIs, dataset consumption trends, risk counts & timeline |
| **Consumers** | `GET /api/consumers`, `/{id}`, `/{id}/consumption`, `/{id}/history` | Authenticated | Paginated consumer directory, historical CSV curve extraction & detection history |
| **Geographic** | `GET /api/geographic/consumers`, `/locations`, `/clusters`, `/area-risk` | Authenticated | Genuine-coordinate consumer locations, K-Means++ / DBSCAN clusters & area-risk |
| **Geographic** | `POST /api/geographic/locations`, `DELETE /api/geographic/locations/{id}` | `admin`, `analyst` | Persist & remove operator-assigned or verified coordinate mappings |
| **Detection** | `POST /api/detection/run` | `admin`, `analyst` | Execute Scikit-learn / XGBoost detection (`isolation_forest`, `local_outlier_factor`, `random_forest`, `xgboost`) |
| **Detection** | `GET /api/detection/runs`, `/runs/{id}`, `/results`, `/results/{id}`, `/models` | Authenticated | Detection runs, filtered results, feature attribution explanations & model catalog |
| **Early Warning** | `GET /api/early-warning`, `/history` | Authenticated | Active & historical high/critical risk warnings generated from ML runs |
| **Early Warning** | `PATCH /api/early-warning/{id}` | `admin`, `analyst`, `investigator` | Acknowledge, escalate, resolve, or dismiss warnings |
| **Models** | `GET /api/models`, `/performance`, `/comparison` | Authenticated | Saved model versions, held-out supervised metrics & unsupervised outlier stats |
| **Investigations** | `GET/POST /api/investigations`, `GET/PATCH /{id}`, `POST /{id}/notes` | Auth / `admin`,`analyst`,`investigator` (writes) | Full case lifecycle, operator assignment & timestamped audit notes |
| **Reports** | `GET /api/reports`, `POST /api/reports/generate`, `GET /{id}/download` | Auth / `admin`,`analyst`,`investigator` (writes) | Server-generated CSV & ReportLab PDF exports in private `reports` bucket |

---

## 8. Frontend Application Modules

All workspace routes live under `<ProtectedRoute />` + `<AppLayout />`:

1. **Dashboard** (`/`) — KPI overview, consumption trends, live FastAPI + Supabase PostgreSQL status strip
2. **Dataset** (`/dataset`) — Live 3-tab CSV Upload (`<=500 MB`), View Processed Consumers, and Data Quality & Reproducible Preprocessing
3. **Consumer Analysis** (`/consumers`) — Consumer search, statistics, consumption patterns
4. **Geographical Analysis** (`/geographical-analysis`) — Dedicated interactive React Leaflet + OpenStreetMap area inspection & cluster view
5. **AI Detection** (`/detection`) — Batch anomaly execution, detection results, and explainable AI feature contributions
6. **Early Warning** (`/early-warning`) — Historical pattern alerts, risk progression timeline, notification overview
7. **Model Performance** (`/model-performance`) — Algorithm catalog (Random Forest, XGBoost, MLP, Wide & Deep CNN, Dilated CNN, Isolation Forest, K-Means++, DBSCAN), comparison & evaluation charts
8. **Investigation** (`/investigation`) — Audit case management (`pending`, `in_progress`, `verified`, `dismissed`, `closed`)
9. **Reports** (`/reports`) — Summary reporting & CSV export
10. **Authentication & Profile** (`/login`, `/register`, `/forgot-password`, `/profile`)

---

## 9. Project Structure

```text
Electricity theft detection/
├── .gitignore
├── README.md
├── frontend/
│   ├── .env
│   ├── .env.example                    # VITE_API_BASE_URL=http://127.0.0.1:8001
│   ├── index.html
│   ├── package.json
│   ├── tsconfig.json
│   ├── tsconfig.app.json
│   ├── tsconfig.node.json
│   ├── vite.config.ts                  # @ -> path.resolve(__dirname, './src')
│   ├── tests/
│   │   ├── auth.integration.mjs
│   │   └── dataset.integration.mjs
│   └── src/
│       ├── App.tsx
│       ├── components/
│       │   ├── auth/ProtectedRoute.tsx
│       │   ├── charts/
│       │   ├── common/                 # BackendStatusPanel, FileUploader, DataTable UI, etc.
│       │   ├── early-warning/
│       │   ├── geographic/
│       │   ├── layout/                 # AppLayout, Sidebar, Topbar
│       │   └── tables/
│       ├── context/                    # AuthContext, SystemHealthContext, AppStateContext
│       ├── data/                       # Clearly labeled demo fixtures
│       ├── pages/                      # Auth + 9 main workspace pages
│       ├── routes/AppRoutes.tsx
│       ├── services/                   # api.ts, auth.service.ts, dataset.service.ts, health.service.ts, ...
│       ├── types/index.ts
│       └── utils/
└── backend/
    ├── .env                            # Supabase URL, keys, DB URL (gitignored, never exposed to frontend)
    ├── .env.example
    ├── requirements.txt
    ├── migrations/
    │   ├── 001_phase2_schema_and_rls.sql
    │   ├── 002_phase3_dataset_metadata_columns.sql
    │   └── 003_phase4_ml_and_reporting_metadata.sql
    ├── tests/
    │   ├── test_health.py
    │   ├── test_phase2_schema_and_auth.py
    │   ├── test_phase3_datasets.py
    │   └── test_phase4_ml_and_domain.py
    └── app/
        ├── main.py
        ├── api/routes/                 # health, auth, profiles, dashboard, dataset, consumers, geographic, detection, early_warning, models, investigations, reports
        ├── core/                       # config.py, logging.py, security.py
        ├── integrations/               # supabase.py, storage.py
        ├── ml/                         # features.py, model_loader.py, anomaly_detection/, classification/, clustering/, preprocessing/
        ├── repositories/               # profile_repository, dataset_repository, analytics_repository, workflow_repository
        ├── schemas/                    # health, auth, profile, dataset, domain
        └── services/                   # health_service, auth_service, profile_service, dataset_service, detection_service, report_service
```

---

## 10. Setup, Configuration & Startup

### Backend (FastAPI on `127.0.0.1:8001`)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
# Fill SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, SUPABASE_DB_URL in backend/.env
uvicorn app.main:app --reload --port 8001
```

### Frontend (React + Vite on `localhost:5173`)

```powershell
cd frontend
npm install
copy .env.example .env
npm run dev
```

- `frontend/.env` uses `VITE_API_BASE_URL=http://127.0.0.1:8001` and contains **zero** Supabase secret keys or database passwords.

---

## 11. Database Migrations & Admin Bootstrap

1. Apply the idempotent SQL migrations in order against your Supabase PostgreSQL database:
   - `backend/migrations/001_phase2_schema_and_rls.sql`
   - `backend/migrations/002_phase3_dataset_metadata_columns.sql`
   - `backend/migrations/003_phase4_ml_and_reporting_metadata.sql`
2. Register your primary operator user through `/register` (all public signups default to `viewer` for security).
3. Promote that first administrator once in Supabase SQL Editor:

```sql
UPDATE public.profiles
SET role = 'admin'
WHERE email = 'your-admin-email@example.com';
```

Afterwards, role assignments for other users can be managed via `PATCH /api/profiles/{profile_id}/role`.

---

## 12. Testing & Verification

### Backend Tests (Health, Auth/RBAC/RLS, Datasets 10 KB–500 MB, Real ML Pipelines & Domain APIs)

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

### Frontend TypeScript, Integration Tests & Production Build

```powershell
cd frontend
node tests/auth.integration.mjs
node tests/dataset.integration.mjs
node tests/phase4.integration.mjs
npx tsc -b --noEmit
npm run build
```
