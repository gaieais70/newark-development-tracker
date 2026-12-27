import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createMapView } from '../../src/features/map/map-view.js';
import { mountZones } from '../../src/features/zones/zones.js';
import { createMapStub, featureCollection, mapLibreStub } from './map-stub.js';

function state(overrides = {}) {
  return {
    renderer: 'map', basemap: 'street', mapPitch3d: false,
    visible: { boundary: true, oz: true, uez: true, pilot: false, municipalities: false,
      permits: true, projects: true, vacancies: true, buildings: true, census: false },
    ...overrides,
  };
}

function storeStub(initial = state()) {
  return { getState: () => initial, dispatch() {} };
}

test('flat map defers building fetch and pitch mode loads visible extrusions at zoom 13+', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>');
  let fetches = 0;
  const view = await createMapView({ container: dom.window.document.querySelector('#map'),
    store: storeStub(), loadBuildings: async () => {
      fetches += 1;
      return { type: 'FeatureCollection', features: [] };
    }, maplibreglImpl: mapLibreStub(map) });
  assert.equal(fetches, 0);
  assert.equal(map.getLayer('building-extrusions'), undefined);
  await view.setState(state({ mapPitch3d: true }));
  assert.equal(fetches, 1);
  assert.equal(map.getLayer('building-extrusions').minzoom, 13);
  assert.equal(map.getLayer('building-extrusions').layout.visibility, 'visible');
  assert.deepEqual(map.transitions.find((entry) => entry.type === 'camera'),
    { type: 'camera', pitch: 55, bearing: -17, duration: 350 });
  await view.setState(state({ mapPitch3d: true, visible: { buildings: false } }));
  assert.equal(map.getLayer('building-extrusions').layout.visibility, 'none');
  await view.setState(state());
  assert.equal(map.transitions.filter((entry) => entry.type === 'camera').at(-1).pitch, 0);
  assert.equal(fetches, 1);
  view.destroy();
  assert.equal(map.removed, true);
});

test('building tile-data failure stays local and keeps the base map alive', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>');
  const container = dom.window.document.querySelector('#map');
  const view = await createMapView({ container, store: storeStub(),
    loadBuildings: async () => { throw new Error('building file unavailable'); }, maplibreglImpl: mapLibreStub(map) });
  await view.setState(state({ mapPitch3d: true }));
  assert.ok(map.getLayer('basemap-street'));
  assert.equal(map.getLayer('building-extrusions'), undefined);
  assert.match(container.textContent, /building/i);
  view.destroy();
});

test('dark fallback is visible locally and map movement dispatches WGS84 bounds', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>');
  const container = dom.window.document.querySelector('#map');
  const actions = [];
  const view = await createMapView({ container, store: { getState: () => state(), dispatch: (action) => actions.push(action) },
    loadBuildings: async () => ({ type: 'FeatureCollection', features: [] }), maplibreglImpl: mapLibreStub(map) });
  await view.setState(state({ basemap: 'dark' }));
  assert.match(container.textContent, /Dark basemap unavailable/);
  assert.equal(map.getLayer('basemap-street').layout.visibility, 'visible');
  map.emit('moveend');
  assert.deepEqual(actions, [{ type: 'SET_VIEW_BOUNDS', bounds: {
    west: -74.25, south: 40.68, east: -74.09, north: 40.78,
  } }]);
  view.destroy();
  map.emit('moveend');
  assert.equal(actions.length, 1);
});

test('fitViewBounds resizes before fitting valid bounds without animation', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>');
  const actions = [];
  const view = await createMapView({ container: dom.window.document.querySelector('#map'),
    store: { getState: () => state(), dispatch: (action) => actions.push(action) },
    loadBuildings: async () => featureCollection('building'), maplibreglImpl: mapLibreStub(map) });

  assert.equal(view.fitViewBounds({ west: -74.2, south: 40.7, east: -74.1, north: 40.8 }), true);
  assert.deepEqual(map.cameraCalls, [
    { type: 'resize' },
    { type: 'fitBounds', bounds: [[-74.2, 40.7], [-74.1, 40.8]], options: { duration: 0, padding: 32 } },
  ]);
  assert.deepEqual(actions, []);
  view.destroy();
});

