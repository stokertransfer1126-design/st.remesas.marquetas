import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Check,
  Clock,
  Crosshair,
  Globe2,
  MapPin,
  Radar,
  RotateCcw,
  Search,
  Share2,
  SlidersHorizontal,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  useAutocompleteSuggestions,
  type PlaceSuggestionItem,
} from '../hooks/useAutocompleteSuggestions';
import { searchCities } from '../services/directoryClient';
import type {
  DirectoryFacets,
  DirectoryRecord,
  PriorityStateConfig,
  RecordOrigin,
  SearchFilters,
  TopCityEntry,
} from '../types/directory';
import {
  getOriginDisplayLabel,
  getStateDisplayName,
  normalizeText,
  parseRecentSearchesJson,
  RECENT_SEARCHES_STORAGE_KEY,
  removeRecentSearchById,
  upsertRecentSearch,
  type RecentSearchEntry,
} from '../utils/directoryLogic';

export interface SelectedPlaceFocus {
  label: string;
  formattedAddress: string;
  lat: number;
  lng: number;
  viewport?: google.maps.LatLngBounds | null;
}

const QUICK_CITY_PICKS: Array<{
  label: string;
  query: string;
  state: string;
  country: string;
}> = [
  { label: 'Charlotte, NC', query: 'Charlotte', state: 'NC', country: 'US' },
  { label: 'Miami, FL', query: 'Miami', state: 'FL', country: 'US' },
  { label: 'Los Angeles, CA', query: 'Los Angeles', state: 'CA', country: 'US' },
  { label: 'Houston, TX', query: 'Houston', state: 'TX', country: 'US' },
  { label: 'Atlanta, GA', query: 'Atlanta', state: 'GA', country: 'US' },
  { label: 'Toronto, ON', query: 'Toronto', state: 'ON', country: 'CA' },
  { label: 'Monterrey, NLE', query: 'Monterrey', state: 'NLE', country: 'MX' },
  { label: 'San Juan, PR', query: 'San Juan', state: 'PR', country: 'PR' },
];

interface UnifiedSearchBarProps {
  filters: SearchFilters;
  onFiltersChange: (next: Partial<SearchFilters>) => void;
  onResetFilters: () => void;
  priorityStates: PriorityStateConfig[];
  facets: DirectoryFacets;
  totalAll: number;
  totalPriority: number;
  totalWithGps: number;
  quickMatches: DirectoryRecord[];
  onSelectRecord: (record: DirectoryRecord) => void;
  onSelectGooglePlace: (placeFocus: SelectedPlaceFocus) => void;
  onRequestMyLocation: () => void;
  isLocatingUser: boolean;
  mapsAvailable: boolean;
}

interface GooglePlacesSuggestionsProps {
  query: string;
  enabled: boolean;
  onSelectGooglePlace: (placeFocus: SelectedPlaceFocus) => void;
  onCloseDropdown: () => void;
  onAvailabilityChange: (hasItems: boolean) => void;
}

