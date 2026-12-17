import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Car,
  Check,
  Compass,
  Copy,
  ExternalLink,
  Flame,
  Footprints,
  Globe,
  Grid2x2,
  Layers,
  LocateFixed,
  MapPin,
  Maximize2,
  Minimize2,
  Navigation,
  Phone,
  Radar,
  ScanSearch,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  DirectoryRecord,
  MapBoundsFilter,
  MapPoint,
  ProximityFilter,
  RecordOrigin,
  ResolvedLocation,
  RouteSummary,
} from '../types/directory';
import { computeRouteClient } from '../services/directoryClient';
import {
  buildFullAddress,
  cleanString,
  formatDistance,
  formatDuration,
  getOriginDisplayLabel,
  getRecordProviders,
  hasOwnerName,
  STATE_CAMERA_CENTERS,
} from '../utils/directoryLogic';
import type { SelectedPlaceFocus } from './UnifiedSearchBar';

type TileStyle = 'dark' | 'light' | 'satellite' | 'terrain';
type MapVizMode = 'clusters' | 'pins' | 'heatmap';

const TILE_ORDER: TileStyle[] = ['dark', 'satellite', 'terrain', 'light'];

const TILE_CONFIGS: Record<
  TileStyle,
  {
    label: string;
    url: string;
    attribution: string;
    maxZoom: number;
    maxNativeZoom?: number;
    labelOverlayUrl?: string;
  }
> = {
  dark: {
    label: 'Nocturno',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    maxZoom: 19,
  },
  satellite: {
    label: 'Satélite Híbrido',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    labelOverlayUrl:
      'https://{s}.basemaps.cartocdn.com/dark_only_labels/{z}/{x}/{y}{r}.png',
    attribution: 'Tiles &copy; Esri &mdash; Labels &copy; CARTO',
    maxZoom: 19,
    maxNativeZoom: 18,
  },
  terrain: {
    label: 'Relieve',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxZoom: 19,
    maxNativeZoom: 18,
  },
  light: {
    label: 'Calles HD',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    maxZoom: 19,
  },
};

