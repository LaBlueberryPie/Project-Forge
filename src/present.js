import { HEADLINES, displayText, formatStamp, normalizeBuild } from './model.js';
import { classifyReport, decideLive } from './verdict.js';
import { compareReceipt, isWellFormedReceipt, sealedPackageDigest } from './receipt.js';
import { agree, joinNames } from './grammar.js';
import { packageBindingVerdict, packageDigestFromResult } from './package-binding.js';

/**
 * Turn a release, the reports the current user could (or could not) read, and
 * any sealed receipt into the panel and the workflow gate. Green is possible
 * only for a verified release. A broken receipt is never shown as Verified.
 */
export function present(input) {
  const model = modelNames();
  const release = releaseCard(input.release);

  if (!input.isRelease) {
    return finish({
      isRelease: false,
      headline: HEADLINES.notRelease,
      detail: 'Release Receipt checks issues of type Release, or issues labelled rr-release. Open the release ticket to see the verdict.',
      liveCode: 'not_release',
      receiptState: 'none',
      canSeal: false,
      release,
      reports: [],
      changes: [],
      receipt: null,
      history: [],
      model,
      note: null,
    });
  }

  if (input.readError) {
    return cantVerify(release, model, input, 'Jira could not be read, so this release cannot be verified.');
  }
  if (input.historyError) return cantVerify(release, model, input, input.historyError);
  const fieldProblem = requiredFieldProblem(input.fields);
  if (fieldProblem) return cantVerify(release, model, input, fieldProblem);
  if (input.evidenceParse && input.evidenceParse.ok === false) {
    const bad = (input.evidenceParse.invalid || []).join(', ') || 'an unreadable value';
    return cantVerify(
      release,
      model,
      input,
      `RR Evidence Keys contains ${bad}, which is not an issue key. Ambiguous evidence cannot count as a pass.`,
    );
  }

  const reports = (input.reports || []).map((report) => decorate(report, release, input.release?.buildRaw));
  if (reports.some((report) => report.klass === 'inaccessible' || report.klass === 'ambiguous')) {
    return cantVerify(release, model, input, unreadableDetail(reports), reports, input.receipt ? 'unconfirmable' : 'none');
  }

  let live = decideLive({
    releaseBuildRaw: input.release?.buildRaw,
    reports,
    evidenceIndexOk: Boolean(input.fields?.evidence?.ok),
  });

  // Optional package binding: when rr-ship.zip is attached, the build-id match
  // is not enough. The signed QA attestation must name these exact bytes.
  let packageNote = null;
  if (input.packageBinding?.requested) {
    const bound = packageBindingVerdict(input.packageBinding.result);
    if (bound.code === 'package_mismatch') {
      live = { code: 'package_mismatch', headline: bound.headline, detail: bound.detail, tone: bound.tone };
    } else if (bound.code === 'cant_verify_package') {
      live = { code: 'cant_verify', headline: bound.headline, detail: bound.detail, tone: bound.tone };
    } else if (bound.code === 'package_bound' && live.code === 'verified') {
      packageNote = bound.detail;
      live = { ...live, detail: `${live.detail} ${bound.detail}` };
    } else if (bound.code === 'package_bound' && live.code !== 'verified') {
      // Package matches, but the Jira report check already failed — keep that failure.
      packageNote = bound.detail;
    } else if (live.code === 'verified') {
      // Package was requested but did not bind; already handled above.
    }
  }

  let receiptState = input.receipt ? 'intact' : 'none';
  let changes = [];
  // Always carry the attached package's own digest, even when it does not match
  // the attestation — otherwise a sealed A → attach B looks like "digest missing".
  // When the package was requested but could not be hashed (ambiguous name, empty,
  // download error), do not pass null into compare — that would wrongly claim the
  // sealed digest is "no longer present". Hold the sealed digest steady so the
  // live Can't verify detail explains the read failure instead.
  let currentPackageDigest = null;
  if (input.packageBinding?.requested) {
    currentPackageDigest = packageDigestFromResult(input.packageBinding?.result);
    if (!currentPackageDigest) {
      const sealed = sealedPackageDigest(input.receipt);
      if (sealed) currentPackageDigest = sealed;
    }
  }
  if (input.receipt && isWellFormedReceipt(input.receipt)) {
    const compared = compareReceipt(input.receipt, {
      buildRaw: input.release?.buildRaw,
      reports,
      packageDigest: currentPackageDigest,
    });
    if (!compared.intact || live.code !== 'verified') {
      receiptState = 'broken';
      changes = compared.changes;
      if (compared.intact && live.code !== 'verified') {
        changes = [{ text: `The sealed evidence no longer verifies. The live check is: ${live.headline}` }];
      }
    }
  } else if (input.receipt) {
    receiptState = 'unconfirmable';
  }

  // A receipt sealed with a package digest stays bound to that package. If no
  // rr-ship.zip is attached now, do not fall back to build-id-only verification
  // ("Receipt broken … seal a new receipt"), because re-sealing would store a
  // receipt with no package digest and turn the release green. Fail closed:
  // Can't verify, and no new seal without a package.
  const sealedDigest = sealedPackageDigest(input.receipt);
  if (sealedDigest && input.packageBinding?.requested !== true) {
    const detail = `The receipt was sealed with package sha256:${sealedDigest.slice(0, 12)}…, but no package is attached now.`;
    return finish({
      isRelease: true,
      headline: HEADLINES.cantVerify,
      detail,
      liveCode: 'cant_verify',
      receiptState: 'unconfirmable',
      canSeal: false,
      release,
      reports,
      changes: [],
      receipt: isWellFormedReceipt(input.receipt) ? receiptCard(input.receipt) : null,
      history: historyCards(input.history),
      model,
      packageBinding: input.packageBinding || null,
      sealedPackageMissing: true,
      note: null,
    });
  }

  // Package-binding failures are a sharper story than generic "receipt broken":
  // the signed QA evidence may still be valid, but it belongs to another package,
  // or the evidence is missing/untrusted (Can't verify).
  if (live.code === 'package_mismatch') {
    return finish({
      isRelease: true,
      headline: HEADLINES.packageMismatch,
      detail: live.detail,
      liveCode: 'package_mismatch',
      receiptState: input.receipt ? 'broken' : 'none',
      canSeal: false,
      release,
      reports,
      changes,
      receipt: input.receipt && isWellFormedReceipt(input.receipt) ? receiptCard(input.receipt) : null,
      history: historyCards(input.history),
      model,
      packageBinding: input.packageBinding || null,
      note: null,
    });
  }
  if (
    live.code === 'cant_verify'
    && input.packageBinding?.requested
    && !input.packageBinding?.result?.ok
  ) {
    // Drop the synthetic "sealed evidence no longer verifies" line when it only
    // mirrors this package Can't verify — keep real report/package digest diffs.
    const packageChanges = (changes || []).filter(
      (change) => !/^The sealed evidence no longer verifies\b/.test(change.text || ''),
    );
    return finish({
      isRelease: true,
      headline: HEADLINES.cantVerify,
      detail: live.detail,
      liveCode: 'cant_verify',
      receiptState: input.receipt
        ? (packageChanges.length || receiptState === 'broken' ? 'broken' : 'unconfirmable')
        : 'none',
      canSeal: false,
      release,
      reports,
      changes: packageChanges,
      receipt: input.receipt && isWellFormedReceipt(input.receipt) ? receiptCard(input.receipt) : null,
      history: historyCards(input.history),
      model,
      packageBinding: input.packageBinding || null,
      note: null,
    });
  }

  // Unreadable receipt after package-specific finishes: a package mismatch / Can't
  // verify must not be overwritten by the generic "receipt could not be read" line.
  if (input.receipt && !isWellFormedReceipt(input.receipt)) {
    return cantVerify(
      release,
      model,
      input,
      'The stored receipt could not be read, so this release cannot be verified.',
      reports,
      'unconfirmable',
    );
  }

  if (receiptState === 'broken') {
    const canSeal = live.code === 'verified' && (!input.packageBinding?.requested || input.packageBinding?.result?.ok);
    return finish({
      isRelease: true,
      headline: HEADLINES.receiptBroken,
      packageBinding: input.packageBinding || null,
      detail: canSeal
        ? 'The sealed receipt no longer matches the evidence. If you accept the evidence as it stands now, seal a new receipt.'
        : `The sealed receipt no longer matches the evidence. The live check is: ${live.headline}`,
      liveCode: live.code,
      receiptState,
      canSeal,
      release,
      reports,
      changes,
      receipt: receiptCard(input.receipt),
      history: historyCards(input.history),
      model,
      note: null,
    });
  }

  const packageOk = !input.packageBinding?.requested || input.packageBinding?.result?.ok;
  const canSeal = live.code === 'verified' && receiptState === 'none' && packageOk;
  return finish({
    isRelease: true,
    headline: live.headline,
    detail: live.detail,
    liveCode: live.code,
    receiptState,
    canSeal,
    release,
    reports,
    changes: [],
    receipt: input.receipt ? receiptCard(input.receipt) : null,
    history: historyCards(input.history),
    model,
    packageBinding: input.packageBinding || null,
    note: canSeal
      ? (packageNote
        ? `Seal a receipt to record the build, the report, the package digest, and the report’s last updated time. ${packageNote} The release gate blocks Done until that receipt exists and still matches.`
        : 'Seal a receipt to record the build, the report, the result, and the report’s last updated time. The release gate blocks Done until that receipt exists and still matches.')
      // When package_bound already extended live.detail, do not repeat that sentence in note.
      : (live.code === 'verified' ? null : (packageNote || null)),
  });
}

