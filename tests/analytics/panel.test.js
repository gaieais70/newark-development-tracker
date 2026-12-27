import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { normalizeCensus, normalizeRent } from '../../src/core/data/index.js';
import { mountAnalytics } from '../../src/features/analytics/panel.js';

const polygon = { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.8], [-74.2, 40.7]]] };
const censusRows = [
  { tract: '000100', year: 2010, median_hh_income: null, median_gross_rent: 346, total_pop: 1100, total_occupied: 400, renter_occupied: 200 },
  { tract: '000100', year: 2019, median_hh_income: 43000, median_gross_rent: 980, total_pop: 1200, total_occupied: 420, renter_occupied: 220 },
  { tract: '000100', year: 2022, median_hh_income: 51000, median_gross_rent: 1200, total_pop: 1300, total_occupied: 440, renter_occupied: 240 },
  { tract: '000100', year: 2023, median_hh_income: 54000, median_gross_rent: 3501, total_pop: 1400, total_occupied: 450, renter_occupied: 250 },
  { tract: '000200', year: 2023, median_hh_income: 40000, median_gross_rent: 346, total_pop: 900, total_occupied: 300, renter_occupied: 150 },
  { tract: '009999', year: 2023, median_hh_income: 50000, median_gross_rent: 1100, total_pop: 10, total_occupied: 5, renter_occupied: 2 },
];

function makeCensus(rows = censusRows) {
  return normalizeCensus({ type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: polygon, properties: { TRACT: '000100', GEOID: '34013000100' } },
    { type: 'Feature', geometry: polygon, properties: { TRACT: '000200', GEOID: '34013000200' } },
  ] }, rows).value;
}

function makeRent(count = 134) {
  const source = [];
  const start = new Date(Date.UTC(2015, 0, 1));
  for (let index = 0; index < count; index += 1) {
    const month = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + index + 1, 0));
    source.push({ date: month.toISOString().slice(0, 10), value: 1000 + index });
  }
  return normalizeRent(source).value;
}

class FakeMap {
  sources = new Map();
  layers = new Map();
  handlers = new Map();
  addSource(id, source) { this.sources.set(id, { ...source, setData(data) { this.data = data; } }); }
  getSource(id) { return this.sources.get(id); }
  addLayer(layer, beforeId) { this.layers.set(layer.id, { ...layer, beforeId }); }
  getLayer(id) { return this.layers.get(id); }
  removeLayer(id) { this.layers.delete(id); }
  removeSource(id) { this.sources.delete(id); }
  setLayoutProperty(id, key, value) { this.layers.get(id).layout[key] = value; }
  setPaintProperty(id, key, value) { this.layers.get(id).paint[key] = value; }
  on(event, layer, handler) { this.handlers.set(`${event}:${layer}`, handler); }
  off(event, layer) { this.handlers.delete(`${event}:${layer}`); }
  fire(event, layer, payload) { this.handlers.get(`${event}:${layer}`)?.(payload); }
}

const state = (censusView = { metric: 'median_hh_income', year: 2023 }) => ({
  visible: { census: true }, selectedId: 'tract:34013000100', censusView,
});

