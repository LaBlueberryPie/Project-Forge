/**
 * Rovo actions. They let an agent (ours, or a customer's through the MCP
 * module) ask the questions the panel and the project page answer.
 *
 * Rules these actions keep:
 *   - The answer is computed by the same code as the panel and the Done gate.
 *     An agent is handed the verdict; it never works one out.
 *   - Jira is read as the person asking, never as the app, so an agent cannot
 *     be used to see a report that person cannot open.
 *   - Who is asking comes from the Forge context only. Inputs are written by a
 *     language model and are never trusted for that.
 *   - Anything unexpected is Can't verify.
 */
import { loadRelease, loadRollup } from './load.js';
import { gateDecision, present } from './present.js';
import { HEADLINES } from './model.js';

const ISSUE_KEY = /^[A-Z][A-Z0-9]+-[1-9][0-9]*$/;
const PROJECT_KEY = /^[A-Z][A-Z0-9]+$/;

export const GUIDANCE = 'Report the headline word for word. Say a release is verified or safe to ship only when readyToShip is true. '
  + 'Do not guess at evidence that is not listed here. To change the outcome, people fix the evidence in Jira and seal the receipt in the Release Receipt panel; this tool cannot do either.';

/**
 * One line per call in `forge logs`, so a run in Rovo can be confirmed. It
 * records what was asked and the verdict given: no account id, no evidence.
 */
function note(action, subject, outcome, context) {
  const asker = askingUser(context) ? 'asker known' : `asker unknown (context has: ${Object.keys(context || {}).join(', ') || 'nothing'})`;
  console.log(`[release-receipt] agent ${action} ${subject || 'no key'} -> ${outcome}; ${asker}`);
}

function askingUser(context) {
  const accountId = context?.principal?.accountId ?? context?.accountId;
  return typeof accountId === 'string' && accountId ? accountId : null;
}

function keyFrom(candidates, pattern) {
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const key = candidate.trim().toUpperCase();
    if (pattern.test(key)) return key;
  }
  return null;
}

function cantVerify(issueKey, explanation) {
  return {
    source: 'Release Receipt',
    issueKey,
    verdict: 'cant_verify',
    headline: HEADLINES.cantVerify,
    explanation,
    readyToShip: false,
    doneGate: { allowed: false, reason: explanation },
    receipt: { state: 'none', changes: [] },
    reports: [],
    guidance: GUIDANCE,
  };
}

function verdictOf(presented) {
  if (!presented.isRelease) return 'not_a_release';
  if (presented.headline === HEADLINES.verified) return 'verified';
  if (presented.headline === HEADLINES.cantVerify) return 'cant_verify';
  if (presented.headline === HEADLINES.receiptBroken) return 'receipt_broken';
  return 'not_verified';
}

/** Action: the verdict for one release ticket, as the panel and the gate give it. */
export async function checkRelease(payload, context) {
  const issueKey = keyFrom([payload?.issueKey, payload?.context?.jira?.issueKey], ISSUE_KEY);
  if (!issueKey) {
    note('check-release', null, 'refused, no work item key', context);
    return cantVerify(null, 'No Jira work item key was given, for example RCPT-1. Ask which release ticket to check.');
  }
  const accountId = askingUser(context);
  if (!accountId) {
    note('check-release', issueKey, 'refused, asker unknown', context);
    return cantVerify(issueKey, 'Release Receipt was not told who is asking, so it cannot read Jira with that person\'s permissions.');
  }
  try {
    const presented = present(await loadRelease(issueKey, { accountId }));
    const gate = gateDecision(presented);
    const isRelease = presented.isRelease === true;
    note('check-release', issueKey, `${presented.headline}; Done ${gate.result === true ? 'allowed' : 'blocked'}`, context);
    return {
      source: 'Release Receipt',
      issueKey,
      verdict: verdictOf(presented),
      headline: presented.headline,
      explanation: presented.detail || '',
      // Only a release that the gate would let through to Done is ready.
      readyToShip: isRelease && gate.result === true && presented.tone === 'success',
      doneGate: isRelease
        ? { allowed: gate.result === true, reason: gate.result === true ? 'The receipt is sealed and still matches the evidence.' : gate.errorMessage }
        : { allowed: true, reason: 'This is not a release ticket, so Release Receipt does not gate it.' },
      receipt: {
        state: presented.receiptState,
        sealedBy: presented.receipt?.verifierDisplayName ?? null,
        sealedAt: presented.receipt?.sealedAt ?? null,
        changes: (presented.changes || []).map((change) => change.text),
      },
      release: { build: presented.release?.buildDisplay ?? null, summary: presented.release?.summary ?? '' },
      reports: (presented.reports || []).map((report) => ({
        key: report.key || null,
        status: report.mark,
        build: report.buildDisplay,
        result: report.resultDisplay,
      })),
      guidance: GUIDANCE,
    };
  } catch (error) {
    console.warn(`[release-receipt] agent check threw: ${error?.name || 'Error'}`);
    return cantVerify(issueKey, 'Release Receipt could not read Jira, so this release cannot be verified.');
  }
}

/** Action: every release ticket in a project, grouped by fix version, as the project page lists them. */
export async function listReleases(payload, context) {
  const projectKey = keyFrom([payload?.projectKey, payload?.context?.jira?.projectKey], PROJECT_KEY);
  const refused = (error) => {
    note('list-project-releases', projectKey, `refused: ${error}`, context);
    return {
      source: 'Release Receipt', projectKey, complete: false, error, versions: [], guidance: GUIDANCE,
    };
  };
  if (!projectKey) return refused("Can't verify. No Jira project key was given, for example RCPT.");
  const accountId = askingUser(context);
  if (!accountId) return refused("Can't verify. Release Receipt was not told who is asking.");
  try {
    const page = await loadRollup(projectKey, { accountId });
    if (page.error) return refused(page.error);
    note('list-project-releases', projectKey, `${page.groups.reduce((count, group) => count + group.rows.length, 0)} rows, complete ${page.complete === true}`, context);
    return {
      source: 'Release Receipt',
      projectKey,
      // False when Jira returned only part of the list: an absent release is then not evidence of anything.
      complete: page.complete === true,
      error: null,
      versions: page.groups.map((group) => ({
        fixVersion: group.version,
        everyReleaseSealedAndVerified: group.settled === true,
        releases: group.rows.map((row) => ({
          key: row.key,
          summary: row.summary,
          headline: row.headline,
          reason: row.reason,
          receipt: row.receiptState,
          readyToShip: row.headline === HEADLINES.verified && row.receiptState === 'intact' && row.tone === 'success',
        })),
      })),
      guidance: GUIDANCE,
    };
  } catch (error) {
    console.warn(`[release-receipt] agent list threw: ${error?.name || 'Error'}`);
    return refused("Can't verify. Release Receipt could not read Jira.");
  }
}
