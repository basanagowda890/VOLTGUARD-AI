import React from 'react';
import { AlertStatus } from '@/types';
import { cn } from '@/utils/cn';

interface AlertStatusBadgeProps {
  status: AlertStatus;
  className?: string;
}

const ALERT_STATUS_CLASSES: Record<AlertStatus, string> = {
  New: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-300',
  Reviewed: 'border-blue-500/35 bg-blue-500/10 text-blue-300',
  Escalated: 'border-orange-500/35 bg-orange-500/10 text-orange-300',
  'Investigation Created': 'border-violet-500/35 bg-violet-500/10 text-violet-300',
  Closed: 'border-slate-600/50 bg-slate-700/30 text-slate-300',
};

export const AlertStatusBadge: React.FC<AlertStatusBadgeProps> = ({ status, className }) => (
  <span
    className={cn(
      'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap',
      ALERT_STATUS_CLASSES[status],
      className,
    )}
  >
    <span className="h-1.5 w-1.5 rounded-full bg-current" />
    {status}
  </span>
);
