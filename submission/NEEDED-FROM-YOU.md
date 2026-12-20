# What is left, and only you can do it

Deadline: 22 Dec 2026, 12:00 PT. Nothing can be changed after it.

Production runs the agent build (branch `rovo-agent`) since 20 Dec. Package
binding is switched off. Rollback to 2.15.0:
`git checkout fallback-2.15.0 && forge deploy -e production`.

## 1. Look at production in a browser (10 minutes)

On staticsignaltest.atlassian.net:

- Open RCPT-7, RCPT-8 and RCPT-17. The Release Receipt panel shows the headline.
  (While the development build is also installed there are two panels. Remove the
  development one before recording: `forge uninstall -e development`, or from
  Jira's Manage apps.)
- Open the Release Receipt project page.
- In Rovo chat, pick the Release Receipt agent and ask "Is this release verified?"
  on RCPT-7. This is the production agent; it was only run from development so far.
- On staticsignaljudge.atlassian.net, open one release ticket and check the panel.

If anything looks wrong, roll back with the command above and submit 2.15.0.

## 2. Record the video

`submission/VIDEO-SCRIPT.md`. Under five minutes, public on YouTube. The package
segment is cut. Run `node scripts/demo-reset.mjs` before each take.

## 3. Devpost

Paste `submission/DEVPOST.md`. Category: Apps for Software Teams. Add the install
link (from `SUBMISSION.md`) and the video link. Tick the bonus categories: Best
Agents, and Best app with Atlassian MCP. Tick Marketplace only if you do step 4.

## 4. Marketplace (optional, $1,500 bonus category)

Submit the app for listing. A submitted listing is enough; keep the review ticket
link for the Devpost form.

## 5. Afterwards

Revoke the API token you gave this session and delete the two network secrets
(`api.atlassian.com`, `staticsignaltest.atlassian.net`) from the cloud environment.

## Not done

- Package binding is not live. It needs a public GitHub repository and one
  workflow run (`demo/github/JONATHON-ONE-PUSH.md`).
- The MCP server is deployed but has not been called from an outside client.
