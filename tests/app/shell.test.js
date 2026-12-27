import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { mountShell } from '../../src/shared/ui/shell.js';
import { showDetails } from '../../src/shared/ui/details.js';
import { createStore, initialState } from '../../src/app/store.js';

test('shell creates the responsive accessible control contract', () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.getElementById('app');
  const store = createStore(initialState);
  const shell = mountShell(root, store);
  for (const id of ['sidebar', 'map-view', 'iso-view', 'analytics-panel', 'details-panel', 'app-status', 'permit-type-filter', 'permit-date-filter']) {
    assert.ok(root.querySelector(`#${id}`), `expected #${id}`);
  }
  for (const id of ['project-status-filter', 'census-metric-filter', 'census-year-filter']) assert.ok(root.querySelector(`#${id}`), `expected #${id}`);
  const isoHelp = root.querySelector('#iso-view .iso-help');
  assert.match(isoHelp.textContent, /approximate/i);
  assert.match(isoHelp.textContent, /height units and source are unverified/i);
  assert.match(isoHelp.textContent, /2,500/);
  assert.equal(root.querySelector('#app-status').getAttribute('aria-live'), 'polite');
  assert.deepEqual([...root.querySelectorAll('input[data-import-kind]')].map((input) => input.dataset.importKind),
    ['projects', 'vacancies', 'pilot', 'pilot-agreements', 'municipalities']);
  assert.deepEqual([...root.querySelectorAll('[data-import-issues]')].map((list) => list.dataset.importIssues),
    ['projects', 'vacancies', 'pilot', 'pilot-agreements', 'municipalities']);
  assert.match(root.querySelector('[data-catalog-status="pilot"]').textContent, /PILOT.*GeoJSON/);
  assert.match(root.querySelector('[data-catalog-status="municipalities"]').textContent, /municipal.*GeoJSON/i);
  assert.equal(root.querySelector('[data-import-kind="projects"]').accept, '.csv,text/csv');
  assert.match(root.querySelector('[data-import-kind="pilot"]').accept, /geojson/);
  root.querySelector('#project-status-filter').value = 'approved';
  root.querySelector('#project-status-filter').dispatchEvent(new dom.window.Event('change'));
  root.querySelector('#census-metric-filter').value = 'renter_share';
  root.querySelector('#census-metric-filter').dispatchEvent(new dom.window.Event('change'));
  shell.setCensusYears([2022, 2023]);
  root.querySelector('#census-year-filter').value = '2022';
  root.querySelector('#census-year-filter').dispatchEvent(new dom.window.Event('change'));
  assert.equal(store.getState().projectStatus, 'approved');
  assert.deepEqual(store.getState().censusView, { metric: 'renter_share', year: 2022 });
  store.dispatch({ type: 'SET_IMPORT', kind: 'pilot-agreements', records: [{ id: 'pilot-agreement:one', title: '<img src=x>', status: 'active' }] });
  const agreement = root.querySelector('[data-pilot-agreements] button');
  assert.equal(agreement.textContent, '<img src=x> · active');
  agreement.click();
  assert.equal(store.getState().selectedId, 'pilot-agreement:one');
  store.dispatch({ type: 'SET_IMPORT', kind: 'pilot-agreements', records: [
    { id: 'pilot-agreement:old', title: 'Old', status: 'unknown', asOf: '2019-02-06' },
    { id: 'pilot-agreement:undated', title: 'Undated', status: 'unknown' },
    { id: 'pilot-agreement:new', title: 'New', status: 'unknown', asOf: '2026-07-15' },
  ] });
  assert.deepEqual([...root.querySelectorAll('[data-pilot-agreements] button')].map((button) => button.textContent),
    ['New · unknown · 2026-07-15', 'Old · unknown · 2019-02-06', 'Undated · unknown'], 'newest status date first');
  const preset = root.querySelector('[data-permit-days="7"]');
  assert.equal(preset.disabled, true);
  shell.setPermitLatestDate('2026-01-30');
  preset.click();
  assert.deepEqual(store.getState().permitFilter, { type: 'All', from: '2026-01-24', to: '2026-01-30' });
  store.dispatch({ type: 'SET_PERMIT_FILTER', filter: { type: 'All', from: '2026-01-30', to: '2026-01-29' } });
  assert.match(root.querySelector('[data-permit-filter-error]').textContent, /on or before/);
  shell.destroy();
  dom.window.close();
});

test('housing layer control starts off with distinct active-renderer legend and activity host', () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.getElementById('app');
  const store = createStore(initialState);
  const shell = mountShell(root, store);
  const toggle = root.querySelector('[data-layer="housingSites"]');
  assert.ok(toggle, 'the City-linked housing tracker layer is independently toggleable');
  assert.equal(toggle.checked, false);
  assert.ok(shell.permitActivityHost, 'the monthly activity view receives a dedicated shell host');
  assert.equal(root.querySelector('[data-permit-activity-host]'), shell.permitActivityHost);
  const searchLabel = root.querySelector('label[for="record-search"]').textContent;
  assert.match(searchLabel, /housing[- ]site/i);
  const legend = root.querySelector('[data-legend-renderer]');
  assert.match(legend.textContent, /City-linked housing tracker site/i);
  root.querySelector('[data-renderer="isometric"]').click();
  assert.equal(legend.dataset.legendRenderer, 'isometric');
  assert.match(legend.textContent, /City-linked housing tracker point/i);
  shell.destroy();
  dom.window.close();
});

