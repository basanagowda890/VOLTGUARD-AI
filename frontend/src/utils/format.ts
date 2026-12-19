export function formatNumber(value: number, decimals = 0): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

export function formatPct(value: number | null | undefined, decimals = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${value.toFixed(decimals)}%`;
}

export function getRiskColorClasses(risk: 'Low' | 'Medium' | 'High' | 'Critical'): string {
  switch (risk) {
    case 'Low':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400';
    case 'Medium':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-400';
    case 'High':
      return 'border-orange-500/35 bg-orange-500/10 text-orange-400';
    case 'Critical':
      return 'border-red-500/35 bg-red-500/10 text-red-400';
  }
}
