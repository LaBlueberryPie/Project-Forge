# One push to unlock package binding

Release Receipt’s package-binding upgrade needs **one real GitHub-signed QA
attestation** for `package-a.zip`. We cannot push to GitHub from this box
(`gh` is not logged in; standing rule: do not create or push to GitHub repos).

## Why

- `actions/attest@v4` with `predicate-type: https://in-toto.io/attestation/test-result/v0.1`
  issues a Sigstore-signed in-toto attestation whose **subject digest** is the
  SHA-256 of package A’s bytes, and whose **predicate** says QA passed.
- That is distinct from default SLSA build provenance (`https://slsa.dev/provenance/v1`),
  which only says where the file was built.
- Public repos: attestations are free on all current GitHub plans.
- Private repos: GitHub Enterprise Cloud required.

## Steps (about 10 minutes)

1. Create a **public** GitHub repository (suggested: `staticsignal/release-receipt-demo`).
2. Copy into it:
   - `.github/workflows/qa-attest.yml` ← this folder’s `qa-attest.yml`
   - `demo/build-packages.mjs` ← `../build-packages.mjs`
3. Push to `main` (or run the workflow via `workflow_dispatch`).
4. When the run finishes:
   ```bash
   gh attestation download dist/package-a.zip -R OWNER/REPO \
     --predicate-type https://in-toto.io/attestation/test-result/v0.1
   ```
   Or copy the `.sigstore.json` / bundle path listed in
   `${RUNNER_TEMP}/created_attestation_paths.txt` from the job log / artifact.
5. Place the bundle at:
   `app/src/trust/demo-qa.sigstore.json`
6. Edit `app/src/trust/policy.js`:
   ```js
   export const PACKAGE_BINDING_READY = true;
   export const EXPECTED_REPO = 'OWNER/REPO';
   export const EXPECTED_WORKFLOW_PATH = 'OWNER/REPO/.github/workflows/qa-attest.yml';
   ```
7. Re-copy `dist/package-a.zip` / `package-b.zip` into `app/demo/packages/` if
   the workflow rebuilt them (digests must match the attested subject).
8. Run `npm test && npm run lint && npm run bundle-check && npm run ui-check`.

Do **not** self-sign or invent a fake GitHub attestation. Until step 6,
`PACKAGE_BINDING_READY` stays false and a present `rr-ship.zip` yields
**Can't verify** — never a green package bind.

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
in `src/trust/trusted_root.json`, so **no network call** and **no new Forge
egress or scopes**.
