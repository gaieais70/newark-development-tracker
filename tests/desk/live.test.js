import test from 'node:test';
import assert from 'node:assert/strict';
import { deedDate, lookupSite, nearbyLots, outlineSqft, readFlood, readParcel } from '../../src/features/desk/live.js';
import { liveRows } from '../../src/features/desk/live-view.js';

const RINGS = [[[-74.07, 40.78], [-74.06, 40.78], [-74.06, 40.79], [-74.07, 40.78]]];
const TAX = { PCLBLOCK: '57', PCLLOT: '10', PROP_CLASS: '4B', PROP_LOC: '70 ENTERPRISE AVENUE', LAND_VAL: 2000000, IMPRVT_VAL: 8000000, NET_VALUE: 10000000,
  LAST_YR_TX: 400000, CALC_ACRE: 1, Shape__Area: 7057.82, SALE_PRICE: 35310000, DEED_DATE: '101028', LAND_DESC: '1 ACRE', PCL_PBDATE: 1761714000000 };
const town = { tax: { effective_per_100: 1.5, general_per_100: 3 } };

/** Answers by layer; a missing layer returns no features, and `fail` lists layers that error. */
function service(answers = {}, fail = []) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const key = /Parcels/.test(url) ? 'parcel' : /FeatureServer/.test(url) ? url.match(/(\w+)\/FeatureServer/)[1] : url.match(/(\w+)\/MapServer\/(\d+)/).slice(1).join('/');
    calls.push({ key, url, body: options.body && Object.fromEntries(options.body) });
    if (fail.includes(key)) return { ok: false, status: 503 };
    return { ok: true, json: async () => ({ features: (answers[key] ?? []).map((item) => (item.attributes ? item : { attributes: item })) }) };
  };
  return { calls, fetchImpl };
}
const parcel = [{ attributes: TAX, geometry: { rings: RINGS } }];
const row = (rows, label) => rows.find(([name]) => name === label);

test('deed dates are read as year, month, day across the century', () => {
  assert.equal(deedDate('101028', 2026), '2010-10-28');
  assert.equal(deedDate('870315', 2026), '1987-03-15');
  assert.equal(deedDate('261301', 2026), null);
  assert.equal(deedDate(null), null);
});

test('the lot outline tests physical constraints; the point tests districts', async () => {
  const { calls, fetchImpl } = service({ parcel });
  const live = await lookupSite([-74.07, 40.78], { municipalityId: 'secaucus', fetchImpl });
  const type = (key) => calls.find((call) => call.key === key).body.geometryType;
  for (const key of ['Hydrography/43', 'Hydrography/48', 'Hydrography/30', 'Environmental/40', 'Environmental_NJEMS/0']) assert.equal(type(key), 'esriGeometryPolygon', key);
  for (const key of ['Government/31', 'Government/24', 'Land/57']) assert.equal(type(key), 'esriGeometryPoint', key);
  assert.equal(calls.some((call) => /zon/i.test(call.key)), false, 'no zoning layer is asked outside the three cities');
  assert.equal(live.parcel.value.lotSqft, 43560);
  assert.match(row(liveRows(live, town), 'Implied value')[1], /\$20\.00M/); // 10M at a 50% ratio
  assert.match(row(liveRows(live, town), 'Last sale')[1], /2010-10-28/);
});

test('a failed service is reported as not checked, never as clear', async () => {
  const live = await lookupSite([-74.07, 40.78], { fetchImpl: service({ parcel }, ['Hydrography/43', 'Environmental_NJEMS/0', 'Land/55']).fetchImpl });
  const rows = liveRows(live, town);
  for (const label of ['FEMA flood zone', 'Contaminated sites', 'Historic status']) {
    assert.match(row(rows, label)[1], /^Not checked/);
    assert.equal(row(rows, label)[2], 'unknown');
  }
  assert.equal(row(rows, 'Deed notice')[2], 'clear');
});

