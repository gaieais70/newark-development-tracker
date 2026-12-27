// Residential and mixed-use feasibility model: zoning envelope -> program -> income -> cost -> returns,
// with conventional property tax compared with a New Jersey long term tax exemption (PILOT).
// Pure functions only. Every market input is the user's assumption; nothing here is market data.

export const PARKING_SQFT_PER_SPACE = 350;
export const SQFT_PER_ACRE = 43560;
const AVERAGE_DRAW = 0.55; // share of the construction loan outstanding on average

/** Input definitions drive the form, validation, and export. `source` says where the starting value comes from. */
export const INPUTS = Object.freeze([
  { key: 'lotSqft', group: 'Site and envelope', label: 'Lot area', unit: 'sq ft', min: 500, max: 5000000, step: 500, value: 25000 },
  { key: 'coveragePct', group: 'Site and envelope', label: 'Lot coverage', unit: '%', min: 5, max: 100, step: 1, value: 80 },
  { key: 'stories', group: 'Site and envelope', label: 'Stories', unit: '', min: 1, max: 100, step: 1, value: 6 },
  { key: 'farCap', group: 'Site and envelope', label: 'FAR limit', unit: '0 = none', min: 0, max: 60, step: 0.1, value: 0 },
  { key: 'densityCap', group: 'Site and envelope', label: 'Density limit', unit: 'units/acre, 0 = none', min: 0, max: 2000, step: 1, value: 0 },
  { key: 'efficiencyPct', group: 'Program', label: 'Building efficiency', unit: '%', min: 50, max: 95, step: 1, value: 82 },
  { key: 'avgUnitSqft', group: 'Program', label: 'Average unit', unit: 'sq ft', min: 250, max: 3000, step: 10, value: 750 },
  { key: 'retailSqft', group: 'Program', label: 'Retail area', unit: 'sq ft', min: 0, max: 500000, step: 100, value: 0 },
  { key: 'parkingRatio', group: 'Program', label: 'Parking', unit: 'spaces/unit', min: 0, max: 3, step: 0.05, value: 0.5 },
  { key: 'affordablePct', group: 'Program', label: 'Affordable set-aside', unit: '% of units', min: 0, max: 100, step: 1, value: 0 },
  { key: 'affordableThreshold', group: 'Program', label: 'Set-aside applies from', unit: 'units', min: 0, max: 500, step: 1, value: 0 },
  { key: 'rentPsf', group: 'Income', label: 'Market rent', unit: '$/sq ft/month', min: 0.5, max: 15, step: 0.05, value: 3.6, hint: 'Placeholder. Use comparable new buildings.' },
  { key: 'affordableRent', group: 'Income', label: 'Average affordable rent', unit: '$/unit/month', min: 0, max: 5000, step: 25, value: 1400 },
  { key: 'retailRent', group: 'Income', label: 'Retail rent (net)', unit: '$/sq ft/year', min: 0, max: 300, step: 1, value: 30 },
  { key: 'parkingRent', group: 'Income', label: 'Parking income', unit: '$/space/month', min: 0, max: 1000, step: 5, value: 150 },
  { key: 'vacancyPct', group: 'Income', label: 'Vacancy and credit loss', unit: '%', min: 0, max: 50, step: 0.5, value: 5 },
  { key: 'opexPerUnit', group: 'Income', label: 'Operating cost before tax', unit: '$/unit/year', min: 0, max: 30000, step: 100, value: 7500 },
  { key: 'landCost', group: 'Cost and capital', label: 'Land price', unit: '$', min: 0, max: 1000000000, step: 50000, value: 4000000 },
  { key: 'hardPsf', group: 'Cost and capital', label: 'Hard cost', unit: '$/gross sq ft', min: 50, max: 1500, step: 5, value: 300, hint: 'Placeholder. Use a contractor\'s figure.' },
  { key: 'parkingCost', group: 'Cost and capital', label: 'Parking cost', unit: '$/space', min: 0, max: 200000, step: 1000, value: 40000 },
  { key: 'softPct', group: 'Cost and capital', label: 'Soft cost', unit: '% of hard', min: 0, max: 80, step: 1, value: 20 },
  { key: 'contingencyPct', group: 'Cost and capital', label: 'Contingency', unit: '% of hard', min: 0, max: 40, step: 0.5, value: 5 },
  { key: 'ltcPct', group: 'Cost and capital', label: 'Construction loan', unit: '% of cost', min: 0, max: 90, step: 1, value: 60 },
  { key: 'loanRatePct', group: 'Cost and capital', label: 'Loan rate', unit: '%', min: 0, max: 20, step: 0.05, value: 7 },
  { key: 'buildMonths', group: 'Cost and capital', label: 'Construction and lease-up', unit: 'months', min: 6, max: 84, step: 1, value: 30 },
  { key: 'targetYieldPct', group: 'Cost and capital', label: 'Target yield on cost', unit: '%', min: 1, max: 20, step: 0.05, value: 6.5 },
  { key: 'exitCapPct', group: 'Cost and capital', label: 'Exit cap rate', unit: '%', min: 2, max: 15, step: 0.05, value: 6, hint: 'Brokers reported about 6% for northern New Jersey apartments in early 2026.' },
  { key: 'effectiveTaxPct', group: 'Property tax', label: 'Effective tax rate', unit: '% of market value', min: 0.1, max: 10, step: 0.001, value: 1.845 },
  { key: 'priorTaxes', group: 'Property tax', label: 'Current taxes on the site', unit: '$/year', min: 0, max: 50000000, step: 1000, value: 50000 },
  { key: 'pilotPct', group: 'Property tax', label: 'PILOT service charge', unit: '% of gross revenue', min: 1, max: 20, step: 0.25, value: 10 },
  { key: 'pilotTerm', group: 'Property tax', label: 'PILOT term', unit: 'years', min: 10, max: 30, step: 1, value: 25 },
  { key: 'growthPct', group: 'Property tax', label: 'Income and tax growth', unit: '%/year', min: 0, max: 10, step: 0.1, value: 2.5 },
  { key: 'discountPct', group: 'Property tax', label: 'Discount rate for tax savings', unit: '%', min: 1, max: 25, step: 0.1, value: 8 },
]);

