/**
 * End-to-end scenarios for the Rovo actions (src/agent.js), on the fake Jira.
 * `app = { handler, run, agent: { checkRelease, listReleases } }`, so the same
 * list runs against the source and against the built bundles.
 *
 * The rule under test throughout: the agent is told exactly what the panel
 * and the Done gate say, read as the person asking, and nothing more.
 */
import assert from 'node:assert/strict';
import { demoWorld, installFakeForge, linkHistory, releaseIssue, reportIssue } from './fake-forge.js';

const USER = 'acc-1';
const asUser = { principal: { accountId: USER } };
const panelContext = (issueKey) => ({ extension: { issue: { key: issueKey }, project: { key: 'RCPT' } } });

async function inWorld(options, body) {
  const forge = installFakeForge(options);
  try { return await body(forge); } finally { forge.restore(); }
}

/** The agent's answer for a ticket must match the panel and the gate for the same person. */
async function assertAgrees(app, issueKey = 'RCPT-1') {
  const answer = await app.agent.checkRelease({ issueKey }, asUser);
  const panel = await app.handler({ call: { functionKey: 'getReceipt' }, context: panelContext(issueKey) }, asUser);
  const gate = await app.run({ issue: { key: issueKey }, user: { accountId: USER } });
  assert.equal(answer.headline, panel.headline, 'same headline as the panel');
  assert.equal(answer.explanation, panel.detail || '', 'same explanation as the panel');
  assert.equal(answer.receipt.state, panel.receiptState);
  assert.equal(answer.doneGate.allowed, gate.result, 'same answer as the Done gate');
  if (panel.isRelease) {
    assert.equal(answer.readyToShip, gate.result === true, 'ready to ship exactly when the gate allows Done');
    if (!gate.result) assert.equal(answer.doneGate.reason, gate.errorMessage);
  } else {
    assert.equal(answer.readyToShip, false, 'a ticket that is not a release is never "ready to ship"');
  }
  assert.deepEqual(answer.reports.map((report) => report.key), panel.reports.map((report) => report.key || null));
  return { answer, panel, gate };
}

const worlds = {
  'passing report, same build': demoWorld(),
  'failing report': [releaseIssue('RCPT-1', { id: '100', reports: ['RCPT-4'] }), reportIssue('RCPT-4', { result: 'Failed' })],
  'report for another build': [releaseIssue('RCPT-1', { id: '100', reports: ['RCPT-4'] }), reportIssue('RCPT-4', { build: '7b42' })],
  'no report': [releaseIssue('RCPT-1', { id: '100' })],
  'no build id': [releaseIssue('RCPT-1', { id: '100', build: null, reports: ['RCPT-4'] }), reportIssue('RCPT-4')],
  'reports disagree': [releaseIssue('RCPT-1', { id: '100', reports: ['RCPT-4', 'RCPT-5'] }), reportIssue('RCPT-4'), reportIssue('RCPT-5', { result: 'Failed' })],
  'hidden report': [releaseIssue('RCPT-1', { id: '100', reports: ['RCPT-4', 'RCPH-2'] }), reportIssue('RCPT-4'), reportIssue('RCPH-2', { hidden: true, result: 'Failed' })],
  'not a release': [releaseIssue('RCPT-1', { id: '100', type: 'Task', labels: [] })],
};

const expectedVerdict = {
  'passing report, same build': 'verified',
  'failing report': 'not_verified',
  'report for another build': 'not_verified',
  'no report': 'not_verified',
  'no build id': 'not_verified',
  'reports disagree': 'not_verified',
  'hidden report': 'cant_verify',
  'not a release': 'not_a_release',
};

