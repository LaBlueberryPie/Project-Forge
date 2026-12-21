# Release Receipt

**Static Signal Ltd (UK) · Codegeist 2026 · Apps for Software Teams**

Bonus prizes entered: **Best Agents (Rovo)** and **Best app with Atlassian MCP**.

## Tagline

Tamper-evident release verification for Jira and Rovo. Release Receipt proves that the test evidence behind a release still matches the build about to ship, seals that proof in Forge storage, blocks Done in Jira when it no longer holds, and answers release-readiness questions in Rovo.

## Inspiration

A release ticket can be approved in Jira and still ship a build the tests never ran. The linked report is green, but for a different build. Or the person shipping can't open it. Or someone edited it after it was checked. Jira records the approval. It doesn't record proof that the evidence still matches.

> “This release was approved. Then someone changed the test evidence. Release Receipt catches that change and blocks the Jira transition.”

## What it does

**Issue panel.** On every release ticket, Release Receipt compares the ticket's build id with each linked test report, reading Jira as the person looking at the page. It also finds reports that are linked but hidden from that person.

- Release build `a91f`, report passed on `7b42`: **Not verified: tests ran on a different build**, naming both values.
- Every linked report covers `a91f` and passed: **Verified**.
- A report the viewer can't open, or a field that is missing or ambiguous: **Can't verify**. It never turns green.
- No report, a failed report, a blank build id, or reports that disagree: each has its own *Not verified* headline.

**Sealed receipt.** **Seal receipt** stores a fingerprint in Forge storage: the build, each report, its result and last-updated time, and who sealed it. If anyone edits, relinks or comments on the evidence afterwards, the panel shows **Receipt broken: evidence changed since verification** and lists what changed. The seal lives in Forge storage, not in a Jira field, so editing the issue can't rewrite it.

**Workflow gate.** The **Release Receipt gate** (`jira:workflowValidator`) blocks the move to Done or Released unless the release is Verified and its receipt is intact. Jira's error gives the same verdict as the panel. Issues that aren't release tickets pass through.

**Project page.** Shows up to 25 releases grouped by fix version. A version counts as sealed only when every release in it is verified and its receipt is intact.

**Rovo agent.** The **Release Receipt** agent answers “Is this release verified?”, “Why is Done blocked for this release?” and “Which releases in this project are not ready to ship?”. In the demo it lists every release in project RCPT that isn't ready, by fix version, with the panel's verdict and reason, including RCPT-17's broken receipt.

**Rovo actions and Atlassian MCP.** Two read-only actions sit behind the agent, and are also served as the tools of the app's `rovo:mcp` server:

- `check-release`: one release's verdict, whether the Done gate would allow it, the receipt state and the linked reports.
- `list-project-releases`: every release in a project by fix version, with its verdict, receipt state and a `readyToShip` flag.

A custom agent in Rovo Studio, or any MCP client, gets the same answer as the panel. An open skill file tells third-party agents how to read it.

Nothing leaves Atlassian. All demo data is fictional.

## How we built it

**Forge modules.** `jira:issuePanel` and `jira:projectPage` (UI Kit), `jira:workflowValidator`, `rovo:agent`, two `action` modules and `rovo:mcp`, with Forge KVS storage, on Node.js 22. Scopes: `read:jira-work`, `read:jira-user` and `storage:app`. No Jira write scope, no remotes, no external fetch.

**One verdict function.** The panel, the gate, the project page and both actions call the same pure function, so they can't disagree.

**Reads as the person.** The panel uses the viewer's session and the Rovo actions use the asker's. The validator has no session, so it impersonates the person making the transition through Forge offline impersonation (`allowImpersonation: true` on `read:jira-work`). The app never shows anyone a report they couldn't open themselves.

**Ordinary Jira data.** Text field **RR Build ID**, select field **RR Test Result** (`Passed`, `Failed`), link type **Release evidence**, and an optional paragraph field **RR Evidence Keys**, all looked up by name.

**Finding hidden evidence.** Jira leaves out links to issues the viewer can't read. So the app replays the release's change history as that person, to find every **Release evidence** link ever added or removed, and also asks Jira for the links as the app. Any report found that way that the person can't read makes the release **Can't verify**. If the history can't be read in full, the release isn't verified.

**Technology requirement.** A Forge app (a Forge manifest with seven module types, and Forge KVS storage), deployed to Forge production and installed through a Forge distribution link.

## Challenges we ran into

- **Paragraph fields are ADF.** Jira's v3 API returns **RR Evidence Keys** as an ADF document. Read as “no value”, it hid a key someone had typed: a bug that looked like a pass. The app now reads the ADF text nodes, so a typed key is never dropped.
- **Hidden links.** A release could look clean while a hidden report was linked to it. Replaying the change history as the person, and asking Jira as the app, closed that gap. Proved live: a hidden second report blocked Done, and unlinking it restored the previous verdict.
- **A validator with no user.** `api.asUser()` threw in the background, which blocked every transition on the site, releases or not. The gate now impersonates the person making the transition, and only them.
- **A bundle that only loaded on the build machine.** One bundle baked in a local path. Our bundle check now loads every built bundle from an empty directory in a fresh process and runs the end-to-end scenarios against it.
- **Adding AI without widening access.** The agent, its actions and the MCP server reuse the same verdict function, with the same three scopes and zero egress.

## Accomplishments that we're proud of

