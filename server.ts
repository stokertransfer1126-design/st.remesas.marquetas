import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  buildFullAddress,
  cleanString,
  DEFAULT_PRIORITY_STATES,
  filterAndSortIndexedRecords,
  getCountryDisplayName,
  getOriginDisplayLabel,
  getRecordProviders,
  getStateDisplayName,
  hasOwnerName,
  indexRecord,
  mergeProfileUrl,
  normalizeText,
  parseValidCoords,
  type IndexedRecord,
} from './src/utils/directoryLogic.ts';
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
  TopCityEntry,
} from './src/types/directory.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LOCAL_CORE_RECORDS_PATH = path.resolve(__dirname, 'data', 'core-records.json');
const LOCAL_DRIVE_RECORDS_PATH = path.resolve(__dirname, 'data', 'drive-records.json');
const LOCAL_DRIVE_SHARDS_DIR = path.resolve(__dirname, 'data', 'drive-shards');
const LOCAL_DRIVE_MANIFEST_PATH = path.resolve(LOCAL_DRIVE_SHARDS_DIR, 'manifest.json');
const LOCAL_COMMERCIAL_DIR = path.resolve(__dirname, 'data', 'commercial');
const LOCAL_COMMERCIAL_MANIFEST_PATH = path.resolve(LOCAL_COMMERCIAL_DIR, 'manifest.json');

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
  fields?: string[];
  rows?: unknown[][];
}

interface DriveRecordsPayload {
  version?: number;
  generated_at?: string;
  stats?: {
    raw_rows_scanned?: number;
    sources_integrated?: number;
  };
  fields?: string[];
  rows?: unknown[][];
}

interface DriveShardPayload {
  bucket?: string;
  count?: number;
  fields?: string[];
  rows?: unknown[][];
}

interface DriveManifestPayload {
  version?: number;
  generated_at?: string;
  total_archive_records?: number;
  shard_count?: number;
  shards?: Record<string, unknown>;
  top_cities?: Array<[string, string, string, number]>;
}

interface CommercialManifestPayload {
  version?: number;
  generated_at?: string;
  total?: number;
  shards?: Record<string, { count: number; files: string[] }>;
}

interface DirectoryCache {
  records: DirectoryRecord[];
  indexed: IndexedRecord[];
  recordsById: Map<string, DirectoryRecord>;
  facets: DirectoryFacets;
  stats: DirectoryStats;
  topCities: TopCityEntry[];
  metadata: DirectoryMetadata;
  priorityStates: PriorityStateConfig[];
  totalPriority: number;
  commercialManifest: CommercialManifestPayload | null;
  loadedCommercialBuckets: Set<string>;
  totalCommercialLoaded: number;
  syncedAt: string;
  sourceUrl: string;
}

let directoryCache: DirectoryCache | null = null;
let directoryLoadPromise: Promise<DirectoryCache> | null = null;

const geocodeSessionCache = new Map<string, ResolvedLocation>();

function getMapsApiKey(): string {
  const key = (
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    process.env.GOOGLE_MAPS_API_KEY ||
    ''
  ).trim();
  if (!key || key === 'MY_GOOGLE_MAPS_API_KEY') return '';
  return key;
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
  const origin: RecordOrigin =
    forcedOrigin || (isGithub ? 'github' : 'drive');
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

function computeFacets(records: DirectoryRecord[]): DirectoryFacets {
  const countryCounts = new Map<string, number>();
  const stateCounts = new Map<string, number>();
  const providerCounts = new Map<string, number>();
  const categoryCounts = new Map<string, number>();
  const originCounts = new Map<RecordOrigin, number>();

  for (const record of records) {
    const country = cleanString(record.country).toUpperCase() || 'US';
    countryCounts.set(country, (countryCounts.get(country) || 0) + 1);

    const st = cleanString(record.state).toUpperCase();
    if (st && st !== 'XX') stateCounts.set(st, (stateCounts.get(st) || 0) + 1);

    const cat = cleanString(record.category);
    if (cat) categoryCounts.set(cat, (categoryCounts.get(cat) || 0) + 1);

    const origin: RecordOrigin = record.origin || 'vercel';
    originCounts.set(origin, (originCounts.get(origin) || 0) + 1);

    for (const provider of getRecordProviders(record)) {
      providerCounts.set(provider, (providerCounts.get(provider) || 0) + 1);
    }
  }

  const originOrder: RecordOrigin[] = [
    'both',
    'drive',
    'github',
    'vercel',
    'commercial',
  ];

  return {
    countries: [...countryCounts.entries()]
      .map(([code, count]) => ({
        code,
        name: getCountryDisplayName(code),
        count,
      }))
      .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)),
    states: [...stateCounts.entries()]
      .map(([code, count]) => ({
        code,
        name: getStateDisplayName(code),
        count,
      }))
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
}

