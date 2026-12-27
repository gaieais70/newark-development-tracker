import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePermits, parseCsv } from '../../src/core/data/index.js';
import { createPermitExport } from '../../src/features/permits/export.js';

const normalized = normalizePermits({ type: 'FeatureCollection', features: [
  { type: 'Feature', geometry: { type: 'Point', coordinates: [-74.170000001, 40.730000009] }, properties: { permitno: 'NJ-25-111', permitdate: '2026-01-23', permittype: 'New', address: '12 Broad Street', source_url: 'https://example.org/one', as_of: '2026-01-30' } },
  { type: 'Feature', geometry: { type: 'Point', coordinates: [-74.18, 40.74] }, properties: { permitno: 'NJ-25-111', permitdate: '2026-01-30', permittype: 'New', address: '14 Broad Street', source_url: 'https://example.org/two' } },
  { type: 'Feature', geometry: { type: 'Point', coordinates: [-74.19, 40.75] }, properties: { permitno: 'NJ-26-200', permitdate: '2026-01-30', permittype: 'Demolition', address: '9 Ferry Street' } },
] }).value;
const options = { latestDate: '2026-01-30', exportedAt: '2026-10-01T00:00:00Z' };

test('CSV export uses active inclusive type and date filter and preserves distinct duplicate permits', () => {
  const result = createPermitExport(normalized.records, { type: 'New', from: '2026-01-23', to: '2026-01-30' }, { ...options, format: 'csv' });
  assert.equal(result.ok, true);
  assert.equal(result.count, 2);
  const rows = parseCsv(result.body);
  assert.deepEqual(rows[0], ['id', 'permit_no', 'type', 'date', 'address', 'longitude', 'latitude', 'source_url', 'source_as_of', 'filter_type', 'filter_from', 'filter_to', 'latest_date', 'exported_at', 'provenance_note', 'status', 'certificate_date']);
  assert.deepEqual(rows.slice(1).map((row) => row[0]), ['permit:NJ-25-111:2026-01-23:0', 'permit:NJ-25-111:2026-01-30:1']);
  assert.deepEqual(rows.slice(1).map((row) => row.slice(9, 14)), [
    ['New', '2026-01-23', '2026-01-30', '2026-01-30', '2026-10-01T00:00:00Z'],
    ['New', '2026-01-23', '2026-01-30', '2026-01-30', '2026-10-01T00:00:00Z'],
  ]);
});

test('invalid and inverted filters return no export body', () => {
  const inverted = createPermitExport(normalized.records, { type: 'All', from: '2026-02-01', to: '2026-01-01' }, { ...options, format: 'csv' });
  const invalid = createPermitExport(normalized.records, { type: 'All', from: '2026-02-30', to: null }, { ...options, format: 'geojson' });
  assert.equal(inverted.ok, false);
  assert.equal('body' in inverted, false);
  assert.equal(invalid.ok, false);
  assert.equal('body' in invalid, false);
});

test('valid zero-match CSV has its fixed header and no data rows', () => {
  const result = createPermitExport(normalized.records, { type: 'Addition', from: null, to: null }, { ...options, format: 'csv' });
  assert.equal(result.ok, true);
  assert.equal(result.count, 0);
  assert.equal(parseCsv(result.body).length, 1);
  assert.equal(result.body.endsWith('\r\n'), true);
});

test('CSV RFC 4180 quotes formula-leading text but keeps exact negative longitude numeric', () => {
  const normalizedSpecial = normalizePermits({ type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: { type: 'Point', coordinates: [-74.170000001, 40.73] }, properties: {
      permitno: '=2+2', permitdate: '2026-01-30', permittype: '+cmd', address: '  =SUM(1,1) "quoted"\r\nnext',
    } },
  ] }).value.records;
  const special = normalizedSpecial.map((record) => ({ ...record, address: '  =SUM(1,1) "quoted"\r\nnext' }));
  const result = createPermitExport(special, { type: 'All', from: null, to: null }, { ...options, format: 'csv' });
  const rows = parseCsv(result.body);
  assert.equal(rows.length, 2);
  assert.equal(rows[1][0], 'permit:=2+2:2026-01-30:0');
  assert.equal(rows[1][1], "'=2+2");
  assert.equal(rows[1][2], "'+cmd");
  assert.equal(rows[1][4], "'  =SUM(1,1) \"quoted\"\r\nnext");
  assert.equal(rows[1][5], '-74.170000001');
  assert.ok(result.body.includes('"\'  =SUM(1,1) ""quoted""\r\nnext"'));
});

test('GeoJSON export preserves exact coordinates and filter/source metadata', () => {
  const result = createPermitExport(normalized.records, { type: 'New', from: '2026-01-23', to: '2026-01-23' }, { ...options, format: 'geojson' });
  const geojson = JSON.parse(result.body);
  assert.equal(result.count, 1);
  assert.equal(result.mime, 'application/geo+json;charset=utf-8');
  assert.equal(geojson.type, 'FeatureCollection');
  assert.deepEqual(geojson.features[0].geometry.coordinates, [-74.170000001, 40.730000009]);
  assert.equal(geojson.features[0].id, 'permit:NJ-25-111:2026-01-23:0');
  assert.equal(geojson.features[0].properties.sourceUrl, 'https://example.org/one');
  assert.deepEqual(geojson.properties.filter, { type: 'New', from: '2026-01-23', to: '2026-01-23' });
  assert.equal(geojson.properties.latestDate, '2026-01-30');
  assert.equal(geojson.properties.exportedAt, '2026-10-01T00:00:00Z');
  assert.match(geojson.properties.provenanceNote, /NJ DCA .*unreviewed/i);
});
