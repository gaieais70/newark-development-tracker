import { filterPermits } from '../features/permits/filter.js';
import { SECTION_KEY, parseSection } from '../home/menu.js';
import { POLICY_KEY, parsePolicyParam } from '../features/policy/policy-view.js';
import { defaultInputs, validateInputs } from '../features/desk/feasibility.js';
import { MODEL_KEY, parseModelParam, parseSiteParam, SITE_KEY, siteParam } from '../features/desk/site-link.js';

const OWNED_KEYS = ['nv', 'r', 'bm', 'p', 'layers', 'pt', 'from', 'to', 'ps', 'cm', 'cy', 'bbox'];
const PERMIT_TYPES = new Set(['All', 'New', 'Alteration', 'Demolition', 'Addition']);
const PROJECT_STATUSES = new Set(['all', 'proposed', 'approved', 'under_construction', 'completed', 'on_hold', 'cancelled', 'unknown']);
const RENDERERS = new Set(['map', 'isometric']);
const BASEMAPS = new Set(['street', 'satellite', 'dark']);
const METRICS = new Set(['median_hh_income', 'median_gross_rent', 'total_pop', 'renter_share']);
const MAX_LAT = 85.051129;
const CONTROL_ACTIONS = new Set(['SET_RENDERER', 'SET_BASEMAP', 'SET_MAP_PITCH_3D', 'SET_LAYER', 'SET_PERMIT_FILTER', 'SET_PROJECT_STATUS', 'SET_CENSUS_VIEW']);
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function cloneView(source) {
  return {
    renderer: source.renderer,
    basemap: source.basemap,
    mapPitch3d: source.mapPitch3d,
    visible: { ...source.visible },
    permitFilter: { ...source.permitFilter },
    projectStatus: source.projectStatus,
    censusView: { ...source.censusView },
    viewBounds: { ...source.viewBounds },
  };
}

function validBounds(bounds) {
  return isRecord(bounds) && ['west', 'south', 'east', 'north'].every((key) => typeof bounds[key] === 'number' && Number.isFinite(bounds[key])) &&
    bounds.west >= -180 && bounds.east <= 180 && bounds.west < bounds.east &&
    bounds.south >= -MAX_LAT && bounds.north <= MAX_LAT && bounds.south < bounds.north;
}

function parseBounds(value) {
  const parts = value.split(',');
  if (parts.length !== 4 || parts.some((part) => !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(part.trim()))) return null;
  const [west, south, east, north] = parts.map(Number);
  const result = { west, south, east, north };
  return validBounds(result) ? result : null;
}

