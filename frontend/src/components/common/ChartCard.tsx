import React from 'react';
import { cn } from '@/utils/cn';

interface ChartCardProps {
  title: string;
  subtitle?: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}

export const ChartCard: React.FC<ChartCardProps> = ({
  title,
  subtitle,
  headerRight,
  children,
  footer,
  className,
}) => (
  <section className={cn('vg-card flex flex-col overflow-hidden p-5', className)}>
    <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 flex-1">
        <h2 className="break-words text-sm font-semibold text-slate-100 sm:text-base">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>}
      </div>
      {headerRight && <div className="flex flex-wrap items-center gap-2">{headerRight}</div>}
    </div>
    <div className="w-full flex-1">{children}</div>
    {footer && <div className="mt-4 border-t border-slate-800/80 pt-3 text-xs text-slate-400">{footer}</div>}
  </section>
);
