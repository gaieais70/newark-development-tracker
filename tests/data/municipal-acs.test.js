import test from 'node:test';
import assert from 'node:assert/strict';
import * as data from '../../src/core/data/index.js';

const geoIds = ['0600000US3401351000', '0600000US3401730210'];
const row = (geoId, changes = {}) => {
  const newark = geoId === geoIds[0];
  return {
    geoId,
    name: newark ? 'Newark city, Essex County, New Jersey' : 'Harrison town, Hudson County, New Jersey',
    state: '34', county: newark ? '013' : '017', countySubdivision: newark ? '51000' : '30210',
    metrics: {
      B01003: { estimate: newark ? 310178 : 20369, moe: newark ? 77 : 49 },
      B19013: { estimate: newark ? 52060 : 93013, moe: newark ? 1772 : 12460 },
      B25064: { estimate: newark ? 1392 : 2226, moe: newark ? 21 : 94 },
    },
    ...changes,
  };
};
const fixture = () => ({ schema: 'acs5-2024-cousub-v1', period: '2020-2024', releaseDate: '2026-01-29', geography: 'county subdivision', rows: [row(geoIds[1]), row(geoIds[0])] });

test('core data exports the municipal ACS normalizer, loader and local asset name', () => {
  assert.equal(typeof data.normalizeMunicipalAcs, 'function');
  assert.equal(typeof data.loadMunicipalAcs, 'function');
  assert.equal(data.MUNICIPAL_ACS_ASSET, 'data/official/newark-harrison-acs5-2024.json');
});

test('normalizes the exact Newark and Harrison 2020–2024 ACS identities and six E/M pairs', () => {
  const result = data.normalizeMunicipalAcs(fixture());
  assert.deepEqual(result.issues, []);
  assert.equal(result.value.period, '2020-2024');
  assert.equal(result.value.releaseDate, '2026-01-29');
  assert.deepEqual(result.value.rows.map(({ geoId }) => geoId), geoIds);
  assert.deepEqual(result.value.rows[0].metrics, {
    B01003: { estimate: 310178, moe: 77 },
    B19013: { estimate: 52060, moe: 1772 },
    B25064: { estimate: 1392, moe: 21 },
  });
  assert.deepEqual(result.value.rows[1].metrics, {
    B01003: { estimate: 20369, moe: 49 },
    B19013: { estimate: 93013, moe: 12460 },
    B25064: { estimate: 2226, moe: 94 },
  });
});

test('rejects wrong schema, period, release, geography and extra or missing keys', () => {
  const bad = [];
  bad.push({ ...fixture(), schema: 'acs1-2024-cousub-v1' });
  bad.push({ ...fixture(), period: '2024' });
  bad.push({ ...fixture(), releaseDate: '2026-01-30' });
  bad.push({ ...fixture(), geography: 'tract' });
  bad.push({ ...fixture(), extra: true });
  bad.push({ ...fixture(), rows: [row(geoIds[0])] });
  bad.push({ ...fixture(), rows: [row(geoIds[0]), row(geoIds[0])] });
  for (const value of bad) assert.throws(() => data.normalizeMunicipalAcs(value));
});

test('rejects same-named or malformed municipal identities and metrics', () => {
  const wrongCounty = fixture();
  wrongCounty.rows[0].county = '013';
  const wrongName = fixture();
  wrongName.rows[0].name = 'Newark city, Essex County, New Jersey';
  const missingMoe = fixture();
  delete missingMoe.rows[0].metrics.B19013.moe;
  const missingMetric = fixture();
  delete missingMetric.rows[0].metrics.B25064;
  const extraMetric = fixture();
  extraMetric.rows[0].metrics.B99999 = { estimate: 1, moe: 1 };
  const extraRowKey = fixture();
  extraRowKey.rows[0].status = 'approved';
  for (const value of [wrongCounty, wrongName, missingMoe, missingMetric, extraMetric, extraRowKey]) {
    assert.throws(() => data.normalizeMunicipalAcs(value));
  }
});

test('maps each documented ACS jam value and explicit null to missing independently', () => {
  const sentinels = [-999999999, -888888888, -777777777, -666666666, -555555555, -333333333, -222222222];
  for (const sentinel of sentinels) {
    const value = fixture();
    value.rows[0].metrics.B19013.estimate = sentinel;
    value.rows[0].metrics.B19013.moe = null;
    const normalized = data.normalizeMunicipalAcs(value).value.rows.find((item) => item.geoId === geoIds[1]).metrics.B19013;
    assert.deepEqual(normalized, { estimate: null, moe: null });
  }
  const explicitNull = fixture();
  explicitNull.rows[0].metrics.B01003.estimate = null;
  assert.deepEqual(data.normalizeMunicipalAcs(explicitNull).value.rows.find((item) => item.geoId === geoIds[1]).metrics.B01003, { estimate: null, moe: 49 });
});

test('rejects undocumented negatives, fractional/nonfinite values and missing E/M keys', () => {
  const cases = [];
  for (const invalid of [-1, -123, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '310178']) {
    const value = fixture();
    value.rows[0].metrics.B01003.estimate = invalid;
    cases.push(value);
  }
  const missingEstimate = fixture(); delete missingEstimate.rows[0].metrics.B01003.estimate; cases.push(missingEstimate);
  const missingMoe = fixture(); delete missingMoe.rows[0].metrics.B01003.moe; cases.push(missingMoe);
  for (const value of cases) assert.throws(() => data.normalizeMunicipalAcs(value));
});

test('loader fetches only the local snapshot under the Vite base URL', async () => {
  const urls = [];
  const result = await data.loadMunicipalAcs({
    baseUrl: '/tracker/',
    fetchImpl: async (url) => { urls.push(url); return { ok: true, json: async () => fixture() }; },
  });
  assert.deepEqual(urls, ['/tracker/data/official/newark-harrison-acs5-2024.json']);
  assert.deepEqual(result.value.rows.map(({ geoId }) => geoId), geoIds);
});
