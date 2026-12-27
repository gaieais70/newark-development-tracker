import { csvRows } from '../../shared/csv.js';
import { summarizePermitWards } from './ward-activity.js';

const HEADER = ['ward', 'count', 'filter_type', 'filter_from', 'filter_to', 'exported_at', 'provenance_note'];
const PROVENANCE_NOTE = 'Counts are permit records by supplied ward; they are not project, unit, construction-start, or investment totals.';

function validTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(value)) return false;
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return false;
  const canonical = date.toISOString();
  return value === canonical || value === canonical.replace('.000Z', 'Z');
}

export function createPermitWardCsv(records, filter = {}, {
  available = false, exportedAt = null,
} = {}) {
  if (!available) return { ok: false, error: 'Permit source is unavailable.' };
  if (exportedAt != null && !validTimestamp(exportedAt)) return { ok: false, error: 'Export time must be a valid ISO timestamp.' };
  const summary = summarizePermitWards(records, filter);
  if (!summary.ok) return { ok: false, error: summary.error };
  const activeFilter = { type: filter?.type ?? 'All', from: filter?.from ?? null, to: filter?.to ?? null };
  const rows = [HEADER, ...summary.rows.map((row) => [
    row.ward, row.count, activeFilter.type, activeFilter.from ?? '', activeFilter.to ?? '', exportedAt ?? '', PROVENANCE_NOTE,
  ])];
  const typeSlug = String(activeFilter.type).toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '') || 'all';
  return {
    ok: true,
    body: `${csvRows(rows, [1])}\r\n`,
    mime: 'text/csv;charset=utf-8',
    filename: `newark-permit-wards-${typeSlug}-${activeFilter.from ?? 'start'}-${activeFilter.to ?? 'latest'}.csv`,
    count: summary.total,
  };
}
