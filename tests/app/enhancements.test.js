import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import * as THREE from 'three';
import { startApp } from '../../src/app/main.js';
import { initialState } from '../../src/app/store.js';
import { normalizeOfficialMunicipalities, normalizeBoundary, normalizeCensus, normalizePermits,
  normalizeRent, normalizeZone } from '../../src/core/data/index.js';
import { createMapView } from '../../src/features/map/map-view.js';
import { mountZones } from '../../src/features/zones/zones.js';
import { mountPermits } from '../../src/features/permits/overlay.js';
import { mountCatalog } from '../../src/features/projects/catalog.js';
import { mountAnalytics } from '../../src/features/analytics/panel.js';
import { createIsometricView, makeThreeScene } from '../../src/features/isometric/scene.js';
import { refreshZoneOutlines } from '../../src/features/isometric/geometry.js';
import { createPermitExport } from '../../src/features/permits/export.js';
import { createPermitActivityCsv } from '../../src/features/permits/activity-export.js';
import { createPermitWardCsv } from '../../src/features/permits/ward-export.js';
import { createHousingSitesCsv } from '../../src/features/housing/export.js';
import { mapLibreStub, createMapStub } from '../map/map-stub.js';

const empty = { type: 'FeatureCollection', features: [] };
const noIssues = (value) => ({ value, issues: [] });

function makeFixture({ failBoundary = false, failOfficial = false, failOfficialSync = false,
  deferMapState = false, rejectSelectedMapState = false, href = 'http://localhost/', failFiles = [], failBuildings = false, onMap } = {}) {
  const dom = new JSDOM('<main id="app"></main>', { url: href });
  const map = createMapStub();
  map.focusTrace = [];
  map.focusOperations = [];
  map.operationsAfterDestroy = [];
  let canvas;
  map.flyTo = (options) => { map.lastFlyTo = options; map.focusOperations.push(['flyTo', options]); if (map.removed) map.operationsAfterDestroy.push('flyTo'); };
  map.fitBounds = (bounds, options) => { map.lastFitBounds = [bounds, options]; map.fitBoundsVisible = !dom.window.document.getElementById('map-view')?.hidden; map.focusOperations.push(['fitBounds', bounds]); if (map.removed) map.operationsAfterDestroy.push('fitBounds'); };
  map.resize = () => { map.resizeCount = (map.resizeCount ?? 0) + 1; map.focusTrace.push(['resize', dom.window.document.getElementById('app').dataset.mobilePanel]); map.focusOperations.push(['resize']); if (map.removed) map.operationsAfterDestroy.push('resize'); };
  map.getCanvas = () => {
    canvas ??= dom.window.document.createElement('canvas');
    canvas.tabIndex = 0;
    const mapContainer = dom.window.document.getElementById('map-view');
    if (mapContainer && canvas.parentNode !== mapContainer) mapContainer.append(canvas);
    canvas.addEventListener('focus', () => {
      map.focusTrace.push(['focus', dom.window.document.getElementById('app').dataset.mobilePanel]);
      map.focusOperations.push(['focus']);
      if (map.removed) map.operationsAfterDestroy.push('focus');
    });
    return canvas;
  };
  const raw = (name) => JSON.parse(readFileSync(new URL(`../../public/data/raw/${name}`, import.meta.url), 'utf8'));
  const officialRaw = JSON.parse(readFileSync(new URL('../../public/data/official/newark-harrison-cousub-2026.geojson', import.meta.url), 'utf8'));
  let releaseMapState;
  const mapStateGate = deferMapState ? new Promise((resolve) => { releaseMapState = resolve; }) : Promise.resolve();
  const deps = {
    initialState,
    loadJson: async (name) => {
      if (failFiles.includes(name) || (name === 'buildings.json' && failBuildings)) throw new Error(`${name} test failure`);
      if (name === 'boundary.json' && failBoundary) throw new Error('fallback boundary offline');
      if (name === 'buildings.json') return empty;
      return raw(name);
    },
    loadOfficialMunicipalities: () => {
      if (failOfficialSync) throw new Error('synchronous official failure');
      if (failOfficial) return Promise.reject(new Error('official snapshot offline'));
      return Promise.resolve(normalizeOfficialMunicipalities(officialRaw));
    },
    importFile: async () => ({ value: { records: [] }, issues: [] }),
    normalizeBoundary, normalizeZone, normalizePermits, normalizeCensus, normalizeRent,
    normalizeBuildings: (value) => noIssues(value),
    createMapView: (options) => createMapView({ ...options, maplibreglImpl: mapLibreStub(map) }),
    mountZones, mountPermits, mountCatalog, mountAnalytics,
    createIsometricView: async ({ datasets }) => ({ datasets, setState() {}, destroy() {} }),
  };
  if (onMap) deps.createMapView = async (options) => {
    onMap(map);
    return createMapView({ ...options, maplibreglImpl: mapLibreStub(map) });
  };
  const createView = deps.createMapView;
  deps.createMapView = async (options) => {
    const view = await createView(options);
    const setState = view.setState.bind(view);
    view.setState = async (state, options) => {
      if (state.selectedId && rejectSelectedMapState) throw new Error('map state preparation failed');
      if (state.selectedId && deferMapState) await mapStateGate;
      return setState(state, options);
    };
    return view;
  };
  return { dom, map, deps, releaseMapState: () => releaseMapState?.() };
}

test('official municipality source is visible by default and remains usable when fallback boundary fails', async () => {
  const { dom, map, deps } = makeFixture({ failBoundary: true });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    const source = map.getSource('zone-municipality-source');
    assert.ok(source, 'official source is mounted despite the fallback boundary failure');
    assert.deepEqual(source.data.features.map((feature) => feature.properties.appId), [
      'municipality:3401351000', 'municipality:3401730210',
    ]);
    assert.equal(map.getLayer('zone-municipality-line').layout.visibility, 'visible');
    assert.equal(app.store.getState().visible.municipalities, true, 'no explicit layers setting keeps the official pair enabled');
    assert.equal(app.store.getState().visible.boundary, false, 'the older fallback is disabled when the official pair loads');
    assert.ok(app.getRegistry().has('municipality:3401351000'));
    app.store.dispatch({ type: 'SELECT', id: 'municipality:3401351000' });
    assert.match(dom.window.document.getElementById('details-panel').textContent, /Newark city/i);
    assert.ok(dom.window.document.querySelector('[data-layer="municipalities"]'));
    assert.match(dom.window.document.getElementById('app-status').textContent, /boundary\.json unavailable/);
    assert.match(dom.window.document.querySelector('[data-municipality-source-note]').textContent, /Census 2026.*vintage/i);
    assert.match(dom.window.document.querySelector('[data-municipality-source-note]').textContent, /not a survey or legal land description/i);
    const permitId = [...app.getRegistry().values()].find((item) => item.kind === 'permit')?.id;
    assert.ok(permitId);
    app.store.dispatch({ type: 'SELECT', id: permitId });
    const permitSelection = app.store.getState().selectedId;
    const local = { id: 'municipality:local-test', kind: 'municipality', title: 'Local boundary', asOf: '2024-04-03',
      sourceUrl: 'https://example.test/boundary', geometry: { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.8], [-74.2, 40.7]]] } };
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'municipalities', records: [local] });
    assert.equal(app.store.getState().selectedId, permitSelection, 'replacement preserves an unrelated selected permit');
    assert.match(dom.window.document.querySelector('[data-municipality-source-note]').textContent, /locally supplied file replaces the Census 2026 pair/i);
    assert.match(dom.window.document.querySelector('[data-municipality-provenance]').textContent, /2024-04-03.*https:\/\/example\.test\/boundary/);
    dom.window.document.querySelector('[data-clear-municipalities]').click();
    assert.match(dom.window.document.querySelector('[data-municipality-local-status]').textContent, /bundled Census 2026/);
    assert.equal(app.store.getState().selectedId, permitSelection, 'clearing replacement preserves a still-registered selection');
  } finally {
    app.destroy();
    dom.window.close();
  }
});

test('local replacement status follows an unavailable official bundle and clear restores the fallback message', async () => {
  const { dom, map, deps } = makeFixture({ failOfficial: true });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  try {
    assert.match(root.querySelector('[data-municipality-source-note]').textContent, /outline has unknown vintage/i);
    assert.match(root.querySelector('[data-catalog-status="municipalities"]').textContent, /outline.*unknown vintage/i);
    assert.equal(root.querySelector('[data-source-panel] [data-source-key="official"]').dataset.status, 'unavailable');
    assert.doesNotMatch(root.querySelector('[data-catalog-status="municipalities"]').textContent, /Census 2026.*outlines are loaded/i);
    assert.equal(map.getLayer('zone-boundary').layout.visibility, 'visible');
    const local = { id: 'municipality:local-1', kind: 'municipality', title: 'Local city', asOf: '2025-01-02',
      sourceUrl: 'https://example.test/local-city', geometry: { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.7]]] } };
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'municipalities', records: [local] });
    assert.match(root.querySelector('[data-municipality-source-note]').textContent, /Census 2026 snapshot is unavailable/i);
    assert.match(root.querySelector('[data-catalog-status="municipalities"]').textContent, /local municipality boundary/i);
    assert.match(root.querySelector('[data-municipality-provenance]').textContent, /2025-01-02.*https:\/\/example\.test\/local-city/);
    const issues = root.querySelector('[data-import-issues="municipalities"]');
    const staleIssue = dom.window.document.createElement('li');
    staleIssue.textContent = 'Old rejection from previous upload';
    issues.append(staleIssue);
    root.querySelector('[data-clear-municipalities]').click();
    assert.equal(issues.children.length, 0, 'explicit Clear removes stale validation issues');
    assert.match(root.querySelector('[data-municipality-source-note]').textContent, /outline has unknown vintage/i);
    assert.match(root.querySelector('[data-catalog-status="municipalities"]').textContent, /outline.*unknown vintage/i);
    assert.equal(map.getLayer('zone-boundary').layout.visibility, 'visible');
  } finally {
    app.destroy();
    dom.window.close();
  }
});

