import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createStore, initialState } from '../../src/app/store.js';

let viewUrl;
try {
  viewUrl = await import('../../src/app/view-url.js');
} catch {
  viewUrl = {};
}

const defaults = structuredClone(initialState);
const availableYears = [2021, 2022, 2023];
const params = (pairs) => new URLSearchParams([['nv', '1'], ...pairs]).toString();
const sampleState = () => ({
  ...structuredClone(initialState),
  renderer: 'isometric',
  basemap: 'satellite',
  mapPitch3d: true,
  visible: { ...structuredClone(initialState.visible), oz: false, municipalities: true },
  permitFilter: { type: 'Alteration', from: '2025-02-28', to: '2025-03-01' },
  projectStatus: 'approved',
  censusView: { metric: 'median_gross_rent', year: 2023 },
  viewBounds: { west: -74.2, south: 40.7, east: -74.1, north: 40.8 },
  selectedId: 'permit:private-selected',
  searchQuery: 'private search',
  imports: { projects: [{ id: 'project:private', raw: 'private import' }] },
});

function requireMethod(t, name) {
  if (typeof viewUrl[name] !== 'function') {
    t.skip(`${name} is not implemented yet`);
    return null;
  }
  return viewUrl[name];
}

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

function trackedWindow(url = 'https://example.test/tracker?foreign=secret#private') {
  const dom = new JSDOM('', { url });
  const window = dom.window;
  const originalPush = window.history.pushState.bind(window.history);
  const originalReplace = window.history.replaceState.bind(window.history);
  const writes = { pushes: [], replacements: [] };
  window.history.pushState = (state, title, nextUrl) => {
    writes.pushes.push(String(nextUrl));
    return originalPush(state, title, nextUrl);
  };
  window.history.replaceState = (state, title, nextUrl) => {
    writes.replacements.push(String(nextUrl));
    return originalReplace(state, title, nextUrl);
  };
  return { dom, window, writes };
}

test('view URL module exports the codec, store applier, and history binder', () => {
  for (const name of ['parseViewUrl', 'serializeViewUrl', 'applyViewState', 'bindViewHistory']) {
    assert.equal(typeof viewUrl[name], 'function', `${name} should be exported`);
  }
});

test('serializes and parses the complete shareable view in canonical parameter order', (t) => {
  const serialize = requireMethod(t, 'serializeViewUrl');
  const parse = requireMethod(t, 'parseViewUrl');
  if (!serialize || !parse) return;
  const result = serialize('https://example.test/tracker?token=private#secret', sampleState(), { defaults, availableYears });
  assert.deepEqual(result.issues, []);
  const url = new URL(result.url);
  assert.equal(url.origin + url.pathname, 'https://example.test/tracker');
  assert.equal(url.hash, '');
  assert.equal(url.searchParams.has('token'), false);
  assert.deepEqual([...url.searchParams.keys()], ['nv', 'r', 'bm', 'p', 'layers', 'pt', 'from', 'to', 'ps', 'cm', 'cy', 'bbox']);
  assert.equal(url.searchParams.get('bbox'), '-74.2,40.7,-74.1,40.8');
  const parsed = parse(result.url, defaults, { availableYears });
  assert.equal(parsed.hasLayerOverride, true);
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(parsed.view, {
    renderer: 'isometric', basemap: 'satellite', mapPitch3d: true,
    visible: sampleState().visible,
    permitFilter: { type: 'Alteration', from: '2025-02-28', to: '2025-03-01' },
    projectStatus: 'approved',
    censusView: { metric: 'median_gross_rent', year: 2023 },
    viewBounds: { west: -74.2, south: 40.7, east: -74.1, north: 40.8 },
  });
  assert.equal(result.url.includes('private-selected'), false);
  assert.equal(result.url.includes('private search'), false);
  assert.equal(result.url.includes('private import'), false);
});

