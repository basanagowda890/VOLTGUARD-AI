from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
import pytest

from app.core.config import get_settings
from app.core.security import require_authenticated_profile
from app.integrations.supabase import get_postgres_connection
from app.main import app
from app.ml.anomaly_detection.detectors import run_isolation_forest, run_local_outlier_factor
from app.ml.classification.supervised import run_supervised_classifier
from app.ml.clustering.geospatial import compute_geographic_clusters
from app.ml.features import extract_features_from_csv_file
from app.ml import model_loader as model_loader_mod
from app.repositories.dataset_repository import DatasetRepository
from app.schemas.profile import ProfileResponse
from app.services import detection_service as detection_service_mod
from app.services import report_service as report_service_mod
from app.api.routes import consumers as consumers_route_mod

client = TestClient(app)


def _make_profile(user_id: UUID, email: str, role: str) -> ProfileResponse:
    now = datetime.now(timezone.utc)
    return ProfileResponse(
        id=user_id,
        full_name=f"{role.title()} Tester",
        email=email,
        avatar_url=None,
        role=role,  # type: ignore[arg-type]
        is_active=True,
        created_at=now,
        updated_at=now,
    )


def _create_ephemeral_user(user_id: UUID, email: str, role: str) -> None:
    settings = get_settings()
    with get_postgres_connection(settings) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
                VALUES (%s::uuid, '00000000-0000-0000-0000-000000000000'::uuid, 'authenticated', 'authenticated', %s, 'x', now(), now())
                ON CONFLICT (id) DO NOTHING;
                """,
                (str(user_id), email),
            )
            cur.execute(
                """
                INSERT INTO public.profiles (id, full_name, email, role, is_active)
                VALUES (%s::uuid, %s, %s, %s, TRUE)
                ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;
                """,
                (str(user_id), f"{role.title()} Tester", email, role),
            )
        conn.commit()


def _cleanup_test_entities(dataset_id: UUID | None, user_id: UUID, artifact_paths: list[str]) -> None:
    settings = get_settings()
    with get_postgres_connection(settings) as conn:
        with conn.cursor() as cur:
            if dataset_id is not None:
                cur.execute(
                    "DELETE FROM public.generated_reports WHERE dataset_id = %s::uuid;",
                    (str(dataset_id),),
                )
                cur.execute(
                    """
                    DELETE FROM public.investigation_notes
                    WHERE investigation_id IN (
                        SELECT i.id FROM public.investigations i
                        JOIN public.consumers c ON c.id = i.consumer_id
                        WHERE c.dataset_id = %s::uuid
                    );
                    """,
                    (str(dataset_id),),
                )
                cur.execute(
                    """
                    DELETE FROM public.investigations
                    WHERE consumer_id IN (SELECT id FROM public.consumers WHERE dataset_id = %s::uuid);
                    """,
                    (str(dataset_id),),
                )
                cur.execute(
                    """
                    DELETE FROM public.early_warnings
                    WHERE consumer_id IN (SELECT id FROM public.consumers WHERE dataset_id = %s::uuid);
                    """,
                    (str(dataset_id),),
                )
                cur.execute(
                    """
                    DELETE FROM public.detection_results
                    WHERE detection_run_id IN (SELECT id FROM public.detection_runs WHERE dataset_id = %s::uuid);
                    """,
                    (str(dataset_id),),
                )
                cur.execute("DELETE FROM public.detection_runs WHERE dataset_id = %s::uuid;", (str(dataset_id),))
                cur.execute(
                    """
                    DELETE FROM public.model_evaluations
                    WHERE model_version_id IN (SELECT id FROM public.model_versions WHERE training_dataset_id = %s::uuid);
                    """,
                    (str(dataset_id),),
                )
                cur.execute(
                    """
                    SELECT model_file_path FROM public.model_versions
                    WHERE training_dataset_id = %s::uuid AND model_file_path IS NOT NULL;
                    """,
                    (str(dataset_id),),
                )
                for row in cur.fetchall():
                    if row[0] and row[0] not in artifact_paths:
                        artifact_paths.append(row[0])
                cur.execute("DELETE FROM public.model_versions WHERE training_dataset_id = %s::uuid;", (str(dataset_id),))
                cur.execute(
                    """
                    DELETE FROM public.consumer_locations
                    WHERE consumer_id IN (SELECT id FROM public.consumers WHERE dataset_id = %s::uuid);
                    """,
                    (str(dataset_id),),
                )
                cur.execute("DELETE FROM public.consumers WHERE dataset_id = %s::uuid;", (str(dataset_id),))
                cur.execute("DELETE FROM public.dataset_columns WHERE dataset_id = %s::uuid;", (str(dataset_id),))
                cur.execute("DELETE FROM public.datasets WHERE id = %s::uuid;", (str(dataset_id),))
            cur.execute("DELETE FROM auth.users WHERE id = %s::uuid;", (str(user_id),))
        conn.commit()

    from app.ml.model_loader import TRAINED_MODELS_DIR

    for fname in artifact_paths:
        (TRAINED_MODELS_DIR / fname).unlink(missing_ok=True)


def _write_sample_sgcc_csv(target_path: Path, *, include_labels: bool = True, days: int = 32) -> None:
    day_cols = [f"2026-01-{i + 1:02d}" for i in range(days)]
    headers = ["CONS_NO", "FLAG", *day_cols]
    lines = [",".join(headers)]

    # 16 normal consumers + 4 clear outlier / theft-labeled consumers
    for idx in range(1, 21):
        cid = f"TESTC{idx:03d}"
        is_outlier = idx >= 17
        flag = "1" if (include_labels and is_outlier) else ("0" if include_labels else "")
        vals: list[str] = []
        for d in range(days):
            if is_outlier:
                # Sharp drop + erratic spike pattern
                val = 0.0 if d >= days // 2 else (85.0 if d % 3 == 0 else 1.5)
            else:
                val = 14.0 + (idx % 4) + (d % 3) * 0.4
            vals.append(f"{val:.2f}")
        lines.append(",".join([cid, flag, *vals]))

    target_path.write_text("\n".join(lines), encoding="utf-8")


# ---------------------------------------------------------------------------
# Pure ML Unit Tests (No DB / Storage Dependencies)
# ---------------------------------------------------------------------------


def test_ml_isolation_forest_and_lof_pipelines(tmp_path: Path) -> None:
    csv_path = tmp_path / "sgcc_sample.csv"
    _write_sample_sgcc_csv(csv_path, include_labels=True, days=32)

    extracted = extract_features_from_csv_file(csv_path)
    assert len(extracted.consumer_numbers) == 20
    assert "consumption_trend" in extracted.feature_names
    assert "weekly_std_mean" in extracted.feature_names
    assert "monthly_ratio" in extracted.feature_names

    if_out = run_isolation_forest(
        feature_df=extracted.feature_df,
        consumer_ids=extracted.consumer_numbers,
        parameters={"n_estimators": 80, "contamination": 0.2, "risk_threshold": 0.6},
        model_dir=tmp_path,
    )
    assert if_out["is_supervised"] is False
    assert "metrics" not in if_out
    assert (tmp_path / if_out["artifact_filename"]).exists()
    assert len(if_out["results"]) == 20
    assert if_out["suspicious_count"] >= 1

    lof_fit = run_local_outlier_factor(
        feature_df=extracted.feature_df,
        consumer_ids=extracted.consumer_numbers,
        parameters={"n_neighbors": 5, "contamination": 0.2, "novelty": False},
        model_dir=tmp_path,
    )
    assert lof_fit["hyperparameters"]["novelty"] is False
    assert (tmp_path / lof_fit["artifact_filename"]).exists()

    lof_nov = run_local_outlier_factor(
        feature_df=extracted.feature_df,
        consumer_ids=extracted.consumer_numbers,
        parameters={"n_neighbors": 5, "contamination": 0.2, "novelty": True},
        model_dir=tmp_path,
    )
    assert lof_nov["hyperparameters"]["novelty"] is True
    assert (tmp_path / lof_nov["artifact_filename"]).exists()


def test_ml_supervised_rf_and_xgboost_and_label_guard(tmp_path: Path) -> None:
    csv_labeled = tmp_path / "sgcc_labeled.csv"
    _write_sample_sgcc_csv(csv_labeled, include_labels=True, days=14)
    extracted = extract_features_from_csv_file(csv_labeled)

    rf_out = run_supervised_classifier(
        algorithm="random_forest",
        feature_df=extracted.feature_df,
        theft_flags=extracted.theft_flags,
        consumer_ids=extracted.consumer_numbers,
        parameters={"n_estimators": 60, "test_size": 0.25, "risk_threshold": 0.5},
        model_dir=tmp_path,
    )
    assert rf_out["is_supervised"] is True
    assert 0.0 <= rf_out["metrics"]["accuracy"] <= 1.0
    assert 0.0 <= rf_out["metrics"]["f1_score"] <= 1.0
    assert set(rf_out["metrics"]["confusion_matrix"].keys()) == {"tn", "fp", "fn", "tp"}
    assert (tmp_path / rf_out["artifact_filename"]).exists()

    xgb_out = run_supervised_classifier(
        algorithm="xgboost",
        feature_df=extracted.feature_df,
        theft_flags=extracted.theft_flags,
        consumer_ids=extracted.consumer_numbers,
        parameters={"n_estimators": 40, "test_size": 0.25, "risk_threshold": 0.5},
        model_dir=tmp_path,
    )
    assert xgb_out["is_supervised"] is True
    assert (tmp_path / xgb_out["artifact_filename"]).exists()

    # Unlabelled dataset must refuse supervised training cleanly
    csv_unlabeled = tmp_path / "sgcc_unlabeled.csv"
    _write_sample_sgcc_csv(csv_unlabeled, include_labels=False, days=14)
    extracted_unlabeled = extract_features_from_csv_file(csv_unlabeled)
    with pytest.raises(ValueError, match="Supervised models require"):
        run_supervised_classifier(
            algorithm="random_forest",
            feature_df=extracted_unlabeled.feature_df,
            theft_flags=extracted_unlabeled.theft_flags,
            consumer_ids=extracted_unlabeled.consumer_numbers,
            parameters={},
            model_dir=tmp_path,
        )


def test_geospatial_clustering_respects_minimum_genuine_coordinates() -> None:
    assert compute_geographic_clusters([], method="kmeans") == []
    assert (
        compute_geographic_clusters(
            [{"latitude": 12.97, "longitude": 77.59}, {"latitude": 12.98, "longitude": 77.60}],
            method="dbscan",
        )
        == []
    )

    pts = [
        {"latitude": 12.9716, "longitude": 77.5946, "region": "Central", "risk_level": "high", "anomaly_score": 0.88},
        {"latitude": 12.9721, "longitude": 77.5951, "region": "Central", "risk_level": "low", "anomaly_score": 0.12},
        {"latitude": 13.0358, "longitude": 77.5970, "region": "North", "risk_level": "critical", "anomaly_score": 0.94},
        {"latitude": 13.0361, "longitude": 77.5975, "region": "North", "risk_level": "medium", "anomaly_score": 0.51},
    ]
    km = compute_geographic_clusters(pts, method="kmeans", n_clusters=2)
    assert len(km) == 2
    assert sum(c["cluster_size"] for c in km) == 4

    db = compute_geographic_clusters(pts, method="dbscan", eps_km=2.0)
    assert len(db) >= 1


def test_saved_model_artifact_load_and_inference_guards(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    csv_labeled = tmp_path / "sgcc_saved_infer.csv"
    _write_sample_sgcc_csv(csv_labeled, include_labels=True, days=14)
    extracted = extract_features_from_csv_file(csv_labeled)

    monkeypatch.setattr(model_loader_mod, "TRAINED_MODELS_DIR", tmp_path)

    iso_out = run_isolation_forest(
        feature_df=extracted.feature_df,
        consumer_ids=extracted.consumer_numbers,
        parameters={"contamination": 0.15, "n_estimators": 40, "risk_threshold": 0.6},
        model_dir=tmp_path,
        training_dataset_id="ds-test-1",
        model_version="v1.0",
        theft_flags=extracted.theft_flags,
    )
    assert iso_out["evaluation_details"]["post_hoc_label_comparison"]["evaluation_mode"] == "post_hoc_reference_only"
    assert len(iso_out["evaluation_details"]["post_hoc_label_comparison"]["limitation"]) >= 10
    iso_bundle = model_loader_mod.load_model_artifact(iso_out["artifact_filename"])
    assert iso_bundle["supports_future_inference"] is True
    assert iso_bundle["training_dataset_id"] == "ds-test-1"
    assert iso_bundle["model_version"] == "v1.0"

    iso_scored = model_loader_mod.score_with_loaded_artifact(
        artifact_filename=iso_out["artifact_filename"],
        feature_df=extracted.feature_df,
        consumer_ids=extracted.consumer_numbers,
        risk_threshold_override=0.6,
    )
    assert len(iso_scored["results"]) == len(extracted.consumer_numbers)

    lof_novel = run_local_outlier_factor(
        feature_df=extracted.feature_df,
        consumer_ids=extracted.consumer_numbers,
        parameters={"contamination": 0.15, "n_neighbors": 5, "novelty": True},
        model_dir=tmp_path,
        training_dataset_id="ds-test-1",
        model_version="v1.0",
        theft_flags=extracted.theft_flags,
    )
    lof_scored = model_loader_mod.score_with_loaded_artifact(
        artifact_filename=lof_novel["artifact_filename"],
        feature_df=extracted.feature_df,
        consumer_ids=extracted.consumer_numbers,
    )
    assert len(lof_scored["results"]) == len(extracted.consumer_numbers)

    lof_transductive = run_local_outlier_factor(
        feature_df=extracted.feature_df,
        consumer_ids=extracted.consumer_numbers,
        parameters={"contamination": 0.15, "n_neighbors": 5, "novelty": False},
        model_dir=tmp_path,
    )
    with pytest.raises(ValueError, match="novelty=False"):
        model_loader_mod.score_with_loaded_artifact(
            artifact_filename=lof_transductive["artifact_filename"],
            feature_df=extracted.feature_df,
            consumer_ids=extracted.consumer_numbers,
        )

    rf_out = run_supervised_classifier(
        algorithm="random_forest",
        feature_df=extracted.feature_df,
        theft_flags=extracted.theft_flags,
        consumer_ids=extracted.consumer_numbers,
        parameters={"n_estimators": 40, "test_size": 0.25, "risk_threshold": 0.5},
        model_dir=tmp_path,
        training_dataset_id="ds-test-1",
        model_version="v1.0",
    )
    rf_scored = model_loader_mod.score_with_loaded_artifact(
        artifact_filename=rf_out["artifact_filename"],
        feature_df=extracted.feature_df,
        consumer_ids=extracted.consumer_numbers,
    )
    assert len(rf_scored["results"]) == len(extracted.consumer_numbers)

    # Missing expected feature column must raise cleanly
    bad_df = extracted.feature_df.drop(columns=["average_consumption"])
    with pytest.raises(ValueError, match="missing required feature"):
        model_loader_mod.score_with_loaded_artifact(
            artifact_filename=rf_out["artifact_filename"],
            feature_df=bad_df,
            consumer_ids=extracted.consumer_numbers,
        )


# ---------------------------------------------------------------------------
# End-to-End FastAPI + PostgreSQL + ML Workflow Test
# ---------------------------------------------------------------------------


def test_end_to_end_ml_detection_investigation_geo_and_reports(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    user_id = uuid4()
    dataset_id = uuid4()
    email = f"phase4-{user_id.hex[:8]}@voltguard.test"
    artifact_paths: list[str] = []
    report_blobs: dict[str, bytes] = {}

    csv_path = tmp_path / "phase4_e2e.csv"
    _write_sample_sgcc_csv(csv_path, include_labels=True, days=14)

    def _fake_download_csv(_storage_path: str, settings=None) -> Path:
        copy_path = tmp_path / f"dl_{uuid4().hex[:6]}.csv"
        copy_path.write_bytes(csv_path.read_bytes())
        return copy_path

    def _fake_upload_report(*, bucket_name: str, storage_path: str, content: bytes, content_type: str, settings=None) -> str:
        report_blobs[f"{bucket_name}/{storage_path}"] = content
        return storage_path

    def _fake_download_report(*, bucket_name: str, storage_path: str, settings=None) -> bytes:
        return report_blobs[f"{bucket_name}/{storage_path}"]

    monkeypatch.setattr(detection_service_mod, "download_dataset_to_tempfile", _fake_download_csv)
    monkeypatch.setattr(consumers_route_mod, "download_dataset_to_tempfile", _fake_download_csv)
    monkeypatch.setattr(report_service_mod, "upload_bucket_bytes", _fake_upload_report)
    monkeypatch.setattr(report_service_mod, "download_bucket_bytes", _fake_download_report)

    try:
        _create_ephemeral_user(user_id, email, "analyst")
        analyst_profile = _make_profile(user_id, email, "analyst")
        app.dependency_overrides[require_authenticated_profile] = lambda: analyst_profile

        repo = DatasetRepository()
        repo.create_dataset(
            dataset_id=dataset_id,
            name="Phase4 E2E SGCC Cohort",
            original_filename="phase4_e2e.csv",
            storage_path=f"{user_id}/{dataset_id}/phase4_e2e.csv",
            file_type="text/csv",
            file_size=csv_path.stat().st_size,
            uploaded_by=user_id,
            total_consumers=20,
            total_records=20,
            status="uploaded",
            validation_summary={"valid": True, "format": "SGCC"},
            quality_report={"total_rows": 20, "total_columns": 16, "data_completeness_pct": 100.0},
            preprocessing_config={"missing_value_strategy": "median"},
            processing_metadata={"source": "pytest"},
            columns_metadata=[
                {"column_name": "CONS_NO", "data_type": "string", "is_required": True, "missing_count": 0, "metadata": {}},
                {"column_name": "FLAG", "data_type": "integer", "is_required": False, "missing_count": 0, "metadata": {}},
            ],
        )

        # Insert 20 consumer rows cleanly
        consumer_rows = [
            {
                "consumer_number": f"TESTC{idx:03d}",
                "theft_flag": 1 if idx >= 17 else 0,
                "total_consumption": 210.0 if idx < 17 else 300.0,
                "average_consumption": 15.0 if idx < 17 else 21.4,
                "minimum_consumption": 14.0 if idx < 17 else 0.0,
                "maximum_consumption": 16.5 if idx < 17 else 85.0,
                "missing_values_count": 0,
            }
            for idx in range(1, 21)
        ]
        repo.batch_upsert_consumers_and_complete(
            dataset_id=dataset_id,
            consumer_rows=consumer_rows,
            batch_size=100,
            preprocessing_config={"missing_value_strategy": "median"},
            preprocessing_summary={"rows_processed": 20},
            processing_metadata={"completed": True},
        )

        # 1. Run Isolation Forest Detection
        det_resp = client.post(
            "/api/detection/run",
            json={
                "dataset_id": str(dataset_id),
                "algorithm": "isolation_forest",
                "contamination": 0.2,
                "n_estimators": 60,
                "risk_threshold": 0.6,
            },
        )
        assert det_resp.status_code == 200, det_resp.text
        det_data = det_resp.json()
        assert det_data["status"] == "completed"
        assert det_data["total_consumers"] == 20
        run_id = det_data["id"]

        # 2. Run Supervised Random Forest
        rf_resp = client.post(
            "/api/detection/run",
            json={
                "dataset_id": str(dataset_id),
                "algorithm": "random_forest",
                "n_estimators": 50,
                "test_size": 0.25,
                "risk_threshold": 0.5,
            },
        )
        assert rf_resp.status_code == 200, rf_resp.text
        assert rf_resp.json()["metrics"]["accuracy"] is not None
        rf_model_version_id = rf_resp.json()["model_version_id"]

        # 2b. Saved-model reusable inference via POST /api/detection/predict
        predict_resp = client.post(
            "/api/detection/predict",
            json={
                "dataset_id": str(dataset_id),
                "model_version_id": rf_model_version_id,
                "risk_threshold": 0.5,
            },
        )
        assert predict_resp.status_code == 200, predict_resp.text
        predict_data = predict_resp.json()
        assert predict_data["status"] == "completed"
        assert predict_data["total_consumers"] == 20
        assert predict_data["model_version_id"] == rf_model_version_id
        assert predict_data["evaluation_details"]["evaluation_type"] == "saved_model_inference"
        assert predict_data["summary"]["mode"] == "saved_model_inference"

        # Collect artifact filenames for cleanup
        models_resp = client.get("/api/models/performance")
        assert models_resp.status_code == 200
        for mv in models_resp.json()["models"]:
            if mv.get("training_dataset_id") == str(dataset_id) and mv.get("model_file_path"):
                artifact_paths.append(mv["model_file_path"])

        # 3. Query Dashboard Overview
        dash_resp = client.get("/api/dashboard/overview")
        assert dash_resp.status_code == 200
        assert dash_resp.json()["summary"]["total_consumers"] >= 20

        # 4. Query Detection Results + Explainability
        res_resp = client.get(f"/api/detection/results?run_id={run_id}&limit=10")
        assert res_resp.status_code == 200
        results_list = res_resp.json()["items"]
        assert len(results_list) == 10
        top_result = results_list[0]
        assert "top_features" in top_result["explanation"]

        # 5. Consumers List & Consumption History
        cons_resp = client.get(f"/api/consumers?dataset_id={dataset_id}&limit=5")
        assert cons_resp.status_code == 200
        first_consumer_id = cons_resp.json()["items"][0]["id"]
        series_resp = client.get(f"/api/consumers/{first_consumer_id}/consumption")
        assert series_resp.status_code == 200
        assert len(series_resp.json()["daily"]) == 14

        # 6. Early Warnings check
        ew_resp = client.get("/api/early-warning")
        assert ew_resp.status_code == 200
        if ew_resp.json()["items"]:
            wid = ew_resp.json()["items"][0]["id"]
            ack = client.patch(f"/api/early-warning/{wid}", json={"status": "acknowledged"})
            assert ack.status_code == 200
            assert ack.json()["status"] == "acknowledged"

        # 7. Create & Update Investigation + Add Note
        inv_resp = client.post(
            "/api/investigations",
            json={
                "detection_result_id": top_result["id"],
                "assigned_to": str(user_id),
                "priority": "high",
                "findings": "Initial consumption spike flagged for field verification.",
            },
        )
        assert inv_resp.status_code == 201, inv_resp.text
        inv_id = inv_resp.json()["id"]

        note_resp = client.post(
            f"/api/investigations/{inv_id}/notes",
            json={"note": "Reviewed 14-day load curve against baseline peers."},
        )
        assert note_resp.status_code == 201
        assert note_resp.json()["note"].startswith("Reviewed 14-day")

        upd_resp = client.patch(
            f"/api/investigations/{inv_id}",
            json={"status": "in_progress"},
        )
        assert upd_resp.status_code == 200
        assert upd_resp.json()["status"] == "in_progress"

        # 8. Geographical Mapping + Clustering (genuine coordinates only)
        geo_batch = client.post(
            "/api/geographic/locations",
            json={
                "mappings": [
                    {
                        "consumer_id": cons_resp.json()["items"][0]["id"],
                        "latitude": 12.9716,
                        "longitude": 77.5946,
                        "region": "Central Zone",
                        "location_source": "manual_area_selection",
                    },
                    {
                        "consumer_id": cons_resp.json()["items"][1]["id"],
                        "latitude": 12.9750,
                        "longitude": 77.5980,
                        "region": "Central Zone",
                        "location_source": "manual_area_selection",
                    },
                    {
                        "consumer_id": cons_resp.json()["items"][2]["id"],
                        "latitude": 13.0200,
                        "longitude": 77.6400,
                        "region": "East Zone",
                        "location_source": "manual_area_selection",
                    },
                ]
            },
        )
        assert geo_batch.status_code == 201
        cl_resp = client.get("/api/geographic/clusters?method=kmeans&n_clusters=2")
        assert cl_resp.status_code == 200
        assert len(cl_resp.json()["clusters"]) == 2
        area_resp = client.get("/api/geographic/area-risk")
        assert area_resp.status_code == 200
        assert area_resp.json()["total_areas"] >= 2

        # 9. Generate & Download CSV and PDF Reports
        csv_rep = client.post(
            "/api/reports/generate",
            json={
                "report_name": "E2E Consumer Results CSV",
                "report_type": "consumer_results",
                "report_format": "csv",
                "detection_run_id": run_id,
            },
        )
        assert csv_rep.status_code == 201
        dl_csv = client.get(f"/api/reports/{csv_rep.json()['id']}/download")
        assert dl_csv.status_code == 200
        assert "Consumer ID,Algorithm" in dl_csv.text

        pdf_rep = client.post(
            "/api/reports/generate",
            json={
                "report_name": "E2E Detection PDF",
                "report_type": "detection_summary",
                "report_format": "pdf",
                "detection_run_id": run_id,
            },
        )
        assert pdf_rep.status_code == 201
        dl_pdf = client.get(f"/api/reports/{pdf_rep.json()['id']}/download")
        assert dl_pdf.status_code == 200
        assert dl_pdf.content.startswith(b"%PDF")

        # 10. RBAC guard: Viewer role blocked from detection/location/investigation write actions
        viewer_profile = _make_profile(user_id, email, "viewer")
        app.dependency_overrides[require_authenticated_profile] = lambda: viewer_profile
        assert (
            client.post(
                "/api/detection/run",
                json={"dataset_id": str(dataset_id), "algorithm": "isolation_forest"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                "/api/detection/predict",
                json={"dataset_id": str(dataset_id), "model_version_id": rf_model_version_id},
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/investigations/{inv_id}/notes",
                json={"note": "Unauthorized note attempt"},
            ).status_code
            == 403
        )
    finally:
        app.dependency_overrides.clear()
        _cleanup_test_entities(dataset_id, user_id, artifact_paths)
