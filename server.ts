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
  getRecordProviders,
  indexRecord,
  type IndexedRecord,
} from './src/utils/directoryLogic.ts';
import type {
  DirectoryFacets,
  DirectoryMetadata,
  DirectoryRecord,
  PriorityStateConfig,
  ResolvedLocation,
  SearchFilters,
} from './src/types/directory.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ST_REMESAS_ORIGIN = 'https://st-remesas.vercel.app';
const GITHUB_FALLBACK_URL =
  'https://sanestoker1126-lab.github.io/st-locations-/data/locations.json';

interface DirectoryCache {
  records: DirectoryRecord[];
  indexed: IndexedRecord[];
  facets: DirectoryFacets;
  metadata: DirectoryMetadata;
  priorityStates: PriorityStateConfig[];
  totalPriority: number;
  syncedAt: string;
  sourceUrl: string;
}

let directoryCache: DirectoryCache | null = null;
let directoryLoadPromise: Promise<DirectoryCache> | null = null;

// Ephemeral in-memory geocode cache for the current server session (never persisted to disk)
const geocodeSessionCache = new Map<string, ResolvedLocation>();

function getMapsApiKey(): string {
  return (
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    process.env.GOOGLE_MAPS_API_KEY ||
    ''
  ).trim();
}

function computeFacets(records: DirectoryRecord[]): DirectoryFacets {
  const stateCounts = new Map<string, number>();
  const providerCounts = new Map<string, number>();
  const categoryCounts = new Map<string, number>();

  for (const record of records) {
    const st = cleanString(record.state).toUpperCase();
    if (st) stateCounts.set(st, (stateCounts.get(st) || 0) + 1);

    const cat = cleanString(record.category);
    if (cat) categoryCounts.set(cat, (categoryCounts.get(cat) || 0) + 1);

    for (const provider of getRecordProviders(record)) {
      providerCounts.set(provider, (providerCounts.get(provider) || 0) + 1);
    }
  }

  return {
    states: [...stateCounts.entries()]
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => a.code.localeCompare(b.code)),
    providers: [...providerCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es')),
    categories: [...categoryCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es')),
  };
}

async function fetchLiveStRemesasDirectory(): Promise<DirectoryCache> {
  const priorityCodes = new Set(DEFAULT_PRIORITY_STATES.map((s) => s.code));

  try {
    // Fetch all 27 live shards + incremental update directly from st-remesas.vercel.app
    const shardIndices = Array.from({ length: 27 }, (_, i) =>
      String(i).padStart(3, '0')
    );

    const [shards, importRes] = await Promise.all([
      Promise.all(
        shardIndices.map(async (idx) => {
          const res = await fetch(`${ST_REMESAS_ORIGIN}/data/${idx}.txt`, {
            signal: AbortSignal.timeout(15000),
          });
          if (!res.ok) {
            throw new Error(`Shard ${idx} failed (${res.status})`);
          }
          return res.text();
        })
      ),
      fetch(`${ST_REMESAS_ORIGIN}/data/import-2026-11-13.json`, {
        signal: AbortSignal.timeout(15000),
      }),
    ]);

    const baseData = JSON.parse(shards.join('')) as {
      records: DirectoryRecord[];
      metadata?: DirectoryMetadata;
    };

    const merged = new Map<string, DirectoryRecord>();
    for (const record of baseData.records || []) {
      if (record && typeof record === 'object' && record.id) {
        merged.set(record.id, record);
      }
    }

    let metadata: DirectoryMetadata = baseData.metadata || {};
    if (importRes.ok) {
      const imported = (await importRes.json()) as {
        updates?: DirectoryRecord[];
        records?: DirectoryRecord[];
        metadata?: DirectoryMetadata;
      };
      for (const record of [
        ...(imported.updates || []),
        ...(imported.records || []),
      ]) {
        if (record && typeof record === 'object' && record.id) {
          merged.set(record.id, record);
        }
      }
      if (imported.metadata) {
        metadata = imported.metadata;
      }
    }

    const records = [...merged.values()];
    const indexed = records.map(indexRecord);
    const totalPriority = indexed.filter((item) =>
      priorityCodes.has(item.normalizedState)
    ).length;

    return {
      records,
      indexed,
      facets: computeFacets(records),
      metadata,
      priorityStates: DEFAULT_PRIORITY_STATES,
      totalPriority,
      syncedAt: new Date().toISOString(),
      sourceUrl: ST_REMESAS_ORIGIN,
    };
  } catch (primaryError) {
    console.warn(
      'Primary st-remesas.vercel.app sync failed, falling back to GitHub dataset:',
      primaryError instanceof Error ? primaryError.message : primaryError
    );

    const fallbackRes = await fetch(GITHUB_FALLBACK_URL, {
      signal: AbortSignal.timeout(15000),
    });
    if (!fallbackRes.ok) {
      throw new Error(`Fallback dataset failed (${fallbackRes.status})`);
    }
    const fallbackData = (await fallbackRes.json()) as {
      records: DirectoryRecord[];
      metadata?: DirectoryMetadata;
    };
    const records = (fallbackData.records || []).filter(
      (r) => r && typeof r === 'object' && r.id
    );
    const indexed = records.map(indexRecord);
    const totalPriority = indexed.filter((item) =>
      priorityCodes.has(item.normalizedState)
    ).length;

    return {
      records,
      indexed,
      facets: computeFacets(records),
      metadata: fallbackData.metadata || {},
      priorityStates: DEFAULT_PRIORITY_STATES,
      totalPriority,
      syncedAt: new Date().toISOString(),
      sourceUrl: GITHUB_FALLBACK_URL,
    };
  }
}

async function getDirectory(forceRefresh = false): Promise<DirectoryCache> {
  if (!forceRefresh && directoryCache) {
    return directoryCache;
  }
  if (!forceRefresh && directoryLoadPromise) {
    return directoryLoadPromise;
  }
  directoryLoadPromise = fetchLiveStRemesasDirectory()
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Pre-warm ST Remesas directory cache in the background on startup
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
      'ais-pre-2vss37qxy37crdoevyfztv-891620797090.us-east1.run.app';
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
      { loc: `${baseUrl}/?state=NC`, priority: '0.9', changefreq: 'daily' },
      { loc: `${baseUrl}/?state=CA`, priority: '0.9', changefreq: 'daily' },
      { loc: `${baseUrl}/?state=FL`, priority: '0.9', changefreq: 'daily' },
      { loc: `${baseUrl}/?state=GA`, priority: '0.9', changefreq: 'daily' },
      { loc: `${baseUrl}/?scope=all`, priority: '0.8', changefreq: 'daily' },
      { loc: `${baseUrl}/?provider=Barri`, priority: '0.8', changefreq: 'weekly' },
      { loc: `${baseUrl}/?provider=MoneyGram`, priority: '0.8', changefreq: 'weekly' },
      { loc: `${baseUrl}/?provider=Intermex`, priority: '0.8', changefreq: 'weekly' },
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

  app.get('/api/st-remesas/search', async (req, res) => {
    try {
      const dir = await getDirectory();

      const rawScope = String(req.query.scope || 'priority');
      const rawStatus = String(req.query.status || 'all');
      const rawSort = String(req.query.sort || 'priority');

      const filters: SearchFilters = {
        query: String(req.query.q || '').slice(0, 160),
        scope: rawScope === 'all' ? 'all' : 'priority',
        state: String(req.query.state || '').slice(0, 4).toUpperCase(),
        provider: String(req.query.provider || '').slice(0, 120),
        category: String(req.query.category || '').slice(0, 120),
        status:
          rawStatus === 'source_listed' || rawStatus === 'pending'
            ? rawStatus
            : 'all',
        sort:
          rawSort === 'name' || rawSort === 'city' ? rawSort : 'priority',
      };

      const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
      const pageSize = Math.min(
        50,
        Math.max(1, parseInt(String(req.query.limit || '18'), 10) || 18)
      );

      const filtered = filterAndSortIndexedRecords(
        dir.indexed,
        filters,
        dir.priorityStates
      );
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(page, totalPages);
      const start = (safePage - 1) * pageSize;
      const items = filtered.slice(start, start + pageSize);

      res.json({
        items,
        total,
        totalPriority: dir.totalPriority,
        totalAll: dir.records.length,
        page: safePage,
        pageSize,
        totalPages,
        facets: dir.facets,
        priorityStates: dir.priorityStates,
        metadata: dir.metadata,
        syncedAt: dir.syncedAt,
        sourceUrl: dir.sourceUrl,
      });
    } catch (err) {
      console.error('Error searching ST Remesas directory:', err);
      res.status(502).json({
        error: 'No se pudo conectar con el directorio de ST Remesas.',
      });
    }
  });

  app.get('/api/st-remesas/export', async (req, res) => {
    try {
      const dir = await getDirectory();
      const rawScope = String(req.query.scope || 'priority');
      const rawStatus = String(req.query.status || 'all');
      const rawSort = String(req.query.sort || 'priority');

      const filters: SearchFilters = {
        query: String(req.query.q || '').slice(0, 160),
        scope: rawScope === 'all' ? 'all' : 'priority',
        state: String(req.query.state || '').slice(0, 4).toUpperCase(),
        provider: String(req.query.provider || '').slice(0, 120),
        category: String(req.query.category || '').slice(0, 120),
        status:
          rawStatus === 'source_listed' || rawStatus === 'pending'
            ? rawStatus
            : 'all',
        sort:
          rawSort === 'name' || rawSort === 'city' ? rawSort : 'priority',
      };

      const filtered = filterAndSortIndexedRecords(
        dir.indexed,
        filters,
        dir.priorityStates
      );
      res.json({ records: filtered, total: filtered.length });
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
        syncedAt: dir.syncedAt,
        sourceUrl: dir.sourceUrl,
      });
    } catch (err) {
      console.error('Sync refresh error:', err);
      res.status(502).json({ error: 'No se pudo actualizar la conexión.' });
    }
  });

  /**
   * Server-side proxy for Google Geocoding REST API (avoids browser CORS CF1).
   * Doc: https://developers.google.com/maps/documentation/geocoding/requests-geocoding?utm_campaign=gmp_mcp_codeassist_v1_aistudio
   */
  app.post('/api/maps/geocode', async (req, res) => {
    const apiKey = getMapsApiKey();
    if (!apiKey) {
      res.status(503).json({
        error: 'Clave de Google Maps Platform no configurada en el servidor.',
      });
      return;
    }

    const record = req.body?.record as DirectoryRecord | undefined;
    if (!record || typeof record.id !== 'string') {
      res.status(400).json({ error: 'Registro inválido para geocodificación.' });
      return;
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

    try {
      const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
      url.searchParams.set('address', fullAddress);
      url.searchParams.set('region', 'us');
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

      if (payload.status !== 'OK' || !payload.results?.[0]?.geometry?.location) {
        res.status(404).json({
          error:
            payload.status === 'ZERO_RESULTS'
              ? 'No se encontraron coordenadas exactas para esta dirección.'
              : payload.error_message || `Estado de geocodificación: ${payload.status}`,
          status: payload.status,
        });
        return;
      }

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
    } catch (err) {
      console.error('Geocode proxy error:', err);
      res.status(502).json({
        error: 'Error al consultar la dirección en Google Maps.',
      });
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
    console.log(`ST Remesas server running on http://0.0.0.0:${port}`);
  });
}

startServer();
