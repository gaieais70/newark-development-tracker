import test from 'node:test';
import assert from 'node:assert/strict';
import { createAnalyticsCsv } from '../../src/features/analytics/export.js';

const data = {
  selectedTract: { tract: '000100', series: [
    { tract: '000100', year: 2022, median_hh_income: 50000, median_gross_rent: 1200, total_pop: 1000, total_occupied: 400, renter_occupied: 200 },
  ] },
  rent: [
    { month: '2023-01', date: '2023-01-31', value: 1010 },
    { month: '2024-01', date: '2024-01-31', value: 1111 },
  ],
};

test('analytics CSV preserves tract and rent row grains with provenance', () => {
  const result = createAnalyticsCsv(data, { exportedAt: '2026-10-06T00:00:00.000Z' });
  assert.equal(result.ok, true);
  assert.equal(result.count, 3);
  assert.equal(result.filename, 'newark-analytics.csv');
  assert.match(result.body, /^row_kind,tract,year,median_hh_income,median_gross_rent,total_pop,renter_share,date,rent_index,rent_yoy_change,exported_at,provenance_note/);
  assert.match(result.body, /tract,000100,2022,50000,1200,1000,0\.5/);
  assert.match(result.body, /rent,,,.*2024-01-31,1111,0\.1/);
  assert.match(result.body, /rent geography and units are unverified/);
});

test('analytics CSV rejects empty data and invalid export time', () => {
  assert.equal(createAnalyticsCsv({ selectedTract: null, rent: [] }).ok, false);
  assert.equal(createAnalyticsCsv(data, { exportedAt: '2026-02-30T00:00:00.000Z' }).ok, false);
  assert.equal(createAnalyticsCsv({ ...data, rent: [{ month: '2024-01', date: '2024-02-01', value: 1 }] }).ok, false);
});

test('analytics CSV leaves impossible renter shares unavailable while retaining counts', () => {
  const result = createAnalyticsCsv({
    selectedTract: { tract: '000100', series: [{ ...data.selectedTract.series[0], renter_occupied: 500 }] },
    rent: [],
  }, { exportedAt: '2026-10-06T00:00:00.000Z' });
  assert.equal(result.ok, true);
  assert.match(result.body, /tract,000100,2022,50000,1200,1000,,/);
});
