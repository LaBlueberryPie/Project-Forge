# Demo script

> **Superseded.** This file describes version 2.15.0, before the Rovo agent and MCP tools were added, and it is the script for an earlier, longer cut. The current submission is in [`submission/`](submission/); the recorded video is described in [`DEMO-v3.md`](submission/DEMO-v3.md).

This release was approved. Then someone changed the test evidence. Release Receipt catches that change and blocks the Jira transition.

Four minutes and thirty seconds. Record the Jira issues, not slides. Before every take, run `node scripts/demo-reset.mjs` (see the README). It puts the fictional site back in its starting state and prints the ticket URLs.

Tickets used, all found by label: the payments release (`rr-id-payments-release`, linked to its own passing report `rr-id-report-payments`), the checkout release (`rr-id-checkout-release`, linked to the 7b42 report), the matching report (`rr-id-report-a91f`) and the billing release (`rr-id-billing-release`).

Before you record, the seed log says the hidden report is hidden and the Release Receipt gate is on Done. If the gate is missing, add **Release Receipt gate** to the Done transition and publish.

## 0:00–0:20 The claim

Shot: the payments release, panel in frame. Say the opening line as written, word for word:

“This release was approved. Then someone changed the test evidence. Release Receipt catches that change and blocks the Jira transition.”

## 0:20–1:00 Seal a passing release

Shot: the panel headline **Verified**. The evidence card shows build a91f on the release and on the report. Click **Seal receipt**. Hold on the sealed receipt and the history line: who, when, report key, Passed, updated time.

Narration: “The linked report passed on the build we are shipping. Sealing writes the proof to Forge storage, not onto the issue: the build, the report, the result and the report’s last updated time.”

## 1:00–1:30 The gate allows Done

Shot: transition the payments release to Done. It moves.

Narration: “The evidence matches the receipt, so the Release Receipt gate lets Done through.”

## 1:30–2:20 The evidence changes

Shot: move the release back to To Do. Open the payments report, change RR Test Result from Passed to Failed, save. Return to the release and click **Check again**. Headline **Receipt broken: evidence changed since verification**. The list shows the result and the new updated time.

Narration: “Someone changes the report after the release was approved. The old seal is still there. Editing a ticket cannot rewrite it, and the panel lists what moved.”

## 2:20–2:50 The gate blocks

Shot: transition the release to Done again. Hold on Jira’s error. The issue stays in To Do.

Narration: “Done is blocked. Jira’s flag says the receipt is broken and shows what changed since it was sealed. Release Receipt stopped the Jira transition.”

## 2:50–3:20 Wrong build

Shot: the checkout release, headline **Not verified: tests ran on a different build**. Click the report. It shows RR Build ID 7b42 and Passed.

Narration: “This release is build a91f. The linked report passed on 7b42. The panel names both values. That is not a pass.”

## 3:20–3:50 Right build

Shot: unlink the 7b42 report, link the a91f report with **Release evidence**, click **Check again**. Headline **Verified**.

Narration: “Point the release at the report that covers a91f and it passes. If I had left 7b42 linked it would say the reports disagree.”

## 3:50–4:20 Can’t verify

Shot: the billing release. Headline **Can't verify**. Click the report key. Jira does not open it.

Narration: “This report would pass on a91f if I could read it. I can’t, so it stays Can’t verify. A report added later in a project I cannot browse does the same thing: the app finds the link in the release’s change history and refuses to call the release verified.”

## 4:20–4:30 Close, with limits

Narration: “Release Receipt checks recorded build ids and whether sealed evidence changed, and it blocks the Jira transition. It does not hash your build files or stop a deployment made outside Jira.”

## Notes for the recording

- Sealing is a person clicking **Seal receipt**. There is no other way to write a seal, so the take has to include the click.
- Do not reinstall the app between takes. Reinstalling wipes Forge storage and every seal.

## Repeating the take (exact steps)

Run these from the repository folder, with `JIRA_BASE_URL`, `JIRA_EMAIL` and `JIRA_API_TOKEN` set (see the judge setup in `SUBMISSION.md`).

1. `node scripts/demo-reset.mjs`. It moves every demo ticket to To Do, relinks the checkout and payments releases to their starting reports, keeps the hidden reports linked and hidden, and comments on the payments report so that any earlier seal reads as broken. It deletes nothing.
2. Open the payments release. If a take was recorded before, the panel now says **Receipt broken: evidence changed since verification** and the button reads **Seal a new receipt**. On a site where nothing was ever sealed, the panel says **Verified** and the button reads **Seal receipt**. Either way, that is the click in the "Seal a passing release" section above.
3. Click it. Move the release to Done: Jira allows it.
4. Move the release back to To Do. Change the payments report’s **RR Test Result** to Failed (or add a comment; either one changes the report’s updated time). Click **Check again**: **Receipt broken**.
5. Move the release to Done: Jira refuses.
6. For another take, go back to step 1.

What the refusal says, verbatim from our test run on the second site (a comment added to the report, release already sealed once), as of version 2.15.0: “Release Receipt blocked this transition. Receipt broken: RCPT-8 was updated at 2026-12-10 12:19:03.181 UTC (when sealed: 2026-12-10 08:32:20.494 UTC).” (Ticket keys and times differ between sites and runs. Every time the panel and the gate show is in UTC, in this format.)

## What changed (panel wording)

When a seal no longer matches the evidence, the panel adds a **What changed** section under the headline. Each line is one difference from the sealed receipt, for example:

- `RR Test Result on RCPT-8 changed from Passed to Failed.`
- `RCPT-8 was updated at 2026-12-10 08:31:26.196 UTC. When the receipt was sealed it had last been updated at 2026-12-10 07:53:30.011 UTC.`
- `RCPT-2 was linked after the receipt was sealed.`
- `RCPT-1 is no longer linked as Release evidence.`

The detail under **Receipt broken** says “The sealed receipt no longer matches the evidence. If you accept the evidence as it stands now, seal a new receipt.” The Done refusal in Jira’s flag is shorter: it starts with “Receipt broken:” and then lists the lines from **What changed**, with the updated-time line shortened to “RCPT-8 was updated at … (when sealed: …).”
