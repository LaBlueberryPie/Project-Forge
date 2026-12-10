# Release Receipt

Static Signal Ltd (UK). Codegeist 2026, Apps for Software Teams.

Install link: `https://developer.atlassian.com/console/install/4bf32fe9-8a7d-48a2-990c-f607635a080b?signature=AYABeCH5%2FjJloLCoZ%2BuhSwEqFpIAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBIGvG8Ju66eNEjfXFp1hCGQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDIPvphydeSurwu4iewIBEIA7Bp9QqCzX4vUOxH1WMTdjzlZHkL%2FGtoLfzINOT%2FkpYu8jHGGYXWZXKxReJSasbdylAOTNgIfGRgHlL8EAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgF7%2FYwzhdhkGt%2Fze2L2e2MCAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMvCO5geVOoRlOi%2FbWAgEQgDuAkhQVi%2BYmT%2BidGobPz8O5UF%2FiUTvl35l1ZEC%2BH7lFuQtoHNphw9SrrM4G0w7DjNO6sOWcZK6v%2FXexggAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfeTz84xgm0C67rmz8o1Wz8AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwgMCWxaYP6NjUrUccCARCAOxiCMhPcv3gX0ZUd1Sz19vA%2By%2BwgeGBhwp4SungM1tbpqff1a%2FFOz7UfsUfCPSjOhaJgiatvoOXI3hdFAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHZFWCf94056lJjl16WB%2Bbr%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADI6nGJ2EDXPlci2RgyNET31xnhYOX7prlbrgZ%2BpLLcKj9WIBG8lqzSISz2R0RvPj25YE3PxRq110%2F0QOFAWIKymDTM%3D&product=jira`

This is the Forge distribution link (“Sharing with anyone”) for app `ari:cloud:ecosystem::app/4bf32fe9-8a7d-48a2-990c-f607635a080b`. It is tested: the app was installed on a second Jira Cloud site through it. Judges install that link on their own Jira Cloud site, then run the seed below.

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
- The first real browser view showed Jira’s loading skeleton forever on the panel and the project page. The UI Kit entries exported a component but never called `ForgeReconciler.render`, so nothing was ever sent to Jira. Every earlier check had gone through REST and the gate, which do not use the UI. The entries now render, a resolver error or a 25-second silence shows a visible error, and a headless check renders both surfaces through the real UI Kit reconciler.
- Once the UI rendered, every backend call failed in production with `out_namespaceObject is not a constructor`: Forge’s webpack gives a `type: module` package the whole CommonJS export for a default import, so `new Resolver()` threw. Unit tests could not see it because they run the sources unbundled. A check that bundles with Forge’s webpack settings now reproduces it and guards the fix.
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

**You need:** a Jira Cloud site where you are a site admin, Node.js 22 or newer, and `git` (or a downloaded copy of this repository). The seed was run end to end on a second, fresh site (paid plan). It has not been tried on the Free plan.

1. **Install the app.** Open `https://developer.atlassian.com/console/install/4bf32fe9-8a7d-48a2-990c-f607635a080b?signature=AYABeCH5%2FjJloLCoZ%2BuhSwEqFpIAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBIGvG8Ju66eNEjfXFp1hCGQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDIPvphydeSurwu4iewIBEIA7Bp9QqCzX4vUOxH1WMTdjzlZHkL%2FGtoLfzINOT%2FkpYu8jHGGYXWZXKxReJSasbdylAOTNgIfGRgHlL8EAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgF7%2FYwzhdhkGt%2Fze2L2e2MCAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMvCO5geVOoRlOi%2FbWAgEQgDuAkhQVi%2BYmT%2BidGobPz8O5UF%2FiUTvl35l1ZEC%2BH7lFuQtoHNphw9SrrM4G0w7DjNO6sOWcZK6v%2FXexggAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfeTz84xgm0C67rmz8o1Wz8AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwgMCWxaYP6NjUrUccCARCAOxiCMhPcv3gX0ZUd1Sz19vA%2By%2BwgeGBhwp4SungM1tbpqff1a%2FFOz7UfsUfCPSjOhaJgiatvoOXI3hdFAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHZFWCf94056lJjl16WB%2Bbr%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADI6nGJ2EDXPlci2RgyNET31xnhYOX7prlbrgZ%2BpLLcKj9WIBG8lqzSISz2R0RvPj25YE3PxRq110%2F0QOFAWIKymDTM%3D&product=jira` while signed in as a site admin, choose your site, choose **Jira**, and accept the permissions (`read:jira-work` including acting as the user making a transition, `read:jira-user`, and `storage:app`). Do not install it twice: re-installing wipes the app’s sealed receipts. On our second site this install worked through this link.
2. **Make a Jira API token.** Go to <https://id.atlassian.com/manage-profile/security/api-tokens>, create a token, and copy it. It is used only by the scripts on your machine, to create fictional demo tickets.
3. **Get the seed script.** `git clone` this repository (or download its source) and `cd` into the folder that contains `scripts/seed.mjs`, `SUBMISSION.md` and `README.md`. There is no `npm install`.
4. **Run the seed**, from that folder:

