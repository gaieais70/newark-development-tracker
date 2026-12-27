// Builds the housing policy files for every municipality in the seven New Jersey counties that receive the most
// movers from New York, from state and federal files.
//
//   node scripts/fetch-policy-data.mjs [--cache <dir>]
//
// Writes public/data/policy/{municipalities,migration}.json, areas.geojson, and data/manifests/policy-source.json.
// public/data/policy/actions.json is written by hand and only hashed here.

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseCsv } from '../src/core/data/csv.js';
import { readSheet } from './lib/xlsx.mjs';

const COUNTIES = { '003': 'Bergen', '013': 'Essex', '017': 'Hudson', '023': 'Middlesex', '025': 'Monmouth', '031': 'Passaic', '039': 'Union' };
const PERMIT_YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025];
const YTD = { year: 2026, month: 11 };
const MOVE_YEARS = ['1920', '2021', '2122', '2223', '2324'];
const BPS = 'https://www2.census.gov/econ/bps/Place/Northeast%20Region/';
const ACS = 'https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/';
const AREAS = 'https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/NJ_Municipalities_3857/FeatureServer/0/query';
const RENT_SURVEY = 'https://www.nj.gov/dca/home/misc/Rent_Control_Survey.xlsx';
const OBLIGATIONS = 'https://www.nj.gov/dca/dlps/pdf/FourthRoundCalculation_Workbook.xlsx';

const args = process.argv.slice(2);
const cacheDir = args.includes('--cache') ? resolve(args[args.indexOf('--cache') + 1]) : null;
if (cacheDir) await mkdir(cacheDir, { recursive: true });
const sha = (data) => createHash('sha256').update(data).digest('hex');
const inputs = [];

async function get(url) {
  const path = cacheDir && resolve(cacheDir, sha(url));
  let bytes = null;
  if (path) try { bytes = await readFile(path); } catch { /* Not cached yet. */ }
  if (!bytes) {
    const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
    if (path) await writeFile(path, bytes);
  }
  inputs.push({ url, bytes: bytes.length, sha256: sha(bytes) });
  return bytes;
}
const check = (condition, message) => { if (!condition) throw new Error(message); };
const estimate = (value) => { const number = Number(value); return value !== '' && Number.isFinite(number) && number >= 0 ? number : null; };
const share = (part, whole) => (whole > 0 && part != null ? Math.round(part / whole * 1000) / 10 : null);
const tidy = (value) => (value == null ? null : String(value).replace(/\s+/g, ' ').trim() || null);

// Municipal outlines and codes
const query = new URLSearchParams({ where: `COUNTY IN (${Object.values(COUNTIES).map((name) => `'${name.toUpperCase()}'`).join(',')})`, outFields: 'GNIS_NAME,COUNTY,POP2020,SQ_MILES,CENSUS2020',
  orderByFields: 'CENSUS2020', maxAllowableOffset: '0.0012', geometryPrecision: '4', outSR: '4326', f: 'geojson' });
const outlines = JSON.parse(await get(`${AREAS}?${query}`));
const towns = new Map(outlines.features.map(({ properties: p }) => {
  // The state names Orange "Township of City of Orange"; its other files say Orange City.
  const [, type, name] = p.GNIS_NAME === 'Township of City of Orange' ? [null, 'City', 'Orange'] : /^(City|Town|Township|Borough|Village) of (.+)$/.exec(p.GNIS_NAME) ?? [];
  check(name, `unexpected municipality name ${p.GNIS_NAME}`);
  return [p.CENSUS2020.slice(0, 10), { id: p.CENSUS2020.slice(0, 10), name, type, county: COUNTIES[p.CENSUS2020.slice(2, 5)], population_2020: p.POP2020 }];
}));
check(towns.size === 219, `expected 219 municipalities, found ${towns.size}`);

