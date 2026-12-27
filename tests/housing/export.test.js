import test from 'node:test';
import assert from 'node:assert/strict';
import sourceManifest from '../../data/manifests/city-housing-sites-source.json' with { type: 'json' };

let housingExport;
try { housingExport = await import('../../src/features/housing/export.js'); }
catch { housingExport = {}; }

const HEADER = 'id,source_object_id,display_name,address,ward,project_reference,parcel_reference,longitude,latitude,source_url,source_retrieved_at,source_sha256,exported_at,grain_note';
const fixture = (sourceObjectId, changes = {}) => ({
  id: `housing-site:${sourceObjectId}`,
  kind: 'housing_site',
  sourceObjectId: String(sourceObjectId),
  title: `Site ${sourceObjectId}`,
  coordinates: [-74.17, 40.74],
  address: null,
  ward: null,
  projectId: 'P-1',
  parcelId: null,
  sourceUrl: 'ignored record URL',
  raw: { OWNER_NAME: 'must never export' },
  ...changes,
});

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\r' && text[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += char;
  }
  if (quoted) throw new Error('unterminated CSV test field');
  row.push(cell);
  rows.push(row);
  return rows;
}

function failureWithoutBody(result) {
  assert.equal(result.ok, false);
  assert.equal(typeof result.error, 'string');
  assert.equal(Object.hasOwn(result, 'body'), false);
}

test('exports a complete sorted source-point CSV with only the approved columns', (t) => {
  if (typeof housingExport.createHousingSitesCsv !== 'function') {
    assert.equal(typeof housingExport.createHousingSitesCsv, 'function', 'housing CSV exporter should be exported');
    return;
  }
  const title = ' =SUM(1,1)\r\n"quoted"';
  const records = [
    fixture('10', { title: 'Second row', coordinates: [-74.25, 40.68], projectId: 'P-shared', address: '10 Broad St', ward: '3', parcelId: '003' }),
    fixture('2', { title, coordinates: [-74.2, 40.7], projectId: 'P-shared', address: '+SUM(1,1)', ward: null, parcelId: null }),
  ];
  const exportedAt = '2026-10-05T02:03:04.000Z';
  const result = housingExport.createHousingSitesCsv(records, { available: true, exportedAt });
  assert.equal(result.ok, true);
  assert.equal(result.mime, 'text/csv;charset=utf-8');
  assert.equal(result.filename, 'city-linked-housing-tracker-sites.csv');
  assert.equal(result.count, 2);
  assert.equal(result.body.includes('OWNER_NAME'), false);
  assert.equal(result.body.includes('must never export'), false);
  assert.equal(HEADER.toLowerCase().includes('status'), false);
  assert.equal(result.body.includes('total_unit'), false);
  assert.equal(result.body.split('\r\n').length, 4, 'quoted CRLF remains within one CSV record');
  const rows = parseCsv(result.body);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((row) => row.length === 14));
  assert.deepEqual(rows[0], HEADER.split(','));
  assert.deepEqual(rows.map((row) => row[1]), ['source_object_id', '2', '10']);
  assert.equal(rows[1][0], 'housing-site:2');
  assert.equal(rows[1][2], "' =SUM(1,1)\r\n\"quoted\"");
  assert.equal(rows[1][3], "'+SUM(1,1)");
  assert.equal(rows[1][4], '');
  assert.equal(rows[1][5], 'P-shared');
  assert.equal(rows[2][5], 'P-shared', 'duplicate project references remain separate point rows');
  assert.equal(rows[1][6], '');
  assert.equal(rows[1][7], '-74.2', 'negative longitude stays an exact numeric CSV cell');
  assert.equal(rows[1][8], '40.7');
  assert.equal(rows[1][9], sourceManifest.layer_url);
  assert.equal(rows[1][10], sourceManifest.retrieved_at);
  assert.equal(rows[1][11], sourceManifest.sha256);
  assert.equal(rows[1][12], exportedAt);
  assert.match(rows[1][13], /source point/i);
  assert.match(rows[1][13], /status.*vintage.*unverified/i);
});

test('rejects unavailable and empty loaded housing source without partial body', (t) => {
  const create = housingExport.createHousingSitesCsv;
  if (typeof create !== 'function') return t.skip('housing CSV exporter is not implemented yet');
  failureWithoutBody(create([fixture(1)], { available: false }));
  failureWithoutBody(create([], { available: true }));
});

test('rejects malformed records, duplicate point IDs, invalid coordinates and export metadata', (t) => {
  const create = housingExport.createHousingSitesCsv;
  if (typeof create !== 'function') return t.skip('housing CSV exporter is not implemented yet');
  const malformed = [
    fixture(1, { id: 'housing-site:2' }),
    fixture(1, { kind: 'project' }),
    fixture(1, { sourceObjectId: '01' }),
    fixture(1, { id: 'housing-site:1', sourceObjectId: '1.0' }),
    fixture(1, { coordinates: [-74, Number.NaN] }),
    fixture(1, { coordinates: ['-74', 40.7] }),
    fixture(1, { coordinates: [-181, 40.7] }),
    fixture(1, { title: ' ' }),
    fixture(1, { address: { value: 'not text' } }),
  ];
  for (const record of malformed) failureWithoutBody(create([record], { available: true }));
  failureWithoutBody(create([fixture(1), fixture(1)], { available: true }));
  failureWithoutBody(create([fixture(1)], { available: true, exportedAt: 'not a date' }));
  const validDigest = sourceManifest.sha256;
  try {
    sourceManifest.sha256 = 'not-a-sha256';
    failureWithoutBody(create([fixture(1)], { available: true }));
  } finally {
    sourceManifest.sha256 = validDigest;
  }
});
