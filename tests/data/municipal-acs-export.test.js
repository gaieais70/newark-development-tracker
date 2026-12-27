import test from 'node:test';
import assert from 'node:assert/strict';
import { createMunicipalAcsCsv } from '../../src/features/municipal-acs/export.js';

const profile = {
  period: '2020-2024', releaseDate: '2026-01-29',
  rows: [
    { geoId: '0600000US3401351000', name: 'Newark city, Essex County, New Jersey', state: '34', county: '013', countySubdivision: '51000', metrics: {
      B01003: { estimate: 310178, moe: 77 }, B19013: { estimate: 52060, moe: 1772 }, B25064: { estimate: 1392, moe: 21 },
    } },
    { geoId: '0600000US3401730210', name: 'Harrison town, Hudson County, New Jersey', state: '34', county: '017', countySubdivision: '30210', metrics: {
      B01003: { estimate: 20369, moe: 49 }, B19013: { estimate: 93013, moe: 12460 }, B25064: { estimate: 2226, moe: 94 },
    } },
  ],
};

test('municipal ACS CSV includes provenance, identities, estimates, and margins', () => {
  const result = createMunicipalAcsCsv(profile, { available: true, exportedAt: '2026-10-06T00:00:00.000Z' });
  assert.equal(result.ok, true);
  assert.equal(result.count, 2);
  assert.equal(result.filename, 'newark-harrison-acs-2020-2024.csv');
  assert.match(result.body, /period,release_date,geo_id,municipality,state,county,county_subdivision,B01003_estimate,B01003_moe,B19013_estimate,B19013_moe,B25064_estimate,B25064_moe,source_asset_sha256,confidence_level,exported_at,provenance_note/);
  assert.match(result.body, /2020-2024,2026-01-29,0600000US3401351000/);
  assert.match(result.body, /Newark city, Essex County, New Jersey/);
  assert.match(result.body, /310178,77,52060,1772,1392,21/);
  assert.match(result.body, /4c1778a9b1fd97324a3614911506f5e4a0af15ca2869e2f1ac0da3102250d38d,90%,2026-10-06T00:00:00.000Z/);
  assert.match(result.body, /Harrison town, Hudson County, New Jersey/);
});

test('municipal ACS CSV rejects unavailable or malformed profiles', () => {
  assert.equal(createMunicipalAcsCsv(profile, { available: false }).ok, false);
  assert.equal(createMunicipalAcsCsv({ ...profile, rows: [] }, { available: true }).ok, false);
  const negative = structuredClone(profile);
  negative.rows[0].metrics.B19013.estimate = -1;
  assert.equal(createMunicipalAcsCsv(negative, { available: true }).ok, false);
});
