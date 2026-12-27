import { filterPermits } from './filter.js';

const PERMIT_TYPES = new Set(['New', 'Alteration', 'Demolition', 'Addition']);
const validDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
};
function invalid(error) { return { ok: false, error, total: 0, rows: [] }; }

export function summarizePermitWards(records, filter = {}) {
  if (!Array.isArray(records) || records.some((record) => !record || typeof record !== 'object' || Array.isArray(record))) {
    return invalid('Permit records are unavailable.');
  }
  const unknownType = records.find((record) => !PERMIT_TYPES.has(record.type));
  if (unknownType) return invalid(`Unknown permit type in supplied records: ${unknownType.type == null || unknownType.type === '' ? 'unknown' : String(unknownType.type)}.`);
  if (records.some((record) => !validDate(record.date))) return invalid('A supplied permit record has an invalid date.');
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) return invalid('Permit filter is invalid.');
  const result = filterPermits(records, filter);
  if (!result.ok) return invalid(result.error);
  const counts = new Map();
  for (const record of result.records) {
    const ward = typeof record.ward === 'string' && record.ward.trim() ? record.ward.trim() : 'Unknown';
    counts.set(ward, (counts.get(ward) ?? 0) + 1);
  }
  const rows = [...counts.entries()]
    .map(([ward, count]) => ({ ward, count }))
    .sort((left, right) => left.ward === 'Unknown' ? 1 : right.ward === 'Unknown' ? -1 : left.ward.localeCompare(right.ward));
  return { ok: true, total: result.records.length, rows };
}
