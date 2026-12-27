import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildSourceInventory } from '../../src/features/sources/source-model.js';
import { mountSourcePanel } from '../../src/shared/ui/source-panel.js';

const imports = { projects: [], vacancies: [], pilot: [], pilotAgreements: [], municipalities: [] };

test('source panel renders an accessible disclosure and permits only safe external links', () => {
  const dom = new JSDOM('<section id="host"></section>');
  const host = dom.window.document.querySelector('#host');
  const panel = mountSourcePanel(host);
  const markupText = '<img src=x onerror=alert(1)>';
  const inventory = buildSourceInventory({ outcomes: {
    'zillow_rent.json': { status: 'unavailable', note: '<img src=x onerror=alert(1)>' },
    official: { status: 'loaded', count: 2 },
  }, imports: { ...imports, projects: [{ id: 'project:markup', title: markupText }] } });
  inventory.rows.find((row) => row.key === 'zillow_rent.json').sourceUrl = 'javascript:alert(1)';
  inventory.rows.find((row) => row.key === 'projects').label = markupText;
  panel.render(inventory);

  const details = host.querySelector('details[data-source-panel]');
  assert.ok(details);
  assert.ok(details.querySelector('summary'));
  assert.match(details.querySelector('summary').textContent, /Sources and data status/i);
  assert.equal(host.querySelector('img'), null);
  assert.match(details.textContent, new RegExp(markupText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(host.querySelector('a[href^="javascript:"]'), null);
  const official = host.querySelector('[data-source-key="official"] a');
  assert.equal(official.protocol, 'https:');
  assert.equal(official.target, '_blank');
  assert.match(official.rel, /noopener/);
  assert.match(details.textContent, /2026-09-30/);
  assert.match(details.textContent, /2026-01-01/);
  assert.ok(host.querySelector('button[data-export-kind="sources"][data-export-format="csv"]'));
  assert.ok(host.querySelector('[data-export-status="sources"][role="status"]'));
  panel.destroy();
  assert.equal(host.children.length, 0);
  dom.window.close();
});

test('panel updates lazy source states and import replacement and clear counts', () => {
  const dom = new JSDOM('<section id="host"></section>');
  const host = dom.window.document.querySelector('#host');
  const panel = mountSourcePanel(host);
  const render = (buildingStatus, projects = []) => panel.render(buildSourceInventory({
    outcomes: { 'buildings.json': { status: buildingStatus, count: buildingStatus === 'loaded' ? 61611 : undefined } },
    imports: { ...imports, projects },
  }));
  render('not-yet-loaded');
  assert.match(host.querySelector('[data-source-key="buildings.json"]').textContent, /Not yet loaded/i);
  render('loading');
  assert.match(host.querySelector('[data-source-key="buildings.json"]').textContent, /Loading/i);
  render('loaded', [{ id: 'project:one' }, { id: 'project:two' }]);
  assert.match(host.querySelector('[data-source-key="buildings.json"]').textContent, /61,611/);
  assert.match(host.querySelector('[data-source-key="projects"]').textContent, /Imported this session/);
  assert.match(host.querySelector('[data-source-key="projects"]').textContent, /2/);
  render('unavailable');
  assert.match(host.querySelector('[data-source-key="buildings.json"]').textContent, /Unavailable/i);
  assert.match(host.querySelector('[data-source-key="projects"]').textContent, /Not available/i);
  panel.destroy();
  dom.window.close();
});
