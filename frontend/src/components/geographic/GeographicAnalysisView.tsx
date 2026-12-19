import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Layers,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/PageHeader';
import { StatCard } from '@/components/common/StatCard';
import { LoadingState } from '@/components/common/LoadingState';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { RiskBadge } from '@/components/common/RiskBadge';
import { StatusBadge } from '@/components/common/StatusBadge';
import { GeographicMap, PendingMapSelection } from './GeographicMap';
import { GeographicClusterPanel } from './GeographicClusterPanel';
import { AreaRiskAnalysis } from './AreaRiskAnalysis';
import { AreaComparisonPanel } from './AreaComparisonPanel';
import { useAuth } from '@/context/AuthContext';
import { ConsumerListItemDTO, consumerService } from '@/services/consumer.service';
import {
  GeographicConsumerDTO,
  geographicService,
} from '@/services/geographic.service';
import {
  AreaRiskSummary,
  ClusteringMethod,
  GeographicClusterRecord,
  GeographicConsumerRecord,
  InvestigationStatus,
  RiskLevel,
  SelectedMapArea,
} from '@/types';
import { cn } from '@/utils/cn';

interface GeographicAnalysisViewProps {
  onOpenConsumerDetails?: (consumerUuid: string) => void;
}

const RISK_TITLE_MAP: Record<string, RiskLevel> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
};

const INV_TITLE_MAP: Record<string, InvestigationStatus> = {
  pending: 'Pending',
  in_progress: 'Under Review',
  verified: 'Confirmed Suspicious',
  dismissed: 'Normal Usage',
  closed: 'Closed',
};

