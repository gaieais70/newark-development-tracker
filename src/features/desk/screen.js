// Screens one point: who controls it, what it is near, which incentives and rules to test, and what to check next.

import { featureAt } from '../abatements/summary.js';
import { distanceMeters } from '../site-context/context.js';

export const METERS_PER_MILE = 1609.344;
const WALK_METERS_PER_MINUTE = 80;
const STREET_DETOUR = 1.25; // straight-line distance to walking distance
const PIPELINE_MILES = 1;

export const walkMinutes = (meters) => Math.max(1, Math.round(meters * STREET_DETOUR / WALK_METERS_PER_MINUTE));

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

export function nearestStations(stations, point, count = 4) {
  return stations.map((feature) => {
    const meters = distanceMeters(point, feature.geometry.coordinates);
    return { ...feature.properties, coordinates: feature.geometry.coordinates, meters, minutes: walkMinutes(meters) };
  }).sort((a, b) => a.meters - b.meters).slice(0, count);
}

function diligence({ municipality, opportunityZone, newZone, stations }) {
  const items = [
    ['Zoning district and overlay', `Get the zoning map designation and ask whether a redevelopment plan covers the lot. In this area the plan, where there is one, usually replaces the base zoning.`],
    ['Title, survey and lot area', 'Confirm block, lot, dimensions, easements and any consolidation needed. The point on this map is not a parcel.'],
    ['Flood', 'Get the FEMA panel and the NJDEP climate adjusted flood elevation, and check the inundation risk zone.'],
    ['Contamination', 'Search NJDEP DataMiner for known contaminated sites and deed notices, then commission a Phase I. Former industrial land is common here.'],
    ['Affordable housing', municipality.inclusionary.note],
    ['Tax exemption', 'Ask the municipality early whether it is granting long term exemptions for this use. A PILOT is discretionary and needs a redevelopment area and an urban renewal entity.'],
    ['Sewer and water capacity', 'Request will-serve letters. Older parts of these cities have combined sewers, which can add stormwater storage cost.'],
  ];
  if (['kearny', 'secaucus', 'north-bergen', 'jersey-city'].includes(municipality.id)) {
    items.splice(1, 0, ['Meadowlands jurisdiction', 'Check whether the lot is in the Hackensack Meadowlands District. If it is, NJSEA is the zoning authority, not the municipality.']);
  }
  if (['hoboken', 'jersey-city', 'weehawken', 'bayonne', 'west-new-york', 'north-bergen', 'guttenberg', 'harrison', 'newark', 'kearny', 'east-newark'].includes(municipality.id)) {
    items.push(['Waterfront', 'Near tidal water, check for a tidelands claim, a waterfront development permit and the public walkway requirement.']);
  }
  if (['newark', 'harrison', 'kearny'].includes(municipality.id)) items.push(['Airport height', 'Run the FAA notice criteria tool before fixing a tower height near Newark Liberty.']);
  if (newZone) items.push(['Opportunity Zone', 'The point is in a tract designated from January 1, 2027. Confirm the tract number for every lot, then have tax counsel check the fund structure and timing.']);
  else if (opportunityZone) items.push(['Opportunity Zone', 'The point is in a 2018 zone that was not designated again. The law runs those zones through 2028, but under IRS Notice 2026-40 property bought after December 31, 2026 generally does not qualify unless a transition exception applies. Ask tax counsel before relying on it.']);
  if (stations[0]?.meters <= 805) items.push(['Rail adjacency', 'If the lot adjoins a rail right of way, expect railroad review, access agreements and vibration limits.']);
  return items.map(([title, text]) => ({ title, text }));
}

/** Screening result for a [longitude, latitude] point, or { covered: false } outside the 13 municipalities. */
export function screenSite(point, { regional, oz = null, uez = null, register = [] }) {
  const area = featureAt(regional.areas, point);
  const municipality = area ? regional.municipalities.find((item) => item.id === area.properties.id) : null;
  const stations = nearestStations(regional.stations, point);
  if (!municipality) return { covered: false, point, stations };
  // A Newark project can hold several ordinances; keep the newest one so each project counts once.
  const projects = new Map();
  for (const row of register) {
    if (!row.projectId || !Array.isArray(row.coordinates)) continue;
    const kept = projects.get(row.projectId);
    if (!kept || (row.adopted ?? '') > (kept.adopted ?? '')) projects.set(row.projectId, row);
  }
  const abatements = [...projects.values()].map((row) => ({ ...row, meters: distanceMeters(point, row.coordinates) }))
    .filter((row) => row.meters <= METERS_PER_MILE / 2).sort((a, b) => a.meters - b.meters);
  const pipeline = regional.pipeline.map((item) => ({ ...item, meters: distanceMeters(point, [item.longitude, item.latitude]) }))
    .filter((item) => item.meters <= PIPELINE_MILES * METERS_PER_MILE).sort((a, b) => a.meters - b.meters);
  const live = pipeline.filter((item) => ['proposed', 'approved', 'under_construction'].includes(item.status));
  // The supplied zone polygons cover Newark only, so elsewhere the answer is unknown rather than no.
  const zonesCovered = municipality.id === 'newark';
  const opportunityZone = zonesCovered && oz?.features?.length ? Boolean(featureAt(oz, point)) : null;
  const newZone = featureAt(regional.opportunityZones, point)?.properties ?? null;
  return {
    covered: true, point, municipality, stations,
    opportunityZone, newZone,
    uez: zonesCovered && uez?.features?.length ? Boolean(featureAt(uez, point)) : null,
    abatements: municipality.id === 'newark' ? { count: abatements.length, medianTerm: median(abatements.map((row) => row.termYears).filter(Number.isFinite)),
      units: abatements.reduce((sum, row) => sum + (row.projectUnits ?? 0), 0), closest: abatements.slice(0, 5) } : null,
    pipeline: { all: pipeline, liveUnits: live.reduce((sum, item) => sum + (item.units ?? 0), 0), liveCount: live.length },
    diligence: diligence({ municipality, opportunityZone, newZone, stations }),
  };
}

/** One comparison row per municipality. */
export function municipalityRows(regional) {
  return regional.municipalities.map((item) => {
    const own = regional.pipeline.filter((project) => project.municipality === item.id);
    const live = own.filter((project) => ['proposed', 'approved', 'under_construction'].includes(project.status));
    const rail = regional.stations.filter((feature) => feature.properties.municipality === item.id && feature.properties.mode !== 'ferry');
    return { id: item.id, name: item.name, county: item.county, generalRate: item.tax.general_per_100, effectiveRate: item.tax.effective_per_100,
      taxPerMillion: item.tax.effective_per_100 * 10000, inclusionary: item.inclusionary,
      path: rail.filter((feature) => feature.properties.mode === 'path').length,
      newZones: regional.opportunityZones.features.filter(({ properties }) => properties.municipality === item.id).length,
      rail: rail.length, pipelineProjects: live.length, pipelineUnits: live.reduce((sum, project) => sum + (project.units ?? 0), 0), profile: item };
  });
}
