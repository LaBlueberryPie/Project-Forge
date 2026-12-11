/** Names and normalisers shared by the app, the tests, and the seed. */

export const BUILD_FIELD_NAME = 'RR Build ID';
export const RESULT_FIELD_NAME = 'RR Test Result';
export const EVIDENCE_FIELD_NAME = 'RR Evidence Keys';
export const LINK_TYPE_NAME = 'Release evidence';
export const RELEASE_LABEL = 'rr-release';
export const REPORT_LABEL = 'rr-report';
export const RELEASE_TYPE_NAME = 'Release';
export const GATE_MODULE_KEY = 'release-receipt-gate';
export const HISTORY_LIMIT = 20;
export const ROLLUP_LIMIT = 25;

export const HEADLINES = {
  verified: 'Verified',
  differentBuild: 'Not verified: tests ran on a different build',
  failed: 'Not verified: tests failed',
  noReport: 'Not verified: no linked test report',
  missingBuild: 'Not verified: release ticket has no build identifier',
  disagree: 'Not verified: linked reports disagree',
  cantVerify: "Can't verify",
  receiptBroken: 'Receipt broken: evidence changed since verification',
  packageMismatch: 'Not verified: signed QA evidence belongs to a different package',
  notRelease: 'Not a release ticket',
};

export function normalizeBuild(value) {
  if (value == null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  return trimmed.toLowerCase();
}

/** A digest as people read it in the panel and the gate flag: sha256: plus the first 12 hex characters. */
export function shortDigest(hex) {
  return `sha256:${String(hex).slice(0, 12)}…`;
}

export function displayText(value) {
  if (value == null) return '';
  return String(value).trim();
}

export function normalizeResult(value) {
  if (value == null) return null;
  const trimmed = String(value).trim().toLowerCase();
  if (trimmed === 'passed') return 'passed';
  if (trimmed === 'failed') return 'failed';
  return null;
}

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{1,9}-\d+$/i;

/**
 * Evidence keys are issue keys only. Anything else is ambiguous and must not
 * be dropped: a typo could be the only pointer to a report the user cannot see.
 */
export function parseEvidenceKeys(text) {
  if (text == null || String(text).trim() === '') {
    return { ok: true, keys: [], invalid: [] };
  }
  const tokens = String(text).split(/[\s,;]+/).filter(Boolean);
  const keys = [];
  const invalid = [];
  for (const token of tokens) {
    if (ISSUE_KEY.test(token)) keys.push(token.toUpperCase());
    else invalid.push(token);
  }
  return { ok: invalid.length === 0, keys, invalid };
}

export function sameName(left, right) {
  return String(left || '').trim().toLowerCase() === String(right || '').trim().toLowerCase();
}

export function isReleaseIssue(typeName, labels) {
  if (sameName(typeName, RELEASE_TYPE_NAME)) return true;
  return (labels || []).some((label) => sameName(label, RELEASE_LABEL));
}

export function storageKey(prefix, issueId) {
  const safe = String(issueId).replace(/[^a-zA-Z0-9._\-:#]/g, '');
  return `${prefix}.${safe}`;
}

export function receiptStorageKey(issueId) {
  return storageKey('rr.receipt', issueId);
}

export function historyStorageKey(issueId) {
  return storageKey('rr.history', issueId);
}

export function formatStamp(value) {
  if (!value) return 'unknown time';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return `${date.toISOString().replace('T', ' ').replace('Z', '')} UTC`;
}
