# Release Receipt

**Static Signal Ltd (UK) · Codegeist 2026 · Apps for Software Teams**

Bonus prizes entered: **Best Agents (Rovo)** and **Best app with Atlassian MCP**.

## Tagline

Tamper-evident release verification for Jira and Rovo. Release Receipt proves that the test evidence behind a release still matches the build about to ship, seals that proof in Forge storage, blocks Done in Jira when it no longer holds, and answers release-readiness questions in Rovo.

## Inspiration

A release ticket can be approved in Jira and still ship a build that the tests never ran. The linked report is green. It is green for a different build, or the person shipping cannot open the report, or the report was edited after someone looked at it. Jira stores the approval. It does not store proof that the evidence still matches.

> “This release was approved. Then someone changed the test evidence. Release Receipt catches that change and blocks the Jira transition.”

## What it does

**The panel.** Release Receipt adds an issue panel to the release ticket. It reads the ticket’s build id and the test reports linked to it as the person looking at the page, and checks for reports that are linked but hidden from that person.

- Build `a91f`, report passed on `7b42`: **Not verified: tests ran on a different build**, with a link to the report and both field values.
- Every linked report covers `a91f` and passed: **Verified**.
- A report the viewer cannot open (including one linked after setup in a project they cannot browse), or a field that is missing or ambiguous: **Can't verify**. That never turns green.
- No report, a failed report, a blank build id, and reports that disagree each have their own not-verified headline.

**The sealed receipt.** **Seal receipt** writes a fingerprint to Forge storage: the build, each report key, the result, the report’s last updated time, and who sealed it. Edit the report, relink it, or comment on it, and the panel says **Receipt broken: evidence changed since verification**, with a **What changed** list. The seal is in Forge storage, not a Jira field, so editing the issue cannot rewrite it.

**The workflow gate.** The **Release Receipt gate** (`jira:workflowValidator`) blocks the transition into Done or Released unless the verdict is Verified and the sealed receipt is still intact. Jira’s message gives the same verdict as the panel. Issues that are not release tickets are allowed through.

**The project page.** Groups up to 25 release tickets by fix version, and calls a version all sealed only when every listed release is verified and its receipt is intact.

**The Rovo agent.** The **Release Receipt** agent answers “Is this release verified?”, “Why is Done blocked for this release?” and “Which releases in this project are not ready to ship?”. In the demo it reviews project RCPT and lists every release that is not ready, grouped by fix version, with the panel’s verdict and reason, including RCPT-17’s **Receipt broken**.

**Two Rovo actions, also exposed through Atlassian MCP.**

- `check-release` (“Check a release”): the verdict for one release ticket, whether the Done gate would allow it, the receipt state and the linked reports.
- `list-project-releases` (“List releases in a project”): every release ticket in a project, grouped by fix version, with its verdict, receipt state and a `readyToShip` flag.

Both are read-only. They are the tools of the app’s `rovo:mcp` server, so a custom agent in Rovo Studio, or any MCP client, gets the same answer as the panel. An open skill file tells third-party agents how to read it.

No call leaves Atlassian. The demo data is fictional.

## How we built it

Forge modules: `jira:issuePanel` and `jira:projectPage` (UI Kit), `jira:workflowValidator`, `rovo:agent`, two `action` modules and `rovo:mcp`, with Forge KVS storage, on the Node.js 22 runtime. Scopes are `read:jira-work`, `read:jira-user` and `storage:app` only: no Jira write scope, no remotes and no external fetch.

One pure function decides the verdict. The panel, the gate, the project page and the two actions all call it, so they cannot disagree.

Jira is read as the person: the viewer’s session on the panel, the asker on the Rovo actions, and on the validator (which has no session) the account id on the transition event, through Forge offline impersonation (`read:jira-work` with `allowImpersonation: true`). The app never reads a report on someone’s behalf that they could not open themselves.

The data model is ordinary Jira, looked up by name: text field **RR Build ID**, select field **RR Test Result** (`Passed`, `Failed`), link type **Release evidence**, and an optional paragraph field **RR Evidence Keys**.

Jira leaves out links to issues the viewer cannot read, so the app does not rely on the issue’s link list alone. It replays the release’s change history, read as the person checking, to find every **Release evidence** link that was added or removed, and asks Jira for the links as the app too. Any report found that way that the person cannot read makes the release **Can't verify**. If the history cannot be read in full, the release is not verified.

**How it meets the technology requirement:** it is a Forge app (a Forge manifest with seven module types: issue panel, project page, workflow validator, Rovo agent, actions, Rovo MCP and functions; Forge KVS storage), deployed to Forge production and installed through a Forge distribution link.

## Challenges we ran into

- **Paragraph fields are ADF.** Jira’s v3 API returns **RR Evidence Keys** as an ADF document. Read as “no value”, it hid a key someone had typed in: a pass-shaped bug. The app now reads the ADF text nodes, so a typed key is never silently dropped.
- **Hidden links.** A release could look clean while a hidden report was linked to it. The app now replays the change history as the person and also asks Jira as the app. Proved live: a hidden second report blocked Done, and unlinking it returned the previous verdict.
- **A validator with no user session.** `api.asUser()` threw in the background, so every transition on the site was blocked, including work that was not a release. The gate now impersonates the person making the transition, and only them.
- **A bundle that only loads on the build machine.** One bundle baked in a build-machine path. The bundle check now loads every built bundle in an empty directory in a fresh process and runs the end-to-end scenarios against it.
- **Adding Rovo without widening access.** The agent, its actions and the MCP server sit on the same verdict function, with the same three scopes and zero egress.

