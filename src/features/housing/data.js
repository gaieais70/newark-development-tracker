export const HOUSING_SITE_SOURCE = 'https://services1.arcgis.com/WAUuvHqqP3le2PMh/arcgis/rest/services/GOAL_2_POINTS/FeatureServer/0';
export const HOUSING_SITE_ASSET = 'data/official/city-housing-tracker-sites.geojson';

const ALLOWED_FIELDS = ['OBJECTID', 'MUN', 'ADDRESS', 'WARD', 'PROJ_ID', 'PZProjName', 'PAMS_PIN'];
const OPTIONAL_FIELDS = ['ADDRESS', 'WARD', 'PROJ_ID', 'PZProjName', 'PAMS_PIN'];
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNewJerseyPosition = ([longitude, latitude]) => longitude >= -75.7 && longitude <= -73.8 && latitude >= 38.8 && latitude <= 41.4;

function sourceText(properties, key) {
  if (!Object.hasOwn(properties, key) || properties[key] == null) return null;
  if (typeof properties[key] !== 'string') throw new Error(`Housing site ${key} must be a string or null`);
  return properties[key];
}

export function normalizeHousingSites(raw) {
  if (!isRecord(raw) || raw.type !== 'FeatureCollection' || !Array.isArray(raw.features) || raw.features.length === 0) {
    throw new Error('Housing sites must be a non-empty GeoJSON FeatureCollection');
  }
  if (raw.exceededTransferLimit === true || raw.properties?.exceededTransferLimit === true) {
    throw new Error('Housing tracker GeoJSON indicates a transfer limit');
  }
  const seen = new Set();
  const records = raw.features.map((feature) => {
    if (!isRecord(feature) || feature.type !== 'Feature' || !isRecord(feature.properties)) {
      throw new Error('Housing site feature must include properties');
    }
    const properties = feature.properties;
    const extra = Object.keys(properties).filter((key) => !ALLOWED_FIELDS.includes(key));
    if (extra.length) throw new Error(`Housing site has unexpected source property ${extra[0]}`);
    const objectId = properties.OBJECTID;
    if (!(Number.isSafeInteger(objectId) && objectId > 0) && !(typeof objectId === 'string' && /^[1-9]\d*$/.test(objectId) && Number.isSafeInteger(Number(objectId)))) {
      throw new Error('Housing site OBJECTID must be a positive integer');
    }
    const idNumber = Number(objectId);
    const sourceObjectId = String(idNumber);
    if (seen.has(sourceObjectId)) throw new Error(`Duplicate housing site OBJECTID ${sourceObjectId}`);
    seen.add(sourceObjectId);
    if (properties.MUN !== '0714') throw new Error(`Housing site ${sourceObjectId} MUN must be the string 0714`);
    if (!isRecord(feature.geometry) || feature.geometry.type !== 'Point' || !Array.isArray(feature.geometry.coordinates) ||
      feature.geometry.coordinates.length !== 2 || !feature.geometry.coordinates.every((value) => typeof value === 'number' && Number.isFinite(value)) ||
      feature.geometry.coordinates[0] < -180 || feature.geometry.coordinates[0] > 180 ||
      feature.geometry.coordinates[1] < -90 || feature.geometry.coordinates[1] > 90 || !isNewJerseyPosition(feature.geometry.coordinates)) {
      throw new Error(`Housing site ${sourceObjectId} must have a finite New Jersey WGS84 Point`);
    }
    const optional = Object.fromEntries(OPTIONAL_FIELDS.map((key) => [key, sourceText(properties, key)]));
    const sourceRaw = Object.fromEntries(ALLOWED_FIELDS.map((key) => [key, key === 'OBJECTID' ? objectId : key === 'MUN' ? properties.MUN : (properties[key] ?? null)]));
    if (OPTIONAL_FIELDS.some((key) => sourceRaw[key] !== null && typeof sourceRaw[key] !== 'string')) {
      throw new Error(`Housing site ${sourceObjectId} optional properties must be strings or null`);
    }
    const namedTitle = optional.PZProjName?.trim();
    const addressTitle = optional.ADDRESS?.trim();
    const title = namedTitle || addressTitle || `Site #${sourceObjectId}`;
    return {
      id: `housing-site:${sourceObjectId}`,
      kind: 'housing_site',
      title,
      coordinates: [...feature.geometry.coordinates],
      address: optional.ADDRESS?.trim() || null,
      ward: optional.WARD?.trim() || null,
      projectId: optional.PROJ_ID?.trim() || null,
      parcelId: optional.PAMS_PIN?.trim() || null,
      sourceObjectId,
      sourceUrl: HOUSING_SITE_SOURCE,
      raw: sourceRaw,
    };
  });
  records.sort((left, right) => Number(left.sourceObjectId) - Number(right.sourceObjectId));
  const features = records.map((record) => ({
    type: 'Feature',
    id: record.id,
    geometry: { type: 'Point', coordinates: [...record.coordinates] },
    properties: {
      appId: record.id,
      kind: 'housing_site',
      title: record.title,
      sourceUrl: HOUSING_SITE_SOURCE,
      asOf: null,
      raw: record.raw,
    },
  }));
  return { value: { records, geojson: { type: 'FeatureCollection', features } }, issues: [] };
}

export async function loadHousingSites({ fetchImpl = fetch, baseUrl = import.meta.env?.BASE_URL ?? '/' } = {}) {
  const base = String(baseUrl ?? '/');
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const response = await fetchImpl(`${normalizedBase}${HOUSING_SITE_ASSET}`);
  if (!response?.ok) throw new Error(`City-linked housing tracker sites: HTTP ${response?.status ?? 'request failed'}`);
  let raw;
  try { raw = await response.json(); }
  catch { throw new Error('City-linked housing tracker sites: invalid local GeoJSON'); }
  return normalizeHousingSites(raw);
}
