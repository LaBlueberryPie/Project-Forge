# Package-binding demo addition (branch `package-binding`)

Use only after `PACKAGE_BINDING_READY` is true and `demo-qa.sigstore.json` is
the real GitHub-signed QA attestation for package A.

## Setup on a clean Jira site

1. Install Release Receipt via the share link (unchanged scopes).
2. Run the existing seed so RCPT releases and reports exist.
3. Open a **verified** release (build ids already match), or use the matching
   build demo ticket.
4. Attach **one** of the shipped files, renamed to `rr-ship.zip`:
   - `demo/packages/package-a.zip` → `rr-ship.zip` (should pass package bind)
   - `demo/packages/package-b.zip` → `rr-ship.zip` (should block)
5. Do **not** paste hashes. The app hashes the attachment itself.
6. The QA attestation is bundled in the app (`src/trust/demo-qa.sigstore.json`),
   so the judge does not attach it and does not wire CI.

## Three outcomes

| Attachment | Jira reports | Result |
|---|---|---|
| `package-a` as `rr-ship.zip` | green for this build | **Verified** (detail mentions package bytes match signed QA). Seal, then Done goes through. |
| `package-b` as `rr-ship.zip` | unchanged green | **Not verified: signed QA evidence belongs to a different package**. Gate blocks. |
| no `rr-ship.zip`, or untrusted/missing attestation | green | Without package: existing behaviour. With package but bad evidence: **Can't verify**. |

## Script lines (for the video)

> Same commit. Same Jira ticket. Same green report. Two packages.
> Package A is the one QA signed. Package B was built with different settings.
> Release Receipt hashes the file on the ticket and checks it against the
> GitHub-signed QA attestation. B is blocked. A goes through.

## Claims that change (only if this ships)

- Old: “does not hash deployable files” / “no call off Atlassian”
- New: “When `rr-ship.zip` is attached, hashes those bytes and verifies a
  GitHub-signed QA attestation offline (pinned Sigstore trusted root; no
  runtime call to GitHub).”
