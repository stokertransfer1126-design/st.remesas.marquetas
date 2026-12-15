import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCsvExport,
  buildFullAddress,
  calculateHaversineKm,
  extractCityFromAddress,
  extractUsStateCodeFromAddress,
  filterAndSortIndexedRecords,
  formatDistance,
  formatDuration,
  indexRecord,
  normalizeText,
  parseRecentSearchesJson,
  removeRecentSearchById,
  sanitizeCsvCell,
  upsertRecentSearch,
} from './directoryLogic';
import type { DirectoryRecord } from '../types/directory';

const SAMPLE_RECORDS: DirectoryRecord[] = [
  {
    id: 'US-001',
    name: 'TIENDA MEXICANA LOS POTRILLOS',
    address: '2419 N FAYETTEVILLE ST STE B',
    city: 'ASHEBORO',
    state: 'NC',
    postal_code: '27203',
    country: 'US',
    phone: '(336) 683-0883',
    category: 'Tienda mexicana/latina',
    providers: ['Barri'],
    remittance_status: 'source_listed',
  },
  {
    id: 'US-002',
    name: 'COMPARE FOODS - APEX',
    address: '301 E WILLIAMS ST',
    city: 'APEX',
    state: 'NC',
    postal_code: '27502',
    country: 'US',
    phone: '+19193627949',
    category: 'Tienda de alimentos o conveniencia',
    providers: ['MoneyGram'],
    remittance_status: 'pending',
  },
  {
    id: 'US-003',
    name: 'LA ESTRELLA CARNICERÍA',
    address: '1200 S MAIN ST',
    city: 'SANTA ANA',
    state: 'CA',
    postal_code: '92707',
    country: 'US',
    phone: '(714) 555-0199',
    category: 'Carnicería',
    providers: ['Intermex', 'Ria'],
    remittance_status: 'source_listed',
  },
  {
    id: 'US-004',
    name: 'MERCADO SAN JOSÉ',
    address: '500 CONGRESS AVE',
    city: 'AUSTIN',
    state: 'TX',
    postal_code: '78701',
    country: 'US',
    phone: '(512) 555-0123',
    category: 'Supermercado',
    providers: ['Western Union'],
    remittance_status: 'source_listed',
  },
];

const INDEXED = SAMPLE_RECORDS.map(indexRecord);

test('normalizeText strips Spanish accents and collapses whitespace', () => {
  assert.equal(normalizeText('  Carnicería   San José  '), 'carniceria san jose');
});

test('priority scope restricts results to priority states and orders NC before CA', () => {
  const results = filterAndSortIndexedRecords(INDEXED, {
    query: '',
    scope: 'priority',
    state: '',
    provider: '',
    category: '',
    status: 'all',
    sort: 'priority',
  });
  assert.equal(results.length, 3);
  assert.equal(results[0].state, 'NC');
  assert.equal(results[0].city, 'APEX');
  assert.equal(results[1].city, 'ASHEBORO');
  assert.equal(results[2].state, 'CA');
});

test('all scope includes non-priority states like TX', () => {
  const results = filterAndSortIndexedRecords(INDEXED, {
    query: 'san jose',
    scope: 'all',
    state: '',
    provider: '',
    category: '',
    status: 'all',
    sort: 'priority',
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].id, 'US-004');
});

test('phone search matches formatted numbers by raw digits', () => {
  const results = filterAndSortIndexedRecords(INDEXED, {
    query: '3366830883',
    scope: 'all',
    state: '',
    provider: '',
    category: '',
    status: 'all',
    sort: 'priority',
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].id, 'US-001');
});

test('filters combine provider and remittance status accurately', () => {
  const results = filterAndSortIndexedRecords(INDEXED, {
    query: '',
    scope: 'priority',
    state: 'NC',
    provider: 'MoneyGram',
    category: '',
    status: 'pending',
    sort: 'name',
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].id, 'US-002');
});

