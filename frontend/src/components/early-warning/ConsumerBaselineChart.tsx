import React from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertBaselinePoint } from '@/types';
import { ChartTooltip } from '@/components/charts/ChartTooltip';

interface ConsumerBaselineChartProps {
  series: AlertBaselinePoint[];
}

export const ConsumerBaselineChart: React.FC<ConsumerBaselineChartProps> = ({ series }) => (
  <div className="h-[290px] w-full">
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={series} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="ewActualGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.32} />
            <stop offset="95%" stopColor="#3B82F6" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
        <XAxis dataKey="date" stroke="#64748B" fontSize={10} tickFormatter={(d) => d.slice(5)} />
        <YAxis stroke="#64748B" fontSize={11} />
        <Tooltip content={<ChartTooltip valueSuffix=" kWh" />} />
        <Area
          type="monotone"
          dataKey="expectedKwh"
          name="Expected Baseline"
          stroke="#22C55E"
          strokeWidth={2}
          strokeDasharray="4 4"
          fill="none"
        />
        <Area
          type="monotone"
          dataKey="actualKwh"
          name="Actual Consumption"
          stroke="#3B82F6"
          strokeWidth={2.5}
          fill="url(#ewActualGrad)"
          dot={(props) => {
            const { cx, cy, payload } = props as {
              cx?: number;
              cy?: number;
              payload?: AlertBaselinePoint;
            };
            if (!cx || !cy || !payload?.isAnomaly) return <g key={payload?.date} />;
            return (
              <circle
                key={payload.date}
                cx={cx}
                cy={cy}
                r={4.5}
                fill="#EF4444"
                stroke="#080D18"
                strokeWidth={1.5}
              />
            );
          }}
        />
      </AreaChart>
    </ResponsiveContainer>
  </div>
);
