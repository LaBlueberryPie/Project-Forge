import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { HEADLINES, historyStorageKey, LINK_TYPE_NAME, receiptStorageKey, ROLLUP_LIMIT } from './model.js';
import { resolveFields } from './evidence.js';
import {
  issueFieldIds,
  planFromIssue,
  releaseInput,
  reportsFromResponses,
} from './assemble.js';
import { present } from './present.js';
import { appendHistory, buildFingerprint } from './receipt.js';
import { evidenceKeysFromHistory, evidencePhrases } from './history.js';
import { groupRollup, mapLimit, shortReason } from './rollup.js';

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/**
 * The panel and project page run with the viewer present, so asUser() works.
 * A workflow validator runs in the background with no user session; there the
 * transitioning user's accountId is passed in and the request uses offline
 * impersonation (read:jira-work has allowImpersonation in the manifest), so
 * Jira still applies that person's permissions, never the app's.
 */
async function jira(path, options = {}, accountId = null) {
  const actor = accountId ? api.asUser(accountId) : api.asUser();
  return actor.requestJira(path, {
    ...options,
    headers: { ...JSON_HEADERS, ...(options.headers || {}) },
  });
}

export async function loadRelease(issueKey, { accountId = null } = {}) {
  const catalog = await readCatalog(accountId);
  if (!catalog.ok) return releaseInput({ readError: catalog.error });
  const fieldIndex = resolveFields(catalog.fields);
  const issueResponse = await jira(route`/rest/api/3/issue/${issueKey}?fields=${issueFieldIds(fieldIndex).join(',')}`, {}, accountId);
  if (!issueResponse.ok) {
    console.warn(`[release-receipt] issue read failed: HTTP ${issueResponse.status}`);
    return releaseInput({ fieldIndex, readError: 'Jira could not be read, so this release cannot be verified.' });
  }
  const issue = await issueResponse.json();
  const isRelease = releaseInput({ issue, fieldIndex, reports: [] }).isRelease;
  const found = isRelease ? await findHiddenLinks(issue, accountId) : { refs: [], error: null };
  const planned = planFromIssue(issue, fieldIndex, found.refs);
  const draft = releaseInput({ issue, fieldIndex, reports: [], extraRefs: found.refs, historyError: found.error });
  const responses = draft.isRelease ? await Promise.all(planned.items.map((ref) => readReport(ref, fieldIndex, accountId))) : [];
  const reports = reportsFromResponses(planned.items, responses, fieldIndex);
  const stored = draft.isRelease && issue.id ? await readStored(issue.id) : { receipt: null, history: [], storageError: false };
  return releaseInput({
    issue,
    fieldIndex,
    reports,
    receipt: stored.receipt,
    history: stored.history,
    storageError: stored.storageError,
    extraRefs: found.refs,
    historyError: found.error,
  });
}

export async function sealRelease(issueKey, accountId) {
  const loaded = await loadRelease(issueKey);
  const presented = present(loaded);
  if (!presented.canSeal || loaded.reports.some((report) => report.accessible && !report.id)) {
    return { ok: false, presented };
  }
  const myself = await readMyself();
  const fingerprint = buildFingerprint({
    release: loaded.release,
    reports: loaded.reports,
    verifier: {
      accountId: accountId || myself?.accountId || 'unknown',
      displayName: myself?.displayName || accountId || 'Unknown user',
    },
    sealedAt: new Date().toISOString(),
  });
  const history = appendHistory(loaded.history, fingerprint);
  try {
    await kvs.set(receiptStorageKey(loaded.release.id), fingerprint);
    await kvs.set(historyStorageKey(loaded.release.id), { entries: history });
  } catch {
    return { ok: false, error: 'The receipt could not be stored. Nothing was sealed.', presented };
  }
  return { ok: true, presented: present({ ...loaded, receipt: fingerprint, history }) };
}

