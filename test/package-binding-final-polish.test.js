import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  packageBindingVerdict,
  sha256Hex,
  verifyPackageQa,
} from '../src/package-binding.js';
import { present, gateDecision } from '../src/present.js';
import { HEADLINES } from '../src/model.js';
import { PACKAGE_BINDING_READY } from '../src/trust/policy.js';
import demoQa from '../src/trust/demo-qa.js';
import { releaseInput, report } from './helpers.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const digestA = sha256Hex(Buffer.from('package-a'));
const reports = [report({ buildRaw: 'a91f', resultRaw: 'Passed', updated: '2026-12-01T12:00:00.000Z' })];

test('final polish: not_ready wins over missing_attestation while ship flag is off', { skip: PACKAGE_BINDING_READY && 'ship flag is on: covered by the ship-state test' }, () => {
  assert.equal(PACKAGE_BINDING_READY, false);
  assert.equal(demoQa, null);
  const result = verifyPackageQa({ packageBytes: Buffer.from('package-a'), bundle: null });
  assert.equal(result.code, 'not_ready');
  assert.match(result.detail, /not configured/i);
  assert.doesNotMatch(result.detail, /Attach rr-qa|ship the demo attestation/i);

  const presented = present(releaseInput({
    reports,
    packageBinding: { requested: true, result },
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  assert.equal(presented.detail, result.detail);
  const gate = gateDecision(presented);
  assert.equal(gate.result, false);
  assert.equal((gate.errorMessage.match(/Can't verify/g) || []).length, 1);
  assert.match(gate.errorMessage, /not configured/i);
});

test('final polish: gate strips a leading Can\'t verify from package detail', () => {
  const presented = present(releaseInput({
    reports,
    packageBinding: {
      requested: true,
      result: {
        ok: false,
        code: 'not_ready',
        detail: "Can't verify. Package binding is not configured with a trusted GitHub Actions signer yet.",
        digest: digestA,
      },
    },
  }));
  assert.equal(presented.headline, HEADLINES.cantVerify);
  const gate = gateDecision(presented);
  assert.equal(gate.result, false);
  assert.equal((gate.errorMessage.match(/Can't verify/g) || []).length, 1);
  assert.match(gate.errorMessage, /not configured/i);
});

test('final polish: ok without a digest is Can\'t verify, not a crash', () => {
  for (const bad of [
    { ok: true },
    { ok: true, digest: null },
    { ok: true, digest: '' },
    { ok: true, digest: '   ' },
    { ok: true, digest: 12 },
  ]) {
    const bound = packageBindingVerdict(bad);
    assert.equal(bound.code, 'cant_verify_package', JSON.stringify(bad));
    assert.equal(bound.headline, HEADLINES.cantVerify);
    const presented = present(releaseInput({
      reports,
      packageBinding: { requested: true, result: bad },
    }));
    assert.equal(presented.headline, HEADLINES.cantVerify);
    assert.equal(presented.canSeal, false);
  }
});

test('final polish: BRANCH-STATUS records later rounds', () => {
  const status = readFileSync(join(root, 'demo/BRANCH-STATUS.md'), 'utf8');
  assert.match(status, /0f6b48c/);
  assert.match(status, /67a6396/);
  assert.match(status, /final polish|not_ready wins|139|14[0-9]/);
  // Package digests are not hardcoded here: the one-push workflow rebuilds the
  // packages at the demo repo's commit, so they change. ship-state.test.js
  // checks SHA256SUMS against the files instead.
});
