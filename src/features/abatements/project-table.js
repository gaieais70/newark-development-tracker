// Sortable, filterable table of every mapped tax abatement project, shown over the map column.
// Rows come from projectRows(register). Selecting a project uses the shared `data-select-record` action, and the
// CSV button uses the shared `data-export-kind` action, so main.js owns selection, map focus, and downloads.

import { AFFORDABLE_NOTE } from './summary.js';

const WARDS = ['North', 'South', 'East', 'West', 'Central'];
const count = (value) => (value == null ? '' : new Intl.NumberFormat('en-US').format(value));
const percent = (value) => (value == null ? '' : `${Math.round(value * 100)}%`);
const yesNo = (value) => (value == null ? '' : value ? 'Yes' : 'No');
const AFFORDABILITY_LABEL = { mentioned: 'Named, no count', 'not-mentioned': 'Not in title', 'title-not-retrieved': 'Title not retrieved', 'not-read': 'Not read' };

export const PROJECT_COLUMNS = [
  { key: 'name', label: 'Project', type: 'text' },
  { key: 'ward', label: 'Ward', type: 'text' },
  { key: 'type', label: 'Type', type: 'text' },
  { key: 'latestAdopted', label: 'Latest ordinance', type: 'text' },
  { key: 'termYears', label: 'Term (yr)', type: 'number' },
  { key: 'units', label: 'Units', type: 'number' },
  { key: 'affordableUnits', label: 'Affordable', type: 'number' },
  { key: 'affordableShare', label: 'Affordable %', type: 'number' },
  { key: 'inOpportunityZone', label: 'Opportunity Zone', type: 'flag' },
  { key: 'inUez', label: 'UEZ', type: 'flag' },
  { key: 'ordinances', label: 'Ordinances', type: 'number' },
];
const COLUMN = Object.fromEntries(PROJECT_COLUMNS.map((column) => [column.key, column]));

/** Stable sort; missing values always sort last whatever the direction. */
export function sortProjectRows(rows, key, direction = 'asc') {
  const column = COLUMN[key];
  if (!column) return [...rows];
  const sign = direction === 'desc' ? -1 : 1;
  const value = (row) => (column.type === 'flag' ? (row[key] == null ? null : Number(row[key])) : row[key]);
  return rows.map((row, index) => ({ row, index })).sort((a, b) => {
    const left = value(a.row);
    const right = value(b.row);
    const leftMissing = left == null || left === '';
    const rightMissing = right == null || right === '';
    if (leftMissing || rightMissing) return leftMissing === rightMissing ? a.index - b.index : leftMissing ? 1 : -1;
    const order = column.type === 'text' ? String(left).localeCompare(String(right), 'en', { numeric: true, sensitivity: 'base' }) : left - right;
    return order * sign || a.index - b.index;
  }).map(({ row }) => row);
}

/** Applies the table filters: free text, ward, project type, affordability reading, incentive zone. */
export function filterProjectRows(rows, { text = '', ward = 'all', type = 'all', affordability = 'all', zone = 'all' } = {}) {
  const query = String(text).trim().toLowerCase();
  return rows.filter((row) => {
    if (query && ![row.name, row.address, row.developer, row.latestOrdinance, row.projectId]
      .some((field) => String(field ?? '').toLowerCase().includes(query))) return false;
    if (ward !== 'all' && (row.ward ?? 'Not stated') !== ward) return false;
    if (type !== 'all' && (row.type ?? 'Not stated') !== type) return false;
    if (affordability === 'stated' && row.affordableUnits == null) return false;
    if (affordability === 'unstated' && row.affordableUnits != null) return false;
    if (zone === 'oz' && !row.inOpportunityZone) return false;
    if (zone === 'uez' && !row.inUez) return false;
    if (zone === 'both' && !(row.inOpportunityZone && row.inUez)) return false;
    if (zone === 'neither' && (row.inOpportunityZone !== false || row.inUez !== false)) return false;
    return true;
  });
}

function el(document, tag, text = null, attributes = {}) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = String(text);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

function select(document, label, name, options) {
  const wrap = el(document, 'label', null, { class: 'project-table__filter' });
  const control = el(document, 'select', null, { 'data-project-filter': name });
  for (const [value, text] of options) control.append(el(document, 'option', text, { value }));
  wrap.append(el(document, 'span', label), control);
  return { wrap, control };
}

