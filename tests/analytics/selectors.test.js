import test from 'node:test';
import assert from 'node:assert/strict';
import { getTractSeries } from '../../src/features/analytics/selectors.js';

test('tract series includes only the requested six-digit tract in year order', () => {
  const rows = [
    { tract: '000200', year: 2023, median_hh_income: 88000 },
    { tract: '000100', year: 2023, median_hh_income: 54000 },
    { tract: '000100', year: 2019, median_hh_income: null, median_gross_rent: 980 },
  ];
  const series = getTractSeries(rows, '000100');
  assert.deepEqual(series.map((row) => row.year), [2019, 2023]);
  assert.equal(series[0].median_hh_income, null);
  assert.equal(series[0].median_gross_rent, 980);
});
