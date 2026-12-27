// Rebuilds public/data/raw/permits.json from the New Jersey construction permit data, located with the state parcel layer.
// Run with `npm run fetch:permits`. No owner field is requested from either source.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PARCELS } from '../src/features/desk/live.js';

export const PERMIT_ASSET = 'public/data/raw/permits.json';
export const PERMIT_MANIFEST = 'data/manifests/permits-source.json';
export const PERMIT_FIELDS = Object.freeze([
  'permitno', 'permittype', 'permitdate', 'status', 'certdate', 'certtype', 'constcost', 'permitfee', 'sqft',
  'units_sale', 'units_rent', 'address', 'ward', 'block', 'lot', 'location', 'usegroup',
]);
const DATASET = 'w9se-dmra';
const PAGE_URL = `https://data.nj.gov/d/${DATASET}`;
const METADATA_URL = `https://data.nj.gov/api/views/${DATASET}.json`;
const ROWS_URL = `https://data.nj.gov/resource/${DATASET}.json`;
const NEWARK = '0714';
const FROM = '2022-01-01';
const SOURCE_FIELDS = ['pk', 'permitno', 'permittypedesc', 'permitdate', 'status', 'certdate', 'certtypedesc', 'constcost',
  'totalfee', 'squarefeet', 'salegained', 'rentgained', 'block', 'lot', 'usegroupdesc'];
const PARCEL_FIELDS = ['PCLBLOCK', 'PCLLOT', 'PROP_LOC'];
const STATUSES = { P: 'Permit issued', C: 'Certificate issued' };
const ROW_PAGE = 50000;
const PARCEL_PAGE = 2000;

const text = (value) => String(value ?? '').trim() || null;
const day = (value) => text(value)?.slice(0, 10) ?? null;
const lotKey = (block, lot) => `${text(block)}|${text(lot)}`;

function amount(value, label) {
  if (text(value) === null) return null;
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`${label} is not a number: ${value}`);
  return number;
}

async function readJson(fetchImpl, url, label) {
  const response = await fetchImpl(url);
  if (!response?.ok) throw new Error(`${label}: HTTP ${response?.status ?? 'request failed'}`);
  const body = await response.json();
  if (body?.error) throw new Error(`${label}: ${body.message ?? body.error.message ?? 'server error'}`);
  return body;
}

const metadata = (fetchImpl) => readJson(fetchImpl, METADATA_URL, 'Permit dataset metadata');

async function fetchRows(fetchImpl) {
  const where = `treasurycode='${NEWARK}' AND permitdate >= '${FROM}'`;
  const [{ count }] = await readJson(fetchImpl, `${ROWS_URL}?${new URLSearchParams({ $select: 'count(*) as count', $where: where })}`, 'Permit count');
  const rows = [];
  for (let offset = 0; offset < Number(count); offset += ROW_PAGE) {
    rows.push(...await readJson(fetchImpl, `${ROWS_URL}?${new URLSearchParams({
      $select: SOURCE_FIELDS.join(','), $where: where, $order: 'pk', $limit: ROW_PAGE, $offset: offset })}`, 'Permit rows'));
  }
  if (rows.length !== Number(count) || new Set(rows.map(({ pk }) => pk)).size !== rows.length) {
    throw new Error(`Permit rows incomplete: expected ${count}, received ${rows.length}`);
  }
  return rows;
}

async function fetchParcels(fetchImpl) {
  const query = (values) => `${PARCELS}?${new URLSearchParams({ f: 'json', where: `PCL_MUN='${NEWARK}'`, ...values })}`;
  const { count } = await readJson(fetchImpl, query({ returnCountOnly: 'true' }), 'Parcel count');
  const offsets = Array.from({ length: Math.ceil(count / PARCEL_PAGE) }, (_, index) => index * PARCEL_PAGE);
  const parcels = new Map();
  let received = 0;
  while (offsets.length) {
    const pages = await Promise.all(offsets.splice(0, 4).map((offset) => readJson(fetchImpl, query({
      outFields: PARCEL_FIELDS.join(','), returnGeometry: 'false', returnCentroid: 'true', outSR: '4326',
      orderByFields: 'OBJECTID', resultOffset: offset, resultRecordCount: PARCEL_PAGE }), 'Parcels')));
    for (const { features } of pages) for (const { attributes, centroid } of features) {
      received += 1;
      if (centroid) parcels.set(lotKey(attributes.PCLBLOCK, attributes.PCLLOT), { point: [centroid.x, centroid.y], address: text(attributes.PROP_LOC) });
    }
  }
  if (received !== count) throw new Error(`Parcels incomplete: expected ${count}, received ${received}`);
  return parcels;
}

/** Wards are not in either source, so they carry over from the bundled file: by lot, or by block when the whole block is in one ward. */
export function wardLookup(features) {
  const wards = new Map();
  const add = (key, ward) => wards.set(key, wards.has(key) && wards.get(key) !== ward ? null : ward);
  for (const { properties: { ward, block, lot } } of features) if (ward) { add(lotKey(block, lot), ward); add(`${block}`, ward); }
  return (block, lot) => wards.get(lotKey(block, lot)) ?? wards.get(`${block}`) ?? null;
}

/** The exact lot, or the lot it was divided from (12.03 → 12) when the parcel layer has not caught up. */
export function locate(parcels, block, lot) {
  const exact = parcels.get(lotKey(block, lot));
  if (exact) return { ...exact, location: 'lot' };
  const parent = /^(\d+)\.\d+$/.exec(text(lot) ?? '')?.[1];
  const found = parent && parcels.get(lotKey(block, parent));
  return found ? { ...found, location: 'parent lot' } : null;
}

