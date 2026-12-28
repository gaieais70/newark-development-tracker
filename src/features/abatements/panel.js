import { ABATEMENT_NOTE, AFFORDABLE_NOTE, summarizeAbatements } from './summary.js';

function el(document, tag, text = null, attributes = {}) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = String(text);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

const count = (value) => new Intl.NumberFormat('en-US').format(value ?? 0);
const percent = (value) => (value == null ? '—' : `${Math.round(value * 100)}%`);
const years = (value) => (value == null ? '—' : `${Number.isInteger(value) ? value : value.toFixed(1)} yr`);

function figure(document, label, value, detail) {
  const item = el(document, 'div', null, { class: 'abatement-summary__figure' });
  item.append(el(document, 'dt', label), el(document, 'dd', value));
  if (detail) item.append(el(document, 'dd', detail, { class: 'abatement-summary__figure-detail' }));
  return item;
}

// A total with the number of projects stating it underneath, so four numeric columns fit the 290px panel.
function totalCell(document, total, projects) {
  const td = el(document, 'td');
  if (!projects) {
    td.textContent = '—';
    return td;
  }
  td.append(el(document, 'span', count(total)), el(document, 'span', `(${projects})`, { class: 'abatement-summary__sub' }));
  return td;
}

function disclosure(document, title, ...children) {
  const node = el(document, 'details', null, { class: 'abatement-summary__more' });
  node.append(el(document, 'summary', title), ...children);
  return node;
}

function breakdownTable(document, caption, groupLabel, groups, { bars = false } = {}) {
  const wrap = el(document, 'div', null, { class: 'abatement-summary__scroll', tabindex: '0', role: 'region', 'aria-label': caption });
  const table = el(document, 'table', null, { class: 'abatement-summary__table', 'data-abatement-table': groupLabel.toLowerCase() });
  table.append(el(document, 'caption', caption));
  const head = el(document, 'tr');
  // Short header labels keep the table inside the panel; <abbr> carries the full name for hover and assistive tech.
  for (const [label, full] of [[groupLabel], ['Ords.', 'Ordinances'], ['Units*'], ['Afford.†', 'Affordable units†'], ['Term']]) {
    const th = el(document, 'th', full ? null : label, { scope: 'col' });
    if (full) th.append(el(document, 'abbr', label, { title: full }));
    head.append(th);
  }
  const thead = el(document, 'thead');
  thead.append(head);
  const body = el(document, 'tbody');
  const maximum = Math.max(1, ...groups.map((group) => group.agreements));
  for (const group of groups) {
    const row = el(document, 'tr');
    row.append(el(document, 'th', group.key, { scope: 'row' }));
    const ordinances = el(document, 'td');
    ordinances.append(el(document, 'span', count(group.agreements)));
    if (bars) {
      const bar = el(document, 'span', null, { class: 'abatement-summary__bar', 'aria-hidden': 'true' });
      bar.style.width = `${Math.round((group.agreements / maximum) * 100)}%`;
      ordinances.append(bar);
    }
    row.append(ordinances,
      totalCell(document, group.units, group.projectsWithUnits),
      totalCell(document, group.affordable, group.projectsWithAffordable),
      el(document, 'td', years(group.medianTerm)));
    body.append(row);
  }
  table.append(thead, body);
  wrap.append(table);
  return wrap;
}

