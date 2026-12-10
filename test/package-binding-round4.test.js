import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assessDownloadedPackageSize,
  evaluateStatement,
  interpretAttachmentDownload,
  sha256Hex,
} from '../src/package-binding.js';
import { present, gateDecision } from '../src/present.js';
import {
  buildFingerprint,
  compareReceipt,
  dropsSealedPackageBinding,
  sealedPackageDigest,
} from '../src/receipt.js';
import { HEADLINES } from '../src/model.js';
import {
  QA_PREDICATE_TYPE,
  PACKAGE_BINDING_READY,
  buildSignerPolicy,
  GITHUB_ACTIONS_ISSUER,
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
    predicate: { result: 'PASSED', configuration: [] },
    ...overrides,
  };
}

// --- 1. compareReceipt hex case ---

test('suspicion 1: sealed uppercase digest vs lowercase current is intact, not Receipt broken', () => {
  const sealed = sealedWith(digestA.toUpperCase());
  assert.equal(typeof sealed.packageDigest, 'string');
  assert.equal(sealed.packageDigest, digestA.toUpperCase());
  const compared = compareReceipt(sealed, {
    buildRaw: 'a91f',
    reports,
    packageDigest: digestA, // sha256Hex form
  });
  assert.equal(compared.intact, true, 'hex case alone must not look like a package change');
  assert.equal(compared.changes.length, 0);

  const changed = compareReceipt(sealed, {
    buildRaw: 'a91f',
    reports,
    packageDigest: digestB,
  });
  assert.equal(changed.intact, false);
  assert.match(changed.changes[0].text, /not the package the receipt was sealed with/);
});

// --- 2. JSON error body with whitespace / BOM / array ---