export const PARKING_TYPES = Object.freeze({
  podium: 'Inside the building (uses floor area)',
  below: 'Below grade or off site',
  surface: 'Surface lot',
});

export function defaultInputs() {
  return { ...Object.fromEntries(INPUTS.map((input) => [input.key, input.value])), parkingType: 'podium' };
}

/** Returns { ok, values, errors } with numeric values, rejecting blanks and anything out of range. */
export function validateInputs(raw) {
  const values = {};
  const errors = {};
  for (const { key, label, min, max } of INPUTS) {
    const text = raw?.[key];
    const value = typeof text === 'number' ? text : String(text ?? '').trim() === '' ? NaN : Number(text);
    if (!Number.isFinite(value)) errors[key] = `${label}: enter a number.`;
    else if (value < min || value > max) errors[key] = `${label}: use ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}.`;
    else values[key] = value;
  }
  values.parkingType = Object.hasOwn(PARKING_TYPES, raw?.parkingType) ? raw.parkingType : 'podium';
  return { ok: Object.keys(errors).length === 0, values, errors };
}

/** Units, floor area, and parking that fit the envelope. */
export function buildProgram(v) {
  const footprint = v.lotSqft * v.coveragePct / 100;
  const byHeight = footprint * v.stories;
  const byFar = v.farCap > 0 ? v.lotSqft * v.farCap : Infinity;
  const efficiency = v.efficiencyPct / 100;
  // Podium parking uses building volume, but codes usually leave it out of FAR, so it only competes for height.
  const parkingPerUnit = v.parkingType === 'podium' ? v.parkingRatio * PARKING_SQFT_PER_SPACE : 0;
  const grossPerUnit = v.avgUnitSqft / efficiency;
  const retail = Math.min(v.retailSqft, footprint, byFar);
  const limits = {
    height: (byHeight - retail) / (grossPerUnit + parkingPerUnit),
    FAR: (byFar - retail) / grossPerUnit,
    density: v.densityCap > 0 ? v.lotSqft / SQFT_PER_ACRE * v.densityCap : Infinity,
  };
  const [binding, maximum] = Object.entries(limits).sort((a, b) => a[1] - b[1])[0];
  const units = Math.max(0, Math.floor(maximum + 1e-9));
  const setAside = v.affordablePct > 0 && units > 0 && units >= v.affordableThreshold;
  const affordableUnits = setAside ? Math.min(units, Math.ceil(units * v.affordablePct / 100 - 1e-9)) : 0;
  const parkingSpaces = Math.ceil(units * v.parkingRatio - 1e-9);
  const residentialGross = units * grossPerUnit;
  return {
    footprint, binding, units, affordableUnits, marketUnits: units - affordableUnits, setAside, retail, parkingSpaces,
    residentialGross, rentable: units * v.avgUnitSqft, occupiedGross: residentialGross + retail,
    parkingGross: v.parkingType === 'surface' ? 0 : parkingSpaces * PARKING_SQFT_PER_SPACE,
    far: (residentialGross + retail) / v.lotSqft, unitsPerAcre: units / (v.lotSqft / SQFT_PER_ACRE),
  };
}

