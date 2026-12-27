// Loads and validates the housing policy files, and derives the figures the policy view compares.

const FILES = { municipalities: 'municipalities.json', migration: 'migration.json', actions: 'actions.json', areas: 'areas.geojson' };
export const LEVELS = Object.freeze({ federal: 'Federal', state: 'State', local: 'Local' });
export const STATUSES = Object.freeze({ in_force: 'In force', enacted: 'Passed', adopted: 'Adopted', pending: 'Pending', rejected: 'Rejected' });
export const TOPICS = Object.freeze({ rent_control: 'Rent control', rent_setting: 'Rent-setting software', affordable_obligation: 'Affordable housing obligations', inclusionary: 'Affordable set-asides',
  zoning_reform: 'Zoning reform', investor_limits: 'Limits on investors', incentives: 'Incentives', transaction_tax: 'Transfer taxes' });
export const POPULOUS = 40000;
const RATE_YEARS = 5;

const check = (condition, message) => { if (!condition) throw new Error(message); };
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && !Number.isNaN(Date.parse(value));
const optional = (value, test) => value == null || test(value);
const BASES = new Set(['official', 'legal', 'press', 'third-party']);

/** Census fills in permits a town did not report. Below half reported, the figure is mostly that estimate. */
export const mostlyEstimated = ({ units, reported }) => units > 0 && reported < units / 2;

function describe(town, years, actions) {
  const recent = years.slice(-RATE_YEARS).map((year) => town.permits[year]);
  const total = recent.reduce((sum, year) => ({ units: sum.units + year.units, multifamily: sum.multifamily + year.multifamily, reported: sum.reported + year.reported }), { units: 0, multifamily: 0, reported: 0 });
  const local = actions.filter((action) => action.towns.includes(town.id));
  const newer = local.find((action) => action.rent_cap && action.status === 'adopted') ?? null;
  const { status, cap, max_pct: maxPct } = town.rent_control;
  return { ...town, actions: local, recent: total, permitRate: town.acs.population ? total.units / town.acs.population * 1000 : null, estimated: mostlyEstimated(total),
    cap: { status, summary: newer?.rent_cap.summary ?? cap ?? null, maxPct: newer?.rent_cap.max_pct ?? maxPct ?? null, newer } };
}

export function validatePolicy({ municipalities: raw, migration, actions: log, areas }) {
  const years = raw?.permit_years;
  check(Array.isArray(years) && years.length >= RATE_YEARS && raw.municipalities?.length > 0, 'municipal policy records are missing');
  const ids = new Set(raw.municipalities.map((town) => town.id));
  check(ids.size === raw.municipalities.length, 'a municipality repeats');
  for (const town of raw.municipalities) {
    check(/^34\d{8}$/.test(town.id) && town.name && town.county && count(town.population_2020), `municipality ${town.id} is incomplete`);
    check(['ordinance', 'mobile_homes', 'none'].includes(town.rent_control?.status), `${town.name}: unknown rent control status`);
    check(count(town.obligation?.present_need) && count(town.obligation.prospective_need) && typeof town.obligation.urban_aid === 'boolean', `${town.name}: obligation is invalid`);
    for (const key of [...years, 'ytd']) {
      const year = town.permits?.[key];
      check(year && count(year.units) && count(year.multifamily) && count(year.reported) && year.multifamily <= year.units && year.reported <= year.units, `${town.name}: ${key} permits are invalid`);
    }
  }
  check(areas?.features?.length === ids.size && areas.features.every(({ properties, geometry }) => ids.has(properties.id) && /Polygon$/.test(geometry?.type)), 'the outlines and municipalities do not match');
  check(isDate(log?.reviewed_on) && log.actions?.length > 0, 'policy actions are missing');
  const actionIds = new Set();
  for (const action of log.actions) {
    check(action.id && !actionIds.has(action.id), `policy action ${action.id} repeats`);
    actionIds.add(action.id);
    check(Object.hasOwn(LEVELS, action.level) && Object.hasOwn(STATUSES, action.status) && action.topics.length && action.topics.every((topic) => Object.hasOwn(TOPICS, topic)), `${action.id}: level, status, or topic is unknown`);
    check(action.title && action.effect && optional(action.date, isDate) && optional(action.effective, isDate), `${action.id}: text or date is invalid`);
    check(action.towns.every((id) => ids.has(id)) && (action.level === 'local') === (action.towns.length > 0), `${action.id}: towns do not match its level`);
    check(action.sources?.length && action.sources.every((source) => source.name && /^https:\/\//.test(source.url) && BASES.has(source.basis)), `${action.id}: needs a source`);
  }
  check((log.deadlines ?? []).every((item) => isDate(item.date) && item.title && actionIds.has(item.action)), 'a deadline is invalid');
  const latest = migration?.years?.at(-1);
  check(latest && migration.counties?.some((county) => county.covered) && migration.counties.every((county) => county.county), 'migration records are missing');
  return { towns: raw.municipalities.map((town) => describe(town, years, log.actions)), permitYears: years, permitsThrough: raw.permits_through, retrievedOn: raw.retrieved_on,
    migration, latestMove: latest, actions: log.actions, deadlines: log.deadlines ?? [], actionsNote: log.note, reviewedOn: log.reviewed_on, areas };
}

export async function loadPolicy({ fetchImpl = fetch, baseUrl = import.meta.env?.BASE_URL ?? '/' } = {}) {
  const base = String(baseUrl ?? '/').replace(/\/?$/, '/');
  const entries = await Promise.all(Object.entries(FILES).map(async ([key, name]) => {
    const response = await fetchImpl(`${base}data/policy/${name}`);
    if (!response?.ok) throw new Error(`${name}: HTTP ${response?.status ?? 'request failed'}`);
    return [key, await response.json()];
  }));
  return validatePolicy(Object.fromEntries(entries));
}

/** Dates still ahead of `today` (YYYY-MM-DD), soonest first. */
export function upcoming(policy, today) {
  return [...policy.actions.filter((action) => action.effective && action.status !== 'pending').map((action) => ({ date: action.effective, title: action.title, kind: 'Takes effect', action: action.id })),
    ...policy.deadlines.map((item) => ({ ...item, kind: 'Deadline' }))].filter((item) => item.date > today).sort((a, b) => a.date.localeCompare(b.date));
}

/** A law that has passed is in force once its effective date arrives. */
export function currentStatus(action, today) {
  if (action.status === 'enacted') return action.effective && action.effective > today ? 'enacted' : 'in_force';
  return action.status;
}

export const daysUntil = (date, today) => Math.round((Date.parse(date) - Date.parse(today)) / 86400000);

export function filterTowns(towns, { county = '', size = 'populous', rent = '' } = {}) {
  return towns.filter((town) => (!county || town.county === county) && (size !== 'populous' || town.population_2020 >= POPULOUS)
    && (!rent || (rent === 'none' ? town.rent_control.status !== 'ordinance' : town.rent_control.status === 'ordinance')));
}

export function countyMoves(policy) {
  const [first, last] = [policy.migration.years[0], policy.latestMove];
  return policy.migration.counties.filter((item) => item.years[last] && item.years[first]).map((item) => {
    const now = item.years[last];
    return { county: item.county, covered: item.covered, arrivals: now.in, departures: now.out, net: now.in - now.out, change: now.in / item.years[first].in - 1,
      income: now.in_returns ? now.in_agi_thousands * 1000 / now.in_returns : null, years: item.years };
  });
}