export function gateDecision(presented) {
  if (!presented.isRelease) return { result: true };
  if (
    presented.receiptState === 'intact'
    && presented.liveCode === 'verified'
    && presented.headline === HEADLINES.verified
  ) {
    return { result: true };
  }
  if (presented.liveCode === 'verified' && presented.receiptState === 'none') {
    return {
      result: false,
      errorMessage: 'Release Receipt blocked this transition. The evidence matches this build, but no receipt has been sealed. Open the issue and seal the receipt, then try again.',
    };
  }
  // Wrong package (sealed or not): keep the different-package story, not "Receipt broken".
  if (presented.liveCode === 'package_mismatch' || presented.headline === HEADLINES.packageMismatch) {
    // The headline already says the evidence belongs to a different package; drop the detail's
    // opening sentence when it repeats that, so the flag does not say it twice.
    let detail = String(presented.detail || '').trim();
    const repeat = 'The signed QA evidence belongs to a different package.';
    if (detail.startsWith(repeat) && /different package/i.test(presented.headline || '')) {
      detail = detail.slice(repeat.length).trim();
    }
    const bits = [presented.headline, detail, ...(presented.changes || []).map((change) => change.text)];
    const sentences = bits.filter(Boolean).map((bit) => (/[.!?]$/.test(bit.trim()) ? bit.trim() : `${bit.trim()}.`));
    return capped(`Release Receipt blocked this transition. ${sentences.join(' ')}`);
  }
  // Missing/untrusted package evidence after sealing (or before), or a receipt
  // sealed with a package whose package is no longer attached: Can't verify.
  if (
    presented.headline === HEADLINES.cantVerify
    && (presented.packageBinding?.requested || presented.sealedPackageMissing)
  ) {
    // Headline already says Can't verify; drop that opening from detail when present
    // so the flag does not say "Can't verify" twice (legacy details used to lead with it).
    let detail = String(presented.detail || '').trim();
    if (/^Can't verify[.!]\s*/i.test(detail)) {
      detail = detail.replace(/^Can't verify[.!]\s*/i, '').trim();
    }
    const bits = [presented.headline, detail];
    const sentences = bits.filter(Boolean).map((bit) => (/[.!?]$/.test(bit.trim()) ? bit.trim() : `${bit.trim()}.`));
    return capped(`Release Receipt blocked this transition. ${sentences.join(' ')}`);
  }
  if (presented.receiptState === 'broken') {
    // The flag is small, so lead with "Receipt broken" and the differences from the seal. The panel
    // headline's "evidence changed since verification", the repeated detail and the re-seal advice
    // are left out here; the differences name the changed report and both times.
    const changes = (presented.changes || []).map((change) => shortChangeText(change.text)).filter(Boolean);
    const reason = changes.length ? changes.join(' ') : withStop(presented.detail);
    return capped(`Release Receipt blocked this transition. Receipt broken: ${reason}`);
  }
  const bits = [presented.headline, presented.detail, ...(presented.changes || []).map((change) => change.text)];
  const sentences = bits.filter(Boolean).map((bit) => (/[.!?]$/.test(bit.trim()) ? bit.trim() : `${bit.trim()}.`));
  return capped(`Release Receipt blocked this transition. ${sentences.join(' ')}`);
}

function capped(errorMessage) {
  if (errorMessage.length > 700) errorMessage = `${errorMessage.slice(0, 697)}...`;
  return { result: false, errorMessage };
}

function withStop(text) {
  const value = String(text || '').trim();
  return !value || /[.!?]$/.test(value) ? value : `${value}.`;
}

/** The updated-time difference, shortened for the gate flag. The panel's What changed keeps the full sentence. */
function shortChangeText(text) {
  const value = String(text || '').trim();
  const updated = value.match(/^(.+?) was updated at (.+?)\. When the receipt was sealed it had last been updated at (.+?)\.$/);
  if (updated) return `${updated[1]} was updated at ${updated[2]} (when sealed: ${updated[3]}).`;
  return value;
}

function cantVerify(release, model, input, detail, reports = [], receiptState = 'none') {
  return finish({
    isRelease: true,
    headline: HEADLINES.cantVerify,
    detail,
    liveCode: 'cant_verify',
    receiptState,
    canSeal: false,
    release,
    reports,
    changes: [],
    receipt: input.receipt && isWellFormedReceipt(input.receipt) ? receiptCard(input.receipt) : null,
    history: historyCards(input.history),
    model,
    packageBinding: input.packageBinding || null,
    note: null,
  });
}

function finish(parts) {
  const lozenge = lozengeFor(parts.headline);
  const success = parts.headline === HEADLINES.verified
    && parts.liveCode === 'verified'
    && parts.receiptState !== 'broken'
    && parts.receiptState !== 'unconfirmable';
  return {
    packageBinding: parts.packageBinding || null,
    sealedPackageMissing: Boolean(parts.sealedPackageMissing),
    ...parts,
    tone: success ? 'success' : toneFor(parts.headline),
    appearance: success ? 'success' : appearanceFor(parts.headline),
    lozenge: lozenge.appearance,
    lozengeText: lozenge.text,
    sealLabel: parts.receiptState === 'broken' ? 'Seal a new receipt' : 'Seal receipt',
  };
}

function toneFor(headline) {
  if (headline === HEADLINES.notRelease) return 'information';
  if (headline === HEADLINES.cantVerify) return 'warning';
  return 'danger';
}

function appearanceFor(headline) {
  if (headline === HEADLINES.cantVerify) return 'warning';
  if (headline === HEADLINES.notRelease) return 'information';
  return 'error';
}

function lozengeFor(headline) {
  if (headline === HEADLINES.verified) return { appearance: 'success', text: 'Verified' };
  if (headline === HEADLINES.cantVerify) return { appearance: 'warning', text: "Can't verify" };
  if (headline === HEADLINES.receiptBroken) return { appearance: 'danger', text: 'Receipt broken' };
  if (headline === HEADLINES.notRelease) return { appearance: 'information', text: 'Not a release' };
  return { appearance: 'danger', text: 'Not verified' };
}

function decorate(report, release, releaseBuildRaw) {
  const klass = classifyReport(normalizeBuild(releaseBuildRaw), report);
  const rest = { ...report };
  delete rest.fields;
  delete rest.httpStatus;
  return {
    ...rest,
    klass,
    buildDisplay: displayText(report.buildRaw) || 'Not set',
    resultDisplay: displayText(report.resultRaw) || 'Not set',
    urlPath: report.key ? `/browse/${report.key}` : null,
    mark: markFor(klass),
    comparison: comparisonFor(release, report, klass),
  };
}

function markFor(klass) {
  if (klass === 'pass_match') return 'Covers this build';
  if (klass === 'fail_match') return 'Failed on this build';
  if (klass === 'pass_other' || klass === 'fail_other') return 'Different build';
  if (klass === 'ambiguous') return 'Incomplete';
  return 'Not readable';
}

function comparisonFor(release, report, klass) {
  const label = report.key || 'A linked report';
  if (klass === 'inaccessible') {
    return `${label} is listed as Release evidence, but Jira did not return it for your user. RR Build ID and RR Test Result were not read.`;
  }
  return `Compared RR Build ID: ${release.key || 'this release'} is "${release.buildDisplay}", ${label} is "${displayText(report.buildRaw) || 'empty'}". RR Test Result on ${label} is "${displayText(report.resultRaw) || 'empty'}".`;
}

function unreadableDetail(reports) {
  const hidden = reports.filter((report) => report.klass === 'inaccessible');
  const incomplete = reports.filter((report) => report.klass === 'ambiguous');
  const parts = [];
  if (hidden.length) {
    const names = joinNames(hidden.map((report) => `${report.key || 'a linked report'}${report.via && report.via !== 'RR Evidence Keys' ? ` (found in ${report.via})` : ''}`));
    const one = hidden.length === 1;
    parts.push(`${names} ${one ? 'is' : 'are'} not visible to you, or the ${one ? 'link' : 'links'} could not be resolved. Hidden evidence cannot count as a pass.`);
  }
  if (incomplete.length) {
    const names = joinNames(incomplete.map((report) => report.key || 'a linked report'));
    parts.push(`${names} ${agree(incomplete.length, 'is', 'are')} missing RR Build ID or a Passed/Failed RR Test Result.`);
  }
  return parts.join(' ');
}

function requiredFieldProblem(fields) {
  if (!fields?.build?.ok) {
    return fields?.build?.reason === 'ambiguous'
      ? 'More than one field is named RR Build ID, so the build cannot be compared.'
      : 'RR Build ID is not on this site. Run the seed script before treating a release as verified.';
  }
  if (!fields?.result?.ok) {
    return fields?.result?.reason === 'ambiguous'
      ? 'More than one field is named RR Test Result, so the result cannot be compared.'
      : 'RR Test Result is not on this site. Run the seed script before treating a release as verified.';
  }
  return null;
}

function releaseCard(release = {}) {
  const buildDisplay = displayText(release.buildRaw) || 'Not set';
  return {
    key: release.key || null,
    id: release.id ? String(release.id) : null,
    summary: release.summary || '',
    buildDisplay,
    buildFieldName: 'RR Build ID',
    fixVersions: release.fixVersions || [],
  };
}

function modelNames() {
  return {
    linkType: 'Release evidence',
    buildField: 'RR Build ID',
    resultField: 'RR Test Result',
    evidenceField: 'RR Evidence Keys',
  };
}

function receiptCard(receipt) {
  return {
    sealedAt: receipt.sealedAt,
    sealedAtDisplay: formatStamp(receipt.sealedAt),
    verifierDisplayName: receipt.verifierDisplayName || receipt.verifierAccountId || 'Unknown user',
    verifierAccountId: receipt.verifierAccountId || null,
    buildDisplay: receipt.buildRaw || 'Not set',
    reports: (receipt.reports || []).map((report) => ({
      key: report.key,
      buildDisplay: report.buildRaw || 'Not set',
      resultDisplay: report.resultRaw || 'Not set',
      updated: report.updated || '',
      updatedDisplay: formatStamp(report.updated),
    })),
  };
}

function historyCards(entries) {
  return [...(entries || [])].reverse().map((entry) => ({
    sealedAt: entry.sealedAt,
    sealedAtDisplay: formatStamp(entry.sealedAt),
    verifierDisplayName: entry.verifierDisplayName || entry.verifierAccountId || 'Unknown user',
    buildDisplay: entry.buildRaw || 'Not set',
    summary: (entry.reports || [])
      .map((report) => `${report.key} ${report.resultRaw || 'unset'} on ${report.buildRaw || 'unset'}`)
      .join('; '),
  }));
}
