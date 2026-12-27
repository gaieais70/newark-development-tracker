import { showDetails } from './details.js';
import { filterPermits } from '../../features/permits/filter.js';
import { mergeCatalog } from '../catalog-merge.js';

const BUNDLED_CATALOG_TEXT = {
  projects: 'Newark projects from adopted tax abatement ordinances',
  pilot: 'parcel outlines named in those ordinances (turn on the PILOT layer to see them)',
  pilotAgreements: 'tax abatement agreements, status unknown',
};

const create = (document, tag, text, attrs = {}) => {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'className') el.className = value;
    else if (key === 'checked') el.checked = Boolean(value);
    else if (key === 'type') el.type = value;
    else el.setAttribute(key, value);
  }
  return el;
};

export function mountShell(root, store) {
  const document = root.ownerDocument;
  root.replaceChildren();
  root.classList.add('tracker-shell');
  const sidebar = create(document, 'aside', null, { id: 'sidebar', 'aria-label': 'Map controls' });
  const header = create(document, 'header', null, { className: 'brand-block' });
  header.append(create(document, 'h1', 'North Jersey Housing Tracker'),
    create(document, 'p', 'Housing policy for the seven counties that draw the most New Yorkers, with site tools for Newark and Hudson County.', { className: 'brand-summary' }));
  const viewportControls = create(document, 'nav', null, { className: 'view-switch', 'aria-label': 'Workspace view' });
  const mapButton = create(document, 'button', 'Map', { type: 'button', 'data-renderer': 'map', 'aria-pressed': 'true' });
  const isoButton = create(document, 'button', 'Isometric', { type: 'button', 'data-renderer': 'isometric', 'aria-pressed': 'false' });
  viewportControls.append(mapButton, isoButton);
  const mobileTabs = create(document, 'nav', null, { className: 'mobile-tabs', 'aria-label': 'Mobile panels' });
  for (const [tab, label] of [['map', 'Map'], ['controls', 'Controls'], ['details', 'Details'], ['analytics', 'Analytics']]) {
    mobileTabs.append(create(document, 'button', label, { type: 'button', 'data-mobile-tab': tab, 'aria-pressed': String(tab === 'map') }));
  }
  const controls = create(document, 'div', null, { className: 'sidebar-content' });
  const fieldset = (legendText, className = '') => {
    const field = create(document, 'fieldset', null, { className });
    field.append(create(document, 'legend', legendText));
    return field;
  };
  const rendererField = fieldset('Map style');
  const street = create(document, 'button', 'Street', { type: 'button', 'data-basemap': 'street', 'aria-pressed': 'true' });
  const satellite = create(document, 'button', 'Satellite', { type: 'button', 'data-basemap': 'satellite', 'aria-pressed': 'false' });
  rendererField.append(street, satellite);
  const pitchLabel = create(document, 'label', null, { className: 'check-row' });
  const pitch = create(document, 'input', null, { type: 'checkbox', id: 'map-pitch-3d' });
  pitchLabel.append(pitch, create(document, 'span', 'Tilt the 2D map'));
  rendererField.append(pitchLabel);
  const searchField = fieldset('Find a record', 'search-tools');
  const searchLabel = create(document, 'label', 'Permit, project, vacant-site, or housing-site ID, name, or address', { for: 'record-search' });
  const searchInput = create(document, 'input', null, { id: 'record-search', type: 'search', 'data-search-input': '',
    autocomplete: 'off', placeholder: 'Name, address, permit, or ID' });
  const searchCount = create(document, 'p', '0 matches', { 'data-search-count': '', 'aria-live': 'polite' });
  const searchGuidance = create(document, 'p', 'Search projects, loaded permits, City-linked housing tracker points, and imported catalogs by ID, name, or address.', {
    'data-search-guidance': '', className: 'control-note' });
  const searchAnnouncement = create(document, 'p', '', { 'data-search-announcement': '', role: 'status', 'aria-live': 'polite' });
  const searchResults = create(document, 'ol', null, { className: 'search-results', 'data-search-results': '', 'aria-label': 'Search results' });
  searchField.append(searchLabel, searchInput, searchCount, searchGuidance, searchResults, searchAnnouncement);
  const layerField = fieldset('Visible layers', 'layer-list');
  const layerNames = [
    ['boundary', 'Newark boundary'], ['oz', 'Newark Opportunity Zones (2018 list)'], ['uez', 'Urban Enterprise Zone'],
    ['pilot', 'PILOT parcels'], ['municipalities', 'Municipal boundaries'], ['permits', 'Building permits'],
    ['projects', 'Development projects'], ['vacancies', 'Vacant sites'], ['buildings', 'Building footprints'], ['census', 'Census shading'],
    ['housingSites', 'City-linked housing tracker sites'],
  ];
  for (const [key, label] of layerNames) {
    const row = create(document, 'label', null, { className: 'check-row' });
    const input = create(document, 'input', null, { type: 'checkbox', 'data-layer': key });
    row.append(input, create(document, 'span', label));
    layerField.append(row);
  }
  const housingSitesStatus = create(document, 'p', 'Loading the local housing snapshot.', {
    className: 'control-note', 'data-housing-sites-status': '', role: 'status', 'aria-live': 'polite',
  });
  const housingSitesExport = create(document, 'button', 'Download all housing tracker source points (CSV)', {
    type: 'button', 'data-export-kind': 'housing-sites', 'data-export-format': 'csv', disabled: '',
  });
  const housingExportStatus = create(document, 'p', '', { className: 'control-note', 'data-export-status': 'housing-sites', role: 'status', 'aria-live': 'polite' });
  layerField.append(housingSitesStatus, housingSitesExport, housingExportStatus);
  const permitField = fieldset('Permit records');
  const typeLabel = create(document, 'label', 'Permit type', { for: 'permit-type-filter' });
  const type = create(document, 'select', null, { id: 'permit-type-filter' });
  for (const value of ['All', 'New', 'Alteration', 'Demolition', 'Addition']) type.append(create(document, 'option', value, { value }));
  const dates = create(document, 'div', null, { id: 'permit-date-filter', className: 'date-filter' });
  const fromLabel = create(document, 'label', 'From', { for: 'permit-date-from' });
  const from = create(document, 'input', null, { type: 'date', id: 'permit-date-from' });
  const toLabel = create(document, 'label', 'To', { for: 'permit-date-to' });
  const to = create(document, 'input', null, { type: 'date', id: 'permit-date-to' });
  dates.append(fromLabel, from, toLabel, to);
  const presetRow = create(document, 'div', null, { className: 'preset-row', 'aria-label': 'Recent permit ranges' });
  for (const days of [7, 30, 90]) presetRow.append(create(document, 'button', `${days} days`, {
    type: 'button', 'data-permit-days': String(days), disabled: '',
  }));
  const filterError = create(document, 'p', '', { className: 'filter-error', 'data-permit-filter-error': '', 'aria-live': 'polite' });
  const permitHint = create(document, 'p', 'Includes both dates. Recent ranges end at the newest permit date, and the newest two months are incomplete.', { className: 'control-note', 'data-permit-freshness': '' });
  const permitActivityHost = create(document, 'div', null, { className: 'permit-activity-host', 'data-permit-activity-host': '' });
  const exportRow = create(document, 'div', null, { className: 'export-actions', 'aria-label': 'Export filtered permits' });
  const exportCsv = create(document, 'button', 'Download CSV', { type: 'button', 'data-export-kind': 'permits', 'data-export-format': 'csv', disabled: '' });
  const exportGeoJson = create(document, 'button', 'Download GeoJSON', { type: 'button', 'data-export-kind': 'permits', 'data-export-format': 'geojson', disabled: '' });
  const exportStatus = create(document, 'p', '', { 'data-export-status': 'permits', role: 'status', 'aria-live': 'polite' });
  exportRow.append(exportCsv, exportGeoJson);
  permitField.append(typeLabel, type, dates, presetRow, filterError, permitHint, permitActivityHost, exportRow, exportStatus);
  const projectField = fieldset('Project status');
  const projectStatus = create(document, 'select', null, { id: 'project-status-filter', 'aria-label': 'Filter projects by status' });
  for (const value of ['all', 'proposed', 'approved', 'under_construction', 'completed', 'on_hold', 'cancelled', 'unknown']) {
    const label = value === 'all' ? 'All statuses' : value.replaceAll('_', ' ');
    projectStatus.append(create(document, 'option', label, { value }));
  }
  projectField.append(create(document, 'label', 'Filter projects', { for: 'project-status-filter' }), projectStatus,
    create(document, 'p', '"Approved" on a bundled project means a Newark tax abatement ordinance was adopted, not that construction has begun.', { className: 'control-note' }));
  const censusField = fieldset('Census map and panel');
  const censusMetric = create(document, 'select', null, { id: 'census-metric-filter', 'aria-label': 'Census measure' });
  for (const [value, label] of [['median_hh_income', 'Median household income'], ['median_gross_rent', 'Median gross rent'],
    ['total_pop', 'Total population'], ['renter_share', 'Renter share']]) {
    censusMetric.append(create(document, 'option', label, { value }));
  }
  const censusYear = create(document, 'select', null, { id: 'census-year-filter', 'aria-label': 'Census year' });
  censusYear.append(create(document, 'option', '2023', { value: '2023' }));
  censusField.append(create(document, 'label', 'Measure', { for: 'census-metric-filter' }), censusMetric,
    create(document, 'label', 'Year', { for: 'census-year-filter' }), censusYear,
    create(document, 'p', 'Geography: Essex County census tracts. Tract values are not Newark totals.', { className: 'control-note' }));
  const importField = fieldset('Import your own files');
  const importNames = [['projects', 'Project catalog · CSV', '.csv,text/csv'],
    ['vacancies', 'Vacant sites · CSV or GeoJSON', '.csv,.json,.geojson,text/csv,application/json,application/geo+json'],
    ['pilot', 'PILOT parcels · GeoJSON', '.json,.geojson,application/json,application/geo+json'],
    ['pilot-agreements', 'PILOT agreements · CSV', '.csv,text/csv'],
    ['municipalities', 'Municipalities · GeoJSON', '.json,.geojson,application/json,application/geo+json']];
  const catalogStatus = create(document, 'div', null, { className: 'catalog-status', 'aria-live': 'polite' });
  const emptyText = {
    projects: 'No verified project catalog is loaded. Import a projects CSV.',
    vacancies: 'No verified vacant-site file is loaded. Import CSV or GeoJSON.',
    pilot: 'No verified PILOT parcel boundaries are loaded. Import GeoJSON.',
    pilotAgreements: 'No PILOT agreement list is loaded. Import a CSV.',
    municipalities: 'Census 2026 Newark and Harrison outlines are loaded. A validated municipality GeoJSON can replace both for this tab.',
  };
  for (const [kind, text] of Object.entries(emptyText)) catalogStatus.append(create(document, 'p', text, { 'data-catalog-status': kind }));
  let bundledCatalogs = { projects: [], pilot: [], pilotAgreements: [] };
  const agreementList = create(document, 'ul', null, { className: 'agreement-list', 'aria-label': 'PILOT and tax abatement agreements', 'data-pilot-agreements': '' });
  for (const [kind, label, accept] of importNames) {
    const row = create(document, 'label', null, { className: 'import-row' });
    row.append(create(document, 'span', label));
    row.append(create(document, 'input', null, { type: 'file', 'data-import-kind': kind, accept }));
    const issues = create(document, 'ul', null, { className: 'import-issues', 'data-import-issues': kind,
      'aria-label': `${label} validation issues`, 'aria-live': 'polite', 'aria-relevant': 'additions text' });
    importField.append(row, issues);
  }
  const municipalitySourceNote = create(document, 'p', 'Census 2026 TIGERweb county-subdivision boundaries, vintage January 1, 2026. Statistical geography; not a survey or legal land description.', {
    className: 'control-note', 'data-municipality-source-note': '',
  });
  const municipalityLocalStatus = create(document, 'p', '', { className: 'control-note', 'data-municipality-local-status': '', 'aria-live': 'polite' });
  const municipalityProvenance = create(document, 'ul', null, { className: 'municipality-provenance', 'data-municipality-provenance': '', 'aria-label': 'Local municipality source details' });
  const clearMunicipalities = create(document, 'button', 'Clear local municipality file', { type: 'button', 'data-clear-municipalities': '', hidden: '' });
  importField.append(municipalitySourceNote, municipalityLocalStatus, municipalityProvenance, clearMunicipalities,
    create(document, 'p', 'Files are validated locally and remain in this tab session. Refresh to clear them.', { className: 'control-note' }));
  const requestLink = create(document, 'a', 'See the file formats', { href: `${import.meta.env?.BASE_URL ?? '/'}import-formats.md` });
  importField.append(requestLink, agreementList);
  const shareField = fieldset('Share this view', 'view-link-tools');
  const copyViewLink = create(document, 'button', 'Copy view link', { type: 'button', 'data-copy-view-link': '' });
  const viewLinkPrivacy = create(document, 'p', 'The link includes map and filter settings only. It leaves out your search, selection, and files imported in this tab.', {
    className: 'control-note', 'data-view-link-privacy': '',
  });
  const viewLinkStatus = create(document, 'p', '', { 'data-view-link-status': '', role: 'status', 'aria-live': 'polite' });
  const viewLinkIssues = create(document, 'ul', null, { 'data-view-link-issues': '', 'aria-label': 'View link notices', 'aria-live': 'polite' });
  const viewLinkFallbackLabel = create(document, 'label', 'Copy this address manually', { for: 'view-link-fallback', hidden: '', 'data-view-link-fallback-label': '' });
  const viewLinkFallback = create(document, 'input', null, { id: 'view-link-fallback', type: 'url', readonly: '', hidden: '', 'data-view-link-fallback': '' });
  shareField.append(copyViewLink, viewLinkPrivacy, viewLinkStatus, viewLinkIssues, viewLinkFallbackLabel, viewLinkFallback);
  const sourcePanelHost = create(document, 'div', null, { className: 'source-panel-host', 'data-source-panel-host': '' });
  const group = (title, key, ...children) => {
    const node = create(document, 'details', null, { className: 'sidebar-group', 'data-sidebar-group': key });
    node.append(create(document, 'summary', title), ...children);
    return node;
  };
  controls.append(searchField, group('Map layers and style', 'layers', rendererField, layerField), group('Newark permits, projects, and census', 'newark', permitField, projectField, censusField),
    shareField, group('Sources and your own files', 'sources', sourcePanelHost, catalogStatus, importField));
  controls.append(create(document, 'p', 'An independent research tool built from public records. Not affiliated with any government. Not legal, tax, or investment advice.', { className: 'site-disclaimer' }));
  sidebar.append(header, viewportControls, controls);

  const workspace = create(document, 'main', null, { className: 'workspace' });
  const mapEl = create(document, 'section', null, { id: 'map-view', className: 'map-view', 'aria-label': 'Map view' });
  const isoEl = create(document, 'section', null, { id: 'iso-view', className: 'iso-view', 'aria-label': 'Isometric view', hidden: '' });
  isoEl.append(create(document, 'p', 'Building volumes are approximate; height units and source are unverified. The view caps visible buildings at 2,500.', { className: 'iso-help' }));
  const legend = create(document, 'section', null, { className: 'map-legend', 'aria-label': 'Map legend', 'data-legend-renderer': 'map' });
  const legendHeading = create(document, 'h2');
  const legendTitle = create(document, 'button', 'Permit type', { type: 'button', 'data-legend-toggle': '',
    'aria-controls': 'map-legend-body', 'aria-expanded': 'true' });
  legendHeading.append(legendTitle);
  const legendBody = create(document, 'div', null, { id: 'map-legend-body', 'data-legend-body': '' });
  const legendItems = create(document, 'div', null, { className: 'legend-items' });
  const setLegendExpanded = (expanded) => {
    legendTitle.setAttribute('aria-expanded', String(expanded));
    legendBody.hidden = !expanded;
    legend.dataset.collapsed = String(!expanded);
  };
  // The expanded legend covers much of the map, so it starts collapsed.
  setLegendExpanded(false);
  const mapLegend = [
    ['New permit', '#1f78b4', 'dot'], ['Alteration permit', '#33a02c', 'dot'],
    ['Demolition permit', '#e31a1c', 'dot'], ['Addition permit', '#ff7f00', 'dot'],
    ['Project', '#7c3aed', 'dot'], ['Vacant site', '#eab308', 'dot'],
    ['City-linked housing tracker site', '#db2777', 'dot'],
    ['Building footprint', '#94a3b8', 'area'], ['Newark boundary', '#202a44', 'line'],
    ['Opportunity Zone (2018)', '#15803d', 'line'], ['UEZ', '#7c3aed', 'line'],
    ['PILOT parcel', '#d97706', 'line'], ['Municipal boundary', '#334155', 'line'],
  ];
  const isoLegend = [
    ['Permit', '#38bdf8', 'dot'], ['Project', '#a78bfa', 'dot'], ['Vacant site', '#fb923c', 'dot'],
    ['City-linked housing tracker point', '#f472b6', 'dot'],
    ['Building footprint', '#94a3b8', 'area'], ['Newark boundary', '#cbd5e1', 'line'],
    ['Opportunity Zone (2018)', '#22c55e', 'line'], ['UEZ', '#f59e0b', 'line'],
    ['PILOT parcel', '#06b6d4', 'line'], ['Municipal boundary', '#e879f9', 'line'],
  ];
  const renderLegend = (renderer) => {
    legend.dataset.legendRenderer = renderer;
    legendTitle.textContent = renderer === 'map' ? 'Map symbols' : 'Isometric features';
    legendItems.replaceChildren();
    for (const [label, color, shape] of renderer === 'map' ? mapLegend : isoLegend) {
      const item = create(document, 'span', null, { className: 'legend-item' });
      const swatch = create(document, 'span', null, { className: `legend-swatch legend-swatch--${shape}`, 'aria-hidden': 'true' });
      swatch.style.backgroundColor = color;
      item.append(swatch, create(document, 'span', label));
      legendItems.append(item);
    }
  };
  renderLegend('map');
  legend.append(legendHeading, legendBody);
  legendBody.append(legendItems,
    create(document, 'p', 'OSM tiles are attributed on the map. City-linked housing tracker sites are source points; underlying attribution, reuse license, and record vintage are unknown. Other supplied layers have the source limits listed in Sources and data status.', { className: 'source-note' }));
  const analyticsEl = create(document, 'aside', null, { id: 'analytics-panel', className: 'analytics-panel', 'aria-label': 'Area data' });
  const municipalAcsHost = create(document, 'div', null, { 'data-municipal-acs-panel-host': '' });
  const analyticsTractHost = create(document, 'div', null, { 'data-analytics-tract-host': '' });
  const abatementSummaryHost = create(document, 'div', null, { 'data-abatement-summary-host': '' });
  analyticsEl.append(abatementSummaryHost, municipalAcsHost, analyticsTractHost);
  const detailsEl = create(document, 'aside', null, { id: 'details-panel', className: 'details-panel', 'aria-label': 'Selected feature' });
  showDetails(detailsEl, null);
  const statusEl = create(document, 'div', '', { id: 'app-status', role: 'status', 'aria-live': 'polite' });
  const dismissStatus = create(document, 'button', 'Dismiss', { type: 'button', 'data-dismiss-status': '',
    'aria-label': 'Dismiss status notice' });
  const appNotice = create(document, 'div', null, { className: 'app-notice', 'data-app-notice': '', 'data-state': 'empty' });
  appNotice.append(statusEl, dismissStatus);
  workspace.append(mapEl, isoEl, legend, analyticsEl, detailsEl);
  root.append(sidebar, mobileTabs, workspace, appNotice);
  // Status text is written by many modules; watch it so a dismissed notice returns only for a new message.
  let dismissedStatusText = null;
  const syncNotice = () => {
    const text = statusEl.textContent;
    if (text !== dismissedStatusText) dismissedStatusText = null;
    appNotice.dataset.state = !text.trim() ? 'empty' : dismissedStatusText === null ? 'shown' : 'dismissed';
  };
  const statusObserver = new document.defaultView.MutationObserver(syncNotice);
  statusObserver.observe(statusEl, { childList: true, characterData: true, subtree: true });

  const listeners = [];
  let latestPermitDate = null;
  let permitExportsAvailable = false;
  const listen = (el, event, handler) => { el.addEventListener(event, handler); listeners.push(() => el.removeEventListener(event, handler)); };
  listen(legendTitle, 'click', () => setLegendExpanded(legendTitle.getAttribute('aria-expanded') !== 'true'));
  listen(dismissStatus, 'click', () => {
    dismissedStatusText = statusEl.textContent;
    appNotice.dataset.state = 'dismissed';
  });
  listen(mapButton, 'click', () => store.dispatch({ type: 'SET_RENDERER', renderer: 'map' }));
  listen(isoButton, 'click', () => store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' }));
  listen(street, 'click', () => store.dispatch({ type: 'SET_BASEMAP', basemap: 'street' }));
  listen(satellite, 'click', () => store.dispatch({ type: 'SET_BASEMAP', basemap: 'satellite' }));
  listen(pitch, 'change', () => store.dispatch({ type: 'SET_MAP_PITCH_3D', enabled: pitch.checked }));
  for (const input of layerField.querySelectorAll('input[data-layer]')) listen(input, 'change', () => store.dispatch({ type: 'SET_LAYER', layer: input.dataset.layer, visible: input.checked }));
  const onPermitChange = () => store.dispatch({ type: 'SET_PERMIT_FILTER', filter: { type: type.value, from: from.value || null, to: to.value || null } });
  listen(type, 'change', onPermitChange); listen(from, 'change', onPermitChange); listen(to, 'change', onPermitChange);
  listen(agreementList, 'click', (event) => {
    const button = event.target.closest('button[data-record-id]');
    if (button) store.dispatch({ type: 'SELECT', id: button.dataset.recordId });
  });
  listen(projectStatus, 'change', () => store.dispatch({ type: 'SET_PROJECT_STATUS', status: projectStatus.value }));
  listen(clearMunicipalities, 'click', () => {
    store.dispatch({ type: 'SET_IMPORT', kind: 'municipalities', records: [] });
    const issues = root.querySelector('[data-import-issues="municipalities"]');
    issues?.replaceChildren();
  });
  const updateCensus = () => store.dispatch({ type: 'SET_CENSUS_VIEW', view: { metric: censusMetric.value, year: Number(censusYear.value) } });
  listen(censusMetric, 'change', updateCensus); listen(censusYear, 'change', updateCensus);
  for (const button of presetRow.querySelectorAll('button[data-permit-days]')) listen(button, 'click', () => {
    if (!latestPermitDate) return;
    const days = Number(button.dataset.permitDays);
    const end = new Date(`${latestPermitDate}T00:00:00.000Z`);
    end.setUTCDate(end.getUTCDate() - (days - 1));
    store.dispatch({ type: 'SET_PERMIT_FILTER', filter: { type: type.value, from: end.toISOString().slice(0, 10), to: latestPermitDate } });
  });
  for (const button of mobileTabs.querySelectorAll('button')) listen(button, 'click', () => {
    root.dataset.mobilePanel = button.dataset.mobileTab;
    for (const item of mobileTabs.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item === button));
  });
  const sync = (state) => {
    mapEl.hidden = state.renderer !== 'map';
    isoEl.hidden = state.renderer !== 'isometric';
    mapButton.setAttribute('aria-pressed', String(state.renderer === 'map'));
    isoButton.setAttribute('aria-pressed', String(state.renderer === 'isometric'));
    street.setAttribute('aria-pressed', String(state.basemap === 'street'));
    satellite.setAttribute('aria-pressed', String(state.basemap === 'satellite'));
    pitch.checked = Boolean(state.mapPitch3d);
    for (const input of layerField.querySelectorAll('input[data-layer]')) input.checked = state.visible[input.dataset.layer] !== false;
    type.value = state.permitFilter.type;
    from.value = state.permitFilter.from ?? '';
    to.value = state.permitFilter.to ?? '';
    projectStatus.value = state.projectStatus;
    censusMetric.value = state.censusView.metric;
    if ([...censusYear.options].some((option) => Number(option.value) === state.censusView.year)) censusYear.value = String(state.censusView.year);
    for (const [kind, rows] of Object.entries(state.imports)) {
      const guidance = catalogStatus.querySelector(`[data-catalog-status="${kind}"]`);
      if (!guidance) continue;
      if (kind === 'municipalities') continue;
      const bundledRows = mergeCatalog(bundledCatalogs[kind], rows).length - rows.length;
      const imported = `${rows.length} imported ${rows.length === 1 ? 'record' : 'records'} in this tab session.`;
      guidance.textContent = bundledRows
        ? `${bundledRows} bundled ${BUNDLED_CATALOG_TEXT[kind]}${rows.length ? `, plus ${imported}` : '.'}`
        : rows.length ? imported : emptyText[kind];
    }
    const agreements = mergeCatalog(bundledCatalogs.pilotAgreements, state.imports.pilotAgreements);
    // Newest status date first; records without a date keep their catalog order at the end.
    const ordered = agreements.map((item, index) => ({ item, index })).sort((a, b) => {
      const left = typeof a.item.asOf === 'string' ? a.item.asOf : '';
      const right = typeof b.item.asOf === 'string' ? b.item.asOf : '';
      return right.localeCompare(left) || a.index - b.index;
    }).map(({ item }) => item);
    agreementList.replaceChildren(...ordered.map((item) => {
      const row = create(document, 'li');
      const date = typeof item.asOf === 'string' && item.asOf ? ` · ${item.asOf}` : '';
      row.append(create(document, 'button', `${item.title ?? item.id}${item.status ? ` · ${item.status}` : ''}${date}`, {
        type: 'button', 'data-record-id': item.id,
      }));
      return row;
    }));
    const filterResult = filterPermits([], state.permitFilter);
    const invalid = !filterResult.ok;
    filterError.textContent = invalid ? filterResult.error : '';
    from.setAttribute('aria-invalid', String(invalid));
    to.setAttribute('aria-invalid', String(invalid));
    exportCsv.disabled = !permitExportsAvailable || invalid;
    exportGeoJson.disabled = !permitExportsAvailable || invalid;
    renderLegend(state.renderer);
  };
  const unsubscribe = store.subscribe(sync);
  sync(store.getState());
  return {
    toolsHost: controls,
    mapEl, isoEl, analyticsEl, abatementSummaryHost, municipalAcsHost, analyticsTractHost, statusEl, detailsEl, controlsEl: controls, sourcePanelHost, permitActivityHost,
    setBundledCatalogs(catalogs = {}) {
      bundledCatalogs = { projects: catalogs.projects ?? [], pilot: catalogs.pilot ?? [], pilotAgreements: catalogs.pilotAgreements ?? [] };
      sync(store.getState());
    },
    setViewLink(url) { viewLinkFallback.value = url; },
    setViewLinkIssues(issues = []) {
      viewLinkIssues.replaceChildren(...issues.map((issue) => create(document, 'li', issue)));
    },
    setCopyStatus(message) {
      viewLinkFallback.hidden = true;
      viewLinkFallbackLabel.hidden = true;
      viewLinkStatus.textContent = message;
    },
    showViewLinkFallback(url, message) {
      viewLinkFallback.value = url;
      viewLinkFallback.hidden = false;
      viewLinkFallbackLabel.hidden = false;
      viewLinkFallback.focus();
      viewLinkFallback.select();
      viewLinkStatus.textContent = message;
    },
    setMobilePanel(panel) {
      root.dataset.mobilePanel = panel;
      for (const item of mobileTabs.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item.dataset.mobileTab === panel));
    },
    renderSearch(query, { total = 0, results = [] } = {}) {
      const hasQuery = Boolean(String(query ?? '').trim());
      searchGuidance.hidden = hasQuery;
      searchCount.textContent = hasQuery ? `${total.toLocaleString('en-US')} ${total === 1 ? 'match' : 'matches'}${total > results.length ? ` · showing ${results.length}` : ''}` : '0 matches';
      searchResults.replaceChildren(...results.map((result) => {
        const item = create(document, 'li', null, { className: 'search-result' });
        const title = result.number && result.title && result.title !== result.number
          ? `${result.number} · ${result.title}` : result.number || result.title || result.id;
        const kindLabel = result.kind === 'housing_site' ? 'Housing site' : result.kind;
        const context = [kindLabel, result.status, result.date, result.address].filter(Boolean).join(' · ');
        item.append(create(document, 'p', title), create(document, 'p', context, { className: 'search-result-context' }),
          create(document, 'button', 'Show on map', { type: 'button', 'data-search-result': result.id }));
        return item;
      }));
    },
    setSearchAnnouncement(message) { searchAnnouncement.textContent = message; },
    setExportStatus(message) { exportStatus.textContent = message; },
    setHousingExportStatus(message) { housingExportStatus.textContent = message; },
    setMunicipalitySource(officialAvailable, records = []) {
      const hasLocal = records.length > 0;
      const catalogGuidance = catalogStatus.querySelector('[data-catalog-status="municipalities"]');
      clearMunicipalities.hidden = !hasLocal;
      municipalityProvenance.replaceChildren(...records.map((record) => {
        const item = create(document, 'li');
        item.textContent = `${record.title ?? record.id} · ${record.asOf ?? 'date not supplied'} · ${record.sourceUrl ?? 'source not supplied'}`;
        return item;
      }));
      if (hasLocal) {
        municipalityLocalStatus.textContent = `${records.length} local ${records.length === 1 ? 'boundary replaces' : 'boundaries replace'} the bundled pair for this tab session.`;
        if (catalogGuidance) catalogGuidance.textContent = officialAvailable
          ? `Showing ${records.length} local municipality ${records.length === 1 ? 'boundary' : 'boundaries'} instead of the Census 2026 pair for this tab. Clear the local file to restore Newark and Harrison.`
          : `Showing ${records.length} local municipality ${records.length === 1 ? 'boundary' : 'boundaries'}. The Census 2026 pair is unavailable; clear this file to return to the older Newark outline of unknown vintage.`;
        municipalitySourceNote.textContent = officialAvailable
          ? 'The locally supplied file replaces the Census 2026 pair until cleared. Local geography, vintage, and extent may differ; no tract join is performed.'
          : 'The Census 2026 snapshot is unavailable. The local file is shown until cleared; the older Newark outline remains separately toggleable.';
      } else if (officialAvailable) {
        municipalityLocalStatus.textContent = 'Showing the bundled Census 2026 Newark and Harrison outlines.';
        if (catalogGuidance) catalogGuidance.textContent = 'Census 2026 Newark and Harrison outlines are loaded. A validated municipality GeoJSON can replace both for this tab.';
        municipalitySourceNote.textContent = 'Census 2026 TIGERweb county-subdivision boundaries, vintage January 1, 2026. Statistical geography; not a survey or legal land description.';
      } else {
        municipalityLocalStatus.textContent = 'No bundled Newark/Harrison outline loaded. The older Newark outline has unknown vintage; other municipality boundaries are not available.';
        if (catalogGuidance) catalogGuidance.textContent = 'Census 2026 Newark/Harrison outlines are unavailable. The older Newark outline has unknown vintage; other municipality boundaries are not available.';
        municipalitySourceNote.textContent = 'The bundled Census 2026 outline is unavailable. The older Newark outline has unknown vintage; other municipality boundaries are not available.';
      }
    },
    setCensusYears(years) {
      const selected = store.getState().censusView.year;
      const validYears = [...new Set((years ?? []).filter(Number.isInteger))].sort((a, b) => a - b);
      if (!validYears.length) validYears.push(2023);
      if (!validYears.includes(selected)) validYears.push(selected);
      censusYear.replaceChildren(...validYears.map((year) => create(document, 'option', String(year), { value: String(year) })));
      censusYear.value = String(selected);
    },
    setPermitLatestDate(date) {
      latestPermitDate = date;
      for (const button of presetRow.querySelectorAll('button[data-permit-days]')) button.disabled = !date;
    },
    setPermitExportAvailability(available) {
      permitExportsAvailable = available === true;
      const filterResult = filterPermits([], store.getState().permitFilter);
      exportCsv.disabled = !permitExportsAvailable || !filterResult.ok;
      exportGeoJson.disabled = !permitExportsAvailable || !filterResult.ok;
    },
    setHousingSitesAvailability({ available = false, count = null, note = '' } = {}) {
      const toggle = layerField.querySelector('[data-layer="housingSites"]');
      if (toggle) toggle.disabled = !available;
      housingSitesExport.disabled = !available;
      housingSitesStatus.textContent = available
        ? (Number.isSafeInteger(count) ? count.toLocaleString('en-US') : 0) + ' City-linked housing tracker site points loaded. Project status is not inferred.'
        : 'City-linked housing tracker sites unavailable' + (note ? ': ' + note : '.');
    },
    destroy() { unsubscribe(); statusObserver.disconnect(); listeners.forEach((remove) => remove()); root.replaceChildren(); },
  };
}
