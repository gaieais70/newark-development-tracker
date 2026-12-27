// Acquires adopted Newark long term tax abatement ordinances from the City's public Legistar Web API,
// confirms each one's final passage from its action history, parses the official title conservatively,
// attaches NJGIN MOD-IV parcel outlines by block/lot, and writes a dated candidate directory.
//
//   node scripts/fetch-abatement-ordinances.mjs [--since 2018-01-01] [--out data/verified-candidates/<today>] [--cache <dir>]
//
// Nothing under public/ is changed; run `node scripts/build-verified-catalogs.mjs` afterwards to compose the
// bundled catalog. Requests are sequential with a short pause to stay polite to both public services.

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseCsv } from '../src/core/data/csv.js';
import { parseCatalogText } from '../src/core/data/imports.js';
import { cleanTitle, isLongTermGrantTitle, parseAbatementTitle, slimMatter, toTitleCase } from './lib/abatement-title.mjs';
import {
  AGREEMENT_HEADERS, PROJECT_HEADERS, agreementRow, assignProjectIds, centroid, csvLine, finalPassage, groupOrdinances,
  normalizeEntity, parcelFeatures, projectRow,
} from './lib/abatement-records.mjs';

const LEGISTAR = 'https://webapi.legistar.com/v1/newark';
const NJGIN = 'https://maps.nj.gov/arcgis/rest/services/Framework/Cadastral/MapServer/0/query';
const GEOCODER = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress';
const NEWARK_BOUNDS = { west: -74.26, east: -74.10, south: 40.66, north: 40.80 };
const BASE_DIR = 'public/data/verified';

const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : fallback; };
const retrievedAt = new Date();
const today = retrievedAt.toISOString().slice(0, 10);
const since = option('--since', '2018-01-01');
const outDir = resolve(process.cwd(), option('--out', `data/verified-candidates/${today}`));
if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error('--since must be an ISO date');

const cacheDir = option('--cache', null) ? resolve(process.cwd(), option('--cache')) : null;
if (cacheDir) await mkdir(cacheDir, { recursive: true });
let requests = 0;

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
/** GETs JSON with retries. `--cache <dir>` stores responses by URL hash so a rerun can skip the network. */
async function getJson(url, { attempts = 3 } = {}) {
  const cachePath = cacheDir ? resolve(cacheDir, `${createHash('sha256').update(url).digest('hex')}.json`) : null;
  if (cachePath) {
    try { return JSON.parse(await readFile(cachePath, 'utf8')); } catch {}
  }
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'newark-development-tracker data refresh' },
        signal: AbortSignal.timeout(60_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.json();
      if (body?.error) throw new Error(`service error ${JSON.stringify(body.error).slice(0, 200)}`);
      if (cachePath) await writeFile(cachePath, JSON.stringify(body));
      requests += 1;
      if (requests % 25 === 0) console.log(`  ${requests} requests…`);
      await pause(150);
      return body;
    } catch (error) {
      if (attempt >= attempts) throw new Error(`${url}: ${error.message}`);
      await pause(1000 * attempt);
    }
  }
}

async function adoptedAbatementMatters() {
  const filter = `MatterTypeName eq 'Ordinance' and substringof('TAX ABATEMENT',MatterTitle) and MatterPassedDate ge datetime'${since}'`;
  const matters = [];
  for (let skip = 0; ; skip += 1000) {
    const url = `${LEGISTAR}/matters?${new URLSearchParams({ $filter: filter, $top: '1000', $skip: String(skip), $orderby: 'MatterId' })}`;
    const page = await getJson(url);
    if (!Array.isArray(page)) throw new Error('Legistar matters response is not an array');
    matters.push(...page);
    if (page.length < 1000) break;
  }
  return matters;
}

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
async function parcelLookup(parcels) {
  if (!parcels.length) return { type: 'FeatureCollection', features: [] };
  const clauses = parcels.map(({ block, lot }) => `(PCLBLOCK=${quote(block)} AND PCLLOT=${quote(lot)})`).join(' OR ');
  const params = new URLSearchParams({
    where: `PCL_MUN='0714' AND (${clauses})`, outFields: 'PAMS_PIN,PCLBLOCK,PCLLOT,PCLQCODE,PROP_LOC,PCLLASTUPD',
    outSR: '4326', returnGeometry: 'true', f: 'geojson',
  });
  const result = await getJson(`${NJGIN}?${params}`);
  if (result.exceededTransferLimit || result.properties?.exceededTransferLimit) throw new Error('NJGIN transfer limit exceeded');
  const features = (result.features ?? []).filter((feature) => ['Polygon', 'MultiPolygon'].includes(feature.geometry?.type));
  const order = (feature) => parcels.findIndex(({ block, lot }) => feature.properties.PCLBLOCK === block && feature.properties.PCLLOT === lot);
  features.sort((a, b) => order(a) - order(b) || String(a.properties.PAMS_PIN).localeCompare(String(b.properties.PAMS_PIN)));
  return { type: 'FeatureCollection', features };
}

