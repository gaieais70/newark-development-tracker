import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { normalizeHousingSites } from '../../src/features/housing/data.js';
import {
  disposeObjectTree, markerWorldRadius, refreshPointMarkers, refreshZoneOutlines, selectVisibleBuildings,
} from '../../src/features/isometric/geometry.js';

const smallBuilding = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[
  [-74.18, 40.73], [-74.17, 40.73], [-74.17, 40.74], [-74.18, 40.74], [-74.18, 40.73],
]] }, properties: { height: 10 } };
const newarkBounds = { west: -74.3, south: 40.6, east: -74.0, north: 40.9 };
const housingSites = normalizeHousingSites(JSON.parse(readFileSync(
  new URL('../../public/data/official/city-housing-tracker-sites.geojson', import.meta.url), 'utf8',
))).value.records;

test('visible building selection intersects bounds and enforces the hard 2,500 feature cap', () => {
  assert.equal(selectVisibleBuildings(Array(61611).fill(smallBuilding), newarkBounds, 2500).length, 2500);
  assert.deepEqual(selectVisibleBuildings([smallBuilding], {
    west: -73, south: 40, east: -72, north: 41,
  }), []);
});

test('dynamic overlays honor zone visibility, imports, permit filters, and instance batching', () => {
  const scene = new THREE.Scene();
  const buildings = new THREE.Group();
  buildings.name = 'isometric-buildings';
  scene.add(buildings);
  const datasets = {
    oz: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: smallBuilding.geometry,
      properties: { appId: 'oz:1' } }] },
    permits: { records: [
      { id: 'permit:new', coordinates: [-74.17, 40.73], type: 'New', date: '2026-01-30' },
      { id: 'permit:demolition', coordinates: [-74.18, 40.74], type: 'Demolition', date: '2026-01-29' },
    ] },
  };
  const state = {
    viewBounds: newarkBounds,
    visible: { oz: false, permits: true, projects: true, vacancies: true },
    permitFilter: { type: 'New', from: '2026-01-30', to: '2026-01-30' },
    projectStatus: 'all',
    imports: { projects: [{ id: 'project:imported', kind: 'project', coordinates: [-74.17, 40.73] }], vacancies: [], pilot: [] },
  };
  refreshZoneOutlines(scene, datasets, state);
  refreshPointMarkers(scene, datasets, state);
  const zoneGroup = scene.children.find((child) => child.name === 'isometric-zones');
  assert.equal(zoneGroup.children.length, 0);
  const pointGroup = scene.children.find((child) => child.name === 'isometric-points');
  assert.equal(pointGroup.children.length, 2);
  assert.ok(pointGroup.children.every((child) => child.isInstancedMesh));
  const permitMesh = pointGroup.children.find((child) => child.userData.kind === 'permit');
  assert.deepEqual(permitMesh.userData.appIds, ['permit:new']);
  const projectMesh = pointGroup.children.find((child) => child.userData.kind === 'project');
  assert.deepEqual(projectMesh.userData.appIds, ['project:imported']);
  assert.equal(scene.children.includes(buildings), true);
});

test('nonempty municipality imports replace bundled outlines and clearing restores them', () => {
  const scene = new THREE.Scene();
  const feature = (appId, offset = 0) => ({
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [[
      [-74.18 + offset, 40.73], [-74.17 + offset, 40.73], [-74.17 + offset, 40.74],
      [-74.18 + offset, 40.74], [-74.18 + offset, 40.73],
    ]] },
    properties: { appId },
  });
  const official = [feature('municipality:3401351000'), feature('municipality:3401730210', 0.02)];
  const local = { id: 'municipality:local-01', kind: 'municipality', geometry: feature('ignored').geometry };
  const datasets = {
    municipalities: { type: 'FeatureCollection', features: official },
    oz: { type: 'FeatureCollection', features: [feature('oz:1')] },
    pilot: { type: 'FeatureCollection', features: [feature('pilot:1')] },
  };
  const state = { visible: { municipalities: true, oz: true, pilot: true }, imports: { municipalities: [] } };
  const visibleIds = (kind) => scene.children.find((child) => child.name === 'isometric-zones').children
    .filter((line) => line.userData.kind === kind).map((line) => line.userData.appId);

  refreshZoneOutlines(scene, datasets, state);
  assert.deepEqual([...new Set(visibleIds('municipalities'))].sort(), [
    'municipality:3401351000', 'municipality:3401730210',
  ]);

  state.imports.municipalities = [local];
  refreshZoneOutlines(scene, datasets, state);
  assert.deepEqual([...new Set(visibleIds('municipalities'))], ['municipality:local-01']);

  state.imports.municipalities = [];
  refreshZoneOutlines(scene, datasets, state);
  assert.deepEqual([...new Set(visibleIds('municipalities'))].sort(), [
    'municipality:3401351000', 'municipality:3401730210',
  ]);
  assert.deepEqual([...new Set(visibleIds('oz'))], ['oz:1']);
  assert.deepEqual([...new Set(visibleIds('pilot'))], ['pilot:1']);
});

