import test from 'node:test';
import assert from 'node:assert/strict';
import { rankFeatures } from '../../src/shared/map-selection.js';

const feature = (appId, kind, type = 'Point') => ({ properties: { appId, kind }, geometry: { type } });

test('clicks prefer points, then parcels, then tracts, then incentive zones and outlines', () => {
  const ranked = rankFeatures([
    feature('uez:0', 'uez', 'Polygon'), feature('34013008100', 'oz', 'Polygon'), { properties: { appId: 'tract:34013008100' } },
    feature('pilot:p', 'pilot', 'Polygon'), feature('vacancy:v', 'vacancy', 'Polygon'), feature('project:a', 'project'),
    feature('permit:b', 'permit'), feature('boundary:n', 'boundary', 'Polygon'),
  ]).map((item) => item.properties.appId);
  assert.deepEqual(ranked, ['project:a', 'permit:b', 'pilot:p', 'vacancy:v', 'tract:34013008100', '34013008100', 'uez:0', 'boundary:n']);
  assert.deepEqual(rankFeatures(null), []);
});
