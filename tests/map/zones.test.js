import test from 'node:test';
import assert from 'node:assert/strict';
import { mountZones } from '../../src/features/zones/zones.js';
import { createMapStub, featureCollection } from './map-stub.js';

function storeStub(state = {}) {
  const actions = [];
  return {
    actions,
    getState: () => ({ imports: { pilot: [], pilotAgreements: [], municipalities: [] }, ...state }),
    dispatch: (action) => actions.push(action),
  };
}

function municipalityCollection(entries) {
  return { type: 'FeatureCollection', features: entries.map(([id, title]) => ({
    type: 'Feature', id,
    properties: { appId: id, kind: 'municipality', title, sourceUrl: 'https://example.gov/boundaries',
      asOf: '2026-01-01', permitType: null, permitDate: null, status: null, height: null, hasHeight: false,
      raw: { GEOID: id.slice('municipality:'.length) } },
    geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
  })) };
}

function municipalityIds(map) {
  return map.getSource('zone-municipality-source').data.features
    .map((feature) => feature.properties.appId).sort();
}

test('OZ renders beneath the Newark boundary and optional zones do not suppress base zones', () => {
  const map = createMapStub();
  const store = storeStub();
  const zones = mountZones(map, {
    boundary: featureCollection('boundary'), oz: featureCollection('oz'), uez: featureCollection('uez'),
    pilot: null, municipalities: null, pilotAgreements: [],
  }, store);
  assert.ok(map.getLayer('zone-boundary'));
  assert.ok(map.getLayer('zone-oz-fill'));
  assert.ok(map.getLayer('zone-uez-fill'));
  assert.equal(map.getLayer('zone-oz-fill').beforeId, 'zone-boundary');
  assert.equal(map.getLayer('zone-oz-line').beforeId, 'zone-boundary');
  assert.equal(map.getLayer('zone-boundary').layout.visibility, 'visible');
  assert.equal(map.getLayer('zone-oz-fill').layout.visibility, 'visible');
  assert.equal(map.getLayer('zone-uez-fill').layout.visibility, 'visible');
  assert.equal(map.getLayer('zone-pilot-fill'), undefined);
  assert.equal(map.getLayer('zone-municipality-line'), undefined);
  zones.destroy();
});

test('agreement records remain available without spatial PILOT polygons and imports update on state changes', () => {
  const map = createMapStub();
  const store = storeStub();
  const initialAgreement = { agreementId: 'a1', status: 'active' };
  const zones = mountZones(map, {
    boundary: featureCollection('boundary'), oz: featureCollection('oz'), uez: featureCollection('uez'),
    pilot: null, municipalities: null, pilotAgreements: [initialAgreement],
  }, store);
  assert.deepEqual(zones.getAgreementRows(), [initialAgreement]);
  assert.equal(map.getLayer('zone-pilot-fill'), undefined);

  const imported = featureCollection('pilot', 'pilot-new');
  const importedAgreement = { agreementId: 'a2', status: 'pending' };
  const state = { visible: { pilot: true, municipalities: false, boundary: true, oz: true, uez: true },
    imports: { pilot: imported.features, pilotAgreements: [importedAgreement], municipalities: [] } };
  zones.setState(state);
  assert.ok(map.getLayer('zone-pilot-fill'));
  assert.equal(map.getLayer('zone-pilot-fill').layout.visibility, 'visible');
  assert.deepEqual(zones.getAgreementRows(), [initialAgreement, importedAgreement]);
  zones.destroy();
});

