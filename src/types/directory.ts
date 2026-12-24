export interface EvidenceItem {
  source_id?: string;
  provider?: string;
  source_file?: string;
  sheet?: string;
  row?: number | string;
  url?: string;
  observed_at?: string;
  original_name?: string;
  original_address?: string;
  provider_location_id?: string;
  status_text?: string;
  detail?: string;
  note?: string;
}

export interface RecordProfiles {
  website?: string;
  google_maps?: string;
  facebook?: string;
  instagram?: string;
  osm?: string;
}

export type RecordOrigin = 'vercel' | 'both' | 'drive' | 'github' | 'commercial';

export interface DirectoryRecord {
  id: string;
  source_ids?: string[];
  name: string;
  aliases?: string[];
  address: string;
  city: string;
  city_aliases?: string[];
  state: string;
  postal_code: string;
  country: string;
  phone?: string;
  alternate_phones?: string[];
  contact_observed_at?: string;
  category: string;
  providers: string[];
  remittance_status: 'source_listed' | 'pending' | string;
  inclusion_basis?: string;
  ownership_status?: string;
  independence_status?: string;
  notes?: string;
  evidence?: EvidenceItem[];
  lat?: number;
  lng?: number;
  // Unified v6 Drive + GitHub enrichment fields
  owner?: string;
  website?: string;
  profiles?: RecordProfiles;
  origin?: RecordOrigin;
  origin_label?: string;
  drive_source?: string;
  archive_tier?: 0 | 1 | 2 | 3;
  qa_status?: string;
  provider_id?: string;
  evidence_url?: string;
  has_gps?: boolean;
}

export interface PriorityStateConfig {
  code: string;
  name: string;
  priority: number;
  cities: string[];
}

export interface ResolvedLocation {
  id: string;
  lat: number;
  lng: number;
  placeId?: string;
  formattedAddress?: string;
  displayName?: string;
  rating?: number;
  userRatingCount?: number;
  googleMapsURI?: string;
  openNow?: boolean | null;
  source: 'exact_gps' | 'google_places' | 'google_geocoding' | 'photon' | 'osm_nominatim';
  resolvedAt: number;
}

export interface MapBoundsFilter {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface ProximityFilter {
  lat: number;
  lng: number;
  radiusKm: number;
}

export interface SearchFilters {
  query: string;
  scope: 'priority' | 'all';
  country?: string;
  state: string;
  provider: string;
  category: string;
  status: 'all' | 'source_listed' | 'pending';
  origin?: 'all' | RecordOrigin;
  gpsOnly?: boolean;
  ownersOnly?: boolean;
  phoneOnly?: boolean;
  includeCommercial?: boolean;
  bounds?: MapBoundsFilter | null;
  near?: ProximityFilter | null;
  sort: 'priority' | 'gps' | 'name' | 'city' | 'owner';
}

export interface DirectoryMetadata {
  updated_at?: string;
  source_observed_at?: string;
  description?: string;
  source_notes?: Array<string | { title?: string; detail?: string; description?: string }>;
}

export interface DirectoryFacets {
  countries: Array<{ code: string; name: string; count: number }>;
  states: Array<{ code: string; name: string; count: number }>;
  providers: Array<{ name: string; count: number }>;
  categories: Array<{ name: string; count: number }>;
  origins: Array<{ code: RecordOrigin; label: string; count: number }>;
}

export interface DirectoryStats {
  totalAll: number;
  totalPriority: number;
  totalWithGps: number;
  totalWithPhone?: number;
  totalEnriched: number;
  totalVercel: number;
  totalDriveExclusive: number;
  totalGithubExclusive: number;
  sourcesIntegrated: number;
  rawRowsScanned: number;
  shardCount: number;
  generatedAt: string;
  totalWithOwner?: number;
  /** Total fichas del catálogo comercial disponibles (manifest), cargadas o no. */
  totalCommercialAvailable?: number;
  /** Fichas comerciales ya cargadas en memoria. */
  totalCommercialLoaded?: number;
}

export interface TopCityEntry {
  city: string;
  state: string;
  country: string;
  count: number;
}

export interface MapPoint {
  id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
  lat: number;
  lng: number;
  origin: RecordOrigin;
  providers: string[];
  category: string;
  phone?: string;
  owner?: string;
  website?: string;
  remittance_status: string;
}

export interface SearchApiResponse {
  items: DirectoryRecord[];
  total: number;
  totalPriority: number;
  totalAll: number;
  totalWithGps: number;
  page: number;
  pageSize: number;
  totalPages: number;
  facets: DirectoryFacets;
  stats: DirectoryStats;
  topCities: TopCityEntry[];
  priorityStates: PriorityStateConfig[];
  metadata: DirectoryMetadata;
  syncedAt: string;
  sourceUrl: string;
}

export interface RouteSummary {
  destinationId: string;
  destinationName: string;
  distanceMeters: number;
  durationMillis: number;
  travelMode: 'DRIVING' | 'WALKING';
}
