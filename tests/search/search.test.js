import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { importFile, normalizePermits } from '../../src/core/data/index.js';
import { focusTarget, searchRecords } from '../../src/features/search/search.js';

const normalizedPermits = normalizePermits({ type: 'FeatureCollection', features: [
  { type: 'Feature', geometry: { type: 'Point', coordinates: [-74.17, 40.73] }, properties: { permitno: 'NJ-25-111', permitdate: '2026-01-23', permittype: 'New', address: '12 Broad Street' } },
  { type: 'Feature', geometry: { type: 'Point', coordinates: [-74.18, 40.74] }, properties: { permitno: 'NJ-25-111', permitdate: '2026-01-30', permittype: 'Alteration', address: '14 Broad Street' } },
  { type: 'Feature', geometry: { type: 'Point', coordinates: [-74.19, 40.75] }, properties: { permitno: 'NJ-26-200', permitdate: '2026-01-30', permittype: 'Demolition', address: '9 Ferry Street' } },
] }).value.records;
const housingSite = (sourceObjectId, overrides = {}) => ({
  id: `housing-site:${sourceObjectId}`, kind: 'housing_site', title: `Site #${sourceObjectId}`,
  coordinates: [-74.17, 40.73], address: null, ward: null, projectId: 'P-1', parcelId: `PIN-${sourceObjectId}`,
  sourceObjectId: String(sourceObjectId), sourceUrl: 'https://example.org/city-housing-layer',
  raw: { OBJECTID: Number(sourceObjectId), MUN: '0714', ADDRESS: null, WARD: null, PROJ_ID: 'P-1', PZProjName: null, PAMS_PIN: `PIN-${sourceObjectId}` },
  ...overrides,
});

test('blank search returns zero results instead of the initial permit page', () => {
  assert.deepEqual(searchRecords({ permits: normalizedPermits, projects: [], vacancies: [], query: '  \t ' }), { total: 0, results: [] });
});

test('search ignores malformed optional collections without throwing', () => {
  assert.deepEqual(searchRecords({ permits: {}, projects: null, vacancies: 'invalid', housingSites: {}, query: 'anything' }), {
    total: 0, results: [],
  });
});

test('case-insensitive query finds both real duplicate permit numbers by canonical ID', () => {
  const result = searchRecords({ permits: normalizedPermits, projects: [], vacancies: [], query: '  nj-25-111  ' });
  assert.equal(result.total, 2);
  assert.deepEqual(result.results.map(({ id }) => id), [
    'permit:NJ-25-111:2026-01-23:0', 'permit:NJ-25-111:2026-01-30:1',
  ]);
  assert.equal(result.results[0].record, normalizedPermits[0]);
  assert.equal(result.results[1].record, normalizedPermits[1]);
});

test('real search retains the substring match and both exact duplicate permit IDs', async () => {
  const raw = JSON.parse(await readFile(new URL('../../public/data/raw/permits.json', import.meta.url), 'utf8'));
  const permits = normalizePermits(raw).value.records;
  const result = searchRecords({ permits, projects: [], vacancies: [], query: 'NJ-25-111' });
  const ids = result.results.map(({ id }) => id);
  assert.equal(result.total, 3);
  assert.equal(new Set(ids).size, 3);
  assert.ok(ids.includes('permit:NJ-25-111+A:2025-11-05:11500'));
  assert.ok(ids.includes('permit:NJ-25-111:2025-08-12:11502'));
  assert.ok(ids.includes('permit:NJ-25-111:2025-08-12:11505'));
});

test('search matches case-insensitive titles and supplied addresses', () => {
  assert.deepEqual(searchRecords({ permits: normalizedPermits, projects: [], vacancies: [], query: 'ALTERATION' }).results.map(({ id }) => id), ['permit:NJ-25-111:2026-01-30:1']);
  assert.deepEqual(searchRecords({ permits: normalizedPermits, projects: [], vacancies: [], query: 'FERRY STREET' }).results.map(({ id }) => id), ['permit:NJ-26-200:2026-01-30:2']);
});

