// Pure builders that turn confirmed Legistar ordinances (plus parcel/geocoder lookups) into catalog rows
// matching the projects, pilot-agreements and pilot import schemas in src/core/data/imports.js.

export const PROJECT_HEADERS = ['project_id', 'name', 'municipality', 'address', 'longitude', 'latitude', 'status', 'status_as_of',
  'source_url', 'project_type', 'units', 'gross_sqft', 'stories', 'approval_date', 'start_date', 'completion_date', 'developer',
  'description', 'permit_no'];
export const AGREEMENT_HEADERS = ['agreement_id', 'municipality', 'program_type', 'status', 'status_as_of', 'source_url', 'ordinance_id',
  'project_id', 'address', 'effective_date', 'expiration_date', 'notes'];

export const legistarMatterUrl = (matterId) => `https://webapi.legistar.com/v1/newark/matters/${matterId}`;

/** Final passage = the latest passing adoption action that is not a first-reading action. */
export function finalPassage(histories) {
  const passing = (Array.isArray(histories) ? histories : []).filter((entry) => entry?.MatterHistoryPassedFlag === 1 &&
    /\badopt/i.test(entry.MatterHistoryActionName ?? '') && !/first reading/i.test(entry.MatterHistoryActionName ?? '') &&
    /^\d{4}-\d{2}-\d{2}/.test(entry.MatterHistoryActionDate ?? ''));
  passing.sort((a, b) => String(a.MatterHistoryActionDate).localeCompare(String(b.MatterHistoryActionDate)));
  const last = passing.at(-1);
  return last ? {
    historyId: last.MatterHistoryId, date: last.MatterHistoryActionDate.slice(0, 10), action: last.MatterHistoryActionName,
    body: last.MatterHistoryActionBodyName ?? null, result: last.MatterHistoryPassedFlagName ?? null,
  } : null;
}

