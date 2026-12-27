import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import * as THREE from 'three';
import { createIsometricView, getSelectableObjects, makeThreeScene } from '../../src/features/isometric/scene.js';
import { projectLocalMeters } from '../../src/features/isometric/projection.js';
import { normalizeHousingSites } from '../../src/features/housing/data.js';

const bounds = { west: -74.3, south: 40.6, east: -74, north: 40.9 };
const smallBuilding = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[
  [-74.18, 40.73], [-74.17, 40.73], [-74.17, 40.74], [-74.18, 40.74], [-74.18, 40.73],
]] }, properties: { height: 10, appId: 'building:1' } };
const ozFeature = { type: 'Feature', geometry: smallBuilding.geometry,
  properties: { appId: 'oz:1', kind: 'oz', title: 'OZ', raw: {} } };
const permitRecord = { id: 'permit:1', kind: 'permit', coordinates: [-74.17, 40.73], type: 'New', date: '2026-01-30' };
const projectRecord = { id: 'project:1', kind: 'project', coordinates: [-74.18, 40.74], status: 'approved' };
const housingSites = normalizeHousingSites(JSON.parse(readFileSync(
  new URL('../../public/data/official/city-housing-tracker-sites.geojson', import.meta.url), 'utf8',
))).value.records;

function makeState(overrides = {}) {
  return {
    renderer: 'map', selectedId: null, viewBounds: bounds,
    visible: { boundary: true, oz: true, uez: true, pilot: false, municipalities: false,
      permits: true, projects: true, vacancies: true, buildings: true },
    permitFilter: { type: 'All', from: null, to: null }, projectStatus: 'all',
    imports: { projects: [], vacancies: [], pilot: [], municipalities: [], pilotAgreements: [] },
    ...overrides,
  };
}

function harness(initial = makeState(), loadBuildings = async () => ({ features: [smallBuilding] })) {
  const dom = new JSDOM('<div id="iso"></div>');
  const container = dom.window.document.querySelector('#iso');
  let current = initial;
  const seen = [];
  const selections = [];
  let select;
  const disposed = { renderer: 0, geometry: 0, material: 0, observer: 0 };
  let changeViewport;
  const store = { getState: () => current, dispatch(action) { if (action.type === 'SELECT') selections.push(action.id); }, subscribe: () => () => {} };
  const viewPromise = createIsometricView({ container, loadBuildings,
    datasets: { oz: { type: 'FeatureCollection', features: [ozFeature] }, permits: { records: [permitRecord] } },
    store, makeScene: ({ onSelect, onViewportChange, datasets, makeResizeObserver }) => {
      select = onSelect;
      changeViewport = onViewportChange;
      const canvas = dom.window.document.createElement('canvas');
      const observer = makeResizeObserver(() => {});
      observer.observe(container);
      return {
      canvas,
      setGeometry(features) { seen.push(['buildings', features.length]); },
      setState(state) { seen.push(['state', state]); },
      dispose() { disposed.geometry += 1; disposed.material += 1; disposed.renderer += 1; observer.disconnect(); canvas.remove(); },
    }; },
    makeResizeObserver: () => ({ observe() {}, disconnect() { disposed.observer += 1; } }),
  });
  return { dom, container, seen, disposed, selections, select(id) { select(id); },
    changeViewport(bounds) { changeViewport(bounds); }, update(next) { current = next; }, viewPromise };
}

test('building data loads only on first isometric entry; selection and visibility reach scene state', async () => {
  let loads = 0;
  const h = harness(makeState(), async () => { loads += 1; return { features: [smallBuilding] }; });
  const view = await h.viewPromise;
  assert.equal(loads, 0);
  const state = makeState({ renderer: 'isometric', selectedId: 'project:1',
    visible: { ...makeState().visible, oz: false } });
  h.update(state);
  await view.setState(state);
  assert.equal(loads, 1);
  assert.ok(h.seen.some(([kind, value]) => kind === 'buildings' && value === 1));
  const forwarded = h.seen.findLast(([kind]) => kind === 'state')[1];
  assert.equal(forwarded.selectedId, 'project:1');
  assert.equal(forwarded.visible.oz, false);
  h.select('project:1');
  assert.deepEqual(h.selections, ['project:1']);
  await view.setState(makeState({ renderer: 'isometric', selectedId: 'project:1' }));
  assert.equal(loads, 1);
  view.destroy();
  assert.deepEqual(h.disposed, { renderer: 1, geometry: 1, material: 1, observer: 1 });
  h.dom.window.close();
});

