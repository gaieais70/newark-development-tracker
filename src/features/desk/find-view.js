import { el, money, number } from './dom.js';
import { LOT_TYPES } from './find.js';
import { sortableTable } from './tables-view.js';
import { findCsv } from './export.js';

const SHOWN = 300;
const floodText = (value) => (value == null ? 'Not checked' : value ? 'In 1% floodplain' : 'Outside');

/** Site search panel. `search(filters, { signal })` returns { rows, truncated, floodNote }; `show(rows)` draws them on the map. */
export function mountFind(document, { municipalities, search, show, download, stamp }) {
  const window = document.defaultView;
  const names = new Map(municipalities.map((item) => [item.id, item.name]));
  const select = (label, name, options, value) => {
    const control = el(document, 'select', null, { 'data-desk-find': name }, options.map(([key, text]) => el(document, 'option', text, { value: key })));
    control.value = value;
    return { control, node: el(document, 'label', null, { class: 'desk-field' }, [el(document, 'span', label), control]) };
  };
  const box = (label, name, checked) => {
    const control = el(document, 'input', null, { type: 'checkbox', 'data-desk-find': name });
    control.checked = checked;
    return { control, node: el(document, 'label', null, { class: 'desk-check' }, [control, el(document, 'span', label)]) };
  };
  const town = select('Municipality', 'town', [['', 'All 13'], ...municipalities.map((item) => [item.id, item.name])], '');
  const walk = select('Walk to rail, at most', 'walk', [['', 'Any'], ...[5, 10, 15, 20].map((value) => [String(value), `${value} minutes`])], '10');
  const size = el(document, 'input', '', { type: 'number', min: '500', max: '5000000', step: '500', 'data-desk-find': 'size' });
  size.value = '10000';
  const types = Object.entries(LOT_TYPES).map(([key, { label }]) => [key, box(label, key, key !== 'public')]);
  const skipFlood = box('Leave out lots centered in the 1% floodplain', 'flood', true);
  const zoneOnly = box('Only Opportunity Zones from 2027', 'zone', false);
  const button = el(document, 'button', 'Search', { type: 'submit', class: 'desk-primary' });
  const status = el(document, 'p', 'Choose filters, then search.', { role: 'status', 'aria-live': 'polite', class: 'desk-muted', 'data-desk-find-status': '' });
  const form = el(document, 'form', null, { class: 'desk-filters' }, [town.node, el(document, 'label', null, { class: 'desk-field' }, [el(document, 'span', 'Lot area, at least (sq ft)'), size]), walk.node,
    ...types.map(([, item]) => item.node), skipFlood.node, zoneOnly.node, button]);
  const table = sortableTable(document, { caption: 'Matching lots', initial: 'walk', columns: [
    { key: 'address', label: 'Lot', value: (row) => row.address, cell: (row) => el(document, 'span', null, {}, [el(document, 'button', row.address ?? 'No address', { type: 'button', class: 'desk-link', 'data-desk-point': row.point.join(',') }), el(document, 'span', `Block ${row.block}, Lot ${row.lot}`, { class: 'desk-muted desk-block' })]) },
    { key: 'town', label: 'Municipality', value: (row) => names.get(row.town), cell: (row) => names.get(row.town) },
    { key: 'type', label: 'Type', value: (row) => row.type, cell: (row) => LOT_TYPES[row.type].label },
    { key: 'area', label: 'Lot sq ft', numeric: true, value: (row) => row.sqft, cell: (row) => number(row.sqft) },
    { key: 'assessed', label: 'Assessment', numeric: true, value: (row) => row.assessed, cell: (row) => money(row.assessed) },
    { key: 'walk', label: 'Walk to rail', numeric: true, value: (row) => row.minutes, cell: (row) => `${row.minutes} min` },
    { key: 'station', label: 'Nearest rail', value: (row) => row.station, cell: (row) => row.station },
    { key: 'zone', label: 'Opportunity Zone from 2027', value: (row) => row.zone, cell: (row) => (row.zone ? `Tract ${row.zone}` : 'No') },
    { key: 'flood', label: 'Flood at lot center', value: (row) => floodText(row.inFlood), cell: (row) => floodText(row.inFlood) },
  ] });
  const save = el(document, 'button', 'Download these lots (CSV)', { type: 'button' });
  const results = el(document, 'div', null, { hidden: true }, [el(document, 'div', null, { class: 'desk-scroll', tabindex: '0', role: 'region', 'aria-label': 'Matching lots' }, [table.node]), el(document, 'div', null, { class: 'desk-actions' }, [save])]);
  let request = null;
  let found = [];
  save.addEventListener('click', () => {
    try { download(findCsv(found, names, stamp())); } catch (error) { status.textContent = `Download failed: ${error?.message ?? 'unknown error'}.`; }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const minSqft = Number(size.value);
    const chosen = types.filter(([, item]) => item.control.checked).map(([key]) => key);
    if (!(minSqft >= 500 && minSqft <= 5000000)) { status.textContent = 'Enter a lot area from 500 to 5,000,000 sq ft.'; return; }
    if (!chosen.length) { status.textContent = 'Choose at least one lot type.'; return; }
    request?.abort();
    request = new window.AbortController();
    const { signal } = request;
    status.textContent = 'Searching the state parcel layer.';
    try {
      const answer = await search({ town: town.control.value, types: chosen, minSqft, maxWalk: Number(walk.control.value) || null, skipFlood: skipFlood.control.checked, zoneOnly: zoneOnly.control.checked }, { signal });
      if (signal.aborted) return;
      found = answer.rows;
      const shown = found.slice(0, SHOWN);
      table.render(shown);
      show(shown);
      results.hidden = !found.length;
      status.textContent = [found.length ? `${number(found.length)} lots match${found.length > SHOWN ? `; the ${SHOWN} closest to rail are listed and mapped, and the download has all of them` : '. They are also dots on the map'}.` : 'No lots match. Loosen a filter.',
        answer.floodNote && `Flood was not checked (${answer.floodNote}), so floodplain lots are still included.`, answer.truncated && 'The search was too broad to read in full: choose one municipality.'].filter(Boolean).join(' ');
    } catch (error) {
      if (!signal.aborted) status.textContent = `The search failed: ${error?.message ?? 'no answer'}. Try again.`;
    }
  });
  return { nodes: [form, status, results,
    el(document, 'p', '"Underbuilt" means the assessor values the building below the land. Lot area is measured from the tax map. Flood and zone are tested at the lot center; a lot listed as outside can still touch the floodplain at its edge, so open it for the full check. Walk times are estimates. A listed lot is not necessarily for sale, buildable, or zoned for housing.', { class: 'desk-muted' })],
    destroy() { request?.abort(); } };
}
