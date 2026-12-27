export const initialState = Object.freeze({
  renderer: 'map',
  basemap: 'street',
  selectedId: null,
  mapPitch3d: false,
  visible: Object.freeze({ boundary: true, oz: false, uez: false, pilot: false, municipalities: false,
    permits: false, projects: true, vacancies: true, buildings: true, census: false, housingSites: false }),
  permitFilter: Object.freeze({ type: 'All', from: null, to: null }),
  projectStatus: 'all',
  censusView: Object.freeze({ metric: 'median_hh_income', year: 2023 }),
  viewBounds: Object.freeze({ west: -74.25, south: 40.68, east: -74.09, north: 40.78 }),
  geography: 'Essex County census tracts',
  imports: Object.freeze({ projects: Object.freeze([]), vacancies: Object.freeze([]), pilot: Object.freeze([]),
    pilotAgreements: Object.freeze([]), municipalities: Object.freeze([]) }),
});

const importKeys = { projects: 'projects', vacancies: 'vacancies', pilot: 'pilot',
  'pilot-agreements': 'pilotAgreements', municipalities: 'municipalities' };
const basemaps = new Set(['street', 'satellite', 'dark']);
const renderers = new Set(['map', 'isometric']);
const metrics = new Set(['median_hh_income', 'median_gross_rent', 'total_pop', 'renter_share']);
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const finiteBounds = (bounds) => record(bounds) && ['west', 'south', 'east', 'north'].every((key) => Number.isFinite(bounds[key])) &&
  bounds.west < bounds.east && bounds.south < bounds.north;
function freezeState(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeState(child);
    Object.freeze(value);
  }
  return value;
}

function reduceAction(state, action) {
  if (!record(action) || typeof action.type !== 'string') throw new TypeError('Action must have a type.');
  switch (action.type) {
    case 'SELECT':
      if (action.id !== null && (typeof action.id !== 'string' || !action.id)) throw new TypeError('Selection id must be a non-empty string or null.');
      return { ...state, selectedId: action.id };
    case 'SET_LAYER':
      if (typeof action.layer !== 'string' || !Object.hasOwn(state.visible, action.layer) || typeof action.visible !== 'boolean') throw new TypeError('Layer visibility requires a known layer and boolean visible value.');
      return { ...state, visible: { ...state.visible, [action.layer]: action.visible } };
    case 'SET_BASEMAP':
      if (!basemaps.has(action.basemap)) throw new TypeError('Basemap must be street, satellite, or dark.');
      return { ...state, basemap: action.basemap };
    case 'SET_RENDERER':
      if (!renderers.has(action.renderer)) throw new TypeError('Renderer must be map or isometric.');
      return { ...state, renderer: action.renderer };
    case 'SET_MAP_PITCH_3D':
      if (typeof action.enabled !== 'boolean') throw new TypeError('3D pitch enabled must be boolean.');
      return { ...state, mapPitch3d: action.enabled };
    case 'SET_VIEW_BOUNDS':
      if (!finiteBounds(action.bounds)) throw new TypeError('View bounds must have finite west/south/east/north values.');
      return { ...state, viewBounds: { ...action.bounds } };
    case 'SET_PERMIT_FILTER': {
      const filter = action.filter;
      if (!record(filter) || typeof filter.type !== 'string' || (filter.from !== null && typeof filter.from !== 'string') ||
        (filter.to !== null && typeof filter.to !== 'string')) {
        throw new TypeError('Permit filter requires a type and nullable date strings.');
      }
      return { ...state, permitFilter: { type: filter.type, from: filter.from, to: filter.to } };
    }
    case 'SET_PROJECT_STATUS':
      if (typeof action.status !== 'string') throw new TypeError('Project status must be a string.');
      return { ...state, projectStatus: action.status };
    case 'SET_CENSUS_VIEW':
      if (!record(action.view) || !metrics.has(action.view.metric) || !Number.isInteger(action.view.year)) throw new TypeError('Census view needs a supported metric and integer year.');
      return { ...state, censusView: { ...action.view } };
    case 'SET_IMPORT': {
      if (typeof action.kind !== 'string' || !Object.hasOwn(importKeys, action.kind) || !Array.isArray(action.records) ||
        !action.records.every((item) => record(item) && typeof item.id === 'string' && item.id)) {
        throw new TypeError('Import needs a supported kind and identified record objects.');
      }
      const key = importKeys[action.kind];
      const records = action.records.map((item) => structuredClone(item));
      // Municipality selection is reconciled by the app after it switches the
      // effective collection (local replacement, restored official pair, or fallback).
      const removedSelection = action.kind !== 'municipalities' &&
        state.imports[key].some((item) => item.id === state.selectedId) && !records.some((item) => item.id === state.selectedId);
      return { ...state, selectedId: removedSelection ? null : state.selectedId,
        imports: { ...state.imports, [key]: records } };
    }
    default: throw new TypeError(`Unknown action type: ${action.type}`);
  }
}

export function createStore(seed = initialState) {
  let state = freezeState(structuredClone(seed));
  const listeners = new Set();
  return {
    getState: () => state,
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('Subscriber must be a function.');
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispatch(action) {
      const next = reduceAction(state, action);
      state = freezeState(next);
      for (const listener of [...listeners]) listener(state, action);
      return state;
    },
  };
}
