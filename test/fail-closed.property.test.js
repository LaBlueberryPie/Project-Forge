/**
 * Randomised fail-closed tests. Thousands of generated inputs, including
 * malformed ones, checked against rules that must hold for every input:
 * the app never throws, and never shows green, offers a seal or opens the
 * Done gate unless an independent, deliberately simple check agrees.
 *
 * The generator is seeded, so a failure is reproducible: the message names the
 * case number and seed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { gateDecision, present } from '../src/present.js';
import { buildFingerprint, compareReceipt } from '../src/receipt.js';
import {
  assessPackageBytes,
  evaluateStatement,
  interpretAttachmentDownload,
  interpretAttestationDownload,
  packageBindingVerdict,
  sha256Hex,
} from '../src/package-binding.js';
import { HEADLINES } from '../src/model.js';
import { MAX_PACKAGE_BYTES, QA_PREDICATE_TYPE, SLSA_PROVENANCE_TYPE } from '../src/trust/policy.js';
import { releaseInput, report } from './helpers.js';

const SEED = Number(process.env.RR_FUZZ_SEED || 20261211);
const CASES = Number(process.env.RR_FUZZ_CASES || 4000);

/** mulberry32: a small seeded generator, so runs are repeatable. */
function generator(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (max) => Math.floor(next() * max);
  const pick = (list) => list[int(list.length)];
  const chance = (p) => next() < p;
  return { next, int, pick, chance };
}

const DIGEST_A = sha256Hex(Buffer.from('package-a'));
const DIGEST_B = sha256Hex(Buffer.from('package-b'));
const JUNK = [undefined, null, '', 0, 1, -1, NaN, true, false, 'x', ' ', [], {}, [null], { ok: true }, { digest: {} }, 'sha256:abc', DIGEST_A.slice(0, 63)];

function forEachCase(name, body) {
  const rng = generator(SEED);
  for (let index = 0; index < CASES; index += 1) {
    try {
      body(rng, index);
    } catch (error) {
      error.message = `${name}, case ${index} of seed ${SEED}: ${error.message}`;
      throw error;
    }
  }
}

// ---------------------------------------------------------------------------
// The panel and the gate
// ---------------------------------------------------------------------------

function randomReport(rng, index) {
  return report({
    id: rng.chance(0.02) ? null : String(200 + index),
    key: `RCPT-${4 + index}`,
    accessible: !rng.chance(0.06),
    unresolved: rng.chance(0.02),
    buildRaw: rng.chance(0.9) ? rng.pick(['a91f', 'a91f', ' A91F ']) : rng.pick(['7b42', '', null]),
    resultRaw: rng.chance(0.9) ? rng.pick(['Passed', 'Passed', 'passed']) : rng.pick(['Failed', 'Skipped', '', null]),
    updated: rng.pick(['2026-12-09T12:00:00.000+0000', '2026-12-10T09:00:00.000+0000', '']),
  });
}

function randomPackageResult(rng) {
  if (rng.chance(0.5)) return { ok: true, digest: rng.pick([DIGEST_A, DIGEST_A, DIGEST_A.toUpperCase()]) };
  return rng.pick([
    { ok: true, digest: DIGEST_A },
    { ok: true, digest: DIGEST_B },
    { ok: true, digest: DIGEST_A.toUpperCase() },
    { ok: true },
    { ok: true, digest: rng.pick(JUNK) },
    { ok: false, code: 'digest_mismatch', detail: 'The signed QA evidence belongs to a different package.', digest: DIGEST_B, packageDigest: DIGEST_B },
    { ok: false, code: 'not_ready', digest: DIGEST_A, detail: 'Package binding is not configured with a trusted GitHub Actions signer yet.' },
    { ok: false, code: 'invalid', detail: rng.pick(['The package attachment could not be read.', '', null, 5]) },
    { ok: false, code: 'qa_failed', digest: DIGEST_A, detail: 'The signed QA attestation does not say the package passed (result=FAILED).' },
    { ok: 'yes', digest: DIGEST_A },
    rng.pick(JUNK),
  ]);
}

