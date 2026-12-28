import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { startApp } from '../../src/app/main.js';
import { initialState } from '../../src/app/store.js';
import { createMapView } from '../../src/features/map/map-view.js';
import { mountDesk } from '../../src/features/desk/desk.js';
import { mapLibreStub, createMapStub } from '../map/map-stub.js';
import { readRegional } from './regional-files.js';

const empty = { type: 'FeatureCollection', features: [] };
const view = () => ({ setState() {}, destroy() {}, getExportData: () => ({}), setExportStatus() {} });

async function start({ lookupSite, nearbySales, findLots, loadRegional = readRegional, href = 'http://localhost/' } = {}) {
  const dom = new JSDOM('<main id="app"></main>', { url: href });
  const { document } = dom.window;
  const root = document.getElementById('app');
  const map = createMapStub();
  map.flyTo = (options) => { map.lastFlyTo = options; };
  map.fitBounds = (bounds) => { map.lastFitBounds = bounds; };
  map.resize = () => {};
  const canvas = document.createElement('canvas');
  map.getCanvas = () => canvas;
  map.queryRenderedFeatures = () => map.rendered ?? [];
  const downloads = [];
  dom.window.URL.createObjectURL = (blob) => { downloads.push(blob); return 'blob:test'; };
  dom.window.URL.revokeObjectURL = () => {};
  const app = await startApp({ root, deps: {
    initialState, loadJson: async (name) => { throw new Error(`${name} not used here`); },
    normalizeBoundary() {}, normalizeZone() {}, normalizePermits() {}, normalizeCensus() {}, normalizeRent() {}, normalizeBuildings() {},
    createMapView: (options) => createMapView({ ...options, maplibreglImpl: mapLibreStub(map) }),
    mountZones: view, mountPermits: view, mountCatalog: view, mountAnalytics: view, loadRegional, mountDesk, lookupSite, nearbySales, findLots } });
  const $ = (selector) => root.querySelector(selector);
  const click = (selector) => { assert.ok($(selector), `${selector} exists`); $(selector).dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); };
  const input = (selector, value, type = 'input') => { $(selector).value = value; $(selector).dispatchEvent(new dom.window.Event(type, { bubbles: true })); };
  const clickMap = (lng, lat) => map.emit('click', { point: { x: 1, y: 1 }, lngLat: { lng, lat } });
  return { dom, document, root, map, app, $, click, input, clickMap, downloads };
}
const panel = (name) => `[data-desk-panel="${name}"]:is(section)`;

test('picking a point opens the site screen, ignores records underneath, and carries the town into the model', async () => {
  const { app, map, $, click, clickMap, root } = await start();
  try {
    const project = [...app.getRegistry().keys()].find((id) => id.startsWith('regional:'));
    map.rendered = [{ properties: { appId: project, kind: 'project' } }];
    click('[data-desk-tool="screen"]');
    clickMap(-74.0431, 40.7178);
    assert.equal(app.store.getState().selectedId, null, 'the record under the pin is not selected');
    assert.equal($(panel('screen')).hidden, false);
    assert.match($(panel('screen')).textContent, /Site in Jersey City/);
    assert.match($(panel('screen')).textContent, /Opportunity Zone, 2018 list\s*Not mapped here: confirm/);
    assert.deepEqual(map.getSource('desk-pin').data.features[0].geometry.coordinates, [-74.0431, 40.7178]);
    click('[data-desk-action="model-site"]');
    assert.equal($(panel('screen')).hidden, true);
    assert.equal($('[data-desk-town]').value, 'jersey-city');
    assert.equal($('[data-desk-input="effectiveTaxPct"]').value, '1.847');
    assert.match($(panel('feasibility')).textContent, /Yield on cost, conventional tax/);
    clickMap(-74.0431, 40.7178);
    assert.equal(app.store.getState().selectedId, project, 'normal selection resumes after picking');
    assert.equal(root.dataset.deskPanel, undefined, 'selecting a record closes the open panel');
  } finally { app.destroy(); }
});

