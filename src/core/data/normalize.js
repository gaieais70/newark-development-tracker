const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => value == null || String(value).trim() === '' ? null : String(value).trim();
const first = (properties, keys) => {
  for (const key of keys) if (properties?.[key] != null && String(properties[key]).trim() !== '') return properties[key];
  return null;
};
const validDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const numericOrNull = (value) => {
  if (value == null || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
};
const positionValid = (position) => Array.isArray(position) && (position.length === 2 || position.length === 3) &&
  position.every(Number.isFinite) && position[0] >= -180 && position[0] <= 180 && position[1] >= -90 && position[1] <= 90;
const lineValid = (line) => Array.isArray(line) && line.length >= 2 && line.every(positionValid);
const ringValid = (ring) => Array.isArray(ring) && ring.length >= 4 && ring.every(positionValid) &&
  ring[0].length === ring.at(-1).length && ring[0].every((coordinate, index) => coordinate === ring.at(-1)[index]);
const polygonValid = (polygon) => Array.isArray(polygon) && polygon.length > 0 && polygon.every(ringValid);
const geometryValid = (geometry, { polygonOnly = false } = {}) => {
  if (!isObject(geometry) || !['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'].includes(geometry.type)) return false;
  if (polygonOnly && !['Polygon', 'MultiPolygon'].includes(geometry.type)) return false;
  if (geometry.type === 'Point') return positionValid(geometry.coordinates);
  if (geometry.type === 'MultiPoint') return Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0 && geometry.coordinates.every(positionValid);
  if (geometry.type === 'LineString') return lineValid(geometry.coordinates);
  if (geometry.type === 'MultiLineString') return Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0 && geometry.coordinates.every(lineValid);
  if (geometry.type === 'Polygon') return polygonValid(geometry.coordinates);
  if (geometry.type === 'MultiPolygon') return Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0 && geometry.coordinates.every(polygonValid);
  return false;
};
const collection = (raw, label) => {
  if (!isObject(raw) || raw.type !== 'FeatureCollection' || !Array.isArray(raw.features)) {
    throw new Error(`${label} must be a GeoJSON FeatureCollection`);
  }
  return raw.features;
};
const normalizedFeature = ({ id, kind, title, geometry, raw, sourceUrl = null, asOf = null, permitType = null, permitDate = null, status = null, height = null, hasHeight = false }) => ({
  type: 'Feature',
  id: String(id),
  geometry,
  properties: {
    appId: String(id), kind, title: title ?? String(id), sourceUrl, asOf,
    permitType, permitDate, status, height, hasHeight, raw,
  },
});
const featureCollection = (features) => ({ type: 'FeatureCollection', features });

export function normalizeSourceUrl(value) {
  if (value == null || String(value).trim() === '') return null;
  try {
    const url = new URL(String(value).trim());
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function normalizeBoundary(raw) {
  if (!isObject(raw) || raw.type !== 'FeatureCollection' || !Array.isArray(raw.features)) {
    throw new Error('boundary must be a GeoJSON FeatureCollection');
  }
  const issues = [];
  const features = [];
  raw.features.forEach((feature, index) => {
    const properties = feature?.properties ?? {};
    if (!geometryValid(feature?.geometry, { polygonOnly: true })) {
      issues.push({ code: 'invalid-geometry', recordId: text(feature?.id) ?? String(index), message: 'Boundary geometry must be a valid polygon.' });
      return;
    }
    const id = text(feature.id ?? first(properties, ['GEOID', 'geoid', 'id'])) ?? `boundary:${index}`;
    features.push(normalizedFeature({
      id, kind: 'boundary', title: text(first(properties, ['name', 'NAME', 'MUN'])) ?? 'Boundary',
      geometry: feature.geometry, raw: properties,
      sourceUrl: normalizeSourceUrl(first(properties, ['source_url', 'sourceUrl'])),
      asOf: text(first(properties, ['as_of', 'asOf', 'boundary_as_of'])),
    }));
  });
  return { value: featureCollection(features), issues };
}

export function normalizeZone(raw, kind) {
  if (!['oz', 'uez', 'pilot', 'municipalities'].includes(kind)) throw new Error(`Unknown zone kind: ${kind}`);
  const featuresIn = collection(raw, kind);
  const issues = [];
  const features = [];
  featuresIn.forEach((feature, index) => {
    const properties = feature?.properties ?? {};
    if (!geometryValid(feature?.geometry, { polygonOnly: true })) {
      issues.push({ code: 'invalid-geometry', recordId: text(feature?.id) ?? String(index), message: `${kind} geometry must be a valid polygon.` });
      return;
    }
    const id = text(feature.id ?? first(properties, ['record_id', 'GEOID', 'geoid', 'OBJECTID', 'id'])) ?? `${kind}:${index}`;
    features.push(normalizedFeature({
      id, kind, title: text(first(properties, ['name', 'NAME', 'MUNICIPAL', 'UEZ_NAME', 'Tract', 'title'])) ?? `${kind} feature`,
      geometry: feature.geometry, raw: properties,
      sourceUrl: normalizeSourceUrl(first(properties, ['source_url', 'sourceUrl'])),
      asOf: text(first(properties, ['status_as_of', 'boundary_as_of', 'as_of', 'asOf', 'DATE_MODIFIED'])),
      status: text(first(properties, ['status', 'STATUS'])),
    }));
  });
  return { value: featureCollection(features), issues };
}

export function normalizeBuildings(raw) {
  const source = collection(raw, 'buildings');
  const issues = [];
  const features = [];
  source.forEach((feature, index) => {
    const properties = feature?.properties ?? {};
    if (!geometryValid(feature?.geometry, { polygonOnly: true })) {
      issues.push({ code: 'invalid-geometry', recordId: text(feature?.id) ?? String(index), message: 'Building geometry must be a valid polygon.' });
      return;
    }
    const parsedHeight = Number(properties.height);
    const height = Number.isFinite(parsedHeight) && parsedHeight > 0 ? parsedHeight : null;
    const id = text(feature.id ?? first(properties, ['id', 'OBJECTID'])) ?? `building:${index}`;
    features.push(normalizedFeature({
      id, kind: 'building', title: text(first(properties, ['name', 'NAME'])) ?? `Building ${index + 1}`,
      geometry: feature.geometry, raw: properties, height, hasHeight: height !== null,
      sourceUrl: normalizeSourceUrl(first(properties, ['source_url', 'sourceUrl'])),
      asOf: text(first(properties, ['as_of', 'asOf'])),
    }));
  });
  return { value: featureCollection(features), issues };
}

export function normalizePermits(raw) {
  const source = collection(raw, 'permits');
  const issues = [];
  const records = [];
  const features = [];
  const numberCounts = new Map();

  source.forEach((feature, index) => {
    const properties = feature?.properties ?? {};
    const permitNo = text(first(properties, ['permitno', 'permit_no', 'permitNo']));
    if (permitNo) numberCounts.set(permitNo, (numberCounts.get(permitNo) ?? 0) + 1);
    const permitDate = text(first(properties, ['permitdate', 'permit_date', 'date']));
    const coordinates = feature?.geometry?.type === 'Point' ? feature.geometry.coordinates : null;
    if (feature?.geometry?.type !== 'Point' || !geometryValid(feature.geometry) || !coordinates || !permitDate || !validDate(permitDate)) {
      issues.push({ code: 'invalid-permit', recordId: permitNo ?? `permit:${index}`, message: 'Permit needs a valid point and ISO permit date.' });
      return;
    }
    const type = text(first(properties, ['permittype', 'permit_type', 'type']));
    const address = text(first(properties, ['address', 'ADDRESS']));
    const id = `permit:${permitNo ?? 'missing'}:${permitDate}:${index}`;
    const record = {
      id, kind: 'permit', title: [type, address].filter(Boolean).join(' — ') || `Permit ${permitNo ?? index + 1}`,
      permitNo, type, date: permitDate, coordinates: [coordinates[0], coordinates[1]], address,
      constructionCost: numericOrNull(first(properties, ['constcost', 'construction_cost', 'constructionCost'])),
      fee: numericOrNull(first(properties, ['permitfee', 'fee'])),
      sqft: numericOrNull(first(properties, ['sqft', 'SQFT'])),
      ward: text(first(properties, ['ward', 'WARD'])),
      status: text(first(properties, ['status'])), certificateDate: text(first(properties, ['certdate', 'certificate_date'])),
      sourceUrl: normalizeSourceUrl(first(properties, ['source_url', 'sourceUrl']) ?? raw?.source_url),
      asOf: text(first(properties, ['as_of', 'asOf']) ?? raw?.as_of), raw: properties,
    };
    records.push(record);
    features.push(normalizedFeature({
      id, kind: 'permit', title: record.title, geometry: feature.geometry, raw: properties,
      sourceUrl: record.sourceUrl, asOf: record.asOf, permitType: type, permitDate,
    }));
  });

  for (const [permitNo, count] of numberCounts) {
    if (count > 1) issues.push({ code: 'duplicate-permit-number', recordId: permitNo, message: `${permitNo} appears ${count} times; records remain distinct.` });
  }
  const latestDate = records.reduce((latest, record) => latest === null || record.date > latest ? record.date : latest, null);
  return { value: { records, geojson: featureCollection(features), latestDate }, issues };
}

const tractKey = (value) => {
  if (value == null || String(value).trim() === '') return null;
  const raw = String(value).trim();
  if (/^\d{1,6}$/.test(raw)) return raw.padStart(6, '0');
  return null;
};

export function normalizeCensus(tractsGeoJson, censusRows) {
  const source = collection(tractsGeoJson, 'tracts');
  if (!Array.isArray(censusRows)) throw new Error('census rows must be an array');
  const issues = [];
  const tracts = [];
  const tractKeys = new Set();
  source.forEach((feature, index) => {
    const properties = feature?.properties ?? {};
    const tract = tractKey(first(properties, ['TRACT', 'tract']));
    const geoid = text(first(properties, ['GEOID', 'geoid']));
    if (!tract || !/^34013\d{6}$/.test(geoid ?? '') || geoid.slice(5) !== tract || !geometryValid(feature?.geometry, { polygonOnly: true })) {
      issues.push({ code: 'invalid-tract-feature', recordId: text(feature?.id) ?? String(index), message: 'Tract needs a six-digit tract, 11-digit GEOID, and valid polygon.' });
      return;
    }
    if (tractKeys.has(tract)) {
      issues.push({ code: 'duplicate-tract', recordId: tract, message: `Duplicate tract polygon ${tract} was excluded.` });
      return;
    }
    tractKeys.add(tract);
    const id = `tract:${geoid}`;
    tracts.push({
      type: 'Feature', id, geometry: feature.geometry,
      properties: { ...properties, tract, geoid, appId: id },
    });
  });
  const seen = new Set();
  const rows = [];
  for (const sourceRow of censusRows) {
    if (!isObject(sourceRow)) {
      issues.push({ code: 'invalid-census-row', recordId: null, message: 'Census row must be an object.' });
      continue;
    }
    const tract = tractKey(sourceRow.tract);
    const year = Number(sourceRow.year);
    if (!tract || !Number.isInteger(year) || year < 1800 || year > 2200) {
      issues.push({ code: 'invalid-census-row', recordId: tract, message: 'Census row needs a tract and valid year.' });
      continue;
    }
    const key = `${tract}:${year}`;
    if (seen.has(key)) {
      issues.push({ code: 'duplicate-census-key', recordId: key, message: `Duplicate census tract/year row ${key} was excluded.` });
      continue;
    }
    seen.add(key);
    if (!tractKeys.has(tract)) issues.push({ code: 'unmatched-tract', recordId: key, message: `No mapped polygon matches tract ${tract}; row retained without a geometry join.` });
    rows.push({
      tract, year,
      median_hh_income: numericOrNull(sourceRow.median_hh_income),
      median_gross_rent: numericOrNull(sourceRow.median_gross_rent),
      total_pop: numericOrNull(sourceRow.total_pop),
      total_occupied: numericOrNull(sourceRow.total_occupied),
      renter_occupied: numericOrNull(sourceRow.renter_occupied),
    });
  }
  return { value: { tracts: featureCollection(tracts), rows }, issues };
}

export function normalizeRent(rows) {
  if (!Array.isArray(rows)) throw new Error('rent rows must be an array');
  const months = new Set();
  const value = [];
  const issues = [];
  for (const [index, row] of rows.entries()) {
    const date = text(first(row, ['date', 'Date']));
    if (!date || !validDate(date)) {
      issues.push({ code: 'invalid-rent-date', recordId: date, message: `Rent row ${index + 1} has an invalid date and was excluded.` });
      continue;
    }
    const month = date.slice(0, 7);
    if (months.has(month)) throw new Error(`Duplicate month ${month} in rent data`);
    months.add(month);
    const sourceValue = first(row, ['rent_index', 'value', 'rent']);
    const number = sourceValue == null || String(sourceValue).trim() === '' ? null : Number(sourceValue);
    value.push({ month, date, value: number != null && Number.isFinite(number) && number >= 0 ? number : null });
  }
  value.sort((left, right) => left.month.localeCompare(right.month));
  return { value, issues };
}
