import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  Download,
  LayoutGrid,
  List,
  Map as MapIcon,
  Maximize2,
  PhoneCall,
  RotateCcw,
} from 'lucide-react';
import { BusinessCard } from './components/BusinessCard';
import {
  CallSidebarDock,
  getOutcomeLabel,
  loadAllCallLogs,
  saveCallLogEntry,
  type SavedCallLog,
} from './components/CallSidebarDock';
import { ConnectedMiniMap } from './components/ConnectedMiniMap';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LuminousParticles } from './components/LuminousParticles';
import { PaginationBar } from './components/PaginationBar';
import { SourcesSection } from './components/SourcesSection';
import { UltraMiniMap } from './components/UltraMiniMap';
import {
  UnifiedSearchBar,
  type SelectedPlaceFocus,
} from './components/UnifiedSearchBar';
import type {
  DirectoryFacets,
  DirectoryMetadata,
  DirectoryRecord,
  DirectoryStats,
  MapBoundsFilter,
  MapPoint,
  PriorityStateConfig,
  ProximityFilter,
  RecordOrigin,
  ResolvedLocation,
  SearchFilters,
} from './types/directory';
import {
  buildCsvExport,
  buildFullAddress,
  DEFAULT_PRIORITY_STATES,
  extractCityFromAddress,
  extractUsStateCodeFromAddress,
  getOriginDisplayLabel,
  STATE_CAMERA_CENTERS,
} from './utils/directoryLogic';
import {
  exportDirectoryRecords,
  fetchMapPoints as fetchMapPointsClient,
  fetchMapsApiKey,
  geocodeRecordClient,
  resyncDirectory,
  searchDirectory,
  subscribeStaticHydration,
  type StaticHydrationStatus,
} from './services/directoryClient';

const INITIAL_FILTERS: SearchFilters = {
  query: '',
  scope: 'all',
  country: '',
  state: '',
  provider: '',
  category: '',
  status: 'all',
  origin: 'all',
  gpsOnly: false,
  ownersOnly: false,
  phoneOnly: false,
  includeCommercial: false,
  bounds: null,
  near: null,
  sort: 'priority',
};

const EMPTY_FACETS: DirectoryFacets = {
  countries: [],
  states: [],
  providers: [],
  categories: [],
  origins: [],
};

const EMPTY_STATS: DirectoryStats = {
  totalAll: 0,
  totalPriority: 0,
  totalWithGps: 0,
  totalWithPhone: 0,
  totalEnriched: 0,
  totalVercel: 0,
  totalDriveExclusive: 0,
  totalGithubExclusive: 0,
  sourcesIntegrated: 105,
  rawRowsScanned: 2500000,
  shardCount: 119,
  generatedAt: '',
  totalWithOwner: 0,
  totalCommercialAvailable: 0,
  totalCommercialLoaded: 0,
};

const PAGE_SIZE = 16;

