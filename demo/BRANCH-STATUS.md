# package-binding branch status

Frozen fallback: tag `fallback-2.15.0` (= 2.15.0 / `9f3dd4e` on `main`).

## What this branch adds

- Offline verification of a GitHub-signed **QA** attestation (`test-result/v0.1`)
  against the bytes of an attached `rr-ship.zip`, using `@sigstore/verify` and a
  pinned Sigstore public-good trusted root. No new Forge scopes. No egress.
- Trusted root (and later the demo QA attestation) is **inlined by webpack** via
  `createRequire(...).require('./….json')` — not `readFileSync` from
  `import.meta.url` (that path is baked at build time and does not exist in Forge).
- Three verdicts when a package is attached: match → Verified; wrong package →
  **Not verified: signed QA evidence belongs to a different package**;
  missing/untrusted → **Can't verify**.
- Sealed A → attach B keeps the different-package story (not “Receipt broken:
  digest is no longer present”). Swap A back → Verified, seal intact, Done allowed.
- Releases **without** `rr-ship.zip` keep the 2.15.0 behaviour.
- Demo packages A/B (same real git commit, different build settings) under
  `demo/packages/`, built with a deterministic Node STORE zip (`demo/build-packages.mjs`
  fails loudly if `git rev-parse` cannot name the commit).
- GitHub one-push kit under `demo/github/` (Jonathon must run it). The workflow
  runs real QA against package A before attesting; the predicate’s result and
  passed/failed tests come from those checks.

## Not yet shippable

`PACKAGE_BINDING_READY` is **false**. There is no real GitHub-signed QA
attestation for package A on this box (cannot push to GitHub). Until Jonathon
completes `demo/github/JONATHON-ONE-PUSH.md`, do **not** replace 2.15.0 with
this upgrade for the Codegeist submission.

## Checks run

- `npm test` — pass
- `npx eslint` — clean
- `FORGE_DISABLE_ANALYTICS=true npx forge lint -e development` — no issues
- `npm run bundle-check` — pass
- `npm run ui-check` — pass
- Bundle isolation proof: Forge webpack bundle loads with `src/trust` hidden;
  cli/cli provenance fixture verifies offline from the bundled trusted root.

No production deploy, no reinstall, no new scopes, no Jira demo-data changes.
