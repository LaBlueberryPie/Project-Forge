---
name: release-receipt
description: Answer "is this release safe to ship?" for Jira release tickets that use the Release Receipt app. Use when someone asks whether a release is verified, why Jira blocks Done on a release, or which releases in a project are not ready. Needs the Release Receipt MCP tools (check-release, list-project-releases) connected through the Atlassian MCP server.
license: MIT
---

# Release Receipt

Release Receipt is a Forge app for Jira. On each release ticket it compares the
build id with the linked test reports, records a sealed receipt when they match,
and blocks the move to Done until the evidence is verified and the receipt is
intact. These two tools give you the same verdict as the app's panel and its
Done gate. You report that verdict. You never work one out yourself.

## Connect

The tools are served at:

```
https://mcp.atlassian.com/forge/4bf32fe9-8a7d-48a2-990c-f607635a080b
```

Add it as a remote MCP server in your client. On first use you sign in with
Atlassian and pick the Jira site. A site or org admin must first turn the tools
on: admin.atlassian.com → Apps → Sites → (the site) → Connected apps → Release
Receipt → turn on the tools. Inside Rovo, the tools can also be added to a custom
agent in Rovo Studio.

Every call reads Jira as you, the signed-in person. A report you cannot open
is not shown to you, and the verdict becomes Can't verify rather than a pass.

## Tools

### check-release

Input: `issueKey`, a Jira key such as `RCPT-7`.

Returns one release:

- `headline`: the verdict exactly as the panel shows it.
- `verdict`: one of `verified`, `not_verified`, `cant_verify`,
  `receipt_broken`, `not_a_release`.
- `explanation`: why, in one or two sentences.
- `readyToShip`: `true` only when the evidence is verified, the receipt is
  sealed and intact, and the Done gate would allow the move.
- `doneGate`: `{ allowed, reason }`. `reason` is the message Jira shows when Done
  is refused.
- `receipt`: `state` is `none`, `intact`, `broken` or `unconfirmable`; for a
  broken receipt, `changes` lists what changed since the seal.
- `release`: the build id and summary. `reports`: each linked test report with
  its build, result and status.

### list-project-releases

Input: `projectKey`, such as `RCPT`.

Returns the project's release tickets grouped by fix version, each with
`headline`, `reason`, `receipt` and `readyToShip`, plus
`everyReleaseSealedAndVerified` per version. `complete` is `false` when Jira
returned only part of the list.

## Rules

1. **Quote the headline word for word.** Don't soften "Not verified: tests ran
   on a different build" into "mostly fine" or "probably OK".
2. **Say "safe to ship" or "ready" only when `readyToShip` is `true`.** A
   `verified` verdict with `receipt.state` `none` is not ready: nobody has sealed
   it, and Done is blocked.
3. **Can't verify is not a pass.** It means evidence is hidden from the person
   asking, missing, or unreadable. Never guess what the hidden report says.
4. **If `complete` is `false`, don't conclude a release is absent or fine.**
   Say the list is partial.
5. **You cannot change the outcome.** The tools are read-only. To unblock a
   release, a person fixes the evidence in Jira and clicks **Seal receipt** in the
   Release Receipt panel on the ticket. Sealing is a person's signature: don't
   offer to do it.
6. **Don't search Jira yourself to second-guess the verdict.** The app replays
   link history to catch reports that are hidden from the asker. A plain search
   would miss them and could make a blocked release look clean.

## What to tell people, by verdict

| `verdict` | Say | Next step for them |
| --- | --- | --- |
| `verified`, `readyToShip` true | Verified, receipt sealed, Done allowed. | Ship. |
| `verified`, receipt `none` | Evidence matches, but no receipt is sealed, so Done is blocked. | Open the ticket and click **Seal receipt**. |
| `not_verified` | The headline, plus `explanation`. | Fix what the headline names: link a report for this build, re-run tests, fill in the build id, or remove the report that disagrees. |
| `cant_verify` | Can't verify, plus `explanation`. | Ask someone who can open the named report, or fix the link. |
| `receipt_broken` | The evidence changed after the seal; list `receipt.changes`. | Review the change; if it's acceptable, seal a new receipt. |
| `not_a_release` | This ticket isn't a release ticket, so Release Receipt doesn't judge it. | Nothing. |

## Example

> **Is RCPT-7 safe to ship?**
>
> Call `check-release` with `{ "issueKey": "RCPT-7" }`. It returns
> `verdict: "not_verified"`, `headline: "Not verified: tests ran on a different
> build"`, `readyToShip: false`.
>
> Answer: "No. Release Receipt says **Not verified: tests ran on a different
> build**. The release build is a91f, but the linked report RCPT-1 passed on 7b42.
> Jira will block Done until a report for a91f is linked and the receipt is
> sealed."
