import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Award,
  CheckCircle2,
  Cpu,
  HardDrive,
  Info,
  Layers,
  RefreshCw,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PageHeader } from '@/components/common/PageHeader';
import { Tabs } from '@/components/common/Tabs';
import { ChartCard } from '@/components/common/ChartCard';
import { StatusBadge } from '@/components/common/StatusBadge';
import { LoadingState } from '@/components/common/LoadingState';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { detectionService } from '@/services/detection.service';
import { ModelEvaluationDTO, modelService, ModelVersionDTO } from '@/services/model.service';
import { formatNumber } from '@/utils/format';

type ModelTab = 'comparison' | 'evaluation' | 'versions';

interface PostHocRefDTO {
  evaluation_mode?: string;
  labeled_samples?: number;
  theft_labeled_count?: number;
  flagged_precision?: number;
  flagged_recall?: number;
  flagged_f1?: number;
  roc_auc_against_flags?: number;
  confusion_matrix?: { tn?: number; fp?: number; fn?: number; tp?: number };
  limitation?: string;
}

export const ModelPerformancePage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ModelTab>('comparison');
  const [models, setModels] = useState<ModelVersionDTO[]>([]);
  const [evaluations, setEvaluations] = useState<ModelEvaluationDTO[]>([]);
  const [artifactFiles, setArtifactFiles] = useState<string[]>([]);
  const [selectedEvalId, setSelectedEvalId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPerformance = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, cat] = await Promise.all([
        modelService.getPerformance(),
        detectionService.listModels().catch(() => ({ artifact_files: [] as string[] })),
      ]);
      setModels(res.models);
      setEvaluations(res.evaluations);
      setArtifactFiles(cat.artifact_files ?? []);
      setSelectedEvalId((prev) => prev || res.evaluations[0]?.id || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch model evaluations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPerformance();
  }, [loadPerformance]);

  const supervisedEvals = evaluations.filter((e) => e.is_supervised);
  const unsupervisedEvals = evaluations.filter((e) => !e.is_supervised);
  const selectedEval = evaluations.find((e) => e.id === selectedEvalId) ?? evaluations[0] ?? null;

  const featureImportanceData = React.useMemo(() => {
    const raw = selectedEval?.evaluation_details?.feature_importances as
      | Record<string, number>
      | undefined;
    if (!raw || typeof raw !== 'object') return [];
    return Object.entries(raw)
      .map(([feature, weight]) => ({
        feature: feature.replace(/_/g, ' '),
        importancePct: Number((Number(weight) * 100).toFixed(2)),
      }))
      .sort((a, b) => b.importancePct - a.importancePct);
  }, [selectedEval]);

  const selectedPostHoc = (selectedEval?.evaluation_details?.post_hoc_label_comparison ??
    null) as PostHocRefDTO | null;

  const comparisonChartData = supervisedEvals.map((ev) => ({
    name: `${ev.algorithm} (${ev.version})`,
    accuracy: Number(((ev.accuracy ?? 0) * 100).toFixed(2)),
    precision: Number(((ev.precision ?? 0) * 100).toFixed(2)),
    recall: Number(((ev.recall ?? 0) * 100).toFixed(2)),
    f1: Number(((ev.f1_score ?? 0) * 100).toFixed(2)),
    rocAuc: Number(((ev.roc_auc ?? 0) * 100).toFixed(2)),
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Model Performance & Evaluation"
        description="Honest performance metrics from executed ML runs. Supervised metrics (Accuracy, Precision, Recall, F1, ROC-AUC) are computed exclusively on held-out test splits when FLAG labels exist."
        breadcrumbs={[{ label: 'Model Performance' }]}
        actions={
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => void loadPerformance()} className="vg-btn-secondary">
              <RefreshCw className="h-4 w-4 text-slate-300" />
              Refresh
            </button>
            <Link to="/detection" className="vg-btn-primary">
              <Cpu className="h-4 w-4" />
              Run New Model
            </Link>
          </div>
        }
      />

      <Tabs
        tabs={[
          { id: 'comparison', label: 'Model Comparison', badge: evaluations.length },
          { id: 'evaluation', label: 'Detailed Evaluation' },
          { id: 'versions', label: 'Saved Artifacts', badge: models.length },
        ]}
        activeTab={activeTab}
        onChange={(t) => setActiveTab(t as ModelTab)}
      />

      {loading && <LoadingState message="Loading model versions and evaluation metrics..." />}
      {!loading && error && (
        <ErrorState
          title="Unable to load model evaluations"
          message={error}
          onRetry={() => void loadPerformance()}
        />
      )}

      {!loading && !error && evaluations.length === 0 && (
        <EmptyState
          title="No model evaluations recorded yet"
          description="Execute Isolation Forest, LOF, Random Forest, or XGBoost from the AI Detection module to record genuine evaluation metrics and saved .joblib artifacts."
          action={
            <Link to="/detection" className="vg-btn-primary">
              Run AI Detection
            </Link>
          }
        />
      )}

      {!loading && !error && evaluations.length > 0 && activeTab === 'comparison' && (
        <div className="space-y-6">
          <ChartCard
            title="Supervised Classifier Comparison (%)"
            subtitle="Evaluated strictly on held-out stratified splits when genuine 2-class FLAG ground truth exists"
          >
            {comparisonChartData.length === 0 ? (
              <EmptyState
                title="No supervised classifier runs yet"
                description="Run Random Forest or XGBoost on a dataset with both normal (0) and theft-labelled (1) FLAG values to populate supervised comparison charts. Unsupervised anomaly runs do not fabricate accuracy metrics."
              />
            ) : (
              <div className="h-[300px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={comparisonChartData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                    <XAxis dataKey="name" stroke="#64748B" fontSize={11} />
                    <YAxis domain={[0, 100]} stroke="#64748B" fontSize={11} />
                    <Tooltip content={<ChartTooltip valueSuffix="%" />} />
                    <Bar dataKey="accuracy" name="Accuracy" fill="#3B82F6" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="precision" name="Precision" fill="#06B6D4" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="recall" name="Recall" fill="#8B5CF6" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="f1" name="F1 Score" fill="#22C55E" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </ChartCard>

          <ChartCard
            title="Unsupervised Anomaly Detection Summaries"
            subtitle="Outlier rate and normalized score percentiles from Isolation Forest & LOF runs"
          >
            {unsupervisedEvals.length === 0 ? (
              <EmptyState
                title="No unsupervised runs recorded"
                description="Run Isolation Forest or Local Outlier Factor to inspect outlier statistics."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                      <th className="py-2.5 pr-3">Model / Version</th>
                      <th className="py-2.5 pr-3">Dataset</th>
                      <th className="py-2.5 pr-3">Samples</th>
                      <th className="py-2.5 pr-3">Flagged Outliers</th>
                      <th className="py-2.5 pr-3">Outlier Rate</th>
                      <th className="py-2.5 pr-3">Mean / P95 Score</th>
                      <th className="py-2.5 pr-3">Post-Hoc Flag Precision / Recall*</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {unsupervisedEvals.map((ev) => {
                      const d = ev.evaluation_details as Record<string, unknown>;
                      const postHoc = d.post_hoc_label_comparison as PostHocRefDTO | undefined;
                      const totalSamples = typeof d.total_samples === 'number' ? d.total_samples : 0;
                      const flaggedOutliers =
                        typeof d.flagged_outliers === 'number' ? d.flagged_outliers : 0;
                      const outlierRate =
                        typeof d.outlier_rate_pct === 'number' ? d.outlier_rate_pct : null;
                      const meanScore =
                        typeof d.mean_anomaly_score === 'number' ? d.mean_anomaly_score : null;
                      const p95Score =
                        typeof d.p95_anomaly_score === 'number' ? d.p95_anomaly_score : null;
                      return (
                        <tr key={ev.id}>
                          <td className="py-2.5 pr-3 font-medium text-slate-100">
                            {ev.model_name} <span className="font-mono text-cyan-300">({ev.version})</span>
                          </td>
                          <td className="py-2.5 pr-3 text-slate-300">{ev.training_dataset_name ?? '—'}</td>
                          <td className="py-2.5 pr-3 font-mono text-slate-200">
                            {formatNumber(totalSamples)}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-amber-300">
                            {formatNumber(flaggedOutliers)}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-slate-200">
                            {outlierRate != null ? `${outlierRate.toFixed(2)}%` : '—'}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-slate-300">
                            {meanScore?.toFixed(3) ?? '—'} / {p95Score?.toFixed(3) ?? '—'}
                          </td>
                          <td className="py-2.5 font-mono text-slate-300">
                            {postHoc && typeof postHoc.flagged_precision === 'number' && typeof postHoc.flagged_recall === 'number'
                              ? `${(postHoc.flagged_precision * 100).toFixed(1)}% / ${(postHoc.flagged_recall * 100).toFixed(1)}%`
                              : 'Unlabelled'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="mt-2.5 text-[11px] text-slate-500">
                  * Post-hoc precision and recall compare unsupervised anomaly flags against dataset FLAG values purely as diagnostic reference — unsupervised models never receive theft labels during training.
                </p>
              </div>
            )}
          </ChartCard>
        </div>
      )}

      {!loading && !error && evaluations.length > 0 && activeTab === 'evaluation' && selectedEval && (
        <div className="space-y-6">
          <div className="vg-card flex flex-wrap items-center justify-between gap-4 p-4">
            <label className="text-xs font-medium text-slate-300">Select Recorded Evaluation:</label>
            <select
              value={selectedEval.id}
              onChange={(e) => setSelectedEvalId(e.target.value)}
              className="h-9 min-w-[280px] rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            >
              {evaluations.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.model_name} ({ev.version}) — {ev.training_dataset_name ?? 'Dataset'} (
                  {new Date(ev.evaluated_at).toLocaleDateString()})
                </option>
              ))}
            </select>
          </div>

          {selectedEval.is_supervised ? (
            <div className="grid gap-6 xl:grid-cols-12">
              <ChartCard title="Held-Out Classification Metrics" className="xl:col-span-6">
                <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                  {[
                    ['Accuracy', selectedEval.accuracy],
                    ['Precision', selectedEval.precision],
                    ['Recall', selectedEval.recall],
                    ['F1-Score', selectedEval.f1_score],
                    ['ROC-AUC', selectedEval.roc_auc],
                  ].map(([label, val]) => (
                    <div
                      key={String(label)}
                      className="rounded-lg border border-slate-800 bg-[#0A111F] p-3"
                    >
                      <div className="text-slate-400">{label}</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-cyan-300">
                        {typeof val === 'number' ? `${(val * 100).toFixed(2)}%` : 'N/A'}
                      </div>
                    </div>
                  ))}
                </div>
              </ChartCard>

              <ChartCard
                title="Confusion Matrix (Test Split)"
                subtitle="Evaluated on unseen held-out records only"
                className="xl:col-span-6"
              >
                <div className="grid grid-cols-2 gap-3 text-center text-xs">
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4">
                    <div className="text-slate-300">True Negative (Normal)</div>
                    <div className="mt-1 font-mono text-2xl font-bold text-emerald-300">
                      {selectedEval.confusion_matrix?.tn ?? 0}
                    </div>
                  </div>
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4">
                    <div className="text-slate-300">False Positive</div>
                    <div className="mt-1 font-mono text-2xl font-bold text-amber-300">
                      {selectedEval.confusion_matrix?.fp ?? 0}
                    </div>
                  </div>
                  <div className="rounded-lg border border-orange-500/30 bg-orange-500/10 p-4">
                    <div className="text-slate-300">False Negative</div>
                    <div className="mt-1 font-mono text-2xl font-bold text-orange-300">
                      {selectedEval.confusion_matrix?.fn ?? 0}
                    </div>
                  </div>
                  <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-4">
                    <div className="text-slate-300">True Positive (Flagged)</div>
                    <div className="mt-1 font-mono text-2xl font-bold text-blue-300">
                      {selectedEval.confusion_matrix?.tp ?? 0}
                    </div>
                  </div>
                </div>
              </ChartCard>

              {featureImportanceData.length > 0 && (
                <ChartCard
                  title="Supervised Feature Importance (%)"
                  subtitle="Relative contribution of the 12 extracted historical consumption features"
                  className="xl:col-span-12"
                >
                  <div className="h-[320px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={featureImportanceData}
                        layout="vertical"
                        margin={{ top: 6, right: 24, left: 40, bottom: 6 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                        <XAxis type="number" stroke="#64748B" fontSize={11} unit="%" />
                        <YAxis
                          dataKey="feature"
                          type="category"
                          width={150}
                          stroke="#94A3B8"
                          fontSize={11}
                        />
                        <Tooltip content={<ChartTooltip valueSuffix="%" />} />
                        <Bar dataKey="importancePct" name="Importance" fill="#06B6D4" radius={[0, 4, 4, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </ChartCard>
              )}
            </div>
          ) : (
            <div className="space-y-6">
              <ChartCard
                title="Unsupervised Anomaly Distribution"
                subtitle="Fitted without theft labels; metrics reflect outlier separation and normalized score percentiles."
              >
                <div className="grid gap-3 sm:grid-cols-4 text-xs">
                  {Object.entries(selectedEval.evaluation_details)
                    .filter(([k]) => k !== 'post_hoc_label_comparison' && k !== 'note')
                    .map(([k, v]) => (
                      <div key={k} className="rounded-lg border border-slate-800 bg-[#0A111F] p-3">
                        <div className="capitalize text-slate-400">{k.replace(/_/g, ' ')}</div>
                        <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
                          {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                        </div>
                      </div>
                    ))}
                </div>
                {typeof selectedEval.evaluation_details.note === 'string' && (
                  <p className="mt-3 text-xs text-slate-400">
                    {selectedEval.evaluation_details.note}
                  </p>
                )}
              </ChartCard>

              {selectedPostHoc && (
                <ChartCard
                  title="Post-Hoc Label Comparison (Diagnostic Reference Only)"
                  subtitle="Computed after unsupervised fitting solely for historical inspection against FLAG labels"
                >
                  <div className="grid gap-3 sm:grid-cols-4 text-xs">
                    <div className="rounded-lg border border-slate-800 bg-[#0A111F] p-3">
                      <div className="text-slate-400">Flagged Precision</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-cyan-300">
                        {typeof selectedPostHoc.flagged_precision === 'number'
                          ? `${(selectedPostHoc.flagged_precision * 100).toFixed(2)}%`
                          : 'N/A'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-[#0A111F] p-3">
                      <div className="text-slate-400">Flagged Recall</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-cyan-300">
                        {typeof selectedPostHoc.flagged_recall === 'number'
                          ? `${(selectedPostHoc.flagged_recall * 100).toFixed(2)}%`
                          : 'N/A'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-[#0A111F] p-3">
                      <div className="text-slate-400">Flagged F1-Score</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-cyan-300">
                        {typeof selectedPostHoc.flagged_f1 === 'number'
                          ? `${(selectedPostHoc.flagged_f1 * 100).toFixed(2)}%`
                          : 'N/A'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-[#0A111F] p-3">
                      <div className="text-slate-400">Score ROC-AUC vs FLAG</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-cyan-300">
                        {typeof selectedPostHoc.roc_auc_against_flags === 'number'
                          ? `${(selectedPostHoc.roc_auc_against_flags * 100).toFixed(2)}%`
                          : 'N/A'}
                      </div>
                    </div>
                  </div>
                  {selectedPostHoc.limitation && (
                    <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-xs text-amber-200/90">
                      <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                      <span>{selectedPostHoc.limitation}</span>
                    </div>
                  )}
                </ChartCard>
              )}
            </div>
          )}
        </div>
      )}

      {!loading && !error && activeTab === 'versions' && (
        <div className="vg-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0C1423] text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-3">Model</th>
                  <th className="px-4 py-3">Version</th>
                  <th className="px-4 py-3">Paradigm</th>
                  <th className="px-4 py-3">Artifact (.joblib)</th>
                  <th className="px-4 py-3">Training Dataset</th>
                  <th className="px-4 py-3">Availability</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {models.map((m) => {
                  const filePresent = Boolean(
                    m.model_file_path && artifactFiles.includes(m.model_file_path),
                  );
                  return (
                    <tr key={m.id}>
                      <td className="px-4 py-3 font-medium text-slate-100">
                        <span className="inline-flex items-center gap-1.5">
                          <Award className="h-3.5 w-3.5 text-blue-400" />
                          {m.model_name}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-cyan-300">{m.version}</td>
                      <td className="px-4 py-3 text-slate-300">
                        <span className="inline-flex items-center gap-1">
                          {m.is_supervised ? <CheckCircle2 className="h-3 w-3 text-emerald-400" /> : <Activity className="h-3 w-3 text-violet-400" />}
                          {m.is_supervised ? 'Supervised' : 'Unsupervised'}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <Layers className="h-3 w-3" />
                          {m.model_file_path ?? '—'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-300" title={m.training_dataset_id ?? ''}>
                        {m.training_dataset_name ?? '—'}
                        {m.training_dataset_id && (
                          <span className="ml-1.5 font-mono text-[10px] text-slate-500">
                            ({m.training_dataset_id.slice(0, 8)}…)
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium ${
                            filePresent
                              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                              : 'border-red-500/30 bg-red-500/10 text-red-300'
                          }`}
                        >
                          <HardDrive className="h-3 w-3" />
                          {filePresent ? 'Ready (.joblib)' : 'Missing File'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={m.is_active ? 'Active' : 'Archived'} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
