import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assessDownloadedPackageSize,
  evaluateStatement,
  extractStatement,
  interpretAttachmentDownload,
  interpretAttestationDownload,
  namedAttachments,
  normalizeAttachmentFilename,
  packageBindingRequested,
  selectPackageAttachment,
  selectAttestationAttachment,
  sha256Hex,
  verifyPackageQa,
} from '../src/package-binding.js';
import { present, gateDecision } from '../src/present.js';
import { buildFingerprint, compareReceipt, sealedPackageDigest } from '../src/receipt.js';
import { HEADLINES } from '../src/model.js';
import { QA_PREDICATE_TYPE } from '../src/trust/policy.js';
import { expectNotGreen, releaseInput, report } from './helpers.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const provenanceBundle = JSON.parse(
  readFileSync(join(root, 'fixtures/attestations/cli-cli-provenance.sigstore.json'), 'utf8'),
);
const digestA = sha256Hex(Buffer.from('package-a'));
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

test('attachment filenames: trim whitespace, case-insensitive; unicode lookalikes do not match', () => {
  assert.equal(normalizeAttachmentFilename('  RR-SHIP.ZIP  '), 'rr-ship.zip');
  assert.equal(packageBindingRequested([{ filename: 'rr-ship.zip ' }]), true);
  assert.equal(packageBindingRequested([{ filename: ' RR-SHIP.ZIP' }]), true);
  assert.equal(selectPackageAttachment([{ id: '1', filename: ' rr-ship.zip ' }]).ok, true);
  assert.equal(selectPackageAttachment([{ id: '1', filename: ' rr-ship.zip ' }]).attachment.id, '1');

  // Unicode hyphen / fullwidth letters are not the ASCII name — do not bind.
  assert.equal(packageBindingRequested([{ filename: 'rr‐ship.zip' }]), false); // U+2010
  assert.equal(packageBindingRequested([{ filename: 'ｒｒ-ship.zip' }]), false);
  assert.equal(namedAttachments([{ filename: 'other.zip' }], ['rr-ship.zip']).length, 0);

  // Matching is by Jira attachment.filename, not Content-Disposition.
  assert.equal(selectAttestationAttachment([{ id: '9', filename: 'rr-qa.sigstore.json' }]).attachment.id, '9');
});

