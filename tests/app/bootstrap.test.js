import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { startApp } from '../../src/app/main.js';
import { mountHousingSites } from '../../src/features/housing/map-layer.js';
import { initialState } from '../../src/app/store.js';
import { normalizeBoundary, normalizeCensus as normalizeCensusData, normalizePermits as normalizePermitsData,
  normalizeRent, normalizeZone, normalizeMunicipalAcs } from '../../src/core/data/index.js';

const empty = { type: 'FeatureCollection', features: [] };
const noIssues = (value) => ({ value, issues: [] });
const fakeView = () => ({ setState() {}, destroy() {}, getAgreementRows() { return []; }, getViewModel() { return {}; } });

function dependencies({ loadJson, onMapState = () => {} }) {
  return {
    initialState,
    loadJson,
    importFile: async () => ({ value: { records: [] }, issues: [] }),
    normalizeBoundary: () => noIssues(empty),
    normalizeZone: () => noIssues(empty),
    normalizePermits: () => noIssues({ records: [], geojson: empty, latestDate: null }),
    normalizeCensus: () => noIssues({ tracts: empty, rows: [] }),
    normalizeRent: () => noIssues([]),
    normalizeBuildings: () => noIssues(empty),
    createMapView: async () => ({ map: {}, setState: onMapState, destroy() {} }),
    mountZones: () => fakeView(),
    mountPermits: () => fakeView(),
    mountCatalog: () => fakeView(),
    mountAnalytics: () => fakeView(),
    createIsometricView: async () => fakeView(),
  };
}

test('optional analytics failures do not block map and permit controls', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  let mapCalls = 0;
  const deps = dependencies({ loadJson: async (name) => {
    if (name === 'census_data.json' || name === 'zillow_rent.json') throw new Error('offline');
    return empty;
  } });
  const createMapView = deps.createMapView;
  deps.createMapView = async (...args) => { mapCalls += 1; return createMapView(...args); };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  assert.equal(mapCalls, 1);
  assert.match(dom.window.document.getElementById('app-status').textContent, /census_data\.json unavailable/);
  assert.ok(dom.window.document.getElementById('permit-type-filter'));
  app.destroy();
  dom.window.close();
});

test('a never-settling optional source times out so the app can finish mounting', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const deps = dependencies({ loadJson: async () => empty });
  deps.loadMunicipalAcs = () => new Promise(() => {});
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps, sourceTimeoutMs: 2 });
  assert.ok(app);
  assert.match(dom.window.document.getElementById('app-status').textContent, /timed out after 2 ms/);
  assert.match(dom.window.document.querySelector('[data-municipal-acs]').textContent, /unavailable/);
  app.destroy();
  dom.window.close();
});

test('buildings are memoized, retry after rejection, and register IDs for details', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  let buildingCalls = 0;
  const building = { type: 'Feature', id: 'building:7', properties: { appId: 'building:7', title: 'Footprint 7' }, geometry: { type: 'Polygon', coordinates: [] } };
  const deps = dependencies({ loadJson: async (name) => {
    if (name === 'buildings.json') {
      buildingCalls += 1;
      if (buildingCalls === 1) throw new Error('temporary');
      return { type: 'FeatureCollection', features: [building] };
    }
    return empty;
  } });
  deps.normalizeBuildings = (raw) => noIssues(raw);
  let loadBuildings;
  deps.createMapView = async (args) => { loadBuildings = args.loadBuildings; return { map: {}, setState() {}, destroy() {} }; };
  let app;
  try {
    app = await startApp({ root: dom.window.document.getElementById('app'), deps });
    await assert.rejects(loadBuildings(), /temporary/);
    const buildings = await loadBuildings();
    assert.equal(buildings.features[0].properties.appId, 'building:7');
    app.store.dispatch({ type: 'SELECT', id: 'building:7' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.match(dom.window.document.getElementById('details-panel').textContent, /Footprint 7/);
    assert.equal(buildingCalls, 2);
  } finally {
    app?.destroy();
    dom.window.close();
  }
});

test('returning from isometric mode resizes the newly visible map container', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  let resizeCalls = 0;
  const deps = dependencies({ loadJson: async () => empty });
  deps.createMapView = async () => ({ map: { resize() { resizeCalls += 1; } }, setState() {}, destroy() {} });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    assert.equal(resizeCalls, 0);
    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'map' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(resizeCalls, 1);
  } finally {
    app.destroy();
    dom.window.close();
  }
});

