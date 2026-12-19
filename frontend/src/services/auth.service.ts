import {
  ACCESS_TOKEN_STORAGE_KEY,
  apiClient,
  getStoredAccessToken,
  normalizeApiError,
} from './api';
import { BackendProfileRole, UserAccount, UserRole } from '@/types';

export interface LoginPayload {
  email: string;
  password: string;
  rememberMe?: boolean;
}

export interface RegisterPayload {
  fullName: string;
  email: string;
  password: string;
}

export interface BackendProfileDTO {
  id: string;
  full_name: string;
  email: string;
  avatar_url: string | null;
  role: BackendProfileRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

interface BackendAuthSessionDTO {
  access_token: string | null;
  refresh_token: string | null;
  token_type: string;
  expires_in: number | null;
  requires_email_confirmation: boolean;
  message: string;
  user: BackendProfileDTO;
}

export interface AuthSession {
  user: UserAccount;
  token: string;
  refreshToken: string | null;
  isDemoAuth: false;
}

export interface RegisterResult {
  session: AuthSession | null;
  requiresEmailConfirmation: boolean;
  message: string;
}

export interface ProfileUpdatePayload {
  fullName?: string;
  avatarUrl?: string | null;
}

const SESSION_KEY = 'voltguard_auth_session';
const REFRESH_TOKEN_KEY = 'voltguard_refresh_token';

const ROLE_DISPLAY_MAP: Record<BackendProfileRole, UserRole> = {
  admin: 'Administrator',
  analyst: 'Grid Analyst',
  investigator: 'Investigator',
  viewer: 'Viewer',
};

const ROLE_PERMISSIONS_MAP: Record<BackendProfileRole, string[]> = {
  admin: [
    'dataset.upload',
    'detection.run',
    'investigation.resolve',
    'ml.configure',
    'users.manage',
    'reports.export',
  ],
  analyst: ['dataset.upload', 'detection.run', 'ml.configure', 'reports.export'],
  investigator: ['investigation.resolve', 'investigation.notes', 'reports.export'],
  viewer: ['dashboard.view', 'reports.view'],
};

function computeInitials(name: string, email: string): string {
  const source = name.trim() || email.split('@')[0] || 'VG';
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function mapBackendProfileToUser(dto: BackendProfileDTO): UserAccount {
  const displayName = dto.full_name.trim() || dto.email.split('@')[0];
  return {
    id: dto.id,
    fullName: displayName,
    email: dto.email,
    role: ROLE_DISPLAY_MAP[dto.role] ?? 'Viewer',
    backendRole: dto.role,
    status: dto.is_active ? 'Active' : 'Suspended',
    department: 'VoltGuard Grid Intelligence',
    lastActive: new Date(dto.updated_at).toLocaleString(),
    avatarInitials: computeInitials(displayName, dto.email),
    avatarUrl: dto.avatar_url,
    permissions: ROLE_PERMISSIONS_MAP[dto.role] ?? ROLE_PERMISSIONS_MAP.viewer,
  };
}

function persistSession(session: AuthSession, rememberMe: boolean): void {
  clearStoredSession();
  const storage = rememberMe ? localStorage : sessionStorage;
  storage.setItem(ACCESS_TOKEN_STORAGE_KEY, session.token);
  if (session.refreshToken) {
    storage.setItem(REFRESH_TOKEN_KEY, session.refreshToken);
  }
  storage.setItem(SESSION_KEY, JSON.stringify(session));
}

function clearStoredSession(): void {
  localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
  localStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
  sessionStorage.removeItem(REFRESH_TOKEN_KEY);
  sessionStorage.removeItem(SESSION_KEY);
}

export const authService = {
  async login(payload: LoginPayload): Promise<AuthSession> {
    try {
      const { data } = await apiClient.post<BackendAuthSessionDTO>('/auth/login', {
        email: payload.email,
        password: payload.password,
      });

      if (!data.access_token) {
        throw new Error(data.message || 'Authentication failed to issue an access token.');
      }

      const session: AuthSession = {
        user: mapBackendProfileToUser(data.user),
        token: data.access_token,
        refreshToken: data.refresh_token,
        isDemoAuth: false,
      };
      persistSession(session, payload.rememberMe ?? true);
      return session;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async register(payload: RegisterPayload): Promise<RegisterResult> {
    try {
      const { data } = await apiClient.post<BackendAuthSessionDTO>('/auth/register', {
        full_name: payload.fullName,
        email: payload.email,
        password: payload.password,
      });

      if (data.access_token) {
        const session: AuthSession = {
          user: mapBackendProfileToUser(data.user),
          token: data.access_token,
          refreshToken: data.refresh_token,
          isDemoAuth: false,
        };
        persistSession(session, true);
        return {
          session,
          requiresEmailConfirmation: false,
          message: data.message,
        };
      }

      return {
        session: null,
        requiresEmailConfirmation: data.requires_email_confirmation,
        message: data.message,
      };
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async fetchCurrentUser(): Promise<UserAccount> {
    try {
      const { data } = await apiClient.get<BackendProfileDTO>('/auth/me');
      const mapped = mapBackendProfileToUser(data);
      this.updateStoredUser(mapped);
      return mapped;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async updateProfile(payload: ProfileUpdatePayload): Promise<UserAccount> {
    try {
      const body: Record<string, string | null> = {};
      if (payload.fullName !== undefined) body.full_name = payload.fullName;
      if (payload.avatarUrl !== undefined) body.avatar_url = payload.avatarUrl;

      const { data } = await apiClient.patch<BackendProfileDTO>('/profiles/me', body);
      const mapped = mapBackendProfileToUser(data);
      this.updateStoredUser(mapped);
      return mapped;
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  async requestPasswordReset(email: string): Promise<{ message: string; isDemo: false }> {
    try {
      const { data } = await apiClient.post<{ message: string }>('/auth/forgot-password', {
        email,
      });
      return { message: data.message, isDemo: false };
    } catch (error) {
      throw new Error(normalizeApiError(error).message);
    }
  },

  getStoredSession(): AuthSession | null {
    try {
      const token = getStoredAccessToken();
      if (!token) return null;
      const raw =
        localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as AuthSession;
      if (!parsed?.token || !parsed?.user) return null;
      return parsed;
    } catch {
      return null;
    }
  },

  updateStoredUser(user: UserAccount): void {
    const localRaw = localStorage.getItem(SESSION_KEY);
    if (localRaw) {
      const parsed = JSON.parse(localRaw) as AuthSession;
      localStorage.setItem(SESSION_KEY, JSON.stringify({ ...parsed, user }));
      return;
    }
    const sessionRaw = sessionStorage.getItem(SESSION_KEY);
    if (sessionRaw) {
      const parsed = JSON.parse(sessionRaw) as AuthSession;
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ ...parsed, user }));
    }
  },

  async logout(): Promise<void> {
    const token = getStoredAccessToken();
    try {
      if (token) {
        await apiClient.post('/auth/logout', {});
      }
    } catch {
      // Ignore upstream errors during logout so local session is always cleared cleanly
    } finally {
      clearStoredSession();
    }
  },

  clearLocalSession(): void {
    clearStoredSession();
  },
};
