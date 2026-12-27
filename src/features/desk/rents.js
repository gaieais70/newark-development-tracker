// HUD FY2027 fair market rents. HUD's own site could not be read, so these were copied from third-party tables found by search
// on December 24, 2026 and are shown as a benchmark only. They never fill the model.

export const RENT_SOURCES = Object.freeze({
  metro: 'https://fedratecalc.com/fair-market-rent/new-jersey/',
  zip: 'https://vouchermatch.com/blog/section-8-rent-limits-new-jersey-2026-by-county',
});
// Studio, one, two, and three bedrooms.
const METRO = { Essex: ['Newark metro area', [1637, 1850, 2233, 2785]], Hudson: ['Hudson County', [2462, 2514, 2792, 3392]] };
const ZIP = { '07030': [3770, 4190], '07302': [3770, 4190], '07304': [2270, 2520], '07305': [2210, 2460], '07306': [2340, 2600], '07307': [2490, 2770] };

/** { area, one, two, exact, source } for a ZIP code, or for the county's metro area when the ZIP is unknown. */
export function rentBenchmark(county, zip) {
  if (Object.hasOwn(ZIP, zip ?? '')) return { area: `ZIP ${zip}`, one: ZIP[zip][0], two: ZIP[zip][1], exact: true, source: RENT_SOURCES.zip };
  const metro = METRO[county];
  return metro ? { area: metro[0], one: metro[1][1], two: metro[1][2], exact: false, source: RENT_SOURCES.metro } : null;
}