- **Fail-closed, and tested rather than asserted.** 246 automated tests: end-to-end scenarios against the exact bundles we deploy, randomised tests (5 million generated cases, no rule broken), and mutation testing, which breaks the code one token at a time to check that a test notices (85–98% per file on the verdict code).
- **Checked live in production.** Moving each of the eight demo releases to Done was refused, each with the right message. The panel, project page and Rovo agent agreed on the test site, and the panel worked on a second site installed through the public link.
- **The AI never makes the call.** The agent receives a verdict and a `readyToShip` flag that is true exactly when the gate would allow Done, and a test checks this for every state. Who is asking comes from the Forge context, never from the model's input. It can't seal, edit or transition anything.

## What we learned

Fail-closed has to live in the parser, not only in the headline. And a validator that can't see the user isn't a safe default: it blocked the whole workflow, which is the wrong way to fail.

Jira's permission model is the product. Reading as the current user is what makes **Can't verify** real. The seal has to live in Forge storage, or whoever can edit the report can edit the proof. And an assistant is only as trustworthy as the verdict behind it, so Rovo reports Release Receipt's deterministic verdict instead of forming its own opinion.

## What's next

**Package binding** is built and tested, but switched off in this release. Attach the package, and the app hashes it and verifies, offline, a QA attestation signed by the GitHub Actions workflow that ran the tests (Sigstore). A different file, the wrong signer or a tampered bundle is refused. It goes live once a real signed attestation is installed. After that: reading the build id from the deployment record instead of a typed field, a receipt export for auditors, and a Marketplace listing.

## Honest scope

Release Receipt checks the recorded build ids and results on a release and its reports, checks whether sealed evidence has changed, and blocks the Jira transition. In this release it does **not** hash deployable files, does **not** stop deployments made outside Jira, and doesn't talk to CI. A build id is a value someone typed. A link recorded neither in the change history nor in the app's own view wouldn't be found. A person must click **Seal receipt**.

## Bonus prize write-ups

**Best Agents (Rovo).** The **Release Receipt** agent answers the three questions a release manager asks on ship day: is this release verified, why is Done blocked, and which releases aren't ready. It's built so it can't overstate. Its two actions return the verdict from the same function as the panel and the gate, read Jira as the person asking (never as the app), and carry a `readyToShip` flag that is true exactly when the gate would allow Done. It's read-only: sealing a receipt stays a person's click, because a receipt is a signature. Shown in the video at 2:05.

**Best app with Atlassian MCP.** The same two actions are the tools of the app's `rovo:mcp` server, **Release Receipt** (`check-release`, `list-project-releases`). A custom agent in Rovo Studio, or any MCP client connected to `https://mcp.atlassian.com/forge/4bf32fe9-8a7d-48a2-990c-f607635a080b` once an admin turns the tools on, gets the panel's verdict with the asker's own permissions: a hidden report stays hidden and reads **Can't verify**. The repository ships an open skill file, `skills/release-receipt/SKILL.md` (MIT licence), that third-party agents can load. It gives the connection details, the output fields, a reply for each verdict, and rules such as “say ready only when `readyToShip` is true” and “Can't verify is not a pass”. A test keeps it in step with the manifest and the actions' real output.

## Built with

Atlassian Forge (Node.js 22) · Forge UI Kit · Jira Cloud · `jira:issuePanel`, `jira:projectPage`, `jira:workflowValidator` · Rovo (`rovo:agent`, `action`) · Atlassian MCP (`rovo:mcp`) · Forge KVS · JavaScript

## Links

- Install link (Forge distribution link, “Sharing with anyone”, production; install as a Jira site admin):
  https://developer.atlassian.com/console/install/4bf32fe9-8a7d-48a2-990c-f607635a080b?signature=AYABeCH5%2FjJloLCoZ%2BuhSwEqFpIAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBIGvG8Ju66eNEjfXFp1hCGQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDIPvphydeSurwu4iewIBEIA7Bp9QqCzX4vUOxH1WMTdjzlZHkL%2FGtoLfzINOT%2FkpYu8jHGGYXWZXKxReJSasbdylAOTNgIfGRgHlL8EAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgF7%2FYwzhdhkGt%2Fze2L2e2MCAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMvCO5geVOoRlOi%2FbWAgEQgDuAkhQVi%2BYmT%2BidGobPz8O5UF%2FiUTvl35l1ZEC%2BH7lFuQtoHNphw9SrrM4G0w7DjNO6sOWcZK6v%2FXexggAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfeTz84xgm0C67rmz8o1Wz8AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwgMCWxaYP6NjUrUccCARCAOxiCMhPcv3gX0ZUd1Sz19vA%2By%2BwgeGBhwp4SungM1tbpqff1a%2FFOz7UfsUfCPSjOhaJgiatvoOXI3hdFAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHZFWCf94056lJjl16WB%2Bbr%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADI6nGJ2EDXPlci2RgyNET31xnhYOX7prlbrgZ%2BpLLcKj9WIBG8lqzSISz2R0RvPj25YE3PxRq110%2F0QOFAWIKymDTM%3D&product=jira
- Demo video (2:39): https://youtu.be/uQrJ-ZeQSTk
- Testing instructions: `JUDGE-SETUP.md`
- Source and skill file: https://github.com/LaBlueberryPie/Project-Forge (`skills/release-receipt/SKILL.md`)
