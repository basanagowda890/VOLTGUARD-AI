-- ============================================================================
-- VOLTGUARD AI — Phase 2 Database Schema, Relationships, Security & RLS
-- Target: Supabase PostgreSQL (idempotent, preserves existing data)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. Timestamp Update Trigger Function
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
    NEW.updated_at := timezone('utc', now());
    RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Application Tables (in FK dependency order)
-- ----------------------------------------------------------------------------

-- 2.1 profiles (linked 1:1 with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL UNIQUE,
    avatar_url TEXT,
    role TEXT NOT NULL DEFAULT 'viewer'
        CHECK (role IN ('admin', 'analyst', 'investigator', 'viewer')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

-- 2.2 datasets
CREATE TABLE IF NOT EXISTS public.datasets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    file_type TEXT NOT NULL DEFAULT 'text/csv',
    file_size BIGINT NOT NULL CHECK (file_size >= 0),
    total_consumers INTEGER NOT NULL DEFAULT 0 CHECK (total_consumers >= 0),
    total_records BIGINT NOT NULL DEFAULT 0 CHECK (total_records >= 0),
    status TEXT NOT NULL DEFAULT 'uploaded'
        CHECK (status IN ('uploaded', 'validating', 'processing', 'completed', 'failed')),
    uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

-- 2.3 dataset_columns
CREATE TABLE IF NOT EXISTS public.dataset_columns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_id UUID NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
    column_name TEXT NOT NULL,
    data_type TEXT NOT NULL,
    is_required BOOLEAN NOT NULL DEFAULT FALSE,
    missing_count INTEGER NOT NULL DEFAULT 0 CHECK (missing_count >= 0),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    CONSTRAINT uq_dataset_columns_dataset_col UNIQUE (dataset_id, column_name)
);

-- 2.4 consumers
CREATE TABLE IF NOT EXISTS public.consumers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_id UUID NOT NULL REFERENCES public.datasets(id) ON DELETE RESTRICT,
    consumer_number TEXT NOT NULL,
    theft_flag SMALLINT CHECK (theft_flag IN (0, 1)),
    total_consumption NUMERIC(14, 4),
    average_consumption NUMERIC(14, 4),
    minimum_consumption NUMERIC(14, 4),
    maximum_consumption NUMERIC(14, 4),
    missing_values_count INTEGER NOT NULL DEFAULT 0 CHECK (missing_values_count >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    CONSTRAINT uq_consumers_dataset_consumer_number UNIQUE (dataset_id, consumer_number)
);

-- 2.5 consumer_locations (verified or explicitly mapped locations only; never fabricated)
CREATE TABLE IF NOT EXISTS public.consumer_locations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    consumer_id UUID NOT NULL REFERENCES public.consumers(id) ON DELETE CASCADE,
    latitude NUMERIC(9, 6) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude NUMERIC(9, 6) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    region TEXT,
    district TEXT,
    state TEXT,
    location_source TEXT NOT NULL
        CHECK (location_source IN ('manual_area_selection', 'verified_csv_import', 'utility_registry')),
    verification_status TEXT NOT NULL DEFAULT 'unverified'
        CHECK (verification_status IN ('unverified', 'verified', 'disputed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

-- 2.6 model_versions
CREATE TABLE IF NOT EXISTS public.model_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    model_name TEXT NOT NULL,
    algorithm TEXT NOT NULL,
    version TEXT NOT NULL,
    model_file_path TEXT,
    training_dataset_id UUID REFERENCES public.datasets(id) ON DELETE SET NULL,
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    CONSTRAINT uq_model_versions_name_version UNIQUE (model_name, version)
);

-- 2.7 detection_runs
CREATE TABLE IF NOT EXISTS public.detection_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_id UUID NOT NULL REFERENCES public.datasets(id) ON DELETE RESTRICT,
    model_version_id UUID REFERENCES public.model_versions(id) ON DELETE RESTRICT,
    algorithm TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'running', 'completed', 'failed')),
    total_consumers INTEGER NOT NULL DEFAULT 0 CHECK (total_consumers >= 0),
    suspicious_consumers INTEGER NOT NULL DEFAULT 0 CHECK (suspicious_consumers >= 0),
    execution_time NUMERIC(10, 3),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

