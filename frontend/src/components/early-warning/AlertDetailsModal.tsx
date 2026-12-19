import React from 'react';
import { ArrowUpRight, CheckCircle, FilePlus2, ShieldAlert } from 'lucide-react';
import { Modal } from '@/components/common/Modal';
import { AlertRecord } from '@/types';
import { RiskLevelBadge } from './RiskLevelBadge';
import { AlertStatusBadge } from './AlertStatusBadge';
import { ConsumerBaselineChart } from './ConsumerBaselineChart';

interface AlertDetailsModalProps {
  alert: AlertRecord | null;
  onClose: () => void;
  onOpenFullPage: (alert: AlertRecord) => void;
  onMarkReviewed: (alert: AlertRecord) => void;
  onCreateInvestigation: (alert: AlertRecord) => void;
}

export const AlertDetailsModal: React.FC<AlertDetailsModalProps> = ({
  alert,
  onClose,
  onOpenFullPage,
  onMarkReviewed,
  onCreateInvestigation,
}) => (
  <Modal
    isOpen={Boolean(alert)}
    onClose={onClose}
    title={alert ? `Early Warning ${alert.id} — ${alert.consumerId}` : 'Alert Details'}
    description={alert ? `${alert.alertType} • Generated ${alert.alertDate}` : undefined}
    size="lg"
    footer={
      alert && (
        <>
          <button
            type="button"
            onClick={() => onMarkReviewed(alert)}
            disabled={alert.status === 'Reviewed' || alert.status === 'Closed'}
            className="vg-btn-secondary text-xs"
          >
            <CheckCircle className="h-3.5 w-3.5" />
            Mark Reviewed
          </button>
          <button
            type="button"
            onClick={() => onCreateInvestigation(alert)}
            disabled={Boolean(alert.investigationRef)}
            className="vg-btn-secondary text-xs"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            {alert.investigationRef ? `Linked (${alert.investigationRef})` : 'Create Investigation'}
          </button>
          <button
            type="button"
            onClick={() => onOpenFullPage(alert)}
            className="vg-btn-primary text-xs"
          >
            Inspect Consumer
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </>
      )
    }
  >
    {alert && (
      <div className="space-y-4 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <RiskLevelBadge level={alert.riskLevel} />
          <AlertStatusBadge status={alert.status} />
          <span className="rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-300">
            Previous: {alert.previousRiskLevel}
          </span>
          {alert.anomalyScore !== null && (
            <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[11px] text-cyan-300">
              Anomaly Score: {alert.anomalyScore.toFixed(2)}
            </span>
          )}
        </div>

        <p className="rounded-lg border border-slate-800 bg-[#0B1322] p-3 leading-relaxed text-slate-300">
          {alert.alertReason}
        </p>

        <div className="rounded-xl border border-slate-800 bg-[#0B1322] p-3">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Expected vs Actual Consumption (Anomaly Intervals Highlighted)
          </p>
          <ConsumerBaselineChart series={alert.series} />
        </div>

        <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] p-3 text-[11px] text-amber-200/90">
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span>
            Early warning indicators identify anomalous consumption patterns for analyst review —
            never proof of electricity theft.
          </span>
        </div>
      </div>
    )}
  </Modal>
);
