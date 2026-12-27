// Reports what has gone stale: live services that stopped answering or changed fields, and bundled files past their review age.
// Run weekly by .github/workflows/sources.yml, or by hand with `npm run check:sources`. Exits 1 when anything needs attention.

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { lookupSite } from '../src/features/desk/live.js';
import { findLots } from '../src/features/desk/find.js';
import { nearbySales } from '../src/features/desk/sales.js';
import { validateRegional } from '../src/features/desk/data.js';

const REVIEW_DAYS = 180;
const POLICY_REVIEW_DAYS = 45;
const read = async (path) => JSON.parse(await readFile(new URL(`../${path}`, import.meta.url), 'utf8'));
const manifest = await read('data/manifests/regional-source.json');
const files = Object.fromEntries(await Promise.all(Object.entries(manifest.files).map(async ([key, entry]) => [key, await read(entry.file)])));
const regional = validateRegional(files);
const problems = [];
const report = (ok, name, detail) => { console.log(`${ok ? 'OK  ' : 'LOOK'} ${name}: ${detail}`); if (!ok) problems.push(name); };
const attempt = async (name, work) => { try { report(...(await work())); } catch (error) { report(false, name, error.message); } };

async function unchanged(url, sha256) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex') === sha256;
}

const days = Math.floor((Date.now() - Date.parse(regional.checkedOn)) / 86400000);
report(days <= REVIEW_DAYS, 'Municipal rules, tax rates, and pipeline', `last reviewed ${regional.checkedOn}, ${days} days ago (review every ${REVIEW_DAYS})`);

const policy = await read('data/manifests/policy-source.json');
const { reviewed_on: policyReviewed } = await read(policy.files.actions.file);
const policyDays = Math.floor((Date.now() - Date.parse(policyReviewed)) / 86400000);
report(policyDays <= POLICY_REVIEW_DAYS, 'Housing laws and votes', `last reviewed ${policyReviewed}, ${policyDays} days ago (review every ${POLICY_REVIEW_DAYS})`);

// Points with a known record: Newark block 1992 lot 14, Journal Square, and central Hoboken.
await Promise.all([
  attempt('Lot lookup, Newark', async () => {
    const live = await lookupSite([-74.156, 40.729], { municipalityId: 'newark' });
    const failed = Object.entries(live).filter(([, check]) => check?.ok === false).map(([key, check]) => `${key} (${check.note})`);
    const lot = live.parcel.value;
    return [!failed.length && lot?.block === '1992' && lot.lotSqft > 2000, 'Lot lookup, Newark', failed.length ? `failed: ${failed.join(', ')}` : `block ${lot?.block}, tax records published ${lot?.published}`];
  }),
  ...[['newark', [-74.156, 40.729]], ['jersey-city', [-74.0629, 40.7335]], ['hoboken', [-74.0324, 40.745]]].map(([municipalityId, point]) => attempt(`Zoning, ${municipalityId}`, async () => {
    const { zoning } = await lookupSite(point, { municipalityId });
    return [Boolean(zoning.ok && zoning.value?.zone), `Zoning, ${municipalityId}`, zoning.ok ? `zone ${zoning.value?.zone}` : zoning.note];
  })),
  attempt('Nearby sales', async () => {
    const { sales } = await nearbySales([-74.156, 40.729]);
    return [sales.length > 10, 'Nearby sales', `${sales.length} sales, newest ${sales[0]?.date}`];
  }),
  attempt('Site search', async () => {
    const { rows, floodNote } = await findLots({ town: 'newark', types: ['vacant'], minSqft: 10000 }, { regional });
    return [rows.length > 20 && !floodNote, 'Site search', `${rows.length} vacant Newark lots${floodNote ? `; flood failed: ${floodNote}` : ''}`];
  }),
  attempt('Opportunity Zone list', async () => {
    const entry = manifest.files.opportunityZones;
    const same = await unchanged(entry.source_url, entry.source_sha256);
    return [same, 'Opportunity Zone list', same ? 'unchanged' : 'the published list has changed: rebuild the tract file'];
  }),
  attempt('State rent control survey', async () => {
    const entry = policy.inputs.find(({ url }) => url === policy.files.municipalities.source_url);
    const same = await unchanged(entry.url, entry.sha256);
    return [same, 'State rent control survey', same ? 'unchanged' : 'the published survey has changed: run npm run fetch:policy'];
  }),
]);

console.log(problems.length ? `\n${problems.length} to look at: ${problems.join('; ')}` : '\nAll sources answer and are within their review age.');
process.exitCode = problems.length ? 1 : 0;
