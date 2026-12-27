import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSourceInventory } from '../../src/features/sources/source-model.js';
import { VERIFIED_CATALOG_SOURCE } from '../../src/core/data/index.js';

const imports = {
  projects: [], vacancies: [], pilot: [], pilotAgreements: [], municipalities: [],
};

test('inventory reports manifest provenance without turning byte capture into source vintage', () => {
  const { summary, rows } = buildSourceInventory({ outcomes: {}, imports });
  const boundary = rows.find((row) => row.key === 'boundary.json');
  const census = rows.find((row) => row.key === 'census_data.json');
  const rent = rows.find((row) => row.key === 'zillow_rent.json');
  const official = rows.find((row) => row.key === 'official');
  const municipalAcs = rows.find((row) => row.key === 'municipalAcs');
  const municipalities = rows.find((row) => row.key === 'municipalities');

  assert.equal(rows.length, 19);
  assert.equal(boundary.status, 'not-yet-loaded');
  assert.equal(boundary.integrityCapturedOn, '2026-09-30');
  assert.equal(boundary.vintage, null);
  assert.equal(boundary.publisher, null);
  assert.equal(boundary.sha256, '0bc32ef5d1ff9db8178c3f4c6887182c4a742e6ef2e49fa7f62229ed5aef8bb6');
  assert.match(census.scope, /Essex County census tracts/i);
  assert.match(census.scope, /not Newark totals/i);
  assert.match(rent.scope, /geography and units unverified/i);
  assert.equal(official.status, 'not-yet-loaded');
  assert.equal(official.publisher, 'U.S. Census Bureau');
  assert.equal(official.vintage, '2026-01-01');
  assert.equal(official.retrievedOn, '2026-10-01');
  assert.equal(official.sourceUrl.startsWith('https://'), true);
  assert.equal(municipalAcs.label, 'Newark and Harrison ACS municipal reference');
  assert.equal(municipalAcs.status, 'not-yet-loaded');
  assert.equal(municipalAcs.count, null);
  assert.equal(municipalAcs.period, '2020-2024');
  assert.equal(municipalAcs.releaseDate, '2026-01-29');
  assert.equal(municipalAcs.publisher, 'U.S. Census Bureau');
  assert.equal(municipalAcs.retrievedOn, '2026-10-06');
  assert.equal(municipalAcs.sha256, '4c1778a9b1fd97324a3614911506f5e4a0af15ca2869e2f1ac0da3102250d38d');
  assert.match(municipalAcs.note, /2026 municipal outlines.*not joined/i);
  assert.equal(summary.totalSources, 19);
  assert.equal(summary.byStatus['not-yet-loaded'], 14);
  assert.equal(summary.byStatus['not-supplied'], 5);
  assert.equal(municipalities.label, 'Local municipality catalog');
  assert.match(municipalities.scope, /No bundled municipality boundaries beyond Newark and Harrison are supplied/);
});

test('ACS inventory distinguishes a loaded two-row source from unavailable data without false zero', () => {
  const loaded = buildSourceInventory({ outcomes: { municipalAcs: { status: 'loaded', count: 2 } }, imports });
  const loadedRow = loaded.rows.find((row) => row.key === 'municipalAcs');
  assert.equal(loadedRow.status, 'loaded');
  assert.equal(loadedRow.count, 2);
  assert.match(loadedRow.note, /2020-2024/);
  assert.match(loadedRow.note, /release.*2026-01-29/i);
  assert.match(loadedRow.note, /integrity/i);

  const unavailable = buildSourceInventory({ outcomes: { municipalAcs: { status: 'unavailable', count: 0, note: 'snapshot rejected' } }, imports });
  const unavailableRow = unavailable.rows.find((row) => row.key === 'municipalAcs');
  assert.equal(unavailableRow.status, 'unavailable');
  assert.equal(unavailableRow.count, null);
  assert.match(unavailableRow.note, /snapshot rejected/);
  assert.doesNotMatch(unavailableRow.note, /Records: 0|0 residents/i);
});

test('housing tracker inventory is a separate snapshot row with acquisition and unknown attribution limits', () => {
  const initial = buildSourceInventory({ outcomes: {}, imports });
  const row = initial.rows.find((item) => item.key === 'housingSites');
  assert.ok(row, 'housing points have a dedicated source row, separate from project catalog');
  assert.equal(row.label, 'City-linked housing tracker sites');
  assert.equal(row.status, 'not-yet-loaded');
  assert.equal(row.count, null);
  assert.equal(row.retrievedOn, '2026-10-05');
  assert.equal(row.publisher, null);
  assert.equal(row.vintage, null);
  assert.equal(row.sha256, 'd862cefe3e283e7c1e3926f0928caddb80cf323315f1e90e8d7a116395625e7e');
  assert.match(row.note, /reuse license is not stated/i);
  assert.match(row.note, /underlying agency attribution is not stated/i);
  const loaded = buildSourceInventory({ outcomes: { housingSites: { status: 'loaded', count: 1216 } }, imports });
  assert.equal(loaded.rows.find((item) => item.key === 'housingSites').count, 1216);
  const unavailable = buildSourceInventory({ outcomes: { housingSites: { status: 'unavailable', count: 0, note: 'local file invalid' } }, imports });
  assert.equal(unavailable.rows.find((item) => item.key === 'housingSites').count, null);
});

