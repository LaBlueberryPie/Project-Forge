import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  interpretAttachmentDownload,
  interpretAttestationDownload,
  sha256Hex,
} from '../src/package-binding.js';
import { present, gateDecision } from '../src/present.js';
import { buildFingerprint, dropsSealedPackageBinding } from '../src/receipt.js';
import { groupRollup, shortReason } from '../src/rollup.js';
import { HEADLINES } from '../src/model.js';
import { releaseInput, report } from './helpers.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Real Sigstore bundle JSON from cli/cli (a provenance bundle; used only as a JSON body here).
const attestationBytes = readFileSync(join(root, 'fixtures/attestations/cli-cli-provenance.sigstore.json'));

// ---------------------------------------------------------------------------
// Bug 1: an attached rr-qa.sigstore.json is JSON and must not be rejected as a
// JSON error body. The package download keeps that protection.
// ---------------------------------------------------------------------------

test('attestation download accepts a JSON body (application/json and octet-stream)', () => {
  for (const contentType of ['application/json', 'application/json; charset=utf-8', 'application/octet-stream', '']) {
    const att = interpretAttestationDownload({ status: 200, contentType, bytes: attestationBytes });
    assert.equal(att.ok, true, `attestation content-type ${contentType || '(none)'}`);
    assert.equal(typeof att.bundle, 'object');
    assert.ok(att.bundle.dsseEnvelope || att.bundle.mediaType, 'parsed Sigstore bundle');

    // The package path still rejects the same JSON body.
    const pkg = interpretAttachmentDownload({ status: 200, contentType, bytes: attestationBytes });
    assert.equal(pkg.ok, false, `package content-type ${contentType || '(none)'}`);
  }
});

test('attestation download tolerates a UTF-8 BOM', () => {
  const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), attestationBytes]);
  assert.equal(interpretAttestationDownload({ status: 200, contentType: 'application/json', bytes: withBom }).ok, true);
});

test('attestation download: invalid JSON, non-object JSON, redirects, HTTP errors, empty → not ok', () => {
  const invalid = interpretAttestationDownload({ status: 200, contentType: 'application/json', bytes: Buffer.from('{not json') });
  assert.equal(invalid.ok, false);
  assert.match(invalid.detail, /could not be parsed as JSON/);

  assert.equal(interpretAttestationDownload({ status: 200, bytes: Buffer.from('[1,2]') }).ok, false);
  assert.equal(interpretAttestationDownload({ status: 200, bytes: Buffer.from('null') }).ok, false);
  assert.equal(interpretAttestationDownload({ status: 303, bytes: attestationBytes }).ok, false);
  assert.equal(interpretAttestationDownload({ status: 404, bytes: attestationBytes }).ok, false);
  assert.equal(interpretAttestationDownload({ status: 200, bytes: Buffer.alloc(0) }).ok, false);
});

test('package download still rejects JSON error bodies and accepts zip bytes', () => {
  assert.equal(interpretAttachmentDownload({
    status: 200,
    contentType: 'application/json',
    bytes: Buffer.from('{"errorMessages":["Attachment not found"]}'),
  }).ok, false);
  assert.equal(interpretAttachmentDownload({
    status: 200,
    contentType: 'application/octet-stream',
    bytes: Buffer.from('{"errorMessages":["Attachment not found"]}'),
  }).ok, false);
  assert.equal(interpretAttachmentDownload({
    status: 200,
    contentType: 'application/zip',
    bytes: readFileSync(join(root, 'demo/packages/rr-ship-a.zip')),
  }).ok, true);
});

test('load.js routes the attestation download through the attestation interpreter', () => {
  const source = readFileSync(join(root, 'src/load.js'), 'utf8');
  assert.match(source, /downloadAttachment\(att\.id, accountId, \{ kind: 'attestation' \}\)/);
  assert.match(source, /kind === 'attestation'\s*\?\s*interpretAttestationDownload/);
  assert.match(source, /bundle = raw\.bundle;/);
});

// ---------------------------------------------------------------------------
// Bug 2: removing the package after a package-bound seal must not allow a
// re-seal that drops the binding.
// ---------------------------------------------------------------------------

const digestA = sha256Hex(readFileSync(join(root, 'demo/packages/rr-ship-a.zip')));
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

