import type {
  DirectoryFacets,
  DirectoryMetadata,
  DirectoryRecord,
  DirectoryStats,
  MapPoint,
  RecordOrigin,
  ResolvedLocation,
  SearchApiResponse,
  SearchFilters,
  TopCityEntry,
} from '../types/directory';
import {
  buildFullAddress,
  cleanStreetForGeocode,
  cleanString,
  DEFAULT_PRIORITY_STATES,
  filterAndSortIndexedRecords,
  getCountryDisplayName,
  getOriginDisplayLabel,
  getRecordProviders,
  getStateDisplayName,
  indexRecord,
  mergeProfileUrl,
  normalizeText,
  parseValidCoords,
  type IndexedRecord,
} from '../utils/directoryLogic';

type BackendMode = 'unknown' | 'api' | 'static';
let backendMode: BackendMode = 'unknown';
let modeDetectPromise: Promise<BackendMode> | null = null;

export const PUBLIC_DATA_CDN_BASE =
  'https://stokertransfer1126-design.github.io/st.remesas.marquetas/data';
let resolvedDataBaseUrl: string | null = null;

async function fetchDatasetJson<T>(relativePath: string): Promise<T | null> {
  const candidates = resolvedDataBaseUrl
    ? [resolvedDataBaseUrl]
    : ['./data', PUBLIC_DATA_CDN_BASE];

  for (const base of candidates) {
    try {
      const res = await fetch(`${base}/${relativePath}`);
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && !ct.includes('text/html')) {
        resolvedDataBaseUrl = base;
        return (await res.json()) as T;
      }
    } catch {
      // try fallback CDN
    }
  }
  return null;
}

interface CoreRecordsPayload {
  version?: number;
  generated_at?: string;
  stats?: {
    sources_integrated?: number;
    raw_rows_scanned?: number;
    total_with_owner?: number;
    total_unified_curated?: number;
    total_commercial?: number;
    total_all_records?: number;
  };
  rows?: unknown[][];
}

interface DriveRecordsPayload {
  version?: number;
  generated_at?: string;
  stats?: {
    raw_rows_scanned?: number;
    sources_integrated?: number;
  };
  rows?: unknown[][];
}

interface DriveShardPayload {
  bucket?: string;
  count?: number;
  rows?: unknown[][];
}

interface DriveManifestPayload {
  generated_at?: string;
  shard_count?: number;
  shards?: Record<string, { file?: string; count?: number } | number>;
  top_cities?: Array<[string, string, string, number]>;
}

interface CommercialManifestPayload {
  version?: number;
  generated_at?: string;
  total?: number;
  shards?: Record<string, { count: number; files: string[] }>;
}

export interface StaticHydrationStatus {
  mode: BackendMode;
  shardsLoaded: number;
  shardsTotal: number;
  loadedCount: number;
  complete: boolean;
  commercialStreaming?: boolean;
  commercialFilesLoaded?: number;
  commercialFilesTotal?: number;
}

interface StaticStore {
  recordsById: Map<string, DirectoryRecord>;
  indexed: IndexedRecord[];
  facets: DirectoryFacets;
  stats: DirectoryStats;
  topCities: TopCityEntry[];
  metadata: DirectoryMetadata;
  totalPriority: number;
  syncedAt: string;
  sourceUrl: string;
  manifestBuckets: string[];
  loadedBuckets: Set<string>;
  inFlightBuckets: Map<string, Promise<void>>;
  backgroundStarted: boolean;
  allShardsComplete: boolean;
  commercialManifest: CommercialManifestPayload | null;
  commercialTotalFiles: number;
  loadedCommercialFiles: Set<string>;
  inFlightCommercialFiles: Map<string, Promise<void>>;
  commercialStreamStarted: boolean;
  totalCommercialLoaded: number;
}

let staticStore: StaticStore | null = null;
let staticInitPromise: Promise<StaticStore> | null = null;
const geocodeClientCache = new Map<string, ResolvedLocation>();
const GEO_LRU_KEY = 'st_marquetas_geo_lru_v1';
const MAX_GEO_LRU_ITEMS = 500;
const GEO_LRU_TTL_MS = 1000 * 60 * 60 * 24 * 7;
let geoLruHydrated = false;
let geoFlushScheduled = false;
const inflightGeocodeRequests = new Map<
  string,
  Promise<{ location?: ResolvedLocation; error?: string; quotaExceeded?: boolean }>
>();
let lastNominatimCallAt = 0;
let nominatimQueue: Promise<unknown> = Promise.resolve();

function hydrateGeoLruCache(): void {
  if (geoLruHydrated || typeof window === 'undefined' || !window.localStorage) return;
  geoLruHydrated = true;
  try {
    const raw = window.localStorage.getItem(GEO_LRU_KEY);
    if (!raw) return;
    const entries = JSON.parse(raw);
    const now = Date.now();
    if (Array.isArray(entries)) {
      for (const [k, loc] of entries) {
        if (
          typeof k === 'string' &&
          loc &&
          typeof loc === 'object' &&
          now - Number(loc.resolvedAt || 0) < GEO_LRU_TTL_MS &&
          parseValidCoords(loc.lat, loc.lng)
        ) {
          geocodeClientCache.set(k, loc as ResolvedLocation);
        }
      }
    }
  } catch {
    // ignore storage errors
  }
}

function getCachedGeocode(id: string): ResolvedLocation | undefined {
  hydrateGeoLruCache();
  const entry = geocodeClientCache.get(id);
  if (!entry) return undefined;
  if (Date.now() - Number(entry.resolvedAt || 0) >= GEO_LRU_TTL_MS) {
    geocodeClientCache.delete(id);
    return undefined;
  }
  geocodeClientCache.delete(id);
  geocodeClientCache.set(id, entry);
  return entry;
}