function getInitialEnvMapsKey(): string {
  const envKey =
    (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';
  if (!envKey || envKey === 'MY_GOOGLE_MAPS_API_KEY') return '';
  return envKey.trim();
}

function getInitialFiltersFromUrl(): SearchFilters {
  if (typeof window === 'undefined') return INITIAL_FILTERS;
  const params = new URLSearchParams(window.location.search);
  const query = (params.get('q') || '').trim();
  const country = (params.get('country') || '').trim().toUpperCase();
  const state = (params.get('state') || '').trim().toUpperCase();
  const provider = (params.get('provider') || '').trim();
  const category = (params.get('category') || '').trim();
  const rawScope = params.get('scope');
  const rawStatus = params.get('status');
  const rawOrigin = params.get('origin');
  const rawSort = params.get('sort');
  const rawGps = params.get('gps');
  const rawOwners = params.get('owners');
  const rawPhone = params.get('phone');
  const rawCommercial = params.get('commercial');

  return {
    query,
    scope: rawScope === 'priority' ? 'priority' : 'all',
    country,
    state,
    provider,
    category,
    status:
      rawStatus === 'source_listed' || rawStatus === 'pending'
        ? rawStatus
        : 'all',
    origin:
      rawOrigin === 'vercel' ||
      rawOrigin === 'both' ||
      rawOrigin === 'drive' ||
      rawOrigin === 'github' ||
      rawOrigin === 'commercial'
        ? rawOrigin
        : 'all',
    gpsOnly: rawGps === '1' || rawGps === 'true',
    ownersOnly: rawOwners === '1' || rawOwners === 'true',
    phoneOnly: rawPhone === '1' || rawPhone === 'true',
    includeCommercial:
      rawCommercial === '1' ||
      rawCommercial === 'true' ||
      rawOrigin === 'commercial',
    bounds: null,
    near: null,
    sort:
      rawSort === 'name' ||
      rawSort === 'city' ||
      rawSort === 'gps' ||
      rawSort === 'owner'
        ? rawSort
        : 'priority',
  };
}

const LAST_PAGE_STORAGE_KEY = 'st_remesas_last_page_v1';

function getInitialPageFromUrl(): number {
  if (typeof window === 'undefined') return 1;
  const params = new URLSearchParams(window.location.search);
  const rawUrlPage = params.get('page');
  if (rawUrlPage) {
    const parsed = Number.parseInt(rawUrlPage, 10);
    if (Number.isFinite(parsed) && parsed >= 1) return parsed;
  }
  try {
    const saved = window.sessionStorage.getItem(LAST_PAGE_STORAGE_KEY);
    if (saved) {
      const parsed = Number.parseInt(saved, 10);
      if (Number.isFinite(parsed) && parsed >= 1) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return 1;
}

export default function App() {
  const [mapsApiKey, setMapsApiKey] = useState<string>(getInitialEnvMapsKey);
  const [mapEngine, setMapEngine] = useState<'ultra' | 'google'>(() =>
    getInitialEnvMapsKey() ? 'google' : 'ultra'
  );
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [staticHydration, setStaticHydration] =
    useState<StaticHydrationStatus | null>(null);

  const [filters, setFilters] = useState<SearchFilters>(getInitialFiltersFromUrl);
  const [page, setPage] = useState<number>(getInitialPageFromUrl);
  const [density, setDensity] = useState<'cards' | 'rows'>('cards');

  const [items, setItems] = useState<DirectoryRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPriority, setTotalPriority] = useState(0);
  const [totalAll, setTotalAll] = useState(0);
  const [totalWithGps, setTotalWithGps] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [facets, setFacets] = useState<DirectoryFacets>(EMPTY_FACETS);
  const [stats, setStats] = useState<DirectoryStats>(EMPTY_STATS);
  const [priorityStates, setPriorityStates] = useState<PriorityStateConfig[]>(
    DEFAULT_PRIORITY_STATES
  );
  const [metadata, setMetadata] = useState<DirectoryMetadata>({});
  const [syncedAt, setSyncedAt] = useState('');
  const [sourceUrl, setSourceUrl] = useState(
    'https://stokertransfer1126-design.github.io/st.remesas.marquetas/'
  );

  const [isLoadingDirectory, setIsLoadingDirectory] = useState(true);
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  // Connected mini-map state
  const [mapPoints, setMapPoints] = useState<MapPoint[]>([]);
  const [totalGpsMatching, setTotalGpsMatching] = useState(0);
  const [recordsById, setRecordsById] = useState<Record<string, DirectoryRecord>>({});
  const [resolvedById, setResolvedById] = useState<Record<string, ResolvedLocation>>({});
  const [selectedRecord, setSelectedRecord] = useState<DirectoryRecord | null>(null);
  const [hoveredRecordId, setHoveredRecordId] = useState<string | null>(null);
  const [locatingRecordId, setLocatingRecordId] = useState<string | null>(null);
  const [isBatchLocating, setIsBatchLocating] = useState(false);
  const [placeFocus, setPlaceFocus] = useState<SelectedPlaceFocus | null>(null);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(
    null
  );
  const [isLocatingUser, setIsLocatingUser] = useState(false);
  const [isMapExpanded, setIsMapExpanded] = useState(false);
  const [activeCallRecord, setActiveCallRecord] = useState<DirectoryRecord | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.sessionStorage.getItem('st_remesas_active_call_v1');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { record?: DirectoryRecord };
      if (parsed?.record && parsed.record.id && parsed.record.name) {
        return parsed.record;
      }
      return null;
    } catch {
      return null;
    }
  });
  const [isMapCompressed, setIsMapCompressed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      const raw = window.sessionStorage.getItem('st_remesas_active_call_v1');
      if (!raw) return false;
      const parsed = JSON.parse(raw) as { record?: DirectoryRecord };
      return Boolean(parsed?.record?.id && parsed?.record?.name);
    } catch {
      return false;
    }
  });
  const [callStartedAt, setCallStartedAt] = useState<number>(() => {
    if (typeof window === 'undefined') return Date.now();
    try {
      const raw = window.sessionStorage.getItem('st_remesas_active_call_v1');
      if (!raw) return Date.now();
      const parsed = JSON.parse(raw) as { startedAt?: number };
      return typeof parsed?.startedAt === 'number' && Number.isFinite(parsed.startedAt)
        ? parsed.startedAt
        : Date.now();
    } catch {
      return Date.now();
    }
  });
  const [callLogs, setCallLogs] = useState<Record<string, SavedCallLog>>(() =>
    loadAllCallLogs()
  );
  const [routeTarget, setRouteTarget] = useState<DirectoryRecord | null>(null);
  const [mapNotice, setMapNotice] = useState<string | null>(null);

  const resolvedRef = useRef(resolvedById);
  resolvedRef.current = resolvedById;
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const pageRef = useRef(page);
  pageRef.current = page;

  useEffect(() => {
    const onQuotaExceeded = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  // Sync URL query parameters, session page persistence & document title
  useEffect(() => {
    const params = new URLSearchParams();
    if (filters.query.trim()) params.set('q', filters.query.trim());
    if (filters.country) params.set('country', filters.country);
    if (filters.state) params.set('state', filters.state);
    if (filters.provider) params.set('provider', filters.provider);
    if (filters.category) params.set('category', filters.category);
    if (filters.scope !== 'all') params.set('scope', filters.scope);
    if (filters.status !== 'all') params.set('status', filters.status);
    if (filters.origin && filters.origin !== 'all') params.set('origin', filters.origin);
    if (filters.gpsOnly) params.set('gps', '1');
    if (filters.ownersOnly) params.set('owners', '1');
    if (filters.phoneOnly) params.set('phone', '1');
    if (filters.includeCommercial) params.set('commercial', '1');
    if (filters.sort !== 'priority') params.set('sort', filters.sort);
    if (page > 1) params.set('page', String(page));

    try {
      window.sessionStorage.setItem(LAST_PAGE_STORAGE_KEY, String(page));
    } catch {
      // ignore storage errors
    }

    const searchStr = params.toString();
    const nextRelativeUrl = searchStr
      ? `${window.location.pathname}?${searchStr}`
      : window.location.pathname;
    window.history.replaceState(null, '', nextRelativeUrl);

    const titleParts: string[] = [];
    if (filters.query.trim()) titleParts.push(filters.query.trim());
    if (filters.ownersOnly) titleParts.push('Propietarios');
    if (filters.state) titleParts.push(filters.state);
    else if (filters.country) titleParts.push(filters.country);
    if (filters.provider) titleParts.push(filters.provider);
    if (page > 1) titleParts.push(`Pág. ${page}`);
    document.title =
      titleParts.length > 0
        ? `${titleParts.join(' · ')} — ST Remesas · Base Maestra`
        : 'ST Remesas · Base Maestra Consolidada y Minimapa Pro';
  }, [filters, page]);

  useEffect(() => {
    if (mapsApiKey) return;
    let cancelled = false;
    fetchMapsApiKey()
      .then((apiKey) => {
        if (!cancelled && apiKey) {
          setMapsApiKey(apiKey);
          setMapEngine('google');
        }
      })
      .catch(() => {
        // Ultra cartographic minimap operates without external key
      });
    return () => {
      cancelled = true;
    };
  }, [mapsApiKey]);

  const fetchDirectoryPage = useCallback(
    async (activeFilters: SearchFilters, activePage: number) => {
      setIsLoadingDirectory(true);
      setDirectoryError(null);

      try {
        const data = await searchDirectory(activeFilters, activePage, PAGE_SIZE);
        const pageItems = data.items || [];
        const nextTotalPages = Math.max(1, data.totalPages || 1);

        if (activePage > nextTotalPages) {
          setPage(nextTotalPages);
        }

        setItems(pageItems);
        setTotal(data.total || 0);
        setTotalPriority(data.totalPriority || 0);
        setTotalAll(data.totalAll || 0);
        setTotalWithGps(data.totalWithGps || 0);
        setTotalPages(nextTotalPages);
        setFacets(data.facets || EMPTY_FACETS);
        if (data.stats) setStats(data.stats);
        if (Array.isArray(data.priorityStates) && data.priorityStates.length > 0) {
          setPriorityStates(data.priorityStates);
        }
        setMetadata(data.metadata || {});
        setSyncedAt(data.syncedAt || '');
        setSourceUrl(
          data.sourceUrl ||
            'https://stokertransfer1126-design.github.io/st.remesas.marquetas/'
        );

        setRecordsById((prev) => {
          const next = { ...prev };
          for (const rec of pageItems) {
            next[rec.id] = rec;
          }
          return next;
        });

        setResolvedById((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const rec of pageItems) {
            if (rec.lat != null && rec.lng != null && !next[rec.id]) {
              next[rec.id] = {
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
              };
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      } catch (err) {
        setDirectoryError(
          err instanceof Error
            ? err.message
            : 'No fue posible conectar con la Base Maestra de ST Remesas.'
        );
      } finally {
        setIsLoadingDirectory(false);
      }
    },
    []
  );

  const fetchMapPoints = useCallback(async (activeFilters: SearchFilters) => {
    try {
      const data = await fetchMapPointsClient(activeFilters, 650);
      setMapPoints(data.points || []);
      setTotalGpsMatching(data.totalGpsMatching || 0);
    } catch {
      // non-fatal
    }
  }, []);

  const usingGoogleMaps = mapEngine === 'google' && Boolean(mapsApiKey);
  const usingGoogleMapsRef = useRef(usingGoogleMaps);
  usingGoogleMapsRef.current = usingGoogleMaps;

  // Refresh smoothly as static shards or commercial shards stream in
  useEffect(() => {
    let lastRefreshedShards = -1;
    let lastCommercialFiles = -1;
    return subscribeStaticHydration((status) => {
      setStaticHydration(status);
      const shardStep =
        status.complete || status.shardsLoaded - lastRefreshedShards >= 32;
      const commStep =
        (status.commercialFilesLoaded || 0) > lastCommercialFiles &&
        ((status.commercialFilesLoaded || 0) - lastCommercialFiles >= 8 ||
          !status.commercialStreaming);

      if ((shardStep && status.shardsLoaded > 0) || commStep) {
        lastRefreshedShards = status.shardsLoaded;
        lastCommercialFiles = status.commercialFilesLoaded || 0;
        void fetchDirectoryPage(filtersRef.current, pageRef.current);
        if (!usingGoogleMapsRef.current) {
          void fetchMapPoints(filtersRef.current);
        }
      }
    });
  }, [fetchDirectoryPage, fetchMapPoints]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchDirectoryPage(filters, page);
    }, 100);
    return () => clearTimeout(timer);
  }, [filters, page, fetchDirectoryPage]);

  useEffect(() => {
    if (usingGoogleMaps) return;
    const timer = setTimeout(() => {
      void fetchMapPoints(filters);
    }, 140);
    return () => clearTimeout(timer);
  }, [filters, fetchMapPoints, usingGoogleMaps]);

  const locateRecord = useCallback(
    async (
      record: DirectoryRecord,
      selectOnComplete = true
    ): Promise<ResolvedLocation | null> => {
      setRecordsById((prev) => ({ ...prev, [record.id]: record }));

      const existing = resolvedRef.current[record.id];
      if (existing) {
        if (selectOnComplete) {
          setSelectedRecord(record);
          setMapNotice(null);
        }
        return existing;
      }

      if (record.lat != null && record.lng != null) {
        const instant: ResolvedLocation = {
          id: record.id,
          lat: record.lat,
          lng: record.lng,
          formattedAddress: buildFullAddress(record),
          displayName: record.name,
          googleMapsURI:
            record.profiles?.google_maps ||
            `https://www.google.com/maps/search/?api=1&query=${record.lat},${record.lng}`,
          source: 'exact_gps',
          resolvedAt: Date.now(),
        };
        setResolvedById((prev) => ({ ...prev, [record.id]: instant }));
        if (selectOnComplete) {
          setSelectedRecord(record);
          setMapNotice(null);
        }
        return instant;
      }

      if (selectOnComplete) {
        setSelectedRecord(record);
        setLocatingRecordId(record.id);
        setMapNotice(null);
      }

      try {
        const payload = await geocodeRecordClient(record);

        if (payload.quotaExceeded) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          if (selectOnComplete) {
            setMapNotice('Se alcanzó el límite de consultas de geocodificación.');
          }
          return null;
        }

        if (!payload.location) {
          if (selectOnComplete) {
            setMapNotice(
              payload.error ||
                `No se pudo ubicar la dirección exacta de ${record.name}.`
            );
          }
          return null;
        }

        const resolved = payload.location;
        setResolvedById((prev) => ({ ...prev, [record.id]: resolved }));
        if (selectOnComplete) {
          setSelectedRecord(record);
          setMapNotice(null);
        }
        return resolved;
      } catch {
        if (selectOnComplete) {
          setMapNotice('Error de red al consultar coordenadas.');
        }
        return null;
      } finally {
        if (selectOnComplete) {
          setLocatingRecordId((curr) => (curr === record.id ? null : curr));
        }
      }
    },
    []
  );

  const handleBatchLocateVisible = useCallback(async () => {
    const candidates = items
      .filter(
        (item) =>
          !resolvedRef.current[item.id] &&
          (item.lat == null || item.lng == null)
      )
      .slice(0, PAGE_SIZE);
    if (candidates.length === 0) return;

    setIsBatchLocating(true);
    setMapNotice(null);

    const resolvedList: DirectoryRecord[] = [];
    let cursor = 0;
    const workerCount = Math.min(3, candidates.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < candidates.length) {
          const candidate = candidates[cursor++];
          const result = await locateRecord(candidate, false);
          if (result) {
            resolvedList.push(candidate);
          }
        }
      })
    );

    if (resolvedList.length > 0 && !selectedRecord) {
      setSelectedRecord(resolvedList[0]);
    }
    setIsBatchLocating(false);
  }, [items, locateRecord, selectedRecord]);

  const applyRegionalRouteOrigin = useCallback(
    (rec: DirectoryRecord, destLoc: ResolvedLocation) => {
      const normCity = (rec.city || '').trim().toLowerCase();
      const sameStatePoints = mapPoints.filter((pt) => pt.state === rec.state);
      const sameCityPoints = normCity
        ? sameStatePoints.filter((pt) => pt.city.trim().toLowerCase() === normCity)
        : [];
      const pool = sameCityPoints.length > 1 ? sameCityPoints : sameStatePoints;

      let originCoords: { lat: number; lng: number } | null = null;
      if (pool.length > 0) {
        let sumLat = 0;
        let sumLng = 0;
        for (const pt of pool) {
          sumLat += pt.lat;
          sumLng += pt.lng;
        }
        const avgLat = sumLat / pool.length;
        const avgLng = sumLng / pool.length;
        if (Math.hypot(avgLat - destLoc.lat, avgLng - destLoc.lng) >= 0.003) {
          originCoords = { lat: avgLat, lng: avgLng };
        }
      }

      if (!originCoords) {
        const regionCenter =
          STATE_CAMERA_CENTERS[rec.state]?.center ||
          STATE_CAMERA_CENTERS[`${rec.country}_COUNTRY`]?.center;
        if (regionCenter) {
          const delta = Math.hypot(
            regionCenter.lat - destLoc.lat,
            regionCenter.lng - destLoc.lng
          );
          if (delta >= 0.003 && delta <= 1.2) {
            originCoords = { lat: regionCenter.lat, lng: regionCenter.lng };
          }
        }
      }

      if (!originCoords) {
        originCoords = { lat: destLoc.lat + 0.014, lng: destLoc.lng - 0.014 };
      }

      setPlaceFocus({
        label: `Referencia local (${rec.city || rec.state || rec.country})`,
        formattedAddress:
          'Origen regional estimado · activa Cerca de mí para tu GPS exacto',
        lat: originCoords.lat,
        lng: originCoords.lng,
      });
      setRouteTarget(rec);
      setMapNotice(
        'Ruta estimada desde referencia local. Activa «Cerca de mí» si deseas usar tu GPS actual.'
      );
    },
    [mapPoints]
  );

  const handleRequestMyLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setMapNotice('Tu navegador no permite geolocalización.');
      return;
    }
    setIsLocatingUser(true);
    setMapNotice(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        setUserLocation(coords);
        setPlaceFocus({
          label: 'Mi ubicación actual',
          formattedAddress: `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`,
          lat: coords.lat,
          lng: coords.lng,
        });
        setIsLocatingUser(false);
      },
      () => {
        setMapNotice(
          'No se pudo obtener tu ubicación actual. Puedes buscar cualquier ciudad o código postal en el buscador.'
        );
        setIsLocatingUser(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }, []);

  const handleStartRoute = useCallback(
    async (record: DirectoryRecord) => {
      setIsMapCompressed(false);
      const loc = await locateRecord(record, true);
      if (!loc) return;

      if (!userLocation && !placeFocus) {
        if (navigator.geolocation) {
          setIsLocatingUser(true);
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              setUserLocation({
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
              });
              setRouteTarget(record);
              setIsLocatingUser(false);
            },
            () => {
              setIsLocatingUser(false);
              applyRegionalRouteOrigin(record, loc);
            },
            { timeout: 6000 }
          );
        } else {
          applyRegionalRouteOrigin(record, loc);
        }
        return;
      }

      setRouteTarget(record);
    },
    [locateRecord, userLocation, placeFocus, applyRegionalRouteOrigin]
  );

  const pendingCallTimerRef = useRef<number | null>(null);

  const activateCallSidebar = useCallback(
    (record: DirectoryRecord, startedAt: number) => {
      setActiveCallRecord(record);
      setCallStartedAt(startedAt);
      setSelectedRecord(record);
      setRecordsById((prev) =>
        prev[record.id] ? prev : { ...prev, [record.id]: record }
      );
      setIsMapExpanded(false);
      setIsMapCompressed(true);
    },
    []
  );

  // Sync active call sidebar cleanly when returning from Android/iOS native phone dialer
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden) return;
      try {
        const raw = window.sessionStorage.getItem('st_remesas_active_call_v1');
        if (!raw) return;
        const parsed = JSON.parse(raw) as {
          record?: DirectoryRecord;
          startedAt?: number;
        };
        if (parsed?.record?.id && parsed.record.name) {
          activateCallSidebar(
            parsed.record,
            typeof parsed.startedAt === 'number' ? parsed.startedAt : Date.now()
          );
        }
      } catch {
        // ignore storage errors
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (pendingCallTimerRef.current !== null) {
        window.clearTimeout(pendingCallTimerRef.current);
      }
    };
  }, [activateCallSidebar]);

  const handleStartPhoneCall = useCallback(
    (record: DirectoryRecord) => {
      const startedAt = Date.now();
      try {
        window.sessionStorage.setItem(
          'st_remesas_active_call_v1',
          JSON.stringify({ record, startedAt })
        );
      } catch {
        // ignore storage errors
      }
      if (pendingCallTimerRef.current !== null) {
        window.clearTimeout(pendingCallTimerRef.current);
      }
      // Keep main thread 100% idle during native Android/iOS tel: dialer handoff,
      // then compress minimap & reveal call sidebar smoothly.
      pendingCallTimerRef.current = window.setTimeout(() => {
        pendingCallTimerRef.current = null;
        activateCallSidebar(record, startedAt);
      }, 420);
    },
    [activateCallSidebar]
  );

  const handleEndPhoneCall = useCallback(() => {
    if (pendingCallTimerRef.current !== null) {
      window.clearTimeout(pendingCallTimerRef.current);
      pendingCallTimerRef.current = null;
    }
    setActiveCallRecord(null);
    setIsMapCompressed(false);
    try {
      window.sessionStorage.removeItem('st_remesas_active_call_v1');
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleSaveCallLog = useCallback((recordId: string, log: SavedCallLog) => {
    const nextAll = saveCallLogEntry(recordId, log);
    setCallLogs(nextAll);
  }, []);

  const handlePageChange = useCallback((nextPage: number) => {
    setPage(nextPage);
    window.scrollTo({ top: 150, behavior: 'smooth' });
  }, []);

  const handleLocateFromCard = useCallback(
    (rec: DirectoryRecord) => {
      void locateRecord(rec, true);
    },
    [locateRecord]
  );

  const handleRouteFromCard = useCallback(
    (rec: DirectoryRecord) => {
      void handleStartRoute(rec);
    },
    [handleStartRoute]
  );

  const handleFiltersChange = useCallback((next: Partial<SearchFilters>) => {
    setFilters((prev) => ({ ...prev, ...next }));
    setPage(1);
    setExportNotice(null);
  }, []);

  const handleApplyBounds = useCallback((bounds: MapBoundsFilter | null) => {
    setFilters((prev) => ({
      ...prev,
      bounds,
      ...(bounds ? { scope: 'all' } : {}),
    }));
    setPage(1);
  }, []);

  const handleApplyNear = useCallback((near: ProximityFilter | null) => {
    setFilters((prev) => ({
      ...prev,
      near,
      ...(near ? { scope: 'all' } : {}),
    }));
    setPage(1);
  }, []);

  const handleResetFilters = useCallback(() => {
    setFilters(INITIAL_FILTERS);
    setPage(1);
    setPlaceFocus(null);
    setSelectedRecord(null);
    setRouteTarget(null);
    setExportNotice(null);
    setMapNotice(null);
  }, []);

  const handleSelectGooglePlace = useCallback((focus: SelectedPlaceFocus) => {
    setPlaceFocus(focus);
    setSelectedRecord(null);
    setRouteTarget(null);

    const stateCode = extractUsStateCodeFromAddress(focus.formattedAddress);
    const city = extractCityFromAddress(focus.formattedAddress);

    setFilters((prev) => ({
      ...prev,
      query: city || focus.label,
      state: stateCode || prev.state,
      scope: 'all',
    }));
    setPage(1);
  }, []);

  const handleSelectRecordFromMapOrDropdown = useCallback(
    (record: DirectoryRecord) => {
      void locateRecord(record, true);
      const el = document.getElementById(`record-${record.id}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    },
    [locateRecord]
  );

  const handleSelectMapPoint = useCallback((point: MapPoint) => {
    const rec: DirectoryRecord = {
      id: point.id,
      name: point.name,
      address: point.address,
      city: point.city,
      state: point.state,
      postal_code: point.postal_code,
      country: point.country,
      phone: point.phone,
      owner: point.owner,
      website: point.website,
      category: point.category,
      providers: point.providers,
      remittance_status: point.remittance_status,
      origin: point.origin,
      origin_label: getOriginDisplayLabel(point.origin),
      lat: point.lat,
      lng: point.lng,
      has_gps: true,
    };

    const loc: ResolvedLocation = {
      id: point.id,
      lat: point.lat,
      lng: point.lng,
      formattedAddress: buildFullAddress(rec),
      displayName: point.name,
      googleMapsURI: `https://www.google.com/maps/search/?api=1&query=${point.lat},${point.lng}`,
      source: 'exact_gps',
      resolvedAt: Date.now(),
    };

    setRecordsById((prev) => ({ ...prev, [rec.id]: prev[rec.id] || rec }));
    setResolvedById((prev) => ({ ...prev, [rec.id]: loc }));
    setSelectedRecord(rec);
    setMapNotice(null);
  }, []);

  const handleExportCsv = useCallback(async () => {
    setIsExporting(true);
    setExportNotice(null);
    try {
      const data = await exportDirectoryRecords(filters, 15000);
      if (!data.records?.length) {
        setExportNotice('No hay registros para exportar con los filtros actuales.');
        return;
      }

      const csv = buildCsvExport(data.records);
      const url = URL.createObjectURL(
        new Blob([csv], { type: 'text/csv;charset=utf-8' })
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = 'st-remesas-base-maestra-v7.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportNotice(
        data.truncated
          ? `Exportados ${data.records.length.toLocaleString('es-MX')} de ${data.total.toLocaleString('es-MX')} registros.`
          : `Exportados ${data.records.length.toLocaleString('es-MX')} registros.`
      );
    } catch {
      setExportNotice('No se pudo generar el archivo CSV.');
    } finally {
      setIsExporting(false);
    }
  }, [filters]);

  const handleResync = useCallback(async () => {
    setIsSyncing(true);
    try {
      await resyncDirectory();
      await Promise.all([
        fetchDirectoryPage(filters, page),
        fetchMapPoints(filters),
      ]);
    } finally {
      setIsSyncing(false);
    }
  }, [fetchDirectoryPage, fetchMapPoints, filters, page]);

  const showingFrom = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const showingTo = Math.min(total, page * PAGE_SIZE);
  const totalConsolidatedUniverse =
    totalAll +
    Math.max(0, (stats.totalCommercialAvailable || 0) - (stats.totalCommercialLoaded || 0));

  const workspaceContent = useMemo(
    () => (
      <div className="mx-auto max-w-[1440px] px-4 pb-16 pt-6 sm:px-6 lg:px-8">
        {/* Clean Minimalist Header + Consolidated Telemetry Tiles */}
        <section className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-extrabold tracking-[-0.025em] text-white sm:text-3xl [text-wrap:balance]">
                Base Maestra de Remesas y{' '}
                <span className="bg-gradient-to-r from-[#39ff14] via-[#00f5c4] to-[#00f5ff] bg-clip-text text-transparent">
                  Minimapa Pro
                </span>
              </h1>
              <span className="slogan-pill-lumen">
                <span className="slogan-lumen-lime">ya pegatis wey 🤑💸🔥</span>
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              Consolidación integral EE. UU., Canadá, México y Puerto Rico · búsqueda
              instantánea de comercios, conectores, teléfonos y propietarios verificados.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:flex lg:flex-wrap lg:items-stretch lg:gap-2 tabular-nums">
            <div className="kpi-tile rounded-xl px-3 py-2">
              <span className="block font-mono text-sm font-bold text-white sm:text-base">
                {totalAll.toLocaleString('es-MX')}
              </span>
              <span className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
                Base curada
              </span>
            </div>
            <button
              type="button"
              onClick={() => handleFiltersChange({ ownersOnly: !filters.ownersOnly })}
              className={`kpi-tile rounded-xl px-3 py-2 text-left transition-colors ${
                filters.ownersOnly
                  ? 'border-[#39ff14]/85 bg-[#091e10]'
                  : 'border-[#39ff14]/25 hover:border-[#39ff14]/60'
              }`}
              title="Filtrar comercios con propietario verificado"
            >
              <span className="owner-luminescent block font-mono text-sm sm:text-base">
                {(stats.totalWithOwner || 0).toLocaleString('es-MX')}{' '}
                <span className="owner-emojis" aria-hidden="true">
                  🤑💵
                </span>
              </span>
              <span className="text-[10px] font-medium uppercase tracking-wide text-lime-200/85">
                {filters.ownersOnly ? '✓ Propietarios' : 'Propietarios'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleFiltersChange({ phoneOnly: !filters.phoneOnly })}
              className={`kpi-tile rounded-xl px-3 py-2 text-left transition-colors ${
                filters.phoneOnly
                  ? 'border-[#39ff14]/85 bg-[#081c14]'
                  : 'border-emerald-500/25 hover:border-[#39ff14]/55'
              }`}
              title="Filtrar solo negocios con número telefónico listo para llamar"
            >
              <span className="block font-mono text-sm font-bold text-[#39ff14] sm:text-base">
                {(stats.totalWithPhone || 0).toLocaleString('es-MX')}
              </span>
              <span className="text-[10px] font-medium uppercase tracking-wide text-emerald-200/85">
                {filters.phoneOnly ? '✓ Con teléfono' : 'Con teléfono'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                const bothActive = Boolean(filters.ownersOnly && filters.phoneOnly);
                handleFiltersChange({
                  ownersOnly: !bothActive,
                  phoneOnly: !bothActive,
                });
              }}
              className={`kpi-tile rounded-xl px-3 py-2 text-left transition-colors ${
                filters.ownersOnly && filters.phoneOnly
                  ? 'border-[#e8ff47]/90 bg-[#142008]'
                  : 'border-amber-400/25 hover:border-[#e8ff47]/65'
              }`}
              title="Ver fichas completas con Propietario + Teléfono listos para marcar"
            >
              <span className="block font-mono text-sm font-bold text-[#e8ff47] sm:text-base">
                ★ Prop + Tel
              </span>
              <span className="text-[10px] font-medium uppercase tracking-wide text-amber-200/85">
                {filters.ownersOnly && filters.phoneOnly ? '✓ Activo' : 'Fichas oro'}
              </span>
            </button>
            <div className="kpi-tile rounded-xl border-teal-500/20 px-3 py-2">
              <span className="block font-mono text-sm font-bold text-teal-300 sm:text-base">
                {stats.totalWithGps.toLocaleString('es-MX')}
              </span>
              <span className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
                GPS exacto
              </span>
            </div>
            {totalConsolidatedUniverse > totalAll && (
              <div className="kpi-tile rounded-xl border-cyan-500/30 px-3 py-2">
                <span className="block font-mono text-sm font-bold text-[#00f5ff] sm:text-base">
                  {totalConsolidatedUniverse.toLocaleString('es-MX')}
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-wide text-cyan-200/90">
                  {totalConsolidatedUniverse >= 1_000_000 ? 'Meta 1M ✓' : 'Universo total'}
                </span>
              </div>
            )}
          </div>
        </section>

        {/* Minimalist Command Bar */}
        <UnifiedSearchBar
          filters={filters}
          onFiltersChange={handleFiltersChange}
          onResetFilters={handleResetFilters}
          priorityStates={priorityStates}
          facets={facets}
          totalAll={totalAll}
          totalPriority={totalPriority}
          totalWithGps={stats.totalWithGps || totalWithGps}
          totalWithOwner={stats.totalWithOwner || 0}
          totalCommercialAvailable={stats.totalCommercialAvailable || 0}
          commercialStreaming={Boolean(staticHydration?.commercialStreaming)}
          quickMatches={items}
          onSelectRecord={handleSelectRecordFromMapOrDropdown}
          onSelectGooglePlace={handleSelectGooglePlace}
          onRequestMyLocation={handleRequestMyLocation}
          isLocatingUser={isLocatingUser}
          mapsAvailable={Boolean(mapsApiKey)}
        />

        {/* Connected Split Workspace */}
        <div
          className={`mt-5 grid grid-cols-1 gap-6 ${
            isMapExpanded
              ? ''
              : 'lg:grid-cols-[minmax(0,1.04fr)_minmax(450px,0.96fr)] lg:items-start'
          }`}
        >
          {/* Sticky Interactive Mini-Map & Active Call Sidebar Column */}
          <div
            className={`space-y-3 ${
              isMapExpanded && !isMapCompressed
                ? 'order-1'
                : 'order-1 lg:order-2 lg:sticky lg:top-20'
            }`}
          >
            {isMapCompressed && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800/90 bg-[#0b111b] px-3.5 py-2.5 shadow-md">
                <div className="flex items-center gap-2 min-w-0">
                  <MapIcon className="h-4 w-4 shrink-0 text-teal-400" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-slate-100">
                      Minimapa comprimido
                    </div>
                    <div className="truncate text-[11px] text-slate-400">
                      {activeCallRecord
                        ? `${activeCallRecord.name}${activeCallRecord.city ? ` · ${activeCallRecord.city}, ${activeCallRecord.state}` : ''}`
                        : selectedRecord
                          ? `${selectedRecord.name}${selectedRecord.city ? ` · ${selectedRecord.city}` : ''}`
                          : 'Toca para volver a desplegar el mapa'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMapCompressed(false)}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-teal-500/40 bg-teal-500/15 px-3 text-xs font-semibold text-teal-200 transition-colors hover:bg-teal-500/25"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span>Expandir mapa</span>
                </button>
              </div>
            )}

            {!isMapCompressed && (
              <ErrorBoundary fallbackTitle="El minimapa se recuperó de una pausa del navegador.">
                {mapEngine === 'google' && mapsApiKey ? (
                  <div className="space-y-2">
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setMapEngine('ultra')}
                        className="inline-flex h-8 items-center rounded-lg border border-slate-800 bg-[#0b111b] px-3 text-xs font-medium text-teal-300 hover:border-teal-400/60"
                      >
                        Volver a Minimapa Cartográfico Pro
                      </button>
                    </div>
                    <ConnectedMiniMap
                      recordsById={recordsById}
                      resolvedById={resolvedById}
                      visibleRecords={items}
                      selectedRecord={selectedRecord}
                      hoveredRecordId={hoveredRecordId}
                      onSelectRecord={handleSelectRecordFromMapOrDropdown}
                      onHoverRecord={setHoveredRecordId}
                      onBatchLocateVisible={() => void handleBatchLocateVisible()}
                      isBatchLocating={isBatchLocating}
                      locatingRecordId={locatingRecordId}
                      placeFocus={placeFocus}
                      onClearPlaceFocus={() => setPlaceFocus(null)}
                      userLocation={userLocation}
                      onRequestMyLocation={handleRequestMyLocation}
                      activeCountryCode={filters.country || ''}
                      activeStateCode={filters.state}
                      activeScope={filters.scope}
                      isExpanded={isMapExpanded}
                      onToggleExpand={() => setIsMapExpanded((prev) => !prev)}
                      routeTarget={routeTarget}
                      onStartRoute={(rec) => void handleStartRoute(rec)}
                      onClearRoute={() => setRouteTarget(null)}
                      onStartPhoneCall={handleStartPhoneCall}
                      onCompressMap={() => {
                        setIsMapExpanded(false);
                        setIsMapCompressed(true);
                      }}
                      mapNotice={mapNotice}
                    />
                  </div>
                ) : (
                  <UltraMiniMap
                    recordsById={recordsById}
                    resolvedById={resolvedById}
                    visibleRecords={items}
                    mapPoints={mapPoints}
                    totalGpsMatching={totalGpsMatching}
                    selectedRecord={selectedRecord}
                    hoveredRecordId={hoveredRecordId}
                    onSelectRecord={handleSelectRecordFromMapOrDropdown}
                    onSelectMapPoint={handleSelectMapPoint}
                    onHoverRecord={setHoveredRecordId}
                    onBatchLocateVisible={() => void handleBatchLocateVisible()}
                    isBatchLocating={isBatchLocating}
                    locatingRecordId={locatingRecordId}
                    placeFocus={placeFocus}
                    onClearPlaceFocus={() => setPlaceFocus(null)}
                    userLocation={userLocation}
                    onRequestMyLocation={handleRequestMyLocation}
                    activeCountryCode={filters.country || ''}
                    activeStateCode={filters.state}
                    activeScope={filters.scope}
                    activeQuery={filters.query}
                    activeBounds={filters.bounds || null}
                    onApplyBounds={handleApplyBounds}
                    activeNear={filters.near || null}
                    onApplyNear={handleApplyNear}
                    isExpanded={isMapExpanded}
                    onToggleExpand={() => setIsMapExpanded((prev) => !prev)}
                    routeTarget={routeTarget}
                    onStartRoute={(rec) => void handleStartRoute(rec)}
                    onClearRoute={() => setRouteTarget(null)}
                    onStartPhoneCall={handleStartPhoneCall}
                    onCompressMap={() => {
                      setIsMapExpanded(false);
                      setIsMapCompressed(true);
                    }}
                    mapNotice={mapNotice}
                    googleMapsAvailable={Boolean(mapsApiKey)}
                    onSwitchToGoogleMaps={() => setMapEngine('google')}
                  />
                )}
              </ErrorBoundary>
            )}

            {activeCallRecord && (
              <ErrorBoundary fallbackTitle="La barra de llamada se recuperó de un error temporal.">
                <CallSidebarDock
                  record={activeCallRecord}
                  resolvedLocation={resolvedById[activeCallRecord.id] || null}
                  callStartedAt={callStartedAt}
                  isMapCompressed={isMapCompressed}
                  onToggleMapCompressed={() => setIsMapCompressed((prev) => !prev)}
                  onEndCall={handleEndPhoneCall}
                  onRedial={() => setCallStartedAt(Date.now())}
                  onStartRoute={(rec) => void handleStartRoute(rec)}
                  savedLog={callLogs[activeCallRecord.id]}
                  onSaveLog={handleSaveCallLog}
                />
              </ErrorBoundary>
            )}
          </div>

          {/* Directory Results Column */}
          <div className={isMapExpanded ? 'order-2' : 'order-2 lg:order-1'}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <div role="status" aria-live="polite" className="tabular-nums">
                {isLoadingDirectory ? (
                  <span>Consultando Base Maestra…</span>
                ) : total > 0 ? (
                  <span>
                    <strong className="font-mono font-semibold text-white">
                      {total.toLocaleString('es-MX')}
                    </strong>{' '}
                    coincidencias
                    {totalWithGps > 0 ? (
                      <span className="text-emerald-300/90">
                        {' '}
                        ({totalWithGps.toLocaleString('es-MX')} GPS)
                      </span>
                    ) : null}{' '}
                    · {showingFrom.toLocaleString('es-MX')}–
                    {showingTo.toLocaleString('es-MX')}
                  </span>
                ) : (
                  <span>0 registros encontrados con los filtros actuales</span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {exportNotice && (
                  <span className="text-teal-300">{exportNotice}</span>
                )}

                {totalPages > 1 && (
                  <PaginationBar
                    page={page}
                    totalPages={totalPages}
                    onPageChange={handlePageChange}
                    compact
                  />
                )}

                <div
                  role="group"
                  aria-label="Densidad de resultados"
                  className="inline-flex items-center rounded-lg border border-slate-800 bg-[#070b11] p-0.5"
                >
                  <button
                    type="button"
                    onClick={() => setDensity('cards')}
                    aria-pressed={density === 'cards'}
                    className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors ${
                      density === 'cards'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    <span>Tarjetas</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDensity('rows')}
                    aria-pressed={density === 'rows'}
                    className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors ${
                      density === 'rows'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <List className="h-3.5 w-3.5" />
                    <span>Filas</span>
                  </button>
                </div>
              </div>
            </div>

            {directoryError ? (
              <div className="rounded-2xl border border-rose-500/30 bg-rose-950/20 p-6 text-center">
                <p className="text-sm font-medium text-rose-200">
                  {directoryError}
                </p>
                <button
                  type="button"
                  onClick={() => void fetchDirectoryPage(filters, page)}
                  className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-800 px-3.5 text-xs font-medium text-white hover:bg-slate-700"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reintentar conexión</span>
                </button>
              </div>
            ) : isLoadingDirectory && items.length === 0 ? (
              <div className="space-y-3" aria-label="Cargando registros">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-32 animate-pulse rounded-2xl border border-slate-800/80 bg-[#0b111b]"
                  />
                ))}
              </div>
            ) : items.length === 0 ? (
              <div className="surface-card rounded-2xl p-8 text-center">
                <h3 className="text-base font-semibold text-white">
                  Sin coincidencias en este filtro
                </h3>
                <p className="mt-1.5 text-sm text-slate-400">
                  Amplía la búsqueda al universo completo o limpia los filtros activos.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {!filters.includeCommercial && (stats.totalCommercialAvailable || 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => handleFiltersChange({ includeCommercial: true })}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-cyan-500/20 px-4 text-xs font-medium text-cyan-200 hover:bg-cyan-500/30"
                    >
                      <span>
                        Buscar también en Base Comercial (+
                        {Math.floor((stats.totalCommercialAvailable || 0) / 1000).toLocaleString('es-MX')}
                        k)
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-teal-500/20 px-4 text-xs font-medium text-teal-200 hover:bg-teal-500/30"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Restablecer filtros</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div
                  className={`grid grid-cols-1 ${
                    density === 'rows'
                      ? 'gap-2'
                      : isMapExpanded
                        ? 'gap-3 md:grid-cols-2 xl:grid-cols-3'
                        : 'gap-3'
                  }`}
                >
                  {items.map((record) => (
                    <BusinessCard
                      key={record.id}
                      record={record}
                      resolvedLocation={resolvedById[record.id]}
                      isSelected={selectedRecord?.id === record.id}
                      isActiveCall={activeCallRecord?.id === record.id}
                      callOutcomeLabel={getOutcomeLabel(callLogs[record.id]?.outcome)}
                      isLocating={locatingRecordId === record.id}
                      density={density}
                      userLocation={userLocation}
                      onLocate={handleLocateFromCard}
                      onRoute={handleRouteFromCard}
                      onStartPhoneCall={handleStartPhoneCall}
                      onHover={setHoveredRecordId}
                    />
                  ))}
                </div>

                <PaginationBar
                  page={page}
                  totalPages={totalPages}
                  onPageChange={handlePageChange}
                />
              </>
            )}
          </div>
        </div>

        <SourcesSection
          metadata={metadata}
          sourceUrl={sourceUrl}
          syncedAt={syncedAt}
          stats={stats}
          facets={facets}
          onSelectCountry={(code) => {
            handleFiltersChange({ scope: 'all', country: code, state: '' });
            document
              .getElementById('buscador')
              ?.scrollIntoView({ behavior: 'smooth' });
          }}
          onSelectState={(country, state) => {
            handleFiltersChange({ scope: 'all', country, state });
            document
              .getElementById('buscador')
              ?.scrollIntoView({ behavior: 'smooth' });
          }}
          onSelectProvider={(name) => {
            handleFiltersChange({ scope: 'all', provider: name });
            document
              .getElementById('buscador')
              ?.scrollIntoView({ behavior: 'smooth' });
          }}
          onSelectOrigin={(origin: RecordOrigin) => {
            handleFiltersChange({
              scope: 'all',
              origin,
              ...(origin === 'commercial' ? { includeCommercial: true } : {}),
            });
            document
              .getElementById('buscador')
              ?.scrollIntoView({ behavior: 'smooth' });
          }}
          onResync={() => void handleResync()}
          isSyncing={isSyncing}
        />
      </div>
    ),
    [
      totalAll,
      totalPriority,
      totalWithGps,
      totalConsolidatedUniverse,
      stats,
      staticHydration,
      filters,
      handleFiltersChange,
      handleApplyBounds,
      handleApplyNear,
      handleResetFilters,
      priorityStates,
      facets,
      items,
      handleSelectRecordFromMapOrDropdown,
      handleSelectGooglePlace,
      handleRequestMyLocation,
      isLocatingUser,
      mapsApiKey,
      isMapExpanded,
      isMapCompressed,
      activeCallRecord,
      callStartedAt,
      callLogs,
      handleStartPhoneCall,
      handleEndPhoneCall,
      handleSaveCallLog,
      handlePageChange,
      handleLocateFromCard,
      handleRouteFromCard,
      mapEngine,
      recordsById,
      resolvedById,
      mapPoints,
      totalGpsMatching,
      selectedRecord,
      hoveredRecordId,
      handleBatchLocateVisible,
      isBatchLocating,
      locatingRecordId,
      placeFocus,
      userLocation,
      routeTarget,
      handleStartRoute,
      handleSelectMapPoint,
      mapNotice,
      isLoadingDirectory,
      total,
      showingFrom,
      showingTo,
      exportNotice,
      density,
      directoryError,
      fetchDirectoryPage,
      page,
      totalPages,
      metadata,
      sourceUrl,
      syncedAt,
      handleResync,
      isSyncing,
    ]
  );

  return (
    <div className="relative min-h-screen overflow-x-clip bg-[#020307] text-slate-100">
      <LuminousParticles paused={Boolean(activeCallRecord)} />

      {quotaExceeded && (
        <div className="sticky top-0 z-50 border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs text-amber-900 shadow-sm">
          Cuota externa de Google Maps alcanzada. El Minimapa Cartográfico Pro opera al 100%.
        </div>
      )}

      {/* Minimalist Obsidian Neon Top Header */}
      <header className="sticky top-0 z-40 border-b border-[#39ff14]/22 bg-[#02040a]/96 shadow-[0_8px_28px_rgba(0,0,0,0.8)] lg:bg-[#02040a]/86 lg:backdrop-blur-md">
        <div className="mx-auto flex h-15 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <a
            href="#buscador"
            className="flex items-center gap-2.5 text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            <span
              aria-hidden="true"
              className="neon-green-glow flex h-8 w-8 items-center justify-center rounded-lg border border-[#39ff14]/70 bg-[#081b0c] font-mono text-xs font-extrabold text-[#e8ff47]"
            >
              ST
            </span>
            <span className="text-white drop-shadow-[0_0_10px_rgba(0,245,255,0.4)]">
              ST Remesas
            </span>
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-[#39ff14]/35 bg-[#040c08]/90 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#d8ff38] tabular-nums shadow-[0_0_16px_-6px_rgba(57,255,20,0.65)]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  (staticHydration && !staticHydration.complete) ||
                  staticHydration?.commercialStreaming
                    ? 'animate-pulse bg-amber-400 shadow-[0_0_8px_#fbbf24]'
                    : 'bg-[#39ff14] shadow-[0_0_10px_#39ff14]'
                }`}
              />
              {staticHydration && !staticHydration.complete
                ? `${totalAll.toLocaleString('es-MX')} · ${staticHydration.shardsLoaded}/${staticHydration.shardsTotal}`
                : totalAll > 0
                  ? `${totalAll.toLocaleString('es-MX')} activos`
                  : 'Base Maestra v11'}
            </span>
          </a>

          <nav
            aria-label="Navegación principal"
            className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-300"
          >
            <a href="#buscador" className="transition-colors hover:text-[#00f5ff]">
              Buscador
            </a>
            <a href="#minimapa" className="transition-colors hover:text-[#00f5ff]">
              Minimapa Pro
            </a>
            <button
              type="button"
              onClick={() => handleFiltersChange({ ownersOnly: !filters.ownersOnly })}
              className="inline-flex items-center gap-1 transition-colors hover:text-[#e8ff47]"
            >
              <span className="owner-luminescent">Propietarios</span>
              <span className="owner-emojis" aria-hidden="true">
                💵
              </span>
            </button>
            <a href="#cobertura" className="transition-colors hover:text-[#00f5ff]">
              Cobertura
            </a>
            <a href="#fuentes" className="transition-colors hover:text-[#00f5ff]">
              Fuentes
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              disabled={isExporting || total === 0}
              className="neon-green-glow inline-flex h-9.5 items-center gap-2 rounded-xl bg-gradient-to-r from-[#39ff14] to-[#00f5c4] px-3.5 text-xs font-extrabold text-slate-950 transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{isExporting ? 'Exportando…' : 'Exportar CSV'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10">
        {mapsApiKey ? (
          <APIProvider
            apiKey={mapsApiKey}
            language="es"
            region="US"
            libraries={['places', 'marker', 'routes']}
          >
            {workspaceContent}
          </APIProvider>
        ) : (
          workspaceContent
        )}
      </main>

      {/* Mobile Floating Active Call Return Pill */}
      {activeCallRecord && (
        <div className="fixed bottom-4 right-4 z-50 lg:hidden">
          <button
            type="button"
            onClick={() =>
              document
                .getElementById('barra-llamada-activa')
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
            className="neon-green-glow inline-flex max-w-[85vw] items-center gap-2 rounded-full border border-[#39ff14]/80 bg-[#041209] px-4 py-2.5 text-xs font-bold text-[#e8ff47]"
          >
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#39ff14] shadow-[0_0_8px_#39ff14]" />
            <PhoneCall className="h-3.5 w-3.5 shrink-0 text-[#39ff14]" />
            <span className="truncate">Ficha: {activeCallRecord.name}</span>
          </button>
        </div>
      )}

      <footer className="relative z-10 border-t border-[#39ff14]/18 bg-[#02040a]/96 py-6 text-xs text-slate-400">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center gap-3">
            <p>
              <strong className="font-semibold text-white">
                ST Remesas · Base Maestra Ultra v11 (+1.13M)
              </strong>{' '}
              · {totalConsolidatedUniverse.toLocaleString('es-MX')} registros únicos
              consolidados ({(stats.totalWithOwner || 0).toLocaleString('es-MX')}{' '}
              propietarios documentados).
            </p>
            <span className="slogan-lumen-lime">ya pegatis wey 💵🤑✨</span>
            <span className="slogan-lumen-cyan">
              pónganse a pikarle cara de vergas 🔥💸⚡
            </span>
          </div>
          <a
            href="#buscador"
            className="text-slate-300 transition-colors hover:text-[#39ff14]"
          >
            Volver arriba ↑
          </a>
        </div>
      </footer>
    </div>
  );
}
