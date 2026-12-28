import 'maplibre-gl/dist/maplibre-gl.css';
import '../styles/layout.css';
import '../styles/controls.css';
import '../styles/desk.css';
import '../styles/records.css';
import '../styles/policy.css';
import * as data from '../core/data/index.js';
import { initialState } from './store.js';
import { startApp } from './main.js';
import { mountZones } from '../features/zones/zones.js';
import { mountPermits } from '../features/permits/overlay.js';
import { mountCatalog } from '../features/projects/catalog.js';
import { mountAnalytics } from '../features/analytics/panel.js';
import { mountHousingSites } from '../features/housing/map-layer.js';
import { loadRegional } from '../features/desk/data.js';
import { loadPolicy } from '../features/policy/data.js';
import { mountDesk } from '../features/desk/desk.js';
import { lookupSite, nearbyLots } from '../features/desk/live.js';
import { findLots } from '../features/desk/find.js';
import { nearbySales } from '../features/desk/sales.js';

// MapLibre derives its worker URL from its own module path, which no longer exists once bundled.
const createMapView = async (options) => {
  const [{ createMapView: factory }, maplibregl, { default: workerUrl }] = await Promise.all([
    import('../features/map/map-view.js'),
    import('maplibre-gl'),
    import('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'),
  ]);
  maplibregl.setWorkerUrl(workerUrl);
  return factory(options);
};

const createIsometricView = async (options) => {
  const { createIsometricView: factory } = await import('../features/isometric/scene.js');
  return factory(options);
};

/** Resolves once the map and tools are ready; the menu is already on screen by then. */
export const app = startApp({
  root: document.getElementById('app'),
  deps: { initialState, loadJson: data.loadJson, importFile: data.importFile,
    normalizeBoundary: data.normalizeBoundary, normalizeZone: data.normalizeZone,
    normalizePermits: data.normalizePermits, normalizeCensus: data.normalizeCensus,
    normalizeRent: data.normalizeRent, normalizeBuildings: data.normalizeBuildings,
    loadHousingSites: data.loadHousingSites,
    loadMunicipalAcs: data.loadMunicipalAcs,
    loadVerifiedCatalogs: data.loadVerifiedCatalogs,
    loadRegional, loadPolicy, mountDesk, lookupSite, nearbyLots, nearbySales, findLots,
    loadOfficialMunicipalities: data.loadOfficialMunicipalities,
    createMapView, mountZones, mountPermits, mountCatalog, mountAnalytics, mountHousingSites, createIsometricView },
  deferSources: true,
});
