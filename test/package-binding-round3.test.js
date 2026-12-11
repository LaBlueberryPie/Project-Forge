import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assessPackageBytes,
  evaluateStatement,
  loadBundledDemoAttestation,
  namedAttachments,
  packageBindingRequested,
  selectPackageAttachment,
  selectAttestationAttachment,
  sha256Hex,
  verifyPackageQa,
} from '../src/package-binding.js';
import { present, gateDecision } from '../src/present.js';
import {
  buildFingerprint,
  dropsSealedPackageBinding,
  compareReceipt,
} from '../src/receipt.js';
import { HEADLINES } from '../src/model.js';
import {
  QA_PREDICATE_TYPE,
  MAX_PACKAGE_BYTES,
  PACKAGE_BINDING_READY,
} from '../src/trust/policy.js';
import { expectNotGreen, releaseInput, report } from './helpers.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const digestA = sha256Hex(Buffer.from('package-a'));
const digestB = sha256Hex(Buffer.from('package-b'));
const reports = [report({ buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-09T12:00:00.000+0000' })];

function sealedWith(packageDigest) {
  return buildFingerprint({
    release: { id: '100', key: 'RCPT-1', buildRaw: 'a91f' },
    reports,
    verifier: { accountId: 'acct-1', displayName: 'Ada' },
    sealedAt: '2026-12-09T12:05:00.000Z',
    packageDigest,
  });
}

function qaStatement(overrides = {}) {
  return {
    _type: 'https://in-toto.io/Statement/v1',
    subject: [{ name: 'rr-ship.zip', digest: { sha256: digestA } }],
    predicateType: QA_PREDICATE_TYPE,
    predicate: { result: 'PASSED' },
    ...overrides,
  };
}

function surfaces(packageBinding, receipt = null) {
  const presented = present(releaseInput({ reports, receipt, packageBinding }));
  const gate = gateDecision(presented);
  return { presented, gate };
}

// --- 1. Seal / gate state machine: sealed A → B → A ---

test('seal state machine: sealed A → attach B refuses reseal; A again is Verified', () => {
  const sealedA = sealedWith(digestA);

  const withB = surfaces({
    requested: true,
    result: {
      ok: false,
      code: 'digest_mismatch',
      detail: 'The signed QA evidence belongs to a different package. The attestation is still valid, but its subject digest does not match the bytes about to ship.',
      digest: digestB,
      packageDigest: digestB,
    },
  }, sealedA);

  assert.equal(withB.presented.headline, HEADLINES.packageMismatch);
  assert.equal(withB.presented.canSeal, false);
  assert.equal(withB.gate.result, false);
  assert.match(withB.gate.errorMessage, /different package/i);
  // Stored digest must not be replaceable while B fails verification:
  // sealRelease only writes digest when result.ok, and canSeal is false.
  const attemptedUnbound = sealedWith(null);
  assert.equal(dropsSealedPackageBinding(sealedA, attemptedUnbound), true);
  // Helper allows replacing A with B only when a new verified seal is built —
  // but present/canSeal block that path while the live check is mismatch.
  assert.equal(dropsSealedPackageBinding(sealedA, sealedWith(digestB)), false);
  assert.equal(withB.presented.canSeal, false, 'B must not offer Seal a new receipt');

  const compared = compareReceipt(sealedA, {
    buildRaw: 'a91f',
    reports,
    packageDigest: digestB,
  });
  assert.equal(compared.intact, false);
  assert.match(compared.changes[0].text, /not the package the receipt was sealed with/);

  const withA = surfaces({
    requested: true,
    result: { ok: true, digest: digestA, predicate: { result: 'PASSED' } },
  }, sealedA);
  assert.equal(withA.presented.headline, HEADLINES.verified);
  assert.equal(withA.presented.receiptState, 'intact');
  assert.equal(withA.presented.canSeal, false); // already sealed
  assert.equal(withA.gate.result, true);
});

// --- 2. Predicate edge cases ---

test('predicate: result missing / non-string / whitespace-lowercase passed', () => {
  assert.equal(evaluateStatement(qaStatement({ predicate: {} }), digestA).code, 'qa_failed');
  assert.equal(evaluateStatement(qaStatement({ predicate: { result: 1 } }), digestA).code, 'qa_failed');
  assert.equal(evaluateStatement(qaStatement({ predicate: { result: true } }), digestA).code, 'qa_failed');
  const soft = evaluateStatement(qaStatement({ predicate: { result: '  passed  ' } }), digestA);
  assert.equal(soft.ok, true);
});

test('predicate: failedTests present but not an array fails closed', () => {
  for (const failedTests of ['smoke-export', { 0: 'smoke' }, 1]) {
    const result = evaluateStatement(qaStatement({ predicate: { result: 'PASSED', failedTests } }), digestA);
    assert.equal(result.ok, false, `failedTests=${JSON.stringify(failedTests)}`);
    assert.equal(result.code, 'qa_failed');
    assert.match(result.detail, /failedTests is not an array|does not say the package passed/);
  }
  // Empty array is fine.
  assert.equal(evaluateStatement(qaStatement({
    predicate: { result: 'PASSED', failedTests: [] },
  }), digestA).ok, true);
});

test('predicate: trailing slash / wrong version / wrong _type', () => {
  assert.equal(evaluateStatement(qaStatement({
    predicateType: `${QA_PREDICATE_TYPE}/`,
  }), digestA).code, 'wrong_predicate');
  assert.equal(evaluateStatement(qaStatement({
    predicateType: 'https://in-toto.io/attestation/test-result/v0.2',
  }), digestA).code, 'wrong_predicate');
  const badType = evaluateStatement(qaStatement({
    _type: 'https://example.com/NotAStatement',
  }), digestA);
  assert.equal(badType.ok, false);
  assert.equal(badType.code, 'invalid');
  assert.match(badType.detail, /_type/);
  // Known Statement versions accepted.
  assert.equal(evaluateStatement(qaStatement({
    _type: 'https://in-toto.io/Statement/v0.1',
  }), digestA).ok, true);
});

// --- 3. Subject edge cases ---

test('subject: multi-subject one match; extra algorithms; 0x / whitespace; wrong digest', () => {
  const multi = evaluateStatement(qaStatement({
    subject: [
      { name: 'other.bin', digest: { sha256: digestB } },
      { name: 'rr-ship.zip', digest: { sha256: digestA } },
    ],
  }), digestA);
  assert.equal(multi.ok, true);
  assert.equal(multi.subjectName, 'rr-ship.zip');

  assert.equal(evaluateStatement(qaStatement({
    subject: [{ name: 'rr-ship.zip', digest: { sha256: digestA, sha512: 'ab'.repeat(64) } }],
  }), digestA).ok, true);

  const prefixed = evaluateStatement(qaStatement({
    subject: [{ digest: { sha256: `0x${digestA}` } }],
  }), digestA);
  assert.equal(prefixed.ok, false);
  assert.equal(prefixed.code, 'no_sha256');

  assert.equal(evaluateStatement(qaStatement({
    subject: [{ digest: { sha256: `  ${digestA.toUpperCase()}  ` } }],
  }), digestA).ok, true);

  const attDigest = sha256Hex(Buffer.from('{"fake":"attestation"}'));
  const wrong = evaluateStatement(qaStatement({
    subject: [{ digest: { sha256: attDigest } }],
  }), digestA);
  assert.equal(wrong.code, 'digest_mismatch');
});

test('subjectName is taken from the matching subject object, not the digest string', () => {
  const result = evaluateStatement(qaStatement(), digestA);
  assert.equal(result.ok, true);
  assert.equal(result.subjectName, 'rr-ship.zip');
});

// --- 4. Attachment selection ---

test('attachments missing / not an array / missing id / size as string', () => {
  assert.equal(packageBindingRequested(undefined), false);
  assert.equal(packageBindingRequested(null), false);
  assert.equal(packageBindingRequested({ filename: 'rr-ship.zip' }), false); // not an array
  assert.equal(packageBindingRequested('rr-ship.zip'), false);
  assert.deepEqual(namedAttachments({ filename: 'rr-ship.zip' }, ['rr-ship.zip']), []);
  assert.equal(selectPackageAttachment([{ filename: 'rr-ship.zip' }]).ok, true);
  assert.equal(selectPackageAttachment([{ filename: 'rr-ship.zip' }]).attachment.id, undefined);

  const exact = assessPackageBytes(undefined, String(MAX_PACKAGE_BYTES));
  const over = assessPackageBytes(undefined, String(MAX_PACKAGE_BYTES + 1));
  assert.equal(exact.ok, true);
  assert.equal(over.ok, false);
  assert.equal(over.code, 'too_large');
});

// --- 5. Size boundaries ---

test('size boundary: exactly 32 MiB ok; +1 and zero-byte fail', () => {
  assert.equal(assessPackageBytes(Buffer.alloc(MAX_PACKAGE_BYTES), MAX_PACKAGE_BYTES).ok, true);
  const over = assessPackageBytes(Buffer.alloc(MAX_PACKAGE_BYTES + 1), MAX_PACKAGE_BYTES + 1);
  assert.equal(over.ok, false);
  assert.equal(over.code, 'too_large');
  const zero = assessPackageBytes(Buffer.alloc(0), 0);
  assert.equal(zero.ok, false);
  assert.equal(zero.code, 'empty_package');
});

// --- 6. Bundled vs attached attestation precedence ---

test('bundled attestation stays null; attached path is the only active source until ready', { skip: PACKAGE_BINDING_READY && 'ship flag is on: covered by the ship-state test' }, () => {
  assert.equal(PACKAGE_BINDING_READY, false);
  assert.equal(loadBundledDemoAttestation(), null);
  // Attached-wins is load.js: when an attachment is present it is used; bundled
  // is only consulted when no attachment bundle was obtained. With bundled null,
  // a missing attachment still yields missing_attestation / not_ready.
  const bytes = Buffer.from('package-a');
  const missing = verifyPackageQa({ packageBytes: bytes, bundle: null });
  assert.equal(missing.ok, false);
  assert.ok(['missing_attestation', 'not_ready'].includes(missing.code));
});

// --- 7. Surface consistency (panel / gate) for package verdicts ---

test('surfaces agree for match, mismatch, and cant-verify without wording duplication', () => {
  const match = surfaces({
    requested: true,
    result: { ok: true, digest: digestA, predicate: { result: 'PASSED' } },
  });
  // Match alone does not seal; gate blocks until receipt exists — but headline is Verified path for live.
  assert.equal(match.presented.liveCode, 'verified');
  assert.match(match.presented.detail, /Package bytes match/);
  assert.equal(match.presented.canSeal, true);
  assert.equal(match.gate.result, false); // no receipt yet
  assert.doesNotMatch(match.gate.errorMessage, /Can't verify.*Can't verify/);

  const mismatch = surfaces({
    requested: true,
    result: {
      ok: false,
      code: 'digest_mismatch',
      detail: 'The signed QA evidence belongs to a different package. The attestation is still valid, but its subject digest does not match the bytes about to ship.',
      digest: digestB,
    },
  });
  assert.equal(mismatch.presented.headline, HEADLINES.packageMismatch);
  expectNotGreen(assert, mismatch.presented);
  assert.equal(mismatch.gate.result, false);
  assert.equal((mismatch.gate.errorMessage.match(/different package/gi) || []).length, 1);
  assert.equal((mismatch.gate.errorMessage.match(/Can't verify/g) || []).length, 0);

  const cant = surfaces({
    requested: true,
    result: {
      ok: false,
      code: 'not_ready',
      detail: 'Package binding is not configured with a trusted GitHub Actions signer yet.',
      digest: digestA,
    },
  });
  assert.equal(cant.presented.headline, HEADLINES.cantVerify);
  expectNotGreen(assert, cant.presented);
  assert.equal(cant.gate.result, false);
  assert.equal((cant.gate.errorMessage.match(/Can't verify/g) || []).length, 1);
});

// --- 8. Workflow kit sanity (read-only) ---

test('workflow kit: predicate type, output name, SHA256SUMS, A/B byte identity', () => {
  const yml = readFileSync(join(root, 'demo/github/qa-attest.yml'), 'utf8');
  assert.match(yml, /predicate-type:\s*https:\/\/in-toto\.io\/attestation\/test-result\/v0\.1/);
  assert.match(yml, /package-a\.sigstore\.json/);
  assert.match(yml, /bundle-path/);

  const onePush = readFileSync(join(root, 'demo/github/JONATHON-ONE-PUSH.md'), 'utf8');
  assert.match(onePush, /package-a\.sigstore\.json/);
  assert.match(onePush, /https:\/\/in-toto\.io\/attestation\/test-result\/v0\.1/);
  assert.match(onePush, /PACKAGE_BINDING_READY/);

  const sums = readFileSync(join(root, 'demo/packages/SHA256SUMS'), 'utf8').trim().split('\n');
  const byName = Object.fromEntries(sums.map((line) => {
    const [hash, name] = line.trim().split(/\s+/);
    return [name, hash];
  }));
  for (const name of ['package-a.zip', 'package-b.zip']) {
    const bytes = readFileSync(join(root, 'demo/packages', name));
    const actual = createHash('sha256').update(bytes).digest('hex');
    assert.equal(actual, byName[name], name);
  }
  const a = readFileSync(join(root, 'demo/packages/package-a.zip'));
  const b = readFileSync(join(root, 'demo/packages/package-b.zip'));
  const shipA = readFileSync(join(root, 'demo/packages/rr-ship-a.zip'));
  const shipB = readFileSync(join(root, 'demo/packages/rr-ship-b.zip'));
  assert.equal(Buffer.compare(a, shipA), 0);
  assert.equal(Buffer.compare(b, shipB), 0);
  assert.notEqual(Buffer.compare(a, b), 0);
  assert.ok(existsSync(join(root, 'demo/github/run-qa-check.mjs')));
});
