import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  healthService,
  SystemConnectivitySnapshot,
} from '@/services/health.service';

interface SystemHealthContextValue {
  loading: boolean;
  snapshot: SystemConnectivitySnapshot | null;
  refreshHealth: () => Promise<void>;
}

const SystemHealthContext = createContext<SystemHealthContextValue | undefined>(undefined);

export const SystemHealthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [loading, setLoading] = useState<boolean>(true);
  const [snapshot, setSnapshot] = useState<SystemConnectivitySnapshot | null>(null);

  const refreshHealth = useCallback(async () => {
    setLoading(true);
    try {
      const next = await healthService.fetchConnectivitySnapshot();
      setSnapshot(next);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  return (
    <SystemHealthContext.Provider value={{ loading, snapshot, refreshHealth }}>
      {children}
    </SystemHealthContext.Provider>
  );
};

export function useSystemHealth(): SystemHealthContextValue {
  const ctx = useContext(SystemHealthContext);
  if (!ctx) {
    throw new Error('useSystemHealth must be used inside SystemHealthProvider');
  }
  return ctx;
}
