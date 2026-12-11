/**
 * End-to-end scenarios for the whole backend, driven through its two real
 * entry points: the resolver `handler` (panel, seal, project page) and the
 * workflow validator `run` (the Done gate), against the fake Jira in
 * fake-forge.js.
 *
 * Each scenario takes `app = { handler, run }`, so the same list runs against
 * the source (test/app-e2e.test.js) and against the webpack bundle that would
 * be deployed (scripts/bundle-check/run.mjs).
 */
import assert from 'node:assert/strict';
import {
  FIELD, demoWorld, installFakeForge, linkHistory, releaseIssue, reportIssue,
} from './fake-forge.js';

const HEADLINE = {
  verified: 'Verified',
  differentBuild: 'Not verified: tests ran on a different build',
  failed: 'Not verified: tests failed',
  noReport: 'Not verified: no linked test report',
  missingBuild: 'Not verified: release ticket has no build identifier',
  disagree: 'Not verified: linked reports disagree',
  cantVerify: "Can't verify",
  receiptBroken: 'Receipt broken: evidence changed since verification',
  notRelease: 'Not a release ticket',
};

const USER = 'acc-1';
const context = (issueKey = 'RCPT-1') => ({ extension: { issue: { key: issueKey }, project: { key: 'RCPT' } }, accountId: USER });

/** The app as a person uses it: open the panel, press Seal, try to move the ticket to Done. */
function driver(app, forge) {
  return {
    forge,
    panel: (issueKey) => app.handler({ call: { functionKey: 'getReceipt' }, context: context(issueKey) }),
    seal: (issueKey) => app.handler({ call: { functionKey: 'sealReceipt' }, context: context(issueKey) }),
    projectPage: (projectKey = 'RCPT') => app.handler({
      call: { functionKey: 'getRollup' },
      context: { extension: { project: { key: projectKey } }, accountId: USER },
    }),
    done: (issueKey = 'RCPT-1', accountId = USER) => app.run({ issue: { key: issueKey }, user: { accountId } }),
  };
}

async function inWorld(app, options, body) {
  const forge = installFakeForge(options);
  try {
    return await body(driver(app, forge));
  } finally {
    forge.restore();
  }
}

/** Nothing about this state may look or act green. */
async function assertNotGreen(use, expectedHeadline, issueKey = 'RCPT-1') {
  const panel = await use.panel(issueKey);
  assert.equal(panel.headline, expectedHeadline);
  assert.notEqual(panel.tone, 'success');
  assert.equal(panel.canSeal, false, `${expectedHeadline}: no seal offered`);
  const sealed = await use.seal(issueKey);
  assert.equal(sealed.ok, false, `${expectedHeadline}: seal refused`);
  const gate = await use.done(issueKey);
  assert.equal(gate.result, false, `${expectedHeadline}: Done blocked`);
  assert.match(gate.errorMessage, /Release Receipt/);
  assert.ok(gate.errorMessage.length <= 700);
  assert.equal(use.forge.store.size, 0, `${expectedHeadline}: nothing stored`);
  return { panel, gate };
}

const oneRelease = (releaseOptions, reports) => [
  releaseIssue('RCPT-1', { id: '100', reports: reports.map((report) => report.key), ...releaseOptions }),
  ...reports,
];

