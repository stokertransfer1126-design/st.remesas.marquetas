import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Car,
  Check,
  Compass,
  Copy,
  ExternalLink,
  Footprints,
  Globe,
  Layers,
  LocateFixed,
  MapPin,
  Maximize2,
  Minimize2,
  Navigation,
  Phone,
  Radar,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  DirectoryRecord,
  MapPoint,
  RecordOrigin,
  ResolvedLocation,
  RouteSummary,
} from '../types/directory';
import { computeRouteClient } from '../services/directoryClient';
import {
  buildFullAddress,
  formatDistance,
  formatDuration,
  getOriginDisplayLabel,
  getRecordProviders,
  STATE_CAMERA_CENTERS,
} from '../utils/directoryLogic';
import type { SelectedPlaceFocus } from './UnifiedSearchBar';

type TileStyle = 'dark' | 'light' | 'satellite';

const TILE_CONFIGS: Record<
  TileStyle,
  { label: string; url: string; attribution: string; maxZoom: number }
> = {
  dark: {
    label: 'Oscuro',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    maxZoom: 19,
  },
  light: {
    label: 'Calles',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    maxZoom: 19,
  },
  satellite: {
    label: 'Satélite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxZoom: 18,
  },
};

function getOriginColor(origin?: RecordOrigin | string): string {
  switch (origin) {
    case 'both':
      return '#10b981'; // Emerald - Cross-matched ST + Drive
    case 'drive':
      return '#f59e0b'; // Amber - Google Drive
    case 'github':
      return '#38bdf8'; // Sky - GitHub Master Base
    case 'vercel':
    default:
      return '#14b8a6'; // Teal - ST Vercel
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface UltraMiniMapProps {
  recordsById: Record<string, DirectoryRecord>;
  resolvedById: Record<string, ResolvedLocation>;
  visibleRecords: DirectoryRecord[];
  mapPoints: MapPoint[];
  totalGpsMatching: number;
  selectedRecord: DirectoryRecord | null;
  hoveredRecordId: string | null;
  onSelectRecord: (record: DirectoryRecord) => void;
  onSelectMapPoint: (point: MapPoint) => void;
  onHoverRecord: (id: string | null) => void;
  onBatchLocateVisible: () => void;
  isBatchLocating: boolean;
  locatingRecordId: string | null;
  placeFocus: SelectedPlaceFocus | null;
  onClearPlaceFocus: () => void;
  userLocation: { lat: number; lng: number } | null;
  onRequestMyLocation: () => void;
  activeCountryCode: string;
  activeStateCode: string;
  activeScope: 'priority' | 'all';
  isExpanded: boolean;
  onToggleExpand: () => void;
  routeTarget: DirectoryRecord | null;
  onStartRoute: (record: DirectoryRecord) => void;
  onClearRoute: () => void;
  mapNotice: string | null;
  googleMapsAvailable: boolean;
  onSwitchToGoogleMaps?: () => void;
}

export const UltraMiniMap: React.FC<UltraMiniMapProps> = ({
  recordsById,
  resolvedById,
  visibleRecords,
  mapPoints,
  totalGpsMatching,
  selectedRecord,
  hoveredRecordId,
  onSelectRecord,
  onSelectMapPoint,
  onHoverRecord,
  onBatchLocateVisible,
  isBatchLocating,
  locatingRecordId,
  placeFocus,
  onClearPlaceFocus,
  userLocation,
  onRequestMyLocation,
  activeCountryCode,
  activeStateCode,
  activeScope,
  isExpanded,
  onToggleExpand,
  routeTarget,
  onStartRoute,
  onClearRoute,
  mapNotice,
  googleMapsAvailable,
  onSwitchToGoogleMaps,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const regionalLayerRef = useRef<L.LayerGroup | null>(null);
  const pinnedLayerRef = useRef<L.LayerGroup | null>(null);
  const auxLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const canvasRendererRef = useRef<L.Canvas | null>(null);

  const [tileStyle, setTileStyle] = useState<TileStyle>('dark');
  const [showRegionalLayer, setShowRegionalLayer] = useState(true);
  const [travelMode, setTravelMode] = useState<'DRIVING' | 'WALKING'>('DRIVING');
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [isLoadingRoute, setIsLoadingRoute] = useState(false);
  const [copiedField, setCopiedField] = useState<'address' | 'coords' | null>(null);

  const pinnedEntries = useMemo(() => {
    const map = new Map<string, { record: DirectoryRecord; loc: ResolvedLocation }>();
    for (const loc of Object.values(resolvedById)) {
      const rec = recordsById[loc.id];
      if (rec) map.set(rec.id, { record: rec, loc });
    }
    for (const rec of visibleRecords) {
      if (rec.lat != null && rec.lng != null && !map.has(rec.id)) {
        map.set(rec.id, {
          record: rec,
          loc: {
            id: rec.id,
            lat: rec.lat,
            lng: rec.lng,
            formattedAddress: buildFullAddress(rec),
            displayName: rec.name,
            googleMapsURI:
              rec.profiles?.google_maps ||
              `https://www.google.com/maps/search/?api=1&query=${rec.lat},${rec.lng}`,
            source: 'exact_gps',
            resolvedAt: Date.now(),
          },
        });
      }
    }
    return [...map.values()];
  }, [resolvedById, recordsById, visibleRecords]);

  const selectedLocation = useMemo<ResolvedLocation | null>(() => {
    if (!selectedRecord) return null;
    if (resolvedById[selectedRecord.id]) return resolvedById[selectedRecord.id];
    if (selectedRecord.lat != null && selectedRecord.lng != null) {
      return {
        id: selectedRecord.id,
        lat: selectedRecord.lat,
        lng: selectedRecord.lng,
        formattedAddress: buildFullAddress(selectedRecord),
        displayName: selectedRecord.name,
        googleMapsURI:
          selectedRecord.profiles?.google_maps ||
          `https://www.google.com/maps/search/?api=1&query=${selectedRecord.lat},${selectedRecord.lng}`,
        source: 'exact_gps',
        resolvedAt: Date.now(),
      };
    }
    return null;
  }, [selectedRecord, resolvedById]);

  const routeDestinationLocation = useMemo<ResolvedLocation | null>(() => {
    if (!routeTarget) return null;
    if (resolvedById[routeTarget.id]) return resolvedById[routeTarget.id];
    if (routeTarget.lat != null && routeTarget.lng != null) {
      return {
        id: routeTarget.id,
        lat: routeTarget.lat,
        lng: routeTarget.lng,
        formattedAddress: buildFullAddress(routeTarget),
        displayName: routeTarget.name,
        source: 'exact_gps',
        resolvedAt: Date.now(),
      };
    }
    return null;
  }, [routeTarget, resolvedById]);

  const routeOrigin = useMemo(() => {
    if (userLocation) return userLocation;
    if (placeFocus) return { lat: placeFocus.lat, lng: placeFocus.lng };
    return null;
  }, [userLocation, placeFocus]);

  const unlocatedVisibleCount = useMemo(
    () =>
      visibleRecords
        .slice(0, 6)
        .filter((r) => !resolvedById[r.id] && (r.lat == null || r.lng == null)).length,
    [visibleRecords, resolvedById]
  );

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [STATE_CAMERA_CENTERS.ALL.center.lat, STATE_CAMERA_CENTERS.ALL.center.lng],
      zoom: STATE_CAMERA_CENTERS.ALL.zoom,
      zoomControl: true,
      preferCanvas: true,
    });

    canvasRendererRef.current = L.canvas({ padding: 0.5 });
    regionalLayerRef.current = L.layerGroup().addTo(map);
    pinnedLayerRef.current = L.layerGroup().addTo(map);
    auxLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      regionalLayerRef.current = null;
      pinnedLayerRef.current = null;
      auxLayerRef.current = null;
      routeLayerRef.current = null;
    };
  }, []);

  // Keep Leaflet container size synced when expanding/collapsing
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const timer = window.setTimeout(() => {
      map.invalidateSize({ animate: true });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [isExpanded]);

  // Swap tile layer smoothly when user toggles Oscuro / Calles / Satélite
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = TILE_CONFIGS[tileStyle];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);
  }, [tileStyle]);

  // Render up to 500 regional GPS points (Canvas CircleMarkers for silky 60fps performance)
  useEffect(() => {
    const layer = regionalLayerRef.current;
    const renderer = canvasRendererRef.current;
    if (!layer || !renderer) return;
    layer.clearLayers();

    if (!showRegionalLayer || mapPoints.length === 0) return;

    const pinnedIds = new Set(pinnedEntries.map((p) => p.record.id));
    for (const pt of mapPoints) {
      if (pinnedIds.has(pt.id)) continue;
      const color = getOriginColor(pt.origin);
      const marker = L.circleMarker([pt.lat, pt.lng], {
        renderer,
        radius: 5,
        fillColor: color,
        color: '#070b11',
        weight: 1.4,
        opacity: 0.9,
        fillOpacity: 0.82,
      });

      marker.bindTooltip(
        `<div style="font-size:11px;line-height:1.35"><strong>${escapeHtml(pt.name)}</strong><br/><span style="opacity:0.8">${escapeHtml(pt.city)}, ${escapeHtml(pt.state)} · ${escapeHtml(getOriginDisplayLabel(pt.origin))}</span></div>`,
        { direction: 'top', offset: [0, -6] }
      );

      marker.on('click', () => {
        onSelectMapPoint(pt);
      });

      marker.addTo(layer);
    }
  }, [mapPoints, showRegionalLayer, pinnedEntries, onSelectMapPoint]);

  // Render active page / selected markers with elevated interactive DivIcons
  useEffect(() => {
    const layer = pinnedLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    for (const { record, loc } of pinnedEntries) {
      const isSelected = selectedRecord?.id === record.id;
      const isHovered = hoveredRecordId === record.id;
      const color = isSelected ? '#22d3ee' : getOriginColor(record.origin);
      const size = isSelected ? 18 : isHovered ? 16 : 13;

      const icon = L.divIcon({
        className: '',
        html: `<div class="st-pin-dot ${isSelected ? 'is-selected' : ''} ${
          isHovered ? 'is-hovered' : ''
        }" style="width:${size}px;height:${size}px;background:${color};"></div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });

      const marker = L.marker([loc.lat, loc.lng], {
        icon,
        zIndexOffset: isSelected ? 1000 : isHovered ? 800 : 200,
        title: record.name,
      });

      const providers = getRecordProviders(record).slice(0, 3).join(' · ');
      const popupHtml = `
        <div style="font-family:var(--font-sans);color:#f1f5f9;">
          <div style="font-size:10px;font-weight:600;color:${color};letter-spacing:0.02em;margin-bottom:3px;">
            ${escapeHtml(getOriginDisplayLabel(record.origin))} · ${loc.source === 'exact_gps' ? 'GPS Exacto' : 'Geocodificado'}
          </div>
          <div style="font-size:13px;font-weight:700;line-height:1.3;color:#ffffff;">
            ${escapeHtml(record.name)}
          </div>
          <div style="font-size:11px;color:#cbd5e1;margin-top:4px;line-height:1.4;">
            ${escapeHtml(record.address || '')}${record.city ? `, ${escapeHtml(record.city)}` : ''}${record.state ? `, ${escapeHtml(record.state)}` : ''}
          </div>
          ${
            providers
              ? `<div style="font-size:11px;color:#67e8f9;margin-top:5px;">${escapeHtml(providers)}</div>`
              : ''
          }
          ${
            record.phone
              ? `<div style="font-size:11px;font-family:var(--font-mono);color:#94a3b8;margin-top:4px;">${escapeHtml(record.phone)}</div>`
              : ''
          }
        </div>
      `;

      marker.bindPopup(popupHtml, { maxWidth: 260 });
      marker.on('click', () => onSelectRecord(record));
      marker.on('mouseover', () => onHoverRecord(record.id));
      marker.on('mouseout', () => onHoverRecord(null));

      marker.addTo(layer);

      if (isSelected) {
        marker.openPopup();
      }
    }
  }, [pinnedEntries, selectedRecord, hoveredRecordId, onSelectRecord, onHoverRecord]);

  // Render user GPS location & Google Place focus pin
  useEffect(() => {
    const layer = auxLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (userLocation) {
      const userIcon = L.divIcon({
        className: '',
        html: '<div class="st-user-pin" title="Tu ubicación actual"></div>',
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      });
      L.marker([userLocation.lat, userLocation.lng], {
        icon: userIcon,
        zIndexOffset: 1200,
      })
        .bindTooltip('Tu ubicación actual', { direction: 'top' })
        .addTo(layer);
    }

    if (placeFocus) {
      const focusIcon = L.divIcon({
        className: '',
        html: '<div class="st-pin-dot is-selected" style="width:16px;height:16px;background:#f59e0b;"></div>',
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      });
      L.marker([placeFocus.lat, placeFocus.lng], {
        icon: focusIcon,
        zIndexOffset: 950,
      })
        .bindTooltip(`Zona: ${placeFocus.label}`, { direction: 'top' })
        .addTo(layer);
    }
  }, [userLocation, placeFocus]);

  // Kinetic camera movement for selected business
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedLocation) return;
    const currentZoom = map.getZoom();
    map.flyTo([selectedLocation.lat, selectedLocation.lng], Math.max(currentZoom, 14), {
      duration: 0.75,
    });
  }, [selectedLocation]);

  // Camera movement for placeFocus
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !placeFocus) return;
    map.flyTo([placeFocus.lat, placeFocus.lng], 11, { duration: 0.8 });
  }, [placeFocus]);

  // Camera framing when changing country / state / scope (when no specific business is selected)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || selectedLocation || placeFocus) return;

    if (mapPoints.length > 1 && (activeStateCode || activeCountryCode)) {
      const bounds = L.latLngBounds(mapPoints.slice(0, 180).map((p) => [p.lat, p.lng]));
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 10, animate: true });
        return;
      }
    }

    const countryPresetKey = activeCountryCode ? `${activeCountryCode}_COUNTRY` : '';
    const preset =
      (activeStateCode && STATE_CAMERA_CENTERS[activeStateCode]) ||
      (countryPresetKey && STATE_CAMERA_CENTERS[countryPresetKey]) ||
      (activeScope === 'priority'
        ? STATE_CAMERA_CENTERS.PRIORITY
        : STATE_CAMERA_CENTERS.ALL);

    map.flyTo([preset.center.lat, preset.center.lng], preset.zoom, { duration: 0.7 });
  }, [activeCountryCode, activeStateCode, activeScope, selectedLocation, placeFocus, mapPoints]);

  // Compute & draw live OSRM route when routeTarget + origin exist
  useEffect(() => {
    const layer = routeLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();
    setRouteError(null);

    if (!routeOrigin || !routeDestinationLocation || !routeTarget) {
      setRouteSummary(null);
      setIsLoadingRoute(false);
      return;
    }

    let cancelled = false;
    setIsLoadingRoute(true);

    computeRouteClient(
      routeOrigin,
      { lat: routeDestinationLocation.lat, lng: routeDestinationLocation.lng },
      travelMode
    )
      .then((data) => {
        if (cancelled) return;
        const coords = data.coordinates;
        // Subtle outer glow polyline + crisp inner cyan polyline
        L.polyline(coords, {
          color: '#06b6d4',
          weight: 9,
          opacity: 0.24,
          lineCap: 'round',
        }).addTo(layer);
        const mainLine = L.polyline(coords, {
          color: '#22d3ee',
          weight: 4.5,
          opacity: 0.95,
          lineCap: 'round',
        }).addTo(layer);

        map.fitBounds(mainLine.getBounds(), { padding: [46, 46], animate: true });

        setRouteSummary({
          destinationId: routeDestinationLocation.id,
          destinationName: routeTarget.name,
          distanceMeters: data.distanceMeters ?? 0,
          durationMillis: data.durationMillis ?? 0,
          travelMode,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setRouteSummary(null);
        setRouteError(
          err instanceof Error ? err.message : 'No se pudo calcular la ruta.'
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoadingRoute(false);
      });

    return () => {
      cancelled = true;
    };
  }, [routeOrigin, routeDestinationLocation, routeTarget, travelMode]);

  const handleFitAll = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const pts: Array<[number, number]> = [];
    for (const entry of pinnedEntries) {
      pts.push([entry.loc.lat, entry.loc.lng]);
    }
    if (showRegionalLayer) {
      for (const mp of mapPoints.slice(0, 200)) {
        pts.push([mp.lat, mp.lng]);
      }
    }
    if (userLocation) pts.push([userLocation.lat, userLocation.lng]);
    if (pts.length === 0) return;
    if (pts.length === 1) {
      map.flyTo(pts[0], 14, { duration: 0.6 });
      return;
    }
    map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 14, animate: true });
  }, [pinnedEntries, showRegionalLayer, mapPoints, userLocation]);

  const handleCopy = useCallback(
    async (kind: 'address' | 'coords', value: string) => {
      try {
        await navigator.clipboard.writeText(value);
        setCopiedField(kind);
        window.setTimeout(() => setCopiedField(null), 1800);
      } catch {
        // ignore clipboard failure
      }
    },
    []
  );

  const cycleTileStyle = () => {
    setTileStyle((prev) =>
      prev === 'dark' ? 'satellite' : prev === 'satellite' ? 'light' : 'dark'
    );
  };

  const totalRenderedPins =
    pinnedEntries.length + (showRegionalLayer ? mapPoints.length : 0);

  return (
    <section
      id="minimapa"
      aria-label="Minimapa cartográfico interactivo Ultra v6"
      className="surface-panel flex flex-col overflow-hidden rounded-2xl"
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-white">
              Minimapa Cartográfico
            </h2>
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-300 tabular-nums">
              {totalGpsMatching.toLocaleString('es-MX')} GPS
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
            {showRegionalLayer && mapPoints.length > 0
              ? `${mapPoints.length.toLocaleString('es-MX')} pines GPS en vista`
              : `${pinnedEntries.length} en mapa`}
            {placeFocus ? ` · Zona: ${placeFocus.label}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowRegionalLayer((prev) => !prev)}
            title="Mostrar u ocultar pines GPS exactos del filtro actual"
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showRegionalLayer
                ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-200 hover:bg-emerald-500/20'
                : 'border-slate-700/80 bg-[#080d14] text-slate-400 hover:text-slate-200'
            }`}
          >
            <Radar className="h-3.5 w-3.5" />
            <span>Capa GPS</span>
          </button>

          {unlocatedVisibleCount > 0 && (
            <button
              type="button"
              onClick={onBatchLocateVisible}
              disabled={isBatchLocating}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-teal-500/15 px-2.5 text-xs font-medium text-teal-200 transition-colors hover:bg-teal-500/25 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>
                {isBatchLocating ? 'Ubicando…' : `Ubicar ${unlocatedVisibleCount}`}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={cycleTileStyle}
            title="Alternar estilo: Oscuro / Satélite / Calles"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#080d14] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-white whitespace-nowrap shrink-0"
          >
            <Layers className="h-3.5 w-3.5" />
            <span>{TILE_CONFIGS[tileStyle].label}</span>
          </button>

          {totalRenderedPins > 0 && (
            <button
              type="button"
              onClick={handleFitAll}
              title="Encuadrar todos los marcadores"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-700/80 bg-[#080d14] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-white whitespace-nowrap shrink-0"
            >
              <Compass className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Encuadrar</span>
            </button>
          )}

          {googleMapsAvailable && onSwitchToGoogleMaps && (
            <button
              type="button"
              onClick={onSwitchToGoogleMaps}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-700/80 bg-[#080d14] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-cyan-400/60 hover:text-white whitespace-nowrap shrink-0"
            >
              <span>Google Maps</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleExpand}
            aria-label={isExpanded ? 'Volver a vista dividida' : 'Ampliar minimapa'}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-700/80 bg-[#080d14] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-teal-400/60 hover:text-white whitespace-nowrap shrink-0"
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
        </div>
      </div>

      {/* Interactive Leaflet Map Canvas */}
      <div
        className={`relative w-full bg-[#080d14] ${
          isExpanded ? 'h-[60vh] min-h-[450px]' : 'h-[370px] lg:h-[420px]'
        }`}
      >
        <div
          ref={mapContainerRef}
          data-testid="ultra-minimap-canvas"
          className="st-leaflet-map h-full w-full"
        />

        {/* Quick Locate Me Floating Button */}
        <button
          type="button"
          onClick={onRequestMyLocation}
          aria-label="Centrar minimapa en mi ubicación"
          title="Centrar en mi ubicación GPS"
          className="absolute right-3 top-3 z-[450] inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700/90 bg-[#0d131d]/95 text-slate-200 shadow-lg backdrop-blur-sm transition-colors hover:border-teal-400/70 hover:text-teal-300"
        >
          <LocateFixed className="h-4 w-4" />
        </button>

        {/* Active Place Focus Chip */}
        {placeFocus && (
          <div className="absolute left-12 top-3 z-[450] flex max-w-[72%] items-center gap-2 rounded-lg border border-amber-500/40 bg-[#0d131d]/95 px-3 py-1.5 text-xs text-amber-200 shadow-lg backdrop-blur-sm">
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

      {/* Origin Color Legend Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 bg-[#090e16] px-4 py-2 text-[11px] text-slate-400">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            <span>ST + Drive</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
            <span>Drive</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-sky-400" />
            <span>GitHub</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-teal-500" />
            <span>Vercel</span>
          </span>
        </div>
        <span className="font-mono text-[10px] text-slate-500">
          OSRM · Carto · OpenStreetMap
        </span>
      </div>

      {/* Live OSRM Route Summary Bar */}
      {(isLoadingRoute || routeSummary || routeError) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 bg-[#0b121c] px-4 py-2.5">
          {isLoadingRoute ? (
            <div className="flex items-center gap-2 text-xs text-cyan-300">
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-700 border-t-cyan-400" />
              <span>Calculando ruta óptima…</span>
            </div>
          ) : routeError ? (
            <p className="text-xs text-amber-300">{routeError}</p>
          ) : (
            routeSummary && (
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-cyan-300">
                  <Navigation className="h-3.5 w-3.5" />
                  <span>{formatDuration(routeSummary.durationMillis)}</span>
                </span>
                <span className="text-slate-600" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {formatDistance(routeSummary.distanceMeters)}
                </span>
                <span className="text-slate-600" aria-hidden="true">
                  ·
                </span>
                <span className="max-w-[180px] truncate text-slate-300">
                  hacia {routeSummary.destinationName}
                </span>
              </div>
            )
          )}

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTravelMode('DRIVING')}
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
              className="inline-flex h-7 items-center rounded-md px-2 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              Quitar
            </button>
          </div>
        </div>
      )}

      {/* Selected Business 360° Inspector Footer */}
      <div className="border-t border-slate-800/80 px-4 py-3.5">
        {locatingRecordId ? (
          <div className="flex items-center gap-2 text-xs text-teal-300">
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-700 border-t-teal-400" />
            <span>Resolviendo coordenadas exactas…</span>
          </div>
        ) : selectedRecord && selectedLocation ? (
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="inline-block h-2 w-2 rounded-full shrink-0"
                    style={{ background: getOriginColor(selectedRecord.origin) }}
                  />
                  <span className="text-[11px] font-medium text-slate-300">
                    {getOriginDisplayLabel(selectedRecord.origin)}
                  </span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-[11px] text-emerald-300">
                    {selectedLocation.source === 'exact_gps'
                      ? 'GPS exacto (0 ms)'
                      : 'Ubicación geocodificada'}
                  </span>
                </div>
                <div className="mt-1 truncate text-sm font-semibold text-white">
                  {selectedRecord.name}
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
                  {buildFullAddress(selectedRecord)}
                </p>
                {selectedRecord.owner && (
                  <p className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-amber-200/90">
                    <UserCheck className="h-3 w-3 shrink-0" />
                    <span>Titular: {selectedRecord.owner}</span>
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() =>
                  void handleCopy(
                    'coords',
                    `${selectedLocation.lat.toFixed(6)}, ${selectedLocation.lng.toFixed(6)}`
                  )
                }
                title="Copiar coordenadas GPS"
                className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-[#080d14] px-2 py-1 font-mono text-[11px] text-slate-400 tabular-nums transition-colors hover:border-slate-700 hover:text-slate-200 shrink-0"
              >
                {copiedField === 'coords' ? (
                  <Check className="h-3 w-3 text-emerald-400" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>
                  {selectedLocation.lat.toFixed(4)}, {selectedLocation.lng.toFixed(4)}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 border-t border-slate-800/70 pt-2.5 text-xs">
              <button
                type="button"
                onClick={() => onStartRoute(selectedRecord)}
                className="inline-flex items-center gap-1.5 font-medium text-teal-300 hover:text-teal-200"
              >
                <Navigation className="h-3.5 w-3.5" />
                <span>Trazar ruta</span>
              </button>

              {selectedRecord.phone && (
                <a
                  href={`tel:${selectedRecord.phone.replace(/[^\d+]/g, '')}`}
                  className="inline-flex items-center gap-1.5 font-mono text-slate-200 hover:text-white"
                >
                  <Phone className="h-3.5 w-3.5 text-slate-400" />
                  <span>{selectedRecord.phone}</span>
                </a>
              )}

              <button
                type="button"
                onClick={() =>
                  void handleCopy('address', buildFullAddress(selectedRecord))
                }
                className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
              >
                {copiedField === 'address' ? (
                  <Check className="h-3 w-3 text-emerald-400" />
                ) : (
                  <Copy className="h-3 w-3 text-slate-400" />
                )}
                <span>{copiedField === 'address' ? 'Copiada' : 'Copiar dir.'}</span>
              </button>

              {(selectedRecord.website || selectedRecord.profiles?.website) && (
                <a
                  href={selectedRecord.website || selectedRecord.profiles?.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200"
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span>Sitio web</span>
                </a>
              )}

              <a
                href={`https://www.google.com/maps/search/?api=1&query=${selectedLocation.lat},${selectedLocation.lng}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
              >
                <span>Google Maps</span>
                <ExternalLink className="h-3 w-3" />
              </a>

              <a
                href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${selectedLocation.lat},${selectedLocation.lng}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200"
              >
                <span>Street View</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-2.5 text-xs text-slate-400">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-teal-400/80" />
            <p className="leading-relaxed">
              Haz clic en cualquier pin del mapa o en{' '}
              <strong className="font-medium text-slate-200">Ver en mapa</strong>{' '}
              en una ficha para inspeccionar coordenadas exactas, titular, enlaces y trazar rutas OSRM.
            </p>
          </div>
        )}

        {mapNotice && (
          <p className="mt-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            {mapNotice}
          </p>
        )}
      </div>
    </section>
  );
};