const GooglePlacesSuggestions: React.FC<GooglePlacesSuggestionsProps> = ({
  query,
  enabled,
  onSelectGooglePlace,
  onCloseDropdown,
  onAvailabilityChange,
}) => {
  const placesLib = useMapsLibrary('places');
  const { suggestions, isLoading, resetSession } = useAutocompleteSuggestions(
    query,
    enabled
  );

  useEffect(() => {
    onAvailabilityChange(suggestions.length > 0 || isLoading);
  }, [suggestions.length, isLoading, onAvailabilityChange]);

  const handlePlaceClick = useCallback(
    async (item: PlaceSuggestionItem) => {
      if (!placesLib || !item.raw.placePrediction) return;
      try {
        const place = item.raw.placePrediction.toPlace();
        await place.fetchFields({
          fields: ['displayName', 'formattedAddress', 'location', 'viewport'],
        });

        const location = place.location;
        if (location) {
          onSelectGooglePlace({
            label: place.displayName || item.mainText,
            formattedAddress: place.formattedAddress || item.fullText,
            lat: location.lat(),
            lng: location.lng(),
            viewport: place.viewport ?? null,
          });
        }
        resetSession();
        onCloseDropdown();
      } catch (err) {
        const msg = String(err instanceof Error ? err.message : err || '');
        if (
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('OVER_QUERY_LIMIT') ||
          msg.includes('429')
        ) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
      }
    },
    [placesLib, onSelectGooglePlace, resetSession, onCloseDropdown]
  );

  if (suggestions.length === 0 && !isLoading) return null;

  return (
    <div className="p-2">
      <div className="flex items-center justify-between px-2.5 py-1 text-xs font-medium text-amber-300/90">
        <span>Explorar zona en Google Maps</span>
        {isLoading && <span className="text-slate-500">Buscando…</span>}
      </div>
      <ul>
        {suggestions.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => void handlePlaceClick(item)}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-slate-800/80"
            >
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-slate-100">
                  {item.mainText}
                </div>
                {item.secondaryText && (
                  <div className="truncate text-xs text-slate-400">
                    {item.secondaryText}
                  </div>
                )}
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

export const UnifiedSearchBar: React.FC<UnifiedSearchBarProps> = ({
  filters,
  onFiltersChange,
  onResetFilters,
  priorityStates,
  facets,
  totalAll,
  totalPriority,
  totalWithGps,
  quickMatches,
  onSelectRecord,
  onSelectGooglePlace,
  onRequestMyLocation,
  isLocatingUser,
  mapsAvailable,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [hasPlaceItems, setHasPlaceItems] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [citySuggestions, setCitySuggestions] = useState<TopCityEntry[]>([]);
  const [recentSearches, setRecentSearches] = useState<RecentSearchEntry[]>(() => {
    try {
      return parseRecentSearchesJson(
        window.localStorage.getItem(RECENT_SEARCHES_STORAGE_KEY)
      );
    } catch {
      return [];
    }
  });
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Global keyboard shortcut: Cmd/Ctrl + K or "/" focuses the search input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        setDropdownOpen(true);
      } else if (!isEditable && e.key === '/') {
        e.preventDefault();
        inputRef.current?.focus();
        setDropdownOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Live city suggestions from 3,500+ indexed localities in manifest.json
  useEffect(() => {
    const q = filters.query.trim();
    if (!dropdownOpen || q.length < 2) {
      setCitySuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchCities(q, filters.country || '', 5)
        .then((cities) => {
          if (!cancelled) setCitySuggestions(cities);
        })
        .catch(() => {
          if (!cancelled) setCitySuggestions([]);
        });
    }, 110);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [filters.query, filters.country, dropdownOpen]);

  const handleShareLink = useCallback(async () => {
    const shareUrl = window.location.href;
    const shareTitle = filters.query.trim()
      ? `ST Remesas · ${filters.query.trim()}`
      : 'ST Remesas · Directorio Unificado y Minimapa';

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        setLinkCopied(true);
        window.setTimeout(() => setLinkCopied(false), 2400);
        return;
      }
      if (navigator.share) {
        await navigator.share({ title: shareTitle, url: shareUrl });
      }
    } catch {
      // ignore cancellation
    }
  }, [filters.query]);

  const persistRecentSearches = useCallback((next: RecentSearchEntry[]) => {
    setRecentSearches(next);
    try {
      if (next.length === 0) {
        window.localStorage.removeItem(RECENT_SEARCHES_STORAGE_KEY);
      } else {
        window.localStorage.setItem(
          RECENT_SEARCHES_STORAGE_KEY,
          JSON.stringify(next)
        );
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const saveRecentEntry = useCallback(
    (entry: Omit<RecentSearchEntry, 'timestamp'>) => {
      setRecentSearches((prev) => {
        const next = upsertRecentSearch(prev, entry);
        try {
          window.localStorage.setItem(
            RECENT_SEARCHES_STORAGE_KEY,
            JSON.stringify(next)
          );
        } catch {
          // ignore
        }
        return next;
      });
    },
    []
  );

  const handleRemoveRecent = useCallback((id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setRecentSearches((prev) => {
      const next = removeRecentSearchById(prev, id);
      try {
        if (next.length === 0) {
          window.localStorage.removeItem(RECENT_SEARCHES_STORAGE_KEY);
        } else {
          window.localStorage.setItem(
            RECENT_SEARCHES_STORAGE_KEY,
            JSON.stringify(next)
          );
        }
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleClearAllRecent = useCallback(() => {
    persistRecentSearches([]);
  }, [persistRecentSearches]);

  const handleSelectRecordWithHistory = useCallback(
    (record: DirectoryRecord) => {
      saveRecentEntry({
        id: `record:${record.id}`,
        kind: 'record',
        label: record.name,
        sublabel: `${record.city}, ${record.state} ${record.postal_code}`.trim(),
        query: record.name,
        state: record.state,
        record,
      });
      onSelectRecord(record);
      setDropdownOpen(false);
    },
    [onSelectRecord, saveRecentEntry]
  );

  const handleSelectCitySuggestion = useCallback(
    (entry: TopCityEntry) => {
      const displayLabel = `${entry.city}, ${entry.state}`;
      saveRecentEntry({
        id: `query:${normalizeText(displayLabel)}`,
        kind: 'query',
        label: entry.city,
        sublabel: `${getStateDisplayName(entry.state)} (${entry.country}) · ${entry.count.toLocaleString('es-MX')} registros`,
        query: entry.city,
        state: entry.state,
      });
      onFiltersChange({
        query: entry.city,
        state: entry.state,
        country: entry.country,
        scope: 'all',
      });
      setDropdownOpen(false);
    },
    [onFiltersChange, saveRecentEntry]
  );

  const handleSelectGooglePlaceWithHistory = useCallback(
    (placeFocus: SelectedPlaceFocus) => {
      saveRecentEntry({
        id: `place:${placeFocus.lat.toFixed(4)},${placeFocus.lng.toFixed(4)}`,
        kind: 'place',
        label: placeFocus.label,
        sublabel: placeFocus.formattedAddress,
        query: placeFocus.label,
        place: {
          label: placeFocus.label,
          formattedAddress: placeFocus.formattedAddress,
          lat: placeFocus.lat,
          lng: placeFocus.lng,
        },
      });
      onSelectGooglePlace(placeFocus);
      setDropdownOpen(false);
    },
    [onSelectGooglePlace, saveRecentEntry]
  );

  const handleApplyRecentEntry = useCallback(
    (entry: RecentSearchEntry) => {
      saveRecentEntry(entry);
      if (entry.kind === 'place' && entry.place) {
        onSelectGooglePlace({
          label: entry.place.label,
          formattedAddress: entry.place.formattedAddress,
          lat: entry.place.lat,
          lng: entry.place.lng,
        });
      } else if (entry.kind === 'record' && entry.record) {
        onFiltersChange({
          query: entry.record.city || entry.record.name,
          ...(entry.record.state ? { state: entry.record.state } : {}),
          scope: 'all',
        });
        onSelectRecord(entry.record);
      } else {
        onFiltersChange({
          query: entry.query,
          ...(entry.state !== undefined ? { state: entry.state } : {}),
          scope: 'all',
        });
      }
      setDropdownOpen(false);
    },
    [onFiltersChange, onSelectGooglePlace, onSelectRecord, saveRecentEntry]
  );

  const handleCommitTypedQuery = useCallback(() => {
    const trimmed = filters.query.trim();
    if (trimmed.length < 2) return;
    saveRecentEntry({
      id: `query:${normalizeText(trimmed)}`,
      kind: 'query',
      label: trimmed,
      sublabel: filters.state
        ? `Búsqueda en ${filters.state}`
        : 'Búsqueda global',
      query: trimmed,
      state: filters.state || undefined,
    });
  }, [filters.query, filters.state, saveRecentEntry]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const hasActiveFilters =
    Boolean(filters.query.trim()) ||
    Boolean(filters.country) ||
    Boolean(filters.state) ||
    Boolean(filters.provider) ||
    Boolean(filters.category) ||
    filters.status !== 'all' ||
    (filters.origin && filters.origin !== 'all') ||
    Boolean(filters.gpsOnly) ||
    filters.scope !== 'all';

  const activeAdvancedCount = [
    filters.state && !priorityStates.some((p) => p.code === filters.state),
    filters.provider,
    filters.category,
    filters.status !== 'all',
  ].filter(Boolean).length;

  const matchingRecentSearches = useMemo(() => {
    const trimmed = normalizeText(filters.query);
    if (!trimmed) return recentSearches;
    return recentSearches.filter(
      (item) =>
        normalizeText(item.label).includes(trimmed) ||
        normalizeText(item.sublabel).includes(trimmed) ||
        normalizeText(item.query).includes(trimmed)
    );
  }, [filters.query, recentSearches]);

  const hasQuerySuggestions =
    filters.query.trim().length >= 2 &&
    (citySuggestions.length > 0 ||
      quickMatches.length > 0 ||
      (mapsAvailable && (hasPlaceItems || filters.query.trim().length >= 3)));

  const showDropdown =
    dropdownOpen && (matchingRecentSearches.length > 0 || hasQuerySuggestions);

  const countryCountMap = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of facets.countries || []) m[c.code] = c.count;
    return m;
  }, [facets.countries]);

  const originCountMap = useMemo(() => {
    const m: Record<string, number> = {};
    for (const o of facets.origins || []) m[o.code] = o.count;
    return m;
  }, [facets.origins]);

  return (
    <section
      id="buscador"
      aria-label="Buscador unificado ST Remesas Ultra v6"
      className="surface-panel rounded-2xl p-4 sm:p-5"
    >
      {/* Row 1: Global Command Search Input + Action Controls */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div ref={containerRef} className="relative flex-1">
          <label htmlFor="st-unified-search" className="sr-only">
            Buscar negocio, ciudad, dirección, código postal, teléfono o titular
          </label>
          <div className="relative flex items-center">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 h-4 w-4 text-teal-400/80"
            />
            <input
              ref={inputRef}
              id="st-unified-search"
              type="text"
              role="searchbox"
              inputMode="search"
              autoComplete="off"
              value={filters.query}
              onFocus={() => setDropdownOpen(true)}
              onChange={(e) => {
                onFiltersChange({ query: e.target.value });
                setDropdownOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setDropdownOpen(false);
                  inputRef.current?.blur();
                } else if (e.key === 'Enter') {
                  handleCommitTypedQuery();
                  setDropdownOpen(false);
                }
              }}
              placeholder="Buscar negocio, ciudad, código postal, teléfono, titular o remesadora…"
              className="h-12 w-full rounded-xl border border-slate-700/80 bg-[#080d14] pl-10 pr-20 text-sm text-slate-100 placeholder:text-slate-500 transition-colors focus:border-teal-400/70 focus:outline-none focus:ring-2 focus:ring-teal-400/20"
            />
            <div className="absolute right-2.5 flex items-center gap-1.5">
              {filters.query ? (
                <button
                  type="button"
                  aria-label="Limpiar búsqueda"
                  onClick={() => {
                    onFiltersChange({ query: '' });
                    setHasPlaceItems(false);
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : (
                <kbd className="hidden sm:inline-flex items-center rounded-md border border-slate-700/80 bg-slate-900/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  ⌘K
                </kbd>
              )}
            </div>
          </div>

          {/* Unified Autocomplete Dropdown */}
          {showDropdown && (
            <div
              role="listbox"
              aria-label="Sugerencias de localidades y negocios"
              className="absolute left-0 right-0 top-[calc(100%+6px)] z-[600] max-h-[70vh] overflow-y-auto rounded-xl border border-slate-700/90 bg-[#0d141f] shadow-2xl shadow-black/75"
            >
              {matchingRecentSearches.length > 0 && (
                <div className="border-b border-slate-800/90 p-2">
                  <div className="flex items-center justify-between px-2.5 py-1 text-xs font-medium text-slate-400">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-teal-400" />
                      <span>Recientes</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleClearAllRecent}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-400 transition-colors hover:bg-slate-800 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Borrar</span>
                    </button>
                  </div>
                  <ul>
                    {matchingRecentSearches.map((item) => (
                      <li
                        key={item.id}
                        className="group flex items-center justify-between gap-1 rounded-lg pr-1.5 transition-colors hover:bg-slate-800/80"
                      >
                        <button
                          type="button"
                          onClick={() => handleApplyRecentEntry(item)}
                          className="flex min-w-0 flex-1 items-start gap-2.5 px-2.5 py-2 text-left"
                        >
                          {item.kind === 'place' ? (
                            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                          ) : item.kind === 'record' ? (
                            <Store className="mt-0.5 h-4 w-4 shrink-0 text-teal-400" />
                          ) : (
                            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium text-slate-100">
                              {item.label}
                            </div>
                            {item.sublabel && (
                              <div className="truncate text-xs text-slate-400">
                                {item.sublabel}
                              </div>
                            )}
                          </div>
                        </button>
                        <button
                          type="button"
                          aria-label={`Eliminar reciente: ${item.label}`}
                          onClick={(e) => handleRemoveRecent(item.id, e)}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-700/80 hover:text-slate-200"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {citySuggestions.length > 0 && (
                <div className="border-b border-slate-800/90 p-2">
                  <div className="px-2.5 py-1 text-xs font-medium text-emerald-300/90">
                    Localidades en el catálogo (3,500+ ciudades)
                  </div>
                  <ul>
                    {citySuggestions.map((c) => (
                      <li key={`${c.country}-${c.state}-${c.city}`}>
                        <button
                          type="button"
                          onClick={() => handleSelectCitySuggestion(c)}
                          className="flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-slate-800/80"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <Building2 className="h-4 w-4 shrink-0 text-emerald-400" />
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium text-slate-100">
                                {c.city}, {c.state}
                              </div>
                              <div className="truncate text-xs text-slate-400">
                                {getStateDisplayName(c.state)} · {c.country}
                              </div>
                            </div>
                          </div>
                          <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                            {c.count.toLocaleString('es-MX')}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {filters.query.trim().length >= 2 && quickMatches.length > 0 && (
                <div className="border-b border-slate-800/90 p-2">
                  <div className="px-2.5 py-1 text-xs font-medium text-slate-400">
                    Negocios coincidentes
                  </div>
                  <ul>
                    {quickMatches.slice(0, 4).map((rec) => (
                      <li key={rec.id}>
                        <button
                          type="button"
                          onClick={() => handleSelectRecordWithHistory(rec)}
                          className="flex w-full items-start justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-slate-800/80"
                        >
                          <div className="flex min-w-0 items-start gap-2.5">
                            <Store className="mt-0.5 h-4 w-4 shrink-0 text-teal-400" />
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium text-slate-100">
                                {rec.name}
                              </div>
                              <div className="truncate text-xs text-slate-400">
                                {rec.address}, {rec.city}, {rec.state} {rec.postal_code}
                              </div>
                            </div>
                          </div>
                          <span className="text-[10px] font-medium text-slate-400 shrink-0">
                            {getOriginDisplayLabel(rec.origin)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {mapsAvailable && filters.query.trim().length >= 3 && (
                <GooglePlacesSuggestions
                  query={filters.query}
                  enabled={dropdownOpen}
                  onSelectGooglePlace={handleSelectGooglePlaceWithHistory}
                  onCloseDropdown={() => setDropdownOpen(false)}
                  onAvailabilityChange={setHasPlaceItems}
                />
              )}
            </div>
          )}
        </div>

        {/* Right Primary Controls */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRequestMyLocation}
            disabled={isLocatingUser}
            className="inline-flex h-12 items-center gap-2 rounded-xl border border-slate-700/80 bg-[#080d14] px-3.5 text-xs font-medium text-slate-200 transition-colors hover:border-teal-400/60 hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Crosshair className="h-3.5 w-3.5 text-teal-400" />
            <span>{isLocatingUser ? 'Ubicando…' : 'Mi ubicación'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAdvancedFilters((prev) => !prev)}
            aria-expanded={showAdvancedFilters}
            className={`inline-flex h-12 items-center gap-2 rounded-xl border px-3.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showAdvancedFilters || activeAdvancedCount > 0
                ? 'border-teal-400/50 bg-teal-500/12 text-teal-200'
                : 'border-slate-700/80 bg-[#080d14] text-slate-200 hover:border-slate-600'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>
              Filtros{activeAdvancedCount > 0 ? ` (${activeAdvancedCount})` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleShareLink()}
            title="Copiar enlace directo a esta búsqueda"
            className={`inline-flex h-12 items-center gap-2 rounded-xl border px-3.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              linkCopied
                ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-700/80 bg-[#080d14] text-slate-200 hover:border-teal-400/60 hover:text-white'
            }`}
          >
            {linkCopied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span>Copiado</span>
              </>
            ) : (
              <>
                <Share2 className="h-3.5 w-3.5 text-teal-400" />
                <span>Compartir</span>
              </>
            )}
          </button>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={onResetFilters}
              className="inline-flex h-12 items-center gap-1.5 rounded-xl border border-slate-800 bg-transparent px-3 text-xs font-medium text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-100 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Limpiar</span>
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Country / Scope Segmented Selector + Priority States */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-3.5">
        <div
          role="group"
          aria-label="Alcance geográfico y países"
          className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-800/90 bg-[#080d14] p-1"
        >
          <button
            type="button"
            onClick={() =>
              onFiltersChange({ scope: 'all', country: '', state: '' })
            }
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              filters.scope === 'all' && !filters.country && !filters.state
                ? 'bg-teal-500/20 text-teal-200'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <Globe2 className="h-3.5 w-3.5" />
            <span>Todos</span>
            <span className="font-mono text-[10px] opacity-75 tabular-nums">
              {totalAll.toLocaleString('es-MX')}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              onFiltersChange({ scope: 'priority', country: '', state: '' })
            }
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              filters.scope === 'priority' && !filters.state && !filters.country
                ? 'bg-teal-500/20 text-teal-200'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <span>Prioritarios (NC·CA·FL·GA)</span>
            <span className="font-mono text-[10px] opacity-75 tabular-nums">
              {totalPriority.toLocaleString('es-MX')}
            </span>
          </button>

          {(
            [
              { code: 'US', label: 'EE. UU.' },
              { code: 'CA', label: 'Canadá' },
              { code: 'MX', label: 'México' },
              { code: 'PR', label: 'Puerto Rico' },
            ] as const
          ).map((c) => {
            const count = countryCountMap[c.code] || 0;
            if (count === 0) return null;
            const active = filters.country === c.code && !filters.state;
            return (
              <button
                key={c.code}
                type="button"
                onClick={() =>
                  onFiltersChange({ scope: 'all', country: c.code, state: '' })
                }
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-teal-500/20 text-teal-200'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <span>{c.label}</span>
                <span className="font-mono text-[10px] opacity-70 tabular-nums">
                  {count.toLocaleString('es-MX')}
                </span>
              </button>
            );
          })}
        </div>

        {/* Inline GPS Exacto toggle + Sort */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onFiltersChange({ gpsOnly: !filters.gpsOnly })}
            aria-pressed={Boolean(filters.gpsOnly)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              filters.gpsOnly
                ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-700/80 bg-[#080d14] text-slate-300 hover:border-emerald-500/40 hover:text-emerald-200'
            }`}
          >
            <Radar className="h-3.5 w-3.5 text-emerald-400" />
            <span>Solo GPS exacto</span>
            <span className="font-mono text-[10px] opacity-80 tabular-nums">
              {totalWithGps.toLocaleString('es-MX')}
            </span>
          </button>

          <select
            id="filter-sort"
            aria-label="Ordenar resultados"
            value={filters.sort}
            onChange={(e) =>
              onFiltersChange({
                sort: e.target.value as SearchFilters['sort'],
              })
            }
            className="h-9 rounded-lg border border-slate-700/80 bg-[#080d14] px-2.5 text-xs text-slate-200 focus:border-teal-400/70 focus:outline-none"
          >
            <option value="priority">Orden: Prioridad operativa</option>
            <option value="gps">Orden: GPS exacto primero</option>
            <option value="city">Orden: Ciudad (A–Z)</option>
            <option value="name">Orden: Nombre (A–Z)</option>
          </select>
        </div>
      </div>

      {/* Row 3: Origin Filter Strip + Quick Top Cities */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-800/60 pt-3">
        {/* Source Origin Filter */}
        <div
          role="group"
          aria-label="Filtrar por fuente de datos"
          className="flex flex-wrap items-center gap-1.5"
        >
          <span className="pr-0.5 text-[11px] font-medium text-slate-500">
            Fuente:
          </span>
          {(
            [
              { code: 'all', label: 'Todas', dot: '' },
              { code: 'both', label: 'ST + Drive', dot: 'bg-emerald-500' },
              { code: 'drive', label: 'Google Drive', dot: 'bg-amber-500' },
              { code: 'github', label: 'Base GitHub', dot: 'bg-sky-400' },
              { code: 'vercel', label: 'Vercel', dot: 'bg-teal-500' },
            ] as const
          ).map((orig) => {
            const active = (filters.origin || 'all') === orig.code;
            const count =
              orig.code === 'all' ? totalAll : originCountMap[orig.code] || 0;
            return (
              <button
                key={orig.code}
                type="button"
                onClick={() =>
                  onFiltersChange({
                    origin: orig.code as 'all' | RecordOrigin,
                  })
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-teal-400/45 bg-teal-500/15 text-teal-100'
                    : 'border-slate-800 bg-[#080d14] text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                {orig.dot && (
                  <span className={`h-2 w-2 rounded-full ${orig.dot}`} />
                )}
                <span>{orig.label}</span>
                {orig.code !== 'all' && count > 0 && (
                  <span className="font-mono text-[10px] opacity-70 tabular-nums">
                    {count.toLocaleString('es-MX')}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Quick Cities Strip */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="pr-0.5 text-[11px] font-medium text-slate-500">
            Rápido:
          </span>
          {QUICK_CITY_PICKS.slice(0, 6).map((pick) => {
            const active =
              normalizeText(filters.query) === normalizeText(pick.query) &&
              filters.state === pick.state;
            return (
              <button
                key={pick.label}
                type="button"
                onClick={() =>
                  onFiltersChange({
                    query: pick.query,
                    state: pick.state,
                    country: pick.country,
                    scope: 'all',
                  })
                }
                className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-amber-500/20 text-amber-200'
                    : 'bg-slate-900/70 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
              >
                {pick.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Collapsible Advanced Filters Row */}
      {showAdvancedFilters && (
        <div className="mt-3.5 grid grid-cols-1 gap-3 border-t border-slate-800/80 pt-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label
              htmlFor="filter-state"
              className="mb-1.5 block text-xs font-medium text-slate-400"
            >
              Estado / Provincia ({facets.states.length} disponibles)
            </label>
            <select
              id="filter-state"
              value={filters.state}
              onChange={(e) => {
                const code = e.target.value;
                onFiltersChange({
                  state: code,
                  scope: code ? 'all' : filters.scope,
                });
              }}
              className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#080d14] px-3 text-xs text-slate-200 focus:border-teal-400/70 focus:outline-none"
            >
              <option value="">Todos los estados y provincias</option>
              {facets.states.map((st) => (
                <option key={st.code} value={st.code}>
                  {st.name} ({st.code}) — {st.count.toLocaleString('es-MX')}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-provider"
              className="mb-1.5 block text-xs font-medium text-slate-400"
            >
              Compañía / Red de remesas
            </label>
            <select
              id="filter-provider"
              value={filters.provider}
              onChange={(e) => onFiltersChange({ provider: e.target.value })}
              className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#080d14] px-3 text-xs text-slate-200 focus:border-teal-400/70 focus:outline-none"
            >
              <option value="">Todas las remesadoras</option>
              {facets.providers.slice(0, 40).map((prov) => (
                <option key={prov.name} value={prov.name}>
                  {prov.name} ({prov.count.toLocaleString('es-MX')})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-category"
              className="mb-1.5 block text-xs font-medium text-slate-400"
            >
              Giro / Categoría
            </label>
            <select
              id="filter-category"
              value={filters.category}
              onChange={(e) => onFiltersChange({ category: e.target.value })}
              className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#080d14] px-3 text-xs text-slate-200 focus:border-teal-400/70 focus:outline-none"
            >
              <option value="">Todas las categorías</option>
              {facets.categories.slice(0, 40).map((cat) => (
                <option key={cat.name} value={cat.name}>
                  {cat.name} ({cat.count.toLocaleString('es-MX')})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-status"
              className="mb-1.5 block text-xs font-medium text-slate-400"
            >
              Estado de evidencia
            </label>
            <select
              id="filter-status"
              value={filters.status}
              onChange={(e) =>
                onFiltersChange({
                  status: e.target.value as SearchFilters['status'],
                })
              }
              className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#080d14] px-3 text-xs text-slate-200 focus:border-teal-400/70 focus:outline-none"
            >
              <option value="all">Todos los registros</option>
              <option value="source_listed">En listado aportado / MSB</option>
              <option value="pending">Remesas por confirmar</option>
            </select>
          </div>
        </div>
      )}
    </section>
  );
};