/** Policy summary of adopted tax abatement ordinances, mounted in the Projects section. */
export function mountAbatementSummary(container) {
  const document = container.ownerDocument;
  const section = el(document, 'section', null, { class: 'abatement-summary', 'data-abatement-summary': '', 'aria-labelledby': 'abatement-summary-title' });
  const heading = el(document, 'h3', 'Newark tax abatements', { id: 'abatement-summary-title' });
  const content = el(document, 'div', null, { class: 'abatement-summary__content' });
  const actions = el(document, 'div', null, { class: 'abatement-summary__actions' });
  const registerButton = el(document, 'button', 'Download ordinances (CSV)', {
    type: 'button', 'data-export-kind': 'abatement-register', 'data-export-format': 'csv', disabled: '',
  });
  const summaryButton = el(document, 'button', 'Download summary (CSV)', {
    type: 'button', 'data-export-kind': 'abatement-summary', 'data-export-format': 'csv', disabled: '',
  });
  const tableButton = el(document, 'button', null, { type: 'button', class: 'tool-button', 'data-open-project-table': '', disabled: '' });
  tableButton.append(el(document, 'strong', 'List of Newark tax abatements'), el(document, 'span', 'Units, affordable homes, term, and ward for each'));
  const status = el(document, 'p', null, { class: 'analytics-export-status', role: 'status', 'aria-live': 'polite', 'data-export-status': 'abatements' });
  actions.append(registerButton, summaryButton);
  section.append(tableButton, heading, content, disclosure(document, 'Download', actions, status));
  container.append(section);

  function render(register, { available = true, note = '' } = {}) {
    const rows = Array.isArray(register) ? register : [];
    registerButton.disabled = !available || !rows.length;
    summaryButton.disabled = !available || !rows.length;
    tableButton.disabled = !available || !rows.length;
    if (!available || !rows.length) {
      content.replaceChildren(el(document, 'p', note || 'No tax abatement ordinances are loaded.', { class: 'municipal-acs__unavailable' }));
      return;
    }
    const summary = summarizeAbatements(rows);
    const figures = el(document, 'dl', null, { class: 'abatement-summary__figures' });
    figures.append(
      figure(document, 'Projects', count(summary.projects), `${count(summary.agreements)} ordinances adopted, ${summary.adoptedFrom} to ${summary.adoptedTo}`),
      figure(document, 'Proposed units*', count(summary.units), `stated for ${summary.projectsWithUnits} of ${summary.projects} projects`),
      figure(document, 'Affordable units†', count(summary.affordableUnits), `stated for ${summary.projectsWithAffordable} of ${summary.projects} projects`),
      figure(document, 'Affordable share†', percent(summary.affordableShare.share),
        summary.affordableShare.projects ? `${count(summary.affordableShare.affordable)} of ${count(summary.affordableShare.units)} units in ${summary.affordableShare.projects} projects` : 'no project states both counts'),
    );
    const zones = el(document, 'dl', null, { class: 'abatement-summary__figures' });
    zones.append(
      figure(document, 'Median term', years(summary.medianTerm), summary.agreementsWithoutProject ? `${summary.agreementsWithoutProject} ordinances not mapped` : null),
      figure(document, 'In a 2018 Opportunity Zone tract', count(summary.zones.opportunityZone), `of ${summary.zones.located} mapped projects`),
      figure(document, 'In the Urban Enterprise Zone', count(summary.zones.uez), `${summary.zones.both} in both`),
    );
    const open = [...content.querySelectorAll('details')].map((node) => node.open);
    content.replaceChildren(
      figures,
      disclosure(document, 'Breakdowns',
      disclosure(document, 'By ward', breakdownTable(document, 'Units and Affordable show totals, with the number of projects stating one in brackets. Term is the median.', 'Ward', summary.byWard)),
      disclosure(document, 'By adoption year', breakdownTable(document, 'Ordinances by adoption year', 'Year', summary.byYear, { bars: true })),
      disclosure(document, 'By abatement term', breakdownTable(document, 'Ordinances by abatement term (Term column: median)', 'Band', summary.byTerm)),
      disclosure(document, 'By project type', breakdownTable(document, 'Ordinances by project type', 'Type', summary.byType)),
      disclosure(document, 'Terms and incentive zones', zones)),
      disclosure(document, 'How these are counted',
        el(document, 'p', `* ${ABATEMENT_NOTE}`, { class: 'municipal-acs__note' }),
        el(document, 'p', `† ${AFFORDABLE_NOTE}`, { class: 'municipal-acs__note' })),
    );
    content.querySelectorAll('details').forEach((node, index) => { node.open = open[index] ?? false; });
  }

  return {
    render,
    setExportStatus(message) { status.textContent = message; },
    destroy() { section.remove(); },
  };
}