export async function loadRollup(projectKey) {
  if (!/^[A-Z][A-Z0-9]+$/.test(projectKey || '')) {
    return { projectKey: projectKey || '', groups: [], complete: false, error: "Can't verify. The project key was missing." };
  }
  const catalog = await readCatalog();
  if (!catalog.ok) {
    return { projectKey, groups: [], complete: false, error: "Can't verify. Jira fields could not be read." };
  }
  const fieldIndex = resolveFields(catalog.fields);
  const fields = issueFieldIds(fieldIndex);
  const jql = `project = ${projectKey} AND labels = rr-release ORDER BY key ASC`;
  const response = await jira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    body: JSON.stringify({ jql, maxResults: ROLLUP_LIMIT, fields }),
  });
  if (!response.ok) {
    return { projectKey, groups: [], complete: false, error: "Can't verify. Release tickets could not be searched." };
  }
  const body = await response.json();
  const issues = body.issues || [];
  const complete = body.isLast !== false && !body.nextPageToken;
  // Releases are checked a few at a time. One at a time took 20 to 30 seconds for eight releases.
  // The link types are the same for every release, so they are read once.
  const shared = { phrases: null };
  const rows = await mapLimit(issues, ROLLUP_CONCURRENCY, (issue) => rollupRow(issue, fieldIndex, shared));
  return { projectKey, groups: groupRollup(rows), complete, error: null };
}

const ROLLUP_CONCURRENCY = 6;

/** One release row on the project page. Any failure is a Can't verify row for that release, never a green one and never a blank page. */
async function rollupRow(issue, fieldIndex, shared) {
  try {
    const found = await findHiddenLinks(issue, null, shared);
    const planned = planFromIssue(issue, fieldIndex, found.refs);
    const draft = releaseInput({ issue, fieldIndex, reports: [] });
    const responses = draft.isRelease ? await Promise.all(planned.items.map((ref) => readReport(ref, fieldIndex))) : [];
    const reports = reportsFromResponses(planned.items, responses, fieldIndex);
    const stored = issue.id ? await readStored(issue.id) : { receipt: null, history: [], storageError: false };
    const presented = present(releaseInput({
      issue,
      fieldIndex,
      reports,
      receipt: stored.receipt,
      history: stored.history,
      storageError: stored.storageError,
      extraRefs: found.refs,
      historyError: found.error,
    }));
    return {
      key: presented.release.key,
      summary: presented.release.summary,
      fixVersions: presented.release.fixVersions,
      headline: presented.headline,
      reason: presented.headline === HEADLINES.verified && presented.receiptState === 'intact' ? '' : shortReason(presented.detail),
      tone: presented.tone,
      lozenge: presented.lozenge,
      lozengeText: presented.lozengeText,
      receiptState: presented.receiptState,
      urlPath: presented.release.key ? `/browse/${presented.release.key}` : null,
    };
  } catch (error) {
    console.warn(`[release-receipt] rollup row threw: ${error?.name || 'Error'} ${error?.message || ''}`.trim());
    return {
      key: issue?.key || null,
      summary: issue?.fields?.summary || '',
      fixVersions: (issue?.fields?.fixVersions || []).map((version) => version.name).filter(Boolean),
      headline: HEADLINES.cantVerify,
      reason: 'Jira could not be read for this release, so it cannot be verified.',
      tone: 'warning',
      lozenge: 'warning',
      lozengeText: "Can't verify",
      receiptState: 'none',
      urlPath: issue?.key ? `/browse/${issue.key}` : null,
    };
  }
}


const HISTORY_PAGE = 100;
const HISTORY_MAX_PAGES = 20;

/**
 * Jira drops a link from `issuelinks` when the viewer cannot browse the other
 * issue, and RR Evidence Keys only helps if someone remembered to fill it in.
 * Two more places still know about the link: the release's change history
 * (written when the link was made, whoever can see it) and the app's own view.
 * Anything found there that the viewer cannot read becomes Can't verify.
 */
