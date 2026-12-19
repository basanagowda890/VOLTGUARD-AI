import { apiClient, normalizeApiError } from './api';

export type BackendDatasetStatus = 'uploaded' | 'validating' | 'processing' | 'completed' | 'failed';
export type MissingValueStrategy = 'keep' | 'mean' | 'median' | 'zero';
export type DuplicateStrategy = 'preserve' | 'drop_duplicate_rows' | 'keep_first_consumer';
export type NegativeValueStrategy = 'flag_only' | 'clip_to_zero' | 'set_missing';
export type InvalidNumericStrategy = 'set_missing' | 'reject_row';

export interface ColumnMappingConfig {
  consumer_id_column?: string | null;
  flag_column?: string | null;
}

export interface PreprocessingPayload {
  missing_value_strategy: MissingValueStrategy;
  duplicate_strategy: DuplicateStrategy;
  negative_value_strategy: NegativeValueStrategy;
  invalid_numeric_strategy: InvalidNumericStrategy;
  column_mapping?: ColumnMappingConfig | null;
  batch_size?: number | null;
}

export interface DatasetColumnDTO {
  id: string;
  dataset_id: string;
  column_name: string;
  data_type: string;
  is_required: boolean;
  missing_count: number;
  metadata: {
    role?: string;
    unique_count?: number;
    invalid_numeric_count?: number;
    negative_count?: number;
    infinite_count?: number;
    invalid_labels_count?: number;
    quality_status?: 'Healthy' | 'Warning' | 'Issue';
  };
  created_at: string;
}

export interface DatasetValidationSummaryDTO {
  detected_format?: 'sgcc_standard' | 'sgcc_mapped' | 'non_sgcc_or_invalid';
  is_valid_sgcc?: boolean;
  identified_columns?: {
    consumer_id: string | null;
    flag: string | null;
    consumption_columns_count: number;
    sample_consumption_columns: string[];
  };
  duplicate_column_names?: string[];
  duplicate_consumer_ids_count?: number;
  duplicate_consumer_id_samples?: string[];
  malformed_rows_count?: number;
  malformed_row_samples?: number[];
  invalid_flag_count?: number;
  invalid_flag_samples?: string[];
  invalid_numeric_values_count?: number;
  infinite_values_count?: number;
  negative_consumption_values_count?: number;
  missing_values_count?: number;
  errors?: string[];
  warnings?: string[];
  validated_at?: string;
}

export interface DatasetQualityReportDTO {
  total_records?: number;
  total_consumers?: number;
  total_columns?: number;
  consumption_columns_count?: number;
  missing_values?: number;
  missing_percentage?: number;
  completeness_percentage?: number;
  duplicate_consumer_ids?: number;
  duplicate_rows?: number;
  invalid_numeric_values?: number;
  infinite_values?: number;
  invalid_labels?: number;
  negative_values?: number;
  normal_consumers_count?: number;
  theft_consumers_count?: number;
  missing_flag_count?: number;
  generated_at?: string;
}

export interface DatasetProcessingMetadataDTO {
  upload_completed_at?: string | null;
  validation_completed_at?: string | null;
  processing_started_at?: string | null;
  processing_completed_at?: string | null;
  total_processing_time_sec?: number | null;
  processed_consumers_count?: number;
  rejected_records_count?: number;
  rejected_record_samples?: Array<{
    row_index: number;
    consumer_number: string | null;
    reason: string;
  }>;
  error_details?: string | null;
}

export interface DatasetPreprocessingSummaryDTO {
  detected_format?: string;
  initial_rows?: number;
  processed_consumers_count?: number;
  rejected_records_count?: number;
  dropped_duplicate_rows?: number;
  dropped_duplicate_consumers?: number;
  invalid_numeric_cells_detected?: number;
  infinite_cells_detected?: number;
  negative_cells_detected?: number;
  missing_value_strategy_applied?: MissingValueStrategy;
  imputed_cells_count?: number;
  negative_value_strategy_applied?: NegativeValueStrategy;
  invalid_numeric_strategy_applied?: InvalidNumericStrategy;
  duplicate_strategy_applied?: DuplicateStrategy;
  consumption_columns_count?: number;
  applied_at?: string;
}

export interface DatasetSummaryDTO {
  id: string;
  name: string;
  original_filename: string;
  file_type: string;
  file_size: number;
  total_consumers: number;
  total_records: number;
  status: BackendDatasetStatus;
  uploaded_by: string | null;
  uploaded_at: string;
  created_at: string;
  updated_at: string;
  validation_summary: DatasetValidationSummaryDTO;
  quality_report: DatasetQualityReportDTO;
  preprocessing_config: Partial<PreprocessingPayload>;
  preprocessing_summary: DatasetPreprocessingSummaryDTO;
  processing_metadata: DatasetProcessingMetadataDTO;
}

export interface DatasetDetailDTO extends DatasetSummaryDTO {
  columns: DatasetColumnDTO[];
}

export interface PaginatedDatasetsDTO {
  items: DatasetSummaryDTO[];
  total: number;
  limit: number;
  offset: number;
}

export interface DatasetValidationResponseDTO {
  dataset_id: string;
  status: BackendDatasetStatus;
  validation_summary: DatasetValidationSummaryDTO;
  columns: DatasetColumnDTO[];
}

