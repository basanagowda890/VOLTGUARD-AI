import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Columns3,
  CopyX,
  Database,
  Download,
  FileSpreadsheet,
  FileWarning,
  Play,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/PageHeader';
import { Tabs } from '@/components/common/Tabs';
import { FileUploader } from '@/components/common/FileUploader';
import { StatCard } from '@/components/common/StatCard';
import { ChartCard } from '@/components/common/ChartCard';
import { StatusBadge } from '@/components/common/StatusBadge';
import { SearchInput } from '@/components/common/SearchInput';
import { LoadingState } from '@/components/common/LoadingState';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { ConfirmationDialog } from '@/components/common/ConfirmationDialog';
import { Pagination } from '@/components/common/Pagination';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { useAuth } from '@/context/AuthContext';
import { useAppState } from '@/context/AppStateContext';
import {
  DatasetConsumerDTO,
  DatasetDetailDTO,
  datasetService,
  DatasetSummaryDTO,
  DuplicateStrategy,
  InvalidNumericStrategy,
  MissingValueStrategy,
  NegativeValueStrategy,
} from '@/services/dataset.service';
import { exportRowsToCsv } from '@/utils/csv';
import { formatBytes, formatNumber } from '@/utils/format';

type DatasetTab = 'upload' | 'view' | 'quality';
type UploadLifecycleStage =
  | 'idle'
  | 'uploading'
  | 'uploaded'
  | 'validating'
  | 'processing'
  | 'completed'
  | 'failed';

const MAX_UPLOAD_MB = 500;
const MAX_UPLOAD_BYTES = 524288000; // 500 * 1024 * 1024 bytes

