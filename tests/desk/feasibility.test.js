import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProgram, computeFeasibility, defaultInputs, municipalityPreset, phaseSchedule, pilotSchedule, validateInputs } from '../../src/features/desk/feasibility.js';

const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);
// 10,000 sf footprint x 5 stories, 1,000 gross sf per unit, no parking: 50 units.
const simple = { ...defaultInputs(), lotSqft: 10000, coveragePct: 100, stories: 5, efficiencyPct: 80, avgUnitSqft: 800, parkingRatio: 0, retailSqft: 0 };

test('the envelope sets units by height, FAR, or density, whichever is tightest', () => {
  assert.deepEqual([buildProgram(simple).units, buildProgram(simple).binding], [50, 'height']);
  assert.deepEqual([buildProgram({ ...simple, farCap: 3 }).units, buildProgram({ ...simple, farCap: 3 }).binding], [30, 'FAR']);
  const dense = buildProgram({ ...simple, densityCap: 87.12 }); // 87.12 per acre x 10,000 / 43,560 = 20
  assert.deepEqual([dense.units, dense.binding], [20, 'density']);
});

test('podium parking takes building volume but not FAR; below-grade parking takes neither', () => {
  assert.equal(buildProgram({ ...simple, parkingRatio: 1, parkingType: 'podium' }).units, 37); // 50,000 / 1,350
  assert.equal(buildProgram({ ...simple, parkingRatio: 1, parkingType: 'below' }).units, 50);
  assert.equal(buildProgram({ ...simple, parkingRatio: 1, parkingType: 'podium', farCap: 3 }).units, 30);
});

test('the set-aside rounds up and applies only from its threshold', () => {
  assert.equal(buildProgram({ ...simple, affordablePct: 15, affordableThreshold: 50 }).affordableUnits, 8);
  assert.equal(buildProgram({ ...simple, affordablePct: 20, affordableThreshold: 15 }).affordableUnits, 10);
  assert.equal(buildProgram({ ...simple, affordablePct: 15, affordableThreshold: 51 }).affordableUnits, 0);
});

test('statutory stages fill every allowed term within their limits', () => {
  for (let term = 10; term <= 30; term += 1) {
    const stages = phaseSchedule(term);
    assert.equal(stages.reduce((sum, stage) => sum + stage.years, 0), term);
    assert.deepEqual(stages.map((stage) => stage.taxShare), [0, 0.2, 0.4, 0.6, 0.8]);
    assert.ok(stages[0].years >= 6 && stages[0].years <= 15);
    assert.ok(stages.slice(1, 4).every((stage) => stage.years >= 1 && stage.years <= 6));
  }
});

test('the service charge is the greatest of revenue share, stage share of tax, and prior taxes', () => {
  const base = { conventionalTax: 1000, grossRevenue: 5000, pilotPct: 10, priorTaxes: 0, term: 30, growthPct: 0, discountPct: 8 };
  const years = pilotSchedule(base).years;
  assert.equal(years[0].charge, 500);
  assert.equal(years.at(-1).charge, 800);
  assert.equal(pilotSchedule({ ...base, priorTaxes: 900 }).years[0].charge, 900);
  near(pilotSchedule(base).years[0].present, 500 / 1.08);
});

test('returns match a hand calculation', () => {
  const values = { ...simple, affordablePct: 0, rentPsf: 3, vacancyPct: 0, opexPerUnit: 6000, landCost: 1000000, hardPsf: 200, softPct: 20, contingencyPct: 5,
    ltcPct: 0, exitCapPct: 6, effectiveTaxPct: 2, targetYieldPct: 6 };
  const { income, cost, conventional } = computeFeasibility(values);
  near(income.beforeTax, 50 * 800 * 3 * 12 - 50 * 6000); // 1,140,000
  near(conventional.tax, 1140000 / 0.08 * 0.02); // 285,000
  near(cost.total, 1000000 + 10000000 * 1.25);
  near(conventional.yieldOnCost, 855000 / 13500000);
  near(conventional.value, 855000 / 0.06, 1e-3);
  near(conventional.tax / conventional.value, 0.02); // the loaded cap rate is self-consistent
  near(conventional.residualLand, 855000 / 0.06 - 12500000, 1e-3);
  assert.equal(conventional.debtCoverage, null);
});

test('buying at the residual land value earns exactly the target yield, financing included', () => {
  const values = defaultInputs();
  const { conventional } = computeFeasibility(values);
  const again = computeFeasibility({ ...values, landCost: conventional.residualLand });
  near(again.conventional.yieldOnCost, values.targetYieldPct / 100);
});

test('break-even rent earns the target yield, and the grid centre is the base case', () => {
  const values = defaultInputs();
  const result = computeFeasibility(values);
  for (const key of ['conventional', 'pilot']) near(computeFeasibility({ ...values, rentPsf: result.breakEvenRent[key] })[key].yieldOnCost, 0.065, 1e-6);
  near(result.sensitivity.rows[2].yields[2], result.conventional.yieldOnCost);
  assert.ok(result.sensitivity.rows[0].yields[4] > result.sensitivity.rows[4].yields[0]);
});

test('findings call out empty envelopes and the set-aside cliff', () => {
  const none = computeFeasibility({ ...defaultInputs(), lotSqft: 500, stories: 1 });
  assert.equal(none.findings[0].level, 'stop');
  assert.equal(none.cost.perUnit, null);
  assert.match(computeFeasibility({ ...simple, affordablePct: 10, affordableThreshold: 45 }).findings.map((item) => item.text).join(' '), /44-unit scheme/);
});

test('validation rejects blanks and out-of-range inputs', () => {
  assert.equal(validateInputs(defaultInputs()).ok, true);
  const checked = validateInputs({ ...defaultInputs(), rentPsf: '', stories: '500', landCost: 'abc' });
  assert.deepEqual(Object.keys(checked.errors).sort(), ['landCost', 'rentPsf', 'stories']);
  assert.equal(validateInputs({ ...defaultInputs(), parkingType: 'toString' }).values.parkingType, 'podium');
});

test('a municipality preset uses only confirmed set-asides', () => {
  assert.deepEqual(municipalityPreset({ tax: { effective_per_100: 2 }, inclusionary: { status: 'verify', set_aside_pct: 20, threshold_units: 5 } }),
    { effectiveTaxPct: 2, affordablePct: 0, affordableThreshold: 0 });
  assert.deepEqual(municipalityPreset(null), {});
});
