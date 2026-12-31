import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flame,
  RefreshCw,
  ShieldAlert,
  Siren,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/PageHeader';
import { Tabs } from '@/components/common/Tabs';
import { StatCard } from '@/components/common/StatCard';
import { ChartCard } from '@/components/common/ChartCard';
import { StatusBadge } from '@/components/common/StatusBadge';
import { LoadingState } from '@/components/common/LoadingState';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { useAuth } from '@/context/AuthContext';
import { useAppState } from '@/context/AppStateContext';
import {
  alertService,
  EarlyWarningItemDTO,
  EarlyWarningStatusBackend,
  EarlyWarningSummaryDTO,
} from '@/services/alert.service';
import { cn } from '@/utils/cn';

type WarningTab = 'overview' | 'alerts' | 'history';

const SEVERITY_PILL: Record<string, string> = {
  normal: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  low: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  medium: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  high: 'border-orange-500/35 bg-orange-500/10 text-orange-300',
  critical: 'border-red-500/35 bg-red-500/10 text-red-400',
};

export const EarlyWarningPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as WarningTab) || 'overview';
  const [activeTab, setActiveTab] = useState<WarningTab>(
    ['overview', 'alerts', 'history'].includes(initialTab) ? initialTab : 'overview',
  );

  const { user } = useAuth();
  const { refreshWorkspace } = useAppState();
  const canUpdateWarnings =
    user?.backendRole === 'admin' ||
    user?.backendRole === 'analyst' ||
    user?.backendRole === 'investigator';

  const [alerts, setAlerts] = useState<EarlyWarningItemDTO[]>([]);
  const [alertsTotal, setAlertsTotal] = useState<number>(0);
  const [history, setHistory] = useState<EarlyWarningItemDTO[]>([]);
  const [summary, setSummary] = useState<EarlyWarningSummaryDTO | null>(null);
  const [severityFilter, setSeverityFilter] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const loadWarnings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [activeRes, histRes] = await Promise.all([
        alertService.listActiveWarnings({
          severity: severityFilter || undefined,
          limit: 100,
        }),
        alertService.listWarningHistory({
          severity: severityFilter || undefined,
          limit: 100,
        }),
      ]);
      setAlerts(activeRes.items);
      setAlertsTotal(activeRes.total);
      setSummary(activeRes.summary);
      setHistory(histRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load early warning alerts.');
    } finally {
      setLoading(false);
    }
  }, [severityFilter]);

  useEffect(() => {
    void loadWarnings();
  }, [loadWarnings]);

  const handleTabChange = (t: string) => {
    const typed = t as WarningTab;
    setActiveTab(typed);
    setSearchParams({ tab: typed });
  };

  const handleUpdateStatus = async (
    warning: EarlyWarningItemDTO,
    nextStatus: EarlyWarningStatusBackend,
  ) => {
    setUpdatingId(warning.id);
    try {
      await alertService.updateWarningStatus(warning.id, nextStatus);
      toast.success(`Warning for ${warning.consumer_number} updated to '${nextStatus}'.`);
      await Promise.all([loadWarnings(), refreshWorkspace()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update early warning.');
    } finally {
      setUpdatingId(null);
    }
  };

  const severityChart = [
    { name: 'Open', value: summary?.open_count ?? 0, color: '#3B82F6' },
    { name: 'Acknowledged', value: summary?.acknowledged_count ?? 0, color: '#06B6D4' },
    { name: 'Escalated', value: summary?.escalated_count ?? 0, color: '#F97316' },
    { name: 'Resolved', value: summary?.resolved_total ?? 0, color: '#22C55E' },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Early Warning & Risk Alerts"
        description="High and critical risk warnings generated automatically from historical ML detection runs in PostgreSQL."
        breadcrumbs={[{ label: 'Early Warning' }]}
        actions={
          <button type="button" onClick={() => void loadWarnings()} className="vg-btn-secondary">
            <RefreshCw className="h-4 w-4 text-slate-300" />
            Refresh
          </button>
        }
      />

      <Tabs
        tabs={[
          { id: 'overview', label: 'Warning Overview' },
          { id: 'alerts', label: 'Active Alerts', badge: summary?.active_total ?? alerts.length },
          { id: 'history', label: 'Resolved History', badge: summary?.resolved_total ?? history.length },
        ]}
        activeTab={activeTab}
        onChange={handleTabChange}
      />

      {loading && <LoadingState message="Loading early warning alerts..." />}
      {!loading && error && (
        <ErrorState title="Unable to load alerts" message={error} onRetry={() => void loadWarnings()} />
      )}

      {!loading && !error && activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              title="Active Warnings"
              value={summary?.active_total ?? 0}
              subtitle={`${summary?.open_count ?? 0} awaiting triage`}
              icon={<Siren className="h-5 w-5" />}
              accentColor="blue"
            />
            <StatCard
              title="High-Priority"
              value={summary?.high_priority_count ?? 0}
              subtitle="Significant deviation from historical baseline"
              icon={<AlertTriangle className="h-5 w-5" />}
              accentColor="amber"
            />
            <StatCard
              title="Critical Severity"
              value={summary?.critical_count ?? 0}
              subtitle="Strong anomalous indicators requiring priority audit"
              icon={<Flame className="h-5 w-5" />}
              accentColor="red"
            />
            <StatCard
              title="Resolved / Dismissed"
              value={summary?.resolved_total ?? 0}
              subtitle="Archived after review"
              icon={<CheckCircle2 className="h-5 w-5" />}
              accentColor="emerald"
            />
          </div>

          <ChartCard
            title="Warning Lifecycle Breakdown"
            subtitle="Distribution of early warnings by review stage"
          >
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={severityChart} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                  <XAxis dataKey="name" stroke="#64748B" fontSize={11} />
                  <YAxis stroke="#64748B" fontSize={11} />
                  <Tooltip content={<ChartTooltip />} />
                  <Bar dataKey="value" name="Warnings" radius={[6, 6, 0, 0]}>
                    {severityChart.map((s) => (
                      <Cell key={s.name} fill={s.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        </div>
      )}

      {!loading && !error && activeTab === 'alerts' && (
        <div className="space-y-4">
          <div className="vg-card flex flex-wrap items-center justify-between gap-3 p-4">
            <span className="inline-flex items-center gap-2 text-xs text-slate-300">
              <ShieldAlert className="h-4 w-4 text-amber-400" />
              Warnings indicate elevated historical consumption anomalies requiring review, not proof of theft.
            </span>
            <div className="flex items-center gap-3">
              {alerts.length > 0 ? (
                <span className="text-[11px] text-slate-400">
                  Showing {alerts.length} of {alertsTotal.toLocaleString()}{' '}
                  {severityFilter === 'normal'
                    ? 'normal records (latest run)'
                    : severityFilter === 'medium'
                      ? 'medium-risk records (latest run)'
                      : 'active alerts'}
                </span>
              ) : null}
              <select
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value)}
                className="h-9 rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
              >
                <option value="">All Active Warnings (High & Critical)</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium (Monitoring)</option>
                <option value="normal">Normal (Low Risk)</option>
              </select>
            </div>
          </div>

          {alerts.length === 0 ? (
            <EmptyState
              title={
                severityFilter
                  ? `No active ${severityFilter}-severity early warnings`
                  : 'No active early warnings'
              }
              description={
                severityFilter
                  ? 'Clear the severity filter to view other active High & Critical warnings.'
                  : 'High and critical risk warnings are created automatically when AI Detection flags anomalous consumers.'
              }
              action={
                severityFilter ? (
                  <button
                    type="button"
                    onClick={() => setSeverityFilter('')}
                    className="vg-btn-secondary"
                  >
                    Show All Severities
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="vg-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-[#0C1423] text-[11px] uppercase tracking-wider text-slate-400">
                      <th className="px-4 py-3">Consumer ID</th>
                      <th className="px-4 py-3">Dataset / Model</th>
                      <th className="px-4 py-3">Severity</th>
                      <th className="px-4 py-3">Reason Summary</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {alerts.map((a) => (
                      <tr key={a.id} className="hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-100">
                          {a.consumer_number}
                        </td>
                        <td className="px-4 py-3 text-slate-300">
                          <div>{a.dataset_name}</div>
                          <div className="font-mono text-[10px] text-cyan-300">{a.algorithm}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={cn(
                              'rounded-md border px-2 py-0.5 text-[11px] font-semibold capitalize',
                              SEVERITY_PILL[a.severity] ?? '',
                            )}
                          >
                            {a.severity}
                          </span>
                        </td>
                        <td className="max-w-sm px-4 py-3 text-slate-300">{a.description}</td>
                        <td className="px-4 py-3">
                          <StatusBadge status={a.status} />
                        </td>
                        <td className="px-4 py-3">
                          {['normal', 'monitoring'].includes(a.status) ? (
                            <span className="text-[11px] text-slate-500">
                              {a.status === 'normal' ? 'Baseline (no alert)' : 'Monitoring (non-critical)'}
                            </span>
                          ) : canUpdateWarnings ? (
                            <div className="flex flex-wrap gap-1.5">
                              {a.status === 'open' && (
                                <button
                                  type="button"
                                  disabled={updatingId === a.id}
                                  onClick={() => void handleUpdateStatus(a, 'acknowledged')}
                                  className="rounded border border-cyan-500/35 bg-cyan-500/10 px-2 py-1 text-[11px] text-cyan-300 hover:bg-cyan-500/20"
                                >
                                  Acknowledge
                                </button>
                              )}
                              {a.status !== 'escalated' && (
                                <button
                                  type="button"
                                  disabled={updatingId === a.id}
                                  onClick={() => void handleUpdateStatus(a, 'escalated')}
                                  className="rounded border border-orange-500/35 bg-orange-500/10 px-2 py-1 text-[11px] text-orange-300 hover:bg-orange-500/20"
                                >
                                  Escalate
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={updatingId === a.id}
                                onClick={() => void handleUpdateStatus(a, 'resolved')}
                                className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/20"
                              >
                                Resolve
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-500">View only</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {!loading && !error && activeTab === 'history' && (
        <div className="vg-card overflow-hidden">
          {history.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title={
                  severityFilter
                    ? `No resolved ${severityFilter}-severity warnings`
                    : 'No resolved warnings in history'
                }
                description={
                  severityFilter
                    ? 'Clear the severity filter to inspect all resolved or dismissed warnings.'
                    : 'Resolved and dismissed warnings will appear here for audit compliance.'
                }
                action={
                  severityFilter ? (
                    <button
                      type="button"
                      onClick={() => setSeverityFilter('')}
                      className="vg-btn-secondary"
                    >
                      Show All Severities
                    </button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 bg-[#0C1423] text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="px-4 py-3">Consumer ID</th>
                    <th className="px-4 py-3">Warning Type</th>
                    <th className="px-4 py-3">Severity</th>
                    <th className="px-4 py-3">Outcome Status</th>
                    <th className="px-4 py-3">Resolved At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {history.map((h) => (
                    <tr key={h.id}>
                      <td className="px-4 py-3 font-mono font-semibold text-slate-100">
                        {h.consumer_number}
                      </td>
                      <td className="px-4 py-3 text-slate-300">{h.warning_type}</td>
                      <td className="px-4 py-3 capitalize text-slate-300">{h.severity}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={h.status} />
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {h.resolved_at ? new Date(h.resolved_at).toLocaleString() : '—'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
