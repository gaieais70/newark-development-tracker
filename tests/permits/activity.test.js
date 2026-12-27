import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizePermitActivity } from '../../src/features/permits/activity.js';

const permits = [
  { id: 'permit:a', permitNo: 'NJ-25-111', type: 'New', date: '2025-01-31' },
  { id: 'permit:b', permitNo: 'NJ-25-111', type: 'Alteration', date: '2025-02-01' },
  { id: 'permit:c', permitNo: 'NJ-25-112', type: 'New', date: '2025-02-28' },
  { id: 'permit:d', permitNo: 'NJ-25-113', type: 'Demolition', date: '2025-04-15' },
  { id: 'permit:e', permitNo: 'NJ-25-114', type: 'Addition', date: '2025-04-30' },
];

test('activity counts inclusive month-end rows and retains duplicate permit numbers as records', () => {
  const summary = summarizePermitActivity(permits, { type: 'All', from: '2025-01-31', to: '2025-02-01' });
  assert.equal(summary.ok, true);
  assert.equal(summary.total, 2);
  assert.equal(summary.dateMin, '2025-01-31');
  assert.equal(summary.dateMax, '2025-02-01');
  assert.deepEqual(summary.months.map(({ month, total }) => [month, total]), [['2025-01', 1], ['2025-02', 1]]);
  assert.deepEqual(summary.months.map(({ New, Alteration }) => [New, Alteration]), [[1, 0], [0, 1]]);
  assert.equal(summary.total, summary.months.reduce((sum, row) => sum + row.New + row.Alteration + row.Demolition + row.Addition, 0));
});

test('partial-month filters and a single type keep the inclusive interval and zero-fill its months', () => {
  const summary = summarizePermitActivity(permits, { type: 'New', from: '2025-02-01', to: '2025-03-15' });
  assert.equal(summary.ok, true);
  assert.equal(summary.total, 1);
  assert.equal(summary.dateMin, '2025-02-01');
  assert.equal(summary.dateMax, '2025-03-15');
  assert.deepEqual(summary.months.map(({ month, total, New, Alteration }) => [month, total, New, Alteration]), [
    ['2025-02', 1, 1, 0], ['2025-03', 0, 0, 0],
  ]);
});

test('valid zero-match ranges and ranges outside source dates are zero, not errors', () => {
  const withinSource = summarizePermitActivity(permits, { type: 'Demolition', from: '2025-02-01', to: '2025-03-20' });
  assert.deepEqual({ ok: withinSource.ok, total: withinSource.total, dateMin: withinSource.dateMin, dateMax: withinSource.dateMax }, {
    ok: true, total: 0, dateMin: '2025-02-01', dateMax: '2025-03-20',
  });
  assert.deepEqual(withinSource.months.map(({ month, total }) => [month, total]), [['2025-02', 0], ['2025-03', 0]]);

  const outsideSource = summarizePermitActivity(permits, { type: 'All', from: '2031-01-01', to: '2031-02-28' });
  assert.deepEqual(outsideSource, { ok: true, total: 0, dateMin: null, dateMax: null, months: [] });
});

test('invalid date filters and unknown record types return structured errors without throwing', () => {
  assert.deepEqual(summarizePermitActivity(permits, { type: 'All', from: '2025-02-30', to: null }), {
    ok: false, error: 'Use valid YYYY-MM-DD dates.', months: [],
  });
  assert.deepEqual(summarizePermitActivity(permits, { type: 'All', from: '2025-03-01', to: '2025-02-01' }), {
    ok: false, error: 'From date must be on or before To date.', months: [],
  });
  assert.deepEqual(summarizePermitActivity([{ ...permits[0], type: 'Unknown' }], { type: 'All', from: null, to: null }), {
    ok: false, error: 'Unknown permit type in supplied records: Unknown.', months: [],
  });
});

test('malformed permit collection entries return a structured error without throwing', () => {
  for (const malformed of [null, undefined, false, 'permit']) {
    assert.deepEqual(summarizePermitActivity([malformed], { type: 'All', from: null, to: null }), {
      ok: false, error: 'A supplied permit record is invalid.', months: [],
    });
  }
});

test('empty valid source produces a truthful empty summary', () => {
  assert.deepEqual(summarizePermitActivity([], { type: 'All', from: null, to: null }), {
    ok: true, total: 0, dateMin: null, dateMax: null, months: [],
  });
});
