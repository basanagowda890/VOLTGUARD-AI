import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  FileText,
  PlusCircle,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/PageHeader';
import { ChartCard } from '@/components/common/ChartCard';
import { LoadingState } from '@/components/common/LoadingState';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { useAuth } from '@/context/AuthContext';
import { useAppState } from '@/context/AppStateContext';
import { DetectionRunItemDTO, detectionService } from '@/services/detection.service';
import {
  GeneratedReportDTO,
  ReportFormatBackend,
  reportService,
  ReportTypeBackend,
} from '@/services/report.service';
import { formatBytes } from '@/utils/format';

export const ReportsPage: React.FC = () => {
  const { user } = useAuth();
  const { datasets, refreshWorkspace } = useAppState();
  const canGenerate =
    user?.backendRole === 'admin' ||
    user?.backendRole === 'analyst' ||
    user?.backendRole === 'investigator';

  const [reports, setReports] = useState<GeneratedReportDTO[]>([]);
  const [runs, setRuns] = useState<DetectionRunItemDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [reportName, setReportName] = useState('');
  const [reportType, setReportType] = useState<ReportTypeBackend>('consumer_results');
  const [reportFormat, setReportFormat] = useState<ReportFormatBackend>('pdf');
  const [datasetId, setDatasetId] = useState('');
  const [runId, setRunId] = useState('');
  const [generating, setGenerating] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [repRes, runRes] = await Promise.all([
        reportService.listReports({ limit: 50 }),
        detectionService.listRuns({ limit: 30 }).catch(() => ({ items: [], total: 0 })),
      ]);
      setReports(repRes.items);
      setRuns(runRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load generated reports.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshWorkspace();
    void loadData();
  }, [loadData, refreshWorkspace]);

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const created = await reportService.generateReport({
        report_name: reportName.trim() || undefined,
        report_type: reportType,
        report_format: reportFormat,
        dataset_id: datasetId || null,
        detection_run_id: runId || null,
      });
      setReportName('');
      toast.success(`Report "${created.report_name}" generated and stored in Supabase Storage.`);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Report generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDownload = async (r: GeneratedReportDTO) => {
    setDownloadingId(r.id);
    try {
      const slug = r.report_name.replace(/[^a-zA-Z0-9-_]+/g, '_');
      await reportService.downloadReport(r.id, `${slug}.${r.report_format}`);
      toast.success('Download started');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to download report.');
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit Reports & Exports"
        description="Generate genuine CSV and ReportLab PDF reports from live PostgreSQL datasets, detection results, and investigation records."
        breadcrumbs={[{ label: 'Reports' }]}
        actions={
          <button type="button" onClick={() => void loadData()} className="vg-btn-secondary">
            <RefreshCw className="h-4 w-4 text-slate-300" />
            Refresh
          </button>
        }
      />

      <div className="grid gap-6 xl:grid-cols-12">
        <ChartCard
          title="Generate New Report"
          subtitle="Files are generated server-side and stored inside the private 'reports' Supabase bucket."
          className="xl:col-span-5"
        >
          <div className="space-y-4 text-xs">
            <div>
              <label className="mb-1.5 block text-slate-300">Report Title (optional)</label>
              <input
                type="text"
                value={reportName}
                onChange={(e) => setReportName(e.target.value)}
                placeholder="e.g. Q4 SGCC Risk Audit"
                className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-slate-100"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-slate-300">Report Scope</label>
                <select
                  value={reportType}
                  onChange={(e) => setReportType(e.target.value as ReportTypeBackend)}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-2.5 text-slate-100"
                >
                  <option value="consumer_results">Consumer Detection Results</option>
                  <option value="detection_summary">Detection Runs Summary</option>
                  <option value="risk_distribution">Risk Distribution Summary</option>
                  <option value="dataset_summary">Dataset Inventory Summary</option>
                  <option value="data_quality">Data Quality Report</option>
                  <option value="investigation_summary">Investigation Cases Audit</option>
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-slate-300">Export Format</label>
                <select
                  value={reportFormat}
                  onChange={(e) => setReportFormat(e.target.value as ReportFormatBackend)}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-2.5 text-slate-100"
                >
                  <option value="pdf">Formatted PDF (.pdf)</option>
                  <option value="csv">Complete Tabular CSV (.csv)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-slate-300">Filter by Dataset (optional)</label>
              <select
                value={datasetId}
                onChange={(e) => setDatasetId(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-2.5 text-slate-100"
              >
                <option value="">Latest / All Datasets</option>
                {datasets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            {(reportType === 'consumer_results' ||
              reportType === 'detection_summary' ||
              reportType === 'risk_distribution') && (
              <div>
                <label className="mb-1.5 block text-slate-300">Detection Run (optional)</label>
                <select
                  value={runId}
                  onChange={(e) => setRunId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-2.5 text-slate-100"
                >
                  <option value="">Most Recent Completed Run</option>
                  {runs
                    .filter((r) => r.status === 'completed')
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.dataset_name} — {r.algorithm} ({r.suspicious_consumers} flagged)
                      </option>
                    ))}
                </select>
              </div>
            )}

            <button
              type="button"
              disabled={!canGenerate || generating}
              onClick={() => void handleGenerate()}
              className="vg-btn-primary w-full justify-center disabled:opacity-50"
            >
              <PlusCircle className="h-4 w-4" />
              {generating ? 'Generating & Uploading...' : 'Generate & Save Report'}
            </button>
          </div>
        </ChartCard>

        <ChartCard
          title="Generated Report Archive"
          subtitle="Authorized downloads stream directly from private Supabase Storage"
          className="xl:col-span-7"
        >
          {loading && <LoadingState message="Loading report archive..." />}
          {!loading && error && (
            <ErrorState title="Unable to fetch reports" message={error} onRetry={() => void loadData()} />
          )}
          {!loading && !error && reports.length === 0 && (
            <EmptyState
              title="No reports generated yet"
              description="Use the form on the left to build your first PDF or CSV compliance report from real analysis results."
            />
          )}
          {!loading && !error && reports.length > 0 && (
            <div className="space-y-2.5">
              {reports.map((rep) => (
                <div
                  key={rep.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0A111F] px-3.5 py-3 text-xs"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    {rep.report_format === 'pdf' ? (
                      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                    ) : (
                      <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    )}
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-100">{rep.report_name}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {rep.report_type.replace('_', ' ')} · {rep.report_format.toUpperCase()} ·{' '}
                        {rep.summary?.row_count ?? 0} rows ·{' '}
                        {rep.summary?.byte_size ? formatBytes(rep.summary.byte_size) : '—'} · by{' '}
                        {rep.generated_by_name ?? 'Operator'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={downloadingId === rep.id}
                    onClick={() => void handleDownload(rep)}
                    className="vg-btn-secondary py-1.5"
                  >
                    <Download className="h-3.5 w-3.5 text-cyan-300" />
                    {downloadingId === rep.id ? 'Downloading...' : 'Download'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </ChartCard>
      </div>
    </div>
  );
};
