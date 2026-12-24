import type {
  DirectoryRecord,
  PriorityStateConfig,
  RecordOrigin,
  RecordProfiles,
  SearchFilters,
} from '../types/directory';

export const DEFAULT_PRIORITY_STATES: PriorityStateConfig[] = [
  {
    code: 'NC',
    name: 'Carolina del Norte',
    priority: 1,
    cities: ['Charlotte', 'Raleigh', 'Durham', 'Greensboro', 'Winston-Salem'],
  },
  {
    code: 'CA',
    name: 'California',
    priority: 2,
    cities: ['Los Angeles', 'Santa Ana', 'San Diego', 'San Jose', 'Fresno', 'Sacramento'],
  },
  {
    code: 'FL',
    name: 'Florida',
    priority: 3,
    cities: ['Miami', 'Hialeah', 'Orlando', 'Kissimmee', 'Tampa', 'Jacksonville'],
  },
  {
    code: 'GA',
    name: 'Georgia',
    priority: 4,
    cities: ['Atlanta', 'Norcross', 'Doraville', 'Gainesville', 'Dalton', 'Marietta'],
  },
];

export const COUNTRY_NAMES_ES: Record<string, string> = {
  US: 'Estados Unidos',
  CA: 'Canadá',
  MX: 'México',
  PR: 'Puerto Rico',
};

export const STATE_NAMES_ES: Record<string, string> = {
  AL: 'Alabama',
  AK: 'Alaska',
  AZ: 'Arizona',
  AR: 'Arkansas',
  CA: 'California',
  CO: 'Colorado',
  CT: 'Connecticut',
  DE: 'Delaware',
  DC: 'Distrito de Columbia',
  FL: 'Florida',
  GA: 'Georgia',
  HI: 'Hawái',
  ID: 'Idaho',
  IL: 'Illinois',
  IN: 'Indiana',
  IA: 'Iowa',
  KS: 'Kansas',
  KY: 'Kentucky',
  LA: 'Luisiana',
  ME: 'Maine',
  MD: 'Maryland',
  MA: 'Massachusetts',
  MI: 'Míchigan',
  MN: 'Minnesota',
  MS: 'Misisipi',
  MO: 'Misuri',
  MT: 'Montana',
  NE: 'Nebraska',
  NV: 'Nevada',
  NH: 'Nuevo Hampshire',
  NJ: 'Nueva Jersey',
  NM: 'Nuevo México',
  NY: 'Nueva York',
  NC: 'Carolina del Norte',
  ND: 'Dakota del Norte',
  OH: 'Ohio',
  OK: 'Oklahoma',
  OR: 'Oregón',
  PA: 'Pensilvania',
  RI: 'Rhode Island',
  SC: 'Carolina del Sur',
  SD: 'Dakota del Sur',
  TN: 'Tennessee',
  TX: 'Texas',
  UT: 'Utah',
  VT: 'Vermont',
  VA: 'Virginia',
  WA: 'Washington',
  WV: 'Virginia Occidental',
  WI: 'Wisconsin',
  WY: 'Wyoming',
  PR: 'Puerto Rico',
  GU: 'Guam',
  VI: 'Islas Vírgenes',
  AB: 'Alberta',
  BC: 'Columbia Británica',
  ON: 'Ontario',
  QC: 'Quebec',
  MB: 'Manitoba',
  SK: 'Saskatchewan',
  NS: 'Nueva Escocia',
  NB: 'Nuevo Brunswick',
  NL: 'Terranova y Labrador',
  PE: 'Isla del Príncipe Eduardo',
  NT: 'Territorios del Noroeste',
  YT: 'Yukón',
  NU: 'Nunavut',
  AGU: 'Aguascalientes',
  BCN: 'Baja California',
  BCS: 'Baja California Sur',
  CAM: 'Campeche',
  CHH: 'Chihuahua',
  CHP: 'Chiapas',
  CMX: 'Ciudad de México',
  COA: 'Coahuila',
  COL: 'Colima',
  DUR: 'Durango',
  GRO: 'Guerrero',
  GUA: 'Guanajuato',
  HID: 'Hidalgo',
  JAL: 'Jalisco',
  MEX: 'Estado de México',
  MIC: 'Michoacán',
  MOR: 'Morelos',
  NAY: 'Nayarit',
  NLE: 'Nuevo León',
  OAX: 'Oaxaca',
  PUE: 'Puebla',
  QUE: 'Querétaro',
  ROO: 'Quintana Roo',
  SIN: 'Sinaloa',
  SLP: 'San Luis Potosí',
  SON: 'Sonora',
  TAB: 'Tabasco',
  TAM: 'Tamaulipas',
  TLA: 'Tlaxcala',
  VER: 'Veracruz',
  YUC: 'Yucatán',
  ZAC: 'Zacatecas',
};

