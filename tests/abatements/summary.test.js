import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import {
  abatementRegister, featureAt, geometryContains, summarizeAbatements, termFromNotes, wardFromNotes,
} from '../../src/features/abatements/summary.js';
import { createAbatementRegisterCsv, createAbatementSummaryCsv } from '../../src/features/abatements/export.js';
import { mountAbatementSummary } from '../../src/features/abatements/panel.js';
import { loadVerifiedCatalogs } from '../../src/core/data/verified.js';
import { normalizeZone } from '../../src/core/data/normalize.js';
import { parseCsv } from '../../src/core/data/csv.js';

const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const zone = (id, rings) => ({ type: 'FeatureCollection', features: [{ id, geometry: { type: 'Polygon', coordinates: rings }, properties: { raw: { GEOID: id } } }] });

const project = (id, coordinates, units) => ({ id: `project:${id}`, title: `${id} project`, coordinates,
  raw: { project_id: id, address: `${id} St`, project_type: 'housing', units: units == null ? '' : String(units), stories: '' } });
const agreement = (file, projectId, asOf, notes) => ({ id: `pilot-agreement:nwk-ord-${file}`, asOf, sourceUrl: `https://webapi.legistar.com/v1/newark/matters/${file}`,
  raw: { agreement_id: `nwk-ord-${file}`, ordinance_id: file, project_id: projectId, address: '', notes } });

test('term and ward are read only when the notes state one value', () => {
  assert.equal(termFromNotes('Legistar file 25-1194; 22-year long term tax abatement granted; Central Ward.'), 22);
  assert.equal(termFromNotes('An amendment of an earlier ordinance.'), null);
  assert.equal(wardFromNotes('East Ward. Tax map: Block 1 Lot 2.'), 'East');
  assert.equal(wardFromNotes('Spans the East Ward and the Central Ward.'), null);
  assert.equal(wardFromNotes(''), null);
});

test('point-in-polygon respects holes and multipolygons', () => {
  const donut = { type: 'Polygon', coordinates: [square(0, 0, 10, 10), square(4, 4, 6, 6)] };
  assert.equal(geometryContains(donut, [1, 1]), true);
  assert.equal(geometryContains(donut, [5, 5]), false);
  assert.equal(geometryContains(donut, [11, 5]), false);
  const multi = { type: 'MultiPolygon', coordinates: [[square(0, 0, 1, 1)], [[...square(5, 5, 6, 6)]]] };
  assert.equal(geometryContains(multi, [5.5, 5.5]), true);
  assert.equal(geometryContains({ type: 'Point', coordinates: [0, 0] }, [0, 0]), false);
  assert.equal(featureAt(zone('z', [square(0, 0, 2, 2)]), [1, 1])?.id, 'z');
  assert.equal(featureAt(null, [1, 1]), null);
});

test('register counts a project\'s units once, on its latest ordinance, and flags incentive zones', () => {
  const projects = [project('a', [1, 1], 100), project('b', [8, 8], null)];
  const agreements = [
    agreement('20-0001', 'a', '2020-03-01', '30-year tax abatement granted. Central Ward.'),
    agreement('24-0002', 'a', '2024-05-01', '25-year tax abatement granted. Central Ward.'),
    agreement('22-0003', 'b', '2022-01-01', '20-year tax abatement granted. East Ward.'),
    agreement('23-0004', '', '2023-01-01', '15-year tax abatement granted.'),
  ];
  const register = abatementRegister({ projects, agreements, oz: zone('34013000100', [square(0, 0, 2, 2)]), uez: zone('uez', [square(0, 0, 9, 9)]) });
  assert.deepEqual(register.map((row) => [row.ordinanceId, row.projectUnits, row.inOpportunityZone, row.inUez]), [
    ['20-0001', null, true, true], ['24-0002', 100, true, true], ['22-0003', null, false, true], ['23-0004', null, null, null],
  ]);
  assert.equal(register[1].opportunityZoneTract, '34013000100');

  const summary = summarizeAbatements(register);
  assert.equal(summary.agreements, 4);
  assert.equal(summary.projects, 2);
  assert.equal(summary.agreementsWithoutProject, 1);
  assert.equal(summary.units, 100);
  assert.equal(summary.projectsWithUnits, 1);
  assert.equal(summary.medianTerm, 22.5);
  assert.deepEqual([summary.adoptedFrom, summary.adoptedTo], ['2020-03-01', '2024-05-01']);
  assert.deepEqual(summary.zones, { located: 2, opportunityZone: 1, uez: 2, both: 1 });
  assert.deepEqual(summary.byWard.map((row) => [row.key, row.agreements, row.projects, row.units]),
    [['East', 1, 1, 0], ['Central', 2, 1, 100], ['Not stated', 1, 0, 0]]);
  assert.deepEqual(summary.byYear.map((row) => row.key), ['2020', '2022', '2023', '2024']);
  assert.deepEqual(summary.byTerm.map((row) => [row.key, row.agreements]),
    [['6-15 years', 1], ['16-20 years', 1], ['21-25 years', 1], ['26-30 years', 1]]);
});

test('register and summary CSVs carry the provenance note and keep blanks blank', () => {
  const register = abatementRegister({ projects: [project('a', [1, 1], 40)],
    agreements: [agreement('25-0001', 'a', '2025-01-01', '25-year tax abatement granted. West Ward.')] });
  const csv = createAbatementRegisterCsv(register, { exportedAt: '2026-11-20T00:00:00.000Z' });
  assert.equal(csv.ok, true);
  assert.equal(csv.filename, 'newark-tax-abatement-register.csv');
  const [header, row] = parseCsv(csv.body);
  const record = Object.fromEntries(header.map((key, index) => [key, row[index]]));
  assert.equal(record.term_years, '25');
  assert.equal(record.ward, 'West');
  assert.equal(record.units_counted_in_totals, '40');
  assert.equal(record.in_opportunity_zone, 'no');
  assert.equal(record.stories, '');
  assert.match(record.provenance_note, /not executed agreements, construction, or completed units/);

  const summary = createAbatementSummaryCsv(register, { exportedAt: '2026-11-20T00:00:00.000Z' });
  const rows = parseCsv(summary.body);
  assert.deepEqual(rows[1].slice(0, 7), ['total', 'All ordinances', '1', '1', '40', '1', '25']);
  assert.ok(rows.some((cells) => cells[0] === 'ward' && cells[1] === 'West'));
  assert.equal(createAbatementRegisterCsv([]).ok, false);
});

test('panel renders headline figures, breakdown tables, and enables downloads only with data', () => {
  const dom = new JSDOM('<div id="host"></div>');
  const host = dom.window.document.querySelector('#host');
  const panel = mountAbatementSummary(host);
  const buttons = () => [...host.querySelectorAll('button[data-export-kind]')];
  panel.render([], { available: true });
  assert.ok(buttons().every((button) => button.disabled));
  assert.match(host.textContent, /No tax abatement ordinances are loaded/);

  const register = abatementRegister({ projects: [project('a', [1, 1], 40)],
    agreements: [agreement('25-0001', 'a', '2025-01-01', '25-year tax abatement granted. West Ward.')] });
  panel.render(register, { available: true });
  assert.ok(buttons().every((button) => !button.disabled));
  assert.deepEqual([...host.querySelectorAll('table[data-abatement-table]')].map((table) => table.dataset.abatementTable), ['ward', 'year', 'band', 'type']);
  assert.match(host.querySelector('.abatement-summary__figures').textContent, /Projects11 ordinance(s)? adopted/);
  assert.match(host.textContent, /stated for 1 of 1 projects/);
  panel.destroy();
  assert.equal(host.children.length, 0);
});

test('the bundled catalog summarizes every agreement with a term and joins every mapped project', async () => {
  const fetchImpl = async (url) => ({ ok: true, status: 200,
    text: async () => readFile(new URL(`../../public/${url.slice(url.indexOf('data/verified/'))}`, import.meta.url), 'utf8') });
  const { value } = await loadVerifiedCatalogs({ fetchImpl, baseUrl: '/' });
  const read = async (name, kind) => normalizeZone(JSON.parse(await readFile(new URL(`../../public/data/raw/${name}`, import.meta.url), 'utf8')), kind).value;
  const register = abatementRegister({ projects: value.projects, agreements: value.pilotAgreements,
    oz: await read('oz-fallback.json', 'oz'), uez: await read('uez.json', 'uez') });
  const summary = summarizeAbatements(register);
  assert.equal(summary.agreements, value.pilotAgreements.length);
  assert.ok(register.filter((row) => row.termYears == null).length <= 2, 'only amendments without a stated term may lack one');
  assert.equal(summary.projects, value.projects.length, 'every bundled project has at least one ordinance');
  assert.equal(summary.zones.located, value.projects.length);
  assert.ok(summary.units > 0 && summary.projectsWithUnits <= summary.projects);
  assert.equal(summary.byWard.reduce((sum, row) => sum + row.agreements, 0), summary.agreements);
});
