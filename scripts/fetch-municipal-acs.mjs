import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeMunicipalAcs, MUNICIPAL_ACS_ASSET } from '../src/features/municipal-acs/data.js';

const BASE_URL = 'https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/';
export const MUNICIPAL_ACS_SOURCE_FILES = {
  B01003: { url: `${BASE_URL}data/5YRData/acsdt5y2024-b01003.dat`, bytes: 18313708, sha256: '38d1a992bb058d184009b10b9b34987279aee575e4323165cfb5706c69b6ca90' },
  B19013: { url: `${BASE_URL}data/5YRData/acsdt5y2024-b19013.dat`, bytes: 17917916, sha256: 'b25a176b0e6c339b6f3a2a0d3d8446bf06f5f080b4395993ec9a8313efb1c229' },
  B25064: { url: `${BASE_URL}data/5YRData/acsdt5y2024-b25064.dat`, bytes: 17272062, sha256: 'b36e6dc1fcef36b8b307d31b37517b64c80d8b9c70d48c9b1894242860f42eb0' },
  geos: { url: `${BASE_URL}documentation/Geos20245YR.txt`, bytes: 90707242, sha256: 'b87a1d1a4db9f826d0d133d20cbf7d011932f9ec2cfa74eacf8c9cf387aea344' },
  shells: { url: `${BASE_URL}documentation/ACS20245YR_Table_Shells.txt`, bytes: 5622840, sha256: '5b46f4af873744a415c4974204010db976e2a61ff916674732f81c496a6b517d' },
};

const MAX_RESPONSE_BYTES = 100 * 1024 * 1024;
const GEO_IDS = ['0600000US3401351000', '0600000US3401730210'];
const GEO_HEADER = 'FILEID|STUSAB|SUMLEVEL|COMPONENT|US|REGION|DIVISION|STATE|COUNTY|COUSUB|PLACE|TRACT|BLKGRP|CONCIT|AIANHH|AIANHHFP|AIHHTLI|AITS|AITSFP|ANRC|CBSA|CSA|METDIV|MACC|MEMI|NECTA|CNECTA|NECTADIV|UA|CDCURR|SLDU|SLDL|ZCTA5|SUBMCD|SDELM|SDSEC|SDUNI|UR|PCI|PUMA5|GEO_ID|NAME|BTTR|BTBG|TL_GEO_ID';
const SHELL_HEADER = 'Table ID|Line|Indent|Unique ID|Label|Title|Universe|Type';
const EXPECTED_GEOGRAPHIES = new Map([
  [GEO_IDS[0], { name: 'Newark city, Essex County, New Jersey', state: '34', county: '013', countySubdivision: '51000' }],
  [GEO_IDS[1], { name: 'Harrison town, Hudson County, New Jersey', state: '34', county: '017', countySubdivision: '30210' }],
]);
const TABLES = {
  B01003: {
    header: 'GEO_ID|B01003_E001|B01003_M001',
    definition: { line: '1.0', uniqueId: 'B01003_001', label: 'Total', title: 'Total Population', universe: 'Total population', type: 'int' },
    units: 'people',
  },
  B19013: {
    header: 'GEO_ID|B19013_E001|B19013_M001',
    definition: { line: '1.0', uniqueId: 'B19013_001', label: 'Median household income in the past 12 months (in 2024 inflation-adjusted dollars)', title: 'Median Household Income in the Past 12 Months (in 2024 Inflation-Adjusted Dollars)', universe: 'Households', type: 'int' },
    units: 'annual 2024 inflation-adjusted USD',
  },
  B25064: {
    header: 'GEO_ID|B25064_E001|B25064_M001',
    definition: { line: '1.0', uniqueId: 'B25064_001', label: 'Median gross rent', title: 'Median Gross Rent (Dollars)', universe: 'Renter-occupied housing units paying cash rent', type: 'int' },
    units: 'monthly USD, including estimated utilities/fuels',
  },
};
const SENTINELS = new Set([-999999999, -888888888, -777777777, -666666666, -555555555, -333333333, -222222222]);
const isBytes = (value) => Buffer.isBuffer(value) || value instanceof Uint8Array;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function* bufferLines(input) {
  const buffer = Buffer.from(input);
  let start = 0;
  while (start < buffer.length) {
    let end = buffer.indexOf(0x0a, start);
    if (end < 0) end = buffer.length;
    let line = buffer.toString('utf8', start, end);
    if (line.endsWith('\r')) line = line.slice(0, -1);
    yield line;
    start = end + 1;
  }
}

