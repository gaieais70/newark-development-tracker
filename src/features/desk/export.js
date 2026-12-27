import { csvRows } from '../../shared/csv.js';
import { INPUTS, PARKING_TYPES } from './feasibility.js';
import { BASIS_LABELS, REVIEW_LABELS } from './data.js';

const file = (filename, body) => ({ ok: true, filename, mime: 'text/csv;charset=utf-8', body: `\uFEFF${body}\r\n` });

export function feasibilityCsv(values, result, { siteLabel = '', exportedAt }) {
  const rows = [['section', 'item', 'value', 'unit']];
  const add = (section, item, value, unit = '') => rows.push([section, item, value ?? null, unit]);
  for (const input of INPUTS) add('input', input.label, values[input.key], input.unit);
  const { program, income, cost } = result;
  for (const [item, value, unit] of [['Units', program.units, 'units'], ['Affordable units', program.affordableUnits, 'units'],
    ['Residential gross area', program.residentialGross, 'sq ft'], ['Rentable area', program.rentable, 'sq ft'], ['Retail area', program.retail, 'sq ft'],
    ['Parking spaces', program.parkingSpaces, 'spaces'], ['FAR', program.far, 'ratio']]) add('program', item, value, unit);
  for (const [item, value] of [['Potential gross income', income.potential], ['Effective gross income', income.effective], ['Operating cost before tax', income.operating], ['Net income before property tax', income.beforeTax]]) add('income', item, value, '$/year');
  for (const [item, value] of [['Land', cost.land], ['Hard cost', cost.hard], ['Soft cost', cost.soft], ['Contingency', cost.contingency], ['Financing', cost.financing], ['Total development cost', cost.total]]) add('cost', item, value, '$');
  for (const [key, label] of [['conventional', 'conventional tax'], ['pilot', 'PILOT']]) {
    const c = result[key];
    add(label, 'First-year property tax or service charge', c.tax, '$/year'); add(label, 'Net operating income', c.noi, '$/year');
    add(label, 'Yield on cost', c.yieldOnCost, 'ratio'); add(label, 'Value', c.value, '$'); add(label, 'Profit', c.profit, '$');
    add(label, 'Residual land value at target yield', c.residualLand, '$'); add(label, 'Debt coverage', c.debtCoverage, 'ratio');
    add(label, 'Break-even market rent', result.breakEvenRent[key], '$/sq ft/month');
  }
  for (const year of result.pilot.schedule.years) {
    add('PILOT schedule', `Year ${year.year} (stage ${year.stage}) conventional tax`, year.conventional, '$');
    add('PILOT schedule', `Year ${year.year} (stage ${year.stage}) service charge`, year.charge, '$');
  }
  const body = [csvRows(rows, [2]), csvRows([['note', 'Parking', PARKING_TYPES[values.parkingType], ''], ['note', 'Site', siteLabel, ''], ['note', 'Exported', exportedAt, ''],
    ['note', 'Limits', 'Screening model. All market inputs are user assumptions. Not an appraisal, zoning opinion, or tax advice.', '']])].join('\r\n');
  return file('feasibility-model.csv', body);
}

export function municipalitiesCsv(rows, { exportedAt, checkedOn }) {
  return file('municipality-comparison.csv', csvRows([
    ['municipality', 'county', 'general_tax_rate_2025_per_100', 'effective_tax_rate_2025_per_100', 'tax_per_1m_market_value', 'set_aside_status', 'set_aside_pct', 'set_aside_threshold_units', 'set_aside_review', 'set_aside_note', 'set_aside_source',
      'path_stations', 'rail_stations', 'opportunity_zone_tracts_2027', 'pipeline_projects', 'pipeline_units', 'tax_source', 'checked_on', 'exported_at'],
    ...rows.map((row) => [row.name, row.county, row.generalRate, row.effectiveRate, row.taxPerMillion, row.inclusionary.status, row.inclusionary.set_aside_pct,
      row.inclusionary.threshold_units, row.inclusionary.review, row.inclusionary.note, row.inclusionary.source_url, row.path, row.rail, row.newZones, row.pipelineProjects, row.pipelineUnits, row.profile.tax.source_url, checkedOn, exportedAt]),
  ], [2, 3, 4, 6, 7, 11, 12, 13, 14, 15]));
}

export function pipelineCsv(rows, { exportedAt, checkedOn }) {
  return file('regional-pipeline.csv', csvRows([
    ['project', 'municipality', 'address', 'status', 'units', 'affordable_units', 'stories', 'developer', 'note', 'source_name', 'source_date', 'source_url', 'longitude', 'latitude', 'location_basis', 'checked_on', 'exported_at'],
    ...rows.map((row) => [row.name, row.municipalityName, row.address, row.status, row.units, row.affordable_units, row.stories, row.developer, row.note, row.source_name, row.source_date,
      row.source_url, row.longitude, row.latitude, row.location_basis, checkedOn, exportedAt]),
  ], [4, 5, 6, 12, 13]));
}

export const basisText = (fact) => [REVIEW_LABELS[fact.review], BASIS_LABELS[fact.basis] ?? 'Source', fact.as_of].filter(Boolean).join(', ');

export function findCsv(rows, names, { exportedAt }) {
  return file('site-search.csv', csvRows([
    ['address', 'municipality', 'block', 'lot', 'type', 'lot_sqft', 'assessment', 'rail_walk_minutes', 'nearest_rail', 'opportunity_zone_2027_tract', 'center_in_1pct_floodplain', 'longitude', 'latitude', 'exported_at'],
    ...rows.map((row) => [row.address, names.get(row.town), row.block, row.lot, row.type, row.sqft, row.assessed, row.minutes, row.station, row.zone, row.inFlood == null ? 'not checked' : row.inFlood ? 'yes' : 'no', ...row.point, exportedAt]),
  ], [5, 6, 7, 11, 12]));
}

export function shortlistCsv(items, { exportedAt }) {
  return file('site-shortlist.csv', csvRows([
    ['site', 'municipality', 'lots', 'lot_sqft', 'opportunity_zone_2027', 'fema_flood', 'nearest_station', 'units', 'yield_on_cost', 'yield_on_cost_pilot', 'residual_land_value', 'saved_at', 'exported_at'],
    ...items.map(({ name, town, points, facts, model, savedAt }) => [name, town, points.length, facts.area, facts.zone, facts.flood, facts.station, model?.units, model?.yieldOnCost, model?.pilotYield, model?.residualLand, savedAt, exportedAt]),
  ], [2, 3, 7, 8, 9, 10]));
}
