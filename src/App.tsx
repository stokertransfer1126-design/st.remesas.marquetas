import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  RotateCcw,
} from 'lucide-react';
import { BusinessCard } from './components/BusinessCard';
import { ConnectedMiniMap } from './components/ConnectedMiniMap';
import { SourcesSection } from './components/SourcesSection';
import {
  UnifiedSearchBar,
  type SelectedPlaceFocus,
} from './components/UnifiedSearchBar';
import type {
  DirectoryFacets,
  DirectoryMetadata,
  DirectoryRecord,
  PriorityStateConfig,
  ResolvedLocation,
  SearchApiResponse,
  SearchFilters,
} from './types/directory';
import {
  buildCsvExport,
  DEFAULT_PRIORITY_STATES,
  extractCityFromAddress,
  extractUsStateCodeFromAddress,
} from './utils/directoryLogic';

const INITIAL_FILTERS: SearchFilters = {
  query: '',
  scope: 'priority',
  state: '',
  provider: '',
  category: '',
  status: 'all',
  sort: 'priority',
};

const EMPTY_FACETS: DirectoryFacets = {
  states: [],
  providers: [],
  categories: [],
};

const PAGE_SIZE = 12;

function getInitialEnvMapsKey(): string {
  const envKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';
  if (!envKey || envKey === 'MY_GOOGLE_MAPS_API_KEY') return '';
  return envKey.trim();
}

function getInitialFiltersFromUrl(): SearchFilters {
  if (typeof window === 'undefined') return INITIAL_FILTERS;
  const params = new URLSearchParams(window.location.search);
  const query = (params.get('q') || '').trim();
  const state = (params.get('state') || '').trim().toUpperCase();
  const provider = (params.get('provider') || '').trim();
  const category = (params.get('category') || '').trim();
  const rawScope = params.get('scope');
  const rawStatus = params.get('status');
  const rawSort = params.get('sort');

  const isPriorityState =
    !state || DEFAULT_PRIORITY_STATES.some((s) => s.code === state);

  return {
    query,
    scope:
      rawScope === 'all' || (!isPriorityState && state) ? 'all' : 'priority',
    state,
    provider,
    category,
    status:
      rawStatus === 'source_listed' || rawStatus === 'pending'
        ? rawStatus
        : 'all',
    sort: rawSort === 'name' || rawSort === 'city' ? rawSort : 'priority',
  };
}

