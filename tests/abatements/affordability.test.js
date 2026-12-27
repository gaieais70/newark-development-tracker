import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { affordabilityFromTitle } from '../../scripts/lib/abatement-affordability.mjs';
import { parseAbatementTitle } from '../../scripts/lib/abatement-title.mjs';
import { composeAffordability } from '../../scripts/lib/affordability-catalog.mjs';
import { abatementRegister, projectRows, summarizeAbatements } from '../../src/features/abatements/summary.js';
import { createAbatementProjectsCsv } from '../../src/features/abatements/export.js';
import { filterProjectRows, mountProjectTable, sortProjectRows } from '../../src/features/abatements/project-table.js';
import { parseCsv } from '../../src/core/data/csv.js';

const title = (body) => `AN ORDINANCE GRANTING A THIRTY (30) YEAR TAX ABATEMENT TO EXAMPLE URBAN RENEWAL, LLC, FOR A PROJECT TO ${body} LOCATED AT 1 MAIN STREET (CENTRAL WARD)`;
const read = (body) => {
  const { status, units, marketRateUnits } = affordabilityFromTitle(title(body));
  return [status, units, marketRateUnits];
};

test('affordable counts are read only where the title labels them', () => {
  assert.deepEqual(read('CONSTRUCT (44) MARKET RATE RESIDENTIAL RENTAL UNITS, ELEVEN (11) AFFORDABLE HOUSING RENTAL UNITS OF WHICH TWO (2) UNITS SHALL BE RESTRICTED TO TENANTS AT 40% OF AREA MEDIAN INCOME'),
    ['stated', 11, 44]);
  assert.deepEqual(read('REHABILITATE TWO HUNDRED SIXTY-EIGHT (268) UNITS OF AFFORDABLE HOUSING'), ['stated', 268, null]);
  assert.deepEqual(read('CONSTRUCT (206) UNITS, OF WHICH 20% OR APPROXIMATELY FORTY-ONE (41) ARE AFFORDABLE HOUSING RENTAL UNITS'), ['stated', 41, null]);
  assert.deepEqual(read('CONSTRUCT (27) MARKET RATE RESIDENTIAL RENTAL UNITS, SEVEN (7) INCOME RESTRICTED UNITS AND THREE (3) COMMERCIAL UNITS'), ['stated', 7, 27]);
  assert.deepEqual(read('CONSTRUCT (333) RESIDENTIAL UNITS, TWENTY PERCENT (20%) OF WHICH SHALL BE AFFORDABLE HOUSING'), ['mentioned', null, null]);
  assert.deepEqual(read('CONSTRUCT (60) MARKET RATE RESIDENTIAL RENTAL UNITS AND GROUND FLOOR RETAIL'), ['not-mentioned', null, 60]);
  // "(2) AFFORDABLE HOUSING PROJECTS" counts projects, not units.
  assert.deepEqual(read('REHABILITATE TWO (2) AFFORDABLE HOUSING PROJECTS CONTAINING THREE HUNDRED AND FIVE (305) RESIDENTIAL UNITS, CONSISTING OF TWO (2) SUPERINTENDENT UNITS AND THREE HUNDRED AND THREE (303) AFFORDABLE HOUSING UNITS'),
    ['stated', 303, null]);
});

