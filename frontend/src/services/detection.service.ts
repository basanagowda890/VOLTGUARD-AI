import { apiClient, normalizeApiError } from './api';

export type DetectionAlgorithmId =
  | 'isolation_forest'
  | 'local_outlier_factor'
  | 'random_forest'
  | 'xgboost';

export interface RunDetectionRequestPayload {
  dataset_id: string;
  algorithm: DetectionAlgorithmId;
  contamination?: number;
  n_estimators?: number;
  n_neighbors?: number;
  novelty?: boolean;
  max_depth?: number | null;
  test_size?: number;
  risk_threshold?: number;
  random_state?: number;
}

export interface DetectionExplanationFactorDTO {
  feature: string;
  label: string;
  observed_value: number;
  cohort_mean: number;
  z_score: number;
  importance: number;
  direction: string;
  explanation: string;
}

export interface DetectionExplanationDTO {
  summary?: string;
  reasons?: string[];
  top_features?: DetectionExplanationFactorDTO[];
}

export interface DetectionResultItemDTO {
  id: string;
  detection_run_id: string;
  consumer_id: string;
  consumer_number: string;
  dataset_id: string;
  dataset_name: string;
  algorithm: string;
  model_version: string | null;
  average_consumption: number | null;
  total_consumption: number | null;
  anomaly_score: number;
  risk_level: 'low' | 'medium' | 'high' | 'critical';
  predicted_label: 'normal' | 'suspicious_requires_review';
  explanation: DetectionExplanationDTO;
  investigation_status: string;
  created_at: string;
}

export interface DetectionRunItemDTO {
  id: string;
  dataset_id: string;
  dataset_name?: string;
  model_version_id?: string | null;
  model_version?: string | null;
  model_name?: string | null;
  algorithm: string;
  status: string;
  total_consumers: number;
  suspicious_consumers: number;
  execution_time: number | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  warnings_generated?: number;
  summary?: Record<string, unknown>;
  metrics?: Record<string, unknown> | null;
  evaluation_details?: Record<string, unknown> | null;
}

export interface AlgorithmDescriptorDTO {
  id: DetectionAlgorithmId;
  name: string;
  category: string;
  requires_labels: boolean;
  description: string;
}

export interface PredictDetectionRequestPayload {
  dataset_id: string;
  model_version_id: string;
  risk_threshold?: number;
}

export interface TrainedModelVersionDTO {
  id: string;
  model_name: string;
  algorithm: string;
  version: string;
  model_file_path: string | null;
  training_dataset_id: string | null;
  training_dataset_name: string | null;
  is_active: boolean;
  is_supervised: boolean;
  hyperparameters: Record<string, unknown>;
  feature_columns: string[];
  created_at: string;
}

export interface DetectionModelsCatalogDTO {
  supported_algorithms: AlgorithmDescriptorDTO[];
  model_versions: TrainedModelVersionDTO[];
  artifact_files: string[];
}

export const detectionService = {
  async runDetection(payload: RunDetectionRequestPayload): Promise<DetectionRunItemDTO> {
    try {
      const { data } = await apiClient.post<DetectionRunItemDTO>('/detection/run', payload, {
        timeout: 600000,
      });
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async predictWithSavedModel(payload: PredictDetectionRequestPayload): Promise<DetectionRunItemDTO> {
    try {
      const { data } = await apiClient.post<DetectionRunItemDTO>('/detection/predict', payload, {
        timeout: 600000,
      });
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async listRuns(params?: { limit?: number; offset?: number; dataset_id?: string }): Promise<{
    items: DetectionRunItemDTO[];
    total: number;
  }> {
    try {
      const { data } = await apiClient.get<{ items: DetectionRunItemDTO[]; total: number }>(
        '/detection/runs',
        { params },
      );
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async listResults(params?: {
    limit?: number;
    offset?: number;
    run_id?: string;
    dataset_id?: string;
    consumer_id?: string;
    risk_level?: string;
    predicted_label?: string;
    search?: string;
  }): Promise<{
    items: DetectionResultItemDTO[];
    total: number;
    limit: number;
    offset: number;
  }> {
    try {
      const { data } = await apiClient.get<{
        items: DetectionResultItemDTO[];
        total: number;
        limit: number;
        offset: number;
      }>('/detection/results', { params });
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async getResult(resultId: string): Promise<DetectionResultItemDTO> {
    try {
      const { data } = await apiClient.get<DetectionResultItemDTO>(`/detection/results/${resultId}`);
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async listModels(): Promise<DetectionModelsCatalogDTO> {
    try {
      const { data } = await apiClient.get<DetectionModelsCatalogDTO>('/detection/models');
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },
};
