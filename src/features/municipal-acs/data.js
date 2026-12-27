export const MUNICIPAL_ACS_ASSET = 'data/official/newark-harrison-acs5-2024.json';

const EXPECTED = new Map([
  ['0600000US3401351000', { name: 'Newark city, Essex County, New Jersey', state: '34', county: '013', countySubdivision: '51000' }],
  ['0600000US3401730210', { name: 'Harrison town, Hudson County, New Jersey', state: '34', county: '017', countySubdivision: '30210' }],
]);
const METRICS = ['B01003', 'B19013', 'B25064'];
const SENTINELS = new Set([-999999999, -888888888, -777777777, -666666666, -555555555, -333333333, -222222222]);
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, keys) => isRecord(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

function parseAcsNumber(value, label) {
  if (value === null || (typeof value === 'number' && SENTINELS.has(value))) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Municipal ACS ${label} must be a nonnegative safe integer or documented missing value`);
  }
  return value;
}

export function normalizeMunicipalAcs(raw) {
  if (!exactKeys(raw, ['schema', 'period', 'releaseDate', 'geography', 'rows']) ||
    raw.schema !== 'acs5-2024-cousub-v1' || raw.period !== '2020-2024' || raw.releaseDate !== '2026-01-29' ||
    raw.geography !== 'county subdivision' || !Array.isArray(raw.rows) || raw.rows.length !== EXPECTED.size) {
    throw new Error('Municipal ACS snapshot has an unexpected schema, period, release or geography');
  }
  const seen = new Set();
  const rows = raw.rows.map((row) => {
    if (!exactKeys(row, ['geoId', 'name', 'state', 'county', 'countySubdivision', 'metrics'])) {
      throw new Error('Municipal ACS row has missing or unexpected keys');
    }
    if (typeof row.geoId !== 'string' || seen.has(row.geoId)) throw new Error('Municipal ACS GEO_ID is missing or duplicated');
    seen.add(row.geoId);
    const expected = EXPECTED.get(row.geoId);
    if (!expected) throw new Error(`Unexpected municipal ACS GEO_ID ${row.geoId}`);
    for (const field of ['name', 'state', 'county', 'countySubdivision']) {
      if (typeof row[field] !== 'string' || row[field] !== expected[field]) {
        throw new Error(`Municipal ACS ${row.geoId} ${field} does not match the verified geography identity`);
      }
    }
    if (!exactKeys(row.metrics, METRICS)) throw new Error(`Municipal ACS ${row.geoId} has missing or unexpected metric keys`);
    const metrics = {};
    for (const metric of METRICS) {
      const pair = row.metrics[metric];
      if (!exactKeys(pair, ['estimate', 'moe'])) throw new Error(`Municipal ACS ${row.geoId} ${metric} requires estimate and MOE keys`);
      metrics[metric] = {
        estimate: parseAcsNumber(pair.estimate, `${metric} estimate`),
        moe: parseAcsNumber(pair.moe, `${metric} MOE`),
      };
    }
    return {
      geoId: row.geoId,
      name: row.name,
      state: row.state,
      county: row.county,
      countySubdivision: row.countySubdivision,
      metrics,
    };
  });
  if (seen.size !== EXPECTED.size || [...EXPECTED.keys()].some((geoId) => !seen.has(geoId))) {
    throw new Error('Municipal ACS snapshot must contain exactly Newark and Harrison county subdivisions');
  }
  rows.sort((left, right) => left.geoId.localeCompare(right.geoId));
  return { value: { period: raw.period, releaseDate: raw.releaseDate, rows }, issues: [] };
}

export async function loadMunicipalAcs({ fetchImpl = fetch, baseUrl = import.meta.env?.BASE_URL ?? '/' } = {}) {
  const base = String(baseUrl ?? '/');
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const response = await fetchImpl(`${normalizedBase}${MUNICIPAL_ACS_ASSET}`);
  if (!response?.ok) throw new Error(`Municipal ACS reference: HTTP ${response?.status ?? 'request failed'}`);
  let raw;
  try { raw = await response.json(); }
  catch { throw new Error('Municipal ACS reference: invalid local JSON'); }
  return normalizeMunicipalAcs(raw);
}
