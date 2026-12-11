import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assessPackageBytes,
  evaluateStatement,
  extractStatement,
  interpretAttachmentDownload,
  packageBindingRequested,
  selectAttestationAttachment,
  selectPackageAttachment,
  sha256Hex,
  verifyPackageQa,
} from '../src/package-binding.js';
import { present, gateDecision } from '../src/present.js';
import { buildFingerprint } from '../src/receipt.js';
import { groupRollup, shortReason } from '../src/rollup.js';
import { HEADLINES } from '../src/model.js';
import { MAX_PACKAGE_BYTES, QA_PREDICATE_TYPE } from '../src/trust/policy.js';
import { expectNotGreen, releaseInput, report } from './helpers.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const provenanceBundle = JSON.parse(
  readFileSync(join(root, 'fixtures/attestations/cli-cli-provenance.sigstore.json'), 'utf8'),
);
const knownDigest = readFileSync(join(root, 'fixtures/attestations/cli-cli-artifact.sha256'), 'utf8').trim().split(/\s+/)[0];
const cliPolicy = {
  subjectAlternativeName: /^https:\/\/github\.com\/cli\/cli\/\.github\/workflows\/.+/,
  extensions: { issuer: 'https://token.actions.githubusercontent.com' },
};
const wrongWorkflowPolicy = {
  subjectAlternativeName: /^https:\/\/github\.com\/evil\/evil\/\.github\/workflows\/.+/,
  extensions: { issuer: 'https://token.actions.githubusercontent.com' },
};