test('search uses the current imported project and vacancy arrays and stable IDs', async () => {
  const projectFile = {
    name: 'projects.csv', type: 'text/csv',
    text: async () => 'project_id,name,municipality,address,longitude,latitude,status,status_as_of,source_url\np-7,Harbor Clinic,Newark,7 Market St,-74.16,40.72,approved,2026-01-01,https://example.org/p7\n',
  };
  const vacancyFile = {
    name: 'vacancies.csv', type: 'text/csv',
    text: async () => 'site_id,municipality,address,status,status_as_of,source_url,longitude,latitude\ns-8,Newark,8 Market St,vacant_land,2026-01-01,https://example.org/s8,-74.15,40.71\n',
  };
  const oldProject = await importFile('projects', { ...projectFile, text: async () => projectFile.text().then((text) => text.replace('p-7,Harbor Clinic', 'old-1,Old Clinic')) });
  const projects = await importFile('projects', projectFile);
  const vacancies = await importFile('vacancies', vacancyFile);

  assert.deepEqual(searchRecords({ permits: [], projects: oldProject.value.records, vacancies: [], query: 'old-1' }).results.map(({ id }) => id), ['project:old-1']);
  assert.deepEqual(searchRecords({ permits: [], projects: projects.value.records, vacancies: vacancies.value.records, query: 'market st' }).results.map(({ id }) => id), ['project:p-7', 'vacancy:s-8']);
  assert.deepEqual(searchRecords({ permits: [], projects: projects.value.records, vacancies: [], query: 'old-1' }), { total: 0, results: [] });
  assert.equal(searchRecords({ permits: [], projects: [], vacancies: vacancies.value.records, query: 's-8' }).total, 1);
  assert.equal(searchRecords({ permits: [], projects: [], vacancies: [], query: 's-8' }).total, 0);
});

test('housing site search keeps duplicate project references and matches allowlisted source fields', () => {
  const site17 = housingSite(17, { title: 'Housing site one', address: '<img src=x onerror=alert(1)>' });
  const site18 = housingSite(18, { title: 'Housing site two', projectId: 'P-1' });
  const byProject = searchRecords({ housingSites: [site17, site18], query: ' p-1 ' });
  assert.deepEqual(byProject.results.map(({ id }) => id), ['housing-site:17', 'housing-site:18']);
  assert.equal(byProject.results[0].record, site17);
  assert.deepEqual(searchRecords({ housingSites: [site17, site18], query: '17' }).results.map(({ id }) => id), ['housing-site:17']);
  assert.deepEqual(searchRecords({ housingSites: [site17, site18], query: 'pin-18' }).results.map(({ id }) => id), ['housing-site:18']);
  assert.deepEqual(searchRecords({ housingSites: [site17, site18], query: '<IMG SRC=X ONERROR=ALERT(1)>' }).results.map(({ id }) => id), ['housing-site:17']);
  assert.deepEqual(focusTarget(site17), { point: [-74.17, 40.73] });
});

test('housing site search reports all matches but returns at most fifty source records', () => {
  const sites = Array.from({ length: 55 }, (_, index) => housingSite(index + 1, { title: `Housing tracker point ${index + 1}`, projectId: 'shared-project' }));
  const result = searchRecords({ housingSites: sites, query: 'housing tracker point', limit: 55 });
  assert.equal(result.total, 55);
  assert.equal(result.results.length, 50);
  assert.equal(result.results[0].id, 'housing-site:1');
  assert.equal(result.results.at(-1).id, 'housing-site:50');
});

test('search reports all matches while limiting display results to fifty', () => {
  const permits = Array.from({ length: 51 }, (_, index) => ({ id: `permit:${index}`, kind: 'permit', permitNo: `X-${index}`, title: 'Test permit', address: 'Main Street' }));
  const result = searchRecords({ permits, projects: [], vacancies: [], query: 'main', limit: 100 });
  assert.equal(result.total, 51);
  assert.equal(result.results.length, 50);
  assert.equal(result.results[0].id, 'permit:0');
  assert.equal(result.results.at(-1).id, 'permit:49');
});

