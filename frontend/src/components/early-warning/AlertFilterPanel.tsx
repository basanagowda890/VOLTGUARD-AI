import React from 'react';
import { Calendar } from 'lucide-react';
import { SearchInput } from '@/components/common/SearchInput';
import { FilterDropdown } from '@/components/common/FilterDropdown';

interface AlertFilterPanelProps {
  search: string;
  onSearchChange: (val: string) => void;
  riskFilter: string;
  onRiskFilterChange: (val: string) => void;
  typeFilter: string;
  onTypeFilterChange: (val: string) => void;
  dateFilter: string;
  onDateFilterChange: (val: string) => void;
  onResetFilters?: () => void;
}

export const AlertFilterPanel: React.FC<AlertFilterPanelProps> = ({
  search,
  onSearchChange,
  riskFilter,
  onRiskFilterChange,
  typeFilter,
  onTypeFilterChange,
  dateFilter,
  onDateFilterChange,
  onResetFilters,
}) => (
  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
    <SearchInput
      value={search}
      onChange={onSearchChange}
      placeholder="Search consumer ID, alert ID, or reason..."
      className="lg:w-72"
      ariaLabel="Search alerts"
    />

    <div className="flex flex-wrap items-center gap-2.5">
      <FilterDropdown
        label="Risk"
        value={riskFilter}
        onChange={onRiskFilterChange}
        options={[
          { label: 'All Risk Levels', value: 'all' },
          { label: 'Critical', value: 'Critical' },
          { label: 'High Priority', value: 'High' },
          { label: 'Medium (Early Warning)', value: 'Medium' },
          { label: 'Low (Normal)', value: 'Low' },
        ]}
      />

      <FilterDropdown
        label="Type"
        value={typeFilter}
        onChange={onTypeFilterChange}
        options={[
          { label: 'All Alert Types', value: 'all' },
          { label: 'Unusual Consumption Reduction', value: 'Unusual Consumption Reduction' },
          { label: 'Unusual Consumption Increase', value: 'Unusual Consumption Increase' },
          { label: 'Repeated Consumption Anomaly', value: 'Repeated Consumption Anomaly' },
          { label: 'Sudden Behaviour Change', value: 'Sudden Behaviour Change' },
          { label: 'Persistent Consumption Deviation', value: 'Persistent Consumption Deviation' },
        ]}
      />

      <div className="relative inline-flex items-center gap-1.5 rounded-lg border border-slate-700/70 bg-[#0A111F] px-2.5 py-1.5">
        <Calendar className="h-3.5 w-3.5 text-slate-400" />
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => onDateFilterChange(e.target.value)}
          aria-label="Filter by alert date"
          className="bg-transparent text-xs text-slate-200 focus:outline-none [color-scheme:dark]"
        />
      </div>

      {onResetFilters && (search || riskFilter !== 'all' || typeFilter !== 'all' || dateFilter) && (
        <button
          type="button"
          onClick={onResetFilters}
          className="text-xs font-medium text-cyan-400 hover:text-cyan-300"
        >
          Reset
        </button>
      )}
    </div>
  </div>
);
