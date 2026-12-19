import React from 'react';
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
import { ColumnDef, DataTable } from '@/components/tables/DataTable';
import { AreaRiskSummary } from '@/types';

interface AreaRiskAnalysisProps {
  areas: AreaRiskSummary[];
  isDemo: boolean;
}

export const AreaRiskAnalysis: React.FC<AreaRiskAnalysisProps> = ({ areas, isDemo }) => {
  const columns: ColumnDef<AreaRiskSummary>[] = [
    {
      key: 'area',
      header: 'Area / Neighbourhood',
      sortable: true,
      sortValue: (a) => a.area,
      render: (a) => <span className="font-semibold text-slate-100">{a.area}</span>,
    },
    {
      key: 'totalConsumers',
      header: 'Total Consumers',
      sortable: true,
      align: 'right',
      sortValue: (a) => a.totalConsumers,
      render: (a) => <span className="font-semibold tabular-nums">{a.totalConsumers}</span>,
    },
    {
      key: 'normalConsumers',
      header: 'Normal',
      sortable: true,
      align: 'right',
      sortValue: (a) => a.normalConsumers,
      render: (a) => <span className="text-emerald-400 tabular-nums">{a.normalConsumers}</span>,
    },
    {
      key: 'suspiciousConsumers',
      header: 'Suspicious',
      sortable: true,
      align: 'right',
      sortValue: (a) => a.suspiciousConsumers,
      render: (a) => <span className="font-semibold text-red-400 tabular-nums">{a.suspiciousConsumers}</span>,
    },
    {
      key: 'highRiskConsumers',
      header: 'High / Critical Risk',
      sortable: true,
      align: 'right',
      sortValue: (a) => a.highRiskConsumers,
      render: (a) => <span className="font-semibold text-orange-400 tabular-nums">{a.highRiskConsumers}</span>,
    },
    {
      key: 'distribution',
      header: 'Risk Distribution (L / M / H / C)',
      render: (a) => (
        <span className="font-mono text-xs text-slate-300 tabular-nums">
          {a.lowCount} / {a.mediumCount} / {a.highCount} / {a.criticalCount}
        </span>
      ),
    },
  ];

  return (
    <div className="grid gap-6 xl:grid-cols-12">
      <ChartCard
        title={`Area-Wise Risk Distribution ${isDemo ? '(Sample Demo)' : ''}`}
        subtitle="Low, Medium, High, and Critical risk concentration by neighbourhood or feeder zone"
        className="xl:col-span-5"
      >
        <div className="h-[290px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={areas} margin={{ top: 10, right: 12, left: 0, bottom: 24 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
              <XAxis
                dataKey="area"
                stroke="#64748B"
                fontSize={10}
                angle={-18}
                textAnchor="end"
                interval={0}
              />
              <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
              <Tooltip content={<ChartTooltip valueSuffix=" consumers" />} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="lowCount" name="Low" stackId="a" fill="#22C55E" />
              <Bar dataKey="mediumCount" name="Medium" stackId="a" fill="#EAB308" />
              <Bar dataKey="highCount" name="High" stackId="a" fill="#F97316" />
              <Bar dataKey="criticalCount" name="Critical" stackId="a" fill="#EF4444" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </ChartCard>

      <div className="xl:col-span-7">
        <DataTable
          data={areas}
          columns={columns}
          keyExtractor={(a) => a.area}
          pageSize={6}
          toolbar={
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Area-Wise Consumer Risk Table {isDemo && '(Sample Demo)'}
              </h2>
              <p className="text-xs text-slate-400">
                Click column headers to sort neighbourhoods by suspicious or high-risk concentration
              </p>
            </div>
          }
        />
      </div>
    </div>
  );
};
