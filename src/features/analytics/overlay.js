import { hasCentralMapSelection } from '../../shared/map-selection.js';
import { renterShare } from './metrics.js';

export const NO_DATA_COLOR = '#d1d5db';

const COLORS = Object.freeze({
  median_hh_income: ['#fff7bc', '#fec44f', '#d95f0e'],
  median_gross_rent: ['#eff3ff', '#9ecae1', '#2171b5'],
  total_pop: ['#f7fcf5', '#74c476', '#006d2c'],
  renter_share: ['#f2f0f7', '#9e9ac8', '#54278f'],
});

export function censusMetricValue(row, metric) {
  if (!row) return null;
  if (metric === 'renter_share') return renterShare(row);
  const value = row[metric];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function getCensusMetricDomain(rows, metric) {
  const values = (Array.isArray(rows) ? rows : []).map((row) => censusMetricValue(row, metric)).filter((value) => value != null);
  if (!values.length) return null;
  const low = Math.min(...values);
  const high = Math.max(...values);
  if (low !== high) return [low, (low + high) / 2, high];
  const padding = Math.max(Math.abs(low) * 0.01, 0.5);
  return [low - padding, low, low + padding];
}

export function censusFillColorExpression(metric, domain) {
  const colors = COLORS[metric] ?? COLORS.median_hh_income;
  const [low, middle, high] = domain ?? [0, 0.5, 1];
  return ['case', ['==', ['get', 'metricValue'], null], NO_DATA_COLOR,
    ['interpolate', ['linear'], ['get', 'metricValue'], low, colors[0], middle, colors[1], high, colors[2]]];
}

export function addCensusOverlay(map, tracts, rows, store) {
  if (!map || !Array.isArray(tracts) || !tracts.length || map.getSource?.('analytics-tracts')) return null;
  const sourceId = 'analytics-tracts';
  const fillId = 'analytics-tract-fill';
  const lineId = 'analytics-tract-line';
  const click = (event) => {
    if (hasCentralMapSelection(map)) return;
    const id = event.features?.[0]?.properties?.appId;
    if (typeof id === 'string' && id) store.dispatch({ type: 'SELECT', id });
  };
  map.addSource(sourceId, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const overlayAnchor = ['zone-oz-fill', 'zone-uez-fill', 'zone-pilot-fill', 'zone-municipality-line',
    'zone-boundary', 'permit-circles', 'vacancy-fill', 'vacancy-line', 'project-circles', 'vacancy-circles']
    .find((id) => map.getLayer?.(id));
  map.addLayer({ id: fillId, type: 'fill', source: sourceId,
    paint: { 'fill-color': censusFillColorExpression('median_hh_income'), 'fill-opacity': 0.55 },
    layout: { visibility: 'visible' } }, overlayAnchor);
  map.addLayer({ id: lineId, type: 'line', source: sourceId,
    paint: { 'line-color': '#475569', 'line-width': 0.75 }, layout: { visibility: 'visible' } },
  overlayAnchor);
  map.on?.('click', fillId, click);

  function update(state) {
    const view = state?.censusView ?? { metric: 'median_hh_income', year: 2023 };
    const polygonTracts = new Set(tracts.map((feature) => feature.properties?.tract));
    const domain = getCensusMetricDomain(rows.filter((row) => row.year === view.year && polygonTracts.has(row.tract)), view.metric);
    const values = new Map(rows.filter((row) => row.year === view.year).map((row) => [row.tract, row]));
    const features = tracts.map((feature) => {
      const tract = feature.properties?.tract;
      const row = values.get(tract);
      return {
        ...feature,
        properties: { ...feature.properties, metricValue: censusMetricValue(row, view.metric), metricYear: view.year },
      };
    });
    map.getSource(sourceId)?.setData({ type: 'FeatureCollection', features });
    if (map.getLayer(fillId)) {
      map.setPaintProperty?.(fillId, 'fill-color', censusFillColorExpression(view.metric, domain));
      map.setLayoutProperty?.(fillId, 'visibility', state?.visible?.census === false ? 'none' : 'visible');
      map.setLayoutProperty?.(lineId, 'visibility', state?.visible?.census === false ? 'none' : 'visible');
    }
  }
  return {
    setState: update,
    destroy() {
      map.off?.('click', fillId, click);
      if (map.getLayer?.(lineId)) map.removeLayer(lineId);
      if (map.getLayer?.(fillId)) map.removeLayer(fillId);
      if (map.getSource?.(sourceId)) map.removeSource(sourceId);
    },
  };
}
