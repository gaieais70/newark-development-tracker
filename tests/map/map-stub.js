export function createMapStub() {
  const sources = new Map();
  const layers = new Map();
  const listeners = new Map();
  const layerListeners = new Map();
  const transitions = [];
  const cameraCalls = [];
  let removed = false;
  const map = {
    sources,
    layers,
    transitions,
    cameraCalls,
    removed,
    mutationsAfterRemove: 0,
    addSource(id, source) {
      if (removed) map.mutationsAfterRemove += 1;
      if (sources.has(id)) throw new Error(`Source already exists: ${id}`);
      sources.set(id, { ...source, setData(data) { this.data = data; } });
    },
    getSource(id) { return sources.get(id); },
    addLayer(layer, beforeId) {
      if (removed) map.mutationsAfterRemove += 1;
      if (layers.has(layer.id)) throw new Error(`Layer already exists: ${layer.id}`);
      const addedLayer = { ...layer, beforeId };
      if (beforeId && layers.has(beforeId)) {
        const entries = [...layers.entries()];
        layers.clear();
        for (const [id, existing] of entries) {
          if (id === beforeId) layers.set(addedLayer.id, addedLayer);
          layers.set(id, existing);
        }
      } else {
        layers.set(addedLayer.id, addedLayer);
      }
    },
    getLayer(id) { return layers.get(id); },
    setLayoutProperty(id, key, value) {
      if (removed) map.mutationsAfterRemove += 1;
      const layer = layers.get(id);
      if (!layer) throw new Error(`Unknown layer: ${id}`);
      layer.layout = { ...layer.layout, [key]: value };
      transitions.push({ type: 'layout', id, key, value });
    },
    on(event, layerOrHandler, maybeHandler) {
      if (typeof layerOrHandler === 'string') {
        const key = `${event}:${layerOrHandler}`;
        if (!layerListeners.has(key)) layerListeners.set(key, new Set());
        layerListeners.get(key).add(maybeHandler);
      } else {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(layerOrHandler);
      }
    },
    once(event, handler) {
      const wrapped = (...args) => {
        map.off(event, wrapped);
        handler(...args);
      };
      map.on(event, wrapped);
    },
    off(event, layerOrHandler, maybeHandler) {
      if (typeof layerOrHandler === 'string') {
        layerListeners.get(`${event}:${layerOrHandler}`)?.delete(maybeHandler);
      } else {
        listeners.get(event)?.delete(layerOrHandler);
      }
    },
    emit(event, payload) {
      for (const handler of [...(listeners.get(event) ?? [])]) handler(payload);
    },
    clickLayer(layerId, payload) {
      for (const handler of [...(layerListeners.get(`click:${layerId}`) ?? [])]) handler(payload);
    },
    easeTo(options) {
      if (removed) map.mutationsAfterRemove += 1;
      transitions.push({ type: 'camera', ...options });
    },
    resize() { cameraCalls.push({ type: 'resize' }); },
    fitBounds(bounds, options) { cameraCalls.push({ type: 'fitBounds', bounds, options }); },
    getBounds() {
      return {
        getWest: () => -74.25,
        getSouth: () => 40.68,
        getEast: () => -74.09,
        getNorth: () => 40.78,
      };
    },
    remove() { removed = true; map.removed = true; },
    removeLayer(id) { layers.delete(id); },
    removeSource(id) { sources.delete(id); },
  };
  return map;
}

export function mapLibreStub(map) {
  return { Map: class {
    constructor(options) {
      map.options = options;
      for (const [id, source] of Object.entries(options.style.sources)) map.addSource(id, source);
      for (const layer of options.style.layers) map.addLayer(layer);
      queueMicrotask(() => map.emit('load'));
      return map;
    }
  } };
}

export function featureCollection(kind, id = `${kind}-1`) {
  return {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      id,
      properties: { appId: id, kind, title: id, sourceUrl: null, asOf: null,
        permitType: null, permitDate: null, status: null, height: null, hasHeight: false, raw: {} },
      geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
    }],
  };
}