test('a synchronous optional boundary-loader throw leaves fallback map and controls running', async () => {
  const { dom, map, deps } = makeFixture({ failOfficialSync: true });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    assert.ok(map.getLayer('zone-boundary'));
    assert.equal(map.getLayer('zone-boundary').layout.visibility, 'visible');
    assert.ok(dom.window.document.querySelector('[data-layer="permits"]'));
    assert.match(dom.window.document.getElementById('app-status').textContent, /synchronous official failure/i);
  } finally {
    app.destroy();
    dom.window.close();
  }
});

test('search results stay blank until queried, preserve filter state, and focus an exact permit after switching to Map', async () => {
  const { dom, map, deps } = makeFixture();
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  try {
    const search = root.querySelector('[data-search-input]');
    assert.ok(search, 'accessible search control is mounted');
    assert.equal(root.querySelector('[data-search-guidance]').hidden, false);
    assert.equal(root.querySelectorAll('[data-search-result]').length, 0);
    const record = app.getRegistry().get('permit:NJ-25-111:2025-05-14:1') ??
      [...app.getRegistry().values()].find((value) => value.permitNo === 'NJ-25-111');
    assert.ok(record?.coordinates);
    app.store.dispatch({ type: 'SET_PERMIT_FILTER', filter: { type: 'Demolition', from: null, to: null } });
    const before = app.store.getState().permitFilter;
    search.value = 'NJ-25-111';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    assert.match(root.querySelector('[data-search-count]').textContent, /3 matches/);
    assert.equal(root.querySelectorAll('[data-search-result]').length, 3);
    assert.deepEqual(app.store.getState().permitFilter, before, 'typing never changes the core filter');
    const result = [...root.querySelectorAll('[data-search-result]')].find((button) => button.dataset.searchResult === record.id);
    assert.ok(result, 'each duplicate source record has its canonical ID');
    root.dataset.mobilePanel = 'controls';
    result.click();
    for (let attempt = 0; attempt < 40 && !map.lastFlyTo; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(app.store.getState().selectedId, record.id);
    assert.equal(app.store.getState().renderer, 'map');
    assert.equal(app.store.getState().visible.permits, true);
    assert.equal(app.store.getState().permitFilter.type, 'All', 'only the excluding permit type is cleared');
    assert.deepEqual(map.lastFlyTo.center, record.coordinates);
    assert.equal(root.dataset.mobilePanel, 'map');
    assert.deepEqual(map.focusTrace.map(([kind, panel]) => [kind, panel]), [['resize', 'map'], ['focus', 'map']]);
    assert.equal(dom.window.document.activeElement, map.getCanvas());
    assert.match(root.querySelector('[data-search-announcement]').textContent, /permit type or date filter/i);
    const matchingExact = [...root.querySelectorAll('[data-search-result]')].filter((button) =>
      app.getRegistry().get(button.dataset.searchResult)?.permitNo === 'NJ-25-111');
    assert.equal(matchingExact.length, 2, 'the repeated source number remains visible on distinct result buttons');
    assert.ok([...root.querySelectorAll('.search-result p')].some((label) => label.textContent.includes('NJ-25-111 ·')));

    const vacancy = { id: 'vacancy:focus', kind: 'vacancy', title: 'Vacant block', siteId: 'site-1',
      geometry: { type: 'Polygon', coordinates: [[[-74.22, 40.71], [-74.20, 40.71], [-74.20, 40.73], [-74.22, 40.71]]] }, raw: {} };
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'vacancies', records: [vacancy] });
    search.value = 'Vacant block';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    const vacancyButton = root.querySelector('[data-search-result="vacancy:focus"]');
    vacancyButton.click();
    for (let attempt = 0; attempt < 40 && !map.lastFitBounds; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(map.lastFitBounds[0], [[-74.22, 40.71], [-74.20, 40.73]]);

    const project = { id: 'project:focus', kind: 'project', title: 'Foundry conversion', projectId: 'P-17', status: 'approved',
      geometry: { type: 'Point', coordinates: [-74.16, 40.74] }, coordinates: [-74.16, 40.74], raw: {} };
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [project] });
    search.value = 'P-17';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    assert.ok(root.querySelector('[data-search-result="project:focus"]'));
    const replacementProject = { id: 'project:replacement', kind: 'project', title: 'Replacement record', projectId: 'OTHER-2', status: 'approved',
      geometry: { type: 'Point', coordinates: [-74.15, 40.75] }, coordinates: [-74.15, 40.75], raw: {} };
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [replacementProject] });
    assert.equal(root.querySelectorAll('[data-search-result]').length, 0, 'replacement removes the previous imported search row');
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [project] });
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    const filterBeforeProjectFocus = app.store.getState().permitFilter;
    app.store.dispatch({ type: 'SET_PROJECT_STATUS', status: 'proposed' });
    assert.equal(map.getSource('project-points').data.features.some((feature) => feature.id === project.id), false,
      'project status filter hides the imported record in the real catalog adapter');
    root.querySelector('[data-search-result="project:focus"]').click();
    for (let attempt = 0; attempt < 40 && map.lastFlyTo.center[0] !== project.coordinates[0]; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(app.store.getState().selectedId, project.id);
    assert.equal(app.store.getState().visible.projects, true);
    assert.equal(app.store.getState().projectStatus, 'all');
    assert.equal(map.getSource('project-points').data.features.some((feature) => feature.id === project.id), true,
      'Show on map clears the exclusion and the real catalog adapter restores the exact source feature');
    assert.deepEqual(map.lastFlyTo.center, project.coordinates);
    assert.deepEqual(app.store.getState().permitFilter, filterBeforeProjectFocus, 'project focus leaves permit date and type untouched');
    assert.match(root.querySelector('[data-search-announcement]').textContent, /project status filter/i);
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [] });
    assert.equal(root.querySelectorAll('[data-search-result]').length, 0, 'clearing an import removes its search result immediately');

    const mismatchedPermit = [...app.getRegistry().values()].find((item) => item.kind === 'permit' && item.type !== 'Demolition');
    assert.ok(mismatchedPermit);
    app.store.dispatch({ type: 'SET_PERMIT_FILTER', filter: { type: 'Demolition', from: '2026-02-01', to: '2026-01-01' } });
    search.value = mismatchedPermit.permitNo;
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    root.querySelector(`[data-search-result="${mismatchedPermit.id}"]`).click();
    for (let attempt = 0; attempt < 40 && map.lastFlyTo.center[0] !== mismatchedPermit.coordinates[0]; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(app.store.getState().permitFilter, { type: 'All', from: null, to: null },
      'invalid dates are cleared and the remaining mismatched type is then rechecked');
  } finally {
    app.destroy();
    dom.window.close();
  }
});

test('local municipality replacement is explicit and Clear restores the bundled outlines', async () => {
  const { dom, map, deps } = makeFixture();
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  try {
    assert.equal(map.getLayer('zone-boundary').layout.visibility, 'none', 'the unknown-vintage fallback is off when the official pair loaded');
    assert.equal(map.getLayer('zone-municipality-line').layout.visibility, 'visible');
    const local = { id: 'municipality:local-7', kind: 'municipality', title: 'Locally supplied district', asOf: '2025-06-01',
      sourceUrl: 'https://example.test/local', geoid: 'local-7', geometry: { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.8], [-74.2, 40.7]]] }, raw: {} };
    app.store.dispatch({ type: 'SELECT', id: 'municipality:3401351000' });
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'municipalities', records: [local] });
    assert.equal(app.store.getState().selectedId, null, 'replacement clears an official selection that no longer exists');
    assert.deepEqual(map.getSource('zone-municipality-source').data.features.map((feature) => feature.properties.appId), [local.id]);
    assert.equal(app.getRegistry().has('municipality:3401351000'), false);
    assert.equal(app.getRegistry().has(local.id), true);
    const provenance = root.querySelector('[data-municipality-provenance]').textContent;
    assert.match(provenance, /2025-06-01/);
    assert.match(provenance, /https:\/\/example\.test\/local/);
    assert.match(root.querySelector('[data-municipality-source-note]').textContent, /locally supplied file replaces/i);
    assert.ok(root.querySelector('[data-clear-municipalities]'), 'an explicit clear control is shown');
    let isoScene;
    deps.createIsometricView = (options) => createIsometricView({ ...options, makeScene: ({ datasets }) => {
      const scene = new THREE.Scene();
      scene.setState = (state) => refreshZoneOutlines(scene, datasets, state);
      scene.setGeometry = () => 0;
      scene.dispose = () => {};
      isoScene = scene;
      return scene;
    } });
    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
    for (let attempt = 0; attempt < 60 && !dom.window.document.getElementById('iso-view').dataset.ready; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    const isoMunicipalityIds = () => isoScene?.getObjectByName('isometric-zones')?.children
      .filter((object) => object.userData.kind === 'municipalities').map((object) => object.userData.appId) ?? [];
    assert.deepEqual(isoMunicipalityIds(), [local.id], 'isometric scene uses only the local replacement');
    const permitId = [...app.getRegistry().values()].find((record) => record.kind === 'permit')?.id;
    app.store.dispatch({ type: 'SELECT', id: permitId });
    root.querySelector('[data-clear-municipalities]').click();
    assert.deepEqual(map.getSource('zone-municipality-source').data.features.map((feature) => feature.properties.appId), [
      'municipality:3401351000', 'municipality:3401730210',
    ]);
    assert.equal(app.getRegistry().has(local.id), false);
    assert.equal(app.getRegistry().has('municipality:3401730210'), true);
    assert.equal(app.store.getState().selectedId, permitId, 'clear preserves an ID still in the canonical registry');
    assert.match(root.querySelector('[data-municipality-local-status]').textContent, /bundled Census 2026/);
    assert.deepEqual(isoMunicipalityIds(), ['municipality:3401351000', 'municipality:3401730210'], 'clear restores both bundled isometric outlines');
  } finally {
    app.destroy();
    dom.window.close();
  }
});

