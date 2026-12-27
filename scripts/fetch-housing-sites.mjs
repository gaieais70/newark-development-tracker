import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeHousingSites, HOUSING_SITE_ASSET, HOUSING_SITE_SOURCE } from '../src/features/housing/data.js';

const LAYER = HOUSING_SITE_SOURCE;
const LAYER_NAME = 'ProjectPts_20240419';
const ITEM_ID = 'd1438b68d63f43528f4fb35f2e20c533';
const EXPERIENCE_ID = 'f258e847c165441bb7d15f4866c13f46';
const EXPECTED_COUNT = 1216;
const EXPECTED_OBJECTID_SHA256 = 'ace2698dfa1be3a20f4c8288725bcc8bfb15d4a2a28ef806e2907e5dce9adc5e';
const FIELDS = ['OBJECTID', 'MUN', 'ADDRESS', 'WARD', 'PROJ_ID', 'PZProjName', 'PAMS_PIN'];
const sortedIdDigest = (ids) => createHash('sha256').update(JSON.stringify(ids)).digest('hex');
const queryUrl = (values) => `${LAYER}/query?${new URLSearchParams(values)}`;

async function readJson(fetchImpl, url, label) {
  const response = await fetchImpl(url);
  if (!response?.ok) throw new Error(`${label}: HTTP ${response?.status ?? 'request failed'}`);
  const body = await response.json();
  if (body?.exceededTransferLimit === true || body?.properties?.exceededTransferLimit === true) {
    throw new Error(`${label}: ArcGIS response indicates a transfer limit`);
  }
  if (body?.error) throw new Error(`${label}: ArcGIS error ${body.error.code ?? ''} ${body.error.message ?? ''}`.trim());
  return body;
}

async function profileLayer(fetchImpl) {
  const metadataUrl = `${LAYER}?f=json`;
  const metadata = await readJson(fetchImpl, metadataUrl, 'Housing tracker layer metadata');
  if (metadata.name !== LAYER_NAME || metadata.serviceItemId !== ITEM_ID) {
    throw new Error('Housing tracker layer identity changed');
  }
  const countUrl = queryUrl({ where: '1=1', returnCountOnly: 'true', f: 'json' });
  const idsUrl = queryUrl({ where: '1=1', returnIdsOnly: 'true', f: 'json' });
  const [countResult, idsResult] = await Promise.all([
    readJson(fetchImpl, countUrl, 'Housing tracker count'),
    readJson(fetchImpl, idsUrl, 'Housing tracker OBJECTIDs'),
  ]);
  if (!Number.isInteger(countResult.count) || !Array.isArray(idsResult.objectIds)) {
    throw new Error('Housing tracker count or OBJECTID response is incomplete');
  }
  const ids = [...idsResult.objectIds].sort((left, right) => Number(left) - Number(right));
  if (ids.length !== countResult.count || ids.some((id, index) => !Number.isSafeInteger(id) || id <= 0 || (index > 0 && id === ids[index - 1]))) {
    throw new Error('Housing tracker count and unique positive OBJECTID set disagree');
  }
  const lastEditDate = metadata.editingInfo?.lastEditDate;
  if (!Number.isFinite(lastEditDate)) throw new Error('Housing tracker layer has no valid last edit date');
  return { metadataUrl, countUrl, idsUrl, name: metadata.name, serviceItemId: metadata.serviceItemId, lastEditDate, count: countResult.count, ids };
}

function validateGeoJson(raw, expectedIds) {
  if (raw?.error) throw new Error(`Housing tracker GeoJSON ArcGIS error: ${raw.error.message ?? 'unknown error'}`);
  if (raw?.exceededTransferLimit || raw?.properties?.exceededTransferLimit) throw new Error('Housing tracker GeoJSON exceeded its transfer limit');
  if (!Array.isArray(raw?.features)) throw new Error('Housing tracker response is not a complete GeoJSON FeatureCollection');
  for (const feature of raw.features) {
    const keys = Object.keys(feature?.properties ?? {}).sort();
    if (keys.length !== FIELDS.length || keys.some((key, index) => key !== [...FIELDS].sort()[index])) {
      throw new Error('Housing tracker GeoJSON has missing or unexpected properties outside its allowlist');
    }
  }
  const normalized = normalizeHousingSites(raw);
  const ids = normalized.value.records.map((record) => Number(record.sourceObjectId));
  if (ids.length !== expectedIds.length || ids.some((id, index) => id !== expectedIds[index])) {
    throw new Error('Housing tracker GeoJSON OBJECTID set differs from the live ID profile');
  }
  return normalized;
}