test('breakdowns fold into their total, and separate components are added', () => {
  // AMI tiers introduced by "OF WHICH" are a breakdown of the 120.
  assert.deepEqual(read('CONSTRUCT ONE HUNDRED AND TWENTY (120) AFFORDABLE UNITS. SPECIFICALLY, UNITS OF WHICH SIXTY (60) AFFORDABLE HOUSING RENTAL UNITS SHALL BE RENTED AT 60% AMI, FORTY-FOUR (44) AFFORDABLE HOUSING RENTAL UNITS AT 50% AMI, AND SIXTEEN (16) AFFORDABLE HOUSING RENTAL UNITS AT 30% AMI'),
    ['stated', 120, null]);
  // Two buildings, each with its own breakdown; the "BUILDING 1 INCOME RESTRICTED UNITS" label is not a count.
  assert.deepEqual(read('CONSTRUCT ONE-HUNDRED-EIGHT (108) SENIOR AFFORDABLE HOUSING UNITS, OF WHICH TWENTY (20) UNITS SHALL BE RESTRICTED TO TENANTS AT 50% AREA MEDIAN INCOME AND EIGHTY-EIGHT (88) UNITS SHALL BE RESTRICTED TO TENANTS AT 60% AMI (THE "BUILDING 1 INCOME RESTRICTED UNITS"), AND SEVENTY-SEVEN (77) NON-SENIOR AFFORDABLE HOUSING UNITS, OF WHICH FOUR (4) UNITS SHALL BE RESTRICTED TO TENANTS AT 50% AMI AND SEVENTY-THREE (73) UNITS SHALL BE RESTRICTED TO TENANTS AT 60% AMI'),
    ['stated', 185, null]);
  assert.deepEqual(read('REHABILITATE SIX (6) AFFORDABLE HOUSING UNITS AND CONSTRUCT TEN (10) NEW AFFORDABLE HOUSING UNITS'), ['stated', 16, null]);
  // Homeless units restricted to 30% AMI are added to the affordable units they follow without a breakdown phrase.
  assert.deepEqual(read('CONSTRUCT A NEW (40) UNIT AFFORDABLE HOUSING PROJECT CONSISTING OF (34) AFFORDABLE HOUSING RENTAL UNITS TO BE RENTED TO TENANTS AT 60% AREA MEDIAN INCOME OR LESS, (5) UNITS RESERVED FOR HOMELESS AT 30% AMI OR LESS AND (1) SUPERINTENDENT UNIT'),
    ['stated', 39, null]);
  // A title that only lists AMI tiers.
  assert.deepEqual(read('CONSTRUCT A NEW BUILDING WITH A TOTAL OF (94) SENIOR RESIDENTIAL RENTAL UNITS, CONSISTING OF (10) UNITS THAT SHALL BE RENTED TO TENANTS AT 30% AREA MEDIAN INCOME OR LESS, (38) UNITS AT 50% AMI OR LESS, (45) UNITS AT 60% AMI OR LESS, AND (1) SUPERINTENDENT UNIT'),
    ['stated', 93, null]);
});

test('on the real title snapshot, market-rate plus affordable equals every stated total', async () => {
  const matters = JSON.parse(await readFile(new URL('../../data/verified-candidates/2026-11-19/legistar-matters.json', import.meta.url), 'utf8'));
  let checked = 0;
  for (const matter of matters) {
    const reading = affordabilityFromTitle(matter.MatterTitle);
    const { units } = parseAbatementTitle(matter.MatterTitle);
    if (reading.units != null && units != null) assert.ok(reading.units <= units, `${matter.MatterFile}: ${reading.units} affordable of ${units}`);
    if (reading.marketRateUnits == null || units == null) continue;
    assert.equal(reading.marketRateUnits + (reading.units ?? 0), units, `${matter.MatterFile} market-rate + affordable`);
    checked += 1;
  }
  assert.ok(checked >= 40, `checked ${checked} titles with both a total and a market-rate count`);
});

test('the bundled affordable-unit file is the title reading of the bundled ordinances', async () => {
  const [mattersText, agreementsText, bundled] = await Promise.all([
    readFile(new URL('../../data/verified-candidates/2026-11-19/legistar-matters.json', import.meta.url), 'utf8'),
    readFile(new URL('../../public/data/verified/newark-abatement-agreements.csv', import.meta.url), 'utf8'),
    readFile(new URL('../../public/data/verified/newark-abatement-affordability.csv', import.meta.url), 'utf8'),
  ]);
  const composed = composeAffordability({ mattersText, agreementsText });
  assert.equal(composed.text, bundled);
  assert.equal(composed.counts.stated + composed.counts.mentioned + composed.counts['not-mentioned'] + composed.counts['title-not-retrieved'], composed.rows);
});