-- 2.8 detection_results (distinguishes ML risk predictions from confirmed theft)
CREATE TABLE IF NOT EXISTS public.detection_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    detection_run_id UUID NOT NULL REFERENCES public.detection_runs(id) ON DELETE RESTRICT,
    consumer_id UUID NOT NULL REFERENCES public.consumers(id) ON DELETE RESTRICT,
    anomaly_score NUMERIC(8, 5) NOT NULL CHECK (anomaly_score >= 0 AND anomaly_score <= 1),
    risk_level TEXT NOT NULL
        CHECK (risk_level IN ('low', 'medium', 'high', 'critical')),
    predicted_label TEXT NOT NULL
        CHECK (predicted_label IN ('normal', 'suspicious_requires_review')),
    explanation JSONB NOT NULL DEFAULT '{}'::jsonb,
    investigation_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (investigation_status IN ('pending', 'in_progress', 'verified', 'dismissed', 'closed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    CONSTRAINT uq_detection_results_run_consumer UNIQUE (detection_run_id, consumer_id)
);

-- 2.9 early_warnings (batch/historical warnings; no live hardware alerts)
CREATE TABLE IF NOT EXISTS public.early_warnings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    consumer_id UUID NOT NULL REFERENCES public.consumers(id) ON DELETE RESTRICT,
    detection_run_id UUID NOT NULL REFERENCES public.detection_runs(id) ON DELETE RESTRICT,
    warning_type TEXT NOT NULL,
    severity TEXT NOT NULL
        CHECK (severity IN ('low', 'medium', 'high', 'critical')),
    description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'acknowledged', 'escalated', 'resolved', 'dismissed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    resolved_at TIMESTAMPTZ
);

-- 2.10 model_evaluations (distinct metrics: accuracy, precision, recall, f1_score, roc_auc)
CREATE TABLE IF NOT EXISTS public.model_evaluations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    model_version_id UUID NOT NULL REFERENCES public.model_versions(id) ON DELETE CASCADE,
    accuracy NUMERIC(6, 5) CHECK (accuracy >= 0 AND accuracy <= 1),
    precision NUMERIC(6, 5) CHECK (precision >= 0 AND precision <= 1),
    recall NUMERIC(6, 5) CHECK (recall >= 0 AND recall <= 1),
    f1_score NUMERIC(6, 5) CHECK (f1_score >= 0 AND f1_score <= 1),
    roc_auc NUMERIC(6, 5) CHECK (roc_auc >= 0 AND roc_auc <= 1),
    confusion_matrix JSONB NOT NULL DEFAULT '{}'::jsonb,
    evaluation_details JSONB NOT NULL DEFAULT '{}'::jsonb,
    evaluated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

-- 2.11 investigations
CREATE TABLE IF NOT EXISTS public.investigations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    detection_result_id UUID NOT NULL REFERENCES public.detection_results(id) ON DELETE RESTRICT,
    consumer_id UUID NOT NULL REFERENCES public.consumers(id) ON DELETE RESTRICT,
    assigned_to UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'in_progress', 'verified', 'dismissed', 'closed')),
    priority TEXT NOT NULL DEFAULT 'medium'
        CHECK (priority IN ('low', 'medium', 'high', 'critical')),
    findings TEXT,
    conclusion TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    closed_at TIMESTAMPTZ
);

-- 2.12 investigation_notes
CREATE TABLE IF NOT EXISTS public.investigation_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    investigation_id UUID NOT NULL REFERENCES public.investigations(id) ON DELETE RESTRICT,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    note TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

-- 2.13 generated_reports
CREATE TABLE IF NOT EXISTS public.generated_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    report_name TEXT NOT NULL,
    report_type TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    dataset_id UUID REFERENCES public.datasets(id) ON DELETE SET NULL,
    detection_run_id UUID REFERENCES public.detection_runs(id) ON DELETE SET NULL,
    generated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

