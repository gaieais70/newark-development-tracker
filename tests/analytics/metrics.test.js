import test from 'node:test';
import assert from 'node:assert/strict';
import { renterShare } from '../../src/features/analytics/metrics.js';

test('renter share is bounded by occupied household counts', () => {
  assert.equal(renterShare({ total_occupied: 400, renter_occupied: 200 }), 0.5);
  assert.equal(renterShare({ total_occupied: 0, renter_occupied: 0 }), null);
  assert.equal(renterShare({ total_occupied: 400, renter_occupied: 500 }), null);
  assert.equal(renterShare({ total_occupied: 400, renter_occupied: -1 }), null);
});

test('renter share treats malformed rows as unavailable', () => {
  assert.equal(renterShare(null), null);
  assert.equal(renterShare({ total_occupied: '400', renter_occupied: 200 }), null);
});
