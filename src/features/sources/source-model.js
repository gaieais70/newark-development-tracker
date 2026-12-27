import rawManifest from '../../../data/manifests/source-snapshot.json' with { type: 'json' };
import officialManifest from '../../../data/manifests/official-boundary-source.json' with { type: 'json' };
import housingManifest from '../../../data/manifests/city-housing-sites-source.json' with { type: 'json' };
import municipalAcsManifest from '../../../data/manifests/municipal-acs-source.json' with { type: 'json' };
import verifiedManifest from '../../../data/manifests/verified-catalogs-source.json' with { type: 'json' };
import permitsManifest from '../../../data/manifests/permits-source.json' with { type: 'json' };
import regionalManifest from '../../../data/manifests/regional-source.json' with { type: 'json' };
import policyManifest from '../../../data/manifests/policy-source.json' with { type: 'json' };

const RUNTIME_STATUSES = new Set(['loaded', 'not-yet-loaded', 'loading', 'unavailable']);
const SUMMARY_STATUSES = ['loaded', 'not-yet-loaded', 'loading', 'unavailable', 'not-supplied', 'imported-this-session'];

const RAW_SCOPE = {
  'boundary.json': 'Supplied Newark boundary fallback; source URL and vintage are unknown.',
  'buildings.json': 'Building footprints; publisher, vintage, height units, and height derivation are unverified.',
  'census_data.json': 'Essex County census tracts and tract/year estimates; these are not Newark totals.',
  'oz-fallback.json': 'Opportunity Zone fallback polygons; publisher, source URL, and vintage are unknown.',
  'permits.json': 'Newark construction permits issued since 2022, open and completed, that match a mapped parcel.',
  'tracts.geojson': 'Essex County census tract polygons; they are not a Newark boundary and no vintage crosswalk is supplied.',
  'uez.json': 'Supplied Newark UEZ polygon; publisher, source URL, and vintage are unknown.',
  'zillow_rent.json': 'Supplied monthly rent-index series; geography and units unverified.',
};
const RAW_LABELS = {
  'boundary.json': 'Newark boundary fallback',
  'buildings.json': 'Building footprints',
  'census_data.json': 'Census tract estimates',
  'oz-fallback.json': 'Opportunity Zone fallback',
  'permits.json': 'Building permits',
  'tracts.geojson': 'Census tract polygons',
  'uez.json': 'Urban Enterprise Zone',
  'zillow_rent.json': 'Monthly rent index',
};
const CATALOGS = [
  { key: 'projects', label: 'Imported project catalog', scope: 'Session imports only; bundled ordinance projects are listed separately.' },
  { key: 'vacancies', label: 'Vacant-site catalog', scope: 'No bundled vacant-site catalog is supplied.' },
  { key: 'pilot', label: 'Imported PILOT parcel catalog', scope: 'Session imports only; bundled ordinance parcel outlines are listed separately.' },
  { key: 'pilotAgreements', importKey: 'pilot-agreements', label: 'Imported PILOT agreement catalog', scope: 'Session imports only; bundled ordinance agreements are listed separately.' },
  { key: 'municipalities', label: 'Local municipality catalog', scope: 'No bundled municipality boundaries beyond Newark and Harrison are supplied.' },
];

function safeSourceUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function safeDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

function runtimeStatus(outcomes, key) {
  const status = outcomes?.[key]?.status;
  if (status == null) return 'not-yet-loaded';
  return RUNTIME_STATUSES.has(status) ? status : 'unavailable';
}

function appendOutcomeNote(note, outcome, status) {
  const parts = [note];
  if (status === 'unavailable' && outcome?.note) parts.push(outcome.note);
  else if (outcome?.note) parts.push(outcome.note);
  const min = safeDate(outcome?.dateMin);
  const max = safeDate(outcome?.dateMax);
  if (min || max) parts.push(`Observed record-date range: ${min ?? 'not available'} to ${max ?? 'not available'}.`);
  return parts.filter((part) => typeof part === 'string' && part.length).join(' ');
}

function permitsRow(outcomes) {
  const key = 'permits.json';
  const outcome = outcomes?.[key];
  const status = runtimeStatus(outcomes, key);
  const issueCount = safeCount(outcome?.issueCount);
  const notes = [
    `License: ${permitsManifest.license}. ${permitsManifest.unlocated_count.toLocaleString('en-US')} of ${permitsManifest.source_record_count.toLocaleString('en-US')} permits match no parcel and are left out.`,
    ...permitsManifest.limits,
    `Map points and addresses: ${permitsManifest.location_source.publisher}.`,
    permitsManifest.ward_note,
  ];
  if (issueCount) notes.push(`${issueCount} validation or normalization notices were reported.`);
  return {
    key,
    label: RAW_LABELS[key],
    status,
    count: status === 'loaded' ? safeCount(outcome?.count) : null,
    scope: RAW_SCOPE[key],
    publisher: permitsManifest.publisher,
    vintage: permitsManifest.received_through,
    retrievedOn: permitsManifest.retrieved_at.slice(0, 10),
    integrityCapturedOn: null,
    sha256: permitsManifest.sha256,
    sourceUrl: safeSourceUrl(permitsManifest.source_url),
    note: appendOutcomeNote(notes.join(' '), outcome, status),
  };
}

