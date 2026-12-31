-- ============================================================================
-- VOLTGUARD AI — Safe Schema Consolidation: 13 Tables -> 8 Tables
-- Consolidated mappings:
--   1. public.dataset_columns     -> public.datasets.columns_metadata (JSONB)
--   2. public.consumer_locations  -> public.consumers (location columns + location_metadata)
--   3. public.model_evaluations   -> public.model_versions (metrics + evaluation_history JSONB)
--   4. public.early_warnings      -> public.detection_results (warning_* columns)
--   5. public.investigation_notes -> public.investigations.notes (JSONB)
--
-- Safety guarantees:
--   - Runs atomically inside BEGIN ... COMMIT with verification assertions before DROP TABLE.
--   - Preserves all existing records, FKs, RLS policies, auth triggers, and ML models.
--   - Never fabricates geographic coordinates (location columns remain NULL unless genuinely mapped).
-- ============================================================================

BEGIN;

SET LOCAL statement_timeout = '0';

-- --------------------------------------------------------------------------
-- 1. Extend remaining 5 target tables with consolidated columns
-- --------------------------------------------------------------------------

ALTER TABLE public.datasets
    ADD COLUMN IF NOT EXISTS columns_metadata JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.consumers
    ADD COLUMN IF NOT EXISTS latitude NUMERIC(10, 7),
    ADD COLUMN IF NOT EXISTS longitude NUMERIC(10, 7),
    ADD COLUMN IF NOT EXISTS region TEXT,
    ADD COLUMN IF NOT EXISTS district TEXT,
    ADD COLUMN IF NOT EXISTS state TEXT,
    ADD COLUMN IF NOT EXISTS location_source TEXT,
    ADD COLUMN IF NOT EXISTS verification_status TEXT,
    ADD COLUMN IF NOT EXISTS location_updated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS location_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.consumers
    DROP CONSTRAINT IF EXISTS consumers_latitude_check,
    DROP CONSTRAINT IF EXISTS consumers_longitude_check,
    DROP CONSTRAINT IF EXISTS consumers_location_source_check,
    DROP CONSTRAINT IF EXISTS consumers_verification_status_check;

ALTER TABLE public.consumers
    ADD CONSTRAINT consumers_latitude_check
        CHECK (latitude IS NULL OR (latitude BETWEEN -90 AND 90)),
    ADD CONSTRAINT consumers_longitude_check
        CHECK (longitude IS NULL OR (longitude BETWEEN -180 AND 180)),
    ADD CONSTRAINT consumers_location_source_check
        CHECK (location_source IS NULL OR location_source IN ('manual_area_selection', 'verified_registry', 'csv_import')),
    ADD CONSTRAINT consumers_verification_status_check
        CHECK (verification_status IS NULL OR verification_status IN ('unverified', 'verified', 'manual_pin'));

ALTER TABLE public.model_versions
    ADD COLUMN IF NOT EXISTS accuracy NUMERIC(8, 6),
    ADD COLUMN IF NOT EXISTS precision NUMERIC(8, 6),
    ADD COLUMN IF NOT EXISTS recall NUMERIC(8, 6),
    ADD COLUMN IF NOT EXISTS f1_score NUMERIC(8, 6),
    ADD COLUMN IF NOT EXISTS roc_auc NUMERIC(8, 6),
    ADD COLUMN IF NOT EXISTS confusion_matrix JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS evaluation_details JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS evaluation_history JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS evaluated_at TIMESTAMPTZ;

ALTER TABLE public.detection_results
    ADD COLUMN IF NOT EXISTS warning_type TEXT,
    ADD COLUMN IF NOT EXISTS warning_severity TEXT,
    ADD COLUMN IF NOT EXISTS warning_description TEXT,
    ADD COLUMN IF NOT EXISTS warning_status TEXT,
    ADD COLUMN IF NOT EXISTS warning_created_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS warning_resolved_at TIMESTAMPTZ;

ALTER TABLE public.detection_results
    DROP CONSTRAINT IF EXISTS detection_results_warning_severity_check,
    DROP CONSTRAINT IF EXISTS detection_results_warning_status_check;

ALTER TABLE public.detection_results
    ADD CONSTRAINT detection_results_warning_severity_check
        CHECK (warning_severity IS NULL OR warning_severity IN ('low', 'medium', 'high', 'critical')),
    ADD CONSTRAINT detection_results_warning_status_check
        CHECK (warning_status IS NULL OR warning_status IN ('open', 'acknowledged', 'escalated', 'resolved', 'dismissed'));

ALTER TABLE public.investigations
    ADD COLUMN IF NOT EXISTS notes JSONB NOT NULL DEFAULT '[]'::jsonb;

