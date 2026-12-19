import React from 'react';
import { RiskLevel } from '@/types';
import { cn } from '@/utils/cn';
import { getRiskColorClasses } from '@/utils/format';

interface RiskBadgeProps {
  level: RiskLevel;
  score?: number | null;
  className?: string;
}

export const RiskBadge: React.FC<RiskBadgeProps> = ({ level, score, className }) => (
  <span
    className={cn(
      'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold tabular-nums whitespace-nowrap',
      getRiskColorClasses(level),
      className,
    )}
  >
    <span>{level}</span>
    {score !== undefined && score !== null && <span className="opacity-80">({score})</span>}
  </span>
);