function saveCachedGeocode(id: string, loc: ResolvedLocation): void {
  hydrateGeoLruCache();
  if (geocodeClientCache.has(id)) geocodeClientCache.delete(id);
  geocodeClientCache.set(id, loc);
  while (geocodeClientCache.size > MAX_GEO_LRU_ITEMS) {
    const oldest = geocodeClientCache.keys().next().value;
    if (!oldest) break;
    geocodeClientCache.delete(oldest);
  }
  if (typeof window === 'undefined' || !window.localStorage || geoFlushScheduled) return;
  geoFlushScheduled = true;
  const persist = () => {
    geoFlushScheduled = false;
    try {
      window.localStorage.setItem(
        GEO_LRU_KEY,
        JSON.stringify([...geocodeClientCache.entries()])
      );
    } catch {
      try {
        const half = [...geocodeClientCache.entries()].slice(
          -Math.floor(MAX_GEO_LRU_ITEMS / 2)
        );
        window.localStorage.setItem(GEO_LRU_KEY, JSON.stringify(half));
      } catch {
        // ignore quota errors
      }
    }
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(persist, { timeout: 1200 });
  } else {
    window.setTimeout(persist, 450);
  }
}

function scheduleNominatim<T>(fn: () => Promise<T>): Promise<T> {
  const task = nominatimQueue.then(async () => {
    const wait = Math.max(0, 1080 - (Date.now() - lastNominatimCallAt));
    if (wait > 0) {
      await new Promise((r) => setTimeout(r, wait));
    }
    lastNominatimCallAt = Date.now();
    return fn();
  });
  nominatimQueue = task.catch(() => {});
  return task;
}

const progressListeners = new Set<(status: StaticHydrationStatus) => void>();

function buildHydrationPayload(store: StaticStore): StaticHydrationStatus {
  return {
    mode: backendMode,
    shardsLoaded: store.loadedBuckets.size,
    shardsTotal: store.manifestBuckets.length,
    loadedCount: store.indexed.length,
    complete: store.allShardsComplete,
    commercialStreaming:
      store.commercialStreamStarted &&
      store.loadedCommercialFiles.size < store.commercialTotalFiles,
    commercialFilesLoaded: store.loadedCommercialFiles.size,
    commercialFilesTotal: store.commercialTotalFiles,
  };
}

export function subscribeStaticHydration(
  listener: (status: StaticHydrationStatus) => void
): () => void {
  progressListeners.add(listener);
  if (staticStore) {
    listener(buildHydrationPayload(staticStore));
  }
  return () => {
    progressListeners.delete(listener);
  };
}

function emitProgress() {
  if (!staticStore) return;
  const payload = buildHydrationPayload(staticStore);
  for (const fn of progressListeners) {
    try {
      fn(payload);
    } catch {
      // ignore subscriber errors
    }
  }
}

async function detectBackendMode(): Promise<BackendMode> {
  if (backendMode !== 'unknown') return backendMode;
  if (modeDetectPromise) return modeDetectPromise;

  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    if (
      host.endsWith('.github.io') ||
      host.endsWith('.vercel.app') ||
      host.endsWith('.floot.app')
    ) {
      backendMode = 'static';
      return 'static';
    }
  }

  modeDetectPromise = (async () => {
    try {
      const res = await fetch('/api/maps/config', {
        signal: AbortSignal.timeout(900),
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        backendMode = 'api';
        return 'api';
      }
    } catch {
      // Static mode (GitHub Pages / Vercel / static bundle)
    }
    backendMode = 'static';
    return 'static';
  })();

  return modeDetectPromise;
}

function coreRowToDirectoryRecord(row: unknown[]): DirectoryRecord | null {
  if (!Array.isArray(row) || row.length < 5) return null;
  const id = cleanString(row[0]);
  if (!id) return null;

  const country = cleanString(row[1]).toUpperCase() || 'US';
  const state = cleanString(row[2]).toUpperCase();
  const city = cleanString(row[3]);
  const name = cleanString(row[4]);
  const address = cleanString(row[5]);
  const postalCode = cleanString(row[6]);
  const phone = cleanString(row[7]);
  const rawCategory = cleanString(row[8]);
  const rawProviders = Array.isArray(row[9])
    ? row[9].map(cleanString).filter(Boolean)
    : [];
  const owner = cleanString(row[10]);
  const srcTag = cleanString(row[11]);
  const coords = parseValidCoords(row[12], row[13]);
  const website = cleanString(row[14]);
  const rawOrigin = cleanString(row[15]) as RecordOrigin;
  const evidenceUrl = cleanString(row[16]);
  const qaStatus = cleanString(row[17]);

  const origin: RecordOrigin =
    rawOrigin === 'both' || rawOrigin === 'drive' || rawOrigin === 'github'
      ? rawOrigin
      : 'vercel';

  const profiles = website ? mergeProfileUrl(undefined, website) : undefined;
  const remittanceStatus =
    qaStatus === 'source_listed' ||
    (rawProviders.length > 0 && rawProviders.some((p) => !/por confirmar/i.test(p)))
      ? 'source_listed'
      : 'pending';

  return {
    id,
    name: name || 'Comercio sin nombre',
    address,
    city,
    state,
    postal_code: postalCode,
    country,
    phone: phone || undefined,
    category: rawCategory || 'Agente de remesas',
    providers: rawProviders,
    remittance_status: remittanceStatus,
    owner: owner || undefined,
    website: website || undefined,
    profiles,
    origin,
    origin_label: getOriginDisplayLabel(origin),
    drive_source: srcTag || 'Base_Maestra_ST',
    archive_tier: 0,
    qa_status: qaStatus || undefined,
    evidence_url: evidenceUrl || undefined,
    lat: coords?.lat,
    lng: coords?.lng,
    has_gps: Boolean(coords),
  };
}