test('clearing a local municipality preserves the selected canonical ID when the official pair restores it', async () => {
  const { dom, map, deps } = makeFixture();
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  const sameId = { id: 'municipality:3401351000', kind: 'municipality', geoid: '3401351000', title: 'Local Newark replacement',
    asOf: '2025-01-01', sourceUrl: 'https://example.test/newark',
    geometry: { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.7]]] } };
  try {
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'municipalities', records: [sameId] });
    app.store.dispatch({ type: 'SELECT', id: sameId.id });
    assert.match(root.querySelector('[data-municipality-provenance]').textContent, /Local Newark replacement/);
    root.querySelector('[data-clear-municipalities]').click();
    assert.equal(app.getRegistry().has(sameId.id), true);
    assert.equal(app.store.getState().selectedId, sameId.id);
    assert.match(root.querySelector('#details-panel').textContent, /Newark city/);
    assert.deepEqual(map.getSource('zone-municipality-source').data.features.map((feature) => feature.properties.appId), [
      'municipality:3401351000', 'municipality:3401730210',
    ]);
  } finally {
    app.destroy();
    dom.window.close();
  }
});

test('clearing a local municipality clears a selected ID absent from the restored effective collection', async () => {
  const { dom, deps } = makeFixture();
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    const local = { id: 'municipality:only-local', kind: 'municipality', title: 'Local only', asOf: '2025-01-01',
      geometry: { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.7]]] } };
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'municipalities', records: [local] });
    app.store.dispatch({ type: 'SELECT', id: local.id });
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'municipalities', records: [] });
    assert.equal(app.store.getState().selectedId, null);
  } finally { app.destroy(); dom.window.close(); }
});

test('clearing a local municipality clears a matching ID when the optional official bundle is unavailable', async () => {
  const { dom, deps } = makeFixture({ failOfficial: true });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    const local = { id: 'municipality:3401351000', kind: 'municipality', title: 'Local Newark', asOf: '2025-01-01',
      geometry: { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.7]]] } };
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'municipalities', records: [local] });
    app.store.dispatch({ type: 'SELECT', id: local.id });
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'municipalities', records: [] });
    assert.equal(app.store.getState().selectedId, null);
    assert.equal(app.getRegistry().has(local.id), false);
  } finally { app.destroy(); dom.window.close(); }
});

function importedProject(id, projectId, coordinates) {
  return { id, kind: 'project', title: projectId, projectId, status: 'approved',
    geometry: { type: 'Point', coordinates }, coordinates, raw: {} };
}

async function tick() { await new Promise((resolve) => setTimeout(resolve, 0)); }

test('pending Show on map is canceled when the renderer changes before preparation resolves', async () => {
  const { dom, map, deps, releaseMapState } = makeFixture({ deferMapState: true });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  try {
    const project = importedProject('project:mode-switch', 'Mode switch project', [-74.16, 40.74]);
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [project] });
    const search = root.querySelector('[data-search-input]');
    search.value = 'Mode switch project';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    root.querySelector('[data-search-result="project:mode-switch"]').click();
    await tick();
    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
    releaseMapState();
    await tick();
    await tick();
    assert.deepEqual(map.focusOperations.filter(([kind]) => kind !== 'resize' && kind !== 'focus'), [],
      'the stale request must not navigate after leaving Map');
  } finally { app.destroy(); dom.window.close(); }
});

test('pending Show on map does not call MapLibre after app destroy', async () => {
  const { dom, map, deps, releaseMapState } = makeFixture({ deferMapState: true });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  const project = importedProject('project:destroy', 'Destroy project', [-74.16, 40.74]);
  app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [project] });
  const search = root.querySelector('[data-search-input]');
  search.value = 'Destroy project';
  search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  root.querySelector('[data-search-result="project:destroy"]').click();
  await tick();
  app.destroy();
  releaseMapState();
  await tick();
  await tick();
  assert.deepEqual(map.operationsAfterDestroy, [], 'no map operation may run after teardown');
  dom.window.close();
});

test('a newer Show on map request supersedes earlier pending focus work', async () => {
  const { dom, map, deps, releaseMapState } = makeFixture({ deferMapState: true });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  try {
    const first = importedProject('project:first', 'First pending', [-74.16, 40.74]);
    const second = importedProject('project:second', 'Second pending', [-74.15, 40.75]);
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [first, second] });
    const search = root.querySelector('[data-search-input]');
    search.value = 'pending';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    root.querySelector('[data-search-result="project:first"]').click();
    await tick();
    root.querySelector('[data-search-result="project:second"]').click();
    await tick();
    releaseMapState();
    await tick();
    await tick();
    assert.deepEqual(map.focusOperations.filter(([kind]) => kind === 'flyTo').map(([, options]) => options.center),
      [second.coordinates], 'only the latest record receives focus');
  } finally { app.destroy(); dom.window.close(); }
});

test('pending Show on map is canceled when its imported record is removed or replaced', async (t) => {
  for (const change of ['removed', 'replaced']) await t.test(change, async () => {
    const { dom, map, deps, releaseMapState } = makeFixture({ deferMapState: true });
    const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
    const root = dom.window.document.getElementById('app');
    try {
      const project = importedProject('project:changing', 'Changing project', [-74.16, 40.74]);
      app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [project] });
      const search = root.querySelector('[data-search-input]');
      search.value = 'Changing project';
      search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      root.querySelector('[data-search-result="project:changing"]').click();
      await tick();
      if (change === 'removed') {
        app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [] });
      } else {
        app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [
          importedProject('project:changing', 'Replacement project', [-74.14, 40.76]),
        ] });
      }
      releaseMapState();
      await tick();
      await tick();
      assert.deepEqual(map.focusOperations.filter(([kind]) => kind === 'flyTo'), [],
        'stale imported records must not be focused');
    } finally { app.destroy(); dom.window.close(); }
  });
});

test('rejected Show on map preparation is handled without an unhandled listener rejection', async () => {
  const { dom, map, deps } = makeFixture({ rejectSelectedMapState: true });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  try {
    const project = importedProject('project:reject', 'Rejected preparation', [-74.16, 40.74]);
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [project] });
    const search = root.querySelector('[data-search-input]');
    search.value = 'Rejected preparation';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    root.querySelector('[data-search-result="project:reject"]').click();
    await tick();
    await tick();
    assert.deepEqual(map.focusOperations.filter(([kind]) => kind === 'flyTo'), []);
    assert.match(root.querySelector('[data-search-announcement]').textContent, /focus could not be prepared/i);
  } finally { app.destroy(); dom.window.close(); }
});

test('initial URL view is applied before feature adapters and valid layers override official startup defaults', async () => {
  const { dom, map, deps } = makeFixture({ href: 'http://localhost/?nv=1&layers=permits&pt=Demolition' });
  let stateAtAdapterMount;
  const mountZonesAdapter = deps.mountZones;
  deps.mountZones = (...args) => {
    stateAtAdapterMount = args[2].getState();
    return mountZonesAdapter(...args);
  };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    assert.equal(stateAtAdapterMount.visible.municipalities, false);
    assert.equal(stateAtAdapterMount.visible.boundary, false);
    assert.equal(stateAtAdapterMount.visible.permits, true);
    assert.equal(stateAtAdapterMount.permitFilter.type, 'Demolition');
    assert.equal(app.store.getState().visible.municipalities, false);
    assert.ok(map.getSource('zone-municipality-source'));
  } finally { app.destroy(); dom.window.close(); }
});

test('invalid URL fields show safe diagnostics while independent valid fields apply', async () => {
  const { dom, deps } = makeFixture({ href: 'http://localhost/?nv=1&r=map&pt=Nope&from=2025-02-30&cm=total_pop&cy=2023' });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    assert.equal(app.store.getState().renderer, 'map');
    assert.equal(app.store.getState().permitFilter.type, 'All');
    assert.equal(app.store.getState().censusView.metric, 'total_pop');
    assert.match(dom.window.document.querySelector('[data-view-link-issues]').textContent, /permit type|permit start date/i);
  } finally { app.destroy(); dom.window.close(); }
});

test('source panel reports actual normalized counts, source caveats, and lazy building transitions', async () => {
  const { dom, deps } = makeFixture();
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  try {
    const panel = root.querySelector('[data-source-panel]');
    assert.ok(panel, 'the source inventory disclosure is mounted in Controls');
    panel.open = true;
    assert.match(panel.textContent, /16,784/);
    assert.match(panel.textContent, /841/);
    assert.match(panel.textContent, /Publisher and source vintage were not supplied/);
    assert.match(panel.textContent, /Essex County census tract polygons/);
    assert.match(panel.textContent, /geography and units unverified/i);
    assert.match(panel.querySelector('[data-source-key="permits.json"]').textContent,
      /Publisher: New Jersey Department of Community Affairs.*Source vintage: 2026-12-09.*Observed record-date range: 2022-01-03 to 2026-11-24/);
    assert.match(panel.querySelector('[data-source-key="official"]').textContent, /Source vintage: 2026-01-01/);
    assert.match(panel.querySelector('[data-source-key="official"]').textContent, /Retrieved: 2026-10-01/);
    assert.match(panel.querySelector('[data-source-key="boundary.json"]').textContent, /Integrity captured: 2026-09-30/);
    assert.equal(panel.querySelector('[data-source-key="buildings.json"]').dataset.status, 'not-yet-loaded');
    const pending = app.loadBuildings();
    await Promise.resolve();
    assert.equal(panel.querySelector('[data-source-key="buildings.json"]').dataset.status, 'loading');
    await pending;
    const buildings = panel.querySelector('[data-source-key="buildings.json"]');
    assert.equal(buildings.dataset.status, 'loaded');
    assert.match(buildings.textContent, /Records: 0/);
  } finally { app.destroy(); dom.window.close(); }
});

