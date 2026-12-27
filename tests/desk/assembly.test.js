import test from 'node:test';
import assert from 'node:assert/strict';
import { combineLots, joinedGroups, mergeRows, sharedFeet } from '../../src/features/desk/assembly.js';

const FOOT = 1 / 364567;
/** A rectangular lot at [x, y] feet from a point in Newark. */
const box = (x, y, w = 25, h = 100) => {
  const scale = Math.cos(40.729 * Math.PI / 180);
  return [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]].map(([east, north]) => [-74.156 + east * FOOT / scale, 40.729 + north * FOOT])];
};
const lot = (name, rings, rest = {}) => ({ block: '1', lot: name, rings, recordCount: 1, propertyClass: '2', lotSqft: 2500, assessed: 100000, lastTax: 4000, ...rest });

test('neighbours join; a street, or a corner alone, does not join them', () => {
  assert.ok(Math.abs(sharedFeet(box(0, 0), box(25, 0)) - 100) < 12);
  const names = (lots) => joinedGroups(lots).map((group) => group.map((item) => item.lot).sort().join('')).sort();
  assert.deepEqual(names([lot('a', box(0, 0)), lot('b', box(26.5, 0))]), ['ab'], 'a small drawing gap is tolerated');
  assert.deepEqual(names([lot('a', box(0, 0)), lot('b', box(25, 100))]), ['a', 'b'], 'corner only');
  assert.deepEqual(names([lot('a', box(0, 0)), lot('b', box(75, 0))]), ['a', 'b'], 'across a 50 ft street');
  assert.deepEqual(names([lot('a', box(0, 0)), lot('c', box(50, 0)), lot('b', box(25, 0))]), ['abc'], 'the middle lot bridges two pieces');
  assert.deepEqual(names([lot('big', box(0, 0, 1000, 1000)), lot('b', box(400, 1000))]), ['bbig'], 'a small lot on a long edge');
  assert.equal(joinedGroups([lot('a', null), lot('b', box(0, 0))]), null);
});

test('a total with a gap is withheld and names the lot; an exempt lot counts as zero tax', () => {
  const total = combineLots([lot('a', box(0, 0)), lot('b', box(25, 0), { lastTax: null, propertyClass: '15C' })]);
  assert.deepEqual([total.area.value, total.assessed.value, total.tax.value], [5000, 200000, 4000]);
  const condo = combineLots([lot('a', box(0, 0)), lot('b', box(25, 0), { recordCount: 9, assessed: null, lastTax: null, propertyClass: '15C' })]);
  assert.deepEqual([condo.area.value, condo.assessed.value, condo.tax.value], [5000, null, null]);
  assert.deepEqual(condo.tax.missing.map((item) => item.lot), ['b']);
});

test('merged constraints lead with the worst finding and name lots only when they differ', () => {
  const [flood, deed] = mergeRows([{ name: 'A', rows: [['Flood', 'X', 'clear'], ['Deed', 'None', 'clear']] },
    { name: 'B', rows: [['Flood', 'AE', 'alert'], ['Deed', 'None', 'clear']] }, { name: 'C', rows: [['Flood', 'Not checked', 'unknown'], ['Deed', 'None', 'clear']] }]);
  assert.equal(flood.level, 'alert');
  assert.deepEqual(flood.findings.map(({ text, names }) => [text, names]), [['AE', ['B']], ['Not checked', ['C']], ['X', ['A']]]);
  assert.deepEqual(deed.findings, [{ text: 'None', link: null, names: null }]);
});
