const MAX_RESULTS = 50;

const inRange = (position) => Array.isArray(position) && position.length >= 2 &&
  Number.isFinite(position[0]) && Number.isFinite(position[1]) &&
  position[0] >= -180 && position[0] <= 180 && position[1] >= -90 && position[1] <= 90;

const recordNumber = (record) => record.permitNo ?? record.projectId ?? record.siteId ??
  record.raw?.permitno ?? record.raw?.permit_no ?? record.raw?.permitNo ??
  record.raw?.project_id ?? record.raw?.site_id ?? record.id ?? '';

const recordAddress = (record) => record.address ?? record.raw?.address ?? '';

const SUFFIXES = { street: 'st', avenue: 'ave', av: 'ave', boulevard: 'blvd', place: 'pl', road: 'rd', highway: 'hwy', terrace: 'ter',
  court: 'ct', drive: 'dr', parkway: 'pkwy', lane: 'ln', south: 's', north: 'n', east: 'e', west: 'w', mount: 'mt', doctor: 'dr', saint: 'st' };
/** Lowercase, punctuation-free text with street words abbreviated, so "Market Street" matches "MARKET ST". */
export function searchText(value) {
  return String(value ?? '').toLowerCase().replace(/[.,#]/g, ' ').split(/\s+/).filter(Boolean)
    .map((word) => SUFFIXES[word] ?? word).join(' ');
}

// Legistar file numbers ("25-1194") named in a catalog record, so an ordinance number finds its project.
const fileNumbers = (record) => String(record.raw?.description ?? '').match(/\b\d{2}-\d{4}\b/g) ?? [];

function asSearchResult(record, fallbackKind) {
  return {
    id: record.id,
    kind: record.kind ?? fallbackKind,
    title: record.title || recordAddress(record) || String(record.id),
    number: recordNumber(record),
    address: recordAddress(record) || null,
    status: record.status ?? null,
    date: record.date ?? record.asOf ?? null,
    record,
  };
}

export function searchRecords({ permits = [], projects = [], vacancies = [], housingSites = [], query = '', limit = MAX_RESULTS } = {}) {
  const normalizedQuery = searchText(query);
  if (!normalizedQuery) return { total: 0, results: [] };

  const seen = new Set();
  const matches = [];
  // The small catalogs come first so the 11,000+ permits cannot push every project out of the fifty shown results.
  for (const [records, kind] of [[projects, 'project'], [vacancies, 'vacancy'], [housingSites, 'housing_site'], [permits, 'permit']]) {
    for (const record of (Array.isArray(records) ? records : [])) {
      if (typeof record?.id !== 'string' || !record.id || seen.has(record.id)) continue;
      seen.add(record.id);
      const number = recordNumber(record);
      const address = recordAddress(record);
      const fields = kind === 'housing_site'
        ? [record.sourceObjectId, record.projectId, record.parcelId, record.title, address]
        : kind === 'permit' ? [number, record.title, address]
          : [number, record.title, address, record.raw?.developer, record.raw?.ordinance_id, ...fileNumbers(record)];
      const searchable = fields.filter((value) => value != null).map(searchText);
      if (searchable.some((value) => value.includes(normalizedQuery))) matches.push(asSearchResult(record, kind));
    }
  }

  const requestedLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : MAX_RESULTS;
  return { total: matches.length, results: matches.slice(0, Math.min(MAX_RESULTS, requestedLimit)) };
}

function includePosition(position, bounds) {
  if (!inRange(position)) return false;
  const [longitude, latitude] = position;
  bounds.west = Math.min(bounds.west, longitude);
  bounds.east = Math.max(bounds.east, longitude);
  bounds.south = Math.min(bounds.south, latitude);
  bounds.north = Math.max(bounds.north, latitude);
  bounds.count += 1;
  return true;
}

function includeRing(ring, bounds) {
  if (!Array.isArray(ring) || ring.length < 4 || !ring.every((position) => inRange(position))) return false;
  const first = ring[0];
  const last = ring.at(-1);
  if (first[0] !== last[0] || first[1] !== last[1]) return false;
  return ring.every((position) => includePosition(position, bounds));
}

function includePolygon(polygon, bounds) {
  return Array.isArray(polygon) && polygon.length > 0 && polygon.every((ring) => includeRing(ring, bounds));
}

export function focusTarget(record) {
  if (!record || typeof record !== 'object') return null;
  const point = inRange(record.coordinates) ? record.coordinates.slice(0, 2) :
    (record.geometry?.type === 'Point' && inRange(record.geometry.coordinates) ? record.geometry.coordinates.slice(0, 2) : null);
  if (point) return { point };

  const geometry = record.geometry;
  if (!geometry || !['Polygon', 'MultiPolygon'].includes(geometry.type)) return null;
  const bounds = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity, count: 0 };
  const valid = geometry.type === 'Polygon'
    ? includePolygon(geometry.coordinates, bounds)
    : Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0 && geometry.coordinates.every((polygon) => includePolygon(polygon, bounds));
  if (!valid || bounds.count === 0) return null;
  return { bounds: [[bounds.west, bounds.south], [bounds.east, bounds.north]] };
}