// Rent control survey. It has no Census code, so rows are matched on county, name, and type.
const plain = (value) => value.toLowerCase().replace(/[^a-z ]/g, '').trim();
const byName = new Map([...towns.values()].flatMap((town) => [[`${plain(town.county)}|${plain(town.name)} ${plain(town.type)}`, town], [`${plain(town.county)}|${plain(town.name)}`, town]]));
const rentBook = await get(RENT_SURVEY);
const reviewed = JSON.parse(await readFile('data/policy/reviewed-caps.json', 'utf8')).caps;
const survey = readSheet(rentBook, 'Survey');
const header = survey.findIndex((row) => row[0] === 'DCA Municode');
check(header >= 0 && survey[header][8] === 'Units-in-Structure Ordinance Applies to' && survey[header][9] === 'Rent Increase Limit' && survey[header][10] === 'Exceptions', 'the rent control survey columns changed');
const unmatched = [];
const townFor = (name, county) => {
  return byName.get(`${plain(county)}|${plain(name)}`) ?? null;
};
const statuses = readSheet(rentBook, 'Munis by Rent Control Status').map((row) => row.filter((value) => value != null)).filter((row) => row.length === 3 && Object.values(COUNTIES).includes(row[1]));
for (const [name, county, answer] of statuses) {
  const town = townFor(name, county);
  if (!town) { unmatched.push(`${name}, ${county}`); continue; }
  check(['Yes', 'No'].includes(answer), `${name}: unexpected rent control answer ${answer}`);
  town.rent_control = { status: answer === 'Yes' ? 'ordinance' : 'none' };
}
for (const row of survey.slice(header + 1)) {
  if (!Object.values(COUNTIES).includes(row[3])) continue;
  const town = townFor(row[2], row[3]);
  if (!town) { unmatched.push(`${row[2]}, ${row[3]}`); continue; }
  if (town.rent_control?.status !== 'ordinance') continue;
  const limit = typeof row[9] === 'number' && row[9] < 1 ? `${row[9] * 100}%` : tidy(row[9]);
  const applies = tidy(row[8]);
  const code = limit && sha(limit).slice(0, 12);
  const cap = reviewed[town.id];
  if (cap && cap.text_sha !== code) console.log(`REVIEW ${town.name}: the survey text changed (${code}): ${limit}`);
  town.rent_control = { status: /mobile home/i.test(applies ?? '') ? 'mobile_homes' : 'ordinance', applies_to: applies, limit, exceptions: tidy(row[10])?.replace(/^Exception\(?s?\)?\s*[-–]\s*/, '') ?? null,
    ordinance_url: /^https?:\/\/\S+$/.test(row[6] ?? '') ? row[6] : null, ...(cap?.text_sha === code && { cap: cap.summary, max_pct: cap.max_pct }) };
}
check(!unmatched.length, `rent control rows without a municipality: ${unmatched.join('; ')}`);

// Fourth Round obligations
const summary = readSheet(await get(OBLIGATIONS), 'Final Summary');
const top = summary.findIndex((row) => String(row[0]).startsWith('County Subdivision FIPS'));
const column = (name) => { const index = summary[top].findIndex((value) => String(value).trim() === name); check(index >= 0, `the obligations workbook has no column ${name}`); return index; };
const [present, urban, prospective] = [column('Present Need'), column('Qualified Urban Aid Municipality'), column('Prospective Need Obligation with 1,000/20% Cap')];
for (const row of summary.slice(top + 1)) {
  const town = towns.get(String(row[0]).padStart(10, '0'));
  if (town) town.obligation = { present_need: Math.round(Number(row[present])), prospective_need: Math.round(Number(row[prospective])), urban_aid: Number(row[urban]) === 1 };
}

// Building permits: units authorized in new privately owned residential buildings
const permitRows = async (file) => (await get(`${BPS}${file}`)).toString('latin1').split(/\r?\n/).map((line) => line.split(',')).filter((row) => row[1] === '34' && row.length >= 41);
for (const [file, year] of [...PERMIT_YEARS.map((value) => [`ne${value}a.txt`, value]), [`ne${String(YTD.year).slice(2)}${YTD.month}y.txt`, 'ytd']]) {
  for (const row of await permitRows(file)) {
    const town = towns.get(`34${row[3].trim()}${row[6].trim()}`);
    if (!town) continue;
    const units = (start) => [0, 3, 6, 9].map((offset) => Number(row[start + offset + 1]));
    const all = units(17);
    town.permits ??= {};
    const entry = town.permits[year] ??= { units: 0, multifamily: 0, reported: 0 };
    entry.units += all.reduce((sum, value) => sum + value, 0);
    entry.multifamily += all[3];
    entry.reported += units(29).reduce((sum, value) => sum + value, 0);
  }
}

// 2020-2024 ACS five-year estimates
const acsTable = async (table) => {
  const [head, ...lines] = (await get(`${ACS}acsdt5y2024-${table}.dat`)).toString('utf8').split('\n');
  const names = head.trim().split('|');
  return new Map(lines.filter((line) => line.startsWith('0600000US34')).map((line) => { const cells = line.trim().split('|'); return [cells[0].slice(9), Object.fromEntries(names.map((name, index) => [name.split('_')[1], cells[index]]))]; }));
};
const [population, income, tenure, rent, burden, value] = await Promise.all(['b01003', 'b19013', 'b25003', 'b25064', 'b25070', 'b25077'].map(acsTable));
for (const [id, town] of towns) {
  const cell = (table, name) => estimate(table.get(id)?.[name] ?? '');
  const burdened = ['E007', 'E008', 'E009', 'E010'].map((name) => cell(burden, name)).reduce((sum, item) => sum + (item ?? 0), 0);
  const computed = (cell(burden, 'E001') ?? 0) - (cell(burden, 'E011') ?? 0);
  town.acs = { population: cell(population, 'E001'), median_income: cell(income, 'E001'), median_rent: cell(rent, 'E001'), median_rent_moe: cell(rent, 'M001'), renter_share: share(cell(tenure, 'E003'), cell(tenure, 'E001')),
    burdened_share: share(burdened, computed), median_home_value: cell(value, 'E001') };
}

