import assert from 'node:assert/strict';
import test from 'node:test';
import { HEADLINES } from '../src/model.js';
import { gateDecision, present } from '../src/present.js';
import { buildFingerprint } from '../src/receipt.js';
import { expectNotGreen, releaseInput, report } from './helpers.js';

test('case 1: a green report for a different build is not verified', () => {
  const presented = present(releaseInput({
    reports: [report({ buildRaw: '7b42', resultRaw: 'Passed' })],
  }));
  assert.equal(presented.headline, HEADLINES.differentBuild);
  assert.equal(presented.tone, 'danger');
  assert.match(presented.detail, /a91f/);
  assert.match(presented.detail, /7b42/);
  assert.match(presented.reports[0].comparison, /a91f/);
  assert.match(presented.reports[0].comparison, /7b42/);
  assert.match(presented.reports[0].comparison, /Passed/);
  assert.equal(presented.reports[0].urlPath, '/browse/RCPT-4');
  expectNotGreen(assert, presented);
  assert.equal(gateDecision(presented).result, false);
});

test('case 2: a report that covers a91f and passed is verified, and the gate still wants a receipt', () => {
  const presented = present(releaseInput({
    reports: [report({
      key: 'RCPT-5',
      id: '201',
      buildRaw: 'a91f',
      resultRaw: 'Passed',
      summary: 'Test report for checkout service build a91f',
    })],
  }));
  assert.equal(presented.headline, HEADLINES.verified);
  assert.equal(presented.tone, 'success');
  assert.equal(presented.appearance, 'success');
  assert.equal(presented.canSeal, true);
  assert.equal(presented.receiptState, 'none');
  assert.match(presented.reports[0].comparison, /RCPT-1 is "a91f"/);
  assert.match(presented.reports[0].comparison, /RCPT-5 is "a91f"/);
  const gate = gateDecision(presented);
  assert.equal(gate.result, false);
  assert.match(gate.errorMessage, /no receipt has been sealed/i);
});

