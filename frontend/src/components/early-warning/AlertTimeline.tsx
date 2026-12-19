import React from 'react';
import { RiskTimelineStep } from '@/types';
import { RiskLevelBadge } from './RiskLevelBadge';

interface AlertTimelineProps {
  timeline: RiskTimelineStep[];
}

export const AlertTimeline: React.FC<AlertTimelineProps> = ({ timeline }) => (
  <ol className="relative space-y-4 border-l border-slate-700/80 pl-5">
    {timeline.map((step, idx) => {
      const dotColor =
        step.riskLevel === 'Critical'
          ? 'bg-red-500 ring-red-500/25'
          : step.riskLevel === 'High'
            ? 'bg-orange-500 ring-orange-500/25'
            : step.riskLevel === 'Medium'
              ? 'bg-yellow-400 ring-yellow-400/25'
              : 'bg-emerald-500 ring-emerald-500/25';

      return (
        <li key={`${step.period}-${idx}`} className="relative">
          <span
            className={`absolute -left-[25px] top-1.5 h-3 w-3 rounded-full ring-4 ${dotColor}`}
          />
          <div className="rounded-xl border border-slate-800 bg-[#0B1322] p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-100">{step.period}</span>
              <div className="flex items-center gap-2">
                <RiskLevelBadge level={step.riskLevel} />
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  Score {step.riskScore}/100
                </span>
              </div>
            </div>
            <p className="mt-1.5 text-slate-300">{step.note}</p>
            <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-slate-400 tabular-nums">
              <span>Repeated anomalies: {step.anomalyCount}</span>
              <span>
                Deviation:{' '}
                <strong className={step.deviationPct <= -25 ? 'text-red-400' : 'text-slate-200'}>
                  {step.deviationPct > 0 ? `+${step.deviationPct}%` : `${step.deviationPct}%`}
                </strong>
              </span>
            </div>
          </div>
        </li>
      );
    })}
  </ol>
);
