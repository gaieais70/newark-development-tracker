function node(document, tag, value, attributes = {}) {
  const element = document.createElement(tag);
  if (value != null) element.textContent = String(value);
  for (const [key, attribute] of Object.entries(attributes)) element.setAttribute(key, attribute);
  return element;
}

function formatCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? new Intl.NumberFormat('en-US').format(value) : '0';
}

function activityTable(document, months) {
  const table = node(document, 'table', null, { 'data-permit-activity-table': '', 'aria-label': 'Monthly permit records by type' });
  const caption = node(document, 'caption', 'Monthly permit records');
  const thead = node(document, 'thead');
  const header = node(document, 'tr');
  for (const label of ['Month', 'Total', 'New', 'Alteration', 'Demolition', 'Addition']) {
    header.append(node(document, 'th', label, { scope: 'col' }));
  }
  thead.append(header);
  const tbody = node(document, 'tbody');
  const maximum = Math.max(1, ...months.map((row) => Number.isFinite(row.total) ? row.total : 0));
  for (const row of months) {
    const tr = node(document, 'tr', null, { 'data-activity-month': row.month });
    tr.append(node(document, 'th', row.month, { scope: 'row' }));
    const totalCell = node(document, 'td');
    totalCell.append(node(document, 'span', `${formatCount(row.total)} records`, { class: 'permit-activity__total' }));
    const meter = node(document, 'div', null, {
      class: 'permit-activity__bar',
      role: 'meter',
      'aria-label': `${row.month}: ${formatCount(row.total)} permit records`,
      'aria-valuemin': '0',
      'aria-valuemax': String(maximum),
      'aria-valuenow': String(Number.isFinite(row.total) ? Math.max(0, Math.min(maximum, row.total)) : 0),
    });
    meter.style.display = 'block';
    meter.style.width = '100%';
    meter.style.height = '0.45rem';
    meter.style.backgroundColor = '#dbe3ec';
    const fill = node(document, 'span', null, { 'data-activity-bar-fill': '', 'aria-hidden': 'true' });
    const percentage = row.total > 0 ? Math.max(0, Math.min(100, (row.total / maximum) * 100)) : 0;
    fill.style.display = 'block';
    fill.style.height = '100%';
    fill.style.width = `${percentage}%`;
    fill.style.backgroundColor = '#2563eb';
    meter.append(fill);
    totalCell.append(meter);
    tr.append(totalCell);
    for (const type of ['New', 'Alteration', 'Demolition', 'Addition']) {
      tr.append(node(document, 'td', formatCount(row[type])));
    }
    tbody.append(tr);
  }
  table.append(caption, thead, tbody);
  return table;
}

const WARD_CODES = { CW: 'Central', EW: 'East', NW: 'North', SW: 'South', WW: 'West' };
const wardLabel = (ward) => (WARD_CODES[ward] ? `${WARD_CODES[ward]} (${ward})` : ward);

function wardTable(document, summary) {
  const section = node(document, 'section', null, { class: 'permit-activity__ward-summary' });
  section.append(node(document, 'h4', 'Supplied permit records by ward'));
  section.append(node(document, 'p', 'Counts use the ward value on each permit record. They are not project, unit, construction-start, or investment totals.', {
    class: 'permit-activity__source-range',
  }));
  const table = node(document, 'table', null, { 'data-permit-ward-table': '', 'aria-label': 'Supplied permit records by ward' });
  const caption = node(document, 'caption', 'Filtered permit records by ward');
  const head = node(document, 'thead');
  const header = node(document, 'tr');
  header.append(node(document, 'th', 'Ward', { scope: 'col' }), node(document, 'th', 'Records', { scope: 'col' }));
  head.append(header);
  const body = node(document, 'tbody');
  for (const row of summary.rows) {
    const tr = node(document, 'tr');
    tr.append(node(document, 'th', wardLabel(row.ward), { scope: 'row' }), node(document, 'td', formatCount(row.count)));
    body.append(tr);
  }
  table.append(caption, head, body);
  section.append(table);
  return section;
}

export function mountPermitActivity(container) {
  const document = container.ownerDocument;
  const details = node(document, 'details', null, { 'data-permit-activity': '', class: 'permit-activity' });
  const summaryNode = node(document, 'summary', 'Monthly permit activity');
  const contentNode = node(document, 'div', null, { class: 'permit-activity__content' });
  const exportButton = node(document, 'button', 'Download monthly activity CSV', {
    type: 'button', 'data-export-kind': 'permit-activity', 'data-export-format': 'csv', disabled: '',
  });
  const wardExportButton = node(document, 'button', 'Download ward CSV', {
    type: 'button', 'data-export-kind': 'permit-ward', 'data-export-format': 'csv', disabled: '',
  });
  const exportStatus = node(document, 'p', null, {
    'data-export-status': 'permit-activity', role: 'status', 'aria-live': 'polite', class: 'permit-activity__export-status',
  });
  const wardExportStatus = node(document, 'p', null, {
    'data-export-status': 'permit-ward', role: 'status', 'aria-live': 'polite', class: 'permit-activity__export-status',
  });
  details.append(summaryNode, contentNode, exportButton, wardExportButton);
  container.append(details, exportStatus, wardExportStatus);

  function render(summary, { available = false, sourceRange = null, wardSummary = null } = {}) {
    exportButton.disabled = !available || !summary?.ok;
    wardExportButton.disabled = !available || !wardSummary?.ok;
    const content = [];
    if (!available) {
      content.push(node(document, 'p', 'Permit source unavailable.', { class: 'permit-activity__status', role: 'status', 'aria-live': 'polite' }));
    } else {
      if (sourceRange && typeof sourceRange.from === 'string' && typeof sourceRange.to === 'string') {
        content.push(node(document, 'p', `Observed source range: ${sourceRange.from} to ${sourceRange.to}`, {
          class: 'permit-activity__source-range',
        }));
      } else {
        content.push(node(document, 'p', 'Observed source date range is unavailable.', { class: 'permit-activity__source-range' }));
      }
      if (!summary?.ok) {
        content.push(node(document, 'p', `Invalid activity filter or source records: ${summary?.error ?? 'unknown validation error'}`, {
          class: 'permit-activity__status', role: 'status', 'aria-live': 'polite',
        }));
      } else {
        if (typeof summary.dateMin === 'string' && typeof summary.dateMax === 'string') {
          content.push(node(document, 'p', `Selected interval: ${summary.dateMin} to ${summary.dateMax}`, {
            class: 'permit-activity__selected-interval',
          }));
        }
        const total = Number.isSafeInteger(summary.total) && summary.total >= 0 ? summary.total : 0;
        content.push(node(document, 'p', `${formatCount(total)} permit ${total === 1 ? 'record matches' : 'records match'} this filter.`, {
          class: 'permit-activity__status', role: 'status', 'aria-live': 'polite',
        }));
        if (total === 0) content.push(node(document, 'p', 'No records in this range.', { class: 'permit-activity__empty' }));
        if (Array.isArray(summary.months) && summary.months.length) content.push(activityTable(document, summary.months));
        if (wardSummary?.ok && Array.isArray(wardSummary.rows) && wardSummary.rows.length) content.push(wardTable(document, wardSummary));
      }
    }
    contentNode.replaceChildren(...content);
  }

  return {
    render,
    setExportStatus(message) { exportStatus.textContent = message; },
    setWardExportStatus(message) { wardExportStatus.textContent = message; },
    destroy() { details.remove(); exportStatus.remove(); wardExportStatus.remove(); },
  };
}
