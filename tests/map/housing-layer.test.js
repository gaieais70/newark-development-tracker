import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeHousingSites } from '../../src/features/housing/data.js';
import { mountZones } from '../../src/features/zones/zones.js';
import { mountPermits } from '../../src/features/permits/overlay.js';
import { mountCatalogOverlays } from '../../src/features/projects/overlay.js';
import { installMapSelection } from '../../src/shared/map-selection.js';
import { createMapStub, featureCollection } from './map-stub.js';
import { mountHousingSites } from '../../src/features/housing/map-layer.js';

const snapshot = normalizeHousingSites(JSON.parse(readFileSync(new URL(
  '../../public/data/official/city-housing-tracker-sites.geojson', import.meta.url), 'utf8'))).value;

function initialState(overrides = {}) {
  return {
    visible: { housingSites: false, boundary: true, oz: true, uez: true, pilot: false,
      municipalities: false, permits: true, projects: true, vacancies: true },
    imports: { pilot: [], pilotAgreements: [], municipalities: [], projects: [], vacancies: [] },
    permitFilter: {}, projectStatus: 'all',
    ...overrides,
  };
}

function storeStub(state = initialState()) {
  return { state, actions: [], getState() { return this.state; }, dispatch(action) { this.actions.push(action); } };
}

test('mounts all 1,216 City-linked sites into one hidden source and point layer', () => {
  const map = createMapStub();
  const store = storeStub();
  const layer = mountHousingSites(map, snapshot, store);

  assert.equal(map.getSource('housing-sites-source').data.features.length, 1216);
  assert.equal(map.sources.size, 1);
  assert.equal(map.layers.size, 1);
  assert.equal(map.getLayer('housing-sites-points').source, 'housing-sites-source');
  assert.equal(map.getLayer('housing-sites-points').type, 'circle');
  assert.deepEqual(map.getLayer('housing-sites-points').paint, {
    'circle-radius': 7, 'circle-color': '#db2777', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1,
  });
  assert.equal(map.getLayer('housing-sites-points').layout.visibility, 'none');
  layer.destroy();
});

test('setState toggles the point layer and isolated clicks select canonical appIds', () => {
  const map = createMapStub();
  const store = storeStub();
  const layer = mountHousingSites(map, snapshot, store);

  layer.setState(initialState({ visible: { housingSites: true } }));
  assert.equal(map.getLayer('housing-sites-points').layout.visibility, 'visible');
  map.clickLayer('housing-sites-points', { features: [{ properties: { appId: 'housing-site:17' } }] });
  map.clickLayer('housing-sites-points', { features: [{ properties: { appId: null } }] });
  assert.deepEqual(store.actions, [{ type: 'SELECT', id: 'housing-site:17' }]);
  layer.setState(initialState());
  assert.equal(map.getLayer('housing-sites-points').layout.visibility, 'none');
  layer.destroy();
});

test('central map selection wins the overlap and the layer fallback does not double-select', () => {
  const map = createMapStub();
  const store = storeStub();
  map.queryRenderedFeatures = () => [{ properties: { appId: 'housing-site:17' } }];
  const removeCentral = installMapSelection(map, store, (id) => id === 'housing-site:17');
  const layer = mountHousingSites(map, snapshot, store);

  map.emit('click', { point: { x: 10, y: 10 } });
  map.clickLayer('housing-sites-points', { features: [{ properties: { appId: 'housing-site:17' } }] });
  assert.deepEqual(store.actions, [{ type: 'SELECT', id: 'housing-site:17' }]);
  layer.destroy();
  removeCentral();
});

test('housing points sit above polygons but below existing permit and catalog point overlays', () => {
  const map = createMapStub();
  const store = storeStub();
  const zones = mountZones(map, { boundary: featureCollection('boundary'), oz: featureCollection('oz'), uez: null, pilot: null,
    municipalities: null, pilotAgreements: [] }, store);
  const permits = mountPermits(map, { records: [] }, store);
  const catalog = mountCatalogOverlays(map, store.state.imports, store, () => ({}));
  const housing = mountHousingSites(map, snapshot, store);
  const order = [...map.layers.keys()];

  assert.ok(order.indexOf('zone-oz-fill') < order.indexOf('housing-sites-points'));
  assert.ok(order.indexOf('housing-sites-points') < order.indexOf('permit-circles'));
  assert.ok(order.indexOf('housing-sites-points') < order.indexOf('project-circles'));
  assert.ok(order.indexOf('housing-sites-points') < order.indexOf('vacancy-circles'));
  housing.destroy();
  catalog.destroy();
  permits.destroy();
  zones.destroy();
});

test('empty optional housing data still mounts safely and destroy removes owned layer/source handlers', () => {
  const map = createMapStub();
  const store = storeStub();
  const layer = mountHousingSites(map, { records: [], geojson: { type: 'FeatureCollection', features: [] } }, store);
  assert.equal(map.getSource('housing-sites-source').data.features.length, 0);
  assert.equal(map.getLayer('housing-sites-points').layout.visibility, 'none');
  layer.setState(initialState({ visible: { housingSites: true } }));
  assert.equal(map.getLayer('housing-sites-points').layout.visibility, 'visible');

  layer.destroy();
  map.clickLayer('housing-sites-points', { features: [{ properties: { appId: 'housing-site:17' } }] });
  assert.equal(map.getLayer('housing-sites-points'), undefined);
  assert.equal(map.getSource('housing-sites-source'), undefined);
  assert.deepEqual(store.actions, []);
});