export const normalizeEntity = (name) => String(name ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ')
  .replace(/\b(L ?L ?C|L ?P|L ?L ?P|INC|CO|COMPANY|CORP|CORPORATION)\b/g, ' ').replace(/\s+/g, ' ').trim();

const STREET_SUFFIXES = { STREET: 'st', ST: 'st', AVENUE: 'ave', AVE: 'ave', BOULEVARD: 'blvd', BLVD: 'blvd', PLACE: 'pl', ROAD: 'rd',
  HIGHWAY: 'hwy', TERRACE: 'ter', COURT: 'ct', DRIVE: 'dr', PARKWAY: 'pkwy', LANE: 'ln' };
const DIRECTIONS = { SOUTH: 's', NORTH: 'n', EAST: 'e', WEST: 'w' };
const HOUSE_NUMBERS = /^((?:\d+[A-Z]?(?:-\d+[A-Z]?)?\s+)+)(.*)$/i;

/**
 * "763 and 765-767 South Orange Avenue, …" -> "nwk-763-767-s-orange-ave": the first street named, with the first
 * and last house number given for it. Only the street's final word and a leading direction are abbreviated.
 */
export function slugFromAddress(address) {
  const parts = String(address ?? '').replace(/\([^)]*\)/g, ' ').split(/,|\s(?:and|&)\s/i).map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const numbers = [];
  let street = null;
  for (const part of parts) {
    const match = part.match(HOUSE_NUMBERS) ?? (/^\d+[A-Z]?(?:-\d+[A-Z]?)?$/i.test(part) ? [part, `${part} `, ''] : null);
    if (!match) break;
    numbers.push(...match[1].trim().split(/\s+/));
    if (match[2]) { street = match[2]; break; }
  }
  if (!street || !numbers.length) return null;
  const words = street.replace(/[.']/g, '').split(/\s+/);
  const slugWords = words.map((word, index) => {
    const upper = word.toUpperCase();
    if (index === words.length - 1 && STREET_SUFFIXES[upper]) return STREET_SUFFIXES[upper];
    if (index === 0 && words.length > 2 && DIRECTIONS[upper]) return DIRECTIONS[upper];
    return upper === 'MOUNT' ? 'mt' : word.toLowerCase();
  });
  const start = numbers[0].split('-')[0];
  const end = numbers.at(-1).split('-').at(-1);
  const slug = [start === end ? start : `${start}-${end}`, ...slugWords].join('-').toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return `nwk-${slug}`;
}

const TYPE_LABEL = { housing: 'residential project', 'mixed use': 'mixed-use project', industrial: 'industrial project',
  hotel: 'hotel project', commercial: 'commercial project' };

export function csvCell(value) {
  if (value == null) return '';
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
export const csvLine = (headers, row) => headers.map((header) => csvCell(row[header])).join(',');

const taxMap = (parcels) => parcels.map(({ block, lot }) => `Block ${block} Lot ${lot}`).join('; ');

/** Area-weighted planar centroid of Polygon/MultiPolygon features; adequate at parcel scale. */
export function centroid(features) {
  let area = 0; let x = 0; let y = 0;
  for (const feature of features) {
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    for (const polygon of polygons) polygon.forEach((ring, ringIndex) => {
      const sign = ringIndex === 0 ? 1 : -1;
      for (let index = 0; index < ring.length - 1; index += 1) {
        const [x0, y0] = ring[index]; const [x1, y1] = ring[index + 1];
        const cross = x0 * y1 - x1 * y0;
        area += sign * cross; x += sign * (x0 + x1) * cross; y += sign * (y0 + y1) * cross;
      }
    });
  }
  if (!area) return null;
  return [Number((x / (3 * area)).toFixed(6)), Number((y / (3 * area)).toFixed(6))];
}

const parcelKey = ({ block, lot }) => `${block}/${lot}`;

/**
 * Groups ordinances into projects: the same developer entity on overlapping lots is one project
 * (for example a re-adopted grant). Each group keeps every ordinance, latest passage last.
 */
export function groupOrdinances(ordinances) {
  const groups = [];
  for (const ordinance of [...ordinances].sort((a, b) => a.passage.date.localeCompare(b.passage.date) || a.file.localeCompare(b.file))) {
    const entity = normalizeEntity(ordinance.parsed.entity);
    const lots = new Set(ordinance.parsed.parcels.map(parcelKey));
    const group = groups.find((candidate) => entity && candidate.entity === entity &&
      [...candidate.lots].some((lot) => lots.has(lot)));
    if (group) {
      group.ordinances.push(ordinance);
      for (const lot of lots) group.lots.add(lot);
    } else groups.push({ entity, lots, ordinances: [ordinance] });
  }
  return groups;
}

/**
 * Assigns project IDs. An ordinance already in the base catalog keeps that catalog's project ID; a group whose
 * developer matches a base project joins it (no new project row); otherwise the ID is an address slug.
 */
export function assignProjectIds(groups, base, addressFor = (ordinance) => ordinance.parsed.address) {
  const used = new Set(base.projectIds);
  for (const group of groups) {
    const known = group.ordinances.map((ordinance) => base.projectByOrdinance.get(ordinance.file)).find((id) => id !== undefined);
    const byDeveloper = base.projectByDeveloper.get(group.entity);
    if (known !== undefined) { group.projectId = known || null; group.baseProject = true; continue; }
    if (byDeveloper) { group.projectId = byDeveloper; group.baseProject = true; continue; }
    const latest = group.ordinances.at(-1);
    let id = slugFromAddress(addressFor(latest)) ?? `nwk-ord-${latest.file}-project`;
    if (used.has(id)) id = `${id}-${latest.file}`;
    used.add(id);
    group.projectId = id;
    group.baseProject = false;
  }
  return groups;
}

const SITE_END = /^(.*?\b(?:Street|Avenue|Boulevard|Blvd|Place|Road|Highway|Terrace|Court|Drive|Parkway|Lane|Village|Broadway|Plaza|St|Ave)\b\.?)/i;

/** The first named site of an address list: "552 and 554-566 South Orange Avenue and 412 Grove Street" -> "552 and 554-566 South Orange Avenue". */
export function shortSite(address) {
  const text = String(address ?? '').trim();
  const match = text.match(SITE_END);
  return match ? match[1].replace(/\.$/, '') : text.split(',')[0].trim();
}

const PARSE_NOTE = 'Fields were parsed automatically from the official ordinance title; a blank field means the title did not state it unambiguously.';

export function projectRow(group, location) {
  const latest = group.ordinances.at(-1);
  const { parsed } = latest;
  const files = group.ordinances.map((ordinance) => `${ordinance.file}, adopted ${ordinance.passage.date}`).join('; ');
  const storyText = parsed.stories ? `${parsed.stories}-story ` : '';
  const label = TYPE_LABEL[parsed.projectType] ?? 'tax abatement project';
  const address = parsed.address ?? location.parcelAddress;
  const short = shortSite(address);
  const description = [
    `Status basis: City Council adopted ${group.ordinances.length > 1 ? 'ordinances' : 'an ordinance'} (Legistar file ${files}) granting a ${parsed.termYears}-year tax abatement for this proposed project.`,
    'Land-use approval and construction progress were not established; approved refers only to the abatement ordinance.',
    parsed.units ? 'Units are proposed values from the ordinance title.' : null,
    `Coordinates: ${location.method}.`,
    PARSE_NOTE,
  ].filter(Boolean).join(' ');
  return {
    project_id: group.projectId,
    name: address ? `${short} ${storyText}${label}${short !== address ? ' (multiple sites)' : ''}` : `${parsed.entity} ${label}`,
    municipality: 'Newark',
    address: `${address}, Newark, NJ`,
    longitude: location.coordinates[0],
    latitude: location.coordinates[1],
    status: 'approved',
    status_as_of: latest.passage.date,
    source_url: legistarMatterUrl(latest.matterId),
    project_type: parsed.projectType,
    units: parsed.units,
    stories: parsed.stories,
    developer: parsed.entity,
    description,
  };
}

export function agreementRow(ordinance, projectId, location) {
  const { parsed, passage } = ordinance;
  const address = parsed.address ?? location?.parcelAddress ?? null;
  const notes = [
    `Legistar file number ${ordinance.file} (final ordinance number is not in the API record); ${parsed.termYears}-year tax abatement granted; final passage ${passage.date} (${passage.action}).`,
    'Whether the financial agreement has been executed or is in effect was not established, so status is unknown.',
    parsed.ward ? `${parsed.ward} Ward.` : null,
    parsed.parcels.length ? `Tax map: ${taxMap(parsed.parcels)}.` : null,
    parsed.formerParcels.length ? `Formerly: ${taxMap(parsed.formerParcels)}.` : null,
    PARSE_NOTE,
  ].filter(Boolean).join(' ');
  return {
    agreement_id: `nwk-ord-${ordinance.file}`,
    municipality: 'Newark',
    program_type: 'tax_abatement',
    status: 'unknown',
    status_as_of: passage.date,
    source_url: legistarMatterUrl(ordinance.matterId),
    ordinance_id: ordinance.file,
    project_id: projectId,
    address: address ? `${address}, Newark, NJ` : null,
    notes,
  };
}

const isoDay = (epochMs) => (Number.isFinite(epochMs) ? new Date(epochMs).toISOString().slice(0, 10) : null);

export function parcelFeatures(ordinance, projectId, parcelMatch) {
  const seen = new Map();
  return parcelMatch.features.map((feature) => {
    const { PAMS_PIN: pin, PCLBLOCK: block, PCLLOT: lot, PROP_LOC: propLoc, PCLLASTUPD: updated, PCLQCODE: qcode } = feature.properties;
    const base = `nwk-ord-${ordinance.file}-b${block}-l${lot}${String(qcode ?? '').trim() ? `-${String(qcode).trim().toLowerCase()}` : ''}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    const lastUpdated = isoDay(updated);
    return {
      type: 'Feature',
      geometry: feature.geometry,
      properties: {
        record_id: count > 1 ? `${base}-${count}` : base,
        agreement_id: `nwk-ord-${ordinance.file}`,
        parcel_id: pin,
        block,
        lot,
        municipality: 'Newark',
        program_type: 'tax_abatement',
        status: 'unknown',
        status_as_of: ordinance.passage.date,
        source_url: legistarMatterUrl(ordinance.matterId),
        ordinance_id: ordinance.file,
        project_id: projectId,
        address: propLoc?.trim() || null,
        notes: `Geometry: NJGIN statewide parcel composite (parcel last updated ${lastUpdated ?? 'unknown'}), matched by block/lot${parcelMatch.former ? ' to a predecessor lot the ordinance names as former' : ''}. Status unknown: ordinance adopted ${ordinance.passage.date}; execution/effectiveness of the agreement not established.`,
      },
    };
  });
}
