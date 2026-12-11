/**
 * Behaviour of src/load.js for package binding, against a fake Forge host
 * (test/fake-forge.js). These replace earlier checks that matched on the text
 * of load.js: they run the real loadRelease and sealRelease.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installFakeForge } from './fake-forge.js';
import { loadRelease, sealRelease } from '../src/load.js';
import { gateDecision, present } from '../src/present.js';
import { HEADLINES, receiptStorageKey } from '../src/model.js';
import { MAX_PACKAGE_BYTES, PACKAGE_BINDING_READY } from '../src/trust/policy.js';
import { sha256Hex } from '../src/package-binding.js';
import { buildFingerprint } from '../src/receipt.js';

const PACKAGE = Buffer.from('PK\x03\x04 package a bytes');
const ship = (overrides = {}) => ({ id: '9001', filename: 'rr-ship.zip', size: PACKAGE.length, ...overrides });
const attestation = (overrides = {}) => ({ id: '9002', filename: 'rr-qa.sigstore.json', size: 2, ...overrides });
const shipOk = { 9001: { body: PACKAGE } };

async function withForge(options, run) {
  const forge = installFakeForge(options);
  try {
    return await run(forge);
  } finally {
    forge.restore();
  }
}

/** Load the release and return the binding plus what the panel and the gate would say. */
async function loadWith(options) {
  return withForge(options, async (forge) => {
    const loaded = await loadRelease('RCPT-1');
    const presented = present(loaded);
    return { forge, loaded, binding: loaded.packageBinding, presented, gate: gateDecision(presented) };
  });
}

function assertCantVerify({ presented, gate }) {
  assert.equal(presented.headline, HEADLINES.cantVerify);
  assert.equal(presented.canSeal, false);
  assert.equal(gate.result, false);
}

test('load: a release without rr-ship.zip keeps the 2.15.0 behaviour and downloads nothing', async () => {
  const { forge, binding, presented } = await loadWith({ attachments: [{ id: '1', filename: 'notes.txt', size: 3 }] });
  assert.deepEqual(binding, { requested: false });
  assert.equal(presented.headline, HEADLINES.verified);
  assert.equal(presented.canSeal, true);
  assert.equal(forge.calls.some((call) => call.path.includes('/attachment/content/')), false);
});

test('load: the package is downloaded with redirect=false and hashed', { skip: PACKAGE_BINDING_READY && 'ship flag is on' }, async () => {
  const result = await loadWith({ attachments: [ship()], downloads: shipOk });
  assert.equal(result.binding.requested, true);
  assert.equal(result.binding.packageFilename, 'rr-ship.zip');
  assert.equal(result.binding.result.digest, sha256Hex(PACKAGE));
  // Ship flag off: the bytes were read, but no signer is trusted yet.
  assert.equal(result.binding.result.code, 'not_ready');
  assert.equal(result.forge.downloadsOf('9001'), 1);
  assertCantVerify(result);
});

test('load: two rr-ship.zip attachments are ambiguous and neither is downloaded', async () => {
  const result = await loadWith({
    attachments: [ship(), ship({ id: '9003', filename: ' RR-SHIP.zip ' })],
    downloads: { ...shipOk, 9003: { body: PACKAGE } },
  });
  assert.equal(result.binding.result.code, 'ambiguous_attachment');
  assert.equal(result.forge.calls.some((call) => call.path.includes('/attachment/content/')), false);
  assertCantVerify(result);
});

test('load: a package attachment without an id cannot be read', async () => {
  const result = await loadWith({ attachments: [ship({ id: undefined })] });
  assert.equal(result.binding.result.code, 'invalid');
  assertCantVerify(result);
});

test('load: an oversized or empty package is refused from Jira metadata, without downloading it', async () => {
  for (const [size, code] of [[MAX_PACKAGE_BYTES + 1, 'too_large'], [0, 'empty_package']]) {
    const result = await loadWith({ attachments: [ship({ size })], downloads: shipOk });
    assert.equal(result.binding.result.code, code);
    assert.equal(result.binding.packageFilename, 'rr-ship.zip');
    assert.equal(result.forge.downloadsOf('9001'), 0, `${code}: no download`);
    assertCantVerify(result);
  }
});

test('load: downloaded bytes must match the size Jira listed', async () => {
  const result = await loadWith({ attachments: [ship({ size: PACKAGE.length + 1 })], downloads: shipOk });
  assert.equal(result.binding.result.code, 'size_mismatch');
  assertCantVerify(result);
});