// IRS moves between New York State and each New Jersey county. County pairs with few returns are withheld, so totals are floors.
const moves = {};
for (const span of MOVE_YEARS) {
  for (const direction of ['in', 'out']) {
    const [names, ...lines] = parseCsv((await get(`https://www.irs.gov/pub/irs-soi/county${direction}flow${span}.csv`)).toString('latin1').replace(/^\u00ef\u00bb\u00bf/, ''));
    const rows = lines.map((line) => Object.fromEntries(names.map((name, index) => [name, line[index]])));
    const [here, there] = direction === 'in' ? ['y2', 'y1'] : ['y1', 'y2'];
    for (const row of rows) {
      const people = Number(row.n2);
      if (Number(row[`${here}_statefips`]) !== 34 || Number(row[`${there}_statefips`]) !== 36 || !(people > 0)) continue;
      const county = String(Number(row[`${here}_countyfips`])).padStart(3, '0');
      const year = `20${span.slice(0, 2)}-20${span.slice(2)}`;
      const entry = (moves[county] ??= {})[year] ??= { in: 0, out: 0, in_agi_thousands: 0, in_returns: 0 };
      entry[direction] += people;
      if (direction === 'in') { entry.in_agi_thousands += Number(row.agi); entry.in_returns += Number(row.n1); }
    }
  }
}
const NAMES = { ...COUNTIES, '001': 'Atlantic', '005': 'Burlington', '007': 'Camden', '009': 'Cape May', '011': 'Cumberland', '015': 'Gloucester', '019': 'Hunterdon', '021': 'Mercer', '027': 'Morris', '029': 'Ocean', '033': 'Salem', '035': 'Somerset', '037': 'Sussex', '041': 'Warren' };
const latest = `20${MOVE_YEARS.at(-1).slice(0, 2)}-20${MOVE_YEARS.at(-1).slice(2)}`;
const counties = Object.entries(moves).map(([fips, years]) => ({ fips, county: NAMES[fips], covered: Object.hasOwn(COUNTIES, fips), years })).sort((a, b) => (b.years[latest]?.in ?? 0) - (a.years[latest]?.in ?? 0));
check(counties.length > 7 && counties.slice(0, 7).every((item) => item.covered), 'the seven covered counties are no longer the seven largest destinations');

const today = new Date().toISOString().slice(0, 10);
const list = [...towns.values()].sort((a, b) => b.population_2020 - a.population_2020);
for (const town of list) check(town.rent_control && town.obligation && town.permits?.[2025] && town.acs.population != null, `${town.name}, ${town.county}: a source has no row`);
const files = {
  municipalities: ['municipalities.json', { retrieved_on: today, permits_through: `${YTD.year}-${YTD.month}`, permit_years: PERMIT_YEARS, municipalities: list }, { label: 'Housing policy by municipality', scope: '219 municipalities in Hudson, Bergen, Essex, Middlesex, Union, Monmouth, and Passaic counties.',
    publisher: 'NJ Department of Community Affairs; US Census Bureau', vintage: '2026 rent control survey; October 2024 obligations; permits to November 2026; ACS 2020-2024', source_url: RENT_SURVEY,
    note: 'State survey text is quoted as published. Obligations are the state calculation; a court settlement can set a different number.' }],
  migration: ['migration.json', { retrieved_on: today, years: MOVE_YEARS.map((span) => `20${span.slice(0, 2)}-20${span.slice(2)}`), counties }, { label: 'Moves between New York State and New Jersey counties', scope: 'People on tax returns that changed county between filing years.', publisher: 'IRS Statistics of Income',
    vintage: latest, source_url: 'https://www.irs.gov/statistics/soi-tax-stats-migration-data', note: 'Small county pairs are withheld by the IRS, so each total is a floor.' }],
  areas: ['areas.geojson', { type: 'FeatureCollection', features: outlines.features.map(({ properties, geometry }) => ({ type: 'Feature', properties: { id: properties.CENSUS2020.slice(0, 10) }, geometry })) }, { label: 'Municipal outlines for the policy map', scope: 'Simplified for a small map. Not a legal boundary.',
    publisher: 'NJ Office of GIS', vintage: '2025-04-10', source_url: AREAS.replace(/\/query$/, ''), note: 'Simplified to about 130 m.' }],
  actions: ['actions.json', null, { label: 'Housing laws, bills, and local votes', scope: 'Federal, state, and local actions reviewed by hand. Not a complete list.', publisher: 'Compiled from the source named on each entry', vintage: null, source_url: null, note: 'Status is as of the review date in the file.' }],
};
const manifest = { captured_on: today, files: {}, inputs: inputs.sort((a, b) => a.url.localeCompare(b.url)) };
for (const [key, [name, data, about]] of Object.entries(files)) {
  const path = `public/data/policy/${name}`;
  if (data) await writeFile(path, `${JSON.stringify(data)}\n`);
  const bytes = await readFile(path);
  manifest.files[key] = { file: path, bytes: bytes.length, sha256: sha(bytes), ...about };
}
await writeFile('data/manifests/policy-source.json', `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Wrote ${list.length} municipalities, ${counties.length} counties.`);
