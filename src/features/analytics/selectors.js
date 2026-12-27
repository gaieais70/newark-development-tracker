export function getTractSeries(rows, tract) {
  if (!Array.isArray(rows) || !/^\d{6}$/.test(String(tract ?? ''))) return [];
  return rows.filter((row) => row?.tract === tract)
    .slice()
    .sort((left, right) => left.year - right.year);
}
