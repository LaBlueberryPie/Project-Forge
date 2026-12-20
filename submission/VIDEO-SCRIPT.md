# Video script (draft for the upgraded entry)

Target 4:40. Hard limit 5:00. Record Jira, not slides. Run
`node scripts/demo-reset.mjs` before every take. Narration is in quotes; say the
headlines exactly as the panel shows them.

The judges score five things equally. Each segment is there for one of them:
the problem (impact), the gate (implementation), the package (innovation), the
agent (innovation and design), the limits (credibility).

## 0:00–0:25 The problem

Shot: a release ticket, status Approved, a green linked test report.

"This release is approved, and its test report is green. But the report is for
a different build. Jira records that someone approved. It does not record
whether the evidence still matches what is about to ship. Release Receipt does."

## 0:25–1:05 Wrong build, then right build

Shot: the checkout release. Headline **Not verified: tests ran on a different
build**. Hold on the two build ids. Relink to the a91f report, **Check again**,
headline **Verified**.

"The release is build a91f. The report passed on 7b42. That is not a pass.
Point it at the report for a91f, and it verifies."

## 1:05–1:50 Seal, then change the evidence

Shot: **Seal receipt**. Move to Done: it moves. Move back. Edit the report's
result to Failed. Back on the release: **Receipt broken: evidence changed since
verification**, with the What changed list. Try Done: Jira's error flag.

"Sealing stores a fingerprint of the evidence outside the ticket, with who
sealed it. Change the report afterwards and the receipt breaks, the panel lists
what moved, and the workflow gate blocks Done."

## 1:50–2:30 What you cannot see

Shot: the billing release. Headline **Can't verify**. Click the report key; Jira
refuses.

"Jira hides links to tickets you cannot open, so a release can look clean with
a failing report attached. Release Receipt replays the change history as you,
finds the link, and says Can't verify. Can't verify never turns green."

## 2:30–3:25 The file that ships (CUT: package binding is off in the deployed build)

Shot: the payments release with `rr-ship.zip` attached. Panel: Verified, with
the package digest. Seal. Replace the attachment with `package-b`. **Check
again**: the different-package headline. Try Done: blocked.

"A build id is something a person typed. So attach the package. The app hashes
it inside Forge and checks that hash against a QA attestation signed by the
GitHub Actions workflow that ran the tests, verified offline against Sigstore's
public root. Swap the file for one that was never tested, and Done is blocked.
The ticket now refuses to ship a file QA did not sign."

Cut if package binding is not live. Do not describe it as shipped if it is off.
Move the 55 seconds to the agent segment and the project page.

## 3:25–4:15 Ask the agent

Shot: Rovo chat on the checkout release, **Release Receipt** agent. Type "Is
this release verified?" Hold on the answer next to the panel: same headline.
Then on the project: "Which releases are not ready to ship?"

"The same check is available to Rovo, as an agent, and to any agent your team
builds, through MCP. It does not form an opinion. It calls the function the
panel and the gate call, reads Jira as the person asking, and repeats the
verdict word for word. It is read-only: an agent cannot seal a receipt."

## 4:15–4:40 Close, with limits

Shot: the project page, releases grouped by fix version.

"Release Receipt does not run your tests and does not stop a deploy made
outside Jira. It makes one thing true: a release cannot reach Done in Jira
unless the evidence matches the build, the people shipping could read it, and
nothing changed since it was sealed. Every failure mode ends at Can't verify."

## Recording notes

- 1080p, browser zoom 110%, hide bookmarks and other tabs.
- Type the agent question; do not paste it. Wait for the full answer before cutting.
- If the agent's wording differs from the panel headline in a take, do not use
  that take, and send me the answer text.
