import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AUTH_EXPIRED_EVENT } from '@/services/api';
import {
  authService,
  LoginPayload,
  ProfileUpdatePayload,
  RegisterPayload,
  RegisterResult,
} from '@/services/auth.service';
import { UserAccount } from '@/types';

interface AuthContextValue {
  user: UserAccount | null;
  isAuthenticated: boolean;
  loading: boolean;
  login: (payload: LoginPayload) => Promise<void>;
  register: (payload: RegisterPayload) => Promise<RegisterResult>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<UserAccount>;
  updateProfile: (updates: ProfileUpdatePayload) => Promise<UserAccount>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const existing = authService.getStoredSession();
  const [user, setUser] = useState<UserAccount | null>(existing?.user ?? null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(Boolean(existing));
  const [loading, setLoading] = useState<boolean>(Boolean(existing));

  const clearSessionState = useCallback(() => {
    authService.clearLocalSession();
    setUser(null);
    setIsAuthenticated(false);
  }, []);

  useEffect(() => {
    let active = true;

    async function verifyStoredSession() {
      const stored = authService.getStoredSession();
      if (!stored) {
        if (active) setLoading(false);
        return;
      }

      try {
        const verifiedUser = await authService.fetchCurrentUser();
        if (!active) return;
        setUser(verifiedUser);
        setIsAuthenticated(true);
      } catch {
        if (!active) return;
        clearSessionState();
      } finally {
        if (active) setLoading(false);
      }
    }

    void verifyStoredSession();

    const handleExpired = () => {
      clearSessionState();
      toast.error('Your session expired or is invalid. Please sign in again.');
    };

    window.addEventListener(AUTH_EXPIRED_EVENT, handleExpired);
    return () => {
      active = false;
      window.removeEventListener(AUTH_EXPIRED_EVENT, handleExpired);
    };
  }, [clearSessionState]);

  const login = async (payload: LoginPayload) => {
    const session = await authService.login(payload);
    setUser(session.user);
    setIsAuthenticated(true);
  };

  const register = async (payload: RegisterPayload): Promise<RegisterResult> => {
    const result = await authService.register(payload);
    if (result.session) {
      setUser(result.session.user);
      setIsAuthenticated(true);
    }
    return result;
  };

  const logout = async () => {
    await authService.logout();
    setUser(null);
    setIsAuthenticated(false);
  };

  const refreshProfile = async (): Promise<UserAccount> => {
    const fresh = await authService.fetchCurrentUser();
    setUser(fresh);
    return fresh;
  };

  const updateProfile = async (updates: ProfileUpdatePayload): Promise<UserAccount> => {
    const updated = await authService.updateProfile(updates);
    setUser(updated);
    return updated;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated,
        loading,
        login,
        register,
        logout,
        refreshProfile,
        updateProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
