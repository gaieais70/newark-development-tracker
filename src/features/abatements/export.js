import { csvRows } from '../../shared/csv.js';
import { ABATEMENT_NOTE, AFFORDABLE_NOTE, summarizeAbatements } from './summary.js';

const REGISTER_HEADER = ['agreement_id', 'ordinance_id', 'adopted', 'year', 'term_years', 'ward', 'project_id', 'project_name',
  'address', 'project_type', 'stories', 'proposed_units', 'units_counted_in_totals', 'affordability_in_title', 'affordable_units',
  'affordable_units_counted_in_totals', 'affordable_title_phrase', 'in_opportunity_zone', 'opportunity_zone_tract',
  'in_uez', 'longitude', 'latitude', 'source_url', 'exported_at', 'provenance_note'];
const SUMMARY_HEADER = ['breakdown', 'group', 'ordinances', 'projects', 'proposed_units_stated', 'projects_with_units_stated',
  'median_term_years', 'affordable_units_stated', 'projects_with_affordable_stated', 'exported_at', 'provenance_note'];
const PROJECT_HEADER = ['project_id', 'project_name', 'address', 'developer', 'ward', 'project_type', 'stories', 'ordinances',
  'first_adopted', 'latest_adopted', 'latest_ordinance_id', 'latest_term_years', 'proposed_units', 'market_rate_units',
  'affordability_in_title', 'affordable_units', 'affordable_share', 'affordable_title_phrase', 'in_opportunity_zone',
  'opportunity_zone_tract', 'in_uez', 'longitude', 'latitude', 'source_url', 'table_view', 'exported_at', 'provenance_note'];

const MIME = 'text/csv;charset=utf-8';
const NOTE = `${ABATEMENT_NOTE} ${AFFORDABLE_NOTE}`;
const flag = (value) => (value == null ? '' : value ? 'yes' : 'no');
const stamp = (exportedAt) => (typeof exportedAt === 'string' && !Number.isNaN(Date.parse(exportedAt)) ? exportedAt : '');
const numeric = (header, names) => names.map((name) => header.indexOf(name));

/** One row per adopted ordinance, joined to its project, affordable-unit reading, and incentive-zone flags. */
export function createAbatementRegisterCsv(register, { exportedAt = null } = {}) {
  if (!Array.isArray(register) || !register.length) return { ok: false, error: 'No tax abatement ordinances are loaded.' };
  const at = stamp(exportedAt);
  const rows = [REGISTER_HEADER, ...register.map((row) => [
    row.agreementId, row.ordinanceId, row.adopted, row.year, row.termYears, row.ward, row.projectId, row.projectName,
    row.address, row.projectType, row.stories, row.units, row.projectUnits, row.affordability, row.affordableUnits,
    row.projectAffordableUnits, row.affordablePhrase, flag(row.inOpportunityZone), row.opportunityZoneTract,
    flag(row.inUez), row.coordinates?.[0] ?? null, row.coordinates?.[1] ?? null, row.sourceUrl, at, NOTE,
  ])];
  return {
    ok: true,
    body: `${csvRows(rows, numeric(REGISTER_HEADER, ['year', 'term_years', 'stories', 'proposed_units', 'units_counted_in_totals',
      'affordable_units', 'affordable_units_counted_in_totals', 'longitude', 'latitude']))}\r\n`,
    mime: MIME,
    filename: 'newark-tax-abatement-register.csv',
    count: register.length,
  };
}

/** Totals and every breakdown shown in the panel, one row per group. */
export function createAbatementSummaryCsv(register, { exportedAt = null } = {}) {
  if (!Array.isArray(register) || !register.length) return { ok: false, error: 'No tax abatement ordinances are loaded.' };
  const at = stamp(exportedAt);
  const summary = summarizeAbatements(register);
  const rows = [SUMMARY_HEADER, ['total', 'All ordinances', summary.agreements, summary.projects, summary.units,
    summary.projectsWithUnits, summary.medianTerm, summary.affordableUnits, summary.projectsWithAffordable, at, NOTE]];
  for (const [breakdown, groups] of [['ward', summary.byWard], ['adoption_year', summary.byYear], ['term', summary.byTerm], ['project_type', summary.byType]]) {
    for (const group of groups) {
      rows.push([breakdown, group.key, group.agreements, group.projects, group.units, group.projectsWithUnits, group.medianTerm,
        group.affordable, group.projectsWithAffordable, at, NOTE]);
    }
  }
  return {
    ok: true,
    body: `${csvRows(rows, [2, 3, 4, 5, 6, 7, 8])}\r\n`,
    mime: MIME,
    filename: 'newark-tax-abatement-summary.csv',
    count: rows.length - 1,
  };
}

/** The project table exactly as filtered and sorted on screen; `view` describes that filter and sort. */
export function createAbatementProjectsCsv(rows, { exportedAt = null, view = '' } = {}) {
  if (!Array.isArray(rows) || !rows.length) return { ok: false, error: 'No projects match the table filters.' };
  const at = stamp(exportedAt);
  const body = [PROJECT_HEADER, ...rows.map((row) => [
    row.projectId, row.name, row.address, row.developer, row.ward, row.type, row.stories, row.ordinances,
    row.firstAdopted, row.latestAdopted, row.latestOrdinance, row.termYears, row.units, row.marketRateUnits,
    row.affordability, row.affordableUnits, row.affordableShare == null ? null : Math.round(row.affordableShare * 1000) / 1000,
    row.affordablePhrase, flag(row.inOpportunityZone), row.opportunityZoneTract, flag(row.inUez),
    row.coordinates?.[0] ?? null, row.coordinates?.[1] ?? null, row.sourceUrl, view, at, NOTE,
  ])];
  return {
    ok: true,
    body: `${csvRows(body, numeric(PROJECT_HEADER, ['stories', 'ordinances', 'latest_term_years', 'proposed_units', 'market_rate_units',
      'affordable_units', 'affordable_share', 'longitude', 'latitude']))}\r\n`,
    mime: MIME,
    filename: 'newark-tax-abatement-projects.csv',
    count: rows.length,
  };
}