test('sanitizeCsvCell neutralizes spreadsheet formula injection', () => {
  assert.equal(sanitizeCsvCell('=CMD()'), `"'=CMD()"`);
  assert.equal(sanitizeCsvCell('+19193627949'), `"'+19193627949"`);
  assert.equal(sanitizeCsvCell('Normal "Text"'), `\"Normal \"\"Text\"\"\"`);
});

test('buildCsvExport includes UTF-8 BOM and expected rows', () => {
  const csv = buildCsvExport([SAMPLE_RECORDS[0]]);
  assert.equal(csv.startsWith('\uFEFF'), true);
  assert.equal(csv.includes('TIENDA MEXICANA LOS POTRILLOS'), true);
  assert.equal(csv.includes('Barri'), true);
});

test('geospatial distance and duration formatting work cleanly', () => {
  const km = calculateHaversineKm(
    { lat: 35.7796, lng: -78.6382 }, // Raleigh
    { lat: 35.994, lng: -78.8986 } // Durham
  );
  assert.ok(km > 25 && km < 40, `Expected ~33 km, got ${km}`);
  assert.equal(formatDistance(850), '850 m');
  assert.equal(formatDistance(4250), '4.3 km');
  assert.equal(formatDuration(14 * 60000), '14 min');
  assert.equal(formatDuration(95 * 60000), '1 h 35 min');
});

test('address helpers extract US city and state cleanly', () => {
  assert.equal(extractUsStateCodeFromAddress('Charlotte, NC 28202, USA'), 'NC');
  assert.equal(extractCityFromAddress('2419 N Fayetteville St, Asheboro, NC 27203, USA'), 'Asheboro');
  assert.equal(extractCityFromAddress('Miami, FL, USA'), 'Miami');
  assert.equal(
    buildFullAddress(SAMPLE_RECORDS[0]),
    '2419 N FAYETTEVILLE ST STE B, ASHEBORO, NC, 27203, US'
  );
});

test('recent searches helpers deduplicate, cap length, remove items, and safely parse JSON', () => {
  let list = upsertRecentSearch([], {
    id: 'query:asheboro',
    kind: 'query',
    label: 'Asheboro',
    sublabel: 'Búsqueda en NC',
    query: 'Asheboro',
    state: 'NC',
    timestamp: 100,
  });
  list = upsertRecentSearch(list, {
    id: 'record:US-001',
    kind: 'record',
    label: 'TIENDA MEXICANA LOS POTRILLOS',
    sublabel: 'ASHEBORO, NC',
    query: 'TIENDA MEXICANA LOS POTRILLOS',
    record: SAMPLE_RECORDS[0],
    timestamp: 200,
  });
  // Re-inserting "asheboro" with different casing should move it to index 0 and keep length at 2
  list = upsertRecentSearch(list, {
    id: 'query:asheboro-2',
    kind: 'query',
    label: '  asheboro ',
    sublabel: 'Búsqueda reciente',
    query: 'asheboro',
    timestamp: 300,
  });

  assert.equal(list.length, 2);
  assert.equal(list[0].label, 'asheboro');
  assert.equal(list[1].id, 'record:US-001');

  const serialized = JSON.stringify(list);
  const parsed = parseRecentSearchesJson(serialized);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[1].record?.id, 'US-001');

  const afterRemove = removeRecentSearchById(parsed, parsed[0].id);
  assert.equal(afterRemove.length, 1);
  assert.equal(afterRemove[0].id, 'record:US-001');

  assert.deepEqual(parseRecentSearchesJson('invalid-json{'), []);
});