function randomInput(rng) {
  const reports = Array.from({ length: rng.pick([0, 1, 1, 1, 1, 1, 2, 2, 3]) }, (_, index) => randomReport(rng, index));
  const release = { id: '100', key: 'RCPT-1', summary: 'Release', fixVersions: [], buildRaw: rng.chance(0.9) ? rng.pick(['a91f', 'a91f', 'A91F']) : rng.pick(['', null, '7b42']) };
  const packageBinding = rng.pick([
    null, null, undefined, { requested: false },
    { requested: true, result: randomPackageResult(rng) },
    { requested: true, result: randomPackageResult(rng) },
    { requested: rng.pick(['yes', 1, null]), result: randomPackageResult(rng) },
    rng.pick(JUNK),
  ]);

  // A receipt, usually an honest one sealed from some earlier state of the same release.
  let receipt = null;
  const kind = rng.int(10);
  if (kind < 5) {
    const sealedReports = rng.chance(0.85) ? reports : reports.map((item) => ({ ...item, updated: '2026-11-01T00:00:00.000+0000' }));
    const sealable = sealedReports.filter((item) => item.id);
    receipt = buildFingerprint({
      release: rng.chance(0.92) ? release : { ...release, buildRaw: 'older' },
      reports: sealable,
      verifier: { accountId: 'acc-1', displayName: 'Rae' },
      sealedAt: '2026-12-09T13:00:00.000Z',
      packageDigest: rng.pick([null, null, DIGEST_A, DIGEST_A, DIGEST_A.toUpperCase(), DIGEST_B]),
    });
    if (rng.chance(0.05)) receipt.packageDigest = rng.pick(JUNK);
    if (rng.chance(0.03)) receipt.version = rng.pick([0, 2, '1', null]);
    if (rng.chance(0.03)) receipt.reports = rng.pick([null, 'x', [null], [{}]]);
  } else if (kind === 5) {
    receipt = rng.pick(JUNK);
  }

  // A storage failure is not generated here: src/assemble.js turns it into a read
  // error before present() is called (covered end to end in test/scenarios.js).
  return releaseInput({
    release,
    reports,
    receipt,
    packageBinding,
    isRelease: !rng.chance(0.04),
    readError: rng.chance(0.03) ? 'Jira could not be read, so this release cannot be verified.' : null,
    historyError: rng.chance(0.03) ? 'The change history could not be read in full.' : null,
    evidenceParse: rng.chance(0.04) ? { ok: false, invalid: ['nope'], keys: [] } : { ok: true, invalid: [], keys: [] },
    fields: rng.chance(0.04)
      ? { build: { ok: false, reason: 'missing', name: 'RR Build ID' }, result: { ok: true, id: 'customfield_10051' }, evidence: { ok: true, id: 'customfield_10052' } }
      : undefined,
  });
}

const same = (left, right) => String(left ?? '').trim().toLowerCase() === String(right ?? '').trim().toLowerCase();

/** The independent check: is the evidence, on its face, complete and passing for this build? */
function evidenceLooksGood(input) {
  const build = String(input.release?.buildRaw ?? '').trim();
  return Boolean(build)
    && !input.readError && !input.historyError
    && input.evidenceParse?.ok !== false
    && input.reports.length > 0
    && input.reports.every((item) => item.accessible && !item.unresolved
      && same(item.buildRaw, build) && same(item.resultRaw, 'passed'));
}

/** The independent check for the package: if one is in play, it must be bound, and to the sealed digest. */
function packageLooksGood(input, { sealed }) {
  const binding = input.packageBinding;
  const requested = Boolean(binding && typeof binding === 'object' && binding.requested);
  const sealedDigest = typeof input.receipt?.packageDigest === 'string' ? input.receipt.packageDigest : '';
  if (!requested) return !(sealed && sealedDigest);
  const result = binding.result;
  if (!result || result.ok !== true || typeof result.digest !== 'string' || !result.digest.trim()) return false;
  return sealed ? same(result.digest, sealedDigest) : true;
}

