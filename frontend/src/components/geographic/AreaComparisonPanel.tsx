import React, { useMemo, useState } from 'react';
import { GitCompare, MapPin } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartCard } from '@/components/common/ChartCard';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { AreaRiskSummary } from '@/types';
import { cn } from '@/utils/cn';

interface AreaComparisonPanelProps {
  areas: AreaRiskSummary[];
}

export const AreaComparisonPanel: React.FC<AreaComparisonPanelProps> = ({ areas }) => {
  const [selectedAreas, setSelectedAreas] = useState<string[]>([]);

  const effectiveSelected = useMemo(() => {
    const valid = selectedAreas.filter((name) => areas.some((a) => a.area === name));
    if (valid.length > 0) return valid;
    return areas.slice(0, 3).map((a) => a.area);
  }, [selectedAreas, areas]);

  const comparedData = useMemo(
    () => areas.filter((a) => effectiveSelected.includes(a.area)),
    [areas, effectiveSelected],
  );

  const toggleArea = (areaName: string) => {
    setSelectedAreas((prev) => {
      const base = prev.length > 0 ? prev : effectiveSelected;
      if (base.includes(areaName)) {
        return base.length > 1 ? base.filter((a) => a !== areaName) : base;
      }
      return [...base, areaName];
    });
  };

  if (areas.length === 0) return null;

  return (
    <section className="vg-card p-5 space-y-5">
      <div className="flex flex-col gap-3 border-b border-slate-800 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-400">
            <GitCompare className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Multi-Area Risk Comparison
            </h2>
            <p className="text-xs text-slate-400">
              Select multiple mapped areas to compare suspicious concentration and risk distributions
            </p>
          </div>
        </div>

        <span className="text-xs text-slate-400 tabular-nums">
          Comparing <strong className="text-cyan-300">{comparedData.length}</strong> of {areas.length} areas
        </span>
      </div>

      {/* Multi-Area Selector Pills */}
      <div className="flex flex-wrap gap-2">
        {areas.map((a) => {
          const checked = effectiveSelected.includes(a.area);
          return (
            <button
              key={a.area}
              type="button"
              onClick={() => toggleArea(a.area)}
              className={cn(
                'inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all',
                checked
                  ? 'border-blue-500 bg-blue-500/15 text-blue-200'
                  : 'border-slate-700/80 bg-[#0B1322] text-slate-400 hover:text-slate-200',
              )}
            >
              <MapPin className="h-3.5 w-3.5 text-cyan-400" />
              <span>{a.area}</span>
              <span className="rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-slate-300 tabular-nums">
                {a.totalConsumers}
              </span>
            </button>
          );
        })}
      </div>

      <div className="grid gap-6 xl:grid-cols-12">
        <ChartCard
          title="Selected Areas Comparison Chart"
          subtitle="Normal vs Suspicious & High/Critical risk count across selected locations"
          className="xl:col-span-7"
        >
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={comparedData} margin={{ top: 10, right: 12, left: 0, bottom: 18 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                <XAxis dataKey="area" stroke="#64748B" fontSize={10} />
                <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                <Tooltip content={<ChartTooltip valueSuffix=" consumers" />} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="totalConsumers" name="Total Consumers" fill="#3B82F6" radius={[4, 4, 0, 0]} />
                <Bar dataKey="normalConsumers" name="Normal" fill="#22C55E" radius={[4, 4, 0, 0]} />
                <Bar dataKey="suspiciousConsumers" name="Suspicious" fill="#EF4444" radius={[4, 4, 0, 0]} />
                <Bar dataKey="highRiskConsumers" name="High / Critical" fill="#F97316" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>

        <div className="space-y-2.5 xl:col-span-5">
          {comparedData.map((a) => (
            <div
              key={a.area}
              className="rounded-xl border border-slate-800 bg-[#0B1322] p-3.5 text-xs space-y-2"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-100">{a.area}</span>
                <span className="font-mono text-[11px] text-cyan-300 tabular-nums">
                  {a.totalConsumers} consumers
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2 text-center text-[11px] tabular-nums">
                <div className="rounded bg-emerald-500/10 py-1 text-emerald-300">
                  Low: {a.lowCount}
                </div>
                <div className="rounded bg-yellow-500/10 py-1 text-yellow-300">
                  Med: {a.mediumCount}
                </div>
                <div className="rounded bg-orange-500/10 py-1 text-orange-300">
                  High: {a.highCount}
                </div>
                <div className="rounded bg-red-500/10 py-1 text-red-300">
                  Crit: {a.criticalCount}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