function makeStore(initial) {
  let current = initial;
  const listeners = new Set();
  const actions = [];
  return {
    actions,
    getState: () => current,
    dispatch(action) { actions.push(action); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    setState(next) { current = next; for (const listener of listeners) listener(); },
  };
}

test('panel consumes normalized census FeatureCollection and shows honest tract and rent histories', () => {
  const dom = new JSDOM('<div id="panel"></div>');
  const container = dom.window.document.querySelector('#panel');
  const map = new FakeMap();
  const store = makeStore(state());
  const panel = mountAnalytics({ map, container, census: makeCensus(), rent: makeRent(), store });

  assert.equal(container.querySelectorAll('[data-census-history] tbody tr').length, 4);
  assert.equal(container.querySelectorAll('[data-rent-history] tbody tr').length, 134);
  assert.match(container.textContent, /Essex County census tracts/);
  assert.match(container.textContent, /source release and tract vintage metadata unavailable/i);
  assert.match(container.textContent, /no tract-vintage crosswalk is available/i);
  assert.match(container.textContent, /1 historical tract key has no mapped polygon/i);
  assert.match(container.textContent, /geography and units unverified/i);
  assert.doesNotMatch(container.textContent, /Newark population|area median/i);
  assert.ok(container.querySelector('[data-rent-history] tr[data-month="2024-02"]')?.textContent.includes('2024-02-29'));
  assert.equal(container.querySelector('[data-census-history] tr[data-year="2010"] td[data-metric="median_hh_income"]')?.textContent, '—');
  assert.equal(panel.getViewModel().selectedTract.series.length, 4);
  const exportButton = container.querySelector('button[data-export-kind="analytics"][data-export-format="csv"]');
  assert.ok(exportButton);
  assert.equal(exportButton.disabled, false);
  assert.equal(panel.getExportData().selectedTract.tract, '000100');
  assert.equal(panel.getExportData().rent.length, 134);
  assert.equal(map.getSource('analytics-tracts').data.features.length, 2);
  panel.destroy();
  dom.window.close();
});

test('tract click dispatches canonical selection and destroy removes the click listener', () => {
  const dom = new JSDOM('<div id="panel"></div>');
  const map = new FakeMap();
  const store = makeStore(state());
  const panel = mountAnalytics({ map, container: dom.window.document.querySelector('#panel'), census: makeCensus(), rent: null, store });
  assert.ok(dom.window.document.querySelector('[data-census-history]'));
  assert.match(dom.window.document.querySelector('.analytics-error').textContent, /Rent series unavailable/);
  map.fire('click', 'analytics-tract-fill', { features: [{ properties: { appId: 'tract:34013000100' } }] });
  assert.deepEqual(store.actions, [{ type: 'SELECT', id: 'tract:34013000100' }]);
  panel.destroy();
  assert.equal(map.handlers.size, 0);
  assert.equal(map.getLayer('analytics-tract-fill'), undefined);
  assert.equal(map.getSource('analytics-tracts'), undefined);
  dom.window.close();
});

test('analytics export remains disabled when no tract or rent rows exist', () => {
  const dom = new JSDOM('<div id="panel"></div>');
  const container = dom.window.document.querySelector('#panel');
  const panel = mountAnalytics({ map: new FakeMap(), container, census: null, rent: [], store: makeStore(state()) });
  assert.equal(container.querySelector('[data-export-kind="analytics"]').disabled, true);
  panel.destroy();
  assert.equal(container.children.length, 0);
  dom.window.close();
});

test('rent history remains visible when the optional census source is unavailable', () => {
  const dom = new JSDOM('<div id="panel"></div>');
  const container = dom.window.document.querySelector('#panel');
  const panel = mountAnalytics({ map: new FakeMap(), container, census: null, rent: makeRent(3), store: makeStore(state()) });
  assert.match(container.textContent, /Census tract data unavailable/);
  assert.equal(container.querySelectorAll('[data-rent-history] tbody tr').length, 3);
  assert.doesNotMatch(container.textContent, /Rent series unavailable/);
  panel.destroy();
  dom.window.close();
});

test('rent choropleth and legend use the supplied rent domain with explicit units', () => {
  const dom = new JSDOM('<div id="panel"></div>');
  const container = dom.window.document.querySelector('#panel');
  const map = new FakeMap();
  const panel = mountAnalytics({ map, container, census: makeCensus(), rent: null,
    store: makeStore(state({ metric: 'median_gross_rent', year: 2023 })) });
  const expression = JSON.stringify(map.getLayer('analytics-tract-fill').paint['fill-color']);
  assert.match(expression, /346/);
  assert.match(expression, /3501/);
  const legend = container.querySelector('[data-census-legend]');
  assert.match(legend.textContent, /USD/);
  assert.match(legend.textContent, /346/);
  assert.match(legend.textContent, /3,501/);
  panel.destroy();
  dom.window.close();
});

test('panel keeps its DOM and tract overlay data when only unrelated state changes', () => {
  const dom = new JSDOM('<div id="panel"></div>');
  const container = dom.window.document.querySelector('#panel');
  const map = new FakeMap();
  const store = makeStore(state());
  const panel = mountAnalytics({ map, container, census: makeCensus(), rent: makeRent(), store });
  const table = container.querySelector('[data-rent-history]');
  const source = map.getSource('analytics-tracts');
  let uploads = 0;
  const setData = source.setData;
  source.setData = function counted(data) { uploads += 1; return setData.call(this, data); };
  store.setState({ ...state(), viewBounds: { west: -74.3, south: 40.6, east: -74.1, north: 40.8 } });
  assert.equal(container.querySelector('[data-rent-history]'), table, 'camera moves retain the rendered tables');
  assert.equal(uploads, 0);
  store.setState(state({ metric: 'total_pop', year: 2023 }));
  assert.notEqual(container.querySelector('[data-rent-history]'), table);
  assert.equal(uploads, 1);
  panel.destroy();
});
