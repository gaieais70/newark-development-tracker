// Loads and validates the regional files: municipal areas, entitlement profiles, stations, and the regional pipeline.

const FILES = { areas: 'municipal-areas.geojson', profiles: 'municipalities.json', stations: 'stations.geojson', pipeline: 'pipeline.json', opportunityZones: 'opportunity-zones.geojson' };
export const PIPELINE_STATUSES = Object.freeze(['proposed', 'approved', 'under_construction', 'completed', 'denied']);
export const STATION_MODES = Object.freeze({ path: 'PATH', commuter_rail: 'NJ TRANSIT rail', light_rail: 'Light rail', ferry: 'Ferry' });
export const BASIS_LABELS = Object.freeze({ official: 'Official document', legal: 'Law firm', press: 'Press', 'third-party': 'Third party' });
export const REVIEW_LABELS = Object.freeze({ confirmed: 'Confirmed', partial: 'Partly confirmed', unverified: 'Unverified' });

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const inRegion = (lon, lat) => finite(lon) && finite(lat) && lon > -74.35 && lon < -73.9 && lat > 40.6 && lat < 40.9;
const httpUrl = (value) => typeof value === 'string' && /^https?:\/\//.test(value);
const nullableCount = (value) => value === null || (Number.isSafeInteger(value) && value >= 0);
const check = (condition, message) => { if (!condition) throw new Error(message); };

export function validateRegional({ areas, profiles, stations, pipeline, opportunityZones }) {
  check(areas?.type === 'FeatureCollection' && areas.features.length > 0, 'municipal areas are missing');
  const ids = new Set(areas.features.map((feature) => feature.properties?.id));
  check(ids.size === areas.features.length, 'municipal area ids repeat');
  const municipalities = profiles?.municipalities ?? [];
  check(municipalities.length === ids.size && municipalities.every((item) => ids.has(item.id)), 'municipal profiles and areas do not match');
  for (const item of municipalities) {
    check(finite(item.tax?.general_per_100) && finite(item.tax?.effective_per_100) && httpUrl(item.tax.source_url), `${item.name}: tax rates need a source`);
    const rule = item.inclusionary;
    check(['mandatory', 'conditional', 'verify'].includes(rule?.status), `${item.name}: unknown inclusionary status`);
    check(rule.status === 'verify' || (finite(rule.set_aside_pct) && finite(rule.threshold_units) && httpUrl(rule.source_url)), `${item.name}: inclusionary rule needs a rate, threshold, and source`);
    check(Object.hasOwn(REVIEW_LABELS, rule.review), `${item.name}: inclusionary rule needs a review status`);
    check(!rule.tiers || (rule.tiers.every((tier, index) => finite(tier.min_units) && finite(tier.pct) && (!index || tier.min_units > rule.tiers[index - 1].min_units))
      && rule.tiers[0]?.min_units === rule.threshold_units && rule.tiers[0].pct === rule.set_aside_pct), `${item.name}: set-aside tiers are invalid`);
  }
  for (const fact of [...(profiles.statewide ?? []), ...municipalities.flatMap((item) => item.facts)]) {
    check(fact.text && httpUrl(fact.source_url) && Object.hasOwn(BASIS_LABELS, fact.basis), `a profile fact is missing its source: ${fact.text?.slice(0, 40)}`);
    check(Object.hasOwn(REVIEW_LABELS, fact.review), `a profile fact is missing its review status: ${fact.text.slice(0, 40)}`);
    check(fact.review !== 'confirmed' || fact.basis === 'official', `a confirmed fact needs an official source: ${fact.text.slice(0, 40)}`);
  }
  for (const { geometry, properties } of stations?.features ?? []) {
    check(inRegion(...(geometry?.coordinates ?? [])) && Object.hasOwn(STATION_MODES, properties?.mode), `station ${properties?.name} is invalid`);
  }
  const seen = new Set();
  for (const item of pipeline?.projects ?? []) {
    check(typeof item.id === 'string' && item.id.startsWith('regional:') && !seen.has(item.id), `pipeline id ${item.id} is invalid`);
    seen.add(item.id);
    check(ids.has(item.municipality) && inRegion(item.longitude, item.latitude), `${item.name}: location is invalid`);
    check(PIPELINE_STATUSES.includes(item.status) && nullableCount(item.units) && nullableCount(item.affordable_units) && httpUrl(item.source_url), `${item.name}: status, units, or source is invalid`);
  }
  const zones = opportunityZones?.features ?? [];
  check(zones.length > 0 && opportunityZones.effective === '2027-01-01', 'the 2027 Opportunity Zone tracts are missing');
  check(new Set(zones.map(({ properties }) => properties.geoid)).size === zones.length, 'an Opportunity Zone tract repeats');
  for (const { properties, geometry } of zones) check(/^340(13|17)\d{6}$/.test(properties.geoid) && ids.has(properties.municipality) && /Polygon$/.test(geometry?.type), `Opportunity Zone tract ${properties.geoid} is invalid`);
  check(seen.size > 0, 'the regional pipeline is empty');
  return { areas, municipalities, statewide: profiles.statewide ?? [], method: profiles.method ?? '', checkedOn: profiles.checked_on ?? null,
    stations: stations.features, serviceDate: stations.service_date ?? null, pipeline: pipeline.projects, pipelineCheckedOn: pipeline.checked_on ?? null, pipelineNote: pipeline.note ?? '', opportunityZones };
}

export async function loadRegional({ fetchImpl = fetch, baseUrl = import.meta.env?.BASE_URL ?? '/' } = {}) {
  const base = String(baseUrl ?? '/').replace(/\/?$/, '/');
  const entries = await Promise.all(Object.entries(FILES).map(async ([key, name]) => {
    const response = await fetchImpl(`${base}data/regional/${name}`);
    if (!response?.ok) throw new Error(`${name}: HTTP ${response?.status ?? 'request failed'}`);
    return [key, await response.json()];
  }));
  return validateRegional(Object.fromEntries(entries));
}

/** Pipeline rows in the shape the app registry, search, and Details panel expect. */
export function pipelineRecords(regional) {
  const names = new Map(regional.municipalities.map((item) => [item.id, item.name]));
  return regional.pipeline.map((item) => ({
    id: item.id, kind: 'project', title: item.name, status: item.status, asOf: item.source_date, sourceUrl: item.source_url,
    coordinates: [item.longitude, item.latitude], geometry: { type: 'Point', coordinates: [item.longitude, item.latitude] },
    catalogNote: `Regional pipeline record from ${item.source_name}, checked ${regional.pipelineCheckedOn}. Not an official status.`,
    raw: { municipality: names.get(item.municipality), address: item.address, units: item.units, affordable_units: item.affordable_units,
      stories: item.stories, developer: item.developer, description: item.note, location_basis: item.location_basis },
  }));
}
