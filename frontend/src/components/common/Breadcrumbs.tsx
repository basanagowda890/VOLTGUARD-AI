import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Home } from 'lucide-react';

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

interface BreadcrumbsProps {
  items: BreadcrumbItem[];
}

export const Breadcrumbs: React.FC<BreadcrumbsProps> = ({ items }) => (
  <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-slate-400">
    <Link
      to="/"
      className="inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:text-slate-200"
    >
      <Home className="h-3.5 w-3.5" />
      <span className="sr-only sm:not-sr-only">Overview</span>
    </Link>
    {items.map((item, idx) => (
      <React.Fragment key={`${item.label}-${idx}`}>
        <ChevronRight className="h-3.5 w-3.5 text-slate-600" />
        {item.to && idx < items.length - 1 ? (
          <Link to={item.to} className="rounded px-1 py-0.5 transition-colors hover:text-slate-200">
            {item.label}
          </Link>
        ) : (
          <span className="font-medium text-slate-200">{item.label}</span>
        )}
      </React.Fragment>
    ))}
  </nav>
);
