from datetime import datetime
from typing import Any, Literal, Optional
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field

DatasetStatus = Literal["uploaded", "validating", "processing", "completed", "failed"]
MissingValueStrategy = Literal["keep", "mean", "median", "zero"]
DuplicateStrategy = Literal["preserve", "drop_duplicate_rows", "keep_first_consumer"]
NegativeValueStrategy = Literal["flag_only", "clip_to_zero", "set_missing"]
InvalidNumericStrategy = Literal["set_missing", "reject_row"]


class ColumnMappingConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    consumer_id_column: Optional[str] = Field(default=None, max_length=255)
    flag_column: Optional[str] = Field(default=None, max_length=255)


class PreprocessingConfigRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    missing_value_strategy: MissingValueStrategy = "keep"
    duplicate_strategy: DuplicateStrategy = "keep_first_consumer"
    negative_value_strategy: NegativeValueStrategy = "flag_only"
    invalid_numeric_strategy: InvalidNumericStrategy = "set_missing"
    column_mapping: Optional[ColumnMappingConfig] = None
    batch_size: Optional[int] = Field(default=None, ge=50, le=5000)


class DatasetValidationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    column_mapping: Optional[ColumnMappingConfig] = None


class DatasetProcessRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    preprocessing_config: Optional[PreprocessingConfigRequest] = None


class DatasetColumnSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    dataset_id: UUID
    column_name: str
    data_type: str
    is_required: bool
    missing_count: int
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class DatasetSummaryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    original_filename: str
    file_type: str
    file_size: int
    total_consumers: int
    total_records: int
    status: DatasetStatus
    uploaded_by: Optional[UUID] = None
    uploaded_at: datetime
    created_at: datetime
    updated_at: datetime
    validation_summary: dict[str, Any] = Field(default_factory=dict)
    quality_report: dict[str, Any] = Field(default_factory=dict)
    preprocessing_config: dict[str, Any] = Field(default_factory=dict)
    preprocessing_summary: dict[str, Any] = Field(default_factory=dict)
    processing_metadata: dict[str, Any] = Field(default_factory=dict)


class DatasetDetailResponse(DatasetSummaryResponse):
    columns: list[DatasetColumnSchema] = Field(default_factory=list)


class PaginatedDatasetsResponse(BaseModel):
    items: list[DatasetSummaryResponse]
    total: int
    limit: int
    offset: int


class DatasetValidationResponse(BaseModel):
    dataset_id: UUID
    status: DatasetStatus
    validation_summary: dict[str, Any]
    columns: list[DatasetColumnSchema] = Field(default_factory=list)


class DatasetStatisticsResponse(BaseModel):
    dataset_id: UUID
    status: DatasetStatus
    quality_report: dict[str, Any]
    preprocessing_config: dict[str, Any]
    preprocessing_summary: dict[str, Any]
    processing_metadata: dict[str, Any]
    columns: list[DatasetColumnSchema] = Field(default_factory=list)


class DatasetProcessResponse(BaseModel):
    dataset_id: UUID
    status: DatasetStatus
    processed_consumers: int
    rejected_records: int
    total_processing_time_sec: float
    preprocessing_config: dict[str, Any]
    preprocessing_summary: dict[str, Any]
    processing_metadata: dict[str, Any]
    message: str


class DatasetConsumerResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    dataset_id: UUID
    consumer_number: str
    theft_flag: Optional[int] = None
    total_consumption: Optional[float] = None
    average_consumption: Optional[float] = None
    minimum_consumption: Optional[float] = None
    maximum_consumption: Optional[float] = None
    missing_values_count: int
    created_at: datetime
    updated_at: datetime


class PaginatedDatasetConsumersResponse(BaseModel):
    dataset_id: UUID
    items: list[DatasetConsumerResponse]
    total: int
    limit: int
    offset: int


class DeleteDatasetResponse(BaseModel):
    dataset_id: UUID
    deleted: bool
    storage_deleted: bool
    message: str
