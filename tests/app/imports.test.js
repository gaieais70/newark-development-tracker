import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { importFile } from '../../src/core/data/index.js';
import { bindImports } from '../../src/shared/ui/imports.js';
import { createStore, initialState } from '../../src/app/store.js';

test('partial imports report safe row identifiers and the actual rejected-record reason', async () => {
  const dom = new JSDOM(`<main id="app">
    <label><input type="file" data-import-kind="projects"><ul data-import-issues="projects" aria-live="polite"></ul></label>
    <div id="status" role="status" aria-live="polite"></div>
  </main>`);
  const root = dom.window.document.getElementById('app');
  const input = root.querySelector('[data-import-kind="projects"]');
  const status = root.querySelector('#status');
  const store = createStore(initialState);
  const unbind = bindImports({ root, statusEl: status, store, deps: { importFile } });
  const csv = [
    'project_id,name,municipality,address,longitude,latitude,status,status_as_of,source_url',
    'valid-1,Valid Project,Newark,1 Main St,-74.17,40.73,proposed,2026-01-01,https://example.test/valid',
    '"<img src=x onerror=alert(1)>",Bad Project,Newark,2 Main St,-74.17,40.73,not-a-project-status,2026-01-01,https://example.test/bad',
  ].join('\n');
  Object.defineProperty(input, 'files', { configurable: true, value: [{ name: 'projects.csv', type: 'text/csv', text: async () => csv }] });
  try {
    input.dispatchEvent(new dom.window.Event('change'));
    for (let i = 0; i < 20 && !status.textContent.includes('rejected'); i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(store.getState().imports.projects.map(({ id }) => id), ['project:valid-1']);
    assert.match(status.textContent, /Imported 1 records; 1 rejected/i);
    const list = root.querySelector('[data-import-issues="projects"]');
    assert.equal(list.getAttribute('aria-live'), 'polite');
    assert.equal(list.children.length, 1);
    assert.equal(list.querySelector('img'), null);
    assert.match(list.textContent, /<img src=x onerror=alert\(1\)>/);
    assert.match(list.textContent, /Status is not recognized for this record type/);
    assert.match(list.textContent, /CSV row 3/);
  } finally {
    unbind();
    dom.window.close();
  }
});
