import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const manifest = JSON.parse(await readFile('data/manifests/source-snapshot.json', 'utf8'));

test('raw copies not since refreshed match baseline bytes', async () => {
  for (const { file, bytes, sha256, superseded_by: supersededBy } of manifest.datasets) {
    if (supersededBy) continue;
    const copyPath = file.replace('src/data/', 'public/data/raw/');
    const copy = await readFile(copyPath);
    assert.equal(copy.length, bytes, `${copyPath} byte length`);
    assert.equal(createHash('sha256').update(copy).digest('hex'), sha256, `${copyPath} SHA-256`);
  }
});
