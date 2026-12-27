const SOURCE = 'selected-record';

/** Rings the selected record's point on the map. Records without a point clear the ring. */
export function markSelection(map, record) {
  if (typeof map?.getSource !== 'function' || typeof map.addSource !== 'function') return;
  const point = record?.geometry?.type === 'Point' ? record.geometry
    : Array.isArray(record?.coordinates) && record.coordinates.length === 2 ? { type: 'Point', coordinates: record.coordinates } : null;
  const data = { type: 'FeatureCollection', features: point ? [{ type: 'Feature', properties: {}, geometry: point }] : [] };
  const source = map.getSource(SOURCE);
  if (source) { source.setData(data); return; }
  if (!point) return;
  map.addSource(SOURCE, { type: 'geojson', data });
  map.addLayer({ id: SOURCE, type: 'circle', source: SOURCE,
    paint: { 'circle-radius': 15, 'circle-color': 'rgba(0, 0, 0, 0)', 'circle-stroke-color': '#1b2433', 'circle-stroke-width': 3 } });
}
