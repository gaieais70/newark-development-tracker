import manifest from '../../../data/manifests/verified-catalogs-source.json' with { type: 'json' };
import { parseCatalogText } from './imports.js';
import { parseCsv } from './csv.js';

export const VERIFIED_CATALOG_SOURCE = manifest;
export const VERIFIED_CATALOG_KEYS = Object.freeze(['projects', 'pilot', 'pilotAgreements']);

async function loadOne(key, { fetchImpl, base }) {
  const entry = manifest.files[key];
  let response;
  try { response = await fetchImpl(`${base}${entry.asset}`); }
  catch (error) { throw new Error(`${entry.label}: ${error?.message ?? 'request failed'}`); }
  if (!response?.ok) throw new Error(`${entry.label}: HTTP ${response?.status ?? 'request failed'}`);
  const result = parseCatalogText(entry.import_kind, await response.text(), entry.format);
  if (result.issues.length) throw new Error(`${entry.label}: ${result.issues.length} bundled records failed validation`);
  if (result.value.records.length !== entry.record_count) {
    throw new Error(`${entry.label}: expected ${entry.record_count} records, found ${result.value.records.length}`);
  }
  return result.value.records.map((record) => ({ ...record, catalogNote: entry.record_note }));
}

const AFFORDABILITY_STATUSES = new Set(['stated', 'mentioned', 'not-mentioned', 'title-not-retrieved']);

/** Parses the bundled affordable-unit file into a Map of agreement_id -> { status, units, phrase, method, marketRateUnits, marketRatePhrase }. */
export function parseAffordability(text, expectedCount = null) {
  const [header, ...rows] = parseCsv(text);
  const index = Object.fromEntries((header ?? []).map((name, position) => [name, position]));
  for (const name of ['agreement_id', 'affordability', 'affordable_units', 'market_rate_units', 'method', 'title_phrase', 'market_rate_phrase']) {
    if (!(name in index)) throw new Error(`missing ${name} column`);
  }
  if (expectedCount != null && rows.length !== expectedCount) throw new Error(`expected ${expectedCount} rows, found ${rows.length}`);
  const byAgreement = new Map();
  for (const cells of rows) {
    const status = cells[index.affordability];
    const units = cells[index.affordable_units] === '' ? null : Number(cells[index.affordable_units]);
    const marketRateUnits = cells[index.market_rate_units] === '' ? null : Number(cells[index.market_rate_units]);
    if (marketRateUnits != null && !(Number.isSafeInteger(marketRateUnits) && marketRateUnits > 0)) throw new Error(`${cells[index.agreement_id]}: invalid market-rate count`);
    if (!AFFORDABILITY_STATUSES.has(status)) throw new Error(`unknown affordability status "${status}"`);
    if ((status === 'stated') !== (Number.isSafeInteger(units) && units > 0)) throw new Error(`${cells[index.agreement_id]}: count and status disagree`);
    byAgreement.set(cells[index.agreement_id], { status, units, phrase: cells[index.title_phrase], method: cells[index.method],
      marketRateUnits, marketRatePhrase: cells[index.market_rate_phrase] });
  }
  return byAgreement;
}

async function loadAffordability({ fetchImpl, base }) {
  const entry = manifest.affordability;
  const response = await fetchImpl(`${base}${entry.asset}`);
  if (!response?.ok) throw new Error(`HTTP ${response?.status ?? 'request failed'}`);
  return parseAffordability(await response.text(), entry.record_count);
}

/**
 * Loads the bundled ordinance catalogs; any catalog file that fails makes the whole set unavailable.
 * Affordable-unit counts are optional: if their file fails, agreements load without them and an issue is reported.
 */
export async function loadVerifiedCatalogs({ fetchImpl = fetch, baseUrl = import.meta.env?.BASE_URL ?? '/' } = {}) {
  const base = String(baseUrl ?? '/').replace(/\/?$/, '/');
  const [loaded, affordability] = await Promise.all([
    Promise.all(VERIFIED_CATALOG_KEYS.map((key) => loadOne(key, { fetchImpl, base }))),
    loadAffordability({ fetchImpl, base }).then((value) => ({ value }), (error) => ({ error })),
  ]);
  const value = Object.fromEntries(VERIFIED_CATALOG_KEYS.map((key, index) => [key, loaded[index]]));
  const issues = [];
  if (affordability.value) {
    value.pilotAgreements = value.pilotAgreements.map((record) => {
      const reading = affordability.value.get(record.raw?.agreement_id);
      return reading ? { ...record, affordability: reading } : record;
    });
  } else {
    issues.push(`${manifest.affordability.label}: ${affordability.error?.message ?? 'request failed'}`);
  }
  return { value, issues };
}