test('stale isometric creation failures do not overwrite app status after switch or teardown', async (t) => {
  for (const finish of ['switch', 'destroy']) await t.test(finish, async () => {
    const dom = new JSDOM('<main id="app"></main>');
    let rejectCreation;
    const deps = dependencies({ loadJson: async () => empty });
    deps.createIsometricView = () => new Promise((resolve, reject) => { rejectCreation = reject; });
    const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
    const status = dom.window.document.getElementById('app-status');
    const baselineStatus = status.textContent;
    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
    await Promise.resolve();
    assert.equal(typeof rejectCreation, 'function');
    if (finish === 'switch') app.store.dispatch({ type: 'SET_RENDERER', renderer: 'map' });
    else app.destroy();
    rejectCreation(new Error('late failure'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(status.textContent, baselineStatus);
    if (finish === 'switch') app.destroy();
    dom.window.close();
  });
});

test('normalization notices distinguish retained data from exclusions using actual source counts', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const deps = dependencies({ loadJson: async (name) => JSON.parse(readFileSync(new URL(`../../public/data/raw/${name}`, import.meta.url), 'utf8')) });
  Object.assign(deps, {
    normalizeBoundary, normalizeRent, normalizeZone,
    normalizePermits: (raw) => normalizePermitsData({ ...raw, features: [...raw.features,
      { type: 'Feature', id: 'invalid-permit-fixture', properties: { permitno: 'bad', permitdate: 'not-a-date' }, geometry: null }] }),
    normalizeCensus: (tracts, rows) => normalizeCensusData(tracts, [...rows, { tract: 'not-a-tract', year: 2023 }]),
  });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    const status = dom.window.document.getElementById('app-status').textContent;
    assert.match(status, /permits\.json: 7 normalization issues; 6 retained-data notices, 1 excluded-record issue; 16,784 permit records retained/i);
    assert.match(status, /census_data\.json: 4 normalization issues; 3 retained-data notices, 1 excluded-record issue; 841 census rows retained/i);
  } finally {
    app.destroy();
    dom.window.close();
  }
});

