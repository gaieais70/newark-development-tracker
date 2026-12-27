import * as THREE from 'three';
import {
  MAX_VISIBLE_BUILDINGS, NEWARK_ORIGIN, disposeObjectTree, footprintShapes, markerWorldRadius,
  refreshPointMarkers, refreshZoneOutlines, selectVisibleBuildings,
} from './geometry.js';
import { projectLocalMeters, unprojectLocalMeters } from './projection.js';

const GROUND_SIZE = 50000;
const INITIAL_CAMERA_SPAN = 18000;
const MIN_CAMERA_SPAN = 250;
const MAX_CAMERA_SPAN = 50000;
const ZONE_COLORS = { boundary: '#cbd5e1', oz: '#22c55e', uez: '#f59e0b', pilot: '#06b6d4', municipalities: '#e879f9' };

function disposeGroup(scene, group) {
  if (!group) return;
  scene.remove(group);
  disposeObjectTree(group);
}

function addGround(scene) {
  const geometry = new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE);
  const material = new THREE.MeshLambertMaterial({ color: '#17202d' });
  const ground = new THREE.Mesh(geometry, material);
  ground.name = 'isometric-ground';
  ground.position.z = -8;
  ground.userData.nonSelectable = true;
  scene.add(ground);
}

function buildingGroup(scene, features) {
  const group = new THREE.Group();
  group.name = 'isometric-buildings';
  let skippedFeatures = 0;
  for (const feature of features) {
    const shapes = footprintShapes(feature);
    if (!shapes.length) { skippedFeatures += 1; continue; }
    const rawHeight = feature?.properties?.height;
    const height = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : 3;
    const appId = feature?.properties?.appId ?? feature?.id ?? null;
    for (const shape of shapes) {
      try {
        const geometry = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 });
        const material = new THREE.MeshLambertMaterial({ color: '#94a3b8' });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.userData = { appId, kind: 'building' };
        group.add(mesh);
      } catch {
        // A malformed footprint is skipped without preventing the rest of the bounded scene.
        skippedFeatures += 1;
      }
    }
  }
  group.userData.skippedFeatures = skippedFeatures;
  scene.add(group);
  return group;
}

export function getSelectableObjects(scene, { includeHidden = false } = {}) {
  const selected = [];
  for (const rootName of ['isometric-buildings', 'isometric-points', 'isometric-zones']) {
    const root = scene.children.find((child) => child.name === rootName);
    if (!root) continue;
    root.traverse((object) => {
      if (object === root || !object.geometry || (!object.userData?.appId && !Array.isArray(object.userData?.appIds))) return;
      let ancestor = object;
      while (ancestor) {
        if (!includeHidden && !ancestor.visible) return;
        ancestor = ancestor.parent;
      }
      selected.push(object);
    });
  }
  return selected;
}

// Markers draw over buildings and each other, so depth order does not match what the pointer is on.
// Prefer any marker, and among overlapping markers the one centred nearest the pointer.
function closestMarkerHit(hits, ray) {
  const matrix = new THREE.Matrix4();
  const center = new THREE.Vector3();
  let best = null;
  let bestDistance = Infinity;
  for (const hit of hits) {
    if (!hit.object.isInstancedMesh || !Number.isInteger(hit.instanceId)) continue;
    hit.object.getMatrixAt(hit.instanceId, matrix);
    center.setFromMatrixPosition(matrix).applyMatrix4(hit.object.matrixWorld);
    const distance = ray.distanceSqToPoint(center);
    if (distance < bestDistance) { best = hit; bestDistance = distance; }
  }
  return best;
}

