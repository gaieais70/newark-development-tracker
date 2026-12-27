import test from 'node:test';
import assert from 'node:assert/strict';
import { compactGeoJson } from '../../vite.config.js';

test('the build shortens outline coordinates and leaves points, properties, and other JSON as they are', () => {
  const source = { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { rate: 0.123456789 }, geometry: { type: 'Polygon', coordinates: [[[-74.123456789, 40.7], [-74.1, 40.8], [-74.123456789, 40.7]]] } },
    { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [-74.123456789, 40.7] } },
    { type: 'Feature', properties: {}, geometry: null },
  ] };
  const result = JSON.parse(compactGeoJson(JSON.stringify(source, null, 2)));
  assert.deepEqual(result.features[0].geometry.coordinates[0], [[-74.123457, 40.7], [-74.1, 40.8], [-74.123457, 40.7]]);
  assert.equal(result.features[0].properties.rate, 0.123456789);
  assert.deepEqual(result.features[1], source.features[1]);
  assert.equal(compactGeoJson('[ 1.23456789 ]'), '[1.23456789]');
});