test('no lot falls back to the point, and an old redevelopment layer never says no', async () => {
  const { calls, fetchImpl } = service();
  const live = await lookupSite([-74.07, 40.78], { fetchImpl });
  assert.equal(live.lotTested, false);
  assert.equal(calls.find((call) => call.key === 'Hydrography/43').body.geometryType, 'esriGeometryPoint');
  const rows = liveRows(live, town);
  assert.match(row(rows, 'Lot')[1], /not on a street/);
  assert.deepEqual([row(rows, 'Redevelopment area')[2], row(rows, 'FEMA flood zone')[2]], ['unknown', 'unknown']);
});

test('the most severe flood zone on the lot wins', () => {
  const zones = [['X', 'AREA OF MINIMAL FLOOD HAZARD'], ['AREA NOT INCLUDED', ' '], ['X', '0.2 PCT ANNUAL CHANCE FLOOD HAZARD'], ['AE', ' ']].map(([FLD_ZONE, ZONE_SUBTY]) => ({ attributes: { FLD_ZONE, ZONE_SUBTY } }));
  assert.match(readFlood(zones).label, /Zone AE/);
  assert.match(readFlood(zones.slice(0, 3)).label, /0\.2%/);
  assert.equal(readFlood(zones.slice(0, 1)).level, 'low');
  assert.equal(readFlood(zones.slice(1, 2)), null);
});

test('stacked condominium records hide unit-level values', () => {
  const lot = readParcel([{ attributes: TAX, geometry: { rings: RINGS } }, { attributes: { ...TAX, NET_VALUE: 5 } }]);
  assert.deepEqual([lot.recordCount, lot.assessed, lot.lastTax, lot.salePrice], [2, null, null, null]);
  assert.equal(lot.lotSqft, 43560);
});

const zoned = async (municipalityId, answers, label = 'Zoning') => row(liveRows(await lookupSite([-74.06, 40.73], { municipalityId, fetchImpl: service(answers).fetchImpl }), town), label);

test('Jersey City zoning separates base districts, redevelopment plans, and the Meadowlands', async () => {
  const plan = { Zoning_Districts: [{ ZONE: 'Journal Square 2060', REPLAN: 'Yes', NAME: 'Journal Square 2060', ADPT_DATE: 1282694400000, LINK: 'https://example.org/plan' }],
    Redevelopment_Districts: [{ ZONES: 'Zone 3' }], Inclusionary_Zoning: [{ InclusionaryZoning: 'Ten Percent (10%) On-Site Set-Aside' }] };
  const [, message, level, link] = await zoned('jersey-city', plan);
  assert.match(message, /Journal Square 2060 redevelopment plan, first adopted 2010-08-25.*Plan district: Zone 3/);
  assert.deepEqual([level, link], ['check', 'https://example.org/plan']);
  assert.match((await zoned('jersey-city', plan, 'Affordable housing zone'))[1], /^10%/);
  assert.match((await zoned('jersey-city', { Zoning_Districts: [{ ZONE: 'R-1', REPLAN: 'No', NAME: 'Neighborhood Housing', LINK: 'javascript:alert(1)' }] })).join(), /District R-1, Neighborhood Housing\.,clear,$/);
  assert.match((await zoned('jersey-city', { Zoning_Districts: [{ ZONE: 'N.J.S.E.A.', REPLAN: 'No' }] }))[1], /NJSEA/);
});

test('Newark zoning lists homes by district, and a plan replaces the district', async () => {
  const [, message] = await zoned('newark', { newark_parcels_2023: [{ ZONING: 'R-5', ZON_DESC: 'Residential Mid-Rise Multifamily', ZONING_UPD: 1700179200000 }],
    Zoning_Permitted_Uses: [{ USE_: 'Low-Rise Multi-Family Dwellings', ALLOWANCE: 'P' }, { USE_: 'Mid-Rise Multi-Family Dwellings', ALLOWANCE: 'C' }] });
  assert.match(message, /District R-5.*mid-rise multi-family dwellings \(conditional\).*8 stories or 96 ft.*from 2021.*as of 2023-11-17/);
  assert.match((await zoned('newark', { newark_parcels_2023: [{ ZONING: 'I-3' }] }))[1], /no homes permitted/);
  assert.match((await zoned('newark', { newark_parcels_2023: [{ ZONING: 'RDV', REDEV_2023: 'Lincoln Park' }] }))[1], /^Lincoln Park redevelopment plan\. The plan replaces/);
  assert.equal((await zoned('newark', {}))[2], 'unknown');
});