function validateInputs({ dataFiles, geos, shells, pins, expectedGeoIds }) {
  if (!dataFiles || Object.keys(dataFiles).sort().join(',') !== Object.keys(TABLES).sort().join(',')) {
    throw new Error('ACS extraction requires exactly the three selected data table files');
  }
  if (!isBytes(geos) || !isBytes(shells) || !pins || !Array.isArray(expectedGeoIds) || expectedGeoIds.length !== 2 ||
    [...expectedGeoIds].sort().join('|') !== [...GEO_IDS].sort().join('|')) {
    throw new Error('ACS extraction requires the verified geography, shell and two GEO_ID inputs');
  }
  const keys = [...Object.keys(dataFiles), 'geos', 'shells'];
  if (Object.keys(pins).sort().join(',') !== [...keys].sort().join(',')) throw new Error('ACS extraction pins must cover exactly five source files');
  const buffers = { ...dataFiles, geos, shells };
  for (const key of keys) {
    const pin = pins[key];
    if (!isBytes(buffers[key]) || !pin || typeof pin.url !== 'string' || !/^https:\/\//.test(pin.url) ||
      !Number.isSafeInteger(pin.bytes) || !/^[a-f\d]{64}$/.test(pin.sha256)) {
      throw new Error(`ACS source ${key} has malformed byte pins`);
    }
    if (buffers[key].length !== pin.bytes) throw new Error(`ACS source ${key} byte length does not match its pin`);
    if (sha256(buffers[key]) !== pin.sha256) throw new Error(`ACS source ${key} SHA-256 does not match its pin`);
  }
}

function parsePipeRows(input, headerExpected, label) {
  const lines = bufferLines(input);
  const header = lines.next().value;
  if (header !== headerExpected) throw new Error(`ACS ${label} header differs from the verified pipe header`);
  const fields = header.split('|');
  return { fields, lines };
}

function exactSelectedRows(input, header, expectedIds, label) {
  const { lines } = parsePipeRows(input, header, label);
  const selected = new Map();
  for (const line of lines) {
    if (!line) continue;
    const geoId = line.slice(0, line.indexOf('|'));
    if (!expectedIds.includes(geoId)) continue;
    if (selected.has(geoId)) throw new Error(`Duplicate ACS ${label} GEO_ID ${geoId}`);
    const cells = line.split('|');
    if (cells.length !== 3) throw new Error(`Malformed ACS ${label} selected row ${geoId}`);
    selected.set(geoId, { line, estimate: cells[1], moe: cells[2] });
  }
  if (selected.size !== expectedIds.length) throw new Error(`ACS ${label} must contain exactly one row for each selected GEO_ID`);
  return selected;
}

function parseSourceNumber(value, label) {
  if (!/^-?\d+$/.test(value)) throw new Error(`ACS ${label} is not an integer source value`);
  const number = Number(value);
  if (SENTINELS.has(number)) throw new Error(`ACS ${label} is a jam/sentinel value and cannot be pinned as a municipal estimate`);
  if (!Number.isSafeInteger(number) || number < 0) throw new Error(`ACS ${label} has an unexpected negative or unsafe value`);
  return number;
}

function parseGeographies(input, expectedIds) {
  const { fields, lines } = parsePipeRows(input, GEO_HEADER, 'geography');
  const indexes = Object.fromEntries(['GEO_ID', 'SUMLEVEL', 'COMPONENT', 'STATE', 'COUNTY', 'COUSUB', 'NAME'].map((key) => [key, fields.indexOf(key)]));
  if (Object.values(indexes).some((index) => index < 0)) throw new Error('ACS geography header is missing required identity fields');
  const selected = new Map();
  for (const line of lines) {
    if (!line) continue;
    const cells = line.split('|');
    const geoId = cells[indexes.GEO_ID];
    if (!expectedIds.includes(geoId)) continue;
    if (selected.has(geoId)) throw new Error(`Duplicate ACS geography GEO_ID ${geoId}`);
    if (cells.length !== fields.length) throw new Error(`Malformed ACS geography row ${geoId}: unexpected column count`);
    const expected = EXPECTED_GEOGRAPHIES.get(geoId);
    const actual = {
      sumlevel: cells[indexes.SUMLEVEL], component: cells[indexes.COMPONENT], state: cells[indexes.STATE],
      county: cells[indexes.COUNTY], countySubdivision: cells[indexes.COUSUB], name: cells[indexes.NAME],
    };
    if (actual.sumlevel !== '060' || actual.component !== '00' || actual.state !== expected.state ||
      actual.county !== expected.county || actual.countySubdivision !== expected.countySubdivision || actual.name !== expected.name) {
      throw new Error(`ACS geography identity does not match the verified ${expected.name} county subdivision`);
    }
    selected.set(geoId, { line, ...actual });
  }
  if (selected.size !== expectedIds.length) throw new Error('ACS geography source must contain exactly the selected Newark and Harrison rows');
  return selected;
}

