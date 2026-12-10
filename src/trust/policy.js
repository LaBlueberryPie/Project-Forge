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
 * Hard cap on package attachment bytes. Forge functions have a 256 MB memory
 * limit; keep well below that so hashing cannot OOM the resolver. Demo zips
 * are a few KB. Anything larger is Can't verify (fail closed).
 */
export const MAX_PACKAGE_BYTES = 32 * 1024 * 1024;

/**
 * Set true only when demo/github has produced a real GitHub-signed QA
 * attestation for package A and the fields below name that signer.
 */
export const PACKAGE_BINDING_READY = false;

/** e.g. 'staticsignal/release-receipt-demo' — set after the public demo repo exists. */
export const EXPECTED_REPO = '';

/**
 * e.g. 'staticsignal/release-receipt-demo/.github/workflows/qa-attest.yml'
 * Must start with EXPECTED_REPO + '/'. GitHub Fulcio puts job_workflow_ref in the
 * certificate SAN as https://github.com/{OWNER}/{REPO}/.github/workflows/{FILE}@refs/...
 */
export const EXPECTED_WORKFLOW_PATH = '';

/**
 * Build the @sigstore/verify identity policy for a GitHub Actions workflow SAN.
 * Returns null when the expected identity is incomplete or inconsistent
 * (workflow path must be under the expected repo).
 * Unit tests call this with explicit values; signerPolicy() uses the ship flags.
 */
export function buildSignerPolicy({ ready, repo, workflowPath, issuer = GITHUB_ACTIONS_ISSUER }) {
  if (!ready) return null;
  const trimmedRepo = String(repo || '').trim();
  const trimmedPath = String(workflowPath || '').trim();
  if (!trimmedRepo || !trimmedPath) return null;
  // EXPECTED_REPO is otherwise only checked non-empty; require it to prefix the
  // workflow path so a mismatched pair cannot accept another repo's workflow.
  if (!trimmedPath.startsWith(`${trimmedRepo}/`)) return null;
  const escaped = trimmedPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    subjectAlternativeName: new RegExp(`^https://github.com/${escaped.replace(/\//g, '\\/')}@refs/.+$`),
    extensions: { issuer },
  };
}

/**
 * Build the @sigstore/verify identity policy for the expected GitHub Actions
 * workflow. Returns null when the expected identity is not configured yet.
 * Unit tests may pass an explicit policy into verifyPackageQa instead.
 */
export function signerPolicy() {
  return buildSignerPolicy({
    ready: PACKAGE_BINDING_READY,
    repo: EXPECTED_REPO,
    workflowPath: EXPECTED_WORKFLOW_PATH,
  });
}

export function policySummary() {
  return {
    ready: PACKAGE_BINDING_READY,
    repo: EXPECTED_REPO || null,
    workflow: EXPECTED_WORKFLOW_PATH || null,
    predicateType: QA_PREDICATE_TYPE,
    maxPackageBytes: MAX_PACKAGE_BYTES,
  };
}