function rowToDirectoryRecord(
  row: unknown[],
  archiveTier: 1 | 2 | 3,
  forcedOrigin?: RecordOrigin
): DirectoryRecord | null {
  if (!Array.isArray(row) || row.length < 5) return null;
  const id = cleanString(row[0]);
  if (!id) return null;

  const country = cleanString(row[1]).toUpperCase() || 'US';
  const state = cleanString(row[2]).toUpperCase();
  const city = cleanString(row[3]);
  const name = cleanString(row[4]);
  const address = cleanString(row[5]);
  const postalCode = cleanString(row[6]);
  const phone = cleanString(row[7]);
  const rawCategory = cleanString(row[8]);
  const rawProviders = Array.isArray(row[9])
    ? row[9].map(cleanString).filter(Boolean)
    : [];
  const owner = cleanString(row[10]);
  const srcTag = cleanString(row[11]);
  const coords = parseValidCoords(row[12], row[13]);
  const website = cleanString(row[14]);

  const isGithub = /github/i.test(srcTag);
  const origin: RecordOrigin = forcedOrigin || (isGithub ? 'github' : 'drive');
  const profiles = website ? mergeProfileUrl(undefined, website) : undefined;
  const remittanceStatus =
    rawProviders.length > 0 &&
    rawProviders.some((p) => !/por confirmar/i.test(p))
      ? 'source_listed'
      : 'pending';

  return {
    id,
    name: name || 'Comercio sin nombre',
    address,
    city,
    state,
    postal_code: postalCode,
    country,
    phone: phone || undefined,
    category:
      rawCategory ||
      (origin === 'commercial'
        ? 'Comercio regional'
        : isGithub
          ? 'Base Maestra GitHub'
          : 'Registro Google Drive'),
    providers: rawProviders,
    remittance_status: remittanceStatus,
    owner: owner || undefined,
    website: website || undefined,
    profiles,
    origin,
    origin_label: getOriginDisplayLabel(origin),
    drive_source:
      srcTag ||
      (origin === 'commercial'
        ? 'Base_Comercial_417k'
        : isGithub
          ? 'GitHub_Base_Maestra'
          : 'Google_Drive'),
    archive_tier: archiveTier,
    lat: coords?.lat,
    lng: coords?.lng,
    has_gps: Boolean(coords),
  };
}

function computeFacetsAndStats(
  store: StaticStore,
  rawRowsScanned: number,
  sourcesIntegrated: number,
  generatedAt: string
) {
  const priorityCodes = new Set(DEFAULT_PRIORITY_STATES.map((s) => s.code));
  const countryCounts = new Map<string, number>();
  const stateCounts = new Map<string, number>();
  const providerCounts = new Map<string, number>();
  const categoryCounts = new Map<string, number>();
  const originCounts = new Map<RecordOrigin, number>();

  let totalPriority = 0;
  let totalWithGps = 0;
  let totalWithPhone = 0;
  let totalWithOwner = 0;
  let totalEnriched = 0;
  let totalVercel = 0;
  let totalDriveExclusive = 0;
  let totalGithubExclusive = 0;

  for (const item of store.indexed) {
    if (priorityCodes.has(item.normalizedState)) totalPriority += 1;
    if (item.hasGps) totalWithGps += 1;
    if (item.phoneBlob.length >= 7) totalWithPhone += 1;
    if (item.hasOwner) totalWithOwner += 1;

    const origin = item.normalizedOrigin;
    originCounts.set(origin, (originCounts.get(origin) || 0) + 1);
    if (origin === 'both') {
      totalEnriched += 1;
      totalVercel += 1;
    } else if (origin === 'vercel') {
      totalVercel += 1;
    } else if (origin === 'github') {
      totalGithubExclusive += 1;
    } else if (origin === 'drive') {
      totalDriveExclusive += 1;
    }

    countryCounts.set(
      item.normalizedCountry,
      (countryCounts.get(item.normalizedCountry) || 0) + 1
    );
    if (item.normalizedState && item.normalizedState !== 'XX') {
      stateCounts.set(
        item.normalizedState,
        (stateCounts.get(item.normalizedState) || 0) + 1
      );
    }
    if (item.normalizedCategory) {
      categoryCounts.set(
        item.normalizedCategory,
        (categoryCounts.get(item.normalizedCategory) || 0) + 1
      );
    }
    for (const prov of item.normalizedProviders) {
      providerCounts.set(prov, (providerCounts.get(prov) || 0) + 1);
    }
  }

  const originOrder: RecordOrigin[] = [
    'both',
    'drive',
    'github',
    'vercel',
    'commercial',
  ];

  store.totalPriority = totalPriority;
  store.facets = {
    countries: [...countryCounts.entries()]
      .map(([code, count]) => ({ code, name: getCountryDisplayName(code), count }))
      .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)),
    states: [...stateCounts.entries()]
      .map(([code, count]) => ({ code, name: getStateDisplayName(code), count }))
      .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)),
    providers: [...providerCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es')),
    categories: [...categoryCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es')),
    origins: originOrder
      .filter((code) => (originCounts.get(code) || 0) > 0)
      .map((code) => ({
        code,
        label: getOriginDisplayLabel(code),
        count: originCounts.get(code) || 0,
      })),
  };

  store.stats = {
    totalAll: store.indexed.length,
    totalPriority,
    totalWithGps,
    totalWithPhone,
    totalEnriched,
    totalVercel,
    totalDriveExclusive,
    totalGithubExclusive,
    sourcesIntegrated,
    rawRowsScanned,
    shardCount: store.manifestBuckets.length,
    generatedAt,
    totalWithOwner,
    totalCommercialAvailable: store.commercialManifest?.total ?? 0,
    totalCommercialLoaded: store.totalCommercialLoaded,
  };
}

