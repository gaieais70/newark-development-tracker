import { el, money, number, sourceLink, statusLabel } from './dom.js';
import { factList, setAsideText } from './screen-view.js';

/** Stable sort; missing values always sort last. */
export function sortRows(rows, value, direction) {
  const sign = direction === 'desc' ? -1 : 1;
  return rows.map((row, index) => ({ row, index, value: value(row) })).sort((a, b) => {
    if (a.value == null || b.value == null) return (a.value == null) - (b.value == null) || a.index - b.index;
    return (typeof a.value === 'number' ? a.value - b.value : String(a.value).localeCompare(String(b.value))) * sign || a.index - b.index;
  }).map(({ row }) => row);
}

export function sortableTable(document, { caption, columns, initial, direction = 'asc' }) {
  let state = { key: initial, direction };
  let rows = [];
  const body = el(document, 'tbody');
  const heads = columns.map((column) => el(document, 'th', null, { scope: 'col', 'data-align': column.numeric ? 'end' : null }, [el(document, 'button', column.label, { type: 'button', 'data-desk-sort': column.key })]));
  const node = el(document, 'table', null, { class: 'desk-table desk-table--data' }, [el(document, 'caption', caption), el(document, 'thead', null, {}, [el(document, 'tr', null, {}, heads)]), body]);
  const draw = () => {
    const active = columns.find((column) => column.key === state.key);
    rows = sortRows(rows, active.value, state.direction);
    columns.forEach((column, index) => { if (column.key === state.key) heads[index].setAttribute('aria-sort', state.direction === 'asc' ? 'ascending' : 'descending'); else heads[index].removeAttribute('aria-sort'); });
    body.replaceChildren(...rows.map((row) => el(document, 'tr', null, {}, columns.map((column, index) => {
      const content = column.cell(row);
      return el(document, index ? 'td' : 'th', typeof content === 'object' ? null : content, { scope: index ? null : 'row', 'data-align': column.numeric ? 'end' : null }, typeof content === 'object' ? [content] : []);
    }))));
  };
  node.addEventListener('click', (event) => {
    const key = event.target.closest('[data-desk-sort]')?.dataset.deskSort;
    if (!key) return;
    state = { key, direction: state.key === key && state.direction === 'asc' ? 'desc' : 'asc' };
    draw();
  });
  return { node, render(next) { rows = [...next]; draw(); }, visibleRows: () => rows };
}

export const municipalityColumns = (document) => [
  { key: 'name', label: 'Municipality', value: (row) => row.name, cell: (row) => el(document, 'button', row.name, { type: 'button', class: 'desk-link', 'data-desk-profile': row.id }) },
  { key: 'effective', label: 'Effective tax rate', numeric: true, value: (row) => row.effectiveRate, cell: (row) => number(row.effectiveRate, 3) },
  { key: 'per-million', label: 'Tax per $1M of value', numeric: true, value: (row) => row.taxPerMillion, cell: (row) => money(row.taxPerMillion) },
  { key: 'general', label: 'General rate', numeric: true, value: (row) => row.generalRate, cell: (row) => number(row.generalRate, 3) },
  { key: 'set-aside', label: 'Affordable set-aside', value: (row) => row.inclusionary.set_aside_pct, cell: (row) => setAsideText(row.inclusionary) },
  { key: 'path', label: 'PATH stations', numeric: true, value: (row) => row.path, cell: (row) => number(row.path) },
  { key: 'rail', label: 'All rail stations', numeric: true, value: (row) => row.rail, cell: (row) => number(row.rail) },
  { key: 'zones', label: 'Opportunity Zone tracts from 2027', numeric: true, value: (row) => row.newZones, cell: (row) => number(row.newZones) },
  { key: 'units', label: 'Tracked pipeline units', numeric: true, value: (row) => row.pipelineUnits, cell: (row) => number(row.pipelineUnits) },
];

export const pipelineColumns = (document) => [
  { key: 'name', label: 'Project', value: (row) => row.name, cell: (row) => el(document, 'span', null, {}, [el(document, 'button', row.name, { type: 'button', class: 'desk-link', 'data-desk-record': row.id }), el(document, 'span', row.address, { class: 'desk-muted desk-block' })]) },
  { key: 'municipality', label: 'Municipality', value: (row) => row.municipalityName, cell: (row) => row.municipalityName },
  { key: 'status', label: 'Status', value: (row) => row.status, cell: (row) => el(document, 'span', statusLabel(row.status), { class: 'desk-status', 'data-status': row.status }) },
  { key: 'units', label: 'Units', numeric: true, value: (row) => row.units, cell: (row) => (row.units == null ? '' : number(row.units)) },
  { key: 'affordable', label: 'Affordable', numeric: true, value: (row) => row.affordable_units, cell: (row) => (row.affordable_units == null ? 'Not stated' : number(row.affordable_units)) },
  { key: 'stories', label: 'Stories', numeric: true, value: (row) => row.stories, cell: (row) => (row.stories == null ? '' : number(row.stories)) },
  { key: 'note', label: 'What is known', value: (row) => row.source_date, cell: (row) => el(document, 'span', null, {}, [el(document, 'span', `${row.note} `), sourceLink(document, row.source_url, `${row.source_name}${row.source_date ? `, ${row.source_date}` : ', date not confirmed'}`)]) },
];

export function renderProfile(document, row) {
  const { profile } = row;
  return [el(document, 'h3', `${row.name}, ${row.county} County`), el(document, 'p', profile.approvals),
    factList(document, [{ ...profile.inclusionary, topic: 'set-aside', text: profile.inclusionary.note }, ...profile.facts]), el(document, 'p', null, { class: 'desk-actions' }, [sourceLink(document, profile.zoning_code_url, 'Zoning code or plan'), sourceLink(document, profile.tax.source_url, '2025 state tax rate table'),
      el(document, 'button', `Model a site in ${row.name}`, { type: 'button', 'data-desk-model-town': row.id })])];
}