test('coordinates are read as latitude then longitude, and bad input is refused', async () => {
  const { app, $, map, input, dom } = await start();
  try {
    const go = async () => { $('.desk-address').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })); await new Promise((resolve) => setTimeout(resolve, 0)); };
    input('[data-desk-address]', '91');
    await go();
    assert.match($('[data-desk-address-status]').textContent, /Enter a street address and town/);
    input('[data-desk-address]', '40.7440, -74.0324');
    await go();
    assert.match($(panel('screen')).textContent, /Site in Hoboken/);
    assert.deepEqual(map.transitions.at(-1).center, [-74.0324, 40.744]);
    input('[data-desk-address]', '40.7484 -73.9857');
    await go();
    assert.match($(panel('screen')).textContent, /Outside the covered area/);
  } finally { app.destroy(); }
});

test('the model recalculates, explains invalid input, compares, and downloads', async () => {
  const { app, $, click, input, downloads } = await start();
  try {
    click('[data-desk-tool="feasibility"]');
    const units = () => $('.desk-headline dd').textContent;
    const before = units();
    input('[data-desk-input="stories"]', '12');
    assert.notEqual(units(), before);
    click('[data-desk-action="baseline"]');
    assert.match($('.desk-headlines').textContent, /saved/);
    input('[data-desk-input="stories"]', '');
    assert.match($('.desk-results').textContent, /Fix 1 input/);
    assert.equal($('[data-desk-input="stories"]').getAttribute('aria-invalid'), 'true');
    click('[data-desk-action="model-csv"]');
    assert.equal(downloads.length, 0);
    input('[data-desk-input="stories"]', '6');
    click('[data-desk-action="model-csv"]');
    assert.equal(downloads.length, 1);
  } finally { app.destroy(); }
});

test('town comparison and pipeline sort, filter, and lead back to the map', async () => {
  const { app, $, click, input, map, root } = await start();
  try {
    click('[data-desk-tool="municipalities"]');
    assert.equal(root.querySelectorAll(`${panel('municipalities')} tbody tr`).length, 13);
    assert.match($(`${panel('municipalities')} tbody th`).textContent, /Hoboken/, 'lowest effective rate first');
    click('[data-desk-profile="secaucus"]');
    assert.match($('.desk-profile').textContent, /Secaucus, Hudson County/);
    click('[data-desk-tool="pipeline"]');
    assert.equal($(panel('municipalities')).hidden, true);
    input('[data-desk-filter="municipality"]', 'jersey-city', 'change');
    const rows = [...root.querySelectorAll(`${panel('pipeline')} tbody tr`)];
    assert.ok(rows.length > 3 && rows.every((row) => /Jersey City/.test(row.textContent)));
    const id = rows[0].querySelector('[data-desk-record]').dataset.deskRecord;
    rows[0].querySelector('[data-desk-record]').click();
    assert.equal(app.store.getState().selectedId, id);
    assert.equal(map.lastFlyTo.zoom, 16);
    assert.ok($('#details-panel [data-desk-point]'));
    click('#details-panel [data-desk-point]');
    assert.match($(panel('screen')).textContent, /Site in Jersey City/);
  } finally { app.destroy(); }
});

test('regional projects are searchable and listed as a source', async () => {
  const { app, $, input, root } = await start();
  try {
    input('[data-search-input]', 'Harborside');
    assert.ok(root.querySelectorAll('button[data-search-result^="regional:"]').length >= 2);
    assert.match($('[data-source-panel-host]').textContent, /Regional project pipeline/);
  } finally { app.destroy(); }
});

test('Escape stops picking and closes panels, and destroy removes everything', async () => {
  const { app, dom, document, map, $, click, clickMap, root } = await start();
  const escape = () => document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
  click('[data-desk-tool="screen"]');
  escape();
  clickMap(-74.0431, 40.7178);
  assert.equal($(panel('screen')).hidden, true);
  click('[data-desk-tool="pipeline"]');
  escape();
  assert.equal($(panel('pipeline')).hidden, true);
  app.destroy();
  assert.equal(root.querySelector('[data-desk-tool]'), null);
  assert.equal(map.mutationsAfterRemove, 0);
});

test('the app opens on the region, honors a shared view, and works without the regional files', async () => {
  const regional = await start();
  assert.deepEqual(regional.map.lastFitBounds, [[-74.255, 40.665], [-73.985, 40.815]]);
  regional.app.destroy();
  const shared = await start({ href: 'http://localhost/?nv=1&bbox=-74.2,40.7,-74.1,40.8' });
  assert.deepEqual(shared.map.lastFitBounds, [[-74.2, 40.7], [-74.1, 40.8]]);
  shared.app.destroy();
  const without = await start({ loadRegional: async () => { throw new Error('offline'); } });
  assert.equal(without.$('[data-desk-tool]'), null);
  assert.match(without.$('#app-status').textContent, /list of large projects are unavailable: offline/);
  without.app.destroy();
});