test('case 3: a report the user cannot read is never green', () => {
  const presented = present(releaseInput({
    release: {
      id: '300',
      key: 'RCPT-8',
      summary: 'Release billing service',
      buildRaw: 'a91f',
      fixVersions: ['billing-2.0.0'],
    },
    reports: [report({
      id: '301',
      key: 'RCPT-9',
      accessible: false,
      buildRaw: null,
      resultRaw: null,
      updated: null,
      httpStatus: 404,
    })],
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  assert.equal(presented.appearance, 'warning');
  assert.match(presented.detail, /not visible/i);
  assert.match(presented.reports[0].comparison, /did not return it/);
  expectNotGreen(assert, presented);
  assert.equal(gateDecision(presented).result, false);
});

test('an unresolved evidence link is not a pass', () => {
  const presented = present(releaseInput({
    reports: [report({
      id: null,
      key: null,
      unresolved: true,
      accessible: false,
      buildRaw: null,
      resultRaw: null,
    })],
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  expectNotGreen(assert, presented);
});

test('a hidden report blocks a covering pass', () => {
  const presented = present(releaseInput({
    reports: [
      report({ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed' }),
      report({
        id: '301',
        key: 'RCPT-9',
        accessible: false,
        buildRaw: null,
        resultRaw: null,
      }),
    ],
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  expectNotGreen(assert, presented);
});

test('no linked report', () => {
  const presented = present(releaseInput({ reports: [] }));
  assert.equal(presented.headline, HEADLINES.noReport);
  expectNotGreen(assert, presented);
});

test('a failed report on this build', () => {
  const presented = present(releaseInput({
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Failed', key: 'RCPT-6' })],
  }));
  assert.equal(presented.headline, HEADLINES.failed);
  assert.match(presented.detail, /Failed|failed/);
  expectNotGreen(assert, presented);
});

test('a missing release build is not verified', () => {
  const presented = present(releaseInput({
    release: {
      id: '100',
      key: 'RCPT-1',
      summary: 'Release profile service',
      buildRaw: '   ',
      fixVersions: [],
    },
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
  }));
  assert.equal(presented.headline, HEADLINES.missingBuild);
  expectNotGreen(assert, presented);
});

test('a report missing its build or result is ambiguous', () => {
  const missingBuild = present(releaseInput({
    reports: [report({ buildRaw: '', resultRaw: 'Passed' })],
  }));
  const missingResult = present(releaseInput({
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Skipped' })],
  }));
  assert.equal(missingBuild.headline, HEADLINES.cantVerify);
  assert.equal(missingResult.headline, HEADLINES.cantVerify);
  expectNotGreen(assert, missingBuild);
  expectNotGreen(assert, missingResult);
});

test('pass and fail on the same build disagree', () => {
  const presented = present(releaseInput({
    reports: [
      report({ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed' }),
      report({ id: '202', key: 'RCPT-6', buildRaw: 'a91f', resultRaw: 'Failed' }),
    ],
  }));
  assert.equal(presented.headline, HEADLINES.disagree);
  assert.match(presented.detail, /RCPT-5/);
  assert.match(presented.detail, /RCPT-6/);
  expectNotGreen(assert, presented);
});

test('a covering pass does not override a report for another build', () => {
  const presented = present(releaseInput({
    reports: [
      report({ id: '200', key: 'RCPT-4', buildRaw: '7b42', resultRaw: 'Passed' }),
      report({ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed' }),
    ],
  }));
  assert.equal(presented.headline, HEADLINES.disagree);
  expectNotGreen(assert, presented);
});

test('several reports that all cover other builds stay on the different-build verdict', () => {
  const presented = present(releaseInput({
    reports: [
      report({ id: '200', key: 'RCPT-4', buildRaw: '7b42', resultRaw: 'Passed' }),
      report({ id: '203', key: 'RCPT-7', buildRaw: 'c0ff', resultRaw: 'Failed' }),
    ],
  }));
  assert.equal(presented.headline, HEADLINES.differentBuild);
  assert.match(presented.detail, /7b42/);
  assert.match(presented.detail, /c0ff/);
});

test('build ids match with different case and surrounding space', () => {
  const presented = present(releaseInput({
    release: {
      id: '100',
      key: 'RCPT-1',
      summary: 'Release checkout service',
      buildRaw: '  A91F ',
      fixVersions: [],
    },
    reports: [report({ buildRaw: 'a91f', resultRaw: ' passed ' })],
  }));
  assert.equal(presented.headline, HEADLINES.verified);
});

test('duplicate build fields cannot verify', () => {
  const presented = present(releaseInput({
    fields: {
      build: { ok: false, reason: 'ambiguous', name: 'RR Build ID', count: 2 },
      result: { ok: true, id: 'customfield_10051', name: 'RR Test Result' },
      evidence: { ok: true, id: 'customfield_10052', name: 'RR Evidence Keys' },
    },
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  expectNotGreen(assert, presented);
});

test('a missing evidence index blocks an otherwise clean pass', () => {
  const presented = present(releaseInput({
    fields: {
      build: { ok: true, id: 'customfield_10050', name: 'RR Build ID' },
      result: { ok: true, id: 'customfield_10051', name: 'RR Test Result' },
      evidence: { ok: false, reason: 'missing', name: 'RR Evidence Keys' },
    },
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  expectNotGreen(assert, presented);
});

test('a missing evidence index still reports a different build', () => {
  const presented = present(releaseInput({
    fields: {
      build: { ok: true, id: 'customfield_10050', name: 'RR Build ID' },
      result: { ok: true, id: 'customfield_10051', name: 'RR Test Result' },
      evidence: { ok: false, reason: 'missing', name: 'RR Evidence Keys' },
    },
    reports: [report({ buildRaw: '7b42', resultRaw: 'Passed' })],
  }));
  assert.equal(presented.headline, HEADLINES.differentBuild);
});

test('an invalid evidence key is ambiguous', () => {
  const presented = present(releaseInput({
    evidenceParse: { ok: false, invalid: ['build-a91f'], keys: [] },
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  assert.match(presented.detail, /build-a91f/);
});

test('a Jira read failure is not a pass', () => {
  const presented = present(releaseInput({ readError: 'down' }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  expectNotGreen(assert, presented);
  assert.match(gateDecision(presented).errorMessage, /blocked/i);
});

test('issues that are not releases are left to their own workflow', () => {
  const presented = present({ isRelease: false, release: { key: 'RCPT-2' } });
  assert.equal(presented.headline, HEADLINES.notRelease);
  assert.equal(presented.tone, 'information');
  assert.equal(gateDecision(presented).result, true);
});

test('sealing then editing the result breaks the receipt and blocks the transition', () => {
  const reports = [report({
    id: '201',
    key: 'RCPT-5',
    buildRaw: 'a91f',
    resultRaw: 'Passed',
    updated: '2026-12-09T12:00:00.000+0000',
  })];
  const fingerprint = buildFingerprint({
    release: { id: '100', key: 'RCPT-1', buildRaw: 'a91f' },
    reports,
    verifier: { accountId: 'acct-1', displayName: 'Ada Lovelace' },
    sealedAt: '2026-12-09T12:05:00.000Z',
  });
  const intact = present(releaseInput({ reports, receipt: fingerprint, history: [{
    sealedAt: fingerprint.sealedAt,
    verifierDisplayName: 'Ada Lovelace',
    buildRaw: 'a91f',
    reports: [{ key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: reports[0].updated }],
  }] }));
  assert.equal(intact.headline, HEADLINES.verified);
  assert.equal(intact.receiptState, 'intact');
  assert.equal(intact.canSeal, false);
  assert.equal(gateDecision(intact).result, true);
  assert.match(intact.history[0].summary, /RCPT-5 Passed on a91f/);
  assert.match(intact.receipt.verifierDisplayName, /Ada Lovelace/);

  const broken = present(releaseInput({
    reports: [report({
      id: '201',
      key: 'RCPT-5',
      buildRaw: 'a91f',
      resultRaw: 'Failed',
      updated: '2026-12-09T12:30:00.000+0000',
    })],
    receipt: fingerprint,
  }));
  assert.equal(broken.headline, HEADLINES.receiptBroken);
  assert.equal(broken.tone, 'danger');
  assert.equal(broken.canSeal, false);
  assert.ok(broken.changes.some((change) => /RR Test Result on RCPT-5 changed from Passed to Failed/.test(change.text)));
  assert.ok(broken.changes.some((change) => /was updated/.test(change.text)));
  const gate = gateDecision(broken);
  assert.equal(gate.result, false);
  assert.match(gate.errorMessage, /Receipt broken/);
});

test('a comment that only changes the updated time breaks an otherwise passing receipt', () => {
  const original = [report({ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-09T12:00:00.000+0000' })];
  const fingerprint = buildFingerprint({
    release: { id: '100', key: 'RCPT-1', buildRaw: 'a91f' },
    reports: original,
    verifier: { accountId: 'acct-1', displayName: 'Ada Lovelace' },
    sealedAt: '2026-12-09T12:05:00.000Z',
  });
  const broken = present(releaseInput({
    reports: [report({ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-09T12:40:00.000+0000' })],
    receipt: fingerprint,
  }));
  assert.equal(broken.headline, HEADLINES.receiptBroken);
  assert.equal(broken.canSeal, true);
  assert.equal(broken.liveCode, 'verified');
  assert.equal(gateDecision(broken).result, false);
});

test('relinking or changing the build breaks the receipt', () => {
  const fingerprint = buildFingerprint({
    release: { id: '100', key: 'RCPT-1', buildRaw: 'a91f' },
    reports: [report({ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed' })],
    verifier: { accountId: 'acct-1', displayName: 'Ada Lovelace' },
    sealedAt: '2026-12-09T12:05:00.000Z',
  });
  const relinked = present(releaseInput({
    reports: [report({ id: '204', key: 'RCPT-11', buildRaw: 'a91f', resultRaw: 'Passed' })],
    receipt: fingerprint,
  }));
  assert.equal(relinked.headline, HEADLINES.receiptBroken);
  assert.ok(relinked.changes.some((change) => /no longer linked/.test(change.text)));
  assert.ok(relinked.changes.some((change) => /was linked after/.test(change.text)));

  const otherBuild = present(releaseInput({
    reports: [report({ id: '201', key: 'RCPT-5', buildRaw: '7b42', resultRaw: 'Passed', updated: '2026-12-09T12:00:00.000+0000' })],
    receipt: fingerprint,
  }));
  assert.equal(otherBuild.headline, HEADLINES.receiptBroken);
  assert.ok(otherBuild.changes.some((change) => /RR Build ID on RCPT-5 changed from a91f to 7b42/.test(change.text)));
});

test('a sealed receipt cannot be confirmed when the report becomes unreadable', () => {
  const fingerprint = buildFingerprint({
    release: { id: '100', key: 'RCPT-1', buildRaw: 'a91f' },
    reports: [report({ id: '201', key: 'RCPT-5', buildRaw: 'a91f', resultRaw: 'Passed' })],
    verifier: { accountId: 'acct-1', displayName: 'Ada Lovelace' },
    sealedAt: '2026-12-09T12:05:00.000Z',
  });
  const presented = present(releaseInput({
    reports: [report({ id: '201', key: 'RCPT-5', accessible: false, buildRaw: null, resultRaw: null })],
    receipt: fingerprint,
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  assert.equal(presented.receiptState, 'unconfirmable');
  expectNotGreen(assert, presented);
});

test('a malformed receipt is not treated as no receipt', () => {
  const presented = present(releaseInput({
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
    receipt: { version: 99 },
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  expectNotGreen(assert, presented);
});

test('the broken-receipt gate flag leads with Receipt broken and the changed report, without repeats', () => {
  const sealed = [report({ id: '201', key: 'RCPT-8', buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-10T08:32:20.494+0000' })];
  const fingerprint = buildFingerprint({
    release: { id: '100', key: 'RCPT-15', buildRaw: 'a91f' },
    reports: sealed,
    verifier: { accountId: 'acct-1', displayName: 'Ada Lovelace' },
    sealedAt: '2026-12-10T08:32:30.000Z',
  });
  const broken = present(releaseInput({
    reports: [report({ id: '201', key: 'RCPT-8', buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-10T10:33:16.783+0000' })],
    receipt: fingerprint,
  }));
  assert.equal(broken.receiptState, 'broken');
  const gate = gateDecision(broken);
  assert.equal(gate.result, false);
  assert.equal(
    gate.errorMessage,
    'Release Receipt blocked this transition. Receipt broken: RCPT-8 was updated at 2026-12-10 10:33:16.783 UTC (when sealed: 2026-12-10 08:32:20.494 UTC).',
  );
  // The panel keeps the full What changed sentence and gives the re-seal advice once.
  assert.equal(
    broken.changes[0].text,
    'RCPT-8 was updated at 2026-12-10 10:33:16.783 UTC. When the receipt was sealed it had last been updated at 2026-12-10 08:32:20.494 UTC.',
  );
  assert.equal(broken.detail, 'The sealed receipt no longer matches the evidence. If you accept the evidence as it stands now, seal a new receipt.');
  assert.equal(broken.note, null);
});

test('a broken receipt whose evidence no longer verifies names the live check in the gate flag', () => {
  const sealed = [report({ id: '201', key: 'RCPT-8', buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-10T08:32:20.494+0000' })];
  const fingerprint = buildFingerprint({
    release: { id: '100', key: 'RCPT-15', buildRaw: 'a91f' },
    reports: sealed,
    verifier: { accountId: 'acct-1', displayName: 'Ada Lovelace' },
    sealedAt: '2026-12-10T08:32:30.000Z',
  });
  const broken = present(releaseInput({
    reports: [report({ id: '201', key: 'RCPT-8', buildRaw: 'a91f', resultRaw: 'Failed', updated: '2026-12-10T10:33:16.783+0000' })],
    receipt: fingerprint,
  }));
  assert.equal(broken.receiptState, 'broken');
  assert.equal(broken.canSeal, false);
  const gate = gateDecision(broken);
  assert.equal(gate.result, false);
  assert.match(gate.errorMessage, /^Release Receipt blocked this transition\. Receipt broken: RR Test Result on RCPT-8 changed from Passed to Failed\. RCPT-8 was updated at /);
  assert.match(gate.errorMessage, /\(when sealed: 2026-12-10 08:32:20\.494 UTC\)\.$/);
});