test(`fuzz: the panel and the gate never go green without good evidence (${CASES} cases)`, () => {
  const seen = { gateOpen: 0, gateOpenWithPackage: 0, canSeal: 0, success: 0, blocked: 0, notRelease: 0 };
  forEachCase('panel/gate', (rng, index) => {
    const input = randomInput(rng);
    if (input.fields === undefined) delete input.fields;
    const shaped = releaseInput(input);
    const presented = present(shaped);
    const gate = gateDecision(presented);

    assert.equal(typeof presented.headline, 'string');
    assert.equal(typeof gate.result, 'boolean');
    if (!gate.result) {
      assert.equal(typeof gate.errorMessage, 'string');
      assert.ok(gate.errorMessage.length > 0 && gate.errorMessage.length <= 700, 'gate message fits the flag');
      assert.doesNotMatch(gate.errorMessage, /undefined|\[object Object\]|NaN/, 'gate message has no leaked placeholder');
      seen.blocked += 1;
    }
    assert.doesNotMatch(`${presented.headline} ${presented.detail ?? ''} ${presented.note ?? ''}`, /undefined|\[object Object\]/, 'panel text has no leaked placeholder');

    if (process.env.RR_FUZZ_REPORT && index === CASES - 1) console.log(seen);
    if (!presented.isRelease) {
      assert.equal(gate.result, true, 'a ticket that is not a release is not gated');
      seen.notRelease += 1;
      return;
    }
    if (gate.result) {
      seen.gateOpen += 1;
      if (shaped.packageBinding?.requested) seen.gateOpenWithPackage += 1;
      assert.equal(presented.headline, HEADLINES.verified);
      assert.equal(presented.receiptState, 'intact');
      assert.ok(evidenceLooksGood(shaped), 'gate open, but the evidence is not complete and passing');
      assert.ok(packageLooksGood(shaped, { sealed: true }), 'gate open, but the package is not the sealed, bound one');
    }
    if (presented.canSeal) {
      seen.canSeal += 1;
      assert.ok(evidenceLooksGood(shaped), 'seal offered, but the evidence is not complete and passing');
      assert.ok(packageLooksGood(shaped, { sealed: false }), 'seal offered, but the attached package is not bound');
      assert.notEqual(presented.receiptState, 'intact', 'no second seal over an intact receipt');
    }
    if (presented.tone === 'success' || presented.appearance === 'success') {
      seen.success += 1;
      assert.equal(presented.headline, HEADLINES.verified);
      assert.ok(evidenceLooksGood(shaped), 'green, but the evidence is not complete and passing');
      assert.ok(packageLooksGood(shaped, { sealed: false }), 'green, but the attached package is not bound');
    }
  });
  // The generator must actually reach the interesting states, or the rules above prove nothing.
  for (const [state, count] of Object.entries(seen)) assert.ok(count >= CASES / 100, `only ${count} of ${CASES} cases reached "${state}"`);
});

// ---------------------------------------------------------------------------
// The attestation statement
// ---------------------------------------------------------------------------

