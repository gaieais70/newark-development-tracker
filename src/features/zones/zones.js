import { ZONE_STYLES } from './styles.js';
import { hasCentralMapSelection } from '../../shared/map-selection.js';
import { mergeCatalog, unreplacedFeatures } from '../../shared/catalog-merge.js';

function isFeatureCollection(value) {
  return value?.type === 'FeatureCollection' && Array.isArray(value.features);
}

function importedFeatureCollection(records, kind) {
  const features = (Array.isArray(records) ? records : []).filter((record) =>
    (record?.geometry?.type === 'Polygon' || record?.geometry?.type === 'MultiPolygon'))
    .map((record) => ({
      type: 'Feature',
      id: record.id,
      properties: {
        appId: record.id,
        kind: record.kind ?? kind,
        title: record.title ?? null,
        status: record.status ?? null,
        asOf: record.asOf ?? null,
        sourceUrl: record.sourceUrl ?? null,
        raw: record.raw ?? {},
      },
      geometry: record.geometry,
    }));
  return { type: 'FeatureCollection', features };
}

function addOverlay(map, { sourceId, layerIds, data, kind, beforeId }) {
  if (!isFeatureCollection(data) || data.features.length === 0) return false;
  const style = ZONE_STYLES[kind];
  map.addSource(sourceId, { type: 'geojson', data });
  if (kind === 'boundary' || kind === 'municipalities') {
    map.addLayer({ id: layerIds[0], type: 'line', source: sourceId,
      paint: { 'line-color': style.color, 'line-width': style.width }, layout: { visibility: 'visible' } }, beforeId);
  } else {
    map.addLayer({ id: layerIds[0], type: 'fill', source: sourceId,
      paint: { 'fill-color': style.color, 'fill-opacity': style.fillOpacity }, layout: { visibility: 'visible' } }, beforeId);
    map.addLayer({ id: layerIds[1], type: 'line', source: sourceId,
      paint: { 'line-color': style.color, 'line-width': style.width }, layout: { visibility: 'visible' } }, beforeId);
  }
  return true;
}

function updateImportOverlay(map, { sourceId, layerIds, baseData, records, kind, beforeId, visible, replaceWithNonemptyImport = false }) {
  const imported = importedFeatureCollection(records, kind);
  const baseFeatures = unreplacedFeatures(isFeatureCollection(baseData) ? baseData.features : [], records);
  const data = { type: 'FeatureCollection', features: replaceWithNonemptyImport && imported.features.length
    ? imported.features
    : [...baseFeatures, ...imported.features] };
  if (!data.features.length) {
    const source = map.getSource(sourceId);
    if (source) source.setData(data);
    return false;
  }
  let created = false;
  if (map.getSource(sourceId)) {
    map.getSource(sourceId).setData(data);
  } else {
    created = addOverlay(map, { sourceId, layerIds, data, kind, beforeId });
    if (!created) return false;
  }
  for (const id of layerIds) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  }
  return created;
}

export function mountZones(map, datasets, store) {
  const sourceIds = [];
  const layerIds = [];
  const clickBindings = [];
  const bindSelection = (layerId) => {
    const handler = (event) => {
      if (hasCentralMapSelection(map)) return;
      const id = event.features?.[0]?.properties?.appId;
      if (typeof id === 'string' && id) store.dispatch({ type: 'SELECT', id });
    };
    map.on('click', layerId, handler);
    clickBindings.push([layerId, handler]);
  };
  const definitions = [
    { sourceId: 'zone-boundary-source', layerIds: ['zone-boundary'], data: datasets.boundary, kind: 'boundary' },
    { sourceId: 'zone-oz-source', layerIds: ['zone-oz-fill', 'zone-oz-line'], data: datasets.oz, kind: 'oz' },
    { sourceId: 'zone-uez-source', layerIds: ['zone-uez-fill', 'zone-uez-line'], data: datasets.uez, kind: 'uez' },
    { sourceId: 'zone-pilot-source', layerIds: ['zone-pilot-fill', 'zone-pilot-line'], data: datasets.pilot, kind: 'pilot' },
    { sourceId: 'zone-municipality-source', layerIds: ['zone-municipality-line'], data: datasets.municipalities, kind: 'municipalities' },
  ];

  for (const definition of definitions) {
    const beforeId = definition.kind !== 'boundary' && map.getLayer('zone-boundary') ? 'zone-boundary' : undefined;
    const added = addOverlay(map, { ...definition, beforeId });
    if (!added) continue;
    sourceIds.push(definition.sourceId);
    layerIds.push(...definition.layerIds);
    for (const layerId of definition.layerIds) bindSelection(layerId);
  }

  let latestState = store.getState();
  function setState(state) {
    latestState = state;
    for (const [kind, ids] of Object.entries({
      boundary: ['zone-boundary'], oz: ['zone-oz-fill', 'zone-oz-line'],
      uez: ['zone-uez-fill', 'zone-uez-line'], pilot: ['zone-pilot-fill', 'zone-pilot-line'],
      municipalities: ['zone-municipality-line'],
    })) {
      for (const id of ids) {
        if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', state.visible?.[kind] === false ? 'none' : 'visible');
      }
    }
    const pilotIds = ['zone-pilot-fill', 'zone-pilot-line'];
    if (updateImportOverlay(map, { sourceId: 'zone-pilot-source', layerIds: pilotIds,
      baseData: datasets.pilot, records: state.imports?.pilot, kind: 'pilot',
      beforeId: map.getLayer('zone-boundary') ? 'zone-boundary' : undefined,
      visible: state.visible?.pilot !== false })) {
      sourceIds.push('zone-pilot-source');
      layerIds.push(...pilotIds);
      for (const id of pilotIds) bindSelection(id);
    }
    const municipalityIds = ['zone-municipality-line'];
    if (updateImportOverlay(map, { sourceId: 'zone-municipality-source', layerIds: municipalityIds,
      baseData: datasets.municipalities, records: state.imports?.municipalities, kind: 'municipalities',
      beforeId: map.getLayer('zone-boundary') ? 'zone-boundary' : undefined, replaceWithNonemptyImport: true,
      visible: state.visible?.municipalities !== false })) {
      sourceIds.push('zone-municipality-source');
      layerIds.push(...municipalityIds);
      for (const id of municipalityIds) bindSelection(id);
    }
  }

  return {
    setState,
    getAgreementRows() {
      const importedState = store.getState();
      return mergeCatalog(datasets.pilotAgreements, latestState.imports?.pilotAgreements ?? importedState.imports?.pilotAgreements);
    },
    destroy() {
      for (const [layerId, handler] of clickBindings) map.off('click', layerId, handler);
      for (const id of [...layerIds].reverse()) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of [...sourceIds].reverse()) if (map.getSource(id)) map.removeSource(id);
    },
  };
}