test('housing tracker sites wire into search, exact map focus, both renderers, source status, and permit activity', async () => {
  const dom = new JSDOM('<main id="app"></main>', { url: 'http://localhost/' });
  const emptySites = { type: 'FeatureCollection', features: [] };
  const records = [
    { id: 'housing-site:11', kind: 'housing_site', title: 'Maple House', coordinates: [-74.2, 40.7],
      address: '11 Maple Street', ward: '1', projectId: 'REF-11', parcelId: 'PARCEL-11', sourceObjectId: '11',
      sourceUrl: 'https://example.test/source', raw: { OBJECTID: 11, MUN: '0714', ADDRESS: '11 Maple Street' } },
    { id: 'housing-site:12', kind: 'housing_site', title: 'Cedar House', coordinates: [-74.21, 40.71],
      address: '12 Cedar Street', ward: '2', projectId: 'REF-12', parcelId: null, sourceObjectId: '12',
      sourceUrl: 'https://example.test/source', raw: { OBJECTID: 12, MUN: '0714', ADDRESS: '12 Cedar Street' } },
  ];
  const housingSites = { records, geojson: { type: 'FeatureCollection', features: records.map((record) => ({
    type: 'Feature', id: record.id, geometry: { type: 'Point', coordinates: record.coordinates },
    properties: { appId: record.id, kind: 'housing_site', title: record.title },
  })) } };
  const focus = { points: [], mapFocusCount: 0 };
  const layerStates = [];
  let mapLayerData;
  let layerDestroyed = false;
  let isoHousingSites;
  const permits = [
    { id: 'permit:new-1', kind: 'permit', title: 'New work', type: 'New', date: '2025-03-31', coordinates: [-74.2, 40.7] },
    { id: 'permit:alteration-1', kind: 'permit', title: 'Alteration', type: 'Alteration', date: '2025-04-01', coordinates: [-74.2, 40.7] },
  ];
  const deps = dependencies({ loadJson: async () => emptySites });
  deps.normalizePermits = () => noIssues({ records: permits, geojson: emptySites, latestDate: '2025-04-01' });
  deps.loadHousingSites = async () => noIssues(housingSites);
  deps.mountHousingSites = (map, loaded) => {
    mapLayerData = loaded;
    return { setState(state) { layerStates.push(state.visible.housingSites); }, destroy() { layerDestroyed = true; } };
  };
  const map = {
    getCanvas() { return { focus() { focus.mapFocusCount += 1; } }; },
    flyTo(options) { focus.points.push(options.center); },
    resize() {},
  };
  deps.createMapView = async () => ({ map, setState() {}, destroy() {} });
  deps.createIsometricView = async ({ datasets }) => { isoHousingSites = datasets.housingSites; return fakeView(); };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  try {
    assert.deepEqual(mapLayerData, housingSites);
    assert.equal(app.store.getState().visible.housingSites, false, 'a successful source still starts with its layer off');
    assert.equal(app.store.getState().imports.projects.length, 0, 'tracker points never populate the project catalog');
    assert.ok(app.getRegistry().has('housing-site:11'));
    assert.equal(root.querySelector('[data-source-key="housingSites"][data-status="loaded"] .source-panel__count')?.textContent,
      'Records: 2');
    assert.equal(root.querySelector('[data-layer="housingSites"]').checked, false);
    root.querySelector('[data-layer="housingSites"]').click();
    assert.equal(app.store.getState().visible.housingSites, true);
    assert.ok(layerStates.includes(true), 'map adapter receives the on state');

    const activity = root.querySelector('[data-permit-activity]');
    assert.match(activity.textContent, /2 permit records match this filter/);
    const activityTable = activity.querySelector('[data-permit-activity-table]');
    app.store.dispatch({ type: 'SELECT', id: 'housing-site:11' });
    assert.equal(activity.querySelector('[data-permit-activity-table]'), activityTable,
      'selection changes retain the current activity table node');
    app.store.dispatch({ type: 'SET_VIEW_BOUNDS', bounds: { west: -74.3, south: 40.6, east: -74.1, north: 40.8 } });
    assert.equal(activity.querySelector('[data-permit-activity-table]'), activityTable,
      'camera changes retain the current activity table node');
    app.store.dispatch({ type: 'SET_PERMIT_FILTER', filter: { type: 'New', from: '2025-03-31', to: '2025-03-31' } });
    assert.match(activity.textContent, /1 permit record matches this filter/);
    assert.notEqual(activity.querySelector('[data-permit-activity-table]'), activityTable,
      'permit filter changes refresh the activity rows');
    assert.equal(activity.querySelectorAll('[data-activity-month]').length, 1);

    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(isoHousingSites, housingSites, 'isometric view receives the same normalized point collection');
    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'map' });

    const search = root.querySelector('[data-search-input]');
    search.value = '11 Maple Street';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    const button = root.querySelector('[data-search-result="housing-site:11"]');
    assert.ok(button, 'loaded site address is searchable');
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(app.store.getState().selectedId, 'housing-site:11');
    assert.equal(app.store.getState().visible.housingSites, true);
    assert.deepEqual(focus.points, [[-74.2, 40.7]], 'Show on map uses the supplied point exactly');
    assert.equal(focus.mapFocusCount, 1);
    assert.equal(root.dataset.mobilePanel, 'map');
    assert.match(root.querySelector('#details-panel').textContent, /City-linked housing tracker site/);
  } finally {
    app.destroy();
    dom.window.close();
  }
  assert.equal(layerDestroyed, true, 'housing MapLibre adapter is destroyed with the app');
});

