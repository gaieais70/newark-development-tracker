import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountMunicipalAcsProfile } from '../../src/features/municipal-acs/panel.js';

const profile = () => ({
  period: '2020-2024',
  releaseDate: '2026-01-29',
  rows: [
    {
      geoId: '0600000US3401730210',
      name: 'Harrison town, Hudson County, New Jersey',
      metrics: {
        B01003: { estimate: 20369, moe: 49 },
        B19013: { estimate: 93013, moe: 12460 },
        B25064: { estimate: 2226, moe: 94 },
      },
    },
    {
      geoId: '0600000US3401351000',
      name: 'Newark city, Essex County, New Jersey',
      metrics: {
        B01003: { estimate: 310178, moe: 77 },
        B19013: { estimate: 52060, moe: 1772 },
        B25064: { estimate: 1392, moe: 21 },
      },
    },
  ],
});

function mount(options = {}) {
  const dom = new JSDOM('<div id="host"></div>');
  const container = dom.window.document.querySelector('#host');
  const panel = mountMunicipalAcsProfile(container, { profile: profile(), status: 'loaded', ...options });
  return { dom, container, panel };
}

test('panel renders the six pinned municipal estimates and 90% margins in three metric rows', () => {
  const { dom, container, panel } = mount();
  const table = container.querySelector('[data-municipal-acs] table');
  assert.ok(table);
  assert.match(table.querySelector('caption').textContent, /2020.2024 ACS 5-year/i);
  assert.equal(table.querySelectorAll('tbody tr').length, 3);
  assert.deepEqual([...table.querySelectorAll('thead th')].map((cell) => cell.textContent), [
    'Metric', 'Newark city, Essex County, New Jersey', 'Harrison town, Hudson County, New Jersey',
  ]);
  assert.deepEqual([...table.querySelectorAll('[data-metric-row]')].map((row) => row.dataset.metricRow), [
    'B01003', 'B19013', 'B25064',
  ]);
  const estimates = [...table.querySelectorAll('[data-estimate]')].map((cell) => cell.textContent);
  const moes = [...table.querySelectorAll('[data-moe]')].map((cell) => cell.textContent);
  assert.deepEqual(estimates, ['310,178', '20,369', '$52,060', '$93,013', '$1,392', '$2,226']);
  assert.deepEqual(moes, ['± 77', '± 49', '± $1,772', '± $12,460', '± $21', '± $94']);
  assert.match(container.textContent, /90% margin of error/i);
  assert.match(container.textContent, /Universe: total population/i);
  assert.match(container.textContent, /Universe: households/i);
  assert.match(container.textContent, /renter-occupied housing units paying cash rent/i);
  assert.match(container.textContent, /people/i);
  assert.match(container.textContent, /2024 inflation-adjusted/i);
  assert.match(container.textContent, /monthly USD/i);
  assert.match(container.textContent, /January 29, 2026/i);
  assert.match(container.textContent, /county-subdivision/i);
  assert.match(container.textContent, /not.*tract|no.*tract/i);
  assert.match(container.textContent, /do not imply.*statistical significance/i);
  const links = [...container.querySelectorAll('a')];
  assert.ok(links.length >= 3);
  assert.ok(links.every((link) => link.protocol === 'https:'));
  assert.ok(links.some((link) => link.href === 'https://www.census.gov/programs-surveys/acs/data/summary-file.html'));
  panel.destroy();
  dom.window.close();
});

