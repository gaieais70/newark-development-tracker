import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'vite';

const contents = (item) => String(item.code ?? item.source ?? '');

test('production build emits a self-contained MapLibre worker that the app references', async () => {
  const result = await build({ logLevel: 'silent', build: { write: false } });
  const output = [result].flat().flatMap((bundle) => bundle.output);
  const workers = output.filter((item) => /maplibre-gl-worker[^/]*\.m?js$/.test(item.fileName));
  assert.ok(workers.length > 0, 'MapLibre resolves GeoJSON overlays through this file; without it no overlay renders');
  // Vite also emits a tiny chunk exporting the worker URL; the worker itself is the largest match.
  const worker = workers.reduce((largest, item) => (contents(item).length > contents(largest).length ? item : largest));
  assert.doesNotMatch(contents(worker), /["']\.\/maplibre-gl-shared/, 'the shared library must be bundled into the worker');
  const workerName = worker.fileName.split('/').at(-1);
  assert.ok(output.some((item) => item !== worker && item.fileName.endsWith('.js') && contents(item).includes(workerName)),
    'an application chunk must point MapLibre at the emitted worker');
});
