import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { renderHome, townPaths } from '../../src/home/render.js';
import { MENU, parseSection } from '../../src/home/menu.js';
import { parsePolicyParam } from '../../src/features/policy/policy-view.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../../public/data/${name}`, import.meta.url), 'utf8'));
const files = () => ({ municipalities: read('policy/municipalities.json'), migration: read('policy/migration.json'), actions: read('policy/actions.json'), areas: read('policy/areas.geojson'),
  pipeline: { ...read('regional/pipeline.json'), towns: read('regional/municipalities.json').municipalities.map(({ id, name }) => [id, name]) } });

test('the overview works without scripts: every link opens a real section, view, or town', () => {
  const { document } = new JSDOM(renderHome(files())).window;
  const links = [...document.querySelectorAll('a[href^="?"]')];
  assert.ok(links.length > 12);
  for (const link of links) {
    const params = new URLSearchParams(link.getAttribute('href'));
    assert.ok(parseSection(params.get('section')) || parsePolicyParam(params.get('policy')), link.href);
  }
  assert.equal(document.querySelectorAll('.section-nav a').length, MENU.length);
  assert.equal(document.querySelector('.home-address input').name, 'address');
});

test('overview figures match the records they summarize', () => {
  const data = files();
  const { document } = new JSDOM(renderHome(data)).window;
  const jersey = data.municipalities.municipalities.find((town) => town.name === 'Jersey City');
  const homes = data.municipalities.permit_years.slice(-5).reduce((sum, year) => sum + jersey.permits[year].units, 0).toLocaleString('en-US');
  assert.ok(document.querySelector(`a[href="?policy=${jersey.id}"]`).closest('tr').textContent.endsWith(homes));
  assert.match(document.querySelector(`path[data-town="${jersey.id}"] title`).textContent, new RegExp(homes));
  assert.equal(document.querySelectorAll('path[data-town]').length, data.areas.features.length);
  const dates = [...document.querySelectorAll('[data-date]')].map((item) => item.dataset.date);
  assert.deepEqual(dates, [...dates].sort());
  assert.doesNotMatch(document.body.textContent, /undefined|NaN|null/);
});

test('names are escaped, and outlines use whole pixels', () => {
  const data = files();
  data.municipalities.municipalities[0].name = '<img src=x>';
  assert.doesNotMatch(renderHome(data), /<img/);
  assert.match([...townPaths(data.areas).paths.values()][0], /^(M\d+ \d+l[-\d ]*z)+$/);
});
