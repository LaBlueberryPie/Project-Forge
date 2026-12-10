# One push to unlock package binding

Release Receipt’s package-binding upgrade needs **one real GitHub-signed QA
attestation** for `package-a.zip`. We cannot push to GitHub from this box
(`gh` is not logged in; standing rule: do not create or push to GitHub repos).

## Why

- `actions/attest@v4` with `predicate-type: https://in-toto.io/attestation/test-result/v0.1`
  issues a Sigstore-signed in-toto attestation whose **subject digest** is the
  SHA-256 of package A’s bytes, and whose **predicate** says QA passed.
- The workflow **runs real QA** against package A before attesting: unzip it,
  confirm `COMMIT` matches `GITHUB_SHA`, confirm `build_setting=release`, and
  smoke-check `app.js` (`main()` returns `checkout-service release`). The
  predicate’s `result`, `passedTests`, and `failedTests` are derived from those
  checks — not hard-coded PASSED.
- That is distinct from default SLSA build provenance (`https://slsa.dev/provenance/v1`),
  which only says where the file was built.
- Public repos: attestations are free on all current GitHub plans.
- Private repos: GitHub Enterprise Cloud required.

## Steps (about 10 minutes)

1. Create a **public** GitHub repository (suggested: `staticsignal/release-receipt-demo`).
2. Copy into it:
   - `.github/workflows/qa-attest.yml` ← this folder’s `qa-attest.yml`
     (already sets `permissions: id-token: write`, `attestations: write`,
     `contents: read`; runs QA before `actions/attest@v4`; exits non-zero on
     QA failure so nothing is attested)
   - `demo/build-packages.mjs` ← `../build-packages.mjs`
     (builds A/B with a deterministic Node STORE zip; fails if `git rev-parse`
     cannot name the commit — no placeholders)
3. Push to `main` (or run the workflow via `workflow_dispatch`).
4. When the run finishes, get the Sigstore bundle (any one of these):
   - Download the `demo-packages` workflow artifact and take
     `package-a.sigstore.json` (copied from `steps.attest.outputs.bundle-path`).
   - Or:
     ```bash
     gh attestation download dist/package-a.zip -R OWNER/REPO \
       --predicate-type https://in-toto.io/attestation/test-result/v0.1
     ```
   - Or copy the path listed in `${RUNNER_TEMP}/created_attestation_paths.txt`
     from the job log.
5. Place the bundle at:
   `app/src/trust/demo-qa.sigstore.json`
6. Edit `app/src/trust/demo-qa.js` so webpack inlines it (do **not** `readFileSync`):
   ```js
   import { createRequire } from 'node:module';
   const require = createRequire(import.meta.url);
   export default require('./demo-qa.sigstore.json');
   ```
7. Edit `app/src/trust/policy.js`:
   ```js
   export const PACKAGE_BINDING_READY = true;
   export const EXPECTED_REPO = 'OWNER/REPO';
   export const EXPECTED_WORKFLOW_PATH = 'OWNER/REPO/.github/workflows/qa-attest.yml';
   ```
8. Re-copy `dist/package-a.zip` / `package-b.zip` into `app/demo/packages/` if
   the workflow rebuilt them (digests must match the attested subject). Also copy
   as `rr-ship-a.zip` / `rr-ship-b.zip` for the sealed A → B → A demo.
9. Run `npm test && npm run lint && npm run bundle-check && npm run ui-check`.

Do **not** self-sign or invent a fake GitHub attestation. Until steps 6–7,
`PACKAGE_BINDING_READY` stays false and a present `rr-ship.zip` yields
**Can't verify** — never a green package bind.

## Local QA check (no GitHub required)

From the app repo, after `node demo/build-packages.mjs` (fresh build at `HEAD`):

```bash
node demo/github/run-qa-check.mjs dist/package-a.zip   # exits 0 (PASSED)
node demo/github/run-qa-check.mjs dist/package-b.zip   # exits 1 (FAILED)
```

Those are the same checks the workflow runs before attesting.

The shipped demo zips under `demo/packages/` are frozen at commit `aa3c858`
(see `SHA256SUMS`). To check those without rebuilding:

```bash
EXPECTED_COMMIT=$(unzip -p demo/packages/package-a.zip COMMIT | tr -d '\n') \
  node demo/github/run-qa-check.mjs demo/packages/package-a.zip   # PASSED
EXPECTED_COMMIT=$(unzip -p demo/packages/package-a.zip COMMIT | tr -d '\n') \
  node demo/github/run-qa-check.mjs demo/packages/package-b.zip   # FAILED
```

Using bare `HEAD` against the frozen zips fails `commit-matches` — expected.

## Offline verify (what the Forge app does)

```bash
gh attestation trusted-root > trusted_root.jsonl   # already pinned in the app
gh attestation verify path/to/rr-ship.zip -R OWNER/REPO \
  --bundle path/to/demo-qa.sigstore.json \
  --custom-trusted-root trusted_root.jsonl \
  --predicate-type https://in-toto.io/attestation/test-result/v0.1 \
  --signer-workflow OWNER/REPO/.github/workflows/qa-attest.yml
```

The app uses `@sigstore/verify` with the same public-good trusted root pinned
in `src/trust/trusted_root.json` (**required via createRequire so the Forge bundle embeds
it** — no runtime `readFileSync`), so **no network call** and **no new Forge
egress or scopes**.

## Demo sequence after unlock

See `demo/docs/PACKAGE-BINDING-DEMO.md`: seal with package A, swap B (different
package message + gate block), swap A back (Verified, Done allowed). Missing or
untrusted evidence after sealing → **Can't verify**.

## Scope

The app verifies a GitHub-signed QA attestation offline against the attached
package's bytes and can block the Jira Done transition. It does not stop
deployments outside Jira.
