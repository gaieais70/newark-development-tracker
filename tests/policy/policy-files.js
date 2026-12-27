import { readFile } from 'node:fs/promises';
import { validatePolicy } from '../../src/features/policy/data.js';

const read = async (name) => JSON.parse(await readFile(new URL(`../../public/data/policy/${name}`, import.meta.url), 'utf8'));
export const readPolicyRaw = async () => ({ municipalities: await read('municipalities.json'), migration: await read('migration.json'), actions: await read('actions.json'), areas: await read('areas.geojson') });
export const readPolicy = async () => validatePolicy(await readPolicyRaw());
