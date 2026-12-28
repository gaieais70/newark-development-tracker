import { createStore } from './store.js';
import { mountShell } from '../shared/ui/shell.js';
import { showDetails } from '../shared/ui/details.js';
import { bindImports } from '../shared/ui/imports.js';
import { installMapSelection } from '../shared/map-selection.js';
import { searchRecords, focusTarget } from '../features/search/search.js';
import { createPermitExport } from '../features/permits/export.js';
import { createPermitActivityCsv } from '../features/permits/activity-export.js';
import { createHousingSitesCsv } from '../features/housing/export.js';
import { filterPermits } from '../features/permits/filter.js';
import { parseViewUrl, applyViewState, bindViewHistory } from './view-url.js';
import { buildSourceInventory } from '../features/sources/source-model.js';
import { createSourceInventoryCsv } from '../features/sources/export.js';
import { mountSourcePanel } from '../shared/ui/source-panel.js';
import { summarizePermitActivity } from '../features/permits/activity.js';
import { summarizePermitWards } from '../features/permits/ward-activity.js';
import { createPermitWardCsv } from '../features/permits/ward-export.js';
import { mountPermitActivity } from '../shared/ui/permit-activity.js';
import { mountMunicipalAcsProfile } from '../features/municipal-acs/panel.js';
import { createMunicipalAcsCsv } from '../features/municipal-acs/export.js';
import { createAnalyticsCsv } from '../features/analytics/export.js';
import { defaultInputs, validateInputs } from '../features/desk/feasibility.js';
import { MODEL_KEY, parseModelParam, parseSiteParam, SITE_KEY, siteParam } from '../features/desk/site-link.js';
import { settleWithTimeout } from '../shared/async.js';
import { mergeCatalog } from '../shared/catalog-merge.js';
import { abatementRegister, projectRows } from '../features/abatements/summary.js';
import { mountAbatementSummary } from '../features/abatements/panel.js';
import { mountProjectTable } from '../features/abatements/project-table.js';
import { createAbatementProjectsCsv, createAbatementRegisterCsv, createAbatementSummaryCsv } from '../features/abatements/export.js';
import { recordPoint, siteContext } from '../features/site-context/context.js';
import { appendSiteContext } from '../features/site-context/panel.js';
import { pipelineRecords } from '../features/desk/data.js';
import { SECTION_KEY, parseSection } from '../home/menu.js';
import { findAddress } from '../features/desk/address.js';
import { markSelection } from '../features/map/selection.js';
import { showTheme, themeOf } from '../features/map/themes.js';
import { POLICY_KEY, parsePolicyParam } from '../features/policy/policy-view.js';

const SITE_CONTEXT_KINDS = new Set(['project', 'vacancy', 'pilot', 'pilot-agreement', 'housing_site', 'permit']);

const EMPTY = Object.freeze({ type: 'FeatureCollection', features: [] });
const FILES = ['boundary.json', 'oz-fallback.json', 'uez.json', 'permits.json', 'tracts.geojson', 'census_data.json', 'zillow_rent.json'];
// Large or specialist sources. With `deferSources` each group loads when a view first needs it, so the map opens sooner.
const DEFERRED = Object.freeze({ permits: ['permits.json'], census: ['tracts.geojson', 'census_data.json', 'zillow_rent.json'], housing: ['housingSites'] });
const DEFERRED_KEYS = new Set(Object.values(DEFERRED).flat());
const DEFERRED_TIMEOUT_FACTOR = 6; // the permit file is several megabytes
const EXCLUSION_ISSUES = new Set(['invalid-geometry', 'invalid-permit', 'invalid-tract-feature', 'duplicate-tract',
  'invalid-census-row', 'duplicate-census-key', 'invalid-rent-date']);
const CAMERA_STATE_ACTIONS = new Set(['SET_RENDERER', 'SET_MAP_PITCH_3D', 'SET_VIEW_BOUNDS']);
const SOURCE_KEYS = [...FILES, 'buildings.json', 'official', 'housingSites', 'municipalAcs', 'verifiedCatalogs'];
const OPTIONAL_LOADERS = { housingSites: 'loadHousingSites', municipalAcs: 'loadMunicipalAcs', verifiedCatalogs: 'loadVerifiedCatalogs' };
const REGIONAL_VIEW = Object.freeze({ west: -74.255, south: 40.665, east: -73.985, north: 40.815 });
const NO_BUNDLED_CATALOGS = Object.freeze({ projects: [], pilot: [], pilotAgreements: [] });
const catalogRecordsValid = (records, prefix) => Array.isArray(records) &&
  records.every((record) => typeof record?.id === 'string' && record.id.startsWith(prefix));
const isValidVerifiedCatalogs = (result) => catalogRecordsValid(result?.value?.projects, 'project:') &&
  catalogRecordsValid(result?.value?.pilot, 'pilot:') && catalogRecordsValid(result?.value?.pilotAgreements, 'pilot-agreement:') &&
  result.value.projects.every((record) => record.geometry?.type === 'Point') &&
  result.value.pilot.every((record) => ['Polygon', 'MultiPolygon'].includes(record.geometry?.type));
const recordCollection = (records) => ({ type: 'FeatureCollection', features: records.map((record) => ({
  type: 'Feature', id: record.id, geometry: record.geometry,
  properties: { appId: record.id, kind: record.kind, title: record.title, status: record.status, asOf: record.asOf,
    sourceUrl: record.sourceUrl, raw: record.raw ?? {} },
})) });
const isValidDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;

function normalizedCount(name, value) {
  if (name === 'permits.json') return `${(value?.records?.length ?? 0).toLocaleString('en-US')} permit records retained`;
  if (name === 'census_data.json') return `${(value?.rows?.length ?? 0).toLocaleString('en-US')} census rows retained`;
  if (Array.isArray(value?.features)) return `${value.features.length.toLocaleString('en-US')} features retained`;
  if (Array.isArray(value)) return `${value.length.toLocaleString('en-US')} rows retained`;
  return 'normalized data retained';
}

function normalizedRecordCount(name, value) {
  if (name === 'permits.json') return value?.records?.length ?? 0;
  if (name === 'census_data.json') return value?.rows?.length ?? 0;
  if (name === 'tracts.geojson') return value?.tracts?.features?.length ?? 0;
  if (Array.isArray(value?.features)) return value.features.length;
  if (Array.isArray(value?.rows)) return value.rows.length;
  if (Array.isArray(value?.records)) return value.records.length;
  return Array.isArray(value) ? value.length : 0;
}

function appendNormalizationNotice(statusEl, name, result) {
  const issues = result?.issues ?? [];
  if (!issues.length) return;
  const excluded = issues.filter((issue) => EXCLUSION_ISSUES.has(issue.code)).length;
  // Every kept record with a note is listed under Sources; only lost records are worth interrupting for.
  if (!excluded) return;
  const retained = issues.length - excluded;
  const issueWord = (count, singular, plural) => `${count} ${count === 1 ? singular : plural}`;
  statusEl.textContent += `${name}: ${issueWord(issues.length, 'normalization issue', 'normalization issues')}; ` +
    `${issueWord(retained, 'retained-data notice', 'retained-data notices')}, ` +
    `${issueWord(excluded, 'excluded-record issue', 'excluded-record issues')}; ${normalizedCount(name, result.value)}. `;
}

function registerCollection(registry, collection) {
  for (const feature of collection?.features ?? []) {
    const props = feature?.properties ?? {};
    const id = props.appId ?? feature.id;
    if (typeof id !== 'string' || !id) continue;
    const existing = registry.get(id) ?? {};
    const tract = id.startsWith('tract:') && typeof props.tract === 'string' ? props.tract : null;
    if (tract && !props.kind) {
      registry.set(id, { ...existing, id, kind: 'tract', title: `Essex County census tract ${tract}`,
        raw: { tract, geoid: props.geoid ?? null, ward: props.Ward ?? null } });
      continue;
    }
    registry.set(id, { ...existing, id, kind: props.kind ?? existing.kind, title: props.title ?? existing.title ?? id,
      status: props.status ?? existing.status, asOf: props.asOf ?? existing.asOf,
      sourceUrl: props.sourceUrl ?? existing.sourceUrl, permitNo: props.permitNo ?? existing.permitNo,
      type: props.permitType ?? existing.type, date: props.permitDate ?? existing.date,
      height: props.height ?? existing.height, raw: props.raw ?? existing.raw ?? {} });
  }
}

