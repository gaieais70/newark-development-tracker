function escapeCsvText(value) {
  let text = value == null ? '' : String(value);
  if (/^\s*[=+\-@]/u.test(text)) text = `'${text}`;
  if (/[",\r\n]/u.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

export function csvCell(value, { numeric = false } = {}) {
  if (!numeric) return escapeCsvText(value);
  if (value == null || value === '') return '';
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError('Numeric CSV cells must be finite numbers or blank.');
  }
  return String(value);
}

export function csvRows(rows, numericColumns = []) {
  if (!Array.isArray(rows)) throw new TypeError('CSV rows must be an array.');
  const numeric = new Set(numericColumns);
  return rows.map((row, rowIndex) => {
    if (!Array.isArray(row)) throw new TypeError('Each CSV row must be an array.');
    return row.map((value, columnIndex) => csvCell(value, {
      numeric: rowIndex > 0 && numeric.has(columnIndex),
    })).join(',');
  }).join('\r\n');
}
