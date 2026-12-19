import { apiClient, normalizeApiError } from './api';

export type InvestigationStatusBackend =
  | 'pending'
  | 'in_progress'
  | 'verified'
  | 'dismissed'
  | 'closed';

export interface AssigneeOptionDTO {
  id: string;
  full_name: string;
  role: string;
}

export interface InvestigationListItemDTO {
  id: string;
  detection_result_id: string;
  consumer_id: string;
  consumer_number: string;
  assigned_to: string | null;
  assigned_to_name: string;
  status: InvestigationStatusBackend;
  priority: 'low' | 'medium' | 'high' | 'critical';
  findings: string | null;
  conclusion: string | null;
  anomaly_score: number;
  risk_level: 'low' | 'medium' | 'high' | 'critical';
  algorithm: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
}

export interface InvestigationNoteDTO {
  id: string;
  investigation_id: string;
  user_id: string;
  author_name: string;
  author_role: string;
  note: string;
  created_at: string;
}

export interface InvestigationDetailDTO extends InvestigationListItemDTO {
  average_consumption: number | null;
  total_consumption: number | null;
  minimum_consumption: number | null;
  maximum_consumption: number | null;
  predicted_label: string;
  explanation: Record<string, unknown>;
  dataset_name: string;
  notes: InvestigationNoteDTO[];
}

export const investigationService = {
  async listInvestigations(params?: {
    status?: string;
    priority?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ items: InvestigationListItemDTO[]; total: number }> {
    try {
      const { data } = await apiClient.get<{ items: InvestigationListItemDTO[]; total: number }>(
        '/investigations',
        { params },
      );
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async createInvestigation(payload: {
    detection_result_id: string;
    assigned_to?: string | null;
    priority?: 'low' | 'medium' | 'high' | 'critical';
    findings?: string | null;
  }): Promise<InvestigationDetailDTO> {
    try {
      const { data } = await apiClient.post<InvestigationDetailDTO>('/investigations', payload);
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async getInvestigation(id: string): Promise<InvestigationDetailDTO> {
    try {
      const { data } = await apiClient.get<InvestigationDetailDTO>(`/investigations/${id}`);
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async updateInvestigation(
    id: string,
    payload: {
      status?: InvestigationStatusBackend;
      priority?: 'low' | 'medium' | 'high' | 'critical';
      assigned_to?: string | null;
      findings?: string | null;
      conclusion?: string | null;
    },
  ): Promise<InvestigationDetailDTO> {
    try {
      const { data } = await apiClient.patch<InvestigationDetailDTO>(
        `/investigations/${id}`,
        payload,
      );
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async addNote(id: string, note: string): Promise<InvestigationNoteDTO> {
    try {
      const { data } = await apiClient.post<InvestigationNoteDTO>(
        `/investigations/${id}/notes`,
        { note },
      );
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async listAssignees(): Promise<AssigneeOptionDTO[]> {
    try {
      const { data } = await apiClient.get<AssigneeOptionDTO[]>('/profiles/assignees');
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },
};
