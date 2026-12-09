# Demo script

Under five minutes. Record the Jira issue view, not a slide. The seed prints the browse URLs. The checkout ticket is also `labels = rr-id-checkout-release`. The billing ticket is `labels = rr-id-billing-release`.

Before you hit record, confirm two lines in the seed log:

- the hidden report “is hidden”
- the Release Receipt gate is on the Done transition

If the gate was not attached, add it before recording. Jira settings, Work items, Workflows, edit the workflow the seed named, open the transition into Done, Validators, Add validator, **Release Receipt gate**, publish. It lets issues that are not release tickets through, so other work in the project can still be closed.

Say this, roughly:

## 0:00 Wrong build

Open the checkout release. The panel says **Not verified: tests ran on a different build**.

“The release is build a91f. The linked test report is green, but it ran on 7b42. Approval is not the same thing as proof.”

Click the report key in the evidence. On the report, show **RR Build ID** `7b42` and **RR Test Result** Passed. Go back to the release and point at **RR Build ID** `a91f`. The panel’s sentence is the same comparison.

## 0:50 Right build

Unlink that report. Link type **Release evidence**, the report the seed named for build a91f, result Passed.

If you leave the 7b42 report linked, the panel says **Not verified: linked reports disagree** and stays off green. A receipt will not call this verified while a linked report covers a different build.

Click **Check again**. The panel says **Verified**. The evidence sentence shows both sides as a91f, and Passed.

## 1:35 Seal it

Click **Seal receipt**.

“This is not a status field. Forge storage now holds the build, the report key, the result, the report’s last updated time, and who sealed it.”

Read the sealed receipt and the history line.

## 2:15 Break it

Open the a91f report. Change **RR Test Result** from Passed to Failed. Save.

Back on the release, **Check again**. The panel says **Receipt broken: evidence changed since verification**. It lists the result change and the new updated time. It is not green. The old seal is still there. Editing the issue did not rewrite it.

## 3:05 Block the release

Start progress if Done is not on the current status, then choose **Done**.

Jira refuses the transition. The message starts with “Release Receipt blocked this transition” and includes **Receipt broken**. The issue stays where it was.

## 3:40 Can’t verify

Open the billing release. The panel says **Can't verify**. The evidence names a report Jira will not return.

“That report would be a pass on a91f if I could read it. I can’t, so this is not verified. Missing or hidden evidence never becomes a pass.”

Click the report key. Jira does not show it.

## 4:15 Stop

If there are twenty seconds left, open the project page **Release Receipt**. checkout-1.4.0 is not “all sealed”. The page only says that when every release in the version is verified and the receipt is intact.

Stop before five minutes.
