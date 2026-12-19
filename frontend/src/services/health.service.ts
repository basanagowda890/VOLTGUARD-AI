import { apiClient, normalizeApiError, NormalizedApiError } from './api';

export interface BackendHealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  environment: string;
  version: string;
  timestamp: string;
  supabase_configured: boolean;
  database_configured: boolean;
}

export interface DatabaseHealthResponse {
  status: 'success';
  database: 'connected';
  provider: string;
}

export interface DependencyStatusResponse {
  configured: boolean;
  connected: boolean;
  status: string;
  detail: string;
}

export interface SupabaseHealthResponse {
  status: 'ok' | 'not_configured' | 'degraded';
  timestamp: string;
  supabase_api: DependencyStatusResponse;
  postgres_db: DependencyStatusResponse;
}

export interface BackendModuleStatus {
  module: string;
  endpoint: string;
  status: 'connected' | 'not_implemented';
  note: string;
}

export const BACKEND_MODULE_ENDPOINTS: BackendModuleStatus[] = [
  {
    module: 'Backend Service Health',
    endpoint: 'GET /api/health',
    status: 'connected',
    note: 'Live FastAPI service and configuration status',
  },
  {
    module: 'Supabase PostgreSQL',
    endpoint: 'GET /api/health/database',
    status: 'connected',
    note: 'Live psycopg SELECT 1 connectivity check',
  },
  {
    module: 'Supabase Auth & Profiles',
    endpoint: 'POST /api/auth/*, GET/PATCH /api/profiles/me',
    status: 'connected',
    note: 'Live JWT verification, registration, login, and PostgreSQL profiles with RLS',
  },
  {
    module: 'Dashboard Analytics',
    endpoint: 'GET /api/dashboard/*',
    status: 'connected',
    note: 'Live PostgreSQL cohort counts, risk distribution, dataset trends & recent activity',
  },
  {
    module: 'Dataset Management',
    endpoint: 'POST /api/datasets/upload, GET /api/datasets/*',
    status: 'connected',
    note: 'Live CSV upload, private Supabase Storage, SGCC validation, preprocessing & batch PostgreSQL insertion',
  },
  {
    module: 'Consumer Analysis',
    endpoint: 'GET /api/consumers/*',
    status: 'connected',
    note: 'Live paginated consumer profiles, historical consumption curves & detection history',
  },
  {
    module: 'Geographical Analysis',
    endpoint: 'GET/POST /api/geographic/*',
    status: 'connected',
    note: 'Genuine mapped consumer coordinates, K-Means++ & DBSCAN clustering, and area-risk analytics',
  },
  {
    module: 'AI Theft Detection',
    endpoint: 'GET/POST /api/detection/*',
    status: 'connected',
    note: 'Real Scikit-learn Isolation Forest, LOF, Random Forest & XGBoost execution with explainability',
  },
  {
    module: 'Early Warning System',
    endpoint: 'GET/PATCH /api/early-warning/*',
    status: 'connected',
    note: 'Live risk alerts generated from high & critical ML detections',
  },
  {
    module: 'Model Performance',
    endpoint: 'GET /api/models/*',
    status: 'connected',
    note: 'Genuine supervised metrics & unsupervised outlier distribution summaries',
  },
  {
    module: 'Investigation & Reports',
    endpoint: 'GET/POST /api/investigations, /api/reports',
    status: 'connected',
    note: 'Full case assignment, investigator audit notes, and private Supabase CSV/PDF report exports',
  },
];

export interface SystemConnectivitySnapshot {
  backendOnline: boolean;
  databaseConnected: boolean;
  serviceHealth: BackendHealthResponse | null;
  databaseHealth: DatabaseHealthResponse | null;
  backendError: NormalizedApiError | null;
  databaseError: NormalizedApiError | null;
  checkedAt: string;
}

export const healthService = {
  async getServiceHealth(): Promise<BackendHealthResponse> {
    const { data } = await apiClient.get<BackendHealthResponse>('/health', { timeout: 4000 });
    return data;
  },

  async getDatabaseHealth(): Promise<DatabaseHealthResponse> {
    const { data } = await apiClient.get<DatabaseHealthResponse>('/health/database', { timeout: 6000 });
    return data;
  },

  async getSupabaseHealth(): Promise<SupabaseHealthResponse> {
    const { data } = await apiClient.get<SupabaseHealthResponse>('/health/supabase', { timeout: 6000 });
    return data;
  },

  async fetchConnectivitySnapshot(): Promise<SystemConnectivitySnapshot> {
    const [healthResult, dbResult] = await Promise.allSettled([
      healthService.getServiceHealth(),
      healthService.getDatabaseHealth(),
    ]);

    const serviceHealth = healthResult.status === 'fulfilled' ? healthResult.value : null;
    const databaseHealth = dbResult.status === 'fulfilled' ? dbResult.value : null;
    const backendError =
      healthResult.status === 'rejected' ? normalizeApiError(healthResult.reason) : null;
    const databaseError =
      dbResult.status === 'rejected' ? normalizeApiError(dbResult.reason) : null;

    return {
      backendOnline: serviceHealth !== null,
      databaseConnected: databaseHealth?.status === 'success' && databaseHealth.database === 'connected',
      serviceHealth,
      databaseHealth,
      backendError,
      databaseError,
      checkedAt: new Date().toISOString(),
    };
  },
};