async function loadShardBucket(
  store: StaticStore,
  bucket: string,
  meta: { rawRows: number; sources: number; genAt: string },
  recomputeAfter = false
): Promise<void> {
  if (store.loadedBuckets.has(bucket)) return;
  const existing = store.inFlightBuckets.get(bucket);
  if (existing) return existing;

  const task = (async () => {
    try {
      const shard = await fetchDatasetJson<DriveShardPayload>(
        `drive-shards/${encodeURIComponent(bucket)}.json`
      );
      if (!shard) return;
      if (Array.isArray(shard.rows)) {
        for (const row of shard.rows) {
          const rec = rowToDirectoryRecord(row, 2);
          if (!rec || store.recordsById.has(rec.id)) continue;
          store.recordsById.set(rec.id, rec);
          store.indexed.push(indexRecord(rec));
        }
      }
      store.loadedBuckets.add(bucket);
      if (store.loadedBuckets.size >= store.manifestBuckets.length) {
        store.allShardsComplete = true;
      }
      if (recomputeAfter) {
        computeFacetsAndStats(store, meta.rawRows, meta.sources, meta.genAt);
      }
    } catch {
      store.loadedBuckets.add(bucket);
    } finally {
      store.inFlightBuckets.delete(bucket);
    }
  })();

  store.inFlightBuckets.set(bucket, task);
  return task;
}

async function loadCommercialShardFile(
  store: StaticStore,
  fileName: string,
  recomputeAfter = false
): Promise<void> {
  if (store.loadedCommercialFiles.has(fileName)) return;
  const existing = store.inFlightCommercialFiles.get(fileName);
  if (existing) return existing;

  const task = (async () => {
    try {
      const shard = await fetchDatasetJson<DriveShardPayload>(
        `commercial/${encodeURIComponent(fileName)}`
      );
      if (!shard) return;
      if (Array.isArray(shard.rows)) {
        for (const row of shard.rows) {
          const rec = rowToDirectoryRecord(row, 3, 'commercial');
          if (!rec || store.recordsById.has(rec.id)) continue;
          store.recordsById.set(rec.id, rec);
          store.indexed.push(indexRecord(rec));
          store.totalCommercialLoaded += 1;
        }
      }
      store.loadedCommercialFiles.add(fileName);
      if (recomputeAfter) {
        computeFacetsAndStats(
          store,
          store.stats.rawRowsScanned,
          store.stats.sourcesIntegrated,
          store.stats.generatedAt
        );
      }
    } catch {
      store.loadedCommercialFiles.add(fileName);
    } finally {
      store.inFlightCommercialFiles.delete(fileName);
    }
  })();

  store.inFlightCommercialFiles.set(fileName, task);
  return task;
}

async function ensureCommercialLoadedForFilters(
  store: StaticStore,
  filters: SearchFilters
) {
  const needsCommercial = Boolean(
    filters.includeCommercial || filters.origin === 'commercial'
  );
  if (!needsCommercial || !store.commercialManifest?.shards) return;

  const targetCountry = cleanString(filters.country).toUpperCase();
  const targetState = cleanString(filters.state).toUpperCase();

  const matchingFiles: string[] = [];
  const allFiles: string[] = [];
  for (const [bucket, info] of Object.entries(store.commercialManifest.shards)) {
    for (const f of info.files || []) {
      if (!store.loadedCommercialFiles.has(f)) {
        allFiles.push(f);
        if (
          (targetState && bucket.endsWith(`-${targetState}`)) ||
          (!targetState && targetCountry && bucket.startsWith(`${targetCountry}-`))
        ) {
          matchingFiles.push(f);
        }
      }
    }
  }

  // Load targeted regional commercial files immediately if bounded (<= 8 files)
  if (matchingFiles.length > 0 && matchingFiles.length <= 8) {
    await Promise.all(matchingFiles.map((f) => loadCommercialShardFile(store, f, false)));
    computeFacetsAndStats(
      store,
      store.stats.rawRowsScanned,
      store.stats.sourcesIntegrated,
      store.stats.generatedAt
    );
    emitProgress();
    return;
  }

  // Otherwise stream all remaining commercial files smoothly in background batches
  if (!store.commercialStreamStarted && allFiles.length > 0) {
    store.commercialStreamStarted = true;
    emitProgress();
    void (async () => {
      const batchSize = 4;
      for (let i = 0; i < allFiles.length; i += batchSize) {
        const slice = allFiles.slice(i, i + batchSize);
        await Promise.all(
          slice.map((fileName) => loadCommercialShardFile(store, fileName, false))
        );
        computeFacetsAndStats(
          store,
          store.stats.rawRowsScanned,
          store.stats.sourcesIntegrated,
          store.stats.generatedAt
        );
        emitProgress();
        await new Promise((resolve) => window.setTimeout(resolve, 24));
      }
      emitProgress();
    })();
  }
}

