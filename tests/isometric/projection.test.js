import test from 'node:test';
import assert from 'node:assert/strict';
import { projectLocalMeters } from '../../src/features/isometric/projection.js';

test('local projection measures a small eastward step in meters at Newark latitude', () => {
  const [east, north] = projectLocalMeters([-74.1714, 40.7357], [-74.1724, 40.7357]);
  assert.ok(east > 80 && east < 90);
  assert.ok(Math.abs(north) < 1);
});
