import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { summarizePermitActivity } from '../../src/features/permits/activity.js';
import { summarizePermitWards } from '../../src/features/permits/ward-activity.js';
import { mountPermitActivity } from '../../src/shared/ui/permit-activity.js';

const records = [
  { id: 'permit:a', type: 'New', date: '2025-01-31' },
  { id: 'permit:b', type: 'New', date: '2025-01-31' },
  { id: 'permit:c', type: 'Alteration', date: '2025-02-01' },
];

function setup() {
  const dom = new JSDOM('<section id="host"></section>');
  const container = dom.window.document.querySelector('#host');
  return { dom, container, panel: mountPermitActivity(container) };
}

test('panel exposes accessible monthly table, text counts, and proportional bounded bars', () => {
  const { dom, container, panel } = setup();
  const summary = summarizePermitActivity(records, { type: 'All', from: null, to: null });
  panel.render(summary, { available: true, sourceRange: { from: '2025-01-31', to: '2025-02-01' } });
  const details = container.querySelector('details[data-permit-activity]');
  const table = details.querySelector('table');
  assert.ok(details.querySelector('summary'));
  assert.deepEqual([...table.querySelectorAll('thead th')].map((node) => node.textContent), [
    'Month', 'Total', 'New', 'Alteration', 'Demolition', 'Addition',
  ]);
  assert.match(details.textContent, /3 permit records/i);
  assert.match(details.textContent, /Observed source range: 2025-01-31 to 2025-02-01/);
  assert.match(details.textContent, /Selected interval: 2025-01-31 to 2025-02-01/);
  assert.deepEqual([...table.querySelectorAll('tbody tr')].map((row) => row.querySelector('th').textContent), ['2025-01', '2025-02']);
  const fills = [...details.querySelectorAll('[data-activity-bar-fill]')];
  assert.equal(fills[0].style.width, '100%');
  assert.equal(fills[1].style.width, '50%');
  assert.ok(fills.every((fill) => Number.parseFloat(fill.style.width) >= 0 && Number.parseFloat(fill.style.width) <= 100));
  panel.destroy();
  assert.equal(container.children.length, 0);
  dom.window.close();
});

test('panel exposes filtered ward distribution with an explicit record-grain caveat', () => {
  const { dom, container, panel } = setup();
  const panelRecords = records.map((record, index) => ({ ...record, ward: index === 2 ? null : index === 1 ? 'NW' : 'CW' }));
  panel.render(summarizePermitActivity(panelRecords, {}), {
    available: true,
    wardSummary: summarizePermitWards(panelRecords, {}),
  });
  assert.equal(container.querySelector('[data-export-kind="permit-ward"]').disabled, false);
  const table = container.querySelector('[data-permit-ward-table]');
  assert.ok(table);
  assert.deepEqual([...table.querySelectorAll('tbody tr')].map((row) => [row.querySelector('th').textContent, row.querySelector('td').textContent]), [
    ['Central (CW)', '1'], ['North (NW)', '1'], ['Unknown', '1'],
  ]);
  assert.match(container.textContent, /not project, unit, construction-start, or investment totals/i);
  panel.destroy();
  dom.window.close();
});

test('filter renders preserve the focused disclosure summary node', () => {
  const { dom, container, panel } = setup();
  panel.render(summarizePermitActivity(records, { type: 'All', from: null, to: null }), { available: true });
  const details = container.querySelector('details[data-permit-activity]');
  const summaryNode = details.querySelector(':scope > summary');
  details.open = true;
  summaryNode.focus();
  assert.equal(dom.window.document.activeElement, summaryNode);
  panel.render(summarizePermitActivity(records, { type: 'New', from: '2025-01-31', to: '2025-02-01' }), { available: true });
  assert.equal(container.querySelector('details[data-permit-activity]'), details);
  assert.equal(details.querySelector(':scope > summary'), summaryNode);
  assert.equal(details.open, true);
  assert.equal(dom.window.document.activeElement, summaryNode);
  panel.destroy();
  dom.window.close();
});