export default function App() {
  const [mapsApiKey, setMapsApiKey] = useState<string>(getInitialEnvMapsKey);
  const [configLoaded, setConfigLoaded] = useState<boolean>(
    Boolean(getInitialEnvMapsKey())
  );
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  const [filters, setFilters] = useState<SearchFilters>(getInitialFiltersFromUrl);
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<DirectoryRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPriority, setTotalPriority] = useState(0);
  const [totalAll, setTotalAll] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [facets, setFacets] = useState<DirectoryFacets>(EMPTY_FACETS);
  const [priorityStates, setPriorityStates] = useState<PriorityStateConfig[]>(
    DEFAULT_PRIORITY_STATES
  );
  const [metadata, setMetadata] = useState<DirectoryMetadata>({});
  const [syncedAt, setSyncedAt] = useState('');
  const [sourceUrl, setSourceUrl] = useState('https://st-remesas.vercel.app');

  const [isLoadingDirectory, setIsLoadingDirectory] = useState(true);
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  // Connected mini-map state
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
  const [routeTarget, setRouteTarget] = useState<DirectoryRecord | null>(null);
  const [mapNotice, setMapNotice] = useState<string | null>(null);

  const autoLocatedInitialRef = useRef(false);
  const resolvedRef = useRef(resolvedById);
  resolvedRef.current = resolvedById;

  // Listen to global Demo Key quota events (Section 8 Case A)
  useEffect(() => {
    const onQuotaExceeded = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  // Keep browser URL query parameters, document title, and canonical URL synced for easy sharing & SEO
  useEffect(() => {
    const params = new URLSearchParams();
    if (filters.query.trim()) params.set('q', filters.query.trim());
    if (filters.state) params.set('state', filters.state);
    if (filters.provider) params.set('provider', filters.provider);
    if (filters.category) params.set('category', filters.category);
    if (filters.scope !== 'priority') params.set('scope', filters.scope);
    if (filters.status !== 'all') params.set('status', filters.status);
    if (filters.sort !== 'priority') params.set('sort', filters.sort);

    const searchStr = params.toString();
    const nextRelativeUrl = searchStr
      ? `${window.location.pathname}?${searchStr}`
      : window.location.pathname;
    window.history.replaceState(null, '', nextRelativeUrl);

    const titleParts: string[] = [];
    if (filters.query.trim()) titleParts.push(filters.query.trim());
    if (filters.state) titleParts.push(filters.state);
    if (filters.provider) titleParts.push(filters.provider);
    document.title =
      titleParts.length > 0
        ? `${titleParts.join(' · ')} — ST Remesas · Buscador y Minimapa`
        : 'ST Remesas · Buscador y Minimapa';

    const canonicalEl = document.querySelector<HTMLLinkElement>(
      'link[rel="canonical"]'
    );
    if (canonicalEl) {
      canonicalEl.href = window.location.origin + nextRelativeUrl;
    }
  }, [filters]);

  // Fetch server-side Maps config if VITE_GOOGLE_MAPS_API_KEY wasn't bundled directly
  useEffect(() => {
    if (mapsApiKey) {
      setConfigLoaded(true);
      return;
    }
    let cancelled = false;
    fetch('/api/maps/config')
      .then((r) => (r.ok ? r.json() : { apiKey: '' }))
      .then((data: { apiKey?: string }) => {
        if (cancelled) return;
        if (data.apiKey) setMapsApiKey(data.apiKey);
        setConfigLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setConfigLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [mapsApiKey]);

  // Fetch live filtered records from Express proxy connected to st-remesas.vercel.app
  const fetchDirectoryPage = useCallback(
    async (activeFilters: SearchFilters, activePage: number) => {
      setIsLoadingDirectory(true);
      setDirectoryError(null);

      try {
        const params = new URLSearchParams({
          q: activeFilters.query.trim(),
          scope: activeFilters.scope,
          state: activeFilters.state,
          provider: activeFilters.provider,
          category: activeFilters.category,
          status: activeFilters.status,
          sort: activeFilters.sort,
          page: String(activePage),
          limit: String(PAGE_SIZE),
        });

        const res = await fetch(`/api/st-remesas/search?${params.toString()}`);
        if (!res.ok) {
          throw new Error(`Error del directorio (${res.status})`);
        }
        const data = (await res.json()) as SearchApiResponse;

        setItems(data.items || []);
        setTotal(data.total || 0);
        setTotalPriority(data.totalPriority || 0);
        setTotalAll(data.totalAll || 0);
        setTotalPages(data.totalPages || 1);
        setFacets(data.facets || EMPTY_FACETS);
        if (Array.isArray(data.priorityStates) && data.priorityStates.length > 0) {
          setPriorityStates(data.priorityStates);
        }
        setMetadata(data.metadata || {});
        setSyncedAt(data.syncedAt || '');
        setSourceUrl(data.sourceUrl || 'https://st-remesas.vercel.app');

        setRecordsById((prev) => {
          const next = { ...prev };
          for (const rec of data.items || []) {
            next[rec.id] = rec;
          }
          return next;
        });
      } catch (err) {
        setDirectoryError(
          err instanceof Error
            ? err.message
            : 'No fue posible conectar con ST Remesas.'
        );
      } finally {
        setIsLoadingDirectory(false);
      }
    },
    []
  );

  // Debounced live search query effect
  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchDirectoryPage(filters, page);
    }, 140);
    return () => clearTimeout(timer);
  }, [filters, page, fetchDirectoryPage]);

  // Resolve exact coordinates for a ST Remesas business via server-side Google Geocoding proxy
  const locateRecord = useCallback(
    async (record: DirectoryRecord, selectOnComplete = true): Promise<ResolvedLocation | null> => {
      setRecordsById((prev) => ({ ...prev, [record.id]: record }));

      const existing = resolvedRef.current[record.id];
      if (existing) {
        if (selectOnComplete) {
          setSelectedRecord(record);
          setMapNotice(null);
        }
        return existing;
      }

      if (selectOnComplete) {
        setSelectedRecord(record);
        setLocatingRecordId(record.id);
        setMapNotice(null);
      }

      try {
        const res = await fetch('/api/maps/geocode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ record }),
        });

        const payload = (await res.json().catch(() => ({}))) as {
          location?: ResolvedLocation;
          error?: string;
          quotaExceeded?: boolean;
        };

        if (res.status === 429 || payload.quotaExceeded) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          if (selectOnComplete) {
            setMapNotice(
              'Se alcanzó el límite de consultas de Google Maps Platform por hoy.'
            );
          }
          return null;
        }

        if (!res.ok || !payload.location) {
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
          setMapNotice('Error de red al resolver la dirección en Google Maps.');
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

  // Automatically resolve the very first featured business once when Maps + directory are ready (1 API call)
  useEffect(() => {
    if (
      autoLocatedInitialRef.current ||
      !mapsApiKey ||
      items.length === 0 ||
      isLoadingDirectory
    ) {
      return;
    }
    autoLocatedInitialRef.current = true;
    void locateRecord(items[0], true);
  }, [mapsApiKey, items, isLoadingDirectory, locateRecord]);

  const handleBatchLocateVisible = useCallback(async () => {
    const candidates = items
      .filter((item) => !resolvedRef.current[item.id])
      .slice(0, 5);
    if (candidates.length === 0) return;

    setIsBatchLocating(true);
    setMapNotice(null);

    let firstResolved: DirectoryRecord | null = null;
    for (const candidate of candidates) {
      const result = await locateRecord(candidate, false);
      if (result && !firstResolved) {
        firstResolved = candidate;
      }
    }

    if (firstResolved && !selectedRecord) {
      setSelectedRecord(firstResolved);
    }
    setIsBatchLocating(false);
  }, [items, locateRecord, selectedRecord]);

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
          'No se pudo obtener tu ubicación actual. Puedes buscar una ciudad o código postal en el buscador.'
        );
        setIsLocatingUser(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }, []);

  const handleStartRoute = useCallback(
    async (record: DirectoryRecord) => {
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
              setMapNotice(
                'Activa «Mi ubicación» o selecciona una zona en Google Maps para trazar la ruta hasta este negocio.'
              );
            },
            { timeout: 6000 }
          );
        } else {
          setMapNotice(
            'Selecciona primero un punto de partida en el buscador para trazar la ruta.'
          );
        }
        return;
      }

      setRouteTarget(record);
    },
    [locateRecord, userLocation, placeFocus]
  );

  const handleFiltersChange = useCallback((next: Partial<SearchFilters>) => {
    setFilters((prev) => ({ ...prev, ...next }));
    setPage(1);
    setExportNotice(null);
  }, []);

  const handleResetFilters = useCallback(() => {
    setFilters(INITIAL_FILTERS);
    setPage(1);
    setPlaceFocus(null);
    setRouteTarget(null);
    setExportNotice(null);
  }, []);

  const handleSelectGooglePlace = useCallback(
    (focus: SelectedPlaceFocus) => {
      setPlaceFocus(focus);
      setSelectedRecord(null);
      setRouteTarget(null);

      // Intelligently sync ST Remesas directory filters with the chosen Google Maps location
      const stateCode = extractUsStateCodeFromAddress(focus.formattedAddress);
      const city = extractCityFromAddress(focus.formattedAddress);
      const isPriority = stateCode
        ? priorityStates.some((st) => st.code === stateCode)
        : false;

      setFilters((prev) => ({
        ...prev,
        query: city || focus.label,
        state: stateCode || prev.state,
        scope: stateCode && !isPriority ? 'all' : stateCode ? 'priority' : 'all',
      }));
      setPage(1);
    },
    [priorityStates]
  );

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

  const handleExportCsv = useCallback(async () => {
    setIsExporting(true);
    setExportNotice(null);
    try {
      const params = new URLSearchParams({
        q: filters.query.trim(),
        scope: filters.scope,
        state: filters.state,
        provider: filters.provider,
        category: filters.category,
        status: filters.status,
        sort: filters.sort,
      });
      const res = await fetch(`/api/st-remesas/export?${params.toString()}`);
      if (!res.ok) throw new Error('Error al exportar');
      const data = (await res.json()) as { records: DirectoryRecord[]; total: number };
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
      link.download = 'st-remesas-filtrados.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportNotice(
        `Se exportaron ${data.records.length.toLocaleString('es-ES')} registros.`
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
      const res = await fetch('/api/st-remesas/sync', { method: 'POST' });
      if (res.ok) {
        await fetchDirectoryPage(filters, page);
      }
    } finally {
      setIsSyncing(false);
    }
  }, [fetchDirectoryPage, filters, page]);

  const showingFrom = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const showingTo = Math.min(total, page * PAGE_SIZE);

  const workspaceContent = useMemo(
    () => (
      <div className="mx-auto max-w-[1400px] px-4 pb-16 pt-6 sm:px-6 lg:px-8">
        {/* Compact Editorial Intro Strip */}
        <section className="mb-5 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <p className="text-xs font-medium text-amber-300/90">
              Conectado en vivo con st-remesas.vercel.app · Estados Unidos y Canadá
            </p>
            <h1 className="mt-1.5 text-2xl font-bold tracking-[-0.015em] text-white sm:text-3xl [text-wrap:balance]">
              Buscador de negocios y{' '}
              <span className="text-cyan-400">minimapa en tiempo real</span>
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 tabular-nums">
            <span>
              <strong className="font-mono font-semibold text-slate-100">
                {totalPriority.toLocaleString('es-MX')}
              </strong>{' '}
              en 4 estados prioritarios
            </span>
            <span aria-hidden="true" className="text-slate-700">
              ·
            </span>
            <span>
              <strong className="font-mono font-semibold text-slate-100">
                {totalAll.toLocaleString('es-MX')}
              </strong>{' '}
              fichas en la base
            </span>
          </div>
        </section>

        {/* Customized Unified Search Bar + Filters */}
        <UnifiedSearchBar
          filters={filters}
          onFiltersChange={handleFiltersChange}
          onResetFilters={handleResetFilters}
          priorityStates={priorityStates}
          facets={facets}
          quickMatches={items}
          onSelectRecord={handleSelectRecordFromMapOrDropdown}
          onSelectGooglePlace={handleSelectGooglePlace}
          onRequestMyLocation={handleRequestMyLocation}
          isLocatingUser={isLocatingUser}
          mapsAvailable={Boolean(mapsApiKey)}
        />

        {/* Connected Split Workspace (or Expanded Map on Top) */}
        <div
          className={`mt-6 grid grid-cols-1 gap-6 ${
            isMapExpanded
              ? ''
              : 'lg:grid-cols-[minmax(0,1.08fr)_minmax(420px,0.92fr)] lg:items-start'
          }`}
        >
          {/* Connected Mini-Map: Sticky right on desktop split, top full-width when expanded */}
          <div
            className={
              isMapExpanded
                ? 'order-1'
                : 'order-1 lg:order-2 lg:sticky lg:top-20'
            }
          >
            {mapsApiKey ? (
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
                activeStateCode={filters.state}
                activeScope={filters.scope}
                isExpanded={isMapExpanded}
                onToggleExpand={() => setIsMapExpanded((prev) => !prev)}
                routeTarget={routeTarget}
                onStartRoute={(rec) => void handleStartRoute(rec)}
                onClearRoute={() => setRouteTarget(null)}
                mapNotice={mapNotice}
              />
            ) : (
              <section
                id="minimapa"
                className="flex h-[420px] flex-col items-center justify-center rounded-2xl border border-slate-800/90 bg-[#0e141c] p-6 text-center"
              >
                <p className="text-sm font-medium text-slate-200">
                  {configLoaded
                    ? 'Google Maps Platform no está configurado todavía'
                    : 'Inicializando Google Maps Platform…'}
                </p>
                <p className="mt-1 max-w-sm text-xs text-slate-400">
                  Habilita tu clave de Google Maps Platform para visualizar el
                  minimapa interactivo y las rutas en tiempo real.
                </p>
              </section>
            )}
          </div>

          {/* Left Column: Live ST Remesas Directory Results */}
          <div className={isMapExpanded ? 'order-2' : 'order-2 lg:order-1'}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <div role="status" aria-live="polite" className="tabular-nums">
                {isLoadingDirectory ? (
                  <span>Consultando ST Remesas…</span>
                ) : total > 0 ? (
                  <span>
                    <strong className="font-mono font-semibold text-slate-100">
                      {total.toLocaleString('es-MX')}
                    </strong>{' '}
                    negocios encontrados · Mostrando {showingFrom}–{showingTo}
                  </span>
                ) : (
                  <span>0 negocios encontrados con estos filtros</span>
                )}
              </div>

              {exportNotice && (
                <span className="text-cyan-300">{exportNotice}</span>
              )}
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
              <div className="space-y-3" aria-label="Cargando negocios">
                {Array.from({ length: 5 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-36 animate-pulse rounded-2xl border border-slate-800/80 bg-[#0e141c]"
                  />
                ))}
              </div>
            ) : items.length === 0 ? (
              <div className="rounded-2xl border border-slate-800/90 bg-[#0e141c] p-8 text-center">
                <h3 className="text-base font-semibold text-white">
                  Sin coincidencias en este filtro
                </h3>
                <p className="mt-1.5 text-sm text-slate-400">
                  Prueba ampliar el alcance a todo el directorio o limpia los
                  filtros para ver todas las fichas de ST Remesas.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {filters.scope === 'priority' && (
                    <button
                      type="button"
                      onClick={() =>
                        handleFiltersChange({ scope: 'all', state: '' })
                      }
                      className="inline-flex h-9 items-center rounded-lg bg-cyan-500/20 px-4 text-xs font-medium text-cyan-200 hover:bg-cyan-500/30"
                    >
                      Buscar en todo EE. UU.
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-700 px-4 text-xs font-medium text-slate-200 hover:border-slate-600"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Limpiar filtros</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div
                  className={`grid grid-cols-1 gap-3 ${
                    isMapExpanded ? 'md:grid-cols-2 xl:grid-cols-3' : ''
                  }`}
                >
                  {items.map((record) => (
                    <BusinessCard
                      key={record.id}
                      record={record}
                      resolvedLocation={resolvedById[record.id]}
                      isSelected={selectedRecord?.id === record.id}
                      isLocating={locatingRecordId === record.id}
                      userLocation={userLocation}
                      onLocate={(rec) => void locateRecord(rec, true)}
                      onRoute={(rec) => void handleStartRoute(rec)}
                      onHover={setHoveredRecordId}
                    />
                  ))}
                </div>

                {/* Pagination Bar */}
                {totalPages > 1 && (
                  <nav
                    aria-label="Paginación de resultados"
                    className="mt-5 flex items-center justify-between rounded-xl border border-slate-800/90 bg-[#0e141c] px-4 py-2.5"
                  >
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-700/80 bg-[#090d12] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronLeft className="h-4 w-4" />
                      <span>Anterior</span>
                    </button>

                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      Página {page} de {totalPages.toLocaleString('es-ES')}
                    </span>

                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-700/80 bg-[#090d12] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <span>Siguiente</span>
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </nav>
                )}
              </>
            )}
          </div>
        </div>

        {/* Documentary Sources & Methodology */}
        <SourcesSection
          metadata={metadata}
          sourceUrl={sourceUrl}
          syncedAt={syncedAt}
          totalAll={totalAll}
          onResync={() => void handleResync()}
          isSyncing={isSyncing}
        />
      </div>
    ),
    [
      totalPriority,
      totalAll,
      filters,
      handleFiltersChange,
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
      recordsById,
      resolvedById,
      selectedRecord,
      hoveredRecordId,
      handleBatchLocateVisible,
      isBatchLocating,
      locatingRecordId,
      placeFocus,
      userLocation,
      routeTarget,
      handleStartRoute,
      mapNotice,
      configLoaded,
      isLoadingDirectory,
      total,
      showingFrom,
      showingTo,
      exportNotice,
      directoryError,
      fetchDirectoryPage,
      page,
      totalPages,
      metadata,
      sourceUrl,
      syncedAt,
      handleResync,
      isSyncing,
      locateRecord,
    ]
  );

  return (
    <div className="min-h-screen overflow-x-clip bg-[#090d12] text-slate-100">
      {/* Mandatory Demo Key Quota Banner (Section 8 Case A) */}
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#090d12]/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1400px] items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#buscador"
            className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            <span
              aria-hidden="true"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-cyan-400/50 bg-gradient-to-br from-cyan-500/30 to-slate-900 font-mono text-xs font-semibold text-cyan-200"
            >
              ST
            </span>
            <span>ST Remesas</span>
          </a>

          {/* Zone 2: 4 Concise Single-Line Navigation Links */}
          <nav
            aria-label="Navegación principal"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400"
          >
            <a
              href="#buscador"
              className="transition-colors hover:text-white whitespace-nowrap shrink-0"
            >
              Buscador
            </a>
            <a
              href="#minimapa"
              className="transition-colors hover:text-white whitespace-nowrap shrink-0"
            >
              Minimapa
            </a>
            <a
              href="#fuentes"
              className="transition-colors hover:text-white whitespace-nowrap shrink-0"
            >
              Fuentes
            </a>
            <a
              href="https://st-remesas.vercel.app"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 transition-colors hover:text-cyan-300 whitespace-nowrap shrink-0"
            >
              <span>Sitio original</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              disabled={isExporting || total === 0}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-cyan-400 px-4 text-xs font-semibold text-slate-950 transition-colors hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{isExporting ? 'Exportando…' : 'Exportar CSV'}</span>
            </button>
          </div>
        </div>
      </header>

      <main>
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

      <footer className="border-t border-slate-800/80 py-6 text-xs text-slate-500">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <p>
            <strong className="font-semibold text-slate-300">ST Remesas</strong>{' '}
            · Directorio informativo conectado en tiempo real con Google Maps
            Platform.
          </p>
          <a
            href="#buscador"
            className="text-slate-400 transition-colors hover:text-white"
          >
            Volver al buscador ↑
          </a>
        </div>
      </footer>
    </div>
  );
}
