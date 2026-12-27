import { csvRows } from '../../shared/csv.js';

const HEADER = ['key', 'label', 'status', 'count', 'scope', 'publisher', 'vintage', 'retrieved_on',
  'integrity_captured_on', 'sha256', 'source_url', 'note', 'exported_at'];
const STATUSES = new Set(['loaded', 'not-yet-loaded', 'loading', 'unavailable', 'not-supplied', 'imported-this-session']);

function validTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(value)) return false;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.valueOf())) return false;
  const canonical = parsed.toISOString();
  return value === canonical || value === canonical.replace('.000Z', 'Z');
}

function safeUrl(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

function validRow(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.key !== 'string' || !row.key ||
    typeof row.label !== 'string' || !STATUSES.has(row.status)) return false;
  if (row.count != null && (!Number.isSafeInteger(row.count) || row.count < 0)) return false;
  if (row.sha256 != null && (typeof row.sha256 !== 'string' || !/^[a-f\d]{64}$/iu.test(row.sha256))) return false;
  return safeUrl(row.sourceUrl) !== null;
}

export function createSourceInventoryCsv(inventory, { exportedAt = null } = {}) {
  if (exportedAt != null && !validTimestamp(exportedAt)) return { ok: false, error: 'Export time must be a valid ISO timestamp.' };
  if (!inventory || !Array.isArray(inventory.rows) || inventory.rows.length === 0 || !inventory.rows.every(validRow)) {
    return { ok: false, error: 'Source inventory rows are unavailable or malformed.' };
  }
  const rows = [HEADER, ...inventory.rows.map((row) => [
    row.key, row.label, row.status, row.count ?? '', row.scope ?? '', row.publisher ?? '', row.vintage ?? '',
    row.retrievedOn ?? '', row.integrityCapturedOn ?? '', row.sha256 ?? '', safeUrl(row.sourceUrl), row.note ?? '', exportedAt ?? '',
  ])];
  try {
    return {
      ok: true,
      body: `${csvRows(rows, [3])}\r\n`,
      mime: 'text/csv;charset=utf-8',
      filename: 'newark-source-inventory.csv',
      count: inventory.rows.length,
    };
  } catch { return { ok: false, error: 'Source inventory could not be serialized safely.' }; }
}
