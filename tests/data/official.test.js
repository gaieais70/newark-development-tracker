import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import * as data from '../../src/core/data/index.js';

const sourceUrl = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_ACS2026/MapServer/22';
const assetPath = 'public/data/official/newark-harrison-cousub-2026.geojson';
const expectedIds = ['municipality:3401351000', 'municipality:3401730210'];
const ringA = [[-74.2, 40.7], [-74.19, 40.7], [-74.19, 40.71], [-74.2, 40.7]];
const ringB = [[-74.16, 40.74], [-74.15, 40.74], [-74.15, 40.75], [-74.16, 40.74]];
const sourceFeature = (geoid, name, basename, county, cousub, ring) => ({
  type: 'Feature',
  properties: {
    GEOID: geoid, NAME: name, BASENAME: basename, STATE: '34', COUNTY: county,
    COUSUB: cousub, AREALAND: 1, AREAWATER: 0,
  },
  geometry: { type: 'Polygon', coordinates: [ring] },
});
const officialFixture = () => ({
  type: 'FeatureCollection',
  features: [
    sourceFeature('3401351000', 'Newark city', 'Newark', '013', '51000', ringA),
    sourceFeature('3401730210', 'Harrison town', 'Harrison', '017', '30210', ringB),
  ],
});

test('core data index exposes the official municipality normalizer and loader', () => {
  assert.equal(typeof data.normalizeOfficialMunicipalities, 'function');
  assert.equal(typeof data.loadOfficialMunicipalities, 'function');
});

test('official normalizer accepts exactly the Newark and Harrison 2026 identities', (t) => {
  if (typeof data.normalizeOfficialMunicipalities !== 'function') return t.skip('official normalizer is not implemented yet');
  const result = data.normalizeOfficialMunicipalities(officialFixture());
  assert.deepEqual(result.value.features.map(({ properties }) => properties.appId).sort(), expectedIds);
  assert.deepEqual(result.issues, []);
  for (const feature of result.value.features) {
    assert.equal(feature.properties.kind, 'municipality');
    assert.equal(feature.properties.sourceUrl, sourceUrl);
    assert.equal(feature.properties.asOf, '2026-01-01');
    assert.ok(['Newark city', 'Harrison town'].includes(feature.properties.title));
    assert.ok(feature.properties.raw.GEOID);
    assert.equal(feature.id, feature.properties.appId);
  }
});

test('official normalizer rejects missing, duplicate, unexpected, mismatched, and malformed records', (t) => {
  if (typeof data.normalizeOfficialMunicipalities !== 'function') return t.skip('official normalizer is not implemented yet');
  const full = officialFixture();
  assert.throws(() => data.normalizeOfficialMunicipalities({ ...full, features: [full.features[0]] }), /exact|missing|expected/i);
  assert.throws(() => data.normalizeOfficialMunicipalities({ ...full, features: [...full.features, full.features[0]] }), /duplicate|exact|feature/i);
  assert.throws(() => data.normalizeOfficialMunicipalities({ ...full, features: [full.features[0], sourceFeature('3401359999', 'Other', 'Other', '013', '59999', ringB)] }), /unexpected|identity|GEOID/i);
  assert.throws(() => data.normalizeOfficialMunicipalities({ ...full, features: [sourceFeature('3401351000', 'Wrong city', 'Wrong', '013', '51000', ringA), full.features[1]] }), /identity|Newark|BASENAME/i);
  assert.throws(() => data.normalizeOfficialMunicipalities({ ...full, features: [sourceFeature('3401351000', 'Newark city', 'Newark', '013', '51000', ringA.slice(0, -1)), full.features[1]] }), /geometry|polygon|ring/i);
  const nonfinite = structuredClone(full);
  nonfinite.features[0].geometry.coordinates[0][0][0] = Number.NaN;
  assert.throws(() => data.normalizeOfficialMunicipalities(nonfinite), /geometry|coordinate|finite/i);
});

