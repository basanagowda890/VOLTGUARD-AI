import React from 'react';
import { Navigate } from 'react-router-dom';

export const ConsumerAnalyticsPage: React.FC = () => (
  <Navigate to="/consumers?tab=consumption" replace />
);
