import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRasterStyle, setBasemapVisibility } from '../../src/features/map/basemaps.js';
import { createMapStub } from './map-stub.js';

test('street is the default visible raster and satellite can replace it', () => {
  const style = makeRasterStyle();
  const satelliteLayer = style.layers.find((layer) => layer.id === 'basemap-satellite');
  assert.equal(style.layers.find((layer) => layer.id === 'basemap-street').layout?.visibility ?? 'visible', 'visible');
  assert.equal(satelliteLayer.layout.visibility, 'none');
  assert.equal(style.sources['basemap-street'].tiles[0], 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
  assert.match(style.sources['basemap-street'].attribution, /OpenStreetMap contributors/);
  assert.match(style.sources['basemap-satellite'].attribution, /Esri/);
  assert.match(style.sources['basemap-satellite'].attribution, /href="https:\/\/www\.esri\.com/);

  const map = createMapStub();
  for (const layer of style.layers) map.addLayer(layer);
  setBasemapVisibility(map, 'satellite');
  assert.equal(map.getLayer('basemap-street').layout.visibility, 'none');
  assert.equal(map.getLayer('basemap-satellite').layout.visibility, 'visible');
});

test('an unavailable dark basemap falls back to street', () => {
  const map = createMapStub();
  map.addLayer({ id: 'basemap-street', layout: { visibility: 'none' } });
  map.addLayer({ id: 'basemap-satellite', layout: { visibility: 'visible' } });
  const result = setBasemapVisibility(map, 'dark');
  assert.equal(result, 'street');
  assert.equal(map.getLayer('basemap-street').layout.visibility, 'visible');
  assert.equal(map.getLayer('basemap-satellite').layout.visibility, 'none');
});