function ensureCommercialBucketsLoaded(
  dir: DirectoryCache,
  filters: SearchFilters
) {
  const needsCommercial = Boolean(
    filters.includeCommercial || filters.origin === 'commercial'
  );
  if (!needsCommercial || !dir.commercialManifest?.shards) return;

  const targetCountry = cleanString(filters.country).toUpperCase();
  const targetState = cleanString(filters.state).toUpperCase();

  let addedAny = false;
  for (const [bucket, info] of Object.entries(dir.commercialManifest.shards)) {
    if (dir.loadedCommercialBuckets.has(bucket)) continue;
    if (targetState && !bucket.endsWith(`-${targetState}`)) continue;
    if (targetCountry && !bucket.startsWith(`${targetCountry}-`)) continue;

    for (const file of info.files || []) {
      const p = path.join(LOCAL_COMMERCIAL_DIR, file);
      if (!fs.existsSync(p)) continue;
      try {
        const shard = JSON.parse(fs.readFileSync(p, 'utf-8')) as DriveShardPayload;
        if (!Array.isArray(shard.rows)) continue;
        for (const row of shard.rows) {
          const rec = rowToDirectoryRecord(row, 3, 'commercial');
          if (!rec || dir.recordsById.has(rec.id)) continue;
          dir.recordsById.set(rec.id, rec);
          dir.records.push(rec);
          dir.indexed.push(indexRecord(rec));
          dir.totalCommercialLoaded += 1;
          addedAny = true;
        }
      } catch (err) {
        console.warn(`Could not load commercial shard ${file}:`, err);
      }
    }
    dir.loadedCommercialBuckets.add(bucket);
  }

  if (addedAny) {
    dir.facets = computeFacets(dir.records);
    dir.stats = {
      ...dir.stats,
      totalAll: dir.records.length,
      totalCommercialLoaded: dir.totalCommercialLoaded,
    };
  }
}