/** Splits an exemption term into the five statutory stages: stage one 6-15 years, stages two to four 1-6 years, then a final stage. */
export function phaseSchedule(term) {
  const first = Math.min(15, Math.max(6, term - 4));
  const rest = term - first;
  const later = [0, 0, 0, 0].map((_, index) => Math.floor(rest / 4) + (index >= 4 - rest % 4 ? 1 : 0));
  return [[first, 0], ...later.map((years, index) => [years, [0.2, 0.4, 0.6, 0.8][index]])]
    .filter(([years]) => years > 0).map(([years, taxShare], index) => ({ stage: index + 1, years, taxShare }));
}

/** Yearly conventional tax and service charge over the exemption term, plus total and present-value savings. */
export function pilotSchedule({ conventionalTax, grossRevenue, pilotPct, priorTaxes, term, growthPct, discountPct }) {
  const years = [];
  let year = 0;
  for (const { stage, years: length, taxShare } of phaseSchedule(term)) {
    for (let index = 0; index < length; index += 1) {
      const growth = (1 + growthPct / 100) ** year;
      year += 1;
      const conventional = conventionalTax * growth;
      const charge = Math.max(grossRevenue * growth * pilotPct / 100, taxShare * conventional, priorTaxes);
      const saving = conventional - charge;
      years.push({ year, stage, taxShare, conventional, charge, saving, present: saving / (1 + discountPct / 100) ** year });
    }
  }
  return { years, totalSaving: years.reduce((sum, row) => sum + row.saving, 0), presentSaving: years.reduce((sum, row) => sum + row.present, 0) };
}

function annualDebtService(principal, ratePct, years = 30) {
  const rate = ratePct / 100 / 12;
  if (!principal) return 0;
  return rate === 0 ? principal / years : principal * rate / (1 - (1 + rate) ** (-years * 12)) * 12;
}

function run(v) {
  const program = buildProgram(v);
  const income = {
    market: program.marketUnits * v.avgUnitSqft * v.rentPsf * 12,
    affordable: program.affordableUnits * v.affordableRent * 12,
    retail: program.retail * v.retailRent,
    parking: program.parkingSpaces * v.parkingRent * 12,
  };
  const potential = income.market + income.affordable + income.retail + income.parking;
  const effective = potential * (1 - v.vacancyPct / 100);
  const operating = program.units * v.opexPerUnit;
  const beforeTax = effective - operating;
  const exitCap = v.exitCapPct / 100;
  const taxRate = v.effectiveTaxPct / 100;
  // Assessors value income property on net income before tax with the tax rate loaded into the cap rate.
  const conventionalTax = Math.max(0, beforeTax) / (exitCap + taxRate) * taxRate;
  const pilot = pilotSchedule({ conventionalTax, grossRevenue: effective, pilotPct: v.pilotPct, priorTaxes: v.priorTaxes,
    term: v.pilotTerm, growthPct: v.growthPct, discountPct: v.discountPct });

  const construction = program.occupiedGross * v.hardPsf;
  const parking = program.parkingSpaces * v.parkingCost;
  const hard = construction + parking;
  const soft = hard * v.softPct / 100;
  const contingency = hard * v.contingencyPct / 100;
  const carry = v.ltcPct / 100 * v.loanRatePct / 100 * v.buildMonths / 12 * AVERAGE_DRAW;
  const financing = (v.landCost + hard + soft + contingency) * carry;
  const total = v.landCost + hard + soft + contingency + financing;
  const target = v.targetYieldPct / 100;
  const loan = total * v.ltcPct / 100;
  const debtService = annualDebtService(loan, v.loanRatePct);
  const returns = (tax, addedValue) => {
    const noi = beforeTax - tax;
    const value = Math.max(0, beforeTax - conventionalTax) / exitCap + addedValue;
    return { tax, noi, yieldOnCost: total > 0 ? noi / total : 0, value, profit: value - total,
      margin: total > 0 ? (value - total) / total : 0, residualLand: noi / target / (1 + carry) - hard - soft - contingency,
      debtCoverage: debtService > 0 ? noi / debtService : null };
  };
  return {
    program, income: { ...income, potential, vacancy: potential - effective, effective, operating, beforeTax },
    cost: { land: v.landCost, construction, parking, hard, soft, contingency, financing, total, loan, perUnit: program.units ? total / program.units : null },
    conventional: returns(conventionalTax, 0), pilot: { ...returns(pilot.years[0]?.charge ?? 0, pilot.presentSaving), schedule: pilot },
  };
}