/** Mostly well-formed statements, each field occasionally wrong, so both outcomes are well covered. */
function randomStatement(rng) {
  if (rng.chance(0.03)) return rng.pick(JUNK);
  const usually = (good, bad) => (rng.chance(0.88) ? good : rng.pick(bad));
  const subject = () => usually({ name: 'rr-ship.zip', digest: { sha256: rng.pick([DIGEST_A, DIGEST_A, DIGEST_A.toUpperCase()]) } }, [
    { digest: { sha256: DIGEST_B } },
    { digest: { sha512: DIGEST_A } },
    { digest: rng.pick(JUNK) },
    rng.pick(JUNK),
  ]);
  return {
    _type: usually(rng.pick(['https://in-toto.io/Statement/v1', 'https://in-toto.io/Statement/v0.1', undefined]), ['nope', 5, {}]),
    subject: usually(Array.from({ length: 1 + rng.int(3) }, subject), [[], ...JUNK]),
    predicateType: usually(QA_PREDICATE_TYPE, [SLSA_PROVENANCE_TYPE, `${QA_PREDICATE_TYPE} `, 'https://x/provenance', ...JUNK]),
    predicate: usually({
      result: usually(rng.pick(['PASSED', 'passed', ' Passed ']), ['FAILED', 'WARNED', '', ...JUNK]),
      configuration: usually(rng.pick([[], undefined, [{ name: 'suite' }]]), ['x', {}, 0]),
      failedTests: usually(rng.pick([[], undefined, [' '], [null]]), [['t1'], 't1', {}, 0]),
    }, JUNK),
  };
}

test(`fuzz: a statement is accepted only when it says this exact package passed QA (${CASES} cases)`, () => {
  let accepted = 0;
  forEachCase('statement', (rng) => {
    const statement = randomStatement(rng);
    const digest = rng.pick([DIGEST_A, DIGEST_A, DIGEST_A, DIGEST_A, DIGEST_A, DIGEST_B, DIGEST_A.toUpperCase(), '', null, 'abc']);
    const result = evaluateStatement(statement, digest);
    assert.equal(typeof result.ok, 'boolean');
    if (!result.ok) {
      assert.equal(typeof result.code, 'string');
      assert.equal(typeof result.detail, 'string');
      // Whatever the failure, the panel must not treat it as a bound package.
      assert.notEqual(packageBindingVerdict(result).code, 'package_bound');
      return;
    }
    accepted += 1;
    assert.equal(statement.predicateType, QA_PREDICATE_TYPE);
    assert.ok(same(statement.predicate.result, 'passed'));
    const failedTests = statement.predicate.failedTests;
    assert.ok(failedTests == null || (Array.isArray(failedTests) && failedTests.every((name) => !String(name || '').trim())), 'no failed test is listed');
    assert.match(String(digest), /^[0-9a-fA-F]{64}$/, 'the package digest is a real sha256');
    assert.ok(statement.subject.some((item) => same(item?.digest?.sha256, digest)), 'a subject names the package digest');
    assert.ok(['https://in-toto.io/Statement/v1', 'https://in-toto.io/Statement/v0.1', undefined].includes(statement._type));
  });
  assert.ok(accepted >= 200, `only ${accepted} statements were accepted; the generator is too hostile to prove anything`);
});

// ---------------------------------------------------------------------------
// Downloads and sizes
// ---------------------------------------------------------------------------

function randomBody(rng) {
  const zip = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.from(Array.from({ length: rng.int(40) }, () => rng.int(256)))]);
  const jsonText = rng.pick(['{"errorMessages":["no"]}', '[]', '[1,2]', '{}', '{"a":{"b":[1]}}']);
  const prefix = rng.pick(['', '', ' ', '\n\t ', '\ufeff', '\ufeff \r\n']);
  return rng.pick([
    zip, zip, zip,
    Buffer.from(prefix + jsonText),
    Buffer.from(`${prefix}{not json`),
    Buffer.from(Array.from({ length: rng.int(30) }, () => rng.int(256))),
    Buffer.alloc(0), null, undefined, '', 'plain text', new Uint8Array([0x7b, 0x7d]),
  ]);
}

function isJsonObjectOrArray(buffer) {
  try {
    const value = JSON.parse(buffer.toString('utf8').replace(/^\ufeff/, ''));
    return value !== null && typeof value === 'object';
  } catch {
    return false;
  }
}

