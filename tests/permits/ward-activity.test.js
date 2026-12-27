import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizePermitWards } from '../../src/features/permits/ward-activity.js';

const records = [
  { id: '1', type: 'New', date: '2026-01-02', ward: 'CW' },
  { id: '2', type: 'Alteration', date: '2026-01-03', ward: 'CW' },
  { id: '3', type: 'New', date: '2026-01-03', ward: 'NW' },
  { id: '4', type: 'New', date: '2026-01-04', ward: null },
];

test('summarizePermitWards counts filtered supplied records and keeps unknown wards explicit', () => {
  const result = summarizePermitWards(records, { type: 'New', from: '2026-01-02', to: '2026-01-03' });
  assert.equal(result.ok, true);
  assert.equal(result.total, 2);
  assert.deepEqual(result.rows, [
    { ward: 'CW', count: 1 },
    { ward: 'NW', count: 1 },
  ]);
  assert.deepEqual(summarizePermitWards(records).rows.at(-1), { ward: 'Unknown', count: 1 });
});

test('summarizePermitWards reports invalid filters without inventing rows', () => {
  const result = summarizePermitWards(records, { from: '2026-02-30' });
  assert.equal(result.ok, false);
  assert.deepEqual(result.rows, []);
  assert.equal(summarizePermitWards([{ ...records[0], type: 'Unknown' }]).ok, false);
  assert.equal(summarizePermitWards([{ ...records[0], date: '2026-02-30' }]).ok, false);
  assert.equal(summarizePermitWards(records, null).error, 'Permit filter is invalid.');
});
