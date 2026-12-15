import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useApiIsLoaded,
  useApiLoadingStatus,
  useMap,
  useMapsLibrary,
  APILoadingStatus,
} from '@vis.gl/react-google-maps';
import {
  Car,
  Compass,
  ExternalLink,
  Footprints,
  Layers,
  LocateFixed,
  Maximize2,
  Minimize2,
  Navigation,
  Phone,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  DirectoryRecord,
  ResolvedLocation,
  RouteSummary,
} from '../types/directory';
import {
  buildFullAddress,
  formatDistance,
  formatDuration,
  getRecordProviders,
  STATE_CAMERA_CENTERS,
} from '../utils/directoryLogic';
import type { SelectedPlaceFocus } from './UnifiedSearchBar';

interface MarkerEntryProps {
  record: DirectoryRecord;
  location: ResolvedLocation;
  isSelected: boolean;
  isHovered: boolean;
  zIndex: number;
  onSelect: (
    record: DirectoryRecord,
    marker: google.maps.marker.AdvancedMarkerElement | null
  ) => void;
  onHover: (id: string | null) => void;
}

const DirectoryMarkerItem: React.FC<MarkerEntryProps> = React.memo(
  ({
    record,
    location,
    isSelected,
    isHovered,
    zIndex,
    onSelect,
    onHover,
  }) => {
    const [markerRef, marker] = useAdvancedMarkerRef();

    const isSourceListed = record.remittance_status === 'source_listed';
    const background = isSelected
      ? '#22d3ee'
      : isHovered
        ? '#38bdf8'
        : isSourceListed
          ? '#0891b2'
          : '#d97706';
    const borderColor = isSelected ? '#ecfeff' : '#082f49';
    const glyphColor = isSelected ? '#082f49' : '#f8fafc';

    return (
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: location.lat, lng: location.lng }}
        title={record.name}
        zIndex={zIndex}
        onClick={() => onSelect(record, marker)}
        onMouseEnter={() => onHover(record.id)}
        onMouseLeave={() => onHover(null)}
      >
        <Pin
          background={background}
          borderColor={borderColor}
          glyphColor={glyphColor}
          scale={isSelected ? 1.25 : isHovered ? 1.12 : 0.96}
        />
      </AdvancedMarker>
    );
  }
);

interface RouteOverlayProps {
  origin: { lat: number; lng: number } | null;
  destination: ResolvedLocation | null;
  destinationName: string;
  travelMode: 'DRIVING' | 'WALKING';
  onRouteComputed: (summary: RouteSummary | null) => void;
  onRouteError: (msg: string | null) => void;
}

/**
 * Renders live routes using modern Routes API JS SDK wrapper (Route.computeRoutes).
 * Doc: https://developers.google.com/maps/documentation/javascript/routes?utm_campaign=gmp_mcp_codeassist_v1_aistudio
 */
