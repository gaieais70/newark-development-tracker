const STATUS_LABELS = {
  loaded: 'Loaded',
  'not-yet-loaded': 'Not yet loaded',
  loading: 'Loading',
  unavailable: 'Unavailable',
  'not-supplied': 'Not available',
  'imported-this-session': 'Imported this session',
};

function safeExternalUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function text(document, tag, value, attributes = {}) {
  const node = document.createElement(tag);
  node.textContent = value == null ? '' : String(value);
  for (const [key, attribute] of Object.entries(attributes)) node.setAttribute(key, attribute);
  return node;
}

function addField(document, parent, label, value) {
  const row = text(document, 'p', null, { class: 'source-panel__field' });
  row.append(text(document, 'strong', `${label}: `), text(document, 'span', value));
  parent.append(row);
}

export function mountSourcePanel(container) {
  const document = container.ownerDocument;
  const details = text(document, 'details', null, { 'data-source-panel': '', class: 'source-panel' });
  const exportRow = text(document, 'div', null, { class: 'export-actions', 'aria-label': 'Export source inventory' });
  const exportButton = text(document, 'button', 'Download source inventory CSV', {
    type: 'button', 'data-export-kind': 'sources', 'data-export-format': 'csv',
  });
  const exportStatus = text(document, 'p', '', {
    class: 'control-note', 'data-export-status': 'sources', role: 'status', 'aria-live': 'polite',
  });
  exportRow.append(exportButton, exportStatus);
  container.append(details, exportRow);
  let lastInventorySignature = null;

  function render(inventory) {
    let signature;
    try { signature = JSON.stringify(inventory ?? null); }
    catch { signature = null; }
    if (signature !== null && signature === lastInventorySignature) return;
    const wasOpen = details.open;
    const active = document.activeElement;
    const focusedSource = active && details.contains(active)
      ? active.closest('[data-source-key]')?.dataset.sourceKey ?? null : null;
    const focusSummary = Boolean(active && active === details.querySelector('summary'));
    const focusSourceLink = Boolean(focusedSource && active?.matches?.('a'));
    const rows = Array.isArray(inventory?.rows) ? inventory.rows : [];
    const summary = text(document, 'summary', `Sources and data status (${rows.length})`);
    const list = text(document, 'ul', null, { class: 'source-panel__list' });
    for (const source of rows) {
      const key = typeof source?.key === 'string' ? source.key : 'unknown';
      const item = text(document, 'li', null, {
        class: 'source-panel__item',
        'data-source-key': key,
        'data-status': STATUS_LABELS[source?.status] ? source.status : 'unavailable',
      });
      const heading = text(document, 'h3', source?.label ?? key);
      const status = STATUS_LABELS[source?.status] ?? STATUS_LABELS.unavailable;
      item.append(heading, text(document, 'p', status, { class: 'source-panel__status' }));
      if (Number.isSafeInteger(source?.count) && source.count >= 0) {
        item.append(text(document, 'p', `Records: ${new Intl.NumberFormat('en-US').format(source.count)}`, { class: 'source-panel__count' }));
      }
      addField(document, item, 'Scope', source?.scope);
      addField(document, item, 'Publisher', source?.publisher ?? 'Unknown');
      addField(document, item, 'Source vintage', source?.vintage ?? 'Not available');
      addField(document, item, 'Retrieved', source?.retrievedOn ?? 'Not available');
      addField(document, item, 'Integrity captured', source?.integrityCapturedOn ?? 'Not recorded');
      addField(document, item, 'SHA-256', source?.sha256 ?? 'Not recorded');
      addField(document, item, 'Notes', source?.note);
      const href = safeExternalUrl(source?.sourceUrl);
      if (href) {
        const link = text(document, 'a', href, { href, target: '_blank', rel: 'noopener noreferrer' });
        const linkRow = text(document, 'p', null, { class: 'source-panel__link' });
        linkRow.append(text(document, 'strong', 'Source: '), link);
        item.append(linkRow);
      }
      list.append(item);
    }
    details.replaceChildren(summary, list);
    details.open = wasOpen;
    lastInventorySignature = signature;
    if (focusSummary) summary.focus();
    else if (focusSourceLink) {
      const replacement = [...details.querySelectorAll('[data-source-key]')]
        .find((item) => item.dataset.sourceKey === focusedSource)?.querySelector('a');
      replacement?.focus();
    }
  }

  return {
    render,
    destroy() { details.remove(); exportRow.remove(); },
  };
}
