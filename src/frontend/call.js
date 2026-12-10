import { invoke } from '@forge/bridge';

export const CALL_TIMEOUT_MS = 25000;

/**
 * invoke() with a deadline. A resolver that throws rejects the promise, but a call
 * that never answers would leave the panel on its loading state forever. After the
 * deadline the caller gets an Error and shows a visible error instead.
 */
export function call(name, payload, timeoutMs = CALL_TIMEOUT_MS) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer from the app after ${Math.round(timeoutMs / 1000)} seconds.`)), timeoutMs);
  });
  return Promise.race([invoke(name, payload), deadline]).finally(() => clearTimeout(timer));
}

export function describeError(error) {
  const text = error && (error.message || String(error));
  return text ? String(text).slice(0, 300) : 'Unknown error.';
}
