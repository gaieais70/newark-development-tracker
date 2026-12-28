// The developer desk: site screen, feasibility model, municipality comparison, and regional pipeline.

import { el, number, statusLabel } from './dom.js';
import { defaultInputs, municipalityPreset } from './feasibility.js';
import { municipalityRows, screenSite } from './screen.js';
import { DESK_LAYERS, mountDeskLayers } from './map-layers.js';
import { newZoneText, renderScreen } from './screen-view.js';
import { combineLots, lotKey, lotName } from './assembly.js';
import { renderSales } from './sales-view.js';
import { renderAssembly, renderLive, renderLiveLoading } from './live-view.js';
import { mountFeasibilityForm, renderFeasibility } from './feasibility-view.js';
import { municipalityColumns, pipelineColumns, renderProfile, sortableTable } from './tables-view.js';
import { feasibilityCsv, municipalitiesCsv, pipelineCsv, shortlistCsv } from './export.js';
import { mountFind } from './find-view.js';
import { createShortlist } from './shortlist.js';
import { mountShortlist } from './shortlist-view.js';
import { modelParam } from './site-link.js';
import { PIPELINE_STATUSES } from './data.js';
import { mountPolicy } from '../policy/policy-view.js';

// The other policy views share the panel that "Compare towns" opens.
const POLICY_VIEWS = [['laws', 'Laws and votes', 'What passed, what is pending, and when it takes effect'], ['moves', 'Moves from New York', 'People arriving and leaving by county, from tax filings']];

const LOT_ZOOM = 18; // a 25 ft lot is about 13 pixels wide here

// Each tool sits in one section of the app and says what it is for.
const TOOLS = [
  { key: 'screen', section: 'sites', label: 'Pick a point on the map', hint: 'For land without an address' },
  { key: 'find', section: 'sites', label: 'Search for lots', hint: 'Vacant, underbuilt, or publicly owned' },
  { key: 'feasibility', section: 'sites', label: 'Estimate a project', hint: 'Units, cost, yield, and land value' },
  { key: 'shortlist', section: 'sites', label: 'Saved sites', hint: 'Compare sites saved in this browser' },
  { key: 'policy', section: 'policy', label: 'Compare towns', hint: 'Rent limits, affordable homes owed, permits, and rents in 219 towns' },
  { key: 'municipalities', section: 'policy', label: 'Taxes and set-asides', hint: 'Tax rates, affordable set-asides, and approvals in Newark and Hudson County' },
  { key: 'pipeline', section: 'projects', label: 'List of large projects', hint: 'Status, homes, and a source for each' },
];

/**
 * `toolHosts` maps a section name to the element that holds its tool buttons, and `layersHost` holds the layer checkboxes;
 * `onOpen(section)` runs when a tool opens, and `onLayers(visible)` when a layer is shown or hidden.
 * `context()` returns the live { oz, uez, register } used by the screen; `selectRecord(id)` shows a record on the map;
 * `download(file)` saves an export; optional `lookup(point, options)` checks live lot records and constraints,
 * and `neighbours(point, options)` returns the outlines of the lots around it,
 * `sales(point, options)` returns recorded sales nearby, and `publishSite(points)` puts the site in the page address;
 * `find(filters, options)` searches lots, and `publishModel(text)` puts changed model inputs in the address;
 * `loadPolicy()` reads the housing policy files, and `publishPolicy(view)` puts the open policy view in the address.
 */
