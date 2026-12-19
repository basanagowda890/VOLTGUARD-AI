import { apiClient, normalizeApiError } from './api';

export type ReportTypeBackend =
  | 'dataset_summary'
  | 'data_quality'
  | 'detection_summary'
  | 'consumer_results'
  | 'risk_distribution'
  | 'investigation_summary';

export type ReportFormatBackend = 'csv' | 'pdf';

export interface GeneratedReportDTO {
  id: string;
  report_name: string;
  report_type: ReportTypeBackend;
  report_format: ReportFormatBackend;
  dataset_id: string | null;
  dataset_name?: string | null;
  detection_run_id: string | null;
  detection_algorithm?: string | null;
  generated_by: string;
  generated_by_name?: string;
  summary: {
    row_count?: number;
    byte_size?: number;
    [key: string]: unknown;
  };
  created_at: string;
}

export const reportService = {
  async listReports(params?: { limit?: number; offset?: number }): Promise<{
    items: GeneratedReportDTO[];
    total: number;
  }> {
    try {
      const { data } = await apiClient.get<{ items: GeneratedReportDTO[]; total: number }>(
        '/reports',
        { params },
      );
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async generateReport(payload: {
    report_name?: string;
    report_type: ReportTypeBackend;
    report_format: ReportFormatBackend;
    dataset_id?: string | null;
    detection_run_id?: string | null;
  }): Promise<GeneratedReportDTO> {
    try {
      const { data } = await apiClient.post<GeneratedReportDTO>('/reports/generate', payload, {
        timeout: 60000,
      });
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async downloadReport(reportId: string, suggestedFilename: string): Promise<void> {
    try {
      const response = await apiClient.get<Blob>(`/reports/${reportId}/download`, {
        responseType: 'blob',
        timeout: 60000,
      });
      const blobUrl = window.URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.setAttribute('download', suggestedFilename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },
};
