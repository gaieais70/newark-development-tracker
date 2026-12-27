import test from 'node:test';
import assert from 'node:assert/strict';
import { getAnnualRentChange } from '../../src/features/analytics/rent.js';

test('annual rent change pairs leap day with the prior February by year-month', () => {
  const rent = [
    { month: '2023-02', date: '2023-02-28', value: 1000 },
    { month: '2024-02', date: '2024-02-29', value: 1100 },
  ];
  assert.deepEqual(getAnnualRentChange(rent, '2024-02'), { current: 1100, prior: 1000, change: 0.1 });
});

test('annual rent change suppresses a delta when the prior month is missing or zero', () => {
  assert.deepEqual(getAnnualRentChange([{ month: '2024-02', value: 1100 }], '2024-02'), {
    current: 1100, prior: null, change: null,
  });
  assert.deepEqual(getAnnualRentChange([
    { month: '2023-02', value: 0 }, { month: '2024-02', value: 1100 },
  ], '2024-02'), { current: 1100, prior: 0, change: null });
});

test('annual rent change ignores malformed numeric observations', () => {
  assert.deepEqual(getAnnualRentChange([
    { month: '2023-02', value: '1000' }, { month: '2024-02', value: 1100 },
  ], '2024-02'), { current: 1100, prior: null, change: null });
  assert.deepEqual(getAnnualRentChange([
    { month: '2023-02', value: 1200 }, { month: '2024-02', value: -10 },
  ], '2024-02'), { current: null, prior: 1200, change: null });
});