function rawRows(outcomes) {
  return rawManifest.datasets.map((dataset) => {
    const key = dataset.file.split('/').at(-1);
    if (key === 'permits.json') return permitsRow(outcomes);
    const outcome = outcomes?.[key];
    const status = runtimeStatus(outcomes, key);
    const count = status === 'loaded' ? safeCount(outcome?.count) : null;
    const issueCount = safeCount(outcome?.issueCount);
    const noteParts = [
      RAW_SCOPE[key] ?? 'Supplied snapshot; source metadata is unknown.',
      'Publisher and source vintage were not supplied.',
    ];
    if (issueCount != null && issueCount > 0) noteParts.push(`${issueCount} validation or normalization notices were reported.`);
    const note = appendOutcomeNote(noteParts.join(' '), outcome, status);
    return {
      key,
      label: RAW_LABELS[key] ?? key,
      status,
      count,
      scope: RAW_SCOPE[key] ?? 'Supplied snapshot; source scope is not documented.',
      publisher: null,
      vintage: null,
      retrievedOn: null,
      integrityCapturedOn: rawManifest.captured_on,
      sha256: dataset.sha256,
      sourceUrl: null,
      note,
    };
  });
}

function officialRow(outcomes) {
  const outcome = outcomes?.official;
  const status = runtimeStatus(outcomes, 'official');
  const count = status === 'loaded' ? safeCount(outcome?.count) : null;
  const issueCount = safeCount(outcome?.issueCount);
  const ids = Array.isArray(officialManifest.expected_geoids) ? officialManifest.expected_geoids.join(', ') : null;
  const scope = `Newark and Harrison county-subdivision outlines${ids ? ` (GEOIDs ${ids})` : ''}; statistical geography, not a legal land description.`;
  const notes = [officialManifest.license_note];
  if (issueCount != null && issueCount > 0) notes.push(`${issueCount} validation or normalization notices were reported.`);
  return {
    key: 'official',
    label: 'Official Census municipality outlines',
    status,
    count,
    scope,
    publisher: officialManifest.publisher ?? null,
    vintage: officialManifest.vintage ?? null,
    retrievedOn: officialManifest.retrieved_on ?? null,
    integrityCapturedOn: null,
    sha256: officialManifest.sha256 ?? null,
    sourceUrl: safeSourceUrl(officialManifest.source_url),
    note: appendOutcomeNote(notes.filter(Boolean).join(' '), outcome, status),
  };
}

function housingSiteRow(outcomes) {
  const outcome = outcomes?.housingSites;
  const status = runtimeStatus(outcomes, 'housingSites');
  const count = status === 'loaded' ? safeCount(outcome?.count) : null;
  const issueCount = safeCount(outcome?.issueCount);
  const sourceDate = typeof housingManifest.retrieved_at === 'string'
    ? safeDate(housingManifest.retrieved_at.slice(0, 10)) : null;
  const scope = housingManifest.source_semantics_note ??
    'Each source point is one housing tracker site record, not a verified project or current status.';
  const notes = [
    housingManifest.attribution_note ?? 'Underlying agency attribution was not supplied.',
    housingManifest.license_note ?? 'Reuse license was not supplied.',
    'Snapshot retrieved ' + (housingManifest.retrieved_at ?? 'on an unknown date') + '; source record vintage was not supplied.',
  ];
  if (issueCount != null && issueCount > 0) notes.push(String(issueCount) + ' validation or normalization notice' + (issueCount === 1 ? '' : 's') + ' reported.');
  return {
    key: 'housingSites',
    label: housingManifest.source_title ?? 'City-linked housing tracker sites',
    status,
    count,
    scope,
    publisher: housingManifest.publisher ?? null,
    vintage: housingManifest.record_vintage ?? null,
    retrievedOn: sourceDate,
    integrityCapturedOn: null,
    sha256: housingManifest.sha256 ?? null,
    sourceUrl: safeSourceUrl(housingManifest.city_tracker_url),
    note: appendOutcomeNote(notes.join(' '), outcome, status),
  };
}

