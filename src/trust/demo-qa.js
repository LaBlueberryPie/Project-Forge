/**
 * Bundled demo QA attestation (Sigstore bundle JSON).
 *
 * After Jonathon's one push (see demo/github/JONATHON-ONE-PUSH.md), replace
 * this file so webpack inlines the real attestation:
 *
 *   import { createRequire } from 'node:module';
 *   const require = createRequire(import.meta.url);
 *   export default require('./demo-qa.sigstore.json');
 *
 * Until then the app has no bundled attestation; a present rr-ship.zip yields
 * Can't verify (never a green package bind).
 */
export default null;
