from datetime import datetime
from typing import Any, Literal, Optional
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field

DetectionAlgorithm = Literal[
    "isolation_forest",
    "local_outlier_factor",
    "random_forest",
    "xgboost",
]
RiskLevel = Literal["low", "medium", "high", "critical"]
InvestigationStatus = Literal["pending", "in_progress", "verified", "dismissed", "closed"]
EarlyWarningStatus = Literal["open", "acknowledged", "escalated", "resolved", "dismissed"]
ReportType = Literal[
    "dataset_summary",
    "data_quality",
    "detection_summary",
    "consumer_results",
    "risk_distribution",
    "investigation_summary",
]
ReportFormat = Literal["csv", "pdf"]


class RunDetectionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dataset_id: UUID
    algorithm: DetectionAlgorithm = "isolation_forest"
    contamination: float = Field(default=0.08, ge=0.005, le=0.49)
    n_estimators: int = Field(default=150, ge=20, le=1000)
    n_neighbors: int = Field(default=20, ge=2, le=200)
    novelty: bool = True
    max_depth: Optional[int] = Field(default=None, ge=2, le=50)
    test_size: float = Field(default=0.2, ge=0.15, le=0.4)
    risk_threshold: float = Field(default=0.65, ge=0.1, le=0.95)
    random_state: int = Field(default=42, ge=0, le=100000)


class PredictDetectionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dataset_id: UUID
    model_version_id: UUID
    risk_threshold: Optional[float] = Field(default=None, ge=0.1, le=0.95)


class CreateLocationMappingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    consumer_id: UUID
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    region: Optional[str] = Field(default=None, max_length=120)
    district: Optional[str] = Field(default=None, max_length=120)
    state: Optional[str] = Field(default=None, max_length=120)
    location_source: Literal["manual_area_selection", "verified_csv_import", "utility_registry"] = (
        "manual_area_selection"
    )
    verification_status: Literal["unverified", "verified", "disputed"] = "unverified"


class BatchLocationMappingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mappings: list[CreateLocationMappingRequest] = Field(..., min_length=1, max_length=500)


class CreateInvestigationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    detection_result_id: UUID
    assigned_to: Optional[UUID] = None
    priority: RiskLevel = "high"
    findings: Optional[str] = Field(default=None, max_length=4000)


class UpdateInvestigationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Optional[InvestigationStatus] = None
    priority: Optional[RiskLevel] = None
    assigned_to: Optional[UUID] = None
    findings: Optional[str] = Field(default=None, max_length=4000)
    conclusion: Optional[str] = Field(default=None, max_length=4000)


class CreateInvestigationNoteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note: str = Field(..., min_length=2, max_length=4000)


class UpdateEarlyWarningRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: EarlyWarningStatus
    resolution_note: Optional[str] = Field(default=None, max_length=1000)


class GenerateReportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    report_name: Optional[str] = Field(default=None, max_length=200)
    report_type: ReportType
    report_format: ReportFormat = "csv"
    dataset_id: Optional[UUID] = None
    detection_run_id: Optional[UUID] = None


class AssigneeOptionResponse(BaseModel):
    id: UUID
    full_name: str
    role: str


class DetectionResultResponse(BaseModel):
    id: UUID
    detection_run_id: UUID
    consumer_id: UUID
    consumer_number: Optional[str] = None
    dataset_id: Optional[UUID] = None
    dataset_name: Optional[str] = None
    algorithm: Optional[str] = None
    average_consumption: Optional[float] = None
    total_consumption: Optional[float] = None
    anomaly_score: float
    risk_level: RiskLevel
    predicted_label: Literal["normal", "suspicious_requires_review"]
    explanation: dict[str, Any] = Field(default_factory=dict)
    investigation_status: InvestigationStatus
    created_at: datetime


class DetectionRunResponse(BaseModel):
    id: UUID
    dataset_id: UUID
    dataset_name: Optional[str] = None
    model_version_id: Optional[UUID] = None
    algorithm: str
    status: str
    total_consumers: int
    suspicious_consumers: int
    execution_time: Optional[float] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    created_by: Optional[UUID] = None
    created_at: datetime
    parameters: dict[str, Any] = Field(default_factory=dict)
    summary: dict[str, Any] = Field(default_factory=dict)
    error_details: Optional[str] = None
