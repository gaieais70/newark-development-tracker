import test from 'node:test';
import assert from 'node:assert/strict';
import { findLots, findWhere, insideRings } from '../../src/features/desk/find.js';
import { createShortlist } from '../../src/features/desk/shortlist.js';
import { modelParam, parseModelParam } from '../../src/features/desk/site-link.js';
import { defaultInputs, validateInputs } from '../../src/features/desk/feasibility.js';
import { readRegional } from './regional-files.js';

const regional = await readRegional();
const AREA = (sqft) => sqft / 10.7639 / Math.cos(40.7347 * Math.PI / 180) ** 2;
const lot = (n, extra = {}, x = -74.1641) => ({ attributes: { OBJECTID: n, PCL_MUN: '0714', PCLBLOCK: '1', PCLLOT: String(n), PROP_CLASS: '1', PROP_LOC: `${n} MAIN`, NET_VALUE: 100, Shape__Area: AREA(12000), ...extra }, centroid: { x, y: 40.7347 } });
const box = (x) => ({ geometry: { rings: [[[x - 0.001, 40.73], [x + 0.001, 40.73], [x + 0.001, 40.74], [x - 0.001, 40.74], [x - 0.001, 40.73]]] } });
const filters = { town: 'newark', types: ['vacant'], minSqft: 10000, maxWalk: 10, skipFlood: true, zoneOnly: false };
const serve = (pages, flood) => async (url, options) => {
  if (/Hydrography/.test(url)) return flood ? { ok: true, json: async () => ({ features: flood }) } : { ok: false, status: 503 };
  const page = /OBJECTID>0$/.test(options.body.get('where')) ? 0 : 1;
  return { ok: true, json: async () => ({ features: pages[page], exceededTransferLimit: page < pages.length - 1 }) };
};

test('search filters by exact size, walk, and flood, reads every page, and drops repeats', async () => {
  const pages = [[lot(1), lot(2, { Shape__Area: AREA(9990) }), lot(3, {}, -74.23)], [lot(1), lot(4, {}, -74.1661)]];
  const { rows, floodNote } = await findLots(filters, { regional, fetchImpl: serve(pages, [box(-74.1661)]) });
  assert.deepEqual(rows.map((row) => row.lot), ['1'], 'small, distant, and flooded lots are out');
  assert.equal(rows[0].zone, '80');
  assert.equal(floodNote, null);
});

test('when flood cannot be read, lots stay in and are marked unchecked', async () => {
  const { rows, floodNote } = await findLots(filters, { regional, fetchImpl: serve([[lot(1)]], null) });
  assert.deepEqual([rows.length, rows[0].inFlood, floodNote], [1, null, 'HTTP 503']);
});

test('the query names towns and leaves out condominium units, and holes are not flooded', () => {
  assert.match(findWhere(filters), /PCL_MUN='0714' AND \(PROP_CLASS='1'\) AND Shape__Area>=\d+ AND \(PCLQCODE IS NULL/);
  assert.equal(findWhere({ ...filters, town: '' }).match(/'09\d\d'/g).length, 12);
  const square = (r) => [[-r, -r], [r, -r], [r, r], [-r, r], [-r, -r]];
  assert.deepEqual([insideRings([square(2), square(1)], [0, 0]), insideRings([square(2), square(1)], [1.5, 0])], [false, true]);
});

test('the shortlist persists, updates in place, keeps an earlier model, and survives bad storage', () => {
  const data = new Map();
  const storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  const entry = { name: 'A', points: [[-74, 40.7]], facts: {}, model: { units: 5 } };
  const list = createShortlist(storage);
  list.save(entry);
  assert.match(list.save({ ...entry, name: 'B', model: null }).message, /^Updated B/);
  const again = createShortlist(storage);
  assert.deepEqual(again.all().map((item) => [item.name, item.model.units]), [['B', 5]]);
  again.remove(again.all()[0].id);
  assert.equal(createShortlist(storage).all().length, 0);
  assert.equal(createShortlist({ getItem: () => '{broken', setItem() { throw new Error('full'); } }).save(entry).ok, true);
  assert.deepEqual(createShortlist({ getItem: () => '[{"name":1},null]' }).all(), []);
});

test('model inputs round-trip through a link, and bad ones are refused', () => {
  const defaults = defaultInputs();
  const values = { ...defaults, lotSqft: 7667, parkingType: 'surface' };
  const text = modelParam(values, defaults, 'newark');
  assert.equal(text, 'town:newark,lotSqft:7667,parkingType:surface');
  assert.deepEqual(parseModelParam(text, defaults, validateInputs), { town: 'newark', values });
  assert.equal(modelParam(defaults, defaults), '');
  for (const bad of ['', 'lotSqft:1', 'nope:3', 'lotSqft', 'parkingType:roof', 'lotSqft:<b>']) assert.equal(parseModelParam(bad, defaults, validateInputs), null, bad);
});
