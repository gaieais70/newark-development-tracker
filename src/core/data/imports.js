import { parseCsv } from './csv.js';
import { normalizeSourceUrl } from './normalize.js';

const CSV_SCHEMAS = {
  projects: {
    kind: 'project', required: ['project_id', 'name', 'municipality', 'address', 'longitude', 'latitude', 'status', 'status_as_of', 'source_url'],
    statuses: ['proposed', 'approved', 'under_construction', 'completed', 'on_hold', 'cancelled', 'unknown'],
    point: true,
  },
  vacancies: {
    kind: 'vacancy', required: ['site_id', 'municipality', 'address', 'status', 'status_as_of', 'source_url', 'longitude', 'latitude'],
    statuses: ['vacant_land', 'vacant_building', 'for_sale', 'other', 'unknown'],
    point: true,
  },
  'pilot-agreements': {
    kind: 'pilot-agreement', required: ['agreement_id', 'municipality', 'program_type', 'status', 'status_as_of', 'source_url'],
    statuses: ['active', 'expired', 'approved_not_active', 'terminated', 'unknown'],
    point: false,
  },
};
const GEOJSON_KINDS = {
  pilot: { kind: 'pilot', id: 'record_id', title: ['address', 'parcel_id', 'agreement_id'], status: ['status'], date: ['status_as_of'], required: ['record_id', 'agreement_id', 'parcel_id', 'municipality', 'program_type', 'status', 'status_as_of', 'source_url'] },
  vacancies: { kind: 'vacancy', id: 'site_id', title: ['address', 'site_id'], status: ['status'], date: ['status_as_of'], required: ['site_id', 'municipality', 'address', 'status', 'status_as_of', 'source_url'] },
  municipalities: { kind: 'municipality', id: 'geoid', title: ['name'], status: [], date: ['boundary_as_of'], required: ['geoid', 'name', 'state', 'boundary_as_of', 'source_url'] },
};
const IMPORT_KINDS = new Set(['projects', 'vacancies', 'pilot', 'pilot-agreements', 'municipalities']);
const NEW_JERSEY_BOUNDS = { west: -75.6, east: -73.8, south: 38.8, north: 41.4 };
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const clean = (value) => value == null || String(value).trim() === '' ? null : String(value).trim();
const validDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ''))) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const positionValid = (position) => Array.isArray(position) && (position.length === 2 || position.length === 3) &&
  position.every(Number.isFinite) && position[0] >= NEW_JERSEY_BOUNDS.west && position[0] <= NEW_JERSEY_BOUNDS.east &&
  position[1] >= NEW_JERSEY_BOUNDS.south && position[1] <= NEW_JERSEY_BOUNDS.north;
const lineValid = (line) => Array.isArray(line) && line.length >= 2 && line.every(positionValid);
const ringValid = (ring) => Array.isArray(ring) && ring.length >= 4 && ring.every(positionValid) &&
  ring[0].length === ring.at(-1).length && ring[0].every((coordinate, index) => coordinate === ring.at(-1)[index]);
const polygonValid = (polygon) => Array.isArray(polygon) && polygon.length > 0 && polygon.every(ringValid);
const geometryValid = (geometry) => {
  if (!isObject(geometry)) return false;
  if (geometry.type === 'Point') return positionValid(geometry.coordinates);
  if (geometry.type === 'Polygon') return polygonValid(geometry.coordinates);
  if (geometry.type === 'MultiPolygon') return Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0 && geometry.coordinates.every(polygonValid);
  return false;
};
const first = (object, keys) => {
  for (const key of keys) if (object?.[key] != null && String(object[key]).trim() !== '') return object[key];
  return null;
};
const uniqueId = (id, seen, issues) => {
  if (seen.has(id)) {
    issues.push({ code: 'duplicate-id', recordId: id, message: `Duplicate import ID ${id} was excluded.` });
    return false;
  }
  seen.add(id);
  return true;
};
const geoFeature = (record) => ({
  type: 'Feature', id: record.id, geometry: record.geometry,
  properties: {
    appId: record.id, kind: record.kind, title: record.title, sourceUrl: record.sourceUrl,
    asOf: record.asOf, permitType: null, permitDate: null, status: record.status,
    height: null, hasHeight: false, raw: record.raw,
  },
});
const result = (records, issues) => ({
  value: { records, geojson: { type: 'FeatureCollection', features: records.filter((record) => record.geometry).map(geoFeature) } },
  issues,
});

