/**
 * Expected signer for the package QA attestation.
 * Filled after the one GitHub push that produces the real attestation.
 * Until then PACKAGE_BINDING_READY is false and a present package attachment
 * yields Can't verify (missing trusted QA evidence), never a green package bind.
 */
export const QA_PREDICATE_TYPE = 'https://in-toto.io/attestation/test-result/v0.1';
export const SLSA_PROVENANCE_TYPE = 'https://slsa.dev/provenance/v1';

export const PACKAGE_ATTACHMENT_NAMES = ['rr-ship.zip'];
export const ATTESTATION_ATTACHMENT_NAMES = ['rr-qa.sigstore.json'];

/** OIDC issuer GitHub Actions uses for Sigstore certificates. */
export const GITHUB_ACTIONS_ISSUER = 'https://token.actions.githubusercontent.com';

/**
 * Set true only when demo/github has produced a real GitHub-signed QA
 * attestation for package A and the fields below name that signer.
 */
export const PACKAGE_BINDING_READY = false;

/** e.g. 'staticsignal/release-receipt-demo' — set after the public demo repo exists. */
export const EXPECTED_REPO = '';

/** e.g. 'staticsignal/release-receipt-demo/.github/workflows/qa-attest.yml' */
export const EXPECTED_WORKFLOW_PATH = '';

/**
 * Build the @sigstore/verify identity policy for the expected GitHub Actions
 * workflow. Returns null when the expected identity is not configured yet.
 */
export function signerPolicy() {
  if (!EXPECTED_REPO || !EXPECTED_WORKFLOW_PATH) return null;
  const escaped = EXPECTED_WORKFLOW_PATH.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    subjectAlternativeName: new RegExp(`^https://github.com/${escaped.replace(/\//g, '\\/')}@refs/.+$`),
    extensions: { issuer: GITHUB_ACTIONS_ISSUER },
  };
}

export function policySummary() {
  return {
    ready: PACKAGE_BINDING_READY,
    repo: EXPECTED_REPO || null,
    workflow: EXPECTED_WORKFLOW_PATH || null,
    predicateType: QA_PREDICATE_TYPE,
  };
}