test('source inventory distinguishes failed optional inputs, failed lazy buildings, and current session imports', async () => {
  const { dom, deps } = makeFixture({ failOfficial: true, failBuildings: true });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  try {
    const sourceRow = (key) => root.querySelector(`[data-source-key="${key}"]`);
    assert.equal(sourceRow('official').dataset.status, 'unavailable');
    assert.equal(sourceRow('buildings.json').dataset.status, 'not-yet-loaded');
    const project = { id: 'project:source-panel', kind: 'project', title: '<img src=x>', projectId: 'SP-1', status: 'approved', raw: {} };
    root.querySelector('[data-source-panel]').open = true;
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [project] });
    assert.equal(root.querySelector('[data-source-panel]').open, true, 'status refresh keeps an open inventory disclosure open');
    assert.equal(sourceRow('projects').dataset.status, 'imported-this-session');
    assert.match(sourceRow('projects').textContent, /Records: 1/);
    assert.equal(sourceRow('projects').querySelector('img'), null);
    await assert.rejects(app.loadBuildings(), /buildings\.json test failure/);
    assert.equal(sourceRow('buildings.json').dataset.status, 'unavailable');
    await assert.rejects(app.loadBuildings(), /buildings\.json test failure/);
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [] });
    assert.equal(sourceRow('projects').dataset.status, 'not-supplied');
  } finally { app.destroy(); dom.window.close(); }
});

test('both failed sides of the census pair are reported unavailable from structured fetch outcomes', async (t) => {
  for (const failed of ['census_data.json', 'tracts.geojson']) await t.test(failed, async () => {
    const { dom, deps } = makeFixture({ failFiles: [failed] });
    const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
    const root = dom.window.document.getElementById('app');
    try {
      assert.equal(root.querySelector('[data-source-key="tracts.geojson"]').dataset.status, 'unavailable');
      assert.equal(root.querySelector('[data-source-key="census_data.json"]').dataset.status, 'unavailable');
    } finally { app.destroy(); dom.window.close(); }
  });
});

test('a missing normalized census pair value is unavailable rather than loaded', async () => {
  const { dom, deps } = makeFixture();
  deps.normalizeCensus = () => ({ value: null, issues: [] });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  try {
    assert.equal(root.querySelector('[data-source-key="tracts.geojson"]').dataset.status, 'unavailable');
    assert.equal(root.querySelector('[data-source-key="census_data.json"]').dataset.status, 'unavailable');
  } finally { app.destroy(); dom.window.close(); }
});

test('a null normalization result is reported as unavailable', async () => {
  const { dom, deps } = makeFixture();
  deps.normalizeRent = () => ({ value: null, issues: [] });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    assert.equal(dom.window.document.querySelector('[data-source-key="zillow_rent.json"]').dataset.status, 'unavailable');
  } finally { app.destroy(); dom.window.close(); }
});

test('source panel and view-link UI are removed when map startup fails, including late lazy results', async () => {
  const { dom, deps } = makeFixture();
  let resolveBuildings;
  let buildingLoad;
  let oldPanel;
  let observer;
  let panelMutations = 0;
  const loadJson = deps.loadJson;
  deps.loadJson = (name, options) => name === 'buildings.json'
    ? new Promise((resolve) => { resolveBuildings = resolve; })
    : loadJson(name, options);
  deps.createMapView = ({ loadBuildings }) => {
    oldPanel = dom.window.document.querySelector('[data-source-panel]');
    buildingLoad = loadBuildings();
    return Promise.reject(new Error('map creation failed'));
  };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  observer = new dom.window.MutationObserver((records) => { panelMutations += records.length; });
  observer.observe(oldPanel, { childList: true, subtree: true, characterData: true });
  try {
    assert.equal(dom.window.document.querySelector('[data-source-panel]'), null);
    assert.equal(dom.window.document.querySelector('[data-view-link-privacy]'), null);
    assert.match(root.textContent, /Map unavailable/i);
    assert.match(root.textContent, /refresh|check.*map|try again/i);
    resolveBuildings(empty);
    await buildingLoad;
    await tick();
  } finally { app.destroy(); }
  assert.equal(panelMutations, 0);
  observer.disconnect();
  dom.window.close();
});

test('mounted isometric popstate reframes the production Three camera without resetting it on unrelated state', async () => {
  const boundsA = '-74.2,40.7,-74.1,40.8';
  const boundsB = '-74.7,40.1,-74.6,40.2';
  const { dom, deps } = makeFixture({ href: `http://localhost/?nv=1&r=isometric&bbox=${boundsA}` });
  const cameraPositions = [];
  deps.createIsometricView = (options) => createIsometricView({ ...options, makeScene: (sceneOptions) => makeThreeScene({
    ...sceneOptions,
    makeRenderer() {
      const canvas = dom.window.document.createElement('canvas');
      return { domElement: canvas, setPixelRatio() {}, setSize() {},
        render(_scene, camera) { cameraPositions.push(camera.position.toArray()); }, dispose() {} };
    },
  }) });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    for (let attempt = 0; attempt < 60 && !cameraPositions.length; attempt += 1) await tick();
    assert.ok(cameraPositions.length, 'production CPU Three seam rendered the initial camera');
    const initial = cameraPositions.at(-1);
    dom.window.history.replaceState({}, '', `/?nv=1&r=isometric&bbox=${boundsB}`);
    dom.window.dispatchEvent(new dom.window.PopStateEvent('popstate'));
    await tick();
    await tick();
    const restored = cameraPositions.at(-1);
    assert.notDeepEqual(restored, initial, 'a different navigated bbox reframes the active Three camera');
    app.store.dispatch({ type: 'SET_LAYER', layer: 'permits', visible: false });
    await tick();
    assert.deepEqual(cameraPositions.at(-1), restored, 'an unrelated state update retains the restored camera');
  } finally { app.destroy(); dom.window.close(); }
});

test('isometric popstate bounds are applied when scene creation is still pending', async () => {
  const boundsA = '-74.2,40.7,-74.1,40.8';
  const boundsB = '-74.7,40.1,-74.6,40.2';
  const { dom, deps } = makeFixture({ href: `http://localhost/?nv=1&r=isometric&bbox=${boundsA}` });
  let releaseCreation;
  const creationGate = new Promise((resolve) => { releaseCreation = resolve; });
  const cameraPositions = [];
  deps.createIsometricView = async (options) => {
    const view = await createIsometricView({ ...options, makeScene: (sceneOptions) => makeThreeScene({
      ...sceneOptions,
      makeRenderer() {
        const canvas = dom.window.document.createElement('canvas');
        return { domElement: canvas, setPixelRatio() {}, setSize() {},
          render(_scene, camera) { cameraPositions.push(camera.position.toArray()); }, dispose() {} };
      },
    }) });
    await creationGate;
    return view;
  };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    for (let attempt = 0; attempt < 60 && !cameraPositions.length; attempt += 1) await tick();
    assert.ok(cameraPositions.length, 'the real Three scene was created before the app adapter resolved');
    const initial = cameraPositions.at(-1);
    dom.window.history.replaceState({}, '', `/?nv=1&r=isometric&bbox=${boundsB}`);
    dom.window.dispatchEvent(new dom.window.PopStateEvent('popstate'));
    releaseCreation();
    for (let attempt = 0; attempt < 60 && !dom.window.document.getElementById('iso-view').dataset.ready; attempt += 1) await tick();
    assert.notDeepEqual(cameraPositions.at(-1), initial, 'pending app creation receives the latest restored camera bounds');
  } finally { releaseCreation(); app.destroy(); dom.window.close(); }
});

test('leaving a pending isometric restore cancels its bounds before a replacement view is created', async () => {
  const boundsA = '-74.2,40.7,-74.1,40.8';
  const boundsB = '-74.7,40.1,-74.6,40.2';
  const boundsC = { west: -74.4, south: 40.4, east: -74.3, north: 40.5 };
  const { dom, map, deps } = makeFixture({ href: `http://localhost/?nv=1&r=isometric&bbox=${boundsA}` });
  let releaseFirst;
  let firstStarted = false;
  let firstDisposed = false;
  const firstRestored = [];
  let holdMapState = false;
  let releaseMapState;
  const mapStateGate = new Promise((resolve) => { releaseMapState = resolve; });
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  const replacements = [];
  const fitCalls = [];
  const createMap = deps.createMapView;
  deps.createMapView = async (options) => {
    const view = await createMap(options);
    const setState = view.setState.bind(view);
    view.setState = async (state, viewOptions) => {
      if (holdMapState && state.renderer === 'map') await mapStateGate;
      return setState(state, viewOptions);
    };
    return view;
  };
  deps.createIsometricView = async (options) => {
    if (!firstStarted) {
      firstStarted = true;
      await firstGate;
      return { setState() {}, restoreViewBounds(bounds) { firstRestored.push(bounds); },
        destroy() { firstDisposed = true; } };
    }
    const replacement = { initialBounds: { ...options.store.getState().viewBounds }, restored: [],
      setState() {}, restoreViewBounds(bounds) { replacement.restored.push(bounds); }, destroy() {} };
    replacements.push(replacement);
    return replacement;
  };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    for (let attempt = 0; attempt < 60 && !firstStarted; attempt += 1) await tick();
    assert.ok(firstStarted, 'the original lazy isometric factory is pending');

    dom.window.history.replaceState({}, '', `/?nv=1&r=isometric&bbox=${boundsB}`);
    dom.window.dispatchEvent(new dom.window.PopStateEvent('popstate'));
    const fitBounds = map.fitBounds.bind(map);
    map.fitBounds = (bounds, options) => { fitCalls.push(bounds); return fitBounds(bounds, options); };
    holdMapState = true;
    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'map' });
    map.getBounds = () => ({
      getWest: () => -74.4, getSouth: () => 40.4, getEast: () => -74.3, getNorth: () => 40.5,
    });
    map.emit('moveend');
    await tick();
    assert.deepEqual(app.store.getState().viewBounds, boundsC, 'the genuine map pan establishes replacement bounds C');
    releaseMapState();
    for (let attempt = 0; attempt < 60 && fitCalls.length === 0; attempt += 1) await tick();
    assert.equal(fitCalls.some((bounds) => JSON.stringify(bounds) === JSON.stringify([[-74.7, 40.1], [-74.6, 40.2]])),
      false, 'the delayed Map state update cannot fit obsolete popstate bounds B after the user pan');

    holdMapState = false;
    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
    for (let attempt = 0; attempt < 60 && replacements.length === 0; attempt += 1) await tick();
    assert.equal(replacements.length, 1, 'reentering Isometric starts a replacement view');
    assert.deepEqual(replacements[0].initialBounds, boundsC, 'replacement starts at the latest map bounds C');
    assert.deepEqual(replacements[0].restored, [], 'obsolete popstate bounds B are never sent to the replacement');

    releaseFirst();
    for (let attempt = 0; attempt < 60 && !firstDisposed; attempt += 1) await tick();
    assert.equal(firstDisposed, true, 'the abandoned first view is disposed when its factory resolves');
    assert.deepEqual(firstRestored, [], 'the abandoned view also cannot receive a late restore');
    assert.deepEqual(app.store.getState().viewBounds, boundsC, 'releasing the abandoned factory leaves current camera state at C');
    assert.deepEqual(replacements[0].restored, [], 'releasing the old factory cannot restore obsolete bounds later');
  } finally { releaseMapState(); releaseFirst(); app.destroy(); dom.window.close(); }
});

