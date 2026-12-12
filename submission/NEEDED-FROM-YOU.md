# What only you can do

Deadline: 22 Dec 2026, 12:00 PT. Aim to finish step 6 by 18 Dec. Nothing can be
changed after the deadline. Until step 4 passes, production stays on 2.15.0
(tag `fallback-2.15.0`); that is the fallback entry.

Steps 1 to 3 can be done in one sitting. Each says what to send back.

## 1. A public GitHub repository (for the signed package)

The signing step needs a public repository: GitHub signs with the public
Sigstore service only for public repositories, and the app trusts only that
service. `LaBlueberryPie/Project-Forge` is private.

- Create a public repository (any name), or make Project-Forge public.
- Follow `demo/github/JONATHON-ONE-PUSH.md`. It is one push and one workflow run.
- Send back: the repository name (`OWNER/REPO`) and the two files the workflow
  produces. `node demo/github/install-attestation.mjs <dir> OWNER/REPO` then
  switches package binding on, and refuses if the signature does not check out.

If this is not done, the entry ships without package binding. Everything else
still works; the video script has a cut for that case.

## 2. Deploy to a development environment and check the agent

The Rovo agent, its two actions and the MCP server are tested against a fake
Jira only. They have never run in Rovo.

    forge login
    forge lint
    forge deploy -e development
    forge install --upgrade -e development   # the manifest has new modules

Then, on the test site:

- Open a release ticket, open Rovo chat, pick the **Release Receipt** agent, ask
  "Is this release verified?". Ask the same on the wrong-build, the hidden-report
  and a sealed release. Its headline must match the panel each time.
- Ask "Which releases in this project are not ready to ship?".
- Send back: what it answered for each, and anything in `forge logs`. If Rovo is
  not enabled on the site, say so; the agent cannot be demonstrated without it.

Things I could not check from here and you may see:

- Whether Forge passes the asking user's account id to an action as
  `context.principal.accountId` (the code also accepts `context.accountId`).
  If the agent always answers "was not told who is asking", send me the log line.
- Whether `forge deploy` asks for an extra scope for the Rovo modules.

## 3. Confirm the install link

Install from the link in `SUBMISSION.md` on a site you do not administer the app
on, and confirm the panel renders. The link must be "Sharing with anyone".

## 4. Production

When 2 passes: `forge deploy -e production`, upgrade the install, run
`node scripts/demo-reset.mjs`, and walk the video script once without recording.

## 5. Record the video

`submission/VIDEO-SCRIPT.md`. Under five minutes, public on YouTube. Send the link.

## 6. Devpost and Marketplace

- Devpost: paste `submission/DEVPOST.md`, category Apps for Software Teams, add
  the install link and the video link. Tick the bonus categories: Best Agents,
  Best app with Atlassian MCP, and Marketplace if you do the next line.
- Marketplace bonus: submit the app for listing. A submitted listing is enough;
  keep the review ticket link for the Devpost form.

## Decisions I made that you can overrule

- The agent is read-only. It cannot seal a receipt. Sealing is a person's
  signature, and an agent that can sign for you defeats the point.
- The agent needs no new permission scope and makes no call outside Atlassian.
- Commits are authored as `LaBlueberryPie <LaBlueberryPie@users.noreply.github.com>`.
