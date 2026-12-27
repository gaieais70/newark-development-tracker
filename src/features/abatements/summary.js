// Tax abatement pipeline summary for the bundled (or imported) ordinance catalog.
// Every figure is derived from the catalog rows: term and ward come from the agreement notes
// written from the ordinance title, units from the linked project, affordable units from the
// bundled title reading attached to each agreement (`agreement.affordability`). Nothing is estimated.

const WARDS = ['North', 'South', 'East', 'West', 'Central'];
const TERM_BANDS = [
  { label: '6-15 years', min: 6, max: 15 },
  { label: '16-20 years', min: 16, max: 20 },
  { label: '21-25 years', min: 21, max: 25 },
  { label: '26-30 years', min: 26, max: 30 },
  { label: 'Over 30 years', min: 31, max: Infinity },
];

const text = (value) => (value == null ? '' : String(value).trim());
const integer = (value) => {
  const number = Number(text(value));
  return Number.isSafeInteger(number) && number > 0 ? number : null;
};

/** "22-year long term tax abatement granted" -> 22. Only the first stated term is used. */
export function termFromNotes(notes) {
  const match = text(notes).match(/\b(\d{1,2})-year\b/);
  return match ? Number(match[1]) : null;
}

/** The single ward named in the notes, or null when none or several are named. */
export function wardFromNotes(notes) {
  const found = new Set([...text(notes).matchAll(/\b(North|South|East|West|Central) Ward\b/g)].map((match) => match[1]));
  return found.size === 1 ? [...found][0] : null;
}