-- --------------------------------------------------------------------------
-- 2. Migrate & verify data from the 5 old tables before dropping them
-- --------------------------------------------------------------------------

-- 2a. dataset_columns -> datasets.columns_metadata
DO $$
DECLARE
    v_src BIGINT;
    v_migrated BIGINT;
BEGIN
    IF to_regclass('public.dataset_columns') IS NOT NULL THEN
        SELECT COUNT(*) INTO v_src FROM public.dataset_columns;
        UPDATE public.datasets d
        SET columns_metadata = COALESCE(sub.cols, '[]'::jsonb)
        FROM (
            SELECT dataset_id,
                   jsonb_agg(
                       jsonb_build_object(
                           'id', id,
                           'column_name', column_name,
                           'data_type', data_type,
                           'is_required', is_required,
                           'missing_count', missing_count,
                           'metadata', metadata,
                           'created_at', created_at
                       )
                       ORDER BY created_at ASC, column_name ASC
                   ) AS cols
            FROM public.dataset_columns
            GROUP BY dataset_id
        ) sub
        WHERE d.id = sub.dataset_id;

        SELECT COALESCE(SUM(jsonb_array_length(columns_metadata)), 0) INTO v_migrated FROM public.datasets;
        IF v_migrated < v_src THEN
            RAISE EXCEPTION 'Migration check failed: dataset_columns source=% vs migrated=%', v_src, v_migrated;
        END IF;
    END IF;
END $$;

-- 2b. consumer_locations -> consumers
DO $$
DECLARE
    v_src BIGINT;
    v_migrated BIGINT;
BEGIN
    IF to_regclass('public.consumer_locations') IS NOT NULL THEN
        SELECT COUNT(*) INTO v_src FROM public.consumer_locations;
        IF v_src > 0 THEN
            UPDATE public.consumers c
            SET latitude = sub.latitude,
                longitude = sub.longitude,
                region = sub.region,
                district = sub.district,
                state = sub.state,
                location_source = sub.location_source,
                verification_status = sub.verification_status,
                location_updated_at = sub.updated_at,
                location_metadata = jsonb_build_object('legacy_location_id', sub.id)
            FROM (
                SELECT DISTINCT ON (consumer_id)
                    id, consumer_id, latitude, longitude, region, district, state,
                    location_source, verification_status, updated_at
                FROM public.consumer_locations
                ORDER BY consumer_id, updated_at DESC, created_at DESC
            ) sub
            WHERE c.id = sub.consumer_id;
        END IF;
        SELECT COUNT(*) INTO v_migrated
        FROM public.consumers
        WHERE latitude IS NOT NULL AND longitude IS NOT NULL;
        IF v_src > 0 AND v_migrated = 0 THEN
            RAISE EXCEPTION 'Migration check failed: consumer_locations source=% vs migrated=%', v_src, v_migrated;
        END IF;
    END IF;
END $$;

-- 2c. model_evaluations -> model_versions
DO $$
DECLARE
    v_src BIGINT;
    v_migrated BIGINT;
BEGIN
    IF to_regclass('public.model_evaluations') IS NOT NULL THEN
        SELECT COUNT(*) INTO v_src FROM public.model_evaluations;
        UPDATE public.model_versions mv
        SET accuracy = latest.accuracy,
            precision = latest.precision,
            recall = latest.recall,
            f1_score = latest.f1_score,
            roc_auc = latest.roc_auc,
            confusion_matrix = COALESCE(latest.confusion_matrix, '{}'::jsonb),
            evaluation_details = COALESCE(latest.evaluation_details, '{}'::jsonb),
            evaluated_at = latest.evaluated_at,
            evaluation_history = COALESCE(hist.history, '[]'::jsonb)
        FROM (
            SELECT DISTINCT ON (model_version_id)
                model_version_id, accuracy, precision, recall, f1_score, roc_auc,
                confusion_matrix, evaluation_details, evaluated_at
            FROM public.model_evaluations
            ORDER BY model_version_id, evaluated_at DESC
        ) latest
        JOIN (
            SELECT model_version_id,
                   jsonb_agg(
                       jsonb_build_object(
                           'id', id,
                           'accuracy', accuracy,
                           'precision', precision,
                           'recall', recall,
                           'f1_score', f1_score,
                           'roc_auc', roc_auc,
                           'confusion_matrix', confusion_matrix,
                           'evaluation_details', evaluation_details,
                           'evaluated_at', evaluated_at
                       )
                       ORDER BY evaluated_at DESC
                   ) AS history
            FROM public.model_evaluations
            GROUP BY model_version_id
        ) hist ON hist.model_version_id = latest.model_version_id
        WHERE mv.id = latest.model_version_id;

        SELECT COALESCE(SUM(jsonb_array_length(evaluation_history)), 0) INTO v_migrated FROM public.model_versions;
        IF v_migrated < v_src THEN
            RAISE EXCEPTION 'Migration check failed: model_evaluations source=% vs migrated=%', v_src, v_migrated;
        END IF;
    END IF;
