import React from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/utils/cn';

interface StatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  trend?: {
    value: string;
    positive?: boolean;
  };
  icon: React.ReactNode;
  accentColor?: 'blue' | 'cyan' | 'violet' | 'emerald' | 'amber' | 'red';
  badge?: string;
  className?: string;
  valueClassName?: string;
}

const ACCENT_STYLES: Record<NonNullable<StatCardProps['accentColor']>, string> = {
  blue: 'border-blue-500/25 bg-blue-500/10 text-blue-400',
  cyan: 'border-cyan-500/25 bg-cyan-500/10 text-cyan-400',
  violet: 'border-violet-500/25 bg-violet-500/10 text-violet-400',
  emerald: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400',
  amber: 'border-amber-500/25 bg-amber-500/10 text-amber-400',
  red: 'border-red-500/25 bg-red-500/10 text-red-400',
};

export const StatCard: React.FC<StatCardProps> = ({
  title,
  value,
  subtitle,
  trend,
  icon,
  accentColor = 'blue',
  badge,
  className,
  valueClassName,
}) => {
  const stringVal = String(value);
  const isLongToken = typeof value === 'string' && value.length > 14 && !value.includes(' ');

  return (
    <motion.div
      whileHover={{ y: -2 }}
      transition={{ duration: 0.16 }}
      className={cn(
        'vg-card flex flex-col justify-between overflow-hidden p-5 transition-colors hover:border-slate-600/70 hover:shadow-card-hover',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-400">{title}</p>
            {badge && (
              <span className="rounded border border-slate-700 bg-slate-800/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                {badge}
              </span>
            )}
          </div>
          <p
            title={stringVal}
            className={cn(
              'mt-2.5 font-bold tracking-tight text-slate-50 tabular-nums',
              isLongToken
                ? 'break-all font-mono text-sm leading-snug sm:text-base'
                : 'text-2xl sm:text-[28px]',
              valueClassName,
            )}
          >
            {value}
          </p>
        </div>
        <div
          className={cn(
            'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border',
            ACCENT_STYLES[accentColor],
          )}
        >
          {icon}
        </div>
      </div>

      {(subtitle || trend) && (
        <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-800/80 pt-3 text-xs">
          <span className="truncate text-slate-400">{subtitle}</span>
          {trend && (
            <span
              className={cn(
                'whitespace-nowrap font-semibold tabular-nums',
                trend.positive ? 'text-emerald-400' : 'text-amber-400',
              )}
            >
              {trend.value}
            </span>
          )}
        </div>
      )}
    </motion.div>
  );
};