test('v6 filters support country, origin, gpsOnly, owner search, and GPS sorting', async () => {
  const { parseValidCoords, mergeProfileUrl } = await import('./directoryLogic');

  assert.deepEqual(parseValidCoords(35.2271, -80.8431), { lat: 35.2271, lng: -80.8431 });
  assert.equal(parseValidCoords(0, 0), null);
  assert.equal(parseValidCoords('', ''), null);
  assert.equal(parseValidCoords(95, -80), null);

  const mergedProfiles = mergeProfileUrl(
    mergeProfileUrl(undefined, 'https://example.com'),
    'https://www.google.com/maps/search/?api=1&query=test'
  );
  assert.equal(mergedProfiles?.website, 'https://example.com');
  assert.ok(mergedProfiles?.google_maps?.includes('google.com/maps'));

  const v6Samples: DirectoryRecord[] = [
    {
      id: 'DRV-CA-1',
      name: 'CHAPA FINANCIAL',
      address: '720 WILLOWBROOK RD',
      city: 'AIRDRIE',
      state: 'AB',
      postal_code: 'T4B 2Y9',
      country: 'CA',
      category: 'FINTRAC MSB',
      providers: ['FINTRAC MSB'],
      remittance_status: 'source_listed',
      origin: 'drive',
      owner: 'MARIA GONZALEZ',
      lat: 51.2917,
      lng: -114.0144,
      has_gps: true,
    },
    {
      id: 'GH-MX-1',
      name: 'ENVIOS MONTERREY',
      address: 'AV JUAREZ 100',
      city: 'MONTERREY',
      state: 'NLE',
      postal_code: '64000',
      country: 'MX',
      category: 'Base Maestra GitHub',
      providers: ['Western Union'],
      remittance_status: 'source_listed',
      origin: 'github',
      has_gps: false,
    },
  ];
  const v6Indexed = v6Samples.map(indexRecord);

  // Filter by country CA
  const caOnly = filterAndSortIndexedRecords(v6Indexed, {
    query: '',
    scope: 'all',
    country: 'CA',
    state: '',
    provider: '',
    category: '',
    status: 'all',
    origin: 'all',
    gpsOnly: false,
    sort: 'priority',
  });
  assert.equal(caOnly.length, 1);
  assert.equal(caOnly[0].id, 'DRV-CA-1');

  // Filter by origin github
  const ghOnly = filterAndSortIndexedRecords(v6Indexed, {
    query: '',
    scope: 'all',
    country: '',
    state: '',
    provider: '',
    category: '',
    status: 'all',
    origin: 'github',
    gpsOnly: false,
    sort: 'priority',
  });
  assert.equal(ghOnly.length, 1);
  assert.equal(ghOnly[0].id, 'GH-MX-1');

  // Filter by gpsOnly and search by owner
  const ownerMatch = filterAndSortIndexedRecords(v6Indexed, {
    query: 'maria gonzalez',
    scope: 'all',
    country: '',
    state: '',
    provider: '',
    category: '',
    status: 'all',
    origin: 'all',
    gpsOnly: true,
    sort: 'gps',
  });
  assert.equal(ownerMatch.length, 1);
  assert.equal(ownerMatch[0].id, 'DRV-CA-1');
});

