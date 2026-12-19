-- ============================================================================
-- VOLTGUARD AI — Phase 4+ Additive Metadata Columns for ML & Reporting
-- Preserves all existing 13 tables, constraints, RLS policies, and data.
-- ============================================================================

ALTER TABLE public.model_versions
    ADD COLUMN IF NOT EXISTS is_supervised BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS hyperparameters JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS feature_columns JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.detection_runs
    ADD COLUMN IF NOT EXISTS parameters JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS error_details TEXT;

ALTER TABLE public.generated_reports
    ADD COLUMN IF NOT EXISTS report_format TEXT NOT NULL DEFAULT 'csv'
        CHECK (report_format IN ('csv', 'pdf')),
    ADD COLUMN IF NOT EXISTS summary JSONB NOT NULL DEFAULT '{}'::jsonb;