export function makeThreeScene({ container, onSelect, onViewportChange, makeResizeObserver, datasets,
  makeRenderer = (options) => new THREE.WebGLRenderer(options) }) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#111827');
  const camera = new THREE.OrthographicCamera(-INITIAL_CAMERA_SPAN, INITIAL_CAMERA_SPAN,
    INITIAL_CAMERA_SPAN, -INITIAL_CAMERA_SPAN, 0.1, 100000);
  camera.position.set(16000, -19000, 22000);
  camera.up.set(0, 0, 1);
  camera.lookAt(0, 0, 0);
  scene.add(new THREE.AmbientLight('#ffffff', 1.7));
  const keyLight = new THREE.DirectionalLight('#ffffff', 1.4);
  keyLight.position.set(-8000, 9000, 18000);
  scene.add(keyLight);
  addGround(scene);

  const renderer = makeRenderer({ antialias: true, alpha: false });
  let disposed = false;
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
  renderer.domElement.setAttribute('aria-label', 'Independent isometric view of Newark development data');
  renderer.domElement.tabIndex = 0;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  container.append(renderer.domElement);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let cameraSpan = INITIAL_CAMERA_SPAN;
  const markerRadius = () => markerWorldRadius(cameraSpan, container.clientHeight);
  let target = new THREE.Vector3(0, 0, 0);
  const cameraOffsetDirection = new THREE.Vector3(1, -1.2, 1.4).normalize();
  let boundsKey;
  let hasBoundsFrame = false;
  let latestState = {};
  let resizeFramePoints = null;
  let observedSizeKey;
  function boundsSignature(bounds) {
    return `${bounds.west},${bounds.south},${bounds.east},${bounds.north}`;
  }

  function getCameraFootprint() {
    camera.updateMatrixWorld(true);
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const points = [];
    for (const [x, y] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      raycaster.setFromCamera(new THREE.Vector2(x, y), camera);
      const point = raycaster.ray.intersectPlane(plane, new THREE.Vector3());
      if (point) points.push(point);
    }
    return points.length === 4 ? points : null;
  }

  function boundsForFootprint(points) {
    if (!points?.length) return null;
    const eastings = points.map((point) => point.x);
    const northings = points.map((point) => point.y);
    const southwest = unprojectLocalMeters([Math.min(...eastings), Math.min(...northings)], NEWARK_ORIGIN);
    const northeast = unprojectLocalMeters([Math.max(...eastings), Math.max(...northings)], NEWARK_ORIGIN);
    return { west: southwest[0], south: southwest[1], east: northeast[0], north: northeast[1] };
  }

  function getCameraBounds() { return boundsForFootprint(getCameraFootprint()); }

  function notifyViewportChange({ preserveResizeFrame = true } = {}) {
    if (!hasBoundsFrame || disposed) return;
    const footprint = getCameraFootprint();
    const bounds = boundsForFootprint(footprint);
    if (!bounds) return;
    if (preserveResizeFrame) resizeFramePoints = footprint.map((point) => point.clone());
    boundsKey = boundsSignature(bounds);
    latestState = { ...latestState, viewBounds: bounds };
    refreshPointMarkers(scene, datasets, latestState, NEWARK_ORIGIN, markerRadius());
    applyVisualState(latestState);
    render();
    onViewportChange?.(bounds);
  }
  function updateCameraFrustum() {
    const width = Math.max(1, container.clientWidth || 1);
    const height = Math.max(1, container.clientHeight || 1);
    const aspect = width / height;
    camera.left = -cameraSpan * aspect;
    camera.right = cameraSpan * aspect;
    camera.top = cameraSpan;
    camera.bottom = -cameraSpan;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  }
  const render = () => {
    if (disposed) return;
    renderer.render(scene, camera);
  };
  function fitCameraToFootprint(points) {
    if (!points?.length) return;
    camera.updateMatrixWorld(true);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    let halfWidth = 0;
    let halfHeight = 0;
    for (const point of points) {
      const offset = point.clone().sub(target);
      halfWidth = Math.max(halfWidth, Math.abs(offset.dot(right)));
      halfHeight = Math.max(halfHeight, Math.abs(offset.dot(up)));
    }
    const aspect = Math.max(0.1, (container.clientWidth || 1) / (container.clientHeight || 1));
    cameraSpan = Math.min(MAX_CAMERA_SPAN, Math.max(MIN_CAMERA_SPAN, Math.max(halfHeight, halfWidth / aspect) * 1.001));
    camera.position.copy(target).addScaledVector(cameraOffsetDirection, cameraSpan * 2.2);
    camera.lookAt(target);
    updateCameraFrustum();
  }

  const resize = () => {
    const width = Math.max(1, container.clientWidth || 1);
    const height = Math.max(1, container.clientHeight || 1);
    const sizeKey = `${width}x${height}`;
    if (sizeKey === observedSizeKey) return;
    observedSizeKey = sizeKey;
    const preservedFootprint = hasBoundsFrame ? resizeFramePoints?.map((point) => point.clone()) : null;
    updateCameraFrustum();
    // Preserve the last intentional footprint and target across aspect changes; observer repeats at the same size are no-ops.
    if (preservedFootprint) {
      fitCameraToFootprint(preservedFootprint);
      notifyViewportChange({ preserveResizeFrame: false });
    }
    else render();
  };
  const observer = makeResizeObserver(resize);
  observer.observe(container);
  resize();

  function frameToBounds(bounds, force = false) {
    if (!bounds || !['west', 'south', 'east', 'north'].every((key) => Number.isFinite(bounds[key]))) return;
    const key = boundsSignature(bounds);
    if (!force && key === boundsKey) return;
    const southwest = projectLocalMeters([bounds.west, bounds.south], NEWARK_ORIGIN);
    const northeast = projectLocalMeters([bounds.east, bounds.north], NEWARK_ORIGIN);
    target.set((southwest[0] + northeast[0]) / 2, (southwest[1] + northeast[1]) / 2, 0);
    const width = Math.abs(northeast[0] - southwest[0]);
    const height = Math.abs(northeast[1] - southwest[1]);
    const aspect = Math.max(0.1, (container.clientWidth || 1) / (container.clientHeight || 1));
    cameraSpan = Math.max(MIN_CAMERA_SPAN, Math.min(MAX_CAMERA_SPAN, Math.max(height / 2, width / (2 * aspect)) * 1.25));
    camera.position.copy(target).addScaledVector(cameraOffsetDirection, cameraSpan * 2.2);
    camera.lookAt(target);
    hasBoundsFrame = true;
    updateCameraFrustum();
    notifyViewportChange();
  }

  function panByWorld(horizontal, vertical, notify = true) {
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const delta = right.multiplyScalar(horizontal).add(up.multiplyScalar(vertical));
    target.add(delta);
    camera.position.add(delta);
    camera.lookAt(target);
    render();
    if (notify) notifyViewportChange();
  }

  function panByPixels(dx, dy) {
    const width = Math.max(1, container.clientWidth || 1);
    const height = Math.max(1, container.clientHeight || 1);
    panByWorld(-dx * 2 * cameraSpan * (width / height) / width, dy * 2 * cameraSpan / height, false);
  }

  function zoom(factor) {
    cameraSpan = Math.min(MAX_CAMERA_SPAN, Math.max(MIN_CAMERA_SPAN, cameraSpan * factor));
    camera.position.copy(target).addScaledVector(cameraOffsetDirection, cameraSpan * 2.2);
    camera.lookAt(target);
    updateCameraFrustum();
    render();
    notifyViewportChange();
  }

  let pointerStart;
  let pointerDragged = false;
  const eventTarget = renderer.domElement.ownerDocument?.defaultView ?? renderer.domElement;
  const releasePointerCapture = (pointerId) => {
    if (Number.isFinite(pointerId)) {
      try { renderer.domElement.releasePointerCapture?.(pointerId); } catch { /* Capture may already be released. */ }
    }
  };
  const onPointerDown = (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    if (pointerStart) return;
    const pointerId = Number.isFinite(event.pointerId) ? event.pointerId : 'mouse';
    pointerStart = { id: pointerId, type: event.pointerType, x: event.clientX, y: event.clientY,
      lastX: event.clientX, lastY: event.clientY };
    pointerDragged = false;
    if (Number.isFinite(event.pointerId)) {
      try { renderer.domElement.setPointerCapture?.(event.pointerId); } catch { /* The window listeners remain the fallback. */ }
    }
  };
  const onPointerMove = (event) => {
    if (!pointerStart) return;
    const pointerId = Number.isFinite(event.pointerId) ? event.pointerId : 'mouse';
    if (pointerId !== pointerStart.id) return;
    if (pointerStart.type !== 'touch' && event.buttons === 0) {
      const id = pointerStart.id;
      const wasDragged = pointerDragged;
      pointerStart = undefined;
      pointerDragged = false;
      releasePointerCapture(id);
      if (wasDragged) notifyViewportChange();
      return;
    }
    const dx = event.clientX - pointerStart.lastX;
    const dy = event.clientY - pointerStart.lastY;
    if (Math.abs(event.clientX - pointerStart.x) + Math.abs(event.clientY - pointerStart.y) > 3) pointerDragged = true;
    if (pointerDragged) panByPixels(dx, dy);
    pointerStart.lastX = event.clientX;
    pointerStart.lastY = event.clientY;
  };
  const onPointerUp = (event) => {
    if (!pointerStart) return;
    const pointerId = Number.isFinite(event.pointerId) ? event.pointerId : 'mouse';
    if (pointerId !== pointerStart.id) return;
    const wasDragged = pointerDragged;
    const activePointer = pointerStart;
    pointerStart = undefined;
    pointerDragged = false;
    releasePointerCapture(activePointer.id);
    if (wasDragged) notifyViewportChange();
    if (wasDragged) return;
    const rect = renderer.domElement.getBoundingClientRect();
    const right = rect.right ?? rect.left + rect.width;
    const bottom = rect.bottom ?? rect.top + rect.height;
    if (event.clientX < rect.left || event.clientX > right || event.clientY < rect.top || event.clientY > bottom) return;
    if (!rect.width || !rect.height) return;
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(getSelectableObjects(scene), false);
    const hit = closestMarkerHit(hits, raycaster.ray) ?? hits[0];
    if (!hit) return;
    const id = hit.object.isInstancedMesh ? hit.object.userData.appIds?.[hit.instanceId] : hit.object.userData?.appId;
    if (typeof id === 'string' && id) onSelect(id);
  };
  const onPointerCancel = (event) => {
    if (!pointerStart) return;
    const pointerId = Number.isFinite(event.pointerId) ? event.pointerId : 'mouse';
    if (pointerId !== pointerStart.id) return;
    const activePointer = pointerStart;
    const wasDragged = pointerDragged;
    pointerStart = undefined;
    pointerDragged = false;
    releasePointerCapture(activePointer.id);
    if (wasDragged) notifyViewportChange();
  };
  const onWheel = (event) => { event.preventDefault(); zoom(Math.exp(event.deltaY * 0.001)); };
  const onKeyDown = (event) => {
    const pan = Math.max(80, cameraSpan * 0.08);
    const panKeys = { ArrowLeft: [pan, 0], a: [pan, 0], ArrowRight: [-pan, 0], d: [-pan, 0],
      ArrowUp: [0, pan], w: [0, pan], ArrowDown: [0, -pan], s: [0, -pan] };
    if (event.key === '+' || event.key === '=') zoom(0.85);
    else if (event.key === '-' || event.key === '_') zoom(1.18);
    else if (panKeys[event.key]) { event.preventDefault(); panByWorld(...panKeys[event.key]); }
    else return;
    event.preventDefault();
  };
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  eventTarget.addEventListener('pointermove', onPointerMove);
  eventTarget.addEventListener('pointerup', onPointerUp);
  eventTarget.addEventListener('pointercancel', onPointerCancel);
  renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
  renderer.domElement.addEventListener('keydown', onKeyDown);
  renderer.domElement.style.touchAction = 'none';

  let buildings;
  const applyVisualState = (state) => {
    if (buildings) buildings.visible = state?.visible?.buildings !== false;
    const selectedId = state?.selectedId;
    for (const object of getSelectableObjects(scene, { includeHidden: true })) {
      if (object.isInstancedMesh) {
        const color = new THREE.Color(object.userData.kind === 'permit' ? '#38bdf8' :
          object.userData.kind === 'project' ? '#a78bfa' : object.userData.kind === 'housing_site' ? '#f472b6' : '#fb923c');
        const selectedColor = new THREE.Color('#fef08a');
        object.userData.appIds.forEach((id, index) => object.setColorAt(index, id === selectedId ? selectedColor : color));
        if (object.instanceColor) object.instanceColor.needsUpdate = true;
      } else if (object.material?.color) {
        const kind = object.userData.kind;
        const baseColor = kind === 'building' ? '#94a3b8' : kind === 'vacancy' ? '#fb923c' : ZONE_COLORS[kind] ?? '#94a3b8';
        object.material.color.set(object.userData.appId === selectedId ? '#fef08a' : baseColor);
      }
    }
  };
  return {
    canvas: renderer.domElement,
    setGeometry(features) {
      if (disposed) return;
      disposeGroup(scene, buildings);
      buildings = buildingGroup(scene, features.slice(0, MAX_VISIBLE_BUILDINGS));
      applyVisualState(latestState);
      render();
      return buildings.userData.skippedFeatures;
    },
    setState(state) {
      if (disposed) return;
      latestState = state;
      frameToBounds(state?.viewBounds);
      latestState = { ...latestState, viewBounds: getCameraBounds() ?? state?.viewBounds };
      refreshZoneOutlines(scene, datasets, state, NEWARK_ORIGIN);
      refreshPointMarkers(scene, datasets, latestState, NEWARK_ORIGIN, markerRadius());
      applyVisualState(latestState);
      render();
    },
    restoreViewBounds(bounds) {
      if (disposed) return;
      frameToBounds(bounds, true);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (pointerStart) releasePointerCapture(pointerStart.id);
      pointerStart = undefined;
      observer.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      eventTarget.removeEventListener('pointermove', onPointerMove);
      eventTarget.removeEventListener('pointerup', onPointerUp);
      eventTarget.removeEventListener('pointercancel', onPointerCancel);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('keydown', onKeyDown);
      for (const child of [...scene.children]) disposeGroup(scene, child);
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

function createBuildingStatus(container) {
  let element;
  return {
    set(message) {
      if (!container?.ownerDocument) return;
      if (!element) {
        element = container.ownerDocument.createElement('div');
        element.dataset.isometricStatus = '';
        element.setAttribute('role', 'status');
        element.setAttribute('aria-live', 'polite');
        container.append(element);
      }
      element.textContent = message;
    },
    clear() { element?.remove(); element = undefined; },
    remove() { element?.remove(); element = undefined; },
  };
}

function buildingFeatures(data) {
  if (data?.type === 'FeatureCollection' && Array.isArray(data.features)) return data.features;
  if (Array.isArray(data?.features)) return data.features;
  if (data?.value?.type === 'FeatureCollection' && Array.isArray(data.value.features)) return data.value.features;
  if (data?.value && Array.isArray(data.value.features)) return data.value.features;
  return [];
}

export async function createIsometricView({
  container, loadBuildings, datasets, store, makeScene = makeThreeScene,
  makeResizeObserver = (callback) => globalThis.ResizeObserver ? new ResizeObserver(callback) : ({ observe() {}, disconnect() {} }),
}) {
  let destroyed = false;
  let buildingsPromise;
  let buildingData;
  let buildingError = false;
  let latestState = store.getState();
  let cameraViewBounds;
  let lastGeometryKey;
  const status = createBuildingStatus(container);
  const scene = makeScene({ container, datasets, makeResizeObserver,
    onSelect: (id) => store.dispatch({ type: 'SELECT', id }),
    onViewportChange: (bounds) => {
      cameraViewBounds = bounds;
      latestState = { ...latestState, viewBounds: bounds };
      refreshBuildings(latestState);
    },
  });
  if (scene.canvas && scene.canvas.parentNode !== container) container.append(scene.canvas);

  async function ensureBuildings(state) {
    if (destroyed || buildingError || buildingData || state.visible?.buildings === false || state.renderer !== 'isometric') return;
    if (!buildingsPromise) {
      buildingsPromise = Promise.resolve().then(() => loadBuildings()).then((data) => {
        if (destroyed) return;
        buildingData = data;
        buildingError = false;
        status.clear();
      }).catch((error) => {
        if (destroyed) return;
        buildingError = true;
        status.set(`Buildings unavailable: ${error?.message ?? 'data could not be loaded'}. Zones and project markers remain available.`);
      });
    }
    await buildingsPromise;
  }

  function refreshBuildings(state) {
    if (!buildingData || destroyed) return;
    const features = selectVisibleBuildings(buildingFeatures(buildingData), state.viewBounds, MAX_VISIBLE_BUILDINGS);
    const key = `${state.viewBounds?.west},${state.viewBounds?.south},${state.viewBounds?.east},${state.viewBounds?.north}:${features.map((feature) => feature?.properties?.appId ?? feature?.id ?? '').join('|')}`;
    if (key === lastGeometryKey) return;
    lastGeometryKey = key;
    const skipped = scene.setGeometry(features);
    if (Number.isInteger(skipped) && skipped > 0) status.set(`${skipped} malformed building footprint${skipped === 1 ? '' : 's'} skipped.`);
  }

  function setState(state = store.getState()) {
    if (destroyed) return;
    const previousState = latestState;
    const nextState = { ...state, viewBounds: cameraViewBounds ?? state.viewBounds };
    const retryRequested = buildingError && previousState.visible?.buildings === false &&
      nextState.visible?.buildings !== false && nextState.renderer === 'isometric';
    if (retryRequested) {
      buildingError = false;
      buildingsPromise = undefined;
      status.clear();
    }
    latestState = nextState;
    scene.setState(latestState);
    return ensureBuildings(latestState).then(() => {
      if (destroyed) return;
      refreshBuildings(latestState);
    });
  }

  function restoreViewBounds(bounds) {
    if (destroyed) return;
    scene.restoreViewBounds?.(bounds);
    latestState = { ...latestState, viewBounds: cameraViewBounds ?? bounds };
  }

  await setState(latestState);
  return {
    setState,
    restoreViewBounds,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      status.remove();
      scene.dispose();
    },
  };
}
