import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Crosshair,
  MapPin,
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
import type {
  DirectoryFacets,
  DirectoryRecord,
  PriorityStateConfig,
  SearchFilters,
} from '../types/directory';
import {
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

interface UnifiedSearchBarProps {
  filters: SearchFilters;
  onFiltersChange: (next: Partial<SearchFilters>) => void;
  onResetFilters: () => void;
  priorityStates: PriorityStateConfig[];
  facets: DirectoryFacets;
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

  const handleShareLink = useCallback(async () => {
    const shareUrl = window.location.href;
    const shareTitle = filters.query.trim()
      ? `ST Remesas · ${filters.query.trim()}`
      : 'ST Remesas · Buscador y Minimapa';

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        setLinkCopied(true);
        window.setTimeout(() => setLinkCopied(false), 2400);
        return;
      }
      if (navigator.share) {
        await navigator.share({
          title: shareTitle,
          url: shareUrl,
        });
      }
    } catch {
      // Ignore share cancellation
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
      // Ignore storage quota or private mode restrictions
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
          // Ignore storage restrictions
        }
        return next;
      });
    },
    []
  );

  const handleRemoveRecent = useCallback(
    (id: string, e?: React.MouseEvent) => {
      if (e) {
        e.stopPropagation();
      }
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
          // Ignore storage restrictions
        }
        return next;
      });
    },
    []
  );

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
        });
        onSelectRecord(entry.record);
      } else {
        onFiltersChange({
          query: entry.query,
          ...(entry.state !== undefined ? { state: entry.state } : {}),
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
        : 'Búsqueda en el directorio',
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
    Boolean(filters.state) ||
    Boolean(filters.provider) ||
    Boolean(filters.category) ||
    filters.status !== 'all' ||
    filters.scope !== 'priority';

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
    (quickMatches.length > 0 ||
      (mapsAvailable && (hasPlaceItems || filters.query.trim().length >= 3)));

  const showDropdown =
    dropdownOpen &&
    (matchingRecentSearches.length > 0 || hasQuerySuggestions);

  return (
    <section
      id="buscador"
      aria-label="Buscador personalizado de ST Remesas"
      className="rounded-2xl border border-slate-800/90 bg-[#0e141c] p-4 sm:p-5"
    >
      {/* Top row: Unified intelligent search input + primary actions */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div ref={containerRef} className="relative flex-1">
          <label htmlFor="st-unified-search" className="sr-only">
            Buscar negocio, dirección, ciudad, código postal, teléfono o zona en Google Maps
          </label>
          <div className="relative flex items-center">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 h-4 w-4 text-slate-400"
            />
            <input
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
                } else if (e.key === 'Enter') {
                  handleCommitTypedQuery();
                  setDropdownOpen(false);
                }
              }}
              placeholder="Busca negocio, ciudad, dirección, código postal, teléfono o zona en Google Maps…"
              className="h-11 w-full rounded-xl border border-slate-700/80 bg-[#090d12] pl-10 pr-10 text-sm text-slate-100 placeholder:text-slate-500 transition-colors focus:border-cyan-400/70 focus:outline-none focus:ring-2 focus:ring-cyan-400/20"
            />
            {filters.query && (
              <button
                type="button"
                aria-label="Limpiar búsqueda"
                onClick={() => {
                  onFiltersChange({ query: '' });
                  setHasPlaceItems(false);
                }}
                className="absolute right-2.5 flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Unified Autocomplete Dropdown: Recent Searches + ST Remesas + Google Places */}
          {showDropdown && (
            <div
              role="listbox"
              aria-label="Sugerencias de negocios y ubicaciones"
              className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 overflow-hidden rounded-xl border border-slate-700/90 bg-[#101720] shadow-2xl shadow-black/60"
            >
              {matchingRecentSearches.length > 0 && (
                <div className="border-b border-slate-800/90 p-2">
                  <div className="flex items-center justify-between px-2.5 py-1 text-xs font-medium text-slate-400">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-cyan-400" />
                      <span>Búsquedas y ubicaciones recientes</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleClearAllRecent}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-400 transition-colors hover:bg-slate-800 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Borrar historial</span>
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
                            <Store className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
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
                          aria-label={`Eliminar búsqueda reciente: ${item.label}`}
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

              {filters.query.trim().length >= 2 && quickMatches.length > 0 && (
                <div className="border-b border-slate-800/90 p-2">
                  <div className="px-2.5 py-1 text-xs font-medium text-slate-400">
                    Negocios en ST Remesas
                  </div>
                  <ul>
                    {quickMatches.slice(0, 4).map((rec) => (
                      <li key={rec.id}>
                        <button
                          type="button"
                          onClick={() => handleSelectRecordWithHistory(rec)}
                          className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-slate-800/80"
                        >
                          <Store className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium text-slate-100">
                              {rec.name}
                            </div>
                            <div className="truncate text-xs text-slate-400">
                              {rec.address}, {rec.city}, {rec.state} {rec.postal_code}
                            </div>
                          </div>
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

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRequestMyLocation}
            disabled={isLocatingUser}
            className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-700/80 bg-[#090d12] px-3.5 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-400/60 hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Crosshair className="h-3.5 w-3.5 text-cyan-400" />
            <span>{isLocatingUser ? 'Ubicando…' : 'Mi ubicación'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAdvancedFilters((prev) => !prev)}
            aria-expanded={showAdvancedFilters}
            className={`inline-flex h-11 items-center gap-2 rounded-xl border px-3.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showAdvancedFilters || activeAdvancedCount > 0
                ? 'border-cyan-400/50 bg-cyan-500/10 text-cyan-200'
                : 'border-slate-700/80 bg-[#090d12] text-slate-200 hover:border-slate-600'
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
            title="Copiar enlace directo a esta búsqueda para abrirlo en cualquier navegador"
            className={`inline-flex h-11 items-center gap-2 rounded-xl border px-3.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              linkCopied
                ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-700/80 bg-[#090d12] text-slate-200 hover:border-cyan-400/60 hover:text-white'
            }`}
          >
            {linkCopied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span>Enlace copiado</span>
              </>
            ) : (
              <>
                <Share2 className="h-3.5 w-3.5 text-cyan-400" />
                <span>Compartir</span>
              </>
            )}
          </button>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={onResetFilters}
              className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-slate-800 bg-transparent px-3 text-xs font-medium text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-100 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Limpiar</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Quick Access to Recent Searches (localStorage) */}
      {recentSearches.length > 0 && (
        <div
          aria-label="Historial de búsquedas recientes"
          className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-800/60 pt-2.5"
        >
          <span className="inline-flex items-center gap-1.5 pr-1 text-xs font-medium text-slate-400">
            <Clock className="h-3.5 w-3.5 text-cyan-400" />
            <span>Recientes:</span>
          </span>
          {recentSearches.map((item) => (
            <div
              key={item.id}
              className="inline-flex max-w-[240px] items-center rounded-lg border border-slate-800 bg-[#090d12] text-xs text-slate-300 transition-colors hover:border-slate-700"
            >
              <button
                type="button"
                onClick={() => handleApplyRecentEntry(item)}
                title={item.sublabel ? `${item.label} · ${item.sublabel}` : item.label}
                className="inline-flex min-w-0 items-center gap-1.5 px-2.5 py-1 text-left transition-colors hover:text-cyan-200"
              >
                {item.kind === 'place' ? (
                  <MapPin className="h-3 w-3 shrink-0 text-amber-400" />
                ) : item.kind === 'record' ? (
                  <Store className="h-3 w-3 shrink-0 text-cyan-400" />
                ) : (
                  <Search className="h-3 w-3 shrink-0 text-slate-400" />
                )}
                <span className="truncate font-medium">{item.label}</span>
              </button>
              <button
                type="button"
                aria-label={`Quitar búsqueda reciente: ${item.label}`}
                onClick={(e) => handleRemoveRecent(item.id, e)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-r-lg text-slate-500 transition-colors hover:bg-slate-800 hover:text-slate-200"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={handleClearAllRecent}
            className="ml-1 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-500 transition-colors hover:bg-slate-800/70 hover:text-slate-300"
          >
            <Trash2 className="h-3 w-3" />
            <span>Borrar</span>
          </button>
        </div>
      )}

      {/* Priority State Quick Selector (Interactive segmented tabs) */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-3.5">
        <div
          role="group"
          aria-label="Estados prioritarios de búsqueda"
          className="flex flex-wrap items-center gap-1 rounded-xl bg-[#090d12] p-1 border border-slate-800/80"
        >
          <button
            type="button"
            onClick={() => onFiltersChange({ scope: 'priority', state: '' })}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              filters.scope === 'priority' && !filters.state
                ? 'bg-cyan-500/20 text-cyan-200'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Prioritarios (4)
          </button>
          {priorityStates.map((st) => {
            const active = filters.state === st.code;
            return (
              <button
                key={st.code}
                type="button"
                onClick={() =>
                  onFiltersChange({ scope: 'priority', state: st.code })
                }
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-200'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {st.name}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => onFiltersChange({ scope: 'all', state: '' })}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              filters.scope === 'all' && !filters.state
                ? 'bg-cyan-500/20 text-cyan-200'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Todo el directorio
          </button>
        </div>

        {/* Inline Provider quick selector + Sort */}
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-initial">
            <label htmlFor="filter-provider-quick" className="text-xs text-slate-400 whitespace-nowrap shrink-0">
              Remesadora
            </label>
            <select
              id="filter-provider-quick"
              value={filters.provider}
              onChange={(e) => onFiltersChange({ provider: e.target.value })}
              className="h-9 min-w-0 flex-1 max-w-full sm:w-44 rounded-lg border border-slate-700/80 bg-[#090d12] px-2.5 text-xs text-slate-200 focus:border-cyan-400/70 focus:outline-none"
            >
              <option value="">Todas</option>
              {facets.providers.slice(0, 25).map((prov) => (
                <option key={prov.name} value={prov.name}>
                  {prov.name} ({prov.count})
                </option>
              ))}
            </select>
          </div>

          <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-initial">
            <label htmlFor="filter-sort" className="text-xs text-slate-400 whitespace-nowrap shrink-0">
              Orden
            </label>
            <select
              id="filter-sort"
              value={filters.sort}
              onChange={(e) =>
                onFiltersChange({
                  sort: e.target.value as SearchFilters['sort'],
                })
              }
              className="h-9 min-w-0 flex-1 max-w-full sm:w-40 rounded-lg border border-slate-700/80 bg-[#090d12] px-2.5 text-xs text-slate-200 focus:border-cyan-400/70 focus:outline-none"
            >
              <option value="priority">Prioridad operativa</option>
              <option value="city">Ciudad (A–Z)</option>
              <option value="name">Nombre (A–Z)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Collapsible Advanced Filters Row */}
      {showAdvancedFilters && (
        <div className="mt-3.5 grid grid-cols-1 gap-3 border-t border-slate-800/80 pt-3.5 sm:grid-cols-3">
          <div>
            <label
              htmlFor="filter-state"
              className="mb-1.5 block text-xs font-medium text-slate-400"
            >
              Estado (todos los disponibles)
            </label>
            <select
              id="filter-state"
              value={filters.state}
              onChange={(e) => {
                const code = e.target.value;
                const isPriority = priorityStates.some((p) => p.code === code);
                onFiltersChange({
                  state: code,
                  scope: code && !isPriority ? 'all' : filters.scope,
                });
              }}
              className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#090d12] px-3 text-xs text-slate-200 focus:border-cyan-400/70 focus:outline-none"
            >
              <option value="">Todos los estados</option>
              {facets.states.map((st) => (
                <option key={st.code} value={st.code}>
                  {st.code} ({st.count})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-category"
              className="mb-1.5 block text-xs font-medium text-slate-400"
            >
              Tipo de negocio
            </label>
            <select
              id="filter-category"
              value={filters.category}
              onChange={(e) => onFiltersChange({ category: e.target.value })}
              className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#090d12] px-3 text-xs text-slate-200 focus:border-cyan-400/70 focus:outline-none"
            >
              <option value="">Todos los giros</option>
              {facets.categories.map((cat) => (
                <option key={cat.name} value={cat.name}>
                  {cat.name} ({cat.count})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-status"
              className="mb-1.5 block text-xs font-medium text-slate-400"
            >
              Evidencia de remesas
            </label>
            <select
              id="filter-status"
              value={filters.status}
              onChange={(e) =>
                onFiltersChange({
                  status: e.target.value as SearchFilters['status'],
                })
              }
              className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#090d12] px-3 text-xs text-slate-200 focus:border-cyan-400/70 focus:outline-none"
            >
              <option value="all">Todos los registros</option>
              <option value="source_listed">En el listado aportado</option>
              <option value="pending">Servicio por confirmar</option>
            </select>
          </div>
        </div>
      )}
    </section>
  );
};