async function geocode(address) {
  const first = String(address ?? '').replace(/\([^)]*\)/g, ' ').split(/,|\band\b/i)[0].replace(/\s+/g, ' ').trim()
    .replace(/^(\d+)[-–]\d+\b/, '$1');
  if (!/^\d/.test(first)) return null;
  const params = new URLSearchParams({ address: `${first}, Newark, NJ`, benchmark: 'Public_AR_Current', format: 'json' });
  const result = await getJson(`${GEOCODER}?${params}`);
  const match = result?.result?.addressMatches?.[0];
  if (!match) return null;
  const { x, y } = match.coordinates ?? {};
  if (!(x >= NEWARK_BOUNDS.west && x <= NEWARK_BOUNDS.east && y >= NEWARK_BOUNDS.south && y <= NEWARK_BOUNDS.north)) return null;
  return { coordinates: [Number(x.toFixed(6)), Number(y.toFixed(6))], query: params.get('address'), matched: match.matchedAddress };
}

async function readBase() {
  const rows = async (file) => {
    const [headers, ...body] = parseCsv(await readFile(resolve(process.cwd(), BASE_DIR, file), 'utf8'));
    return body.map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ''])));
  };
  const projects = await rows('newark-ordinance-projects.csv');
  const agreements = await rows('newark-abatement-agreements.csv');
  return {
    projectIds: new Set(projects.map((row) => row.project_id)),
    projectByOrdinance: new Map(agreements.map((row) => [row.ordinance_id, row.project_id])),
    projectByDeveloper: new Map(projects.filter((row) => row.developer).map((row) => [normalizeEntity(row.developer), row.project_id])),
    projects,
  };
}

const matters = await adoptedAbatementMatters();
const selected = matters.filter((matter) => matter.MatterStatusName === 'Adopted' && isLongTermGrantTitle(matter.MatterTitle));
console.log(`Legistar: ${matters.length} adopted-or-other ordinance matters mention a tax abatement since ${since}; ${selected.length} grant a long term abatement.`);

const histories = {};
const ordinances = [];
const rejected = [];
for (const matter of selected) {
  const history = await getJson(`${LEGISTAR}/matters/${matter.MatterId}/histories`);
  histories[matter.MatterId] = history;
  const passage = finalPassage(history);
  if (!passage) { rejected.push({ file: matter.MatterFile, reason: 'no passing final adoption action in the history' }); continue; }
  ordinances.push({ matterId: matter.MatterId, file: matter.MatterFile, title: cleanTitle(matter.MatterTitle), passage,
    parsed: parseAbatementTitle(matter.MatterTitle) });
}
console.log(`Histories: ${ordinances.length} confirmed final passage; ${rejected.length} rejected.`);

const base = await readBase();
const locations = new Map();
const parcelMatches = new Map();
for (const ordinance of ordinances) {
  const { parsed } = ordinance;
  let match = { ...(await parcelLookup(parsed.parcels)), former: false };
  if (!match.features.length && parsed.formerParcels.length) match = { ...(await parcelLookup(parsed.formerParcels)), former: true };
  parcelMatches.set(ordinance.file, match);
  const point = centroid(match.features);
  const propLoc = match.features.map((feature) => feature.properties.PROP_LOC?.trim()).find(Boolean);
  const parcelAddress = propLoc ? toTitleCase(propLoc) : null;
  const lastUpdated = match.features.map((feature) => feature.properties.PCLLASTUPD).filter(Number.isFinite).sort().at(-1);
  if (point) {
    const lots = match.features.map((feature) => `B${feature.properties.PCLBLOCK} L${feature.properties.PCLLOT}`).join(', ');
    locations.set(ordinance.file, { coordinates: point, parcelAddress,
      method: `area-weighted centroid of NJGIN parcel polygon(s) ${lots}${match.former ? ' (predecessor lots named as former in the ordinance)' : ''}, parcels last updated ${new Date(lastUpdated).toISOString().slice(0, 10)}` });
    continue;
  }
  const geocoded = await geocode(parsed.address);
  locations.set(ordinance.file, geocoded
    ? { coordinates: geocoded.coordinates, parcelAddress, method: `U.S. Census Geocoder (Public_AR_Current) address-range match for "${geocoded.query}" (${geocoded.matched}); no NJGIN parcel matched the ordinance block/lot` }
    : { coordinates: null, parcelAddress, method: 'none' });
}

