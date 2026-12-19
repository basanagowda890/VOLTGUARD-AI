import React from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, Clock } from 'lucide-react';
import { AlertRecord } from '@/types';
import { RiskLevelBadge } from './RiskLevelBadge';
import { AlertStatusBadge } from './AlertStatusBadge';

interface AlertCardProps {
  alert: AlertRecord;
  onViewDetails?: (alert: AlertRecord) => void;
}

export const AlertCard: React.FC<AlertCardProps> = ({ alert, onViewDetails }) => (
  <motion.div
    whileHover={{ y: -2 }}
    transition={{ duration: 0.16 }}
    className="vg-card flex flex-col justify-between p-4 transition-colors hover:border-slate-600/80"
  >
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs font-semibold text-blue-300">{alert.id}</span>
          <span className="text-slate-600">•</span>
          <span className="font-mono text-xs font-semibold text-slate-100">{alert.consumerId}</span>
        </div>
        <RiskLevelBadge level={alert.riskLevel} />
      </div>

      <div>
        <p className="text-xs font-semibold text-cyan-300">{alert.alertType}</p>
        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-400">
          {alert.alertReason}
        </p>
      </div>
    </div>

    <div className="mt-4 flex items-center justify-between border-t border-slate-800/80 pt-3">
      <div className="flex items-center gap-2">
        <AlertStatusBadge status={alert.status} />
        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 tabular-nums">
          <Clock className="h-3 w-3" />
          {alert.alertDate}
        </span>
      </div>
      {onViewDetails && (
        <button
          type="button"
          onClick={() => onViewDetails(alert)}
          className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300"
        >
          Inspect
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  </motion.div>
);