export const DatasetPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as DatasetTab) || 'upload';
  const [activeTab, setActiveTab] = useState<DatasetTab>(
    ['upload', 'view', 'quality'].includes(initialTab) ? initialTab : 'upload',
  );

  const { user } = useAuth();
  const { addActivityLog, refreshWorkspace } = useAppState();
  const canMutateDatasets =
    user?.backendRole === 'admin' || user?.backendRole === 'analyst';
  const canDeleteDatasets = user?.backendRole === 'admin';

  // Dataset list & selected dataset detail (backed by FastAPI + PostgreSQL)
  const [datasets, setDatasets] = useState<DatasetSummaryDTO[]>([]);
  const [datasetsTotal, setDatasetsTotal] = useState(0);
  const [datasetsLoading, setDatasetsLoading] = useState(true);
  const [datasetsError, setDatasetsError] = useState<string | null>(null);

  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<DatasetDetailDTO | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // TAB 1: UPLOAD CSV state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [datasetTitle, setDatasetTitle] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [lifecycleStage, setLifecycleStage] = useState<UploadLifecycleStage>('idle');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatusText, setUploadStatusText] = useState<string>('Ready for CSV upload');
  const [autoProcessOnUpload, setAutoProcessOnUpload] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<DatasetSummaryDTO | null>(null);
  const [deleting, setDeleting] = useState(false);

  const isUploading = lifecycleStage === 'uploading';
  const isLifecycleBusy =
    lifecycleStage === 'uploading' ||
    lifecycleStage === 'validating' ||
    lifecycleStage === 'processing';

  // TAB 2: VIEW CONSUMERS state (server-side paginated)
  const [consumers, setConsumers] = useState<DatasetConsumerDTO[]>([]);
  const [consumersTotal, setConsumersTotal] = useState(0);
  const [consumersPage, setConsumersPage] = useState(1);
  const consumersPageSize = 20;
  const [consumersLoading, setConsumersLoading] = useState(false);
  const [consumersError, setConsumersError] = useState<string | null>(null);
  const [consumerSearch, setConsumerSearch] = useState('');
  const [flagFilter, setFlagFilter] = useState<'all' | '0' | '1'>('all');

  // TAB 3: DATA QUALITY & PREPROCESSING state
  const [missingStrategy, setMissingStrategy] = useState<MissingValueStrategy>('keep');
  const [duplicateStrategy, setDuplicateStrategy] =
    useState<DuplicateStrategy>('keep_first_consumer');
  const [negativeStrategy, setNegativeStrategy] =
    useState<NegativeValueStrategy>('flag_only');
  const [invalidNumericStrategy, setInvalidNumericStrategy] =
    useState<InvalidNumericStrategy>('set_missing');
  const [mapConsCol, setMapConsCol] = useState('');
  const [mapFlagCol, setMapFlagCol] = useState('');

  const [actionBusy, setActionBusy] = useState<null | 'validate' | 'preprocess' | 'process'>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmProcessOpen, setConfirmProcessOpen] = useState(false);

  useEffect(() => {
    const t = searchParams.get('tab') as DatasetTab | null;
    if (t && ['upload', 'view', 'quality'].includes(t) && t !== activeTab) {
      setActiveTab(t);
    }
  }, [searchParams, activeTab]);

  const handleTabChange = (tabId: string) => {
    setActiveTab(tabId as DatasetTab);
    setSearchParams({ tab: tabId });
  };

  const loadDatasets = useCallback(async (preferId?: string) => {
    setDatasetsLoading(true);
    setDatasetsError(null);
    try {
      const res = await datasetService.listDatasets({ limit: 50, offset: 0 });
      setDatasets(res.items);
      setDatasetsTotal(res.total);
      setSelectedDatasetId((prev) => {
        if (preferId && res.items.some((d) => d.id === preferId)) return preferId;
        if (prev && res.items.some((d) => d.id === prev)) return prev;
        const completed = res.items.find((d) => d.status === 'completed');
        return (completed ?? res.items[0])?.id ?? null;
      });
    } catch (error) {
      setDatasetsError(
        error instanceof Error ? error.message : 'Unable to load datasets from FastAPI backend.',
      );
    } finally {
      setDatasetsLoading(false);
    }
  }, []);

  const loadDatasetDetail = useCallback(async (datasetId: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const detail = await datasetService.getDataset(datasetId);
      setSelectedDetail(detail);
      const cfg = detail.preprocessing_config;
      if (cfg?.missing_value_strategy) setMissingStrategy(cfg.missing_value_strategy);
      if (cfg?.duplicate_strategy) setDuplicateStrategy(cfg.duplicate_strategy);
      if (cfg?.negative_value_strategy) setNegativeStrategy(cfg.negative_value_strategy);
      if (cfg?.invalid_numeric_strategy) setInvalidNumericStrategy(cfg.invalid_numeric_strategy);
      setMapConsCol(cfg?.column_mapping?.consumer_id_column ?? '');
      setMapFlagCol(cfg?.column_mapping?.flag_column ?? '');
    } catch (error) {
      setDetailError(
        error instanceof Error ? error.message : 'Failed to load dataset details.',
      );
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const loadConsumers = useCallback(async () => {
    if (!selectedDatasetId) return;
    setConsumersLoading(true);
    setConsumersError(null);
    try {
      const res = await datasetService.listConsumers(selectedDatasetId, {
        limit: consumersPageSize,
        offset: (consumersPage - 1) * consumersPageSize,
        search: consumerSearch.trim() || undefined,
        theftFlag: flagFilter === 'all' ? null : (Number(flagFilter) as 0 | 1),
      });
      setConsumers(res.items);
      setConsumersTotal(res.total);
    } catch (error) {
      setConsumersError(
        error instanceof Error ? error.message : 'Unable to fetch processed consumers.',
      );
    } finally {
      setConsumersLoading(false);
    }
  }, [selectedDatasetId, consumersPage, consumerSearch, flagFilter]);

  useEffect(() => {
    void loadDatasets();
  }, [loadDatasets]);

  useEffect(() => {
    if (selectedDatasetId) {
      setConsumersPage(1);
      void loadDatasetDetail(selectedDatasetId);
    } else {
      setSelectedDetail(null);
    }
  }, [selectedDatasetId, loadDatasetDetail]);

  useEffect(() => {
    if (activeTab === 'view' && selectedDatasetId) {
      void loadConsumers();
    }
  }, [activeTab, selectedDatasetId, loadConsumers]);

  const handleFileSelected = (file: File) => {
    setUploadError(null);
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setUploadError('Invalid file extension. Only .csv consumption datasets are accepted.');
      setUploadStatusText('Validation failed');
      toast.error('Invalid file extension — select a .csv file');
      return;
    }
    if (file.size === 0) {
      setUploadError('Selected CSV file is empty (0 bytes).');
      setUploadStatusText('Validation failed');
      toast.error('Cannot upload an empty CSV file');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError(
        `File (${formatBytes(file.size)}) exceeds the maximum upload size of ${MAX_UPLOAD_MB} MB (${MAX_UPLOAD_BYTES.toLocaleString()} bytes).`,
      );
      setUploadStatusText('Validation failed');
      toast.error(`CSV exceeds ${MAX_UPLOAD_MB} MB upload limit`);
      return;
    }
    setSelectedFile(file);
    setUploadProgress(0);
    setLifecycleStage('idle');
    setUploadStatusText('File ready — click Upload CSV');
    if (!datasetTitle) {
      setDatasetTitle(file.name.replace(/\.csv$/i, '').replace(/[_-]/g, ' '));
    }
  };

  const handleRemoveFile = () => {
    if (isUploading) return;
    setSelectedFile(null);
    setUploadError(null);
    setUploadProgress(0);
    setLifecycleStage('idle');
    setUploadStatusText('Ready for CSV upload');
  };

  const handleUploadSubmit = async () => {
    if (isLifecycleBusy) return;
    if (!selectedFile) {
      setUploadError('Select a CSV file before uploading.');
      setLifecycleStage('failed');
      return;
    }
    if (selectedFile.size > MAX_UPLOAD_BYTES) {
      setUploadError(
        `File exceeds maximum upload size of ${MAX_UPLOAD_MB} MB (${MAX_UPLOAD_BYTES.toLocaleString()} bytes).`,
      );
      setLifecycleStage('failed');
      return;
    }

    setLifecycleStage('uploading');
    setUploadError(null);
    setUploadProgress(0);
    setUploadStatusText('Uploading CSV bytes to FastAPI & private Supabase Storage...');

    let uploaded: DatasetDetailDTO;
    try {
      uploaded = await datasetService.uploadDatasetForm(
        selectedFile,
        datasetTitle,
        (pct) => {
          setUploadProgress(pct);
          if (pct >= 100) {
            setUploadStatusText('Transfer 100% — saving file in private storage & PostgreSQL...');
          }
        },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Dataset upload failed.';
      setUploadError(message);
      setLifecycleStage('failed');
      setUploadStatusText('Upload failed — ready to retry');
      setUploadProgress(0);
      toast.error(message);
      return;
    }

    // Upload completed cleanly — release upload lock immediately and mark state as 'uploaded'
    setUploadProgress(100);
    setLifecycleStage('uploaded');
    setUploadStatusText('Upload complete (100%) — running SGCC quality validation...');
    setSelectedDetail(uploaded);
    setSelectedDatasetId(uploaded.id);
    addActivityLog({
      actor: user?.fullName ?? 'Operator',
      category: 'Dataset',
      action: `Uploaded CSV (${formatBytes(uploaded.file_size)})`,
      target: uploaded.original_filename,
      status: 'Success',
      ipOrSource: 'FastAPI + Private Storage',
    });
    toast.success('CSV uploaded to private storage. Starting SGCC validation...');
    void loadDatasets(uploaded.id);

    // Run full row-level validation as a distinct stage (never stalls as "Uploading...")
    setLifecycleStage('validating');
    try {
      await datasetService.validateDataset(uploaded.id);
      await loadDatasets(uploaded.id);
      await loadDatasetDetail(uploaded.id);
      void refreshWorkspace();
      toast.success('SGCC dataset validation completed');

      if (autoProcessOnUpload) {
        setLifecycleStage('processing');
        setUploadStatusText(
          'Ingesting validated consumer records into PostgreSQL (preserving missing values)...',
        );
        const procRes = await datasetService.processDataset(uploaded.id, {
          missing_value_strategy: 'keep',
          duplicate_strategy: 'keep_first_consumer',
          negative_value_strategy: 'flag_only',
          invalid_numeric_strategy: 'set_missing',
          batch_size: 1000,
        });
        await loadDatasets(uploaded.id);
        await loadDatasetDetail(uploaded.id);
        void refreshWorkspace();
        setLifecycleStage('completed');
        setSelectedFile(null);
        setDatasetTitle('');
        setUploadStatusText(
          `Completed — ${procRes.processed_consumers.toLocaleString()} consumers ingested and ready across all pages`,
        );
        toast.success(procRes.message);
      } else {
        setLifecycleStage('uploaded');
        setSelectedFile(null);
        setDatasetTitle('');
        setUploadStatusText('Uploaded & validated — click Process Consumers when ready');
      }
    } catch (valErr) {
      const valMessage =
        valErr instanceof Error
          ? valErr.message
          : 'File uploaded, but validation/processing encountered an issue.';
      setUploadError(valMessage);
      setLifecycleStage('failed');
      setUploadStatusText('Uploaded to storage; validation or processing failed (retry below)');
      await loadDatasets(uploaded.id);
      await loadDatasetDetail(uploaded.id);
      void refreshWorkspace();
      toast.error(valMessage);
    }
  };

  const currentPreprocessingPayload = useMemo(
    () => ({
      missing_value_strategy: missingStrategy,
      duplicate_strategy: duplicateStrategy,
      negative_value_strategy: negativeStrategy,
      invalid_numeric_strategy: invalidNumericStrategy,
      column_mapping:
        mapConsCol.trim() || mapFlagCol.trim()
          ? {
              consumer_id_column: mapConsCol.trim() || null,
              flag_column: mapFlagCol.trim() || null,
            }
          : null,
    }),
    [missingStrategy, duplicateStrategy, negativeStrategy, invalidNumericStrategy, mapConsCol, mapFlagCol],
  );

  const handleValidateDataset = async () => {
    if (!selectedDatasetId) return;
    setActionBusy('validate');
    setLifecycleStage('validating');
    setActionError(null);
    setUploadError(null);
    try {
      await datasetService.validateDataset(
        selectedDatasetId,
        currentPreprocessingPayload.column_mapping,
      );
      await loadDatasets(selectedDatasetId);
      await loadDatasetDetail(selectedDatasetId);
      setLifecycleStage('uploaded');
      setUploadStatusText('Validation complete — ready to process consumers');
      toast.success('SGCC dataset validation refreshed');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Validation failed.';
      setActionError(message);
      setLifecycleStage('failed');
      await loadDatasets(selectedDatasetId);
      await loadDatasetDetail(selectedDatasetId);
      toast.error(message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleSavePreprocessing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDatasetId) return;
    setActionBusy('preprocess');
    setActionError(null);
    try {
      const updated = await datasetService.configurePreprocessing(
        selectedDatasetId,
        currentPreprocessingPayload,
      );
      setSelectedDetail(updated);
      toast.success('Preprocessing configuration saved & previewed');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Preprocessing configuration failed.';
      setActionError(message);
      toast.error(message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleExecuteProcess = async () => {
    if (!selectedDatasetId) return;
    setConfirmProcessOpen(false);
    setActionBusy('process');
    setLifecycleStage('processing');
    setActionError(null);
    try {
      const result = await datasetService.processDataset(
        selectedDatasetId,
        currentPreprocessingPayload,
      );
      await loadDatasets(selectedDatasetId);
      await loadDatasetDetail(selectedDatasetId);
      if (activeTab === 'view') {
        await loadConsumers();
      }
      setLifecycleStage('completed');
      setUploadStatusText(`Processing complete (${result.processed_consumers.toLocaleString()} consumers stored)`);
      addActivityLog({
        actor: user?.fullName ?? 'Operator',
        category: 'Dataset',
        action: `Processed ${result.processed_consumers.toLocaleString()} consumers in ${result.total_processing_time_sec}s`,
        target: selectedDetail?.original_filename ?? selectedDatasetId,
        status: 'Success',
        ipOrSource: 'PostgreSQL Batch Ingestion',
      });
      toast.success(result.message);
      void refreshWorkspace();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Dataset processing failed.';
      setActionError(message);
      setLifecycleStage('failed');
      await loadDatasets(selectedDatasetId);
      await loadDatasetDetail(selectedDatasetId);
      toast.error(message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await datasetService.deleteDataset(deleteTarget.id);
      toast.success(res.message);
      setDeleteTarget(null);
      await loadDatasets();
      void refreshWorkspace();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to delete dataset.';
      toast.error(message);
    } finally {
      setDeleting(false);
    }
  };

  const quality = selectedDetail?.quality_report;
  const validation = selectedDetail?.validation_summary;
  const procMeta = selectedDetail?.processing_metadata;
  const prepSummary = selectedDetail?.preprocessing_summary;

  const missingBarData = useMemo(() => {
    if (!selectedDetail) return [];
    return [...selectedDetail.columns]
      .sort((a, b) => b.missing_count - a.missing_count)
      .slice(0, 15)
      .map((c) => ({
        column: c.column_name,
        nullCount: c.missing_count,
      }));
  }, [selectedDetail]);

  const classDistData = useMemo(() => {
    if (!quality) return [];
    return [
      { name: 'Normal (FLAG = 0)', value: quality.normal_consumers_count ?? 0, color: '#22C55E' },
      { name: 'Theft-Labelled (FLAG = 1)', value: quality.theft_consumers_count ?? 0, color: '#EF4444' },
      { name: 'Missing / Unlabelled', value: quality.missing_flag_count ?? 0, color: '#64748B' },
    ].filter((d) => d.value > 0);
  }, [quality]);

  const problematicColumns = useMemo(() => {
    if (!selectedDetail) return [];
    return selectedDetail.columns.filter(
      (c) =>
        c.missing_count > 0 ||
        (c.metadata?.invalid_numeric_count ?? 0) > 0 ||
        (c.metadata?.negative_count ?? 0) > 0 ||
        c.metadata?.quality_status !== 'Healthy',
    );
  }, [selectedDetail]);

  const renderDatasetSelector = () => (
    <select
      value={selectedDatasetId ?? ''}
      onChange={(e) => setSelectedDatasetId(e.target.value)}
      aria-label="Select uploaded dataset"
      className="h-9 rounded-lg border border-slate-700/70 bg-[#0A111F] px-3 text-xs font-medium text-slate-100"
    >
      {datasets.map((d) => (
        <option key={d.id} value={d.id}>
          {d.name} ({formatNumber(d.total_records)} rows • {d.status})
        </option>
      ))}
    </select>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dataset Management"
        description="Upload historical SGCC electricity consumption CSV files to private storage, validate schema & data quality, configure reproducible preprocessing, and ingest consumer records into PostgreSQL."
        breadcrumbs={[{ label: 'Dataset' }]}
        actions={
          <Tabs
            activeTab={activeTab}
            onChange={handleTabChange}
            tabs={[
              { id: 'upload', label: 'Upload CSV', icon: <UploadCloud className="h-3.5 w-3.5" /> },
              { id: 'view', label: 'View Dataset', icon: <FileSpreadsheet className="h-3.5 w-3.5" /> },
              { id: 'quality', label: 'Data Quality', icon: <CheckCircle2 className="h-3.5 w-3.5" /> },
            ]}
          />
        }
      />

      {!canMutateDatasets && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <span>
            Signed in as <strong className="uppercase">{user?.backendRole ?? 'viewer'}</strong>. Viewing uploaded datasets and quality metrics is enabled, while uploading, validating, preprocessing, and processing datasets require an <strong>analyst</strong> or <strong>admin</strong> role.
          </span>
        </div>
      )}

      {/* TAB 1: UPLOAD CSV */}
      {activeTab === 'upload' && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="vg-card space-y-5 p-6 lg:col-span-7">
              <div>
                <label htmlFor="upload-title" className="mb-1.5 block text-xs font-medium text-slate-300">
                  Dataset Label
                </label>
                <input
                  id="upload-title"
                  type="text"
                  value={datasetTitle}
                  onChange={(e) => setDatasetTitle(e.target.value)}
                  placeholder="e.g., SGCC Electricity Consumption Dataset"
                  disabled={!canMutateDatasets || isLifecycleBusy}
                  className="vg-input"
                />
              </div>

              <FileUploader
                selectedFile={selectedFile}
                onFileSelected={handleFileSelected}
                onClear={handleRemoveFile}
                maxSizeMb={MAX_UPLOAD_MB}
                disabled={!canMutateDatasets || isLifecycleBusy}
                error={uploadError}
              />

              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-[#0B1322] p-4">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-400">Lifecycle Stage:</span>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={lifecycleStage} />
                    <span className="font-semibold text-cyan-300">{uploadStatusText}</span>
                  </div>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-blue-500 to-cyan-400 transition-all duration-300"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] tabular-nums text-slate-400">
                  <span>
                    {selectedFile
                      ? `${selectedFile.name} (${formatBytes(selectedFile.size)})`
                      : 'No CSV file selected'}
                  </span>
                  <span>{uploadProgress}%</span>
                </div>
              </div>

                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={autoProcessOnUpload}
                    disabled={isLifecycleBusy}
                    onChange={(e) => setAutoProcessOnUpload(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-900 text-blue-500"
                  />
                  Automatically ingest validated consumers into PostgreSQL after upload (Missing strategy:{' '}
                  <code className="text-cyan-300">keep</code>)
                </label>

              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-800 pt-4">
                {selectedFile && (
                  <button
                    type="button"
                    onClick={handleRemoveFile}
                    disabled={isLifecycleBusy}
                    className="vg-btn-secondary"
                  >
                    Remove Selected File
                  </button>
                )}
                {lifecycleStage === 'failed' && selectedFile && (
                  <button
                    type="button"
                    onClick={() => void handleUploadSubmit()}
                    disabled={!canMutateDatasets}
                    className="vg-btn-secondary"
                  >
                    <RefreshCw className="h-4 w-4" />
                    Retry Upload
                  </button>
                )}
                {lifecycleStage === 'failed' && !selectedFile && selectedDatasetId && (
                  <button
                    type="button"
                    onClick={() => void handleValidateDataset()}
                    disabled={!canMutateDatasets || actionBusy !== null}
                    className="vg-btn-secondary"
                  >
                    <RefreshCw className="h-4 w-4" />
                    Retry Validation
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleUploadSubmit()}
                  disabled={!selectedFile || isLifecycleBusy || !canMutateDatasets}
                  className="vg-btn-primary"
                >
                  <UploadCloud className="h-4 w-4" />
                  {lifecycleStage === 'uploading'
                    ? 'Uploading...'
                    : lifecycleStage === 'validating'
                      ? 'Validating...'
                      : lifecycleStage === 'processing'
                        ? 'Processing Consumers...'
                        : 'Upload CSV'}
                </button>
              </div>
            </div>

            <div className="space-y-6 lg:col-span-5">
              <div className="vg-card space-y-3 p-6">
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-cyan-400" />
                  <h2 className="text-sm font-semibold text-slate-100">SGCC Dataset Structure</h2>
                </div>
                <p className="text-xs leading-relaxed text-slate-400">
                  Original uploaded CSV files are preserved unmodified in the private Supabase
                  Storage <code className="text-cyan-300">datasets</code> bucket:
                </p>
                <ul className="space-y-2 text-xs text-slate-300">
                  <li>
                    <code className="rounded bg-slate-800 px-1.5 py-0.5 text-cyan-300">CONS_NO</code> —
                    Consumer identifier column
                  </li>
                  <li>
                    <code className="rounded bg-slate-800 px-1.5 py-0.5 text-cyan-300">FLAG</code> —
                    Theft label (<code className="text-slate-200">0</code> Normal,{' '}
                    <code className="text-slate-200">1</code> Theft-labelled)
                  </li>
                  <li>
                    <code className="rounded bg-slate-800 px-1.5 py-0.5 text-cyan-300">
                      Daily kWh Columns
                    </code>{' '}
                    — Historical numeric daily electricity consumption values
                  </li>
                </ul>
                <p className="rounded-lg border border-slate-800 bg-[#0B1322] px-3 py-2 text-[11px] leading-relaxed text-slate-400">
                  <strong className="text-slate-200">Maximum upload size: 500 MB</strong> (524,288,000 bytes). Datasets larger than 45 MB are automatically stored as encrypted 40 MB chunk parts inside the private Supabase bucket and reassembled transparently for validation &amp; ML runs.
                </p>
              </div>

              {selectedDetail && (
                <div className="vg-card space-y-3 border-blue-500/25 p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="truncate text-sm font-semibold text-slate-100">
                      {selectedDetail.name}
                    </h3>
                    <StatusBadge status={selectedDetail.status} />
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-300">
                    <div>
                      <span className="text-slate-500">Format:</span>{' '}
                      <span className="font-mono text-cyan-300">
                        {validation?.detected_format ?? 'unknown'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Size:</span>{' '}
                      {formatBytes(selectedDetail.file_size)}
                    </div>
                    <div>
                      <span className="text-slate-500">Records:</span>{' '}
                      {formatNumber(selectedDetail.total_records)}
                    </div>
                    <div>
                      <span className="text-slate-500">Consumers:</span>{' '}
                      {formatNumber(selectedDetail.total_consumers)}
                    </div>
                  </div>
                  {validation?.errors && validation.errors.length > 0 && (
                    <div className="rounded-lg border border-red-500/25 bg-red-500/10 p-2.5 text-[11px] text-red-300">
                      {validation.errors[0]}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleTabChange('quality')}
                      className="vg-btn-primary text-xs"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      Quality & Process
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTabChange('view')}
                      className="vg-btn-secondary text-xs"
                    >
                      <Play className="h-3.5 w-3.5" />
                      View Consumers
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Dataset History */}
          <section className="vg-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Uploaded Datasets ({datasetsTotal})
                </h2>
                <p className="text-xs text-slate-400">
                  Historical CSV datasets stored in Supabase PostgreSQL & private Storage.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadDatasets(selectedDatasetId ?? undefined)}
                className="vg-btn-secondary text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>

            {datasetsLoading ? (
              <LoadingState message="Loading uploaded datasets..." />
            ) : datasetsError ? (
              <ErrorState
                title="Unable to load dataset history"
                message={datasetsError}
                onRetry={() => void loadDatasets()}
              />
            ) : datasets.length === 0 ? (
              <EmptyState
                title="No CSV datasets uploaded yet"
                description="Upload an SGCC or historical electricity consumption CSV file above to begin schema validation, quality inspection, and consumer ingestion."
                icon={<Database className="h-5 w-5" />}
              />
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-[#0D1728] text-[11px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-3.5 py-2.5">Dataset</th>
                      <th className="px-3.5 py-2.5">Filename</th>
                      <th className="px-3.5 py-2.5 text-right">Records</th>
                      <th className="px-3.5 py-2.5 text-right">Consumers</th>
                      <th className="px-3.5 py-2.5 text-right">Size</th>
                      <th className="px-3.5 py-2.5">Status</th>
                      <th className="px-3.5 py-2.5">Uploaded</th>
                      <th className="px-3.5 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {datasets.map((ds) => (
                      <tr
                        key={ds.id}
                        className={
                          ds.id === selectedDatasetId ? 'bg-blue-500/10' : 'hover:bg-[#16253E]'
                        }
                      >
                        <td className="px-3.5 py-2.5 font-semibold text-slate-100">{ds.name}</td>
                        <td className="px-3.5 py-2.5 font-mono text-slate-300">
                          {ds.original_filename}
                        </td>
                        <td className="px-3.5 py-2.5 text-right tabular-nums text-slate-200">
                          {formatNumber(ds.total_records)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right tabular-nums text-cyan-300">
                          {formatNumber(ds.total_consumers)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right tabular-nums text-slate-400">
                          {formatBytes(ds.file_size)}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <StatusBadge status={ds.status} />
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-400">
                          {new Date(ds.uploaded_at).toLocaleString()}
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedDatasetId(ds.id);
                                handleTabChange('quality');
                              }}
                              className="vg-btn-secondary px-2.5 py-1 text-[11px]"
                            >
                              Inspect
                            </button>
                            {canMutateDatasets && (
                              <button
                                type="button"
                                onClick={() => {
                                  void datasetService
                                    .downloadDataset(ds.id, ds.original_filename)
                                    .then(() => toast.success(`Downloading ${ds.original_filename}`))
                                    .catch((err) =>
                                      toast.error(
                                        err instanceof Error ? err.message : 'Download failed',
                                      ),
                                    );
                                }}
                                aria-label={`Download ${ds.original_filename}`}
                                className="rounded-lg border border-slate-700/80 bg-[#0A111F] p-1.5 text-cyan-300 hover:border-cyan-500/40"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canDeleteDatasets && (
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(ds)}
                                aria-label={`Delete ${ds.name}`}
                                className="rounded-lg border border-red-500/30 bg-red-500/10 p-1.5 text-red-400 hover:bg-red-500/20"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: VIEW DATASET (Processed Consumers & Details) */}
      {activeTab === 'view' && (
        <div className="space-y-5">
          {datasetsLoading ? (
            <LoadingState message="Loading datasets..." />
          ) : datasets.length === 0 ? (
            <EmptyState
              title="No dataset available to inspect"
              description="Upload an electricity consumption CSV in the Upload CSV tab before inspecting consumer consumption summaries."
              action={
                <button
                  type="button"
                  onClick={() => handleTabChange('upload')}
                  className="vg-btn-primary text-xs"
                >
                  Go to Upload CSV
                </button>
              }
            />
          ) : (
            <>
              <div className="vg-card flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-3">
                  {renderDatasetSelector()}
                  <SearchInput
                    value={consumerSearch}
                    onChange={(v) => {
                      setConsumersPage(1);
                      setConsumerSearch(v);
                    }}
                    placeholder="Search consumer number..."
                    className="w-60"
                  />
                  <select
                    value={flagFilter}
                    onChange={(e) => {
                      setConsumersPage(1);
                      setFlagFilter(e.target.value as 'all' | '0' | '1');
                    }}
                    aria-label="Filter by theft flag"
                    className="h-9 rounded-lg border border-slate-700/70 bg-[#0A111F] px-3 text-xs text-slate-100"
                  >
                    <option value="all">All Labels</option>
                    <option value="0">Normal (FLAG = 0)</option>
                    <option value="1">Theft-Labelled (FLAG = 1)</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {selectedDetail && <StatusBadge status={selectedDetail.status} />}
                  <span className="rounded-lg border border-slate-800 bg-[#0B1322] px-2.5 py-1.5 text-xs tabular-nums text-slate-300">
                    {formatNumber(consumersTotal)} processed consumers
                  </span>
                  <button
                    type="button"
                    disabled={consumers.length === 0}
                    onClick={() => {
                      exportRowsToCsv(
                        `consumers_${selectedDetail?.original_filename ?? 'dataset.csv'}`,
                        [
                          'consumer_number',
                          'theft_flag',
                          'total_consumption',
                          'average_consumption',
                          'minimum_consumption',
                          'maximum_consumption',
                          'missing_values_count',
                        ],
                        consumers.map((c) => [
                          c.consumer_number,
                          c.theft_flag,
                          c.total_consumption,
                          c.average_consumption,
                          c.minimum_consumption,
                          c.maximum_consumption,
                          c.missing_values_count,
                        ]),
                      );
                      toast.success('Exported visible consumer rows to CSV');
                    }}
                    className="vg-btn-secondary text-xs"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Page
                  </button>
                </div>
              </div>

              {selectedDetail && selectedDetail.status === 'failed' && procMeta?.error_details && (
                <ErrorState
                  title="Dataset Processing Failed"
                  message={procMeta.error_details}
                  onRetry={canMutateDatasets ? () => setConfirmProcessOpen(true) : undefined}
                />
              )}

              {consumersLoading ? (
                <LoadingState message="Loading processed consumer summaries from PostgreSQL..." />
              ) : consumersError ? (
                <ErrorState
                  title="Failed to load consumer records"
                  message={consumersError}
                  onRetry={() => void loadConsumers()}
                />
              ) : consumers.length === 0 ? (
                <EmptyState
                  title={
                    selectedDetail?.status === 'completed'
                      ? 'No consumers match your current filter'
                      : 'Consumers not processed into PostgreSQL yet'
                  }
                  description={
                    selectedDetail?.status === 'completed'
                      ? 'Clear the search query or FLAG filter to inspect processed consumer summaries.'
                      : 'Configure preprocessing and run batch consumer processing in the Data Quality tab to populate PostgreSQL consumer records.'
                  }
                  action={
                    selectedDetail?.status !== 'completed' ? (
                      <button
                        type="button"
                        onClick={() => handleTabChange('quality')}
                        className="vg-btn-primary text-xs"
                      >
                        Go to Data Quality & Process
                      </button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="vg-card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-800 bg-[#0D1728] text-[11px] uppercase tracking-wider text-slate-400">
                        <tr>
                          <th className="px-4 py-3">Consumer Number</th>
                          <th className="px-4 py-3">Dataset FLAG</th>
                          <th className="px-4 py-3 text-right">Total kWh</th>
                          <th className="px-4 py-3 text-right">Average kWh</th>
                          <th className="px-4 py-3 text-right">Min kWh</th>
                          <th className="px-4 py-3 text-right">Max kWh</th>
                          <th className="px-4 py-3 text-right">Missing Readings</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {consumers.map((c) => (
                          <tr key={c.id} className="hover:bg-[#16253E]">
                            <td className="px-4 py-2.5 font-mono font-semibold text-blue-300">
                              {c.consumer_number}
                            </td>
                            <td className="px-4 py-2.5">
                              {c.theft_flag === null ? (
                                <span className="italic text-slate-500">unlabelled</span>
                              ) : (
                                <StatusBadge status={c.theft_flag === 1 ? 'Suspicious' : 'Normal'} />
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums text-slate-200">
                              {c.total_consumption != null ? c.total_consumption.toFixed(2) : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums text-slate-200">
                              {c.average_consumption != null ? c.average_consumption.toFixed(2) : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums text-slate-400">
                              {c.minimum_consumption != null ? c.minimum_consumption.toFixed(2) : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums text-slate-400">
                              {c.maximum_consumption != null ? c.maximum_consumption.toFixed(2) : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums text-amber-300">
                              {formatNumber(c.missing_values_count)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="border-t border-slate-800 px-4 py-3">
                    <Pagination
                      currentPage={consumersPage}
                      totalPages={Math.max(1, Math.ceil(consumersTotal / consumersPageSize))}
                      totalItems={consumersTotal}
                      pageSize={consumersPageSize}
                      onPageChange={setConsumersPage}
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 3: DATA QUALITY & PREPROCESSING */}
      {activeTab === 'quality' && (
        <div className="space-y-6">
          {datasetsLoading ? (
            <LoadingState message="Loading datasets..." />
          ) : datasets.length === 0 ? (
            <EmptyState
              title="No dataset uploaded for quality inspection"
              description="Upload a historical electricity consumption CSV file first to inspect missing values, duplicates, validation diagnostics, and preprocessing."
              action={
                <button
                  type="button"
                  onClick={() => handleTabChange('upload')}
                  className="vg-btn-primary text-xs"
                >
                  Upload CSV Dataset
                </button>
              }
            />
          ) : detailLoading && !selectedDetail ? (
            <LoadingState message="Loading dataset quality report..." />
          ) : detailError ? (
            <ErrorState
              title="Failed to load dataset details"
              message={detailError}
              onRetry={() => selectedDatasetId && void loadDatasetDetail(selectedDatasetId)}
            />
          ) : (
            selectedDetail && (
              <>
                <div className="vg-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-3">
                    {renderDatasetSelector()}
                    <StatusBadge status={selectedDetail.status} />
                    <span className="text-xs text-slate-400">
                      Format:{' '}
                      <code className="text-cyan-300">
                        {validation?.detected_format ?? 'unknown'}
                      </code>
                    </span>
                  </div>
                  {canMutateDatasets && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={actionBusy !== null}
                        onClick={() => void handleValidateDataset()}
                        className="vg-btn-secondary text-xs"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${actionBusy === 'validate' ? 'animate-spin' : ''}`}
                        />
                        {actionBusy === 'validate' ? 'Validating...' : 'Re-Validate SGCC'}
                      </button>
                    </div>
                  )}
                </div>

                {actionError && (
                  <ErrorState
                    title="Dataset Operation Error"
                    message={actionError}
                    onRetry={canMutateDatasets ? () => void handleValidateDataset() : undefined}
                  />
                )}

                {selectedDetail.status === 'failed' && procMeta?.error_details && (
                  <ErrorState
                    title="Last Processing Run Failed"
                    message={procMeta.error_details}
                    onRetry={canMutateDatasets ? () => setConfirmProcessOpen(true) : undefined}
                  />
                )}

                {/* Quality KPI Cards */}
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
                  <StatCard
                    title="Total Records"
                    value={formatNumber(quality?.total_records ?? 0)}
                    subtitle={`${formatNumber(quality?.total_consumers ?? 0)} unique IDs`}
                    icon={<Database className="h-4 w-4" />}
                    accentColor="blue"
                  />
                  <StatCard
                    title="Total Columns"
                    value={quality?.total_columns ?? 0}
                    subtitle={`${quality?.consumption_columns_count ?? 0} daily cols`}
                    icon={<Columns3 className="h-4 w-4" />}
                    accentColor="cyan"
                  />
                  <StatCard
                    title="Missing Values"
                    value={formatNumber(quality?.missing_values ?? 0)}
                    subtitle={`${quality?.missing_percentage ?? 0}% of all cells`}
                    icon={<AlertCircle className="h-4 w-4" />}
                    accentColor="amber"
                  />
                  <StatCard
                    title="Duplicates"
                    value={formatNumber(quality?.duplicate_consumer_ids ?? 0)}
                    subtitle={`${formatNumber(quality?.duplicate_rows ?? 0)} exact dup rows`}
                    icon={<CopyX className="h-4 w-4" />}
                    accentColor="violet"
                  />
                  <StatCard
                    title="Invalid / Negative"
                    value={formatNumber(
                      (quality?.invalid_numeric_values ?? 0) +
                        (quality?.invalid_labels ?? 0) +
                        (quality?.negative_values ?? 0),
                    )}
                    subtitle={`${quality?.negative_values ?? 0} negative • ${quality?.invalid_labels ?? 0} bad FLAG`}
                    icon={<FileWarning className="h-4 w-4" />}
                    accentColor="red"
                  />
                  <StatCard
                    title="Completeness"
                    value={`${quality?.completeness_percentage ?? 0}%`}
                    subtitle="Raw pre-imputation score"
                    icon={<CheckCircle2 className="h-4 w-4" />}
                    accentColor="emerald"
                  />
                </div>

                {/* Missing Values Chart + Consumer Label Distribution */}
                <div className="grid gap-6 lg:grid-cols-12">
                  <ChartCard
                    title="Missing Value Distribution (Top 15 Columns)"
                    subtitle="Measured directly from raw CSV before any preprocessing imputation"
                    className="lg:col-span-7"
                  >
                    <div className="h-[260px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={missingBarData}
                          margin={{ top: 10, right: 12, left: 0, bottom: 28 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                          <XAxis
                            dataKey="column"
                            stroke="#64748B"
                            fontSize={10}
                            angle={-25}
                            textAnchor="end"
                            interval={0}
                          />
                          <YAxis stroke="#64748B" fontSize={11} />
                          <Tooltip content={<ChartTooltip valueSuffix=" missing" />} />
                          <Bar
                            dataKey="nullCount"
                            name="Missing Values"
                            fill="#06B6D4"
                            radius={[5, 5, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </ChartCard>

                  <ChartCard
                    title="Normal vs Theft-Labelled Distribution"
                    subtitle="SGCC FLAG breakdown (historical dataset labels)"
                    className="lg:col-span-5"
                  >
                    {classDistData.length === 0 ? (
                      <div className="flex h-[260px] items-center justify-center text-xs text-slate-400">
                        No valid FLAG labels detected in dataset.
                      </div>
                    ) : (
                      <div className="grid h-[260px] grid-cols-1 items-center sm:grid-cols-2">
                        <ResponsiveContainer width="100%" height={220}>
                          <PieChart>
                            <Pie
                              data={classDistData}
                              dataKey="value"
                              nameKey="name"
                              innerRadius={48}
                              outerRadius={76}
                              paddingAngle={3}
                            >
                              {classDistData.map((entry) => (
                                <Cell key={entry.name} fill={entry.color} />
                              ))}
                            </Pie>
                            <Tooltip content={<ChartTooltip valueSuffix=" consumers" />} />
                          </PieChart>
                        </ResponsiveContainer>
                        <div className="space-y-2.5 text-xs">
                          <div className="rounded-lg border border-slate-800 bg-[#0B1322] p-2.5">
                            <p className="text-slate-400">Normal (FLAG = 0)</p>
                            <p className="text-base font-bold text-emerald-400">
                              {formatNumber(quality?.normal_consumers_count ?? 0)}
                            </p>
                          </div>
                          <div className="rounded-lg border border-slate-800 bg-[#0B1322] p-2.5">
                            <p className="text-slate-400">Theft-Labelled (FLAG = 1)</p>
                            <p className="text-base font-bold text-red-400">
                              {formatNumber(quality?.theft_consumers_count ?? 0)}
                            </p>
                          </div>
                        </div>
                      </div>
                    )}
                  </ChartCard>
                </div>

                {/* Validation Diagnostics & Processing Telemetry */}
                <div className="grid gap-6 xl:grid-cols-12">
                  <section className="vg-card space-y-4 p-5 xl:col-span-7">
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-slate-100">
                        Column-Wise Quality & Problematic Columns ({problematicColumns.length})
                      </h2>
                      <span className="text-[11px] text-slate-400">
                        Showing {selectedDetail.columns.length} columns
                      </span>
                    </div>
                    <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-800">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 border-b border-slate-800 bg-[#0D1728] text-[11px] uppercase tracking-wider text-slate-400">
                          <tr>
                            <th className="px-3.5 py-2.5">Column</th>
                            <th className="px-3.5 py-2.5">Role</th>
                            <th className="px-3.5 py-2.5">Type</th>
                            <th className="px-3.5 py-2.5 text-right">Missing</th>
                            <th className="px-3.5 py-2.5 text-right">Invalid / Neg</th>
                            <th className="px-3.5 py-2.5">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {selectedDetail.columns.map((c) => (
                            <tr key={c.id} className="hover:bg-[#16253E]">
                              <td className="px-3.5 py-2.5 font-mono font-semibold text-blue-300">
                                {c.column_name}
                              </td>
                              <td className="px-3.5 py-2.5 text-slate-400">
                                {c.metadata?.role ?? 'column'}
                              </td>
                              <td className="px-3.5 py-2.5 font-mono text-slate-300">
                                {c.data_type}
                              </td>
                              <td className="px-3.5 py-2.5 text-right tabular-nums text-amber-300">
                                {formatNumber(c.missing_count)}
                              </td>
                              <td className="px-3.5 py-2.5 text-right tabular-nums text-red-300">
                                {(c.metadata?.invalid_numeric_count ?? 0) +
                                  (c.metadata?.negative_count ?? 0)}
                              </td>
                              <td className="px-3.5 py-2.5">
                                <StatusBadge status={c.metadata?.quality_status ?? 'Healthy'} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {procMeta && (
                      <div className="grid gap-2 rounded-xl border border-slate-800 bg-[#0B1322] p-3.5 text-xs sm:grid-cols-3">
                        <div>
                          <span className="text-slate-500">Processed Consumers:</span>{' '}
                          <span className="font-semibold text-emerald-300">
                            {formatNumber(procMeta.processed_consumers_count ?? 0)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Rejected Records:</span>{' '}
                          <span className="font-semibold text-amber-300">
                            {formatNumber(procMeta.rejected_records_count ?? 0)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Processing Time:</span>{' '}
                          <span className="font-semibold text-cyan-300">
                            {procMeta.total_processing_time_sec != null
                              ? `${procMeta.total_processing_time_sec}s`
                              : 'Not executed'}
                          </span>
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Reproducible Preprocessing & Batch Ingestion */}
                  <form
                    onSubmit={handleSavePreprocessing}
                    className="vg-card space-y-4 p-5 xl:col-span-5"
                  >
                    <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                      <SlidersHorizontal className="h-4 w-4 text-blue-400" />
                      <h2 className="text-sm font-semibold text-slate-100">
                        Preprocessing & Batch Ingestion
                      </h2>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-300">
                          Missing Value Strategy
                        </label>
                        <select
                          value={missingStrategy}
                          onChange={(e) =>
                            setMissingStrategy(e.target.value as MissingValueStrategy)
                          }
                          disabled={!canMutateDatasets}
                          className="vg-input text-xs"
                        >
                          <option value="keep">Keep Missing Values (Default)</option>
                          <option value="median">Median Imputation</option>
                          <option value="mean">Mean Imputation</option>
                          <option value="zero">Zero Imputation</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-300">
                          Duplicate Handling
                        </label>
                        <select
                          value={duplicateStrategy}
                          onChange={(e) =>
                            setDuplicateStrategy(e.target.value as DuplicateStrategy)
                          }
                          disabled={!canMutateDatasets}
                          className="vg-input text-xs"
                        >
                          <option value="keep_first_consumer">Keep First Consumer ID</option>
                          <option value="drop_duplicate_rows">Drop Duplicate Rows</option>
                          <option value="preserve">Preserve Raw (Report Duplicates)</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-300">
                          Negative Values
                        </label>
                        <select
                          value={negativeStrategy}
                          onChange={(e) =>
                            setNegativeStrategy(e.target.value as NegativeValueStrategy)
                          }
                          disabled={!canMutateDatasets}
                          className="vg-input text-xs"
                        >
                          <option value="flag_only">Flag Only (Preserve Raw)</option>
                          <option value="clip_to_zero">Clip Negative to 0</option>
                          <option value="set_missing">Convert Negative to Missing</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-300">
                          Invalid Non-Numeric
                        </label>
                        <select
                          value={invalidNumericStrategy}
                          onChange={(e) =>
                            setInvalidNumericStrategy(e.target.value as InvalidNumericStrategy)
                          }
                          disabled={!canMutateDatasets}
                          className="vg-input text-xs"
                        >
                          <option value="set_missing">Coerce to Missing</option>
                          <option value="reject_row">Reject Row</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-300">
                          Consumer ID Column Override
                        </label>
                        <input
                          type="text"
                          value={mapConsCol}
                          onChange={(e) => setMapConsCol(e.target.value)}
                          placeholder="Auto-detect (CONS_NO)"
                          disabled={!canMutateDatasets}
                          className="vg-input text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-300">
                          FLAG Column Override
                        </label>
                        <input
                          type="text"
                          value={mapFlagCol}
                          onChange={(e) => setMapFlagCol(e.target.value)}
                          placeholder="Auto-detect (FLAG)"
                          disabled={!canMutateDatasets}
                          className="vg-input text-xs"
                        />
                      </div>
                    </div>

                    {canMutateDatasets && (
                      <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                        <button
                          type="submit"
                          disabled={actionBusy !== null}
                          className="vg-btn-secondary flex-1 text-xs"
                        >
                          {actionBusy === 'preprocess'
                            ? 'Saving Config...'
                            : 'Save & Preview Config'}
                        </button>
                        <button
                          type="button"
                          disabled={actionBusy !== null}
                          onClick={() => setConfirmProcessOpen(true)}
                          className="vg-btn-primary flex-1 text-xs"
                        >
                          <Play className="h-3.5 w-3.5" />
                          {actionBusy === 'process'
                            ? 'Processing...'
                            : 'Process & Store Consumers'}
                        </button>
                      </div>
                    )}

                    {prepSummary?.applied_at && (
                      <div className="space-y-1 rounded-lg border border-cyan-500/25 bg-cyan-500/[0.06] p-3 text-[11px] text-cyan-200">
                        <p className="font-semibold">
                          Recorded Strategy: {prepSummary.missing_value_strategy_applied} missing •{' '}
                          {prepSummary.duplicate_strategy_applied}
                        </p>
                        <p className="text-slate-300">
                          Imputed cells: {formatNumber(prepSummary.imputed_cells_count ?? 0)} •
                          Rejected rows: {formatNumber(prepSummary.rejected_records_count ?? 0)}
                        </p>
                      </div>
                    )}
                  </form>
                </div>
              </>
            )
          )}
        </div>
      )}

      <ConfirmationDialog
        isOpen={confirmProcessOpen}
        onClose={() => setConfirmProcessOpen(false)}
        onConfirm={() => void handleExecuteProcess()}
        title="Confirm Dataset Processing & Batch Insertion"
        message={`Process "${selectedDetail?.original_filename ?? ''}" with missing-value strategy "${missingStrategy}" and batch-insert validated consumers into PostgreSQL? The original CSV in private storage remains unmodified.`}
        confirmLabel="Start Processing"
        variant="primary"
      />

      <ConfirmationDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
        title="Delete Dataset & Private Storage File"
        message={`Delete "${deleteTarget?.name ?? ''}" and its unreferenced consumer records? Datasets linked to AI detection runs or investigations are protected from deletion.`}
        confirmLabel={deleting ? 'Deleting...' : 'Delete Dataset'}
        variant="danger"
      />
    </div>
  );
};
