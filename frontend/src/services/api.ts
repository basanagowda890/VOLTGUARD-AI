import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

const rawEnvUrl = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8001').replace(/\/+$/, '');

export const BACKEND_ORIGIN = rawEnvUrl.endsWith('/api')
  ? rawEnvUrl.slice(0, -4)
  : rawEnvUrl;

export const API_BASE_URL = rawEnvUrl.endsWith('/api') ? rawEnvUrl : `${rawEnvUrl}/api`;

export interface NormalizedApiError {
  status: number | null;
  code: string | null;
  message: string;
  detail: string | null;
  isNetworkError: boolean;
  isTimeout: boolean;
  isNotFound: boolean;
  isServiceUnavailable: boolean;
  endpoint?: string;
}

export class ApiClientError extends Error {
  public readonly normalized: NormalizedApiError;

  constructor(normalized: NormalizedApiError) {
    super(normalized.message);
    this.name = 'ApiClientError';
    this.normalized = normalized;
  }
}

export function normalizeApiError(error: unknown): NormalizedApiError {
  if (error instanceof ApiClientError) {
    return error.normalized;
  }

  if (axios.isAxiosError(error)) {
    const axiosError = error as AxiosError<{ detail?: unknown; message?: string }>;
    const status = axiosError.response?.status ?? null;
    const rawDetail = axiosError.response?.data?.detail;
    const detail =
      typeof rawDetail === 'string'
        ? rawDetail
        : rawDetail != null
          ? JSON.stringify(rawDetail)
          : axiosError.response?.data?.message ?? null;

    const isTimeout =
      axiosError.code === 'ECONNABORTED' ||
      axiosError.message.toLowerCase().includes('timeout');
    const isNetworkError = !axiosError.response;
    const isNotFound = status === 404;
    const isServiceUnavailable = status === 503;
    const endpoint = axiosError.config?.url;

    let message = detail || axiosError.message || 'Unexpected API error.';
    if (isTimeout) {
      message = `Request timed out while contacting FastAPI backend (${BACKEND_ORIGIN}).`;
    } else if (isNetworkError) {
      message = `Unable to reach FastAPI backend at ${BACKEND_ORIGIN}. Ensure the server is running and CORS is enabled.`;
    } else if (status === 413) {
      message = detail || 'Uploaded file exceeds the maximum allowed server size limit (HTTP 413).';
    } else if (isNotFound) {
      message = detail
        ? `${detail} (HTTP 404)`
        : `Endpoint ${endpoint ?? ''} is not yet implemented on the FastAPI backend (HTTP 404).`.trim();
    } else if (isServiceUnavailable && detail) {
      message = detail;
    }

    return {
      status,
      code: axiosError.code ?? null,
      message,
      detail,
      isNetworkError,
      isTimeout,
      isNotFound,
      isServiceUnavailable,
      endpoint,
    };
  }

  if (error instanceof Error) {
    return {
      status: null,
      code: null,
      message: error.message,
      detail: null,
      isNetworkError: false,
      isTimeout: false,
      isNotFound: false,
      isServiceUnavailable: false,
    };
  }

  return {
    status: null,
    code: null,
    message: 'An unexpected error occurred.',
    detail: null,
    isNetworkError: false,
    isTimeout: false,
    isNotFound: false,
    isServiceUnavailable: false,
  };
}

export const ACCESS_TOKEN_STORAGE_KEY = 'voltguard_access_token';
export const AUTH_EXPIRED_EVENT = 'voltguard:auth-expired';

export function getStoredAccessToken(): string | null {
  return (
    localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY) ||
    sessionStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)
  );
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 45000,
  headers: {
    Accept: 'application/json',
  },
});

export async function extractDownloadErrorMessage(error: unknown): Promise<string> {
  if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
    try {
      const text = await error.response.data.text();
      const parsed = JSON.parse(text) as { detail?: unknown; message?: string };
      if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
        return parsed.detail;
      }
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        return parsed.message;
      }
    } catch {
      // Fallback to standard normalizer below
    }
  }
  return normalizeApiError(error).message;
}

apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = getStoredAccessToken();
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    if (config.headers) {
      if (config.data instanceof FormData) {
        // Let the browser/Axios generate the exact multipart/form-data boundary automatically
        delete config.headers['Content-Type'];
      } else if (!config.headers['Content-Type']) {
        config.headers['Content-Type'] = 'application/json';
      }
    }

    return config;
  },
  (error: unknown) => Promise.reject(new ApiClientError(normalizeApiError(error))),
);

apiClient.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    const normalized = normalizeApiError(error);
    const reqUrl = normalized.endpoint ?? '';
    const isAuthAttempt = reqUrl.includes('/auth/login') || reqUrl.includes('/auth/register');
    if (normalized.status === 401 && !isAuthAttempt && getStoredAccessToken()) {
      window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT));
    }
    return Promise.reject(new ApiClientError(normalized));
  },
);

export interface ApiAvailabilityResult {
  connected: boolean;
  message: string;
}

export async function checkBackendHealth(): Promise<ApiAvailabilityResult> {
  try {
    await apiClient.get('/health', { timeout: 4000 });
    return { connected: true, message: 'FastAPI backend reachable' };
  } catch (error) {
    const normalized = normalizeApiError(error);
    return {
      connected: false,
      message: normalized.message,
    };
  }
}
