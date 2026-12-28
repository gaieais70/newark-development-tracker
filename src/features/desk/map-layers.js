// Regional map layers: municipal areas, rail and ferry stations, pipeline projects, and the screening pin.

import { NEAR_ZOOM } from '../map/themes.js';
import { mountTownLabels, stepColor, townCenter, townTotals } from './town-totals.js';

const STATUS_COLORS = { proposed: '#d39a2d', approved: '#2f62b3', under_construction: '#c2461e', completed: '#5b6675', denied: '#1b2433' };
export const DESK_LAYERS = Object.freeze({
  zones: { label: 'Opportunity Zones from 2027', ids: ['desk-zones-fill', 'desk-zones-line'] },
  areas: { label: 'Municipal outlines, Newark and Hudson', ids: ['desk-areas-line'] },
  stations: { label: 'Rail and ferry stations', ids: ['desk-stations'] },
  pipeline: { label: 'Large regional projects', ids: ['desk-towns-fill', 'desk-pipeline'] },
});
/** What the map opens with; a map theme or a layer checkbox changes it. */
const OPENING_LAYERS = ['areas', 'pipeline'];

/** `abatements` is the number of Newark projects with a tax abatement, named on Newark's label. */
export function mountDeskLayers(map, regional, records, { abatements = 0 } = {}) {
  const totals = townTotals(regional.pipeline);
  const collection = (features) => ({ type: 'FeatureCollection', features });
  const outline = (rings) => collection(rings ? [{ type: 'Feature', geometry: { type: 'MultiLineString', coordinates: rings }, properties: {} }] : []);
  const sources = {
    'desk-zones': regional.opportunityZones,
    'desk-areas': regional.areas,
    'desk-towns': collection(regional.areas.features.map((feature) => ({ ...feature, properties: { ...feature.properties, color: stepColor(totals.get(feature.properties.id)?.homes ?? 0) } }))),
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
  map.addLayer({ id: 'desk-towns-fill', type: 'fill', source: 'desk-towns', maxzoom: NEAR_ZOOM, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.55 } });
  map.addLayer({ id: 'desk-zones-fill', type: 'fill', source: 'desk-zones', paint: { 'fill-color': '#0369a1', 'fill-opacity': 0.14 } });
  map.addLayer({ id: 'desk-zones-line', type: 'line', source: 'desk-zones', paint: { 'line-color': '#0369a1', 'line-width': 1.8 } });
  map.addLayer({ id: 'desk-areas-line', type: 'line', source: 'desk-areas', paint: { 'line-color': '#334155', 'line-width': 1.3, 'line-opacity': 0.75 } });
  map.addLayer({ id: 'desk-stations', type: 'circle', source: 'desk-stations', paint: {
    'circle-radius': ['match', ['get', 'mode'], 'path', 5, 'commuter_rail', 5, 3.5], 'circle-color': '#ffffff', 'circle-stroke-color': '#0f766e', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'desk-pipeline', type: 'circle', source: 'desk-pipeline', minzoom: NEAR_ZOOM, paint: {
    'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'units']], 0, 6, 45, 17],
    'circle-color': ['match', ['get', 'status'], ...Object.entries(STATUS_COLORS).flat(), '#64748b'],
    'circle-opacity': 0.85, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 } });
  map.addLayer({ id: 'desk-find', type: 'circle', source: 'desk-find', paint: { 'circle-radius': 6, 'circle-color': '#f2bd55', 'circle-stroke-color': '#202a31', 'circle-stroke-width': 1.5 } });
  map.addLayer({ id: 'desk-neighbours-line', type: 'line', source: 'desk-neighbours', paint: { 'line-color': '#475569', 'line-width': 1 } });
  map.addLayer({ id: 'desk-lot-line', type: 'line', source: 'desk-lot', paint: { 'line-color': '#b45309', 'line-width': 3 } });
  map.addLayer({ id: 'desk-pin', type: 'circle', source: 'desk-pin', paint: {
    'circle-radius': 9, 'circle-color': '#f2bd55', 'circle-stroke-color': '#202a31', 'circle-stroke-width': 3 } });
  const labels = mountTownLabels(map, regional.areas.features.filter(({ properties }) => totals.has(properties.id)).map(({ properties, geometry }) => {
    const { homes, projects } = totals.get(properties.id);
    return { name: properties.name, homes, center: townCenter(geometry), detail: `${homes.toLocaleString('en-US')} homes`, about: `${properties.name}: ${homes.toLocaleString('en-US')} homes in ${projects} large project${projects === 1 ? '' : 's'}${properties.id === 'newark' && abatements ? `, and ${abatements} with tax abatements` : ''}` };
  }), (town) => map.easeTo?.({ center: town.center, zoom: NEAR_ZOOM + 0.2 }));
  const near = () => (map.getZoom?.() ?? NEAR_ZOOM) >= NEAR_ZOOM;
  const showLabels = () => labels.setVisible(shown.pipeline && !near());
  const shown = {};
  const setVisible = (key, visible) => {
    shown[key] = visible;
    for (const id of DESK_LAYERS[key].ids) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
    if (key === 'pipeline') showLabels();
  };
  for (const key of Object.keys(DESK_LAYERS)) setVisible(key, OPENING_LAYERS.includes(key));
  return {
    setVisible,
    near,
    showLabels,
    visible: () => ({ ...shown }),
    setPin(point) {
      map.getSource('desk-pin')?.setData(collection(point ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: point }, properties: {} }] : []));
    },
    setLot(rings) { map.getSource('desk-lot')?.setData(outline(rings)); },
    setFound(points) { map.getSource('desk-find')?.setData(collection(points.map((coordinates) => ({ type: 'Feature', geometry: { type: 'Point', coordinates }, properties: {} })))); },
    setNeighbours(rings) { map.getSource('desk-neighbours')?.setData(outline(rings)); },
    destroy() {
      labels.destroy();
      for (const id of ['desk-towns-fill', 'desk-pin', 'desk-lot-line', 'desk-neighbours-line', 'desk-find', 'desk-pipeline', 'desk-stations', 'desk-areas-line', 'desk-zones-line', 'desk-zones-fill']) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of Object.keys(sources)) if (map.getSource(id)) map.removeSource(id);
    },
  };
}
