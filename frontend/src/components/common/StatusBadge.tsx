import React from 'react';
import { cn } from '@/utils/cn';

interface StatusBadgeProps {
  status: string;
  className?: string;
}

const STATUS_MAP: Record<string, string> = {
  Normal: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  Validated: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  Active: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  Healthy: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  Success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  'Normal Usage': 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  'Ready (Demo Baseline)': 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300',
  Closed: 'border-slate-600/50 bg-slate-700/30 text-slate-300',
  Archived: 'border-slate-600/50 bg-slate-700/30 text-slate-400',
  Suspicious: 'border-red-500/35 bg-red-500/10 text-red-400',
  'Confirmed Suspicious': 'border-red-500/35 bg-red-500/10 text-red-400',
  Suspended: 'border-red-500/35 bg-red-500/10 text-red-400',
  Issue: 'border-red-500/35 bg-red-500/10 text-red-400',
  'Under Review': 'border-blue-500/35 bg-blue-500/10 text-blue-300',
  'Configured (Awaiting Backend)': 'border-violet-500/35 bg-violet-500/10 text-violet-300',
  'Pending Backend': 'border-violet-500/35 bg-violet-500/10 text-violet-300',
  Pending: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  Warning: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  'Needs Review': 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  'Data Issue': 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  Invited: 'border-blue-500/30 bg-blue-500/10 text-blue-300',
  Queued: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300',
  uploaded: 'border-blue-500/30 bg-blue-500/10 text-blue-300',
  idle: 'border-slate-600/50 bg-slate-800/60 text-slate-300',
  uploading: 'border-blue-500/35 bg-blue-500/15 text-blue-300',
  validating: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300',
  processing: 'border-violet-500/35 bg-violet-500/10 text-violet-300',
  completed: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  normal: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  monitoring: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300',
  open: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  acknowledged: 'border-blue-500/30 bg-blue-500/10 text-blue-300',
  escalated: 'border-red-500/35 bg-red-500/10 text-red-400',
  resolved: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  dismissed: 'border-slate-600/50 bg-slate-700/30 text-slate-300',
  failed: 'border-red-500/35 bg-red-500/10 text-red-400',
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, className }) => {
  const tone =
    STATUS_MAP[status] ?? 'border-slate-600/50 bg-slate-800/60 text-slate-300';

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap',
        tone,
        className,
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {status}
    </span>
  );
};
