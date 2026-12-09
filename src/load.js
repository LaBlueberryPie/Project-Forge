import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { historyStorageKey, receiptStorageKey, ROLLUP_LIMIT } from './model.js';
import { resolveFields } from './evidence.js';
import {
  issueFieldIds,
  planFromIssue,
  releaseInput,
  reportsFromResponses,
} from './assemble.js';
import { present } from './present.js';
import { appendHistory, buildFingerprint } from './receipt.js';
import { groupRollup } from './rollup.js';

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
  const planned = planFromIssue(issue, fieldIndex);
  const draft = releaseInput({ issue, fieldIndex, reports: [] });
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
  const rows = [];
  for (const issue of issues) {
    const planned = planFromIssue(issue, fieldIndex);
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
    }));
    rows.push({
      key: presented.release.key,
      summary: presented.release.summary,
      fixVersions: presented.release.fixVersions,
      headline: presented.headline,
      tone: presented.tone,
      lozenge: presented.lozenge,
      lozengeText: presented.lozengeText,
      receiptState: presented.receiptState,
      urlPath: presented.release.key ? `/browse/${presented.release.key}` : null,
    });
  }
  return { projectKey, groups: groupRollup(rows), complete, error: null };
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