test('live lot results fill the screen and the model, and a stale answer is dropped', async () => {
  const pending = [];
  const { app, $, map, click, input, dom } = await start({ lookupSite: (point) => new Promise((resolve) => pending.push({ point, resolve })) });
  const go = async (value) => { input('[data-desk-address]', value); $('.desk-address').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })); await new Promise((resolve) => setTimeout(resolve, 0)); };
  const none = { ok: true, value: [] };
  const answer = (parcel) => ({ parcel: { ok: true, value: parcel }, lotTested: Boolean(parcel), uez: { ok: true, value: true }, flood: { ok: false, note: 'HTTP 503' }, contaminated: none });
  const lot = { block: '7', lot: '1', lotSqft: 12000, lastTax: 8100, recordCount: 1, rings: [[[-74, 40.7], [-74.1, 40.7], [-74, 40.7]]] };
  try {
    await go('40.7178, -74.0431');
    await go('40.7440, -74.0324');
    assert.match($(panel('screen')).textContent, /Checking state and city map services/);
    pending[1].resolve(answer(lot));
    pending[0].resolve(answer({ ...lot, block: '999' }));
    await new Promise((resolve) => setTimeout(resolve));
    const shown = $('[data-desk-live="ready"]').textContent;
    assert.match(shown, /Block 7, Lot 1/);
    assert.match(shown, /Not checked: the service did not answer \(HTTP 503\)/);
    assert.match($('[data-desk-row="uez"] dd').textContent, /Yes/);
    assert.equal(map.getSource('desk-lot').data.features.length, 1);
    click('[data-desk-action="model-site"]');
    assert.deepEqual([$('[data-desk-input="lotSqft"]').value, $('[data-desk-input="priorTaxes"]').value], ['12000', '8100']);
    await go('40.7178, -74.0431');
    pending[2].resolve(answer(null));
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(map.getSource('desk-lot').data.features.length, 0);
    click('[data-desk-action="model-site"]');
    assert.equal($('[data-desk-input="lotSqft"]').value, '25000', 'the previous lot does not carry over');
  } finally { app.destroy(); }
});

test('clicked lots combine into one site that carries into the model', async () => {
  const none = { ok: true, value: [] };
  const square = (lon) => [[[lon, 40.7178], [lon + 0.0001, 40.7178], [lon + 0.0001, 40.7181], [lon, 40.7181], [lon, 40.7178]]];
  const answers = [];
  const answer = (lot, extra = {}) => ({ parcel: { ok: true, value: lot && { block: '7', propertyClass: '1', recordCount: 1, assessed: 1000, ...lot } }, lotTested: true, uez: { ok: true, value: true }, contaminated: none, ...extra });
  const { app, $, map, click, clickMap, document, dom } = await start({ lookupSite: async () => answers.shift() });
  const add = async (reply, point = [-74.043, 40.7179]) => { answers.push(reply); clickMap(...point); await new Promise((resolve) => setTimeout(resolve)); };
  const shown = () => $(panel('screen')).textContent;
  try {
    click('[data-desk-tool="screen"]');
    await add(answer({ lot: '1', lotSqft: 5000, lastTax: 3000, rings: square(-74.0431) }));
    click('[data-desk-action="add-lots"]');
    await add(answer({ lot: '2', lotSqft: 6000, lastTax: 4000, rings: square(-74.043) }, { deedNotice: { ok: true, value: ['Old Works'] } }));
    assert.match(shown(), /Combined site: 2 lots/);
    assert.match(shown(), /11,000 sq ft/);
    assert.match(shown(), /every lot shares a boundary/);
    assert.equal(map.getSource('desk-lot').data.features[0].geometry.coordinates.length, 2);
    assert.deepEqual(map.getSource('desk-pin').data.features[0].geometry.coordinates, [-74.043, 40.7179], 'the site keeps its first point');

    await add(answer({ lot: '2', lotSqft: 6000 }));
    assert.match(shown(), /Lot 2 is already in the site/);
    await add(answer(null));
    assert.match(shown(), /no lot at that point/);
    await add({ parcel: { ok: false, note: 'HTTP 503' } });
    assert.match(shown(), /did not answer \(HTTP 503\)/);
    clickMap(-74.0324, 40.744);
    assert.match(shown(), /outside Jersey City/);
    assert.match(shown(), /Combined site: 2 lots/);

    await add(answer({ lot: '3', lotSqft: 1000, lastTax: null, rings: square(-74.05) }));
    assert.match(shown(), /2 separate pieces/);
    click('[data-desk-action="model-site"]');
    assert.equal($('[data-desk-input="lotSqft"]').value, '12000');
    assert.equal($('[data-desk-input="priorTaxes"]').value, '50000', 'an incomplete tax total is not used');
    assert.match($('[data-desk-site-label]').textContent, /no figure for Block 7, Lot 3.*separate pieces/);

    click('[data-desk-remove-lot="2"]');
    click('[data-desk-action="model-site"]');
    assert.deepEqual([$('[data-desk-input="lotSqft"]').value, $('[data-desk-input="priorTaxes"]').value], ['11000', '7000']);
    click('[data-desk-remove-lot="1"]');
    assert.match(shown(), /Lot record and constraints/);

    click('[data-desk-action="add-lots"]');
    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
    assert.equal($('[data-desk-action="add-lots"]').getAttribute('aria-pressed'), 'false');
    assert.equal($(panel('screen')).hidden, true, 'the model replaced the screen');
  } finally { app.destroy(); }
});

