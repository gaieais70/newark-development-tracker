import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const manifest = JSON.parse(await readFile('data/manifests/source-snapshot.json', 'utf8'));

test('all eight base datasets match their recorded hashes', async () => {
  for (const { file, bytes, sha256 } of manifest.datasets) {
    const copy = await readFile(file);
    assert.equal(copy.length, bytes, `${file} byte length`);
    assert.equal(createHash('sha256').update(copy).digest('hex'), sha256, `${file} SHA-256`);
  }
});