function rollupRowFor(presented) {
  return {
    key: presented.release.key,
    summary: presented.release.summary,
    fixVersions: presented.release.fixVersions,
    headline: presented.headline,
    reason: presented.headline === HEADLINES.verified && presented.receiptState === 'intact' ? '' : shortReason(presented.detail),
    tone: presented.tone,
    lozenge: presented.lozenge,
    lozengeText: presented.lozengeText,
    receiptState: presented.receiptState,
  };
}

test('sealed with A, then rr-ship.zip removed: Can\'t verify, no seal, gate blocks (panel, gate, rollup)', () => {
  const sealed = sealedWith(digestA);
  for (const packageBinding of [{ requested: false }, null]) {
    const removed = present(releaseInput({ reports, receipt: sealed, packageBinding }));
    assert.equal(removed.headline, HEADLINES.cantVerify);
    assert.equal(removed.lozengeText, "Can't verify");
    assert.notEqual(removed.tone, 'success');
    assert.equal(removed.canSeal, false, 'no "Seal a new receipt" without a package');
    assert.equal(
      removed.detail,
      `The receipt was sealed with package sha256:${digestA.slice(0, 12)}…, but no package is attached now.`,
    );
    assert.equal(removed.receiptState, 'unconfirmable');

    const gate = gateDecision(removed);
    assert.equal(gate.result, false);
    assert.match(gate.errorMessage, /Can't verify/);
    assert.match(gate.errorMessage, /no package is attached now/);
    assert.doesNotMatch(gate.errorMessage, /Receipt broken/);

    const row = rollupRowFor(removed);
    assert.equal(row.lozengeText, "Can't verify");
    assert.equal(row.reason, removed.detail);
    const groups = groupRollup([row]);
    assert.equal(groups[0].settled, false);
  }
});

test('seal refuses to replace a package-bound receipt with one that has no package digest', () => {
  const sealed = sealedWith(digestA);
  const unbound = sealedWith(null);
  assert.equal(unbound.packageDigest, null);
  assert.equal(dropsSealedPackageBinding(sealed, unbound), true);
  assert.equal(dropsSealedPackageBinding(sealed, sealedWith(digestA)), false);
  // Classic receipts (never package-bound) are unaffected.
  assert.equal(dropsSealedPackageBinding(unbound, unbound), false);
  assert.equal(dropsSealedPackageBinding(null, unbound), false);

  const source = readFileSync(join(root, 'src/load.js'), 'utf8');
  const guard = source.indexOf('dropsSealedPackageBinding(loaded.receipt, fingerprint)');
  const write = source.indexOf('kvs.set(receiptStorageKey(loaded.release.id), fingerprint)');
  assert.ok(guard > 0 && write > guard, 'guard runs before the receipt is stored');
});

test('sealed with A, package A re-added: Verified, intact, Done allowed', () => {
  const sealed = sealedWith(digestA);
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
  assert.equal(restored.sealedPackageMissing, false);
  assert.equal(gateDecision(restored).result, true);
  const row = rollupRowFor(restored);
  assert.equal(row.lozengeText, 'Verified');
  assert.equal(row.reason, '');
  assert.equal(groupRollup([row])[0].settled, true);
});

test('receipt without package digest and no package: 2.15.0 behaviour unchanged', () => {
  const classicSealed = sealedWith(null);
  const classic = present(releaseInput({ reports, receipt: classicSealed }));
  const explicit = present(releaseInput({ reports, receipt: classicSealed, packageBinding: { requested: false } }));
  for (const key of ['headline', 'detail', 'liveCode', 'receiptState', 'canSeal', 'tone', 'lozengeText']) {
    assert.equal(explicit[key], classic[key], key);
  }
  assert.equal(classic.headline, HEADLINES.verified);
  assert.equal(classic.receiptState, 'intact');
  assert.equal(classic.sealedPackageMissing, false);
  assert.equal(gateDecision(classic).result, true);

  // Broken classic receipt still offers "Seal a new receipt".
  const changed = [report({ buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-10T09:00:00.000+0000' })];
  const broken = present(releaseInput({ reports: changed, receipt: classicSealed, packageBinding: { requested: false } }));
  assert.equal(broken.headline, HEADLINES.receiptBroken);
  assert.equal(broken.canSeal, true);
});