test('camera viewport changes refilter building features against current camera bounds', async () => {
  const outsideBuilding = { ...smallBuilding, id: 'building:outside', properties: { appId: 'building:outside', height: 4 },
    geometry: { type: 'Polygon', coordinates: [[[-74.12, 40.73], [-74.11, 40.73], [-74.11, 40.74], [-74.12, 40.74], [-74.12, 40.73]]] } };
  const h = harness(makeState(), async () => ({ features: [smallBuilding, outsideBuilding] }));
  const view = await h.viewPromise;
  const state = makeState({ renderer: 'isometric', viewBounds: { west: -74.19, south: 40.72, east: -74.16, north: 40.75 } });
  await view.setState(state);
  assert.equal(h.seen.filter(([kind]) => kind === 'buildings').at(-1)[1], 1);
  h.changeViewport({ west: -74.2, south: 40.7, east: -74.1, north: 40.8 });
  assert.equal(h.seen.filter(([kind]) => kind === 'buildings').at(-1)[1], 2);
  view.destroy();
  h.dom.window.close();
});

test('failed building load keeps the zone scene mounted and shows a local error badge', async () => {
  const h = harness(makeState(), async () => { throw new Error('raw buildings unavailable'); });
  const view = await h.viewPromise;
  await view.setState(makeState({ renderer: 'isometric' }));
  assert.ok(h.container.querySelector('canvas'));
  assert.match(h.container.textContent, /buildings unavailable/i);
  assert.ok(h.seen.some(([kind]) => kind === 'state'));
  view.destroy();
  h.dom.window.close();
});

test('building failure retries only after explicit off/on re-enable and caches the successful load', async () => {
  let loads = 0;
  const h = harness(makeState(), async () => {
    loads += 1;
    if (loads === 1) throw new Error('temporary source failure');
    return { features: [smallBuilding] };
  });
  const view = await h.viewPromise;
  await view.setState(makeState({ renderer: 'isometric' }));
  assert.equal(loads, 1);
  assert.match(h.container.textContent, /buildings unavailable/i);
  await view.setState(makeState({ renderer: 'isometric', selectedId: 'permit:1' }));
  assert.equal(loads, 1);
  assert.match(h.container.textContent, /buildings unavailable/i);
  await view.setState(makeState({ renderer: 'isometric', visible: { ...makeState().visible, buildings: false } }));
  await view.setState(makeState({ renderer: 'isometric', visible: { ...makeState().visible, buildings: true } }));
  assert.equal(loads, 2);
  assert.doesNotMatch(h.container.textContent, /buildings unavailable/i);
  await view.setState(makeState({ renderer: 'isometric' }));
  assert.equal(loads, 2);
  view.destroy();
  h.dom.window.close();
});

test('setState updates visibility and selection without reloading after renderer switch', async () => {
  const h = harness();
  const view = await h.viewPromise;
  await view.setState(makeState({ renderer: 'isometric' }));
  const next = makeState({ renderer: 'isometric', selectedId: 'permit:1',
    visible: { ...makeState().visible, permits: false, buildings: false } });
  await view.setState(next);
  const forwarded = h.seen.findLast(([kind]) => kind === 'state')[1];
  assert.equal(forwarded.selectedId, 'permit:1');
  assert.equal(forwarded.visible.permits, false);
  assert.equal(forwarded.visible.buildings, false);
  view.destroy();
  h.dom.window.close();
});

