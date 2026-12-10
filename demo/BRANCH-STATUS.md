# package-binding branch status

Frozen fallback: tag `fallback-2.15.0` (= 2.15.0 / `9f3dd4e` on `main`).

## What this branch adds

- Offline verification of a GitHub-signed **QA** attestation (`test-result/v0.1`)
  against the bytes of an attached `rr-ship.zip`, using `@sigstore/verify` and a
  pinned Sigstore public-good trusted root. No new Forge scopes. No egress.
- Three verdicts when a package is attached: match → Verified; wrong package →
  **Not verified: signed QA evidence belongs to a different package**;
  missing/untrusted → **Can't verify**.
- Releases **without** `rr-ship.zip` keep the 2.15.0 behaviour.
- Demo packages A/B (same commit, different build settings) under `demo/packages/`.
- GitHub one-push kit under `demo/github/` (Jonathon must run it).

## Not yet shippable

`PACKAGE_BINDING_READY` is **false**. There is no real GitHub-signed QA
attestation for package A on this box (cannot push to GitHub). Until Jonathon
completes `demo/github/JONATHON-ONE-PUSH.md`, do **not** replace 2.15.0 with
this upgrade for the Codegeist submission.

## Checks run

- `npm test` — 79 pass
- `npx eslint` — clean
- `forge lint` — no issues
- `npm run bundle-check` — pass
- `npm run ui-check` — pass

No production deploy, no reinstall, no new scopes, no Jira demo-data changes.
