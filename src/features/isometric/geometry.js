import * as THREE from 'three';
import { filterPermits } from '../permits/filter.js';
import { projectLocalMeters } from './projection.js';
import { mergeCatalog, unreplacedFeatures } from '../../shared/catalog-merge.js';

export const NEWARK_ORIGIN = [-74.1724, 40.7357];
export const MAX_VISIBLE_BUILDINGS = 2500;
export const MARKER_PIXEL_RADIUS = 5;
const DEFAULT_MARKER_RADIUS = 95;

// Markers keep a fixed on-screen size, like the 2D map's circles, instead of a fixed world size.
export function markerWorldRadius(cameraSpan, viewportHeight, pixelRadius = MARKER_PIXEL_RADIUS) {
  if (!(cameraSpan > 0) || !(viewportHeight > 0)) return DEFAULT_MARKER_RADIUS;
  return (2 * cameraSpan / viewportHeight) * pixelRadius;
}

function geometryPoints(geometry) {
  if (!geometry || !['Polygon', 'MultiPolygon'].includes(geometry.type) || !Array.isArray(geometry.coordinates)) return [];
  const points = [];
  const visit = (value) => {
    if (!Array.isArray(value)) return;
    if (value.length >= 2 && Number.isFinite(value[0]) && Number.isFinite(value[1])) {
      points.push(value);
      return;
    }
    for (const child of value) visit(child);
  };
  visit(geometry.coordinates);
  return points;
}

function intersectsBounds(geometry, bounds) {
  if (!bounds || !['west', 'south', 'east', 'north'].every((key) => Number.isFinite(bounds[key]))) return true;
  const points = geometryPoints(geometry);
  if (!points.length) return false;
  const longitudes = points.map(([longitude]) => longitude);
  const latitudes = points.map(([, latitude]) => latitude);
  return Math.max(...longitudes) >= bounds.west && Math.min(...longitudes) <= bounds.east &&
    Math.max(...latitudes) >= bounds.south && Math.min(...latitudes) <= bounds.north;
}

export function selectVisibleBuildings(features, bounds, limit = MAX_VISIBLE_BUILDINGS) {
  const cap = Math.max(0, Math.min(MAX_VISIBLE_BUILDINGS, Number.isInteger(limit) ? limit : MAX_VISIBLE_BUILDINGS));
  if (!Array.isArray(features) || cap === 0) return [];
  const selected = [];
  for (const feature of features) {
    if (!intersectsBounds(feature?.geometry, bounds)) continue;
    selected.push(feature);
    if (selected.length >= cap) break;
  }
  return selected;
}

