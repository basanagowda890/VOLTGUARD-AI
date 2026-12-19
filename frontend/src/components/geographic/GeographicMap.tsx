import React, { useEffect, useState } from 'react';
import {
  Circle,
  CircleMarker,
  LayerGroup,
  LayersControl,
  MapContainer,
  Popup,
  ScaleControl,
  TileLayer,
  Tooltip as LeafletTooltip,
  ZoomControl,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { Crosshair, Loader2, LocateFixed, MapPin, Search } from 'lucide-react';
import {
  ClusteringMethod,
  GeographicClusterRecord,
  GeographicConsumerRecord,
  SelectedMapArea,
} from '@/types';
import {
  geographicService,
  NominatimSearchResult,
} from '@/services/geographic.service';

export interface PendingMapSelection {
  latitude: number;
  longitude: number;
  suggestedArea: string;
  source: 'manual_selection' | 'nominatim_search';
}

interface GeographicMapProps {
  consumers: GeographicConsumerRecord[];
  clusters: GeographicClusterRecord[];
  clusteringMethod: ClusteringMethod;
  selectedConsumerId: string | null;
  onSelectConsumer: (consumer: GeographicConsumerRecord) => void;
  pendingSelection: PendingMapSelection | null;
  confirmedAreas: SelectedMapArea[];
  onMapLocationPick: (pick: PendingMapSelection) => void;
}

function getMarkerColor(c: GeographicConsumerRecord): string {
  if (c.risk_level === 'Critical') return '#EF4444';
  if (c.risk_level === 'High') return '#F97316';
  if (c.risk_level === 'Medium') return '#EAB308';
  return '#22C55E';
}

const MapInteractionBridge: React.FC<{
  focusTarget: [number, number] | null;
  focusZoom: number;
  onMapClick: (lat: number, lng: number) => void;
}> = ({ focusTarget, focusZoom, onMapClick }) => {
  const map = useMap();

  useEffect(() => {
    if (focusTarget) {
      map.flyTo(focusTarget, focusZoom, { duration: 0.65 });
    }
  }, [focusTarget, focusZoom, map]);

  useMapEvents({
    click(e) {
      onMapClick(
        Number(e.latlng.lat.toFixed(6)),
        Number(e.latlng.lng.toFixed(6)),
      );
    },
  });

  return null;
};

export const GeographicMap: React.FC<GeographicMapProps> = ({
  consumers,
  clusters,
  clusteringMethod,
  selectedConsumerId,
  onSelectConsumer,
  pendingSelection,
  confirmedAreas,
  onMapLocationPick,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [nominatimResults, setNominatimResults] = useState<NominatimSearchResult[]>([]);
  const [focusTarget, setFocusTarget] = useState<[number, number] | null>(null);
  const [focusZoom, setFocusZoom] = useState(12);

  const defaultCenter: [number, number] =
    consumers.length > 0
      ? [consumers[0].latitude, consumers[0].longitude]
      : [12.9716, 77.5946];

  const handleGeocodeSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;

    setSearchError(null);
    // Check if query matches an existing mapped consumer or confirmed area first
    const lower = q.toLowerCase();
    const localConsumer = consumers.find(
      (c) =>
        c.consumer_id.toLowerCase().includes(lower) ||
        c.area.toLowerCase().includes(lower),
    );
    if (localConsumer) {
      setFocusTarget([localConsumer.latitude, localConsumer.longitude]);
      setFocusZoom(14);
      onSelectConsumer(localConsumer);
    }

    setSearching(true);
    const { results, error } = await geographicService.searchLocationsNominatim(q);
    setSearching(false);
    setNominatimResults(results);
    if (error) {
      setSearchError(error);
    } else if (results.length === 0 && !localConsumer) {
      setSearchError('No matching city, district, area, or neighbourhood found.');
    }
  };

  const handlePickSearchResult = (res: NominatimSearchResult) => {
    setFocusTarget([res.latitude, res.longitude]);
    setFocusZoom(14);
    setNominatimResults([]);
    setSearchError(null);
    onMapLocationPick({
      latitude: res.latitude,
      longitude: res.longitude,
      suggestedArea: res.shortName,
      source: 'nominatim_search',
    });
  };

  const handleResetView = () => {
    setFocusTarget(defaultCenter);
    setFocusZoom(12);
  };

  return (
    <div className="space-y-3">
      {/* Top Bar: Nominatim City/Area Search + Legend */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1 max-w-xl">
          <form onSubmit={handleGeocodeSearch} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search city, district, area, or neighbourhood (Nominatim)..."
                aria-label="Search city, area, or neighbourhood"
                className="vg-input h-9 pl-10 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={searching}
              className="vg-btn-primary h-9 px-3.5 text-xs"
            >
              {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Search'}
            </button>
            <button
              type="button"
              onClick={handleResetView}
              title="Reset map viewport"
              className="vg-btn-secondary h-9 px-2.5 text-xs"
            >
              <LocateFixed className="h-3.5 w-3.5" />
            </button>
          </form>

          {nominatimResults.length > 0 && (
            <div className="absolute left-0 right-12 z-[450] mt-1.5 overflow-hidden rounded-xl border border-slate-700 bg-[#111D30] shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5 text-[10px] text-slate-400">
                <span>Geocoding results (© OpenStreetMap Nominatim)</span>
                <button
                  type="button"
                  onClick={() => setNominatimResults([])}
                  className="text-slate-400 hover:text-slate-200"
                >
                  Close
                </button>
              </div>
              <ul className="max-h-56 divide-y divide-slate-800/80 overflow-y-auto">
                {nominatimResults.map((res) => (
                  <li key={res.placeId}>
                    <button
                      type="button"
                      onClick={() => handlePickSearchResult(res)}
                      className="flex w-full items-start gap-2.5 px-3 py-2 text-left text-xs transition-colors hover:bg-slate-800/70"
                    >
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-400" />
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-100">{res.shortName}</p>
                        <p className="truncate text-[11px] text-slate-400">{res.displayName}</p>
                        <p className="font-mono text-[10px] text-cyan-300 tabular-nums">
                          {res.latitude.toFixed(6)}, {res.longitude.toFixed(6)}
                        </p>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {searchError && (
            <p className="mt-1.5 text-[11px] text-amber-300">{searchError}</p>
          )}
        </div>

        {/* Marker Colour Legend */}
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#38BDF8] ring-2 ring-cyan-400/30" />
            Selected Pin
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#22C55E]" />
            Normal
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#EAB308]" />
            Medium Risk
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#F97316]" />
            High Risk
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#EF4444]" />
            Critical
          </span>
        </div>
      </div>

      {/* Click hint bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B1322] px-3 py-2 text-[11px] text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <Crosshair className="h-3.5 w-3.5 text-cyan-400" />
          Click anywhere on the map to place a location marker and capture Latitude / Longitude.
        </span>
        <span className="text-slate-500">Geocoding powered by OpenStreetMap Nominatim</span>
      </div>

      {/* Large Interactive Leaflet Map */}
      <div className="relative h-[530px] w-full overflow-hidden rounded-xl border border-slate-700/80 shadow-lg">
        <MapContainer
          center={defaultCenter}
          zoom={12}
          zoomControl={false}
          className="z-10 h-full w-full cursor-crosshair"
        >
          <ZoomControl position="bottomright" />
          <ScaleControl position="bottomleft" />
          <MapInteractionBridge
            focusTarget={focusTarget}
            focusZoom={focusZoom}
            onMapClick={(lat, lng) =>
              onMapLocationPick({
                latitude: lat,
                longitude: lng,
                suggestedArea: 'Selected Area',
                source: 'manual_selection',
              })
            }
          />

          <LayersControl position="topright">
            <LayersControl.BaseLayer checked name="Dark Intelligence Map">
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; CARTO'
                url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
              />
            </LayersControl.BaseLayer>
            <LayersControl.BaseLayer name="OpenStreetMap Standard">
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
            </LayersControl.BaseLayer>

            <LayersControl.Overlay checked name="Spatial Clusters">
              <LayerGroup>
                {clusters.map((cluster) => (
                  <Circle
                    key={cluster.cluster_id}
                    center={[cluster.centerLat, cluster.centerLng]}
                    radius={cluster.radiusMeters}
                    pathOptions={{
                      color: clusteringMethod === 'DBSCAN' ? '#8B5CF6' : '#06B6D4',
                      fillColor: clusteringMethod === 'DBSCAN' ? '#8B5CF6' : '#06B6D4',
                      fillOpacity: 0.12,
                      weight: 1.8,
                      dashArray: '5 5',
                    }}
                  >
                    <LeafletTooltip direction="top" sticky>
                      <div className="text-xs">
                        <strong>{cluster.cluster_id}</strong> ({cluster.method}) • {cluster.area}
                        <br />
                        Size: {cluster.clusterSize} • Suspicious: {cluster.suspiciousCount}
                      </div>
                    </LeafletTooltip>
                  </Circle>
                ))}
              </LayerGroup>
            </LayersControl.Overlay>

            <LayersControl.Overlay checked name="Selected Areas">
              <LayerGroup>
                {confirmedAreas.map((area) => (
                  <Circle
                    key={area.id}
                    center={[area.latitude, area.longitude]}
                    radius={450}
                    pathOptions={{
                      color: '#3B82F6',
                      fillColor: '#3B82F6',
                      fillOpacity: 0.1,
                      weight: 1.5,
                    }}
                  >
                    <LeafletTooltip direction="top">
                      <span className="text-xs font-semibold">{area.area}</span>
                    </LeafletTooltip>
                  </Circle>
                ))}
              </LayerGroup>
            </LayersControl.Overlay>

            <LayersControl.Overlay checked name="Consumer Markers">
              <LayerGroup>
                {consumers.map((c) => {
                  const color = getMarkerColor(c);
                  const isSelected = c.consumer_id === selectedConsumerId;
                  return (
                    <CircleMarker
                      key={`${c.consumer_id}-${c.latitude}-${c.longitude}`}
                      center={[c.latitude, c.longitude]}
                      radius={isSelected ? 10 : c.classification === 'Suspicious' ? 8 : 6.5}
                      pathOptions={{
                        color: isSelected ? '#F8FAFC' : color,
                        fillColor: color,
                        fillOpacity: 0.88,
                        weight: isSelected ? 2.5 : 1.5,
                      }}
                      eventHandlers={{
                        click: () => onSelectConsumer(c),
                      }}
                    >
                      <Popup>
                        <div className="min-w-[225px] space-y-1.5 text-xs">
                          <div className="flex items-center justify-between gap-2 border-b border-slate-700/70 pb-1.5">
                            <span className="font-mono text-sm font-bold text-cyan-300">
                              {c.consumer_id}
                            </span>
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{ backgroundColor: `${color}22`, color }}
                            >
                              {c.classification}
                            </span>
                          </div>
                          <p>
                            <span className="text-slate-400">Risk Score:</span>{' '}
                            <strong className="text-slate-100">
                              {c.risk_score !== null
                                ? `${c.risk_score} / 100 (${c.risk_level})`
                                : 'Unavailable'}
                            </strong>
                          </p>
                          <p>
                            <span className="text-slate-400">Avg Consumption:</span>{' '}
                            <strong className="text-slate-100">
                              {c.avg_consumption.toFixed(2)} kWh/d
                            </strong>
                          </p>
                          <p>
                            <span className="text-slate-400">Area:</span>{' '}
                            <span className="text-slate-200">{c.area}</span>
                          </p>
                          <p className="text-[10px] text-amber-300">
                            {c.location_source === 'manual_area_assignment'
                              ? 'Manually Assigned Area Location (Unverified)'
                              : c.location_source === 'csv_import'
                                ? 'Uploaded Location CSV'
                                : c.isDemo
                                  ? 'Demonstration Fixture Coordinate'
                                  : 'Verified Backend Coordinate'}
                          </p>
                          <p className="pt-0.5 text-[11px] leading-snug text-slate-300">
                            <span className="text-slate-400">Latest Detection:</span>{' '}
                            {c.latest_detection_result}
                          </p>
                        </div>
                      </Popup>
                    </CircleMarker>
                  );
                })}
              </LayerGroup>
            </LayersControl.Overlay>
          </LayersControl>

          {/* Active Pending / Selected Location Pin */}
          {pendingSelection && (
            <CircleMarker
              center={[pendingSelection.latitude, pendingSelection.longitude]}
              radius={11}
              pathOptions={{
                color: '#F8FAFC',
                fillColor: '#06B6D4',
                fillOpacity: 0.9,
                weight: 3,
              }}
            >
              <Popup>
                <div className="space-y-1 text-xs">
                  <p className="font-semibold text-cyan-300">Selected Location Pin</p>
                  <p className="font-mono text-slate-200">
                    Lat: {pendingSelection.latitude.toFixed(6)}
                    <br />
                    Lng: {pendingSelection.longitude.toFixed(6)}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Confirm this location in the side panel to assign consumers.
                  </p>
                </div>
              </Popup>
            </CircleMarker>
          )}
        </MapContainer>
      </div>
    </div>
  );
};
