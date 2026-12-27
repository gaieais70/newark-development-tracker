import test from 'node:test';
import assert from 'node:assert/strict';
import { latest, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { importFile } from '../../src/core/data/index.js';
import { catalogViewModel, mountCatalog } from '../../src/features/projects/catalog.js';

test('empty development catalogs have explicit import guidance', () => {
  const model = catalogViewModel({ projects: [], vacancies: [] });
  assert.deepEqual(model.projects, []);
  assert.deepEqual(model.vacancies, []);
  assert.equal(model.projectEmptyMessage, 'No verified project catalog loaded. Import projects.csv.');
  assert.equal(model.vacancyEmptyMessage, 'No verified vacant-site file loaded. Import CSV or GeoJSON.');
});

test('markup-bearing source titles remain literal data in catalog view model', () => {
  const title = '<img src=x onerror=alert(1)>';
  const model = catalogViewModel({ projects: [{ id: 'project:1', kind: 'project', title, status: 'proposed', asOf: '2026-01-01', sourceUrl: 'https://example.org', geometry: { type: 'Point', coordinates: [-74.17, 40.73] }, coordinates: [-74.17, 40.73], raw: {} }], vacancies: [] });
  assert.equal(model.projects[0].title, title);
  assert.equal(model.projectEmptyMessage, '');
});

class FakeMap {
  sources = new Map();
  layers = new Map();
  handlers = new Map();
  addSource(id, source) { this.sources.set(id, { ...source, data: source.data, setData(data) { this.data = data; } }); }
  getSource(id) { return this.sources.get(id); }
  addLayer(layer) { this.layers.set(layer.id, layer); }
  getLayer(id) { return this.layers.get(id); }
  removeLayer(id) { this.layers.delete(id); }
  removeSource(id) { this.sources.delete(id); }
  on(event, layer, handler) { this.handlers.set(`${event}:${layer}`, handler); }
  off(event, layer) { this.handlers.delete(`${event}:${layer}`); }
  setLayoutProperty(id, name, value) { this.layers.get(id).layout ??= {}; this.layers.get(id).layout[name] = value; }
}

test('catalog overlays update imported project and vacancy points and dispatch canonical IDs', () => {
  const map = new FakeMap();
  const actions = [];
  const project = { id: 'project:verified-1', kind: 'project', title: 'Library', status: 'approved', asOf: '2026-01-01', sourceUrl: 'https://example.org/project', geometry: { type: 'Point', coordinates: [-74.17, 40.73] }, coordinates: [-74.17, 40.73], raw: {} };
  const vacancy = { id: 'vacancy:site-1', kind: 'vacancy', title: 'Lot', status: 'vacant_land', asOf: '2026-01-02', sourceUrl: 'https://example.org/site', geometry: { type: 'Point', coordinates: [-74.18, 40.74] }, coordinates: [-74.18, 40.74], raw: {} };
  const store = { getState: () => ({ visible: { projects: true, vacancies: true }, imports: { projects: [project], vacancies: [vacancy] } }), dispatch: (action) => actions.push(action), subscribe: () => () => {} };
  const catalog = mountCatalog(map, store.getState().imports, store);
  assert.deepEqual(map.getSource('project-points').data.features.map(({ id }) => id), ['project:verified-1']);
  assert.deepEqual(map.getSource('vacancy-sites').data.features.map(({ id }) => id), ['vacancy:site-1']);
  map.handlers.get('click:project-circles')({ features: [{ properties: { appId: project.id } }] });
  assert.deepEqual(actions, [{ type: 'SELECT', id: project.id }]);
  catalog.setState({ visible: { projects: false, vacancies: true }, imports: { projects: [], vacancies: [vacancy] } });
  assert.deepEqual(map.getSource('project-points').data.features, []);
  assert.equal(catalog.getViewModel().projectEmptyMessage, 'No verified project catalog loaded. Import projects.csv.');
  catalog.destroy();
  assert.equal(map.layers.size, 0);
  assert.equal(map.sources.size, 0);
  assert.equal(map.handlers.size, 0);
});

test('project status filters 2D catalog records and All restores every status', () => {
  const map = new FakeMap();
  const projects = [
    { id: 'project:approved', kind: 'project', title: 'Approved project', status: 'approved', geometry: { type: 'Point', coordinates: [-74.17, 40.73] }, raw: {} },
    { id: 'project:proposed', kind: 'project', title: 'Proposed project', status: 'proposed', geometry: { type: 'Point', coordinates: [-74.18, 40.74] }, raw: {} },
  ];
  let state = { visible: { projects: true, vacancies: true }, projectStatus: 'all', imports: { projects, vacancies: [] } };
  const listeners = new Set();
  const store = { getState: () => state, dispatch() {}, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  const catalog = mountCatalog(map, state.imports, store);
  const update = (projectStatus) => {
    state = { ...state, projectStatus };
    for (const listener of listeners) listener(state);
  };
  assert.deepEqual(map.getSource('project-points').data.features.map(({ id }) => id), ['project:approved', 'project:proposed']);
  update('approved');
  assert.deepEqual(map.getSource('project-points').data.features.map(({ id }) => id), ['project:approved']);
  assert.deepEqual(catalog.getViewModel().projects.map(({ id }) => id), ['project:approved']);
  update('proposed');
  assert.deepEqual(map.getSource('project-points').data.features.map(({ id }) => id), ['project:proposed']);
  update('all');
  assert.deepEqual(map.getSource('project-points').data.features.map(({ id }) => id), ['project:approved', 'project:proposed']);
  catalog.destroy();
});

test('polygon and multipolygon vacancy imports draw with MapLibre-valid polygon filters', async () => {
  const polygon = [[[-74.18, 40.72], [-74.17, 40.72], [-74.17, 40.73], [-74.18, 40.73], [-74.18, 40.72]]];
  const imported = await importFile('vacancies', {
    name: 'vacancies.geojson', type: 'application/geo+json',
    text: async () => JSON.stringify({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: { type: 'Polygon', coordinates: polygon }, properties: { site_id: 'lot-1', municipality: 'Newark', address: 'Lot 1', status: 'vacant_land', status_as_of: '2026-01-01', source_url: 'https://example.org/lot-1' } },
        { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [polygon] }, properties: { site_id: 'lot-2', municipality: 'Newark', address: 'Lot 2', status: 'vacant_land', status_as_of: '2026-01-01', source_url: 'https://example.org/lot-2' } },
      ],
    }),
  });
  const map = new FakeMap();
  const store = { getState: () => ({ visible: { projects: true, vacancies: true }, imports: { projects: [], vacancies: imported.value.records } }), dispatch() {}, subscribe: () => () => {} };
  const catalog = mountCatalog(map, store.getState().imports, store);

  const layers = ['vacancy-fill', 'vacancy-line'].map((id) => map.getLayer(id));
  assert.ok(layers.every(Boolean));
  assert.deepEqual(layers.map((layer) => layer.filter), [
    ['==', '$type', 'Polygon'],
    ['==', '$type', 'Polygon'],
  ]);
  assert.deepEqual(map.getSource('vacancy-sites').data.features.map(({ geometry }) => geometry.type), ['Polygon', 'MultiPolygon']);
  const styleErrors = validateStyleMin({
    version: 8,
    sources: { 'vacancy-sites': { type: 'geojson', data: map.getSource('vacancy-sites').data } },
    layers,
  }, latest);
  assert.deepEqual(styleErrors, []);

  catalog.destroy();
});

