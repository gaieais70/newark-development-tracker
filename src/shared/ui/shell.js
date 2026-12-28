import { showDetails } from './details.js';
import { filterPermits } from '../../features/permits/filter.js';
import { mergeCatalog } from '../catalog-merge.js';
import { MENU } from '../../home/menu.js';
import { GRID_STEPS } from '../../features/permits/overlay.js';
import { HOME_STEPS } from '../../features/desk/town-totals.js';
import { MAP_THEMES, showTheme, themeOf } from '../../features/map/themes.js';

const BUNDLED_CATALOG_TEXT = {
  projects: 'Newark projects from adopted tax abatement ordinances',
  pilot: 'parcel outlines named in those ordinances (turn on the PILOT layer to see them)',
  pilotAgreements: 'tax abatement agreements, status unknown',
};

const LOADING_TEXT = { permits: 'Loading building permits.', census: 'Loading census tracts and rents.' };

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
  const header = create(document, 'header', null, { className: 'app-header' });
  const brand = create(document, 'div', null, { className: 'brand-block' });
  brand.append(create(document, 'h1', 'North Jersey Housing Tracker'));
  const nav = create(document, 'nav', null, { className: 'section-nav', 'aria-label': 'Sections' });
  for (const [key, label] of MENU) nav.append(create(document, 'button', label, key === 'home' ? { type: 'button', 'data-home': '' } : { type: 'button', 'data-section': key, 'aria-pressed': 'false' }));
  const sidebar = create(document, 'aside', null, { id: 'sidebar', 'aria-label': 'Section controls' });
  const mapButton = create(document, 'button', 'Map', { type: 'button', 'data-renderer': 'map', 'aria-pressed': 'true' });
  const isoButton = create(document, 'button', '3D blocks', { type: 'button', 'data-renderer': 'isometric', 'aria-pressed': 'false' });
  const controls = create(document, 'div', null, { className: 'sidebar-content' });
  const fieldset = (legendText, className = '') => {
    const field = create(document, 'fieldset', null, { className });
    field.append(create(document, 'legend', legendText));
    return field;
  };
  const segmented = (label, ...buttons) => {
    const row = create(document, 'div', null, { className: 'segmented', role: 'group', 'aria-label': label });
    row.append(...buttons);
    return row;
  };
  const rendererField = fieldset('View', 'view-options');
  const street = create(document, 'button', 'Street', { type: 'button', 'data-basemap': 'street', 'aria-pressed': 'true' });
  const satellite = create(document, 'button', 'Satellite', { type: 'button', 'data-basemap': 'satellite', 'aria-pressed': 'false' });
  const pitchLabel = create(document, 'label', null, { className: 'check-row' });
  const pitch = create(document, 'input', null, { type: 'checkbox', id: 'map-pitch-3d' });
  pitchLabel.append(pitch, create(document, 'span', 'Tilt the map and show building heights'));
  rendererField.append(segmented('View', mapButton, isoButton), segmented('Background', street, satellite), pitchLabel);
  const searchField = create(document, 'div', null, { className: 'search-tools', role: 'search' });
  const searchLabel = create(document, 'label', 'Permit, project, vacant-site, or housing-site ID, name, or address', { for: 'record-search', className: 'visually-hidden' });
  const searchInput = create(document, 'input', null, { id: 'record-search', type: 'search', 'data-search-input': '',
    autocomplete: 'off', placeholder: 'Find a project or permit' });
  const searchCount = create(document, 'p', '0 matches', { 'data-search-count': '', 'aria-live': 'polite' });
  const searchGuidance = create(document, 'p', 'Search projects, loaded permits, City-linked housing tracker points, and imported catalogs by ID, name, or address.', {
    'data-search-guidance': '', className: 'control-note' });
  const searchAnnouncement = create(document, 'p', '', { 'data-search-announcement': '', role: 'status', 'aria-live': 'polite' });
  const searchResults = create(document, 'ol', null, { className: 'search-results', 'data-search-results': '', 'aria-label': 'Search results' });
  const searchPopover = create(document, 'div', null, { className: 'search-popover', hidden: '' });
  searchPopover.append(searchCount, searchGuidance, searchResults);
  searchField.append(searchLabel, searchInput, searchPopover, searchAnnouncement);
  const layerField = fieldset('Newark and Essex County', 'layer-list');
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
  const housingField = fieldset('City-linked housing tracker');
  housingField.append(housingSitesStatus, housingSitesExport, housingExportStatus);
  const permitField = fieldset('Filter permits');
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
  const projectField = fieldset('Newark project status');
  const projectStatus = create(document, 'select', null, { id: 'project-status-filter', 'aria-label': 'Filter projects by status' });
  for (const value of ['all', 'proposed', 'approved', 'under_construction', 'completed', 'on_hold', 'cancelled', 'unknown']) {
    const label = value === 'all' ? 'All statuses' : value.replaceAll('_', ' ');
    projectStatus.append(create(document, 'option', label, { value }));
  }
  projectField.append(create(document, 'label', 'Show projects that are', { for: 'project-status-filter' }), projectStatus,
    create(document, 'p', '"Approved" on a bundled project means a Newark tax abatement ordinance was adopted, not that construction has begun.', { className: 'control-note' }));
  const censusField = fieldset('Shade tracts by');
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
  const censusLegendHost = create(document, 'div');
  censusField.append(censusLegendHost);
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
  const shareField = create(document, 'div', null, { className: 'view-link-tools' });
  const copyViewLink = create(document, 'button', 'Share', { type: 'button', 'data-copy-view-link': '' });
  const sharePopover = create(document, 'div', null, { className: 'share-popover', hidden: '' });
  const viewLinkPrivacy = create(document, 'p', 'The link includes map and filter settings only. It leaves out your search, selection, and files imported in this tab.', {
    className: 'control-note', 'data-view-link-privacy': '',
  });
  const viewLinkStatus = create(document, 'p', '', { 'data-view-link-status': '', role: 'status', 'aria-live': 'polite' });
  const viewLinkIssues = create(document, 'ul', null, { 'data-view-link-issues': '', 'aria-label': 'View link notices', 'aria-live': 'polite' });
  const viewLinkFallbackLabel = create(document, 'label', 'Copy this address manually', { for: 'view-link-fallback', hidden: '', 'data-view-link-fallback-label': '' });
  const viewLinkFallback = create(document, 'input', null, { id: 'view-link-fallback', type: 'url', readonly: '', hidden: '', 'data-view-link-fallback': '' });
  sharePopover.append(viewLinkStatus, viewLinkIssues, viewLinkFallbackLabel, viewLinkFallback, viewLinkPrivacy);
  shareField.append(copyViewLink, sharePopover);
  const sourcePanelHost = create(document, 'div', null, { className: 'source-panel-host', 'data-source-panel-host': '' });
  const group = (title, key, ...children) => {
    const node = create(document, 'details', null, { className: 'sidebar-group', 'data-sidebar-group': key });
    node.append(create(document, 'summary', title), ...children);
    return node;
  };
  const loadingNote = (key) => create(document, 'p', LOADING_TEXT[key], { className: 'loading-note', 'data-loading-note': key, role: 'status', hidden: '' });

  const themeList = create(document, 'div', null, { className: 'theme-list', role: 'group', 'aria-label': 'What the map shows' });
  for (const { key, label, hint } of MAP_THEMES) {
    const button = create(document, 'button', null, { type: 'button', 'data-map-theme': key, 'aria-pressed': 'false' });
    button.append(create(document, 'strong', label), create(document, 'span', hint));
    themeList.append(button);
  }
  const regionalLayersHost = create(document, 'div', null, { 'data-regional-layers-host': '' });
  const permitShortcut = create(document, 'button', 'Filter or download these permits', { type: 'button', className: 'text-button', 'data-open-section': 'newark', 'data-open-group': 'permits', hidden: '' });
  const abatementSummaryHost = create(document, 'div', null, { 'data-abatement-summary-host': '' });
  const analyticsEl = create(document, 'div', null, { id: 'analytics-panel', className: 'analytics-panel' });
  const municipalAcsHost = create(document, 'div', null, { 'data-municipal-acs-panel-host': '' });
  const analyticsTractHost = create(document, 'div', null, { 'data-analytics-tract-host': '' });
  analyticsEl.append(municipalAcsHost, loadingNote('census'), analyticsTractHost);
  const toolHosts = {};
  for (const key of ['sites', 'projects', 'policy']) toolHosts[key] = create(document, 'div', null, { 'data-tools-host': key });

  const contents = {
    map: ['What to show', themeList, permitShortcut, loadingNote('permits'), censusField, group('Map settings', 'layers', rendererField, regionalLayersHost, layerField)],
    sites: ['Check a site', toolHosts.sites],
    projects: ['Projects', toolHosts.projects, abatementSummaryHost, projectField],
    policy: ['Towns and laws', toolHosts.policy],
    newark: ['Data and sources', group('Newark building permits', 'permits', loadingNote('permits'), permitField), group('Census and rents', 'census', analyticsEl),
      sourcePanelHost, group('Newark housing tracker points', 'housing', housingField), group('Import your own files', 'imports', catalogStatus, importField), create(document, 'p', 'An independent research tool built from public records. Not affiliated with any government. Not legal, tax, or investment advice.', { className: 'site-disclaimer' })],
  };
  const sectionPanels = new Map(Object.entries(contents).map(([key, [title, ...children]]) => {
    const node = create(document, 'section', null, { className: 'section-panel', 'data-section-panel': key, 'aria-label': title, hidden: '' });
    node.append(create(document, 'h2', title), ...children);
    controls.append(node);
    return [key, node];
  }));
  sidebar.append(controls);
  header.append(brand, nav, searchField, shareField);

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
  // On a phone the open key covers much of the map, so it starts closed there.
  setLegendExpanded(!(document.defaultView.matchMedia?.('(max-width: 790px)').matches ?? false));
  // Each entry names the layer it explains; the key lists only what is on the map. "regional:" layers belong to the desk.
  // The last item says at which distance it is drawn; without one it is drawn at both.
  const mapLegend = [
    ...HOME_STEPS.filter(([, , label]) => label).map(([, color, label]) => [label, color, 'area', 'regional:pipeline', 'far']),
    ...GRID_STEPS.map(([, color, label]) => [label, color, 'area', 'permits', 'far']),
    ['Large project, proposed', '#d39a2d', 'dot', 'regional:pipeline', 'near'], ['Large project, approved', '#2f62b3', 'dot', 'regional:pipeline', 'near'],
    ['Large project, under construction', '#c2461e', 'dot', 'regional:pipeline', 'near'], ['Large project, completed', '#5b6675', 'dot', 'regional:pipeline', 'near'],
    ['Large project, denied', '#1b2433', 'dot', 'regional:pipeline', 'near'], ['Newark tax abatement project', '#8064ad', 'dot', 'projects', 'near'],
    ['Rail or ferry station', '#0f766e', 'ring', 'regional:stations'], ['Opportunity Zone from 2027', '#0369a1', 'line', 'regional:zones'],
    ['New permit', '#2f62b3', 'dot', 'permits', 'near'], ['Alteration permit', '#7f9a86', 'dot', 'permits', 'near'],
    ['Demolition permit', '#b8432f', 'dot', 'permits', 'near'], ['Addition permit', '#d39a2d', 'dot', 'permits', 'near'],
    ['City-linked housing tracker site', '#db2777', 'dot', 'housingSites'],
    ['Newark boundary', '#202a44', 'line', 'boundary'],
    ['Opportunity Zone (2018, Newark only)', '#15803d', 'line', 'oz'], ['Urban Enterprise Zone (Newark only)', '#7c3aed', 'line', 'uez'],
    ['PILOT parcel', '#d97706', 'line', 'pilot'], ['Municipal boundary', '#334155', 'line', 'municipalities'], ['Municipal boundary', '#334155', 'line', 'regional:areas'],
  ];
  const isoLegend = [
    ['Permit', '#38bdf8', 'dot', 'permits'], ['Project', '#a78bfa', 'dot', 'projects'], ['Vacant site', '#fb923c', 'dot', 'vacancies'],
    ['City-linked housing tracker point', '#f472b6', 'dot', 'housingSites'],
    ['Building footprint', '#94a3b8', 'area', 'buildings'], ['Newark boundary', '#cbd5e1', 'line', 'boundary'],
    ['Opportunity Zone (2018)', '#22c55e', 'line', 'oz'], ['UEZ', '#f59e0b', 'line', 'uez'],
    ['PILOT parcel', '#06b6d4', 'line', 'pilot'], ['Municipal boundary', '#e879f9', 'line', 'municipalities'],
  ];
  let regionalLayers = {};
  const renderLegend = (renderer, visible = store.getState().visible) => {
    legend.dataset.legendRenderer = renderer;
    legendTitle.textContent = renderer === 'map' ? 'Map key' : 'Isometric features';
    legendItems.replaceChildren();
    for (const [label, color, shape, layer, range] of renderer === 'map' ? mapLegend : isoLegend) {
      const item = create(document, 'span', null, { className: 'legend-item' });
      item.hidden = (layer.startsWith('regional:') ? !regionalLayers[layer.slice(9)] : !visible[layer])
        || (renderer === 'map' && range === (regionalLayers.near === false ? 'near' : 'far'));
      const swatch = create(document, 'span', null, { className: `legend-swatch legend-swatch--${shape}`, 'aria-hidden': 'true' });
      swatch.style[shape === 'ring' ? 'borderColor' : 'backgroundColor'] = color;
      item.append(swatch, create(document, 'span', label));
      legendItems.append(item);
    }
  };
  renderLegend('map');
  legend.append(legendHeading, legendBody);
  legendBody.append(legendItems);
  const detailsEl = create(document, 'aside', null, { id: 'details-panel', className: 'details-panel', 'aria-label': 'Selected feature' });
  const detailsDrawer = create(document, 'div', null, { className: 'details-drawer', 'data-details-drawer': '' });
  const closeDetails = create(document, 'button', 'Close', { type: 'button', className: 'details-close', 'data-close-details': '' });
  detailsDrawer.append(closeDetails, detailsEl);
  showDetails(detailsEl, null);
  const loading = create(document, 'p', 'Loading the map and projects.', { className: 'map-loading', 'data-map-loading': '', role: 'status' });
  const layersButton = create(document, 'button', 'What to show', { type: 'button', className: 'layers-button', 'data-open-section': 'map' });
  const statusEl = create(document, 'div', '', { id: 'app-status', role: 'status', 'aria-live': 'polite' });
  const dismissStatus = create(document, 'button', 'Dismiss', { type: 'button', 'data-dismiss-status': '',
    'aria-label': 'Dismiss status notice' });
  const appNotice = create(document, 'div', null, { className: 'app-notice', 'data-app-notice': '', 'data-state': 'empty' });
  appNotice.append(statusEl, dismissStatus);
  workspace.append(mapEl, isoEl, legend, layersButton, loading, detailsDrawer);
  root.append(header, sidebar, workspace, appNotice);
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
  // Phones show either the map or the section panel. The Map tab shows the map; its layer choices open from the Layers button.
  const setMobilePanel = (panel) => {
    root.dataset.mobilePanel = panel;
  };
  for (const node of sectionPanels.get('newark').querySelectorAll('details[data-sidebar-group]')) {
    listen(node, 'toggle', () => { if (node.open) sectionListener?.('newark', node.dataset.sidebarGroup); });
  }
  let sectionListener = null;
  /** Opens a section, and one of its groups when `groupKey` names it. */
  const setSection = (key, groupKey = null) => {
    if (!sectionPanels.has(key)) return;
    root.dataset.section = key;
    for (const [name, node] of sectionPanels) node.hidden = name !== key;
    for (const button of nav.querySelectorAll('[data-section]')) button.setAttribute('aria-pressed', String(button.dataset.section === key));
    root.dataset.mobilePanel ??= 'map';
    controls.scrollTop = 0;
    const wanted = groupKey && sectionPanels.get(key).querySelector(`details[data-sidebar-group="${groupKey}"]`);
    if (wanted) wanted.open = true;
    sectionListener?.(key, groupKey);
  };
  listen(root, 'click', (event) => {
    const target = event.target.closest('button[data-section], button[data-open-section]');
    if (!target) return;
    setSection(target.dataset.section ?? target.dataset.openSection, target.dataset.openGroup);
    setMobilePanel(target.dataset.section === 'map' ? 'map' : 'controls');
  });
  listen(themeList, 'click', (event) => {
    const key = event.target.closest('button[data-map-theme]')?.dataset.mapTheme;
    if (!key) return;
    showTheme(store, key);
    setMobilePanel('map');
  });
  listen(closeDetails, 'click', () => {
    store.dispatch({ type: 'SELECT', id: null });
    mapEl.querySelector('canvas')?.focus?.({ preventScroll: true });
  });
  const setSearchOpen = (open) => { searchPopover.hidden = !open; };
  const setShareOpen = (open) => { sharePopover.hidden = !open; };
  listen(searchInput, 'focus', () => setSearchOpen(true));
  listen(searchInput, 'input', () => setSearchOpen(true));
  listen(searchResults, 'click', (event) => { if (event.target.closest('button')) setSearchOpen(false); });
  listen(document, 'pointerdown', (event) => {
    if (!searchField.contains(event.target)) { setSearchOpen(false); searchAnnouncement.textContent = ''; }
    if (!shareField.contains(event.target)) setShareOpen(false);
  });
  listen(header, 'keydown', (event) => {
    if (event.key === 'Escape') { setSearchOpen(false); setShareOpen(false); }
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
    const theme = themeOf(state.visible)?.key;
    for (const button of themeList.children) button.setAttribute('aria-pressed', String(button.dataset.mapTheme === theme));
    censusField.hidden = !state.visible.census;
    permitShortcut.hidden = !state.visible.permits;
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
    renderLegend(state.renderer, state.visible);
  };
  const unsubscribe = store.subscribe(sync);
  sync(store.getState());
  setSection('map');
  return {
    toolHosts, regionalLayersHost, censusLegendHost, setSection, setMobilePanel,
    onSection(listener) { sectionListener = listener; },
    /** Ends the first-load message once the map and the core records are on screen. */
    setReady() { loading.remove(); },
    setLoading(group, active) {
      for (const note of root.querySelectorAll(`[data-loading-note="${group}"]`)) note.hidden = !active;
    },
    setRegionalLayers(visible) {
      regionalLayers = { ...visible };
      renderLegend(store.getState().renderer);
    },
    mapEl, isoEl, workspace, analyticsEl, abatementSummaryHost, municipalAcsHost, analyticsTractHost, statusEl, detailsEl, controlsEl: controls, sourcePanelHost, permitActivityHost,
    setBundledCatalogs(catalogs = {}) {
      bundledCatalogs = { projects: catalogs.projects ?? [], pilot: catalogs.pilot ?? [], pilotAgreements: catalogs.pilotAgreements ?? [] };
      sync(store.getState());
    },
    setViewLink(url) { viewLinkFallback.value = url; },
    setViewLinkIssues(issues = []) {
      viewLinkIssues.replaceChildren(...issues.map((issue) => create(document, 'li', issue)));
      if (issues.length) setShareOpen(true);
    },
    setCopyStatus(message) {
      setShareOpen(true);
      viewLinkFallback.hidden = true;
      viewLinkFallbackLabel.hidden = true;
      viewLinkStatus.textContent = message;
    },
    showViewLinkFallback(url, message) {
      setShareOpen(true);
      viewLinkFallback.value = url;
      viewLinkFallback.hidden = false;
      viewLinkFallbackLabel.hidden = false;
      viewLinkFallback.focus();
      viewLinkFallback.select();
      viewLinkStatus.textContent = message;
    },
    renderSearch(query, { total = 0, results = [] } = {}) {
      const hasQuery = Boolean(String(query ?? '').trim());
      searchGuidance.hidden = hasQuery;
      searchCount.textContent = hasQuery ? `${total.toLocaleString('en-US')} ${total === 1 ? 'match' : 'matches'}${total > results.length ? ` · showing ${results.length}` : ''}` : '0 matches';
      searchResults.replaceChildren(...results.map((result) => {
        const item = create(document, 'li', null, { className: 'search-result' });
        const title = result.number && !String(result.number).startsWith('regional:') && result.title && result.title !== result.number
          ? `${result.number} · ${result.title}` : result.title || result.number || result.id;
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
    setHousingSitesAvailability({ available = false, pending = false, count = null, note = '' } = {}) {
      const toggle = layerField.querySelector('[data-layer="housingSites"]');
      if (toggle) toggle.disabled = !available;
      housingSitesExport.disabled = !available || pending;
      if (pending) { housingSitesStatus.textContent = 'The housing tracker points load when you open this section or turn on their layer.'; return; }
      housingSitesStatus.textContent = available
        ? (Number.isSafeInteger(count) ? count.toLocaleString('en-US') : 0) + ' City-linked housing tracker site points loaded. Project status is not inferred.'
        : 'City-linked housing tracker sites unavailable' + (note ? ': ' + note : '.');
    },
    destroy() { unsubscribe(); statusObserver.disconnect(); listeners.forEach((remove) => remove()); root.replaceChildren(); },
  };
}