export const GeographicAnalysisView: React.FC<GeographicAnalysisViewProps> = ({
  onOpenConsumerDetails,
}) => {
  const { user } = useAuth();
  const canAssignLocations = user?.backendRole === 'admin' || user?.backendRole === 'analyst';

  const [rawGeo, setRawGeo] = useState<GeographicConsumerDTO[]>([]);
  const [clusters, setClusters] = useState<GeographicClusterRecord[]>([]);
  const [areaRisk, setAreaRisk] = useState<AreaRiskSummary[]>([]);
  const [availableConsumers, setAvailableConsumers] = useState<ConsumerListItemDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [clusteringMethod, setClusteringMethod] = useState<ClusteringMethod>('K-Means++');
  const [riskFilter, setRiskFilter] = useState<string>('All');
  const [areaFilter, setAreaFilter] = useState<string>('All');

  // Map selection & assignment state
  const [pendingSelection, setPendingSelection] = useState<PendingMapSelection | null>(null);
  const [customAreaLabel, setCustomAreaLabel] = useState('');
  const [confirmedAreas, setConfirmedAreas] = useState<SelectedMapArea[]>([]);
  const [selectedIdsToAssign, setSelectedIdsToAssign] = useState<string[]>([]);
  const [assigning, setAssigning] = useState(false);
  const [selectedConsumerUuid, setSelectedConsumerUuid] = useState<string | null>(null);

  const loadGeoData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const backendMethod = clusteringMethod === 'DBSCAN' ? 'dbscan' : 'kmeans';
    try {
      const [geoRes, clRes, areaRes, consRes] = await Promise.all([
        geographicService.getConsumers(),
        geographicService.getClusters({ method: backendMethod, n_clusters: 3, eps_km: 5.0 }),
        geographicService.getAreaRisk(),
        consumerService.listConsumers({ limit: 100, offset: 0 }).catch(() => ({
          items: [],
          total: 0,
          limit: 100,
          offset: 0,
        })),
      ]);

      setRawGeo(geoRes.items);
      setAvailableConsumers(consRes.items);

      const mappedClusters: GeographicClusterRecord[] = clRes.clusters.map((c) => ({
        cluster_id: c.cluster_id,
        method: c.method === 'DBSCAN' ? 'DBSCAN' : 'K-Means++',
        area: c.area,
        centerLat: c.center_lat,
        centerLng: c.center_lng,
        radiusMeters: 900,
        clusterSize: c.cluster_size,
        suspiciousCount: c.suspicious_count,
        avgRiskScore: c.avg_risk_score,
        isDemo: false,
      }));
      setClusters(mappedClusters);

      const mappedAreas: AreaRiskSummary[] = areaRes.items.map((a) => ({
        area: a.area,
        totalConsumers: a.total_consumers,
        normalConsumers: a.normal_consumers,
        suspiciousConsumers: a.suspicious_consumers,
        highRiskConsumers: a.high_risk_consumers,
        lowCount: a.normal_consumers,
        mediumCount: Math.max(0, a.suspicious_consumers - a.high_risk_consumers),
        highCount: a.high_risk_consumers,
        criticalCount: 0,
        isDemo: false,
      }));
      setAreaRisk(mappedAreas);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch geographical data.');
    } finally {
      setLoading(false);
    }
  }, [clusteringMethod]);

  useEffect(() => {
    void loadGeoData();
  }, [loadGeoData]);

  const mappedConsumers: GeographicConsumerRecord[] = useMemo(() => {
    return rawGeo
      .map((g) => {
        const riskTitle = RISK_TITLE_MAP[g.risk_level ?? 'low'] ?? 'Low';
        const isSusp = g.predicted_label === 'suspicious_requires_review';
        return {
          consumer_id: g.consumer_number,
          latitude: g.latitude,
          longitude: g.longitude,
          area: g.region || g.district || g.state || 'Selected Area',
          feeder_id: g.location_source,
          classification: isSusp ? ('Suspicious' as const) : ('Normal' as const),
          risk_score: g.anomaly_score != null ? Math.round(g.anomaly_score * 100) : null,
          risk_level: riskTitle,
          cluster_id: null,
          dbscan_cluster_id: null,
          avg_consumption: g.average_consumption ?? 0,
          latest_detection_result: isSusp
            ? 'Suspicious anomaly flagged for review'
            : 'Aligned within normal cohort baseline',
          detection_status: INV_TITLE_MAP[g.investigation_status ?? 'pending'] ?? 'Pending',
          location_source:
            g.location_source === 'verified_csv_import'
              ? ('csv_import' as const)
              : g.location_source === 'utility_registry'
                ? ('verified_backend' as const)
                : ('manual_area_assignment' as const),
          isDemo: false,
        };
      })
      .filter((item) => {
        if (riskFilter !== 'All' && item.risk_level !== riskFilter) return false;
        if (areaFilter !== 'All' && item.area !== areaFilter) return false;
        return true;
      });
  }, [areaFilter, rawGeo, riskFilter]);

  const areaOptions = useMemo(
    () => Array.from(new Set(rawGeo.map((g) => g.region || g.district || 'Selected Area'))),
    [rawGeo],
  );

  const selectedRawRecord = useMemo(
    () => rawGeo.find((g) => g.consumer_id === selectedConsumerUuid) ?? rawGeo[0] ?? null,
    [rawGeo, selectedConsumerUuid],
  );

  const handleConfirmLocation = () => {
    if (!pendingSelection) return;
    const label = customAreaLabel.trim() || pendingSelection.suggestedArea || 'Selected Inspection Area';
    const nextArea: SelectedMapArea = {
      id: `AREA-${Date.now().toString().slice(-5)}`,
      area: label,
      latitude: Number(pendingSelection.latitude.toFixed(6)),
      longitude: Number(pendingSelection.longitude.toFixed(6)),
      createdAt: new Date().toISOString(),
      source: pendingSelection.source,
    };
    setConfirmedAreas((prev) => [nextArea, ...prev.filter((a) => a.area !== nextArea.area)]);
    setCustomAreaLabel('');
    toast.success(`Location pinned: ${nextArea.area} (${nextArea.latitude}, ${nextArea.longitude})`);
  };

  const handleAssignSelectedConsumers = async () => {
    const activeArea = confirmedAreas[0];
    if (!activeArea || selectedIdsToAssign.length === 0) return;
    setAssigning(true);
    try {
      const res = await geographicService.saveLocations(
        selectedIdsToAssign.map((uuid) => ({
          consumer_id: uuid,
          latitude: activeArea.latitude,
          longitude: activeArea.longitude,
          region: activeArea.area,
          location_source: 'manual_area_selection',
          verification_status: 'unverified',
        })),
      );
      toast.success(`Saved ${res.saved_count} genuine consumer location mapping(s) in PostgreSQL.`);
      setSelectedIdsToAssign([]);
      setPendingSelection(null);
      await loadGeoData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save consumer locations.');
    } finally {
      setAssigning(false);
    }
  };

  const handleDeleteMapping = async (locationId: string) => {
    try {
      await geographicService.deleteLocation(locationId);
      toast.success('Removed location mapping');
      await loadGeoData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to remove mapping.');
    }
  };

  const totalMapped = rawGeo.length;
  const normalMapped = rawGeo.filter((g) => g.predicted_label !== 'suspicious_requires_review').length;
  const suspiciousMapped = rawGeo.filter(
    (g) => g.predicted_label === 'suspicious_requires_review',
  ).length;
  const highRiskAreas = areaRisk.filter((a) => a.highRiskConsumers > 0).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Geographic Intelligence"
        description="Explore verified consumer coordinates, assign inspection coordinates manually on OpenStreetMap, and analyze K-Means++ & DBSCAN clusters."
        breadcrumbs={[{ label: 'Geographical Analysis' }]}
        actions={
          <button type="button" onClick={() => void loadGeoData()} className="vg-btn-secondary">
            <RefreshCw className="h-4 w-4 text-slate-300" />
            Refresh
          </button>
        }
      />

      <div className="flex items-start gap-2.5 rounded-xl border border-blue-500/25 bg-blue-500/5 px-4 py-3 text-xs text-slate-300">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
        <span>
          <strong>Data Integrity Policy:</strong> Standard SGCC CSV datasets do not include consumer GPS
          coordinates. VoltGuard AI never invents fake coordinates. Pinning an inspection point on the map
          does not assert where a consumer lives unless verified and explicitly mapped by an operator.
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard
          title="Mapped Consumers"
          value={totalMapped}
          subtitle="Genuine database location records"
          icon={<MapPin className="h-5 w-5" />}
          accentColor="blue"
        />
        <StatCard
          title="Normal (Mapped)"
          value={normalMapped}
          subtitle="Within baseline consumption norms"
          icon={<CheckCircle2 className="h-5 w-5" />}
          accentColor="emerald"
        />
        <StatCard
          title="Suspicious (Mapped)"
          value={suspiciousMapped}
          subtitle="Requires field verification"
          icon={<AlertTriangle className="h-5 w-5" />}
          accentColor="red"
        />
        <StatCard
          title="High-Risk Areas"
          value={highRiskAreas}
          subtitle={`${areaRisk.length} distinct areas tracked`}
          icon={<Layers className="h-5 w-5" />}
          accentColor="amber"
        />
        <StatCard
          title="Detected Clusters"
          value={clusters.length}
          subtitle={`${clusteringMethod} (requires ≥3 coordinates)`}
          icon={<Users className="h-5 w-5" />}
          accentColor="violet"
        />
      </div>

      {loading && <LoadingState message="Loading genuine consumer locations & clusters..." />}
      {!loading && error && (
        <ErrorState title="Unable to load geographical data" message={error} onRetry={() => void loadGeoData()} />
      )}

      {!loading && !error && (
        <>
          <div className="vg-card p-4">
            <div className="grid gap-3 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] uppercase tracking-wider text-slate-400">
                  Risk Level Filter
                </label>
                <select
                  value={riskFilter}
                  onChange={(e) => setRiskFilter(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-100"
                >
                  <option value="All">All Risk Levels</option>
                  <option value="Low">Low Risk</option>
                  <option value="Medium">Medium Risk</option>
                  <option value="High">High Risk</option>
                  <option value="Critical">Critical Risk</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] uppercase tracking-wider text-slate-400">
                  Area / Region Filter
                </label>
                <select
                  value={areaFilter}
                  onChange={(e) => setAreaFilter(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-100"
                >
                  <option value="All">All Mapped Areas</option>
                  {areaOptions.map((area) => (
                    <option key={area} value={area}>
                      {area}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] uppercase tracking-wider text-slate-400">
                  Spatial Clustering Method
                </label>
                <select
                  value={clusteringMethod}
                  onChange={(e) => setClusteringMethod(e.target.value as ClusteringMethod)}
                  className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0A111F] px-3 text-xs text-slate-100"
                >
                  <option value="K-Means++">K-Means++ Centroid Clustering</option>
                  <option value="DBSCAN">DBSCAN Haversine Density Clustering</option>
                </select>
              </div>
            </div>
          </div>

          <div className="grid gap-6 xl:grid-cols-12">
            <div className="xl:col-span-8">
              <GeographicMap
                consumers={mappedConsumers}
                clusters={clusters}
                clusteringMethod={clusteringMethod}
                selectedConsumerId={selectedRawRecord?.consumer_number ?? null}
                onSelectConsumer={(rec) => {
                  const match = rawGeo.find((g) => g.consumer_number === rec.consumer_id);
                  if (match) setSelectedConsumerUuid(match.consumer_id);
                }}
                pendingSelection={pendingSelection}
                confirmedAreas={confirmedAreas}
                onMapLocationPick={(pick) => {
                  setPendingSelection(pick);
                  setCustomAreaLabel(pick.suggestedArea);
                }}
              />
            </div>

            <div className="space-y-4 xl:col-span-4">
              <div className="vg-card p-4 space-y-3 text-xs">
                <h3 className="text-sm font-semibold text-slate-100">
                  Interactive Area Pinning & Mapping
                </h3>
                {!pendingSelection ? (
                  <p className="text-slate-400">
                    Click anywhere on the map or search an area above to select a latitude/longitude
                    point for inspection or manual consumer assignment.
                  </p>
                ) : (
                  <div className="space-y-3 rounded-lg border border-cyan-500/30 bg-cyan-500/5 p-3">
                    <div className="font-mono text-[11px] text-cyan-300">
                      Lat: {pendingSelection.latitude.toFixed(6)} · Lng:{' '}
                      {pendingSelection.longitude.toFixed(6)}
                    </div>
                    <input
                      type="text"
                      value={customAreaLabel}
                      onChange={(e) => setCustomAreaLabel(e.target.value)}
                      placeholder="Area label (e.g. Feeder Sector A)"
                      className="h-8 w-full rounded border border-slate-700 bg-[#0A111F] px-2.5 text-slate-100"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={handleConfirmLocation}
                        className="vg-btn-primary flex-1 justify-center py-1.5"
                      >
                        Confirm Location
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingSelection(null)}
                        className="vg-btn-secondary py-1.5"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {canAssignLocations && confirmedAreas.length > 0 && (
                  <div className="space-y-2.5 border-t border-slate-800 pt-3">
                    <p className="font-medium text-slate-200">
                      Assign Processed Consumers to{' '}
                      <span className="text-cyan-300">{confirmedAreas[0].area}</span>
                    </p>
                    {availableConsumers.length === 0 ? (
                      <p className="text-slate-400">
                        No processed consumers found. Process a CSV dataset first to map consumers.
                      </p>
                    ) : (
                      <>
                        <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-800 bg-[#0A111F] p-2">
                          {availableConsumers.slice(0, 30).map((c) => {
                            const checked = selectedIdsToAssign.includes(c.id);
                            return (
                              <label
                                key={c.id}
                                className={cn(
                                  'flex cursor-pointer items-center justify-between rounded px-2 py-1 hover:bg-slate-800/60',
                                  checked && 'bg-blue-500/10',
                                )}
                              >
                                <span className="flex items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      setSelectedIdsToAssign((prev) =>
                                        prev.includes(c.id)
                                          ? prev.filter((id) => id !== c.id)
                                          : [...prev, c.id],
                                      )
                                    }
                                  />
                                  <span className="font-mono text-slate-100">{c.consumer_number}</span>
                                </span>
                                <span className="text-[10px] text-slate-400">
                                  {c.average_consumption?.toFixed(1) ?? 0} kWh
                                </span>
                              </label>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          disabled={assigning || selectedIdsToAssign.length === 0}
                          onClick={() => void handleAssignSelectedConsumers()}
                          className="vg-btn-primary w-full justify-center disabled:opacity-50"
                        >
                          {assigning
                            ? 'Saving to PostgreSQL...'
                            : `Save ${selectedIdsToAssign.length} Mapping(s)`}
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              {selectedRawRecord ? (
                <div className="vg-card p-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <h4 className="font-semibold text-slate-100">
                      Mapped Consumer: <span className="font-mono text-cyan-300">{selectedRawRecord.consumer_number}</span>
                    </h4>
                    <RiskBadge level={RISK_TITLE_MAP[selectedRawRecord.risk_level ?? 'low'] ?? 'Low'} />
                  </div>
                  <div className="text-slate-300">
                    Coords: <span className="font-mono">{selectedRawRecord.latitude.toFixed(6)}, {selectedRawRecord.longitude.toFixed(6)}</span>
                  </div>
                  <div className="text-slate-400">
                    Area: {selectedRawRecord.region || 'Selected Area'} · Source:{' '}
                    <StatusBadge status={selectedRawRecord.verification_status} />
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2">
                    {onOpenConsumerDetails && (
                      <button
                        type="button"
                        onClick={() => onOpenConsumerDetails(selectedRawRecord.consumer_id)}
                        className="inline-flex items-center gap-1 text-blue-400 hover:underline"
                      >
                        View Consumer Dossier <ExternalLink className="h-3 w-3" />
                      </button>
                    )}
                    {canAssignLocations && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteMapping(selectedRawRecord.location_id)}
                        className="inline-flex items-center gap-1 text-red-400 hover:underline"
                      >
                        <Trash2 className="h-3 w-3" /> Remove Pin
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <EmptyState
                  title="No consumer GPS locations mapped"
                  description="Because SGCC datasets contain no geographic coordinates, map coordinates must be explicitly pinned and assigned here or imported from a verified registry."
                />
              )}
            </div>
          </div>

          {rawGeo.length > 0 && (
            <>
              <GeographicClusterPanel
                clusters={clusters}
                method={clusteringMethod}
                onMethodChange={setClusteringMethod}
                isDemo={false}
              />
              <div className="grid gap-6 xl:grid-cols-12">
                <div className="xl:col-span-6">
                  <AreaRiskAnalysis areas={areaRisk} isDemo={false} />
                </div>
                <div className="xl:col-span-6">
                  <AreaComparisonPanel areas={areaRisk} />
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};
