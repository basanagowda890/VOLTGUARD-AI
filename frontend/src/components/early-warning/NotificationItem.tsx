import React from 'react';
import { Bell, Check, ExternalLink } from 'lucide-react';
import { NotificationItem as NotificationModel } from '@/types';
import { cn } from '@/utils/cn';

interface NotificationItemProps {
  item: NotificationModel;
  onMarkRead: (id: string) => void;
  onNavigate?: (item: NotificationModel) => void;
}

const SEVERITY_ACCENT: Record<NotificationModel['severity'], string> = {
  danger: 'border-red-500/30 bg-red-500/10 text-red-400',
  warning: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  info: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300',
  success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
};

export const NotificationItem: React.FC<NotificationItemProps> = ({
  item,
  onMarkRead,
  onNavigate,
}) => (
  <div
    className={cn(
      'flex flex-col gap-3 rounded-xl border p-4 transition-colors sm:flex-row sm:items-start sm:justify-between',
      item.read
        ? 'border-slate-800/90 bg-[#0B1322]/70'
        : 'border-blue-500/35 bg-blue-500/[0.06]',
    )}
  >
    <div className="flex items-start gap-3 min-w-0">
      <div
        className={cn(
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border',
          SEVERITY_ACCENT[item.severity],
        )}
      >
        <Bell className="h-4 w-4" />
      </div>
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          {!item.read && (
            <span className="h-2 w-2 rounded-full bg-blue-400" aria-label="Unread" />
          )}
          <h3 className="text-xs font-semibold text-slate-100 sm:text-sm">{item.title}</h3>
          {item.category && (
            <span className="rounded-md border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] font-medium text-cyan-300">
              {item.category}
            </span>
          )}
        </div>
        <p className="text-xs leading-relaxed text-slate-400">{item.message}</p>
        <p className="text-[11px] text-slate-500">{item.timestamp}</p>
      </div>
    </div>

    <div className="flex shrink-0 items-center gap-2">
      {!item.read && (
        <button
          type="button"
          onClick={() => onMarkRead(item.id)}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-[#0E182B] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-emerald-500/50 hover:text-emerald-300"
        >
          <Check className="h-3 w-3" />
          Mark Read
        </button>
      )}
      {item.route && onNavigate && (
        <button
          type="button"
          onClick={() => onNavigate(item)}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-[#0E182B] px-2.5 py-1.5 text-[11px] font-medium text-blue-300 hover:border-blue-500/50"
        >
          Open
          <ExternalLink className="h-3 w-3" />
        </button>
      )}
    </div>
  </div>
);
