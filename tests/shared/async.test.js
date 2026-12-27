import test from 'node:test';
import assert from 'node:assert/strict';
import { settleWithTimeout } from '../../src/shared/async.js';

test('settleWithTimeout resolves a normal promise and clears its timer', async () => {
  let cleared = 0;
  const value = await settleWithTimeout(Promise.resolve('ok'), {
    timeoutMs: 20,
    setTimeoutFn: (fn, ms) => setTimeout(fn, ms),
    clearTimeoutFn: (id) => { cleared += 1; clearTimeout(id); },
  });
  assert.equal(value, 'ok');
  assert.equal(cleared, 1);
});

test('settleWithTimeout rejects a never-settling promise with a labeled timeout', async () => {
  await assert.rejects(
    settleWithTimeout(new Promise(() => {}), { timeoutMs: 1, label: 'ACS profile' }),
    /ACS profile timed out after 1 ms/,
  );
});
