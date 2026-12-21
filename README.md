# Release Receipt

Release Receipt is a Jira Cloud app for release tickets. Jira can record that someone approved a release. It does not prove that a linked test report covers the build that is about to ship. This app reads the ticket and its test reports as the person looking at them, and gives a verdict.

It is built by Static Signal Ltd (UK) for Codegeist 2026, Apps for Software Teams. Besides the issue panel there is a sealed receipt in Forge storage, a workflow gate on Done, a project page, and a Rovo agent whose two read-only actions are also served to other agents through Atlassian MCP. It uses only Jira and Forge: no external CI, and no call off the Atlassian platform.

> **Codegeist judges:** testing instructions are in [`submission/JUDGE-SETUP.md`](submission/JUDGE-SETUP.md) (about fifteen minutes, no Forge CLI). The description and install link are in [`submission/DEVPOST.md`](submission/DEVPOST.md), the video guide in [`submission/DEMO-v3.md`](submission/DEMO-v3.md), and the open skill file for third-party agents in [`skills/release-receipt/SKILL.md`](skills/release-receipt/SKILL.md). `main` is the code running in production.

## What the panel does

On a release ticket the issue panel shows one of these outcomes:

| Situation | What you see |
| --- | --- |
| The release says build `a91f`, and the linked report passed on `7b42` | **Not verified: tests ran on a different build** |
| Every linked report covers `a91f` and passed | **Verified**, with the field values that were compared |
| A linked report is missing, unreadable, or incomplete, or a report is linked that you are not allowed to open | **Can't verify** |
| No test report is linked | **Not verified: no linked test report** |
| The report covers this build and failed | **Not verified: tests failed** |
| The release has no build id | **Not verified: release ticket has no build identifier** |
| Reports do not all say the same thing | **Not verified: linked reports disagree** |
| A receipt was sealed, then the evidence changed | **Receipt broken: evidence changed since verification** |

Green is only **Verified**. A report you cannot read never counts as a pass, including when another report would have passed. Two fields with the same name are treated as ambiguous, not guessed.