test('central map selection dispatches one topmost permit selection over the real housing adapter', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const housingRecord = { id: 'housing-site:71', kind: 'housing_site', title: 'Overlap site', coordinates: [-74.2, 40.7] };
  const permitRecord = { id: 'permit:top', kind: 'permit', title: 'Top permit', type: 'New', date: '2025-03-31', coordinates: [-74.2, 40.7] };
  const features = [
    { type: 'Feature', properties: { appId: permitRecord.id }, geometry: { type: 'Point', coordinates: permitRecord.coordinates } },
    { type: 'Feature', properties: { appId: housingRecord.id, kind: 'housing_site' }, geometry: { type: 'Point', coordinates: housingRecord.coordinates } },
  ];
  const layers = [{ id: 'permit-circles' }];
  const handlers = [];
  const sources = new Map();
  const map = {
    on(event, layerOrHandler, maybeHandler) {
      handlers.push({ event, layer: typeof layerOrHandler === 'string' ? layerOrHandler : null,
        handler: maybeHandler ?? layerOrHandler });
    },
    off(event, layerOrHandler, maybeHandler) {
      const handler = maybeHandler ?? layerOrHandler;
      const index = handlers.findIndex((item) => item.event === event && item.handler === handler);
      if (index >= 0) handlers.splice(index, 1);
    },
    queryRenderedFeatures() { return features; },
    addSource(id, source) { sources.set(id, source); },
    getSource(id) { return sources.get(id); },
    addLayer(layer, beforeId) {
      const index = beforeId ? layers.findIndex((item) => item.id === beforeId) : -1;
      if (index >= 0) layers.splice(index, 0, layer); else layers.push(layer);
    },
    getLayer(id) { return layers.find((layer) => layer.id === id); },
    setLayoutProperty() {},
    removeLayer(id) { const index = layers.findIndex((layer) => layer.id === id); if (index >= 0) layers.splice(index, 1); },
    removeSource(id) { sources.delete(id); },
  };
  const deps = dependencies({ loadJson: async () => empty });
  deps.normalizePermits = () => noIssues({ records: [permitRecord], geojson: empty, latestDate: '2025-03-31' });
  deps.loadHousingSites = async () => noIssues({ records: [housingRecord], geojson: { type: 'FeatureCollection', features: [features[1]] } });
  deps.createMapView = async () => ({ map, setState() {}, destroy() {} });
  deps.mountHousingSites = mountHousingSites;
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    app.store.dispatch({ type: 'SET_LAYER', layer: 'housingSites', visible: true });
    assert.deepEqual(layers.map((layer) => layer.id), ['housing-sites-points', 'permit-circles'],
      'the real adapter inserts its point layer below the existing permit layer');
    assert.equal(dom.window.document.querySelector('[data-source-key="housingSites"]').dataset.status, 'loaded');
    assert.ok(app.getRegistry().has(housingRecord.id), 'the overlap site is accepted into the central selection registry');
    assert.equal(map.getSource('housing-sites-source').data.features.length, 1,
      'the actual MapLibre adapter owns the normalized point feature');
    const selected = [];
    const unsubscribe = app.store.subscribe((state, action) => { if (action.type === 'SELECT') selected.push(state.selectedId); });
    for (const item of [...handlers]) if (item.event === 'click' && item.layer === 'housing-sites-points') item.handler({ features });
    for (const item of [...handlers]) if (item.event === 'click' && item.layer === null) item.handler({ point: { x: 4, y: 8 } });
    assert.deepEqual(selected, ['permit:top'], 'one central SELECT uses MapLibre rendered-feature order and wins overlap');
    unsubscribe();
  } finally { app.destroy(); dom.window.close(); }
});

test('early Map startup failure leaves a safe fallback that late sources cannot change', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  let housingLoaderCalls = 0;
  let municipalAcsLoaderCalls = 0;
  const deps = dependencies({ loadJson: async () => empty });
  deps.loadHousingSites = async () => { housingLoaderCalls += 1; return noIssues({ records: [], geojson: empty }); };
  deps.loadMunicipalAcs = async () => { municipalAcsLoaderCalls += 1; throw new Error('offline'); };
  deps.createMapView = async () => { throw new Error('MapLibre unavailable'); };
  const root = dom.window.document.getElementById('app');
  const app = await startApp({ root, deps });
  const detachedRootText = root.textContent;
  assert.match(detachedRootText, /Map unavailable/);
  assert.ok(housingLoaderCalls <= 1 && municipalAcsLoaderCalls <= 1, 'sources start beside the map and are not requested again');
  assert.equal(root.querySelector('[data-map-startup-error]')?.getAttribute('role'), 'alert');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(root.textContent, detachedRootText, 'no async source completion mutates the detached-root fallback');
  assert.equal(app.store.getState().visible.housingSites, false);
  app.destroy();
  dom.window.close();
});