export const agentScenarios = [
  {
    name: 'agent: says what the panel and the gate say, in every state',
    async fn(app) {
      for (const [name, issues] of Object.entries(worlds)) {
        await inWorld({ issues }, async () => {
          const { answer } = await assertAgrees(app);
          assert.equal(answer.source, 'Release Receipt', name);
          assert.match(answer.guidance, /only when readyToShip is true/);
          if (name !== 'passing report, same build') assert.equal(answer.readyToShip, false, name);
          assert.equal(answer.verdict, expectedVerdict[name], name);
          if (name !== 'no build id') assert.equal(answer.release.build, 'a91f');
          assert.equal(answer.release.summary, 'Release RCPT-1');
          assert.strictEqual(answer.receipt.sealedAt, null);
        });
      }
    },
  },
  {
    name: 'agent: verified but unsealed is not ready; sealed is; edited evidence is broken again',
    async fn(app) {
      const issues = demoWorld();
      await inWorld({ issues }, async () => {
        let { answer } = await assertAgrees(app);
        assert.deepEqual([answer.verdict, answer.readyToShip, answer.doneGate.allowed], ['verified', false, false]);
        assert.match(answer.doneGate.reason, /no receipt has been sealed/);

        const sealed = await app.handler({ call: { functionKey: 'sealReceipt' }, context: panelContext('RCPT-1') }, asUser);
        assert.equal(sealed.ok, true);
        ({ answer } = await assertAgrees(app));
        assert.deepEqual([answer.verdict, answer.readyToShip, answer.doneGate.allowed, answer.receipt.state], ['verified', true, true, 'intact']);
        assert.equal(answer.receipt.sealedBy, 'Rae Releaser');
        assert.match(answer.receipt.sealedAt, /^20\d\d-/);

        issues[1].fields.updated = '2026-12-10T09:00:00.000+0000';
        ({ answer } = await assertAgrees(app));
        assert.deepEqual([answer.verdict, answer.readyToShip, answer.receipt.state], ['receipt_broken', false, 'broken']);
        assert.ok(answer.receipt.changes.length > 0);
      });
    },
  },
  {
    name: 'agent: reads Jira as the person asking, taken from the Forge context and nowhere else',
    async fn(app) {
      await inWorld({}, async (forge) => {
        await app.agent.checkRelease({ issueKey: 'RCPT-1', accountId: 'attacker', context: { accountId: 'attacker' } }, { principal: { accountId: 'acc-7' } });
        const userCalls = forge.jiraCalls().filter((call) => call.provider === 'user');
        assert.ok(userCalls.length > 0);
        assert.ok(userCalls.every((call) => call.accountId === 'acc-7'), 'every user read is made as the person in the Forge context');
      });
      // What each call writes to the Forge logs says what was asked and answered, never who asked.
      await inWorld({}, async () => {
        const lines = [];
        const original = console.log;
        console.log = (...parts) => lines.push(parts.join(' '));
        try {
          await app.agent.checkRelease({ issueKey: 'RCPT-1' }, { principal: { accountId: 'acc-secret-7' } });
          await app.agent.listReleases({ projectKey: 'RCPT' }, { principal: { accountId: 'acc-secret-7' } });
          await app.agent.checkRelease({ issueKey: 'RCPT-1' }, { somethingElse: 1 });
        } finally {
          console.log = original;
        }
        assert.deepEqual(lines, [
          '[release-receipt] agent check-release RCPT-1 -> Verified; Done blocked; asker known',
          '[release-receipt] agent list-project-releases RCPT -> 1 rows, complete true; asker known',
          '[release-receipt] agent check-release RCPT-1 -> refused, asker unknown; asker unknown (context has: somethingElse)',
        ]);
      });
      // Nobody in the context: nothing is read at all.
      for (const context of [undefined, null, {}, { principal: {} }, { principal: { accountId: '' } }, { principal: { accountId: 7 } }]) {
        await inWorld({}, async (forge) => {
          const answer = await app.agent.checkRelease({ issueKey: 'RCPT-1', accountId: USER }, context);
          assert.deepEqual([answer.verdict, answer.readyToShip, answer.doneGate.allowed], ['cant_verify', false, false]);
          const list = await app.agent.listReleases({ projectKey: 'RCPT' }, context);
          assert.match(list.error, /^Can't verify\./);
          assert.equal(forge.calls.length, 0, 'no Jira or storage call without a known asker');
        });
      }
    },
  },
  {
    name: 'agent: a report the asker cannot open is Can\'t verify, and its contents are not disclosed',
    async fn(app) {
      const secret = reportIssue('RCPH-2', { hidden: true, result: 'Failed', build: 'secret-build-77' });
      secret.fields.summary = 'Confidential pen test findings';
      const issues = [releaseIssue('RCPT-1', { id: '100', reports: ['RCPT-4', 'RCPH-2'] }), reportIssue('RCPT-4'), secret];
      await inWorld({ issues, changelogs: { 'RCPT-1': [linkHistory('RCPH-2')] } }, async () => {
        const { answer } = await assertAgrees(app);
        assert.equal(answer.verdict, 'cant_verify');
        const text = JSON.stringify([answer, await app.agent.listReleases({ projectKey: 'RCPT' }, asUser)]);
        assert.doesNotMatch(text, /secret-build-77|Confidential pen test/);
      });
    },
  },
  {
    name: 'agent: a key that is not a key is never sent to Jira; the viewed work item is the fallback',
    async fn(app) {
      await inWorld({}, async (forge) => {
        for (const issueKey of ['', '   ', 'RCPT-1 OR 1=1', 'RCPT-1/../../admin', 'rcpt', 'RCPT-0', '../RCPT-1', 7, null, { key: 'RCPT-1' }, 'RCPT-1?expand=x']) {
          const answer = await app.agent.checkRelease({ issueKey }, asUser);
          assert.deepEqual([answer.verdict, answer.readyToShip, answer.issueKey], ['cant_verify', false, null], String(issueKey));
        }
        for (const projectKey of ['', 'RCPT OR project = SECRET', 'rc pt', 'R', 9, null]) {
          const list = await app.agent.listReleases({ projectKey }, asUser);
          assert.match(list.error, /^Can't verify\. No Jira project key/, String(projectKey));
          assert.deepEqual([list.versions, list.complete, list.projectKey], [[], false, null]);
        }
        assert.equal(forge.calls.length, 0);
        // Lower case and stray spaces are tidied; the page being viewed is used when no key is given.
        assert.equal((await app.agent.checkRelease({ issueKey: ' rcpt-1 ' }, asUser)).issueKey, 'RCPT-1');
        assert.equal((await app.agent.checkRelease({ context: { jira: { issueKey: 'RCPT-1' } } }, asUser)).headline, 'Verified');
        assert.equal((await app.agent.listReleases({ context: { jira: { projectKey: 'RCPT' } } }, asUser)).error, null);
      });
    },
  },
  {
    name: 'agent: Jira or storage failing is Can\'t verify, never a crash and never ready',
    async fn(app) {
      const faults = [
        (call) => (call.type === 'kvs' ? new Response('{}', { status: 500 }) : undefined),
        (call) => (call.path.startsWith('/rest/api/3/field') ? new Response('{}', { status: 500 }) : undefined),
        (call) => { if (call.path.includes('/issue/RCPT-1')) throw new Error('ECONNRESET'); return undefined; },
        () => { throw new Error('everything is down'); },
      ];
      for (const fault of faults) {
        await inWorld({ fault }, async () => {
          const answer = await app.agent.checkRelease({ issueKey: 'RCPT-1' }, asUser);
          assert.deepEqual([answer.verdict, answer.readyToShip, answer.doneGate.allowed], ['cant_verify', false, false]);
          const list = await app.agent.listReleases({ projectKey: 'RCPT' }, asUser);
          const releases = list.versions.flatMap((version) => version.releases);
          assert.ok(list.error || releases.every((release) => release.readyToShip === false));
          if (list.error) assert.deepEqual([list.versions, list.complete], [[], false]);
        });
      }
    },
  },
  {
    name: 'agent: the project list matches the project page, and only sealed, intact releases are ready',
    async fn(app) {
      const issues = [
        releaseIssue('RCPT-1', { reports: ['RCPT-4'], fixVersions: ['checkout-1.4.0'] }),
        releaseIssue('RCPT-2', { reports: ['RCPT-4'], fixVersions: ['checkout-1.4.0'] }),
        releaseIssue('RCPT-3', { reports: ['RCPT-5'], fixVersions: ['checkout-1.5.0'] }),
        releaseIssue('RCPT-7', { reports: ['RCPT-4', 'RCPH-2'], fixVersions: ['checkout-1.5.0'] }),
        reportIssue('RCPT-4'), reportIssue('RCPT-5', { result: 'Failed' }), reportIssue('RCPH-2', { hidden: true }),
      ];
      await inWorld({ issues }, async (forge) => {
        assert.equal((await app.handler({ call: { functionKey: 'sealReceipt' }, context: panelContext('RCPT-1') }, asUser)).ok, true);
        const before = forge.calls.length;
        const list = await app.agent.listReleases({ projectKey: 'rcpt' }, asUser);
        const made = forge.calls.slice(before).filter((call) => call.type !== 'kvs' && call.provider === 'user');
        assert.ok(made.length > 0 && made.every((call) => call.accountId === USER), 'the project is read as the asker');
        const page = await app.handler({ call: { functionKey: 'getRollup' }, context: panelContext('RCPT-1') }, asUser);
        assert.deepEqual([list.error, list.complete, list.projectKey], [null, true, 'RCPT']);
        assert.deepEqual(
          list.versions.map((version) => [version.fixVersion, version.everyReleaseSealedAndVerified, version.releases.map((release) => [release.key, release.headline, release.receipt])]),
          page.groups.map((group) => [group.version, group.settled, group.rows.map((row) => [row.key, row.headline, row.receiptState])]),
        );
        const ready = list.versions.flatMap((version) => version.releases).filter((release) => release.readyToShip).map((release) => release.key);
        assert.deepEqual(ready, ['RCPT-1'], 'RCPT-2 is verified but not sealed');
      });
      await inWorld({ fault: (call) => (call.path.includes('/search/jql') ? new Response(JSON.stringify({ issues: [], isLast: false })) : undefined) }, async () => {
        assert.equal((await app.agent.listReleases({ projectKey: 'RCPT' }, asUser)).complete, false);
      });
      await inWorld({ fault: (call) => (call.path.includes('/search/jql') ? new Response('{}', { status: 400 }) : undefined) }, async () => {
        const list = await app.agent.listReleases({ projectKey: 'RCPT' }, asUser);
        assert.deepEqual([list.error, list.versions, list.complete], ["Can't verify. Release tickets could not be searched.", [], false]);
      });
    },
  },
];
