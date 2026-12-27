import test from 'node:test';
import assert from 'node:assert/strict';
import { groupSales, nearbySales, summarizeSales } from '../../src/features/desk/sales.js';
import { parseSiteParam, siteParam } from '../../src/features/desk/site-link.js';

const POINT = [-74.05, 40.72];
const AREA = 1000 / 10.7639 / Math.cos(40.72 * Math.PI / 180) ** 2;
let page = 0;
const sale = (rest = {}) => ({ attributes: { PCLBLOCK: '1', PCLLOT: String(page += 1), PROP_CLASS: '1', SALE_PRICE: 100000, DEED_DATE: '240621', DEED_BOOK: '9', DEED_PAGE: String(page), Shape__Area: AREA, ...rest }, centroid: { x: -74.05, y: 40.72 } });

test('a deed covering several lots counts its price once over their combined area', () => {
  const deed = { DEED_PAGE: 'same', SALE_PRICE: 30000000 };
  const [row, ...rest] = groupSales([sale(deed), sale(deed), sale(deed)], POINT);
  assert.equal(rest.length, 0);
  assert.deepEqual([row.lotCount, row.sqft, Math.round(row.perSqft)], [3, 3000, 10000]);
  assert.equal(groupSales([sale({ DEED_PAGE: 'm' }), sale({ DEED_PAGE: 'm', PROP_CLASS: '2' })], POINT)[0].group, 'mixed');
});

test('condominium units, nominal prices, houses, and lots without area are left out', () => {
  assert.deepEqual(groupSales([sale({ PCLQCODE: 'P0010' }), sale({ SALE_PRICE: 1 }), sale({ PROP_CLASS: '2' }), sale({ Shape__Area: 0 }), sale({ DEED_DATE: null })], POINT), []);
});

test('a median needs five sales', () => {
  const rows = (count) => Array.from({ length: count }, (_, index) => ({ group: 'vacant', perSqft: (index + 1) * 10 }));
  assert.equal(summarizeSales(rows(4))[0].median, undefined);
  assert.deepEqual(summarizeSales(rows(5)), [{ group: 'vacant', count: 5, low: 20, median: 30, high: 40 }]);
});

test('the query bounds two-digit years, and a service error is thrown', async () => {
  let where;
  const reply = (body) => async (_, options) => { where = options.body.get('where'); return { ok: true, json: async () => body }; };
  const result = await nearbySales(POINT, { year: 2026, fetchImpl: reply({ features: [sale()], exceededTransferLimit: true }) });
  assert.match(where, /DEED_DATE>='210101' AND DEED_DATE<'270101'/);
  assert.deepEqual([result.sales.length, result.truncated, result.since], [1, true, 2021]);
  await assert.rejects(nearbySales(POINT, { fetchImpl: reply({ error: { message: 'busy' } }) }), /busy/);
});

test('a site link round-trips, and malformed links are refused', () => {
  const points = [[-74.156, 40.729], [-74.15605, 40.72911]];
  assert.deepEqual(parseSiteParam(siteParam(points)), points);
  for (const value of [null, '', '40.7', '40.7,-74.1;', '40.7,-74.1;x,y', '95,-74', Array(31).fill('40.7,-74.1').join(';')]) assert.equal(parseSiteParam(value), null, String(value));
});
