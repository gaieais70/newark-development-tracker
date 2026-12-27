import test from 'node:test';
import assert from 'node:assert/strict';
import { personalData, privacyIssues } from '../../scripts/lib/privacy.mjs';
import { slimMatter } from '../../scripts/lib/abatement-title.mjs';
import { redactStaffNotes } from '../../scripts/fetch-housing-sites.mjs';
import { normalizePermits } from '../../src/core/data/index.js';

test('bundled data holds no owner names, email addresses, or phone numbers', async () => {
  assert.deepEqual([...await privacyIssues('public'), ...await privacyIssues('data')], []);
});

test('the privacy scan recognizes each kind of personal data', () => {
  assert.deepEqual(personalData('{"owner": "DOE, JANE"}'), ['an owner field']);
  assert.deepEqual(personalData('id,owner,ward\n1,Jane Doe,East'), ['an owner field']);
  assert.deepEqual(personalData('write to clerk@example.org'), ['an email address']);
  assert.deepEqual(personalData('call (973) 555-0100'), ['a phone number']);
  assert.deepEqual(personalData('{"block":"2850","date":"2026-01-30","lon":-74.172412}'), []);
});

test('ordinance snapshots drop staff contacts and applicant mailing addresses', () => {
  assert.deepEqual(slimMatter({ MatterId: 1, MatterFile: '26-0001', MatterText2: 'clerk@example.org',
    MatterTitle: 'AN ORDINANCE GRANTING A TWENTY (20) YEAR TAX ABATEMENT TO EXAMPLE URBAN RENEWAL, LLC, 1 HOME ROAD, ANYTOWN, NEW JERSEY 00000 FOR A PROJECT TO CONSTRUCT TEN (10) AFFORDABLE HOUSING UNITS' }),
  { MatterId: 1, MatterFile: '26-0001', MatterTitle: 'FOR A PROJECT TO CONSTRUCT TEN (10) AFFORDABLE HOUSING UNITS' });
});

test('housing snapshots drop internal remarks that name staff', () => {
  assert.equal(redactStaffNotes('"ZBA-21-57  (12 Main St. to be added, per Jane in IT)"'), '"ZBA-21-57"');
  assert.equal(redactStaffNotes('"55 Union (See also CPB19-17)"'), '"55 Union (See also CPB19-17)"');
});

test('a permit owner in a source file never reaches a record', () => {
  const { value } = normalizePermits({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [-74.17, 40.73] },
    properties: { permitno: 'A-1', permittype: 'New', permitdate: '2026-01-02', address: '1 Main St' } }] });
  assert.equal('owner' in value.records[0], false);
});
