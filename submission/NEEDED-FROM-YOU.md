# What is left, and only you can do it

Deadline: 22 Dec 2026, 12:00 PT. Nothing can be changed after it.

Done on 20 Dec: production runs this build (branch `rovo-agent`), checked in the
browser on the test and judge sites; the development install is removed.
Rollback to 2.15.0: `git checkout fallback-2.15.0 && forge deploy -e production`.

## 1. Decide where judges get the code (blocks the judge setup)

`JUDGE-SETUP.md` step 3 has judges `git clone` the repository to run the seed.
Without the seed, a judge's fresh site has no demo tickets. LaBlueberryPie/Project-Forge
is private, so today they can't.

The simplest fix is to make Project-Forge public. It has no emails, tokens or
passwords; it does name the two test sites (`staticsignaltest`, `staticsignaljudge`),
and older commits are authored "Grok-Bot". Then replace `REPO_URL` in
`JUDGE-SETUP.md` with the clone URL, and either move `main` up to `rovo-agent`
or tell judges `git clone -b rovo-agent`. The open skill file
(`skills/release-receipt/SKILL.md`) only exists on `rovo-agent`.

Once it is public, run the seed once from a fresh clone against the judge site
(it is safe to run again) to see exactly what a judge sees.

## 2. Try the MCP tools from an outside client (optional, 10 minutes)

Not tried yet. On the test site: admin.atlassian.com → Apps → Sites →
staticsignaltest → Connected apps → Release Receipt → turn on the tools. Then add
`https://mcp.atlassian.com/forge/4bf32fe9-8a7d-48a2-990c-f607635a080b` as a
remote MCP server in any MCP client, sign in, and ask "Is RCPT-7 safe to ship?".
If it works, the MCP bonus write-up can say so.

## 3. Record the video

`submission/VIDEO-SCRIPT.md`. Under five minutes, public on YouTube. Run
`node scripts/demo-reset.mjs` before each take.

## 4. Devpost

- Description: `submission/DEVPOST.md`. It includes the two bonus write-ups.
- Testing instructions: `submission/JUDGE-SETUP.md`, with `REPO_URL` filled in.
- Install link: from `SUBMISSION.md`. Video link.
- Category: Apps for Software Teams. Bonus: Best Agents, Best app with Atlassian
  MCP; Marketplace only if you do step 5.

## 5. Marketplace (optional, $1,500 bonus category)

Submit the app for listing. A submitted listing is enough; keep the review
ticket link for the Devpost form.

## 6. Afterwards

Revoke the API token you gave this session and delete the two network secrets
(`api.atlassian.com`, `staticsignaltest.atlassian.net`) from the cloud
environment.

## Worth knowing

- From 5 Jan 2027 Atlassian blocks deploys of apps with `rovo:mcp` unless the
  manifest has `app.rovo` metadata. That is after the deadline and only affects
  new deploys; the deployed app keeps running.
- Package binding is not live. It needs a public repository and one workflow run
  (`demo/github/JONATHON-ONE-PUSH.md`).
