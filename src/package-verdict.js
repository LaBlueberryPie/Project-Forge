/**
 * How a package-binding result turns into a panel verdict.
 *
 * Kept apart from package-binding.js, which loads the Sigstore libraries, so
 * that the verdict code and the demo scripts run without npm install.
 */
import { HEADLINES, shortDigest } from './model.js';

const PACKAGE_UNCHECKED = 'The package about to ship could not be checked against signed QA evidence.';

export function packageBindingVerdict(result) {
  const cantVerify = (detail) => ({
    code: 'cant_verify_package',
    headline: HEADLINES.cantVerify,
    detail: detail || PACKAGE_UNCHECKED,
    tone: 'warning',
  });
  // Exactly true: a truthy value that is not the boolean is not a verified result.
  if (result?.ok === true) {
    const digest = typeof result.digest === 'string' ? result.digest.trim() : '';
    // A bound result without a digest cannot be shown or sealed safely.
    if (!digest) return cantVerify();
    return {
      code: 'package_bound',
      headline: null, // does not override a verified build-id verdict
      detail: `Package bytes match the signed QA attestation (${shortDigest(digest)}).`,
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
  return cantVerify(result?.detail);
}

export function packageDigestFromResult(result) {
  if (!result) return null;
  return result.digest || result.packageDigest || null;
}
