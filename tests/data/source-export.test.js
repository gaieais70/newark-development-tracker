import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceInventoryCsv } from '../../src/features/sources/export.js';

const inventory = {
  rows: [
    { key: 'permits.json', label: 'Building permits', status: 'loaded', count: 11554, scope: 'Supplied records', publisher: null,
      vintage: null, retrievedOn: null, integrityCapturedOn: '2026-10-06', sha256: 'a'.repeat(64), sourceUrl: null, note: 'Publisher unknown.' },
    { key: 'official', label: 'Official boundaries', status: 'unavailable', count: null, scope: 'Municipal outlines', publisher: 'Census Bureau',
      vintage: '2026-01-01', retrievedOn: '2026-10-06', integrityCapturedOn: null, sha256: 'b'.repeat(64), sourceUrl: 'https://example.com/source', note: 'Offline.' },
  ],
};

test('source inventory CSV preserves status, counts, provenance, and notes', () => {
  const result = createSourceInventoryCsv(inventory, { exportedAt: '2026-10-06T00:00:00.000Z' });
  assert.equal(result.ok, true);
  assert.equal(result.count, 2);
  assert.equal(result.filename, 'newark-source-inventory.csv');
  assert.match(result.body, /key,label,status,count,scope,publisher,vintage,retrieved_on,integrity_captured_on,sha256,source_url,note,exported_at/);
  assert.match(result.body, /permits\.json,Building permits,loaded,11554/);
  assert.match(result.body, /official,Official boundaries,unavailable,/);
  assert.match(result.body, /2026-10-06T00:00:00\.000Z/);
});

test('source inventory CSV rejects missing rows and invalid timestamps', () => {
  assert.equal(createSourceInventoryCsv({}, {}).ok, false);
  assert.equal(createSourceInventoryCsv(inventory, { exportedAt: 'yesterday' }).ok, false);
  assert.equal(createSourceInventoryCsv(inventory, { exportedAt: '2026-02-30T00:00:00.000Z' }).ok, false);
});