/** Market rent per sq ft at which first-year yield on cost meets the target, under one tax case. */
function breakEvenRent(v, key) {
  const gap = (rentPsf) => run({ ...v, rentPsf })[key].yieldOnCost - v.targetYieldPct / 100;
  let low = 0;
  let high = 60;
  if (gap(high) < 0) return null;
  if (gap(low) >= 0) return 0;
  for (let index = 0; index < 50; index += 1) {
    const middle = (low + high) / 2;
    if (gap(middle) >= 0) high = middle; else low = middle;
  }
  return high;
}

const SENSITIVITY_STEPS = [-10, -5, 0, 5, 10];

function findings(v, result) {
  const list = [];
  const add = (level, text) => list.push({ level, text });
  const { program, conventional, pilot } = result;
  if (!program.units) { add('stop', 'No units fit this envelope.'); return list; }
  if (program.binding !== 'height') add('note', `${program.binding === 'FAR' ? 'The FAR limit' : 'The density limit'}, not height, sets the unit count. Extra stories add nothing without relief from it.`);
  if (program.setAside && v.affordableThreshold > 1 && program.units < v.affordableThreshold * 1.4) {
    add('note', `This is just over the ${v.affordableThreshold}-unit set-aside threshold. Compare it with a ${v.affordableThreshold - 1}-unit scheme.`);
  }
  if (v.stories >= 8) add('note', 'At about 8 stories the top occupied floor usually passes 75 ft, which brings high-rise code requirements. Check that the hard cost reflects them.');
  if (v.parkingType === 'surface' && program.parkingSpaces * PARKING_SQFT_PER_SPACE > v.lotSqft - program.footprint) add('warn', 'Surface parking does not fit on the open part of the lot.');
  if (conventional.noi <= 0) add('stop', 'Net operating income is negative on conventional taxes.');
  const better = Math.max(conventional.yieldOnCost, pilot.yieldOnCost);
  if (better * 100 < v.targetYieldPct) add('warn', 'The target yield is missed under both tax cases.');
  else if (conventional.yieldOnCost * 100 < v.targetYieldPct) add('warn', 'The target yield is met only with a PILOT. Treat the PILOT as a condition of the land contract.');
  if ((conventional.yieldOnCost - v.exitCapPct / 100) < 0.01) add('warn', 'Yield on cost is less than 1 point above the exit cap rate on conventional taxes, which leaves little margin for error.');
  if (conventional.debtCoverage != null && conventional.debtCoverage < 1.2) add('warn', `Debt coverage at the loan rate is ${conventional.debtCoverage.toFixed(2)}x on conventional taxes. Lenders commonly want at least 1.20x.`);
  if (pilot.schedule.presentSaving <= 0) add('note', 'On these inputs a PILOT saves nothing over conventional taxes.');
  return list;
}

/** Full model. `values` must come from validateInputs. */
export function computeFeasibility(values) {
  const result = run(values);
  const yieldAt = (rent, cost) => run({ ...values, rentPsf: values.rentPsf * (1 + rent / 100), hardPsf: values.hardPsf * (1 + cost / 100) }).conventional.yieldOnCost;
  return {
    ...result,
    breakEvenRent: { conventional: breakEvenRent(values, 'conventional'), pilot: breakEvenRent(values, 'pilot') },
    sensitivity: { steps: SENSITIVITY_STEPS, rows: SENSITIVITY_STEPS.map((cost) => ({ cost, yields: SENSITIVITY_STEPS.map((rent) => yieldAt(rent, cost)) })) },
    findings: findings(values, result),
  };
}

/** Starting values a municipality can support with a source: its tax rate and any confirmed set-aside. */
export function municipalityPreset(municipality) {
  if (!municipality) return {};
  const rule = municipality.inclusionary ?? {};
  const confirmed = rule.status === 'mandatory' || rule.status === 'conditional';
  return { effectiveTaxPct: municipality.tax.effective_per_100,
    affordablePct: confirmed ? rule.set_aside_pct : 0, affordableThreshold: confirmed ? rule.threshold_units : 0 };
}
