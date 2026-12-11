# Trust material (inlined into the Forge bundle)

Everything here is reached by **static ES imports** only. The Forge bundler
(webpack) does not inline `createRequire(import.meta.url)` requires: it writes
the build machine's absolute path into the bundle and requires the file at
runtime, where it does not exist, so the resolver and the validator fail to
load. `readFileSync` has the same problem. `npm run bundle-check` and
`test/ship-state.test.js` fail if either comes back.

- `trusted_root.json`: Sigstore public-good trusted root (`gh attestation
  trusted-root`), pinned. The source of truth.
- `trusted-root.js`: generated ES module of the file above; this is what the
  app imports. Regenerate after changing the JSON:
  `node scripts/trust/json-module.mjs src/trust/trusted_root.json src/trust/trusted-root.js "Sigstore public-good trusted root (gh attestation trusted-root), pinned."`
- `demo-qa.js`: exports the bundled demo QA attestation, or `null` until
  Jonathon's one GitHub push. `demo/github/install-attestation.mjs` verifies
  the real bundle and regenerates this file as an ES module (and keeps the raw
  bundle as `demo-qa.sigstore.json` for reference).
- `policy.js`: ship flag and expected GitHub Actions signer identity.
