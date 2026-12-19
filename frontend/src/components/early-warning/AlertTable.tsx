import React from 'react';
import { CheckCircle, Eye, FilePlus2 } from 'lucide-react';
import { ColumnDef, DataTable } from '@/components/tables/DataTable';
import { AlertRecord } from '@/types';
import { RiskLevelBadge } from './RiskLevelBadge';
import { AlertStatusBadge } from './AlertStatusBadge';

interface AlertTableProps {
  alerts: AlertRecord[];
  onViewDetails: (alert: AlertRecord) => void;
  onMarkReviewed: (alert: AlertRecord) => void;
  onCreateInvestigation: (alert: AlertRecord) => void;
  toolbar?: React.ReactNode;
}

export const AlertTable: React.FC<AlertTableProps> = ({
  alerts,
  onViewDetails,
  onMarkReviewed,
  onCreateInvestigation,
  toolbar,
}) => {
  const columns: ColumnDef<AlertRecord>[] = [
    {
      key: 'id',
      header: 'Alert ID',
      sortable: true,
      sortValue: (a) => a.id,
      render: (a) => <span className="font-mono font-semibold text-blue-300">{a.id}</span>,
    },
    {
      key: 'consumerId',
      header: 'Consumer ID',
      sortable: true,
      sortValue: (a) => a.consumerId,
      render: (a) => <span className="font-mono font-semibold text-slate-100">{a.consumerId}</span>,
    },
    {
      key: 'alertType',
      header: 'Alert Type',
      sortable: true,
      sortValue: (a) => a.alertType,
      render: (a) => <span className="font-medium text-cyan-300">{a.alertType}</span>,
    },
    {
      key: 'riskLevel',
      header: 'Risk Level',
      sortable: true,
      sortValue: (a) => a.riskLevel,
      render: (a) => <RiskLevelBadge level={a.riskLevel} />,
    },
    {
      key: 'anomalyScore',
      header: 'Anomaly Score',
      sortable: true,
      align: 'right',
      sortValue: (a) => a.anomalyScore ?? -1,
      render: (a) => (
        <span className="font-mono font-semibold tabular-nums text-slate-200">
          {a.anomalyScore !== null ? a.anomalyScore.toFixed(2) : '—'}
        </span>
      ),
    },
    {
      key: 'alertDate',
      header: 'Alert Date',
      sortable: true,
      sortValue: (a) => a.alertDate,
      render: (a) => <span className="text-slate-400 tabular-nums whitespace-nowrap">{a.alertDate}</span>,
    },
    {
      key: 'alertReason',
      header: 'Alert Reason',
      render: (a) => (
        <p className="max-w-[230px] truncate text-slate-300" title={a.alertReason}>
          {a.alertReason}
        </p>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      sortValue: (a) => a.status,
      render: (a) => <AlertStatusBadge status={a.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (a) => (
        <div className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            title="View alert details"
            onClick={() => onViewDetails(a)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-[#0B1322] px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-blue-500/50 hover:text-blue-300"
          >
            <Eye className="h-3 w-3" />
            Details
          </button>
          <button
            type="button"
            title="Mark as reviewed"
            disabled={a.status === 'Reviewed' || a.status === 'Closed'}
            onClick={() => onMarkReviewed(a)}
            className="rounded-lg border border-slate-700/80 bg-[#0B1322] p-1.5 text-slate-300 hover:border-emerald-500/50 hover:text-emerald-300 disabled:opacity-35"
          >
            <CheckCircle className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Create investigation"
            disabled={Boolean(a.investigationRef)}
            onClick={() => onCreateInvestigation(a)}
            className="rounded-lg border border-slate-700/80 bg-[#0B1322] p-1.5 text-slate-300 hover:border-violet-500/50 hover:text-violet-300 disabled:opacity-35"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <DataTable
      data={alerts}
      columns={columns}
      keyExtractor={(a) => a.id}
      pageSize={8}
      onRowClick={onViewDetails}
      toolbar={toolbar}
      emptyTitle="No alerts match the current filters"
      emptyDescription="Try clearing the date, alert type, or risk level filters."
    />
  );
};