test('suspicion 2: JSON error bodies with BOM, leading whitespace, or array are not hashed', () => {
  const errObj = Buffer.from('{"errorMessages":["not found"],"errors":{}}');
  const cases = [
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), errObj]),
    Buffer.from(`\n\t ${errObj.toString('utf8')}`),
    Buffer.from('\r\n{"errorMessages":["x"]}'),
    Buffer.from('[{"errorMessages":["x"]}]'),
    Buffer.from('  [{"errors":{}}]'),
  ];
  for (const bytes of cases) {
    const read = interpretAttachmentDownload({
      status: 200,
      contentType: 'application/octet-stream',
      bytes,
    });
    assert.equal(read.ok, false, `should reject JSON-looking body starting ${bytes.slice(0, 8).toString('hex')}`);
    assert.match(read.detail, /could not be read/);
  }

  // With a matching-looking attestation subject path: hashing the error would
  // yield digest_mismatch ("different package"). Rejecting the download keeps Can't verify.
  const rejected = interpretAttachmentDownload({
    status: 200,
    contentType: 'application/zip',
    bytes: Buffer.from('\n{"errorMessages":["Attachment not found"]}'),
  });
  assert.equal(rejected.ok, false);
  const presented = present(releaseInput({
    reports,
    packageBinding: {
      requested: true,
      result: { ok: false, code: 'invalid', detail: rejected.detail },
    },
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  assert.doesNotMatch(presented.detail, /different package/i);

  // Real zip magic still accepted.
  const zip = interpretAttachmentDownload({
    status: 200,
    contentType: 'application/zip',
    bytes: Buffer.from('PK\x03\x04binary-not-json'),
  });
  assert.equal(zip.ok, true);
});

// --- 3. non-numeric size metadata ---

test('suspicion 3: non-numeric Jira size metadata is skipped (byte-length checks still apply)', () => {
  const bytes = Buffer.from('PK package');
  assert.equal(assessDownloadedPackageSize(bytes, '12KB').ok, true);
  assert.equal(assessDownloadedPackageSize(bytes, 'not-a-number').ok, true);
  assert.equal(assessDownloadedPackageSize(bytes, {}).ok, true);
  // Numeric string still enforced.
  assert.equal(assessDownloadedPackageSize(bytes, String(bytes.length)).ok, true);
  assert.equal(assessDownloadedPackageSize(bytes, String(bytes.length + 1)).ok, false);
});

// --- 4. configuration ---

test('suspicion 4: workflow emits configuration; app rejects non-array configuration when present', () => {
  const workflow = readFileSync(join(root, 'demo/github/qa-attest.yml'), 'utf8');
  assert.match(workflow, /configuration:\s*\[/);
  assert.match(workflow, /name: 'build_setting'/);

  const ok = evaluateStatement(qaStatement(), digestA);
  assert.equal(ok.ok, true);

  const missing = evaluateStatement(qaStatement({
    predicate: { result: 'PASSED' }, // no configuration — unit fixtures still allowed
  }), digestA);
  assert.equal(missing.ok, true);

  for (const configuration of ['release', { name: 'build_setting' }, 1]) {
    const bad = evaluateStatement(qaStatement({
      predicate: { result: 'PASSED', configuration },
    }), digestA);
    assert.equal(bad.ok, false);
    assert.equal(bad.code, 'invalid');
    assert.match(bad.detail, /configuration/i);
  }
});

// --- 5. signerPolicy SAN / repo prefix / dot escaping ---

test('suspicion 5: buildSignerPolicy matches GitHub SAN, requires repo prefix, escapes dots', () => {
  assert.equal(PACKAGE_BINDING_READY, false);
  assert.equal(
    buildSignerPolicy({ ready: false, repo: 'o/r', workflowPath: 'o/r/.github/workflows/qa-attest.yml' }),
    null,
  );
  assert.equal(
    buildSignerPolicy({ ready: true, repo: 'evil/other', workflowPath: 'o/r/.github/workflows/qa-attest.yml' }),
    null,
    'mismatched EXPECTED_REPO must not build a policy',
  );
  assert.equal(
    buildSignerPolicy({ ready: true, repo: 'o/r', workflowPath: '' }),
    null,
  );

  const policy = buildSignerPolicy({
    ready: true,
    repo: 'staticsignal/release-receipt-demo',
    workflowPath: 'staticsignal/release-receipt-demo/.github/workflows/qa-attest.yml',
  });
  assert.ok(policy);
  assert.equal(policy.extensions.issuer, GITHUB_ACTIONS_ISSUER);
  const san = 'https://github.com/staticsignal/release-receipt-demo/.github/workflows/qa-attest.yml@refs/heads/main';
  assert.equal(policy.subjectAlternativeName.test(san), true);
  // Dot in .yml must be literal — qa-attestXyml must not match.
  const spoof = 'https://github.com/staticsignal/release-receipt-demo/.github/workflows/qa-attestXyml@refs/heads/main';
  assert.equal(policy.subjectAlternativeName.test(spoof), false);
  const otherRepo = 'https://github.com/evil/other/.github/workflows/qa-attest.yml@refs/heads/main';
  assert.equal(policy.subjectAlternativeName.test(otherRepo), false);
});

// --- 6. reseal A → verified B is allowed by dropsSealed (intended) ---

test('suspicion 6: dropsSealed allows replacing A with verified B; present only reseals when B binds', () => {
  const sealedA = sealedWith(digestA);
  assert.equal(dropsSealedPackageBinding(sealedA, sealedWith(digestB)), false, 'helper allows A→B when B has a digest');
  assert.equal(dropsSealedPackageBinding(sealedA, sealedWith(null)), true);

  // With B's own matching QA, live can be verified+bound and canSeal on broken receipt.
  const withBBound = present(releaseInput({
    reports,
    receipt: sealedA,
    packageBinding: {
      requested: true,
      result: { ok: true, digest: digestB, predicate: { result: 'PASSED' }, subjectName: 'rr-ship.zip' },
    },
  }));
  assert.equal(withBBound.headline, HEADLINES.receiptBroken);
  assert.equal(withBBound.canSeal, true, 'intentional: judge may reseal after accepting a different verified package');
  assert.match(withBBound.changes.map((c) => c.text).join(' '), /not the package the receipt was sealed with/);
});

// --- 7. seal error uses sealedPackageDigest (non-string never reaches .slice via guard) ---

test('suspicion 7: sealedPackageDigest guards non-string; dropsSealed only when string digest present', () => {
  const sealed = sealedWith(digestA);
  assert.equal(sealedPackageDigest(sealed), digestA);
  assert.equal(sealedPackageDigest({ packageDigest: { hex: digestA } }), '');
  assert.equal(dropsSealedPackageBinding({ packageDigest: { hex: digestA } }, sealedWith(null)), false);
  assert.equal(dropsSealedPackageBinding(sealed, sealedWith(null)), true);
  // Message construction site in load.js uses sealedPackageDigest — source check.
  const loadSrc = readFileSync(join(root, 'src/load.js'), 'utf8');
  assert.match(loadSrc, /sealedPackageDigest\(loaded\.receipt\)/);
  assert.doesNotMatch(loadSrc, /String\(loaded\.receipt\.packageDigest\)\.slice/);
});

// --- 8. package failure not overridden; note not duplicated ---

test('suspicion 8: package mismatch wins over unreadable receipt; verified package note not duplicated', () => {
  const malformed = {
    version: 1,
    releaseIssueId: '100',
    reports: [{ id: '200' }],
    packageDigest: { not: 'a string' },
  };
  const mismatch = present(releaseInput({
    reports,
    receipt: malformed,
    packageBinding: {
      requested: true,
      result: {
        ok: false,
        code: 'digest_mismatch',
        detail: 'The signed QA evidence belongs to a different package. The attestation is still valid, but its subject digest does not match the bytes about to ship.',
        digest: digestB,
      },
    },
  }));
  assert.equal(mismatch.headline, HEADLINES.packageMismatch);
  assert.match(mismatch.detail, /different package/i);
  assert.equal(mismatch.receipt, null);

  const verifiedBound = present(releaseInput({
    reports,
    receipt: sealedWith(digestA),
    packageBinding: {
      requested: true,
      result: { ok: true, digest: digestA, predicate: { result: 'PASSED' }, subjectName: 'rr-ship.zip' },
    },
  }));
  assert.equal(verifiedBound.headline, HEADLINES.verified);
  assert.match(verifiedBound.detail, /Package bytes match the signed QA attestation/);
  assert.equal(verifiedBound.note, null, 'package sentence must not also appear in note when already in detail');

  const sealReady = present(releaseInput({
    reports,
    packageBinding: {
      requested: true,
      result: { ok: true, digest: digestA, predicate: { result: 'PASSED' }, subjectName: 'rr-ship.zip' },
    },
  }));
  assert.equal(sealReady.canSeal, true);
  assert.match(sealReady.detail, /Package bytes match/);
  assert.match(sealReady.note, /Seal a receipt/);
  assert.match(sealReady.note, /Package bytes match/);
});

test('suspicion 8b: early cantVerify still carries packageBinding for the gate', () => {
  const presented = present(releaseInput({
    reports: [report({ accessible: false, unresolved: true, buildRaw: null, resultRaw: null })],
    packageBinding: {
      requested: true,
      result: { ok: false, code: 'not_ready', detail: 'Package binding is not configured with a trusted GitHub Actions signer yet.' },
    },
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  assert.equal(presented.packageBinding?.requested, true);
  const gate = gateDecision(presented);
  assert.equal(gate.result, false);
  assert.match(gate.errorMessage, /Can't verify/);
});

// --- 9. gate and panel share loadRelease → present ---

test('suspicion 9: validator and panel both use loadRelease + present; issue fields include attachment', () => {
  const validator = readFileSync(join(root, 'src/validator.js'), 'utf8');
  assert.match(validator, /loadRelease/);
  assert.match(validator, /present\(/);
  assert.match(validator, /gateDecision/);
  const assemble = readFileSync(join(root, 'src/assemble.js'), 'utf8');
  assert.match(assemble, /'attachment'/);
  const loadSrc = readFileSync(join(root, 'src/load.js'), 'utf8');
  assert.match(loadSrc, /readPackageBinding/);
  assert.match(loadSrc, /issue\?\.fields\?\.attachment/);
});

// --- 10. frontend renders present() fields without touching packageBinding ---

test('suspicion 10: frontend uses headline/detail/note only; no crash paths on package fields', () => {
  const panel = readFileSync(join(root, 'src/frontend/index.jsx'), 'utf8');
  assert.match(panel, /receipt\.headline/);
  assert.match(panel, /receipt\.detail/);
  assert.match(panel, /receipt\.note/);
  assert.doesNotMatch(panel, /packageBinding/);
  assert.doesNotMatch(panel, /packageDigest/);
  const rollup = readFileSync(join(root, 'src/frontend/rollup.jsx'), 'utf8');
  assert.match(rollup, /row\.lozenge/);
  assert.doesNotMatch(rollup, /packageBinding/);
});

// --- constraints ---

test('round4 constraints: PACKAGE_BINDING_READY false; demo-qa null; demo checksums', () => {
  assert.equal(PACKAGE_BINDING_READY, false);
  const demoQa = readFileSync(join(root, 'src/trust/demo-qa.js'), 'utf8');
  assert.match(demoQa, /export default null/);
  const sums = readFileSync(join(root, 'demo/packages/SHA256SUMS'), 'utf8');
  const hexOf = (name) => createHash('sha256').update(readFileSync(join(root, 'demo/packages', name))).digest('hex');
  for (const name of ['package-a.zip', 'package-b.zip']) {
    const hex = hexOf(name);
    assert.equal(existsSync(join(root, 'demo/packages', name)), true);
    assert.ok(sums.split(/\r?\n/).some((line) => line.startsWith(`${hex}  ${name}`) || line.startsWith(`${hex} ${name}`)), `${name} missing from SHA256SUMS`);
  }
  // rr-ship-* copies used in the sealed A→B→A demo must match package A/B bytes.
  assert.equal(hexOf('rr-ship-a.zip'), hexOf('package-a.zip'));
  assert.equal(hexOf('rr-ship-b.zip'), hexOf('package-b.zip'));
});
