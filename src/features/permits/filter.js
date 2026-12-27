const validDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
};
const ALLOWED_TYPES = new Set(['All', 'New', 'Alteration', 'Demolition', 'Addition']);

export function recentPreset(latestDate, days) {
  if (!validDate(latestDate)) throw new Error('Latest dataset date must be a valid YYYY-MM-DD date.');
  if (!Number.isInteger(days) || days < 1) throw new Error('Preset days must be a positive integer.');
  const end = new Date(`${latestDate}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() - (days - 1));
  return { from: end.toISOString().slice(0, 10), to: latestDate };
}

export function filterPermits(records, options = {}) {
  if (!Array.isArray(records)) return { ok: false, error: 'Permit records must be an array.' };
  if (records.some((record) => record === null || typeof record !== 'object' || Array.isArray(record))) {
    return { ok: false, error: 'Permit records contain an invalid entry.' };
  }
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    return { ok: false, error: 'Permit filter options must be an object.' };
  }
  const { type = 'All', from = null, to = null } = options;
  if (!ALLOWED_TYPES.has(type)) return { ok: false, error: `Unknown permit filter type: ${String(type)}.` };
  if ([from, to].some((date) => date && !validDate(date))) {
    return { ok: false, error: 'Use valid YYYY-MM-DD dates.' };
  }
  if (from && to && from > to) {
    return { ok: false, error: 'From date must be on or before To date.' };
  }
  return {
    ok: true,
    records: records.filter((record) => (type === 'All' || record.type === type) &&
      (!from || record.date >= from) && (!to || record.date <= to)),
  };
}