const RouteOverlayController: React.FC<RouteOverlayProps> = ({
  origin,
  destination,
  destinationName,
  travelMode,
  onRouteComputed,
  onRouteError,
}) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);

  useEffect(() => {
    const clearPolylines = () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };

    clearPolylines();
    onRouteError(null);

    if (!map || !routesLib || !origin || !destination) {
      onRouteComputed(null);
      return;
    }

    let cancelled = false;

    const runRoute = async () => {
      try {
        // Use modern Route.computeRoutes (never legacy DirectionsService)
        const RouteClass = (routesLib as unknown as {
          Route?: {
            computeRoutes: (
              req: Record<string, unknown>
            ) => Promise<{
              routes?: Array<{
                distanceMeters?: number;
                durationMillis?: number;
                viewport?: google.maps.LatLngBounds;
                createPolylines: () => google.maps.Polyline[];
              }>;
            }>;
          };
        }).Route;

        if (!RouteClass?.computeRoutes) {
          onRouteError('Servicio de rutas no disponible en este momento.');
          return;
        }

        const { routes } = await RouteClass.computeRoutes({
          origin: { lat: origin.lat, lng: origin.lng },
          destination: { lat: destination.lat, lng: destination.lng },
          travelMode,
          fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
        });

        if (cancelled) return;

        const primaryRoute = routes?.[0];
        if (!primaryRoute) {
          onRouteError('No se encontró una ruta disponible hasta este negocio.');
          onRouteComputed(null);
          return;
        }

        const newPolylines = primaryRoute.createPolylines();
        newPolylines.forEach((polyline) => {
          polyline.setOptions({
            strokeColor: '#22d3ee',
            strokeOpacity: 0.92,
            strokeWeight: 5,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = newPolylines;

        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport, {
            top: 48,
            right: 48,
            bottom: 48,
            left: 48,
          });
        }

        onRouteComputed({
          destinationId: destination.id,
          destinationName,
          distanceMeters: primaryRoute.distanceMeters ?? 0,
          durationMillis: primaryRoute.durationMillis ?? 0,
          travelMode,
        });
      } catch (err) {
        if (cancelled) return;
        const msg = String(err instanceof Error ? err.message : err || '');
        if (
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('OVER_QUERY_LIMIT') ||
          msg.includes('429')
        ) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onRouteError('No se pudo calcular la ruta en tiempo real.');
        onRouteComputed(null);
      }
    };

    void runRoute();

    return () => {
      cancelled = true;
      clearPolylines();
    };
  }, [
    map,
    routesLib,
    origin,
    destination,
    destinationName,
    travelMode,
    onRouteComputed,
    onRouteError,
  ]);

  return null;
};

function getRecordLocation(
  rec: DirectoryRecord,
  resolvedById: Record<string, ResolvedLocation>
): ResolvedLocation | null {
  if (resolvedById[rec.id]) return resolvedById[rec.id];
  if (rec.lat != null && rec.lng != null) {
    return {
      id: rec.id,
      lat: rec.lat,
      lng: rec.lng,
      formattedAddress: buildFullAddress(rec),
      displayName: rec.name,
      source: 'exact_gps',
      resolvedAt: Date.now(),
    };
  }
  return null;
}

interface CameraSyncProps {
  selectedLocation: ResolvedLocation | null;
  placeFocus: SelectedPlaceFocus | null;
  activeCountryCode?: string;
  activeStateCode: string;
  activeScope: 'priority' | 'all';
  fitTrigger: number;
  pinnedLocations: ResolvedLocation[];
  userLocation: { lat: number; lng: number } | null;
}

const CameraController: React.FC<CameraSyncProps> = ({
  selectedLocation,
  placeFocus,
  activeCountryCode = '',
  activeStateCode,
  activeScope,
  fitTrigger,
  pinnedLocations,
  userLocation,
}) => {
  const map = useMap();

  useEffect(() => {
    if (!map || !selectedLocation) return;
    map.panTo({ lat: selectedLocation.lat, lng: selectedLocation.lng });
    const currentZoom = map.getZoom() ?? 10;
    if (currentZoom < 14) {
      map.setZoom(15);
    }
  }, [map, selectedLocation]);

  useEffect(() => {
    if (!map || !placeFocus) return;
    if (placeFocus.viewport) {
      map.fitBounds(placeFocus.viewport);
    } else {
      map.panTo({ lat: placeFocus.lat, lng: placeFocus.lng });
      map.setZoom(12);
    }
  }, [map, placeFocus]);

  useEffect(() => {
    if (!map || selectedLocation || placeFocus) return;
    const countryPresetKey = activeCountryCode ? `${activeCountryCode}_COUNTRY` : '';
    const preset =
      (activeStateCode && STATE_CAMERA_CENTERS[activeStateCode]) ||
      (countryPresetKey && STATE_CAMERA_CENTERS[countryPresetKey]) ||
      (activeScope === 'priority'
        ? STATE_CAMERA_CENTERS.PRIORITY
        : STATE_CAMERA_CENTERS.ALL) ||
      STATE_CAMERA_CENTERS.US;
    map.panTo(preset.center);
    map.setZoom(preset.zoom);
  }, [map, activeCountryCode, activeStateCode, activeScope, selectedLocation, placeFocus]);

  useEffect(() => {
    if (!map || fitTrigger === 0) return;
    const points: Array<{ lat: number; lng: number }> = pinnedLocations.map((p) => ({
      lat: p.lat,
      lng: p.lng,
    }));
    if (userLocation) points.push(userLocation);
    if (points.length === 0) return;

    if (points.length === 1) {
      map.panTo(points[0]);
      map.setZoom(15);
      return;
    }

    const bounds = new google.maps.LatLngBounds();
    points.forEach((pt) => bounds.extend(pt));
    map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
  }, [map, fitTrigger, pinnedLocations, userLocation]);

  return null;
};

