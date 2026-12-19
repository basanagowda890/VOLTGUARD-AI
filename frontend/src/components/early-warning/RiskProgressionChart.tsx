import React from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RiskTimelineStep } from '@/types';
import { ChartTooltip } from '@/components/charts/ChartTooltip';

interface RiskProgressionChartProps {
  timeline: RiskTimelineStep[];
}

export const RiskProgressionChart: React.FC<RiskProgressionChartProps> = ({ timeline }) => (
  <div className="h-[250px] w-full">
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={timeline} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
        <XAxis dataKey="period" stroke="#64748B" fontSize={11} />
        <YAxis domain={[0, 100]} stroke="#64748B" fontSize={11} />
        <Tooltip content={<ChartTooltip valueSuffix=" / 100" />} />
        <Line
          type="monotone"
          dataKey="riskScore"
          name="Risk Indicator Score"
          stroke="#F59E0B"
          strokeWidth={2.5}
          dot={{ r: 5, fill: '#F59E0B', stroke: '#080D18', strokeWidth: 2 }}
          activeDot={{ r: 6 }}
        />
      </LineChart>
    </ResponsiveContainer>
  </div>
);