test('hidden map history restoration suppresses fit moveend writes but later real pan replaces the URL', async () => {
  const { dom, map, deps } = makeFixture();
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
    for (let attempt = 0; attempt < 60 && !dom.window.document.getElementById('iso-view').dataset.ready; attempt += 1) await tick();
    let pushes = 0;
    let replaces = 0;
    const history = dom.window.history;
    const originalPush = history.pushState.bind(history);
    const originalReplace = history.replaceState.bind(history);
    history.pushState = (...args) => { pushes += 1; return originalPush(...args); };
    history.replaceState = (...args) => { replaces += 1; return originalReplace(...args); };
    map.resize = (eventData) => { map.cameraCalls.push({ type: 'resize' }); map.emit('moveend', eventData); };
    map.easeTo = (options, eventData) => { map.transitions.push({ type: 'camera', ...options }); map.emit('moveend', eventData); };
    map.fitBounds = (bounds, options, eventData) => {
      map.cameraCalls.push({ type: 'fitBounds', bounds, options });
      map.emit('moveend', eventData);
    };
    const navigatedBounds = '-74.3,40.3,-74.2,40.4';
    history.replaceState({}, '', `/?nv=1&r=map&p=1&bbox=${navigatedBounds}`);
    replaces = 0;
    dom.window.dispatchEvent(new dom.window.PopStateEvent('popstate'));
    for (let attempt = 0; attempt < 60 && !map.cameraCalls.some(({ type }) => type === 'fitBounds'); attempt += 1) await tick();
    await tick();
    assert.equal(pushes, 0);
    assert.equal(replaces, 0, 'programmatic moveend from deferred camera fit must not rewrite history');
    assert.equal(app.store.getState().mapPitch3d, true, 'the restored pitch reaches the real map adapter');
    assert.equal(new URL(dom.window.location.href).searchParams.get('bbox'), navigatedBounds);
    map.emit('moveend');
    await tick();
    assert.equal(pushes, 0);
    assert.equal(replaces, 1, 'a later user pan remains a normal replace operation');
  } finally { app.destroy(); dom.window.close(); }
});

test('a genuine pan during deferred history setup cancels the stale restored map fit', async () => {
  const { dom, map, deps } = makeFixture();
  const createMap = deps.createMapView;
  let releaseMapState;
  const mapStateGate = new Promise((resolve) => { releaseMapState = resolve; });
  let holdMapState = false;
  deps.createMapView = async (options) => {
    const view = await createMap(options);
    const setState = view.setState.bind(view);
    view.setState = async (state, options) => {
      if (holdMapState && state.renderer === 'map') await mapStateGate;
      return setState(state, options);
    };
    return view;
  };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
    for (let attempt = 0; attempt < 60 && !dom.window.document.getElementById('iso-view').dataset.ready; attempt += 1) await tick();
    const history = dom.window.history;
    let replaces = 0;
    const originalReplace = history.replaceState.bind(history);
    history.replaceState = (...args) => { replaces += 1; return originalReplace(...args); };
    holdMapState = true;
    history.replaceState({}, '', '/?nv=1&r=map&bbox=-74.3,40.3,-74.2,40.4');
    replaces = 0;
    dom.window.dispatchEvent(new dom.window.PopStateEvent('popstate'));
    await tick();
    map.emit('moveend');
    const userBounds = { west: -74.25, south: 40.68, east: -74.09, north: 40.78 };
    assert.deepEqual(app.store.getState().viewBounds, userBounds, 'the genuine pan becomes the current camera state');
    releaseMapState();
    for (let attempt = 0; attempt < 60 && replaces === 0; attempt += 1) await tick();
    assert.equal(map.cameraCalls.some(({ type }) => type === 'fitBounds'), false,
      'the older history request does not fit over the newer user pan');
    assert.deepEqual(app.store.getState().viewBounds, userBounds);
    assert.equal(replaces, 1, 'the newer pan is written once after restoration work settles');
  } finally { releaseMapState(); app.destroy(); dom.window.close(); }
});

test('a deliberate pitch control during deferred restoration cancels the stale fit and stays untagged', async () => {
  const { dom, map, deps } = makeFixture();
  const createMap = deps.createMapView;
  const releases = [];
  let holdMapState = false;
  deps.createMapView = async (options) => {
    const view = await createMap(options);
    const setState = view.setState.bind(view);
    view.setState = async (state, viewOptions) => {
      if (holdMapState && state.renderer === 'map') await new Promise((resolve) => releases.push(resolve));
      return setState(state, viewOptions);
    };
    return view;
  };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
    for (let attempt = 0; attempt < 60 && !dom.window.document.getElementById('iso-view').dataset.ready; attempt += 1) await tick();
    const history = dom.window.history;
    const originalReplace = history.replaceState.bind(history);
    const originalPush = history.pushState.bind(history);
    let pushes = 0;
    history.pushState = (...args) => { pushes += 1; return originalPush(...args); };
    const pitchEvents = [];
    map.easeTo = (options, eventData) => {
      map.transitions.push({ type: 'camera', ...options });
      pitchEvents.push(eventData);
      queueMicrotask(() => map.emit('moveend', eventData));
    };
    holdMapState = true;
    originalReplace({}, '', '/?nv=1&r=map&p=0&bbox=-74.3,40.3,-74.2,40.4');
    dom.window.dispatchEvent(new dom.window.PopStateEvent('popstate'));
    for (let attempt = 0; attempt < 60 && releases.length < 2; attempt += 1) await tick();
    assert.ok(releases.length >= 2, 'map state and camera fit are waiting on the adapter gate');
    app.store.dispatch({ type: 'SET_MAP_PITCH_3D', enabled: true });
    holdMapState = false;
    releases.splice(0).forEach((release) => release());
    for (let attempt = 0; attempt < 60 && !pitchEvents.length; attempt += 1) await tick();
    await tick();
    assert.equal(pitchEvents.at(-1), undefined, 'the deliberate pitch motion is not tagged as restoration-origin');
    assert.equal(map.lastFitBounds, undefined, 'the delayed stale bbox does not overwrite the pitch control');
    assert.equal(app.store.getState().mapPitch3d, true);
    assert.ok(pushes >= 1, 'the user pitch action is written to history after the pending restore settles');
  } finally { releases.splice(0).forEach((release) => release()); app.destroy(); dom.window.close(); }
});

test('a newer popstate supersedes an older deferred map camera restore', async () => {
  const { dom, map, deps } = makeFixture();
  const createMap = deps.createMapView;
  const releases = [];
  let holdMapState = false;
  deps.createMapView = async (options) => {
    const view = await createMap(options);
    const setState = view.setState.bind(view);
    view.setState = async (state, options) => {
      if (holdMapState && state.renderer === 'map') await new Promise((resolve) => releases.push(resolve));
      return setState(state, options);
    };
    return view;
  };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    app.store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
    for (let attempt = 0; attempt < 60 && !dom.window.document.getElementById('iso-view').dataset.ready; attempt += 1) await tick();
    const history = dom.window.history;
    let pushes = 0;
    let replaces = 0;
    const originalPush = history.pushState.bind(history);
    const originalReplace = history.replaceState.bind(history);
    history.pushState = (...args) => { pushes += 1; return originalPush(...args); };
    history.replaceState = (...args) => { replaces += 1; return originalReplace(...args); };
    const restore = (bbox) => {
      originalReplace({}, '', `/?nv=1&r=map&bbox=${bbox}`);
      dom.window.dispatchEvent(new dom.window.PopStateEvent('popstate'));
    };
    holdMapState = true;
    restore('-74.3,40.3,-74.2,40.4');
    for (let attempt = 0; attempt < 60 && releases.length < 2; attempt += 1) await tick();
    const firstCount = releases.length;
    assert.ok(firstCount >= 2, 'the first navigation has pending adapter work');
    restore('-74.6,40.1,-74.5,40.2');
    for (let attempt = 0; attempt < 60 && releases.length < firstCount + 1; attempt += 1) await tick();
    const secondCount = releases.length - firstCount;
    assert.ok(secondCount >= 1, 'the newer navigation has its own pending adapter work');
    releases.slice(0, firstCount).forEach((release) => release());
    await tick();
    assert.equal(map.lastFitBounds, undefined,
      'completion of the older restore cannot fit its obsolete bbox');
    releases.slice(firstCount).forEach((release) => release());
    for (let attempt = 0; attempt < 60 && !map.lastFitBounds; attempt += 1) await tick();
    assert.deepEqual(map.lastFitBounds, [[[-74.6, 40.1], [-74.5, 40.2]], { duration: 0, padding: 32 }]);
    assert.equal(pushes + replaces, 0, 'both history restorations remain read-only');
  } finally { releases.forEach((release) => release()); app.destroy(); dom.window.close(); }
});