export function mountDesk({ root, toolHosts, layersHost, onOpen = null, onLayers = null, workspace, map, regional, records, context, selectRecord, showMap, download, abatements = 0, locate, lookup = null, neighbours = null, sales = null, find = null, publishSite = null, publishModel = null, loadPolicy = null, publishPolicy = null }) {
  const document = root.ownerDocument;
  const window = document.defaultView;
  const layers = mountDeskLayers(map, regional, records, { abatements });
  const towns = new Map(regional.municipalities.map((item) => [item.id, item]));
  let picking = false; // false, 'site' to place a new site, or 'lots' to add lots to it
  let modelled = null;
  let checking = 0;
  let site = null;
  let lookupRequest = null;
  let lotFilled = false;
  let landFilled = false;
  let modelTimer = null;
  const defaults = defaultInputs();
  let opener = null;
  let latest = null;
  let baseline = null;

  // Sidebar tools
  const buttons = new Map(TOOLS.map(({ key, label, hint: purpose }) => [key, el(document, 'button', null, { type: 'button', class: 'tool-button', 'data-desk-tool': key, 'aria-pressed': 'false' }, [el(document, 'strong', label), el(document, 'span', purpose)])]));
  const hint = el(document, 'p', '', { class: 'control-note', role: 'status', 'aria-live': 'polite', 'data-desk-hint': '' });
  const address = el(document, 'input', null, { type: 'text', id: 'desk-address', 'data-desk-address': '', placeholder: '280 Grove Street, Jersey City', autocomplete: 'off' });
  const addressMessage = el(document, 'p', '', { class: 'control-note', role: 'status', 'aria-live': 'polite', 'data-desk-address-status': '' });
  const checkAddress = async (text) => {
    address.value = text;
    addressMessage.textContent = 'Finding that address.';
    try {
      const { point } = await locate(text);
      if (address.value !== text) return; // the person has typed something else since
      addressMessage.textContent = '';
      screenAt(point, { zoom: 15 });
    } catch (error) { if (address.value === text) addressMessage.textContent = error.message; }
  };
  const addressForm = el(document, 'form', null, { class: 'desk-address' }, [el(document, 'label', 'Address', { for: 'desk-address' }),
    el(document, 'div', null, {}, [address, el(document, 'button', 'Check', { type: 'submit' })]), addressMessage]);
  addressForm.addEventListener('submit', (event) => { event.preventDefault(); void checkAddress(address.value); });
  const toggleInputs = new Map();
  const toggles = Object.entries(DESK_LAYERS).map(([key, { label }]) => {
    const input = el(document, 'input', null, { type: 'checkbox', 'data-desk-layer': key, checked: layers.visible()[key] });
    input.addEventListener('change', () => { layers.setVisible(key, input.checked); reportLayers(); });
    toggleInputs.set(key, input);
    return el(document, 'label', null, { class: 'check-row' }, [input, el(document, 'span', label)]);
  });
  const policyButtons = new Map([['towns', buttons.get('policy')], ...POLICY_VIEWS.map(([view, label, purpose]) => [view,
    el(document, 'button', null, { type: 'button', class: 'tool-button', 'data-policy-open': view, 'aria-pressed': 'false' }, [el(document, 'strong', label), el(document, 'span', purpose)])])]);
  const markPolicyView = (view) => {
    if (view != null) workspace.querySelector('.desk-panel--policy h2').textContent = POLICY_VIEWS.find(([key]) => key === view)?.[1] ?? 'Compare towns';
    for (const [key, button] of policyButtons) button.setAttribute('aria-pressed', String(view != null && key === (policyButtons.has(view) ? view : 'towns')));
  };
  const inSection = (section) => TOOLS.filter((tool) => tool.section === section).map(({ key }) => buttons.get(key));
  const [screenButton, ...siteButtons] = inSection('sites');
  const placed = [
    [toolHosts.sites, el(document, 'div', null, { class: 'tool-list' }, [addressForm, screenButton, hint, ...siteButtons])],
    [toolHosts.policy, el(document, 'div', null, { class: 'tool-list' }, [...policyButtons.values(), buttons.get('municipalities')])],
    [toolHosts.projects, el(document, 'div', null, { class: 'tool-list' }, inSection('projects'))],
    [layersHost, el(document, 'fieldset', null, {}, [el(document, 'legend', 'Newark and Hudson County'), ...toggles])],
  ].map(([host, node]) => { host.append(node); return node; });
  // The map key follows the zoom: totals from far away, single markers up close.
  const reportLayers = () => onLayers?.({ ...layers.visible(), near: layers.near() });
  let wasNear = layers.near();
  const onZoom = () => {
    if (layers.near() === wasNear) return;
    wasNear = layers.near();
    layers.showLabels();
    reportLayers();
  };
  map.on?.('zoom', onZoom);
  reportLayers();

  // Panels
  const panel = (name, title, content) => {
    const body = el(document, 'div', null, { class: 'desk-panel__body' }, content);
    const node = el(document, 'section', null, { class: `desk-panel desk-panel--${name}`, 'data-desk-panel': name, tabindex: '-1', 'aria-label': title, hidden: true }, [
      el(document, 'header', null, { class: 'desk-panel__header' }, [name === 'screen' ? el(document, 'strong', title) : el(document, 'h2', title), ...(['policy', 'municipalities'].includes(name) ? [] : [el(document, 'button', name === 'screen' ? 'Close' : 'Back to map', { type: 'button', 'data-desk-action': 'close' })])]), body]);
    workspace.append(node);
    return { node, body };
  };
  const message = () => el(document, 'p', '', { role: 'status', 'aria-live': 'polite', class: 'desk-muted' });

  const results = el(document, 'div', null, { class: 'desk-results' });
  const siteLabel = el(document, 'p', 'No site selected. Starting values are placeholders, not market data: replace rent, cost, and cap rate with your own.', { class: 'desk-muted', 'data-desk-site-label': '' });
  const modelMessage = message();
  const drawModel = (checked) => {
    const rendered = renderFeasibility(document, checked, { baseline });
    latest = rendered.result ? { values: checked.values, result: rendered.result } : null;
    const open = results.querySelector('details')?.open ?? false;
    results.replaceChildren(...rendered.nodes);
    if (open && results.querySelector('details')) results.querySelector('details').open = true;
    if (!latest || !publishModel) return;
    window.clearTimeout(modelTimer); // browsers limit how often the address may change
    modelTimer = window.setTimeout(() => publishModel(modelParam(latest.values, defaults, form.town.value)), 300);
  };
  const form = mountFeasibilityForm(document, { municipalities: regional.municipalities, onChange: drawModel });
  const backButton = el(document, 'button', 'Back to site', { type: 'button', 'data-desk-action': 'back-to-site', hidden: true });
  const saveButton = el(document, 'button', 'Save as comparison', { type: 'button', 'data-desk-action': 'baseline', 'aria-pressed': 'false' });
  const rows = municipalityRows(regional);
  const townTable = sortableTable(document, { caption: 'Newark and the 12 Hudson County municipalities', columns: municipalityColumns(document), initial: 'effective' });
  townTable.render(rows);
  const profile = el(document, 'div', null, { class: 'desk-profile', 'aria-live': 'polite' }, [el(document, 'p', 'Choose a municipality for its approvals, zoning rules, and sources.', { class: 'desk-muted' })]);
  const pipelineRows = regional.pipeline.map((item) => ({ ...item, municipalityName: towns.get(item.municipality).name }));
  const projectTable = sortableTable(document, { caption: 'Large projects reported in press and municipal documents', columns: pipelineColumns(document), initial: 'units', direction: 'desc' });
  const filter = (label, name, options) => {
    const control = el(document, 'select', null, { 'data-desk-filter': name }, [el(document, 'option', 'All', { value: '' }), ...options.map(([value, text]) => el(document, 'option', text, { value }))]);
    return { control, node: el(document, 'label', null, { class: 'desk-field' }, [el(document, 'span', label), control]) };
  };
  const townFilter = filter('Municipality', 'municipality', regional.municipalities.map((item) => [item.id, item.name]));
  const statusFilter = filter('Status', 'status', PIPELINE_STATUSES.map((status) => [status, statusLabel(status)]));
  const pipelineCount = message();
  const drawPipeline = () => {
    const visible = pipelineRows.filter((row) => (!townFilter.control.value || row.municipality === townFilter.control.value) && (!statusFilter.control.value || row.status === statusFilter.control.value));
    projectTable.render(visible);
    pipelineCount.textContent = `${visible.length} projects, ${number(visible.filter((row) => row.status !== 'denied').reduce((sum, row) => sum + (row.units ?? 0), 0))} units excluding denied projects.`;
  };
  for (const { control } of [townFilter, statusFilter]) control.addEventListener('change', drawPipeline);
  drawPipeline();

  const stamp = () => ({ exportedAt: new Date().toISOString(), checkedOn: regional.checkedOn });
  let storage = null;
  try { storage = window.localStorage; } catch { /* Blocked storage: the shortlist lasts until the page closes. */ }
  const shortlist = createShortlist(storage);
  const shortlistView = mountShortlist(document, { shortlist, onDownload: (items) => save(shortlistCsv(items, stamp())),
    onOpen: (item) => { void restore(item.points, { model: item.model && { town: item.townId, values: item.model.values } }); } });
  const finder = find ? mountFind(document, { municipalities: regional.municipalities, search: find, show: (found) => layers.setFound(found.map((row) => row.point)), download, stamp }) : null;
  const policyHost = el(document, 'div');
  const policyView = mountPolicy(policyHost, { load: loadPolicy ?? (() => Promise.reject(new Error('not configured'))), download, publish: (view) => { publishPolicy?.(view); markPolicyView(view); } });
  const panels = {
    policy: panel('policy', 'Housing policy', [policyHost]),
    find: panel('find', 'Search for lots', finder?.nodes ?? [el(document, 'p', 'Site search is unavailable.')]),
    shortlist: panel('shortlist', 'Saved sites', [shortlistView.node]),
    screen: panel('screen', 'Site report', []),
    feasibility: panel('feasibility', 'Estimate a project', [el(document, 'div', null, { class: 'desk-model' }, [form.form, el(document, 'div', null, {}, [
      siteLabel, results, el(document, 'div', null, { class: 'desk-actions' }, [backButton, el(document, 'button', 'Save site', { type: 'button', 'data-desk-action': 'save-site' }), saveButton, el(document, 'button', 'Download model (CSV)', { type: 'button', 'data-desk-action': 'model-csv' }), el(document, 'button', 'Print', { type: 'button', 'data-desk-action': 'print' })]), modelMessage,
      el(document, 'p', 'Screening model with a single stabilized year. It is not an appraisal, zoning opinion, or tax advice. Conventional tax is estimated by capitalizing income; the assessor may differ.', { class: 'desk-muted' })])])]),
    municipalities: panel('municipalities', 'Taxes and set-asides', [el(document, 'p', 'Compare towns on the effective rate. General rates are not comparable because assessments sit at different shares of market value.', { class: 'desk-muted' }),
      el(document, 'div', null, { class: 'desk-scroll', tabindex: '0', role: 'region', 'aria-label': 'Municipality table' }, [townTable.node]), el(document, 'div', null, { class: 'desk-actions' }, [el(document, 'button', 'Download table (CSV)', { type: 'button', 'data-desk-action': 'towns-csv' })]), profile]),
    pipeline: panel('pipeline', 'Large projects', [el(document, 'p', `${regional.pipelineNote} Newark's tax abatement projects are a separate, ordinance-based list in the Projects section; a few appear in both.`, { class: 'desk-muted' }),
      el(document, 'div', null, { class: 'desk-filters' }, [townFilter.node, statusFilter.node, pipelineCount]), el(document, 'div', null, { class: 'desk-scroll', tabindex: '0', role: 'region', 'aria-label': 'Pipeline table' }, [projectTable.node]),
      el(document, 'div', null, { class: 'desk-actions' }, [el(document, 'button', 'Download these rows (CSV)', { type: 'button', 'data-desk-action': 'pipeline-csv' })])]),
  };

  const setPicking = (next) => {
    picking = next;
    const canvas = map.getCanvas?.();
    if (canvas?.style) canvas.style.cursor = next ? 'crosshair' : '';
    hint.textContent = next === 'lots' ? 'Click each lot to add. Press Escape when done.' : next ? 'Click the map to place the site. Press Escape to stop.' : '';
    buttons.get('screen').setAttribute('aria-pressed', String(Boolean(next) || !panels.screen.node.hidden));
    addButton.textContent = next === 'lots' ? 'Done adding lots' : 'Add lots';
    addButton.setAttribute('aria-pressed', String(next === 'lots'));
  };
  const close = ({ restoreFocus = true } = {}) => {
    if (picking === 'lots') stopAdding();
    for (const { node } of Object.values(panels)) node.hidden = true;
    for (const button of buttons.values()) button.setAttribute('aria-pressed', 'false');
    if (root.dataset.deskPanel === 'policy') { publishPolicy?.(null); markPolicyView(null); }
    delete root.dataset.deskPanel;
    if (restoreFocus) opener?.focus?.();
    opener = null;
  };
  const open = (name, from = null) => {
    close({ restoreFocus: false });
    opener = from;
    panels[name].node.hidden = false;
    root.dataset.deskPanel = name;
    buttons.get(name).setAttribute('aria-pressed', 'true');
    // Screening works beside any section; the full-width tools bring their own section with them.
    if (name !== 'screen') onOpen?.(TOOLS.find((tool) => tool.key === name).section);
    if (name === 'feasibility') { form.update(); backButton.hidden = !site?.covered; }
    if (name === 'shortlist') shortlistView.draw();
    if (name === 'policy') void policyView.open();
    showMap();
    panels[name].node.focus({ preventScroll: true });
  };
  const openPolicy = (target, from) => { open('policy', from); return policyView.open(target); };
  const addButton = el(document, 'button', 'Add lots', { type: 'button', 'data-desk-action': 'add-lots', 'aria-pressed': 'false' });
  const lotMessage = message();
  const lotTools = el(document, 'div', null, { class: 'desk-lot-tools' }, [addButton, lotMessage]);
  const drawLots = () => {
    const { lots, live, municipality } = site;
    const hadFocus = panels.screen.body.querySelector('[data-desk-live]').contains(document.activeElement);
    panels.screen.body.querySelector('[data-desk-live]').replaceWith(lots.length > 1 ? renderAssembly(document, lots, municipality) : renderLive(document, live, municipality));
    layers.setLot(lots.length ? lots.flatMap(({ lot }) => lot.rings ?? []) : null);
    if (hadFocus) addButton.focus();
    drawSales();
  };
  const siteArea = () => (site.lots.length ? combineLots(site.lots.map((item) => item.lot)).area.value : null);
  const drawSales = () => {
    const current = panels.screen.body.querySelector('[data-desk-sales]');
    if (!current) return;
    const open = current.querySelector('details')?.open ?? false;
    const next = renderSales(document, site.sales, siteArea());
    if (open && next.querySelector('details')) next.querySelector('details').open = true;
    current.replaceWith(next);
  };
  const runSales = async (target, signal, anchor) => {
    if (!sales) return;
    anchor.after(renderSales(document, null, null));
    let answer;
    try { answer = { ok: true, value: await sales(target.point, { signal }) }; } catch (error) { answer = { ok: false, note: error?.message ?? 'no answer' }; }
    if (signal.aborted || site !== target) return;
    target.sales = answer;
    drawSales();
  };
  const publish = () => publishSite?.(site.lots.length ? site.lots.map((item) => item.point) : [site.point]);
  const lotEntry = (screened, live) => ({ point: screened.point, lot: live.parcel.value, live, extra: [
    ['Opportunity Zone from 2027', newZoneText(screened.newZone), 'clear'],
    ...(live.uez?.ok ? [['Urban Enterprise Zone', live.uez.value ? 'Yes' : 'No', 'clear']] : [])] });
  const stopAdding = () => { setPicking(false); layers.setNeighbours(null); };
  const drawNeighbours = async (point) => {
    if (!neighbours) return;
    const { signal } = lookupRequest;
    try {
      const rings = await neighbours(point, { signal });
      if (!signal.aborted && picking === 'lots') layers.setNeighbours(rings);
    } catch (error) {
      if (!signal.aborted && picking === 'lots') lotMessage.textContent = `Lot outlines are unavailable (${error?.message ?? 'no answer'}). You can still click lots.`;
    }
  };
  const startAdding = () => {
    setPicking('lots');
    showMap();
    lotMessage.textContent = 'Click each lot to add on the map.';
    const { point } = site.lots.at(-1);
    const phone = window.matchMedia?.('(max-width: 790px)').matches ?? false;
    map.resize?.();
    map.easeTo?.({ center: point, zoom: Math.max(LOT_ZOOM, map.getZoom?.() ?? 0), offset: [0, phone ? -workspace.clientHeight * 0.3 : 0], ...(phone && { duration: 0 }) });
    void drawNeighbours(point);
  };
  const addLot = async (point, { fromLink = false } = {}) => {
    const target = site;
    const { signal } = lookupRequest;
    const screened = screenSite(point, { regional, ...context() });
    if (screened.municipality?.id !== target.municipality.id) { lotMessage.textContent = `That point is outside ${target.municipality.name}. Combine lots in one municipality, because rules and tax rates differ.`; return false; }
    checking += 1;
    lotMessage.textContent = 'Checking that lot.';
    const live = await lookup(point, { municipalityId: target.municipality.id, signal });
    if (signal.aborted || site !== target) return false;
    checking -= 1;
    const lot = live.parcel.ok ? live.parcel.value : null;
    let result;
    if (!live.parcel.ok) result = `Not added: the parcel service did not answer (${live.parcel.note}). Try again.`;
    else if (!lot) result = 'Not added: no lot at that point. Click inside a lot, not on a street.';
    else if (target.lots.some((item) => lotKey(item.lot) === lotKey(lot))) result = `${lotName(lot)} is already in the site.`;
    else {
      target.lots.push(lotEntry(screened, live));
      drawLots();
      if (picking === 'lots') void drawNeighbours(point);
      if (!fromLink) publish(); // a restored site already matches the address
      result = `Added ${lotName(lot)}. The site has ${target.lots.length} lots.`;
    }
    lotMessage.textContent = `${result}${checking ? ' Still checking another lot.' : ''}`;
    return Boolean(lot);
  };
  const removeLot = (index) => {
    const [{ lot }] = site.lots.splice(index, 1);
    drawLots();
    publish();
    lotMessage.textContent = `Removed ${lotName(lot)}.`;
  };
  const runLookup = async () => {
    lookupRequest?.abort();
    layers.setLot(null);
    if (!lookup || !site.covered) return;
    const target = site;
    lookupRequest = new window.AbortController();
    const { signal } = lookupRequest;
    const loading = renderLiveLoading(document);
    panels.screen.body.querySelector('.desk-actions').after(loading);
    void runSales(target, signal, loading);
    const live = await lookup(target.point, { municipalityId: target.municipality.id, signal });
    if (signal.aborted || site !== target) return;
    target.live = live;
    if (live.parcel.ok && live.parcel.value) {
      target.lots.push(lotEntry(target, live));
      lotMessage.textContent = 'Developing more than one lot? Add the others by clicking them on the map.';
      loading.before(lotTools);
    }
    drawLots();
    // The state zone layer covers every municipality, so it answers what the bundled Newark polygon cannot.
    if (live.uez.ok) panels.screen.body.querySelector('[data-desk-row="uez"] dd').textContent = live.uez.value ? 'Yes (NJDEP layer)' : 'No (NJDEP layer)';
  };
  const screenAt = (point, { zoom, fromLink = false, onLookup } = {}) => {
    site = { ...screenSite(point, { regional, ...context() }), lots: [] };
    checking = 0;
    layers.setPin(point);
    layers.setNeighbours(null);
    panels.screen.body.replaceChildren(...renderScreen(document, site, regional));
    panels.screen.body.scrollTop = 0;
    if (site.covered && !fromLink) publish();
    const looked = runLookup();
    setPicking(false);
    open('screen', buttons.get('screen'));
    onLookup?.(looked);
    // The phone layout docks the panel over the lower part of the map, so move the pin above it.
    const phone = window.matchMedia?.('(max-width: 790px)').matches ?? false;
    if (!phone && !(zoom && site.covered)) return site;
    map.resize?.(); // a tab switch may just have shown the map, and its resize would stop an animation
    map.easeTo?.({ center: point, ...(zoom && { zoom }), offset: [0, phone ? -workspace.clientHeight * 0.3 : 0], ...(phone && { duration: 0 }) });
    return site;
  };
  /** Loads saved or linked inputs without reapplying a town's preset over them. */
  const applyModel = ({ town = '', values }) => {
    form.set({ ...defaults, ...values });
    form.town.value = towns.has(town) ? town : '';
    form.update();
    lotFilled = landFilled = true;
    modelled = site ? { site, name: '' } : null;
    siteLabel.textContent = 'These inputs came from a saved site or link. Press Estimate a project here again to reload lot area and taxes from the record.';
  };
  const saveSite = () => {
    if (!site?.covered) return { ok: false, message: 'Check a site first, then save it.' };
    const lots = site.lots.map((item) => item.lot);
    const floods = site.lots.map((item) => item.live.flood).filter(Boolean);
    const worst = ['high', 'some', 'low'].map((level) => floods.find((item) => item.ok && item.value?.level === level)).find(Boolean);
    const { conventional, pilot, program } = latest?.result ?? {};
    return shortlist.save({
      name: lots.length ? `${lots[0].address ?? lotName(lots[0])}${lots.length > 1 ? ` and ${lots.length - 1} more` : ''}` : site.point.toReversed().map((value) => value.toFixed(5)).join(', '),
      town: site.municipality.name, townId: site.municipality.id, points: lots.length ? site.lots.map((item) => item.point) : [site.point], savedAt: new Date().toISOString(),
      facts: { area: siteArea(), zone: newZoneText(site.newZone), flood: floods.length && floods.every((item) => item.ok) ? worst?.value.label ?? null : null, station: `${site.stations[0].name}, ${site.stations[0].minutes} min` },
      model: latest && modelled?.site === site ? { values: latest.values, units: program.units, yieldOnCost: conventional.yieldOnCost, pilotYield: pilot.yieldOnCost, residualLand: conventional.residualLand } : null,
    });
  };
  /** Reopens a linked site. Lots are read one at a time, in order, and the link is kept intact when any of them fails. */
  const restore = async (points, { model = null } = {}) => {
    let looked;
    screenAt(points[0], { fromLink: true, zoom: points.length > 1 ? LOT_ZOOM : 15, onLookup: (work) => { looked = work; } });
    const target = site;
    if (model) applyModel(model);
    await looked;
    if (site !== target || points.length < 2) return;
    let failed = target.lots.length ? 0 : points.length - 1;
    for (const point of target.lots.length ? points.slice(1) : []) {
      const added = await addLot(point, { fromLink: true });
      if (site !== target) return;
      if (!added) failed += 1;
    }
    if (!failed) publish();
    lotMessage.textContent = failed ? `${failed} of ${points.length} linked lots could not be read. Reload the page to try again.` : `Restored ${target.lots.length} lots from the link.`;
  };
  const applyTown = (id, tractShare = null) => {
    const town = towns.get(id);
    form.town.value = town ? id : '';
    form.set({ ...municipalityPreset(town), ...(tractShare && { affordablePct: tractShare }) });
    form.update();
    if (!town) return;
    const rule = town.inclusionary;
    const higherTiers = rule.tiers?.slice(1).map((tier) => `${tier.pct}% from ${tier.min_units} units`).join(' and ');
    const inLieu = rule.in_lieu ? ' (set it to 0 and add the payment to costs if the project will pay in lieu)' : '';
    const setAside = rule.status === 'mandatory' ? `the ${rule.set_aside_pct}% set-aside${inLieu}` : rule.status === 'conditional' ? `the ${tractShare ?? rule.set_aside_pct}% set-aside${tractShare ? ' for this census tract' : ''} (${higherTiers ? `change it to ${higherTiers}, or ` : ''}set it to 0 if the project does not trigger it)` : 'no set-aside, because none was confirmed';
    siteLabel.textContent = `${town.name}: uses the 2025 effective tax rate and ${setAside}. Stories and coverage are not from the zoning, and rent, cost, and cap rate are not from this site: replace them with your own.`;
  };
  const save = (file, status) => {
    try { download(file); if (status) status.textContent = `Downloaded ${file.filename}.`; }
    catch (error) { if (status) status.textContent = `Download failed: ${error?.message ?? 'unknown error'}.`; }
  };
  const actions = {
    close: () => close(),
    print: () => window.print(),
    'model-site': () => {
      const lots = site?.lots.map((item) => item.lot) ?? [];
      const total = lots.length ? combineLots(lots) : null;
      // Only complete totals are carried over; a gap keeps the placeholder and is named in the label.
      const known = { ...(total?.area.value >= 500 && { lotSqft: total.area.value }), ...(total?.tax.value != null && { priorTaxes: Math.round(total.tax.value) }) };
      // Do not let one lot's area and taxes carry over to a site without a tax record.
      if (landFilled) form.set({ landCost: defaults.landCost });
      landFilled = false;
      if (lotFilled) form.set({ lotSqft: defaults.lotSqft, priorTaxes: defaults.priorTaxes });
      lotFilled = Object.keys(known).length > 0;
      form.set(known);
      // Jersey City sets the affordable share by census tract, which is finer than the city-wide figure.
      applyTown(site?.municipality?.id, site?.lots[0]?.live.zoning?.value?.setAside);
      modelled = site ? { site, name: lots.map(lotName).join('; ') } : null;
      if (total) {
        const gaps = [[known.lotSqft, 'Lot area', total.area], [known.priorTaxes != null, 'Current taxes', total.tax]].filter(([found]) => !found)
          .map(([, label, part]) => `${label} is a placeholder: ${part.missing.length ? `no figure for ${part.missing.map(lotName).join('; ')}` : 'the recorded figure is too small to model'}.`);
        const found = [known.lotSqft && 'lot area', known.priorTaxes != null && 'current taxes'].filter(Boolean);
        siteLabel.textContent = [`${modelled.name}${found.length ? `: ${found.join(' and ')} from the tax records` : ''}.`, ...gaps,
          total.groups?.length > 1 && `These lots form ${total.groups.length} separate pieces, but the model treats them as one building site.`, siteLabel.textContent].filter(Boolean).join(' ');
      }
      open('feasibility', buttons.get('feasibility'));
    },
    'copy-link': async (button) => {
      try {
        await window.navigator.clipboard.writeText(window.location.href);
        button.textContent = 'Link copied';
      } catch { button.textContent = 'Copy it from the address bar'; }
    },
    'back-to-site': () => open('screen', buttons.get('screen')),
    'save-site': (button) => {
      const { message: text } = saveSite();
      if (button.closest('[data-desk-panel="feasibility"]')) modelMessage.textContent = text;
      else { button.textContent = text.length < 60 ? text : 'Saved'; }
    },
    'add-lots': () => { if (picking === 'lots') { stopAdding(); lotMessage.textContent = ''; } else startAdding(); },
    baseline: () => {
      baseline = baseline ? null : latest?.result ?? null;
      saveButton.textContent = baseline ? 'Clear comparison' : 'Save as comparison';
      saveButton.setAttribute('aria-pressed', String(Boolean(baseline)));
      form.update();
    },
    'model-csv': () => {
      if (!latest) { modelMessage.textContent = 'Fix the inputs before downloading.'; return; }
      const label = [towns.get(form.town.value)?.name, site?.covered && site.municipality.id === form.town.value ? site.point.toReversed().map((value) => value.toFixed(5)).join(', ') : null, modelled?.name && modelled.site === site && site.municipality.id === form.town.value ? `(${modelled.name})` : null].filter(Boolean).join(' ');
      save(feasibilityCsv(latest.values, latest.result, { ...stamp(), siteLabel: label }), modelMessage);
    },
    'towns-csv': () => save(municipalitiesCsv(townTable.visibleRows(), stamp())),
    'pipeline-csv': () => save(pipelineCsv(projectTable.visibleRows(), { ...stamp(), checkedOn: regional.pipelineCheckedOn }), pipelineCount),
  };

  const onClick = (event) => {
    const target = event.target.closest?.('[data-desk-tool], [data-desk-action], [data-desk-record], [data-desk-profile], [data-desk-model-town], [data-desk-point], [data-desk-remove-lot], [data-desk-land-price], [data-policy-open], button[data-section], button[data-map-theme]');
    if (!target) return;
    if (target.dataset.policyOpen) { setPicking(false); openPolicy(target.dataset.policyOpen, target); return; }
    if (target.dataset.section === 'policy') { setPicking(false); open('policy', target); return; }
    if (target.dataset.section || target.dataset.mapTheme) { close({ restoreFocus: false }); return; }
    if (target.dataset.deskPoint) { screenAt(target.dataset.deskPoint.split(',').map(Number)); return; }
    if (target.dataset.deskRemoveLot) { removeLot(Number(target.dataset.deskRemoveLot)); return; }
    if (target.dataset.deskLandPrice) {
      actions['model-site']();
      form.set({ landCost: Number(target.dataset.deskLandPrice) });
      form.update();
      landFilled = true;
      siteLabel.textContent = `Land price: median of nearby sales (${target.dataset.deskLandBasis}) times the lot area. ${siteLabel.textContent}`;
      return;
    }
    const { deskTool, deskAction, deskRecord, deskProfile, deskModelTown } = target.dataset;
    if (deskTool === 'screen') { close({ restoreFocus: false }); setPicking(picking ? false : 'site'); if (picking) showMap({ pick: true }); }
    else if (deskTool) { setPicking(false); open(deskTool, target); }
    else if (deskAction) actions[deskAction]?.(target);
    else if (deskRecord) { close({ restoreFocus: false }); selectRecord(deskRecord); }
    else if (deskProfile) { profile.replaceChildren(...renderProfile(document, rows.find((row) => row.id === deskProfile))); profile.scrollIntoView?.({ block: 'nearest' }); }
    else if (deskModelTown) { applyTown(deskModelTown); open('feasibility', buttons.get('feasibility')); }
  };
  const onTown = () => applyTown(form.town.value);
  const onKeydown = (event) => {
    if (event.key !== 'Escape') return;
    if (picking === 'lots') stopAdding();
    else if (picking) setPicking(false);
    else if (root.dataset.deskPanel) close();
  };
  /** The search result under the cursor, as a point. */
  const foundAt = (point) => {
    try { return map.queryRenderedFeatures?.(point).find((feature) => feature.layer?.id === 'desk-find')?.geometry.coordinates.slice() ?? null; } catch { return null; }
  };
  const onMapClick = (event) => {
    if (!picking && event?.point) {
      const hit = foundAt(event.point);
      if (hit) { screenAt(hit); return; }
    }
    if (!picking || !event?.lngLat) return;
    const point = [event.lngLat.lng, event.lngLat.lat];
    if (picking === 'lots') void addLot(point); else screenAt(point);
  };
  root.addEventListener('click', onClick);
  form.town.addEventListener('change', onTown);
  document.addEventListener('keydown', onKeydown);
  map.on('click', onMapClick);

  return {
    isPicking: () => Boolean(picking),
    /** True when a map click belongs to the desk rather than to a record underneath. */
    claimsClick: (event) => Boolean(picking) || Boolean(event?.point && foundAt(event.point)),
    /** Shows exactly these regional layers. */
    showLayers(keys) {
      for (const [key, input] of toggleInputs) {
        input.checked = keys.includes(key);
        layers.setVisible(key, input.checked);
      }
      reportLayers();
    },
    applyModel,
    /** Opens the policy panel at a linked view or town. */
    openPolicy: (target) => openPolicy(target, buttons.get('policy')),
    screenAt, open, close, restore, checkAddress,
    /** Puts the site on screen back in the address after the browser's Back or Forward button changes it. */
    publishCurrent() { if (site?.covered) publish(); },
    /** Adds a "Check this site" button to the details of a record with a location. */
    offerScreen(container, point) {
      if (!Array.isArray(point) || !point.every(Number.isFinite)) return;
      container.append(el(document, 'button', 'Check this site', { type: 'button', class: 'desk-screen-record', 'data-desk-point': point.join(',') }));
    },
    destroy() {
      root.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKeydown);
      map.off('click', onMapClick);
      map.off?.('zoom', onZoom);
      lookupRequest?.abort();
      finder?.destroy();
      window.clearTimeout(modelTimer);
      setPicking(false);
      layers.destroy();
      for (const node of placed) node.remove();
      for (const { node } of Object.values(panels)) node.remove();
      delete root.dataset.deskPanel;
    },
  };
}