test('v7 filters support ownersOnly, commercial gating, viewport bounds, and proximity radar', async () => {
  const { hasOwnerName } = await import('./directoryLogic');

  const samples: DirectoryRecord[] = [
    {
      id: 'CORE-MIAMI-OWNER',
      name: 'ENVIOS DEL SOL',
      address: '800 SW 8TH ST',
      city: 'MIAMI',
      state: 'FL',
      postal_code: '33130',
      country: 'US',
      category: 'Agente de remesas',
      providers: ['Ria', 'Barri'],
      remittance_status: 'source_listed',
      origin: 'both',
      owner: 'CARLOS MENDOZA',
      lat: 25.7655,
      lng: -80.2078,
      has_gps: true,
    },
    {
      id: 'CORE-MIAMI-NO-OWNER',
      name: 'SUPERMERCADO CALLE OCHO',
      address: '1500 SW 8TH ST',
      city: 'MIAMI',
      state: 'FL',
      postal_code: '33135',
      country: 'US',
      category: 'Supermercado',
      providers: ['MoneyGram'],
      remittance_status: 'source_listed',
      origin: 'drive',
      lat: 25.7658,
      lng: -80.2195,
      has_gps: true,
    },
    {
      id: 'COMM-MX-1',
      name: 'ABARROTES LA FRONTERA',
      address: 'AV TECNOLOGICO 200',
      city: 'MONTERREY',
      state: 'NLE',
      postal_code: '64700',
      country: 'MX',
      category: 'Abarrotes/minorista',
      providers: [],
      remittance_status: 'pending',
      origin: 'commercial',
      has_gps: false,
    },
  ];

  assert.equal(hasOwnerName(samples[0]), true);
  assert.equal(hasOwnerName(samples[1]), false);

  const indexed = samples.map(indexRecord);

  // Commercial excluded by default
  const defaultRes = filterAndSortIndexedRecords(indexed, {
    query: '',
    scope: 'all',
    state: '',
    provider: '',
    category: '',
    status: 'all',
    sort: 'priority',
  });
  assert.equal(defaultRes.length, 2);

  // Commercial included when includeCommercial is true
  const withComm = filterAndSortIndexedRecords(indexed, {
    query: '',
    scope: 'all',
    state: '',
    provider: '',
    category: '',
    status: 'all',
    includeCommercial: true,
    sort: 'priority',
  });
  assert.equal(withComm.length, 3);

  // ownersOnly returns strictly records with documented owners
  const ownersRes = filterAndSortIndexedRecords(indexed, {
    query: '',
    scope: 'all',
    state: '',
    provider: '',
    category: '',
    status: 'all',
    ownersOnly: true,
    sort: 'owner',
  });
  assert.equal(ownersRes.length, 1);
  assert.equal(ownersRes[0].id, 'CORE-MIAMI-OWNER');

  // Viewport bounds filter restricts to exact bounding box
  const boundedRes = filterAndSortIndexedRecords(indexed, {
    query: '',
    scope: 'all',
    state: '',
    provider: '',
    category: '',
    status: 'all',
    bounds: { south: 25.76, west: -80.21, north: 25.77, east: -80.20 },
    sort: 'priority',
  });
  assert.equal(boundedRes.length, 1);
  assert.equal(boundedRes[0].id, 'CORE-MIAMI-OWNER');

  // Proximity radar filters by radiusKm and sorts nearest-first
  const radarRes = filterAndSortIndexedRecords(indexed, {
    query: '',
    scope: 'all',
    state: '',
    provider: '',
    category: '',
    status: 'all',
    near: { lat: 25.7658, lng: -80.219, radiusKm: 5 },
    sort: 'priority',
  });
  assert.equal(radarRes.length, 2);
  assert.equal(radarRes[0].id, 'CORE-MIAMI-NO-OWNER');
  assert.equal(radarRes[1].id, 'CORE-MIAMI-OWNER');
});

test('geocoding helpers clean suite/unit suffixes and reject invalid or (0,0) coords', async () => {
  const { cleanStreetForGeocode, parseValidCoords } = await import('./directoryLogic');

  assert.equal(cleanStreetForGeocode('27303 BASELINE ST STE 105'), '27303 BASELINE ST');
  assert.equal(cleanStreetForGeocode('1440 S ANAHEIM BLVD # A-17'), '1440 S ANAHEIM BLVD');
  assert.equal(cleanStreetForGeocode('2419 N FAYETTEVILLE ST UNIT B'), '2419 N FAYETTEVILLE ST');

  assert.equal(parseValidCoords('   ', '   '), null);
  assert.equal(parseValidCoords(null, null), null);
  assert.equal(parseValidCoords(false, false), null);
  assert.equal(parseValidCoords(0.00001, -0.00001), null);
  assert.deepEqual(parseValidCoords('35.2271', '-80.8431'), { lat: 35.2271, lng: -80.8431 });
});



