import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadVerifiedCatalogs, VERIFIED_CATALOG_SOURCE } from '../../src/core/data/index.js';
import { parseCatalogText } from '../../src/core/data/imports.js';
import { composeCatalogs, readCandidateSteps, referentialIssues } from '../../scripts/lib/compose-verified.mjs';

const counts = (key) => VERIFIED_CATALOG_SOURCE.files[key].record_count;

// Serves public/data/verified/* for any base URL, optionally rewriting the text to simulate a bad file.
const fetchFromPublic = (rewrite = (text) => text) => async (url) => {
  const path = url.slice(url.indexOf('data/verified/'));
  const text = await readFile(new URL(`../../public/${path}`, import.meta.url), 'utf8');
  return { ok: true, status: 200, text: async () => rewrite(text, url) };
};

test('bundled ordinance files match their manifest bytes, hashes, and record counts', async () => {
  for (const entry of Object.values(VERIFIED_CATALOG_SOURCE.files)) {
    const bytes = await readFile(new URL(`../../public/${entry.asset}`, import.meta.url));
    assert.equal(bytes.length, entry.bytes, `${entry.asset} byte length`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256, `${entry.asset} SHA-256`);
    assert.equal(bytes.includes(13), false, `${entry.asset} keeps LF line endings`);
  }
});

test('each bundled file is the composition of its pinned candidate files, with hand-verified rows first and unchanged', async () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const steps = await readCandidateSteps(VERIFIED_CATALOG_SOURCE.composition, root);
  const composed = composeCatalogs(steps);
  assert.deepEqual(referentialIssues(composed), []);
  for (const [key, entry] of Object.entries(VERIFIED_CATALOG_SOURCE.files)) {
    const bundled = await readFile(new URL(`../../public/${entry.asset}`, import.meta.url), 'utf8');
    assert.equal(bundled, composed[key], `${entry.asset} composition`);
    steps.forEach((step, index) => assert.equal(createHash('sha256').update(step.bytes[key]).digest('hex'), entry.derived_from[index].sha256));
  }
  const handChecked = steps[0].texts.projects.split('\n').filter((line) => /,https:\/\/webapi\.legistar\.com\/v1\/newark\/matters\/\d+,/.test(line));
  const bundledLines = (await readFile(new URL(`../../public/${VERIFIED_CATALOG_SOURCE.files.projects.asset}`, import.meta.url), 'utf8')).split('\n');
  assert.equal(handChecked.length, 12);
  assert.deepEqual(bundledLines.slice(1, 13), handChecked, 'the 12 hand-checked projects keep their exact lines and order');
});

test('later candidate rows only add new IDs and never duplicate an ordinance', async () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const composed = composeCatalogs(await readCandidateSteps(VERIFIED_CATALOG_SOURCE.composition, root));
  const ids = (text) => text.trim().split('\n').slice(1).map((line) => line.split(',')[0]);
  for (const key of ['projects', 'pilotAgreements']) assert.equal(new Set(ids(composed[key])).size, ids(composed[key]).length, `${key} IDs are unique`);
  const ordinances = parseCatalogText('pilot-agreements', composed.pilotAgreements, 'csv').value.records.map((record) => record.raw.ordinance_id);
  assert.equal(new Set(ordinances).size, ordinances.length);
  const parcels = JSON.parse(composed.pilot).features.map((feature) => feature.properties.record_id);
  assert.equal(new Set(parcels).size, parcels.length);
});

