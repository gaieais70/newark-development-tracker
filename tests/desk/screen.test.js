import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRegional, pipelineRecords, validateRegional } from '../../src/features/desk/data.js';
import { municipalityRows, nearestStations, screenSite } from '../../src/features/desk/screen.js';
import { setAsideText } from '../../src/features/desk/screen-view.js';
import { feasibilityCsv, municipalitiesCsv, pipelineCsv } from '../../src/features/desk/export.js';
import { computeFeasibility, defaultInputs } from '../../src/features/desk/feasibility.js';
import { sortRows } from '../../src/features/desk/tables-view.js';
import { readRaw, readRegional } from './regional-files.js';

const regional = await readRegional();
const PLACES = [['newark', -74.1724, 40.7357], ['jersey-city', -74.0431, 40.7178], ['hoboken', -74.0324, 40.7440], ['kearny', -74.1454, 40.7684],
  ['harrison', -74.1558, 40.7393], ['secaucus', -74.0565, 40.7895], ['bayonne', -74.1143, 40.6687], ['union-city', -74.0263, 40.7795], ['weehawken', -74.0204, 40.7695]];

test('known places screen to the right municipality', () => {
  for (const [id, lon, lat] of PLACES) assert.equal(screenSite([lon, lat], { regional }).municipality?.id, id);
  assert.equal(screenSite([-73.9857, 40.7484], { regional }).covered, false); // Manhattan
});

test('every pipeline project sits inside the municipality it names', () => {
  for (const item of regional.pipeline) assert.equal(screenSite([item.longitude, item.latitude], { regional }).municipality?.id, item.municipality, item.name);
});

test('station distances are ordered and sensible', () => {
  const [first, second] = nearestStations(regional.stations, [-74.1641, 40.7347]);
  assert.match(first.name, /Newark Penn/);
  assert.ok(first.meters < 200 && first.meters <= second.meters && first.minutes >= 1);
});

test('zones are unknown, not absent, outside Newark', () => {
  const square = (kind) => ({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { kind }, geometry: { type: 'Polygon',
    coordinates: [[[-74.18, 40.73], [-74.16, 40.73], [-74.16, 40.74], [-74.18, 40.74], [-74.18, 40.73]]] } }] });
  const context = { regional, oz: square('oz'), uez: square('uez') };
  const inside = screenSite([-74.1724, 40.7357], context);
  assert.deepEqual([inside.opportunityZone, inside.uez], [true, true]);
  const outside = screenSite([-74.0431, 40.7178], context);
  assert.deepEqual([outside.opportunityZone, outside.uez, outside.abatements], [null, null, null]);
  assert.equal(screenSite([-74.1724, 40.7357], { regional }).opportunityZone, null, 'missing zone files are unknown too');
});

test('a Newark project with several ordinances counts once', () => {
  const at = [-74.1724, 40.7357];
  const register = [{ projectId: 'a', coordinates: at, adopted: '2020-01-01', termYears: 20, projectUnits: 100 },
    { projectId: 'a', coordinates: at, adopted: '2022-01-01', termYears: 30, projectUnits: 100 },
    { projectId: 'b', coordinates: [-74.5, 40.7], adopted: '2022-01-01', termYears: 10, projectUnits: 9 }];
  const { abatements } = screenSite(at, { regional, register });
  assert.deepEqual([abatements.count, abatements.medianTerm, abatements.units], [1, 30, 100]);
});

test('denied and completed projects stay out of live totals', () => {
  const denied = regional.pipeline.find((item) => item.status === 'denied');
  const result = screenSite([denied.longitude, denied.latitude], { regional });
  assert.ok(result.pipeline.all.some((item) => item.id === denied.id));
  const live = regional.pipeline.filter((item) => !['denied', 'completed'].includes(item.status)).reduce((sum, item) => sum + (item.units ?? 0), 0);
  assert.equal(municipalityRows(regional).reduce((sum, row) => sum + row.pipelineUnits, 0), live);
});

