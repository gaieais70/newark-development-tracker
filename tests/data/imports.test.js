import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv } from '../../src/core/data/csv.js';
import { importFile } from '../../src/core/data/index.js';

test('CSV parser handles quoted commas, doubled quotes, and CRLF', () => {
  assert.deepEqual(parseCsv('name,note\r\n"A, B","said ""hello"""\r\n'), [
    ['name', 'note'], ['A, B', 'said "hello"'],
  ]);
});

test('CSV parser rejects text after a closed quote and unterminated quotes', () => {
  assert.throws(() => parseCsv('name,note\n"value"tail,note\n'), /quote/i);
  assert.throws(() => parseCsv('name,note\n"unfinished,note\n'), /unterminated/i);
});

test('project CSV imports a validated point without inventing polygon geometry', async () => {
  const file = new File([
    'project_id,name,municipality,address,longitude,latitude,status,status_as_of,source_url\n' +
    'p1,"A, B",Newark,1 Main St,-74.17,40.73,approved,2026-01-01,https://example.org/p1\n',
  ], 'projects.csv', { type: 'text/csv' });
  const imported = await importFile('projects', file);
  assert.equal(imported.value.records[0].title, 'A, B');
  assert.equal(imported.issues.length, 0);
  assert.equal(imported.value.records[0].geometry.type, 'Point');
  assert.deepEqual(imported.value.records[0].coordinates, [-74.17, 40.73]);
});

test('local imports preserve source text literally and use stable IDs', async () => {
  const file = new File([
    'project_id,name,municipality,address,longitude,latitude,status,status_as_of,source_url\n' +
    'p1,"<img src=x onerror=alert(1)>",Newark,1 Main St,-74.17,40.73,approved,2026-01-01,https://example.org/p1\n',
  ], 'projects.csv', { type: 'text/csv' });
  const first = await importFile('projects', file);
  const second = await importFile('projects', file);
  assert.equal(first.value.records[0].title, '<img src=x onerror=alert(1)>');
  assert.equal(first.value.records[0].id, 'project:p1');
  assert.equal(second.value.records[0].id, first.value.records[0].id);
  assert.equal(first.value.records[0].raw.name, '<img src=x onerror=alert(1)>');
});

test('malformed GeoJSON geometry and missing required headers are rejected or reported', async () => {
  const badPilot = new File(['not json'], 'bad.geojson', { type: 'application/geo+json' });
  await assert.rejects(importFile('pilot', badPilot));
  const missingHeaders = new File(['project_id,name\np1,Test\n'], 'projects.csv', { type: 'text/csv' });
  await assert.rejects(importFile('projects', missingHeaders), /required header/i);
});

test('municipality imports require polygon boundaries rather than point locations', async () => {
  const file = new File([JSON.stringify({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [-74.17, 40.73] }, properties: {
      geoid: '3401300010', name: 'Newark', state: 'NJ', boundary_as_of: '2026-01-01', source_url: 'https://example.org/boundary',
    } }],
  })], 'municipalities.geojson', { type: 'application/geo+json' });
  const imported = await importFile('municipalities', file);
  assert.equal(imported.value.records.length, 0);
  assert.equal(imported.issues[0].code, 'invalid-record');
});

test('invalid individual CSV records are excluded with record issues', async () => {
  const file = new File([
    'project_id,name,municipality,address,longitude,latitude,status,status_as_of,source_url\n' +
    'p1,Valid,Newark,1 Main St,-74.17,40.73,approved,2026-01-01,https://example.org/p1\n' +
    'p2,Bad,Newark,2 Main St,200,40.73,approved,2026-01-01,javascript:alert(1)\n',
  ], 'projects.csv', { type: 'text/csv' });
  const imported = await importFile('projects', file);
  assert.equal(imported.value.records.length, 1);
  assert.equal(imported.issues.length, 1);
  assert.equal(imported.issues[0].recordId, 'p2');
});

test('CSV imports require stable IDs and every required field and reject extra cells', async () => {
  const file = new File([
    'project_id,name,municipality,address,longitude,latitude,status,status_as_of,source_url\n' +
    ',No ID,Newark,1 Main St,-74.17,40.73,approved,2026-01-01,https://example.org/p1\n' +
    'p2,No Address,Newark,,-74.17,40.73,approved,2026-01-01,https://example.org/p2\n' +
    'p3,No Municipality,,3 Main St,-74.17,40.73,approved,2026-01-01,https://example.org/p3\n' +
    'p4,Extra Cell,Newark,4 Main St,-74.17,40.73,approved,2026-01-01,https://example.org/p4,unexpected\n' +
    'p5,Valid,Newark,5 Main St,-74.17,40.73,approved,2026-01-01,https://example.org/p5\n',
  ], 'projects.csv', { type: 'text/csv' });
  const imported = await importFile('projects', file);
  assert.deepEqual(imported.value.records.map(({ id }) => id), ['project:p5']);
  assert.deepEqual(imported.issues.map(({ recordId }) => recordId), [null, 'p2', 'p3', 'p4']);
});

