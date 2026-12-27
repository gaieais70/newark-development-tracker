// Location context for a selected record: incentive zones, the containing census tract,
// nearby abatement projects, and recent permit activity. Distances are straight-line.

import { featureAt } from '../abatements/summary.js';

export const NEARBY_PROJECT_METERS = 805; // half a mile
export const NEARBY_PERMIT_METERS = 402; // a quarter mile
const PERMIT_WINDOW_MONTHS = 12;
const EARTH_METERS = 6371008.8;

/** Great-circle distance in meters between two [longitude, latitude] points. */
export function distanceMeters([lon1, lat1], [lon2, lat2]) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_METERS * Math.asin(Math.min(1, Math.sqrt(a)));
}

const finitePoint = (point) => Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]);

/** A representative point: the record's own point, or the vertex mean of a polygon's outer ring(s). */
export function recordPoint(record) {
  if (finitePoint(record?.coordinates)) return [record.coordinates[0], record.coordinates[1]];
  const geometry = record?.geometry;
  if (geometry?.type === 'Point' && finitePoint(geometry.coordinates)) return geometry.coordinates.slice(0, 2);
  const rings = geometry?.type === 'Polygon' ? [geometry.coordinates[0]]
    : geometry?.type === 'MultiPolygon' ? geometry.coordinates.map((polygon) => polygon[0]) : [];
  const vertices = rings.flatMap((ring) => (Array.isArray(ring) ? ring.slice(0, -1) : [])).filter(finitePoint);
  if (!vertices.length) return null;
  const sum = vertices.reduce((total, [x, y]) => [total[0] + x, total[1] + y], [0, 0]);
  return [sum[0] / vertices.length, sum[1] / vertices.length];
}

function monthsBefore(date, months) {
  const value = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(value.getTime())) return null;
  value.setUTCMonth(value.getUTCMonth() - months);
  return value.toISOString().slice(0, 10);
}

function tractProfile(census, point) {
  const feature = featureAt(census?.tracts, point);
  if (!feature) return null;
  const tract = feature.properties?.tract ?? null;
  const rows = (census?.rows ?? []).filter((row) => row.tract === tract).sort((a, b) => a.year - b.year);
  const latest = rows.at(-1) ?? null;
  const earliestRent = rows.find((row) => row.median_gross_rent != null) ?? null;
  const renterShare = latest && latest.total_occupied > 0 && latest.renter_occupied != null
    ? latest.renter_occupied / latest.total_occupied : null;
  const rentChange = earliestRent && latest?.median_gross_rent != null && earliestRent !== latest && earliestRent.median_gross_rent > 0
    ? { from: earliestRent.year, to: latest.year, change: latest.median_gross_rent / earliestRent.median_gross_rent - 1 } : null;
  return {
    tract, geoid: feature.properties?.geoid ?? null, ward: feature.properties?.Ward ?? null,
    year: latest?.year ?? null,
    medianIncome: latest?.median_hh_income ?? null,
    medianRent: latest?.median_gross_rent ?? null,
    population: latest?.total_pop ?? null,
    renterShare,
    rentChange,
  };
}

/**
 * Context for one location. `register` is the abatement register (see abatements/summary.js); `permits`
 * are normalized permit records; `latestPermitDate` anchors the 12-month permit window.
 */
export function siteContext(point, { oz = null, uez = null, census = null, register = [], permits = [], latestPermitDate = null, excludeProjectId = null } = {}) {
  if (!finitePoint(point)) return null;
  const ozFeature = featureAt(oz, point);
  const byProject = new Map();
  for (const row of register) {
    if (!row.projectId || !finitePoint(row.coordinates) || row.projectId === excludeProjectId) continue;
    const existing = byProject.get(row.projectId);
    if (!existing || (row.adopted ?? '') > (existing.adopted ?? '')) byProject.set(row.projectId, row);
  }
  const nearbyProjects = [...byProject.values()]
    .map((row) => ({ ...row, distance: distanceMeters(point, row.coordinates) }))
    .filter((row) => row.distance <= NEARBY_PROJECT_METERS)
    .sort((a, b) => a.distance - b.distance);
  const from = latestPermitDate ? monthsBefore(latestPermitDate, PERMIT_WINDOW_MONTHS) : null;
  const permitTypes = {};
  let permitCount = 0;
  if (from) {
    for (const permit of permits) {
      if (!finitePoint(permit.coordinates) || permit.date <= from || permit.date > latestPermitDate) continue;
      if (distanceMeters(point, permit.coordinates) > NEARBY_PERMIT_METERS) continue;
      permitCount += 1;
      permitTypes[permit.type] = (permitTypes[permit.type] ?? 0) + 1;
    }
  }
  return {
    point,
    opportunityZone: ozFeature ? { geoid: ozFeature.properties?.raw?.GEOID ?? null, title: ozFeature.properties?.title ?? null } : null,
    inUez: Boolean(featureAt(uez, point)),
    zonesAvailable: { oz: Boolean(oz?.features?.length), uez: Boolean(uez?.features?.length) },
    tract: tractProfile(census, point),
    nearbyProjects: {
      count: nearbyProjects.length,
      units: nearbyProjects.reduce((sum, row) => sum + (row.projectUnits ?? 0), 0),
      withUnits: nearbyProjects.filter((row) => row.projectUnits != null).length,
      closest: nearbyProjects.slice(0, 5),
    },
    permits: from ? { from, to: latestPermitDate, count: permitCount, byType: permitTypes } : null,
  };
}