function isValidHousingSitesResult(result) {
  const value = result?.value;
  const records = value?.records;
  const features = value?.geojson?.features;
  if (value?.geojson?.type !== 'FeatureCollection' || !Array.isArray(records) || records.length === 0 ||
    !Array.isArray(features) || features.length !== records.length) return false;
  return records.every((record, index) => {
    const feature = features[index];
    const coordinates = record?.coordinates;
    const position = feature?.geometry?.coordinates;
    return typeof record?.id === 'string' && record.id.startsWith('housing-site:') && record.kind === 'housing_site' &&
      Array.isArray(coordinates) && coordinates.length === 2 && coordinates.every(Number.isFinite) &&
      feature?.type === 'Feature' && feature?.properties?.appId === record.id &&
      feature?.properties?.kind === 'housing_site' && feature?.geometry?.type === 'Point' &&
      Array.isArray(position) && position.length === 2 && position.every(Number.isFinite) &&
      position[0] === coordinates[0] && position[1] === coordinates[1];
  });
}

const MUNICIPAL_ACS_IDENTITIES = new Map([
  ['0600000US3401351000', { name: 'Newark city, Essex County, New Jersey', state: '34', county: '013', countySubdivision: '51000' }],
  ['0600000US3401730210', { name: 'Harrison town, Hudson County, New Jersey', state: '34', county: '017', countySubdivision: '30210' }],
]);
const MUNICIPAL_ACS_METRICS = ['B01003', 'B19013', 'B25064'];
const exactOwnKeys = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const validAcsNumber = (value) => value === null || (Number.isSafeInteger(value) && value >= 0);

function isValidMunicipalAcsResult(result) {
  if (!exactOwnKeys(result, ['value', 'issues']) || !Array.isArray(result.issues)) return false;
  const profile = result.value;
  if (!exactOwnKeys(profile, ['period', 'releaseDate', 'rows']) || profile.period !== '2020-2024' ||
    profile.releaseDate !== '2026-01-29' || !Array.isArray(profile.rows) || profile.rows.length !== MUNICIPAL_ACS_IDENTITIES.size) return false;
  const seen = new Set();
  for (const row of profile.rows) {
    if (!exactOwnKeys(row, ['geoId', 'name', 'state', 'county', 'countySubdivision', 'metrics']) ||
      typeof row.geoId !== 'string' || seen.has(row.geoId)) return false;
    const expected = MUNICIPAL_ACS_IDENTITIES.get(row.geoId);
    if (!expected || ['name', 'state', 'county', 'countySubdivision'].some((key) => row[key] !== expected[key])) return false;
    if (!exactOwnKeys(row.metrics, MUNICIPAL_ACS_METRICS)) return false;
    for (const metric of MUNICIPAL_ACS_METRICS) {
      const pair = row.metrics[metric];
      if (!exactOwnKeys(pair, ['estimate', 'moe']) || !validAcsNumber(pair.estimate) || !validAcsNumber(pair.moe)) return false;
    }
    seen.add(row.geoId);
  }
  return seen.size === MUNICIPAL_ACS_IDENTITIES.size && [...MUNICIPAL_ACS_IDENTITIES.keys()].every((id) => seen.has(id));
}

