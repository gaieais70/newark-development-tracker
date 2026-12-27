// Live lot lookup: tax record, zoning where published, flood, tidelands, contamination, and historic layers for one point.
// Every check settles on its own. A service that fails is reported as not checked, never as a clear result.

import { distanceMeters } from '../site-context/context.js';
import { ZONING_READERS } from './zoning.js';

export const PARCELS = 'https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/Parcels_Composite_NJ_WM/FeatureServer/0/query';
export const DEP = 'https://mapsdep.nj.gov/arcgis/rest/services/Features/';
const ADDRESSES = 'https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/AddressPoints/FeatureServer/0/query';
const NEARBY_METERS = 152.4; // 500 ft
const TIMEOUT_MS = 15000;

export const PROPERTY_CLASSES = Object.freeze({ 1: 'Vacant land', 2: 'Residential, up to 4 units', '3A': 'Farm', '3B': 'Farmland', '4A': 'Commercial', '4B': 'Industrial',
  '4C': 'Apartments', '5A': 'Railroad', '5B': 'Railroad', '15A': 'Public school', '15B': 'Other school', '15C': 'Public property', '15D': 'Church or charity',
  '15E': 'Cemetery', '15F': 'Other exempt' });

const OUTLINE_METERS = 150;

const text = (value) => { const trimmed = String(value ?? '').trim(); return trimmed || null; };
const positive = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

/**
 * Lot area in square feet from the mapped outline. The layer is in Web Mercator, which inflates area by 1/cos² of latitude.
 * The assessor's acreage field is not used: it often holds square feet, or is rounded to nearly zero.
 */
export function outlineSqft(attributes, latitude) {
  const area = positive(attributes?.Shape__Area);
  return area && Number.isFinite(latitude) ? Math.round(area * 10.7639 * Math.cos(latitude * Math.PI / 180) ** 2) : null;
}

/** MOD-IV deed dates are YYMMDD; two-digit years after the current one belong to the 1900s. */
export function deedDate(value, currentYear = new Date().getFullYear()) {
  const match = /^(\d{2})(\d{2})(\d{2})$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const [, short, month, day] = match;
  if (Number(month) < 1 || Number(month) > 12 || Number(day) < 1 || Number(day) > 31) return null;
  const year = Number(short) + (Number(short) > currentYear % 100 ? 1900 : 2000);
  return `${year}-${month}-${day}`;
}

/** Reads the tax record under a point. Several records on one outline usually means condominium units. */
export function readParcel(features) {
  const records = features.filter((feature) => text(feature.attributes?.PCLBLOCK));
  if (!records.length) return null;
  const { attributes: a, geometry } = records.find((feature) => text(feature.attributes.PROP_CLASS)) ?? records[0];
  const shared = records.length > 1;
  const propertyClass = text(a.PROP_CLASS);
  return { block: text(a.PCLBLOCK), lot: text(a.PCLLOT), address: text(a.PROP_LOC), propertyClass, classLabel: PROPERTY_CLASSES[propertyClass] ?? null,
    lotSqft: outlineSqft(a, geometry?.rings?.[0]?.[0]?.[1]), assessorSqft: positive(a.CALC_ACRE) ? Math.round(a.CALC_ACRE * 43560) : null, dimensions: text(a.LAND_DESC), building: text(a.BLDG_DESC), yearBuilt: positive(a.YR_CONSTR),
    recordCount: records.length, land: shared ? null : positive(a.LAND_VAL), improvements: shared ? null : positive(a.IMPRVT_VAL), assessed: shared ? null : positive(a.NET_VALUE),
    lastTax: shared ? null : positive(a.LAST_YR_TX), salePrice: shared || !(a.SALE_PRICE > 100) ? null : a.SALE_PRICE, saleDate: shared ? null : deedDate(a.DEED_DATE),
    published: positive(a.PCL_PBDATE) ? new Date(a.PCL_PBDATE).toISOString().slice(0, 10) : null, rings: geometry?.rings ?? null };
}

const FLOOD = [
  [(z) => z.FLD_ZONE === 'VE', 'high', 'Zone VE: coastal floodplain with wave action'],
  [(z) => /FLOODWAY/.test(z.ZONE_SUBTY ?? ''), 'high', 'Regulatory floodway: building is severely restricted'],
  [(z) => ['A', 'AE', 'AH', 'AO'].includes(z.FLD_ZONE), 'high', (z) => `Zone ${z.FLD_ZONE}: 1% annual chance floodplain`],
  [(z) => /^0\.2 PCT/.test(z.ZONE_SUBTY ?? ''), 'some', 'Zone X, 0.2% annual chance floodplain'],
  [(z) => z.FLD_ZONE === 'OPEN WATER', 'some', 'Open water'],
  [(z) => /MINIMAL/.test(z.ZONE_SUBTY ?? ''), 'low', 'Zone X: minimal flood hazard'],
];
/** The most severe FEMA zone among the polygons that touch the lot, or null when none is mapped. */
export function readFlood(features) {
  const zones = features.map((feature) => feature.attributes);
  for (const [matches, level, label] of FLOOD) {
    const zone = zones.find(matches);
    if (zone) return { level, label: typeof label === 'function' ? label(zone) : label };
  }
  return null;
}

const HISTORIC = /^(LISTED|ELIGIBLE|LOCALLY_DESIGNATED|NHL)/;
const historic = (features) => [...new Map(features.map((feature) => feature.attributes)
  .filter((a) => HISTORIC.test(a.STATUS ?? '') && a.DEMOLISHED !== 'YES')
  .map((a) => [a.NAME, { name: text(a.NAME) ?? 'Unnamed', status: a.STATUS.startsWith('LISTED') ? 'listed' : a.STATUS.toLowerCase().replaceAll('_', ' ') }])).values()];

