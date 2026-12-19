-- ============================================================================
-- VOLTGUARD AI — Phase 3 Additive Dataset Metadata Columns
-- Target: existing public.datasets table (no duplicate tables; preserves data & RLS)
-- ============================================================================

ALTER TABLE public.datasets
    ADD COLUMN IF NOT EXISTS validation_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS quality_report JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS preprocessing_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS preprocessing_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS processing_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;
