import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { distanceMeters, recordPoint, siteContext } from '../../src/features/site-context/context.js';
import { appendSiteContext } from '../../src/features/site-context/panel.js';

const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const collection = (features) => ({ type: 'FeatureCollection', features });
const site = [-74.17, 40.735];
const oz = collection([{ geometry: { type: 'Polygon', coordinates: [square(-74.18, 40.73, -74.16, 40.74)] }, properties: { title: 'Census Tract 81', raw: { GEOID: '34013008100' } } }]);
const uez = collection([{ geometry: { type: 'Polygon', coordinates: [square(-74.3, 40.6, -74.0, 40.9)] }, properties: {} }]);
const census = {
  tracts: collection([{ geometry: { type: 'Polygon', coordinates: [square(-74.18, 40.73, -74.16, 40.74)] }, properties: { tract: '008100', geoid: '34013008100' } }]),
  rows: [
    { tract: '008100', year: 2010, median_hh_income: 30000, median_gross_rent: 800, total_pop: 4000, total_occupied: 1000, renter_occupied: 800 },
    { tract: '008100', year: 2023, median_hh_income: 45000, median_gross_rent: 1200, total_pop: 4200, total_occupied: 1100, renter_occupied: 880 },
  ],
};
const row = (projectId, coordinates, adopted, projectUnits) => ({ projectId, projectName: `${projectId} project`, coordinates, adopted, projectUnits, termYears: 25, units: projectUnits });

test('distance and representative points', () => {
  assert.ok(Math.abs(distanceMeters([-74.17, 40.735], [-74.17, 40.745]) - 1112) < 3);
  assert.deepEqual(recordPoint({ coordinates: [1, 2] }), [1, 2]);
  assert.deepEqual(recordPoint({ geometry: { type: 'Polygon', coordinates: [square(0, 0, 2, 2)] } }), [1, 1]);
  assert.equal(recordPoint({ geometry: null }), null);
});

test('site context reports zones, tract, nearby projects (latest ordinance, self excluded), and 12 months of nearby permits', () => {
  const register = [
    row('self', site, '2025-01-01', 10),
    row('near', [-74.171, 40.736], '2020-01-01', null),
    row('near', [-74.171, 40.736], '2024-01-01', 60),
    row('far', [-74.10, 40.70], '2024-01-01', 300),
  ];
  const permits = [
    { type: 'New', date: '2025-12-01', coordinates: [-74.1702, 40.7351] },
    { type: 'New', date: '2026-01-30', coordinates: [-74.1702, 40.7351] },
    { type: 'Alteration', date: '2025-06-01', coordinates: [-74.1702, 40.7351] },
    { type: 'New', date: '2024-12-31', coordinates: [-74.1702, 40.7351] },
    { type: 'New', date: '2026-01-01', coordinates: [-74.10, 40.70] },
  ];
  const context = siteContext(site, { oz, uez, census, register, permits, latestPermitDate: '2026-01-30', excludeProjectId: 'self' });
  assert.equal(context.opportunityZone.geoid, '34013008100');
  assert.equal(context.inUez, true);
  assert.equal(context.tract.tract, '008100');
  assert.equal(context.tract.year, 2023);
  assert.equal(context.tract.renterShare, 0.8);
  assert.deepEqual([context.tract.rentChange.from, context.tract.rentChange.to, Number(context.tract.rentChange.change.toFixed(2))], [2010, 2023, 0.5]);
  assert.equal(context.nearbyProjects.count, 1);
  assert.equal(context.nearbyProjects.closest[0].projectId, 'near');
  assert.equal(context.nearbyProjects.units, 60);
  assert.deepEqual(context.permits, { from: '2025-01-30', to: '2026-01-30', count: 3, byType: { New: 2, Alteration: 1 } });
  assert.equal(siteContext(null, {}), null);
});

test('site context section lists badges, tract figures, and selectable nearby projects', () => {
  const dom = new JSDOM('<div id="details"><h2>Record</h2></div>');
  const details = dom.window.document.querySelector('#details');
  const context = siteContext(site, { oz, uez, census, register: [row('near', [-74.171, 40.736], '2024-01-01', 60)],
    permits: [], latestPermitDate: '2026-01-30' });
  appendSiteContext(details, context);
  const section = details.querySelector('[data-site-context]');
  assert.ok(section);
  assert.match(section.textContent, /Opportunity Zone tract 34013008100/);
  assert.match(section.textContent, /Urban Enterprise Zone/);
  assert.match(section.textContent, /\$1,200 \(\+50% since 2010\)/);
  assert.equal(section.querySelector('button[data-select-record]').dataset.selectRecord, 'project:near');
  assert.match(section.textContent, /0 permit records/);

  const outside = siteContext([-75, 41], { oz, uez: collection([]), census, register: [], permits: [], latestPermitDate: null });
  appendSiteContext(details, outside);
  const last = [...details.querySelectorAll('[data-site-context]')].at(-1);
  assert.match(last.textContent, /Not in an Opportunity Zone tract/);
  assert.match(last.textContent, /Urban Enterprise Zone not loaded/);
  assert.match(last.textContent, /No census tract contains this location/);
  assert.equal(last.querySelector('button'), null);
});
