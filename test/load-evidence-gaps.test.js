/**
 * Second round of tests written from `npm run mutation` survivors, for the
 * files that read Jira: evidence.js and assemble.js (pure), and load.js
 * (through the fake Forge host).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyReportFields, planEvidence, readField, readTextField, reportFromFetch, resolveFields, uniqueField,
} from '../src/evidence.js';
import { issueFieldIds, releaseInput, reportsFromResponses } from '../src/assemble.js';
import { evidenceKeysFromHistory, parseLinkText } from '../src/history.js';
import { HEADLINES, formatStamp, historyStorageKey, isReleaseIssue, normalizeBuild, receiptStorageKey } from '../src/model.js';
import { present } from '../src/present.js';
import { handler } from '../src/index.js';
import { run } from '../src/validator.js';
import {
  demoWorld, installFakeForge, linkHistory, releaseIssue, reportIssue,
} from './fake-forge.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const context = (issueKey = 'RCPT-1') => ({ extension: { issue: { key: issueKey }, project: { key: 'RCPT' } }, accountId: 'acc-1' });
const panel = (key) => handler({ call: { functionKey: 'getReceipt' }, context: context(key) });
const seal = (key, principal = { accountId: 'acc-1' }) => handler({ call: { functionKey: 'sealReceipt' }, context: context(key) }, { principal });
const projectPage = () => handler({ call: { functionKey: 'getRollup' }, context: context() });
const done = (key = 'RCPT-1') => run({ issue: { key }, user: { accountId: 'acc-1' } });
async function world(options, body) {
  const forge = installFakeForge(options);
  try { return await body(forge); } finally { forge.restore(); }
}
const appJira = (call) => call.provider === 'app' && call.type !== 'kvs';
const rowsOf = (page) => Object.fromEntries(page.groups.flatMap((group) => group.rows.map((row) => [row.key, row])));
const hiddenWorld = () => [
  releaseIssue('RCPT-1', { id: '100', reports: ['RCPT-4', 'RCPH-2'] }),
  reportIssue('RCPT-4', { id: '200' }),
  reportIssue('RCPH-2', { id: '300', hidden: true, result: 'Failed' }),
];

// --- evidence.js -----------------------------------------------------------

test('a custom field is used only when exactly one field has that name', () => {
  const catalog = [{ id: 'customfield_1', name: 'RR Build ID' }, null, { id: 'customfield_2', name: 'Other' }];
  assert.deepEqual(uniqueField(catalog, 'RR Build ID'), { ok: true, id: 'customfield_1', name: 'RR Build ID' });
  assert.deepEqual(uniqueField(catalog, 'RR Test Result'), { ok: false, reason: 'missing', name: 'RR Test Result' });
  assert.deepEqual(uniqueField(null, 'RR Build ID'), { ok: false, reason: 'missing', name: 'RR Build ID' });
  assert.deepEqual(
    uniqueField([...catalog, { id: 'customfield_9', name: 'RR Build ID' }], 'RR Build ID'),
    { ok: false, reason: 'ambiguous', name: 'RR Build ID', count: 2 },
  );
  const index = resolveFields(catalog);
  assert.deepEqual([index.build.ok, index.result.ok, index.evidence.ok], [true, false, false]);
});

test('field values: strings, numbers and select options are read; anything else is unreadable', () => {
  const fields = { a: 'x', b: 7, c: { value: 'Passed' }, d: { name: 'Named' }, e: { other: 1 }, f: null, g: ['x'], h: true, i: { value: 3, name: 'N' } };
  assert.deepEqual(
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'missing'].map((id) => readField(fields, id)),
    ['x', '7', 'Passed', 'Named', null, null, null, null, 'N', null],
  );
  assert.strictEqual(readField(fields, ''), null);
  assert.strictEqual(readField(fields, null), null);
  assert.strictEqual(readField(null, 'a'), null);
  assert.strictEqual(readField(undefined, 'a'), null);
});

test('RR Evidence Keys is read from an Atlassian document, a plain string, or not at all', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'RCPT-4' }, { type: 'hardBreak' }, { type: 'text', text: 'RCPT-5' }, null, 'stray', { type: 'text', text: 9 }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'RCPT-6' }] }] }] },
    ],
  };
  assert.equal(readTextField({ f: doc }, 'f'), 'RCPT-4\nRCPT-5\nRCPT-6');
  assert.equal(readTextField({ f: 'RCPT-4, RCPT-5' }, 'f'), 'RCPT-4, RCPT-5');
  assert.strictEqual(readTextField({ f: doc }, ''), null);
  assert.strictEqual(readTextField(null, 'f'), null);
  assert.strictEqual(readTextField({ f: null }, 'f'), null);
});

test('evidence plan: one entry per report however many ways it is found, and a link with no visible end is unresolved', () => {
  const type = { name: 'release EVIDENCE' };
  const plan = planEvidence({
    issueId: '100',
    links: [
      { type, outwardIssue: { id: '200', key: 'RCPT-4' } },
      { type, inwardIssue: { id: 200, key: 'RCPT-4' } },
      { type: { name: 'Blocks' }, outwardIssue: { id: '900', key: 'RCPT-9' } },
      { type, outwardIssue: { id: '201' } },
      null,
    ],
    evidenceText: 'rcpt-4 RCPT-5',
    extraRefs: [{ key: 'RCPT-4', via: 'history' }, { key: 'RCPT-6', via: 'history' }, null, {}],
  });
  assert.deepEqual(plan.items, [
    { id: '200', key: 'RCPT-4', unresolved: false, via: 'history' },
    { id: '201', key: null, unresolved: false, via: null },
    { id: null, key: 'RCPT-6', unresolved: false, via: 'history' },
    { id: null, key: 'RCPT-5', unresolved: false, via: 'RR Evidence Keys' },
  ]);
  assert.equal(plan.parseOk, true);

  const blind = (links) => planEvidence({ issueId: '100', links, evidenceText: null }).items;
  const unresolved = [{ id: null, key: null, unresolved: true, via: null }];
  assert.deepEqual(blind([{ type }]), unresolved, 'neither end returned');
  assert.deepEqual(blind([{ type, inwardIssue: { id: '100', key: 'RCPT-1' } }]), unresolved, 'only our own end returned');
  assert.deepEqual(blind([{ type, inwardIssue: { id: '100' }, outwardIssue: { id: 100 } }]), unresolved);
  assert.deepEqual(blind([{ type }, { type }]), [...unresolved, ...unresolved], 'each blind link counts');
  assert.deepEqual(blind([]), []);
});

test('a report read: 401, 403, 404 and an unresolved link are hidden; any other failure is unreadable; 200 is read', () => {
  const ref = { id: '200', key: 'RCPT-4', unresolved: false, via: 'history' };
  for (const status of [401, 403, 404]) {
    const hidden = reportFromFetch(ref, status, null);
    assert.deepEqual(
      [hidden.accessible, hidden.unresolved, hidden.id, hidden.key, hidden.via, hidden.httpStatus, hidden.buildRaw],
      [false, false, '200', 'RCPT-4', 'history', status, null],
    );
  }
  const blind = reportFromFetch({ id: null, key: null, unresolved: true }, 200, { id: '9', key: 'X-1', fields: {} });
  assert.deepEqual([blind.accessible, blind.unresolved, blind.id, blind.key, blind.via], [false, true, '9', 'X-1', null]);
  for (const [status, body] of [[500, null], [200, null], [0, null], [undefined, { id: '200' }], [302, { id: '200' }]]) {
    const failed = reportFromFetch(ref, status, body);
    assert.deepEqual(
      [failed.accessible, failed.unresolved, failed.id, failed.key, failed.httpStatus],
      [false, false, '200', 'RCPT-4', status || null],
      String(status),
    );
  }
  const read = reportFromFetch({ id: null, key: 'RCPT-4' }, 200, { id: 200, fields: { summary: 'S', updated: 'U', f: 'a91f', r: { value: 'Passed' } } });
  assert.deepEqual(
    [read.accessible, read.unresolved, read.id, read.key, read.summary, read.updated, read.httpStatus],
    [true, false, '200', 'RCPT-4', 'S', 'U', 200],
  );
  const filled = applyReportFields(read, { build: { id: 'f' }, result: { id: 'r' } });
  assert.deepEqual([filled.buildRaw, filled.resultRaw], ['a91f', 'Passed']);
  const hidden = reportFromFetch(ref, 404, null);
  assert.strictEqual(applyReportFields(hidden, { build: { id: 'f' }, result: { id: 'r' } }), hidden);
  assert.deepEqual(reportsFromResponses([ref, ref], [{ status: 200, body: { id: '200', key: 'RCPT-4', fields: {} } }], {}).map((item) => item.accessible), [true, false]);
});

// --- assemble.js / model.js / history.js -----------------------------------

test('only resolved custom fields with a well-formed id are requested from Jira', () => {
  const ids = issueFieldIds({
    build: { ok: true, id: 'customfield_10050' },
    result: { ok: false, id: 'customfield_10051' },
    evidence: { ok: true, id: 'summary,comment' },
  });
  assert.deepEqual(ids.slice(-1), ['customfield_10050']);
  assert.equal(ids.includes('customfield_10051'), false);
  assert.equal(ids.includes('summary,comment'), false);
});

test('a release that could not be read is Can\'t verify with no fields trusted', () => {
  const issue = { id: 100, key: 'RCPT-1', fields: { issuetype: { name: 'Release' }, summary: 'S', attachment: [{ id: '1' }] } };
  const cases = [
    [{ issue, storageError: true }, /^The receipt store could not be read/],
    [{ issue, readError: 'Custom reason.' }, /^Custom reason\.$/],
    [{ issue: null }, /^Jira could not be read/],
  ];
  for (const [args, detail] of cases) {
    const input = releaseInput(args);
    assert.match(input.readError, detail);
    assert.deepEqual([input.fields.build.ok, input.fields.result.ok, input.fields.evidence.ok], [false, false, false]);
    assert.deepEqual([input.reports, input.receipt, input.history], [[], null, []]);
    assert.equal(present(input).headline, HEADLINES.cantVerify);
  }
  assert.deepEqual(releaseInput({ issue, storageError: true }).release, { key: 'RCPT-1', id: '100', summary: '', buildRaw: null, fixVersions: [] });
  const good = releaseInput({ issue, fieldIndex: resolveFields([]) });
  assert.deepEqual([good.isRelease, good.readError, good.release.summary, good.release.attachments.length], [true, null, 'S', 1]);
  assert.strictEqual(releaseInput({ issue: { id: 1, key: 'X-1', fields: {} }, fieldIndex: resolveFields([]) }).isRelease, false);
});

test('small rules: release detection, storage keys, build normalising, time stamps', () => {
  assert.strictEqual(isReleaseIssue('release', []), true);
  assert.strictEqual(isReleaseIssue('Task', ['rr-release']), true);
  assert.strictEqual(isReleaseIssue('Task', ['other']), false);
  assert.notEqual(receiptStorageKey('100'), historyStorageKey('100'));
  assert.match(historyStorageKey('100'), /^rr\.history\./);
  assert.strictEqual(normalizeBuild('   '), null);
  assert.strictEqual(normalizeBuild(null), null);
  assert.equal(formatStamp(''), 'unknown time');
  assert.equal(formatStamp('not a date'), 'not a date');
  assert.match(formatStamp('2026-12-09T13:00:00.000Z'), /2026/);
});

test('change history: only evidence phrases count, entries are replayed oldest first', () => {
  const phrases = ['evidences', 'is evidenced by'];
  assert.strictEqual(parseLinkText('RCPT-4'), null);
  assert.strictEqual(parseLinkText('This work item '), null);
  const added = (key, id, created) => linkHistory(key, { id, created });
  const removed = (key, id, created) => ({ id, created, items: [{ field: 'Link', from: key, fromString: `This work item evidences ${key}`, to: null }] });
  // Out of order on purpose: the removal is newer than the add it follows in the list.
  assert.deepEqual(evidenceKeysFromHistory([removed('RCPH-2', '2', '2026-12-02T00:00:00.000+0000'), added('RCPH-2', '1', '2026-12-01T00:00:00.000+0000')], phrases), []);
  assert.deepEqual(evidenceKeysFromHistory([added('RCPH-2', '3', '2026-12-03T00:00:00.000+0000'), removed('RCPH-2', '2', '2026-12-02T00:00:00.000+0000')], phrases), ['RCPH-2']);
  // Same timestamp: the entry id decides.
  const at = '2026-12-01T00:00:00.000+0000';
  assert.deepEqual(evidenceKeysFromHistory([removed('RCPH-2', '11', at), added('RCPH-2', '9', at)], phrases), []);
  assert.deepEqual(evidenceKeysFromHistory([removed('RCPH-2', '9', at), added('RCPH-2', '11', at)], phrases), ['RCPH-2']);
  assert.deepEqual(evidenceKeysFromHistory([linkHistory('RCPT-9', { phrase: 'blocks' })], phrases), []);
});

// --- load.js: one release --------------------------------------------------

test('a hidden report is found on a later page of a long change history', async () => {
  const filler = Array.from({ length: 100 }, (_, index) => ({ id: String(index + 1), created: '2026-11-01T00:00:00.000+0000', items: [{ field: 'status' }] }));
  const pages = [filler, [linkHistory('RCPH-2', { id: '500' })]];
  const paged = (call) => {
    const match = call.path.match(/\/issue\/RCPT-1\/changelog\?startAt=(\d+)/);
    if (!match) return undefined;
    const page = Number(match[1]) / 100;
    return json({ values: pages[page] || [], isLast: page >= pages.length - 1 });
  };
  const issues = [releaseIssue('RCPT-1', { id: '100', reports: ['RCPT-4'] }), reportIssue('RCPT-4', { id: '200' }), reportIssue('RCPH-2', { hidden: true })];
  await world({ issues, fault: (call) => (appJira(call) ? json({}, 500) : paged(call)) }, async (forge) => {
    const shown = await panel('RCPT-1');
    assert.equal(shown.headline, HEADLINES.cantVerify);
    assert.equal((await done()).result, false);
    assert.equal(forge.calls.filter((call) => call.path.includes('/changelog?startAt=100')).length >= 1, true);
  });
  // Without the hidden link on page two the same release is Verified: paging itself costs nothing.
  await world({ issues, fault: (call) => (call.path.includes('/changelog') ? json({ values: call.path.includes('startAt=0&') ? filler : [], isLast: !call.path.includes('startAt=0&') }) : undefined) }, async () => {
    assert.equal((await panel('RCPT-1')).headline, HEADLINES.verified);
  });
});

test('a change history that never ends, or a page Jira refuses, is Can\'t verify', async () => {
  const endless = (call) => (call.path.includes('/changelog') ? json({ values: [{ id: '1', items: [] }], isLast: false }) : undefined);
  await world({ fault: endless }, async (forge) => {
    assert.equal((await panel('RCPT-1')).headline, HEADLINES.cantVerify);
    assert.equal((await done()).result, false);
    assert.equal(forge.calls.filter((call) => call.path.includes('/changelog')).length, 40, '20 pages for the panel, 20 for the gate, then stop');
  });
  await world({ fault: (call) => (call.path.includes('/changelog') ? json({}, 403) : undefined) }, async () => {
    assert.equal((await panel('RCPT-1')).headline, HEADLINES.cantVerify);
  });
  await world({ fault: (call) => (call.path.includes('/issueLinkType') ? json({}, 500) : undefined), changelogs: { 'RCPT-1': [linkHistory('RCPH-2')] }, issues: hiddenWorld() }, async () => {
    assert.notEqual((await panel('RCPT-1')).tone, 'success');
  });
});

test('the app\'s own view of the links is best effort: a failure blocks nothing, a success can reveal a hidden report', async () => {
  await world({ fault: (call) => (appJira(call) ? json({}, 500) : undefined) }, async () => {
    assert.equal((await panel('RCPT-1')).headline, HEADLINES.verified);
  });
  await world({ fault: (call) => { if (appJira(call)) throw new Error('ECONNRESET'); return undefined; } }, async () => {
    assert.equal((await panel('RCPT-1')).headline, HEADLINES.verified);
  });
  await world({ issues: hiddenWorld() }, async () => {
    const shown = await panel('RCPT-1');
    assert.equal(shown.headline, HEADLINES.cantVerify);
    assert.match(shown.detail, /RCPH-2/);
  });
});

test('a failed field catalog, a failed report read or a ticket that is not a release are handled, never green by accident', async () => {
  await world({ fault: (call) => (call.path.startsWith('/rest/api/3/field') ? json({}, 500) : undefined) }, async (forge) => {
    assert.equal((await panel('RCPT-1')).headline, HEADLINES.cantVerify);
    assert.equal((await done()).result, false);
    assert.equal(forge.calls.some((call) => /\/issue\/RCPT-1(\?|$)/.test(call.path)), false, 'nothing else is read once the catalog fails');
  });
  await world({ fault: (call) => (/\/issue\/RCPT-4\?/.test(call.path) ? json({}, 500) : undefined) }, async () => {
    const shown = await panel('RCPT-1');
    assert.notEqual(shown.tone, 'success');
    assert.equal((await done()).result, false);
  });
  const store = new Map();
  await world({ issues: [reportIssue('RCPT-4', { id: '200' })], store }, async (forge) => {
    assert.equal((await panel('RCPT-4')).headline, HEADLINES.notRelease);
    assert.equal(forge.calls.some((call) => call.type === 'kvs'), false, 'no receipt is looked up for a ticket that is not a release');
  });
});

test('the seal records who sealed, falling back to the account id when Jira will not say', async () => {
  await world({}, async (forge) => {
    assert.equal((await seal('RCPT-1')).ok, true);
    const stored = [...forge.store.values()].find((value) => value?.verifierAccountId);
    assert.deepEqual([stored.verifierAccountId, stored.verifierDisplayName, stored.packageDigest ?? null], ['acc-1', 'Rae Releaser', null]);
  });
  await world({ fault: (call) => (call.path.includes('/myself') ? json({}, 500) : undefined) }, async (forge) => {
    assert.equal((await seal('RCPT-1')).ok, true);
    const stored = [...forge.store.values()].find((value) => value?.verifierAccountId);
    assert.deepEqual([stored.verifierAccountId, stored.verifierDisplayName], ['acc-1', 'acc-1']);
  });
  // Forge gave no principal: Jira's answer to "who am I" is used.
  await world({}, async (forge) => {
    assert.equal((await seal('RCPT-1', null)).ok, true);
    const stored = [...forge.store.values()].find((value) => value?.verifierAccountId);
    assert.deepEqual([stored.verifierAccountId, stored.verifierDisplayName], ['acc-1', 'Rae Releaser']);
  });
  await world({ fault: (call) => (call.path.includes('/myself') ? json({}, 500) : undefined) }, async (forge) => {
    assert.equal((await seal('RCPT-1', null)).ok, true);
    const stored = [...forge.store.values()].find((value) => value?.verifierAccountId);
    assert.deepEqual([stored.verifierAccountId, stored.verifierDisplayName], ['unknown', 'Unknown user']);
  });
});

// --- load.js: project page --------------------------------------------------

test('project page: a list Jira cut short is marked incomplete', async () => {
  const cut = (extra) => (call) => (call.path.includes('/search/jql') ? json({ issues: [], ...extra }) : undefined);
  const complete = async (extra) => world({ fault: cut(extra) }, async () => (await projectPage()).complete);
  assert.strictEqual(await complete({ isLast: true }), true);
  assert.strictEqual(await complete({}), true);
  assert.strictEqual(await complete({ isLast: false }), false);
  assert.strictEqual(await complete({ isLast: true, nextPageToken: 'abc' }), false);
  assert.strictEqual(await complete({ isLast: false, nextPageToken: 'abc' }), false);
  await world({ fault: (call) => (call.path.startsWith('/rest/api/3/field') ? json({}, 500) : undefined) }, async () => {
    const page = await projectPage();
    assert.deepEqual([page.error, page.groups, page.complete], ["Can't verify. Jira fields could not be read.", [], false]);
  });
});

test('project page: a bulk read that cannot be trusted falls back to each release\'s own read', async () => {
  const emptyLinks = (keys) => keys.map((key) => ({ key, fields: { issuelinks: [] } }));
  const untrusted = {
    'issue errors reported': (keys) => ({ issues: emptyLinks(keys), issueErrors: [{ issueIdsOrKeys: ['X-1'] }] }),
    'an issue missing': (keys) => ({ issues: emptyLinks(keys).slice(1) }),
    'an issue without its link list': (keys) => ({ issues: keys.map((key) => ({ key, fields: {} })) }),
    'an issue without a key': (keys) => ({ issues: keys.map(() => ({ fields: { issuelinks: [] } })) }),
  };
  for (const [name, body] of Object.entries(untrusted)) {
    await world({
      issues: hiddenWorld(),
      fault: (call) => (call.path.includes('/bulkfetch') ? json(body(['RCPT-1'])) : undefined),
    }, async (forge) => {
      const row = rowsOf(await projectPage())['RCPT-1'];
      assert.equal(row.headline, HEADLINES.cantVerify, name);
      assert.equal(forge.calls.some((call) => call.provider === 'app' && call.path.includes('/issue/RCPT-1?fields=issuelinks')), true, name);
    });
  }
  // A bulk read that can be trusted is used, and the single read is not made.
  await world({ issues: hiddenWorld() }, async (forge) => {
    assert.equal(rowsOf(await projectPage())['RCPT-1'].headline, HEADLINES.cantVerify);
    assert.equal(forge.calls.some((call) => call.path.includes('/issue/RCPT-1?fields=issuelinks')), false);
    assert.equal(forge.calls.filter((call) => call.path.includes('/bulkfetch')).length, 1);
    assert.equal(forge.calls.filter((call) => call.path.includes('/issueLinkType')).length, 1, 'link types are read once for the page');
  });
  // No releases: no bulk read at all.
  await world({ issues: [reportIssue('RCPT-4')] }, async (forge) => {
    assert.deepEqual((await projectPage()).groups, []);
    assert.equal(forge.calls.some((call) => call.path.includes('/bulkfetch')), false);
  });
});

test('project page: more than 100 releases are read in chunks of 100', async () => {
  const keys = Array.from({ length: 101 }, (_, index) => `RCPT-${index + 10}`);
  const issues = [reportIssue('RCPT-4'), ...keys.map((key) => releaseIssue(key, { reports: ['RCPT-4'] }))];
  await world({ issues }, async (forge) => {
    const page = await projectPage();
    assert.equal(Object.keys(rowsOf(page)).length, 101);
    assert.equal(forge.calls.filter((call) => call.path.includes('/bulkfetch')).length, 2);
    assert.equal(forge.calls.some((call) => call.path.includes('?fields=issuelinks')), false);
  });
});

test('project page: a row gives a reason unless it is verified with an intact receipt', async () => {
  const issues = [
    ...demoWorld(),
    releaseIssue('RCPT-2', { reports: ['RCPT-4'] }),
    releaseIssue('RCPT-3', { reports: ['RCPT-5'] }),
    reportIssue('RCPT-5', { result: 'Failed' }),
  ];
  await world({ issues }, async () => {
    assert.equal((await seal('RCPT-1')).ok, true);
    const rows = rowsOf(await projectPage());
    assert.deepEqual([rows['RCPT-1'].headline, rows['RCPT-1'].receiptState, rows['RCPT-1'].reason], [HEADLINES.verified, 'intact', '']);
    assert.deepEqual([rows['RCPT-2'].headline, rows['RCPT-2'].receiptState], [HEADLINES.verified, 'none']);
    assert.notEqual(rows['RCPT-2'].reason, '');
    assert.equal(rows['RCPT-3'].headline, HEADLINES.failed);
    assert.notEqual(rows['RCPT-3'].reason, '');
    assert.equal(rows['RCPT-1'].urlPath, '/browse/RCPT-1');
  });
  // The receipt store failing for one row is Can't verify for that row.
  await world({ issues, fault: (call) => { if (call.type === 'kvs') throw new Error('store down'); return undefined; } }, async () => {
    const rows = rowsOf(await projectPage());
    for (const row of Object.values(rows)) {
      assert.equal(row.headline, HEADLINES.cantVerify);
      assert.notEqual(row.tone, 'success');
    }
  });
});

test('a receipt store outage is named as such, on the panel and at the gate', async () => {
  await world({ fault: (call) => (call.type === 'kvs' ? json({ code: 'INTERNAL', message: 'down' }, 500) : undefined) }, async () => {
    const shown = await panel('RCPT-1');
    assert.deepEqual([shown.headline, shown.detail, shown.canSeal], [HEADLINES.cantVerify, 'The receipt store could not be read, so this release cannot be verified.', false]);
    const gate = await done();
    assert.equal(gate.result, false);
    assert.match(gate.errorMessage, /receipt store could not be read/);
  });
  await world({ fault: (call) => (/\/issue\/RCPT-1\?/.test(call.path) && call.provider !== 'app' ? json({}, 500) : undefined) }, async () => {
    assert.equal((await panel('RCPT-1')).detail, 'Jira could not be read, so this release cannot be verified.');
  });
});
