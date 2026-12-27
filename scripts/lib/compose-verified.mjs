// Deterministically composes the bundled ordinance catalog (public/data/verified/*) from dated candidate
// directories. The first directory is the hand-verified base; each later directory only appends records
// whose IDs are not already present, so earlier rows are never rewritten. Used by the build script,
// `npm run validate:data`, and the tests, so the bundled bytes can always be recomputed from the candidates.

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseCsv } from '../../src/core/data/csv.js';

export const CATALOG_FILES = {
  projects: { candidate: 'projects.csv', asset: 'data/verified/newark-ordinance-projects.csv', id: 'project_id' },
  pilotAgreements: { candidate: 'pilot_agreements.csv', asset: 'data/verified/newark-abatement-agreements.csv', id: 'agreement_id' },
  pilot: { candidate: 'pilot_parcels.geojson', asset: 'data/verified/newark-abatement-parcels.geojson', id: 'record_id' },
};

const LEGISTAR_LINE = /,https:\/\/webapi\.legistar\.com\/v1\/newark\/matters\/\d+,/;

/** Splits CSV text into its header and single-line rows, refusing rows that span lines. */
function csvLines(text, label) {
  const lines = text.replace(/\n$/, '').split('\n');
  const rows = parseCsv(text);
  if (rows.length !== lines.length) throw new Error(`${label}: a CSV record spans more than one line`);
  const idIndex = 0;
  return { header: lines[0], lines: lines.slice(1), ids: rows.slice(1).map((cells) => cells[idIndex]) };
}

function composeCsv(steps, key) {
  const [first, ...rest] = steps;
  let base = csvLines(first.texts[key], `${first.dir}/${CATALOG_FILES[key].candidate}`);
  if (key === 'projects' && first.rule === 'legistar-subset') {
    const kept = base.lines.map((line, index) => [line, base.ids[index]]).filter(([line]) => LEGISTAR_LINE.test(line));
    base = { header: base.header, lines: kept.map(([line]) => line), ids: kept.map(([, id]) => id) };
  }
  const lines = [...base.lines];
  const ids = new Set(base.ids);
  for (const step of rest) {
    const addition = csvLines(step.texts[key], `${step.dir}/${CATALOG_FILES[key].candidate}`);
    if (addition.header !== base.header) throw new Error(`${step.dir}/${CATALOG_FILES[key].candidate}: header differs from the base catalog`);
    addition.lines.forEach((line, index) => {
      if (ids.has(addition.ids[index])) return;
      ids.add(addition.ids[index]);
      lines.push(line);
    });
  }
  return `${[base.header, ...lines].join('\n')}\n`;
}

function composeGeoJson(steps) {
  const [first, ...rest] = steps;
  const base = JSON.parse(first.texts.pilot);
  const features = [...base.features];
  const ids = new Set(features.map((feature) => feature.properties.record_id));
  for (const step of rest) {
    for (const feature of JSON.parse(step.texts.pilot).features) {
      if (ids.has(feature.properties.record_id)) continue;
      ids.add(feature.properties.record_id);
      features.push(feature);
    }
  }
  // A base-only composition keeps the hand-verified file byte for byte; additions re-serialize it with the same indentation.
  return rest.length ? `${JSON.stringify({ type: 'FeatureCollection', features }, null, 1)}\n` : first.texts.pilot;
}

/** Reads each candidate directory listed in the manifest's `composition` (in order). */
export async function readCandidateSteps(composition, root = process.cwd()) {
  return Promise.all(composition.map(async (step) => {
    const texts = {};
    const bytes = {};
    for (const [key, file] of Object.entries(CATALOG_FILES)) {
      const buffer = await readFile(resolve(root, step.dir, file.candidate));
      bytes[key] = buffer;
      texts[key] = buffer.toString('utf8');
    }
    return { ...step, texts, bytes };
  }));
}

/** Returns the composed text of each bundled file, keyed like the manifest's `files`. */
export function composeCatalogs(steps) {
  if (!steps.length) throw new Error('composition needs at least one candidate directory');
  return {
    projects: composeCsv(steps, 'projects'),
    pilotAgreements: composeCsv(steps, 'pilotAgreements'),
    pilot: composeGeoJson(steps),
  };
}

/** Cross-file checks: every agreement's project exists, and every parcel's agreement exists. */
export function referentialIssues(composed) {
  const issues = [];
  const rows = (text) => {
    const [headers, ...body] = parseCsv(text);
    return body.map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ''])));
  };
  const projectIds = new Set(rows(composed.projects).map((row) => row.project_id));
  const agreements = rows(composed.pilotAgreements);
  const agreementIds = new Set(agreements.map((row) => row.agreement_id));
  for (const row of agreements) if (row.project_id && !projectIds.has(row.project_id)) issues.push(`agreement ${row.agreement_id} names missing project ${row.project_id}`);
  for (const feature of JSON.parse(composed.pilot).features) {
    const { record_id: id, agreement_id: agreement, project_id: project } = feature.properties;
    if (!agreementIds.has(agreement)) issues.push(`parcel ${id} names missing agreement ${agreement}`);
    if (project && !projectIds.has(project)) issues.push(`parcel ${id} names missing project ${project}`);
  }
  return issues;
}
