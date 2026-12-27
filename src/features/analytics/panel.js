import { getTractSeries } from './selectors.js';
import { getAnnualRentChange } from './rent.js';
import { addCensusOverlay, getCensusMetricDomain } from './overlay.js';
import { renterShare } from './metrics.js';

const METRICS = {
  median_hh_income: { title: 'Median household income', unit: 'USD' },
  median_gross_rent: { title: 'Median gross rent', unit: 'USD' },
  total_pop: { title: 'Total population', unit: 'people' },
  renter_share: { title: 'Renter share', unit: '% of occupied units' },
};
const LEGEND_COLORS = {
  median_hh_income: ['#fff7bc', '#d95f0e'],
  median_gross_rent: ['#eff3ff', '#2171b5'],
  total_pop: ['#f7fcf5', '#006d2c'],
  renter_share: ['#f2f0f7', '#54278f'],
};

function element(document, tag, text, attributes = {}) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}
function number(value, digits = 0) {
  return value == null || !Number.isFinite(value)
    ? '—'
    : new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(value);
}
function metricValue(row, key) {
  if (!row) return null;
  if (key === 'renter_share') return renterShare(row);
  const value = row[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function formatMetric(row, key) {
  const value = metricValue(row, key);
  if (value == null) return '—';
  if (key === 'median_hh_income' || key === 'median_gross_rent') return `$${number(value)}`;
  if (key === 'renter_share') return `${number(value * 100, 1)}%`;
  return number(value);
}
function legendNumber(value, key) {
  if (key === 'renter_share') return `${number(value * 100, 1)}%`;
  if (key === 'median_hh_income' || key === 'median_gross_rent') return number(value);
  return number(value);
}
function makeTable(document, label, headers, rows, dataAttribute, rowAttributes) {
  const table = element(document, 'table', null, { 'aria-label': label, [dataAttribute]: '' });
  const thead = element(document, 'thead');
  const headRow = element(document, 'tr');
  for (const header of headers) headRow.append(element(document, 'th', header, { scope: 'col' }));
  thead.append(headRow);
  const tbody = element(document, 'tbody');
  for (const row of rows) {
    const tr = element(document, 'tr', null, rowAttributes(row));
    for (const cell of row.cells) {
      tr.append(element(document, cell.header ? 'th' : 'td', cell.text, cell.header ? { scope: 'row', ...(cell.attributes ?? {}) } : cell.attributes));
    }
    tbody.append(tr);
  }
  table.append(thead, tbody);
  return table;
}

export function mountAnalytics({ map, container, legendHost = null, census, rent, store }) {
  const document = container.ownerDocument;
  const contentHost = document.createElement('div');
  const exportRow = element(document, 'div', null, { class: 'export-actions', 'aria-label': 'Export analytics data' });
  const exportButton = element(document, 'button', 'Download analytics CSV', {
    type: 'button', 'data-export-kind': 'analytics', 'data-export-format': 'csv', disabled: '',
  });
  const exportStatus = element(document, 'p', '', { class: 'analytics-export-status', 'data-export-status': 'analytics', role: 'status', 'aria-live': 'polite' });
  exportRow.append(exportButton, exportStatus);
  container.append(contentHost, exportRow);
  const tracts = Array.isArray(census?.tracts?.features)
    ? census.tracts.features
    : Array.isArray(census?.tracts) ? census.tracts : [];
  const rows = Array.isArray(census?.rows) ? census.rows : [];
  const overlay = census ? addCensusOverlay(map, tracts, rows, store) : null;
  const polygonTracts = new Set(tracts.map((feature) => feature.properties?.tract).filter(Boolean));
  const unmatchedTracts = new Set(rows.map((row) => row.tract).filter((tract) => tract && !polygonTracts.has(tract)));
  let viewModel = null;

  let lastKey = null;
  function setState(state = store.getState()) {
    // Camera moves and unrelated filters dispatch constantly; skip the rebuild unless an input changed.
    const key = JSON.stringify([state.selectedId, state.censusView, state.visible?.census]);
    if (key === lastKey && viewModel) return viewModel;
    lastKey = key;
    const view = state.censusView ?? { metric: 'median_hh_income', year: 2023 };
    const metricKey = METRICS[view.metric] ? view.metric : 'median_hh_income';
    const metric = METRICS[metricKey];
    const id = state.selectedId;
    const tractFeature = tracts.find((feature) => feature.properties?.appId === id || `tract:${feature.properties?.geoid}` === id);
    const tract = tractFeature?.properties?.tract ?? (typeof id === 'string' && /^tract:\d{5}\d{6}$/.test(id) ? id.slice(-6) : null);
    const selectedTract = tract ? { tract, series: getTractSeries(rows, tract) } : null;
    const selectedRow = selectedTract?.series.find((row) => row.year === view.year) ?? null;
    const selectedValue = metricValue(selectedRow, metricKey);
    const latestRent = Array.isArray(rent) && rent.length ? rent[rent.length - 1] : null;
    const annualRent = latestRent ? getAnnualRentChange(rent, latestRent.month) : null;
    const children = [element(document, 'h2', 'Census and rent analysis')];

    if (!census) {
      children.push(element(document, 'p', 'Census tract data unavailable; rent history may still be shown.', { class: 'analytics-error' }));
    } else {
      children.push(element(document, 'p', 'Essex County census tracts · tract estimates are not Newark totals.', { class: 'analytics-geography' }));
      children.push(element(document, 'p', 'Supplied census rows · source release and tract vintage metadata unavailable.', { class: 'analytics-source' }));
      children.push(element(document, 'p', 'Historical comparisons use matching six-digit tract keys and reuse the mapped polygons; no tract-vintage crosswalk is available.', { class: 'analytics-comparability' }));
      children.push(element(document, 'h3', `${metric.title} · ${view.year}`));
      const valueText = selectedRow ? formatMetric(selectedRow, metricKey) : '—';
      children.push(element(document, 'p', valueText, { 'data-metric': metricKey, class: 'analytics-value' }));
      children.push(element(document, 'p', `${metric.unit} · tract estimate`, { class: 'analytics-units' }));
      if (selectedTract) {
        children.push(element(document, 'p', `Selected tract ${selectedTract.tract}`, { class: 'analytics-tract-label' }));
        const history = selectedTract.series.map((row) => ({
          cells: [
            { text: String(row.year), header: true },
            ...Object.keys(METRICS).map((key) => ({ text: formatMetric(row, key), attributes: { 'data-metric': key } })),
          ],
        }));
        children.push(element(document, 'h3', `Selected tract history · ${selectedTract.tract}`));
        children.push(makeTable(document, `Census estimates for tract ${selectedTract.tract}`,
          ['Year', 'Median household income (USD)', 'Median gross rent (USD)', 'Total population (people)', 'Renter share (%)'], history,
          'data-census-history', (row) => ({ 'data-year': row.cells[0].text })));
      } else {
        children.push(element(document, 'p', 'Select a census tract to view its year-specific estimates.', { class: 'analytics-hint' }));
      }
      const unmatchedText = `${unmatchedTracts.size} historical tract key${unmatchedTracts.size === 1 ? '' : 's'} ${unmatchedTracts.size === 1 ? 'has' : 'have'} no mapped polygon.`;
      children.push(element(document, 'p', unmatchedText, { class: 'analytics-unmatched' }));
      const legend = element(document, 'div', null, { class: 'analytics-legend', 'aria-label': `${metric.title} legend`, 'data-census-legend': '' });
      const domain = getCensusMetricDomain(rows.filter((row) => row.year === view.year && polygonTracts.has(row.tract)), metricKey);
      if (domain) {
        const [low, middle, high] = domain;
        const [lowColor, highColor] = LEGEND_COLORS[metricKey];
        for (const [label, color] of [
          [`Lower · ${legendNumber(low, metricKey)}`, lowColor],
          [`Higher · ${legendNumber(high, metricKey)}`, highColor],
          ['No data', '#d1d5db'],
        ]) {
          const item = element(document, 'span', label, { class: 'analytics-legend-item' });
          const swatch = element(document, 'span', null, { class: 'analytics-legend-swatch', 'aria-hidden': 'true' });
          swatch.style.backgroundColor = color;
          swatch.style.display = 'inline-block';
          swatch.style.width = '0.8rem';
          swatch.style.height = '0.8rem';
          swatch.style.marginRight = '0.3rem';
          item.prepend(swatch);
          legend.append(item);
        }
      } else {
        legend.append(element(document, 'span', 'No data'));
      }
      legend.append(element(document, 'span', `Units: ${metric.unit}`, { class: 'analytics-legend-units' }));
      if (legendHost) legendHost.replaceChildren(legend);
      else children.push(legend);
    }

    if (!rent) {
      children.push(element(document, 'p', 'Rent series unavailable; tract census estimates remain available.', { class: 'analytics-error' }));
    } else {
      children.push(element(document, 'p', 'Zillow rent series · geography and units unverified.', { class: 'analytics-rent-source' }));
      if (latestRent) {
        children.push(element(document, 'p', `Rent index · ${latestRent.month}: ${number(latestRent.value)}`, { class: 'analytics-rent-value' }));
        children.push(element(document, 'p', `Observation date: ${latestRent.date}`, { class: 'analytics-rent-date' }));
        const change = annualRent?.change == null ? 'Year-over-year change unavailable' : `Year-over-year change: ${(annualRent.change * 100).toFixed(1)}%`;
        children.push(element(document, 'p', change, { class: 'analytics-rent-change' }));
      } else {
        children.push(element(document, 'p', 'No rent observations are available.', { class: 'analytics-error' }));
      }
      const rentRows = rent.map((row) => {
        const change = getAnnualRentChange(rent, row.month);
        return {
          month: row.month,
          cells: [
            { text: row.month, header: true },
            { text: row.date ?? '—' },
            { text: number(row.value) },
            { text: change.change == null ? '—' : `${(change.change * 100).toFixed(1)}%` },
          ],
        };
      });
      const history = element(document, 'details', null, { class: 'analytics-history' });
      history.open = contentHost.querySelector('.analytics-history')?.open ?? false;
      history.append(element(document, 'summary', 'Supplied monthly rent history'), makeTable(document, 'Supplied rent index observations', ['Month', 'Observation date', 'Rent index (units unverified)', 'Year-over-year change'], rentRows,
        'data-rent-history', (row) => ({ 'data-month': row.month })));
      children.push(history);
    }
    contentHost.replaceChildren(...children);
    overlay?.setState(state);
    viewModel = { selectedTract, selectedRow, selectedValue, latestRent, annualRent };
    exportButton.disabled = !(selectedTract?.series?.length || rent?.length);
    return viewModel;
  }

  const unsubscribe = store.subscribe?.(() => setState());
  setState();
  return {
    setState,
    getViewModel: () => viewModel,
    getExportData: () => ({ selectedTract: viewModel?.selectedTract ?? null, rent }),
    setExportStatus(message) { exportStatus.textContent = message; },
    destroy() { unsubscribe?.(); overlay?.destroy(); container.replaceChildren(); },
  };
}