test('missing estimates and margins render independently as Unavailable, never as zero', () => {
  const missing = profile();
  missing.rows[1].metrics.B01003.estimate = null;
  missing.rows[1].metrics.B19013.moe = null;
  missing.rows[1].metrics.B25064 = { estimate: null, moe: null };
  const { dom, container, panel } = mount({ profile: missing });
  const population = container.querySelector('[data-metric-row="B01003"]');
  const income = container.querySelector('[data-metric-row="B19013"]');
  const rent = container.querySelector('[data-metric-row="B25064"]');
  assert.equal(population.querySelector('[data-estimate]').textContent, 'Unavailable');
  assert.equal(population.querySelector('[data-moe]').textContent, '± 77');
  assert.equal(income.querySelector('[data-estimate]').textContent, '$52,060');
  assert.equal(income.querySelector('[data-moe]').textContent, '± Unavailable');
  assert.deepEqual([...rent.querySelectorAll('td')[0].querySelectorAll('[data-estimate], [data-moe]')].map((cell) => cell.textContent), [
    'Unavailable', '± Unavailable',
  ]);
  assert.deepEqual([...rent.querySelectorAll('td')[1].querySelectorAll('[data-estimate], [data-moe]')].map((cell) => cell.textContent), [
    '$2,226', '± $94',
  ]);
  assert.doesNotMatch(container.textContent, /\$0|\b0 residents\b/);
  panel.destroy();
  dom.window.close();
});

test('unavailable optional profile shows a safe notice instead of zero-valued residents', () => {
  const { dom, container, panel } = mount({ profile: null, status: 'unavailable', note: 'Local ACS snapshot unavailable.' });
  assert.match(container.textContent, /profile unavailable/i);
  assert.match(container.textContent, /Local ACS snapshot unavailable\./);
  assert.equal(container.querySelector('table'), null);
  assert.doesNotMatch(container.textContent, /0 residents|0 population/i);
  panel.destroy();
  dom.window.close();
});

test('untrusted names and notes remain literal text and all source links stay official HTTPS', () => {
  const unsafe = profile();
  unsafe.rows[1].name = '<img src=x onerror=alert(1)>Newark';
  const note = '<svg onload=alert(1)>snapshot warning</svg>';
  const { dom, container, panel } = mount({ profile: unsafe, note });
  assert.equal(container.querySelector('img, svg'), null);
  assert.match(container.querySelector('thead').textContent, /<img src=x onerror=alert\(1\)>Newark/);
  assert.match(container.textContent, /<svg onload=alert\(1\)>snapshot warning<\/svg>/);
  assert.ok([...container.querySelectorAll('a')].every((link) =>
    link.protocol === 'https:' && link.hostname === 'www.census.gov'));
  panel.destroy();
  dom.window.close();
});

test('table scroll region is keyboard reachable and unchanged render preserves nodes and focus', () => {
  const { dom, container, panel } = mount();
  const root = container.querySelector('[data-municipal-acs-host]');
  const wrapper = root.querySelector('.municipal-acs__scroll');
  const table = root.querySelector('table');
  assert.equal(wrapper.getAttribute('tabindex'), '0');
  assert.equal(wrapper.getAttribute('role'), 'region');
  assert.equal(wrapper.style.overflowX, 'auto');
  assert.equal(root.querySelector('table').style.minWidth, '34rem');
  wrapper.focus();
  panel.render({ profile: profile(), status: 'loaded', note: '' });
  assert.equal(container.querySelector('[data-municipal-acs-host]'), root);
  assert.equal(root.querySelector('.municipal-acs__scroll'), wrapper);
  assert.equal(root.querySelector('table'), table);
  assert.equal(dom.window.document.activeElement, wrapper);
  panel.render({ profile: profile(), status: 'unavailable', note: 'Snapshot unavailable.' });
  assert.match(container.querySelector('[data-municipal-acs]').textContent, /Snapshot unavailable\./);
  panel.destroy();
  assert.equal(container.querySelector('[data-municipal-acs]'), null);
  dom.window.close();
});

test('loading status is not reported as an unavailable or zero-population profile', () => {
  const { dom, container, panel } = mount({ profile: null, status: 'loading' });
  assert.match(container.textContent, /Loading municipal ACS profile/);
  assert.doesNotMatch(container.textContent, /profile unavailable|0 residents/i);
  panel.destroy();
  dom.window.close();
});
