import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { alertService } from '@/services/alert.service';
import { datasetService, DatasetSummaryDTO } from '@/services/dataset.service';
import { ActivityLogEntry, NotificationItem } from '@/types';

interface AppStateContextValue {
  datasets: DatasetSummaryDTO[];
  activeDatasetId: string;
  setActiveDatasetId: (id: string) => void;
  refreshWorkspace: () => Promise<void>;
  activityLogs: ActivityLogEntry[];
  addActivityLog: (entry: Omit<ActivityLogEntry, 'id' | 'timestamp'>) => void;
  notifications: NotificationItem[];
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  globalSearchQuery: string;
  setGlobalSearchQuery: (q: string) => void;
}

const AppStateContext = createContext<AppStateContextValue | undefined>(undefined);

export const AppStateProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated } = useAuth();
  const [datasets, setDatasets] = useState<DatasetSummaryDTO[]>([]);
  const [activeDatasetId, setActiveDatasetId] = useState<string>('');
  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [globalSearchQuery, setGlobalSearchQuery] = useState<string>('');

  const refreshWorkspace = useCallback(async () => {
    if (!isAuthenticated) {
      setDatasets([]);
      setNotifications([]);
      return;
    }
    const [dsRes, ewRes] = await Promise.allSettled([
      datasetService.listDatasets({ limit: 25, offset: 0 }),
      alertService.listActiveWarnings({ limit: 8, offset: 0 }),
    ]);

    if (dsRes.status === 'fulfilled') {
      const items = dsRes.value.items;
      setDatasets(items);
      setActiveDatasetId((prev) => {
        if (prev && items.some((d) => d.id === prev)) return prev;
        const preferred = items.find((d) => d.status === 'completed') ?? items[0];
        return preferred?.id ?? '';
      });
    }

    if (ewRes.status === 'fulfilled') {
      const mapped: NotificationItem[] = ewRes.value.items.map((w) => ({
        id: w.id,
        title: `${w.severity.toUpperCase()} Risk: ${w.consumer_number}`,
        message: w.description,
        timestamp: new Date(w.created_at).toLocaleString(),
        severity:
          w.severity === 'critical'
            ? 'danger'
            : w.severity === 'high' || w.severity === 'medium'
              ? 'warning'
              : 'info',
        read: readIds.has(w.id),
        route: '/early-warning?tab=alerts',
      }));
      setNotifications(mapped);
    }
  }, [isAuthenticated, readIds]);

  useEffect(() => {
    void refreshWorkspace();
  }, [refreshWorkspace]);

  const addActivityLog = useCallback((entry: Omit<ActivityLogEntry, 'id' | 'timestamp'>) => {
    const formatted = new Date().toISOString().replace('T', ' ').slice(0, 19);
    setActivityLogs((prev) => [
      {
        ...entry,
        id: `LOG-${Date.now().toString().slice(-6)}`,
        timestamp: formatted,
      },
      ...prev.slice(0, 49),
    ]);
  }, []);

  const markNotificationRead = useCallback((id: string) => {
    setReadIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => {
      setReadIds((existing) => {
        const next = new Set(existing);
        prev.forEach((n) => next.add(n.id));
        return next;
      });
      return prev.map((n) => ({ ...n, read: true }));
    });
  }, []);

  return (
    <AppStateContext.Provider
      value={{
        datasets,
        activeDatasetId,
        setActiveDatasetId,
        refreshWorkspace,
        activityLogs,
        addActivityLog,
        notifications,
        markNotificationRead,
        markAllNotificationsRead,
        globalSearchQuery,
        setGlobalSearchQuery,
      }}
    >
      {children}
    </AppStateContext.Provider>
  );
};

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) throw new Error('useAppState must be used inside AppStateProvider');
  return ctx;
}