async function initStaticStore(forceRefresh = false): Promise<StaticStore> {
  if (!forceRefresh && staticStore) return staticStore;
  if (!forceRefresh && staticInitPromise) return staticInitPromise;

  staticInitPromise = (async () => {
    const [coreData, driveRecordsData, driveManifest, commercialManifest] =
      await Promise.all([
        fetchDatasetJson<CoreRecordsPayload>('core-records.json'),
        fetchDatasetJson<DriveRecordsPayload>('drive-records.json'),
        fetchDatasetJson<DriveManifestPayload>('drive-shards/manifest.json'),
        fetchDatasetJson<CommercialManifestPayload>('commercial/manifest.json'),
      ]);

    const recordsById = new Map<string, DirectoryRecord>();
    const indexed: IndexedRecord[] = [];

    if (coreData && Array.isArray(coreData.rows)) {
      for (const row of coreData.rows) {
        const rec = coreRowToDirectoryRecord(row);
        if (!rec || recordsById.has(rec.id)) continue;
        recordsById.set(rec.id, rec);
        indexed.push(indexRecord(rec));
      }
    }

    if (driveRecordsData && Array.isArray(driveRecordsData.rows)) {
      for (const row of driveRecordsData.rows) {
        const rec = rowToDirectoryRecord(row, 1);
        if (!rec || recordsById.has(rec.id)) continue;
        recordsById.set(rec.id, rec);
        indexed.push(indexRecord(rec));
      }
    }

    const manifestBuckets = driveManifest?.shards
      ? Object.keys(driveManifest.shards)
      : [];

    let commercialTotalFiles = 0;
    if (commercialManifest?.shards) {
      for (const info of Object.values(commercialManifest.shards)) {
        commercialTotalFiles += (info.files || []).length;
      }
    }

    const topCities: TopCityEntry[] = (driveManifest?.top_cities || [])
      .filter(
        (entry) =>
          Array.isArray(entry) &&
          entry.length >= 4 &&
          entry[0] &&
          cleanString(entry[1]).toUpperCase() !== 'XX'
      )
      .map(([city, state, country, count]) => ({
        city: cleanString(city),
        state: cleanString(state).toUpperCase(),
        country: cleanString(country).toUpperCase() || 'US',
        count: Number(count) || 0,
      }));

    const rawRows = coreData?.stats?.raw_rows_scanned ?? 812465;
    const sources = coreData?.stats?.sources_integrated ?? 55;
    const genAt =
      coreData?.generated_at ||
      driveManifest?.generated_at ||
      new Date().toISOString().split('T')[0];

    const store: StaticStore = {
      recordsById,
      indexed,
      facets: { countries: [], states: [], providers: [], categories: [], origins: [] },
      stats: {
        totalAll: indexed.length,
        totalPriority: 0,
        totalWithGps: 0,
        totalEnriched: 0,
        totalVercel: 0,
        totalDriveExclusive: 0,
        totalGithubExclusive: 0,
        sourcesIntegrated: sources,
        rawRowsScanned: rawRows,
        shardCount: manifestBuckets.length,
        generatedAt: genAt,
        totalWithOwner: 0,
        totalCommercialAvailable: commercialManifest?.total ?? 0,
        totalCommercialLoaded: 0,
      },
      topCities,
      metadata: {
        updated_at: genAt,
        description:
          'Base Maestra Consolidada ST Remesas Ultra v7: Base Viva + Base Maestra Auditada + FinCEN/FINTRAC/SAM + Google Drive + Catálogo Comercial.',
        source_notes: [
          `Consolidación Maestra Ultra v7: ${rawRows.toLocaleString('es-MX')} filas crudas auditadas y deduplicadas en ${sources} fuentes documentales y ${manifestBuckets.length} shards estatales.`,
          `Catálogo comercial expandible bajo demanda: +${(commercialManifest?.total ?? 0).toLocaleString('es-MX')} comercios regionales verificables.`,
        ],
      },
      totalPriority: 0,
      syncedAt: new Date().toISOString(),
      sourceUrl: './data/core-records.json',
      manifestBuckets,
      loadedBuckets: new Set<string>(),
      inFlightBuckets: new Map<string, Promise<void>>(),
      backgroundStarted: false,
      allShardsComplete: manifestBuckets.length === 0,
      commercialManifest,
      commercialTotalFiles,
      loadedCommercialFiles: new Set<string>(),
      inFlightCommercialFiles: new Map<string, Promise<void>>(),
      commercialStreamStarted: false,
      totalCommercialLoaded: 0,
    };

    computeFacetsAndStats(store, rawRows, sources, genAt);
    staticStore = store;
    staticInitPromise = null;
    emitProgress();

    if (!store.backgroundStarted && manifestBuckets.length > 0) {
      store.backgroundStarted = true;
      void (async () => {
        // Let Google Maps tiles and initial UI paint smoothly before streaming secondary shards
        await new Promise((resolve) => window.setTimeout(resolve, 1800));

        const priorityBuckets = [
          'US-NC',
          'US-CA',
          'US-FL',
          'US-GA',
          'US-TX',
          'US-NY',
          'CA-ON',
          'CA-QC',
          'MX-BCN',
          'MX-NLE',
          'PR-PR',
        ];
        const ordered = [
          ...priorityBuckets.filter((b) => manifestBuckets.includes(b)),
          ...manifestBuckets.filter((b) => !priorityBuckets.includes(b)),
        ];

        const batchSize = 3;
        let shardsSinceRecompute = 0;
        for (let i = 0; i < ordered.length; i += batchSize) {
          const slice = ordered.slice(i, i + batchSize);
          await Promise.all(
            slice.map((bucket) =>
              loadShardBucket(store, bucket, { rawRows, sources, genAt }, false)
            )
          );
          shardsSinceRecompute += slice.length;
          if (shardsSinceRecompute >= 24) {
            shardsSinceRecompute = 0;
            computeFacetsAndStats(store, rawRows, sources, genAt);
            emitProgress();
          }
          await new Promise((resolve) => window.setTimeout(resolve, 140));
        }
        store.allShardsComplete = true;
        computeFacetsAndStats(store, rawRows, sources, genAt);
        emitProgress();
      })();
    }

    return store;
  })();

  return staticInitPromise;
}

