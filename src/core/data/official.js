export const OFFICIAL_MUNICIPALITY_SOURCE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_ACS2026/MapServer/22';
export const OFFICIAL_MUNICIPALITY_ASSET = 'data/official/newark-harrison-cousub-2026.geojson';

const EXPECTED = new Map([
  ['3401351000', { state: '34', county: '013', basename: 'Newark' }],
  ['3401730210', { state: '34', county: '017', basename: 'Harrison' }],
]);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const stringValue = (value) => value == null ? null : String(value);
const positionValid = (position) => Array.isArray(position) && (position.length === 2 || position.length === 3) &&
  position.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate)) &&
  position[0] >= -180 && position[0] <= 180 && position[1] >= -90 && position[1] <= 90;
const ringValid = (ring) => Array.isArray(ring) && ring.length >= 4 && ring.every(positionValid) &&
  ring[0].length === ring.at(-1).length && ring[0].every((coordinate, index) => coordinate === ring.at(-1)[index]);
const polygonValid = (polygon) => Array.isArray(polygon) && polygon.length > 0 && polygon.every(ringValid);
const geometryValid = (geometry) => {
  if (!isObject(geometry)) return false;
  if (geometry.type === 'Polygon') return polygonValid(geometry.coordinates);
  if (geometry.type === 'MultiPolygon') return Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0 && geometry.coordinates.every(polygonValid);
  return false;
};

export function normalizeOfficialMunicipalities(raw) {
  if (!isObject(raw) || raw.type !== 'FeatureCollection' || !Array.isArray(raw.features)) {
    throw new Error('Official municipalities must be a GeoJSON FeatureCollection');
  }
  if (raw.features.length !== EXPECTED.size) {
    throw new Error(`Official municipality snapshot must contain exactly ${EXPECTED.size} features`);
  }

  const seen = new Set();
  const features = raw.features.map((feature) => {
    const properties = feature?.properties;
    if (!isObject(properties)) throw new Error('Official municipality feature is missing properties');
    const geoid = stringValue(properties.GEOID);
    if (!/^\d{10}$/.test(geoid ?? '')) throw new Error('Official municipality GEOID must be a ten-digit string');
    if (seen.has(geoid)) throw new Error(`Duplicate official municipality GEOID ${geoid}`);
    seen.add(geoid);
    const expected = EXPECTED.get(geoid);
    if (!expected) throw new Error(`Unexpected official municipality GEOID ${geoid}`);
    if (stringValue(properties.STATE) !== expected.state ||
      stringValue(properties.COUNTY) !== expected.county ||
      stringValue(properties.BASENAME) !== expected.basename) {
      throw new Error(`Official municipality identity does not match expected ${expected.basename} (${geoid})`);
    }
    if (!stringValue(properties.NAME)?.trim()) throw new Error(`Official municipality ${geoid} is missing its source title`);
    if (!geometryValid(feature.geometry)) throw new Error(`Official municipality ${geoid} has invalid WGS84 polygon geometry`);

    const id = `municipality:${geoid}`;
    return {
      type: 'Feature',
      id,
      geometry: feature.geometry,
      properties: {
        appId: id,
        kind: 'municipality',
        title: String(properties.NAME),
        sourceUrl: OFFICIAL_MUNICIPALITY_SOURCE,
        asOf: '2026-01-01',
        permitType: null,
        permitDate: null,
        status: null,
        height: null,
        hasHeight: false,
        raw: properties,
      },
    };
  });

  for (const geoid of EXPECTED.keys()) {
    if (!seen.has(geoid)) throw new Error(`Missing official municipality GEOID ${geoid}`);
  }
  features.sort((left, right) => left.id.localeCompare(right.id));
  return { value: { type: 'FeatureCollection', features }, issues: [] };
}

export async function loadOfficialMunicipalities({ fetchImpl = fetch, baseUrl = import.meta.env?.BASE_URL ?? '/' } = {}) {
  const base = String(baseUrl ?? '/');
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const response = await fetchImpl(`${normalizedBase}${OFFICIAL_MUNICIPALITY_ASSET}`);
  if (!response?.ok) throw new Error(`Official municipality snapshot: HTTP ${response?.status ?? 'request failed'}`);
  const raw = await response.json();
  return normalizeOfficialMunicipalities(raw);
}
