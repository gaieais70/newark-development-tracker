// Composes public/data/verified/* from the candidate directories listed in the manifest's `composition`,
// validates the result with the app importer and cross-file references, then rewrites the bundled files and
// the manifest's per-file bytes, hashes, counts, date ranges and candidate pins. Offline and deterministic.
//
//   node scripts/build-verified-catalogs.mjs

import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseCatalogText } from '../src/core/data/imports.js';
import { CATALOG_FILES, composeCatalogs, readCandidateSteps, referentialIssues } from './lib/compose-verified.mjs';
import { AFFORDABILITY_ASSET, AFFORDABILITY_TITLES, composeAffordability } from './lib/affordability-catalog.mjs';

const root = process.cwd();
const manifestPath = resolve(root, 'data/manifests/verified-catalogs-source.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const steps = await readCandidateSteps(manifest.composition, root);
const composed = composeCatalogs(steps);
const references = referentialIssues(composed);
if (references.length) throw new Error(`Composed catalog has broken references:\n${references.join('\n')}`);

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
for (const [key, file] of Object.entries(CATALOG_FILES)) {
  const entry = manifest.files[key];
  const text = composed[key];
  const parsed = parseCatalogText(entry.import_kind, text, entry.format);
  if (parsed.issues.length) throw new Error(`${file.asset}: ${parsed.issues.length} records fail the app importer`);
  const dates = parsed.value.records.map((record) => record.asOf).sort();
  const bytes = Buffer.from(text, 'utf8');
  await writeFile(resolve(root, 'public', file.asset), bytes);
  Object.assign(entry, {
    record_count: parsed.value.records.length,
    bytes: bytes.length,
    sha256: sha256(bytes),
    as_of_range: [dates[0], dates.at(-1)],
    derived_from: steps.map((step) => ({ file: `${step.dir}/${file.candidate}`, bytes: step.bytes[key].length, sha256: sha256(step.bytes[key]) })),
  });
  console.log(`${file.asset}: ${entry.record_count} records, ${entry.bytes} bytes, status dates ${dates[0]}..${dates.at(-1)}`);
}

// Affordable-unit counts read from the official titles, one row per bundled ordinance.
const mattersBytes = await readFile(resolve(root, AFFORDABILITY_TITLES));
const agreementsBytes = Buffer.from(composed.pilotAgreements, 'utf8');
const affordability = composeAffordability({ mattersText: mattersBytes.toString('utf8'), agreementsText: composed.pilotAgreements });
const affordabilityBytes = Buffer.from(affordability.text, 'utf8');
await writeFile(resolve(root, 'public', AFFORDABILITY_ASSET), affordabilityBytes);
manifest.affordability = {
  ...manifest.affordability,
  asset: AFFORDABILITY_ASSET,
  format: 'csv',
  label: 'Newark tax abatement affordable-unit counts',
  record_count: affordability.rows,
  bytes: affordabilityBytes.length,
  sha256: sha256(affordabilityBytes),
  status_counts: affordability.counts,
  derived_from: [
    { file: AFFORDABILITY_TITLES, bytes: mattersBytes.length, sha256: sha256(mattersBytes) },
    { file: `public/${CATALOG_FILES.pilotAgreements.asset}`, bytes: agreementsBytes.length, sha256: sha256(agreementsBytes) },
  ],
};
console.log(`${AFFORDABILITY_ASSET}: ${affordability.rows} rows, ${JSON.stringify(affordability.counts)}`);
await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Updated ${manifestPath}`);