async function ensureRelevantShardsLoaded(
  store: StaticStore,
  filters: SearchFilters
) {
  if (!store.allShardsComplete) {
    const meta = {
      rawRows: store.stats.rawRowsScanned,
      sources: store.stats.sourcesIntegrated,
      genAt: store.stats.generatedAt,
    };
    const targetBuckets: string[] = [];

    if (filters.state) {
      for (const b of store.manifestBuckets) {
        if (b.endsWith(`-${filters.state}`) && !store.loadedBuckets.has(b)) {
          targetBuckets.push(b);
        }
      }
    } else if (filters.country) {
      for (const b of store.manifestBuckets) {
        if (b.startsWith(`${filters.country}-`) && !store.loadedBuckets.has(b)) {
          targetBuckets.push(b);
        }
      }
    }

    if (targetBuckets.length > 0 && targetBuckets.length <= 16) {
      await Promise.all(
        targetBuckets.map((b) => loadShardBucket(store, b, meta, false))
      );
      computeFacetsAndStats(store, meta.rawRows, meta.sources, meta.genAt);
      emitProgress();
    }
  }

  await ensureCommercialLoadedForFilters(store, filters);
}

function buildQueryParamsFromFilters(
  activeFilters: SearchFilters,
  extra?: Record<string, string>
): URLSearchParams {
  const params = new URLSearchParams({
    q: activeFilters.query.trim(),
    scope: activeFilters.scope,
    country: activeFilters.country || '',
    state: activeFilters.state,
    provider: activeFilters.provider,
    category: activeFilters.category,
    status: activeFilters.status,
    origin: activeFilters.origin || 'all',
    gpsOnly: activeFilters.gpsOnly ? 'true' : 'false',
    ownersOnly: activeFilters.ownersOnly ? 'true' : 'false',
    includeCommercial: activeFilters.includeCommercial ? 'true' : 'false',
    sort: activeFilters.sort,
    ...extra,
  });

  if (activeFilters.bounds) {
    const { south, west, north, east } = activeFilters.bounds;
    params.set(
      'bounds',
      `${south.toFixed(5)},${west.toFixed(5)},${north.toFixed(5)},${east.toFixed(5)}`
    );
  }
  if (activeFilters.near) {
    const { lat, lng, radiusKm } = activeFilters.near;
    params.set('near', `${lat.toFixed(5)},${lng.toFixed(5)},${radiusKm}`);
  }
  return params;
}

export async function fetchMapsApiKey(): Promise<string> {
  const mode = await detectBackendMode();
  if (mode !== 'api') return '';
  try {
    const res = await fetch('/api/maps/config');
    if (!res.ok) return '';
    const data = (await res.json()) as { apiKey?: string };
    return data.apiKey || '';
  } catch {
    return '';
  }
}

