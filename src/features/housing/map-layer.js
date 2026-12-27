import { hasCentralMapSelection } from '../../shared/map-selection.js';

const EMPTY_FEATURE_COLLECTION = { type: 'FeatureCollection', features: [] };
const POINT_LAYER_PRECEDENCE = ['permit-circles', 'project-circles', 'vacancy-circles'];

export function mountHousingSites(map, housingSites, store) {
  const geojson = housingSites?.geojson?.type === 'FeatureCollection' &&
    Array.isArray(housingSites.geojson.features) ? housingSites.geojson : EMPTY_FEATURE_COLLECTION;
  const initialState = store.getState();
  let destroyed = false;
  const onClick = (event) => {
    if (hasCentralMapSelection(map)) return;
    const id = event?.features?.[0]?.properties?.appId;
    if (typeof id === 'string' && id) store.dispatch({ type: 'SELECT', id });
  };

  map.addSource('housing-sites-source', { type: 'geojson', data: geojson });
  const beforeId = POINT_LAYER_PRECEDENCE.find((id) => map.getLayer(id));
  // Place housing points above polygon overlays and below existing record points,
  // so permit/project/vacancy points retain overlap priority when already mounted.
  map.addLayer({
    id: 'housing-sites-points',
    type: 'circle',
    source: 'housing-sites-source',
    paint: {
      'circle-radius': 7,
      'circle-color': '#db2777',
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 1,
    },
    layout: { visibility: initialState?.visible?.housingSites === true ? 'visible' : 'none' },
  }, beforeId);
  map.on('click', 'housing-sites-points', onClick);

  return {
    setState(state) {
      if (destroyed || !map.getLayer('housing-sites-points')) return;
      map.setLayoutProperty('housing-sites-points', 'visibility', state?.visible?.housingSites === true ? 'visible' : 'none');
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      map.off('click', 'housing-sites-points', onClick);
      if (map.getLayer('housing-sites-points')) map.removeLayer('housing-sites-points');
      if (map.getSource('housing-sites-source')) map.removeSource('housing-sites-source');
    },
  };
}