test('housing site visibility stays off for older layer lists and round-trips when explicitly enabled', (t) => {
  const serialize = requireMethod(t, 'serializeViewUrl');
  const parse = requireMethod(t, 'parseViewUrl');
  if (!serialize || !parse) return;
  const olderLayers = parse(params([['layers', 'boundary,oz,uez,permits,projects,vacancies,buildings']]), defaults, { availableYears });
  assert.equal(olderLayers.view.visible.housingSites, false);
  const view = { ...structuredClone(initialState), visible: { ...structuredClone(initialState.visible), housingSites: true } };
  const encoded = serialize('https://example.test/tracker', view, { defaults, availableYears });
  assert.ok(new URL(encoded.url).searchParams.get('layers').split(',').includes('housingSites'));
  assert.equal(parse(encoded.url, defaults, { availableYears }).view.visible.housingSites, true);
});

test('serializer removes URL userinfo along with foreign query and hash data', (t) => {
  const serialize = requireMethod(t, 'serializeViewUrl');
  if (!serialize) return;
  for (const input of [
    'https://user:secret@example.test/tracker?token=private#secret',
    'https://user%40private:secret%3Apart@example.test/tracker?token=private#secret',
  ]) {
    const result = serialize(input, sampleState(), { defaults, availableYears });
    const url = new URL(result.url);
    assert.equal(url.origin + url.pathname, 'https://example.test/tracker');
    assert.equal(url.username, '');
    assert.equal(url.password, '');
    assert.equal(url.searchParams.has('token'), false);
    assert.equal(url.hash, '');
  }
});

test('missing version returns defaults while unsupported or duplicated version resets the whole view', (t) => {
  const parse = requireMethod(t, 'parseViewUrl');
  if (!parse) return;
  const expected = {
    renderer: defaults.renderer, basemap: defaults.basemap, mapPitch3d: defaults.mapPitch3d,
    visible: defaults.visible, permitFilter: defaults.permitFilter, projectStatus: defaults.projectStatus,
    censusView: defaults.censusView, viewBounds: defaults.viewBounds,
  };
  const missing = parse('https://example.test/tracker?r=isometric', defaults, { availableYears });
  assert.deepEqual(missing.view, expected);
  assert.deepEqual(missing.issues, []);
  for (const query of ['nv=2&r=isometric', 'nv=1&nv=1&r=isometric']) {
    const unsupported = parse(`https://example.test/tracker?${query}`, defaults, { availableYears });
    assert.deepEqual(unsupported.view, expected);
    assert.equal(unsupported.issues.length, 1);
    assert.equal(unsupported.hasLayerOverride, false);
  }
});

test('p=0 is a valid explicit false override', (t) => {
  const parse = requireMethod(t, 'parseViewUrl');
  if (!parse) return;
  const pitchDefaults = { ...defaults, mapPitch3d: true };
  const result = parse(`https://example.test/?${params([['p', '0']])}`, pitchDefaults, { availableYears });
  assert.equal(result.view.mapPitch3d, false);
  assert.deepEqual(result.issues, []);
});

test('invalid and duplicate owned fields fall back individually without discarding other valid fields', (t) => {
  const parse = requireMethod(t, 'parseViewUrl');
  if (!parse) return;
  const query = params([
    ['r', 'isometric'], ['r', 'map'], ['bm', 'dark'], ['p', '2'],
    ['layers', 'boundary,unknown-layer'], ['pt', 'Unknown'], ['ps', 'not-a-status'],
    ['cm', 'not-a-metric'], ['cy', '2024'], ['bbox', '-74.2,40.7,-74.1,40.8'],
  ]);
  const result = parse(`https://example.test/?${query}`, defaults, { availableYears });
  assert.equal(result.view.renderer, defaults.renderer);
  assert.equal(result.view.basemap, 'dark');
  assert.equal(result.view.mapPitch3d, defaults.mapPitch3d);
  assert.deepEqual(result.view.visible, defaults.visible);
  assert.equal(result.view.permitFilter.type, defaults.permitFilter.type);
  assert.equal(result.view.projectStatus, defaults.projectStatus);
  assert.equal(result.view.censusView.metric, defaults.censusView.metric);
  assert.equal(result.view.censusView.year, defaults.censusView.year);
  assert.deepEqual(result.view.viewBounds, { west: -74.2, south: 40.7, east: -74.1, north: 40.8 });
  assert.equal(result.hasLayerOverride, false);
  assert.ok(result.issues.length >= 7);
});

