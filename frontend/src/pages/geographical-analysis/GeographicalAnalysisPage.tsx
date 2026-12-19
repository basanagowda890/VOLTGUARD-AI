import React from 'react';
import { useNavigate } from 'react-router-dom';
import { GeographicAnalysisView } from '@/components/geographic/GeographicAnalysisView';

export const GeographicalAnalysisPage: React.FC = () => {
  const navigate = useNavigate();

  return (
    <GeographicAnalysisView
      onOpenConsumerDetails={(consumerId) => {
        navigate(`/consumers?tab=details&id=${encodeURIComponent(consumerId)}`);
      }}
    />
  );
};

export default GeographicalAnalysisPage;
