# Trust material (inlined into the Forge bundle)

- `trusted_root.json` — Sigstore public-good trusted root. Loaded via
  `createRequire(...).require('./trusted_root.json')` so webpack embeds it.
  Do not `readFileSync` it from `import.meta.url` (Forge has no source tree).
- `demo-qa.js` — exports the bundled demo QA attestation, or `null` until
  Jonathon's one GitHub push produces `demo-qa.sigstore.json`. Then switch it to
  `createRequire(...).require('./demo-qa.sigstore.json')` so webpack inlines that too.
- `policy.js` — expected GitHub Actions signer identity.