test('PILOT agreement CSV requires nonblank program type and stable agreement ID', async () => {
  const file = new File([
    'agreement_id,municipality,program_type,status,status_as_of,source_url\n' +
    ',Newark,PILOT,active,2026-01-01,https://example.org/a\n' +
    'a2,Newark,,active,2026-01-01,https://example.org/a2\n' +
    'a3,Newark,PILOT,active,2026-01-01,https://example.org/a3\n',
  ], 'pilot-agreements.csv', { type: 'text/csv' });
  const imported = await importFile('pilot-agreements', file);
  assert.deepEqual(imported.value.records.map(({ id }) => id), ['pilot-agreement:a3']);
  assert.deepEqual(imported.issues.map(({ recordId }) => recordId), [null, 'a2']);
});

test('PILOT agreement IDs use agreement_id when project_id is shared or blank', async () => {
  const file = new File([
    'agreement_id,project_id,municipality,program_type,status,status_as_of,source_url\n' +
    'a1,p1,Newark,PILOT,active,2026-01-01,https://example.org/a1\n' +
    'a2,p1,Newark,PILOT,active,2026-01-01,https://example.org/a2\n' +
    'a3,,Newark,PILOT,active,2026-01-01,https://example.org/a3\n',
  ], 'pilot-agreements.csv', { type: 'text/csv' });
  const imported = await importFile('pilot-agreements', file);
  assert.deepEqual(imported.value.records.map(({ id }) => id), [
    'pilot-agreement:a1', 'pilot-agreement:a2', 'pilot-agreement:a3',
  ]);
  assert.equal(imported.issues.length, 0);
});

test('vacancy GeoJSON polygons are supported and their parcel geometry is preserved', async () => {
  const ring = [[-74.18, 40.73], [-74.17, 40.73], [-74.17, 40.74], [-74.18, 40.73]];
  const file = new File([JSON.stringify({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', id: 'site-1', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {
      site_id: 'site-1', municipality: 'Newark', address: '1 Main St', status: 'vacant_land',
      status_as_of: '2026-01-01', source_url: 'https://example.org/site-1',
    } }],
  })], 'vacancies.geojson', { type: 'application/geo+json' });
  const imported = await importFile('vacancies', file);
  assert.equal(imported.value.records[0].id, 'vacancy:site-1');
  assert.deepEqual(imported.value.records[0].geometry, { type: 'Polygon', coordinates: [ring] });
  assert.deepEqual(imported.value.geojson.features[0].geometry, { type: 'Polygon', coordinates: [ring] });
});

test('GeoJSON import excludes malformed polygon rings and nested Point coordinates', async () => {
  const validProperties = { site_id: 'site-1', municipality: 'Newark', address: '1 Main St', status: 'vacant_land', status_as_of: '2026-01-01', source_url: 'https://example.org/site-1' };
  const file = new File([JSON.stringify({ type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[-74.18, 40.73], [-74.17, 40.73], [-74.17, 40.74], [-74.18, 40.74]]] }, properties: validProperties },
    { type: 'Feature', geometry: { type: 'Point', coordinates: [[-74.18, 40.73], [-74.17, 40.74]] }, properties: { ...validProperties, site_id: 'site-2' } },
  ] })], 'vacancies.geojson', { type: 'application/geo+json' });
  const imported = await importFile('vacancies', file);
  assert.equal(imported.value.records.length, 0);
  assert.equal(imported.issues.length, 2);
});

test('vacancy CSV title falls back to the address when an optional name column is blank', async () => {
  const file = new File([
    'site_id,municipality,address,status,status_as_of,source_url,longitude,latitude,name\n' +
    'v1,Newark,2 Market St,vacant_land,2026-01-01,https://example.org/v1,-74.17,40.73,\n',
  ], 'vacancies.csv', { type: 'text/csv' });
  const imported = await importFile('vacancies', file);
  assert.equal(imported.value.records[0].title, '2 Market St');
});