const project = (id, units) => ({ id: `project:${id}`, title: `${id} project`, coordinates: [1, 1],
  raw: { project_id: id, address: `${id} St`, project_type: 'housing', units: units == null ? '' : String(units), developer: `${id} LLC` } });
const agreement = (file, projectId, asOf, affordability) => ({ id: `pilot-agreement:${file}`, asOf, sourceUrl: '',
  raw: { agreement_id: `nwk-ord-${file}`, ordinance_id: file, project_id: projectId, notes: '25-year tax abatement granted. West Ward.' }, affordability });

test('project affordability uses the newest ordinance stating a count; the share falls back to market-rate plus affordable', () => {
  const register = abatementRegister({
    projects: [project('a', 100), project('b', null), project('c', 50)],
    agreements: [
      agreement('20-0001', 'a', '2020-01-01', { status: 'stated', units: 20, phrase: '(20) AFFORDABLE UNITS', marketRateUnits: 80 }),
      agreement('24-0002', 'a', '2024-01-01', { status: 'not-mentioned', units: null, phrase: '', marketRateUnits: null }),
      agreement('21-0003', 'b', '2021-01-01', { status: 'stated', units: 10, phrase: '(10) AFFORDABLE UNITS', marketRateUnits: 30 }),
      agreement('22-0004', 'c', '2022-01-01', undefined),
    ],
  });
  const rows = projectRows(register);
  assert.deepEqual(rows.map((row) => [row.projectId, row.affordableUnits, row.affordability, row.affordableShare]),
    [['a', 20, 'stated', 0.2], ['b', 10, 'stated', 0.25], ['c', null, 'not-read', null]]);
  assert.equal(rows[0].ordinances, 2);
  assert.equal(rows[0].firstAdopted, '2020-01-01');
  const summary = summarizeAbatements(register);
  assert.equal(summary.affordableUnits, 30);
  assert.equal(summary.projectsWithAffordable, 2);
  assert.deepEqual(summary.affordableShare, { projects: 2, units: 140, affordable: 30, share: 30 / 140 });
  assert.equal(summary.affordability['not-read'], 1);
  assert.deepEqual(summary.byWard.map((group) => [group.key, group.affordable, group.projectsWithAffordable]), [['West', 30, 2]]);
});

const rows = [
  { id: 'project:a', projectId: 'a', name: 'Alpha', ward: 'East', type: 'housing', latestAdopted: '2024-01-01', units: 100, affordableUnits: 20, affordableShare: 0.2, inOpportunityZone: true, inUez: true },
  { id: 'project:b', projectId: 'b', name: 'Bravo', ward: null, type: 'industrial', latestAdopted: '2025-01-01', units: null, affordableUnits: null, affordableShare: null, inOpportunityZone: false, inUez: true, affordability: 'not-mentioned' },
  { id: 'project:c', projectId: 'c', name: 'Charlie', ward: 'West', type: 'housing', latestAdopted: '2023-01-01', units: 40, affordableUnits: 40, affordableShare: 1, inOpportunityZone: false, inUez: false, developer: 'Charlie Partners' },
];

test('sorting keeps missing values last in both directions, and filters combine', () => {
  assert.deepEqual(sortProjectRows(rows, 'units', 'desc').map((row) => row.projectId), ['a', 'c', 'b']);
  assert.deepEqual(sortProjectRows(rows, 'units', 'asc').map((row) => row.projectId), ['c', 'a', 'b']);
  assert.deepEqual(sortProjectRows(rows, 'latestAdopted', 'desc').map((row) => row.projectId), ['b', 'a', 'c']);
  assert.deepEqual(sortProjectRows(rows, 'inOpportunityZone', 'desc').map((row) => row.projectId), ['a', 'b', 'c']);
  assert.deepEqual(filterProjectRows(rows, { ward: 'Not stated' }).map((row) => row.projectId), ['b']);
  assert.deepEqual(filterProjectRows(rows, { affordability: 'stated', zone: 'uez' }).map((row) => row.projectId), ['a']);
  assert.deepEqual(filterProjectRows(rows, { zone: 'neither' }).map((row) => row.projectId), ['c']);
  assert.deepEqual(filterProjectRows(rows, { text: 'partners' }).map((row) => row.projectId), ['c']);
});

