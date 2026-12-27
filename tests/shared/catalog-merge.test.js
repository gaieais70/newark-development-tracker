import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeCatalog, unreplacedFeatures } from '../../src/shared/catalog-merge.js';

test('imported records follow bundled ones and replace bundled records with the same ID', () => {
  const bundled = [{ id: 'project:a', title: 'bundled a' }, { id: 'project:b', title: 'bundled b' }];
  const imported = [{ id: 'project:b', title: 'imported b' }, { id: 'project:c', title: 'imported c' }];
  assert.deepEqual(mergeCatalog(bundled, imported).map((record) => record.title), ['bundled a', 'imported b', 'imported c']);
  assert.equal(mergeCatalog(bundled, []), bundled, 'no imports keeps the bundled array identity for memoized views');
  assert.deepEqual(mergeCatalog(undefined, imported), imported);
});

test('records without IDs never replace each other', () => {
  assert.equal(mergeCatalog([{ title: 'one' }], [{ title: 'two' }]).length, 2);
  assert.equal(unreplacedFeatures([{ properties: {} }], [{ title: 'two' }]).length, 1);
});

test('bundled features are dropped only when an imported record has their app ID', () => {
  const features = [{ id: 'pilot:a', properties: { appId: 'pilot:a' } }, { id: 'pilot:b', properties: { appId: 'pilot:b' } }];
  assert.deepEqual(unreplacedFeatures(features, [{ id: 'pilot:a' }]).map((feature) => feature.id), ['pilot:b']);
});