function getOriginColor(origin?: RecordOrigin | string): string {
  switch (origin) {
    case 'both':
      return '#10b981';
    case 'drive':
      return '#f59e0b';
    case 'github':
      return '#38bdf8';
    case 'commercial':
      return '#94a3b8';
    case 'vercel':
    default:
      return '#14b8a6';
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Precompute 256-step RGBA thermal palette for the 60fps HTML5 Canvas heatmap
const HEAT_PALETTE: Uint8ClampedArray = (() => {
  const arr = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    if (t < 0.04) {
      a = 0;
    } else if (t < 0.32) {
      const k = (t - 0.04) / 0.28;
      r = Math.round(16 + k * 18);
      g = Math.round(140 + k * 71);
      b = Math.round(166 + k * 72);
      a = Math.round(k * 145);
    } else if (t < 0.65) {
      const k = (t - 0.32) / 0.33;
      r = Math.round(34 + k * 150);
      g = Math.round(211 + k * 44);
      b = Math.round(238 - k * 151);
      a = Math.round(145 + k * 65);
    } else if (t < 0.88) {
      const k = (t - 0.65) / 0.23;
      r = Math.round(184 + k * 66);
      g = Math.round(255 - k * 35);
      b = Math.round(87 - k * 30);
      a = Math.round(210 + k * 30);
    } else {
      const k = (t - 0.88) / 0.12;
      r = 255;
      g = Math.round(220 + k * 35);
      b = Math.round(57 + k * 185);
      a = 245;
    }
    arr[i * 4] = r;
    arr[i * 4 + 1] = g;
    arr[i * 4 + 2] = b;
    arr[i * 4 + 3] = a;
  }
  return arr;
})();

interface SpatialCluster {
  id: string;
  lat: number;
  lng: number;
  points: MapPoint[];
  ownerCount: number;
}

function buildSpatialClusters(
  points: MapPoint[],
  zoom: number,
  excludeIds: Set<string>
): SpatialCluster[] {
  const filtered = points.filter((p) => !excludeIds.has(p.id));
  if (filtered.length === 0) return [];

  // At street zoom (>= 13), show individual points directly without clustering
  if (zoom >= 13) {
    return filtered.map((pt) => ({
      id: `pt:${pt.id}`,
      lat: pt.lat,
      lng: pt.lng,
      points: [pt],
      ownerCount: cleanString(pt.owner).length > 1 ? 1 : 0,
    }));
  }

  const cellPx = 58;
  const worldSize = 256 * Math.pow(2, zoom);
  const buckets = new Map<string, MapPoint[]>();

  for (const pt of filtered) {
    const x = ((pt.lng + 180) / 360) * worldSize;
    const sinLat = Math.sin((pt.lat * Math.PI) / 180);
    const clampedSin = Math.min(Math.max(sinLat, -0.9999), 0.9999);
    const y =
      (0.5 - Math.log((1 + clampedSin) / (1 - clampedSin)) / (4 * Math.PI)) *
      worldSize;

    const gx = Math.floor(x / cellPx);
    const gy = Math.floor(y / cellPx);
    const key = `${gx}:${gy}`;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(pt);
    else buckets.set(key, [pt]);
  }

  const clusters: SpatialCluster[] = [];
  for (const [key, list] of buckets.entries()) {
    let sumLat = 0;
    let sumLng = 0;
    let ownerCount = 0;
    for (const p of list) {
      sumLat += p.lat;
      sumLng += p.lng;
      if (cleanString(p.owner).length > 1) ownerCount += 1;
    }
    clusters.push({
      id: `cl:${zoom}:${key}`,
      lat: sumLat / list.length,
      lng: sumLng / list.length,
      points: list,
      ownerCount,
    });
  }
  return clusters;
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
  activeQuery?: string;
  activeBounds: MapBoundsFilter | null;
  onApplyBounds: (bounds: MapBoundsFilter | null) => void;
  activeNear: ProximityFilter | null;
  onApplyNear: (near: ProximityFilter | null) => void;
  isExpanded: boolean;
  onToggleExpand: () => void;
  routeTarget: DirectoryRecord | null;
  onStartRoute: (record: DirectoryRecord) => void;
  onClearRoute: () => void;
  onStartPhoneCall?: (record: DirectoryRecord) => void;
  onCompressMap?: () => void;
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
  activeQuery = '',
  activeBounds,
  onApplyBounds,
  activeNear,
  onApplyNear,
  isExpanded,
  onToggleExpand,
  routeTarget,
  onStartRoute,
  onClearRoute,
  onStartPhoneCall,
  onCompressMap,
  mapNotice,
  googleMapsAvailable,
  onSwitchToGoogleMaps,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const heatCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const labelLayerRef = useRef<L.TileLayer | null>(null);
  const regionalLayerRef = useRef<L.LayerGroup | null>(null);
  const pinnedLayerRef = useRef<L.LayerGroup | null>(null);
  const auxLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const canvasRendererRef = useRef<L.Canvas | null>(null);
  const programmaticMoveRef = useRef(false);
  const pinnedMarkersRef = useRef<
    Map<string, { marker: L.Marker; record: DirectoryRecord; baseColor: string }>
  >(new Map());
  const lastOpenedPopupIdRef = useRef<string | null>(null);
  const userMovedManuallyRef = useRef(false);
  const lastFilterKeyRef = useRef<string>('');
  const framedWithPointsRef = useRef<string>('');
  const isExpandedRef = useRef(isExpanded);
  isExpandedRef.current = isExpanded;

  const [tileStyle, setTileStyle] = useState<TileStyle>('dark');
  const [vizMode, setVizMode] = useState<MapVizMode>('clusters');
  const [mapZoom, setMapZoom] = useState<number>(STATE_CAMERA_CENTERS.ALL.zoom);
  const [viewportDirty, setViewportDirty] = useState(false);
  const [centerCoords, setCenterCoords] = useState<{ lat: number; lng: number }>({
    lat: STATE_CAMERA_CENTERS.ALL.center.lat,
    lng: STATE_CAMERA_CENTERS.ALL.center.lng,
  });

  const [travelMode, setTravelMode] = useState<'DRIVING' | 'WALKING'>('DRIVING');
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [isLoadingRoute, setIsLoadingRoute] = useState(false);
  const [copiedField, setCopiedField] = useState<'address' | 'coords' | 'owner' | null>(
    null
  );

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

  const radarOrigin = useMemo(() => {
    if (userLocation) return userLocation;
    if (placeFocus) return { lat: placeFocus.lat, lng: placeFocus.lng };
    if (selectedLocation) return { lat: selectedLocation.lat, lng: selectedLocation.lng };
    return null;
  }, [userLocation, placeFocus, selectedLocation]);

  const routeOrigin = useMemo(() => {
    if (userLocation) return userLocation;
    if (placeFocus) return { lat: placeFocus.lat, lng: placeFocus.lng };
    return null;
  }, [userLocation, placeFocus]);

  const unlocatedVisibleCount = useMemo(
    () =>
      visibleRecords
        .slice(0, 16)
        .filter((r) => !resolvedById[r.id] && (r.lat == null || r.lng == null)).length,
    [visibleRecords, resolvedById]
  );

  const cycleTileStyle = useCallback(() => {
    setTileStyle((prev) => {
      const idx = TILE_ORDER.indexOf(prev);
      return TILE_ORDER[(idx + 1) % TILE_ORDER.length];
    });
  }, []);

  // Keyboard shortcuts: S (layer), H (heatmap), C (clusters/pins), F (expand)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const k = e.key.toLowerCase();
      if (k === 's') {
        e.preventDefault();
        cycleTileStyle();
      } else if (k === 'h') {
        e.preventDefault();
        setVizMode((prev) => (prev === 'heatmap' ? 'clusters' : 'heatmap'));
      } else if (k === 'c') {
        e.preventDefault();
        setVizMode((prev) => (prev === 'clusters' ? 'pins' : 'clusters'));
      } else if (k === 'f') {
        e.preventDefault();
        onToggleExpand();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cycleTileStyle, onToggleExpand]);

  // Draw thermal density heatmap on HTML5 canvas
  const drawHeatmapCanvas = useCallback(() => {
    const canvas = heatCanvasRef.current;
    const map = mapRef.current;
    if (!canvas || !map) return;

    const size = map.getSize();
    if (size.x <= 0 || size.y <= 0) return;
    if (canvas.width !== size.x || canvas.height !== size.y) {
      canvas.width = size.x;
      canvas.height = size.y;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, size.x, size.y);

    if (vizMode !== 'heatmap') return;

    const allCoords: Array<{ lat: number; lng: number; weight: number }> = [];
    for (const mp of mapPoints) {
      allCoords.push({
        lat: mp.lat,
        lng: mp.lng,
        weight: cleanString(mp.owner).length > 1 ? 1.35 : 0.85,
      });
    }
    for (const { record, loc } of pinnedEntries) {
      allCoords.push({
        lat: loc.lat,
        lng: loc.lng,
        weight: hasOwnerName(record) ? 1.5 : 1.0,
      });
    }
    if (allCoords.length === 0) return;

    const zoom = map.getZoom();
    const radius = Math.max(16, Math.min(40, Math.round(zoom * 2.6)));

    // Accumulate grayscale alpha field
    for (const pt of allCoords) {
      const px = map.latLngToContainerPoint([pt.lat, pt.lng]);
      if (
        px.x < -radius ||
        px.y < -radius ||
        px.x > size.x + radius ||
        px.y > size.y + radius
      ) {
        continue;
      }
      const grad = ctx.createRadialGradient(px.x, px.y, 1, px.x, px.y, radius);
      const alpha = Math.min(0.45, 0.22 * pt.weight);
      grad.addColorStop(0, `rgba(0,0,0,${alpha})`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px.x, px.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    // Colorize alpha field using precomputed palette
    const img = ctx.getImageData(0, 0, size.x, size.y);
    const data = img.data;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a === 0) continue;
      const pIdx = a * 4;
      data[i] = HEAT_PALETTE[pIdx];
      data[i + 1] = HEAT_PALETTE[pIdx + 1];
      data[i + 2] = HEAT_PALETTE[pIdx + 2];
      data[i + 3] = HEAT_PALETTE[pIdx + 3];
    }
    ctx.putImageData(img, 0, 0);
  }, [vizMode, mapPoints, pinnedEntries]);

  // Initialize Leaflet map once
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: [STATE_CAMERA_CENTERS.ALL.center.lat, STATE_CAMERA_CENTERS.ALL.center.lng],
      zoom: STATE_CAMERA_CENTERS.ALL.zoom,
      zoomControl: true,
      preferCanvas: true,
      scrollWheelZoom: false,
    });

    L.control
      .scale({ imperial: true, metric: true, position: 'bottomleft', maxWidth: 110 })
      .addTo(map);

    canvasRendererRef.current = L.canvas({ padding: 0.5 });
    regionalLayerRef.current = L.layerGroup().addTo(map);
    pinnedLayerRef.current = L.layerGroup().addTo(map);
    auxLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);

    const enableScrollZoom = () => {
      map.scrollWheelZoom.enable();
    };
    const handleMouseLeave = () => {
      if (!isExpandedRef.current) {
        map.scrollWheelZoom.disable();
      }
    };

    map.on('click focus', enableScrollZoom);
    container.addEventListener('mouseleave', handleMouseLeave);

    map.on('zoomend moveend', () => {
      setMapZoom(map.getZoom());
      const c = map.getCenter();
      setCenterCoords({ lat: c.lat, lng: c.lng });
      if (!programmaticMoveRef.current) {
        userMovedManuallyRef.current = true;
        setViewportDirty(true);
      }
      programmaticMoveRef.current = false;
    });

    mapRef.current = map;

    return () => {
      container.removeEventListener('mouseleave', handleMouseLeave);
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      labelLayerRef.current = null;
      regionalLayerRef.current = null;
      pinnedLayerRef.current = null;
      auxLayerRef.current = null;
      routeLayerRef.current = null;
    };
  }, []);

  // Re-render heatmap on pan/zoom/data change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    drawHeatmapCanvas();
    map.on('move zoom resize', drawHeatmapCanvas);
    return () => {
      map.off('move zoom resize', drawHeatmapCanvas);
    };
  }, [drawHeatmapCanvas]);

  // Keep Leaflet container size synced when expanding/collapsing
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (isExpanded) {
      map.scrollWheelZoom.enable();
    } else {
      map.scrollWheelZoom.disable();
    }
    const timer = window.setTimeout(() => {
      programmaticMoveRef.current = true;
      map.invalidateSize({ animate: true });
      drawHeatmapCanvas();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [isExpanded, drawHeatmapCanvas]);

  // Swap tile layer smoothly
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }
    if (labelLayerRef.current) {
      map.removeLayer(labelLayerRef.current);
      labelLayerRef.current = null;
    }
    const cfg = TILE_CONFIGS[tileStyle];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
      ...(cfg.maxNativeZoom ? { maxNativeZoom: cfg.maxNativeZoom } : {}),
    }).addTo(map);
    if (cfg.labelOverlayUrl) {
      labelLayerRef.current = L.tileLayer(cfg.labelOverlayUrl, {
        attribution: cfg.attribution,
        maxZoom: cfg.maxZoom,
        zIndex: 2,
      }).addTo(map);
    }
  }, [tileStyle]);

  // Render regional layer: either Smart Spatial Clusters or Direct Canvas Pins
  useEffect(() => {
    const layer = regionalLayerRef.current;
    const renderer = canvasRendererRef.current;
    const map = mapRef.current;
    if (!layer || !renderer || !map) return;
    layer.clearLayers();

    if (vizMode === 'heatmap' || mapPoints.length === 0) return;

    const pinnedIds = new Set(pinnedEntries.map((p) => p.record.id));

    if (vizMode === 'clusters') {
      const clusters = buildSpatialClusters(mapPoints, mapZoom, pinnedIds);
      for (const cl of clusters) {
        if (cl.points.length === 1) {
          const pt = cl.points[0];
          const ptHasOwner = cleanString(pt.owner).length > 1;
          const color = getOriginColor(pt.origin);
          const marker = L.circleMarker([pt.lat, pt.lng], {
            renderer,
            radius: ptHasOwner ? 6.5 : 5,
            fillColor: color,
            color: ptHasOwner ? '#c6ff6b' : '#06090e',
            weight: ptHasOwner ? 2 : 1.4,
            opacity: 0.95,
            fillOpacity: 0.88,
          });

          const ownerHtml = ptHasOwner
            ? `<div style="margin-top:3px;font-weight:600;color:#c6ff6b;text-shadow:0 0 8px rgba(184,255,87,0.6);">🤑💸💵 ${escapeHtml(pt.owner || '')}</div>`
            : '';

          marker.bindTooltip(
            `<div style="font-size:11px;line-height:1.35"><strong>${escapeHtml(pt.name)}</strong>${ownerHtml}<div style="opacity:0.8;margin-top:2px;">${escapeHtml(pt.city)}, ${escapeHtml(pt.state)} · ${escapeHtml(getOriginDisplayLabel(pt.origin))}</div></div>`,
            { direction: 'top', offset: [0, -6] }
          );
          marker.on('click', () => onSelectMapPoint(pt));
          marker.addTo(layer);
        } else {
          const count = cl.points.length;
          const dim = count >= 80 ? 40 : count >= 20 ? 34 : 29;
          const hasOwners = cl.ownerCount > 0;
          const icon = L.divIcon({
            className: '',
            html: `<div class="st-cluster-pill ${hasOwners ? 'has-owner' : ''}" style="width:${dim}px;height:${dim}px;">${count >= 1000 ? `${(count / 1000).toFixed(1)}k` : count}</div>`,
            iconSize: [dim, dim],
            iconAnchor: [dim / 2, dim / 2],
          });

          const clusterMarker = L.marker([cl.lat, cl.lng], {
            icon,
            zIndexOffset: hasOwners ? 320 : 220,
          });

          const ownerLine = hasOwners
            ? `<br/><span style="color:#c6ff6b;font-weight:600;">🤑💸💵 ${cl.ownerCount} con propietario</span>`
            : '';
          clusterMarker.bindTooltip(
            `<div style="font-size:11px;line-height:1.35"><strong>${count} comercios en esta zona</strong>${ownerLine}<br/><span style="opacity:0.75">Clic para acercar</span></div>`,
            { direction: 'top', offset: [0, -dim / 2] }
          );

          clusterMarker.on('click', () => {
            programmaticMoveRef.current = true;
            const bounds = L.latLngBounds(cl.points.map((p) => [p.lat, p.lng]));
            map.flyToBounds(bounds, {
              padding: [36, 36],
              maxZoom: Math.min(15, map.getZoom() + 3),
              duration: 0.65,
            });
          });
          clusterMarker.addTo(layer);
        }
      }
      return;
    }

    // Direct 60fps Canvas pins mode
    for (const pt of mapPoints) {
      if (pinnedIds.has(pt.id)) continue;
      const ptHasOwner = cleanString(pt.owner).length > 1;
      const color = getOriginColor(pt.origin);
      const marker = L.circleMarker([pt.lat, pt.lng], {
        renderer,
        radius: ptHasOwner ? 6.5 : 5,
        fillColor: color,
        color: ptHasOwner ? '#c6ff6b' : '#06090e',
        weight: ptHasOwner ? 2 : 1.4,
        opacity: 0.92,
        fillOpacity: 0.85,
      });

      const ownerHtml = ptHasOwner
        ? `<div style="margin-top:3px;font-weight:600;color:#c6ff6b;text-shadow:0 0 8px rgba(184,255,87,0.6);">🤑💸💵 ${escapeHtml(pt.owner || '')}</div>`
        : '';

      marker.bindTooltip(
        `<div style="font-size:11px;line-height:1.35"><strong>${escapeHtml(pt.name)}</strong>${ownerHtml}<div style="opacity:0.8;margin-top:2px;">${escapeHtml(pt.city)}, ${escapeHtml(pt.state)} · ${escapeHtml(getOriginDisplayLabel(pt.origin))}</div></div>`,
        { direction: 'top', offset: [0, -6] }
      );
      marker.on('click', () => onSelectMapPoint(pt));
      marker.addTo(layer);
    }
  }, [mapPoints, vizMode, mapZoom, pinnedEntries, onSelectMapPoint]);

  // Render active page / selected markers once per pinnedEntries change (keeps DOM nodes stable on hover)
  useEffect(() => {
    const layer = pinnedLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    pinnedMarkersRef.current.clear();
    lastOpenedPopupIdRef.current = null;

    const placedCoords: Array<{ lat: number; lng: number }> = [];

    for (const { record, loc } of pinnedEntries) {
      let overlapIdx = 0;
      for (const prev of placedCoords) {
        if (Math.abs(prev.lat - loc.lat) < 0.00004 && Math.abs(prev.lng - loc.lng) < 0.00004) {
          overlapIdx += 1;
        }
      }
      placedCoords.push({ lat: loc.lat, lng: loc.lng });

      let displayLat = loc.lat;
      let displayLng = loc.lng;
      if (overlapIdx > 0) {
        const angle = overlapIdx * 2.39996;
        const radius = 0.00008 * Math.sqrt(overlapIdx);
        displayLat += Math.sin(angle) * radius;
        displayLng += Math.cos(angle) * radius;
      }

      const recHasOwner = hasOwnerName(record);
      const baseColor = getOriginColor(record.origin);
      const size = recHasOwner ? 15 : 13;

      const icon = L.divIcon({
        className: '',
        html: `<div class="st-pin-dot ${recHasOwner ? 'has-owner' : ''}" style="width:${size}px;height:${size}px;background:${baseColor};"></div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });

      const marker = L.marker([displayLat, displayLng], {
        icon,
        zIndexOffset: recHasOwner ? 450 : 250,
        title: record.name,
      });

      const providers = getRecordProviders(record).slice(0, 3).join(' · ');
      const ownerPopupHtml =
        recHasOwner && record.owner
          ? `<div style="margin-top:6px;padding:3px 9px;border-radius:999px;display:inline-flex;align-items:center;gap:5px;background:rgba(10,56,18,0.88);border:1px solid rgba(57,255,20,0.9);box-shadow:0 0 14px rgba(57,255,20,0.65);">
               <span style="font-size:11px;">🤑💸💵</span>
               <span style="font-size:11px;font-weight:800;color:#e8ff47;text-shadow:0 0 8px rgba(57,255,20,0.95);">${escapeHtml(record.owner)}</span>
             </div>`
          : '';
      const cleanTel = record.phone ? record.phone.replace(/[^\d+]/g, '') : '';
      const phonePopupHtml = record.phone
        ? `<div style="margin-top:7px;display:flex;align-items:center;gap:8px;">
             <a href="tel:${escapeHtml(cleanTel)}" data-st-call-btn="1" style="display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:8px;background:rgba(57,255,20,0.18);border:1px solid rgba(57,255,20,0.72);color:#e8ff47;font-family:var(--font-mono);font-size:11px;font-weight:700;text-decoration:none;box-shadow:0 0 12px rgba(57,255,20,0.35);">
               📞 ${escapeHtml(record.phone)}
             </a>
           </div>`
        : '';

      const popupHtml = `
        <div style="font-family:var(--font-sans);color:#f1f5f9;">
          <div style="font-size:10px;font-weight:700;color:${baseColor};letter-spacing:0.03em;margin-bottom:3px;">
            ${escapeHtml(getOriginDisplayLabel(record.origin))} · ${loc.source === 'exact_gps' ? 'GPS 0 ms' : 'Geocodificado'}
          </div>
          <div style="font-size:13px;font-weight:800;line-height:1.3;color:#ffffff;">
            ${escapeHtml(record.name)}
          </div>
          ${ownerPopupHtml}
          <div style="font-size:11px;color:#cbd5e1;margin-top:5px;line-height:1.4;">
            ${escapeHtml(record.address || '')}${record.city ? `, ${escapeHtml(record.city)}` : ''}${record.state ? `, ${escapeHtml(record.state)}` : ''}
          </div>
          ${
            providers
              ? `<div style="font-size:11px;font-weight:600;color:#00f5ff;margin-top:4px;">${escapeHtml(providers)}</div>`
              : ''
          }
          ${phonePopupHtml}
        </div>
      `;

      marker.bindPopup(popupHtml, { maxWidth: 280 });
      marker.on('popupopen', (e) => {
        const el = e.popup.getElement();
        const callLink = el?.querySelector('[data-st-call-btn="1"]');
        if (callLink) {
          callLink.addEventListener(
            'click',
            () => {
              onStartPhoneCall?.(record);
            },
            { once: true }
          );
        }
      });
      marker.on('click', () => onSelectRecord(record));
      marker.on('mouseover', () => onHoverRecord(record.id));
      marker.on('mouseout', () => onHoverRecord(null));

      marker.addTo(layer);
      pinnedMarkersRef.current.set(record.id, { marker, record, baseColor });
    }
  }, [pinnedEntries, onSelectRecord, onHoverRecord, onStartPhoneCall]);

  // Lightweight in-place highlight & single popup sync for selected/hovered pinned markers
  useEffect(() => {
    for (const [id, entry] of pinnedMarkersRef.current.entries()) {
      const { marker, record, baseColor } = entry;
      const isSelected = selectedRecord?.id === id;
      const isHovered = hoveredRecordId === id;
      const recHasOwner = hasOwnerName(record);
      const color = isSelected ? '#22d3ee' : baseColor;
      const size = isSelected ? 19 : isHovered ? 16 : recHasOwner ? 15 : 13;

      marker.setZIndexOffset(isSelected ? 1100 : isHovered ? 850 : recHasOwner ? 450 : 250);
      const iconEl = marker.getElement();
      const dotEl = iconEl?.querySelector('.st-pin-dot') as HTMLElement | null;
      if (iconEl && dotEl) {
        iconEl.style.width = `${size}px`;
        iconEl.style.height = `${size}px`;
        iconEl.style.marginLeft = `${-size / 2}px`;
        iconEl.style.marginTop = `${-size / 2}px`;
        dotEl.style.width = `${size}px`;
        dotEl.style.height = `${size}px`;
        dotEl.style.background = color;
        dotEl.classList.toggle('is-selected', isSelected);
        dotEl.classList.toggle('is-hovered', isHovered);
      }
    }

    const selectedId = selectedRecord?.id ?? null;
    if (!selectedId) {
      lastOpenedPopupIdRef.current = null;
    } else if (selectedId !== lastOpenedPopupIdRef.current) {
      const selectedEntry = pinnedMarkersRef.current.get(selectedId);
      if (selectedEntry) {
        lastOpenedPopupIdRef.current = selectedId;
        selectedEntry.marker.openPopup();
      }
    }
  }, [pinnedEntries, selectedRecord, hoveredRecordId]);

  // Render user GPS location, Place focus pin, and Proximity Radar geodesic circle
  useEffect(() => {
    const layer = auxLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (activeNear) {
      L.circle([activeNear.lat, activeNear.lng], {
        radius: activeNear.radiusKm * 1000,
        color: '#22d3ee',
        weight: 1.5,
        dashArray: '5 5',
        fillColor: '#14b8a6',
        fillOpacity: 0.08,
      }).addTo(layer);
    }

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
  }, [userLocation, placeFocus, activeNear]);

  // Kinetic camera movement for selected business
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedLocation) return;
    programmaticMoveRef.current = true;
    const currentZoom = map.getZoom();
    map.flyTo([selectedLocation.lat, selectedLocation.lng], Math.max(currentZoom, 14), {
      duration: 0.72,
    });
  }, [selectedLocation]);

  // Camera movement for placeFocus
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !placeFocus) return;
    programmaticMoveRef.current = true;
    map.flyTo([placeFocus.lat, placeFocus.lng], 11, { duration: 0.8 });
  }, [placeFocus]);

  // Camera framing when changing country / state / scope / text search (respects manual user pan/zoom)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || selectedLocation || placeFocus || activeBounds || activeNear) return;

    const trimmedQuery = activeQuery.trim();
    const filterKey = `${activeCountryCode}|${activeStateCode}|${activeScope}|${trimmedQuery}`;
    const filterChanged = filterKey !== lastFilterKeyRef.current;
    if (filterChanged) {
      lastFilterKeyRef.current = filterKey;
      userMovedManuallyRef.current = false;
      framedWithPointsRef.current = '';
    }

    if (userMovedManuallyRef.current) return;

    const hasRegionalOrSearchFilter = Boolean(activeStateCode || activeCountryCode || trimmedQuery);
    if (!filterChanged && (!hasRegionalOrSearchFilter || framedWithPointsRef.current === filterKey)) {
      return;
    }

    if (hasRegionalOrSearchFilter && mapPoints.length === 1) {
      programmaticMoveRef.current = true;
      framedWithPointsRef.current = filterKey;
      map.flyTo([mapPoints[0].lat, mapPoints[0].lng], 14, { duration: 0.7 });
      return;
    }

    if (hasRegionalOrSearchFilter && mapPoints.length > 1) {
      const bounds = L.latLngBounds(mapPoints.slice(0, 220).map((p) => [p.lat, p.lng]));
      if (bounds.isValid()) {
        programmaticMoveRef.current = true;
        framedWithPointsRef.current = filterKey;
        map.fitBounds(bounds, {
          padding: [36, 36],
          maxZoom: trimmedQuery ? 13 : 10,
          animate: true,
        });
        return;
      }
    }

    if (!filterChanged || (trimmedQuery && !activeStateCode && !activeCountryCode)) {
      return;
    }

    const countryPresetKey = activeCountryCode ? `${activeCountryCode}_COUNTRY` : '';
    const preset =
      (activeStateCode && STATE_CAMERA_CENTERS[activeStateCode]) ||
      (countryPresetKey && STATE_CAMERA_CENTERS[countryPresetKey]) ||
      (activeScope === 'priority'
        ? STATE_CAMERA_CENTERS.PRIORITY
        : STATE_CAMERA_CENTERS.ALL);

    programmaticMoveRef.current = true;
    map.flyTo([preset.center.lat, preset.center.lng], preset.zoom, { duration: 0.7 });
  }, [
    activeCountryCode,
    activeStateCode,
    activeScope,
    activeQuery,
    selectedLocation,
    placeFocus,
    activeBounds,
    activeNear,
    mapPoints,
  ]);

  // Compute & draw live OSRM route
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
        L.polyline(coords, {
          color: '#06b6d4',
          weight: 9,
          opacity: 0.24,
          lineCap: 'round',
        }).addTo(layer);
        const mainLine = L.polyline(coords, {
          color: '#22d3ee',
          weight: 4.5,
          opacity: 0.96,
          lineCap: 'round',
        }).addTo(layer);

        programmaticMoveRef.current = true;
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
    for (const mp of mapPoints.slice(0, 260)) {
      pts.push([mp.lat, mp.lng]);
    }
    if (userLocation) pts.push([userLocation.lat, userLocation.lng]);
    if (pts.length === 0) return;
    programmaticMoveRef.current = true;
    setViewportDirty(false);
    if (pts.length === 1) {
      map.flyTo(pts[0], 14, { duration: 0.6 });
      return;
    }
    map.fitBounds(L.latLngBounds(pts), { padding: [38, 38], maxZoom: 14, animate: true });
  }, [pinnedEntries, mapPoints, userLocation]);

  const handleSearchInViewport = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const b = map.getBounds();
    onApplyBounds({
      south: b.getSouth(),
      west: b.getWest(),
      north: b.getNorth(),
      east: b.getEast(),
    });
    setViewportDirty(false);
  }, [onApplyBounds]);

  const handleToggleRadius = useCallback(
    (km: number) => {
      if (!radarOrigin) {
        onRequestMyLocation();
        return;
      }
      if (activeNear && activeNear.radiusKm === km) {
        onApplyNear(null);
        return;
      }
      onApplyNear({
        lat: radarOrigin.lat,
        lng: radarOrigin.lng,
        radiusKm: km,
      });
      const map = mapRef.current;
      if (map) {
        programmaticMoveRef.current = true;
        const zoomForKm = km <= 5 ? 12 : km <= 15 ? 11 : 9;
        map.flyTo([radarOrigin.lat, radarOrigin.lng], zoomForKm, { duration: 0.65 });
      }
    },
    [radarOrigin, activeNear, onApplyNear, onRequestMyLocation]
  );

  const handleCopy = useCallback(
    async (kind: 'address' | 'coords' | 'owner', value: string) => {
      try {
        await navigator.clipboard.writeText(value);
        setCopiedField(kind);
        window.setTimeout(() => setCopiedField(null), 1800);
      } catch {
        // ignore
      }
    },
    []
  );

  const ownerPinsInView = useMemo(() => {
    let n = 0;
    for (const p of mapPoints) {
      if (cleanString(p.owner).length > 1) n += 1;
    }
    return n;
  }, [mapPoints]);

  return (
    <section
      id="minimapa"
      aria-label="Minimapa cartográfico profesional Ultra v7"
      className="surface-panel flex flex-col overflow-hidden rounded-2xl"
    >
      {/* Sleek Minimalist Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold tracking-tight text-white">
              Minimapa Cartográfico Pro
            </h2>
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-300 tabular-nums">
              {totalGpsMatching.toLocaleString('es-MX')} GPS
            </span>
            {ownerPinsInView > 0 && (
              <span
                className="inline-flex items-center gap-1 rounded-md border border-[#b8ff57]/30 bg-[#173623]/60 px-1.5 py-0.5 font-mono text-[10px] text-[#d4ff8a] tabular-nums"
                title="Pines en vista con propietario documentado"
              >
                <span>💵</span>
                <span>{ownerPinsInView}</span>
              </span>
            )}
          </div>
          <p className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
            {centerCoords.lat.toFixed(3)}°, {centerCoords.lng.toFixed(3)}° · z{mapZoom}
            {placeFocus ? ` · ${placeFocus.label}` : ''}
          </p>
        </div>

        {/* Visualization Mode Switcher + Layer + Expand */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label="Modo de visualización cartográfica"
            className="inline-flex items-center rounded-lg border border-slate-800 bg-[#070b11] p-0.5"
          >
            <button
              type="button"
              onClick={() => setVizMode('clusters')}
              aria-pressed={vizMode === 'clusters'}
              title="Clústeres inteligentes (tecla C)"
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors ${
                vizMode === 'clusters'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Grid2x2 className="h-3 w-3 text-teal-400" />
              <span>Clúster</span>
            </button>
            <button
              type="button"
              onClick={() => setVizMode('pins')}
              aria-pressed={vizMode === 'pins'}
              title="Pines directos de alta densidad"
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors ${
                vizMode === 'pins'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Radar className="h-3 w-3 text-emerald-400" />
              <span>Pines</span>
            </button>
            <button
              type="button"
              onClick={() => setVizMode('heatmap')}
              aria-pressed={vizMode === 'heatmap'}
              title="Mapa de calor térmico (tecla H)"
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors ${
                vizMode === 'heatmap'
                  ? 'bg-slate-800 text-[#c6ff6b]'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Flame className="h-3 w-3 text-amber-400" />
              <span>Calor</span>
            </button>
          </div>

          <button
            type="button"
            onClick={cycleTileStyle}
            title="Cambiar capa cartográfica (tecla S)"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-800 bg-[#070b11] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-white whitespace-nowrap"
          >
            <Layers className="h-3.5 w-3.5 text-cyan-400" />
            <span>{TILE_CONFIGS[tileStyle].label}</span>
          </button>

          {googleMapsAvailable && onSwitchToGoogleMaps && (
            <button
              type="button"
              onClick={onSwitchToGoogleMaps}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-800 bg-[#070b11] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-cyan-400/60 hover:text-white whitespace-nowrap"
            >
              <span>Google</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleExpand}
            aria-label={isExpanded ? 'Volver a vista dividida' : 'Ampliar minimapa'}
            title="Ampliar o reducir minimapa (tecla F)"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-800 bg-[#070b11] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-teal-400/60 hover:text-white whitespace-nowrap"
          >
            {isExpanded ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Dividida</span>
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Ampliar</span>
              </>
            )}
          </button>

          {onCompressMap && (
            <button
              type="button"
              onClick={onCompressMap}
              aria-label="Comprimir minimapa"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-800 bg-[#070b11] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-emerald-400/60 hover:text-emerald-200 whitespace-nowrap"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Comprimir</span>
            </button>
          )}
        </div>
      </div>

      {/* Interactive Leaflet Map Canvas + Thermal Overlay + Floating Controls */}
      <div
        className={`relative w-full bg-[#070b11] ${
          isExpanded ? 'h-[64vh] min-h-[470px]' : 'h-[390px] lg:h-[440px]'
        }`}
      >
        <div
          ref={mapContainerRef}
          data-testid="ultra-minimap-canvas"
          className="st-leaflet-map h-full w-full"
        />

        {/* 60fps HTML5 Thermal Heatmap Canvas Overlay */}
        <canvas
          ref={heatCanvasRef}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 z-[390] transition-opacity duration-200 ${
            vizMode === 'heatmap' ? 'opacity-95' : 'opacity-0'
          }`}
        />

        {/* Top-Center Floating "Buscar en esta área" Pill */}
        {(viewportDirty || activeBounds) && (
          <div className="absolute left-1/2 top-3 z-[460] -translate-x-1/2">
            {viewportDirty ? (
              <button
                type="button"
                onClick={handleSearchInViewport}
                className="map-glass-dock inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-teal-200 transition-transform hover:scale-[1.02] hover:border-teal-400/60 hover:text-white whitespace-nowrap"
              >
                <ScanSearch className="h-3.5 w-3.5 text-teal-400" />
                <span>Buscar en esta área</span>
              </button>
            ) : (
              activeBounds && (
                <button
                  type="button"
                  onClick={() => onApplyBounds(null)}
                  className="map-glass-dock inline-flex h-8 items-center gap-1.5 rounded-full border-emerald-400/50 px-3 text-xs font-medium text-emerald-200 hover:text-white whitespace-nowrap"
                >
                  <span>Área filtrada</span>
                  <X className="h-3.5 w-3.5" />
                </button>
              )
            )}
          </div>
        )}

        {/* Right Floating Tactical Controls (Locate Me + Fit All + Batch Geocode) */}
        <div className="absolute right-3 top-3 z-[450] flex flex-col gap-1.5">
          <button
            type="button"
            onClick={onRequestMyLocation}
            aria-label="Centrar minimapa en mi ubicación"
            title="Centrar en mi ubicación GPS"
            className="map-glass-dock inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-200 transition-colors hover:border-teal-400/70 hover:text-teal-300"
          >
            <LocateFixed className="h-4 w-4" />
          </button>

          {(pinnedEntries.length > 0 || mapPoints.length > 0) && (
            <button
              type="button"
              onClick={handleFitAll}
              aria-label="Encuadrar todos los marcadores"
              title="Encuadrar pines visibles"
              className="map-glass-dock inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-200 transition-colors hover:border-teal-400/70 hover:text-teal-300"
            >
              <Compass className="h-4 w-4" />
            </button>
          )}

          {unlocatedVisibleCount > 0 && (
            <button
              type="button"
              onClick={onBatchLocateVisible}
              disabled={isBatchLocating}
              title={`Geocodificar ${unlocatedVisibleCount} comercios de esta página`}
              className="map-glass-dock inline-flex h-9 w-9 items-center justify-center rounded-xl text-teal-300 transition-colors hover:border-teal-400/70 hover:text-white disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Active Place Focus Chip */}
        {placeFocus && (
          <div className="map-glass-dock absolute bottom-8 left-3 z-[450] flex max-w-[66%] items-center gap-2 rounded-xl border-amber-500/40 px-3 py-1.5 text-xs text-amber-200">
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

      {/* Cartographic Legend + Proximity Radar Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 bg-[#080c14] px-4 py-2 text-[11px] text-slate-400">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border border-[#c6ff6b] bg-emerald-500 shadow-[0_0_8px_rgba(184,255,87,0.65)]" />
            <span className="text-[#d7ff94]">Propietario 💵</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span>Cruzada</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-500" />
            <span>Drive/Maestra</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-sky-400" />
            <span>GitHub</span>
          </span>
        </div>

        {/* Proximity Radar Quick Pills */}
        <div className="flex items-center gap-1">
          <span className="text-[10px] text-slate-500">Radar:</span>
          {[5, 15, 50].map((km) => {
            const active = activeNear?.radiusKm === km;
            return (
              <button
                key={km}
                type="button"
                onClick={() => handleToggleRadius(km)}
                className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/50'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
              >
                {km}km
              </button>
            );
          })}
        </div>
      </div>

      {/* Live OSRM Route Summary Bar */}
      {(isLoadingRoute || routeSummary || routeError) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 bg-[#0a111b] px-4 py-2.5">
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
                      : 'Geocodificado'}
                  </span>
                </div>

                <div className="mt-1 truncate text-sm font-semibold text-white">
                  {selectedRecord.name}
                </div>

                {hasOwnerName(selectedRecord) && selectedRecord.owner && (
                  <div className="mt-1.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy('owner', selectedRecord.owner || '')
                      }
                      title="Clic para copiar nombre del propietario"
                      className="owner-badge text-left transition-opacity hover:opacity-90"
                    >
                      <span className="owner-emojis" aria-hidden="true">
                        🤑💸💵
                      </span>
                      <span className="owner-luminescent truncate max-w-[260px] text-xs">
                        {selectedRecord.owner}
                      </span>
                      {copiedField === 'owner' && (
                        <Check className="h-3 w-3 text-emerald-300 shrink-0" />
                      )}
                    </button>
                  </div>
                )}

                <p className="mt-1 text-xs leading-relaxed text-slate-300">
                  {buildFullAddress(selectedRecord)}
                </p>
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
                className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-[#070b11] px-2 py-1 font-mono text-[11px] text-slate-400 tabular-nums transition-colors hover:border-slate-700 hover:text-slate-200 shrink-0"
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
                  onClick={() => onStartPhoneCall?.(selectedRecord)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono font-semibold text-emerald-300 hover:bg-emerald-500/20 hover:text-emerald-200"
                >
                  <Phone className="h-3.5 w-3.5" />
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
                  <span>Web</span>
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
                href={`https://waze.com/ul?ll=${selectedLocation.lat},${selectedLocation.lng}&navigate=yes`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
              >
                <span>Waze</span>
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
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 shrink-0 text-teal-400/80" />
              <span>
                Selecciona cualquier clúster o pin para inspeccionar propietario, GPS y ruta.
              </span>
            </div>
            <span className="hidden sm:inline font-mono text-[10px] text-slate-500">
              Atajos: S Capas · C Clúster · H Calor · F Ampliar
            </span>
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
