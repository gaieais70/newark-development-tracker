import { csvRows } from '../../shared/csv.js';
import sourceManifest from '../../../data/manifests/municipal-acs-source.json' with { type: 'json' };

const HEADER = ['period', 'release_date', 'geo_id', 'municipality', 'state', 'county', 'county_subdivision',
  'B01003_estimate', 'B01003_moe', 'B19013_estimate', 'B19013_moe', 'B25064_estimate', 'B25064_moe',
  'source_asset_sha256', 'confidence_level', 'exported_at', 'provenance_note'];
const METRICS = ['B01003', 'B19013', 'B25064'];
const PROVENANCE_NOTE = '2020-2024 ACS 5-year county-subdivision estimates; 90% margins of error; values are not current counts or tract totals.';
const validMetricValue = (value) => value === null || (Number.isSafeInteger(value) && value >= 0);

function validProfile(profile) {
  return profile && profile.period === '2020-2024' && profile.releaseDate === '2026-01-29' &&
    Array.isArray(profile.rows) && profile.rows.length === 2 && profile.rows.every((row) =>
      row && typeof row.geoId === 'string' && typeof row.name === 'string' &&
      typeof row.state === 'string' && typeof row.county === 'string' && typeof row.countySubdivision === 'string' &&
      row.metrics && METRICS.every((metric) => row.metrics[metric] &&
        validMetricValue(row.metrics[metric].estimate) && validMetricValue(row.metrics[metric].moe)));
}

export function createMunicipalAcsCsv(profile, { available = false, exportedAt = null } = {}) {
  if (!available) return { ok: false, error: 'Municipal ACS source is unavailable.' };
  if (!validProfile(profile)) return { ok: false, error: 'Municipal ACS profile is not valid for export.' };
  const rows = [HEADER, ...profile.rows.map((row) => [profile.period, profile.releaseDate, row.geoId, row.name,
    row.state, row.county, row.countySubdivision, ...METRICS.flatMap((metric) => [row.metrics[metric].estimate, row.metrics[metric].moe]),
    sourceManifest.snapshot.sha256, sourceManifest.confidence_level, exportedAt ?? '', PROVENANCE_NOTE])];
  return {
    ok: true,
    body: `${csvRows(rows, [7, 8, 9, 10, 11, 12])}\r\n`,
    mime: 'text/csv;charset=utf-8',
    filename: 'newark-harrison-acs-2020-2024.csv',
    count: profile.rows.length,
    exportedAt,
  };
}