export interface DatasetStatisticsResponseDTO {
  dataset_id: string;
  status: BackendDatasetStatus;
  quality_report: DatasetQualityReportDTO;
  preprocessing_config: Partial<PreprocessingPayload>;
  preprocessing_summary: DatasetPreprocessingSummaryDTO;
  processing_metadata: DatasetProcessingMetadataDTO;
  columns: DatasetColumnDTO[];
}

export interface DatasetProcessResponseDTO {
  dataset_id: string;
  status: BackendDatasetStatus;
  processed_consumers: number;
  rejected_records: number;
  total_processing_time_sec: number;
  preprocessing_config: Partial<PreprocessingPayload>;
  preprocessing_summary: DatasetPreprocessingSummaryDTO;
  processing_metadata: DatasetProcessingMetadataDTO;
  message: string;
}

export interface DatasetConsumerDTO {
  id: string;
  dataset_id: string;
  consumer_number: string;
  theft_flag: number | null;
  total_consumption: number | null;
  average_consumption: number | null;
  minimum_consumption: number | null;
  maximum_consumption: number | null;
  missing_values_count: number;
  created_at: string;
  updated_at: string;
}

export interface PaginatedDatasetConsumersDTO {
  dataset_id: string;
  items: DatasetConsumerDTO[];
  total: number;
  limit: number;
  offset: number;
}

export interface DeleteDatasetResponseDTO {
  dataset_id: string;
  deleted: boolean;
  storage_deleted: boolean;
  message: string;
}

export const datasetService = {
  async listDatasets(params?: {
    limit?: number;
    offset?: number;
    status?: BackendDatasetStatus;
  }): Promise<PaginatedDatasetsDTO> {
    try {
      const { data } = await apiClient.get<PaginatedDatasetsDTO>('/datasets', {
        params: {
          limit: params?.limit ?? 50,
          offset: params?.offset ?? 0,
          ...(params?.status ? { status: params.status } : {}),
        },
      });
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async getDataset(datasetId: string): Promise<DatasetDetailDTO> {
    try {
      const { data } = await apiClient.get<DatasetDetailDTO>(`/datasets/${datasetId}`);
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async uploadDatasetForm(
    file: File,
    name?: string,
    onProgress?: (percent: number) => void,
  ): Promise<DatasetDetailDTO> {
    const formData = new FormData();
    formData.append('file', file);
    if (name && name.trim()) {
      formData.append('name', name.trim());
    }

    try {
      const { data } = await apiClient.post<DatasetDetailDTO>('/datasets/upload', formData, {
        timeout: 600000,
        onUploadProgress: (evt) => {
          if (!onProgress) return;
          if (evt.total && evt.total > 0) {
            onProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
          }
        },
      });
      onProgress?.(100);
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async getValidation(datasetId: string): Promise<DatasetValidationResponseDTO> {
    try {
      const { data } = await apiClient.get<DatasetValidationResponseDTO>(
        `/datasets/${datasetId}/validation`,
      );
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async getStatistics(datasetId: string): Promise<DatasetStatisticsResponseDTO> {
    try {
      const { data } = await apiClient.get<DatasetStatisticsResponseDTO>(
        `/datasets/${datasetId}/statistics`,
      );
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async validateDataset(
    datasetId: string,
    columnMapping?: ColumnMappingConfig | null,
  ): Promise<DatasetValidationResponseDTO> {
    try {
      const { data } = await apiClient.post<DatasetValidationResponseDTO>(
        `/datasets/${datasetId}/validate`,
        columnMapping ? { column_mapping: columnMapping } : {},
        { timeout: 600000 },
      );
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async configurePreprocessing(
    datasetId: string,
    payload: PreprocessingPayload,
  ): Promise<DatasetDetailDTO> {
    try {
      const { data } = await apiClient.post<DatasetDetailDTO>(
        `/datasets/${datasetId}/preprocess`,
        payload,
        { timeout: 60000 },
      );
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async processDataset(
    datasetId: string,
    preprocessingConfig?: PreprocessingPayload | null,
  ): Promise<DatasetProcessResponseDTO> {
    try {
      const { data } = await apiClient.post<DatasetProcessResponseDTO>(
        `/datasets/${datasetId}/process`,
        preprocessingConfig ? { preprocessing_config: preprocessingConfig } : {},
        { timeout: 600000 },
      );
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async listConsumers(
    datasetId: string,
    params?: {
      limit?: number;
      offset?: number;
      search?: string;
      theftFlag?: 0 | 1 | null;
    },
  ): Promise<PaginatedDatasetConsumersDTO> {
    try {
      const { data } = await apiClient.get<PaginatedDatasetConsumersDTO>(
        `/datasets/${datasetId}/consumers`,
        {
          params: {
            limit: params?.limit ?? 25,
            offset: params?.offset ?? 0,
            ...(params?.search ? { search: params.search } : {}),
            ...(params?.theftFlag === 0 || params?.theftFlag === 1
              ? { theft_flag: params.theftFlag }
              : {}),
          },
        },
      );
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async deleteDataset(datasetId: string): Promise<DeleteDatasetResponseDTO> {
    try {
      const { data } = await apiClient.delete<DeleteDatasetResponseDTO>(`/datasets/${datasetId}`);
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async downloadDataset(datasetId: string, filename: string): Promise<void> {
    try {
      const response = await apiClient.get<Blob>(`/datasets/${datasetId}/download`, {
        responseType: 'blob',
        timeout: 600000,
      });
      const blobUrl = window.URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.setAttribute('download', filename.endsWith('.csv') ? filename : `${filename}.csv`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },
};