function dateValue(value) {
  if (value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  return filterPermits([], { type: 'All', from: value, to: null }).ok ? value : undefined;
}

function safeIssue(field) {
  return `The shared ${field} setting was invalid and has been reset to its default.`;
}

function urlFrom(input) {
  try { return new URL(input); }
  catch { return new URL(String(input ?? '/'), 'http://localhost'); }
}

function defaultsView(defaults) {
  return cloneView(defaults);
}

export function parseViewUrl(input, defaults, { availableYears = [] } = {}) {
  const url = urlFrom(input);
  const params = url.searchParams;
  const base = defaultsView(defaults);
  const versionValues = params.getAll('nv');
  if (versionValues.length === 0) return { view: base, hasLayerOverride: false, issues: [] };
  if (versionValues.length !== 1 || versionValues[0] !== '1') {
    return { view: base, hasLayerOverride: false, issues: ['This view link version is unsupported; the default view was loaded.'] };
  }

  const view = defaultsView(defaults);
  const issues = [];
  const getOne = (key) => {
    const values = params.getAll(key);
    if (values.length > 1) {
      issues.push(safeIssue(key === 'bm' ? 'basemap' : key === 'r' ? 'renderer' : key === 'p' ? 'map pitch' : key === 'pt' ? 'permit type' : key === 'ps' ? 'project status' : key === 'cm' || key === 'cy' ? 'census' : key === 'bbox' ? 'map bounds' : key));
      return { present: true, valid: false };
    }
    return { present: values.length === 1, valid: true, value: values[0] };
  };
  const field = (key, name, validate, assign) => {
    const item = getOne(key);
    if (!item.present || !item.valid) return;
    const parsed = validate(item.value);
    if (parsed === undefined || parsed === null) {
      issues.push(safeIssue(name));
      return;
    }
    assign(parsed);
  };

  field('r', 'renderer', (value) => RENDERERS.has(value) ? value : undefined, (value) => { view.renderer = value; });
  field('bm', 'basemap', (value) => BASEMAPS.has(value) ? value : undefined, (value) => { view.basemap = value; });
  field('p', 'map pitch', (value) => value === '0' ? false : value === '1' ? true : undefined, (value) => { view.mapPitch3d = value; });

  const layer = getOne('layers');
  let hasLayerOverride = false;
  if (layer.present && layer.valid) {
    const keys = Object.keys(view.visible);
    const tokens = layer.value === '' ? [] : layer.value.split(',');
    if (tokens.some((token) => !keys.includes(token)) || new Set(tokens).size !== tokens.length) {
      issues.push(safeIssue('layers'));
    } else {
      view.visible = Object.fromEntries(keys.map((key) => [key, tokens.includes(key)]));
      hasLayerOverride = true;
    }
  }

  field('pt', 'permit type', (value) => PERMIT_TYPES.has(value) ? value : undefined, (value) => { view.permitFilter.type = value; });
  const from = getOne('from');
  const to = getOne('to');
  let nextFrom = view.permitFilter.from;
  let nextTo = view.permitFilter.to;
  if (from.present && from.valid) {
    const parsed = dateValue(from.value);
    if (parsed === undefined) issues.push(safeIssue('permit start date'));
    else nextFrom = parsed;
  }
  if (to.present && to.valid) {
    const parsed = dateValue(to.value);
    if (parsed === undefined) issues.push(safeIssue('permit end date'));
    else nextTo = parsed;
  }
  if (from.present || to.present) {
    const check = filterPermits([], { type: view.permitFilter.type, from: nextFrom, to: nextTo });
    if (!check.ok) {
      nextFrom = view.permitFilter.from;
      nextTo = view.permitFilter.to;
      issues.push('The shared permit date range was invalid and has been reset to its defaults.');
    }
  }
  view.permitFilter = { type: view.permitFilter.type, from: nextFrom, to: nextTo };

  field('ps', 'project status', (value) => PROJECT_STATUSES.has(value) ? value : undefined, (value) => { view.projectStatus = value; });
  field('cm', 'census metric', (value) => METRICS.has(value) ? value : undefined, (value) => { view.censusView.metric = value; });
  field('cy', 'census year', (value) => {
    if (!/^\d{4}$/.test(value)) return undefined;
    const year = Number(value);
    return availableYears.includes(year) ? year : undefined;
  }, (value) => { view.censusView.year = value; });
  field('bbox', 'map bounds', parseBounds, (value) => { view.viewBounds = value; });
  return { view, hasLayerOverride, issues };
}

export function serializeViewUrl(input, state, { defaults, availableYears = [] } = {}) {
  const base = defaultsView(defaults);
  const candidate = isRecord(state) ? state : {};
  const issues = [];
  const choose = (valid, value, fallback, fieldName) => {
    if (valid) return value;
    issues.push(safeIssue(fieldName));
    return fallback;
  };
  const renderer = choose(RENDERERS.has(candidate.renderer), candidate.renderer, base.renderer, 'renderer');
  const basemap = choose(BASEMAPS.has(candidate.basemap), candidate.basemap, base.basemap, 'basemap');
  const pitch = choose(typeof candidate.mapPitch3d === 'boolean', candidate.mapPitch3d, base.mapPitch3d, 'map pitch');
  const keys = Object.keys(base.visible);
  const validLayers = isRecord(candidate.visible) && keys.every((key) => typeof candidate.visible[key] === 'boolean');
  const visible = validLayers ? candidate.visible : base.visible;
  if (!validLayers) issues.push(safeIssue('layers'));

  const filter = isRecord(candidate.permitFilter) ? candidate.permitFilter : {};
  const permitType = choose(PERMIT_TYPES.has(filter.type), filter.type, base.permitFilter.type, 'permit type');
  const dateFrom = typeof filter.from === 'string' ? dateValue(filter.from) : filter.from === null ? null : undefined;
  const dateTo = typeof filter.to === 'string' ? dateValue(filter.to) : filter.to === null ? null : undefined;
  let from = choose(dateFrom !== undefined, dateFrom, base.permitFilter.from, 'permit start date');
  let to = choose(dateTo !== undefined, dateTo, base.permitFilter.to, 'permit end date');
  if (!filterPermits([], { type: permitType, from, to }).ok) {
    from = base.permitFilter.from;
    to = base.permitFilter.to;
    issues.push('The permit date range could not be included in the view link.');
  }
  const status = choose(PROJECT_STATUSES.has(candidate.projectStatus), candidate.projectStatus, base.projectStatus, 'project status');
  const census = isRecord(candidate.censusView) ? candidate.censusView : {};
  const metric = choose(METRICS.has(census.metric), census.metric, base.censusView.metric, 'census metric');
  const years = new Set([...availableYears, base.censusView.year]);
  const year = choose(Number.isInteger(census.year) && years.has(census.year), census.year, base.censusView.year, 'census year');

  const url = urlFrom(input);
  const sitePoints = parseSiteParam(url.searchParams.get(SITE_KEY));
  const model = url.searchParams.get(MODEL_KEY);
  const policyView = parsePolicyParam(url.searchParams.get(POLICY_KEY));
  const section = parseSection(url.searchParams.get(SECTION_KEY));
  // Credentials are outside the shareable view contract and can contain secrets.
  url.username = '';
  url.password = '';
  url.search = '';
  url.hash = '';
  const params = new URLSearchParams();
  params.set('nv', '1');
  params.set('r', renderer);
  params.set('bm', basemap);
  params.set('p', pitch ? '1' : '0');
  params.set('layers', keys.filter((key) => visible[key]).join(','));
  params.set('pt', permitType);
  params.set('from', from ?? '');
  params.set('to', to ?? '');
  params.set('ps', status);
  params.set('cm', metric);
  params.set('cy', String(year));

  if (validBounds(candidate.viewBounds)) {
    const rounded = Object.fromEntries(Object.entries(candidate.viewBounds).map(([key, value]) => [key, Number(value.toFixed(6))]));
    if (validBounds(rounded)) params.set('bbox', [rounded.west, rounded.south, rounded.east, rounded.north].join(','));
    else issues.push('Map bounds could not be included in the view link.');
  } else {
    issues.push('Map bounds could not be included in the view link.');
  }
  if (sitePoints) params.set(SITE_KEY, siteParam(sitePoints));
  if (parseModelParam(model, defaultInputs(), validateInputs)) params.set(MODEL_KEY, model);
  if (policyView) params.set(POLICY_KEY, policyView);
  if (section) params.set(SECTION_KEY, section);
  url.search = params.toString();
  return { url: url.toString(), issues };
}

export function applyViewState(store, view, { clearSelection = true } = {}) {
  const current = store.getState();
  const dispatch = (action) => store.dispatch(action);
  if (current.renderer !== view.renderer) dispatch({ type: 'SET_RENDERER', renderer: view.renderer });
  if (current.basemap !== view.basemap) dispatch({ type: 'SET_BASEMAP', basemap: view.basemap });
  if (current.mapPitch3d !== view.mapPitch3d) dispatch({ type: 'SET_MAP_PITCH_3D', enabled: view.mapPitch3d });
  for (const [layer, visible] of Object.entries(view.visible)) {
    if (current.visible[layer] !== visible) dispatch({ type: 'SET_LAYER', layer, visible });
  }
  if (current.permitFilter.type !== view.permitFilter.type || current.permitFilter.from !== view.permitFilter.from || current.permitFilter.to !== view.permitFilter.to) {
    dispatch({ type: 'SET_PERMIT_FILTER', filter: view.permitFilter });
  }
  if (current.projectStatus !== view.projectStatus) dispatch({ type: 'SET_PROJECT_STATUS', status: view.projectStatus });
  if (current.censusView.metric !== view.censusView.metric || current.censusView.year !== view.censusView.year) dispatch({ type: 'SET_CENSUS_VIEW', view: view.censusView });
  const bounds = view.viewBounds;
  const oldBounds = store.getState().viewBounds;
  if (['west', 'south', 'east', 'north'].some((key) => oldBounds[key] !== bounds[key])) dispatch({ type: 'SET_VIEW_BOUNDS', bounds });
  if (clearSelection && store.getState().selectedId !== null) dispatch({ type: 'SELECT', id: null });
}

export function bindViewHistory({ window, store, defaults, availableYears = [], onRestore, onIssues, onLink } = {}) {
  let destroyed = false;
  let restoring = false;
  let pendingKind = null;
  let scheduled = false;
  let restoreGeneration = 0;
  let insideRestoreCallback = false;
  let deferredRestoreKind = null;
  const getLink = () => serializeViewUrl(window.location.href, store.getState(), { defaults, availableYears });
  const publish = () => {
    const link = getLink();
    onIssues?.(link.issues);
    onLink?.(link.url);
    return link;
  };
  const write = () => {
    scheduled = false;
    if (destroyed || restoring || !pendingKind) return;
    const kind = pendingKind;
    pendingKind = null;
    const link = publish();
    try {
      if (kind === 'push') window.history.pushState({}, '', link.url);
      else window.history.replaceState({}, '', link.url);
    } catch {
      onIssues?.([...link.issues, 'Browser history is unavailable; this view was not added to navigation.']);
    }
  };
  const schedule = (kind) => {
    if (pendingKind !== 'push') pendingKind = kind === 'push' ? 'push' : (pendingKind ?? 'replace');
    if (!scheduled) {
      scheduled = true;
      Promise.resolve().then(write);
    }
  };
  const unsubscribe = store.subscribe((_state, action) => {
    if (destroyed || !action) return;
    if (restoring) {
      if (insideRestoreCallback) return;
      if (CONTROL_ACTIONS.has(action.type)) {
        deferredRestoreKind = 'push';
      } else if (action.type === 'SET_VIEW_BOUNDS' && deferredRestoreKind !== 'push') {
        deferredRestoreKind = 'replace';
      }
      return;
    }
    if (CONTROL_ACTIONS.has(action.type)) schedule('push');
    else if (action.type === 'SET_VIEW_BOUNDS') schedule('replace');
  });
  const onPopState = () => {
    if (destroyed) return;
    // The browser's navigation wins over any view write queued in this turn.
    pendingKind = null;
    deferredRestoreKind = null;
    const parsed = parseViewUrl(window.location.href, defaults, { availableYears });
    const generation = ++restoreGeneration;
    restoring = true;
    let restoreResult;
    insideRestoreCallback = true;
    try { restoreResult = onRestore?.(parsed); }
    catch { restoreResult = undefined; }
    finally { insideRestoreCallback = false; }
    onIssues?.(parsed.issues);
    onLink?.(getLink().url);
    Promise.resolve(restoreResult).catch(() => {}).finally(() => {
      if (!destroyed && generation === restoreGeneration) {
        restoring = false;
        const deferredKind = deferredRestoreKind;
        deferredRestoreKind = null;
        if (deferredKind) schedule(deferredKind);
      }
    });
  };
  window.addEventListener('popstate', onPopState);
  return {
    getLink,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      restoreGeneration += 1;
      restoring = false;
      insideRestoreCallback = false;
      deferredRestoreKind = null;
      pendingKind = null;
      unsubscribe();
      window.removeEventListener('popstate', onPopState);
    },
  };
}