-- ----------------------------------------------------------------------------
-- 3. Indexes for Frequently Queried Columns & Foreign Keys
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles (role);
CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles (email);

CREATE INDEX IF NOT EXISTS idx_datasets_uploaded_by ON public.datasets (uploaded_by);
CREATE INDEX IF NOT EXISTS idx_datasets_status ON public.datasets (status);
CREATE INDEX IF NOT EXISTS idx_datasets_uploaded_at ON public.datasets (uploaded_at DESC);

CREATE INDEX IF NOT EXISTS idx_dataset_columns_dataset_id ON public.dataset_columns (dataset_id);

CREATE INDEX IF NOT EXISTS idx_consumers_dataset_id ON public.consumers (dataset_id);
CREATE INDEX IF NOT EXISTS idx_consumers_consumer_number ON public.consumers (consumer_number);
CREATE INDEX IF NOT EXISTS idx_consumers_theft_flag ON public.consumers (theft_flag);

CREATE INDEX IF NOT EXISTS idx_consumer_locations_consumer_id ON public.consumer_locations (consumer_id);
CREATE INDEX IF NOT EXISTS idx_consumer_locations_region_district ON public.consumer_locations (region, district);

CREATE INDEX IF NOT EXISTS idx_model_versions_algorithm ON public.model_versions (algorithm);
CREATE INDEX IF NOT EXISTS idx_model_versions_is_active ON public.model_versions (is_active);

CREATE INDEX IF NOT EXISTS idx_detection_runs_dataset_id ON public.detection_runs (dataset_id);
CREATE INDEX IF NOT EXISTS idx_detection_runs_model_version_id ON public.detection_runs (model_version_id);
CREATE INDEX IF NOT EXISTS idx_detection_runs_status ON public.detection_runs (status);

CREATE INDEX IF NOT EXISTS idx_detection_results_run_id ON public.detection_results (detection_run_id);
CREATE INDEX IF NOT EXISTS idx_detection_results_consumer_id ON public.detection_results (consumer_id);
CREATE INDEX IF NOT EXISTS idx_detection_results_risk_level ON public.detection_results (risk_level);
CREATE INDEX IF NOT EXISTS idx_detection_results_inv_status ON public.detection_results (investigation_status);

CREATE INDEX IF NOT EXISTS idx_early_warnings_consumer_id ON public.early_warnings (consumer_id);
CREATE INDEX IF NOT EXISTS idx_early_warnings_run_id ON public.early_warnings (detection_run_id);
CREATE INDEX IF NOT EXISTS idx_early_warnings_severity_status ON public.early_warnings (severity, status);

CREATE INDEX IF NOT EXISTS idx_model_evaluations_model_version_id ON public.model_evaluations (model_version_id);

CREATE INDEX IF NOT EXISTS idx_investigations_detection_result_id ON public.investigations (detection_result_id);
CREATE INDEX IF NOT EXISTS idx_investigations_consumer_id ON public.investigations (consumer_id);
CREATE INDEX IF NOT EXISTS idx_investigations_assigned_to ON public.investigations (assigned_to);
CREATE INDEX IF NOT EXISTS idx_investigations_status_priority ON public.investigations (status, priority);

CREATE INDEX IF NOT EXISTS idx_investigation_notes_investigation_id ON public.investigation_notes (investigation_id);
CREATE INDEX IF NOT EXISTS idx_investigation_notes_user_id ON public.investigation_notes (user_id);

CREATE INDEX IF NOT EXISTS idx_generated_reports_dataset_id ON public.generated_reports (dataset_id);
CREATE INDEX IF NOT EXISTS idx_generated_reports_detection_run_id ON public.generated_reports (detection_run_id);
CREATE INDEX IF NOT EXISTS idx_generated_reports_generated_by ON public.generated_reports (generated_by);

