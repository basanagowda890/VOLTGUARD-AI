import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  ArrowUpDown,
  BarChart3,
  CheckCircle2,
  Database,
  Eye,
  MapPin,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PageHeader } from '@/components/common/PageHeader';
import { Tabs } from '@/components/common/Tabs';
import { StatCard } from '@/components/common/StatCard';
import { ChartCard } from '@/components/common/ChartCard';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Pagination } from '@/components/common/Pagination';
import { LoadingState } from '@/components/common/LoadingState';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { useAppState } from '@/context/AppStateContext';
import {
  ConsumerConsumptionSeriesDTO,
  ConsumerDetailDTO,
  ConsumerListItemDTO,
  consumerService,
} from '@/services/consumer.service';
import { cn } from '@/utils/cn';
import { formatNumber } from '@/utils/format';

type ConsumerTab = 'list' | 'consumption' | 'details';
type SeriesGranularity = 'daily' | 'weekly' | 'monthly';

const RISK_PILL: Record<string, string> = {
  low: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  medium: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  high: 'border-orange-500/35 bg-orange-500/10 text-orange-300',
  critical: 'border-red-500/35 bg-red-500/10 text-red-400',
};

export const ConsumerAnalysisPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as ConsumerTab) || 'list';
  const [activeTab, setActiveTab] = useState<ConsumerTab>(
    ['list', 'consumption', 'details'].includes(initialTab) ? initialTab : 'list',
  );

  const { datasets, globalSearchQuery, refreshWorkspace } = useAppState();
  const [search, setSearch] = useState(searchParams.get('q') || globalSearchQuery || '');
  const [datasetFilter, setDatasetFilter] = useState<string>('');
  const [riskFilter, setRiskFilter] = useState<string>('');
  const [labelFilter, setLabelFilter] = useState<string>('');
  const [sortBy, setSortBy] = useState<string>('consumer_number');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [consumers, setConsumers] = useState<ConsumerListItemDTO[]>([]);
  const [totalConsumers, setTotalConsumers] = useState(0);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedConsumerId, setSelectedConsumerId] = useState<string>(
    searchParams.get('id') || '',
  );
  const [detail, setDetail] = useState<ConsumerDetailDTO | null>(null);
  const [series, setSeries] = useState<ConsumerConsumptionSeriesDTO | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [seriesError, setSeriesError] = useState<string | null>(null);
  const [granularity, setGranularity] = useState<SeriesGranularity>('daily');

  const loadConsumers = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      const data = await consumerService.listConsumers({
        limit: pageSize,
        offset: (page - 1) * pageSize,
        search: search || undefined,
        dataset_id: datasetFilter || undefined,
        risk_level: riskFilter || undefined,
        predicted_label: labelFilter || undefined,
        sort_by: sortBy,
        sort_dir: sortDir,
      });
      setConsumers(data.items);
      setTotalConsumers(data.total);
      setSelectedConsumerId((prev) => {
        if (prev) return prev;
        return data.items[0]?.id ?? '';
      });
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Unable to fetch consumers.');
    } finally {
      setListLoading(false);
    }
  }, [datasetFilter, labelFilter, page, riskFilter, search, sortBy, sortDir]);

  useEffect(() => {
    void refreshWorkspace();
    void loadConsumers();
  }, [loadConsumers, refreshWorkspace]);

  const loadSelectedDetail = useCallback(async (id: string) => {
    if (!id) {
      setDetail(null);
      return;
    }
    setDetailLoading(true);
    setDetailError(null);
    try {
      const detRes = await consumerService.getConsumerById(id);
      setDetail(detRes);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Unable to load consumer details.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const loadSelectedSeries = useCallback(async (id: string) => {
    if (!id) {
      setSeries(null);
      return;
    }
    setSeriesLoading(true);
    setSeriesError(null);
    try {
      const serRes = await consumerService.getConsumerConsumption(id);
      setSeries(serRes);
    } catch (err) {
      setSeriesError(err instanceof Error ? err.message : 'Unable to load consumption series.');
    } finally {
      setSeriesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedConsumerId) return;
    if (activeTab === 'details') {
      void loadSelectedDetail(selectedConsumerId);
    } else if (activeTab === 'consumption') {
      void loadSelectedSeries(selectedConsumerId);
    }
  }, [activeTab, loadSelectedDetail, loadSelectedSeries, selectedConsumerId]);

  const handleTabChange = (nextTab: string) => {
    const typed = nextTab as ConsumerTab;
    setActiveTab(typed);
    setSearchParams({ tab: typed });
  };

  const handleInspectConsumer = (id: string, targetTab: ConsumerTab = 'details') => {
    setSelectedConsumerId(id);
    setActiveTab(targetTab);
    setSearchParams({ tab: targetTab, id });
  };

  const handleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
    setPage(1);
  };

  const chartSeries = useMemo(() => {
    if (!series) return [];
    if (granularity === 'daily') return series.daily;
    if (granularity === 'weekly') return series.weekly;
    return series.monthly;
  }, [granularity, series]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Consumer Analysis"
        description="Inspect processed electricity consumer records, historical daily/weekly/monthly usage curves, and ML detection outcomes."
        breadcrumbs={[{ label: 'Consumer Analysis' }]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void loadConsumers()} className="vg-btn-secondary">
              <RefreshCw className="h-4 w-4 text-slate-300" />
              Refresh
            </button>
            <Link to="/geographical-analysis" className="vg-btn-secondary">
              <MapPin className="h-4 w-4 text-cyan-400" />
              Geographical Analysis
            </Link>
          </div>
        }
      />

      <Tabs
        tabs={[
          { id: 'list', label: 'Consumer List', badge: totalConsumers },
          { id: 'consumption', label: 'Consumption Analysis' },
          { id: 'details', label: 'Consumer Details' },
        ]}
        activeTab={activeTab}
        onChange={handleTabChange}
      />

      {activeTab === 'list' && (
        <div className="space-y-4">
          <div className="vg-card p-4">
            <div className="grid gap-3 md:grid-cols-12">
              <div className="md:col-span-4">
                <SearchInput
                  value={search}
                  onChange={(val) => {
                    setSearch(val);
                    setPage(1);
                  }}
                  placeholder="Search consumer number or dataset..."
                />
              </div>
              <div className="md:col-span-3">
                <select
                  value={datasetFilter}
                  onChange={(e) => {
                    setDatasetFilter(e.target.value);
                    setPage(1);
                  }}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  <option value="">All Processed Datasets</option>
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <select
                  value={riskFilter}
                  onChange={(e) => {
                    setRiskFilter(e.target.value);
                    setPage(1);
                  }}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  <option value="">All Risk Levels</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
              <div className="md:col-span-3">
                <select
                  value={labelFilter}
                  onChange={(e) => {
                    setLabelFilter(e.target.value);
                    setPage(1);
                  }}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  <option value="">All Predictions</option>
                  <option value="normal">Normal Pattern</option>
                  <option value="suspicious_requires_review">Suspicious (Needs Review)</option>
                </select>
              </div>
            </div>
          </div>

          {listLoading && <LoadingState message="Loading processed consumer records..." />}

          {!listLoading && listError && (
            <ErrorState title="Failed to load consumers" message={listError} onRetry={() => void loadConsumers()} />
          )}

          {!listLoading && !listError && consumers.length === 0 && (
            <EmptyState
              title="No consumer records match your filters"
              description="Upload and process an SGCC electricity CSV dataset in Dataset Management first, or adjust your active filters."
              action={
                <Link to="/dataset?tab=upload" className="vg-btn-primary">
                  <Database className="h-4 w-4" />
                  Go to Dataset Management
                </Link>
              }
            />
          )}

          {!listLoading && !listError && consumers.length > 0 && (
            <div className="vg-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-[#0C1423] text-[11px] uppercase tracking-wider text-slate-400">
                      <th className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => handleSort('consumer_number')}
                          className="inline-flex items-center gap-1 hover:text-slate-200"
                        >
                          Consumer ID <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-4 py-3">Dataset</th>
                      <th className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => handleSort('average_consumption')}
                          className="inline-flex items-center gap-1 hover:text-slate-200"
                        >
                          Avg kWh <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => handleSort('total_consumption')}
                          className="inline-flex items-center gap-1 hover:text-slate-200"
                        >
                          Total kWh <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-4 py-3">Latest Classification</th>
                      <th className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => handleSort('anomaly_score')}
                          className="inline-flex items-center gap-1 hover:text-slate-200"
                        >
                          Score / Risk <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-4 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {consumers.map((c) => (
                      <tr key={c.id} className="transition-colors hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-100">
                          {c.consumer_number}
                        </td>
                        <td className="px-4 py-3 text-slate-300">{c.dataset_name}</td>
                        <td className="px-4 py-3 font-mono text-slate-200">
                          {c.average_consumption != null ? c.average_consumption.toFixed(2) : '—'}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-300">
                          {c.total_consumption != null ? formatNumber(Math.round(c.total_consumption)) : '—'}
                        </td>
                        <td className="px-4 py-3">
                          {c.predicted_label ? (
                            <StatusBadge
                              status={
                                c.predicted_label === 'suspicious_requires_review'
                                  ? 'Suspicious'
                                  : 'Normal'
                              }
                            />
                          ) : (
                            <span className="text-slate-500">Not scored</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {c.risk_level ? (
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold capitalize',
                                RISK_PILL[c.risk_level] ?? '',
                              )}
                            >
                              {c.risk_level}
                              {c.anomaly_score != null ? ` (${c.anomaly_score.toFixed(3)})` : ''}
                            </span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleInspectConsumer(c.id, 'consumption')}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-[#0A111F] px-2.5 py-1 text-[11px] text-cyan-300 hover:border-cyan-500/40"
                            >
                              <BarChart3 className="h-3 w-3" /> Curve
                            </button>
                            <button
                              type="button"
                              onClick={() => handleInspectConsumer(c.id, 'details')}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-[#0A111F] px-2.5 py-1 text-[11px] text-blue-300 hover:border-blue-500/40"
                            >
                              <Eye className="h-3 w-3" /> Details
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="px-4 pb-4">
                <Pagination
                  currentPage={page}
                  totalPages={Math.max(1, Math.ceil(totalConsumers / pageSize))}
                  totalItems={totalConsumers}
                  pageSize={pageSize}
                  onPageChange={setPage}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'consumption' && (
        <div className="space-y-6">
          <div className="vg-card flex flex-wrap items-center justify-between gap-4 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs font-medium text-slate-300">Selected Consumer:</label>
              <select
                value={selectedConsumerId}
                onChange={(e) => setSelectedConsumerId(e.target.value)}
                className="h-9 min-w-[240px] rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                {consumers.length === 0 && <option value="">No consumers available</option>}
                {consumers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.consumer_number} ({c.dataset_name})
                  </option>
                ))}
              </select>
            </div>
            <div className="inline-flex rounded-lg border border-slate-700/70 bg-[#0A111F] p-0.5">
              {(['daily', 'weekly', 'monthly'] as SeriesGranularity[]).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGranularity(g)}
                  className={cn(
                    'rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors',
                    granularity === g ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200',
                  )}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>

          {seriesLoading && (
            <LoadingState message="Extracting historical consumption series from CSV (first load caches the dataset)..." />
          )}
          {!seriesLoading && seriesError && (
            <ErrorState
              title="Consumption curve unavailable"
              message={seriesError}
              onRetry={() => void loadSelectedSeries(selectedConsumerId)}
            />
          )}
          {!seriesLoading && !seriesError && !series && (
            <EmptyState
              title="Select a processed consumer"
              description="Choose a consumer from the Consumer List tab to view historical daily, weekly, and monthly consumption trends."
            />
          )}
          {!seriesLoading && !seriesError && series && (
            <>
              <ChartCard
                title={`Historical Consumption (${granularity}) — ${series.consumer_number}`}
                subtitle={series.source_note}
              >
                {chartSeries.length === 0 ? (
                  <EmptyState
                    title={`Insufficient columns for ${granularity} aggregation`}
                    description="The uploaded CSV does not contain enough time-window columns for this granularity."
                  />
                ) : (
                  <div className="h-[320px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      {granularity === 'daily' ? (
                        <LineChart data={chartSeries} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                          <XAxis dataKey="period" stroke="#64748B" fontSize={10} tickLine={false} />
                          <YAxis stroke="#64748B" fontSize={11} tickLine={false} />
                          <Tooltip content={<ChartTooltip valueSuffix=" kWh" />} />
                          <Line
                            type="monotone"
                            dataKey="baseline_kwh"
                            name="Consumer Mean Baseline"
                            stroke="#06B6D4"
                            strokeWidth={1.8}
                            strokeDasharray="4 4"
                            dot={false}
                          />
                          <Line
                            type="monotone"
                            dataKey="kwh"
                            name="Recorded Daily kWh"
                            stroke="#3B82F6"
                            strokeWidth={2.2}
                            dot={false}
                            connectNulls={false}
                          />
                        </LineChart>
                      ) : (
                        <BarChart data={chartSeries} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                          <XAxis dataKey="period" stroke="#64748B" fontSize={11} tickLine={false} />
                          <YAxis stroke="#64748B" fontSize={11} tickLine={false} />
                          <Tooltip content={<ChartTooltip valueSuffix=" kWh" />} />
                          <Bar dataKey="avg_kwh" name="Window Avg kWh" fill="#3B82F6" radius={[5, 5, 0, 0]} />
                        </BarChart>
                      )}
                    </ResponsiveContainer>
                  </div>
                )}
              </ChartCard>
            </>
          )}
        </div>
      )}

      {activeTab === 'details' && (
        <div className="space-y-6">
          {detailLoading && <LoadingState message="Loading consumer dossier & detection history..." />}
          {!detailLoading && detailError && (
            <ErrorState
              title="Unable to load consumer details"
              message={detailError}
              onRetry={() => void loadSelectedDetail(selectedConsumerId)}
            />
          )}
          {!detailLoading && !detailError && !detail && (
            <EmptyState
              title="No consumer selected"
              description="Select any consumer from the Consumer List tab to inspect statistics, location verification status, and past ML detections."
            />
          )}
          {!detailLoading && !detailError && detail && (
            <>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard
                  title="Consumer ID"
                  value={detail.consumer_number}
                  subtitle={detail.dataset_name}
                  icon={<Activity className="h-5 w-5" />}
                  accentColor="blue"
                />
                <StatCard
                  title="Average Daily kWh"
                  value={detail.average_consumption != null ? `${detail.average_consumption.toFixed(2)} kWh` : '—'}
                  subtitle={`Min ${detail.minimum_consumption?.toFixed(2) ?? '0'} · Max ${detail.maximum_consumption?.toFixed(2) ?? '0'}`}
                  icon={<TrendingUp className="h-5 w-5" />}
                  accentColor="cyan"
                />
                <StatCard
                  title="Missing Readings"
                  value={formatNumber(detail.missing_values_count)}
                  subtitle={`Total recorded: ${formatNumber(Math.round(detail.total_consumption ?? 0))} kWh`}
                  icon={<AlertCircle className="h-5 w-5" />}
                  accentColor="amber"
                />
                <StatCard
                  title="Dataset Label (FLAG)"
                  value={detail.theft_flag === 1 ? 'Flagged (1)' : detail.theft_flag === 0 ? 'Normal (0)' : 'Unlabelled'}
                  subtitle="Historical ground-truth label if supplied in CSV"
                  icon={
                    detail.theft_flag === 1 ? (
                      <ShieldAlert className="h-5 w-5" />
                    ) : (
                      <CheckCircle2 className="h-5 w-5" />
                    )
                  }
                  accentColor={detail.theft_flag === 1 ? 'red' : 'emerald'}
                />
              </div>

              <div className="vg-card p-5">
                <h3 className="text-sm font-semibold text-slate-100">Geographic Mapping Status</h3>
                {detail.location ? (
                  <p className="mt-2 text-xs text-slate-300">
                    Coordinates:{' '}
                    <span className="font-mono text-cyan-300">
                      {detail.location.latitude.toFixed(6)}, {detail.location.longitude.toFixed(6)}
                    </span>{' '}
                    · Region: {detail.location.region || 'Unassigned'} · Source:{' '}
                    <span className="font-mono">{detail.location.location_source}</span> (
                    {detail.location.verification_status})
                  </p>
                ) : (
                  <p className="mt-2 text-xs text-slate-400">
                    No geographic coordinates assigned. Standard SGCC datasets do not contain genuine consumer GPS coordinates.
                  </p>
                )}
              </div>

              <ChartCard
                title="Consumer AI Detection History"
                subtitle="Suspicious flags indicate unusual patterns requiring investigation, never automatic proof of theft."
              >
                {detail.detection_history.length === 0 ? (
                  <EmptyState
                    title="No AI detections run on this consumer yet"
                    description="Run AI Detection on this consumer's dataset to generate anomaly scores and explainability factors."
                    action={
                      <Link to="/detection" className="vg-btn-primary">
                        Run AI Detection
                      </Link>
                    }
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                          <th className="py-2.5 pr-3">Algorithm</th>
                          <th className="py-2.5 pr-3">Anomaly Score</th>
                          <th className="py-2.5 pr-3">Risk Level</th>
                          <th className="py-2.5 pr-3">Prediction</th>
                          <th className="py-2.5 pr-3">Investigation</th>
                          <th className="py-2.5">Timestamp</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {detail.detection_history.map((h) => (
                          <tr key={h.id}>
                            <td className="py-2.5 pr-3 font-mono text-cyan-300">{h.algorithm}</td>
                            <td className="py-2.5 pr-3 font-mono text-slate-100">
                              {h.anomaly_score.toFixed(4)}
                            </td>
                            <td className="py-2.5 pr-3">
                              <span
                                className={cn(
                                  'rounded-md border px-2 py-0.5 text-[11px] font-semibold capitalize',
                                  RISK_PILL[h.risk_level] ?? '',
                                )}
                              >
                                {h.risk_level}
                              </span>
                            </td>
                            <td className="py-2.5 pr-3">
                              <StatusBadge
                                status={
                                  h.predicted_label === 'suspicious_requires_review'
                                    ? 'Suspicious'
                                    : 'Normal'
                                }
                              />
                            </td>
                            <td className="py-2.5 pr-3 capitalize text-slate-300">
                              {h.investigation_status.replace('_', ' ')}
                            </td>
                            <td className="py-2.5 font-mono text-slate-400">
                              {new Date(h.created_at).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </ChartCard>
            </>
          )}
        </div>
      )}
    </div>
  );
};