test('load: a failed, redirected, JSON or empty package download is never hashed', async () => {
  const cases = {
    'HTTP 404': {},
    'HTTP 500': { 9001: { status: 500, body: 'oops' } },
    redirect: { 9001: () => new Response(null, { status: 303, headers: { location: 'https://example.invalid/x' } }) },
    'JSON content-type': { 9001: { body: PACKAGE, contentType: 'application/json' } },
    'JSON error body': { 9001: { body: ' {"errorMessages":["no"]}' } },
    'empty body': { 9001: { body: '' } },
  };
  for (const [name, downloads] of Object.entries(cases)) {
    const result = await loadWith({ attachments: [ship({ size: undefined })], downloads });
    assert.equal(result.binding.result.ok, false, name);
    assert.equal(result.binding.result.code, 'invalid', name);
    assert.equal(result.binding.result.digest, undefined, `${name}: nothing hashed`);
    assert.match(result.binding.result.detail, /package attachment/, name);
    assertCantVerify(result);
  }
});

test('load: a thrown read fails closed', async () => {
  const result = await loadWith({
    attachments: [ship()],
    downloads: { 9001: () => { throw new Error('socket hang up'); } },
  });
  assert.equal(result.binding.result.code, 'invalid');
  assertCantVerify(result);
});

test('load: the attestation download goes through the attestation interpreter (a JSON body is accepted)', { skip: PACKAGE_BINDING_READY && 'ship flag is on' }, async () => {
  // The package interpreter would reject this JSON body; the attestation one must not.
  const result = await loadWith({
    attachments: [ship(), attestation()],
    downloads: { ...shipOk, 9002: { body: '{}', contentType: 'application/json' } },
  });
  assert.equal(result.forge.downloadsOf('9002'), 1);
  assert.equal(result.binding.result.code, 'not_ready', 'reached verification with the attached bundle');
  assertCantVerify(result);
});

test('load: an ambiguous, unreadable or non-JSON attestation attachment is Can\'t verify', async () => {
  const ambiguous = await loadWith({
    attachments: [ship(), attestation(), attestation({ id: '9004' })],
    downloads: shipOk,
  });
  assert.equal(ambiguous.binding.result.code, 'ambiguous_attachment');
  assert.equal(ambiguous.binding.packageFilename, 'rr-ship.zip');
  assertCantVerify(ambiguous);

  for (const [name, entry, pattern] of [
    ['HTTP 403', { status: 403, body: 'no' }, /rr-qa\.sigstore\.json attachment could not be read \(HTTP 403\)/],
    ['not JSON', { body: 'PK\x03\x04' }, /could not be parsed as JSON/],
    ['JSON array', { body: '[]' }, /is not a Sigstore bundle/],
  ]) {
    const result = await loadWith({ attachments: [ship(), attestation()], downloads: { ...shipOk, 9002: entry } });
    assert.equal(result.binding.result.code, 'invalid', name);
    assert.match(result.binding.result.detail, pattern, name);
    assertCantVerify(result);
  }
});

test('seal: a plain release seals, and the stored receipt records no package digest', async () => {
  await withForge({}, async (forge) => {
    const sealed = await sealRelease('RCPT-1', 'acc-1');
    assert.equal(sealed.ok, true);
    assert.equal(sealed.presented.receiptState, 'intact');
    const stored = forge.store.get(receiptStorageKey('100'));
    assert.equal(stored.packageDigest, null);
    assert.equal(stored.verifierDisplayName, 'Rae Releaser');
    assert.equal(gateDecision(present(await loadRelease('RCPT-1'))).result, true);
  });
});

test('seal: a receipt sealed with a package is never replaced once the package is gone', async () => {
  const digest = sha256Hex(PACKAGE);
  const store = new Map();
  // Seal a plain receipt first to get real report fields, then bind it to a package.
  await withForge({ store }, () => sealRelease('RCPT-1', 'acc-1'));
  const plain = store.get(receiptStorageKey('100'));
  const bound = { ...plain, packageDigest: digest };
  store.set(receiptStorageKey('100'), bound);

  await withForge({ store }, async () => {
    const presented = present(await loadRelease('RCPT-1'));
    assert.equal(presented.headline, HEADLINES.cantVerify);
    assert.equal(presented.sealedPackageMissing, true);
    assert.match(presented.detail, new RegExp(`sealed with package sha256:${digest.slice(0, 12)}…, but no package is attached now`));
    assert.equal(gateDecision(presented).result, false);

    const attempt = await sealRelease('RCPT-1', 'acc-1');
    assert.equal(attempt.ok, false);
    assert.deepEqual(store.get(receiptStorageKey('100')), bound, 'stored receipt untouched');
  });
});

test('seal: buildFingerprint keeps the package digest it is given', () => {
  const receipt = buildFingerprint({
    release: { id: '100', buildRaw: 'a91f' },
    reports: [],
    verifier: { accountId: 'acc-1', displayName: 'Rae Releaser' },
    sealedAt: '2026-12-10T00:00:00.000Z',
    packageDigest: sha256Hex(PACKAGE),
  });
  assert.equal(receipt.packageDigest, sha256Hex(PACKAGE));
});