export function mountProjectTable(container) {
  const document = container.ownerDocument;
  const section = el(document, 'section', null, { class: 'project-table', 'data-project-table': '', 'aria-labelledby': 'project-table-title', tabindex: '-1' });
  section.hidden = true;
  const header = el(document, 'div', null, { class: 'project-table__header' });
  const heading = el(document, 'h2', 'Tax abatement projects', { id: 'project-table-title' });
  const summary = el(document, 'p', '', { class: 'project-table__count', role: 'status', 'aria-live': 'polite', 'data-project-table-count': '' });
  const closeButton = el(document, 'button', 'Close table', { type: 'button', class: 'project-table__close', 'data-close-project-table': '' });
  header.append(heading, summary, closeButton);

  const filters = el(document, 'div', null, { class: 'project-table__filters' });
  const textWrap = el(document, 'label', null, { class: 'project-table__filter project-table__filter--text' });
  const textInput = el(document, 'input', null, { type: 'search', 'data-project-filter': 'text', placeholder: 'Name, address, developer, or file number' });
  textWrap.append(el(document, 'span', 'Find'), textInput);
  const ward = select(document, 'Ward', 'ward', [['all', 'All wards'], ...WARDS.map((name) => [name, name]), ['Not stated', 'Not stated']]);
  const type = select(document, 'Type', 'type', [['all', 'All types']]);
  const affordability = select(document, 'Affordable units', 'affordability', [['all', 'Any'], ['stated', 'Count stated'], ['unstated', 'No count in title']]);
  const zone = select(document, 'Incentive zone', 'zone', [['all', 'Any'], ['oz', 'Opportunity Zone tract'], ['uez', 'UEZ'], ['both', 'Both'], ['neither', 'Neither']]);
  filters.append(textWrap, ward.wrap, type.wrap, affordability.wrap, zone.wrap);

  const scroll = el(document, 'div', null, { class: 'project-table__scroll', tabindex: '0', role: 'region', 'aria-label': 'Tax abatement project rows' });
  const table = el(document, 'table', null, { class: 'project-table__table' });
  const headRow = el(document, 'tr');
  const sortButtons = new Map();
  for (const column of PROJECT_COLUMNS) {
    const th = el(document, 'th', null, { scope: 'col', 'data-column': column.key });
    const button = el(document, 'button', column.label, { type: 'button', 'data-sort-column': column.key });
    th.append(button);
    headRow.append(th);
    sortButtons.set(column.key, th);
  }
  const thead = el(document, 'thead');
  thead.append(headRow);
  const tbody = el(document, 'tbody');
  table.append(thead, tbody);
  scroll.append(table);

  const footer = el(document, 'div', null, { class: 'project-table__footer' });
  const exportButton = el(document, 'button', 'Download these rows as CSV', { type: 'button', 'data-export-kind': 'abatement-projects', 'data-export-format': 'csv' });
  const exportStatus = el(document, 'p', null, { class: 'analytics-export-status', role: 'status', 'aria-live': 'polite', 'data-export-status': 'abatement-projects' });
  const note = el(document, 'p', `Units are proposed totals stated in the ordinance title. ${AFFORDABLE_NOTE} Select a project to show it on the map.`, { class: 'project-table__note' });
  footer.append(exportButton, exportStatus, note);
  section.append(header, filters, scroll, footer);
  container.append(section);

  let allRows = [];
  let shown = [];
  let sort = { key: 'latestAdopted', direction: 'desc' };
  let opener = null;

  const filterState = () => ({ text: textInput.value, ward: ward.control.value, type: type.control.value,
    affordability: affordability.control.value, zone: zone.control.value });

  function describe() {
    const state = filterState();
    const parts = [];
    if (state.text.trim()) parts.push(`text "${state.text.trim()}"`);
    for (const [name, control] of [['ward', ward.control], ['type', type.control], ['affordable units', affordability.control], ['zone', zone.control]]) {
      if (control.value !== 'all') parts.push(`${name} ${control.selectedOptions[0]?.textContent ?? control.value}`);
    }
    return `${parts.length ? `Filtered by ${parts.join(', ')}` : 'All projects'}; sorted by ${COLUMN[sort.key].label} ${sort.direction === 'asc' ? 'ascending' : 'descending'}`;
  }

  function cell(row, column) {
    const td = el(document, 'td', null, { 'data-column': column.key });
    if (column.key === 'name') {
      const th = el(document, 'th', null, { scope: 'row', 'data-column': 'name' });
      th.append(el(document, 'button', row.name ?? row.projectId, { type: 'button', 'data-select-record': row.id, class: 'project-table__select' }));
      if (row.address) th.append(el(document, 'span', row.address, { class: 'project-table__address' }));
      return th;
    }
    if (column.key === 'latestAdopted') td.textContent = [row.latestAdopted, row.latestOrdinance].filter(Boolean).join(' · ');
    else if (column.key === 'affordableUnits') {
      if (row.affordableUnits != null) {
        td.textContent = count(row.affordableUnits);
        if (row.affordablePhrase) td.title = `Ordinance title: ${row.affordablePhrase}`;
      } else {
        td.append(el(document, 'span', AFFORDABILITY_LABEL[row.affordability] ?? '', { class: 'project-table__muted' }));
      }
    } else if (column.key === 'affordableShare') td.textContent = percent(row.affordableShare);
    else if (column.type === 'flag') td.textContent = yesNo(row[column.key]);
    else if (column.type === 'number') td.textContent = count(row[column.key]);
    else td.textContent = row[column.key] ?? '';
    return td;
  }

  function update() {
    shown = sortProjectRows(filterProjectRows(allRows, filterState()), sort.key, sort.direction);
    tbody.replaceChildren(...shown.map((row) => {
      const tr = el(document, 'tr', null, { 'data-project-row': row.projectId });
      for (const column of PROJECT_COLUMNS) tr.append(cell(row, column));
      return tr;
    }));
    if (!shown.length) {
      const tr = el(document, 'tr');
      tr.append(el(document, 'td', 'No projects match these filters.', { colspan: String(PROJECT_COLUMNS.length), class: 'project-table__empty' }));
      tbody.append(tr);
    }
    for (const [key, th] of sortButtons) th.setAttribute('aria-sort', key === sort.key ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none');
    const units = shown.reduce((sum, row) => sum + (row.units ?? 0), 0);
    const affordable = shown.reduce((sum, row) => sum + (row.affordableUnits ?? 0), 0);
    summary.textContent = `${count(shown.length)} of ${count(allRows.length)} projects · ${count(units)} proposed units stated · ${count(affordable)} affordable units stated`;
    exportButton.disabled = !shown.length;
  }

  const onHeaderClick = (event) => {
    const button = event.target.closest('button[data-sort-column]');
    if (!button) return;
    const key = button.dataset.sortColumn;
    sort = sort.key === key
      ? { key, direction: sort.direction === 'asc' ? 'desc' : 'asc' }
      : { key, direction: COLUMN[key].type === 'text' && key !== 'latestAdopted' ? 'asc' : 'desc' };
    update();
  };
  const close = () => {
    if (section.hidden) return;
    section.hidden = true;
    if (opener?.isConnected) opener.focus();
    opener = null;
  };
  const onBodyClick = (event) => { if (event.target.closest('button[data-select-record]')) close(); };
  const onKeydown = (event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } };
  thead.addEventListener('click', onHeaderClick);
  tbody.addEventListener('click', onBodyClick);
  section.addEventListener('keydown', onKeydown);
  closeButton.addEventListener('click', close);
  textInput.addEventListener('input', update);
  for (const control of [ward.control, type.control, affordability.control, zone.control]) control.addEventListener('change', update);

  return {
    render(rows) {
      allRows = Array.isArray(rows) ? rows : [];
      const types = [...new Set(allRows.map((row) => row.type ?? 'Not stated'))].sort((a, b) => (a === 'Not stated') - (b === 'Not stated') || a.localeCompare(b));
      const current = type.control.value;
      type.control.replaceChildren(el(document, 'option', 'All types', { value: 'all' }), ...types.map((name) => el(document, 'option', name, { value: name })));
      type.control.value = types.includes(current) ? current : 'all';
      update();
    },
    open(from = null) {
      opener = from ?? document.activeElement;
      section.hidden = false;
      textInput.focus();
    },
    close,
    isOpen: () => !section.hidden,
    visibleRows: () => [...shown],
    describeView: describe,
    setExportStatus(message) { exportStatus.textContent = message; },
    destroy() {
      thead.removeEventListener('click', onHeaderClick);
      tbody.removeEventListener('click', onBodyClick);
      section.removeEventListener('keydown', onKeydown);
      closeButton.removeEventListener('click', close);
      textInput.removeEventListener('input', update);
      for (const control of [ward.control, type.control, affordability.control, zone.control]) control.removeEventListener('change', update);
      section.remove();
    },
  };
}