test('source inventory keeps connected focus across unchanged render and lazy status updates', async () => {
  const { dom, deps } = makeFixture();
  let resolveBuildings;
  const loadJson = deps.loadJson;
  deps.loadJson = (name, options) => name === 'buildings.json'
    ? new Promise((resolve) => { resolveBuildings = resolve; })
    : loadJson(name, options);
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  try {
    const officialLink = root.querySelector('[data-source-key="official"] a');
    officialLink.focus();
    app.store.dispatch({ type: 'SET_LAYER', layer: 'permits', visible: false });
    assert.equal(officialLink.isConnected, true, 'unchanged source rows keep the original link node');
    assert.equal(dom.window.document.activeElement, officialLink, 'unrelated store updates keep keyboard focus');
    const pending = app.loadBuildings();
    await tick();
    assert.equal(dom.window.document.activeElement?.closest('[data-source-key]')?.dataset.sourceKey, 'official',
      'a real Loading transition restores focus to the same source link');
    resolveBuildings(empty);
    await pending;
    await tick();
    assert.equal(root.querySelector('[data-source-key="buildings.json"]').dataset.status, 'loaded');
    assert.equal(dom.window.document.activeElement?.closest('[data-source-key]')?.dataset.sourceKey, 'official',
      'the loaded transition keeps keyboard position on its source link');
  } finally { app.destroy(); dom.window.close(); }
});

test('a lazy building result arriving after destroy does not update the detached source panel', async () => {
  const { dom, deps } = makeFixture();
  let resolveBuildings;
  const loadJson = deps.loadJson;
  deps.loadJson = (name, options) => name === 'buildings.json'
    ? new Promise((resolve) => { resolveBuildings = resolve; })
    : loadJson(name, options);
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const pending = app.loadBuildings();
  await Promise.resolve();
  const root = dom.window.document.getElementById('app');
  const panel = root.querySelector('[data-source-panel]');
  assert.equal(root.querySelector('[data-source-key="buildings.json"]').dataset.status, 'loading');
  let panelMutations = 0;
  const observer = new dom.window.MutationObserver((records) => { panelMutations += records.length; });
  observer.observe(panel, { childList: true, subtree: true, characterData: true });
  app.destroy();
  resolveBuildings(empty);
  await pending;
  await tick();
  observer.disconnect();
  assert.equal(root.querySelector('[data-source-panel]'), null);
  assert.equal(panelMutations, 0, 'late outcomes must not rerender the detached panel');
  dom.window.close();
});

test('copy-link fallback is safe and the canonical URL omits private and session view details', async () => {
  const { dom, deps } = makeFixture({ href: 'http://localhost/?token=private#secret' });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  try {
    const project = { id: 'project:private-id', kind: 'project', title: 'Private project', projectId: 'P-PRIVATE', status: 'approved', raw: {} };
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [project] });
    app.store.dispatch({ type: 'SELECT', id: project.id });
    const search = root.querySelector('[data-search-input]');
    search.value = 'private search words';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    assert.equal(root.querySelector('[data-view-link-fallback-label]').hidden, true);
    root.querySelector('[data-copy-view-link]').click();
    await tick();
    const fallback = root.querySelector('[data-view-link-fallback]');
    assert.equal(fallback.hidden, false);
    assert.equal(root.querySelector('[data-view-link-fallback-label]').hidden, false);
    assert.equal(dom.window.document.activeElement, fallback);
    const link = new URL(fallback.value);
    assert.equal(link.searchParams.get('nv'), '1');
    assert.equal(link.searchParams.has('token'), false);
    assert.equal(link.hash, '');
    assert.doesNotMatch(fallback.value, /private-id|P-PRIVATE|private%20search/i);
    assert.match(root.querySelector('[data-view-link-privacy]').textContent, /leaves out your search, selection, and files imported/i);
    assert.match(root.querySelector('[data-view-link-status]').textContent, /copy it manually/i);
  } finally { app.destroy(); dom.window.close(); }
});

test('Copy view link uses the available clipboard and reports success', async () => {
  const { dom, deps } = makeFixture();
  let copied = '';
  Object.defineProperty(dom.window.navigator, 'clipboard', {
    configurable: true, value: { writeText: async (value) => { copied = value; } },
  });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  try {
    root.querySelector('[data-copy-view-link]').click();
    await tick();
    assert.match(copied, /[?&]nv=1/);
    assert.equal(root.querySelector('[data-view-link-fallback]').hidden, true);
    assert.equal(root.querySelector('[data-view-link-fallback-label]').hidden, true);
    assert.match(root.querySelector('[data-view-link-status]').textContent, /View link copied/);
  } finally { app.destroy(); dom.window.close(); }
});

test('late clipboard completion after destroy does not update view-link UI', async () => {
  const { dom, deps } = makeFixture();
  let resolveCopy;
  Object.defineProperty(dom.window.navigator, 'clipboard', {
    configurable: true, value: { writeText: () => new Promise((resolve) => { resolveCopy = resolve; }) },
  });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  const status = root.querySelector('[data-view-link-status]');
  let statusChanges = 0;
  const observer = new dom.window.MutationObserver((records) => { statusChanges += records.length; });
  observer.observe(status, { childList: true, characterData: true, subtree: true });
  root.querySelector('[data-copy-view-link]').click();
  await Promise.resolve();
  app.destroy();
  resolveCopy();
  await tick();
  observer.disconnect();
  assert.equal(statusChanges, 0);
  dom.window.close();
});

test('initial map URL bounds resize and fit the visible map, while Isometric defers map fit', async (t) => {
  const bounds = 'bbox=-74.2,40.7,-74.1,40.8';
  await t.test('map entry', async () => {
    const { dom, map, deps } = makeFixture({ href: `http://localhost/?nv=1&${bounds}` });
    const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
    try {
      assert.deepEqual(map.lastFitBounds, [[[-74.2, 40.7], [-74.1, 40.8]], { duration: 0, padding: 32 }]);
      assert.deepEqual(map.focusOperations.slice(-2).map(([name]) => name), ['resize', 'fitBounds']);
      assert.equal(map.fitBoundsVisible, true);
    } finally { app.destroy(); dom.window.close(); }
  });
  await t.test('isometric entry', async () => {
    const { dom, map, deps } = makeFixture({ href: `http://localhost/?nv=1&r=isometric&${bounds}` });
    const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
    try {
      assert.equal(map.lastFitBounds, undefined, 'a hidden Map is not fitted during Isometric startup');
      app.store.dispatch({ type: 'SET_RENDERER', renderer: 'map' });
      for (let attempt = 0; attempt < 20 && !map.lastFitBounds; attempt += 1) await tick();
      assert.deepEqual(map.lastFitBounds, [[[-74.2, 40.7], [-74.1, 40.8]], { duration: 0, padding: 32 }]);
      assert.equal(map.fitBoundsVisible, true);
    } finally { app.destroy(); dom.window.close(); }
  });
});

test('initial camera ignores bbox unless a supported version 1 link owns it', async (t) => {
  for (const query of ['?bbox=-74.2,40.7,-74.1,40.8', '?nv=2&bbox=-74.2,40.7,-74.1,40.8']) await t.test(query, async () => {
    const { dom, map, deps } = makeFixture({ href: `http://localhost/${query}` });
    const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
    try { assert.equal(map.lastFitBounds, undefined); }
    finally { app.destroy(); dom.window.close(); }
  });
});

test('a failed bounds restoration exposes a visible view-link issue', async () => {
  const { dom, deps } = makeFixture({ href: 'http://localhost/?nv=1&bbox=-74.2,40.7,-74.1,40.8' });
  const createView = deps.createMapView;
  deps.createMapView = async (options) => {
    const view = await createView(options);
    view.fitViewBounds = () => false;
    return view;
  };
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  try {
    assert.match(dom.window.document.querySelector('[data-view-link-issues]').textContent, /map bounds could not be restored/i);
  } finally { app.destroy(); dom.window.close(); }
});

test('Back/Forward restores the shared view, preserves imports and search, and cancels pending focus without pushing', async () => {
  const { dom, map, deps, releaseMapState } = makeFixture({ deferMapState: true });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  try {
    const project = { id: 'project:history', kind: 'project', title: 'History project', projectId: 'H-1', status: 'approved',
      geometry: { type: 'Point', coordinates: [-74.16, 40.74] }, coordinates: [-74.16, 40.74], raw: {} };
    app.store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [project] });
    const search = root.querySelector('[data-search-input]');
    search.value = 'History project';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    root.querySelector('[data-search-result="project:history"]').click();
    await tick();
    const history = dom.window.history;
    let pushes = 0;
    let replaces = 0;
    const originalPush = history.pushState.bind(history);
    const originalReplace = history.replaceState.bind(history);
    history.pushState = (...args) => { pushes += 1; return originalPush(...args); };
    history.replaceState = (...args) => { replaces += 1; return originalReplace(...args); };
    history.replaceState({}, '', '/?nv=1&r=map&bm=dark&layers=permits&pt=Demolition&bbox=-74.22,40.69,-74.11,40.77');
    replaces = 0;
    dom.window.dispatchEvent(new dom.window.PopStateEvent('popstate'));
    await tick();
    releaseMapState();
    await tick();
    await tick();
    assert.equal(app.store.getState().basemap, 'dark');
    assert.equal(app.store.getState().permitFilter.type, 'Demolition');
    assert.equal(app.store.getState().visible.permits, true);
    assert.equal(app.store.getState().visible.projects, false);
    assert.equal(app.store.getState().selectedId, null);
    assert.equal(app.store.getState().imports.projects.length, 1);
    assert.equal(search.value, 'History project');
    assert.equal(pushes, 0, 'popstate restoration must not append another history entry');
    assert.equal(replaces, 0, 'popstate restoration must not replace the navigated entry');
    assert.deepEqual(map.lastFitBounds, [[[-74.22, 40.69], [-74.11, 40.77]], { duration: 0, padding: 32 }]);
    assert.deepEqual(map.focusOperations.filter(([kind]) => kind === 'flyTo'), [], 'the pre-navigation search focus is canceled');
  } finally { app.destroy(); dom.window.close(); }
});

