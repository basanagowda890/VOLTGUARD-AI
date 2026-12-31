import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  ClipboardPlus,
  Database,
  Info,
  Play,
  RefreshCw,
  Sliders,
  Sparkles,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/PageHeader';
import { Tabs } from '@/components/common/Tabs';
import { ChartCard } from '@/components/common/ChartCard';
import { StatusBadge } from '@/components/common/StatusBadge';
import { SearchInput } from '@/components/common/SearchInput';
import { Pagination } from '@/components/common/Pagination';
import { LoadingState } from '@/components/common/LoadingState';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { useAuth } from '@/context/AuthContext';
import { useAppState } from '@/context/AppStateContext';
import {
  AlgorithmDescriptorDTO,
  DetectionAlgorithmId,
  DetectionResultItemDTO,
  DetectionRunItemDTO,
  detectionService,
  TrainedModelVersionDTO,
} from '@/services/detection.service';
import { investigationService } from '@/services/investigation.service';
import { cn } from '@/utils/cn';
import { formatNumber } from '@/utils/format';

type DetectionTab = 'run' | 'results' | 'explainability';

const RISK_PILL: Record<string, string> = {
  low: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  medium: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  high: 'border-orange-500/35 bg-orange-500/10 text-orange-300',
  critical: 'border-red-500/35 bg-red-500/10 text-red-400',
};

