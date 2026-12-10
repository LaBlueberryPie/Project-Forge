import { HEADLINES, normalizeBuild, normalizeResult } from './model.js';
import { agree, joinNames } from './grammar.js';

/**
 * A release is verified only when every linked report was readable, names this
 * build, and passed. One covering pass does not override a second report that
 * disagrees, and nothing unreadable can be treated as a pass.
 */
export function classifyReport(releaseBuildNorm, report) {
  if (report.unresolved || !report.accessible) return 'inaccessible';
  const build = normalizeBuild(report.buildRaw);
  const result = normalizeResult(report.resultRaw);
  if (!build || !result) return 'ambiguous';
  if (!releaseBuildNorm || build !== releaseBuildNorm) {
    return result === 'passed' ? 'pass_other' : 'fail_other';
  }
  return result === 'passed' ? 'pass_match' : 'fail_match';
}

function quote(value) {
  const text = value == null ? '' : String(value).trim();
  return text || 'empty';
}

export function decideLive({ releaseBuildRaw, reports, evidenceIndexOk }) {
  const releaseBuildNorm = normalizeBuild(releaseBuildRaw);
  if (!releaseBuildNorm) {
    return {
      code: 'missing_build',
      headline: HEADLINES.missingBuild,
      detail: 'Set RR Build ID on this release ticket. There is nothing to compare until it is set.',
      tone: 'danger',
    };
  }
  if (!reports.length) {
    return {
      code: 'no_report',
      headline: HEADLINES.noReport,
      detail: 'Link a test report with the Release evidence link. A report you may not be allowed to open must also be listed in RR Evidence Keys.',
      tone: 'danger',
    };
  }

  const kinds = reports.map((report) => report.klass);
  const all = (kind) => kinds.every((item) => item === kind);
  const buildLabel = quote(releaseBuildRaw);

  let result;
  if (all('pass_match')) {
    const names = joinNames(reports.map((report) => report.key || report.id));
    result = {
      code: 'verified',
      // "Every linked test report" is singular in English. With several reports it says "All".
      detail: `${agree(reports.length, 'Every linked test report covers', 'All linked test reports cover')} ${buildLabel} and passed (${names}).`,
      headline: HEADLINES.verified,
      tone: 'success',
    };
  } else if (kinds.every((kind) => kind === 'pass_other' || kind === 'fail_other')) {
    const covered = reports
      .map((report) => `${report.key || 'A report'} has RR Build ID ${quote(report.buildRaw)} (${quote(report.resultRaw)})`)
      .join('; ');
    result = {
      code: 'different_build',
      headline: HEADLINES.differentBuild,
      detail: `The release build is ${buildLabel}. ${covered}.`,
      tone: 'danger',
    };
  } else if (all('fail_match')) {
    const names = joinNames(reports.map((report) => report.key || report.id));
    result = {
      code: 'failed',
      headline: HEADLINES.failed,
      detail: `${names} ${agree(reports.length, 'covers', 'cover')} ${buildLabel} and failed.`,
      tone: 'danger',
    };
  } else {
    const bits = reports.map((report) => {
      const coverage = report.klass === 'pass_match' || report.klass === 'fail_match'
        ? `covers ${buildLabel}`
        : `has RR Build ID ${quote(report.buildRaw)}`;
      return `${report.key || 'A report'} ${coverage} and is ${quote(report.resultRaw)}`;
    });
    result = {
      code: 'disagree',
      headline: HEADLINES.disagree,
      detail: `${bits.join('; ')}. Mixed evidence is not a pass.`,
      tone: 'danger',
    };
  }

  if (result.code === 'verified' && !evidenceIndexOk) {
    return {
      code: 'cant_verify',
      headline: HEADLINES.cantVerify,
      detail: 'RR Evidence Keys is not available, so a report you cannot see cannot be ruled out. This release is not verified.',
      tone: 'warning',
    };
  }
  return result;
}