function validateRequiredHeaders(kind, headers) {
  const schema = CSV_SCHEMAS[kind];
  const missing = schema.required.filter((header) => !headers.includes(header));
  if (missing.length) throw new Error(`${kind} CSV missing required header${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`);
}

function importCsv(kind, text) {
  const schema = CSV_SCHEMAS[kind];
  const parsed = parseCsv(text);
  if (!parsed.length) throw new Error(`${kind} CSV is empty`);
  const headers = parsed[0].map((header) => header.trim());
  if (headers.some((header) => !header) || new Set(headers).size !== headers.length) throw new Error('CSV headers must be non-empty and unique');
  validateRequiredHeaders(kind, headers);
  const issues = [];
  const records = [];
  const seen = new Set();
  const idField = kind === 'projects' ? 'project_id' : kind === 'vacancies' ? 'site_id' : 'agreement_id';
  parsed.slice(1).forEach((cells, index) => {
    const csvLine = index + 2;
    if (cells.length !== headers.length) {
      const rowId = clean(cells[headers.indexOf(idField)]);
      issues.push({ code: 'invalid-record', recordId: rowId, message: `CSV row ${csvLine} has ${cells.length} cells; expected ${headers.length}.` });
      return;
    }
    const raw = Object.fromEntries(headers.map((header, cellIndex) => [header, cells[cellIndex] ?? '']));
    const rowId = clean(raw[idField]);
    const id = rowId ? `${schema.kind}:${rowId}` : null;
    const sourceUrl = normalizeSourceUrl(raw.source_url);
    const asOf = clean(raw.status_as_of);
    const status = clean(raw.status);
    let coordinates = null;
    let geometry = null;
    let error = null;

    const missingValue = schema.required.find((field) => clean(raw[field]) == null);
    if (!rowId) error = 'A nonblank stable record ID is required.';
    else if (missingValue) error = `Required field ${missingValue} must be nonblank.`;
    else if (!schema.statuses.includes(status)) error = 'Status is not recognized for this record type.';
    else if (kind === 'pilot-agreements' && !clean(raw.program_type)) error = 'program_type must be nonblank.';
    else if (!asOf || !validDate(asOf)) error = 'status_as_of must be a valid ISO date.';
    else if (!sourceUrl) error = 'source_url must use http or https.';
    else if (schema.point) {
      const longitude = Number(raw.longitude);
      const latitude = Number(raw.latitude);
      if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
        error = 'Longitude and latitude must be valid WGS84 coordinates.';
      } else if (longitude < NEW_JERSEY_BOUNDS.west || longitude > NEW_JERSEY_BOUNDS.east || latitude < NEW_JERSEY_BOUNDS.south || latitude > NEW_JERSEY_BOUNDS.north) {
        error = 'Longitude and latitude must fall within New Jersey bounds.';
      } else {
        coordinates = [longitude, latitude];
        geometry = { type: 'Point', coordinates };
      }
    }
    if (error) {
      issues.push({ code: 'invalid-record', recordId: rowId, message: `CSV row ${csvLine}: ${error}` });
      return;
    }
    if (!uniqueId(id, seen, issues)) return;
    const title = clean(raw.name) ?? clean(raw.address) ?? clean(raw.municipality) ?? id;
    const record = {
      id, kind: schema.kind, title, status, asOf, sourceUrl, geometry, coordinates, raw,
    };
    if (kind === 'pilot-agreements') record.title = clean(raw.address) ?? `${raw.program_type} agreement ${rowId}`;
    records.push(record);
  });
  return result(records, issues);
}