async function loadUnifiedDirectory(): Promise<DirectoryCache> {
  const startTime = Date.now();
  const priorityCodes = new Set(DEFAULT_PRIORITY_STATES.map((s) => s.code));

  const coreData: CoreRecordsPayload | null = fs.existsSync(LOCAL_CORE_RECORDS_PATH)
    ? (JSON.parse(fs.readFileSync(LOCAL_CORE_RECORDS_PATH, 'utf-8')) as CoreRecordsPayload)
    : null;
  const driveRecordsData: DriveRecordsPayload | null = fs.existsSync(LOCAL_DRIVE_RECORDS_PATH)
    ? (JSON.parse(fs.readFileSync(LOCAL_DRIVE_RECORDS_PATH, 'utf-8')) as DriveRecordsPayload)
    : null;
  const driveManifest: DriveManifestPayload | null = fs.existsSync(LOCAL_DRIVE_MANIFEST_PATH)
    ? (JSON.parse(fs.readFileSync(LOCAL_DRIVE_MANIFEST_PATH, 'utf-8')) as DriveManifestPayload)
    : null;
  const commercialManifest: CommercialManifestPayload | null = fs.existsSync(
    LOCAL_COMMERCIAL_MANIFEST_PATH
  )
    ? (JSON.parse(
        fs.readFileSync(LOCAL_COMMERCIAL_MANIFEST_PATH, 'utf-8')
      ) as CommercialManifestPayload)
    : null;

  const merged = new Map<string, DirectoryRecord>();

  let totalEnriched = 0;
  let totalVercel = 0;
  let totalDriveExclusive = 0;
  let totalGithubExclusive = 0;
  let totalWithGps = 0;
  let totalWithOwner = 0;

  // 1. Ingest Tier 0 Core Base (Base Viva + Base Maestra Auditada + Negocios Latinos + MSB Propietarios + SAM)
  if (coreData && Array.isArray(coreData.rows)) {
    for (const row of coreData.rows) {
      const rec = coreRowToDirectoryRecord(row);
      if (!rec || merged.has(rec.id)) continue;
      merged.set(rec.id, rec);
      if (rec.origin === 'both') {
        totalEnriched += 1;
        totalVercel += 1;
      } else if (rec.origin === 'vercel') {
        totalVercel += 1;
      } else if (rec.origin === 'github') {
        totalGithubExclusive += 1;
      } else {
        totalDriveExclusive += 1;
      }
      if (rec.has_gps) totalWithGps += 1;
      if (hasOwnerName(rec)) totalWithOwner += 1;
    }
  }

  // 2. Ingest Tier 1 priority records from drive-records.json
  if (driveRecordsData && Array.isArray(driveRecordsData.rows)) {
    for (const row of driveRecordsData.rows) {
      const rec = rowToDirectoryRecord(row, 1);
      if (!rec || merged.has(rec.id)) continue;
      merged.set(rec.id, rec);
      if (rec.origin === 'github') totalGithubExclusive += 1;
      else totalDriveExclusive += 1;
      if (rec.has_gps) totalWithGps += 1;
      if (hasOwnerName(rec)) totalWithOwner += 1;
    }
  }

  // 3. Ingest all Tier 2 state/region shards from data/drive-shards/*.json
  let shardCount = 0;
  if (fs.existsSync(LOCAL_DRIVE_SHARDS_DIR)) {
    const files = fs
      .readdirSync(LOCAL_DRIVE_SHARDS_DIR)
      .filter((f) => f.endsWith('.json') && f !== 'manifest.json')
      .sort();
    shardCount = files.length;

    for (const file of files) {
      try {
        const rawText = fs.readFileSync(
          path.join(LOCAL_DRIVE_SHARDS_DIR, file),
          'utf-8'
        );
        const shard = JSON.parse(rawText) as DriveShardPayload;
        if (!Array.isArray(shard.rows)) continue;
        for (const row of shard.rows) {
          const rec = rowToDirectoryRecord(row, 2);
          if (!rec || merged.has(rec.id)) continue;
          merged.set(rec.id, rec);
          if (rec.origin === 'github') totalGithubExclusive += 1;
          else totalDriveExclusive += 1;
          if (rec.has_gps) totalWithGps += 1;
          if (hasOwnerName(rec)) totalWithOwner += 1;
        }
      } catch (shardErr) {
        console.warn(`Could not read shard ${file}:`, shardErr);
      }
    }
  }

  const records = [...merged.values()];
  const indexed = records.map(indexRecord);
  const totalPriority = indexed.filter((item) =>
    priorityCodes.has(item.normalizedState)
  ).length;

  let topCities: TopCityEntry[] = [];
  if (driveManifest && Array.isArray(driveManifest.top_cities)) {
    topCities = driveManifest.top_cities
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
  }

  const totalCommercialAvailable = commercialManifest?.total ?? 0;
  const sourcesIntegrated = coreData?.stats?.sources_integrated ?? 55;
  const rawRowsScanned = coreData?.stats?.raw_rows_scanned ?? 812465;
  const generatedAt =
    coreData?.generated_at ||
    driveManifest?.generated_at ||
    new Date().toISOString().split('T')[0];

  const stats: DirectoryStats = {
    totalAll: records.length,
    totalPriority,
    totalWithGps,
    totalEnriched,
    totalVercel,
    totalDriveExclusive,
    totalGithubExclusive,
    sourcesIntegrated,
    rawRowsScanned,
    shardCount,
    generatedAt,
    totalWithOwner,
    totalCommercialAvailable,
    totalCommercialLoaded: 0,
  };

  const metadata: DirectoryMetadata = {
    updated_at: generatedAt,
    description:
      'Base Maestra Consolidada ST Remesas Ultra v7: integra la Base Viva rescatada, Base Maestra Auditada USA, fichas v7 FinCEN/FINTRAC/SAM, 93+ shards regionales de Google Drive y el catálogo comercial de 403k negocios.',
    source_notes: [
      `Consolidación Maestra Ultra v7: ${records.length.toLocaleString('es-MX')} fichas curadas de remesas/MSB + ${totalCommercialAvailable.toLocaleString('es-MX')} comercios regionales (${(records.length + totalCommercialAvailable).toLocaleString('es-MX')} registros únicos totales desde ${rawRowsScanned.toLocaleString('es-MX')} filas crudas en ${sourcesIntegrated} fuentes).`,
      `Propietarios y titulares documentados: ${totalWithOwner.toLocaleString('es-MX')} negocios cuentan con nombre real de propietario o razón titular verificable.`,
      `Cobertura GPS exacta (0 ms): ${totalWithGps.toLocaleString('es-MX')} ubicaciones con latitud/longitud verificada y geocodificación bajo demanda para el resto del directorio.`,
    ],
  };

  const elapsed = Date.now() - startTime;
  console.log(
    `[ST Remesas Ultra v7] Loaded ${records.length.toLocaleString()} curated records (+${totalCommercialAvailable.toLocaleString()} commercial ready, ${totalWithOwner.toLocaleString()} owners, ${totalWithGps.toLocaleString()} GPS) in ${elapsed}ms`
  );

  return {
    records,
    indexed,
    recordsById: merged,
    facets: computeFacets(records),
    stats,
    topCities,
    metadata,
    priorityStates: DEFAULT_PRIORITY_STATES,
    totalPriority,
    commercialManifest,
    loadedCommercialBuckets: new Set<string>(),
    totalCommercialLoaded: 0,
    syncedAt: new Date().toISOString(),
    sourceUrl: 'https://stokertransfer1126-design.github.io/st.remesas.marquetas/',
  };
}

