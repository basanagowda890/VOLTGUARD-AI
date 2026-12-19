import React from 'react';
import { Info } from 'lucide-react';
import { cn } from '@/utils/cn';

interface DemoBannerProps {
  message?: string;
  compact?: boolean;
  className?: string;
}

export const DemoBanner: React.FC<DemoBannerProps> = ({
  message = 'Demonstration Data Mode — Figures shown are illustrative frontend fixtures until FastAPI + MySQL + ML inference is connected.',
  compact = false,
  className,
}) => (
  <div
    className={cn(
      'flex items-start gap-2.5 rounded-xl border border-cyan-500/25 bg-cyan-500/[0.06] text-xs text-cyan-200/90',
      compact ? 'px-3 py-2' : 'px-4 py-2.5',
      className,
    )}
  >
    <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
    <p className="leading-relaxed">{message}</p>
  </div>
);
