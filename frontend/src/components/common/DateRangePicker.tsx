import React from 'react';
import { Calendar } from 'lucide-react';
import { cn } from '@/utils/cn';

interface DateRangePickerProps {
  startDate: string;
  endDate: string;
  onStartDateChange: (date: string) => void;
  onEndDateChange: (date: string) => void;
  className?: string;
}

export const DateRangePicker: React.FC<DateRangePickerProps> = ({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  className,
}) => (
  <div className={cn('inline-flex flex-wrap items-center gap-2', className)}>
    <div className="relative flex items-center gap-1.5 rounded-lg border border-slate-700/70 bg-[#0A111F] px-2.5 py-1.5">
      <Calendar className="h-3.5 w-3.5 text-slate-400" />
      <input
        type="date"
        value={startDate}
        onChange={(e) => onStartDateChange(e.target.value)}
        aria-label="Start date"
        className="bg-transparent text-xs text-slate-200 focus:outline-none [color-scheme:dark]"
      />
      <span className="text-xs text-slate-500">to</span>
      <input
        type="date"
        value={endDate}
        onChange={(e) => onEndDateChange(e.target.value)}
        aria-label="End date"
        className="bg-transparent text-xs text-slate-200 focus:outline-none [color-scheme:dark]"
      />
    </div>
  </div>
);