function productionSceneHarness(datasets = {}) {
  const dom = new JSDOM('<div id="iso" style="width:800px;height:600px"></div>');
  const container = dom.window.document.querySelector('#iso');
  let width = 800;
  let height = 600;
  Object.defineProperties(container, {
    clientWidth: { get: () => width },
    clientHeight: { get: () => height },
  });
  const canvas = dom.window.document.createElement('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 });
  const renders = [];
  const viewportUpdates = [];
  let resizeCallback;
  let disconnected = 0;
  const scene = makeThreeScene({
    container, datasets, onSelect: (id) => selected.push(id), onViewportChange: (bounds) => viewportUpdates.push(bounds),
    makeResizeObserver(callback) { resizeCallback = callback; return { observe() {}, disconnect() { disconnected += 1; } }; },
    makeRenderer() { return {
      domElement: canvas,
      setPixelRatio() {},
      setSize(width, height) { canvas.width = width; canvas.height = height; },
      render(threeScene, camera) { renders.push({ scene: threeScene, camera }); },
      dispose() {},
    }; },
  });
  const selected = [];
  return { dom, container, canvas, renders, selected, viewportUpdates, scene,
    get disconnected() { return disconnected; }, resizeCallback,
    resize(nextWidth, nextHeight) { width = nextWidth; height = nextHeight; resizeCallback(); } };
}

function pointerEvent(dom, type, { x, y, id = 1, buttons = 1 } = {}) {
  const event = new dom.window.MouseEvent(type, { clientX: x, clientY: y, button: 0, buttons, bubbles: true, cancelable: true });
  Object.defineProperty(event, 'pointerId', { value: id });
  Object.defineProperty(event, 'pointerType', { value: 'mouse' });
  return event;
}

test('geometry replacement reapplies latest building visibility and selected styling', () => {
  const h = productionSceneHarness();
  const state = makeState({ renderer: 'isometric', selectedId: 'building:1',
    visible: { ...makeState().visible, buildings: false } });
  h.scene.setState(state);
  h.scene.setGeometry([smallBuilding]);
  const buildings = h.renders.at(-1).scene.children.find((child) => child.name === 'isometric-buildings');
  assert.equal(buildings.visible, false);
  assert.equal(buildings.children[0].material.color.getStyle(), 'rgb(254,240,138)');
  h.scene.dispose();
  h.dom.window.close();
});

test('visible zone outlines participate in selection highlighting and hidden ancestors are excluded', () => {
  const h = productionSceneHarness({ oz: { type: 'FeatureCollection', features: [ozFeature] } });
  const state = makeState({ selectedId: 'oz:1' });
  h.scene.setState(state);
  const scene = h.renders.at(-1).scene;
  const zoneLine = getSelectableObjects(scene).find((object) => object.userData.appId === 'oz:1');
  assert.ok(zoneLine);
  assert.equal(zoneLine.material.color.getStyle(), 'rgb(254,240,138)');
  h.scene.setGeometry([smallBuilding]);
  h.scene.setState(makeState({ visible: { ...makeState().visible, buildings: false, oz: false } }));
  const buildings = scene.children.find((child) => child.name === 'isometric-buildings');
  assert.equal(getSelectableObjects(scene).some((object) => object.userData.appId === 'building:1'), false);
  assert.equal(getSelectableObjects(scene).some((object) => object.userData.appId === 'oz:1'), false);
  h.scene.dispose();
  h.dom.window.close();
});

test('raycasting a visible zone outline dispatches its canonical appId', () => {
  const h = productionSceneHarness({ oz: { type: 'FeatureCollection', features: [ozFeature] } });
  h.scene.setState(makeState());
  const { camera, scene } = h.renders.at(-1);
  const zoneLine = getSelectableObjects(scene).find((object) => object.userData.appId === 'oz:1');
  const vertex = new THREE.Vector3().fromBufferAttribute(zoneLine.geometry.attributes.position, 0);
  zoneLine.localToWorld(vertex);
  vertex.project(camera);
  const x = (vertex.x + 1) * 400;
  const y = (1 - vertex.y) * 300;
  h.canvas.dispatchEvent(pointerEvent(h.dom, 'pointerdown', { x, y }));
  h.canvas.dispatchEvent(pointerEvent(h.dom, 'pointerup', { x, y, buttons: 0 }));
  assert.deepEqual(h.selected, ['oz:1']);
  h.scene.dispose();
  h.dom.window.close();
});

test('camera frames state bounds, supports pointer/keyboard/wheel navigation, and disposes controls', () => {
  const h = productionSceneHarness();
  const state = makeState({ viewBounds: { west: -74.2, south: 40.7, east: -74.15, north: 40.75 } });
  h.scene.setState(state);
  const camera = h.renders.at(-1).camera;
  const framedPosition = camera.position.clone();
  const initialSpan = camera.top;
  h.canvas.dispatchEvent(new h.dom.window.WheelEvent('wheel', { deltaY: -120, cancelable: true }));
  assert.ok(camera.top < initialSpan);
  h.canvas.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
  assert.notDeepEqual(camera.position.toArray(), framedPosition.toArray());
  const beforeDrag = camera.position.clone();
  h.canvas.dispatchEvent(pointerEvent(h.dom, 'pointerdown', { x: 100, y: 100, buttons: 1 }));
  h.canvas.dispatchEvent(pointerEvent(h.dom, 'pointermove', { x: 130, y: 120, buttons: 1 }));
  h.canvas.dispatchEvent(pointerEvent(h.dom, 'pointerup', { x: 130, y: 120, buttons: 0 }));
  assert.notDeepEqual(camera.position.toArray(), beforeDrag.toArray());
  assert.ok(h.canvas.width > 0 && h.canvas.height > 0);
  const renderCount = h.renders.length;
  h.scene.dispose();
  assert.equal(h.disconnected, 1);
  h.canvas.dispatchEvent(new h.dom.window.WheelEvent('wheel', { deltaY: -120, cancelable: true }));
  assert.equal(h.renders.length, renderCount);
  h.dom.window.close();
});

test('wheel zoom refreshes viewport-filtered permit instances and reports camera bounds', () => {
  const permits = Array.from({ length: 10000 }, (_, index) => ({
    id: `permit:${index}`, type: 'New', date: '2026-01-30',
    coordinates: [-74.21 + (index % 100) * 0.0008, 40.70 + Math.floor(index / 100) * 0.0007],
  }));
  const h = productionSceneHarness({ permits: { records: permits } });
  h.scene.setState(makeState({ viewBounds: { west: -74.18, south: 40.73, east: -74.17, north: 40.74 } }));
  const getVisibleCount = () => h.renders.at(-1).scene.children
    .find((child) => child.name === 'isometric-points')?.children
    .find((child) => child.userData.kind === 'permit')?.count ?? 0;
  const before = getVisibleCount();
  h.canvas.dispatchEvent(new h.dom.window.WheelEvent('wheel', { deltaY: 3000, cancelable: true }));
  assert.ok(getVisibleCount() > before);
  assert.ok(h.viewportUpdates.length > 0);
  const latestBounds = h.viewportUpdates.at(-1);
  assert.ok(latestBounds.east - latestBounds.west > 0.01);
  h.scene.dispose();
  h.dom.window.close();
});

test('resize refits the previous viewport to the new aspect and retains its visible data', () => {
  const permits = Array.from({ length: 10000 }, (_, index) => ({
    id: `permit:${index}`, type: 'New', date: '2026-01-30',
    coordinates: [-74.21 + (index % 100) * 0.0008, 40.70 + Math.floor(index / 100) * 0.0007],
  }));
  const h = productionSceneHarness({ permits: { records: permits } });
  h.resize(1600, 600);
  h.scene.setState(makeState({ viewBounds: { west: -74.18, south: 40.73, east: -74.17, north: 40.74 } }));
  const getVisibleCount = () => h.renders.at(-1).scene.children
    .find((child) => child.name === 'isometric-points')?.children
    .find((child) => child.userData.kind === 'permit')?.count ?? 0;
  const before = getVisibleCount();
  const previousViewport = h.viewportUpdates.at(-1);
  const camera = h.renders.at(-1).camera;
  const previousSpan = camera.top;
  const previousPosition = camera.position.clone();
  const updateCount = h.viewportUpdates.length;
  h.resize(1600, 600);
  assert.equal(camera.top, previousSpan);
  assert.deepEqual(camera.position.toArray(), previousPosition.toArray());
  assert.equal(h.viewportUpdates.length, updateCount);
  h.resize(390, 700);
  assert.ok(getVisibleCount() >= before);
  assert.ok(h.viewportUpdates.at(-1).west <= previousViewport.west);
  assert.ok(h.viewportUpdates.at(-1).east >= previousViewport.east);
  h.resize(1600, 600);
  assert.ok(Math.abs(camera.top - previousSpan) < 1);
  assert.ok(Math.abs(h.viewportUpdates.at(-1).west - previousViewport.west) < 0.0001);
  assert.ok(Math.abs(h.viewportUpdates.at(-1).south - previousViewport.south) < 0.0001);
  assert.ok(Math.abs(h.viewportUpdates.at(-1).east - previousViewport.east) < 0.0001);
  assert.ok(Math.abs(h.viewportUpdates.at(-1).north - previousViewport.north) < 0.0001);
  h.scene.dispose();
  h.dom.window.close();
});

test('outside pointer release ends a drag; cancel and unpressed movement never select or pan', () => {
  const h = productionSceneHarness({ oz: { type: 'FeatureCollection', features: [ozFeature] } });
  h.scene.setState(makeState());
  const camera = h.renders.at(-1).camera;
  const original = camera.position.clone();
  h.canvas.dispatchEvent(pointerEvent(h.dom, 'pointerdown', { x: 100, y: 100, id: 4 }));
  h.canvas.dispatchEvent(pointerEvent(h.dom, 'pointermove', { x: 130, y: 120, id: 4, buttons: 1 }));
  const dragging = camera.position.clone();
  h.dom.window.dispatchEvent(pointerEvent(h.dom, 'pointerup', { x: 130, y: 120, id: 4, buttons: 0 }));
  h.canvas.dispatchEvent(pointerEvent(h.dom, 'pointermove', { x: 160, y: 140, id: 4, buttons: 0 }));
  assert.notDeepEqual(dragging.toArray(), original.toArray());
  assert.deepEqual(camera.position.toArray(), dragging.toArray());

  h.canvas.dispatchEvent(pointerEvent(h.dom, 'pointerdown', { x: 400, y: 300, id: 5 }));
  h.dom.window.dispatchEvent(pointerEvent(h.dom, 'pointercancel', { x: 400, y: 300, id: 5, buttons: 0 }));
  const beforeUnpressedMove = camera.position.clone();
  h.canvas.dispatchEvent(pointerEvent(h.dom, 'pointermove', { x: 430, y: 330, id: 5, buttons: 0 }));
  assert.deepEqual(camera.position.toArray(), beforeUnpressedMove.toArray());
  assert.deepEqual(h.selected, []);
  h.scene.dispose();
  h.dom.window.close();
});

test('housing-site instances use the opt-in pink layer, preserve selection IDs, and dispose on replacement and destroy', () => {
  const site = housingSites[42];
  const selectedIndex = 42;
  const h = productionSceneHarness({ housingSites: { records: housingSites } });
  const state = makeState({ renderer: 'isometric', selectedId: site.id,
    visible: { ...makeState().visible, housingSites: true } });
  h.scene.setState(state);
  let scene = h.renders.at(-1).scene;
  let mesh = scene.children.find((child) => child.name === 'isometric-points')
    .children.find((child) => child.name === 'isometric-marker-housing_site');
  assert.ok(mesh?.isInstancedMesh);
  assert.equal(mesh.count, 1216);
  assert.equal(mesh.userData.appIds[selectedIndex], site.id);
  assert.equal(mesh.getColorAt(selectedIndex, new THREE.Color()).getStyle(), 'rgb(254,240,138)');
  assert.equal(mesh.getColorAt(0, new THREE.Color()).getStyle(), 'rgb(244,114,182)');

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  mesh.getMatrixAt(selectedIndex, matrix);
  position.setFromMatrixPosition(matrix);
  mesh.localToWorld(position).project(h.renders.at(-1).camera);
  const x = (position.x + 1) * 400;
  const y = (1 - position.y) * 300;
  h.canvas.dispatchEvent(pointerEvent(h.dom, 'pointerdown', { x, y }));
  h.canvas.dispatchEvent(pointerEvent(h.dom, 'pointerup', { x, y, buttons: 0 }));
  assert.deepEqual(h.selected, [site.id]);

  let replacedDisposals = 0;
  mesh.addEventListener('dispose', () => { replacedDisposals += 1; });
  h.scene.setState(makeState({ renderer: 'isometric', visible: { ...makeState().visible, housingSites: false } }));
  assert.equal(replacedDisposals, 1);

  h.scene.setState(state);
  scene = h.renders.at(-1).scene;
  mesh = scene.children.find((child) => child.name === 'isometric-points')
    .children.find((child) => child.name === 'isometric-marker-housing_site');
  let destroyDisposals = 0;
  mesh.addEventListener('dispose', () => { destroyDisposals += 1; });
  h.scene.dispose();
  assert.equal(destroyDisposals, 1);
  h.dom.window.close();
});

function permitMarker(h) {
  return h.renders.at(-1).scene.children.find((child) => child.name === 'isometric-points')
    .children.find((child) => child.userData.kind === 'permit');
}

test('isometric markers keep a constant on-screen size as the camera zooms', () => {
  const h = productionSceneHarness({ permits: { records: [permitRecord] } });
  h.scene.setState(makeState({ renderer: 'isometric' }));
  const pixels = () => permitMarker(h).geometry.parameters.radius / (2 * h.renders.at(-1).camera.top / 600);
  assert.ok(Math.abs(pixels() - 5) < 1e-9, `marker is ${pixels()} px`);
  const before = permitMarker(h).geometry.parameters.radius;
  h.canvas.dispatchEvent(new h.dom.window.WheelEvent('wheel', { deltaY: -700, cancelable: true }));
  assert.ok(permitMarker(h).geometry.parameters.radius < before);
  assert.ok(Math.abs(pixels() - 5) < 1e-9, `marker is ${pixels()} px after zoom`);
  h.scene.dispose();
  h.dom.window.close();
});

test('a marker inside a tall building footprint is selected instead of the building', () => {
  const tower = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[
    [-74.1705, 40.7295], [-74.1695, 40.7295], [-74.1695, 40.7305], [-74.1705, 40.7305], [-74.1705, 40.7295],
  ]] }, properties: { height: 400, appId: 'building:tower' } };
  const h = productionSceneHarness({ permits: { records: [permitRecord] } });
  h.scene.setState(makeState({ renderer: 'isometric', viewBounds: { west: -74.18, south: 40.725, east: -74.16, north: 40.735 } }));
  h.scene.setGeometry([tower]);
  const matrix = new THREE.Matrix4();
  const mesh = permitMarker(h);
  mesh.getMatrixAt(0, matrix);
  const position = new THREE.Vector3().setFromMatrixPosition(matrix);
  mesh.localToWorld(position).project(h.renders.at(-1).camera);
  const x = (position.x + 1) * 400;
  const y = (1 - position.y) * 300;
  h.canvas.dispatchEvent(pointerEvent(h.dom, 'pointerdown', { x, y }));
  h.canvas.dispatchEvent(pointerEvent(h.dom, 'pointerup', { x, y, buttons: 0 }));
  assert.deepEqual(h.selected, ['permit:1']);
  h.scene.dispose();
  h.dom.window.close();
});
