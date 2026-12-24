import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Check,
  Clock,
  Copy,
  Crosshair,
  Database,
  MapPin,
  Plug,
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
import {
  BicNeonLighter,
  TestTubeMouthParticles,
} from './NeonLabSearchRig';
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
  hasOwnerName,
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
  { label: 'Miami, FL', query: 'Miami', state: 'FL', country: 'US' },
  { label: 'Houston, TX', query: 'Houston', state: 'TX', country: 'US' },
  { label: 'Los Angeles, CA', query: 'Los Angeles', state: 'CA', country: 'US' },
  { label: 'Charlotte, NC', query: 'Charlotte', state: 'NC', country: 'US' },
  { label: 'Toronto, ON', query: 'Toronto', state: 'ON', country: 'CA' },
  { label: 'Monterrey, NLE', query: 'Monterrey', state: 'NLE', country: 'MX' },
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
  totalWithOwner: number;
  totalCommercialAvailable: number;
  commercialStreaming?: boolean;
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
      <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-medium text-amber-300/90">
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
  facets,
  totalAll,
  totalPriority,
  totalWithGps,
  totalWithOwner,
  totalCommercialAvailable,
  commercialStreaming = false,
  quickMatches,
  onSelectRecord,
  onSelectGooglePlace,
  onRequestMyLocation,
  isLocatingUser,
  mapsAvailable,
}) => {
  const [draftQuery, setDraftQuery] = useState(filters.query);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);
  const [hasPlaceItems, setHasPlaceItems] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [showConnectors, setShowConnectors] = useState(false);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [flameBoost, setFlameBoost] = useState(false);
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
  const flameTimerRef = useRef<number | null>(null);

  const handleSparkLighter = useCallback(() => {
    setFlameBoost(true);
    if (flameTimerRef.current !== null) {
      window.clearTimeout(flameTimerRef.current);
    }
    flameTimerRef.current = window.setTimeout(() => {
      flameTimerRef.current = null;
      setFlameBoost(false);
    }, 1800);
    if (draftQuery.trim()) {
      onFiltersChange({ query: draftQuery });
      setDropdownOpen(false);
    } else {
      inputRef.current?.focus();
    }
  }, [draftQuery, onFiltersChange]);

  useEffect(() => {
    return () => {
      if (flameTimerRef.current !== null) {
        window.clearTimeout(flameTimerRef.current);
      }
    };
  }, []);

  // Keep draftQuery synced when external filter resets/changes occur
  useEffect(() => {
    setDraftQuery(filters.query);
  }, [filters.query]);

  // Fast 110ms debounce so typing stays 60fps smooth across 519k records
  useEffect(() => {
    if (draftQuery === filters.query) return;
    const timer = window.setTimeout(() => {
      onFiltersChange({ query: draftQuery });
    }, 110);
    return () => window.clearTimeout(timer);
  }, [draftQuery, filters.query, onFiltersChange]);

  // Global keyboard shortcut: Cmd/Ctrl + K or "/" focuses search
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

  // Live city suggestions from 3,500+ indexed localities
  useEffect(() => {
    const q = draftQuery.trim();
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
    }, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [draftQuery, filters.country, dropdownOpen]);

  const handleShareLink = useCallback(async () => {
    const shareUrl = window.location.href;
    const shareTitle = filters.query.trim()
      ? `ST Remesas · ${filters.query.trim()}`
      : 'ST Remesas · Base Maestra y Minimapa';

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        setLinkCopied(true);
        window.setTimeout(() => setLinkCopied(false), 2200);
        return;
      }
      if (navigator.share) {
        await navigator.share({ title: shareTitle, url: shareUrl });
      }
    } catch {
      // ignore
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
      // ignore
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

  // Unified navigable items list for ArrowUp / ArrowDown keyboard control
  const navigableItems = useMemo(() => {
    const list: Array<
      | { type: 'recent'; item: RecentSearchEntry }
      | { type: 'city'; item: TopCityEntry }
      | { type: 'record'; item: DirectoryRecord }
    > = [];
    for (const r of matchingRecentSearches) list.push({ type: 'recent', item: r });
    for (const c of citySuggestions) list.push({ type: 'city', item: c });
    if (filters.query.trim().length >= 2) {
      for (const rec of quickMatches.slice(0, 5)) {
        list.push({ type: 'record', item: rec });
      }
    }
    return list;
  }, [matchingRecentSearches, citySuggestions, filters.query, quickMatches]);

  useEffect(() => {
    setActiveSuggestionIdx(-1);
  }, [filters.query, dropdownOpen]);

  const hasActiveFilters =
    Boolean(filters.query.trim()) ||
    Boolean(filters.country) ||
    Boolean(filters.state) ||
    Boolean(filters.provider) ||
    Boolean(filters.category) ||
    filters.status !== 'all' ||
    (filters.origin && filters.origin !== 'all') ||
    Boolean(filters.gpsOnly) ||
    Boolean(filters.ownersOnly) ||
    Boolean(filters.phoneOnly) ||
    Boolean(filters.includeCommercial) ||
    Boolean(filters.bounds) ||
    Boolean(filters.near) ||
    filters.scope !== 'all';

  const activeSecondaryCount = [
    filters.state,
    filters.provider,
    filters.category,
    filters.status !== 'all',
    filters.origin && filters.origin !== 'all',
  ].filter(Boolean).length;

  const showEmptyQuickPicks =
    dropdownOpen && !filters.query.trim() && matchingRecentSearches.length === 0;

  const hasQuerySuggestions =
    filters.query.trim().length >= 2 &&
    (citySuggestions.length > 0 ||
      quickMatches.length > 0 ||
      (mapsAvailable && (hasPlaceItems || filters.query.trim().length >= 3)));

  const showDropdown =
    dropdownOpen &&
    (showEmptyQuickPicks || matchingRecentSearches.length > 0 || hasQuerySuggestions);

  const countryCountMap = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of facets.countries || []) m[c.code] = c.count;
    return m;
  }, [facets.countries]);

  const totalUniverseCount = filters.includeCommercial
    ? totalAll
    : totalAll + totalCommercialAvailable;

  const isLabIgnited = flameBoost || dropdownOpen || Boolean(draftQuery.trim());

  return (
    <section
      id="buscador"
      aria-label="Buscador minimalista ST Remesas Ultra v11"
      className="space-y-2.5"
    >
      {/* Row 1: BIC Neon Lighter + Horizontal Glass Test-Tube Search Bar + Emitted Particles */}
      <div ref={containerRef} className="relative">
        <div className="flex items-end gap-2 sm:items-center sm:gap-2.5">
          {/* Interactive BIC Lighter with Neon Flame */}
          <BicNeonLighter active={isLabIgnited} onSpark={handleSparkLighter} />

          {/* Horizontal Rounded Borosilicate Test-Tube Command Bar */}
          <div className="flex min-w-0 flex-1 items-center">
            <div
              className={`test-tube-shell flex min-w-0 flex-1 flex-col rounded-[26px] sm:flex-row sm:items-center sm:rounded-full ${
                isLabIgnited ? 'is-ignited' : ''
              }`}
            >
              <div className="relative flex min-w-0 flex-1 items-center">
                <label htmlFor="st-unified-search" className="sr-only">
                  Buscar comercio, propietario, ciudad, código postal, teléfono o remesadora
                </label>
                <Search
                  aria-hidden="true"
                  className="pointer-events-none ml-4 h-4 w-4 shrink-0 text-[#39ff14]"
                />
                <input
                  ref={inputRef}
                  id="st-unified-search"
                  type="text"
                  role="searchbox"
                  inputMode="search"
                  autoComplete="off"
                  value={draftQuery}
                  onFocus={() => setDropdownOpen(true)}
                  onChange={(e) => {
                    setDraftQuery(e.target.value);
                    setDropdownOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setDropdownOpen(false);
                      inputRef.current?.blur();
                    } else if (e.key === 'ArrowDown' && navigableItems.length > 0) {
                      e.preventDefault();
                      setDropdownOpen(true);
                      setActiveSuggestionIdx((prev) =>
                        prev + 1 >= navigableItems.length ? 0 : prev + 1
                      );
                    } else if (e.key === 'ArrowUp' && navigableItems.length > 0) {
                      e.preventDefault();
                      setActiveSuggestionIdx((prev) =>
                        prev <= 0 ? navigableItems.length - 1 : prev - 1
                      );
                    } else if (e.key === 'Enter') {
                      if (
                        dropdownOpen &&
                        activeSuggestionIdx >= 0 &&
                        activeSuggestionIdx < navigableItems.length
                      ) {
                        e.preventDefault();
                        const chosen = navigableItems[activeSuggestionIdx];
                        if (chosen.type === 'recent') handleApplyRecentEntry(chosen.item);
                        else if (chosen.type === 'city')
                          handleSelectCitySuggestion(chosen.item);
                        else handleSelectRecordWithHistory(chosen.item);
                        return;
                      }
                      onFiltersChange({ query: draftQuery });
                      handleCommitTypedQuery();
                      setDropdownOpen(false);
                    }
                  }}
                  placeholder="Busca negocio, propietario, ciudad, teléfono, CP o remesadora…"
                  className="h-12 w-full bg-transparent pl-3 pr-14 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
                />

                <div className="absolute right-2.5 flex items-center gap-1.5">
                  {draftQuery ? (
                    <button
                      type="button"
                      aria-label="Limpiar texto"
                      onClick={() => {
                        setDraftQuery('');
                        onFiltersChange({ query: '' });
                        setHasPlaceItems(false);
                        inputRef.current?.focus();
                      }}
                      className="flex h-7 w-7 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  ) : (
                    <kbd className="hidden md:inline-flex items-center rounded-full border border-slate-800 bg-slate-900/90 px-2 py-0.5 font-mono text-[10px] text-slate-500">
                      ⌘K
                    </kbd>
                  )}
                </div>
              </div>

              {/* Integrated Fast Action Segment */}
              <div className="flex flex-wrap items-center justify-end gap-1 border-t border-slate-800/70 px-2.5 py-1.5 sm:border-l sm:border-t-0 sm:py-0 sm:pr-2.5">
                <button
                  type="button"
                  onClick={() => {
                    onFiltersChange({ query: draftQuery });
                    handleCommitTypedQuery();
                    setDropdownOpen(false);
                  }}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-full bg-gradient-to-r from-[#39ff14] to-[#00f5c4] px-3.5 text-xs font-extrabold text-slate-950 transition-all hover:brightness-110 whitespace-nowrap"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span>Buscar</span>
                </button>

            <button
              type="button"
              onClick={() => {
                setShowConnectors((prev) => !prev);
                setShowAdvancedFilters(false);
              }}
              aria-expanded={showConnectors}
              className={`inline-flex h-8.5 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-all whitespace-nowrap ${
                showConnectors || Boolean(filters.provider)
                  ? 'border-[#e4ff47]/70 bg-[#173a20]/80 text-[#e9ff54] shadow-[0_0_16px_-3px_rgba(220,255,64,0.65)]'
                  : 'border-slate-800/90 bg-[#0b111b] text-slate-200 hover:border-[#e4ff47]/50 hover:text-[#e9ff54]'
              }`}
            >
              <Plug className="h-3.5 w-3.5" />
              <span>Conectores</span>
            </button>

            <button
              type="button"
              onClick={onRequestMyLocation}
              disabled={isLocatingUser}
              title="Buscar cerca de mi ubicación GPS"
              className="inline-flex h-8.5 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800/75 hover:text-white disabled:opacity-50 whitespace-nowrap"
            >
              <Crosshair className="h-3.5 w-3.5 text-teal-400" />
              <span className="hidden md:inline">
                {isLocatingUser ? 'Ubicando…' : 'Cerca'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowAdvancedFilters((prev) => !prev);
                setShowConnectors(false);
              }}
              aria-expanded={showAdvancedFilters}
              className={`inline-flex h-8.5 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                showAdvancedFilters || activeSecondaryCount > 0
                  ? 'bg-teal-500/15 text-teal-200'
                  : 'text-slate-300 hover:bg-slate-800/75 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Más</span>
              {activeSecondaryCount > 0 && (
                <span className="rounded-full bg-teal-400/20 px-1.5 py-0.2 font-mono text-[10px] text-teal-200 tabular-nums">
                  {activeSecondaryCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleShareLink()}
              title="Copiar enlace directo a esta vista"
              className={`inline-flex h-8.5 items-center gap-1 rounded-xl px-2 text-xs font-medium transition-colors whitespace-nowrap ${
                linkCopied
                  ? 'bg-emerald-500/15 text-emerald-200'
                  : 'text-slate-400 hover:bg-slate-800/75 hover:text-slate-100'
              }`}
            >
              {linkCopied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Share2 className="h-3.5 w-3.5" />
              )}
            </button>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={onResetFilters}
                title="Restablecer todos los filtros"
                className="inline-flex h-8.5 items-center gap-1 rounded-xl px-2 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/15 hover:text-rose-200 whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Limpiar</span>
              </button>
            )}
              </div>
            </div>

            {/* Small glass test-tube mouth emitting luminous neon particles */}
            <TestTubeMouthParticles active={isLabIgnited} />
          </div>
        </div>

        {/* Minimalist Command Palette Dropdown */}
        {showDropdown && (
          <div
            role="listbox"
            aria-label="Sugerencias rápidas"
            className="absolute left-0 right-0 top-[calc(100%+6px)] z-[600] max-h-[70vh] overflow-y-auto rounded-2xl border border-slate-700/80 bg-[#0b111b]/98 shadow-2xl shadow-black/80 backdrop-blur-xl"
          >
            {showEmptyQuickPicks && (
              <div className="p-3">
                <div className="mb-2 px-1 text-[11px] font-medium text-slate-400">
                  Ciudades frecuentes · usa ↑↓ y Enter para navegar
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_CITY_PICKS.map((pick) => (
                    <button
                      key={pick.label}
                      type="button"
                      onClick={() => {
                        onFiltersChange({
                          query: pick.query,
                          state: pick.state,
                          country: pick.country,
                          scope: 'all',
                        });
                        setDropdownOpen(false);
                      }}
                      className="rounded-lg border border-slate-800 bg-[#070b11] px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-teal-500/40 hover:text-teal-200"
                    >
                      {pick.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {matchingRecentSearches.length > 0 && (
              <div className="border-b border-slate-800/80 p-2">
                <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-medium text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-teal-400" />
                    <span>Recientes</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => persistRecentSearches([])}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-500 transition-colors hover:bg-slate-800 hover:text-rose-300"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Borrar</span>
                  </button>
                </div>
                <ul>
                  {matchingRecentSearches.map((item, idx) => {
                    const isHighlighted = activeSuggestionIdx === idx;
                    return (
                      <li
                        key={item.id}
                        className={`group flex items-center justify-between gap-1 rounded-xl pr-1.5 transition-colors ${
                          isHighlighted ? 'bg-slate-800/90' : 'hover:bg-slate-800/70'
                        }`}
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
                    );
                  })}
                </ul>
              </div>
            )}

            {citySuggestions.length > 0 && (
              <div className="border-b border-slate-800/80 p-2">
                <div className="px-2.5 py-1 text-[11px] font-medium text-emerald-300/90">
                  Localidades indexadas
                </div>
                <ul>
                  {citySuggestions.map((c, cIdx) => {
                    const globalIdx = matchingRecentSearches.length + cIdx;
                    const isHighlighted = activeSuggestionIdx === globalIdx;
                    return (
                      <li key={`${c.country}-${c.state}-${c.city}`}>
                        <button
                          type="button"
                          onClick={() => handleSelectCitySuggestion(c)}
                          className={`flex w-full items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                            isHighlighted ? 'bg-slate-800/90' : 'hover:bg-slate-800/70'
                          }`}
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
                    );
                  })}
                </ul>
              </div>
            )}

            {filters.query.trim().length >= 2 && quickMatches.length > 0 && (
              <div className="border-b border-slate-800/80 p-2">
                <div className="px-2.5 py-1 text-[11px] font-medium text-slate-400">
                  Comercios y propietarios coincidentes
                </div>
                <ul>
                  {quickMatches.slice(0, 5).map((rec, rIdx) => {
                    const globalIdx =
                      matchingRecentSearches.length + citySuggestions.length + rIdx;
                    const isHighlighted = activeSuggestionIdx === globalIdx;
                    const recHasOwner = hasOwnerName(rec);
                    return (
                      <li key={rec.id}>
                        <button
                          type="button"
                          onClick={() => handleSelectRecordWithHistory(rec)}
                          className={`flex w-full items-start justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                            isHighlighted ? 'bg-slate-800/90' : 'hover:bg-slate-800/70'
                          }`}
                        >
                          <div className="flex min-w-0 items-start gap-2.5">
                            <Store className="mt-0.5 h-4 w-4 shrink-0 text-teal-400" />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="truncate text-sm font-medium text-slate-100">
                                  {rec.name}
                                </span>
                                {recHasOwner && rec.owner && (
                                  <span className="inline-flex items-center gap-1 text-xs">
                                    <span className="owner-emojis" aria-hidden="true">
                                      🤑💸💵
                                    </span>
                                    <span className="owner-luminescent truncate max-w-[180px]">
                                      {rec.owner}
                                    </span>
                                  </span>
                                )}
                              </div>
                              <div className="truncate text-xs text-slate-400">
                                {rec.address}, {rec.city}, {rec.state} {rec.postal_code}
                              </div>
                            </div>
                          </div>
                          <span className="text-[10px] font-medium text-slate-500 shrink-0">
                            {getOriginDisplayLabel(rec.origin)}
                          </span>
                        </button>
                      </li>
                    );
                  })}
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

      {/* Row 2: Practical Always-Visible Filter Bar (Estado + Conector/Red + Propietarios + GPS) */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Direct State Select (Always Visible) */}
          <select
            aria-label="Filtrar por estado"
            value={filters.state}
            onChange={(e) => {
              const code = e.target.value;
              onFiltersChange({
                state: code,
                scope: code ? 'all' : filters.scope,
              });
            }}
            className="h-8 max-w-[175px] rounded-lg border border-slate-800/90 bg-[#090e16] px-2.5 text-xs font-medium text-slate-200 focus:border-teal-400/70 focus:outline-none"
          >
            <option value="">Estado: Todos ({facets.states.length})</option>
            {facets.states.map((st) => (
              <option key={st.code} value={st.code}>
                {st.code} · {st.name} ({st.count.toLocaleString('es-MX')})
              </option>
            ))}
          </select>

          {/* Direct Remittance Network / Connector Select (Always Visible) */}
          <select
            aria-label="Filtrar por red o conector de remesas"
            value={filters.provider}
            onChange={(e) => onFiltersChange({ provider: e.target.value })}
            className="h-8 max-w-[195px] rounded-lg border border-slate-800/90 bg-[#090e16] px-2.5 text-xs font-medium text-slate-200 focus:border-teal-400/70 focus:outline-none"
          >
            <option value="">Conector / Red: Todas</option>
            {facets.providers.slice(0, 40).map((prov) => (
              <option key={prov.name} value={prov.name}>
                {prov.name} ({prov.count.toLocaleString('es-MX')})
              </option>
            ))}
          </select>

          {/* 1-Click Country / Fast Region Pills */}
          {(
            [
              {
                key: 'all',
                label: 'Todo',
                active: filters.scope === 'all' && !filters.country && !filters.state,
                onClick: () =>
                  onFiltersChange({ scope: 'all', country: '', state: '' }),
              },
              {
                key: 'US',
                label: 'EE. UU.',
                active: filters.country === 'US' && !filters.state,
                onClick: () =>
                  onFiltersChange({ scope: 'all', country: 'US', state: '' }),
              },
              {
                key: 'FL',
                label: 'FL',
                active: filters.state === 'FL',
                onClick: () =>
                  onFiltersChange({ scope: 'all', country: 'US', state: 'FL' }),
              },
              {
                key: 'NM',
                label: 'NM',
                active: filters.state === 'NM',
                onClick: () =>
                  onFiltersChange({ scope: 'all', country: 'US', state: 'NM' }),
              },
              {
                key: 'AR',
                label: 'AR',
                active: filters.state === 'AR',
                onClick: () =>
                  onFiltersChange({ scope: 'all', country: 'US', state: 'AR' }),
              },
              {
                key: 'CA',
                label: 'Canadá',
                active: filters.country === 'CA' && !filters.state,
                onClick: () =>
                  onFiltersChange({ scope: 'all', country: 'CA', state: '' }),
              },
              {
                key: 'MX',
                label: 'México',
                active: filters.country === 'MX' && !filters.state,
                onClick: () =>
                  onFiltersChange({ scope: 'all', country: 'MX', state: '' }),
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={tab.onClick}
              className={`inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab.active
                  ? 'bg-teal-500/20 text-teal-200 border border-teal-400/50'
                  : 'text-slate-400 hover:bg-slate-900/70 hover:text-slate-200 border border-transparent'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* High-Signal Precision Toggles + Sort */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Ultra-Luminescent Owners Filter */}
          <button
            type="button"
            onClick={() => onFiltersChange({ ownersOnly: !filters.ownersOnly })}
            aria-pressed={Boolean(filters.ownersOnly)}
            title="Mostrar únicamente registros con nombre de propietario o titular documentado"
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-all whitespace-nowrap ${
              filters.ownersOnly
                ? 'border-[#e4ff47] bg-[#194722]/90 text-[#e9ff54] shadow-[0_0_22px_-2px_rgba(220,255,64,0.85)]'
                : 'border-[#c6ff47]/45 bg-[#0e1f14]/90 text-[#e4ff47] hover:border-[#e4ff47] hover:shadow-[0_0_16px_-3px_rgba(204,255,0,0.65)]'
            }`}
          >
            <span className="owner-emojis" aria-hidden="true">
              🤑💸💵
            </span>
            <span className="owner-luminescent">Propietarios</span>
            {totalWithOwner > 0 && (
              <span className="font-mono text-[10px] text-[#eeff80] tabular-nums">
                {totalWithOwner.toLocaleString('es-MX')}
              </span>
            )}
          </button>

          {/* Exact GPS Toggle */}
          <button
            type="button"
            onClick={() => onFiltersChange({ gpsOnly: !filters.gpsOnly })}
            aria-pressed={Boolean(filters.gpsOnly)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
              filters.gpsOnly
                ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200 shadow-[0_0_14px_-4px_rgba(52,211,153,0.6)]'
                : 'border-slate-800/90 bg-[#090e16] text-slate-300 hover:border-emerald-500/40 hover:text-emerald-200'
            }`}
          >
            <Radar className="h-3.5 w-3.5 text-emerald-400" />
            <span>GPS</span>
            <span className="font-mono text-[10px] opacity-75 tabular-nums">
              {totalWithGps.toLocaleString('es-MX')}
            </span>
          </button>

          {/* Consolidated Commercial Universe Toggle (+403k -> 519k) */}
          {totalCommercialAvailable > 0 && (
            <button
              type="button"
              onClick={() =>
                onFiltersChange({ includeCommercial: !filters.includeCommercial })
              }
              aria-pressed={Boolean(filters.includeCommercial)}
              title="Incluir las 403,357 fichas adicionales del catálogo comercial consolidado"
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                filters.includeCommercial
                  ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200'
                  : 'border-slate-800/90 bg-[#090e16] text-slate-400 hover:border-cyan-500/40 hover:text-cyan-200'
              }`}
            >
              <Database className="h-3.5 w-3.5 text-cyan-400" />
              <span>
                {commercialStreaming
                  ? 'Cargando 519k…'
                  : filters.includeCommercial
                    ? `Universo ${totalUniverseCount.toLocaleString('es-MX')}`
                    : '+ Base 519k'}
              </span>
            </button>
          )}

          {/* Minimalist Sort Select */}
          <select
            id="filter-sort"
            aria-label="Ordenar resultados"
            value={filters.sort}
            onChange={(e) =>
              onFiltersChange({
                sort: e.target.value as SearchFilters['sort'],
              })
            }
            className="h-8 rounded-lg border border-slate-800/90 bg-[#090e16] px-2.5 text-xs text-slate-300 focus:border-teal-400/60 focus:outline-none"
          >
            <option value="priority">Orden: Relevancia</option>
            <option value="owner">Orden: Propietario 🤑</option>
            <option value="gps">Orden: GPS exacto</option>
            <option value="city">Orden: Ciudad (A–Z)</option>
            <option value="name">Orden: Nombre (A–Z)</option>
          </select>
        </div>
      </div>

      {/* Micro Luminescent Slogan Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <span className="slogan-pill-lumen">
          <span className="slogan-lumen-lime">
            pónganse a pikarle cara de vergas ⚡💸🚀
          </span>
        </span>
        <span className="slogan-pill-cyan">
          <span className="slogan-lumen-cyan">ya pegatis wey 🤑💵🔥</span>
        </span>
      </div>

      {/* Dedicated Conectores Panel (Always Accessible from Command Bar) */}
      {showConnectors && (
        <div className="surface-panel rounded-2xl p-4 space-y-3.5 border border-[#e4ff47]/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#e4ff47]">
                Conectores de Remesas, Padrones Oficiales e Integraciones
              </h3>
              <p className="text-[11px] text-slate-400">
                Activa cualquier red transmisora, padrón gubernamental o copia el conector MCP de Floot en 1 clic.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowConnectors(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label="Cerrar conectores"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            {/* Column 1: Remittance Connectors */}
            <div className="rounded-xl border border-slate-800/90 bg-[#070b11]/85 p-3">
              <div className="mb-2 text-[11px] font-semibold text-teal-300">
                Conectores de Remesas (1 clic)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Ria',
                  'Western Union',
                  'MoneyGram',
                  'Intermex',
                  'Barri',
                  'Viamericas',
                  'Maxi',
                  'DolEx',
                  'Sigue',
                  'CheckFreePay',
                ].map((net) => {
                  const active = filters.provider === net;
                  return (
                    <button
                      key={net}
                      type="button"
                      onClick={() =>
                        onFiltersChange({ provider: active ? '' : net })
                      }
                      className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-all ${
                        active
                          ? 'border-[#e4ff47] bg-[#184020] text-[#e9ff54] shadow-[0_0_12px_-2px_rgba(220,255,64,0.65)]'
                          : 'border-slate-800 bg-slate-900/90 text-slate-300 hover:border-teal-400/50 hover:text-white'
                      }`}
                    >
                      {net}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Column 2: Official State & Base Connectors */}
            <div className="rounded-xl border border-slate-800/90 bg-[#070b11]/85 p-3">
              <div className="mb-2 text-[11px] font-semibold text-cyan-300">
                Conectores de Padrones y Bases
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { label: 'Padrón NM (FID)', patch: { country: 'US', state: 'NM', scope: 'all' as const } },
                  { label: 'Padrón FL (OFR)', patch: { country: 'US', state: 'FL', scope: 'all' as const } },
                  { label: 'Padrón AR (ASD)', patch: { country: 'US', state: 'AR', scope: 'all' as const } },
                  { label: 'Base Drive + Maestra', patch: { origin: 'drive' as RecordOrigin } },
                  { label: 'Cruzadas (Base Viva)', patch: { origin: 'both' as RecordOrigin } },
                  { label: 'Base Comercial +403k', patch: { origin: 'commercial' as RecordOrigin, includeCommercial: true } },
                ].map((src) => (
                  <button
                    key={src.label}
                    type="button"
                    onClick={() => {
                      onFiltersChange(src.patch);
                      setShowConnectors(false);
                    }}
                    className="rounded-lg border border-slate-800 bg-slate-900/90 px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-cyan-400/60 hover:text-cyan-200"
                  >
                    {src.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Column 3: External MCP / Floot Connector */}
            <div className="rounded-xl border border-slate-800/90 bg-[#070b11]/85 p-3 flex flex-col justify-between gap-2">
              <div>
                <div className="text-[11px] font-semibold text-[#e4ff47]">
                  Conector Floot MCP (Streamable HTTP)
                </div>
                <p className="mt-1 font-mono text-[11px] text-cyan-300 break-all">
                  https://mcp.floot.com/mcp
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText('https://mcp.floot.com/mcp').catch(() => {});
                    setCopiedMcp(true);
                    window.setTimeout(() => setCopiedMcp(false), 2000);
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#e4ff47]/60 bg-[#184020]/80 px-2.5 text-[11px] font-semibold text-[#e9ff54] hover:bg-[#1e5229]"
                >
                  {copiedMcp ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedMcp ? 'URL Copiada' : 'Copiar MCP'}</span>
                </button>
                <a
                  href="https://floot.com"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-7 items-center rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-[11px] font-medium text-slate-200 hover:border-teal-400/60 hover:text-white"
                >
                  Abrir Floot ↗
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Active Secondary Filter Chips (only shown when active, keeping default UI ultra-clean) */}
      {(filters.state ||
        filters.provider ||
        filters.category ||
        (filters.origin && filters.origin !== 'all') ||
        filters.bounds ||
        filters.near) && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {filters.state && (
            <button
              type="button"
              onClick={() => onFiltersChange({ state: '' })}
              className="inline-flex items-center gap-1 rounded-md border border-teal-500/35 bg-teal-500/10 px-2 py-0.5 text-[11px] font-medium text-teal-200 hover:bg-teal-500/20"
            >
              <span>Estado: {filters.state}</span>
              <X className="h-3 w-3" />
            </button>
          )}
          {filters.provider && (
            <button
              type="button"
              onClick={() => onFiltersChange({ provider: '' })}
              className="inline-flex items-center gap-1 rounded-md border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 text-[11px] font-medium text-cyan-200 hover:bg-cyan-500/20"
            >
              <span>Red: {filters.provider}</span>
              <X className="h-3 w-3" />
            </button>
          )}
          {filters.category && (
            <button
              type="button"
              onClick={() => onFiltersChange({ category: '' })}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
            >
              <span>Giro: {filters.category}</span>
              <X className="h-3 w-3" />
            </button>
          )}
          {filters.origin && filters.origin !== 'all' && (
            <button
              type="button"
              onClick={() => onFiltersChange({ origin: 'all' })}
              className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20"
            >
              <span>Fuente: {getOriginDisplayLabel(filters.origin)}</span>
              <X className="h-3 w-3" />
            </button>
          )}
          {filters.bounds && (
            <button
              type="button"
              onClick={() => onFiltersChange({ bounds: null })}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20"
            >
              <span>Área del mapa activa</span>
              <X className="h-3 w-3" />
            </button>
          )}
          {filters.near && (
            <button
              type="button"
              onClick={() => onFiltersChange({ near: null })}
              className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/12 px-2 py-0.5 text-[11px] font-medium text-sky-200 hover:bg-sky-500/20"
            >
              <span>Radio {filters.near.radiusKm} km</span>
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {/* Collapsible Secondary Filters Drawer */}
      {showAdvancedFilters && (
        <div className="surface-panel grid grid-cols-1 gap-3 rounded-2xl p-4 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label
              htmlFor="filter-state"
              className="mb-1.5 block text-[11px] font-medium text-slate-400"
            >
              Estado / Provincia ({facets.states.length})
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
              className="h-9.5 w-full rounded-xl border border-slate-800 bg-[#070b11] px-3 text-xs text-slate-200 focus:border-teal-400/70 focus:outline-none"
            >
              <option value="">Todos los estados</option>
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
              className="mb-1.5 block text-[11px] font-medium text-slate-400"
            >
              Red de remesas / MSB
            </label>
            <select
              id="filter-provider"
              value={filters.provider}
              onChange={(e) => onFiltersChange({ provider: e.target.value })}
              className="h-9.5 w-full rounded-xl border border-slate-800 bg-[#070b11] px-3 text-xs text-slate-200 focus:border-teal-400/70 focus:outline-none"
            >
              <option value="">Todas las redes</option>
              {facets.providers.slice(0, 50).map((prov) => (
                <option key={prov.name} value={prov.name}>
                  {prov.name} ({prov.count.toLocaleString('es-MX')})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-category"
              className="mb-1.5 block text-[11px] font-medium text-slate-400"
            >
              Giro / Categoría
            </label>
            <select
              id="filter-category"
              value={filters.category}
              onChange={(e) => onFiltersChange({ category: e.target.value })}
              className="h-9.5 w-full rounded-xl border border-slate-800 bg-[#070b11] px-3 text-xs text-slate-200 focus:border-teal-400/70 focus:outline-none"
            >
              <option value="">Todas las categorías</option>
              {facets.categories.slice(0, 50).map((cat) => (
                <option key={cat.name} value={cat.name}>
                  {cat.name} ({cat.count.toLocaleString('es-MX')})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-origin"
              className="mb-1.5 block text-[11px] font-medium text-slate-400"
            >
              Fuente / Base Maestra
            </label>
            <select
              id="filter-origin"
              value={filters.origin || 'all'}
              onChange={(e) => {
                const val = e.target.value as 'all' | RecordOrigin;
                onFiltersChange({
                  origin: val,
                  ...(val === 'commercial' ? { includeCommercial: true } : {}),
                });
              }}
              className="h-9.5 w-full rounded-xl border border-slate-800 bg-[#070b11] px-3 text-xs text-slate-200 focus:border-teal-400/70 focus:outline-none"
            >
              <option value="all">Todas las fuentes consolidadas</option>
              <option value="both">Base Viva + Drive (Cruzadas)</option>
              <option value="drive">Base Maestra + Google Drive</option>
              <option value="github">Base Maestra GitHub</option>
              <option value="vercel">Base Viva ST</option>
              <option value="commercial">Base Comercial (+403k)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-status"
              className="mb-1.5 block text-[11px] font-medium text-slate-400"
            >
              Estado documental
            </label>
            <select
              id="filter-status"
              value={filters.status}
              onChange={(e) =>
                onFiltersChange({
                  status: e.target.value as SearchFilters['status'],
                })
              }
              className="h-9.5 w-full rounded-xl border border-slate-800 bg-[#070b11] px-3 text-xs text-slate-200 focus:border-teal-400/70 focus:outline-none"
            >
              <option value="all">Todos los registros</option>
              <option value="source_listed">Remesadora / MSB documentado</option>
              <option value="pending">En verificación operativa</option>
            </select>
          </div>
        </div>
      )}
    </section>
  );
};
