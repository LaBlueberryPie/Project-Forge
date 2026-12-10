import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { HEADLINES } from './model.js';
import {
  ATTESTATION_ATTACHMENT_NAMES,
  MAX_PACKAGE_BYTES,
  PACKAGE_ATTACHMENT_NAMES,
  QA_PREDICATE_TYPE,
  SLSA_PROVENANCE_TYPE,
  signerPolicy,
} from './trust/policy.js';
import DEMO_QA_ATTESTATION from './trust/demo-qa.js';

// createRequire + static relative require: webpack inlines the JSON into the
// Forge bundle (no runtime readFileSync / baked import.meta.url path).
const require = createRequire(import.meta.url);
const TRUSTED_ROOT = require('./trust/trusted_root.json');
const { Verifier, toSignedEntity, toTrustMaterial } = require('@sigstore/verify');
const { bundleFromJSON } = require('@sigstore/bundle');
const { TrustedRoot } = require('@sigstore/protobuf-specs');

let verifierSingleton = null;

function getVerifier() {
  if (!verifierSingleton) {
    verifierSingleton = new Verifier(toTrustMaterial(TrustedRoot.fromJSON(TRUSTED_ROOT)));
  }
  return verifierSingleton;
}

/** Lowercase 64-char hex SHA-256, or '' when the value is not a SHA-256 digest. */
export function normalizeSha256Digest(value) {
  if (typeof value !== 'string') return '';
  const hex = value.trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(hex) ? hex : '';
}

export function sha256Hex(bytes) {
  return createHash('sha256').update(Buffer.from(bytes)).digest('hex');
}

export function normalizeAttachmentFilename(filename) {
  return String(filename || '').trim().toLowerCase();
}

export function namedAttachments(attachments, names) {
  const wanted = new Set((names || []).map((name) => normalizeAttachmentFilename(name)));
  // Jira returns an array; a missing/corrupt field must not throw mid-resolve.
  const list = Array.isArray(attachments) ? attachments : [];
  return list.filter((item) => item?.filename && wanted.has(normalizeAttachmentFilename(item.filename)));
}

/**
 * Pick a uniquely named attachment. Several matches are ambiguous: fail closed
 * (Can't verify) rather than hashing an arbitrary one.
 * Returns { ok: true, attachment } | { ok: false, code, detail } | { ok: true, attachment: null } when none.
 */
export function selectNamedAttachment(attachments, names, label) {
  const matches = namedAttachments(attachments, names);
  if (matches.length === 0) return { ok: true, attachment: null };
  if (matches.length > 1) {
    return {
      ok: false,
      code: 'ambiguous_attachment',
      detail: `More than one attachment is named ${label}, so the bytes about to ship cannot be chosen safely.`,
      matches,
    };
  }
  return { ok: true, attachment: matches[0] };
}

export function findNamedAttachment(attachments, names) {
  const selected = selectNamedAttachment(attachments, names, (names || [])[0] || 'the expected name');
  return selected.ok ? selected.attachment : null;
}

export function findPackageAttachment(attachments) {
  return findNamedAttachment(attachments, PACKAGE_ATTACHMENT_NAMES);
}

export function findAttestationAttachment(attachments) {
  return findNamedAttachment(attachments, ATTESTATION_ATTACHMENT_NAMES);
}

export function selectPackageAttachment(attachments) {
  return selectNamedAttachment(attachments, PACKAGE_ATTACHMENT_NAMES, 'rr-ship.zip');
}

export function selectAttestationAttachment(attachments) {
  return selectNamedAttachment(attachments, ATTESTATION_ATTACHMENT_NAMES, 'rr-qa.sigstore.json');
}

/**
 * Decide whether this release is doing package binding. Absence of rr-ship.zip
 * keeps the existing build-id-only behaviour. Several rr-ship.zip attachments
 * still count as requested (and must fail closed as ambiguous).
 */
export function packageBindingRequested(attachments) {
  return namedAttachments(attachments, PACKAGE_ATTACHMENT_NAMES).length > 0;
}

/**
 * Fail closed on empty or oversized package bytes before hashing / verifying.
 * Pass `bytes` as `undefined` to apply only the Jira metadata `size` pre-check
 * (so a huge attachment is refused without downloading it). Pass the downloaded
 * buffer afterwards for the definitive check.
 */