export async function startApp({ root, deps, fetchImpl = globalThis.fetch, sourceTimeoutMs = 10000, deferSources = false }) {
  const store = createStore(deps.initialState);
  const shell = mountShell(root, store);
  let destroyed = false;
  const sourceOutcomes = Object.fromEntries(SOURCE_KEYS.map((key) => [key,
    { status: key === 'buildings.json' || (deferSources && DEFERRED_KEYS.has(key)) ? 'not-yet-loaded'
      : OPTIONAL_LOADERS[key] && typeof deps[OPTIONAL_LOADERS[key]] !== 'function' ? 'unavailable' : 'loading' }]));
  const regionalConfigured = typeof deps.loadRegional === 'function' && typeof deps.mountDesk === 'function';
  if (regionalConfigured) sourceOutcomes.regional = { status: 'loading' };
  if (regionalConfigured && deps.loadPolicy) sourceOutcomes.policy = { status: 'not-yet-loaded' };
  const sourcePanel = mountSourcePanel(shell.sourcePanelHost);
  let sourceInventory = null;
  const renderSourcePanel = () => {
    if (destroyed) return;
    const wasOpen = root.querySelector('[data-source-panel]')?.open ?? false;
    sourceInventory = buildSourceInventory({ outcomes: sourceOutcomes, imports: store.getState().imports });
    sourcePanel.render(sourceInventory);
    const panel = root.querySelector('[data-source-panel]');
    if (panel) panel.open = wasOpen;
  };
  const updateSourceOutcome = (key, value) => {
    if (destroyed) return;
    sourceOutcomes[key] = { ...sourceOutcomes[key], ...value };
    renderSourcePanel();
  };
  renderSourcePanel();
  const registry = new Map();
  let buildingPromise;
  const loadBuildings = () => {
    if (!buildingPromise) {
      updateSourceOutcome('buildings.json', { status: 'loading', count: null, note: '' });
      buildingPromise = Promise.resolve()
        .then(() => deps.loadJson('buildings.json', { fetchImpl }))
        .then((raw) => {
          const result = deps.normalizeBuildings(raw);
          if (result?.value == null) throw new Error('Building data could not be normalized.');
          updateSourceOutcome('buildings.json', { status: 'loaded', count: result.value.features?.length ?? 0,
            issueCount: result.issues?.length ?? 0, note: result.issues?.length ? 'Some building records were reported during normalization.' : '' });
          return result.value;
        })
        .then((value) => { if (!destroyed) registerCollection(registry, value); return value; })
        .catch((error) => {
          buildingPromise = undefined;
          updateSourceOutcome('buildings.json', { status: 'unavailable', count: null, note: error?.message ?? 'Building data could not be loaded.' });
          throw error;
        });
    }
    return buildingPromise;
  };

  const showStartupFailure = (error) => {
    destroyed = true;
    sourcePanel.destroy();
    shell.destroy();
    const unavailable = root.ownerDocument.createElement('section');
    unavailable.dataset.mapStartupError = '';
    unavailable.setAttribute('role', 'alert');
    const heading = root.ownerDocument.createElement('h1');
    heading.textContent = 'Map unavailable';
    const explanation = root.ownerDocument.createElement('p');
    explanation.textContent = 'The map could not start. Check the local data and refresh this page.';
    const recovery = root.ownerDocument.createElement('p');
    recovery.textContent = 'If the problem continues, check that this browser supports the map renderer and that the local app files are available.';
    const reason = root.ownerDocument.createElement('p');
    reason.textContent = `Reason: ${error?.message ?? 'the renderer failed to start'}`;
    unavailable.append(heading, explanation, recovery, reason);
    root.replaceChildren(unavailable);
    return { store, destroy: () => unavailable.remove() };
  };

  const startFiles = FILES.filter((name) => !deferSources || !DEFERRED_KEYS.has(name));
  const settle = (label, load, timeoutMs = sourceTimeoutMs) => settleWithTimeout(Promise.resolve().then(load), { timeoutMs, label })
    .then((value) => ({ status: 'fulfilled', value }), (reason) => ({ status: 'rejected', reason }));
  const loadFile = (name, timeoutMs) => settle(name, () => deps.loadJson(name, { fetchImpl }), timeoutMs);
  const loadHousing = (timeoutMs) => settle('Housing site source', () => {
    if (typeof deps.loadHousingSites !== 'function') throw new Error('Housing site loader is not configured.');
    return deps.loadHousingSites({ fetchImpl });
  }, timeoutMs);
  // The records download while the map starts, not after it.
  const startupSources = Promise.all([
    Promise.all(startFiles.map((name) => loadFile(name))),
    deps.loadOfficialMunicipalities
      ? settle('Official municipality source', () => deps.loadOfficialMunicipalities({ fetchImpl }))
      : { status: 'rejected', reason: new Error('official municipality loader is not configured') },
    deferSources ? null : loadHousing(),
    settle('Municipal ACS source', () => {
      if (typeof deps.loadMunicipalAcs !== 'function') throw new Error('Municipal ACS loader is not configured.');
      return deps.loadMunicipalAcs({ fetchImpl });
    }),
    typeof deps.loadVerifiedCatalogs === 'function' ? settle('Bundled ordinance catalog', () => deps.loadVerifiedCatalogs({ fetchImpl })) : null,
    regionalConfigured ? settle('Regional data', () => deps.loadRegional({ fetchImpl })) : null,
  ]);
  let mapView;
  try {
    mapView = await deps.createMapView({ container: shell.mapEl, store, loadBuildings });
  } catch (error) {
    return showStartupFailure(error);
  }

  const [settled, officialResult, housingSettled, municipalAcsResult, verifiedResult, regionalResult] = await startupSources;
  const loaded = new Map();
  const receiveFile = (name, result) => {
    if (result.status === 'fulfilled') { loaded.set(name, result.value); return; }
    const detail = result.reason?.message;
    updateSourceOutcome(name, { status: 'unavailable', count: null, note: detail ?? 'The source could not be loaded.' });
    shell.statusEl.textContent += `${name} unavailable${detail ? `: ${detail}` : ''}. `;
  };
  startFiles.forEach((name, index) => receiveFile(name, settled[index]));
  const normalize = (name, fn) => {
    if (!loaded.has(name)) return null;
    try {
      const result = fn(loaded.get(name));
      if (result?.value == null) throw new Error('The source normalizer returned no data.');
      appendNormalizationNotice(shell.statusEl, name, result);
      const permitDates = name === 'permits.json' ? result.value.records.map((record) => record.date).filter(isValidDate).sort() : [];
      updateSourceOutcome(name, { status: 'loaded', count: normalizedRecordCount(name, result?.value),
        issueCount: result?.issues?.length ?? 0, dateMin: permitDates[0], dateMax: permitDates.at(-1), note: '' });
      return result?.value ?? null;
    }
    catch (error) {
      updateSourceOutcome(name, { status: 'unavailable', count: null, note: error?.message ?? 'The source could not be normalized.' });
      shell.statusEl.textContent += `${name} unavailable: ${error?.message ?? 'invalid data'}. `;
      return null;
    }
  };
  const boundary = normalize('boundary.json', deps.normalizeBoundary) ?? EMPTY;
  const oz = normalize('oz-fallback.json', (raw) => deps.normalizeZone(raw, 'oz')) ?? EMPTY;
  const uez = normalize('uez.json', (raw) => deps.normalizeZone(raw, 'uez')) ?? EMPTY;
  // These objects keep their identity: the map layers and search hold them, and a deferred load fills them in later.
  const permits = { records: [], geojson: EMPTY, latestDate: null };
  const housingSites = { records: [], geojson: EMPTY };
  let permitsAvailable = false;
  let permitSourceRange = null;
  let housingSitesAvailable = false;
  const permitFreshness = root.querySelector('[data-permit-freshness]');
  const readPermits = () => {
    Object.assign(permits, normalize('permits.json', deps.normalizePermits));
    const { status, dateMin: from, dateMax: to } = sourceOutcomes['permits.json'];
    permitsAvailable = status === 'loaded';
    permitSourceRange = from && to ? { from, to } : null;
    shell.setPermitExportAvailability?.(permitsAvailable);
    shell.setPermitLatestDate(permits.latestDate);
    if (permitFreshness) permitFreshness.textContent = permits.latestDate
      ? `Includes both dates. Dataset spans ${permits.records?.reduce((a, record) => record.date < a ? record.date : a, permits.latestDate) ?? permits.latestDate} to ${permits.latestDate}; recent ranges use the latest supplied date.`
      : 'Includes both dates. Permit source dates are unavailable until permit data loads.';
  };
  const readHousing = (result) => {
    if (result?.status === 'fulfilled' && isValidHousingSitesResult(result.value)) {
      Object.assign(housingSites, result.value.value);
      housingSitesAvailable = true;
      updateSourceOutcome('housingSites', { status: 'loaded', count: housingSites.records.length,
        issueCount: result.value.issues?.length ?? 0, note: '' });
    } else {
      const error = result?.status === 'rejected' ? result.reason : null;
      const note = error?.message ?? 'The fulfilled housing snapshot did not contain matching normalized site records and point geometry.';
      updateSourceOutcome('housingSites', { status: 'unavailable', count: null, note });
      shell.statusEl.textContent += 'City-linked housing tracker sites unavailable: ' + note + ' ';
    }
    shell.setHousingSitesAvailability?.({ available: housingSitesAvailable, count: housingSites.records.length,
      note: sourceOutcomes.housingSites.note });
  };
  if (deferSources) shell.setHousingSitesAvailability?.({ available: true, pending: true });
  else { readPermits(); readHousing(housingSettled); }
  let bundled = NO_BUNDLED_CATALOGS;
  if (verifiedResult?.status === 'fulfilled' && isValidVerifiedCatalogs(verifiedResult.value)) {
    const { projects, pilot, pilotAgreements } = verifiedResult.value.value;
    bundled = { projects, pilot, pilotAgreements };
    updateSourceOutcome('verifiedCatalogs', { status: 'loaded', issueCount: verifiedResult.value.issues?.length ?? 0, note: '',
      counts: { projects: projects.length, pilot: pilot.length, pilotAgreements: pilotAgreements.length } });
  } else if (verifiedResult) {
    const note = verifiedResult.status === 'rejected'
      ? verifiedResult.reason?.message ?? 'The bundled ordinance catalog could not be loaded.'
      : 'The bundled ordinance catalog did not contain identified project points, parcel polygons, and agreements.';
    updateSourceOutcome('verifiedCatalogs', { status: 'unavailable', note });
    shell.statusEl.textContent += `Bundled ordinance catalog unavailable: ${note} `;
  }
  shell.setBundledCatalogs?.(bundled);
  let regional = null;
  if (regionalResult?.status === 'fulfilled') {
    regional = regionalResult.value;
    updateSourceOutcome('regional', { status: 'loaded', note: '', counts: { opportunityZones: regional.opportunityZones.features.length, areas: regional.areas.features.length,
      profiles: regional.municipalities.length, stations: regional.stations.length, pipeline: regional.pipeline.length } });
  } else if (regionalResult) {
    const note = regionalResult.reason?.message ?? 'The regional files could not be loaded.';
    updateSourceOutcome('regional', { status: 'unavailable', note });
    shell.statusEl.textContent += `Site reports, project estimates, and the list of large projects are unavailable: ${note} `;
  }
  const regionalRecords = regional ? pipelineRecords(regional) : [];
  let municipalAcsView = { profile: null, status: 'unavailable', note: '' };
  if (municipalAcsResult?.status === 'fulfilled' && isValidMunicipalAcsResult(municipalAcsResult.value)) {
    municipalAcsView = { profile: municipalAcsResult.value.value, status: 'loaded', note: '' };
    updateSourceOutcome('municipalAcs', { status: 'loaded', count: 2, issueCount: municipalAcsResult.value.issues.length, note: '' });
  } else {
    const error = municipalAcsResult?.status === 'rejected' ? municipalAcsResult.reason : null;
    const note = error?.message ?? (municipalAcsResult?.status === 'fulfilled'
      ? 'The fulfilled ACS profile did not match the verified period, identities, metrics, or value types.'
      : 'Municipal ACS profile could not be loaded.');
    municipalAcsView.note = note;
    updateSourceOutcome('municipalAcs', { status: 'unavailable', count: null, note });
    shell.statusEl.textContent += `Municipal ACS profile unavailable: ${note} `;
  }
  const municipalAcsProfile = mountMunicipalAcsProfile(shell.municipalAcsHost, municipalAcsView);
  let census = null;
  let rent = null;
  const readCensus = () => {
  if (loaded.has('tracts.geojson') && loaded.has('census_data.json')) {
    try {
      const result = deps.normalizeCensus(loaded.get('tracts.geojson'), loaded.get('census_data.json'));
      if (result?.value == null) throw new Error('The paired tract/census normalizer returned no data.');
      census = result.value;
      appendNormalizationNotice(shell.statusEl, 'census_data.json', result);
      const tractIssueCount = result?.issues?.filter((issue) => issue.code === 'invalid-tract-feature' || issue.code === 'duplicate-tract').length ?? 0;
      updateSourceOutcome('tracts.geojson', { status: 'loaded', count: census?.tracts?.features?.length ?? 0,
        issueCount: tractIssueCount, note: '' });
      updateSourceOutcome('census_data.json', { status: 'loaded', count: census?.rows?.length ?? 0,
        issueCount: (result?.issues?.length ?? 0) - tractIssueCount, note: '' });
    }
    catch (error) {
      for (const key of ['tracts.geojson', 'census_data.json']) updateSourceOutcome(key, {
        status: 'unavailable', count: null, note: error?.message ?? 'The paired tract/census normalization failed.',
      });
      shell.statusEl.textContent += `Census unavailable: ${error?.message ?? 'invalid data'}. `;
    }
  } else {
    const missingPair = ['tracts.geojson', 'census_data.json'].filter((key) => !loaded.has(key));
    for (const key of ['tracts.geojson', 'census_data.json']) if (loaded.has(key)) updateSourceOutcome(key, {
      status: 'unavailable', count: null, note: `${missingPair.join(' and ')} unavailable; paired normalization could not run.`,
    });
    shell.statusEl.textContent += `Census unavailable: ${missingPair.join(' and ')} unavailable; tract and row sources require each other for normalization. `;
  }
  rent = normalize('zillow_rent.json', deps.normalizeRent);
  };
  if (!deferSources) readCensus();
  let municipalities = EMPTY;
  let officialMunicipalitiesAvailable = false;
  if (officialResult?.status === 'fulfilled') {
    const officialValue = officialResult.value?.value ?? officialResult.value ?? EMPTY;
    municipalities = officialValue;
    if (!Array.isArray(municipalities?.features) || municipalities.features.length !== 2) {
      municipalities = EMPTY;
      updateSourceOutcome('official', { status: 'unavailable', count: null, note: 'The normalized collection did not contain both expected outlines.' });
      shell.statusEl.textContent += 'Official Newark and Harrison boundaries unavailable: invalid normalized collection; older Newark fallback remains available with unknown vintage. ';
    } else {
      officialMunicipalitiesAvailable = true;
      updateSourceOutcome('official', { status: 'loaded', count: municipalities.features.length,
        issueCount: officialResult.value?.issues?.length ?? 0, note: '' });
      // The regional outlines already cover Newark and Harrison; drawing both would double the line.
      if (!regional) store.dispatch({ type: 'SET_LAYER', layer: 'municipalities', visible: true });
      store.dispatch({ type: 'SET_LAYER', layer: 'boundary', visible: false });
    }
  } else {
    const detail = officialResult?.reason?.message;
    updateSourceOutcome('official', { status: 'unavailable', count: null, note: detail ?? 'The optional official snapshot could not be loaded.' });
    if (deps.loadOfficialMunicipalities) shell.statusEl.textContent += `Official Newark and Harrison boundaries unavailable${detail ? `: ${detail}` : ''}; older Newark fallback remains available with unknown vintage. `;
    const sourceNote = root.querySelector('[data-municipality-source-note]');
    if (sourceNote) sourceNote.textContent = 'The bundled Census 2026 outline is unavailable. The older Newark outline has unknown vintage; other municipality boundaries are not available.';
  }
  shell.setMunicipalitySource(officialMunicipalitiesAvailable, store.getState().imports.municipalities);
  // The link parser and the address bar share this list, and a deferred census load extends it.
  const availableYears = [];
  const readCensusYears = () => {
    availableYears.splice(0, Infinity, ...(census?.rows?.map((row) => row.year) ?? []));
    shell.setCensusYears(availableYears);
  };
  if (deferSources) availableYears.push(store.getState().censusView.year);
  else readCensusYears();

  // Deferred groups: `need(group)` loads one once, and `arrivals` puts it on a mounted app.
  const ready = new Set(deferSources ? [] : Object.keys(DEFERRED));
  const groupLoads = new Map();
  const arrivals = {};
  const readers = { permits: readPermits, census: () => { readCensus(); readCensusYears(); }, housing: (results) => readHousing(results[0]) };
  const need = (group) => {
    if (ready.has(group) || destroyed) return Promise.resolve();
    if (!groupLoads.has(group)) {
      shell.setLoading?.(group, true);
      for (const key of DEFERRED[group]) updateSourceOutcome(key, { status: 'loading' });
      const timeoutMs = sourceTimeoutMs * DEFERRED_TIMEOUT_FACTOR;
      groupLoads.set(group, Promise.all(DEFERRED[group].map((key) => (key === 'housingSites' ? loadHousing(timeoutMs) : loadFile(key, timeoutMs)))).then((results) => {
        if (destroyed) return;
        if (group !== 'housing') DEFERRED[group].forEach((key, index) => receiveFile(key, results[index]));
        readers[group](results);
        ready.add(group);
        shell.setLoading?.(group, false);
        arrivals[group]?.();
      }));
    }
    return groupLoads.get(group);
  };
  const housingUsable = () => housingSitesAvailable || !ready.has('housing');

  const appWindow = root.ownerDocument.defaultView;
  const viewDefaults = structuredClone(store.getState());
  // A link can name a census year that only the census file can confirm.
  if (deferSources && !availableYears.includes(Number(new URL(appWindow.location.href).searchParams.get('cy') ?? availableYears[0]))) await need('census');
  const initialView = parseViewUrl(appWindow.location.href, viewDefaults, { availableYears });
  if (!housingUsable()) initialView.view.visible.housingSites = false;
  applyViewState(store, initialView.view);
  let currentViewIssues = [...initialView.issues];
  let cameraRestoreIssue = null;
  const renderViewIssues = () => shell.setViewLinkIssues([
    ...currentViewIssues,
    ...(cameraRestoreIssue ? [cameraRestoreIssue] : []),
  ]);
  renderViewIssues();
  let pendingViewBounds = null;
  const initialParams = new URL(appWindow.location.href).searchParams;
  const initialBoundsValid = initialParams.getAll('nv').length === 1 && initialParams.get('nv') === '1' &&
    initialParams.getAll('bbox').length === 1 &&
    !initialView.issues.some((issue) => /map bounds/i.test(issue));
  if (initialBoundsValid) pendingViewBounds = initialView.view.viewBounds;

  for (const record of permits.records ?? []) registry.set(record.id, record);
  for (const collection of [boundary, oz, uez, permits.geojson, census?.tracts, municipalities]) registerCollection(registry, collection);
  for (const record of [...bundled.projects, ...bundled.pilot, ...bundled.pilotAgreements]) registry.set(record.id, record);
  for (const record of regionalRecords) registry.set(record.id, record);
  const bundledPilot = recordCollection(bundled.pilot);
  const catalogProjects = (state) => mergeCatalog(bundled.projects, state.imports.projects);
  // Regional records are searchable but stay out of the ordinance-based Newark catalog and its analytics.
  const searchProjects = (state) => (regionalRecords.length ? [...catalogProjects(state), ...regionalRecords] : catalogProjects(state));
  const baseRegistry = new Map(registry);
  const officialMunicipalityIds = new Set((municipalities.features ?? []).map((feature) => feature.properties?.appId ?? feature.id).filter(Boolean));
  const importedRegistryIds = new Map();
  const importedRegistryOwner = new Map();
  let desk = null;
  const unbindMapSelection = installMapSelection(mapView.map, store, (id) => registry.has(id), { isSuspended: (event) => desk?.claimsClick(event) ?? false });
  for (const record of housingSites.records) registry.set(record.id, record);
  const isoDatasets = { boundary, oz, uez, pilot: bundledPilot, municipalities, permits, housingSites, projects: bundled.projects, vacancies: [] };
  const abatementSummary = shell.abatementSummaryHost ? mountAbatementSummary(shell.abatementSummaryHost) : null;
  // The project table covers the map column, so it lives in the workspace next to the map.
  const projectTable = shell.mapEl.parentElement ? mountProjectTable(shell.mapEl.parentElement) : null;
  const catalogAgreements = (state) => mergeCatalog(bundled.pilotAgreements, state.imports.pilotAgreements);
  let abatementKey = null;
  let currentAbatementRegister = [];
  const renderAbatements = (state) => {
    const projects = catalogProjects(state);
    const agreements = catalogAgreements(state);
    if (abatementKey && abatementKey[0] === projects && abatementKey[1] === agreements) return;
    abatementKey = [projects, agreements];
    currentAbatementRegister = abatementRegister({ projects, agreements, oz, uez });
    projectTable?.render(projectRows(currentAbatementRegister));
    const available = currentAbatementRegister.length > 0;
    abatementSummary?.render(currentAbatementRegister, { available,
      note: sourceOutcomes.verifiedCatalogs?.status === 'unavailable'
        ? `The bundled ordinance catalog is unavailable: ${sourceOutcomes.verifiedCatalogs.note}`
        : 'No tax abatement ordinances are loaded. Import a PILOT agreements CSV.' });
  };
  const startupCleanups = [() => mapView.destroy(), () => municipalAcsProfile.destroy(), () => abatementSummary?.destroy(),
    () => projectTable?.destroy(), unbindMapSelection];
  const mounted = (view) => {
    if (view) startupCleanups.push(() => view.destroy());
    return view;
  };
  let zones, permitView, catalog, housingView, analytics, mountCensus, permitActivity, unbindImports;
  try {
    zones = mounted(deps.mountZones(mapView.map, { boundary, oz, uez, pilot: bundledPilot, municipalities,
      pilotAgreements: bundled.pilotAgreements }, store));
    permitView = mounted(deps.mountPermits(mapView.map, permits, store));
    catalog = mounted(deps.mountCatalog(mapView.map, store.getState().imports, store, { projects: bundled.projects }));
    housingView = typeof deps.mountHousingSites === 'function'
      && ready.has('housing') ? mounted(deps.mountHousingSites(mapView.map, housingSites, store)) : null;
    if (housingSites.geojson) registerCollection(registry, housingSites.geojson);
    mountCensus = () => { analytics = mounted(deps.mountAnalytics({ map: mapView.map, container: shell.analyticsTractHost, legendHost: shell.censusLegendHost, census, rent, store })); };
    if (ready.has('census')) mountCensus();
    permitActivity = mounted(mountPermitActivity(shell.permitActivityHost));
    unbindImports = bindImports({ root, deps, store, statusEl: shell.statusEl });
    startupCleanups.push(unbindImports);
    if (regional) {
      desk = mounted(deps.mountDesk({ root, toolHosts: shell.toolHosts, layersHost: shell.regionalLayersHost,
        onOpen: (section) => shell.setSection(section), onLayers: (visible) => shell.setRegionalLayers(visible), workspace: shell.workspace, map: mapView.map, regional, records: regionalRecords, abatements: bundled.projects.length,
        locate: (text) => findAddress(text, { fetchImpl }),
        context: () => ({ oz, uez, register: currentAbatementRegister }),
        showMap: ({ pick = false } = {}) => {
          if (pick) store.dispatch({ type: 'SET_RENDERER', renderer: 'map' });
          shell.setMobilePanel('map');
        },
        selectRecord: (id) => selectRecord(id),
        download: (file) => downloadFile(file),
        lookup: deps.lookupSite ? (point, options) => deps.lookupSite(point, { ...options, fetchImpl }) : null,
        neighbours: deps.nearbyLots ? (point, options) => deps.nearbyLots(point, { ...options, fetchImpl }) : null,
        sales: deps.nearbySales ? (point, options) => deps.nearbySales(point, { ...options, fetchImpl }) : null,
        find: deps.findLots ? (filters, options) => deps.findLots(filters, { ...options, regional, fetchImpl }) : null,
        loadPolicy: deps.loadPolicy ? async () => {
          try {
            const policy = await deps.loadPolicy({ fetchImpl });
            updateSourceOutcome('policy', { status: 'loaded', note: '', counts: { municipalities: policy.towns.length, migration: policy.migration.counties.length, areas: policy.areas.features.length, actions: policy.actions.length } });
            return policy;
          } catch (error) {
            updateSourceOutcome('policy', { status: 'unavailable', note: error?.message ?? 'The policy files could not be loaded.' });
            throw error;
          }
        } : null,
        publishPolicy: (target) => {
          try {
            const url = new URL(appWindow.location.href);
            if (target) url.searchParams.set(POLICY_KEY, target); else url.searchParams.delete(POLICY_KEY);
            if (url.href !== appWindow.location.href) appWindow.history.replaceState(appWindow.history.state, '', url);
          } catch { /* The panel still works; only the link is missing. */ }
        },
        publishModel: (text) => {
          try {
            const url = new URL(appWindow.location.href);
            if (text) url.searchParams.set(MODEL_KEY, text); else url.searchParams.delete(MODEL_KEY);
            if (url.href !== appWindow.location.href) appWindow.history.replaceState(appWindow.history.state, '', url);
          } catch { /* The model still works; only the link is missing. */ }
        },
        // Later view changes rebuild the address and keep this parameter.
        publishSite: (points) => {
          try {
            const url = new URL(appWindow.location.href);
            url.searchParams.set(SITE_KEY, siteParam(points));
            appWindow.history.replaceState(appWindow.history.state, '', url);
          } catch { /* The site still works; only the link is missing. */ }
        } }));
    }
    zones.setState(store.getState());
    await mapView.setState(store.getState());
  } catch (error) {
    for (const cleanup of startupCleanups.reverse()) {
      try { cleanup(); } catch { /* Remaining resources still need releasing. */ }
    }
    return showStartupFailure(error);
  }

  let lastPermitActivityKey = null;
  const renderPermitActivity = (state) => {
    const available = sourceOutcomes['permits.json'].status === 'loaded';
    const key = JSON.stringify([state.permitFilter, available, permitSourceRange]);
    if (key === lastPermitActivityKey) return;
    lastPermitActivityKey = key;
    const wardSummary = available ? summarizePermitWards(permits.records, state.permitFilter) : null;
    permitActivity.render(summarizePermitActivity(permits.records, state.permitFilter),
      { available, sourceRange: permitSourceRange, wardSummary });
  };

  let lastSyncedImports = null;
  const syncImports = (state) => {
    if (state.imports === lastSyncedImports) return;
    lastSyncedImports = state.imports;
    const defaultKinds = { projects: 'project', vacancies: 'vacancy', pilot: 'pilot',
      pilotAgreements: 'pilot-agreement', municipalities: 'municipality' };
    for (const [kind, records] of Object.entries(state.imports)) {
      for (const id of importedRegistryIds.get(kind) ?? []) {
        if (importedRegistryOwner.get(id) !== kind) continue;
        importedRegistryOwner.delete(id);
        if (baseRegistry.has(id)) registry.set(id, baseRegistry.get(id));
        else registry.delete(id);
      }
      const ids = new Set();
      if (kind === 'municipalities') {
        for (const id of officialMunicipalityIds) {
          if (baseRegistry.has(id)) registry.set(id, baseRegistry.get(id));
          else registry.delete(id);
        }
        if (records.length) for (const id of officialMunicipalityIds) registry.delete(id);
      }
      for (const item of records) {
        ids.add(item.id);
        importedRegistryOwner.set(item.id, kind);
        registry.set(item.id, { ...item, kind: item.kind ?? defaultKinds[kind] });
      }
      importedRegistryIds.set(kind, ids);
    }
  };
  let isoView = null;
  let isoViewPromise = null;
  let pendingIsoViewBounds = null;
  const stopIsometric = () => {
    const pending = isoViewPromise;
    isoViewPromise = null;
    if (pendingIsoViewBounds?.owner === pending) pendingIsoViewBounds = null;
    if (isoView) {
      isoView.destroy();
      isoView = null;
    }
    delete shell.isoEl.dataset.ready;
    if (pending) void pending.then((view) => {
      if (view && isoView !== view) view.destroy();
    });
  };
  const setIsometric = (state) => {
    if (isoView) {
      const view = isoView;
      void Promise.resolve(view.setState(state)).catch((error) => {
        if (!destroyed && isoView === view && store.getState().renderer === 'isometric') {
          shell.statusEl.textContent = `Isometric update unavailable: ${error?.message ?? 'view update failed'}`;
        }
      });
      return;
    }
    if (isoViewPromise) return;

    let pending;
    // The 3D scene reads the records once, when it is built.
    const records = deferSources ? Promise.all([need('permits'), need('housing')]) : Promise.resolve();
    pending = records.then(() => deps.createIsometricView({
      container: shell.isoEl, loadBuildings, datasets: isoDatasets, store,
    })).then((view) => {
      if (destroyed || isoViewPromise !== pending || store.getState().renderer !== 'isometric') {
        view.destroy();
        return null;
      }
      isoView = view;
      isoViewPromise = null;
      shell.isoEl.dataset.ready = 'true';
      if (pendingIsoViewBounds?.owner === pending && store.getState().renderer === 'isometric') {
        view.restoreViewBounds?.(pendingIsoViewBounds.bounds);
        pendingIsoViewBounds = null;
      }
      return view;
    }).catch((error) => {
      const isCurrent = isoViewPromise === pending;
      if (isCurrent) isoViewPromise = null;
      if (isCurrent && !destroyed && store.getState().renderer === 'isometric') {
        shell.statusEl.textContent = `Isometric view unavailable: ${error?.message ?? 'renderer failed to start'}`;
      }
      return null;
    });
    isoViewPromise = pending;
    void pending.then((view) => {
      if (view && isoView === view && store.getState().renderer === 'isometric') {
        void Promise.resolve(view.setState(store.getState())).catch((error) => {
          if (!destroyed && isoView === view && store.getState().renderer === 'isometric') {
            shell.statusEl.textContent = `Isometric update unavailable: ${error?.message ?? 'view update failed'}`;
          }
        });
      }
    });
  };
  // Search results and the source panel only depend on imports and the query; skip rebuilding them on camera moves.
  let lastSearchImports = null;
  let lastSearchQuery = null;
  let lastSourceImports = null;
  let lastRenderer = store.getState().renderer;
  let lastSelectedId = store.getState().selectedId;
  let focusRequestSequence = 0;
  let viewRestoreSequence = 0;
  let activeViewRestore = 0;
  let applyingViewRestore = false;
  const fitPendingViewBounds = (restoreToken = null) => {
    if (!pendingViewBounds || store.getState().renderer !== 'map') return false;
    const bounds = pendingViewBounds;
    pendingViewBounds = null;
    const fitted = mapView.fitViewBounds?.(bounds, restoreToken === null ? undefined : { restoreToken }) ?? false;
    cameraRestoreIssue = fitted ? null : 'Map bounds could not be restored because the visible map camera is unavailable.';
    renderViewIssues();
    return fitted;
  };
  /** Loads the deferred groups that this view shows. */
  const requestSources = (state, selected) => {
    if (!deferSources) return;
    const surroundings = selected && SITE_CONTEXT_KINDS.has(selected.kind);
    if (state.visible.permits || surroundings) void need('permits');
    if (state.visible.census || surroundings) void need('census');
    if (state.visible.housingSites) void need('housing');
  };
  let lastSelectionKey = [];
  // Every pan updates the state; redraw the record only when something it shows has changed.
  const renderSelection = (state, selected) => {
    const surroundingsReady = ready.has('permits') && ready.has('census');
    const key = [state.selectedId, selected, state.imports, surroundingsReady];
    if (key.every((value, index) => value === lastSelectionKey[index]) && lastSelectionKey.length) return;
    lastSelectionKey = key;
    markSelection(mapView.map, selected);
    showDetails(shell.detailsEl, selected ?? (state.selectedId ? { title: 'Selected record details unavailable' } : null));
    if (selected && SITE_CONTEXT_KINDS.has(selected.kind) && !surroundingsReady) {
      const note = root.ownerDocument.createElement('p');
      note.className = 'loading-note';
      note.textContent = 'Loading what surrounds this record.';
      shell.detailsEl.append(note);
    } else if (selected && SITE_CONTEXT_KINDS.has(selected.kind)) {
      const linkedProject = selected.kind === 'pilot-agreement'
        ? catalogProjects(state).find((project) => project.raw?.project_id === selected.raw?.project_id) : null;
      const point = recordPoint(linkedProject ?? selected);
      const ownProjectId = selected.kind === 'project' ? selected.raw?.project_id : (selected.raw?.project_id ?? null);
      appendSiteContext(shell.detailsEl, siteContext(point, { oz, uez, census, register: currentAbatementRegister,
        permits: permits.records, latestPermitDate: permits.latestDate, excludeProjectId: ownProjectId }));
    }
    if (selected?.kind === 'tract') {
      const button = root.ownerDocument.createElement('button');
      button.type = 'button';
      button.className = 'text-button';
      button.dataset.openSection = 'newark';
      button.dataset.openGroup = 'census';
      button.textContent = 'See income, rent, and history for this tract';
      shell.detailsEl.append(button);
    }
    if (desk && selected) desk.offerScreen(shell.detailsEl, recordPoint(selected));
  };
  let lastTheme = null;
  const syncTheme = (state) => {
    const theme = themeOf(state.visible);
    if (theme && theme !== lastTheme) desk?.showLayers(theme.regional);
    lastTheme = theme;
  };
  const synchronize = (state) => {
    const previousRenderer = lastRenderer;
    if (state.renderer !== lastRenderer || state.selectedId !== lastSelectedId) focusRequestSequence += 1;
    lastRenderer = state.renderer;
    lastSelectedId = state.selectedId;
    syncImports(state);
    shell.setMunicipalitySource(officialMunicipalitiesAvailable, state.imports.municipalities);
    if (state.selectedId && !registry.has(state.selectedId)) {
      store.dispatch({ type: 'SELECT', id: null });
      return;
    }
    const selected = state.selectedId ? registry.get(state.selectedId) : null;
    renderAbatements(state);
    requestSources(state, selected);
    renderSelection(state, selected);
    syncTheme(state);
    housingView?.setState(state);
    renderPermitActivity(state);
    const restoreToken = activeViewRestore;
    void Promise.resolve(mapView.setState(state, restoreToken ? { restoreToken } : undefined)).then(() => {
      if (!destroyed && previousRenderer === 'isometric' && state.renderer === 'map') {
        if (restoreToken) return;
        if (pendingViewBounds) fitPendingViewBounds();
        else mapView.map.resize?.();
      }
    }).catch((error) => { shell.statusEl.textContent = `Map update unavailable: ${error?.message ?? 'view update failed'}`; });
    zones.setState(state);
    const query = root.querySelector('[data-search-input]')?.value ?? '';
    if (state.imports !== lastSearchImports || query !== lastSearchQuery) {
      lastSearchImports = state.imports;
      lastSearchQuery = query;
      const found = searchRecords({ permits: permits.records, projects: searchProjects(state),
        vacancies: state.imports.vacancies, housingSites: housingSites.records, query });
      shell.renderSearch(query, found);
    }
    if (state.imports !== lastSourceImports) {
      lastSourceImports = state.imports;
      renderSourcePanel();
    }
    if (state.renderer === 'isometric') setIsometric(state);
    else {
      if (isoView || isoViewPromise) stopIsometric();
    }
  };
  const unsubscribe = store.subscribe((state, action) => {
    if (!applyingViewRestore && action?.type === 'SET_VIEW_BOUNDS') pendingViewBounds = null;
    if (!applyingViewRestore && pendingIsoViewBounds?.owner === isoViewPromise
      && CAMERA_STATE_ACTIONS.has(action?.type)) {
      pendingIsoViewBounds = null;
    }
    if (activeViewRestore && !applyingViewRestore && CAMERA_STATE_ACTIONS.has(action?.type)) {
      activeViewRestore = 0;
      pendingViewBounds = null;
      pendingIsoViewBounds = null;
    }
    // A newly selected record must not stay hidden behind an open desk panel.
    if (action?.type === 'SELECT' && state.selectedId) desk?.close({ restoreFocus: false });
    synchronize(state);
  });
  const addRecords = (records, collection) => {
    const fresh = new Map(records.map((record) => [record.id, record]));
    registerCollection(fresh, collection);
    for (const [id, record] of fresh) {
      baseRegistry.set(id, record);
      if (!importedRegistryOwner.has(id)) registry.set(id, record);
    }
  };
  const showArrival = () => {
    lastSearchQuery = null;
    synchronize(store.getState());
  };
  arrivals.permits = () => {
    addRecords(permits.records, permits.geojson);
    permitView.refresh?.();
    showArrival();
  };
  arrivals.census = () => {
    addRecords([], census?.tracts);
    mountCensus();
    showArrival();
  };
  arrivals.housing = () => {
    addRecords(housingSites.records, housingSites.geojson);
    if (typeof deps.mountHousingSites === 'function') housingView = mounted(deps.mountHousingSites(mapView.map, housingSites, store));
    if (!housingSitesAvailable && store.getState().visible.housingSites) store.dispatch({ type: 'SET_LAYER', layer: 'housingSites', visible: false });
    showArrival();
  };
  shell.onSection?.((section, group) => {
    try {
      const url = new URL(appWindow.location.href);
      url.searchParams.set(SECTION_KEY, section);
      if (url.href !== appWindow.location.href) appWindow.history.replaceState(appWindow.history.state, '', url);
    } catch { /* The section still opens; only the link is missing. */ }
    // Show the section's own subject, unless the person mixed layers by hand.
    const subject = section === 'newark' ? { permits: 'permits', census: 'census' }[group] : { projects: 'projects' }[section];
    if (subject && themeOf(store.getState().visible)) showTheme(store, subject);
    if (group && Object.hasOwn(DEFERRED, group)) void need(group);
  });
  synchronize(store.getState());
  shell.setReady?.();
  // A shared link sets its own view; otherwise open on the whole region. The token keeps this move out of the address bar.
  if (regional && !pendingViewBounds && store.getState().renderer === 'map') mapView.fitViewBounds?.(REGIONAL_VIEW, { restoreToken: 0 });
  fitPendingViewBounds();
  const linkedSite = parseSiteParam(initialParams.get(SITE_KEY));
  const linkedPolicy = parsePolicyParam(initialParams.get(POLICY_KEY));
  const linkedModel = parseModelParam(initialParams.get(MODEL_KEY), defaultInputs(), validateInputs);
  if (linkedSite) void desk?.restore(linkedSite, { model: linkedModel });
  else if (linkedModel) desk?.applyModel(linkedModel);
  if (linkedPolicy) void desk?.openPolicy(linkedPolicy);

  const onViewRestore = (parsed) => {
    desk?.publishCurrent?.();
    focusRequestSequence += 1;
    const restoreToken = ++viewRestoreSequence;
    activeViewRestore = restoreToken;
    pendingIsoViewBounds = null;
    const wasMapVisible = store.getState().renderer === 'map';
    cameraRestoreIssue = null;
    renderViewIssues();
    pendingViewBounds = parsed.view.viewBounds;
    applyingViewRestore = true;
    const restoredView = { ...parsed.view, visible: { ...parsed.view.visible } };
    if (!housingUsable()) restoredView.visible.housingSites = false;
    try { applyViewState(store, restoredView, { clearSelection: true }); }
    finally { applyingViewRestore = false; }
    if (store.getState().renderer === 'isometric') {
      if (isoView) isoView.restoreViewBounds?.(parsed.view.viewBounds);
      else if (isoViewPromise) pendingIsoViewBounds = { owner: isoViewPromise, bounds: parsed.view.viewBounds };
    }
    if (store.getState().renderer !== 'map') {
      if (activeViewRestore === restoreToken) activeViewRestore = 0;
      return undefined;
    }
    return Promise.resolve(mapView.setState(store.getState(), { restoreToken })).then(() => {
      if (destroyed || activeViewRestore !== restoreToken || store.getState().renderer !== 'map') return;
      if (pendingViewBounds) fitPendingViewBounds(restoreToken);
      else if (!wasMapVisible) mapView.map.resize?.();
    }).catch((error) => {
      if (!destroyed && activeViewRestore === restoreToken) {
        cameraRestoreIssue = `Map camera could not be restored: ${error?.message ?? 'view update failed'}`;
        renderViewIssues();
      }
    }).finally(() => {
      if (activeViewRestore === restoreToken) activeViewRestore = 0;
    });
  };
  const viewHistory = bindViewHistory({ window: appWindow, store, defaults: viewDefaults, availableYears,
    onRestore: onViewRestore,
    onIssues: (issues) => { currentViewIssues = [...issues]; renderViewIssues(); },
    onLink: (url) => shell.setViewLink(url),
  });
  const initialLink = viewHistory.getLink();
  shell.setViewLink(initialLink.url);
  if (!currentViewIssues.length) currentViewIssues = [...initialLink.issues];
  renderViewIssues();

  const visibleResults = () => searchRecords({ permits: permits.records, projects: searchProjects(store.getState()),
    vacancies: store.getState().imports.vacancies, housingSites: housingSites.records,
    query: root.querySelector('[data-search-input]')?.value ?? '' }).results;
  const searchInput = root.querySelector('[data-search-input]');
  const onSearch = () => {
    const query = searchInput.value;
    lastSearchImports = store.getState().imports;
    lastSearchQuery = query;
    shell.setSearchAnnouncement('');
    shell.renderSearch(query, searchRecords({ permits: permits.records, projects: searchProjects(store.getState()),
      vacancies: store.getState().imports.vacancies, housingSites: housingSites.records, query }));
  };
  const currentRecordForResult = (result) => {
    const state = store.getState();
    const source = result.kind === 'permit' ? permits.records
      : result.kind === 'project' ? searchProjects(state)
        : result.kind === 'vacancy' ? state.imports.vacancies
          : result.kind === 'housing_site' ? housingSites.records : [];
    return source.find((item) => item.id === result.id) ?? null;
  };
  const focusRequestIsCurrent = (request, result, record) => {
    const state = store.getState();
    return !destroyed && request === focusRequestSequence && state.renderer === 'map' &&
      state.selectedId === result.id && currentRecordForResult(result) === record && registry.has(result.id);
  };
  const focusSearchResult = async (event) => {
    const button = event.target.closest('button[data-search-result]');
    if (!button) return;
    const result = visibleResults().find((item) => item.id === button.dataset.searchResult);
    if (!result) return;
    const record = result.record;
    const state = store.getState();
    const layer = { permit: 'permits', project: 'projects', vacancy: 'vacancies', housing_site: 'housingSites' }[result.kind];
    if (!layer) return;
    let filterAnnouncement = '';
    if (result.kind === 'permit') {
      let filter = { ...state.permitFilter };
      const checked = filterPermits([record], filter);
      let changed = false;
      if (!checked.ok) {
        if (filter.from && !isValidDate(filter.from)) { filter.from = null; changed = true; }
        if (filter.to && !isValidDate(filter.to)) { filter.to = null; changed = true; }
        if (filter.from && filter.to && filter.from > filter.to) { filter.from = null; filter.to = null; changed = true; }
      }
      const reevaluated = filterPermits([record], filter);
      if (!reevaluated.ok) {
        filter.type = 'All'; filter.from = null; filter.to = null; changed = true;
      } else if (!reevaluated.records.length) {
        if (filter.type !== 'All' && filter.type !== record.type) { filter.type = 'All'; changed = true; }
        if (filter.from && record.date < filter.from) { filter.from = null; changed = true; }
        if (filter.to && record.date > filter.to) { filter.to = null; changed = true; }
      }
      if (changed) {
        store.dispatch({ type: 'SET_PERMIT_FILTER', filter });
        filterAnnouncement = 'The permit type or date filter that excluded this record was cleared.';
      }
    } else if (result.kind === 'project' && !regionalRecords.includes(record) && state.projectStatus !== 'all' && state.projectStatus !== (record.status ?? 'unknown')) {
      store.dispatch({ type: 'SET_PROJECT_STATUS', status: 'all' });
      filterAnnouncement = 'The project status filter that excluded this record was cleared.';
    }
    store.dispatch({ type: 'SET_RENDERER', renderer: 'map' });
    store.dispatch({ type: 'SET_LAYER', layer, visible: true });
    store.dispatch({ type: 'SELECT', id: result.id });
    shell.setMobilePanel('map');
    const request = ++focusRequestSequence;
    try {
      await mapView.setState(store.getState());
    } catch (error) {
      if (focusRequestIsCurrent(request, result, record)) {
        shell.setSearchAnnouncement(`Map focus could not be prepared: ${error?.message ?? 'map update failed'}.`);
      }
      return;
    }
    if (!focusRequestIsCurrent(request, result, record)) return;
    mapView.map.resize?.();
    mapView.map.getCanvas?.()?.focus?.();
    const target = focusTarget(record);
    const phone = appWindow.matchMedia?.('(max-width: 790px)').matches; // the record covers the lower part of the map there
    if (target?.point) mapView.map.flyTo?.({ center: target.point, zoom: 15, ...(phone && { offset: [0, -shell.workspace.clientHeight * 0.3] }) });
    else if (target?.bounds) mapView.map.fitBounds?.(target.bounds, { padding: 48, maxZoom: 15 });
    else filterAnnouncement = [filterAnnouncement, 'Record details are selected, but the location is unavailable for map focus.'].filter(Boolean).join(' ');
    if (filterAnnouncement) shell.setSearchAnnouncement(filterAnnouncement);
  };
  // Shared record actions: nearby projects in Site context, rows of the project table, and the button that opens it.
  const onSelectNearby = (event) => {
    if (event.target.closest('button[data-section], button[data-map-theme], button[data-desk-tool]')) projectTable?.close();
    const opener = event.target.closest('button[data-open-project-table]');
    if (opener) {
      projectTable?.open(opener);
      return;
    }
    const button = event.target.closest('button[data-select-record]');
    if (!button) return;
    // A row picked from the project table is shown on the map tab of the mobile layout.
    if (button.closest('[data-project-table]') && registry.has(button.dataset.selectRecord)) { projectTable?.close?.(); shell.setMobilePanel('map'); }
    selectRecord(button.dataset.selectRecord);
  };
  function selectRecord(id) {
    const record = registry.get(id);
    if (!record) return;
    const state = store.getState();
    if (record.kind === 'project' && !regionalRecords.includes(record) && state.projectStatus !== 'all' && state.projectStatus !== (record.status ?? 'unknown')) {
      store.dispatch({ type: 'SET_PROJECT_STATUS', status: 'all' });
    }
    store.dispatch({ type: 'SET_LAYER', layer: 'projects', visible: true });
    store.dispatch({ type: 'SELECT', id: record.id });
    if (store.getState().renderer === 'map' && Array.isArray(record.coordinates)) mapView.map.flyTo?.({ center: record.coordinates, zoom: 16 });
  }
  const onSearchResult = (event) => {
    void focusSearchResult(event).catch((error) => {
      if (!destroyed) shell.setSearchAnnouncement(`Map focus could not be prepared: ${error?.message ?? 'map update failed'}.`);
    });
  };
  const downloadTimers = new Set();
  const activeDownloadUrls = new Set();
  const setDownloadStatus = (kind, message) => {
    if (kind === 'housing-sites') shell.setHousingExportStatus(message);
    else if (kind === 'permit-activity') permitActivity.setExportStatus(message);
    else if (kind === 'permit-ward') permitActivity.setWardExportStatus(message);
    else if (kind === 'analytics') analytics?.setExportStatus(message);
    else if (kind === 'abatement-register' || kind === 'abatement-summary') abatementSummary?.setExportStatus(message);
    else if (kind === 'abatement-projects') projectTable?.setExportStatus(message);
    else if (kind === 'municipal-acs') {
      const status = root.querySelector('[data-export-status="municipal-acs"]');
      if (status) status.textContent = message;
    }
    else if (kind === 'sources') {
      const status = root.querySelector('[data-export-status="sources"]');
      if (status) status.textContent = message;
    }
    else shell.setExportStatus(message);
  };
  function downloadFile(file) {
    const view = root.ownerDocument.defaultView;
    let objectUrl = null;
    let timer = null;
    let link = null;
    try {
      const blob = new view.Blob([file.body], { type: file.mime });
      objectUrl = view.URL.createObjectURL(blob);
      activeDownloadUrls.add(objectUrl);
      link = root.ownerDocument.createElement('a');
      link.href = objectUrl;
      link.download = file.filename;
      link.hidden = true;
      root.append(link);
      link.click();
      timer = view.setTimeout(() => {
        downloadTimers.delete(timer);
        if (activeDownloadUrls.delete(objectUrl)) {
          try { view.URL.revokeObjectURL(objectUrl); } catch {}
        }
      }, 1000);
      downloadTimers.add(timer);
    } catch (error) {
      if (timer !== null) {
        try { view.clearTimeout(timer); } catch {}
        downloadTimers.delete(timer);
      }
      if (objectUrl && activeDownloadUrls.delete(objectUrl)) {
        try { view.URL.revokeObjectURL(objectUrl); } catch {}
      }
      throw error;
    } finally {
      link?.remove();
    }
  }
  const onExport = (event) => {
    const button = event.target.closest('button[data-export-kind][data-export-format]');
    if (!button) return;
    const kind = button.dataset.exportKind;
    const format = button.dataset.exportFormat;
    const state = store.getState();
    const filterResult = filterPermits(permits.records, state.permitFilter);
    let label = 'Download';
    let successText;
    let result;
    try {
      const exportedAt = new Date().toISOString();
      if (kind === 'permits' && ['csv', 'geojson'].includes(format)) {
        label = format === 'csv' ? 'Permit CSV' : 'Permit GeoJSON';
        if (!permitsAvailable) throw new Error('Permit source is unavailable.');
        if (!filterResult.ok) throw new Error(filterResult.error);
        result = createPermitExport(permits.records, state.permitFilter, {
          format, latestDate: permits.latestDate, exportedAt,
        });
        successText = result?.count
          ? `Downloaded ${result.count.toLocaleString('en-US')} filtered permit ${result.count === 1 ? 'record' : 'records'} as ${format.toUpperCase()}.`
          : `Downloaded a valid zero-row ${format.toUpperCase()} export.`;
      } else if (kind === 'permit-activity' && format === 'csv') {
        label = 'Monthly permit activity CSV';
        if (!permitsAvailable) throw new Error('Permit activity source is unavailable.');
        if (!filterResult.ok) throw new Error(filterResult.error);
        result = createPermitActivityCsv(permits.records, state.permitFilter, {
          available: permitsAvailable, sourceRange: permitSourceRange, latestDate: permits.latestDate, exportedAt,
        });
        const monthCount = result?.monthCount ?? 0;
        const recordCount = result?.count ?? 0;
        successText = `Downloaded monthly permit activity CSV: ${monthCount.toLocaleString('en-US')} ${monthCount === 1 ? 'month' : 'months'} and ` +
          `${recordCount.toLocaleString('en-US')} matching permit ${recordCount === 1 ? 'record' : 'records'}.`;
      } else if (kind === 'permit-ward' && format === 'csv') {
        label = 'Permit ward CSV';
        if (!permitsAvailable) throw new Error('Permit source is unavailable.');
        result = createPermitWardCsv(permits.records, state.permitFilter, { available: permitsAvailable, exportedAt });
        successText = `Downloaded ${result?.count?.toLocaleString('en-US') ?? 0} filtered permit records by ward as CSV.`;
      } else if (kind === 'analytics' && format === 'csv') {
        label = 'Analytics CSV';
        result = createAnalyticsCsv(analytics.getExportData(), { exportedAt });
        successText = `Downloaded ${result?.count?.toLocaleString('en-US') ?? 0} analytics rows as CSV.`;
      } else if (kind === 'abatement-register' && format === 'csv') {
        label = 'Tax abatement ordinance register CSV';
        result = createAbatementRegisterCsv(currentAbatementRegister, { exportedAt });
        successText = `Downloaded ${result?.count?.toLocaleString('en-US') ?? 0} tax abatement ordinances as CSV.`;
      } else if (kind === 'abatement-summary' && format === 'csv') {
        label = 'Tax abatement summary CSV';
        result = createAbatementSummaryCsv(currentAbatementRegister, { exportedAt });
        successText = `Downloaded ${result?.count?.toLocaleString('en-US') ?? 0} tax abatement summary rows as CSV.`;
      } else if (kind === 'abatement-projects' && format === 'csv') {
        label = 'Tax abatement project table CSV';
        result = createAbatementProjectsCsv(projectTable?.visibleRows() ?? [], { exportedAt, view: projectTable?.describeView() ?? '' });
        successText = `Downloaded ${result?.count?.toLocaleString('en-US') ?? 0} projects as shown in the table as CSV.`;
      } else if (kind === 'housing-sites' && format === 'csv') {
        label = 'Housing tracker source points CSV';
        if (!housingSitesAvailable) throw new Error('Housing tracker site source is unavailable.');
        result = createHousingSitesCsv(housingSites.records, { available: housingSitesAvailable, exportedAt });
        successText = `Downloaded ${result?.count?.toLocaleString('en-US') ?? 0} housing tracker source points as CSV.`;
      } else if (kind === 'municipal-acs' && format === 'csv') {
        label = 'Municipal ACS CSV';
        if (municipalAcsView.status !== 'loaded') throw new Error('Municipal ACS source is unavailable.');
        result = createMunicipalAcsCsv(municipalAcsView.profile, { available: true, exportedAt });
        successText = `Downloaded ${result?.count?.toLocaleString('en-US') ?? 0} municipal ACS profiles as CSV.`;
      } else if (kind === 'sources' && format === 'csv') {
        label = 'Source inventory CSV';
        result = createSourceInventoryCsv(sourceInventory, { exportedAt });
        successText = `Downloaded ${result?.count?.toLocaleString('en-US') ?? 0} source inventory rows as CSV.`;
      } else {
        throw new Error('This download format is not available.');
      }
      if (!result?.ok) throw new Error(result?.error ?? 'The requested CSV could not be prepared.');
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'The requested download could not be prepared.';
      setDownloadStatus(kind, `${label} unavailable: ${reason}`);
      return;
    }

    try { downloadFile(result); }
    catch {
      setDownloadStatus(kind, `${label} download failed. Please try again.`);
      return;
    }
    setDownloadStatus(kind, successText);
  };
  let copyRequestSequence = 0;
  const onCopyViewLink = async () => {
    const request = ++copyRequestSequence;
    const link = viewHistory.getLink();
    shell.setViewLink(link.url);
    currentViewIssues = [...link.issues];
    renderViewIssues();
    try {
      const writeText = appWindow.navigator?.clipboard?.writeText;
      if (typeof writeText !== 'function') throw new Error('Clipboard access is unavailable.');
      await writeText.call(appWindow.navigator.clipboard, link.url);
      if (destroyed || request !== copyRequestSequence) return;
      shell.setCopyStatus('View link copied, with any screened site and model inputs. Imported files, search text, and selection are not included.');
    } catch {
      if (destroyed || request !== copyRequestSequence) return;
      shell.showViewLinkFallback(link.url, 'Clipboard access was unavailable. The address is selected so you can copy it manually.');
    }
  };
  const loadSearchable = () => { void need('permits'); void need('housing'); };
  searchInput?.addEventListener('focus', loadSearchable);
  searchInput?.addEventListener('input', loadSearchable);
  searchInput?.addEventListener('input', onSearch);
  root.querySelector('[data-search-results]')?.addEventListener('click', onSearchResult);
  root.addEventListener('click', onSelectNearby);
  root.addEventListener('click', onExport);
  root.querySelector('[data-copy-view-link]')?.addEventListener('click', onCopyViewLink);

  return {
    store,
    getRegistry: () => new Map(registry),
    /** Opens what a link on the overview page names, once the tools are ready. */
    async open({ section, policy = null, address = null } = {}) {
      if (policy) return desk?.openPolicy(policy);
      if (section === 'policy') return desk?.openPolicy('towns');
      if (address) return desk?.checkAddress(address);
    },
    async loadBuildings() { return loadBuildings(); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      focusRequestSequence += 1;
      viewRestoreSequence += 1;
      activeViewRestore = 0;
      copyRequestSequence += 1;
      unsubscribe();
      unbindMapSelection();
      unbindImports();
      searchInput?.removeEventListener('focus', loadSearchable);
      searchInput?.removeEventListener('input', loadSearchable);
      searchInput?.removeEventListener('input', onSearch);
      root.querySelector('[data-search-results]')?.removeEventListener('click', onSearchResult);
      root.removeEventListener('click', onSelectNearby);
      root.removeEventListener('click', onExport);
      root.querySelector('[data-copy-view-link]')?.removeEventListener('click', onCopyViewLink);
      viewHistory.destroy();
      sourcePanel.destroy();
      municipalAcsProfile.destroy();
      abatementSummary?.destroy();
      projectTable?.destroy();
      desk?.destroy();
      permitActivity.destroy();
      stopIsometric();
      for (const timer of downloadTimers) root.ownerDocument.defaultView.clearTimeout(timer);
      downloadTimers.clear();
      for (const url of activeDownloadUrls) root.ownerDocument.defaultView.URL.revokeObjectURL(url);
      activeDownloadUrls.clear();
      housingView?.destroy();
      analytics?.destroy(); catalog.destroy(); permitView.destroy(); zones.destroy(); mapView.destroy(); shell.destroy();
    },
  };
}
