import { apiClient, normalizeApiError } from './api';

export type EarlyWarningStatusBackend =
  | 'open'
  | 'acknowledged'
  | 'escalated'
  | 'resolved'
  | 'dismissed';

export interface EarlyWarningItemDTO {
  id: string;
  consumer_id: string;
  consumer_number: string;
  detection_run_id: string;
  algorithm: string;
  dataset_name: string;
  warning_type: string;
  severity: 'normal' | 'low' | 'medium' | 'high' | 'critical';
  description: string;
  status: EarlyWarningStatusBackend | 'normal' | 'monitoring';
  created_at: string;
  resolved_at: string | null;
}

export interface EarlyWarningSummaryDTO {
  active_total: number;
  open_count: number;
  acknowledged_count: number;
  escalated_count: number;
  resolved_total: number;
  high_priority_count: number;
  critical_count: number;
}

export const alertService = {
  async listActiveWarnings(params?: {
    severity?: string;
    status?: string;
    limit?: number;
    offset?: number;
  }): Promise<{
    items: EarlyWarningItemDTO[];
    total: number;
    summary: EarlyWarningSummaryDTO;
  }> {
    try {
      const { data } = await apiClient.get<{
        items: EarlyWarningItemDTO[];
        total: number;
        summary: EarlyWarningSummaryDTO;
      }>('/early-warning', { params });
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async listWarningHistory(params?: {
    severity?: string;
    limit?: number;
    offset?: number;
  }): Promise<{
    items: EarlyWarningItemDTO[];
    total: number;
  }> {
    try {
      const { data } = await apiClient.get<{
        items: EarlyWarningItemDTO[];
        total: number;
      }>('/early-warning/history', { params });
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async updateWarningStatus(
    warningId: string,
    status: EarlyWarningStatusBackend,
    resolutionNote?: string,
  ): Promise<EarlyWarningItemDTO> {
    try {
      const { data } = await apiClient.patch<EarlyWarningItemDTO>(`/early-warning/${warningId}`, {
        status,
        ...(resolutionNote ? { resolution_note: resolutionNote } : {}),
      });
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },
};