function parseShellDefinitions(input) {
  const { fields, lines } = parsePipeRows(input, SHELL_HEADER, 'table shell');
  const indexes = Object.fromEntries(['Table ID', 'Line', 'Unique ID', 'Label', 'Title', 'Universe', 'Type'].map((key) => [key, fields.indexOf(key)]));
  if (Object.values(indexes).some((index) => index < 0)) throw new Error('ACS table shell header is missing required definition fields');
  const selected = new Map();
  for (const line of lines) {
    if (!line) continue;
    const cells = line.split('|');
    const table = cells[indexes['Table ID']];
    if (!Object.hasOwn(TABLES, table)) continue;
    if (cells[indexes.Line] !== '1.0') continue;
    if (selected.has(table)) throw new Error(`Duplicate ACS ${table} line-1 table-shell definition`);
    const expected = TABLES[table].definition;
    const actual = {
      line: cells[indexes.Line], uniqueId: cells[indexes['Unique ID']], label: cells[indexes.Label],
      title: cells[indexes.Title], universe: cells[indexes.Universe], type: cells[indexes.Type],
    };
    for (const [key, value] of Object.entries(expected)) {
      if (actual[key] !== value) throw new Error(`ACS ${table} table-shell ${key} definition changed`);
    }
    selected.set(table, { ...actual, sourceLine: line });
  }
  if (selected.size !== Object.keys(TABLES).length) throw new Error('ACS table shell must include all three line-1 definitions');
  return selected;
}

export function extractMunicipalAcsSnapshot(input) {
  validateInputs(input);
  const { dataFiles, geos, shells, pins, expectedGeoIds } = input;
  const geographies = parseGeographies(geos, expectedGeoIds);
  const definitions = parseShellDefinitions(shells);
  const dataRows = Object.fromEntries(Object.entries(TABLES).map(([table, contract]) => [table, exactSelectedRows(dataFiles[table], contract.header, expectedGeoIds, table)]));
  const rows = expectedGeoIds.map((geoId) => {
    const geography = geographies.get(geoId);
    const metrics = {};
    for (const table of Object.keys(TABLES)) {
      const source = dataRows[table].get(geoId);
      metrics[table] = {
        estimate: parseSourceNumber(source.estimate, `${geoId} ${table} estimate`),
        moe: parseSourceNumber(source.moe, `${geoId} ${table} MOE`),
      };
    }
    return {
      geoId,
      name: geography.name,
      state: geography.state,
      county: geography.county,
      countySubdivision: geography.countySubdivision,
      metrics,
    };
  }).sort((left, right) => left.geoId.localeCompare(right.geoId));
  const snapshot = { schema: 'acs5-2024-cousub-v1', period: '2020-2024', releaseDate: '2026-01-29', geography: 'county subdivision', rows };
  normalizeMunicipalAcs(snapshot);
  const sourceLines = {
    geographyHeader: GEO_HEADER,
    geographies: Object.fromEntries([...geographies].map(([geoId, value]) => [geoId, value.line])),
    data: Object.fromEntries(Object.entries(dataRows).map(([table, source]) => [table, Object.fromEntries([...source].map(([geoId, value]) => [geoId, value.line]))])),
    definitions: Object.fromEntries([...definitions].map(([table, value]) => [table, value.sourceLine])),
  };
  return { snapshot, sourceLines, pins: structuredClone(pins) };
}

async function downloadPinnedFile(fetchImpl, [key, pin]) {
  if (pin.bytes > MAX_RESPONSE_BYTES) throw new Error(`ACS source ${key} exceeds the 100 MiB response limit`);
  const response = await fetchImpl(pin.url, { signal: AbortSignal.timeout(120000) });
  if (!response?.ok) throw new Error(`Census ${key} download: HTTP ${response?.status ?? 'request failed'}`);
  const declaredLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES) throw new Error(`Census ${key} response exceeds the 100 MiB download cap`);
  if (!response.body) throw new Error(`Census ${key} response has no body`);
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    const bytes = Buffer.from(chunk);
    total += bytes.length;
    if (total > MAX_RESPONSE_BYTES) throw new Error(`Census ${key} response exceeds the 100 MiB download cap`);
    chunks.push(bytes);
  }
  const bytes = Buffer.concat(chunks, total);
  if (bytes.length !== pin.bytes) throw new Error(`Census ${key} byte length differs from its approved pin`);
  if (sha256(bytes) !== pin.sha256) throw new Error(`Census ${key} SHA-256 differs from its approved pin`);
  return bytes;
}