test('downloads contain only the active permit filter and invalid filters cannot create object URLs', async () => {
  const { dom, deps } = makeFixture();
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  const view = dom.window;
  const downloads = [];
  const revoked = [];
  let nextTimerId = 0;
  const scheduledTimers = new Map();
  view.URL.createObjectURL = (blob) => { downloads.push(blob); return `blob:fixture-${downloads.length}`; };
  view.URL.revokeObjectURL = (url) => revoked.push(url);
  view.setTimeout = (callback, delay) => {
    const id = ++nextTimerId;
    scheduledTimers.set(id, { callback, delay });
    return id;
  };
  view.clearTimeout = (id) => scheduledTimers.delete(id);
  view.HTMLAnchorElement.prototype.click = function click() { this.dataset.clicked = 'true'; };
  const readBlob = (blob) => new Promise((resolve, reject) => {
    const reader = new view.FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
  try {
    const records = app.getRegistry();
    const candidate = [...records.values()].find((item) => item.kind === 'permit' && item.coordinates);
    assert.ok(candidate);
    const filter = { type: candidate.type, from: candidate.date, to: candidate.date };
    app.store.dispatch({ type: 'SET_PERMIT_FILTER', filter });
    root.querySelector('[data-search-input]').value = candidate.permitNo;
    root.querySelector('[data-search-input]').dispatchEvent(new view.Event('input', { bubbles: true }));
    assert.deepEqual(app.store.getState().permitFilter, filter, 'search input does not modify export scope');
    root.querySelector('[data-export-kind="permits"][data-export-format="csv"]').click();
    assert.equal(downloads.length, 1);
    const csv = await readBlob(downloads[0]);
    const exportedAt = csv.split('\r\n')[1].split(',')[13];
    const activeExport = createPermitExport([...records.values()].filter((item) => item.kind === 'permit'), filter, {
      format: 'csv', latestDate: '2026-11-24', exportedAt,
    });
    assert.equal(csv, activeExport.body);
    assert.match(root.querySelector('[data-export-status="permits"]').textContent, /filtered permit/);
    assert.deepEqual(revoked, [], 'URL remains available briefly after the initiating click');
    const [firstTimerId, firstTimer] = [...scheduledTimers.entries()][0];
    assert.ok(firstTimer.delay >= 1000, 'URL grace period is long enough for browser download consumption');
    scheduledTimers.delete(firstTimerId);
    firstTimer.callback();
    assert.deepEqual(revoked, ['blob:fixture-1']);

    root.querySelector('[data-export-kind="permits"][data-export-format="geojson"]').click();
    const geojson = JSON.parse(await readBlob(downloads[1]));
    const geojsonExport = createPermitExport([...records.values()].filter((item) => item.kind === 'permit'), filter, {
      format: 'geojson', latestDate: '2026-11-24', exportedAt,
    });
    assert.deepEqual(geojson.features.map((feature) => feature.geometry.coordinates),
      JSON.parse(geojsonExport.body).features.map((feature) => feature.geometry.coordinates));
    assert.ok(geojson.features.every((feature) => feature.geometry.coordinates[0] < 0));

    app.store.dispatch({ type: 'SET_PERMIT_FILTER', filter: { type: 'All', from: '2026-02-01', to: '2026-01-01' } });
    assert.equal(root.querySelector('[data-export-kind="permits"][data-export-format="csv"]').disabled, true);
    assert.equal(root.querySelector('[data-export-kind="permits"][data-export-format="geojson"]').disabled, true);
    root.querySelector('[data-export-kind="permits"][data-export-format="csv"]').click();
    root.querySelector('[data-export-kind="permits"][data-export-format="geojson"]').click();
    assert.equal(downloads.length, 2, 'invalid date range creates no download URL');
    assert.equal(scheduledTimers.size, 1, 'the successful GeoJSON download still has a pending grace timer');
    app.destroy();
    assert.deepEqual(revoked, ['blob:fixture-1', 'blob:fixture-2'], 'teardown revokes outstanding download URLs');
    assert.equal(scheduledTimers.size, 0, 'teardown cancels outstanding timers');
  } finally {
    app.destroy();
    dom.window.close();
  }
});

test('activity and housing CSV downloads use their exact record scopes and persistent controls', async () => {
  const { dom, deps } = makeFixture();
  const sites = [
    { id: 'housing-site:2', kind: 'housing_site', sourceObjectId: '2', title: 'Second site', address: '2 Broad St', ward: '1', projectId: null, parcelId: null, coordinates: [-74.2, 40.7] },
    { id: 'housing-site:11', kind: 'housing_site', sourceObjectId: '11', title: 'Eleventh site', address: '11 Broad St', ward: '2', projectId: 'P-11', parcelId: null, coordinates: [-74.21, 40.71] },
  ];
  deps.loadHousingSites = async () => ({ value: { records: sites, geojson: { type: 'FeatureCollection', features: sites.map((record) => ({
    type: 'Feature', id: record.id, geometry: { type: 'Point', coordinates: record.coordinates },
    properties: { appId: record.id, kind: 'housing_site', title: record.title },
  })) } }, issues: [] });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  const view = dom.window;
  const created = [];
  const links = [];
  const revoked = [];
  view.URL.createObjectURL = (blob) => { const url = `blob:export-${created.length + 1}`; created.push({ blob, url }); return url; };
  view.URL.revokeObjectURL = (url) => revoked.push(url);
  view.setTimeout = (callback) => ({ callback });
  view.clearTimeout = () => {};
  view.HTMLAnchorElement.prototype.click = function click() { links.push({ filename: this.download, href: this.href }); };
  const readBlob = (blob) => new Promise((resolve, reject) => {
    const reader = new view.FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
  try {
    const activityButton = root.querySelector('[data-export-kind="permit-activity"]');
    assert.ok(activityButton);
    const details = root.querySelector('[data-permit-activity]');
    assert.equal(activityButton.parentElement, details);
    details.open = true;
    activityButton.focus();
    const permits = [...app.getRegistry().values()].filter((record) => record.kind === 'permit');
    const first = permits.find((record) => record.coordinates);
    assert.ok(first);
    const filter = { type: first.type, from: first.date, to: first.date };
    app.store.dispatch({ type: 'SET_PERMIT_FILTER', filter });
    assert.equal(root.querySelector('[data-export-kind="permit-activity"]'), activityButton);
    assert.equal(view.document.activeElement, activityButton, 'filter changes preserve focus on the persistent activity action');
    app.store.dispatch({ type: 'SELECT', id: first.id });
    app.store.dispatch({ type: 'SET_VIEW_BOUNDS', bounds: { west: -74.3, south: 40.6, east: -74.1, north: 40.8 } });
    assert.equal(root.querySelector('[data-export-kind="permit-activity"]'), activityButton);
    activityButton.click();
    assert.equal(links[0].filename, `newark-permit-activity-${first.type.toLowerCase()}-${first.date}-${first.date}.csv`);
    assert.equal(created[0].blob.type, 'text/csv;charset=utf-8');
    const activityCsv = await readBlob(created[0].blob);
    assert.match(activityCsv, /^row_kind,month,total,New,Alteration,Demolition,Addition,/);
    assert.match(activityCsv, /matching_record_count/);
    const exportedAt = activityCsv.split('\r\n')[1].split(',')[16];
    const observed = permits.map((record) => record.date).sort();
    assert.equal(activityCsv, createPermitActivityCsv(permits, filter, {
      available: true, sourceRange: { from: observed[0], to: observed.at(-1) }, latestDate: '2026-11-24', exportedAt,
    }).body, 'activity download body matches the normalized permit selector and current filter');
    assert.match(activityCsv, new RegExp(`\\nmetadata,,,,,,,${permits.filter((record) => record.type === filter.type && record.date === filter.from).length},`));
    assert.match(root.querySelector('[data-export-status="permit-activity"]').textContent, /1 month/i);
    assert.match(root.querySelector('[data-export-status="permit-activity"]').textContent, /matching permit records?/i);
    assert.doesNotMatch(root.querySelector('[data-export-status="permit-activity"]').textContent, /zero-row/i);

    root.querySelector('[data-export-kind="permit-ward"]').click();
    assert.equal(links[1].filename, 'newark-permit-wards-' + filter.type.toLowerCase() + '-' + filter.from + '-' + filter.to + '.csv');
    assert.equal(created[1].blob.type, 'text/csv;charset=utf-8');
    const wardCsv = await readBlob(created[1].blob);
    assert.match(wardCsv, /^ward,count,filter_type,filter_from,filter_to,/);
    assert.match(wardCsv, /provenance_note/);
    const wardExportedAt = wardCsv.split('\r\n')[1].split(',')[5];
    assert.equal(wardCsv, createPermitWardCsv(permits, filter, { available: true, exportedAt: wardExportedAt }).body);
    assert.match(root.querySelector('[data-export-status="permit-ward"]').textContent, /filtered permit records by ward/i);

    root.querySelector('[data-search-input]').value = 'Eleventh site';
    root.querySelector('[data-search-input]').dispatchEvent(new view.Event('input', { bubbles: true }));
    assert.equal(root.querySelectorAll('[data-search-result]').length, 1, 'the search is restricted to one site');
    assert.equal(root.querySelector('[data-layer="housingSites"]').checked, false, 'source point layer remains hidden');
    root.querySelector('[data-export-kind="housing-sites"]').click();
    assert.equal(links[2].filename, 'city-linked-housing-tracker-sites.csv');
    assert.equal(created[2].blob.type, 'text/csv;charset=utf-8');
    const housingCsv = await readBlob(created[2].blob);
    assert.match(housingCsv, /housing-site:2/);
    assert.match(housingCsv, /housing-site:11/);
    assert.match(housingCsv, /source_retrieved_at,source_sha256/);
    assert.equal(housingCsv.includes('Second site') && housingCsv.includes('Eleventh site'), true,
      'housing export includes all loaded points independent of the layer and search');
    const housingExportedAt = housingCsv.split('\r\n')[1].split(',')[12];
    assert.equal(housingCsv, createHousingSitesCsv(sites, { available: true, exportedAt: housingExportedAt }).body);
    assert.equal(housingCsv.split('\r\n').length, sites.length + 1, 'the header is followed by every loaded source point');
    assert.match(root.querySelector('[data-export-status="housing-sites"]').textContent, /housing tracker source points/i);
    root.querySelector('[data-export-kind="sources"]').click();
    assert.equal(links[3].filename, 'newark-source-inventory.csv');
    assert.equal(created[3].blob.type, 'text/csv;charset=utf-8');
    const sourceCsv = await readBlob(created[3].blob);
    assert.match(sourceCsv, /^key,label,status,count,scope,publisher,vintage,retrieved_on,integrity_captured_on,sha256,source_url,note,exported_at/);
    assert.match(sourceCsv, /permits\.json/);
    assert.match(root.querySelector('[data-export-status="sources"]').textContent, /source inventory rows/i);
    assert.deepEqual(revoked, [], 'download URLs remain alive during the browser grace period');
  } finally { app.destroy(); dom.window.close(); }
  assert.deepEqual(revoked, created.map((download) => download.url), 'destroy immediately revokes outstanding activity and housing URLs');
});

test('analytics CSV download carries the supplied rent history and live status', async () => {
  const { dom, deps } = makeFixture();
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  const created = [];
  const links = [];
  dom.window.URL.createObjectURL = (blob) => { const url = `blob:analytics-${created.length + 1}`; created.push({ blob, url }); return url; };
  dom.window.URL.revokeObjectURL = () => {};
  dom.window.setTimeout = (callback) => ({ callback });
  dom.window.clearTimeout = () => {};
  dom.window.HTMLAnchorElement.prototype.click = function click() { links.push({ filename: this.download }); };
  const readBlob = (blob) => new Promise((resolve, reject) => {
    const reader = new dom.window.FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
  try {
    const button = root.querySelector('[data-export-kind="analytics"]');
    assert.ok(button);
    assert.equal(button.disabled, false);
    button.click();
    assert.equal(links[0].filename, 'newark-analytics.csv');
    assert.equal(created[0].blob.type, 'text/csv;charset=utf-8');
    const csv = await readBlob(created[0].blob);
    assert.match(csv, /^row_kind,tract,year,/);
    assert.match(csv, /rent geography and units are unverified/);
    assert.match(root.querySelector('[data-export-status="analytics"]').textContent, /analytics rows/i);
  } finally { app.destroy(); dom.window.close(); }
});

test('unavailable sources and invalid permit filters are guarded even for dispatched disabled export buttons', async () => {
  const { dom, deps } = makeFixture({ failFiles: ['permits.json'] });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  const urls = [];
  dom.window.URL.createObjectURL = () => { urls.push('created'); return 'blob:unexpected'; };
  dom.window.URL.revokeObjectURL = () => {};
  const dispatchClick = (button) => button.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  try {
    const permitCsv = root.querySelector('[data-export-kind="permits"][data-export-format="csv"]');
    const permitGeoJson = root.querySelector('[data-export-kind="permits"][data-export-format="geojson"]');
    const activity = root.querySelector('[data-export-kind="permit-activity"]');
    const housing = root.querySelector('[data-export-kind="housing-sites"]');
    assert.ok([permitCsv, permitGeoJson, activity, housing].every(Boolean));
    assert.ok([permitCsv, permitGeoJson, activity, housing].every((button) => button.disabled));
    dispatchClick(permitCsv);
    assert.match(root.querySelector('[data-export-status="permits"]').textContent, /Permit CSV unavailable/i);
    dispatchClick(permitGeoJson);
    assert.match(root.querySelector('[data-export-status="permits"]').textContent, /Permit GeoJSON unavailable/i);
    dispatchClick(activity);
    assert.match(root.querySelector('[data-export-status="permit-activity"]').textContent, /Monthly permit activity CSV unavailable/i);
    dispatchClick(housing);
    assert.match(root.querySelector('[data-export-status="housing-sites"]').textContent, /Housing tracker source points CSV unavailable/i);
    assert.deepEqual(urls, [], 'no unavailable permit or housing route creates an object URL');
    assert.match(root.querySelector('[data-export-status="housing-sites"]').textContent, /housing.*unavailable/i);
  } finally { app.destroy(); dom.window.close(); }

  const valid = makeFixture();
  const availableApp = await startApp({ root: valid.dom.window.document.getElementById('app'), deps: valid.deps });
  const availableRoot = valid.dom.window.document.getElementById('app');
  const invalidUrls = [];
  valid.dom.window.URL.createObjectURL = () => { invalidUrls.push('created'); return 'blob:invalid'; };
  valid.dom.window.URL.revokeObjectURL = () => {};
  try {
    availableApp.store.dispatch({ type: 'SET_PERMIT_FILTER', filter: { type: 'All', from: '2026-02-02', to: '2026-02-01' } });
    for (const button of availableRoot.querySelectorAll('[data-export-kind="permits"], [data-export-kind="permit-activity"]')) {
      assert.equal(button.disabled, true);
      dispatchClick(button);
    }
    assert.deepEqual(invalidUrls, [], 'an invalid filter cannot export even when a disabled control receives an event');
    assert.match(availableRoot.querySelector('[data-export-status="permits"]').textContent, /on or before/i);
  } finally { availableApp.destroy(); valid.dom.window.close(); }
});

test('available permit activity permits a valid zero-match CSV download', async () => {
  const { dom, deps } = makeFixture();
  deps.normalizePermits = () => noIssues({ records: [
    { id: 'permit:fixture', kind: 'permit', permitNo: 'fixture', type: 'New', date: '2025-01-01', coordinates: [-74.2, 40.7] },
  ], geojson: empty, latestDate: '2025-01-01' });
  const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
  const root = dom.window.document.getElementById('app');
  const downloads = [];
  dom.window.URL.createObjectURL = (blob) => { downloads.push(blob); return `blob:zero-${downloads.length}`; };
  dom.window.URL.revokeObjectURL = () => {};
  dom.window.setTimeout = () => 1;
  dom.window.clearTimeout = () => {};
  dom.window.HTMLAnchorElement.prototype.click = function click() {};
  try {
    app.store.dispatch({ type: 'SET_PERMIT_FILTER', filter: { type: 'All', from: '2025-02-01', to: '2025-02-01' } });
    const button = root.querySelector('[data-export-kind="permit-activity"]');
    assert.equal(button.disabled, false);
    button.click();
    assert.equal(downloads.length, 1);
    const text = await new Promise((resolve, reject) => {
      const reader = new dom.window.FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsText(downloads[0]);
    });
    assert.match(text, /^row_kind,month/);
    assert.equal(text.split('\r\n').length, 2, 'a valid range outside observed source dates retains metadata without zero months');
    assert.match(root.querySelector('[data-export-status="permit-activity"]').textContent, /0 months/i);
    assert.match(root.querySelector('[data-export-status="permit-activity"]').textContent, /0 matching permit records/i);
    assert.doesNotMatch(root.querySelector('[data-export-status="permit-activity"]').textContent, /zero-row/i);

    app.store.dispatch({ type: 'SET_PERMIT_FILTER', filter: { type: 'Demolition', from: '2025-01-01', to: '2025-01-01' } });
    button.click();
    assert.equal(downloads.length, 2);
    const monthlyZero = await new Promise((resolve, reject) => {
      const reader = new dom.window.FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsText(downloads[1]);
    });
    assert.match(monthlyZero, /month,2025-01,0,0,0,0,0,/,
      'a zero-match permit filter retains its selected month with explicit zero values');
    assert.match(root.querySelector('[data-export-status="permit-activity"]').textContent, /1 month/i);
    assert.match(root.querySelector('[data-export-status="permit-activity"]').textContent, /0 matching permit records/i);
    assert.doesNotMatch(root.querySelector('[data-export-status="permit-activity"]').textContent, /zero-row/i);
  } finally { app.destroy(); dom.window.close(); }
});

test('Blob, object URL, and anchor click failures report no success and release created URLs', async (t) => {
  for (const failurePoint of ['Blob', 'object URL', 'anchor click']) await t.test(failurePoint, async () => {
    const { dom, deps } = makeFixture();
    const app = await startApp({ root: dom.window.document.getElementById('app'), deps });
    const root = dom.window.document.getElementById('app');
    const created = [];
    const revoked = [];
    dom.window.URL.createObjectURL = () => { if (failurePoint === 'object URL') throw new Error('unsafe internal detail'); const url = 'blob:will-fail'; created.push(url); return url; };
    dom.window.URL.revokeObjectURL = (url) => revoked.push(url);
    dom.window.setTimeout = () => 1;
    dom.window.clearTimeout = () => {};
    if (failurePoint === 'Blob') dom.window.Blob = function BlobFailure() { throw new Error('unsafe internal detail'); };
    if (failurePoint === 'anchor click') dom.window.HTMLAnchorElement.prototype.click = function clickFailure() { throw new Error('unsafe internal detail'); };
    try {
      const button = root.querySelector('[data-export-kind="permits"][data-export-format="csv"]');
      button.click();
      const status = root.querySelector('[data-export-status="permits"]').textContent;
      assert.match(status, /download failed/i);
      assert.doesNotMatch(status, /unsafe internal detail/);
      assert.doesNotMatch(status, /downloaded/i);
      if (failurePoint === 'anchor click') assert.deepEqual(revoked, created, 'a URL created before a failing click is revoked immediately');
      if (failurePoint !== 'anchor click') assert.deepEqual(revoked, []);
    } finally { app.destroy(); dom.window.close(); }
  });
});