async function getDirectory(forceRefresh = false): Promise<DirectoryCache> {
  if (!forceRefresh && directoryCache) {
    return directoryCache;
  }
  if (!forceRefresh && directoryLoadPromise) {
    return directoryLoadPromise;
  }
  directoryLoadPromise = loadUnifiedDirectory()
    .then((data) => {
      directoryCache = data;
      directoryLoadPromise = null;
      return data;
    })
    .catch((err) => {
      directoryLoadPromise = null;
      throw err;
    });
  return directoryLoadPromise;
}

function parseBoundsQuery(query: express.Request['query']): MapBoundsFilter | null {
  const raw = String(query.bounds || '').trim();
  if (!raw) return null;
  const parts = raw.split(',').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [south, west, north, east] = parts;
  return { south, west, north, east };
}

function parseNearQuery(query: express.Request['query']): ProximityFilter | null {
  const raw = String(query.near || '').trim();
  if (!raw) return null;
  const parts = raw.split(',').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [lat, lng, radiusKm] = parts;
  if (radiusKm <= 0) return null;
  return { lat, lng, radiusKm };
}

function parseSearchFilters(query: express.Request['query']): SearchFilters {
  const rawScope = String(query.scope || 'all');
  const rawStatus = String(query.status || 'all');
  const rawOrigin = String(query.origin || 'all');
  const rawSort = String(query.sort || 'priority');
  const rawGps = String(query.gpsOnly || query.gps || '');
  const rawOwners = String(query.ownersOnly || query.owners || '');
  const rawCommercial = String(query.includeCommercial || query.commercial || '');

  return {
    query: String(query.q || '').slice(0, 160),
    scope: rawScope === 'priority' ? 'priority' : 'all',
    country: String(query.country || '').slice(0, 4).toUpperCase(),
    state: String(query.state || '').slice(0, 4).toUpperCase(),
    provider: String(query.provider || '').slice(0, 120),
    category: String(query.category || '').slice(0, 120),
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
    gpsOnly: rawGps === 'true' || rawGps === '1',
    ownersOnly: rawOwners === 'true' || rawOwners === '1',
    includeCommercial: rawCommercial === 'true' || rawCommercial === '1',
    bounds: parseBoundsQuery(query),
    near: parseNearQuery(query),
    sort:
      rawSort === 'name' ||
      rawSort === 'city' ||
      rawSort === 'gps' ||
      rawSort === 'owner'
        ? rawSort
        : 'priority',
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  void getDirectory().catch((err) => {
    console.error('Background ST Remesas preload warning:', err);
  });

  const resolvePublicBaseUrl = (req: express.Request): string => {
    const envUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    if (envUrl && envUrl !== 'MY_APP_URL') return envUrl;
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const host =
      (req.headers['x-forwarded-host'] as string) ||
      req.headers.host ||
      'localhost:3000';
    return `${proto}://${host}`;
  };

  app.get('/robots.txt', (req, res) => {
    const baseUrl = resolvePublicBaseUrl(req);
    res
      .type('text/plain; charset=utf-8')
      .send(
        [
          'User-agent: *',
          'Allow: /',
          'Disallow: /api/',
          '',
          `Sitemap: ${baseUrl}/sitemap.xml`,
        ].join('\n')
      );
  });

  app.get('/sitemap.xml', (req, res) => {
    const baseUrl = resolvePublicBaseUrl(req);
    const today = new Date().toISOString().split('T')[0];
    const urls = [
      { loc: `${baseUrl}/`, priority: '1.0', changefreq: 'daily' },
      { loc: `${baseUrl}/?owners=1`, priority: '0.9', changefreq: 'daily' },
      { loc: `${baseUrl}/?state=NC`, priority: '0.9', changefreq: 'daily' },
      { loc: `${baseUrl}/?state=CA`, priority: '0.9', changefreq: 'daily' },
      { loc: `${baseUrl}/?state=FL`, priority: '0.9', changefreq: 'daily' },
      { loc: `${baseUrl}/?state=TX`, priority: '0.9', changefreq: 'daily' },
      { loc: `${baseUrl}/?country=CA`, priority: '0.8', changefreq: 'daily' },
      { loc: `${baseUrl}/?country=MX`, priority: '0.8', changefreq: 'daily' },
      { loc: `${baseUrl}/?country=PR`, priority: '0.8', changefreq: 'daily' },
    ];

    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...urls.map(
        (u) =>
          `  <url>\n    <loc>${u.loc}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
      ),
      '</urlset>',
    ].join('\n');

    res.type('application/xml; charset=utf-8').send(xml);
  });

  app.get('/api/maps/config', (_req, res) => {
    res.json({
      apiKey: getMapsApiKey(),
    });
  });

  app.get('/api/st-remesas/stats', async (_req, res) => {
    try {
      const dir = await getDirectory();
      res.json({
        stats: dir.stats,
        facets: dir.facets,
        syncedAt: dir.syncedAt,
        sourceUrl: dir.sourceUrl,
      });
    } catch (err) {
      console.error('Error fetching ST Remesas stats:', err);
      res.status(502).json({ error: 'No se pudieron obtener las estadísticas.' });
    }
  });

  app.get('/api/st-remesas/cities', async (req, res) => {
    try {
      const dir = await getDirectory();
      const q = normalizeText(req.query.q || '');
      const country = cleanString(req.query.country).toUpperCase();
      const limit = Math.min(25, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10));

      const results: TopCityEntry[] = [];
      for (const entry of dir.topCities) {
        if (country && entry.country !== country) continue;
        if (q) {
          const hay = normalizeText(`${entry.city} ${entry.state} ${getStateDisplayName(entry.state)}`);
          if (!hay.includes(q)) continue;
        }
        results.push(entry);
        if (results.length >= limit) break;
      }
      res.json({ cities: results });
    } catch (err) {
      console.error('Error searching cities:', err);
      res.status(502).json({ cities: [] });
    }
  });

  app.get('/api/st-remesas/search', async (req, res) => {
    try {
      const dir = await getDirectory();
      const filters = parseSearchFilters(req.query);
      ensureCommercialBucketsLoaded(dir, filters);

      const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
      const pageSize = Math.min(
        60,
        Math.max(1, parseInt(String(req.query.limit || '18'), 10) || 18)
      );

      const filtered = filterAndSortIndexedRecords(
        dir.indexed,
        filters,
        dir.priorityStates
      );
      const total = filtered.length;
      const totalWithGps = filtered.reduce((acc, r) => acc + (r.has_gps ? 1 : 0), 0);
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(page, totalPages);
      const start = (safePage - 1) * pageSize;
      const items = filtered.slice(start, start + pageSize);

      res.json({
        items,
        total,
        totalPriority: dir.totalPriority,
        totalAll: dir.records.length,
        totalWithGps,
        page: safePage,
        pageSize,
        totalPages,
        facets: dir.facets,
        stats: dir.stats,
        topCities: dir.topCities.slice(0, 30),
        priorityStates: dir.priorityStates,
        metadata: dir.metadata,
        syncedAt: dir.syncedAt,
        sourceUrl: dir.sourceUrl,
      });
    } catch (err) {
      console.error('Error searching ST Remesas directory:', err);
      res.status(502).json({
        error: 'No se pudo conectar con el directorio unificado de ST Remesas.',
      });
    }
  });

  app.get('/api/st-remesas/map-points', async (req, res) => {
    try {
      const dir = await getDirectory();
      const filters = parseSearchFilters(req.query);
      const limit = Math.min(
        1200,
        Math.max(10, parseInt(String(req.query.limit || '650'), 10) || 650)
      );

      const filtered = filterAndSortIndexedRecords(
        dir.indexed,
        { ...filters, gpsOnly: true },
        dir.priorityStates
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

      res.json({
        points,
        totalGpsMatching: filtered.length,
        sampled: filtered.length > limit,
      });
    } catch (err) {
      console.error('Error fetching map points:', err);
      res.status(502).json({ points: [], totalGpsMatching: 0, sampled: false });
    }
  });

  app.get('/api/st-remesas/export', async (req, res) => {
    try {
      const dir = await getDirectory();
      const filters = parseSearchFilters(req.query);
      ensureCommercialBucketsLoaded(dir, filters);
      const maxExport = Math.min(
        30000,
        Math.max(1, parseInt(String(req.query.max || '15000'), 10) || 15000)
      );

      const filtered = filterAndSortIndexedRecords(
        dir.indexed,
        filters,
        dir.priorityStates
      );
      res.json({
        records: filtered.slice(0, maxExport),
        total: filtered.length,
        truncated: filtered.length > maxExport,
      });
    } catch (err) {
      console.error('Error exporting ST Remesas records:', err);
      res.status(502).json({ error: 'No se pudo preparar la exportación.' });
    }
  });

  app.post('/api/st-remesas/sync', async (_req, res) => {
    try {
      const dir = await getDirectory(true);
      res.json({
        ok: true,
        totalAll: dir.records.length,
        totalPriority: dir.totalPriority,
        totalWithGps: dir.stats.totalWithGps,
        syncedAt: dir.syncedAt,
        sourceUrl: dir.sourceUrl,
      });
    } catch (err) {
      console.error('Sync refresh error:', err);
      res.status(502).json({ error: 'No se pudo actualizar la conexión.' });
    }
  });

  app.post('/api/maps/geocode', async (req, res) => {
    const record = req.body?.record as DirectoryRecord | undefined;
    if (!record || typeof record.id !== 'string') {
      res.status(400).json({ error: 'Registro inválido para geocodificación.' });
      return;
    }

    const directCoords = parseValidCoords(record.lat, record.lng);
    if (directCoords) {
      const fullAddr = buildFullAddress(record);
      const resolved: ResolvedLocation = {
        id: record.id,
        lat: directCoords.lat,
        lng: directCoords.lng,
        formattedAddress: fullAddr,
        displayName: record.name,
        googleMapsURI:
          record.profiles?.google_maps ||
          `https://www.google.com/maps/search/?api=1&query=${directCoords.lat},${directCoords.lng}`,
        source: 'exact_gps',
        resolvedAt: Date.now(),
      };
      res.json({ location: resolved, cached: true });
      return;
    }

    if (directoryCache) {
      const stored = directoryCache.recordsById.get(record.id);
      const storedCoords = stored ? parseValidCoords(stored.lat, stored.lng) : null;
      if (stored && storedCoords) {
        const fullAddr = buildFullAddress(stored);
        const resolved: ResolvedLocation = {
          id: stored.id,
          lat: storedCoords.lat,
          lng: storedCoords.lng,
          formattedAddress: fullAddr,
          displayName: stored.name,
          googleMapsURI:
            stored.profiles?.google_maps ||
            `https://www.google.com/maps/search/?api=1&query=${storedCoords.lat},${storedCoords.lng}`,
          source: 'exact_gps',
          resolvedAt: Date.now(),
        };
        res.json({ location: resolved, cached: true });
        return;
      }
    }

    const cached = geocodeSessionCache.get(record.id);
    if (cached) {
      res.json({ location: cached, cached: true });
      return;
    }

    const fullAddress = buildFullAddress(record);
    if (!fullAddress) {
      res.status(400).json({ error: 'El registro no tiene dirección válida.' });
      return;
    }

    const apiKey = getMapsApiKey();

    if (apiKey) {
      try {
        const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
        url.searchParams.set('address', fullAddress);
        url.searchParams.set('region', (record.country || 'us').toLowerCase());
        url.searchParams.set('language', 'es');
        url.searchParams.set('key', apiKey);

        const response = await fetch(url.toString(), {
          signal: AbortSignal.timeout(10000),
        });

        if (response.status === 429) {
          res.status(429).json({
            error: 'Google Maps Platform quota reached.',
            quotaExceeded: true,
          });
          return;
        }

        const payload = (await response.json()) as {
          status: string;
          error_message?: string;
          results?: Array<{
            place_id?: string;
            formatted_address?: string;
            geometry?: { location?: { lat: number; lng: number } };
          }>;
        };

        if (
          payload.status === 'OVER_QUERY_LIMIT' ||
          payload.status === 'OVER_DAILY_LIMIT'
        ) {
          res.status(429).json({
            error: payload.error_message || 'Google Maps Platform quota reached.',
            quotaExceeded: true,
          });
          return;
        }

        if (payload.status === 'OK' && payload.results?.[0]?.geometry?.location) {
          const top = payload.results[0];
          const loc = top.geometry!.location!;
          const resolved: ResolvedLocation = {
            id: record.id,
            lat: loc.lat,
            lng: loc.lng,
            placeId: top.place_id,
            formattedAddress: top.formatted_address,
            displayName: record.name,
            googleMapsURI: top.place_id
              ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress)}&query_place_id=${encodeURIComponent(top.place_id)}`
              : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress)}`,
            source: 'google_geocoding',
            resolvedAt: Date.now(),
          };
          geocodeSessionCache.set(record.id, resolved);
          res.json({ location: resolved, cached: false });
          return;
        }
      } catch (err) {
        console.warn('Google geocode failed, falling back to Nominatim:', err);
      }
    }

    try {
      const queriesToTry = [
        fullAddress,
        [record.city, record.state, record.postal_code, record.country || 'US']
          .filter(Boolean)
          .join(', '),
      ].filter(Boolean);

      for (const q of queriesToTry) {
        const nomUrl = new URL('https://nominatim.openstreetmap.org/search');
        nomUrl.searchParams.set('q', q);
        nomUrl.searchParams.set('format', 'jsonv2');
        nomUrl.searchParams.set('limit', '1');
        nomUrl.searchParams.set('addressdetails', '0');

        const nomRes = await fetch(nomUrl.toString(), {
          headers: {
            'User-Agent': 'ST-Remesas-Ultra-v7/1.0',
            'Accept-Language': 'es,en',
          },
          signal: AbortSignal.timeout(8000),
        });

        if (!nomRes.ok) continue;
        const rows = (await nomRes.json()) as Array<{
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
          geocodeSessionCache.set(record.id, resolved);
          res.json({ location: resolved, cached: false });
          return;
        }
      }

      res.status(404).json({
        error: 'No se encontraron coordenadas exactas para esta dirección.',
      });
    } catch (err) {
      console.error('Nominatim geocode error:', err);
      res.status(502).json({
        error: 'No se pudo consultar la ubicación en este momento.',
      });
    }
  });

  app.get('/api/maps/route', async (req, res) => {
    const fromLat = Number(req.query.fromLat);
    const fromLng = Number(req.query.fromLng);
    const toLat = Number(req.query.toLat);
    const toLng = Number(req.query.toLng);
    const mode = String(req.query.mode || 'DRIVING').toUpperCase();

    if (
      !Number.isFinite(fromLat) ||
      !Number.isFinite(fromLng) ||
      !Number.isFinite(toLat) ||
      !Number.isFinite(toLng)
    ) {
      res.status(400).json({ error: 'Coordenadas de ruta inválidas.' });
      return;
    }

    const profile = mode === 'WALKING' ? 'foot' : 'driving';
    const url = `https://router.project-osrm.org/route/v1/${profile}/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson`;

    try {
      const osrmRes = await fetch(url, {
        signal: AbortSignal.timeout(10000),
      });
      if (!osrmRes.ok) {
        res.status(502).json({ error: 'El servicio de rutas no respondió.' });
        return;
      }
      const data = (await osrmRes.json()) as {
        code?: string;
        routes?: Array<{
          distance: number;
          duration: number;
          geometry?: { coordinates: Array<[number, number]> };
        }>;
      };
      const route = data.routes?.[0];
      if (!route || !route.geometry?.coordinates?.length) {
        res.status(404).json({ error: 'No se encontró ruta entre ambos puntos.' });
        return;
      }

      res.json({
        distanceMeters: route.distance,
        durationMillis: route.duration * 1000,
        coordinates: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
      });
    } catch (err) {
      console.error('OSRM route proxy error:', err);
      res.status(502).json({ error: 'No se pudo calcular la ruta.' });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`ST Remesas Ultra v7 server running on http://0.0.0.0:${port}`);
  });
}

startServer();