const linkLot = (lot, lotSqft) => ({ parcel: { ok: true, value: { block: '7', lot, propertyClass: '1', recordCount: 1, lotSqft, lastTax: 10, rings: null } }, lotTested: false, uez: { ok: true, value: true } });
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

test('a linked site reopens with its lots, survives view changes, and keeps the link when a lot fails', async () => {
  const href = 'http://localhost/?site=40.717800,-74.043100;40.717900,-74.043000';
  const seen = [];
  const good = await start({ href, lookupSite: async (point) => { seen.push(point); return linkLot(String(seen.length), 5000); } });
  try {
    await settle();
    assert.deepEqual(seen, [[-74.0431, 40.7178], [-74.043, 40.7179]]);
    assert.match(good.$(panel('screen')).textContent, /Combined site: 2 lots/);
    good.app.store.dispatch({ type: 'SET_LAYER', layer: 'permits', visible: false });
    await settle();
    assert.equal(new URL(good.dom.window.location.href).searchParams.get('site'), '40.717800,-74.043100;40.717900,-74.043000');
    assert.equal(new URL(good.dom.window.location.href).searchParams.get('nv'), '1');
    good.click('[data-desk-remove-lot="1"]');
    assert.equal(new URL(good.dom.window.location.href).searchParams.get('site'), '40.717800,-74.043100');
    good.dom.window.history.replaceState({}, '', '/?nv=1&site=40.700000,-74.000000');
    good.dom.window.dispatchEvent(new good.dom.window.PopStateEvent('popstate'));
    assert.equal(new URL(good.dom.window.location.href).searchParams.get('site'), '40.717800,-74.043100', 'Back does not leave another site in the address');
  } finally { good.app.destroy(); }
  let calls = 0;
  const bad = await start({ href, lookupSite: async () => ((calls += 1) === 1 ? linkLot('1', 5000) : { parcel: { ok: false, note: 'HTTP 503' } }) });
  try {
    await settle();
    assert.match(bad.$(panel('screen')).textContent, /1 of 2 linked lots could not be read/);
    assert.equal(new URL(bad.dom.window.location.href).searchParams.get('site').split(';').length, 2);
  } finally { bad.app.destroy(); }
  const broken = await start({ href: 'http://localhost/?site=<b>' });
  assert.equal(broken.$(panel('screen')).hidden, true);
  broken.app.destroy();
});