function importGeoJson(kind, text) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error(`${kind} upload is not valid JSON`); }
  if (!isObject(raw) || raw.type !== 'FeatureCollection' || !Array.isArray(raw.features)) throw new Error(`${kind} upload must be a GeoJSON FeatureCollection`);
  const schema = GEOJSON_KINDS[kind];
  const records = [];
  const issues = [];
  const seen = new Set();
  raw.features.forEach((feature, index) => {
    const properties = feature?.properties;
    const recordId = clean(properties?.[schema.id]) ?? clean(feature?.id) ?? `feature:${index}`;
    const missing = schema.required.filter((key) => clean(properties?.[key]) == null);
    const sourceUrl = normalizeSourceUrl(properties?.source_url);
    const asOf = clean(first(properties, schema.date));
    const validBoundary = ['Polygon', 'MultiPolygon'].includes(feature?.geometry?.type);
    const validMunicipal = kind !== 'municipalities' || (Boolean(clean(properties?.geoid)) && /^[A-Z]{2}$/.test(clean(properties?.state) ?? ''));
    const validPilotStatus = kind !== 'pilot' || ['active', 'expired', 'approved_not_active', 'terminated', 'unknown'].includes(clean(properties?.status));
    const validVacancyStatus = kind !== 'vacancies' || ['vacant_land', 'vacant_building', 'for_sale', 'other', 'unknown'].includes(clean(properties?.status));
    if (!isObject(properties) || missing.length || !sourceUrl || !asOf || !validDate(asOf) || !geometryValid(feature?.geometry) ||
      !validBoundary || !validMunicipal || !validPilotStatus || !validVacancyStatus) {
      const details = missing.length ? `Missing properties: ${missing.join(', ')}.` : 'Required properties, date, source URL, or geometry is invalid.';
      issues.push({ code: 'invalid-record', recordId, message: details });
      return;
    }
    const id = `${schema.kind}:${recordId}`;
    if (!uniqueId(id, seen, issues)) return;
    const title = clean(first(properties, schema.title)) ?? recordId;
    const record = {
      id, kind: schema.kind, title, status: clean(first(properties, schema.status)), asOf,
      sourceUrl, geometry: feature.geometry, coordinates: null, raw: properties,
    };
    records.push(record);
  });
  return result(records, issues);
}

/** Validates catalog text with the same rules as a local import; format is 'csv' or 'geojson'. */
export function parseCatalogText(kind, text, format) {
  if (!IMPORT_KINDS.has(kind)) throw new Error(`Unknown import kind: ${kind}`);
  if (format === 'csv' && CSV_SCHEMAS[kind]) return importCsv(kind, String(text));
  if (format === 'geojson' && GEOJSON_KINDS[kind]) return importGeoJson(kind, String(text));
  throw new Error(`Unsupported file format for ${kind}`);
}

export async function importFile(kind, file) {
  if (!IMPORT_KINDS.has(kind)) throw new Error(`Unknown import kind: ${kind}`);
  if (!file || typeof file.text !== 'function') throw new Error('Import requires a readable local File');
  const filename = String(file.name ?? '').toLowerCase();
  const mime = String(file.type ?? '').toLowerCase();
  const isCsv = filename.endsWith('.csv') || mime === 'text/csv' || mime === 'application/csv';
  const isGeoJson = filename.endsWith('.geojson') || filename.endsWith('.json') || mime === 'application/geo+json' || mime === 'application/json';
  const text = await file.text();
  if (isCsv && CSV_SCHEMAS[kind]) return importCsv(kind, text);
  if (isGeoJson && GEOJSON_KINDS[kind]) return importGeoJson(kind, text);
  throw new Error(`Unsupported file format for ${kind}`);
}