test('runtime outcomes distinguish lazy, loading, loaded zero, and unavailable states', () => {
  const { rows, summary } = buildSourceInventory({
    outcomes: {
      'buildings.json': { status: 'not-yet-loaded' },
      'permits.json': { status: 'loaded', count: 0, dateMin: '2022-01-03', dateMax: '2026-01-30', issueCount: 2 },
      'census_data.json': { status: 'loading' },
      'zillow_rent.json': { status: 'unavailable', note: '<img src=x onerror=alert(1)>' },
      official: { status: 'loaded', count: 0 },
    }, imports,
  });
  const byKey = new Map(rows.map((row) => [row.key, row]));
  assert.equal(byKey.get('buildings.json').status, 'not-yet-loaded');
  assert.equal(byKey.get('permits.json').status, 'loaded');
  assert.equal(byKey.get('permits.json').count, 0);
  assert.match(byKey.get('permits.json').note, /2022-01-03.*2026-01-30/);
  assert.equal(byKey.get('census_data.json').status, 'loading');
  assert.equal(byKey.get('zillow_rent.json').status, 'unavailable');
  assert.match(byKey.get('zillow_rent.json').note, /<img src=x onerror=alert\(1\)>/);
  assert.equal(byKey.get('official').count, 0);
  assert.equal(summary.byStatus.loaded, 2);
  assert.equal(summary.issueCount, 2);
});

test('bundled ordinance catalogs have their own rows with provenance, limits, and per-file counts', () => {
  const pending = buildSourceInventory({ outcomes: {}, imports });
  const rowsByKey = new Map(pending.rows.map((row) => [row.key, row]));
  const projects = rowsByKey.get('verifiedProjects');
  assert.equal(projects.status, 'not-yet-loaded');
  assert.equal(projects.count, null);
  const manifestProjects = VERIFIED_CATALOG_SOURCE.files.projects;
  assert.equal(projects.retrievedOn, VERIFIED_CATALOG_SOURCE.retrieved_on);
  assert.equal(projects.sha256, manifestProjects.sha256);
  assert.equal(projects.sourceUrl, 'https://webapi.legistar.com/v1/newark/matters');
  assert.match(projects.note, /"Approved" means only that the ordinance was adopted/);
  assert.match(projects.note, new RegExp(`${manifestProjects.as_of_range.join(' to ')}`));
  assert.match(projects.note, /license is not stated/i);
  assert.match(rowsByKey.get('verifiedPilotAgreements').note, /status is unknown/i);
  assert.match(rowsByKey.get('verifiedPilot').note, /not a legal boundary/i);
  assert.match(rowsByKey.get('projects').scope, /Session imports only/);

  const loaded = buildSourceInventory({ outcomes: { verifiedCatalogs: { status: 'loaded',
    counts: { projects: 12, pilot: 14, pilotAgreements: 13 } } }, imports });
  const loadedByKey = new Map(loaded.rows.map((row) => [row.key, row]));
  assert.deepEqual(['verifiedProjects', 'verifiedPilot', 'verifiedPilotAgreements'].map((key) => [loadedByKey.get(key).status, loadedByKey.get(key).count]),
    [['loaded', 12], ['loaded', 14], ['loaded', 13]]);
  assert.equal(loadedByKey.get('projects').status, 'not-supplied');

  const unavailable = buildSourceInventory({ outcomes: { verifiedCatalogs: { status: 'unavailable', note: 'HTTP 404' } }, imports });
  const unavailableRow = unavailable.rows.find((row) => row.key === 'verifiedPilot');
  assert.equal(unavailableRow.count, null);
  assert.match(unavailableRow.note, /HTTP 404/);
});

test('catalog statuses and counts reflect only this-session imports', () => {
  const record = { id: 'project:one', title: 'Project', sourceUrl: 'javascript:alert(1)' };
  const first = buildSourceInventory({ outcomes: {}, imports: { ...imports, projects: [record], pilotAgreements: [record, { id: 'agreement:two' }] } });
  const second = buildSourceInventory({ outcomes: {}, imports });
  const firstByKey = new Map(first.rows.map((row) => [row.key, row]));
  const secondByKey = new Map(second.rows.map((row) => [row.key, row]));
  assert.equal(firstByKey.get('projects').status, 'imported-this-session');
  assert.equal(firstByKey.get('projects').count, 1);
  assert.equal(firstByKey.get('projects').sourceUrl, null);
  assert.equal(firstByKey.get('pilot-agreements').count, 2);
  assert.equal(firstByKey.get('vacancies').status, 'not-supplied');
  assert.equal(secondByKey.get('projects').status, 'not-supplied');
  assert.equal(secondByKey.get('projects').count, 0);
});
