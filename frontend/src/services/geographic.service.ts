import { apiClient, normalizeApiError } from './api';

export interface GeographicConsumerDTO {
  location_id: string;
  consumer_id: string;
  consumer_number: string;
  dataset_id: string;
  average_consumption: number | null;
  theft_flag: number | null;
  latitude: number;
  longitude: number;
  region: string | null;
  district: string | null;
  state: string | null;
  location_source: 'manual_area_selection' | 'verified_csv_import' | 'utility_registry';
  verification_status: 'unverified' | 'verified' | 'disputed';
  created_at: string;
  anomaly_score: number | null;
  risk_level: 'low' | 'medium' | 'high' | 'critical' | null;
  predicted_label: 'normal' | 'suspicious_requires_review' | null;
  investigation_status: string | null;
}

export interface GeographicClusterDTO {
  cluster_id: string;
  method: string;
  area: string;
  center_lat: number;
  center_lng: number;
  cluster_size: number;
  suspicious_count: number;
  avg_risk_score: number;
}

export interface AreaRiskSummaryDTO {
  area: string;
  total_consumers: number;
  normal_consumers: number;
  suspicious_consumers: number;
  high_risk_consumers: number;
  avg_risk_score: number;
}

export interface LocationMappingInputDTO {
  consumer_id: string;
  latitude: number;
  longitude: number;
  region?: string | null;
  district?: string | null;
  state?: string | null;
  location_source?: 'manual_area_selection' | 'verified_csv_import' | 'utility_registry';
  verification_status?: 'unverified' | 'verified' | 'disputed';
}

export interface NominatimSearchResult {
  placeId: number;
  displayName: string;
  shortName: string;
  latitude: number;
  longitude: number;
  type: string;
}

let lastNominatimCallMs = 0;

export const geographicService = {
  async getConsumers(params?: {
    risk_level?: string;
    region?: string;
  }): Promise<{
    items: GeographicConsumerDTO[];
    total: number;
    has_genuine_coordinates: boolean;
  }> {
    try {
      const { data } = await apiClient.get<{
        items: GeographicConsumerDTO[];
        total: number;
        has_genuine_coordinates: boolean;
      }>('/geographic/consumers', { params });
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async getClusters(params?: {
    method?: 'kmeans' | 'dbscan';
    n_clusters?: number;
    eps_km?: number;
  }): Promise<{
    method: string;
    mapped_points: number;
    clusters: GeographicClusterDTO[];
    note: string;
  }> {
    try {
      const { data } = await apiClient.get<{
        method: string;
        mapped_points: number;
        clusters: GeographicClusterDTO[];
        note: string;
      }>('/geographic/clusters', { params });
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async getAreaRisk(): Promise<{
    items: AreaRiskSummaryDTO[];
    total_areas: number;
  }> {
    try {
      const { data } = await apiClient.get<{
        items: AreaRiskSummaryDTO[];
        total_areas: number;
      }>('/geographic/area-risk');
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async saveLocations(mappings: LocationMappingInputDTO[]): Promise<{
    saved_count: number;
  }> {
    try {
      const { data } = await apiClient.post<{ saved_count: number }>('/geographic/locations', {
        mappings,
      });
      return data;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async deleteLocation(locationId: string): Promise<void> {
    try {
      await apiClient.delete(`/geographic/locations/${locationId}`);
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  /**
   * Geocodes city, district, area, or neighbourhood using OpenStreetMap Nominatim
   * with a client-side 1.1s usage-policy rate guard.
   */
  async searchLocationsNominatim(query: string): Promise<{
    results: NominatimSearchResult[];
    error: string | null;
  }> {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      return { results: [], error: 'Enter at least 2 characters to search.' };
    }

    const now = Date.now();
    const waitMs = Math.max(0, 1100 - (now - lastNominatimCallMs));
    if (waitMs > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, waitMs));
    }
    lastNominatimCallMs = Date.now();

    try {
      const params = new URLSearchParams({
        format: 'json',
        q: trimmed,
        limit: '5',
        addressdetails: '1',
      });
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?${params.toString()}`,
        {
          headers: {
            Accept: 'application/json',
          },
        },
      );
      if (!response.ok) {
        return {
          results: [],
          error: `Nominatim geocoding returned status ${response.status}. You can still click directly on the map.`,
        };
      }
      const raw = (await response.json()) as {
        place_id: number;
        display_name: string;
        lat: string;
        lon: string;
        type: string;
        name?: string;
      }[];

      const results: NominatimSearchResult[] = raw.map((item) => ({
        placeId: item.place_id,
        displayName: item.display_name,
        shortName: item.name || item.display_name.split(',')[0].trim(),
        latitude: Number(Number(item.lat).toFixed(6)),
        longitude: Number(Number(item.lon).toFixed(6)),
        type: item.type,
      }));
      return { results, error: null };
    } catch {
      return {
        results: [],
        error: 'Unable to reach Nominatim geocoding service. Click directly on the map to select coordinates.',
      };
    }
  },
};