test('history restoration camera events are tagged so only genuine moveend changes update shared bounds', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>');
  const actions = [];
  const fitEvents = [];
  const resizeEvents = [];
  map.resize = (eventData) => { resizeEvents.push(eventData); map.emit('moveend', eventData); };
  map.fitBounds = (bounds, options, eventData) => {
    fitEvents.push(eventData);
    map.cameraCalls.push({ type: 'fitBounds', bounds, options });
    map.emit('moveend', eventData);
  };
  const view = await createMapView({ container: dom.window.document.querySelector('#map'),
    store: { getState: () => state(), dispatch: (action) => actions.push(action) },
    loadBuildings: async () => featureCollection('building'), maplibreglImpl: mapLibreStub(map) });

  view.fitViewBounds({ west: -74.2, south: 40.7, east: -74.1, north: 40.8 }, { restoreToken: 27 });
  assert.deepEqual(fitEvents, [{ newarkViewRestoreToken: 27 }]);
  assert.deepEqual(resizeEvents, [{ newarkViewRestoreToken: 27 }]);
  assert.deepEqual(actions, [], 'MapLibre resize and fit moveend carrying the restoration token are not user pans');
  map.emit('moveend');
  assert.equal(actions.length, 1, 'ordinary moveend still dispatches a shared camera update');
  assert.equal(actions[0].type, 'SET_VIEW_BOUNDS');
  view.destroy();
  dom.window.close();
});

test('restored map pitch transitions tag their delayed movement events', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>');
  const actions = [];
  const easeEvents = [];
  map.easeTo = (options, eventData) => {
    map.transitions.push({ type: 'camera', ...options });
    easeEvents.push(eventData);
    map.emit('moveend', eventData);
  };
  const view = await createMapView({ container: dom.window.document.querySelector('#map'),
    store: { getState: () => state(), dispatch: (action) => actions.push(action) },
    loadBuildings: async () => featureCollection('building'), maplibreglImpl: mapLibreStub(map) });
  await view.setState(state({ mapPitch3d: true }), { restoreToken: 41 });
  assert.deepEqual(easeEvents, [{ newarkViewRestoreToken: 41 }]);
  assert.deepEqual(actions, [], 'pitch animation moveend remains a restoration event');
  map.emit('moveend');
  assert.equal(actions.length, 1, 'later user movement still updates shared bounds');
  view.destroy();
  dom.window.close();
});

test('fitViewBounds rejects collapsed, nonfinite, and out-of-range bounds', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>');
  const view = await createMapView({ container: dom.window.document.querySelector('#map'), store: storeStub(),
    loadBuildings: async () => featureCollection('building'), maplibreglImpl: mapLibreStub(map) });
  const invalidBounds = [
    { west: -74, south: 40, east: -74, north: 41 },
    { west: -74, south: 41, east: -73, north: 40 },
    { west: Number.NaN, south: 40, east: -73, north: 41 },
    { west: -74, south: Number.POSITIVE_INFINITY, east: -73, north: 41 },
    { west: -181, south: 40, east: -73, north: 41 },
    { west: -74, south: -85.05113, east: -73, north: 41 },
    { west: -74, south: 40, east: 181, north: 41 },
    { west: -74, south: 40, east: -73, north: 85.05113 },
  ];

  for (const bounds of invalidBounds) assert.equal(view.fitViewBounds(bounds), false);
  assert.deepEqual(map.cameraCalls, []);
  view.destroy();
});

test('fitViewBounds refuses unavailable or destroyed maps without camera calls', async () => {
  const unavailableMap = createMapStub();
  const dom = new JSDOM('<div id="map"></div>');
  const unavailableView = await createMapView({ container: dom.window.document.querySelector('#map'), store: storeStub(),
    loadBuildings: async () => featureCollection('building'), maplibreglImpl: mapLibreStub(unavailableMap) });
  unavailableMap.fitBounds = undefined;
  assert.equal(unavailableView.fitViewBounds({ west: -74.2, south: 40.7, east: -74.1, north: 40.8 }), false);
  assert.deepEqual(unavailableMap.cameraCalls, []);
  unavailableView.destroy();

  const destroyedMap = createMapStub();
  const destroyedDom = new JSDOM('<div id="map"></div>');
  const destroyedView = await createMapView({ container: destroyedDom.window.document.querySelector('#map'), store: storeStub(),
    loadBuildings: async () => featureCollection('building'), maplibreglImpl: mapLibreStub(destroyedMap) });
  destroyedView.destroy();
  assert.equal(destroyedView.fitViewBounds({ west: -74.2, south: 40.7, east: -74.1, north: 40.8 }), false);
  assert.deepEqual(destroyedMap.cameraCalls, []);
});