-- ----------------------------------------------------------------------------
-- 4. Updated-At Triggers
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_datasets_updated_at ON public.datasets;
CREATE TRIGGER trg_datasets_updated_at
    BEFORE UPDATE ON public.datasets
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_consumers_updated_at ON public.consumers;
CREATE TRIGGER trg_consumers_updated_at
    BEFORE UPDATE ON public.consumers
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_consumer_locations_updated_at ON public.consumer_locations;
CREATE TRIGGER trg_consumer_locations_updated_at
    BEFORE UPDATE ON public.consumer_locations
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_investigations_updated_at ON public.investigations;
CREATE TRIGGER trg_investigations_updated_at
    BEFORE UPDATE ON public.investigations
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Security-Definer Role Helpers (prevent RLS recursion, safe search_path)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
    SELECT role
    FROM public.profiles
    WHERE id = auth.uid()
      AND is_active = TRUE
    LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = auth.uid()
          AND is_active = TRUE
          AND role = 'admin'
    );
$$;

CREATE OR REPLACE FUNCTION public.has_any_role(allowed_roles TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = auth.uid()
          AND is_active = TRUE
          AND role = ANY(allowed_roles)
    );
$$;

REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.has_any_role(TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_any_role(TEXT[]) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 6. Duplicate-Safe Profile Creation & Role-Escalation Guard Triggers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_catalog
AS $$
DECLARE
    resolved_name TEXT;
BEGIN
    resolved_name := COALESCE(
        NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
        split_part(COALESCE(NEW.email, ''), '@', 1),
        ''
    );

    -- Always enforce default role 'viewer'; never trust client metadata for privilege elevation.
    INSERT INTO public.profiles (id, full_name, email, avatar_url, role, is_active)
    VALUES (
        NEW.id,
        resolved_name,
        COALESCE(NEW.email, ''),
        NULLIF(trim(NEW.raw_user_meta_data ->> 'avatar_url'), ''),
        'viewer',
        TRUE
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

CREATE OR REPLACE FUNCTION public.prevent_non_admin_role_or_active_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
    -- When called under an authenticated JWT session (auth.uid() IS NOT NULL),
    -- non-admin users cannot alter role or is_active (prevents privilege escalation).
    IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
        IF NEW.role IS DISTINCT FROM OLD.role THEN
            RAISE EXCEPTION 'Only administrators may modify user roles.'
                USING ERRCODE = '42501';
        END IF;
        IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
            RAISE EXCEPTION 'Only administrators may modify account active status.'
                USING ERRCODE = '42501';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_prevent_role_escalation ON public.profiles;
CREATE TRIGGER trg_profiles_prevent_role_escalation
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.prevent_non_admin_role_or_active_change();

-- ----------------------------------------------------------------------------
-- 7. Enable Row Level Security (RLS) on All Application Tables
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datasets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dataset_columns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consumers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consumer_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.model_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detection_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detection_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.early_warnings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.model_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.investigations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.investigation_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.generated_reports ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 8. RLS Policies (Non-recursive, least-privilege, idempotent)
-- ----------------------------------------------------------------------------

-- profiles
DROP POLICY IF EXISTS profiles_select_self_or_admin ON public.profiles;
CREATE POLICY profiles_select_self_or_admin ON public.profiles
    FOR SELECT TO authenticated
    USING (id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS profiles_insert_self_viewer_only ON public.profiles;
CREATE POLICY profiles_insert_self_viewer_only ON public.profiles
    FOR INSERT TO authenticated
    WITH CHECK (id = auth.uid() AND role = 'viewer' AND is_active = TRUE);

DROP POLICY IF EXISTS profiles_update_self_or_admin ON public.profiles;
CREATE POLICY profiles_update_self_or_admin ON public.profiles
    FOR UPDATE TO authenticated
    USING (id = auth.uid() OR public.is_admin())
    WITH CHECK (
        public.is_admin()
        OR (
            id = auth.uid()
            AND role = public.current_user_role()
            AND is_active = TRUE
        )
    );

DROP POLICY IF EXISTS profiles_delete_admin_only ON public.profiles;
CREATE POLICY profiles_delete_admin_only ON public.profiles
    FOR DELETE TO authenticated
    USING (public.is_admin());

-- datasets
DROP POLICY IF EXISTS datasets_select_authenticated ON public.datasets;
CREATE POLICY datasets_select_authenticated ON public.datasets
    FOR SELECT TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator', 'viewer']));

DROP POLICY IF EXISTS datasets_insert_authorized ON public.datasets;
CREATE POLICY datasets_insert_authorized ON public.datasets
    FOR INSERT TO authenticated
    WITH CHECK (
        public.has_any_role(ARRAY['admin', 'analyst'])
        AND (uploaded_by IS NULL OR uploaded_by = auth.uid())
    );

DROP POLICY IF EXISTS datasets_update_authorized ON public.datasets;
CREATE POLICY datasets_update_authorized ON public.datasets
    FOR UPDATE TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst']))
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst']));

DROP POLICY IF EXISTS datasets_delete_admin_only ON public.datasets;
CREATE POLICY datasets_delete_admin_only ON public.datasets
    FOR DELETE TO authenticated
    USING (public.is_admin());

-- dataset_columns
DROP POLICY IF EXISTS dataset_columns_select_authenticated ON public.dataset_columns;
CREATE POLICY dataset_columns_select_authenticated ON public.dataset_columns
    FOR SELECT TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator', 'viewer']));

DROP POLICY IF EXISTS dataset_columns_write_authorized ON public.dataset_columns;
CREATE POLICY dataset_columns_write_authorized ON public.dataset_columns
    FOR ALL TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst']))
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst']));

-- consumers
DROP POLICY IF EXISTS consumers_select_authenticated ON public.consumers;
CREATE POLICY consumers_select_authenticated ON public.consumers
    FOR SELECT TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator', 'viewer']));

DROP POLICY IF EXISTS consumers_insert_authorized ON public.consumers;
CREATE POLICY consumers_insert_authorized ON public.consumers
    FOR INSERT TO authenticated
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst']));

DROP POLICY IF EXISTS consumers_update_authorized ON public.consumers;
CREATE POLICY consumers_update_authorized ON public.consumers
    FOR UPDATE TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst']))
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst']));

DROP POLICY IF EXISTS consumers_delete_admin_only ON public.consumers;
CREATE POLICY consumers_delete_admin_only ON public.consumers
    FOR DELETE TO authenticated
    USING (public.is_admin());

-- consumer_locations
DROP POLICY IF EXISTS consumer_locations_select_authenticated ON public.consumer_locations;
CREATE POLICY consumer_locations_select_authenticated ON public.consumer_locations
    FOR SELECT TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator', 'viewer']));

DROP POLICY IF EXISTS consumer_locations_insert_authorized ON public.consumer_locations;
CREATE POLICY consumer_locations_insert_authorized ON public.consumer_locations
    FOR INSERT TO authenticated
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst', 'investigator']));

DROP POLICY IF EXISTS consumer_locations_update_authorized ON public.consumer_locations;
CREATE POLICY consumer_locations_update_authorized ON public.consumer_locations
    FOR UPDATE TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator']))
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst', 'investigator']));

DROP POLICY IF EXISTS consumer_locations_delete_admin_only ON public.consumer_locations;
CREATE POLICY consumer_locations_delete_admin_only ON public.consumer_locations
    FOR DELETE TO authenticated
    USING (public.is_admin());

-- model_versions
DROP POLICY IF EXISTS model_versions_select_authenticated ON public.model_versions;
CREATE POLICY model_versions_select_authenticated ON public.model_versions
    FOR SELECT TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator', 'viewer']));

DROP POLICY IF EXISTS model_versions_write_authorized ON public.model_versions;
CREATE POLICY model_versions_write_authorized ON public.model_versions
    FOR ALL TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst']))
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst']));

-- model_evaluations
DROP POLICY IF EXISTS model_evaluations_select_authenticated ON public.model_evaluations;
CREATE POLICY model_evaluations_select_authenticated ON public.model_evaluations
    FOR SELECT TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator', 'viewer']));

DROP POLICY IF EXISTS model_evaluations_write_authorized ON public.model_evaluations;
CREATE POLICY model_evaluations_write_authorized ON public.model_evaluations
    FOR ALL TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst']))
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst']));

-- detection_runs
DROP POLICY IF EXISTS detection_runs_select_authenticated ON public.detection_runs;
CREATE POLICY detection_runs_select_authenticated ON public.detection_runs
    FOR SELECT TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator', 'viewer']));

DROP POLICY IF EXISTS detection_runs_insert_authorized ON public.detection_runs;
CREATE POLICY detection_runs_insert_authorized ON public.detection_runs
    FOR INSERT TO authenticated
    WITH CHECK (
        public.has_any_role(ARRAY['admin', 'analyst'])
        AND (created_by IS NULL OR created_by = auth.uid())
    );

DROP POLICY IF EXISTS detection_runs_update_authorized ON public.detection_runs;
CREATE POLICY detection_runs_update_authorized ON public.detection_runs
    FOR UPDATE TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst']))
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst']));

DROP POLICY IF EXISTS detection_runs_delete_admin_only ON public.detection_runs;
CREATE POLICY detection_runs_delete_admin_only ON public.detection_runs
    FOR DELETE TO authenticated
    USING (public.is_admin());

-- detection_results
DROP POLICY IF EXISTS detection_results_select_authenticated ON public.detection_results;
CREATE POLICY detection_results_select_authenticated ON public.detection_results
    FOR SELECT TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator', 'viewer']));

DROP POLICY IF EXISTS detection_results_insert_authorized ON public.detection_results;
CREATE POLICY detection_results_insert_authorized ON public.detection_results
    FOR INSERT TO authenticated
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst']));

DROP POLICY IF EXISTS detection_results_update_authorized ON public.detection_results;
CREATE POLICY detection_results_update_authorized ON public.detection_results
    FOR UPDATE TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator']))
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst', 'investigator']));

DROP POLICY IF EXISTS detection_results_delete_admin_only ON public.detection_results;
CREATE POLICY detection_results_delete_admin_only ON public.detection_results
    FOR DELETE TO authenticated
    USING (public.is_admin());

-- early_warnings
DROP POLICY IF EXISTS early_warnings_select_authenticated ON public.early_warnings;
CREATE POLICY early_warnings_select_authenticated ON public.early_warnings
    FOR SELECT TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator', 'viewer']));

DROP POLICY IF EXISTS early_warnings_write_authorized ON public.early_warnings;
CREATE POLICY early_warnings_write_authorized ON public.early_warnings
    FOR ALL TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator']))
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst', 'investigator']));

-- investigations
DROP POLICY IF EXISTS investigations_select_authenticated ON public.investigations;
CREATE POLICY investigations_select_authenticated ON public.investigations
    FOR SELECT TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator', 'viewer']));

DROP POLICY IF EXISTS investigations_insert_authorized ON public.investigations;
CREATE POLICY investigations_insert_authorized ON public.investigations
    FOR INSERT TO authenticated
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst', 'investigator']));

DROP POLICY IF EXISTS investigations_update_authorized ON public.investigations;
CREATE POLICY investigations_update_authorized ON public.investigations
    FOR UPDATE TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator']))
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst', 'investigator']));

DROP POLICY IF EXISTS investigations_delete_admin_only ON public.investigations;
CREATE POLICY investigations_delete_admin_only ON public.investigations
    FOR DELETE TO authenticated
    USING (public.is_admin());

-- investigation_notes (must record the authenticated user)
DROP POLICY IF EXISTS investigation_notes_select_authenticated ON public.investigation_notes;
CREATE POLICY investigation_notes_select_authenticated ON public.investigation_notes
    FOR SELECT TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator', 'viewer']));

DROP POLICY IF EXISTS investigation_notes_insert_authenticated_author ON public.investigation_notes;
CREATE POLICY investigation_notes_insert_authenticated_author ON public.investigation_notes
    FOR INSERT TO authenticated
    WITH CHECK (
        public.has_any_role(ARRAY['admin', 'analyst', 'investigator'])
        AND user_id = auth.uid()
    );

DROP POLICY IF EXISTS investigation_notes_update_author_only ON public.investigation_notes;
CREATE POLICY investigation_notes_update_author_only ON public.investigation_notes
    FOR UPDATE TO authenticated
    USING (
        user_id = auth.uid()
        AND public.has_any_role(ARRAY['admin', 'analyst', 'investigator'])
    )
    WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS investigation_notes_delete_admin_only ON public.investigation_notes;
CREATE POLICY investigation_notes_delete_admin_only ON public.investigation_notes
    FOR DELETE TO authenticated
    USING (public.is_admin());

-- generated_reports
DROP POLICY IF EXISTS generated_reports_select_authenticated ON public.generated_reports;
CREATE POLICY generated_reports_select_authenticated ON public.generated_reports
    FOR SELECT TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator', 'viewer']));

DROP POLICY IF EXISTS generated_reports_insert_authorized ON public.generated_reports;
CREATE POLICY generated_reports_insert_authorized ON public.generated_reports
    FOR INSERT TO authenticated
    WITH CHECK (
        public.has_any_role(ARRAY['admin', 'analyst', 'investigator'])
        AND (generated_by IS NULL OR generated_by = auth.uid())
    );

DROP POLICY IF EXISTS generated_reports_delete_admin_only ON public.generated_reports;
CREATE POLICY generated_reports_delete_admin_only ON public.generated_reports
    FOR DELETE TO authenticated
    USING (public.is_admin());

-- ----------------------------------------------------------------------------
-- 9. Private Storage Buckets & Storage RLS Policies (no public buckets)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES
    ('datasets', 'datasets', FALSE),
    ('reports', 'reports', FALSE)
ON CONFLICT (id) DO UPDATE
SET public = FALSE;

DROP POLICY IF EXISTS storage_datasets_select_authenticated ON storage.objects;
CREATE POLICY storage_datasets_select_authenticated ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id = 'datasets'
        AND public.has_any_role(ARRAY['admin', 'analyst', 'investigator', 'viewer'])
    );

DROP POLICY IF EXISTS storage_datasets_insert_authorized ON storage.objects;
CREATE POLICY storage_datasets_insert_authorized ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'datasets'
        AND public.has_any_role(ARRAY['admin', 'analyst'])
    );

DROP POLICY IF EXISTS storage_datasets_update_authorized ON storage.objects;
CREATE POLICY storage_datasets_update_authorized ON storage.objects
    FOR UPDATE TO authenticated
    USING (
        bucket_id = 'datasets'
        AND public.has_any_role(ARRAY['admin', 'analyst'])
    )
    WITH CHECK (
        bucket_id = 'datasets'
        AND public.has_any_role(ARRAY['admin', 'analyst'])
    );

DROP POLICY IF EXISTS storage_datasets_delete_admin_only ON storage.objects;
CREATE POLICY storage_datasets_delete_admin_only ON storage.objects
    FOR DELETE TO authenticated
    USING (
        bucket_id = 'datasets'
        AND public.is_admin()
    );

DROP POLICY IF EXISTS storage_reports_select_authenticated ON storage.objects;
CREATE POLICY storage_reports_select_authenticated ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id = 'reports'
        AND public.has_any_role(ARRAY['admin', 'analyst', 'investigator', 'viewer'])
    );

DROP POLICY IF EXISTS storage_reports_insert_authorized ON storage.objects;
CREATE POLICY storage_reports_insert_authorized ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'reports'
        AND public.has_any_role(ARRAY['admin', 'analyst', 'investigator'])
    );

DROP POLICY IF EXISTS storage_reports_delete_admin_only ON storage.objects;
CREATE POLICY storage_reports_delete_admin_only ON storage.objects
    FOR DELETE TO authenticated
    USING (
        bucket_id = 'reports'
        AND public.is_admin()
    );

-- ----------------------------------------------------------------------------
-- 10. Least-Privilege SQL Grants (anon blocked; authenticated governed by RLS)
-- ----------------------------------------------------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON
    public.profiles,
    public.datasets,
    public.dataset_columns,
    public.consumers,
    public.consumer_locations,
    public.model_versions,
    public.detection_runs,
    public.detection_results,
    public.early_warnings,
    public.model_evaluations,
    public.investigations,
    public.investigation_notes,
    public.generated_reports
TO authenticated, service_role;
