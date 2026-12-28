import { NEAR_ZOOM } from '../map/themes.js';
import { filterPermits } from './filter.js';
import { hasCentralMapSelection } from '../../shared/map-selection.js';

const COLORS = {
  New: '#2f62b3',
  Alteration: '#7f9a86',
  Demolition: '#b8432f',
  Addition: '#d39a2d',
};
const colorExpression = ['match', ['get', 'permitType'],
  ...Object.entries(COLORS).flatMap(([type, color]) => [type, color]),
  '#6b7280'];
const collection = (records) => ({
  type: 'FeatureCollection',
  features: records.filter((record) => Array.isArray(record.coordinates)).map((record) => ({
    type: 'Feature', id: record.id, geometry: { type: 'Point', coordinates: record.coordinates },
    properties: {
      appId: record.id, kind: 'permit', title: record.title, permitType: record.type,
      permitDate: record.date, sourceUrl: record.sourceUrl, asOf: record.asOf,
      status: null, height: null, hasHeight: false,
    },
  })),
});

// About a quarter mile on each side at Newark's latitude.
const CELL = [0.00477, 0.00362];
export const GRID_STEPS = Object.freeze([[1, '#dbe4f2', '1 to 24 permits'], [25, '#a9bfe0', '25 to 49'], [50, '#6487c1', '50 to 99'], [100, '#1f3a6e', '100 or more']]);

/** Counts permits by block, so a zoomed-out map shows where work concentrates instead of thousands of markers. */
export function permitGrid(records) {
  const counts = new Map();
  for (const { coordinates } of records) {
    if (!Array.isArray(coordinates)) continue;
    const key = `${Math.floor(coordinates[0] / CELL[0])},${Math.floor(coordinates[1] / CELL[1])}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return { type: 'FeatureCollection', features: [...counts].map(([key, count]) => {
    const [west, south] = key.split(',').map((index, axis) => Number(index) * CELL[axis]);
    const [east, north] = [west + CELL[0], south + CELL[1]];
    return { type: 'Feature', properties: { count }, geometry: { type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] } };
  }) };
}

export function mountPermits(map, permitData, store) {
  const records = () => permitData?.records ?? []; // the records can arrive after the layer is mounted
  let viewModel = { error: null, records: [] };
  const onClick = (event) => {
    if (hasCentralMapSelection(map)) return;
    const id = event.features?.[0]?.properties?.appId;
    if (id) store.dispatch({ type: 'SELECT', id });
  };
  if (!map.getSource('permit-points')) map.addSource('permit-points', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  if (!map.getSource('permit-blocks')) map.addSource('permit-blocks', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  if (!map.getLayer('permit-grid')) map.addLayer({ id: 'permit-grid', type: 'fill', source: 'permit-blocks', maxzoom: NEAR_ZOOM,
    paint: { 'fill-color': ['step', ['get', 'count'], GRID_STEPS[0][1], ...GRID_STEPS.slice(1).flatMap(([from, color]) => [from, color])], 'fill-opacity': 0.75, 'fill-outline-color': '#ffffff' } });
  if (!map.getLayer('permit-circles')) map.addLayer({
    id: 'permit-circles', type: 'circle', source: 'permit-points', minzoom: NEAR_ZOOM,
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 2.5, 17, 7], 'circle-color': colorExpression, 'circle-stroke-color': '#ffffff',
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 10, 0, 13, 1] },
  });
  map.on('click', 'permit-circles', onClick);
  const onBlock = (event) => map.easeTo?.({ center: event.lngLat, zoom: NEAR_ZOOM + 1.5 });
  map.on('click', 'permit-grid', onBlock);

  let lastFilterKey = null;
  function setState(state = store.getState()) {
    // Camera moves dispatch on every pan; only re-filter and re-upload when the filter changed.
    const filter = state.permitFilter ?? {};
    const filterKey = JSON.stringify([filter.type, filter.from, filter.to]);
    if (filterKey !== lastFilterKey) {
      const result = filterPermits(records(), filter);
      viewModel = result.ok ? { error: null, records: result.records } : { error: result.error, records: [] };
      map.getSource('permit-points').setData(collection(viewModel.records));
      map.getSource('permit-blocks').setData(permitGrid(viewModel.records));
      lastFilterKey = filterKey;
    }
    for (const id of ['permit-grid', 'permit-circles']) map.setLayoutProperty(id, 'visibility', state.visible?.permits === false ? 'none' : 'visible');
    return viewModel;
  }
  setState();
  const unsubscribe = store.subscribe?.(() => setState());

  return {
    setState,
    /** Redraws after the permit records arrive. */
    refresh() { lastFilterKey = null; return setState(); },
    getViewModel: () => viewModel,
    destroy() {
      unsubscribe?.();
      map.off('click', 'permit-circles', onClick);
      map.off('click', 'permit-grid', onBlock);
      for (const id of ['permit-circles', 'permit-grid']) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of ['permit-points', 'permit-blocks']) if (map.getSource(id)) map.removeSource(id);
    },
  };
}