function polygonsFor(geometry) {
  if (geometry?.type === 'Polygon') return [geometry.coordinates];
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

function makePath(ring, PathType, origin) {
  if (!Array.isArray(ring) || ring.length < 4 || ring.some((point) => !Array.isArray(point) || point.length < 2 || !point.slice(0, 2).every(Number.isFinite))) return null;
  const path = new PathType();
  ring.forEach((point, index) => {
    const [x, y] = projectLocalMeters(point, origin);
    if (index === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  });
  path.closePath();
  return path;
}

export function footprintShapes(feature, origin = NEWARK_ORIGIN) {
  const result = [];
  for (const rings of polygonsFor(feature?.geometry)) {
    const outer = makePath(rings?.[0], THREE.Shape, origin);
    if (!outer) continue;
    for (const holeRing of rings.slice(1)) {
      const hole = makePath(holeRing, THREE.Path, origin);
      if (hole) outer.holes.push(hole);
    }
    result.push(outer);
  }
  return result;
}

function featureCollectionFeatures(value) {
  return value?.type === 'FeatureCollection' && Array.isArray(value.features) ? value.features : [];
}

function importedFeatures(records, kind) {
  return (Array.isArray(records) ? records : []).filter((record) =>
    ['Polygon', 'MultiPolygon'].includes(record?.geometry?.type)).map((record) => ({
    type: 'Feature', id: record.id, geometry: record.geometry,
    properties: { ...record, appId: record.id, kind: record.kind ?? kind },
  }));
}

function disposeObjectResources(object) {
  const dispose = (child) => {
    child.geometry?.dispose?.();
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materials) material?.dispose?.();
    if (child.isInstancedMesh) child.dispose();
  };
  if (object.traverse) object.traverse(dispose);
  else dispose(object);
}

function replaceDynamicGroup(scene, groupName, populate) {
  const oldGroups = scene.children.filter((child) => child.name === groupName);
  for (const group of oldGroups) {
    scene.remove(group);
    disposeObjectResources(group);
  }
  const group = new THREE.Group();
  group.name = groupName;
  populate(group);
  scene.add(group);
  return group;
}

// Rebuilding means re-filtering every permit and reallocating GPU buffers, so keep the group until an input changes.
function refreshDynamicGroup(scene, groupName, inputs, populate) {
  const existing = scene.children.find((child) => child.name === groupName);
  const previous = existing?.userData.refreshInputs;
  if (previous?.length === inputs.length && inputs.every((input, index) => Object.is(input, previous[index]))) return existing;
  const group = replaceDynamicGroup(scene, groupName, populate);
  group.userData.refreshInputs = inputs;
  return group;
}

const ZONE_STYLE = {
  boundary: { color: '#cbd5e1', width: 12 }, oz: { color: '#22c55e', width: 8 },
  uez: { color: '#f59e0b', width: 8 }, pilot: { color: '#06b6d4', width: 8 },
  municipalities: { color: '#e879f9', width: 10 },
};

function addPolygonLines(group, feature, kind, color, width, origin) {
  for (const polygon of polygonsFor(feature.geometry)) {
    for (const ring of polygon) {
      if (!Array.isArray(ring) || ring.length < 2 || ring.some((point) => !Array.isArray(point) || !point.slice(0, 2).every(Number.isFinite))) continue;
      const points = ring.map((point) => {
        const [x, y] = projectLocalMeters(point, origin);
        return new THREE.Vector3(x, y, 2);
      });
      const geometry = new THREE.BufferGeometry().setFromPoints(points);
      const material = new THREE.LineBasicMaterial({ color, linewidth: width });
      const line = new THREE.LineLoop(geometry, material);
      line.userData = { ...(line.userData ?? {}), appId: feature.properties?.appId, kind };
      group.add(line);
    }
  }
}

export function refreshZoneOutlines(scene, datasets, state, origin = NEWARK_ORIGIN) {
  const visible = state?.visible ?? {};
  const inputs = [datasets, ...origin, ...Object.keys(ZONE_STYLE).map((kind) => visible[kind] === false),
    state?.imports?.pilot, state?.imports?.municipalities];
  return refreshDynamicGroup(scene, 'isometric-zones', inputs, (group) => {
    for (const kind of Object.keys(ZONE_STYLE)) {
      if (visible[kind] === false) continue;
      let sources = [featureCollectionFeatures(datasets?.[kind])];
      if (kind === 'pilot') sources = [unreplacedFeatures(sources[0], state?.imports?.pilot), importedFeatures(state?.imports?.pilot, kind)];
      if (kind === 'municipalities') {
        const imported = importedFeatures(state?.imports?.municipalities, kind);
        if (imported.length) sources = [imported];
      }
      const { color, width } = ZONE_STYLE[kind];
      for (const feature of sources.flat()) addPolygonLines(group, feature, kind, color, width, origin);
    }
  });
}

function recordsForKind(dataset, imports) {
  return mergeCatalog(Array.isArray(dataset) ? dataset : dataset?.records, imports);
}

function coordinateFor(record) {
  if (Array.isArray(record?.coordinates) && record.coordinates.length >= 2 && record.coordinates.slice(0, 2).every(Number.isFinite)) return record.coordinates;
  if (record?.geometry?.type === 'Point' && Array.isArray(record.geometry.coordinates)) return record.geometry.coordinates;
  return null;
}

export function refreshPointMarkers(scene, datasets, state, origin = NEWARK_ORIGIN, markerRadius = DEFAULT_MARKER_RADIUS) {
  const inputs = [datasets, ...origin, markerRadius,
    state?.permitFilter?.type, state?.permitFilter?.from, state?.permitFilter?.to, state?.projectStatus,
    state?.visible?.permits, state?.visible?.projects, state?.visible?.vacancies, state?.visible?.housingSites,
    state?.imports?.projects, state?.imports?.vacancies,
    state?.viewBounds?.west, state?.viewBounds?.south, state?.viewBounds?.east, state?.viewBounds?.north];
  return refreshDynamicGroup(scene, 'isometric-points', inputs, (group) => {
    const permitResult = filterPermits(datasets?.permits?.records ?? [], state?.permitFilter ?? {});
    const permits = permitResult.ok && state?.visible?.permits !== false ? permitResult.records : [];
    const projects = state?.visible?.projects === false ? [] : recordsForKind(datasets?.projects, state?.imports?.projects)
      .filter((record) => state?.projectStatus === 'all' || !state?.projectStatus || record.status === state.projectStatus);
    const vacancies = state?.visible?.vacancies === false ? [] : recordsForKind(datasets?.vacancies, state?.imports?.vacancies);
    const polygonVacancies = vacancies.filter((record) => ['Polygon', 'MultiPolygon'].includes(record?.geometry?.type) &&
      selectVisibleBuildings([record], state?.viewBounds, 1).length > 0);
    for (const record of polygonVacancies) {
      for (const shape of footprintShapes(record, origin)) {
        const geometry = new THREE.ShapeGeometry(shape);
        const material = new THREE.MeshBasicMaterial({ color: '#fb923c', transparent: true, opacity: 0.45,
          depthWrite: false, side: THREE.DoubleSide });
        const polygon = new THREE.Mesh(geometry, material);
        polygon.position.z = 4;
        polygon.renderOrder = 2;
        polygon.userData = { appId: record.id, kind: 'vacancy' };
        polygon.name = 'isometric-marker-vacancy-area';
        group.add(polygon);
      }
    }
    const entries = [
      ['permit', permits, '#38bdf8'],
      ['project', projects, '#a78bfa'],
      ['vacancy', vacancies.filter((record) => !['Polygon', 'MultiPolygon'].includes(record?.geometry?.type)), '#fb923c'],
      ['housing_site', state?.visible?.housingSites === true ? recordsForKind(datasets?.housingSites, []) : [], '#f472b6'],
    ];
    const bounds = state?.viewBounds;
    const visibleRecord = (record) => {
      const coordinates = coordinateFor(record);
      if (!coordinates) return false;
      if (!bounds || !['west', 'south', 'east', 'north'].every((key) => Number.isFinite(bounds[key]))) return true;
      return coordinates[0] >= bounds.west && coordinates[0] <= bounds.east &&
        coordinates[1] >= bounds.south && coordinates[1] <= bounds.north;
    };
    const transform = new THREE.Object3D();
    for (const [kind, records, color] of entries) {
      const inView = records.filter(visibleRecord);
      if (!inView.length) continue;
      const geometry = new THREE.SphereGeometry(markerRadius, 8, 6);
      // Points sit inside building footprints, so draw them over the extrusions rather than hiding them.
      const material = new THREE.MeshBasicMaterial({ color, depthTest: false });
      const mesh = new THREE.InstancedMesh(geometry, material, inView.length);
      mesh.renderOrder = 3;
      mesh.name = `isometric-marker-${kind}`;
      mesh.userData = { appIds: inView.map((record) => record.id), kind };
      inView.forEach((record, index) => {
        const [x, y] = projectLocalMeters(coordinateFor(record), origin);
        transform.position.set(x, y, markerRadius);
        transform.updateMatrix();
        mesh.setMatrixAt(index, transform.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      group.add(mesh);
    }
  });
}

export function disposeObjectTree(object) {
  disposeObjectResources(object);
}
