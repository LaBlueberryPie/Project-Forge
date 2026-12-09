# Release Receipt

Static Signal Ltd (UK). Codegeist 2026, Apps for Software Teams.

Install link: `[INSTALL_LINK]`

Replace `[INSTALL_LINK]` with the Forge distribution link for app `ari:cloud:ecosystem::app/4bf32fe9-8a7d-48a2-990c-f607635a080b` before submitting. Judges install that link on their own Jira Cloud site, then run the seed below.

## The problem

A release ticket can be approved in Jira and still ship a build that the tests never ran. The linked report is green. It is green for a different build, or the person shipping cannot open the report, or the report was edited after someone looked at it. Jira stores the approval. It does not store proof that the evidence still matches.

## What it does

Release Receipt is an issue panel on the release ticket. It reads the ticket’s build id and every linked test report as the person looking at the page.

- Build `a91f`, report passed on `7b42`: **Not verified: tests ran on a different build**, with a link to the report and the two field values.
- Every linked report covers `a91f` and passed: **Verified**.
- A report the viewer cannot open, or a field that is missing or ambiguous: **Can't verify**. That never turns green.
- No report, a failed report, a blank build id, and reports that disagree each have their own not-verified headline.

**Seal receipt** writes a fingerprint to Forge storage: the build, each report key, the result, the report’s last updated time, and who sealed it. Edit the report, relink it, or comment on it, and the panel says **Receipt broken: evidence changed since verification** and lists the difference. The seal is not a Jira field, so editing the issue cannot rewrite it.

A workflow validator blocks Done and Released unless the verdict is Verified and that receipt is still intact. The message is the same reason the panel shows. Issues that are not release tickets are allowed through.

A project page groups up to 25 release tickets by fix version. It calls a version all sealed only when every listed release is verified and the receipt is intact.

There is no AI, no CI plugin, and no call off Atlassian. The data is fictional.

## How it’s built

Forge UI Kit issue panel and project page, plus `jira:workflowValidator`. The verdict is a pure function with unit tests. The panel and the gate both call it.

Jira is read with `api.asUser()`. On the panel that is the viewer’s session. The validator has no session, so it impersonates the account id on the transition event. `read:jira-work` sets `allowImpersonation: true` for that path. Scopes are `read:jira-work`, `read:jira-user`, and `storage:app`.

The data model is ordinary Jira, looked up by name:

- text field **RR Build ID**
- select field **RR Test Result** (`Passed`, `Failed`)
- link type **Release evidence**
- paragraph field **RR Evidence Keys**, for reports the viewer may not be allowed to see, because Jira omits those links

A release is verified only when every linked report was readable, names this build, and passed.

## Challenges

The first live run on a clean site worked for the three cases and for the gate’s block path, and it found the bugs that had to be fixed before the proof was honest.

- `GET /rest/api/3/field` hides custom fields that are not on a screen yet. A re-run of the seed created duplicate fields. Lookup moved to `/rest/api/3/field/search`.
- `GET /rest/api/3/screenscheme/{id}` returns 405. The working call is `GET /rest/api/3/screenscheme?id=`.
- **RR Evidence Keys** is a paragraph field. Jira v3 returns it as an ADF document, and it rejects a plain string on write. The app was ignoring the hidden key, so a report the user could not see looked like “no linked report” instead of **Can't verify**. The seed writes ADF. The app reads the text nodes.
- You cannot link an issue after it has been locked. The seed links the hidden report and writes its key, then applies the restriction.
- The seeding account had no Set Issue Security permission. The seed checks that permission and, when it is missing, uses a locked second project instead of changing schemes it did not create.
- Attaching the Forge validator needs the workflow search to expand transitions, the project’s workflow scheme read from `values[0]`, and the update validation body wrapped in `{ payload }`.
- A workflow validator has no user session. `api.asUser()` threw, and every transition was blocked as **Can't verify**, including work that was not a release. The gate now uses offline impersonation of `event.user.accountId`.

## Accomplishments

Deployed to production on a clean Jira Cloud site. The seed’s own check matched all six headlines. The gate, attached by REST, blocked a different-build release, the same release once it was verified but not yet sealed, and the release whose report could not be read.

The verdict, the receipt diff, the gate, and the rollup rule are unit tested. `npm test` is 44 passing tests. Nothing in the verdict is hardcoded to a site’s custom field ids.

## What we learned

Fail closed has to be implemented in the parser, not only in the headline. An ADF document that we treated as “no value” was a silent pass-shaped bug. A validator that cannot see the user is not a safe default: it blocked the whole workflow, which is the wrong failure.

Jira’s permission model is the product. Reading as the current user is what makes **Can't verify** real. The seal has to live in Forge storage, or the person who can edit the report can edit the proof.

## What’s next

Re-seal from the panel is already there after the evidence is fixed. Next is a trigger that keeps **RR Evidence Keys** in step when someone links or unlinks a report, so a hidden report added after seeding is indexed without a manual edit. A Marketplace listing is the distribution step after this submission.

## Judge setup

You need a Jira Cloud site where you are an admin, Node.js 22, and a Jira API token for that admin. The workflow gate only runs on company-managed projects. The seed creates one.

1. Install the app from `[INSTALL_LINK]` onto your site. Accept the scopes `read:jira-work`, `read:jira-user`, and `storage:app`.
2. Clone this repository.
3. Seed the fictional project:

```bash
export JIRA_BASE_URL=https://your-site.atlassian.net
export JIRA_EMAIL=you@example.com
export JIRA_API_TOKEN=your-jira-api-token
node scripts/seed.mjs
```

The script prints browse URLs and checks the headlines. It exits with an error if the hidden report is still readable by your account. Do not treat case 3 as ready until that line says the report is hidden.

If the log says the gate was not attached, add **Release Receipt gate** to the Done transition of the project workflow and publish it. The validator allows issues that are not release tickets, so other work can still move to Done.

4. Open the tickets the seed printed.

| Ticket | What you should see |
| --- | --- |
| Release checkout service (`rr-id-checkout-release`) | **Not verified: tests ran on a different build** |
| After you unlink the 7b42 report and link the a91f report (`rr-id-report-a91f`), then **Check again** | **Verified** |
| **Seal receipt**, then set that report’s RR Test Result to Failed and **Check again** | **Receipt broken: evidence changed since verification** |
| Transition the checkout release to Done | Blocked, with that reason |
| Release billing service (`rr-id-billing-release`) | **Can't verify** |

Leaving the 7b42 report linked when you add the a91f report shows **Not verified: linked reports disagree**. Every linked report has to cover the release build.

The project page **Release Receipt**, in project RCPT, lists the same tickets by fix version.

`DEMO.md` is the shot list if you are recording. Full field and command notes are in `README.md`.