export interface MapViewportPreset {
  center: { lat: number; lng: number };
  zoom: number;
}

/**
 * Geographic camera centers used strictly for framing map regions/states
 * when filtering — never used as fabricated business coordinates.
 */
export const STATE_CAMERA_CENTERS: Record<string, MapViewportPreset> = {
  ALL: { center: { lat: 37.5, lng: -96.5 }, zoom: 4 },
  US: { center: { lat: 37.8, lng: -95.5 }, zoom: 4 },
  CA_COUNTRY: { center: { lat: 53.5, lng: -98.0 }, zoom: 4 },
  MX_COUNTRY: { center: { lat: 24.5, lng: -102.5 }, zoom: 5 },
  PR_COUNTRY: { center: { lat: 18.22, lng: -66.45 }, zoom: 9 },
  PRIORITY: { center: { lat: 35.55, lng: -79.85 }, zoom: 6 },
  AL: { center: { lat: 32.8, lng: -86.8 }, zoom: 7 },
  AR: { center: { lat: 34.9, lng: -92.4 }, zoom: 7 },
  AZ: { center: { lat: 33.45, lng: -112.07 }, zoom: 7 },
  CA: { center: { lat: 36.1, lng: -119.5 }, zoom: 6 },
  CO: { center: { lat: 39.55, lng: -105.78 }, zoom: 7 },
  FL: { center: { lat: 27.95, lng: -81.65 }, zoom: 6 },
  GA: { center: { lat: 33.4, lng: -83.8 }, zoom: 7 },
  IL: { center: { lat: 41.85, lng: -87.65 }, zoom: 7 },
  MA: { center: { lat: 42.3, lng: -71.8 }, zoom: 8 },
  MI: { center: { lat: 43.3, lng: -84.5 }, zoom: 7 },
  NC: { center: { lat: 35.55, lng: -79.4 }, zoom: 7 },
  NJ: { center: { lat: 40.15, lng: -74.5 }, zoom: 8 },
  NV: { center: { lat: 36.17, lng: -115.14 }, zoom: 7 },
  NY: { center: { lat: 40.75, lng: -73.98 }, zoom: 8 },
  OH: { center: { lat: 40.4, lng: -82.9 }, zoom: 7 },
  PA: { center: { lat: 40.9, lng: -77.8 }, zoom: 7 },
  PR: { center: { lat: 18.22, lng: -66.45 }, zoom: 9 },
  SC: { center: { lat: 33.85, lng: -80.95 }, zoom: 7 },
  TN: { center: { lat: 35.85, lng: -86.35 }, zoom: 7 },
  TX: { center: { lat: 31.4, lng: -98.8 }, zoom: 6 },
  VA: { center: { lat: 37.54, lng: -77.44 }, zoom: 7 },
  WA: { center: { lat: 47.4, lng: -120.5 }, zoom: 7 },
  ON: { center: { lat: 43.7, lng: -79.4 }, zoom: 7 },
  QC: { center: { lat: 45.55, lng: -73.6 }, zoom: 7 },
  BC: { center: { lat: 49.28, lng: -123.12 }, zoom: 8 },
  AB: { center: { lat: 51.05, lng: -114.07 }, zoom: 7 },
  BCN: { center: { lat: 32.52, lng: -117.02 }, zoom: 8 },
  NLE: { center: { lat: 25.68, lng: -100.31 }, zoom: 8 },
  CHH: { center: { lat: 28.63, lng: -106.08 }, zoom: 7 },
  TAM: { center: { lat: 25.8, lng: -97.9 }, zoom: 7 },
  SON: { center: { lat: 29.07, lng: -110.95 }, zoom: 7 },
  COA: { center: { lat: 25.43, lng: -101.0 }, zoom: 7 },
};

export function getStateDisplayName(code: string): string {
  const upper = cleanString(code).toUpperCase();
  return STATE_NAMES_ES[upper] || upper;
}

