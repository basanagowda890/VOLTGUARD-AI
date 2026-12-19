import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { useAppState } from '@/context/AppStateContext';
import { cn } from '@/utils/cn';

export const NotificationDropdown: React.FC = () => {
  const navigate = useNavigate();
  const { notifications, markNotificationRead, markAllNotificationsRead } = useAppState();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Notifications"
        className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-[#0C1423] text-slate-300 transition-colors hover:border-slate-700 hover:text-slate-100"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-blue-500 px-1 text-[10px] font-bold text-white">
            {unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 overflow-hidden rounded-xl border border-slate-700/80 bg-[#111D30] shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <span className="text-xs font-semibold text-slate-100">Notifications</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={markAllNotificationsRead}
                className="text-[11px] font-medium text-blue-400 hover:text-blue-300"
              >
                Mark all read
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  navigate('/early-warning?tab=alerts');
                }}
                className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300"
              >
                Alerts
              </button>
            </div>
          </div>
          <div className="max-h-72 divide-y divide-slate-800/80 overflow-y-auto">
            {notifications.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-400">
                No active early warning notifications. Run AI Detection on a processed dataset to monitor risk alerts.
              </div>
            ) : (
              notifications.slice(0, 6).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    markNotificationRead(n.id);
                    setOpen(false);
                    if (n.route) navigate(n.route);
                  }}
                  className={cn(
                    'w-full px-4 py-3 text-left transition-colors hover:bg-slate-800/50',
                    !n.read && 'bg-blue-500/[0.05]',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-slate-100">{n.title}</span>
                    <span className="shrink-0 text-[10px] text-slate-500">{n.timestamp}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                    {n.message}
                  </p>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