export async function searchDirectory(
  filters: SearchFilters,
  page: number,
  pageSize: number
): Promise<SearchApiResponse> {
  const mode = await detectBackendMode();
  if (mode === 'api') {
    const params = buildQueryParamsFromFilters(filters, {
      page: String(page),
      limit: String(pageSize),
    });
    const res = await fetch(`/api/st-remesas/search?${params.toString()}`);
    if (!res.ok) throw new Error(`Error del directorio (${res.status})`);
    return (await res.json()) as SearchApiResponse;
  }

  const store = await initStaticStore();
  await ensureRelevantShardsLoaded(store, filters);

  const filtered = filterAndSortIndexedRecords(
    store.indexed,
    filters,
    DEFAULT_PRIORITY_STATES
  );
  const total = filtered.length;
  const totalWithGps = filtered.reduce((acc, r) => acc + (r.has_gps ? 1 : 0), 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize;

  return {
    items: filtered.slice(start, start + pageSize),
    total,
    totalPriority: store.totalPriority,
    totalAll: store.indexed.length,
    totalWithGps,
    page: safePage,
    pageSize,
    totalPages,
    facets: store.facets,
    stats: store.stats,
    topCities: store.topCities.slice(0, 30),
    priorityStates: DEFAULT_PRIORITY_STATES,
    metadata: store.metadata,
    syncedAt: store.syncedAt,
    sourceUrl: store.sourceUrl,
  };
}

export async function fetchMapPoints(
  filters: SearchFilters,
  limit = 650
): Promise<{ points: MapPoint[]; totalGpsMatching: number; sampled: boolean }> {
  const mode = await detectBackendMode();
  if (mode === 'api') {
    const params = buildQueryParamsFromFilters(filters, { limit: String(limit) });
    const res = await fetch(`/api/st-remesas/map-points?${params.toString()}`);
    if (!res.ok) return { points: [], totalGpsMatching: 0, sampled: false };
    return (await res.json()) as {
      points: MapPoint[];
      totalGpsMatching: number;
      sampled: boolean;
    };
  }

  const store = await initStaticStore();
  await ensureRelevantShardsLoaded(store, filters);

  const filtered = filterAndSortIndexedRecords(
    store.indexed,
    { ...filters, gpsOnly: true },
    DEFAULT_PRIORITY_STATES
  );

  const points: MapPoint[] = [];
  const step = filtered.length > limit ? filtered.length / limit : 1;
  for (let i = 0; i < Math.min(filtered.length, limit); i++) {
    const rec = filtered[Math.floor(i * step)];
    if (!rec || rec.lat == null || rec.lng == null) continue;
    points.push({
      id: rec.id,
      name: rec.name,
      address: rec.address,
      city: rec.city,
      state: rec.state,
      postal_code: rec.postal_code,
      country: rec.country,
      lat: rec.lat,
      lng: rec.lng,
      origin: rec.origin || 'vercel',
      providers: getRecordProviders(rec),
      category: rec.category,
      phone: rec.phone,
      owner: rec.owner,
      website: rec.website || rec.profiles?.website || rec.profiles?.google_maps,
      remittance_status: rec.remittance_status,
    });
  }

  return {
    points,
    totalGpsMatching: filtered.length,
    sampled: filtered.length > limit,
  };
}

export async function searchCities(
  query: string,
  country = '',
  limit = 6
): Promise<TopCityEntry[]> {
  const mode = await detectBackendMode();
  if (mode === 'api') {
    const params = new URLSearchParams({ q: query, limit: String(limit) });
    if (country) params.set('country', country);
    const res = await fetch(`/api/st-remesas/cities?${params.toString()}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { cities?: TopCityEntry[] };
    return data.cities || [];
  }

  const store = await initStaticStore();
  const q = normalizeText(query);
  const c = cleanString(country).toUpperCase();
  const out: TopCityEntry[] = [];
  for (const entry of store.topCities) {
    if (c && entry.country !== c) continue;
    if (q) {
      const hay = normalizeText(
        `${entry.city} ${entry.state} ${getStateDisplayName(entry.state)}`
      );
      if (!hay.includes(q)) continue;
    }
    out.push(entry);
    if (out.length >= limit) break;
  }
  return out;
}

export async function exportDirectoryRecords(
  filters: SearchFilters,
  maxExport = 15000
): Promise<{ records: DirectoryRecord[]; total: number; truncated: boolean }> {
  const mode = await detectBackendMode();
  if (mode === 'api') {
    const params = buildQueryParamsFromFilters(filters, {
      max: String(maxExport),
    });
    const res = await fetch(`/api/st-remesas/export?${params.toString()}`);
    if (!res.ok) throw new Error('Error al exportar');
    return (await res.json()) as {
      records: DirectoryRecord[];
      total: number;
      truncated: boolean;
    };
  }

  const store = await initStaticStore();
  await ensureRelevantShardsLoaded(store, filters);
  const filtered = filterAndSortIndexedRecords(
    store.indexed,
    filters,
    DEFAULT_PRIORITY_STATES
  );
  return {
    records: filtered.slice(0, maxExport),
    total: filtered.length,
    truncated: filtered.length > maxExport,
  };
}

export async function resyncDirectory(): Promise<void> {
  const mode = await detectBackendMode();
  if (mode === 'api') {
    await fetch('/api/st-remesas/sync', { method: 'POST' });
    return;
  }
  staticStore = null;
  staticInitPromise = null;
  await initStaticStore(true);
}

export async function geocodeRecordClient(
  record: DirectoryRecord
): Promise<{ location?: ResolvedLocation; error?: string; quotaExceeded?: boolean }> {
  const directCoords = parseValidCoords(record.lat, record.lng);
  if (directCoords) {
    return {
      location: {
        id: record.id,
        lat: directCoords.lat,
        lng: directCoords.lng,
        formattedAddress: buildFullAddress(record),
        displayName: record.name,
        googleMapsURI:
          record.profiles?.google_maps ||
          `https://www.google.com/maps/search/?api=1&query=${directCoords.lat},${directCoords.lng}`,
        source: 'exact_gps',
        resolvedAt: Date.now(),
      },
    };
  }

  const cached = getCachedGeocode(record.id);
  if (cached) return { location: cached };

  const inflight = inflightGeocodeRequests.get(record.id);
  if (inflight) return inflight;

  const task = (async (): Promise<{
    location?: ResolvedLocation;
    error?: string;
    quotaExceeded?: boolean;
  }> => {
    const mode = await detectBackendMode();
    if (mode === 'api') {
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
        return { error: payload.error, quotaExceeded: true };
      }
      if (!res.ok || !payload.location) {
        return { error: payload.error || 'No se pudo ubicar esta dirección.' };
      }
      saveCachedGeocode(record.id, payload.location);
      return { location: payload.location };
    }

    const street = cleanStreetForGeocode(record.address);
    const city = cleanString(record.city);
    const state = cleanString(record.state).toUpperCase();
    const zip5 = cleanString(record.postal_code).split('-')[0].trim();
    const country = (cleanString(record.country) || 'US').toUpperCase();
    const normCity = normalizeText(city);
    const fullAddress = buildFullAddress(record);
    const mapsQueryUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      `${record.name} ${fullAddress}`
    )}`;

    // 1) Fast Photon geocoder with suite-stripped street and country/city/ZIP validation
    if (street && (city || zip5)) {
      try {
        const pUrl = new URL('https://photon.komoot.io/api/');
        pUrl.searchParams.set(
          'q',
          [street, city, state, zip5].filter(Boolean).join(', ')
        );
        pUrl.searchParams.set('limit', '4');

        const pRes = await fetch(pUrl.toString(), {
          signal: AbortSignal.timeout(7000),
        });
        if (pRes.ok) {
          const pData = (await pRes.json()) as {
            features?: Array<{
              geometry?: { coordinates?: [number, number] };
              properties?: {
                countrycode?: string;
                postcode?: string;
                city?: string;
                district?: string;
                name?: string;
                street?: string;
                housenumber?: string;
              };
            }>;
          };
          const features = Array.isArray(pData.features) ? pData.features : [];
          for (const feat of features) {
            const props = feat.properties || {};
            const coords = feat.geometry?.coordinates;
            const parsed = Array.isArray(coords)
              ? parseValidCoords(coords[1], coords[0])
              : null;
            if (!parsed) continue;

            const featCountry = String(props.countrycode || '').toUpperCase();
            if (
              country.length === 2 &&
              featCountry &&
              featCountry !== country &&
              !(country === 'PR' && featCountry === 'US')
            ) {
              continue;
            }

            const featZip = String(props.postcode || '').split('-')[0].trim();
            const featCity = normalizeText(
              props.city || props.district || props.name || ''
            );
            const zipMatches = Boolean(zip5 && featZip && zip5 === featZip);
            const cityMatches = Boolean(
              normCity &&
                featCity &&
                (featCity.includes(normCity) || normCity.includes(featCity))
            );

            if (zipMatches || cityMatches) {
              const formattedParts = [
                [props.housenumber, props.street || props.name]
                  .filter(Boolean)
                  .join(' '),
                props.city,
                zip5 || props.postcode,
              ].filter(Boolean);
              const resolved: ResolvedLocation = {
                id: record.id,
                lat: parsed.lat,
                lng: parsed.lng,
                formattedAddress: formattedParts.length
                  ? formattedParts.join(', ')
                  : fullAddress,
                displayName: record.name,
                googleMapsURI: mapsQueryUrl,
                source: 'photon',
                resolvedAt: Date.now(),
              };
              saveCachedGeocode(record.id, resolved);
              return { location: resolved };
            }
          }
        }
      } catch {
        // fallback to Nominatim
      }
    }

    // 2) Rate-limited Nominatim fallback with cleaned street then city/ZIP centroid
    const queries = [
      street && (city || zip5)
        ? [street, city, state, zip5, country].filter(Boolean).join(', ')
        : '',
      [city, state, zip5, country].filter(Boolean).join(', '),
    ].filter(Boolean);

    for (const q of queries) {
      try {
        const resolved = await scheduleNominatim(async () => {
          const url = new URL('https://nominatim.openstreetmap.org/search');
          url.searchParams.set('q', q);
          url.searchParams.set('format', 'jsonv2');
          url.searchParams.set('limit', '1');
          if (/^[A-Z]{2}$/.test(country)) {
            url.searchParams.set(
              'countrycodes',
              country === 'PR' ? 'pr,us' : country.toLowerCase()
            );
          }
          const res = await fetch(url.toString(), {
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) return null;
          const rows = (await res.json()) as Array<{
            lat?: string;
            lon?: string;
            display_name?: string;
          }>;
          const first = rows?.[0];
          const parsed = first ? parseValidCoords(first.lat, first.lon) : null;
          if (!parsed) return null;
          return {
            id: record.id,
            lat: parsed.lat,
            lng: parsed.lng,
            formattedAddress: first.display_name || fullAddress,
            displayName: record.name,
            googleMapsURI: mapsQueryUrl,
            source: 'osm_nominatim' as const,
            resolvedAt: Date.now(),
          };
        });
        if (resolved) {
          saveCachedGeocode(record.id, resolved);
          return { location: resolved };
        }
      } catch {
        // try next fallback query
      }
    }

    return { error: `No se encontraron coordenadas exactas para ${record.name}.` };
  })().finally(() => {
    inflightGeocodeRequests.delete(record.id);
  });

  inflightGeocodeRequests.set(record.id, task);
  return task;
}

export async function computeRouteClient(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  mode: 'DRIVING' | 'WALKING'
): Promise<{
  distanceMeters: number;
  durationMillis: number;
  coordinates: Array<[number, number]>;
}> {
  const bMode = await detectBackendMode();
  if (bMode === 'api') {
    const params = new URLSearchParams({
      fromLat: String(from.lat),
      fromLng: String(from.lng),
      toLat: String(to.lat),
      toLng: String(to.lng),
      mode,
    });
    const res = await fetch(`/api/maps/route?${params.toString()}`);
    const data = (await res.json().catch(() => ({}))) as {
      distanceMeters?: number;
      durationMillis?: number;
      coordinates?: Array<[number, number]>;
      error?: string;
    };
    if (!res.ok || !data.coordinates?.length) {
      throw new Error(data.error || 'No se pudo calcular la ruta.');
    }
    return {
      distanceMeters: data.distanceMeters ?? 0,
      durationMillis: data.durationMillis ?? 0,
      coordinates: data.coordinates,
    };
  }

  const endpoints =
    mode === 'WALKING'
      ? [
          {
            url: `https://routing.openstreetmap.de/routed-foot/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`,
            scaleWalkFromCar: false,
          },
          {
            url: `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`,
            scaleWalkFromCar: true,
          },
        ]
      : [
          {
            url: `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`,
            scaleWalkFromCar: false,
          },
          {
            url: `https://routing.openstreetmap.de/routed-car/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`,
            scaleWalkFromCar: false,
          },
        ];

  let lastError = 'El servicio de rutas no respondió.';
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint.url, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        routes?: Array<{
          distance: number;
          duration: number;
          geometry?: { coordinates: Array<[number, number]> };
        }>;
      };
      const route = data.routes?.[0];
      if (!route?.geometry?.coordinates?.length) {
        lastError = 'No se encontró ruta entre ambos puntos.';
        continue;
      }
      const durationSeconds = endpoint.scaleWalkFromCar
        ? Math.max(route.duration, route.distance / 1.35)
        : route.duration;
      return {
        distanceMeters: route.distance,
        durationMillis: durationSeconds * 1000,
        coordinates: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
      };
    } catch {
      lastError = 'No se pudo consultar el servicio de rutas.';
    }
  }
  throw new Error(lastError);
}
