import React from 'react';
import { Filter } from 'lucide-react';
import { cn } from '@/utils/cn';

export interface FilterOption {
  label: string;
  value: string;
}

interface FilterDropdownProps {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  options: FilterOption[];
  className?: string;
}

export const FilterDropdown: React.FC<FilterDropdownProps> = ({
  label,
  value,
  onChange,
  options,
  className,
}) => (
  <div className={cn('inline-flex items-center gap-2', className)}>
    {label && <span className="text-xs font-medium text-slate-400 whitespace-nowrap">{label}</span>}
    <div className="relative">
      <Filter className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label ?? 'Filter'}
        className="h-9 rounded-lg border border-slate-700/70 bg-[#0A111F] pl-9 pr-8 text-xs font-medium text-slate-200 transition-colors focus:border-blue-500/70 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  </div>
);
