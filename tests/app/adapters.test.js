import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import * as THREE from 'three';
import { startApp } from '../../src/app/main.js';
import { initialState } from '../../src/app/store.js';
import { createMapStub, mapLibreStub } from '../map/map-stub.js';
import { createMapView } from '../../src/features/map/map-view.js';
import { mountZones } from '../../src/features/zones/zones.js';
import { mountPermits } from '../../src/features/permits/overlay.js';
import { mountCatalog } from '../../src/features/projects/catalog.js';
import { mountAnalytics } from '../../src/features/analytics/panel.js';
import { createIsometricView } from '../../src/features/isometric/scene.js';
import { refreshPointMarkers } from '../../src/features/isometric/geometry.js';

const polygon = { type: 'Polygon', coordinates: [[[-74.18, 40.72], [-74.17, 40.72], [-74.17, 40.73], [-74.18, 40.73], [-74.18, 40.72]]] };
const feature = (appId, kind, title, more = {}) => ({ type: 'Feature', id: appId, geometry: polygon,
  properties: { appId, kind, title, sourceUrl: null, asOf: null, raw: {}, ...more } });
const fc = (...features) => ({ type: 'FeatureCollection', features });

test('real feature adapters keep normalized IDs canonical through click, import, and details', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const map = createMapStub();
  map.setPaintProperty = (id, key, value) => { map.getLayer(id).paint[key] = value; };
  const permits = {
    latestDate: '2026-01-30',
    records: [
      { id: 'permit:same:2026-01-23:1', kind: 'permit', title: 'First filing', permitNo: 'same', type: 'New', date: '2026-01-23', coordinates: [-74.17, 40.73], address: 'First address', sourceUrl: null, asOf: null, raw: {} },
      { id: 'permit:same:2026-01-30:2', kind: 'permit', title: 'Second filing', permitNo: 'same', type: 'New', date: '2026-01-30', coordinates: [-74.16, 40.74], address: 'Second address', sourceUrl: null, asOf: null, raw: {} },
    ],
    geojson: fc(...[
      ['permit:same:2026-01-23:1', 'First filing', '2026-01-23'],
      ['permit:same:2026-01-30:2', 'Second filing', '2026-01-30'],
    ].map(([id, title, date]) => ({ type: 'Feature', id, geometry: { type: 'Point', coordinates: [-74.17, 40.73] },
      properties: { appId: id, kind: 'permit', title, sourceUrl: null, asOf: null, permitType: 'New', permitDate: date, status: null, height: null, hasHeight: false, raw: {} } }))),
  };
  const boundary = fc(feature('boundary:newark', 'boundary', 'Newark boundary'));
  const oz = fc(feature('oz:1', 'oz', 'Opportunity Zone'));
  const uez = fc(feature('uez:1', 'uez', 'Enterprise Zone'));
  const tracts = fc({ ...feature('tract:34013000100', 'tract', 'Tract 000100'), properties: {
    appId: 'tract:34013000100', kind: 'tract', title: 'Tract 000100', sourceUrl: null, asOf: null,
    raw: {}, tract: '000100', geoid: '34013000100',
  } });
  const census = { tracts, rows: [{ tract: '000100', year: 2023, median_hh_income: 63000, median_gross_rent: null, total_pop: 1200, total_occupied: 480, renter_occupied: 280 }] };
  const deps = {
    initialState,
    loadJson: async (name) => ({ name }),
    importFile: async () => ({ value: { records: [] }, issues: [] }),
    normalizeBoundary: () => ({ value: boundary, issues: [] }),
    normalizeZone: (_raw, kind) => ({ value: kind === 'oz' ? oz : uez, issues: [] }),
    normalizePermits: () => ({ value: permits, issues: [] }),
    normalizeCensus: () => ({ value: census, issues: [] }),
    normalizeRent: () => ({ value: [], issues: [] }),
    normalizeBuildings: ({ value }) => ({ value, issues: [] }),
    createMapView: (options) => createMapView({ ...options, maplibreglImpl: mapLibreStub(map) }),
    mountZones, mountPermits, mountCatalog, mountAnalytics,
    createIsometricView: async () => ({ setState() {}, destroy() {} }),
  };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    assert.equal(map.getSource('permit-points').data.features.length, 2);
    map.clickLayer('zone-oz-fill', { features: [{ properties: { appId: 'oz:1' } }] });
    assert.match(dom.window.document.getElementById('details-panel').textContent, /Opportunity Zone/);
    map.clickLayer('permit-circles', { features: [{ properties: { appId: 'permit:same:2026-01-30:2' } }] });
    assert.match(dom.window.document.getElementById('details-panel').textContent, /Second filing/);

    const project = { id: 'project:fixture', kind: 'project', title: '<img src=x onerror=alert(1)>', status: 'approved', asOf: '2026-01-01', sourceUrl: 'https://example.test/project', geometry: { type: 'Point', coordinates: [-74.17, 40.73] }, coordinates: [-74.17, 40.73], raw: { note: '<script>literal</script>' } };
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [project] });
    map.clickLayer('project-circles', { features: [{ properties: { appId: project.id } }] });
    const details = dom.window.document.getElementById('details-panel');
    assert.equal(details.querySelector('img,script'), null);
    assert.match(details.textContent, /<img src=x onerror=alert\(1\)>/);
    assert.match(details.textContent, /<script>literal<\/script>/);

    app.store.dispatch({ type: 'SELECT', id: project.id });
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [] });
    assert.equal(app.getRegistry().has(project.id), false);
    assert.equal(app.store.getState().selectedId, null);
    assert.doesNotMatch(details.textContent, /<img src=x/);

    map.clickLayer('analytics-tract-fill', { features: [{ properties: { appId: 'tract:34013000100' } }] });
    assert.match(details.textContent, /Tract 000100/);
    assert.match(dom.window.document.getElementById('analytics-panel').textContent, /Essex County census tracts/);
    assert.equal(app.getRegistry().get('permit:same:2026-01-23:1').permitNo, 'same');
    assert.equal(app.getRegistry().get('permit:same:2026-01-30:2').permitNo, 'same');
  } finally {
    app.destroy();
    dom.window.close();
  }
});

