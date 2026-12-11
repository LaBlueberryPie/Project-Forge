/**
 * Found by test/fail-closed.property.test.js: a receipt sealed without a
 * package, followed by a valid rr-ship.zip attached later, used to read
 * Verified / intact and open the Done gate, although no receipt recorded that
 * package. The package could then be swapped for another attested one with no
 * "receipt broken".
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { gateDecision, present } from '../src/present.js';
import { buildFingerprint } from '../src/receipt.js';
import { sha256Hex } from '../src/package-binding.js';
import { HEADLINES } from '../src/model.js';
import { releaseInput, report } from './helpers.js';

const digestA = sha256Hex(Buffer.from('package-a'));
const digestB = sha256Hex(Buffer.from('package-b'));
const reports = [report({ buildRaw: 'a91f', resultRaw: 'Passed' })];
const base = releaseInput({ reports });
const seal = (packageDigest) => buildFingerprint({
  release: base.release,
  reports,
  verifier: { accountId: 'acc-1', displayName: 'Rae Releaser' },
  sealedAt: '2026-12-09T13:00:00.000Z',
  packageDigest,
});
const bound = (digest) => ({ requested: true, result: { ok: true, digest }, packageFilename: 'rr-ship.zip' });
const view = (receipt, packageBinding) => {
  const presented = present(releaseInput({ reports, receipt, packageBinding }));
  return { presented, gate: gateDecision(presented) };
};

test('a package attached after a package-less seal breaks the receipt and blocks Done', () => {
  const { presented, gate } = view(seal(null), bound(digestA));
  assert.equal(presented.headline, HEADLINES.receiptBroken);
  assert.equal(presented.receiptState, 'broken');
  assert.deepEqual(presented.changes.map((change) => change.text), [
    `A package, sha256:${digestA.slice(0, 12)}…, is attached now, but the receipt was sealed without one.`,
  ]);
  assert.equal(gate.result, false);
  assert.match(gate.errorMessage, /Receipt broken: A package, sha256:[0-9a-f]{12}…, is attached now, but the receipt was sealed without one\./);
});

test('re-sealing records the package; from then on a swap is a different package', () => {
  const stale = view(seal(null), bound(digestA));
  assert.equal(stale.presented.canSeal, true, 'the evidence and the package verify, so a new seal is offered');

  const resealed = view(seal(digestA), bound(digestA));
  assert.equal(resealed.presented.headline, HEADLINES.verified);
  assert.equal(resealed.presented.receiptState, 'intact');
  assert.deepEqual(resealed.gate, { result: true });

  const swapped = view(seal(digestA), bound(digestB));
  assert.equal(swapped.gate.result, false);
  assert.ok(swapped.presented.changes.some((change) => /is not the package the receipt was sealed with/.test(change.text)));
});

test('a package-less receipt is unaffected when no package is attached', () => {
  for (const binding of [null, { requested: false }]) {
    const { presented, gate } = view(seal(null), binding);
    assert.equal(presented.headline, HEADLINES.verified);
    assert.equal(presented.receiptState, 'intact');
    assert.deepEqual(gate, { result: true });
  }
});

test('a result that is truthy but not exactly true is not a verified package', () => {
  for (const ok of ['yes', 1, {}, []]) {
    const { presented, gate } = view(null, { requested: true, result: { ok, digest: digestA } });
    assert.equal(presented.headline, HEADLINES.cantVerify, String(ok));
    assert.equal(presented.canSeal, false);
    assert.equal(gate.result, false);
  }
});
