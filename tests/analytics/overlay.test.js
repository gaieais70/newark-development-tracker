import test from 'node:test';
import assert from 'node:assert/strict';
import { getCensusMetricDomain } from '../../src/features/analytics/overlay.js';

test('census metric domains treat malformed row collections as unavailable', () => {
  assert.equal(getCensusMetricDomain(null, 'total_pop'), null);
  assert.equal(getCensusMetricDomain({}, 'total_pop'), null);
});

test('census metric domains preserve numeric range and single-value padding', () => {
  assert.deepEqual(getCensusMetricDomain([
    { total_pop: 100 }, { total_pop: 200 }, { total_pop: null },
  ], 'total_pop'), [100, 150, 200]);
  assert.deepEqual(getCensusMetricDomain([{ total_pop: 0 }], 'total_pop'), [-0.5, 0, 0.5]);
});