test('production disposal helper releases geometry and material resources', () => {
  const disposed = { geometry: 0, material: 0 };
  disposeObjectTree({
    geometry: { dispose() { disposed.geometry += 1; } },
    material: [{ dispose() { disposed.material += 1; } }],
  });
  assert.deepEqual(disposed, { geometry: 1, material: 1 });
});

test('resource disposal notifies Three.js for instanced GPU buffers', () => {
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1), new THREE.MeshBasicMaterial(), 1);
  let disposalEvents = 0;
  mesh.addEventListener('dispose', () => { disposalEvents += 1; });
  disposeObjectTree(mesh);
  assert.equal(disposalEvents, 1);
});

test('polygon vacancy imports render their supplied footprint as a selectable mesh', () => {
  const record = { id: 'vacancy:polygon', kind: 'vacancy', geometry: smallBuilding.geometry };
  const scene = new THREE.Scene();
  refreshPointMarkers(scene, {}, {
    viewBounds: newarkBounds,
    visible: { permits: false, projects: false, vacancies: true },
    permitFilter: {}, imports: { vacancies: [record] },
  });
  const points = scene.children.find((child) => child.name === 'isometric-points');
  const vacancy = points.children.find((child) => child.userData.appId === record.id);
  assert.ok(vacancy?.isMesh);
  vacancy.geometry.computeBoundingBox();
  assert.ok(vacancy.geometry.boundingBox.max.x > vacancy.geometry.boundingBox.min.x);
  assert.ok(vacancy.geometry.boundingBox.max.y > vacancy.geometry.boundingBox.min.y);
});

test('large permit point sets use a single selectable instanced draw object', () => {
  const records = Array.from({ length: 11398 }, (_, index) => ({
    id: `permit:${index}`, coordinates: [-74.17, 40.73], type: 'New', date: '2026-01-30',
  }));
  const scene = new THREE.Scene();
  refreshPointMarkers(scene, { permits: { records } }, {
    viewBounds: newarkBounds,
    visible: { permits: true, projects: false, vacancies: false },
    permitFilter: { type: 'All', from: null, to: null }, imports: {},
  });
  const markers = scene.children.find((child) => child.name === 'isometric-points').children;
  assert.equal(markers.length, 1);
  assert.equal(markers[0].count, 11398);
  assert.equal(markers[0].userData.appIds[11397], 'permit:11397');
});

test('housing tracker points are opt-in, bounded, canonical, batched, and disposed on replacement', () => {
  const scene = new THREE.Scene();
  const outside = { ...housingSites[0], id: 'housing-site:outside', coordinates: [-73.9, 40.73] };
  const datasets = { housingSites: { records: [...housingSites, outside] } };
  const state = { viewBounds: newarkBounds, visible: { permits: false, projects: false, vacancies: false }, imports: {} };

  refreshPointMarkers(scene, datasets, state);
  let pointGroup = scene.children.find((child) => child.name === 'isometric-points');
  assert.equal(pointGroup.children.some((child) => child.userData.kind === 'housing_site'), false);

  const enabled = { ...state, visible: { ...state.visible, housingSites: true } };
  refreshPointMarkers(scene, datasets, enabled);
  pointGroup = scene.children.find((child) => child.name === 'isometric-points');
  const siteMeshes = pointGroup.children.filter((child) => child.userData.kind === 'housing_site');
  assert.equal(siteMeshes.length, 1);
  assert.ok(siteMeshes[0].isInstancedMesh);
  assert.equal(siteMeshes[0].count, 1216);
  assert.deepEqual(siteMeshes[0].userData.appIds, housingSites.map((site) => site.id));
  assert.equal(siteMeshes[0].userData.appIds.includes('housing-site:outside'), false);

  let geometryDisposals = 0;
  let materialDisposals = 0;
  let instanceDisposals = 0;
  siteMeshes[0].geometry.addEventListener('dispose', () => { geometryDisposals += 1; });
  siteMeshes[0].material.addEventListener('dispose', () => { materialDisposals += 1; });
  siteMeshes[0].addEventListener('dispose', () => { instanceDisposals += 1; });
  refreshPointMarkers(scene, datasets, state);
  assert.deepEqual({ geometryDisposals, materialDisposals, instanceDisposals }, {
    geometryDisposals: 1, materialDisposals: 1, instanceDisposals: 1,
  });
});

