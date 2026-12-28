import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import { renderHome } from './src/home/render.js';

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

/** Writes the overview page into index.html, and its styles too, so the first screen needs one request. */
const overviewPage = () => {
  let data;
  return {
    name: 'overview-page',
    configResolved(config) { data = join(config.publicDir, 'data'); },
    transformIndexHtml: {
      order: 'post',
      async handler(html, { bundle }) {
        const read = async (name) => JSON.parse(await readFile(join(data, name), 'utf8'));
        const [municipalities, migration, actions, areas, pipeline, regional] = await Promise.all(['policy/municipalities.json', 'policy/migration.json', 'policy/actions.json',
          'policy/areas.geojson', 'regional/pipeline.json', 'regional/municipalities.json'].map(read));
        const towns = regional.municipalities.map(({ id, name }) => [id, name]);
        const page = html.replace('<!--overview-->', () => renderHome({ municipalities, migration, actions, areas, pipeline: { ...pipeline, towns } }));
        if (!bundle) return page;
        const scripts = Object.values(bundle).filter((file) => file.type === 'chunk' && ['browser', 'map-view', 'maplibre-gl'].includes(file.name)).map((file) => file.fileName);
        const hinted = page.replace('/*preload*/', () => `for (const name of ${JSON.stringify(scripts)}) document.head.append(Object.assign(document.createElement('link'), { rel: 'modulepreload', href: './' + name }));`);
        return hinted.replace(/<link rel="stylesheet"[^>]*href="\.\/([^"]+\.css)"[^>]*>/g, (tag, name) => {
          const style = bundle[name]?.source;
          return style ? `<style>${String(style).replace(/url\((["']?)\.?\/?(?=[\w-]+\.woff2)/g, 'url($1./assets/')}</style>` : tag;
        });
      },
    },
  };
};

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  plugins: [overviewPage(), compactData()],
});
