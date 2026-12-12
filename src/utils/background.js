// Runs async work after an HTTP response without crashing on errors.
// On Vercel serverless functions, registers the promise with waitUntil() so it isn't frozen early.
import { waitUntil } from '@vercel/functions';
import { maskContacts } from './mask.js';

export function runInBackground(promise, label) {
  if (!promise || typeof promise.then !== 'function') return;

  const safePromise = promise.catch((err) => {
    const reason = maskContacts(err?.message || String(err));
    console.error(`[background] ${label} failed: ${reason}`);
  });

  if (process.env.VERCEL) {
    waitUntil(safePromise);
  }
}