export function assessPackageBytes(bytes, metaSize = null) {
  if (metaSize != null) {
    const declared = Number(metaSize);
    if (Number.isFinite(declared) && declared > MAX_PACKAGE_BYTES) {
      return {
        ok: false,
        code: 'too_large',
        detail: `The package attachment is larger than the ${MAX_PACKAGE_BYTES} byte limit, so it cannot be verified in this app.`,
      };
    }
    if (Number.isFinite(declared) && declared <= 0) {
      return {
        ok: false,
        code: 'empty_package',
        detail: 'The package attachment is empty, so the bytes about to ship cannot be verified.',
      };
    }
  }
  if (bytes === undefined) return { ok: true };
  if (bytes == null) {
    return {
      ok: false,
      code: 'invalid',
      detail: 'The package attachment could not be read, so the bytes about to ship cannot be verified.',
    };
  }
  const length = bytes.byteLength ?? bytes.length ?? 0;
  if (length <= 0) {
    return {
      ok: false,
      code: 'empty_package',
      detail: 'The package attachment is empty, so the bytes about to ship cannot be verified.',
    };
  }
  if (length > MAX_PACKAGE_BYTES) {
    return {
      ok: false,
      code: 'too_large',
      detail: `The package attachment is larger than the ${MAX_PACKAGE_BYTES} byte limit, so it cannot be verified in this app.`,
    };
  }
  return { ok: true };
}

/**
 * Fail closed when the downloaded byte length does not match Jira's attachment
 * size metadata (truncated or padded download). Skip when metadata size is absent.
 */
export function assessDownloadedPackageSize(bytes, metaSize = null) {
  if (metaSize == null || metaSize === '') return { ok: true };
  const declared = Number(metaSize);
  if (!Number.isFinite(declared) || declared < 0) return { ok: true };
  const length = bytes?.byteLength ?? bytes?.length ?? 0;
  if (length !== declared) {
    return {
      ok: false,
      code: 'size_mismatch',
      detail: 'The package attachment download did not match the size Jira listed, so the bytes about to ship cannot be verified.',
    };
  }
  return { ok: true };
}

/**
 * Digest of the attached package bytes, whether or not the attestation matched.
 * Used when comparing a sealed receipt to the package on the ticket now.
 */
export function packageDigestFromResult(result) {
  if (!result) return null;
  return result.digest || result.packageDigest || null;
}

/**
 * Verify that a Sigstore bundle is a GitHub-signed QA (test-result) attestation
 * for the exact bytes of the package about to ship.
 *
 * Returns { ok: true, digest, predicate, subjectName } or
 * { ok: false, code, detail, digest? } where code is one of:
 *   missing_attestation | not_ready | untrusted | wrong_predicate |
 *   qa_failed | digest_mismatch | invalid
 */
export function verifyPackageQa({ packageBytes, bundle, policy = signerPolicy() }) {
  if (packageBytes == null) {
    return { ok: false, code: 'invalid', detail: 'No package bytes were provided to verify.' };
  }
  const digest = sha256Hex(packageBytes);
  // signerPolicy() returns null until PACKAGE_BINDING_READY and the expected
  // workflow identity are set. Prefer not_ready over missing_attestation so a
  // present rr-ship.zip does not tell people to attach rr-qa while the ship
  // flag is still off (attaching alone cannot go green). Tests may pass an
  // explicit policy to exercise offline Sigstore verification without flipping
  // the ship flag.
  if (!policy) {
    return {
      ok: false,
      code: 'not_ready',
      digest,
      detail: 'Package binding is not configured with a trusted GitHub Actions signer yet.',
    };
  }
  if (!bundle) {
    return {
      ok: false,
      code: 'missing_attestation',
      digest,
      detail: 'No signed QA attestation was found for this package. Attach rr-qa.sigstore.json, or ship the demo attestation with the app.',
    };
  }

  let entity;
  let statement;
  try {
    const parsed = typeof bundle === 'string' ? JSON.parse(bundle) : bundle;
    entity = toSignedEntity(bundleFromJSON(parsed));
    statement = extractStatement(parsed);
  } catch (error) {
    return {
      ok: false,
      code: 'invalid',
      digest,
      detail: `The attestation bundle could not be read (${error?.message || 'invalid JSON'}).`,
    };
  }

  try {
    getVerifier().verify(entity, policy);
  } catch (error) {
    return {
      ok: false,
      code: 'untrusted',
      digest,
      detail: `The attestation is not trusted as a GitHub Actions signature for the expected workflow (${error?.code || error?.message || 'verification failed'}).`,
    };
  }

  return evaluateStatement(statement, digest);
}

/**
 * Pure checks on a decoded in-toto statement (no crypto). Used by unit tests
 * and by verifyPackageQa after the signature has been verified.
 */
