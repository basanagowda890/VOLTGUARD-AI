import React from 'react';
import { Toaster } from 'sonner';

export const ToastNotifications: React.FC = () => (
  <Toaster
    theme="dark"
    position="top-right"
    richColors
    toastOptions={{
      style: {
        background: '#111D30',
        border: '1px solid rgba(148, 163, 184, 0.2)',
        color: '#F8FAFC',
      },
    }}
  />
);
