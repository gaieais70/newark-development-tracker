// Regional map layers: municipal areas, rail and ferry stations, pipeline projects, and the screening pin.

const STATUS_COLORS = { proposed: '#a16207', approved: '#1d4ed8', under_construction: '#b91c1c', completed: '#475569', denied: '#111827' };
export const DESK_LAYERS = Object.freeze({
  zones: { label: 'Opportunity Zones from 2027', ids: ['desk-zones-fill', 'desk-zones-line'] },
  areas: { label: 'Regional municipal outlines', ids: ['desk-areas-line'] },
  stations: { label: 'Rail and ferry stations', ids: ['desk-stations'] },
  pipeline: { label: 'Regional pipeline', ids: ['desk-pipeline'] },
});
export const DESK_LEGEND = [['Opportunity Zone from 2027', '#0369a1'], ['Regional pipeline: proposed', STATUS_COLORS.proposed], ['Approved', STATUS_COLORS.approved],
  ['Under construction', STATUS_COLORS.under_construction], ['Completed', STATUS_COLORS.completed], ['Denied', STATUS_COLORS.denied], ['Rail or ferry station', '#0f766e'], ['Site search result', '#f2bd55']];

export function mountDeskLayers(map, regional, records) {
  const collection = (features) => ({ type: 'FeatureCollection', features });
  const outline = (rings) => collection(rings ? [{ type: 'Feature', geometry: { type: 'MultiLineString', coordinates: rings }, properties: {} }] : []);
  const sources = {
    'desk-zones': regional.opportunityZones,
    'desk-areas': regional.areas,
    'desk-stations': collection(regional.stations),
    'desk-pipeline': collection(records.map((record) => ({ type: 'Feature', id: record.id, geometry: record.geometry,
      properties: { appId: record.id, kind: 'project', status: record.status, units: record.raw.units ?? 0 } }))),
    'desk-find': collection([]),
    'desk-neighbours': collection([]),
    'desk-lot': collection([]),
    'desk-pin': collection([]),
  };
  const attribution = { 'desk-zones': 'Opportunity Zones: US Treasury; tracts: US Census Bureau', 'desk-areas': '© OpenStreetMap contributors, Overture Maps', 'desk-stations': 'Station data: NJ TRANSIT' };
  for (const [id, data] of Object.entries(sources)) map.addSource(id, { type: 'geojson', data, ...(attribution[id] && { attribution: attribution[id] }) });
  map.addLayer({ id: 'desk-zones-fill', type: 'fill', source: 'desk-zones', paint: { 'fill-color': '#0369a1', 'fill-opacity': 0.14 } });
  map.addLayer({ id: 'desk-zones-line', type: 'line', source: 'desk-zones', paint: { 'line-color': '#0369a1', 'line-width': 1.8 } });
  map.addLayer({ id: 'desk-areas-line', type: 'line', source: 'desk-areas', paint: { 'line-color': '#334155', 'line-width': 1.6, 'line-dasharray': [3, 2] } });
  map.addLayer({ id: 'desk-stations', type: 'circle', source: 'desk-stations', paint: {
    'circle-radius': ['match', ['get', 'mode'], 'path', 6, 'commuter_rail', 6, 4], 'circle-color': '#ffffff', 'circle-stroke-color': '#0f766e', 'circle-stroke-width': 2.5 } });
  map.addLayer({ id: 'desk-pipeline', type: 'circle', source: 'desk-pipeline', paint: {
    'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'units']], 0, 6, 45, 17],
    'circle-color': ['match', ['get', 'status'], ...Object.entries(STATUS_COLORS).flat(), '#64748b'],
    'circle-opacity': 0.85, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 } });
  map.addLayer({ id: 'desk-find', type: 'circle', source: 'desk-find', paint: { 'circle-radius': 6, 'circle-color': '#f2bd55', 'circle-stroke-color': '#202a31', 'circle-stroke-width': 1.5 } });
  map.addLayer({ id: 'desk-neighbours-line', type: 'line', source: 'desk-neighbours', paint: { 'line-color': '#475569', 'line-width': 1 } });
  map.addLayer({ id: 'desk-lot-line', type: 'line', source: 'desk-lot', paint: { 'line-color': '#b45309', 'line-width': 3 } });
  map.addLayer({ id: 'desk-pin', type: 'circle', source: 'desk-pin', paint: {
    'circle-radius': 9, 'circle-color': '#f2bd55', 'circle-stroke-color': '#202a31', 'circle-stroke-width': 3 } });
  return {
    setVisible(key, visible) {
      for (const id of DESK_LAYERS[key].ids) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
    },
    setPin(point) {
      map.getSource('desk-pin')?.setData(collection(point ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: point }, properties: {} }] : []));
    },
    setLot(rings) { map.getSource('desk-lot')?.setData(outline(rings)); },
    setFound(points) { map.getSource('desk-find')?.setData(collection(points.map((coordinates) => ({ type: 'Feature', geometry: { type: 'Point', coordinates }, properties: {} })))); },
    setNeighbours(rings) { map.getSource('desk-neighbours')?.setData(outline(rings)); },
    destroy() {
      for (const id of ['desk-pin', 'desk-lot-line', 'desk-neighbours-line', 'desk-find', 'desk-pipeline', 'desk-stations', 'desk-areas-line', 'desk-zones-line', 'desk-zones-fill']) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of Object.keys(sources)) if (map.getSource(id)) map.removeSource(id);
    },
  };
}