test('municipal ACS snapshot mounts in its stable sibling host and survives unrelated app state updates', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const raw = JSON.parse(readFileSync(new URL('../../public/data/official/newark-harrison-acs5-2024.json', import.meta.url), 'utf8'));
  const normalized = normalizeMunicipalAcs(raw);
  let analyticsContainer;
  const deps = dependencies({ loadJson: async () => empty });
  deps.loadMunicipalAcs = async () => normalized;
  deps.mountAnalytics = (options) => { analyticsContainer = options.container; return fakeView(); };
  const root = dom.window.document.getElementById('app');
  const app = await startApp({ root, deps });
  try {
    const municipalHost = root.querySelector('[data-municipal-acs-panel-host]');
    const profileRoot = municipalHost.querySelector('[data-municipal-acs-host]');
    const tractHost = root.querySelector('[data-analytics-tract-host]');
    assert.ok(municipalHost);
    assert.equal(analyticsContainer, tractHost, 'the existing tract/rent adapter receives only its dedicated host');
    assert.equal(municipalHost.parentElement, tractHost.parentElement);
    assert.ok(municipalHost.compareDocumentPosition(tractHost) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
    assert.equal(profileRoot.querySelectorAll('[data-metric-row]').length, 3);
    assert.equal(root.querySelector('[data-source-key="municipalAcs"][data-status="loaded"] .source-panel__count')?.textContent,
      'Records: 2');
    const scroll = profileRoot.querySelector('.municipal-acs__scroll');
    scroll.focus();
    app.store.dispatch({ type: 'SELECT', id: 'permit:fixture' });
    app.store.dispatch({ type: 'SET_PERMIT_FILTER', filter: { type: 'New', from: '', to: '' } });
    app.store.dispatch({ type: 'SET_VIEW_BOUNDS', bounds: { west: -74.3, south: 40.6, east: -74.1, north: 40.8 } });
    assert.equal(root.querySelector('[data-municipal-acs-host]'), profileRoot);
    assert.equal(root.querySelector('[data-municipal-acs-panel-host]'), municipalHost);
    assert.equal(municipalHost.querySelector('[data-municipal-acs-host]'), profileRoot);
    assert.equal(profileRoot.querySelector('.municipal-acs__scroll'), scroll);
    assert.equal(dom.window.document.activeElement, scroll);
  } finally { app.destroy(); dom.window.close(); }
});

test('missing, rejected, and malformed municipal ACS optional sources stay unavailable without blocking tract analysis', async (t) => {
  const raw = JSON.parse(readFileSync(new URL('../../public/data/official/newark-harrison-acs5-2024.json', import.meta.url), 'utf8'));
  for (const scenario of ['missing', 'rejected', 'malformed']) await t.test(scenario, async () => {
    const dom = new JSDOM('<main id="app"></main>');
    const deps = dependencies({ loadJson: async () => empty });
    let analyticsCalls = 0;
    deps.mountAnalytics = () => { analyticsCalls += 1; return fakeView(); };
    if (scenario === 'rejected') deps.loadMunicipalAcs = async () => { throw new Error('ACS snapshot offline'); };
    if (scenario === 'malformed') deps.loadMunicipalAcs = async () => ({ value: {
      period: '2020-2024', releaseDate: '2026-01-29', rows: normalizeMunicipalAcs(raw).value.rows.map((row) => ({
        ...row, metrics: { ...row.metrics, B19013: { estimate: '52060', moe: 1772 } },
      })),
    }, issues: [] });
    const root = dom.window.document.getElementById('app');
    const app = await startApp({ root, deps });
    try {
      const status = root.querySelector('[data-source-key="municipalAcs"]');
      assert.equal(status?.dataset.status, 'unavailable');
      assert.equal(status?.querySelector('.source-panel__count'), null);
      assert.match(root.querySelector('[data-municipal-acs]')?.textContent ?? '', /profile unavailable/i);
      assert.equal(root.querySelector('#permit-type-filter') != null, true);
      assert.equal(analyticsCalls, 1, 'the supplied tract/rent adapter still mounts');
    } finally { app.destroy(); dom.window.close(); }
  });
});

