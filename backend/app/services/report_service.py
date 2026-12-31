import csv
import io
from datetime import datetime, timezone
from typing import Any, Optional
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.core.config import Settings
from app.integrations.storage import (
    StorageOperationError,
    download_bucket_bytes,
    upload_bucket_bytes,
)
from app.repositories.analytics_repository import AnalyticsRepository
from app.repositories.dataset_repository import DatasetRepository
from app.repositories.workflow_repository import WorkflowRepository
from app.schemas.domain import GenerateReportRequest
from app.schemas.profile import ProfileResponse

REPORTS_BUCKET = "reports"


class ReportService:
    """Generates genuine CSV & ReportLab PDF reports backed by private Supabase Storage."""

    def __init__(
        self,
        dataset_repo: DatasetRepository | None = None,
        analytics_repo: AnalyticsRepository | None = None,
        workflow_repo: WorkflowRepository | None = None,
    ) -> None:
        self._dataset_repo = dataset_repo or DatasetRepository()
        self._analytics_repo = analytics_repo or AnalyticsRepository()
        self._workflow_repo = workflow_repo or WorkflowRepository()

    def _collect_report_content(
        self,
        payload: GenerateReportRequest,
        settings: Settings,
    ) -> tuple[str, list[str], list[list[str]], dict[str, Any]]:
        rtype = payload.report_type

        if rtype in {"dataset_summary", "data_quality"}:
            if payload.dataset_id:
                ds = self._dataset_repo.get_dataset_by_id(payload.dataset_id, settings=settings)
                if ds is None:
                    raise HTTPException(status_code=404, detail="Selected dataset not found.")
                datasets = [ds.model_dump()]
            else:
                items, _total = self._dataset_repo.list_datasets(limit=50, offset=0, settings=settings)
                datasets = [d.model_dump() for d in items]

            if not datasets:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="No uploaded datasets found to generate this report.",
                )

            if rtype == "dataset_summary":
                title = "VoltGuard AI - Dataset Summary Report"
                headers = ["Dataset Name", "Original File", "Status", "Consumers", "Records", "File Size (Bytes)"]
                rows = [
                    [
                        str(d.get("name", "")),
                        str(d.get("original_filename", "")),
                        str(d.get("status", "")),
                        str(d.get("total_consumers", 0)),
                        str(d.get("total_records", 0)),
                        str(d.get("file_size", 0)),
                    ]
                    for d in datasets
                ]
            else:
                title = "VoltGuard AI - Data Quality Report"
                headers = [
                    "Dataset Name",
                    "Status",
                    "Total Rows",
                    "Columns",
                    "Completeness (%)",
                    "Missing Cells",
                    "Duplicate IDs",
                ]
                rows = []
                for d in datasets:
                    qr = d.get("quality_report") or {}
                    rows.append(
                        [
                            str(d.get("name", "")),
                            str(d.get("status", "")),
                            str(qr.get("total_rows", d.get("total_records", 0))),
                            str(qr.get("total_columns", 0)),
                            str(qr.get("data_completeness_pct", "N/A")),
                            str(qr.get("missing_values", 0)),
                            str(qr.get("duplicate_consumer_ids", 0)),
                        ]
                    )
            summary = {"dataset_count": len(datasets), "report_type": rtype}
            return title, headers, rows, summary

        if rtype in {"detection_summary", "consumer_results", "risk_distribution"}:
            if payload.detection_run_id:
                run = self._workflow_repo.get_detection_run(payload.detection_run_id, settings=settings)
                if run is None:
                    raise HTTPException(status_code=404, detail="Selected detection run not found.")
                runs = [run]
            else:
                runs, _t = self._workflow_repo.list_detection_runs(
                    limit=25,
                    offset=0,
                    dataset_id=payload.dataset_id,
                    settings=settings,
                )

            if not runs:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="No AI detection runs found. Execute detection before generating this report.",
                )

            completed_runs = [r for r in runs if r.get("status") == "completed"]
            if not completed_runs:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="No completed AI detection runs found. Execute detection before generating this report.",
                )

            if rtype == "detection_summary":
                title = "VoltGuard AI - Detection Runs Summary Report"
                headers = ["Run ID", "Dataset", "Algorithm", "Status", "Total Consumers", "Suspicious Flagged", "Duration (s)"]
                rows = [
                    [
                        str(r.get("id", ""))[:8],
                        str(r.get("dataset_name", "")),
                        str(r.get("algorithm", "")),
                        str(r.get("status", "")),
                        str(r.get("total_consumers", 0)),
                        str(r.get("suspicious_consumers", 0)),
                        str(r.get("execution_time") or 0),
                    ]
                    for r in runs
                ]
                summary = {"run_count": len(runs), "report_type": rtype}
                return title, headers, rows, summary

            target_run_id = payload.detection_run_id or UUID(str(completed_runs[0]["id"]))
            results, total_res = self._workflow_repo.list_detection_results(
                limit=5000,
                offset=0,
                run_id=target_run_id,
                dataset_id=payload.dataset_id,
                settings=settings,
            )
            if not results:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="No consumer detection results recorded for the selected detection run.",
                )

            if rtype == "consumer_results":
                title = "VoltGuard AI - Consumer Detection Results Report"
                headers = [
                    "Consumer ID",
                    "Algorithm",
                    "Anomaly Score",
                    "Risk Level",
                    "Predicted Label",
                    "Avg kWh",
                    "Investigation Status",
                ]
                rows = [
                    [
                        str(item.get("consumer_number", "")),
                        str(item.get("algorithm", "")),
                        f"{float(item.get('anomaly_score') or 0.0):.4f}",
                        str(item.get("risk_level", "")),
                        str(item.get("predicted_label", "")),
                        f"{float(item.get('average_consumption') or 0.0):.2f}",
                        str(item.get("investigation_status", "pending")),
                    ]
                    for item in results
                ]
                summary = {"result_count": len(results), "total_matching": total_res, "report_type": rtype}
                return title, headers, rows, summary

            # risk_distribution
            title = "VoltGuard AI - Risk Distribution Report"
            counts = {"low": 0, "medium": 0, "high": 0, "critical": 0}
            for item in results:
                tier = str(item.get("risk_level", "low"))
                if tier in counts:
                    counts[tier] += 1
            total_n = max(1, len(results))
            headers = ["Risk Tier", "Consumer Count", "Share (%)"]
            rows = [
                [tier.upper(), str(cnt), f"{(cnt / total_n) * 100.0:.2f}%"]
                for tier, cnt in counts.items()
            ]
            summary = {"total_consumers": len(results), "risk_counts": counts, "report_type": rtype}
            return title, headers, rows, summary

        # investigation_summary
        investigations, inv_total = self._workflow_repo.list_investigations(limit=500, offset=0, settings=settings)
        title = "VoltGuard AI - Investigation Audit Summary"
        headers = ["Case ID", "Consumer ID", "Assignee", "Status", "Priority", "Risk Level", "Algorithm", "Updated At"]
        rows = [
            [
                str(inv.get("id", ""))[:8],
                str(inv.get("consumer_number", "")),
                str(inv.get("assigned_to_name", "Unassigned")),
                str(inv.get("status", "")),
                str(inv.get("priority", "")),
                str(inv.get("risk_level", "")),
                str(inv.get("algorithm", "")),
                str(inv.get("updated_at", ""))[:19],
            ]
            for inv in investigations
        ]
        summary = {"investigation_count": inv_total, "report_type": rtype}
        return title, headers, rows, summary

    @staticmethod
    def _render_csv_bytes(headers: list[str], rows: list[list[str]]) -> bytes:
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(headers)
        writer.writerows(rows)
        return buf.getvalue().encode("utf-8")

    @staticmethod
    def _render_pdf_bytes(title: str, headers: list[str], rows: list[list[str]], summary: dict[str, Any]) -> bytes:
        buf = io.BytesIO()
        doc = SimpleDocTemplate(buf, pagesize=letter, topMargin=36, bottomMargin=36, leftMargin=28, rightMargin=28)
        styles = getSampleStyleSheet()
        elements = [
            Paragraph(title, styles["Title"]),
            Spacer(1, 6),
            Paragraph(
                f"Generated at {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')} | "
                f"Records included: {len(rows)}",
                styles["Normal"],
            ),
            Spacer(1, 6),
            Paragraph(
                "Advisory: ML anomaly flags indicate unusual historical consumption patterns requiring human verification, "
                "not definitive proof of electricity theft.",
                styles["Italic"],
            ),
            Spacer(1, 14),
        ]

        max_rows = 200
        table_data = [headers] + rows[:max_rows]
        if len(table_data) == 1:
            table_data.append(["No records available for the selected report filter."] + [""] * (len(headers) - 1))

        tbl = Table(table_data, repeatRows=1)
        tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#111D30")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.whitesmoke),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("FONTSIZE", (0, 0), (-1, -1), 8),
                    ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#94A3B8")),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F1F5F9")]),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ]
            )
        )
        elements.append(tbl)
        if len(rows) > max_rows:
            elements.append(Spacer(1, 8))
            elements.append(
                Paragraph(
                    f"Showing top {max_rows} of {len(rows)} rows in PDF format. Download CSV format for complete tabular export.",
                    styles["Normal"],
                )
            )
        doc.build(elements)
        return buf.getvalue()

    def generate_report(
        self,
        *,
        payload: GenerateReportRequest,
        acting_user: ProfileResponse,
        settings: Settings,
    ) -> dict[str, Any]:
        title, headers, rows, summary = self._collect_report_content(payload, settings)
        report_id = uuid4()
        ext = "pdf" if payload.report_format == "pdf" else "csv"
        media_type = "application/pdf" if ext == "pdf" else "text/csv"
        report_name = (payload.report_name or f"{payload.report_type.replace('_', ' ').title()}").strip()

        raw_bytes = (
            self._render_pdf_bytes(title, headers, rows, summary)
            if ext == "pdf"
            else self._render_csv_bytes(headers, rows)
        )
        storage_path = f"{acting_user.id}/{report_id}.{ext}"

        try:
            upload_bucket_bytes(
                bucket_name=REPORTS_BUCKET,
                storage_path=storage_path,
                content=raw_bytes,
                content_type=media_type,
                settings=settings,
            )
        except StorageOperationError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=str(exc),
            ) from exc

        created = self._workflow_repo.create_generated_report(
            report_id=report_id,
            report_name=report_name,
            report_type=payload.report_type,
            report_format=payload.report_format,
            storage_path=storage_path,
            dataset_id=payload.dataset_id,
            detection_run_id=payload.detection_run_id,
            generated_by=acting_user.id,
            summary={**summary, "row_count": len(rows), "byte_size": len(raw_bytes)},
            settings=settings,
        )
        return {
            **created,
            "generated_by_name": acting_user.full_name,
        }

    def list_reports(
        self,
        *,
        limit: int = 50,
        offset: int = 0,
        settings: Settings,
    ) -> list[dict[str, Any]]:
        return self._workflow_repo.list_generated_reports(limit=limit, offset=offset, settings=settings)

    def download_report(
        self,
        *,
        report_id: UUID,
        settings: Settings,
    ) -> tuple[bytes, str, str]:
        rec = self._workflow_repo.get_generated_report(report_id, settings=settings)
        if rec is None:
            raise HTTPException(status_code=404, detail="Generated report not found.")
        ext = "pdf" if rec.get("report_format") == "pdf" else "csv"
        media_type = "application/pdf" if ext == "pdf" else "text/csv"
        safe_slug = "".join(c if c.isalnum() or c in "-_" else "_" for c in str(rec["report_name"]))[:80] or "report"
        filename = f"{safe_slug}.{ext}"
        try:
            payload = download_bucket_bytes(
                bucket_name=REPORTS_BUCKET,
                storage_path=str(rec["storage_path"]),
                settings=settings,
            )
            return payload, filename, media_type
        except StorageOperationError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc
