import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { deflateRawSync } from 'node:zlib';
import { POPULOUS, countyMoves, currentStatus, daysUntil, filterTowns, mostlyEstimated, upcoming, validatePolicy } from '../../src/features/policy/data.js';
import { breaks, rentText } from '../../src/features/policy/map.js';
import { actionsCsv, movesCsv, townsCsv } from '../../src/features/policy/export.js';
import { readSheet } from '../../scripts/lib/xlsx.mjs';
import { readPolicy, readPolicyRaw } from './policy-files.js';

const named = (policy, name) => policy.towns.find((town) => town.name === name);

test('bundled towns match figures read by hand from the state and Census files', async () => {
  const policy = await readPolicy();
  assert.equal(policy.towns.length, 219);
  const newark = named(policy, 'Newark');
  assert.deepEqual(newark.obligation, { present_need: 4630, prospective_need: 0, urban_aid: true });
  assert.equal(newark.permits[2025].units, 2190); // 8 + 152 + 187 + 1843
  assert.equal(newark.cap.summary, 'CPI, up to 4%');
  const jersey = named(policy, 'Jersey City');
  assert.equal(jersey.acs.median_rent, 2007);
  assert.equal(jersey.acs.burdened_share, 44.4); // renters at 30% or more, over renters with a computed share
  assert.equal(jersey.permits[2025].reported, 0);
  assert.equal(mostlyEstimated(jersey.permits[2025]), true);
  assert.equal(named(policy, 'Edison').obligation.prospective_need, 727);
  assert.equal(named(policy, 'Howell').cap.status, 'mobile_homes');
  assert.equal(named(policy, 'Weehawken').rent_control.limit, '4%', 'a cell stored as 0.04 reads as a percentage');
});

test('a newer local vote replaces the state survey limit, and every short limit matches the survey text it was read from', async () => {
  const policy = await readPolicy();
  assert.equal(named(policy, 'Passaic').cap.maxPct, 3);
  assert.equal(named(policy, 'Passaic').rent_control.max_pct, 6);
  assert.match(named(policy, 'Elizabeth').cap.summary, /\$20/);
  const { caps } = JSON.parse(await readFile(new URL('../../data/policy/reviewed-caps.json', import.meta.url), 'utf8'));
  for (const [id, cap] of Object.entries(caps)) {
    const { rent_control: rule, name } = policy.towns.find((town) => town.id === id);
    assert.equal(createHash('sha256').update(rule.limit).digest('hex').slice(0, 12), cap.text_sha, `${name} survey text`);
    if (cap.max_pct != null) assert.ok(rule.limit.includes(`${cap.max_pct}%`), `${name}: ${cap.max_pct}% is in the survey text`);
  }
  const populous = policy.towns.filter((town) => town.population_2020 >= POPULOUS && town.rent_control.status !== 'none');
  assert.ok(populous.every((town) => town.cap.summary), 'every large town with rent control has a short limit');
});

test('laws change status on their effective date and drop off the dates ahead', async () => {
  const policy = await readPolicy();
  const act = policy.actions.find((action) => action.id === 'us-road-act');
  assert.equal(currentStatus(act, '2027-01-06'), 'enacted');
  assert.equal(currentStatus(act, '2027-01-07'), 'in_force');
  assert.deepEqual(upcoming(policy, '2026-12-27').map((item) => item.date), ['2027-01-01', '2027-01-07', '2027-05-01', '2027-07-01', '2027-12-31']);
  assert.ok(!upcoming(policy, '2027-01-07').some((item) => item.action === 'us-road-act'));
  assert.equal(daysUntil('2027-01-07', '2026-12-27'), 11);
});

test('town filters and county moves', async () => {
  const policy = await readPolicy();
  assert.ok(filterTowns(policy.towns).every((town) => town.population_2020 >= POPULOUS));
  assert.equal(filterTowns(policy.towns, { county: 'Hudson', size: '' }).length, 12);
  assert.ok(filterTowns(policy.towns, { rent: 'none' }).some((town) => town.name === 'Howell'), 'a mobile home rule is not general rent control');
  const [hudson] = countyMoves(policy);
  assert.deepEqual([hudson.county, hudson.arrivals, hudson.departures, hudson.net], ['Hudson', 13620, 8139, 5481]);
});

test('invalid files are refused', async () => {
  const refuse = async (change, message) => { const raw = await readPolicyRaw(); change(raw); assert.throws(() => validatePolicy(raw), message); };
  await refuse((raw) => { raw.actions.actions[0].sources = []; }, /needs a source/);
  await refuse((raw) => { raw.actions.actions[0].topics = ['other']; }, /topic is unknown/);
  await refuse((raw) => { raw.municipalities.municipalities[0].permits.ytd.units = -1; }, /permits are invalid/);
  await refuse((raw) => { raw.areas.features.pop(); }, /outlines/);
});

test('map groups and top-coded rents', () => {
  assert.deepEqual(breaks([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, null]), [2, 4, 6, 8, 10]);
  assert.deepEqual(breaks([]), []);
  assert.deepEqual(breaks([4, 4, 4]), [4]);
  assert.equal(rentText(3501), 'over $3,500');
  assert.equal(rentText(null), 'n/a');
});

test('exports keep every row and flag newer limits', async () => {
  const policy = await readPolicy();
  const lines = (file) => file.body.trim().split('\r\n');
  const towns = lines(townsCsv(policy.towns, policy, 'now'));
  assert.equal(towns.length, 220);
  assert.match(towns.find((line) => line.includes(',Passaic,City,')), /,3%,3,yes,/);
  assert.equal(lines(actionsCsv(policy.actions, policy, 'now')).length, policy.actions.length + 1);
  assert.match(movesCsv(policy, 'now').body, /Hudson,yes,2023-2024,13620,8139,5481,/);
});

test('the workbook reader handles shared, inline, numeric, and skipped cells', () => {
  const parts = { 'xl/workbook.xml': '<workbook><sheets><sheet name="A &amp; B" sheetId="1" r:id="rId7"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId7" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>One</t></si><si><r><t>Two </t></r><r><t xml:space="preserve">&lt;3</t></r></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>1</v></c><c r="C1"><v>0.04</v></c><c r="AA1" t="inlineStr"><is><t>End</t></is></c></row><row r="2"/></sheetData></worksheet>' };
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(parts)) {
    const data = deflateRawSync(Buffer.from(text));
    const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50); head.writeUInt16LE(8, 8); head.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
    local.push(head, Buffer.from(name), data); central.push(entry, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(parts).length, 10); end.writeUInt32LE(offset, 16);
  const [first, second] = readSheet(Buffer.concat([...local, ...central, end]), 'A & B');
  assert.deepEqual([first[0], first[1], first[2], first[26], first.length], ['Two <3', null, 0.04, 'End', 27]);
  assert.deepEqual(second, []);
});