test('missing, rejected, or malformed housing snapshots show unavailable without blocking map or permit controls', async (t) => {
  const empty = { type: 'FeatureCollection', features: [] };
  for (const scenario of ['missing', 'rejected', 'malformed']) await t.test(scenario, async () => {
    const sharedLayers = Object.keys(initialState.visible).join(',');
    const dom = new JSDOM('<main id="app"></main>', {
      url: 'http://localhost/?nv=1&layers=' + encodeURIComponent(sharedLayers),
    });
    const deps = dependencies({ loadJson: async () => empty });
    if (scenario === 'rejected') deps.loadHousingSites = async () => { throw new Error('snapshot offline'); };
    if (scenario === 'malformed') deps.loadHousingSites = async () => noIssues({ records: [], geojson: empty });
    deps.mountHousingSites = (_map, collection) => {
      assert.deepEqual(collection, { records: [], geojson: empty }, 'invalid optional results become a safe empty collection');
      return { setState() {}, destroy() {} };
    };
    let mapCreated = false;
    deps.createMapView = async () => { mapCreated = true; return { map: {}, setState() {}, destroy() {} }; };
    const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
    try {
      assert.equal(mapCreated, true);
      assert.equal(app.store.getState().visible.housingSites, false);
      assert.equal(app.getRegistry().has('housing-site:11'), false);
      assert.equal(dom.window.document.querySelector('[data-layer="housingSites"]').disabled, true);
      assert.ok(dom.window.document.querySelector('#permit-type-filter'));
      assert.ok(dom.window.document.querySelector('[data-source-key="housingSites"][data-status="unavailable"]'));
      assert.equal(dom.window.document.querySelector('[data-source-key="housingSites"] .source-panel__count'), null);
    } finally { app.destroy(); dom.window.close(); }
  });
});

test('unavailable permit source is shown as unavailable rather than zero activity', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const deps = dependencies({ loadJson: async (name) => {
    if (name === 'permits.json') throw new Error('permits offline');
    return { type: 'FeatureCollection', features: [] };
  } });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    const activity = dom.window.document.querySelector('[data-permit-activity]');
    assert.match(activity.textContent, /permit source unavailable/i);
    assert.doesNotMatch(activity.textContent, /0 permit records match/);
  } finally { app.destroy(); dom.window.close(); }
});

test('a mount failure after the map starts tears down what was mounted and shows the fallback', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const destroyed = [];
  const tracked = (name) => ({ ...fakeView(), destroy() { destroyed.push(name); } });
  const deps = dependencies({ loadJson: async () => empty });
  deps.createMapView = async () => ({ map: {}, setState() {}, destroy() { destroyed.push('map'); } });
  deps.mountZones = () => tracked('zones');
  deps.mountPermits = () => tracked('permits');
  deps.mountCatalog = () => { throw new Error('catalog <b>mount</b> failed'); };
  deps.mountAnalytics = () => { throw new Error('analytics must not mount after an earlier failure'); };
  const root = dom.window.document.getElementById('app');
  const app = await startApp({ root, deps });
  assert.deepEqual(destroyed, ['permits', 'zones', 'map']);
  const fallback = root.querySelector('[data-map-startup-error]');
  assert.equal(fallback?.getAttribute('role'), 'alert');
  assert.match(fallback.textContent, /Map unavailable/);
  assert.match(fallback.textContent, /catalog <b>mount<\/b> failed/);
  assert.equal(fallback.querySelector('b'), null);
  assert.equal(root.querySelector('#permit-type-filter'), null);
  app.destroy();
  dom.window.close();
});

