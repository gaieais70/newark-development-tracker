import { csvRows } from '../../shared/csv.js';
import { getAnnualRentChange } from './rent.js';
import { renterShare } from './metrics.js';

const HEADER = ['row_kind', 'tract', 'year', 'median_hh_income', 'median_gross_rent', 'total_pop', 'renter_share',
  'date', 'rent_index', 'rent_yoy_change', 'exported_at', 'provenance_note'];
const NOTE = 'Tract rows are Essex County tract estimates, not Newark totals; rent geography and units are unverified.';

function validTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(value)) return false;
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return false;
  const canonical = date.toISOString();
  return value === canonical || value === canonical.replace('.000Z', 'Z');
}

function validNumber(value) { return value == null || (typeof value === 'number' && Number.isFinite(value) && value >= 0); }
function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function createAnalyticsCsv({ selectedTract = null, rent = [] } = {}, { exportedAt = null } = {}) {
  if (exportedAt != null && !validTimestamp(exportedAt)) return { ok: false, error: 'Export time must be a valid ISO timestamp.' };
  const hasTract = selectedTract && /^\d{6}$/u.test(String(selectedTract.tract)) && Array.isArray(selectedTract.series);
  const tractRows = hasTract ? selectedTract.series : [];
  if (hasTract && tractRows.some((row) => !Number.isInteger(row?.year) || !/^\d{6}$/u.test(String(row.tract)) ||
    ['median_hh_income', 'median_gross_rent', 'total_pop', 'total_occupied', 'renter_occupied'].some((key) => !validNumber(row[key])))) {
    return { ok: false, error: 'Selected tract history contains malformed rows.' };
  }
  const rentRows = Array.isArray(rent) ? rent : [];
  if (rentRows.some((row) => !/^\d{4}-(0[1-9]|1[0-2])$/u.test(String(row?.month ?? '')) ||
    !validDate(row?.date) || row.date.slice(0, 7) !== row.month || !validNumber(row.value))) {
    return { ok: false, error: 'Rent history contains malformed rows.' };
  }
  if (!tractRows.length && !rentRows.length) return { ok: false, error: 'No analytics rows are available to export.' };
  const rows = [HEADER];
  for (const row of tractRows) {
    const share = renterShare(row);
    rows.push(['tract', row.tract, row.year, row.median_hh_income, row.median_gross_rent, row.total_pop, share,
      '', '', '', exportedAt ?? '', NOTE]);
  }
  for (const row of rentRows) {
    const change = getAnnualRentChange(rentRows, row.month).change;
    rows.push(['rent', '', '', '', '', '', '', row.date, row.value, change, exportedAt ?? '', NOTE]);
  }
  return {
    ok: true,
    body: `${csvRows(rows, [2, 3, 4, 5, 6, 8, 9])}\r\n`,
    mime: 'text/csv;charset=utf-8',
    filename: 'newark-analytics.csv',
    count: rows.length - 1,
  };
}
