import React from 'react';
import { cn } from '@/utils/cn';

interface LoadingSpinnerProps {
  size?: 'sm' | 'md' | 'lg';
  label?: string;
  className?: string;
}

export const LoadingSpinner: React.FC<LoadingSpinnerProps> = ({
  size = 'md',
  label,
  className,
}) => {
  const dims =
    size === 'sm' ? 'h-4 w-4 border-2' : size === 'lg' ? 'h-9 w-9 border-[3px]' : 'h-6 w-6 border-2';

  return (
    <div className={cn('inline-flex flex-col items-center justify-center gap-2.5', className)} role="status">
      <div
        className={cn(
          'animate-spin rounded-full border-slate-700 border-t-blue-500',
          dims,
        )}
      />
      {label && <span className="text-xs font-medium text-slate-400">{label}</span>}
    </div>
  );
};