/** Outlines of the lots around a point, so neighbours can be seen and clicked. Drawing aid only: no records are read. */
export async function nearbyLots(point, { fetchImpl = globalThis.fetch, signal } = {}) {
  const response = await fetchImpl(PARCELS, { method: 'POST', signal, body: new URLSearchParams({ f: 'json', inSR: '4326', outSR: '4326', spatialRel: 'esriSpatialRelIntersects',
    geometry: JSON.stringify({ x: point[0], y: point[1], spatialReference: { wkid: 4326 } }), geometryType: 'esriGeometryPoint', distance: String(OUTLINE_METERS), units: 'esriSRUnit_Meter',
    outFields: 'PCLBLOCK', geometryPrecision: '6' }) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.json();
  if (!Array.isArray(body.features)) throw new Error(body.error?.message ?? 'unexpected answer');
  return body.features.flatMap((feature) => feature.geometry?.rings ?? []);
}

export async function lookupSite(point, { municipalityId, fetchImpl = globalThis.fetch, signal, timeoutMs = TIMEOUT_MS } = {}) {
  const request = async (url, options = {}) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort);
    const timer = setTimeout(abort, timeoutMs);
    try {
      const response = await fetchImpl(url, { ...options, signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.json();
      if (body.error) throw new Error(body.error.message ?? 'service error');
      return body;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  };
  const pointGeometry = { geometry: JSON.stringify({ x: point[0], y: point[1], spatialReference: { wkid: 4326 } }), geometryType: 'esriGeometryPoint' };
  const query = async (url, geometry, parameters) => {
    const body = await request(url, { method: 'POST', body: new URLSearchParams({ f: 'json', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
      returnGeometry: 'false', ...geometry, ...parameters }) });
    if (!Array.isArray(body.features)) throw new Error('unexpected answer');
    return body.features;
  };
  const settle = async (work) => { try { return { ok: true, value: await work() }; } catch (error) { return { ok: false, note: error?.message ?? 'no answer' }; } };

  const parcel = await settle(async () => readParcel(await query(PARCELS, pointGeometry, { returnGeometry: 'true', outSR: '4326',
    outFields: 'PCLBLOCK,PCLLOT,PROP_CLASS,PROP_LOC,LAND_VAL,IMPRVT_VAL,NET_VALUE,LAST_YR_TX,BLDG_DESC,LAND_DESC,CALC_ACRE,Shape__Area,YR_CONSTR,SALE_PRICE,DEED_DATE,PCL_PBDATE' })));
  // Physical constraints are tested against the whole lot; districts are tested at the point so a shared edge does not count.
  const rings = parcel.ok ? parcel.value?.rings : null;
  const lot = rings ? { geometry: JSON.stringify({ rings, spatialReference: { wkid: 4326 } }), geometryType: 'esriGeometryPolygon' } : pointGeometry;
  const checks = {
    flood: async () => readFlood(await query(`${DEP}Hydrography/MapServer/43/query`, lot, { outFields: 'FLD_ZONE,ZONE_SUBTY' })),
    stateFlood: async () => (await query(`${DEP}Hydrography/MapServer/48/query`, lot, { outFields: 'FLD_ZONE' })).length > 0,
    tidelands: async () => (await query(`${DEP}Hydrography/MapServer/30/query`, lot, { outFields: 'CLAIM_STATUS_1', where: "CLAIM_STATUS_1='CLAIMED'" })).length > 0,
    deedNotice: async () => (await query(`${DEP}Environmental/MapServer/40/query`, lot, { outFields: 'PI_NAME' })).map((feature) => text(feature.attributes.PI_NAME) ?? 'Unnamed site'),
    contaminated: async () => (await query(`${DEP}Environmental_NJEMS/MapServer/0/query`, lot, { outFields: 'PI_NAME,ADDRESS,STATUS', distance: String(NEARBY_METERS), units: 'esriSRUnit_Meter' }))
      .map(({ attributes: a }) => ({ name: text(a.PI_NAME) ?? 'Unnamed site', address: text(a.ADDRESS), status: text(a.STATUS) })),
    uez: async () => (await query(`${DEP}Government/MapServer/24/query`, pointGeometry, { outFields: 'UEZ_NAME', where: "ACTIVE='Y'" })).length > 0,
    redevelopment: async () => (await query(`${DEP}Government/MapServer/31/query`, pointGeometry, { outFields: 'NOTES' })).map((feature) => text(feature.attributes.NOTES) ?? 'Unnamed area'),
    zip: async () => {
      const near = await query(ADDRESSES, pointGeometry, { outFields: 'POST_CODE', where: 'POST_CODE IS NOT NULL', distance: '100', units: 'esriSRUnit_Meter', returnGeometry: 'true', outSR: '4326' });
      const away = ({ geometry }) => (geometry ? distanceMeters(point, [geometry.x, geometry.y]) : Infinity);
      return text(near.toSorted((a, b) => away(a) - away(b))[0]?.attributes.POST_CODE);
    },
    historic: async () => historic((await Promise.all([57, 55].map((layer) => query(`${DEP}Land/MapServer/${layer}/query`, pointGeometry, { outFields: 'NAME,STATUS,DEMOLISHED' })))).flat()),
  };
  if (Object.hasOwn(ZONING_READERS, municipalityId ?? '')) checks.zoning = () => ZONING_READERS[municipalityId](query, pointGeometry);
  const entries = await Promise.all(Object.entries(checks).map(async ([key, work]) => [key, await settle(work)]));
  return { parcel, lotTested: Boolean(rings), ...Object.fromEntries(entries) };
}