test('validation rejects unsourced facts, repeated ids, and misplaced projects', async () => {
  const broken = async (change) => { const raw = await readRaw(); change(raw); return () => validateRegional(raw); };
  assert.throws(await broken((raw) => { raw.profiles.municipalities[0].facts[0].source_url = null; }), /missing its source/);
  assert.throws(await broken((raw) => { raw.pipeline.projects[1].id = raw.pipeline.projects[0].id; }), /pipeline id/);
  assert.throws(await broken((raw) => { raw.pipeline.projects[0].longitude = 74; }), /location is invalid/);
  assert.throws(await broken((raw) => { delete raw.profiles.municipalities[0].facts[0].review; }), /missing its review status/);
  assert.throws(await broken((raw) => { delete raw.profiles.municipalities[0].inclusionary.review; }), /needs a review status/);
  assert.throws(await broken((raw) => { Object.assign(raw.profiles.municipalities[0].facts[0], { review: 'confirmed', basis: 'press' }); }), /needs an official source/);
  assert.throws(await broken((raw) => { raw.profiles.municipalities.find(({ id }) => id === 'union-city').inclusionary.tiers.reverse(); }), /tiers are invalid/);
  assert.throws(await broken((raw) => { raw.profiles.municipalities.pop(); }), /do not match/);
});

test('the loader reads every file from the base path and reports a missing one', async () => {
  const raw = await readRaw();
  const byName = { 'municipal-areas.geojson': raw.areas, 'municipalities.json': raw.profiles, 'stations.geojson': raw.stations, 'pipeline.json': raw.pipeline, 'opportunity-zones.geojson': raw.opportunityZones };
  const fetchImpl = async (url) => { assert.match(url, /^\/base\/data\/regional\//); return { ok: true, json: async () => byName[url.split('/').at(-1)] }; };
  assert.equal((await loadRegional({ fetchImpl, baseUrl: '/base' })).municipalities.length, 13);
  await assert.rejects(loadRegional({ fetchImpl: async () => ({ ok: false, status: 404 }) }), /HTTP 404/);
});

test('exports are rectangular and carry sources', () => {
  const stamp = { exportedAt: '2026-12-24T00:00:00.000Z', checkedOn: regional.checkedOn };
  const values = defaultInputs();
  assert.match(feasibilityCsv(values, computeFeasibility(values), stamp).body, /Yield on cost,0\.\d+/);
  assert.match(municipalitiesCsv(municipalityRows(regional), stamp).body, /Jersey City,Hudson,2\.335,1\.847/);
  const body = pipelineCsv(regional.pipeline.map((item) => ({ ...item, municipalityName: item.municipality })), stamp).body;
  assert.equal(body.trim().split('\r\n').length, regional.pipeline.length + 1);
  assert.equal(pipelineRecords(regional)[0].kind, 'project');
});

test('missing values sort last in both directions', () => {
  const rows = [{ v: null }, { v: 2 }, { v: 9 }];
  assert.deepEqual(sortRows(rows, (row) => row.v, 'asc').map((row) => row.v), [2, 9, null]);
  assert.deepEqual(sortRows(rows, (row) => row.v, 'desc').map((row) => row.v), [9, 2, null]);
});

test('the 2027 Opportunity Zone list answers for every municipality', () => {
  const tracts = regional.opportunityZones.features;
  const counts = Object.groupBy(tracts, ({ properties }) => properties.municipality);
  assert.deepEqual([tracts.length, counts.newark.length, counts['jersey-city'].length], [30, 12, 9]);
  assert.deepEqual(counts.bayonne.map(({ properties }) => properties.geoid), ['34017010900', '34017011000'], 'matches press reports of the Bayonne tracts');
  for (const { properties, geometry } of tracts) {
    const ring = (geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates[0])[0];
    const west = ring.reduce((best, point) => (point[0] < best[0] ? point : best));
    assert.ok(ring.length > 3 && west[0] > -74.3, properties.geoid);
  }
  assert.equal(screenSite([-74.0324, 40.744], { regional }).newZone, null, 'Hoboken has none');
});

test('diligence separates a new zone from a 2018 zone that lapsed', () => {
  const everywhere = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-75, 40], [-73, 40], [-73, 41], [-75, 41], [-75, 40]]] } }] };
  const note = (zones) => screenSite([-74.1724, 40.7357], { regional: { ...regional, opportunityZones: zones }, oz: everywhere }).diligence.find((item) => item.title === 'Opportunity Zone').text;
  assert.match(note(everywhere), /designated from January 1, 2027/);
  assert.match(note({ type: 'FeatureCollection', features: [] }), /not designated again.*Notice 2026-40/);
});

test('a set-aside shows its tiers, payment option, and review status', () => {
  const rule = (id) => setAsideText(regional.municipalities.find((item) => item.id === id).inclusionary);
  assert.equal(rule('newark'), '20% from 15 units');
  assert.equal(rule('union-city'), '5% from 20 units, 10% from 50 units, 15% from 200 units, if triggered (partly confirmed)');
  assert.equal(rule('west-new-york'), '20% of units, or payment in lieu');
  assert.equal(rule('harrison'), 'Not confirmed');
});
