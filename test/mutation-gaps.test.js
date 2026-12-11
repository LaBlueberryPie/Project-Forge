/**
 * Tests written against the survivors of `npm run mutation`: places where a
 * one-token change to the source (a flipped comparison, a dropped guard, a
 * `false` turned `true`) used to leave every test green. Each test names the
 * rule it pins, not the mutant.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { gateDecision, present } from '../src/present.js';
import {
  buildFingerprint, compareReceipt, dropsSealedPackageBinding, isWellFormedReceipt, sealedPackageDigest,
} from '../src/receipt.js';
import {
  PACKAGE_UNREADABLE, assessPackageBytes, evaluateStatement, interpretAttachmentDownload,
  interpretAttestationDownload, packageBindingVerdict, sha256Hex, verifyPackageQa,
} from '../src/package-binding.js';
import { buildSignerPolicy, QA_PREDICATE_TYPE, SLSA_PROVENANCE_TYPE } from '../src/trust/policy.js';
import { HEADLINES } from '../src/model.js';
import { decideLive, classifyReport } from '../src/verdict.js';
import { run } from '../src/validator.js';
import { releaseInput, report } from './helpers.js';

const passing = [report({ buildRaw: 'a91f', resultRaw: 'Passed' })];
const verifier = { accountId: 'acc-1', displayName: 'Rae Releaser' };
const seal = (reports = passing, packageDigest = null) => buildFingerprint({
  release: releaseInput().release, reports, verifier, sealedAt: '2026-12-09T13:00:00.000Z', packageDigest,
});

// --- validator -------------------------------------------------------------

test('gate: a work item key that cannot even be read as text blocks the transition', async () => {
  const hostile = { toString() { throw new Error('boom'); } };
  const decision = await run({ issue: { key: hostile }, user: { accountId: 'acc-1' } });
  assert.strictEqual(decision.result, false);
  assert.match(decision.errorMessage, /Can't verify\./);
});

// --- receipt shape ---------------------------------------------------------

test('a stored receipt is well formed only with version 1, an issue id, reports with ids and a string digest', () => {
  const good = seal();
  assert.strictEqual(isWellFormedReceipt(good), true);
  assert.strictEqual(isWellFormedReceipt(seal(passing, sha256Hex(Buffer.from('p')))), true);
  const bad = [
    null, undefined, {},
    { ...good, version: 2 },
    { ...good, version: undefined },
    { ...good, releaseIssueId: '' },
    { ...good, reports: 'none' },
    { ...good, reports: [null] },
    { ...good, reports: [{ key: 'RCPT-4' }] },
    { ...good, packageDigest: { sha256: 'x' } },
    { ...good, packageDigest: 7 },
  ];
  for (const receipt of bad) assert.strictEqual(isWellFormedReceipt(receipt), false, JSON.stringify(receipt));
});

test('a malformed stored receipt is never shown as an intact receipt', () => {
  for (const receipt of [{ ...seal(), version: 2 }, { ...seal(), reports: 'none' }, { ...seal(), packageDigest: 7 }]) {
    const presented = present(releaseInput({ reports: passing, receipt }));
    assert.notEqual(presented.receiptState, 'intact');
    assert.equal(gateDecision(presented).result, false);
  }
});

test('sealed package digests compare case-insensitively, and a missing side never matches', () => {
  const digest = sha256Hex(Buffer.from('package-a'));
  const receipt = seal(passing, digest.toUpperCase());
  const now = (packageDigest) => compareReceipt(receipt, { buildRaw: 'a91f', reports: passing, packageDigest });
  assert.equal(now(digest).intact, true);
  assert.equal(now(` ${digest} `).intact, true);
  for (const missing of [null, undefined, '', 7, {}]) {
    const compared = now(missing);
    assert.equal(compared.intact, false);
    assert.match(compared.changes[0].text, /is no longer present on the release\.$/);
  }
  const other = now(sha256Hex(Buffer.from('package-b')));
  assert.equal(other.intact, false);
  assert.match(other.changes[0].text, /is not the package the receipt was sealed with/);
  assert.equal(sealedPackageDigest({ packageDigest: 7 }), '');
  assert.equal(dropsSealedPackageBinding(receipt, seal()), true);
  assert.equal(dropsSealedPackageBinding(seal(), seal()), false);
});

// --- presentation ----------------------------------------------------------

test('a ticket that is not a release offers no seal and uses the information styling', () => {
  const presented = present(releaseInput({ isRelease: false }));
  assert.strictEqual(presented.canSeal, false);
  assert.deepEqual(
    [presented.tone, presented.appearance, presented.lozenge, presented.lozengeText],
    ['information', 'information', 'information', 'Not a release'],
  );
});

test('each headline has exactly one styling, and only Verified is ever success', () => {
  const digest = sha256Hex(Buffer.from('p'));
  const cases = [
    [releaseInput({ reports: passing }), HEADLINES.verified, 'success', 'success', 'success', 'Verified', 'Seal receipt'],
    [releaseInput({ reports: [report({ buildRaw: 'a91f', resultRaw: 'Failed' })] }), HEADLINES.failed, 'danger', 'error', 'danger', 'Not verified', 'Seal receipt'],
    [releaseInput({ reports: [] }), HEADLINES.noReport, 'danger', 'error', 'danger', 'Not verified', 'Seal receipt'],
    [releaseInput({ readError: 'Jira could not be read.' }), HEADLINES.cantVerify, 'warning', 'warning', 'warning', "Can't verify", 'Seal receipt'],
    [releaseInput({ reports: passing, receipt: seal([report({ buildRaw: 'a91f', resultRaw: 'Passed', updated: 'earlier' })]) }),
      HEADLINES.receiptBroken, 'danger', 'error', 'danger', 'Receipt broken', 'Seal a new receipt'],
    [releaseInput({ reports: passing, packageBinding: { requested: true, result: { ok: false, code: 'invalid', detail: 'x' } } }),
      HEADLINES.cantVerify, 'warning', 'warning', 'warning', "Can't verify", 'Seal receipt'],
    [releaseInput({ reports: passing, receipt: seal(passing, digest), packageBinding: { requested: true, result: { ok: true, digest } } }),
      HEADLINES.verified, 'success', 'success', 'success', 'Verified', 'Seal receipt'],
  ];
  for (const [input, headline, tone, appearance, lozenge, lozengeText, sealLabel] of cases) {
    const presented = present(input);
    assert.equal(presented.headline, headline);
    assert.deepEqual(
      [presented.tone, presented.appearance, presented.lozenge, presented.lozengeText, presented.sealLabel],
      [tone, appearance, lozenge, lozengeText, sealLabel],
      headline,
    );
  }
});

test('report rows are marked by how they relate to the release build', () => {
  const rows = [
    [report({ buildRaw: 'a91f', resultRaw: 'Passed' }), 'pass_match', 'Covers this build'],
    [report({ buildRaw: 'a91f', resultRaw: 'Failed' }), 'fail_match', 'Failed on this build'],
    [report({ buildRaw: '7b42', resultRaw: 'Passed' }), 'pass_other', 'Different build'],
    [report({ buildRaw: '7b42', resultRaw: 'Failed' }), 'fail_other', 'Different build'],
    [report({ buildRaw: '', resultRaw: 'Passed' }), 'ambiguous', 'Incomplete'],
    [report({ accessible: false, buildRaw: null, resultRaw: null }), 'inaccessible', 'Not readable'],
  ];
  for (const [row, klass, mark] of rows) {
    assert.equal(classifyReport('a91f', row), klass);
    const shown = present(releaseInput({ reports: [row] })).reports[0];
    assert.deepEqual([shown.klass, shown.mark], [klass, mark]);
  }
  const blank = present(releaseInput({ reports: [report({ buildRaw: '', resultRaw: '' })] })).reports[0];
  assert.deepEqual([blank.buildDisplay, blank.resultDisplay], ['Not set', 'Not set']);
  const set = present(releaseInput({ reports: passing })).reports[0];
  assert.deepEqual([set.buildDisplay, set.resultDisplay], ['a91f', 'Passed']);
});

test('a sealed receipt whose live check stops verifying says which live check failed', () => {
  const failing = [report({ buildRaw: 'a91f', resultRaw: 'Failed', updated: passing[0].updated })];
  const receipt = seal(failing); // same evidence as now, so the receipt itself is unchanged
  const presented = present(releaseInput({ reports: failing, receipt }));
  assert.equal(presented.receiptState, 'broken');
  assert.deepEqual(presented.changes.map((change) => change.text), [
    `The sealed evidence no longer verifies. The live check is: ${HEADLINES.failed}`,
  ]);
  const edited = present(releaseInput({ reports: passing, receipt }));
  assert.ok(edited.changes.length > 0);
  assert.ok(edited.changes.every((change) => !/no longer verifies/.test(change.text)));
});

test('an unbindable package: a readable receipt is broken, an unreadable one unconfirmable, none stays none', () => {
  const digest = sha256Hex(Buffer.from('p'));
  const unbound = { requested: true, result: { ok: false, code: 'invalid', detail: 'The package could not be read.' } };
  const none = present(releaseInput({ reports: passing, packageBinding: unbound }));
  assert.deepEqual([none.headline, none.receiptState, none.canSeal], [HEADLINES.cantVerify, 'none', false]);

  const sealedWithout = present(releaseInput({ reports: passing, receipt: seal(), packageBinding: unbound }));
  assert.deepEqual([sealedWithout.headline, sealedWithout.receiptState], [HEADLINES.cantVerify, 'broken']);
  // The line that would only repeat the package problem is not shown twice.
  assert.deepEqual(sealedWithout.changes, []);
  assert.equal(sealedWithout.detail, 'The package could not be read.');

  const sealedWith = present(releaseInput({ reports: passing, receipt: seal(passing, digest), packageBinding: unbound }));
  assert.deepEqual([sealedWith.headline, sealedWith.receiptState], [HEADLINES.cantVerify, 'broken']);

  const unreadable = present(releaseInput({ reports: passing, receipt: { ...seal(), version: 2 }, packageBinding: unbound }));
  assert.deepEqual([unreadable.headline, unreadable.receiptState], [HEADLINES.cantVerify, 'unconfirmable']);
  for (const presented of [none, sealedWithout, sealedWith, unreadable]) {
    assert.notEqual(presented.tone, 'success');
    assert.equal(gateDecision(presented).result, false);
  }

  // A Can't verify that is not about the package keeps its own explanation.
  const jiraDown = present(releaseInput({ readError: 'Jira could not be read.', packageBinding: { requested: false } }));
  assert.match(jiraDown.detail, /^Jira could not be read/);
});

// --- package binding -------------------------------------------------------

test('package bytes that are null, empty or missing are refused before any hashing', () => {
  assert.deepEqual(assessPackageBytes(null), { ok: false, code: 'invalid', detail: PACKAGE_UNREADABLE });
  assert.equal(assessPackageBytes(Buffer.alloc(0)).code, 'empty_package');
  assert.deepEqual(assessPackageBytes(undefined), { ok: true });
  for (const packageBytes of [null, undefined]) {
    const result = verifyPackageQa({ packageBytes, bundle: {}, policy: null });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'invalid');
    assert.equal(result.detail, 'No package bytes were provided to verify.');
    assert.equal(packageBindingVerdict(result).code, 'cant_verify_package');
  }
});

test('a statement is refused for the right reason: provenance, wrong predicate, not passed', () => {
  const digest = sha256Hex(Buffer.from('p'));
  const statement = (over) => ({
    _type: 'https://in-toto.io/Statement/v1',
    subject: [{ name: 'rr-ship.zip', digest: { sha256: digest } }],
    predicateType: QA_PREDICATE_TYPE,
    predicate: { result: 'PASSED', configuration: [], failedTests: [] },
    ...over,
  });
  assert.equal(evaluateStatement(statement(), digest).ok, true);

  const provenance = /build provenance, not signed QA evidence/;
  const expected = /^Expected QA predicate /;
  const refusals = [
    [{ predicateType: SLSA_PROVENANCE_TYPE }, 'wrong_predicate', provenance],
    [{ predicateType: 'https://example.test/provenance/v9' }, 'wrong_predicate', provenance],
    [{ predicateType: ['provenance'] }, 'wrong_predicate', provenance],
    [{ predicateType: 'https://example.test/sbom' }, 'wrong_predicate', /got https:\/\/example\.test\/sbom\.$/],
    [{ predicateType: ['sbom'] }, 'wrong_predicate', expected],
    [{ predicateType: undefined }, 'wrong_predicate', /got none\.$/],
    [{ predicate: { result: 'FAILED' } }, 'qa_failed', /\(result=FAILED\)/],
    [{ predicate: {} }, 'qa_failed', /\(result=missing\)/],
    [{ predicate: { result: 'PASSED', failedTests: ['login'] } }, 'qa_failed', /result=PASSED but failedTests lists login/],
  ];
  for (const [over, code, detail] of refusals) {
    const result = evaluateStatement(statement(over), digest);
    assert.equal(result.ok, false, JSON.stringify(over));
    assert.equal(result.code, code, JSON.stringify(over));
    assert.match(result.detail, detail);
    if (detail !== provenance) assert.doesNotMatch(result.detail, provenance);
  }
});

test('a package download is taken as the package only when it is not a JSON document', () => {
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
  const take = (bytes, contentType = 'application/octet-stream') => interpretAttachmentDownload({ status: 200, contentType, bytes });
  assert.equal(take(zip).ok, true);
  // Opaque bytes that merely start with a brace are a package, not an error body.
  assert.strictEqual(take(Buffer.from('{not json at all')).ok, true);
  assert.strictEqual(take(Buffer.from('[1,2')).ok, true);
  for (const body of ['{"errorMessages":["nope"]}', '[]', '﻿ {"a":1}', ' \n\t{"a":1}']) {
    assert.deepEqual(take(Buffer.from(body)), { ok: false, detail: PACKAGE_UNREADABLE }, body);
  }
  assert.equal(take(zip, 'application/json').ok, false);
  assert.equal(take(zip, 'application/problem+json').ok, false);
  assert.equal(interpretAttestationDownload({ status: 200, bytes: Buffer.from('[]') }).ok, false);
  assert.equal(interpretAttestationDownload({ status: 200, bytes: Buffer.from('﻿{"a":1}') }).ok, true);
});

// --- signer policy ---------------------------------------------------------

test('a signer policy needs the flag, a repo, and a workflow path inside that repo', () => {
  const ok = { ready: true, repo: 'acme/app', workflowPath: 'acme/app/.github/workflows/qa-attest.yml' };
  const policy = buildSignerPolicy(ok);
  assert.ok(policy.subjectAlternativeName.test('https://github.com/acme/app/.github/workflows/qa-attest.yml@refs/heads/main'));
  assert.equal(policy.subjectAlternativeName.test('https://github.com/acme/app/.github/workflows/qa-attestXyml@refs/heads/main'), false);
  assert.equal(policy.subjectAlternativeName.test('https://github.com/acme/app-evil/.github/workflows/qa-attest.yml@refs/heads/main'), false);
  for (const over of [
    { ready: false }, { repo: '' }, { repo: '   ' }, { workflowPath: '' }, { workflowPath: '  ' },
    { repo: '', workflowPath: '' }, { repo: 'acme/other' }, { workflowPath: 'acme/app-evil/.github/workflows/qa-attest.yml' },
  ]) {
    assert.strictEqual(buildSignerPolicy({ ...ok, ...over }), null, JSON.stringify(over));
  }
});

// --- live verdict ----------------------------------------------------------

test('a passing report on another build is never coverage, alone or beside a failing one', () => {
  const classed = (row) => ({ ...row, klass: classifyReport('a91f', row) });
  const other = classed(report({ buildRaw: '7b42', resultRaw: 'Passed' }));
  const otherFail = classed(report({ id: '201', key: 'RCPT-5', buildRaw: '7b42', resultRaw: 'Failed' }));
  assert.deepEqual([other.klass, otherFail.klass], ['pass_other', 'fail_other']);
  const live = (reports) => decideLive({ releaseBuildRaw: 'a91f', reports, evidenceIndexOk: true });
  assert.equal(live([other]).headline, HEADLINES.differentBuild);
  for (const reports of [[other], [otherFail], [other, otherFail]]) {
    assert.notEqual(live(reports).code, 'verified');
    assert.match(live(reports).headline, /^Not verified: /);
  }
});
