# Release Receipt

Release Receipt is a Jira Cloud app for release tickets. Jira can record that someone approved a release. It does not prove that a linked test report covers the build that is about to ship. This app reads the ticket and its test reports as the person looking at them, and gives a verdict.

It is built by Static Signal Ltd (UK) for Codegeist 2026, Apps for Software Teams. Version 1 uses only Jira and Forge. There is no AI, no external CI, and no call off the Atlassian platform.

## What the panel does

On a release ticket the issue panel shows one of these outcomes:

| Situation | What you see |
| --- | --- |
| The release says build `a91f`, and the linked report passed on `7b42` | **Not verified: tests ran on a different build** |
| Every linked report covers `a91f` and passed | **Verified**, with the field values that were compared |
| A linked report is missing, unreadable, or incomplete | **Can't verify** |
| No test report is linked | **Not verified: no linked test report** |
| The report covers this build and failed | **Not verified: tests failed** |
| The release has no build id | **Not verified: release ticket has no build identifier** |
| Reports do not all say the same thing | **Not verified: linked reports disagree** |
| A receipt was sealed, then the evidence changed | **Receipt broken: evidence changed since verification** |

Green is only **Verified**. A report you cannot read never counts as a pass, including when another report would have passed. Two fields with the same name are treated as ambiguous, not guessed.

The evidence is the report link and the sentence that names both field values. Open the report from that link.

## Receipt, history, and the release gate

When the live check is Verified, **Seal receipt** writes a fingerprint to Forge storage (not onto the Jira issue):

- the release build id and the `RR Build ID` field name
- each report’s key, build, result, and `updated` time
- who sealed it, and when

Editing the report, changing its build or result, linking a different report, or even commenting (which changes `updated`) makes the panel say **Receipt broken** and lists what changed. The stored fingerprint is not rewritten. Someone who can edit the Jira issue cannot edit the seal.

The history on the panel is the last 20 seals: who, what was compared, and when.

The **Release Receipt gate** is a `jira:workflowValidator`. On a transition into Done or Released it allows the move only when the verdict is Verified and the receipt is intact. Anything else is blocked, with the same reason the panel shows. Issues that are not release tickets are allowed through, so a shared workflow does not trap unrelated work. The validator reads Jira as the person performing the transition. It does not seal a receipt for them.

Opening the project page **Release Receipt** lists up to 25 release tickets in that project, grouped by fix version. A version is described as all sealed only when every listed release is verified and its receipt is intact. A truncated list says so and does not claim the rest passed.

## Data model

Nothing in the verdict is hardcoded to a site’s `customfield_` ids. The app looks the fields and the link type up by name.

| Piece | Jira feature | Used for |
| --- | --- | --- |
| `RR Build ID` | text custom field | The build on the release and on each test report. Compared case-insensitively after trimming. |
| `RR Test Result` | single-select custom field, options `Passed` and `Failed` | Anything else, including empty, is incomplete. |
| `Release evidence` | issue link type. Inward **is evidenced by**, outward **evidences**. | A report evidences a release. The app follows either direction and ignores other link types. |
| `RR Evidence Keys` | textarea custom field | Issue keys of reports the current user might not be allowed to open. |
| `rr-release` | label, and issue type **Release** when the seed can create it | Marks a release ticket. The panel ignores other issues. |
| Fix versions | standard fix version | The project-page rollup only. |
| Receipt and history | Forge key-value store (`storage:app`) | The seal. Not an issue property, because an editor of the issue could change a property. |

Jira omits issue links that point at work the current user cannot see. Treating that as “no report” would hide a failure. `RR Evidence Keys` is the visible index of those keys. The app still fetches each key with `api.asUser()`. A 401, 403, or 404 becomes **Can't verify**. The field is not a copy of the result. A key you can open is evidence as well, so removing a report means removing the link and deleting its key from the field.

A release is verified only when every one of those reports was readable, names this build, and passed. A stale report for another build has to be unlinked. That is deliberate: a receipt cannot call the release verified while a linked report disagrees.

## Permissions

The panel and the project page call Jira with `api.asUser().requestJira`, so Jira applies the viewer’s permissions. A workflow validator runs in the background with no user session, so `api.asUser()` is not available there. The gate calls `api.asUser(accountId)` with the account that performed the transition (Forge offline impersonation), so Jira still applies that person’s permissions and never the app’s. Scopes:

- `read:jira-work` (with `allowImpersonation: true`, for the gate only): issues, links, and fields
- `read:jira-user` — the sealer’s display name
- `storage:app` — the receipt and its history

There is no `write:jira-work` and no `permissions.external.fetch`. The app does not leave the site.

## Codegeist 2026

Category: **Apps for Software Teams**.

