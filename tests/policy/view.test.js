import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountPolicy, parsePolicyParam } from '../../src/features/policy/policy-view.js';
import { readPolicy } from './policy-files.js';

function mount(load = readPolicy) {
  const dom = new JSDOM('<main></main>');
  const host = dom.window.document.querySelector('main');
  const files = [];
  const published = [];
  const view = mountPolicy(host, { load, download: (file) => files.push(file), publish: (value) => published.push(value) });
  const $ = (selector) => host.querySelector(selector);
  const click = (selector) => { assert.ok($(selector), `${selector} exists`); $(selector).dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); };
  const choose = (name, value) => { const control = $(`[data-policy-filter="${name}"]`); control.value = value; control.dispatchEvent(new dom.window.Event('change', { bubbles: true })); };
  return { host, view, files, published, $, click, choose, rows: () => [...host.querySelectorAll('[data-policy-section="towns"] .policy-table tbody tr')] };
}

test('nothing loads until the panel opens, and a failed load can be retried', async () => {
  let calls = 0;
  const { view, host } = mount(async () => { calls += 1; if (calls === 1) throw new Error('offline'); return readPolicy(); });
  assert.equal(calls, 0);
  await view.open();
  assert.match(host.textContent, /could not be loaded \(offline\)/);
  await view.open();
  assert.match(host.textContent, /towns shown/);
});

test('filters, map, and table lead to a town brief', async () => {
  const { view, $, click, choose, rows, published, host } = mount();
  await view.open();
  assert.match(rows()[0].textContent, /Newark/, 'largest town first');
  choose('county', 'Hudson');
  choose('size', '');
  assert.equal(rows().length, 12);
  choose('measure', 'rent');
  assert.match($('.policy-legend').textContent, /\$/);
  click('path[data-policy-town="3401736000"]');
  assert.match($('.policy-brief').textContent, /Jersey City, Hudson County/);
  assert.match($('.policy-brief').textContent, /failed 2-5/);
  assert.match($('.policy-brief').textContent, /reported less than half/);
  assert.equal(published.at(-1), '3401736000');
  click('[data-policy-clear]');
  assert.match($('.policy-brief').textContent, /12 towns shown/);
  assert.equal(published.at(-1), 'towns');
  view.destroy();
  assert.equal(host.children.length, 0);
});

test('a linked town opens with its newer limit, and laws and moves can be read and downloaded', async () => {
  const { view, $, click, choose, files } = mount();
  await view.open('3403156550');
  assert.match($('.policy-brief').textContent, /Rent increase limit3%Set by a newer local vote/);
  click('[data-policy-view="laws"]');
  assert.equal($('[data-policy-section="towns"]').hidden, true);
  choose('topic', 'investor_limits');
  assert.ok($('[data-policy-action="us-road-act"]') && !$('[data-policy-action="nj-s452"]'));
  click('[data-policy-csv="laws"]');
  click('[data-policy-view="moves"]');
  click('[data-policy-csv="moves"]');
  assert.deepEqual(files.map((file) => file.filename), ['housing-laws-and-votes.csv', 'new-york-moves-by-county.csv']);
});

test('only known views and New Jersey town codes are accepted from a link', () => {
  assert.deepEqual(['laws', '3401351000', '3601351000', 'x', null].map(parsePolicyParam), ['laws', '3401351000', null, null, null]);
});
