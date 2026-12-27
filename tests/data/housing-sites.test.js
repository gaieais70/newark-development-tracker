import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import * as data from '../../src/core/data/index.js';

const sourceUrl = 'https://services1.arcgis.com/WAUuvHqqP3le2PMh/arcgis/rest/services/GOAL_2_POINTS/FeatureServer/0';
const feature = (id, overrides = {}) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [-74.17, 40.74] },
  properties: { OBJECTID: id, MUN: '0714', ADDRESS: '10 Broad St', WARD: '3', PROJ_ID: 'P-1', PZProjName: 'Housing site', PAMS_PIN: '007', ...overrides },
});
const collection = (...features) => ({ type: 'FeatureCollection', features });

test('core data exports the housing normalizer, loader, source and asset contract', () => {
  assert.equal(typeof data.normalizeHousingSites, 'function');
  assert.equal(typeof data.loadHousingSites, 'function');
  assert.equal(data.HOUSING_SITE_SOURCE, sourceUrl);
  assert.equal(data.HOUSING_SITE_ASSET, 'data/official/city-housing-tracker-sites.geojson');
});

test('housing normalization preserves allowlisted source points and derives stable point IDs', () => {
  const raw = collection(
    feature(18, { PROJ_ID: 'shared' }),
    feature(17, { PROJ_ID: 'shared', PZProjName: '<b>Literal site</b>', ADDRESS: null, WARD: undefined, PAMS_PIN: null }),
  );
  const result = data.normalizeHousingSites(raw);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.value.records.map(({ id }) => id), ['housing-site:17', 'housing-site:18']);
  const site = result.value.records[0];
  assert.equal(site.kind, 'housing_site');
  assert.equal(site.title, '<b>Literal site</b>');
  assert.deepEqual(site.coordinates, [-74.17, 40.74]);
  assert.equal(site.address, null);
  assert.equal(site.ward, null);
  assert.equal(site.projectId, 'shared');
  assert.equal(site.parcelId, null);
  assert.equal(site.sourceObjectId, '17');
  assert.equal(site.sourceUrl, sourceUrl);
  assert.deepEqual(Object.keys(site.raw).sort(), ['ADDRESS', 'MUN', 'OBJECTID', 'PAMS_PIN', 'PROJ_ID', 'PZProjName', 'WARD']);
  assert.equal(site.raw.PZProjName, '<b>Literal site</b>');
  assert.equal(result.value.geojson.features[0].properties.appId, site.id);
  assert.equal(result.value.geojson.features[0].properties.asOf, null);
  assert.equal(Object.hasOwn(result.value.geojson.features[0].properties, 'status'), false);
});

test('housing normalization rejects invalid, duplicate, and unexpected source identities and geometry', () => {
  for (const invalid of [
    collection(feature(0)),
    collection(feature(1), feature(1)),
    collection(feature('not-an-id')),
    collection(feature(1, { MUN: 714 })),
    collection(feature(1, { OTHER: 'unexpected' })),
    collection({ ...feature(1), geometry: { type: 'MultiPoint', coordinates: [[-74.17, 40.74]] } }),
    collection({ ...feature(1), geometry: { type: 'Point', coordinates: [-74.17, 40.74, 2] } }),
    collection({ ...feature(1), geometry: { type: 'Point', coordinates: [-80, 40.74] } }),
    collection({ ...feature(1), geometry: { type: 'Point', coordinates: [Number.NaN, 40.74] } }),
  ]) assert.throws(() => data.normalizeHousingSites(invalid));
  assert.throws(() => data.normalizeHousingSites({ type: 'FeatureCollection', features: [] }), /at least one|feature/i);
  assert.throws(() => data.normalizeHousingSites({ type: 'Feature', features: [] }), /FeatureCollection/i);
  assert.throws(() => data.normalizeHousingSites({ ...collection(feature(17)), properties: { exceededTransferLimit: true } }), /transfer/i);
});

test('housing title falls back to supplied address and then the stable source OBJECTID', () => {
  const result = data.normalizeHousingSites(collection(
    feature(17, { PZProjName: '', ADDRESS: '  123 Market St  ' }),
    feature(18, { PZProjName: '   ', ADDRESS: null }),
  ));
  assert.deepEqual(result.value.records.map(({ title, address }) => [title, address]), [
    ['123 Market St', '123 Market St'],
    ['Site #18', null],
  ]);
});

test('housing loader resolves the local snapshot under the Vite base URL', async () => {
  const urls = [];
  const result = await data.loadHousingSites({
    baseUrl: '/tracker/',
    fetchImpl: async (url) => { urls.push(url); return { ok: true, json: async () => collection(feature(17)) }; },
  });
  assert.deepEqual(urls, ['/tracker/data/official/city-housing-tracker-sites.geojson']);
  assert.equal(result.value.records[0].id, 'housing-site:17');
});

test('checked-in housing asset bytes and manifest match the verified ArcGIS profile', async () => {
  const assetPath = 'public/data/official/city-housing-tracker-sites.geojson';
  const bytes = await readFile(assetPath);
  const manifest = JSON.parse(await readFile('data/manifests/city-housing-sites-source.json', 'utf8'));
  assert.equal(bytes.length, 318738);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'd862cefe3e283e7c1e3926f0928caddb80cf323315f1e90e8d7a116395625e7e');
  assert.equal(bytes.length, manifest.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.sha256);
  assert.equal(manifest.record_count, 1216);
  assert.equal(manifest.objectid_count, 1216);
  assert.equal(manifest.objectid_sha256, 'ace2698dfa1be3a20f4c8288725bcc8bfb15d4a2a28ef806e2907e5dce9adc5e');
  assert.equal(manifest.last_edit_date, 1772790283047);
  assert.equal(manifest.publisher, null);
  assert.equal(manifest.record_vintage, null);
  assert.equal(manifest.license_note.includes('not stated'), true);
  assert.equal(manifest.attribution_note.includes('not stated'), true);
  const geojson = JSON.parse(bytes.toString('utf8'));
  assert.equal(geojson.features.length, 1216);
  for (const feature of geojson.features) {
    assert.deepEqual(Object.keys(feature.properties).sort(), ['ADDRESS', 'MUN', 'OBJECTID', 'PAMS_PIN', 'PROJ_ID', 'PZProjName', 'WARD']);
    assert.equal(feature.properties.MUN, '0714');
  }
});

test('Git preserves City housing tracker snapshot response bytes', () => {
  const asset = 'public/data/official/city-housing-tracker-sites.geojson';
  const attribute = execFileSync('git', ['check-attr', 'text', '--', asset], { encoding: 'utf8' }).trim();
  assert.equal(attribute, `${asset}: text: unset`);
  const literalBlob = execFileSync('git', ['hash-object', '--no-filters', asset], { encoding: 'utf8' }).trim();
  const filteredBlob = execFileSync('git', ['hash-object', `--path=${asset}`, asset], { encoding: 'utf8' }).trim();
  assert.equal(filteredBlob, literalBlob, 'Git clean conversion must preserve the ArcGIS response bytes');
});
