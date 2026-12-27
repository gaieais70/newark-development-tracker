// Recorded sales near a site, as evidence for a land price. The source is the assessor's list, not a market feed.

import { distanceMeters } from '../site-context/context.js';
import { deedDate, outlineSqft, PARCELS, PROPERTY_CLASSES } from './live.js';

export const SALES_METERS = 804.7; // half a mile
export const SALES_YEARS = 5;
export const MIN_SALES = 5; // below this a median says little
const MIN_PRICE = 50000; // drops nominal transfers between related parties
export const SALE_GROUPS = Object.freeze({ vacant: 'Vacant land', commercial: 'Commercial and industrial', apartments: 'Apartment buildings', mixed: 'Deeds mixing lot types' });
const GROUP_OF = { 1: 'vacant', '4A': 'commercial', '4B': 'commercial', '4C': 'apartments' };

/** One row per deed. A deed that covers several lots repeats its full price on each, so their areas are added and the price is counted once. */
export function groupSales(features, point) {
  const deeds = new Map();
  for (const { attributes: a, centroid } of features) {
    const date = deedDate(a.DEED_DATE);
    if (!date || !(a.SALE_PRICE >= MIN_PRICE) || String(a.PCLQCODE ?? '').trim()) continue;
    const book = String(a.DEED_BOOK ?? '').trim();
    const key = book ? `${book}|${String(a.DEED_PAGE ?? '').trim()}|${date}|${a.SALE_PRICE}` : `${a.PCLBLOCK}|${a.PCLLOT}`;
    const deed = deeds.get(key) ?? { price: a.SALE_PRICE, date, lots: new Map() };
    deed.lots.set(`${a.PCLBLOCK}|${a.PCLLOT}`, { address: String(a.PROP_LOC ?? '').trim() || null, propertyClass: String(a.PROP_CLASS ?? '').trim(),
      sqft: outlineSqft(a, centroid?.y), meters: centroid ? distanceMeters(point, [centroid.x, centroid.y]) : null });
    deeds.set(key, deed);
  }
  return [...deeds.values()].flatMap(({ price, date, lots }) => {
    const parts = [...lots.values()];
    const groups = new Set(parts.map((part) => GROUP_OF[part.propertyClass] ?? 'other'));
    if (parts.some((part) => part.sqft == null) || (groups.size === 1 && groups.has('other'))) return [];
    const sqft = parts.reduce((sum, part) => sum + part.sqft, 0);
    const distances = parts.map((part) => part.meters).filter((value) => value != null);
    return [{ group: groups.size === 1 ? [...groups][0] : 'mixed', price, date, lotCount: parts.length, address: parts[0].address,
      classLabel: PROPERTY_CLASSES[parts[0].propertyClass] ?? null, sqft: Math.round(sqft), perSqft: price / sqft, meters: distances.length ? Math.min(...distances) : null }];
  }).sort((a, b) => b.date.localeCompare(a.date));
}

const quantile = (sorted, q) => {
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  return sorted[low] + (at - low) * ((sorted[low + 1] ?? sorted[low]) - sorted[low]);
};

export function summarizeSales(sales) {
  return Object.keys(SALE_GROUPS).map((group) => {
    const prices = sales.filter((sale) => sale.group === group).map((sale) => sale.perSqft).sort((a, b) => a - b);
    return { group, count: prices.length, ...(prices.length >= MIN_SALES && { low: quantile(prices, 0.25), median: quantile(prices, 0.5), high: quantile(prices, 0.75) }) };
  }).filter((row) => row.count);
}

export async function nearbySales(point, { fetchImpl = globalThis.fetch, signal, year = new Date().getFullYear() } = {}) {
  const short = (value) => String(value % 100).padStart(2, '0');
  const response = await fetchImpl(PARCELS, { method: 'POST', signal, body: new URLSearchParams({ f: 'json',
    where: `SALE_PRICE>=${MIN_PRICE} AND DEED_DATE>='${short(year - SALES_YEARS)}0101' AND DEED_DATE<'${short(year + 1)}0101' AND (PCLQCODE IS NULL OR PCLQCODE='')`,
    geometry: JSON.stringify({ x: point[0], y: point[1], spatialReference: { wkid: 4326 } }), geometryType: 'esriGeometryPoint', inSR: '4326', outSR: '4326', spatialRel: 'esriSpatialRelIntersects',
    distance: String(SALES_METERS), units: 'esriSRUnit_Meter', returnGeometry: 'false', returnCentroid: 'true',
    outFields: 'PCLBLOCK,PCLLOT,PCLQCODE,PROP_CLASS,PROP_LOC,SALE_PRICE,DEED_DATE,DEED_BOOK,DEED_PAGE,Shape__Area' }) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.json();
  if (!Array.isArray(body.features)) throw new Error(body.error?.message ?? 'unexpected answer');
  return { sales: groupSales(body.features, point), truncated: Boolean(body.exceededTransferLimit), since: year - SALES_YEARS };
}
