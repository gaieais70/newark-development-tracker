import test from 'node:test';
import assert from 'node:assert/strict';
import { filterPermits, recentPreset } from '../../src/features/permits/filter.js';

const rows = [
  { id: 'permit:1', permitNo: 'NJ-25-111', type: 'New', date: '2026-01-23' },
  { id: 'permit:2', permitNo: 'NJ-25-111', type: 'New', date: '2026-01-30' },
  { id: 'permit:3', permitNo: 'x', type: 'Demolition', date: '2026-01-30' },
];

test('permit type and inclusive date limits intersect while duplicate numbers stay distinct', () => {
  const result = filterPermits(rows, { type: 'New', from: '2026-01-23', to: '2026-01-30' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.records.map(({ id }) => id), ['permit:1', 'permit:2']);
});

test('permit filter rejects inverted and invalid calendar dates', () => {
  assert.deepEqual(filterPermits(rows, { from: '2026-02-01', to: '2026-01-30' }), {
    ok: false, error: 'From date must be on or before To date.',
  });
  assert.deepEqual(filterPermits(rows, { from: '2026-13-01' }), {
    ok: false, error: 'Use valid YYYY-MM-DD dates.',
  });
  assert.deepEqual(filterPermits(rows, { from: '2026-02-30' }), {
    ok: false, error: 'Use valid YYYY-MM-DD dates.',
  });
});

test('permit filter rejects unknown types instead of returning a misleading zero match', () => {
  assert.deepEqual(filterPermits(rows, { type: 'FutureType' }), {
    ok: false, error: 'Unknown permit filter type: FutureType.',
  });
});

test('permit filter reports malformed inputs without throwing', () => {
  assert.deepEqual(filterPermits(null, {}), {
    ok: false, error: 'Permit records must be an array.',
  });
  assert.deepEqual(filterPermits(rows, null), {
    ok: false, error: 'Permit filter options must be an object.',
  });
  assert.deepEqual(filterPermits([null], {}), {
    ok: false, error: 'Permit records contain an invalid entry.',
  });
});

test('recent preset ends on latest dataset date and includes seven calendar days', () => {
  assert.deepEqual(recentPreset('2026-01-30', 7), { from: '2026-01-24', to: '2026-01-30' });
});

test('recent preset crosses leap day using UTC calendar dates', () => {
  assert.deepEqual(recentPreset('2024-03-01', 7), { from: '2024-02-24', to: '2024-03-01' });
});
