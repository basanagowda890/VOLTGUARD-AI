import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  RefreshCw,
  Server,
  ShieldAlert,
} from 'lucide-react';
import { useSystemHealth } from '@/context/SystemHealthContext';
import { BACKEND_ORIGIN } from '@/services/api';
import { BACKEND_MODULE_ENDPOINTS } from '@/services/health.service';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { ErrorState } from '@/components/common/ErrorState';
import { cn } from '@/utils/cn';

export const BackendStatusPanel: React.FC = () => {
  const { loading, snapshot, refreshHealth } = useSystemHealth();
  const [showEndpoints, setShowEndpoints] = useState(false);

  if (loading && !snapshot) {
    return (
      <div className="vg-card flex items-center justify-between px-4 py-3.5">
        <LoadingSpinner size="sm" label={`Checking FastAPI (${BACKEND_ORIGIN}) and Supabase PostgreSQL...`} />
      </div>
    );
  }

  if (snapshot && !snapshot.backendOnline) {
    return (
      <ErrorState
        title="FastAPI Backend Offline"
        message={
          snapshot.backendError?.message ||
          `Unable to reach FastAPI backend at ${BACKEND_ORIGIN}. Start uvicorn on port 8001 to verify live health and PostgreSQL connectivity.`
        }
        onRetry={() => void refreshHealth()}
      />
    );
  }

  const serviceHealth = snapshot?.serviceHealth;
  const databaseHealth = snapshot?.databaseHealth;
  const dbError = snapshot?.databaseError;
  const dbConnected = Boolean(snapshot?.databaseConnected);

  return (
    <div className="vg-card p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border',
              dbConnected
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-400',
            )}
          >
            <Server className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs font-semibold text-slate-100">
                {serviceHealth?.service ?? 'VoltGuard AI Backend'}
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                API Online {serviceHealth?.version ? `v${serviceHealth.version}` : ''}
              </span>
              {dbConnected ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-medium text-cyan-300">
                  <Database className="h-3 w-3" />
                  {databaseHealth?.provider ?? 'Supabase PostgreSQL'} Connected
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[10px] font-medium text-red-300">
                  <ShieldAlert className="h-3 w-3" />
                  Database Unavailable
                </span>
              )}
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              {dbConnected
                ? `Live FastAPI (${BACKEND_ORIGIN}) · Env: ${serviceHealth?.environment ?? 'development'} · Health & PostgreSQL endpoints active; domain ML/data modules remain in Demo Mode awaiting Phase 2+ routes.`
                : dbError?.message || 'PostgreSQL connectivity check returned an error.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshHealth()}
            disabled={loading}
            className="vg-btn-secondary px-3 py-1.5 text-xs"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            {loading ? 'Checking...' : 'Verify Health'}
          </button>
          <button
            type="button"
            onClick={() => setShowEndpoints((prev) => !prev)}
            className="vg-btn-secondary px-3 py-1.5 text-xs"
          >
            API Integration Status
            {showEndpoints ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {showEndpoints && (
        <div className="mt-3 grid gap-2 border-t border-slate-800/80 pt-3 sm:grid-cols-2 lg:grid-cols-5">
          {BACKEND_MODULE_ENDPOINTS.map((item) => (
            <div
              key={item.module}
              className="rounded-lg border border-slate-800 bg-[#0A111F]/90 px-2.5 py-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[11px] font-semibold text-slate-200">
                  {item.module}
                </span>
                <span
                  className={cn(
                    'shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold',
                    item.status === 'connected'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-slate-800 text-slate-400',
                  )}
                >
                  {item.status === 'connected' ? 'Live' : 'Pending'}
                </span>
              </div>
              <p className="mt-0.5 truncate font-mono text-[10px] text-cyan-400/90">
                {item.endpoint}
              </p>
              <p className="mt-0.5 line-clamp-2 text-[10px] text-slate-500">{item.note}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