export function getCountryDisplayName(code: string): string {
  const upper = cleanString(code).toUpperCase();
  return COUNTRY_NAMES_ES[upper] || upper;
}

export function getOriginDisplayLabel(origin?: RecordOrigin | string): string {
  switch (origin) {
    case 'both':
      return 'Base viva + Drive';
    case 'drive':
      return 'Google Drive';
    case 'github':
      return 'Base GitHub';
    case 'commercial':
      return 'Base comercial';
    case 'vercel':
    default:
      return 'Base viva ST';
  }
}

export function parseValidCoords(
  rawLat: unknown,
  rawLng: unknown
): { lat: number; lng: number } | null {
  if (
    rawLat === '' ||
    rawLat == null ||
    rawLng === '' ||
    rawLng == null ||
    typeof rawLat === 'boolean' ||
    typeof rawLng === 'boolean'
  ) {
    return null;
  }
  const sLat = String(rawLat).trim();
  const sLng = String(rawLng).trim();
  if (!sLat || !sLng) return null;

  const lat = Number(sLat);
  const lng = Number(sLng);
  if (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    (Math.abs(lat) >= 0.0001 || Math.abs(lng) >= 0.0001)
  ) {
    return { lat, lng };
  }
  return null;
}

export function cleanStreetForGeocode(rawAddress: unknown): string {
  let s = cleanString(rawAddress);
  if (!s) return '';
  s = s.split(/\r?\n/)[0].trim();
  s = s.replace(
    /\s+(?:SUITE|STE|UNIT|APT|APARTMENT|BLDG|BUILDING|FLOOR|FL|ROOM|RM|SPACE|SPC|LOC|LOCAL)\b.*$/i,
    ''
  );
  s = s.replace(/\s*#\s*[A-Za-z0-9-]+.*$/i, '');
  s = s.replace(/\b(DR|AVE|BLVD|RD|LN|PKWY|HWY)\s+ST\b$/i, '$1');
  s = s.replace(/[,;]\s*[A-Za-z0-9]{1,4}(?:\s*,\s*[A-Za-z0-9]{1,4})*$/, '');
  return s.replace(/\s{2,}/g, ' ').trim();
}

export function mergeProfileUrl(
  profilesObj: RecordProfiles | undefined,
  rawUrl: unknown
): RecordProfiles | undefined {
  const u = cleanString(rawUrl);
  if (!/^https?:\/\//i.test(u)) return profilesObj;
  const target: RecordProfiles = profilesObj ? { ...profilesObj } : {};
  if (/google\.com\/maps|goo\.gl\/maps|maps\.app\.goo\.gl/i.test(u)) {
    if (!target.google_maps) target.google_maps = u;
  } else if (/facebook\.com/i.test(u)) {
    if (!target.facebook) target.facebook = u;
  } else if (/instagram\.com|tiktok\.com/i.test(u)) {
    if (!target.instagram) target.instagram = u;
  } else if (/openstreetmap\.org/i.test(u)) {
    if (!target.osm) target.osm = u;
  } else if (!target.website) {
    target.website = u;
  }
  return Object.keys(target).length ? target : undefined;
}

export function normalizeText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function digitsOnly(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\D/g, '');
}

export function cleanString(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

export function getRecordProviders(record: DirectoryRecord): string[] {
  if (!Array.isArray(record.providers)) return [];
  return record.providers.map(cleanString).filter(Boolean);
}

export function getRemittanceStatusLabel(status: string): string {
  if (status === 'source_listed') {
    return 'En el listado aportado · vigencia por confirmar';
  }
  return 'Servicio de remesas por confirmar';
}

export function buildFullAddress(record: DirectoryRecord): string {
  return [
    cleanString(record.address),
    cleanString(record.city),
    cleanString(record.state),
    cleanString(record.postal_code),
    cleanString(record.country) || 'USA',
  ]
    .filter(Boolean)
    .join(', ');
}

export interface IndexedRecord {
  record: DirectoryRecord;
  searchBlob: string;
  phoneBlob: string;
  normalizedCountry: string;
  normalizedState: string;
  normalizedCity: string;
  normalizedName: string;
  normalizedCategory: string;
  normalizedProviders: string[];
  normalizedOrigin: RecordOrigin;
  hasGps: boolean;
  hasOwner: boolean;
}

export function hasOwnerName(record: Pick<DirectoryRecord, 'owner'>): boolean {
  return cleanString(record.owner).length > 1;
}

export function indexRecord(record: DirectoryRecord): IndexedRecord {
  const providers = getRecordProviders(record);
  const aliases = Array.isArray(record.aliases) ? record.aliases : [];
  const cityAliases = Array.isArray(record.city_aliases) ? record.city_aliases : [];
  const altPhones = Array.isArray(record.alternate_phones) ? record.alternate_phones : [];
  const normalizedState = cleanString(record.state).toUpperCase();
  const normalizedCountry = cleanString(record.country).toUpperCase() || 'US';
  const coords = parseValidCoords(record.lat, record.lng);
  const hasGps = Boolean(coords || record.has_gps);
  const normalizedOrigin: RecordOrigin = record.origin || 'vercel';

  const searchBlob = normalizeText(
    [
      record.name,
      ...aliases,
      record.address,
      record.city,
      ...cityAliases,
      normalizedState,
      STATE_NAMES_ES[normalizedState] || '',
      normalizedCountry,
      COUNTRY_NAMES_ES[normalizedCountry] || '',
      record.postal_code,
      record.phone,
      ...altPhones,
      record.owner,
      record.drive_source,
      record.provider_id,
      record.category,
      ...providers,
    ].join(' ')
  );

  const phoneBlob = [record.phone, ...altPhones]
    .map(digitsOnly)
    .filter(Boolean)
    .join(' ');

  return {
    record,
    searchBlob,
    phoneBlob,
    normalizedCountry,
    normalizedState,
    normalizedCity: normalizeText(record.city),
    normalizedName: normalizeText(record.name),
    normalizedCategory: cleanString(record.category),
    normalizedProviders: providers,
    normalizedOrigin,
    hasGps,
    hasOwner: hasOwnerName(record),
  };
}

export function filterAndSortIndexedRecords(
  indexed: IndexedRecord[],
  filters: SearchFilters,
  priorityStates: PriorityStateConfig[] = DEFAULT_PRIORITY_STATES
): DirectoryRecord[] {
  const priorityRankByCode: Record<string, number> = {};
  priorityStates.forEach((item, index) => {
    priorityRankByCode[item.code.toUpperCase()] = index;
  });

  const normalizedQuery = normalizeText(filters.query);
  const queryTokens = normalizedQuery ? normalizedQuery.split(' ').filter(Boolean) : [];
  const queryDigits = digitsOnly(filters.query);
  const targetCountry = cleanString(filters.country).toUpperCase();
  const targetState = cleanString(filters.state).toUpperCase();
  const targetProvider = cleanString(filters.provider);
  const targetCategory = cleanString(filters.category);
  const targetStatus = filters.status || 'all';
  const targetOrigin = filters.origin || 'all';
  const gpsOnly = Boolean(filters.gpsOnly);
  const ownersOnly = Boolean(filters.ownersOnly);
  const phoneOnly = Boolean(filters.phoneOnly);
  const includeCommercial = Boolean(
    filters.includeCommercial || targetOrigin === 'commercial'
  );
  const bounds = filters.bounds || null;
  const near =
    filters.near &&
    Number.isFinite(filters.near.lat) &&
    Number.isFinite(filters.near.lng) &&
    Number.isFinite(filters.near.radiusKm) &&
    filters.near.radiusKm > 0
      ? filters.near
      : null;

  const matches: IndexedRecord[] = [];
  const nearDistancesKm = near ? new Map<string, number>() : null;

  for (const item of indexed) {
    if (!includeCommercial && item.normalizedOrigin === 'commercial') {
      continue;
    }

    if (filters.scope === 'priority' && !targetState && !targetCountry && !bounds && !near) {
      if (priorityRankByCode[item.normalizedState] === undefined) {
        continue;
      }
    }

    if (targetCountry && item.normalizedCountry !== targetCountry) {
      continue;
    }

    if (targetState && item.normalizedState !== targetState) {
      continue;
    }

    if (targetOrigin !== 'all' && item.normalizedOrigin !== targetOrigin) {
      continue;
    }

    if (gpsOnly && !item.hasGps) {
      continue;
    }

    if (ownersOnly && !item.hasOwner) {
      continue;
    }

    if (phoneOnly && item.phoneBlob.length < 7) {
      continue;
    }

    if (bounds) {
      const lat = item.record.lat;
      const lng = item.record.lng;
      if (
        lat == null ||
        lng == null ||
        lat < bounds.south ||
        lat > bounds.north ||
        lng < bounds.west ||
        lng > bounds.east
      ) {
        continue;
      }
    }

    if (near && nearDistancesKm) {
      const lat = item.record.lat;
      const lng = item.record.lng;
      if (lat == null || lng == null) {
        continue;
      }
      const distKm = calculateHaversineKm(near, { lat, lng });
      if (distKm > near.radiusKm) {
        continue;
      }
      nearDistancesKm.set(item.record.id, distKm);
    }

    if (targetProvider && !item.normalizedProviders.includes(targetProvider)) {
      continue;
    }

    if (targetCategory && item.normalizedCategory !== targetCategory) {
      continue;
    }

    if (targetStatus === 'source_listed' && item.record.remittance_status !== 'source_listed') {
      continue;
    }
    if (targetStatus === 'pending' && item.record.remittance_status === 'source_listed') {
      continue;
    }

    if (queryTokens.length > 0) {
      const textMatch = queryTokens.every((token) => item.searchBlob.includes(token));
      const phoneMatch = queryDigits.length >= 4 && item.phoneBlob.includes(queryDigits);
      if (!textMatch && !phoneMatch) {
        continue;
      }
    }

    matches.push(item);
  }

  matches.sort((a, b) => {
    if (nearDistancesKm) {
      const da = nearDistancesKm.get(a.record.id) ?? Number.MAX_SAFE_INTEGER;
      const db = nearDistancesKm.get(b.record.id) ?? Number.MAX_SAFE_INTEGER;
      if (Math.abs(da - db) > 0.01) return da - db;
    }
    if (filters.sort === 'owner') {
      if (a.hasOwner !== b.hasOwner) return a.hasOwner ? -1 : 1;
      if (a.hasGps !== b.hasGps) return a.hasGps ? -1 : 1;
      return a.normalizedName.localeCompare(b.normalizedName, 'es');
    }
    if (filters.sort === 'gps') {
      if (a.hasGps !== b.hasGps) return a.hasGps ? -1 : 1;
      const tierA = a.record.archive_tier ?? 0;
      const tierB = b.record.archive_tier ?? 0;
      if (tierA !== tierB) return tierA - tierB;
    }
    if (filters.sort === 'name') {
      return a.normalizedName.localeCompare(b.normalizedName, 'es');
    }
    if (filters.sort === 'city') {
      return (
        a.normalizedCity.localeCompare(b.normalizedCity, 'es') ||
        a.normalizedName.localeCompare(b.normalizedName, 'es')
      );
    }
    const rankA = priorityRankByCode[a.normalizedState] ?? Number.MAX_SAFE_INTEGER;
    const rankB = priorityRankByCode[b.normalizedState] ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    const tierA = a.record.archive_tier ?? 0;
    const tierB = b.record.archive_tier ?? 0;
    if (tierA !== tierB) return tierA - tierB;
    if (a.hasOwner !== b.hasOwner) return a.hasOwner ? -1 : 1;
    if (a.hasGps !== b.hasGps) return a.hasGps ? -1 : 1;
    return (
      a.normalizedCity.localeCompare(b.normalizedCity, 'es') ||
      a.normalizedName.localeCompare(b.normalizedName, 'es')
    );
  });

  return matches.map((m) => m.record);
}

export function calculateHaversineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  const km = meters / 1000;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

export function formatDuration(millis: number): string {
  if (!Number.isFinite(millis) || millis <= 0) return '—';
  const totalMinutes = Math.max(1, Math.round(millis / 60000));
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
}

export function sanitizeCsvCell(value: unknown): string {
  let cell = cleanString(value).replace(/\r?\n/g, ' ');
  if (/^[\s]*[=+\-@]/.test(cell) || /^[\t\r]/.test(cell)) {
    cell = "'" + cell;
  }
  return `"${cell.replace(/"/g, '""')}"`;
}

export function buildCsvExport(records: DirectoryRecord[]): string {
  const columns = [
    'ID',
    'Negocio',
    'Dirección',
    'Ciudad',
    'Estado',
    'Código postal',
    'País',
    'Tipo',
    'Compañías de remesas',
    'Evidencia de remesas',
    'Teléfono publicado',
    'Titular / Responsable',
    'Origen',
    'Fuente',
    'Latitud',
    'Longitud',
    'Sitio web / Maps',
    'Nota del archivo aportado',
  ];

  const rows = records.map((record) => [
    record.id,
    record.name,
    record.address,
    record.city,
    record.state,
    record.postal_code,
    record.country,
    record.category,
    getRecordProviders(record).join('; '),
    getRemittanceStatusLabel(record.remittance_status),
    record.phone || '',
    record.owner || '',
    getOriginDisplayLabel(record.origin),
    record.drive_source || '',
    record.lat != null ? String(record.lat) : '',
    record.lng != null ? String(record.lng) : '',
    record.website || record.profiles?.website || record.profiles?.google_maps || '',
    record.notes || '',
  ]);

  return '\uFEFF' + [columns, ...rows].map((row) => row.map(sanitizeCsvCell).join(',')).join('\r\n');
}

export function extractUsStateCodeFromAddress(formattedAddress: string): string | null {
  const match = formattedAddress.match(
    /,\s*([A-Z]{2})(?:\s+\d{5})?(?:,\s*(?:USA|United States|Estados Unidos|EE\.\s*UU\.))?/i
  );
  if (!match) return null;
  const code = match[1].toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

export function extractCityFromAddress(formattedAddress: string): string | null {
  const parts = formattedAddress
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 3) {
    if (/\b[A-Z]{2}\b/.test(parts[parts.length - 2])) {
      return parts[parts.length - 3] || null;
    }
  }
  if (parts.length === 2 && /\b[A-Z]{2}\b/.test(parts[1])) {
    return parts[0] || null;
  }
  return null;
}

export const RECENT_SEARCHES_STORAGE_KEY = 'st_remesas_recent_searches_v1';
export const MAX_RECENT_SEARCHES = 6;

export interface RecentPlaceSnapshot {
  label: string;
  formattedAddress: string;
  lat: number;
  lng: number;
}

export interface RecentSearchEntry {
  id: string;
  kind: 'query' | 'record' | 'place';
  label: string;
  sublabel: string;
  query: string;
  state?: string;
  timestamp: number;
  record?: DirectoryRecord;
  place?: RecentPlaceSnapshot;
}

export function upsertRecentSearch(
  existing: RecentSearchEntry[],
  entry: Omit<RecentSearchEntry, 'timestamp'> & { timestamp?: number },
  maxItems: number = MAX_RECENT_SEARCHES
): RecentSearchEntry[] {
  const cleanedLabel = cleanString(entry.label);
  if (!cleanedLabel) return existing;

  const normalizedEntryKey = `${entry.kind}:${normalizeText(cleanedLabel)}`;
  const nextEntry: RecentSearchEntry = {
    ...entry,
    label: cleanedLabel,
    sublabel: cleanString(entry.sublabel),
    query: cleanString(entry.query) || cleanedLabel,
    timestamp: entry.timestamp ?? Date.now(),
  };

  const filtered = existing.filter((item) => {
    if (item.id === nextEntry.id) return false;
    const itemKey = `${item.kind}:${normalizeText(item.label)}`;
    return itemKey !== normalizedEntryKey;
  });

  return [nextEntry, ...filtered].slice(0, Math.max(1, maxItems));
}

export function removeRecentSearchById(
  existing: RecentSearchEntry[],
  id: string
): RecentSearchEntry[] {
  return existing.filter((item) => item.id !== id);
}

export function parseRecentSearchesJson(raw: string | null): RecentSearchEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: RecentSearchEntry[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        (item.kind === 'query' || item.kind === 'record' || item.kind === 'place') &&
        typeof item.label === 'string' &&
        cleanString(item.label).length > 0
      ) {
        valid.push({
          id: item.id,
          kind: item.kind,
          label: cleanString(item.label),
          sublabel: cleanString(item.sublabel),
          query: cleanString(item.query) || cleanString(item.label),
          state: typeof item.state === 'string' ? cleanString(item.state) : undefined,
          timestamp: typeof item.timestamp === 'number' ? item.timestamp : Date.now(),
          record: item.record && typeof item.record === 'object' ? item.record : undefined,
          place:
            item.place &&
            typeof item.place === 'object' &&
            typeof item.place.lat === 'number' &&
            typeof item.place.lng === 'number'
              ? {
                  label: cleanString(item.place.label) || cleanString(item.label),
                  formattedAddress: cleanString(item.place.formattedAddress),
                  lat: item.place.lat,
                  lng: item.place.lng,
                }
              : undefined,
        });
      }
    }
    return valid.slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}
