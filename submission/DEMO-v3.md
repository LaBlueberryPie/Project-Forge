# Demo guide: Release Receipt v3 cut

Video: `release-receipt-codegeist-demo-v3.mp4` (2:38.7, 1920×1080, 25 fps, silent, minimal black-and-white Static Signal captions).
Recorded on the test site with fictional data. The captions carry the story, so the video works with the sound off.

Opening card: **Release Receipt. Tamper-evident release verification for Jira and Rovo.** Quote: “This release was approved. Then someone changed the test evidence. Release Receipt catches that change and blocks the Jira transition.”

Closing card: **Release Receipt. Verifies recorded build IDs, seals evidence in Forge storage, enforces the Jira Done gate, and answers release readiness in Rovo.** Scope: “Checks recorded Jira build IDs and sealed evidence integrity. Does not hash build files or stop deployments made outside Jira.”

## Beats

| Time | Beat | What is on screen | Caption (verbatim) |
| --- | --- | --- | --- |
| 0:00 | Intro | Obsidian title card with the opening quote. | none |
| 0:05 | 01 Seal receipt | The payments release, RCPT-17. The panel says **Verified**. **Seal receipt** is clicked and the seal is written. | “Sealing RCPT-17 writes the build (a91f), report (RCPT-15), result, and updated time into Forge storage — not onto the issue.” |
| 0:21 | 02 Workflow gate allows Done | RCPT-17 moves to Done, then back to To Do for the next beat. | “Live evidence matches the sealed receipt, so the Release Receipt workflow gate allows the transition to Done.” |
| 0:38 | 03 Evidence changed | The payments report RCPT-15: **RR Test Result** changes from Passed to Failed and is saved. | “Later, someone changes RCPT-15 from Passed to Failed. Editing a Jira ticket cannot rewrite the sealed receipt.” |
| 0:53 | 04 Receipt broken | Back on RCPT-17, **Check again**. Headline **Receipt broken: evidence changed since verification**, with **What changed** listing Passed → Failed and the new updated time. | “Release Receipt flags the broken receipt and lists what changed: Passed → Failed and the new updated timestamp.” |
| 1:07 | 05 Done blocked | RCPT-17 is moved to Done. Jira refuses with the bottom-left **Transition failed** flag, which lists what changed since the seal. The issue stays in To Do. | “Done is blocked. Jira refuses the transition and shows exactly what changed since the receipt was sealed.” |
| 1:24 | 06 Wrong build | The checkout release, RCPT-7, build a91f, linked to report RCPT-1. Headline **Not verified: tests ran on a different build**. RCPT-1 shows RR Build ID 7b42 and Passed. | “RCPT-7 ships build a91f, but linked report RCPT-1 ran on build 7b42 — not a pass.” then “RCPT-1 passed, but for build 7b42 instead of a91f. Release Receipt compares and names both values.” |
| 1:47 | 07 Hidden evidence | A release whose linked report sits in a project the viewer cannot browse. Headline **Can't verify**. | “When a linked report sits in a project you cannot browse, Release Receipt refuses to guess and stays Can’t verify.” |
| 1:56 | 08 Project page | The **Release Receipt** project page in RCPT, grouping release verdicts by fix version. | “The Release Receipt project page groups every release verdict by fix version across the whole project.” |
| 2:05 | 09 Rovo agent | The Rovo sidebar with the **Release Receipt** agent. Asked “Which releases in this project are not ready to ship?”, it lists the releases in RCPT that are not ready, grouped by fix version, each with its panel verdict and reason, including RCPT-17’s broken receipt. Suggested follow-ups appear under the answer. | “The Release Receipt Rovo agent inspects live verdicts across the project — including RCPT-17’s broken receipt.” |
| 2:33 | Outro | Obsidian closing card with the scope statement. | none |

The chapter times above were checked against the v3 cut frame by frame at each boundary.

## What the Rovo answer shows

The agent replies that the following releases in project RCPT are not ready to ship, grouped by fix version:

- **checkout-1.4.0:** RCPT-7, not verified because tests ran on a different build (the release build a91f does not match the build in the test report RCPT-1, 7b42).
- **billing-2.0.0:** RCPT-8, Can't verify, because evidence RCPH-1 is not visible or cannot be resolved.
- **platform-3.1.0:** RCPT-9, notifications service, not verified because no linked test report; RCPT-10, linked report RCPT-3 shows a failure for build a91f; RCPT-11, release ticket has no build identifier; RCPT-12, linked reports disagree; RCPT-16, Can't verify, because evidence RCPH-2 is not visible or cannot be resolved.
- **payments-1.0.0:** RCPT-17, receipt broken because the evidence changed since verification.

Follow-up suggestions shown: “Which release is closest to ready?”, “How can I fix RCPT-9?”, “Can you explain RCPT-8?”.

## Production features shown

Issue panel, **Seal receipt** and the sealed receipt in Forge storage, the **What changed** diff, the **Release Receipt** workflow gate allowing and refusing Done, the project page rollup, and the **Release Receipt** Rovo agent. Production also includes the two Rovo actions (`check-release`, `list-project-releases`) behind the agent, exposed as the tools of the `rovo:mcp` server; these are described in `DEVPOST.md` and are not shown separately in the video.

## Honest scope

Release Receipt checks recorded Jira build IDs and whether sealed evidence has changed since verification, and it blocks the Jira transition. It does not hash build files or artifacts, does not stop deployments made outside Jira, and does not talk to CI.

## Before uploading

- Watch the full 2:39 and approve it.
- Upload publicly to YouTube using `YOUTUBE-UPLOAD.md`.
