import test from 'node:test';
import assert from 'node:assert/strict';
import { mountPermits } from '../../src/features/permits/overlay.js';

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

const record = (id, permitNo, date, type = 'New') => ({
  id, kind: 'permit', title: '<img src=x onerror=alert(1)>', permitNo, type, date,
  coordinates: [-74.17, 40.73], address: '<script>alert(1)</script>', owner: null,
  constructionCost: null, fee: null, sqft: null, ward: null, sourceUrl: null, asOf: null, raw: {},
});

test('permit overlay updates filtered GeoJSON and dispatches unique record ID on click', () => {
  const map = new FakeMap();
  const actions = [];
  const rows = [record('permit:a', 'same', '2026-01-23'), record('permit:b', 'same', '2026-01-30')];
  const overlay = mountPermits(map, { records: rows, geojson: { type: 'FeatureCollection', features: [] }, latestDate: '2026-01-30' }, {
    getState: () => ({ visible: { permits: true }, permitFilter: { type: 'New', from: '2026-01-23', to: '2026-01-30' } }),
    dispatch: (action) => actions.push(action), subscribe: () => () => {},
  });
  assert.deepEqual(map.getSource('permit-points').data.features.map(({ id }) => id), ['permit:a', 'permit:b']);
  assert.deepEqual(map.getLayer('permit-circles').paint['circle-color'].slice(0, 2), ['match', ['get', 'permitType']]);
  map.handlers.get('click:permit-circles')({ features: [{ properties: { appId: 'permit:b' } }] });
  assert.deepEqual(actions, [{ type: 'SELECT', id: 'permit:b' }]);
  overlay.setState({ ...{ visible: { permits: false }, permitFilter: { type: 'All', from: null, to: null } } });
  assert.equal(map.layers.get('permit-circles').layout.visibility, 'none');
  overlay.destroy();
  assert.equal(map.layers.has('permit-circles'), false);
  assert.equal(map.sources.has('permit-points'), false);
  assert.equal(map.handlers.size, 0);
});

test('invalid filter reports error and keeps the existing source valid', () => {
  const map = new FakeMap();
  const overlay = mountPermits(map, { records: [record('permit:a', 'same', '2026-01-23')], geojson: { type: 'FeatureCollection', features: [] }, latestDate: '2026-01-23' }, {
    getState: () => ({ visible: { permits: true }, permitFilter: { type: 'All', from: '2026-02-01', to: '2026-01-23' } }),
    dispatch() {}, subscribe: () => () => {},
  });
  assert.deepEqual(map.getSource('permit-points').data, { type: 'FeatureCollection', features: [] });
  assert.equal(overlay.getViewModel().error, 'From date must be on or before To date.');
  overlay.destroy();
});

test('permit overlay skips re-filtering and re-uploading when only unrelated state changes', () => {
  const map = new FakeMap();
  const rows = [record('permit:a', 'a', '2026-01-23')];
  const filter = { type: 'All', from: null, to: null };
  const overlay = mountPermits(map, { records: rows, geojson: { type: 'FeatureCollection', features: [] }, latestDate: '2026-01-23' }, {
    getState: () => ({ visible: { permits: true }, permitFilter: filter }), dispatch() {}, subscribe: () => () => {},
  });
  const source = map.getSource('permit-points');
  let uploads = 0;
  const setData = source.setData;
  source.setData = function counted(data) { uploads += 1; return setData.call(this, data); };
  overlay.setState({ visible: { permits: true }, permitFilter: { ...filter }, viewBounds: { west: -74.3 } });
  assert.equal(uploads, 0, 'a camera move does not re-upload permit points');
  overlay.setState({ visible: { permits: true }, permitFilter: { type: 'New', from: null, to: null } });
  assert.equal(uploads, 1, 'a filter change re-uploads');
  overlay.destroy();
});
