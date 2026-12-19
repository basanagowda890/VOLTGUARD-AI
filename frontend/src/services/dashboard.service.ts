import { apiClient, normalizeApiError } from './api';

export interface DashboardSummaryDTO {
  total_datasets: number;
  completed_datasets: number;
  total_consumers: number;
  total_detection_runs: number;
  active_early_warnings: number;
  open_investigations: number;
  normal_records: number;
  suspicious_records: number;
  low_risk: number;
  medium_risk: number;
  high_risk: number;
  critical_risk: number;
  total_analysed_consumers: number;
}

export interface DashboardDatasetItemDTO {
  id: string;
  name: string;
  original_filename: string;
  status: string;
  total_consumers: number;
  total_records: number;
  file_size: number;
  uploaded_at: string;
}

export interface DashboardDetectionRunItemDTO {
  id: string;
  dataset_id: string;
  dataset_name: string;
  algorithm: string;
  status: string;
  total_consumers: number;
  suspicious_consumers: number;
  execution_time: number | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface DashboardConsumptionTrendItemDTO {
  dataset_id: string;
  dataset_name: string;
  consumer_count: number;
  avg_kwh: number;
  max_kwh: number;
  min_kwh: number;
}

export interface DashboardActivityItemDTO {
  id: string;
  category: string;
  title: string;
  target: string;
  status: string;
  timestamp: string;
}

export interface DashboardOverviewDTO {
  summary: DashboardSummaryDTO;
  recent_datasets: DashboardDatasetItemDTO[];
  recent_detection_runs: DashboardDetectionRunItemDTO[];
  consumption_by_dataset: DashboardConsumptionTrendItemDTO[];
  recent_activity: DashboardActivityItemDTO[];
}

export const dashboardService = {
  async getOverview(): Promise<DashboardOverviewDTO> {
    try {
      const { data } = await apiClient.get<DashboardOverviewDTO>('/dashboard/overview');
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },
};
