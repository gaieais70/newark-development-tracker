import { readFile } from 'node:fs/promises';
import { validateRegional } from '../../src/features/desk/data.js';

const read = async (name) => JSON.parse(await readFile(new URL(`../../public/data/regional/${name}`, import.meta.url), 'utf8'));
export const readRaw = async () => ({ areas: await read('municipal-areas.geojson'), profiles: await read('municipalities.json'),
  stations: await read('stations.geojson'), pipeline: await read('pipeline.json'), opportunityZones: await read('opportunity-zones.geojson') });
export const readRegional = async () => validateRegional(await readRaw());
