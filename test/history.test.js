import assert from 'node:assert/strict';
import test from 'node:test';
import { HEADLINES } from '../src/model.js';
import { planFromIssue, releaseInput, reportsFromResponses } from '../src/assemble.js';
import { resolveFields } from '../src/evidence.js';
import { evidenceKeysFromHistory, evidencePhrases, parseLinkText } from '../src/history.js';
import { present } from '../src/present.js';

const catalog = [
  { id: 'customfield_10050', name: 'RR Build ID' },
  { id: 'customfield_10051', name: 'RR Test Result' },
  { id: 'customfield_10052', name: 'RR Evidence Keys' },
];
const linkTypes = [
  { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
  { name: 'Release evidence', inward: 'is evidenced by', outward: 'evidences' },
];
const phrases = evidencePhrases(linkTypes);

const add = (created, text, id = '1') => ({ id, created, items: [{ field: 'Link', from: null, fromString: null, to: text.split(' ').pop(), toString: text }] });
const remove = (created, text, id = '2') => ({ id, created, items: [{ field: 'Link', from: text.split(' ').pop(), fromString: text, to: null, toString: null }] });

test('link text is read as a phrase and an issue key', () => {
  assert.deepEqual(parseLinkText('This work item evidences RCPH-2'), { phrase: 'evidences', key: 'RCPH-2' });
  assert.deepEqual(parseLinkText('This issue is evidenced by rcph-2'), { phrase: 'is evidenced by', key: 'RCPH-2' });
  assert.equal(parseLinkText('Something else'), null);
  assert.equal(parseLinkText('This work item evidences nothing'), null);
});

test('only the Release evidence phrases count, and a missing link type list counts everything', () => {
  assert.deepEqual(phrases, ['is evidenced by', 'evidences']);
  assert.equal(evidencePhrases([{ name: 'Blocks', inward: 'x', outward: 'y' }]), null);
  const histories = [add('2026-12-10T10:00:00.000+0000', 'This work item blocks RCPH-3')];
  assert.deepEqual(evidenceKeysFromHistory(histories, phrases), []);
  assert.deepEqual(evidenceKeysFromHistory(histories, null), ['RCPH-3']);
});

test('the change history finds a link Jira hides, and forgets it once it is removed', () => {
  const added = add('2026-12-10T10:00:00.000+0000', 'This work item evidences RCPH-2', '10');
  assert.deepEqual(evidenceKeysFromHistory([added], phrases), ['RCPH-2']);
  const removed = remove('2026-12-10T11:00:00.000+0000', 'This work item evidences RCPH-2', '11');
  assert.deepEqual(evidenceKeysFromHistory([removed, added], phrases), []);
  const readded = add('2026-12-10T12:00:00.000+0000', 'This work item evidences RCPH-2', '12');
  assert.deepEqual(evidenceKeysFromHistory([readded, removed, added], phrases), ['RCPH-2']);
});

function releaseWithVisiblePassingReport() {
  return {
    id: '100',
    key: 'RCPT-16',
    fields: {
      summary: 'Release shipping service',
      issuetype: { name: 'Task' },
      labels: ['rr-release'],
      customfield_10050: 'a91f',
      customfield_10052: null,
      fixVersions: [],
      issuelinks: [{ type: { name: 'Release evidence' }, outwardIssue: { id: '201', key: 'RCPT-14' } }],
    },
  };
}
const passing = {
  status: 200,
  body: {
    id: '201',
    key: 'RCPT-14',
    fields: { summary: 'ok', customfield_10050: 'a91f', customfield_10051: { value: 'Passed' }, updated: '2026-12-10T10:00:00.000+0000' },
  },
};

test('a passing visible report plus a hidden report found in the change history is Can\'t verify', () => {
  const issue = releaseWithVisiblePassingReport();
  const fieldIndex = resolveFields(catalog);
  const extraRefs = [{ key: 'RCPH-2', via: "the release's change history" }];

  // What the viewer's own link list gives: green. This is the bug.
  const blind = planFromIssue(issue, fieldIndex);
  assert.equal(blind.items.length, 1);

  const planned = planFromIssue(issue, fieldIndex, extraRefs);
  assert.deepEqual(planned.items.map((item) => item.key), ['RCPT-14', 'RCPH-2']);
  const reports = reportsFromResponses(planned.items, [passing, { status: 404, body: null }], fieldIndex);
  const presented = present(releaseInput({ issue, fieldIndex, reports, extraRefs }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  assert.equal(presented.canSeal, false);
  assert.notEqual(presented.tone, 'success');
  assert.match(presented.detail, /RCPH-2 \(found in the release's change history\)/);
});

test('with the hidden link gone, the same release is Verified again', () => {
  const issue = releaseWithVisiblePassingReport();
  const fieldIndex = resolveFields(catalog);
  const planned = planFromIssue(issue, fieldIndex, []);
  const reports = reportsFromResponses(planned.items, [passing], fieldIndex);
  assert.equal(present(releaseInput({ issue, fieldIndex, reports })).headline, HEADLINES.verified);
});

test('a hidden key already listed in RR Evidence Keys is not counted twice', () => {
  const issue = releaseWithVisiblePassingReport();
  issue.fields.customfield_10052 = 'RCPH-2';
  const fieldIndex = resolveFields(catalog);
  const planned = planFromIssue(issue, fieldIndex, [{ key: 'RCPH-2', via: "the release's change history" }]);
  assert.deepEqual(planned.items.map((item) => item.key), ['RCPT-14', 'RCPH-2']);
});

test('a change history that cannot be read in full is Can\'t verify, never green', () => {
  const issue = releaseWithVisiblePassingReport();
  const fieldIndex = resolveFields(catalog);
  const planned = planFromIssue(issue, fieldIndex, []);
  const reports = reportsFromResponses(planned.items, [passing], fieldIndex);
  const presented = present(releaseInput({
    issue,
    fieldIndex,
    reports,
    historyError: "The release's change history could not be read in full, so a linked report that Jira hides from you cannot be ruled out. This release is not verified.",
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  assert.equal(presented.canSeal, false);
  assert.match(presented.detail, /change history could not be read/);
});

test('a sealed receipt does not let a later hidden report through the gate', async () => {
  const { buildFingerprint } = await import('../src/receipt.js');
  const { gateDecision } = await import('../src/present.js');
  const issue = releaseWithVisiblePassingReport();
  const fieldIndex = resolveFields(catalog);
  const sealed = buildFingerprint({
    release: { id: '100', key: 'RCPT-16', buildRaw: 'a91f' },
    reports: [{ id: '201', key: 'RCPT-14', buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-10T10:00:00.000+0000' }],
    verifier: { accountId: 'acct-1', displayName: 'Ada Lovelace' },
    sealedAt: '2026-12-10T10:05:00.000Z',
  });
  const intact = present(releaseInput({
    issue,
    fieldIndex,
    reports: reportsFromResponses(planFromIssue(issue, fieldIndex).items, [passing], fieldIndex),
    receipt: sealed,
  }));
  assert.equal(gateDecision(intact).result, true);

  const extraRefs = [{ key: 'RCPH-2', via: "the release's change history" }];
  const planned = planFromIssue(issue, fieldIndex, extraRefs);
  const reports = reportsFromResponses(planned.items, [passing, { status: 404, body: null }], fieldIndex);
  const later = present(releaseInput({ issue, fieldIndex, reports, receipt: sealed, extraRefs }));
  assert.equal(later.headline, HEADLINES.cantVerify);
  const decision = gateDecision(later);
  assert.equal(decision.result, false);
  assert.match(decision.errorMessage, /RCPH-2/);
});

test('a removed link whose entry has no toString field at all is still a removal', () => {
  // Real Jira sends "toString": null. If the field is absent, the inherited
  // Object.prototype.toString must not be mistaken for link text.
  const bareRemoval = { id: '2', created: '2026-12-02T00:00:00.000+0000', items: [{ field: 'Link', from: 'RCPH-2', fromString: 'This work item evidences RCPH-2' }] };
  const added = { id: '1', created: '2026-12-01T00:00:00.000+0000', items: [{ field: 'Link', to: 'RCPH-2', toString: 'This work item evidences RCPH-2' }] };
  assert.deepEqual(evidenceKeysFromHistory([added, bareRemoval], ['evidences', 'is evidenced by']), []);
});
