/**
 * Bundled demo QA attestation (Sigstore bundle JSON), as an ES module.
 *
 * After Jonathon's one push (see demo/github/JONATHON-ONE-PUSH.md), run
 * demo/github/install-attestation.mjs. It checks the downloaded bundle against
 * package A and regenerates this file as `export default { ... }` so the
 * Forge bundle inlines it. Do not hand-edit this into a runtime JSON require:
 * the Forge bundler would leave that as a path that does not exist in Forge.
 *
 * Until then the app has no bundled attestation; a present rr-ship.zip yields
 * Can't verify (never a green package bind).
 */
export default null;
