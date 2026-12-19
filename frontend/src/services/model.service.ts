import { apiClient, normalizeApiError } from './api';

export interface ModelVersionDTO {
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

export interface ModelEvaluationDTO {
  id: string;
  model_version_id: string;
  model_name: string;
  algorithm: string;
  version: string;
  is_supervised: boolean;
  training_dataset_name: string | null;
  accuracy: number | null;
  precision: number | null;
  recall: number | null;
  f1_score: number | null;
  roc_auc: number | null;
  confusion_matrix: {
    tn?: number;
    fp?: number;
    fn?: number;
    tp?: number;
  };
  evaluation_details: Record<string, unknown>;
  evaluated_at: string;
}

export const modelService = {
  async getPerformance(): Promise<{
    models: ModelVersionDTO[];
    evaluations: ModelEvaluationDTO[];
  }> {
    try {
      const { data } = await apiClient.get<{
        models: ModelVersionDTO[];
        evaluations: ModelEvaluationDTO[];
      }>('/models/performance');
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },
};
