import React from 'react';
import { Info, Layers } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartCard } from '@/components/common/ChartCard';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { ClusteringMethod, GeographicClusterRecord } from '@/types';
import { cn } from '@/utils/cn';

interface GeographicClusterPanelProps {
  clusters: GeographicClusterRecord[];
  method: ClusteringMethod;
  onMethodChange: (method: ClusteringMethod) => void;
  isDemo: boolean;
}

export const GeographicClusterPanel: React.FC<GeographicClusterPanelProps> = ({
  clusters,
  method,
  onMethodChange,
  isDemo,
}) => {
  const chartData = clusters.map((c) => ({
    cluster: `${c.cluster_id} (${c.area.split('-')[0]})`,
    total: c.clusterSize,
    suspicious: c.suspiciousCount,
  }));

  return (
    <div className="vg-card p-5 space-y-5">
      <div className="flex flex-col gap-3 border-b border-slate-800 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-violet-500/30 bg-violet-500/10 text-violet-400">
            <Layers className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Geographic Cluster Analysis {isDemo && '(Sample Demo)'}
            </h2>
            <p className="text-xs text-slate-400">
              Spatial hotspot grouping using K-Means++ centroid partitioning or DBSCAN density clustering
            </p>
          </div>
        </div>

        <div className="inline-flex rounded-lg border border-slate-700/70 bg-[#0A111F] p-0.5">
          {(['K-Means++', 'DBSCAN'] as ClusteringMethod[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onMethodChange(m)}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
                method === m ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200',
              )}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-start gap-2 rounded-lg border border-cyan-500/25 bg-cyan-500/[0.05] px-3.5 py-2.5 text-xs text-cyan-200/90">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
        <span>
          {isDemo
            ? 'Cluster boundaries and counts below are demonstration fixtures. Connect GET /api/geographic/clusters for actual FastAPI scikit-learn K-Means++ / DBSCAN outputs.'
            : 'Displaying uploaded coordinate groupings. Run backend spatial clustering via FastAPI to compute density-based DBSCAN hotspots.'}
        </span>
      </div>

      {clusters.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-700 p-6 text-center text-xs text-slate-400">
          Geographical coordinates are required before K-Means++ or DBSCAN spatial clustering can run. Standard SGCC CSV datasets do not include consumer latitude/longitude coordinates.
        </p>
      ) : (
        <div className="grid gap-6 xl:grid-cols-12">
          <div className="grid gap-3 sm:grid-cols-2 xl:col-span-7">
            {clusters.map((cl) => (
              <div
                key={cl.cluster_id}
                className="rounded-xl border border-slate-800 bg-[#0B1322] p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-cyan-300">
                    {cl.cluster_id}
                  </span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                    {cl.method}
                  </span>
                </div>
                <p className="text-sm font-semibold text-slate-100">{cl.area}</p>
                <div className="grid grid-cols-3 gap-2 pt-1 text-xs tabular-nums">
                  <div>
                    <p className="text-[10px] text-slate-400">Cluster Size</p>
                    <p className="font-bold text-slate-100">{cl.clusterSize}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-400">Suspicious</p>
                    <p className="font-bold text-red-400">{cl.suspiciousCount}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-400">Avg Risk</p>
                    <p className="font-bold text-amber-300">{cl.avgRiskScore.toFixed(1)}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <ChartCard
            title={`Cluster Distribution (${method})`}
            subtitle="Cluster size vs suspicious consumers"
            className="xl:col-span-5"
          >
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                  <XAxis dataKey="cluster" stroke="#64748B" fontSize={10} />
                  <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                  <Tooltip content={<ChartTooltip valueSuffix=" consumers" />} />
                  <Bar dataKey="total" name="Cluster Size" fill="#3B82F6" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="suspicious" name="Suspicious" fill="#EF4444" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        </div>
      )}
    </div>
  );
};