test('teardown after a mount failure still destroys the map when an earlier cleanup throws', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  let mapDestroyed = 0;
  const deps = dependencies({ loadJson: async () => empty });
  deps.createMapView = async () => ({ map: {}, setState() {}, destroy() { mapDestroyed += 1; } });
  deps.mountZones = () => ({ ...fakeView(), destroy() { throw new Error('zone cleanup failed'); } });
  deps.mountPermits = () => { throw new Error('permit mount failed'); };
  const root = dom.window.document.getElementById('app');
  const app = await startApp({ root, deps });
  assert.equal(mapDestroyed, 1);
  assert.match(root.querySelector('[data-map-startup-error]').textContent, /permit mount failed/);
  app.destroy();
  dom.window.close();
});

test('bundled ordinance catalogs load by default into the map, search, agreement list, details, and source panel', async () => {
  const { loadVerifiedCatalogs } = await import('../../src/core/data/index.js');
  const dom = new JSDOM('<main id="app"></main>', { url: 'http://localhost/' });
  const deps = dependencies({ loadJson: async () => empty });
  const mounted = {};
  deps.mountCatalog = (map, imports, store, bundled) => { mounted.catalog = bundled; return fakeView(); };
  deps.mountZones = (map, datasets) => { mounted.zones = datasets; return fakeView(); };
  deps.loadVerifiedCatalogs = () => loadVerifiedCatalogs({ fetchImpl: async (url) => ({ ok: true,
    text: async () => readFileSync(new URL(`../../public/${url.slice(url.indexOf('data/verified/'))}`, import.meta.url), 'utf8') }) });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const document = dom.window.document;
  const { files } = (await import('../../src/core/data/index.js')).VERIFIED_CATALOG_SOURCE;
  const [projectCount, parcelCount, agreementCount] = [files.projects.record_count, files.pilot.record_count, files.pilotAgreements.record_count];
  assert.equal(mounted.catalog.projects.length, projectCount);
  assert.equal(mounted.zones.pilot.features.length, parcelCount);
  assert.equal(mounted.zones.pilotAgreements.length, agreementCount);
  assert.ok(app.getRegistry().has('project:nwk-34-hudson-st'));
  assert.ok(app.getRegistry().has('pilot:nwk-ord-26-0549-b129-l1'));
  assert.match(document.querySelector('[data-catalog-status="projects"]').textContent, new RegExp(`^${projectCount} bundled Newark projects`));
  assert.match(document.querySelector('[data-catalog-status="pilotAgreements"]').textContent, new RegExp(`^${agreementCount} bundled tax abatement agreements, status unknown\\.$`));
  assert.equal(document.querySelectorAll('[data-pilot-agreements] button').length, agreementCount);
  const search = document.querySelector('[data-search-input]');
  search.value = 'Hudson';
  search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.ok(document.querySelector('button[data-search-result="project:nwk-34-hudson-st"]'));
  app.store.dispatch({ type: 'SELECT', id: 'project:nwk-34-hudson-st' });
  assert.match(document.getElementById('details-panel').textContent, /Data note: Bundled from an adopted Newark City Council/);
  const siteContext = document.querySelector('#details-panel [data-site-context]');
  assert.ok(siteContext, 'a selected project shows its site context');
  assert.match(siteContext.textContent, /Abatement projects within 0\.50 mi/);
  assert.equal(siteContext.querySelector('[data-select-record="project:nwk-34-hudson-st"]'), null, 'the selected project is not listed as its own neighbour');
  const nearby = siteContext.querySelector('button[data-select-record]');
  if (nearby) {
    nearby.click();
    assert.equal(app.store.getState().selectedId, nearby.dataset.selectRecord);
  }
  const abatementPanel = document.querySelector('[data-abatement-summary]');
  assert.match(abatementPanel.querySelector('.abatement-summary__figures').textContent, new RegExp(`${agreementCount} ordinances adopted`));
  assert.equal(abatementPanel.querySelectorAll('table[data-abatement-table]').length, 4);
  assert.equal(abatementPanel.querySelector('[data-export-kind="abatement-register"]').disabled, false);
  assert.match(document.querySelector('[data-source-panel]').textContent, /Newark ordinance project catalog/);
  assert.equal(document.getElementById('app-status').textContent.includes('ordinance catalog unavailable'), false);

  const hudson = app.getRegistry().get('project:nwk-34-hudson-st');
  app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [{ ...hudson, title: 'Imported Hudson' }] });
  assert.equal(app.getRegistry().get('project:nwk-34-hudson-st').title, 'Imported Hudson');
  assert.match(document.querySelector('[data-catalog-status="projects"]').textContent, new RegExp(`^${projectCount - 1} bundled .*, plus 1 imported record`));
  app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [] });
  assert.equal(app.getRegistry().get('project:nwk-34-hudson-st').title, hudson.title, 'clearing the import restores the bundled record');
  app.destroy();
  dom.window.close();
});

