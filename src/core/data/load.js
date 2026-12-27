export const RAW_FILES = new Set([
  'boundary.json', 'buildings.json', 'census_data.json', 'oz-fallback.json',
  'permits.json', 'tracts.geojson', 'uez.json', 'zillow_rent.json',
]);

export class DataLoadError extends Error {
  constructor(filename, status, message = `${filename}: HTTP ${status}`) {
    super(message);
    this.name = 'DataLoadError';
    this.filename = filename;
    this.status = status;
  }
}

export async function loadJson(filename, { fetchImpl = fetch, baseUrl = import.meta.env?.BASE_URL ?? '/' } = {}) {
  if (!RAW_FILES.has(filename)) throw new Error(`Unknown raw file: ${filename}`);
  const url = `${String(baseUrl).replace(/\/$/, '')}/data/raw/${filename}`;
  let response;
  try {
    response = await fetchImpl(url);
  } catch (error) {
    throw new DataLoadError(filename, null, `${filename}: ${error?.message ?? 'request failed'}`);
  }
  if (!response?.ok) throw new DataLoadError(filename, response?.status ?? null);
  try {
    return await response.json();
  } catch (error) {
    throw new DataLoadError(filename, response.status, `${filename}: invalid JSON response`);
  }
}
