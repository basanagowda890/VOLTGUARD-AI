import React from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { LoadingState } from '@/components/common/LoadingState';
import { BackendProfileRole } from '@/types';

interface ProtectedRouteProps {
  allowedRoles?: BackendProfileRole[];
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ allowedRoles }) => {
  const { isAuthenticated, loading, user } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#080D18] p-6">
        <div className="w-full max-w-md">
          <LoadingState message="Verifying authenticated VoltGuard AI session..." />
        </div>
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (allowedRoles && user.backendRole && !allowedRoles.includes(user.backendRole)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#080D18] p-6">
        <div className="vg-card max-w-md p-6 text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10 text-red-400">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <h2 className="text-base font-bold text-slate-100">Access Restricted</h2>
          <p className="mt-1 text-xs text-slate-400">
            Your current role ({user.role}) does not permit access to this route.
          </p>
        </div>
      </div>
    );
  }

  return <Outlet />;
};