interface ConnectedMiniMapProps {
  recordsById: Record<string, DirectoryRecord>;
  resolvedById: Record<string, ResolvedLocation>;
  visibleRecords: DirectoryRecord[];
  selectedRecord: DirectoryRecord | null;
  hoveredRecordId: string | null;
  onSelectRecord: (record: DirectoryRecord) => void;
  onHoverRecord: (id: string | null) => void;
  onBatchLocateVisible: () => void;
  isBatchLocating: boolean;
  locatingRecordId: string | null;
  placeFocus: SelectedPlaceFocus | null;
  onClearPlaceFocus: () => void;
  userLocation: { lat: number; lng: number } | null;
  onRequestMyLocation: () => void;
  activeCountryCode?: string;
  activeStateCode: string;
  activeScope: 'priority' | 'all';
  isExpanded: boolean;
  onToggleExpand: () => void;
  routeTarget: DirectoryRecord | null;
  onStartRoute: (record: DirectoryRecord) => void;
  onClearRoute: () => void;
  onStartPhoneCall?: (record: DirectoryRecord) => void;
  onCompressMap?: () => void;
  mapNotice: string | null;
}

export const ConnectedMiniMap: React.FC<ConnectedMiniMapProps> = ({
  recordsById,
  resolvedById,
  visibleRecords,
  selectedRecord,
  hoveredRecordId,
  onSelectRecord,
  onHoverRecord,
  onBatchLocateVisible,
  isBatchLocating,
  locatingRecordId,
  placeFocus,
  onClearPlaceFocus,
  userLocation,
  onRequestMyLocation,
  activeCountryCode = '',
  activeStateCode,
  activeScope,
  isExpanded,
  onToggleExpand,
  routeTarget,
  onStartRoute,
  onClearRoute,
  onStartPhoneCall,
  onCompressMap,
  mapNotice,
}) => {
  const isLoaded = useApiIsLoaded();
  const loadingStatus = useApiLoadingStatus();
  const [mapTypeId, setMapTypeId] = useState<'roadmap' | 'hybrid' | 'terrain'>('roadmap');
  const [mapColorScheme, setMapColorScheme] = useState<'LIGHT' | 'DARK'>('LIGHT');
  const [fitTrigger, setFitTrigger] = useState(0);
  const [travelMode, setTravelMode] = useState<'DRIVING' | 'WALKING'>('DRIVING');
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [infoAnchor, setInfoAnchor] =
    useState<google.maps.marker.AdvancedMarkerElement | null>(null);
  const [infoVisible, setInfoVisible] = useState(false);

  const pinnedEntries = useMemo(() => {
    const picked = new Map<string, ResolvedLocation>();
    if (selectedRecord) {
      const selLoc = getRecordLocation(selectedRecord, resolvedById);
      if (selLoc) picked.set(selectedRecord.id, selLoc);
    }
    if (routeTarget) {
      const rtLoc = getRecordLocation(routeTarget, resolvedById);
      if (rtLoc) picked.set(routeTarget.id, rtLoc);
    }
    for (const rec of visibleRecords) {
      if (recordsById[rec.id]) {
        const loc = getRecordLocation(rec, resolvedById);
        if (loc) picked.set(rec.id, loc);
      }
    }
    if (picked.size < 40) {
      for (const loc of Object.values(resolvedById)) {
        if (picked.size >= 40) break;
        if (!picked.has(loc.id) && recordsById[loc.id]) {
          picked.set(loc.id, loc);
        }
      }
    }
    return Array.from(picked.values()).sort((a, b) => b.lat - a.lat);
  }, [resolvedById, recordsById, visibleRecords, selectedRecord, routeTarget]);

  const selectedLocation = selectedRecord
    ? getRecordLocation(selectedRecord, resolvedById)
    : null;

  const routeDestinationLocation = routeTarget
    ? getRecordLocation(routeTarget, resolvedById)
    : null;

  const routeOrigin = useMemo(() => {
    if (userLocation) return userLocation;
    if (placeFocus) return { lat: placeFocus.lat, lng: placeFocus.lng };
    return null;
  }, [userLocation, placeFocus]);

  const handleMarkerSelect = useCallback(
    (
      record: DirectoryRecord,
      marker: google.maps.marker.AdvancedMarkerElement | null
    ) => {
      onSelectRecord(record);
      setInfoAnchor(marker);
      setInfoVisible(true);
    },
    [onSelectRecord]
  );

  // Count how many visible cards on this page still need geocoding
  const unlocatedVisibleCount = useMemo(
    () =>
      visibleRecords
        .slice(0, 16)
        .filter((r) => !resolvedById[r.id] && (r.lat == null || r.lng == null)).length,
    [visibleRecords, resolvedById]
  );

  const mapFailed =
    loadingStatus === APILoadingStatus.FAILED ||
    loadingStatus === APILoadingStatus.AUTH_FAILURE;

  return (
    <section
      id="minimapa"
      aria-label="Minimapa conectado de Google Maps Platform"
      className="flex flex-col overflow-hidden rounded-2xl border border-slate-800/90 bg-[#0e141c]"
    >
      {/* Mini-map Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-100">
            Minimapa en tiempo real
          </h2>
          <p className="text-xs text-slate-400 tabular-nums">
            {pinnedEntries.length}{' '}
            {pinnedEntries.length === 1
              ? 'ubicación resuelta'
              : 'ubicaciones resueltas'}
            {placeFocus ? ` · Zona: ${placeFocus.label}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {unlocatedVisibleCount > 0 && (
            <button
              type="button"
              onClick={onBatchLocateVisible}
              disabled={isBatchLocating}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-cyan-500/15 px-2.5 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-500/25 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>
                {isBatchLocating
                  ? 'Ubicando…'
                  : `Ubicar ${unlocatedVisibleCount} visibles`}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              setMapTypeId((prev) =>
                prev === 'roadmap'
                  ? 'hybrid'
                  : prev === 'hybrid'
                    ? 'terrain'
                    : 'roadmap'
              )
            }
            aria-label="Cambiar tipo de mapa entre calles, satélite y relieve"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#090d12] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-white whitespace-nowrap shrink-0"
          >
            <Layers className="h-3.5 w-3.5" />
            <span>
              {mapTypeId === 'roadmap'
                ? 'Calles'
                : mapTypeId === 'hybrid'
                  ? 'Satélite'
                  : 'Relieve'}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              setMapColorScheme((prev) => (prev === 'LIGHT' ? 'DARK' : 'LIGHT'))
            }
            aria-label="Cambiar estilo visual de Google Maps entre claro y oscuro"
            className="inline-flex h-8 items-center rounded-lg border border-slate-700/80 bg-[#090d12] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-white whitespace-nowrap shrink-0"
          >
            <span>{mapColorScheme === 'LIGHT' ? 'Google Claro' : 'Google Oscuro'}</span>
          </button>

          {pinnedEntries.length > 0 && (
            <button
              type="button"
              onClick={() => setFitTrigger((n) => n + 1)}
              aria-label="Ajustar vista a todos los marcadores"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-700/80 bg-[#090d12] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-white whitespace-nowrap shrink-0"
            >
              <Compass className="h-3.5 w-3.5" />
              <span>Ajustar</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleExpand}
            aria-label={isExpanded ? 'Volver a vista dividida' : 'Expandir minimapa'}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-700/80 bg-[#090d12] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-cyan-400/60 hover:text-white whitespace-nowrap shrink-0"
          >
            {isExpanded ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                <span>Dividida</span>
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5" />
                <span>Ampliar</span>
              </>
            )}
          </button>

          {onCompressMap && (
            <button
              type="button"
              onClick={onCompressMap}
              aria-label="Comprimir minimapa"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-700/80 bg-[#090d12] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-emerald-400/60 hover:text-emerald-200 whitespace-nowrap shrink-0"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              <span>Comprimir</span>
            </button>
          )}
        </div>
      </div>

      {/* Explicit-Height Map Canvas Container (CF2 compliance) */}
      <div
        data-testid="google-minimap-canvas"
        className={`relative w-full bg-[#090d12] ${
          isExpanded ? 'h-[62vh] min-h-[460px]' : 'h-[350px] lg:h-[395px]'
        }`}
      >
        {mapFailed ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <p className="text-sm font-medium text-slate-200">
              No se pudo cargar Google Maps Platform
            </p>
            <p className="mt-1 max-w-sm text-xs text-slate-400">
              Verifica tu conexión o cuota de API. El buscador y las fichas de ST
              Remesas siguen funcionando normalmente.
            </p>
          </div>
        ) : !isLoaded ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-400">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-slate-700 border-t-cyan-400" />
            <span className="text-xs">Cargando Google Maps…</span>
          </div>
        ) : (
          <GoogleMap
            mapId="DEMO_MAP_ID"
            defaultCenter={STATE_CAMERA_CENTERS.ALL.center}
            defaultZoom={STATE_CAMERA_CENTERS.ALL.zoom}
            mapTypeId={mapTypeId}
            colorScheme={mapColorScheme}
            gestureHandling="greedy"
            disableDefaultUI={false}
            streetViewControl={true}
            mapTypeControl={false}
            fullscreenControl={true}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            style={{ width: '100%', height: '100%' }}
            onClick={() => setInfoVisible(false)}
          >
            <CameraController
              selectedLocation={selectedLocation}
              placeFocus={placeFocus}
              activeCountryCode={activeCountryCode}
              activeStateCode={activeStateCode}
              activeScope={activeScope}
              fitTrigger={fitTrigger}
              pinnedLocations={pinnedEntries}
              userLocation={userLocation}
            />

            {routeOrigin && routeDestinationLocation && routeTarget && (
              <RouteOverlayController
                origin={routeOrigin}
                destination={routeDestinationLocation}
                destinationName={routeTarget.name}
                travelMode={travelMode}
                onRouteComputed={setRouteSummary}
                onRouteError={setRouteError}
              />
            )}

            {/* User Live GPS Location Pin */}
            {userLocation && (
              <AdvancedMarker
                position={userLocation}
                title="Tu ubicación actual"
                zIndex={1100}
              >
                <div
                  aria-label="Tu ubicación actual"
                  className="flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-sky-500 shadow-lg shadow-sky-500/40"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-white" />
                </div>
              </AdvancedMarker>
            )}

            {/* Focused Google Place Marker (from Autocomplete) */}
            {placeFocus && (
              <AdvancedMarker
                position={{ lat: placeFocus.lat, lng: placeFocus.lng }}
                title={placeFocus.label}
                zIndex={900}
              >
                <Pin
                  background="#f59e0b"
                  borderColor="#451a03"
                  glyphColor="#fffbeb"
                  scale={1.05}
                />
              </AdvancedMarker>
            )}

            {/* Resolved ST Remesas Business Markers */}
            {pinnedEntries.map((loc, idx) => {
              const rec = recordsById[loc.id];
              if (!rec) return null;
              const isSelected = selectedRecord?.id === rec.id;
              const isHovered = hoveredRecordId === rec.id;
              const zIndex = isSelected ? 1000 : isHovered ? 999 : idx + 1;
              return (
                <DirectoryMarkerItem
                  key={rec.id}
                  record={rec}
                  location={loc}
                  isSelected={isSelected}
                  isHovered={isHovered}
                  zIndex={zIndex}
                  onSelect={handleMarkerSelect}
                  onHover={onHoverRecord}
                />
              );
            })}

            {/* Anchored InfoWindow for clicked marker */}
            {infoVisible &&
              infoAnchor &&
              selectedRecord &&
              selectedLocation && (
                <InfoWindow
                  anchor={infoAnchor}
                  pixelOffset={[0, -4]}
                  onCloseClick={() => setInfoVisible(false)}
                >
                  <div
                    className={`max-w-[240px] space-y-1.5 ${
                      mapColorScheme === 'LIGHT'
                        ? 'text-slate-800'
                        : 'text-slate-100'
                    }`}
                  >
                    <div
                      className={`text-xs font-semibold leading-snug ${
                        mapColorScheme === 'LIGHT'
                          ? 'text-slate-950'
                          : 'text-white'
                      }`}
                    >
                      {selectedRecord.name}
                    </div>
                    {selectedRecord.owner && (
                      <div
                        className={`text-[11px] font-semibold ${
                          mapColorScheme === 'LIGHT'
                            ? 'text-emerald-700'
                            : 'text-lime-300'
                        }`}
                      >
                        {selectedRecord.owner} 🤑💸💵
                      </div>
                    )}
                    <p
                      className={`text-[11px] leading-relaxed ${
                        mapColorScheme === 'LIGHT'
                          ? 'text-slate-600'
                          : 'text-slate-300'
                      }`}
                    >
                      {selectedLocation.formattedAddress ||
                        `${selectedRecord.address}, ${selectedRecord.city}, ${selectedRecord.state}`}
                    </p>
                    <div
                      className={`text-[11px] font-medium ${
                        mapColorScheme === 'LIGHT'
                          ? 'text-teal-700'
                          : 'text-cyan-300'
                      }`}
                    >
                      {getRecordProviders(selectedRecord).join(' · ') ||
                        'Remesadora por confirmar'}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      {selectedRecord.phone && (
                        <a
                          href={`tel:${selectedRecord.phone.replace(/[^\d+]/g, '')}`}
                          onClick={() => onStartPhoneCall?.(selectedRecord)}
                          className={`text-[11px] font-bold underline ${
                            mapColorScheme === 'LIGHT'
                              ? 'text-emerald-700 hover:text-emerald-900'
                              : 'text-emerald-300 hover:text-emerald-200'
                          }`}
                        >
                          📞 Llamar
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onStartRoute(selectedRecord)}
                        className={`text-[11px] font-medium underline ${
                          mapColorScheme === 'LIGHT'
                            ? 'text-teal-700 hover:text-teal-900'
                            : 'text-cyan-300 hover:text-cyan-200'
                        }`}
                      >
                        Cómo llegar
                      </button>
                      {selectedLocation.googleMapsURI && (
                        <a
                          href={selectedLocation.googleMapsURI}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`text-[11px] font-medium underline ${
                            mapColorScheme === 'LIGHT'
                              ? 'text-slate-700 hover:text-slate-950'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          Google Maps ↗
                        </a>
                      )}
                    </div>
                  </div>
                </InfoWindow>
              )}
          </GoogleMap>
        )}

        {/* Floating Quick Locate Me Button inside map top-right (never overlaps Google logo) */}
        <button
          type="button"
          onClick={onRequestMyLocation}
          aria-label="Centrar minimapa en mi ubicación"
          className="absolute right-3 top-3 z-10 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700/90 bg-[#0e141c]/95 text-slate-200 shadow-lg transition-colors hover:border-cyan-400/70 hover:text-cyan-300"
        >
          <LocateFixed className="h-4 w-4" />
        </button>

        {/* Active Place Focus Chip */}
        {placeFocus && (
          <div className="absolute left-3 top-3 z-10 flex max-w-[80%] items-center gap-2 rounded-lg border border-amber-500/40 bg-[#0e141c]/95 px-3 py-1.5 text-xs text-amber-200 shadow-lg">
            <span className="truncate">Zona: {placeFocus.label}</span>
            <button
              type="button"
              onClick={onClearPlaceFocus}
              aria-label="Quitar zona enfocada"
              className="rounded p-0.5 text-amber-300 hover:bg-amber-500/20"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Live Route Summary Bar (Routes API) */}
      {(routeSummary || routeError) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/90 bg-[#0b1118] px-4 py-2.5">
          {routeError ? (
            <p className="text-xs text-amber-300">{routeError}</p>
          ) : (
            routeSummary && (
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-cyan-300">
                  <Navigation className="h-3.5 w-3.5" />
                  <span>{formatDuration(routeSummary.durationMillis)}</span>
                </span>
                <span className="text-slate-500" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {formatDistance(routeSummary.distanceMeters)}
                </span>
                <span className="text-slate-500" aria-hidden="true">
                  ·
                </span>
                <span className="truncate max-w-[200px] text-slate-300">
                  hacia {routeSummary.destinationName}
                </span>
              </div>
            )
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTravelMode('DRIVING')}
              aria-label="Ruta en automóvil"
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors ${
                travelMode === 'DRIVING'
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Car className="h-3.5 w-3.5" />
              <span>Auto</span>
            </button>
            <button
              type="button"
              onClick={() => setTravelMode('WALKING')}
              aria-label="Ruta a pie"
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors ${
                travelMode === 'WALKING'
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Footprints className="h-3.5 w-3.5" />
              <span>A pie</span>
            </button>
            <button
              type="button"
              onClick={onClearRoute}
              aria-label="Limpiar ruta"
              className="inline-flex h-7 items-center rounded-md px-2 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              Quitar
            </button>
          </div>
        </div>
      )}

      {/* Selected Business Context Footer */}
      <div className="border-t border-slate-800/90 px-4 py-3.5">
        {locatingRecordId ? (
          <div className="flex items-center gap-2 text-xs text-cyan-300">
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-700 border-t-cyan-400" />
            <span>Resolviendo coordenadas exactas con Google Maps…</span>
          </div>
        ) : selectedRecord && selectedLocation ? (
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-white">
                  {selectedRecord.name}
                </div>
                {selectedRecord.owner && selectedRecord.owner.trim().length > 1 && (
                  <div className="mt-1">
                    <span className="owner-badge">
                      <span className="owner-emojis" aria-hidden="true">
                        🤑💸💵
                      </span>
                      <span className="owner-luminescent truncate max-w-[240px] text-xs">
                        {selectedRecord.owner}
                      </span>
                    </span>
                  </div>
                )}
                <p className="mt-0.5 text-xs text-slate-300">
                  {selectedLocation.formattedAddress ||
                    `${selectedRecord.address}, ${selectedRecord.city}, ${selectedRecord.state} ${selectedRecord.postal_code}`}
                </p>
              </div>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                {selectedLocation.lat.toFixed(4)}, {selectedLocation.lng.toFixed(4)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs">
              <button
                type="button"
                onClick={() => onStartRoute(selectedRecord)}
                className="inline-flex items-center gap-1.5 font-medium text-cyan-300 hover:text-cyan-200"
              >
                <Navigation className="h-3.5 w-3.5" />
                <span>Trazar ruta en minimapa</span>
              </button>

              {selectedRecord.phone && (
                <a
                  href={`tel:${selectedRecord.phone.replace(/[^\d+]/g, '')}`}
                  onClick={() => onStartPhoneCall?.(selectedRecord)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono font-semibold text-emerald-300 hover:bg-emerald-500/20 hover:text-emerald-200"
                >
                  <Phone className="h-3.5 w-3.5" />
                  <span>{selectedRecord.phone}</span>
                </a>
              )}

              {selectedLocation.googleMapsURI && (
                <a
                  href={selectedLocation.googleMapsURI}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                >
                  <span>Abrir en Google Maps</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1 text-xs text-slate-400">
            <p className="text-slate-300">
              {mapNotice ||
                'Haz clic en «Ubicar en mapa» en cualquier ficha o usa «Ubicar visibles» para visualizar coordenadas exactas con Google Maps.'}
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-0.5 text-[11px] text-slate-500">
              <span>Pin turquesa: en listado aportado</span>
              <span aria-hidden="true">·</span>
              <span>Pin ámbar: servicio por confirmar / zona</span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