/** Some project names carry an internal remark naming a city employee, such as "(… per <name> …)". Those remarks are dropped. */
export const redactStaffNotes = (text) => text.replace(/\s*\([^()"]*\bper [A-Z][^()"]*\)/g, '');

export async function fetchHousingSnapshot({ fetchImpl = fetch, now = () => new Date() } = {}) {
  const before = await profileLayer(fetchImpl);
  if (before.count !== EXPECTED_COUNT) throw new Error(`Housing tracker count drift: expected ${EXPECTED_COUNT}, observed ${before.count}`);
  if (sortedIdDigest(before.ids) !== EXPECTED_OBJECTID_SHA256) throw new Error('Housing tracker OBJECTID identity differs from the profiled source set');

  const query = {
    f: 'geojson', where: '1=1', outFields: FIELDS.join(','), outSR: '4326',
    orderByFields: 'OBJECTID', resultRecordCount: '2000',
  };
  const dataUrl = queryUrl(query);
  const response = await fetchImpl(dataUrl);
  if (!response?.ok) throw new Error(`Housing tracker GeoJSON: HTTP ${response?.status ?? 'request failed'}`);
  const bytes = Buffer.from(redactStaffNotes(Buffer.from(await response.arrayBuffer()).toString('utf8')), 'utf8');
  let raw;
  try { raw = JSON.parse(bytes.toString('utf8')); }
  catch { throw new Error('Housing tracker response is not valid GeoJSON'); }
  validateGeoJson(raw, before.ids);

  const after = await profileLayer(fetchImpl);
  if (before.lastEditDate !== after.lastEditDate) throw new Error('Housing tracker layer edit date changed during acquisition');
  if (before.count !== after.count) throw new Error('Housing tracker count changed during acquisition');
  if (before.ids.length !== after.ids.length || before.ids.some((id, index) => id !== after.ids[index])) {
    throw new Error('Housing tracker OBJECTID set changed during acquisition');
  }
  const digest = createHash('sha256').update(bytes).digest('hex');
  const manifest = {
    source_title: 'City-linked housing tracker sites',
    city_tracker_url: 'https://www.newarknj.gov/185/Newark-Housing-Tracker',
    experience_url: `https://experience.arcgis.com/experience/${EXPERIENCE_ID}/page/OVERVIEW/`,
    configuration_url: `https://www.arcgis.com/sharing/rest/content/items/${EXPERIENCE_ID}/data?f=json`,
    item_url: `https://www.arcgis.com/sharing/rest/content/items/${ITEM_ID}?f=json`,
    layer_name: before.name,
    layer_item_id: before.serviceItemId,
    layer_url: `${LAYER}?f=json`,
    count_url: before.countUrl,
    ids_url: before.idsUrl,
    query_url: dataUrl,
    query,
    retrieved_at: now().toISOString(),
    last_edit_date: before.lastEditDate,
    objectid_count: before.ids.length,
    objectid_sha256: sortedIdDigest(before.ids),
    record_count: raw.features.length,
    fields: FIELDS,
    bytes: bytes.length,
    sha256: digest,
    asset: HOUSING_SITE_ASSET,
    redactions: ['Internal remarks naming a city employee were removed from PZProjName.'],
    publisher: null,
    record_vintage: null,
    license_note: 'Reuse license is not stated in the ArcGIS item or layer metadata.',
    attribution_note: 'City tracker linkage is known; underlying agency attribution is not stated in the source metadata.',
    source_semantics_note: 'Each record is a source point/object, not a verified project, current status, unit total, vacancy, or parcel geometry.',
  };
  return { bytes, manifest };
}

async function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const assetPath = resolve(root, 'public', ...HOUSING_SITE_ASSET.split('/'));
  const manifestPath = resolve(root, 'data/manifests/city-housing-sites-source.json');
  const { bytes, manifest } = await fetchHousingSnapshot();
  await mkdir(dirname(assetPath), { recursive: true });
  await mkdir(dirname(manifestPath), { recursive: true });
  await writeFile(assetPath, bytes);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`Saved ${assetPath}: ${manifest.bytes} bytes sha256=${manifest.sha256}; ${manifest.record_count} records; retrieved ${manifest.retrieved_at}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`Housing site acquisition failed: ${error.message}`);
    process.exitCode = 1;
  });
}
