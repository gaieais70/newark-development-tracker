import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeBuildings,
  normalizeBoundary,
  normalizeCensus,
  normalizePermits,
  normalizeRent,
  normalizeSourceUrl,
  normalizeZone,
} from '../../src/core/data/index.js';

test('duplicate permit numbers retain distinct stable records and report duplicates', () => {
  const raw = { type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: { type: 'Point', coordinates: [-74.17, 40.73] }, properties: { permitno: 'NJ-25-111', permitdate: '2026-01-30', permittype: 'New' } },
    { type: 'Feature', geometry: { type: 'Point', coordinates: [-74.18, 40.74] }, properties: { permitno: 'NJ-25-111', permitdate: '2026-01-30', permittype: 'New' } },
  ] };
  const result = normalizePermits(raw);
  assert.equal(result.value.records.length, 2);
  assert.notEqual(result.value.records[0].id, result.value.records[1].id);
  assert.deepEqual(result.value.records.map(({ id }) => id), [
    'permit:NJ-25-111:2026-01-30:0', 'permit:NJ-25-111:2026-01-30:1',
  ]);
  assert.equal(result.value.latestDate, '2026-01-30');
  assert.ok(result.issues.some(({ code }) => code === 'duplicate-permit-number'));
});

test('census suppression values and unsafe source URLs stay unavailable', () => {
  const census = normalizeCensus({ type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.8], [-74.2, 40.7]]] }, properties: { TRACT: '000100', GEOID: '34013000100' } },
  ] }, [{ tract: '000100', year: 2023, median_hh_income: -666666666, median_gross_rent: null }]);
  assert.equal(census.value.rows[0].median_hh_income, null);
  assert.equal(census.value.rows[0].median_gross_rent, null);
  assert.equal(normalizeSourceUrl('javascript:alert(1)'), null);
});

test('census tract identifiers retain leading zeroes and expose county GEOIDs', () => {
  const result = normalizeCensus({ type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.8], [-74.2, 40.7]]] }, properties: { TRACT: 100, GEOID: 34013000100 } },
  ] }, [{ tract: '000100', year: '2023', median_hh_income: '42000', median_gross_rent: '1200', total_pop: '100', total_occupied: '40', renter_occupied: '20' }]);
  assert.equal(result.value.tracts.features[0].properties.tract, '000100');
  assert.equal(result.value.tracts.features[0].properties.geoid, '34013000100');
  assert.equal(result.value.tracts.features[0].properties.appId, 'tract:34013000100');
  assert.deepEqual(Object.keys(result.value.rows[0]), ['tract', 'year', 'median_hh_income', 'median_gross_rent', 'total_pop', 'total_occupied', 'renter_occupied']);
});

test('rent months sort chronologically and duplicate month keys are rejected', () => {
  const normalized = normalizeRent([{ date: '2024-02-29', value: '2100' }, { date: '2023-02-28', value: '2000' }]);
  assert.deepEqual(normalized.value, [
    { month: '2023-02', date: '2023-02-28', value: 2000 },
    { month: '2024-02', date: '2024-02-29', value: 2100 },
  ]);
  assert.throws(() => normalizeRent([{ date: '2024-02-01', value: 1 }, { date: '2024-02-29', value: 2 }]), /duplicate month/i);
});

test('rent invalid dates are reported and excluded while duplicate valid months still reject', () => {
  const result = normalizeRent([
    { date: '2024-02-29', value: 2100 },
    { date: '2024-02-30', value: 2200 },
    { date: 'not-a-date', value: 2300 },
  ]);
  assert.deepEqual(result.value, [{ month: '2024-02', date: '2024-02-29', value: 2100 }]);
  assert.equal(result.issues.length, 2);
  assert.ok(result.issues.every(({ code }) => code === 'invalid-rent-date'));
  assert.throws(() => normalizeRent([{ date: '2024-02-01', value: 1 }, { date: '2024-02-29', value: 2 }]), /duplicate month/i);
});

test('buildings retain geometry and only positive finite heights', () => {
  const result = normalizeBuildings({ type: 'FeatureCollection', features: [
    { type: 'Feature', id: 'a', geometry: { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.8], [-74.2, 40.7]]] }, properties: { height: '12.5' } },
    { type: 'Feature', id: 'b', geometry: { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.8], [-74.2, 40.7]]] }, properties: { height: '-1' } },
  ] });
  assert.equal(result.value.features.length, 2);
  assert.equal(result.value.features[0].properties.height, 12.5);
  assert.equal(result.value.features[0].properties.hasHeight, true);
  assert.equal(result.value.features[1].properties.height, null);
  assert.equal(result.value.features[1].properties.hasHeight, false);
});

test('source URLs retain only web schemes', () => {
  assert.equal(normalizeSourceUrl('https://example.org/source'), 'https://example.org/source');
  assert.equal(normalizeSourceUrl('http://example.org/source'), 'http://example.org/source');
  assert.equal(normalizeSourceUrl('file:///tmp/source'), null);
});

test('polygon normalizers exclude malformed rings and Point normalizers reject nested coordinates', () => {
  const badPolygon = { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.8]]] };
  const polygonResult = normalizeBoundary({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: badPolygon, properties: {} }] });
  assert.equal(polygonResult.value.features.length, 0);
  assert.equal(polygonResult.issues[0].code, 'invalid-geometry');
  const zoneResult = normalizeZone({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: badPolygon, properties: {} }] }, 'uez');
  assert.equal(zoneResult.value.features.length, 0);
  const permitResult = normalizePermits({ type: 'FeatureCollection', features: [{
    type: 'Feature', geometry: { type: 'Point', coordinates: [[-74.2, 40.7], [-74.1, 40.8]] },
    properties: { permitno: 'P-1', permitdate: '2026-01-01' },
  }] });
  assert.equal(permitResult.value.records.length, 0);
  assert.equal(permitResult.issues[0].code, 'invalid-permit');
});

test('census GEOIDs must be Essex 34013 and match an untruncated six-digit tract', () => {
  const polygon = { type: 'Polygon', coordinates: [[[-74.2, 40.7], [-74.1, 40.7], [-74.1, 40.8], [-74.2, 40.8], [-74.2, 40.7]]] };
  const result = normalizeCensus({ type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: polygon, properties: { TRACT: '1000001', GEOID: '34013000100' } },
    { type: 'Feature', geometry: polygon, properties: { TRACT: '000200', GEOID: '36061000200' } },
    { type: 'Feature', geometry: polygon, properties: { TRACT: '000300', GEOID: '34013000200' } },
  ] }, [
    { tract: '1000001', year: 2023 },
    { tract: '000100', year: 2023 },
  ]);
  assert.equal(result.value.tracts.features.length, 0);
  assert.equal(result.value.rows.length, 1);
  assert.equal(result.value.rows[0].tract, '000100');
  assert.equal(result.issues.filter(({ code }) => code === 'invalid-tract-feature').length, 3);
  assert.ok(result.issues.some(({ code, recordId }) => code === 'invalid-census-row' && recordId === null));
});
