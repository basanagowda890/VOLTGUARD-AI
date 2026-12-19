import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  BrainCircuit,
  ClipboardCheck,
  Database,
  FileBarChart2,
  LayoutDashboard,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
  Radar,
  Siren,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { cn } from '@/utils/cn';

interface NavItem {
  label: string;
  to: string;
  icon: React.ReactNode;
  end?: boolean;
}

const MAIN_NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', to: '/', icon: <LayoutDashboard className="h-4 w-4" />, end: true },
  { label: 'Dataset', to: '/dataset', icon: <Database className="h-4 w-4" /> },
  { label: 'Consumer Analysis', to: '/consumers', icon: <Users className="h-4 w-4" /> },
  { label: 'Geographical Analysis', to: '/geographical-analysis', icon: <MapPin className="h-4 w-4" /> },
  { label: 'AI Detection', to: '/detection', icon: <Radar className="h-4 w-4" /> },
  { label: 'Early Warning', to: '/early-warning', icon: <Siren className="h-4 w-4" /> },
  { label: 'Model Performance', to: '/model-performance', icon: <BarChart3 className="h-4 w-4" /> },
  { label: 'Investigation', to: '/investigation', icon: <ClipboardCheck className="h-4 w-4" /> },
  { label: 'Reports', to: '/reports', icon: <FileBarChart2 className="h-4 w-4" /> },
];

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}) => {
  const renderNavContent = (isMobileDrawer: boolean) => {
    const isCollapsed = !isMobileDrawer && collapsed;

    return (
      <div className="flex h-full flex-col border-r border-slate-800/80 bg-[#0C1423]">
        {/* Brand Header */}
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-800/80 px-3.5">
          <NavLink
            to="/"
            onClick={isMobileDrawer ? onCloseMobile : undefined}
            className="flex items-center gap-2.5 overflow-hidden"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 via-cyan-500 to-violet-500 text-white shadow-sm">
              <Zap className="h-4 w-4 fill-current" />
            </div>
            {!isCollapsed && (
              <div className="min-w-0">
                <p className="truncate text-sm font-extrabold tracking-wide text-slate-50">
                  VOLTGUARD <span className="text-cyan-400">AI</span>
                </p>
                <p className="truncate text-[10px] font-medium text-slate-400">
                  Intelligent Theft Detection
                </p>
              </div>
            )}
          </NavLink>

          {isMobileDrawer ? (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 lg:inline-flex"
            >
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          )}
        </div>

        {/* Exactly 8 Main Navigation Pages */}
        <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-2.5 py-5">
          {!isCollapsed && (
            <p className="mb-2 px-2.5 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
              Platform Modules
            </p>
          )}
          <ul className="space-y-1">
            {MAIN_NAV_ITEMS.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  onClick={isMobileDrawer ? onCloseMobile : undefined}
                  title={isCollapsed ? item.label : undefined}
                  className={({ isActive }) =>
                    cn(
                      'group flex items-center gap-3 rounded-lg px-3 py-2.5 text-[13px] font-medium transition-all',
                      isCollapsed && 'justify-center px-2',
                      isActive
                        ? 'bg-blue-500/15 text-blue-300 shadow-[inset_2px_0_0_0_#3B82F6]'
                        : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100',
                    )
                  }
                >
                  <span className="shrink-0">{item.icon}</span>
                  {!isCollapsed && <span className="truncate">{item.label}</span>}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>

        {/* Software-Only Historical CSV Notice */}
        <div className="shrink-0 border-t border-slate-800/80 p-3">
          {isCollapsed ? (
            <div
              title="Software-Only Historical CSV Analytics"
              className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-[#080D18] text-cyan-400"
            >
              <BrainCircuit className="h-4 w-4" />
            </div>
          ) : (
            <div className="rounded-xl border border-slate-800 bg-[#080D18]/90 p-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
                  <Activity className="h-3.5 w-3.5 text-cyan-400" />
                  Historical CSV Mode
                </span>
                <span className="rounded-full bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-medium text-cyan-300">
                  Demo
                </span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                Software-only platform prepared for FastAPI, MySQL & ML integration.
              </p>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-30 hidden transition-all duration-200 lg:block',
          collapsed ? 'w-[72px]' : 'w-64',
        )}
      >
        {renderNavContent(false)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
          <div
            onClick={onCloseMobile}
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm"
          />
          <aside className="fixed inset-y-0 left-0 z-10 w-68 max-w-[82vw]">
            {renderNavContent(true)}
          </aside>
        </div>
      )}
    </>
  );
};