test('an explicit blank layers parameter validly turns every layer off', (t) => {
  const parse = requireMethod(t, 'parseViewUrl');
  const serialize = requireMethod(t, 'serializeViewUrl');
  if (!parse || !serialize) return;
  const blank = parse(`https://example.test/?${params([['layers', '']])}`, defaults, { availableYears });
  assert.equal(blank.hasLayerOverride, true);
  assert.deepEqual(blank.view.visible, Object.fromEntries(Object.keys(defaults.visible).map((key) => [key, false])));
  assert.deepEqual(blank.issues, []);
  const state = sampleState();
  state.visible = Object.fromEntries(Object.keys(defaults.visible).map((key) => [key, false]));
  const link = serialize('https://example.test/tracker', state, { defaults, availableYears });
  assert.equal(new URL(link.url).searchParams.has('layers'), true);
  assert.equal(new URL(link.url).searchParams.get('layers'), '');
});

test('date parsing uses exact calendar validity and resets inverted date pairs', (t) => {
  const parse = requireMethod(t, 'parseViewUrl');
  if (!parse) return;
  const invalidDay = parse(`https://example.test/?${params([['pt', 'New'], ['from', '2025-02-30'], ['to', '2025-03-02']])}`, defaults, { availableYears });
  assert.equal(invalidDay.view.permitFilter.type, 'New');
  assert.equal(invalidDay.view.permitFilter.from, defaults.permitFilter.from);
  assert.equal(invalidDay.view.permitFilter.to, '2025-03-02');
  assert.ok(invalidDay.issues.length > 0);
  const inverted = parse(`https://example.test/?${params([['from', '2026-01-02'], ['to', '2026-01-01']])}`, defaults, { availableYears });
  assert.deepEqual(inverted.view.permitFilter, defaults.permitFilter);
  assert.ok(inverted.issues.some((issue) => /date range/i.test(issue)));
  const duplicate = parse(`https://example.test/?${params([['from', '2025-01-01'], ['from', '2025-01-02'], ['to', '2025-01-03']])}`, defaults, { availableYears });
  assert.equal(duplicate.view.permitFilter.from, defaults.permitFilter.from);
  assert.equal(duplicate.view.permitFilter.to, '2025-01-03');
  const invertedAfterDuplicateFallback = parse(`https://example.test/?${params([['from', '2025-01-01'], ['from', '2025-01-02'], ['to', '2025-01-01']])}`, {
    ...defaults, permitFilter: { type: 'All', from: '2025-01-02', to: null },
  }, { availableYears });
  assert.deepEqual(invertedAfterDuplicateFallback.view.permitFilter, { type: 'All', from: '2025-01-02', to: null });
  assert.ok(invertedAfterDuplicateFallback.issues.some((issue) => /date range/i.test(issue)));
});

test('bounds parsing rejects nonfinite, unordered, and out-of-Mercator values', (t) => {
  const parse = requireMethod(t, 'parseViewUrl');
  if (!parse) return;
  for (const bbox of ['-74,40,-74,41', '-74,41,-73,40', '-181,40,-73,41', '-74,85.2,-73,85.3', 'NaN,40,-73,41', '-74,40,Infinity,41']) {
    const result = parse(`https://example.test/?${params([['bbox', bbox]])}`, defaults, { availableYears });
    assert.deepEqual(result.view.viewBounds, defaults.viewBounds, bbox);
    assert.ok(result.issues.length > 0, bbox);
  }
});

test('six-decimal rounding that collapses a valid bbox omits it with a warning', (t) => {
  const serialize = requireMethod(t, 'serializeViewUrl');
  if (!serialize) return;
  const state = sampleState();
  state.viewBounds = { west: -74.2, south: 40.7, east: -74.1999999, north: 40.8 };
  const result = serialize('https://example.test/tracker?foreign=private#hash', state, { defaults, availableYears });
  assert.equal(new URL(result.url).searchParams.has('bbox'), false);
  assert.ok(result.issues.some((issue) => /bounds/i.test(issue)));
  assert.equal(result.url.includes('foreign'), false);
  assert.equal(new URL(result.url).hash, '');
});

