import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { HEADLINES } from './model.js';
import {
  ATTESTATION_ATTACHMENT_NAMES,
  PACKAGE_ATTACHMENT_NAMES,
  PACKAGE_BINDING_READY,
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

export function sha256Hex(bytes) {
  return createHash('sha256').update(Buffer.from(bytes)).digest('hex');
}

export function findNamedAttachment(attachments, names) {
  const wanted = new Set((names || []).map((name) => String(name).toLowerCase()));
  return (attachments || []).find((item) => item?.filename && wanted.has(String(item.filename).toLowerCase())) || null;
}

export function findPackageAttachment(attachments) {
  return findNamedAttachment(attachments, PACKAGE_ATTACHMENT_NAMES);
}

export function findAttestationAttachment(attachments) {
  return findNamedAttachment(attachments, ATTESTATION_ATTACHMENT_NAMES);
}

/**
 * Decide whether this release is doing package binding. Absence of rr-ship.zip
 * keeps the existing build-id-only behaviour.
 */
export function packageBindingRequested(attachments) {
  return Boolean(findPackageAttachment(attachments));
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
  if (!bundle) {
    return {
      ok: false,
      code: 'missing_attestation',
      digest,
      detail: 'No signed QA attestation was found for this package. Attach rr-qa.sigstore.json, or ship the demo attestation with the app.',
    };
  }
  if (!PACKAGE_BINDING_READY || !policy) {
    return {
      ok: false,
      code: 'not_ready',
      digest,
      detail: "Can't verify. Package binding is not configured with a trusted GitHub Actions signer yet.",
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
  if (!statement || typeof statement !== 'object') {
    return { ok: false, code: 'invalid', detail: 'The attestation statement is missing.', digest: packageDigestHex };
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
  const result = String(predicate.result || '').toUpperCase();
  if (result !== 'PASSED') {
    return {
      ok: false,
      code: 'qa_failed',
      digest: packageDigestHex,
      detail: `The signed QA attestation does not say the package passed (result=${predicate.result || 'missing'}).`,
    };
  }
  const subjects = Array.isArray(statement.subject) ? statement.subject : [];
  const match = subjects.find((subject) => subject?.digest?.sha256 === packageDigestHex);
  if (!match) {
    const attested = subjects.map((subject) => subject?.digest?.sha256).filter(Boolean);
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
    subjectName: match.name || null,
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
    return {
      code: 'package_bound',
      headline: null, // does not override a verified build-id verdict
      detail: `Package bytes match the signed QA attestation (sha256:${result.digest.slice(0, 12)}…).`,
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

/** Load the optional bundled demo attestation (present only after Jonathon's push). */
export function loadBundledDemoAttestation() {
  return DEMO_QA_ATTESTATION || null;
}

/** Exposed for bundle-proof scripts: the inlined trusted root object. */
export function trustedRoot() {
  return TRUSTED_ROOT;
}
