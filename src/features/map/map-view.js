import * as maplibregl from 'maplibre-gl';
import { makeRasterStyle, setBasemapVisibility } from './basemaps.js';
import { hasCentralMapSelection } from '../../shared/map-selection.js';

const MAP_LOAD_TIMEOUT_MS = 20000;
const TILE_WAIT_MS = 4000; // once the style is ready, blocked or slow tiles may hold startup only this long

// MapLibre's load event also waits on basemap tiles, so slow tiles must not fail a map whose style is ready.
// Browsers pause startup frames in hidden tabs, so the timeout only applies while the page is visible.
function waitForLoad(map, container, timeoutMs) {
  return new Promise((resolve, reject) => {
    let styleReady = false;
    let timer;
    let tileTimer;
    const stopListening = () => {
      clearTimeout(timer);
      clearTimeout(tileTimer);
      map.off('load', onLoad);
      map.off('style.load', onStyleLoad);
    };
    const onStyleLoad = () => {
      styleReady = true;
      tileTimer = setTimeout(() => { stopListening(); resolve(false); }, Math.min(TILE_WAIT_MS, timeoutMs));
    };
    const onLoad = () => { stopListening(); resolve(true); };
    const onTimeout = () => {
      if (!styleReady && container?.ownerDocument?.hidden) {
        timer = setTimeout(onTimeout, timeoutMs);
        return;
      }
      stopListening();
      if (styleReady) resolve(false);
      else reject(new Error(`The map style did not load within ${timeoutMs} ms.`));
    };
    map.on('load', onLoad);
    map.on('style.load', onStyleLoad);
    timer = setTimeout(onTimeout, timeoutMs);
  });
}

function createLocalStatus(container) {
  const messages = new Map();
  return {
    set(key, message) {
      messages.set(key, message);
      this.render();
    },
    clear(key) {
      messages.delete(key);
      this.render();
    },
    render() {
      if (!container?.ownerDocument) return;
      let status = container.querySelector('[data-map-status]');
      if (!messages.size) {
        status?.remove();
        return;
      }
      if (!status) {
        status = container.ownerDocument.createElement('div');
        status.dataset.mapStatus = '';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        container.append(status);
      }
      status.textContent = [...messages.values()].join(' ');
    },
  };
}

function tileKey(event) {
  const id = event?.coord ?? event?.tile?.tileID;
  if (id?.key !== undefined) return String(id.key);
  const canonical = id?.canonical ?? id;
  if ([canonical?.z, canonical?.x, canonical?.y].every(Number.isFinite)) {
    return `${id?.wrap ?? 0}/${id?.overscaledZ ?? canonical.z}/${canonical.z}/${canonical.x}/${canonical.y}`;
  }
  return null;
}

function isValidViewBounds(bounds) {
  return Boolean(bounds &&
    Number.isFinite(bounds.west) && Number.isFinite(bounds.south) &&
    Number.isFinite(bounds.east) && Number.isFinite(bounds.north) &&
    bounds.west >= -180 && bounds.west < bounds.east && bounds.east <= 180 &&
    bounds.south >= -85.051129 && bounds.south < bounds.north && bounds.north <= 85.051129);
}

function restorationEventData(restoreToken) {
  return Number.isSafeInteger(restoreToken) ? { newarkViewRestoreToken: restoreToken } : undefined;
}