test('official loader fetches the static asset below Vite base URL and normalizes it', async (t) => {
  if (typeof data.loadOfficialMunicipalities !== 'function') return t.skip('official loader is not implemented yet');
  const urls = [];
  const result = await data.loadOfficialMunicipalities({
    baseUrl: '/tracker/',
    fetchImpl: async (url) => {
      urls.push(url);
      return { ok: true, json: async () => officialFixture() };
    },
  });
  assert.deepEqual(urls, ['/tracker/data/official/newark-harrison-cousub-2026.geojson']);
  assert.deepEqual(result.value.features.map(({ properties }) => properties.appId).sort(), expectedIds);
});

test('official asset bytes and source manifest agree with the checked-in snapshot', async () => {
  const bytes = await readFile(assetPath);
  const manifest = JSON.parse(await readFile('data/manifests/official-boundary-source.json', 'utf8'));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  assert.equal(bytes.length, 48976);
  assert.equal(sha256, 'ca7820b20547719aef0cce3eec4d1fc04c1f7ddd2e90ac6b6a320f9ca5499645');
  assert.equal(bytes.length, manifest.bytes);
  assert.equal(sha256, manifest.sha256);
  assert.equal(manifest.source_url, sourceUrl);
  assert.equal(manifest.vintage, '2026-01-01');
  assert.match(manifest.retrieved_on, /^2026-10-01$/);
  assert.deepEqual(manifest.expected_geoids, ['3401351000', '3401730210']);
  assert.match(manifest.license_note, /statistical.*not.*legal/i);
  const query = new URL(manifest.query_url);
  assert.equal(query.searchParams.get('f'), 'geojson');
  assert.equal(query.searchParams.get('outSR'), '4326');
  assert.equal(query.searchParams.get('orderByFields'), 'GEOID');
  const raw = JSON.parse(bytes.toString('utf8'));
  assert.equal(raw.type, 'FeatureCollection');
  assert.deepEqual(raw.features.map(({ properties }) => properties.GEOID).sort(), ['3401351000', '3401730210']);
});

test('Git does not apply text conversion to the official response bytes', () => {
  const asset = 'public/data/official/newark-harrison-cousub-2026.geojson';
  const attribute = execFileSync('git', ['check-attr', 'text', '--', asset], { encoding: 'utf8' }).trim();
  assert.equal(attribute, `${asset}: text: unset`);
  const literalBlob = execFileSync('git', ['hash-object', '--no-filters', asset], { encoding: 'utf8' }).trim();
  const filteredBlob = execFileSync('git', ['hash-object', `--path=${asset}`, asset], { encoding: 'utf8' }).trim();
  assert.equal(filteredBlob, literalBlob, 'Git clean conversion must preserve the response bytes');
});

test('original raw files not since refreshed keep their byte hashes', async () => {
  const snapshot = JSON.parse(await readFile('data/manifests/source-snapshot.json', 'utf8'));
  for (const { file, bytes: expectedBytes, sha256: expectedHash, superseded_by: supersededBy } of snapshot.datasets) {
    if (supersededBy) continue;
    const raw = await readFile(file.replace('src/data/', 'public/data/raw/'));
    assert.equal(raw.length, expectedBytes, `${file} byte size`);
    assert.equal(createHash('sha256').update(raw).digest('hex'), expectedHash, `${file} SHA-256`);
  }
});

test('local municipality imports retain seven-digit and accept ten-digit stable IDs', async () => {
  const features = ['1234567', '3401351000'].map((geoid, index) => ({
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [index === 0 ? ringA : ringB] },
    properties: { geoid, name: `Local town ${index + 1}`, state: 'NJ', boundary_as_of: '2026-01-01', source_url: 'https://example.org/local' },
  }));
  const file = new File([JSON.stringify({ type: 'FeatureCollection', features })], 'municipalities.geojson', { type: 'application/geo+json' });
  const imported = await data.importFile('municipalities', file);
  assert.deepEqual(imported.value.records.map(({ id }) => id), ['municipality:1234567', 'municipality:3401351000']);
  assert.equal(imported.issues.length, 0);
});
