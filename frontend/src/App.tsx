import React from 'react';
import { BrowserRouter } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import { AuthProvider } from '@/context/AuthContext';
import { AppStateProvider } from '@/context/AppStateContext';
import { SystemHealthProvider } from '@/context/SystemHealthContext';
import { ToastNotifications } from '@/components/common/ToastNotifications';
import { AppRoutes } from '@/routes/AppRoutes';

export const App: React.FC = () => (
  <MotionConfig reducedMotion="user">
    <BrowserRouter>
      <AuthProvider>
        <SystemHealthProvider>
          <AppStateProvider>
            <ToastNotifications />
            <AppRoutes />
          </AppStateProvider>
        </SystemHealthProvider>
      </AuthProvider>
    </BrowserRouter>
  </MotionConfig>
);

export default App;
