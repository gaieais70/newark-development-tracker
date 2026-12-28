// Turns what a person types into a map point. Addresses go to the State of New Jersey's public address service.

export const GEOCODER = 'https://geo.nj.gov/arcgis/rest/services/Tasks/NJ_Geocode/GeocodeServer/findAddressCandidates';
const MIN_SCORE = 85; // below this the service has usually matched another street or town
const TIMEOUT_MS = 12000;

/** Reads "40.7178, -74.0431" as [lon, lat]; null when the text is not a coordinate pair. */
export function parseCoordinates(text) {
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text ?? '');
  if (!match) return null;
  const [lat, lon] = [Number(match[1]), Number(match[2])];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lon, lat] : null;
}

/** Returns { point: [lon, lat], label }. Throws an Error whose message can be shown to the person. */
export async function findAddress(text, { fetchImpl = fetch } = {}) {
  const query = String(text ?? '').trim();
  const coordinates = parseCoordinates(query);
  if (coordinates) return { point: coordinates, label: query };
  if (query.length < 5) throw new Error('Enter a street address and town, for example 280 Grove Street, Jersey City.');
  const params = new URLSearchParams({ SingleLine: query, outSR: '4326', maxLocations: '1', f: 'json' });
  let answer;
  try {
    const response = await fetchImpl(`${GEOCODER}?${params}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    answer = await response.json();
    if (answer.error) throw new Error('service error');
  } catch {
    throw new Error('The state address service did not answer. Try again, or pick the point on the map.');
  }
  const best = answer.candidates?.[0];
  if (!best || best.score < MIN_SCORE || !Number.isFinite(best.location?.x) || !Number.isFinite(best.location?.y)) {
    throw new Error('No match for that address. Add the town, or pick the point on the map.');
  }
  return { point: [best.location.x, best.location.y], label: best.address };
}