function markerFixture() {
  const scene = new THREE.Scene();
  const datasets = {
    oz: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: smallBuilding.geometry, properties: { appId: 'oz:1' } }] },
    permits: { records: [
      { id: 'permit:new', coordinates: [-74.17, 40.73], type: 'New', date: '2026-01-30' },
      { id: 'permit:demolition', coordinates: [-74.18, 40.74], type: 'Demolition', date: '2026-01-29' },
    ] },
  };
  const imports = { projects: [], vacancies: [], pilot: [], municipalities: [] };
  const state = { viewBounds: newarkBounds, selectedId: null, basemap: 'street',
    visible: { oz: true, permits: true, projects: true, vacancies: true },
    permitFilter: { type: 'All', from: null, to: null }, projectStatus: 'all', imports };
  return { scene, datasets, state, imports };
}

test('unrelated state changes keep existing isometric overlays instead of rebuilding them', () => {
  const { scene, datasets, state } = markerFixture();
  const points = refreshPointMarkers(scene, datasets, state);
  const zones = refreshZoneOutlines(scene, datasets, state);
  let disposals = 0;
  points.children[0].geometry.addEventListener('dispose', () => { disposals += 1; });
  const unrelated = { ...state, selectedId: 'permit:new', basemap: 'satellite', visible: { ...state.visible, buildings: false } };
  assert.equal(refreshPointMarkers(scene, datasets, unrelated), points);
  assert.equal(refreshZoneOutlines(scene, datasets, unrelated), zones);
  assert.equal(disposals, 0);
});

test('isometric markers rebuild when their filter, bounds, status, or imports change', () => {
  const { scene, datasets, state, imports } = markerFixture();
  const permitIds = () => scene.children.find((child) => child.name === 'isometric-points').children
    .find((child) => child.userData.kind === 'permit')?.userData.appIds;
  refreshPointMarkers(scene, datasets, state);
  assert.deepEqual(permitIds(), ['permit:new', 'permit:demolition']);

  refreshPointMarkers(scene, datasets, { ...state, permitFilter: { type: 'Demolition', from: null, to: null } });
  assert.deepEqual(permitIds(), ['permit:demolition']);

  refreshPointMarkers(scene, datasets, { ...state, viewBounds: { west: -74.175, south: 40.72, east: -74.16, north: 40.735 } });
  assert.deepEqual(permitIds(), ['permit:new']);

  const previous = refreshPointMarkers(scene, datasets, state);
  const project = { id: 'project:a', kind: 'project', status: 'approved', coordinates: [-74.17, 40.73] };
  const withProject = { ...state, imports: { ...imports, projects: [project] } };
  const rebuilt = refreshPointMarkers(scene, datasets, withProject);
  assert.notEqual(rebuilt, previous);
  assert.ok(rebuilt.children.some((child) => child.userData.kind === 'project'));
  const filteredOut = refreshPointMarkers(scene, datasets, { ...withProject, projectStatus: 'denied' });
  assert.equal(filteredOut.children.some((child) => child.userData.kind === 'project'), false);
  assert.equal(scene.children.filter((child) => child.name === 'isometric-points').length, 1);
});

test('isometric zone outlines rebuild when zone visibility or imported boundaries change', () => {
  const { scene, datasets, state, imports } = markerFixture();
  assert.equal(refreshZoneOutlines(scene, datasets, state).children.length, 1);
  assert.equal(refreshZoneOutlines(scene, datasets, { ...state, visible: { ...state.visible, oz: false } }).children.length, 0);
  const pilot = [{ id: 'pilot:a', kind: 'pilot', geometry: smallBuilding.geometry }];
  const shown = { ...state, visible: { ...state.visible, oz: false, pilot: true }, imports: { ...imports, pilot } };
  assert.equal(refreshZoneOutlines(scene, datasets, shown).children.length, 1);
});

test('marker world radius converts a fixed pixel size through the camera scale', () => {
  assert.equal(markerWorldRadius(1000, 800), 12.5);
  assert.equal(markerWorldRadius(250, 500), 5);
});

test('point markers use the supplied radius, rest on the ground, and draw above buildings', () => {
  const { scene, datasets, state } = markerFixture();
  const group = refreshPointMarkers(scene, datasets, state, undefined, 12.5);
  const mesh = group.children.find((child) => child.userData.kind === 'permit');
  assert.equal(mesh.geometry.parameters.radius, 12.5);
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(0, matrix);
  assert.equal(new THREE.Vector3().setFromMatrixPosition(matrix).z, 12.5);
  assert.equal(mesh.material.depthTest, false);
  const zoomed = refreshPointMarkers(scene, datasets, state, undefined, 25);
  assert.notEqual(zoomed, group);
  assert.equal(zoomed.children.find((child) => child.userData.kind === 'permit').geometry.parameters.radius, 25);
});
