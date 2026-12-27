import test from 'node:test';
import assert from 'node:assert/strict';
import { PERMIT_FIELDS, buildPermits, locate, wardLookup } from '../../scripts/fetch-permits.mjs';

const parcels = new Map([['10|5', { point: [-74.17, 40.73], address: '1 MAIN ST' }], ['11|2', { point: [-74.18, 40.74], address: null }]]);
const row = (values) => ({ pk: '1', permitno: '26CP000001', permittypedesc: 'New', permitdate: '2026-02-03T00:00:00.000', status: 'P',
  constcost: '100', totalfee: '5', squarefeet: '0', salegained: '0', rentgained: '12', block: '10', lot: '5', usegroupdesc: 'Business Uses', ...values });

test('a permit is placed on its lot, or on the lot it was divided from', () => {
  assert.equal(locate(parcels, '10', '5').location, 'lot');
  assert.equal(locate(parcels, '10', '5.02').location, 'parent lot');
  assert.equal(locate(parcels, '10', '6'), null);
});

test('wards carry over by lot, then by block only when the block has one ward', () => {
  const at = (block, lot, ward) => ({ properties: { block, lot, ward } });
  const wardOf = wardLookup([at('10', '5', 'CW'), at('10', '6', 'EW'), at('11', '2', 'SW')]);
  assert.equal(wardOf('10', '5'), 'CW');
  assert.equal(wardOf('10', '7'), null);
  assert.equal(wardOf('11', '9'), 'SW');
});

test('built permits keep completed records, count unmatched ones, and never carry an owner', () => {
  const { features, unlocated } = buildPermits({ parcels, wardOf: () => null, rows: [
    row({ pk: '2', owner: 'DOE, JANE' }),
    row({ pk: '3', permitdate: '2025-01-02T00:00:00.000', status: 'C', certdate: '2026-01-05T00:00:00.000', certtypedesc: 'Certificate of Occupancy' }),
    row({ pk: '4', lot: '99' }),
  ] });
  assert.equal(unlocated, 1);
  assert.deepEqual(features.map(({ properties }) => [properties.permitdate, properties.status, properties.certdate]),
    [['2025-01-02', 'Certificate issued', '2026-01-05'], ['2026-02-03', 'Permit issued', undefined]]);
  assert.equal(features[1].properties.units_rent, 12);
  for (const { properties } of features) assert.ok(Object.keys(properties).every((key) => PERMIT_FIELDS.includes(key)));
});

test('an unknown permit status stops the refresh', () => {
  assert.throws(() => buildPermits({ parcels, wardOf: () => null, rows: [row({ status: 'Z' })] }), /Unknown permit status/);
});
