# package-binding branch status

Frozen fallback: 2.15.0 at `9f3dd4e`, as tag `fallback-2.15.0` in the zip and branch `release/2.15.0` on GitHub. Since 21 Dec 2026 `main` follows production (`rovo-agent`).

## What this branch adds

- Offline verification of a GitHub-signed **QA** attestation (`test-result/v0.1`)
  against the bytes of an attached `rr-ship.zip`, using `@sigstore/verify` and a
  pinned Sigstore public-good trusted root. No new Forge scopes. No egress.
- Trusted root (and later the demo QA attestation) is **inlined by webpack** as
  static ES modules (`src/trust/trusted-root.js`, `src/trust/demo-qa.js`). Not
  `createRequire(import.meta.url)` and not `readFileSync`: webpack bakes the build
  path into the bundle for both, and that path does not exist in Forge (see the
  bundling fix round below).
- Three verdicts when a package is attached: match → Verified; wrong package →
  **Not verified: signed QA evidence belongs to a different package**;
  missing/untrusted → **Can't verify**.
- Sealed A → attach B keeps the different-package story (not “Receipt broken:
  digest is no longer present”). Swap A back → Verified, seal intact, Done allowed.
- Releases **without** `rr-ship.zip` keep the 2.15.0 behaviour.
- Demo packages A/B (same real git commit `aa3c858`, different build settings) under
  `demo/packages/`, built with a deterministic Node STORE zip (`demo/build-packages.mjs`
  fails loudly if `git rev-parse` cannot name the commit). Digests are fixed in
  `demo/packages/SHA256SUMS`; do not rebuild them casually (rebuild changes digests
  and the eventual attested subject).
- GitHub one-push kit under `demo/github/` (Jonathon must run it). The workflow
  runs real QA against package A before attesting; the predicate’s result and
  passed/failed tests come from those checks.

## Not yet shippable

`PACKAGE_BINDING_READY` is **false**. There is no real GitHub-signed QA
attestation for package A on this box (cannot push to GitHub). Until Jonathon
completes `demo/github/JONATHON-ONE-PUSH.md`, do **not** replace 2.15.0 with
this upgrade for the Codegeist submission.

## Fail-closed edges

- Several `rr-ship.zip` / `rr-qa.sigstore.json` attachments → **Can't verify**
  (ambiguous; no arbitrary pick). Filenames match case-insensitively after trim;
  unicode lookalikes do not match.
- Empty or oversized package (metadata or bytes; cap 32 MiB) → **Can't verify**.
- Downloaded byte length ≠ Jira attachment size metadata → **Can't verify**.
- Package download HTTP error (incl. 401/403/404/500), redirect, or JSON body →
  **Can't verify**.
- Invalid JSON attestation, provenance-only attestation, array/multi-statement
  payload, subject without sha256, or wrong workflow signer → never green.
- Sealed A → remove package → **Can't verify**: “The receipt was sealed with package
  sha256:…, but no package is attached now.” No “Seal a new receipt” button, the gate
  blocks Done, and `sealRelease` refuses to store a receipt without a package digest
  when the stored receipt had one. Re-add A → Verified, intact. Sealed A → B →
  different-package story (unchanged).
- Sealed A → unreadable package (ambiguous / HTTP error) → **Can't verify** with the
  read-failure detail; What changed does **not** claim the digest is “no longer present”.
- Attached `rr-qa.sigstore.json` is read with a separate attestation download check
  that accepts a JSON body (any content-type). The package download still rejects
  JSON error bodies. Invalid JSON attestations → Can't verify.
