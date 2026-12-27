import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { normalizeOfficialMunicipalities } from '../src/core/data/official.js';
import { parseCatalogText } from '../src/core/data/imports.js';
import { normalizeHousingSites } from '../src/features/housing/data.js';
import { normalizeMunicipalAcs } from '../src/features/municipal-acs/data.js';
import { CATALOG_FILES, composeCatalogs, readCandidateSteps, referentialIssues } from './lib/compose-verified.mjs';
import { AFFORDABILITY_ASSET, AFFORDABILITY_TITLES, composeAffordability } from './lib/affordability-catalog.mjs';
import { privacyIssues } from './lib/privacy.mjs';
import { PERMIT_ASSET, PERMIT_FIELDS, PERMIT_MANIFEST, describePermits } from './fetch-permits.mjs';
import { validateRegional } from '../src/features/desk/data.js';
import { validatePolicy } from '../src/features/policy/data.js';

const root = process.cwd();

// Personal data must never be bundled: property owners, email addresses, and phone numbers.
for (const dir of ['public', 'data']) {
  for (const issue of await privacyIssues(resolve(root, dir))) assert.fail(issue);
}
console.log('OK privacy: no owner fields, email addresses, or phone numbers in the bundled data');

const manifestPath = resolve(root, 'data/manifests/source-snapshot.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
assert.equal(manifest.datasets.length, 8, 'source snapshot must list eight baseline datasets');

const parsed = new Map();
for (const entry of manifest.datasets) {
  if (entry.superseded_by) continue;
  const filename = entry.file.split('/').at(-1);
  const copyPath = resolve(root, 'public/data/raw', filename);
  const bytes = await readFile(copyPath);
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(bytes.length, entry.bytes, `${filename} byte length differs from the source snapshot`);
  assert.equal(digest, entry.sha256, `${filename} SHA-256 differs from the source snapshot`);
  parsed.set(filename, JSON.parse(bytes.toString('utf8')));
  console.log(`OK ${filename}: ${bytes.length} bytes sha256=${digest}`);
}

const officialManifest = JSON.parse(await readFile(resolve(root, 'data/manifests/official-boundary-source.json'), 'utf8'));
const officialBytes = await readFile(resolve(root, 'public/data/official/newark-harrison-cousub-2026.geojson'));
const officialHash = createHash('sha256').update(officialBytes).digest('hex');
assert.equal(officialBytes.length, officialManifest.bytes, 'official boundary byte size differs from its manifest');
assert.equal(officialHash, officialManifest.sha256, 'official boundary SHA-256 differs from its manifest');
assert.equal(officialManifest.vintage, '2026-01-01', 'unexpected official boundary vintage');
assert.deepEqual(officialManifest.expected_geoids, ['3401351000', '3401730210']);
const officialRaw = JSON.parse(officialBytes.toString('utf8'));
assert.equal(officialRaw.exceededTransferLimit, undefined, 'official boundary response indicates a transfer limit');
assert.equal(officialRaw.error, undefined, 'official boundary response contains a server error');
const officialNormalized = normalizeOfficialMunicipalities(officialRaw);
assert.deepEqual(officialNormalized.value.features.map((feature) => feature.properties.raw.GEOID), officialManifest.expected_geoids);
assert.deepEqual(officialNormalized.issues, []);
console.log(`OK official Newark/Harrison snapshot: ${officialBytes.length} bytes sha256=${officialHash}; vintage ${officialManifest.vintage}`);

const acsManifest = JSON.parse(await readFile(resolve(root, 'data/manifests/municipal-acs-source.json'), 'utf8'));
const acsBytes = await readFile(resolve(root, 'public/data/official/newark-harrison-acs5-2024.json'));
const acsHash = createHash('sha256').update(acsBytes).digest('hex');
assert.equal(acsBytes.length, acsManifest.snapshot.bytes, 'municipal ACS byte size differs from its manifest');
assert.equal(acsHash, acsManifest.snapshot.sha256, 'municipal ACS SHA-256 differs from its manifest');
assert.equal(acsManifest.source_files && Object.keys(acsManifest.source_files).length, 5, 'municipal ACS manifest must pin five Census sources');
const acsRaw = JSON.parse(acsBytes.toString('utf8'));
assert.deepEqual(Object.keys(acsRaw), ['schema', 'period', 'releaseDate', 'geography', 'rows']);
const acsNormalized = normalizeMunicipalAcs(acsRaw);
assert.deepEqual(acsNormalized.issues, []);
assert.deepEqual(acsNormalized.value.rows.map(({ geoId }) => geoId), ['0600000US3401351000', '0600000US3401730210']);
assert.deepEqual(acsNormalized.value.rows.map(({ metrics }) => [metrics.B01003.estimate, metrics.B01003.moe, metrics.B19013.estimate, metrics.B19013.moe, metrics.B25064.estimate, metrics.B25064.moe]), [
  [310178, 77, 52060, 1772, 1392, 21],
  [20369, 49, 93013, 12460, 2226, 94],
]);
console.log(`OK municipal ACS snapshot: ${acsBytes.length} bytes sha256=${acsHash}; two county subdivisions`);

const housingManifest = JSON.parse(await readFile(resolve(root, 'data/manifests/city-housing-sites-source.json'), 'utf8'));
const housingBytes = await readFile(resolve(root, 'public/data/official/city-housing-tracker-sites.geojson'));
const housingHash = createHash('sha256').update(housingBytes).digest('hex');
const expectedHousingFields = ['OBJECTID', 'MUN', 'ADDRESS', 'WARD', 'PROJ_ID', 'PZProjName', 'PAMS_PIN'];
const expectedHousingIdDigest = 'ace2698dfa1be3a20f4c8288725bcc8bfb15d4a2a28ef806e2907e5dce9adc5e';
assert.equal(housingManifest.bytes, housingBytes.length, 'housing snapshot byte size differs from its manifest');
assert.equal(housingManifest.sha256, housingHash, 'housing snapshot SHA-256 differs from its manifest');
assert.equal(housingManifest.record_count, 1216, 'unexpected housing tracker record count');
assert.equal(housingManifest.objectid_count, 1216, 'unexpected housing tracker OBJECTID count');
assert.equal(housingManifest.objectid_sha256, expectedHousingIdDigest, 'housing tracker OBJECTID profile differs from the verified ArcGIS snapshot');
assert.deepEqual(housingManifest.fields, expectedHousingFields);
const housingRaw = JSON.parse(housingBytes.toString('utf8'));
assert.equal(housingRaw.exceededTransferLimit, undefined, 'housing response indicates a transfer limit');
assert.equal(housingRaw.error, undefined, 'housing response contains a server error');
assert.equal(housingRaw.features.length, housingManifest.record_count, 'housing feature count differs from its manifest');
for (const [index, feature] of housingRaw.features.entries()) {
  assert.deepEqual(Object.keys(feature.properties ?? {}).sort(), [...expectedHousingFields].sort(), `housing feature ${index + 1} property schema`);
  assert.equal(feature.properties.MUN, '0714', `housing feature ${index + 1} municipality`);
}
const housingNormalized = normalizeHousingSites(housingRaw);
assert.equal(housingNormalized.value.records.length, housingManifest.record_count, 'housing normalized count differs from the manifest');
const housingIds = housingNormalized.value.records.map((record) => Number(record.sourceObjectId));
assert.equal(new Set(housingIds).size, housingIds.length, 'housing normalized IDs must be unique');
const housingIdDigest = createHash('sha256').update(JSON.stringify(housingIds)).digest('hex');
assert.equal(housingIdDigest, housingManifest.objectid_sha256, 'housing normalized OBJECTIDs differ from the live ID profile');
assert.deepEqual(housingNormalized.value.records.map(({ id }) => id), housingIds.map((id) => `housing-site:${id}`));
assert.deepEqual(housingNormalized.issues, []);
console.log(`OK City-linked housing tracker snapshot: ${housingBytes.length} bytes sha256=${housingHash}; ${housingNormalized.value.records.length} points; OBJECTIDs sha256=${housingIdDigest}`);

const verifiedManifest = JSON.parse(await readFile(resolve(root, 'data/manifests/verified-catalogs-source.json'), 'utf8'));
assert.deepEqual(Object.keys(verifiedManifest.files).sort(), ['pilot', 'pilotAgreements', 'projects']);
assert.ok(Array.isArray(verifiedManifest.composition) && verifiedManifest.composition.length >= 1, 'verified manifest must list its candidate composition');
const candidateSteps = await readCandidateSteps(verifiedManifest.composition, root);
const composedCatalogs = composeCatalogs(candidateSteps);
assert.deepEqual(referentialIssues(composedCatalogs), [], 'bundled ordinance catalog has broken cross-file references');
for (const [key, entry] of Object.entries(verifiedManifest.files)) {
  const bytes = await readFile(resolve(root, 'public', entry.asset));
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(entry.asset, CATALOG_FILES[key].asset, `${key} asset path differs from the composition`);
  assert.equal(bytes.length, entry.bytes, `${entry.asset} byte length differs from its manifest`);
  assert.equal(digest, entry.sha256, `${entry.asset} SHA-256 differs from its manifest`);
  assert.equal(entry.derived_from.length, candidateSteps.length, `${entry.asset} must pin one candidate file per composition step`);
  candidateSteps.forEach((step, index) => {
    const pin = entry.derived_from[index];
    assert.equal(pin.file, `${step.dir}/${CATALOG_FILES[key].candidate}`, `${entry.asset} candidate pin ${index + 1} names another file`);
    assert.equal(createHash('sha256').update(step.bytes[key]).digest('hex'), pin.sha256, `${pin.file} changed since ${entry.asset} was composed`);
  });
  assert.equal(bytes.toString('utf8'), composedCatalogs[key], `${entry.asset} is not the composition of its candidate files`);
  const parsed = parseCatalogText(entry.import_kind, bytes.toString('utf8'), entry.format);
  assert.deepEqual(parsed.issues, [], `${entry.asset} has import validation issues`);
  assert.equal(parsed.value.records.length, entry.record_count, `${entry.asset} record count differs from its manifest`);
  const dates = parsed.value.records.map((record) => record.asOf).sort();
  assert.deepEqual([dates[0], dates.at(-1)], entry.as_of_range, `${entry.asset} status date range differs from its manifest`);
  assert.ok(parsed.value.records.every((record) => /^https:\/\/webapi\.legistar\.com\/v1\/newark\/matters\/\d+$/.test(record.sourceUrl)),
    `${entry.asset} cites a source other than a Newark Legistar matter`);
  console.log(`OK bundled ${entry.label}: ${bytes.length} bytes sha256=${digest}; ${parsed.value.records.length} records; status dates ${dates[0]}..${dates.at(-1)}`);
}

const affordabilityEntry = verifiedManifest.affordability;
assert.equal(affordabilityEntry?.asset, AFFORDABILITY_ASSET, 'verified manifest must pin the affordable-unit file');
const affordabilityBytes = await readFile(resolve(root, 'public', AFFORDABILITY_ASSET));
const affordabilityDigest = createHash('sha256').update(affordabilityBytes).digest('hex');
assert.equal(affordabilityBytes.length, affordabilityEntry.bytes, `${AFFORDABILITY_ASSET} byte length differs from its manifest`);
assert.equal(affordabilityDigest, affordabilityEntry.sha256, `${AFFORDABILITY_ASSET} SHA-256 differs from its manifest`);
const mattersBytes = await readFile(resolve(root, AFFORDABILITY_TITLES));
assert.equal(createHash('sha256').update(mattersBytes).digest('hex'), affordabilityEntry.derived_from[0].sha256,
  `${AFFORDABILITY_TITLES} changed since ${AFFORDABILITY_ASSET} was composed`);
const recomposedAffordability = composeAffordability({ mattersText: mattersBytes.toString('utf8'), agreementsText: composedCatalogs.pilotAgreements });
assert.equal(affordabilityBytes.toString('utf8'), recomposedAffordability.text, `${AFFORDABILITY_ASSET} is not the title reading of the bundled ordinances`);
assert.equal(recomposedAffordability.rows, verifiedManifest.files.pilotAgreements.record_count, 'affordable-unit file must have one row per bundled ordinance');
assert.deepEqual(recomposedAffordability.counts, affordabilityEntry.status_counts, `${AFFORDABILITY_ASSET} status counts differ from its manifest`);
console.log(`OK bundled affordable-unit counts: ${affordabilityBytes.length} bytes sha256=${affordabilityDigest}; ${JSON.stringify(recomposedAffordability.counts)}`);

const permitsManifest = JSON.parse(await readFile(resolve(root, PERMIT_MANIFEST), 'utf8'));
const permitBytes = await readFile(resolve(root, PERMIT_ASSET));
assert.equal(permitBytes.length, permitsManifest.bytes, 'permits byte length differs from their manifest');
assert.equal(createHash('sha256').update(permitBytes).digest('hex'), permitsManifest.sha256, 'permits SHA-256 differs from their manifest');
const permitData = JSON.parse(permitBytes.toString('utf8'));
assert.deepEqual([permitData.source_url, permitData.as_of], [permitsManifest.source_url, permitsManifest.received_through], 'permits must name their source and date');
assert.ok(permitsManifest.publisher && permitsManifest.license && permitsManifest.retrieved_at, 'permits manifest must record the publisher, license, and retrieval date');
const permits = permitData.features;
for (const { properties } of permits) {
  const extra = Object.keys(properties).filter((key) => !PERMIT_FIELDS.includes(key));
  assert.deepEqual(extra, [], `permit ${properties.permitno} has fields outside the allowed list, which excludes owners and contacts`);
}
assert.doesNotMatch(permitBytes.toString('utf8'), /[\w.+-]+@[\w-]+\.\w+|\(\d{3}\) ?\d{3}-\d{4}/, 'permits hold an email address or phone number');
for (const [key, value] of Object.entries(describePermits(permits))) assert.deepEqual(value, permitsManifest[key], `permits ${key} differs from their manifest`);
assert.equal(permits.length + permitsManifest.unlocated_count, permitsManifest.source_record_count, 'permits and unmatched permits must add up to the source count');
const rent = parsed.get('zillow_rent.json');
const rentDates = rent.map(({ date }) => date).sort();
const tractFeatures = parsed.get('tracts.geojson').features;
const censusRows = parsed.get('census_data.json');
const censusKeys = new Set(censusRows.map(({ tract }) => String(tract).padStart(6, '0')));
const geoTracts = new Set(tractFeatures.map(({ properties }) => String(properties.TRACT).padStart(6, '0')));
const unmatched = [...censusKeys].filter((tract) => !geoTracts.has(tract)).sort();

assert.equal(rent.length, 134, 'unexpected rent observation count');
assert.deepEqual([rentDates[0], rentDates.at(-1)], ['2015-01-31', '2026-02-28']);
assert.equal(tractFeatures.length, 211, 'unexpected supplied Essex tract polygon count');
assert.equal(censusKeys.size, 212, 'unexpected distinct census tract key count');
assert.deepEqual(unmatched, ['002201'], 'unexpected tract crosswalk mismatch');

console.log(`OK permits: ${permits.length}; dates ${permitsManifest.permit_date_range.join('..')}; received by the state through ${permitsManifest.received_through}`);
console.log(`Rent observations: ${rent.length}; months ${rentDates[0].slice(0, 7)}..${rentDates.at(-1).slice(0, 7)}`);
console.log(`Tracts: ${tractFeatures.length} supplied Essex polygons; ${censusKeys.size} census tract keys; unmatched ${unmatched.join(', ')}`);

async function readManifest(name) {
  const manifest = JSON.parse(await readFile(resolve(root, `data/manifests/${name}`), 'utf8'));
  const raw = {};
  for (const [key, entry] of Object.entries(manifest.files)) {
    const bytes = await readFile(resolve(root, entry.file));
    assert.equal(bytes.length, entry.bytes, `${entry.file} byte length differs from its manifest`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256, `${entry.file} SHA-256 differs from its manifest`);
    raw[key] = JSON.parse(bytes.toString('utf8'));
  }
  return raw;
}
const regional = validateRegional(await readManifest('regional-source.json'));
assert.equal(regional.municipalities.length, 13, 'regional coverage must be Newark and the 12 Hudson County municipalities');
console.log(`OK regional files: ${regional.municipalities.length} municipalities, ${regional.stations.length} stations, ${regional.pipeline.length} pipeline projects`);

const policy = validatePolicy(await readManifest('policy-source.json'));
assert.equal(policy.towns.length, 219, 'policy coverage must be every municipality in the seven counties');
console.log(`OK policy files: ${policy.towns.length} municipalities, ${policy.actions.length} laws, bills, and votes reviewed ${policy.reviewedOn}`);