test('applyViewState dispatches only changed shareable fields and never imports', (t) => {
  const apply = requireMethod(t, 'applyViewState');
  if (!apply) return;
  const seed = structuredClone(initialState);
  seed.selectedId = 'permit:old';
  seed.imports.projects = [{ id: 'project:keep' }];
  const store = createStore(seed);
  const actions = [];
  store.subscribe((_state, action) => actions.push(action.type));
  const view = {
    renderer: 'isometric', basemap: 'satellite', mapPitch3d: true,
    visible: Object.fromEntries(Object.keys(initialState.visible).map((key) => [key, key !== 'oz'])),
    permitFilter: { type: 'New', from: '2025-01-01', to: null }, projectStatus: 'approved',
    censusView: { metric: 'median_gross_rent', year: 2022 },
    viewBounds: { west: -74.2, south: 40.7, east: -74.1, north: 40.8 },
  };
  apply(store, view);
  assert.ok(actions.includes('SET_RENDERER'));
  assert.ok(actions.includes('SET_BASEMAP'));
  assert.ok(actions.includes('SET_MAP_PITCH_3D'));
  assert.ok(actions.includes('SET_LAYER'));
  assert.ok(actions.includes('SET_PERMIT_FILTER'));
  assert.ok(actions.includes('SET_PROJECT_STATUS'));
  assert.ok(actions.includes('SET_CENSUS_VIEW'));
  assert.ok(actions.includes('SET_VIEW_BOUNDS'));
  assert.equal(actions.at(-1), 'SELECT');
  assert.equal(actions.includes('SET_IMPORT'), false);
  assert.equal(store.getState().selectedId, null);
  assert.deepEqual(store.getState().imports.projects, [{ id: 'project:keep' }]);
  actions.length = 0;
  apply(store, view);
  assert.deepEqual(actions, []);
});

test('history coalesces controls, replaces bounds, ignores selection/imports, and restores without a push loop', async (t) => {
  const bind = requireMethod(t, 'bindViewHistory');
  const parse = requireMethod(t, 'parseViewUrl');
  const apply = requireMethod(t, 'applyViewState');
  if (!bind || !parse || !apply) return;
  const { dom, window, writes } = trackedWindow();
  const seed = structuredClone(initialState);
  seed.imports.projects = [{ id: 'project:session' }];
  seed.selectedId = 'project:session';
  const store = createStore(seed);
  const restores = [];
  const issueCalls = [];
  const linkCalls = [];
  const binding = bind({
    window, store, defaults, availableYears,
    onRestore(parsed) { restores.push(parsed); apply(store, parsed.view); },
    onIssues(issues) { issueCalls.push(issues); },
    onLink(link) { linkCalls.push(link); },
  });

  store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
  store.dispatch({ type: 'SET_BASEMAP', basemap: 'dark' });
  store.dispatch({ type: 'SET_LAYER', layer: 'permits', visible: false });
  await flushMicrotasks();
  assert.equal(writes.pushes.length, 1);
  assert.equal(writes.replacements.length, 0);
  assert.equal(new URL(window.location.href).searchParams.get('r'), 'isometric');

  store.dispatch({ type: 'SET_VIEW_BOUNDS', bounds: { west: -74.21, south: 40.7, east: -74.1, north: 40.8 } });
  await flushMicrotasks();
  assert.equal(writes.pushes.length, 1);
  assert.equal(writes.replacements.length, 1);

  const writeCount = writes.pushes.length + writes.replacements.length;
  store.dispatch({ type: 'SELECT', id: null });
  store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [{ id: 'project:new-session' }] });
  await flushMicrotasks();
  assert.equal(writes.pushes.length + writes.replacements.length, writeCount);

  window.history.pushState({}, '', `/?${params([['r', 'map'], ['bm', 'street'], ['ps', 'proposed']])}`);
  writes.pushes.length = 0;
  writes.replacements.length = 0;
  window.dispatchEvent(new window.PopStateEvent('popstate'));
  await flushMicrotasks();
  assert.equal(restores.length, 1);
  assert.equal(restores[0].view.renderer, 'map');
  assert.equal(store.getState().projectStatus, 'proposed');
  assert.equal(store.getState().imports.projects[0].id, 'project:new-session');
  assert.equal(writes.pushes.length + writes.replacements.length, 0);
  assert.ok(issueCalls.length > 0);
  assert.ok(linkCalls.length > 0);
  assert.equal(typeof binding.getLink().url, 'string');

  binding.destroy();
  store.dispatch({ type: 'SET_BASEMAP', basemap: 'satellite' });
  await flushMicrotasks();
  assert.equal(writes.pushes.length + writes.replacements.length, 0);
  dom.window.close();
});