test('Hoboken zoning tells a superseding plan from an optional overlay', async () => {
  const base = { '20200817_Hoboken_Zoning_Project': [{ Zone_: 'I-2', CommZone: 'I-2', Hyperlink: '<a href="https://ecode360.com/15237818" target="_blank">I-2</a>' }] };
  const plan = (OverlaySup) => ({ ...base, '20200824_Hoboken_Zoning_RehabRedev_Project': [{ CommZone: 'Southwest', OverlaySup }] });
  assert.equal((await zoned('hoboken', base))[3], 'https://ecode360.com/15237818');
  assert.match((await zoned('hoboken', plan('Overlay Plan')))[1], /District I-2\. Optional overlay plan: Southwest/);
  assert.match((await zoned('hoboken', plan('Superseding Plan')))[1], /^Southwest redevelopment plan\. The plan replaces/);
});

test('the rent benchmark uses the ZIP code when known and says when it is area-wide', async () => {
  const rent = async (zip) => row(liveRows(await lookupSite([-74.06, 40.73], { fetchImpl: service({ parcel, AddressPoints: zip ? [{ POST_CODE: zip }] : [] }).fetchImpl }), { ...town, county: 'Hudson' }), 'HUD fair market rent')[1];
  assert.match(await rent('07306'), /ZIP 07306: \$2,340 one bedroom, \$2,600 two bedroom/);
  assert.match(await rent('07094'), /Hudson County: \$2,514.*area-wide/);
});

test('historic status keeps listed and eligible records only, once each', async () => {
  const item = (NAME, STATUS, DEMOLISHED = 'NO') => ({ NAME, STATUS, DEMOLISHED });
  const live = await lookupSite([-74.04, 40.71], { fetchImpl: service({ 'Land/57': [item('Van Vorst Park', 'LISTED'), item('Survey Area', 'IDENTIFIED'), item('Old Mill', 'NOT_ELIGIBLE')],
    'Land/55': [item('Van Vorst Park', 'LISTED'), item('City Hall', 'LISTED_HD'), item('Gone', 'ELIGIBLE', 'YES')] }).fetchImpl });
  assert.deepEqual(live.historic.value, [{ name: 'Van Vorst Park', status: 'listed' }, { name: 'City Hall', status: 'listed' }]);
});

test('neighbour outlines come from one distance query, and a service error is thrown', async () => {
  const calls = [];
  const reply = (body) => async (url, options) => { calls.push(Object.fromEntries(options.body)); return { ok: true, json: async () => body }; };
  assert.deepEqual(await nearbyLots([-74.156, 40.729], { fetchImpl: reply({ features: [{ geometry: { rings: RINGS } }, { attributes: {} }] }) }), RINGS);
  assert.deepEqual([calls.length, calls[0].distance, calls[0].units], [1, '150', 'esriSRUnit_Meter']);
  await assert.rejects(nearbyLots([-74.156, 40.729], { fetchImpl: reply({ error: { message: 'too busy' } }) }), /too busy/);
});

test('lot area comes from the outline, and a conflicting assessor acreage is flagged', async () => {
  // Real record: Newark block 235 lot 1 lists 30,722 square feet in the acreage field.
  assert.ok(Math.abs(outlineSqft({ Shape__Area: 413.23 }, 40.729) - 2553) < 5);
  assert.equal(outlineSqft({ Shape__Area: null }, 40.7), null);
  const rows = async (extra) => liveRows(await lookupSite([-74.07, 40.78], { fetchImpl: service({ parcel: [{ attributes: { ...TAX, ...extra }, geometry: { rings: RINGS } }] }).fetchImpl }), town);
  assert.equal(row(await rows({}), 'Lot area')[2], 'clear');
  assert.match(row(await rows({ CALC_ACRE: 30722 }), 'Lot area')[1], /confirm with a survey/);
});
