import React from 'react';
import { Inbox } from 'lucide-react';
import { cn } from '@/utils/cn';

interface EmptyStateProps {
  title: string;
  description: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  icon,
  action,
  className,
}) => (
  <div
    className={cn(
      'flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-700/70 bg-[#0B1322]/60 px-6 py-12 text-center',
      className,
    )}
  >
    <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-slate-700/70 bg-[#111D30] text-slate-400">
      {icon ?? <Inbox className="h-5 w-5" />}
    </div>
    <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
    <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-400">{description}</p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);
