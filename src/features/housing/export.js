import { csvRows } from '../../shared/csv.js';
import sourceManifest from '../../../data/manifests/city-housing-sites-source.json' with { type: 'json' };

const MIME = 'text/csv;charset=utf-8';
const FILENAME = 'city-linked-housing-tracker-sites.csv';
const HEADER = [
  'id', 'source_object_id', 'display_name', 'address', 'ward', 'project_reference', 'parcel_reference',
  'longitude', 'latitude', 'source_url', 'source_retrieved_at', 'source_sha256', 'exported_at', 'grain_note',
];
const GRAIN_NOTE = 'One row per source point; project status and record vintage are unverified.';
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try { return ['http:', 'https:'].includes(new URL(value).protocol); }
  catch { return false; }
}

function isUtcTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return false;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.valueOf())) return false;
  const canonical = parsed.toISOString();
  return canonical === value || canonical.replace('.000Z', 'Z') === value;
}

function metadataValid(manifest) {
  return isRecord(manifest) && typeof manifest.source_title === 'string' && manifest.source_title.trim() !== '' &&
    isHttpUrl(manifest.layer_url) && isUtcTimestamp(manifest.retrieved_at) &&
    typeof manifest.sha256 === 'string' && /^[a-f\d]{64}$/.test(manifest.sha256) &&
    Number.isSafeInteger(manifest.record_count) && manifest.record_count > 0 &&
    Number.isSafeInteger(manifest.bytes) && manifest.bytes > 0 &&
    Number.isSafeInteger(manifest.objectid_count) && manifest.objectid_count === manifest.record_count &&
    typeof manifest.objectid_sha256 === 'string' && /^[a-f\d]{64}$/.test(manifest.objectid_sha256);
}

function optionalText(record, key) {
  const value = record[key];
  if (value == null) return '';
  return typeof value === 'string' ? value : null;
}

function validRecord(record) {
  if (!isRecord(record) || record.kind !== 'housing_site' || typeof record.sourceObjectId !== 'string' || !/^[1-9]\d*$/.test(record.sourceObjectId)) return false;
  const numericId = Number(record.sourceObjectId);
  if (!Number.isSafeInteger(numericId) || record.id !== `housing-site:${record.sourceObjectId}`) return false;
  if (typeof record.title !== 'string' || !record.title.trim()) return false;
  if (![record.address, record.ward, record.projectId, record.parcelId].every((value) => value == null || typeof value === 'string')) return false;
  if (!Array.isArray(record.coordinates) || record.coordinates.length !== 2) return false;
  const [longitude, latitude] = record.coordinates;
  return typeof longitude === 'number' && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180 &&
    typeof latitude === 'number' && Number.isFinite(latitude) && latitude >= -90 && latitude <= 90;
}

function failure(error) {
  return { ok: false, error };
}

export function createHousingSitesCsv(records, { available = false, exportedAt = null } = {}) {
  if (available !== true) return failure('Housing tracker site data is unavailable.');
  if (!metadataValid(sourceManifest)) return failure('Housing tracker source metadata is invalid.');
  if (exportedAt !== null && !isUtcTimestamp(exportedAt)) return failure('Export timestamp is invalid.');
  if (!Array.isArray(records) || records.length === 0) return failure('No housing tracker site records are available to export.');

  const seen = new Set();
  for (const record of records) {
    if (!validRecord(record)) return failure('Housing tracker site records contain invalid point data.');
    if (seen.has(record.sourceObjectId)) return failure('Housing tracker site records contain duplicate source object IDs.');
    seen.add(record.sourceObjectId);
  }
  const ordered = [...records].sort((left, right) => Number(left.sourceObjectId) - Number(right.sourceObjectId));
  const rows = [HEADER, ...ordered.map((record) => [
    record.id,
    record.sourceObjectId,
    record.title,
    optionalText(record, 'address'),
    optionalText(record, 'ward'),
    optionalText(record, 'projectId'),
    optionalText(record, 'parcelId'),
    record.coordinates[0],
    record.coordinates[1],
    sourceManifest.layer_url,
    sourceManifest.retrieved_at,
    sourceManifest.sha256,
    exportedAt ?? '',
    GRAIN_NOTE,
  ])];
  try {
    return {
      ok: true,
      body: csvRows(rows, [7, 8]),
      mime: MIME,
      filename: FILENAME,
      count: ordered.length,
    };
  } catch {
    return failure('Housing tracker site records could not be serialized safely.');
  }
}
