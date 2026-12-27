import { el, money, number, percent } from './dom.js';
import { INPUTS, PARKING_TYPES, computeFeasibility, defaultInputs, validateInputs } from './feasibility.js';

export function mountFeasibilityForm(document, { municipalities, onChange }) {
  const controls = new Map();
  const errors = new Map();
  const town = el(document, 'select', null, { 'data-desk-town': '' }, [el(document, 'option', 'Choose a municipality', { value: '' }),
    ...municipalities.map((item) => el(document, 'option', item.name, { value: item.id }))]);
  const parking = el(document, 'select', null, { 'data-desk-input': 'parkingType' }, Object.entries(PARKING_TYPES).map(([value, label]) => el(document, 'option', label, { value })));
  const form = el(document, 'form', null, { class: 'desk-form', novalidate: true }, [
    el(document, 'label', null, { class: 'desk-field desk-field--wide' }, [el(document, 'span', 'Municipality (sets tax rate and set-aside)'), town])]);
  for (const group of new Set(INPUTS.map((input) => input.group))) {
    const fields = INPUTS.filter((input) => input.group === group).map((input) => {
      const control = el(document, 'input', null, { type: 'number', inputmode: 'decimal', min: input.min, max: input.max, step: 'any', 'data-desk-input': input.key, 'aria-describedby': `desk-error-${input.key}` });
      const error = el(document, 'span', '', { class: 'desk-error', id: `desk-error-${input.key}` });
      controls.set(input.key, control);
      errors.set(input.key, error);
      return el(document, 'label', null, { class: 'desk-field' }, [el(document, 'span', input.unit ? `${input.label} (${input.unit})` : input.label), control, input.hint ? el(document, 'span', input.hint, { class: 'desk-muted' }) : null, error]);
    });
    if (group === 'Program') fields.push(el(document, 'label', null, { class: 'desk-field desk-field--wide' }, [el(document, 'span', 'Parking type'), parking]));
    form.append(el(document, 'fieldset', null, {}, [el(document, 'legend', group), ...fields]));
  }
  const read = () => ({ ...Object.fromEntries([...controls].map(([key, control]) => [key, control.value])), parkingType: parking.value });
  const update = () => {
    const checked = validateInputs(read());
    for (const [key, error] of errors) {
      error.textContent = checked.errors[key] ?? '';
      controls.get(key).setAttribute('aria-invalid', String(Boolean(checked.errors[key])));
    }
    onChange(checked);
  };
  const set = (values) => {
    for (const [key, value] of Object.entries(values)) if (controls.has(key)) controls.get(key).value = String(value);
    if (values.parkingType) parking.value = values.parkingType;
  };
  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('input', update);
  set(defaultInputs());
  return { form, town, set, update };
}

const table = (document, caption, head, rows, className = '') => el(document, 'table', null, { class: `desk-table ${className}` }, [
  el(document, 'caption', caption), el(document, 'thead', null, {}, [el(document, 'tr', null, {}, head.map((text) => el(document, 'th', text, { scope: 'col' })))]),
  el(document, 'tbody', null, {}, rows.map(([label, ...cells]) => el(document, 'tr', null, {}, [el(document, 'th', label, { scope: 'row' }),
    ...cells.map((cell) => (typeof cell === 'object' && cell ? el(document, 'td', cell.text, { 'data-tone': cell.tone }) : el(document, 'td', cell)))])))]);