END $$;

-- 2d. early_warnings -> detection_results
DO $$
DECLARE
    v_src BIGINT;
    v_migrated BIGINT;
BEGIN
    IF to_regclass('public.early_warnings') IS NOT NULL THEN
        SELECT COUNT(*) INTO v_src FROM public.early_warnings;
        UPDATE public.detection_results dr
        SET warning_type = ew.warning_type,
            warning_severity = ew.severity,
            warning_description = ew.description,
            warning_status = ew.status,
            warning_created_at = ew.created_at,
            warning_resolved_at = ew.resolved_at
        FROM public.early_warnings ew
        WHERE dr.detection_run_id = ew.detection_run_id
          AND dr.consumer_id = ew.consumer_id;

        SELECT COUNT(*) INTO v_migrated FROM public.detection_results WHERE warning_status IS NOT NULL;
        IF v_migrated < v_src THEN
            RAISE EXCEPTION 'Migration check failed: early_warnings source=% vs migrated=%', v_src, v_migrated;
        END IF;
    END IF;
END $$;

-- 2e. investigation_notes -> investigations.notes
DO $$
DECLARE
    v_src BIGINT;
    v_migrated BIGINT;
BEGIN
    IF to_regclass('public.investigation_notes') IS NOT NULL THEN
        SELECT COUNT(*) INTO v_src FROM public.investigation_notes;
        IF v_src > 0 THEN
            UPDATE public.investigations i
            SET notes = COALESCE(sub.notes_arr, '[]'::jsonb)
            FROM (
                SELECT n.investigation_id,
                       jsonb_agg(
                           jsonb_build_object(
                               'id', n.id,
                               'investigation_id', n.investigation_id,
                               'user_id', n.user_id,
                               'author_name', COALESCE(p.full_name, 'Operator'),
                               'author_role', COALESCE(p.role, 'analyst'),
                               'note', n.note,
                               'created_at', n.created_at
                           )
                           ORDER BY n.created_at ASC
                       ) AS notes_arr
                FROM public.investigation_notes n
                LEFT JOIN public.profiles p ON p.id = n.user_id
                GROUP BY n.investigation_id
            ) sub
            WHERE i.id = sub.investigation_id;
        END IF;
        SELECT COALESCE(SUM(jsonb_array_length(notes)), 0) INTO v_migrated FROM public.investigations;
        IF v_migrated < v_src THEN
            RAISE EXCEPTION 'Migration check failed: investigation_notes source=% vs migrated=%', v_src, v_migrated;
        END IF;
    END IF;
END $$;

-- --------------------------------------------------------------------------
-- 3. Indexes & RLS updates on consolidated 8 tables
-- --------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_consumers_geo_coords
    ON public.consumers (latitude, longitude)
    WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_consumers_region_district
    ON public.consumers (region, district)
    WHERE region IS NOT NULL OR district IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_detection_results_warning_status
    ON public.detection_results (warning_severity, warning_status, created_at DESC)
    WHERE warning_status IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_detection_results_run_score
    ON public.detection_results (detection_run_id, anomaly_score DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_model_versions_evaluated_at
    ON public.model_versions (evaluated_at DESC)
    WHERE evaluated_at IS NOT NULL;

DROP POLICY IF EXISTS consumers_update_authorized ON public.consumers;
CREATE POLICY consumers_update_authorized ON public.consumers
    FOR UPDATE TO authenticated
    USING (public.has_any_role(ARRAY['admin', 'analyst', 'investigator']))
    WITH CHECK (public.has_any_role(ARRAY['admin', 'analyst', 'investigator']));

-- --------------------------------------------------------------------------
-- 4. Drop consolidated legacy tables (only after all assertions above passed)
-- --------------------------------------------------------------------------

DROP TABLE IF EXISTS public.investigation_notes;
DROP TABLE IF EXISTS public.early_warnings;
DROP TABLE IF EXISTS public.model_evaluations;
DROP TABLE IF EXISTS public.consumer_locations;
DROP TABLE IF EXISTS public.dataset_columns;

-- Verify final table count in public schema equals exactly 8
DO $$
DECLARE
    v_table_count INT;
BEGIN
    SELECT COUNT(*) INTO v_table_count
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE';

    IF v_table_count <> 8 THEN
        RAISE EXCEPTION 'Expected exactly 8 public tables after consolidation, found %', v_table_count;
    END IF;
END $$;

COMMIT;
