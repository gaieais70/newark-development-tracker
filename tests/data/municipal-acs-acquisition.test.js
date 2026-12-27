import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  MUNICIPAL_ACS_SOURCE_FILES,
  extractMunicipalAcsSnapshot,
  runMunicipalAcsAcquisition,
} from '../../scripts/fetch-municipal-acs.mjs';

const IDs = ['0600000US3401351000', '0600000US3401730210'];
const headers = {
  B01003: 'GEO_ID|B01003_E001|B01003_M001',
  B19013: 'GEO_ID|B19013_E001|B19013_M001',
  B25064: 'GEO_ID|B25064_E001|B25064_M001',
};
const values = {
  B01003: [[310178, 77], [20369, 49]],
  B19013: [[52060, 1772], [93013, 12460]],
  B25064: [[1392, 21], [2226, 94]],
};
const geoFields = 'FILEID|STUSAB|SUMLEVEL|COMPONENT|US|REGION|DIVISION|STATE|COUNTY|COUSUB|PLACE|TRACT|BLKGRP|CONCIT|AIANHH|AIANHHFP|AIHHTLI|AITS|AITSFP|ANRC|CBSA|CSA|METDIV|MACC|MEMI|NECTA|CNECTA|NECTADIV|UA|CDCURR|SLDU|SLDL|ZCTA5|SUBMCD|SDELM|SDSEC|SDUNI|UR|PCI|PUMA5|GEO_ID|NAME|BTTR|BTBG|TL_GEO_ID'.split('|');
const geographyLine = ({ geoId, state, county, countySubdivision, name }) => {
  const row = Object.fromEntries(geoFields.map((field) => [field, '']))
  Object.assign(row, { FILEID: 'ACSSF', STUSAB: 'NJ', SUMLEVEL: '060', COMPONENT: '00', STATE: state, COUNTY: county, COUSUB: countySubdivision, GEO_ID: geoId, NAME: name });
  return geoFields.map((field) => row[field]).join('|');
};
const geos = [
  geoFields.join('|'),
  geographyLine({ geoId: IDs[0], state: '34', county: '013', countySubdivision: '51000', name: 'Newark city, Essex County, New Jersey' }),
  geographyLine({ geoId: IDs[1], state: '34', county: '017', countySubdivision: '30210', name: 'Harrison town, Hudson County, New Jersey' }),
].join('\n');
const shells = [
  'Table ID|Line|Indent|Unique ID|Label|Title|Universe|Type',
  'B01003|1.0|0|B01003_001|Total|Total Population|Total population|int',
  'B19013|1.0|0|B19013_001|Median household income in the past 12 months (in 2024 inflation-adjusted dollars)|Median Household Income in the Past 12 Months (in 2024 Inflation-Adjusted Dollars)|Households|int',
  'B25064|1.0|0|B25064_001|Median gross rent|Median Gross Rent (Dollars)|Renter-occupied housing units paying cash rent|int',
].join('\n');
const tableBuffers = Object.fromEntries(Object.keys(headers).map((table) => [table, Buffer.from([
  headers[table],
  ...IDs.map((id, index) => `${id}|${values[table][index][0]}|${values[table][index][1]}`),
].join('\n'))]));
const buffers = { ...tableBuffers, geos: Buffer.from(geos), shells: Buffer.from(shells) };
const fixturePins = Object.fromEntries(Object.entries(buffers).map(([key, bytes]) => [key, {
  url: `https://source.test/${key}.txt`, bytes: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
} ]));
const fixtureInput = (changes = {}) => ({
  dataFiles: { ...tableBuffers }, geos: buffers.geos, shells: buffers.shells,
  pins: fixturePins, expectedGeoIds: IDs, ...changes,
});

test('pins all five Census source paths to approved URL, byte length and SHA-256', () => {
  assert.deepEqual(Object.keys(MUNICIPAL_ACS_SOURCE_FILES).sort(), ['B01003', 'B19013', 'B25064', 'geos', 'shells']);
  assert.deepEqual(MUNICIPAL_ACS_SOURCE_FILES, {
    B01003: { url: 'https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/acsdt5y2024-b01003.dat', bytes: 18313708, sha256: '38d1a992bb058d184009b10b9b34987279aee575e4323165cfb5706c69b6ca90' },
    B19013: { url: 'https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/acsdt5y2024-b19013.dat', bytes: 17917916, sha256: 'b25a176b0e6c339b6f3a2a0d3d8446bf06f5f080b4395993ec9a8313efb1c229' },
    B25064: { url: 'https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/acsdt5y2024-b25064.dat', bytes: 17272062, sha256: 'b36e6dc1fcef36b8b307d31b37517b64c80d8b9c70d48c9b1894242860f42eb0' },
    geos: { url: 'https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/documentation/Geos20245YR.txt', bytes: 90707242, sha256: 'b87a1d1a4db9f826d0d133d20cbf7d011932f9ec2cfa74eacf8c9cf387aea344' },
    shells: { url: 'https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/documentation/ACS20245YR_Table_Shells.txt', bytes: 5622840, sha256: '5b46f4af873744a415c4974204010db976e2a61ff916674732f81c496a6b517d' },
  });
});

