export function getAnnualRentChange(rows, month) {
  if (!Array.isArray(rows) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month ?? ''))) {
    return { current: null, prior: null, change: null };
  }
  const byMonth = new Map(rows.map((row) => [row?.month,
    typeof row?.value === 'number' && Number.isFinite(row.value) && row.value >= 0 ? row.value : null]));
  const previous = `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`;
  const current = byMonth.get(month) ?? null;
  const prior = byMonth.get(previous) ?? null;
  return {
    current,
    prior,
    change: current != null && prior > 0 ? (current - prior) / prior : null,
  };
}
