import test from 'node:test';
import assert from 'node:assert/strict';
import { createPermitActivityCsv } from '../../src/features/permits/activity-export.js';

const records = [
  { type: 'New', date: '2024-01-31' },
  { type: 'New', date: '2024-02-01' },
  { type: 'Alteration', date: '2024-02-29' },
  { type: 'New', date: '2024-03-01' },
  { type: 'Demolition', date: '2024-03-01' },
  { type: 'Addition', date: '2024-03-01' },
];

test('permit export includes filtered inclusive months and preserves duplicate records', () => {
  const result = createPermitActivityCsv(records, { type: 'New', from: '2024-02-01', to: '2024-03-01' }, {
    available: true,
    sourceRange: { from: '2024-01-31', to: '2024-03-01' },
    latestDate: '2024-03-01',
    exportedAt: '2024-04-05T12:30:00.000Z',
  });
  assert.equal(result.ok, true);
  const lines = result.body.split('\r\n');
  assert.equal(lines[0], 'row_kind,month,total,New,Alteration,Demolition,Addition,matching_record_count,filter_type,filter_from,filter_to,selected_from,selected_to,observed_from,observed_to,latest_source_date,exported_at,provenance_note');
  assert.match(lines[1], /^metadata,,,,,,,2,New,2024-02-01,2024-03-01,/);
  assert.match(lines[1], /,2024-01-31,2024-03-01,2024-03-01,2024-04-05T12:30:00\.000Z,/);
  assert.match(lines[2], /^month,2024-02,1,1,0,0,0,/);
  assert.match(lines[3], /^month,2024-03,1,1,0,0,0,/);
  assert.equal(result.count, 2);
  assert.equal(result.monthCount, 2);
  assert.equal(result.mime, 'text/csv;charset=utf-8');
  assert.match(result.filename, /\.csv$/);
});

test('permit export retains one monthly record per supplied duplicate and emits zero months', () => {
  const duplicateRecords = [
    { type: 'New', date: '2024-02-29' },
    { type: 'New', date: '2024-02-29' },
  ];
  const duplicate = createPermitActivityCsv(duplicateRecords, { type: 'All' }, {
    available: true,
    exportedAt: '2024-03-01T00:00:00Z',
  });
  assert.equal(duplicate.count, 2);
  assert.match(duplicate.body, /month,2024-02,2,2,0,0,0,/);

  const zero = createPermitActivityCsv(records, { type: 'Addition', from: '2024-01-31', to: '2024-02-01' }, {
    available: true,
    exportedAt: '2024-03-02T00:00:00Z',
  });
  assert.equal(zero.count, 0);
  assert.equal(zero.monthCount, 2);
  assert.match(zero.body, /month,2024-01,0,0,0,0,0,/);
});

test('All filter exports each supplied permit type into its own monthly count column', () => {
  const result = createPermitActivityCsv(records, { type: 'All' }, {
    available: true,
    exportedAt: '2024-04-01T00:00:00Z',
  });
  const months = result.body.split('\r\n').slice(2);
  assert.equal(result.count, 6);
  assert.match(months[0], /^month,2024-01,1,1,0,0,0,/);
  assert.match(months[1], /^month,2024-02,2,1,1,0,0,/);
  assert.match(months[2], /^month,2024-03,3,1,0,1,1,/);
});

test('zero-match export outside observed data contains header and metadata rows', () => {
  const result = createPermitActivityCsv(records, { type: 'All', from: '2025-01-01', to: '2025-02-01' }, {
    available: true,
    exportedAt: '2025-03-01T00:00:00Z',
  });
  assert.equal(result.ok, true);
  assert.equal(result.count, 0);
  assert.equal(result.monthCount, 0);
  assert.equal(result.body.split('\r\n').length, 2);
});

test('unavailable source, invalid filters, records, and metadata fail without CSV bodies', () => {
  const unavailable = createPermitActivityCsv(records, {}, { available: false });
  assert.equal(unavailable.ok, false);
  assert.equal('body' in unavailable, false);
  for (const [source, filter, options] of [
    [records, { from: '2024-02-30' }, { available: true }],
    [records, { from: '2024-03-01', to: '2024-02-01' }, { available: true }],
    [[{ type: 'Mystery', date: '2024-01-01' }], {}, { available: true }],
    [[{ type: 'New', date: '2024-02-30' }], {}, { available: true }],
    [records, {}, { available: true, exportedAt: 'yesterday' }],
    [records, {}, { available: true, exportedAt: '2024-02-30T12:00:00Z' }],
    [records, {}, { available: true, latestDate: '2024-02-30' }],
    [records, {}, { available: true, sourceRange: { from: '2024-01-30', to: '2024-03-01' } }],
    [records, {}, { available: true, sourceRange: { from: '2024-01-31', to: 'not-a-date' } }],
  ]) {
    const result = createPermitActivityCsv(source, filter, options);
    assert.equal(result.ok, false);
    assert.equal('body' in result, false);
    assert.equal(typeof result.error, 'string');
  }
});

test('observed bounds derive from records and null provenance dates remain unknown', () => {
  const result = createPermitActivityCsv(records, {}, { available: true, sourceRange: null, latestDate: null, exportedAt: null });
  assert.equal(result.ok, true);
  const metadata = result.body.split('\r\n')[1].split(',');
  assert.equal(metadata[13], '2024-01-31');
  assert.equal(metadata[14], '2024-03-01');
  assert.equal(metadata[15], '');
  assert.equal(metadata[16], '');
});

test('empty available source retains unknown observed bounds when a null range is supplied', () => {
  const result = createPermitActivityCsv([], { type: 'All' }, {
    available: true,
    sourceRange: { from: null, to: null },
  });
  assert.equal(result.ok, true);
  const metadata = result.body.split('\r\n')[1].split(',');
  assert.equal(metadata[13], '');
  assert.equal(metadata[14], '');
});