test('bundled projects show without an import, honor the status filter, and yield to an import with the same ID', () => {
  const map = new FakeMap();
  const point = (lng) => ({ type: 'Point', coordinates: [lng, 40.73] });
  const bundled = [
    { id: 'project:ordinance-a', kind: 'project', title: 'Ordinance A', status: 'approved', geometry: point(-74.17), raw: {} },
    { id: 'project:ordinance-b', kind: 'project', title: 'Ordinance B', status: 'approved', geometry: point(-74.18), raw: {} },
  ];
  let state = { visible: { projects: true, vacancies: true }, projectStatus: 'all', imports: { projects: [], vacancies: [] } };
  const listeners = new Set();
  const store = { getState: () => state, dispatch() {}, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  const update = (next) => { state = { ...state, ...next }; for (const listener of listeners) listener(state); };
  const ids = () => map.getSource('project-points').data.features.map(({ id }) => id);
  const catalog = mountCatalog(map, state.imports, store, { projects: bundled });
  assert.deepEqual(ids(), ['project:ordinance-a', 'project:ordinance-b']);
  assert.equal(catalog.getViewModel().projectEmptyMessage, '');
  update({ projectStatus: 'completed' });
  assert.deepEqual(ids(), []);
  assert.equal(catalog.getViewModel().projectEmptyMessage, 'No projects match this status.');
  const replacement = { ...bundled[1], title: 'Imported B', status: 'completed' };
  update({ projectStatus: 'all', imports: { projects: [replacement], vacancies: [] } });
  assert.deepEqual(ids(), ['project:ordinance-a', 'project:ordinance-b']);
  assert.equal(map.getSource('project-points').data.features[1].properties.title, 'Imported B');
  catalog.destroy();
});
