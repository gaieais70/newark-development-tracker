import { csvRows } from '../../shared/csv.js';

const file = (filename, rows, numeric) => ({ ok: true, filename, mime: 'text/csv;charset=utf-8', body: `\uFEFF${csvRows(rows, numeric)}\r\n` });

export function townsCsv(towns, policy, exportedAt) {
  const years = policy.permitYears;
  const head = ['census_id', 'municipality', 'type', 'county', 'population_2020', 'rent_control', 'rent_limit_short', 'rent_limit_max_pct', 'rent_limit_newer_than_state_survey', 'rent_control_applies_to', 'rent_limit_state_survey_text', 'rent_control_ordinance',
    'rehabilitation_need_2025_2035', 'new_affordable_need_2025_2035', 'qualified_urban_aid', ...years.map((year) => `units_permitted_${year}`), `units_permitted_2026_through_${policy.permitsThrough}`,
    'units_2021_2025', 'units_2021_2025_reported_by_town', 'units_per_1000_residents_2021_2025', 'median_rent_acs_2020_2024', 'median_rent_moe_90', 'renters_paying_30_pct_or_more', 'renter_share_pct', 'median_household_income', 'median_home_value', 'retrieved_on', 'exported_at'];
  const rows = towns.map((town) => [town.id, town.name, town.type, town.county, town.population_2020, town.rent_control.status, town.cap.summary, town.cap.maxPct, town.cap.newer ? 'yes' : 'no', town.rent_control.applies_to ?? null, town.rent_control.limit ?? null, town.rent_control.ordinance_url ?? null,
    town.obligation.present_need, town.obligation.prospective_need, town.obligation.urban_aid ? 'yes' : 'no', ...years.map((year) => town.permits[year].units), town.permits.ytd.units,
    town.recent.units, town.recent.reported, town.permitRate == null ? null : Number(town.permitRate.toFixed(2)), town.acs.median_rent, town.acs.median_rent_moe, town.acs.burdened_share, town.acs.renter_share, town.acs.median_income, town.acs.median_home_value, policy.retrievedOn, exportedAt]);
  const text = new Set([0, 1, 2, 3, 5, 6, 8, 9, 10, 11, 14, head.length - 2, head.length - 1]);
  return file('housing-policy-by-town.csv', [head, ...rows], head.map((_, index) => index).filter((index) => !text.has(index)));
}

export function actionsCsv(actions, policy, exportedAt) {
  const names = new Map(policy.towns.map((town) => [town.id, town.name]));
  return file('housing-laws-and-votes.csv', [['id', 'level', 'status', 'topics', 'towns', 'title', 'effect', 'last_action_date', 'effective_date', 'effective_date_basis', 'caution', 'sources', 'reviewed_on', 'exported_at'],
    ...actions.map((item) => [item.id, item.level, item.status, item.topics.join('; '), item.towns.map((id) => names.get(id)).join('; '), item.title, item.effect, item.date, item.effective, item.effective_basis ?? null, item.caution ?? null,
      item.sources.map((source) => source.url).join(' '), policy.reviewedOn, exportedAt])], []);
}

export function movesCsv(policy, exportedAt) {
  return file('new-york-moves-by-county.csv', [['county', 'covered_by_town_data', 'filing_years', 'people_from_new_york', 'people_to_new_york', 'net', 'returns_from_new_york', 'income_from_new_york_thousands', 'exported_at'],
    ...policy.migration.counties.flatMap((item) => policy.migration.years.filter((year) => item.years[year]).map((year) => {
      const row = item.years[year];
      return [item.county, item.covered ? 'yes' : 'no', year, row.in, row.out, row.in - row.out, row.in_returns, row.in_agi_thousands, exportedAt];
    }))], [3, 4, 5, 6, 7]);
}
