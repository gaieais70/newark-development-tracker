function showImportIssues(root, kind, issues) {
  const list = [...root.querySelectorAll('[data-import-issues]')]
    .find((candidate) => candidate.dataset.importIssues === kind);
  if (!list) return;
  list.replaceChildren();
  for (const issue of issues) {
    const row = list.ownerDocument.createElement('li');
    const identifier = list.ownerDocument.createElement('strong');
    identifier.textContent = issue.recordId == null ? 'Unidentified row' : `Record ${issue.recordId}`;
    const reason = list.ownerDocument.createElement('span');
    reason.textContent = issue.message ?? `Import issue: ${issue.code ?? 'unknown'}`;
    row.append(identifier, reason);
    list.append(row);
  }
}

export function bindImports({ root, deps, store, statusEl }) {
  const listeners = [];
  for (const input of root.querySelectorAll('input[data-import-kind]')) {
    const handler = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const result = await deps.importFile(input.dataset.importKind, file);
        store.dispatch({ type: 'SET_IMPORT', kind: input.dataset.importKind, records: result.value.records });
        showImportIssues(root, input.dataset.importKind, result.issues ?? []);
        statusEl.textContent = `Imported ${result.value.records.length} records; ${result.issues.length} rejected. This import stays in this session.`;
      } catch (error) {
        showImportIssues(root, input.dataset.importKind, []);
        statusEl.textContent = `Import failed: ${error?.message ?? 'file could not be read'}`;
      } finally {
        input.value = '';
      }
    };
    input.addEventListener('change', handler);
    listeners.push(() => input.removeEventListener('change', handler));
  }
  return () => listeners.forEach((remove) => remove());
}
