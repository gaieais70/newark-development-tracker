// Site search: development-type lots from the state parcel layer, filtered by size, transit, flood, and Opportunity Zone.

import { featureAt } from '../abatements/summary.js';
import { DEP, outlineSqft, PARCELS } from './live.js';
import { nearestStations } from './screen.js';

export const MUNICIPAL_CODES = Object.freeze({ newark: '0714', bayonne: '0901', 'east-newark': '0902', guttenberg: '0903', harrison: '0904', hoboken: '0905', 'jersey-city': '0906',
  kearny: '0907', 'north-bergen': '0908', secaucus: '0909', 'union-city': '0910', weehawken: '0911', 'west-new-york': '0912' });
const TOWN_OF = new Map(Object.entries(MUNICIPAL_CODES).map(([id, code]) => [code, id]));
export const LOT_TYPES = Object.freeze({
  vacant: { label: 'Vacant land', where: "PROP_CLASS='1'" },
  underbuilt: { label: 'Underbuilt commercial or industrial', where: "(PROP_CLASS IN ('4A','4B') AND IMPRVT_VAL<LAND_VAL)" },
  public: { label: 'Publicly owned', where: "PROP_CLASS='15C'" },
});
const typeOf = (a) => ({ 1: 'vacant', '15C': 'public' })[String(a.PROP_CLASS).trim()] ?? 'underbuilt';
const PAGE = 2000;
const MAX_PAGES = 6;

export function findWhere({ town, types, minSqft }) {
  // Web Mercator area at the region's southern edge; the exact size is tested again after the query.
  const floor = Math.floor(minSqft / 10.7639 / Math.cos(40.6 * Math.PI / 180) ** 2 * 0.99);
  const towns = town ? `PCL_MUN='${MUNICIPAL_CODES[town]}'` : `PCL_MUN IN (${[...TOWN_OF.keys()].map((code) => `'${code}'`).join(',')})`;
  return `${towns} AND (${types.map((type) => LOT_TYPES[type].where).join(' OR ')}) AND Shape__Area>=${floor} AND (PCLQCODE IS NULL OR PCLQCODE='')`;
}

/** Joins each lot to its nearest rail station, 2027 Opportunity Zone tract, and floodplain, then applies the filters. */
export function rankLots(features, filters, { regional, flood }) {
  const rail = regional.stations.filter((item) => item.properties.mode !== 'ferry');
  const boxed = flood?.map((rings) => {
    const box = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity, rings };
    for (const ring of rings) for (const [x, y] of ring) { box.west = Math.min(box.west, x); box.east = Math.max(box.east, x); box.south = Math.min(box.south, y); box.north = Math.max(box.north, y); }
    return box;
  });
  const lots = new Map();
  for (const { attributes: a, centroid } of features) {
    if (!centroid) continue;
    const point = [centroid.x, centroid.y];
    const sqft = outlineSqft(a, centroid.y);
    if (!sqft || sqft < filters.minSqft) continue;
    const [station] = nearestStations(rail, point, 1);
    if (filters.maxWalk && station.minutes > filters.maxWalk) continue; // cheapest test first
    const zone = featureAt(regional.opportunityZones, point)?.properties.tract ?? null;
    if (filters.zoneOnly && !zone) continue;
    const inFlood = boxed ? boxed.some(({ west, south, east, north, rings }) => point[0] >= west && point[0] <= east && point[1] >= south && point[1] <= north && insideRings(rings, point)) : null;
    if (filters.skipFlood && inFlood) continue;
    const town = TOWN_OF.get(a.PCL_MUN);
    lots.set(`${a.PCL_MUN}|${a.PCLBLOCK}|${a.PCLLOT}`, { point, town, block: a.PCLBLOCK, lot: a.PCLLOT, address: String(a.PROP_LOC ?? '').trim() || null, type: typeOf(a), sqft,
      assessed: a.NET_VALUE > 0 ? a.NET_VALUE : null, station: station.name, minutes: station.minutes, zone, inFlood });
  }
  return [...lots.values()].sort((a, b) => a.minutes - b.minutes || b.sqft - a.sqft);
}

/** ArcGIS lists outer rings and holes together, so count crossings over every ring. */
export function insideRings(rings, [x, y]) {
  let inside = false;
  for (const ring of rings) for (let i = 1; i < ring.length; i += 1) {
    const [[ax, ay], [bx, by]] = [ring[i - 1], ring[i]];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

export async function findLots(filters, { regional, fetchImpl = globalThis.fetch, signal } = {}) {
  const post = async (url, parameters) => {
    const response = await fetchImpl(url, { method: 'POST', signal, body: new URLSearchParams({ f: 'json', outSR: '4326', ...parameters }) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.json();
    if (!Array.isArray(body.features)) throw new Error(body.error?.message ?? 'unexpected answer');
    return body;
  };
  const readLots = async () => {
    const features = [];
    const where = findWhere(filters);
    let last = 0; // continuing from the last record is far faster on this service than an offset
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const body = await post(PARCELS, { where: `${where} AND OBJECTID>${last}`, returnGeometry: 'false', returnCentroid: 'true', orderByFields: 'OBJECTID', resultRecordCount: String(PAGE),
        outFields: 'OBJECTID,PCL_MUN,PCLBLOCK,PCLLOT,PROP_CLASS,PROP_LOC,NET_VALUE,Shape__Area' });
      features.push(...body.features);
      last = body.features.at(-1)?.attributes.OBJECTID;
      if (!body.exceededTransferLimit || !last) return { features, truncated: false };
    }
    return { features, truncated: true };
  };
  const readFlood = async () => {
    const areas = regional.areas.features.filter((item) => !filters.town || item.properties.id === filters.town);
    const all = areas.flatMap((item) => item.geometry.coordinates.flat(Infinity));
    const [lons, lats] = [all.filter((_, index) => index % 2 === 0), all.filter((_, index) => index % 2)];
    const body = await post(`${DEP}Hydrography/MapServer/43/query`, { where: "FLD_ZONE IN ('A','AE','AH','AO','VE')", inSR: '4326', spatialRel: 'esriSpatialRelIntersects', geometryType: 'esriGeometryEnvelope',
      geometry: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)].join(','), outFields: 'FLD_ZONE', returnGeometry: 'true', maxAllowableOffset: '0.00003', geometryPrecision: '5' });
    if (body.exceededTransferLimit) throw new Error('the flood map was too large to read');
    return body.features.map(({ geometry }) => geometry.rings);
  };
  const [lots, flood] = await Promise.all([readLots(), readFlood().then((value) => ({ value }), (error) => ({ error }))]);
  return { rows: rankLots(lots.features, filters, { regional, flood: flood.value ?? null }), truncated: lots.truncated, floodNote: flood.error ? flood.error.message : null };
}
