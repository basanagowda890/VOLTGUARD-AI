import { apiClient, normalizeApiError } from './api';

export interface ConsumerListItemDTO {
  id: string;
  dataset_id: string;
  dataset_name: string;
  consumer_number: string;
  theft_flag: number | null;
  total_consumption: number | null;
  average_consumption: number | null;
  minimum_consumption: number | null;
  maximum_consumption: number | null;
  missing_values_count: number;
  created_at: string;
  updated_at: string;
  result_id: string | null;
  detection_run_id: string | null;
  anomaly_score: number | null;
  risk_level: 'low' | 'medium' | 'high' | 'critical' | null;
  predicted_label: 'normal' | 'suspicious_requires_review' | null;
  investigation_status: string | null;
  last_analysed: string | null;
  last_algorithm: string | null;
}

export interface PaginatedConsumersDTO {
  items: ConsumerListItemDTO[];
  total: number;
  limit: number;
  offset: number;
}

export interface ConsumerDetectionHistoryItemDTO {
  id: string;
  detection_run_id: string;
  algorithm: string;
  anomaly_score: number;
  risk_level: 'low' | 'medium' | 'high' | 'critical';
  predicted_label: 'normal' | 'suspicious_requires_review';
  explanation: Record<string, unknown>;
  investigation_status: string;
  created_at: string;
}

export interface ConsumerDetailDTO {
  id: string;
  dataset_id: string;
  dataset_name: string;
  consumer_number: string;
  theft_flag: number | null;
  total_consumption: number | null;
  average_consumption: number | null;
  minimum_consumption: number | null;
  maximum_consumption: number | null;
  missing_values_count: number;
  created_at: string;
  updated_at: string;
  detection_history: ConsumerDetectionHistoryItemDTO[];
  location: {
    id: string;
    latitude: number;
    longitude: number;
    region: string | null;
    district: string | null;
    state: string | null;
    location_source: string;
    verification_status: string;
    created_at: string;
  } | null;
}

export interface ConsumerConsumptionSeriesDTO {
  consumer_id: string;
  consumer_number: string;
  dataset_id: string;
  dataset_name: string;
  aggregate_stats: {
    average_consumption: number | null;
    total_consumption: number | null;
    minimum_consumption: number | null;
    maximum_consumption: number | null;
    missing_values_count: number;
  };
  source_note: string;
  daily: { period: string; kwh: number | null; baseline_kwh?: number }[];
  weekly: { period: string; avg_kwh: number; total_kwh: number }[];
  monthly: { period: string; avg_kwh: number; total_kwh: number }[];
  total_points: number;
  observed_points: number;
  baseline_avg_kwh: number;
}

export const consumerService = {
  async listConsumers(params?: {
    limit?: number;
    offset?: number;
    search?: string;
    dataset_id?: string;
    risk_level?: string;
    predicted_label?: string;
    sort_by?: string;
    sort_dir?: 'asc' | 'desc';
  }): Promise<PaginatedConsumersDTO> {
    try {
      const { data } = await apiClient.get<PaginatedConsumersDTO>('/consumers', {
        params: {
          limit: params?.limit ?? 25,
          offset: params?.offset ?? 0,
          ...(params?.search ? { search: params.search } : {}),
          ...(params?.dataset_id ? { dataset_id: params.dataset_id } : {}),
          ...(params?.risk_level ? { risk_level: params.risk_level } : {}),
          ...(params?.predicted_label ? { predicted_label: params.predicted_label } : {}),
          ...(params?.sort_by ? { sort_by: params.sort_by } : {}),
          ...(params?.sort_dir ? { sort_dir: params.sort_dir } : {}),
        },
      });
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async getConsumerById(consumerId: string): Promise<ConsumerDetailDTO> {
    try {
      const { data } = await apiClient.get<ConsumerDetailDTO>(`/consumers/${consumerId}`);
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async getConsumerConsumption(consumerId: string): Promise<ConsumerConsumptionSeriesDTO> {
    try {
      const { data } = await apiClient.get<ConsumerConsumptionSeriesDTO>(
        `/consumers/${consumerId}/consumption`,
        { timeout: 300000 },
      );
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },
};
