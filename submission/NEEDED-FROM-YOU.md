# What is left, and only you can do it

Deadline: 22 Dec 2026, 12:00 PT. Nothing can be changed after it.

Done: production runs this build (branch `rovo-agent`) since 21 Dec, 01:43 IST,
checked in the browser on the test and judge sites. The video is recorded (v3,
2:39). Rollback to 2.15.0: `git checkout release/2.15.0 && forge deploy -e production`.

## The submission files

| File | Where it goes |
| --- | --- |
| `DEVPOST.md` | Devpost description (includes both bonus write-ups and the install link) |
| `JUDGE-SETUP.md` | Devpost testing instructions |
| `YOUTUBE-UPLOAD.md` | YouTube title, description, tags and chapters |
| `DEMO-v3.md` | Reference: what each beat of the v3 video shows |

They replace Grok's `DEVPOST-SUBMISSION.md` and `SUBMISSION-v2.md`, and the older
`SUBMISSION.md` (2.15.0, "there is no AI").

## 1. Make the code reachable for judges (blocks the testing instructions)

`JUDGE-SETUP.md` step 3 has judges clone https://github.com/LaBlueberryPie/Project-Forge
to create the demo tickets. It is private, so today they can't: make it public
(GitHub → the repository → Settings → General → Danger Zone → Change visibility).
It has no emails, tokens or passwords; it names the two test sites, and older
commits are authored "Grok-Bot".

`main` is the production code (the same commits as `rovo-agent`), so a plain
clone gives judges what is deployed. 2.15.0 is kept as branch `release/2.15.0`.

Then run the seed once from a fresh clone against the judge site (safe to run
again) to see exactly what a judge sees.

## 2. Video settings on YouTube

The video is up at https://youtu.be/uQrJ-ZeQSTk (already in `DEVPOST.md`), with the
description and chapters from `YOUTUBE-UPLOAD.md`. In YouTube Studio → Content → the
video → Details, change two things:

- **Visibility: Public.** It is Unlisted, and the rules ask for a video "made publicly
  visible on YouTube". The link stays the same.
- **Title:** "Release Receipt: Tamper-Evident Release Verification for Jira and Rovo |
  Codegeist 2026". It is still "21 December 2026".

## 3. Submit on Devpost

Category: Apps for Software Teams. Bonus: Best Agents, Best app with Atlassian
MCP. Paste the files as in the table above.

## Optional

- **Try the MCP tools from an outside client (10 minutes).** admin.atlassian.com
  → Apps → Sites → staticsignaltest → Connected apps → Release Receipt → turn on
  the tools. Add `https://mcp.atlassian.com/forge/4bf32fe9-8a7d-48a2-990c-f607635a080b`
  as a remote MCP server in any MCP client, sign in, and ask "Is RCPT-7 safe to
  ship?". Not tried yet.
- **Do not submit to Marketplace before judging ends (3 Feb 2027).** Atlassian
  turns off the installation link of an app submitted for listing, and judges
  install through that link. Skip the Marketplace bonus; list it afterwards.
- **Reset the test site.** It is stopped partway through the last take (RCPT-15
  is Failed). `node scripts/demo-reset.mjs` puts it back. Judges don't use it.

## Afterwards

Revoke the API token you gave the cloud session and delete its two network
secrets (`api.atlassian.com`, `staticsignaltest.atlassian.net`).

## Worth knowing

- From 5 Jan 2027 Atlassian blocks deploys of apps with `rovo:mcp` unless the
  manifest has `app.rovo` metadata. That is after the deadline and only affects
  new deploys.
- Package binding is not live. It needs a public repository and one workflow run
  (`demo/github/JONATHON-ONE-PUSH.md`).