- Corrupt non-string `packageDigest` in the stored receipt → receipt unreadable
  (**Can't verify**), never a crash and never classic Verified.
- Releases without `rr-ship.zip` keep the 2.15.0 panel/gate behaviour.

## Checks run (edge polish: filename trim, size mismatch, malformed digest, wording)

- `npm test` — 112 pass (was 101)
- `npx eslint .` — clean
- `forge lint -e development` — no issues
- `npm run bundle-check` — includes load with `src/trust` hidden
- `npm run ui-check` — pass
- `EXPECTED_COMMIT=$(unzip -p demo/packages/package-a.zip COMMIT) node demo/github/run-qa-check.mjs`
  against A (pass) and B (fail). Packages are frozen at commit `aa3c858`; using
  `HEAD` fails `commit-matches` until packages are rebuilt on the one-push workflow.
- Workflow YAML parses; digests match `demo/packages/SHA256SUMS`
- Regression vs `main` (`9f3dd4e`): panel + gate identical on no-package fixtures

No production deploy, no reinstall, no new scopes, no Jira demo-data changes.
The upgrade still needs Jonathon's one GitHub push before it can replace 2.15.0.

## Review polish (after 3fa4a95)

- An attestation whose subjects have no usable sha256 digest is **Can't verify**, not
  "belongs to a different package". A real digest mismatch still uses the different-package headline.
- SHA-256 subject digests compare case-insensitively (hex).
- `result=PASSED` with a non-empty `failedTests` list is **Can't verify**.
- The not-configured detail no longer repeats the "Can't verify" headline.
- Demo sequence notes that the gate only runs on a transition into Done, so move the issue
  back out of Done before trying again with package B.


## Round 3 (0f6b48c)

- `result=PASSED` with a non-array `failedTests` value is **Can't verify**.
- Non–in-toto statement `_type` is rejected; the real GitHub fixture still uses Statement/v1.
- Attachments field that is not a list is treated as no package (Can't verify when sealed).
- Subject name is read from the matching subject object.

## Round 4 (67a6396)

- Sealed package digest comparison ignores hex case.
- JSON error pages with BOM, leading whitespace, or array bodies are not hashed as the package.
- Signer policy requires the workflow path to sit under the expected repository.
- Package mismatch wins over an unreadable stored receipt.
- Verified package note is not duplicated once a receipt is sealed.

## Final polish (this round)

- While `PACKAGE_BINDING_READY` is false, a present `rr-ship.zip` with no attestation yields
  **Can't verify** / not configured — not “Attach rr-qa.sigstore.json” (attaching alone cannot
  go green until the signer is configured).
- The gate strips a leading “Can't verify” from package detail so the flag never says it twice.
- A bound result that claims `ok` without a usable digest is **Can't verify**, not a crash.

## Checks run (final polish)

- `npm test` — 144 pass (was 139)
- `npx eslint .` — clean
- `forge lint -e development` — no issues
- `npm run bundle-check` — pass
- `npm run ui-check` — pass
- Local QA: `EXPECTED_COMMIT=aa3c858…` against package A (PASSED) and B (FAILED)
- Digests match `demo/packages/SHA256SUMS`
- Regression vs `main` (`9f3dd4e`): panel + gate identical on no-package fixtures

No production deploy, no reinstall, no new scopes, no Jira demo-data changes.
The upgrade still needs Jonathon's one GitHub push before it can replace 2.15.0.

## Bundling fix and unlock kit (this round)

Found in review: with the bundler setup `bundle-check` uses (`@forge/cli` 12.22.0),
webpack did **not** inline `createRequire(import.meta.url)` requires. The bundle held
`createRequire("file:///<build dir>/src/package-binding.js")` and required
`./trust/trusted_root.json` and `@sigstore/*` at runtime. Copied away from the build
directory, **both `index.js` and `validator.js` failed to load** (`Cannot find module
'./trust/trusted_root.json'`). In Forge that would have taken down the panel, the
project page and the Done gate for every release, not only package releases.
`bundle-check` missed it: it searched for the literal text `import.meta.url` (already
replaced by the path), reused Node's require cache in the "src/trust hidden" step, and
only flagged `/home/` or `/workspace/` paths.

- `src/package-binding.js` uses static imports only. The trusted root is
  `src/trust/trusted-root.js`, generated from `trusted_root.json` by
  `scripts/trust/json-module.mjs`. `@sigstore/bundle` and `@sigstore/protobuf-specs`
  are now direct dependencies (they were imported but only present transitively).
- `bundle-check` now fails on: the build directory path, any `file://` URL, or a
  `createRequire("…")` in either bundle; a missing inlined trusted root; and a load of
  both bundles copied to an empty directory, in a fresh process that refuses any module
  file outside that directory. Confirmed it fails on `81bc1a8` and passes after the fix.
  It finds the Forge CLI in `node_modules` after `npm ci` (no `FORGE_CLI_DIR` needed).
- `test/ship-state.test.js`: flag, signer and bundled attestation agree in both states;
  SHA256SUMS matches the files; `trusted-root.js` equals `trusted_root.json`; no
  `createRequire`, `readFileSync` or JSON `require` in `src/`.
- Tests that pinned the frozen state (flag off, `demo-qa` null, package digests) now skip
  or pass an explicit `policy: null` once the flag is on, so step 9 of the one-push guide
  can pass. Simulated unlock (flag on, packages rebuilt at a new commit): 146 pass, 2 skipped.
- `demo/github/install-attestation.mjs` replaces the manual steps 5–8. It writes nothing
  unless the app's own offline check verifies package A against the pinned root and the
  named workflow, and refuses package B. Then it copies the packages, rewrites SHA256SUMS,
  writes `demo-qa.js` as an ES module and sets the three policy constants. Tried against a
  real GitHub provenance bundle from another repo: refused (untrusted signer), nothing written.
- `qa-attest.yml` pins Node 22 with `actions/setup-node@v4` (`build-packages.mjs` needs
  `zlib.crc32`).

## Checks run (bundling fix)

- `npm test`: 148 pass (was 144)
- `npx eslint .`: clean
- `npm run bundle-check`: pass (and fails on `81bc1a8`)
- `npm run ui-check`: pass

`PACKAGE_BINDING_READY` is still **false**. Still no real attestation; 2.15.0 stays the entry.

## Code polish (after b2e5f8d)

No change to what the panel, the gate or the project page say. A snapshot of 1,561
cases (statement checks, real Sigstore verification, download handling, every
panel/gate combination of report state, receipt state and package result) was taken
before and compared after: identical, except the one fix below.

- Fix: an attestation whose `predicateType` is not a string made `evaluateStatement`
  throw (`predicateType.includes is not a function`). It now returns `wrong_predicate`.
  It was already Can't verify (the throw was caught in `load.js`), but with the generic
  "could not be read" detail.
- `src/package-binding.js`: one `failed(code, detail, extra)` shape, shared detail
  constants, `isJsonDocument` for the BOM/whitespace sniff. 535 → 443 lines.
- `src/present.js`: package state worked out once (`packageRequested`, `packageOk`,
  `shownReceipt`), dead branch removed, `sealNote` and `blocked` helpers.
- `src/load.js`: `readPackageBinding` uses one `refused(...)` helper instead of nine
  hand-written result objects.
- `shortDigest` in `src/model.js` replaces five copies of `sha256:${x.slice(0, 12)}…`.
- `test/load-package-binding.test.js` + `test/fake-forge.js`: `loadRelease` and
  `sealRelease` now run in tests against an in-memory Jira and key-value store (through
  `global.__forge_fetch__`). These replace five checks that matched on the text of
  `load.js`. Written and passed against the old `load.js` first, then the new one.
- ESLint: `eslint:recommended` plus `no-shadow`, `prefer-const`, `eqeqeq`, and `.mjs`
  files are now linted (before, the config had no rule set and skipped the scripts).
  Eight findings fixed: unused imports, shadowed names, one unused function in `seed.mjs`.
- `npm run check` runs tests, ESLint, bundle-check and ui-check.

Checks: `npm test` 160 pass; `npm run check` passes. `PACKAGE_BINDING_READY` still false.

## Additional testing (after 6a80baf)

New kinds of test, and what they found.

- **End-to-end scenarios** (`test/scenarios.js`, 18 of them) drive the real entry points:
  the resolver `handler` (panel, seal, project page) and the validator `run` (Done gate),
  against an in-memory Jira and key-value store (`test/fake-forge.js`, through
  `global.__forge_fetch__`). `test/app-e2e.test.js` runs them on the source;
  `npm run bundle-check` runs the same 18 on the webpack bundles that would be deployed.
  Before this, `src/index.js` and `src/validator.js` were not imported by any test.
- **Randomised tests** (`test/fail-closed.property.test.js`): five rules checked on
  generated inputs, 4,000 cases each per run, seed printed on failure
  (`RR_FUZZ_SEED`, `RR_FUZZ_CASES`). Soaked at 20 seeds × 50,000 cases: no rule broken.
- **Mutation testing** (`npm run mutation`, `scripts/mutation/run.mjs`): changes the
  backend one token at a time in a temp copy and checks the tests notice. First run:
  928 mutants, 681 caught (73%). `test/mutation-gaps.test.js` was written from the
  survivors in the files that decide a verdict. Second run on those six files
  (`package-binding`, `present`, `receipt`, `trust/policy`, `verdict`, `validator`):
  518 mutants, 461 caught, 80% → 89%. The survivors left there are display fallbacks
  (`key || id`) and guards that a later check repeats, so removing them changes nothing.
  `load.js` and `evidence.js` (59% and 64% in the first run) were not re-measured.
- **Flag on, real signature** (throwaway copy only, nothing committed): with the flag
  on and a real GitHub-signed bundle from another project, the app refused each case
  for the right reason: build provenance instead of QA, a tampered bundle, no
  attestation, wrong signing workflow. All Can't verify, gate blocked.

Found and fixed:

- **A package attached after a package-less seal left the receipt intact and the gate
  open.** No receipt had recorded that package, so it could then be swapped for another
  attested one without "Receipt broken". `present.js` now breaks the receipt ("A
  package, sha256:…, is attached now, but the receipt was sealed without one.") until
  it is sealed again. Flag-on only; `test/package-after-seal.test.js`.
- A package result counts as verified only when `ok` is exactly `true` (was: truthy),
  in `packageBindingVerdict`, `present.js` and `sealRelease`.
- `src/history.js`: a removed link whose change-history entry has no `toString` field
  at all is still read as a removal. (The inherited `Object.prototype.toString` was
  being read as the "to" text.) This file is shared with 2.15.0, which is unchanged.

The 1,561-case snapshot against the pre-polish code now differs in 6 cases: the 4
from the polish round and the 2 for the package-after-seal fix.

Not reachable from a test: the `catch` in `src/validator.js` (`loadRelease` already
turns every failure into Can't verify). It still returns `result: false`.

Checks: `npm test` 203 pass; `npm run check` passes. `PACKAGE_BINDING_READY` still false.

## Testing what remained

- **Jira-reading code** (`test/load-evidence-gaps.test.js`, 19 tests): paged and
  endless change histories, the app's own view of links, the bulk read on the project
  page and its fallbacks, more than 100 releases, report read failures, who sealed.
  Mutation score on `load`, `evidence`, `assemble`, `history`, `model`, `rollup`:
  397 mutants, 337 caught (85%); `load.js` 59% → 76%, `evidence.js` 64% → 92%.
  What survives in `load.js` is mostly display fallbacks and guards on values Jira
  always sends (an attachment id, a report key).
- **Found and fixed:** when the receipt store could not be read, the panel and the
  gate said "Jira could not be read". They now say the receipt store could not be
  read. Still Can't verify, still blocked.
- **`npm run forge-lint`** (`scripts/forge-lint/offline.cjs`) runs the Forge CLI's own
  linter (the rules behind `forge lint`) without a login. Result: no issues. Checked
  that it does report an error on a manifest that references a missing resource.
  Feature gates the CLI would fetch from Atlassian are left at their defaults, so
  run the real `forge lint` once after `forge login` as well.
- Not run: `scripts/seed.mjs`, `scripts/prove-hidden.mjs`, `scripts/lib/client.mjs`
  (they need the Jira site and an API token). ESLint, including undefined and unused
  names, passes on them.

Checks: `npm test` 222 pass; `npm run check` passes. `PACKAGE_BINDING_READY` still false.

## Branch `rovo-agent` (on top of `package-binding`)

Adds a Rovo agent, two read-only actions and an MCP server. See "Rovo agent and MCP
tools" in the README.

- `src/agent.js`: `checkRelease`, `listReleases`. Same verdict code as the panel and
  gate; reads Jira as the asker (account id from the Forge context only); anything
  unexpected is Can't verify.
- `src/load.js`: `loadRollup` takes the asker's account id, as `loadRelease` does.
- `manifest.yml`: `rovo:agent`, `action` × 2 (both `GET`), `rovo:mcp`, two functions.
  No new scope, no egress.
- `test/agent-scenarios.js` (7 scenarios, run on source and on the bundle),
  `test/agent.test.js` (manifest wiring). Mutation score for `agent.js`: 65 of 66.
- `submission/`: Devpost text and video script for the upgraded entry, and
  `NEEDED-FROM-YOU.md`.

Not verified on a real site: the agent has never run in Rovo, and the shape of the
action `context` (where the account id sits) is taken from Atlassian's docs.

Checks: `npm test` 234 pass; `npm run check` and `npm run forge-lint` pass.

### Checked against the real test site (read-only)

`npm run live-read` (`scripts/live-read/run.mjs`) runs the real backend and agent code on
a developer machine against a real Jira site, forwarding only reads. On the test site,
project RCPT: 8 release tickets, every headline type present (different build, tests
failed, no report, no build id, reports disagree, Can't verify for two hidden reports,
Verified). For each one the agent, the panel, the project page and the gate agreed.
189 reads, 0 writes. The real `forge lint` (logged in) also reports no issues.

This does not exercise Forge or Rovo: all reads are made as one account, and receipts
sealed in the deployed app are not visible to it. The agent has still not run in Rovo;
that needs a deploy, which needs an account with deploy rights on the app.

### Run in Rovo on the test site (20 Dec 2026)

Deployed to the development environment and installed on staticsignaltest.atlassian.net.
Asked in Rovo chat, recorded in `forge logs -e development`:

- RCPT-7: `check-release` -> Not verified: tests ran on a different build; Done blocked
- RCPT-8: `check-release` -> Can't verify; Done blocked
- RCPT-17: `check-release` -> Verified; Done blocked (not sealed in development)
- RCPT: `list-project-releases` -> 8 rows, complete

Each call had the asking user's account id in the Forge context ("asker known"), so the
reads were made as that person. These match the panel and the read-only run above.
Production is still 2.15.0. Not yet checked: the wording of the agent's replies against
the panel (seen only by the person in the chat), and the MCP server from an outside client.

### Production (20 Dec 2026, 20:13 UTC)

Production now runs branch `rovo-agent` at `0a1a71c` (was 2.15.0). Package binding is off.
No scope changed, so both installs (test site and judge site) show Up-to-date with no
re-approval.

Checked on production straight after the deploy, through Jira's REST API as a site
user: a move to Done was refused for all 8 release tickets in RCPT, each with the
right message (different build, hidden report ×2, no report, tests failed, no build id,
reports disagree, verified but not sealed). No ticket changed status. The same three
tickets tried just before the deploy gave the same messages.

Not checked on production: the panel and project page in a browser, and the agent in
Rovo (it was run in Rovo from the development environment, same code apart from a log
line test and text files).

Rollback: `git checkout release/2.15.0 && forge deploy -e production`.

### Production checked in the browser (20 Dec 2026, about 20:35 UTC)

Done by hand on production after the deploy; `forge logs -e production` shows the agent calls.
The development install was removed from the test site first, so each ticket has one panel.

- Test site panels: RCPT-7 Not verified: tests ran on a different build (a91f vs RCPT-1 on
  7b42); RCPT-8 Can't verify (RCPH-1); RCPT-17 Verified, unsealed, Seal receipt shown. Done
  blocked on all three.
- Rovo agent on production: the same three verdicts, and "which releases are not ready"
  returned all eight (RCPT-17 included, as it is unsealed). Logs: check-release RCPT-7, RCPT-8,
  RCPT-17 and list-project-releases RCPT (8 rows, complete), all with the asker known.
- Project page: the eight verdicts grouped by fix version, matching Rovo.
- Judge site: the checkout release is RCPT-9 there; one production panel, Not verified: tests
  ran on a different build.

Nothing was sealed, edited or moved on either site.

### Seed runs without npm install again (20 Dec 2026)

From a clean copy without `node_modules`, `node scripts/seed.mjs` failed on this branch with
`Cannot find package '@sigstore/verify'`: `present.js` imported the verdict mapping from
`package-binding.js`, which loads Sigstore. The judge setup says there is no npm install. The
mapping is now in `src/package-verdict.js` (no package imports), and
`test/judge-scripts-no-install.test.js` walks every import reachable from the seed, reset and
prove-hidden scripts and fails on any package. Production was not redeployed for this: the
bundle's behaviour is unchanged, and only scripts run from the repository were affected.
