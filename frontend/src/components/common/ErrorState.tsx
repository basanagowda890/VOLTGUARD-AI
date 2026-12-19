import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { cn } from '@/utils/cn';

interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  className?: string;
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  title = 'Unable to load section',
  message,
  onRetry,
  className,
}) => (
  <div
    className={cn(
      'flex flex-col items-center justify-center rounded-xl border border-red-500/25 bg-red-500/5 px-6 py-10 text-center',
      className,
    )}
    role="alert"
  >
    <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10 text-red-400">
      <AlertTriangle className="h-5 w-5" />
    </div>
    <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
    <p className="mt-1 max-w-md text-xs text-slate-400">{message}</p>
    {onRetry && (
      <button type="button" onClick={onRetry} className="vg-btn-secondary mt-4 text-xs">
        <RefreshCw className="h-3.5 w-3.5" />
        Retry
      </button>
    )}
  </div>
);
