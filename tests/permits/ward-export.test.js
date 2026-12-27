import test from 'node:test';
import assert from 'node:assert/strict';
import { createPermitWardCsv } from '../../src/features/permits/ward-export.js';

const records = [
  { type: 'New', date: '2026-01-02', ward: 'CW' },
  { type: 'Alteration', date: '2026-01-03', ward: 'NW' },
  { type: 'New', date: '2026-01-03', ward: null },
];

test('ward CSV preserves the active filter and explicit source-record caveat', () => {
  const result = createPermitWardCsv(records, { type: 'New', from: '2026-01-02', to: '2026-01-03' }, {
    available: true, exportedAt: '2026-10-06T00:00:00.000Z',
  });
  assert.equal(result.ok, true);
  assert.equal(result.count, 2);
  assert.equal(result.filename, 'newark-permit-wards-new-2026-01-02-2026-01-03.csv');
  assert.match(result.body, /^ward,count,filter_type,filter_from,filter_to,exported_at,provenance_note/);
  assert.match(result.body, /CW,1,New,2026-01-02,2026-01-03/);
  assert.match(result.body, /Unknown,1,New,2026-01-02,2026-01-03/);
  assert.match(result.body, /not project, unit, construction-start, or investment totals/);
});

test('ward CSV rejects unavailable, invalid filters, and invalid export times', () => {
  assert.equal(createPermitWardCsv(records, {}, { available: false }).ok, false);
  assert.equal(createPermitWardCsv(records, { type: 'FutureType' }, { available: true }).ok, false);
  assert.equal(createPermitWardCsv(records, {}, { available: true, exportedAt: '2026-02-30T00:00:00.000Z' }).ok, false);
  assert.equal(createPermitWardCsv(records, null, { available: true }).ok, false);
});