export async function fetchMunicipalAcsSnapshot({ fetchImpl = fetch, now = () => new Date() } = {}) {
  const entries = Object.entries(MUNICIPAL_ACS_SOURCE_FILES);
  const downloaded = Object.fromEntries(await Promise.all(entries.map(async (entry) => [entry[0], await downloadPinnedFile(fetchImpl, entry)])));
  const extraction = extractMunicipalAcsSnapshot({
    dataFiles: { B01003: downloaded.B01003, B19013: downloaded.B19013, B25064: downloaded.B25064 },
    geos: downloaded.geos, shells: downloaded.shells,
    pins: MUNICIPAL_ACS_SOURCE_FILES, expectedGeoIds: GEO_IDS,
  });
  const retrievedAt = now().toISOString();
  const bytes = Buffer.from(`${JSON.stringify(extraction.snapshot, null, 2)}\n`, 'utf8');
  const manifest = {
    source_title: '2020-2024 ACS 5-year county subdivision reference',
    publisher: 'U.S. Census Bureau',
    period: '2020-2024',
    releaseDate: '2026-01-29',
    geography: 'county subdivision',
    retrieved_at: retrievedAt,
    source_files: Object.fromEntries(entries.map(([key, pin]) => [key, pin])),
    snapshot: { asset: MUNICIPAL_ACS_ASSET, bytes: bytes.length, sha256: sha256(bytes) },
    selected_source_lines: extraction.sourceLines,
    table_definitions: Object.fromEntries(Object.entries(TABLES).map(([table, value]) => [table, {
      ...value.definition,
      estimateField: `${table}_E001`,
      moeField: `${table}_M001`,
      units: value.units,
    }])),
    confidence_level: '90%',
    source_links: {
      release: 'https://www.census.gov/programs-surveys/acs/news/data-releases/2024/release.html',
      summary_file: 'https://www.census.gov/programs-surveys/acs/data/summary-file.html',
      moe: 'https://www.census.gov/programs-surveys/acs/methodology/sample-size-and-data-quality/sample-size-definitions.html',
      gross_rent: 'https://www.census.gov/programs-surveys/acs/technical-documentation/user-notes/2025-06.html',
      special_values: 'https://www.census.gov/data/developers/data-sets/acs-1year/notes-on-acs-estimate-and-annotation-values.html',
      migration_special_values: 'https://www.census.gov/data/developers/data-sets/acs-migration-flows/data-notes.html',
    },
    missing_value_codes: [-999999999, -888888888, -777777777, -666666666, -555555555, -333333333, -222222222],
    limitations: [
      'These are 2020-2024 ACS 5-year period estimates released 2026-01-29, not 2024 point-in-time counts or continuously latest values.',
      'Municipal county-subdivision rows are separate from supplied Essex County tract data and 2026-01-01 municipality boundaries; no join, subtraction, trend, or significance comparison is made.',
      'Estimate and margin of error are shown independently at the published 90% confidence level; missing jam values are not zero.',
      'Median gross rent is monthly contract rent plus estimated monthly utilities/fuels.',
    ],
  };
  return { bytes, manifest };
}

const defaultAssetPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public/data/official/newark-harrison-acs5-2024.json');
const defaultManifestPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'data/manifests/municipal-acs-source.json');

export async function runMunicipalAcsAcquisition({ fetchImpl = fetch, now = () => new Date(), assetPath = defaultAssetPath, manifestPath = defaultManifestPath } = {}) {
  const acquired = await fetchMunicipalAcsSnapshot({ fetchImpl, now });
  await mkdir(dirname(assetPath), { recursive: true });
  await mkdir(dirname(manifestPath), { recursive: true });
  await writeFile(assetPath, acquired.bytes);
  await writeFile(manifestPath, `${JSON.stringify(acquired.manifest, null, 2)}\n`, 'utf8');
  return acquired;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runMunicipalAcsAcquisition().then(({ bytes, manifest }) => {
    console.log(`Saved ACS snapshot: ${bytes.length} bytes sha256=${manifest.snapshot.sha256}; retrieved ${manifest.retrieved_at}`);
  }).catch((error) => {
    console.error(`Municipal ACS acquisition failed: ${error.message}`);
    process.exitCode = 1;
  });
}