test('building extrusion clicks select appId records and teardown removes the handler', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>');
  const actions = [];
  const view = await createMapView({ container: dom.window.document.querySelector('#map'),
    store: { getState: () => state(), dispatch: (action) => actions.push(action) },
    loadBuildings: async () => ({ type: 'FeatureCollection', features: [{
      type: 'Feature', id: 'building-1',
      properties: { appId: 'building-1', kind: 'building', height: 24, hasHeight: true },
      geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
    }] }), maplibreglImpl: mapLibreStub(map) });
  await view.setState(state({ mapPitch3d: true }));
  map.clickLayer('building-extrusions', { features: [{ properties: { appId: 'building-1' } }] });
  assert.deepEqual(actions, [{ type: 'SELECT', id: 'building-1' }]);
  view.destroy();
  map.clickLayer('building-extrusions', { features: [{ properties: { appId: 'building-2' } }] });
  assert.equal(actions.length, 1);
});

test('the MapLibre attribution control remains expanded and visible', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>');
  const view = await createMapView({ container: dom.window.document.querySelector('#map'), store: storeStub(),
    loadBuildings: async () => featureCollection('building'), maplibreglImpl: mapLibreStub(map) });
  assert.equal(map.options.attributionControl.compact, false);
  view.destroy();
});

test('raster tile errors report locally while zones and map interactions remain active', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>');
  const container = dom.window.document.querySelector('#map');
  const actions = [];
  const store = { getState: () => state(), dispatch: (action) => actions.push(action) };
  const view = await createMapView({ container, store, loadBuildings: async () => featureCollection('building'),
    maplibreglImpl: mapLibreStub(map) });
  const zones = mountZones(map, { boundary: featureCollection('boundary'), oz: featureCollection('oz'),
    uez: featureCollection('uez'), pilot: null, municipalities: null, pilotAgreements: [] }, store);

  map.emit('error', { sourceId: 'basemap-street', tile: { tileID: { key: '12/1202/1539' } },
    error: new Error('tile 12/1202/1539 failed') });
  map.emit('error', { sourceId: 'basemap-street', tile: { tileID: { key: '12/1202/1540' } },
    error: new Error('tile 12/1202/1540 failed') });
  assert.match(container.textContent, /street basemap:.*tiles? failed/i);
  assert.match(container.textContent, /2 tiles failed/i);
  assert.ok(map.getLayer('zone-boundary'));
  map.clickLayer('zone-oz-fill', { features: [{ properties: { appId: 'oz-1' } }] });
  map.emit('moveend');
  assert.deepEqual(actions, [
    { type: 'SELECT', id: 'oz-1' },
    { type: 'SET_VIEW_BOUNDS', bounds: { west: -74.25, south: 40.68, east: -74.09, north: 40.78 } },
  ]);
  map.emit('sourcedata', { sourceId: 'basemap-street', dataType: 'source', isSourceLoaded: true });
  assert.match(container.textContent, /2 tiles failed/i);
  map.emit('sourcedata', { sourceId: 'basemap-street', dataType: 'source',
    tile: { tileID: { key: '12/1202/1539' } }, coord: { key: '12/1202/1539' } });
  assert.match(container.textContent, /1 tile failed/i);
  await view.setState(state({ basemap: 'satellite' }));
  assert.doesNotMatch(container.textContent, /street basemap:.*tiles? failed/i);
  assert.ok(map.getLayer('zone-oz-fill'));
  await view.setState(state({ basemap: 'street' }));
  assert.match(container.textContent, /1 tile failed/i);
  map.emit('sourcedata', { sourceId: 'basemap-street', dataType: 'source',
    tile: { tileID: { key: '12/1202/1540' } }, coord: { key: '12/1202/1540' } });
  assert.doesNotMatch(container.textContent, /street basemap:.*tiles? failed/i);
  const textBeforeDestroy = container.textContent;
  zones.destroy();
  view.destroy();
  map.emit('error', { sourceId: 'basemap-street', error: new Error('late tile error') });
  assert.equal(container.textContent, textBeforeDestroy);
});