export function evaluateStatement(statement, packageDigestHex) {
  if (!statement || typeof statement !== 'object' || Array.isArray(statement)) {
    return { ok: false, code: 'invalid', detail: 'The attestation statement is missing.', digest: packageDigestHex };
  }
  // in-toto Statement _type is optional in our unit fixtures (payload already
  // came from a verified DSSE). When present it must name a Statement version.
  const statementType = statement._type || statement.type;
  if (statementType != null && statementType !== '') {
    const known = statementType === 'https://in-toto.io/Statement/v1'
      || statementType === 'https://in-toto.io/Statement/v0.1';
    if (!known) {
      return {
        ok: false,
        code: 'invalid',
        digest: packageDigestHex,
        detail: `The attestation statement _type is not an in-toto Statement (${statementType}).`,
      };
    }
  }
  const predicateType = statement.predicateType || statement.predicate_type;
  if (predicateType === SLSA_PROVENANCE_TYPE || (predicateType && predicateType.includes('provenance') && predicateType !== QA_PREDICATE_TYPE)) {
    return {
      ok: false,
      code: 'wrong_predicate',
      digest: packageDigestHex,
      detail: 'This attestation is build provenance, not signed QA evidence that the package passed tests.',
    };
  }
  if (predicateType !== QA_PREDICATE_TYPE) {
    return {
      ok: false,
      code: 'wrong_predicate',
      digest: packageDigestHex,
      detail: `Expected QA predicate ${QA_PREDICATE_TYPE}, got ${predicateType || 'none'}.`,
    };
  }
  const predicate = statement.predicate || {};
  // test-result v0.1 configuration is required by the spec and always emitted by
  // qa-attest.yml. When present it must be an array; a string/object must not pass.
  // Absence is still accepted so unit fixtures without it keep working.
  if (predicate.configuration != null && !Array.isArray(predicate.configuration)) {
    return {
      ok: false,
      code: 'invalid',
      digest: packageDigestHex,
      detail: 'The signed QA attestation is not a valid test-result predicate (configuration is not an array).',
    };
  }
  const result = String(predicate.result || '').trim().toUpperCase();
  // failedTests is optional; when present it must be an array. A string/object
  // must not be ignored (that would fail open on a malformed PASSED claim).
  if (predicate.failedTests != null && !Array.isArray(predicate.failedTests)) {
    return {
      ok: false,
      code: 'qa_failed',
      digest: packageDigestHex,
      detail: 'The signed QA attestation does not say the package passed (failedTests is not an array).',
    };
  }
  const failedTests = Array.isArray(predicate.failedTests)
    ? predicate.failedTests.filter((name) => String(name || '').trim())
    : [];
  if (result !== 'PASSED' || failedTests.length > 0) {
    const why = result !== 'PASSED'
      ? `result=${predicate.result || 'missing'}`
      : `result=PASSED but failedTests lists ${failedTests.join(', ')}`;
    return {
      ok: false,
      code: 'qa_failed',
      digest: packageDigestHex,
      detail: `The signed QA attestation does not say the package passed (${why}).`,
    };
  }
  const subjects = Array.isArray(statement.subject) ? statement.subject : [];
  const packageNorm = normalizeSha256Digest(packageDigestHex);
  const matchingSubject = packageNorm
    ? subjects.find((subject) => normalizeSha256Digest(subject?.digest?.sha256) === packageNorm)
    : null;
  const attested = subjects
    .map((subject) => normalizeSha256Digest(subject?.digest?.sha256))
    .filter(Boolean);
  if (!matchingSubject) {
    // No usable sha256 subject: we cannot say the evidence belongs to another
    // package, only that these bytes cannot be matched. Can't verify.
    if (attested.length === 0) {
      return {
        ok: false,
        code: 'no_sha256',
        detail: 'The signed QA attestation has no sha256 subject digest, so the package bytes cannot be matched.',
        digest: packageDigestHex,
        packageDigest: packageDigestHex,
        attestedDigests: attested,
      };
    }
    return {
      ok: false,
      code: 'digest_mismatch',
      detail: 'The signed QA evidence belongs to a different package. The attestation is still valid, but its subject digest does not match the bytes about to ship.',
      digest: packageDigestHex,
      packageDigest: packageDigestHex,
      attestedDigests: attested,
    };
  }
  return {
    ok: true,
    digest: packageDigestHex,
    predicate,
    subjectName: matchingSubject.name || null,
    predicateType,
  };
}

export function extractStatement(bundle) {
  const envelope = bundle?.dsseEnvelope || bundle?.dsse_envelope;
  if (!envelope?.payload) throw new Error('DSSE payload missing');
  const raw = Buffer.from(envelope.payload, 'base64').toString('utf8');
  return JSON.parse(raw);
}

/**
 * Map a package-binding result onto the live verdict fields used by present().
 * Called only when a package attachment was present on the release.
 */
