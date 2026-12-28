import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountTownLabels, townCenter, townTotals } from '../../src/features/desk/town-totals.js';
import { permitGrid } from '../../src/features/permits/overlay.js';

test('town totals leave out denied projects', () => {
  const totals = townTotals([{ municipality: 'a', status: 'approved', units: 100 }, { municipality: 'a', status: 'completed', units: 50 }, { municipality: 'a', status: 'denied', units: 900 }]);
  assert.deepEqual(totals.get('a'), { projects: 2, homes: 150 });
});

test('a town label sits in the middle of the largest outline', () => {
  const square = (x, size) => [[[x, 0], [x + size, 0], [x + size, size], [x, size], [x, 0]]];
  const [x, y] = townCenter({ type: 'MultiPolygon', coordinates: [square(50, 1), square(0, 4)] });
  assert.ok(Math.abs(x - 2) < 1e-9 && Math.abs(y - 2) < 1e-9);
});

test('every permit is counted once in the block grid', () => {
  const records = [{ coordinates: [-74.17, 40.73] }, { coordinates: [-74.17, 40.73] }, { coordinates: [-74.2, 40.75] }, { coordinates: null }];
  assert.deepEqual(permitGrid(records).features.map((feature) => feature.properties.count).sort(), [1, 2]);
});

test('labels that would overlap hide the town with fewer homes', () => {
  const { document, HTMLElement } = new JSDOM('<div id="map"></div>').window;
  Object.defineProperties(HTMLElement.prototype, { offsetWidth: { value: 80 }, offsetHeight: { value: 30 } });
  const map = { getContainer: () => document.getElementById('map'), project: ([x, y]) => ({ x, y }), on() {}, off() {} };
  let opened = null;
  const town = (name, homes, x) => ({ name, homes, detail: '', about: name, center: [x, 100] });
  const labels = mountTownLabels(map, [town('Small', 10, 120), town('Large', 900, 100), town('Far', 5, 400)], (item) => { opened = item.name; });
  assert.deepEqual([...document.querySelectorAll('.town-labels button')].map((button) => [button.textContent, button.style.visibility]), [['Large', 'visible'], ['Small', 'hidden'], ['Far', 'visible']]);
  document.querySelector('.town-labels button').click();
  assert.equal(opened, 'Large');
  labels.destroy();
  assert.equal(document.querySelector('.town-labels'), null);
});