test(`fuzz: only a successful, non-empty, non-JSON download is hashed as the package (${CASES} cases)`, () => {
  let accepted = 0;
  forEachCase('download', (rng) => {
    const status = rng.pick([200, 200, 200, 201, 204, 206, 299, 300, 301, 302, 303, 307, 400, 401, 403, 404, 500, 0, undefined, null, '200', NaN]);
    const contentType = rng.pick(['application/zip', 'application/octet-stream', '', null, undefined, 'application/json', 'Application/JSON; charset=utf-8', 'application/problem+json']);
    const bytes = randomBody(rng);

    const pack = interpretAttachmentDownload({ status, contentType, bytes });
    if (pack.ok) {
      accepted += 1;
      assert.ok(Number(status) >= 200 && Number(status) < 300, `status ${status}`);
      assert.ok(Buffer.isBuffer(pack.bytes) && pack.bytes.length > 0);
      assert.deepEqual(pack.bytes, Buffer.from(bytes), 'the bytes handed on are exactly the bytes downloaded');
      assert.doesNotMatch(String(contentType || ''), /json/i);
      assert.equal(isJsonObjectOrArray(pack.bytes), false, 'a JSON document is never treated as the package');
    } else {
      assert.equal(typeof pack.detail, 'string');
      assert.equal(pack.bytes, undefined, 'a refused download hands on no bytes');
    }

    const attestation = interpretAttestationDownload({ status, bytes });
    if (attestation.ok) {
      assert.ok(Number(status) >= 200 && Number(status) < 300, `status ${status}`);
      assert.ok(attestation.bundle && typeof attestation.bundle === 'object' && !Array.isArray(attestation.bundle));
    } else {
      assert.equal(attestation.bundle, undefined);
    }
  });
  assert.ok(accepted >= 20, `only ${accepted} downloads were accepted`);
});

test(`fuzz: the size check passes only bytes within the limit (${CASES} cases)`, () => {
  forEachCase('size', (rng) => {
    const length = rng.pick([0, 1, 2, 1000, MAX_PACKAGE_BYTES - 1, MAX_PACKAGE_BYTES, MAX_PACKAGE_BYTES + 1, MAX_PACKAGE_BYTES * 4]);
    const bytes = rng.pick([{ length }, { byteLength: length }, null, rng.pick(JUNK.filter((value) => value !== undefined))]);
    const meta = rng.pick([null, undefined, length, String(length), 0, -5, MAX_PACKAGE_BYTES + 1, 'big', NaN, Infinity]);
    const checked = assessPackageBytes(bytes, meta);
    if (!checked.ok) return;
    const actual = bytes?.byteLength ?? bytes?.length ?? 0;
    assert.ok(actual > 0 && actual <= MAX_PACKAGE_BYTES, `accepted ${actual} bytes`);
    assert.ok(!(Number(meta) > MAX_PACKAGE_BYTES) || !Number.isFinite(Number(meta)), `accepted declared size ${meta}`);
  });
});

test(`fuzz: a receipt compares intact only against the package it was sealed with (${CASES} cases)`, () => {
  forEachCase('receipt', (rng) => {
    const reports = [report({ buildRaw: 'a91f', resultRaw: 'Passed' })];
    const sealedDigest = rng.pick([DIGEST_A, DIGEST_A.toUpperCase(), DIGEST_B]);
    const receipt = buildFingerprint({
      release: { id: '100', buildRaw: 'a91f' },
      reports,
      verifier: { accountId: 'acc-1', displayName: 'Rae' },
      sealedAt: '2026-12-09T13:00:00.000Z',
      packageDigest: sealedDigest,
    });
    const now = rng.pick([DIGEST_A, DIGEST_A.toUpperCase(), ` ${DIGEST_A} `, DIGEST_B, DIGEST_A.slice(1), ...JUNK]);
    const compared = compareReceipt(receipt, { buildRaw: 'a91f', reports, packageDigest: now });
    assert.equal(compared.intact, typeof now === 'string' && same(now, sealedDigest), `sealed ${sealedDigest.slice(0, 6)} now ${String(now).slice(0, 8)}`);
  });
});
