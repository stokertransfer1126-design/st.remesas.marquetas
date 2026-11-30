import type {
  DirectoryFacets,
  DirectoryMetadata,
  DirectoryRecord,
  DirectoryStats,
  MapPoint,
  RecordOrigin,
  RecordProfiles,
  ResolvedLocation,
  SearchApiResponse,
  SearchFilters,
  TopCityEntry,
} from '../types/directory';
import {
  buildFullAddress,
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

const ST_REMESAS_ORIGIN = 'https://st-remesas.vercel.app';
const GITHUB_FALLBACK_URL =
  'https://sanestoker1126-lab.github.io/st-locations-/data/locations.json';

type BackendMode = 'unknown' | 'api' | 'static';
let backendMode: BackendMode = 'unknown';
let modeDetectPromise: Promise<BackendMode> | null = null;

interface DriveEnrichmentEntry {
  o?: string;
  p?: string;
  pr?: string[];
  lat?: number | string;
  lng?: number | string;
  w?: string;
  s?: string;
}

interface DriveRecordsPayload {
  version?: number;
  generated_at?: string;
  stats?: {
    raw_rows_scanned?: number;
    vercel_baseline?: number;
    sources_integrated?: number;
  };
  rows?: unknown[][];
  enrichments?: Record<string, DriveEnrichmentEntry>;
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

export interface StaticHydrationStatus {
  mode: BackendMode;
  shardsLoaded: number;
  shardsTotal: number;
  loadedCount: number;
  complete: boolean;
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
}

let staticStore: StaticStore | null = null;
let staticInitPromise: Promise<StaticStore> | null = null;
const geocodeClientCache = new Map<string, ResolvedLocation>();
const progressListeners = new Set<(status: StaticHydrationStatus) => void>();

export function subscribeStaticHydration(
  listener: (status: StaticHydrationStatus) => void
): () => void {
  progressListeners.add(listener);
  if (staticStore) {
    listener({
      mode: backendMode,
      shardsLoaded: staticStore.loadedBuckets.size,
      shardsTotal: staticStore.manifestBuckets.length,
      loadedCount: staticStore.indexed.length,
      complete: staticStore.allShardsComplete,
    });
  }
  return () => {
    progressListeners.delete(listener);
  };
}

function emitProgress() {
  if (!staticStore) return;
  const payload: StaticHydrationStatus = {
    mode: backendMode,
    shardsLoaded: staticStore.loadedBuckets.size,
    shardsTotal: staticStore.manifestBuckets.length,
    loadedCount: staticStore.indexed.length,
    complete: staticStore.allShardsComplete,
  };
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

  modeDetectPromise = (async () => {
    try {
      const res = await fetch('/api/maps/config', {
        signal: AbortSignal.timeout(1800),
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        backendMode = 'api';
        return 'api';
      }
    } catch {
      // No Express server reachable -> static GitHub Pages mode
    }
    backendMode = 'static';
    return 'static';
  })();

  return modeDetectPromise;
}

function extractRawSignals(raw: DirectoryRecord): {
  profiles?: RecordProfiles;
  evidenceUrl?: string;
  providerId?: string;
  linkedOwner?: string;
} {
  let profiles: RecordProfiles | undefined = raw.profiles ? { ...raw.profiles } : undefined;
  let evidenceUrl = '';
  let providerId = '';
  let linkedOwner = '';

  if (Array.isArray(raw.evidence)) {
    for (const ev of raw.evidence) {
      if (!ev) continue;
      if (!providerId && ev.provider_location_id) {
        providerId = cleanString(ev.provider_location_id);
      }
      const u = cleanString(ev.url);
      if (/^https?:\/\//i.test(u)) {
        const isRemesaDomain =
          /moneygram\.com|barri\.com|riamoneytransfer\.com|westernunion\.com|viamericas\.com|intermexonline\.com/i.test(
            u
          );
        if (isRemesaDomain) {
          if (!evidenceUrl || u.length > evidenceUrl.length) evidenceUrl = u;
        } else {
          profiles = mergeProfileUrl(profiles, u);
        }
      }
      if (!linkedOwner && ev.sheet === 'Personas_vinculadas' && ev.detail) {
        const firstChunk = String(ev.detail).split(';')[0].trim();
        if (firstChunk && firstChunk.length <= 48 && !/no acreditad/i.test(firstChunk)) {
          linkedOwner = firstChunk;
        }
      }
    }
  }

  return {
    profiles,
    evidenceUrl: evidenceUrl || undefined,
    providerId: providerId || undefined,
    linkedOwner: linkedOwner || undefined,
  };
}

function rowToDirectoryRecord(row: unknown[], archiveTier: 1 | 2): DirectoryRecord | null {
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
  const origin: RecordOrigin = isGithub ? 'github' : 'drive';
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
      rawCategory || (isGithub ? 'Base Maestra GitHub' : 'Registro Google Drive'),
    providers: rawProviders,
    remittance_status: remittanceStatus,
    owner: owner || undefined,
    website: website || undefined,
    profiles,
    origin,
    origin_label: getOriginDisplayLabel(origin),
    drive_source: srcTag || (isGithub ? 'GitHub_Base_Maestra' : 'Google_Drive'),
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
  let totalEnriched = 0;
  let totalVercel = 0;
  let totalDriveExclusive = 0;
  let totalGithubExclusive = 0;

  for (const item of store.indexed) {
    const rec = item.record;
    if (priorityCodes.has(item.normalizedState)) totalPriority += 1;
    if (item.hasGps) totalWithGps += 1;

    const origin = item.normalizedOrigin;
    originCounts.set(origin, (originCounts.get(origin) || 0) + 1);
    if (origin === 'both') {
      totalEnriched += 1;
      totalVercel += 1;
    } else if (origin === 'vercel') {
      totalVercel += 1;
    } else if (origin === 'github') {
      totalGithubExclusive += 1;
    } else {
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

  const originOrder: RecordOrigin[] = ['both', 'drive', 'github', 'vercel'];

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
    totalEnriched,
    totalVercel,
    totalDriveExclusive,
    totalGithubExclusive,
    sourcesIntegrated,
    rawRowsScanned,
    shardCount: store.manifestBuckets.length,
    generatedAt,
  };
}

async function fetchVercelStatic(): Promise<{
  records: DirectoryRecord[];
  metadata: DirectoryMetadata;
  sourceUrl: string;
}> {
  try {
    const indices = Array.from({ length: 27 }, (_, i) =>
      String(i).padStart(3, '0')
    );
    const [shards, importRes] = await Promise.all([
      Promise.all(
        indices.map(async (idx) => {
          const res = await fetch(`${ST_REMESAS_ORIGIN}/data/${idx}.txt`, {
            signal: AbortSignal.timeout(15000),
          });
          if (!res.ok) throw new Error(`Shard ${idx} failed`);
          return res.text();
        })
      ),
      fetch(`${ST_REMESAS_ORIGIN}/data/import-2026-11-13.json`, {
        signal: AbortSignal.timeout(15000),
      }).catch(() => null),
    ]);

    const baseData = JSON.parse(shards.join('')) as {
      records: DirectoryRecord[];
      metadata?: DirectoryMetadata;
    };
    const merged = new Map<string, DirectoryRecord>();
    for (const r of baseData.records || []) {
      if (r && r.id) merged.set(r.id, r);
    }
    let metadata: DirectoryMetadata = baseData.metadata || {};
    if (importRes && importRes.ok) {
      const imp = (await importRes.json()) as {
        updates?: DirectoryRecord[];
        records?: DirectoryRecord[];
        metadata?: DirectoryMetadata;
      };
      for (const r of [...(imp.updates || []), ...(imp.records || [])]) {
        if (r && r.id) merged.set(r.id, r);
      }
      if (imp.metadata) metadata = imp.metadata;
    }
    return {
      records: [...merged.values()],
      metadata,
      sourceUrl: ST_REMESAS_ORIGIN,
    };
  } catch {
    try {
      const fb = await fetch(GITHUB_FALLBACK_URL, {
        signal: AbortSignal.timeout(12000),
      });
      if (fb.ok) {
        const data = (await fb.json()) as {
          records: DirectoryRecord[];
          metadata?: DirectoryMetadata;
        };
        return {
          records: (data.records || []).filter((r) => r && r.id),
          metadata: data.metadata || {},
          sourceUrl: GITHUB_FALLBACK_URL,
        };
      }
    } catch {
      // Proceed with local Drive + GitHub v6 data
    }
    return {
      records: [],
      metadata: {},
      sourceUrl: './data/drive-records.json',
    };
  }
}

async function loadShardBucket(
  store: StaticStore,
  bucket: string,
  meta: { rawRows: number; sources: number; genAt: string }
): Promise<void> {
  if (store.loadedBuckets.has(bucket)) return;
  const existing = store.inFlightBuckets.get(bucket);
  if (existing) return existing;

  const task = (async () => {
    try {
      const res = await fetch(`./data/drive-shards/${encodeURIComponent(bucket)}.json`);
      if (!res.ok) return;
      const shard = (await res.json()) as DriveShardPayload;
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
      computeFacetsAndStats(store, meta.rawRows, meta.sources, meta.genAt);
    } catch {
      // mark bucket attempted to avoid infinite retries
      store.loadedBuckets.add(bucket);
    } finally {
      store.inFlightBuckets.delete(bucket);
    }
  })();

  store.inFlightBuckets.set(bucket, task);
  return task;
}

async function initStaticStore(forceRefresh = false): Promise<StaticStore> {
  if (!forceRefresh && staticStore) return staticStore;
  if (!forceRefresh && staticInitPromise) return staticInitPromise;

  staticInitPromise = (async () => {
    const [liveResult, driveRecordsData, driveManifest] = await Promise.all([
      fetchVercelStatic(),
      fetch('./data/drive-records.json')
        .then((r) => (r.ok ? (r.json() as Promise<DriveRecordsPayload>) : null))
        .catch(() => null),
      fetch('./data/drive-shards/manifest.json')
        .then((r) => (r.ok ? (r.json() as Promise<DriveManifestPayload>) : null))
        .catch(() => null),
    ]);

    const enrichments = driveRecordsData?.enrichments || {};
    const recordsById = new Map<string, DirectoryRecord>();
    const indexed: IndexedRecord[] = [];

    for (const raw of liveResult.records) {
      if (!raw || !raw.id) continue;
      const sig = extractRawSignals(raw);
      const enr = enrichments[raw.id];
      const providers = getRecordProviders(raw);

      let phone = cleanString(raw.phone);
      let owner = sig.linkedOwner || cleanString(raw.owner);
      let origin: RecordOrigin = 'vercel';
      let driveSource = '';
      let profiles = sig.profiles;
      let website = cleanString(raw.website);
      let coords = parseValidCoords(raw.lat, raw.lng);

      if (enr) {
        origin = 'both';
        driveSource = cleanString(enr.s) || 'Google Drive';
        if (!phone && enr.p) phone = cleanString(enr.p);
        if (enr.o) owner = cleanString(enr.o);
        if (Array.isArray(enr.pr)) {
          for (const ep of enr.pr) {
            const c = cleanString(ep);
            if (c && !providers.includes(c)) providers.push(c);
          }
        }
        if (!coords) coords = parseValidCoords(enr.lat, enr.lng);
        if (enr.w) {
          if (!website) website = cleanString(enr.w);
          profiles = mergeProfileUrl(profiles, enr.w);
        }
      }

      const rec: DirectoryRecord = {
        ...raw,
        country: cleanString(raw.country).toUpperCase() || 'US',
        state: cleanString(raw.state).toUpperCase(),
        city: cleanString(raw.city),
        phone: phone || undefined,
        owner: owner || undefined,
        website: website || undefined,
        profiles,
        providers,
        origin,
        origin_label: getOriginDisplayLabel(origin),
        drive_source: driveSource || undefined,
        archive_tier: 0,
        provider_id: sig.providerId,
        evidence_url: sig.evidenceUrl,
        lat: coords?.lat,
        lng: coords?.lng,
        has_gps: Boolean(coords),
      };
      recordsById.set(rec.id, rec);
      indexed.push(indexRecord(rec));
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

    const rawRows = driveRecordsData?.stats?.raw_rows_scanned ?? 304295;
    const sources = driveRecordsData?.stats?.sources_integrated ?? 49;
    const genAt =
      driveRecordsData?.generated_at ||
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
      },
      topCities,
      metadata: {
        ...liveResult.metadata,
        updated_at: genAt,
        description:
          'Catálogo unificado ST Remesas Ultra v6: Vercel en vivo + 93 shards estatales de Google Drive + Base Maestra GitHub.',
        source_notes: [
          ...(Array.isArray(liveResult.metadata.source_notes)
            ? liveResult.metadata.source_notes
            : []),
          `Integración Ultra v6: consolidación de ${rawRows.toLocaleString('es-MX')} filas crudas en ${sources} fuentes reales y ${manifestBuckets.length} shards estatales.`,
        ],
      },
      totalPriority: 0,
      syncedAt: new Date().toISOString(),
      sourceUrl: liveResult.sourceUrl,
      manifestBuckets,
      loadedBuckets: new Set<string>(),
      inFlightBuckets: new Map<string, Promise<void>>(),
      backgroundStarted: false,
      allShardsComplete: manifestBuckets.length === 0,
    };

    computeFacetsAndStats(store, rawRows, sources, genAt);
    staticStore = store;
    staticInitPromise = null;
    emitProgress();

    // Start streaming all 93 state shards smoothly in the background
    if (!store.backgroundStarted && manifestBuckets.length > 0) {
      store.backgroundStarted = true;
      void (async () => {
        // Prioritize key states first (NC, CA, FL, GA, TX, NY, ON, QC, BCN, NLE, PR)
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

        const batchSize = 8;
        for (let i = 0; i < ordered.length; i += batchSize) {
          const slice = ordered.slice(i, i + batchSize);
          await Promise.all(
            slice.map((bucket) =>
              loadShardBucket(store, bucket, { rawRows, sources, genAt })
            )
          );
          emitProgress();
          await new Promise((resolve) => window.setTimeout(resolve, 16));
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
  if (store.allShardsComplete) return;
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
      targetBuckets.map((b) => loadShardBucket(store, b, meta))
    );
    emitProgress();
  }
}

function buildQueryParamsFromFilters(
  activeFilters: SearchFilters,
  extra?: Record<string, string>
): URLSearchParams {
  return new URLSearchParams({
    q: activeFilters.query.trim(),
    scope: activeFilters.scope,
    country: activeFilters.country || '',
    state: activeFilters.state,
    provider: activeFilters.provider,
    category: activeFilters.category,
    status: activeFilters.status,
    origin: activeFilters.origin || 'all',
    gpsOnly: activeFilters.gpsOnly ? 'true' : 'false',
    sort: activeFilters.sort,
    ...extra,
  });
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
  limit = 350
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
  limit = 5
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
  // 1. Instant 0 ms exact GPS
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

  const cached = geocodeClientCache.get(record.id);
  if (cached) return { location: cached };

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
    geocodeClientCache.set(record.id, payload.location);
    return { location: payload.location };
  }

  // Static GitHub Pages mode: direct OpenStreetMap Nominatim lookup
  const fullAddress = buildFullAddress(record);
  const queries = [
    fullAddress,
    [record.city, record.state, record.postal_code, record.country || 'US']
      .filter(Boolean)
      .join(', '),
  ].filter(Boolean);

  for (const q of queries) {
    try {
      const url = new URL('https://nominatim.openstreetmap.org/search');
      url.searchParams.set('q', q);
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('limit', '1');
      const res = await fetch(url.toString(), {
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const rows = (await res.json()) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
      }>;
      const first = rows?.[0];
      const parsed = first ? parseValidCoords(first.lat, first.lon) : null;
      if (parsed) {
        const resolved: ResolvedLocation = {
          id: record.id,
          lat: parsed.lat,
          lng: parsed.lng,
          formattedAddress: first.display_name || fullAddress,
          displayName: record.name,
          googleMapsURI: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
            `${record.name} ${fullAddress}`
          )}`,
          source: 'osm_nominatim',
          resolvedAt: Date.now(),
        };
        geocodeClientCache.set(record.id, resolved);
        return { location: resolved };
      }
    } catch {
      // try next fallback query
    }
  }

  return { error: `No se encontraron coordenadas exactas para ${record.name}.` };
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

  // Static GitHub Pages mode: direct OSRM public router
  const profile = mode === 'WALKING' ? 'foot' : 'driving';
  const url = `https://router.project-osrm.org/route/v1/${profile}/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('El servicio de rutas no respondió.');
  const data = (await res.json()) as {
    routes?: Array<{
      distance: number;
      duration: number;
      geometry?: { coordinates: Array<[number, number]> };
    }>;
  };
  const route = data.routes?.[0];
  if (!route?.geometry?.coordinates?.length) {
    throw new Error('No se encontró ruta entre ambos puntos.');
  }
  return {
    distanceMeters: route.distance,
    durationMillis: route.duration * 1000,
    coordinates: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
  };
}