## Accomplishments that we’re proud of

- **It fails closed, and that is tested, not asserted.** 246 automated tests, including end-to-end scenarios run against the built bundles that are deployed, randomised tests (5 million generated cases, no rule broken), and mutation testing, where the code is broken one token at a time to check that a test notices (85–98% per file on the files that decide a verdict).
- **Checked live in production.** A Done attempt on all eight demo releases was refused, each with the right message. The panel, the project page and the Rovo agent gave the same verdicts on the test site, and the panel on a second site installed through the public link.
- **The AI is not trusted with the decision.** The agent is handed a verdict and a `readyToShip` flag that is true exactly when the gate would allow Done. A test asserts that for every state. Who is asking comes from the Forge context, never from the model’s input. It cannot seal, edit or transition anything.

## What we learned

Fail closed has to be implemented in the parser, not only in the headline. A validator that cannot see the user is not a safe default: it blocked the whole workflow, which is the wrong failure.

Jira’s permission model is the product. Reading as the current user is what makes **Can't verify** real. The seal has to live in Forge storage, or the person who can edit the report can edit the proof. And an assistant is only as trustworthy as the verdict behind it, so Rovo reports Release Receipt’s deterministic verdict rather than forming its own opinion.

## What’s next

**Package binding** is built and tested but switched off in this release. You attach the package, and the app hashes it and verifies, offline, a QA attestation signed by the GitHub Actions workflow that ran the tests (Sigstore). A different file, a wrong signer or a tampered bundle is refused. It goes live once a real signed attestation is installed. After that: reading the build id from the deployment record instead of a typed field, a receipt export for auditors, and a Marketplace listing.

## Honest scope

Release Receipt checks the recorded build ids and results on the release and its reports, and whether the sealed evidence has changed since it was verified, and it blocks the Jira transition. It does **not** hash deployable files in this release, it does **not** stop a deployment made outside Jira, and it does not talk to CI. A build id is a value someone typed into a field. A link recorded neither in the release’s change history nor in the app’s own view would not be found. A person must click **Seal receipt**.

## Bonus prize write-ups

**Best Agents (Rovo).** The **Release Receipt** agent (`rovo:agent`) answers the three questions a release manager asks on ship day: is this release verified, why is Done blocked, and which releases are not ready. It is built so it cannot overstate. Its two actions return the verdict computed by the same function as the panel and the gate, read Jira as the person asking (never as the app), and carry a `readyToShip` flag that is true exactly when the gate would allow Done. The agent is read-only: sealing a receipt stays a person’s click, because a receipt is a signature. Shown in the video at 2:05.

**Best app with Atlassian MCP.** The same two actions are the tools of a `rovo:mcp` server named **Release Receipt** (`check-release`, `list-project-releases`). A custom agent in Rovo Studio, or any MCP client connected to `https://mcp.atlassian.com/forge/4bf32fe9-8a7d-48a2-990c-f607635a080b` once an admin turns the tools on, gets the panel’s verdict with the asker’s own permissions: a hidden report stays hidden and reads Can't verify. The repository ships an open skill file, `skills/release-receipt/SKILL.md` (MIT licence), that third-party agents can load. It gives the connection details, the output fields, a reply for each verdict, and rules such as “say ready only when `readyToShip` is true” and “Can't verify is not a pass”. A test keeps it in step with the manifest and the actions’ real output.

## Built with

Atlassian Forge (Node.js 22) · Forge UI Kit · Jira Cloud · `jira:issuePanel`, `jira:projectPage`, `jira:workflowValidator` · Rovo (`rovo:agent`, `action`) · Atlassian MCP (`rovo:mcp`) · Forge KVS · JavaScript

## Links

- Install link (Forge distribution link, “Sharing with anyone”, production; install as a Jira site admin):
  https://developer.atlassian.com/console/install/4bf32fe9-8a7d-48a2-990c-f607635a080b?signature=AYABeCH5%2FjJloLCoZ%2BuhSwEqFpIAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBIGvG8Ju66eNEjfXFp1hCGQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDIPvphydeSurwu4iewIBEIA7Bp9QqCzX4vUOxH1WMTdjzlZHkL%2FGtoLfzINOT%2FkpYu8jHGGYXWZXKxReJSasbdylAOTNgIfGRgHlL8EAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgF7%2FYwzhdhkGt%2Fze2L2e2MCAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMvCO5geVOoRlOi%2FbWAgEQgDuAkhQVi%2BYmT%2BidGobPz8O5UF%2FiUTvl35l1ZEC%2BH7lFuQtoHNphw9SrrM4G0w7DjNO6sOWcZK6v%2FXexggAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfeTz84xgm0C67rmz8o1Wz8AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwgMCWxaYP6NjUrUccCARCAOxiCMhPcv3gX0ZUd1Sz19vA%2By%2BwgeGBhwp4SungM1tbpqff1a%2FFOz7UfsUfCPSjOhaJgiatvoOXI3hdFAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHZFWCf94056lJjl16WB%2Bbr%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADI6nGJ2EDXPlci2RgyNET31xnhYOX7prlbrgZ%2BpLLcKj9WIBG8lqzSISz2R0RvPj25YE3PxRq110%2F0QOFAWIKymDTM%3D&product=jira
- Demo video (2:39): *YouTube URL, add after upload*
- Testing instructions: `JUDGE-SETUP.md`
- Source and skill file: https://github.com/LaBlueberryPie/Project-Forge (`skills/release-receipt/SKILL.md`)
