// Composes public/data/verified/newark-abatement-affordability.csv: one row per bundled abatement ordinance with the
// affordable-unit count its official Legistar title states (see abatement-affordability.mjs). Deterministic, so
// `npm run validate:data` can recompute the bundled bytes from the pinned title snapshot and agreement list.

import { parseCsv } from '../../src/core/data/csv.js';
import { affordabilityFromTitle } from './abatement-affordability.mjs';

export const AFFORDABILITY_ASSET = 'data/verified/newark-abatement-affordability.csv';
export const AFFORDABILITY_TITLES = 'data/verified-candidates/2026-11-19/legistar-matters.json';
export const AFFORDABILITY_COLUMNS = ['ordinance_id', 'agreement_id', 'affordability', 'affordable_units', 'market_rate_units', 'method', 'title_phrase', 'market_rate_phrase', 'source_url'];

const cell = (value) => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** Returns the CSV text and per-status counts for the given title snapshot and composed agreement CSV. */
export function composeAffordability({ mattersText, agreementsText }) {
  const titles = new Map(JSON.parse(mattersText).map((matter) => [matter.MatterFile, matter.MatterTitle]));
  const [header, ...rows] = parseCsv(agreementsText);
  const column = (name) => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`agreement list has no ${name} column`);
    return index;
  };
  const [ordinance, agreement, source] = ['ordinance_id', 'agreement_id', 'source_url'].map(column);
  const counts = { stated: 0, mentioned: 0, 'not-mentioned': 0, 'title-not-retrieved': 0 };
  const lines = [AFFORDABILITY_COLUMNS.join(',')];
  for (const cells of rows) {
    const title = titles.get(cells[ordinance]);
    const result = title == null
      ? { status: 'title-not-retrieved', units: null, basis: '', method: '', marketRateUnits: null, marketRateBasis: '' }
      : affordabilityFromTitle(title);
    counts[result.status] += 1;
    lines.push([cells[ordinance], cells[agreement], result.status, result.units ?? '', result.marketRateUnits ?? '', result.method, result.basis, result.marketRateBasis, cells[source]].map(cell).join(','));
  }
  return { text: `${lines.join('\n')}\n`, counts, rows: rows.length };
}