test('bundled PILOT parcels and agreements show by default and an import with the same ID replaces them', () => {
  const map = createMapStub();
  const store = storeStub();
  const bundled = featureCollection('pilot', 'pilot:bundled');
  bundled.features.push({ ...bundled.features[0], id: 'pilot:kept', properties: { ...bundled.features[0].properties, appId: 'pilot:kept' } });
  const agreement = { id: 'pilot-agreement:a1', status: 'unknown' };
  const zones = mountZones(map, { boundary: featureCollection('boundary'), oz: featureCollection('oz'), uez: featureCollection('uez'),
    pilot: bundled, municipalities: null, pilotAgreements: [agreement] }, store);
  const ids = () => map.getSource('zone-pilot-source').data.features.map((feature) => feature.properties.appId);
  zones.setState({ visible: { pilot: false }, imports: { pilot: [], pilotAgreements: [], municipalities: [] } });
  assert.deepEqual(ids(), ['pilot:bundled', 'pilot:kept']);
  assert.equal(map.getLayer('zone-pilot-fill').layout.visibility, 'none');

  const replacement = { id: 'pilot:bundled', kind: 'pilot', title: 'Imported', geometry: bundled.features[0].geometry };
  const revisedAgreement = { id: 'pilot-agreement:a1', status: 'active' };
  zones.setState({ visible: { pilot: true }, imports: { pilot: [replacement], pilotAgreements: [revisedAgreement], municipalities: [] } });
  assert.deepEqual(ids(), ['pilot:kept', 'pilot:bundled']);
  assert.equal(map.getSource('zone-pilot-source').data.features[1].properties.title, 'Imported');
  assert.deepEqual(zones.getAgreementRows(), [revisedAgreement]);
  zones.destroy();
});

test('empty replacement imports clear previous PILOT and municipality geometry', () => {
  const map = createMapStub();
  const store = storeStub();
  const zones = mountZones(map, {
    boundary: featureCollection('boundary'), oz: featureCollection('oz'), uez: featureCollection('uez'),
    pilot: null, municipalities: null, pilotAgreements: [],
  }, store);
  zones.setState({ visible: { boundary: true, oz: true, uez: true, pilot: true, municipalities: true },
    imports: { pilot: featureCollection('pilot', 'pilot-1').features.map((feature) => ({
      id: feature.id, kind: 'pilot', geometry: feature.geometry,
    })), municipalities: featureCollection('municipality', 'municipality-1').features.map((feature) => ({
      id: feature.id, kind: 'municipality', geometry: feature.geometry,
    })), pilotAgreements: [] } });
  assert.equal(map.getSource('zone-pilot-source').data.features.length, 1);
  assert.equal(map.getSource('zone-municipality-source').data.features.length, 1);

  zones.setState({ visible: { boundary: true, oz: true, uez: true, pilot: true, municipalities: true },
    imports: { pilot: [], municipalities: [], pilotAgreements: [] } });
  assert.equal(map.getSource('zone-pilot-source').data.features.length, 0);
  assert.equal(map.getSource('zone-municipality-source').data.features.length, 0);
  zones.destroy();
});

test('municipality outlines are inserted below the boundary line', () => {
  const map = createMapStub();
  const zones = mountZones(map, {
    boundary: featureCollection('boundary'), oz: null, uez: null, pilot: null,
    municipalities: featureCollection('municipality'), pilotAgreements: [],
  }, storeStub());
  assert.equal(map.getLayer('zone-municipality-line').beforeId, 'zone-boundary');
  zones.destroy();
});