test('several rr-ship.zip attachments are ambiguous and fail closed', () => {
  const attachments = [
    { id: '1', filename: 'rr-ship.zip', size: 10 },
    { id: '2', filename: 'RR-SHIP.ZIP', size: 11 },
  ];
  assert.equal(packageBindingRequested(attachments), true);
  const picked = selectPackageAttachment(attachments);
  assert.equal(picked.ok, false);
  assert.equal(picked.code, 'ambiguous_attachment');
  assert.match(picked.detail, /More than one attachment/i);

  const presented = present(releaseInput({
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
    packageBinding: { requested: true, result: { ok: false, code: picked.code, detail: picked.detail } },
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  expectNotGreen(assert, presented);
  assert.equal(gateDecision(presented).result, false);
});

test('several rr-qa.sigstore.json attachments are ambiguous', () => {
  const picked = selectAttestationAttachment([
    { id: '1', filename: 'rr-qa.sigstore.json' },
    { id: '2', filename: 'rr-qa.sigstore.json' },
  ]);
  assert.equal(picked.ok, false);
  assert.equal(picked.code, 'ambiguous_attachment');
});

test('empty and oversized packages fail closed before verify', () => {
  assert.equal(assessPackageBytes(Buffer.alloc(0)).code, 'empty_package');
  assert.equal(assessPackageBytes(undefined, 0).code, 'empty_package');
  assert.equal(assessPackageBytes(undefined, MAX_PACKAGE_BYTES + 1).code, 'too_large');
  assert.equal(assessPackageBytes(Buffer.alloc(MAX_PACKAGE_BYTES + 1)).code, 'too_large');
  assert.equal(assessPackageBytes(Buffer.from('ok'), 100).ok, true);

  for (const result of [
    { ok: false, code: 'empty_package', detail: 'The package attachment is empty, so the bytes about to ship cannot be verified.' },
    { ok: false, code: 'too_large', detail: `The package attachment is larger than the ${MAX_PACKAGE_BYTES} byte limit, so it cannot be verified in this app.` },
  ]) {
    const presented = present(releaseInput({
      reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
      packageBinding: { requested: true, result },
    }));
    assert.equal(presented.headline, HEADLINES.cantVerify, result.code);
    expectNotGreen(assert, presented);
  }
});

test('attachment download HTTP error, redirect, and JSON body never go green', () => {
  assert.equal(interpretAttachmentDownload({ status: 404, bytes: Buffer.from('x') }).ok, false);
  assert.equal(interpretAttachmentDownload({ status: 303, bytes: Buffer.from('x') }).ok, false);
  assert.equal(interpretAttachmentDownload({ status: 200, bytes: Buffer.alloc(0) }).ok, false);
  assert.equal(interpretAttachmentDownload({
    status: 200,
    contentType: 'application/json',
    bytes: Buffer.from('{"url":"https://example.invalid"}'),
  }).ok, false);
  assert.equal(interpretAttachmentDownload({
    status: 200,
    contentType: 'application/octet-stream',
    bytes: Buffer.from('{"url":"https://example.invalid"}'),
  }).ok, false);
  assert.equal(interpretAttachmentDownload({
    status: 200,
    contentType: 'application/octet-stream',
    bytes: Buffer.from('PK'),
  }).ok, true);

  const presented = present(releaseInput({
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
    packageBinding: {
      requested: true,
      result: {
        ok: false,
        code: 'invalid',
        detail: 'The package attachment could not be read (HTTP 500), so the bytes about to ship cannot be verified.',
      },
    },
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  expectNotGreen(assert, presented);
  assert.equal(gateDecision(presented).result, false);
});

test('invalid JSON attestation and provenance-only attestation fail closed', () => {
  const badJson = verifyPackageQa({
    packageBytes: Buffer.from('package-a'),
    bundle: '{not-json',
    policy: cliPolicy,
  });
  assert.equal(badJson.ok, false);
  assert.equal(badJson.code, 'invalid');

  const provenanceAsQa = verifyPackageQa({
    packageBytes: Buffer.alloc(32), // bytes unused once statement rejects; digest still computed
    bundle: provenanceBundle,
    policy: cliPolicy,
  });
  // Signature may verify for cli/cli, but predicate must still be rejected as provenance.
  assert.equal(provenanceAsQa.ok, false);
  assert.equal(provenanceAsQa.code, 'wrong_predicate');
  assert.match(provenanceAsQa.detail, /provenance/i);
});

test('valid signature from a different workflow is untrusted', () => {
  const result = verifyPackageQa({
    packageBytes: Buffer.alloc(32),
    bundle: provenanceBundle,
    policy: wrongWorkflowPolicy,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'untrusted');
});

test('sealed A → remove package → re-add A', () => {
  const digestA = sha256Hex(Buffer.from('package-a'));
  const reports = [report({ buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-09T12:00:00.000+0000' })];
  const sealed = buildFingerprint({
    release: { id: '100', key: 'RCPT-1', buildRaw: 'a91f' },
    reports,
    verifier: { accountId: 'acct-1', displayName: 'Ada' },
    sealedAt: '2026-12-09T12:05:00.000Z',
    packageDigest: digestA,
  });

  const removed = present(releaseInput({
    reports,
    receipt: sealed,
    packageBinding: { requested: false },
  }));
  // Package-bound seal with the package removed: fail closed. Can't verify, and no
  // re-seal without a package (a re-seal would drop the package binding).
  assert.equal(removed.headline, HEADLINES.cantVerify);
  assert.notEqual(removed.tone, 'success');
  assert.match(removed.detail, /no package is attached now/);
  assert.equal(removed.canSeal, false);
  assert.equal(gateDecision(removed).result, false);
  assert.match(gateDecision(removed).errorMessage, /Can't verify/);
  assert.doesNotMatch(gateDecision(removed).errorMessage, /Receipt broken/i);

  const restored = present(releaseInput({
    reports,
    receipt: sealed,
    packageBinding: {
      requested: true,
      result: { ok: true, digest: digestA, predicate: { result: 'PASSED' }, subjectName: 'rr-ship.zip' },
    },
  }));
  assert.equal(restored.headline, HEADLINES.verified);
  assert.equal(restored.receiptState, 'intact');
  assert.equal(gateDecision(restored).result, true);
});

test('releases without rr-ship.zip match the classic verified path (2.15.0 behaviour)', () => {
  const classic = present(releaseInput({
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
  }));
  const explicit = present(releaseInput({
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
    packageBinding: { requested: false },
  }));
  for (const key of ['headline', 'detail', 'liveCode', 'receiptState', 'canSeal', 'tone', 'appearance', 'lozengeText']) {
    assert.equal(explicit[key], classic[key], key);
  }
  assert.equal(classic.headline, HEADLINES.verified);
  assert.doesNotMatch(classic.detail, /package|attestation|sha256/i);

  const brokenClassic = present(releaseInput({
    reports: [report({ buildRaw: '7b42', resultRaw: 'Passed' })],
  }));
  const brokenExplicit = present(releaseInput({
    reports: [report({ buildRaw: '7b42', resultRaw: 'Passed' })],
    packageBinding: { requested: false },
  }));
  assert.equal(brokenClassic.headline, HEADLINES.differentBuild);
  assert.equal(brokenExplicit.headline, brokenClassic.headline);
  assert.equal(brokenExplicit.detail, brokenClassic.detail);
});

test('project page rollup keeps the package verdict', () => {
  const presented = present(releaseInput({
    reports: [report({ buildRaw: 'a91f', resultRaw: 'Passed' })],
    packageBinding: {
      requested: true,
      result: {
        ok: false,
        code: 'digest_mismatch',
        detail: 'The signed QA evidence belongs to a different package. The attestation is still valid, but its subject digest does not match the bytes about to ship.',
        digest: sha256Hex(Buffer.from('package-b')),
      },
    },
  }));
  const row = {
    key: presented.release.key,
    summary: presented.release.summary,
    fixVersions: presented.release.fixVersions,
    headline: presented.headline,
    reason: shortReason(presented.detail),
    tone: presented.tone,
    lozenge: presented.lozenge,
    lozengeText: presented.lozengeText,
    receiptState: presented.receiptState,
  };
  assert.equal(row.headline, HEADLINES.packageMismatch);
  assert.match(row.reason, /different package/i);
  assert.equal(row.lozengeText, 'Not verified');
  const groups = groupRollup([row]);
  assert.equal(groups[0].settled, false);
  assert.equal(groups[0].rows[0].headline, HEADLINES.packageMismatch);
});

test('bundled demo attestation path stays null until the real file is wired (fixture only in tests)', async () => {
  const { loadBundledDemoAttestation } = await import('../src/package-binding.js');
  const { PACKAGE_BINDING_READY } = await import('../src/trust/policy.js');
  // Once the real attestation is installed, ship-state.test.js covers it.
  if (!PACKAGE_BINDING_READY) assert.equal(loadBundledDemoAttestation(), null);

  // Simulate a QA statement shaped like the future bundled attestation — tests only.
  // Do not commit a fake Sigstore bundle as the demo attestation.
  const fixtureStatement = {
    subject: [{ name: 'rr-ship.zip', digest: { sha256: knownDigest } }],
    predicateType: QA_PREDICATE_TYPE,
    predicate: { result: 'PASSED', configuration: [] },
  };
  const evaluated = evaluateStatement(fixtureStatement, knownDigest);
  assert.equal(evaluated.ok, true);
  assert.notEqual(extractStatement(provenanceBundle).predicateType, QA_PREDICATE_TYPE);
});