export async function createMapView({ container, store, loadBuildings, maplibreglImpl = maplibregl, loadTimeoutMs = MAP_LOAD_TIMEOUT_MS }) {
  const map = new maplibreglImpl.Map({
    container,
    style: makeRasterStyle(),
    center: [-74.1724, 40.7357],
    zoom: 12,
    attributionControl: { compact: false },
  });
  const status = createLocalStatus(container);
  const basemapNames = { 'basemap-street': 'Street', 'basemap-satellite': 'Satellite' };
  const tileFailures = new Map();
  let activeBasemapSource = 'basemap-street';
  const renderActiveTileFailure = () => {
    const name = basemapNames[activeBasemapSource];
    const failures = tileFailures.get(activeBasemapSource);
    if (!failures?.size) {
      status.clear('basemap-tile-error');
      return;
    }
    const count = failures.size;
    const availability = activeBasemapSource === 'basemap-street'
      ? "OpenStreetMap's tile service is best-effort, with no availability SLA."
      : '';
    status.set('basemap-tile-error', `${name} basemap: ${count} ${count === 1 ? 'tile' : 'tiles'} failed. Map overlays and controls remain available. ${availability}`.trim());
  };
  const onMapError = (event) => {
    const sourceId = event?.sourceId ?? event?.source?.id;
    if (!basemapNames[sourceId]) return;
    const failures = tileFailures.get(sourceId) ?? new Set();
    failures.add(tileKey(event) ?? 'unknown');
    tileFailures.set(sourceId, failures);
    if (sourceId === activeBasemapSource) renderActiveTileFailure();
  };
  const onSourceData = (event) => {
    const sourceId = event?.sourceId;
    if (!basemapNames[sourceId]) return;
    const key = tileKey(event);
    if (!key) return;
    const failures = tileFailures.get(sourceId);
    if (!failures?.delete(key)) return;
    if (!failures.size) tileFailures.delete(sourceId);
    if (sourceId === activeBasemapSource) renderActiveTileFailure();
  };
  map.on('error', onMapError);
  map.on('sourcedata', onSourceData);
  let fullyLoaded;
  try {
    fullyLoaded = await waitForLoad(map, container, loadTimeoutMs);
  } catch (error) {
    map.off('error', onMapError);
    map.off('sourcedata', onSourceData);
    map.remove();
    throw error;
  }
  if (!fullyLoaded) {
    status.set('tiles-pending', 'Basemap tiles are still loading. Map overlays and controls are available.');
    map.once('load', () => status.clear('tiles-pending'));
  }

  const onMoveEnd = (event) => {
    if (Number.isSafeInteger(event?.newarkViewRestoreToken)) return;
    const bounds = map.getBounds();
    store.dispatch({ type: 'SET_VIEW_BOUNDS', bounds: {
      west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth(),
    } });
  };
  map.on('moveend', onMoveEnd);

  let buildingsPromise;
  let buildingData;
  let buildingError = false;
  let buildingClickBound = false;
  let lastPitch = false;
  let latestState = store.getState();
  let destroyed = false;
  const onBuildingClick = (event) => {
    if (hasCentralMapSelection(map)) return;
    const id = event.features?.[0]?.properties?.appId;
    if (typeof id === 'string' && id) store.dispatch({ type: 'SELECT', id });
  };

  const wantsExtrusions = (state) => Boolean(state?.mapPitch3d && state?.visible?.buildings !== false);
  function installExtrusions() {
    if (destroyed || !buildingData || !wantsExtrusions(latestState)) return false;
    if (!map.getLayer('building-extrusions')) {
      map.addSource('building-footprints', { type: 'geojson', data: buildingData });
      map.addLayer({
        id: 'building-extrusions',
        type: 'fill-extrusion',
        source: 'building-footprints',
        minzoom: 13,
        paint: {
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-color': '#94a3b8',
          'fill-extrusion-opacity': 0.75,
        },
      }, map.getLayer('zone-boundary') ? 'zone-boundary' : undefined);
      map.on('click', 'building-extrusions', onBuildingClick);
      buildingClickBound = true;
    }
    status.clear('building-error');
    buildingError = false;
    return true;
  }

  async function ensureExtrusions() {
    if (destroyed) return false;
    if (!buildingData && !buildingsPromise) {
      buildingsPromise = Promise.resolve().then(() => loadBuildings()).then((data) => {
        if (destroyed) return false;
        buildingData = data;
        return installExtrusions();
      }).catch((error) => {
        if (destroyed) return false;
        buildingError = true;
        if (buildingClickBound) {
          map.off('click', 'building-extrusions', onBuildingClick);
          buildingClickBound = false;
        }
        if (map.getLayer('building-extrusions')) map.removeLayer('building-extrusions');
        if (map.getSource('building-footprints')) map.removeSource('building-footprints');
        status.set('building-error', `Building extrusions unavailable: ${error?.message ?? 'data could not be loaded'}`);
        return false;
      });
    }
    if (buildingsPromise) await buildingsPromise;
    if (destroyed) return false;
    return installExtrusions();
  }

  async function setState(state, { restoreToken } = {}) {
    if (destroyed) return;
    const previousState = latestState;
    const retryRequested = buildingError && wantsExtrusions(state) && (
      !previousState?.mapPitch3d || previousState?.visible?.buildings === false ||
      (previousState?.renderer !== 'map' && state.renderer === 'map')
    );
    if (retryRequested) {
      buildingError = false;
      buildingsPromise = undefined;
      status.clear('building-error');
    }
    latestState = state;

    const basemap = setBasemapVisibility(map, state.basemap);
    const nextBasemapSource = `basemap-${basemap}`;
    if (activeBasemapSource !== nextBasemapSource) {
      activeBasemapSource = nextBasemapSource;
      renderActiveTileFailure();
    }
    if (state.basemap === 'dark' && basemap === 'street') {
      status.set('dark-unavailable', 'Dark basemap unavailable; showing street basemap.');
    } else {
      status.clear('dark-unavailable');
    }

    if (lastPitch !== Boolean(state.mapPitch3d)) {
      map.easeTo({ pitch: state.mapPitch3d ? 55 : 0, bearing: state.mapPitch3d ? -17 : 0, duration: 350 }, restorationEventData(restoreToken));
      lastPitch = Boolean(state.mapPitch3d);
    }

    if (wantsExtrusions(state) && !buildingError) await ensureExtrusions();
    if (destroyed) return;
    const extrusion = map.getLayer('building-extrusions');
    if (extrusion) {
      map.setLayoutProperty('building-extrusions', 'visibility',
        wantsExtrusions(latestState) && latestState.renderer === 'map' ? 'visible' : 'none');
    }
  }

  await setState(latestState);
  return {
    map,
    setState,
    fitViewBounds(bounds, { restoreToken } = {}) {
      if (destroyed || !isValidViewBounds(bounds) ||
          typeof map.resize !== 'function' || typeof map.fitBounds !== 'function') return false;
      const eventData = restorationEventData(restoreToken);
      map.resize(eventData);
      map.fitBounds([[bounds.west, bounds.south], [bounds.east, bounds.north]], { duration: 0, padding: 32 }, eventData);
      return true;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      map.off('moveend', onMoveEnd);
      map.off('error', onMapError);
      map.off('sourcedata', onSourceData);
      if (buildingClickBound) map.off('click', 'building-extrusions', onBuildingClick);
      map.remove();
    },
  };
}
