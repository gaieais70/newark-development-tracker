import { el, money, number, percent } from './dom.js';
import { sortableTable } from './tables-view.js';

export function mountShortlist(document, { shortlist, onOpen, onDownload }) {
  const status = el(document, 'p', '', { role: 'status', 'aria-live': 'polite', class: 'desk-muted' });
  const model = (key, format) => ({ value: (row) => row.model?.[key] ?? null, cell: (row) => (row.model?.[key] == null ? 'Not modeled' : format(row.model[key])) });
  const fact = (key, format = (value) => value) => ({ value: (row) => row.facts[key] ?? null, cell: (row) => (row.facts[key] == null ? 'Unknown' : format(row.facts[key])) });
  const table = sortableTable(document, { caption: 'Saved sites', initial: 'name', columns: [
    { key: 'name', label: 'Site', value: (row) => row.name, cell: (row) => el(document, 'span', null, {}, [el(document, 'button', row.name, { type: 'button', class: 'desk-link', 'data-shortlist-open': row.id }), el(document, 'span', row.town, { class: 'desk-muted desk-block' })]) },
    { key: 'area', label: 'Lot sq ft', numeric: true, ...fact('area', number) },
    { key: 'zone', label: 'Opportunity Zone from 2027', ...fact('zone') },
    { key: 'flood', label: 'FEMA flood', ...fact('flood') },
    { key: 'station', label: 'Nearest station', ...fact('station') },
    { key: 'units', label: 'Units', numeric: true, ...model('units', number) },
    { key: 'yield', label: 'Yield, normal tax', numeric: true, ...model('yieldOnCost', (value) => percent(value)) },
    { key: 'pilot', label: 'Yield, PILOT', numeric: true, ...model('pilotYield', (value) => percent(value)) },
    { key: 'land', label: 'Land value at target yield', numeric: true, ...model('residualLand', money) },
    { key: 'remove', label: 'Remove', value: (row) => row.name, cell: (row) => el(document, 'button', 'Remove', { type: 'button', 'data-shortlist-remove': row.id, 'aria-label': `Remove ${row.name}` }) },
  ] });
  const empty = el(document, 'p', 'No saved sites yet. Screen a site, then press Save to shortlist.');
  const actions = el(document, 'div', null, { class: 'desk-actions' }, [el(document, 'button', 'Download shortlist (CSV)', { type: 'button', 'data-shortlist-download': '' })]);
  const scroll = el(document, 'div', null, { class: 'desk-scroll', tabindex: '0', role: 'region', 'aria-label': 'Saved sites' }, [table.node]);
  const node = el(document, 'div', null, {}, [empty, scroll, actions, status,
    el(document, 'p', 'Saved in this browser only, not in the cloud. Facts and model results are from the day you saved; open a site and save again to refresh them.', { class: 'desk-muted' })]);
  const draw = () => {
    const items = shortlist.all();
    empty.hidden = items.length > 0;
    scroll.hidden = actions.hidden = !items.length;
    table.render(items);
  };
  node.addEventListener('click', (event) => {
    const button = event.target.closest('[data-shortlist-open], [data-shortlist-remove], [data-shortlist-download]');
    if (!button) return;
    const item = shortlist.all().find((entry) => entry.id === (button.dataset.shortlistOpen ?? button.dataset.shortlistRemove));
    if (button.dataset.shortlistOpen) onOpen(item);
    else if (button.dataset.shortlistRemove) { shortlist.remove(item.id); draw(); status.textContent = `Removed ${item.name}.`; }
    else onDownload(table.visibleRows());
  });
  draw();
  return { node, draw };
}
