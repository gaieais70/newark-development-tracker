// The screened site as a link parameter: "lat,lon;lat,lon", first lot first.

export const SITE_KEY = 'site';
const MAX_LOTS = 30;

export const siteParam = (points) => points.slice(0, MAX_LOTS).map(([lon, lat]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join(';');

/** Returns [lon, lat] points, or null when any part is malformed. */
export function parseSiteParam(value) {
  const parts = String(value ?? '').split(';');
  if (parts.length > MAX_LOTS) return null;
  const points = parts.map((part) => { const match = /^(-?\d{1,2}(?:\.\d{1,10})?),(-?\d{1,3}(?:\.\d{1,10})?)$/.exec(part); return match ? [Number(match[2]), Number(match[1])] : null; });
  return points.every((point) => point && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 85) ? points : null;
}

export const MODEL_KEY = 'm';

/** Model inputs that differ from the starting values, as "key:value,key:value". Empty when nothing differs. */
export function modelParam(values, defaults, town = '') {
  const changed = Object.entries(defaults).filter(([key, value]) => values[key] != null && String(values[key]) !== String(value)).map(([key]) => `${key}:${values[key]}`);
  return changed.length ? [...(town ? [`town:${town}`] : []), ...changed].join(',') : '';
}

/** Returns { town, values }, or null when a part is unknown or out of range. `validate` is the model's own input check. */
export function parseModelParam(value, defaults, validate) {
  if (!value) return null;
  const parts = String(value).split(',').map((part) => part.split(':'));
  if (parts.some((part) => part.length !== 2 || !(part[0] === 'town' || Object.hasOwn(defaults, part[0])) || !/^[\w.-]{1,24}$/.test(part[1]))) return null;
  const { town = '', ...given } = Object.fromEntries(parts);
  const checked = validate({ ...defaults, ...given });
  return checked.ok && (given.parkingType ?? checked.values.parkingType) === checked.values.parkingType ? { town, values: checked.values } : null;
}
