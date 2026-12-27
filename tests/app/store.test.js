import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, initialState } from '../../src/app/store.js';

test('store actions preserve unrelated state and notify immutable snapshots', () => {
  const store = createStore(initialState);
  assert.equal(initialState.visible.housingSites, false, 'new tracker site points start hidden');
  const before = store.getState();
  let notifications = 0;
  const unsubscribe = store.subscribe((state) => {
    notifications += 1;
    assert.equal(state, store.getState());
  });
  store.dispatch({ type: 'SELECT', id: 'permit:one' });
  store.dispatch({ type: 'SET_LAYER', layer: 'oz', visible: true });
  store.dispatch({ type: 'SET_LAYER', layer: 'housingSites', visible: true });
  store.dispatch({ type: 'SET_RENDERER', renderer: 'isometric' });
  const after = store.getState();
  assert.equal(after.selectedId, 'permit:one');
  assert.equal(after.visible.oz, true);
  assert.equal(after.visible.housingSites, true);
  assert.equal(after.renderer, 'isometric');
  assert.deepEqual(after.permitFilter, before.permitFilter);
  assert.equal(before.selectedId, null);
  assert.equal(before.visible.oz, false, 'the map opens on projects, without zone shading');
  assert.equal(notifications, 4);
  unsubscribe();
  store.dispatch({ type: 'SET_BASEMAP', basemap: 'satellite' });
  assert.equal(notifications, 4);
});

test('state snapshots are deeply read-only', () => {
  const store = createStore(initialState);
  const original = store.getState();
  assert.throws(() => { original.visible.oz = true; }, TypeError);
  assert.throws(() => { original.imports.projects.push({ id: 'local' }); }, TypeError);
  store.dispatch({ type: 'SET_LAYER', layer: 'oz', visible: true });
  assert.equal(store.getState().visible.oz, true);
});

test('store validates actions and imports use the locked state keys', () => {
  const store = createStore(initialState);
  assert.throws(() => store.dispatch({ type: 'SET_RENDERER', renderer: 'globe' }), /Renderer/);
  assert.throws(() => store.dispatch({ type: 'SET_LAYER', layer: 'toString', visible: false }), /Layer/);
  assert.throws(() => store.dispatch({ type: 'SET_IMPORT', kind: 'constructor', records: [] }), /Import/);
  assert.throws(() => store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: ['invalid'] }), /identified record/);
  store.dispatch({ type: 'SET_IMPORT', kind: 'pilot-agreements', records: [{ id: 'a' }] });
  assert.deepEqual(store.getState().imports.pilotAgreements, [{ id: 'a' }]);
});

test('replacing an import clears selection when that record was removed', () => {
  const store = createStore(initialState);
  store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [{ id: 'project:one' }] });
  store.dispatch({ type: 'SELECT', id: 'project:one' });
  store.dispatch({ type: 'SET_IMPORT', kind: 'projects', records: [] });
  assert.equal(store.getState().selectedId, null);
});
