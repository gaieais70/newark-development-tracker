import { filterPermits } from './filter.js';

const CSV_HEADER = [
  'id', 'permit_no', 'type', 'date', 'address', 'longitude', 'latitude', 'source_url', 'source_as_of',
  'filter_type', 'filter_from', 'filter_to', 'latest_date', 'exported_at', 'provenance_note',
  'status', 'certificate_date',
];
const PROVENANCE_NOTE = 'Raw, unaudited permits reported by the City of Newark to NJ DCA (data.nj.gov, w9se-dmra); mapped to parcels from NJOGIS. The latest two months are unreviewed.';

function csvText(value) {
  const text = value == null ? '' : String(value);
  return /^\s*[=+\-@]/.test(text) ? `'${text}` : text;
}

function csvCell(value, { numeric = false } = {}) {
  const text = numeric ? (value == null ? '' : String(value)) : csvText(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csvBody(records, filter, { latestDate, exportedAt }) {
  const rows = [CSV_HEADER.map((value) => csvCell(value)).join(',')];
  for (const record of records) {
    const coordinates = record.coordinates;
    rows.push([
      csvCell(record.id), csvCell(record.permitNo), csvCell(record.type), csvCell(record.date),
      csvCell(record.address), csvCell(coordinates[0], { numeric: true }), csvCell(coordinates[1], { numeric: true }),
      csvCell(record.sourceUrl), csvCell(record.asOf), csvCell(filter.type), csvCell(filter.from), csvCell(filter.to),
      csvCell(latestDate), csvCell(exportedAt), csvCell(PROVENANCE_NOTE),
      csvCell(record.status), csvCell(record.certificateDate),
    ].join(','));
  }
  return `${rows.join('\r\n')}\r\n`;
}

function geoJsonBody(records, filter, { latestDate, exportedAt }) {
  return JSON.stringify({
    type: 'FeatureCollection',
    properties: {
      filter: { type: filter.type, from: filter.from, to: filter.to },
      latestDate: latestDate ?? null,
      exportedAt: exportedAt ?? null,
      provenanceNote: PROVENANCE_NOTE,
    },
    features: records.map((record) => ({
      type: 'Feature',
      id: record.id,
      geometry: { type: 'Point', coordinates: record.coordinates.slice(0, 2) },
      properties: {
        id: record.id,
        permitNo: record.permitNo ?? null,
        type: record.type ?? null,
        date: record.date ?? null,
        address: record.address ?? null,
        status: record.status ?? null,
        certificateDate: record.certificateDate ?? null,
        sourceUrl: record.sourceUrl ?? null,
        asOf: record.asOf ?? null,
      },
    })),
  });
}

function hasValidCoordinates(record) {
  const coordinates = record?.coordinates;
  return Array.isArray(coordinates) && coordinates.length >= 2 &&
    Number.isFinite(coordinates[0]) && coordinates[0] >= -180 && coordinates[0] <= 180 &&
    Number.isFinite(coordinates[1]) && coordinates[1] >= -90 && coordinates[1] <= 90;
}

export function createPermitExport(records, filter, { format, latestDate = null, exportedAt = null } = {}) {
  if (!['csv', 'geojson'].includes(format)) return { ok: false, error: 'Choose CSV or GeoJSON export.' };

  const activeFilter = {
    type: filter?.type ?? 'All',
    from: filter?.from ?? null,
    to: filter?.to ?? null,
  };
  const filtered = filterPermits(records ?? [], activeFilter);
  if (!filtered.ok) return { ok: false, error: filtered.error };
  if (filtered.records.some((record) => !hasValidCoordinates(record))) {
    return { ok: false, error: 'A matching permit has no valid WGS84 coordinates.' };
  }

  const metadata = { latestDate, exportedAt };
  const typeSlug = String(activeFilter.type || 'all').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'all';
  const start = activeFilter.from ?? 'start';
  const end = activeFilter.to ?? 'latest';
  const filename = `newark-permits-${typeSlug}-${start}-${end}.${format}`;
  return {
    ok: true,
    body: format === 'csv' ? csvBody(filtered.records, activeFilter, metadata) : geoJsonBody(filtered.records, activeFilter, metadata),
    mime: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/geo+json;charset=utf-8',
    filename,
    count: filtered.records.length,
  };
}