test('municipal profile and tract/rent analytics receive stable ordered sibling hosts', () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.getElementById('app');
  const store = createStore(initialState);
  const shell = mountShell(root, store);
  const municipal = shell.municipalAcsHost;
  const tract = shell.analyticsTractHost;
  assert.ok(municipal);
  assert.ok(tract);
  assert.equal(municipal.parentElement, shell.analyticsEl);
  assert.equal(tract.parentElement, shell.analyticsEl);
  assert.ok(municipal.compareDocumentPosition(tract) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
    'the municipal reference is encountered before tract and rent analysis');
  assert.equal(root.querySelector('[data-municipal-acs-panel-host]'), municipal);
  assert.equal(root.querySelector('[data-analytics-tract-host]'), tract);
  store.dispatch({ type: 'SELECT', id: 'permit:test' });
  assert.equal(shell.municipalAcsHost, municipal);
  assert.equal(shell.analyticsTractHost, tract);
  shell.destroy();
  dom.window.close();
});

test('search result contexts use a human label for housing sites and preserve existing kind labels', () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.getElementById('app');
  const shell = mountShell(root, createStore(initialState));
  shell.renderSearch('site', { total: 2, results: [
    { id: 'housing-site:71', kind: 'housing_site', title: 'Overlap site' },
    { id: 'permit:top', kind: 'permit', title: 'Top permit' },
  ] });
  const contexts = [...root.querySelectorAll('.search-result-context')].map((node) => node.textContent);
  assert.match(contexts[0], /Housing site/);
  assert.doesNotMatch(contexts[0], /housing_site/);
  assert.match(contexts[1], /permit/);
  shell.destroy();
  dom.window.close();
});

test('export controls expose explicit kind and format and start unavailable', () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.getElementById('app');
  const store = createStore(initialState);
  const shell = mountShell(root, store);
  assert.ok(root.querySelector('button[data-export-kind="permits"][data-export-format="csv"]'));
  assert.ok(root.querySelector('button[data-export-kind="permits"][data-export-format="geojson"]'));
  const housing = root.querySelector('button[data-export-kind="housing-sites"][data-export-format="csv"]');
  assert.ok(housing);
  assert.equal(housing.disabled, true);
  const housingStatus = root.querySelector('[data-export-status="housing-sites"][role="status"][aria-live="polite"]');
  assert.equal(housing.nextElementSibling, housingStatus);
  const permitCsv = root.querySelector('button[data-export-kind="permits"][data-export-format="csv"]');
  const permitStatus = root.querySelector('[data-export-status="permits"][role="status"][aria-live="polite"]');
  assert.equal(permitCsv.closest('.export-actions').nextElementSibling, permitStatus);
  assert.equal(permitCsv.disabled, true);
  shell.setPermitExportAvailability(true);
  assert.equal(permitCsv.disabled, false);
  store.dispatch({ type: 'SET_PERMIT_FILTER', filter: { type: 'All', from: '2025-02-01', to: '2025-01-01' } });
  assert.equal(permitCsv.disabled, true, 'invalid date filters disable permit downloads');
  shell.setHousingSitesAvailability({ available: true, count: 1216 });
  assert.equal(housing.disabled, false);
  shell.destroy();
  dom.window.close();
});

test('details render untrusted source fields as literal text', () => {
  const dom = new JSDOM('<section id="details"></section>');
  const container = dom.window.document.getElementById('details');
  showDetails(container, { title: '<img src=x onerror=alert(1)>', status: '<svg/onload=alert(2)>' });
  assert.equal(container.querySelector('img'), null);
  assert.equal(container.querySelector('svg'), null);
  assert.match(container.textContent, /<img src=x onerror=alert\(1\)>/);
  assert.match(container.textContent, /<svg\/onload=alert\(2\)>/);
  dom.window.close();
});

test('legend changes to the active renderer encoding', () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.getElementById('app');
  const store = createStore(initialState);
  const shell = mountShell(root, store);
  const legend = root.querySelector('[data-legend-renderer]');
  assert.equal(legend.dataset.legendRenderer, 'map');
  assert.match(legend.textContent, /New permit/);
  root.querySelector('[data-renderer="isometric"]').click();
  assert.equal(legend.dataset.legendRenderer, 'isometric');
  assert.match(legend.textContent, /Isometric features/);
  assert.doesNotMatch(legend.textContent, /New permit|Alteration permit/);
  assert.match(legend.textContent, /Permit.*Project.*Vacant site/);
  shell.destroy();
  dom.window.close();
});

