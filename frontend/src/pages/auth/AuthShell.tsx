import React from 'react';
import { Activity, ShieldCheck, Sparkles, Zap } from 'lucide-react';

interface AuthShellProps {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}

export const AuthShell: React.FC<AuthShellProps> = ({ title, subtitle, children }) => (
  <div className="grid min-h-screen bg-[#080D18] lg:grid-cols-12">
    {/* Left panel — Energy Intelligence Showcase */}
    <div className="relative hidden flex-col justify-between overflow-hidden border-r border-slate-800/80 bg-[#0C1423] p-10 lg:col-span-6 lg:flex xl:col-span-7">
      <div className="pointer-events-none absolute inset-0 bg-grid-subtle bg-grid-24 opacity-80" />
      <div className="pointer-events-none absolute -left-24 -top-24 h-96 w-96 rounded-full bg-blue-600/15 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 right-0 h-96 w-96 rounded-full bg-cyan-500/10 blur-3xl" />

      <div className="relative z-10 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 via-cyan-500 to-violet-500 text-white shadow-md">
          <Zap className="h-5 w-5 fill-current" />
        </div>
        <div>
          <p className="text-base font-extrabold tracking-wide text-slate-50">
            VOLTGUARD <span className="text-cyan-400">AI</span>
          </p>
          <p className="text-xs text-slate-400">Intelligent Electricity Theft Detection</p>
        </div>
      </div>

      <div className="relative z-10 max-w-xl space-y-6">
        <div className="inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs font-medium text-cyan-300">
          <Sparkles className="h-3.5 w-3.5" />
          Software-Only Historical CSV Analytics Platform
        </div>

        <h1 className="text-3xl font-bold leading-tight tracking-tight text-slate-50 xl:text-4xl">
          Detect non-technical losses and anomalous load patterns with explainable AI.
        </h1>

        <p className="text-sm leading-relaxed text-slate-400">
          Analyze historical electricity consumption CSV datasets, benchmark supervised and
          unsupervised anomaly detectors, and triage high-risk consumer profiles for field
          investigation.
        </p>

        <div className="grid gap-3 pt-2 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-[#111D30]/80 p-4">
            <Activity className="h-4 w-4 text-blue-400" />
            <p className="mt-2 text-xs font-semibold text-slate-100">Time-Series Anomaly Scoring</p>
            <p className="mt-1 text-[11px] text-slate-400">
              Identifies zero-read streaks, seasonal baseline drops, and load-factor compression.
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#111D30]/80 p-4">
            <ShieldCheck className="h-4 w-4 text-cyan-400" />
            <p className="mt-2 text-xs font-semibold text-slate-100">Evidence-First Triage</p>
            <p className="mt-1 text-[11px] text-slate-400">
              Presents predictions as suspicious indicators requiring audit—never automated proof.
            </p>
          </div>
        </div>
      </div>

      <div className="relative z-10 flex items-center justify-between border-t border-slate-800/80 pt-5 text-xs text-slate-500">
        <span>Prepared for FastAPI + MySQL + ML Pipeline</span>
        <span>Frontend Demonstration Build</span>
      </div>
    </div>

    {/* Right panel — Form */}
    <div className="flex flex-col justify-center px-6 py-10 sm:px-12 lg:col-span-6 xl:col-span-5">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-8 flex items-center gap-2.5 lg:hidden">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 via-cyan-500 to-violet-500 text-white">
            <Zap className="h-4 w-4 fill-current" />
          </div>
          <div>
            <p className="text-sm font-extrabold text-slate-50">VOLTGUARD AI</p>
            <p className="text-[11px] text-slate-400">Intelligent Electricity Theft Detection</p>
          </div>
        </div>

        <div className="mb-6">
          <h2 className="text-2xl font-bold tracking-tight text-slate-50">{title}</h2>
          <p className="mt-1.5 text-sm text-slate-400">{subtitle}</p>
        </div>

        <div className="mb-5 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-200/90">
          <strong className="font-semibold text-amber-300">Frontend Demo Mode:</strong> Authentication
          currently runs in isolated local demo mode until FastAPI JWT endpoints are connected.
        </div>

        {children}
      </div>
    </div>
  </div>
);
