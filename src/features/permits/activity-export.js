import { summarizePermitActivity } from './activity.js';
import { csvRows } from '../../shared/csv.js';

const HEADERS = [
  'row_kind', 'month', 'total', 'New', 'Alteration', 'Demolition', 'Addition',
  'matching_record_count', 'filter_type', 'filter_from', 'filter_to',
  'selected_from', 'selected_to', 'observed_from', 'observed_to',
  'latest_source_date', 'exported_at', 'provenance_note',
];
const NUMERIC_COLUMNS = [2, 3, 4, 5, 6, 7];
const MIME = 'text/csv;charset=utf-8';
const PROVENANCE_NOTE = 'Counts are permit records reported to NJ DCA (data.nj.gov, w9se-dmra) that match a parcel, including permit updates; they are not projects, units, or Newark-wide totals.';

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validIsoTimestamp(value) {
  return typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    validDate(value.slice(0, 10)) &&
    Number.isFinite(Date.parse(value));
}

function failure(error) {
  return { ok: false, error };
}

function observedBounds(records) {
  if (!records.length) return { from: null, to: null };
  return records.reduce((bounds, record) => ({
    from: bounds.from == null || record.date < bounds.from ? record.date : bounds.from,
    to: bounds.to == null || record.date > bounds.to ? record.date : bounds.to,
  }), { from: null, to: null });
}

function validSourceRange(sourceRange, observed) {
  if (sourceRange == null) return true;
  if (!sourceRange || typeof sourceRange !== 'object' || Array.isArray(sourceRange)) return false;
  const { from, to } = sourceRange;
  if (observed.from == null) return from == null && to == null;
  if (!validDate(from) || !validDate(to) || from > to) return false;
  return from === observed.from && to === observed.to;
}

function filterValue(value) {
  return value == null || value === '' ? '' : value;
}

export function createPermitActivityCsv(records, filter = {}, {
  available = false,
  sourceRange = null,
  latestDate = null,
  exportedAt = null,
} = {}) {
  if (!available) return failure('Permit activity source is unavailable.');
  if (latestDate != null && !validDate(latestDate)) return failure('Latest source date must be a valid YYYY-MM-DD date.');
  if (exportedAt != null && !validIsoTimestamp(exportedAt)) return failure('Export time must be a valid ISO timestamp.');
  const summary = summarizePermitActivity(records, filter);
  if (!summary.ok) return failure(summary.error);

  const observed = observedBounds(records);
  if (!validSourceRange(sourceRange, observed)) return failure('Supplied source range does not match the observed permit record dates.');

  const selectedType = filter?.type ?? 'All';
  const rows = [HEADERS, [
    'metadata', '', '', '', '', '', '', summary.total,
    selectedType, filterValue(filter?.from), filterValue(filter?.to),
    summary.dateMin ?? '', summary.dateMax ?? '', observed.from ?? '', observed.to ?? '',
    latestDate ?? '', exportedAt ?? '', PROVENANCE_NOTE,
  ]];
  for (const month of summary.months) {
    rows.push([
      'month', month.month, month.total, month.New, month.Alteration,
      month.Demolition, month.Addition, '', '', '', '', '', '', '', '', '', '', '',
    ]);
  }

  try {
    return {
      ok: true,
      body: csvRows(rows, NUMERIC_COLUMNS),
      mime: MIME,
      filename: `newark-permit-activity-${String(selectedType).toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '') || 'all'}-${filterValue(filter?.from) || 'start'}-${filterValue(filter?.to) || 'latest'}.csv`,
      count: summary.total,
      monthCount: summary.months.length,
    };
  } catch (error) {
    return failure(error instanceof Error ? error.message : 'Permit activity CSV could not be created.');
  }
}