async function findHiddenLinks(issue, accountId, shared = null) {
  const issueKey = issue?.key;
  if (!issueKey) return { refs: [], error: null };
  const refs = [];
  const fromHistory = await readLinkHistory(issueKey, accountId, shared);
  if (!fromHistory.ok) {
    return {
      refs,
      error: "The release's change history could not be read in full, so a linked report that Jira hides from you cannot be ruled out. This release is not verified.",
    };
  }
  for (const key of fromHistory.keys) refs.push({ key, via: "the release's change history" });
  for (const key of await readAppLinks(issueKey)) refs.push({ key, via: "the app's own view of the release" });
  return { refs, error: null };
}

async function readLinkHistory(issueKey, accountId, shared = null) {
  try {
    let phrases;
    if (shared && shared.phrases !== null) {
      phrases = await shared.phrases;
    } else {
      const reading = (async () => {
        const typesResponse = await jira(route`/rest/api/3/issueLinkType`, {}, accountId);
        return typesResponse.ok ? evidencePhrases((await typesResponse.json()).issueLinkTypes) : null;
      })();
      if (shared) shared.phrases = reading;
      phrases = await reading;
    }
    const histories = [];
    for (let page = 0; page < HISTORY_MAX_PAGES; page += 1) {
      const response = await jira(route`/rest/api/3/issue/${issueKey}/changelog?startAt=${page * HISTORY_PAGE}&maxResults=${HISTORY_PAGE}`, {}, accountId);
      if (!response.ok) {
        console.warn(`[release-receipt] change history read failed: HTTP ${response.status}`);
        return { ok: false, keys: [] };
      }
      const body = await response.json();
      histories.push(...(body.values || []));
      if (body.isLast !== false || !(body.values || []).length) {
        return { ok: true, keys: evidenceKeysFromHistory(histories, phrases) };
      }
    }
    console.warn('[release-receipt] change history is longer than the app reads');
    return { ok: false, keys: [] };
  } catch (error) {
    console.warn(`[release-receipt] change history read threw: ${error?.name || 'Error'} ${error?.message || ''}`.trim());
    return { ok: false, keys: [] };
  }
}

/** Best effort. The app user may be allowed to browse more than the viewer. A failure adds nothing and blocks nothing. */
async function readAppLinks(issueKey) {
  try {
    const response = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=issuelinks`, { headers: JSON_HEADERS });
    if (!response.ok) return [];
    const body = await response.json();
    return (body.fields?.issuelinks || [])
      .filter((link) => String(link.type?.name || '').toLowerCase() === LINK_TYPE_NAME.toLowerCase())
      .map((link) => (link.outwardIssue || link.inwardIssue)?.key)
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function readCatalog(accountId = null) {
  try {
    const response = await jira(route`/rest/api/3/field`, {}, accountId);
    if (!response.ok) {
      console.warn(`[release-receipt] field catalog read failed: HTTP ${response.status}`);
      return { ok: false, error: 'fields' };
    }
    return { ok: true, fields: await response.json() };
  } catch (error) {
    console.warn(`[release-receipt] field catalog read threw: ${error?.name || 'Error'} ${error?.message || ''}`.trim());
    return { ok: false, error: 'fields' };
  }
}

async function readReport(ref, fieldIndex, accountId = null) {
  if (ref.unresolved || (!ref.key && !ref.id)) return { status: 404, body: null };
  const target = ref.key || ref.id;
  const response = await jira(route`/rest/api/3/issue/${target}?fields=${issueFieldIds(fieldIndex).join(',')}`, {}, accountId);
  if (!response.ok) return { status: response.status, body: null };
  return { status: 200, body: await response.json() };
}

async function readStored(issueId) {
  try {
    const [receipt, history] = await Promise.all([
      kvs.get(receiptStorageKey(issueId)),
      kvs.get(historyStorageKey(issueId)),
    ]);
    return {
      receipt: receipt || null,
      history: Array.isArray(history?.entries) ? history.entries : [],
      storageError: false,
    };
  } catch (error) {
    console.warn(`[release-receipt] receipt store read threw: ${error?.name || 'Error'} ${error?.message || ''}`.trim());
    return { receipt: null, history: [], storageError: true };
  }
}

async function readMyself() {
  try {
    const response = await jira(route`/rest/api/3/myself`);
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}