test('local municipality import replaces the official pair and clearing restores it', () => {
  const map = createMapStub();
  const store = storeStub();
  const official = municipalityCollection([
    ['municipality:3401351000', 'Newark city'],
    ['municipality:3401730210', 'Harrison town'],
  ]);
  const zones = mountZones(map, {
    boundary: featureCollection('boundary'), oz: featureCollection('oz'), uez: featureCollection('uez'),
    pilot: null, municipalities: official, pilotAgreements: [],
  }, store);
  const officialIds = ['municipality:3401351000', 'municipality:3401730210'];
  assert.deepEqual(municipalityIds(map), officialIds);

  const local = { id: 'municipality:0712345', kind: 'municipality', title: 'Local district',
    sourceUrl: 'https://example.gov/local', asOf: '2024-06-15',
    geometry: { type: 'Polygon', coordinates: [[[2, 2], [3, 2], [3, 3], [2, 2]]] } };
  zones.setState({ visible: { boundary: true, oz: true, uez: true, pilot: false, municipalities: false },
    imports: { pilot: [], pilotAgreements: [], municipalities: [local] } });
  assert.deepEqual(municipalityIds(map), ['municipality:0712345']);
  assert.equal(map.getLayer('zone-municipality-line').layout.visibility, 'none');
  assert.ok(map.getLayer('zone-boundary'));
  assert.ok(map.getLayer('zone-oz-fill'));
  assert.ok(map.getLayer('zone-uez-fill'));

  zones.setState({ visible: { boundary: true, oz: true, uez: true, pilot: false, municipalities: true },
    imports: { pilot: [], pilotAgreements: [], municipalities: [local] } });
  assert.equal(map.getLayer('zone-municipality-line').layout.visibility, 'visible');
  map.clickLayer('zone-municipality-line', { features: [{ properties: { appId: 'municipality:0712345' } }] });
  assert.deepEqual(store.actions, [{ type: 'SELECT', id: 'municipality:0712345' }]);

  zones.setState({ visible: { boundary: true, oz: true, uez: true, pilot: false, municipalities: true },
    imports: { pilot: [], pilotAgreements: [], municipalities: [] } });
  assert.deepEqual(municipalityIds(map), officialIds);
  assert.equal(map.getLayer('zone-municipality-line').layout.visibility, 'visible');
  map.clickLayer('zone-municipality-line', { features: [{ properties: { appId: 'municipality:3401351000' } }] });
  assert.deepEqual(store.actions.at(-1), { type: 'SELECT', id: 'municipality:3401351000' });
  zones.destroy();
  map.clickLayer('zone-municipality-line', { features: [{ properties: { appId: 'municipality:3401730210' } }] });
  assert.equal(store.actions.length, 2);
});

test('official municipality outlines omit the missing fallback-boundary insertion anchor', () => {
  const map = createMapStub();
  const official = municipalityCollection([['municipality:3401351000', 'Newark city']]);
  const zones = mountZones(map, { boundary: null, oz: null, uez: null, pilot: null,
    municipalities: official, pilotAgreements: [] }, storeStub());
  assert.equal(map.getLayer('zone-boundary'), undefined);
  assert.equal(map.getLayer('zone-municipality-line').beforeId, undefined);
  zones.destroy();
});

test('local PILOT and municipality imports omit the missing fallback-boundary anchor', () => {
  const map = createMapStub();
  const zones = mountZones(map, { boundary: null, oz: null, uez: null, pilot: null,
    municipalities: null, pilotAgreements: [] }, storeStub());
  zones.setState({ visible: { boundary: true, oz: true, uez: true, pilot: true, municipalities: true },
    imports: {
      pilot: [{ id: 'pilot:local-1', kind: 'pilot', title: 'Local PILOT',
        geometry: featureCollection('pilot').features[0].geometry }],
      pilotAgreements: [],
      municipalities: [{ id: 'municipality:local-1', kind: 'municipality', title: 'Local town',
        geometry: featureCollection('municipality').features[0].geometry }],
    } });
  assert.equal(map.getLayer('zone-pilot-fill').beforeId, undefined);
  assert.equal(map.getLayer('zone-pilot-line').beforeId, undefined);
  assert.equal(map.getLayer('zone-municipality-line').beforeId, undefined);
  assert.deepEqual(map.getSource('zone-pilot-source').data.features.map((feature) => feature.properties.appId), ['pilot:local-1']);
  assert.deepEqual(municipalityIds(map), ['municipality:local-1']);
  zones.destroy();
});

test('zone click selects the normalized appId and destroy removes the handler', () => {
  const map = createMapStub();
  const store = storeStub();
  const zones = mountZones(map, {
    boundary: featureCollection('boundary'), oz: featureCollection('oz'), uez: featureCollection('uez'),
    pilot: null, municipalities: null, pilotAgreements: [],
  }, store);
  map.clickLayer('zone-oz-fill', { features: [{ properties: { appId: 'oz-1' } }] });
  assert.deepEqual(store.actions, [{ type: 'SELECT', id: 'oz-1' }]);
  zones.destroy();
  map.clickLayer('zone-oz-fill', { features: [{ properties: { appId: 'oz-2' } }] });
  assert.equal(store.actions.length, 1);
});