test('an unavailable bundled catalog is reported and the app still mounts with import guidance', async () => {
  const dom = new JSDOM('<main id="app"></main>', { url: 'http://localhost/' });
  const deps = dependencies({ loadJson: async () => empty });
  let catalogBundle;
  deps.mountCatalog = (map, imports, store, bundled) => { catalogBundle = bundled; return fakeView(); };
  deps.loadVerifiedCatalogs = async () => { throw new Error('Newark ordinance project catalog: HTTP 404'); };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const document = dom.window.document;
  assert.deepEqual(catalogBundle.projects, []);
  assert.match(document.getElementById('app-status').textContent, /Bundled ordinance catalog unavailable: Newark ordinance project catalog: HTTP 404/);
  assert.match(document.querySelector('[data-catalog-status="projects"]').textContent, /Import a projects CSV/);
  app.destroy();
  dom.window.close();
});

test('large sources load once, and only when a section or layer needs them', async () => {
  const dom = new JSDOM('<main id="app"></main>', { url: 'https://example.test/' });
  const requested = [];
  let housingCalls = 0;
  const deps = dependencies({ loadJson: async (name) => { requested.push(name); return empty; } });
  deps.loadHousingSites = async () => { housingCalls += 1; return noIssues({ records: [], geojson: empty }); };
  const root = dom.window.document.getElementById('app');
  const app = await startApp({ root, deps, deferSources: true });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  const count = (name) => requested.filter((item) => item === name).length;
  assert.deepEqual([...requested].sort(), ['boundary.json', 'oz-fallback.json', 'uez.json'], 'startup asks only for small files');
  assert.equal(housingCalls, 0);

  root.querySelector('button[data-map-theme="census"]').click();
  await settle();
  assert.equal(count('tracts.geojson'), 1);
  assert.equal(count('permits.json'), 0, 'one subject does not load another');
  root.querySelector('button[data-section="newark"]').click();
  await settle();
  assert.equal(count('permits.json'), 0, 'opening the section alone loads nothing');
  for (const group of ['permits', 'census', 'housing', 'permits']) {
    const details = root.querySelector(`details[data-sidebar-group="${group}"]`);
    details.open = !details.open;
    await settle();
  }
  assert.deepEqual([count('permits.json'), count('tracts.geojson'), housingCalls], [1, 1, 1]);
  app.destroy();
  dom.window.close();
});

test('opening a section shows its subject, but keeps layers mixed by hand', async () => {
  const dom = new JSDOM('<main id="app"></main>', { url: 'https://example.test/' });
  const root = dom.window.document.getElementById('app');
  const app = await startApp({ root, deps: dependencies({ loadJson: async () => empty }), deferSources: true });
  const visible = () => app.store.getState().visible;
  root.querySelector('button[data-map-theme="zones"]').click();
  assert.deepEqual([visible().oz, visible().uez, visible().projects], [true, true, false]);
  root.querySelector('button[data-section="projects"]').click();
  assert.deepEqual([visible().oz, visible().projects], [false, true]);
  app.store.dispatch({ type: 'SET_LAYER', layer: 'oz', visible: true });
  root.querySelector('button[data-section="newark"]').click();
  assert.deepEqual([visible().oz, visible().projects, visible().permits], [true, true, false]);
  app.destroy();
  dom.window.close();
});
