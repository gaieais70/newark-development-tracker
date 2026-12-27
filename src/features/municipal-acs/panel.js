const MUNICIPALITIES = [
  { geoId: '0600000US3401351000', fallbackName: 'Newark city, Essex County, New Jersey' },
  { geoId: '0600000US3401730210', fallbackName: 'Harrison town, Hudson County, New Jersey' },
];

const METRICS = [
  {
    id: 'B01003',
    label: 'Total population',
    detail: 'Universe: total population · people',
    format: 'count',
  },
  {
    id: 'B19013',
    label: 'Median household income in the past 12 months',
    detail: 'Universe: households · annual USD, 2024 inflation-adjusted',
    format: 'currency',
  },
  {
    id: 'B25064',
    label: 'Median gross rent',
    detail: 'Universe: renter-occupied housing units paying cash rent · monthly USD, including estimated utilities and fuels',
    format: 'currency',
  },
];

const CENSUS_LINKS = [
  ['ACS 5-year Summary File', 'https://www.census.gov/programs-surveys/acs/data/summary-file.html'],
  ['2024 ACS release information', 'https://www.census.gov/programs-surveys/acs/news/data-releases/2024/release.html'],
  ['ACS 90% margin of error methodology', 'https://www.census.gov/programs-surveys/acs/methodology/sample-size-and-data-quality/sample-size-definitions.html'],
  ['ACS gross rent definition', 'https://www.census.gov/programs-surveys/acs/technical-documentation/user-notes/2025-06.html'],
];

const documentFor = (container) => container.ownerDocument;

function el(document, tag, text = null, attributes = {}) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = String(text);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

function formatValue(value, format) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Unavailable';
  return format === 'currency'
    ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value)
    : new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value);
}

function profileRows(profile) {
  if (!Array.isArray(profile?.rows) || profile.period !== '2020-2024' || profile.releaseDate !== '2026-01-29') return null;
  const byId = new Map(profile.rows.map((row) => [row?.geoId, row]));
  if (profile.rows.length !== 2 || MUNICIPALITIES.some(({ geoId }) => !byId.has(geoId))) return null;
  return byId;
}

function signatureOf({ profile, status, note }) {
  try {
    return JSON.stringify({ profile, status, note });
  } catch {
    return null;
  }
}

function normalizeInput(next) {
  if (!next || typeof next !== 'object' || Array.isArray(next)) return { profile: null, status: 'unavailable', note: '' };
  return {
    profile: next.profile ?? null,
    status: typeof next.status === 'string' ? next.status : 'unavailable',
    note: typeof next.note === 'string' ? next.note : '',
  };
}

function buildTable(document, profile, byId) {
  const table = el(document, 'table', null, { class: 'municipal-acs__table' });
  const caption = el(document, 'caption', '2020–2024 ACS 5-year county-subdivision estimates; each estimate is shown with its 90% margin of error.');
  const thead = el(document, 'thead');
  const headerRow = el(document, 'tr');
  headerRow.append(el(document, 'th', 'Metric', { scope: 'col' }));
  for (const municipality of MUNICIPALITIES) {
    const row = byId.get(municipality.geoId);
    headerRow.append(el(document, 'th', row?.name ?? municipality.fallbackName, { scope: 'col' }));
  }
  thead.append(headerRow);

  const tbody = el(document, 'tbody');
  for (const metric of METRICS) {
    const row = el(document, 'tr', null, { 'data-metric-row': metric.id });
    const label = el(document, 'th', null, { scope: 'row' });
    label.append(el(document, 'span', metric.label, { class: 'municipal-acs__metric-label' }));
    label.append(el(document, 'span', metric.detail, { class: 'municipal-acs__metric-detail' }));
    row.append(label);
    for (const municipality of MUNICIPALITIES) {
      const metricData = byId.get(municipality.geoId)?.metrics?.[metric.id] ?? {};
      const cell = el(document, 'td');
      const estimate = formatValue(metricData.estimate, metric.format);
      const moe = formatValue(metricData.moe, metric.format);
      cell.append(el(document, 'span', estimate, { class: 'municipal-acs__estimate', 'data-estimate': '' }));
      cell.append(el(document, 'span', `± ${moe}`, { class: 'municipal-acs__moe', 'data-moe': '' }));
      row.append(cell);
    }
    tbody.append(row);
  }
  table.append(caption, thead, tbody);
  return table;
}

function buildContent(document, input) {
  const section = el(document, 'section', null, { 'data-municipal-acs': '', class: 'municipal-acs' });
  section.append(el(document, 'h3', '2020–2024 ACS 5-year municipal reference'));
  section.append(el(document, 'p', 'U.S. Census Bureau county-subdivision estimates released January 29, 2026. This period estimate is not a current count and is separate from the supplied tract rows and 2026 municipal outlines; no tract comparison or map join is made. Side-by-side values do not imply statistical significance between municipalities.', { class: 'municipal-acs__note' }));

  const byId = input.status === 'loaded' ? profileRows(input.profile) : null;
  if (!byId) {
    const message = input.status === 'loading'
      ? 'Loading municipal ACS profile.'
      : input.status === 'not-yet-loaded'
        ? 'Municipal ACS profile has not loaded yet.'
        : 'Municipal ACS profile unavailable.';
    section.append(el(document, 'p', message, { class: 'municipal-acs__unavailable', role: 'status' }));
  } else {
    const scroll = el(document, 'div', null, {
      class: 'municipal-acs__scroll',
      role: 'region',
      'aria-label': 'Scrollable Newark and Harrison ACS estimates table',
      tabindex: '0',
    });
    scroll.style.overflowX = 'auto';
    scroll.style.maxWidth = '100%';
    const table = buildTable(document, input.profile, byId);
    table.style.minWidth = '34rem';
    scroll.append(table);
    section.append(scroll);
    section.append(el(document, 'p', 'Margins of error are at the 90% confidence level. Missing ACS estimates or margins are shown as Unavailable; they are not zero.', { class: 'municipal-acs__note' }));
    const exportRow = el(document, 'div', null, { class: 'export-actions', 'aria-label': 'Export municipal ACS estimates' });
    exportRow.append(el(document, 'button', 'Download ACS CSV', {
      type: 'button', 'data-export-kind': 'municipal-acs', 'data-export-format': 'csv',
    }));
    exportRow.append(el(document, 'p', '', {
      class: 'control-note', 'data-export-status': 'municipal-acs', role: 'status', 'aria-live': 'polite',
    }));
    section.append(exportRow);
  }
  if (input.note) section.append(el(document, 'p', input.note, { class: 'municipal-acs__detail' }));

  const links = el(document, 'ul', null, { class: 'municipal-acs__sources', 'aria-label': 'Official Census sources' });
  for (const [label, href] of CENSUS_LINKS) {
    const item = el(document, 'li');
    const link = el(document, 'a', label, { href, rel: 'noopener noreferrer' });
    item.append(link);
    links.append(item);
  }
  section.append(links);
  return section;
}

export function mountMunicipalAcsProfile(container, initial = {}) {
  const document = documentFor(container);
  const root = el(document, 'div', null, { 'data-municipal-acs-host': '' });
  container.append(root);
  let lastSignature = null;

  function render(next = {}) {
    const input = normalizeInput(next);
    const signature = signatureOf(input);
    if (signature != null && signature === lastSignature) return;
    root.replaceChildren(buildContent(document, input));
    lastSignature = signature;
  }

  render(initial);
  return {
    render,
    destroy() {
      root.remove();
      lastSignature = null;
    },
  };
}