test('loader validates every bundled file with the import rules and labels each record with its limits', async () => {
  const urls = [];
  const read = fetchFromPublic();
  const result = await loadVerifiedCatalogs({ baseUrl: '/tracker', fetchImpl: (url) => { urls.push(url); return read(url); } });
  assert.deepEqual(urls.sort(), ['/tracker/data/verified/newark-abatement-affordability.csv', '/tracker/data/verified/newark-abatement-agreements.csv',
    '/tracker/data/verified/newark-abatement-parcels.geojson', '/tracker/data/verified/newark-ordinance-projects.csv']);
  const { projects, pilot, pilotAgreements } = result.value;
  assert.deepEqual([projects.length, pilot.length, pilotAgreements.length], [counts('projects'), counts('pilot'), counts('pilotAgreements')]);
  assert.ok(projects.length > 12 && pilotAgreements.length > 13, 'the Legistar refresh adds ordinances beyond the hand-checked set');
  assert.deepEqual(result.issues, []);
  assert.ok(projects.every((record) => record.status === 'approved' && record.sourceUrl.startsWith('https://webapi.legistar.com/')));
  assert.ok(pilotAgreements.every((record) => record.status === 'unknown'));
  assert.ok(pilotAgreements.every((record) => record.affordability), 'every bundled ordinance carries its title reading');
  const hudsonAgreement = pilotAgreements.find((record) => record.raw.agreement_id === 'nwk-ord-25-1194');
  assert.deepEqual([hudsonAgreement.affordability.status, hudsonAgreement.affordability.units], ['stated', 11]);
  assert.match(hudsonAgreement.affordability.phrase, /^\(11\) AFFORDABLE HOUSING RENTAL UNITS$/);
  assert.ok(pilot.every((record) => ['Polygon', 'MultiPolygon'].includes(record.geometry.type)));
  const hudson = projects.find((record) => record.id === 'project:nwk-34-hudson-st');
  assert.deepEqual(hudson.coordinates.map((value) => Number.isFinite(value)), [true, true]);
  assert.match(hudson.catalogNote, /"Approved" means only that the ordinance was adopted/);
  assert.match(pilot[0].catalogNote, /not a legal boundary/);
  // Candidate rows that rested on news articles stay out; only Legistar-sourced rows are bundled.
  const newsIds = ['nwk-summit-tower-200-206-market-st', 'nwk-117-aldine-st-senior-housing', 'hrs-steel-works-1200-frank-e-rodgers-blvd'];
  assert.equal(projects.some((record) => newsIds.includes(record.id.replace(/^project:/, ''))), false);
});

test('a missing file or a record that fails validation makes the whole bundled set unavailable', async () => {
  await assert.rejects(loadVerifiedCatalogs({ fetchImpl: async (url) => (url.endsWith('.geojson')
    ? { ok: false, status: 404, text: async () => '' } : fetchFromPublic()(url)) }), /parcel outlines: HTTP 404/);
  const brokenRow = fetchFromPublic((text, url) => (url.endsWith('projects.csv') ? text.replace(',approved,', ',built,') : text));
  await assert.rejects(loadVerifiedCatalogs({ fetchImpl: brokenRow }), /project catalog: 1 bundled records failed validation/);
  const missingRow = fetchFromPublic((text, url) => (url.endsWith('agreements.csv') ? text.split('\n').slice(0, -2).join('\n') : text));
  const agreements = counts('pilotAgreements');
  await assert.rejects(loadVerifiedCatalogs({ fetchImpl: missingRow }), new RegExp(`expected ${agreements} records, found ${agreements - 1}`));
  await assert.rejects(loadVerifiedCatalogs({ fetchImpl: async () => { throw new Error('offline'); } }), /offline/);
});

test('a missing affordable-unit file leaves the catalog loaded and reports one issue', async () => {
  const read = fetchFromPublic();
  const result = await loadVerifiedCatalogs({ fetchImpl: async (url) => (url.endsWith('affordability.csv') ? { ok: false, status: 404 } : read(url)) });
  assert.equal(result.value.pilotAgreements.length, counts('pilotAgreements'));
  assert.ok(result.value.pilotAgreements.every((record) => !record.affordability));
  assert.equal(result.issues.length, 1);
  assert.match(result.issues[0], /affordable-unit counts: HTTP 404/);
});