test('catalog records rank ahead of permits so many matching permits cannot crowd them out', () => {
  const permits = Array.from({ length: 60 }, (_, index) => ({ id: `permit:${index}`, kind: 'permit', permitNo: `X-${index}`, title: 'Permit', address: 'South Orange Avenue' }));
  const projects = [{ id: 'project:ordinance', kind: 'project', title: 'South Orange Avenue mixed-use building', raw: {} }];
  const vacancies = [{ id: 'vacancy:lot', kind: 'vacancy', title: 'Lot', address: '12 South Orange Avenue', raw: {} }];
  const housingSites = [housingSite(3, { address: '30 South Orange Avenue' })];
  const result = searchRecords({ permits, projects, vacancies, housingSites, query: 'south orange' });
  assert.equal(result.total, 63);
  assert.deepEqual(result.results.slice(0, 4).map(({ id }) => id), ['project:ordinance', 'vacancy:lot', 'housing-site:3', 'permit:0']);
  assert.equal(result.results.length, 50);
});

test('focus targets use exact supplied points and supplied Polygon or MultiPolygon bounds only', () => {
  const point = { geometry: { type: 'Point', coordinates: [-74.123456789, 40.712345678] }, coordinates: [-74.123456789, 40.712345678] };
  const polygon = { geometry: { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.7]]] } };
  const multi = { geometry: { type: 'MultiPolygon', coordinates: [
    [[[-74.3, 40.6], [-74.2, 40.6], [-74.2, 40.7], [-74.3, 40.6]]],
    [[[-74.1, 40.8], [-74.0, 40.8], [-74.0, 40.9], [-74.1, 40.8]]],
  ] } };
  assert.deepEqual(focusTarget(point), { point: [-74.123456789, 40.712345678] });
  assert.deepEqual(focusTarget(polygon), { bounds: [[-74.2, 40.7], [-74.1, 40.8]] });
  assert.deepEqual(focusTarget(multi), { bounds: [[-74.3, 40.6], [-74.0, 40.9]] });
  assert.equal(focusTarget({ geometry: { type: 'LineString', coordinates: [[-74.2, 40.7], [-74.1, 40.8]] } }), null);
  assert.equal(focusTarget({ geometry: { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8]]] } }), null);
});

test('search results fall back past blank titles to the address, then the id', () => {
  const { results } = searchRecords({
    projects: [{ id: 'project:a', title: '', address: '1 Broad St', projectId: 'A1' },
      { id: 'project:b', title: '', projectId: 'B1' }],
    query: 'b1',
  });
  assert.equal(results[0].title, 'project:b');
  assert.equal(searchRecords({ projects: [{ id: 'project:a', title: '', address: '1 Broad St', projectId: 'A1' }], query: 'a1' }).results[0].title, '1 Broad St');
});

test('catalog search matches developers, Legistar file numbers, and street-suffix variants', () => {
  const project = { id: 'project:nwk-430-436-market-st', kind: 'project', title: '430-436 Market Street residential project',
    raw: { project_id: 'nwk-430-436-market-st', address: '430-436 Market Street, Newark, NJ', developer: 'SUW K Urban Renewal, LLC',
      description: 'Status basis: City Council adopted an ordinance (Legistar file 25-0697, adopted 2025-04-02).' } };
  const permit = { id: 'permit:x', kind: 'permit', permitNo: 'B-1', title: 'New — 440 MARKET ST', address: '440 MARKET ST' };
  const ids = (query) => searchRecords({ projects: [project], permits: [permit], query }).results.map(({ id }) => id);
  assert.deepEqual(ids('25-0697'), [project.id]);
  assert.deepEqual(ids('suw k'), [project.id]);
  assert.deepEqual(ids('Market Street'), [project.id, permit.id]);
  assert.deepEqual(ids('market st.'), [project.id, permit.id]);
  assert.deepEqual(ids('Status basis'), [], 'free description text is not searched');
});