test('activity CSV action stays outside refreshed content and keeps focus across filter renders', () => {
  const { dom, container, panel } = setup();
  panel.render(summarizePermitActivity(records, { type: 'All', from: null, to: null }), { available: true });
  const details = container.querySelector('details[data-permit-activity]');
  const action = details.querySelector('button[data-export-kind="permit-activity"][data-export-format="csv"]');
  const exportStatus = container.querySelector('[data-export-status="permit-activity"][role="status"][aria-live="polite"]');
  const wardAction = details.querySelector('button[data-export-kind="permit-ward"][data-export-format="csv"]');
  const wardStatus = container.querySelector('[data-export-status="permit-ward"][role="status"][aria-live="polite"]');
  assert.ok(action, 'the persistent disclosure includes its CSV export action');
  assert.ok(exportStatus, 'monthly download feedback has its own live status near the action');
  assert.ok(wardAction, 'the persistent disclosure includes its ward CSV export action');
  assert.ok(wardStatus, 'ward download feedback has its own live status');
  assert.equal(action.parentElement, details, 'the action sits outside refreshed monthly content');
  assert.equal(exportStatus.parentElement, container, 'the status stays visible even while the disclosure is closed');
  assert.equal(details.nextElementSibling, exportStatus, 'the live status is adjacent to the activity disclosure');
  assert.equal(action.disabled, false);
  assert.equal(wardAction.disabled, true, 'ward export waits for its summary input');
  details.open = true;
  action.focus();
  panel.render(summarizePermitActivity(records, { type: 'New', from: '2025-01-31', to: '2025-01-31' }), { available: true });
  assert.equal(details.querySelector('button[data-export-kind="permit-activity"]'), action);
  assert.equal(container.querySelector('[data-export-status="permit-activity"]'), exportStatus);
  assert.equal(dom.window.document.activeElement, action);
  panel.destroy();
  dom.window.close();
});

test('activity CSV action is disabled for unavailable or invalid source state', () => {
  const { dom, container, panel } = setup();
  const action = container.querySelector('button[data-export-kind="permit-activity"]');
  panel.render({ ok: true, total: 0, months: [] }, { available: false });
  assert.equal(action.disabled, true);
  panel.render({ ok: false, error: 'invalid filter', months: [] }, { available: true });
  assert.equal(action.disabled, true);
  panel.render(summarizePermitActivity(records, { type: 'Demolition', from: '2025-01-31', to: '2025-02-01' }), { available: true });
  assert.equal(action.disabled, false, 'a valid zero-match summary still permits a download');
  panel.destroy();
  dom.window.close();
});

test('panel clears stale activity for invalid filters and renders the error as literal text', () => {
  const { dom, container, panel } = setup();
  panel.render(summarizePermitActivity(records, { type: 'All', from: null, to: null }), { available: true });
  const bad = { ok: false, error: '<img src=x onerror=alert(1)>', months: [] };
  panel.render(bad, { available: true, sourceRange: null });
  assert.match(container.textContent, /<img src=x onerror=alert\(1\)>/);
  assert.equal(container.querySelector('img'), null);
  assert.equal(container.querySelector('tbody'), null);
  assert.match(container.textContent, /invalid/i);
  panel.destroy();
  dom.window.close();
});

test('panel distinguishes unavailable permits from a valid zero-match range', () => {
  const { dom, container, panel } = setup();
  panel.render({ ok: true, total: 0, dateMin: null, dateMax: null, months: [] }, { available: false, sourceRange: null });
  assert.match(container.textContent, /permit source unavailable/i);
  assert.doesNotMatch(container.textContent, /No records in this range/);
  assert.equal(container.querySelector('table'), null);

  panel.render(summarizePermitActivity(records, { type: 'Demolition', from: '2025-01-31', to: '2025-02-01' }), {
    available: true, sourceRange: { from: '2025-01-31', to: '2025-02-01' },
  });
  assert.match(container.textContent, /0 permit records match/i);
  assert.match(container.textContent, /No records in this range/);
  assert.match(container.textContent, /2025-01/);
  panel.destroy();
  dom.window.close();
});