export const AIDetectionPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as DetectionTab) || 'run';
  const [activeTab, setActiveTab] = useState<DetectionTab>(
    ['run', 'results', 'explainability'].includes(initialTab) ? initialTab : 'run',
  );

  const { user } = useAuth();
  const { datasets, activeDatasetId, refreshWorkspace } = useAppState();
  const canRunDetection = user?.backendRole === 'admin' || user?.backendRole === 'analyst';
  const canCreateInvestigation =
    user?.backendRole === 'admin' ||
    user?.backendRole === 'analyst' ||
    user?.backendRole === 'investigator';

  // Run Config state
  const [executionMode, setExecutionMode] = useState<'predict_saved' | 'train_new'>('train_new');
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');
  const [algorithms, setAlgorithms] = useState<AlgorithmDescriptorDTO[]>([]);
  const [savedModels, setSavedModels] = useState<TrainedModelVersionDTO[]>([]);
  const [artifactFiles, setArtifactFiles] = useState<string[]>([]);
  const [selectedModelVersionId, setSelectedModelVersionId] = useState<string>('');
  const [algorithm, setAlgorithm] = useState<DetectionAlgorithmId>('isolation_forest');
  const [contamination, setContamination] = useState(0.08);
  const [nEstimators, setNEstimators] = useState(150);
  const [nNeighbors, setNNeighbors] = useState(20);
  const [noveltyMode, setNoveltyMode] = useState(true);
  const [testSize, setTestSize] = useState(0.2);
  const [riskThreshold, setRiskThreshold] = useState(0.65);

  const [isRunning, setIsRunning] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [runError, setRunError] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [latestRun, setLatestRun] = useState<DetectionRunItemDTO | null>(null);
  const [runs, setRuns] = useState<DetectionRunItemDTO[]>([]);

  // Results state
  const [results, setResults] = useState<DetectionResultItemDTO[]>([]);
  const [resultsTotal, setResultsTotal] = useState(0);
  const [resultsLoading, setResultsLoading] = useState(false);
  const [resultsError, setResultsError] = useState<string | null>(null);
  const [filterRunId, setFilterRunId] = useState('');
  const [filterRisk, setFilterRisk] = useState('');
  const [filterLabel, setFilterLabel] = useState('');
  const [filterSearch, setFilterSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;

  // Explainability selection
  const [explainedResult, setExplainedResult] = useState<DetectionResultItemDTO | null>(null);
  const [creatingCaseId, setCreatingCaseId] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedDatasetId && datasets.length > 0) {
      const preferredActive = datasets.find(
        (d) => d.id === activeDatasetId && d.status === 'completed',
      );
      const completed = preferredActive ?? datasets.find((d) => d.status === 'completed');
      setSelectedDatasetId((completed ?? datasets[0]).id);
    }
  }, [activeDatasetId, datasets, selectedDatasetId]);

  const sortedDatasets = [...datasets].sort((a, b) => {
    if (a.status === 'completed' && b.status !== 'completed') return -1;
    if (a.status !== 'completed' && b.status === 'completed') return 1;
    return 0;
  });
  const selectedDatasetObj = datasets.find((d) => d.id === selectedDatasetId) ?? null;
  const isSelectedDatasetReady = selectedDatasetObj?.status === 'completed';

  const loadModelsAndRuns = useCallback(async () => {
    setCatalogError(null);
    try {
      const [cat, runsRes] = await Promise.all([
        detectionService.listModels(),
        detectionService.listRuns({ limit: 20, offset: 0 }),
      ]);
      setAlgorithms(cat.supported_algorithms);
      setSavedModels(cat.model_versions);
      setArtifactFiles(cat.artifact_files);
      const reusable = cat.model_versions.filter(
        (m) =>
          Boolean(m.model_file_path && cat.artifact_files.includes(m.model_file_path)) &&
          !(m.algorithm === 'local_outlier_factor' && m.hyperparameters?.novelty === false),
      );
      if (reusable.length > 0) {
        setSelectedModelVersionId((prev) =>
          prev && reusable.some((m) => m.id === prev) ? prev : reusable[0].id,
        );
        setExecutionMode((prev) => (prev === 'train_new' ? 'predict_saved' : prev));
      }
      setRuns(runsRes.items);
    } catch (err) {
      setCatalogError(
        err instanceof Error ? err.message : 'Unable to load saved models and detection run history.',
      );
    }
  }, []);

  const loadResults = useCallback(async () => {
    setResultsLoading(true);
    setResultsError(null);
    try {
      const data = await detectionService.listResults({
        limit: pageSize,
        offset: (page - 1) * pageSize,
        run_id: filterRunId || undefined,
        risk_level: filterRisk || undefined,
        predicted_label: filterLabel || undefined,
        search: filterSearch || undefined,
      });
      setResults(data.items);
      setResultsTotal(data.total);
      if (data.items.length > 0) {
        setExplainedResult((prev) => prev ?? data.items[0]);
      }
    } catch (err) {
      setResultsError(err instanceof Error ? err.message : 'Unable to fetch detection results.');
    } finally {
      setResultsLoading(false);
    }
  }, [filterLabel, filterRisk, filterRunId, filterSearch, page]);

  useEffect(() => {
    void refreshWorkspace();
    void loadModelsAndRuns();
    void loadResults();
  }, [loadModelsAndRuns, loadResults, refreshWorkspace]);

  // Live elapsed timer while inference/training request is in flight
  useEffect(() => {
    if (!isRunning) {
      setElapsedSeconds(0);
      return undefined;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  // Poll run history if another tab or background execution is actively running
  const hasRunningJobs = runs.some((r) => r.status === 'running');
  useEffect(() => {
    if (!hasRunningJobs) return undefined;
    const interval = window.setInterval(() => {
      void loadModelsAndRuns();
      void loadResults();
    }, 3000);
    return () => window.clearInterval(interval);
  }, [hasRunningJobs, loadModelsAndRuns, loadResults]);

  const handleTabChange = (t: string) => {
    const typed = t as DetectionTab;
    setActiveTab(typed);
    setSearchParams({ tab: typed });
  };

  const handleStartDetection = async () => {
    if (isRunning) return;
    if (!selectedDatasetId) {
      setRunError('Please upload and process a dataset first.');
      return;
    }
    if (executionMode === 'predict_saved' && !selectedModelVersionId) {
      setRunError('Please select a saved trained model version first.');
      return;
    }
    setIsRunning(true);
    setRunError(null);
    try {
      const run =
        executionMode === 'predict_saved'
          ? await detectionService.predictWithSavedModel({
              dataset_id: selectedDatasetId,
              model_version_id: selectedModelVersionId,
              risk_threshold: riskThreshold,
            })
          : await detectionService.runDetection({
              dataset_id: selectedDatasetId,
              algorithm,
              contamination,
              n_estimators: nEstimators,
              n_neighbors: nNeighbors,
              novelty: noveltyMode,
              test_size: testSize,
              risk_threshold: riskThreshold,
            });
      setLatestRun(run);
      const filterAlreadyMatches = filterRunId === run.id && page === 1;
      setFilterRunId(run.id);
      setPage(1);
      toast.success(
        `${executionMode === 'predict_saved' ? 'Saved-model inference' : 'Training & detection'} completed in ${run.execution_time?.toFixed(1) ?? '—'}s: flagged ${run.suspicious_consumers} of ${run.total_consumers} consumers.`,
      );
      await Promise.all([
        loadModelsAndRuns(),
        refreshWorkspace(),
        ...(filterAlreadyMatches ? [loadResults()] : []),
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI detection run failed.';
      setRunError(msg);
      toast.error(msg);
    } finally {
      setIsRunning(false);
    }
  };

  const handleOpenInvestigation = async (item: DetectionResultItemDTO) => {
    setCreatingCaseId(item.id);
    try {
      await investigationService.createInvestigation({
        detection_result_id: item.id,
        priority: item.risk_level,
        findings:
          item.explanation?.summary ??
          `ML anomaly flagged by ${item.algorithm} (score ${item.anomaly_score.toFixed(4)}).`,
      });
      toast.success(`Investigation opened for ${item.consumer_number}`);
      await loadResults();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not open investigation.');
    } finally {
      setCreatingCaseId(null);
    }
  };

  const selectedAlgoDescriptor = algorithms.find((a) => a.id === algorithm);
  const explanationFactors = explainedResult?.explanation?.top_features ?? [];
  const reusableSavedModels = savedModels.filter(
    (m) =>
      Boolean(m.model_file_path && artifactFiles.includes(m.model_file_path)) &&
      !(m.algorithm === 'local_outlier_factor' && m.hyperparameters?.novelty === false),
  );
  const selectedSavedModel =
    reusableSavedModels.find((m) => m.id === selectedModelVersionId) ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Theft Detection Centre"
        description="Execute genuine Scikit-learn & XGBoost models against processed SGCC datasets, inspect consumer risk scores, and review feature-level explanations."
        breadcrumbs={[{ label: 'AI Detection' }]}
        actions={
          <button
            type="button"
            onClick={() => {
              void loadModelsAndRuns();
              void loadResults();
            }}
            className="vg-btn-secondary"
          >
            <RefreshCw className="h-4 w-4 text-slate-300" />
            Refresh
          </button>
        }
      />

      <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/5 px-4 py-3 text-xs text-amber-200">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
        <span>
          <strong>Advisory Notice:</strong> Machine learning anomaly scores identify unusual historical
          electricity consumption patterns requiring human investigation. Flagged records do not prove
          electricity theft.
        </span>
      </div>

      <Tabs
        tabs={[
          { id: 'run', label: 'Run Detection' },
          { id: 'results', label: 'Detection Results', badge: resultsTotal },
          { id: 'explainability', label: 'Explainable AI' },
        ]}
        activeTab={activeTab}
        onChange={handleTabChange}
      />

      {activeTab === 'run' && (
        <div className="grid gap-6 xl:grid-cols-12">
          <ChartCard
            title="Configure & Execute Detection Pipeline"
            subtitle="Runs server-side feature extraction & ML scoring in FastAPI, storing results & high/critical alerts in PostgreSQL."
            className="xl:col-span-7"
          >
            {datasets.length === 0 ? (
              <EmptyState
                title="No uploaded datasets available"
                description="Upload and process an SGCC electricity CSV dataset before running AI detection."
                action={
                  <Link to="/dataset?tab=upload" className="vg-btn-primary">
                    <Database className="h-4 w-4" />
                    Upload & Process Dataset
                  </Link>
                }
              />
            ) : (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0A111F] p-2.5">
                  <div className="inline-flex rounded-lg border border-slate-700/70 bg-[#080D18] p-0.5">
                    <button
                      type="button"
                      onClick={() => setExecutionMode('predict_saved')}
                      disabled={reusableSavedModels.length === 0}
                      className={cn(
                        'rounded-md px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40',
                        executionMode === 'predict_saved'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:text-slate-200',
                      )}
                    >
                      Use Saved Trained Model ({reusableSavedModels.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setExecutionMode('train_new')}
                      className={cn(
                        'rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
                        executionMode === 'train_new'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:text-slate-200',
                      )}
                    >
                      Train & Fit New Model
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-400">
                    {executionMode === 'predict_saved'
                      ? 'Loads persisted .joblib artifact (no retraining)'
                      : 'Trains a new versioned .joblib artifact on selected cohort'}
                  </span>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      Processed Dataset Cohort
                    </label>
                    <select
                      value={selectedDatasetId}
                      onChange={(e) => {
                        setSelectedDatasetId(e.target.value);
                        setRunError(null);
                      }}
                      className="h-10 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                    >
                      {sortedDatasets.map((d) => (
                        <option key={d.id} value={d.id} disabled={d.status !== 'completed'}>
                          {d.name} ({d.status === 'completed' ? 'processed' : 'unprocessed — process first'} ·{' '}
                          {formatNumber(d.total_consumers)} consumers · {d.id.slice(0, 8)})
                        </option>
                      ))}
                    </select>
                  </div>

                  {executionMode === 'predict_saved' ? (
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">
                        Saved Trained Model (.joblib)
                      </label>
                      <select
                        value={selectedModelVersionId}
                        onChange={(e) => setSelectedModelVersionId(e.target.value)}
                        className="h-10 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                      >
                        {reusableSavedModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.model_name} ({m.version}) {m.is_active ? '★ Active' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">
                        Machine Learning Algorithm
                      </label>
                      <select
                        value={algorithm}
                        onChange={(e) => setAlgorithm(e.target.value as DetectionAlgorithmId)}
                        className="h-10 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="isolation_forest">Isolation Forest (Unsupervised)</option>
                        <option value="local_outlier_factor">Local Outlier Factor — LOF (Unsupervised)</option>
                        <option value="random_forest">Random Forest Classifier (Supervised FLAG)</option>
                        <option value="xgboost">XGBoost Classifier (Supervised FLAG)</option>
                      </select>
                    </div>
                  )}
                </div>

                {executionMode === 'predict_saved' && selectedSavedModel && (
                  <div className="rounded-lg border border-cyan-500/25 bg-cyan-500/[0.04] p-3 text-xs text-slate-300 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-cyan-300">
                        {selectedSavedModel.model_name} · {selectedSavedModel.version}
                      </span>
                      <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                        {selectedSavedModel.is_supervised ? 'Supervised Artifact' : 'Unsupervised Artifact'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Artifact: <span className="font-mono text-slate-200">{selectedSavedModel.model_file_path}</span> ·
                      Trained on: <span className="text-slate-200">{selectedSavedModel.training_dataset_name ?? selectedSavedModel.training_dataset_id ?? '—'}</span> ·
                      Features: <span className="font-mono text-slate-200">{selectedSavedModel.feature_columns?.length ?? 12}</span>
                    </p>
                  </div>
                )}

                {executionMode === 'train_new' && selectedAlgoDescriptor && (
                  <div className="rounded-lg border border-slate-800 bg-[#0A111F] p-3 text-xs text-slate-300">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-cyan-300">{selectedAlgoDescriptor.category}</span>
                      <span className="rounded border border-slate-700 px-2 py-0.5 text-[10px] text-slate-400">
                        {selectedAlgoDescriptor.requires_labels
                          ? 'Requires 2-class FLAG labels (0 & 1)'
                          : 'Works on unlabelled datasets'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-slate-400">{selectedAlgoDescriptor.description}</p>
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 flex items-center justify-between text-xs text-slate-300">
                      <span>Risk Flag Threshold</span>
                      <span className="font-mono text-cyan-300">{riskThreshold.toFixed(2)}</span>
                    </label>
                    <input
                      type="range"
                      min={0.25}
                      max={0.9}
                      step={0.05}
                      value={riskThreshold}
                      onChange={(e) => setRiskThreshold(Number(e.target.value))}
                      className="w-full accent-blue-500"
                    />
                  </div>

                  {executionMode === 'train_new' && (algorithm === 'isolation_forest' || algorithm === 'local_outlier_factor') && (
                    <div>
                      <label className="mb-1.5 flex items-center justify-between text-xs text-slate-300">
                        <span>Expected Outlier Contamination</span>
                        <span className="font-mono text-cyan-300">{(contamination * 100).toFixed(1)}%</span>
                      </label>
                      <input
                        type="range"
                        min={0.01}
                        max={0.35}
                        step={0.01}
                        value={contamination}
                        onChange={(e) => setContamination(Number(e.target.value))}
                        className="w-full accent-blue-500"
                      />
                    </div>
                  )}

                  {executionMode === 'train_new' && algorithm !== 'local_outlier_factor' && (
                    <div>
                      <label className="mb-1.5 block text-xs text-slate-300">
                        Estimators / Trees ({nEstimators})
                      </label>
                      <input
                        type="range"
                        min={50}
                        max={400}
                        step={25}
                        value={nEstimators}
                        onChange={(e) => setNEstimators(Number(e.target.value))}
                        className="w-full accent-blue-500"
                      />
                    </div>
                  )}

                  {executionMode === 'train_new' && algorithm === 'local_outlier_factor' && (
                    <>
                      <div>
                        <label className="mb-1.5 block text-xs text-slate-300">
                          Neighbors k ({nNeighbors})
                        </label>
                        <input
                          type="range"
                          min={3}
                          max={60}
                          step={1}
                          value={nNeighbors}
                          onChange={(e) => setNNeighbors(Number(e.target.value))}
                          className="w-full accent-blue-500"
                        />
                      </div>
                      <label className="flex items-center gap-2 text-xs text-slate-300">
                        <input
                          type="checkbox"
                          checked={noveltyMode}
                          onChange={(e) => setNoveltyMode(e.target.checked)}
                          className="rounded border-slate-600 bg-slate-900"
                        />
                        Enable Novelty Mode (fit reusable LOF detector)
                      </label>
                    </>
                  )}

                  {executionMode === 'train_new' && (algorithm === 'random_forest' || algorithm === 'xgboost') && (
                    <div>
                      <label className="mb-1.5 block text-xs text-slate-300">
                        Held-Out Test Split ({Math.round(testSize * 100)}%)
                      </label>
                      <input
                        type="range"
                        min={0.15}
                        max={0.4}
                        step={0.05}
                        value={testSize}
                        onChange={(e) => setTestSize(Number(e.target.value))}
                        className="w-full accent-blue-500"
                      />
                    </div>
                  )}
                </div>

                {selectedDatasetObj && !isSelectedDatasetReady && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
                    <span>
                      Selected dataset <strong>{selectedDatasetObj.name}</strong> has status{' '}
                      <span className="font-mono">{selectedDatasetObj.status}</span> and has not been
                      processed into consumer records yet.
                    </span>
                    <Link to="/dataset?tab=quality" className="font-semibold text-cyan-300 hover:underline">
                      Process in Dataset Management →
                    </Link>
                  </div>
                )}

                {(catalogError || runError) && (
                  <div className="rounded-lg border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">
                    {runError ?? catalogError}
                  </div>
                )}

                {isRunning && (
                  <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 text-xs text-blue-100">
                    <div className="flex items-center justify-between font-semibold">
                      <span className="inline-flex items-center gap-2">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin text-cyan-300" />
                        {executionMode === 'predict_saved'
                          ? 'Scoring dataset with saved .joblib model...'
                          : 'Training & scoring ML model...'}
                      </span>
                      <span className="font-mono text-cyan-300">{elapsedSeconds}s elapsed</span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-300">
                      First run extracts and caches 12 historical consumption features; subsequent saved-model runs reuse the cached feature matrix for faster scoring.
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Sliders className="h-3.5 w-3.5" />
                    Duplicate active runs for the same dataset & algorithm are locked server-side.
                  </span>
                  <button
                    type="button"
                    disabled={!canRunDetection || isRunning || !isSelectedDatasetReady}
                    onClick={() => void handleStartDetection()}
                    className="vg-btn-primary disabled:opacity-50"
                  >
                    <Play className="h-4 w-4" />
                    {isRunning
                      ? `Executing (${elapsedSeconds}s)...`
                      : executionMode === 'predict_saved'
                        ? 'Run Saved-Model Inference'
                        : 'Start AI Detection'}
                  </button>
                </div>
              </div>
            )}
          </ChartCard>

          <ChartCard
            title="Execution Summary & Run History"
            subtitle="Recent real ML runs executed in FastAPI"
            className="xl:col-span-5"
          >
            {latestRun && (
              <div className="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4 shrink-0" /> Run Completed ({latestRun.algorithm})
                  </span>
                  <span className="shrink-0 font-mono text-slate-300">
                    {latestRun.execution_time != null ? `${latestRun.execution_time.toFixed(2)}s` : ''}
                  </span>
                </div>
                <p className="mt-1.5 text-slate-200">
                  Flagged <strong>{formatNumber(latestRun.suspicious_consumers)}</strong> suspicious out of{' '}
                  <strong>{formatNumber(latestRun.total_consumers)}</strong> consumers. Early warnings generated:{' '}
                  <strong>{formatNumber(latestRun.warnings_generated ?? 0)}</strong>.
                </p>
                <button
                  type="button"
                  onClick={() => handleTabChange('results')}
                  className="mt-2.5 text-xs font-semibold text-cyan-300 hover:underline"
                >
                  Inspect Consumer Results →
                </button>
              </div>
            )}

            {runs.length === 0 ? (
              <EmptyState
                title="No detection runs yet"
                description="Run a detection model on the left to persist run history."
              />
            ) : (
              <div className="space-y-2.5">
                {runs.slice(0, 6).map((r) => {
                  const isSavedInference = r.summary?.mode === 'saved_model_inference';
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setFilterRunId(r.id);
                        setPage(1);
                        handleTabChange('results');
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0A111F] px-3 py-2.5 text-left text-xs transition-colors hover:border-slate-700"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate font-semibold text-slate-100">{r.dataset_name}</p>
                          <span className="shrink-0 rounded border border-slate-700/80 bg-slate-800/70 px-1.5 py-0.5 text-[10px] text-slate-300">
                            {isSavedInference ? 'Saved Model' : 'Trained'}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-cyan-300">
                          {r.algorithm} ·{' '}
                          {r.status === 'running'
                            ? 'Scoring consumers...'
                            : `${formatNumber(r.suspicious_consumers)}/${formatNumber(r.total_consumers)} flagged`}
                          {r.execution_time != null && r.status !== 'running'
                            ? ` · ${r.execution_time.toFixed(1)}s`
                            : ''}
                        </p>
                      </div>
                      <div className="shrink-0">
                        <StatusBadge status={r.status} />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </ChartCard>
        </div>
      )}

      {activeTab === 'results' && (
        <div className="space-y-4">
          <div className="vg-card p-4">
            <div className="grid gap-3 md:grid-cols-12">
              <div className="md:col-span-3">
                <SearchInput
                  value={filterSearch}
                  onChange={(v) => {
                    setFilterSearch(v);
                    setPage(1);
                  }}
                  placeholder="Search consumer ID..."
                />
              </div>
              <div className="md:col-span-4">
                <select
                  value={filterRunId}
                  onChange={(e) => {
                    setFilterRunId(e.target.value);
                    setPage(1);
                  }}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  <option value="">All Detection Runs</option>
                  {runs.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.dataset_name} — {r.algorithm} ({new Date(r.created_at).toLocaleDateString()})
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <select
                  value={filterRisk}
                  onChange={(e) => {
                    setFilterRisk(e.target.value);
                    setPage(1);
                  }}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  <option value="">All Risk Tiers</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
              <div className="md:col-span-3">
                <select
                  value={filterLabel}
                  onChange={(e) => {
                    setFilterLabel(e.target.value);
                    setPage(1);
                  }}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  <option value="">All Predictions</option>
                  <option value="suspicious_requires_review">Suspicious (Needs Review)</option>
                  <option value="normal">Normal Pattern</option>
                </select>
              </div>
            </div>
          </div>

          {resultsLoading && <LoadingState message="Loading AI detection results..." />}
          {!resultsLoading && resultsError && (
            <ErrorState title="Failed to fetch results" message={resultsError} onRetry={() => void loadResults()} />
          )}
          {!resultsLoading && !resultsError && results.length === 0 && (
            <EmptyState
              title="No detection results available"
              description="Run an ML model in the Run Detection tab to inspect consumer anomaly scores and risk tiers."
            />
          )}
          {!resultsLoading && !resultsError && results.length > 0 && (
            <div className="vg-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-[#0C1423] text-[11px] uppercase tracking-wider text-slate-400">
                      <th className="px-4 py-3">Consumer ID</th>
                      <th className="px-4 py-3">Algorithm</th>
                      <th className="px-4 py-3">Score</th>
                      <th className="px-4 py-3">Risk Level</th>
                      <th className="px-4 py-3">Predicted Label</th>
                      <th className="px-4 py-3">Investigation</th>
                      <th className="px-4 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {results.map((item) => (
                      <tr key={item.id} className="transition-colors hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-100">
                          {item.consumer_number}
                        </td>
                        <td className="px-4 py-3 font-mono text-cyan-300">
                          {item.algorithm} {item.model_version ? `(${item.model_version})` : ''}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-100">
                          {item.anomaly_score.toFixed(4)}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={cn(
                              'rounded-md border px-2 py-0.5 text-[11px] font-semibold capitalize',
                              RISK_PILL[item.risk_level] ?? '',
                            )}
                          >
                            {item.risk_level}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge
                            status={
                              item.predicted_label === 'suspicious_requires_review'
                                ? 'Suspicious'
                                : 'Normal'
                            }
                          />
                        </td>
                        <td className="px-4 py-3 capitalize text-slate-300">
                          {item.investigation_status.replace('_', ' ')}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setExplainedResult(item);
                                handleTabChange('explainability');
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-[#0A111F] px-2.5 py-1 text-[11px] text-cyan-300 hover:border-cyan-500/40"
                            >
                              <Sparkles className="h-3 w-3" /> Explain
                            </button>
                            {canCreateInvestigation &&
                              item.predicted_label === 'suspicious_requires_review' && (
                                <button
                                  type="button"
                                  disabled={creatingCaseId === item.id}
                                  onClick={() => void handleOpenInvestigation(item)}
                                  className="inline-flex items-center gap-1 rounded-md border border-blue-500/35 bg-blue-500/10 px-2.5 py-1 text-[11px] text-blue-300 hover:bg-blue-500/20 disabled:opacity-50"
                                >
                                  <ClipboardPlus className="h-3 w-3" />
                                  Investigate
                                </button>
                              )}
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
                  totalPages={Math.max(1, Math.ceil(resultsTotal / pageSize))}
                  totalItems={resultsTotal}
                  pageSize={pageSize}
                  onPageChange={setPage}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'explainability' && (
        <div className="space-y-6">
          {resultsLoading && !explainedResult && (
            <LoadingState message="Loading scored consumer predictions for explanation..." />
          )}
          {!resultsLoading && resultsError && !explainedResult && (
            <ErrorState
              title="Unable to load detection results for Explainable AI"
              message={resultsError}
              onRetry={() => void loadResults()}
            />
          )}
          {!resultsLoading && !resultsError && !explainedResult && (
            <EmptyState
              title="No consumer prediction selected for explanation"
              description="Select a scored consumer from the Detection Results tab to inspect feature Z-scores and decision rationale."
              action={
                <button
                  type="button"
                  onClick={() => handleTabChange('results')}
                  className="vg-btn-primary"
                >
                  Open Detection Results
                </button>
              }
            />
          )}
          {explainedResult && (
            <>
              {results.length > 1 && (
                <div className="vg-card flex flex-wrap items-center justify-between gap-3 p-4">
                  <span className="text-xs font-medium text-slate-300">
                    Explained Consumer Prediction:
                  </span>
                  <select
                    value={explainedResult.id}
                    onChange={(e) => {
                      const picked = results.find((r) => r.id === e.target.value);
                      if (picked) setExplainedResult(picked);
                    }}
                    className="h-9 min-w-[260px] rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    {results.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.consumer_number} — {r.algorithm} (score {r.anomaly_score.toFixed(4)} · {r.risk_level})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            <div className="grid gap-6 xl:grid-cols-12">
              <ChartCard
                title={`Feature Contribution Breakdown — ${explainedResult.consumer_number}`}
                subtitle="Feature importance / cohort Z-score deviation driving this prediction"
                className="xl:col-span-7"
              >
                {explanationFactors.length === 0 ? (
                  <EmptyState
                    title="No feature attribution payload"
                    description="Feature factors were not recorded for this run."
                  />
                ) : (
                  <div className="h-[310px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={explanationFactors}
                        layout="vertical"
                        margin={{ top: 8, right: 20, left: 10, bottom: 8 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                        <XAxis type="number" stroke="#64748B" fontSize={11} />
                        <YAxis
                          type="category"
                          dataKey="label"
                          width={175}
                          stroke="#94A3B8"
                          fontSize={11}
                        />
                        <Tooltip content={<ChartTooltip />} />
                        <Bar dataKey="importance" name="Deviation Importance" radius={[0, 5, 5, 0]}>
                          {explanationFactors.map((entry) => (
                            <Cell
                              key={entry.feature}
                              fill={entry.direction === 'Increases Suspicion' ? '#EF4444' : '#3B82F6'}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </ChartCard>

              <ChartCard
                title="Explainable AI Decision Summary"
                subtitle={`Algorithm: ${explainedResult.algorithm} · Score: ${explainedResult.anomaly_score.toFixed(4)}`}
                className="xl:col-span-5"
              >
                <div className="space-y-4 text-xs">
                  <div className="rounded-lg border border-slate-800 bg-[#0A111F] p-3.5 leading-relaxed text-slate-200">
                    <div className="mb-2 flex items-center gap-2 text-cyan-300">
                      <Brain className="h-4 w-4" />
                      <span className="font-semibold">Model Advisory Narrative</span>
                    </div>
                    {explainedResult.explanation?.summary ?? 'No explanation summary recorded.'}
                  </div>

                  <div className="space-y-2">
                    <h4 className="font-semibold text-slate-200">Contributing Observations</h4>
                    {explanationFactors.map((f) => (
                      <div
                        key={f.feature}
                        className="rounded-lg border border-slate-800/80 bg-[#0C1423] p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-slate-100">{f.label}</span>
                          <span className="font-mono text-[11px] text-cyan-300">
                            z = {f.z_score.toFixed(2)}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-400">{f.explanation}</p>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-start gap-2 rounded-lg border border-blue-500/20 bg-blue-500/5 p-3 text-[11px] text-slate-300">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-400" />
                    <span>
                      Suspicious findings reflect statistical departure from historical cohort patterns and
                      must be audited by field investigators before taking utility action.
                    </span>
                  </div>
                </div>
              </ChartCard>
            </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