function municipalAcsRow(outcomes) {
  const outcome = outcomes?.municipalAcs;
  const status = runtimeStatus(outcomes, 'municipalAcs');
  const count = status === 'loaded' ? safeCount(outcome?.count) : null;
  const retrievedOn = typeof municipalAcsManifest.retrieved_at === 'string'
    ? safeDate(municipalAcsManifest.retrieved_at.slice(0, 10)) : null;
  const limitations = Array.isArray(municipalAcsManifest.limitations) ? municipalAcsManifest.limitations : [];
  const note = [
    `2020-2024 ACS 5-year period; released ${municipalAcsManifest.releaseDate ?? 'date not supplied'}.`,
    'Integrity hash records the local snapshot bytes, not the source period; the separate 2026 municipal outlines are not joined to these estimates.',
    ...limitations,
    outcome?.note,
  ].filter((part) => typeof part === 'string' && part.length).join(' ');
  return {
    key: 'municipalAcs',
    label: 'Newark and Harrison ACS municipal reference',
    status,
    count,
    period: municipalAcsManifest.period ?? null,
    releaseDate: municipalAcsManifest.releaseDate ?? null,
    scope: '2020-2024 county-subdivision estimates for Newark and Harrison; estimate and 90% margin of error are shown separately.',
    publisher: municipalAcsManifest.publisher ?? null,
    vintage: null,
    retrievedOn,
    integrityCapturedOn: retrievedOn,
    sha256: municipalAcsManifest.snapshot?.sha256 ?? null,
    sourceUrl: 'https://www.census.gov/programs-surveys/acs/data/summary-file.html',
    note,
  };
}

const VERIFIED_ROW_KEYS = { projects: 'verifiedProjects', pilotAgreements: 'verifiedPilotAgreements', pilot: 'verifiedPilot' };

function verifiedCatalogRows(outcomes) {
  const outcome = outcomes?.verifiedCatalogs;
  const status = runtimeStatus(outcomes, 'verifiedCatalogs');
  return Object.entries(VERIFIED_ROW_KEYS).map(([fileKey, key]) => {
    const entry = verifiedManifest.files[fileKey];
    const [from, to] = entry.as_of_range ?? [];
    const note = [
      entry.record_note,
      `Record status dates ${safeDate(from) ?? 'not available'} to ${safeDate(to) ?? 'not available'}; verified against the source on ${verifiedManifest.verified_on}.`,
      verifiedManifest.license_note,
      status === 'unavailable' ? outcome?.note : null,
    ].filter((part) => typeof part === 'string' && part.length).join(' ');
    return {
      key,
      label: entry.label,
      status,
      count: status === 'loaded' ? safeCount(outcome?.counts?.[fileKey]) : null,
      scope: entry.scope,
      publisher: verifiedManifest.publisher ?? null,
      vintage: null,
      retrievedOn: safeDate(verifiedManifest.retrieved_on),
      integrityCapturedOn: safeDate(verifiedManifest.retrieved_on),
      sha256: entry.sha256 ?? null,
      sourceUrl: safeSourceUrl(verifiedManifest.source_url),
      note,
    };
  });
}

// Listed only when the app is configured to load the files.
function manifestRows(outcomes, group, manifest) {
  const outcome = outcomes?.[group];
  if (!outcome) return [];
  const status = runtimeStatus(outcomes, group);
  return Object.entries(manifest.files).map(([key, entry]) => ({
    key: `${group}-${key}`, label: entry.label, status, count: status === 'loaded' ? safeCount(outcome.counts?.[key]) : null,
    scope: entry.scope, publisher: entry.publisher, vintage: entry.vintage, retrievedOn: safeDate(manifest.captured_on),
    integrityCapturedOn: safeDate(manifest.captured_on), sha256: entry.sha256, sourceUrl: safeSourceUrl(entry.source_url),
    note: [entry.note, status === 'unavailable' ? outcome.note : null].filter(Boolean).join(' '),
  }));
}

function catalogRows(imports) {
  return CATALOGS.map((catalog) => {
    const records = Array.isArray(imports?.[catalog.key])
      ? imports[catalog.key]
      : Array.isArray(imports?.[catalog.importKey]) ? imports[catalog.importKey] : [];
    const imported = records.length > 0;
    return {
      key: catalog.importKey ?? catalog.key,
      label: catalog.label,
      status: imported ? 'imported-this-session' : 'not-supplied',
      count: records.length,
      scope: catalog.scope,
      publisher: null,
      vintage: null,
      retrievedOn: null,
      integrityCapturedOn: null,
      sha256: null,
      sourceUrl: null,
      note: imported
        ? 'Validated local records are stored in this tab session only; refresh clears them.'
        : 'No validated local records are currently supplied in this tab session.',
    };
  });
}

export function buildSourceInventory({ outcomes = {}, imports = {} } = {}) {
  const rows = [...rawRows(outcomes), officialRow(outcomes), housingSiteRow(outcomes), municipalAcsRow(outcomes),
    ...verifiedCatalogRows(outcomes), ...manifestRows(outcomes, 'regional', regionalManifest), ...manifestRows(outcomes, 'policy', policyManifest), ...catalogRows(imports)];
  const byStatus = Object.fromEntries(SUMMARY_STATUSES.map((status) => [status, 0]));
  for (const row of rows) byStatus[row.status] += 1;
  const issueCount = Object.keys(outcomes ?? {}).reduce((total, key) => total + (safeCount(outcomes[key]?.issueCount) ?? 0), 0);
  return { summary: { totalSources: rows.length, byStatus, issueCount }, rows };
}
