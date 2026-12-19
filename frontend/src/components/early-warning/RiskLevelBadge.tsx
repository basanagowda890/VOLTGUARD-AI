import React from 'react';
import { RiskLevel } from '@/types';
import { cn } from '@/utils/cn';

interface RiskLevelBadgeProps {
  level: RiskLevel;
  labelOverride?: string;
  showIndicator?: boolean;
  className?: string;
}

/**
 * Consistent color semantics for Early Warning:
 * - Low: Green (Normal)
 * - Medium: Yellow (Early Warning)
 * - High: Orange (High Priority)
 * - Critical: Red (Critical)
 */
const RISK_LEVEL_STYLES: Record<RiskLevel, string> = {
  Low: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  Medium: 'border-yellow-500/35 bg-yellow-500/10 text-yellow-300',
  High: 'border-orange-500/35 bg-orange-500/10 text-orange-400',
  Critical: 'border-red-500/40 bg-red-500/10 text-red-400',
};

const RISK_DESCRIPTOR: Record<RiskLevel, string> = {
  Low: 'Low (Normal)',
  Medium: 'Medium (Early Warning)',
  High: 'High Priority',
  Critical: 'Critical',
};

export const RiskLevelBadge: React.FC<RiskLevelBadgeProps> = ({
  level,
  labelOverride,
  showIndicator = true,
  className,
}) => (
  <span
    className={cn(
      'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap',
      RISK_LEVEL_STYLES[level],
      className,
    )}
  >
    {showIndicator && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
    {labelOverride ?? RISK_DESCRIPTOR[level]}
  </span>
);