export function packageBindingVerdict(result) {
  if (result?.ok) {
    const digest = typeof result.digest === 'string' ? result.digest.trim() : '';
    if (!digest) {
      // A bound result without a digest cannot be shown or sealed safely.
      return {
        code: 'cant_verify_package',
        headline: HEADLINES.cantVerify,
        detail: 'The package about to ship could not be checked against signed QA evidence.',
        tone: 'warning',
      };
    }
    return {
      code: 'package_bound',
      headline: null, // does not override a verified build-id verdict
      detail: `Package bytes match the signed QA attestation (sha256:${digest.slice(0, 12)}…).`,
      tone: 'success',
    };
  }
  if (result?.code === 'digest_mismatch') {
    return {
      code: 'package_mismatch',
      headline: HEADLINES.packageMismatch,
      detail: result.detail,
      tone: 'danger',
    };
  }
  return {
    code: 'cant_verify_package',
    headline: HEADLINES.cantVerify,
    detail: result?.detail || 'The package about to ship could not be checked against signed QA evidence.',
    tone: 'warning',
  };
}


/**
 * Shared transport checks for an attachment download: redirects, HTTP errors,
 * and empty bodies fail closed. Returns { ok: false, detail } or { ok: true, bytes }.
 */
function checkAttachmentTransport({ status, bytes }, noun, cannotVerify) {
  if (status === 303 || status === 301 || status === 302) {
    return {
      ok: false,
      detail: `The ${noun} could not be read without leaving Jira, so ${cannotVerify}.`,
    };
  }
  if (!(status >= 200 && status < 300)) {
    return {
      ok: false,
      detail: `The ${noun} could not be read (HTTP ${status}), so ${cannotVerify}.`,
    };
  }
  const buffer = bytes == null ? null : Buffer.from(bytes);
  if (!buffer || !buffer.length) {
    return {
      ok: false,
      detail: `The ${noun} is empty, so ${cannotVerify}.`,
    };
  }
  return { ok: true, bytes: buffer };
}

/**
 * Pure interpretation of a package (rr-ship.zip) download response. Fail closed on
 * redirects, HTTP errors, empty bodies, and JSON error payloads. A Jira error body
 * must never be hashed as the package, so a JSON content-type or a body that parses
 * as JSON is rejected.
 */
export function interpretAttachmentDownload({ status, contentType = '', bytes }) {
  const transport = checkAttachmentTransport(
    { status, bytes },
    'package attachment',
    'the bytes about to ship cannot be verified',
  );
  if (!transport.ok) return transport;
  const buffer = transport.bytes;
  const type = String(contentType || '').toLowerCase();
  if (type.includes('application/json') || type.includes('+json')) {
    return {
      ok: false,
      detail: 'The package attachment could not be read, so the bytes about to ship cannot be verified.',
    };
  }
  // Even with a binary content-type, a JSON error body must not be hashed as the package.
  // Jira (or a proxy) may prefix whitespace/BOM, or return a JSON array; sniff past that.
  let offset = 0;
  if (
    buffer.length >= 3
    && buffer[0] === 0xef
    && buffer[1] === 0xbb
    && buffer[2] === 0xbf
  ) {
    offset = 3;
  }
  while (
    offset < buffer.length
    && (buffer[offset] === 0x20
      || buffer[offset] === 0x09
      || buffer[offset] === 0x0a
      || buffer[offset] === 0x0d)
  ) {
    offset += 1;
  }
  const first = buffer[offset];
  if (first === 0x7b /* { */ || first === 0x5b /* [ */) {
    try {
      JSON.parse(buffer.slice(offset).toString('utf8'));
      return {
        ok: false,
        detail: 'The package attachment could not be read, so the bytes about to ship cannot be verified.',
      };
    } catch {
      // Not JSON — treat as opaque bytes.
    }
  }
  return { ok: true, bytes: buffer };
}

/**
 * Pure interpretation of a QA attestation (rr-qa.sigstore.json) download response.
 * The attestation is itself JSON, so a JSON body is expected and accepted whatever
 * content-type Jira reports. Redirects, HTTP errors, empty bodies, and bodies that
 * are not valid JSON fail closed (Can't verify).
 * Returns { ok: true, bytes, bundle } with the parsed bundle, or { ok: false, detail }.
 */
export function interpretAttestationDownload({ status, bytes }) {
  const transport = checkAttachmentTransport(
    { status, bytes },
    'rr-qa.sigstore.json attachment',
    'the package cannot be verified',
  );
  if (!transport.ok) return transport;
  let text = transport.bytes.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let bundle;
  try {
    bundle = JSON.parse(text);
  } catch {
    return {
      ok: false,
      detail: 'rr-qa.sigstore.json could not be parsed as JSON, so the package cannot be verified.',
    };
  }
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
    return {
      ok: false,
      detail: 'rr-qa.sigstore.json is not a Sigstore bundle, so the package cannot be verified.',
    };
  }
  return { ok: true, bytes: transport.bytes, bundle };
}

/** Load the optional bundled demo attestation (present only after Jonathon's push). */
export function loadBundledDemoAttestation() {
  return DEMO_QA_ATTESTATION || null;
}

/** Exposed for bundle-proof scripts: the inlined trusted root object. */
export function trustedRoot() {
  return TRUSTED_ROOT;
}
