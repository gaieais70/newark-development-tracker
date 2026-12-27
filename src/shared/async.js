/**
 * Ensure an optional asynchronous source reaches a terminal state.
 * The original promise is intentionally not cancelled; callers receive a
 * bounded rejection and can continue rendering other sources.
 */
export function settleWithTimeout(task, { timeoutMs = 10000, label = 'Source', setTimeoutFn = globalThis.setTimeout, clearTimeoutFn = globalThis.clearTimeout } = {}) {
  if ((timeoutMs !== Infinity && !Number.isFinite(timeoutMs)) || timeoutMs < 0) throw new RangeError('timeoutMs must be a non-negative finite number.');
  const promise = Promise.resolve(task);
  if (timeoutMs === Infinity) return promise;
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeoutFn(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`${label} timed out after ${timeoutMs} ms.`));
    }, timeoutMs);
    promise.then((value) => {
      if (settled) return;
      settled = true;
      clearTimeoutFn(timer);
      resolve(value);
    }, (error) => {
      if (settled) return;
      settled = true;
      clearTimeoutFn(timer);
      reject(error);
    });
  });
}
