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
  source: 'google_places' | 'google_geocoding';
  resolvedAt: number;
}

export interface SearchFilters {
  query: string;
  scope: 'priority' | 'all';
  state: string;
  provider: string;
  category: string;
  status: 'all' | 'source_listed' | 'pending';
  sort: 'priority' | 'name' | 'city';
}

export interface DirectoryMetadata {
  updated_at?: string;
  source_observed_at?: string;
  description?: string;
  source_notes?: Array<string | { title?: string; detail?: string; description?: string }>;
}

export interface DirectoryFacets {
  states: Array<{ code: string; count: number }>;
  providers: Array<{ name: string; count: number }>;
  categories: Array<{ name: string; count: number }>;
}

export interface SearchApiResponse {
  items: DirectoryRecord[];
  total: number;
  totalPriority: number;
  totalAll: number;
  page: number;
  pageSize: number;
  totalPages: number;
  facets: DirectoryFacets;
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