test('pitch or building visibility turned off while buildings load stays off after resolution', async () => {
  for (const disabledState of [
    state({ mapPitch3d: false }),
    state({ mapPitch3d: true, visible: { buildings: false } }),
  ]) {
    const map = createMapStub();
    const dom = new JSDOM('<div id="map"></div>');
    let resolveBuildings;
    const pending = new Promise((resolve) => { resolveBuildings = resolve; });
    const view = await createMapView({ container: dom.window.document.querySelector('#map'), store: storeStub(),
      loadBuildings: () => pending, maplibreglImpl: mapLibreStub(map) });

    const enabling = view.setState(state({ mapPitch3d: true }));
    await Promise.resolve();
    await view.setState(disabledState);
    resolveBuildings(featureCollection('building'));
    await enabling;
    assert.equal(map.getLayer('building-extrusions'), undefined);
    if (!disabledState.mapPitch3d) {
      assert.equal(map.transitions.filter((entry) => entry.type === 'camera').at(-1).pitch, 0);
    }
    view.destroy();
  }
});

test('building resolution and late state updates do not touch a destroyed map', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>');
  let resolveBuildings;
  const pending = new Promise((resolve) => { resolveBuildings = resolve; });
  const view = await createMapView({ container: dom.window.document.querySelector('#map'), store: storeStub(),
    loadBuildings: () => pending, maplibreglImpl: mapLibreStub(map) });
  const enabling = view.setState(state({ mapPitch3d: true }));
  await Promise.resolve();
  view.destroy();
  resolveBuildings(featureCollection('building'));
  await enabling;
  await view.setState(state({ basemap: 'satellite', mapPitch3d: true }));
  assert.equal(map.getLayer('building-extrusions'), undefined);
  assert.equal(map.mutationsAfterRemove, 0);
});

test('building errors persist through unrelated updates and retry on explicit re-enable', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>');
  const container = dom.window.document.querySelector('#map');
  let attempts = 0;
  const view = await createMapView({ container, store: storeStub(), loadBuildings: async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('temporary network failure');
    return featureCollection('building');
  }, maplibreglImpl: mapLibreStub(map) });

  await view.setState(state({ mapPitch3d: true }));
  assert.match(container.textContent, /temporary network failure/);
  await view.setState(state({ mapPitch3d: true, basemap: 'satellite' }));
  assert.equal(attempts, 1);
  assert.match(container.textContent, /temporary network failure/);
  await view.setState(state({ mapPitch3d: false }));
  await view.setState(state({ mapPitch3d: true }));
  assert.equal(attempts, 2);
  assert.ok(map.getLayer('building-extrusions'));
  assert.doesNotMatch(container.textContent, /temporary network failure/);
  view.destroy();
});

const empty = { type: 'FeatureCollection', features: [] };

function stalledMapLibre(map) {
  return { Map: class {
    constructor(options) {
      map.options = options;
      for (const [id, source] of Object.entries(options.style.sources)) map.addSource(id, source);
      for (const layer of options.style.layers) map.addLayer(layer);
      return map;
    }
  } };
}

test('a map style that never loads rejects and removes the map instead of hanging', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>', { pretendToBeVisual: true });
  await assert.rejects(createMapView({ container: dom.window.document.querySelector('#map'), store: storeStub(),
    loadBuildings: async () => empty, maplibreglImpl: stalledMapLibre(map), loadTimeoutMs: 2 }), /did not load within 2 ms/);
  assert.equal(map.removed, true);
  dom.window.close();
});

test('stalled basemap tiles do not block startup once the style is ready, and the notice clears on load', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>', { pretendToBeVisual: true });
  const container = dom.window.document.querySelector('#map');
  const pending = createMapView({ container, store: storeStub(), loadBuildings: async () => empty,
    maplibreglImpl: stalledMapLibre(map), loadTimeoutMs: 1000, tileNoticeMs: 5 });
  map.emit('style.load');
  const view = await pending;
  assert.equal(container.querySelector('[data-map-status]'), null, 'a short wait shows no notice');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(map.removed, false);
  assert.match(container.querySelector('[data-map-status]').textContent, /tiles are still loading/i);
  map.emit('load');
  assert.equal(container.querySelector('[data-map-status]'), null);
  view.destroy();
  dom.window.close();
});

test('a hidden tab keeps waiting for the map because browsers pause its startup frames', async () => {
  const map = createMapStub();
  const dom = new JSDOM('<div id="map"></div>');
  assert.equal(dom.window.document.hidden, true);
  let settled = false;
  const pending = createMapView({ container: dom.window.document.querySelector('#map'), store: storeStub(),
    loadBuildings: async () => empty, maplibreglImpl: stalledMapLibre(map), loadTimeoutMs: 1 });
  pending.then(() => { settled = true; }, () => { settled = true; });
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(settled, false);
  assert.equal(map.removed, false);
  map.emit('load');
  const view = await pending;
  assert.equal(map.removed, false);
  view.destroy();
  dom.window.close();
});
