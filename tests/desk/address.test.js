import test from 'node:test';
import assert from 'node:assert/strict';
import { findAddress, parseCoordinates } from '../../src/features/desk/address.js';

const answer = (body, ok = true) => async () => ({ ok, status: ok ? 200 : 500, json: async () => body });

test('an address becomes a point, and coordinates need no lookup', async () => {
  let asked = '';
  const fetchImpl = async (url) => { asked = url; return answer({ candidates: [{ address: '280 Grove Street, Jersey City', score: 100, location: { x: -74.043, y: 40.717 } }] })(); };
  assert.deepEqual((await findAddress('280 Grove St & 1st, Jersey City', { fetchImpl })).point, [-74.043, 40.717]);
  assert.equal(new URL(asked).searchParams.get('SingleLine'), '280 Grove St & 1st, Jersey City');
  assert.deepEqual((await findAddress('40.7178, -74.0431', { fetchImpl: () => assert.fail('no request') })).point, [-74.0431, 40.7178]);
  assert.equal(parseCoordinates('140, -74'), null);
});

test('a weak match, no match, and a failed service each say what to do next', async () => {
  await assert.rejects(findAddress('1 Nowhere Road', { fetchImpl: answer({ candidates: [] }) }), /No match/);
  await assert.rejects(findAddress('1 Nowhere Road', { fetchImpl: answer({ candidates: [{ score: 60, location: { x: 1, y: 1 } }] }) }), /No match/);
  await assert.rejects(findAddress('1 Nowhere Road', { fetchImpl: answer({}, false) }), /did not answer/);
  await assert.rejects(findAddress('1 Nowhere Road', { fetchImpl: answer({ error: { code: 500 } }) }), /did not answer/);
  await assert.rejects(findAddress('ab'), /street address and town/);
});
