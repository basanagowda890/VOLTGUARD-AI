import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Database,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  Siren,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PageHeader } from '@/components/common/PageHeader';
import { StatCard } from '@/components/common/StatCard';
import { ChartCard } from '@/components/common/ChartCard';
import { BackendStatusPanel } from '@/components/common/BackendStatusPanel';
import { StatusBadge } from '@/components/common/StatusBadge';
import { LoadingState } from '@/components/common/LoadingState';
import { ErrorState } from '@/components/common/ErrorState';
import { EmptyState } from '@/components/common/EmptyState';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { DashboardOverviewDTO, dashboardService } from '@/services/dashboard.service';
import { formatBytes, formatNumber } from '@/utils/format';

export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const [overview, setOverview] = useState<DashboardOverviewDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await dashboardService.getOverview();
      setOverview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const summary = overview?.summary;
  const totalConsumers = summary?.total_consumers ?? 0;
  const normalRecords = summary?.normal_records ?? 0;
  const suspiciousRecords = summary?.suspicious_records ?? 0;
  const activeWarnings = summary?.active_early_warnings ?? 0;

  const classificationPie = [
    { name: 'Normal Patterns', value: normalRecords, color: '#22C55E' },
    { name: 'Suspicious (Requires Review)', value: suspiciousRecords, color: '#EF4444' },
  ].filter((d) => d.value > 0);

  const riskDistributionData = [
    { level: 'Low Risk', count: summary?.low_risk ?? 0, color: '#22C55E' },
    { level: 'Medium Risk', count: summary?.medium_risk ?? 0, color: '#F59E0B' },
    { level: 'High Risk', count: summary?.high_risk ?? 0, color: '#F97316' },
    { level: 'Critical Risk', count: summary?.critical_risk ?? 0, color: '#EF4444' },
  ];

  const hasDetectionRiskData = (summary?.total_analysed_consumers ?? 0) > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Electricity Intelligence Overview"
        description="Monitor historical CSV consumption patterns and suspicious activity flags persisted in Supabase PostgreSQL."
        breadcrumbs={[{ label: 'Dashboard' }]}
        actions={
          <>
            <button type="button" onClick={() => void loadDashboard()} className="vg-btn-secondary">
              <RefreshCw className="h-4 w-4 text-slate-300" />
              Refresh
            </button>
            <Link to="/dataset?tab=upload" className="vg-btn-secondary">
              <Database className="h-4 w-4 text-cyan-400" />
              Upload CSV
            </Link>
            <Link to="/detection" className="vg-btn-primary">
              <PlayCircle className="h-4 w-4" />
              Run AI Detection
            </Link>
          </>
        }
      />

      <BackendStatusPanel />

      {loading && <LoadingState message="Loading live dashboard metrics from PostgreSQL..." />}

      {!loading && error && (
        <ErrorState
          title="Unable to load dashboard analytics"
          message={error}
          onRetry={() => void loadDashboard()}
        />
      )}

      {!loading && !error && overview && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              title="Total Consumers"
              value={formatNumber(totalConsumers)}
              subtitle={`${summary?.total_datasets ?? 0} uploaded datasets (${summary?.completed_datasets ?? 0} processed)`}
              icon={<Users className="h-5 w-5" />}
              accentColor="blue"
            />
            <StatCard
              title="Normal Records"
              value={formatNumber(normalRecords)}
              subtitle={`${summary?.total_analysed_consumers ?? 0} total consumers scored`}
              icon={<ShieldCheck className="h-5 w-5" />}
              accentColor="emerald"
            />
            <StatCard
              title="Suspicious (Needs Review)"
              value={formatNumber(suspiciousRecords)}
              subtitle="Anomaly flags require human audit — not proof of theft"
              icon={<AlertTriangle className="h-5 w-5" />}
              accentColor="red"
            />
            <StatCard
              title="Active Alerts & Cases"
              value={formatNumber(activeWarnings)}
              subtitle={`${summary?.open_investigations ?? 0} open investigations · ${summary?.total_detection_runs ?? 0} ML runs`}
              icon={<Siren className="h-5 w-5" />}
              accentColor="amber"
            />
          </div>

          <div className="grid gap-6 xl:grid-cols-12">
            <ChartCard
              title="Consumption Overview by Processed Dataset"
              subtitle="Average and peak kWh metrics computed directly from processed PostgreSQL consumer cohorts"
              className="xl:col-span-8"
            >
              {overview.consumption_by_dataset.length === 0 ? (
                <div className="py-10">
                  <EmptyState
                    title="No processed dataset cohorts yet"
                    description="Upload and process an SGCC electricity CSV dataset in Dataset Management to inspect cohort-level consumption statistics."
                    action={
                      <Link to="/dataset?tab=upload" className="vg-btn-primary">
                        Upload & Process CSV
                      </Link>
                    }
                  />
                </div>
              ) : (
                <div className="h-[290px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={overview.consumption_by_dataset}
                      margin={{ top: 10, right: 20, left: 4, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                      <XAxis dataKey="dataset_name" stroke="#64748B" fontSize={11} tickLine={false} />
                      <YAxis
                        yAxisId="avg"
                        stroke="#3B82F6"
                        fontSize={11}
                        tickLine={false}
                        tickFormatter={(v: number) => `${v} kWh`}
                      />
                      <YAxis
                        yAxisId="peak"
                        orientation="right"
                        stroke="#06B6D4"
                        fontSize={11}
                        tickLine={false}
                        tickFormatter={(v: number) =>
                          v >= 1000 ? `${(v / 1000).toFixed(0)}k` : `${v}`
                        }
                      />
                      <Tooltip content={<ChartTooltip valueSuffix=" kWh" />} />
                      <Legend wrapperStyle={{ fontSize: '11px', color: '#94A3B8' }} />
                      <Bar
                        yAxisId="avg"
                        dataKey="avg_kwh"
                        name="Cohort Avg kWh (Left Axis)"
                        fill="#3B82F6"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={68}
                      />
                      <Bar
                        yAxisId="peak"
                        dataKey="max_kwh"
                        name="Peak Consumer kWh (Right Axis)"
                        fill="#06B6D4"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={68}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard
              title="Consumer Classification"
              subtitle="Latest persisted ML prediction distribution"
              className="xl:col-span-4"
            >
              {!hasDetectionRiskData ? (
                <div className="py-10">
                  <EmptyState
                    title="No ML detections executed yet"
                    description="Run Isolation Forest, LOF, Random Forest, or XGBoost on a processed dataset."
                    action={
                      <Link to="/detection" className="vg-btn-secondary">
                        Open AI Detection
                      </Link>
                    }
                  />
                </div>
              ) : (
                <>
                  <div className="flex h-[220px] items-center justify-center">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={classificationPie}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={56}
                          outerRadius={84}
                          paddingAngle={4}
                          stroke="none"
                        >
                          {classificationPie.map((entry) => (
                            <Cell key={entry.name} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip content={<ChartTooltip />} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="space-y-2 border-t border-slate-800/80 pt-3">
                    {classificationPie.map((item) => (
                      <div key={item.name} className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-2 text-slate-300">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: item.color }}
                          />
                          {item.name}
                        </span>
                        <span className="font-mono font-semibold text-slate-100">
                          {formatNumber(item.value)}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </ChartCard>
          </div>

          <div className="grid gap-6 xl:grid-cols-12">
            <ChartCard
              title="Risk Tier Distribution"
              subtitle="Consumers grouped by latest ML risk tier (Low, Medium, High, Critical)"
              className="xl:col-span-5"
            >
              {!hasDetectionRiskData ? (
                <EmptyState
                  title="Awaiting detection scores"
                  description="Risk breakdown populates automatically after your first ML detection run completes."
                />
              ) : (
                <div className="h-[250px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={riskDistributionData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                      <XAxis dataKey="level" stroke="#64748B" fontSize={11} tickLine={false} />
                      <YAxis stroke="#64748B" fontSize={11} tickLine={false} />
                      <Tooltip content={<ChartTooltip />} />
                      <Bar dataKey="count" name="Consumers" radius={[6, 6, 0, 0]}>
                        {riskDistributionData.map((item) => (
                          <Cell key={item.level} fill={item.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard
              title="Recent AI Detection Runs"
              subtitle="Executed models and flagged consumer counts"
              className="xl:col-span-7"
              headerRight={
                <Link
                  to="/detection?tab=results"
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300"
                >
                  View Results
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              }
            >
              {overview.recent_detection_runs.length === 0 ? (
                <EmptyState
                  title="No detection runs recorded"
                  description="Start an Isolation Forest or Supervised ML run to see execution records here."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                        <th className="py-2.5 pr-3">Dataset</th>
                        <th className="py-2.5 pr-3">Algorithm</th>
                        <th className="py-2.5 pr-3">Flagged</th>
                        <th className="py-2.5 pr-3">Status</th>
                        <th className="py-2.5">Duration</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {overview.recent_detection_runs.map((run) => (
                        <tr
                          key={run.id}
                          onClick={() => navigate('/detection?tab=results')}
                          className="cursor-pointer transition-colors hover:bg-slate-800/40"
                        >
                          <td className="py-2.5 pr-3 font-medium text-slate-200">{run.dataset_name}</td>
                          <td className="py-2.5 pr-3 font-mono text-cyan-300">{run.algorithm}</td>
                          <td className="py-2.5 pr-3 text-slate-300">
                            {formatNumber(run.suspicious_consumers)} / {formatNumber(run.total_consumers)}
                          </td>
                          <td className="py-2.5 pr-3">
                            <StatusBadge status={run.status} />
                          </td>
                          <td className="py-2.5 font-mono text-slate-400">
                            {run.execution_time != null ? `${run.execution_time.toFixed(2)}s` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </ChartCard>
          </div>

          <div className="grid gap-6 xl:grid-cols-12">
            <ChartCard
              title="Recent Uploaded Datasets"
              subtitle="CSV datasets stored in private Supabase Storage"
              className="xl:col-span-6"
              headerRight={
                <Link to="/dataset?tab=view" className="text-xs font-medium text-blue-400 hover:text-blue-300">
                  Manage Datasets
                </Link>
              }
            >
              {overview.recent_datasets.length === 0 ? (
                <EmptyState
                  title="No datasets uploaded yet"
                  description="Upload your SGCC electricity consumption CSV to begin."
                />
              ) : (
                <div className="space-y-2.5">
                  {overview.recent_datasets.map((ds) => (
                    <div
                      key={ds.id}
                      className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-[#0C1423] px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-100">{ds.name}</p>
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {formatNumber(ds.total_consumers)} consumers · {formatBytes(ds.file_size)}
                        </p>
                      </div>
                      <StatusBadge status={ds.status} />
                    </div>
                  ))}
                </div>
              )}
            </ChartCard>

            <ChartCard
              title="Recent System Activity"
              subtitle="Live audit timeline of dataset uploads, ML runs, and investigation updates"
              className="xl:col-span-6"
            >
              {overview.recent_activity.length === 0 ? (
                <EmptyState
                  title="No system activity recorded yet"
                  description="Actions such as dataset uploads, ML runs, and case reviews appear here."
                />
              ) : (
                <div className="space-y-2.5">
                  {overview.recent_activity.map((item) => (
                    <div
                      key={`${item.category}-${item.id}`}
                      className="flex items-start justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0C1423] px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex min-w-0 items-start gap-2.5">
                        <Activity className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-400" />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-200">{item.title}</p>
                          <p className="mt-0.5 truncate text-[11px] text-slate-400">
                            {item.category} · {item.target}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-slate-500">
                        {new Date(item.timestamp).toLocaleDateString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </ChartCard>
          </div>
        </>
      )}
    </div>
  );
};