test('the table sorts from its headers, filters, closes on selection or Escape, and exports what it shows', () => {
  const dom = new JSDOM('<div id="host"></div><button id="opener">Open</button>');
  const { document } = dom.window;
  const table = mountProjectTable(document.querySelector('#host'));
  const section = document.querySelector('[data-project-table]');
  table.render(rows);
  assert.equal(section.hidden, true);
  const opener = document.querySelector('#opener');
  table.open(opener);
  assert.equal(section.hidden, false);
  assert.equal(document.activeElement, section.querySelector('[data-project-filter="text"]'));
  const names = () => [...section.querySelectorAll('tbody [data-select-record]')].map((button) => button.textContent);
  assert.deepEqual(names(), ['Bravo', 'Alpha', 'Charlie'], 'newest ordinance first by default');

  const header = (key) => section.querySelector(`th[data-column="${key}"]`);
  header('affordableUnits').querySelector('button').click();
  assert.equal(header('affordableUnits').getAttribute('aria-sort'), 'descending');
  assert.equal(header('latestAdopted').getAttribute('aria-sort'), 'none');
  assert.deepEqual(names(), ['Charlie', 'Alpha', 'Bravo']);
  header('affordableUnits').querySelector('button').click();
  assert.deepEqual(names(), ['Alpha', 'Charlie', 'Bravo']);
  header('name').querySelector('button').click();
  assert.deepEqual(names(), ['Alpha', 'Bravo', 'Charlie'], 'text columns start ascending');

  const ward = section.querySelector('[data-project-filter="ward"]');
  ward.value = 'West';
  ward.dispatchEvent(new dom.window.Event('change'));
  assert.deepEqual(names(), ['Charlie']);
  assert.match(section.querySelector('[data-project-table-count]').textContent, /^1 of 3 projects · 40 proposed units stated · 40 affordable units stated$/);
  assert.match(table.describeView(), /^Filtered by ward West; sorted by Project ascending$/);
  const csv = createAbatementProjectsCsv(table.visibleRows(), { exportedAt: '2026-11-20T00:00:00.000Z', view: table.describeView() });
  const [head, only] = parseCsv(csv.body);
  const record = Object.fromEntries(head.map((key, index) => [key, only[index]]));
  assert.equal(csv.filename, 'newark-tax-abatement-projects.csv');
  assert.deepEqual([record.project_id, record.affordable_units, record.affordable_share, record.in_uez], ['c', '40', '1', 'no']);
  assert.match(record.table_view, /ward West/);

  section.querySelector('[data-project-filter="text"]').value = 'nothing matches';
  section.querySelector('[data-project-filter="text"]').dispatchEvent(new dom.window.Event('input'));
  assert.match(section.textContent, /No projects match these filters/);
  assert.equal(section.querySelector('[data-export-kind="abatement-projects"]').disabled, true);
  assert.equal(createAbatementProjectsCsv([]).ok, false);

  section.querySelector('[data-project-filter="text"]').value = '';
  section.querySelector('[data-project-filter="text"]').dispatchEvent(new dom.window.Event('input'));
  section.querySelector('tbody [data-select-record]').click();
  assert.equal(section.hidden, true, 'choosing a project closes the table');
  assert.equal(document.activeElement, opener);
  table.open(opener);
  section.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(table.isOpen(), false);
  table.destroy();
  assert.equal(document.querySelector('[data-project-table]'), null);
  dom.window.close();
});