export const scenarios = [
  {
    name: 'lifecycle: verified, seal, Done allowed, report edited, Done blocked, re-seal, Done allowed',
    async fn(app) {
      await inWorld(app, {}, async (use) => {
        const before = await use.panel();
        assert.equal(before.headline, HEADLINE.verified);
        assert.equal(before.canSeal, true);
        assert.equal(before.receiptState, 'none');
        const unsealed = await use.done();
        assert.equal(unsealed.result, false, 'verified but unsealed is blocked');
        assert.match(unsealed.errorMessage, /no receipt has been sealed/);

        const sealed = await use.seal();
        assert.equal(sealed.ok, true);
        assert.equal(sealed.presented.receiptState, 'intact');
        assert.deepEqual(await use.done(), { result: true });
        assert.equal((await use.panel()).canSeal, false, 'no second seal while intact');

        // Someone edits the report after the seal: Jira bumps its updated time.
        use.forge.world.get('RCPT-4').fields.updated = '2026-12-10T08:30:00.000+0000';
        const broken = await use.panel();
        assert.equal(broken.headline, HEADLINE.receiptBroken);
        assert.equal(broken.receiptState, 'broken');
        assert.ok(broken.changes.some((change) => /RCPT-4 was updated at 2026-12-10 08:30/.test(change.text)), 'What changed names the report and time');
        const blocked = await use.done();
        assert.equal(blocked.result, false);
        assert.match(blocked.errorMessage, /Receipt broken: RCPT-4 was updated at/);

        assert.equal(broken.canSeal, true, 'evidence still verifies, so a new seal is offered');
        assert.equal((await use.seal()).ok, true);
        assert.deepEqual(await use.done(), { result: true });
        assert.equal((await use.panel()).history.length, 2, 'both seals are in the history');
      });
    },
  },
  {
    name: 'lifecycle: a sealed release whose report later fails is blocked and cannot be re-sealed',
    async fn(app) {
      await inWorld(app, {}, async (use) => {
        assert.equal((await use.seal()).ok, true);
        use.forge.world.get('RCPT-4').fields[FIELD.result] = { value: 'Failed' };
        const panel = await use.panel();
        assert.equal(panel.headline, HEADLINE.receiptBroken);
        assert.equal(panel.canSeal, false);
        assert.equal((await use.seal()).ok, false);
        assert.equal((await use.done()).result, false);
      });
    },
  },
  {
    name: 'verdicts: every not-verified headline blocks Done, offers no seal and stores nothing',
    async fn(app) {
      const cases = [
        [HEADLINE.differentBuild, oneRelease({}, [reportIssue('RCPT-4', { build: '7b42' })])],
        [HEADLINE.failed, oneRelease({}, [reportIssue('RCPT-4', { result: 'Failed' })])],
        [HEADLINE.noReport, oneRelease({}, [])],
        [HEADLINE.missingBuild, oneRelease({ build: '   ' }, [reportIssue('RCPT-4')])],
        [HEADLINE.disagree, oneRelease({}, [reportIssue('RCPT-4'), reportIssue('RCPT-5', { result: 'Failed' })])],
      ];
      for (const [headline, issues] of cases) {
        await inWorld(app, { issues }, (use) => assertNotGreen(use, headline));
      }
    },
  },
  {
    name: 'verdicts: build ids match whatever their case or surrounding spaces',
    async fn(app) {
      const issues = oneRelease({ build: ' A91F ' }, [reportIssue('RCPT-4', { build: 'a91f' })]);
      await inWorld(app, { issues }, async (use) => assert.equal((await use.panel()).headline, HEADLINE.verified));
    },
  },
  {
    name: 'hidden evidence: a linked report the user cannot open is Can\'t verify, however it is found',
    async fn(app) {
      const hidden = () => reportIssue('RCPH-2', { hidden: true });
      const cases = {
        // Jira drops the link from the user's issuelinks; the app user still sees it.
        "app's own view": { issues: oneRelease({}, [reportIssue('RCPT-4'), hidden()]) },
        // Nobody's link list shows it, but the release's change history recorded the link.
        'change history': {
          issues: [...oneRelease({}, [reportIssue('RCPT-4')]), hidden()],
          changelogs: { 'RCPT-1': [linkHistory('RCPH-2')] },
        },
        // Someone listed it by hand in RR Evidence Keys (an ADF document in Jira's v3 API).
        'RR Evidence Keys': {
          issues: [
            ...oneRelease({ evidenceKeys: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'RCPH-2' }] }] } }, [reportIssue('RCPT-4')]),
            hidden(),
          ],
        },
      };
      for (const [name, options] of Object.entries(cases)) {
        await inWorld(app, options, async (use) => {
          const { panel } = await assertNotGreen(use, HEADLINE.cantVerify);
          assert.match(panel.detail, /RCPH-2/, `${name}: names the hidden report`);
        });
      }
    },
  },
  {
    name: 'hidden evidence: a link added and then removed in the change history does not count',
    async fn(app) {
      const removed = { id: '2', created: '2026-12-02T00:00:00.000+0000', items: [{ field: 'Link', from: 'RCPH-2', fromString: 'This work item evidences RCPH-2' }] };
      await inWorld(app, {
        issues: [...demoWorld(), reportIssue('RCPH-2', { hidden: true })],
        changelogs: { 'RCPT-1': [linkHistory('RCPH-2'), removed, linkHistory('RCPT-9', { phrase: 'blocks', id: '3' })] },
      }, async (use) => assert.equal((await use.panel()).headline, HEADLINE.verified));
    },
  },
  {
    name: 'hidden evidence: an unreadable change history or a bad RR Evidence Keys entry is never green',
    async fn(app) {
      await inWorld(app, {
        fault: (call) => (call.path.includes('/changelog') ? new Response('{}', { status: 500 }) : undefined),
      }, async (use) => {
        const { panel } = await assertNotGreen(use, HEADLINE.cantVerify);
        assert.match(panel.detail, /change history could not be read in full/);
      });
      await inWorld(app, { issues: oneRelease({ evidenceKeys: 'RCPT-4, not a key' }, [reportIssue('RCPT-4')]) }, (use) => assertNotGreen(use, HEADLINE.cantVerify));
    },
  },
  {
    name: 'gate: tickets that are not releases pass; the panel says so',
    async fn(app) {
      const issues = [releaseIssue('RCPT-1', { id: '100', type: 'Task', labels: [] })];
      await inWorld(app, { issues }, async (use) => {
        assert.equal((await use.panel()).headline, HEADLINE.notRelease);
        assert.deepEqual(await use.done(), { result: true });
      });
    },
  },
  {
    name: 'gate: reads Jira as the person making the transition, never as the app',
    async fn(app) {
      await inWorld(app, {}, async (use) => {
        await use.seal();
        use.forge.calls.length = 0;
        assert.deepEqual(await use.done('RCPT-1', 'acc-77'), { result: true });
        const asUser = use.forge.jiraCalls().filter((call) => call.provider === 'user');
        assert.ok(asUser.length >= 4);
        assert.ok(asUser.every((call) => call.accountId === 'acc-77'), 'every user read impersonates the transitioning user');
        // The only reads as the app are the link list used to look for hidden evidence.
        const asApp = use.forge.jiraCalls().filter((call) => call.provider === 'app');
        assert.ok(asApp.every((call) => /fields=issuelinks$/.test(call.path)), asApp.map((call) => call.path).join(' '));
        assert.ok(use.forge.jiraCalls().every((call) => call.method === 'GET'), 'the gate only reads');
      });
    },
  },
  {
    name: 'gate: a report only the app can see is Can\'t verify for a user who cannot see it',
    async fn(app) {
      // The gate must judge by what the transitioning user can read. If it used the app's
      // wider access, this hidden failing report would be read and the user would learn of it.
      const issues = oneRelease({}, [reportIssue('RCPT-4'), reportIssue('RCPH-2', { hidden: true, result: 'Failed' })]);
      await inWorld(app, { issues }, async (use) => {
        const gate = await use.done();
        assert.equal(gate.result, false);
        assert.match(gate.errorMessage, /Can't verify/);
        assert.doesNotMatch(gate.errorMessage, /tests failed/, 'the hidden report\'s result is not disclosed');
      });
    },
  },
  {
    name: 'gate: missing work item or user, or Jira unreachable, blocks with Can\'t verify',
    async fn(app) {
      await inWorld(app, {}, async () => {
        for (const event of [{}, { issue: {} }, { issue: { key: 'RCPT-1' } }, { issue: { key: 'RCPT-1' }, user: {} }, null]) {
          const gate = await app.run(event);
          assert.equal(gate.result, false);
          assert.match(gate.errorMessage, /^Can't verify\./);
        }
      });
      await inWorld(app, { fault: () => { throw new Error('ECONNRESET'); } }, async (use) => {
        const gate = await use.done();
        assert.equal(gate.result, false);
        assert.match(gate.errorMessage, /Can't verify/);
      });
    },
  },
  {
    name: 'outages: Jira errors and storage errors are Can\'t verify, not a crash and not green',
    async fn(app) {
      const faults = {
        'field catalog 500': (call) => (call.path.startsWith('/rest/api/3/field') ? new Response('{}', { status: 500 }) : undefined),
        'release read 403': (call) => (call.provider === 'user' && /\/issue\/RCPT-1\?/.test(call.path) ? new Response('{}', { status: 403 }) : undefined),
        'report read 500': (call) => (/\/issue\/RCPT-4\?/.test(call.path) ? new Response('{}', { status: 500 }) : undefined),
        'report read 401': (call) => (/\/issue\/RCPT-4\?/.test(call.path) ? new Response('{}', { status: 401 }) : undefined),
        'storage read 500': (call) => (call.type === 'kvs' ? new Response('{"code":"X","message":"down"}', { status: 500 }) : undefined),
        'everything throws': () => { throw new Error('ECONNRESET'); },
      };
      for (const [name, fault] of Object.entries(faults)) {
        await inWorld(app, { fault }, async (use) => {
          const panel = await use.panel().catch((error) => ({ threw: error }));
          if (name === 'everything throws') {
            // The panel shows its own error state when the resolver rejects; the gate must still block.
            assert.equal((await use.done()).result, false, name);
            return;
          }
          assert.equal(panel.threw, undefined, `${name}: panel does not crash`);
          assert.equal(panel.headline, HEADLINE.cantVerify, name);
          assert.equal(panel.canSeal, false, name);
          assert.equal((await use.seal()).ok, false, name);
          assert.equal((await use.done()).result, false, name);
        });
      }
    },
  },
  {
    name: 'outages: a seal that cannot be stored says so and leaves the release unsealed',
    async fn(app) {
      let failWrites = true;
      await inWorld(app, {
        fault: (call) => (failWrites && call.type === 'kvs' && call.path === '/api/v1/set' ? new Response('{"code":"X","message":"down"}', { status: 500 }) : undefined),
      }, async (use) => {
        const sealed = await use.seal();
        assert.equal(sealed.ok, false);
        assert.match(sealed.error, /could not be stored\. Nothing was sealed/);
        assert.equal((await use.done()).result, false);
        failWrites = false;
        assert.equal((await use.seal()).ok, true);
        assert.deepEqual(await use.done(), { result: true });
      });
    },
  },
  {
    name: 'panel: no issue in the context is Can\'t verify for both the panel and the seal',
    async fn(app) {
      await inWorld(app, {}, async () => {
        const bare = { extension: {}, accountId: USER };
        const panel = await app.handler({ call: { functionKey: 'getReceipt' }, context: bare });
        assert.equal(panel.headline, HEADLINE.cantVerify);
        const sealed = await app.handler({ call: { functionKey: 'sealReceipt' }, context: bare });
        assert.equal(sealed.ok, false);
        assert.equal(sealed.presented.headline, HEADLINE.cantVerify);
      });
    },
  },
  {
    name: 'project page: groups releases by fix version; a version is settled only when every release is sealed and intact',
    async fn(app) {
      const issues = [
        releaseIssue('RCPT-1', { reports: ['RCPT-4'], fixVersions: ['checkout-1.4.0'] }),
        releaseIssue('RCPT-2', { reports: ['RCPT-5'], fixVersions: ['checkout-1.4.0'] }),
        releaseIssue('RCPT-3', { reports: ['RCPT-6'], fixVersions: ['checkout-1.5.0'] }),
        releaseIssue('RCPT-7', { reports: ['RCPT-4', 'RCPH-2'], fixVersions: ['checkout-1.5.0'] }),
        releaseIssue('OTHER-1', { reports: ['RCPT-4'] }),
        reportIssue('RCPT-4'),
        reportIssue('RCPT-5'),
        reportIssue('RCPT-6', { build: '7b42' }),
        reportIssue('RCPH-2', { hidden: true }),
      ];
      await inWorld(app, { issues }, async (use) => {
        assert.equal((await use.seal('RCPT-1')).ok, true);
        let page = await use.projectPage();
        assert.equal(page.error, null);
        assert.equal(page.complete, true);
        const rows = () => Object.fromEntries(page.groups.flatMap((group) => group.rows.map((row) => [row.key, row])));
        const group = (version) => page.groups.find((item) => item.version === version);
        assert.deepEqual(Object.keys(rows()).sort(), ['RCPT-1', 'RCPT-2', 'RCPT-3', 'RCPT-7'], 'only this project\'s releases');
        assert.equal(rows()['RCPT-1'].receiptState, 'intact');
        assert.equal(rows()['RCPT-2'].headline, HEADLINE.verified);
        assert.equal(rows()['RCPT-2'].receiptState, 'none');
        assert.equal(rows()['RCPT-3'].headline, HEADLINE.differentBuild);
        assert.equal(rows()['RCPT-7'].headline, HEADLINE.cantVerify, 'hidden report found through the app\'s bulk read');
        assert.notEqual(rows()['RCPT-7'].tone, 'success');
        assert.equal(group('checkout-1.4.0').settled, false, 'RCPT-2 is verified but not sealed');
        assert.equal(group('checkout-1.5.0').settled, false);

        assert.equal((await use.seal('RCPT-2')).ok, true);
        page = await use.projectPage();
        assert.equal(group('checkout-1.4.0').settled, true);
        assert.equal(group('checkout-1.5.0').settled, false);
        // Every row agrees with what the panel says for the same release.
        for (const row of Object.values(rows())) {
          assert.equal(row.headline, (await use.panel(row.key)).headline, row.key);
        }
      });
    },
  },
  {
    name: 'project page: a bad project key, a failed search or one unreadable release never shows green',
    async fn(app) {
      await inWorld(app, {}, async (use) => {
        for (const key of ['', 'rcpt', 'RCPT; DROP', 'R', null]) {
          const page = await use.projectPage(key);
          assert.match(page.error, /^Can't verify\./);
          assert.deepEqual(page.groups, []);
        }
        assert.equal(use.forge.jiraCalls().length, 0, 'a bad key is never sent to Jira');
      });
      await inWorld(app, {
        fault: (call) => (call.path.includes('/search/jql') ? new Response('{}', { status: 400 }) : undefined),
      }, async (use) => assert.match((await use.projectPage()).error, /could not be searched/));
      // The bulk read of app links fails, and so does one release's own history read.
      await inWorld(app, {
        issues: [...demoWorld(), releaseIssue('RCPT-2', { reports: ['RCPT-4'] })],
        fault: (call) => {
          if (call.path.includes('/bulkfetch')) return new Response('{}', { status: 500 });
          if (call.path.includes('/issue/RCPT-2/changelog')) throw new Error('ECONNRESET');
          return undefined;
        },
      }, async (use) => {
        const page = await use.projectPage();
        const rows = Object.fromEntries(page.groups.flatMap((group) => group.rows.map((row) => [row.key, row])));
        assert.equal(rows['RCPT-1'].headline, HEADLINE.verified, 'falls back to a single read per release');
        assert.equal(rows['RCPT-2'].headline, HEADLINE.cantVerify);
        assert.notEqual(rows['RCPT-2'].tone, 'success');
      });
    },
  },
  {
    name: 'package binding: an attached rr-ship.zip that cannot be bound is Can\'t verify everywhere',
    async fn(app) {
      const bytes = Buffer.from('PK\x03\x04 package bytes');
      await inWorld(app, {
        attachments: [{ id: '9001', filename: 'rr-ship.zip', size: bytes.length }],
        downloads: { 9001: { body: 'PK\x03\x04 other bytes!' } },
      }, async (use) => {
        await assertNotGreen(use, HEADLINE.cantVerify);
        const page = await use.projectPage();
        assert.equal(page.groups[0].rows[0].headline, HEADLINE.cantVerify);
      });
      await inWorld(app, {
        attachments: [{ id: '9001', filename: 'rr-ship.zip', size: 5 }, { id: '9002', filename: 'RR-SHIP.ZIP', size: 5 }],
      }, async (use) => {
        const { panel } = await assertNotGreen(use, HEADLINE.cantVerify);
        assert.match(panel.detail, /More than one attachment is named rr-ship\.zip/);
      });
    },
  },
  {
    name: 'package binding: a receipt sealed with a package blocks Done once the package is removed',
    async fn(app) {
      const store = new Map();
      await inWorld(app, { store }, (use) => use.seal());
      const key = [...store.keys()].find((name) => name.startsWith('rr.receipt.'));
      store.set(key, { ...store.get(key), packageDigest: 'ab'.repeat(32) });
      await inWorld(app, { store }, async (use) => {
        const panel = await use.panel();
        assert.equal(panel.headline, HEADLINE.cantVerify);
        assert.match(panel.detail, /sealed with package sha256:abababababab…, but no package is attached now/);
        assert.equal(panel.canSeal, false);
        assert.equal((await use.seal()).ok, false);
        assert.equal(store.get(key).packageDigest, 'ab'.repeat(32), 'the bound receipt is still there');
        const gate = await use.done();
        assert.equal(gate.result, false);
        assert.match(gate.errorMessage, /no package is attached now/);
      });
    },
  },
];