export function renderFeasibility(document, checked, { baseline = null } = {}) {
  if (!checked.ok) return { result: null, nodes: [el(document, 'p', `Fix ${Object.keys(checked.errors).length} input${Object.keys(checked.errors).length === 1 ? '' : 's'} to see results.`, { class: 'desk-finding', 'data-level': 'warn' })] };
  const values = checked.values;
  const result = computeFeasibility(values);
  const { program, income, cost, conventional: c, pilot: p } = result;
  const target = values.targetYieldPct / 100;
  const headline = (label, main, detail, tone) => el(document, 'div', null, { class: 'desk-headline', 'data-tone': tone }, [el(document, 'dt', label), el(document, 'dd', main), el(document, 'dd', detail, { class: 'desk-muted' })]);
  const compare = (value, format) => (baseline ? `${format(value(baseline))} saved` : null);
  const nodes = [
    el(document, 'dl', null, { class: 'desk-headlines' }, [
      headline('Units', number(program.units), compare((r) => r.program.units, number) ?? `${number(program.affordableUnits)} affordable; ${program.binding} is the limit`),
      headline('Yield on cost, conventional tax', percent(c.yieldOnCost), compare((r) => r.conventional.yieldOnCost, percent) ?? `Target ${percent(target)}`, c.yieldOnCost >= target ? 'good' : 'bad'),
      headline('Yield on cost, with PILOT', percent(p.yieldOnCost), compare((r) => r.pilot.yieldOnCost, percent) ?? 'First year of the exemption', p.yieldOnCost >= target ? 'good' : 'bad'),
      headline('Land value at target yield', money(c.residualLand), compare((r) => r.conventional.residualLand, money) ?? `${money(p.residualLand)} with PILOT; price ${money(values.landCost)}`, c.residualLand >= values.landCost ? 'good' : 'bad'),
    ]),
    el(document, 'ul', null, { class: 'desk-findings' }, result.findings.map((item) => el(document, 'li', item.text, { class: 'desk-finding', 'data-level': item.level }))),
    table(document, 'Tax cases compared', ['', 'Conventional', 'PILOT'], [
      ['Tax or service charge, year 1', money(c.tax), money(p.tax)], ['Net operating income', money(c.noi), money(p.noi)],
      ['Value', money(c.value), money(p.value)], ['Profit', money(c.profit), money(p.profit)], ['Profit on cost', percent(c.margin, 1), percent(p.margin, 1)],
      ['Debt coverage', c.debtCoverage == null ? 'No loan' : `${number(c.debtCoverage, 2)}x`, p.debtCoverage == null ? 'No loan' : `${number(p.debtCoverage, 2)}x`],
      ['Break-even rent ($/sq ft/month)', result.breakEvenRent.conventional == null ? 'Over $60' : `$${number(result.breakEvenRent.conventional, 2)}`, result.breakEvenRent.pilot == null ? 'Over $60' : `$${number(result.breakEvenRent.pilot, 2)}`],
    ]),
    el(document, 'p', `PILOT value adds the present value of tax savings (${money(p.schedule.presentSaving)}) to the conventional value, because a buyer will not capitalize a charge that steps up and expires.`, { class: 'desk-muted' }),
    table(document, 'Yield on cost, conventional tax', ['Hard cost', ...result.sensitivity.steps.map((step) => `Rent ${step > 0 ? '+' : ''}${step}%`)],
      result.sensitivity.rows.map((line) => [`${line.cost > 0 ? '+' : ''}${line.cost}%`, ...line.yields.map((value) => ({ text: percent(value), tone: value >= target ? 'good' : 'bad' }))]), 'desk-table--grid'),
    el(document, 'div', null, { class: 'desk-columns' }, [
      table(document, 'Program', ['', ''], [['Building footprint', `${number(program.footprint)} sq ft`], ['Residential gross area', `${number(program.residentialGross)} sq ft`], ['Rentable area', `${number(program.rentable)} sq ft`],
        ['Retail', `${number(program.retail)} sq ft`], ['Parking', `${number(program.parkingSpaces)} spaces`], ['FAR', number(program.far, 2)], ['Density', `${number(program.unitsPerAcre)} units/acre`]]),
      table(document, 'Income, stabilized year', ['', ''], [['Market rent', money(income.market)], ['Affordable rent', money(income.affordable)], ['Retail and parking', money(income.retail + income.parking)],
        ['Vacancy', money(-income.vacancy)], ['Operating cost', money(-income.operating)], ['Income before property tax', money(income.beforeTax)]]),
      table(document, 'Development cost', ['', ''], [['Land', money(cost.land)], ['Building', money(cost.construction)], ['Parking', money(cost.parking)], ['Soft cost', money(cost.soft)],
        ['Contingency', money(cost.contingency)], ['Financing', money(cost.financing)], ['Total', money(cost.total)], ['Per unit', money(cost.perUnit)]]),
    ]),
    el(document, 'details', null, {}, [el(document, 'summary', 'PILOT schedule by year'), table(document, 'Statutory stages, longest first stage', ['Year', 'Stage', 'Conventional tax', 'Service charge', 'Saving'],
      p.schedule.years.map((year) => [String(year.year), `${year.stage}${year.taxShare ? ` (at least ${year.taxShare * 100}% of tax)` : ''}`, money(year.conventional), money(year.charge), money(year.saving)]))]),
  ];
  return { result, nodes };
}
