# Release Receipt — Devpost text (draft for the upgraded entry)

Production runs this build since 20 Dec 2026. Checked on production that day:
the panel, the project page and the Rovo agent on the test site, a panel on the
judge site, and a Done attempt on all eight demo releases (each refused with the
right message). Package binding is under "What's next" because it is switched off.
If a signed attestation is installed before the deadline, move it back up to
"What it does". The judge setup is `JUDGE-SETUP.md`. `SUBMISSION.md` is the older
2.15.0 text; it says "There is no AI", which is no longer true.

Category: Apps for Software Teams. Bonus categories: Best Agents, Best app with
Atlassian MCP, Marketplace (if submitted).

## Tagline

Jira knows a release was approved. Release Receipt proves the evidence still
matches what is about to ship, and blocks Done when it does not.

## Inspiration

A release ticket can be approved and still ship a build the tests never ran.
The linked report is green, but for another build. Or the person shipping
cannot open it. Or it was edited after approval. Or the file uploaded is not
the file that was tested. Each of these looks identical in Jira: a green link
on an approved ticket.

## What it does

- **Verdict on the ticket.** An issue panel compares the release's build id with
  every linked test report, read as the person looking. One headline: Verified,
  one of five specific Not verified reasons, or Can't verify.
- **Evidence you cannot see counts against you.** Jira hides links to tickets
  you cannot open. The app replays the change history as you, and checks the
  app's own view, to find them. A hidden report is Can't verify, never green.
- **A sealed receipt.** Sealing stores a fingerprint of the evidence in Forge
  storage with who sealed it. Any later change reads Receipt broken, with a list
  of what changed.
- **A workflow gate.** A validator blocks Done unless the release is verified
  and its receipt is intact. It reads Jira as the person making the transition.
- **A Rovo agent and an MCP server.** "Is this release verified?" "Why is Done
  blocked?" "Which releases are not ready?" The agent does not judge. Its two
  read-only actions call the same function as the panel and the gate, as the
  person asking, and it repeats the verdict. The same actions are exposed
  through `rovo:mcp`, so any agent a team builds gets the same answer, and an
  open skill file tells third-party agents how to read it.
- **A project page** groups releases by fix version and calls a version settled
  only when every release is verified and sealed.

## How we built it

Forge: `jira:issuePanel` and `jira:projectPage` (UI Kit), `jira:workflowValidator`,
`rovo:agent`, two `action` modules, `rovo:mcp`, Forge KVS. Three scopes:
`read:jira-work` (with impersonation, for the gate and the agent),
`read:jira-user`, `storage:app`. No egress: the app makes no call outside Atlassian.

One pure function decides the verdict. The panel, the gate, the project page
and the agent all call it, so they cannot disagree. A test asserts that for
every state: the agent's headline equals the panel's, and it says "ready to
ship" exactly when the gate would allow Done.

## What makes it different

- **It fails closed, and that is tested, not asserted.** 245 tests, including
  end-to-end scenarios run against the built bundles that would be deployed,
  randomised tests (5 million cases in a soak), and mutation testing: the code
  is broken one token at a time to check a test notices (85–98% per file on the
  files that decide a verdict).
- **The AI is not trusted with the decision.** The agent is handed a verdict and
  a flag. Who is asking comes from the Forge context, never from the model's
  input. It cannot seal, edit or transition anything.
- **It uses Jira's permission model as the security model.** Every read is made
  as the person, so the app cannot be used to see a report they cannot open.

## Bonus prizes

**Best Agents (Rovo).** The Release Receipt agent answers the three questions a
release manager asks on ship day: is this release verified, why is Done blocked,
and which releases are not ready. It is built so it cannot overstate: its two
`action` modules return the verdict computed by the same function as the panel
and the gate, read Jira as the person asking (never as the app), and carry a
`readyToShip` flag that is true exactly when the gate would allow Done. A test
asserts that for every state. The agent is read-only. Sealing a receipt stays a
person's click, because a receipt is a signature.

**Best app with Atlassian MCP.** The same two actions are the tools of a
`rovo:mcp` server (`check-release`, `list-project-releases`), so a custom agent in
Rovo Studio or any MCP client, once an admin turns the tools on, gets the panel's
verdict with the asker's own permissions. A hidden report stays hidden and reads
Can't verify. The repository ships an open skill file,
`skills/release-receipt/SKILL.md` (MIT), that third-party agents can load. It
gives the connection details, the output fields, a reply for each verdict, and
rules such as "say ready only when `readyToShip` is true" and "Can't verify is
not a pass". A test keeps it in step with the manifest and the agent's output.

## Challenges

- Jira returns paragraph fields as documents, not strings. Read as "no value",
  that hid a typed key: a pass-shaped bug. Fail closed has to live in the parser.
- A validator has no user session. The first version blocked every transition
  on the site. It now impersonates the transitioning user only.
- A bundle can load on the build machine and nowhere else. The bundle check now
  loads the built bundles in an empty directory in a fresh process, and runs the
  end-to-end scenarios against them.

## What's next

**Package binding**, built and tested but switched off in this release: attach
the package, and the app hashes it and verifies, offline, a QA attestation signed
by the GitHub Actions workflow that ran the tests (Sigstore). A different file, a
wrong signer or a tampered bundle is refused. It goes live once a real signed
attestation is installed. Then: reading the build id from
the deployment record instead of a typed field; a receipt export for auditors.

## Limits (say these; judges will find them)

It does not run tests and does not stop a deploy made outside Jira. A build id
is a value someone typed. A person must seal the receipt.
