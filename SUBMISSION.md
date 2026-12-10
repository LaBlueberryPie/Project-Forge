# Release Receipt

Static Signal Ltd (UK). Codegeist 2026, Apps for Software Teams.

Install link: `[INSTALL_LINK]`

Replace `[INSTALL_LINK]` with the Forge distribution link for app `ari:cloud:ecosystem::app/4bf32fe9-8a7d-48a2-990c-f607635a080b` before submitting. Judges install that link on their own Jira Cloud site, then run the seed below.

## The problem

A release ticket can be approved in Jira and still ship a build that the tests never ran. The linked report is green. It is green for a different build, or the person shipping cannot open the report, or the report was edited after someone looked at it. Jira stores the approval. It does not store proof that the evidence still matches.

## What it does

Release Receipt is an issue panel on the release ticket. It reads the ticket’s build id and the test reports linked to it as the person looking at the page, and checks for reports that are linked but hidden from that person.

- Build `a91f`, report passed on `7b42`: **Not verified: tests ran on a different build**, with a link to the report and the two field values.
- Every linked report covers `a91f` and passed: **Verified**.
- A report the viewer cannot open (including one linked after setup in a project they cannot browse), or a field that is missing or ambiguous: **Can't verify**. That never turns green.
- No report, a failed report, a blank build id, and reports that disagree each have their own not-verified headline.

**Seal receipt** writes a fingerprint to Forge storage: the build, each report key, the result, the report’s last updated time, and who sealed it. Edit the report, relink it, or comment on it, and the panel says **Receipt broken: evidence changed since verification** and lists the difference. The seal is not a Jira field, so editing the issue cannot rewrite it.

A workflow validator blocks the Jira transition into Done and Released unless the verdict is Verified and that receipt is still intact. The message is the same reason the panel shows. Issues that are not release tickets are allowed through.

A project page groups up to 25 release tickets by fix version. It calls a version all sealed only when every listed release is verified and the receipt is intact.

There is no AI, no CI plugin, and no call off Atlassian. The data is fictional.

## How it’s built

Forge UI Kit issue panel and project page, plus `jira:workflowValidator`. The verdict is a pure function with unit tests. The panel and the gate both call it.

Jira is read with `api.asUser()`. On the panel that is the viewer’s session. The validator has no session, so it impersonates the account id on the transition event. `read:jira-work` sets `allowImpersonation: true` for that path. Scopes are `read:jira-work`, `read:jira-user`, and `storage:app`.

The data model is ordinary Jira, looked up by name:

- text field **RR Build ID**
- select field **RR Test Result** (`Passed`, `Failed`)
- link type **Release evidence**
- paragraph field **RR Evidence Keys**, optional, for extra report keys to check by hand

Jira leaves out links to issues the viewer cannot read, so the app does not rely on the issue’s link list alone. It replays the release’s change history (read as the person checking) to find every `Release evidence` link that was added or removed, and it asks Jira for the links as the app too. Any report found that way and not readable by the person becomes **Can't verify**. This means a report linked after setup is caught without anyone updating a field. If the history cannot be read in full, the release is not verified.

A release is verified only when every report linked to it was readable, names this build, and passed.

## Limitations

The app checks the recorded build ids and result on the release and its reports, whether the sealed evidence has changed since it was verified, and it blocks the Jira transition. It does **not** hash deployable files or artifacts, it does **not** stop a deployment made outside Jira, and it does not talk to CI. A build id is a value someone typed into a field. A link that is recorded neither in the release’s change history nor in the app’s own view would not be found. A person must click **Seal receipt**.

## Challenges

The first live run on a clean site worked for the three cases and for the gate’s block path, and it found the bugs that had to be fixed before the proof was honest.

- `GET /rest/api/3/field` hides custom fields that are not on a screen yet. A re-run of the seed created duplicate fields. Lookup moved to `/rest/api/3/field/search`.
- `GET /rest/api/3/screenscheme/{id}` returns 405. The working call is `GET /rest/api/3/screenscheme?id=`.
- **RR Evidence Keys** is a paragraph field. Jira v3 returns it as an ADF document, and it rejects a plain string on write. The app was ignoring the hidden key, so a report the user could not see looked like “no linked report” instead of **Can't verify**. The seed writes ADF. The app reads the text nodes.
- You cannot link an issue after it has been locked. The seed links the hidden report and writes its key, then applies the restriction.
- The seeding account had no Set Issue Security permission. The seed checks that permission and, when it is missing, uses a locked second project instead of changing schemes it did not create.
- Attaching the Forge validator needs the workflow search to expand transitions, the project’s workflow scheme read from `values[0]`, and the update validation body wrapped in `{ payload }`.
- Jira hides links to issues you cannot read, and a first fix that relied on a hand-kept field (`RR Evidence Keys`) missed a report added later. The app now replays the release’s change history and was proved live: a hidden second report blocked Done, and unlinking it returned the previous verdict.
- A workflow validator has no user session. `api.asUser()` threw, and every transition was blocked as **Can't verify**, including work that was not a release. The gate now uses offline impersonation of `event.user.accountId`.

