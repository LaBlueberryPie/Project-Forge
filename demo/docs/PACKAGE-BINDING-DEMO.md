# Package-binding demo addition (branch `package-binding`)

Use only after `PACKAGE_BINDING_READY` is true and `demo-qa.sigstore.json` is
the real GitHub-signed QA attestation for package A (installed by
`demo/github/install-attestation.mjs`, which writes `src/trust/demo-qa.js` as a
static ES module so webpack inlines it).

## Setup on a clean Jira site

1. Install Release Receipt via the share link (unchanged scopes).
2. Run the existing seed so RCPT releases and reports exist.
3. Open a **verified** release (build ids already match), or use the matching
   build demo ticket.
4. Attach **one** of the shipped files, renamed to `rr-ship.zip`:
   - `demo/packages/package-a.zip` → `rr-ship.zip` (should pass package bind)
   - `demo/packages/package-b.zip` → `rr-ship.zip` (should block)
5. Do **not** paste hashes. The app hashes the attachment itself.
   Attach exactly one `rr-ship.zip` (case-insensitive; surrounding spaces are
   trimmed). Several files with that name are ambiguous and yield **Can't verify**.
6. The QA attestation is bundled in the app (`src/trust/demo-qa.sigstore.json`,
   inlined as the ES module `src/trust/demo-qa.js`, so Forge never reads it from disk), so the judge does not attach it
   and does not wire CI.

## Three outcomes (before sealing)

| Attachment | Jira reports | Result |
|---|---|---|
| `package-a` as `rr-ship.zip` | green for this build | **Verified** (detail mentions package bytes match signed QA). Seal, then Done goes through. |
| `package-b` as `rr-ship.zip` | unchanged green | **Not verified: signed QA evidence belongs to a different package**. Gate blocks. |
| no `rr-ship.zip`, or untrusted/missing attestation | green | Without package: existing behaviour. With package but bad evidence: **Can't verify**. |

## Sealed A → B → A (the demo judges should replay)

This is the sharper story: the signed QA evidence is still valid, but it belongs
to the wrong package.

1. Attach **package A** as `rr-ship.zip`. Panel shows **Verified**. Seal the receipt.
2. Transition to Done → allowed. The gate only runs on a transition into Done,
   so move the issue back out of Done before the next attempt.
3. Remove A. Attach **package B** as `rr-ship.zip` (same commit, different build settings).
4. Panel and gate show **Not verified: signed QA evidence belongs to a different package**.
   What changed includes a line like:
   `The package attached now, sha256:…, is not the package the receipt was sealed with, sha256:….`
   Done is blocked. This is **not** “Receipt broken: digest is no longer present”.
5. Swap **A** back in as `rr-ship.zip`. Panel returns to **Verified**, seal intact, Done allowed.
6. If after sealing you attach a package but the attestation is missing or untrusted,
   the panel and gate say **Can't verify**.

## Script lines (for the video)

> Same commit. Same Jira ticket. Same green report. Two packages.
> Package A is the one QA signed. Package B was built with different settings.
> Release Receipt hashes the file on the ticket and checks it against the
> GitHub-signed QA attestation. Seal on A. Swap in B — blocked: evidence is
> still valid, but for a different package. Swap A back — Verified, Done goes through.

## Claims that change (only if this ships)

- Old: “does not hash deployable files” / “no call off Atlassian”
- New: “When `rr-ship.zip` is attached, hashes those bytes and verifies a
  GitHub-signed QA attestation offline (pinned Sigstore trusted root; no
  runtime call to GitHub).”

## Scope (keep claims tight)

Release Receipt verifies a GitHub-signed QA attestation **offline** against the
bytes of `rr-ship.zip` on the Jira ticket. It blocks the Jira transition to Done
when that check fails. It does **not** stop deployments outside Jira, and it
does not replace your CI or deploy pipeline.
