import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { importFile } from '../../src/core/data/index.js';
import { startApp } from '../../src/app/main.js';
import { initialState } from '../../src/app/store.js';
import { mountHousingSites } from '../../src/features/housing/map-layer.js';
import { mountCatalog } from '../../src/features/projects/catalog.js';
import { mountZones } from '../../src/features/zones/zones.js';
import { mountPermits } from '../../src/features/permits/overlay.js';
import { mountAnalytics } from '../../src/features/analytics/panel.js';
import { createMapView } from '../../src/features/map/map-view.js';
import { createMapStub, mapLibreStub } from '../map/map-stub.js';

const empty = { type: 'FeatureCollection', features: [] };
const noIssues = (value) => ({ value, issues: [] });
const polygonCoordinates = [[[-74.18, 40.72], [-74.17, 40.72], [-74.17, 40.73], [-74.18, 40.73], [-74.18, 40.72]]];
const housingRecord = { id: 'housing-site:overlap', kind: 'housing_site', title: 'Housing point', coordinates: [-74.175, 40.725] };
const housingSites = { records: [housingRecord], geojson: { type: 'FeatureCollection', features: [{
  type: 'Feature', id: housingRecord.id, geometry: { type: 'Point', coordinates: housingRecord.coordinates },
  properties: { appId: housingRecord.id, kind: 'housing_site', title: housingRecord.title },
}] } };

async function vacancyRecord() {
  const imported = await importFile('vacancies', {
    name: 'vacancies.geojson', type: 'application/geo+json',
    text: async () => JSON.stringify({ type: 'FeatureCollection', features: [{
      type: 'Feature', geometry: { type: 'Polygon', coordinates: polygonCoordinates },
      properties: { site_id: 'overlap', municipality: 'Newark', address: 'Overlap parcel', status: 'vacant_land',
        status_as_of: '2026-01-01', source_url: 'https://example.test/parcel' },
    }] }),
  });
  assert.equal(imported.value.records.length, 1);
  return imported.value.records;
}

async function startWith({ initialVacancies = [] } = {}) {
  const dom = new JSDOM('<main id="app"></main>', { url: 'http://localhost/' });
  const map = createMapStub();
  map.queryRenderedFeatures = () => {
    const order = [...map.layers.keys()];
    const hits = [
      ['vacancy-fill', 'vacancy:overlap'],
      ['housing-sites-points', housingRecord.id],
    ];
    return hits.filter(([layer]) => map.getLayer(layer) && map.getLayer(layer).layout?.visibility !== 'none')
      .sort((left, right) => order.indexOf(right[0]) - order.indexOf(left[0]))
      .map(([, appId]) => ({ properties: { appId } }));
  };
  const seed = structuredClone(initialState);
  seed.visible.housingSites = true;
  seed.imports.vacancies = initialVacancies;
  const deps = {
    initialState: seed,
    loadJson: async () => empty,
    loadOfficialMunicipalities: async () => noIssues({ type: 'FeatureCollection', features: [] }),
    loadHousingSites: async () => noIssues(housingSites),
    importFile: async () => ({ value: { records: [] }, issues: [] }),
    normalizeBoundary: () => noIssues(empty),
    normalizeZone: () => noIssues(empty),
    normalizePermits: () => noIssues({ records: [], geojson: empty, latestDate: null }),
    normalizeCensus: () => noIssues({ tracts: empty, rows: [] }),
    normalizeRent: () => noIssues([]),
    normalizeBuildings: (value) => noIssues(value),
    createMapView: (options) => createMapView({ ...options, maplibreglImpl: mapLibreStub(map) }),
    mountZones, mountPermits, mountCatalog, mountHousingSites, mountAnalytics,
    createIsometricView: async () => ({ setState() {}, destroy() {} }),
  };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  return { app, dom, map };
}

const indexOf = (map, id) => [...map.layers.keys()].indexOf(id);
function assertVacancyPolygonsBelowPoints(map) {
  for (const polygonLayer of ['vacancy-fill', 'vacancy-line']) {
    assert.ok(indexOf(map, polygonLayer) >= 0, `${polygonLayer} exists`);
    assert.ok(indexOf(map, polygonLayer) < indexOf(map, 'housing-sites-points'), `${polygonLayer} is below housing sites`);
  }
  for (const pointLayer of ['permit-circles', 'project-circles', 'vacancy-circles']) {
    assert.ok(indexOf(map, 'housing-sites-points') < indexOf(map, pointLayer), `housing remains below ${pointLayer}`);
  }
}

test('pre-existing vacancy polygons mount below housing and managed point layers', async () => {
  const { app, dom, map } = await startWith({ initialVacancies: await vacancyRecord() });
  try {
    assertVacancyPolygonsBelowPoints(map);
    assert.equal(map.getSource('vacancy-sites').data.features[0].geometry.type, 'Polygon');
  } finally {
    app.destroy();
    dom.window.close();
  }
});

test('late vacancy polygon imports stay below points and overlapping click selects housing once', async () => {
  const { app, dom, map } = await startWith();
  try {
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'vacancies', records: await vacancyRecord() });
    assertVacancyPolygonsBelowPoints(map);
    assert.equal(map.getSource('vacancy-sites').data.features[0].geometry.type, 'Polygon');

    const selected = [];
    const unsubscribe = app.store.subscribe((_state, action) => { if (action.type === 'SELECT') selected.push(action.id); });
    map.emit('click', { point: { x: 10, y: 20 } });
    assert.deepEqual(selected, [housingRecord.id]);
    unsubscribe();
  } finally {
    app.destroy();
    dom.window.close();
  }
});

test('vacancy polygon ordering falls back to the earliest existing point without housing', async () => {
  const map = createMapStub();
  map.addSource('permit-points', { type: 'geojson', data: empty });
  map.addLayer({ id: 'permit-circles', type: 'circle', source: 'permit-points' });
  const records = await vacancyRecord();
  const store = { getState: () => ({ visible: { projects: true, vacancies: true }, imports: { projects: [], vacancies: records } }),
    dispatch() {}, subscribe: () => () => {} };
  const catalog = mountCatalog(map, store.getState().imports, store);
  try {
    assert.ok(indexOf(map, 'vacancy-fill') < indexOf(map, 'permit-circles'));
    assert.ok(indexOf(map, 'vacancy-line') < indexOf(map, 'permit-circles'));
  } finally {
    catalog.destroy();
  }
});