test('extracts exact pinned identity, source lines, definitions and six E/M pairs', () => {
  const result = extractMunicipalAcsSnapshot(fixtureInput());
  assert.deepEqual(result.snapshot, {
    schema: 'acs5-2024-cousub-v1', period: '2020-2024', releaseDate: '2026-01-29', geography: 'county subdivision',
    rows: [
      { geoId: IDs[0], name: 'Newark city, Essex County, New Jersey', state: '34', county: '013', countySubdivision: '51000', metrics: {
        B01003: { estimate: 310178, moe: 77 }, B19013: { estimate: 52060, moe: 1772 }, B25064: { estimate: 1392, moe: 21 },
      } },
      { geoId: IDs[1], name: 'Harrison town, Hudson County, New Jersey', state: '34', county: '017', countySubdivision: '30210', metrics: {
        B01003: { estimate: 20369, moe: 49 }, B19013: { estimate: 93013, moe: 12460 }, B25064: { estimate: 2226, moe: 94 },
      } },
    ],
  });
  assert.equal(result.sourceLines.data.B19013[IDs[0]].startsWith(IDs[0]), true);
  assert.match(result.sourceLines.geographies[IDs[0]], /ACSSF\|NJ\|060\|00\|\|\|\|34\|013\|51000/);
  assert.match(result.sourceLines.definitions.B25064, /Median gross rent.*Renter-occupied housing units paying cash rent/);
});

test('rejects changed pins, headers, identities, definitions, sentinels and undocumented negatives', () => {
  const wrongPin = { ...fixturePins, B01003: { ...fixturePins.B01003, sha256: '0'.repeat(64) } };
  assert.throws(() => extractMunicipalAcsSnapshot(fixtureInput({ pins: wrongPin })), /hash|pin|B01003/i);

  const wrongHeader = { ...tableBuffers, B01003: Buffer.from(`GEO_ID|NAME|B01003_E001|B01003_M001\n${IDs[0]}|x|310178|77`) };
  const pinsFor = (replacements) => Object.fromEntries(Object.entries({ ...buffers, ...replacements }).map(([key, bytes]) => [key, {
    url: fixturePins[key].url, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
  }]));
  assert.throws(() => extractMunicipalAcsSnapshot(fixtureInput({ dataFiles: wrongHeader, pins: pinsFor({ B01003: wrongHeader.B01003 }) })), /header/i);

  const wrongGeo = Buffer.from(geos.replace(geographyLine({ geoId: IDs[0], state: '34', county: '013', countySubdivision: '51000', name: 'Newark city, Essex County, New Jersey' }), geographyLine({ geoId: IDs[0], state: '34', county: '017', countySubdivision: '51000', name: 'Newark city, Essex County, New Jersey' })));
  assert.throws(() => extractMunicipalAcsSnapshot(fixtureInput({ geos: wrongGeo, pins: pinsFor({ geos: wrongGeo }) })), /identity|county|Newark/i);
  const changedShells = Buffer.from(shells.replace('Median gross rent', 'Median contract rent'));
  assert.throws(() => extractMunicipalAcsSnapshot(fixtureInput({ shells: changedShells, pins: pinsFor({ shells: changedShells }) })), /definition|shell|rent/i);

  const duplicateGeo = Buffer.from(`${geos}\n${geos.split('\n')[1]}`);
  assert.throws(() => extractMunicipalAcsSnapshot(fixtureInput({ geos: duplicateGeo, pins: pinsFor({ geos: duplicateGeo }) })), /duplicate|exact|geograph/i);
  const extraColumnGeo = Buffer.from(geos.replace(geographyLine({ geoId: IDs[0], state: '34', county: '013', countySubdivision: '51000', name: 'Newark city, Essex County, New Jersey' }), `${geographyLine({ geoId: IDs[0], state: '34', county: '013', countySubdivision: '51000', name: 'Newark city, Essex County, New Jersey' })}|unexpected`));
  assert.throws(() => extractMunicipalAcsSnapshot(fixtureInput({ geos: extraColumnGeo, pins: pinsFor({ geos: extraColumnGeo }) })), /malformed|column/i);
  const sentinel = Buffer.from(tableBuffers.B19013.toString().replace('|52060|1772', '|-666666666|1772'));
  assert.throws(() => extractMunicipalAcsSnapshot(fixtureInput({ dataFiles: { ...tableBuffers, B19013: sentinel }, pins: pinsFor({ B19013: sentinel }) })), /sentinel|negative|estimate/i);
  const negative = Buffer.from(tableBuffers.B19013.toString().replace('|52060|1772', '|-12|1772'));
  assert.throws(() => extractMunicipalAcsSnapshot(fixtureInput({ dataFiles: { ...tableBuffers, B19013: negative }, pins: pinsFor({ B19013: negative }) })), /negative|estimate/i);
});

test('acquisition failure creates neither snapshot nor manifest files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'municipal-acs-no-write-'));
  const assetPath = join(directory, 'snapshot.json');
  const manifestPath = join(directory, 'manifest.json');
  try {
    await assert.rejects(runMunicipalAcsAcquisition({
      fetchImpl: async () => new Response(JSON.stringify({ error: { code: 500, message: 'test failure' } })),
      assetPath, manifestPath,
    }), /Census|HTTP|error/i);
    assert.deepEqual(await readdir(directory), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
