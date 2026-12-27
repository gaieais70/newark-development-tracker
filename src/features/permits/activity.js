import { filterPermits } from './filter.js';

const PERMIT_TYPES = ['New', 'Alteration', 'Demolition', 'Addition'];
const ALLOWED_FILTER_TYPES = new Set(['All', ...PERMIT_TYPES]);

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function invalid(error) {
  return { ok: false, error, months: [] };
}

function monthKey(date) {
  return date.slice(0, 7);
}

export function summarizePermitActivity(records, filter = {}) {
  if (!Array.isArray(records)) return invalid('Permit records are unavailable.');
  if (records.some((record) => record === null || typeof record !== 'object' || Array.isArray(record))) {
    return invalid('A supplied permit record is invalid.');
  }
  const unknownType = records.find((record) => !PERMIT_TYPES.includes(record?.type));
  if (unknownType) {
    const type = unknownType.type == null || unknownType.type === '' ? 'unknown' : String(unknownType.type);
    return invalid(`Unknown permit type in supplied records: ${type}.`);
  }
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) return invalid('Permit activity filter is invalid.');
  const type = filter.type ?? 'All';
  if (!ALLOWED_FILTER_TYPES.has(type)) return invalid(`Unknown permit filter type: ${String(type)}.`);
  const result = filterPermits(records, { ...filter, type });
  if (!result.ok) return invalid(result.error);

  if (records.some((record) => !validDate(record.date))) return invalid('A supplied permit record has an invalid date.');
  if (!records.length) return { ok: true, total: 0, dateMin: null, dateMax: null, months: [] };

  const sourceMin = records.reduce((minimum, record) => record.date < minimum ? record.date : minimum, records[0].date);
  const sourceMax = records.reduce((maximum, record) => record.date > maximum ? record.date : maximum, records[0].date);
  const dateMin = filter.from && filter.from > sourceMin ? filter.from : sourceMin;
  const dateMax = filter.to && filter.to < sourceMax ? filter.to : sourceMax;
  if (dateMin > dateMax) return { ok: true, total: 0, dateMin: null, dateMax: null, months: [] };

  const byMonth = new Map();
  const cursor = new Date(`${dateMin.slice(0, 7)}-01T00:00:00.000Z`);
  const finalMonth = monthKey(dateMax);
  while (monthKey(cursor.toISOString().slice(0, 10)) <= finalMonth) {
    const month = cursor.toISOString().slice(0, 7);
    byMonth.set(month, { month, total: 0, New: 0, Alteration: 0, Demolition: 0, Addition: 0 });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }

  for (const record of result.records) {
    const month = byMonth.get(monthKey(record.date));
    if (!month) continue;
    month[record.type] += 1;
    month.total += 1;
  }
  const months = [...byMonth.values()];
  return {
    ok: true,
    total: months.reduce((sum, month) => sum + month.total, 0),
    dateMin,
    dateMax,
    months,
  };
}
