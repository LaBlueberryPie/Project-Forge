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

## Fail-closed edges (this polish pass)

- Several `rr-ship.zip` / `rr-qa.sigstore.json` attachments → **Can't verify**
  (ambiguous; no arbitrary pick).
- Empty or oversized package (metadata or bytes; cap 32 MiB) → **Can't verify**.
- Package download HTTP error, redirect, or JSON body → **Can't verify**.
- Invalid JSON attestation, provenance-only attestation, or wrong workflow
  signer → never green.
- Sealed A → remove package → **Can't verify**: “The receipt was sealed with package
  sha256:…, but no package is attached now.” No “Seal a new receipt” button, the gate
  blocks Done, and `sealRelease` refuses to store a receipt without a package digest
  when the stored receipt had one. Re-add A → Verified, intact. Sealed A → B →
  different-package story (unchanged). Receipts that never had a package digest keep
  2.15.0 behaviour.
- Attached `rr-qa.sigstore.json` is read with a separate attestation download check
  that accepts a JSON body (any content-type). The package download still rejects
  JSON error bodies. Invalid JSON attestations → Can't verify.
- Releases without `rr-ship.zip` keep the 2.15.0 panel/gate behaviour.

## Checks run (review fixes: attestation JSON download, removed-package re-seal)

- `npm test` — 101 pass
- `npx eslint .` — clean
- `forge lint -e development` — no issues
- `npm run bundle-check` — includes load with `src/trust` hidden
- `npm run ui-check` — pass

## Earlier checks

- `npm test` — 92 pass
- `npx eslint` — clean
- `FORGE_DISABLE_ANALYTICS=true npx forge lint -e development` — no issues
- `npm run bundle-check` — includes no baked `/home`/`/workspace` paths, trust
  inlined, load with `src/trust` hidden
- `npm run ui-check` — pass
- `node demo/github/run-qa-check.mjs` against A (pass) and B (fail)
- Workflow YAML parses

No production deploy, no reinstall, no new scopes, no Jira demo-data changes.
The upgrade still needs Jonathon's one GitHub push before it can replace 2.15.0.
