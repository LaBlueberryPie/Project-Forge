# Release Receipt — Devpost text (draft for the upgraded entry)

Use this only once the agent has been checked on a real site (see
NEEDED-FROM-YOU.md). Remove the "Package binding" paragraphs if it is not live.
`SUBMISSION.md` remains the text for the 2.15.0 fallback.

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
- **Package binding.** Attach the package. The app hashes it and verifies,
  offline, a QA attestation signed by the GitHub Actions workflow that ran the
  tests (Sigstore, pinned public root, pinned workflow identity). A different
  file, a build-provenance attestation passed off as QA, a wrong signer or a
  tampered bundle is refused. Jira will not move a file to Done that QA did not sign.
- **A Rovo agent and an MCP server.** "Is this release verified?" "Why is Done
  blocked?" "Which releases are not ready?" The agent does not judge. Its two
  read-only actions call the same function as the panel and the gate, as the
  person asking, and it repeats the verdict. The same actions are exposed
  through `rovo:mcp`, so any agent a team builds gets the same answer.
- **A project page** groups releases by fix version and calls a version settled
  only when every release is verified and sealed.

## How we built it

Forge: `jira:issuePanel` and `jira:projectPage` (UI Kit), `jira:workflowValidator`,
`rovo:agent`, two `action` modules, `rovo:mcp`, Forge KVS. Three scopes:
`read:jira-work` (with impersonation, for the gate and the agent),
`read:jira-user`, `storage:app`. No egress: signature verification runs inside
the Forge function with `@sigstore/verify` and a bundled trusted root.

One pure function decides the verdict. The panel, the gate, the project page
and the agent all call it, so they cannot disagree. A test asserts that for
every state: the agent's headline equals the panel's, and it says "ready to
ship" exactly when the gate would allow Done.

## What makes it different

- **It fails closed, and that is tested, not asserted.** 234 tests, including
  end-to-end scenarios run against the built bundles that would be deployed,
  randomised tests (5 million cases in a soak), and mutation testing: the code
  is broken one token at a time to check a test notices (85–98% per file on the
  files that decide a verdict).
- **The AI is not trusted with the decision.** The agent is handed a verdict and
  a flag. Who is asking comes from the Forge context, never from the model's
  input. It cannot seal, edit or transition anything.
- **It uses Jira's permission model as the security model.** Every read is made
  as the person, so the app cannot be used to see a report they cannot open.

## Challenges

- Jira returns paragraph fields as documents, not strings. Read as "no value",
  that hid a typed key: a pass-shaped bug. Fail closed has to live in the parser.
- A validator has no user session. The first version blocked every transition
  on the site. It now impersonates the transitioning user only.
- The bundler did not inline a `createRequire` call, so the signed-package code
  loaded on the build machine and nowhere else. The bundle check now loads the
  bundles in an empty directory in a fresh process.
- Randomised testing found that a package attached after a package-less seal
  left the receipt intact and the gate open. Fixed, with a regression test.

## What's next

Attestations for more than one package per release; reading the build id from
the deployment record instead of a typed field; a receipt export for auditors.

## Limits (say these; judges will find them)

It does not run tests and does not stop a deploy made outside Jira. A build id
is a typed value unless a package is attached. A person must seal the receipt.
