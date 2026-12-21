# Release Receipt: judge setup

About fifteen minutes on a brand-new Jira Cloud site. Nothing here needs the
Forge CLI.

**You need:** a Jira Cloud site where you are a site admin, Node.js 22 or newer,
and `git`. Steps 6 and 7 need a Jira plan that includes Rovo; the panel, project
page and gate work without it. The seed was run end to end on a second, fresh
site (paid plan). It has not been tried on the Free plan.

## 1. Install the app

Open the install link on the Devpost page while signed in as a site admin, choose
your site, choose **Jira**, and accept the permissions: `read:jira-work`
(including acting as the user making a transition), `read:jira-user` and
`storage:app`. Install it once: re-installing wipes the app's sealed receipts.

## 2. Make a Jira API token

Go to <https://id.atlassian.com/manage-profile/security/api-tokens> and click
**Create API token** (not the scoped kind). It is used only by the seed script on
your machine, to create fictional demo tickets.

## 3. Get the code and seed the demo

```bash
git clone https://github.com/LaBlueberryPie/Project-Forge.git release-receipt
cd release-receipt
export JIRA_BASE_URL=https://your-site.atlassian.net
export JIRA_EMAIL=you@example.com
export JIRA_API_TOKEN=your-jira-api-token
node scripts/seed.mjs
```

There is no `npm install`: the seed uses only Node and the app's own source files.

The seed creates a company-managed project **RCPT**, a second project **RCPH**
that your account cannot browse (this is how a report is hidden from you), the
fields `RR Build ID`, `RR Test Result` and `RR Evidence Keys`, the link type
**Release evidence**, fictional release and report tickets, and attaches
**Release Receipt gate** to the Done transition. It then checks the app's
verdicts against the live tickets and prints the ticket URLs. It takes about a
minute and is safe to run again.

**Ticket numbers differ between sites.** The seed finds tickets by label, not by
key: on our test site the checkout release is RCPT-7, on our second site RCPT-9.
Use the keys the seed prints, or search `labels = rr-id-checkout-release`.

Expected output: each hidden report reported as hidden, `Attached the gate on …
to: Done.`, and `ok` for the demo tickets. One `skip … shipping-release` line is
expected (the script cannot see the hidden link, by design).

If the gate could not be attached: **Settings → Work items → Workflows →** the
RCPT workflow **→ Edit →** the transition into Done **→ Validators → Add
validator → Release Receipt gate → Update → Publish**.

## 4. Read the panel and try Done

Open each release ticket below, read the **Release Receipt** panel, then move it
to **Done**. Everything stays in To Do.

| Release (label) | Panel | Done |
| --- | --- | --- |
| Checkout (`rr-id-checkout-release`) | **Not verified: tests ran on a different build** | refused, same message |
| Billing (`rr-id-billing-release`) | **Can't verify**: a linked report is hidden from you | refused |
| Shipping (`rr-id-shipping-release`) | **Can't verify**: a report in the locked project was linked after setup | refused |
| Payments (`rr-id-payments-release`) | **Verified**, with a **Seal receipt** button | refused: no receipt sealed yet |

The project page (the **Release Receipt** tab in the RCPT project) lists all
releases by fix version with the same verdicts.

## 5. Seal, ship, tamper

1. On Payments, click **Seal receipt**. Move it to Done: allowed.
2. Move it back to To Do. Open its report (`rr-id-report-payments`), change
   **RR Test Result** from Passed to Failed, save.
3. Back on Payments, click **Check again**: **Receipt broken: evidence changed
   since verification**, with a **What changed** list.
4. Move it to Done: refused, and the message lists what changed.

`node scripts/demo-reset.mjs` (same three variables) puts the demo back to the
start. It deletes nothing.

We ran this on a second site as a normal Jira user who is not an app
contributor: that user sealed a receipt and Done was allowed; after a comment on
the report, the panel said **Receipt broken** and Done was refused.

**More to try:**

- `node scripts/prove-hidden.mjs` links a report from the locked project to the
  shipping release and unlinks it, printing the gate's answer each time: blocked,
  then back to "no receipt has been sealed", then blocked again.
- On the checkout release, link the a91f report (`rr-id-report-a91f`) as
  **Release evidence** and leave the 7b42 report linked: **Not verified: linked
  reports disagree**. Unlink the 7b42 report: Verified, and Done refused until a
  receipt is sealed.

## 6. Ask the Rovo agent

Open Rovo chat, choose the **Release Receipt** agent, and ask, using your keys:

- On the checkout release: **"Is this release verified?"** It answers **Not
  verified: tests ran on a different build** and names both builds.
- **"Why is Done blocked on <billing release key>?"** It answers **Can't
  verify** and says a report is hidden from you. It does not guess what the
  report says.
- **"Is <payments release key> ready to ship?"** Before you seal: Verified, but
  not ready, because no receipt is sealed. After step 5, the receipt is broken
  and it lists what changed.
- **"Which releases in this project are not ready to ship?"** The list matches
  the project page, grouped by fix version.

Rovo writes its own sentences and suggests its own follow-up questions, so the
wording varies. The verdict and headline it reports come from the app.

The agent's actions run the same code as the panel and the gate, read Jira as
you, and are read-only. It cannot seal a receipt; that stays a person's click.

## 7. Use the tools from another agent (MCP)

The same two tools (`check-release`, `list-project-releases`) are exposed through
the Atlassian MCP server.

- **Inside Rovo:** in Rovo Studio, create a custom agent and add the Release
  Receipt tools.
- **From an outside MCP client:** a site or org admin first turns the tools on:
  admin.atlassian.com → **Apps → Sites →** your site **→ Connected apps →
  Release Receipt →** turn on the tools. Then add this remote MCP server to the
  client and sign in with Atlassian when asked:

  `https://mcp.atlassian.com/forge/4bf32fe9-8a7d-48a2-990c-f607635a080b`

  Ask the client "Is RCPT-… safe to ship?" for any demo release.

`skills/release-receipt/SKILL.md` in the repository is an open skill file you can
add to a third-party agent. It tells the agent how to read the verdicts:
quote the headline, say "ready" only when `readyToShip` is true, and treat Can't
verify as a stop.

## If something goes wrong

- **"Can't verify who you are" from the gate:** the app must be installed through
  the install link by a site admin, with the permissions above accepted.
- **The agent isn't listed in Rovo:** Rovo must be on for the site, and the app
  must be installed (step 1).
- **The gate does nothing on Done:** the project must be company-managed; the
  seed creates it that way.
