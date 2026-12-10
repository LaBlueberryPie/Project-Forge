import {
  BUILD_FIELD_NAME,
  HISTORY_LIMIT,
  RESULT_FIELD_NAME,
  displayText,
  formatStamp,
  normalizeBuild,
  normalizeResult,
} from './model.js';

export function buildFingerprint({ release, reports, verifier, sealedAt, packageDigest = null }) {
  return {
    version: 1,
    releaseIssueId: String(release.id),
    releaseKey: release.key,
    buildFieldName: BUILD_FIELD_NAME,
    resultFieldName: RESULT_FIELD_NAME,
    buildId: normalizeBuild(release.buildRaw),
    buildRaw: displayText(release.buildRaw),
    packageDigest: packageDigest || null,
    reports: reports
      .map((report) => ({
        id: String(report.id),
        key: report.key,
        buildId: normalizeBuild(report.buildRaw),
        buildRaw: displayText(report.buildRaw),
        result: normalizeResult(report.resultRaw),
        resultRaw: displayText(report.resultRaw),
        updated: report.updated || '',
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    verifierAccountId: verifier.accountId,
    verifierDisplayName: verifier.displayName,
    sealedAt,
  };
}

export function isWellFormedReceipt(receipt) {
  if (!receipt || receipt.version !== 1) return false;
  if (!receipt.releaseIssueId || !Array.isArray(receipt.reports)) return false;
  // packageDigest is optional; when present it must be a non-empty string (never an object).
  if (receipt.packageDigest != null && receipt.packageDigest !== '') {
    if (typeof receipt.packageDigest !== 'string') return false;
  }
  return receipt.reports.every((report) => report && report.id);
}

export function appendHistory(entries, fingerprint) {
  const next = [...(entries || []), historyEntry(fingerprint)];
  return next.slice(-HISTORY_LIMIT);
}

export function historyEntry(fingerprint) {
  return {
    sealedAt: fingerprint.sealedAt,
    verifierAccountId: fingerprint.verifierAccountId,
    verifierDisplayName: fingerprint.verifierDisplayName,
    releaseKey: fingerprint.releaseKey,
    buildRaw: fingerprint.buildRaw,
    reports: (fingerprint.reports || []).map((report) => ({
      key: report.key,
      buildRaw: report.buildRaw,
      resultRaw: report.resultRaw,
      updated: report.updated,
    })),
  };
}

/**
 * Compare a sealed fingerprint with the evidence just read as the current user.
 * Any edit, relink, or build change is a break. The receipt itself is not rewritten.
 */
export function compareReceipt(receipt, current) {
  const changes = [];
  const currentNorm = normalizeBuild(current.buildRaw);
  if ((receipt.buildId || null) !== currentNorm) {
    changes.push({
      text: `Release ${BUILD_FIELD_NAME} changed from ${show(receipt.buildRaw)} to ${show(current.buildRaw)}.`,
    });
  }
  const sealedDigest = sealedPackageDigest(receipt);
  if (sealedDigest) {
    const nowDigest = typeof current.packageDigest === 'string' && current.packageDigest
      ? current.packageDigest
      : null;
    // Digests are normally lowercase hex from sha256Hex, but compare case-insensitively
    // so a stored uppercase digest cannot look like a different package.
    if (!samePackageDigest(nowDigest, sealedDigest)) {
      changes.push({
        text: nowDigest
          ? `The package attached now, sha256:${nowDigest.slice(0, 12)}…, is not the package the receipt was sealed with, sha256:${sealedDigest.slice(0, 12)}….`
          : `Package digest sha256:${sealedDigest.slice(0, 12)}… is no longer present on the release.`,
      });
    }
  }
  if (receipt.buildFieldName && receipt.buildFieldName !== BUILD_FIELD_NAME) {
    changes.push({
      text: `Build field name changed from ${receipt.buildFieldName} to ${BUILD_FIELD_NAME}.`,
    });
  }

  const currentById = new Map((current.reports || []).map((report) => [String(report.id), report]));
  const seen = new Set();
  for (const previous of receipt.reports || []) {
    seen.add(String(previous.id));
    const now = currentById.get(String(previous.id));
    const label = previous.key || previous.id;
    if (!now) {
      changes.push({ text: `${label} is no longer linked as Release evidence.` });
      continue;
    }
    const nowLabel = now.key || label;
    if (normalizeBuild(previous.buildId) !== normalizeBuild(now.buildRaw)) {
      changes.push({
        text: `${BUILD_FIELD_NAME} on ${nowLabel} changed from ${show(previous.buildRaw)} to ${show(now.buildRaw)}.`,
      });
    }
    if ((previous.result || null) !== normalizeResult(now.resultRaw)) {
      changes.push({
        text: `${RESULT_FIELD_NAME} on ${nowLabel} changed from ${show(previous.resultRaw)} to ${show(now.resultRaw)}.`,
      });
    }
    if ((previous.updated || '') !== (now.updated || '')) {
      changes.push({
        // The comparison above uses Jira's raw stamps; the text shows them in the panel's UTC format.
        text: `${nowLabel} was updated at ${stampText(now.updated)}. When the receipt was sealed it had last been updated at ${stampText(previous.updated)}.`,
      });
    }
    if (previous.key && now.key && previous.key !== now.key) {
      changes.push({ text: `Report key changed from ${previous.key} to ${now.key}.` });
    }
  }
  for (const now of current.reports || []) {
    if (!seen.has(String(now.id))) {
      changes.push({
        text: `${now.key || now.id} was linked after the receipt was sealed.`,
      });
    }
  }
  return { intact: changes.length === 0, changes };
}

function samePackageDigest(left, right) {
  if (!left || !right) return false;
  return String(left).trim().toLowerCase() === String(right).trim().toLowerCase();
}

function stampText(value) {
  return value ? formatStamp(value) : 'an unknown time';
}

function show(value) {
  const text = displayText(value);
  return text || 'empty';
}

/**
 * Non-empty string package digest from a receipt, or '' when absent/malformed.
 * A non-string value (corrupt store) is treated as absent so compare/present
 * never call .slice on a non-string.
 */
export function sealedPackageDigest(receipt) {
  return typeof receipt?.packageDigest === 'string' && receipt.packageDigest
    ? receipt.packageDigest
    : '';
}

/**
 * True when writing `next` would drop a package binding recorded by `existing`:
 * the stored receipt names a package digest and the new receipt would have none.
 * Used by sealRelease so a package-bound receipt can never be replaced by an
 * unbound one (for example after rr-ship.zip was deleted).
 */
export function dropsSealedPackageBinding(existing, next) {
  const sealed = sealedPackageDigest(existing);
  if (!sealed) return false;
  return !sealedPackageDigest(next);
}