test('download HTTP 401/403/404/500 and truncated size fail closed', () => {
  for (const status of [401, 403, 404, 500]) {
    const read = interpretAttachmentDownload({ status, bytes: Buffer.from('PK') });
    assert.equal(read.ok, false, `status ${status}`);
    assert.match(read.detail, new RegExp(`HTTP ${status}`));
  }
  assert.equal(assessDownloadedPackageSize(Buffer.from('abcd'), 4).ok, true);
  assert.equal(assessDownloadedPackageSize(Buffer.from('abc'), 4).ok, false);
  assert.equal(assessDownloadedPackageSize(Buffer.from('abc'), 4).code, 'size_mismatch');
  assert.equal(assessDownloadedPackageSize(Buffer.from('abcd'), null).ok, true);

  const presented = present(releaseInput({
    reports,
    packageBinding: {
      requested: true,
      result: {
        ok: false,
        code: 'size_mismatch',
        detail: 'The package attachment download did not match the size Jira listed, so the bytes about to ship cannot be verified.',
      },
    },
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  expectNotGreen(assert, presented);
  assert.equal(gateDecision(presented).result, false);
});

test('QA statement with matching digest but result=FAILED is Can\'t verify on all surfaces', () => {
  const evaluated = evaluateStatement({
    subject: [{ name: 'rr-ship.zip', digest: { sha256: digestA } }],
    predicateType: QA_PREDICATE_TYPE,
    predicate: { result: 'FAILED', failedTests: ['smoke'] },
  }, digestA);
  assert.equal(evaluated.ok, false);
  assert.equal(evaluated.code, 'qa_failed');

  const presented = present(releaseInput({
    reports,
    packageBinding: { requested: true, result: evaluated },
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  assert.match(presented.detail, /does not say the package passed/);
  expectNotGreen(assert, presented);
  assert.equal(gateDecision(presented).result, false);
  assert.match(gateDecision(presented).errorMessage, /Can't verify/);
});

test('subject digest with only sha512 (no sha256) fails closed with a clear detail', () => {
  const evaluated = evaluateStatement({
    subject: [{ name: 'rr-ship.zip', digest: { sha512: 'ab'.repeat(64) } }],
    predicateType: QA_PREDICATE_TYPE,
    predicate: { result: 'PASSED' },
  }, digestA);
  assert.equal(evaluated.ok, false);
  assert.equal(evaluated.code, 'no_sha256');
  assert.match(evaluated.detail, /no sha256 subject digest/i);
  assert.doesNotMatch(evaluated.detail, /belongs to a different package/);
});

test('DSSE payload that is a JSON array (multiple statements) is invalid', () => {
  const bundle = {
    dsseEnvelope: {
      payload: Buffer.from(JSON.stringify([
        { predicateType: QA_PREDICATE_TYPE, predicate: { result: 'PASSED' }, subject: [] },
        { predicateType: QA_PREDICATE_TYPE, predicate: { result: 'PASSED' }, subject: [] },
      ])).toString('base64'),
      payloadType: 'application/vnd.in-toto+json',
      signatures: [],
    },
  };
  // extract succeeds (payload is valid JSON); evaluate must reject a non-object statement.
  const statement = extractStatement(bundle);
  assert.equal(Array.isArray(statement), true);
  const result = evaluateStatement(statement, digestA);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'invalid');
});

test('tampered signature bytes and provenance-only bundle never go green', () => {
  const tampered = structuredClone(provenanceBundle);
  const envelope = tampered.dsseEnvelope || tampered.dsse_envelope;
  envelope.signatures[0].sig = `AA${envelope.signatures[0].sig.slice(2)}`;
  const policy = {
    subjectAlternativeName: /^https:\/\/github\.com\/cli\/cli\/\.github\/workflows\/.+/,
    extensions: { issuer: 'https://token.actions.githubusercontent.com' },
  };
  const badSig = verifyPackageQa({
    packageBytes: Buffer.alloc(32),
    bundle: tampered,
    policy,
  });
  assert.equal(badSig.ok, false);
  assert.ok(badSig.code === 'untrusted' || badSig.code === 'invalid' || badSig.code === 'wrong_predicate');

  const provenance = verifyPackageQa({
    packageBytes: Buffer.alloc(32),
    bundle: provenanceBundle,
    policy,
  });
  assert.equal(provenance.ok, false);
  assert.equal(provenance.code, 'wrong_predicate');
});

test('malformed stored packageDigest must not crash panel or gate', () => {
  const sealed = sealedWith(digestA);
  for (const packageDigest of [{ sha256: digestA }, 12, ['abc'], true]) {
    const brokenStore = { ...sealed, packageDigest };
    assert.equal(sealedPackageDigest(brokenStore), '');
    const presented = present(releaseInput({
      reports,
      receipt: brokenStore,
      packageBinding: { requested: false },
    }));
    // Fail closed: a corrupt packageDigest makes the receipt unreadable, not Verified.
    assert.equal(presented.headline, HEADLINES.cantVerify, typeof packageDigest);
    assert.equal(presented.receiptState, 'unconfirmable');
    assert.equal(presented.canSeal, false);
    assert.match(presented.detail, /receipt could not be read/i);
    assert.equal(gateDecision(presented).result, false);
    assert.doesNotThrow(() => compareReceipt(brokenStore, { buildRaw: 'a91f', reports, packageDigest: null }));
  }

  // Empty string is treated as "no package binding" (classic 2.15.0 path).
  const emptyDigest = present(releaseInput({
    reports,
    receipt: { ...sealed, packageDigest: '' },
    packageBinding: { requested: false },
  }));
  assert.equal(emptyDigest.headline, HEADLINES.verified);
  assert.equal(gateDecision(emptyDigest).result, true);
});

test('sealed A + unreadable package (ambiguous / 403): Can\'t verify without "no longer present"', () => {
  const sealed = sealedWith(digestA);
  for (const result of [
    { ok: false, code: 'ambiguous_attachment', detail: 'More than one attachment is named rr-ship.zip, so the bytes about to ship cannot be chosen safely.' },
    { ok: false, code: 'invalid', detail: 'The package attachment could not be read (HTTP 403), so the bytes about to ship cannot be verified.' },
  ]) {
    const presented = present(releaseInput({
      reports,
      receipt: sealed,
      packageBinding: { requested: true, result },
    }));
    assert.equal(presented.headline, HEADLINES.cantVerify, result.code);
    assert.equal(presented.detail, result.detail);
    assert.equal(presented.canSeal, false);
    for (const change of presented.changes || []) {
      assert.doesNotMatch(change.text, /no longer present/i, result.code);
    }
    const gate = gateDecision(presented);
    assert.equal(gate.result, false);
    assert.match(gate.errorMessage, /Can't verify/);
    assert.doesNotMatch(gate.errorMessage, /no longer present/i);
    assert.doesNotMatch(gate.errorMessage, /Receipt broken/i);
  }
});

test('package and attestation both attached (matching bind) stays Verified; surfaces agree', () => {
  const presented = present(releaseInput({
    reports,
    packageBinding: {
      requested: true,
      result: { ok: true, digest: digestA, predicate: { result: 'PASSED' }, subjectName: 'rr-ship.zip' },
    },
  }));
  assert.equal(presented.headline, HEADLINES.verified);
  assert.match(presented.detail, /Package bytes match the signed QA attestation/);
  assert.equal(presented.canSeal, true);
  assert.match(presented.note || '', /package digest/);
  // Gate still wants a seal before Done.
  assert.equal(gateDecision(presented).result, false);
  assert.match(gateDecision(presented).errorMessage, /no receipt has been sealed/i);
});

test('attestation download rejects redirects and 401 like the package path', () => {
  const body = Buffer.from('{"mediaType":"application/vnd.dev.sigstore.bundle.v0.3+json"}');
  assert.equal(interpretAttestationDownload({ status: 401, bytes: body }).ok, false);
  assert.equal(interpretAttestationDownload({ status: 403, bytes: body }).ok, false);
  assert.equal(interpretAttestationDownload({ status: 302, bytes: body }).ok, false);
});

test('load.js checks downloaded size against Jira metadata', () => {
  const source = readFileSync(join(root, 'src/load.js'), 'utf8');
  assert.match(source, /assessDownloadedPackageSize\(bytes, pack\.size\)/);
});

test('sha256 subject digest matches regardless of hex case', () => {
  const evaluated = evaluateStatement({
    subject: [{ digest: { sha256: digestA.toUpperCase() } }],
    predicateType: QA_PREDICATE_TYPE,
    predicate: { result: 'PASSED' },
  }, digestA);
  assert.equal(evaluated.ok, true);
});

test('attestation with no sha256 subject is Can\'t verify, not a different-package verdict', () => {
  for (const subject of [[], [{ digest: { sha512: 'ab'.repeat(64) } }], [{ digest: { sha256: 'not-a-digest' } }]]) {
    const evaluated = evaluateStatement({
      subject,
      predicateType: QA_PREDICATE_TYPE,
      predicate: { result: 'PASSED' },
    }, digestA);
    assert.equal(evaluated.ok, false);
    assert.equal(evaluated.code, 'no_sha256');
    const presented = present(releaseInput({
      reports,
      packageBinding: { requested: true, result: evaluated },
    }));
    assert.equal(presented.headline, HEADLINES.cantVerify);
    assert.doesNotMatch(presented.headline, /different package/i);
    assert.equal(gateDecision(presented).result, false);
    assert.doesNotMatch(gateDecision(presented).errorMessage, /different package/i);
  }
});

test('PASSED that also lists failed tests is Can\'t verify', () => {
  const evaluated = evaluateStatement({
    subject: [{ digest: { sha256: digestA } }],
    predicateType: QA_PREDICATE_TYPE,
    predicate: { result: 'PASSED', failedTests: ['smoke-export'] },
  }, digestA);
  assert.equal(evaluated.ok, false);
  assert.equal(evaluated.code, 'qa_failed');
  const presented = present(releaseInput({
    reports,
    packageBinding: { requested: true, result: evaluated },
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  assert.equal(gateDecision(presented).result, false);
});

test('not-ready package detail does not repeat the Can\'t verify headline', () => {
  const presented = present(releaseInput({
    reports,
    packageBinding: {
      requested: true,
      result: {
        ok: false,
        code: 'not_ready',
        detail: 'Package binding is not configured with a trusted GitHub Actions signer yet.',
        digest: digestA,
      },
    },
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  assert.doesNotMatch(presented.detail, /^Can't verify\./);
  const gate = gateDecision(presented);
  assert.equal(gate.result, false);
  assert.equal((gate.errorMessage.match(/Can't verify/g) || []).length, 1);
});
