import { filterPermits } from './filter.js';
import { hasCentralMapSelection } from '../../shared/map-selection.js';

const COLORS = {
  New: '#1f78b4',
  Alteration: '#33a02c',
  Demolition: '#e31a1c',
  Addition: '#ff7f00',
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

export function mountPermits(map, permitData, store) {
  const records = permitData?.records ?? [];
  let viewModel = { error: null, records: [] };
  const onClick = (event) => {
    if (hasCentralMapSelection(map)) return;
    const id = event.features?.[0]?.properties?.appId;
    if (id) store.dispatch({ type: 'SELECT', id });
  };
  if (!map.getSource('permit-points')) map.addSource('permit-points', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  if (!map.getLayer('permit-circles')) map.addLayer({
    id: 'permit-circles', type: 'circle', source: 'permit-points',
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 1.5, 13, 6], 'circle-color': colorExpression, 'circle-stroke-color': '#ffffff',
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 10, 0, 13, 1] },
  });
  map.on('click', 'permit-circles', onClick);

  let lastFilterKey = null;
  function setState(state = store.getState()) {
    // Camera moves dispatch on every pan; only re-filter and re-upload when the filter changed.
    const filter = state.permitFilter ?? {};
    const filterKey = JSON.stringify([filter.type, filter.from, filter.to]);
    if (filterKey !== lastFilterKey) {
      const result = filterPermits(records, filter);
      viewModel = result.ok ? { error: null, records: result.records } : { error: result.error, records: [] };
      map.getSource('permit-points').setData(collection(viewModel.records));
      lastFilterKey = filterKey;
    }
    map.setLayoutProperty('permit-circles', 'visibility', state.visible?.permits === false ? 'none' : 'visible');
    return viewModel;
  }
  setState();
  const unsubscribe = store.subscribe?.(() => setState());

  return {
    setState,
    getViewModel: () => viewModel,
    destroy() {
      unsubscribe?.();
      map.off('click', 'permit-circles', onClick);
      if (map.getLayer('permit-circles')) map.removeLayer('permit-circles');
      if (map.getSource('permit-points')) map.removeSource('permit-points');
    },
  };
}