function ringContains(ring, [x, y]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const polygonContains = (polygon, point) => ringContains(polygon[0], point) && !polygon.slice(1).some((hole) => ringContains(hole, point));

/** True when a WGS84 point falls inside a Polygon or MultiPolygon geometry. */
export function geometryContains(geometry, point) {
  if (!geometry || !Array.isArray(point) || !point.every(Number.isFinite)) return false;
  if (geometry.type === 'Polygon') return polygonContains(geometry.coordinates, point);
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.some((polygon) => polygonContains(polygon, point));
  return false;
}

/** The first feature of a collection whose polygon contains the point. */
export function featureAt(collection, point) {
  return (collection?.features ?? []).find((feature) => geometryContains(feature.geometry, point)) ?? null;
}

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * One row per agreement, joined to its project. `projectUnits` is set only on the latest agreement
 * of each project so that summing it never counts a project twice.
 */
const STATUS_RANK = { stated: 3, mentioned: 2, 'not-mentioned': 1 };

/** The title reading of one agreement; 'not-read' for imported rows or when the bundled readings did not load. */
export function agreementAffordability(agreement) {
  const reading = agreement?.affordability;
  if (!reading || !reading.status) return { status: 'not-read', units: null, phrase: '', marketRateUnits: null };
  return { status: reading.status, units: reading.status === 'stated' ? integer(reading.units) : null, phrase: text(reading.phrase),
    marketRateUnits: integer(reading.marketRateUnits) };
}

export function abatementRegister({ projects = [], agreements = [], oz = null, uez = null } = {}) {
  const projectsById = new Map(projects.map((project) => [text(project.raw?.project_id), project]));
  const latestByProject = new Map();
  const byProject = new Map();
  for (const agreement of agreements) {
    const projectId = text(agreement.raw?.project_id);
    if (!projectId) continue;
    const current = latestByProject.get(projectId);
    if (!current || text(agreement.asOf) > text(current.asOf)) latestByProject.set(projectId, agreement);
    if (!byProject.has(projectId)) byProject.set(projectId, []);
    byProject.get(projectId).push(agreement);
  }
  // Project-level affordability: the newest ordinance that states a count; otherwise the strongest status any ordinance has.
  const projectAffordability = new Map();
  for (const [projectId, list] of byProject) {
    const readings = list.map((agreement) => ({ agreement, reading: agreementAffordability(agreement) }));
    const stated = readings.filter(({ reading }) => reading.status === 'stated')
      .sort((a, b) => text(b.agreement.asOf).localeCompare(text(a.agreement.asOf)))[0];
    const best = readings.reduce((top, item) => ((STATUS_RANK[item.reading.status] ?? 0) > (STATUS_RANK[top.reading.status] ?? 0) ? item : top), readings[0]);
    const dates = list.map((agreement) => text(agreement.asOf)).filter(Boolean).sort();
    projectAffordability.set(projectId, { ...(stated ?? best).reading, ordinances: list.length, firstAdopted: dates[0] ?? null });
  }
  return agreements.map((agreement) => {
    const raw = agreement.raw ?? {};
    const projectId = text(raw.project_id) || null;
    const project = projectId ? projectsById.get(projectId) ?? null : null;
    const point = Array.isArray(project?.coordinates) ? project.coordinates : null;
    const ozFeature = point ? featureAt(oz, point) : null;
    const units = integer(project?.raw?.units);
    const latest = Boolean(project && latestByProject.get(projectId) === agreement);
    const reading = agreementAffordability(agreement);
    const projectReading = latest ? projectAffordability.get(projectId) : null;
    return {
      agreementId: text(raw.agreement_id) || agreement.id,
      ordinanceId: text(raw.ordinance_id) || null,
      adopted: text(agreement.asOf) || null,
      year: /^\d{4}/.test(text(agreement.asOf)) ? Number(text(agreement.asOf).slice(0, 4)) : null,
      termYears: termFromNotes(raw.notes),
      ward: wardFromNotes(raw.notes),
      projectId,
      projectName: project?.title ?? null,
      address: text(raw.address) || text(project?.raw?.address) || null,
      projectType: text(project?.raw?.project_type) || null,
      stories: integer(project?.raw?.stories),
      units,
      projectUnits: latest ? units : null,
      latestForProject: latest,
      developer: text(project?.raw?.developer) || null,
      affordability: reading.status,
      affordableUnits: reading.units,
      affordablePhrase: reading.phrase || null,
      projectAffordability: projectReading?.status ?? null,
      projectAffordableUnits: projectReading?.units ?? null,
      projectAffordablePhrase: projectReading?.phrase || null,
      projectMarketRateUnits: projectReading?.marketRateUnits ?? null,
      // Total for the affordable share: the stated total, or market-rate plus affordable when the title gives both but no total.
      projectShareUnits: latest ? units ?? (projectReading?.marketRateUnits != null && projectReading?.units != null ? projectReading.marketRateUnits + projectReading.units : null) : null,
      projectOrdinances: projectReading?.ordinances ?? null,
      projectFirstAdopted: projectReading?.firstAdopted ?? null,
      opportunityZoneTract: ozFeature ? text(ozFeature.properties?.raw?.GEOID ?? ozFeature.properties?.GEOID ?? ozFeature.raw?.GEOID) || 'yes' : null,
      inOpportunityZone: point ? Boolean(ozFeature) : null,
      inUez: point ? Boolean(featureAt(uez, point)) : null,
      coordinates: point,
      sourceUrl: agreement.sourceUrl ?? null,
    };
  });
}

function bucket(rows, keyOf, keys) {
  const groups = new Map(keys.map((key) => [key, []]));
  for (const row of rows) {
    const key = keyOf(row) ?? 'Not stated';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.entries()].filter(([, members]) => members.length).map(([key, members]) => {
    const projectRows = members.filter((row) => row.latestForProject);
    const stated = projectRows.filter((row) => row.projectUnits != null);
    const affordable = projectRows.filter((row) => row.projectAffordableUnits != null);
    return {
      key,
      agreements: members.length,
      projects: projectRows.length,
      units: stated.reduce((sum, row) => sum + row.projectUnits, 0),
      projectsWithUnits: stated.length,
      affordable: affordable.reduce((sum, row) => sum + row.projectAffordableUnits, 0),
      projectsWithAffordable: affordable.length,
      medianTerm: median(members.map((row) => row.termYears).filter((value) => value != null)),
    };
  });
}

/** Totals and breakdowns by ward, adoption year, term band, project type, and incentive zone. */
export function summarizeAbatements(register) {
  const rows = Array.isArray(register) ? register : [];
  const projectRows = rows.filter((row) => row.latestForProject);
  const stated = projectRows.filter((row) => row.projectUnits != null);
  const dates = rows.map((row) => row.adopted).filter(Boolean).sort();
  const located = projectRows.filter((row) => row.inOpportunityZone != null);
  const years = [...new Set(rows.map((row) => row.year).filter((year) => year != null))].sort((a, b) => a - b);
  const band = (term) => TERM_BANDS.find(({ min, max }) => term >= min && term <= max)?.label ?? null;
  const affordable = projectRows.filter((row) => row.projectAffordableUnits != null);
  // The share uses only projects with a total (stated, or market-rate plus affordable) and an affordable count that fits inside it.
  const both = affordable.filter((row) => row.projectShareUnits != null && row.projectAffordableUnits <= row.projectShareUnits);
  const shareUnits = both.reduce((sum, row) => sum + row.projectShareUnits, 0);
  const shareAffordable = both.reduce((sum, row) => sum + row.projectAffordableUnits, 0);
  const affordabilityCounts = { stated: 0, mentioned: 0, 'not-mentioned': 0, 'title-not-retrieved': 0, 'not-read': 0 };
  for (const row of projectRows) affordabilityCounts[row.projectAffordability ?? 'not-read'] += 1;
  return {
    agreements: rows.length,
    projects: projectRows.length,
    agreementsWithoutProject: rows.filter((row) => !row.projectId || !row.projectName).length,
    units: stated.reduce((sum, row) => sum + row.projectUnits, 0),
    projectsWithUnits: stated.length,
    affordableUnits: affordable.reduce((sum, row) => sum + row.projectAffordableUnits, 0),
    projectsWithAffordable: affordable.length,
    affordableShare: { projects: both.length, units: shareUnits, affordable: shareAffordable, share: shareUnits ? shareAffordable / shareUnits : null },
    affordability: affordabilityCounts,
    medianTerm: median(rows.map((row) => row.termYears).filter((value) => value != null)),
    adoptedFrom: dates[0] ?? null,
    adoptedTo: dates.at(-1) ?? null,
    zones: {
      located: located.length,
      opportunityZone: located.filter((row) => row.inOpportunityZone).length,
      uez: located.filter((row) => row.inUez).length,
      both: located.filter((row) => row.inOpportunityZone && row.inUez).length,
    },
    byWard: bucket(rows, (row) => row.ward, WARDS),
    byYear: bucket(rows, (row) => (row.year == null ? null : String(row.year)), years.map(String)),
    byTerm: bucket(rows, (row) => (row.termYears == null ? null : band(row.termYears)), TERM_BANDS.map(({ label }) => label)),
    byType: bucket(rows, (row) => row.projectType, ['housing', 'mixed use', 'commercial', 'industrial', 'hotel'])
      .sort((a, b) => b.agreements - a.agreements),
  };
}

/** One row per mapped project (its latest ordinance), shaped for the sortable project table and its CSV. */
export function projectRows(register) {
  return (Array.isArray(register) ? register : []).filter((row) => row.latestForProject).map((row) => ({
    id: `project:${row.projectId}`,
    projectId: row.projectId,
    name: row.projectName,
    address: row.address,
    developer: row.developer,
    ward: row.ward,
    type: row.projectType,
    stories: row.stories,
    ordinances: row.projectOrdinances,
    firstAdopted: row.projectFirstAdopted,
    latestAdopted: row.adopted,
    latestOrdinance: row.ordinanceId,
    termYears: row.termYears,
    units: row.projectUnits,
    marketRateUnits: row.projectMarketRateUnits,
    affordability: row.projectAffordability,
    affordableUnits: row.projectAffordableUnits,
    affordableShare: row.projectShareUnits && row.projectAffordableUnits != null && row.projectAffordableUnits <= row.projectShareUnits
      ? row.projectAffordableUnits / row.projectShareUnits : null,
    affordablePhrase: row.projectAffordablePhrase,
    inOpportunityZone: row.inOpportunityZone,
    opportunityZoneTract: row.opportunityZoneTract,
    inUez: row.inUez,
    coordinates: row.coordinates,
    sourceUrl: row.sourceUrl,
  }));
}

export const AFFORDABLE_NOTE = 'Affordable units are the counts an ordinance title labels affordable, income restricted, low or moderate income, or restricted to a stated share of area median income (AMI); ' +
  'for each project the newest ordinance stating a count is used. They are not deed restrictions in an executed agreement or completed units. ' +
  'A title that does not mention affordability is not evidence the project has none. The affordable share uses only projects whose title gives a total (stated, or market-rate plus affordable) and an affordable count.';

export const ABATEMENT_NOTE = 'Counts are adopted City Council tax abatement ordinances, not executed agreements, construction, or completed units. ' +
  'Units are proposed totals from ordinance titles and are summed once per project; projects whose title did not state a total are not counted. ' +
  'Term and ward come from the ordinance title. Opportunity Zone and UEZ flags test the project point against the zone polygons, whose publisher and vintage are not documented.';
