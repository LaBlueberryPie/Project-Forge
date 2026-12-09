# Demo script

Four minutes and thirty seconds. Record the Jira issue, not slides. Use the browse URLs the seed prints. Checkout is `labels = rr-id-checkout-release`. The matching report is `labels = rr-id-report-a91f`. Billing is `labels = rr-id-billing-release`.

Before record: the seed log says the hidden report is hidden, and the Release Receipt gate is on Done. If the gate is missing, add **Release Receipt gate** to that transition and publish. It allows issues that are not release tickets.

## 0:00–0:20 Open

Shot: the checkout release, panel in frame, RR Build ID `a91f` visible on the issue.

Narration: “Jira can say a release was approved. It cannot show that the tests ran on the build you are about to ship. Release Receipt checks that.”

## 0:20–1:05 Wrong build

Shot: the panel headline **Not verified: tests ran on a different build**. Click the report key. Show RR Build ID `7b42` and RR Test Result Passed. Come back.

Narration: “This release is build a91f. The linked report passed, but it passed on 7b42. The panel names both fields. That is not a pass.”

## 1:05–1:50 Right build

Shot: unlink the 7b42 report. Create a Release evidence link to the a91f report. Click **Check again**. The headline is **Verified**, and the evidence card shows a91f on both sides.

Narration: “I’ll point the release at the report that actually covers a91f. Every linked report has to match. If I had left 7b42 linked, this would say the reports disagree.”

## 1:50–2:20 Seal

Shot: click **Seal receipt**. Hold on the sealed receipt and the history line: name, time, report key, Passed, updated time.

Narration: “Verified is the check. Seal receipt writes the proof: build, report, result, and the report’s last updated time, stored in Forge, not on the issue.”

## 2:20–3:05 Break the receipt

Shot: open the a91f report. Change RR Test Result from Passed to Failed. Save. Return. Click **Check again**. Headline **Receipt broken: evidence changed since verification**. The list shows the result and the new updated time.

Narration: “I changed the result after the seal. The panel says the receipt is broken, and it lists what moved. The old seal is still there. Editing the ticket cannot rewrite it.”

## 3:05–3:40 Gate

Shot: transition the release to Done. Hold on Jira’s error. The issue does not move.

Narration: “Done is blocked. The message is the same reason: Release Receipt blocked this transition, receipt broken. No intact receipt, no release.”

## 3:40–4:15 Can’t verify

Shot: billing release. Headline **Can't verify**. Click the report key. Jira does not open it.

Narration: “This report would be a pass on a91f if I could read it. I can’t, so this stays Can’t verify. Hidden evidence is never a pass.”

## 4:15–4:30 Close

Shot: back on the checkout panel, the broken receipt still on screen.

Narration: “The build, the report, and the person who sealed it. If any of that changes, the release stops.”