test('a popstate cancels a queued local URL write before restoring its view', async (t) => {
  const bind = requireMethod(t, 'bindViewHistory');
  const apply = requireMethod(t, 'applyViewState');
  if (!bind || !apply) return;
  const { dom, window, writes } = trackedWindow();
  const store = createStore();
  const binding = bind({ window, store, defaults, availableYears, onRestore(parsed) { apply(store, parsed.view); } });
  store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
  window.history.pushState({}, '', `/?${params([['r', 'map']])}`);
  writes.pushes.length = 0;
  writes.replacements.length = 0;
  window.dispatchEvent(new window.PopStateEvent('popstate'));
  await flushMicrotasks();
  assert.equal(store.getState().renderer, 'map');
  assert.equal(writes.pushes.length + writes.replacements.length, 0);
  binding.destroy();
  dom.window.close();
});

test('async popstate restoration defers genuine writes until latest settle and destroy cancels them', async (t) => {
  const bind = requireMethod(t, 'bindViewHistory');
  if (!bind) return;
  const { dom, window, writes } = trackedWindow();
  const store = createStore();
  const releases = [];
  const binding = bind({ window, store, defaults, availableYears,
    onRestore() { return new Promise((resolve) => releases.push(resolve)); } });
  const bounds = (west) => ({ west, south: 40.7, east: west + 0.1, north: 40.8 });
  window.dispatchEvent(new window.PopStateEvent('popstate'));
  store.dispatch({ type: 'SET_PROJECT_STATUS', status: 'approved' });
  await flushMicrotasks();
  assert.equal(writes.pushes.length + writes.replacements.length, 0, 'genuine controls wait until camera restore completes');

  window.dispatchEvent(new window.PopStateEvent('popstate'));
  releases[0]();
  await flushMicrotasks();
  store.dispatch({ type: 'SET_VIEW_BOUNDS', bounds: bounds(-74.1) });
  store.dispatch({ type: 'SET_PROJECT_STATUS', status: 'proposed' });
  await flushMicrotasks();
  assert.equal(writes.pushes.length + writes.replacements.length, 0, 'an older restore cannot flush a later navigation queue');

  releases[1]();
  await flushMicrotasks();
  await flushMicrotasks();
  assert.equal(writes.pushes.length, 1, 'a genuine control during the latest restore is deferred and then recorded');
  assert.equal(writes.replacements.length, 0, 'the control keeps its push semantics over an earlier pan');
  store.dispatch({ type: 'SET_VIEW_BOUNDS', bounds: bounds(-74.0) });
  await flushMicrotasks();
  assert.equal(writes.replacements.length, 1, 'a later genuine pan replaces the current entry normally');

  window.dispatchEvent(new window.PopStateEvent('popstate'));
  binding.destroy();
  releases[2]();
  await flushMicrotasks();
  store.dispatch({ type: 'SET_VIEW_BOUNDS', bounds: bounds(-73.9) });
  await flushMicrotasks();
  assert.equal(writes.pushes.length + writes.replacements.length, 2, 'destroyed history binding ignores late restore and camera work');
  dom.window.close();
});

test('history write failures produce a safe visible issue', async (t) => {
  const bind = requireMethod(t, 'bindViewHistory');
  if (!bind) return;
  const { dom, window } = trackedWindow();
  window.history.pushState = () => { throw new Error('private browser failure details'); };
  const store = createStore();
  const issues = [];
  const binding = bind({ window, store, defaults, availableYears, onIssues(next) { issues.push(...next); } });
  store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
  await flushMicrotasks();
  assert.ok(issues.some((issue) => /history/i.test(issue)));
  assert.equal(issues.join(' ').includes('private browser failure details'), false);
  binding.destroy();
  dom.window.close();
});