test('map and isometric renderer status nodes have positioned high-contrast overlay styling', () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.getElementById('app');
  const shell = mountShell(root, createStore(initialState));
  const mapStatus = dom.window.document.createElement('div');
  mapStatus.dataset.mapStatus = '';
  const isoStatus = dom.window.document.createElement('div');
  isoStatus.dataset.isometricStatus = '';
  shell.mapEl.append(mapStatus);
  shell.isoEl.append(isoStatus);
  assert.equal(mapStatus.parentElement, shell.mapEl);
  assert.equal(isoStatus.parentElement, shell.isoEl);
  const css = readFileSync(new URL('../../src/styles/layout.css', import.meta.url), 'utf8');
  const mapSource = readFileSync(new URL('../../src/features/map/map-view.js', import.meta.url), 'utf8');
  const isoSource = readFileSync(new URL('../../src/features/isometric/scene.js', import.meta.url), 'utf8');
  assert.match(mapSource, /dataset\.mapStatus/);
  assert.match(isoSource, /dataset\.isometricStatus/);
  assert.match(css, /#map-view\s*>\s*\[data-map-status\][^,]*,\s*#iso-view\s*>\s*\[data-isometric-status\]\s*\{([^}]+)\}/);
  const rule = css.match(/#map-view\s*>\s*\[data-map-status\][^,]*,\s*#iso-view\s*>\s*\[data-isometric-status\]\s*\{([^}]+)\}/)?.[1];
  assert.match(rule, /position:\s*absolute/);
  assert.match(rule, /z-index:\s*(?:[2-9]|[1-9]\d+)/);
  assert.match(rule, /background:/);
  assert.match(rule, /color:/);
  shell.destroy();
  dom.window.close();
});

test('the map legend collapses and expands, and keeps that state across renderer changes', () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.getElementById('app');
  const store = createStore(initialState);
  const shell = mountShell(root, store);
  const toggle = root.querySelector('.map-legend button[data-legend-toggle]');
  const body = root.querySelector('.map-legend [data-legend-body]');
  assert.equal(toggle.getAttribute('aria-expanded'), 'true', 'it starts open on a wide screen');
  assert.equal(toggle.getAttribute('aria-controls'), body.id);
  assert.equal(body.hidden, false);
  toggle.click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(body.hidden, true);
  store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
  assert.match(toggle.textContent, /Isometric features/);
  assert.equal(body.hidden, true);
  toggle.click();
  assert.equal(body.hidden, false);
  assert.match(body.textContent, /Permit/);
  shell.destroy();
  dom.window.close();
});

test('the map legend starts collapsed on a phone-width screen', () => {
  const dom = new JSDOM('<main id="app"></main>');
  dom.window.matchMedia = (query) => ({ matches: query === '(max-width: 790px)', media: query });
  const root = dom.window.document.getElementById('app');
  const shell = mountShell(root, createStore(initialState));
  assert.equal(root.querySelector('[data-legend-toggle]').getAttribute('aria-expanded'), 'false');
  assert.equal(root.querySelector('[data-legend-body]').hidden, true);
  shell.destroy();
  dom.window.close();
});

test('the status notice can be dismissed and reappears when its message changes', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.getElementById('app');
  const shell = mountShell(root, createStore(initialState));
  const notice = root.querySelector('[data-app-notice]');
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  // The live region stays in the accessibility tree in every state; only its presentation changes.
  assert.equal(notice.dataset.state, 'empty', 'an empty status shows no notice');
  assert.equal(notice.hidden, false);
  shell.statusEl.textContent = 'permits.json: 1 normalization issue. ';
  await settle();
  assert.equal(notice.dataset.state, 'shown');
  assert.ok(notice.contains(shell.statusEl));
  notice.querySelector('button[data-dismiss-status]').click();
  assert.equal(notice.dataset.state, 'dismissed');
  assert.equal(notice.hidden, false);
  assert.match(shell.statusEl.textContent, /normalization issue/, 'dismissing keeps the message for later reading');
  shell.statusEl.textContent += 'Isometric view unavailable. ';
  await settle();
  assert.equal(notice.dataset.state, 'shown', 'a new message is shown again');
  shell.statusEl.textContent = '';
  await settle();
  assert.equal(notice.dataset.state, 'empty');
  shell.destroy();
  dom.window.close();
});

test('one section shows at a time, and phones switch between the map and the section', () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.getElementById('app');
  const shell = mountShell(root, createStore(initialState));
  const open = () => [...root.querySelectorAll('[data-section-panel]')].filter((panel) => !panel.hidden).map((panel) => panel.dataset.sectionPanel);
  assert.deepEqual(open(), ['map']);
  assert.equal(root.dataset.mobilePanel, 'map');
  root.querySelector('button[data-section="policy"]').click();
  assert.deepEqual(open(), ['policy']);
  assert.equal(root.querySelector('button[data-section="policy"]').getAttribute('aria-pressed'), 'true');
  assert.equal(root.dataset.mobilePanel, 'controls');
  root.querySelector('button[data-section="map"]').click();
  assert.equal(root.dataset.mobilePanel, 'map');
  shell.destroy();
  dom.window.close();
});