The official rules (read 9 December 2026 from [codegeist2026.devpost.com/rules](https://codegeist2026.devpost.com/rules)) do not have a separate “Runs on Atlassian” prize. The bonus prizes are Best Agents (Rovo), Best app with Atlassian MCP, Best apps with Teamwork Graph, and Best Marketplace published app. This app does not enter those. It has no Rovo agent, no MCP tools, and no Teamwork Graph calls, because v1 has no AI and does not read or write anything outside Jira and Forge storage. Marketplace listing is a step for the machine that holds the Forge credentials, after `forge deploy` to production: [start sharing your app](https://developer.atlassian.com/platform/forge/distribute-your-apps/#start-sharing-your-app).

What the rules do require, and what this app does: it is a Forge app, it installs into Jira, and the judges can run it from an installation link. The video script is `DEMO.md` and is under five minutes.

## Commands

On a machine with Node.js 22, the Forge CLI, and `FORGE_EMAIL` plus `FORGE_API_TOKEN` set:

```bash
npm install
npm test
```

`forge lint` in CLI 12 checks `FORGE_EMAIL` and `FORGE_API_TOKEN` before it reads the app. Set those, then register, lint, deploy, and install:

```bash
export FORGE_EMAIL=you@example.com
export FORGE_API_TOKEN=your-forge-api-token
export FORGE_DISABLE_ANALYTICS=true

forge register "Release Receipt" --accept-terms
npx forge lint -e development
forge deploy --non-interactive -e production
forge install --non-interactive --site your-site.atlassian.net --product jira --environment production --confirm-scopes
```

`forge register` replaces the placeholder app id in `manifest.yml`. Commit that id only if you mean to. The placeholder is `ari:cloud:ecosystem::app/00000000-0000-4000-8000-000000000001`.

Upgrade an existing installation with:

```bash
forge deploy --non-interactive -e production
forge install --non-interactive --upgrade --site your-site.atlassian.net --product jira --environment production
```

Then seed the fictional data. The token is a Jira API token for a site admin, not the Forge token:

```bash
export JIRA_BASE_URL=https://your-site.atlassian.net
export JIRA_EMAIL=you@example.com
export JIRA_API_TOKEN=your-jira-api-token
forge environments list --non-interactive
export FORGE_ENVIRONMENT_ID=<production Environment ID from that list>
node scripts/seed.mjs
```

`FORGE_ENVIRONMENT_ID` is what lets the seed attach the workflow validator. `forge register` and `forge deploy` have to have succeeded first, with `FORGE_EMAIL` and `FORGE_API_TOKEN` set, or `environments list` cannot see the app. If you skip the id, the seed still creates the tickets and prints the clicks that add **Release Receipt gate** to the Done transition.

Optional overrides if the keys are taken: `RELEASE_RECEIPT_PROJECT_KEY` (default `RCPT`) and `RELEASE_RECEIPT_HIDDEN_PROJECT_KEY` (default `RCPH`).

The seed prints a browse URL for each demo ticket and writes `scripts/last-seed.json` (gitignored). It then runs the same verdict function as the app against the live issues and exits non-zero if a headline is wrong, or if the hidden report is still readable by the seeding account.

## Tests

```bash
npm test
```

With Forge credentials set, `FORGE_DISABLE_ANALYTICS=true npx forge lint -e development` is the manifest and code lint. The `@forge/lint` engine used by that command reports no errors on this tree. The CLI will not start that engine until `FORGE_EMAIL` and `FORGE_API_TOKEN` are present.

`npm test` covers the three live cases, unreadable and ambiguous evidence, a missing build, a failed report, no report, disagreeing reports, the receipt diff (result, build, updated time, link added, link removed), the gate (including “not a release ticket”), the fix-version rollup, and the workflow payload that adds the validator only to Done and Released.

## Layout

- `src/verdict.js`, `src/receipt.js`, `src/present.js` — the rules, with no Jira client
- `src/evidence.js`, `src/assemble.js` — turn Jira JSON into those inputs
- `src/load.js` — `api.asUser()` reads, Forge storage for the seal
- `src/frontend/index.jsx` — the issue panel
- `src/frontend/rollup.jsx` — fix versions in the project
- `src/validator.js` — the workflow gate
- `scripts/seed.mjs` — projects, fields, links, the hidden report, and the gate

## Risks for a live proof

- The hidden report uses issue security when the site allows it (company-managed, typically Premium). Otherwise the seed locks a second project so this account loses Browse. If that report is still readable, the seed stops. Do not record case 3 until the log says the report is hidden.
- Attaching a Forge validator with the workflow REST API is strict. If Jira rejects the payload, the seed prints six clicks. Do those before the recording. The validator only appears after `forge deploy` and `forge install`.
- Workflow validators run on company-managed projects. The seed creates one with the company-managed Scrum template. A team-managed project will not show the gate.
- The first time you open a verified release, nothing is sealed until you press **Seal receipt**. The gate blocks Done until you do. That is the point of the recording.
- Any edit to a sealed report breaks the receipt, including a comment, because `updated` is part of the fingerprint.
- Reinstalling the app creates a new Forge storage partition. Old seals are gone. Run the demo seal again.
- The rollup stops at 25 release tickets and says the list is incomplete.
- Live run on a clean site (10 December 2026): deployed to production, installed, seeded, and the seed self-check passed for all six releases. The gate was attached to Done by REST and blocked RCPT-7 (different build), RCPT-7 again once verified but unsealed, and RCPT-8 (Can't verify).
- On that site the account had no **Set Issue Security** permission, so the seed used the locked second project (`RCPH`) for the hidden report. The seed checks that permission first and does not change permission schemes it did not create.
- Jira’s v3 API returns the `RR Evidence Keys` paragraph field as an ADF document, so the app reads its text nodes. Writes from the seed are ADF too.
- `GET /rest/api/3/field` leaves out custom fields that are not on a screen yet. The seed looks fields up with `/rest/api/3/field/search` so a re-run does not create duplicates.