test('nearby sales price the site and fill the land price for that site only', async () => {
  const sales = Array.from({ length: 5 }, (_, index) => ({ group: 'vacant', price: 1, date: '2024-01-0' + (index + 1), lotCount: 1, address: null, classLabel: 'Vacant land', sqft: 1, perSqft: 100 + index * 10, meters: 100 }));
  let fail = false;
  const { app, $, click, clickMap } = await start({ lookupSite: async () => linkLot('1', 5000), nearbySales: async () => { if (fail) throw new Error('HTTP 500'); return { sales, truncated: false, since: 2021 }; } });
  try {
    click('[data-desk-tool="screen"]'); clickMap(-74.0431, 40.7178); await settle();
    assert.match($('[data-desk-sales]').textContent, /Median \$120 per sq ft of land, middle half \$110 to \$130, 5 sales/);
    assert.match($('[data-desk-sales]').textContent, /\$550,000 to \$650,000/);
    click('[data-desk-land-price]');
    assert.equal($('[data-desk-input="landCost"]').value, '600000');
    assert.match($('[data-desk-site-label]').textContent, /^Land price: median of nearby sales \(vacant land, 5 sales\)/);
    fail = true;
    click('[data-desk-tool="screen"]'); clickMap(-74.0431, 40.7178); await settle();
    assert.match($('[data-desk-sales]').textContent, /Not checked: the service did not answer \(HTTP 500\)/);
    click('[data-desk-action="model-site"]');
    assert.equal($('[data-desk-input="landCost"]').value, '4000000', 'the earlier price does not carry over');
  } finally { app.destroy(); }
});

test('a search result opens from the table or its dot, saves to the shortlist, and reopens with its model', async () => {
  const point = [-74.0431, 40.7178];
  const found = { point, town: 'jersey-city', block: '7', lot: '1', address: '1 MAIN', type: 'vacant', sqft: 5000, assessed: 9, station: 'Grove Street', minutes: 3, zone: null, inFlood: false };
  let asked;
  const { app, $, map, click, input, dom, root } = await start({ lookupSite: async () => ({ ...linkLot('1', 5000), zoning: { ok: true, value: { zone: 'R-1', setAside: 10 } } }), findLots: async (filters) => { asked = filters; return { rows: [found], truncated: false, floodNote: null }; } });
  const text = (name) => $(panel(name)).textContent;
  try {
    click('[data-desk-tool="find"]');
    $('[data-desk-panel="find"]:is(section) form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    assert.deepEqual([asked.minSqft, asked.maxWalk, asked.types.join()], [10000, 10, 'vacant,underbuilt']);
    assert.match(text('find'), /1 MAIN.*Block 7, Lot 1.*Jersey City/);
    click('[data-desk-panel="find"]:is(section) [data-desk-action="close"]');
    const project = [...app.getRegistry().keys()].find((id) => id.startsWith('regional:'));
    map.rendered = [{ properties: { appId: project, kind: 'project' } }, { layer: { id: 'desk-find' }, properties: {}, geometry: { coordinates: point } }];
    map.emit('click', { point: { x: 1, y: 1 }, lngLat: { lng: 0, lat: 0 } });
    await settle();
    assert.equal(app.store.getState().selectedId, null, 'the dot wins over the record underneath');
    assert.match(text('screen'), /Site in Jersey City/);
    click('[data-desk-action="model-site"]');
    assert.equal($('[data-desk-input="affordablePct"]').value, '10', 'the tract share replaces the city-wide 15%');
    assert.match(text('feasibility'), /10% set-aside for this census tract/);
    input('[data-desk-input="rentPsf"]', '4.25');
    click(`${panel('feasibility')} [data-desk-action="save-site"]`);
    assert.match(text('feasibility'), /Saved Block 7, Lot 1/);
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.match(new URL(dom.window.location.href).searchParams.get('m'), /town:jersey-city.*rentPsf:4.25/);
    click('[data-desk-action="back-to-site"]');
    assert.equal($(panel('screen')).hidden, false);
    input('[data-desk-input="rentPsf"]', '9');
    click('[data-desk-tool="shortlist"]');
    assert.match(text('shortlist'), /Block 7, Lot 1.*5,000/);
    click('[data-shortlist-open]');
    await settle();
    assert.equal($('[data-desk-input="rentPsf"]').value, '4.25');
    click('[data-desk-tool="shortlist"]');
    click('[data-shortlist-remove]');
    assert.match(text('shortlist'), /No saved sites yet/);
    assert.equal(root.querySelectorAll('[data-shortlist-open]').length, 0);
  } finally { app.destroy(); }
});
