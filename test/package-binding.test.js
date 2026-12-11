import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluateStatement,
  extractStatement,
  findPackageAttachment,
  packageBindingRequested,
  packageBindingVerdict,
  sha256Hex,
  verifyPackageQa,
} from '../src/package-binding.js';
import { present, gateDecision } from '../src/present.js';
import { buildFingerprint } from '../src/receipt.js';
import { HEADLINES } from '../src/model.js';
import { QA_PREDICATE_TYPE, SLSA_PROVENANCE_TYPE } from '../src/trust/policy.js';
import { releaseInput, report, expectNotGreen } from './helpers.js';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const provenanceBundle = JSON.parse(
  readFileSync(join(root, 'fixtures/attestations/cli-cli-provenance.sigstore.json'), 'utf8'),
);
const knownDigest = readFileSync(join(root, 'fixtures/attestations/cli-cli-artifact.sha256'), 'utf8').trim().split(/\s+/)[0];

test('sha256Hex is stable', () => {
  assert.equal(sha256Hex(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('package binding is requested only for rr-ship.zip', () => {
  assert.equal(packageBindingRequested([]), false);
  assert.equal(packageBindingRequested([{ filename: 'notes.txt', id: '1' }]), false);
  assert.ok(findPackageAttachment([{ filename: 'RR-SHIP.ZIP', id: '9' }]));
  assert.equal(packageBindingRequested([{ filename: 'rr-ship.zip', id: '9' }]), true);
});

test('evaluateStatement accepts a matching QA test-result predicate', () => {
  const digest = sha256Hex(Buffer.from('package-a'));
  const statement = {
    _type: 'https://in-toto.io/Statement/v1',
    subject: [{ name: 'rr-ship.zip', digest: { sha256: digest } }],
    predicateType: QA_PREDICATE_TYPE,
    predicate: { result: 'PASSED', configuration: [] },
  };
  const result = evaluateStatement(statement, digest);
  assert.equal(result.ok, true);
  assert.equal(result.digest, digest);
});

test('evaluateStatement reports digest mismatch with clear wording', () => {
  const digestA = sha256Hex(Buffer.from('package-a'));
  const digestB = sha256Hex(Buffer.from('package-b'));
  const statement = {
    subject: [{ name: 'rr-ship.zip', digest: { sha256: digestA } }],
    predicateType: QA_PREDICATE_TYPE,
    predicate: { result: 'PASSED', configuration: [] },
  };
  const result = evaluateStatement(statement, digestB);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'digest_mismatch');
  assert.match(result.detail, /belongs to a different package/i);
});

test('evaluateStatement rejects failed QA result', () => {
  const digest = sha256Hex(Buffer.from('x'));
  const result = evaluateStatement({
    subject: [{ digest: { sha256: digest } }],
    predicateType: QA_PREDICATE_TYPE,
    predicate: { result: 'FAILED', configuration: [] },
  }, digest);
  assert.equal(result.code, 'qa_failed');
});

test('evaluateStatement rejects SLSA build provenance as QA', () => {
  const result = evaluateStatement({
    subject: [{ digest: { sha256: knownDigest } }],
    predicateType: SLSA_PROVENANCE_TYPE,
    predicate: {},
  }, knownDigest);
  assert.equal(result.code, 'wrong_predicate');
  assert.match(result.detail, /provenance/i);
});

test('real GitHub provenance attestation verifies crypto but is not QA', () => {
  // Force a temporary ready policy against cli/cli so we exercise offline Sigstore verify.
  const statement = extractStatement(provenanceBundle);
  assert.equal(statement.predicateType, SLSA_PROVENANCE_TYPE);
  const evaluated = evaluateStatement(statement, knownDigest);
  assert.equal(evaluated.code, 'wrong_predicate');

  // Offline signature + signer check against the public-good root (policy for cli/cli).
  const { Verifier, toSignedEntity, toTrustMaterial } = awaitImportVerify();
  const { bundleFromJSON } = awaitImportBundle();
  const { TrustedRoot } = awaitImportSpecs();
  const pinnedRoot = JSON.parse(readFileSync(join(rootDir(), 'src/trust/trusted_root.json'), 'utf8'));
  const verifier = new Verifier(toTrustMaterial(TrustedRoot.fromJSON(pinnedRoot)));
  const entity = toSignedEntity(bundleFromJSON(provenanceBundle));
  verifier.verify(entity, {
    subjectAlternativeName: /^https:\/\/github\.com\/cli\/cli\/\.github\/workflows\/.+/,
    extensions: { issuer: 'https://token.actions.githubusercontent.com' },
  });
  assert.throws(() => verifier.verify(entity, {
    subjectAlternativeName: /^https:\/\/github\.com\/evil\/evil\/\.github\/workflows\/.+/,
    extensions: { issuer: 'https://token.actions.githubusercontent.com' },
  }));
});

test('tampered attestation fails signature verification', () => {
  const tampered = structuredClone(provenanceBundle);
  const statement = extractStatement(tampered);
  statement.predicateType = QA_PREDICATE_TYPE;
  statement.predicate = { result: 'PASSED', configuration: [] };
  const envelope = tampered.dsseEnvelope || tampered.dsse_envelope;
  envelope.payload = Buffer.from(JSON.stringify(statement)).toString('base64');
  const { Verifier, toSignedEntity, toTrustMaterial } = awaitImportVerify();
  const { bundleFromJSON } = awaitImportBundle();
  const { TrustedRoot } = awaitImportSpecs();
  const pinnedRoot = JSON.parse(readFileSync(join(rootDir(), 'src/trust/trusted_root.json'), 'utf8'));
  const verifier = new Verifier(toTrustMaterial(TrustedRoot.fromJSON(pinnedRoot)));
  assert.throws(() => verifier.verify(toSignedEntity(bundleFromJSON(tampered)), {
    subjectAlternativeName: /^https:\/\/github\.com\/cli\/cli\/\.github\/workflows\/.+/,
    extensions: { issuer: 'https://token.actions.githubusercontent.com' },
  }));
});

test('verifyPackageQa says not_ready until the trusted signer is configured', () => {
  const result = verifyPackageQa({
    packageBytes: Buffer.from('package-a'),
    bundle: provenanceBundle,
    policy: null, // what signerPolicy() returns while the ship flag is off
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'not_ready');
});

test('verifyPackageQa says not_ready when bundle absent and signer is not configured', () => {
  const result = verifyPackageQa({ packageBytes: Buffer.from('x'), bundle: null, policy: null });
  assert.equal(result.code, 'not_ready');
  assert.match(result.detail, /not configured/i);
  assert.doesNotMatch(result.detail, /Attach rr-qa/i);
});

test('verifyPackageQa says missing_attestation when bundle absent but signer policy is set', () => {
  const result = verifyPackageQa({
    packageBytes: Buffer.from('x'),
    bundle: null,
    policy: {
      subjectAlternativeName: /^https:\/\/github\.com\/owner\/repo\/.+@refs\/.+$/,
      extensions: { issuer: 'https://token.actions.githubusercontent.com' },
    },
  });
  assert.equal(result.code, 'missing_attestation');
  assert.match(result.detail, /Attach rr-qa/i);
});

test('present: package B mismatch blocks even when Jira reports match', () => {
  const digestA = sha256Hex(Buffer.from('package-a'));
  const presented = present(releaseInput({
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
    packageBinding: {
      requested: true,
      result: {
        ok: false,
        code: 'digest_mismatch',
        detail: 'The signed QA evidence belongs to a different package. The attestation is still valid, but its subject digest does not match the bytes about to ship.',
        packageDigest: sha256Hex(Buffer.from('package-b')),
        attestedDigests: [digestA],
      },
    },
  }));
  assert.equal(presented.headline, HEADLINES.packageMismatch);
  assert.match(presented.detail, /different package/i);
  expectNotGreen(assert, presented);
  const gate = gateDecision(presented);
  assert.equal(gate.result, false);
  assert.match(gate.errorMessage, /different package/i);
});

test('present: missing or untrusted package evidence is Can\'t verify', () => {
  const presented = present(releaseInput({
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
    packageBinding: {
      requested: true,
      result: { ok: false, code: 'untrusted', detail: 'The attestation is not trusted as a GitHub Actions signature for the expected workflow.' },
    },
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  expectNotGreen(assert, presented);
  assert.equal(gateDecision(presented).result, false);
});

test('present: matching package binding keeps Verified and blocks seal only until sealed', () => {
  const digest = sha256Hex(Buffer.from('package-a'));
  const presented = present(releaseInput({
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
    packageBinding: {
      requested: true,
      result: { ok: true, digest, predicate: { result: 'PASSED' }, subjectName: 'rr-ship.zip' },
    },
  }));
  assert.equal(presented.headline, HEADLINES.verified);
  assert.match(presented.detail, /Package bytes match/i);
  assert.equal(presented.canSeal, true);
  assert.equal(gateDecision(presented).result, false); // still needs a sealed receipt
});

test('present: releases without rr-ship.zip keep existing behaviour', () => {
  const presented = present(releaseInput({
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
    packageBinding: { requested: false },
  }));
  assert.equal(presented.headline, HEADLINES.verified);
  assert.equal(presented.canSeal, true);
});

test('packageBindingVerdict maps codes', () => {
  assert.equal(packageBindingVerdict({ ok: true, digest: 'abc' }).code, 'package_bound');
  assert.equal(packageBindingVerdict({ ok: false, code: 'digest_mismatch', detail: 'x' }).code, 'package_mismatch');
  assert.equal(packageBindingVerdict({ ok: false, code: 'untrusted', detail: 'x' }).code, 'cant_verify_package');
});

function rootDir() {
  return join(dirname(fileURLToPath(import.meta.url)), '..');
}
function awaitImportVerify() { return require('@sigstore/verify'); }
function awaitImportBundle() { return require('@sigstore/bundle'); }
function awaitImportSpecs() { return require('@sigstore/protobuf-specs'); }


test('sealed A → B shows different-package (not receipt-broken missing digest); A back is Verified', () => {
  const digestA = sha256Hex(Buffer.from('package-a'));
  const digestB = sha256Hex(Buffer.from('package-b'));
  const reports = [report({ buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-09T12:00:00.000+0000' })];
  const sealed = buildFingerprint({
    release: { id: '100', key: 'RCPT-1', buildRaw: 'a91f' },
    reports,
    verifier: { accountId: 'acct-1', displayName: 'Ada' },
    sealedAt: '2026-12-09T12:05:00.000Z',
    packageDigest: digestA,
  });

  // B attached: signed QA still valid, wrong package.
  const withB = present(releaseInput({
    reports,
    receipt: sealed,
    packageBinding: {
      requested: true,
      result: {
        ok: false,
        code: 'digest_mismatch',
        detail: 'The signed QA evidence belongs to a different package. The attestation is still valid, but its subject digest does not match the bytes about to ship.',
        digest: digestB,
        packageDigest: digestB,
        attestedDigests: [digestA],
      },
    },
  }));
  assert.equal(withB.headline, HEADLINES.packageMismatch);
  assert.notEqual(withB.headline, HEADLINES.receiptBroken);
  assert.match(withB.detail, /different package/i);
  assert.ok(withB.changes.some((change) => /package attached now/i.test(change.text) && /not the package the receipt was sealed with/i.test(change.text)));
  assert.ok(withB.changes.some((change) => change.text.includes(digestB.slice(0, 12)) && change.text.includes(digestA.slice(0, 12))));
  assert.equal(withB.canSeal, false);
  expectNotGreen(assert, withB);
  const gateB = gateDecision(withB);
  assert.equal(gateB.result, false);
  assert.match(gateB.errorMessage, /different package/i);
  assert.doesNotMatch(gateB.errorMessage, /no longer present/i);
  assert.doesNotMatch(gateB.errorMessage, /Receipt broken/i);

  // A back: Verified, seal intact, Done allowed.
  const withA = present(releaseInput({
    reports,
    receipt: sealed,
    packageBinding: {
      requested: true,
      result: { ok: true, digest: digestA, predicate: { result: 'PASSED' }, subjectName: 'rr-ship.zip' },
    },
  }));
  assert.equal(withA.headline, HEADLINES.verified);
  assert.equal(withA.receiptState, 'intact');
  assert.equal(withA.canSeal, false);
  assert.equal(gateDecision(withA).result, true);
});

test('sealed then missing or untrusted package evidence is Can\'t verify (panel and gate)', () => {
  const digestA = sha256Hex(Buffer.from('package-a'));
  const reports = [report({ buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-09T12:00:00.000+0000' })];
  const sealed = buildFingerprint({
    release: { id: '100', key: 'RCPT-1', buildRaw: 'a91f' },
    reports,
    verifier: { accountId: 'acct-1', displayName: 'Ada' },
    sealedAt: '2026-12-09T12:05:00.000Z',
    packageDigest: digestA,
  });

  for (const result of [
    { ok: false, code: 'missing_attestation', digest: digestA, detail: 'No signed QA attestation was found for this package.' },
    { ok: false, code: 'untrusted', digest: digestA, detail: 'The attestation is not trusted as a GitHub Actions signature for the expected workflow.' },
    { ok: false, code: 'not_ready', digest: digestA, detail: 'Package binding is not configured with a trusted GitHub Actions signer yet.' },
  ]) {
    const presented = present(releaseInput({
      reports,
      receipt: sealed,
      packageBinding: { requested: true, result },
    }));
    assert.equal(presented.headline, HEADLINES.cantVerify, result.code);
    assert.notEqual(presented.headline, HEADLINES.receiptBroken, result.code);
    expectNotGreen(assert, presented);
    const gate = gateDecision(presented);
    assert.equal(gate.result, false, result.code);
    assert.match(gate.errorMessage, /Can'?t verify/i, result.code);
  }
});