const groups = assignProjectIds(groupOrdinances(ordinances), base,
  (ordinance) => ordinance.parsed.address ?? locations.get(ordinance.file)?.parcelAddress);
const projectRows = [];
const agreementRows = [];
const parcelOut = [];
const report = [];
for (const group of groups) {
  const latest = group.ordinances.at(-1);
  const location = locations.get(latest.file);
  const address = latest.parsed.address ?? location.parcelAddress;
  const emitProject = !group.baseProject && location.coordinates && address;
  if (emitProject) projectRows.push(projectRow(group, location));
  const projectId = group.baseProject || emitProject ? group.projectId : null;
  for (const ordinance of group.ordinances) {
    agreementRows.push(agreementRow(ordinance, projectId, locations.get(ordinance.file)));
    parcelOut.push(...parcelFeatures(ordinance, projectId, parcelMatches.get(ordinance.file)));
    report.push({
      file: ordinance.file, matter_id: ordinance.matterId, final_passage: ordinance.passage, project_id: projectId,
      project_row: ordinance === latest ? (emitProject ? 'new' : group.baseProject ? 'existing catalog project' : 'omitted: no location or address') : 'grouped under a later ordinance',
      parsed: ordinance.parsed, parcels_matched: parcelMatches.get(ordinance.file).features.map((feature) => feature.properties.PAMS_PIN),
      parcels_from_former_lots: parcelMatches.get(ordinance.file).former, location: locations.get(ordinance.file).method,
    });
  }
}
agreementRows.sort((a, b) => a.status_as_of.localeCompare(b.status_as_of) || a.ordinance_id.localeCompare(b.ordinance_id));
projectRows.sort((a, b) => a.status_as_of.localeCompare(b.status_as_of) || a.project_id.localeCompare(b.project_id));
const agreementOrder = new Map(agreementRows.map((row, index) => [row.agreement_id, index]));
parcelOut.sort((a, b) => agreementOrder.get(a.properties.agreement_id) - agreementOrder.get(b.properties.agreement_id));

const projectsCsv = `${[PROJECT_HEADERS.join(','), ...projectRows.map((row) => csvLine(PROJECT_HEADERS, row))].join('\n')}\n`;
const agreementsCsv = `${[AGREEMENT_HEADERS.join(','), ...agreementRows.map((row) => csvLine(AGREEMENT_HEADERS, row))].join('\n')}\n`;
const parcelsJson = `${JSON.stringify({ type: 'FeatureCollection', features: parcelOut }, null, 1)}\n`;
for (const [kind, text, format] of [['projects', projectsCsv, 'csv'], ['pilot-agreements', agreementsCsv, 'csv'], ['pilot', parcelsJson, 'geojson']]) {
  const parsed = parseCatalogText(kind, text, format);
  if (parsed.issues.length) throw new Error(`${kind} output fails the app importer: ${JSON.stringify(parsed.issues.slice(0, 3))}`);
}

await mkdir(outDir, { recursive: true });
const write = (name, text) => writeFile(resolve(outDir, name), text);
await write('projects.csv', projectsCsv);
await write('pilot_agreements.csv', agreementsCsv);
await write('pilot_parcels.geojson', parcelsJson);
await write('legistar-matters.json', `${JSON.stringify(selected.map(slimMatter), null, 1)}\n`);
await write('report.json', `${JSON.stringify({
  retrieved_at: retrievedAt.toISOString(), since, legistar_query_matches: matters.length, selected: selected.length,
  confirmed: ordinances.length, rejected, project_groups: groups.length, new_projects: projectRows.length,
  agreements: agreementRows.length, parcel_outlines: parcelOut.length,
  action_names: [...new Set(ordinances.map((ordinance) => ordinance.passage.action))].sort(), ordinances: report,
}, null, 1)}\n`);
console.log(`Wrote ${outDir}: ${projectRows.length} new projects, ${agreementRows.length} agreements, ${parcelOut.length} parcel outlines.`);