test('2D and isometric project markers share status filters and restore All', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const map = createMapStub();
  map.setPaintProperty = (id, key, value) => { map.getLayer(id).paint[key] = value; };
  const projects = [
    { id: 'project:approved', kind: 'project', title: 'Approved project', status: 'approved', asOf: '2026-01-01', geometry: { type: 'Point', coordinates: [-74.17, 40.73] }, coordinates: [-74.17, 40.73], raw: {} },
    { id: 'project:proposed', kind: 'project', title: 'Proposed project', status: 'proposed', asOf: '2026-01-02', geometry: { type: 'Point', coordinates: [-74.18, 40.74] }, coordinates: [-74.18, 40.74], raw: {} },
  ];
  let isoScene;
  let isoCreates = 0;
  const deps = {
    initialState,
    loadJson: async (name) => name === 'buildings.json' ? fc() : { name },
    importFile: async () => ({ value: { records: [] }, issues: [] }),
    normalizeBoundary: () => ({ value: fc(), issues: [] }),
    normalizeZone: () => ({ value: fc(), issues: [] }),
    normalizePermits: () => ({ value: { records: [], geojson: fc(), latestDate: null }, issues: [] }),
    normalizeCensus: () => ({ value: { tracts: fc(), rows: [] }, issues: [] }),
    normalizeRent: () => ({ value: [], issues: [] }),
    normalizeBuildings: (raw) => ({ value: raw, issues: [] }),
    createMapView: (options) => createMapView({ ...options, maplibreglImpl: mapLibreStub(map) }),
    mountZones, mountPermits, mountCatalog, mountAnalytics,
    createIsometricView: (options) => {
      isoCreates += 1;
      return createIsometricView({ ...options, makeScene: ({ datasets }) => {
        isoScene = new THREE.Scene();
        isoScene.setState = (state) => refreshPointMarkers(isoScene, datasets, state);
        isoScene.setGeometry = () => {};
        isoScene.dispose = () => { isoScene.disposed = true; };
        return isoScene;
      } });
    },
  };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const settle = async (predicate) => {
    for (let i = 0; i < 60 && !predicate(); i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(predicate(), `isometric renderer reached the requested state (created=${isoCreates}, 2d=${ids2d().join(',')}, iso=${idsIso().join(',')}, status=${dom.window.document.getElementById('app-status').textContent})`);
  };
  const ids2d = () => map.getSource('project-points').data.features.map(({ id }) => id).sort();
  const idsIso = () => isoScene?.children.find(({ name }) => name === 'isometric-points')?.children
    .find(({ name }) => name === 'isometric-marker-project')?.userData.appIds.slice().sort() ?? [];
  try {
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: projects });
    assert.equal(isoCreates, 0, 'isometric renderer is lazy until first entry');
    app.store.dispatch({ type: 'SET_PROJECT_STATUS', status: 'approved' });
    assert.deepEqual(ids2d(), ['project:approved']);
    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
    await settle(() => isoCreates === 1 && idsIso().length === 1);
    assert.deepEqual(idsIso(), ['project:approved']);

    app.store.dispatch({ type: 'SET_PROJECT_STATUS', status: 'proposed' });
    await settle(() => idsIso()[0] === 'project:proposed');
    assert.deepEqual(ids2d(), ['project:proposed']);
    assert.deepEqual(idsIso(), ['project:proposed']);
    app.store.dispatch({ type: 'SET_PROJECT_STATUS', status: 'all' });
    await settle(() => idsIso().length === 2);
    assert.deepEqual(ids2d(), ['project:approved', 'project:proposed']);
    assert.deepEqual(idsIso(), ['project:approved', 'project:proposed']);
    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'map' });
    assert.equal(isoScene.disposed, true);
  } finally {
    app.destroy();
    dom.window.close();
  }
});