## Accomplishments

Deployed to production on a clean Jira Cloud site. The seed’s own check matched all six headlines. The gate, attached by REST, blocked a different-build release, the same release once it was verified but not yet sealed, the release whose report could not be read, and a release that gained a second, hidden report after it was set up.

The verdict, the receipt diff, the gate, and the rollup rule are unit tested. `npm test` is 52 passing tests. Nothing in the verdict is hardcoded to a site’s custom field ids.

## What we learned

Fail closed has to be implemented in the parser, not only in the headline. An ADF document that we treated as “no value” was a silent pass-shaped bug. A validator that cannot see the user is not a safe default: it blocked the whole workflow, which is the wrong failure.

Jira’s permission model is the product. Reading as the current user is what makes **Can't verify** real. The seal has to live in Forge storage, or the person who can edit the report can edit the proof.

## What’s next

Re-seal from the panel is already there after the evidence is fixed. Next is optional file hashing of the build artifact, so the build id itself is not only a typed value, and a check on the CI side. A Marketplace listing is the distribution step after this submission.

## Judge setup

Follow this on a brand-new Jira Cloud site. About ten minutes. Nothing here needs the Forge CLI.

**You need:** a Jira Cloud site where you are a site admin (a trial or paid plan is the safe choice; the app’s gate edits a project workflow, which has not been tried on the Free plan), Node.js 22 or newer, and `git`.

1. **Install the app.** Open `[INSTALL_LINK]` while signed in as a site admin, choose your site, choose **Jira**, and accept the permissions (`read:jira-work` including acting as the user making a transition, `read:jira-user`, and `storage:app`). Do not install it twice: re-installing wipes the app’s sealed receipts.
2. **Make a Jira API token.** Go to <https://id.atlassian.com/manage-profile/security/api-tokens>, create a token, and copy it. It is used only by the seed script on your machine, to create fictional demo tickets.
3. **Get the seed script.** `git clone` this repository and `cd` into it. There is no `npm install`.
4. **Run the seed.**

```bash
export JIRA_BASE_URL=https://your-site.atlassian.net
export JIRA_EMAIL=you@example.com
export JIRA_API_TOKEN=your-jira-api-token
node scripts/seed.mjs
```

The seed creates a company-managed project **RCPT** (the workflow gate does not run on team-managed projects), a second project **RCPH** that your account cannot browse (this is how a report is hidden from you), the fields (`RR Build ID`, `RR Test Result`, `RR Evidence Keys`), the link type **Release evidence**, fictional release and report tickets, and it attaches **Release Receipt gate** to the Done transition. It then checks the app’s verdicts against the live tickets and prints the ticket URLs. It is safe to run again.

**What to look for in the output:** a line that says the hidden report is hidden, a line that the gate is attached (or already attached), and `ok` for each demo ticket. If it says the gate could not be attached, follow the printed clicks: **Settings → Work items → Workflows →** the RCPT workflow **→ Edit →** the transition into Done **→ Validators → Add validator → Release Receipt gate → Update → Publish**.

5. **Check the panel and the gate.** Open the tickets the seed printed. The **Release Receipt** panel appears on release issues. Open the checkout release first.

| Ticket | What you should see |
| --- | --- |
| Release checkout service (`rr-id-checkout-release`) | **Not verified: tests ran on a different build** |
| Unlink the 7b42 report, link the a91f report (`rr-id-report-a91f`) with **Release evidence**, then **Check again** | **Verified** |
| Release billing service (`rr-id-billing-release`) | **Can't verify** (its report is in a project you cannot browse) |
| Release shipping service (`rr-id-shipping-release`) | **Can't verify** (a second report was linked after setup and is hidden from you) |
| Release payments service (`rr-id-payments-release`): **Seal receipt**, move it to Done | Allowed |
| Move it back to To Do, set the payments report’s RR Test Result to Failed, **Check again**, then move it to Done | **Receipt broken: evidence changed since verification**, and Jira refuses the move |

6. **Reset and repeat (optional).** `node scripts/demo-reset.mjs` with the same three variables puts the demo back to its starting state. It deletes nothing.

Leaving the 7b42 report linked when you add the a91f report shows **Not verified: linked reports disagree**.

**If the gate says it can’t verify who you are:** the gate acts as the person making the transition. That needs the app to have been installed through the install link by a site admin, with the permissions above accepted.

The project page **Release Receipt**, in project RCPT, lists the same tickets by fix version. `DEMO.md` is the shot list for the video. Full notes are in `README.md`.
