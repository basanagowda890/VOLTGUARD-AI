import React, { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from '@/components/layout/AppLayout';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { LoadingState } from '@/components/common/LoadingState';

const LoginPage = lazy(() => import('@/pages/auth/LoginPage').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('@/pages/auth/RegisterPage').then((m) => ({ default: m.RegisterPage })));
const ForgotPasswordPage = lazy(() => import('@/pages/auth/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })));
const ProfilePage = lazy(() => import('@/pages/auth/ProfilePage').then((m) => ({ default: m.ProfilePage })));

// Exactly 9 Main Pages
const DashboardPage = lazy(() => import('@/pages/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const DatasetPage = lazy(() => import('@/pages/dataset/DatasetPage').then((m) => ({ default: m.DatasetPage })));
const ConsumerAnalysisPage = lazy(() => import('@/pages/consumers/ConsumerAnalysisPage').then((m) => ({ default: m.ConsumerAnalysisPage })));
const GeographicalAnalysisPage = lazy(() => import('@/pages/geographical-analysis/GeographicalAnalysisPage').then((m) => ({ default: m.GeographicalAnalysisPage })));
const AIDetectionPage = lazy(() => import('@/pages/detection/AIDetectionPage').then((m) => ({ default: m.AIDetectionPage })));
const EarlyWarningPage = lazy(() => import('@/pages/early-warning/EarlyWarningPage').then((m) => ({ default: m.EarlyWarningPage })));
const ModelPerformancePage = lazy(() => import('@/pages/model-performance/ModelPerformancePage').then((m) => ({ default: m.ModelPerformancePage })));
const InvestigationPage = lazy(() => import('@/pages/investigation/InvestigationPage').then((m) => ({ default: m.InvestigationPage })));
const ReportsPage = lazy(() => import('@/pages/reports/ReportsPage').then((m) => ({ default: m.ReportsPage })));

const RouteFallback: React.FC = () => (
  <div className="py-8">
    <LoadingState message="Loading VoltGuard AI module..." />
  </div>
);

export const AppRoutes: React.FC = () => (
  <Suspense fallback={<RouteFallback />}>
    <Routes>
      {/* Authentication */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />

      {/* Protected 9-Page Workspace */}
      <Route element={<ProtectedRoute />}>
        <Route element={<AppLayout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/dataset" element={<DatasetPage />} />
          <Route path="/consumers" element={<ConsumerAnalysisPage />} />
          <Route path="/geographical-analysis" element={<GeographicalAnalysisPage />} />
          <Route path="/detection" element={<AIDetectionPage />} />
          <Route path="/early-warning" element={<EarlyWarningPage />} />
          <Route path="/model-performance" element={<ModelPerformancePage />} />
          <Route path="/investigation" element={<InvestigationPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/profile" element={<ProfilePage />} />
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  </Suspense>
);
