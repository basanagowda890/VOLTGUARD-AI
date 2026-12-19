import React from 'react';
import { LoadingSpinner } from './LoadingSpinner';

interface LoadingStateProps {
  message?: string;
}

export const LoadingState: React.FC<LoadingStateProps> = ({
  message = 'Loading VoltGuard AI view...',
}) => (
  <div className="vg-card flex min-h-[220px] items-center justify-center p-8">
    <LoadingSpinner size="lg" label={message} />
  </div>
);