```bash
export JIRA_BASE_URL=https://your-site.atlassian.net
export JIRA_EMAIL=you@example.com
export JIRA_API_TOKEN=your-jira-api-token
node scripts/seed.mjs
```

The seed creates a company-managed project **RCPT** (the workflow gate does not run on team-managed projects), a second project **RCPH** that your account cannot browse (this is how a report is hidden from you), the fields (`RR Build ID`, `RR Test Result`, `RR Evidence Keys`), the link type **Release evidence**, fictional release and report tickets, and it attaches **Release Receipt gate** to the Done transition. It then checks the app’s verdicts against the live tickets and prints the ticket URLs. It takes about a minute and is safe to run again.

**Ticket numbers are not fixed.** The seed finds tickets by label (`rr-id-…`), not by key. On our test site the checkout release is RCPT-7; on our second site it is RCPT-9. Use the keys the seed prints, or search `labels = rr-id-checkout-release`.

**What to look for in the output:**
- a line that says the hidden report is hidden (for each of RCPH-1 and RCPH-2);
- `Attached the gate on … to: Done.` (or `already on … Done`);
- `ok` for the demo tickets.

One line says `skip … shipping-release: the app answers "Can't verify"; this script reads as the same user and cannot see the hidden link.` That is expected. It is the hidden-report-added-later case, and `node scripts/prove-hidden.mjs` proves it with the gate (step 6).

If it says the gate could not be attached, follow the printed clicks: **Settings → Work items → Workflows →** the RCPT workflow **→ Edit →** the transition into Done **→ Validators → Add validator → Release Receipt gate → Update → Publish**.

5. **Check the gate.** Each check below is a Done transition on a release ticket: open the issue, change its status to **Done**, and read Jira’s message. Everything you try stays in To Do. These are the results from our second, fresh site, installed through the link above:

| Ticket (label) | Done transition | Result |
| --- | --- | --- |
| Release checkout service (`rr-id-checkout-release`), linked to the 7b42 report | refused | **Release Receipt blocked this transition. Not verified: tests ran on a different build.** The release build is a91f. The report has RR Build ID 7b42 (Passed). |
| Same release, with the 7b42 report unlinked and the a91f report linked (`rr-id-report-a91f`) | refused | **Release Receipt blocked this transition. The evidence matches this build, but no receipt has been sealed.** Open the issue and seal the receipt, then try again. |
| Release billing service (`rr-id-billing-release`) | refused | **Release Receipt blocked this transition. Can't verify.** The hidden report (found in the release's change history) is not visible to you… |
| Release shipping service (`rr-id-shipping-release`), which gained a second report in the locked project after setup | refused | **Release Receipt blocked this transition. Can't verify.** The hidden report (found in the release's change history) is not visible to you… |

The **matching build is verified but still refused** because nobody has sealed it. That is deliberate: the gate needs a sealed receipt. Seal it yourself with step 6.

6. **Seal, and see the gate allow and then block.** This part needs a person in the browser, because only the **Seal receipt** button writes a seal.
   1. Open Release payments service (`rr-id-payments-release`). The panel says **Verified**. Click **Seal receipt**.
   2. Move it to Done. The gate allows it.
   3. Move it back to To Do. Open its report (`rr-id-report-payments`), change **RR Test Result** from Passed to Failed, save.
   4. Back on the release, click **Check again**. The panel says **Receipt broken: evidence changed since verification**.
   5. Move it to Done. Jira refuses, with the same reason.

7. **Reset and repeat (optional).** To repeat the seal, Done, tamper and blocked sequence exactly as the video does, follow "Repeating the take" in `DEMO.md`. `node scripts/demo-reset.mjs` with the same three variables puts the demo back to its starting state. It deletes nothing, and it works on a second site too.

**Hidden report added later, as a script:** `node scripts/prove-hidden.mjs` links and unlinks a report in the locked project on the shipping release and prints the gate’s answer each time: blocked, then back to “no receipt has been sealed”, then blocked again. It leaves the link in place.

Leaving the 7b42 report linked when you add the a91f report shows **Not verified: linked reports disagree**.

**If the gate says it can’t verify who you are:** the gate acts as the person making the transition. That needs the app to have been installed through the install link by a site admin, with the permissions above accepted.

The project page **Release Receipt**, in project RCPT, lists the same tickets by fix version. `DEMO.md` is the shot list for the video. Full notes are in `README.md`.

**Broken receipt on the panel:** under **Receipt broken: evidence changed since verification** the panel shows a **What changed** section. Each line is one difference from the sealed receipt: a changed result or build on a report, a new updated time, a report linked or unlinked after the seal. The detail reads “The sealed receipt no longer matches the evidence. Seal a new receipt to record it again.”