What the app does and does not check is spelled out in [Limitations](#limitations).

The evidence is the report link and the sentence that names both field values. Open the report from that link.

## Receipt, history, and the release gate

When the live check is Verified, **Seal receipt** writes a fingerprint to Forge storage (not onto the Jira issue):

- the release build id and the `RR Build ID` field name
- each report’s key, build, result, and `updated` time
- who sealed it, and when

Editing the report, changing its build or result, linking a different report, or even commenting (which changes `updated`) makes the panel say **Receipt broken** and lists what changed. The stored fingerprint is not rewritten. Someone who can edit the Jira issue cannot edit the seal.

The history on the panel is the last 20 seals: who, what was compared, and when.

The **Release Receipt gate** is a `jira:workflowValidator`. On a transition into Done or Released it allows the move only when the verdict is Verified and the receipt is intact. Anything else is blocked, with the same verdict as the panel. For a broken receipt the flag is shorter: it starts with “Receipt broken:” and lists what changed since the seal. Issues that are not release tickets are allowed through, so a shared workflow does not trap unrelated work. The validator reads Jira as the person performing the transition. It does not seal a receipt for them.

Opening the project page **Release Receipt** lists up to 25 release tickets in that project, grouped by fix version. A version is described as all sealed only when every listed release is verified and its receipt is intact. A truncated list says so and does not claim the rest passed.

## Rovo agent and MCP tools

The **Release Receipt** agent (`rovo:agent`) answers "Is this release verified?", "Why is Done
blocked?" and "Which releases in this project are not ready to ship?". It has two read-only
actions, also exposed to customer-built agents through `rovo:mcp`:

- `check-release`: the verdict for one release ticket, whether the Done gate would allow it,
  the receipt state and the linked reports.
- `list-project-releases`: the project page as data, grouped by fix version.

The actions (`src/agent.js`) call the same code as the panel and the gate, so the agent cannot
give a different answer. Jira is read as the person asking, whose account id comes from the
Forge context, never from the model's input. `readyToShip` is true only when the gate would
allow Done. The agent cannot seal a receipt or change anything. It needs no extra scope.

**Outside MCP clients** connect to `https://mcp.atlassian.com/forge/4bf32fe9-8a7d-48a2-990c-f607635a080b`
after a site or org admin turns the tools on (admin.atlassian.com → Apps → Sites → the site →
Connected apps → Release Receipt). `skills/release-receipt/SKILL.md` is an open skill file for
third-party agents: how to connect, what each field means, and what to say for each verdict.
`test/skill-file.test.js` keeps it in step with the manifest and `src/agent.js`.

Tested against a fake Jira (`test/agent-scenarios.js`, on the source and on the built bundle).
Run in Rovo on the test site, from development and then from production, on 20 Dec 2026: every
call gave the panel's verdict (see `demo/BRANCH-STATUS.md`). Not yet called from an outside MCP
client.

## Limitations

What Release Receipt does: it compares the build id recorded on the release with the build id and result recorded on every linked test report, seals those values, and refuses a Jira transition into Done or Released when the verdict is not Verified or when the sealed evidence has changed since it was verified.

What it does not do:

- It does **not** hash or inspect deployable files, container images or artifacts. A build id is a value someone typed into a Jira field. If that value is wrong, the app cannot know.
- It does **not** stop a deployment made outside Jira (a CI job, a script, a person pushing to production). It blocks a Jira transition, and only on the workflow transitions it is attached to.
- It does **not** run tests or talk to any CI system. It trusts the build id and result that a report ticket says.
- It detects a hidden report from Jira’s change history and from the app’s own view. A link that was never recorded in either place would not be found. If the history cannot be read in full the release is shown as not verified.
- The seal is only as strong as Forge storage and Jira permissions. Anyone who can edit the report can change the evidence, and the app catches that as a broken receipt. It does not prevent the edit.
- A person has to click **Seal receipt**. Nothing seals automatically.
- The gate acts as the person making the transition (Forge offline impersonation). That works for people who have access to the app on the site. See the Codegeist section for how it depends on the distribution setting.

## Data model

Nothing in the verdict is hardcoded to a site’s `customfield_` ids. The app looks the fields and the link type up by name.

| Piece | Jira feature | Used for |
| --- | --- | --- |
| `RR Build ID` | text custom field | The build on the release and on each test report. Compared case-insensitively after trimming. |
| `RR Test Result` | single-select custom field, options `Passed` and `Failed` | Anything else, including empty, is incomplete. |
| `Release evidence` | issue link type. Inward **is evidenced by**, outward **evidences**. | A report evidences a release. The app follows either direction and ignores other link types. |
| `RR Evidence Keys` | textarea custom field | Optional. Extra report keys to check by hand. The app no longer depends on it to notice a hidden report. |
| `rr-release` | label, and issue type **Release** when the seed can create it | Marks a release ticket. The panel ignores other issues. |
| Fix versions | standard fix version | The project-page rollup only. |
| Receipt and history | Forge key-value store (`storage:app`) | The seal. Not an issue property, because an editor of the issue could change a property. |

Jira omits issue links that point at work the current user cannot see. Treating that as “no report” would hide a failure, so the app does not trust the issue’s link list alone. It reads the release’s **change history** as the person performing the check and replays every `Release evidence` link that was ever added or removed. A report that the history says is linked, and that the person cannot open (a 401, 403 or 404), becomes **Can't verify**. The app also asks Jira for the links with its own identity and treats any extra key the same way. Keys typed into `RR Evidence Keys` are checked too, but nothing has to be typed there: a report linked after setup is found from the history.

This was tested live: a release with a passing, readable report on the right build gained a second link to a report in a project the releaser cannot browse. The panel and the Done gate went to **Can't verify** and refused the move. Removing that link returned the release to its previous verdict. If the change history cannot be read in full, the release is **not verified** rather than assumed clean.

A release is verified only when every report linked to it (including any that Jira hides from the person checking) was readable, names this build, and passed. A stale report for another build has to be unlinked. That is deliberate: a receipt cannot call the release verified while a linked report disagrees.

## Permissions

The panel and the project page call Jira with `api.asUser().requestJira`, so Jira applies the viewer’s permissions. A workflow validator runs in the background with no user session, so `api.asUser()` is not available there. The gate calls `api.asUser(accountId)` with the account that performed the transition (Forge offline impersonation), so Jira still applies that person’s permissions and never the app’s. Scopes:

- `read:jira-work` (with `allowImpersonation: true`, for the gate only): issues, links, and fields
- `read:jira-user` — the sealer’s display name
- `storage:app` — the receipt and its history

There is no `write:jira-work` and no `permissions.external.fetch`. The app does not leave the site.

## Codegeist 2026

Category: **Apps for Software Teams**.

The official rules (read 9 December 2026 from [codegeist2026.devpost.com/rules](https://codegeist2026.devpost.com/rules)) do not have a separate “Runs on Atlassian” prize. The bonus prizes are Best Agents (Rovo), Best app with Atlassian MCP, Best apps with Teamwork Graph, and Best Marketplace published app. This app enters **Best Agents (Rovo)** and **Best app with Atlassian MCP** (see `submission/DEVPOST.md`). It does not enter Teamwork Graph. It does not enter Best Marketplace published app either: an app submitted for Marketplace listing can no longer be shared through an installation link ([Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/#list-your-app-on-the-atlassian-marketplace), checked 21 December 2026), and judges install through that link. List it after judging.

What the rules do require, and what this app does: it is a Forge app, it installs into Jira, and the judges can run it from an installation link. The video is the 2:39 cut described in `submission/DEMO-v3.md`. The rules also require a public YouTube video under five minutes, an installation link, and instructions for every configuration step in a judge’s environment (`submission/JUDGE-SETUP.md`).

### Distribution (what has to be switched on)

Source: [Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/) and [Forge security](https://developer.atlassian.com/platform/forge/security/).

- Distribution status must be **Sharing** (not “Not sharing”). With “Not sharing” only app contributors can install. “Sharing within organization” only works for admins in the app owner’s organization, so a judge on an unrelated site needs plain **Sharing**.
- Deploy to the **production** environment first, then in the developer console open the app, **Distribution**, **Edit**, choose **Sharing**, choose **Jira** as the Atlassian app, save, and copy the installation link.
- The installing person must be an admin of the target site.
- The app must have no Marketplace license in its manifest and must not have been submitted to Marketplace, or the link is not available. **Do not submit it for listing before judging ends (3 February 2027).**
- The gate uses offline user impersonation (`allowImpersonation: true` on `read:jira-work`). Forge only lets an app impersonate users who have access to the app. Under “Not sharing” that is contributors only, so a judge who is not a contributor would hit the gate’s fail-closed path. Under **Sharing**, users on the site where an admin installed the app are in scope. The panel itself uses online `asUser()` and does not depend on this.
- The scopes (`read:jira-work`, `read:jira-user`, `storage:app`) are shown to the installing admin. Do not add scopes after judges have installed, because an admin must approve them again.
- Generating a new installation link disables the old one. Do not do that after submitting.
- Forge storage is per installation. A judge’s site starts with no seals.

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

Then seed the fictional data. The token is a Jira API token for a site admin, not the Forge token. The seed needs only Node.js 22 and this repository (no `npm install`, no Forge CLI):

```bash
export JIRA_BASE_URL=https://your-site.atlassian.net
export JIRA_EMAIL=you@example.com
export JIRA_API_TOKEN=your-jira-api-token
node scripts/seed.mjs
```

The seed is in the folder that contains this README (`scripts/seed.mjs`). It finds the Release Receipt gate by asking Jira which Forge rules are installed on the site, so it works for a site that only used the install link. (If you do have the Forge CLI, `FORGE_ENVIRONMENT_ID` is used as a fallback.) The app has to be installed first. If it is not, the seed still creates the tickets and prints the clicks that add **Release Receipt gate** to the Done transition.

Issue keys are not fixed: the seed finds tickets by label (`rr-id-…`), and the keys differ between sites (the checkout release is RCPT-7 on the test site and RCPT-9 on a second site). Use the keys the seed prints. The seed’s line `skip … shipping-release` is expected: that release has a hidden second report, which the seed cannot see itself, and `scripts/prove-hidden.mjs` proves it through the gate.

Optional overrides if the keys are taken: `RELEASE_RECEIPT_PROJECT_KEY` (default `RCPT`) and `RELEASE_RECEIPT_HIDDEN_PROJECT_KEY` (default `RCPH`).

The seed prints a browse URL for each demo ticket and writes `scripts/last-seed.json` (gitignored). It then runs the same verdict function as the app against the live issues and exits non-zero if a headline is wrong, or if the hidden report is still readable by the seeding account. It is safe to run again.

### Repeating the demo

```bash
node scripts/demo-reset.mjs
```

With the same three variables, this puts the fictional demo back to its starting state: the checkout release linked to the 7b42 report, the payments release (the gate demo) linked to its passing report, every release in To Do, the hidden reports still linked and hidden, and field values as seeded. It deletes nothing. It cannot remove a seal, because only the panel can write to or remove one. Instead it comments on the payments report, which changes the report’s `updated` time, so an old seal reads as broken and the panel offers a new one. **Seal receipt** is always a person clicking the button.

`node scripts/prove-hidden.mjs` is the live check for a hidden report added after setup. It links and unlinks a report in the locked project and prints the gate’s answer at each step.

## Tests

```bash
npm test
```

With Forge credentials set, `FORGE_DISABLE_ANALYTICS=true npx forge lint -e development` is the manifest and code lint. The `@forge/lint` engine used by that command reports no errors on this tree. The CLI will not start that engine until `FORGE_EMAIL` and `FORGE_API_TOKEN` are present.

`npm test` covers the three live cases, history replay for hidden links, unreadable and ambiguous evidence, a missing build, a failed report, no report, disagreeing reports, the receipt diff (result, build, updated time, link added, link removed), the gate (including “not a release ticket”), the fix-version rollup, and the workflow payload that adds the validator only to Done and Released.

### Backend bundle check

```bash
npm run bundle-check
```

Bundles `src/index.js` and `src/validator.js` with the same webpack settings `forge deploy` uses (taken from the Forge CLI’s bundler, so it needs the CLI installed) and loads the result in Node. `npm test` runs the sources directly under Node, which hides a bundling-only failure: version 2.8.0 had `new Resolver()` throw `out_namespaceObject is not a constructor` once bundled, because webpack gives a `"type": "module"` package the whole CommonJS `module.exports` for a default import. This check fails on that bug and passes on the fix.

### UI render check

```bash
npm run ui-check
```

Needs Chrome or Chromium. It bundles the real `src/frontend/index.jsx` and `rollup.jsx` with esbuild and loads them in headless Chrome twice: once with simple stand-ins for the UI Kit components, and once with the real `@forge/react` reconciler and a fake Jira host that answers `invoke` and collects the document UI Kit would send to Jira. Resolver data comes from the real `present()` function. It checks the different-build, verified, Can't verify and broken-receipt panels (the broken-receipt banner must give the re-seal advice once), the project page, and the error states for a resolver that throws or never answers.

## Layout

- `src/verdict.js`, `src/receipt.js`, `src/present.js` — the rules, with no Jira client
- `src/evidence.js`, `src/assemble.js` — turn Jira JSON into those inputs
- `src/load.js` — `api.asUser()` reads, Forge storage for the seal
- `src/frontend/index.jsx` — the issue panel (UI Kit entry; it must end with `ForgeReconciler.render`)
- `src/interop.js` — finds the `Resolver` class however Forge’s webpack hands back the CommonJS package
- `src/frontend/call.js` — `invoke()` with a 25-second deadline, so a failed or silent resolver shows an error instead of loading forever
- `src/frontend/reconciler.js` — finds `ForgeReconciler` whichever way the bundler resolves the CommonJS default
- `src/frontend/rollup.jsx` — fix versions in the project
- `src/validator.js` — the workflow gate
- `src/history.js` — replays the release’s change history to find evidence links Jira hides
- `scripts/seed.mjs` — projects, fields, links, the hidden report, and the gate
- `scripts/demo-reset.mjs` — puts the demo back to its starting state
- `scripts/prove-hidden.mjs` — live proof for a hidden report added after setup
- `scripts/bundle-check/` — bundles the backend the way `forge deploy` does and loads it (`npm run bundle-check`)
- `scripts/ui-check/` — headless render check of both UI entries (`npm run ui-check`)

## Risks for a live proof

- The hidden report uses issue security when the site allows it (company-managed, typically Premium). Otherwise the seed locks a second project so this account loses Browse. If that report is still readable, the seed stops. Do not record case 3 until the log says the report is hidden.
- Attaching a Forge validator with the workflow REST API is strict. If Jira rejects the payload, the seed prints six clicks. Do those before the recording. The validator only appears after `forge deploy` and `forge install`.
- Workflow validators run on company-managed projects. The seed creates one with the company-managed Scrum template. A team-managed project will not show the gate.
- The first time you open a verified release, nothing is sealed until you press **Seal receipt**. The gate blocks Done until you do. That is the point of the recording.
- Any edit to a sealed report breaks the receipt, including a comment, because `updated` is part of the fingerprint.
- Reinstalling the app creates a new Forge storage partition. Old seals are gone. Run the demo seal again.
- The rollup stops at 25 release tickets and says the list is incomplete.
- Live run on a clean site (10 December 2026): deployed to production, installed, seeded, and the seed self-check passed for all six releases. The gate was attached to Done by REST and blocked RCPT-7 (different build), RCPT-7 again once verified but unsealed, and RCPT-8 (Can't verify).
- Second site (staticsignaljudge, fresh, installed through the public install link, 10 December 2026): the first seed run stopped with `POST /rest/api/3/permissionscheme -> 400 Group 'rr-release-receipt-locked' does not exist`. The empty group was only created on the issue-security path, which a fresh site skips, and the test site already had the group from earlier. The seed now creates the group before it builds the locked permission scheme. The re-run completed, and the gate was attached to Done by the seed.
- On that site the account had no **Set Issue Security** permission, so the seed used the locked second project (`RCPH`) for the hidden report. The seed checks that permission first and does not change permission schemes it did not create.
- A report added after setup in a project the releaser cannot browse is found from the change history (see above). Without that, Jira would drop the link and the release could look clean.
- Until version 2.8.0 the panel and project page never rendered: the UI Kit entry files exported a component but never called `ForgeReconciler.render`, so Jira showed its loading skeleton forever. The gate, which has no UI, was unaffected. `npm run ui-check` now guards this.
- Every time the panel and the gate show is in UTC, in the form `2026-12-10 08:28:59.524 UTC`: the sealed receipt, the history lines, and the "What changed" lines in the panel and in the gate’s refusal. Jira’s raw stamps (for example `2026-12-10T14:01:26.196+0530`) are converted for display only; the comparison of sealed and current stamps is unchanged.
- On the project page a row whose headline is the same as its lozenge (for example **Can't verify**) shows the lozenge once, then the reason.
- Version 2.12.0, project page: each release’s independent reads (the change history, the app’s own view of its links, the stored receipt, and the reports the release itself shows) now run together instead of one after another, and the app’s own view of the links on all listed releases is one bulk read (`POST /rest/api/3/issue/bulkfetch`, as the app). If that bulk read fails or leaves out a release, each row falls back to its own single read, as before. The change history is still read per release: the bulk changelog endpoint pages across issues, and the inline `expand=changelog` is capped at 10 entries, so neither could be trusted to be complete.
- The project page checks releases six at a time and reads the link types once. Checking eight releases one after another took 20 to 30 seconds, close to Forge’s 25-second function limit. A release that cannot be read becomes its own Can't verify row, and each non-green row shows a short reason.
- Version 2.8.0 rendered but every call to the app’s backend failed with `out_namespaceObject is not a constructor` (visible in `forge logs`: `src/index.js:5`, `new Resolver()`). Fixed in 2.9.0 by `src/interop.js`. The gate was unaffected because it never constructs a Resolver.
- Jira’s v3 API returns the `RR Evidence Keys` paragraph field as an ADF document, so the app reads its text nodes. Writes from the seed are ADF too.
- `GET /rest/api/3/field` leaves out custom fields that are not on a screen yet. The seed looks fields up with `/rest/api/3/field/search` so a re-run does not create duplicates.
