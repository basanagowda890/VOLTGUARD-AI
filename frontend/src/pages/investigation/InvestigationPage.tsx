import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Save,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/PageHeader';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Modal } from '@/components/common/Modal';
import { LoadingState } from '@/components/common/LoadingState';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { useAuth } from '@/context/AuthContext';
import { detectionService, DetectionResultItemDTO } from '@/services/detection.service';
import {
  AssigneeOptionDTO,
  InvestigationDetailDTO,
  InvestigationListItemDTO,
  investigationService,
  InvestigationStatusBackend,
} from '@/services/investigation.service';
import { cn } from '@/utils/cn';

const PRIORITY_PILL: Record<string, string> = {
  low: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  medium: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  high: 'border-orange-500/35 bg-orange-500/10 text-orange-300',
  critical: 'border-red-500/35 bg-red-500/10 text-red-400',
};

export const InvestigationPage: React.FC = () => {
  const { user } = useAuth();
  const canEdit =
    user?.backendRole === 'admin' ||
    user?.backendRole === 'analyst' ||
    user?.backendRole === 'investigator';

  const [cases, setCases] = useState<InvestigationListItemDTO[]>([]);
  const [totalCases, setTotalCases] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');

  // Detail state
  const [selectedDetail, setSelectedDetail] = useState<InvestigationDetailDTO | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [assignees, setAssignees] = useState<AssigneeOptionDTO[]>([]);
  const [editStatus, setEditStatus] = useState<InvestigationStatusBackend>('pending');
  const [editPriority, setEditPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('high');
  const [editAssignee, setEditAssignee] = useState<string>('');
  const [editFindings, setEditFindings] = useState('');
  const [editConclusion, setEditConclusion] = useState('');
  const [savingCase, setSavingCase] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [addingNote, setAddingNote] = useState(false);

  // Create Case Modal
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [suspiciousCandidates, setSuspiciousCandidates] = useState<DetectionResultItemDTO[]>([]);
  const [newDetectionResultId, setNewDetectionResultId] = useState('');
  const [newFindings, setNewFindings] = useState('');
  const [creatingCase, setCreatingCase] = useState(false);

  const loadCases = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await investigationService.listInvestigations({
        status: statusFilter || undefined,
        priority: priorityFilter || undefined,
        search: search || undefined,
        limit: 50,
      });
      setCases(res.items);
      setTotalCases(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load investigations.');
    } finally {
      setLoading(false);
    }
  }, [priorityFilter, search, statusFilter]);

  useEffect(() => {
    void loadCases();
  }, [loadCases]);

  useEffect(() => {
    if (!canEdit) return;
    void investigationService
      .listAssignees()
      .then(setAssignees)
      .catch(() => setAssignees([]));
  }, [canEdit]);

  const openCaseDetail = async (caseId: string) => {
    setDetailLoading(true);
    try {
      const det = await investigationService.getInvestigation(caseId);
      setSelectedDetail(det);
      setEditStatus(det.status);
      setEditPriority(det.priority);
      setEditAssignee(det.assigned_to ?? '');
      setEditFindings(det.findings ?? '');
      setEditConclusion(det.conclusion ?? '');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to open investigation.');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSaveCaseUpdates = async () => {
    if (!selectedDetail) return;
    setSavingCase(true);
    try {
      const updated = await investigationService.updateInvestigation(selectedDetail.id, {
        status: editStatus,
        priority: editPriority,
        assigned_to: editAssignee || null,
        findings: editFindings,
        conclusion: editConclusion,
      });
      setSelectedDetail(updated);
      toast.success(`Investigation ${updated.consumer_number} updated.`);
      await loadCases();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update case.');
    } finally {
      setSavingCase(false);
    }
  };

  const handleAddNote = async () => {
    if (!selectedDetail || noteInput.trim().length < 2) return;
    setAddingNote(true);
    try {
      await investigationService.addNote(selectedDetail.id, noteInput.trim());
      setNoteInput('');
      await openCaseDetail(selectedDetail.id);
      toast.success('Audit note appended.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add note.');
    } finally {
      setAddingNote(false);
    }
  };

  const handleOpenCreateModal = async () => {
    setCreateModalOpen(true);
    try {
      const res = await detectionService.listResults({
        predicted_label: 'suspicious_requires_review',
        limit: 40,
      });
      setSuspiciousCandidates(res.items);
      setNewDetectionResultId(res.items[0]?.id ?? '');
    } catch {
      setSuspiciousCandidates([]);
    }
  };

  const handleCreateCase = async () => {
    if (!newDetectionResultId) return;
    setCreatingCase(true);
    try {
      const created = await investigationService.createInvestigation({
        detection_result_id: newDetectionResultId,
        findings: newFindings.trim() || undefined,
        priority: 'high',
      });
      setCreateModalOpen(false);
      setNewFindings('');
      toast.success(`Investigation created for ${created.consumer_number}.`);
      await loadCases();
      await openCaseDetail(created.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to create investigation.');
    } finally {
      setCreatingCase(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Investigation Case Management"
        description="Assign suspicious consumer anomalies to investigators, record field inspection notes, and track case resolution in PostgreSQL."
        breadcrumbs={[{ label: 'Investigation' }]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void loadCases()} className="vg-btn-secondary">
              <RefreshCw className="h-4 w-4 text-slate-300" />
              Refresh
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => void handleOpenCreateModal()}
                className="vg-btn-primary"
              >
                <Plus className="h-4 w-4" />
                New Investigation Case
              </button>
            )}
          </div>
        }
      />

      <div className="vg-card p-4">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="md:col-span-5">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search consumer number or assignee..."
            />
          </div>
          <div className="md:col-span-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
            >
              <option value="">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="in_progress">In Progress</option>
              <option value="verified">Verified</option>
              <option value="dismissed">Dismissed</option>
              <option value="closed">Closed</option>
            </select>
          </div>
          <div className="md:col-span-4">
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
            >
              <option value="">All Priorities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>
        </div>
      </div>

      {loading && <LoadingState message="Loading investigation cases..." />}
      {!loading && error && (
        <ErrorState title="Unable to load investigations" message={error} onRetry={() => void loadCases()} />
      )}

      {!loading && !error && cases.length === 0 && (
        <EmptyState
          title="No investigation cases opened yet"
          description="Open a case from any suspicious detection result or click 'New Investigation Case' above."
        />
      )}

      {!loading && !error && cases.length > 0 && (
        <div className="vg-card overflow-hidden">
          <div className="border-b border-slate-800 px-4 py-3 text-xs text-slate-400">
            Showing <strong className="text-slate-200">{cases.length}</strong> of{' '}
            <strong className="text-slate-200">{totalCases}</strong> persisted investigation records
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0C1423] text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-3">Consumer ID</th>
                  <th className="px-4 py-3">Algorithm / Score</th>
                  <th className="px-4 py-3">Priority</th>
                  <th className="px-4 py-3">Assignee</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Updated</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {cases.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono font-semibold text-slate-100">
                      {c.consumer_number}
                    </td>
                    <td className="px-4 py-3 font-mono text-cyan-300">
                      {c.algorithm} ({c.anomaly_score.toFixed(3)})
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          'rounded-md border px-2 py-0.5 text-[11px] font-semibold capitalize',
                          PRIORITY_PILL[c.priority] ?? '',
                        )}
                      >
                        {c.priority}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-300">{c.assigned_to_name}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={c.status} />
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-400">
                      {new Date(c.updated_at).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => void openCaseDetail(c.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-blue-500/35 bg-blue-500/10 px-2.5 py-1 text-[11px] text-blue-300 hover:bg-blue-500/20"
                      >
                        <ClipboardList className="h-3 w-3" /> Manage Case
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        isOpen={Boolean(selectedDetail) || detailLoading}
        onClose={() => setSelectedDetail(null)}
        title={
          selectedDetail
            ? `Investigation Case — ${selectedDetail.consumer_number}`
            : 'Loading Case Details...'
        }
        size="lg"
      >
        {detailLoading && <LoadingState message="Fetching case audit log..." />}
        {!detailLoading && selectedDetail && (
          <div className="space-y-5 text-xs">
            <div className="grid gap-3 rounded-lg border border-slate-800 bg-[#0A111F] p-3 sm:grid-cols-3">
              <div>
                <span className="text-slate-400">Dataset:</span>
                <div className="mt-0.5 font-medium text-slate-100">{selectedDetail.dataset_name}</div>
              </div>
              <div>
                <span className="text-slate-400">Model & Anomaly Score:</span>
                <div className="mt-0.5 font-mono text-cyan-300">
                  {selectedDetail.algorithm} ({selectedDetail.anomaly_score.toFixed(4)})
                </div>
              </div>
              <div>
                <span className="text-slate-400">Consumer Avg / Max:</span>
                <div className="mt-0.5 font-mono text-slate-100">
                  {selectedDetail.average_consumption?.toFixed(2) ?? '0'} /{' '}
                  {selectedDetail.maximum_consumption?.toFixed(2) ?? '0'} kWh
                </div>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-slate-400">Case Status</label>
                <select
                  disabled={!canEdit}
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as InvestigationStatusBackend)}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-2.5 text-slate-100"
                >
                  <option value="pending">Pending</option>
                  <option value="in_progress">In Progress</option>
                  <option value="verified">Verified</option>
                  <option value="dismissed">Dismissed</option>
                  <option value="closed">Closed</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Priority</label>
                <select
                  disabled={!canEdit}
                  value={editPriority}
                  onChange={(e) =>
                    setEditPriority(e.target.value as 'low' | 'medium' | 'high' | 'critical')
                  }
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-2.5 text-slate-100"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Assigned Operator</label>
                <select
                  disabled={!canEdit}
                  value={editAssignee}
                  onChange={(e) => setEditAssignee(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-2.5 text-slate-100"
                >
                  <option value="">Unassigned</option>
                  {assignees.map((op) => (
                    <option key={op.id} value={op.id}>
                      {op.full_name} ({op.role})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-slate-400">Findings Summary</label>
                <textarea
                  disabled={!canEdit}
                  rows={3}
                  value={editFindings}
                  onChange={(e) => setEditFindings(e.target.value)}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0A111F] p-2.5 text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Final Conclusion</label>
                <textarea
                  disabled={!canEdit}
                  rows={3}
                  value={editConclusion}
                  onChange={(e) => setEditConclusion(e.target.value)}
                  placeholder="Record physical audit verdict or false-positive justification..."
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0A111F] p-2.5 text-slate-100"
                />
              </div>
            </div>

            {canEdit && (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={savingCase}
                  onClick={() => void handleSaveCaseUpdates()}
                  className="vg-btn-primary"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingCase ? 'Saving...' : 'Save Case Updates'}
                </button>
              </div>
            )}

            <div className="border-t border-slate-800 pt-4">
              <h4 className="mb-2.5 flex items-center gap-1.5 font-semibold text-slate-200">
                <UserCheck className="h-4 w-4 text-cyan-400" />
                Audit Notes Timeline ({selectedDetail.notes.length})
              </h4>
              <div className="max-h-48 space-y-2 overflow-y-auto">
                {selectedDetail.notes.length === 0 ? (
                  <p className="text-slate-500">No investigator notes added yet.</p>
                ) : (
                  selectedDetail.notes.map((n) => (
                    <div
                      key={n.id}
                      className="rounded-lg border border-slate-800 bg-[#0A111F] px-3 py-2"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-cyan-300">
                          {n.author_name} ({n.author_role})
                        </span>
                        <span className="font-mono text-slate-500">
                          {new Date(n.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-200">{n.note}</p>
                    </div>
                  ))
                )}
              </div>

              {canEdit && (
                <div className="mt-3 flex gap-2">
                  <input
                    type="text"
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="Add investigator audit note..."
                    className="h-9 flex-1 rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={addingNote || noteInput.trim().length < 2}
                    onClick={() => void handleAddNote()}
                    className="vg-btn-secondary"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5 text-cyan-300" />
                    Add Note
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        isOpen={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title="Open Investigation from Suspicious Detection"
      >
        <div className="space-y-4 text-xs">
          {suspiciousCandidates.length === 0 ? (
            <EmptyState
              title="No suspicious predictions found"
              description="Run AI Detection first so flagged consumer results appear here for case assignment."
            />
          ) : (
            <>
              <div>
                <label className="mb-1.5 block text-slate-300">Suspicious Consumer Result</label>
                <select
                  value={newDetectionResultId}
                  onChange={(e) => setNewDetectionResultId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-slate-100"
                >
                  {suspiciousCandidates.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.consumer_number} — {r.risk_level.toUpperCase()} ({r.anomaly_score.toFixed(3)} ·{' '}
                      {r.algorithm})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-slate-300">Initial Findings Note</label>
                <textarea
                  rows={3}
                  value={newFindings}
                  onChange={(e) => setNewFindings(e.target.value)}
                  placeholder="Describe anomaly observed and field audit instructions..."
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0A111F] p-2.5 text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(false)}
                  className="vg-btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={creatingCase || !newDetectionResultId}
                  onClick={() => void handleCreateCase()}
                  className="vg-btn-primary"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {creatingCase ? 'Opening...' : 'Create Investigation'}
                </button>
              </div>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
};