export function buildPermits({ rows, parcels, wardOf }) {
  const features = [];
  let unlocated = 0;
  const ordered = [...rows].sort((a, b) => day(a.permitdate).localeCompare(day(b.permitdate)) || a.pk.localeCompare(b.pk));
  for (const row of ordered) {
    const status = STATUSES[row.status];
    if (!status) throw new Error(`Unknown permit status ${row.status}`);
    const block = text(row.block);
    const lot = text(row.lot);
    const place = locate(parcels, block, lot);
    if (!place) { unlocated += 1; continue; }
    const properties = {
      permitno: text(row.permitno), permittype: text(row.permittypedesc), permitdate: day(row.permitdate), status,
      certdate: day(row.certdate), certtype: text(row.certtypedesc),
      constcost: amount(row.constcost, 'constcost'), permitfee: amount(row.totalfee, 'totalfee'), sqft: amount(row.squarefeet, 'squarefeet'),
      units_sale: amount(row.salegained, 'salegained'), units_rent: amount(row.rentgained, 'rentgained'),
      address: place.address, ward: wardOf(block, lot), block, lot, location: place.location,
      usegroup: text(row.usegroupdesc)?.replaceAll('\uFFFD', '-') ?? null,
    };
    for (const key of Object.keys(properties)) if (properties[key] === null) delete properties[key];
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: place.point.map((value) => Number(value.toFixed(6))) }, properties });
  }
  return { features, unlocated };
}

const tally = (values) => Object.fromEntries([...values.reduce((counts, value) => counts.set(value, (counts.get(value) ?? 0) + 1), new Map())].sort());

export function describePermits(features) {
  const properties = features.map((feature) => feature.properties);
  const dates = properties.map(({ permitdate }) => permitdate).sort();
  return {
    record_count: features.length,
    permit_date_range: [dates[0], dates.at(-1)],
    status_counts: tally(properties.map(({ status }) => status)),
    type_counts: tally(properties.map(({ permittype }) => permittype)),
    location_counts: tally(properties.map(({ location }) => location)),
    without_address: properties.filter(({ address }) => !address).length,
    without_ward: properties.filter(({ ward }) => !ward).length,
  };
}

export async function fetchPermitSnapshot({ current, fetchImpl = fetch, now = () => new Date() }) {
  const before = await metadata(fetchImpl);
  if (before.license?.name !== 'Public Domain') throw new Error(`Permit dataset license changed: ${before.license?.name}`);
  const received = /Data received as of (\d{2})\/(\d{2})\/(\d{4})/.exec(before.description ?? '');
  if (!received) throw new Error('Permit dataset no longer states when its data was received');
  const receivedThrough = `${received[3]}-${received[1]}-${received[2]}`;
  const [rows, parcels] = await Promise.all([fetchRows(fetchImpl), fetchParcels(fetchImpl)]);
  if ((await metadata(fetchImpl)).rowsUpdatedAt !== before.rowsUpdatedAt) throw new Error('Permit dataset changed during the download; run again');

  const { features, unlocated } = buildPermits({ rows, parcels, wardOf: wardLookup(current.features) });
  const bytes = Buffer.from(`${JSON.stringify({ type: 'FeatureCollection', source_url: PAGE_URL, as_of: receivedThrough, features })}\n`);
  const manifest = {
    source_title: before.name,
    publisher: before.attribution,
    source_url: PAGE_URL,
    license: before.license.name,
    received_through: receivedThrough,
    source_updated_at: new Date(before.rowsUpdatedAt * 1000).toISOString(),
    retrieved_at: now().toISOString(),
    query: { treasurycode: NEWARK, permitdate_from: FROM, fields: SOURCE_FIELDS },
    location_source: {
      title: 'Parcels and MOD-IV Composite of New Jersey', publisher: 'NJ Office of Information Technology, Office of GIS (NJOGIS)',
      url: PARCELS.replace(/\/query$/, ''), fields: PARCEL_FIELDS,
      method: 'Center of the parcel with the same block and lot. "parent lot" means the lot the permit\'s lot was divided from.',
    },
    ward_note: 'Neither source gives a ward. Wards carry over from the earlier bundled file, whose ward source is not recorded.',
    source_record_count: rows.length,
    unlocated_count: unlocated,
    ...describePermits(features),
    fields: PERMIT_FIELDS,
    asset: PERMIT_ASSET,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    limits: [
      'Raw, unaudited data as reported by the city. The state has not reviewed permits from the latest two months.',
      'The state deletes records 60 months after it receives them, so a later refresh can lose the oldest permits.',
      'Housing units are as reported on each permit. Permit updates can repeat them, and some permits list the same units as both sale and rental, so they must not be added up.',
    ],
  };
  return { bytes, manifest };
}

async function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const current = JSON.parse(await readFile(resolve(root, PERMIT_ASSET), 'utf8'));
  const { bytes, manifest } = await fetchPermitSnapshot({ current });
  if (manifest.record_count < current.features.length && !process.argv.includes('--allow-fewer')) {
    throw new Error(`The refresh has ${manifest.record_count} permits, fewer than the ${current.features.length} bundled now. The state deletes old records. Pass --allow-fewer to accept this.`);
  }
  await writeFile(resolve(root, PERMIT_ASSET), bytes);
  await writeFile(resolve(root, PERMIT_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Wrote ${manifest.record_count} of ${manifest.source_record_count} permits, ${manifest.permit_date_range.join(' to ')}; ${manifest.unlocated_count} had no matching parcel.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
