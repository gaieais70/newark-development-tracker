import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineConfig } from 'vite';

const DECIMALS = 1e6; // six decimal places of a degree is about 10 cm
const round = (value) => (Array.isArray(value) ? value.map(round) : Math.round(value * DECIMALS) / DECIMALS);

/**
 * Shrinks the outline files in the built site: no spacing, and outlines to six decimals. Points keep their exact
 * coordinates because exports include them, and the hashed source files in public/ are not touched.
 */
export function compactGeoJson(text) {
  const data = JSON.parse(text);
  for (const { geometry } of data.features ?? []) if (/Polygon$/.test(geometry?.type)) geometry.coordinates = round(geometry.coordinates);
  return JSON.stringify(data);
}

const compactData = () => {
  let folder;
  return {
    name: 'compact-data',
    apply: 'build',
    configResolved(config) { folder = join(config.root, config.build.outDir, 'data'); },
    async closeBundle() {
      const names = await readdir(folder, { recursive: true }).catch(() => []); // a build without output has no data
      await Promise.all(names.filter((name) => /\.(geo)?json$/.test(name)).map(async (name) => {
        const path = join(folder, name);
        await writeFile(path, compactGeoJson(await readFile(path, 'utf8')));
      }));
    },
  };
};

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  plugins: [compactData()],
});
