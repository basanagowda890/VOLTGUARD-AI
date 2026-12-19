import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  Database,
  LogOut,
  Menu,
  Search,
  Settings,
  User,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useAppState } from '@/context/AppStateContext';
import { useSystemHealth } from '@/context/SystemHealthContext';
import { NotificationDropdown } from '@/components/early-warning/NotificationDropdown';
import { cn } from '@/utils/cn';

interface TopbarProps {
  onOpenMobileMenu: () => void;
}

export const Topbar: React.FC<TopbarProps> = ({ onOpenMobileMenu }) => {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { loading: healthLoading, snapshot: healthSnapshot, refreshHealth } = useSystemHealth();
  const {
    globalSearchQuery,
    setGlobalSearchQuery,
    datasets,
    activeDatasetId,
  } = useAppState();

  const displayName = user?.fullName ?? 'Authenticated User';
  const displayEmail = user?.email ?? '';
  const displayRole = user?.role ?? 'Viewer';
  const displayInitials = user?.avatarInitials ?? 'VG';
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);

  const activeDataset = datasets.find((d) => d.id === activeDatasetId);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const handleQuickSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!globalSearchQuery.trim()) return;
    navigate(`/consumers?q=${encodeURIComponent(globalSearchQuery.trim())}`);
  };

  return (
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-800/80 bg-[#080D18]/85 px-4 backdrop-blur-md sm:px-6">
      <div className="flex flex-1 items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="rounded-lg border border-slate-800 bg-[#0C1423] p-2 text-slate-300 hover:bg-slate-800 lg:hidden"
        >
          <Menu className="h-4 w-4" />
        </button>

        <form onSubmit={handleQuickSearchSubmit} className="relative hidden max-w-md flex-1 sm:block">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={globalSearchQuery}
            onChange={(e) => setGlobalSearchQuery(e.target.value)}
            placeholder="Search consumer ID, dataset, or press Enter..."
            aria-label="Global search"
            className="h-9 w-full rounded-lg border border-slate-800 bg-[#0C1423] pl-10 pr-3.5 text-xs text-slate-100 placeholder-slate-500 transition-colors focus:border-blue-500/70 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </form>
      </div>

      <div className="flex items-center gap-2.5 sm:gap-3">
        {activeDataset && (
          <button
            type="button"
            onClick={() => navigate('/dataset?tab=view')}
            className="hidden items-center gap-2 rounded-lg border border-slate-800 bg-[#0C1423] px-3 py-1.5 text-xs text-slate-300 transition-colors hover:border-slate-700 hover:text-slate-100 xl:inline-flex"
          >
            <Database className="h-3.5 w-3.5 text-cyan-400" />
            <span className="max-w-[190px] truncate">{activeDataset.name}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => void refreshHealth()}
          title={
            healthSnapshot?.backendOnline
              ? healthSnapshot.databaseConnected
                ? 'FastAPI backend & Supabase PostgreSQL connected (click to re-check)'
                : healthSnapshot.databaseError?.message || 'FastAPI online, PostgreSQL error'
              : healthSnapshot?.backendError?.message || 'Checking FastAPI backend health...'
          }
          className={cn(
            'hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors md:inline-flex',
            healthLoading
              ? 'border-slate-700 bg-slate-800/60 text-slate-300'
              : healthSnapshot?.backendOnline && healthSnapshot.databaseConnected
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                : healthSnapshot?.backendOnline
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15'
                  : 'border-red-500/30 bg-red-500/10 text-red-300 hover:bg-red-500/15',
          )}
        >
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              healthLoading
                ? 'animate-pulse bg-slate-400'
                : healthSnapshot?.backendOnline && healthSnapshot.databaseConnected
                  ? 'bg-emerald-400'
                  : healthSnapshot?.backendOnline
                    ? 'bg-amber-400'
                    : 'bg-red-400',
            )}
          />
          {healthLoading
            ? 'Checking API...'
            : healthSnapshot?.backendOnline && healthSnapshot.databaseConnected
              ? 'API + DB Online'
              : healthSnapshot?.backendOnline
                ? 'API Online · DB Issue'
                : 'Backend Offline'}
        </button>

        <span className="hidden items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 xl:inline-flex">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
          Domain Demo Mode
        </span>

        {/* Notifications */}
        <NotificationDropdown />

        {/* Profile menu */}
        <div className="relative" ref={profileRef}>
          <button
            type="button"
            onClick={() => setProfileOpen((prev) => !prev)}
            className="flex items-center gap-2 rounded-lg border border-slate-800 bg-[#0C1423] py-1 pl-1.5 pr-2.5 transition-colors hover:border-slate-700"
          >
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-gradient-to-br from-blue-500 to-violet-500 text-xs font-bold text-white">
              {displayInitials}
            </div>
            <div className="hidden text-left md:block">
              <p className="text-xs font-semibold leading-none text-slate-100">{displayName}</p>
              <p className="mt-0.5 text-[10px] text-slate-400">{displayRole}</p>
            </div>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          </button>

          {profileOpen && (
            <div className="absolute right-0 mt-2 w-56 overflow-hidden rounded-xl border border-slate-700/80 bg-[#111D30] py-1.5 shadow-2xl">
              <div className="border-b border-slate-800 px-3.5 py-2.5">
                <p className="text-xs font-semibold text-slate-100">{displayName}</p>
                <p className="truncate text-[11px] text-slate-400">{displayEmail}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  navigate('/profile');
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-800/70"
              >
                <User className="h-3.5 w-3.5 text-slate-400" />
                Admin Profile
              </button>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  navigate('/reports');
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-800/70"
              >
                <Settings className="h-3.5 w-3.5 text-slate-400" />
                Reports & Exports
              </button>
              <div className="my-1 border-t border-slate-800" />
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  void logout().then(() => navigate('/login'));
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-xs text-red-400 hover:bg-red-500/10"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