test('one MapLibre click selects only the topmost registered feature across overlay layers', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const map = createMapStub();
  map.setPaintProperty = (id, key, value) => { map.getLayer(id).paint[key] = value; };
  const buildingId = 'building:hit';
  const building = fc(feature(buildingId, 'building', 'Building'));
  let renderedHits = [];
  map.queryRenderedFeatures = () => renderedHits;
  const delegatedHits = new Map([
    ['permit-circles', 'permit:hit'], ['project-circles', 'project:hit'],
    ['analytics-tract-fill', 'tract:34013000100'], ['zone-boundary', 'boundary:newark'],
    ['zone-oz-fill', 'oz:1'],
  ]);
  map.fireRenderedClick = (layers) => {
    const event = { point: { x: 20, y: 30 } };
    map.emit('click', event);
    for (const layer of layers) map.clickLayer(layer, { ...event, features: [{ properties: { appId: delegatedHits.get(layer) } }] });
  };
  const permitRecord = { id: 'permit:hit', kind: 'permit', title: 'Permit', permitNo: 'p', type: 'New', date: '2026-01-01', coordinates: [-74.17, 40.73], raw: {} };
  const boundary = fc(feature('boundary:newark', 'boundary', 'Boundary'));
  const oz = fc(feature('oz:1', 'oz', 'Opportunity Zone'));
  const tracts = fc({ ...feature('tract:34013000100', 'tract', 'Tract'), properties: {
    appId: 'tract:34013000100', tract: '000100', geoid: '34013000100', title: 'Tract', kind: 'tract', raw: {},
  } });
  const deps = {
    initialState,
    loadJson: async (name) => name === 'buildings.json' ? building : ({}),
    importFile: async () => ({ value: { records: [] }, issues: [] }),
    normalizeBoundary: () => ({ value: boundary, issues: [] }),
    normalizeZone: (_raw, kind) => ({ value: kind === 'oz' ? oz : fc(), issues: [] }),
    normalizePermits: () => ({ value: { records: [permitRecord], geojson: fc({ type: 'Feature', id: permitRecord.id,
      geometry: { type: 'Point', coordinates: permitRecord.coordinates }, properties: { appId: permitRecord.id, title: permitRecord.title, kind: 'permit' } }), latestDate: '2026-01-01' }, issues: [] }),
    normalizeCensus: () => ({ value: { tracts, rows: [{ tract: '000100', year: 2023, median_hh_income: 1 }] }, issues: [] }),
    normalizeRent: () => ({ value: [], issues: [] }),
    normalizeBuildings: (raw) => ({ value: raw, issues: [] }),
    createMapView: (options) => createMapView({ ...options, maplibreglImpl: mapLibreStub(map) }),
    mountZones, mountPermits, mountCatalog, mountAnalytics,
    createIsometricView: async () => ({ setState() {}, destroy() {} }),
  };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    assert.equal(map.getLayer('analytics-tract-fill').beforeId, 'zone-oz-fill', 'census shading is inserted below zone outlines and marker layers');
    assert.equal(map.getLayer('analytics-tract-line').beforeId, 'zone-oz-fill');
    const selections = [];
    app.store.subscribe((_state, action) => { if (action.type === 'SELECT') selections.push(action.id); });
    const cases = [
      { hits: ['permit:hit', 'tract:34013000100'], layers: ['permit-circles', 'analytics-tract-fill'], expected: 'permit:hit' },
      { hits: ['project:hit', 'tract:34013000100'], layers: ['project-circles', 'analytics-tract-fill'], expected: 'project:hit' },
      { hits: ['oz:1', 'boundary:newark'], layers: ['zone-oz-fill', 'zone-boundary'], expected: 'oz:1' },
    ];
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [{ id: 'project:hit', kind: 'project', title: 'Project', status: 'approved', geometry: { type: 'Point', coordinates: [-74.17, 40.73] } }] });
    for (const { hits, layers, expected } of cases) {
      selections.length = 0;
      renderedHits = hits.map((appId) => ({ properties: { appId } }));
      map.fireRenderedClick(layers);
      assert.deepEqual(selections, [expected]);
      assert.equal(app.store.getState().selectedId, expected);
    }
    app.store.dispatch({ type: 'SET_MAP_PITCH_3D', enabled: true });
    for (let i = 0; i < 40 && !map.getLayer('building-extrusions'); i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(map.getLayer('building-extrusions'));
    selections.length = 0;
    renderedHits = [{ properties: { appId: buildingId } }];
    map.fireRenderedClick(['building-extrusions']);
    assert.deepEqual(selections, [buildingId]);
    selections.length = 0;
    app.destroy();
    renderedHits = [{ properties: { appId: 'permit:hit' } }];
    map.fireRenderedClick(['permit-circles', 'analytics-tract-fill']);
    assert.deepEqual(selections, [], 'teardown removes the centralized click handler and feature handlers');
  } finally {
    app.destroy();
    dom.window.close();
  }
});
